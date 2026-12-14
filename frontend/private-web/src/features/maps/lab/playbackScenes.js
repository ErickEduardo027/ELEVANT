import { SCENES, findScene } from './scenes';
import { FEED_SCENARIOS, HANDOFF_KEYS, PLAYBACK_HEX } from './trafficScenes';

// 10 December 2026 («Reproducción exacta del tráfico real», L6): the lab's scene of the playback of real traffic,
// airfield-playback (lab/trafficScenes.js: playbackScenarioAt), on the stands and the airfield view of the airfield's
// feed scene, with the taxiing aircraft chosen (its data block, its trail, «Seguir»). Open without `?t=` to see it run:
// the real aircraft are drawn a few seconds behind their newest fix, through the points they reported, and the demo
// flight in real time; `?playback=off` draws the same reads without the playback. The lab lists it after the scenes of
// scenes.js (LAB_SCENES). Pure data.

const AIRFIELD_FEED = findScene('perf-airfield-feed');

/** The playback scene of the lab. */
export const PLAYBACK_SCENE = Object.freeze({
  ...AIRFIELD_FEED,
  id: 'airfield-playback',
  title: 'Medición: reproducción exacta del tráfico real',
  description: 'Un avión de otra aerolínea rodando a 14 kt (150 m rectos y un giro de 90° de 45 m de radio, una y otra '
    + 'vez), leído cada 2 s con 2,3 a 4,4 s de atraso, y elegido; otro en espera a 30 NM, leído cada 10 s con 4,5 a 10 s '
    + 'de atraso, y el vuelo demo rodando hacia la A6 (datos inventados). Los reales se dibujan unos segundos detrás de su '
    + 'último dato, por los puntos que reportaron; el demo, en tiempo real.',
  view: 'airfield',
  selection: Object.freeze({ kind: 'aircraft', id: PLAYBACK_HEX.taxi }),
  follow: false,
  traffic: FEED_SCENARIOS['airfield-playback'],
});

/**
 * The lab's scene of the trails of all the traffic played back (10 December 2026, L6): 70 real aircraft on the airfield
 * and over it, read every 2 s, with «Estelas de todo el tráfico» on and the trails of their last two minutes
 * (lab/trafficScenes.js: playbackBusyScenarioAt, labTrailStore), nothing chosen. Each traffic write moves the tips of
 * their trails, one setData of the whole trails source (tests/visual/lab/map-lab.trails-cost.spec.mjs measures it);
 * `?allTrails=off` leaves the other traffic's trails out of the map's data, as a screen without the layers menu.
 */
export const PLAYBACK_BUSY_SCENE = Object.freeze({
  ...AIRFIELD_FEED,
  id: 'airfield-playback-busy',
  title: 'Medición: estelas de 70 aviones reales en reproducción',
  description: '56 aviones de otras aerolíneas rodando en circuitos sobre el aeródromo y 14 girando sobre él, leídos '
    + 'cada 2 s con 2,3 a 4,4 s de atraso, con «Estelas de todo el tráfico» encendida y las estelas de sus dos últimos '
    + 'minutos, y el vuelo demo rodando hacia la A6 (datos inventados). Mide lo que cuesta mover las puntas de todas las '
    + 'estelas en cada escritura del tráfico.',
  view: 'airfield',
  selection: null,
  follow: false,
  layers: Object.freeze({ 'traffic.trails': true }),
  traffic: FEED_SCENARIOS['airfield-playback-busy'],
});

// 12 December 2026 (D11, round 2): the scenes where the followed flight loses its aircraft, which goes on under another
// name (lab/trafficScenes.js: handoffScenarioAt). Each opens following ZZ641 («Seguir», `follow=1`), in 2D or tilted
// with the 3D aircraft, where «Seguir en 3D» takes over; at some 42 s of the scene's clock the map hands the selection
// over to the aircraft's new name and keeps following it (tests/visual/lab/map-lab.follow-fluency-handoff.spec.mjs).
const HANDOFF_TEXT = Object.freeze({
  other: Object.freeze({ title: 'como otro tráfico', name: 'otro tráfico (ZZZ641, f0f641)' }),
  next: Object.freeze({ title: 'como el siguiente vuelo', name: 'el siguiente vuelo de otra visita (ZZ652)' }),
});
function handoffScene(variant, pitchMode) {
  const text = HANDOFF_TEXT[variant];
  const three = pitchMode === '3d';
  return Object.freeze({
    ...AIRFIELD_FEED,
    id: `airfield-follow${three ? '3d' : ''}-handoff-${variant}`,
    title: `Medición: seguir${three ? ' en 3D' : ''} un vuelo que pierde su avión, que sigue ${text.title}`,
    description: 'ZZ641 llegó a la A3 hace 40 minutos; su avión rueda por la pista 08 a 14 kt y luego acelera en ella '
      + 'hasta 120 kt, leído cada 2 s con 2,3 a 4,4 s de atraso (datos inventados). A los 40 s el servidor deja de '
      + `emparejarlo con ZZ641 y el avión sigue como ${text.name}: «Seguir»${three ? ' (y «Seguir en 3D»)' : ''} pasa `
      + 'a él una sola vez, con un aviso, sin volver a encuadrar.',
    view: 'airfield',
    selection: Object.freeze({ kind: 'flight', id: HANDOFF_KEYS.lost }),
    follow: true,
    pitchMode,
    traffic: FEED_SCENARIOS[`airfield-follow-handoff-${variant}`],
  });
}

/** The handoff scenes of the lab (D11): as other traffic and as the next flight, in 2D and tilted in 3D. */
export const HANDOFF_SCENES = Object.freeze([
  handoffScene('other', '2d'), handoffScene('next', '2d'), handoffScene('other', '3d'), handoffScene('next', '3d'),
]);

/** Every scene of the lab: those of scenes.js, then the playback scenes and the handoff scenes. */
export const LAB_SCENES = Object.freeze([...SCENES, PLAYBACK_SCENE, PLAYBACK_BUSY_SCENE, ...HANDOFF_SCENES]);

/** The scene of the lab with that id, or `null`. */
export function findLabScene(id) {
  return LAB_SCENES.find(scene => scene.id === id) ?? null;
}
