// Monuments et grands repères de la ville courante : construction procédurale, LOD, collisions, éclairage nocturne.
// Contrat : ctx.monuments = { update(dt), get(id), list, stats(), platforms, belvederes }.
// v7 (« La ville à vous ») : m.platform(x, z, hw, hd, y, ry, o) déclare une surface où l'on marche (coordonnées locales,
// y relatif au pied) ; elle est publiée dans ctx.monuments.platforms et remise à ctx.world.addPlatform (réessai chaque
// seconde tant que le module ville n'a pas l'API). o.low : sol du monument (parvis, podium, paliers, marches) porté même
// à moins de 2 m du relief (world/roofs.js, plateformes basses) ; o.yAt(lx, lz) : relief propre de la surface (escalier
// dont les marches varient en travers), (lx, lz) = écart au centre dans le repère de la plateforme, y relatif au pied
// (y = son point le plus haut). m.belvedere(id, { top, look, foot }) déclare un belvédère du
// registre (shared/cities/<ville>/places.js, BELVEDERES). Après la construction de la version lointaine, aucune
// collision ne dépasse pied + hauteur du modèle, ni la plateforme qu'elle porte (on marche dessus).
// Mise au point : ?platforms=1 dessine les plateformes en fil de fer.
// Le module est indépendant de la ville : chaque ville a son registre (monuments/<ville>/index.js, export DEFS :
// id de shared/cities/<ville>/landmarks.js -> fonction de construction), chargé à la demande par import() dynamique.
// Le code d'une ville n'est donc ni chargé ni exécuté dans l'autre.
// Chaque édifice est construit dans un repère local (façade principale vers +Z), posé à heightAt et tourné de
// `rot`. La version lointaine (légère) et les collisions sont créées au démarrage ; la version détaillée n'est
// construite qu'à l'approche du joueur (une par image au plus).
import * as THREE from 'three';
import { createKit, Builder, DEG } from './kit.js';
import { lonLatToXZ } from '@shared/geo.js';

// Registre des belvédères (contrat v7) : repli si shared/cities/<ville>/places.js n'exporte pas encore BELVEDERES.
// ll = point de l'entrée quand ce n'est pas le centre du monument.
const BELV = {
  paris: [
    { id: 'bv_eiffel2', lm: 'eiffel', name: 'Tour Eiffel — 2e étage', h: 116.3 },
    { id: 'bv_eiffel3', lm: 'eiffel', name: 'Tour Eiffel — sommet', h: 280.1 },
    { id: 'bv_arc', lm: 'arc', name: 'Arc de Triomphe — terrasse', h: 49.9 },
    { id: 'bv_notredame', lm: 'notredame', name: 'Notre-Dame — tour sud', h: 69.0 },
    { id: 'bv_sacrecoeur', lm: 'sacrecoeur', name: 'Sacré-Cœur — galerie du dôme', h: 54.1 },
  ],
  toulouse: [
    { id: 'tls_bv_capitole', lm: 'tls_capitole', name: 'Capitole — toit de la façade', h: 18 },
    { id: 'tls_bv_saintsernin', lm: 'tls_saintsernin', name: 'Saint-Sernin — clocher', h: 45 },
    { id: 'tls_bv_ariane', lm: 'tls_citeespace', name: "Cité de l'espace — portique d'Ariane", h: 46, ll: [43.58556, 1.49301] },
    { id: 'tls_bv_teleo', lm: 'tls_teleo', name: 'Téléo — grand pylône', h: 70.4, ll: [43.55517, 1.43357] },
    { id: 'tls_bv_tour', lm: 'tls_tourcontrole', name: 'Tour de contrôle de Blagnac — galerie', h: 38 },
  ],
};

/** Vrai si l'emprise de la collision c recouvre la plateforme p (rétrécie de `shrink` m : se toucher ne compte pas). */
export function covers(c, p, shrink = 0.5) {
  const pc = Math.cos(p.rot || 0), ps = Math.sin(p.rot || 0), hw = Math.max(0.05, p.hw - shrink), hd = Math.max(0.05, p.hd - shrink);
  const inC = (x, z) => {
    const dx = x - c.x, dz = z - c.z;
    if (c.kind === 'circle' || c.r !== undefined) return dx * dx + dz * dz <= c.r * c.r;
    const cs = c.cos ?? Math.cos(c.rot || 0), sn = c.sin ?? Math.sin(c.rot || 0);
    return Math.abs(dx * cs - dz * sn) <= c.hw && Math.abs(dx * sn + dz * cs) <= c.hd;
  };
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
    const lx = (i / 2) * hw, lz = (j / 2) * hd;
    if (inC(p.x + lx * pc + lz * ps, p.z - lx * ps + lz * pc)) return true;
  }
  const dx = c.x - p.x, dz = c.z - p.z;
  return Math.abs(dx * pc - dz * ps) <= hw && Math.abs(dx * ps + dz * pc) <= hd;
}

