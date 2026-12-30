// Animations procédurales. Chaque pose remplit P = [NB × 3 angles d'Euler XYZ] + [dx, dy, dz] du bassin.
// Conventions : rotation X > 0 = le membre part vers l'avant (−Z) ; buste X < 0 = penché en avant ; gauche = −X.
// Les jambes en marche/course sont résolues par cinématique inverse sur une trajectoire de cheville calée sur la
// vitesse réelle (le pied d'appui ne glisse pas).
import { BONE, NB, HIP_Y, KNEE_Y, ANKLE_Y } from './body.js';

const { H, SP, CH, NK, HD, AL, FL, HL, AR, FR, HR, TL, SL, FTL, TR, SR, FTR } = BONE;
export const PN = NB * 3 + 3, DX = NB * 3, DY = NB * 3 + 1, DZ = NB * 3 + 2;
export const SIT_ROOT_Y = 0.5; // hauteur du bassin (os racine) au-dessus de l'origine du groupe en pose assise
const L1 = HIP_Y - KNEE_Y, L2 = KNEE_Y - ANKLE_Y, REACH = (L1 + L2) * 0.995;
const TAU = Math.PI * 2;
const set = (P, b, x, y = 0, z = 0) => { P[b * 3] = x; P[b * 3 + 1] = y; P[b * 3 + 2] = z; };
const pos = (v) => (v > 0 ? v : 0);
const fr = (v) => v - Math.floor(v);
const sm = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Jambe : phase p (0 = pose du talon), fraction d'appui beta, course d'appui Sh, hauteur de levée, hauteur de hanche. */
function leg(P, T, S, F, p, beta, Sh, lift, hipY, pelvisPitch, run) {
  let f, fp, ya; const shift = run ? 0.1 : 0.04;
  if (p < beta) { // appui : le pied reste au sol, la hanche avance
    const u = p / beta;
    fp = u < 0.16 ? 0.3 * (1 - u / 0.16) * (run ? 0.3 : 1) : u > 0.62 ? -0.8 * Math.pow((u - 0.62) / 0.38, 1.6) : 0;
    f = Sh * (0.5 - u) - shift;
    if (fp < 0) { const a = -fp; f += 0.08 * Math.sin(a) + 0.14 * (1 - Math.cos(a)); ya = ANKLE_Y + 0.14 * Math.sin(a); }
    else ya = ANKLE_Y + 0.05 * Math.sin(fp);
  } else { // balancement
    const q = (p - beta) / (1 - beta), e = sm(q), a0 = 0.8;
    const f0 = -Sh * 0.5 - shift + 0.08 * Math.sin(a0) + 0.14 * (1 - Math.cos(a0)), y0 = ANKLE_Y + 0.14 * Math.sin(a0);
    const hs = run ? 0.09 : 0.3;
    f = f0 + (Sh * 0.5 - shift - f0) * e;
    fp = -a0 * (1 - sm(Math.min(1, q * 1.5))) + hs * sm((q - 0.55) / 0.45);
    ya = y0 + (ANKLE_Y + 0.05 * Math.sin(hs) - y0) * e + lift * Math.pow(Math.sin(Math.PI * Math.pow(q, 0.75)), 1.2);
  }
  const dy = hipY - ya;
  let d = Math.hypot(f, dy);
  if (d > REACH) d = REACH;
  const th = Math.atan2(f, dy) + Math.acos(Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const k = Math.PI - Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2))));
  P[T * 3] = th - pelvisPitch; P[S * 3] = -k; P[F * 3] = fp - (th - k);
}

/** Attitude propre au personnage (bras) : mains dans les poches, bras croisés, téléphone, mains dans le dos, main sur la hanche. */
function attitude(P, g, w, walking, t) {
  const a = g.att;
  if (!a || a === 'relax' || w <= 0) return;
  const mix = (b, x, y, z, k = w) => { P[b * 3] += (x - P[b * 3]) * k; P[b * 3 + 1] += (y - P[b * 3 + 1]) * k; P[b * 3 + 2] += (z - P[b * 3 + 2]) * k; };
  if (a === 'pockets') {
    mix(AL, -0.2, -0.35, -0.08); mix(AR, -0.2, 0.35, 0.08); mix(FL, 0.66, 0, 0.1); mix(FR, 0.66, 0, -0.1); mix(HL, -0.25, 0, 0); mix(HR, -0.25, 0, 0);
    P[CH * 3] -= 0.03 * w; P[NK * 3] += 0.03 * w;
  } else if (a === 'phone') {
    const sc = Math.sin(t * 0.7 + g.phase) * 0.03;
    mix(AR, 0.5, 0.55, 0.02); mix(FR, 1.95 + sc, 0, 0); mix(HR, -0.2, 0, 0);
    P[NK * 3] += (-0.28 - P[NK * 3]) * w * 0.9; P[HD * 3] += (-0.22 - P[HD * 3]) * w * 0.9; P[HD * 3 + 1] *= 1 - 0.8 * w; P[NK * 3 + 1] *= 1 - 0.8 * w; P[CH * 3] -= 0.05 * w;
  } else if (walking) return;
  else if (a === 'crossed') {
    mix(AL, 0.28, -1.15, 0.04); mix(AR, 0.36, 1.15, -0.04); mix(FL, 1.62, 0, 0); mix(FR, 1.5, 0, 0); mix(HL, 0.1, 0, 0); mix(HR, 0.1, 0, 0);
    P[CH * 3] -= 0.03 * w; P[SP * 3] += 0.04 * w;
  } else if (a === 'behind') {
    mix(AL, -0.42, -1.4, -0.06); mix(AR, -0.42, 1.4, 0.06); mix(FL, 1.05, 0, 0); mix(FR, 1.2, 0, 0);
    P[CH * 3] += 0.04 * w; P[SP * 3] += 0.03 * w;
  } else if (a === 'hip') {
    const s = g.side < 0 ? AL : AR, f = g.side < 0 ? FL : FR, k = g.side < 0 ? -1 : 1;
    mix(s, -0.18, 1.15 * k, 0.5 * k); mix(f, 1.55, 0, 0); mix(g.side < 0 ? HL : HR, -0.5, 0, 0);
  }
}

