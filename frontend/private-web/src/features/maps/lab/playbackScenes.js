import { SCENES, findScene } from './scenes';
import { FEED_SCENARIOS, PLAYBACK_HEX } from './trafficScenes';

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

/** Every scene of the lab: those of scenes.js, then the playback scenes. */
export const LAB_SCENES = Object.freeze([...SCENES, PLAYBACK_SCENE, PLAYBACK_BUSY_SCENE]);

/** The scene of the lab with that id, or `null`. */
export function findLabScene(id) {
  return LAB_SCENES.find(scene => scene.id === id) ?? null;
}
