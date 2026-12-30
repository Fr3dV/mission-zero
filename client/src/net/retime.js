// Datation des états reçus d'un joueur distant (sans changer le format réseau).
// Un joueur envoie son état 15 fois par seconde, le serveur diffuse 12 fois par seconde le DERNIER état reçu, daté de la diffusion : chaque
// état a donc entre 0 et 70 ms d'âge, et cet âge change à chaque fois. Rejoué tel quel, un pas régulier avance par à-coups (de −40 % à +100 %).
// Ici, l'instant réel d'un état est retrouvé : temps écoulé = distance parcourue / vitesse envoyée, recalé doucement sur l'âge moyen.
const AGE = 35, AGE_MAX = 95; // ms
const PULL = 0.12;            // rappel vers l'âge moyen, par état
/** Retard d'affichage à ajouter à INTERP_DELAY_MS : l'âge moyen d'un état. */
export const EXTRA_DELAY_MS = AGE;

/** Instant (ms, horloge du serveur) de l'état s diffusé à l'instant ts ; prev : l'état précédent, déjà daté (prev.t), ou null. */
export function stateTime(prev, s, ts) {
  const mid = ts - AGE;
  if (!prev) return mid;
  const min = prev.t + 1, d = Math.hypot(s.x - prev.x, s.z - prev.z), v = (Math.abs(prev.speed) + Math.abs(s.speed)) / 2;
  if (d < 0.02 || v < 0.3 || ts - prev.t > 400) return Math.max(min, mid); // à l'arrêt, ou après une coupure
  const t = prev.t + (d / v) * 1000;
  return Math.max(min, Math.min(ts, Math.max(ts - AGE_MAX, t + (mid - t) * PULL)));
}
/** Le serveur a-t-il rediffusé le même état alors que le joueur avance ? À ignorer : il ferait marquer un arrêt. */
export const isRepeat = (prev, s) => !!prev && s.x === prev.x && s.z === prev.z && s.yaw === prev.yaw && s.anim === prev.anim && s.mode === prev.mode && s.speed === prev.speed && Math.abs(s.speed) > 0.3;
