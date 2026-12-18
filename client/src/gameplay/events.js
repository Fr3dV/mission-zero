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
//   spray(key, from|null, to)     jet d'eau visible entre deux points ; from null coupe le jet 'key'
//   release(id) -> bool           (intégration, hors contrat d'origine) 'claimed' -> 'open' : voir release()
//   board(id, to{x,z}, sec?) -> bool   (hors contrat, lot D) la personne prise en charge (malaise, blessé léger d'un
//                                 accident) se lève et marche jusqu'à (x, z), l'arrière de l'ambulance du joueur, en ~sec s,
//                                 puis disparaît (« à bord ») ; à 'done', les autres disent « Bon courage ! », pas « Ça va mieux »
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
import { createSpeech } from '../traffic/speech.js';
import { applyDamage } from '../vehicles/damage.js';
import { KIND_PEDESTRIAN, KIND_QUAY, F_TUNNEL, F_BRIDGE, F_ELEV, F_SERVICE, F_NOAI, F_UTURN, F_FAST } from '../traffic/graph.js';
import { createEventsFx } from './eventsfx.js';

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
const GETAWAY_LIFE = 120;              // s : le voleur disparaît s'il n'est pas rattrapé
const PLAYER_LIFE = 300;               // s de vie au moins une fois réclamé par le joueur
const AI_RETAKE = 60;                  // s : événement rendu (release) — les secours IA ne sont rappelés qu'après ce délai
const LOST_SEEN = 220;                 // m (caméra) : secours IA jamais arrivés (AI_LOST) — en deçà, l'événement est rendu, pas « traité »
const BOARD_V = 1.3, BOARD_MAX = 8;    // m/s (au moins) et s au plus : la personne prise en charge monte dans l'ambulance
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
/** Véhicule de secours IA à envoyer (catalogue shared/catalog.js). */
export function dispatchType(kind, service) {
  if (service === 'pompiers') return kind === 'chat' ? 'pompier_echelle' : 'pompier_fpt';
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

// répliques (familiales, jamais de blessure montrée)
const LINES = {
  feu: ['Au feu !', 'Appelez les pompiers !', 'Ça fume là-haut !', 'Il y a quelqu\'un ? Non, ouf !'],
  feuDone: ['Bravo les pompiers !', 'Ouf, c\'est éteint !', 'Merci !'],
  chat: ['Mon chat est coincé !', 'Pompon, descends !', 'Au secours, il a peur !'],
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
      // plutôt dans les étages hauts : au-dessus des houppiers des alignements, lisible du bout de la rue
      const floors = Math.max(1, Math.min(6, Math.floor((H - 4) / 3)));
      // (un étage plus bas une fois sur deux, seulement s'il en reste deux au-dessous : une fenêtre à 5 m ne se voit pas de loin)
      let wy = gy + 4 + 3 * Math.max(0, floors - 1 - (floors >= 3 && Math.random() < 0.5 ? 1 : 0)) + 1.4;
      if (wy > top - 1.6) wy = top - 1.6;
      return { x: fxp, z: fzp, y: wy, gy, d: lo };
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
   * le type, une façade (feu) ou un arbre réel (chat). hidden : de préférence hors du champ de la caméra.
   */
  function findSpot(kind, cx, cz, rMin, rMax, hidden) {
    const Gr = G();
    if (!Gr || !Gr.edgeCount) return null;
    const { hDrive, hKind, hFlag, hLen, hUx, hUz, hFrom, nx, nz, hWidth } = Gr;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (!Gr.randomEdgeNear(cx, cz, rMin, rMax, tmpE, 4)) continue;
      const e = tmpE.e;
      let h = 2 * e;
      if (!(hDrive[h] || hDrive[h + 1])) continue;
      if (!hDrive[h]) h ^= 1; // sens roulable
      const kd = hKind[h];
      if (kd === KIND_PEDESTRIAN || kd > KIND_QUAY) continue;
      if ((hFlag[h] | hFlag[h ^ 1]) & (F_TUNNEL | F_BRIDGE | F_ELEV | F_SERVICE | F_NOAI | F_UTURN | F_FAST)) continue;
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
        if (kind === 'feu') { spot.facade = findFacade(ax, az, px, pz, half); if (!spot.facade) continue; }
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
    return null;
  }

  // ------------------------------------------------------------------ mise en scène
  /** Personnage immobile (pose ou animation sur place). */
  function person(st, opts, x, z, yaw, anim, lines, extra) {
    if (headless) return null;
    let ch = null;
    try { ch = createCharacter(ctx, { shadow: false, color: pick(CLOTHES), skin: pick(SKINS), ...opts }); } catch (e) { console.warn('[événements] personnage', e); return null; }
    if (!ch || !ch.group) return null;
    const y = groundAt(x, z);
    ch.group.position.set(x, y + (extra?.dy || 0), z);
    ch.group.rotation.y = yaw;
    ch.setState({ anim, ...(extra?.state || null) });
    ch.snap?.();
    ctx.scene.add(ch.group);
    const p = { ch, lines, x, y, z };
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
      const ch = createCharacter(ctx, { lod: true, shadow: false, color: '#2b2b33', skin: pick(SKINS), name: 'fuyard' });
      const s = v.seat, sc = ch.scale || 1;
      v.group.add(ch.group);
      ch.group.position.set(s ? s.x : -(v.spec.width || 1.7) * 0.2, (s ? s.y : 0.45) - 0.5 * sc, s ? s.z : 0.12);
      ch.setState({ anim: 'sit', speed: 0, wheel: v.wheelPos || null, steer: 0 });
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

  /** Mise en scène « de loin » (créée tout de suite) : fenêtre embrasée, voitures accidentées, voiture du voleur. */
  function stageFar(ev, st, spot) {
    const { px, pz, ux, uz } = spot;
    if (ev.kind === 'feu' && fx) {
      const w = fx.makeWindow();
      addObj(st, w, ev.fx.x - px * 0.02, ev.fx.y, ev.fx.z - pz * 0.02, Math.atan2(-px, -pz));
      st.win = w;
    }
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
      const hc = st.hoodCar;
      if (hc) { const f = hc === B ? 1 : -1, yv = hc.yaw; ev.fx = { x: hc.pos.x - Math.sin(yv) * f * hc.spec.length * 0.45, y: hc.pos.y + 1.0, z: hc.pos.z - Math.cos(yv) * f * hc.spec.length * 0.45 }; }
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
      if (walkable(x2, z2)) person(st, { name: 'conducteur2' }, x2, z2, yawTo(x2, z2, x1, z1), 'idle', LINES.accident);
    } else if (ev.kind === 'chat' && fx) {
      const cat = fx.makeCat();
      const c = ev.fx;
      addObj(st, cat, c.x, c.y - 0.05, c.z, yawTo(c.x, c.z, sx, sz));
      st.cat = cat;
      const kx = sx + ux * 0.8, kz = sz + uz * 0.8;
      person(st, { name: 'enfant', age: 9 }, kx, kz, yawTo(kx, kz, c.x, c.z), 'point', LINES.chat);
      const mx = sx - ux * 1.1 + px * 0.4, mz = sz - uz * 1.1 + pz * 0.4;
      if (walkable(mx, mz)) person(st, { name: 'mamie', age: 72, gender: 'f' }, mx, mz, yawTo(mx, mz, c.x, c.z), 'idle', LINES.chat);
    } else if (ev.kind === 'malaise') {
      const ix = sx + px * 0.9, iz = sz + pz * 0.9; // côté façade
      const ox = walkable(ix, iz) ? ix : sx, oz = walkable(ix, iz) ? iz : sz;
      const hx = ox - px * 0.9 + ux * 0.2, hz = oz - pz * 0.9 + uz * 0.2;
      st.sitter = person(st, { name: 'malaise', age: 64 }, ox, oz, yawTo(ox, oz, hx, hz), 'sit', LINES.malaiseSit, { dy: -0.06, state: { recline: 0.05 } });
      person(st, { name: 'aidant' }, hx, hz, yawTo(hx, hz, ox, oz), 'cower', LINES.malaise);
    } else if (ev.kind === 'fuyard') {
      const vx = st.vx ?? sx, vz = st.vz ?? sz;
      st.victim = person(st, { name: 'victime', gender: 'f' }, vx, vz, st.vyaw ?? 0, 'point', LINES.fuyard);
    } else if (ev.kind === 'concert' && fx) {
      // musicien dos à la façade, étui ouvert devant lui, petit attroupement en arc de cercle
      const mx = sx + px * 1.4, mz = sz + pz * 1.4, yaw = Math.atan2(px, pz); // regarde vers la rue
      const mus = person(st, { name: 'musicien', color: '#2a6f97' }, mx, mz, yaw, 'idle', LINES.musician);
      if (mus) {
        const { guitar, box } = fx.makeGuitar();
        guitar.position.set(0.1, 1.02, -0.2); guitar.rotation.set(0.15, 0, 0.95);
        mus.ch.group.add(guitar);
        addObj(st, box, mx - px * 1.1, groundAt(mx, mz) + 0.01, mz - pz * 1.1, yaw + Math.PI / 2);
        st.musician = mus;
      }
      const n = low ? 3 : 5;
      for (let i = 0; i < n; i++) {
        const a = (i / (n - 1) - 0.5) * 2.2, r = rnd(3, 3.8);
        const x = mx - px * Math.cos(a) * r + ux * Math.sin(a) * r, z = mz - pz * Math.cos(a) * r + uz * Math.sin(a) * r;
        if (!walkable(x, z)) continue;
        person(st, { name: 'public' + i, age: i === 2 ? 10 : undefined }, x, z, yawTo(x, z, mx, mz), i % 2 ? 'clap' : 'idle', LINES.concert);
      }
    }
  }
  function dropNear(st) {
    if (!st.near) return;
    st.near = false;
    for (const p of st.people) { try { p.ch.dispose(); } catch { /* déjà retiré */ } }
    st.people.length = 0;
    // objets de près : chat, étui (la fenêtre et le triangle restent : ils sont « de loin »)
    if (st.cat) { st.cat.removeFromParent(); const k = st.objs.indexOf(st.cat); if (k >= 0) st.objs.splice(k, 1); st.cat = null; }
    st.musician = null; st.sitter = null; st.victim = null; st.boardP = null;
    for (let i = st.objs.length - 1; i >= 0; i--) if (st.objs[i].name === 'evenement:etui') { st.objs[i].removeFromParent(); st.objs.splice(i, 1); }
  }
  function dropStage(st) {
    dropNear(st);
    for (const o of st.objs) o.removeFromParent();
    st.objs.length = 0;
    if (st.seated) { try { const v = st.getaway; if (v && v.occupant === st.seated) v.occupant = null; st.seated.dispose(); } catch { /* */ } st.seated = null; }
    for (const v of st.cars) { try { ctx.vehicles?.remove?.(v); } catch { /* déjà retiré */ } }
    st.cars.length = 0;
    st.getaway = null;
  }

  // ------------------------------------------------------------------ voiture du voleur (cinématique, sur le graphe)
  const CAP = 200;
  function startGetaway(ev, st, spot) {
    const Gr = G();
    const R = st.run = { pX: new Float32Array(CAP), pY: new Float32Array(CAP), pZ: new Float32Array(CAP), pS: new Float32Array(CAP), pN: 0, lastH: -1, i: 0, s: 0, speed: 0, yaw: 0, x: 0, y: 0, z: 0, dx: 0, dz: -1, stuck: 0, giveT: 0, stopped: false };
    const h = spot.h, L = Gr.hLen[h], off = Gr.hOff0?.[h] || 1.6;
    // départ : sur la voie, à hauteur du trottoir du lieu
    const pushP = (x, z, hh, s) => {
      if (R.pN >= CAP) return;
      const y = baseHeightAt(x, z) + Gr.eleAt(hh, s);
      let ss = 0;
      if (R.pN) { ss = R.pS[R.pN - 1] + Math.hypot(x - R.pX[R.pN - 1], z - R.pZ[R.pN - 1]); if (ss - R.pS[R.pN - 1] < 0.05) return; }
      R.pX[R.pN] = x; R.pY[R.pN] = y; R.pZ[R.pN] = z; R.pS[R.pN] = ss; R.pN++;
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
  const cand = [], wts = [];
  function extendRun(R, len) {
    const Gr = G();
    if (!Gr) return;
    const { hTo, hFrom, hUx, hUz, hLen, hDrive, hKind, hFlag, outStart, outList, nx, nz } = Gr;
    const p = playerXZ();
    const goal = (R.pN ? R.pS[R.pN - 1] : 0) + len;
    while (R.lastH >= 0 && R.pN < CAP - 2 && R.pS[R.pN - 1] < goal) {
      const h = R.lastH, n = hTo[h];
      cand.length = 0; wts.length = 0;
      const ox = p ? nx[n] - p.x : 0, oz = p ? nz[n] - p.z : 0, ol = Math.hypot(ox, oz) || 1;
      for (let q = outStart[n]; q < outStart[n + 1]; q++) {
        const o = outList[q];
        if (o === (h ^ 1) || !hDrive[o] || hKind[o] === KIND_PEDESTRIAN || (hFlag[o] & (F_NOAI | F_UTURN | F_SERVICE))) continue;
        const dot = hUx[o] * hUx[h] + hUz[o] * hUz[h], away = (hUx[o] * ox + hUz[o] * oz) / ol;
        cand.push(o); wts.push(0.15 + 2.5 * Math.max(0, dot) ** 2 + 1.5 * Math.max(0, away));
      }
      if (!cand.length) { R.lastH = -1; break; }
      let tot = 0; for (const w of wts) tot += w;
      let r = Math.random() * tot, nh = cand[cand.length - 1];
      for (let k = 0; k < cand.length; k++) { r -= wts[k]; if (r <= 0) { nh = cand[k]; break; } }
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
    // couloir devant : joueur, piétons sur la chaussée, véhicules (les voitures IA s'écartent ; bloqué 3 s, il les ignore)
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
    for (let k = 0; k < list.length; k++) {
      const o = list[k];
      if (o === v || !o.pos) continue;
      if (o.driver === 'ai' && R.stuck > 3) continue;
      if (o.driver === 'police' && o !== pv) continue;
      if (Math.abs(o.pos.y - R.y) > 3) continue;
      test(o.pos.x, o.pos.z, (o.spec?.length || 4) * 0.5);
    }
    if (!pv && ctx.player?.pos) test(ctx.player.pos.x, ctx.player.pos.z, 0.4);
    const peds = ctx.traffic?.pedestrians;
    if (peds) for (let k = 0; k < peds.length; k++) { const q = peds[k]; if (q.active && q.onRoad) test(q.x, q.z, 0.4); }
    if (gap < 1e8) vt = Math.min(vt, gap <= 1.5 ? 0 : Math.sqrt(2 * 5 * (gap - 1.5)));
    if (vt < 0.5 && gap < 8 && !R.stopped) R.stuck += dt; else if (R.speed > 3) R.stuck = 0;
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
    if (R.speed > 0.3) { let da = Math.atan2(-R.dx, -R.dz) - R.yaw; da -= Math.round(da / (Math.PI * 2)) * Math.PI * 2; R.yaw += da * Math.min(1, dt * (3 + R.speed * 0.4)); }
    v.setTransform(R.x, R.z, R.yaw, R.speed, R.y);
    v.pos.y = R.y;
    if (st.seated && camDist(R.x, R.y, R.z) < 45) st.seated.update(dt);
    ev.x = R.x; ev.z = R.z; ev.y = R.y;
    const f = ev.fx; f.x = R.x; f.y = R.y + 1; f.z = R.z;
  }

  // ------------------------------------------------------------------ cycle de vie
  function create(kind, spot) {
    const t0 = now();
    const ev = {
      id: 'ev' + (++serial), kind, label: eventLabel(kind, streetPhrase(spot.street)),
      x: spot.sx, y: spot.sy, z: spot.sz, fx: { x: spot.sx, y: spot.sy + 1, z: spot.sz },
      service: serviceOf(kind, Math.random()), state: 'open', claimedBy: null, t0, fire: 0, getaway: null,
    };
    if (kind === 'feu') { ev.fire = 0.6; ev.fx = { x: spot.facade.x, y: spot.facade.y, z: spot.facade.z }; }
    if (kind === 'chat') {
      // chat sur une branche basse, au bord du houppier côté rue
      const t = spot.tree, dx = spot.sx - t.x, dz = spot.sz - t.z, l = Math.hypot(dx, dz) || 1, r = 1.7 * t.scale;
      ev.fx = { x: t.x + (dx / l) * r, y: t.y + 5.1 * t.scale, z: t.z + (dz / l) * r };
    }
    if (kind === 'malaise') ev.fx = { x: spot.sx + spot.px * 0.9, y: spot.sy + 0.6, z: spot.sz + spot.pz * 0.9 };
    if (kind === 'concert') ev.fx = { x: spot.sx + spot.px * 1.4, y: spot.sy + 1.2, z: spot.sz + spot.pz * 1.4 };
    const st = {
      spot, people: [], objs: [], cars: [], near: false, getaway: null, run: null, seated: null, win: null, cat: null, hoodCar: null,
      tEnd: t0 + (kind === 'concert' ? rnd(150, 210) : kind === 'fuyard' ? GETAWAY_LIFE : lifeOf(Math.random())),
      aiAt: ev.service ? t0 + rnd(AI_MIN, AI_MAX) : Infinity, aiTries: 0, aiClaimT: 0, sceneAt: 0, run2: null,
      talkT: rnd(1, 3), noteT: 0, doneT: 0, acc: { f: 0, s: 0, v: 0, h: 0 }, steamK: 0, catT: 0, fake: false, doneBy: null,
    };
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
      try { spot = near ? findSpot(k, p.x, p.z, NEAR_MIN, NEAR_MAX, false) || findSpot(k, p.x, p.z, NEAR_MIN, NEAR_MAX * 1.8, false) : findSpot(k, p.x, p.z, R_MIN, R_MAX, true); } catch (e) { console.warn('[événements] lieu', e); spot = null; }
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
      if (ev.claimedBy === 'player' && ev.kind !== 'fuyard') st.tEnd = Math.max(st.tEnd, now() + PLAYER_LIFE);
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
      if (st.win) st.win.visible = false;
      if (st.boardP) boarded(st); // prise en charge finie : la personne est à bord
      if (ev.kind === 'fuyard' && st.run) { st.run.stopped = true; st.getaway?.setControls?.({ blinker: 'hazard' }); } // arrêté : il se range, warnings
      if (ev.kind === 'malaise' && st.sitter) st.sitter.ch.setState({ anim: 'idle' });
      if (st.sitter) { st.sitter.ch.group.position.y = st.sitter.y; }
      if (ev.kind === 'accident') for (const v of st.cars) v.setControls?.({ blinker: null });
    }
    emit('done', ev);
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
    if (st) { st.sceneAt = 0; st.aiClaimT = 0; st.run2 = null; st.aiVeh = null; st.fake = false; st.aiTries = 0; st.aiAt = now() + AI_RETAKE; }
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
    if (ev.kind === 'chat' && st.cat && !done && Math.random() < 0.45) { speech.say({ x: ev.fx.x, y: ev.fx.y - 1.75, z: ev.fx.z }, 'Miaou !', 'worried'); return; }
    if (ev.kind === 'fuyard' && done && st.getaway && camDist(st.getaway.pos.x, st.getaway.pos.y, st.getaway.pos.z) < TALK_R && Math.random() < 0.5) {
      speech.say({ x: st.getaway.pos.x, y: st.getaway.pos.y - 0.3, z: st.getaway.pos.z }, pickLine(LINES.thief), 'surprised'); return;
    }
    if (!st.people.length) return;
    const p = st.people[(Math.random() * st.people.length) | 0];
    let lines = p.lines, mood = ev.kind === 'concert' ? 'happy' : 'worried';
    if (p === st.boardP) return; // (la personne qui monte dans l'ambulance ne parle pas)
    if (done) { lines = (st.boarded && LINES.boardDone) || LINES[ev.kind + 'Done'] || LINES.accidentDone; mood = 'happy'; if (ev.kind === 'chat' && Math.random() < 0.3) { speech.say({ x: st.catX ?? ev.fx.x, y: (st.catY ?? ev.fx.y) - 1.9, z: st.catZ ?? ev.fx.z }, 'Miaou !', 'happy'); return; } }
    else if (ev.kind === 'accident') mood = 'angry';
    if (lines && lines.length) speech.say(p.ch.group, pickLine(lines), mood);
  }
  function stepEvent(ev, st, dt) {
    const t = now();
    const c = cam();
    const ax = ev.kind === 'fuyard' && st.vx != null ? st.vx : ev.x, az = ev.kind === 'fuyard' && st.vz != null ? st.vz : ev.z;
    const d = c ? Math.hypot(ax - c.x, az - c.z) : 0;
    // de près : personnages
    if (!headless) { if (!st.near && d < NEAR_BUILD && ev.state !== 'done') { try { stageNear(ev, st); } catch (e) { console.warn('[événements] scène', e); } } else if (st.near && d > NEAR_DROP) dropNear(st); }
    if (st.boardP) stepBoard(st, dt);
    if (st.near && d < UPDATE_R) for (let i = 0; i < st.people.length; i++) st.people[i].ch.update(dt);
    talk(ev, st, dt, d);
    const fdist = camDist(ev.fx.x, ev.fx.y, ev.fx.z);
    switch (ev.kind) {
      case 'feu':
        if (ev.state !== 'done') {
          if (!(st.dousedT > t - 3)) ev.fire = Math.min(1, ev.fire + (0.4 / FIRE_GROW) * dt);
          // secours IA sans module de lot B : extinction simulée une fois « sur place »
          if (st.fake && st.sceneAt && t > st.sceneAt) douse(ev.id, dt / 25);
          if (fx && ev.state !== 'done') fx.fire(ev.fx.x, ev.fx.y, ev.fx.z, -st.spot.px, -st.spot.pz, ev.fire, dt, fdist, st.acc);
          if (st.win) st.win.visible = ev.fire > 0.08;
        } else if (st.steamK > 0) { st.steamK = Math.max(0, st.steamK - dt / 14); if (fx) fx.steam(ev.fx.x - st.spot.px * 0.6, ev.fx.y, ev.fx.z - st.spot.pz * 0.6, dt, st.steamK, st.acc); }
        break;
      case 'accident': {
        const v = st.hoodCar;
        if (v && fx && (ev.state !== 'done' || t - st.doneT < 8) && fdist < 220) fx.hood(ev.fx.x, ev.fx.y, ev.fx.z, dt, st.acc);
        break;
      }
      case 'chat':
        if (st.cat) {
          const tail = st.cat.userData.tail;
          if (tail) tail.rotation.z = Math.sin(t * 3.1) * 0.35;
          if (ev.state === 'done') {
            // le chat descend (échelle des pompiers) puis rejoint l'enfant
            st.catT = Math.min(1, st.catT + dt / 3.5);
            const k = st.catT * st.catT * (3 - 2 * st.catT), sp = st.spot;
            const gx = sp.sx + sp.ux * 0.2, gz = sp.sz + sp.uz * 0.2, gy = groundAt(gx, gz);
            st.catX = ev.fx.x + (gx - ev.fx.x) * k; st.catZ = ev.fx.z + (gz - ev.fx.z) * k; st.catY = ev.fx.y + (gy - ev.fx.y) * k;
            st.cat.position.set(st.catX, st.catY - 0.05, st.catZ);
          }
        }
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
      if (ev.kind === 'fuyard' && st.getaway && inView(ev.x, ev.y, ev.z) && t < st.tEnd + 30 && !far) return; // il s'échappe hors champ
      remove(ev, 'end');
    }
  }
  let aiGate = 0; // un appel de secours IA à la fois (deux courses lancées dans la même image se gênent au départ)
  function callAI(ev, st) {
    if (now() < aiGate) return;
    aiGate = now() + 0.6;
    const sec = ctx.traffic?.secours;
    const type = dispatchType(ev.kind, ev.service);
    if (sec && typeof sec.dispatch === 'function') {
      let run = null, tx = ev.x, ty = ev.y, tz = ev.z, blk = -1;
      // voleur en fuite : la patrouille va BARRER sa route, FUYARD_BLOCK m devant lui (pas là où il était)
      if (ev.kind === 'fuyard' && st.run && !st.run.stopped) { blk = blockPoint(st.run); if (blk >= 0) { tx = st.run.pX[blk]; ty = st.run.pY[blk]; tz = st.run.pZ[blk]; } }
      try { run = sec.dispatch(type, { x: tx, y: ty, z: tz, eventId: ev.id }); } catch (e) { console.warn('[événements] dispatch', e); run = null; }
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

  function stepLeaving(dt) {
    for (let i = leaving.length - 1; i >= 0; i--) {
      const st = leaving[i], ev = st.ev;
      st.leaveT += dt;
      if (ev.kind === 'fuyard' && st.getaway && !st.run.stopped && st.leaveT < LEAVE_MAX) driveGetaway(ev, st, dt);
      const x = st.getaway ? st.getaway.pos.x : ev.x, z = st.getaway ? st.getaway.pos.z : ev.z;
      const y = st.getaway ? st.getaway.pos.y : ev.y;
      if (st.leaveT > LEAVE_MAX || !inView(x, y + 1.5, z) || camDist(x, y, z) > 160) {
        dropStage(st);
        leaving.splice(i, 1);
      } else if (st.near && camDist(x, y, z) < UPDATE_R) for (const p of st.people) p.ch.update(dt);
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
    spray(key, from, to) { if (fx) fx.spray(key, from || null, to); },
    // hors contrat : rendre un événement réclamé (intégration : camion des secours IA pris par le joueur, abandon)
    release,
    // hors contrat (lot D) : la personne prise en charge monte dans l'ambulance du joueur
    board,
    // hors contrat (lecture, sondes)
    get(id) { return get(id); },
    get next() { return next; },
    get stats() { return { live: list.length, leaving: leaving.length, fx: fx ? fx.stats : null, people: [...stages.values()].reduce((n, s) => n + s.people.length, 0) }; },
    /** Sondes et tests : place un événement à (x, z) sans chercher de lieu (pas de mise en scène sans THREE). */
    _inject(kind, x, z, extra) {
      const spot = { h: 0, s: 0, ax: x, az: z, ux: 1, uz: 0, px: 0, pz: 1, half: 4, side: 1, sx: x, sz: z, sy: 0, street: extra?.street || '', facade: { x, z: z + 6, y: 8, gy: 0, d: 6 }, tree: { x, z: z + 3, y: 0, scale: 1 } };
      return create(kind, spot);
    },
    _debug: { stages, leaving },
    update,
    dispose() {
      for (const ev of [...list]) remove(ev, 'end');
      for (const st of leaving) dropStage(st);
      leaving.length = 0;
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
