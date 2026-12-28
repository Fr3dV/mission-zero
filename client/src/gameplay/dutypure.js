// Missions de secours au volant (lot D) — règles PURES du client, sans navigateur ni Three.js (testées sous Node).
// Le serveur (shared/jobs.js, kind 'secours') reste seul juge de l'acceptation et du gain : ici, seulement ce que le
// client décide (quoi proposer, quelle action sur place, combien de temps elle dure, d'où part la lance).
import * as JOBS from '../../../shared/jobs.js';

export const OFFER_RANGE = 900;  // m : la radio ne propose qu'un événement à moins de 900 m (le serveur refuse au-delà)
export const OFFER_ROAD = 1500;  // m PAR LA ROUTE au plus (sens uniques compris) : une scène à 230 m à vol d'oiseau mais à
                                 // 2 km de route (rue à sens unique prise à rebours) n'est pas proposée
export const ACT_R = 30;         // m : « sur place »
export const ACT_SPEED = 2;      // m/s : « quasi à l'arrêt »
export const HOSP_R = 35;        // m : arrivée à l'hôpital (le serveur accepte jusqu'à jobs.HOSPITAL_R)
export const CARE_SEC = 4;       // s de prise en charge (ambulance)
export const MARK_SEC = 4;       // s de balisage (police)
export const CATCH_R = 8, CATCH_SEC = 3; // fuyard : 3 s cumulées à moins de 8 m
/** Secondes de lance pour éteindre un feu entier, selon le camion (repli : 10 s). */
export const DOUSE_SEC = { pompier_fpt: 10, pompier_echelle: 11, pompier_ccf: 14 };
/**
 * Secondes de sauvetage d'un chat, touche maintenue : la grande échelle (stabilisateurs, lever, tourner, allonger, le chat
 * saute dans la nacelle, on redescend) ; repli : un pompier à l'échelle à coulisse. Étapes : vehicles/rescue.js.
 */
export const CAT_SEC = { pompier_echelle: 11 }, CAT_SEC_HAND = 13;
/** Nom court d'un type d'événement, sans lieu (repli quand event.label manque). */
export const KIND_LABEL = { feu: 'Incendie', chat: 'Chat coincé dans un arbre', malaise: 'Malaise', accident: 'Accident', fuyard: 'Fuyard en voiture' };

/** Service d'un véhicule { typeId, spec } : 'police' | 'pompiers' | 'vsav' (ambulance) | null. */
export function vehicleService(v) {
  if (!v) return null;
  const s = JOBS.serviceOf(v.typeId);
  if (s) return s;
  const sv = v.spec?.service;
  return sv === 'police' || sv === 'pompiers' ? (v.typeId === 'pompier_vsav' ? 'vsav' : sv) : null;
}
/** Ce service traite-t-il ce type d'événement ? (même table que le serveur) */
export const compatible = (kind, service) => !!kind && !!service && Object.hasOwn(JOBS.SECOURS, `${kind}:${service}`);
/** Action sur place : 'hose' (lance), 'ladder' (échelle), 'care' (prise en charge), 'cones' (balisage), 'chase' (poursuite). */
export function actionFor(kind, service) {
  if (!compatible(kind, service)) return null;
  if (kind === 'feu') return 'hose';
  if (kind === 'chat') return 'ladder';
  if (kind === 'fuyard') return 'chase';
  return service === 'police' ? 'cones' : 'care';
}
/** Durée nominale de l'action (s) pour ce véhicule. */
export function actionSec(action, typeId) {
  if (action === 'hose') return DOUSE_SEC[typeId] || 10;
  if (action === 'ladder') return CAT_SEC[typeId] || CAT_SEC_HAND;
  if (action === 'care') return CARE_SEC;
  if (action === 'cones') return MARK_SEC;
  if (action === 'chase') return CATCH_SEC;
  return 4;
}
/** Titre de fin (« Feu éteint ! ») : celui du serveur s'il est fourni, sinon la table partagée. */
export const doneTitle = (kind, service, fromServer) => fromServer || JOBS.SECOURS[`${kind}:${service}`]?.done || 'Mission réussie !';
/** Distance affichée : arrondie à 10 m (au moins 10 m). */
export const roundDist = (d) => Math.max(10, Math.round((+d || 0) / 10) * 10);
/** Distance lisible : « 380 m », puis « 1,2 km » à partir d'un kilomètre. */
export const distText = (d) => (+d >= 995 ? `${(Math.round(+d / 100) / 10).toLocaleString('fr-FR')} km` : `${roundDist(d)} m`);
/** Libellé d'un événement, première lettre en minuscule pour la phrase de la radio (« Radio : incendie rue Lepic »). */
export function eventLabel(ev, lower = false) {
  const s = String(ev?.label || KIND_LABEL[ev?.kind] || 'Intervention');
  return lower ? s[0].toLowerCase() + s.slice(1) : s;
}
/** Texte de la radio : « Radio : incendie rue Lepic à 380 m » (dist : par la route, celle que le GPS affichera). */
export const offerText = (ev, dist) => `Radio : ${eventLabel(ev, true)} à ${distText(dist)}`;
/** Invite tactile (colonne étroite entre le compteur et les boutons) : sans la rue, que le message radio vient de dire. */
export const offerShort = (ev, dist) => `${KIND_LABEL[ev?.kind] || eventLabel(ev)} à ${distText(dist)}`;
/** Phases du sauvetage (vehicles/rescue.js) -> texte de la jauge et du suivi ; left : secondes de touche qui restent. */
const CAT_TEXT = {
  jacks: 'Stabilisateurs au sol…', raise: 'L\'échelle se lève…', turn: 'La tourelle tourne…', reach: 'La nacelle approche du chat…', there: 'La nacelle est en place',
  run: 'Un pompier apporte l\'échelle…', plant: 'L\'échelle se dresse…', slide: 'L\'échelle coulisse…', climb: 'Le pompier monte…', jump: 'Le chat saute !',
};
export const catText = (phase, left) => CAT_TEXT[phase] || `On redescend avec le chat… ${Math.max(0, Math.ceil(left))} s`;
/** Déploiement de la nacelle vers un incendie (vehicles/firelift.js) -> texte de la jauge et du suivi. */
const LIFT_TEXT = { jacks: 'Stabilisateurs au sol…', raise: 'L\'échelle se lève…', turn: 'La tourelle tourne…', reach: 'La nacelle monte vers le feu…' };
export const liftText = (phase) => LIFT_TEXT[phase] || 'La nacelle est en place';
/** Mal garé : où aller (d m le long de la rue, > 0 devant). */
export const moveText = (d) => `${d > 0 ? 'Avancez' : 'Reculez'} de ${Math.abs(Math.round(d))} m, jusqu'au repère`;
/** Point de départ de la lance : canon au-dessus de la cabine ; grande échelle repliée : canon de la nacelle (dans out, rendu). */
export function nozzle(v, out) {
  const sy = Math.sin(v.yaw || 0), cy = Math.cos(v.yaw || 0), spec = v.spec || {};
  const ladder = v.typeId === 'pompier_echelle';
  const fwd = (spec.length || 6) * (ladder ? 0.5 : 0.18), up = (spec.height || 3) + (ladder ? 0.3 : 0.35);
  out.x = v.pos.x - sy * fwd; out.y = v.pos.y + up; out.z = v.pos.z - cy * fwd;
  return out;
}
