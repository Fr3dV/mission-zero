// Carte postale (contrat v7, V6) — test PUR de postcardText ; compose se vérifie dans le navigateur
// (client/debug/shared-contenu-v7-postcard.html).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as POSTCARD from './postcard.js';

const { postcardText } = POSTCARD;
const NB = ' ';

test('postcardText — ville, lieu, heure ; sans pseudo par défaut', () => {
  const t = postcardText({ city: 'Paris', place: 'près de la Tour Eiffel', hour: 18.67 });
  assert.equal(t, `Paris${NB}— près de la Tour Eiffel${NB}· 18${NB}h${NB}40`);
  assert.equal(postcardText({ city: 'Paris', place: 'rue de Rivoli', hour: 18.67, name: null }), `Paris${NB}— rue de Rivoli${NB}· 18${NB}h${NB}40`);
  for (const name of [undefined, null, '', '   ', 42, {}]) assert.ok(!/·[^·]*·/.test(postcardText({ city: 'Paris', place: 'quai Branly', hour: 12, name })), `pseudo absent pour ${JSON.stringify(name)}`);
});

test('postcardText — avec pseudo seulement si la chaîne est non vide', () => {
  assert.equal(postcardText({ city: 'Toulouse', place: 'rue du Taur', hour: 9.083, name: 'Zed' }), `Toulouse${NB}— rue du Taur${NB}· 9${NB}h${NB}05${NB}· Zed`);
});

test('postcardText — heures : minutes sur deux chiffres, arrondi, minuit', () => {
  const h = (hour) => postcardText({ city: 'Paris', place: 'x', hour }).split('· ')[1];
  assert.equal(h(9.083), `9${NB}h${NB}05`);
  assert.equal(h(0), `0${NB}h${NB}00`);
  assert.equal(h(14.5), `14${NB}h${NB}30`);
  assert.equal(h(17.999), `18${NB}h${NB}00`);
  assert.equal(h(23.9999), `0${NB}h${NB}00`);
  assert.equal(h(24), `0${NB}h${NB}00`);
  assert.equal(postcardText({ city: 'Paris', place: 'x' }), `Paris${NB}— x`, 'heure absente : pas de segment vide');
});

test('postcardText — typographie : espaces insécables avant le tiret, le point médian et autour de « h »', () => {
  const t = postcardText({ city: 'Paris', place: 'place de la Concorde', hour: 7.25, name: 'Ada' });
  assert.ok(!/ [—·]/.test(t), 'pas d\'espace sécable avant — ou ·');
  assert.ok(!/\d h|h \d/.test(t), 'pas d\'espace sécable autour de h');
  assert.ok(t.includes(`7${NB}h${NB}15`));
});

test('postcard.js — module pur : aucun import, rien ne touche document au chargement', () => {
  const src = readFileSync(fileURLToPath(new URL('./postcard.js', import.meta.url)), 'utf8');
  assert.ok(!/^\s*import\b/m.test(src) && !/\bimport\s*\(/.test(src), 'aucune ligne import');
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|appendChild|\.append\(/.test(src), 'ni réseau, ni élément laissé dans la page');
  assert.equal(typeof POSTCARD.compose, 'function');
  assert.equal(typeof globalThis.document, 'undefined');
});

test('compose — rejette hors navigateur (le lot ui-b se replie sur l\'image brute)', async () => {
  await assert.rejects(POSTCARD.compose({ image: null }));
  await assert.rejects(POSTCARD.compose());
});
