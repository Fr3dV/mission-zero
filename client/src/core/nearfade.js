// Troncs effacés près de la caméra d'épaule (missions d'agent). Uniform partagé : écrit par player/camera.js, lu par le
// matériau des arbres (world/vegetation.js). 0 = aucun effet, le rendu ordinaire des arbres est inchangé.
export const nearFade = { value: 0 };
/** Obstacle mince (tronc, réverbère, potelet) : la caméra passe derrière sans se rapprocher, il s'efface ou glisse sur l'image. */
export const isThin = (s) => !!s && s.kind === 'circle' && s.r <= 0.55;
