// Belvédères (contrat v7, chantier V2) : ascenseurs au pied des monuments, découverte du sommet.
// Source : ctx.monuments.belvederes (positions exactes) croisé avec BELVEDERES (ids, libellés, point du serveur).
// Aucun argent ici : la prime unique est décidée par le serveur (intent:seen -> belv:seen).
import { BELVEDERES } from './places.js';
import { ICON } from './markers.js';
import { gainZ } from './text.js';

const fin = Number.isFinite;
const FOOT_R = 6, TOP_R = 6, SPLIT = 5, SPLIT_R = 4.6; // rayons des interactions ; étage partagé : deux points à 10 m l'un de l'autre
const SEEN_R = 30, SEEN_DY = 3, SERVER_R = 75;          // découverte : 30 m du sommet, 3 m de sa hauteur, 75 m du point du serveur
const RETRY_SEC = 5;                                    // le seau du serveur rend un jeton toutes les 5 s
const FADE_MS = 300;                                    // fondu de 0,6 s : 0,3 s aller, 0,3 s retour
const noop = () => {};

export function createBelvederes(g) {
  const { ctx, bus, store } = g;
  const byId = new Map((BELVEDERES || []).map((b) => [b.id, b]));
  let items = [], readT = 1, roofOn = false, welcomed = false, lifting = false, markSig = '';
  const done = new Set(); // découvertes tenues pour faites cette session (belv:seen ok ou 'done')
  let nextTry = 0, seenT = 0;

  const has = (cap) => { try { return !!ctx.net?.has?.(cap); } catch { return false; } };
  const seenIds = () => store.me?.seen?.belv || [];
  const isSeen = (id) => done.has(id) || seenIds().includes(id);

  /** Relit la liste des monuments (absente tant que le module n'a pas fini de construire). */
  function read() {
    let src = null;
    try { src = ctx.monuments?.belvederes; } catch { src = null; }
    if (!Array.isArray(src) || !src.length) return false;
    const out = [];
    for (const m of src) {
      const t = m?.top;
      if (!m || !m.id || !t || !fin(t.x) || !fin(t.z) || !fin(t.y)) continue;
      const d = byId.get(m.id);
      if (byId.size && !d) continue; // inconnu du serveur : la découverte serait refusée
      const f = m.foot && fin(m.foot.x) && fin(m.foot.z) ? m.foot : { x: t.x, z: t.z };
      out.push({ id: m.id, name: d?.name || m.name || m.id, lm: m.lm || d?.lm || null, foot: { x: f.x, z: f.z, y: f.y }, top: { x: t.x, z: t.z, y: t.y, yaw: fin(t.yaw) ? t.yaw : 0 }, sx: fin(d?.x) ? d.x : t.x, sz: fin(d?.z) ? d.z : t.z, fp: null, tp: null, lower: null });
    }
    // étage partagé (tour en deux temps) : le pied de l'un est le sommet de l'autre
    for (const b of out) b.lower = out.find((o) => o !== b && Math.hypot(o.top.x - b.foot.x, o.top.z - b.foot.z) < 3 && fin(b.foot.y) && Math.abs(o.top.y - b.foot.y) < 3) || null;
    for (const b of out) {
      const upper = out.find((o) => o.lower === b) || null;
      const yaw = b.top.yaw, px = Math.cos(yaw), pz = -Math.sin(yaw); // perpendiculaire au regard
      // « Redescendre » de l'étage et « Monter » vers le sommet : jamais à moins de 8 m l'un de l'autre
      b.tp = upper ? { x: b.top.x + px * SPLIT, z: b.top.z + pz * SPLIT, y: b.top.y, r: SPLIT_R } : { x: b.top.x, z: b.top.z, y: b.top.y, r: TOP_R };
      if (b.lower) { const l = b.lower.top, a = l.yaw; b.fp = { x: l.x - Math.cos(a) * SPLIT, z: l.z + Math.sin(a) * SPLIT, y: l.y, r: SPLIT_R, high: true }; }
    }
    items = out;
    markSig = '';
    return true;
  }
  /** Point d'accès piéton du pied : { x, z, y, r, high } (sur le trottoir le plus proche, ou sur l'étage du dessous). */
  function footPoint(b) {
    if (b.fp) return b.fp;
    let p = null;
    try { p = g.accessPoint(b.foot.x, b.foot.z); } catch { p = null; }
    // l'accès trouvé est trop loin (parvis sans rue) : on garde le pied déclaré par le monument
    if (!p || Math.hypot(p.x - b.foot.x, p.z - b.foot.z) > 40) p = { x: b.foot.x, z: b.foot.z, y: fin(b.foot.y) ? b.foot.y : g.groundY(b.foot.x, b.foot.z) };
    b.fp = { x: p.x, z: p.z, y: fin(p.y) ? p.y : g.groundY(p.x, p.z), r: FOOT_R, high: false };
    return b.fp;
  }
  const list = () => items.map((b) => ({ id: b.id, name: b.name, lm: b.lm, foot: b.foot, top: b.top, seen: isSeen(b.id) }));

  // ---------------------------------------------------------------- marqueurs
  function refreshMarkers() {
    const sig = roofOn ? items.map((b) => b.id + (isSeen(b.id) ? 1 : 0)).join(',') : 'off';
    if (sig === markSig) return;
    markSig = sig;
    if (!roofOn) { g.markers.clear('belv'); return; }
    const out = [];
    for (const b of items) {
      const f = footPoint(b), col = isSeen(b.id) ? '#8fd3ff' : '#ffd60a';
      // au pied : visible de loin (depuis la place centrale, le belvédère le plus proche est à 2 km et rien d'autre ne l'annonce)
      out.push({ x: f.x, z: f.z, y: f.y, color: col, icon: ICON.belv, radius: f.high ? 1.5 : 2.2, beamH: f.high ? 14 : 110, beamR: f.high ? 0.4 : 1.1, range: f.high ? 400 : 3000, iconSize: 2.4, iconY: f.high ? 3 : 5 });
      out.push({ x: b.tp.x, z: b.tp.z, y: b.tp.y, color: '#8fd3ff', icon: ICON.belv, radius: 1.5, beamH: 8, beamR: 0.3, range: 300, iconSize: 1.6, iconY: 3 });
    }
    g.markers.set('belv', out);
  }
  bus.on('net:feat', () => {
    roofOn = has('roof');
    try { ctx.world?.setRoofs?.(roofOn); } catch (e) { console.warn('[gameplay] setRoofs', e); }
    refreshMarkers();
  });
  bus.on('net:welcome', () => { welcomed = true; markSig = ''; });
  bus.on('store:change', (patch) => { if (patch?.me?.seen) refreshMarkers(); });

  // ---------------------------------------------------------------- ascenseur
  // (refus pendant une poursuite : question 'lift' de g.guard, tranchée par heat.js)
  /** Monte (up) ou redescend, avec le fondu. Retourne true si le trajet part. */
  function lift(b, up) {
    if (lifting || !b || g.photo()) return false;
    if (ctx.player?.mode === 'vehicle') { g.toast('L\'ascenseur se prend à pied.', 'info'); return false; }
    const why = g.guard('lift', b.id);
    if (why) { g.toast(why, 'error'); return false; }
    lifting = true;
    g.veil('');
    setTimeout(() => {
      try {
        if (up) ctx.player?.teleport?.(b.top.x, b.top.z, b.top.yaw, b.top.y + 0.5);
        else {
          const f = footPoint(b);
          const yaw = f.high ? (b.lower?.top.yaw ?? 0) : Math.atan2(-(f.x - b.top.x), -(f.z - b.top.z)); // dos au monument
          const l = b.lower?.top;
          ctx.player?.teleport?.(l ? l.x : f.x, l ? l.z : f.z, yaw, f.high ? f.y + 0.5 : f.y);
        }
      } catch (e) { console.warn('[gameplay] ascenseur', e); }
      bus.emit('belv:lift', { id: b.id, up: !!up });
      setTimeout(() => { lifting = false; g.unveil(); }, FADE_MS);
    }, FADE_MS);
    return true;
  }
  function collect(px, pz, out, py) {
    if (!roofOn || lifting || ctx.player?.mode === 'vehicle') return;
    for (const b of items) {
      const f = footPoint(b);
      let d = Math.hypot(f.x - px, f.z - pz);
      if (d < f.r && (!fin(py) || Math.abs(py - f.y) < 4)) out.push({ d, key: true, text: `Monter : ${b.name}`, sub: isSeen(b.id) ? '' : 'Belvédère à découvrir', action: () => lift(b, true) });
      d = Math.hypot(b.tp.x - px, b.tp.z - pz);
      if (d < b.tp.r && (!fin(py) || Math.abs(py - b.tp.y) < 4)) out.push({ d, key: true, text: 'Redescendre', sub: b.name, action: () => lift(b, false) });
    }
  }

  // ---------------------------------------------------------------- découverte
  /** Belvédère dont le joueur occupe la plateforme (à moins de r m en plan du sommet, y >= top.y - 3), ou null. */
  function platformOf(px, pz, py, r = 45) {
    let best = null, bd = r;
    for (const b of items) {
      const d = Math.hypot(b.top.x - px, b.top.z - pz);
      if (d < bd && fin(py) && py >= b.top.y - 3 && py <= b.top.y + 12) { bd = d; best = b; }
    }
    return best;
  }
  function discover() {
    if (!welcomed || !roofOn || g.photo()) return; // jamais derrière l'écran d'accueil
    const pl = ctx.player;
    if (!pl || pl.mode === 'vehicle' || pl.grounded === false || pl.gliding) return;
    const now = ctx.time || 0;
    if (now < nextTry) return;
    const p = g.playerPos();
    for (const b of items) {
      if (isSeen(b.id)) continue;
      if (Math.hypot(b.top.x - p.x, b.top.z - p.z) > SEEN_R || Math.abs(p.y - b.top.y) > SEEN_DY) continue;
      if (Math.hypot(b.sx - p.x, b.sz - p.z) > SERVER_R) continue; // le serveur refuse au-delà de 80 m
      nextTry = now + RETRY_SEC;
      bus.emit('intent:seen', { k: 'belv', id: b.id });
      return;
    }
  }
  bus.on('belv:seen', (e) => {
    if (!e || !e.id) return;
    if (e.code === 'done') { done.add(e.id); refreshMarkers(); return; } // silencieux
    if (!e.ok) return; // too_far, too_low, no_pos : nouvel essai 5 s plus tard tant que la condition tient
    done.add(e.id);
    const b = items.find((x) => x.id === e.id);
    const n = fin(e.n) ? e.n : seenIds().length, total = fin(e.total) ? e.total : items.length;
    bus.emit('ui:banner', { kind: 'gold', eyebrow: b?.name || byId.get(e.id)?.name || 'Belvédère', title: 'Belvédère découvert', sub: `${n}/${total}${e.reward > 0 ? ' · ' + gainZ(e.reward) : ''}`, sound: 'record' });
    refreshMarkers();
    g.advisor?.poke?.();
    // premier belvédère de la vie du compte : l'Aile se présente
    if (!g.save.data.belvTip && has('wing')) {
      g.save.data.belvTip = 1; g.save.write();
      bus.emit('ui:banner', { kind: 'info', eyebrow: 'Belvédère', title: 'L\'Aile', sub: 'Sautez, puis Saut de nouveau : elle s\'ouvre.', ms: 4200 });
    }
  });

  function update(dt) {
    if (!items.length) { readT += dt; if (readT >= 1) { readT = 0; if (read()) refreshMarkers(); } }
    seenT += dt;
    if (seenT >= 0.5) { seenT = 0; discover(); refreshMarkers(); }
  }

  /** Pied le plus proche de (x, z) parmi les belvédères accessibles depuis le sol : { b, x, z, d } | null. */
  function nearestFoot(x, z) {
    let best = null;
    for (const b of items) {
      if (b.lower) continue;
      const f = footPoint(b), d = Math.hypot(f.x - x, f.z - z);
      if (!best || d < best.d) best = { b, x: f.x, z: f.z, d };
    }
    return best;
  }

  return {
    update, collect, list, lift, footPoint, platformOf, nearestFoot, noop,
    get items() { return items; },
    get roofOn() { return roofOn; },
    /** Une découverte a-t-elle déjà eu lieu sur ce compte (profil ou session) ? */
    get anySeen() { return done.size > 0 || seenIds().length > 0; },
    byId: (id) => items.find((b) => b.id === id) || null,
  };
}
