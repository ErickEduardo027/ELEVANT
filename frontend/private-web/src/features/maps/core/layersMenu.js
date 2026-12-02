import { MAP_VIEWS, VIEW_NAMES } from './cameraPresets';

// The layers menu of the OCC maps (design E7, PR M5): the keys a person can show or hide, grouped as the menu lists
// them and their defaults by view. Pure: core/layerChoice.js keeps what a person chooses, OccMap resolves it for the
// view on screen and ui/MapLayersMenu.jsx draws it.
//
// CN-64 (Erick, 1 December 2026: «no se guardan las configuraciones de las capas»): until then the choices lived in
// one entry of the whole browser (LAYERS_V1_STORAGE_KEY), kept as differences from the view on screen and written
// whole by each map, so going back to a view's default erased the choice in every view, every screen shared it and two
// tabs overwrote each other. Each screen now keeps its own entry (LAYERS_STORAGE_PREFIX + the screen of
// core/weatherChoice.js: WEATHER_SCREENS), with what the person chose in each view, on or off, as it is
// (core/layerChoice.js); the old entry is read once to carry its choices over, then removed.
//
// M5 ships the «Tráfico» group. «Referencias» holds the region's airports and the routes from Punta Cana, and PR M8
// adds to it the rings, the centrelines, the navaids and day and night (the FIR
// waits for an extract of its boundary) and «Meteorología» (the satellite clouds and rain, off by default, and the wind
// at the airfield), and PR M6 the ramp keys: each adds its group here, its defaults in ON_IN and, when its keys depend
// on another, a line in engineGroupsFor.
//
// Lane M7 adds to «Meteorología» the regional weather of the maps that opt in (traffic/weatherLayers.js: weatherOverlay
// with `regional`): the satellite loop, the radar, the METAR stations and the SIGMETs, on by default in Región and
// Aproximación. A map that does not opt in has none of their layers, so the menu never lists them there
// (availableLayerKeys).
//
// CLIMA-OPCIONAL (decision of Erick, 29 November 2026: «déjalo opcional cliqueable para elegir qué ver del clima… ahora
// mismo quiero rendimiento fluido en todos los mapas»): every weather key opens off in every view of the three maps,
// and what a person turns on is not one of the choices kept here but the screen's own (core/weatherChoice.js): the
// browser's choices of this key leave the weather keys out (readLayerOverrides, writeLayerOverrides).

/** The groups of the menu and their keys, in the order the menu lists them. */
export const LAYER_GROUPS = Object.freeze([
  Object.freeze({
    id: 'traffic',
    keys: Object.freeze(['traffic.aviam', 'traffic.other', 'traffic.labels', 'traffic.trails', 'route', 'traffic.routes']),
  }),
  // The references (design E6, style/referenceLayers.js): the region's airports (owner request of 2026-11-15), the
  // routes from Punta Cana (AeroDataBox's daily routes, ADR-0043 note of 15 November 2026, style/routeLayers.js) and,
  // from PR M8, the range rings, the extended centrelines, the navaids and day and night.
  Object.freeze({
    id: 'reference',
    keys: Object.freeze(['reference.airports', 'reference.routes', 'rings', 'centrelines', 'navaids', 'daynight']),
  }),
  // The weather of PR M8 (design E6, traffic/weatherLayers.js): the satellite images and the wind at the airfield; and
  // from lane M7 the regional weather: the satellite loop, the radar, the METAR stations and the SIGMETs.
  Object.freeze({
    id: 'weather',
    keys: Object.freeze(['weather.loop', 'weather.radar', 'weather.stations', 'weather.sigmet', 'weather.goes',
      'weather.imerg', 'weather.wind']),
  }),
]);

/** Every key of the menu, in its order. */
export const LAYER_KEYS = Object.freeze(LAYER_GROUPS.flatMap(group => group.keys));

/** The weather keys («Meteorología»), in the menu's order: off by default, chosen per screen (core/weatherChoice.js). */
export const WEATHER_LAYER_KEYS = Object.freeze([...LAYER_GROUPS.find(group => group.id === 'weather').keys]);

/** Keys that are always on: the menu shows them checked and disabled («Siempre visible»). */
export const LOCKED_LAYERS = Object.freeze(['traffic.aviam']);

/** Where a screen keeps its choices (CN-64): one entry per screen, `LAYERS_STORAGE_PREFIX + screen`. */
export const LAYERS_STORAGE_PREFIX = 'elevant-occ-map-layers:v2:';

