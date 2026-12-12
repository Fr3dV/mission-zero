// Tests purs de vegetation.js : arbres dont le houppier traverserait un ouvrage (tablier, rampe).
// node --test client/src/world/vegetation.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
// vegetation.js importe '@shared/terrain.js' (carte d'import du navigateur) : même correspondance pour Node
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { if (s.startsWith('@shared/')) return n(${JSON.stringify(pathToFileURL(ROOT).href)} + 'shared/' + s.slice(8), c); return n(s, c); }`));
const { crownBlocked, CROWN_TOP, CROWN_R } = await import('./vegetation.js');

// scène synthétique : sol en pente douce, tablier routier (bande |x - 10| < 5) à 6 m au-dessus du sol, viaduc haut
// (bande |x - 40| < 5) à 25 m, immeuble (x < -20) dont le toit est à 9 m.
const base = (x, z) => 0.02 * z;
const STEP_UP = 1.2;
function surf(x, z, y) {
  const b = base(x, z), s = [b];
  if (Math.abs(x - 10) < 5) s.push(b + 6);
  if (Math.abs(x - 40) < 5) s.push(b + 25);
  if (x < -20) s.push(b + 9);
  let hi = -Infinity; for (const h of s) if (h <= y + STEP_UP && h > hi) hi = h;   // règle de heightAt : la plus haute sous y + 1,2
  return hi > -Infinity ? hi : Math.min(...s);
}
const inBld = (x) => x < -20;
const tree = (x, z, scale = 1, y = base(x, z) + 0.1) => crownBlocked(x, z, y, y + CROWN_TOP * scale, CROWN_R * scale, surf, base, (px) => inBld(px));

test('arbre sous un tablier : refusé', () => {
  assert.equal(tree(10, 0), true);
  assert.equal(tree(10, 50, 0.72), true);
});

test('houppier qui déborde sur le tablier depuis le trottoir voisin : refusé ; assez loin : accepté', () => {
  assert.equal(tree(10 - 5 - CROWN_R + 0.5, 0), true);   // le bord du houppier passe 0,5 m au-dessus du tablier
  assert.equal(tree(10 - 5 - CROWN_R - 0.5, 0), false);  // 0,5 m à côté
});

test('viaduc plus haut que le sommet du houppier : arbre accepté (on peut planter dessous)', () => {
  assert.equal(tree(40, 0), false);
});

test('pente du sol, toit voisin (points dans un immeuble ignorés) : pas de faux refus', () => {
  const steep = (x, z) => 0.3 * x;
  assert.equal(crownBlocked(0, 0, 0.1, 15.6, CROWN_R, (x, z) => steep(x, z), steep, null), false);
  assert.equal(tree(-20 + CROWN_R - 1, 0), false);
});

test('échelle du houppier : sommet et rayon proportionnels', () => {
  assert.ok(CROWN_TOP > 14 && CROWN_TOP < 17 && CROWN_R > 4 && CROWN_R < 5.5);
  // un petit arbre (0,3) sous un tablier à 6 m reste sous le tablier : accepté
  assert.equal(crownBlocked(10, 0, 0.1, 0.1 + CROWN_TOP * 0.3, CROWN_R * 0.3, (x, z, y) => surf(x, z, y), base, null), false);
});
