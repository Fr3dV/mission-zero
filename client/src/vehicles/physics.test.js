// Tests purs de la physique des véhicules sur un relief synthétique (plan incliné) : pentes réelles de Paris (jusqu'à
// 30 % rue Drevet), maintien à l'arrêt, marche arrière en descente, et non-régression sur le plat.
// node --test client/src/vehicles/physics.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// « @shared/ » est un alias de la carte d'imports du navigateur : on le résout vers shared/ pour Node
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@shared/')) return next(new URL('../../../shared/' + spec.slice(8), ${JSON.stringify(import.meta.url)}).href, ctx);
    return next(spec, ctx);
  }`));
const { initPhysics, stepVehicle, reverseTop } = await import('./physics.js');
const { ALL_VEHICLE_BY_ID } = await import('../../../shared/catalog.js');

const DT = 1 / 60;
/**
 * Véhicule posé à l'origine, cap −Z (yaw 0), sur un plan de pente `slope` dans le sens de la marche (> 0 : il monte),
 * avec une marche optionnelle `step` = { at (distance devant l'origine), h }. Géométrie approchée (empattement 62 %).
 */
function make(id, slope = 0, step = null) {
  const spec = ALL_VEHICLE_BY_ID[id], L = spec.length * 0.62;
  const v = { spec, pos: { x: 0, y: 0, z: 0 }, yaw: 0, speed: 0, driver: { test: true }, controls: { throttle: 0, brake: 0, steer: 0, handbrake: false } };
  initPhysics(v, { wheelbase: L, cgToFront: L / 2 }, {});
  const heightAt = (x, z) => slope * -z + (step && -z > step.at ? step.h : 0);
  const ctx = { heightAt, collision: { resolveCircle: (x, z) => ({ hit: false, x, z }) }, world: null };
  v.phys.sleeping = false;
  return { v, ctx };
}
/** Avance `sec` secondes ; ctl = commandes ; each(t, v) appelé à chaque image (true = arrêt). */
function run({ v, ctx }, sec, ctl, each) {
  let t = 0;
  for (let i = 0; i < Math.round(sec / DT); i++) { Object.assign(v.controls, ctl); stepVehicle(v, DT, ctx); t += DT; if (each && each(t, v)) break; }
  return t;
}

// Référence mesurée AVANT la réserve de couple en côte (même banc d'essai) : [0-50 km/h (s), vitesse de pointe (km/h)]
const FLAT = {
  citadine: [2.88, 132.9], taxi: [2.57, 154.0], tesla_model3: [1.32, 221.1], tesla_models: [1.10, 318.4], tesla_cybertruck: [1.43, 207.0],
  porsche_911: [0.90, 326.9], porsche_taycan: [1.05, 257.4], porsche_cayenne: [1.62, 239.7], lambo_huracan: [0.87, 319.9],
  lambo_aventador: [0.82, 345.2], lambo_urus: [1.27, 301.5], police_patrouille: [2.50, 175.9], police_break: [1.88, 183.2],
  police_fourgon: [3.35, 145.7], police_camion: [5.72, 108.0], pompier_vsav: [3.72, 138.1], pompier_fpt: [5.72, 108.0],
  pompier_echelle: [6.70, 100.2], pompier_ccf: [5.78, 101.3],
};

test('plat : 0-50 km/h et vitesse de pointe de chaque modèle inchangés (± 5 %)', () => {
  assert.deepEqual(Object.keys(FLAT).sort(), Object.keys(ALL_VEHICLE_BY_ID).sort(), 'tout le catalogue (joueur + service)');
  for (const [id, [t50, top]] of Object.entries(FLAT)) {
    const a = make(id);
    const t = run(a, 60, { throttle: 1 }, (t, v) => v.speed >= 50 / 3.6);
    const b = make(id); run(b, 120, { throttle: 1 });
    assert.ok(Math.abs(t / t50 - 1) <= 0.05, `${id} : 0-50 en ${t.toFixed(2)} s (référence ${t50})`);
    assert.ok(Math.abs((b.v.speed * 3.6) / top - 1) <= 0.05, `${id} : pointe ${(b.v.speed * 3.6).toFixed(1)} km/h (référence ${top})`);
  }
});

test('côte de 30 % (rue Drevet) depuis l\'arrêt : tous les modèles montent sans reculer, à plus de 8 km/h établis', () => {
  for (const id of Object.keys(ALL_VEHICLE_BY_ID)) {
    const a = make(id, 0.3);
    let best = 0, back = 0;
    const t = run(a, 30, { throttle: 1 }, (t, v) => { best = Math.max(best, -v.pos.z); back = Math.max(back, best + v.pos.z); return -v.pos.z > 60; });
    assert.ok(-a.v.pos.z > 60, `${id} : ${(-a.v.pos.z).toFixed(1)} m gravis en 30 s`);
    assert.ok(back < 0.3, `${id} : recul de ${back.toFixed(2)} m`);
    // régime établi : vitesse moyenne sur les 5 s suivantes
    const z0 = a.v.pos.z; run(a, 5, { throttle: 1 });
    const kmh = ((z0 - a.v.pos.z) / 5) * 3.6;
    assert.ok(kmh >= 8, `${id} : ${kmh.toFixed(1)} km/h en régime établi (montée atteinte en ${t.toFixed(1)} s)`);
  }
});

test('une vraie marche (1,5 m) arrête toujours la voiture ; une pente lisse n\'est jamais une marche, même pour 10 m de caisse', () => {
  const wall = make('citadine', 0, { at: 6, h: 1.5 });
  run(wall, 4, { throttle: 1 });
  assert.ok(-wall.v.pos.z < 6, `citadine passée à travers la marche (${(-wall.v.pos.z).toFixed(1)} m)`);
  assert.ok(wall.v.pos.y < 0.5, 'jamais de téléportation verticale');
  const ladder = make('pompier_echelle', 0.3); // 10 m : le pare-chocs est 1,46 m au-dessus du centre
  run(ladder, 10, { throttle: 1 });
  assert.ok(-ladder.v.pos.z > 15, `échelle bloquée par une pente lisse (${(-ladder.v.pos.z).toFixed(1)} m)`);
});

test('maintien à l\'arrêt sans aucune commande (15 % et 30 %, dans les deux sens) : 0,3 m et 1 km/h au plus en 4 s', () => {
  for (const id of ['citadine', 'taxi', 'police_fourgon', 'pompier_fpt', 'tesla_model3']) for (const slope of [0.15, -0.15, 0.3, -0.3]) for (const ctl of [{}, { handbrake: true }]) {
    const a = make(id, slope);
    let vmax = 0;
    run(a, 4, ctl, (t, v) => { vmax = Math.max(vmax, Math.hypot(v.vel.x, v.vel.z)); });
    const d = Math.hypot(a.v.pos.x, a.v.pos.z);
    assert.ok(d <= 0.3 && vmax * 3.6 <= 1, `${id} pente ${slope} ${ctl.handbrake ? 'frein à main' : 'sans touche'} : ${d.toFixed(2)} m, ${(vmax * 3.6).toFixed(1)} km/h`);
  }
});

test('démarrage en côte : l\'accélérateur l\'emporte sur le maintien (citadine, 18 %)', () => {
  const a = make('citadine', 0.18);
  run(a, 1, {});
  run(a, 4, { throttle: 1 });
  assert.ok(-a.v.pos.z > 10 && a.v.speed > 5, `${(-a.v.pos.z).toFixed(1)} m, ${(a.v.speed * 3.6).toFixed(1)} km/h`);
});

test('marche arrière (S) en descente : jamais plus vite que sur le plat (+ 10 %)', () => {
  for (const id of ['citadine', 'taxi', 'pompier_fpt', 'tesla_model3']) {
    const flat = make(id); let vf = 0; run(flat, 6, { brake: 1 }, (t, v) => { vf = Math.max(vf, -v.speed); });
    for (const slope of [0.1, 0.18, 0.3]) {
      // cap vers le haut de la pente : reculer = descendre
      const a = make(id, slope); let vd = 0, top = 0;
      run(a, 6, { brake: 1 }, (t, v) => { vd = Math.max(vd, -v.speed); });
      run(a, 20, { brake: 1 }, (t, v) => { top = Math.max(top, -v.speed); });
      assert.ok(vd <= vf * 1.1, `${id} ${slope} : ${(vd * 3.6).toFixed(1)} km/h en 6 s (plat ${(vf * 3.6).toFixed(1)})`);
      assert.ok(top <= a.v.phys.revTop * 1.1, `${id} ${slope} : pointe en arrière ${(top * 3.6).toFixed(1)} km/h (plat ${(a.v.phys.revTop * 3.6).toFixed(1)})`);
    }
  }
  assert.ok(reverseTop(5.5, 0.002) > 5 && reverseTop(5.5, 0.002) < 12);
});

test('S nez en bas dans une descente (15 %, 25 %, 30 %) : depuis l\'arrêt, jamais vers le bas ; la marche arrière remonte au plus comme sur le plat', () => {
  for (const id of Object.keys(ALL_VEHICLE_BY_ID)) for (const slope of [-0.15, -0.25, -0.3]) {
    const flat = make(id); let vRev = 0; run(flat, 6, { brake: 1 }, (t, v) => { vRev = Math.max(vRev, -v.speed); });
    const a = make(id, slope); let down = 0, vDown = 0, vUp = 0;
    run(a, 6, { brake: 1 }, (t, v) => { down = Math.max(down, -v.pos.z); vDown = Math.max(vDown, v.speed); vUp = Math.max(vUp, -v.speed); });
    assert.ok(down <= 0.3 && vDown * 3.6 <= 1, `${id} pente ${slope} : ${down.toFixed(2)} m vers le bas, ${(vDown * 3.6).toFixed(1)} km/h en avant (rapport ${a.v.gear})`);
    assert.ok(vUp <= vRev * 1.1, `${id} pente ${slope} : recul en montée ${(vUp * 3.6).toFixed(1)} km/h (plat ${(vRev * 3.6).toFixed(1)})`);
  }
});

test('freinage (S) en descendant à 20 km/h (20 % à 30 %) : arrêt, puis jamais de reprise vers le bas', () => {
  for (const id of ['citadine', 'taxi', 'pompier_vsav', 'pompier_fpt', 'police_camion', 'pompier_echelle']) for (const slope of [-0.2, -0.25, -0.3]) {
    const a = make(id, slope);
    a.v.vel.z = -20 / 3.6;                                   // cap −Z : vers le bas de la pente, 20 km/h
    let stopT = -1, after = 0;
    run(a, 8, { brake: 1 }, (t, v) => { if (stopT < 0 && v.speed <= 0.05) stopT = t; else if (stopT >= 0) after = Math.max(after, v.speed); });
    assert.ok(stopT >= 0 && stopT < 2.5, `${id} pente ${slope} : arrêt en ${stopT.toFixed(2)} s`);
    assert.ok(after * 3.6 <= 1, `${id} pente ${slope} : reprise vers le bas à ${(after * 3.6).toFixed(1)} km/h après l'arrêt`);
  }
});

