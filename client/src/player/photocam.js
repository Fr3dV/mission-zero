// Caméra libre du mode photo (contrat v7, V6). Branche SÉPARÉE de la caméra du jeu : tant que photo.on, c'est elle qui
// place ctx.camera (orbite autour du joueur ou de sa voiture), et le joueur ne lit plus aucune commande de marche ni de
// conduite. player/index.js n'appelle que pre() (avant le contrôleur) et update(dt) (à la place de la caméra du jeu).
const TAU = Math.PI * 2;
const wrap = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const PHOTO_DIST = [2, 30], PHOTO_FOV = [20, 90], PHOTO_PITCH = [-0.35, 1.35];
const ENTER_MAX_SPEED = 1.4, EXIT_SPEED = 3, SENS = 0.0024;

export function createPhotoCam(ctx, p, input, rig) {
  const { camera, bus } = ctx;
  const V3 = ctx.THREE.Vector3;
  const target = new V3(), want = new V3(), from = new V3();
  let on = false, yaw = 0, pitch = 0.2, dist = 5, fov = 60, lim = 99, blend = 1;
  const toast = (text) => bus.emit('toast', { text, kind: 'info' });
  const wanted = () => !!ctx.store?.heat?.wanted;

  function aim() {
    const v = p.vehicle;
    if (v?.pos) target.set(v.pos.x, (v.pos.y ?? p.pos.y) + (v.spec?.height || 1.45) * 0.55, v.pos.z);
    else target.set(p.pos.x, p.pos.y + 0.94 * (p.character?.scale || 1) + 0.4, p.pos.z); // bassin + 0,4 m
  }

  function enter() {
    if (on) return true;
    if (p.knocked || p.carjacking) { toast('Relevez-vous d\'abord.'); return false; }
    if (p.gliding || (!p.vehicle && !p.grounded)) { toast('Posez-vous pour prendre la photo.'); return false; }
    if (p.vehicle && Math.abs(p.vehicle.speed || 0) > ENTER_MAX_SPEED) { toast('Arrêtez-vous pour prendre la photo.'); return false; }
    if (wanted()) { toast('Semez d\'abord les képis.'); return false; }
    aim();
    const dx = camera.position.x - target.x, dy = camera.position.y - target.y, dz = camera.position.z - target.z, d = Math.hypot(dx, dy, dz);
    yaw = d > 0.5 ? Math.atan2(dx, dz) : rig.yaw;
    pitch = clamp(d > 0.5 ? Math.asin(clamp(dy / d, -1, 1)) : rig.pitch, PHOTO_PITCH[0], PHOTO_PITCH[1]);
    dist = clamp(d > 0.5 ? d : 5, PHOTO_DIST[0], PHOTO_DIST[1]);
    fov = clamp(camera.fov || 60, PHOTO_FOV[0], PHOTO_FOV[1]);
    lim = 99; blend = 0; from.copy(camera.position);
    on = true;
    input.releasePointer?.();
    return true;
  }

  /** Rend la caméra du jeu (fondu) et le champ d'origine (la caméra du jeu le rétablit à l'image suivante). */
  function exit() {
    if (!on) return;
    on = false;
    rig.transition?.();
  }

  function set(o = {}) {
    if (Number.isFinite(o.dist)) { dist = clamp(o.dist, PHOTO_DIST[0], PHOTO_DIST[1]); lim = 99; }
    if (Number.isFinite(o.fov)) fov = clamp(o.fov, PHOTO_FOV[0], PHOTO_FOV[1]);
    if (Number.isFinite(o.yaw)) yaw = wrap(o.yaw);
    if (Number.isFinite(o.pitch)) pitch = clamp(o.pitch, PHOTO_PITCH[0], PHOTO_PITCH[1]);
    if (on) place(0);
  }
  const get = () => ({ on, dist, fov, yaw, pitch });

  /** Avant le contrôleur : le regard est lu, puis toutes les commandes de marche et de conduite sont mises à zéro. */
  function pre() {
    const st = input.state;
    yaw = wrap(yaw - st.lookDX * SENS);
    pitch = clamp(pitch + st.lookDY * SENS, PHOTO_PITCH[0], PHOTO_PITCH[1]);
    const dd = st.zoom * 0.8 + (st.pinch || 0) * 0.04;
    if (dd) dist = clamp(dist + dd * (0.5 + dist * 0.08), PHOTO_DIST[0], PHOTO_DIST[1]);
    st.moveX = st.moveY = st.throttle = st.brake = st.steer = 0;
    st.sprint = st.jump = st.dive = st.lookBack = false;
    st.handbrake = true;              // au volant : gaz 0, frein à main (updateVehicle transmet l'état tel quel)
    st.lookDX = st.lookDY = st.zoom = 0;
    input.endFrame();                 // les fronts de l'image (Saut...) ne sont lus par aucun contrôleur
  }

  function place(dt) {
    aim();
    const cp = Math.cos(pitch), dx = Math.sin(yaw) * cp, dy = Math.sin(pitch), dz = Math.cos(yaw) * cp;
    const free = rig.freeDistance ? rig.freeDistance(target.x, target.y, target.z, dx, dy, dz, dist) : dist;
    lim = free < lim || dt <= 0 ? free : Math.min(free, lim + 25 * dt); // se rapproche d'un coup, s'éloigne en douceur
    const d = Math.min(dist, lim);
    want.set(target.x + dx * d, target.y + dy * d, target.z + dz * d);
    // jamais sous le sol (surface du niveau de la caméra)
    const g = ctx.heightAt ? ctx.heightAt(want.x, want.z, want.y) : -Infinity;
    if (Number.isFinite(g) && want.y < g + 0.4 && g < target.y + 1.5) want.y = g + 0.4;
    if (blend < 1 && dt > 0) {
      blend = Math.min(1, blend + dt / 0.4);
      camera.position.lerpVectors(from, want, blend * blend * (3 - 2 * blend));
    } else { camera.position.copy(want); if (dt > 0) blend = 1; }
    camera.lookAt(target);
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  }

  /** À la place de la caméra du jeu. Sort de lui-même : choc, véhicule qui dépasse 3 m/s, poursuite, panneau ouvert. */
  function update(dt) {
    if (p.knocked || p.gliding || wanted() || ctx.ui?.isOpen?.() || (p.vehicle && Math.abs(p.vehicle.speed || 0) > EXIT_SPEED)) return exit();
    place(dt);
  }

  bus.on('player:knocked', exit);
  bus.on('photo:close', exit);   // mode fermé par l'interface sans appeler exit()
  bus.on('heat:change', (e) => { if (e?.wanted) exit(); });

  const api = { get on() { return on; }, enter, exit, set, get };
  return { api, pre, update };
}
