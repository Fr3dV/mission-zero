// Tests purs de la pose d'un véhicule posé (garé, trafic, distant) : contactPlane (client/src/vehicles/index.js) pose la
// caisse sur le plan des quatre roues. Pente de 17 % (et 30 %, rue Drevet) dans tous les caps : roues au sol au mm près ;
// sol vrillé : écart borné au quart du vrillage (l'ancien échantillonnage axe + flancs laissait une roue à 4,5 cm).
// node --test client/src/vehicles/parked-pose.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@shared/')) return next(new URL('../../../shared/' + spec.slice(8), ${JSON.stringify(import.meta.url)}).href, ctx);
    return next(spec, ctx);
  }`));
const { contactPlane } = await import('./index.js');

// gabarit type (Porsche Cayenne : essieux dissymétriques autour de l'origine, comme les vrais modèles)
const INFO = { wheelbase: 2.9, cgToFront: 1.35, cgToRear: 1.55, track: 1.68 };

/** Écart max (m) entre le plan posé et le sol sous les quatre roues. */
function wheelGap(H, px, pz, yaw, info, pl) {
  const sy = Math.sin(yaw), cy = Math.cos(yaw), ht = info.track / 2;
  let m = 0;
  for (const f of [info.cgToFront, -info.cgToRear]) for (const r of [ht, -ht]) {
    const x = px - sy * f + cy * r, z = pz - cy * f - sy * r;
    const yPlane = pl.y + Math.tan(pl.pitch) * f + Math.tan(pl.roll) * r;
    m = Math.max(m, Math.abs(yPlane - H(x, z)));
  }
  return m;
}

test('pente régulière de 17 % et 30 %, tous les caps : quatre roues au sol, assiette = pente', () => {
  for (const g of [0.17, 0.3]) for (let k = 0; k < 16; k++) {
    const dir = k * Math.PI / 8, gx = g * Math.cos(dir), gz = g * Math.sin(dir);
    const H = (x, z) => 40 + gx * x + gz * z;
    for (const yaw of [0, 0.7, 2.1, -2.8]) {
      const px = 13.2, pz = -7.5, py = H(px, pz), sy = Math.sin(yaw), cy = Math.cos(yaw);
      const pl = contactPlane(H, px, pz, py, sy, cy, INFO, {});
      assert.ok(wheelGap(H, px, pz, yaw, INFO, pl) < 1e-3, `g=${g} dir=${dir.toFixed(2)} yaw=${yaw}`);
      assert.ok(Math.abs(pl.y - py) < 1e-6, 'hauteur à l’origine');
      // tangage = pente dans l'axe de la voiture (avant = (-sy, -cy))
      assert.ok(Math.abs(Math.tan(pl.pitch) - (-sy * gx - cy * gz)) < 1e-9);
      assert.ok(Math.abs(Math.tan(pl.roll) - (cy * gx - sy * gz)) < 1e-9);
    }
  }
});

test('sol vrillé (bord de chaussée bombée, carrefour en pente) : écart ≤ quart du vrillage, mieux que l’axe + flancs', () => {
  const k = 0.012; // h = k·x·z : vrillage sur le rectangle des roues = 4·k·hl·ht
  const H = (x, z) => 10 + 0.1 * x + k * x * z;
  const yaw = 0.3, px = 3, pz = 2, sy = Math.sin(yaw), cy = Math.cos(yaw);
  const pl = contactPlane(H, px, pz, H(px, pz), sy, cy, INFO, {});
  const twist = Math.abs(4 * k * (INFO.wheelbase / 2) * (INFO.track / 2));
  const gap = wheelGap(H, px, pz, yaw, INFO, pl);
  assert.ok(gap <= twist / 4 + 1e-3, `écart ${gap.toFixed(4)} pour un vrillage de ${twist.toFixed(4)}`);
  // ancien échantillonnage (centres des essieux supposés à ±wheelbase/2, flancs au centre) : pour comparaison
  const hl = INFO.wheelbase / 2, ht = INFO.track / 2;
  const hF = H(px - sy * hl, pz - cy * hl), hR = H(px + sy * hl, pz + cy * hl), hD = H(px + cy * ht, pz - sy * ht), hG = H(px - cy * ht, pz + sy * ht);
  const old = { y: (hF + hR) / 2, pitch: Math.atan2(hF - hR, 2 * hl), roll: Math.atan2(hD - hG, 2 * ht) };
  assert.ok(gap <= wheelGap(H, px, pz, yaw, INFO, old) + 1e-9);
});

test('échantillon tombé sur un autre niveau (bord de tablier) : écarté', () => {
  const H = (x, z) => (x > 0.5 ? 9 : 0); // quai à 9 m sous les roues droites
  const pl = contactPlane(H, 0, 0, 0, 0, 1, INFO, {}); // cap 0 : droite = +x
  assert.ok(Math.abs(pl.y) < 1e-9 && Math.abs(pl.roll) < 1e-9 && Math.abs(pl.pitch) < 1e-9);
});
