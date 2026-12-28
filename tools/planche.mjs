// Planche de captures du banc d'essai des personnages : un seul navigateur, plusieurs vues à la suite.
// Usage : node tools/planche.mjs <port> <dossier de sortie> nom1="requête" nom2="requête" … [--w 1280] [--h 720] [--max 90]
//   ex. : node tools/planche.mjs 8781 tools/out/personnages/tete visages="view=visages&t=1" dos="view=dos&t=1"
// La requête complète debug/player.html ; si elle commence par « / », c'est une adresse du jeu (attente : &attente=ms).
// Avec t= (animation figée) les captures sont reproductibles au pixel près. Code 1 s'il y a des erreurs JS.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const args = process.argv.slice(2), opt = {}, rest = [];
for (let i = 0; i < args.length; i++) if (args[i].startsWith('--')) opt[args[i].slice(2)] = +args[++i]; else rest.push(args[i]);
const [port, dir, ...views] = rest;
if (!views.length) { console.error('usage : planche.mjs <port> <dossier> nom="requête" …'); process.exit(2); }
mkdirSync(dir, { recursive: true });
setTimeout(() => { console.error('durée limite atteinte'); process.exit(3); }, (opt.max || 90) * 1000).unref();
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--mute-audio'] });
let bad = 0;
try {
  const page = await browser.newPage({ viewport: { width: opt.w || 1280, height: opt.h || 720 } });
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.location().url)) { bad++; console.log('  console:', m.text().slice(0, 400)); } });
  page.on('pageerror', (e) => { bad++; console.log('  pageerror:', (e.stack || e.message).slice(0, 600)); });
  for (const v of views) {
    const k = v.indexOf('='), name = v.slice(0, k), q = v.slice(k + 1);
    const wait = +(/attente=(\d+)/.exec(q)?.[1] || 0);
    await page.goto(`http://localhost:${port}` + (q.startsWith('/') ? q : '/debug/player.html?' + q), { waitUntil: 'load' });
    if (wait) await page.waitForTimeout(wait); else await page.waitForFunction(() => window.__stats || window.__pret, null, { timeout: 20000 });
    if (!q.startsWith('/')) await page.evaluate(() => { const e = document.getElementById('info'); if (e) e.style.display = 'none'; });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${dir}/${name}.png` });
    console.log(name, JSON.stringify(await page.evaluate(() => window.__stats || null)));
  }
} finally { await browser.close(); }
process.exit(bad ? 1 : 0);
