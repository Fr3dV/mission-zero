// Trafic — véhicules de secours (pompiers, ambulances, police) : interventions d'ambiance et courses vers les événements
// de la ville (dispatch).
//
// AMBIANCE — Toutes les 2 à 4 minutes de jeu (× 1,5 en qualité basse ; jamais pendant une poursuite : le compte s'arrête
// tant que ctx.traffic.police est active, et reprend 20 s après), un véhicule tiré dans fleet.js (SECOURS_TYPES : grande
// échelle et feux de forêt plus rares) apparaît à 150–250 m, hors champ, sur une rue qui mène au joueur : on remonte le
// graphe depuis la demi-arête roulable où il se trouve (dans un sens ou dans l'autre de sa rue, au hasard, en respectant
// les sens de circulation), puis on prolonge l'itinéraire devant lui au fil de la course (plutôt tout droit). Le véhicule
// roule près de l'axe de la chaussée (comme une intervention), passe à côté du joueur et disparaît dès qu'il est loin
// (> 110 m) et hors champ — ou au bout de 75 s hors champ, 120 s au plus. Une seule intervention d'ambiance à la fois.
//
// COURSES (dispatch) — dispatch(typeId, { x, y?, z, eventId }) envoie un véhicule vers une scène (MAX_DISPATCH = 3 courses
// en même temps, EN PLUS de l'ambiance). Place (findSpots) : la moins chère (fleet.spotCost) parmi les
// tronçons à WALK_MAX m de marche de la scène, coins de rue compris (l'équipage tourne le coin) : le long de la bande
// roulante (bandLimits : à SWERVE_MARGIN de son bord, au-delà ce sont les voitures garées), côté scène, ou contre la
// bordure là où personne n'est garé s'il gênerait ; hors de l'emprise des carrefours, derrière une autre course déjà garée là
// (fleet.parkAlong). S'il bouche quand même la rue, elle est barrée aux voitures IA (cars.reserve) jusqu'à son départ ;
// itinéraire trouvé en remontant le graphe depuis cette place (Dijkstra
// à rebours sur les demi-arêtes roulables, sens de circulation respectés) jusqu'à un nœud à 150–350 m par la route, hors
// champ et à 70 m au moins du joueur (fleet.pickStart). Même conduite que l'ambiance (sirène, bande roulante,
// contournement, voitures qui se rangent, jamais de poussée), freinage jusqu'à la place. Arrivé : gyrophare allumé,
// moteur coupé, il devient un véhicule NORMAL libre (driver null, remote false, dynamique, posé à la hauteur de la rue :
// pas de saut sur les pentes) que le joueur peut prendre avec F ; bus 'secours:scene' { run, eventId }. Deux équipiers
// (createCharacter : pompiers bleu nuit et casque, ambulanciers, policiers en casquette) descendent côté chaussée, font le
// tour du véhicule et travaillent : pompiers — l'un tient la lance (ctx.cityEvents.spray depuis ses mains vers event.fx,
// ctx.cityEvents.douse à DOUSE_PER_SEC : un feu plein s'éteint en ~25 s), l'autre tient le tuyau ; feu en hauteur et grande
// échelle : un pompier arrose depuis la nacelle (vehicles/firelift.js), la lance au sol si elle n'a pas la place ; ambulanciers — penchés
// sur la personne ; police — quatre plots orange en biseau derrière le véhicule et un policier qui fait circuler.
// Fin (city:event 'done' ou 'end' de l'événement, ou sceneLimit : 3 min, 45 s sans événement) : l'équipage remonte, le
// véhicule redevient cinématique (driver 'police', remote) et repart sur le graphe sans sirène, puis disparaît loin et
// hors champ (mêmes règles que l'ambiance). Événement fini pendant la route : il passe son chemin sans s'arrêter.
// Le joueur prend le véhicule garé (driver !== null) : l'équipage réagit (bulle, speech.js), reste sur place puis
// s'éclipse hors champ ; le véhicule est au joueur (cars.loose : retiré loin, une fois abandonné, comme une voiture
// empruntée) ; la course passe en 'leaving' sans véhicule.
//
// Tous ces véhicules, tant qu'ils roulent, sont comme une unité de police (driver 'police') : cinématiques, ni volables
// ni dynamiques, transparents pour les piétons et pour les voitures IA (aucun choc). Les voitures qui les précèdent (30 m,
// même sens) se serrent à droite et lèvent le pied (cars.giveWay) ; ils se déportent (2,8 m au plus) pour contourner
// celles qui se rangent, le joueur ou un piéton sur la chaussée — sans jamais sortir de la bande roulante (bandLimits :
// à 0,25 m des voitures garées, toute la longueur de leur caisse, pans coupés compris ; cap pris sur la corde de
// l'itinéraire, pas de pivot sur leur centre) — et s'il reste quelqu'un dans leur couloir (voiture, joueur, piéton, tram,
// autre véhicule de secours), ils ralentissent derrière. Un véhicule à l'arrêt sans conducteur sur leur itinéraire
// (voiture abandonnée, voiture du joueur laissée sur la chaussée, camion d'une autre course garé) est contourné dans la
// bande ou ils s'arrêtent derrière, jamais poussé ; un piéton planté sur la chaussée est frôlé au pas après PED_SQUEEZE s
// d'attente. v.siren = 'pompiers' | 'police' | 'police_lourd' (tonalité, voir audio).
//
// API : ctx.traffic.secours = { trigger(typeId?), stop(), active, vehicle, type, next, runs, dispatch(typeId, o), dispatched }
//   trigger(typeId?) : intervention d'ambiance tout de suite (type tiré au sort sinon) ; false si aucun départ possible
//   next             : secondes de jeu avant la prochaine intervention d'ambiance (Infinity si désactivées : ?secours=0)
//   active, type     : intervention d'ambiance en cours ; runs : nombre d'interventions d'ambiance lancées
//   vehicle          : véhicule à sirène le plus proche du joueur (ambiance ou course en route) — lu par l'audio ; null sinon
//   dispatch(typeId, { x, y?, z, eventId? }) -> run | null (aucune place, aucune route, ou 3 courses déjà en cours)
//     run = { id, eventId, typeId, vehicle, state: 'route'|'scene'|'leaving' } (objet vivant ; vehicle null une fois
//     le véhicule pris par le joueur ou retiré). L'appelant (événements) réclame l'événement lui-même (cityEvents.claim).
//   dispatched       : courses en cours (tableau vivant des run ; une course quitte la liste quand son véhicule a disparu)
// Bus : émet 'secours:scene' { run, eventId } ; écoute 'city:event' { ev: 'done'|'end', event } et 'net:welcome'.
// ctx.cityEvents (lot événements) est facultatif : sans lui, pas de jet d'eau ni d'extinction, la course reste sur place
// sceneLimit(true) s (ou 45 s sans eventId).
// Sondes : ?secours=now (première intervention ~3 s après l'entrée en ville), ?secours=<typeId> (idem, type imposé),
//   ?secours=0 (aucune), ?dispatch=<typeId> (une course ~3 s après l'entrée, vers un point à 60 m devant le joueur),
//   window.__mz.secours(typeId?), window.__mz.dispatch(typeId, x?, z?, eventId?) (sans x, z : 60 m devant le joueur),
//   window.__mz.police(level) (flotte de police sans képis).
import { baseHeightAt } from '@shared/terrain.js';
import { ALL_VEHICLE_BY_ID } from '@shared/catalog.js';
import { createCharacter } from '../player/index.js';
import { makeLook } from '../player/look.js';
import { KIND_PEDESTRIAN, F_NOAI, F_UTURN, F_SERVICE } from './graph.js';
import { pickSecoursType, secoursDelay, secoursSpeed, sirenKind, fallbackColor, serviceOf, parkAlong, pickStart, sceneLimit, canPass, spotCost, DOUSE_PER_SEC, MAX_DISPATCH } from './fleet.js';
import { bandLimits, trafficBandRight, junctionReach as jReach, PARK_END, PARK_CURB_GAP } from './cars.js';
import { createSpeech } from './speech.js';
import { createCatRescue } from '../vehicles/rescue.js';
import { createFireLift } from '../vehicles/firelift.js';
import { dressFirefighter } from '../vehicles/firefighter.js';

const AIR_MIN = 150, AIR_MAX = 250;   // distance d'apparition à vol d'oiseau (m)
const BACK_MAX = 340;                 // longueur de remontée au plus (m par la route)
const AHEAD = 160;                    // itinéraire tracé d'avance devant le point de passage (m), prolongé ensuite
const CAP = 512;                      // points d'itinéraire au plus
const FAR_DONE = 110;                 // fin de course : plus loin que ça du joueur, et hors champ
const LEAVE_GONE = 320;               // course repartie : au-delà, elle disparaît même en vue (un point au bout de la rue)
const T_SOFT = 75, T_HARD = 120;      // fin de course de toute façon : hors champ après 75 s, sans condition après 120 s
const AFTER_CHASE = 20;               // s de calme après une poursuite avant de recompter
const ACC = 3, DEC = 8;               // m/s²
const TURN_COS = Math.cos(35 * Math.PI / 180), TURN_V = 7; // virage serré devant : 7 m/s
const LOOK = 32;                      // couloir surveillé devant le capot (m)
const GIVE_RANGE = 30, GIVE_SEC = 2.5, GIVE_DT = 0.25; // voitures sommées de se ranger
const LEVEL = 3;
const STUCK_HONK = 2, STUCK_GHOST = 6; // à l'arrêt derrière quelqu'un : klaxon après 2 s (puis toutes les 4 s) ; ignore les voitures IA après 6 s
const SHIFT_MAX = 2.8, SHIFT_V = 1.4; // déport latéral pour contourner (m, m/s) : voiture qui se range, joueur, piéton
const CHORD = 0.7;                    // essieux à ±0,7 demi-longueur du centre (cap : corde de l'itinéraire entre les deux)
const SHIFT_BACK = 3;                 // retour (m/s) dans la bande roulante quand le déport en sort (rue plus étroite devant)
const PED_SQUEEZE = 3.5;              // s d'arrêt derrière un piéton avant de réduire la marge (voir corridor)
const STILL_MARGIN = 0.3;             // jeu gardé avec un véhicule à l'arrêt sans conducteur sur son chemin (m)
const STILL_END = 20;                 // arrêté depuis 20 s derrière lui (rue barrée) et hors champ : fin de course
const PLAYER_ROOM = 4.5;              // m gardés en plus devant le joueur à pied (sa caméra, 4,6 m derrière lui, reste hors de la cabine)
const NO_GHOST_R = 40;                // m avant sa place : il ne traverse plus les voitures IA arrêtées (file derrière un accident)…
const QUEUE_PARK = 8;                 // … et, bloqué depuis 8 s (une voiture attend 7 s au plus à un carrefour), il se gare là, derrière la file
const BLOCK_PARK = 12, BLOCK_PARK_R = 120; // bloqué 12 s sous les yeux du joueur à moins de 120 m de la scène : il se gare là
const JAM_SEC = 180;                  // s : plus loin que ça, il renonce, et les courses suivantes évitent cette rue pendant 3 min
// Le déport (et la ligne de l'itinéraire, qui coupe les angles) reste dans la bande roulante de la rue, à 0,25 m de son bord
// (cars.bandLimits) : au-delà, ce sont les voitures garées. Bornes prises sur le tronçon courant et ceux des 2 s qui suivent ;
// rue trop étroite pour contourner (rue Lepic : voiture qui se range devant lui), il la suit au pas au lieu de doubler.
const DRIVER = { police: { color: '#1b2a4a', skin: '#e0ac7e' }, pompiers: { color: '#2c3752', skin: '#c68d5e' } };

// courses (dispatch)
const ROAD_MIN = 150, ROAD_MAX = 350; // départ : distance par la route jusqu'à la place (m)
const SCENE_R = 60;                   // scène à moins de 60 m d'une rue roulable, sinon pas de course
const APPROACH = 14;                  // m : dernier bout d'itinéraire, de sa file au bord de la bande roulante
const PARK_STRAIGHT = 4;              // m : … dont les derniers dans l'axe de la rue, sur sa place
const ARRIVE_DEC = 2.2;               // m/s² : freinage jusqu'à la place
const ROUTE_MAX = 150;                // s de route au plus ; au-delà (ou bloqué STILL_END s), hors champ : posé sur sa place
const PARK_GAP = 3;                   // m entre deux véhicules de secours garés sur la même rue
const WALK_MAX = 42;                  // m de marche au plus de sa place à la scène (rues voisines comprises, voir spots)
const EDGES_MAX = 24, TRY_MAX = 8;    // tronçons examinés autour de la scène, itinéraires essayés, au plus
const CURB_CLEAR = 10;                // m sans voiture garée devant et derrière lui pour se ranger contre la bordure
const CLUTTER = 14;                   // m de marche de plus acceptés pour éviter une place encombrée par un véhicule vide
const CURB_START = 18;                // m après le carrefour au moins : le temps de se ranger
const ROUTE_OK = 100;                 // m par la route : départ plus proche, on préfère une autre place
const NODES_MAX = 6000;               // nœuds visités au plus par une recherche d'itinéraire (garde-fou)
const OPEN_R = 35;                    // m : reparti, il rouvre la rue derrière lui
const LEAVE_K = 0.75;                 // allure au départ, sans sirène (fraction de secoursSpeed)
const CREW_V = 1.7, CREW_RUN = 3.6;   // m/s : équipage à pied, au pas de course quand la scène est loin
const JOG = 9;                        // m : il court au-delà
const CREW_NEAR = 90;                 // m : pose des équipiers recalculée de près seulement
const BOARD_MAX = 30;                 // s pour remonter à bord ; au-delà ils sont « déjà montés »
const TICK = 0.25;                    // s entre deux gestes (lance, extinction)
const STRAY_MIN = 12, STRAY_MAX = 120; // équipage à pied laissé sans véhicule : s'éclipse hors champ après 12 s, au plus tard 120 s
const CONES = 4;                      // plots par course de police
const CREW_REACH = 70;                // m : l'équipage va jusqu'à la scène à pied (véhicule garé plus loin, rue bloquée)
const LADDER_WAIT = 1.5, LADDER_SEC = 15, HAND_SEC = 15; // s : avant de sortir l'échelle ; sauvetage du chat (grande échelle, échelle à coulisse)
// Tenues : seule la couleur du haut se passe à createCharacter ; le reste (bas, couleur de la casquette) vient de la graine
// (opts.name). On cherche, une fois, des graines dont la tenue tirée convient (makeLook est déterministe).
const DARK = ['#1c1e22', '#2c2f36', '#27364f', '#3c4048', '#14161a', '#1b2333'];
const OUTFITS = {
  pompiers: { color: '#2c3752', outfit: { top: 'blouson', bottom: 'pantalon', shoes: 'bottines', hair: 'rase', hat: 'none', bag: 'none', scarf: false, glasses: 0, headphones: false }, helmet: true },
  vsav: { color: '#1d2330', outfit: { top: 'blouson', bottom: 'pantalon', shoes: 'baskets', hat: 'none', bag: 'none', scarf: false, glasses: 0, headphones: false } },
  police: { color: '#1b2a4a', outfit: { top: 'blouson', bottom: 'pantalon', shoes: 'bottines', hat: 'casquette', bag: 'none', scarf: false, glasses: 0, headphones: false }, cap: true },
};
// Le joueur part avec le véhicule (espaces insécables devant ! et ?).
const QUIPS = {
  pompiers: ['Hé ! Ramène-le !', 'Mon camion !', 'C\'est pas un taxi !', 'On rentre à pied, alors ?', 'Il reste mon café dedans !'],
  vsav: ['Hé ! Ramène-la !', 'Notre ambulance !', 'C\'est pas un taxi !', 'On rentre à pied, alors ?'],
  police: ['Hé ! Ramène-la !', 'C\'est une voiture de police !', 'On rentre à pied, alors ?', 'Mais… c\'est pas vrai !'],
};

