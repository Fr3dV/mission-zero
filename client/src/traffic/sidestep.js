// Piétons : se croiser et se doubler sans se traverser. Calcul pur, appelé quelques fois par seconde pour chaque promeneur en marche.
const AHEAD = 2.3;  // m : on réagit à ce qui se trouve devant à cette distance
const WIDE = 0.62;  // m : écart latéral en dessous duquel on se toucherait
const LEVEL = 2;    // m : au-delà, l'autre est sur un autre niveau

/**
 * p marche dans la direction unitaire (ux, uz). Remplit out.side (pas de côté voulu, de -1 à gauche à +1 à droite) et out.gap (part de la
 * vitesse à garder, de 0,35 à 1). Un marcheur qui vient en face : chacun serre à sa droite, sauf s'ils sont déjà décalés. Un marcheur plus lent ou arrêté : on le contourne
 * du côté le plus libre, en ralentissant si l'on est déjà sur ses talons.
 */
export function sidestep(p, ux, uz, list, out) {
  let side = 0, gap = 1, best = 0;
  for (let i = 0; i < list.length; i++) {
    const q = list[i];
    if (q === p || !q.active) continue;
    const rx = q.x - p.x, rz = q.z - p.z;
    if (rx > AHEAD || rx < -AHEAD || rz > AHEAD || rz < -AHEAD || Math.abs(q.y - p.y) > LEVEL) continue;
    const f = rx * ux + rz * uz, l = rz * ux - rx * uz; // devant ; à droite (droite de (ux, uz) = (-uz, ux))
    if (f < -0.35 || f > AHEAD || l > WIDE || l < -WIDE) continue;
    const along = -(Math.sin(q.yaw) * ux + Math.cos(q.yaw) * uz), walks = q.mode === 0 && !q.idle && q.stage !== 5 && q.stage !== 2 && q.stage !== 6;
    const oncoming = walks && along < -0.3;
    const near = 1 - Math.max(0, f) / AHEAD; // 0 au loin, 1 à sa hauteur
    if (near > best) {
      best = near;
      const w = (1 - Math.abs(l) / WIDE) * 0.6 + 0.4;
      // à égalité, celui de plus petit rang passe à gauche : deux marcheurs superposés s'écartent au lieu de se suivre
      const s = oncoming && l < 0.2 && l > -0.2 ? 1 : l > 0.03 ? -1 : l < -0.03 ? 1 : p.idx < q.idx ? -1 : 1;
      side = s * w * Math.min(1, 0.45 + near);
    }
    if (f > 0.1 && f < 0.95 && !oncoming && Math.abs(l) < 0.45) gap = Math.min(gap, Math.max(0.35, (f - 0.1) / 0.85));
  }
  out.side = side; out.gap = gap;
  return out;
}
