// Tracés (contrat v7, chantier V4) — module PUR, importable par le navigateur (le client n'en lit que decodeTrace et isCode).
// AUCUN import de shared/economy.js ni de shared/jobs.js (economy importe tracks.js : le cycle empêcherait serveur et
// client de démarrer) ; seul shared/catalog.js est lu.
import { VEHICLES } from './catalog.js';

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LEN = 6;
export const CP_MIN = 3, CP_MAX = 16;
export const LEG_MIN_M = 80, LEG_MAX_M = 1500;
export const LEN_MIN_M = 600, LEN_MAX_M = 8000;
export const CP_R = 25;
export const ARM_R = 30, START_R = 40; // ARM_R < START_R : un départ accepté ne peut pas être annulé tant que le joueur ne bouge pas
export const START_SPEED_MAX = 5; // m/s, pose du premier drapeau
export const COUNTDOWN_MS = 3000;
export const MOVED_MIN_RATIO = 0.9;
export const TOP_KEPT = 5;
export const NAME_MAX = 28;
export const SAMPLE_MS = 500;
export const TRACE_MAX = 600;
export const TRACKS_PER_ACCOUNT = 20;
export const KEEP_DAYS = 60;
export const DRAFT_MAX_MS = 1800000;
export const MAKE_MAX = 3, MAKE_WINDOW_MS = 1800000, MAKE_SERVER_MAX = 300;
export const HOT_MIN_RUNNERS = 2, HOT_DAYS = 14;
// mêmes VALEURS que shared/economy.js, recopiées (égalité vérifiée par tracks-pure.test.js)
export const ROUTE_SLACK = 0.8, TOP_SPEED_SLACK = 1.08, CLASS_SPEED = 62;
/** Vitesse de pointe la plus haute du catalogue : vmax de la catégorie Sport (histogramme du Parcours du jour). */
export const SPORT_SPEED_MAX = Math.max(CLASS_SPEED, ...VEHICLES.map((v) => +v.maxSpeed || 0));
/** vmax de catégorie : 'v' -> CLASS_SPEED, 's' -> SPORT_SPEED_MAX. */
export const classSpeed = (cls) => (cls === 's' ? SPORT_SPEED_MAX : CLASS_SPEED);
export const NAME_BLOCK = ['putain', 'merde', 'con', 'conne', 'cul', 'bordel', 'chier', 'chez', 'maison', 'habite', 'adresse', 'domicile',
  'ecole', 'college', 'lycee', 'tel', 'snap', 'insta', 'tiktok', 'discord', 'whatsapp'];

const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
/** Code de tracé ou d'invitation : 6 caractères de CODE_ALPHABET (majuscules). */
export function isCode(s) { return typeof s === 'string' && CODE_RE.test(s); }
/** Tire un code ; rand() -> [0, 1). */
export function newCode(rand = Math.random) {
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) s += CODE_ALPHABET[Math.min(CODE_ALPHABET.length - 1, Math.floor(rand() * CODE_ALPHABET.length))];
  return s;
}

const r1 = (v) => Math.round(v * 10) / 10;
/** [[x, z]…] depuis des paires ou un tableau plat [x0, z0, x1, z1, …]. */
function pairs(cps) {
  if (!Array.isArray(cps)) return [];
  if (cps.length && typeof cps[0] === 'number') { const out = []; for (let i = 0; i + 1 < cps.length; i += 2) out.push([cps[i], cps[i + 1]]); return out; }
  return cps;
}

/** Longueur d'un tracé : somme des segments droits (m). */
export function trackLength(cps) {
  const p = pairs(cps);
  let len = 0;
  for (let i = 1; i < p.length; i++) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  return len;
}
/** Chemin que le serveur doit avoir mesuré : le coureur part jusqu'à ARM_R en avant, l'arrivée se déclenche CP_R avant. */
export const minMoved = (len) => MOVED_MIN_RATIO * Math.max(0, len - ARM_R - CP_R);
/** Durée plancher d'un parcours de `len` mètres avec une vitesse de pointe `vmax` (m/s). */
export const trackFloorSec = (len, vmax) => (ROUTE_SLACK * len) / (TOP_SPEED_SLACK * Math.max(1, +vmax || CLASS_SPEED));
/** Durée maximale d'une course (s). */
export const runMaxSec = (len) => Math.max(120, len / 4);

