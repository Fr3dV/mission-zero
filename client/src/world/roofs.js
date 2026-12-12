// Toits et plateformes praticables (contrat v7) : recherche du toit sous un point, plateformes déclarées
// (belvédères des monuments) et couche de hauteur étendue. Aucune dépendance à three : fonctions pures testables.
//
// Chemin le plus chaud du jeu (joueur, voitures, piétons, caméra) : le rejet `y <= base + 2.0` passe AVANT toute
// recherche, et rien n'est alloué.

export const STEP_UP = 1.2; // même valeur que shared/terrain.js : marche franchissable
export const ROOF_MIN_ABOVE = 2.0; // en dessous de base + 2,0 m, l'appelant est « dans la rue » : aucune recherche

/** Le point (px, pz) est-il dans le rectangle orienté de centre (cx, cz), demi-côtés hw × hd, rotation (cos, sin) ? */
export function inRect(px, pz, cx, cz, hw, hd, cos, sin) {
  const dx = px - cx, dz = pz - cz, lx = dx * cos - dz * sin, lz = dx * sin + dz * cos;
  return lx >= -hw && lx <= hw && lz >= -hd && lz <= hd;
}

/** Choix du plus haut ≤ lim : rend `cand` s'il bat `best` sans dépasser `lim`, sinon `best` (undefined = rien encore). */
export function pickHighest(best, cand, lim) {
  if (cand === undefined || cand !== cand || cand > lim) return best;
  return best === undefined || cand > best ? cand : best;
}

/**
 * @param bld    index des immeubles : { forEachAt(x, z, fn(i)), sort(i), rect (RAW, COS, SIN, SC), roofY(i) }
 * @param levels niveaux superposés : { layer(x, z, base, y) }
 * @param opts   { on: bool } état initial des toits
 */
export function createRoofs(bld, levels, opts = {}) {
  let roofsOn = opts.on !== false;
  const platforms = [];
  const stat = { roofCalls: 0 };
  // boîte englobante globale des plateformes (rejet immédiat hors de celle-ci)
  let px0 = Infinity, px1 = -Infinity, pz0 = Infinity, pz1 = -Infinity;
  const rebound = () => {
    px0 = pz0 = Infinity; px1 = pz1 = -Infinity;
    for (const p of platforms) { if (p.x - p.r < px0) px0 = p.x - p.r; if (p.x + p.r > px1) px1 = p.x + p.r; if (p.z - p.r < pz0) pz0 = p.z - p.r; if (p.z + p.r > pz1) pz1 = p.z + p.r; }
  };
  function addPlatform({ x, z, hw, hd, rot = 0, y }) {
    const p = { x: +x, z: +z, hw: +hw, hd: +hd, rot: +rot || 0, y: +y, cos: Math.cos(+rot || 0), sin: Math.sin(+rot || 0), r: Math.hypot(+hw, +hd) };
    if (!Number.isFinite(p.x + p.z + p.hw + p.hd + p.y)) return null;
    platforms.push(p); rebound();
    return p;
  }
  function removePlatform(p) { const i = platforms.indexOf(p); if (i < 0) return false; platforms.splice(i, 1); rebound(); return true; }

  // ----- recherche du toit : état de la visite dans des variables du module (aucune fermeture allouée par appel)
  let qx = 0, qz = 0, qLim = Infinity, qBest;
  const { RAW, COS, SIN, SC } = bld.rect;
  const visit = (i) => {
    if (!bld.sort(i)) return; // rogne (SC) et écarte (ST = 2) paresseusement
    const o = i * 6, s = SC[i];
    if (!inRect(qx, qz, RAW[o], RAW[o + 1], RAW[o + 2] * 0.5 * s, RAW[o + 3] * 0.5 * s, COS[i], SIN[i])) return;
    qBest = pickHighest(qBest, bld.roofY(i), qLim);
  };
  /** Hauteur absolue du toit praticable en (x, z) : le plus haut ≤ y + 1,2 (sans y : le plus haut), ou undefined. */
  function roofAt(x, z, y) {
    if (!roofsOn) return undefined;
    stat.roofCalls++;
    qx = x; qz = z; qLim = y === undefined ? Infinity : y + STEP_UP; qBest = undefined;
    bld.forEachAt(x, z, visit);
    return qBest;
  }
  /** Couche de hauteur (SEULE définition, contrat v7) : niveaux superposés + plateformes + toits. */
  function layer(x, z, base, y) {
    const h = levels.layer(x, z, base, y);
    if (!roofsOn || y === undefined || y <= base + ROOF_MIN_ABOVE) return h; // tout ce qui roule ou marche dans la rue sort ici
    let best = h === undefined ? base : h;
    const lim = y + STEP_UP;
    if (x >= px0 && x <= px1 && z >= pz0 && z <= pz1) {
      for (let k = 0; k < platforms.length; k++) {
        const p = platforms[k];
        if (p.y <= lim && p.y > best && inRect(x, z, p.x, p.z, p.hw, p.hd, p.cos, p.sin)) best = p.y;
      }
    }
    // toits : seulement hors de tout tablier EN HAUTEUR (au-dessus d'un tunnel couvert, h vaut le sol de la rue : le toit compte)
    if (h === undefined || h <= base + ROOF_MIN_ABOVE) { const r = roofAt(x, z, y); if (r !== undefined && r > best) best = r; }
    return best === base && h === undefined ? undefined : best;
  }
  return {
    roofAt, addPlatform, removePlatform, platforms, layer, stat,
    setRoofs(on) { roofsOn = !!on; },
    get roofs() { return roofsOn; },
  };
}
