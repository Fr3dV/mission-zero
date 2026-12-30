// Arsenal des agents du Bureau des Bruits perdus (lot B) : trois outils de jouet, aucune arme réelle.
// Module pur (ni DOM, ni three) : lu par le jeu, le stand d'essai et les tests.
//
// Précisions du contrat apportées ici :
//  - LOADOUTS[mission] reste la liste COMPLÈTE des outils d'une mission ; GIVEN dit à quelle étape chacun est confié.
//    Première mission de chaque ville : la Pichenette seule au premier combat, puis l'Épuisette au second.
//    loadoutAt(mission, étape) rend la liste à cette étape.
//  - PLAYER.draw et PLAYER.stow sont des MARGES ajoutées au rayon de l'étape (sortie à rayon + 15, rangement à rayon + 30),
//    et non plus des distances fixes : une zone fait jusqu'à 45 m.
// Dispersions et reculs en degrés, distances en mètres, durées en secondes, cadences en tirs par seconde.
// bloomBack : 1,6 °/s (et non 4) : à 4 °/s la dispersion retombait à zéro entre deux coups, le tir maintenu ne coûtait rien.
// Réserve illimitée : seul le chargeur compte.
export const TOOLS = {
  pichenette: { id: 'pichenette', name: 'Pichenette', kind: 'ray', color: '#7df9ff', rate: 4.5, auto: true, dmg: 18, weak: 2, near: 35, far: 60, farK: 0.6, max: 70, spreadAim: 0.35, spreadHip: 1.6, bloom: 0.25, bloomMax: 1.2, bloomBack: 1.6, recoil: 0.55, recoilSide: 0.15, mag: 12, reload: 1.1 },
  epuisette: { id: 'epuisette', name: 'Épuisette', kind: 'net', color: '#ffd166', rate: 1.1, auto: false, dmg: 0, speed: 26, gravity: 6, r0: 0.45, r1: 0.9, max: 28, spreadAim: 0, spreadHip: 1, recoil: 1.4, recoilSide: 0, mag: 3, reload: 0.8, reloadEach: true, hold: { sourdine: 6, pantoufle: 6, cornet: 0, metronome: 4, grand: 2 } }, // cornet : tombe aussitôt
  barbouilleur: { id: 'barbouilleur', name: 'Barbouilleur', kind: 'paint', color: '#ff5fa2', rate: 9, auto: true, dmg: 7, weak: 1.5, speed: 22, gravity: 9, max: 12, spreadAim: 3, spreadHip: 4, recoil: 0.12, recoilSide: 0.1, mag: 45, reload: 1.8, blindHits: 3, blindWindow: 1, blindSec: 3.5 },
};
export const LOADOUTS = {
  bbp_la: ['pichenette', 'epuisette'], tls_bbp_voix: ['pichenette', 'epuisette'],
  bbp_tour: ['pichenette', 'epuisette', 'barbouilleur'], tls_bbp_diva: ['pichenette', 'epuisette', 'barbouilleur'],
};
/** Étape (index) à partir de laquelle un outil est confié ; absent = dès le départ. */
export const GIVEN = { bbp_la: { epuisette: 2 }, tls_bbp_voix: { epuisette: 2 } };
/** Outils confiés à l'étape `step` de la mission `id` (toujours au moins la Pichenette). */
export function loadoutAt(id, step = 0) {
  const all = LOADOUTS[id] || ['pichenette'], g = GIVEN[id];
  return all.filter((t) => TOOLS[t] && !(g && g[t] > step));
}
export const PLAYER = { aplomb: 100, regenDelay: 4, regen: 25, hurtImmune: 0.6, reviveImmune: 2, draw: 15, stow: 30, innocentR: 0.45, nearMiss: 2.5 };
/** Aide à la visée : cone et corr en degrés, follow en degrés par seconde, slow = facteur de sensibilité sur la cible. */
export const ASSIST = { touch: { cone: 12, follow: 35, corr: 2.5, slow: 0.45 }, pad: { cone: 8, follow: 22, corr: 1.5, slow: 0.55 }, kbd: { cone: 0, follow: 0, corr: 0, slow: 1 } };