export const POSES = {
  idle(P, t, g) {
    const ph = g.phase, br = Math.sin(t * 1.55 + ph), w = Math.sin(t * 0.33 + ph * 2), w2 = Math.sin(t * 0.21 + ph);
    // hanché : le poids repose surtout sur une jambe, avec de lents transferts
    const sh = Math.max(-1, Math.min(1, (g.side || 1) * (0.62 + 0.22 * w2) + 0.3 * w * Math.max(0, Math.sin(t * 0.07 + ph))));
    const lookY = (Math.sin(t * 0.27 + ph * 3) + 0.6 * Math.sin(t * 0.61 + ph)) * 0.2 * g.look, lookX = Math.sin(t * 0.19 + ph * 5) * 0.05;
    const fid = Math.sin(t * 0.9 + ph) * Math.sin(t * 0.37 + ph * 2) * 0.03; // micro-mouvements
    set(P, H, -g.stoop * 0.3, 0.05 * sh, 0.055 * sh);
    set(P, SP, 0.012 * br - g.stoop * 0.5, -0.025 * sh, -0.05 * sh);
    set(P, CH, -0.025 + 0.028 * br - g.stoop * 0.6, lookY * 0.15 - 0.02 * sh, -0.03 * sh + fid * 0.3);
    set(P, NK, 0.04 + g.stoop * 0.6 + lookX, lookY * 0.35, 0.012 * sh);
    set(P, HD, -0.03 - 0.012 * br, lookY * 0.5, 0.025 * sh * g.look - fid * 0.4);
    // bras relâchés le long du corps : coudes un peu fléchis, avant-bras vers les cuisses
    set(P, AL, 0.05 + 0.01 * br - 0.03 * sh + fid, -0.22, 0.015 - 0.01 * br); set(P, AR, 0.05 + 0.01 * br + 0.03 * sh - fid, 0.22, -0.015 + 0.01 * br);
    set(P, FL, 0.3 + 0.02 * br + 0.06 * Math.max(0, -sh), 0, 0.07); set(P, FR, 0.3 + 0.02 * br + 0.06 * Math.max(0, sh), 0, -0.07);
    set(P, HL, 0.14, 0, 0.05); set(P, HR, 0.14, 0, -0.05);
    attitude(P, g, 1, false, t);
    // jambe d'appui tendue, l'autre fléchie et un peu ouverte
    const fl = pos(sh) * 0.17, frr = pos(-sh) * 0.17;
    set(P, TL, 0.03 + fl, g.toeOut + 0.12 * pos(sh), -0.03 - 0.055 * sh); set(P, TR, 0.03 + frr, -g.toeOut - 0.12 * pos(-sh), 0.03 - 0.055 * sh);
    set(P, SL, -0.05 - fl * 2); set(P, SR, -0.05 - frr * 2);
    set(P, FTL, 0.02 + fl, 0, 0); set(P, FTR, 0.02 + frr, 0, 0);
    P[DX] = -0.026 * sh; P[DY] = -0.003 + 0.002 * br - 0.006 * Math.abs(sh); P[DZ] = 0;
  },

  walk(P, t, g, phi, v) {
    const stride = (0.68 + 0.44 * v) / g.cadence;
    const beta = Math.min(0.57, 0.8 / stride), Sh = beta * stride;
    const pL = fr(phi / TAU), pR = fr(pL + 0.5), k = Math.min(1.2, Sh / 0.8);
    const r = Sh / 2 - 0.04, base = ANKLE_Y + 0.015 + Math.sqrt(Math.max(0.3, REACH * REACH - r * r));
    const mid = Math.cos(TAU * 2 * (pL - beta / 2));
    const hipY = Math.min(HIP_Y - 0.004, base + Math.max(0, Math.min(0.03 * g.bounce, HIP_Y - 0.006 - base)) * (0.5 + 0.5 * mid));
    const lat = Math.cos(TAU * (pL - beta / 2)), c = Math.cos(TAU * pL);
    const pitch = -0.025 - g.stoop * 0.3 - 0.012 * v;
    set(P, H, pitch, -0.085 * k * c, -0.045 * g.sway * lat);
    set(P, SP, -0.015 - g.stoop * 0.5, 0.05 * k * c, 0.026 * g.sway * lat);
    set(P, CH, -0.01 - g.stoop * 0.6, 0.09 * k * c, 0.014 * g.sway * lat);
    set(P, NK, 0.03 + g.stoop * 0.6, -0.03 * k * c, 0);
    set(P, HD, 0.015, -0.025 * k * c, 0.004 * lat);
    const a = 0.34 * g.arm * k, sw = Math.cos(TAU * pL - 0.25);
    const sw2 = Math.cos(TAU * pL - 0.25 - 0.55); // l'avant-bras suit avec un temps de retard
    set(P, AL, -a * sw + 0.03, -0.18, -0.012); set(P, AR, a * sw + 0.03, 0.18, 0.012);
    set(P, FL, 0.22 + 0.3 * g.arm * pos(-sw2) + 0.06 * v, 0, 0.06); set(P, FR, 0.22 + 0.3 * g.arm * pos(sw2) + 0.06 * v, 0, -0.06);
    set(P, HL, 0.12, 0, 0.05); set(P, HR, 0.12, 0, -0.05);
    set(P, TL, 0, g.toeOut, -0.015 + 0.03 * g.sway * lat); set(P, TR, 0, -g.toeOut, 0.015 + 0.03 * g.sway * lat);
    set(P, SL, 0); set(P, SR, 0); set(P, FTL, 0); set(P, FTR, 0);
    leg(P, TL, SL, FTL, pL, beta, Sh, 0.085, hipY, pitch, false);
    leg(P, TR, SR, FTR, pR, beta, Sh, 0.085, hipY, pitch, false);
    attitude(P, g, 0.85, true, t);
    P[DX] = -0.02 * g.sway * lat; P[DY] = hipY - HIP_Y; P[DZ] = 0;
  },

  run(P, t, g, phi, v) {
    const stride = (1.25 + 0.34 * v) / g.cadence, Sh = Math.min(0.78, 0.46 + 0.05 * v), beta = Sh / stride;
    const pL = fr(phi / TAU), pR = fr(pL + 0.5);
    const r = Sh / 2 - 0.1, base = Math.min(0.868, ANKLE_Y + 0.015 + Math.sqrt(Math.max(0.3, REACH * REACH - r * r)));
    const osc = Math.cos(TAU * 2 * (pL - beta / 2)); // +1 au milieu de l'appui, −1 en suspension
    const hipY = Math.min(HIP_Y, base - 0.028 * (0.5 + 0.5 * osc) + 0.03 * g.bounce * (0.5 - 0.5 * osc));
    const lat = Math.cos(TAU * (pL - beta / 2)), c = Math.cos(TAU * pL);
    const pitch = -0.13 - 0.012 * v - g.stoop * 0.3;
    set(P, H, pitch, -0.15 * c, -0.04 * lat);
    set(P, SP, -0.07, 0.1 * c, 0.02 * lat);
    set(P, CH, -0.05, 0.19 * c, 0.012 * lat);
    set(P, NK, 0.1, -0.07 * c, 0);
    set(P, HD, 0.12, -0.07 * c, 0);
    const a = 0.72 * (0.8 + 0.2 * g.arm), sw = Math.cos(TAU * pL - 0.2);
    set(P, AL, -a * sw + 0.1, 0.15, -0.1); set(P, AR, a * sw + 0.1, -0.15, 0.1);
    set(P, FL, 1.45 - 0.3 * sw, 0, 0.3); set(P, FR, 1.45 + 0.3 * sw, 0, -0.3);
    set(P, HL, 0.15, 0, 0.1); set(P, HR, 0.15, 0, -0.1);
    set(P, TL, 0, 0.03, -0.015); set(P, TR, 0, -0.03, 0.015);
    set(P, SL, 0); set(P, SR, 0); set(P, FTL, 0); set(P, FTR, 0);
    leg(P, TL, SL, FTL, pL, beta, Sh, 0.3, hipY, pitch, true);
    leg(P, TR, SR, FTR, pR, beta, Sh, 0.3, hipY, pitch, true);
    P[DX] = -0.012 * lat; P[DY] = hipY - HIP_Y; P[DZ] = 0;
  },

  sit(P, t, g, phi, v, st) {
    const br = Math.sin(t * 1.5 + g.phase), r = st.recline, steer = st.steer || 0;
    set(P, H, r, 0, 0);
    set(P, SP, -0.05, 0, -0.03 * steer);
    set(P, CH, -0.04 + 0.014 * br, -0.04 * steer, -0.03 * steer);
    set(P, NK, -r * 0.45, -0.1 * steer, 0);
    set(P, HD, -r * 0.4, -0.12 * steer + 0.04 * Math.sin(t * 0.4 + g.phase), 0.04 * steer);
    set(P, AL, 1.0 - r * 0.5, 0, 0.1); set(P, AR, 1.0 - r * 0.5, 0, -0.1);
    set(P, FL, 0.6, 0, 0.1); set(P, FR, 0.6, 0, -0.1);
    set(P, HL, 0.25, 0, 0); set(P, HR, 0.25, 0, 0);
    set(P, TL, 1.36 - r, 0, -0.1); set(P, TR, 1.4 - r, 0, 0.09);
    set(P, SL, -1.0); set(P, SR, -0.82);
    set(P, FTL, 0.2); set(P, FTR, 0.05);
    P[DX] = 0; P[DY] = SIT_ROOT_Y - 0.94; P[DZ] = 0;
  },

  /** Assis sur une chaise (origine du groupe au sol, assise à ~0,45 m) : buste droit ou penché, une main sur la table, l'autre tient une tasse. */
  sit_chair(P, t, g) {
    const br = Math.sin(t * 1.5 + g.phase), fwd = g.hurry > 0.55 ? -0.2 : 0.06, crossed = g.look > 1.05, k = g.side || 1;
    const sip = sm(Math.sin(t * 0.55 + g.phase * 4) * 5 - 3.6); // de temps en temps, la tasse monte aux lèvres
    set(P, H, fwd * 0.6, 0, 0); set(P, SP, fwd * 0.4 - 0.03, 0, 0); set(P, CH, -0.03 + 0.016 * br, 0.05 * Math.sin(t * 0.23 + g.phase), 0);
    set(P, NK, 0.03 - fwd * 0.5 + 0.1 * sip, 0.22 * Math.sin(t * 0.31 + g.phase * 2) * g.look, 0); set(P, HD, -0.02, 0.2 * Math.sin(t * 0.31 + g.phase * 2) * g.look, 0);
    const A1 = k > 0 ? AL : AR, F1 = k > 0 ? FL : FR, H1 = k > 0 ? HL : HR, A2 = k > 0 ? AR : AL, F2 = k > 0 ? FR : FL, H2 = k > 0 ? HR : HL;
    set(P, A1, 0.62 - fwd, 0, -0.12 * k); set(P, F1, 0.95, 0, 0.35 * k); set(P, H1, 0.05);           // main posée sur la table
    set(P, A2, 0.55 - fwd + 0.35 * sip, 0, 0.1 * k); set(P, F2, 1.0 + 1.05 * sip, 0, -0.25 * k); set(P, H2, -0.2); // main à la tasse
    const hx = fwd * 0.6;
    if (crossed) { // jambes croisées
      const T1 = k > 0 ? TR : TL, S1 = k > 0 ? SR : SL, F1b = k > 0 ? FTR : FTL, T2 = k > 0 ? TL : TR, S2 = k > 0 ? SL : SR;
      set(P, T2, 1.5 - hx, 0, 0.03 * k); set(P, S2, -1.5);
      set(P, T1, 1.72 - hx, 0, -0.24 * k); set(P, S1, -1.25); set(P, F1b, -0.35 + 0.08 * Math.sin(t * 1.9 + g.phase));
    } else {
      set(P, TL, 1.5 - hx, 0.05, -0.1); set(P, TR, 1.5 - hx, -0.05, 0.1);
      set(P, SL, -1.5 - 0.25 * (g.hurry < 0.3 ? 1 : 0)); set(P, SR, -1.42);
      set(P, FTL, 0.02 + 0.25 * (g.hurry < 0.3 ? 1 : 0)); set(P, FTR, -0.06);
    }
    P[DX] = 0; P[DY] = 0.52 - 0.94; P[DZ] = 0;
  },

  jump(P) {
    set(P, H, -0.08); set(P, SP, -0.04); set(P, CH, -0.04); set(P, NK, 0.05); set(P, HD, 0.05);
    set(P, AL, 0.75, 0, -0.3); set(P, AR, -0.35, 0, 0.3);
    set(P, FL, 0.8); set(P, FR, 0.5); set(P, HL, 0.1); set(P, HR, 0.1);
    set(P, TL, 0.95); set(P, TR, -0.1);
    set(P, SL, -1.25); set(P, SR, -0.5);
    set(P, FTL, -0.1); set(P, FTR, -0.5);
    P[DX] = 0; P[DY] = 0; P[DZ] = 0;
  },

  fall(P, t) {
    const w = Math.sin(t * 9) * 0.05;
    set(P, H, 0.02); set(P, SP, 0.02); set(P, CH, 0.03); set(P, NK, 0); set(P, HD, -0.08);
    set(P, AL, 0.15 + w, 0, -0.95); set(P, AR, 0.15 - w, 0, 0.95);
    set(P, FL, 0.35); set(P, FR, 0.35); set(P, HL, 0.1); set(P, HR, 0.1);
    set(P, TL, 0.4, 0, -0.08); set(P, TR, 0.05, 0, 0.08);
    set(P, SL, -0.55); set(P, SR, -0.3);
    set(P, FTL, -0.3); set(P, FTR, -0.3);
    P[DX] = 0; P[DY] = 0; P[DZ] = 0;
  },
};
// ------------------------------------------------------------------------------------------------ chocs et réactions
const lerpP = (P, A, B, k) => { for (let i = 0; i < PN; i++) P[i] = A[i] + (B[i] - A[i]) * k; };
const _A = new Float32Array(PN), _B = new Float32Array(PN);

