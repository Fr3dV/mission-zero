// Mode photo et carte postale « Rejoins-moi ici » (contrat v7, chantier V6) — module interface.
// Entrées : player:photo (touche P), bouton tactile du HUD, entrée du téléphone -> ctx.ui.photo.open().
// Pendant le mode : classe .is-photo sur la racine (HUD, minicarte, toasts, chat masqués), barre .mzb-photo en deux groupes
// (le bas-centre reste au menu gamzu), ctx.ui.isOpen() reste FAUX et ctx.player.enabled n'est pas touché (le regard = caméra libre).
// La carte postale ne passe par aucun serveur : capture locale (ctx.env.capture), composition locale (postcard.js), partage local.
// Sortie TOUJOURS propre (try / finally) : forçages d'heure, de météo et de teinte rendus, caméra rendue, photo:close émis.
import { h, icon, lsGet, lsSet, copyText, clamp, fmtHour, typo } from './util.js';
import { cityArt } from './cityart.js';
import * as POSTCARD from './postcard.js';
import * as JOBS from '@shared/jobs.js';

// [id, libellé, valeurs de ctx.env.setGrade, filtre CSS équivalent (aperçu et carte en qualité basse)]
export const FILTERS = [
  ['nat', 'Naturel', null, ''],
  ['carte', 'Carte postale', { saturation: 1.25, contrast: 1.08, vignette: 0.35, tint: [1.04, 1.0, 0.94] }, 'saturate(1.25) contrast(1.08) sepia(0.1)'],
  ['nuit', 'Nuit bleue', { saturation: 0.85, contrast: 1.10, vignette: 0.40, tint: [0.82, 0.92, 1.15] }, 'saturate(0.85) contrast(1.1) brightness(0.94) hue-rotate(-14deg)'],
  ['sepia', 'Sépia rose', { saturation: 0.35, contrast: 1.05, vignette: 0.45, tint: [1.12, 0.98, 0.90] }, 'grayscale(0.65) sepia(0.45) contrast(1.05)'],
  ['nb', 'Noir et blanc', { saturation: 0, contrast: 1.15, vignette: 0.40, tint: [1, 1, 1] }, 'grayscale(1) contrast(1.15)'],
];
const WEATHERS = [['clear', 'Soleil', 'sun'], ['overcast', 'Nuages', 'cloud'], ['rain', 'Pluie', 'rain']];
const MOVING = 1.4; // m/s : au-delà, pas de photo pendant un tracé

