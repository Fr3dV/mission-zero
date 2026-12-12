// Sélecteur du point de départ à l'accueil (contrat v7, chantier V1) — créé dans createMaps (ctx disponible, données chargées).
// Un départ est un CARREFOUR choisi dans une liste (jamais un point libre, jamais plus précis). La recherche de rue se fait
// sur l'appareil (streets.js) : rien ne part sur le réseau, rien n'est écrit dans la barre du navigateur.
// Rien n'est téléporté avant « Jouer » : au clic, voile « Cap sur : … », `ui:startPicked`, puis la suite normale.
import { h, typo } from './util.js';
import { buildStreetIndex } from './streets.js';

const CENTRAL = { paris: 'Place de la Concorde', toulouse: 'Place du Capitole' };
const ROOM_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const WAIT_MAX_MS = 7000;

export function createStartPick(ctx, shell) {
  const slot = shell?.startSlot;
  if (!slot || shell.autostart || shell.redirecting) return null; // sous ?autostart=1 l'accueil est sauté : rien à monter
  const { bus } = ctx;
  const cityId = ctx.city?.id || shell.city?.id || 'paris';
  const central = CENTRAL[cityId] || 'Centre-ville';
  const links = () => ctx.links || null;

  let picked = null; // { x, z, label } choisi dans le sélecteur
  const current = ctx.start || null; // départ en vigueur : lien (`src: 'link'`) ou départ retenu (`src: 'saved'`)
  let reverted = false; // « Revenir à <place centrale> » pressé pour un départ retenu
  let index = null, street = null;

  if (current?.src === 'link') shell.setLinkStart?.(current.label);

  // ---- ligne « Point de départ »
  const lineLbl = h('span', { class: 'mza-start-k' });
  const lineVal = h('strong', { class: 'mza-start-v' });
  const btnCentral = h('button', { class: 'mz-btn mz-btn--sm mz-btn--ghost mza-start-btn', type: 'button', onclick: toCentral });
  const btnStreet = h('button', { class: 'mz-btn mz-btn--sm mz-btn--ghost mza-start-btn', type: 'button', text: 'Une rue…', onclick: () => openPick() });
  const pubNote = h('div', { class: 'mza-pubnote', hidden: true },
    h('p', { text: 'Dans la salle publique, les autres joueurs vous voient arriver ici.' }),
    h('button', { class: 'mz-btn mz-btn--sm mza-start-btn', type: 'button', text: 'Jouer dans une salle à moi', onclick: ownRoom }));

  // ---- sélecteur : recherche d'une rue, puis choix d'un carrefour de cette rue
  const searchIn = h('input', { class: 'mz-input mza-pick-in', type: 'search', maxlength: '40', autocomplete: 'off', spellcheck: 'false', placeholder: 'Nom d’une rue…', 'aria-label': 'Rechercher une rue' });
  const pickTitle = h('span', { class: 'mza-pick-title', text: 'Choisissez une rue' });
  const pickList = h('div', { class: 'mza-pick-list', role: 'listbox' });
  const keepIn = h('input', { type: 'checkbox' });
  keepIn.checked = true;
  const pick = h('div', { class: 'mza-pick', hidden: true },
    h('div', { class: 'mza-pick-head' },
      h('button', { class: 'mz-btn mz-btn--sm mz-btn--ghost mza-start-btn', type: 'button', text: 'Retour', onclick: back }),
      pickTitle),
    searchIn, pickList,
    h('label', { class: 'mza-pick-keep' }, keepIn, h('span', { text: 'Retenir ce départ' })));
  searchIn.addEventListener('input', () => listStreets());
  searchIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pickList.querySelector('button')?.click(); } });

  slot.replaceChildren(
    h('div', { class: 'mza-start-line' }, h('span', { class: 'mza-start-txt' }, lineLbl, lineVal), h('div', { class: 'mza-start-btns' }, btnCentral, btnStreet)),
    pubNote, pick);
  if (shell.isReady?.()) slot.hidden = false;

  const effective = () => picked || (current && !reverted ? current : null);
  function paint() {
    const eff = effective();
    if (picked) { lineLbl.textContent = typo('Point de départ : '); lineVal.textContent = picked.label; }
    else if (eff) { lineLbl.textContent = typo('Départ : '); lineVal.textContent = eff.label; }
    else { lineLbl.textContent = typo('Point de départ : '); lineVal.textContent = central; }
    btnCentral.textContent = typo(eff && !picked ? `Revenir à ${central}` : central);
    btnCentral.classList.toggle('is-on', !eff);
    btnCentral.setAttribute('aria-pressed', eff ? 'false' : 'true');
    btnStreet.classList.toggle('is-on', !!picked);
    // vie privée : un départ personnalisé dans la salle publique de la ville se voit — on le dit, et on propose une salle à soi
    pubNote.hidden = !(eff && shell.room?.() === cityId);
  }
  function toCentral() {
    closePick();
    if (picked) { picked = null; paint(); return; }
    if (current && !reverted) {
      try { links()?.startPref.set(null); } catch { /* stockage indisponible */ }
      // un départ venu d'un lien vaut pour cette session : seul le départ retenu est oublié
      if (current.src !== 'link') reverted = true;
      else bus.emit('toast', { text: 'Départ retenu oublié. Ce lien reste votre départ pour cette partie.', kind: 'info' });
    }
    paint();
  }
  function ownRoom() {
    let code = '';
    for (let i = 0; i < 6; i++) code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
    shell.roomIn.value = code;
    shell.roomIn.dispatchEvent(new Event('input'));
    paint();
  }
  shell.roomIn?.addEventListener('input', paint);

  function openPick() {
    if (!pick.hidden) { closePick(); return; }
    if (!index) { try { index = buildStreetIndex(ctx.worldData); } catch { index = { count: 0, search: () => [], crossings: () => [] }; } }
    street = null; pick.hidden = false; slot.classList.add('is-picking');
    listStreets();
    if (!shell.coarse) searchIn.focus();
  }
  function closePick() { pick.hidden = true; slot.classList.remove('is-picking'); }
  function back() { if (street) { street = null; listStreets(); } else closePick(); }
  const row = (main, sub, onclick) => h('button', { class: 'mza-pick-row', type: 'button', role: 'option', onclick }, h('b', { text: main }), sub ? h('span', { text: sub }) : null);
  function listStreets() {
    street = null; searchIn.hidden = false;
    pickTitle.textContent = typo('Choisissez une rue');
    const q = searchIn.value, res = index ? index.search(q) : [];
    if (res.length) pickList.replaceChildren(...res.map((s) => row(s.name, null, () => listCrossings(s))));
    else pickList.replaceChildren(h('p', { class: 'mza-pick-empty', text: q.trim().length >= 2 ? `Aucune rue de ce nom à ${ctx.city?.name || 'cette ville'}.` : 'Tapez les premières lettres d’une rue.' }));
  }
  function listCrossings(s) {
    street = s; searchIn.hidden = true;
    pickTitle.textContent = typo(`${s.name} : choisissez un carrefour`);
    const cs = index.crossings(s.key);
    pickList.replaceChildren(...cs.map((c) => row(c.with, 'Carrefour', () => choose(c))));
    pickList.scrollTop = 0;
  }
  function choose(c) {
    picked = { x: c.x, z: c.z, label: c.label };
    closePick(); paint();
  }

  // ---- au clic sur « Jouer »
  const pending = () => { try { return Number(ctx.world?.stats?.pending) || 0; } catch { return 0; } };
  shell.prePlay = () => {
    let target = picked;
    // départ retenu abandonné pour la place centrale : on y retourne dès cette partie
    if (!target && reverted && current) {
      let p = null;
      try { p = links()?.snapPlace(0, 0) || null; } catch { p = null; }
      target = { x: p?.x ?? 0, z: p?.z ?? 0, label: central, central: true };
    }
    if (!target) return null;
    const veil = h('div', { class: 'mz-switch mza-veil', dataset: { theme: cityId } },
      h('span', { class: 'mz-eyebrow', text: 'Point de départ' }), h('strong', { class: 'mza-veil-t', text: `Cap sur : ${target.label}` }), h('div', { class: 'mz-bar is-busy' }, h('i')));
    shell.ui.appendChild(veil);
    bus.emit('ui:startPicked', { x: target.x, z: target.z, label: target.label });
    if (!target.central && keepIn.checked) { try { links()?.startPref.set({ x: target.x, z: target.z, label: target.label }); } catch { /* non retenu */ } }
    // le quartier d'arrivée se construit : on attend la file des tuiles (7 s au plus), puis la suite normale
    return new Promise((resolve) => {
      const t0 = performance.now();
      const done = () => { clearInterval(timer); veil.classList.add('is-out'); setTimeout(() => veil.remove(), 400); resolve(); };
      const timer = setInterval(() => { const dt = performance.now() - t0; if (dt >= WAIT_MAX_MS || (dt >= 500 && pending() === 0)) done(); }, 100);
    });
  };

  paint();
  return {
    el: slot,
    get picked() { return picked; },
    /** Mise au point et sondes : choisit un carrefour sans passer par la liste. */
    choose,
    open: openPick,
  };
}