/** Pose allongée de base (dos / ventre / côté), variée par r1, r2 ∈ [0, 1]. floor = hauteur du bassin au sol. */
export function liePose(P, face, r1, r2, floor) {
  P.fill(0);
  const s1 = r1 < 0.5 ? -1 : 1;
  if (face === 'back') {
    set(P, SP, -0.04); set(P, CH, 0.03); set(P, NK, 0.08, 0.25 * s1, 0); set(P, HD, 0.05, 0.3 * s1, 0);
    set(P, AL, 0.05, 0, -(0.45 + 0.9 * r2)); set(P, AR, 0.08, 0, 0.5 + 0.8 * (1 - r2));
    set(P, FL, 0.35 + 0.5 * r1, 0, 0); set(P, FR, 0.5 * r2 + 0.2, 0, 0); set(P, HL, 0.2); set(P, HR, 0.15);
    set(P, TL, 0.08 + 0.45 * (1 - r1), 0.15, -0.16); set(P, TR, 0.1 + 0.5 * r1, -0.2, 0.2);
    set(P, SL, -0.15 - 0.9 * (1 - r1)); set(P, SR, -0.2 - 0.95 * r1);
    set(P, FTL, -0.35); set(P, FTR, -0.3);
  } else if (face === 'front') {
    set(P, SP, 0.04); set(P, CH, 0.03); set(P, NK, -0.12, 0.45 * s1, 0); set(P, HD, -0.1, 0.45 * s1, 0);
    set(P, AL, -0.1, 0, -(1.5 + 0.8 * r2)); set(P, AR, -0.1, 0, 1.3 + 0.9 * (1 - r2));
    set(P, FL, 0.9 + 0.6 * r1, 0, 0); set(P, FR, 1.1 - 0.5 * r1, 0, 0); set(P, HL, -0.1); set(P, HR, -0.1);
    set(P, TL, -0.04, 0.1, -0.12 - 0.2 * r2); set(P, TR, -0.04, -0.1, 0.14 + 0.25 * (1 - r2));
    set(P, SL, -0.1 - 0.35 * r1); set(P, SR, -0.12 - 0.3 * (1 - r1));
    set(P, FTL, -0.85); set(P, FTR, -0.8);
  } else {
    set(P, SP, -0.18); set(P, CH, -0.14); set(P, NK, 0.1, 0, 0.12 * s1); set(P, HD, 0.1, 0, 0.1 * s1);
    set(P, AL, 0.75 + 0.3 * r2, 0, -0.1); set(P, AR, 0.5 + 0.4 * r1, 0, 0.1);
    set(P, FL, 0.9, 0, 0); set(P, FR, 0.7 + 0.4 * r2, 0, 0); set(P, HL, 0.2); set(P, HR, 0.2);
    set(P, TL, 0.85 - 0.3 * r1, 0, -0.04); set(P, TR, 0.5 + 0.35 * r1, 0, 0.04);
    set(P, SL, -1.25 + 0.3 * r2); set(P, SR, -0.85 - 0.3 * r2);
    set(P, FTL, -0.3); set(P, FTR, -0.3);
  }
  P[DY] = floor - 0.94;
}

