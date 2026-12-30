// Trafic — police (contrat v6 « képis et police »).
//
// Une « unité » est un véhicule de police à gyrophare, cinématique (ctx.vehicles.spawn remote, driver 'police',
// id 'police:<n>'), ni volable ni dynamique, ignorée par les piétons et par les voitures IA. Elle REJOUE LA TRACE du
// joueur : sa position (au sol) est échantillonnée toutes les 0,4 s (plus un point à chaque changement de cap), 60 s
// sont gardées ; l'unité avance le long de cette ligne brisée par setTransform, hauteur comprise (ponts, trémies).
// Elle passe donc exactement là où le joueur est passé — y compris à travers le trafic et sur les trottoirs (assumé :
// elle ne renverse personne).
//
// Apparition : à 120–160 m en arrière sur la trace si elle est assez longue ; sinon sur un nœud du graphe situé à
// cette distance PAR LA ROUTE (petite recherche bornée autour du joueur), d'où elle rejoint le point où se trouvait le
// joueur par l'itinéraire de ctx.gameplay.computeRoute (un seul calcul, budgetMs 4) ou, à défaut, par la ligne de
// nœuds trouvée par la recherche ; ensuite elle suit la trace.
//
// Raccourci : quand le joueur est en vue tout près (25 m, même niveau), qu'il s'éloigne ou s'arrête, et que la trace
// repasse à moins de 20 m de l'unité au moins 30 m de chemin plus loin (demi-tour, boucle), elle coupe droit vers ce
// point de la trace au lieu d'aller jusqu'au bout du détour — jamais à travers un immeuble ni l'eau
// (ctx.world.inBuilding / isWater, facultatifs).
//
// Loi de vitesse d'une unité, en trois temps (réglages plus bas) : APPROCHE lancée (v joueur + 8, sans ralentir dans les
// virages) jusqu'à 25 m du joueur, où elle est « engagée » ; elle garde cette allure jusqu'au premier CONTACT (14 m),
// sauf si le joueur a déjà pris la fuite (il a roulé plus vite qu'elle ne peut suivre depuis l'avis de recherche) ; puis
// POURSUITE : v + 3 plafonnée, et elle lève le pied dans les virages serrés de la trace — c'est là, et à pleine vitesse
// en ligne droite, qu'on la sème.
//
// Flotte (fleet.js, unitTypesFor) : 1 képi = une patrouille ; 2 = patrouille + break ; 3 = patrouille, break, fourgon et
// un gros camion. Le camion roule à 70 % de l'allure des autres (speedFactor) mais occupe la rue ; pour un véhicule plus
// long qu'une berline, les distances de garde, de contrôle (9 m) et d'écart entre unités sont allongées de la moitié de
// l'excédent de longueur (lengthExtra) — inchangées pour une citadine ou une berline. Type absent du catalogue : citadine
// bleue (repli de ctx.vehicles.spawn, couleur fallbackColor). Chaque véhicule porte v.siren ('police' | 'police_lourd').
//
// La police a UN seul chemin de commande : l'API ci-dessous, appelée par gameplay/heat.js (aucune écoute de heat:change).
//   ctx.traffic.police = { start(level), setLevel(level), stall(sec), stop(), active, engaged, dist, units }
//     start(level)   lance la poursuite : la flotte de unitTypesFor(level) (appelé deux fois = une seule flotte)
//     setLevel(level) ajuste la flotte d'une poursuite en cours (les types en surnombre, les plus lointains, rentrent)
//     stall(sec)     l'unité décroche : vitesse × 0,4 pendant sec (figure du joueur) ; sans effet sur une unité en approche
//     stop()         fin de poursuite : les unités sont retirées
//     active         une poursuite est en cours ; engaged : une unité est arrivée sur les talons du joueur depuis
//                    start() (à 25 m, sans détour restant sur son chemin)
//     dist           distance (m) de l'unité la plus proche, Infinity si aucune ; units : véhicules des unités actives
// Émet `police:stop {vehicle}` : unité à moins de 9 m (+ lengthExtra) du joueur roulant à moins de 1,5 m/s depuis 2 s.
import { baseHeightAt } from '@shared/terrain.js';
import { createCharacter } from '../player/index.js';
import { wheelFor } from '../player/acting.js';
import { KIND_PEDESTRIAN } from './graph.js';
import { ALL_VEHICLE_BY_ID } from '@shared/catalog.js';
import { unitTypesFor, missingType, surplusIndex, speedFactor, lengthExtra, sirenKind, fallbackColor } from './fleet.js';
import { bandLimits, junctionReach, PARK_END } from './cars.js';

// ---------------------------------------------------------------- réglages (toute la loi de poursuite est ici)
const TRACE_DT = 0.4;         // période d'échantillonnage de la trace (s)
const TRACE_KEEP = 60;        // durée de trace gardée (s)
const TRACE_STEP = 0.75;      // déplacement minimal entre deux échantillons (m)
const TRACE_TURN = Math.cos(12 * Math.PI / 180); // échantillon supplémentaire si le cap a tourné de plus de 12°
const CAP = 512;              // points par chemin (puissance de 2)
const SPAWN_MIN = 120, SPAWN_MAX = 160; // distance d'apparition, le long de la trace ou par la route (m)
const AIR_MIN = 112, AIR_MAX = 172;     // … et bornes à vol d'oiseau (toujours entre 100 et 180 m du joueur)
const REACH = 240;            // portée de la recherche de nœuds (m par la route)
const ENGAGE = 25;            // distance d'engagement (m)
const CUT_R = 20, CUT_SKIP = 30, CUT_STEP = 3; // raccourci : la trace repasse à moins de 20 m (autre chaussée d'un boulevard comprise), au moins 30 m de chemin plus loin ; ligne sondée tous les 3 m
const APPROACH_PLUS = 8, APPROACH_MIN = 20, APPROACH_MAX = 45;  // approche : max(v joueur + 8, 20), plafond 45 m/s
const CHASE_K = 1.0, CHASE_PLUS = 3, CHASE_MIN = 8;             // poursuite : clamp(v + 3, 8, vCap) — elle revient au pare-chocs sous vCap
const CHASE_CAP = 34, CHASE_CAP_K = 0.6, FOOT_CAP = 7.5;        // vCap = min(34, 0,6 × vitesse max du joueur) ; 7,5 à pied (le sprint est à 6,4)
// (0,85 avant la finition v6 : 32,3 m/s pour la Citadine, allure qu'on ne tient pas en ville ; 0,6 = 22,8 m/s : elle reste au
// pare-chocs d'un joueur à 20 m/s et ne lâche qu'une fuite franche ; inchangé, 34 m/s, pour les voitures de 57 m/s et plus)
const CONTACT = 14, FLEE_PLUS = 2; // engagée, elle garde la loi d'approche jusqu'au premier contact (14 m), sauf si le joueur a pris la fuite : plus de vCap + 2 m/s à un moment depuis start()
// (un joueur qui ne fuit pas tout de suite l'a toujours au pare-chocs au moins une fois, quels que soient ses virages ; une
// fuite lancée avant son arrivée se joue comme avant : plafonnée dès 25 m)
const TURN_COS = Math.cos(35 * Math.PI / 180), TURN_SPAN = 15, TURN_K = 0.45, TURN_TIME = 2, TURN_FLOOR = 10; // virage serré de la trace, unité en POURSUITE : × 0,45 pendant 2 s, sans descendre sous 10 m/s (ou sous sa vitesse voulue, si elle est plus basse)
// (les virages sont le moyen de la décrocher À PLEINE VITESSE : 22,8 -> 10,3 m/s derrière une Citadine en fuite. Le plancher
// garde la pression à allure ordinaire — derrière un joueur à 14 m/s elle passe de 17 à 10 m/s, pas à 7,7 — et à pied, où il
// dépasse FOOT_CAP : un sprint en zigzag ne la ralentit pas. En approche elle ne ralentit pas du tout.)
const STALL_K = 0.4;          // stall(sec) : vitesse × 0,4 (unités engagées seulement : une figure ne retarde pas l'approche)
const MIN_DIST = 7;           // jamais à moins de 7 m du joueur…
const HOLD_DIST = 7.8;        // … elle se cale un peu au-delà (et sous les 9 m du contrôle)
const UNIT_GAP = 9;           // écart entre deux unités qui se suivent (m)
const STOP_DIST = 9, STOP_SPEED = 1.5, STOP_TIME = 2;           // contrôle : police:stop
const LOST_DIST = 400, LOST_TIME = 20;                          // semée pour de bon : retirée
const ACCEL = 4, DECEL = 18;  // reprise après un ralentissement (voiturette poussive : c'est là que le joueur creuse l'écart) / freinage (m/s²)
const RESPAWN = 2.5;          // délai entre deux apparitions (s)
const RETIRE_MAX = 12;        // une unité congédiée encore dans le champ reste garée au plus 12 s
const LEVEL = 3;              // écart vertical (m) au-delà duquel on n'est pas au même niveau
const JUMP = 150;             // téléportation du joueur (m) : trace effacée
const MAXN = 640;             // nœuds explorés au plus par la recherche d'apparition
const DRIVER = { color: '#1b2a4a', skin: '#e0ac7e', name: 'agent-zero', attitude: 'relax', weather: '', colors: { hat: '#1b2333', bottom: '#1c1e22' }, outfit: { top: 'blouson', bottom: 'pantalon', shoes: 'bottines', hat: 'casquette', bag: 'none', scarf: false, glasses: 0, headphones: false } };
// Voitures garées : à moins de PARKED_R m (plus 1 m par m/s) d'une voiture à l'arrêt sans conducteur (stationnement,
// voiture abandonnée), une unité qui rejoue la trace ou coupe un angle se recale dans la bande roulante de la rue
// (cars.bandLimits : à SWERVE_MARGIN de son bord, au-delà c'est la file des voitures garées), toute sa caisse et en
// anticipant, et à STILL_GAP de chaque voiture garée (GAP_STEPS si le passage est plus étroit : le plus grand jeu
// possible) ; recalage de BAND_K m par mètre parcouru au plus (BAND_FAST si elle en est déjà sortie, 1 m/s au moins) ;
// virages pris à TURN_ALAT m/s² au plus ; voiture à l'arrêt qui barre le chemin (aucun recalage à BLOCK_GAP) : elle
// s'arrête derrière (blockD) au lieu de la pousser. Loin de toute voiture garée, elle repasse exactement sur la trace.
// (Rue Lepic, une unité qui rejoignait le joueur sur le trottoir poussait les voitures garées, et une patrouille une
// voiture abandonnée sur 25 à 34 m.)
const PARKED_R = 14, BAND_K = 0.6, BAND_FAST = 0.9, STILL_GAP = 0.35, BLOCK_GAP = 0.08, BLOCK_DECEL = 6, SHIFT_HYST = 0.12, TURN_ALAT = 4, TIGHT_SPAN = 1.5;
const GAP_STEPS = [0.28, 0.22, 0.16, 0.1, 0.04]; // jeux essayés quand STILL_GAP ne tient pas (voir bandShift)

