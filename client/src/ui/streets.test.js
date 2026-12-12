// Index des rues (lot ui-a, contrat v7) : test pur sur les données réelles des deux villes quand elles sont là.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildStreetIndex, norm } from './streets.js';

const load = (file) => { try { return JSON.parse(readFileSync(new URL('../../../' + file, import.meta.url))); } catch { return null; } };
const nearNode = (wd, c) => { let best = Infinity; for (const p of wd.graph.nodes) { const d = Math.hypot(p[0] - c.x, p[1] - c.z); if (d < best) best = d; } return best; };

test('graphe minimal : carrefours, accents, casse, bretelles exclues', () => {
  const wd = {
    roads: [{ id: 1, name: 'Rue de l’Été', kind: 'street' }, { id: 2, name: 'Avenue Zoé', kind: 'avenue' }, { id: 3, name: 'Bretelle', kind: 'ramp' }, { id: 4, name: '', kind: 'street' }, { id: 5, name: 'Rue de l’Été', kind: 'street' }],
    graph: { nodes: [[0, 0], [100, 0], [200, 0], [100, 100], [100, -100], [1000, 0], [1100, 0], [1100, 50]], edges: [[0, 1, 1], [1, 2, 1], [1, 3, 2], [1, 4, 2], [2, 4, 3], [5, 6, 5], [6, 7, 4]] },
  };
  const ix = buildStreetIndex(wd);
  assert.equal(ix.count, 2);
  assert.deepEqual(ix.search('ETE').map((s) => s.name), ['Rue de l’Été']);
  assert.deepEqual(ix.search('été'), ix.search('ete'));
  assert.deepEqual(ix.search('zoe')[0], { name: 'Avenue Zoé', key: 'avenue zoe' });
  assert.equal(ix.search('bretelle').length, 0);
  assert.equal(ix.search('z').length, 0);
  const c = ix.crossings('rue de l ete');
  assert.deepEqual(c, [{ x: 100, z: 0, with: 'Avenue Zoé', label: 'Rue de l’Été / Avenue Zoé' }]);
  assert.equal(ix.crossings('inconnue').length, 0);
  assert.equal(buildStreetIndex(null).count, 0);
  assert.equal(norm('Allée Jean-Jaurès'), 'allee jean jaures');
});

for (const [city, file, min] of [['paris', 'shared/world/paris.json', 1500], ['toulouse', 'shared/world/toulouse/roads.json', 4000]]) {
  test(`${city} : index des rues sur les données réelles`, (t) => {
    const wd = load(file);
    if (!wd) { t.skip('données absentes'); return; }
    buildStreetIndex(wd); // chauffe
    const t0 = performance.now(); const ix = buildStreetIndex(wd); const built = performance.now() - t0;
    assert.ok(ix.count > min, `${ix.count} noms`);
    assert.ok(built < 40 * 5, `index construit en ${built.toFixed(1)} ms`); // marge x5 : machine chargée (douze lots en parallèle)
    const q = city === 'toulouse' ? 'sartre' : 'rivoli';
    const t1 = performance.now(); let res; for (let i = 0; i < 20; i++) res = ix.search(q); const sMs = (performance.now() - t1) / 20;
    assert.ok(res.length > 0, `search('${q}') vide`);
    assert.ok(sMs < 3 * 5, `recherche ${sMs.toFixed(2)} ms`);
    assert.deepEqual(ix.search(q.toUpperCase()), res);
    assert.deepEqual(ix.search('général'), ix.search('GENERAL'));
    // un échantillon de requêtes : chaque rue rendue a de 1 à 12 carrefours, chacun sur un nœud du graphe
    let checked = 0;
    for (const s of ['rue', 'avenue', 'boulevard', 'place', 'jean', 'saint', 'pont', q, 'republique', 'gare']) {
      const r = ix.search(s);
      assert.ok(r.length <= 8);
      for (const st of r) {
        const cs = ix.crossings(st.key);
        assert.ok(cs.length >= 1 && cs.length <= 12, `${st.name} : ${cs.length} carrefours`);
        for (const c of cs) {
          assert.ok(nearNode(wd, c) < 2, `${c.label} loin d'un nœud`);
          assert.equal(c.label, `${st.name} / ${c.with}`);
          assert.ok(!/angle/i.test(c.label.replace(st.name, '').replace(c.with, '')));
          checked++;
        }
      }
    }
    assert.ok(checked > 20);
    console.log(`[streets ${city}] ${ix.count} noms, index ${built.toFixed(1)} ms, recherche ${sMs.toFixed(3)} ms, ${checked} carrefours vérifiés`);
  });
}
