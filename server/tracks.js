// Moteur des tracés (contrat v7, chantier V4) — SOUCHE INERTE posée par l'intégrateur ; propriété du lot « traces ».
// server/game.js n'appelle ce moteur qu'à travers sa garde unique (guard) : handlers et crochets peuvent être asynchrones.
const TYPES = ['track_new', 'track_cp', 'track_save', 'track_drop', 'track_get', 'track_run', 'track_list', 'track_del'];

export function createTracks(deps) {
  const off = (conn, m) => deps.sendError(conn, m.t, { code: 'off', text: 'Indisponible sur ce serveur.' });
  return {
    handlers: Object.fromEntries(TYPES.map((t) => [t, off])),
    onState() {},
    onWelcome() {},
    onDetach() {},
    active: () => null,
    tick() {},
    flush: async () => {},
    stats: () => ({ cached: 0, drafts: 0, runs: 0 }),
  };
}
