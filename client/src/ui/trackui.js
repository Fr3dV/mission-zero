// Tracés dans la grande carte (contrat v7, chantier V4) — tiroir « Tracés », fiche d'un tracé, formulaire de nom.
// Créé par createMaps. Lecture défensive : `ctx.gameplay.tracks`, `ctx.links`, `ctx.net.has` peuvent manquer (boutons
// inactifs avec une infobulle, jamais d'exception). Les refus du serveur (net:error) sont répétés sous la ligne concernée,
// SANS toast : net a déjà affiché le même texte, une fois.
import { h, icon, typo, fill, fmtDist, fmtRecord, copyText, confirmButton } from './util.js';

const LIST_EVERY_MS = 10000, NAME_MAX = 28;
const sec = (s) => (Number.isFinite(+s) ? (fmtRecord ? fmtRecord(+s) : `${(+s).toFixed(1)} s`) : '—');
const km = (m) => (Number.isFinite(+m) ? fmtDist(+m) : '—');
const plays = (n) => { const v = Math.max(0, Math.round(+n || 0)); return `${v} course${v > 1 ? 's' : ''}`; };

/**
 * @param ctx
 * @param {{ close(): void, redraw(): void, focus(x, z, zoom?): void }} map  services de la grande carte
 * @returns {{ btn, el, open(view, data?), onOpenBig(data?), onCloseBig(), shown(): object|null, isOpen(): boolean }}
 */
