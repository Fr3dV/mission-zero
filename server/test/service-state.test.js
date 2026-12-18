// Camions pilotables : un joueur au volant d'un véhicule de service (police_*, pompier_*) est relayé aux autres avec ce
// modèle et l'état de son gyrophare ; un modèle inconnu redevient la citadine, et le gyrophare n'existe pas sur une
// voiture du catalogue du joueur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, join } from '../testkit.js';
import { encodeState, decodeState } from '../../shared/protocol.js';
import { STARTER_VEHICLE } from '../../shared/catalog.js';

const drive = (vehicleType, beacon, x = 100) => ({ s: encodeState({ x, y: 0, z: 50, yaw: 0, speed: 8, mode: 'vehicle', anim: 'sit', vehicleType, vehicleColor: '#c8102e', beacon }) });

test('véhicule de service : modèle et gyrophare relayés dans les instantanés', async () => {
  const app = await boot();
  try {
    const a = await join(app, { name: 'Alice', room: 'secours' });
    const b = await join(app, { name: 'Bob', room: 'secours' });
    const snapOf = async (pred) => {
      const snap = await a.next('snap', (m) => m.p.some((p) => p[0] === b.welcome.id && pred(decodeState(p, 1))));
      return decodeState(snap.p.find((p) => p[0] === b.welcome.id), 1);
    };
    b.send('st', drive('pompier_echelle', true, 100));
    let s = await snapOf((d) => d.vehicleType === 'pompier_echelle');
    assert.deepEqual([s.mode, s.vehicleType, s.beacon], ['vehicle', 'pompier_echelle', true]);
    b.send('st', drive('police_patrouille', false, 102));
    s = await snapOf((d) => d.vehicleType === 'police_patrouille');
    assert.equal(s.beacon, false);
    // voiture du catalogue : pas de gyrophare, même déclaré
    const raw = drive('taxi', false, 104); raw.s.push(1);
    b.send('st', raw);
    s = await snapOf((d) => d.vehicleType === 'taxi');
    assert.equal(s.beacon, false);
    // modèle inconnu : citadine
    b.send('st', drive('char_assaut', true, 106));
    s = await snapOf((d) => Math.abs(d.x - 106) < 0.5);
    assert.deepEqual([s.vehicleType, s.beacon], [STARTER_VEHICLE, false]);
    await a.close(); await b.close();
  } finally { await app.close(); }
});
