// Fonctions pures de l'Aile (contrat v7) : note d'une pose, choix des cibles. Aucun import : testable sous Node.
const fin = Number.isFinite;
const AZ_MIN = (50 * Math.PI) / 180; // écart d'azimut minimal entre deux cibles d'un même belvédère

/** Note d'une pose à `d` mètres du centre de la cible. Pur. */
export function scoreFor(d) {
  if (!fin(d) || d < 0) return 0;
  return d <= 2 ? 100 : Math.max(0, Math.round(100 * (1 - (d - 2) / 28)));
}
const angDiff = (a, b) => { let d = Math.abs(a - b) % (Math.PI * 2); if (d > Math.PI) d = Math.PI * 2 - d; return d; };
/**
 * Choix glouton et déterministe de 3 cibles au plus. Pur.
 * candidats = [{ x, z, label }] ; sommet = { x, z } ; portée en mètres. Gardés : distance entre 0,3 et 0,95 x portée ;
 * la première est la plus proche de 0,5 x portée, les suivantes maximisent l'écart d'azimut avec les précédentes (>= 50°).
 * Retourne [{ x, z, label, dist, az }].
 */
export function pickTargets(cands, top, range, max = 3) {
  const pool = [];
  for (const c of cands || []) {
    if (!c || !fin(c.x) || !fin(c.z)) continue;
    const dist = Math.hypot(c.x - top.x, c.z - top.z);
    if (dist < 0.3 * range || dist > 0.95 * range) continue;
    pool.push({ x: c.x, z: c.z, label: c.label || '', dist, az: Math.atan2(c.x - top.x, c.z - top.z) });
  }
  // ordre total indépendant de l'ordre d'entrée
  pool.sort((a, b) => Math.abs(a.dist - 0.5 * range) - Math.abs(b.dist - 0.5 * range) || a.x - b.x || a.z - b.z);
  const out = [];
  if (!pool.length) return out;
  out.push(pool[0]);
  while (out.length < max) {
    let best = null, bg = AZ_MIN;
    for (const c of pool) {
      if (out.includes(c)) continue;
      let gap = Infinity;
      for (const o of out) gap = Math.min(gap, angDiff(c.az, o.az));
      if (gap > bg + 1e-9) { bg = gap; best = c; }
    }
    if (!best) break;
    out.push(best);
  }
  return out;
}
