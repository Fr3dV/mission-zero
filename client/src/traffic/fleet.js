// Trafic — flottes de secours : quels véhicules la police engage selon les képis, quels véhicules partent en
// intervention (secours.js), et quelle sirène ils portent. Module pur (aucun import) : testé par fleet.test.js.
// En fin de fichier, les règles pures des courses vers une scène (secours.js `dispatch`, testées par dispatch.test.js) :
// service d'un type (serviceOf), place le long de la bordure (parkAlong), départ hors champ (pickStart), durée sur place
// (sceneLimit), extinction (DOUSE_PER_SEC), courses simultanées (MAX_DISPATCH).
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

// ---------------------------------------------------------------- courses vers un événement (secours.js, dispatch)
/** Service d'un type de véhicule : 'vsav' (ambulance des pompiers), 'pompiers', 'police' ou null. */
export function serviceOf(typeId) {
  const id = String(typeId || '');
  if (id === 'pompier_vsav') return 'vsav';
  if (id.startsWith('pompier')) return 'pompiers';
  if (id.startsWith('police')) return 'police';
  return null;
}

/**
 * Abscisse (m, le long de la demi-arête) du centre d'un véhicule de demi-longueur hl garé près de `want`, dans [lo, hi],
 * sans chevaucher les places déjà prises (`taken` : bornes à plat [a0, b0, a1, b1, …] des caisses garées ou en route vers
 * cette rue), à `gap` m au moins de chacune. On préfère la place voulue, puis derrière une caisse déjà là (on n'a pas à
 * la dépasser), puis devant (pénalité de 15 m). Rien ne tient : `want` ramené dans [lo, hi] (bornes croisées : leur milieu).
 */
export function parkAlong(want, lo, hi, hl, taken = [], gap = 3) {
  if (lo > hi) lo = hi = (lo + hi) / 2;
  const fits = (s) => {
    if (s < lo - 1e-6 || s > hi + 1e-6) return false;
    for (let k = 0; k + 1 < taken.length; k += 2) if (s + hl + gap > taken[k] + 1e-6 && s - hl - gap < taken[k + 1] - 1e-6) return false;
    return true;
  };
  const w = Math.max(lo, Math.min(hi, want));
  if (fits(w)) return w;
  let best = NaN, bestC = Infinity;
  for (let k = 0; k + 1 < taken.length; k += 2) {
    const behind = taken[k] - gap - hl, ahead = taken[k + 1] + gap + hl;
    if (fits(behind) && Math.abs(behind - want) <= bestC) { best = behind; bestC = Math.abs(behind - want); }
    if (fits(ahead) && Math.abs(ahead - want) + 15 < bestC) { best = ahead; bestC = Math.abs(ahead - want) + 15; }
  }
  return bestC < Infinity ? best : w;
}

/**
 * Point de départ d'une course : indice dans les candidats (d : distance par la route jusqu'à la scène, air : distance à
 * vol d'oiseau du joueur, seen : dans le champ), -1 si aucun. De préférence hors champ, à au moins `airMin` m du joueur et
 * à [dMin, dMax] m par la route (tirage uniforme avec r dans [0, 1)) ; sinon le plus lointain hors champ (au moins
 * dFloor m) ; sinon le plus lointain tout court (au moins dFloor m).
 */
export function pickStart(d, air, seen, n, r, dMin = 150, dMax = 350, airMin = 70, dFloor = 25) {
  let good = 0;
  for (let i = 0; i < n; i++) if (!seen[i] && air[i] >= airMin && d[i] >= dMin && d[i] <= dMax) good++;
  if (good) {
    let k = Math.min(good - 1, Math.floor(Math.max(0, Math.min(0.999999, +r || 0)) * good));
    for (let i = 0; i < n; i++) if (!seen[i] && air[i] >= airMin && d[i] >= dMin && d[i] <= dMax && k-- === 0) return i;
  }
  let best = -1;
  for (let i = 0; i < n; i++) if (!seen[i] && d[i] >= dFloor && (best < 0 || d[i] > d[best])) best = i;
  if (best >= 0) return best;
  for (let i = 0; i < n; i++) if (d[i] >= dFloor && (best < 0 || d[i] > d[best])) best = i;
  return best;
}

/** Durée (s) passée sur place au plus : 3 min pour un événement, 45 s pour une course de sonde (sans événement). */
export function sceneLimit(hasEvent) { return hasEvent ? 180 : 45; }
/** Feu éteint par la lance d'un équipage IA : fraction de feu ôtée par seconde (un feu plein s'éteint en ~25 s). */
export const DOUSE_PER_SEC = 1 / 25;
/** Courses dispatch simultanées au plus (en plus de l'intervention d'ambiance). */
export const MAX_DISPATCH = 3;

/** Demi-largeur (m) de voiture IA prise pour juger si l'on passe à côté d'un véhicule de secours garé (la plus large du parc). */
export const PASS_HALF = 1;
/**
 * Un véhicule garé dont le flanc côté chaussée est à `flank` m de l'axe (> 0 : vers son trottoir) laisse-t-il passer les
 * voitures IA ? `band` : demi-largeur de la bande roulante du côté libre ; `half` : demi-chaussée ; `empty` : personne n'est
 * garé en face (la voiture peut alors serrer jusqu'à la bordure). Mêmes jeux que cars.goAround : 0,5 m avec lui, 0,35 m avec
 * la file des voitures garées.
 */
export function canPass(flank, band, half, empty) {
  return flank + band >= 2 * PASS_HALF + 0.85 || (empty && flank + half >= 2 * PASS_HALF + 0.4);
}
/**
 * Coût (m) d'une place : marche de l'équipage jusqu'à la scène, plus 18 m si elle bouche la rue, 12 m si elle est de
 * l'autre côté de la chaussée (le jet la traverserait), 6 m s'il faut tourner un coin de rue.
 */
export function spotCost(walk, blocks, wrongSide, corner) { return walk + (blocks ? 18 : 0) + (wrongSide ? 12 : 0) + (corner ? 6 : 0); }