export function createTrackUI(ctx, map) {
  const { bus, store } = ctx;
  const T = () => { try { return ctx.gameplay?.tracks || null; } catch { return null; } };
  const has = (cap) => { try { return !!ctx.net?.has?.(cap); } catch { return false; } };
  const isDraft = () => T()?.phase === 'draft';

  let view = 'list', lastList = -Infinity, want = null, shown = null, mine = null, saveData = null, err = '', listErr = '';
  const body = h('div', { class: 'mza-tracks-body' });
  const title = h('strong', { text: 'Tracés' });
  const el = h('aside', { class: 'mza-tracks', hidden: true, 'aria-label': 'Tracés' },
    h('div', { class: 'mza-tracks-head' }, h('span', { class: 'mz-eyebrow', text: 'Courses des joueurs' }), title,
      h('button', { class: 'mz-iconbtn mza-tracks-x', type: 'button', title: 'Fermer les tracés', 'aria-label': 'Fermer les tracés', onclick: () => hide() }, icon('close'))),
    body);
  const btn = h('button', { class: 'mz-btn mz-btn--sm mza-tracks-btn', type: 'button', text: 'Tracés', title: 'Tracés : créer une course, vos tracés, Parcours du jour', onclick: () => (el.hidden ? open('list') : hide()) });

  const B = (text, onclick, cls = '', attrs = {}) => h('button', { class: 'mz-btn mz-btn--sm ' + cls, type: 'button', text, onclick, ...attrs });
  const errLine = (t) => (t ? h('p', { class: 'mza-err', role: 'alert', text: t }) : null);
  const mark = (on) => { el.parentElement?.classList.toggle('mza-tracks-on', on); };
  function hide() { el.hidden = true; mark(false); }

  function askList() {
    const now = performance.now();
    if (now - lastList < LIST_EVERY_MS || !has('track')) return;
    lastList = now;
    bus.emit('intent:trackList', {});
  }
  function askInfo(code) {
    if (!code) return;
    want = code; listErr = '';
    bus.emit('intent:trackGet', { code });
  }

  // ---------- Vue « liste »
  function trackRow(t, withBest) {
    const sub = [km(t.len), plays(t.plays)];
    if (withBest && t.best) sub.push(`record : ${t.best.name || '…'} · ${sec(t.best.sec)}`);
    return h('button', { class: 'mza-track-row', type: 'button', onclick: () => askInfo(t.code) },
      h('b', { text: t.name || 'Tracé' }),
      withBest && t.lost ? h('span', { class: 'mz-badge mz-badge--rouge mza-lost', text: 'Record perdu' }) : null,
      h('span', { class: 'mza-track-sub', text: sub.join(' · ') }));
  }
  function renderList() {
    title.textContent = 'Tracés';
    const kids = [];
    if (!has('track')) {
      kids.push(h('p', { class: 'mza-note', text: has('offline') || !store.online ? 'Les tracés nécessitent une connexion.' : 'Indisponible sur ce serveur.' }));
      fill(body, kids);
      return;
    }
    const t = T(), L = store.tracks || {};
    // création : au tactile et à la manette, ces boutons sont le seul moyen de terminer un tracé
    if (isDraft()) {
      const n = Math.max(0, Math.round(+t.n || 0));
      kids.push(h('div', { class: 'mza-tracks-act' },
        B(`Terminer le tracé (${n} drapeau${n > 1 ? 'x' : ''})`, () => { try { t.finish?.(); } catch { /* lot vehicles */ } render(); }, 'mz-btn--gold mza-finish'),
        B('Abandonner', () => { try { t.drop?.(); } catch { /* lot vehicles */ } setTimeout(render, 60); }, 'mz-btn--ghost')));
    } else {
      const ok = typeof t?.create === 'function';
      kids.push(h('div', { class: 'mza-tracks-act' },
        B('Tracer une course', () => { if (!ok) return; try { t.create(); } catch { /* lot vehicles */ } map.close(); }, 'mz-btn--gold mza-create', ok ? {} : { disabled: true, title: 'Bientôt disponible.' })));
    }
    if (listErr) kids.push(errLine(listErr));
    // Parcours du jour
    const d = has('daily') ? L.daily : null;
    if (d) {
      const line = [km(d.len), `${Math.max(0, Math.round(+d.n || 0))} classé${d.n > 1 ? 's' : ''}`];
      if (d.best) line.push(`meilleur : ${d.best.name || '…'} · ${sec(d.best.sec)}`);
      kids.push(h('section', { class: 'mza-daily' },
        h('span', { class: 'mz-eyebrow', text: 'Parcours du jour' }), h('b', { text: d.name || 'Parcours du jour' }),
        h('span', { class: 'mza-track-sub', text: line.join(' · ') }),
        h('span', { class: 'mza-track-sub', text: d.me ? `Votre rang : ${d.me.rank}${d.me.rank === 1 ? 'er' : 'e'} · ${sec(d.me.sec)}` : 'Vous n’êtes pas encore classé aujourd’hui.' }),
        B('Y aller', () => { const o = T()?.open; if (typeof o !== 'function') return; try { o.call(T(), 'jour', { jump: true }); } catch { /* lot vehicles */ } map.close(); }, 'mz-btn--gold', typeof t?.open === 'function' ? {} : { disabled: true, title: 'Bientôt disponible.' })));
    }
    const my = Array.isArray(L.mine) ? L.mine : [];
    kids.push(h('span', { class: 'mza-tracks-h', text: 'Mes tracés' }), h('p', { class: 'mza-note', text: 'Vos tracés sont liés à cet appareil.' }));
    kids.push(my.length ? h('div', { class: 'mza-track-list' }, my.map((x) => trackRow(x, true))) : h('p', { class: 'mza-empty', text: 'Aucun tracé pour l’instant. Au volant, plantez des drapeaux et faites-en une course.' }));
    const hot = Array.isArray(L.hot) ? L.hot : [];
    if (hot.length) kids.push(h('span', { class: 'mza-tracks-h', text: 'Populaires' }), h('div', { class: 'mza-track-list' }, hot.map((x) => trackRow(x, false)))); // jamais d'auteur
    fill(body, kids);
  }

  // ---------- Vue « fiche »
  function podium(label, list) {
    const rows = [];
    for (let i = 0; i < 5; i++) {
      const r = Array.isArray(list) ? list[i] : null;
      rows.push(h('li', { class: r && r.id != null && r.id === store.me?.id ? 'is-me' : '' }, h('i', { text: String(i + 1) }), h('span', { text: r ? r.name || '…' : '—' }), h('b', { text: r ? sec(r.sec) : '' })));
    }
    return h('div', { class: 'mza-podium' }, h('span', { class: 'mza-tracks-h', text: label }), h('ol', {}, rows));
  }
  function renderInfo() {
    const t = shown;
    if (!t) { view = 'list'; renderList(); return; }
    title.textContent = t.name || 'Tracé'; // le nom rendu par le serveur, jamais le texte saisi
    const g = T(), canOpen = typeof g?.open === 'function', canLink = typeof ctx.links?.build === 'function';
    const author = (t.by?.id != null && t.by.id === store.me?.id) || (store.tracks?.mine || []).some((x) => x.code === t.code);
    const copyB = B('Copier le lien', async () => {
      if (!canLink) return;
      let url = ''; try { url = ctx.links.build({ track: t.code }); } catch { url = ''; }
      const ok = url && await copyText(url);
      copyB.textContent = ok ? 'Lien copié' : 'Copie impossible';
    }, 'mz-btn--ghost', canLink ? {} : { disabled: true, title: 'Bientôt disponible.' });
    const del = author ? confirmButton('Supprimer', 'Confirmer la suppression', () => { err = ''; bus.emit('intent:trackDel', { code: t.code }); setTimeout(() => { lastList = -Infinity; askList(); }, 400); }, 'mz-btn mz-btn--sm mz-btn--ghost mza-del') : null;
    const meLine = mine && (mine.v != null || mine.s != null) ? h('span', { class: 'mza-track-sub', text: `Votre temps : ${[mine.v != null ? `Ville ${sec(mine.v)}` : '', mine.s != null ? `Sport ${sec(mine.s)}` : ''].filter(Boolean).join(' · ')}` }) : null;
    fill(body,
      B('Retour', () => { view = 'list'; err = ''; render(); }, 'mz-btn--ghost mza-back'),
      h('span', { class: 'mza-track-sub', text: [km(t.len), `${Array.isArray(t.cps) ? t.cps.length : 0} drapeaux`, plays(t.plays)].join(' · ') }),
      meLine,
      h('div', { class: 'mza-podiums' }, podium('Ville', t.top?.v), podium('Sport', t.top?.s)),
      h('div', { class: 'mza-tracks-act' },
        B('Y aller', () => { if (!canOpen) return; try { g.open(t.code); } catch { /* lot vehicles */ } map.close(); }, 'mz-btn--gold mza-go', canOpen ? {} : { disabled: true, title: 'Bientôt disponible.' }),
        copyB, del),
      errLine(err));
  }

  // ---------- Vue « enregistrement »
  const nameIn = h('input', { class: 'mz-input mza-save-in', type: 'text', maxlength: String(NAME_MAX), autocomplete: 'off', spellcheck: 'false', placeholder: 'Nom du tracé', 'aria-label': 'Nom du tracé' });
  let sending = false;
  function send(name) {
    if (sending) return;
    sending = true; err = '';
    bus.emit('intent:trackSave', { name: String(name || '').trim().slice(0, NAME_MAX) });
    renderSave();
    setTimeout(() => { if (sending) { sending = false; if (view === 'save') renderSave(); } }, 4000); // sans réponse : on rend la main
  }
  nameIn.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); send(nameIn.value); } });
  nameIn.addEventListener('keyup', (e) => e.stopPropagation());
  function renderSave() {
    title.textContent = typo('Nommez votre tracé');
    const d = saveData || store.trackDraft || {};
    const facts = [d.n != null ? `${d.n} drapeaux` : '', d.len != null ? km(d.len) : '', d.sec != null ? sec(d.sec) : ''].filter(Boolean).join(' · ');
    const dis = sending ? { disabled: true } : {};
    fill(body,
      facts ? h('span', { class: 'mza-track-sub', text: facts }) : null,
      nameIn,
      errLine(err),
      h('p', { class: 'mza-note', text: 'Un nom court et gentil : il sera visible des autres joueurs.' }),
      h('div', { class: 'mza-tracks-act' },
        B(sending ? 'Envoi…' : 'Enregistrer', () => send(nameIn.value), 'mz-btn--gold mza-save', dis),
        B('Sans nom', () => send(''), 'mza-noname', dis),
        B('Abandonner', () => { try { T()?.drop?.(); } catch { /* lot vehicles */ } saveData = null; view = 'list'; map.close(); }, 'mz-btn--ghost')));
  }

  function render() {
    if (el.hidden) return;
    if (view === 'save') renderSave(); else if (view === 'info') renderInfo(); else renderList();
  }
  function open(v = 'list', data) {
    if (v === 'trackSave' || v === 'save') { view = 'save'; saveData = data || saveData; err = ''; sending = false; nameIn.value = ''; }
    else if (v === 'info' && shown) view = 'info';
    else { view = 'list'; askList(); }
    el.hidden = false; mark(true);
    render();
    if (view === 'save' && !map.touch) setTimeout(() => nameIn.focus(), 60);
  }

  // ---------- Bus
  bus.on('track:list', () => { listErr = ''; if (view === 'list') render(); });
  bus.on('track:draft', () => { if (view === 'list') render(); });
  bus.on('net:feat', () => render());
  bus.on('track:info', (e) => {
    if (!e) return;
    if (e.ok && e.track) {
      const asked = want && e.track.code === want, saved = !!e.saved;
      if (!asked && !saved && !(shown && shown.code === e.track.code)) return; // demandé par un autre lecteur (track.js) : rien à ouvrir
      shown = e.track; mine = e.mine || null; want = null; sending = false; err = '';
      if (saved) { saveData = null; lastList = -Infinity; askList(); }
      if (asked || saved || view === 'info') view = 'info';
      if (Array.isArray(shown.cps) && shown.cps[0] && (asked || saved)) map.focus(shown.cps[0][0], shown.cps[0][1]);
      render(); map.redraw();
    } else if (!e.ok && want && (e.code === want || e.code == null)) {
      want = null; listErr = 'Ce tracé n’est plus disponible.';
      if (view === 'list') render();
    }
  });
  bus.on('net:error', (e) => {
    if (!e || typeof e.op !== 'string' || !e.op.startsWith('track')) return;
    const text = typeof e.text === 'string' ? e.text : '';
    sending = false;
    if (e.op === 'track_save') { if (view === 'save') { err = text; render(); } } // le brouillon reste vivant : le formulaire aussi
    else if (e.op === 'track_del') { err = text; if (view === 'info') render(); }
    else { listErr = text; if (view === 'list') render(); }
  });
  // suppression acceptée : la liste rendue par le serveur ne contient plus le tracé affiché
  bus.on('track:list', () => { if (view === 'info' && shown && (store.tracks?.mine || []).every((x) => x.code !== shown.code) && shown.by?.id === store.me?.id) { shown = null; view = 'list'; render(); map.redraw(); } });

  return {
    btn, el, open,
    /** Appelé par openBig : `data` = la donnée de la commande ui:open {panel:'map'} mémorisée, ou null. */
    onOpenBig(data) {
      if (data?.view === 'trackSave') open('trackSave', data);
      else if (data?.view === 'tracks') open('list');
      else if (!el.hidden) { if (view === 'save') view = 'list'; askList(); render(); }
      if (!shown && store.track) shown = store.track; // tracé en cours de guidage : drapeaux sur la carte
    },
    onCloseBig() { if (view === 'save') { view = 'list'; hide(); } },
    shown: () => shown,
    isOpen: () => !el.hidden,
    get view() { return view; },
  };
}