/** Valide la géométrie d'un tracé : { ok } ou { ok: false, code } (too_few, too_many, too_close, too_far, too_short, too_long, out). */
export function validateTrack(cps, bounds) {
  const p = pairs(cps);
  if (p.length < CP_MIN) return { ok: false, code: 'too_few' };
  if (p.length > CP_MAX) return { ok: false, code: 'too_many' };
  for (const c of p) {
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return { ok: false, code: 'out' };
    if (bounds && (c[0] < bounds.minX || c[0] > bounds.maxX || c[1] < bounds.minZ || c[1] > bounds.maxZ)) return { ok: false, code: 'out' };
  }
  for (let i = 1; i < p.length; i++) {
    const d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    if (d < LEG_MIN_M) return { ok: false, code: 'too_close' };
    if (d > LEG_MAX_M) return { ok: false, code: 'too_far' };
  }
  const len = trackLength(p);
  if (len < LEN_MIN_M) return { ok: false, code: 'too_short' };
  if (len > LEN_MAX_M) return { ok: false, code: 'too_long' };
  return { ok: true };
}

/**
 * Podium : une entrée par joueur, tri croissant (à égalité le plus ancien devant), `keep` gardées.
 * @returns {{ list, rank, prev, changed }} rank = rang obtenu par CE temps (0 s'il n'entre pas ou n'améliore pas) ;
 *   prev = premier détrôné quand c'est un AUTRE joueur, sinon null.
 */
export function insertTop(list, e, keep = TOP_KEPT) {
  const cur = Array.isArray(list) ? list : [];
  const same = { list: cur, rank: 0, prev: null, changed: false };
  if (!e || typeof e.id !== 'string' || !(e.sec > 0)) return same;
  const sec = r1(e.sec), mine = cur.find((x) => x.id === e.id);
  if (mine && mine.sec <= sec) return same;
  const first = cur[0] || null;
  const next = cur.filter((x) => x.id !== e.id);
  next.push({ id: e.id, name: String(e.name ?? ''), sec, at: +e.at || 0 });
  next.sort((a, b) => a.sec - b.sec || a.at - b.at);
  const out = next.slice(0, keep), rank = out.findIndex((x) => x.id === e.id) + 1;
  if (!rank) return same;
  return { list: out, rank, prev: rank === 1 && first && first.id !== e.id ? { id: first.id, name: first.name, sec: first.sec } : null, changed: true };
}