/** Plafonne les collisions d'un monument : pied + hauteur du modèle, puis dessous des plateformes qu'elles portent.
 *  over (Map collision -> cote) : une collision posée SUR une plateforme (nef sur le podium, garde-corps d'un parvis)
 *  garde son pied au sol mais n'est plafonnée que par les plateformes plus hautes que cette cote. */
export function capCollisions(collisions, platforms, cap, over = null) {
  for (const c of collisions) if (!(c.top <= cap)) c.top = cap;
  for (const p of platforms) for (const c of collisions) {
    const ov = over ? over.get(c) : undefined;
    if (ov !== undefined && p.y <= ov + 0.05) continue;
    if (c.bottom < p.y - 0.05 && c.top > p.y - 0.05 && covers(c, p)) c.top = p.y - 0.05;
  }
}

const REGISTRY = {
  paris: () => import('./paris/index.js'),
  toulouse: () => import('./toulouse/index.js'),
};

export async function createMonuments(ctx, opts = {}) {
  const { scene, camera, bus, LANDMARKS, heightAt, collision, store } = ctx;
  const cityId = ctx.city?.id || 'paris';
  let DEFS = {};
  try { DEFS = (await (REGISTRY[cityId] || REGISTRY.paris)()).DEFS || {}; }
  catch (e) { console.error(`[monuments] registre de ${cityId} indisponible`, e); }
  const q = ctx.quality || 'high';
  const kit = createKit(ctx);
  const lodDist = opts.lodDist ?? (q === 'low' ? 600 : q === 'medium' ? 950 : 1300);
  const seg = q === 'low' ? 0.6 : q === 'medium' ? 0.8 : 1;
  const st = { night: 0, isNight: false, hour: 12, time: 0, sparkle: false, pxScale: 1000, camera };
  const items = new Map(), updaters = [];
  const noCollide = { box() {}, circle() {} };
  const platforms = [], pending = [], belvDecl = new Map(), belvederes = [];
  const pushWorld = (p) => { const add = ctx.world?.addPlatform; if (typeof add !== 'function') return false; try { p.handle = add.call(ctx.world, { x: p.x, z: p.z, hw: p.hw, hd: p.hd, rot: p.rot, y: p.y, low: !!p.low, yAt: p.yAt || null }); } catch (e) { console.warn('[monuments] addPlatform', e); } return true; };
  const flushPlatforms = () => { while (pending.length && pushWorld(pending[0])) pending.shift(); };
  let flushT = 0;

  function buildLevel(item, far) {
    const l = item.landmark, g = new THREE.Group(); g.name = far ? 'loin' : 'pres';
    const B = new Builder({ far, seg, seed: l.id.length * 131 + l.id.charCodeAt(0) });
    const m = {
      B, far, hi: !far, kit, quality: q, landmark: l, root: item.root,
      add: (o) => { g.add(o); return o; },
      collide: far ? item.collide : noCollide,
      // surface où l'on marche (coordonnées locales, y relatif au pied) : seulement avec la version lointaine
      platform: far ? (x, z, hw, hd, y, ry = 0, o = {}) => {
        const [wx, wz] = item.toWorld(x, z), p = { x: wx, z: wz, hw, hd, rot: item.yaw + ry, y: item.y0 + y, lm: l.id };
        if (o.low) p.low = true;
        if (typeof o.yAt === 'function') { const f = o.yAt, y0 = item.y0; p.yAt = (lx, lz) => y0 + f(lx, lz); }
        item.reach = Math.max(item.reach, Math.hypot(x, z) + Math.hypot(hw, hd));
        item.platforms.push(p); platforms.push(p); if (!pushWorld(p)) pending.push(p);
        return p;
      } : () => null,
      // belvédère : top = [x, z, y] (local, y relatif au pied), look = [dx, dz] (local, vers la ville), foot = [x, z] (local,
      // au sol) ou [x, z, y] (pied sur une plateforme du monument : parvis, podium)
      belvedere: far ? (id, o) => {
        const [tx, tz] = item.toWorld(o.top[0], o.top[1]), [lx, lz] = item.toWorld(o.top[0] + o.look[0], o.top[1] + o.look[1]);
        const d = { lm: l.id, top: { x: tx, z: tz, y: item.y0 + o.top[2], yaw: Math.atan2(-(lx - tx), -(lz - tz)) } };
        if (o.foot) { const [fx, fz] = item.toWorld(o.foot[0], o.foot[1]); d.foot = { x: fx, z: fz, y: Number.isFinite(o.foot[2]) ? item.y0 + o.foot[2] : heightAt(fx, fz) }; }
        if (o.footOf) d.footOf = o.footOf;
        belvDecl.set(id, d);
      } : () => {},
      onUpdate: (fn) => updaters.push({ fn, g, item }),
      // hauteur du terrain relative au pied du monument, en coordonnées locales
      ground: (x, z) => { const [wx, wz] = item.toWorld(x, z); return heightAt(wx, wz) - item.y0; },
      // coordonnées locales d'un point donné en latitude / longitude (éléments calés sur des relevés réels)
      ll: (lat, lon) => { const [wx, wz] = lonLatToXZ(lon, lat), dx = wx - l.x, dz = wz - l.z, c = Math.cos(item.yaw), sn = Math.sin(item.yaw); return [dx * c - dz * sn, dx * sn + dz * c]; },
    };
    const res = item.build(m) || {};
    if (res.height) item.height = res.height;
    for (const mesh of B.meshes(kit.main, l.id)) { if (!mesh.geometry.attributes.position.count) continue; mesh.castShadow = !far; mesh.receiveShadow = true; g.add(mesh); }
    item.root.add(g); g.updateMatrixWorld(true);
    return g;
  }

  for (const l of LANDMARKS) {
    const build = DEFS[l.id];
    if (!build || (opts.only && opts.only !== l.id)) continue;
    const yaw = l.rot, y0 = heightAt(l.x, l.z), cs = Math.cos(yaw), sn = Math.sin(yaw);
    const root = new THREE.Group(); root.name = `monument:${l.id}`;
    root.position.set(l.x, y0, l.z); root.rotation.y = yaw;
    const toWorld = (x, z) => [l.x + x * cs + z * sn, l.z - x * sn + z * cs];
    const handles = [], over = new Map();
    const opt = (h, o) => { if (o && Number.isFinite(o.over)) over.set(h, y0 + o.over); handles.push(h); };
    const item = { id: l.id, landmark: l, root, yaw, y0, levels: [null, null], near: false, height: 50, reach: l.radius, collisions: handles, platforms: [], toWorld, build };
    item.collide = {
      // coordonnées locales ; bottom/top relatifs au pied du monument ; o.over : voir capCollisions
      box(x, z, hw, hd, ry = 0, bottom = -1e3, top = 1e4, o = null) { const [wx, wz] = toWorld(x, z); item.reach = Math.max(item.reach, Math.hypot(x, z) + Math.hypot(hw, hd)); opt(collision.addBox({ x: wx, z: wz, hw, hd, rot: yaw + ry, bottom: y0 + bottom, top: y0 + top, tag: 'monument' }), o); },
      circle(x, z, r, bottom = -1e3, top = 1e4, o = null) { const [wx, wz] = toWorld(x, z); item.reach = Math.max(item.reach, Math.hypot(x, z) + r); opt(collision.addCircle({ x: wx, z: wz, r, bottom: y0 + bottom, top: y0 + top, tag: 'monument' }), o); },
    };
    scene.add(root); root.updateMatrixWorld(true);
    item.levels[1] = buildLevel(item, true);
    capCollisions(handles, item.platforms, y0 + item.height, over);
    items.set(l.id, item);
  }

  // ---- belvédères publiés : ceux du registre de la ville dont la plateforme a été posée ----
  let table = BELV[cityId] || [];
  try {
    const B = (await import(`@shared/cities/${cityId}/places.js`)).BELVEDERES;
    if (Array.isArray(B) && B.length) table = B;
  } catch { /* table du contrat */ }
  for (const b of table) {
    const d = belvDecl.get(b.id);
    if (!d) continue;
    belvederes.push({ id: b.id, lm: b.lm || d.lm, name: b.name || b.id, foot: d.foot || null, top: d.top, footOf: d.footOf });
  }
  for (const b of belvederes) {
    if (b.footOf) { const o = belvederes.find((x) => x.id === b.footOf); if (o) b.foot = { x: o.top.x, z: o.top.z, y: o.top.y }; }
    if (!b.foot) b.foot = { x: b.top.x, z: b.top.z, y: heightAt(b.top.x, b.top.z) };
    delete b.footOf;
  }
  if (ctx.params?.get?.('platforms') === '1') {
    const mat = new THREE.LineBasicMaterial({ color: 0x00ff88, depthTest: false, fog: false });
    for (const p of platforms) {
      const g = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => new THREE.Vector3(a * p.hw, 0, b * p.hd))), mat);
      g.position.set(p.x, p.y + 0.05, p.z); g.rotation.y = p.rot; g.renderOrder = 999; g.name = 'monuments:plateforme'; scene.add(g);
    }
  }

  bus?.on?.('env:time', (e) => { if (e && typeof e.night === 'boolean') st.isNight = e.night; });
  let party = 0; // missions d'agent : la Tour scintille (même de jour) quand le Grand Métronome rend ses bruits
  ctx.bus?.on?.('arms:finale', (e) => { if (e?.gala) party = (ctx.time || 0) + (e.sec || 6) + 8; });
  const sparkleForce = ctx.params?.get?.('sparkle');

  function countStats(visibleOnly = true) {
    let calls = 0, tris = 0;
    for (const it of items.values()) it.root.traverse((o) => {
      if (!(o.isMesh || o.isPoints) || !o.geometry) return;
      if (visibleOnly) { for (let p = o; p && p !== it.root.parent; p = p.parent) if (!p.visible) return; }
      const n = o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count;
      calls++; tris += (o.isPoints ? 0 : n / 3) * (o.isInstancedMesh ? o.count : 1);
    });
    return { calls, tris: Math.round(tris) };
  }

  return {
    list: [...items.values()],
    kit,
    platforms, belvederes,
    get(id) { return items.get(id) || null; },
    stats: countStats,
    update(dt) {
      st.time += dt;
      if (pending.length && (flushT += dt) >= 1) { flushT = 0; flushPlatforms(); }
      // heure et nuit : événement env:time, sinon repli sur ctx.env / store
      const h = store?.timeOfDay;
      if (Number.isFinite(h)) st.hour = h;
      if (ctx.env?.isNight) st.isNight = !!ctx.env.isNight();
      st.night += ((st.isNight ? 1 : 0) - st.night) * (1 - Math.exp(-dt / 1.2));
      if (st.night < 0.002) st.night = 0;
      kit.uNight.value = st.night; kit.uTime.value = st.time;
      // scintillement de la Tour Eiffel : 5 premières minutes de chaque heure de nuit
      st.party = party > (ctx.time || 0);
      st.sparkle = sparkleForce != null ? sparkleForce !== '0' : (st.hour - Math.floor(st.hour)) * 60 < 5;
      st.pxScale = (ctx.renderer?.domElement?.height || 720) / (2 * Math.tan((camera.fov || 60) * DEG / 2));
      // LOD (avec hystérésis) ; distance mesurée au bord de l'emprise pour les grands ensembles
      const cx = camera.position.x, cz = camera.position.z;
      let todo = null, todoD = Infinity;
      for (const it of items.values()) {
        const d = Math.hypot(cx - it.landmark.x, cz - it.landmark.z) - Math.max(0, it.reach - 80);
        if (!it.levels[0]) {
          if (d < lodDist * 1.2 && d < todoD) { todo = it; todoD = d; }
          continue;
        }
        const near = d < lodDist * (it.near ? 1.06 : 0.94);
        if (near !== it.near) { it.near = near; it.levels[0].visible = near; it.levels[1].visible = !near; }
      }
      // construction paresseuse de la version détaillée du monument le plus proche qui en est dépourvu
      if (todo) { todo.levels[0] = buildLevel(todo, false); todo.levels[0].visible = false; }
      for (const u of updaters) u.fn(dt, st, u.g.visible);
    },
  };
}
