// L'Aile, un but dans les airs (contrat v7, chantier V3) : cibles d'atterrissage notées, anneaux à traverser, carnet de vol.
// Trois cibles par belvédère, tirées de façon déterministe des places, parcs et aires dégagées de la ville ; la note va à
// la PREMIÈRE pose après le saut, quel que soit le nombre d'ouvertures de l'Aile. Aucun argent : tout reste dans la
// sauvegarde locale du compte (save.data.air). Qualité basse : pas d'anneaux (aucune géométrie ajoutée).
import { BELVEDERES, RDV_POINTS } from './places.js';
import { ICON } from './markers.js';
import { scoreFor, pickTargets } from './airpure.js';

const fin = Number.isFinite;
const TARGET_R = 14, NOTE_R = 40;      // rayon affiché d'une cible ; note jusqu'à 40 m
const PLATFORM_R = 45;                 // sur la plateforme : à moins de 45 m en plan du sommet
const LIVE_MAX = 120;                  // s : cibles allumées 120 s au plus après le saut
const AGAIN_SEC = 20;                  // « Remonter au belvédère » proposé 20 s après la pose
const EDGE = 230;                      // m à l'intérieur de l'emprise (bande de vent de 200 m + rayon de note de 30 m)
const RANGE_MAX = 1200, GLIDE = 4.6;   // portée = min(1 200, 4,6 x hauteur)
const RING_R = 6, RING_FR = [0.12, 0.24, 0.36, 0.48, 0.6], RING_SLOPE = 5.0, RING_CLEAR = 8;
const AREA_KINDS = { pedestrian: 1, cobble: 1, gravel: 1, grass: 1, pitch: 1 };
const HINT_FLIGHTS = 3;                // l'invite « Saut : ouvrir l'Aile » jusqu'au 3e vol du compte
const noop = () => {};

export { scoreFor, pickTargets };
/** Centre d'un polygone [[x, z], ...] (moyenne des sommets : stable et suffisant pour une place). Pur. */
function center(poly) {
  if (!Array.isArray(poly) || poly.length < 3) return null;
  let x = 0, z = 0;
  for (const p of poly) { x += p[0]; z += p[1]; }
  return { x: x / poly.length, z: z / poly.length };
}

