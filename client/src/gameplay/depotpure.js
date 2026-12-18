// Casernes et commissariats (contrat « camions pilotables ») — fonctions pures partagées par depots.js, ses tests
// (depots.test.mjs) et l'outil de placement tools/osm/depots.mjs. Seul import : le catalogue (JS pur).
//
//   serviceOf(typeId)        -> 'police' | 'pompiers' | 'vsav' | null (l'ambulance des pompiers est à part : 'vsav')
//   vehicleLabel(typeId)     -> « le camion de pompiers », « la voiture de police »… (invite « Monter dans … »), ou null
//   lineupOf(depot)          -> types garés devant le dépôt, de l'avant de la file vers l'arrière
//   lineupLength(types)      -> longueur de la file (m), écarts compris
//   slotsOf(depot, types?)   -> [{ typeId, x, z, yaw, hl, hw }] : places le long du trottoir, centrées sur (depot.x, depot.z)
//   findCurbSpot(G, bx, bz, types, curbSlot) -> { x, z, yaw, h, s, off, dist, n, forced } | null : la bordure la plus
//                               proche du bâtiment (bx, bz), de son côté de la rue, où toute la file tient (outil et tests)
//   frontOf(depot, types?)   -> { x, z, yaw } : point sur la chaussée, derrière la file, tourné vers elle (sonde ?tp=depot)
import { SERVICE_VEHICLE_BY_ID } from '@shared/catalog.js';

export const DEPOT_GAP = 1.4;          // jour entre deux véhicules garés à la file (m)
const NODE_MARGIN = 7;                 // la file s'arrête à 7 m au moins des carrefours (m)
const SEARCH_R = 120;                  // bordure cherchée à moins de 120 m du bâtiment (grandes casernes : cour au milieu de l’îlot)
// drapeaux du graphe routier (traffic/graph.js) exclus : rond-point, tunnel, pont, voie rapide, rampe, voie interdite, demi-tour
const BAD_FLAGS = 1 | 2 | 4 | 8 | 32 | 128 | 256;
const KIND_PEDESTRIAN = 4;

const LABEL = {
  pompier_fpt: 'le camion de pompiers', pompier_ccf: 'le camion de pompiers', pompier_echelle: 'la grande échelle des pompiers',
  pompier_vsav: "l'ambulance des pompiers", police_patrouille: 'la voiture de police', police_break: 'la voiture de police',
  police_fourgon: 'le fourgon de police', police_camion: 'le camion de police',
};

/** Service d'un modèle : 'police', 'pompiers', 'vsav' (ambulance des pompiers) ou null (voiture ordinaire). */
export function serviceOf(typeId) {
  const s = SERVICE_VEHICLE_BY_ID[typeId];
  if (!s) return null;
  if (typeId === 'pompier_vsav') return 'vsav';
  return s.service === 'police' || s.service === 'pompiers' ? s.service : null;
}
/** Nom avec article pour l'invite du joueur, ou null pour une voiture ordinaire. */
export function vehicleLabel(typeId) { return LABEL[typeId] || null; }

/**
 * File garée devant un dépôt : caserne = ambulance + FPT + grande échelle (caserne de périphérie, `ccf` : le camion
 * feux de forêt remplace l'échelle) ; commissariat = patrouille + break + fourgon (+ camion pour le grand, `big`).
 * L'ambulance est en tête : la place libre devant la file lui suffit pour sortir tout droit (au milieu, avec DEPOT_GAP
 * devant et derrière, une caisse de 6,3 m ne sortait pas sans emboutir le FPT). Même longueur : places inchangées.
 */
export function lineupOf(d) {
  if (d && d.kind === 'caserne') return d.ccf ? ['pompier_vsav', 'pompier_fpt', 'pompier_ccf'] : ['pompier_vsav', 'pompier_fpt', 'pompier_echelle'];
  return d && d.big ? ['police_patrouille', 'police_break', 'police_fourgon', 'police_camion'] : ['police_patrouille', 'police_break', 'police_fourgon'];
}
const specOf = (t) => SERVICE_VEHICLE_BY_ID[t] || { length: 4.5, width: 1.9 };
export function lineupLength(types) {
  let L = 0;
  for (let i = 0; i < types.length; i++) L += specOf(types[i]).length + (i ? DEPOT_GAP : 0);
  return L;
}
const lineupWidth = (types) => { let w = 0; for (const t of types) w = Math.max(w, specOf(t).width); return w; };

/**
 * Places de la file : le premier type en tête (côté avant, direction (-sin yaw, -cos yaw)), les suivants derrière.
 * Chaque place : { typeId, x, z, yaw, hl (demi-longueur), hw (demi-largeur) }.
 */
