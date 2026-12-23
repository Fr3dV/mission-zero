// Casernes et commissariats (contrat « camions pilotables ») — fonctions pures partagées par depots.js, ses tests
// (depots.test.mjs) et l'outil de placement tools/osm/depots.mjs. Imports : modules partagés purs. La file garée (lineupOf,
// lineupLength, slotsOf, DEPOT_GAP, depotSlotId) vient de shared/jobs.js : le serveur arbitre les mêmes emplacements.
//
//   serviceOf(typeId)        -> 'police' | 'pompiers' | 'vsav' | null (l'ambulance des pompiers est à part : 'vsav')
//   vehicleLabel(typeId)     -> « le camion de pompiers », « la voiture de police »… (invite « Monter dans … »), ou null
//   lineupOf(depot)          -> types garés devant le dépôt, de l'avant de la file vers l'arrière
//   lineupLength(types)      -> longueur de la file (m), écarts compris
//   slotsOf(depot, types?)   -> [{ typeId, x, z, yaw, hl, hw }] : places le long du trottoir, centrées sur (depot.x, depot.z)
//   findCurbSpot(G, bx, bz, types, curbSlot) -> { x, z, yaw, h, s, off, dist, n, forced } | null : la bordure la plus
//                               proche du bâtiment (bx, bz), de son côté de la rue, où toute la file tient (outil et tests)
//   sideSpot(G, slot, side, curbSlot, accept) -> { x, z } | null : place voisine le long de la même bordure (place occupée)
//   frontOf(depot, types?)   -> { x, z, yaw } : point sur la chaussée, derrière la file, tourné vers elle (sonde ?tp=depot)
import { SERVICE_VEHICLE_BY_ID } from '@shared/catalog.js';
import { DEPOT_GAP, lineupOf, lineupLength, slotsOf, depotSlotId } from '@shared/jobs.js';

export { DEPOT_GAP, lineupOf, lineupLength, slotsOf, depotSlotId };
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

const lineupWidth = (types) => { let w = 0; for (const t of types) w = Math.max(w, SERVICE_VEHICLE_BY_ID[t]?.width || 1.9); return w; };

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

/**
 * Place voisine d'un emplacement occupé : la bordure de la MÊME rue, au plus près, derrière la file d'abord (devant, la
 * tête de file a besoin de sortir). Mêmes règles que findCurbSpot : curbSlot du trafic, à 7 m au moins des carrefours.
 * `accept(x, z, d)` (d = décalage en m, > 0 vers l'avant) juge le décor et les véhicules. null : aucune place à moins de maxD.
 */
export function sideSpot(G, slot, side, curbSlot, accept, maxD = 38) {
  const fx = -Math.sin(slot.yaw), fz = -Math.cos(slot.yaw), near = { h: -1, s: 0, d: 0, lat: 0 };
  if (!G?.nearest || !G.nearest(slot.x, slot.z, 12, near, true, fx, fz)) return null;
  // demi-arête dont la bordure droite est celle du dépôt (sens unique : la file regarde à l'envers de cette demi-arête)
  const h = side === -1 ? near.h ^ 1 : near.h, len = G.hLen[h], s0 = side === -1 ? len - near.s : near.s, dir = side === -1 ? -1 : 1;
  const ux = G.hUx[h], uz = G.hUz[h], n = G.hFrom[h], ax = G.nx[n], az = G.nz[n];
  for (const sign of [-1, 1]) for (let k = 1; k <= maxD; k++) {
    const s = s0 + sign * dir * k;
    if (s < NODE_MARGIN + slot.hl || s > len - NODE_MARGIN - slot.hl) continue;
    const off = curbSlot(G, h, s, slot.hw * 2, slot.hl * 2);
    if (off < 0) continue;
    const x = ax + ux * s - uz * off, z = az + uz * s + ux * off;
    if (accept(x, z, sign * k)) return { x, z };
  }
  return null;
}