export function createSecours(T, cars, police) {
  const { ctx, G } = T;
  const { hFrom, hTo, hUx, hUz, hLen, hDrive, hKind, hFlag, hOff0, outStart, outList } = G;
  const param = ctx.params && ctx.params.get ? ctx.params.get('secours') : null;
  const disabled = param === '0' || param === 'off';
  const forced = param && param !== '0' && param !== 'off' && param !== 'now' && param !== '1' ? param : null;
  let next = disabled ? Infinity : param ? 3 : secoursDelay(Math.random(), ctx.quality);
  let playing = !!(ctx.params && ctx.params.get && ctx.params.get('autostart')), calm = 0, runs = 0, serial = 0;
  ctx.bus.on('net:welcome', () => { playing = true; });

  const okEdge = (h) => hDrive[h] && hKind[h] !== KIND_PEDESTRIAN && !(hFlag[h] & (F_NOAI | F_UTURN | F_SERVICE));
  /** Roulable pour une course : comme okEdge, voies de desserte comprises (cour d'une caserne, parking d'un centre commercial). */
  const okRoute = (h) => hDrive[h] && hKind[h] !== KIND_PEDESTRIAN && !(hFlag[h] & (F_NOAI | F_UTURN));
  /** Décalage latéral : près de l'axe sur une rue à double sens, file de gauche sur un sens unique. */
  const offOf = (h) => (hDrive[h ^ 1] ? hOff0[h] * 0.25 : hOff0[h]);
  /** Tirage pondéré parmi les suites possibles, plutôt dans l'axe de (ux, uz). */
  const cand = [], wts = [];
  function pickWeighted() {
    let tot = 0;
    for (let k = 0; k < wts.length; k++) tot += wts[k];
    let r = Math.random() * tot;
    for (let k = 0; k < cand.length; k++) { r -= wts[k]; if (r <= 0) return cand[k]; }
    return cand.length ? cand[cand.length - 1] : -1;
  }
  /** Demi-arête qui précède h (arrive au nœud hFrom[h]), sans demi-tour, de préférence en s'éloignant de (ax, az) ; -1 si aucune. */
  function prevEdge(h, ax, az) {
    const n = hFrom[h];
    cand.length = 0; wts.length = 0;
    for (let q = outStart[n]; q < outStart[n + 1]; q++) {
      const o = outList[q];
      if (o === h) continue;            // (o ^ 1 serait h à rebours)
      const p = o ^ 1;
      if (!okEdge(p)) continue;
      const dot = hUx[p] * hUx[h] + hUz[p] * hUz[h];
      // (on remonte le trajet : s'éloigner du joueur, c'est que p pointe vers lui)
      const ox = G.nx[n] - ax, oz = G.nz[n] - az, ol = Math.hypot(ox, oz) || 1, toward = -(hUx[p] * ox + hUz[p] * oz) / ol;
      cand.push(p); wts.push(0.1 + 1.5 * Math.max(0, dot) ** 2 + 3 * Math.max(0, toward) ** 2);
    }
    return pickWeighted();
  }
  /**
   * Demi-arête qui suit h (part du nœud hTo[h]), plutôt tout droit, sans demi-tour ; à défaut (impasse, desserte), une
   * voie de desserte ou le demi-tour ; -1 si aucune.
   */
  function nextEdge(h) {
    const n = hTo[h];
    for (let pass = 0; pass < 2; pass++) {
      cand.length = 0; wts.length = 0;
      for (let q = outStart[n]; q < outStart[n + 1]; q++) {
        const o = outList[q];
        if (pass === 0 ? o === (h ^ 1) || !okEdge(o) : !hDrive[o] || hKind[o] === KIND_PEDESTRIAN) continue;
        const dot = hUx[o] * hUx[h] + hUz[o] * hUz[h];
        cand.push(o); wts.push(0.15 + 3 * Math.max(0, dot) ** 2);
      }
      if (cand.length) return pickWeighted();
    }
    return -1;
  }
  const tmpN = { h: -1, s: 0, d: 0, lat: 0 };
  const chain = [];

  /** Position de référence : le joueur (son véhicule s'il conduit). */
  function playerPos() {
    const pl = ctx.player, pv = pl && pl.mode === 'vehicle' ? pl.vehicle : null, p = pv ? pv.pos : pl && pl.pos;
    return p && isFinite(p.x) && isFinite(p.z) ? p : null;
  }

  // ================================================================ pilote : un véhicule qui suit son itinéraire
  // Un pilote par course (l'ambiance, et une par course dispatch) ; tous se voient dans leur couloir (drivers).
  //   run.mode : 'amb' (ambiance), 'route' (course vers sa place), 'leave' (repart, sans sirène)
  const drivers = [];
  function createDriver() {
    const pX = new Float32Array(CAP), pY = new Float32Array(CAP), pZ = new Float32Array(CAP), pS = new Float64Array(CAP);
    const pH = new Int32Array(CAP); // demi-arête longée par chaque point d'itinéraire
    let pN = 0, lastH = -1, sPass = 0, stopS = 0; // stopS : abscisse de la place (course)
    const run = { on: false, v: null, occ: null, type: '', mode: 'amb', arrived: false, seen: false, i: 0, s: 0, x: 0, y: 0, z: 0, yaw: 0, dx: 0, dz: -1, speed: 0, cruise: 14, t: 0, near: false, giveT: 0, checkT: 1, hw: 0.85, hl: 1.85, shift: 0, want: 0, holdT: 0, stuckT: 0, honkT: 0, still: false, slow: false, rH: -1, rLat: 0, r0: 0, r1: 0 };
    // (rH, rLat, r0, r1 : place contre la bordure, hors de la bande roulante — décalage permis en plus sur la rue rH, entre
    // les abscisses r0 et r1 de l'itinéraire, à l'arrivée et au départ)
    let qx = 0, qy = 0, qz = 0, qdx = 0, qdz = -1, qi = 0;

    function pushPoint(x, y, z, h) {
      if (pN >= CAP) return;
      let s = 0;
      if (pN > 0) { s = pS[pN - 1] + Math.hypot(x - pX[pN - 1], z - pZ[pN - 1]); if (s - pS[pN - 1] < 0.05) return; }
      pX[pN] = x; pY[pN] = y; pZ[pN] = z; pS[pN] = s; pH[pN] = h; pN++;
    }
    /** Point de la demi-arête h à l'abscisse s, décalé de off vers sa droite. */
    function pushAt(h, s, off) {
      const x = G.pointX(h, s, off), z = G.pointZ(h, s, off);
      pushPoint(x, baseHeightAt(x, z) + G.eleAt(h, s), z, h);
    }
    /**
     * Deux points par tronçon, décalés vers la droite : les angles deviennent des pans coupés (comme police.js), à 3 m du
     * nœud (5 m avant : centre sorti de l'axe d'une rue étroite alors que l'arrière d'un fourgon pompe-tonne y était encore,
     * qui balayait les voitures garées près de l'angle).
     */
    function pushEdge(h) {
      const L = hLen[h];
      if (L < 0.5) return;
      const c = Math.min(3, L * 0.35), off = offOf(h);
      for (let k = 0; k < 2; k++) pushAt(h, k ? L - c : c, off);
      lastH = h;
    }
    function extend(len) {
      const goal = pN ? pS[pN - 1] + len : len;
      while (lastH >= 0 && pN < CAP - 2 && (pN === 0 || pS[pN - 1] < goal)) {
        const h = nextEdge(lastH);
        if (h < 0) { lastH = -1; break; }
        pushEdge(h);
      }
    }
    function locate(s) {
      let i = run.i;
      if (s < pS[0]) s = pS[0];
      while (i < pN - 2 && pS[i + 1] <= s) i++;
      const len = pS[i + 1] - pS[i];
      let t = len > 1e-3 ? (s - pS[i]) / len : 0; if (t > 1) t = 1;
      qx = pX[i] + (pX[i + 1] - pX[i]) * t; qy = pY[i] + (pY[i + 1] - pY[i]) * t; qz = pZ[i] + (pZ[i + 1] - pZ[i]) * t;
      if (len > 1e-3) { qdx = (pX[i + 1] - pX[i]) / len; qdz = (pZ[i + 1] - pZ[i]) / len; }
      qi = i;
    }
    /** Cap de l'itinéraire à l'abscisse s (écrit qdx/qdz via une copie locale). */
    function dirAt(s, out) {
      let i = run.i;
      while (i < pN - 2 && pS[i + 1] <= s) i++;
      const dx = pX[i + 1] - pX[i], dz = pZ[i + 1] - pZ[i], l = Math.hypot(dx, dz);
      if (l < 1e-3) return false;
      out.x = dx / l; out.z = dz / l;
      return true;
    }
    const dTmp = { x: 0, z: 0 };
    /** Corde de l'itinéraire entre s − d et s + d2 (bornée aux extrémités) : direction cDx, cDz et bout avant cBx, cBz ; false si dégénérée. */
    let cDx = 0, cDz = -1, cBx = 0, cBz = 0;
    function chordDir(s, d, d2 = d) {
      let i = run.i, ax, az, bx, bz;
      const sa = Math.max(pS[0], s - d), sb = Math.min(pS[pN - 1], s + d2);
      while (i > 0 && pS[i] > sa) i--;
      while (i < pN - 2 && pS[i + 1] <= sa) i++;
      let len = pS[i + 1] - pS[i], t = len > 1e-3 ? Math.min(1, (sa - pS[i]) / len) : 0;
      ax = pX[i] + (pX[i + 1] - pX[i]) * t; az = pZ[i] + (pZ[i + 1] - pZ[i]) * t;
      while (i < pN - 2 && pS[i + 1] <= sb) i++;
      len = pS[i + 1] - pS[i]; t = len > 1e-3 ? Math.min(1, (sb - pS[i]) / len) : 0;
      bx = pX[i] + (pX[i + 1] - pX[i]) * t; bz = pZ[i] + (pZ[i + 1] - pZ[i]) * t;
      const l = Math.hypot(bx - ax, bz - az);
      if (l < 0.5) return false;
      cDx = (bx - ax) / l; cDz = (bz - az) / l; cBx = bx; cBz = bz;
      return true;
    }

    /** Ambiance — itinéraire : remontée depuis la rue du joueur jusqu'à 150–250 m hors champ, puis un bout de route devant. */
    function plan() {
      const p = playerPos();
      if (!p) return false;
      const ele = (isFinite(p.y) ? p.y : 0) - baseHeightAt(p.x, p.z);
      if (!G.nearest(p.x, p.z, 45, tmpN, true, 0, 0, ele)) return false;
      const target = AIR_MIN + Math.random() * (AIR_MAX - AIR_MIN);
      for (let attempt = 0; attempt < 8; attempt++) {
        let h0 = tmpN.h, s0 = tmpN.s;
        // dans un sens ou dans l'autre de la rue (s'il est roulable) : il arrive par-derrière ou de face
        if ((attempt & 1) === (Math.random() < 0.5 ? 1 : 0) && okEdge(h0 ^ 1)) { h0 ^= 1; s0 = hLen[h0] - s0; }
        if (!okEdge(h0)) continue;
        chain.length = 0; chain.push(h0);
        let h = h0, back = s0, sx = G.nx[hFrom[h0]], sz = G.nz[hFrom[h0]], air = Math.hypot(sx - p.x, sz - p.z);
        while (back < BACK_MAX && air < target) {
          const q = prevEdge(h, p.x, p.z);
          if (q < 0) break;
          chain.unshift(q); back += hLen[q]; h = q;
          sx = G.nx[hFrom[h]]; sz = G.nz[hFrom[h]]; air = Math.hypot(sx - p.x, sz - p.z);
        }
        if (air < AIR_MIN - 15 || air > AIR_MAX + 40) continue;
        const sy = baseHeightAt(sx, sz) + G.nodeEle[hFrom[h]];
        if (T.inView(sx, sz, sy) && attempt < 6) continue; // de préférence hors champ (au pire, au loin)
        pN = 0; lastH = -1; run.rH = -1;
        for (let k = 0; k < chain.length; k++) pushEdge(chain[k]);
        // abscisse du point de passage (au droit du joueur) : longueur de l'itinéraire moins le reste de h0
        sPass = pN ? pS[pN - 1] - Math.max(0, hLen[h0] - s0) : 0;
        extend(AHEAD);
        if (pN >= 4 && pS[pN - 1] - sPass > 60) return true; // il faut aussi de quoi repartir après le joueur
      }
      return false;
    }
    /**
     * Course — itinéraire : les demi-arêtes de `path` (n premières ; la dernière est ht, celle de la place), puis sur ht sa
     * file jusqu'à APPROACH m de la place et la place elle-même (abscisse sP, décalage lat vers la droite de ht), prolongée
     * tout droit de 0,7 demi-longueur (hl) : l'essieu avant suit la ligne, le centre s'arrête sur la place (stopS).
     */
    function planRoute(path, n, ht, sP, lat, hl) {
      pN = 0; lastH = -1; sPass = 0;
      for (let k = 0; k < n - 1; k++) pushEdge(path[k]);
      const L = hLen[ht], c = Math.min(3, L * 0.35), off = offOf(ht), sA = sP - APPROACH;
      if (sA > c + 0.5) { pushAt(ht, c, off); pushAt(ht, sA, off); }
      else if (pN === 0) pushAt(ht, Math.max(0, Math.min(c, sP - 2)), off);
      // (les derniers mètres dans l'axe de la rue : une voiture garée devant sa place est jugée de côté, pas en travers)
      if (sP - PARK_STRAIGHT > Math.max(sA, c) + 2) pushAt(ht, sP - PARK_STRAIGHT, lat);
      pushAt(ht, sP, lat);
      stopS = pN ? pS[pN - 1] : 0;
      run.rH = ht; run.rLat = lat; run.r0 = stopS - APPROACH - hl - 2; run.r1 = Infinity;
      pushAt(ht, sP + hl * CHORD + 1, lat);
      lastH = -1; // (pas de prolongement : il s'arrête sur sa place)
      return pN >= 3;
    }
    /**
     * Mètres à faire tout droit au départ (4 au moins, max au plus) avant de rejoindre sa file : le temps de dépasser les
     * véhicules à l'arrêt qui sont entre sa place (à `lat` m de l'axe de h) et sa file. Avant, il se rabattait au bout de
     * 4 m et accrochait une voiture laissée à côté de lui (rue Royale : la voiture du joueur, déplacée de 0,3 à 0,4 m).
     */
    function straightOut(v, h, lat, max) {
      const list = ctx.vehicles.list, sp = v.spec, hl = (sp && sp.length ? sp.length : 4) * 0.5, hw = (sp && sp.width ? sp.width : 1.8) * 0.5;
      const off = offOf(h), lo = Math.min(lat, off) - hw - 0.4, hi = Math.max(lat, off) + hw + 0.4, n = hFrom[h], ux = hUx[h], uz = hUz[h];
      const s0 = (v.pos.x - G.nx[n]) * ux + (v.pos.z - G.nz[n]) * uz;
      let a = 4;
      for (let pass = 0; pass < 4; pass++) { // (plusieurs à la suite)
        let more = false;
        for (let i = 0; i < list.length; i++) {
          const o = list[i];
          if (o === v || o.driver != null || !o.pos || Math.abs(o.speed || 0) >= 0.5 || Math.abs(o.pos.y - v.pos.y) > LEVEL) continue;
          const dx = o.pos.x - G.nx[n], dz = o.pos.z - G.nz[n], f = dx * ux + dz * uz - s0, l = dz * ux - dx * uz;
          if (f < -hl - 6 || f > 60) continue;
          const ofx = -Math.sin(o.yaw || 0), ofz = -Math.cos(o.yaw || 0), ca = Math.abs(ofx * ux + ofz * uz), sn = Math.sqrt(Math.max(0, 1 - ca * ca));
          const ol = o.spec && o.spec.length ? o.spec.length * 0.5 : 2.2, ow = o.spec && o.spec.width ? o.spec.width * 0.5 : 0.95, fe = ca * ol + sn * ow, le = sn * ol + ca * ow;
          if (l + le < lo || l - le > hi || Math.abs(l - lat) < hw) continue; // hors du passage, ou droit devant (corridor : il contourne ou attend)
          const need = f + fe + hl + 1;
          if (need > a && f - fe - hl < a + 9) { a = need; more = true; }
        }
        if (!more) break;
      }
      return Math.max(4, Math.min(a, max));
    }
    /** Départ d'un véhicule garé : de sa position, d'abord dans son axe, puis sa file et la suite (plutôt tout droit). */
    function planFrom(v) {
      const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), ele = v.pos.y - baseHeightAt(v.pos.x, v.pos.z);
      if (!G.nearest(v.pos.x, v.pos.z, 25, tmpN, true, fx, fz, ele)) return false;
      const h = tmpN.h, L = hLen[h], c = Math.min(3, L * 0.35), a = straightOut(v, h, tmpN.lat, L - c - 9 - tmpN.s), s1 = tmpN.s + a + 8;
      pN = 0; lastH = -1; sPass = 0;
      pushPoint(v.pos.x, v.pos.y, v.pos.z, h);
      pushPoint(v.pos.x + fx * 4, v.pos.y, v.pos.z + fz * 4, h);
      if (a > 6) pushAt(h, tmpN.s + a, tmpN.lat);
      if (s1 < L - c - 1) pushAt(h, s1, offOf(h));
      if (tmpN.s + 4 < L - c) pushAt(h, L - c, offOf(h));
      lastH = h;
      extend(AHEAD);
      run.rH = h; run.rLat = tmpN.lat; run.r0 = -Infinity; run.r1 = a + 12 + (v.spec && v.spec.length ? v.spec.length : 4) * 0.5;
      return pN >= 3;
    }

    function seat(v, kind) {
      if (v.occupant || !v.group) return;
      try {
        const d = DRIVER[kind === 'pompiers' ? 'pompiers' : 'police'];
        const ch = createCharacter(ctx, { lod: true, shadow: false, color: d.color, skin: d.skin, name: 'secours' });
        if (!ch || !ch.group) return;
        const st = v.seat, sc = ch.scale || 1;
        v.group.add(ch.group);
        ch.group.position.set(st ? st.x : -(v.spec.width || 1.7) * 0.2, (st ? st.y : 0.45) - 0.5 * sc, st ? st.z : 0.12);
        ch.group.rotation.set(0, 0, 0); ch.group.visible = true;
        ch.setState({ anim: 'sit', speed: 0, wheel: v.wheelPos || null, steer: 0 });
        if (ch.snap) ch.snap();
        v.occupant = run.occ = ch;
      } catch (e) { run.occ = null; }
    }
    function unseat() {
      const v = run.v;
      if (run.occ) { if (v && v.occupant === run.occ) v.occupant = null; run.occ.group.removeFromParent(); if (run.occ.dispose) run.occ.dispose(); run.occ = null; }
    }
    function resetRun(type, mode) {
      run.on = true; run.occ = null; run.type = type; run.mode = mode; run.arrived = false; run.t = 0; run.near = false; run.giveT = 0; run.checkT = 1;
      run.cruise = secoursSpeed(type) * (mode === 'leave' ? LEAVE_K : 1); run.speed = mode === 'leave' ? 0 : run.cruise;
      run.shift = 0; run.want = 0; run.holdT = 0; run.stuckT = 0; run.honkT = 0; run.still = false; run.slow = false;
    }

    /** Ambiance : départ tout de suite (type imposé ou tiré au sort). */
    function start(typeId) {
      if (run.on || !ctx.vehicles || !ctx.vehicles.spawn) return false;
      if (!plan()) return false;
      return launch(typeId || pickSecoursType(Math.random()), 'amb');
    }
    /** Fait apparaître le véhicule au début de l'itinéraire tracé, gyrophare et sirène. */
    function launch(type, mode) {
      run.i = 0; run.s = pS[0];
      locate(run.s);
      run.x = qx; run.y = qy; run.z = qz; run.dx = qdx; run.dz = qdz; run.yaw = G.yawOf(qdx, qdz);
      const opts = { remote: true, id: 'secours:' + (++serial), beacon: true, y: run.y };
      if (!ALL_VEHICLE_BY_ID[type]) opts.color = fallbackColor(type);
      let v = null;
      try { v = ctx.vehicles.spawn(type, run.x, run.z, run.yaw, opts); } catch (e) { v = null; }
      if (!v) { pN = 0; lastH = -1; return false; }
      // transparent comme une unité de police : ni choc avec les piétons ni avec le trafic, toujours cinématique
      v.driver = 'police';
      v.siren = sirenKind(type);
      v.secours = true;
      if (v.setBeacon) v.setBeacon(true);
      run.v = v;
      resetRun(type, mode);
      run.hw = (v.spec && v.spec.width ? v.spec.width : 1.7) * 0.5; run.hl = (v.spec && v.spec.length ? v.spec.length : 3.7) * 0.5;
      seat(v, v.siren);
      v.setTransform(run.x, run.z, run.yaw, run.speed, run.y);
      v.pos.y = run.y;
      if (mode === 'amb') runs++;
      return true;
    }
    /** Le véhicule garé (libre) repart : redevient cinématique, sans sirène. false si aucune rue où repartir. */
    function depart(v, type) {
      if (run.on || !v || !v.pos || !planFrom(v)) return false;
      run.v = v;
      resetRun(type, 'leave');
      run.i = 0; run.s = pS[0];
      run.x = v.pos.x; run.y = v.pos.y; run.z = v.pos.z; run.yaw = v.yaw; run.dx = -Math.sin(v.yaw); run.dz = -Math.cos(v.yaw);
      run.hw = (v.spec && v.spec.width ? v.spec.width : 1.7) * 0.5; run.hl = (v.spec && v.spec.length ? v.spec.length : 3.7) * 0.5;
      v.remote = true; v.driver = 'police'; v.speed = 0;
      if (v.phys) v.phys.sleeping = false;
      if (v.setControls) v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: false });
      if (v.setBeacon) v.setBeacon(false);
      seat(v, v.siren);
      v.setTransform(run.x, run.z, run.yaw, 0, run.y);
      v.pos.y = run.y;
      return true;
    }
    function end() {
      const v = run.v;
      unseat();
      if (v) { try { ctx.vehicles.remove(v); } catch (e) { /* module véhicules en cours de remplacement */ } }
      run.v = null; run.on = false; pN = 0; lastH = -1;
    }
    /** Arrivé sur sa place : le pilote lâche le véhicule (il reste en scène) ; le conducteur assis descend (équipage). */
    function detach() {
      unseat();
      run.v = null; run.on = false; pN = 0; lastH = -1;
    }
    /** Course : posé directement sur sa place (bloqué trop longtemps, hors champ). */
    function snapEnd() {
      if (!run.on || pN < 2) return;
      run.i = 0; run.s = stopS;
      locate(run.s);
      run.x = qx; run.z = qz; run.y = ctx.heightAt(qx, qz, qy + 0.4);
      if (!(Math.abs(run.y - qy) < 0.6)) run.y = qy;
      run.dx = qdx; run.dz = qdz; run.yaw = G.yawOf(qdx, qdz); run.shift = 0; run.speed = 0;
      run.v.setTransform(run.x, run.z, run.yaw, 0, run.y);
      run.v.pos.y = run.y;
    }
    /** Course en route : son événement est fini, il passe son chemin (sans sirène) et repart sur le graphe. */
    function divert() {
      if (!run.on || run.mode !== 'route') return;
      run.mode = 'leave'; run.t = 0; run.rH = -1; run.cruise = secoursSpeed(run.type) * LEAVE_K;
      lastH = pN ? pH[pN - 1] : -1;
      if (run.v && run.v.setBeacon) run.v.setBeacon(false);
    }

    /**
     * Écart libre devant le capot (m) et vitesse de ce qui le précède (gapS) : voitures, joueur, piétons sur la chaussée,
     * trams, autres véhicules de secours qui roulent. Mesuré depuis la ligne de l'itinéraire, le véhicule étant déporté de
     * run.shift (> 0 : vers la gauche). Les obstacles contournables (voiture qui se range ou d'en face, joueur, piéton)
     * interdisent chacun un intervalle de déport ; run.want = le plus petit déport (en valeur absolue, au plus SHIFT_MAX)
     * qui les évite tous, 0 s'il n'y en a pas.
     */
    let gapS = 0, nBan = 0;
    const banLo = new Float32Array(16), banHi = new Float32Array(16);
    function corridor() {
      const x = run.x, z = run.z, y = run.y, fx = run.dx, fz = run.dz, rx = -fz, rz = fx, hl = run.hl, hw = run.hw, sh = run.shift;
      let gap = 1e9, still = false;
      gapS = 0; nBan = 0;
      const R = LOOK + 12;
      const test = (ox, oy, oz, ohl, ohw, ofx, ofz, sp, margin, avoid) => {
        const dx = ox - x, dz = oz - z;
        if (dx > R || dx < -R || dz > R || dz < -R || oy - y > LEVEL || y - oy > LEVEL) return;
        const f = dx * fx + dz * fz;
        if (f <= 0 || f > LOOK + ohl) return;
        const hd = ofx * fx + ofz * fz, along = hd > 0.7 || hd < -0.7, l = dx * rx + dz * rz, side = hw + (along ? ohw : ohl) + margin;
        if (avoid && f < 26 && Math.abs(l) < side + 0.2) {
          // (déport sh interdit si |l + sh| <= side + 0.1)
          if (nBan < 16) { banLo[nBan] = -l - side - 0.1; banHi[nBan] = -l + side + 0.1; nBan++; }
        }
        if (Math.abs(l + sh) > side) return;
        const g = f - hl - (along ? ohl : ohw);
        if (g < gap) { gap = g; gapS = Math.max(0, sp * hd); }
      };
      const st = cars ? cars.states : null;
      // (voitures : celles qui se rangent et celles d'en face se contournent ; bloqué depuis 6 s, il ne les voit plus —
      // elles le traversent comme elles traversent la police — mais il attend toujours le joueur et les piétons)
      const ghost = run.stuckT >= STUCK_GHOST && !(run.mode === 'route' && stopS - run.s < NO_GHOST_R);
      if (st && !ghost) for (let i = 0; i < st.length; i++) { const c = st[i]; if (c.active) { const hd = c.fx * fx + c.fz * fz; test(c.x, c.y, c.z, c.halfLen, c.halfWid, c.fx, c.fz, c.speed, 0.15, c.mode === 0 && (hd < -0.5 || (c.giveT > 0 && hd > 0.5))); } }
      const pl = ctx.player, pv = pl && pl.mode === 'vehicle' ? pl.vehicle : null;
      if (pv && pv.pos) { const sp = pv.spec, v = Math.abs(pv.speed || 0); test(pv.pos.x, pv.pos.y, pv.pos.z, sp ? sp.length * 0.5 : 1.9, sp ? sp.width * 0.5 : 0.9, -Math.sin(pv.yaw), -Math.cos(pv.yaw), v, 0.3, v < 4); }
      else if (pl && pl.pos) test(pl.pos.x, pl.pos.y, pl.pos.z, 0.4 + PLAYER_ROOM, 0.4, fx, fz, 0, 0.7, true); // (s'arrête loin : caméra)
      // autres véhicules de secours qui roulent (cinématiques, absents des voitures IA) : il ralentit derrière
      for (let k = 0; k < drivers.length; k++) { const o = drivers[k].run; if (o !== run && o.on && o.v && o.v.pos) test(o.v.pos.x, o.y, o.v.pos.z, o.hl, o.hw, o.dx, o.dz, o.speed, 0.3, false); }
      const peds = T.peds;
      // (piéton : 0,8 m de marge ; bloqué depuis PED_SQUEEZE s — piéton planté sur la chaussée, contre une voiture garée —
      // 0,3 m, puis la caisse à 0,25 m de son centre après le double : il le frôle, transparent pour lui — et il le dépasse
      // au pas : run.slow)
      const pm = run.stuckT > 2 * PED_SQUEEZE ? -0.15 : run.stuckT > PED_SQUEEZE ? 0.3 : 0.8;
      run.slow = false;
      if (peds) for (let i = 0; i < peds.length; i++) {
        const q = peds[i];
        if (!q.active || !q.onRoad) continue;
        test(q.x, q.y, q.z, 0.4, 0.4, fx, fz, 0, pm, true);
        if (pm < 0.8 && !run.slow) { const dx = q.x - x, dz = q.z - z, f = dx * fx + dz * fz; if (f > 0 && f < LOOK && Math.abs(dx * rx + dz * rz + sh) < hw + 1.2) run.slow = true; }
      }
      const tr = T.trams;
      if (tr) for (let i = 0; i < tr.length; i++) { const o = tr[i]; if (o.active) test(o.x, o.y, o.z, o.halfLen || 10, o.halfWid || 1.3, o.fx, o.fz, o.speed, 0.3, false); }
      // véhicules à l'arrêt sans conducteur (voiture abandonnée, voiture du joueur laissée sur la chaussée, voitures garées,
      // véhicule d'une autre course garé sur sa place) : mesurés le long de l'itinéraire, pas dans le couloir droit devant
      // (dans un virage, la voiture garée à l'extérieur n'est pas sur son chemin). Contournés s'il y a la place dans la bande
      // roulante, sinon il s'arrête derrière — jamais « fantômes » (STUCK_GHOST) : il les pousserait. Avant, ils n'existaient
      // pas pour lui : une patrouille à 14 m/s poussait une citadine abandonnée sur 25 à 34 m de la rue Lepic, et une voiture
      // garée au passage.
      const list = ctx.vehicles && ctx.vehicles.list;
      if (list) for (let k = 0; k < list.length; k++) {
        const o = list[k];
        if (o === run.v || o === pv || o.driver != null || !o.pos || Math.abs(o.speed || 0) >= 0.5) continue;
        const dx = o.pos.x - x, dz = o.pos.z - z;
        if (dx > R || dx < -R || dz > R || dz < -R || o.pos.y - y > LEVEL || y - o.pos.y > LEVEL) continue;
        if (!onPath(o.pos.x, o.pos.z)) continue;
        const sp = o.spec, ohl = sp && sp.length ? sp.length * 0.5 : 2.2, ohw = sp && sp.width ? sp.width * 0.5 : 0.95;
        const ofx = -Math.sin(o.yaw || 0), ofz = -Math.cos(o.yaw || 0), hd = ofx * oDx + ofz * oDz, along = hd > 0.7 || hd < -0.7;
        const side = hw + (along ? ohw : ohl) + STILL_MARGIN;
        if (oF < 26 && Math.abs(oL) < side + 0.2 && nBan < 16) { banLo[nBan] = -oL - side - 0.1; banHi[nBan] = -oL + side + 0.1; nBan++; }
        // (déport actuel, et celui qu'il aura à sa hauteur, ramené dans la bande de la rue à cet endroit : en sortie de
        // carrefour, où le déport est libre, il ne la voit pas trop tard)
        if (oF <= 0) continue; // (déjà à sa hauteur : il ne reste qu'à garder le déport, voir les intervalles interdits)
        rangeAt(oI, run.s + oF);
        const sh2 = sh < qLo ? qLo : sh > qHi ? qHi : sh;
        if (Math.abs(oL + sh) > side && Math.abs(oL + sh2) > side) continue;
        const g = oF - hl - (along ? ohl : ohw);
        if (g < gap) { gap = g; gapS = 0; still = true; }
      }
      run.still = still;
      run.want = bestShift();
      return gap;
    }
    /**
     * Projection du point (px, pz) sur l'itinéraire autour du véhicule (de run.s − hl − 6 à run.s + LOOK + 6) : abscisse
     * relative oF (m devant son centre ; < 0 : à sa hauteur ou derrière), écart oL (m, vers la droite de la ligne), direction
     * oDx, oDz et indice oI du tronçon ; false si le point n'est le long d'aucun tronçon (à plus de 6 m de la ligne).
     */
    let oF = 0, oL = 0, oDx = 0, oDz = -1, oI = 0;
    function onPath(px, pz) {
      let best = 36, i = run.i;
      const s1 = run.s + LOOK + 6, back = run.hl + 6;
      while (i > 0 && pS[i] > run.s - back) i--;
      for (; i < pN - 1 && pS[i] <= s1; i++) {
        const ax = pX[i], az = pZ[i], ex = pX[i + 1] - ax, ez = pZ[i + 1] - az, len = pS[i + 1] - pS[i];
        if (len < 1e-3) continue;
        const ux = ex / len, uz = ez / len, qx = px - ax, qz = pz - az;
        let t = qx * ux + qz * uz; if (t < 0) t = 0; else if (t > len) t = len;
        const dx = qx - ux * t, dz = qz - uz * t, d2 = dx * dx + dz * dz;
        if (d2 < best) { best = d2; oF = pS[i] + t - run.s; oL = qx * -uz + qz * ux; oDx = ux; oDz = uz; oI = i; }
      }
      return best < 36 && oF > -back;
    }
    /** Le déport sh est-il dans un des intervalles interdits du dernier corridor() ? */
    function banned(sh) {
      for (let j = 0; j < nBan; j++) if (sh > banLo[j] + 1e-4 && sh < banHi[j] - 1e-4) return true;
      return false;
    }
    /**
     * Plus petit déport permis (dans [sLo, sHi], voir shiftRange) hors de tous les intervalles interdits ; sans obstacle ou
     * sans issue : le déport permis le plus proche de 0 (la ligne de l'itinéraire, ramenée dans la bande s'il le faut) — sans
     * issue, l'obstacle reste dans son couloir et il ralentit derrière.
     */
    function bestShift() {
      const base = sLo > 0 ? sLo : sHi < 0 ? sHi : 0;
      if (!nBan) return base;
      let best = base, bestA = Infinity;
      for (let k = -1; k < 2 * nBan; k++) {
        const c = k < 0 ? base : k & 1 ? banHi[k >> 1] : banLo[k >> 1];
        if (c > sHi + 1e-6 || c < sLo - 1e-6 || Math.abs(c) >= bestA) continue;
        let ok = true;
        for (let j = 0; j < nBan; j++) if (c > banLo[j] + 1e-4 && c < banHi[j] - 1e-4) { ok = false; break; }
        if (ok) { best = c; bestA = Math.abs(c); }
      }
      return best;
    }
    /**
     * Déport permis [sLo, sHi] (run.shift, > 0 vers la gauche, au plus SHIFT_MAX) : le véhicule reste dans la bande roulante
     * (bandLimits) de la rue longée. Contrainte ferme sur la longueur de sa caisse (points de l'itinéraire tous les 1,5 m ;
     * position latérale mesurée par rapport à l'axe de la demi-arête de chaque point : les pans coupés des angles comptent) ;
     * devant, sur `look` m, chaque contrainte est élargie de ce que le déport peut encore rattraper d'ici là (SHIFT_BACK) :
     * il anticipe une rue plus étroite sans jamais s'y engager hors de la bande.
     */
    let sLo = -SHIFT_MAX, sHi = SHIFT_MAX;
    const lim = [0, 0];
    let qLo = 0, qHi = 0;
    /**
     * Déport permis au point d'abscisse q de l'itinéraire (segment i) — ou, si a est donné, au point de la caisse à a m de son
     * centre dans l'axe (elle peut déborder de la ligne dans un angle ; on prend alors la chaussée la plus proche de ce point,
     * pas celle de la ligne : dans un carrefour, l'arrière longe encore la rue qu'il quitte) : écrit qLo, qHi.
     */
    const tmpR = { h: -1, d: 0, s: 0, lat: 0 };
    const junctionReach = (n, h) => jReach(G, n, h); // emprise du carrefour n le long de h (cars.junctionReach)
    function rangeAt(i, q, a) {
      const len = pS[i + 1] - pS[i], t = len > 1e-3 ? Math.min(1, Math.max(0, (q - pS[i]) / len)) : 0;
      let h = t < 0.5 ? pH[i] : pH[i + 1], x, z, lat;
      if (a === undefined) { x = pX[i] + (pX[i + 1] - pX[i]) * t; z = pZ[i] + (pZ[i + 1] - pZ[i]) * t; }
      else { x = run.x + run.dx * a; z = run.z + run.dz * a; }
      if (a !== undefined && G.nearest(x, z, 12, tmpR, true, 0, 0, run.y - baseHeightAt(x, z))) {
        h = tmpR.h; lat = tmpR.lat;
        // dans l'emprise d'un carrefour (ou d'un coude), la bande de la rue n'a plus de sens ; et à moins de PARK_END − 3 m
        // d'un nœud, il n'y a pas de voiture garée (pare-chocs à 6 m au moins) : pas de contrainte — en sortie de virage, le
        // centre peut encore couper l'angle pendant que l'avant se range déjà dans la bande
        const e0 = Math.max(PARK_END - 3, junctionReach(hFrom[h], h)), e1 = Math.max(PARK_END - 3, junctionReach(hTo[h], h ^ 1));
        if (tmpR.s < e0 || tmpR.s > hLen[h] - e1) { qLo = -SHIFT_MAX; qHi = SHIFT_MAX; return; }
      } else { const n = hFrom[h]; lat = (x - G.nx[n]) * -hUz[h] + (z - G.nz[n]) * hUx[h]; } // position latérale (vers la droite de h)
      // le déport (> 0 à gauche du cap) déplace ce point de −k·shift vers la droite de h (devant : le long de la ligne, k = 1)
      const k = a === undefined ? 1 : run.dx * hUx[h] + run.dz * hUz[h];
      bandLimits(G, h, run.hw, lim);
      if (run.rH >= 0 && h >> 1 === run.rH >> 1 && q >= run.r0 && q <= run.r1) { const l = h === run.rH ? run.rLat : -run.rLat; if (l > lim[1]) lim[1] = l; else if (l < lim[0]) lim[0] = l; }
      if (k > 0.3) { qLo = (lat - lim[1]) / k; qHi = (lat - lim[0]) / k; }
      else if (k < -0.3) { qLo = (lat - lim[0]) / k; qHi = (lat - lim[1]) / k; }
      else { qLo = -SHIFT_MAX; qHi = SHIFT_MAX; } // rue en travers : le déport n'y change rien
    }
    function shiftRange(look) {
      let lo = -SHIFT_MAX, hi = SHIFT_MAX, i = run.i;
      const s0 = Math.max(pS[0], run.s - run.hl), s1 = Math.min(run.s + run.hl, pS[pN - 1]), end = Math.min(s1 + look, pS[pN - 1]);
      while (i > 0 && pS[i] > s0) i--;
      // caisse (dans son axe actuel) : contrainte ferme
      for (let q = s0, k = 0; k < 24; k++, q += 1.5) {
        if (q > s1) q = s1;
        while (i < pN - 2 && pS[i + 1] <= q) i++;
        rangeAt(i, q, q - run.s);
        if (qLo > lo) lo = qLo; if (qHi < hi) hi = qHi;
        if (q >= s1) break;
      }
      if (lo > hi) lo = hi = (lo + hi) / 2;
      // devant : élargie de ce qui reste rattrapable
      let aLo = lo, aHi = hi;
      const v = Math.max(run.speed, 2);
      for (let q = s1 + 3, k = 0; q <= end && k < 20; k++, q += 3) {
        while (i < pN - 2 && pS[i + 1] <= q) i++;
        rangeAt(i, q);
        const r = SHIFT_BACK * (q - s1) / v;
        if (qLo - r > aLo) aLo = qLo - r; if (qHi + r < aHi) aHi = qHi + r;
      }
      if (aLo <= aHi) { lo = aLo; hi = aHi; }
      sLo = lo; sHi = hi;
    }

    function drive(dt) {
      const v = run.v, mode = run.mode;
      run.t += dt;
      // véhicule retiré par un autre module (une fois par seconde)
      if ((run.checkT -= dt) <= 0) { run.checkT = 1; const list = ctx.vehicles.list; if (list && list.indexOf(v) < 0) { run.v = null; end(); return; } }
      const p = playerPos();
      const dP = p ? Math.hypot(run.x - p.x, run.z - p.z) : 1e9;
      if (mode === 'amb' && (dP < 60 || run.s > sPass + 20)) run.near = true;
      // fin de course : loin et hors champ une fois passé, ou trop long (en route vers une scène : jamais, voir le contrôleur)
      const seen = T.inView(run.x, run.z, run.y);
      run.seen = seen;
      if (mode === 'amb' && ((run.near && dP > FAR_DONE && !seen) || (run.t > T_SOFT && !seen) || run.t > T_HARD || (run.still && run.stuckT > STILL_END && !seen))) { end(); return; }
      if (mode === 'leave' && ((dP > FAR_DONE && !seen) || dP > LEAVE_GONE || (run.t > T_SOFT && !seen) || run.t > T_HARD || (run.still && run.stuckT > STILL_END && !seen))) { end(); return; }
      // itinéraire prolongé devant lui
      const endS = pS[pN - 1];
      if (endS - run.s < 90 && lastH >= 0) extend(120);
      // vitesse voulue : croisière, virage serré, ce qui le précède dans son couloir
      let vt = run.cruise;
      if (dirAt(run.s + 14, dTmp) && dTmp.x * run.dx + dTmp.z * run.dz < TURN_COS) vt = Math.min(vt, TURN_V);
      shiftRange(8 + run.speed * 2);
      const g = corridor();
      if (g < 1e8) { const lim = g <= 2.5 ? 0 : gapS + Math.sqrt(2 * 4 * (g - 2.5)); if (lim < vt) vt = lim; }
      // déport latéral pour contourner, puis retour en douceur sur sa ligne une fois la voie libre
      // (le déport est gardé 1,5 s après la dernière demande : le temps de dépasser ce qu'il contourne)
      if (run.want !== 0) run.holdT = 1.5; else if (run.holdT > 0) run.holdT -= dt;
      // (déport gardé seulement s'il n'est pas lui-même interdit : avant, un déport de −1,35 m gardé dans l'emprise d'un
      // carrefour, où la bande n'est plus imposée, frôlait une voiture garée à 0,03 m)
      let tgt = run.want !== 0 || run.holdT <= 0 || banned(run.shift) ? run.want : run.shift;
      if (tgt < sLo) tgt = sLo; else if (tgt > sHi) tgt = sHi;
      const rate = (run.shift < sLo || run.shift > sHi ? SHIFT_BACK : run.want !== 0 ? SHIFT_V : SHIFT_V * 0.6) * dt;
      run.shift = run.shift < tgt ? Math.min(tgt, run.shift + rate) : Math.max(tgt, run.shift - rate);
      if (mode === 'route') { if (stopS - run.s < 60) vt = Math.min(vt, Math.sqrt(2 * ARRIVE_DEC * Math.max(0, stopS - run.s - 0.05))); } // freinage jusqu'à sa place
      else if (endS - run.s < 25) vt = Math.min(vt, Math.max(0, (endS - run.s) * 0.4)); // cul-de-sac : il s'arrête au bout
      if (run.slow && vt > 3) vt = 3;
      if (vt > run.speed) { run.speed += ACC * dt; if (run.speed > vt) run.speed = vt; }
      else { run.speed -= DEC * dt; if (run.speed < vt) run.speed = vt; }
      // bloqué : klaxon (les piétons s'écartent, le joueur comprend), puis il finit par ignorer les voitures IA
      if (run.speed < 0.5 && g < 8) {
        run.stuckT += dt;
        if (run.stuckT > STUCK_HONK && (run.honkT -= dt) <= 0) { run.honkT = 4; ctx.bus.emit('traffic:honk', { x: run.x, y: run.y, z: run.z, vehicle: v }); }
      } else if (run.speed > 3) { run.stuckT = 0; run.honkT = 0; }
      // les voitures devant se rangent (quelques fois par seconde) — pas pour un véhicule qui repart sans sirène
      if (cars && mode !== 'leave' && (run.giveT -= dt) <= 0) { run.giveT = GIVE_DT; cars.giveWay(run.x, run.y, run.z, run.dx, run.dz, GIVE_RANGE, GIVE_SEC); }
      // avance
      let ns = run.s + run.speed * dt;
      if (ns > endS) ns = endS;
      locate(ns);
      run.i = qi; run.s = ns; run.x = qx; run.z = qz;
      const qy0 = qy;
      // essieux sur la ligne : cap pris sur la corde entre deux points de l'itinéraire à ±0,7 demi-longueur, l'essieu avant
      // sur la ligne (le centre coupe un peu l'angle), et cap appliqué sans retard — avant : centre sur la ligne, cap du
      // segment courant lissé (≈ 12° de retard dans un virage à 7 m/s) : un long véhicule pivotait sur son centre à chaque
      // sommet (pans coupés des angles) et sortait du virage de travers, l'avant ou l'arrière balayant les voitures garées
      const turned = chordDir(ns, run.hl * CHORD, run.hl * CHORD);
      if (turned) { run.dx = cDx; run.dz = cDz; run.x = cBx - cDx * run.hl * CHORD; run.z = cBz - cDz * run.hl * CHORD; }
      else { run.dx = qdx; run.dz = qdz; }
      let y = ctx.heightAt(qx, qz, qy0 + 0.4);
      if (!(y - qy0 < 0.6 && qy0 - y < 0.6)) y = qy0;
      run.y += (y - run.y) * Math.min(1, dt * 12);
      if (run.speed > 0.3) {
        let da = Math.atan2(-run.dx, -run.dz) - run.yaw;
        da -= Math.round(da / (Math.PI * 2)) * Math.PI * 2;
        run.yaw += turned ? da : da * Math.min(1, dt * (2.5 + run.speed * 0.45));
      }
      v.setTransform(run.x + run.dz * run.shift, run.z - run.dx * run.shift, run.yaw, run.speed, run.y);
      v.pos.y = run.y;
      if (run.occ && dP < 45) run.occ.update(dt);
      // course : arrivé sur sa place (ou arrêté tout près derrière un véhicule à l'arrêt : il se gare là)
      // (ou arrêté depuis QUEUE_PARK s derrière la file des voitures IA à moins de NO_GHOST_R m : il se gare là, sans les
      // traverser — avant, il passait au travers après STUCK_GHOST s et se garait par-dessus une voiture arrêtée)
      if (mode === 'route' && run.speed < 0.6 && (stopS - run.s < 0.25 || (run.still && run.stuckT > 1.5 && stopS - run.s < 14) || (run.stuckT > QUEUE_PARK && stopS - run.s < NO_GHOST_R))) run.arrived = true;
    }

    const api = {
      run, start, launch, planRoute, depart, end, detach, snapEnd, divert, drive,
      get points() { return pN; }, get sPass() { return sPass; }, get stopS() { return stopS; },
      /** Place d'une course (x, y, z) : le point de l'itinéraire où son centre s'arrête. */
      endPoint(out) { if (pN) { run.i = 0; locate(stopS); out.x = qx; out.y = qy; out.z = qz; } return out; },
    };
    drivers.push(api);
    return api;
  }

  const amb = createDriver();
  const run = amb.run;

  // ================================================================ courses (dispatch)
  const slots = [];       // { drv, pub, phase: ''|'route'|'work'|'board'|'leave', … }
  const dispatched = [];  // runs publics en cours (contrat)
  const crew = [];        // équipiers à pied (de toutes les courses, et ceux laissés sans véhicule)
  let dispSerial = 0, clock = 0;
  const VIA_MAX = 3;      // coins de rue au plus entre le véhicule et la scène
  function newSlot(k) {
    return { k, drv: createDriver(), pub: null, phase: '', t: 0, v: null, type: '', svc: null, evId: null, ev: null, hasEv: false,
      sx: 0, sy: 0, sz: 0, ht: -1, sP: 0, hl: 0, finish: false, tickT: 0, checkT: 1, members: [], cones: false, key: '', spray: false, lad: 0, need: 1, leap: false, saved: false, cat: null, hose: null, noLift: false, side: 1, blocks: false, held: false, via: new Float32Array(2 * VIA_MAX), viaN: 0,
      from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 }, park: { x: 0, y: 0, z: 0 } };
  }
  /** Événement de la ville par son id (ctx.cityEvents.list), ou null. */
  function findEvent(id) {
    const ce = ctx.cityEvents, list = ce && ce.list;
    if (id == null || !list) return null;
    for (let i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }
  ctx.bus.on('city:event', (e) => {
    // ('release' : l'événement est rendu — secours jamais arrivés, ou joueur parti avec le camion : la course s'arrête)
    if (!e || !e.event || (e.ev !== 'done' && e.ev !== 'end' && e.ev !== 'release')) return;
    for (let k = 0; k < slots.length; k++) { const S = slots[k]; if (S.pub && S.evId != null && S.evId === e.event.id) S.finish = true; }
  });

  // --- itinéraire d'une course : Dijkstra à rebours depuis la place (tableaux par nœud alloués une fois, remis à zéro à la main)
  let dDist = null, dNext = null; // (dDist en 64 bits : les distances du tas, en double, doivent s'y comparer exactement)
  const touched = [], heapN = [], heapD = [], cN = [], cD = [], cAir = [], cSeen = [], path = [];
  function heapPush(n, d) {
    let i = heapN.length; heapN.push(n); heapD.push(d);
    while (i > 0) { const p = (i - 1) >> 1; if (heapD[p] <= d) break; heapN[i] = heapN[p]; heapD[i] = heapD[p]; i = p; }
    heapN[i] = n; heapD[i] = d;
  }
  function heapPop() {
    const n = heapN[0], ln = heapN.pop(), ld = heapD.pop(), len = heapN.length;
    if (len) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1; if (c >= len) break;
        if (c + 1 < len && heapD[c + 1] < heapD[c]) c++;
        if (heapD[c] >= ld) break;
        heapN[i] = heapN[c]; heapD[i] = heapD[c]; i = c;
      }
      heapN[i] = ln; heapD[i] = ld;
    }
    return n;
  }
  const jams = new Map(); // tronçon barré par un véhicule vide (indice d'arête) -> instant (ctx.time) jusqu'auquel l'éviter
  function jammed(h) {
    const t = jams.get(h >> 1);
    if (t === undefined) return false;
    if ((ctx.time || 0) < t) return true;
    jams.delete(h >> 1);
    return false;
  }
  let routeD = 0; // longueur (m) du dernier itinéraire trouvé
  /**
   * Itinéraire jusqu'à la place (demi-arête ht, abscisse sP) : écrit path (demi-arêtes, ht en dernier) et renvoie leur
   * nombre, 0 si aucun départ possible. `ban` : demi-arête à éviter (la rue de la scène à contresens : il la remonterait
   * pour faire demi-tour plus loin), ou -1.
   */
  function routeTo(ht, sP, ban = -1) {
    routeD = 0;
    if (!(sP >= 0)) return 0; // (NaN compris : la recherche ne finirait jamais)
    const N = G.nodeCount;
    if (!dDist) { dDist = new Float64Array(N).fill(Infinity); dNext = new Int32Array(N).fill(-1); }
    const p = playerPos();
    heapN.length = heapD.length = cN.length = cD.length = cAir.length = cSeen.length = 0;
    const a = hFrom[ht];
    dDist[a] = sP; dNext[a] = ht; touched.push(a); heapPush(a, sP);
    while (heapN.length && cN.length < NODES_MAX) {
      const d0 = heapD[0], n = heapPop();
      if (d0 > dDist[n]) continue;
      const x = G.nx[n], z = G.nz[n];
      cN.push(n); cD.push(d0); cAir.push(p ? Math.hypot(x - p.x, z - p.z) : 1e9); cSeen.push(T.inView(x, z, baseHeightAt(x, z) + G.nodeEle[n]));
      for (let q = outStart[n]; q < outStart[n + 1]; q++) {
        const pe = outList[q] ^ 1;            // demi-arête qui arrive en n
        if (pe === ban || !okRoute(pe) || (jams.size && jammed(pe))) continue;
        const m = hFrom[pe], nd = d0 + hLen[pe];
        if (!(nd <= ROAD_MAX) || nd >= dDist[m]) continue;
        if (dDist[m] === Infinity) touched.push(m);
        dDist[m] = nd; dNext[m] = pe; heapPush(m, nd);
      }
    }
    const pick = pickStart(cD, cAir, cSeen, cN.length, Math.random(), ROAD_MIN, ROAD_MAX);
    let n = 0;
    if (pick >= 0) {
      let node = cN[pick];
      path.length = 0;
      for (let k = 0; k < 200; k++) { const h = dNext[node]; if (h < 0) break; path.push(h); if (h === ht) break; node = hTo[h]; }
      if (path.length && path[path.length - 1] === ht) { n = path.length; routeD = cD[pick]; }
    }
    for (let k = 0; k < touched.length; k++) { dDist[touched[k]] = Infinity; dNext[touched[k]] = -1; }
    touched.length = 0;
    return n;
  }
  const taken = [];
  /**
   * Place sur la demi-arête ht (abscisse voulue sT) : hors des carrefours, derrière une course déjà garée là. Tronçon trop
   * court pour la caisse hors des carrefours : -1 si strict, sinon une place au mieux (dans l'emprise d'un carrefour).
   */
  function spotOn(S, ht, sT, hl, strict) {
    const L = hLen[ht];
    const lo = Math.max(PARK_END - 3, jReach(G, hFrom[ht], ht)) + hl + 0.5, hi = L - Math.max(PARK_END - 3, jReach(G, hTo[ht], ht ^ 1)) - hl - 0.5;
    if (lo > hi && strict) return -1;
    taken.length = 0;
    for (let k = 0; k < slots.length; k++) { const Q = slots[k]; if (Q !== S && Q.pub && Q.ht >> 1 === ht >> 1 && Q.phase !== 'leave') { const q = Q.ht === ht ? Q.sP : L - Q.sP; taken.push(q - Q.hl, q + Q.hl); } } // (sur l'autre bord aussi : deux camions côte à côte barreraient la rue)
    return lo <= hi ? parkAlong(sT, lo, hi, hl, taken, PARK_GAP) : Math.max(Math.min(hl, L / 2), Math.min(L - Math.min(hl, L / 2), sT));
  }
  // ---------------------------------------------------------------- choix de la place
  // Places examinées : la rue de la scène et les rues à WALK_MAX m de marche au plus (par les carrefours : l'équipage tourne
  // le coin). Sur chaque demi-arête roulable, le long du bord droit de la bande roulante — du bord gauche aussi dans une rue à
  // sens unique, si la scène est à gauche — et, si les voitures ne pourraient plus passer, contre la bordure là où personne
  // n'est garé (à CURB_CLEAR m devant et derrière). La moins chère (fleet.spotCost) qui a un itinéraire l'emporte.
  const lim3 = [0, 0], spots = [], eH = [], eD = [], eP = [], seenE = new Set();
  /** Bord de la bande roulante (m, vers la droite de h) pour un véhicule de demi-largeur hw rangé du côté `side`. */
  const bandLat = (h, side, hw) => { bandLimits(G, h, hw, lim3); return side > 0 ? lim3[1] : lim3[0]; };
  /** Véhicule à l'arrêt (hors de la bande : garé) dans la rue de h, à moins de m de l'abscisse s, côté `side` ? */
  function parkedAlong(h, s, m, side) {
    const list = ctx.vehicles.list, n = hFrom[h], x = G.nx[n], z = G.nz[n], W = G.hWidth[h] / 2 + 1.5, y = baseHeightAt(x + hUx[h] * s, z + hUz[h] * s) + G.eleAt(h, s);
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (v.driver != null || !v.pos) continue;
      const dx = v.pos.x - x, dz = v.pos.z - z, a = dx * hUx[h] + dz * hUz[h], l = dx * -hUz[h] + dz * hUx[h];
      if (l * side > 0 && Math.abs(l) < W && Math.abs(a - s) < m + (v.spec && v.spec.length ? v.spec.length : 4) * 0.5 && Math.abs(v.pos.y - y) < LEVEL) return true;
    }
    return false;
  }
  /** Un véhicule vide (voiture du joueur laissée là, épave) encombre-t-il la place (h, s, lat) ou les derniers mètres pour s'y ranger ? */
  function cluttered(h, s, lat, hw, hl) {
    const list = ctx.vehicles.list, n = hFrom[h], x = G.nx[n], z = G.nz[n], off = offOf(h);
    const lo = Math.min(lat, off) - hw - 0.1, hi = Math.max(lat, off) + hw + 0.1, y = baseHeightAt(x + hUx[h] * s, z + hUz[h] * s) + G.eleAt(h, s);
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (v.driver != null || !v.pos) continue;
      const dx = v.pos.x - x, dz = v.pos.z - z, a = dx * hUx[h] + dz * hUz[h] - s;
      if (a < -hl - 18 || a > hl + 6 || Math.abs(v.pos.y - y) > LEVEL) continue;
      const l = dz * hUx[h] - dx * hUz[h], ca = Math.abs(-Math.sin(v.yaw || 0) * hUx[h] - Math.cos(v.yaw || 0) * hUz[h]), sn = Math.sqrt(Math.max(0, 1 - ca * ca));
      const ol = v.spec && v.spec.length ? v.spec.length * 0.5 : 2.2, ow = v.spec && v.spec.width ? v.spec.width * 0.5 : 0.95, fe = ca * ol + sn * ow, le = sn * ol + ca * ow;
      if (l + le > lo && l - le < hi && a + fe > -hl - 12 && a - fe < hl + 1) return true;
    }
    return false;
  }
  /** Les voitures IA passent-elles à côté d'un véhicule de demi-gabarit hw, hl garé en (h, s), centre à lat m de l'axe ? */
  function lets(h, s, lat, hw, hl) {
    const side = lat >= 0 ? 1 : -1, flank = Math.abs(lat) - hw, half = G.hWidth[h] / 2;
    const band = Math.min(half, trafficBandRight(G, side > 0 ? h ^ 1 : h));
    return canPass(flank, band, half, !parkedAlong(h, s, hl + CURB_CLEAR, -side));
  }
  /** Place contre la bordure (côté side) la plus proche de s0 : écrit cS, cLat ; false si aucune. */
  let cS = 0, cLat = 0;
  function curbSpot(S, h, s0, side, hw, hl) {
    const R = G.hWidth[h] / 2 - PARK_CURB_GAP - hw, L = hLen[h];
    if (R <= Math.abs(bandLat(h, side, hw)) + 0.1 || !canPass(R - hw, 0, G.hWidth[h] / 2, true)) return false;
    const lo = Math.max(CURB_START, jReach(G, hFrom[h], h) + hl + 0.5), hi = L - Math.max(PARK_END - 3, jReach(G, hTo[h], h ^ 1)) - hl - 0.5;
    if (lo > hi) return false;
    const w = Math.max(lo, Math.min(hi, s0)), col = ctx.collision;
    for (let k = 0; k < 17; k++) { // de 3 en 3 m, de part et d'autre
      const s = w + (k & 1 ? -1 : 1) * 3 * ((k + 1) >> 1);
      if (s < lo || s > hi || parkedAlong(h, s, hl + CURB_CLEAR, side) || spotOn(S, h, s, hl, true) !== s) continue;
      let hit = false;
      if (col && col.test) for (let a = -hl + hw; a <= hl - hw + 0.01 && !hit; a += hw) { const x = G.pointX(h, s + a, side * R), z = G.pointZ(h, s + a, side * R); hit = col.test(x, z, hw - 0.05, ctx.heightAt(x, z) + 0.5); }
      if (hit) continue;
      cS = s; cLat = side * R;
      return true;
    }
    return false;
  }
  /** Coins de rue entre le tronçon k (exploration) et celui de la scène, du plus proche du véhicule à la scène : out, nombre. */
  function corners(k, out) {
    let n = 0;
    for (let c = k; eP[c] >= 0 && n < VIA_MAX; c = eP[c]) {
      const o = eH[c], q = eH[eP[c]], a = hFrom[o], ax = hUx[o], az = hUz[o]; // o part du nœud commun a, en s'éloignant de la scène
      const sg = hFrom[q] === a ? 1 : -1, bx = hUx[q] * sg, bz = hUz[q] * sg;  // q, depuis ce nœud, vers la scène
      if (ax * bx + az * bz < -0.94) continue;                                  // tout droit : pas de coin
      const wa = G.hWidth[q] / 2 + 1, wb = G.hWidth[o] / 2 + 1;                // angle du trottoir entre les deux rues
      out[2 * n] = G.nx[a] + ax * wa + bx * wb; out[2 * n + 1] = G.nz[a] + az * wa + bz * wb; n++;
    }
    return n;
  }
  /** Grande échelle et chat perché : la nacelle porte de 6,6 à 20,7 m de la tourelle, à l'arrière du camion. reach : point visé. */
  const TURRET = 3.65, REACH_LO = 9, REACH_HI = 16, REACH_TRY = [-6, 6, 11, 15, -11];
  function reachCost(h, sP, lat, o) {
    const d = Math.hypot(G.pointX(h, sP - TURRET, lat) - o.x, G.pointZ(h, sP - TURRET, lat) - o.z);
    return d < REACH_LO ? 8 + (REACH_LO - d) * 5 : d > REACH_HI ? 4 + (d - REACH_HI) * 5 : 0;
  }
  /** Remplit `spots` (triées) pour la scène en (ox, oz), dans la rue de la demi-arête h0 ; reach : chat à atteindre avec la grande échelle. */
  function findSpots(S, h0, ox, oz, hw, hl, reach = null) {
    spots.length = eH.length = eD.length = eP.length = 0; seenE.clear();
    const along = (h) => Math.max(0, Math.min(hLen[h], (ox - G.nx[hFrom[h]]) * hUx[h] + (oz - G.nz[hFrom[h]]) * hUz[h]));
    const sO = along(h0), put = (h, d, from) => { if (seenE.has(h >> 1) || eH.length >= EDGES_MAX) return; seenE.add(h >> 1); eH.push(h); eD.push(d); eP.push(from); };
    put(h0, 0, -1);
    for (let k = 0; k < eH.length; k++) {
      const e = eH[k], d0 = eD[k];
      // voisins : aux deux bouts de la rue de la scène, au bout lointain des autres
      for (let b = k === 0 ? 0 : 1; b < 2; b++) {
        const n = b ? hTo[e] : hFrom[e], d = k === 0 ? (b ? hLen[e] - sO : sO) : d0 + hLen[e];
        if (d < WALK_MAX) for (let q = outStart[n]; q < outStart[n + 1]; q++) if (hKind[outList[q]] !== KIND_PEDESTRIAN) put(outList[q], d, k);
      }
      for (let t = 0; t < 2; t++) {
        const h = e ^ t;
        if (!okRoute(h)) continue;
        const L = hLen[h], one = !hDrive[h ^ 1], s0 = k === 0 ? along(h) : t ? L : 0;
        // côté de la rue où se trouve la scène (dans sa propre rue ou son prolongement ; au-delà d'un coin : sans objet)
        const rl = (ox - G.nx[hFrom[h]]) * -hUz[h] + (oz - G.nz[hFrom[h]]) * hUx[h], par = k === 0 || Math.abs(hUx[h] * hUx[h0] + hUz[h] * hUz[h0]) > 0.9;
        const sc = rl >= 0 ? 1 : -1;
        for (const side of one ? [sc, -sc] : [1]) {
          if (one && side !== sc && side < 0) continue; // sens unique : à gauche seulement si la scène y est
          const wrong = par && side !== sc && G.hWidth[h] > 5, sB = spotOn(S, h, s0, hl, true);
          const add = (sP, lat) => {
            const w = k === 0 ? Math.hypot(G.pointX(h, sP, lat) - ox, G.pointZ(h, sP, lat) - oz) : d0 + (t ? L - sP : sP);
            if (k > 0 && w > WALK_MAX) return;
            const blocks = !lets(h, sP, lat, hw, hl), far = Math.abs(lat) < 0.6; // (au milieu d'une rue étroite : ni bon ni mauvais côté)
            spots.push({ h, s: sP, lat, side, blocks, k, cost: spotCost(w, blocks, wrong && !far, !par) + (cluttered(h, sP, lat, hw, hl) ? CLUTTER : 0) + (reach ? reachCost(h, sP, lat, reach) : 0) });
          };
          if (reach && k === 0) for (const d of REACH_TRY) { const s2 = spotOn(S, h, s0 + d, hl, true); if (s2 >= 0 && s2 !== sB) add(s2, bandLat(h, side, hw)); } // (la tourelle à bonne distance du chat)
          if (sB >= 0) {
            const lat = bandLat(h, side, hw);
            // place encombrée par un véhicule vide : aussi la plus proche qui ne l'est pas, de 6 en 6 m
            if (cluttered(h, sB, lat, hw, hl)) for (let k = 0; k < 8; k++) { const s2 = spotOn(S, h, sB + (k & 1 ? 6 : -6) * ((k >> 1) + 1), hl, true); if (s2 >= 0 && !cluttered(h, s2, lat, hw, hl)) { add(s2, lat); break; } }
            add(sB, lat); if (!spots.length || !spots[spots.length - 1].blocks) continue;
          }
          if (curbSpot(S, h, s0, side, hw, hl)) add(cS, cLat);
        }
      }
    }
    spots.sort((a, b) => a.cost - b.cost);
  }

  /** Envoie un véhicule vers une scène (voir l'en-tête). @returns run | null */
  let fail = '';           // raison du dernier refus (sondes)
  function dispatch(typeId, o) {
    if (!o || !isFinite(o.x) || !isFinite(o.z) || !ctx.vehicles || !ctx.vehicles.spawn) { fail = 'args'; return null; }
    let S = null;
    for (let k = 0; k < slots.length; k++) if (!slots[k].pub) { S = slots[k]; break; }
    if (!S && slots.length < MAX_DISPATCH) { S = newSlot(slots.length); slots.push(S); }
    if (!S) { fail = 'full'; return null; }
    const type = String(typeId || 'pompier_fpt');
    const spec = ALL_VEHICLE_BY_ID[type] || ALL_VEHICLE_BY_ID.citadine;
    const hw = (spec && spec.width ? spec.width : 1.7) * 0.5, hl = (spec && spec.length ? spec.length : 3.7) * 0.5;
    // la rue de la scène, dans le sens qui la laisse à droite
    const ele = isFinite(o.y) ? o.y - baseHeightAt(o.x, o.z) : undefined;
    if (!G.nearest(o.x, o.z, SCENE_R, tmpN, true, 0, 0, ele)) { fail = 'no street'; return null; }
    let ht = tmpN.h, sT = tmpN.s;
    if ((tmpN.lat < 0 || !okRoute(ht)) && okRoute(ht ^ 1)) { ht ^= 1; sT = hLen[ht] - sT; }
    if (!okRoute(ht)) { fail = 'street closed'; return null; }
    // la moins chère des places qui a un itinéraire sans remonter d'abord sa rue à contresens (à défaut : le plus long)
    const evC = type === 'pompier_echelle' && o.eventId != null ? findEvent(o.eventId) : null;
    findSpots(S, ht, o.x, o.z, hw, hl, evC && (evC.kind === 'chat' || evC.kind === 'feu') && evC.fx && isFinite(evC.fx.x) ? evC.fx : null);
    let n = 0, P = null, bestD = 0, bestP = null;
    for (let k = 0; k < spots.length && k < TRY_MAX; k++) {
      const m = routeTo(spots[k].h, spots[k].s, spots[k].h ^ 1);
      if (m && routeD >= ROUTE_OK) { P = spots[k]; n = m; break; }
      if (m && routeD > bestD) { bestD = routeD; bestP = spots[k]; }
    }
    if (!P && bestP) { P = bestP; n = routeTo(P.h, P.s, P.h ^ 1); }
    for (let k = 0; k < spots.length && k < TRY_MAX && !n; k++) { P = spots[k]; n = routeTo(P.h, P.s); } // (demi-tour au bout de la rue)
    if (!n) { // tronçon trop court pour s'y garer hors des carrefours, sans voisin : au mieux
      const s = spotOn(S, ht, sT, hl, false), lat = bandLat(ht, 1, hw);
      P = { h: ht, s, lat, side: 1, blocks: !lets(ht, s, lat, hw, hl), k: 0, cost: 0 };
      n = routeTo(ht, s);
    }
    if (!n) { fail = 'no route'; return null; }
    ht = P.h; const sP = P.s;
    if (!S.drv.planRoute(path, n, ht, sP, P.lat, hl)) { fail = 'plan'; return null; }
    if (!S.drv.launch(type, 'route')) { fail = 'spawn'; return null; }
    fail = '';
    const v = S.drv.run.v;
    const pub = { id: 'sec' + (++dispSerial), eventId: o.eventId != null ? o.eventId : null, typeId: type, vehicle: null, state: 'route' };
    // non énumérable : JSON ou une sonde de page (evaluate) emporteraient par lui toute la scène 3D (7 à 11 s de page figée)
    Object.defineProperty(pub, 'vehicle', { value: v, writable: true, enumerable: false });
    if (evC && ctx.renderer) { try { v.group?.userData?.aerial?.prepare?.(ctx); } catch (e) { console.warn('[traffic] échelle', e); } } // (échelle et pompier prêts avant l'arrivée)
    S.pub = pub; S.phase = 'route'; S.t = 0; S.v = v; S.type = type; S.svc = serviceOf(type) || 'police';
    S.evId = pub.eventId; S.ev = findEvent(S.evId); S.hasEv = S.evId != null; S.finish = false;
    S.sx = o.x; S.sz = o.z; S.sy = isFinite(o.y) ? o.y : ctx.heightAt(o.x, o.z);
    S.ht = ht; S.sP = sP; S.hl = hl; S.key = 'secours:' + pub.id; S.spray = false; S.cones = false; S.lad = 0; S.leap = S.saved = S.noLift = false;
    S.side = P.side; S.blocks = P.blocks; S.viaN = corners(P.k, S.via);
    S.drv.endPoint(S.park); S.drv.run.i = 0;
    hold(S, S.park.x, S.park.y, S.park.z, S.blocks ? ht : -1);
    // course de sonde (sans événement) : la scène est sur le trottoir, au droit de sa place
    if (!S.hasEv) { const k = (hw + 2.6) * S.side; S.viaN = 0; S.sx = S.park.x - hUz[ht] * k; S.sz = S.park.z + hUx[ht] * k; S.sy = S.park.y; }
    dispatched.push(pub);
    return pub;
  }
  /** Réserve la place (aucune voiture garée n'y apparaît) et, si h ≥ 0, barre la rue de h aux voitures IA (cars.reserve). */
  function hold(S, x, y, z, h) { if (cars && cars.reserve) { cars.reserve(S.key, x, y, z, S.hl + CURB_CLEAR + 2, h); S.held = true; } }
  function letGo(S) { if (S.held) { S.held = false; cars.unreserve(S.key); } }
  /** Course finie (véhicule reparti au loin, pris par le joueur ou retiré) : la place se libère. */
  function freeSlot(S) {
    cutSpray(S); lowerLadder(S); letGo(S);
    if (S.cones) { hideCones(S); S.cones = false; }
    if (S.pub) { S.pub.state = 'leaving'; S.pub.vehicle = null; const i = dispatched.indexOf(S.pub); if (i >= 0) dispatched.splice(i, 1); }
    S.pub = null; S.phase = ''; S.v = null; S.ev = null; S.evId = null; S.members.length = 0; S.ht = -1;
  }

  // --- arrivée sur la scène : le véhicule devient libre, l'équipage descend
  function arrive(S) {
    const d = S.drv, r = d.run, v = r.v;
    // posé au niveau de la rue (la hauteur du pilote est lissée) : aucune marche quand la physique prend le relais
    let y = ctx.heightAt(v.pos.x, v.pos.z, v.pos.y + 0.4);
    if (!(Math.abs(y - v.pos.y) < 0.6)) y = v.pos.y;
    d.detach();
    v.setTransform(v.pos.x, v.pos.z, v.yaw, 0, y);
    v.pos.y = y; v.speed = 0;
    if (v.vel) { v.vel.x = 0; v.vel.z = 0; }
    // véhicule normal libre : comme une voiture IA rendue au joueur (cars.ejectDriver) — dynamique, sans conducteur
    v.remote = false; v.driver = null;
    if (v.setControls) v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: false });
    if (v.phys) { v.phys.sleeping = false; v.phys.kinT = -1; }
    if (v.setBeacon) v.setBeacon(true);
    S.phase = 'work'; S.t = 0; S.tickT = 0; S.checkT = 1;
    S.pub.state = 'scene';
    // garé ailleurs que prévu (file, rue barrée) : l'équipage va droit à la scène ; la rue où il est vraiment est barrée au besoin
    if (Math.hypot(v.pos.x - S.park.x, v.pos.z - S.park.z) > 3 && G.nearest(v.pos.x, v.pos.z, 12, tmpN, true, -Math.sin(v.yaw), -Math.cos(v.yaw), v.pos.y - baseHeightAt(v.pos.x, v.pos.z))) {
      if (tmpN.h !== S.ht) S.viaN = 0;
      S.ht = tmpN.h; S.sP = tmpN.s;
      S.blocks = !lets(tmpN.h, tmpN.s, tmpN.lat, v.spec && v.spec.width ? v.spec.width * 0.5 : 0.9, S.hl);
      hold(S, v.pos.x, v.pos.y, v.pos.z, S.blocks ? tmpN.h : -1);
    }
    if (!S.ev) S.ev = findEvent(S.evId);
    spawnCrew(S);
    if (S.svc === 'police') placeCones(S);
    ctx.bus.emit('secours:scene', { run: S.pub, eventId: S.pub.eventId });
  }
  /**
   * Reparti, mais coincé sous les yeux du joueur depuis STILL_END s (rue barrée par une voiture laissée là) : moteur coupé,
   * il reste garé là, véhicule libre (comme « nulle part où repartir ») ; retiré loin, hors champ (cars.loose).
   */
  function leftHere(S) {
    const d = S.drv, v = d.run.v;
    if (!v) { freeSlot(S); return; }
    d.detach();
    v.remote = false; v.driver = null; v.speed = 0;
    if (v.vel) { v.vel.x = 0; v.vel.z = 0; }
    if (v.setControls) v.setControls({ throttle: 0, brake: 0, steer: 0, handbrake: false });
    if (v.phys) { v.phys.sleeping = false; v.phys.kinT = -1; }
    if (v.setBeacon) v.setBeacon(false);
    if (cars && cars.loose && cars.loose.indexOf(v) < 0) cars.loose.push(v);
    freeSlot(S);
  }
  /**
   * En route, barré sous les yeux du joueur par un véhicule vide, trop loin de la scène pour finir à pied : il renonce. Le
   * camion reste garé là (le joueur peut le prendre) et la rue est évitée quelque temps ; bus 'secours:bloque' : l'événement
   * est rendu, events.js rappelle aussitôt un autre véhicule, qui passera ailleurs. Avant, il attendait plus de 2 minutes,
   * sirène hurlante, puis repartait sans avoir rien éteint.
   */
  function giveUp(S) {
    const r = S.drv.run, pub = S.pub, k = r.hl + 4;
    if (G.nearest(r.x + r.dx * k, r.z + r.dz * k, 12, tmpN, true, r.dx, r.dz, r.y - baseHeightAt(r.x, r.z))) jams.set(tmpN.h >> 1, (ctx.time || 0) + JAM_SEC);
    leftHere(S);
    if (pub && pub.eventId != null) ctx.bus.emit('secours:bloque', { run: pub, eventId: pub.eventId });
  }
  /** Repart (événement fini ou trop long) : l'équipage remonte à bord. */
  function finishScene(S) {
    cutSpray(S); if (S.hose && S.hose.active) S.hose.finish(); lowerLadder(S);
    if (S.cones) { hideCones(S); S.cones = false; }
    S.phase = 'board'; S.t = 0;
    for (let k = 0; k < S.members.length; k++) { const m = S.members[k]; doorSpot(S.v, k, tmpP); routeAround(m, S.v, tmpP.x, tmpP.z, m.far ? S : null, true); m.rest = 'idle'; m.task = 0; }
  }
  /** Le joueur est parti avec le véhicule : l'équipage proteste, reste sur place, puis s'éclipse (voir updateCrew). */
  function stolen(S) {
    const v = S.v;
    cutSpray(S); lowerLadder(S);
    if (S.cones) { hideCones(S); S.cones = false; }
    for (let k = 0; k < S.members.length; k++) {
      const m = S.members[k];
      m.owner = null; m.strayT = 0; m.wn = m.wi = 0; m.task = 0; m.rest = 'point';
      if (v && v.pos) m.face = Math.atan2(-(v.pos.x - m.x), -(v.pos.z - m.z));
      m.sayT = 0.3 + k * 2.4; // (l'un après l'autre : deux bulles côte à côte se masquent)
    }
    if (v && cars && cars.loose && cars.loose.indexOf(v) < 0) cars.loose.push(v); // au joueur : retiré loin, une fois abandonné
    freeSlot(S);
  }

  // --- équipage à pied
  const tmpP = { x: 0, y: 0, z: 0 };
  /** Point de descente côté chaussée (gauche) : à l'avant pour k = 0, 1,4 m derrière pour k = 1. */
  function doorSpot(v, k, out) {
    const hw = (v.spec && v.spec.width ? v.spec.width : 1.8) * 0.5, hl = (v.spec && v.spec.length ? v.spec.length : 4) * 0.5;
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), lx = -Math.cos(v.yaw), lz = Math.sin(v.yaw);
    const along = hl * 0.45 - k * 1.4, side = hw + 0.55;
    out.x = v.pos.x + lx * side + fx * along; out.z = v.pos.z + lz * side + fz * along; out.y = v.pos.y;
    return out;
  }
  /**
   * Chemin à pied de m jusqu'à (tx, tz) : en ligne droite, ou par le bout du véhicule le plus proche s'il faut passer de
   * l'autre côté de sa caisse (portières côté chaussée, scène souvent côté trottoir). `S` : par les coins de rue de la course
   * (S.via, véhicule garé dans une rue voisine), dans l'autre sens au retour (`back`).
   */
  function routeAround(m, v, tx, tz, S = null, back = false) {
    m.wn = 0; m.wi = 0;
    const n = S ? S.viaN : 0;
    let x = m.x, z = m.z;
    if (back) for (let k = n - 1; k >= 0; k--) { x = S.via[2 * k]; z = S.via[2 * k + 1]; addWp(m, x, z); }
    pastBody(m, v, x, z, n && !back ? S.via[0] : tx, n && !back ? S.via[1] : tz);
    if (!back) for (let k = 0; k < n; k++) addWp(m, S.via[2 * k], S.via[2 * k + 1]);
    addWp(m, tx, tz);
    let d = 0; x = m.x; z = m.z;
    for (let k = 0; k < m.wn; k++) { d += Math.hypot(m.wp[2 * k] - x, m.wp[2 * k + 1] - z); x = m.wp[2 * k]; z = m.wp[2 * k + 1]; }
    m.left = d;
  }
  function addWp(m, x, z) { if (2 * m.wn + 1 < m.wp.length) { m.wp[2 * m.wn] = x; m.wp[2 * m.wn + 1] = z; m.wn++; } }
  /** Points de passage par le bout de la caisse de v entre (x, z) et (tx, tz), s'ils sont de part et d'autre. */
  function pastBody(m, v, x, z, tx, tz) {
    if (!v || !v.pos) return;
    const hw = (v.spec && v.spec.width ? v.spec.width : 1.8) * 0.5, hl = (v.spec && v.spec.length ? v.spec.length : 4) * 0.5;
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), rx = -fz, rz = fx;
    const al = (x - v.pos.x) * fx + (z - v.pos.z) * fz, la = (x - v.pos.x) * rx + (z - v.pos.z) * rz;
    const bl = (tx - v.pos.x) * fx + (tz - v.pos.z) * fz, lb = (tx - v.pos.x) * rx + (tz - v.pos.z) * rz;
    const W = hw + 0.6, Lh = hl + 0.9;
    if ((la < 0) === (lb < 0) || (Math.abs(al) >= Lh && Math.abs(bl) >= Lh)) return;
    const e = al + bl >= 0 ? Lh : -Lh, l1 = la < 0 ? -W : W, l2 = lb < 0 ? -W : W;
    addWp(m, v.pos.x + fx * e + rx * l1, v.pos.z + fz * e + rz * l1);
    addWp(m, v.pos.x + fx * e + rx * l2, v.pos.z + fz * e + rz * l2);
  }
  // tenues : graines dont la tenue tirée convient, cherchées une fois par service
  const seeds = {};
  function seedsFor(svc) {
    if (seeds[svc]) return seeds[svc];
    const o = OUTFITS[svc], out = [];
    for (let i = 0; i < 600 && out.length < 6; i++) {
      const name = 'secours:' + svc + ':' + i, l = makeLook({ name, color: o.color, outfit: o.outfit, weather: '' });
      if (!DARK.includes(l.colors.bottom)) continue;
      if (o.cap && !DARK.includes(l.colors.hat)) continue;
      if (o.helmet && (l.hair === 'afro' || l.hair === 'chignon' || l.hair === 'long')) continue;
      out.push(name);
    }
    if (!out.length) out.push('secours:' + svc);
    return (seeds[svc] = out);
  }
  function spawnCrew(S) {
    S.members.length = 0;
    if (!ctx.scene || !ctx.THREE) return; // (tests sans rendu : pas d'équipage)
    const v = S.v, o = OUTFITS[S.svc] || OUTFITS.police, names = seedsFor(S.svc);
    const ex = S.ev && isFinite(S.ev.x) ? S.ev.x : S.sx, ez = S.ev && isFinite(S.ev.z) ? S.ev.z : S.sz;
    for (let k = 0; k < 2; k++) {
      let ch = null;
      try { ch = createCharacter(ctx, { color: o.color, outfit: o.outfit, weather: '', name: names[(dispSerial * 2 + k) % names.length] }); } catch (e) { ch = null; }
      if (!ch || !ch.group) continue;
      if (o.helmet) { try { dressFirefighter(ch, names[(dispSerial * 2 + k) % names.length]); } catch (e) { console.warn('[trafic] tenue', e); } }
      ctx.scene.add(ch.group);
      doorSpot(v, k, tmpP);
      const m = { ch, owner: S, k, x: tmpP.x, y: tmpP.y, z: tmpP.z, yaw: v.yaw, face: v.yaw, wp: new Float32Array(16), wn: 0, wi: 0, left: 0, far: false, anim: '', rest: 'idle', task: 0, cyc: k * 1.7, strayT: 0, sayT: -1, svc: S.svc, waveYaw: 0 };
      ch.group.position.set(m.x, m.y, m.z); ch.group.rotation.y = m.yaw;
      ch.setState({ anim: 'idle', speed: 0 }); if (ch.snap) ch.snap();
      crewTarget(S, m, ex, ez);
      S.members.push(m); crew.push(m);
    }
  }
  /** Poste de travail de l'équipier m et son geste (voir l'en-tête), scène en (ex, ez). */
  function crewTarget(S, m, ex, ez) {
    const v = S.v, fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), lx = -Math.cos(v.yaw), lz = Math.sin(v.yaw);
    const hw = (v.spec && v.spec.width ? v.spec.width : 1.8) * 0.5, hl = (v.spec && v.spec.length ? v.spec.length : 4) * 0.5;
    let dx = ex - v.pos.x, dz = ez - v.pos.z, dE = Math.hypot(dx, dz);
    m.far = S.viaN > 0 && !(S.svc === 'police' && m.k === 0); // (au coin de la rue : la scène se rejoint par les trottoirs)
    let bx = v.pos.x, bz = v.pos.z; // d'où l'on arrive sur la scène : le véhicule, ou le dernier coin de rue
    if (m.far) { bx = S.via[2 * S.viaN - 2]; bz = S.via[2 * S.viaN - 1]; dx = ex - bx; dz = ez - bz; dE = Math.hypot(dx, dz); }
    const clear = m.far ? -1 : hw; // (déjà loin de la caisse)
    if (dE < 0.5) { dx = -lx; dz = -lz; dE = 1; } // scène sous le véhicule : côté trottoir
    const ux = dx / dE, uz = dz / dE, px = -uz, pz = ux, reach = Math.min(dE, CREW_REACH);
    let tx, tz;
    if (S.svc === 'police') {
      if (m.k === 0) { // fait circuler : sur la chaussée, derrière le véhicule, face au trafic qui arrive
        tx = v.pos.x - fx * (hl + 7) + lx * 1.2 * S.side; tz = v.pos.z - fz * (hl + 7) + lz * 1.2 * S.side;
        m.face = Math.atan2(fx, fz); m.rest = 'point'; m.task = 3;
      } else { tx = bx + ux * Math.max(clear + 1.2, reach - 1.2); tz = bz + uz * Math.max(clear + 1.2, reach - 1.2); m.face = Math.atan2(-ux, -uz); m.rest = 'idle'; }
    } else if (S.svc === 'vsav') { // penchés sur la personne, de part et d'autre
      const sd = m.k ? -0.85 : 0.85, ax = bx + ux * Math.max(clear + 1, reach), az = bz + uz * Math.max(clear + 1, reach);
      tx = ax + px * sd - ux * 0.2; tz = az + pz * sd - uz * 0.2;
      m.face = Math.atan2(-(ax - tx), -(az - tz)); m.rest = 'idle'; m.task = 2;
    } else { // pompiers : la lance (k = 0) à 2 m de la scène (hors de la caisse), le second 1,6 m derrière lui le long de la rue, tuyau en main
      // (la lance seulement pour un feu, ou une course de sonde : un chat ne se descend pas au jet d'eau — l'échelle
      // aérienne s'en charge, voir work ; l'équipage le guette au pied de l'arbre)
      const fire = !S.hasEv || (S.ev && S.ev.kind === 'feu');
      const d0 = Math.max(clear + 1.4, reach - 2);
      tx = bx + ux * d0; tz = bz + uz * d0;
      if (m.k) { tx -= (m.far ? ux : fx) * 1.6; tz -= (m.far ? uz : fz) * 1.6; m.rest = 'idle'; }
      else { m.rest = 'point'; m.task = fire ? 1 : 0; }
      m.face = Math.atan2(-ux, -uz);
    }
    routeAround(m, v, tx, tz, m.far ? S : null);
  }
  function setAnim(m, a) { if (m.anim !== a) { m.anim = a; m.ch.setState({ anim: a, speed: a === 'walk' ? CREW_V : a === 'run' ? CREW_RUN : 0 }); } }
  /** Avance un équipier (à pied vers son prochain point, puis tourné vers m.face, geste du poste). */
  function stepMember(m, dt, near) {
    const g = m.ch.group;
    if (m.wi < m.wn) {
      const tx = m.wp[m.wi * 2], tz = m.wp[m.wi * 2 + 1], dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz), jog = m.left > JOG, st = (jog ? CREW_RUN : CREW_V) * dt;
      m.left -= st;
      if (d <= st) { m.x = tx; m.z = tz; m.wi++; } else { m.x += dx / d * st; m.z += dz / d * st; }
      if (d > 0.05) { let da = Math.atan2(-dx, -dz) - m.yaw; da -= Math.round(da / (Math.PI * 2)) * Math.PI * 2; m.yaw += da * Math.min(1, dt * 10); }
      const y = ctx.heightAt(m.x, m.z, m.y + 0.5);
      if (Math.abs(y - m.y) < 1.2) m.y = y;
      setAnim(m, m.wi < m.wn ? (jog ? 'run' : 'walk') : m.rest);
    } else {
      m.cyc += dt;
      let face = m.face;
      if (m.task === 3) face += 0.55 * Math.sin(m.cyc * 1.3);                         // fait signe de passer
      let da = face - m.yaw; da -= Math.round(da / (Math.PI * 2)) * Math.PI * 2; m.yaw += da * Math.min(1, dt * 5);
      if (m.task === 2) setAnim(m, (m.cyc % 4) < 2.4 ? 'grab' : 'idle');           // penché sur la personne, par reprises
      else setAnim(m, m.rest);
    }
    g.position.set(m.x, m.y, m.z); g.rotation.y = m.yaw;
    if (near) m.ch.update(dt);
  }
  function disposeMember(m) {
    const i = crew.indexOf(m); if (i >= 0) crew.splice(i, 1);
    try { m.ch.group.removeFromParent(); if (m.ch.dispose) m.ch.dispose(); } catch (e) { /* déjà retiré */ }
  }
  let speech = null;
  function updateCrew(dt) {
    const p = playerPos();
    for (let i = crew.length - 1; i >= 0; i--) {
      const m = crew[i], d = p ? Math.hypot(m.x - p.x, m.z - p.z) : 1e9;
      stepMember(m, dt, d < CREW_NEAR);
      if (m.owner) continue;
      // laissé sans véhicule : il proteste, puis s'éclipse hors champ
      m.strayT += dt;
      if (m.sayT >= 0 && (m.sayT -= dt) < 0) {
        if (!speech && typeof document !== 'undefined' && ctx.THREE && ctx.scene) { try { speech = createSpeech(ctx, 3); } catch (e) { speech = null; } }
        const q = QUIPS[m.svc] || QUIPS.police;
        if (speech && d < 120) speech.say(m.ch.group, q[(Math.random() * q.length) | 0], 'angry');
      }
      if (m.strayT > 3.5 && m.rest === 'point') m.rest = 'idle';
      if ((m.strayT > STRAY_MIN && d > 25 && !T.inView(m.x, m.z, m.y + 1)) || m.strayT > STRAY_MAX || d > 300) disposeMember(m);
    }
  }

  // --- lance, plots
  function cutSpray(S) {
    if (!S.spray) return;
    S.spray = false;
    const ce = ctx.cityEvents;
    try { if (ce && ce.spray) ce.spray(S.key, null, S.to); } catch (e) { /* module événements absent ou remplacé */ }
  }
  /** Gestes du poste (tous les TICK s) : la lance (pompiers) — jet vers event.fx et extinction. */
  function work(S, dt) {
    const ce = ctx.cityEvents, m = S.members[0];
    if (S.svc === 'pompiers' && S.ev && S.ev.kind === 'chat') { cutSpray(S); return; } // (raiseLadder, à chaque image : updateSlot)
    if (byLift(S)) { cutSpray(S); if (m) m.rest = 'idle'; return; } // (la nacelle s'en charge, à chaque image : raiseHose)
    if (!m || m.task !== 1 || m.wi < m.wn || !ce || !ce.spray) { cutSpray(S); return; }
    m.rest = 'point';
    const ev = S.ev, fire = ev && ev.kind === 'feu';
    if (S.hasEv && !fire) { cutSpray(S); return; } // (jet d'eau : un feu seulement)
    if (fire && !(ev.fire > 0)) { cutSpray(S); return; }
    if (ev && ev.fx && isFinite(ev.fx.x)) { S.to.x = ev.fx.x; S.to.y = ev.fx.y; S.to.z = ev.fx.z; }
    else { S.to.x = S.sx; S.to.y = S.sy + 7; S.to.z = S.sz; } // course de sonde : vers le haut de la façade
    // la lance : dans les mains de l'équipier (bras droit tendu), vers sa cible
    const sc = m.ch.scale || 1, fx = -Math.sin(m.yaw), fz = -Math.cos(m.yaw);
    S.from.x = m.x + fx * 0.6 * sc - fz * 0.2 * sc; S.from.y = m.y + 1.33 * sc; S.from.z = m.z + fz * 0.6 * sc + fx * 0.2 * sc;
    m.face = Math.atan2(-(S.to.x - m.x), -(S.to.z - m.z));
    try {
      ce.spray(S.key, S.from, S.to); S.spray = true;
      if (fire && ce.douse) ce.douse(ev.id, DOUSE_PER_SEC * dt);
    } catch (e) { /* module événements en cours de remplacement */ }
  }
  // --- chat perché : la même scène que pour le joueur (vehicles/rescue.js), nacelle de la grande échelle ou échelle à coulisse
  /** Avance le sauvetage, à chaque image ; le chat au sol, l'événement est résolu et l'échelle se range toute seule. */
  function raiseLadder(S, dt) {
    const v = S.v, ev = S.ev, ce = ctx.cityEvents;
    if (!ctx.THREE || !ctx.scene || !v || !v.group || !ev || !ev.fx || !isFinite(ev.fx.x) || ev.state === 'done') return;
    if (S.t < LADDER_WAIT) return; // (l'équipage descend d'abord)
    if (!S.cat) S.cat = createCatRescue(ctx);
    if (!S.lad) { if (S.cat.active || S.saved) return; S.need = (S.cat.begin(v, ev, S.members) === 'nacelle' ? LADDER_SEC : HAND_SEC) * S.cat.pace; }
    const q = Math.min(1, (S.lad || 0) + dt / S.need);
    S.lad = S.leap && q > S.cat.holdK ? Math.max(S.lad, S.cat.holdK) : q;
    S.leap = S.cat.step(S.lad, dt) === 'jump' && S.lad >= S.cat.holdK;
    if (S.lad >= 1) {
      S.saved = true;
      try { if (ce && ce.resolve) ce.resolve(ev.id, 'ai'); } catch (e) { console.warn('[trafic] chat', e); }
      S.cat.finish(); S.lad = 0; S.leap = false;
    }
  }
  /** Feu et grande échelle : arrosé depuis la nacelle (sauf si elle n'a pas la place : lance au sol) ? */
  function byLift(S) { return !S.noLift && !!S.ev && S.ev.kind === 'feu' && !!S.v && !!S.v.group && !!(S.v.group.userData && S.v.group.userData.aerial); }
  /** Avance l'extinction depuis la nacelle, à chaque image : même scène que pour le joueur (vehicles/firelift.js). */
  function raiseHose(S, dt) {
    const ev = S.ev, ce = ctx.cityEvents;
    if (!ctx.THREE || !ctx.scene || !ce || !ce.spray) { S.noLift = true; return; }
    if (S.t < LADDER_WAIT || ev.state === 'done') return;
    if (!S.hose) S.hose = createFireLift(ctx);
    if (!S.hose.active && !S.hose.begin(S.v, ev)) { S.noLift = true; return; }
    S.hose.step(dt, true, S.key);
    if (S.hose.flowing && ce.douse) ce.douse(ev.id, DOUSE_PER_SEC * dt);
  }
  /** Abandon (course finie, camion pris par le joueur) : le chat est rendu à sa branche, l'échelle se range. */
  function lowerLadder(S) { S.lad = 0; S.leap = false; if (S.cat && S.cat.active) S.cat.cancel(false); if (S.hose && S.hose.active) S.hose.cancel(false); }
  let cones = null;
  const coneMx = [];
  function conesMesh() {
    if (cones || !ctx.THREE || !ctx.scene) return cones;
    const THREE = ctx.THREE;
    const geo = new THREE.ConeGeometry(0.16, 0.55, 10, 1);
    geo.translate(0, 0.275, 0);
    const mat = new THREE.MeshStandardMaterial({ color: '#ff6a13', roughness: 0.6, metalness: 0 });
    cones = new THREE.InstancedMesh(geo, mat, MAX_DISPATCH * CONES);
    cones.name = 'secours:plots'; cones.frustumCulled = false; cones.castShadow = false; cones.receiveShadow = false;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAX_DISPATCH * CONES; i++) cones.setMatrixAt(i, zero);
    cones.userData.zero = zero; cones.userData.m = new THREE.Matrix4();
    ctx.scene.add(cones);
    return cones;
  }
  /** Plots en biseau derrière le véhicule de police (du bord droit de sa caisse vers la chaussée). */
  function placeCones(S) {
    const mesh = conesMesh();
    if (!mesh) return;
    const v = S.v, fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), lx = -Math.cos(v.yaw), lz = Math.sin(v.yaw);
    const hw = (v.spec && v.spec.width ? v.spec.width : 1.8) * 0.5, hl = (v.spec && v.spec.length ? v.spec.length : 4) * 0.5, M = mesh.userData.m;
    for (let c = 0; c < CONES; c++) {
      const back = hl + 2 + c * 2.6, side = (-hw * 0.6 + (hw * 1.6 + 0.5) * (c / (CONES - 1))) * S.side;
      const x = v.pos.x - fx * back + lx * side, z = v.pos.z - fz * back + lz * side, y = ctx.heightAt(x, z, v.pos.y + 0.4);
      M.makeTranslation(x, Math.abs(y - v.pos.y) < 1.2 ? y : v.pos.y, z);
      mesh.setMatrixAt(S.k * CONES + c, M);
    }
    mesh.instanceMatrix.needsUpdate = true;
    S.cones = true;
  }
  function hideCones(S) {
    if (!cones) return;
    for (let c = 0; c < CONES; c++) cones.setMatrixAt(S.k * CONES + c, cones.userData.zero);
    cones.instanceMatrix.needsUpdate = true;
  }

  /** Une course, à chaque image. */
  function updateSlot(S, dt) {
    const d = S.drv, r = d.run;
    S.t += dt;
    if (S.phase === 'route' || S.phase === 'leave') {
      if (r.on) d.drive(dt);
      if (S.held && S.phase === 'leave' && Math.hypot(r.x - S.park.x, r.z - S.park.z) > OPEN_R) letGo(S); // la rue est rouverte
      if (!r.on) { freeSlot(S); return; } // reparti au loin (ou retiré par un autre module)
      if (S.phase === 'route') {
        if (S.finish && r.mode === 'route') { d.divert(); letGo(S); S.phase = 'leave'; S.pub.state = 'leaving'; return; }
        if (r.arrived) { arrive(S); return; }
        // bloqué trop longtemps (rue barrée) ou route interminable : posé sur sa place quand personne ne regarde
        if ((S.t > ROUTE_MAX || (r.still && r.stuckT > STILL_END)) && !r.seen && !T.inView(S.park.x, S.park.z, S.park.y)) { d.snapEnd(); arrive(S); return; }
        // bloqué sous les yeux du joueur (voiture laissée dans une rue à une voie, joueur planté sur la chaussée) près de
        // la scène : il se gare là, l'équipage finit à pied — avant, il attendait des minutes, caméra du joueur dans sa cabine
        if (r.seen && r.speed < 0.5 && r.stuckT > BLOCK_PARK) { if (Math.hypot(r.x - S.sx, r.z - S.sz) < BLOCK_PARK_R) arrive(S); else if (r.still) giveUp(S); }
      } else if (r.mode === 'leave' && r.seen && r.speed < 0.5 && r.stuckT > STILL_END) leftHere(S); // reparti mais coincé sous les yeux
      return;
    }
    const v = S.v;
    // le véhicule garé : pris par le joueur (ou retiré par un autre module)
    if ((S.checkT -= dt) <= 0) { S.checkT = 1; const list = ctx.vehicles.list; if (list && list.indexOf(v) < 0) { for (const m of S.members) { m.owner = null; m.strayT = STRAY_MIN; } freeSlot(S); return; } }
    if (v.driver != null) { stolen(S); return; }
    if (S.phase === 'work') {
      if (!S.finish && S.hasEv && ctx.cityEvents && (S.t % 2) < dt) { const ev = findEvent(S.evId); if (ev) S.ev = ev; else if (S.t > 5) S.finish = true; } // événement disparu sans bus
      if (S.ev && S.ev.state === 'done') S.finish = true;
      if (S.finish || S.t > sceneLimit(S.hasEv)) { finishScene(S); return; }
      if (S.svc === 'pompiers' && S.ev && S.ev.kind === 'chat') raiseLadder(S, dt);
      else if (byLift(S)) raiseHose(S, dt);
      if ((S.tickT -= dt) <= 0) { S.tickT = TICK; work(S, TICK); }
    } else if (S.phase === 'board') {
      let aboard = true;
      for (let k = 0; k < S.members.length; k++) if (S.members[k].wi < S.members[k].wn) aboard = false;
      if (!aboard && S.t < BOARD_MAX) return;
      // la grande échelle finit de se replier avant le départ
      const ae = v.group && v.group.userData ? v.group.userData.aerial : null;
      if (ae && ae.active && S.t < BOARD_MAX) { ae.release(false); return; }
      for (let k = 0; k < S.members.length; k++) disposeMember(S.members[k]);
      S.members.length = 0;
      if (d.depart(v, S.type)) { S.phase = 'leave'; S.pub.state = 'leaving'; }
      else { if (cars && cars.loose && cars.loose.indexOf(v) < 0) cars.loose.push(v); freeSlot(S); } // nulle part où repartir : laissé là
    }
  }

  // --- sonde : ?dispatch=<typeId> (une course vers un point à 60 m devant le joueur, ~3 s après l'entrée)
  const probeType = ctx.params && ctx.params.get ? ctx.params.get('dispatch') : null;
  let probeT = probeType && probeType !== '0' ? 3 : Infinity, probeTries = 0;
  /** Course de sonde vers (x, z), ou vers un point à `ahead` m devant le joueur. */
  function probe(typeId, x, z, eventId, ahead = 60) {
    if (!isFinite(x) || !isFinite(z)) {
      const p = playerPos(), pl = ctx.player;
      if (!p) return null;
      const yaw = pl && pl.mode === 'vehicle' && pl.vehicle ? pl.vehicle.yaw : pl && isFinite(pl.yaw) ? pl.yaw : 0;
      x = p.x - Math.sin(yaw) * ahead; z = p.z - Math.cos(yaw) * ahead;
    }
    return dispatch(typeId || 'pompier_fpt', { x, z, eventId: eventId != null ? eventId : null });
  }

  function update(dt) {
    clock += dt;
    for (let k = 0; k < slots.length; k++) { if (slots[k].cat) slots[k].cat.update(dt); if (slots[k].hose) slots[k].hose.update(dt); } // échelles : rangement
    for (let k = 0; k < slots.length; k++) if (slots[k].pub) updateSlot(slots[k], dt);
    if (crew.length) updateCrew(dt);
    if (speech && speech.count) speech.update(dt);
    if (playing && probeT !== Infinity && (probeT -= dt) <= 0) probeT = probe(probeType === '1' ? null : probeType) || ++probeTries > 5 ? Infinity : 3;
    // intervention d'ambiance
    if (run.on) { amb.drive(dt); return; }
    if (!playing || next === Infinity) return;
    // pas pendant une poursuite (ni dans les 20 s qui suivent)
    if (police && police.active) { calm = AFTER_CHASE; return; }
    if (calm > 0) { calm -= dt; return; }
    if ((next -= dt) > 0) return;
    if (amb.start(forced)) next = secoursDelay(Math.random(), ctx.quality);
    else next = 5; // aucun départ possible ici (pas de rue alentour…) : nouvel essai dans 5 s
  }

  /** Véhicule à sirène le plus proche du joueur (ambiance, courses en route). */
  function sirenVehicle() {
    const p = playerPos();
    let best = run.on && run.mode === 'amb' ? run.v : null, bd = best && p ? Math.hypot(best.pos.x - p.x, best.pos.z - p.z) : 1e9;
    for (let k = 0; k < slots.length; k++) {
      const S = slots[k], r = S.drv.run;
      if (S.phase !== 'route' || !r.on || !r.v || r.mode !== 'route') continue;
      const dd = p ? Math.hypot(r.v.pos.x - p.x, r.v.pos.z - p.z) : 1e9;
      if (!best || dd < bd) { best = r.v; bd = dd; }
    }
    return best;
  }

  const api = {
    /** Intervention d'ambiance tout de suite (type imposé ou tiré au sort). @returns {boolean} */
    trigger(typeId) { if (run.on) amb.end(); return amb.start(typeId || forced || null); },
    stop() { if (run.on) amb.end(); },
    get active() { return run.on; },
    get vehicle() { return sirenVehicle(); },
    get type() { return run.on ? run.type : ''; },
    get next() { return next; },
    get runs() { return runs; },
    dispatch,
    get dispatched() { return dispatched; },
  };
  return {
    api, update, probe,
    dispose() {
      if (run.on) amb.end();
      for (const S of slots) { if (S.drv.run.on) S.drv.end(); else if (S.v && S.phase !== 'leave' && ctx.vehicles) { try { ctx.vehicles.remove(S.v); } catch (e) { /* déjà retiré */ } } freeSlot(S); }
      while (crew.length) disposeMember(crew[crew.length - 1]);
      if (cones) { cones.removeFromParent(); cones.geometry.dispose(); cones.material.dispose(); cones = null; }
      for (const S of slots) { if (S.cat) { S.cat.dispose(); S.cat = null; } if (S.hose) { S.hose.dispose(); S.hose = null; } }
      if (speech) { speech.dispose(); speech = null; }
    },
    _debug: { run, get points() { return amb.points; }, get sPass() { return amb.sPass; }, slots, crew, get clock() { return clock; }, get fail() { return fail; } },
  };
}
