// Fantôme d'un tracé (contrat v7, chantier V4) — propriété du lot « vehicles ».
// Rejoue la trace du record : points [x, z] espacés de `dt` millisecondes, lus par interpolation de Catmull-Rom.
// Qualités moyenne et haute : modèle translucide de ctx.vehicles.createGhost (un seul vivant) ; qualité basse ou API
// absente : un marqueur mobile (couche 'ghost' de g.markers, aucun appel de dessin ajouté). Aucune étiquette 3D : le
// nom du rival est dans le suivi. Ce fichier n'importe rien : sampleAt se teste sous Node.

const fin = Number.isFinite;
const wrapPi = (a) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;

/**
 * Position et cap sur la trace à l'instant tMs (ms depuis le départ).
 * Cap dans la convention des véhicules : l'avant pointe vers (−sin yaw, −cos yaw).
 * @param {number[][]} pts  [[x, z], …]
 * @param {number} dt       ms entre deux points
 * @returns {{ x: number, z: number, yaw: number, done: boolean }} done = au-delà du dernier point
 */
export function sampleAt(pts, dt, tMs) {
  const n = Array.isArray(pts) ? pts.length : 0;
  if (!n) return { x: 0, z: 0, yaw: 0, done: true };
  if (n === 1) return { x: pts[0][0], z: pts[0][1], yaw: 0, done: true };
  const step = dt > 0 ? dt : 500;
  let u = fin(tMs) ? tMs / step : 0;
  const done = u >= n - 1;
  if (u < 0) u = 0;
  if (u > n - 1) u = n - 1;
  let i = Math.floor(u);
  if (i > n - 2) i = n - 2;
  const t = u - i;
  const p1 = pts[i], p2 = pts[i + 1];
  // aux extrémités : point voisin prolongé (et non dupliqué), pour une vitesse régulière sur le premier et le dernier segment
  const p0 = i > 0 ? pts[i - 1] : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
  const p3 = i + 2 < n ? pts[i + 2] : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
  const t2 = t * t, t3 = t2 * t;
  const cr = (a, b, c, d) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
  const dcr = (a, b, c, d) => 0.5 * ((c - a) + 2 * (2 * a - 5 * b + 4 * c - d) * t + 3 * (3 * b - a - 3 * c + d) * t2);
  const x = cr(p0[0], p1[0], p2[0], p3[0]), z = cr(p0[1], p1[1], p2[1], p3[1]);
  let dx = dcr(p0[0], p1[0], p2[0], p3[0]), dz = dcr(p0[1], p1[1], p2[1], p3[1]);
  if (dx * dx + dz * dz < 1e-4) {
    // à l'arrêt : le cap du premier segment non nul autour de i (en avant, puis en arrière)
    dx = 0; dz = 0;
    for (let k = i; k < n - 1 && dx * dx + dz * dz < 1e-4; k++) { dx = pts[k + 1][0] - pts[k][0]; dz = pts[k + 1][1] - pts[k][1]; }
    for (let k = i; k > 0 && dx * dx + dz * dz < 1e-4; k--) { dx = pts[k][0] - pts[k - 1][0]; dz = pts[k][1] - pts[k - 1][1]; }
  }
  const yaw = dx * dx + dz * dz < 1e-8 ? 0 : Math.atan2(-dx, -dz);
  return { x, z, yaw, done };
}

const FADE_MS = 1000;      // au-delà du dernier point : le fantôme s'efface en 1 s
const OPACITY = 0.35;      // opacité de repos du matériau du fantôme (ctx.vehicles.createGhost)
const YAW_RATE = 9;        // 1/s : lissage du cap

export function createGhostPlayer(g) {
  const { ctx } = g;
  let info = null;         // { pts, dt, car, color, name, sec }
  let ghost = null;        // objet de ctx.vehicles.createGhost, ou null (marqueur mobile)
  let mat = null;          // matériau partagé du fantôme (fondu de fin)
  let startAt = null, y = 0, yaw = 0, lastNow = 0, endAt = 0, hidden = false;
  const mark = [{ x: 0, z: 0, y: 0, color: '#bfe9ff', icon: 4 /* ICON.car */, radius: 2.2, beamH: 0, range: 600, iconSize: 1.8, iconY: 2.6 }];

  function place(x, z, first) {
    let h;
    // surface sous le niveau précédent (+ 1,5 m de marge en montée) : le fantôme reste sur SON pont, jamais sur un toit
    try { h = first ? g.groundY(x, z) : ctx.heightAt(x, z, y + 1.5); } catch { h = y; }
    if (fin(h)) y = h;
    if (ghost) ghost.setTransform(x, y, z, yaw);
    else { mark[0].x = x; mark[0].z = z; mark[0].y = y; g.markers.set('ghost', mark); }
  }
  function release() {
    if (ghost) { try { if (mat) mat.opacity = OPACITY; ghost.dispose(); } catch (e) { console.warn('[gameplay] fantôme', e); } }
    ghost = null; mat = null;
    g.markers.clear('ghost');
  }

  /** Prépare le fantôme sur la ligne de départ. Sans trace exploitable : rien. */
  function arm(data) {
    stop();
    const pts = data?.pts;
    if (!Array.isArray(pts) || pts.length < 2 || !pts.every((q) => Array.isArray(q) && fin(q[0]) && fin(q[1]))) return false;
    info = { pts, dt: data.dt > 0 ? data.dt : 500, car: data.car, color: data.color || null, name: data.name || '', sec: data.sec };
    startAt = null; endAt = 0; hidden = false;
    if (ctx.quality !== 'low' && ctx.vehicles?.createGhost) {
      try {
        ghost = ctx.vehicles.createGhost(info.car, info.color) || null;
        ghost?.group?.traverse?.((o) => { if (o.isMesh && o.material && !mat) mat = o.material; });
      } catch (e) { console.warn('[gameplay] fantôme', e); ghost = null; mat = null; }
    }
    if (info.color) mark[0].color = info.color;
    const s = sampleAt(pts, info.dt, 0);
    yaw = s.yaw;
    place(s.x, s.z, true);
    if (ghost) ghost.setVisible(true);
    return true;
  }
  /** Départ : startAt en horloge performance.now(). */
  function start(at) { if (info) { startAt = fin(at) ? at : performance.now(); endAt = 0; } }
  function stop() { release(); info = null; startAt = null; }

  function update(now = performance.now()) {
    if (!info || hidden) return;
    const dtS = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;
    const t = startAt == null ? 0 : now - startAt;
    const s = sampleAt(info.pts, info.dt, t);
    yaw += wrapPi(s.yaw - yaw) * Math.min(1, dtS * YAW_RATE);
    place(s.x, s.z, false);
    if (s.done && startAt != null) {
      if (!endAt) endAt = now;
      const k = 1 - (now - endAt) / FADE_MS;
      if (k <= 0) { hidden = true; if (ghost) ghost.setVisible(false); g.markers.clear('ghost'); if (mat) mat.opacity = OPACITY; } else if (mat) mat.opacity = OPACITY * k;
    }
  }

  return {
    arm, start, stop, update,
    /** Un fantôme est-il armé ? */
    get on() { return !!info; },
    /** 'model' | 'marker' | null — pour les sondes. */
    get mode() { return !info ? null : ghost ? 'model' : 'marker'; },
    /** Distance curviligne approximative : position courante du fantôme (lecture). */
    get pos() { return info ? { x: ghost ? ghost.group.position.x : mark[0].x, y, z: ghost ? ghost.group.position.z : mark[0].z } : null; },
  };
}