/** Nom de tracé : NFC, lettres, chiffres, espace, apostrophe et tiret seulement ; espaces repliés ; 28 caractères. */
export function cleanName(raw) {
  const s = (typeof raw === 'string' ? raw : '').normalize('NFC').replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N} '-]/gu, '').replace(/ +/g, ' ').trim();
  return [...s].slice(0, NAME_MAX).join('').trim();
}
const BLOCK = new Set(NAME_BLOCK);
/** Vrai si le nom compte plus de 2 chiffres ou contient un MOT de NAME_BLOCK (minuscules, sans accents). */
export function nameBlocked(name) {
  const s = String(name ?? '');
  if ((s.match(/\p{N}/gu) || []).length > 2) return true;
  const flat = s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return flat.split(/[^a-z]+/).some((w) => BLOCK.has(w));
}
/** « de la Tour », « du Louvre », « de l'Opéra » ; sans article connu : « de X ». */
function fromPlace(name, to) {
  const s = String(name);
  if (s.startsWith('La ')) return (to ? 'à la ' : 'de la ') + s.slice(3);
  if (s.startsWith('Le ')) return (to ? 'au ' : 'du ') + s.slice(3);
  if (s.startsWith('Les ')) return (to ? 'aux ' : 'des ') + s.slice(4);
  if (s.startsWith("L'")) return (to ? "à l'" : "de l'") + s.slice(2);
  return (to ? 'à ' : 'de ') + s;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** Nom généré : « De <monument du départ> à <monument de l'arrivée> », « Boucle <monument> », « Tracé <CODE> » à défaut. */
export function autoName(city, cps, nearestLandmark, code = '') {
  const p = pairs(cps), a = p[0], b = p[p.length - 1];
  let la = null, lb = null;
  try {
    if (a && b && typeof nearestLandmark === 'function') { la = nearestLandmark(city, { x: a[0], z: a[1] }); lb = nearestLandmark(city, { x: b[0], z: b[1] }); }
  } catch { la = lb = null; }
  if (la?.name && lb?.name) return la.name === lb.name || la.id === lb.id ? `Boucle ${la.name}` : cap(`${fromPlace(la.name, false)} ${fromPlace(lb.name, true)}`);
  return code ? `Tracé ${code}` : 'Tracé';
}

// ---- codage de trace : demi-mètres entiers, premier point absolu puis deltas, zigzag + longueur variable, base64
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INV = Object.fromEntries([...B64].map((c, i) => [c, i]));
function b64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)] + (b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]) + (c === undefined ? '=' : B64[c & 63]);
  }
  return out;
}
function unb64(str) {
  const out = [];
  let acc = 0, bits = 0;
  for (const ch of str) {
    const v = B64_INV[ch];
    if (v === undefined) continue;
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); acc &= (1 << bits) - 1; }
  }
  return out;
}
function putInt(bytes, n) {
  let v = n >= 0 ? 2 * n : -2 * n - 1;
  while (v >= 128) { bytes.push((v % 128) | 128); v = Math.floor(v / 128); }
  bytes.push(v);
}
/** Trace [[x, z]…] (ou tableau plat) -> chaîne base64. */
export function encodeTrace(pts) {
  const p = pairs(pts), bytes = [];
  let px = 0, pz = 0;
  for (const q of p) {
    const x = Math.round(q[0] * 2), z = Math.round(q[1] * 2);
    putInt(bytes, x - px); putInt(bytes, z - pz);
    px = x; pz = z;
  }
  return b64(bytes);
}
/** Chaîne base64 -> [[x, z]…] (au demi-mètre). Entrée invalide : []. */
export function decodeTrace(str) {
  if (typeof str !== 'string' || !str) return [];
  const bytes = unb64(str), vals = [];
  let v = 0, mul = 1;
  for (const b of bytes) {
    v += (b & 127) * mul;
    if (b & 128) { mul *= 128; continue; }
    vals.push(v % 2 === 0 ? v / 2 : -(v + 1) / 2);
    v = 0; mul = 1;
  }
  const out = [];
  let x = 0, z = 0;
  for (let i = 0; i + 1 < vals.length; i += 2) { x += vals[i]; z += vals[i + 1]; out.push([x / 2, z / 2]); }
  return out;
}
/**
 * Ajoute un point à une trace { dt, pts: [[x, z]…] } ; CHAQUE FOIS qu'elle atteint 601 points, un point sur deux est
 * gardé et dt double (500, 1 000, 2 000, 4 000 ms).
 */
export function pushSample(trace, x, z) {
  trace.pts.push([Math.round(x * 2) / 2, Math.round(z * 2) / 2]);
  if (trace.pts.length > TRACE_MAX) { trace.pts = trace.pts.filter((_, i) => i % 2 === 0); trace.dt *= 2; }
}

const pubTop = (list) => (Array.isArray(list) ? list : []).slice(0, TOP_KEPT).map((e) => ({ id: e.id, name: e.name, sec: e.sec }));
/** Vue S.TRACK d'un document `@track:<CODE>` (cps, à plat dans le document, y redevient [[x, z]…]) ; null si mort. */
export function publicTrack(doc) {
  if (!doc || doc.dead || !Array.isArray(doc.cps)) return null;
  return { code: doc.id, city: doc.city, name: doc.name, by: { id: doc.by?.id || '', name: doc.by?.name || '' }, cps: pairs(doc.cps).map((c) => [c[0], c[1]]),
    len: doc.len, authorSec: doc.authorSec || 0, plays: doc.plays || 0, top: { v: pubTop(doc.top?.v), s: pubTop(doc.top?.s) } };
}