Object.assign(POSES, {
  /** Déséquilibre : le buste part dans le sens de la poussée, un pas de rattrapage, bras en balancier. st.stS : 0..1 */
  stumble(P, t, g, phi, v, st) {
    POSES.idle(P, t, g);
    const s = st.stS || 0, lx = st.stX || 0, lz = st.stZ ?? -1;
    const a = Math.sin(Math.PI * Math.min(1, s * 1.25)) * (1 - 0.45 * s), w = Math.sin(s * 15) * (1 - s);
    P[H * 3] += a * 0.32 * lz; P[H * 3 + 2] += -a * 0.26 * lx;
    P[SP * 3] += a * 0.2 * lz + 0.1 * w * a; P[SP * 3 + 2] += -a * 0.12 * lx;
    P[CH * 3] += a * 0.12 * lz; P[NK * 3] += -a * 0.25 * lz; P[HD * 3] += 0.1 * w * a;
    // pas de rattrapage : la jambe du côté de la poussée part, l'autre fléchit
    const side = lx > 0.25 ? 1 : lx < -0.25 ? -1 : (g.phase % 2 < 1 ? 1 : -1), T1 = side > 0 ? TR : TL, S1 = side > 0 ? SR : SL, T2 = side > 0 ? TL : TR, S2 = side > 0 ? SL : SR;
    const step = Math.sin(Math.PI * Math.min(1, s * 1.6));
    P[T1 * 3] += step * (0.55 * -lz + 0.15); P[T1 * 3 + 2] += step * 0.3 * lx; P[S1 * 3] -= step * 0.5;
    P[T2 * 3] += a * 0.25 + a * 0.15 * lz; P[S2 * 3] -= a * 0.5;
    set(P, AL, 0.2 * a + 0.5 * w * a - 0.3 * a * lz, 0, -0.06 - 0.95 * a); set(P, AR, 0.2 * a - 0.5 * w * a - 0.3 * a * lz, 0, 0.06 + 0.8 * a);
    P[FL * 3] += 0.5 * a; P[FR * 3] += 0.35 * a;
    P[DX] += a * 0.1 * lx; P[DZ] += a * 0.12 * lz; P[DY] -= a * 0.07;
  },

  /** Au sol : pose issue de la chute (st.lie), respiration, puis une main vient à la tête ou au genou. */
  lying(P, t, g, phi, v, st) {
    const L = st.lie; for (let i = 0; i < PN; i++) P[i] = L[i];
    const br = Math.sin(t * 2.1 + g.phase), hold = sm(((st.lieT || 0) - 0.9) / 0.9);
    P[CH * 3] += 0.025 * br; P[SP * 3] += 0.012 * br; P[HD * 3 + 1] += 0.06 * Math.sin(t * 0.9);
    if (hold > 0 && st.face !== 'front') {
      const k = hold * (0.9 + 0.1 * Math.sin(t * 1.3));
      if (g.phase % 1 < 0.55) { // se tient la tête
        P[AR * 3] += (2.0 - P[AR * 3]) * k; P[AR * 3 + 2] += (0.35 - P[AR * 3 + 2]) * k; P[FR * 3] += (2.15 - P[FR * 3]) * k;
      } else if (st.face === 'back') { // ramène un genou et le tient
        P[TR * 3] += (1.35 - P[TR * 3]) * k; P[SR * 3] += (-1.9 - P[SR * 3]) * k;
        P[AR * 3] += (1.05 - P[AR * 3]) * k; P[AR * 3 + 2] += (0.1 - P[AR * 3 + 2]) * k; P[FR * 3] += (0.35 - P[FR * 3]) * k;
        P[SP * 3] -= 0.12 * k; P[NK * 3] += 0.2 * k;
      }
    }
  },

  /** Se relève (st.gu : 0..1) : se ramasse en appui sur les mains, accroupi, puis pousse sur les jambes. */
  getup(P, t, g, phi, v, st) {
    const u = st.gu || 0, C = _A;
    // pose accroupie (appuis au sol)
    C.fill(0);
    const hip0 = 0.37, d0 = hip0 - ANKLE_Y;
    const th0 = Math.acos((L1 * L1 + d0 * d0 - L2 * L2) / (2 * L1 * d0)), k0 = Math.PI - Math.acos((L1 * L1 + L2 * L2 - d0 * d0) / (2 * L1 * L2));
    set(C, H, -0.8); set(C, SP, -0.3); set(C, CH, -0.18); set(C, NK, 0.45); set(C, HD, 0.35);
    set(C, AL, 1.0, 0, -0.25); set(C, AR, 0.85, 0, 0.3); set(C, FL, 0.25); set(C, FR, 0.3); set(C, HL, -0.6); set(C, HR, -0.6);
    set(C, TL, th0 + 0.8, 0.12, -0.22); set(C, TR, th0 + 0.72, -0.12, 0.25); set(C, SL, -k0); set(C, SR, -k0 + 0.1);
    set(C, FTL, 0.55 - (th0 - k0)); set(C, FTR, 0.5 - (th0 - k0));
    C[DY] = hip0 - HIP_Y; C[DZ] = 0.04;
    if (u < 0.55) {
      lerpP(P, st.lie, C, sm(u / 0.55));
      // les jambes se replient avant que le buste ne se redresse (sinon elles traverseraient le sol)
      const kl = sm(u / 0.3), L = st.lie;
      for (const b of [TL, SL, FTL, TR, SR, FTR]) for (let j = 0; j < 3; j++) P[b * 3 + j] = L[b * 3 + j] + (C[b * 3 + j] - L[b * 3 + j]) * kl;
      return;
    }
    // redressement : le bassin monte, les jambes se déplient (IK), le buste se redresse
    const b = sm((u - 0.55) / 0.45), b2 = sm((u - 0.62) / 0.38);
    POSES.idle(_B, t, g);
    lerpP(P, C, _B, b2);
    const hipY = hip0 + (HIP_Y - 0.006 - hip0) * b, d = Math.min(REACH, hipY - ANKLE_Y);
    const th = Math.acos(Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))), k = Math.PI - Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2))));
    const pitch = P[H * 3];
    P[TL * 3] = th - pitch; P[TR * 3] = th - pitch - 0.05; P[SL * 3] = -k; P[SR * 3] = -k;
    P[FTL * 3] = -(th - k) * (1 - 0.3 * (1 - b)); P[FTR * 3] = P[FTL * 3];
    // mains en appui sur les cuisses au milieu du mouvement
    const push = Math.sin(Math.PI * b) * 0.8;
    P[AL * 3] += (0.55 - P[AL * 3]) * push; P[AR * 3] += (0.55 - P[AR * 3]) * push; P[FL * 3] += (0.5 - P[FL * 3]) * push; P[FR * 3] += (0.5 - P[FR * 3]) * push;
    P[DY] = hipY - HIP_Y; P[DZ] = 0.04 * (1 - b);
  },

  /** Empoignade (vol de voiture) : les deux bras partent vers la portière, puis tirent en pivotant. st.grT : 0..1 */
  grab(P, t, g, phi, v, st) {
    POSES.idle(P, t, g);
    const u = st.grT || 0, reach = sm(u / 0.38), pull = sm((u - 0.45) / 0.4);
    P[H * 3] += -0.12 * reach + 0.2 * pull; P[SP * 3] += -0.14 * reach + 0.12 * pull; P[CH * 3] += -0.1 * reach; P[NK * 3] += 0.15 * reach;
    P[H * 3 + 1] += 0.25 * pull; P[SP * 3 + 1] += 0.3 * pull; P[CH * 3 + 1] += 0.3 * pull;
    set(P, AL, 1.35 * reach - 0.75 * pull, 0, -0.1 + 0.15 * reach); set(P, AR, 1.25 * reach - 0.6 * pull, 0, 0.1 - 0.2 * reach);
    set(P, FL, 0.25 + 0.3 * reach + 1.1 * pull, 0, 0.1); set(P, FR, 0.25 + 0.35 * reach + 1.0 * pull, 0, -0.1); set(P, HL, -0.3 * reach); set(P, HR, -0.3 * reach);
    P[TL * 3] += 0.3 * reach - 0.1 * pull; P[SL * 3] -= 0.35 * reach; P[TR * 3] -= 0.18 * reach; P[SR * 3] -= 0.1 * reach + 0.25 * pull;
    P[DY] -= 0.035 * reach + 0.02 * pull; P[DZ] += -0.07 * reach + 0.1 * pull;
  },

  /** Marche en boitant (jambe droite raide, buste qui compense, main sur la cuisse). */
  limp(P, t, g, phi, v) {
    POSES.walk(P, t, g, phi, Math.min(v, 1.3));
    const pL = fr(phi / TAU), onR = Math.cos(TAU * (pL - 0.5 - 0.25)); // > 0 : appui sur la jambe droite
    const dip = pos(onR);
    P[SR * 3] *= 0.45; P[TR * 3] = P[TR * 3] * 0.6 + 0.05; P[FTR * 3] *= 0.5;
    P[H * 3 + 2] += 0.07 * dip; P[SP * 3 + 2] -= 0.1 * dip; P[CH * 3 + 2] -= 0.06 * dip; P[H * 3] -= 0.07; P[SP * 3] -= 0.06 + 0.05 * dip; P[NK * 3] += 0.1;
    set(P, AR, 0.28 + 0.1 * dip, 0, 0.02); set(P, FR, 0.55, 0, -0.35); set(P, HR, 0.3);
    P[AL * 3 + 2] -= 0.12 * dip; P[DY] -= 0.012 + 0.035 * dip; P[DX] += 0.02 * dip;
  },

  /** Course paniquée : bras levés, buste agité, regards en arrière. */
  flee(P, t, g, phi, v) {
    POSES.run(P, t, g, phi, Math.max(v, 3.5));
    const s = Math.sin(phi), look = sm(Math.sin(t * 1.7 + g.phase * 3) * 2.2 - 1.1) * (g.phase % 2 < 1 ? 1 : -1);
    set(P, AL, 2.0 + 0.35 * s, 0.2, -0.55 - 0.15 * s); set(P, AR, 2.1 - 0.35 * s, -0.2, 0.5 - 0.15 * s);
    set(P, FL, 1.0 + 0.4 * s, 0, 0.2); set(P, FR, 1.1 - 0.4 * s, 0, -0.2); set(P, HL, -0.3); set(P, HR, -0.3);
    P[CH * 3 + 1] += 0.35 * look; P[NK * 3 + 1] += 0.45 * look; P[HD * 3 + 1] += 0.45 * look; P[HD * 3] -= 0.1;
    P[H * 3] += 0.05; P[SP * 3 + 2] += 0.05 * s;
  },

  /** Se protège : accroupi, tête rentrée, bras au-dessus de la tête, tremblements. */
  cower(P, t, g) {
    P.fill(0);
    const tr = Math.sin(t * 23 + g.phase) * 0.012, br = Math.sin(t * 3.1 + g.phase);
    const hipY = 0.6 + 0.01 * br, d = hipY - ANKLE_Y;
    const th = Math.acos((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)), k = Math.PI - Math.acos((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2));
    const pitch = -0.55;
    set(P, H, pitch, 0.1, 0); set(P, SP, -0.35 + tr, 0, 0); set(P, CH, -0.25 + 0.03 * br, 0, 0); set(P, NK, -0.1, 0, 0); set(P, HD, -0.25 + tr, 0.1, 0);
    set(P, AL, 2.45 + tr, 0.3, -0.25); set(P, AR, 2.35 - tr, -0.3, 0.3); set(P, FL, 2.0, 0, 0.3); set(P, FR, 2.05, 0, -0.3); set(P, HL, 0.4); set(P, HR, 0.4);
    set(P, TL, th - pitch + 0.1, 0.1, -0.1); set(P, TR, th - pitch - 0.05, -0.1, 0.1); set(P, SL, -k); set(P, SR, -k);
    set(P, FTL, -(th - k) + 0.1); set(P, FTR, -(th - k) - 0.05);
    P[DX] = 0; P[DY] = hipY - HIP_Y; P[DZ] = 0.03;
  },

  /** Plané (contrat v7) : bras levés tenant les élévateurs, jambes légèrement repliées vers l'arrière, tête dans l'axe.
   *  L'inclinaison latérale (st.bank) est appliquée au corps entier par character.js. */
  glide(P, t, g) {
    P.fill(0);
    const sw = Math.sin(t * 1.3 + g.phase) * 0.03, br = Math.sin(t * 2.2 + g.phase) * 0.015;
    set(P, H, -0.1 + sw * 0.5); set(P, SP, -0.05 + br); set(P, CH, -0.03); set(P, NK, 0.06); set(P, HD, 0.08);
    set(P, AL, 2.72, 0, -0.3 + sw); set(P, AR, 2.72, 0, 0.3 + sw);
    set(P, FL, 0.42, 0, 0.12); set(P, FR, 0.42, 0, -0.12); set(P, HL, 0.5); set(P, HR, 0.5);
    set(P, TL, -0.22 + sw, 0.04, -0.05); set(P, TR, -0.12 - sw, -0.04, 0.05);
    set(P, SL, -0.62); set(P, SR, -0.48);
    set(P, FTL, -0.35); set(P, FTR, -0.35);
    P[DX] = 0; P[DY] = 0; P[DZ] = 0;
  },

  /** Applaudissement (2 Hz), haut du corps seulement ; jambes de 'idle'. Pose locale, jamais transmise. */
  clap(P, t, g) {
    POSES.idle(P, t, g);
    const s = Math.sin(t * TAU * 2), open = 0.5 + 0.5 * s; // 0 = mains jointes
    set(P, AL, 0.95, 0.35, 0.16 - 0.2 * open); set(P, AR, 0.95, -0.35, -0.16 + 0.2 * open);
    set(P, FL, 1.25, 0, 0.42 - 0.3 * open); set(P, FR, 1.25, 0, -0.42 + 0.3 * open);
    set(P, HL, -0.1, 0, 0); set(P, HR, -0.1, 0, 0);
    P[CH * 3] += 0.02 * s; P[HD * 3] += 0.03;
  },

  /** Montre du doigt : bras droit tendu devant, haut du corps seulement ; jambes de 'idle'. Pose locale, jamais transmise. */
  point(P, t, g) {
    POSES.idle(P, t, g);
    const w = Math.sin(t * 2.4 + g.phase) * 0.03;
    set(P, AR, 1.5 + w, 0, -0.06); set(P, FR, 0.06, 0, 0); set(P, HR, 0, 0, 0);
    P[CH * 3 + 1] += 0.1; P[SP * 3 + 1] += 0.06; P[HD * 3] += 0.03;
  },
});

