// Tuiles de la tête : visages, yeux, cheveux, boucles, tresse, duvet, sourire, toile de casquette (dessinées une fois, voir atlas.js).
// Les visages sont peints en mètres sur le visage de référence (faceU, faceV) : le relief fait les traits, la peinture ne pose que
// des ombres douces et du rose — aucune ride au trait.
import { TILE } from './rig.js';
import { TS } from './atlas-kit.js';
import { faceU, faceV, beardAt, BEARD_V, CURL_V, grainV } from './head.js';
import { REF_TAB, CHIN, DEG, smooth, warp, surface, nominal } from './skull.js';

/** Fond commun à toutes les tuiles de peau (visages, cou, corps, mains) : obligatoire sur leurs bords, sinon le raccord se voit. */
export const SKIN_M = '#ebebeb';

let beard = null;
export function paintFaces(kit) {
  const { tile, speckle, shade, Y } = kit;
  const memo = new Map(), PX = (x, y) => { const k = Math.round(x * 2e3) + ',' + Math.round(y * 500); let v = memo.get(k); if (v === undefined) memo.set(k, v = faceU(x, y) * TS); return v; }, PY = (y) => Y(faceV(y));
  /** Ombre douce le long d'une courbe : plusieurs traits larges et très transparents. */
  const soft = (c, pts, w, rgb, alpha) => { c.lineCap = c.lineJoin = 'round'; for (const [k, a] of [[1, 0.3], [0.62, 0.35], [0.3, 0.35]]) { c.strokeStyle = `rgba(${rgb},${alpha * a})`; c.lineWidth = w * k; c.beginPath(); pts.forEach(([x, y], i) => { if (i) c.lineTo(PX(x, y), PY(y)); else c.moveTo(PX(x, y), PY(y)); }); c.stroke(); } c.lineCap = 'butt'; };
  const curve = (fn, n = 8) => Array.from({ length: n + 1 }, (_, i) => fn(i / n));
  const face = (fem, old, kid) => (a, h, r) => {
    speckle(a, h, 260, 0.018);
    const mm = Math.abs(PX(0.02, 1.64) - PX(0, 1.64)) / 20; // unités par millimètre, au centre
    const blob = (c, x, y, rx, ry, color) => shade(c, PX(x, y), PY(y), rx * mm, ry * mm, color), warm = '132,72,58';
    for (const s of [-1, 1]) {
      blob(a, s * 0.0315, 1.6765, 21, 11, `rgba(${warm},0.15)`); blob(a, s * 0.0325, 1.6605, 18, 7, `rgba(${old ? '120,70,72' : warm},${old ? 0.2 : 0.11})`); // orbite, dessous de l'œil
      soft(a, curve((t) => [s * (0.0165 + 0.033 * t), 1.6745 + 0.0095 * Math.sin(Math.PI * (0.12 + 0.8 * t))]), 2.6 * mm, warm, fem ? 0.55 : 0.42); // pli de la paupière
      if (fem && !kid) blob(a, s * 0.034, 1.6785, 17, 6, 'rgba(120,60,62,0.1)');
      blob(a, s * 0.0445, 1.634, kid ? 21 : 19, kid ? 15 : 13, `rgba(232,84,70,${kid ? 0.19 : fem ? 0.17 : 0.1})`); // joues
      blob(a, s * 0.0115, 1.6545, 5, 17, `rgba(${warm},0.13)`); soft(a, curve((t) => [s * (0.0175 - 0.004 * t), 1.6365 - 0.0095 * t]), 3 * mm, warm, kid ? 0.2 : 0.38); // flanc et aile du nez
      for (const c of [a, h]) { c.fillStyle = c === a ? `rgba(96,40,32,${kid ? 0.26 : 0.36})` : 'rgba(0,0,0,0.5)'; c.beginPath(); c.ellipse(PX(s * 0.0068, 1.6285), PY(1.6285), (kid ? 2.3 : 3.1) * mm, 1.7 * mm, s * 0.35, 0, 7); c.fill(); } // narine
      soft(a, curve((t) => [s * ((kid ? 0.0195 : 0.0225) + 0.003 * t), 1.6015 + 0.0015 * t]), 3.4 * mm, warm, kid ? 0.25 : 0.42); // coin des lèvres
      const fold = curve((t) => [s * (0.0185 + 0.0125 * t), 1.632 - 0.029 * t]);
      soft(a, fold, (old ? 9 : 7) * mm, warm, old ? 0.36 : kid ? 0 : 0.12); // sillon de la joue : un creux, pas une ride
      if (old) { soft(a, curve((t) => [s * (0.02 + 0.024 * t), 1.6555 - 0.003 * Math.sin(Math.PI * t)]), 4.5 * mm, warm, 0.3); soft(a, curve((t) => [s * (0.05 + 0.007 * t), 1.669 - 0.004 * t]), 5 * mm, warm, 0.16); blob(a, s * 0.052, 1.603, 13, 17, `rgba(${warm},0.13)`); }
      blob(a, s * 0.066, 1.7, 13, 20, `rgba(${warm},0.08)`);
    }
    blob(a, 0, 1.642, 13, 11, `rgba(232,88,72,${kid ? 0.2 : 0.14})`); blob(a, 0, 1.6235, 15, 6, `rgba(${warm},0.15)`); // bout du nez, ombre sous le nez
    blob(a, 0, 1.6165, 4, 7, `rgba(${warm},0.1)`); blob(a, 0, 1.5875, 15, 5, `rgba(${warm},0.26)`); // gouttière, sous la lèvre
    blob(a, 0, 1.655, 4.5, 20, 'rgba(255,248,238,0.3)'); blob(a, 0, 1.722, 34, 17, 'rgba(255,248,238,0.16)'); // arête et front dans la lumière
    if (!fem && !kid) { blob(a, 0, 1.578, 46, 22, 'rgba(92,80,78,0.09)'); }
    if (kid) for (let i = 0; i < 26; i++) { const s = i % 2 ? 1 : -1, x = s * (0.013 + (i * 0.618 % 1) * 0.034), y = 1.633 + (i * 0.377 % 1) * 0.02; a.fillStyle = 'rgba(150,84,50,0.2)'; a.beginPath(); a.arc(PX(x, y), PY(y), 0.55 * mm, 0, 7); a.fill(); } // taches de rousseur légères
    if (old) blob(a, 0, 1.7135, 40, 5, `rgba(${warm},0.08)`);
    // front, nez et pommettes un peu plus satinés
    for (const [x, y, d] of [[0, 1.72, 34], [0, 1.644, 12], [-0.045, 1.652, 15], [0.045, 1.652, 15]]) { const cx = PX(x, y), cy = PY(y), g = r.createRadialGradient(cx, cy, 0, cx, cy, d); g.addColorStop(0, 'rgba(0,122,255,0.7)'); g.addColorStop(1, 'rgba(0,165,255,0)'); r.fillStyle = g; r.fillRect(cx - d, cy - d, 2 * d, 2 * d); }
  };
  tile(TILE.FACE_M, 0.66, SKIN_M, face(false, false), 1); tile(TILE.FACE_F, 0.62, SKIN_M, face(true, false), 1);
  tile(TILE.FACE_MO, 0.7, SKIN_M, face(false, true), 1); tile(TILE.FACE_FO, 0.68, SKIN_M, face(true, true), 1);
  tile(TILE.FACE_K, 0.6, SKIN_M, face(true, false, true), 1);
  beard = () => paintBeard(kit, face(false, false), face(false, true)); // à peindre après les boucles, qui partagent la tuile
}

