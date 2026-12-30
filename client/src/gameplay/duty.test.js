// Missions de secours au volant (lot D) : règles pures du client (dutypure.js), d'accord avec la table du serveur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from './dutypure.js';
import * as JOBS from '../../../shared/jobs.js';
import { SERVICE_VEHICLES, VEHICLES } from '../../../shared/catalog.js';

const veh = (typeId, extra = {}) => ({ typeId, spec: SERVICE_VEHICLES.find((s) => s.id === typeId) || VEHICLES.find((s) => s.id === typeId), pos: { x: 0, y: 0, z: 0 }, yaw: 0, ...extra });

test('secours (client) : service de chaque véhicule, comme le serveur ; rien pour une voiture du joueur', () => {
  for (const s of SERVICE_VEHICLES) assert.equal(D.vehicleService(veh(s.id)), JOBS.serviceOf(s.id), s.id);
  assert.equal(D.vehicleService(veh('pompier_vsav')), 'vsav');
  assert.equal(D.vehicleService(veh('citadine')), null);
  assert.equal(D.vehicleService(null), null);
});

test('secours (client) : chaque couple type × service a une action ; les autres n’en ont pas', () => {
  assert.equal(D.actionFor('feu', 'pompiers'), 'hose');
  assert.equal(D.actionFor('chat', 'pompiers'), 'ladder');
  assert.equal(D.actionFor('malaise', 'vsav'), 'care');
  assert.equal(D.actionFor('accident', 'vsav'), 'care');
  assert.equal(D.actionFor('accident', 'police'), 'cones');
  assert.equal(D.actionFor('fuyard', 'police'), 'chase');
  for (const [k, s] of [['feu', 'police'], ['chat', 'vsav'], ['malaise', 'pompiers'], ['fuyard', 'vsav'], ['concert', 'police'], ['feu', null]]) {
    assert.equal(D.actionFor(k, s), null, `${k}:${s}`);
    assert.equal(D.compatible(k, s), false, `${k}:${s}`);
  }
  for (const key of Object.keys(JOBS.SECOURS)) { const [k, s] = key.split(':'); assert.ok(D.actionFor(k, s), key); }
});

test('secours (client) : durées — lance 10 s (FPT), 7 s (échelle), 14 s (CCF) ; l’échelle descend le chat plus vite ; jamais sous le minimum du serveur', () => {
  assert.deepEqual(['pompier_fpt', 'pompier_echelle', 'pompier_ccf'].map((t) => D.actionSec('hose', t)), [10, 11, 14]);
  assert.ok(D.actionSec('ladder', 'pompier_echelle') < D.actionSec('ladder', 'pompier_fpt'));
  assert.equal(D.actionSec('care', 'pompier_vsav'), 4);
  assert.equal(D.actionSec('cones', 'police_patrouille'), 4);
  assert.equal(D.actionSec('chase', 'police_break'), 3);
  for (const [key, def] of Object.entries(JOBS.SECOURS)) {
    const [k, s] = key.split(':');
    const fastest = Math.min(...SERVICE_VEHICLES.filter((v) => JOBS.serviceOf(v.id) === s).map((v) => D.actionSec(D.actionFor(k, s), v.id)));
    assert.ok(fastest >= def.actSec, `${key} : ${fastest} s côté client < ${def.actSec} s exigées par le serveur`);
  }
});

test('secours (client) : textes de la radio et de fin', () => {
  assert.equal(D.offerText({ kind: 'feu', label: 'Incendie rue Lepic' }, 377), 'Radio : incendie rue Lepic à 380 m');
  assert.equal(D.offerText({ kind: 'chat' }, 2), 'Radio : chat coincé dans un arbre à 10 m');
  assert.equal(D.offerShort({ kind: 'feu', label: 'Incendie rue Lepic' }, 377), 'Incendie à 380 m', 'au tactile : sans la rue');
  assert.equal(D.eventLabel({}), 'Intervention');
  assert.equal(D.doneTitle('feu', 'pompiers'), 'Feu éteint !');
  assert.equal(D.doneTitle('fuyard', 'police', 'Bravo !'), 'Bravo !');
  assert.equal(D.doneTitle('x', 'y'), 'Mission réussie !');
});

test('secours (client) : la lance part du toit, devant la cabine (plus haut pour l’échelle)', () => {
  const out = { x: 0, y: 0, z: 0 };
  const fpt = D.nozzle(veh('pompier_fpt', { pos: { x: 10, y: 2, z: 20 }, yaw: 0 }), out);
  assert.equal(fpt, out);
  assert.ok(out.z < 20 && Math.abs(out.x - 10) < 1e-9, 'devant = -z quand yaw = 0');
  assert.ok(out.y > 2 + 3, 'au-dessus du toit');
  const h = out.y;
  D.nozzle(veh('pompier_echelle', { pos: { x: 10, y: 2, z: 20 }, yaw: Math.PI / 2 }), out);
  assert.ok(out.x < 10 && Math.abs(out.z - 20) < 1e-9, 'devant = -x quand yaw = π/2');
  assert.ok(out.y > h);
});

test('sauvetage du chat : un texte par étape, le compte à rebours à la descente, la grande échelle plus rapide', () => {
  for (const ph of ['jacks', 'raise', 'turn', 'reach', 'run', 'plant', 'slide', 'climb', 'jump']) assert.ok(D.catText(ph, 9).length > 8 && !/undefined|NaN/.test(D.catText(ph, 9)), ph);
  assert.match(D.catText('down', 2.2), /3 s$/);
  assert.ok(D.CAT_SEC.pompier_echelle < D.CAT_SEC_HAND);
  for (const s of Object.values(D.CAT_SEC).concat(D.CAT_SEC_HAND)) assert.ok(s >= JOBS.SECOURS['chat:pompiers'].actSec, 'au moins le minimum du serveur');
});