const FEM = /^(tour|pyramide|cour|colonne|conciergerie|gare|bourse|flamme|statue|place|basilique|cathédrale|médiathèque|halle|cité|fontaine|chapelle|bibliothèque|porte)(?=[\s-]|$)/i;
const BARE = /^(notre-dame|saint-|sainte-|aeroscopia|téléo)/i;
const PLUR = /^(galeries|halles|jardins|arènes)(?=[\s-]|$)/i;
/** « près de la Tour Eiffel », « près du Capitole », « près de l’Arc de Triomphe », « près des Invalides », « près de Notre-Dame de Paris ». */
export function nearPlace(name) {
  const n = String(name || '').trim();
  if (!n) return '';
  let m;
  if ((m = /^les\s+(.+)$/i.exec(n))) return `près des ${m[1]}`;
  if ((m = /^le\s+(.+)$/i.exec(n))) return `près du ${m[1]}`;
  if (/^(la\s|l['’])/i.test(n)) return `près de ${n[0].toLowerCase()}${n.slice(1)}`;
  if (BARE.test(n)) return /^[aeiouyàâéèêîôû]/i.test(n) ? `près d’${n}` : `près de ${n}`;
  if (PLUR.test(n)) return `près des ${n}`;
  if (FEM.test(n)) return `près de la ${n}`;
  if (/^[aeiouyàâéèêîôûh]/i.test(n)) return `près de l’${n}`;
  return `près du ${n}`;
}

/**
 * @param {object} ctx
 * @param {object} env { ui:racine .mz, touch:bool, toast:(texte, genre) => void, blocked:() => bool (accueil, panneau ou chat ouvert),
 *                       street:() => nom de la rue affichée par la plaque | null, unlock:() => void (rend le pointeur) }
 */
export function createPhoto(ctx, env) {
  const { bus, store } = ctx;
  const ui = env.ui;
  const has = (c) => (typeof ctx.net?.has === 'function' ? !!ctx.net.has(c) : Array.isArray(store.feat) && store.feat.includes(c));
  const dev = ctx.params?.get?.('photodev') === '1'; // mise au point sans le lot joueur : la caméra reste celle du jeu
  const cam = () => ctx.player?.photo || null;
  const canvas = () => ctx.canvas || ctx.renderer?.domElement || null;
  const cityName = ctx.city?.name || 'Paris', cityId = ctx.city?.id || 'paris';
  const S = { on: false, t0: 0, toggleT: 0, busy: false, ov: {}, filter: 0, css: '', url: null, card: null };

  // ---------------------------------------------------------------- barre
  const hourV = h('b', { text: '12:00' });
  const hourIn = h('input', { class: 'mz-range', type: 'range', min: '0', max: '24', step: '0.25', value: '12', 'aria-label': 'Heure' });
  const fovV = h('b', { text: '55°' });
  const fovIn = h('input', { class: 'mz-range', type: 'range', min: '20', max: '90', step: '1', value: '55', 'aria-label': 'Champ' });
  const distV = h('b', { text: '6 m' });
  const distIn = h('input', { class: 'mz-range', type: 'range', min: '2', max: '30', step: '0.5', value: '6', 'aria-label': 'Distance' });
  const nameIn = h('input', { type: 'checkbox', 'aria-label': 'Avec mon pseudo' });
  const wxBtns = WEATHERS.map(([id, t, ic]) => h('button', { class: 'mzb-photo-wx', type: 'button', title: t, 'aria-label': t, dataset: { wx: id }, onclick: (e) => { setWeather(id); e.currentTarget.blur(); } }, icon(ic, 17)));
  const fBtns = FILTERS.map(([id, t], i) => h('button', { class: 'mzb-photo-f', type: 'button', title: t, 'aria-label': `Filtre ${t}`, dataset: { filter: id }, onclick: (e) => { setFilter(i, true); e.currentTarget.blur(); } }, h('i'), h('span', { text: t })));
  const field = (label, value, input, cls = '') => h('label', { class: 'mzb-photo-field ' + cls }, h('span', null, label, value ? ' ' : null, value), input);
  const shutter = h('button', { class: 'mzb-photo-shot', type: 'button', title: 'Prendre la photo', 'aria-label': 'Prendre la photo', dataset: { act: 'shot' }, onclick: () => { shutter.blur(); shoot(); } }, icon('camera', 22));
  const closeB = h('button', { class: 'mz-iconbtn mzb-photo-x', type: 'button', title: env.touch ? 'Fermer' : 'Fermer (Échap)', 'aria-label': 'Fermer le mode photo', dataset: { act: 'photo-close' }, onclick: () => close() }, icon('close'));
  const bar = h('div', { class: 'mzb-photo', hidden: true },
    h('div', { class: 'mzb-photo-g mzb-photo-l' },
      field('Heure', hourV, hourIn),
      h('div', { class: 'mzb-photo-wxs', role: 'group', 'aria-label': 'Météo' }, wxBtns),
      h('div', { class: 'mzb-photo-fs', role: 'group', 'aria-label': 'Filtre' }, fBtns)),
    h('div', { class: 'mzb-photo-g mzb-photo-r' },
      field('Champ', fovV, fovIn),
      field('Distance', distV, distIn),
      h('label', { class: 'mzb-photo-check' }, nameIn, h('span', { text: 'avec mon pseudo' })),
      shutter, closeB));
  const flash = h('div', { class: 'mzb-flash', hidden: true });
  const modal = h('div', { class: 'mz-modal mzb-card', hidden: true });
  ui.append(bar, flash, modal);
  // un curseur qui garde le focus avalerait les touches du jeu (P, Échap passent, les flèches non) : on le rend après chaque réglage
  for (const el of [hourIn, fovIn, distIn, nameIn]) el.addEventListener('change', () => el.blur());

  const call = (f) => { try { return f(); } catch (e) { console.warn('[photo]', e); return undefined; } };
  function override() { call(() => ctx.env?.setOverride?.({ ...S.ov })); }
  function paintHour(v) { hourV.textContent = fmtHour(v >= 24 ? 0 : v); }
  hourIn.addEventListener('input', () => { const v = clamp(Number(hourIn.value) || 0, 0, 24); S.ov.hour = v >= 24 ? 0 : v; paintHour(v); override(); });
  function paintWeather(name) { for (const b of wxBtns) b.classList.toggle('is-on', b.dataset.wx === name); }
  function setWeather(name) { S.ov.weather = name; paintWeather(name); override(); }
  /** Teinte : chaîne de post-traitement si elle existe, sinon aperçu par filtre CSS du canvas (et la même chaîne pour la carte). */
  function setFilter(i, save) {
    const f = FILTERS[i] || FILTERS[0];
    S.filter = FILTERS.indexOf(f);
    if (save) lsSet('mz.photo.filter', f[0]);
    for (const b of fBtns) b.classList.toggle('is-on', b.dataset.filter === f[0]);
    const ok = f[2] == null ? (call(() => ctx.env?.setGrade?.(null)), true) : call(() => ctx.env?.setGrade?.(f[2])) === true;
    S.css = ok ? '' : f[3];
    const c = canvas();
    if (c) c.style.filter = S.css;
  }
  fovIn.addEventListener('input', () => { const v = clamp(Number(fovIn.value) || 55, 20, 90); fovV.textContent = `${Math.round(v)}°`; call(() => cam()?.set?.({ fov: v })); });
  distIn.addEventListener('input', () => { const v = clamp(Number(distIn.value) || 6, 2, 30); distV.textContent = `${v.toLocaleString('fr-FR')} m`; call(() => cam()?.set?.({ dist: v })); });
  nameIn.addEventListener('change', () => lsSet('mz.photo.name', nameIn.checked ? '1' : '0'));

  // ---------------------------------------------------------------- entrée et sortie
  function speed() { const p = ctx.player; const v = p?.mode === 'vehicle' ? p.vehicle?.speed : p?.speed; return Math.abs(Number(v) || 0); }
  function open() {
    if (S.on) return true;
    if (!has('photo')) { env.toast('Indisponible sur ce serveur.', 'error'); return false; }
    if (env.blocked?.()) return false;
    let kind = null;
    try { kind = ctx.gameplay?.activity?.kind; } catch { kind = null; }
    if ((kind === 'run' || kind === 'draft') && speed() > MOVING) { env.toast('Arrêtez-vous pour prendre la photo.', 'info'); return false; }
    const c = cam();
    if (c?.enter) { if (call(() => c.enter()) !== true) return false; } // le lot joueur dit lui-même pourquoi (un seul toast)
    else if (!dev) { env.toast('Mode photo indisponible pour l’instant.', 'error'); return false; }
    S.on = true; S.t0 = S.toggleT = performance.now(); S.ov = {}; S.busy = false;
    env.unlock?.();
    // état initial de la barre : heure et météo du moment, réglages de la caméra libre, filtre retenu
    const hr = clamp(Number(store.timeOfDay) || 0, 0, 24);
    hourIn.value = String(Math.round(hr * 4) / 4); paintHour(hr);
    paintWeather(call(() => ctx.env?.weather) || '');
    const g = call(() => c?.get?.()) || {};
    const fov = clamp(Number(g.fov) || Number(ctx.camera?.fov) || 55, 20, 90), dist = clamp(Number(g.dist) || 6, 2, 30);
    fovIn.value = String(Math.round(fov)); fovV.textContent = `${Math.round(fov)}°`;
    distIn.value = String(Math.round(dist * 2) / 2); distV.textContent = `${(Math.round(dist * 2) / 2).toLocaleString('fr-FR')} m`;
    nameIn.checked = lsGet('mz.photo.name', '0') === '1';
    ui.classList.add('is-photo'); bar.hidden = false;
    setFilter(Math.max(0, FILTERS.findIndex((f) => f[0] === lsGet('mz.photo.filter', 'nat'))), false);
    bus.emit('photo:open', {});
    return true;
  }
  function close() {
    if (!S.on) return;
    S.on = false; S.toggleT = performance.now(); S.busy = false;
    try { hideCard(); } catch (e) { console.warn('[photo]', e); }
    try { ctx.env?.setOverride?.(null); } catch (e) { console.warn('[photo]', e); }
    try { ctx.env?.setGrade?.(null); } catch (e) { console.warn('[photo]', e); }
    try { const c = canvas(); if (c) c.style.filter = ''; } catch (e) { console.warn('[photo]', e); }
    try { cam()?.exit?.(); } catch (e) { console.warn('[photo]', e); }
    try {
      S.ov = {}; S.css = '';
      ui.classList.remove('is-photo'); bar.hidden = true; flash.hidden = true;
      if (document.activeElement instanceof HTMLElement && bar.contains(document.activeElement)) document.activeElement.blur();
    } finally { bus.emit('photo:close', {}); }
  }
  /** P (player:photo), bouton tactile : bascule ; deux demandes dans le même quart de seconde n'en font qu'une. */
  function toggle() {
    if (performance.now() - S.toggleT < 250) return;
    S.toggleT = performance.now();
    if (S.on) close(); else open();
  }
  bus.on('player:photo', toggle);

  // ---------------------------------------------------------------- déclencheur
  /** Repli sans ctx.env.capture : un rendu puis toBlob dans la MÊME tâche (sans preserveDrawingBuffer, plus tard l'image serait noire). */
  function rawCapture() {
    return new Promise((resolve, reject) => {
      const c = ctx.renderer?.domElement || canvas();
      if (!c?.toBlob) { reject(new Error('capture indisponible')); return; }
      try { if (ctx.env?.render) ctx.env.render(0); else ctx.renderer?.render?.(ctx.scene, ctx.camera); } catch (e) { reject(e); return; }
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('capture vide'))), 'image/jpeg', 0.9);
    });
  }
  async function sizeOf(blob) {
    try { const bm = await createImageBitmap(blob); const o = { w: bm.width, h: bm.height }; bm.close?.(); return o; } catch { const c = canvas(); return { w: c?.width || 0, h: c?.height || 0 }; }
  }
  function place() {
    const p = ctx.player?.pos;
    let lm = null;
    try { lm = p && JOBS.nearestLandmark ? JOBS.nearestLandmark(cityId, { x: p.x, z: p.z }) : null; } catch { lm = null; }
    const street = env.street?.() || '';
    if (lm?.name && (lm.dist <= 800 || !street)) return nearPlace(lm.name);
    return street || cityName;
  }
  function doFlash() { flash.hidden = false; flash.classList.remove('is-on'); void flash.offsetWidth; flash.classList.add('is-on'); setTimeout(() => { flash.hidden = true; }, 170); }
  async function shoot() {
    if (!S.on || S.busy) return;
    S.busy = true;
    let failed = false;
    try {
      const blob = typeof ctx.env?.capture === 'function' ? await ctx.env.capture({ maxW: 1920 }) : await rawCapture();
      if (!(blob instanceof Blob) || !blob.size) throw new Error('capture vide');
      if (!S.on) return; // sortie forcée pendant la capture
      const { w, h: hh } = await sizeOf(blob);
      bus.emit('photo:shot', { w, h: hh });
      doFlash();
      let card = blob;
      try {
        if (typeof POSTCARD.compose === 'function') {
          const out = await POSTCARD.compose({ image: blob, city: cityName, place: place(), hour: Number(store.timeOfDay) || 0,
            name: nameIn.checked ? store.me?.name || null : null, stampSvg: call(() => cityArt(cityId)) || null, filter: S.css || null });
          if (out instanceof Blob && out.size > 0) card = out;
        }
      } catch (e) { console.warn('[photo] carte postale : image brute', e); card = blob; }
      if (S.on) showCard(card);
    } catch (e) {
      failed = true;
      console.warn('[photo] déclencheur', e);
    } finally {
      S.busy = false;
      if (failed) { close(); env.toast('La photo n’a pas pu être prise.', 'error'); }
    }
  }

  // ---------------------------------------------------------------- fenêtre de la carte postale
  function hideCard() {
    if (modal.hidden && !S.url) return;
    modal.hidden = true; modal.replaceChildren(); ui.classList.remove('is-photocard');
    if (S.url) { try { URL.revokeObjectURL(S.url); } catch { /* sans objet */ } S.url = null; }
    S.card = null;
  }
  function showCard(blob) {
    hideCard();
    S.card = blob; S.url = URL.createObjectURL(blob);
    const fname = `carte-postale-${cityId}.jpg`;
    let file = null;
    try { file = new File([blob], fname, { type: blob.type || 'image/jpeg' }); } catch { file = null; }
    let canShare = false;
    try { canShare = !!file && typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [file] }); } catch { canShare = false; }
    // iOS : navigator.share avec fichier exige un geste direct — la carte est composée AVANT, le partage part dans le clic
    const share = canShare
      ? h('button', { class: 'mz-btn mz-btn--gold', type: 'button', dataset: { act: 'card-share' }, onclick: () => { try { navigator.share({ files: [file], title: `Mission Zéro — ${cityName}` })?.catch?.(() => {}); } catch (e) { console.warn('[photo] partage', e); } } }, icon('share', 15), 'Partager')
      : h('a', { class: 'mz-btn mz-btn--gold', href: S.url, download: fname, dataset: { act: 'card-download' } }, icon('share', 15), 'Télécharger');
    const linkT = h('span', { text: 'Copier le lien du lieu' });
    const link = h('button', { class: 'mz-btn', type: 'button', dataset: { act: 'card-link' }, onclick: async () => {
      const p = ctx.player?.pos;
      let url = null;
      // c'est build() qui arrondit au carrefour : l'adresse n'est jamais fabriquée ici ; hors-ligne, sans salle
      try { url = p && ctx.links?.build ? ctx.links.build({ at: { x: p.x, z: p.z }, room: !(has('offline') || store.offline) }) : null; } catch { url = null; }
      const ok = url ? await copyText(url) : false;
      linkT.textContent = typo(ok ? 'Lien copié' : 'Copie impossible');
    } }, icon('pin', 15), linkT);
    modal.replaceChildren(h('div', { class: 'mz-sheet mzb-card-sheet', role: 'dialog', 'aria-label': 'Carte postale' },
      h('img', { class: 'mzb-card-img', src: S.url, alt: `Carte postale de ${cityName}` }),
      h('div', { class: 'mzb-card-row' }, share, link,
        h('button', { class: 'mz-btn mz-btn--ghost', type: 'button', dataset: { act: 'card-again' }, text: 'Reprendre une photo', onclick: hideCard }),
        h('button', { class: 'mz-btn mz-btn--ghost', type: 'button', dataset: { act: 'card-close' }, text: 'Fermer', onclick: close }))));
    modal.hidden = false; ui.classList.add('is-photocard');
  }

  return {
    get on() { return S.on; },
    open, close, toggle,
    /** Échap : ferme d'abord la carte postale, puis le mode. */
    back() { if (!modal.hidden) hideCard(); else close(); },
    /** ~15 Hz : sortie forcée quand le lot joueur coupe sa caméra libre (choc, poursuite, véhicule qui bouge). */
    tick() { if (S.on && performance.now() - S.t0 > 250) { const c = cam(); if (c && c.on === false) close(); } },
    /** Sondes : carte postale affichée (Blob) et filtre CSS courant. */
    card: () => S.card, cssFilter: () => S.css, shoot,
  };
}
