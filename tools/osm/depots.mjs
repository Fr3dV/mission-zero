// Casernes et commissariats : place de stationnement devant chaque dépôt (camions pilotables).
// Pour chaque dépôt de shared/cities/<ville>/places.js (DEPOTS : coordonnées OSM réelles du bâtiment), cherche sur le
// graphe routier de la ville la bordure la plus proche, du côté du bâtiment, où toute la file de véhicules du dépôt
// tient le long du trottoir (curbSlot du trafic : jamais sur la bande roulante centrale, hors virage, ni pont ni
// tunnel). Affiche les `park` { x, z, yaw, side } à recopier dans DEPOTS.
// Usage : node tools/osm/depots.mjs paris|toulouse
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@shared/')) return next(new URL('../../shared/' + spec.slice(8), ${JSON.stringify(import.meta.url)}).href, ctx);
    return next(spec, ctx);
  }`));
const city = process.argv[2] || 'paris';
const { buildGraph } = await import('../../client/src/traffic/graph.js');
const { curbSlot } = await import('../../client/src/traffic/cars.js');
const { findCurbSpot, lineupOf } = await import('../../client/src/gameplay/depotpure.js');
const { DEPOTS } = await import(`../../shared/cities/${city}/places.js`);
const FILE = city === 'toulouse' ? '../../shared/world/toulouse/roads.json' : '../../shared/world/paris.json';
const G = buildGraph(JSON.parse(readFileSync(new URL(FILE, import.meta.url), 'utf8')));
for (const d of DEPOTS) {
  const spot = findCurbSpot(G, d.bx, d.bz, lineupOf(d), curbSlot);
  if (!spot) { console.log(`// ${d.id} : aucune place trouvée`); continue; }
  const road = G.roads[G.eRoad[spot.h >> 1]];
  console.log(`${d.id}: { x: ${spot.x.toFixed(1)}, z: ${spot.z.toFixed(1)}, yaw: ${spot.yaw.toFixed(3)}, side: ${spot.side} } // ${spot.n}/${lineupOf(d).length} véhicules, ${spot.dist.toFixed(0)} m du bâtiment, off ${spot.off.toFixed(2)}, ${road?.name || '?'} (${road?.width} m)${spot.forced ? ' FORCÉ' : ''}`);
}