/** The entry of the whole browser kept until CN-64: read once to carry its choices over to each screen, then removed. */
export const LAYERS_V1_STORAGE_KEY = 'elevant-occ-map-layers:v1';

// The views in which each key is on until a person changes it («Default on in» of design E7).
// The world view of M8 (Monitoreo's globe) shows the traffic, the chosen route, the airports, the routes from Punta Cana
// and day and night; the rings, the centrelines and the navaids are too small to read from there.
const ON_IN = Object.freeze({
  'traffic.aviam': MAP_VIEWS,
  'traffic.other': MAP_VIEWS,
  'traffic.labels': Object.freeze([]),
  'traffic.trails': Object.freeze([]),
  route: MAP_VIEWS,
  // The great circles of every AVIAM flight (M8, style/flightRouteLayers.js: only Monitoreo's globe has them), from afar.
  'traffic.routes': Object.freeze(['world', 'region']),
  'reference.airports': Object.freeze(['world', 'region', 'approach']),
  'reference.routes': Object.freeze(['world', 'region']),
  rings: Object.freeze(['region', 'approach']),
  centrelines: Object.freeze(['approach']),
  navaids: Object.freeze(['approach', 'airfield']),
  daynight: Object.freeze(['world', 'region', 'approach']),
  // The weather is off in every view until a person turns a key on (CLIMA-OPCIONAL, 29 November 2026): until then the
  // wind showed in Aproximación and Aeródromo, and the regional weather of lane M7 in Región and Aproximación.
  'weather.goes': Object.freeze([]),
  'weather.imerg': Object.freeze([]),
  'weather.wind': Object.freeze([]),
  'weather.loop': Object.freeze([]),
  'weather.radar': Object.freeze([]),
  'weather.stations': Object.freeze([]),
  'weather.sigmet': Object.freeze([]),
});

/**
 * Whether `key` is on by default while the map shows `preset` (a view of core/cameraPresets.js, the world of M8
 * included). Before the map knows its view (no preset), a key is on only when each of the four views has it on.
 */
export function layerDefault(preset, key) {
  if (LOCKED_LAYERS.includes(key)) return true;
  const views = ON_IN[key] ?? [];
  return MAP_VIEWS.includes(preset) ? views.includes(preset) : VIEW_NAMES.every(view => views.includes(view));
}

/** The defaults of each view: `{ [view]: { [key]: boolean } }`. */
export const LAYER_DEFAULTS = Object.freeze(Object.fromEntries(MAP_VIEWS.map(view => [view,
  Object.freeze(Object.fromEntries(LAYER_KEYS.map(key => [key, layerDefault(view, key)])))])));

const isOverride = ([key, value]) => LAYER_KEYS.includes(key) && !LOCKED_LAYERS.includes(key) && typeof value === 'boolean';

/** Only what the menu can store: known keys that are not locked, with a boolean. Anything else is dropped. */
export function cleanOverrides(overrides) {
  if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides)) return Object.freeze({});
  return Object.freeze(Object.fromEntries(Object.entries(overrides).filter(isOverride)));
}

/**
 * What the map shows while it frames `preset`: `{ [key]: boolean }` for every key of the menu. A locked key is
 * always on; any other is the person's choice when there is one, else the view's default.
 */
export function resolveLayers(preset, overrides = {}) {
  const chosen = cleanOverrides(overrides);
  return Object.freeze(Object.fromEntries(LAYER_KEYS.map(key => [key,
    Object.hasOwn(chosen, key) ? chosen[key] : layerDefault(preset, key)])));
}

/**
 * The choices after the person turns `key` on or off while the map frames `preset`: a value that differs from that
 * view's default is stored; going back to the default removes the entry. A locked key or an unknown one changes
 * nothing (the same object comes back).
 */
export function setLayerOverride(overrides, preset, key, on) {
  if (!LAYER_KEYS.includes(key) || LOCKED_LAYERS.includes(key)) return overrides;
  const next = { ...cleanOverrides(overrides) };
  if (Boolean(on) === layerDefault(preset, key)) delete next[key];
  else next[key] = Boolean(on);
  return Object.freeze(next);
}

// The choices of the browser without the weather keys, which each screen keeps on its own (CLIMA-OPCIONAL).
const withoutWeather = overrides => Object.freeze(Object.fromEntries(Object.entries(cleanOverrides(overrides))
  .filter(([key]) => !WEATHER_LAYER_KEYS.includes(key))));

