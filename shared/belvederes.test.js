// Belvédères et relief réel : le serveur, qui ne charge pas le relief, compare la hauteur ABSOLUE du joueur à
// sol + h − 8, avec le sol précalculé dans shared/cities/<ville>/places.js (BELVEDERE_GROUND). Ce test relit les grilles
// IGN (shared/world/<ville>/terrain.json) pour vérifier ces valeurs, et que les belvédères sans valeur publiée n'en ont
// pas besoin. node --test shared/belvederes.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as eco from './economy.js';
import { setHeightmap, baseHeightAt } from './terrain.js';

const CITIES = ['paris', 'toulouse'];
const grid = (city) => JSON.parse(readFileSync(new URL(`./world/${city}/terrain.json`, import.meta.url), 'utf8'));
/** Sol de la grille de `city` en (x, z), avec l'interpolation du jeu (shared/terrain.js). */
function groundOf(city) { setHeightmap(grid(city)); return (x, z) => baseHeightAt(x, z); }
/** Hauteurs du sol dans le disque de rayon SEEN_R autour du belvédère (pas de 5 m). */
function disc(h, b) {
  const out = [];
  for (let dx = -eco.SEEN_R; dx <= eco.SEEN_R; dx += 5) for (let dz = -eco.SEEN_R; dz <= eco.SEEN_R; dz += 5) if (Math.hypot(dx, dz) <= eco.SEEN_R) out.push({ x: b.x + dx, z: b.z + dz, y: h(b.x + dx, b.z + dz) });
  return out;
}
const see = (city, b, at, y, foot = true) => eco.seeBelvedere(eco.newProfile('p', 'Test'), b.id, { city, pos: { x: at.x, z: at.z }, y, foot });

test('sol publié = grille IGN au point (x, z) à 0,5 m près ; sans valeur publiée, le sol du disque de 80 m reste 5 m sous h − 8', () => {
  for (const city of CITIES) {
    const h = groundOf(city), table = eco.BELV_GROUND_BY_CITY[city];
    for (const id of Object.keys(table)) assert.ok(eco.belvederesOf(city).some((b) => b.id === id), `${city} : ${id} publié mais inconnu`);
    for (const b of eco.belvederesOf(city)) {
      const g = h(b.x, b.z);
      if (Object.hasOwn(table, b.id)) assert.ok(Math.abs(table[b.id] - g) <= 0.5, `${b.id} : publié ${table[b.id]} m, grille ${g.toFixed(2)} m`);
      else {
        const top = Math.max(...disc(h, b).map((p) => p.y));
        assert.ok(top < b.h - eco.SEEN_Y_SLACK - 5, `${b.id} : sol jusqu'à ${top.toFixed(1)} m autour, seuil h − 8 = ${b.h - 8} m : publier son sol dans BELVEDERE_GROUND`);
      }
    }
  }
});

test('bv_sacrecoeur : refusé à pied au niveau du sol partout à moins de 80 m ; accepté à sol + h − 8', () => {
  const h = groundOf('paris'), b = eco.belvederesOf('paris').find((e) => e.id === 'bv_sacrecoeur');
  assert.ok(b, 'bv_sacrecoeur');
  const g = eco.belvGround('paris', b.id);
  assert.ok(g > 80, `sol publié ${g} m (relief IGN : 81-95 m autour de la basilique)`);
  for (const p of disc(h, b)) {
    assert.equal(see('paris', b, p, p.y).code, 'too_low', `à pied au sol (${p.x.toFixed(0)}, ${p.z.toFixed(0)}) y = ${p.y.toFixed(1)}`);
    assert.equal(see('paris', b, p, p.y + 20).code, 'too_low', `20 m au-dessus du sol en (${p.x.toFixed(0)}, ${p.z.toFixed(0)})`);
  }
  assert.equal(see('paris', b, b, g + b.h - 8.5).code, 'too_low');
  assert.equal(see('paris', b, b, g + b.h, false).code, 'too_low', 'au volant');
  const ok = see('paris', b, b, g + b.h - 7.5);
  assert.deepEqual([ok.ok, ok.reward], [true, eco.BELV_REWARD]);
  assert.equal(see('paris', b, b, g + b.h).ok, true, 'sur la galerie');
});

test('les autres belvédères (Paris et Toulouse) gardent leur seuil h − 8', () => {
  for (const city of CITIES) for (const b of eco.belvederesOf(city)) {
    if (b.id === 'bv_sacrecoeur') continue;
    assert.equal(eco.belvGround(city, b.id), 0, b.id);
    assert.equal(see(city, b, b, b.h - 8.5).code, 'too_low', b.id);
    assert.equal(see(city, b, b, b.h - 7.5).ok, true, b.id);
  }
});
