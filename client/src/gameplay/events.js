// Événements de la ville (lot A, « Il se passe des choses dans la ville ») : un directeur lance de petits événements
// autour du joueur — feu à une fenêtre, accrochage, chat perché, malaise, voleur en fuite, concert de rue — posés sur la
// carte réelle, mis en scène (eventsfx.js), annoncés à la radio et sur les cartes, puis traités par le joueur (lot D)
// ou par les secours IA (lot B, ctx.traffic.secours.dispatch).
//
// Contrat (docs/ARCHITECTURE.md, « Événements de la ville ») : ctx.cityEvents = {
//   list                          tableau VIVANT des événements en cours (un événement 'done' y reste OUTRO s, puis sort)
//   spawn(kind?, near?{x,z}) -> event|null   type tiré au sort si absent ; près de `near` (35–140 m) sinon à 120–450 m du joueur
//   nearest(service, x, z, maxD?) -> event|null   seulement les événements 'open' de ce service
//   claim(id, who) -> bool        'open' -> 'claimed' (who = 'player' | 'ai')
//   resolve(id, who)              -> 'done' (bulles de fin, rangement en douceur)
//   douse(id, amount)             feu : fire -= amount ; resolve automatique à 0 (par celui qui l'a réclamé)
//   spray(key, from|null, to, force?)  jet d'eau visible entre deux points ; from null coupe le jet 'key'
//   release(id) -> bool           (intégration, hors contrat d'origine) 'claimed' -> 'open' : voir release()
//   board(id, to{x,z}, sec?) -> bool   (hors contrat, lot D) la personne prise en charge (malaise, blessé léger d'un
//                                 accident) se lève et marche jusqu'à (x, z), l'arrière de l'ambulance du joueur, en ~sec s,
//                                 puis disparaît (« à bord ») ; à 'done', les autres disent « Bon courage ! », pas « Ça va mieux »
//   holdCat(id, pose{x, y, z, yaw}|null) -> 'jump'|'held'|null   (grande échelle) chat perché : au premier appel il saute de
//                                 sa branche dans la nacelle (pose : son plancher, à rappeler à chaque image), puis s'y assoit et
//                                 la suit ; null : relâché, il retourne à sa branche. Rend null si l'événement est inconnu, fini,
//                                 ou le chat pas encore construit. resolve() pendant qu'il est tenu : il saute de la nacelle au sol
// }
// event = { id: 'ev<n>', kind, label, x, y, z (trottoir au pied de la scène), fx: {x, y, z} (point visé par la lance),
//           service: 'pompiers'|'vsav'|'police'|null, state: 'open'|'claimed'|'done', claimedBy: null|'player'|'ai',
//           t0 (ctx.time), fire: 0..1 (feu), getaway: véhicule|null (fuyard ; x, z suivent la voiture) }
// Bus : 'city:event' { ev: 'start'|'claim'|'done'|'end'|'release', event } ('end' : disparu sans être traité, délai
//   dépassé ou concert terminé ; 'release' : réclamation rendue). Écoute 'player:enterVehicle' : monter dans le véhicule
//   des secours IA garé sur la scène rend l'événement au joueur. Écoute 'secours:scene' { run, eventId } : 40 s après
//   l'arrivée des secours IA, un événement encore ouvert est résolu ('ai').
// Directeur : toutes les 40 à 90 s de jeu (× 1,5 en qualité basse), tant qu'il y a moins de 3 événements en cours ; durée
//   de vie 3 à 4 min sans intervention. Sans réclamation du joueur, les secours IA sont appelés après 20 à 40 s.
// Sondes : ?events=now (premier événement 3 s après l'entrée, près du joueur), ?events=<kind> (idem, type imposé, et pour
//   les suivants), ?events=0 (aucun) ; window.__mz.event(kind?) -> event (près du joueur, tout de suite).
import { baseHeightAt } from '@shared/terrain.js';
import { createCharacter } from '../player/index.js';
import { wheelFor, playGuitar, sitGround, kneelBy, MUSICIAN } from '../player/acting.js';
import { createSpeech } from '../traffic/speech.js';
import { applyDamage } from '../vehicles/damage.js';
import { KIND_PEDESTRIAN, KIND_QUAY, F_TUNNEL, F_BRIDGE, F_ELEV, F_SERVICE, F_NOAI, F_UTURN, F_FAST } from '../traffic/graph.js';
import { createEventsFx } from './eventsfx.js';
import { fireLook, fireStep, TALL_FIRE } from './firepure.js';
import { catPath, coatOf, leapAt, leapTime, PERCH, trunkR, yawOf } from './cat.js';
import { heOf, layoutOf, shopBays } from '../world/facade.js';

export const KINDS = ['feu', 'accident', 'chat', 'malaise', 'fuyard', 'concert'];
const WEIGHTS = { feu: 3, accident: 2.5, chat: 2, malaise: 2, fuyard: 1.3, concert: 1.6 };
const MAX_LIVE = 3;                    // événements en cours au plus
const R_MIN = 120, R_MAX = 450;        // directeur : distance au joueur (m)
const NEAR_MIN = 35, NEAR_MAX = 140;   // spawn(kind, near) et sondes
const SEP = 90;                        // m entre deux événements
const AI_MIN = 20, AI_MAX = 40;        // s avant d'appeler les secours IA
const AI_RETRY = 10, AI_TRIES = 3;     // dispatch refusé : nouvel essai
const SCENE_MAX = 40;                  // s sur place (secours IA) avant de résoudre soi-même
const AI_LOST = 150;                   // s après la réclamation IA sans arrivée sur place : résolu quand même
const TOAST_R = 600, TOAST_GAP = 45;   // annonce radio : rayon (m) et écart minimal (s)
const FAR_DROP = 1100;                 // m : un événement trop loin du joueur (et pas à lui) s'efface
const OUTRO = 10;                      // s : un événement terminé reste dans la liste (bulles de fin)
const LEAVE_MAX = 45;                  // s : rangement de la scène au plus tard (sinon dès qu'elle est hors champ ou loin)
const NEAR_BUILD = 190, NEAR_DROP = 300; // m (caméra) : personnages et accessoires construits / retirés
const TALK_R = 70;                     // m (caméra) : bulles
const UPDATE_R = 95;                   // m (caméra) : animation des personnages
const FIRE_GROW = 90;                  // s pour qu'un feu passe de 0,6 à 1 sans intervention
const SHOVE_MAX = 6;        // s : au plus, une voiture accidentée percutée reste livrée à la physique
const SOOT_LIFE = 240, SOOT_FADE = 25, SOOT_MAX = 6; // s de suie visible après un feu, s d'effacement, murs noircis au plus
const WET_LIFE = 100;                  // s : le mur arrosé sèche
const FIRE_FLARE = 0.035, FLARE_TO = 0.95; // par s : le joueur arrive, le feu reprend de la force jusqu'à ce qu'il l'arrose
const GETAWAY_LIFE = 120;              // s : le voleur disparaît s'il n'est pas rattrapé (compté depuis l'appel accepté par le joueur)
const GETAWAY_HOLD = 60;               // m : tant que le joueur le talonne d'aussi près, il ne s'échappe pas, délai dépassé ou non
const PLAYER_LIFE = 300;               // s de vie au moins une fois réclamé par le joueur
const AI_RETAKE = 60;                  // s : événement rendu (release) — les secours IA ne sont rappelés qu'après ce délai
const AI_AGAIN = 3;                    // s : véhicule des secours IA barré en route — rappel d'un autre
const LOST_SEEN = 220;                 // m (caméra) : secours IA jamais arrivés (AI_LOST) — en deçà, l'événement est rendu, pas « traité »
const BOARD_V = 1.3, BOARD_MAX = 8;    // m/s (au moins) et s au plus : la personne prise en charge monte dans l'ambulance
const LEAF_R = 4.2, LEAF_Y = 10.2, LEAF_H = 5.2; // m : houppier d'un arbre à l'échelle 1 (world/vegetation.js) : rayon, hauteur du centre, demi-hauteur
const CAT_JUMP = 0.8, CAT_WIND = 0.2;    // s : saut du chat vers la nacelle, dont l'élan sur place
const CAT_LOST = 1.5;                  // s : nacelle qui ne rappelle plus holdCat — le chat retourne à sa branche
const CAT_STAY = 14;                   // s : au plus, une scène terminée reste pour le chat que l'on regarde encore
const FUYARD_BLOCK = 110;              // m devant le voleur : barrage de police (secours IA), le voleur s'y arrête
const FUYARD_STOP = 4;                 // s après l'arrivée de la police au barrage : voleur arrêté ('done' par 'ai')

// ------------------------------------------------------------------ fonctions pures (testées : events.test.js)
const TITLES = { feu: 'Incendie', accident: 'Accident', chat: 'Chat coincé', malaise: 'Malaise', fuyard: 'Voleur en fuite', concert: 'Concert de rue' };
const COMMA = { chat: true, concert: true };
const STREET_TYPE = /^(rue|ruelle|avenue|boulevard|place|placette|quai|allée|allées|impasse|chemin|route|cours|passage|square|villa|rond-point|promenade|esplanade|port|pont|cité|sentier|voie|galerie|parvis|carrefour|faubourg|grande rue|petite rue|montée|descente|côte|sente|hameau|mail|avenue de|square de)\b/i;
/** « Rue Lepic » -> « rue Lepic » ; nom sans type de voie -> « — Nom » ; rien -> ''. */
export function streetPhrase(name) {
  const n = typeof name === 'string' ? name.trim() : '';
  if (!n) return '';
  if (STREET_TYPE.test(n)) return n.charAt(0).toLowerCase() + n.slice(1);
  return '— ' + n;
}
/** Libellé d'un événement : « Incendie rue Lepic », « Chat coincé, rue Lepic », « Malaise dans le quartier ». */
export function eventLabel(kind, phrase) {
  const t = TITLES[kind] || 'Événement';
  if (!phrase) return t + ' dans le quartier';
  if (phrase.startsWith('— ')) return t + ' ' + phrase;
  return t + (COMMA[kind] ? ', ' : ' ') + phrase;
}
/** Annonce radio : « Radio : incendie rue Lepic ». */
export const radioText = (label) => 'Radio : ' + (label ? label.charAt(0).toLowerCase() + label.slice(1) : 'événement');
/** Type tiré au sort (r dans [0, 1[), pondéré ; `skip` (facultatif) : type à éviter. */
export function pickKind(r, skip) {
  let tot = 0;
  for (const k of KINDS) if (k !== skip) tot += WEIGHTS[k];
  let x = r * tot;
  for (const k of KINDS) { if (k === skip) continue; x -= WEIGHTS[k]; if (x < 0) return k; }
  return KINDS.find((k) => k !== skip) || KINDS[0];
}
/** Délai avant le prochain événement (s) : 40 à 90, × 1,5 en qualité basse. */
export const nextDelay = (r, quality) => (40 + 50 * Math.max(0, Math.min(1, r))) * (quality === 'low' ? 1.5 : 1);
/** Durée de vie sans intervention (s) : 3 à 4 min. */
export const lifeOf = (r) => 180 + 60 * Math.max(0, Math.min(1, r));
/** Service attendu : feu et chat -> pompiers, malaise -> vsav, accident -> vsav ou police, fuyard -> police, concert -> null. */
export function serviceOf(kind, r = 0) {
  switch (kind) {
    case 'feu': case 'chat': return 'pompiers';
    case 'malaise': return 'vsav';
    case 'accident': return r < 0.55 ? 'vsav' : 'police';
    case 'fuyard': return 'police';
    default: return null;
  }
}
/** Véhicule de secours IA à envoyer (catalogue shared/catalog.js) ; tall : hauteur du feu (m) — en hauteur, la grande échelle. */
export function dispatchType(kind, service, tall = 0) {
  if (service === 'pompiers') return kind === 'chat' || (kind === 'feu' && tall >= TALL_FIRE) ? 'pompier_echelle' : 'pompier_fpt';
  if (service === 'vsav') return 'pompier_vsav';
  if (service === 'police') return 'police_patrouille';
  return null;
}
/** Événement 'open' du service le plus proche de (x, z), à moins de maxD. */
export function nearestOpen(list, service, x, z, maxD = Infinity) {
  let best = null, bd = maxD * maxD;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e.state !== 'open' || e.service !== service) continue;
    const d = (e.x - x) ** 2 + (e.z - z) ** 2;
    if (d <= bd) { bd = d; best = e; }
  }
  return best;
}
/** Annonce radio permise ? (événement à moins de 600 m, dernière annonce il y a 45 s au moins) */
export const canAnnounce = (dist, now, last) => dist < TOAST_R && (!(last > -Infinity) || now - last >= TOAST_GAP);
/** Cap (yaw) pour regarder de (x, z) vers (tx, tz) : avant = (-sin yaw, -cos yaw). */
export const yawTo = (x, z, tx, tz) => Math.atan2(-(tx - x), -(tz - z));

/**
 * Fenêtres dessinées d'une face d'immeuble (miroir de mzLayout et du fragment d'étage, world/facade.js) : largeur L de la
 * face, hauteur h des données, style brut -> { rdc, nF, fH, nB (baies), bw (pas), hw, hh (demi-baie), cy (centre de la baie
 * au-dessus du plancher), he (égout) }. Baie k : (k + 0,5)·bw depuis le bord ; étage i : rdc + i·fH + cy depuis la base.
 */
export function windowGrid(L, h, styleRaw) {
  const he = heOf(h, styleRaw), { rdc, nF, fH } = layoutOf(he, styleRaw), house = styleRaw > 5.5 && (styleRaw < 6.5 || styleRaw > 8.5);
  const st = styleRaw > 4.5 ? (styleRaw < 5.5 ? 1 : house ? 2 : 4) : styleRaw, nS = shopBays(L, styleRaw);
  const nB = house ? (L < 3 ? 1 : nS) : L < 3.4 ? 1 : nS * 2, bw = Math.max(L, 0.01) / nB;
  const hw = st > 2.5 ? Math.min(1.05, bw * 0.36) : Math.min(0.62, bw * 0.27), y0 = st > 2.5 ? 0.95 : 0.26, y1 = fH - (st > 2.5 ? 0.5 : 0.62);
  return { rdc, nF, fH, nB, bw, hw, hh: Math.max(0.4, (y1 - y0) / 2), cy: (y0 + y1) / 2, he };
}
/** Intensité du feu à la fenêtre n (0 : la première ; 1, 2 : les voisines, prises quand le feu grandit). */
export const windowFire = (n, fire) => (n === 0 ? fire : fire * Math.max(0, Math.min(1, (fire - (n === 1 ? 0.68 : 0.84)) / 0.12)));

