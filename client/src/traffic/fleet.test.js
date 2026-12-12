// Tests purs des flottes de secours : node --test client/src/traffic/fleet.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { unitTypesFor, missingType, surplusIndex, speedFactor, lengthExtra, sirenKind, fallbackColor, pickSecoursType, secoursDelay, SECOURS_TYPES } from './fleet.js';

test('unitTypesFor : patrouille, puis break, puis fourgon et un seul camion', () => {
  assert.deepEqual(unitTypesFor(1), ['police_patrouille']);
  assert.deepEqual(unitTypesFor(2), ['police_patrouille', 'police_break']);
  assert.deepEqual(unitTypesFor(3), ['police_patrouille', 'police_break', 'police_fourgon', 'police_camion']);
  assert.deepEqual(unitTypesFor(5), unitTypesFor(3));
  assert.deepEqual(unitTypesFor(0), ['police_patrouille']);
  assert.deepEqual(unitTypesFor(NaN), ['police_patrouille']);
  assert.deepEqual(unitTypesFor(2.9), unitTypesFor(2));
  assert.equal(unitTypesFor(3).filter((t) => t === 'police_camion').length, 1);
  const a = unitTypesFor(2); a.push('x'); assert.equal(unitTypesFor(2).length, 2); // copie neuve
});

test('missingType / surplusIndex : compléter et réduire la flotte', () => {
  const w3 = unitTypesFor(3);
  assert.equal(missingType(w3, []), 'police_patrouille');
  assert.equal(missingType(w3, ['police_patrouille']), 'police_break');
  assert.equal(missingType(w3, ['police_break', 'police_patrouille', 'police_fourgon']), 'police_camion');
  assert.equal(missingType(w3, w3), null);
  // de 3 à 2 képis : le fourgon et le camion rentrent, le plus lointain d'abord
  const have = ['police_patrouille', 'police_camion', 'police_break', 'police_fourgon'];
  assert.equal(surplusIndex(unitTypesFor(2), have, [10, 50, 20, 80]), 3);
  assert.equal(surplusIndex(unitTypesFor(2), ['police_patrouille', 'police_camion', 'police_break'], [10, 50, 20]), 1);
  assert.equal(surplusIndex(unitTypesFor(2), ['police_patrouille', 'police_break'], [10, 20]), -1);
  // deux patrouilles (repli) pour une seule voulue : la plus lointaine
  assert.equal(surplusIndex(unitTypesFor(1), ['police_patrouille', 'police_patrouille'], [30, 12]), 0);
});

test('camion : plus lent, distances allongées ; berlines inchangées', () => {
  assert.equal(speedFactor('police_camion'), 0.7);
  assert.equal(speedFactor('police_patrouille'), 1);
  assert.equal(lengthExtra(3.7), 0);
  assert.equal(lengthExtra(4.5), 0);
  assert.equal(lengthExtra(9.5), 2.5);
  assert.equal(lengthExtra(undefined), 0);
});

test('sirènes et couleurs de repli par service', () => {
  assert.equal(sirenKind('pompier_fpt'), 'pompiers');
  assert.equal(sirenKind('pompier_vsav'), 'pompiers');
  assert.equal(sirenKind('police_camion'), 'police_lourd');
  assert.equal(sirenKind('police_break'), 'police');
  assert.equal(sirenKind(undefined), 'police');
  assert.notEqual(fallbackColor('pompier_ccf'), fallbackColor('police_fourgon'));
});

test('interventions : tirage pondéré (échelle et CCF plus rares), délai de 2 à 4 min', () => {
  const n = {};
  for (let i = 0; i < 1000; i++) { const t = pickSecoursType(i / 1000); n[t] = (n[t] || 0) + 1; }
  for (const [t] of SECOURS_TYPES) assert.ok(n[t] > 0, t);
  assert.ok(n.pompier_echelle < n.pompier_fpt && n.pompier_ccf < n.police_patrouille);
  assert.equal(pickSecoursType(0), SECOURS_TYPES[0][0]);
  assert.ok(SECOURS_TYPES.some(([t]) => t === pickSecoursType(0.9999999)));
  assert.equal(secoursDelay(0, 'high'), 120);
  assert.equal(secoursDelay(1, 'high'), 240);
  assert.equal(secoursDelay(0, 'low'), 180);
});
