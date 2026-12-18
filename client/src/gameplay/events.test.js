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
