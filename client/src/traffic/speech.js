// Trafic — bulles de texte des passants (contrat v7, chantier V5 « La rue vous répond »).
// n sprites recyclés (6, ou 3 en qualité basse), chacun avec son canvas de 384 x 96 redessiné à l'usage : fond clair
// arrondi, queue de bulle, texte gras de 30 px (sur deux lignes s'il est long), contour selon l'humeur.
// Durée 2,2 s avec fondu de 0,2 s ; la bulle suit le piéton, 0,55 m au-dessus de sa tête ; taille apparente constante
// (hauteur monde = clamp(distance x k, 0,5, 6) m, + 20 % sous 768 px de large ; tout près de la caméra, la largeur est bornée à
// 26 % de l'écran : voir bubbleHeight) ; ordre de rendu 26, sans écriture ni
// test de profondeur (le mur voisin ne coupe pas la bulle), sans ombre. La texture n'est retéléversée que si le texte
// ou l'humeur change.
//
// createSpeech(ctx, n) -> { say(objet3D | {x, y, z}, texte, humeur, opts?) -> bool, update(dt, cam), clear(), count, dispose() }
// Une bulle est aussi DITE à voix haute (`voice:say` sur le bus, voir audio/street.js), sauf opts.mute. opts, facultatif :
// { mute, life (s, sinon 2,2), k (taille, sinon 1), alpha (opacité, sinon 1), look, gender, age (pour choisir la voix) }.
const W = 384, H = 96, LIFE = 2.2, FADE = 0.2, HEAD = 1.75 + 0.55;
const MOODS = { angry: '#e5484d', happy: '#2f9e5b', surprised: '#f2b705', worried: '#3b82f6' };
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

