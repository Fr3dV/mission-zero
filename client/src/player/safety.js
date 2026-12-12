// Filets de sécurité du joueur à pied (contrat v7, V2) :
//  (1) coincé dans un immeuble (posé, dans une emprise, plus de 2 m sous le toit pendant 1,5 s) -> chaussée la plus proche ;
//  (2) cour fermée : après un atterrissage au niveau de la rue venant de plus de 3 m, un remplissage unique dit si la
//      poche de sol libre touche une chaussée ; sinon toast puis retour sur la chaussée la plus proche après 2 s.
// Tout est lu de façon défensive : sans ctx.world.inBuilding / roofAt / roadAt, rien ne se déclenche.

export const POCKET_CELL = 2.5, POCKET_MAX = 2500;
const STUCK_SEC = 1.5, STUCK_UNDER = 2, STUCK_EVERY = 0.25;
const POCKET_DROP = 3, POCKET_WAIT = 2, BUDGET_MS = 1.5;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/**
 * Remplissage par diffusion depuis (x, z) (PUR, reprenable). isFree(x, z) -> bool, isRoad(x, z) -> bool.
 * job.result : null (en cours) | 'road' (une chaussée est atteinte) | 'open' (plafond de cases : place, parc) |
 * 'closed' (épuisé sans chaussée : poche fermée).
 */
export function pocketJob(x, z, isFree, isRoad, cell = POCKET_CELL, max = POCKET_MAX) {
  return { x, z, isFree, isRoad, cell, max, queue: [0, 0], head: 0, seen: new Set(['0,0']), n: 0, result: null };
}
/** Avance le remplissage de `cells` cases au plus ; rend job.result. */
export function pocketStep(job, cells = Infinity) {
  const q = job.queue;
  while (job.result === null && cells-- > 0) {
    if (job.head >= q.length) { job.result = 'closed'; break; }
    const i = q[job.head++], j = q[job.head++];
    const x = job.x + i * job.cell, z = job.z + j * job.cell;
    if (job.isRoad(x, z)) { job.result = 'road'; break; }
    if (++job.n >= job.max) { job.result = 'open'; break; }
    for (const [di, dj] of DIRS) {
      const a = i + di, b = j + dj, k = a + ',' + b;
      if (job.seen.has(k)) continue;
      job.seen.add(k);
      if (job.isFree(job.x + a * job.cell, job.z + b * job.cell)) q.push(a, b);
    }
  }
  return job.result;
}

export function createSafety(ctx, p) {
  const { bus } = ctx;
  let stuckT = 0, stuckIn = 0, job = null, back = null;

  function toRoad() {
    let rp = null;
    try { rp = ctx.world?.nearestRoadPoint?.(p.pos.x, p.pos.z); } catch { rp = null; }
    if (!rp || !Number.isFinite(rp.x) || !Number.isFinite(rp.z)) return false;
    p.teleport(rp.x, rp.z, Number.isFinite(rp.yaw) ? rp.yaw : p.yaw, rp.y);
    return true;
  }

  /** Atterrissage (chute ou fin de plané 'land') d'une hauteur `drop` : lance le remplissage s'il est au niveau de la rue. */
  function landed(drop) {
    const w = ctx.world;
    if (!(drop > POCKET_DROP) || !w?.inBuilding || !w?.roadAt || !w?.nearestRoadPoint) return;
    const street = ctx.heightAt(p.pos.x, p.pos.z);
    if (!Number.isFinite(street) || Math.abs(p.pos.y - street) > 1) return; // toit, plateforme, tablier : pas concerné
    job = pocketJob(p.pos.x, p.pos.z, (x, z) => !w.inBuilding(x, z, 0.35), (x, z) => w.roadAt(x, z) != null);
    back = null;
  }

  /** À chaque image à pied (hors plané). */
  function update(dt) {
    const w = ctx.world;
    // (1) coincé dans un immeuble
    if (p.grounded && w?.inBuilding && w?.roofAt) {
      stuckIn -= dt;
      if (stuckIn <= 0) {
        stuckIn = STUCK_EVERY;
        let inside = false;
        try {
          if (w.inBuilding(p.pos.x, p.pos.z, -0.5)) { const r = w.roofAt(p.pos.x, p.pos.z); inside = Number.isFinite(r) && r - p.pos.y > STUCK_UNDER; }
        } catch { inside = false; }
        stuckT = inside ? stuckT + STUCK_EVERY : 0;
        if (stuckT >= STUCK_SEC) { stuckT = 0; job = null; back = null; toRoad(); }
      }
    } else stuckT = 0;
    // (2) cour fermée : remplissage étalé (1,5 ms par image au plus)
    if (job) {
      const t0 = performance.now();
      let r = null;
      try { do { r = pocketStep(job, 64); } while (r === null && performance.now() - t0 < BUDGET_MS); } catch { r = 'open'; }
      if (r !== null) {
        if (r === 'closed') { back = { t: POCKET_WAIT, x: job.x, z: job.z }; bus.emit('toast', { text: 'Cour fermée : retour dans la rue.', kind: 'info' }); }
        job = null;
      }
    }
    if (back) {
      back.t -= dt;
      if (back.t <= 0) {
        const b = back; back = null;
        if (Math.hypot(p.pos.x - b.x, p.pos.z - b.z) < 60) toRoad(); // toujours dans la poche (elle est fermée) : retour
      }
    }
  }
  /** Montée en voiture, téléportation : rien en attente. */
  function reset() { job = null; back = null; stuckT = 0; }

  return { update, landed, reset, get pending() { return !!(job || back); } };
}