export function createPolice(T) {
  const { ctx, G } = T;
  const { hFrom, hTo, hUx, hUz, hLen, hDrive, hKind, hOff0, outStart, outList } = G;
  const M = CAP - 1;

  // ---------------------------------------------------------------- trace du joueur (anneau)
  const tX = new Float32Array(CAP), tY = new Float32Array(CAP), tZ = new Float32Array(CAP);
  const tT = new Float64Array(CAP), tS = new Float64Array(CAP); // date, abscisse curviligne cumulée
  let tHead = -1, tCount = 0, tDx = 0, tDz = 0, now = 0;
  // tête vivante : position courante du joueur (au sol), sa vitesse, le plafond de vitesse de la poursuite
  let lx = 0, ly = 0, lz = 0, py = 0, lyT = -1, pvx = 0, pvz = 0, vP = 0, vCap = FOOT_CAP, seen = false, air = false;

  const units = [];     // unités en poursuite
  const vehicles = [];  // leurs véhicules (exposé : police.units)
  const retiring = [];  // unités congédiées, encore visibles
  const pool = [];      // états réutilisables (tampons de chemin)
  let wantTypes = [];   // flotte voulue (types), voir fleet.js
  let active = false, engaged = false, fled = false, dist = Infinity, want = 0, stallT = 0, spawnT = 0, serial = 0, checkT = 1;
  const last = { kind: '', len: 0 }; // dernière apparition (sondes) : 'trace' | 'route' | 'nodes' | 'edge'
  // sorties de locate() / dirAhead()
  let qx = 0, qy = 0, qz = 0, qdx = 0, qdz = -1, qi = 0, aDx = 0, aDz = 0;
  const tmpN = { h: -1, s: 0, d: 0, lat: 0 }, tmpE = { e: 0, s: 0, x: 0, z: 0 };

  /** Lit la position et la vitesse du joueur (son véhicule s'il conduit). @returns {boolean} false sans joueur. */
  function readPlayer(dt) {
    const pl = ctx.player, pv = pl && pl.mode === 'vehicle' ? pl.vehicle : null, p = pv ? pv.pos : pl && pl.pos;
    if (!p || !isFinite(p.x) || !isFinite(p.z)) return false;
    const ox = lx, oz = lz;
    lx = p.x; lz = p.z; py = isFinite(p.y) ? p.y : 0; lyT = -1;
    if (pv && pv.vel) { pvx = pv.vel.x; pvz = pv.vel.z; }
    else if (seen && dt > 1e-4) {
      // à pied (ou véhicule sans vecteur vitesse) : différence finie lissée
      const k = Math.min(1, dt * 10), ax = (lx - ox) / dt, az = (lz - oz) / dt;
      if (ax * ax + az * az < 3600) { pvx += (ax - pvx) * k; pvz += (az - pvz) * k; } else pvx = pvz = 0;
    }
    vP = Math.hypot(pvx, pvz);
    vCap = pv ? Math.min(CHASE_CAP, CHASE_CAP_K * ((pv.spec && pv.spec.maxSpeed) || 40)) : FOOT_CAP;
    air = pv ? pv.airborne === true || !!(pv.phys && pv.phys.air) : pl.grounded === false;
    seen = true;
    return true;
  }
  /** Hauteur de la trace sous le joueur : la sienne s'il est posé (tablier, trémie compris), le sol de son niveau s'il est en l'air. */
  function ground() {
    if (lyT === now) return ly;
    lyT = now;
    ly = py;
    if (air) { const y = ctx.heightAt(lx, lz, py); if (isFinite(y)) ly = y; } // un saut ne fait pas décoller la trace
    return ly;
  }
  function pushTrace(x, y, z) {
    let s = 0;
    if (tCount > 0) {
      const k = tHead & M, dx = x - tX[k], dz = z - tZ[k], d = Math.hypot(dx, dz);
      s = tS[k] + d;
      if (d > 1e-3) { tDx = dx / d; tDz = dz / d; }
    }
    tHead++;
    const k = tHead & M;
    tX[k] = x; tY[k] = y; tZ[k] = z; tT[k] = now; tS[k] = s;
    if (tCount < CAP) tCount++;
    for (let i = 0; i < units.length; i++) pathPush(units[i], x, y, z);
  }
  /** Échantillonnage : toutes les 0,4 s si l'on a bougé, plus tôt si le cap tourne ; oubli au-delà de 60 s. @returns true si téléporté. */
  function trace() {
    let jumped = false;
    if (tCount > 0) {
      const k = tHead & M, dx = lx - tX[k], dz = lz - tZ[k], d2 = dx * dx + dz * dz;
      if (d2 > JUMP * JUMP) { tCount = 0; tHead = -1; tDx = tDz = 0; pvx = pvz = vP = 0; jumped = true; }
      else if (d2 >= TRACE_STEP * TRACE_STEP) {
        let add = now - tT[k] >= TRACE_DT;
        if (!add && d2 >= 2.25) add = dx * tDx + dz * tDz < TRACE_TURN * Math.sqrt(d2);
        if (add) pushTrace(lx, ground(), lz);
      }
    }
    if (tCount === 0) pushTrace(lx, ground(), lz);
    while (tCount > 1 && now - tT[(tHead - tCount + 2) & M] > TRACE_KEEP) tCount--;
    return jumped;
  }

  // ---------------------------------------------------------------- chemin d'une unité (anneau privé : approche puis trace)
  function newUnit() {
    return {
      v: null, occ: null, pX: new Float32Array(CAP), pY: new Float32Array(CAP), pZ: new Float32Array(CAP), pS: new Float64Array(CAP),
      head: -1, count: 0, i: 0, s: 0, x: 0, y: 0, z: 0, yaw: 0, dx: 0, dz: -1, speed: 0, d: 1e9, rem: 0,
      engaged: false, chase: false, slowT: 0, turnS: 0, inTurn: false, lostT: 0, stopT: 0, stopSent: false, retireT: 0,
      type: '', spdK: 1, ext: 0, // type d'unité, facteur de vitesse, supplément de distance (véhicule long)
      hw: 0.9, hl: 2.3, shift: 0, chord: false, kS: 0, blockD: Infinity, // demi-largeur, demi-longueur ; recalage latéral courant (m, vers la droite du cap) dans la bande roulante
    };
  }
  function pathPush(u, x, y, z) {
    let s = 0;
    if (u.count > 0) {
      const k = u.head & M;
      s = u.pS[k] + Math.hypot(x - u.pX[k], z - u.pZ[k]);
      if (s - u.pS[k] < 0.05) return; // point confondu avec le précédent
    }
    u.head++;
    const k = u.head & M;
    u.pX[k] = x; u.pY[k] = y; u.pZ[k] = z; u.pS[k] = s;
    if (u.count < CAP) u.count++;
  }
  /** Abscisse du bout du chemin : le dernier point, prolongé jusqu'à la position courante du joueur. */
  function pathEnd(u) { const k = u.head & M; return u.pS[k] + Math.hypot(lx - u.pX[k], lz - u.pZ[k]); }
  /** Point du chemin à l'abscisse s : écrit qx, qy, qz, la direction du segment (qdx, qdz) et l'indice du segment qi. */
  function locate(u, s) {
    const pS = u.pS, first = u.head - u.count + 1;
    let i = u.i < first ? first : u.i;
    if (s < pS[i & M]) s = pS[i & M];
    while (i < u.head && pS[(i + 1) & M] <= s) i++;
    const a = i & M, ax = u.pX[a], ay = u.pY[a], az = u.pZ[a];
    let bx, by, bz, len;
    if (i < u.head) { const b = (i + 1) & M; bx = u.pX[b]; by = u.pY[b]; bz = u.pZ[b]; len = pS[b] - pS[a]; }
    else { bx = lx; by = ground(); bz = lz; len = Math.hypot(bx - ax, bz - az); }
    qi = i;
    if (len < 1e-3) { qx = ax; qy = ay; qz = az; qdx = u.dx; qdz = u.dz; return; }
    let t = (s - pS[a]) / len; if (t > 1) t = 1;
    qx = ax + (bx - ax) * t; qy = ay + (by - ay) * t; qz = az + (bz - az) * t;
    qdx = (bx - ax) / len; qdz = (bz - az) / len;
  }
  /** Direction du chemin à l'abscisse s2 (devant l'unité) : écrit aDx, aDz. @returns false si elle est indéterminée. */
  function dirAhead(u, s2) {
    const pS = u.pS;
    let j = u.i;
    while (j < u.head && pS[(j + 1) & M] <= s2) j++;
    const a = j & M;
    let dx, dz;
    if (j < u.head) { const b = (j + 1) & M; dx = u.pX[b] - u.pX[a]; dz = u.pZ[b] - u.pZ[a]; }
    else { dx = lx - u.pX[a]; dz = lz - u.pZ[a]; if (dx * dx + dz * dz < 2.25) return false; } // bout de trace trop court pour donner un cap
    const l = Math.hypot(dx, dz);
    if (l < 1e-3) return false;
    aDx = dx / l; aDz = dz / l;
    return true;
  }

  // ---------------------------------------------------------------- raccourci
  /** La ligne droite de l'unité au point (x, z), longue de len, est-elle libre (ni immeuble ni eau) ? */
  function clearLine(u, x, z, len) {
    const w = ctx.world;
    if (!w || !w.inBuilding) return true;
    const n = Math.ceil(len / CUT_STEP);
    for (let k = 1; k < n; k++) {
      const t = k / n, px = u.x + (x - u.x) * t, pz = u.z + (z - u.z) * t;
      if (w.inBuilding(px, pz, 1) || (w.isWater && w.isWater(px, pz))) return false;
    }
    return true;
  }
  /** Une AUTRE unité est-elle à moins de UNIT_GAP du point (x, z) ? (deux unités ne coupent pas vers le même point) */
  function otherUnitNear(u, x, z) {
    for (let i = 0; i < units.length; i++) { const o = units[i], gap = UNIT_GAP + u.ext + o.ext; if (o !== u && (o.x - x) * (o.x - x) + (o.z - z) * (o.z - z) < gap * gap) return true; }
    return false;
  }
  /**
   * Coupe le détour : cherche le point le plus avancé du chemin (au moins CUT_SKIP m plus loin) situé à moins de CUT_R
   * de l'unité, au même niveau, en ligne dégagée et libre d'une autre unité ; le point qui le précède devient la position de l'unité, qui
   * repart de là. Elle reste donc là où le joueur est réellement passé. @returns {boolean} true si le chemin a été coupé.
   */
  function shortcut(u) {
    const pS = u.pS, lim = u.s + CUT_SKIP;
    for (let j = u.head; j > u.i + 1 && pS[j & M] > lim; j--) {
      const k = j & M, dx = u.pX[k] - u.x, dz = u.pZ[k] - u.z, dy = u.pY[k] - u.y, r2 = dx * dx + dz * dz;
      if (r2 > CUT_R * CUT_R || dy >= LEVEL || dy <= -LEVEL) continue;
      const r = Math.sqrt(r2);
      if (otherUnitNear(u, u.pX[k], u.pZ[k]) || !clearLine(u, u.pX[k], u.pZ[k], r)) continue;
      const a = (j - 1) & M;
      u.pX[a] = u.x; u.pY[a] = u.y; u.pZ[a] = u.z; pS[a] = pS[k] - r;
      u.count = u.head - j + 2; u.i = j - 1; u.s = pS[a];
      u.turnS = 0; u.inTurn = false; // le virage du raccourci compte comme un virage neuf
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- apparition
  // Recherche bornée (Dijkstra) autour du joueur, À REBOURS : on remonte les demi-arêtes qu'une voiture emprunterait
  // pour venir jusqu'à lui. sDist = distance par la route, sPred = nœud suivant vers le joueur, sH = demi-arête à prendre.
  const sNode = new Int32Array(MAXN), sPred = new Int16Array(MAXN), sH = new Int32Array(MAXN), sDist = new Float32Array(MAXN), sDone = new Uint8Array(MAXN);
  let sN = 0, mark = null, slotOf = null, gen = 0;
  function addNode(node, d, pred, h) {
    if (mark[node] === gen) {
      const k = slotOf[node];
      if (!sDone[k] && d < sDist[k]) { sDist[k] = d; sPred[k] = pred; sH[k] = h; }
      return;
    }
    if (sN >= MAXN) return;
    mark[node] = gen; slotOf[node] = sN;
    sNode[sN] = node; sDist[sN] = d; sPred[sN] = pred; sH[sN] = h; sDone[sN] = 0; sN++;
  }
  /** @param h0 demi-arête roulable où se trouve le joueur, s0 son abscisse ; directed = respecter les sens de circulation. */
  function search(h0, s0, directed) {
    if (!mark) { mark = new Int32Array(G.nodeCount); slotOf = new Int16Array(G.nodeCount); }
    gen++; sN = 0;
    addNode(hFrom[h0], s0, -1, h0);
    if (!directed || hDrive[h0 ^ 1]) addNode(hTo[h0], hLen[h0] - s0, -1, h0 ^ 1);
    for (;;) {
      let u = -1, best = REACH;
      for (let k = 0; k < sN; k++) if (!sDone[k] && sDist[k] < best) { best = sDist[k]; u = k; }
      if (u < 0) break;
      sDone[u] = 1;
      const n = sNode[u];
      for (let q = outStart[n]; q < outStart[n + 1]; q++) {
        const h = outList[q], back = h ^ 1; // l'unité roulerait de hTo[h] vers n, donc sur `back`
        if (hKind[h] === KIND_PEDESTRIAN || !(directed ? hDrive[back] : hDrive[h] || hDrive[back])) continue;
        addNode(hTo[h], best + hLen[h], u, back);
      }
    }
  }
  function nearUnit(x, z, r) {
    for (let i = 0; i < units.length; i++) { const dx = units[i].x - x, dz = units[i].z - z; if (dx * dx + dz * dz < r * r) return true; }
    return false;
  }
  /** Nœud d'apparition : à 120–160 m par la route (élargi au besoin), 100–180 m à vol d'oiseau, de préférence hors champ. */
  function pickNode() {
    let best = -1, score = 1e9;
    for (let k = 0; k < sN; k++) {
      if (!sDone[k]) continue;
      const d = sDist[k];
      if (d < AIR_MIN) continue;
      const n = sNode[k], x = G.nx[n], z = G.nz[n], air = Math.hypot(x - lx, z - lz);
      if (air < AIR_MIN || air > AIR_MAX || nearUnit(x, z, 40)) continue;
      // hors de la fenêtre voulue : pénalité selon l'écart ; dans le champ de la caméra : pénalité fixe ; un peu de hasard
      let sc = d < SPAWN_MIN ? SPAWN_MIN - d : d > SPAWN_MAX ? d - SPAWN_MAX : 0;
      if (T.inView(x, z, baseHeightAt(x, z) + G.nodeEle[n])) sc += 25;
      // joueur en mouvement : elle doit arriver par-derrière (devant lui, il la croiserait de face avant qu'elle ne fasse demi-tour)
      if (vP > 3 && (x - lx) * pvx + (z - lz) * pvz > -0.2 * air * vP) sc += 80;
      sc += Math.random() * 12;
      if (sc < score) { score = sc; best = k; }
    }
    return best;
  }
  /** Deux points par tronçon (a → b), décalés de `off` m vers la droite : les angles deviennent des pans coupés. */
  function pushLeg(u, ax, az, bx, bz, off, ea, eb, flat) {
    const L = Math.hypot(bx - ax, bz - az);
    if (L < 0.5) return;
    const ux = (bx - ax) / L, uz = (bz - az) / L, c = Math.min(5, L * 0.35);
    for (let k = 0; k < 2; k++) {
      const s = k ? L - c : c, x = ax + ux * s - uz * off, z = az + uz * s + ux * off;
      pathPush(u, x, flat ? ctx.heightAt(x, z, ly + 0.4) : baseHeightAt(x, z) + ea + (eb - ea) * (s / L), z);
    }
  }
  /** Approche par la ligne de nœuds de la recherche, depuis le nœud du créneau k jusqu'au joueur. */
  function leadFromNodes(u, k) {
    while (k >= 0) {
      const n = sNode[k], h = sH[k], p = sPred[k];
      // tronçon entier jusqu'au nœud suivant ; pour le dernier, seulement jusqu'à la hauteur du joueur
      const L = p >= 0 ? hLen[h] : sDist[k];
      const off = hDrive[h] ? hOff0[h] : 0;
      pushLeg(u, G.nx[n], G.nz[n], G.nx[n] + hUx[h] * L, G.nz[n] + hUz[h] * L, off, G.nodeEle[n], G.eleAt(h, L), false);
      k = p;
    }
  }
  /** Approche par l'itinéraire du GPS : chaque tronçon est décalé sur la voie de droite de la demi-arête qu'il longe. */
  function leadFromRoute(u, path) {
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1], ax = a[0], az = a[1], bx = b[0], bz = b[1], L = Math.hypot(bx - ax, bz - az);
      if (!(L >= 0.5)) continue;
      const flat = !isFinite(a[2]) || !isFinite(b[2]), ea = flat ? 0 : a[2], eb = flat ? 0 : b[2];
      const ux = (bx - ax) / L, uz = (bz - az) / L;
      let off = 0;
      if (G.nearest((ax + bx) / 2, (az + bz) / 2, 5, tmpN, true, ux, uz, flat ? undefined : (ea + eb) / 2) && hUx[tmpN.h] * ux + hUz[tmpN.h] * uz > 0.8) off = hOff0[tmpN.h];
      pushLeg(u, ax, az, bx, bz, off, ea, eb, flat);
    }
  }
  /** Chemin d'une nouvelle unité. @returns {boolean} false si aucun point d'apparition n'a été trouvé cette fois. */
  function buildPath(u) {
    u.head = -1; u.count = 0;
    // la trace se termine exactement sous le joueur (jonction avec une éventuelle approche)
    if (tCount === 0 || Math.hypot(lx - tX[tHead & M], lz - tZ[tHead & M]) > 0.05) pushTrace(lx, ground(), lz);
    // 1) sur la trace, 120–160 m en arrière
    const first = tHead - tCount + 1, sh = tS[tHead & M];
    for (let j = tHead - 1; j >= first; j--) {
      const k = j & M, back = sh - tS[k];
      if (back < SPAWN_MIN) continue;
      if (back > SPAWN_MAX + 20) break;
      const air = Math.hypot(tX[k] - lx, tZ[k] - lz);
      if (air < AIR_MIN || air > AIR_MAX || nearUnit(tX[k], tZ[k], 40)) continue;
      for (let q = j; q <= tHead; q++) { const m = q & M; pathPush(u, tX[m], tY[m], tZ[m]); }
      last.kind = 'trace'; last.len = back;
      return true;
    }
    // 2) sur un nœud du graphe, à cette distance par la route
    const ele = ly - baseHeightAt(lx, lz);
    if (G.nearest(lx, lz, 45, tmpN, true, 0, 0, ele)) {
      const h0 = tmpN.h, s0 = tmpN.s;
      search(h0, s0, true);
      let k = pickNode();
      if (k < 0) { search(h0, s0, false); k = pickNode(); } // impasse à sens unique… : sans les sens de circulation
      if (k >= 0) {
        const n = sNode[k], sx = G.nx[n], sz = G.nz[n];
        let r = null;
        try { r = ctx.gameplay && ctx.gameplay.computeRoute ? ctx.gameplay.computeRoute(sx, sz, lx, lz, { metric: 'distance', budgetMs: 4, fromEle: G.nodeEle[n], toEle: ele }) : null; } catch (e) { r = null; }
        // l'itinéraire du GPS n'est retenu que s'il est complet et guère plus long que la ligne de nœuds
        const p = r && r.routed && !r.partial && r.path && r.path.length >= 2 && r.path.length < 160 && r.length <= sDist[k] * 1.3 + 30 ? r.path : null;
        if (p && Math.hypot(p[0][0] - sx, p[0][1] - sz) < 8) { leadFromRoute(u, p); last.kind = 'route'; last.len = r.length; }
        else { leadFromNodes(u, k); last.kind = 'nodes'; last.len = sDist[k]; }
        if (u.count > 0) { pathPush(u, lx, ly, lz); return true; }
      }
    }
    // 3) repli (aucune rue alentour) : une arête quelconque à bonne distance, puis tout droit
    if (G.randomEdgeNear(lx, lz, AIR_MIN + 6, AIR_MAX - 12, tmpE, 8) && !nearUnit(tmpE.x, tmpE.z, 40)) {
      pathPush(u, tmpE.x, ctx.heightAt(tmpE.x, tmpE.z), tmpE.z);
      pathPush(u, lx, ly, lz);
      last.kind = 'edge'; last.len = Math.hypot(tmpE.x - lx, tmpE.z - lz);
      return true;
    }
    return false;
  }
  /** Agent au volant (personnage simplifié assis, comme les conducteurs du trafic). */
  function seat(u) {
    const v = u.v;
    if (v.occupant || !v.group) return;
    try {
      const ch = createCharacter(ctx, { lod: true, shadow: false, ...DRIVER });
      if (!ch || !ch.group) return;
      const st = v.seat, sc = ch.scale || 1;
      v.group.add(ch.group);
      ch.group.position.set(st ? st.x : -(v.spec.width || 1.7) * 0.2, (st ? st.y : 0.45) - 0.5 * sc, st ? st.z : 0.12);
      ch.group.rotation.set(0, 0, 0); ch.group.visible = true;
      ch.setState({ anim: 'sit', speed: 0, wheel: wheelFor(v, ch.group), steer: 0 });
      if (ch.snap) ch.snap();
      v.occupant = u.occ = ch;
    } catch (e) { u.occ = null; }
  }
  function spawnUnit() {
    if (!ctx.vehicles || !ctx.vehicles.spawn || !readPlayer(0)) return false;
    lyT = -1; ground();
    const u = pool.pop() || newUnit();
    if (!buildPath(u)) { pool.push(u); return false; }
    u.i = u.head - u.count + 1; u.s = u.pS[u.i & M];
    u.dx = 0; u.dz = -1;
    locate(u, u.s);
    if (qdx === 0 && qdz === -1 && dirAhead(u, u.s + 1)) { qdx = aDx; qdz = aDz; }
    u.x = qx; u.y = qy; u.z = qz; u.dx = qdx; u.dz = qdz; u.yaw = G.yawOf(qdx, qdz);
    const type = missingType(wantTypes, units.map((o) => o.type)) || wantTypes[0] || 'police_patrouille';
    let v = null;
    // type absent du catalogue : citadine (repli du module véhicules) repeinte en bleu ; sinon la livrée du catalogue
    const opts = { remote: true, id: 'police:' + (++serial), beacon: true, y: u.y };
    if (!ALL_VEHICLE_BY_ID[type]) opts.color = fallbackColor(type);
    try { v = ctx.vehicles.spawn(type, u.x, u.z, u.yaw, opts); } catch (e) { v = null; }
    if (!v) { pool.push(u); return false; }
    v.driver = 'police';
    v.siren = sirenKind(type); // tonalité de la sirène (audio)
    if (v.setBeacon) v.setBeacon(true); // (sans gyrophare livré par le module véhicules : simple citadine bleue)
    u.v = v; u.occ = null;
    u.type = type; u.spdK = speedFactor(type); u.ext = lengthExtra(v.spec && v.spec.length);
    u.speed = u.spdK * Math.max(APPROACH_MIN, Math.min(APPROACH_MAX, vP + APPROACH_PLUS)); // elle arrive lancée
    u.engaged = false; u.chase = false; u.slowT = 0; u.turnS = 0; u.inTurn = false; u.lostT = 0; u.stopT = 0; u.stopSent = false; u.retireT = 0;
    u.hw = (v.spec && v.spec.width ? v.spec.width : 1.8) * 0.5; u.hl = (v.spec && v.spec.length ? v.spec.length : 4.6) * 0.5; u.shift = 0;
    u.d = Math.hypot(u.x - lx, u.y - ly, u.z - lz); u.rem = pathEnd(u) - u.s;
    seat(u);
    v.setTransform(u.x, u.z, u.yaw, u.speed, u.y);
    v.pos.y = u.y;
    units.push(u); vehicles.push(v);
    if (u.d < dist) dist = u.d;
    return true;
  }
  function removeUnit(u) {
    const v = u.v;
    if (u.occ) { if (v && v.occupant === u.occ) v.occupant = null; u.occ.group.removeFromParent(); if (u.occ.dispose) u.occ.dispose(); u.occ = null; }
    if (v) { try { ctx.vehicles.remove(v); } catch (e) { /* module véhicules en cours de remplacement */ } }
    u.v = null;
    pool.push(u);
  }
  /** Fin de service : retirée tout de suite si personne ne la voit, sinon elle reste garée, gyrophare éteint, le temps de sortir du champ. */
  function dismiss(k) {
    const u = units[k];
    units.splice(k, 1); vehicles.splice(k, 1);
    if (!u.v) { pool.push(u); return; }
    if (!T.inView(u.x, u.z, u.y)) { removeUnit(u); return; }
    if (u.v.setBeacon) u.v.setBeacon(false);
    u.v.setTransform(u.x - u.dz * u.shift, u.z + u.dx * u.shift, u.yaw, 0, u.y);
    u.speed = 0; u.retireT = RETIRE_MAX;
    retiring.push(u);
  }

  // ---------------------------------------------------------------- cap d'une unité
  let cDx = 0, cDz = -1;
  /** Point du chemin de u à l'abscisse s (bornée au chemin ; au-delà du dernier point, vers le joueur) : écrit qx, qz. */
  function pathPoint(u, s) {
    const pS = u.pS, first = u.head - u.count + 1;
    let i = u.i < first ? first : u.i;
    while (i > first && pS[i & M] > s) i--;
    locateFrom(u, i, s);
  }
  function locateFrom(u, i0, s) { const keep = u.i; u.i = i0; locate(u, s); u.i = keep; }
  /** Direction de la corde du chemin entre s − d et s + d (s + d borné à end) : écrit cDx, cDz ; false si dégénérée. */
  function chordAt(u, s, d, end) {
    const sx = qx, sy = qy, sz = qz, sdx = qdx, sdz = qdz, si = qi; // (locate écrit ces sorties : on les rend telles quelles)
    pathPoint(u, s - d); const ax = qx, az = qz;
    pathPoint(u, Math.min(end, s + d)); const bx = qx, bz = qz;
    qx = sx; qy = sy; qz = sz; qdx = sdx; qdz = sdz; qi = si;
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 0.5) return false;
    cDx = (bx - ax) / l; cDz = (bz - az) / l;
    return true;
  }

  // ---------------------------------------------------------------- recalage dans la bande roulante (voitures garées)
  /** Une voiture à l'arrêt sans conducteur (garée, abandonnée) à moins de PARKED_R m, au même niveau ? */
  function parkedNear(x, y, z, R = PARKED_R) {
    const list = ctx.vehicles.list;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o.driver != null || o.remote) continue;
      const dx = o.pos.x - x, dz = o.pos.z - z;
      if (dx > R || dx < -R || dz > R || dz < -R || Math.abs(o.pos.y - y) > LEVEL) continue;
      if (Math.abs(o.speed || 0) < 0.5 && dx * dx + dz * dz < R * R) return true;
    }
    return false;
  }
  const lim = [0, 0], tmpB = { h: -1, s: 0, d: 0, lat: 0 };
  let pLo = 0, pHi = 0;
  /**
   * Recalage permis au point (x, z) d'une unité de cap (dx, dz) : écrit [pLo, pHi] (m, vers la droite du cap) pour que ce
   * point reste dans bandLimits de la rue la plus proche ; false s'il n'y a pas de contrainte (hors chaussée, rue en
   * travers, ou dans l'emprise d'un carrefour : à moins de PARK_END − 3 m d'un nœud, ou de junctionReach, pas de voiture garée).
   */
  function limAt(x, y, z, dx, dz, hw) {
    if (!G.nearest(x, z, 10, tmpB, true, dx, dz, y - baseHeightAt(x, z))) return false;
    const h = tmpB.h;
    if (tmpB.d > G.hWidth[h] / 2 + 1.5) return false;
    const e0 = Math.max(PARK_END - 3, junctionReach(G, hFrom[h], h)), e1 = Math.max(PARK_END - 3, junctionReach(G, hTo[h], h ^ 1));
    if (tmpB.s < e0 || tmpB.s > hLen[h] - e1) return false;
    const k = hUx[h] * dx + hUz[h] * dz; // (un recalage de 1 m à droite du cap déplace le point de k m à droite de h)
    if (k < 0.3 && k > -0.3) return false;
    bandLimits(G, h, hw, lim);
    const lat = tmpB.lat;
    if (k > 0) { pLo = (lim[0] - lat) / k; pHi = (lim[1] - lat) / k; } else { pLo = (lim[1] - lat) / k; pHi = (lim[0] - lat) / k; }
    return true;
  }
  /**
   * Recalage latéral u.shift (vers la droite du cap) : près d'une voiture garée, l'unité est ramenée dans la bande roulante
   * (bandLimits) — contrainte ferme sur toute sa caisse (centre, avant et arrière dans son axe), anticipée devant sur le
   * chemin (élargie de la moitié de ce que BAND_K permet encore de rattraper d'ici là), et à STILL_GAP de toute voiture à
   * l'arrêt sans conducteur (pourtour de la caisse) ; le plus petit recalage qui les tient toutes, 0 loin de toute voiture
   * garée (la trace telle quelle). Son cap suit le déplacement réel (trace + recalage).
   * Avant : le centre seul, sans anticipation — un camion de police à 14 m/s passait à 0,1 m d'une voiture garée.
   */
  const BAN_N = 256, banLo = new Float32Array(BAN_N), banHi = new Float32Array(BAN_N);
  let nBan = 0;
  // pourtour de la caisse (en demi-longueurs, demi-largeurs) : flancs tous les quarts de longueur, avant et arrière
  const RIM_A = [-1, -0.5, 0, 0.5, 1, -1, -0.5, 0, 0.5, 1, -1, 1], RIM_B = [-1, -1, -1, -1, -1, 1, 1, 1, 1, 1, 0, 0], RIM_N = RIM_A.length;
  function banned(sh, pad = 0) {
    for (let j = 0; j < nBan; j++) if (sh > banLo[j] - pad && sh < banHi[j] + pad) return true;
    return false;
  }
  /**
   * Intervalles de recalage interdits (banLo/banHi, nBan) pour la caisse de u centrée en (cx, cz), cap (vx, vz), recalée le
   * long de (nx, nz) : ceux qui mettraient un point de son pourtour dans une voiture à l'arrêt sans conducteur élargie de
   * gap (STILL_GAP), ou un coin de celle-ci dans la caisse élargie. Rétrécis de shrink de chaque côté (poses à venir) ;
   * ahead : seulement celles dont le centre est devant le sien (l'arrêt n'en protège pas d'autres).
   */
  function banBody(u, cx, cz, vx, vz, nx, nz, shrink, gap = STILL_GAP, ahead = false) {
    const list = ctx.vehicles.list, R = u.hl + 8;
    const push = (t0, t1) => { t0 += shrink; t1 -= shrink; if (t0 < t1 && nBan < BAN_N) { banLo[nBan] = t0; banHi[nBan] = t1; nBan++; } };
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o.driver != null || o.remote || o === u.v || Math.abs(o.speed || 0) >= 0.5) continue;
      const dx = o.pos.x - cx, dz = o.pos.z - cz;
      if (dx > R || dx < -R || dz > R || dz < -R || Math.abs(o.pos.y - u.y) > LEVEL) continue;
      if (ahead && dx * vx + dz * vz < 0) continue;
      const sp = o.spec, A = (sp && sp.length ? sp.length * 0.5 : 2.2) + gap, B = (sp && sp.width ? sp.width * 0.5 : 0.95) + gap;
      const ofx = -Math.sin(o.yaw || 0), ofz = -Math.cos(o.yaw || 0), nf = nx * ofx + nz * ofz, nr = nx * -ofz + nz * ofx;
      for (let k = 0; k < RIM_N; k++) {
        const a = RIM_A[k] * u.hl, b = RIM_B[k] * u.hw, px = cx + vx * a - vz * b - o.pos.x, pz = cz + vz * a + vx * b - o.pos.z;
        const pf = px * ofx + pz * ofz, pr = px * -ofz + pz * ofx;
        // |pf + t·nf| ≤ A et |pr + t·nr| ≤ B
        let t0 = -Infinity, t1 = Infinity;
        if (Math.abs(nf) > 1e-6) { const x0 = (-A - pf) / nf, x1 = (A - pf) / nf; t0 = Math.max(t0, Math.min(x0, x1)); t1 = Math.min(t1, Math.max(x0, x1)); } else if (Math.abs(pf) > A) continue;
        if (Math.abs(nr) > 1e-6) { const x0 = (-B - pr) / nr, x1 = (B - pr) / nr; t0 = Math.max(t0, Math.min(x0, x1)); t1 = Math.min(t1, Math.max(x0, x1)); } else if (Math.abs(pr) > B) continue;
        push(t0, t1);
      }
      // et l'inverse : les coins de la voiture garée contre la caisse élargie (un coin entre deux points du pourtour)
      const cA = u.hl + gap, cB = u.hw + gap, mf = nx * vx + nz * vz, mr = nx * -vz + nz * vx;
      for (let k = 0; k < 4; k++) {
        const a = (k & 1 ? 1 : -1) * (A - gap), b = (k & 2 ? 1 : -1) * (B - gap);
        const px = o.pos.x + ofx * a - ofz * b - cx, pz = o.pos.z + ofz * a + ofx * b - cz;
        const pf = px * vx + pz * vz, pr = px * -vz + pz * vx;
        // |pf − t·mf| ≤ cA et |pr − t·mr| ≤ cB
        let t0 = -Infinity, t1 = Infinity;
        if (Math.abs(mf) > 1e-6) { const x0 = (pf - cA) / mf, x1 = (pf + cA) / mf; t0 = Math.max(t0, Math.min(x0, x1)); t1 = Math.min(t1, Math.max(x0, x1)); } else if (Math.abs(pf) > cA) continue;
        if (Math.abs(mr) > 1e-6) { const x0 = (pr - cB) / mr, x1 = (pr + cB) / mr; t0 = Math.max(t0, Math.min(x0, x1)); t1 = Math.min(t1, Math.max(x0, x1)); } else if (Math.abs(pr) > cB) continue;
        push(t0, t1);
      }
    }
  }
  /** Intervalles interdits pour la caisse de u (cap vx, vz) à sa pose et sur 2,4 m devant (voir banBody), jeu gap. */
  function buildBans(u, vx, vz, end, gap) {
    nBan = 0;
    banBody(u, u.x, u.z, vx, vz, -u.dz, u.dx, 0, gap);
    // (et plus loin sur le chemin — 0,35 s au moins —, cap de la corde : dans un virage, la caisse pivote plus vite que le
    // recalage ne suit, l'arrière d'un camion balaie la voiture garée qu'il vient de dépasser — intervalles rétrécis du
    // quart de ce qu'il rattrape d'ici là)
    const sx0 = qx, sy0 = qy, sz0 = qz, sdx0 = qdx, sdz0 = qdz, si0 = qi, look = Math.max(2.4, u.speed * 0.35);
    for (let d = 0.6; d <= look + 1e-6 && u.s + d < end; d += 0.6) {
      pathPoint(u, u.s + d); const px = qx, pz = qz;
      if (!chordAt(u, u.s + d, u.hl * 0.6, end)) continue;
      const hx = cDx - cDz * u.kS, hz = cDz + cDx * u.kS, hn = Math.hypot(hx, hz); // (cap qu'elle aura : corde + recalage)
      banBody(u, px, pz, hx / hn, hz / hn, -cDz, cDx, 0.25 * Math.max(1, BAND_K * u.speed) * d / Math.max(u.speed, 0.5), gap);
    }
    qx = sx0; qy = sy0; qz = sz0; qdx = sdx0; qdz = sdz0; qi = si0;
  }
  function bandShift(u, dt, end) {
    let want = 0, fast = false;
    u.blockD = Infinity;
    if (parkedNear(u.x, u.y, u.z, PARKED_R + u.speed)) {
      let lo = -Infinity, hi = Infinity;
      // (coins et milieux des flancs de la caisse, dans son axe — inclinée sur la trace, ses coins débordent de son centre)
      const vx = u.v ? -Math.sin(u.yaw) : u.dx, vz = u.v ? -Math.cos(u.yaw) : u.dz;
      for (let a = -u.hl; a <= u.hl + 1e-6; a += u.hl) for (let b = -u.hw; b <= u.hw + 1e-6; b += 2 * u.hw) {
        if (!limAt(u.x + vx * a - vz * b, u.y, u.z + vz * a + vx * b, u.dx, u.dz, 0)) continue;
        if (pLo > lo) lo = pLo; if (pHi < hi) hi = pHi;
      }
      // (bande plus étroite que la caisse — camion de 2,5 m rue Lepic, coins pris dans deux rues au carrefour — : son milieu
      // pour référence, mais ce sont alors les voitures garées elles-mêmes qui bornent le recalage, cLo..cHi)
      const tight = lo > hi;
      if (tight) lo = hi = (lo + hi) / 2;
      // voitures à l'arrêt elles-mêmes (dans l'emprise d'un carrefour, où la bande n'est pas imposée, ou de travers) : pour
      // chaque point du pourtour de la caisse, l'intervalle de recalage qui le mettrait dans une voiture garée (élargie de
      // STILL_GAP) est interdit ; on retient la valeur permise la plus proche de ce que demande la bande
      buildBans(u, vx, vz, end, STILL_GAP);
      fast = u.shift < lo - 0.05 || u.shift > hi + 0.05 || banned(u.shift);
      // devant, le long du chemin : on anticipe (cap du chemin à ce point)
      const sx = qx, sy = qy, sz = qz, sdx = qdx, sdz = qdz, si = qi;
      let aLo = lo, aHi = hi;
      const look = Math.min(end - u.s, u.hl + 2 + u.speed * 1.2);
      for (let d = u.hl + 2; d <= look; d += 2) {
        pathPoint(u, u.s + d);
        if (!limAt(qx, u.y, qz, u.dx, u.dz, u.hw)) continue;
        const r = 0.5 * BAND_K * (d - u.hl); // (moitié de ce qui est rattrapable : il s'y prend tôt, sans à-coup)
        if (pLo - r > aLo) aLo = pLo - r; if (pHi + r < aHi) aHi = pHi + r;
      }
      qx = sx; qy = sy; qz = sz; qdx = sdx; qdz = sdz; qi = si;
      if (aLo <= aHi) { lo = aLo; hi = aHi; }
      if (lo > -Infinity || hi < Infinity) want = lo > 0 ? lo : hi < 0 ? hi : 0;
      if (nBan && banned(want)) {
        // valeur permise la plus proche, dans la bande (bornes des intervalles interdits) ; à défaut (passage plus étroit
        // que la caisse + 2 STILL_GAP : camion entre deux files garées), la même avec un jeu réduit pas à pas — le plus grand
        // jeu possible des deux côtés, pas le plus près de la trace ; sans issue, elle ne bouge plus latéralement
        const cLo = tight ? lo - TIGHT_SPAN : lo, cHi = tight ? hi + TIGHT_SPAN : hi;
        let best = u.shift < cLo ? cLo : u.shift > cHi ? cHi : u.shift, bd = Infinity;
        for (let pass = 0; pass < GAP_STEPS.length + 1 && bd === Infinity; pass++) {
          if (pass) buildBans(u, vx, vz, end, GAP_STEPS[pass - 1]);
          for (let j = 0; j < 2 * nBan; j++) {
            const c = j & 1 ? banHi[j >> 1] + 0.01 : banLo[j >> 1] - 0.01;
            if (c < cLo - 1e-6 || c > cHi + 1e-6 || banned(c)) continue;
            const d = Math.abs(c - want);
            if (d < bd) { bd = d; best = c; }
          }
        }
        want = best;
      } else if (nBan && Math.abs(want) < Math.abs(u.shift) - 1e-3 && !banned(u.shift) && banned(want, SHIFT_HYST)) want = u.shift;
      // (retour vers la trace seulement s'il est libre à SHIFT_HYST près : sinon le recalage battait d'une image à l'autre —
      // libre, il y retourne, le cap tourne, l'intervalle interdit grandit, il en ressort)
      // voiture à l'arrêt qui barre le chemin (abandonnée en travers, rue garée des deux côtés) : aucun recalage dans la
      // bande ne l'évite (à BLOCK_GAP près : là où STILL_GAP ne tient pas — camion dans un virage serré entre deux files —
      // elle passe encore, au plus près) à la pose qu'elle aura à d m — distance d'arrêt u.blockD (drive s'arrête avant, au lieu de la
      // pousser : avant, une patrouille poussait une citadine abandonnée sur 25 à 34 m rue Lepic)
      const L = Math.min(end - u.s, 3 + u.speed * u.speed / (2 * BLOCK_DECEL)), bLo = Math.max(lo, -8), bHi = Math.min(hi, 8);
      for (let d = 0.5; d <= L; d += 0.5) {
        pathPoint(u, u.s + d); const px = qx, pz = qz;
        const ok = chordAt(u, u.s + d, u.hl * 0.6, end), hx = ok ? cDx : qdx, hz = ok ? cDz : qdz;
        nBan = 0;
        banBody(u, px, pz, hx, hz, -hz, hx, 0, BLOCK_GAP, true);
        if (!nBan) continue;
        let free = !banned(bLo) || !banned(bHi);
        for (let j = 0; !free && j < 2 * nBan; j++) {
          const c = j & 1 ? banHi[j >> 1] + 0.01 : banLo[j >> 1] - 0.01;
          if (c >= bLo && c <= bHi && !banned(c)) free = true;
        }
        if (!free) { u.blockD = d; break; }
      }
      qx = sx; qy = sy; qz = sz; qdx = sdx; qdz = sdz; qi = si;
      nBan = 0;
    }
    // (vitesse latérale liée à l'avance — pente BAND_K, ou BAND_FAST si la caisse est déjà hors de la bande ou sur une
    // voiture garée — avec un plancher de 1 m/s : au pas ou à l'arrêt, elle se dégage encore)
    const m = Math.max(1, (fast ? BAND_FAST : BAND_K) * u.speed) * dt;
    u.shift += want - u.shift > m ? m : want - u.shift < -m ? -m : want - u.shift;
  }

  // ---------------------------------------------------------------- conduite d'une unité
  function drive(u, dt) {
    let end = pathEnd(u);
    const ex = lx - u.x, ey = ly - u.y, ez = lz - u.z, d = Math.sqrt(ex * ex + ey * ey + ez * ez);
    const level = ey < LEVEL && ey > -LEVEL, ext = u.ext;
    if (level && d <= ENGAGE + ext) {
      // joueur en vue, tout près, mais le chemin fait encore un détour (il a fait demi-tour, bouclé…) : dès qu'il
      // s'éloigne ou s'arrête, elle coupe vers la trace toute proche ; elle n'est « engagée » qu'une fois sur ses talons
      let detour = end - u.s > d + CUT_SKIP + ext;
      if (detour && (vP < STOP_SPEED || pvx * ex + pvz * ez > 0) && shortcut(u)) { end = pathEnd(u); detour = end - u.s > d + CUT_SKIP + ext; }
      if (!u.engaged && !detour) { u.engaged = true; engaged = true; }
    }
    // engagée, elle passe à la loi de poursuite au premier contact — ou tout de suite si le joueur a déjà pris la fuite
    // (une fuite lancée avant son arrivée ne lui offre pas le pare-chocs)
    if (u.engaged && !u.chase && ((level && d < CONTACT + ext) || fled)) u.chase = true;
    // loi de vitesse : approche, puis poursuite plafonnée (v + 3 : elle regagne du terrain tant que le joueur roule sous vCap)
    let vt;
    if (!u.chase) { vt = vP + APPROACH_PLUS; if (vt < APPROACH_MIN) vt = APPROACH_MIN; if (vt > APPROACH_MAX) vt = APPROACH_MAX; }
    else { vt = CHASE_K * vP + CHASE_PLUS; if (vt < CHASE_MIN) vt = CHASE_MIN; if (vt > vCap) vt = vCap; }
    // virage serré de la trace (cap changé de plus de 35° sur 15 m) : × 0,45 pendant 2 s (plancher 10 m/s), une fois par virage,
    // pour une unité en poursuite seulement (un virage qui n'en finit pas — giratoire, ronds dans l'eau — compte de nouveau tous les 30 m)
    if (dirAhead(u, u.s + TURN_SPAN) && u.dx * aDx + u.dz * aDz < TURN_COS) {
      if (!u.inTurn || u.s >= u.turnS) { u.slowT = TURN_TIME; u.turnS = u.s + 2 * TURN_SPAN; }
      u.inTurn = true;
    } else u.inTurn = false;
    if (u.slowT > 0) { u.slowT -= dt; if (u.chase) vt = Math.max(vt * TURN_K, Math.min(vt, TURN_FLOOR)); }
    // virage de la trace le long de voitures garées : accélération latérale bornée (TURN_ALAT), anticipée sur 16 m — avant,
    // un camion prenait un pan coupé de 4,5 m de rayon à 13,5 m/s, son arrière balayait la voiture garée qu'il venait de
    // dépasser plus vite que le recalage ne suivait (0,11 m d'un Cybertruck rue Lepic)
    if (parkedNear(u.x, u.y, u.z, PARKED_R + u.speed)) {
      let px = u.dx, pz = u.dz;
      for (let d = 4; d <= 16 && u.s + d < end; d += 4) {
        if (!chordAt(u, u.s + d, u.hl * 0.6, end)) continue;
        const c = px * cDx + pz * cDz, a = Math.acos(c > 1 ? 1 : c < -1 ? -1 : c);
        px = cDx; pz = cDz;
        if (a < 0.02) continue;
        const lim = Math.sqrt(TURN_ALAT * 4 / a + 2 * BLOCK_DECEL * (d - 4));
        if (lim < vt) vt = lim;
      }
    }
    if (stallT > 0 && u.engaged) vt *= STALL_K;
    vt *= u.spdK; // gros camion : 70 % de l'allure des autres, en toutes circonstances
    if (vt > u.speed) { u.speed += ACCEL * u.spdK * dt; if (u.speed > vt) u.speed = vt; }
    else { u.speed -= DECEL * dt; if (u.speed < vt) u.speed = vt; }
    // distance de sécurité : elle se cale à ~8 m derrière le joueur (jamais à moins de 7 m), et derrière l'unité qui la précède
    if (level) {
      const away = d > 0.5 ? (pvx * ex + pvz * ez) / d : 0;
      const hold = HOLD_DIST + ext, lim = (away > 0 ? away : 0) + Math.sqrt(8 * (d > hold ? d - hold : 0));
      if (lim < u.speed) u.speed = lim;
    }
    for (let i = 0; i < units.length; i++) {
      const o = units[i];
      if (o === u || o.rem >= u.rem) continue; // seulement celle qui est devant sur le chemin
      // (plus près que l'écart voulu — deux raccourcis vers la même rue : elle se laisse distancer jusqu'à le retrouver)
      const gap = UNIT_GAP + ext + o.ext, g = Math.hypot(o.x - u.x, o.y - u.y, o.z - u.z), lim = g > gap ? o.speed + Math.sqrt(8 * (g - gap)) : o.speed * g / gap;
      if (lim < u.speed) { u.speed = lim; if (o.chase && u.engaged) u.chase = true; } // (tenue derrière une unité en poursuite, elle n'ira pas au contact : elle l'est aussi)
    }
    // voiture à l'arrêt qui lui barre le chemin (bandShift) : elle s'arrête à 0,5 m de la pose où elle la toucherait
    if (u.blockD < Infinity) { const lim = Math.sqrt(2 * BLOCK_DECEL * Math.max(0, u.blockD - 0.5)); if (lim < u.speed) u.speed = lim; }
    // avance le long du chemin
    let ns = u.s + u.speed * dt;
    if (ns > end) ns = end;
    locate(u, ns);
    let nd = d;
    if (level) {
      const fx = lx - qx, fy = ly - qy, fz = lz - qz;
      nd = Math.sqrt(fx * fx + fy * fy + fz * fz);
    }
    let moved = false;
    if (level && nd < MIN_DIST + ext && nd < d) { u.speed = 0; nd = d; } // ce pas la rapprocherait trop : elle reste où elle est
    else {
      u.i = qi; u.s = ns; u.x = qx; u.z = qz; u.dx = qdx; u.dz = qdz;
      const qy0 = qy;
      // cap : corde du chemin de part et d'autre (essieux sur la ligne), pas le segment courant : un long véhicule ne pivote
      // plus sur son centre à chaque sommet de la trace ou d'un pan coupé (l'avant balayait la file des voitures garées)
      u.chord = chordAt(u, ns, u.hl * 0.6, end);
      if (u.chord) { u.dx = cDx; u.dz = cDz; }
      // hauteur : celle de la trace, recalée sur la surface du module ville si elle est toute proche
      let y = ctx.heightAt(qx, qz, qy0 + 0.4);
      if (!(y - qy0 < 0.6 && qy0 - y < 0.6)) y = qy0;
      u.y += (y - u.y) * Math.min(1, dt * 12);
      moved = u.speed > 0.3;
    }
    u.d = nd; u.rem = end - u.s;
    const v = u.v, sh0 = u.shift;
    bandShift(u, dt, end);
    if (moved) {
      // cap : celui du déplacement réel (trace + recalage) — recalée dans la bande alors que la trace la coupe en biais, elle
      // roule droit dans la rue au lieu de crabe en travers (ses coins balayaient la file des voitures garées)
      let k = (u.shift - sh0) / Math.max(1e-3, u.speed * dt);
      if (k > 0.2) k = 0.2; else if (k < -0.2) k = -0.2; // (au pas, le recalage n'est pas un braquage)
      // (lissé sur le chemin parcouru, ~1 m : le recalage ne fait pas osciller la caisse, et au pas elle ne pivote plus
      // à chaque petit glissement latéral)
      u.kS += (k - u.kS) * Math.min(1, u.speed * dt);
      const hx = u.dx - u.dz * u.kS, hz = u.dz + u.dx * u.kS;
      // (sans retard quand le cap vient de la corde, déjà lisse : avant, ~0,4 rad de retard dans un virage à 10 m/s, l'avant
      // balayait la voiture garée à 9 m du nœud ; sinon lissé, pas de pivot sur place)
      let da = Math.atan2(-hx, -hz) - u.yaw;
      da -= Math.round(da / (Math.PI * 2)) * Math.PI * 2;
      u.yaw += u.chord ? da : da * Math.min(1, dt * (2.5 + u.speed * 0.45));
    }
    v.setTransform(u.x - u.dz * u.shift, u.z + u.dx * u.shift, u.yaw, u.speed, u.y);
    v.pos.y = u.y;
    // contrôle : tout près d'un joueur quasi arrêté depuis 2 s (une émission par arrêt)
    if (level && nd < STOP_DIST + ext && vP < STOP_SPEED) {
      u.stopT += dt;
      if (u.stopT >= STOP_TIME && !u.stopSent) { u.stopSent = true; return true; }
    } else { u.stopT = 0; u.stopSent = false; }
    return false;
  }

  function update(dt) {
    now += dt;
    if (!readPlayer(dt)) return;
    const jumped = trace();
    if (stallT > 0) stallT -= dt;
    for (let i = retiring.length - 1; i >= 0; i--) {
      const u = retiring[i];
      u.retireT -= dt;
      if (u.retireT <= 0 || !T.inView(u.x, u.z, u.y)) { retiring.splice(i, 1); removeUnit(u); }
    }
    if (!active) return;
    if (vP > vCap + FLEE_PLUS) fled = true; // le joueur a pris la fuite (verrou levé au prochain start())
    ground();
    if (jumped) {
      // joueur téléporté : les unités sont restées là-bas, on repart d'une apparition neuve
      while (units.length) { const u = units.pop(); vehicles.pop(); removeUnit(u); }
      spawnT = 1;
    }
    if ((checkT -= dt) <= 0) {
      // (une fois par seconde) véhicule retiré par un autre module : l'unité est perdue, une relève viendra
      checkT = 1;
      const list = ctx.vehicles.list;
      for (let i = units.length - 1; i >= 0; i--) if (list && list.indexOf(units[i].v) < 0) { const u = units[i]; units.splice(i, 1); vehicles.splice(i, 1); removeUnit(u); spawnT = Math.max(spawnT, 2); }
    }
    if (units.length < want && (spawnT -= dt) <= 0) spawnT = spawnUnit() ? RESPAWN : 0.5;
    let stopped = null, dmin = Infinity;
    for (let i = units.length - 1; i >= 0; i--) {
      const u = units[i];
      if (drive(u, dt)) stopped = u.v;
      if (u.d > LOST_DIST) { u.lostT += dt; if (u.lostT > LOST_TIME) { units.splice(i, 1); vehicles.splice(i, 1); removeUnit(u); spawnT = Math.max(spawnT, 4); continue; } }
      else u.lostT = 0;
      if (u.d < dmin) dmin = u.d;
    }
    dist = dmin;
    // émis hors de la boucle : l'auditeur (gameplay) peut appeler stop() tout de suite
    if (stopped) ctx.bus.emit('police:stop', { vehicle: stopped });
  }

  const api = {
    /** Lance la poursuite (flotte de unitTypesFor(level)). Appelé pendant une poursuite : simple setLevel. */
    start(level) {
      if (active) { api.setLevel(level); return true; }
      active = true; engaged = false; fled = false; stallT = 0; wantTypes = unitTypesFor(level); want = wantTypes.length;
      spawnT = spawnUnit() ? RESPAWN : 0.2; // la première unité part tout de suite (sinon nouvel essai dans 0,2 s)
      return true;
    },
    setLevel(level) {
      if (!active) return;
      wantTypes = unitTypesFor(level); want = wantTypes.length;
      for (;;) { // les types en surnombre rentrent au poste, la plus lointaine d'abord
        const k = surplusIndex(wantTypes, units.map((o) => o.type), units.map((o) => o.d));
        if (k < 0) break;
        dismiss(k);
      }
    },
    /** L'unité décroche (figure du joueur) : vitesse × 0,4 pendant `sec` secondes. */
    stall(sec) { if (active && sec > 0 && sec > stallT) stallT = Math.min(+sec, 10); },
    stop() {
      active = false; engaged = false; fled = false; want = 0; stallT = 0; dist = Infinity;
      while (units.length) dismiss(units.length - 1);
    },
    get active() { return active; },
    get engaged() { return engaged; },
    get dist() { return dist; },
    get units() { return vehicles; },
    /** Types voulus pour la poursuite en cours (sondes). */
    get fleet() { return wantTypes.slice(); },
  };

  return {
    api, update,
    dispose() {
      active = false; engaged = false; dist = Infinity;
      while (units.length) { const u = units.pop(); vehicles.pop(); removeUnit(u); }
      while (retiring.length) removeUnit(retiring.pop());
    },
    _debug: { units, retiring, last, trace: { x: tX, y: tY, z: tZ, s: tS, get head() { return tHead; }, get count() { return tCount; } } },
  };
}