const sm = smooth;
/** Moitié haute de la tuile HAIRC : bas du visage d'un homme mal rasé — demi-visage adulte à gauche, âgé à droite, mêmes traits que FACE_M et FACE_MO. */
function paintBeard(kit, young, aged) {
  const { tile, rnd } = kit, V1 = BEARD_V, off = -V1 * TS; // décalage vertical : v de la tuile = v du visage + V1
  tile(TILE.HAIRC, 0.68, null, (a, h, r) => {
    const all = [a, h, r], H0 = (1 - BEARD_V + 0.005) * TS;
    for (const c of all) { c.save(); c.beginPath(); c.rect(-8, -8, TS + 16, H0 + 8); c.clip(); c.save(); }
    a.fillStyle = SKIN_M; a.fillRect(-8, -8, TS + 16, H0 + 8); h.fillStyle = '#808080'; h.fillRect(-8, -8, TS + 16, H0 + 8); r.fillStyle = 'rgb(0,172,255)'; r.fillRect(-8, -8, TS + 16, H0 + 8);
    for (const [fn, x0] of [[young, -8], [aged, TS / 2]]) { for (const c of all) { c.save(); c.beginPath(); c.rect(x0, -8, TS / 2 + 8, H0 + 8); c.clip(); c.translate(0, off); } fn(a, h, r); for (const c of all) c.restore(); }
    // teinte douce, puis poils un à un : courts, plus serrés au menton et à la moustache
    const P = [0, 0, 0], at = (px, py) => { const w = (0.5 - warp(px / TS)) * 2 * Math.PI, Y = 1.535 + (1 - py / TS - V1) * 0.255, d = Math.abs(w) / DEG; if (d > 118) return 0; surface(REF_TAB, Math.sin(w), -Math.cos(w), nominal(d, Y, CHIN), P); return beardAt(Math.abs(P[0]), Y) * sm(98, 80, d) * sm(1.5355, 1.5425, Y); };
    for (let y = 0; y < H0; y += 2) for (let x = 0; x < TS; x += 2) { const k = at(x + 1, y + 1); if (k > 0.02) { a.fillStyle = `rgba(74,56,50,${0.33 * k})`; a.fillRect(x, y, 2, 2); } }
    for (let i = 0; i < 12000; i++) {
      const x = rnd() * TS, y = rnd() * H0, ux = 1 + 0.76 * Math.cos(2 * Math.PI * x / TS); if (rnd() * 1.6 > ux) continue; // la tuile est resserrée vers les joues : autant de poils au centimètre carré partout
      const t = rnd(), k = at(x, y); if (rnd() > k * 1.1) continue;
      a.fillStyle = t < 0.8 ? `rgba(34,22,18,${0.12 + 0.26 * t})` : 'rgba(255,240,225,0.16)'; a.fillRect(x, y, 0.4 / ux, 0.8 + 0.9 * rnd()); if (t < 0.3) { h.fillStyle = 'rgba(0,0,0,0.25)'; h.fillRect(x, y, 0.6 / ux, 1.4); }
    }
    for (const c of all) { c.restore(); c.restore(); }
  });
}