// Voleur et piétons : demi-largeur de sa voiture plus celle d'un passant, marge où il s'arrête, marge où il passe au pas,
// et écarts permis vers la rue (gauche) et vers le trottoir (droite), en m.
const PED_W = 1.2, PED_STOP = 0.25, PED_SLOW = 0.95, OFF_L = 0.75, OFF_R = 0.3, PED_LOOK = 34, PED_CRAWL = 4.5;
const PARK_W = 2, PARK_OFF = 1.7; // voiture garée : écart entre axes pour passer, déport maximal (m)
const _pp = { along: 0, lat: 0 };
/** Point (x, z) vu de l'itinéraire R (à partir de R.s, sur PED_LOOK m) : distance à parcourir et écart latéral (> 0 à droite). */
export function alongPath(R, x, z, out) {
  let best = 1e9;
  out.along = -1; out.lat = 1e9;
  for (let j = R.i; j < R.pN - 1 && R.pS[j] < R.s + PED_LOOK; j++) {
    const ax = R.pX[j], az = R.pZ[j], ux = R.pX[j + 1] - ax, uz = R.pZ[j + 1] - az, l = Math.hypot(ux, uz);
    if (l < 1e-3) continue;
    const raw = ((x - ax) * ux + (z - az) * uz) / l, t = j === R.i ? Math.min(l, raw) : Math.max(0, Math.min(l, raw)); // (derrière lui : négatif)
    const ex = x - ax - ux / l * t, ez = z - az - uz / l * t, d = Math.hypot(ex, ez);
    if (d < best) { best = d; out.along = R.pS[j] + t - R.s; out.lat = (ex * -uz + ez * ux) >= 0 ? d : -d; }
  }
  return out;
}
/**
 * Conduite du voleur parmi les piétons, trottoirs et sorties de virage compris (ils ne le voient pas venir : c'est à lui de
 * les éviter). Met à jour R.off, l'écart de la voiture par rapport à son itinéraire, et retourne la vitesse à ne pas dépasser.
 * leftFree : personne en face ni à côté sur sa gauche ; park : écart à gauche (m) qu'exige une voiture garée. Aucune allocation.
 */
export function dodgePeds(R, peds, leftFree, dt, park = 0) {
  let vt = 1e9, wantL = 0, wantR = 0;
  if (R.off === undefined) { R.off = 0; R.offV = 0; }
  if (peds) for (let k = 0; k < peds.length; k++) {
    const q = peds[k];
    if (!q.active) continue;
    const dx = q.x - R.x, dz = q.z - R.z;
    if (dx * dx + dz * dz > PED_LOOK * PED_LOOK) continue;
    const a = alongPath(R, q.x, q.z, _pp), along = a.along;
    let lat = a.lat, cross = false; // cross : il coupe l'itinéraire (on freine, on ne s'écarte pas : ce serait du côté où il va)
    if (along < -3.2 || lat > 5 || lat < -5) continue;
    // où sera-t-il quand la voiture arrivera à sa hauteur ?
    const sp = q.idle ? 0 : q.cur || 0;
    if (sp > 0 && along > 0) {
      const tta = Math.min(1.8, along / Math.max(R.speed, 4));
      const b = alongPath(R, q.x - Math.sin(q.yaw) * sp * tta, q.z - Math.cos(q.yaw) * sp * tta, _pp).lat;
      const near = lat * b < 0 ? 0 : Math.abs(b) < Math.abs(lat) ? b : lat;
      cross = Math.abs(b - lat) > 0.6;
      lat = near;
    }
    const need = PED_W + PED_SLOW - Math.abs(lat);
    if (need > 0 && along < 24 && !cross) { if (lat >= 0) wantL = Math.max(wantL, need); else wantR = Math.max(wantR, need); }
    if (along < 0.3) continue; // déjà à côté : on garde l'écart, freiner n'y changerait rien
    const free = Math.abs(lat - R.off) - PED_W, gap = Math.max(0, along - 2.9);
    if (free < PED_STOP && !(R.stuck > 3 && free > -0.3 && !q.onRoad)) vt = Math.min(vt, gap <= 0.6 ? 0 : Math.sqrt(2 * 5 * (gap - 0.6)));
    else if (free < PED_SLOW) vt = Math.min(vt, Math.sqrt(PED_CRAWL * PED_CRAWL + 2 * 5 * gap));
  }
  // un passant de chaque côté : tout droit, au pas
  let goal = 0;
  if (R.off < -0.25) leftFree = true; // écart engagé : on ne se rabat pas sur celui qu'on dépasse
  if (park > 0) goal = leftFree ? -park : 0;
  else if (wantL > 0 && wantR > 0) goal = 0;
  else if (wantL > 0) goal = leftFree ? -Math.min(OFF_L, wantL) : 0;
  else if (wantR > 0) goal = Math.min(OFF_R, wantR);
  const lim = Math.min(1.5, R.speed * 0.22) * dt, step = Math.max(-lim, Math.min(lim, goal - R.off));
  R.off += step; R.offV = dt > 0 ? step / dt : 0;
  return vt;
}

const runnable = (Gr, o) => !!Gr.hDrive[o] && Gr.hKind[o] !== KIND_PEDESTRIAN && !(Gr.hFlag[o] & (F_NOAI | F_UTURN | F_SERVICE));
const liveCache = new WeakMap(); // graphe -> Uint8Array
/**
 * Demi-arêtes d'où une fuite peut continuer sans fin : on retire de proche en proche celles qui ne mènent qu'à un cul-de-sac
 * (impasse, rue qui finit sur une voie piétonne ou de desserte, bord de la carte). Avant, le voleur s'y engageait et
 * s'arrêtait au bout, immobile jusqu'à la fin de la poursuite. Calculé une fois par ville, à la première fuite.
 */
export function liveEdges(Gr) {
  let live = liveCache.get(Gr);
  if (live) return live;
  const { hTo, hFrom, outStart, outList } = Gr, H = hTo.length, out = new Int32Array(H), dead = [];
  live = new Uint8Array(H);
  for (let h = 0; h < H; h++) if (runnable(Gr, h)) live[h] = 1;
  for (let h = 0; h < H; h++) {
    if (!live[h]) continue;
    for (let q = outStart[hTo[h]]; q < outStart[hTo[h] + 1]; q++) { const o = outList[q]; if (o !== (h ^ 1) && live[o]) out[h]++; }
  }
  for (let h = 0; h < H; h++) if (live[h] && !out[h]) { live[h] = 0; dead.push(h); }
  while (dead.length) {
    const o = dead.pop(), n = hFrom[o];
    for (let q = outStart[n]; q < outStart[n + 1]; q++) { const p = outList[q] ^ 1; if (p !== (o ^ 1) && live[p] && --out[p] === 0) { live[p] = 0; dead.push(p); } }
  }
  liveCache.set(Gr, live);
  return live;
}
const cand = [], wts = [];
/**
 * Rue suivante du voleur après la demi-arête h : tout droit de préférence, et loin du joueur p. Jamais vers une impasse s'il
 * a le choix ; au fond d'une impasse, il fait demi-tour. -1 : aucune issue. r : tirage 0..1.
 */
export function nextRun(Gr, h, p, r) {
  const { hTo, hUx, hUz, outStart, outList, nx, nz, hDrive } = Gr, n = hTo[h], live = liveEdges(Gr);
  const ox = p ? nx[n] - p.x : 0, oz = p ? nz[n] - p.z : 0, ol = Math.hypot(ox, oz) || 1;
  for (let pass = 0; pass < 3; pass++) { // 0 : rues qui continuent ; 1 : impasses ; 2 : dessertes, demi-tours
    if (pass === 1 && live[h ^ 1]) return h ^ 1; // (plutôt revenir sur ses pas que s'enfermer)
    cand.length = 0; wts.length = 0;
    let tot = 0;
    for (let q = outStart[n]; q < outStart[n + 1]; q++) {
      const o = outList[q];
      if (o === (h ^ 1) || !(pass === 0 ? live[o] : pass === 1 ? runnable(Gr, o) : hDrive[o])) continue;
      const dot = hUx[o] * hUx[h] + hUz[o] * hUz[h], away = (hUx[o] * ox + hUz[o] * oz) / ol, w = 0.15 + 2.5 * Math.max(0, dot) ** 2 + 1.5 * Math.max(0, away);
      cand.push(o); wts.push(w); tot += w;
    }
    if (!cand.length) continue;
    r *= tot;
    for (let k = 0; k < cand.length; k++) { r -= wts[k]; if (r <= 0) return cand[k]; }
    return cand[cand.length - 1];
  }
  return hDrive[h ^ 1] ? h ^ 1 : -1;
}

// répliques (familiales, jamais de blessure montrée)
const LINES = {
  feu: ['Au feu !', 'Appelez les pompiers !', 'Ça fume là-haut !', 'Il y a quelqu\'un ? Non, ouf !'],
  feuDone: ['Bravo les pompiers !', 'Ouf, c\'est éteint !', 'Merci !'],
  chat: ['Mon chat est coincé !', 'Pompon, descends !', 'Au secours, il a peur !'],
  chatHeld: ['Il a sauté dedans !', 'Doucement, Pompon…', 'Il arrive !'],
  chatDone: ['Merci ! Pompon est sauvé !', 'Merci beaucoup !'],
  malaise: ['Appelez les secours !', 'Restez assis, ça va aller.', 'Il fait un malaise !'],
  malaiseSit: ['J\'ai la tête qui tourne…', 'Juste un petit vertige…'],
  malaiseDone: ['Ça va mieux, merci !', 'Merci, vous êtes formidables !'],
  boardDone: ['Bon courage !', 'Merci les secours !', 'Bon rétablissement !'],
  accident: ['Vous avez freiné d\'un coup !', 'Mais non, c\'est vous !', 'Bon… on fait le constat ?', 'Ma pauvre voiture !'],
  accidentDone: ['Merci !', 'Tout le monde va bien !'],
  fuyard: ['Au voleur !', 'Mon sac ! Arrêtez-le !', 'Il part en voiture !'],
  fuyardDone: ['Merci ! Mon sac !'],
  thief: ['D\'accord, d\'accord, je rends le sac !', 'Oups… Pardon !'],
  concert: ['Bravo !', 'Encore !', 'Trop bien !'],
  musician: ['Merci, merci !', 'Une petite pièce ?', 'La suivante est pour vous !'],
};
const pickLine = (arr) => arr[(Math.random() * arr.length) | 0];
const fin = Number.isFinite;
const rnd = (a, b) => a + Math.random() * (b - a);
const ACC_TYPES = ['citadine', 'citadine', 'taxi', 'tesla_model3', 'porsche_cayenne', 'tesla_models'];
const RUN_TYPES = ['citadine', 'tesla_model3', 'porsche_taycan'];
const CLOTHES = ['#3b6ea8', '#b23a48', '#2f8f6b', '#d9a441', '#6b4fa0', '#444b55', '#c76b2c', '#e2e2e2'];
const SKINS = ['#f1c9a5', '#e0ac7e', '#c68d5e', '#8d5a3b', '#5c3a24'];
const pick = (a) => a[(Math.random() * a.length) | 0];

/**
 * Crée ctx.cityEvents. Appelé par le gameplay (use('events', …)) avec l'objet partagé `g` (g.ctx, g.toast) ; accepte
 * aussi ctx directement. Sans THREE ni scène (tests sous Node), rien n'est mis en scène : seul l'état est géré.
 */
