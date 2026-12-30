// Terrain d'un combat des missions d'agent : caisses de tournée (abris), aspirateur à bruits au centre, grille de marche,
// places d'apparition. Même décor à chaque fois pour une mission et une étape données.
//
// createArena(g) -> {
//   prepare(missionId, stepIndex, step)   idempotent ; construit par petites tranches dans update(dt)
//   ready, step, x, z, y, radius, covers : [{ x, z, y, rot, hw, hd }], spots : [{ x, z, y }], cp : { x, y, z, yaw }
//   grid   grille de marche (foespure.createGrid) : jamais d'eau, de mur, d'arbre ni de bâtiment dans une case libre
//   horn   { x, y, z } pavillon ; k 0..1 = part des bruits rendus (écrite par foes.js, lue par le son)
//   update(dt), burst(), clear() }
// clear() retire toutes les formes de collision (tag 'cover'), les maillages, et rétablit la densité du trafic d'avant le combat.
import { SCENES } from '@shared/foes.js';
import { createGrid, hashStr, rng } from './foespure.js';
import { buildCrates, buildHorn, crateFade, CRATE_H } from './foesmodels.js';

const MARGIN = 8;      // on marche jusqu'à radius + 8 m du centre
const FOOT = 0.42;     // rayon d'un adversaire pour la grille
const SLOPE = 0.12;    // pente maximale sous une caisse

