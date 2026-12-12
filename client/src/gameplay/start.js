// Départ choisi et arrivées (contrat v7, chantier V1) : point de départ pris à l'accueil (ui:startPicked) ou par lien
// (ctx.start), arrivée à côté d'un ami (net:near), invitation reçue en salle (net:invited).
// Vie privée : on dit « point de départ », « rue » ; un label est « Rue A / Rue B », jamais plus précis qu'un carrefour.
// Garde commune : aucune arrivée pendant une mission, une course, un Chiche, un tracé ou une poursuite (g.free()).
const fin = Number.isFinite;
const INVITE_SEC = 20;      // l'interaction « Rejoindre <pseudo> » reste proposée 20 s
const VEIL_MAX_MS = 4000;   // voile « Cap sur » : 4 s au plus
const SNAP_WAIT_MS = 1500;  // attente du premier instantané de l'ami
const BELV_R = 45, HIGH = 6, FAR_ROAD = 40;

/** Point à `d` mètres DERRIÈRE (x, z) pour un cap `yaw` (yaw = 0 regarde vers -Z ; avant = (-sin yaw, -cos yaw)). Pur. */
export function behindPoint(x, z, yaw, d) {
  const a = fin(yaw) ? yaw : 0;
  return { x: x + Math.sin(a) * d, z: z + Math.cos(a) * d };
}
/** « Rue A / Rue B » : jamais le mot « angle » dans un label affiché. Pur. */
export const cleanLabel = (s) => String(s || '').replace(/^\s*angle\s*:?\s+(de\s+|d')?/i, '').trim();

export function createStart(g) {
  const { ctx, bus, store } = g;
  const sp = g.spawn;
  let point = sp && sp.src ? { x: sp.x, z: sp.z, label: sp.label || '', src: sp.src } : null;
  let welcomed = false, announced = false;
  let invite = null;   // { code, name, until }
  let lastNear = null; // { name, x, z } : ami rejoint (objectif « Avec <pseudo> » de la première session différée)
  const told = {};     // toasts d'échec src 'hello' : une fois par cas
  const busyText = () => 'Terminez d\'abord votre activité en cours : l\'invitation attend.';

  /** Point de chaussée carrossable le plus proche : { x, z, y, yaw }. */
  function snap(x, z) {
    try {
      const w = ctx.world?.nearestRoadPoint?.(x, z);
      if (w && fin(w.x) && fin(w.z)) return { x: w.x, z: w.z, y: fin(w.y) ? w.y : g.groundY(w.x, w.z), yaw: fin(w.yaw) ? w.yaw : 0 };
    } catch { /* module ville indisponible */ }
    const n = g.roads.nearest(x, z, 400, g.isStreet, 0) || g.roads.nearest(x, z, 400, g.drivable, 0);
    if (n) return { x: n.x, z: n.z, y: g.groundY(n.x, n.z, n.ele), yaw: n.yaw || 0 };
    return { x, z, y: g.groundY(x, z), yaw: 0 };
  }
  const roadDist = (x, z) => { const n = g.roads.nearest(x, z, 200, g.drivable); return n ? Math.hypot(n.x - x, n.z - z) : Infinity; };

  // ---------------------------------------------------------------- départ choisi à l'accueil
  bus.on('ui:startPicked', (e) => {
    if (!e || !fin(e.x) || !fin(e.z)) return;
    if (welcomed && !g.free()) { g.toast(busyText(), 'info'); return; }
    const q = snap(e.x, e.z);
    try { ctx.player?.teleport?.(q.x, q.z, q.yaw, q.y); } catch (err) { console.warn('[gameplay] départ', err); }
    point = { x: q.x, z: q.z, label: cleanLabel(e.label), src: 'pick' };
    if (sp) { sp.x = q.x; sp.z = q.z; sp.y = q.y; sp.yaw = q.yaw; sp.label = point.label; sp.src = 'pick'; }
    announced = false;
    if (welcomed) arrive();
  });
  function arrive() {
    if (announced || !point) return;
    announced = true;
    g.carNear();
    bus.emit('gameplay:arrived', { src: point.src, x: point.x, z: point.z, label: point.label });
    bus.emit('ui:banner', { kind: 'info', eyebrow: 'Monsieur Zéro', title: 'Bienvenue !', sub: cleanLabel(point.label) });
  }
  bus.on('net:welcome', () => { const first = !welcomed; welcomed = true; if (first && point) arrive(); });

  // ---------------------------------------------------------------- arrivée à côté d'un ami
  let nearSeq = 0;
  function land(e, info) {
    const name = e.name || info?.name || 'votre ami';
    const fx = fin(info?.x) ? info.x : e.x, fz = fin(info?.z) ? info.z : e.z;
    if (!fin(fx) || !fin(fz)) { g.unveil(); g.toast(`${name} n'est pas encore en jeu : réessayez.`, 'info'); return; }
    const fy = fin(info?.y) ? info.y : e.y, yaw = fin(info?.yaw) ? info.yaw : fin(e.yaw) ? e.yaw : 0;
    let to = null, goto = false;
    // ami sur un belvédère : arrivée au pied, on monte le rejoindre
    const bv = fin(fy) ? (g.belv?.list() || []).find((b) => b.top && Math.hypot(b.top.x - fx, b.top.z - fz) < BELV_R && fy >= b.top.y - 3) : null;
    if (bv) {
      const f = g.belv.footPoint(bv);
      to = { x: f.x, z: f.z, y: f.y, yaw: Math.atan2(-(bv.top.x - f.x), -(bv.top.z - f.z)) };
      bus.emit('ui:banner', { kind: 'info', eyebrow: 'Invitation', title: name, sub: 'est en haut : montez le rejoindre.' });
    } else if ((fin(fy) && fy - g.groundY(fx, fz) > HIGH) || roadDist(fx, fz) > FAR_ROAD) {
      to = snap(fx, fz); goto = true;
    } else {
      // chaussée carrossable entre 8 et 15 m derrière lui, selon son cap
      for (const d of [12, 10, 14, 8, 15]) {
        const b = behindPoint(fx, fz, yaw, d), q = g.roadPoint(b.x, b.z, 30), dd = Math.hypot(q.x - fx, q.z - fz);
        if (dd >= 8 && dd <= 15 && g.freeSpot(q.x, q.z, 0.6, q.y)) { to = q; break; }
      }
      if (!to) { const b = behindPoint(fx, fz, yaw, 12); to = snap(b.x, b.z); }
      to.yaw = Math.atan2(-(fx - to.x), -(fz - to.z)); // tourné vers l'ami
    }
    try { if (bv && ctx.player?.vehicle) ctx.player.exitVehicle?.(); ctx.player?.teleport?.(to.x, to.z, to.yaw, to.y); } catch (err) { console.warn('[gameplay] arrivée', err); }
    g.carNear();
    lastNear = { name, x: fx, z: fz };
    if (goto) g.advisor?.setGoto?.({ title: 'Rejoindre ' + name, x: fx, z: fz, key: 'near' });
    g.advisor?.poke?.();
    bus.emit('gameplay:arrived', { src: 'near', by: name, x: to.x, z: to.z, label: name });
    // le voile tombe quand les tuiles autour sont là, 4 s au plus
    const t0 = performance.now();
    const wait = () => {
      let pending = 0;
      try { pending = ctx.world?.stats?.pending || 0; } catch { pending = 0; }
      if (pending === 0 || performance.now() - t0 >= VEIL_MAX_MS - 400) g.unveil(); else setTimeout(wait, 150);
    };
    setTimeout(wait, 400);
  }
  const FAIL_HELLO = {
    full: 'La salle de votre ami est pleine.', city: 'Votre ami joue dans une autre ville.',
    offline: 'Les invitations nécessitent une connexion.', no_pos: 'Vous êtes dans la salle de votre ami.',
  };
  bus.on('net:near', (e) => {
    if (!e) return;
    if (!e.ok) {
      const name = e.name || 'Votre ami';
      if (e.src === 'hello') {
        if (told[e.fail]) return;
        told[e.fail] = true;
        let text = FAIL_HELLO[e.fail];
        if (e.fail === 'gone') {
          const linkRoom = ctx.link?.room ?? ctx.params?.get?.('room') ?? null;
          text = linkRoom && store.room === linkRoom ? 'Invitation expirée : vous êtes dans la salle de votre ami.' : 'Invitation expirée : départ habituel.';
        }
        if (text) g.toast(text, 'info');
      } else {
        const text = e.fail === 'gone' ? 'Invitation expirée.' : e.fail === 'other_room' ? `${name} a changé de salle.` : e.fail === 'no_pos' ? `${name} n'est pas encore en jeu : réessayez.` : null;
        if (text) g.toast(text, 'info');
      }
      return;
    }
    if (!g.free()) { g.toast(busyText(), 'info'); return; }
    invite = null;
    const seq = ++nearSeq, t0 = performance.now();
    g.veil(`Cap sur : ${e.name || 'votre ami'}`);
    setTimeout(() => { if (seq === nearSeq) g.unveil(); }, VEIL_MAX_MS);
    // position relue dans l'instantané de la salle (12 Hz) ; à défaut, celle du message
    const poll = () => {
      if (seq !== nearSeq) return;
      let info = null;
      try { info = store.players?.get?.(e.id) || null; } catch { info = null; }
      if ((info && fin(info.x) && fin(info.z)) || performance.now() - t0 >= SNAP_WAIT_MS) {
        if (!g.free()) { g.unveil(); g.toast(busyText(), 'info'); return; }
        land(e, info && fin(info.x) && fin(info.z) ? info : null);
      } else setTimeout(poll, 100);
    };
    poll();
  });

  // ---------------------------------------------------------------- invitation reçue en salle
  const quiet = () => { try { return !!ctx.ui?.prefs?.quiet; } catch { return false; } };
  bus.on('net:invited', (e) => {
    if (!e || !e.code || quiet()) return; // Mode tranquille : ni bandeau, ni interaction (comme les Chiche)
    if (!g.free() || g.photo()) return;   // l'invitation reste visible dans le téléphone
    const name = (typeof e.from === 'string' ? e.from : e.from?.name) || 'Un joueur';
    invite = { code: e.code, name, until: (ctx.time || 0) + INVITE_SEC };
    bus.emit('ui:banner', { kind: 'info', eyebrow: 'Invitation', title: name, sub: 'vous invite à le rejoindre' });
  });
  function followInvite(code) {
    if (!code) return false;
    if (!g.free()) { g.toast(busyText(), 'info'); return false; }
    if (invite && invite.code === code) invite = null;
    bus.emit('intent:near', { code });
    return true;
  }
  /** Interaction de dernier rang (index.js ne la propose que si rien d'autre n'est disponible). */
  function fallback() {
    const i = invite;
    if (!i) return null;
    if ((ctx.time || 0) >= i.until) { invite = null; return null; }
    if (!g.free()) return null;
    return { d: 0, key: true, text: `Rejoindre ${i.name}`, sub: 'Invitation', action: () => followInvite(i.code) };
  }

  return {
    get point() { return point; },
    get lastNear() { return lastNear; },
    get invite() { return invite; },
    followInvite, fallback, snap,
  };
}
