// Affichage des missions d'agent (lot D) : réticule, marque de touche, aplomb, menaces, outil en main, mini-boss et
// messages radio de Colette. Lit ctx.arms.hud (objet STABLE tenu par gameplay/arms.js) à chaque image ; aucune écriture
// dans la page tant que rien ne change, rien d'affiché quand hud.visible est faux. Styles : .mz-arms-* (ui.css).
//
// createArmsUI(ctx, { prefs, hud, touch }) -> { update(dt), dispose() }
//
// Précisions du contrat :
//  - hud.threats[].ang et arms:hurt.ang : 0 = droit devant la caméra, sens horaire. Une menace déjà dans l'image n'a pas de
//    flèche (l'adversaire montre lui-même qu'il va attaquer) : seules celles qui viennent de côté ou de dos en ont une.
//  - l'état du réticule se lit à sa FORME : ouvert (rien), crochets resserrés (voleur), losange (batterie), cercle barré
//    (passant ou obstacle dans l'axe). La couleur ne fait que doubler l'information.
//  - step.radio (données des missions) : répliques dites l'une après l'autre au début de l'étape.
import { h, clamp, typo } from './util.js';
import { TOOLS } from '@shared/arms.js';
import { MISSION_BY_ID } from '@shared/missions.js';
import { VILLAIN } from '@shared/foes.js';

const NS = 'http://www.w3.org/2000/svg';
const HIT_S = 0.12, DOWN_S = 0.3;       // durée de la marque de touche (s)
const GAP_MIN = 5, GAP_MAX = 64;         // ouverture du réticule (px)
const ARC_R = 40, ARC_LEN = 2 * Math.PI * ARC_R * (150 / 360);
const LINE_S = 4.8, LINE_GAP = 0.5;      // radio : durée d'une réplique, silence entre deux
const RADIO_WAIT = { start: 7.5, step: 1.1 }; // la première laisse passer le bandeau de départ et le premier conseil (tirer)

// Silhouettes des trois outils (jouets : cor de poche, lance-filet à cerceau, gros pinceau), 64 × 36
const TOOL_SVG = {
  pichenette: '<path d="M8 14c0-3 2-5 5-5h17l20-6c3-1 5 1 5 4v18c0 3-2 5-5 4l-20-6H13c-3 0-5-2-5-5z" fill="#ff5f45"/><path d="M50 3c3-1 5 1 5 4v18c0 3-2 5-5 4-2-8-2-18 0-26z" fill="#fff1d0"/><path d="M19 22h8l-2 11h-7z" fill="#1f2c4d"/><circle cx="14" cy="16" r="3.4" fill="#f3b22b"/><path d="M8 16H3M3 12v8" stroke="#f3b22b" stroke-width="2.6" stroke-linecap="round" fill="none"/>',
  epuisette: '<path d="M5 14h30v8H5z" fill="#12a99b"/><path d="M12 22h8l-2 11h-7z" fill="#1f2c4d"/><circle cx="25" cy="25" r="5" fill="#f3b22b"/><circle cx="25" cy="25" r="1.7" fill="#1f2c4d"/><ellipse cx="46" cy="18" rx="10" ry="15" fill="none" stroke="#fff1d0" stroke-width="3"/><path d="M39 9l14 18M37 17l12 14M44 4l11 15M53 9L39 27M55 17L43 31M48 4L37 19" stroke="#fff1d0" stroke-width="1.1" opacity=".75"/>',
  barbouilleur: '<path d="M4 15c0-2 1-3 3-3h26v11H7c-2 0-3-1-3-3z" fill="#fff1d0"/><path d="M10 23h8l-2 10H9z" fill="#1f2c4d"/><rect x="15" y="2" width="14" height="11" rx="3" fill="#ff4f9a"/><rect x="33" y="9" width="7" height="17" rx="1.5" fill="#f3b22b"/><path d="M40 8c8 0 12 2 19 5-3 1-3 3 0 4-3 1-3 3 0 5-6 3-11 5-19 5z" fill="#f0d9a8"/><path d="M50 10.5c4 .8 6 1.5 9 2.5-3 1-3 3 0 4-3 1-3 3 0 5-3 1.5-6 2.6-9 3.4z" fill="#ff4f9a"/>',
};
const toolIcon = (id) => { const s = document.createElement('span'); s.className = 'mz-arms-ico'; s.innerHTML = `<svg viewBox="0 0 64 36" aria-hidden="true">${TOOL_SVG[id] || ''}</svg>`; return s; };
const svg = (tag, attrs, ...kids) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); e.append(...kids); return e; };

