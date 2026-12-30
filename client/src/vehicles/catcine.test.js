// Caméra du sauvetage d'un chat : cadrage, ce qui cache, coupes ; échelle à main qu'on dresse (rescue.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as THREE from 'three';
import { frame, carOnSegment, manOnSegment, createCatCine } from './catcine.js';

// « @shared/ » est un alias de la carte d'imports du navigateur : on le résout vers shared/ pour Node
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@shared/')) return next(new URL('../../../shared/' + spec.slice(8), ${JSON.stringify(import.meta.url)}).href, ctx);
    return next(spec, ctx);
  }`));
const { raiseHand, createCatRescue } = await import('./rescue.js');
const { createAerial } = await import('./aerial.js');

const car = (x, z, yaw = 0, vx = 0, vz = 0) => ({ pos: { x, y: 0, z }, vel: { x: vx, z: vz }, yaw, speed: Math.hypot(vx, vz), spec: { width: 1.8, length: 4.4, height: 1.5 } });

test('voiture sur la ligne de vue : boîte orientée, hauteur, et là où elle sera', () => {
  assert.equal(carOnSegment(car(0, 0), -5, 1, 0, 5, 1, 0, 0), true);
  assert.equal(carOnSegment(car(0, 0), -5, 2.2, 0, 5, 2.2, 0, 0), false, 'on voit par-dessus');
  assert.equal(carOnSegment(car(0, 0, 0), -5, 1, 2, 5, 1, 2, 0), true, 'dans la longueur');
  assert.equal(carOnSegment(car(0, 0, Math.PI / 2), -5, 1, 2, 5, 1, 2, 0), false, 'en travers, elle est plus courte');
  const w = car(0, -12, 0, 0, 12);
  assert.equal(carOnSegment(w, -5, 1, 0, 5, 1, 0, 0), false);
  assert.equal(carOnSegment(w, -5, 1, 0, 5, 1, 0, 0, 1), true, 'dans une seconde');
});

test('quelqu’un debout sur la ligne de vue', () => {
  const p = { x: 0, y: 0, z: 0 };
  assert.equal(manOnSegment(p, -3, 1.4, 0.1, 3, 0.4, 0.1), true);
  assert.equal(manOnSegment(p, -3, 1.4, 0.8, 3, 0.4, 0.8), false);
  assert.equal(manOnSegment(p, -3, 3, 0, 3, 2.4, 0), false, 'au-dessus de la tête');
});

test('cadrage : tous les points tiennent dans la boîte demandée, sinon refus', () => {
  const c = { x: 0, y: 1.6, z: 8 }, fit = [{ x: -1.4, y: 0, z: 0 }, { x: 1.2, y: 1.4, z: 0.5 }, { x: 0, y: 2.6, z: -1 }], box = { x: 0.6, y0: -0.66, y1: 0.1 }, o = {}, asp = 16 / 9;
  assert.equal(frame(c, fit, box, asp, 20, 75, o), true);
  const cam = new THREE.PerspectiveCamera(o.fov, asp, 0.1, 100); cam.position.set(c.x, c.y, c.z); cam.lookAt(o.lx, o.ly, o.lz); cam.updateMatrixWorld(true);
  for (const p of fit) {
    const v = new THREE.Vector3(p.x, p.y, p.z).project(cam);
    assert.ok(Math.abs(v.x) <= box.x + 0.03, `x ${v.x}`); assert.ok(v.y >= box.y0 - 0.05 && v.y <= box.y1 + 0.05, `y ${v.y}`);
  }
  assert.equal(frame(c, fit, box, asp, 10, 15, o), false, 'champ trop serré');
  assert.equal(frame({ x: 0, y: 1, z: 0.4 }, fit, box, asp, 20, 75, o), false, 'trop près');
});

function world() {
  const truck = { ...car(0, -9), speed: 0 }, camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100); camera.position.set(0, 3, 12); camera.updateMatrixWorld(true);
  const ctx = { THREE, camera, heightAt: () => 0, collision: { test: () => false }, vehicles: { list: [truck] }, traffic: { pedestrians: [] }, cityEvents: { leafy: () => false }, player: { vehicle: truck, input: { idleLook: 9, state: { throttle: 0, brake: 0, lookDX: 0, lookDY: 0 } }, camera: { snap() { }, transition() { } } } };
  const cine = createCatCine(ctx); cine.truck = truck;
  cine.plan('enfant', { fit: [{ x: 0, y: 0.2, z: 0 }, { x: 0, y: 1.3, z: 0 }], R: [4, 5], H: [0.5, 1.2] });
  cine.go('enfant'); cine.watch(0, 0, 0.7, 0);
  for (let i = 0; i < 90; i++) cine.update(1 / 60);
  return { ctx, cine, truck };
}

test('une voiture arrive devant l’objectif : coupe franche vers une place dégagée', () => {
  const { ctx, cine } = world(), a = cine._debug.place, n = cine._debug.cuts;
  assert.equal(cine.shot, 'enfant');
  const w = car(a.x * 0.8, a.z * 0.8, 0); ctx.vehicles.list.push(w);
  for (let i = 0; i < 60; i++) cine.update(1 / 60);
  const c = cine._debug.place;
  assert.notEqual(c, a); assert.ok(cine._debug.cuts > n);
  assert.equal(carOnSegment(w, c.x, c.y, c.z, 0, 0.7, 0, 0.12), false);
  assert.ok(Math.hypot(ctx.camera.position.x - c.x, ctx.camera.position.z - c.z) < 0.6);
});

test('un passant qui s’arrête devant fait couper ; quelqu’un du plan, non', () => {
  const { ctx, cine } = world(), a = cine._debug.place, man = { active: true, x: a.x / 2, y: 0, z: a.z / 2 };
  ctx.traffic.pedestrians.push(man);
  for (let i = 0; i < 60; i++) cine.update(1 / 60);
  assert.notEqual(cine._debug.place, a);
  const o = world(), b = o.cine._debug.place, kid = { x: 0, y: 0, z: 0 };
  o.cine.people.push(kid); o.cine.watch(0, 0, 0.7, 0, kid);
  for (let i = 0; i < 60; i++) o.cine.update(1 / 60);
  assert.equal(o.cine._debug.place, b);
});

test('E relâché : le plan tient ; accélérer rend la main', () => {
  const { ctx, cine } = world();
  for (let i = 0; i < 240; i++) cine.update(1 / 60);
  assert.equal(cine.on, true);
  ctx.player.input.state.throttle = 1; cine.update(1 / 60);
  assert.equal(cine.on, false);
});

test('échelle à main dressée : le pied touche le sol, les mains restent à sa portée, le pompier avance sans à-coup', () => {
  const o = {}; let off = null;
  for (let i = 0; i <= 200; i++) {
    raiseHand(i / 200, 0.28, o);
    assert.ok(o.foot >= 0 && o.foot <= 1.95, `pied ${o.foot}`);
    assert.ok(o.off >= 0.2 && o.off <= 2.2, `recul ${o.off}`);
    if (off !== null) assert.ok(off - o.off < 0.12 && o.off <= off + 1e-6, 'avance régulière'); off = o.off;
  }
  assert.ok(o.foot < 1e-6); assert.ok(Math.abs(o.th - Math.PI / 2 - 0.28) < 1e-9);
});

/** Rue le long de z, trottoir en x > 4 ; chat sur sa branche en (7, 5, 0), enfant en (5,5, 0, 3) ; camion en (1, zv), nez vers -z. */
function street(zv) {
  const chassis = new THREE.Group(), g = new THREE.Group(); g.add(chassis); g.position.set(1, 0, zv); g.updateMatrixWorld(true);
  const ctx = { THREE, heightAt: () => 0, collision: { test: (x, z, r) => x > 11 - r }, vehicles: { list: [] }, traffic: { pedestrians: [] }, cityEvents: { leafy: () => false, holdCat: () => 'held' } };
  const ae = createAerial(chassis, new THREE.MeshBasicMaterial(), {});
  ae.bind({ heightAt: ctx.heightAt, blocked: () => false, hit: (x, y, z, r) => ctx.collision.test(x, z, r, y), crew: () => null }); g.userData.aerial = ae;
  const v = { group: g, pos: g.position.clone(), yaw: 0, speed: 0, spec: { width: 2.5, length: 9.5, height: 3 } };
  return { v, ae, ev: { id: 'c', kind: 'chat', x: 5.5, y: 0, z: 3, fx: { x: 7, y: 5, z: 0 } }, R: createCatRescue(ctx) };
}

test('bien garé : la grande échelle, et la nacelle finit presque au sol', () => {
  const { v, ev, ae, R } = street(6);
  assert.equal(R.fits(v, ev), true);
  assert.equal(R.begin(v, ev), 'nacelle');
  for (let i = 0; i <= 600; i++) { R.step(i / 600, 1 / 60); ae.update?.(1 / 60); }
  const b = {}; ae.basket(b);
  assert.ok(b.y < 1.4, `plancher à ${b.y} m`);
});

test('trop loin : on dit de combien avancer, et de là-bas la grande échelle a la place ; le camion n’a pas bougé', () => {
  const { v, ev, R } = street(34);
  assert.equal(R.fits(v, ev), false);
  let a = R.advise(v, ev, true); for (let i = 0; a === null && i < 60; i++) a = R.advise(v, ev);
  if (a) { assert.ok(a.d > 0); assert.equal(v.pos.z, 34); assert.equal(v.group.position.z, 34); v.pos.set(a.x, 0, a.z); v.group.position.copy(v.pos); v.group.updateMatrixWorld(true); assert.equal(R.fits(v, ev), true); }
  assert.ok(a, 'un conseil');
});