test('taxi : arrêt de prise en charge sur une rue à 15 %, sans frein à main (moins de 1,5 m/s pendant 0,5 s, taxi.js)', () => {
  // STOP_SPEED = 1,5 m/s et PICK_HOLD = 0,5 s (client/src/gameplay/taxi.js, non importable sous Node : three)
  for (const slope of [0.15, -0.15]) {
    const a = make('taxi', slope);
    a.v.vel.z = -30 / 3.6;                                   // arrive à 30 km/h, en montée puis en descente
    run(a, 6, { brake: 1 }, (t, v) => v.speed < 0.3);         // freine jusqu'à l'arrêt, puis lâche tout
    let hold = 0, best = 0;
    run(a, 4, { brake: 0, throttle: 0, handbrake: false }, (t, v) => { hold = Math.abs(v.speed) < 1.5 ? hold + DT : 0; best = Math.max(best, hold); });
    assert.ok(best >= 0.5 && Math.abs(a.v.speed) < 0.3, `pente ${slope} : ${best.toFixed(2)} s à l'arrêt, ${(a.v.speed * 3.6).toFixed(1)} km/h à la fin`);
  }
});

test('talus (3 m) : au-delà des rues les plus raides, aucun véhicule ne gravit plus qu\'avant le relief (60 % et plus)', () => {
  // référence mesurée avec le code d'avant le relief (git HEAD) : seule la citadine gravit le talus à 60 %, aucune à 80 % ou plus
  for (const id of Object.keys(ALL_VEHICLE_BY_ID)) for (const s of [0.6, 0.8, 1, 1.5]) {
    if (id === 'citadine' && s === 0.6) continue;
    const spec = ALL_VEHICLE_BY_ID[id], L = spec.length * 0.62;
    const v = { spec, pos: { x: 0, y: 0, z: 0 }, yaw: 0, speed: 0, driver: { test: true }, controls: { throttle: 1, brake: 0, steer: 0, handbrake: false } };
    initPhysics(v, { wheelbase: L, cgToFront: L / 2 }, {}); v.phys.sleeping = false;
    const ctx = { heightAt: (x, z) => { const d = -z - 10; return d <= 0 ? 0 : Math.min(3, d * s); }, collision: { resolveCircle: (x, z) => ({ hit: false, x, z }) }, world: null };
    for (let i = 0; i < 720; i++) stepVehicle(v, DT, ctx);
    assert.ok(v.pos.y < 1.2, `${id} gravit ${v.pos.y.toFixed(1)} m d'un talus à ${s * 100} %`);
  }
});
