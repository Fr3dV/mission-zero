// Trafic — flottes de secours : quels véhicules la police engage selon les képis, quels véhicules partent en
// intervention (secours.js), et quelle sirène ils portent. Module pur (aucun import) : testé par fleet.test.js.
//
// Les identifiants de type (police_*, pompier_*) sont ceux du catalogue (shared/catalog.js). Tant qu'un type manque au
// catalogue, ctx.vehicles.spawn retombe sur la citadine : l'appelant passe alors la couleur de repli du service
// (fallbackColor) pour qu'elle reste reconnaissable.

/** Flotte de police engagée par niveau de képis (l'ordre est l'ordre d'arrivée : la patrouille d'abord). */
const FLEET = [
  ['police_patrouille'],                                                       // 1 képi (ou moins)
  ['police_patrouille', 'police_break'],                                       // 2 képis
  ['police_patrouille', 'police_break', 'police_fourgon', 'police_camion'],    // 3 képis et plus
];
/** Types d'unité voulus pour un niveau de képis (nouveau tableau à chaque appel). */
export function unitTypesFor(level) {
  const l = Math.floor(+level || 0);
  return FLEET[Math.max(0, Math.min(FLEET.length - 1, l - 1))].slice();
}

/**
 * Premier type de `want` qui manque parmi `have` (types des unités en service, multiensemble), ou null si la flotte
 * est au complet.
 */
export function missingType(want, have) {
  const left = have.slice();
  for (const t of want) {
    const k = left.indexOf(t);
    if (k >= 0) left.splice(k, 1); else return t;
  }
  return null;
}

/**
 * Unité à congédier quand la flotte voulue rétrécit : parmi celles dont le type est en surnombre, la plus lointaine.
 * @param want types voulus ; @param have types en service ; @param dist distances au joueur (même ordre que have)
 * @returns indice dans have, ou -1 si aucune n'est en trop.
 */
export function surplusIndex(want, have, dist) {
  const need = new Map();
  for (const t of want) need.set(t, (need.get(t) || 0) + 1);
  const cnt = new Map();
  for (const t of have) cnt.set(t, (cnt.get(t) || 0) + 1);
  let best = -1;
  for (let i = 0; i < have.length; i++) {
    if ((cnt.get(have[i]) || 0) <= (need.get(have[i]) || 0)) continue;
    if (best < 0 || (dist[i] || 0) > (dist[best] || 0)) best = i;
  }
  return best;
}

/** Facteur de vitesse d'une unité : le gros camion plafonne à 70 % de l'allure des autres (et reprend plus mollement). */
export function speedFactor(typeId) { return typeId === 'police_camion' ? 0.7 : 1; }

/**
 * Supplément (m) aux distances de la loi de poursuite (garde, contrôle à 9 m, écart entre unités) pour un véhicule
 * plus long qu'une berline : la moitié de l'excédent de longueur au-delà de 4,5 m. 0 pour la citadine et les berlines,
 * donc loi inchangée pour elles.
 */
export function lengthExtra(len) { const l = +len || 0; return l > 4.5 ? (l - 4.5) / 2 : 0; }

/** Sirène d'un type : 'pompiers' (deux tons plus graves et plus lents), 'police_lourd' (police, plus grave) ou 'police'. */
export function sirenKind(typeId) {
  const id = String(typeId || '');
  if (id.startsWith('pompier')) return 'pompiers';
  if (id === 'police_camion') return 'police_lourd';
  return 'police';
}
/** Couleur de repli (type absent du catalogue : citadine repeinte aux couleurs du service). */
export function fallbackColor(typeId) { return String(typeId || '').startsWith('pompier') ? '#c8191e' : '#1f4fd8'; }

/** Interventions d'ambiance : types et poids (grande échelle et feux de forêt plus rares). */
export const SECOURS_TYPES = [
  ['pompier_fpt', 3], ['pompier_vsav', 3], ['police_patrouille', 3], ['police_fourgon', 2], ['pompier_echelle', 1], ['pompier_ccf', 1],
];
/** Tirage pondéré d'un type d'intervention ; r dans [0, 1). */
export function pickSecoursType(r) {
  let total = 0;
  for (const t of SECOURS_TYPES) total += t[1];
  let x = Math.max(0, Math.min(0.999999, +r || 0)) * total;
  for (const t of SECOURS_TYPES) { x -= t[1]; if (x < 0) return t[0]; }
  return SECOURS_TYPES[0][0];
}
/** Délai (s de jeu) avant la prochaine intervention : 2 à 4 min ; × 1,5 en qualité basse. r dans [0, 1). */
export function secoursDelay(r, quality) {
  const k = Math.max(0, Math.min(1, +r || 0));
  return (120 + 120 * k) * (quality === 'low' ? 1.5 : 1);
}
/** Allure de croisière (m/s) d'un véhicule d'intervention : les gros porteurs un peu moins vite. */
export function secoursSpeed(typeId) { return typeId === 'pompier_echelle' || typeId === 'pompier_fpt' ? 12.5 : typeId === 'pompier_ccf' ? 13 : 14; }