export function createArena(g) {
  const { ctx } = g;
  const lo = ctx.quality === 'low';
  const shapes = [];
  let key = '', phase = '', cell = 0, rnd = null, crates = null, horn = null, wob = 0, t = 0, dens = null, target = 0, near = 1.9;

  ctx.bus?.on?.('arms:finale', () => { near = 4.6; }); // la victoire : aucune caisse devant l'image
  const isWater = (x, z) => { try { return !!ctx.world?.isWater?.(x, z); } catch { return false; } };
  const inBuilding = (x, z, pad) => { try { return !!ctx.world?.inBuilding?.(x, z, pad); } catch { return false; } };
  const ground = (x, z, y) => { const h = ctx.heightAt(x, z, y); return Number.isFinite(h) ? h : 0; };

  const A = {
    ready: false, step: null, x: 0, y: 0, z: 0, radius: 0, covers: [], spots: [], cp: null, grid: null, horn: null, k: 0, missing: 0,
    prepare(missionId, stepIndex, step) {
      const id = missionId + ':' + stepIndex;
      if (id === key || !step) return;
      A.clear();
      key = id; rnd = rng(hashStr(id)); phase = 'grid'; cell = 0;
      const sc = SCENES[missionId]?.[stepIndex] || { covers: 6 };
      A.step = step; A.scene = sc; A.x = step.x; A.z = step.z; A.radius = step.radius || 30;
      A.y = ground(step.x, step.z, Number.isFinite(step.y) ? step.y + 0.6 : undefined);
      A.grid = createGrid(A.x, A.z, A.radius + MARGIN, 1);
      const T = ctx.traffic;
      if (T) { dens = Number.isFinite(T.density) ? T.density : 1; T.setDensity?.(Math.min(dens, 0.4)); T.calm?.(A.x, A.z, A.radius + 15); }
    },
    update(dt) {
      if (!key) return;
      t += dt;
      if (phase) {
        // joueur déjà sur place (téléportation, reprise) : on finit plus vite
        const p = ctx.player?.pos, near = p && Math.hypot(p.x - A.x, p.z - A.z) < A.radius + 30, end = performance.now() + (near ? 4 : 0.8);
        do { slice(); } while (phase && performance.now() < end);
      }
      crateFade.value += (near - crateFade.value) * Math.min(1, dt * 6);
      A.k += (target - A.k) * Math.min(1, dt * 2.5); if (Math.abs(target - A.k) < 0.002) A.k = target;
      if (horn) {
        const c0 = ctx.camera.position; horn.fade.value = Math.max(0.12, Math.min(1, (Math.hypot(c0.x - A.horn.x, c0.y - A.horn.y - 1.3, c0.z - A.horn.z) - 1.9) / 1.3));
        // il aspire (grave, régulier) tant qu'il reste des bruits à rendre, puis se tait
        if (wob > 0) wob = Math.max(0, wob - dt * 0.7);
        const on = 1 - A.k, s = 1 + 0.028 * on * Math.sin(t * 7) + 0.16 * wob * Math.sin(t * 34) * wob;
        horn.bell.scale.set(s, s, 1 + (1 - s) * 1.4); horn.core.scale.setScalar(0.85 + 0.25 * Math.sin(t * 7) * on + 0.3 * A.k);
        const c = 0.55 + 0.45 * Math.sin(t * 7) * on + A.k; horn.glow.color.setRGB(0.75 * c, 1.7 * c, 0.12 * c);
      }
    },
    /** Part des bruits rendus (cible lissée). */
    setK(k) { target = Math.max(0, Math.min(1, k)); },
    /** Secousse du pavillon : il recrache ce qu'il avait avalé. */
    burst(k = 1) { wob = Math.max(wob, k); },
    clear() {
      for (const s of shapes) ctx.collision.remove(s);
      shapes.length = 0;
      if (crates) { crates.removeFromParent(); crates.geometry.dispose(); crates = null; }
      if (horn) { horn.dispose(); horn = null; }
      if (dens !== null) { ctx.traffic?.setDensity?.(dens); ctx.traffic?.calm?.(null); dens = null; }
      near = crateFade.value = 1.9;
      key = phase = ''; A.ready = false; A.covers.length = 0; A.spots.length = 0; A.cp = null; A.grid = null; A.horn = null; A.step = null; A.k = target = 0; wob = 0; A.missing = 0;
    },
    get _debug() { return { shapes, phase, crates, horn }; },
  };

  /** Une petite tranche de travail : un morceau de grille, une caisse, ou le maillage. */
  function slice() {
    const G = A.grid;
    if (phase === 'grid') {
      const N = G.n * G.n, stop = Math.min(N, cell + 60), R = A.radius + MARGIN;
      for (; cell < stop; cell++) {
        const x = G.wx(cell), z = G.wz(cell);
        if (Math.hypot(x - A.x, z - A.z) > R) continue; // (déjà bloquée)
        if (isWater(x, z) || isWater(x + 0.7, z) || isWater(x - 0.7, z) || isWater(x, z + 0.7) || isWater(x, z - 0.7) || inBuilding(x, z, 0.5)) continue;
        const y = ground(x, z, A.y + 0.6);
        if (Math.abs(y - A.y) > 3.5 || ctx.collision.test(x, z, FOOT, y + 0.9)) continue;
        G.block[cell] = 0;
      }
      if (cell >= N) { phase = 'covers'; cell = 0; islands(G); placeStart(); }
    } else if (phase === 'covers') {
      if (A.covers.length + A.missing >= A.scene.covers) { phase = 'mesh'; return; }
      if (!placeCover()) A.missing++;
    } else if (phase === 'mesh') {
      if (A.covers.length) { crates = buildCrates(A.covers, { x: A.x, y: A.y, z: A.z }, rnd, lo); ctx.scene.add(crates); }
      phase = 'spots';
    } else if (phase === 'spots') { placeSpots(); phase = ''; A.ready = true; }
  }

  /** Ne garde que la zone reliée au centre : personne n'apparaît dans une cour fermée ou de l'autre côté d'un parapet. */
  function islands(G) {
    const s = G.near(A.x, A.z, 12); if (s < 0) return;
    const keep = new Uint8Array(G.block.length), q = [s]; keep[s] = 1;
    while (q.length) {
      const c = q.pop(), x = c % G.n, z = (c / G.n) | 0;
      for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = x + i, b = z + j; if (a < 0 || b < 0 || a >= G.n || b >= G.n) continue; const k = b * G.n + a; if (!G.block[k] && !keep[k]) { keep[k] = 1; q.push(k); } }
    }
    for (let i = 0; i < keep.length; i++) if (!keep[i]) G.block[i] = 1;
  }

  /** Point de passage (vérifié : sinon la case libre la plus proche) et pavillon. */
  function placeStart() {
    const G = A.grid, c = A.step.cp || A.scene.cp || [A.x, A.z];
    let x = c[0], z = c[1];
    const d = Math.hypot(x - A.x, z - A.z);
    if (d > A.radius - 2) { const k = (A.radius - 4) / d; x = A.x + (x - A.x) * k; z = A.z + (z - A.z) * k; } // toujours dans la zone
    if (!G.free(x, z)) { const i = G.near(x, z, 14); if (i >= 0) { x = G.wx(i); z = G.wz(i); } }
    A.cp = { x, z, y: ground(x, z, A.y + 0.6), yaw: Math.atan2(-(A.x - x), -(A.z - z)) };
    for (let i = 0; i < 40; i++) {
      const a = i * 2.4, r = i * 0.32, hx = A.x + Math.cos(a) * r, hz = A.z + Math.sin(a) * r;
      if (!fits(hx, hz, 0.75, 0.75, 0, 7)) continue;
      const y = ground(hx, hz, A.y + 0.6);
      horn = buildHorn(rnd, lo); horn.group.position.set(hx, y, hz); horn.group.rotation.y = A.cp.yaw + Math.PI + 0.35; ctx.scene.add(horn.group); // le pavillon regarde le joueur qui arrive
      A.horn = { x: hx, y, z: hz };
      block(hx, hz, 0.66, 0.66, horn.group.rotation.y, y - 0.5, y + 1.35);
      break;
    }
  }

  /** Une caisse tient-elle ici ? Sol presque plat, rien dessous ni autour, passage libre, loin du point de passage et des autres. */
  function fits(x, z, hw, hd, rot, cpGap = 4) {
    const r = Math.hypot(hw, hd), y = ground(x, z, A.y + 0.6);
    if (Math.hypot(x - A.x, z - A.z) > A.radius - 1.5 || Math.hypot(x - A.cp.x, z - A.cp.z) < cpGap) return false;
    const p = ctx.player?.pos; if (p && Math.hypot(x - p.x, z - p.z) < 2.6) return false;
    if (A.horn && Math.hypot(x - A.horn.x, z - A.horn.z) < 4.2) return false;
    for (const c of A.covers) if (Math.hypot(c.x - x, c.z - z) < 4.6) return false;
    if (isWater(x, z) || inBuilding(x, z, r + 0.8) || ctx.collision.test(x, z, r + 0.35, y + 0.6)) return false;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
      if (Math.abs(ground(x + dx * r, z + dz * r, y + 0.6) - y) > SLOPE * r + 0.02) return false;
      if (!A.grid.free(x + dx * (r + 0.7), z + dz * (r + 0.7))) return false; // on doit pouvoir en faire le tour
      if (isWater(x + dx * (r + 0.6), z + dz * (r + 0.6))) return false;
    }
    return true;
  }
  function block(x, z, hw, hd, rot, bottom, top) {
    shapes.push(ctx.collision.addBox({ x, z, hw, hd, rot, bottom, top, tag: 'cover' }));
    const G = A.grid, c = Math.cos(rot), s = Math.sin(rot), m = Math.ceil(Math.hypot(hw, hd) + 1);
    for (let j = -m; j <= m; j++) for (let i = -m; i <= m; i++) {
      const q = G.idx(x + i, z + j); if (q < 0) continue;
      const dx = G.wx(q) - x, dz = G.wz(q) - z, lx = Math.abs(dx * c - dz * s), lz = Math.abs(dx * s + dz * c);
      if (lx < hw + FOOT - 0.04 && lz < hd + FOOT - 0.04) G.block[q] = 1;
    }
  }

  /**
   * Caisse suivante. La première est un abri tout près du point de passage, entre lui et le centre ; les autres se
   * répartissent en deux couronnes (angle d'or), grande face vers le centre. Quelques essais, puis on renonce à celle-là.
   */
  function placeCover() {
    const i = A.covers.length + A.missing, n = A.scene.covers;
    for (let k = 0; k < 60; k++) {
      const big = rnd() < 0.5, hw = big ? 0.92 + rnd() * 0.18 : 0.62 + rnd() * 0.12, hd = 0.55 + rnd() * 0.08;
      let x, z, ux, uz;
      if (i === 0) {
        const dx = A.x - A.cp.x, dz = A.z - A.cp.z, l = Math.hypot(dx, dz) || 1, q = (rnd() - 0.5) * (0.5 + k * 0.03), r = 5.4 + rnd() * 2 + k * 0.06, c = Math.cos(q), s = Math.sin(q);
        ux = (dx * c - dz * s) / l; uz = (dx * s + dz * c) / l; x = A.cp.x + ux * r; z = A.cp.z + uz * r;
      } else {
        const a = (i * 2.399 + (rnd() - 0.5) * (0.5 + k * 0.05)), out = i % 3 === 0, r = A.radius * ((out ? 0.68 : 0.36) + (rnd() - 0.5) * (0.12 + k * 0.004));
        ux = Math.cos(a); uz = Math.sin(a); x = A.x + ux * r; z = A.z + uz * r;
      }
      const rot = Math.atan2(ux, uz) + (rnd() - 0.5) * 0.7;
      if (!fits(x, z, hw, hd, rot, i === 0 ? 4 : 5)) continue;
      const y = ground(x, z, A.y + 0.6);
      A.covers.push({ x, z, y, rot, hw, hd });
      block(x, z, hw, hd, rot, y - 0.5, y + CRATE_H);
      return true;
    }
    return false;
  }

  /** Places d'apparition : libres, reliées, loin du point de passage, réparties autour du centre. */
  function placeSpots() {
    const G = A.grid;
    for (let pass = 0; pass < 2 && A.spots.length < 10; pass++) for (let i = 0; i < 60 && A.spots.length < 18; i++) {
      const a = i * 2.399 + pass, r = A.radius * (pass ? 0.3 + 0.6 * rnd() : 0.72 + 0.25 * rnd()), x = A.x + Math.cos(a) * r, z = A.z + Math.sin(a) * r;
      if (!G.free(x, z) || Math.hypot(x - A.cp.x, z - A.cp.z) < 15) continue;
      let ok = true; for (const s of A.spots) if (Math.hypot(s.x - x, s.z - z) < 3) { ok = false; break; }
      if (ok) A.spots.push({ x, z, y: ground(x, z, A.y + 0.6) });
    }
    if (!A.spots.length) A.spots.push({ x: A.x, z: A.z, y: A.y });
  }
  return A;
}