export function createCityEvents(g) {
  const ctx = g && g.ctx ? g.ctx : g;
  const bus = ctx.bus;
  const toast = g && g.toast ? g.toast : (text, kind = 'info') => bus?.emit?.('toast', { text, kind });
  const headless = !ctx.THREE || !ctx.scene;
  const low = ctx.quality === 'low';
  const fx = headless ? null : createEventsFx(ctx);
  const speech = headless ? null : createSpeech(ctx, low ? 3 : 5);
  const list = [];
  const stages = new Map();   // id -> mise en scène (interne)
  const leaving = [];         // scènes en cours de rangement (événements sortis de la liste)
  let serial = 0, carSerial = 0, lastToast = -Infinity;

  const param = ctx.params?.get?.('events') ?? null;
  const disabled = param === '0' || param === 'off';
  const forced = param && KINDS.includes(param) ? param : null;
  let next = disabled ? Infinity : param ? 3 : nextDelay(Math.random(), ctx.quality);
  let firstNear = !!param && !disabled; // sonde : le premier événement est posé près du joueur
  let playing = !!ctx.params?.get?.('autostart');
  bus?.on?.('net:welcome', () => { playing = true; });

  const now = () => ctx.time || 0;
  const emit = (ev, event) => { try { bus?.emit?.('city:event', { ev, event }); } catch (e) { console.warn('[événements] bus', e); } };
  /** Position du joueur (son véhicule s'il conduit). */
  function playerXZ() {
    const pl = ctx.player, v = pl && pl.mode === 'vehicle' ? pl.vehicle : null, p = v ? v.pos : pl && pl.pos;
    return p && fin(p.x) && fin(p.z) ? p : null;
  }
  const cam = () => ctx.camera?.position || null;
  function camDist(x, y, z) { const c = cam(); return c ? Math.hypot(x - c.x, (y || 0) - c.y, z - c.z) : 0; }
  const dirV = ctx.THREE ? new ctx.THREE.Vector3() : null;
  /** Approximation (comme le trafic) : le point est-il dans le champ de la caméra, à moins de 300 m ? */
  function inView(x, y, z) {
    const c = cam();
    if (!c || !ctx.camera?.getWorldDirection) return false;
    const dx = x - c.x, dy = (y || 0) - c.y, dz = z - c.z, d = Math.hypot(dx, dy, dz);
    if (d > 300) return false;
    if (d < 12) return true;
    ctx.camera.getWorldDirection(dirV);
    return (dx * dirV.x + dy * dirV.y + dz * dirV.z) / d > 0.45;
  }
  /** Sol du trottoir en (x, z) (surélévation comprise). */
  function groundAt(x, z) {
    let y = 0;
    try {
      const b = baseHeightAt(x, z);
      y = ctx.world?.surfaceHeightAt ? ctx.world.surfaceHeightAt(x, z, b + 0.3) : ctx.heightAt ? ctx.heightAt(x, z) : b;
    } catch { y = 0; }
    return fin(y) ? y : 0;
  }
  const inBld = (x, z, pad = 0) => { try { return !!ctx.world?.inBuilding?.(x, z, pad); } catch { return false; } };
  const isWater = (x, z) => { try { return !!ctx.world?.isWater?.(x, z); } catch { return false; } };
  function nearLandmark(x, z, pad) {
    for (const l of ctx.LANDMARKS || []) if ((x - l.x) ** 2 + (z - l.z) ** 2 < ((l.radius || 30) + pad) ** 2) return true;
    return false;
  }

  // ------------------------------------------------------------------ lieux (graphe du trafic, immeubles, arbres réels)
  const G = () => ctx.traffic?.graph || null;
  const tmpE = { e: 0, s: 0, x: 0, z: 0 };
  /** Nom de la voie d'une arête (worldData.roads), ou ''. */
  function streetOf(Gr, e) {
    const ri = Gr.eRoad ? Gr.eRoad[e] : -1;
    const r = ri >= 0 ? Gr.roads?.[ri] : null;
    return r && typeof r.name === 'string' ? r.name : '';
  }
  /** Hauteur du toit (absolue) au point (x, z) d'un immeuble : toit praticable, sinon emprise brute, sinon sol + 12 m. */
  function buildingTop(x, z, gy) {
    try { const r = ctx.world?.roofAt?.(x, z); if (fin(r) && r > gy + 2) return r; } catch { /* sans toits */ }
    const b = ctx.world?._bld;
    if (b?.forEachAt && b.rect) {
      const { RAW, COS, SIN, SC, ST } = b.rect;
      let top = NaN;
      try {
        b.forEachAt(x, z, (i) => {
          if (ST[i] === 2) return;
          const o = i * 6, dx = x - RAW[o], dz = z - RAW[o + 1], lx = dx * COS[i] - dz * SIN[i], lz = dx * SIN[i] + dz * COS[i];
          if (Math.abs(lx) < RAW[o + 2] * 0.5 * SC[i] && Math.abs(lz) < RAW[o + 3] * 0.5 * SC[i]) { const t = gy + RAW[o + 5]; if (!(t <= top)) top = t; }
        });
      } catch { top = NaN; }
      if (fin(top)) return top;
    }
    return gy + 12;
  }
  /**
   * Fenêtre dessinée la plus proche du point (x, z) d'une façade d'immeuble (repère exact du bâtiment : le feu sort d'une
   * vraie baie, la suie est à plat sur le mur), et ses voisines où le feu peut gagner (nb : à côté, au-dessus).
   * (px, pz) : direction de la rue vers la façade. null : immeuble inconnu, face mitoyenne ou de biais, trop bas.
   */
  function realWindows(x, z, px, pz, gy) {
    const b = ctx.world?._bld;
    if (!b?.forEachAt || !b.footingOf || !b.rect) return null;
    const { RAW, COS, SIN, SC } = b.rect;
    let bi = -1, bd = 1.2, lx = 0, lz = 0;
    b.forEachAt(x, z, (i) => {
      const o = i * 6, dx = x - RAW[o], dz = z - RAW[o + 1], u = dx * COS[i] - dz * SIN[i], v = dx * SIN[i] + dz * COS[i];
      const e = Math.min(RAW[o + 2] * 0.5 * SC[i] - Math.abs(u), RAW[o + 3] * 0.5 * SC[i] - Math.abs(v));
      if (e >= 0 && e < bd) { bd = e; bi = i; lx = u; lz = v; }
    });
    const ft = bi >= 0 ? b.footingOf(bi) : null;
    if (!ft) return null;
    const o = bi * 6, w = RAW[o + 2] * SC[bi], d = RAW[o + 3] * SC[bi], h = Math.min(Math.max(RAW[o + 5], 3.2), 90), c = COS[bi], s = SIN[bi];
    const onX = w * 0.5 - Math.abs(lx) < d * 0.5 - Math.abs(lz), fx0 = onX ? Math.sign(lx) || 1 : 0, fz0 = onX ? 0 : Math.sign(lz) || 1;
    if (ft.blind & (1 << (onX ? (fx0 > 0 ? 0 : 1) : fz0 > 0 ? 2 : 3))) return null; // pignon mitoyen : pas de fenêtre
    const nx = fx0 * c + fz0 * s, nz = -fx0 * s + fz0 * c;     // normale (monde) ; tangente locale (fz0, -fx0)
    if (-(nx * px + nz * pz) < 0.5) return null;
    const L = onX ? d : w, half = (onX ? w : d) * 0.5, g0 = windowGrid(L, h, ft.style);
    const win = (k, i) => {
      if (k < 0 || k >= g0.nB || i < 0 || i >= g0.nF) return null;
      const t = (k + 0.5) * g0.bw - L / 2, ax = fx0 * half + fz0 * t, az = fz0 * half - fx0 * t;
      const X = RAW[o] + ax * c + az * s, Z = RAW[o + 1] - ax * s + az * c, v = g0.rdc + i * g0.fH + g0.cy;
      if (inBld(X + nx * 0.8, Z + nz * 0.8, 0)) return null; // baie masquée par un immeuble voisin
      return { x: X, y: ft.base + v, z: Z, nx, nz, hw: g0.hw, hh: g0.hh, lft: t + L / 2, rgt: L / 2 - t, up: g0.he - v, seed: Math.random() };
    };
    const k = Math.max(0, Math.min(g0.nB - 1, Math.floor((fz0 * lx - fx0 * lz + L / 2) / g0.bw)));
    // étages hauts (au-dessus des houppiers, lisible du bout de la rue), mais avec un étage au-dessus s'il y en a au moins
    // quatre : les flammes et la suie lèchent alors le mur, et le feu a où monter ; deux étages une fois sur deux dès six
    const n = Math.min(7, g0.nF), r = Math.random(), i = n - 1 - (n >= 4 ? 1 : 0) - (n >= 6 && r < 0.5 ? 1 : 0), f = win(k, i);
    if (!f || f.y < gy + 4) return null;
    f.nb = [win(k, i + 1), win(k + 1, i), win(k - 1, i), win(k + 1, i + 1)].filter(Boolean).slice(0, 2);
    return f;
  }
  /** Fenêtre d'une façade réelle vue depuis la rue : marche du bord de la chaussée vers les immeubles (24 m au plus). */
  function findFacade(ax, az, px, pz, half) {
    for (let d = half + 1; d < half + 24; d += 0.5) {
      const x = ax + px * d, z = az + pz * d;
      if (!inBld(x, z, 0)) { if (isWater(x, z)) return null; continue; }
      let lo = d - 0.5, hi = d;
      for (let k = 0; k < 5; k++) { const m = (lo + hi) / 2; if (inBld(ax + px * m, az + pz * m, 0)) hi = m; else lo = m; }
      if (lo < half + 1.4) return null; // pas de trottoir devant : façade au ras de la chaussée
      const fxp = ax + px * lo, fzp = az + pz * lo, gy = groundAt(fxp - px * 0.6, fzp - pz * 0.6);
      const top = buildingTop(ax + px * (hi + 2), az + pz * (hi + 2), gy), H = top - gy;
      if (!(H >= 8)) return null;
      const real = realWindows(ax + px * (hi + 0.05), az + pz * (hi + 0.05), px, pz, gy);
      if (real) { real.gy = gy; real.d = lo; return real; }
      // (immeuble sans grille connue) plutôt dans les étages hauts : au-dessus des houppiers des alignements, lisible du bout de la rue
      const floors = Math.max(1, Math.min(6, Math.floor((H - 4) / 3)));
      // (un étage plus bas une fois sur deux, seulement s'il en reste deux au-dessous : une fenêtre à 5 m ne se voit pas de loin)
      let wy = gy + 4 + 3 * Math.max(0, floors - 1 - (floors >= 3 && Math.random() < 0.5 ? 1 : 0)) + 1.4;
      if (wy > top - 1.6) wy = top - 1.6;
      return { x: fxp, z: fzp, y: wy, gy, d: lo, nx: -px, nz: -pz, hw: 0.55, hh: 0.95, lft: 1.2, rgt: 1.2, up: top - wy, seed: Math.random(), nb: [], blind: !!ctx.world?._bld }; // (blind : mur sans fenêtre, seulement à défaut de mieux)
    }
    return null;
  }
  // index des arbres réels (pois.trees : tableau plat x, z, …), construit au premier chat
  let TI = null;
  function treeIndex() {
    if (TI) return TI;
    const T = ctx.worldData?.pois?.trees;
    const n = T && T.length ? T.length >> 1 : 0, C = 32;
    if (!n) return (TI = { n: 0 });
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) { const x = T[2 * i], z = T[2 * i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    const cols = Math.floor((x1 - x0) / C) + 1, rows = Math.floor((z1 - z0) / C) + 1, start = new Int32Array(cols * rows + 1);
    const cell = (i) => Math.floor((T[2 * i + 1] - z0) / C) * cols + Math.floor((T[2 * i] - x0) / C);
    for (let i = 0; i < n; i++) start[cell(i) + 1]++;
    for (let c = 0; c < cols * rows; c++) start[c + 1] += start[c];
    const items = new Int32Array(n), fill = start.slice(0, cols * rows);
    for (let i = 0; i < n; i++) items[fill[cell(i)]++] = i;
    return (TI = { n, T, C, x0, z0, cols, rows, start, items });
  }
  /** Arbres réels à moins de r m de (x, z) : cb(tx, tz). */
  function eachTree(x, z, r, cb) {
    const I = treeIndex();
    if (!I.n) return;
    const c0 = Math.max(0, Math.floor((x - r - I.x0) / I.C)), c1 = Math.min(I.cols - 1, Math.floor((x + r - I.x0) / I.C));
    const r0 = Math.max(0, Math.floor((z - r - I.z0) / I.C)), r1 = Math.min(I.rows - 1, Math.floor((z + r - I.z0) / I.C));
    for (let rz = r0; rz <= r1; rz++) for (let cx = c0; cx <= c1; cx++) {
      const c = rz * I.cols + cx;
      for (let k = I.start[c]; k < I.start[c + 1]; k++) { const i = I.items[k], tx = I.T[2 * i], tz = I.T[2 * i + 1]; if ((tx - x) ** 2 + (tz - z) ** 2 < r * r) cb(tx, tz); }
    }
  }
  // Houppiers autour du dernier endroit demandé : ceux des arbres réellement plantés (world/vegetation.js, tuiles chargées :
  // alignements et parcs compris, à leur taille), sinon les arbres de la carte à la taille courante. Tableau plat x, y centre,
  // z, rayon, demi-hauteur ; gardé une seconde (la mise en place d'un camion interroge le même coin des centaines de fois).
  const CR = { x: 0, z: 0, r: -1, t: -1e9, n: 0, a: new Float32Array(5 * 900) };
  const pushCrown = (x, y, z, sc, sy) => { if (CR.n >= 900) return; const o = CR.n++ * 5, a = CR.a; a[o] = x; a[o + 1] = y + LEAF_Y * sy; a[o + 2] = z; a[o + 3] = LEAF_R * sc; a[o + 4] = LEAF_H * sy; };
  function crownsAt(x, z, r) {
    const now = performance.now();
    if (Math.hypot(x - CR.x, z - CR.z) + r <= CR.r && now - CR.t < 1000) return;
    const R = Math.max(r + 25, 45), c = ctx.camera?.position, T = ctx.world?._veg?.loaded;
    CR.x = x; CR.z = z; CR.r = R; CR.t = now; CR.n = 0;
    let real = false;
    if (T && T.size && c && Math.hypot(x - c.x, z - c.z) < 260) for (const g of T.values()) {
      real = true;
      const b = g.box, M = g.srcM;
      if (x + R < b[0] || x - R > b[1] || z + R < b[2] || z - R > b[3]) continue;
      for (let j = 0; j < g.n; j++) {
        const o = j * 16, tx = M[o + 12], tz = M[o + 14];
        if ((tx - x) ** 2 + (tz - z) ** 2 > R * R) continue;
        const sc = Math.hypot(M[o], M[o + 2]), up = M[o + 5];
        if (sc > 0.2 && up > 0.2) pushCrown(tx, M[o + 13], tz, sc, up); // (arbre abattu : couché ou réduit à rien)
      }
    }
    if (!real) eachTree(x, z, R, (tx, tz) => pushCrown(tx, baseHeightAt(tx, tz), tz, 0.9, 0.9));
  }
  /** Un houppier coupe-t-il le segment de a à b (coordonnées du monde) ? Un point : a = b. */
  function leafy(ax, ay, az, bx, by, bz) {
    crownsAt((ax + bx) / 2, (az + bz) / 2, Math.hypot(bx - ax, bz - az) / 2 + LEAF_R * 1.4);
    const A = CR.a;
    for (let i = 0, o = 0; i < CR.n; i++, o += 5) {
      const r = A[o + 3], h = A[o + 4], px = (ax - A[o]) / r, py = (ay - A[o + 1]) / h, pz = (az - A[o + 2]) / r, ux = (bx - ax) / r, uy = (by - ay) / h, uz = (bz - az) / r;
      const L = ux * ux + uy * uy + uz * uz, t = L > 1e-9 ? Math.max(0, Math.min(1, -(px * ux + py * uy + pz * uz) / L)) : 0;
      if ((px + ux * t) ** 2 + (py + uy * t) ** 2 + (pz + uz * t) ** 2 < 1) return true;
    }
    return false;
  }
  /** Arbre réel et planté (collision 'tree' présente) près du trottoir : { x, z, y (pied), scale } | null. */
  function findTree(cx, cz, Gr, ax, az, ux, uz, px, pz, half) {
    let best = null, bd = Infinity;
    eachTree(cx, cz, 24, (tx, tz) => {
      const d = (tx - cx) ** 2 + (tz - cz) ** 2;
      if (d >= bd || isWater(tx, tz) || inBld(tx, tz, 1.4) || nearLandmark(tx, tz, 6)) return;
      // un arbre d'alignement de CE trottoir (pas une cour derrière les immeubles), visible depuis la rue
      const lat = (tx - ax) * px + (tz - az) * pz, along = (tx - ax) * ux + (tz - az) * uz;
      if (lat < half - 0.6 || lat > half + 6 || Math.abs(along) > 20) return;
      for (let k = 1; k < 4; k++) { const f = k / 4, l = half + (lat - half) * f; if (inBld(ax + ux * along + px * l, az + uz * along + pz * l, 0)) return; }
      if (Gr.onCarriageway && Gr.onCarriageway(tx, tz, 0)) return;
      let hit = null;
      try { const y = baseHeightAt(tx, tz); const r = ctx.collision?.resolveCircle?.(tx, tz, 0.15, y + 1.2); if (r && r.hit && r.tag === 'tree' && r.shape) hit = r.shape; } catch { hit = null; }
      if (!hit) return;
      const data = hit.data || {};
      bd = d; best = { x: hit.x, z: hit.z, y: fin(data.y) ? data.y : baseHeightAt(hit.x, hit.z), scale: fin(data.scale) ? data.scale : 0.9 };
    });
    return best;
  }

  /**
   * Lieu d'un événement : une rue roulable ordinaire du graphe du trafic (ni voie rapide, ni pont, ni tunnel, ni desserte),
   * hors carrefour, au niveau du sol, loin des monuments et de l'eau, à plus de SEP m des autres événements ; puis, selon
   * le type, une façade (feu) ou un arbre réel (chat). hidden : de préférence hors du champ de la caméra. leaves : à défaut de mieux,
   * une fenêtre en feu cachée par un arbre (la nacelle n'y a souvent pas la place).
   */
  function findSpot(kind, cx, cz, rMin, rMax, hidden, leaves = true) {
    const Gr = G();
    if (!Gr || !Gr.edgeCount) return null;
    const { hDrive, hKind, hFlag, hLen, hUx, hUz, hFrom, nx, nz, hWidth } = Gr;
    let blindSpot = null, leafSpot = null; // premiers lieux trouvés au mur aveugle, ou dont un arbre cache la fenêtre : à défaut de mieux
    for (let attempt = 0; attempt < 60; attempt++) {
      if (!Gr.randomEdgeNear(cx, cz, rMin, rMax, tmpE, 4)) continue;
      const e = tmpE.e;
      let h = 2 * e;
      if (!(hDrive[h] || hDrive[h + 1])) continue;
      if (!hDrive[h]) h ^= 1; // sens roulable
      const kd = hKind[h];
      if (kd === KIND_PEDESTRIAN || kd > KIND_QUAY) continue;
      if ((hFlag[h] | hFlag[h ^ 1]) & (F_TUNNEL | F_BRIDGE | F_ELEV | F_SERVICE | F_NOAI | F_UTURN | F_FAST)) continue;
      if (kind === 'fuyard' && !liveEdges(Gr)[h]) { if (liveEdges(Gr)[h ^ 1]) h ^= 1; else continue; } // il lui faut une issue
      const L = hLen[h];
      if (L < 30) continue;
      const s = Math.max(13, Math.min(L - 13, h & 1 ? L - tmpE.s : tmpE.s));
      if (Math.abs(Gr.eleAt(h, s)) > 0.6) continue;
      const ux = hUx[h], uz = hUz[h], ax = nx[hFrom[h]] + ux * s, az = nz[hFrom[h]] + uz * s;
      if (hidden && attempt < 40 && inView(ax, baseHeightAt(ax, az) + 1.5, az)) continue;
      let clash = false;
      for (const o of list) if ((o.x - ax) ** 2 + (o.z - az) ** 2 < SEP * SEP) { clash = true; break; }
      if (clash || nearLandmark(ax, az, 25) || isWater(ax, az)) continue;
      const half = (hWidth[h] || 8) / 2;
      // (accident, voleur : côté droit du sens de marche — les voitures sont sur la voie de droite)
      const side0 = kind === 'accident' || kind === 'fuyard' || Math.random() < 0.5 ? 1 : -1;
      for (let k = 0; k < 2; k++) {
        const side = k ? -side0 : side0, px = -uz * side, pz = ux * side; // vers ce côté de la rue
        const sx = ax + px * (half + 1.6), sz = az + pz * (half + 1.6);
        if (isWater(sx, sz) || inBld(sx, sz, 0.6) || Gr.onCarriageway(sx, sz, 0)) continue;
        const spot = { h, s, ax, az, ux, uz, px, pz, half, side, sx, sz, sy: groundAt(sx, sz), street: streetOf(Gr, e), facade: null, tree: null };
        if (kind === 'feu') {
          const f = spot.facade = findFacade(ax, az, px, pz, half);
          if (!f) continue;
          // de préférence une fenêtre visible depuis la chaussée (de face et de biais), pas derrière un arbre d'alignement, et
          // la place de la nacelle devant elle
          const g3 = groundAt(ax, az) + 3, fx = f.x + f.nx * 5, fz = f.z + f.nz * 5;
          if (leafy(ax, g3, az, f.x, f.y, f.z) || leafy(ax + ux * 9, g3, az + uz * 9, f.x, f.y, f.z) || leafy(ax - ux * 9, g3, az - uz * 9, f.x, f.y, f.z) || leafy(fx, f.y - 1, fz, fx, f.y - 1, fz)) { leafSpot ||= spot; continue; }
          if (f.blind) { blindSpot ||= spot; continue; }
        }
        if (kind === 'chat') {
          spot.tree = findTree(sx, sz, Gr, ax, az, ux, uz, px, pz, half);
          if (!spot.tree) continue;
          // trottoir au pied de l'arbre, côté rue
          const t = spot.tree, ts = (t.x - ax) * ux + (t.z - az) * uz;
          spot.sx = ax + ux * ts + px * (half + 1.2); spot.sz = az + uz * ts + pz * (half + 1.2); spot.sy = groundAt(spot.sx, spot.sz);
          if (inBld(spot.sx, spot.sz, 0.3) || Gr.onCarriageway(spot.sx, spot.sz, 0)) continue;
        }
        if (kind === 'concert' && (inBld(sx + px * 2.2, sz + pz * 2.2, 0.4) || inBld(sx + ux * 3, sz + uz * 3, 0.5) || inBld(sx - ux * 3, sz - uz * 3, 0.5))) continue;
        return spot;
      }
    }
    return blindSpot || (leaves ? leafSpot : null);
  }

  // ------------------------------------------------------------------ mise en scène
  /** Personnage immobile (pose ou animation sur place). */
  function person(st, opts, x, z, yaw, anim, lines, extra) {
    if (headless) return null;
    let ch = null; // (attitude 'relax' : bras libres pour montrer, applaudir, aider ; pas de téléphone en main)
    try { ch = createCharacter(ctx, { shadow: false, color: pick(CLOTHES), skin: pick(SKINS), attitude: 'relax', ...opts }); } catch (e) { console.warn('[événements] personnage', e); return null; }
    if (!ch || !ch.group) return null;
    const y = groundAt(x, z);
    ch.group.position.set(x, y + (extra?.dy || 0), z);
    ch.group.rotation.y = yaw;
    ch.setState({ anim, ...(extra?.state || null) });
    ch.snap?.();
    ctx.scene.add(ch.group);
    const p = { ch, lines, x, y, z, act: extra?.act?.(ch) }; // act : mains posées sur quelque chose (player/acting.js)
    p.act?.(1);
    st.people.push(p);
    return p;
  }
  function addObj(st, obj, x, y, z, yaw = 0) {
    obj.position.set(x, y, z); obj.rotation.y = yaw;
    ctx.scene.add(obj);
    st.objs.push(obj);
    return obj;
  }
  /** Point libre sur le trottoir (ni immeuble, ni chaussée) ; sinon null. */
  function walkable(x, z) {
    const Gr = G();
    if (inBld(x, z, 0.35) || isWater(x, z)) return false;
    return !(Gr && Gr.onCarriageway(x, z, 0));
  }
  function spawnCar(st, type, x, z, yaw, y) {
    let v = null;
    try { v = ctx.vehicles?.spawn?.(type, x, z, yaw, { remote: true, y, id: 'evt:' + (++carSerial) }); } catch (e) { v = null; }
    if (!v) return null;
    st.cars.push(v);
    return v;
  }
  /** Personnage assis au volant (voiture du voleur). */
  function seat(st, v) {
    if (headless || !v?.group) return null;
    try {
      const ch = createCharacter(ctx, { lod: true, shadow: false, color: '#2b2b33', skin: pick(SKINS), name: 'fuyard', gender: 'm', age: 28, attitude: 'relax', outfit: { top: 'hoodie', bottom: 'jean', hat: 'bonnet', bag: 'none', scarf: false, glasses: 0 } });
      const s = v.seat, sc = ch.scale || 1;
      v.group.add(ch.group);
      ch.group.position.set(s ? s.x : -(v.spec.width || 1.7) * 0.2, (s ? s.y : 0.45) - 0.5 * sc, s ? s.z : 0.12);
      ch.setState({ anim: 'sit', speed: 0, wheel: wheelFor(v, ch.group), steer: 0 });
      ch.snap?.();
      v.occupant = ch;
      st.seated = ch;
      return ch;
    } catch { return null; }
  }
  /** Dégâts visibles d'un accrochage (module véhicules) : choc à l'avant (front) ou à l'arrière. */
  function dent(v, front) {
    try {
      const hl = v.spec.length * 0.5;
      applyDamage(v, { impact: 11, lx: (Math.random() - 0.5) * 0.6, lz: front ? -hl : hl, ldx: 0, ldz: front ? 1 : -1, scale: 1, soft: false });
      v.vis && (v.vis.lightKey = -1);
    } catch { /* module véhicules différent : pas de bosses */ }
  }

  // Voiture accidentée percutée : le module véhicules garde l'impulsion du choc en attente ; on la rend un instant à la
  // physique (freins serrés), puis on la repose là où elle s'arrête. driver 'choc' : F ne peut pas la prendre entre-temps.
  const SHOVE = { throttle: 0.06, brake: 0.6, steer: 0, handbrake: true, blinker: 'hazard' }; // (filet de gaz : le frein n'enclenche pas la marche arrière)
  const REST = { throttle: 0, brake: 0, steer: 0, handbrake: false, blinker: 'hazard' };
  function shoved(e) {
    const v = e?.vehicle;
    if (!v || !v.remote || typeof v.id !== 'string' || !v.id.startsWith('evt:') || v.driver) return;
    for (const st of stages.values()) if (st.hoodCar && st.cars.includes(v)) return shove(st, v);
    for (const st of leaving) if (st.hoodCar && st.cars.includes(v)) return shove(st, v);
  }
  function shove(st, v) {
    v.remote = false; v.driver = 'choc';
    v.setControls?.(SHOVE);
    st.shove.push({ v, t: 0, calm: 0 });
  }
  bus?.on?.('vehicle:hit', shoved);
  function stepShoved(ev, st, dt) {
    for (let i = st.shove.length - 1; i >= 0; i--) {
      const m = st.shove[i], v = m.v;
      m.t += dt;
      m.calm = Math.hypot(v.vel.x, v.vel.z) < 0.25 && Math.abs(v.yawRate) < 0.15 ? m.calm + dt : 0;
      if (v === st.hoodCar) hoodAt(ev, st); // la fumée du capot suit la voiture
      if (m.t < 0.3 || (m.calm < 0.2 && m.t < SHOVE_MAX)) continue;
      v.remote = true; v.driver = null;
      v.setControls?.(REST);
      v.setTransform(v.pos.x, v.pos.z, v.yaw, 0, v.pos.y);
      st.shove.splice(i, 1);
    }
  }
  function hoodAt(ev, st) {
    const v = st.hoodCar, k = st.hoodF * v.spec.length * 0.45;
    ev.fx.x = v.pos.x - Math.sin(v.yaw) * k; ev.fx.y = v.pos.y + 1.0; ev.fx.z = v.pos.z - Math.cos(v.yaw) * k;
  }

  /** Mise en scène « de loin » (créée tout de suite) : fenêtre embrasée, voitures accidentées, voiture du voleur. */
  function stageFar(ev, st, spot) {
    const { px, pz, ux, uz } = spot;
    if (ev.kind === 'accident') {
      const Gr = G(), h = spot.h, lane = (Gr.hOff0?.[h] || 1.6) + Math.max(0, (Gr.hLanes?.[h] || 1) - 1) * (Gr.hLaneW?.[h] || 3);
      const yaw = Math.atan2(-ux, -uz), rx = -uz, rz = ux; // droite du sens de marche
      const ta = pick(ACC_TYPES), tb = pick(ACC_TYPES);
      const ax = spot.ax + rx * lane, az = spot.az + rz * lane, ya = baseHeightAt(ax, az) + Gr.eleAt(h, spot.s);
      const A = spawnCar(st, ta, ax, az, yaw + rnd(-0.08, 0.08), ctx.heightAt ? ctx.heightAt(ax, az, ya + 0.5) : ya);
      const la = A?.spec?.length || 4, lb = 4.4;
      const back = la * 0.5 + lb * 0.5 + 0.35;
      const bx = ax - ux * back + rx * rnd(-0.5, 0.2), bz = az - uz * back + rz * rnd(-0.5, 0.2);
      const B = spawnCar(st, tb, bx, bz, yaw + rnd(0.18, 0.32) * (Math.random() < 0.5 ? 1 : -1), ctx.heightAt ? ctx.heightAt(bx, bz, ya + 0.5) : ya);
      for (const v of [A, B]) if (v) { v.setControls?.({ blinker: 'hazard' }); v.controls && (v.controls.blinker = 'hazard'); }
      if (A) dent(A, false);
      if (B) dent(B, true);
      st.hoodCar = B || A;
      // triangle 14 m derrière, au bord de la voie
      if (fx) {
        const tx = bx - ux * 14 + rx * 0.4, tz = bz - uz * 14 + rz * 0.4;
        addObj(st, fx.makeTriangle(), tx, groundAt(tx, tz) + 0.02, tz, yaw + Math.PI);
      }
      if (st.hoodCar) { st.hoodF = B ? 1 : -1; hoodAt(ev, st); }
    }
    if (ev.kind === 'fuyard') startGetaway(ev, st, spot);
  }

  /** Mise en scène « de près » (personnages, chat, guitare) : construite quand la caméra approche, retirée au loin. */
  function stageNear(ev, st) {
    if (headless || st.near) return;
    st.near = true;
    const sp = st.spot, { px, pz, ux, uz, half } = sp;
    const sx = sp.sx, sz = sp.sz;
    if (ev.kind === 'feu') {
      // badauds sur le trottoir d'en face, qui regardent la fenêtre
      const ox = sp.ax - px * (half + 1.8), oz = sp.az - pz * (half + 1.8);
      const tx = ev.fx.x, tz = ev.fx.z;
      const n = low ? 2 : 3;
      for (let i = 0; i < n; i++) {
        const along = (i - (n - 1) / 2) * 2.2 + rnd(-0.4, 0.4);
        let x = ox + ux * along - px * rnd(0, 0.8), z = oz + uz * along - pz * rnd(0, 0.8);
        // trottoir d'en face trop étroit : même trottoir, 9 à 14 m plus loin dans la rue
        if (!walkable(x, z)) { const a = (i & 1 ? -1 : 1) * rnd(9, 14); x = sp.ax + ux * a + px * (half + 1.3); z = sp.az + uz * a + pz * (half + 1.3); }
        if (!walkable(x, z)) continue;
        person(st, { name: 'badaud' + i }, x, z, yawTo(x, z, tx, tz), i === 1 ? 'idle' : 'point', LINES.feu);
      }
    } else if (ev.kind === 'accident') {
      const x1 = sx + ux * 1.2, z1 = sz + uz * 1.2, x2 = sx - ux * 0.6, z2 = sz - uz * 0.6;
      if (walkable(x1, z1)) person(st, { name: 'conducteur1' }, x1, z1, yawTo(x1, z1, x2, z2), 'point', LINES.accident);
      if (walkable(x2, z2)) person(st, { name: 'conducteur2', attitude: 'crossed' }, x2, z2, yawTo(x2, z2, x1, z1), 'idle', LINES.accident);
    } else if (ev.kind === 'chat' && fx) {
      const cat = fx.makeCat(coatOf(ev.id, sp.tree.x, sp.tree.z)), c = ev.fx, k = st.perch;
      addObj(st, fx.makePerch(sp.tree, k.az), sp.tree.x, sp.tree.y, sp.tree.z, -k.az);
      addObj(st, cat.group, c.x, c.y - 0.05, c.z, k.yaw);
      st.cat = cat;
      // (à 1,6 m du pied de l'arbre : le chat descend le long du tronc, pas sur sa tête)
      const ka = walkable(sx + ux * 1.6, sz + uz * 1.6) ? 1.6 : 0.8, kx = sx + ux * ka, kz = sz + uz * ka;
      person(st, { name: 'enfant', age: 9 }, kx, kz, yawTo(kx, kz, c.x, c.z), 'point', LINES.chat);
      const mx = sx - ux * 1.4 + px * 0.4, mz = sz - uz * 1.4 + pz * 0.4;
      if (walkable(mx, mz)) person(st, { name: 'mamie', age: 72, gender: 'f', outfit: { top: 'pull', bottom: 'jupe', shoes: 'derbies', hair: 'chignon', hat: 'none', bag: 'bandouliere', glasses: 1 } }, mx, mz, yawTo(mx, mz, c.x, c.z), 'idle', LINES.chat);
    } else if (ev.kind === 'malaise') {
      const ix = sx + px * 0.9, iz = sz + pz * 0.9; // côté façade
      const ox = walkable(ix, iz) ? ix : sx, oz = walkable(ix, iz) ? iz : sz;
      const hx = ox - px * 0.3 + ux * 0.68, hz = oz - pz * 0.3 + uz * 0.68; // (agenouillé à côté de ses jambes)
      st.sitter = person(st, { name: 'malaise', age: 64, smile: 0, height: 1.68, build: 0, outfit: { top: 'pull', bottom: 'pantalon', hat: 'none', bag: 'none', scarf: false } }, ox, oz, yawTo(ox, oz, ox - px, oz - pz), 'sit', LINES.malaiseSit, { act: sitGround });
      if (st.sitter) person(st, { name: 'aidant', smile: 0, height: 1.74, build: 0, outfit: { top: 'hoodie', bottom: 'jean', shoes: 'baskets', bag: 'none' } }, hx, hz, yawTo(hx, hz, ox, oz), 'cower', LINES.malaise, { act: (ch) => kneelBy(ch, st.sitter.ch) });
    } else if (ev.kind === 'fuyard') {
      const vx = st.vx ?? sx, vz = st.vz ?? sz;
      st.victim = person(st, { name: 'victime', gender: 'f', outfit: { bag: 'none' } }, vx, vz, st.vyaw ?? 0, 'point', LINES.fuyard);
    } else if (ev.kind === 'concert' && fx) {
      // musicien dos à la façade, étui ouvert devant lui, petit attroupement en arc de cercle
      const mx = sx + px * 1.4, mz = sz + pz * 1.4, yaw = Math.atan2(px, pz); // regarde vers la rue
      const mus = person(st, MUSICIAN, mx, mz, yaw, 'idle', LINES.musician, { act: playGuitar });
      if (mus) {
        const { box } = fx.makeGuitar(); // (la guitare tenue : player/acting.js)
        addObj(st, box, mx - px * 1.1, groundAt(mx, mz) + 0.01, mz - pz * 1.1, yaw + Math.PI / 2);
        st.musician = mus;
      }
      const n = low ? 3 : 5;
      for (let i = 0; i < n; i++) {
        const a = (i / (n - 1) - 0.5) * 2.2, r = rnd(3, 3.8);
        const x = mx - px * Math.cos(a) * r + ux * Math.sin(a) * r, z = mz - pz * Math.cos(a) * r + uz * Math.sin(a) * r;
        if (!walkable(x, z)) continue;
        person(st, { name: 'public' + i, age: i === 2 ? 10 : undefined, attitude: i === 4 ? 'pockets' : 'relax' }, x, z, yawTo(x, z, mx, mz), i % 2 ? 'clap' : 'idle', LINES.concert);
      }
    }
  }
  function dropNear(st) {
    if (!st.near) return;
    st.near = false;
    for (const p of st.people) { try { p.ch.dispose(); } catch { /* déjà retiré */ } }
    st.people.length = 0;
    // objets de près : chat, étui (la fenêtre et le triangle restent : ils sont « de loin »)
    if (st.cat) { st.cat.dispose(); const k = st.objs.indexOf(st.cat.group); if (k >= 0) st.objs.splice(k, 1); st.cat = null; st.hold = null; st.leap = null; }
    st.musician = null; st.sitter = null; st.victim = null; st.boardP = null;
    for (let i = st.objs.length - 1; i >= 0; i--) if (st.objs[i].name === 'evenement:etui' || st.objs[i].name === 'evenement:branche') { st.objs[i].removeFromParent(); if (st.objs[i].isInstancedMesh) st.objs[i].dispose(); st.objs.splice(i, 1); }
  }
  function dropStage(st) {
    dropNear(st);
    for (const o of st.objs) o.removeFromParent();
    st.objs.length = 0;
    if (st.seated) { try { const v = st.getaway; if (v && v.occupant === st.seated) v.occupant = null; st.seated.dispose(); } catch { /* */ } st.seated = null; }
    for (const v of st.cars) { try { ctx.vehicles?.remove?.(v); } catch { /* déjà retiré */ } }
    st.cars.length = 0; st.shove.length = 0;
    st.getaway = null;
  }

  // ------------------------------------------------------------------ voiture du voleur (cinématique, sur le graphe)
  const CAP = 200;
  function startGetaway(ev, st, spot) {
    const Gr = G();
    const R = st.run = { pX: new Float32Array(CAP), pY: new Float32Array(CAP), pZ: new Float32Array(CAP), pS: new Float32Array(CAP), pH: new Int32Array(CAP), pN: 0, lastH: -1, i: 0, s: 0, speed: 0, yaw: 0, x: 0, y: 0, z: 0, dx: 0, dz: -1, stuck: 0, giveT: 0, stopped: false, off: 0, offV: 0 };
    const h = spot.h, L = Gr.hLen[h], off = Gr.hOff0?.[h] || 1.6;
    // départ : sur la voie, à hauteur du trottoir du lieu
    const pushP = (x, z, hh, s) => {
      if (R.pN >= CAP) return;
      const y = baseHeightAt(x, z) + Gr.eleAt(hh, s);
      let ss = 0;
      if (R.pN) { ss = R.pS[R.pN - 1] + Math.hypot(x - R.pX[R.pN - 1], z - R.pZ[R.pN - 1]); if (ss - R.pS[R.pN - 1] < 0.05) return; }
      R.pX[R.pN] = x; R.pY[R.pN] = y; R.pZ[R.pN] = z; R.pS[R.pN] = ss; R.pH[R.pN] = hh; R.pN++;
    };
    R.push = pushP;
    pushP(Gr.pointX(h, spot.s, off), Gr.pointZ(h, spot.s, off), h, spot.s);
    pushP(Gr.pointX(h, L - Math.min(3, L * 0.35), off), Gr.pointZ(h, L - Math.min(3, L * 0.35), off), h, L - 3);
    R.lastH = h;
    extendRun(R, 160);
    const type = pick(RUN_TYPES);
    const yaw = Math.atan2(-spot.ux, -spot.uz);
    R.x = R.pX[0]; R.z = R.pZ[0]; R.y = R.pY[0]; R.yaw = yaw; R.dx = spot.ux; R.dz = spot.uz;
    const v = spawnCar(st, type, R.x, R.z, yaw, R.y);
    if (!v) return;
    v.driver = 'police'; // transparent pour les piétons et le trafic (comme les unités de police), jamais volable
    v.getaway = true;
    st.getaway = v;
    ev.getaway = v;
    seat(st, v);
    // victime : sur le trottoir du lieu de départ, tournée vers la voiture qui s'en va
    st.vx = spot.sx; st.vz = spot.sz; st.vyaw = yawTo(spot.sx, spot.sz, spot.ax + spot.ux * 20, spot.az + spot.uz * 20);
  }
  function extendRun(R, len) {
    const Gr = G();
    if (!Gr) return;
    const { hFrom, hUx, hUz, hLen, nx, nz } = Gr;
    // tampon presque plein : le chemin déjà parcouru est oublié (avant, l'itinéraire s'arrêtait net au bout de CAP points)
    if (R.pN > CAP - 40 && R.i > 8) {
      const k = R.i - 4;
      for (const a of [R.pX, R.pY, R.pZ, R.pS, R.pH]) a.copyWithin(0, k, R.pN);
      R.pN -= k; R.i -= k;
    }
    const p = playerXZ();
    const goal = (R.pN ? R.pS[R.pN - 1] : 0) + len;
    while (R.lastH >= 0 && R.pN < CAP - 2 && R.pS[R.pN - 1] < goal) {
      const nh = nextRun(Gr, R.lastH, p, Math.random());
      if (nh < 0) { R.lastH = -1; break; }
      const L = hLen[nh], c = Math.min(3, L * 0.35), off = Gr.hOff0?.[nh] || 1.6, x0 = nx[hFrom[nh]], z0 = nz[hFrom[nh]];
      for (let k = 0; k < 2; k++) { const s = k ? L - c : c; R.push(x0 + hUx[nh] * s - hUz[nh] * off, z0 + hUz[nh] * s + hUx[nh] * off, nh, s); }
      R.lastH = nh;
    }
  }
  /** Avance la voiture du voleur : plus vite sur les grands axes, ralentit derrière le joueur, un piéton ou une voiture. */
  function driveGetaway(ev, st, dt) {
    const R = st.run, v = st.getaway;
    if (!R || !v) return;
    if (ctx.vehicles?.list && ctx.vehicles.list.indexOf(v) < 0) { st.getaway = null; ev.getaway = null; return; }
    const endS = R.pS[R.pN - 1];
    if (!R.stopped && endS - R.s < 70 && R.lastH >= 0) extendRun(R, 140);
    let vt = R.stopped ? 0 : 13.5;
    // virage devant : 7 m/s
    let j = R.i; while (j < R.pN - 2 && R.pS[j + 1] <= R.s + 12) j++;
    const dxA = R.pX[j + 1] - R.pX[j], dzA = R.pZ[j + 1] - R.pZ[j], lA = Math.hypot(dxA, dzA);
    if (lA > 0.1 && (dxA * R.dx + dzA * R.dz) / lA < 0.82) vt = Math.min(vt, 7);
    if (endS - R.s < 20) vt = Math.min(vt, Math.max(0, (endS - R.s) * 0.4));
    // couloir devant : joueur, véhicules (les voitures IA s'écartent ; bloqué 3 s, il les ignore)
    let gap = 1e9;
    const test = (ox, oz, ohl) => {
      const dx = ox - R.x, dz = oz - R.z, f = dx * R.dx + dz * R.dz;
      if (f <= 0 || f > 30) return;
      const l = Math.abs(dx * -R.dz + dz * R.dx);
      if (l > 1.9) return;
      const g = f - 2.3 - ohl;
      if (g < gap) gap = g;
    };
    const pv = ctx.player?.mode === 'vehicle' ? ctx.player.vehicle : null;
    const list = ctx.vehicles?.list || [];
    let leftFree = true, park = 0, parkF = 1e9, parkL = 0;
    for (let k = 0; k < list.length; k++) {
      const o = list[k];
      if (o === v || !o.pos) continue;
      if (o.driver === 'ai' && R.stuck > 3) continue;
      if (o.driver === 'police' && o !== pv) continue;
      if (Math.abs(o.pos.y - R.y) > 3) continue;
      if (o.driver == null && o !== pv && Math.abs(o.speed || 0) < 0.4) {
        // voiture garée qui mord sur son couloir : il la contourne par la gauche au lieu d'attendre derrière
        const ex = o.pos.x - R.x, ez = o.pos.z - R.z, f = ex * R.dx + ez * R.dz, l = ex * -R.dz + ez * R.dx + R.off, need = PARK_W - l;
        if (l > 0.2 && need > 0 && need <= PARK_OFF && f > -5.5 && f < 28) {
          park = Math.max(park, need);
          const g = f - 2.3 - (o.spec?.length || 4) * 0.5;
          if (g > -4 && g < parkF) { parkF = g; parkL = need + R.off; }
          continue;
        }
      }
      test(o.pos.x, o.pos.z, (o.spec?.length || 4) * 0.5);
      if (leftFree) { const ex = o.pos.x - R.x, ez = o.pos.z - R.z, f = ex * R.dx + ez * R.dz, l = ex * -R.dz + ez * R.dx; if (l < 0 && l > -4 && f > -5 && f < 26) leftFree = false; }
    }
    if (parkF < 1e8 && parkL > 0.15) {
      // pas encore assez écarté : au pas s'il a la place de se déporter, sinon il attend que la voie d'en face se libère
      if (leftFree || R.off < -0.25) vt = Math.min(vt, Math.sqrt(9 + 10 * Math.max(0, parkF - 4))); else gap = Math.min(gap, parkF - 5);
    }
    if (!pv && ctx.player?.pos) test(ctx.player.pos.x, ctx.player.pos.z, 0.4);
    const peds = ctx.traffic?.pedestrians;
    if (gap < 1e8) vt = Math.min(vt, gap <= 1.5 ? 0 : Math.sqrt(2 * 5 * (gap - 1.5)));
    const vp = dodgePeds(R, peds, leftFree, dt, park); // piétons : écart, au pas ou arrêt
    if (vp < vt) vt = vp;
    if (vt < 0.5 && (gap < 8 || vp < 0.5) && !R.stopped) R.stuck += dt; else if (R.speed > 3) R.stuck = 0;
    if (vt > R.speed) R.speed = Math.min(vt, R.speed + 4 * dt); else R.speed = Math.max(vt, R.speed - 9 * dt);
    // les voitures IA devant s'écartent (comme pour une intervention)
    if ((R.giveT -= dt) <= 0) { R.giveT = 0.25; try { ctx.traffic?.giveWay?.(R.x, R.y, R.z, R.dx, R.dz, 28, 2); } catch { /* trafic absent */ } }
    let ns = R.s + R.speed * dt; if (ns > endS) ns = endS;
    let i = R.i; while (i < R.pN - 2 && R.pS[i + 1] <= ns) i++;
    const len = R.pS[i + 1] - R.pS[i], t = len > 1e-3 ? Math.min(1, (ns - R.pS[i]) / len) : 0;
    R.i = i; R.s = ns;
    R.x = R.pX[i] + (R.pX[i + 1] - R.pX[i]) * t; R.z = R.pZ[i] + (R.pZ[i + 1] - R.pZ[i]) * t;
    const qy = R.pY[i] + (R.pY[i + 1] - R.pY[i]) * t;
    if (len > 1e-3) { R.dx = (R.pX[i + 1] - R.pX[i]) / len; R.dz = (R.pZ[i + 1] - R.pZ[i]) / len; }
    let y = ctx.heightAt ? ctx.heightAt(R.x, R.z, qy + 0.4) : qy;
    if (!(Math.abs(y - qy) < 0.6)) y = qy;
    R.y += (y - R.y) * Math.min(1, dt * 12);
    if (R.speed > 0.3) { let da = Math.atan2(-R.dx, -R.dz) - Math.atan2(R.offV, Math.max(3, R.speed)) - R.yaw; da -= Math.round(da / (Math.PI * 2)) * Math.PI * 2; R.yaw += da * Math.min(1, dt * (3 + R.speed * 0.4)); }
    R.x += Math.cos(R.yaw) * R.off; R.z -= Math.sin(R.yaw) * R.off; // écart d'évitement, à droite de la voiture
    v.setTransform(R.x, R.z, R.yaw, R.speed, R.y);
    v.pos.y = R.y;
    if (st.seated && camDist(R.x, R.y, R.z) < 45) st.seated.update(dt);
    ev.x = R.x; ev.z = R.z; ev.y = R.y;
    const f = ev.fx; f.x = R.x; f.y = R.y + 1; f.z = R.z;
  }

  // ------------------------------------------------------------------ chat perché
  /** Azimut de la branche : presque le long de la rue (on y voit le chat de profil), du côté opposé à l'enfant, sans toucher de mur. */
  function perchAz(sp) {
    const t = sp.tree, a0 = Math.atan2(sp.sz - t.z, sp.sx - t.x), D = 1.05, L = 2.7 * t.scale;
    const away = Math.cos(a0 + D) * sp.ux + Math.sin(a0 + D) * sp.uz < Math.cos(a0 - D) * sp.ux + Math.sin(a0 - D) * sp.uz ? D : -D;
    for (const d of [away, -away, away / 2, 0]) if (!inBld(t.x + Math.cos(a0 + d) * L, t.z + Math.sin(a0 + d) * L, 0.3)) return a0 + d;
    return a0;
  }

  // ------------------------------------------------------------------ cycle de vie
  function create(kind, spot) {
    const t0 = now();
    const ev = {
      id: 'ev' + (++serial), kind, label: eventLabel(kind, streetPhrase(spot.street)),
      x: spot.sx, y: spot.sy, z: spot.sz, fx: { x: spot.sx, y: spot.sy + 1, z: spot.sz },
      service: serviceOf(kind, Math.random()), state: 'open', claimedBy: null, t0, fire: 0, getaway: null,
    };
    if (kind === 'feu') { const f = spot.facade; ev.fire = 0.6; ev.fx = { x: f.x, y: f.y, z: f.z, nx: f.nx, nz: f.nz, hw: f.hw, hh: f.hh }; } // (nx, nz : normale du mur, vers la rue)
    let perch = null;
    if (kind === 'chat') {
      // chat sur une branche basse (cat.js, PERCH), sous le houppier, vers la rue et du côté opposé à l'enfant
      const t = spot.tree, r = PERCH.r * t.scale, az = perchAz(spot);
      ev.fx = { x: t.x + Math.cos(az) * r, y: t.y + PERCH.top(PERCH.r) * t.scale + 0.05, z: t.z + Math.sin(az) * r };
      perch = { az, yaw: yawOf(Math.cos(az), Math.sin(az)), br: PERCH.radius(PERCH.r) * t.scale };
      if (fx) { try { fx.prepareCat(); } catch (e) { console.warn('[événements] chat', e); } }
    }
    if (kind === 'malaise') ev.fx = { x: spot.sx + spot.px * 0.9, y: spot.sy + 0.6, z: spot.sz + spot.pz * 0.9 };
    if (kind === 'concert') ev.fx = { x: spot.sx + spot.px * 1.4, y: spot.sy + 1.2, z: spot.sz + spot.pz * 1.4 };
    const st = {
      spot, people: [], objs: [], cars: [], near: false, getaway: null, run: null, seated: null, burn: null, cat: null, perch, hold: null, leap: null, hoodCar: null, hoodF: 1, shove: [],
      tEnd: t0 + (kind === 'concert' ? rnd(150, 210) : kind === 'fuyard' ? GETAWAY_LIFE : lifeOf(Math.random())),
      aiAt: ev.service ? t0 + rnd(AI_MIN, AI_MAX) : Infinity, aiTries: 0, aiClaimT: 0, sceneAt: 0, run2: null,
      talkT: rnd(1, 3), noteT: 0, doneT: 0, catP: null, catEnd: false, acc: { f: 0, s: 0, v: 0, h: 0 }, steamK: 0, catT: 0, fake: false, doneBy: null,
    };
    if (kind === 'feu' && fx) { try { fx.prepareFire(); } catch (e) { console.warn('[événements] feu', e); } const f = spot.facade; st.burn = { win: [f, ...f.nb], soot: [0.5, 0, 0], acc: [st.acc, {}, {}], t: 0, scar: false, wet: 0, step: 4 }; for (const w of st.burn.win) w.dn = Math.max(1.5, Math.min(9, w.y - ev.y - 3.6)); } // (coulures : jusqu'au-dessus des devantures)
    if (!headless) { try { stageFar(ev, st, spot); } catch (e) { console.warn('[événements] mise en scène', e); } }
    if (kind === 'fuyard' && !ev.getaway && !headless) { dropStage(st); return null; } // pas de voiture : pas de fuyard
    list.push(ev);
    stages.set(ev.id, st);
    emit('start', ev);
    const p = playerXZ();
    // au volant d'un véhicule de ce service, c'est la radio des missions (duty.js) qui l'annonce, avec « E pour accepter »
    let mine = false;
    try { const v = ctx.player?.mode === 'vehicle' ? ctx.player.vehicle : null; mine = !!(v && ev.service && ctx.service?.isService?.(v) === ev.service); } catch { mine = false; }
    if (p && !mine && canAnnounce(Math.hypot(ev.x - p.x, ev.z - p.z), now(), lastToast)) { lastToast = now(); toast(radioText(ev.label), 'info'); }
    return ev;
  }
  const get = (id) => { for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; };

  let lastKind = null; // variété : le tirage au sort évite de reprendre le type précédent
  function spawn(kind, near) {
    const fixed = KINDS.includes(kind);
    const p = near && fin(near.x) && fin(near.z) ? near : playerXZ();
    if (!p) return null;
    // type tiré au sort : si aucun lieu ne convient (pas d'arbre pour un chat, pas de façade pour un feu), un autre type
    // est tiré tout de suite — sinon les types exigeants se raréfient au profit des autres
    let skip = lastKind, k = null, spot = null;
    for (let tries = fixed ? 1 : 3; tries > 0 && !spot; tries--) {
      k = fixed ? kind : pickKind(Math.random(), skip);
      try { spot = near ? findSpot(k, p.x, p.z, NEAR_MIN, NEAR_MAX, false, false) || findSpot(k, p.x, p.z, NEAR_MIN, NEAR_MAX * 1.8, false, false) || (k === 'feu' ? findSpot(k, p.x, p.z, NEAR_MIN, NEAR_MAX * 1.8, false) : null) : findSpot(k, p.x, p.z, R_MIN, R_MAX, true, fixed); } catch (e) { console.warn('[événements] lieu', e); spot = null; }
      skip = k;
    }
    if (!spot) return null;
    const ev = create(k, spot);
    if (ev) lastKind = k;
    return ev;
  }
  function claim(id, who) {
    const ev = get(id);
    if (!ev || ev.state !== 'open') return false;
    ev.state = 'claimed'; ev.claimedBy = who === 'ai' ? 'ai' : 'player';
    const st = stages.get(id);
    if (st) {
      if (ev.claimedBy === 'player') st.tEnd = Math.max(st.tEnd, now() + (ev.kind === 'fuyard' ? GETAWAY_LIFE : PLAYER_LIFE));
      if (ev.claimedBy === 'ai') st.aiClaimT = now();
    }
    emit('claim', ev);
    return true;
  }
  function resolve(id, who) {
    const ev = get(id);
    if (!ev || ev.state === 'done') return;
    ev.state = 'done';
    if (ev.kind === 'feu') ev.fire = 0;
    const st = stages.get(id);
    if (st) {
      st.doneT = now(); st.doneBy = who || ev.claimedBy || null; st.steamK = 1; st.talkT = 0.6;
      if (ev.kind === 'feu' && fx) fx.cutNear(ev.fx.x, ev.fx.y, ev.fx.z, 0.1); // (les jets restent jusqu'à ce que leurs auteurs les coupent)
      scar(st);
      if (st.boardP) boarded(st); // prise en charge finie : la personne est à bord
      if (ev.kind === 'fuyard' && st.run) { st.run.stopped = true; st.getaway?.setControls?.({ blinker: 'hazard' }); } // arrêté : il se range, warnings
      if (ev.kind === 'malaise' && st.sitter) st.sitter.ch.setState({ anim: 'idle' });
      if (st.sitter) { st.sitter.ch.group.position.y = st.sitter.y; }
      if (ev.kind === 'accident') for (const v of st.cars) v.setControls?.({ blinker: null });
    }
    emit('done', ev);
  }
  // ------------------------------------------------------------------ feu : fenêtres, suie
  const scars = []; // murs noircis d'anciens feux : { win, soot, t } (6 au plus, SOOT_LIFE s)
  /** Le feu est fini : sa suie reste sur le mur, indépendamment de l'événement. */
  function scar(st) {
    const B = st.burn;
    if (!B || B.scar) return;
    B.scar = true; B.t = 0;
    scars.push(B);
    if (scars.length > SOOT_MAX) scars.shift();
  }
  /** Une image d'un feu en cours : la fenêtre touchée puis ses voisines selon ev.fire, la suie qui gagne, l'eau qui siffle. */
  function drawFire(ev, st, dt, camD) {
    const B = st.burn;
    if (!B || !fx) return;
    const wet = st.dousedT > now() - 0.7, look = fireLook(ev.fire), step = fireStep(ev.fire);
    B.wet = wet ? Math.min(1, B.wet + dt * 0.3) : Math.max(0, B.wet - dt * 0.02);
    // palier franchi : les flammes tombent d'un cran dans une bouffée de vapeur
    if (step < B.step && wet && camD < 220) fx.puff(B.win[0], ctx.quality === 'low' ? 5 : 9, 1.1 + 0.15 * (4 - step));
    B.step = step;
    for (let i = 0; i < B.win.length; i++) {
      const w = B.win[i], k = i ? windowFire(i, ev.fire) : look, so = Math.min(1, 0.35 + 0.75 * k);
      if (k > 0.02 && B.soot[i] < so) B.soot[i] = Math.min(so, B.soot[i] + dt * 0.08);
      fx.scorch(w, B.soot[i], k, i ? B.wet * 0.45 : B.wet);
      fx.fire(w, k, dt, camD, B.acc[i], i === 0, B.wet);
      if (wet && (i === 0 || k > 0.02) && camD < 220) fx.hiss(w, dt, k, B.acc[i]);
    }
  }
  function stepScars(dt) {
    for (let i = scars.length - 1; i >= 0; i--) {
      const B = scars[i];
      B.t += dt;
      if (B.t > SOOT_LIFE) { scars.splice(i, 1); continue; }
      const a = Math.min(1, (SOOT_LIFE - B.t) / SOOT_FADE);
      for (let j = 0; j < B.win.length; j++) fx.scorch(B.win[j], B.soot[j] * a, 0, (j ? 0.45 : 1) * B.wet * Math.max(0, 1 - B.t / WET_LIFE)); // (le mur sèche en premier)
    }
  }
  function douse(id, amount) {
    const ev = get(id);
    if (!ev || ev.kind !== 'feu' || ev.state === 'done' || !(amount > 0)) return;
    ev.fire = Math.max(0, ev.fire - amount);
    const st = stages.get(id);
    if (st) st.dousedT = now();
    if (ev.fire <= 0) resolve(id, ev.claimedBy || 'player');
  }
  /**
   * Hors contrat (lot D, ambulance du joueur) : la personne prise en charge se lève et marche jusqu'à `to` (l'arrière de
   * l'ambulance) en ~sec s, puis disparaît — elle est « à bord ». Malaise : la personne assise ; accident : un conducteur.
   */
  function board(id, to, sec) {
    const ev = get(id), st = ev ? stages.get(id) : null;
    if (!st || !to || !fin(to.x) || !fin(to.z)) return false;
    st.board = { x: to.x, z: to.z, t: 0, v: BOARD_V };
    if (!st.boardP) st.boardP = st.sitter || (ev.kind === 'accident' ? st.people[st.people.length - 1] : null) || null;
    const p = st.boardP;
    if (p) {
      const g0 = p.ch.group, d = Math.hypot(to.x - g0.position.x, to.z - g0.position.z);
      st.board.v = Math.max(BOARD_V, d / Math.max(1, fin(sec) ? sec : 3.4));
      g0.position.y = p.y;
      p.ch.setState({ anim: 'walk', speed: st.board.v });
    }
    return true;
  }
  /** Une image de la montée à bord ; arrivée (ou BOARD_MAX s) : la personne disparaît dans l'ambulance. */
  function stepBoard(st, dt) {
    const p = st.boardP, b = st.board, g0 = p.ch.group;
    const dx = b.x - g0.position.x, dz = b.z - g0.position.z, d = Math.hypot(dx, dz);
    b.t += dt;
    if (d < 0.45 || b.t > BOARD_MAX) { boarded(st); return; }
    const k = Math.min(d, b.v * dt) / d, x = g0.position.x + dx * k, z = g0.position.z + dz * k;
    g0.position.set(x, groundAt(x, z), z);
    g0.rotation.y = yawTo(x, z, b.x, b.z);
  }
  function boarded(st) {
    const p = st.boardP;
    st.boardP = null; st.boarded = true;
    if (!p) return;
    const i = st.people.indexOf(p);
    if (i >= 0) st.people.splice(i, 1);
    if (st.sitter === p) st.sitter = null;
    try { p.ch.dispose(); } catch { /* déjà retiré */ }
  }
  /**
   * Intégration (hors contrat d'origine) : rend un événement réclamé ('claimed' -> 'open'), par exemple quand le joueur
   * part avec le camion des secours IA arrivés sur place, ou abandonne son intervention. Les secours IA ne sont rappelés
   * qu'après AI_RETAKE s : le joueur a le temps de se le voir proposer par la radio (duty.js). Bus : city:event 'release'.
   */
  function release(id) {
    const ev = get(id);
    if (!ev || ev.state !== 'claimed') return false;
    ev.state = 'open'; ev.claimedBy = null;
    const st = stages.get(id);
    if (st) { st.sceneAt = 0; st.aiClaimT = 0; st.run2 = null; st.aiVeh = null; st.fake = false; st.aiTries = 0; st.aiAt = now() + AI_RETAKE;
      // le barrage de police est levé : le voleur reprend sa fuite (son itinéraire s'arrêtait là, il y restait immobile)
      const R = st.run;
      if (R && !R.stopped && R.lastH < 0 && R.pH && R.pN > 0) R.lastH = R.pH[R.pN - 1];
    }
    emit('release', ev);
    return true;
  }
  // le joueur monte dans le véhicule des secours IA garé sur la scène : l'intervention lui revient (la radio la propose)
  bus?.on?.('player:enterVehicle', (e) => {
    const v = e && e.vehicle;
    if (!v) return;
    for (let i = 0; i < list.length; i++) {
      const ev = list[i], st = stages.get(ev.id);
      if (st && st.aiVeh === v && ev.state === 'claimed' && ev.claimedBy === 'ai') release(ev.id);
    }
  });
  /** Retire un événement de la liste ; sa scène est rangée hors champ (ou au plus tard LEAVE_MAX s après). */
  function remove(ev, reason) {
    const i = list.indexOf(ev);
    if (i >= 0) list.splice(i, 1);
    const st = stages.get(ev.id);
    stages.delete(ev.id);
    if (reason === 'end') emit('end', ev);
    if (st) { st.leaveT = 0; st.ev = ev; leaving.push(st); }
  }

  // ------------------------------------------------------------------ boucle
  function talk(ev, st, dt, d) {
    if (!speech || d > TALK_R || !st.near) return;
    if ((st.talkT -= dt) > 0) return;
    st.talkT = rnd(3.5, 6);
    const done = ev.state === 'done';
    if (ev.kind === 'chat' && st.cat && !done && Math.random() < 0.45) {
      const p = st.cat.group.position;
      if (speech.say({ x: p.x, y: p.y - 1.65, z: p.z }, 'Miaou !', st.hold ? 'happy' : 'worried') !== false) st.cat.meow();
      return;
    }
    if (ev.kind === 'fuyard' && done && st.getaway && camDist(st.getaway.pos.x, st.getaway.pos.y, st.getaway.pos.z) < TALK_R && Math.random() < 0.5) {
      speech.say({ x: st.getaway.pos.x, y: st.getaway.pos.y - 0.3, z: st.getaway.pos.z }, pickLine(LINES.thief), 'surprised'); return;
    }
    if (!st.people.length) return;
    const p = st.people[(Math.random() * st.people.length) | 0];
    let lines = p.lines, mood = ev.kind === 'concert' ? 'happy' : 'worried';
    if (p === st.boardP) return; // (la personne qui monte dans l'ambulance ne parle pas)
    if (done) { lines = (st.boarded && LINES.boardDone) || LINES[ev.kind + 'Done'] || LINES.accidentDone; mood = 'happy'; if (ev.kind === 'chat' && st.cat && st.catEnd && Math.random() < 0.35) { speech.say({ x: st.catX, y: st.catY - 1.6, z: st.catZ }, 'Miaou !', 'happy'); st.cat.meow(); return; } }
    else if (st.hold) { lines = LINES.chatHeld; mood = 'happy'; } // (le chat descend avec les pompiers : soulagement)
    else if (ev.kind === 'accident') mood = 'angry';
    if (lines && lines.length) speech.say(p.ch.group, pickLine(lines), mood);
  }
  const catOut = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, mode: 'assis', v: 0, surf: 0, k: 0, end: false };
  const catO = { v: 0, surf: 0, k: 0, roll: 0, dist: 0, night: 0 };
  /**
   * Contrat avec la grande échelle : le chat saute dans la nacelle, puis la suit. Voir l'en-tête du fichier.
   */
  function holdCat(id, pose) {
    const ev = get(id), st = ev ? stages.get(id) : null;
    if (!st || ev.kind !== 'chat' || ev.state === 'done' || !st.cat) return null;
    if (!pose || !fin(pose.x + pose.y + pose.z)) { dropHold(ev, st); return null; }
    let h = st.hold;
    if (!h) {
      const p = st.cat.group.position;
      h = st.hold = { t: 0, age: 0, x: 0, y: 0, z: 0, yaw: 0, from: { x: p.x, y: p.y, z: p.z }, yaw0: st.cat.group.rotation.y };
      st.leap = null; speech?.clear(); st.talkT = 1.4; // (la bulle inquiète s'efface quand il saute)
    }
    h.x = pose.x; h.y = pose.y; h.z = pose.z; h.yaw = fin(pose.yaw) ? pose.yaw : h.yaw; h.mode = pose.mode || 'assis'; h.age = 0;
    return h.t < CAT_JUMP ? 'jump' : 'held';
  }
  /** La nacelle le relâche : d'un bond, il retourne à sa branche. */
  function dropHold(ev, st) {
    if (!st.hold) return;
    const p = st.cat.group.position;
    st.hold = null;
    st.leap = { t: 0, T: 0.75, from: { x: p.x, y: p.y, z: p.z }, to: { x: ev.fx.x, y: ev.fx.y - 0.05, z: ev.fx.z }, home: true };
  }
  const turn = (g, yaw, k) => { let d = yaw - g.rotation.y; d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2; g.rotation.y += d * k; };
  /** Un bond : élan, vol, réception. Rend true quand il est posé. */
  function stepLeap(cat, L, dt) {
    const g = cat.group, W = CAT_WIND;
    L.t += dt;
    if (L.t < W) { cat.set('elan'); turn(g, yawOf(L.to.x - L.from.x, L.to.z - L.from.z), Math.min(1, dt * 14)); g.position.set(L.from.x, L.from.y, L.from.z); g.rotation.x *= Math.exp(-dt * 12); return false; }
    const k = Math.min(1, (L.t - W) / (L.T - W)), d = Math.hypot(L.to.x - L.from.x, L.to.z - L.from.z);
    catOut.yaw = g.rotation.y;
    leapAt(k, L.from, L.to, L.up ?? 0.16 + 0.12 * d, catOut);
    g.position.set(catOut.x, catOut.y, catOut.z); turn(g, catOut.yaw, Math.min(1, dt * 14));
    g.rotation.x += (catOut.pitch * (k > 0.88 ? 0.3 : 1) - g.rotation.x) * Math.min(1, dt * 14);
    cat.set(k > 0.82 ? 'recep' : 'vol');
    return k >= 1;
  }
  /** Une image du chat : perché, dans la nacelle, ou sauvé (il redescend et rejoint l'enfant). d : distance à la caméra. */
  function stepCat(ev, st, dt, d) {
    const cat = st.cat, g = cat.group, o = catO;
    o.v = 0; o.surf = 0; o.k = 0; o.roll = 0; o.dist = d; o.night = nightK;
    if (ev.state === 'done') stepSaved(ev, st, dt, o);
    else if (st.hold) {
      const h = st.hold;
      h.t += dt; h.age += dt;
      if (h.age > CAT_LOST) dropHold(ev, st); // (nacelle partie sans le dire)
      else if (h.t < CAT_JUMP) { h.L ||= { t: 0, T: CAT_JUMP, from: h.from, to: h, up: 0.5 }; h.L.t = h.t - dt; stepLeap(cat, h.L, dt); if (cat.mode === 'elan') o.surf = st.perch.br; }
      else {
        g.position.set(h.x, h.y, h.z); g.rotation.x *= Math.exp(-dt * 14);
        if (h.t < CAT_JUMP + 0.22) cat.set('recep'); else { cat.set(h.mode); turn(g, h.yaw, Math.min(1, dt * 5)); }
        cat.look(Math.sin(h.t * 0.7) * 0.7, -0.12 + 0.1 * Math.sin(h.t * 1.1));
      }
    } else if (st.leap) { if (stepLeap(cat, st.leap, dt)) st.leap = null; }
    else { // perché
      g.position.set(ev.fx.x, ev.fx.y - 0.05, ev.fx.z); g.rotation.x *= Math.exp(-dt * 10); turn(g, st.perch.yaw, Math.min(1, dt * 5));
      cat.set('tapi'); o.surf = st.perch.br;
    }
    if (d < UPDATE_R) cat.step(dt, o);
  }
  /** Où le chat sorti de la nacelle touche terre : vers l'enfant, à 80 cm au moins de chacun, jamais dans un mur ni un tronc. */
  function landSpot(st, p, kx, kz, gy) {
    const l = Math.hypot(kx - p.x, kz - p.z), a0 = Math.atan2(kz - p.z, kx - p.x), dy = Math.max(0, p.y - gy), q0 = Math.max(0.9, Math.min(l - 0.9, 0.9 + 0.35 * dy));
    const to = { x: 0, y: 0, z: 0 };
    let best = Infinity;
    for (const b of [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6]) for (const q of [q0, q0 + 0.5, Math.max(0.9, q0 - 0.4)]) {
      const x = p.x + Math.cos(a0 + b) * q, z = p.z + Math.sin(a0 + b) * q;
      let c = Math.abs(b) + Math.abs(q - q0);
      for (const m of st.people) { const g = m.ch.group.position, d = Math.hypot(g.x - x, g.z - z); if (d < 0.85) c += 4 + (0.85 - d) * 6; }
      if (ctx.collision?.test?.(x, z, 0.25, gy + 0.3)) c += 20;
      if (c < best) { best = c; to.x = x; to.z = z; }
    }
    to.y = groundAt(to.x, to.z);
    return to;
  }
  /** Chat sauvé : par le tronc, ou d'un bond s'il était dans la nacelle ; il trotte jusqu'à l'enfant, se frotte à lui et s'assoit. */
  function stepSaved(ev, st, dt, o) {
    const cat = st.cat, g = cat.group, kid = st.people[0] || null, tr = st.spot.tree;
    if (!st.catP) {
      const kx = kid ? kid.x : ev.x, kz = kid ? kid.z : ev.z, s = tr.scale, p = g.position, gy = groundAt(kx, kz);
      const P = st.catP = { kx, kz, gy, side: 1, ax: ev.fx.x, ay: ev.fx.y - 0.05, az: ev.fx.z, tx: tr.x, tz: tr.z, r: trunkR(2.4) * s, bo: st.perch.az, go: Math.atan2(kz - tr.z, kx - tr.x), br: st.perch.br, top: (r) => tr.y + PERCH.top(r / s) * s, ty: 0, ground: null };
      P.ty = groundAt(tr.x + Math.cos(P.go) * 0.6, tr.z + Math.sin(P.go) * 0.6);
      if (st.hold ? st.hold.t > CAT_WIND : st.leap) { // de la nacelle (ou en plein saut) au sol, vers l'enfant
        const to = landSpot(st, p, kx, kz, gy);
        st.leap = { t: 0, T: CAT_WIND + Math.max(0.5, Math.min(1.1, leapTime(to.y - p.y, 0.45))), from: { x: p.x, y: p.y, z: p.z }, to, up: 0.45 };
        P.ground = { x: to.x, y: to.y, z: to.z, yaw: yawOf(kx - to.x, kz - to.z) };
      }
      else st.leap = null;
      st.hold = null; st.catT = 0;
      for (const q of st.people) q.ch.setState({ anim: 'clap' });
    }
    if (st.leap) { if (!stepLeap(cat, st.leap, dt)) { st.catX = g.position.x; st.catY = g.position.y; st.catZ = g.position.z; return; } st.leap = null; st.catT = -0.16; }
    st.catT += dt;
    if (st.catT < 0) { cat.set('recep'); g.rotation.x *= Math.exp(-dt * 14); return; }
    const w = catPath(st.catT, st.catP, catOut), k = Math.min(1, dt * 16);
    g.position.set(w.x, w.y, w.z); turn(g, w.yaw, k); g.rotation.x += (w.pitch - g.rotation.x) * k; g.rotation.z += (w.roll - g.rotation.z) * Math.min(1, dt * 6);
    cat.set(w.mode); o.v = w.v; o.surf = w.surf; o.k = w.k; o.roll = w.roll;
    st.catX = w.x; st.catY = w.y; st.catZ = w.z;
    if (kid) {
      // l'enfant suit le chat des yeux ; assis, le chat lève la tête vers lui
      const g0 = kid.ch.group;
      if (w.mode !== 'frotte') turn(g0, yawTo(g0.position.x, g0.position.z, w.x, w.z), Math.min(1, dt * 3));
      cat.look(0, w.end ? 0.42 : 0);
    }
    if (w.end && !st.catEnd) { st.catEnd = true; for (const p of st.people) p.ch.setState({ anim: 'idle' }); }
  }
  function stepEvent(ev, st, dt) {
    const t = now();
    const c = cam();
    const ax = ev.kind === 'fuyard' && st.vx != null ? st.vx : ev.x, az = ev.kind === 'fuyard' && st.vz != null ? st.vz : ev.z;
    const d = c ? Math.hypot(ax - c.x, az - c.z) : 0;
    // de près : personnages
    if (!headless) { if (!st.near && d < NEAR_BUILD && ev.state !== 'done') { try { stageNear(ev, st); } catch (e) { console.warn('[événements] scène', e); } } else if (st.near && d > NEAR_DROP) dropNear(st); }
    if (st.boardP) stepBoard(st, dt);
    if (st.near && d < UPDATE_R) for (let i = 0; i < st.people.length; i++) { const p = st.people[i]; p.ch.update(dt); p.act?.(dt); }
    talk(ev, st, dt, d);
    const fdist = camDist(ev.fx.x, ev.fx.y, ev.fx.z);
    switch (ev.kind) {
      case 'feu':
        if (ev.state !== 'done') {
          if (!(st.dousedT > t - 3)) ev.fire = Math.min(1, ev.fire + (ev.claimedBy === 'player' && !st.dousedT && ev.fire < FLARE_TO ? FIRE_FLARE : 0.4 / FIRE_GROW) * dt);
          // secours IA sans module de lot B : extinction simulée une fois « sur place »
          if (st.fake && st.sceneAt && t > st.sceneAt) douse(ev.id, dt / 25);
          if (ev.state !== 'done') drawFire(ev, st, dt, fdist);
        } else if (st.steamK > 0 && fx) {
          st.steamK = Math.max(0, st.steamK - dt / 14);
          const w = st.spot.facade;
          fx.steam(w.x + w.nx * 0.6, w.y + w.hh * 0.5, w.z + w.nz * 0.6, dt, st.steamK, st.acc);
        }
        break;
      case 'accident': {
        const v = st.hoodCar;
        if (st.shove.length) stepShoved(ev, st, dt);
        if (v && fx && (ev.state !== 'done' || t - st.doneT < 8) && fdist < 220) fx.hood(ev.fx.x, ev.fx.y, ev.fx.z, dt, st.acc);
        break;
      }
      case 'chat':
        if (st.cat) stepCat(ev, st, dt, camDist(st.cat.group.position.x, st.cat.group.position.y, st.cat.group.position.z));
        break;
      case 'fuyard':
        driveGetaway(ev, st, dt);
        break;
      case 'concert':
        if (fx && st.musician && d < 160 && (st.noteT -= dt) <= 0) { st.noteT = rnd(0.35, 0.7); fx.note(ev.fx.x, ev.fx.y + 0.4, ev.fx.z); }
        break;
    }
    if (ev.state === 'done') { if (t - st.doneT > OUTRO) remove(ev, 'done'); return; }
    // secours IA
    if (ev.state === 'open' && ev.service && t >= st.aiAt) callAI(ev, st);
    if (ev.claimedBy === 'ai' && ev.state === 'claimed') {
      // voleur : arrêté au barrage de police quelques secondes après l'arrivée de la patrouille (voir callAI)
      if (ev.kind === 'fuyard') {
        const R = st.run, atBlock = !R || R.speed < 0.5 || R.pS[R.pN - 1] - R.s < 25; // (arrivé au barrage, ou arrêté)
        if (st.sceneAt && t - st.sceneAt > FUYARD_STOP && atBlock) { resolve(ev.id, 'ai'); return; }
      }
      else if (st.sceneAt && t - st.sceneAt > SCENE_MAX) { resolve(ev.id, 'ai'); return; }
      if (!st.sceneAt && st.aiClaimT && t - st.aiClaimT > AI_LOST) {
        // secours IA jamais arrivés (bloqués en route) : loin des yeux, on fait comme s'ils étaient passés ; sous les yeux
        // du joueur, l'événement est rendu (ni « traité » sans personne, ni course fantôme) : la radio peut le proposer
        if (camDist(ev.x, ev.y, ev.z) > LOST_SEEN) { resolve(ev.id, 'ai'); return; }
        release(ev.id);
      }
    }
    // délai dépassé, trop loin, voleur parti
    const p = playerXZ();
    const far = p && ev.claimedBy !== 'player' && Math.hypot(ev.x - p.x, ev.z - p.z) > FAR_DROP;
    if (t > st.tEnd || far) {
      if (ev.kind === 'fuyard' && st.getaway && ev.claimedBy === 'player' && p && Math.hypot(ev.x - p.x, ev.z - p.z) < GETAWAY_HOLD) return; // talonné
      if (ev.kind === 'fuyard' && st.getaway && inView(ev.x, ev.y, ev.z) && t < st.tEnd + 30 && !far) return; // il s'échappe hors champ
      remove(ev, 'end');
    }
  }
  let aiGate = 0; // un appel de secours IA à la fois (deux courses lancées dans la même image se gênent au départ)
  function callAI(ev, st) {
    if (now() < aiGate) return;
    aiGate = now() + 0.6;
    const sec = ctx.traffic?.secours;
    const type = dispatchType(ev.kind, ev.service, ev.fx.y - ev.y);
    if (sec && typeof sec.dispatch === 'function') {
      let run = null, tx = ev.x, ty = ev.y, tz = ev.z, blk = -1;
      // voleur en fuite : la patrouille va BARRER sa route, FUYARD_BLOCK m devant lui (pas là où il était)
      if (ev.kind === 'fuyard' && st.run && !st.run.stopped) { blk = blockPoint(st.run); if (blk >= 0) { tx = st.run.pX[blk]; ty = st.run.pY[blk]; tz = st.run.pZ[blk]; } }
      try { run = sec.dispatch(type, { x: tx, y: ty, z: tz, eventId: ev.id }); } catch (e) { console.warn('[événements] dispatch', e); run = null; }
      if (!run && ev.kind === 'feu' && type === 'pompier_echelle') { try { run = sec.dispatch('pompier_fpt', { x: tx, y: ty, z: tz, eventId: ev.id }); } catch (e) { run = null; } } // (rue où la grande échelle ne tient pas : le fourgon)
      if (run) {
        st.run2 = run; st.aiVeh = run.vehicle || null; claim(ev.id, 'ai');
        // le voleur roule jusqu'au barrage et s'y arrête (fin de son itinéraire), le temps que la police arrive
        if (blk >= 0) { st.run.pN = blk + 1; st.run.lastH = -1; st.tEnd = Math.max(st.tEnd, now() + AI_LOST); }
        return;
      }
      if (++st.aiTries < AI_TRIES) { st.aiAt = now() + AI_RETRY; return; }
    }
    // pas de secours IA disponibles (module absent ou refus répété) : on fait comme s'ils arrivaient hors champ
    st.fake = true;
    claim(ev.id, 'ai');
    st.sceneAt = now() + rnd(25, 45);
  }
  /** Indice du point de l'itinéraire du voleur à FUYARD_BLOCK m devant lui (itinéraire prolongé s'il le faut), ou -1. */
  function blockPoint(R) {
    if (R.pN < 2) return -1;
    if (R.pS[R.pN - 1] - R.s < FUYARD_BLOCK + 20 && R.lastH >= 0) extendRun(R, FUYARD_BLOCK + 60);
    const goal = R.s + FUYARD_BLOCK;
    let j = R.i;
    while (j < R.pN - 1 && R.pS[j] < goal) j++;
    return R.pS[j] - R.s > 40 ? j : -1;
  }
  bus?.on?.('secours:scene', (e) => {
    const ev = e && e.eventId ? get(e.eventId) : null;
    const st = ev ? stages.get(ev.id) : null;
    if (st && !st.sceneAt) st.sceneAt = now();
  });

  // véhicule des secours IA barré en route (voiture vide au milieu de la rue) : un autre part tout de suite, par ailleurs
  bus?.on?.('secours:bloque', (e) => {
    const ev = e && e.eventId ? get(e.eventId) : null;
    if (!ev || ev.claimedBy !== 'ai' || !release(ev.id)) return;
    stages.get(ev.id).aiAt = now() + AI_AGAIN;
  });

  function stepLeaving(dt) {
    for (let i = leaving.length - 1; i >= 0; i--) {
      const st = leaving[i], ev = st.ev;
      st.leaveT += dt;
      if (st.shove.length) stepShoved(ev, st, dt);
      // feu que personne n'a éteint : il s'éteint de lui-même en quelques secondes (jamais d'un coup), la suie reste
      if (st.burn && !st.burn.scar) { ev.fire = Math.max(0, ev.fire - dt / 9); if (ev.fire > 0.02) drawFire(ev, st, dt, camDist(ev.fx.x, ev.fx.y, ev.fx.z)); else scar(st); }
      if (ev.kind === 'fuyard' && st.getaway && !st.run.stopped && st.leaveT < LEAVE_MAX) driveGetaway(ev, st, dt);
      const x = st.getaway ? st.getaway.pos.x : ev.x, z = st.getaway ? st.getaway.pos.z : ev.z;
      const y = st.getaway ? st.getaway.pos.y : ev.y;
      // chat sauvé encore en route (ou déjà assis et sous les yeux du joueur) : on attend qu'il ait rejoint l'enfant
      const cp = st.cat && st.catP && st.leaveT < CAT_STAY ? st.cat.group.position : null, stay = cp && camDist(cp.x, cp.y, cp.z) < 60 && (!st.catEnd || inView(cp.x, cp.y + 0.3, cp.z));
      if (st.leaveT > LEAVE_MAX || !(stay || inView(x, y + 1.5, z)) || camDist(x, y, z) > 160) {
        scar(st);
        dropStage(st);
        leaving.splice(i, 1);
      } else if (st.near && camDist(x, y, z) < UPDATE_R) {
        for (const p of st.people) { p.ch.update(dt); p.act?.(dt); }
        if (st.cat) stepCat(ev, st, dt, camDist(st.cat.group.position.x, st.cat.group.position.y, st.cat.group.position.z));
      }
    }
  }

  let nightK = 0;
  function update(dt) {
    if (!(dt > 0)) dt = 0;
    // directeur
    if (playing && next !== Infinity) {
      let live = 0;
      for (let i = 0; i < list.length; i++) if (list[i].state !== 'done') live++;
      if (live < MAX_LIVE && (next -= dt) <= 0) {
        let ev = null;
        if (firstNear) { const p = playerXZ(); ev = p ? spawn(forced, { x: p.x, z: p.z }) : null; if (ev) firstNear = false; }
        else ev = spawn(forced);
        next = ev ? nextDelay(Math.random(), ctx.quality) : 5;
      }
    }
    for (let i = list.length - 1; i >= 0; i--) {
      const ev = list[i], st = stages.get(ev.id);
      if (st) { try { stepEvent(ev, st, dt); } catch (e) { if (!st.err) { st.err = true; console.error('[événements] ' + ev.kind, e); } } }
    }
    stepLeaving(dt);
    if (fx) {
      stepScars(dt);
      // nuit : 0 de jour, 1 la nuit (crépuscule 19 h 30 – 21 h, aube 5 h 30 – 7 h)
      const h = ctx.env?.hour;
      let k = 0;
      if (fin(h)) { const s = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); }; k = Math.max(s(19.3, 20.8, h), 1 - s(5.6, 7.2, h)); }
      else k = ctx.env?.isNight?.() ? 1 : 0;
      nightK += (k - nightK) * Math.min(1, dt * 0.5 + (nightK === 0 && k > 0 ? 1 : 0));
      fx.setNight(nightK);
      fx.update(dt);
    }
    if (speech) speech.update(dt, ctx.camera);
  }

  const api = {
    list,
    spawn,
    nearest: (service, x, z, maxD) => nearestOpen(list, service, x, z, maxD),
    claim,
    resolve,
    douse,
    spray(key, from, to, power) { if (fx) fx.spray(key, from || null, to, power); },
    // hors contrat : rendre un événement réclamé (intégration : camion des secours IA pris par le joueur, abandon)
    release,
    // hors contrat (lot D) : la personne prise en charge monte dans l'ambulance du joueur
    board,
    // grande échelle : le chat saute dans la nacelle et la suit
    holdCat,
    /** Hors contrat (lot D) : secondes avant que l'événement disparaisse de lui-même (compte à rebours de la poursuite), ou null. */
    timeLeft(id) { const st = stages.get(id); return st ? Math.max(0, st.tEnd - now()) : null; },
    /** Hors contrat (lot D) : le feuillage cache-t-il (bx, by, bz) vu de (ax, ay, az) ? (choix de l'angle de la caméra) */
    leafy,
    // hors contrat (lecture, sondes)
    get(id) { return get(id); },
    get next() { return next; },
    get stats() { return { live: list.length, leaving: leaving.length, fx: fx ? fx.stats : null, people: [...stages.values()].reduce((n, s) => n + s.people.length, 0) }; },
    /** Sondes et tests : place un événement à (x, z) sans chercher de lieu (pas de mise en scène sans THREE). */
    _inject(kind, x, z, extra) {
      const spot = { h: 0, s: 0, ax: x, az: z, ux: 1, uz: 0, px: 0, pz: 1, half: 4, side: 1, sx: x, sz: z, sy: 0, street: extra?.street || '', facade: { x, z: z + 6, y: 8, gy: 0, d: 6, nx: 0, nz: -1, hw: 0.55, hh: 0.95, lft: 1.2, rgt: 1.2, up: 3, seed: 0.5, nb: [] }, tree: { x, z: z + 3, y: 0, scale: 1 } };
      return create(kind, spot);
    },
    _debug: { stages, leaving, scars },
    update,
    dispose() {
      for (const ev of [...list]) remove(ev, 'end');
      for (const st of leaving) dropStage(st);
      leaving.length = 0; scars.length = 0;
      fx?.dispose(); speech?.dispose();
    },
  };
  ctx.cityEvents = api;
  if (typeof window !== 'undefined') {
    const mz = window.__mz || (window.__mz = {});
    mz.event = (kind) => { const p = playerXZ(); return p ? spawn(kind, { x: p.x, z: p.z }) : null; };
  }
  return api;
}
