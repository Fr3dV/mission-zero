// Parcours du jour (contrat v7, extension V4) — module PUR : un tracé de 4 points par ville et par jour, le même pour tous.
import { SPOTS_BY_CITY } from './jobs.js';

export const SALT = 'parcours-v7';
export const LEG_MIN = 700, LEG_MAX = 1400, TOTAL_MIN = 2500, TOTAL_MAX = 4200;

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const r1 = (v) => Math.round(v * 10) / 10;
const memo = new Map();

/**
 * Parcours du jour de `city` : { code: 'jour', day, city, name, cps: [4 points], len }, déterministe ; null si la ville
 * n'a pas assez de points. Points tirés sans répétition dans jobs.SPOTS_BY_CITY, 3 segments de 700 à 1 400 m à vol
 * d'oiseau, total de 2 500 à 4 200 m.
 */
export function runFor(dayKey, city) {
  const key = `${city}|${dayKey}`;
  if (memo.has(key)) return memo.get(key);
  const spots = typeof city === 'string' && Object.hasOwn(SPOTS_BY_CITY, city) ? SPOTS_BY_CITY[city] : null;
  let out = null;
  if (spots && spots.length >= 4 && typeof dayKey === 'string' && dayKey) {
    const rand = rng(hash(`${key}|${SALT}`));
    const d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    for (let tries = 0; tries < 400 && !out; tries++) {
      const path = [spots[Math.floor(rand() * spots.length)]];
      let total = 0;
      while (path.length < 4) {
        const last = path[path.length - 1];
        const ring = spots.filter((s) => !path.includes(s) && d(s, last) >= LEG_MIN && d(s, last) <= LEG_MAX && path.every((q) => d(s, q) >= LEG_MIN * 0.6));
        if (!ring.length) break;
        const pick = ring[Math.floor(rand() * ring.length)];
        total += d(pick, last);
        path.push(pick);
      }
      if (path.length === 4 && total >= TOTAL_MIN && total <= TOTAL_MAX) {
        const cps = path.map((s) => [r1(s.x), r1(s.z)]);
        let len = 0;
        for (let i = 1; i < 4; i++) len += Math.hypot(cps[i][0] - cps[i - 1][0], cps[i][1] - cps[i - 1][1]);
        out = { code: 'jour', day: dayKey, city, name: 'Parcours du jour', cps, len: Math.round(len) };
      }
    }
  }
  if (memo.size > 64) memo.clear();
  memo.set(key, out);
  return out;
}
