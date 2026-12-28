// Tirages déterministes et lecture des couleurs, communs aux trois fichiers d'apparence (look.js, look-head.js, look-body.js).
export function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** Tirage indépendant pour un lot : ajouter un tirage ici ne change rien ailleurs. */
export function dice(name, tag) {
  const rnd = mulberry(hashStr(tag + '~' + name) || 1);
  return {
    rnd,
    chance: (p) => rnd() < p,
    int: (n) => Math.floor(rnd() * n),
    pick: (a) => a[Math.floor(rnd() * a.length)],
    /** { valeur: poids, … } → une valeur (texte) */
    weighted(table) {
      let tot = 0; for (const k in table) tot += table[k];
      let r = rnd() * tot;
      for (const k in table) { r -= table[k]; if (r <= 0 && table[k] > 0) return k; }
      return Object.keys(table)[0];
    },
  };
}
const LIGHT = 205, DARK = 48; // luminances (0..255) des peaux extrêmes de la palette
export function luminance(hex) { const n = parseInt(String(hex).slice(1), 16); return 0.3 * (n >> 16 & 255) + 0.59 * (n >> 8 & 255) + 0.11 * (n & 255); }
/** 0 = peau la plus claire … 1 = la plus foncée, pour n'importe quelle couleur '#rrggbb' reçue. */
export function skinDepth(hex) { const l = luminance(hex); return Number.isFinite(l) ? Math.min(1, Math.max(0, (LIGHT - l) / (LIGHT - DARK))) : 0.3; }
