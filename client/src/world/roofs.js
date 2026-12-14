// Toits et plateformes praticables (contrat v7) : recherche du toit sous un point, plateformes déclarées
// (belvédères des monuments) et couche de hauteur étendue. Aucune dépendance à three : fonctions pures testables.
//
// Chemin le plus chaud du jeu (joueur, voitures, piétons, caméra) : le rejet `y <= base + 2.0` passe AVANT toute
// recherche de toit, et rien n'est alloué.
//
// Plateformes BASSES (sol des monuments : parvis, podium, paliers, marches ; { low: true }) : elles peuvent n'être qu'à
// 0,02-2 m au-dessus du relief, là où le rejet ci-dessus écarte tout. Elles sont rangées à part, en grappes (boîte
// englobante par monument, fusion à moins de LOW_MERGE m) : hors de ces boîtes, deux comparaisons par grappe et rien
// d'autre ; dans une boîte, seules ses plateformes sont parcourues. Toujours actives (indépendantes des toits : c'est le
// sol du monument). Une plateforme basse peut porter un relief propre, yAt(lx, lz) -> y absolu, (lx, lz) dans son
// repère (centre, axes tournés de rot, comme inRect) : escalier dont les marches varient en travers, rampe. Sans y
// (appelant « au niveau de la rue », y absent) rien ne change.

export const STEP_UP = 1.2; // même valeur que shared/terrain.js : marche franchissable
export const ROOF_MIN_ABOVE = 2.0; // en dessous de base + 2,0 m, l'appelant est « dans la rue » : aucune recherche de toit
export const LOW_MERGE = 40; // deux plateformes basses à moins de 40 m l'une de l'autre partagent une grappe

/** (lx, lz) : coordonnées de (px, pz) dans le repère du rectangle (centre cx, cz ; cos, sin comme inRect). */
export function toRect(px, pz, cx, cz, cos, sin, out) {
  const dx = px - cx, dz = pz - cz; out[0] = dx * cos - dz * sin; out[1] = dx * sin + dz * cos; return out;
}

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
  // plateformes basses, en grappes : [{ x0, x1, z0, z1, list }]
  const lows = [], lowC = [];
  const regroup = () => {
    lowC.length = 0;
    for (const p of lows) {
      const b = { x0: p.x - p.r, x1: p.x + p.r, z0: p.z - p.r, z1: p.z + p.r, list: [p] };
      for (let i = lowC.length - 1; i >= 0; i--) {
        const c = lowC[i];
        if (b.x0 > c.x1 + LOW_MERGE || c.x0 > b.x1 + LOW_MERGE || b.z0 > c.z1 + LOW_MERGE || c.z0 > b.z1 + LOW_MERGE) continue;
        b.x0 = Math.min(b.x0, c.x0); b.x1 = Math.max(b.x1, c.x1); b.z0 = Math.min(b.z0, c.z0); b.z1 = Math.max(b.z1, c.z1); b.list.push(...c.list);
        lowC.splice(i, 1);
      }
      lowC.push(b);
    }
  };
  function addPlatform({ x, z, hw, hd, rot = 0, y, low = false, yAt = null }) {
    const p = { x: +x, z: +z, hw: +hw, hd: +hd, rot: +rot || 0, y: +y, cos: Math.cos(+rot || 0), sin: Math.sin(+rot || 0), r: Math.hypot(+hw, +hd), low: !!low, yAt: typeof yAt === 'function' ? yAt : null };
    if (!Number.isFinite(p.x + p.z + p.hw + p.hd + p.y)) return null;
    if (p.low) { lows.push(p); regroup(); } else { platforms.push(p); rebound(); }
    return p;
  }
  function removePlatform(p) {
    let i = platforms.indexOf(p);
    if (i >= 0) { platforms.splice(i, 1); rebound(); return true; }
    i = lows.indexOf(p); if (i < 0) return false;
    lows.splice(i, 1); regroup(); return true;
  }
  /** Plateforme basse la plus haute en (x, z) à portée de marche de y (≤ y + 1,2) et au-dessus de `best`, sinon `best`. */
  const LP = [0, 0];
  function lowAt(x, z, y, best) {
    const lim = y + STEP_UP;
    for (let c = 0; c < lowC.length; c++) {
      const C = lowC[c];
      if (x < C.x0 || x > C.x1 || z < C.z0 || z > C.z1) continue;
      for (let k = 0; k < C.list.length; k++) {
        const p = C.list[k];
        toRect(x, z, p.x, p.z, p.cos, p.sin, LP);
        if (LP[0] < -p.hw || LP[0] > p.hw || LP[1] < -p.hd || LP[1] > p.hd) continue;
        const py = p.yAt ? p.yAt(LP[0], LP[1]) : p.y;
        if (py <= lim && py > best) best = py;
      }
    }
    return best;
  }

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
  /** Couche de hauteur (SEULE définition, contrat v7) : niveaux superposés + plateformes basses + plateformes + toits. */
  function layer(x, z, base, y) {
    let h = levels.layer(x, z, base, y);
    const h0 = h;
    if (y === undefined) return h;
    if (lowC.length) { const cur = h === undefined ? base : h, b = lowAt(x, z, y, cur); if (b > cur) h = b; }
    if (!roofsOn || y <= base + ROOF_MIN_ABOVE) return h; // tout ce qui roule ou marche dans la rue sort ici
    let best = h === undefined ? base : h;
    const lim = y + STEP_UP;
    if (x >= px0 && x <= px1 && z >= pz0 && z <= pz1) {
      for (let k = 0; k < platforms.length; k++) {
        const p = platforms[k];
        if (p.y <= lim && p.y > best && inRect(x, z, p.x, p.z, p.hw, p.hd, p.cos, p.sin)) best = p.y;
      }
    }
    // toits : seulement hors de tout tablier EN HAUTEUR (au-dessus d'un tunnel couvert, h vaut le sol de la rue : le toit compte)
    if (h0 === undefined || h0 <= base + ROOF_MIN_ABOVE) { const r = roofAt(x, z, y); if (r !== undefined && r > best) best = r; }
    return best === base && h === undefined ? undefined : best;
  }
  return {
    roofAt, addPlatform, removePlatform, platforms, lows, layer, stat,
    setRoofs(on) { roofsOn = !!on; },
    get roofs() { return roofsOn; },
  };
}