export function createAir(g) {
  const { ctx, bus, store } = g;
  const THREE = ctx.THREE;
  const hOf = new Map((BELVEDERES || []).map((b) => [b.id, b.h]));
  const cache = new Map(); // id du belvédère -> [cibles]
  let cands = null;
  let live = null;   // { b, targets, rings, phase: 'armed' | 'flight', t0, sx, sz, glided, passed, groundT }
  let again = null;  // { b, until } : « Remonter au belvédère »
  const fairTold = new Set();

  const has = (cap) => { try { return !!ctx.net?.has?.(cap); } catch { return false; } };
  const data = () => {
    const d = g.save.data;
    if (!d.air || typeof d.air !== 'object') d.air = { best: {}, flights: 0, bestDist: 0, bestSec: 0 };
    if (!d.air.best || typeof d.air.best !== 'object') d.air.best = {};
    return d.air;
  };

  // ---------------------------------------------------------------- cibles
  function clearSpot(x, z) {
    const B = ctx.BOUNDS, w = ctx.world;
    if (B && (x < B.minX + EDGE || x > B.maxX - EDGE || z < B.minZ + EDGE || z > B.maxZ - EDGE)) return false;
    try {
      if (w?.inBuilding?.(x, z, 8)) return false;
      if (w?.isWater?.(x, z)) return false;
      if (w?.roofAt && w.roofAt(x, z) !== undefined) return false;
    } catch { /* module ville indisponible : on garde le point */ }
    return true;
  }
  function streetName(x, z) {
    try { const n = g.roads.nearest(x, z, 300, g.isWalkable); return n?.road?.name || ''; } catch { return ''; }
  }
  function candidates() {
    if (cands) return cands;
    const wd = ctx.worldData || {}, out = [];
    const add = (poly, name) => { const c = center(poly); if (c) out.push({ x: c.x, z: c.z, label: name || '' }); };
    for (const p of wd.plazas || []) add(p.polygon, p.name);
    for (const p of wd.parks || []) add(p.polygon, p.name);
    for (const a of wd.pois?.areas || []) if (AREA_KINDS[a.kind]) add(a.polygon, a.name);
    cands = out;
    return out;
  }
  function range(b) {
    let h = hOf.get(b.id);
    if (!(h > 0)) h = b.top.y - g.groundY(b.foot.x, b.foot.z);
    return Math.min(RANGE_MAX, GLIDE * Math.max(10, h));
  }
  /** Les cibles d'un belvédère (calculées une fois) : [{ id, x, z, y, r, label, dist, best }]. */
  function targetsFor(b) {
    let t = cache.get(b.id);
    if (t) return t;
    const top = b.top, R = range(b);
    const near = (list) => list.filter((c) => { const d = Math.hypot(c.x - top.x, c.z - top.z); return d >= 0.3 * R && d <= 0.95 * R && clearSpot(c.x, c.z); });
    let pool = near(candidates());
    let pick = pickTargets(pool, top, R);
    if (pick.length < 3) { // repli : les points de rendez-vous de la ville
      pool = pool.concat(near((RDV_POINTS || []).map((p) => ({ x: p.x, z: p.z, label: p.label }))));
      pick = pickTargets(pool, top, R);
    }
    if (pick.length < 3) { // repli : points de trottoir dégagés, tirés de façon déterministe autour du sommet
      const extra = [];
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6, k = i % 2 ? 0.65 : 0.5;
        let p = null;
        try { p = g.accessPoint(top.x + Math.sin(a) * R * k, top.z + Math.cos(a) * R * k); } catch { p = null; }
        if (p && clearSpot(p.x, p.z)) extra.push({ x: p.x, z: p.z, label: '' });
      }
      pick = pickTargets(pool.concat(extra), top, R);
      if (!pick.length && extra.length) pick = [{ ...extra[0], dist: Math.hypot(extra[0].x - top.x, extra[0].z - top.z), az: 0 }];
      if (!pick.length) { // jamais 0 cible : le point de chaussée le plus proche de la mi-portée, sans filtre
        const p = g.roadPoint(top.x, top.z + R * 0.5, 600);
        pick = [{ x: p.x, z: p.z, label: '', dist: Math.hypot(p.x - top.x, p.z - top.z), az: 0 }];
      }
    }
    t = pick.map((c, i) => ({ id: `${b.id}:t${i + 1}`, belv: b.id, x: c.x, z: c.z, y: g.groundY(c.x, c.z), r: TARGET_R, label: c.label || streetName(c.x, c.z) || b.name, dist: Math.round(c.dist) }));
    cache.set(b.id, t);
    return t;
  }
  function allTargets() {
    const out = [], best = data().best;
    for (const b of g.belv?.items || []) for (const t of targetsFor(b)) out.push({ ...t, best: best[t.id] || 0 });
    return out;
  }

  // ---------------------------------------------------------------- anneaux (qualités moyenne et haute)
  let ringMesh = null;
  const m4 = THREE ? new THREE.Matrix4() : null, q4 = THREE ? new THREE.Quaternion() : null, v3 = THREE ? new THREE.Vector3() : null, s3 = THREE ? new THREE.Vector3(1, 1, 1) : null, e3 = THREE ? new THREE.Euler() : null;
  function ringsFor(b, t) {
    if (!THREE || ctx.quality === 'low' || !t) return [];
    const top = b.top, dx = t.x - top.x, dz = t.z - top.z, D = Math.hypot(dx, dz);
    if (D < 60) return [];
    const ux = dx / D, uz = dz / D, out = [];
    for (const f of RING_FR) {
      const x = top.x + dx * f, z = top.z + dz * f, y = top.y - (D * f) / RING_SLOPE;
      let floor = g.groundY(x, z);
      try { const r = ctx.world?.roofAt?.(x, z); if (fin(r) && r > floor) floor = r; } catch { /* sans toits */ }
      if (y - floor < RING_CLEAR) continue; // trop près d'un toit ou du sol
      out.push({ x, y, z, ux, uz, s: null, hit: false });
    }
    return out;
  }
  function showRings(rings) {
    if (!THREE || !rings.length) { if (ringMesh) ringMesh.visible = false; return; }
    if (!ringMesh) {
      // un seul InstancedMesh : tore de 6 m, 4 x 12 segments = 96 triangles, sans ombre
      const geo = new THREE.TorusGeometry(RING_R, 0.3, 4, 12);
      const mat = new THREE.MeshBasicMaterial({ color: 0xffd60a, transparent: true, opacity: 0.85, depthWrite: false, fog: false, toneMapped: false });
      ringMesh = new THREE.InstancedMesh(geo, mat, RING_FR.length);
      ringMesh.name = 'gameplay-air-rings'; ringMesh.renderOrder = 22; ringMesh.castShadow = false; ringMesh.receiveShadow = false; ringMesh.frustumCulled = false;
      ctx.scene.add(ringMesh);
    }
    for (let i = 0; i < RING_FR.length; i++) {
      const r = rings[i];
      if (!r || r.hit) { m4.makeScale(0, 0, 0); ringMesh.setMatrixAt(i, m4); continue; }
      e3.set(0, Math.atan2(r.ux, r.uz), 0); q4.setFromEuler(e3); v3.set(r.x, r.y, r.z);
      m4.compose(v3, q4, s3); ringMesh.setMatrixAt(i, m4);
    }
    ringMesh.count = RING_FR.length;
    ringMesh.instanceMatrix.needsUpdate = true;
    ringMesh.visible = true;
  }
  function updateRings(p) {
    const L = live;
    if (!L || !L.rings.length) return;
    for (let i = 0; i < L.rings.length; i++) {
      const r = L.rings[i];
      if (r.hit) continue;
      const s = (p.x - r.x) * r.ux + (p.z - r.z) * r.uz; // côté du plan de l'anneau
      const prev = r.s; r.s = s;
      if (prev === null || (prev < 0) === (s < 0)) continue;
      if (Math.hypot(p.x - r.x, p.y + 1 - r.y, p.z - r.z) > RING_R) continue;
      r.hit = true; L.passed++;
      bus.emit('air:ring', { i, n: L.rings.length, k: L.passed });
      showRings(L.rings);
    }
  }

  // ---------------------------------------------------------------- vol
  function setMarkers() {
    if (!live) { g.markers.clear('air'); return; }
    const best = data().best;
    g.markers.set('air', live.targets.map((t, i) => ({ x: t.x, z: t.z, y: t.y, color: (best[t.id] || 0) >= 100 ? '#3ddc84' : '#ff7a1a', icon: ICON.target, radius: t.r, beamH: 140, beamR: 1.6, range: 2600, iconSize: 3, iconY: 7, star: i === 0 })));
  }
  function arm(b) {
    const targets = targetsFor(b);
    live = { b, targets, rings: ringsFor(b, targets[0]), phase: 'armed', t0: 0, sx: b.top.x, sz: b.top.z, glided: false, passed: 0, groundT: 0 };
    again = null;
    setMarkers(); showRings(live.rings);
  }
  function disarm() {
    live = null;
    setMarkers(); showRings([]);
  }
  /** Première pose après le saut : la note. */
  function land(x, z) {
    const L = live;
    if (!L || L.phase !== 'flight') return;
    const a = data(), now = ctx.time || 0;
    const dist = Math.round(Math.hypot(x - L.sx, z - L.sz)), sec = Math.round((now - L.t0) * 10) / 10;
    let t = null, d = Infinity;
    for (const c of L.targets) { const dd = Math.hypot(c.x - x, c.z - z); if (dd < d) { d = dd; t = c; } }
    if (d > NOTE_R) t = null;
    const ringsN = L.rings.length, rings = L.passed;
    let distRecord = false;
    if (L.glided) {
      a.flights = (a.flights || 0) + 1;
      if (dist > (a.bestDist || 0)) { distRecord = (a.bestDist || 0) > 0 || !t; a.bestDist = dist; }
      if (sec > (a.bestSec || 0)) a.bestSec = sec;
    }
    if (t) {
      const score = scoreFor(d), prev = a.best[t.id] || 0, record = score > prev;
      if (record) a.best[t.id] = score;
      g.save.write();
      bus.emit('air:result', { belv: L.b.id, target: t.id, label: t.label, d: Math.round(d * 10) / 10, score, best: Math.max(prev, score), record, rings, ringsN, dist, sec });
      const sub = [t.label, ringsN ? `anneaux ${rings}/${ringsN}` : '', record && prev > 0 ? 'record battu' : ''].filter(Boolean).join(' · ');
      bus.emit('ui:banner', { kind: record ? 'gold' : 'ok', eyebrow: score >= 100 ? 'Dans le mille !' : 'L\'Aile', title: `Cible : ${score}/100`, sub, sound: record ? 'record' : null });
    } else {
      g.save.write();
      bus.emit('air:result', { belv: L.b.id, target: null, label: '', d: null, score: null, best: 0, record: false, rings, ringsN, dist, sec });
      if (L.glided && distRecord) g.toast(`Vol de ${dist} m`, 'success');
    }
    again = { b: L.b, until: now + AGAIN_SEC };
    disarm();
  }
  bus.on('player:glide', () => {
    if (live) live.glided = true;
    // équité : planer pendant une épreuve au sol retire record et prime vedette (une annonce par activité)
    const m = g.missions?.active, j = store.job, d = store.dare;
    const key = m ? 'm:' + m.def.id + ':' + (m.startedAt ?? '') : j ? 'j:' + (j.id ?? '') : d && d.mine ? 'd:' + (d.id ?? '') : null;
    if (!key || fairTold.has(key)) return;
    fairTold.add(key);
    bus.emit('ui:banner', { kind: 'info', eyebrow: 'Aile ouverte', title: 'Temps non classé', sub: 'Ni record ni prime vedette cette fois.' });
  });
  bus.on('mission:end', () => { for (const k of fairTold) if (k.startsWith('m:')) fairTold.delete(k); });
  bus.on('player:glideEnd', (e) => {
    if (!live || live.phase !== 'flight' || !e) return;
    if (e.how === 'land' || e.how === 'water') { const p = g.playerPos(); land(fin(e.x) ? e.x : p.x, fin(e.z) ? e.z : p.z); }
  });

  let tick = 0;
  function update(dt) {
    const pl = ctx.player;
    if (!pl) return;
    const p = g.playerPos();
    if (live && live.phase === 'flight') updateRings(p); // chaque image : un plan se traverse en 1/10 s
    tick += dt;
    if (tick < 0.1) return;
    const step = tick; tick = 0;
    const now = ctx.time || 0;
    if (again && now >= again.until) again = null;
    const foot = pl.mode !== 'vehicle';
    const on = foot && g.belv?.roofOn && has('wing') ? g.belv.platformOf(p.x, p.z, p.y, PLATFORM_R) : null;
    if (!live) { if (on && pl.grounded !== false && !g.photo()) arm(on); return; }
    if (live.phase === 'armed') {
      if (on) { if (on !== live.b) arm(on); return; }
      // a quitté la plateforme : en l'air = le vol commence ; au sol (ascenseur) = rien à noter
      if (foot && (pl.grounded === false || pl.gliding)) { live.phase = 'flight'; live.t0 = now; live.groundT = 0; for (const r of live.rings) r.s = null; } else disarm();
      return;
    }
    // en vol : première pose (au sol ou sur un toit), 120 s au plus
    if (now - live.t0 > LIVE_MAX) { disarm(); return; }
    if (pl.grounded !== false && !pl.gliding) { live.groundT += step; if (live.groundT >= 0.2) land(p.x, p.z); } else live.groundT = 0;
  }

  function collect(px, pz, out) {
    const pl = ctx.player;
    // « Remonter au belvédère » : 20 s après la pose d'un vol parti d'un belvédère
    if (again && pl?.mode !== 'vehicle') {
      out.push({ d: 50, key: true, text: 'Remonter au belvédère', sub: again.b.name, action: () => {
        const b = again?.b;
        if (!b) return;
        if (!g.free()) { g.toast('Terminez d\'abord votre activité en cours.', 'info'); return; }
        if (g.belv?.lift(b, true)) again = null;
      } });
    }
    // jusqu'au 3e vol du compte : l'Aile se rappelle au joueur dès qu'elle peut s'ouvrir
    let can = false;
    try { can = !!pl?.wing?.can?.(); } catch { can = false; }
    if (can && (data().flights || 0) < HINT_FLIGHTS) out.push({ d: 0, key: false, text: 'Saut : ouvrir l\'Aile', sub: '', action: noop });
  }

  return {
    update, collect, targetsFor, allTargets,
    get live() { return live; },
    get state() {
      const a = data(), targets = allTargets();
      let done = 0, sum = 0;
      for (const t of targets) { if (t.best > 0) done++; sum += t.best; }
      return {
        targets,
        stats: { flights: a.flights || 0, bestDist: a.bestDist || 0, bestSec: a.bestSec || 0, done, total: targets.length, sum },
        live: live ? { belv: live.b.id, phase: live.phase, targets: live.targets, rings: live.passed, ringsN: live.rings.length } : null,
      };
    },
  };
}