export function slotsOf(d, types = lineupOf(d)) {
  const fx = -Math.sin(d.yaw), fz = -Math.cos(d.yaw), L = lineupLength(types), out = [];
  let a = L / 2; // abscisse (vers l'avant) du pare-chocs avant de la place courante
  for (const t of types) {
    const sp = specOf(t), hl = sp.length / 2;
    const c = a - hl;
    out.push({ typeId: t, x: d.x + fx * c, z: d.z + fz * c, yaw: d.yaw, hl, hw: sp.width / 2 });
    a -= sp.length + DEPOT_GAP;
  }
  return out;
}

/** Point sur la chaussée à 7 m derrière la file, décalé vers l'axe de la rue, tourné vers elle. */
export function frontOf(d, types = lineupOf(d)) {
  const fx = -Math.sin(d.yaw), fz = -Math.cos(d.yaw), back = lineupLength(types) / 2 + 7;
  const side = Number.isFinite(d.side) ? d.side : 1; // côté du trottoir (+1 : à droite du sens de la file)
  const rx = -fz * side, rz = fx * side; // vers la droite (côté trottoir) ; on se décale à l'opposé, vers l'axe
  return { x: d.x - fx * back - rx * 2.4, z: d.z - fz * back - rz * 2.4, yaw: d.yaw };
}

/**
 * Bordure la plus proche du bâtiment (bx, bz), de son côté de la rue, où la file tient tout entière le long du
 * trottoir (curbSlot du trafic : hors bande roulante centrale, hors virage, à 7 m des carrefours), sur une rue
 * ordinaire (ni pont, ni tunnel, ni voie rapide, ni rond-point, ni rue piétonne). Faute de place pour toute la file,
 * on retire le dernier véhicule (2 au moins). Dernier recours (`forced`) : le long de la bordure de la rue la plus
 * proche, même si la file mord sur une voie. `curbSlot(G, h, s, w, l)` est passé par l'appelant (traffic/cars.js).
 */
export function findCurbSpot(G, bx, bz, types, curbSlot, maxD = SEARCH_R) {
  for (let n = types.length; n >= 2; n--) {
    const t = types.slice(0, n), L = lineupLength(t), w = lineupWidth(t);
    const r = scan(G, bx, bz, L, w, curbSlot, maxD, false);
    if (r) { r.n = n; return r; }
  }
  const t = types.slice(0, 2), r = scan(G, bx, bz, lineupLength(t), lineupWidth(t), null, maxD, true);
  if (r) { r.n = 2; r.forced = true; }
  return r;
}
function scan(G, bx, bz, L, w, curbSlot, maxD, forced) {
  const { hFrom, nx, nz, hUx, hUz, hLen, hFlag, hKind, hDrive, hWidth } = G;
  let best = null, bd = maxD;
  for (let h = 0; h < G.hCount; h++) {
    if (hFlag[h] & BAD_FLAGS || hKind[h] === KIND_PEDESTRIAN || !(hDrive[h] || hDrive[h ^ 1])) continue;
    const len = hLen[h];
    if (len < L + 2 * NODE_MARGIN) continue;
    const ax = nx[hFrom[h]], az = nz[hFrom[h]], ux = hUx[h], uz = hUz[h];
    const s0 = (bx - ax) * ux + (bz - az) * uz, lat = (bz - az) * ux - (bx - ax) * uz; // lat > 0 : à droite de h
    if (lat <= 0 || lat > maxD || s0 < -maxD || s0 > len + maxD) continue;
    const lo = NODE_MARGIN + L / 2, hi = len - NODE_MARGIN - L / 2;
    const sc = Math.max(lo, Math.min(hi, s0));
    // de la projection du bâtiment vers les extrémités, par pas de 1 m : la première place valable de chaque côté
    for (let k = 0; k <= 2 * (hi - lo) + 2; k++) {
      const s = sc + (k & 1 ? -1 : 1) * Math.ceil(k / 2);
      if (s < lo - 1e-6 || s > hi + 1e-6) continue;
      let off;
      if (forced) off = Math.max(0, hWidth[h] / 2 - 0.2 - w / 2);
      else { off = curbSlot(G, h, s, w, L); if (off < 0) continue; }
      const x = ax + ux * s - uz * off, z = az + uz * s + ux * off, d = Math.hypot(x - bx, z - bz);
      if (d < bd) {
        bd = d;
        // garée dans le sens de la circulation (sens unique remonté par h ^ 1 : cap de h ^ 1)
        const dir = hDrive[h] ? 1 : -1;
        best = { x, z, yaw: Math.atan2(-ux * dir, -uz * dir), h, s, off, dist: d, n: 0, forced, side: dir };
      }
      break;
    }
  }
  return best;
}