// ------------------------------------------------------------------------------------------------ missions d'agent
/** Jambe d'appui fixe : cheville à la hauteur ya, à f m devant la hanche ; talon levé de lift (rad). */
function plant(P, T, S, F, hipY, f, ya, pitch, yaw, roll, lift = 0) {
  const dy = hipY - ya, d = Math.min(REACH, Math.hypot(f, dy));
  const th = Math.atan2(f, dy) + Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
  const k = Math.PI - Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2))));
  set(P, T, th - pitch, yaw, roll); set(P, S, -k); set(P, F, -(th - k) - lift);
}
/** Bras de visée de repli (sans setAim) : droit tendu, gauche en soutien. La couche de visée de character.js les remplace. */
function aimArms(P) {
  set(P, AR, 1.42, 0, -0.16); set(P, FR, 0.2); set(P, HR, 0);
  set(P, AL, 1.25, 0, 0.42); set(P, FL, 0.55, 0, 0.1); set(P, HL, 0);
}

Object.assign(POSES, {
  /** Debout, prêt à tirer : pieds écartés, pied gauche devant, genoux souples. */
  aim(P, t, g) {
    const br = Math.sin(t * 1.7 + g.phase), hipY = 0.85 + 0.003 * br, pitch = -0.05;
    P.fill(0);
    set(P, H, pitch, -0.18, 0); set(P, SP, -0.05 + 0.01 * br, 0.08, 0); set(P, CH, -0.04 + 0.018 * br, 0.06, 0); set(P, NK, 0.06, 0.02, 0); set(P, HD, 0.05 - 0.01 * br, 0.02, 0);
    aimArms(P);
    plant(P, TL, SL, FTL, hipY, 0.17, ANKLE_Y, pitch, 0.22, -0.11); plant(P, TR, SR, FTR, hipY, -0.15, ANKLE_Y, pitch, -0.42, 0.12);
    P[DY] = hipY - HIP_Y;
  },

  /** Marche en visant : jambes de 'walk', buste stable (le balancement est amorti), bras en visée. */
  aimwalk(P, t, g, phi, v) {
    POSES.walk(P, t, g, phi, v);
    for (const b of [SP, CH, NK, HD]) { P[b * 3 + 1] *= 0.3; P[b * 3 + 2] *= 0.5; }
    P[H * 3 + 1] *= 0.6; P[SP * 3] = -0.06; P[CH * 3] = -0.05; P[NK * 3] = 0.08; P[HD * 3] = 0.05;
    aimArms(P);
  },

  /** Accroupi, pied gauche devant, genou droit près du sol. st.rise 0..1 : le buste se relève pour viser par-dessus un abri. */
  crouch(P, t, g, phi, v, st) {
    const r = st.rise || 0, br = Math.sin(t * 1.9 + g.phase), hipY = 0.37 + 0.23 * r + 0.004 * br, pitch = -0.34 + 0.2 * r;
    P.fill(0);
    set(P, H, pitch, -0.1, 0); set(P, SP, -0.42 + 0.34 * r + 0.012 * br, 0.05, 0); set(P, CH, -0.3 + 0.24 * r + 0.02 * br, 0.05, 0);
    set(P, NK, 0.48 - 0.36 * r, 0, 0); set(P, HD, 0.44 - 0.3 * r, 0.06 * Math.sin(t * 0.6 + g.phase), 0);
    set(P, AL, 1.0, 0, 0.16); set(P, AR, 0.85, 0, -0.1); set(P, FL, 0.75, 0, 0.2); set(P, FR, 0.95, 0, -0.2);
    plant(P, TL, SL, FTL, hipY, 0.24, ANKLE_Y, pitch, 0.2, -0.16); plant(P, TR, SR, FTR, hipY, -0.2, ANKLE_Y + 0.11, pitch, -0.2, 0.16, 0.75);
    P[DY] = hipY - HIP_Y; P[DZ] = 0.02;
  },

  /** Marche accroupie : pas courts, bassin bas, dos rond. */
  crouchwalk(P, t, g, phi, v, st) {
    const r = st.rise || 0;
    const stride = (0.68 + 0.44 * v) / g.cadence, beta = Math.min(0.6, 0.72 / stride), Sh = beta * stride;
    const pL = fr(phi / TAU), pR = fr(pL + 0.5), lat = Math.cos(TAU * (pL - beta / 2)), c = Math.cos(TAU * pL);
    const hipY = 0.53 + 0.12 * r + 0.012 * Math.cos(TAU * 2 * (pL - beta / 2)), pitch = -0.4 + 0.2 * r;
    P.fill(0);
    set(P, H, pitch, -0.07 * c, -0.03 * lat); set(P, SP, -0.32 + 0.22 * r, 0.04 * c, 0.02 * lat); set(P, CH, -0.22 + 0.16 * r, 0.05 * c, 0.01 * lat);
    set(P, NK, 0.42 - 0.26 * r, 0, 0); set(P, HD, 0.4 - 0.24 * r, 0, 0);
    const sw = 0.22 * Math.cos(TAU * pL - 0.25);
    set(P, AL, 0.75 - sw, 0, -0.1); set(P, AR, 0.75 + sw, 0, 0.1); set(P, FL, 0.95, 0, 0.12); set(P, FR, 0.95, 0, -0.12);
    set(P, TL, 0, 0.1, -0.07); set(P, TR, 0, -0.1, 0.07);
    leg(P, TL, SL, FTL, pL, beta, Sh, 0.07, hipY, pitch, false); leg(P, TR, SR, FTR, pR, beta, Sh, 0.07, hipY, pitch, false);
    P[DX] = -0.015 * lat; P[DY] = hipY - HIP_Y; P[DZ] = 0;
  },

  /** Roulade : corps en boule (la rotation complète est appliquée au corps entier par character.js). st.rl : 0..1 */
  roll(P, t, g, phi, v, st) {
    const u = st.rl || 0, k = sm(u / 0.18) * (1 - sm((u - 0.68) / 0.32)); // 0 = accroupi, 1 = boule serrée
    POSES.crouch(_A, t, g, phi, v, st);
    const T = _B; T.fill(0);
    set(T, H, -0.35); set(T, SP, -0.62); set(T, CH, -0.5); set(T, NK, -0.6); set(T, HD, -0.5);
    set(T, AL, 1.25, 0, -0.06); set(T, AR, 1.2, 0, 0.06); set(T, FL, 1.3, 0, 0.35); set(T, FR, 1.35, 0, -0.35);
    set(T, TL, 2.3, 0, -0.1); set(T, TR, 2.2, 0, 0.1); set(T, SL, -2.35); set(T, SR, -2.3); set(T, FTL, -0.4); set(T, FTR, -0.4);
    T[DY] = 0.36 - HIP_Y; T[DZ] = 0.06;
    lerpP(P, _A, T, k);
  },

  /** Se rend : à genoux, bras levés qui tremblent un peu, tête basse. */
  surrender(P, t, g) {
    const tr = Math.sin(t * 17 + g.phase) * 0.02, br = Math.sin(t * 2.6 + g.phase), sw = Math.sin(t * 1.4 + g.phase) * 0.06;
    P.fill(0);
    set(P, H, 0.04, 0, 0); set(P, SP, -0.05 + 0.02 * br, 0, 0.02 * sw); set(P, CH, 0.02 + 0.02 * br, 0, 0); set(P, NK, -0.08, 0.1 * sw, 0); set(P, HD, -0.12, 0.2 * sw, 0);
    set(P, AL, 2.55 + tr, 0, -0.42 + sw); set(P, AR, 2.55 - tr, 0, 0.42 + sw); set(P, FL, 0.55 + tr, 0, 0.1); set(P, FR, 0.55 - tr, 0, -0.1); set(P, HL, -0.35); set(P, HR, -0.35);
    set(P, TL, 0.02, 0.1, -0.13); set(P, TR, 0.02, -0.1, 0.13); set(P, SL, -1.5); set(P, SR, -1.5); set(P, FTL, -0.95); set(P, FTR, -0.95);
    P[DY] = 0.5 - HIP_Y; P[DZ] = -0.1;
  },

  /** Assis par terre, endormi : jambes ouvertes, dos rond, menton sur la poitrine ; grande respiration lente. */
  snore(P, t, g) {
    const w = Math.sin(t * 1.25 + g.phase), br = w * w * w * 0.4 + w * 0.6, tilt = (g.phase % 2 < 1 ? 1 : -1) * 0.16;
    P.fill(0);
    set(P, H, -0.02, 0, 0); set(P, SP, -0.34 + 0.05 * br, 0, 0.3 * tilt); set(P, CH, -0.3 + 0.09 * br, 0, 0.3 * tilt);
    set(P, NK, -0.3 + 0.03 * br, 0.1 * tilt, 0.6 * tilt); set(P, HD, -0.24 - 0.05 * br, 0.4 * tilt, 0.6 * tilt);
    set(P, AL, 0.92 - 0.05 * br, 0, -0.16); set(P, AR, 0.88 - 0.05 * br, 0, 0.16); set(P, FL, 0.72, 0, 0.1); set(P, FR, 0.76, 0, -0.1); set(P, HL, -0.1); set(P, HR, -0.1);
    set(P, TL, 1.86, 0.25, -0.34); set(P, TR, 1.96, -0.3, 0.38); set(P, SL, -0.58); set(P, SR, -0.78); set(P, FTL, -0.2, 0.3, 0); set(P, FTR, -0.15, -0.35, 0);
    P[DY] = 0.135 - HIP_Y; P[DZ] = 0.05;
  },

  /** S'essuie les yeux (peinture) : buste penché, avant-bras devant le visage, petits pas sur place. */
  wipe(P, t, g) {
    POSES.idle(P, t, g);
    const s = Math.sin(t * 11 + g.phase), w = Math.sin(t * 3.1 + g.phase);
    P[H * 3] -= 0.06; P[SP * 3] -= 0.12; P[CH * 3] -= 0.1; P[CH * 3 + 2] += 0.08 * w; P[NK * 3] -= 0.1; P[HD * 3] = -0.12 + 0.05 * s; P[HD * 3 + 1] = 0.18 * w;
    set(P, AL, 1.3 + 0.08 * s, 0, 0.12 + 0.05 * s); set(P, AR, 1.3 - 0.08 * s, 0, -0.12 + 0.05 * s);
    set(P, FL, 2.0 + 0.1 * s, 0, 0.62); set(P, FR, 2.0 - 0.1 * s, 0, -0.62); set(P, HL, 0.2); set(P, HR, 0.2);
    P[TL * 3] += 0.12 * pos(w); P[SL * 3] -= 0.3 * pos(w); P[TR * 3] += 0.12 * pos(-w); P[SR * 3] -= 0.3 * pos(-w);
  },
});

export const ANIMS = Object.keys(POSES);

/** Vitesse de phase (rad/s) pour une vitesse v (m/s, à l'échelle du squelette de référence). */
export function phaseRate(v, runW, cadence) {
  const sw = (0.68 + 0.44 * v) / cadence, sr = (1.25 + 0.34 * v) / cadence;
  return (TAU * v) / (sw + (sr - sw) * runW);
}