function rounded(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  // queue de bulle, au milieu du bord bas
  g.lineTo(x + w / 2 + 14, y + h); g.lineTo(x + w / 2, y + h + 17); g.lineTo(x + w / 2 - 10, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

function draw(g, text, mood) {
  g.clearRect(0, 0, W, H);
  let px = 30;
  g.font = `bold ${px}px ${FONT}`;
  let lines = [text];
  if (g.measureText(text).width > W - 40) {
    // coupe au blanc le plus proche du milieu
    let cut = -1, best = 1e9;
    for (let i = 1; i < text.length - 1; i++) if (text[i] === ' ') { const d = Math.abs(i - text.length / 2); if (d < best) { best = d; cut = i; } }
    if (cut > 0) lines = [text.slice(0, cut), text.slice(cut + 1)];
  }
  let tw = 0;
  for (const l of lines) tw = Math.max(tw, g.measureText(l).width);
  if (tw > W - 40) { px = Math.max(16, Math.floor(px * (W - 40) / tw)); g.font = `bold ${px}px ${FONT}`; tw = 0; for (const l of lines) tw = Math.max(tw, g.measureText(l).width); }
  const lh = px + 3, bh = lines.length * lh + 12, bw = Math.min(W - 8, Math.max(70, tw + 34));
  const bx = (W - bw) / 2, by = H - 21 - bh;
  rounded(g, bx, by, bw, bh, 15);
  g.fillStyle = '#fffdf6'; g.fill();
  g.lineWidth = 5; g.lineJoin = 'round'; g.strokeStyle = MOODS[mood] || '#30343c'; g.stroke();
  g.fillStyle = '#16181d'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 0; i < lines.length; i++) g.fillText(lines[i], W / 2, by + 6 + lh * (i + 0.5) + 1);
}

/**
 * Hauteur (m) d'une bulle. dist : distance à la caméra ; depth : profondeur dans l'axe de vue ; k : part de la distance
 * voulue ; half : tangente du demi-champ vertical ; aspect : largeur / hauteur de l'image. Le plancher de 0,5 m garde la
 * bulle lisible de 3 à 8 m ; plus près, il cède pour que la bulle ne dépasse jamais 26 % de la largeur de l'image (sur un
 * écran étroit : jamais plus que la taille apparente normale, k).
 */
export function bubbleHeight(dist, depth, k, half, aspect, floor = 0.5) {
  const cap = Math.max(0, depth) * Math.max(k, (0.26 * 2 * half * aspect * H) / W);
  return Math.min(6, Math.max(floor, dist * k), cap);
}

export function createSpeech(ctx, n = 6) {
  const THREE = ctx.THREE;
  // racine : une ligne vide et invisible (les passes d'occlusion ambiante ignorent lignes et points : pas de rectangle d'ombre)
  const root = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ visible: false }));
  root.name = 'trafic:bulles'; root.frustumCulled = false;
  ctx.scene.add(root);
  const slots = [];
  for (let i = 0; i < n; i++) {
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false });
    const sprite = new THREE.Sprite(mat);
    sprite.name = 'bulle:passant'; sprite.renderOrder = 26; sprite.center.set(0.5, 0); sprite.visible = false; sprite.frustumCulled = false;
    sprite.castShadow = false; sprite.receiveShadow = false;
    root.add(sprite);
    slots.push({ sprite, mat, tex, g: canvas.getContext('2d'), t: -1, obj: null, key: null, x: 0, y: 0, z: 0, text: '', mood: '', life: LIFE, k: 1, alpha: 1 });
  }
  let count = 0;
  const _w = new THREE.Vector3();
  /** Taille apparente constante, vue de la caméra qui dessine vraiment (un plan de mission la déplace après update). */
  function size(s, cam) {
    const { sprite } = s, e = cam.matrixWorld.elements;
    _w.setFromMatrixPosition(cam.matrixWorld);
    const half = Math.tan(((cam.fov || 60) * Math.PI) / 360), p = sprite.position, dx = p.x - _w.x, dy = p.y - _w.y, dz = p.z - _w.z;
    const k = Math.max(0.05, 0.055 * 2 * half) * ((typeof innerWidth === 'number' && innerWidth < 768) ? 1.2 : 1);
    const h = bubbleHeight(Math.hypot(dx, dy, dz), -(dx * e[8] + dy * e[9] + dz * e[10]), k, half, cam.aspect || 16 / 9, Math.min(0.5, 0.5 * half / 0.5774)) * s.k; // plan serré (champ étroit) : plancher réduit d'autant
    sprite.scale.set(h * (W / H), h, 1); sprite.updateMatrix(); sprite.matrixWorld.copy(sprite.matrix);
  }
  for (const s of slots) s.sprite.onBeforeRender = (r, sc, cam) => { if (cam?.isPerspectiveCamera) size(s, cam); };
  const free = (s) => { if (s.t >= 0) count--; s.t = -1; s.obj = s.key = null; s.sprite.visible = false; };

  return {
    /** Affiche `text` au-dessus de la cible (groupe d'un piéton, ou point {x, y, z} au sol) pendant 2,2 s. */
    say(target, text, mood, opts) {
      if (!target || !text) return false;
      const isObj = !!target.isObject3D;
      let s = null;
      for (const q of slots) if (q.t >= 0 && (isObj ? q.obj : q.key) === target) { s = q; break; } // même piéton, ou même point gardé par l'appelant : sa bulle est remplacée
      if (!s) for (const q of slots) if (q.t < 0) { s = q; break; }
      if (!s) { s = slots[0]; for (const q of slots) if (q.t > s.t) s = q; }                  // toutes prises : la plus ancienne
      if (!s) return false;
      if (s.t < 0) count++;
      s.t = 0; s.obj = isObj ? target : null; s.key = isObj ? null : target;
      const p = isObj ? target.position : target;
      s.x = +p.x || 0; s.y = +p.y || 0; s.z = +p.z || 0;
      if (s.text !== text || s.mood !== mood) { draw(s.g, String(text), mood); s.tex.needsUpdate = true; s.text = text; s.mood = mood; }
      s.life = opts?.life || LIFE; s.k = opts?.k || 1; s.alpha = opts?.alpha || 1;
      s.mat.opacity = 0; s.sprite.visible = true;
      if (!opts?.mute && ctx.bus) ctx.bus.emit('voice:say', { who: isObj ? target : { x: s.x, y: s.y, z: s.z }, text: String(text), mood, look: opts?.look, gender: opts?.gender, age: opts?.age, auto: true });
      return true;
    },
    update(dt) {
      if (!count) return;
      for (const s of slots) {
        if (s.t < 0) continue;
        s.t += dt;
        const o = s.obj;
        if (s.t >= s.life || (o && !o.visible)) { free(s); continue; }      // fini, ou piéton recyclé
        if (o) {
          const p = o.position, jx = p.x - s.x, jz = p.z - s.z;
          if (jx * jx + jz * jz > 400) { free(s); continue; }              // recyclé puis réapparu ailleurs dans la même image
          s.x = p.x; s.y = p.y; s.z = p.z;
        }
        s.sprite.position.set(s.x, s.y + HEAD, s.z);
        s.mat.opacity = Math.max(0, Math.min(1, s.t / FADE, (s.life - s.t) / FADE)) * s.alpha;
      }
    },
    clear() { for (const s of slots) free(s); },
    get count() { return count; },
    get size() { return slots.length; },
    dispose() { for (const s of slots) { free(s); s.tex.dispose(); s.mat.dispose(); } root.removeFromParent(); },
  };
}
