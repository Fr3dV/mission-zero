// Assemblage du personnage à partir de moitiés mises en cache séparément (tête + cheveux, corps + vêtements) :
// une coiffure déjà vue sur une tenue nouvelle ne coûte que la tenue. Résultat identique à un seul maillage.
import { MeshBuilder } from './mesh.js';
import { sealNeck } from './rig.js';

/** Cache borné : les formes les plus anciennes sont oubliées (un personnage vivant garde la sienne). */
export function boundedCache(max) {
  const m = new Map();
  return { get size() { return m.size; }, get: (k) => m.get(k), set(k, v) { if (m.size >= max) m.delete(m.keys().next().value); m.set(k, v); return v; }, clear() { m.clear(); } };
}
/** Moitié terminée : fn(mb) la construit. */
export function makePart(cache, key, M, fn) {
  const hit = cache.get(key);
  if (hit) return hit;
  const mb = new MeshBuilder();
  fn(mb);
  const part = mb.finish();
  sealNeck(part, M);
  return cache.set(key, part);
}
export function joinParts(a, b) {
  const n = a.count + b.count, cat = (k) => { const o = new a[k].constructor(a[k].length + b[k].length); o.set(a[k]); o.set(b[k], a[k].length); return o; };
  const index = new (n > 65535 ? Uint32Array : Uint16Array)(a.index.length + b.index.length), la = a.index.length;
  index.set(a.index); for (let i = 0; i < b.index.length; i++) index[la + i] = b.index[i] + a.count;
  let tone = null;
  if (a.tone || b.tone) { tone = new Float32Array(n).fill(1); if (a.tone) tone.set(a.tone); if (b.tone) tone.set(b.tone, a.count); }
  return { count: n, position: cat('position'), normal: cat('normal'), uv: cat('uv'), skinIndex: cat('skinIndex'), skinWeight: cat('skinWeight'), part: cat('part'), tone, index };
}
