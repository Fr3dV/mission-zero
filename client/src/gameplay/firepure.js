// Incendie : règles PURES (sans navigateur ni Three.js, testées sous Node) partagées par la mise en scène (eventsfx.js,
// events.js), le joueur (duty.js), les secours IA (traffic/secours.js) et la nacelle (vehicles/firelift.js).
export const GRAV = 9.8;
export const FIRE_STEPS = 4;            // paliers visibles d'un feu entier
export const TALL_FIRE = 7.5;           // m au-dessus du trottoir : à partir de là, les pompiers envoient la grande échelle

/**
 * Trajectoire balistique d'un jet d'eau de (fx, fy, fz) à (tx, ty, tz) -> out { T durée de vol (s), vx, vy, vz vitesse à la
 * sortie, d portée (m) } : lent de près (l'arc se voit), rapide de loin.
 */
export function jetArc(fx, fy, fz, tx, ty, tz, out) {
  const dx = tx - fx, dy = ty - fy, dz = tz - fz, d = Math.hypot(dx, dy, dz), T = Math.max(0.3, Math.min(1.5, d / (8 + 0.55 * d)));
  out.d = d; out.T = T; out.vx = dx / T; out.vz = dz / T; out.vy = dy / T + 0.5 * GRAV * T;
  return out;
}
/** Hauteur des flammes montrées pour une intensité 0..1 : elles tiennent, puis tombent d'un cran à chaque palier. */
export function fireLook(fire) {
  const f = Math.max(0, Math.min(1, fire)) * FIRE_STEPS, n = Math.floor(f), r = f - n;
  if (f <= 0) return 0;
  const u = Math.min(1, r / 0.35), s = u * u * (3 - 2 * u); // (le premier tiers de chaque palier : la chute ; ensuite un plateau)
  return Math.min(1, (n + s * 0.88 + r * 0.12) / FIRE_STEPS);
}
/** Palier en cours : 4 (plein feu) .. 1, 0 éteint. */
export const fireStep = (fire) => (fire > 0 ? Math.min(FIRE_STEPS, Math.ceil(fire * FIRE_STEPS - 1e-9)) : 0);
/** Texte de la jauge pendant l'arrosage. */
const STEP_TEXT = ['Feu éteint !', 'Presque éteint, tenez bon !', 'Le feu recule !', 'Les flammes baissent…', 'En plein dans les flammes !'];
export const stepText = (fire) => STEP_TEXT[fireStep(fire)];