export function paintEyesHair(kit) {
  const { rnd, tile, shade } = kit, R0 = 0.0375, H0 = 0.0245; // étendue d'un œil dans la tuile (m), voir buildEyes
  tile(TILE.EYES, 0.1, '#e4dbd4', (a, h, r) => {
    const w = TS / 3, px = w / R0, py = TS / H0, IR = 0.0098; // iris rond en vrai : ellipse dans la tuile ; large et blanc adouci, pour un regard lisible à 15 m
    [['#5a3218', 'rgba(168,102,48,0.9)', '#2a140a'], ['#4d7f9e', 'rgba(170,212,226,0.9)', '#1d3a4c'], ['#64763a', 'rgba(186,184,104,0.9)', '#2b3518']].forEach(([mid, light, rim], k) => {
      const cx = (k + 0.5) * w, cy = TS * 0.5, el = (c, R, fill, dx = 0, dy = 0) => { c.fillStyle = fill; c.beginPath(); c.ellipse(cx + dx * px, cy - dy * py, R * px, R * py, 0, 0, 7); c.fill(); };
      a.save(); a.beginPath(); a.rect(k * w, 0, w, TS); a.clip();
      for (const s of [-1, 1]) shade(a, cx + s * 0.0165 * px, cy, 0.006 * px, 0.009 * py, 'rgba(200,110,100,0.5)');
      el(a, IR, rim); el(a, IR * 0.9, mid);
      a.save(); a.beginPath(); a.ellipse(cx, cy, IR * 0.9 * px, IR * 0.9 * py, 0, 0, 7); a.clip();
      shade(a, cx, cy + 0.0052 * py, 0.0066 * px, 0.0056 * py, light); // lumière au bas de l'iris
      for (let i = 0; i < 26; i++) { const t = i / 26 * 6.283; a.strokeStyle = i % 2 ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.12)'; a.lineWidth = 1.1; a.beginPath(); a.moveTo(cx + Math.cos(t) * 0.0034 * px, cy + Math.sin(t) * 0.0034 * py); a.lineTo(cx + Math.cos(t) * IR * px, cy + Math.sin(t) * IR * py); a.stroke(); }
      a.restore();
      el(a, 0.0046, '#080605');
      const g = a.createLinearGradient(0, TS * 0.12, 0, TS * 0.5); g.addColorStop(0, 'rgba(50,25,20,0.6)'); g.addColorStop(1, 'rgba(50,25,20,0)'); a.fillStyle = g; a.fillRect(k * w, 0, w, TS * 0.5); // ombre de la paupière
      el(a, 0.00185, 'rgba(255,255,255,0.98)', -0.0028, 0.0032); el(a, 0.0009, 'rgba(255,255,255,0.6)', 0.003, -0.0032); // reflets
      // hors de l'amande, jamais visible de près : du sombre, qui se mélange au regard quand la texture se réduit (yeux francs à 15 m, pas des taches claires)
      const top = [[0, 0.09], [0.1, 0.09], [0.2, 0.135], [0.3, 0.155], [0.4, 0.26], [0.5, 0.42]], edge = [...top.slice().reverse().map(([u, v]) => [-u, v]), ...top, ...top.slice().reverse().map(([u, v]) => [u, 1 - v]), ...top.map(([u, v]) => [-u, 1 - v])];
      a.fillStyle = '#120a08'; a.beginPath(); a.rect(k * w, 0, w, TS); edge.forEach(([u, v], i) => a[i ? 'lineTo' : 'moveTo'](cx + u * w, v * TS)); a.closePath(); a.fill('evenodd');
      a.restore();
    });
    r.fillStyle = 'rgb(0,26,0)'; r.fillRect(0, 0, TS, TS);
  });

  tile(TILE.HAIR, 0.68, '#d8d5d2', (a, h) => {
    // mèches larges, puis brins ; ni bande brillante ni bord dentelé : le volume vient de la géométrie
    for (let i = 0; i < 46; i++) { const x = rnd() * TS, w = 4 + rnd() * 12, d = rnd(); a.fillStyle = d > 0.5 ? `rgba(255,255,255,${0.07 * rnd()})` : `rgba(0,0,0,${0.05 * rnd()})`; a.fillRect(x, 0, w, TS); }
    for (let i = 0; i < 560; i++) {
      const x = rnd() * TS, w = 0.5 + rnd() * 1.3, d = rnd(), y0 = rnd() * TS * 0.7 - TS * 0.3, len = TS * (0.5 + rnd()), wob = (rnd() - 0.5) * 7;
      for (const c of [a, h]) { c.strokeStyle = c === a ? (d > 0.6 ? `rgba(255,255,255,${0.11 * rnd()})` : `rgba(0,0,0,${0.1 * rnd()})`) : (d > 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.22)'); c.lineWidth = w; c.beginPath(); c.moveTo(x, y0); c.quadraticCurveTo(x + wob, y0 + len / 2, x + wob * 0.3, y0 + len); c.stroke(); }
    }
  });
  tile(TILE.HAIRC, 0.78, '#c4c4c4', (a, h) => { // boucles serrées : petits croissants clairs sur fond sombre (moitié basse ; la haute : paintBeard)
    for (const c of [a, h]) { c.translate(0, TS * (1 - CURL_V)); c.scale(1, CURL_V); }
    for (let i = 0; i < 1500; i++) {
      const x = rnd() * TS, y = rnd() * TS, R = 2.2 + rnd() * 3, t = rnd() * 6.283, k = rnd();
      a.strokeStyle = k > 0.45 ? `rgba(255,255,255,${0.12 + 0.3 * rnd()})` : `rgba(0,0,0,${0.16 + 0.2 * rnd()})`; a.lineWidth = 1.3; a.beginPath(); a.arc(x, y, R, t, t + 3.6); a.stroke();
      h.strokeStyle = k > 0.45 ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.4)'; h.lineWidth = 1.5; h.beginPath(); h.arc(x, y, R, t, t + 3.6); h.stroke();
    }
  });
  if (beard) beard();
  tile(TILE.STUBBLE, 0.74, SKIN_M, (a, h) => { for (let i = 0; i < 2600; i++) { const x = rnd() * TS, y = rnd() * TS, d = rnd(); a.fillStyle = d > 0.5 ? `rgba(255,255,255,${0.16 * d})` : 'rgba(0,0,0,0.13)'; a.fillRect(x, y, 1, 1.7); } });
  tile(TILE.BRAID, 0.6, '#d2d2d2', (a, h) => { // brins obliques d'une tresse
    for (let y = -TS; y < TS * 2; y += 3) for (const s of [-1, 1]) for (const c of [a, h]) { c.strokeStyle = c === a ? (rnd() > 0.5 ? `rgba(255,255,255,${0.2 * rnd()})` : `rgba(0,0,0,${0.22 * rnd()})`) : (rnd() > 0.5 ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.3)'); c.lineWidth = 1.6; for (const x0 of [0, TS / 2]) { c.beginPath(); c.moveTo(x0 + TS / 4, y + 40); c.lineTo(x0 + TS / 4 + s * TS / 4, y); c.stroke(); } }
  });
  // moitié basse de BROW : l'intérieur du sourire (dents du haut, ombre dessous et aux coins)
  tile(TILE.BROW, 0.3, '#f3eee6', (a, h, r) => {
    paintGrain(a, h, r, rnd, shade);
    for (const c of [a]) { c.beginPath(); c.rect(-8, TS * 0.5, TS + 16, TS * 0.5 + 8); c.clip(); }
    const y0 = TS * 0.5, H = TS * 0.5; let g = a.createLinearGradient(0, y0, 0, TS);
    g.addColorStop(0, 'rgba(120,60,60,0.35)'); g.addColorStop(0.16, 'rgba(120,60,60,0)'); g.addColorStop(0.62, 'rgba(120,60,60,0)'); g.addColorStop(0.8, 'rgba(74,22,26,0.95)'); g.addColorStop(1, 'rgba(60,16,20,1)'); a.fillStyle = g; a.fillRect(0, y0, TS, H);
    for (let i = -5; i <= 5; i++) { a.strokeStyle = 'rgba(120,90,80,0.16)'; a.lineWidth = 1.3; a.beginPath(); a.moveTo(TS / 2 + i * 21 + 10, y0); a.lineTo(TS / 2 + i * 20 + 10, y0 + H * 0.66); a.stroke(); }
    for (const s of [0, 1]) { g = a.createLinearGradient(s ? TS : 0, 0, s ? TS * 0.8 : TS * 0.2, 0); g.addColorStop(0, 'rgba(70,24,26,0.95)'); g.addColorStop(1, 'rgba(70,24,26,0)'); a.fillStyle = g; a.fillRect(0, y0, TS, H); }
  });
}

/** Moitié haute de BROW : cuir chevelu tondu. De la peau nue (grainV(0)) à la pleine densité (0,65 à 1) ; un pas de colonne = 1/4 de tuile (≈ 1 cm). */
function paintGrain(a, h, r, rnd, shade) {
  const Y = (g) => (1 - grainV(g)) * TS, y0 = Y(1) - 6, y1 = TS * 0.5, dens = (y) => sm(0.02, 0.66, (Y(0) - y) / (Y(0) - Y(1)));
  a.fillStyle = SKIN_M; a.fillRect(-8, -8, TS + 16, y1 + 8); let g = r.createLinearGradient(0, Y(0), 0, Y(0.7)); g.addColorStop(0, 'rgb(0,168,255)'); g.addColorStop(1, 'rgb(0,205,110)'); r.fillStyle = g; r.fillRect(-8, -8, TS + 16, y1 + 8);
  for (let y = -6; y < y1; y += 2) { a.fillStyle = `rgba(58,44,38,${0.13 * dens(y)})`; a.fillRect(-8, y, TS + 16, 2); }
  for (let i = 0; i < 150; i++) { const x = rnd() * TS, y = y0 + rnd() * (y1 - y0), k = dens(y), s = 5 + rnd() * 9; shade(a, x, y, s, s * 1.3, rnd() > 0.45 ? `rgba(30,22,20,${0.17 * k})` : `rgba(255,250,244,${0.2 * k})`); } // épis : zones plus claires ou plus sombres
  for (let i = 0; i < 2600; i++) { // poils ras, presque verticaux
    const x = rnd() * TS, y = y0 + rnd() * (y1 - y0), k = dens(y), t = rnd(); if (rnd() > k + 0.03) continue;
    const l = 3 + 5 * rnd(), dx = (rnd() - 0.5) * 3; for (const c of [a, h]) { c.strokeStyle = c === a ? (t < 0.66 ? `rgba(22,15,13,${(0.16 + 0.3 * t) * (0.45 + 0.55 * k)})` : `rgba(255,248,240,${0.34 * k * (t - 0.4)})`) : (t < 0.5 ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.3)'); c.lineWidth = 1 + 0.7 * t; c.beginPath(); c.moveTo(x, y); c.lineTo(x + dx, y - l); c.stroke(); }
  }
}

/** Toile de casquette : six panneaux surpiqués, bandeau et visière (bas de la tuile). */
export function paintGlasses(kit) {
  const { tile, line, stitch, felt } = kit;
  tile(TILE.GLASSES, 0.9, '#ececec', (a, h) => {
    felt(a, h, 0.35);
    for (let i = 0; i <= 6; i++) { const u = i / 6, x = u * TS; line(a, x, 0, x, TS * 0.8, 1.6, 'rgba(0,0,0,0.28)'); line(h, x, 0, x, TS * 0.8, 2.4, 'rgba(0,0,0,0.6)'); for (const d of [-0.012, 0.012]) stitch(a, h, [[u + d, 0.2], [u + d, 1]], false, 0.16); }
    stitch(a, h, [[0, 0.17], [1, 0.17]], false, 0.18);
    for (const v of [0.08, 0.11, 0.14]) stitch(a, h, [[0.05, v], [0.95, v]], false, 0.16);
  });
}
