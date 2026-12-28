// Tests des événements de la ville (lot A) : fonctions pures (libellés, tirages, services) et cycle de vie de
// ctx.cityEvents sans rendu (claim, resolve, douse, nearest, bus 'city:event', secours IA).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
// events.js importe '@shared/…' (carte d'import du navigateur) : même correspondance pour Node
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { if (s.startsWith('@shared/')) return n(${JSON.stringify(pathToFileURL(ROOT).href)} + 'shared/' + s.slice(8), c); return n(s, c); }`));
const E = await import('./events.js');
const { streetPhrase, eventLabel, radioText, pickKind, nextDelay, lifeOf, serviceOf, dispatchType, nearestOpen, canAnnounce, yawTo, KINDS, createCityEvents } = E;

/** Contexte minimal sans THREE ni scène : bus synchrone, horloge à la main. */
function fakeCtx(extra = {}) {
  const handlers = new Map(), sent = [];
  const bus = {
    on(n, f) { if (!handlers.has(n)) handlers.set(n, []); handlers.get(n).push(f); },
    emit(n, p) { sent.push([n, p]); for (const f of handlers.get(n) || []) f(p); },
  };
  const ctx = { bus, time: 0, quality: 'medium', params: new URLSearchParams('events=0'), player: { mode: 'foot', pos: { x: 0, y: 0, z: 0 } }, ...extra };
  return { ctx, sent };
}

test('streetPhrase : type de voie en minuscule, autres noms précédés d’un tiret', () => {
  assert.equal(streetPhrase('Rue Lepic'), 'rue Lepic');
  assert.equal(streetPhrase('Avenue Junot'), 'avenue Junot');
  assert.equal(streetPhrase('Boulevard de Clichy'), 'boulevard de Clichy');
  assert.equal(streetPhrase('Allées Jean Jaurès'), 'allées Jean Jaurès');
  assert.equal(streetPhrase('Les Halles'), '— Les Halles');
  assert.equal(streetPhrase(''), '');
  assert.equal(streetPhrase(null), '');
  assert.equal(streetPhrase('  Quai de Tounis '), 'quai de Tounis');
});

test('eventLabel / radioText : libellés en français', () => {
  assert.equal(eventLabel('feu', 'rue Lepic'), 'Incendie rue Lepic');
  assert.equal(eventLabel('chat', 'rue Lepic'), 'Chat coincé, rue Lepic');
  assert.equal(eventLabel('concert', 'place du Tertre'), 'Concert de rue, place du Tertre');
  assert.equal(eventLabel('malaise', ''), 'Malaise dans le quartier');
  assert.equal(eventLabel('fuyard', '— Les Halles'), 'Voleur en fuite — Les Halles');
  assert.equal(radioText('Incendie rue Lepic'), 'Radio : incendie rue Lepic');
  for (const k of KINDS) assert.ok(eventLabel(k, 'rue X').length > 6, k);
});

test('pickKind : couvre tous les types, respecte skip, reste dans la liste', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) seen.add(pickKind(i / 200));
  assert.deepEqual([...seen].sort(), [...KINDS].sort());
  for (let i = 0; i < 50; i++) assert.notEqual(pickKind(i / 50, 'feu'), 'feu');
  assert.ok(KINDS.includes(pickKind(0.999999)));
  assert.equal(pickKind(0), 'feu');
});

test('nextDelay / lifeOf : bornes du directeur et durée de vie', () => {
  assert.equal(nextDelay(0, 'medium'), 40);
  assert.equal(nextDelay(1, 'high'), 90);
  assert.equal(nextDelay(0, 'low'), 60);
  assert.equal(nextDelay(1, 'low'), 135);
  assert.equal(nextDelay(5, 'medium'), 90);
  assert.equal(lifeOf(0), 180);
  assert.equal(lifeOf(1), 240);
});

test('serviceOf / dispatchType : service attendu et véhicule IA', () => {
  assert.equal(serviceOf('feu'), 'pompiers');
  assert.equal(serviceOf('chat'), 'pompiers');
  assert.equal(serviceOf('malaise'), 'vsav');
  assert.equal(serviceOf('fuyard'), 'police');
  assert.equal(serviceOf('concert'), null);
  assert.equal(serviceOf('accident', 0.1), 'vsav');
  assert.equal(serviceOf('accident', 0.9), 'police');
  assert.equal(dispatchType('feu', 'pompiers'), 'pompier_fpt');
  assert.equal(dispatchType('feu', 'pompiers', 5), 'pompier_fpt');
  assert.equal(dispatchType('feu', 'pompiers', 12), 'pompier_echelle'); // (fenêtre haute : la grande échelle)
  assert.equal(dispatchType('chat', 'pompiers'), 'pompier_echelle');
  assert.equal(dispatchType('malaise', 'vsav'), 'pompier_vsav');
  assert.equal(dispatchType('fuyard', 'police'), 'police_patrouille');
  assert.equal(dispatchType('concert', null), null);
});

test('nearestOpen : seulement les événements ouverts du service, au plus près', () => {
  const L = [
    { state: 'open', service: 'vsav', x: 100, z: 0 },
    { state: 'claimed', service: 'vsav', x: 10, z: 0 },
    { state: 'open', service: 'pompiers', x: 5, z: 0 },
    { state: 'open', service: 'vsav', x: 50, z: 0 },
  ];
  assert.equal(nearestOpen(L, 'vsav', 0, 0), L[3]);
  assert.equal(nearestOpen(L, 'vsav', 0, 0, 40), null);
  assert.equal(nearestOpen(L, 'pompiers', 0, 0, 900), L[2]);
  assert.equal(nearestOpen(L, 'police', 0, 0), null);
});

test('canAnnounce / yawTo', () => {
  assert.equal(canAnnounce(300, 10, -Infinity), true);
  assert.equal(canAnnounce(700, 10, -Infinity), false);
  assert.equal(canAnnounce(100, 50, 20), false);
  assert.equal(canAnnounce(100, 70, 20), true);
  // avant = (-sin yaw, -cos yaw) : regarder vers -z donne 0, vers -x donne π/2
  assert.ok(Math.abs(yawTo(0, 0, 0, -10)) < 1e-9);
  assert.ok(Math.abs(yawTo(0, 0, -10, 0) - Math.PI / 2) < 1e-9);
});

test('cycle de vie sans rendu : start, claim, douse jusqu’à done, nearest', () => {
  const { ctx, sent } = fakeCtx();
  const ce = createCityEvents({ ctx, toast: () => {} });
  assert.equal(ctx.cityEvents, ce);
  const f = ce._inject('feu', 10, 0, { street: 'Rue Lepic' });
  assert.equal(f.label, 'Incendie rue Lepic');
  assert.equal(f.state, 'open');
  assert.equal(f.service, 'pompiers');
  assert.ok(f.fire > 0 && f.fire <= 1);
  assert.match(f.id, /^ev\d+$/);
  assert.ok(f.fx && Number.isFinite(f.fx.y));
  assert.equal(ce.nearest('pompiers', 0, 0, 900), f);
  assert.equal(ce.claim(f.id, 'player'), true);
  assert.equal(ce.claim(f.id, 'ai'), false);
  assert.equal(f.claimedBy, 'player');
  assert.equal(ce.nearest('pompiers', 0, 0, 900), null);
  ce.douse(f.id, 0.3);
  assert.equal(f.state, 'claimed');
  ce.douse(f.id, 5);
  assert.equal(f.fire, 0);
  assert.equal(f.state, 'done');
  const evs = sent.filter(([n]) => n === 'city:event').map(([, p]) => p.ev);
  assert.deepEqual(evs, ['start', 'claim', 'done']);
  // un événement terminé reste un moment dans la liste, puis sort sans 'end'
  assert.ok(ce.list.includes(f));
  ctx.time = 30; ce.update(0.1);
  assert.ok(!ce.list.includes(f));
  assert.ok(!sent.some(([n, p]) => n === 'city:event' && p.ev === 'end'));
  ce.dispose();
});

test('délai dépassé : end ; concert sans service', () => {
  const { ctx, sent } = fakeCtx();
  const ce = createCityEvents({ ctx, toast: () => {} });
  const c = ce._inject('concert', 0, 0);
  assert.equal(c.service, null);
  assert.equal(ce.claim('nope', 'player'), false);
  ctx.time = 400; ce.update(0.1);
  assert.ok(!ce.list.includes(c));
  assert.ok(sent.some(([n, p]) => n === 'city:event' && p.ev === 'end' && p.event === c));
  ce.dispose();
});

test('secours IA : dispatch appelé, claim ai, résolu 40 s après secours:scene', () => {
  const calls = [];
  const { ctx, sent } = fakeCtx({ traffic: { secours: { dispatch: (type, o) => { calls.push([type, o.eventId]); return { id: 'sec1', eventId: o.eventId, vehicle: null, state: 'route' }; } } } });
  const ce = createCityEvents({ ctx, toast: () => {} });
  const m = ce._inject('malaise', 0, 0);
  ctx.time = 45; ce.update(0.1);
  assert.deepEqual(calls, [['pompier_vsav', m.id]]);
  assert.equal(m.state, 'claimed');
  assert.equal(m.claimedBy, 'ai');
  ctx.time = 50; ctx.bus.emit('secours:scene', { run: { id: 'sec1' }, eventId: m.id });
  ctx.time = 80; ce.update(0.1);
  assert.equal(m.state, 'claimed');
  ctx.time = 91; ce.update(0.1);
  assert.equal(m.state, 'done');
  const done = sent.find(([n, p]) => n === 'city:event' && p.ev === 'done');
  assert.equal(done[1].event, m);
  ce.dispose();
});

test('secours IA absents : claim ai puis résolution simulée', () => {
  const { ctx } = fakeCtx();
  const ce = createCityEvents({ ctx, toast: () => {} });
  const m = ce._inject('chat', 0, 0);
  ctx.time = 45; ce.update(0.1);
  assert.equal(m.claimedBy, 'ai');
  ctx.time = 45 + 46 + 41; ce.update(0.1);
  assert.equal(m.state, 'done');
  ce.dispose();
});

test('directeur : ?events=0 n’en lance aucun ; resolve ignore un id inconnu', () => {
  const { ctx } = fakeCtx();
  ctx.params = new URLSearchParams('events=0&autostart=1');
  const ce = createCityEvents({ ctx, toast: () => {} });
  for (let i = 0; i < 100; i++) { ctx.time += 5; ce.update(5); }
  assert.equal(ce.list.length, 0);
  ce.resolve('ev999', 'player');
  ce.douse('ev999', 1);
  ce.spray('k', null, { x: 0, y: 0, z: 0 });
  ce.dispose();
});

test('intégration : camion des secours IA pris par le joueur -> événement rendu (release), pas de résolution IA', () => {
  const truck = { id: 'fpt' };
  const { ctx, sent } = fakeCtx({ traffic: { secours: { dispatch: (type, o) => ({ id: 'sec1', eventId: o.eventId, vehicle: truck, state: 'route' }) } } });
  const ce = createCityEvents({ ctx, toast: () => {} });
  const f = ce._inject('feu', 0, 0);
  ctx.time = 45; ce.update(0.1);
  assert.equal(f.claimedBy, 'ai');
  ctx.time = 50; ctx.bus.emit('secours:scene', { run: { id: 'sec1' }, eventId: f.id });
  ctx.bus.emit('player:enterVehicle', { vehicle: { id: 'autre' } }); // un autre véhicule : rien ne change
  assert.equal(f.state, 'claimed');
  ctx.time = 55; ctx.bus.emit('player:enterVehicle', { vehicle: truck });
  assert.equal(f.state, 'open');
  assert.equal(f.claimedBy, null);
  assert.ok(sent.some(([n, p]) => n === 'city:event' && p.ev === 'release' && p.event === f));
  assert.equal(ce.nearest('pompiers', 0, 0, 100), f);
  // plus de résolution IA 40 s après la scène, ni de nouvel appel avant AI_RETAKE (60 s)
  ctx.time = 100; ce.update(0.1);
  assert.equal(f.state, 'open');
  // le joueur le réclame puis abandonne : release le rend encore
  assert.equal(ce.claim(f.id, 'player'), true);
  assert.equal(ce.release(f.id), true);
  assert.equal(f.state, 'open');
  assert.equal(ce.release(f.id), false); // déjà ouvert
  ce.dispose();
});

test('windowGrid : même grille que les façades dessinées ; windowFire : les voisines ne prennent qu’à feu fort', () => {
  for (const style of [0, 1, 2, 3, 5, 6, 7]) for (const [L, h] of [[9, 8], [14, 18], [23, 21], [40, 30]]) {
    const g = E.windowGrid(L, h, style);
    assert.ok(Math.abs(g.rdc + g.nF * g.fH - g.he) < 1e-6 || style > 5.5, `étages jusqu’à l’égout (style ${style})`);
    assert.ok(Math.abs(g.nB * g.bw - L) < 1e-9, 'baies sur toute la longueur');
    assert.ok(g.hw * 2 < g.bw && g.cy - g.hh >= 0 && g.cy < g.fH + 0.5, 'la fenêtre tient dans sa travée');
  }
  assert.equal(E.windowFire(0, 0.6), 0.6);
  assert.equal(E.windowFire(1, 0.6), 0);
  assert.ok(E.windowFire(1, 0.85) > 0.5 && E.windowFire(2, 0.8) === 0);
  assert.equal(E.windowFire(2, 1), 1);
});

test('chat : holdCat — saut (jump) puis tenu (held) dans la nacelle, relâché il revient à sa branche, sauvé il saute au sol', async () => {
  const THREE = await import('three'), { createCatKit } = await import('./cat.js');
  const { ctx } = fakeCtx();
  const ce = createCityEvents({ ctx, toast: () => {} });
  const m = ce._inject('chat', 0, 0), st = ce._debug.stages.get(m.id), pose = { x: m.fx.x, y: m.fx.y - 0.6, z: m.fx.z - 1.2, yaw: 0.5 };
  assert.equal(ce.holdCat(m.id, pose), null, 'chat pas construit');
  assert.equal(ce.holdCat('ev999', pose), null, 'événement inconnu');
  const cat = st.cat = createCatKit(THREE, {}).make('gris'), pos = cat.group.position;
  st.aiAt = Infinity; st.tEnd = 1e9;
  const run = (sec, p) => { let r; for (let i = 0; i < sec * 60; i++) { if (p) r = ce.holdCat(m.id, p); ctx.time += 1 / 60; ce.update(1 / 60); } return r; };
  run(0.5);
  assert.ok(pos.distanceTo(new THREE.Vector3(m.fx.x, m.fx.y - 0.05, m.fx.z)) < 1e-6, 'perché');
  assert.equal(run(0.5, pose), 'jump');
  assert.ok(pos.y > pose.y, 'en l’air');
  assert.equal(run(0.6, pose), 'held');
  pose.x += 1; pose.y -= 1;
  assert.equal(run(0.3, pose), 'held');
  assert.ok(Math.hypot(pos.x - pose.x, pos.y - pose.y, pos.z - pose.z) < 1e-6 && cat.mode === 'assis', 'il suit la nacelle');
  assert.equal(ce.holdCat(m.id, null), null);
  run(1.5);
  assert.ok(Math.hypot(pos.x - m.fx.x, pos.z - m.fx.z) < 1e-6 && cat.mode === 'tapi', 'revenu sur sa branche');
  run(1.2, pose); run(1.6 + 1); // nacelle qui n'appelle plus : il rentre aussi
  assert.equal(cat.mode, 'tapi');
  run(1.2, pose);
  ce.resolve(m.id, 'player');
  assert.equal(ce.holdCat(m.id, pose), null, 'événement fini');
  let trunk = false;
  for (let i = 0; i < 9 * 60; i++) { run(1 / 60); if (cat.mode === 'tronc') trunk = true; }
  assert.ok(!trunk && st.catEnd && cat.mode === 'assis' && pos.y < 0.05, 'au sol, assis, sans passer par le tronc');
  ce.dispose();
});

test('accident : une voiture percutée est rendue à la physique, puis reposée ; ni prise ni oubliée', () => {
  const { ctx } = fakeCtx();
  const ce = createCityEvents({ ctx, toast: () => {} });
  const ev = ce._inject('accident', 0, 0), st = ce._debug.stages.get(ev.id);
  const poses = [];
  const v = { id: 'evt:9', remote: true, driver: null, pos: { x: 1, y: 2, z: 3 }, vel: { x: 0, z: 0 }, yaw: 0, yawRate: 0, spec: { length: 4 }, controls: {}, setControls(c) { Object.assign(this.controls, c); }, setTransform(...a) { poses.push(a); } };
  st.cars.push(v); st.hoodCar = v; st.hoodF = 1;
  ctx.bus.emit('vehicle:hit', { vehicle: { id: 'ai:1', remote: true, driver: 'ai' } }); // une autre voiture : ignorée
  assert.equal(st.shove.length, 0);
  ctx.bus.emit('vehicle:hit', { vehicle: v, impact: 8 });
  assert.equal(v.remote, false);
  assert.ok(v.driver, 'non prenable par F pendant le choc');
  v.vel.x = 4;
  for (let i = 0; i < 30; i++) { v.pos.x += 4 / 60; ctx.time += 1 / 60; ce.update(1 / 60); }
  assert.equal(v.remote, false);
  assert.ok(Math.abs(ev.fx.x - v.pos.x) < 0.1, 'la fumée suit la voiture');
  v.vel.x = 0;
  for (let i = 0; i < 30; i++) { ctx.time += 1 / 60; ce.update(1 / 60); }
  assert.equal(v.remote, true);
  assert.equal(v.driver, null);
  assert.equal(st.shove.length, 0);
  assert.deepEqual(poses.at(-1), [v.pos.x, 3, 0, 0, 2]);
  st.cars.length = 0;
  ce.dispose();
});

/** Fuite simulée le long d'un itinéraire (points x, z) : distance minimale carrosserie–piéton en roulant, temps à l'arrêt. */
function flee(pts, peds, dur = 14) {
  const n = pts.length, R = { pX: pts.map((p) => p[0]), pZ: pts.map((p) => p[1]), pS: [0], pN: n, i: 0, s: 0, speed: 10, x: pts[0][0], z: pts[0][1], stuck: 0, off: 0, offV: 0 };
  for (let k = 1; k < n; k++) R.pS.push(R.pS[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
  let dx = (pts[1][0] - pts[0][0]) / R.pS[1], dz = (pts[1][1] - pts[0][1]) / R.pS[1], min = 9, stop = 0;
  R.yaw = Math.atan2(-dx, -dz);
  const dt = 1 / 60;
  for (let t = 0; t < dur && R.s < R.pS[n - 1] - 0.5; t += dt) {
    for (const q of peds) if (!q.idle) { q.x -= Math.sin(q.yaw) * q.cur * dt; q.z -= Math.cos(q.yaw) * q.cur * dt; if (q.road) q.onRoad = q.road(q); }
    let vt = 13.5, j = R.i;
    while (j < n - 2 && R.pS[j + 1] <= R.s + 12) j++;
    const lA = R.pS[j + 1] - R.pS[j];
    if (((R.pX[j + 1] - R.pX[j]) * dx + (R.pZ[j + 1] - R.pZ[j]) * dz) / lA < 0.82) vt = 7;
    vt = Math.min(vt, E.dodgePeds(R, peds, true, dt));
    R.stuck = vt < 0.5 ? R.stuck + dt : R.speed > 3 ? 0 : R.stuck;
    R.speed = vt > R.speed ? Math.min(vt, R.speed + 4 * dt) : Math.max(vt, R.speed - 9 * dt);
    if (R.speed < 0.3) stop += dt;
    R.s += R.speed * dt;
    while (R.i < n - 2 && R.pS[R.i + 1] <= R.s) R.i++;
    const l = R.pS[R.i + 1] - R.pS[R.i], k = (R.s - R.pS[R.i]) / l;
    dx = (R.pX[R.i + 1] - R.pX[R.i]) / l; dz = (R.pZ[R.i + 1] - R.pZ[R.i]) / l;
    let da = Math.atan2(-dx, -dz) - Math.atan2(R.offV, Math.max(3, R.speed)) - R.yaw; da -= Math.round(da / (Math.PI * 2)) * Math.PI * 2;
    if (R.speed > 0.3) R.yaw += da * Math.min(1, dt * (3 + R.speed * 0.4));
    R.x = R.pX[R.i] + dx * l * k + Math.cos(R.yaw) * R.off; R.z = R.pZ[R.i] + dz * l * k - Math.sin(R.yaw) * R.off;
    if (R.speed > 0.5) for (const q of peds) {
      const ex = q.x - R.x, ez = q.z - R.z, fx = -Math.sin(R.yaw), fz = -Math.cos(R.yaw);
      min = Math.min(min, Math.hypot(Math.max(0, Math.abs(ex * fx + ez * fz) - 2.15), Math.max(0, Math.abs(-ex * fz + ez * fx) - 0.9)) - 0.25);
    }
  }
  return { min, stop, s: R.s, len: R.pS[n - 1] };
}
const TURN = [[0, 0], [0, -30], [4, -34], [60, -34]]; // tout droit (−z), puis virage à droite

test('voleur : évite un passant hors de son couloir (sortie de virage, trottoir étroit, traversée)', () => {
  const still = (x, z, onRoad) => ({ active: true, idle: true, onRoad, x, z, yaw: 0, cur: 0 });
  // sur la chaussée juste après le virage : invisible dans un couloir droit
  let r = flee(TURN, [still(9, -34.6, true)]);
  assert.ok(r.min > 0.1, `sortie de virage ${r.min.toFixed(2)}`);
  // au bord d'un trottoir étroit, 1,6 m à droite de l'itinéraire : il s'écarte et passe, sans rester bloqué
  r = flee([[0, 0], [0, -90]], [still(1.6, -40, false)]);
  assert.ok(r.min > 0.5 && r.stop === 0 && r.s > r.len - 1, `trottoir étroit ${r.min.toFixed(2)}`);
  // traversées à tous les moments, des deux côtés
  for (let z = -18; z >= -60; z -= 1.5) for (const side of [-1, 1]) {
    const q = { active: true, idle: false, onRoad: false, x: 4 * side, z, yaw: side > 0 ? Math.PI / 2 : -Math.PI / 2, cur: 1.4, road: (p) => Math.abs(p.x) < 3.2 };
    r = flee([[0, 0], [0, -120]], [q], 16);
    assert.ok(r.min > 0.1, `traversée z=${z} côté ${side} : ${r.min.toFixed(2)}`);
    assert.ok(r.s > 60, 'il repart ensuite');
  }
});

test('voleur : contourne une voiture garée et ne se rabat pas pendant le dépassement', () => {
  const R = { pX: [0, 0], pZ: [0, -90], pS: [0, 90], pN: 2, i: 0, s: 0, x: 0, z: 0, yaw: 0, speed: 5, stuck: 0, off: 0, offV: 0 };
  for (let i = 0; i < 60; i++) E.dodgePeds(R, [], false, 1 / 60, 1.1); // une voiture arrive en face : il attend
  assert.equal(R.off, 0);
  for (let i = 0; i < 120; i++) E.dodgePeds(R, [], true, 1 / 60, 1.1);
  assert.ok(Math.abs(R.off + 1.1) < 1e-6);
  for (let i = 0; i < 60; i++) E.dodgePeds(R, [], false, 1 / 60, 1.1);
  assert.ok(Math.abs(R.off + 1.1) < 1e-6, 'écart tenu');
  for (let i = 0; i < 120; i++) E.dodgePeds(R, [], true, 1 / 60, 0);
  assert.ok(Math.abs(R.off) < 1e-6, 'retour sur sa voie');
});

test('voleur : sa fuite ne finit jamais dans une impasse (vraie carte)', async () => {
  const { readFileSync } = await import('node:fs');
  const { buildGraph } = await import('../traffic/graph.js');
  const city = (process.env.MZ_CITY || 'paris').toLowerCase();
  const W = JSON.parse(readFileSync(ROOT + (city === 'toulouse' ? 'shared/world/toulouse/roads.json' : 'shared/world/paris.json'), 'utf8'));
  const G = buildGraph(W), live = E.liveEdges(G);
  assert.equal(E.liveEdges(G), live, 'calculé une seule fois');
  let seed = 7, runs = 0, n = 0;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let h = 0; h < live.length; h++) n += live[h];
  assert.ok(n > live.length * 0.2, `rues utilisables : ${n} / ${live.length}`);
  while (runs < 400) {
    let h = Math.floor(rnd() * live.length), len = 0;
    if (!live[h]) continue;
    runs++;
    for (let k = 0; len < 2500; k++) {
      const o = E.nextRun(G, h, { x: 0, z: 0 }, rnd());
      assert.ok(o >= 0 && live[o] && o !== (h ^ 1) && G.hFrom[o] === G.hTo[h], `fuite ${runs}, rue ${k}`);
      len += G.hLen[o]; h = o;
    }
  }
  // parti d'une impasse (aucune rue qui continue devant) : il trouve quand même une issue, ou fait demi-tour
  let tried = 0;
  for (let h = 0; h < live.length && tried < 300; h++) if (G.hDrive[h] && !live[h] && live[h ^ 1]) { tried++; assert.ok(E.nextRun(G, h, null, rnd()) >= 0); }
});

test('voleur : délai compté depuis l’appel accepté ; il ne s’échappe pas tant que le joueur le talonne', () => {
  const { ctx, sent } = fakeCtx();
  const ce = createCityEvents({ ctx, toast: () => {} });
  const ev = ce._inject('fuyard', 30, 0), st = ce._debug.stages.get(ev.id);
  st.getaway = { pos: { x: 30, y: 0, z: 0 }, setTransform() {} }; st.run = { stopped: true, pN: 2, i: 0, s: 0, pS: [0, 1], pX: [30, 30], pY: [0, 0], pZ: [0, -1], lastH: -1, x: 30, y: 0, z: 0, dx: 0, dz: -1, speed: 0, yaw: 0, stuck: 0, giveT: 9, off: 0, offV: 0 };
  ctx.time = 15; assert.equal(ce.claim(ev.id, 'player'), true);
  assert.equal(ce.timeLeft(ev.id), 120);
  ctx.time = 136; ce.update(0.1);
  assert.equal(ce.timeLeft(ev.id), 0);
  assert.ok(ce.list.includes(ev), 'talonné à 30 m');
  ctx.player.pos.x = -200; ce.update(0.1);
  assert.ok(!ce.list.includes(ev) && sent.some(([n, p]) => n === 'city:event' && p.ev === 'end'));
  assert.equal(ce.timeLeft(ev.id), null);
  ce.dispose();
});

test('secours IA barrés en route (secours:bloque) : événement rendu, un autre véhicule est appelé aussitôt', () => {
  const { ctx } = fakeCtx();
  const calls = [];
  ctx.traffic = { secours: { dispatch(type, o) { const run = { id: 'sec' + calls.length, eventId: o.eventId, vehicle: {} }; calls.push(run); return run; } } };
  const ce = createCityEvents({ ctx, toast: () => {} });
  const ev = ce._inject('feu', 30, 0);
  ctx.time = 45; ce.update(0.1);
  assert.equal(calls.length, 1);
  ctx.time = 60; ctx.bus.emit('secours:bloque', { run: calls[0], eventId: ev.id });
  assert.equal(ev.state, 'open');
  ctx.time = 64; ce.update(0.1);
  assert.equal(calls.length, 2);
  assert.equal(ev.claimedBy, 'ai');
  ce.resolve(ev.id, 'ai');
  ctx.bus.emit('secours:bloque', { run: calls[1], eventId: ev.id }); // trop tard : sans effet
  assert.equal(ev.state, 'done');
  ce.dispose();
});

test('voleur arrêté au barrage puis rendu (release) : il reprend sa fuite', () => {
  const { ctx } = fakeCtx();
  const ce = createCityEvents({ ctx, toast: () => {} });
  const ev = ce._inject('fuyard', 30, 0), st = ce._debug.stages.get(ev.id);
  st.run = { stopped: false, lastH: -1, pN: 2, pH: Int32Array.of(4, 12) }; // (itinéraire coupé au barrage par callAI)
  assert.equal(ce.claim(ev.id, 'ai'), true);
  assert.equal(ce.release(ev.id), true);
  assert.equal(st.run.lastH, 12);
  st.run = null; ce.dispose();
});

test('leafy : un arbre entre l’œil et la fenêtre la cache ; pas s’il est à côté, plus bas ou plus loin', () => {
  const { ctx } = fakeCtx({ worldData: { pois: { trees: [0, 10] } } });
  const ce = createCityEvents({ ctx, toast: () => {} });
  const g = 0;
  assert.equal(ce.leafy(0, g + 3, 0, 0, g + 12, 14), true);
  assert.equal(ce.leafy(8, g + 3, 0, 8, g + 12, 14), false);
  assert.equal(ce.leafy(0, g + 1, 0, 0, g + 3, 14), false);
  assert.equal(ce.leafy(0, g + 3, -20, 0, g + 12, -2), false);
  assert.equal(ce.leafy(1, g + 10, 10, 1, g + 10, 10), true, 'un point dans le houppier');
  assert.equal(ce.leafy(1, g + 17, 10, 1, g + 17, 10), false, 'au-dessus de l’arbre');
  ce.dispose();
});

test('leafy : les arbres vraiment plantés autour de la caméra passent avant ceux de la carte ; un arbre abattu ne cache rien', () => {
  const M = new Float32Array(32); // deux arbres : l'un debout en (0, 10), échelle 1 ; l'autre abattu en (20, 10)
  M.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 10, 1], 0); M.set([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 20, 0, 10, 1], 16);
  const loaded = new Map([['t', { n: 2, srcM: M, box: [0, 20, 10, 10, 6, 6] }]]);
  const { ctx } = fakeCtx({ worldData: { pois: { trees: [40, 10] } }, world: { _veg: { loaded } }, camera: { position: { x: 0, y: 5, z: 0 } } });
  const ce = createCityEvents({ ctx, toast: () => {} });
  assert.equal(ce.leafy(0, 3, 0, 0, 14, 16), true);
  assert.equal(ce.leafy(20, 3, 0, 20, 14, 16), false);
  assert.equal(ce.leafy(40, 3, 0, 40, 14, 16), false, 'arbre de la carte qui n’est pas planté');
  ce.dispose();
});
