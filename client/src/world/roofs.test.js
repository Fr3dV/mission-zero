// Tests purs de roofs.js (ni navigateur, ni three).
import test from 'node:test';
import assert from 'node:assert/strict';
import { inRect, pickHighest, createRoofs, STEP_UP } from './roofs.js';

// deux immeubles mitoyens qui se recouvrent : A (10 × 10, toit 20) en (0,0), B (10 × 10, toit 8, tourné de 90°) en (8,0) ; C écarté
const RAW = new Float32Array([0, 0, 10, 10, 0, 20, 8, 0, 10, 10, 90, 8, 40, 0, 10, 10, 0, 30]);
const mk = (levels = { layer: () => undefined }, on = true) => {
  const ST = new Uint8Array([1, 1, 2]), tops = [20, 8, 30];
  const bld = {
    rect: { RAW, COS: new Float32Array([1, Math.cos(Math.PI / 2), 1]), SIN: new Float32Array([0, Math.sin(Math.PI / 2), 0]), SC: new Float32Array([1, 1, 1]) },
    sort: (i) => ST[i] === 1, roofY: (i) => tops[i], forEachAt: (x, z, fn) => { for (let i = 0; i < 3; i++) fn(i); },
  };
  return createRoofs(bld, levels, { on });
};

test('inRect : rectangle orienté, bords compris', () => {
  assert.ok(inRect(0, 0, 0, 0, 5, 2, 1, 0));
  assert.ok(inRect(5, 2, 0, 0, 5, 2, 1, 0));
  assert.ok(!inRect(5.01, 0, 0, 0, 5, 2, 1, 0));
  const c = Math.cos(Math.PI / 2), s = Math.sin(Math.PI / 2);
  assert.ok(inRect(0, 4.9, 0, 0, 5, 2, c, s)); // tourné de 90° : le grand côté est le long de z
  assert.ok(!inRect(4.9, 0, 0, 0, 5, 2, c, s));
});

test('pickHighest : le plus haut sans dépasser la limite', () => {
  assert.equal(pickHighest(undefined, 5, 10), 5);
  assert.equal(pickHighest(5, 8, 10), 8);
  assert.equal(pickHighest(5, 12, 10), 5);
  assert.equal(pickHighest(8, 5, 10), 8);
  assert.equal(pickHighest(undefined, NaN, 10), undefined);
});

test('roofAt : plus haut toit, limite y + 1,2, immeubles écartés ignorés, toits coupés', () => {
  const r = mk();
  assert.equal(r.roofAt(4, 0), 20); // recouvrement A/B : le plus haut
  assert.equal(r.roofAt(4, 0, 8), 8); // à 8 m, le toit de 20 m est hors d'atteinte
  assert.equal(r.roofAt(4, 0, 20 - STEP_UP), 20);
  assert.equal(r.roofAt(4, 0, 3), undefined);
  assert.equal(r.roofAt(11, 0), 8);
  assert.equal(r.roofAt(40, 0), undefined); // ST = 2
  assert.equal(r.roofAt(100, 100), undefined);
  r.setRoofs(false); assert.equal(r.roofs, false); assert.equal(r.roofAt(4, 0), undefined);
});

test('couche : au sol rien ne change et aucune recherche ; en hauteur le toit porte', () => {
  const r = mk();
  assert.equal(r.layer(0, 0, 0, undefined), undefined);
  assert.equal(r.layer(0, 0, 0, 0), undefined);
  assert.equal(r.layer(0, 0, 0, 2.0), undefined);
  assert.equal(r.stat.roofCalls, 0);
  assert.equal(r.layer(0, 0, 0, 20.5), 20);
  assert.equal(r.layer(0, 0, 0, 19.1), 20); // 0,9 m sous les pieds d'un joueur posé
  assert.equal(r.layer(0, 0, 0, 10), undefined); // dans l'emprise, sous le toit : le sol
  assert.equal(r.layer(100, 100, 0, 50), undefined);
  // toit de 3,2 m : vu dès y = 2,0 + ε (saut sur place, plané)
  const low = createRoofs({ rect: { RAW: new Float32Array([0, 0, 10, 10, 0, 3.2]), COS: new Float32Array([1]), SIN: new Float32Array([0]), SC: new Float32Array([1]) }, sort: () => true, roofY: () => 3.2, forEachAt: (x, z, fn) => fn(0) }, { layer: () => undefined });
  assert.equal(low.layer(0, 0, 0, 3.2 - 0.9), 3.2);
  assert.equal(low.layer(0, 0, 0, 2.0), undefined);
});

test('couche : viaduc (h en hauteur) -> jamais de toit ; tunnel couvert (h = sol) -> le toit compte', () => {
  const viaduc = mk({ layer: () => 9 });
  assert.equal(viaduc.layer(0, 0, 0, 9.3), 9);
  assert.equal(viaduc.layer(0, 0, 0, 20.5), 9);
  assert.equal(viaduc.stat.roofCalls, 0);
  const tunnel = mk({ layer: (x, z, base) => base });
  assert.equal(tunnel.layer(0, 0, 0, 20.5), 20);
  assert.equal(tunnel.layer(0, 0, 0, 1), 0);
});

test('plateformes : rectangle orienté, limite y + 1,2, retrait, payées même sur un viaduc', () => {
  const r = mk({ layer: () => 9 });
  const p = r.addPlatform({ x: 100, z: 100, hw: 10, hd: 4, y: 40 });
  assert.equal(r.platforms.length, 1);
  assert.equal(r.layer(100, 100, 0, 40.5), 40);
  assert.equal(r.layer(109, 103, 0, 39.1), 40);
  assert.equal(r.layer(100, 105, 0, 40.5), 9); // hors du rectangle
  assert.equal(r.layer(100, 100, 0, 30), 9); // sous la plateforme
  const q = r.addPlatform({ x: 100, z: 100, hw: 2, hd: 2, y: 41, rot: 0.5 });
  assert.equal(r.layer(100, 100, 0, 40.5), 41); // la plus haute à portée de marche
  assert.ok(r.removePlatform(q)); assert.ok(r.removePlatform(p)); assert.ok(!r.removePlatform(p));
  assert.equal(r.platforms.length, 0);
  assert.equal(r.layer(100, 100, 0, 40.5), 9);
  assert.equal(r.addPlatform({ x: NaN, z: 0, hw: 1, hd: 1, y: 1 }), null);
});
