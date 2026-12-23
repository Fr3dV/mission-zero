// Camions pilotables (contrat commun, point 3) : casernes de pompiers et commissariats de la ville, véhicules de
// service garés devant, gyrophare et sirène du joueur. Sous-module du gameplay (use('depots', createDepots)).
//
// ctx.service = {
//   depots    : [{ id, kind: 'caserne'|'commissariat', name, x, z, yaw }] — lieux réels de la ville (shared/cities/<ville>/
//               places.js, DEPOTS) ; x, z, yaw = place devant le dépôt (centre de la file garée, cap de la file)
//   isService(v) -> 'police' | 'pompiers' | 'vsav' | null    (pompier_vsav -> 'vsav')
//   sirenOn   : sirène (et gyrophare) du véhicule que conduit le joueur
//   setSiren(on) -> bool : refusé (false) hors d'un véhicule à gyrophare (spec.beacon) ; émet player:siren { on, vehicle }
//   sirens    : véhicules d'AUTRES joueurs sirène allumée (relevés 2 fois par seconde) — lus par le module audio
//   vehicles  : véhicules actuellement garés devant les dépôts (sondes)
// }
// Bus : émet 'player:siren' { on, vehicle } ; écoute player:enterVehicle / player:exitVehicle (gyrophare coupé à la
// descente ; à la montée il garde son état : allumé dans le camion d'une intervention — R n'y commande que la sirène —,
// éteint au dépôt), boot:done (sonde ?tp=depot, ?tp=depot<i> ou ?tp=<id du dépôt>).
// Touche R ('siren', player/input.js ; croix bas à la manette, bouton tactile au volant d'un véhicule à gyrophare).
//
// Dépôts : la file (depotpure.js, lineupOf : ambulance en tête + FPT + grande échelle, ou CCF en périphérie ; patrouille +
// break + fourgon, + camion au grand commissariat) apparaît quand le joueur passe à moins de 400 m, garée le long du
// trottoir, driver null (F permet d'y monter, sans képi : rien n'est volé) ; elle disparaît au-delà de 600 m, véhicule
// par véhicule et hors champ, jamais pendant que le joueur en conduit un. Un véhicule pris (ou poussé de plus de 2,5 m)
// quitte sa place : abandonné, il est retiré loin (> 350 m) et hors champ, comme une voiture abandonnée, et sa place se
// regarnit 90 s plus tard, hors champ. Place occupée : une voiture garée du trafic est retirée si elle est hors champ,
// sinon le véhicule du dépôt se gare un peu plus loin le long de la même bordure (depotpure.js, sideSpot). Rien n'est alloué par image ; le tri des dépôts tourne 2 fois par seconde.
// En ligne (capacité 'depot' du serveur), les emplacements sont PARTAGÉS par la salle : monter dans un véhicule de dépôt
// envoie intent:depotTake ; le serveur (shared/jobs.js, createDepotBoard) dit à tous quel emplacement est vide et quand il
// se regarnit (depot:slot, depot:state). Pris à l'instant par un autre : on redescend, un mot amical, et le véhicule
// disparaît (depot:refused). Hors-ligne ou serveur plus ancien : file locale, comme décrit ci-dessus.
// Sirène allumée : les voitures IA devant le joueur se rangent (giveWay du trafic, toutes les 0,25 s, comme secours.js).
// Sonde : window.__mz.depot(i, { drive: true | typeId }) téléporte devant le dépôt i (et monte dans un véhicule).
import { CITY_ID } from '@shared/cities.js';
import { PLACES_BY_CITY } from './places.js';
import { sirenKind } from '../traffic/fleet.js';
import { curbSlot } from '../traffic/cars.js';
import { serviceOf, vehicleLabel, lineupOf, slotsOf, depotSlotId, frontOf, sideSpot, DEPOT_GAP } from './depotpure.js';