/**
 * The choices kept until CN-64 in `storage` (LAYERS_V1_STORAGE_KEY), to carry them over (core/layerChoice.js): bad
 * JSON, a storage that refuses to answer and unknown keys are ignored, and so are the weather keys a browser kept before
 * CLIMA-OPCIONAL (each screen keeps its own: core/weatherChoice.js).
 */
export function readLayerOverrides(storage) {
  try {
    const text = storage?.getItem(LAYERS_V1_STORAGE_KEY);
    return typeof text === 'string' ? withoutWeather(JSON.parse(text)) : cleanOverrides(null);
  } catch {
    return cleanOverrides(null);
  }
}

/**
 * The visibility of the map's layer groups (core/mapEngine.js: setGroupVisibility, traffic/trafficLayers.js:
 * TRAFFIC_GROUPS) for the resolved keys: each key is a group of its own, and the labels and the trails of all the
 * traffic follow «Otro tráfico» too, so hiding the other traffic hides its tags and trails with it.
 */
export function engineGroupsFor(resolved) {
  const on = key => resolved?.[key] === true;
  return Object.freeze({
    'traffic.aviam': true,
    'traffic.other': on('traffic.other'),
    'traffic.labels': on('traffic.labels') && on('traffic.other'),
    'traffic.trails': on('traffic.trails') && on('traffic.other'),
    route: on('route'),
    'traffic.routes': on('traffic.routes'),
    // The references: each key is its own group.
    'reference.airports': on('reference.airports'),
    'reference.routes': on('reference.routes'),
    rings: on('rings'),
    centrelines: on('centrelines'),
    navaids: on('navaids'),
    daynight: on('daynight'),
    // The weather (PR M8): each key is its own group. OccMap also keeps a satellite image hidden until it knows the time
    // of the image, so the map never asks for an image that is not pinned to it.
    'weather.goes': on('weather.goes'),
    'weather.imerg': on('weather.imerg'),
    'weather.wind': on('weather.wind'),
    // The regional weather (lane M7): each key its own group. OccMap keeps a loop or the radar hidden until it has
    // pinned its frames.
    'weather.loop': on('weather.loop'),
    'weather.radar': on('weather.radar'),
    'weather.stations': on('weather.stations'),
    'weather.sigmet': on('weather.sigmet'),
  });
}

/** The keys of the menu a map can show: those whose group has layers in its style (buildOccStyle). */
export function availableLayerKeys(style) {
  const groups = new Set((style?.layers ?? []).map(layer => layer?.metadata?.['occ:group']).filter(Boolean));
  return Object.freeze(LAYER_KEYS.filter(key => groups.has(key)));
}

/**
 * How far in each key of the menu draws (QA of 2026-11-28, POS-07): `{ [key]: [ceiling, …] }`, one ceiling per layer of
 * its group: the name of the threshold that ends it (`occ:maxThreshold`), its own `maxzoom`, or `null` when nothing
 * ends it. Read once from the style, as availableLayerKeys.
 */
export function layerKeyCeilings(style) {
  const ceilings = {};
  for (const layer of style?.layers ?? []) {
    const key = layer?.metadata?.['occ:group'];
    if (!LAYER_KEYS.includes(key)) continue;
    const named = layer.metadata['occ:maxThreshold'];
    const ceiling = typeof named === 'string' ? named : Number.isFinite(layer.maxzoom) ? layer.maxzoom : null;
    (ceilings[key] ??= []).push(ceiling);
  }
  return Object.freeze(ceilings);
}

/**
 * The keys a map whose camera never goes under `minZoom` (Mapa de posiciones: zoom 13, M9) can ever draw (POS-07): a
 * key all of whose layers end at or under that zoom («Aeropuertos de la región», «Anillos de distancia», «Día y
 * noche», the satellite images: all end at the airfield threshold) is left out of the menu, so ticking a key never
 * does nothing, and no note sends the person to a view the map does not have. Without a minimum zoom, or while the
 * thresholds are not known yet, every key stays.
 */
export function reachableLayerKeys(keys = [], ceilings = {}, { thresholds = null, minZoom = null } = {}) {
  if (!Number.isFinite(minZoom) || thresholds === null || thresholds === undefined) return keys;
  const reaches = ceiling => {
    if (ceiling === null || ceiling === undefined) return true;
    const zoom = typeof ceiling === 'string' ? thresholds[ceiling] : ceiling;
    return !Number.isFinite(zoom) || zoom > minZoom;
  };
  const kept = keys.filter(key => !Array.isArray(ceilings[key]) || ceilings[key].some(reaches));
  return kept.length === keys.length ? keys : Object.freeze(kept);
}
