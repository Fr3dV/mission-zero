// Horloge et météo communes (contrat v7, « même ciel ») — module PUR, sans import ni état. FIGÉ : propriété intégrateur.
// Importé par env, net et offline (client) et par server/game.js. ts = millisecondes de l'horloge du SERVEUR
// (hors-ligne : Date.now()). Un ts négatif ou non fini est traité comme 0. Une ville inconnue est une chaîne comme une autre.

export const DAY_MS = 24 * 60 * 1000; // une journée de jeu = 24 min réelles
export const DAWN_H = 6.5, DUSK_H = 20.5, NIGHT_SHARE = 0.2; // la nuit n'occupe que 20 % du cycle
export const SLOT_MS = 4 * 60 * 1000; // tranche de météo
export const RAIN_P = 0.24;

const DAY_SHARE = 1 - NIGHT_SHARE;
const clean = (ts) => (Number.isFinite(ts) && ts > 0 ? ts : 0);

/** Hachage 32 bits (FNV-1a puis mélange final) ramené à [0, 1). */
function unit(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Heure de jeu dans [0, 24) : le jour (6 h 30 à 20 h 30) dure 80 % du cycle, la nuit 20 %. hourAt(0) = 6,5. */
export function hourAt(ts) {
  const p = (clean(ts) % DAY_MS) / DAY_MS;
  return p < DAY_SHARE
    ? DAWN_H + ((DUSK_H - DAWN_H) * p) / DAY_SHARE
    : (DUSK_H + ((24 - (DUSK_H - DAWN_H)) * (p - DAY_SHARE)) / NIGHT_SHARE) % 24;
}

/** Numéro de la tranche de météo. */
export function slotOf(ts) { return Math.floor(clean(ts) / SLOT_MS); }

const u = (city, i) => unit(`${city}|${i}`);
/** Pluie : jamais deux tranches de suite (18 % des tranches). */
const rains = (city, i) => u(city, i) < RAIN_P && u(city, i - 1) >= RAIN_P;
function nameOf(city, i) {
  if (rains(city, i)) return 'rain';
  if (rains(city, i + 1) || rains(city, i - 1) || unit(`${city}|c|${i}`) < 0.3) return 'overcast';
  return 'clear';
}

/** Météo de la ville à l'instant ts : 'clear' | 'overcast' | 'rain' (déterministe). */
export function weatherAt(city, ts) { return nameOf(city, slotOf(ts)); }

/** Prochaine tranche dont le nom diffère : { at: ms, name }. */
export function nextChange(city, ts) {
  const i0 = slotOf(ts), cur = nameOf(city, i0);
  for (let i = i0 + 1; i < i0 + 4096; i++) { const name = nameOf(city, i); if (name !== cur) return { at: i * SLOT_MS, name }; }
  return { at: (i0 + 4096) * SLOT_MS, name: cur };
}

/** Nuit : heure < 6,5 ou >= 20,5. */
export function isNightAt(ts) { const h = hourAt(ts); return h < DAWN_H || h >= DUSK_H; }