export function createArmsUI(ctx, { prefs, hud: host, touch } = {}) {
  const { bus } = ctx;
  const offs = [];
  const on = (ev, fn) => { const off = bus.on(ev, fn); if (typeof off === 'function') offs.push(off); };

  // ------------------------------------------------------------------ réticule
  // quatre traits en croix (rien de visé) et quatre coins en biais (voleur visé) ; seul leur écart au centre change
  const quad = (from, d) => { const move = [], g = [0, 90, 180, 270].map((a) => { const m = svg('g', {}, svg('path', { d })); move.push(m); return svg('g', { transform: `rotate(${a + from})` }, m); }); return { g, move }; };
  const strokes = quad(0, 'M0 0V-9'), corners = quad(45, 'M-6.5 6.5L0 0L6.5 6.5');
  const arcT = svg('circle', { class: 'mz-arms-arc-t', r: ARC_R, 'stroke-dasharray': `${ARC_LEN.toFixed(1)} 999`, transform: 'rotate(15)' });
  const arcF = svg('circle', { class: 'mz-arms-arc-f', r: ARC_R, transform: 'rotate(15)' });
  const arc = svg('g', { class: 'mz-arms-arc' }, arcT, arcF);
  const hitG = svg('g', { class: 'mz-arms-hit' }, svg('path', { d: 'M-9 -9l-8 -8M9 -9l8 -8M9 9l8 8M-9 9l-8 8' }), svg('circle', { r: 17 }));
  const cross = svg('svg', { class: 'mz-arms-cross', viewBox: '-90 -90 180 180', 'aria-hidden': 'true' },
    svg('g', { class: 'mz-arms-strokes' }, ...strokes.g), svg('g', { class: 'mz-arms-corners' }, ...corners.g),
    svg('path', { class: 'mz-arms-dia', d: 'M0 -15L15 0L0 15L-15 0Z' }),
    svg('g', { class: 'mz-arms-no' }, svg('circle', { r: 13 }), svg('path', { d: 'M-9.2 -9.2L9.2 9.2' })),
    svg('circle', { class: 'mz-arms-dot', r: 1.8 }), arc, hitG);

  // ------------------------------------------------------------------ menaces et direction du coup reçu
  const threats = Array.from({ length: 8 }, () => {
    const el = h('div', { class: 'mz-arms-threat', hidden: true });
    el.innerHTML = '<svg viewBox="0 0 44 30" aria-hidden="true"><path class="is-b" d="M22 1L38 29L22 21L6 29Z"/><path class="is-f" d="M22 1L38 29L22 21L6 29Z"/></svg>';
    return { el, f: el.querySelector('.is-f'), on: false, x: NaN, y: NaN, a: NaN, k: -1 };
  });
  const from = h('div', { class: 'mz-arms-from' });
  from.innerHTML = '<svg viewBox="-120 -120 240 240" aria-hidden="true"><path d="M-46 -96A106 106 0 0 1 46 -96L38 -84A92 92 0 0 0 -38 -84Z"/></svg>';
  const edge = h('div', { class: 'mz-arms-edge' });

  // ------------------------------------------------------------------ outil en main
  const tIco = h('span', { class: 'mz-arms-t-ico' }), tName = h('strong', { class: 'mz-arms-t-name' });
  const pips = h('div', { class: 'mz-arms-pips' }), tState = h('span', { class: 'mz-arms-t-state' });
  const nIco = h('span', { class: 'mz-arms-n-ico' }), nKey = h('kbd'), next = h('div', { class: 'mz-arms-next', hidden: true }, nKey, nIco);
  const tool = h('div', { class: 'mz-arms-tool' }, tIco, h('div', { class: 'mz-arms-t-col' }, tName, pips, tState), next);

  // ------------------------------------------------------------------ mini-boss
  // nom, aplomb, puis la mesure : quatre temps qui s'allument (les gros, orange : une onde part) ou, volet ouvert, le temps qu'il reste
  const bName = h('span', { class: 'mz-arms-boss-n' }), bFill = h('i'), bBeats = [0, 1, 2, 3].map(() => h('i')), bLeft = h('i'), bCue = h('b');
  const boss = h('div', { class: 'mz-arms-boss', hidden: true }, bName, h('span', { class: 'mz-arms-boss-bar' }, bFill),
    h('span', { class: 'mz-arms-boss-cue' }, h('span', { class: 'mz-arms-beats' }, ...bBeats), h('span', { class: 'mz-arms-left' }, bLeft), bCue));
  const CUE = { attack: 'Sautez ses ondes !', open: 'Visez la batterie !', call: 'Il appelle ses chaussons !', shut: 'Il se redresse…', coming: 'Tic… tac…', salute: '', down: 'Bonne nuit, patron !' };

  const cueOf = (p) => { const d = ctx.player?.input?.device; return p !== 'attack' ? CUE[p] || '' : d === 'touch' ? 'SAUTER : ses ondes !' : d === 'pad' ? 'A : sautez ses ondes !' : 'Espace : sautez ses ondes !'; };
  const cry = h('div', { class: 'mz-arms-cry' }); // « Derrière vous ! » : une seconde, en grand, sous le réticule
  const root = h('div', { class: 'mz-arms', hidden: true, 'aria-hidden': 'true' }, edge, from, cross, cry, ...threats.map((t) => t.el), tool, boss);

  // ------------------------------------------------------------------ radio de Colette
  const rWho = h('span', { class: 'mz-arms-radio-who' }), rTxt = h('span', { class: 'mz-arms-radio-t' });
  const radio = h('div', { class: 'mz-arms-radio', hidden: true, role: 'status' },
    h('span', { class: 'mz-arms-radio-ico' }, h('i'), h('i'), h('i')), h('span', { class: 'mz-arms-radio-c' }, rWho, rTxt));
  host.append(root, radio);

  const Q = { lines: [], i: 0, t: 0, on: false, who: '' };
  function sayStep(id, i, wait) {
    const def = MISSION_BY_ID?.[id]; if (!def?.arms) return;
    const lines = def.steps?.[i]?.radio;
    hush();
    if (!Array.isArray(lines) || !lines.length) return;
    Q.lines = lines; Q.i = 0; Q.t = wait; Q.who = def.giver?.name || 'Le Bureau';
  }
  const talk = (v) => { if (ctx.arms) ctx.arms.radio = v; }; // un conseil de jeu n'est jamais affiché en même temps
  function hush() { talk(false); Q.angry = false; Q.lines = []; Q.on = false; if (!radio.hidden) radio.hidden = true; }
  function stepRadio(dt) {
    if (!Q.lines.length) return;
    if ((Q.t -= dt) > 0) return;
    if (Q.on) { Q.on = false; talk(false); radio.hidden = true; Q.t = LINE_GAP; if (++Q.i >= Q.lines.length) Q.lines = []; return; }
    rWho.textContent = Q.who; rTxt.textContent = typo(Q.lines[Q.i]); radio.hidden = false; radio.classList.toggle('is-villain', !!Q.angry); Q.on = true; talk(true); Q.t = LINE_S;
    try { ctx.audio?.play?.('babble', { mood: Q.angry ? 'angry' : 'happy', seed: (Q.angry ? 77 : 41) + Q.i, volume: 0.5 }); } catch { /* sons indisponibles */ }
  }
  on('mission:start', (e) => sayStep(e?.id, 0, RADIO_WAIT.start));
  on('mission:step', (e) => { if (Number.isFinite(e?.stepIndex)) sayStep(e.id, e.stepIndex + 1, RADIO_WAIT.step); });
  on('arms:finale', (e) => { const d = MISSION_BY_ID?.[e?.id], t = d?.steps?.[d.steps.length - 1]?.won; hush(); if (t) { Q.lines = [t]; Q.i = 0; Q.t = 0.1; Q.who = d.giver?.name || 'Le Bureau'; } });
  // fin : le chef de la bande appelle, vexé comme un pou
  on('mission:end', (e) => { hush(); const v = e?.outcome === 'success' ? VILLAIN[e.id] : null; if (v) { Q.lines = v.lines; Q.i = 0; Q.t = 2.2; Q.who = v.who; Q.angry = true; } });
  on('mission:start', () => { Q.angry = false; });
  // téléphone debout : le bandeau du nouvel outil et la radio se partagent la même place, la radio attend
  on('ui:banner', (e) => { if (e?.tag !== 'arms:tool' || W > H || !Q.lines.length) return; if (Q.on) { Q.on = false; talk(false); radio.hidden = true; } Q.t = Math.max(Q.t, (Number(e.ms) || 3200) / 1000 + 0.5); });

  // ------------------------------------------------------------------ coup reçu : liseré et direction
  const restart = (el, cls) => { el.classList.remove(cls); void el.getBoundingClientRect(); el.classList.add(cls); };
  on('arms:hurt', (e) => {
    if (!last.vis) return;
    if (Number.isFinite(e?.ang)) from.style.transform = `translate(-50%, -50%) rotate(${(e.ang * 180 / Math.PI).toFixed(1)}deg)`;
    restart(from, 'is-on');
    if (prefs?.fx !== 'off') { edge.style.setProperty('--k', prefs?.fx === 'soft' ? '.5' : '1'); restart(edge, 'is-on'); }
  });

  // un voleur surgit dans le dos : le cri vient du côté où il est
  on('arms:behind', () => { if (!last.vis) return; cry.textContent = typo('Derrière vous !'); restart(cry, 'is-on'); });

  // ------------------------------------------------------------------ mise à jour
  const last = { vis: false, cross: '', gap: -1, hit: '', ap: -1, tool: null, mag: -1, ammo: -1, rel: -2, relTxt: '', nxt: '', key: '', bossOn: false, bossName: '', bossK: -1, bossP: '', bossB: -2, bossR: -1, bossL: -1 };
  const set = (el, cls, v) => el.classList.toggle(cls, v);
  let W = innerWidth, H = innerHeight, half = 0.8, sizeT = 0;

  function hide() {
    last.vis = false; root.hidden = true; cry.classList.remove('is-on'); host.classList.remove('has-arms', 'has-boss');
    from.classList.remove('is-on'); edge.classList.remove('is-on');
    last.bossOn = false; boss.hidden = true;
  }
  function paintTool(H_) {
    const t = TOOLS[H_.tool];
    if (H_.tool !== last.tool) {
      const swap = last.tool != null; last.tool = H_.tool; last.mag = -1;
      tIco.replaceChildren(toolIcon(H_.tool)); tName.textContent = t?.name || ''; tool.style.setProperty('--tool', t?.color || '#fff');
      if (swap) restart(tool, 'is-swap');
    }
    if (H_.mag !== last.mag) {
      last.mag = H_.mag; last.ammo = -1; const many = H_.mag > 12;
      set(pips, 'is-bar', many);
      pips.replaceChildren(...Array.from({ length: many ? 1 : Math.max(0, H_.mag | 0) }, () => h('i')));
    }
    if (H_.ammo !== last.ammo) {
      const was = last.ammo; last.ammo = H_.ammo;
      if (pips.classList.contains('is-bar')) pips.firstChild?.style.setProperty('--f', (H_.mag ? H_.ammo / H_.mag : 0).toFixed(3));
      else { const L = pips.children; for (let i = 0; i < L.length; i++) if (was < 0 || (i < H_.ammo) !== (i < was)) set(L[i], 'is-on', i < H_.ammo); }
      set(tool, 'is-low', H_.mag > 0 && H_.ammo <= H_.mag * 0.25);
    }
    const rel = H_.reload >= 0 ? Math.round(clamp(H_.reload, 0, 1) * 40) / 40 : -1;
    if (rel !== last.rel) {
      if ((rel >= 0) !== (last.rel >= 0)) set(tool, 'is-reload', rel >= 0);
      last.rel = rel; if (rel >= 0) tool.style.setProperty('--r', String(rel));
    }
    const dev = ctx.player?.input?.device || (touch ? 'touch' : 'kbd');
    const txt = rel >= 0 ? 'Recharge' : H_.ammo <= 0 ? (dev === 'touch' ? 'À vide' : dev === 'pad' ? 'À vide · croix ▼' : 'À vide · R') : '';
    if (txt !== last.relTxt) { last.relTxt = txt; tState.textContent = txt; }
    const L = H_.tools, i = L.indexOf(H_.tool), nx = L.length > 1 ? H_.tool + L.length : ''; // les autres outils, dans l'ordre où la touche les donne
    if (nx !== last.nxt) { last.nxt = nx; next.hidden = !nx; if (nx) { nIco.replaceChildren(); for (let j = 1; j < L.length; j++) nIco.append(toolIcon(L[(i + j) % L.length])); } }
    const key = dev === 'touch' ? '' : dev === 'pad' ? '◄ ►' : 'Molette';
    if (key !== last.key) { last.key = key; nKey.textContent = key; nKey.hidden = !key; }
  }
  function paintCross(A, t) {
    if (A.cross !== last.cross) { last.cross = A.cross; cross.dataset.c = A.cross; }
    // resserré sur un voleur ; au demi-pixel près, pour ne pas réécrire la page à chaque image
    const gap = Math.round(clamp(A.cross === 'foe' ? A.spread * 0.8 : A.spread, GAP_MIN, GAP_MAX) * 2) / 2;
    if (gap !== last.gap) { last.gap = gap; const s = `translate(0 ${-gap})`, c = `translate(0 ${-gap - 9})`; for (let i = 0; i < 4; i++) { strokes.move[i].setAttribute('transform', s); corners.move[i].setAttribute('transform', c); } }
    const age = t - A.hitAt, hit = age >= -0.05 && age < (A.hitKind === 'down' ? DOWN_S : HIT_S) ? A.hitKind || 'body' : '';
    if (hit !== last.hit) { last.hit = hit; if (hit) hitG.dataset.k = hit; set(hitG, 'is-on', !!hit); }
    const ap = Math.round(clamp(A.aplomb, 0, 1) * 100);
    if (ap !== last.ap) {
      last.ap = ap; const n = ARC_LEN * ap / 100; // l'arc se referme vers son milieu
      arcF.setAttribute('stroke-dasharray', `${n.toFixed(1)} 999`); arcF.setAttribute('stroke-dashoffset', (-(ARC_LEN - n) / 2).toFixed(1));
      set(arc, 'is-on', ap < 100); set(arc, 'is-low', ap <= 35);
    }
  }
  function paintThreats(T) {
    // écran tactile : jamais sur un bouton (colonnes de 250 px en paysage, bande basse de 240 px en portrait)
    const wide = W > H, rx = touch && wide ? Math.max(110, W / 2 - 270) : Math.min(W * 0.41, H * 0.62), ry = !touch ? H * 0.36 : wide ? Math.min(H * 0.32, H / 2 - 76) : Math.min(H * 0.36, H / 2 - 256);
    for (let i = 0; i < threats.length; i++) {
      const s = T?.[i], u = threats[i], show = !!s?.on && Math.abs(s.ang) > half;
      if (show !== u.on) { u.on = show; u.el.hidden = !show; }
      if (!show) continue;
      const x = Math.round(Math.sin(s.ang) * rx), y = Math.round(-Math.cos(s.ang) * ry), a = Math.round(s.ang * 180 / Math.PI);
      if (x !== u.x || y !== u.y || a !== u.a) { u.x = x; u.y = y; u.a = a; u.el.style.transform = `translate(${x}px, ${y}px) rotate(${a}deg)`; }
      const k = Math.round(clamp(s.k, 0, 1) * 20) / 20;
      if (k !== u.k) { u.k = k; u.f.style.opacity = k ? String(k) : '1'; set(u.el, 'is-hot', k >= 0.85); set(u.el, 'is-who', !k); } // (0 : personne n'attaque, « le plus proche est par là »)
    }
  }
  function update(dt) {
    stepRadio(dt);
    const A = ctx.arms?.hud;
    if (!A || !A.visible || !A.tool) { if (last.vis) hide(); return; }
    if (!last.vis) { last.vis = true; root.hidden = false; host.classList.add('has-arms'); sizeT = 0; }
    if ((sizeT -= dt) <= 0) { sizeT = 0.4; W = innerWidth; H = innerHeight; half = Math.atan(Math.tan((ctx.camera?.fov || 60) * Math.PI / 360) * W / H) * 0.96; }
    paintCross(A, ctx.time || 0);
    paintTool(A);
    paintThreats(A.threats);
    const B = A.boss, bo = !!B?.on;
    if (bo !== last.bossOn) { last.bossOn = bo; boss.hidden = !bo; host.classList.toggle('has-boss', bo); if (bo) hush(); }
    if (bo) {
      if (B.name !== last.bossName) { last.bossName = B.name; bName.textContent = typo(B.name || ''); }
      const k = Math.round(clamp(B.k, 0, 1) * 200) / 200;
      if (k !== last.bossK) { last.bossK = k; bFill.style.setProperty('--f', String(k)); }
      if (B.phase !== last.bossP) { last.bossP = B.phase; boss.dataset.p = B.phase || ''; bCue.textContent = typo(cueOf(B.phase)); if (B.phase === 'salute') restart(boss, 'is-big'); else if (B.phase === 'open') boss.classList.remove('is-big'); }
      if (B.rings !== last.bossR) { last.bossR = B.rings; for (let i = 0; i < 4; i++) set(bBeats[i], 'is-ring', !!(B.rings & (1 << i))); }
      if (B.beat !== last.bossB) { last.bossB = B.beat; for (let i = 0; i < 4; i++) set(bBeats[i], 'is-on', i <= B.beat); }
      const l = Math.round(clamp(B.left || 0, 0, 1) * 40) / 40; if (l !== last.bossL) { last.bossL = l; bLeft.style.setProperty('--f', String(l)); }
    }
  }
  return { update, dispose() { for (const f of offs) f(); root.remove(); radio.remove(); } };
}