const NEAR = 400, FAR = 600;          // apparition / retrait de la file (m du joueur)
const LOOSE_FAR = 350;                // véhicule pris puis abandonné : retiré au-delà (et hors champ)
const REFILL = 90;                    // s avant de regarnir une place vidée
const CLOSE = 150;                    // en deçà, une place ne se regarnit que hors champ
const TICK = 0.5;                     // s entre deux tris des dépôts
const MOVED = 2.5;                    // m : poussé au-delà, le véhicule n'est plus « garé au dépôt »
const GIVE_DT = 0.25, GIVE_SEC = 2.5; // voitures sommées de se ranger devant la sirène du joueur
const HINT_GAP = 40;                  // s entre deux rappels « R — gyrophare »
const RECHECK = 3, RECHECK_N = 5;     // géométrie d'une place revue toutes les 3 s, 5 fois, après l'apparition
const BUSY_WAIT = 1;                  // s avant de réessayer une place occupée
const AHEAD_GAP = 6;                  // m laissés libres devant la tête de file (elle sort tout droit)
const TAKE_TRY = 2.5, TAKE_TRIES = 3; // prise sans réponse du serveur : redemandée toutes les 2,5 s, 3 fois
const TAKE_EVICT = 5;                 // s : au-delà, un refus tardif ne fait plus descendre le joueur (il est déjà loin)
const SWAP = 0.6;                     // s : véhicule pris par un autre, laissé en place le temps que le sien apparaisse
const POP_NEAR = 250, POP_WAIT = 2.5; // dépôt activé à moins de 250 m (téléportation) : file garée 2,5 s plus tard

