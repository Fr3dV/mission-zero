// Tests purs de river.js (sans navigateur) : quels polygones du « fleuve » sont des plans d'eau dormante (lacs, mares :
// berge de terre et clôture, pas de quai maçonné) et lesquels sont un cours d'eau (quais, parapets) ?
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// '@shared/...' est résolu par l'import map du navigateur ; sous Node on le redirige vers shared/
const sharedURL = new URL('../../../shared/', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(
  `export function resolve(s, c, n) { return s.startsWith('@shared/') ? n(${JSON.stringify(sharedURL)} + s.slice(8), c) : n(s, c); }`), import.meta.url);
const { stillWaters } = await import('./river.js');

const B = { minX: -5000, maxX: 9000, minZ: -5000, maxZ: 9000 };
const rect = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

test('le fleuve qui sort de la carte est un cours d\'eau, même en plusieurs morceaux voisins', () => {
  const a = rect(-5200, -100, 0, 100), b = rect(5, -90, 9100, 110); // deux morceaux à 5 m l'un de l'autre
  const ponds = stillWaters([a, b], B, []);
  assert.equal(ponds.size, 0);
});

test('mares et lacs isolés : plans d\'eau dormante, quelle que soit leur taille', () => {
  const mare = rect(1150, 6930, 1187, 6966); // 37 m (Toulouse, mare au fond d'une cuvette)
  const lac = rect(-3000, 2000, -1524, 2900);                 // 1 476 m (lac de la Ramée)
  const ponds = stillWaters([mare, lac], B, []);
  assert.ok(ponds.has(mare) && ponds.has(lac));
});

test('pont-canal : morceau isolé de 58 m traversé par un canal = cours d\'eau (quais conservés)', () => {
  const frag = rect(2011, 3334, 2051, 3392);
  // le canal du Midi passe par le morceau ; ses sommets sont loin (segment long de 400 m) : il faut l'échantillonner
  const canal = { kind: 'canal', points: [[2031, 3100], [2031, 3500]] };
  const riviere = { kind: 'river', points: [[0, 0], [10, 10]] };
  assert.equal(stillWaters([frag], B, [canal, riviere]).size, 0);
  // sans canal (ou un canal lointain), le même morceau serait une mare
  assert.equal(stillWaters([frag], B, [{ kind: 'canal', points: [[2500, 3100], [2500, 3500]] }]).size, 1);
});
