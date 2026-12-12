// Carte postale « Rejoins-moi ici » (contrat v7, chantier V6) — propriété du lot « shared-contenu ».
// Module PUR : aucune dépendance, rien au niveau du module ne touche `document`. Le lot ui-b le charge par
// espace de noms et se replie sur l'image brute si `compose` manque ou rejette.
// Vie privée : le pseudo n'apparaît QUE si `name` est une chaîne non vide (défaut : sans pseudo).

const NBSP = ' ';
export const CARD_W = 1280, CARD_IMG_H = 720, CARD_BAND_H = 96, CARD_MAX_BYTES = 600 * 1024;

const clean = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');

/** Heure décimale -> « 18 h 40 » (minutes sur deux chiffres, espaces insécables). */
export function hourText(hour) {
  let t = Number(hour);
  if (hour == null || !Number.isFinite(t)) return '';
  t = ((t % 24) + 24) % 24;
  let h = Math.floor(t), m = Math.round((t - h) * 60);
  if (m === 60) { m = 0; h = (h + 1) % 24; }
  return `${h}${NBSP}h${NBSP}${String(m).padStart(2, '0')}`;
}

/** « <Ville> — <place> · 18 h 40 », suivi de « · <pseudo> » seulement si `name` est non vide. */
export function postcardText({ city, place, hour, name } = {}) {
  const c = clean(city), p = clean(place), h = hourText(hour), n = clean(name);
  const head = [c, p].filter(Boolean).join(`${NBSP}— `);
  return [head, h, n].filter(Boolean).join(`${NBSP}· `);
}

// ---- Composition (navigateur seulement) ---------------------------------------------------------
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image illisible'));
    img.src = src;
  });
}

/** SVG -> URL de données dessinable partout : xmlns, largeur et hauteur à la racine si elles manquent. */
function svgDataUrl(svg) {
  let s = String(svg).trim();
  const m = /^<svg\b([^>]*)>/.exec(s);
  if (!m) return null;
  let attrs = m[1];
  if (!/\sxmlns=/.test(attrs)) attrs += ' xmlns="http://www.w3.org/2000/svg"';
  if (!/\swidth=/.test(attrs) || !/\sheight=/.test(attrs)) {
    const vb = /\sviewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/.exec(attrs);
    attrs = attrs.replace(/\s(width|height)="[^"]*"/g, '') + ` width="${vb ? vb[1] : 320}" height="${vb ? vb[2] : 180}"`;
  }
  s = `<svg${attrs}>` + s.slice(m[0].length);
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
}

const toBlob = (canvas, q) => new Promise((resolve, reject) => {
  try { canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob a rendu null'))), 'image/jpeg', q); } catch (e) { reject(e); }
});

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

/** Réduit le corps de police jusqu'à tenir dans `maxW`, puis tronque par « … » en dernier recours. */
function fitText(g, text, maxW, size, min, font) {
  let s = size;
  for (; s > min; s -= 2) { g.font = font(s); if (g.measureText(text).width <= maxW) return text; }
  g.font = font(s);
  if (g.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 4 && g.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t.trimEnd() + '…';
}

/**
 * Compose la carte : image recadrée en 16:9 (1 280 × 720, cadrage centré), bandeau bas de 96 px (texte,
 * timbre de la ville, mention « Mission Zéro »). JPEG, 600 ko au plus. Rejette en cas d'erreur.
 * @param {{image: Blob, city?: string, place?: string, hour?: number, name?: string|null, stampSvg?: string|null, filter?: string|null}} o
 * @returns {Promise<Blob>}
 */
export async function compose({ image, city, place, hour, name = null, stampSvg = null, filter = null } = {}) {
  if (!image || typeof document === 'undefined') throw new Error('compose : image ou document absent');
  const url = URL.createObjectURL(image);
  let img;
  try { img = await loadImage(url); } finally { URL.revokeObjectURL(url); }
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  if (!iw || !ih) throw new Error('compose : image vide');

  const W = CARD_W, H = CARD_IMG_H, B = CARD_BAND_H;
  const canvas = document.createElement('canvas'); // jamais attaché à la page
  canvas.width = W; canvas.height = H + B;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('compose : pas de contexte 2D');

  // image : cadrage centré en 16:9, filtre appliqué à elle seule
  const ar = W / H;
  let sw = iw, sh = ih;
  if (iw / ih > ar) sw = ih * ar; else sh = iw / ar;
  g.save();
  if (filter && typeof g.filter === 'string') g.filter = String(filter);
  g.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, W, H);
  g.restore();

  // bandeau
  g.fillStyle = '#f6f1e6';
  g.fillRect(0, H, W, B);
  g.fillStyle = '#c1121f';
  g.fillRect(0, H, W, 3);

  // timbre de la ville, à droite (absent ou illisible : pas de timbre)
  const pad = 28;
  let right = W - pad;
  if (stampSvg) {
    try {
      const data = svgDataUrl(stampSvg);
      if (data) {
        const st = await loadImage(data);
        const th = B - 24, tw = Math.round(th * 16 / 9), sx = W - pad - tw, sy = H + 13;
        g.save();
        roundRect(g, sx, sy, tw, th, 6);
        g.fillStyle = '#ffffff'; g.fill();
        g.clip();
        g.drawImage(st, sx, sy, tw, th);
        g.restore();
        g.save();
        g.setLineDash([3, 3]); g.lineWidth = 2; g.strokeStyle = '#f6f1e6';
        roundRect(g, sx, sy, tw, th, 6); g.stroke();
        g.restore();
        right = sx - 22;
      }
    } catch { /* pas de timbre */ }
  }

  // mention « Mission Zéro »
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#c1121f';
  g.font = '600 20px Georgia, "Times New Roman", serif';
  const brand = 'Mission Zéro';
  const bw = g.measureText(brand).width;
  g.textAlign = 'right';
  g.fillText(brand, right, H + B / 2 + 7);
  right -= bw + 26;

  // texte de la carte
  g.textAlign = 'left';
  g.fillStyle = '#1b2233';
  const font = (s) => `600 ${s}px Georgia, "Times New Roman", serif`;
  const line = fitText(g, postcardText({ city, place, hour, name }), right - pad, 30, 18, font);
  g.fillText(line, pad, H + B / 2 + 10);

  // JPEG : qualité 0,88, abaissée par pas de 0,08 tant que le poids dépasse 600 ko
  let q = 0.88, blob = await toBlob(canvas, q);
  while (blob.size > CARD_MAX_BYTES && q > 0.25) { q -= 0.08; blob = await toBlob(canvas, q); }
  canvas.width = canvas.height = 0;
  return blob;
}