export function createDepots(g) {
  const { ctx, bus } = g;
  const city = ctx.city?.id || CITY_ID;
  const src = (PLACES_BY_CITY[city] || {}).DEPOTS || [];
  // état interne par dépôt : places (types, positions) et véhicules garés
  const D = src.map((d) => ({ def: d, on: false, popFrom: 0, popUntil: 0, slots: slotsOf(d, lineupOf(d)).map((s, i) => ({ ...s, key: depotSlotId(d.id, i), by: null, x0: s.x, z0: s.z, px: s.x, pz: s.z, v: null, refillAt: 0, bad: false, checks: 0, checkAt: 0 })) }));
  const slotByKey = new Map(D.flatMap((dp) => dp.slots.map((s) => [s.key, s])));
  const depots = src.map((d) => ({ id: d.id, kind: d.kind, name: d.name, x: d.x, z: d.z, yaw: d.yaw }));
  const loose = [];          // véhicules de dépôt pris par le joueur (ou poussés), plus attachés à leur place
  const parkedNow = [];      // véhicules garés devant les dépôts (relevé à chaque tri)
  const sirens = [];         // véhicules d'autres joueurs gyrophare allumé
  const S = { on: false, v: null, giveT: 0, hintT: -1e9, keep: false }; // keep : gyrophare déjà allumé à la montée, il le reste
  let ask = null;            // prise en attente de réponse { s, v, t0, at, n }
  const swaps = [];          // véhicules pris par un autre joueur, sur le point de disparaître { v, until }
  let tickT = 0;

  // ---------------------------------------------------------------- champ de la caméra (relevé à chaque tri)
  const dir = new ctx.THREE.Vector3();
  let cx = 0, cy = 0, cz = 0, dx0 = 0, dy0 = 0, dz0 = -1;
  function readCamera() {
    const cam = ctx.camera; if (!cam) return;
    cam.getWorldDirection(dir); cx = cam.position.x; cy = cam.position.y; cz = cam.position.z; dx0 = dir.x; dy0 = dir.y; dz0 = dir.z;
  }
  /** Le point est-il visible (à moins de 300 m, dans un cône assez large autour du regard) ? */
  function inView(x, z, y) {
    const dx = x - cx, dy = (y || 0) - cy, dz = z - cz, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d > 300) return false;
    if (d < 15) return true;
    return (dx * dx0 + dy * dy0 + dz * dz0) / d > 0.35;
  }

  // ---------------------------------------------------------------- service, gyrophare et sirène
  const isService = (v) => (v ? serviceOf(v.typeId) : null);
  const myVehicle = () => { const p = ctx.player; return p && p.mode === 'vehicle' ? p.vehicle || null : null; };
  function setSiren(on) {
    on = !!on;
    const v = on ? myVehicle() : S.v || myVehicle();
    if (on && !(v && v.spec?.beacon)) return false;
    if (v && v.setBeacon && v.spec?.beacon) { v.setBeacon(on || (S.keep && v === myVehicle())); v.siren = sirenKind(v.typeId); }
    const changed = S.on !== on;
    S.on = on; S.v = on ? v : null; S.giveT = 0;
    if (changed) bus.emit('player:siren', { on, vehicle: v || null });
    return true;
  }
  function onSirenKey() {
    if (ctx.player?.photo?.on) return;
    const v = myVehicle();
    if (!v) return;
    if (!v.spec?.beacon) { g.toast('Pas de gyrophare sur ce véhicule'); return; }
    setSiren(!S.on);
  }
  try { ctx.player?.input?.on?.('siren', onSirenKey); } catch (e) { console.warn('[depots] touche sirène', e); }
  bus.on('player:enterVehicle', (e) => {
    const v = e?.vehicle;
    if (v?.spec?.beacon) {
      // camion d'une intervention (secours IA) : les lumières restent allumées, la sirène est au choix (R)
      S.on = false; S.v = null; S.keep = !!v.beacon;
      if ((ctx.time || 0) - S.hintT > HINT_GAP) {
        S.hintT = ctx.time || 0;
        g.toast(S.keep ? (g.touch() ? 'Bouton gyrophare : sirène' : 'R — Sirène') : g.touch() ? 'Bouton gyrophare : lumières et sirène' : 'R — Gyrophare et sirène');
      }
    }
    if (v?.slotKey) askTake(v);
  });
  bus.on('player:exitVehicle', (e) => {
    const v = e?.vehicle;
    S.keep = false;
    if (S.on) { S.v = v || S.v; setSiren(false); }
    else if (v?.spec?.beacon && v.beacon && v.setBeacon) v.setBeacon(false);
  });

  // ---------------------------------------------------------------- emplacements partagés (serveur, capacité 'depot')
  const shared = () => !!ctx.net?.has?.('depot');
  function askTake(v) {
    const s = slotByKey.get(v.slotKey);
    if (!s || !shared()) { v.slotKey = null; return; }
    const t = ctx.time || 0;
    ask = { s, v, t0: t, at: t, n: 1 };
    bus.emit('intent:depotTake', { s: s.key });
  }
  /** Un autre joueur a été plus rapide : le véhicule que ce joueur vient de prendre s'efface. */
  function evict(name) {
    const v = ask.v, late = (ctx.time || 0) - ask.t0 > TAKE_EVICT;
    v.slotKey = null; ask = null;
    if (late) return;
    if (myVehicle() === v) ctx.player.exitVehicle?.(true);
    vanish(v);
    g.toast(`${name || 'Un autre joueur'} a été plus rapide et part avec ${vehicleLabel(v.typeId) || 'ce véhicule'}. Choisissez un autre véhicule !`, 'info');
  }
  /** Retrait sans trou : la caisse reste (intouchable) jusqu'à l'apparition de celle que conduit l'autre joueur, 0,6 s au plus. */
  function vanish(v) {
    const i = loose.indexOf(v);
    if (i >= 0) loose.splice(i, 1);
    v.remote = true; v.slotKey = null; swaps.push({ v, until: (ctx.time || 0) + SWAP });
  }
  function updateSwaps(t) {
    const list = ctx.vehicles?.list || [];
    for (let i = swaps.length - 1; i >= 0; i--) {
      const w = swaps[i];
      let gone = t >= w.until;
      for (let k = 0; k < list.length && !gone; k++) { const o = list[k]; gone = o !== w.v && o.typeId === w.v.typeId && isNet(o) && Math.abs(o.pos.x - w.v.pos.x) + Math.abs(o.pos.z - w.v.pos.z) < 10; }
      if (gone) { swaps.splice(i, 1); removeVehicle(w.v); }
    }
  }
  const isNet = (v) => !!v.remote && typeof v.id === 'string' && v.id.startsWith('net:');
  /** L'emplacement s est vide chez tout le monde (by = joueur qui l'a pris) ou regarni (by null). */
  function setTaken(s, by, name) {
    const t = ctx.time || 0;
    if (!by) { if (s.by) { s.by = null; s.refillAt = t; } return; }
    s.by = by;
    if (by === ctx.net?.id) { if (ask?.s === s) { ask.v.slotKey = null; ask = null; } return; }
    if (ask?.s === s) { evict(name); return; }
    // (véhicule garé, ou poussé un peu plus loin sans avoir été conduit)
    const v = s.v || (s.pushed?.slotKey === s.key ? s.pushed : null);
    s.pushed = null;
    if (v && v.driver == null) { s.v = null; vanish(v); }
  }
  bus.on('depot:slot', (e) => { const s = slotByKey.get(e?.s); if (s) setTaken(s, e.by, e.name); });
  bus.on('depot:state', () => { const all = ctx.store?.depots || {}; ask = null; for (const s of slotByKey.values()) setTaken(s, Object.hasOwn(all, s.key) ? all[s.key] : null); });
  bus.on('depot:refused', (e) => { if (ask && e?.s === ask.s.key && e.code === 'taken') evict(e.name); }); // (autre refus : redemandé par askUpdate)
  bus.on('net:status', (e) => { if (e?.state === 'offline') { ask = null; for (const s of slotByKey.values()) setTaken(s, null); } });
  function askUpdate(t) {
    if (!ask || t - ask.at < TAKE_TRY) return;
    if (ask.n >= TAKE_TRIES || myVehicle() !== ask.v) { ask.v.slotKey = null; ask = null; return; }
    ask.n++; ask.at = t;
    bus.emit('intent:depotTake', { s: ask.s.key });
  }

  function sirenUpdate(dt) {
    if (!S.on) return;
    const v = myVehicle();
    if (!v || v !== S.v) { setSiren(false); return; } // véhicule perdu (retiré, téléportation, réseau)
    if ((S.giveT -= dt) > 0) return;
    S.giveT = GIVE_DT;
    const sp = Math.abs(v.speed || 0);
    if (sp < 2) return;
    const cars = ctx.traffic?._debug?.cars, give = ctx.traffic?.giveWay || cars?.giveWay;
    if (!give) return;
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), s = (v.speed || 0) < 0 ? -1 : 1;
    give(v.pos.x, v.pos.y || 0, v.pos.z, fx * s, fz * s, Math.min(60, 30 + sp * 1.2), GIVE_SEC);
  }

  // ---------------------------------------------------------------- dépôts
  /** Le véhicule o chevauche-t-il le rectangle de la place s (marge le long de la file m, 0,3 m) ? */
  function overlaps(s, o, x = s.x, z = s.z, m = 0.3) {
    if (!o.pos) return false;
    const dx = o.pos.x - x, dz = o.pos.z - z;
    if (dx * dx + dz * dz > 400) return false;
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), a = dx * fx + dz * fz, l = dx * -fz + dz * fx;
    const ox = -Math.sin(o.yaw), oz = -Math.cos(o.yaw), c = Math.abs(ox * fx + oz * fz), sn = Math.sqrt(Math.max(0, 1 - c * c));
    const ol = (o.spec?.length || 4.4) / 2, ow = (o.spec?.width || 1.8) / 2;
    return Math.abs(a) < s.hl + ol * c + ow * sn + m && Math.abs(l) < s.hw + ol * sn + ow * c + 0.3;
  }
  /** La place est-elle libre (aucun véhicule ne la chevauche) ? */
  function slotFree(s, x = s.x, z = s.z, m = 0.3) {
    const list = ctx.vehicles?.list || [];
    for (let i = 0; i < list.length; i++) if (list[i] !== s.v && overlaps(s, list[i], x, z, m)) return false;
    return true;
  }
  /** Voitures garées du trafic sur la place : retirées si le joueur ne les voit pas (le trafic en garera d'autres ailleurs). */
  function clearParked(s) {
    const parked = ctx.traffic?.parked;
    if (!parked) return;
    for (let i = 0; i < parked.length; i++) {
      const v = parked[i].v;
      if (v && v.driver == null && ctx.vehicles.list.includes(v) && overlaps(s, v, s.x0, s.z0) && !inView(v.pos.x, v.pos.z, v.pos.y)) removeVehicle(v);
    }
  }
  /** Place voisine (occupant laissé là sous les yeux du joueur) : même bordure, loin des autres places de la file et du joueur. */
  function beside(dp, s) {
    const G = ctx.traffic?.graph;
    if (!G) return null;
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), p = ctx.player?.pos;
    // écart le long de la file et de côté entre la place essayée et un point
    const near = (x, z, qx, qz, a, l) => Math.abs((qx - x) * fx + (qz - z) * fz) < a && Math.abs((qx - x) * -fz + (qz - z) * fx) < l;
    nominal.x = s.x0; nominal.z = s.z0; nominal.yaw = s.yaw; nominal.hl = s.hl; nominal.hw = s.hw;
    return sideSpot(G, nominal, dp.def.side, curbSlot, (x, z, d) => {
      if (p && near(x, z, p.x, p.z, s.hl + 2, s.hw + 1)) return false;
      const gap = d > 0 ? AHEAD_GAP : DEPOT_GAP;
      for (const q of dp.slots) if (q !== s && (near(x, z, q.x0, q.z0, s.hl + q.hl + gap, 3) || near(x, z, q.x, q.z, s.hl + q.hl + gap, 3))) return false;
      return slotFree(s, x, z, 1) && !blocked(s, x, z);
    });
  }
  const nominal = { x: 0, z: 0, yaw: 0, hl: 0, hw: 0 };
  const groundY = (x, z) => { let y; try { y = ctx.heightAt(x, z); } catch { y = 0; } return Number.isFinite(y) ? y : 0; };
  /** Caisse posée en (x, z) au cap de la place : dans l'eau, ou contre un mur, un lampadaire, un arbre, un potelet ? */
  function blocked(s, x, z) {
    if (ctx.world?.isWater?.(x, z)) return true;
    const col = ctx.collision;
    if (!col?.test) return false;
    const y = groundY(x, z), fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), r = s.hw - 0.12, a = Math.max(0, s.hl - r);
    const n = Math.max(1, Math.ceil((2 * a) / r)); // cercles espacés d'au plus un rayon : toute la caisse est couverte
    for (let k = 0; k <= n; k++) { const c = -a + (2 * a * k) / n; if (col.test(x + fx * c, z + fz * c, r, y + 0.5)) return true; }
    return false;
  }
  // Recalage d'une place gênée (lampadaire au bord du trottoir, arbre…) : on glisse la caisse le long de la bordure
  // (jusqu'à ±3 m), puis vers la chaussée (jusqu'à 2,5 m, côté opposé au trottoir), sans chevaucher un autre véhicule.
  // Un véhicule occupe la bordure : jamais en double file à côté de lui, mais une place voisine (beside). Rend le point
  // retenu, BUSY si seuls d'autres véhicules gênent (place occupée : on réessaiera), null si le décor bloque tout (place
  // oubliée).
  const FIT_ALONG = [0, -1, 1, -2, 2, -3, 3], FIT_IN = [0, 0.5, 1, 1.5, 2, 2.5], BUSY = { busy: true };
  function fit(dp, s) {
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), side = dp.def.side === -1 ? -1 : 1;
    const ix = -side * Math.cos(s.yaw), iz = side * Math.sin(s.yaw); // vers l'axe de la rue (opposé au trottoir)
    let busy = false;
    for (const l of FIT_IN) {
      if (busy) return beside(dp, s) || BUSY;
      for (const a of FIT_ALONG) {
        const x = s.x0 + fx * a + ix * l, z = s.z0 + fz * a + iz * l;
        if (blocked(s, x, z)) continue;
        if (!slotFree(s, x, z)) { busy = true; continue; }
        fitPt.x = x; fitPt.z = z; return fitPt;
      }
    }
    return busy ? beside(dp, s) || BUSY : null;
  }
  const fitPt = { x: 0, z: 0 };
  function spawnSlot(dp, s, d2) {
    if (!ctx.vehicles?.spawn) return null;
    s.x = s.x0; s.z = s.z0;
    // géométrie jugée sur les collisions des tuiles chargées autour du joueur (480 m) ; revue après l'apparition
    // (voir recheck) pour le cas d'une téléportation, quand les tuiles n'étaient pas encore posées
    if (d2 < 450 * 450) {
      const f = fit(dp, s);
      if (!f) { s.bad = true; return null; }
      if (f === BUSY) { s.refillAt = (ctx.time || 0) + BUSY_WAIT; return null; }
      s.x = f.x; s.z = f.z;
    }
    if (!slotFree(s)) { s.refillAt = (ctx.time || 0) + BUSY_WAIT; return null; }
    const y = groundY(s.x, s.z);
    let v = null;
    try { v = ctx.vehicles.spawn(s.typeId, s.x, s.z, s.yaw, { y }); } catch (e) { console.warn('[depots] véhicule', e); v = null; }
    if (!v) return null;
    if (s.pushed) { s.pushed.slotKey = null; s.pushed = null; } // l'ancien véhicule de la place, poussé plus loin, ne la représente plus
    v.depot = dp.def.id; v.slotKey = s.key; v.service = serviceOf(s.typeId); v.siren = sirenKind(s.typeId);
    if (v.beacon && v.setBeacon) v.setBeacon(false);
    s.v = v; s.px = s.x; s.pz = s.z; s.checks = 0; s.checkAt = (ctx.time || 0) + RECHECK;
    return v;
  }
  /**
   * Place occupée, véhicule intact : revue de la géométrie quelques fois après l'apparition (tuiles posées entre-temps).
   * Gênée : la caisse est recalée (hors champ seulement) ; sans recalage possible, retirée hors champ et la place oubliée.
   */
  function recheck(dp, s, t) {
    if (s.checks >= RECHECK_N || t < s.checkAt) return;
    s.checkAt = t + RECHECK;
    const v = s.v;
    if (!blocked(s, s.px, s.pz)) { s.checks++; return; }
    if (inView(v.pos.x, v.pos.z, v.pos.y)) return; // on attend qu'il soit hors champ
    const f = fit(dp, s);
    if (f === BUSY) return;
    if (!f) { removeVehicle(v); s.v = null; s.bad = true; return; }
    s.x = f.x; s.z = f.z; s.px = f.x; s.pz = f.z;
    v.setTransform(f.x, f.z, s.yaw, 0, groundY(f.x, f.z));
    s.checks++;
  }
  function removeVehicle(v) { try { ctx.vehicles.remove(v); } catch (e) { /* module véhicules en cours de remplacement */ } }

  /** Garnit les places vides d'un dépôt (first : arrivée dans le rayon, même dans le champ). */
  function fill(dp, first, d2) {
    const t = ctx.time || 0;
    for (const s of dp.slots) if (!s.v && !s.by && !s.bad) clearParked(s);
    if (t < dp.popFrom) return;
    const any = first || t < dp.popUntil;
    for (const s of dp.slots) {
      if (s.v || s.by || s.bad || t < s.refillAt) continue; // (s.by : pris par un joueur de la salle)
      if (!any && d2 < CLOSE * CLOSE && inView(s.x, s.z, ctx.player?.pos?.y)) continue;
      spawnSlot(dp, s, d2);
    }
  }
  function tick() {
    readCamera();
    const p = ctx.player?.pos, list = ctx.vehicles?.list;
    if (!p || !list) return;
    const mine = myVehicle(), t = ctx.time || 0;
    parkedNow.length = 0;
    for (const dp of D) {
      const dx = dp.def.x - p.x, dz = dp.def.z - p.z, d2 = dx * dx + dz * dz;
      // véhicules garés : pris, poussés ou retirés par un autre module -> la place se libère
      for (const s of dp.slots) {
        const v = s.v; if (!v) continue;
        if (!list.includes(v)) { s.v = null; s.refillAt = t + REFILL; continue; }
        if (v.driver != null || Math.abs(v.pos.x - s.px) + Math.abs(v.pos.z - s.pz) > MOVED) { loose.push(v); if (v.driver == null) s.pushed = v; s.v = null; s.refillAt = t + REFILL; continue; }
        if (d2 < 450 * 450) recheck(dp, s, t);
        if (s.v) parkedNow.push(v);
      }
      if (!dp.on) {
        if (d2 < NEAR * NEAR) {
          dp.on = true;
          // arrivée tout près d'un coup (téléportation, départ) : on laisse 2,5 s aux tuiles (collisions) avant de garer
          // la file, même sous les yeux du joueur pendant quelques secondes
          if (d2 < POP_NEAR * POP_NEAR) { dp.popFrom = t + POP_WAIT; dp.popUntil = t + POP_WAIT + 5; }
          else fill(dp, true, d2);
        }
      } else if (d2 > FAR * FAR) {
        let left = 0;
        for (const s of dp.slots) {
          const v = s.v; if (!v) continue;
          if (v === mine || inView(v.pos.x, v.pos.z, v.pos.y)) { left++; continue; }
          removeVehicle(v); s.v = null; s.refillAt = 0;
        }
        if (!left) dp.on = false;
      } else fill(dp, false, d2);
    }
    // véhicules pris puis abandonnés : retirés loin et hors champ (jamais occupés)
    for (let i = loose.length - 1; i >= 0; i--) {
      const v = loose[i];
      if (!list.includes(v)) { loose.splice(i, 1); continue; }
      if (v.driver != null || v === mine) continue;
      const dx = v.pos.x - p.x, dz = v.pos.z - p.z;
      if (dx * dx + dz * dz > LOOSE_FAR * LOOSE_FAR && !inView(v.pos.x, v.pos.z, v.pos.y)) { loose.splice(i, 1); removeVehicle(v); }
    }
    // véhicules des autres joueurs (module réseau) : sirènes relevées pour l'audio. Joueur dont la version du jeu ne connaît
    // pas les emplacements partagés (ou serveur plus ancien) : « le même » camion apparaît pile sur notre copie garée — elle
    // s'efface et la place attend qu'il soit reparti
    sirens.length = 0;
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!isNet(v)) continue;
      if (v.beacon && !v.sirenMute) sirens.push(v);
      if (!v.spec?.service) continue;
      for (let k = 0; k < parkedNow.length; k++) {
        const pv = parkedNow[k];
        if (pv.typeId !== v.typeId || !overlaps({ x: pv.pos.x, z: pv.pos.z, yaw: pv.yaw, hl: pv.spec.length / 2, hw: pv.spec.width / 2 }, v)) continue;
        const s = slotByKey.get(pv.slotKey);
        if (s && s.v === pv) { s.v = null; s.refillAt = t + REFILL; }
        parkedNow.splice(k--, 1); removeVehicle(pv);
      }
    }
  }

  // ---------------------------------------------------------------- sondes : ?tp=depot, window.__mz.depot(i)
  /** Téléporte devant le dépôt i (indice ou id) ; opts.drive : monte dans son premier véhicule (ou celui du type donné). */
  function probe(i = 0, opts = {}) {
    const dp = typeof i === 'string' ? D.find((k) => k.def.id === i) : D[Math.max(0, Math.min(D.length - 1, i | 0))];
    if (!dp || !ctx.player?.teleport) return null;
    if (ctx.player.vehicle) ctx.player.exitVehicle?.(true);
    const f = frontOf(dp.def, dp.slots.map((s) => s.typeId));
    let y;
    try { y = ctx.world?.nearestRoadPoint?.(f.x, f.z)?.y; } catch { y = undefined; }
    ctx.player.teleport(f.x, f.z, f.yaw, y);
    readCamera();
    let v = null;
    // sans `drive`, le prochain tri active le dépôt comme à l'arrivée d'une téléportation (file garée 2,5 s après)
    if (!opts.drive && !dp.slots.some((k) => k.v)) dp.on = false;
    if (opts.drive) {
      dp.on = true; dp.popFrom = 0; fill(dp, true, 0);
      const s = dp.slots.find((k) => k.v && (opts.drive === true || k.typeId === opts.drive)) || dp.slots.find((k) => k.v);
      v = s ? s.v : null;
      if (v) ctx.player.enterVehicle?.(v);
    }
    return { id: dp.def.id, name: dp.def.name, kind: dp.def.kind, x: dp.def.x, z: dp.def.z, vehicles: dp.slots.map((s) => s.typeId), driving: v ? v.typeId : null };
  }
  bus.on('boot:done', () => {
    const id = ctx.link?.tp?.id;
    if (!id || !D.length) return;
    const m = /^depot(\d*)$/.exec(id);
    if (m) probe(m[1] ? +m[1] : 0);
    else if (D.some((k) => k.def.id === id)) probe(id);
  });
  if (typeof window !== 'undefined') {
    const mz = window.__mz || (window.__mz = {});
    mz.depot = (i, opts) => probe(i, opts || {});
  }

  ctx.service = {
    depots,
    isService,
    get sirenOn() { return S.on; },
    setSiren,
    sirens,
    vehicles: parkedNow,
    /** Interne (sondes) : état des dépôts et véhicules empruntés. */
    _debug: { depots: D, loose },
  };

  return {
    api: ctx.service,
    update(dt) {
      sirenUpdate(dt);
      if (ask) askUpdate(ctx.time || 0);
      if (swaps.length) updateSwaps(ctx.time || 0);
      if ((tickT -= dt) <= 0) { tickT = TICK; tick(); }
    },
  };
}
