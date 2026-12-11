import { MAP_VIEWS, VIEW_NAMES } from './cameraPresets';

// The layers menu of the OCC maps (design E7, PR M5): the keys a person can show or hide, grouped as the menu lists
// them and their defaults by view. Pure: core/mapLayerPreferences.js keeps what a person chooses, OccMap resolves it
// for the view on screen and ui/MapLayersMenu.jsx draws it.
//
// CN-64 (Erick, 1 December 2026: «no se guardan las configuraciones de las capas»): until then the choices lived in
// one entry of the whole browser (LAYERS_V1_STORAGE_KEY), kept as differences from the view on screen and written
// whole by each map, so going back to a view's default erased the choice in every view, every screen shared it and two
// tabs overwrote each other. Each screen then kept its own entry (LAYERS_STORAGE_PREFIX + the screen), with what the
// person chose in each view, on or off, as it is.
//
// Capas en la cuenta (Erick, 10 December 2026: «en la cuenta, por pantalla y general»): the view came from the zoom,
// so a zoom, «Seguir», a chosen flight or a panel changed which choices applied, and Monitoreo, which opens on a framing
// of its own (`rd`), dropped every click. The choices are now the account's (core/mapLayerPreferences.js), one
// document for every screen with a layers menu (ACCOUNT_LAYER_SCREENS): a general set for all of them and each screen's
// own, on or off as chosen, the weather keys included. What a map applies is its screen's choice, else the general
// one, else the default of the view on screen (layerChoicesOf, then resolveLayers): the view only gives the defaults
// of the keys nobody chose. The helpers at the end are the document's pure rules; the browser's entries of before
// (LAYERS_STORAGE_PREFIX, LAYERS_V1_STORAGE_KEY and the weather's WEATHER_V1_STORAGE_PREFIX) are carried over once
// (legacyLayerDocument), then removed.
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
// mismo quiero rendimiento fluido en todos los mapas»): every weather key opens off in every view of the three maps.
// Until 10 December 2026 what a person turned on was the screen's own entry (core/weatherChoice.js, now a facade of
// the account's choices), so the browser's old entries of this key leave the weather keys out (readLayerOverrides).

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

/** The weather keys («Meteorología»), in the menu's order: off by default, chosen as any other key. */
export const WEATHER_LAYER_KEYS = Object.freeze([...LAYER_GROUPS.find(group => group.id === 'weather').keys]);

/** Keys that are always on: the menu shows them checked and disabled («Siempre visible»). */
export const LOCKED_LAYERS = Object.freeze(['traffic.aviam']);

/**
 * The screens of the OCC maps, as each map names its own (OccMap's `weatherMemory`): Panorama, Monitoreo de vuelos,
 * Mapa de posiciones, Planificación and «mapa», the maps that name none (the map lab).
 */
export const MAP_LAYER_SCREENS = Object.freeze({
  console: 'panorama',
  monitoring: 'monitoreo',
  positions: 'posiciones',
  planning: 'planificacion',
  map: 'mapa',
});

/**
 * The screens whose layers the account keeps (10 December 2026), as the API names them (@elevant/api-client:
 * OCC_MAP_LAYER_SCREENS). Planificación shows no layers menu but follows the general set; «mapa» keeps its own in
 * memory only.
 */
export const ACCOUNT_LAYER_SCREENS = Object.freeze([
  MAP_LAYER_SCREENS.console, MAP_LAYER_SCREENS.monitoring, MAP_LAYER_SCREENS.positions, MAP_LAYER_SCREENS.planning,
]);

/** Where each screen kept its choices from CN-64 to 10 December 2026: `LAYERS_STORAGE_PREFIX + screen`, per view. */
export const LAYERS_STORAGE_PREFIX = 'elevant-occ-map-layers:v2:';

/** The entry of the whole browser kept until CN-64. */
export const LAYERS_V1_STORAGE_KEY = 'elevant-occ-map-layers:v1';

/** Where each screen kept the weather keys it turned on until 10 December 2026: `WEATHER_V1_STORAGE_PREFIX + screen`. */
export const WEATHER_V1_STORAGE_PREFIX = 'elevant-occ-map-weather:v1:';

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
 * nothing (the same object comes back). Only a page's own layers use it (OccMap's `layerOverrides`, the map lab's
 * scenes): the account keeps each choice as chosen (applyLayerOperation).
 */
export function setLayerOverride(overrides, preset, key, on) {
  if (!LAYER_KEYS.includes(key) || LOCKED_LAYERS.includes(key)) return overrides;
  const next = { ...cleanOverrides(overrides) };
  if (Boolean(on) === layerDefault(preset, key)) delete next[key];
  else next[key] = Boolean(on);
  return Object.freeze(next);
}

// The choices of the browser without the weather keys, which each screen kept on its own (CLIMA-OPCIONAL).
const withoutWeather = overrides => Object.freeze(Object.fromEntries(Object.entries(cleanOverrides(overrides))
  .filter(([key]) => !WEATHER_LAYER_KEYS.includes(key))));

/**
 * The choices kept until CN-64 in `storage` (LAYERS_V1_STORAGE_KEY), to carry them over once to the account
 * (core/mapLayerPreferences.js, legacyLayerDocument): bad JSON, a storage that refuses to answer and unknown keys are
 * ignored, and so are the weather keys a browser kept before CLIMA-OPCIONAL (each screen kept its own).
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

// The account's layers (10 December 2026, core/mapLayerPreferences.js): one document, `{ general, screens }`, each scope
// `{ [key]: boolean }`, under the API's rules (OccMapLayerPreferencesRules: keys of lowercase letters and digits in up to
// four dot-separated parts and at most 40 characters, at most 48 in a scope, the four screens of ACCOUNT_LAYER_SCREENS).
// A key this client does not know (a newer web's) is kept as it is: the API keeps it, and it goes back untouched.

const LAYER_KEY_PATTERN = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*){0,3}$/;

/** The longest layer key the account keeps. */
export const LAYER_KEY_MAX_LENGTH = 40;

/** Whether `key` is a layer key the account can keep, this client's or a newer one's. */
export const isLayerKey = key => typeof key === 'string' && key.length <= LAYER_KEY_MAX_LENGTH
  && LAYER_KEY_PATTERN.test(key);

/** Whether a person can choose `key` on this client: a key of the menu that is not locked. */
export const isChosenLayerKey = key => LAYER_KEYS.includes(key) && !LOCKED_LAYERS.includes(key);

/** Where a choice is kept: the screen's own («Solo esta pantalla») or every screen's («Todas las pantallas»). */
export const LAYER_SCOPES = Object.freeze(['screen', 'general']);

const NO_CHOICES = Object.freeze({});

/** The document of an account that keeps nothing. */
export const EMPTY_LAYER_DOCUMENT = Object.freeze({ general: NO_CHOICES, screens: NO_CHOICES });

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// One scope as the API keeps it: valid keys with a boolean, in ordinal order.
function cleanScope(scope) {
  if (!isPlainObject(scope)) return NO_CHOICES;
  const keys = Object.keys(scope).filter(key => isLayerKey(key) && typeof scope[key] === 'boolean').sort();
  return keys.length === 0 ? NO_CHOICES : Object.freeze(Object.fromEntries(keys.map(key => [key, scope[key]])));
}

/**
 * The document as the API keeps it: the general scope and those of `screens` (by default the account's), keys and
 * screens in ordinal order and the screens without choices left out, so the same choices always give the same
 * document. Anything else is dropped.
 */
export function cleanLayerDocument(document, screens = ACCOUNT_LAYER_SCREENS) {
  if (!isPlainObject(document)) return EMPTY_LAYER_DOCUMENT;
  const general = cleanScope(document.general);
  const kept = isPlainObject(document.screens)
    ? [...screens].sort().map(screen => [screen, cleanScope(document.screens[screen])])
      .filter(([, scope]) => Object.keys(scope).length > 0)
    : [];
  if (general === NO_CHOICES && kept.length === 0) return EMPTY_LAYER_DOCUMENT;
  return Object.freeze({ general, screens: kept.length === 0 ? NO_CHOICES : Object.freeze(Object.fromEntries(kept)) });
}

/** Whether two documents keep the same choices. */
export function sameLayerDocument(left, right, screens = ACCOUNT_LAYER_SCREENS) {
  return JSON.stringify(cleanLayerDocument(left, screens)) === JSON.stringify(cleanLayerDocument(right, screens));
}

/**
 * The document after one choice (`operation`):
 * - `{ kind: 'set', scope: 'screen', screen, key, on }` keeps `key` for that screen, on or off as chosen, also when it
 *   equals the view's default (a later default never undoes it, and no view ever changes it);
 * - `{ kind: 'set', scope: 'general', key, on }` keeps it for every screen («Todas las pantallas») and takes it out of
 *   each screen's own, so every screen shows it;
 * - `{ kind: 'reset', scope: 'screen', screen }` empties that screen's own («Restablecer»: the general set and the
 *   view's defaults apply again), and `{ kind: 'reset', scope: 'general' }` empties every scope.
 * Anything else, a locked key or one this client does not know, leaves the document as it is.
 */
export function applyLayerOperation(document, operation, screens = ACCOUNT_LAYER_SCREENS) {
  const doc = cleanLayerDocument(document, screens);
  if (!isPlainObject(operation) || !LAYER_SCOPES.includes(operation.scope)) return doc;
  const { kind, scope, screen, key, on } = operation;
  if (scope === 'screen' && !screens.includes(screen)) return doc;
  if (kind === 'reset') {
    if (scope === 'general') return EMPTY_LAYER_DOCUMENT;
    const rest = { ...doc.screens };
    delete rest[screen];
    return cleanLayerDocument({ general: doc.general, screens: rest }, screens);
  }
  if (kind !== 'set' || !isChosenLayerKey(key) || typeof on !== 'boolean') return doc;
  if (scope === 'screen') {
    return cleanLayerDocument({ general: doc.general,
      screens: { ...doc.screens, [screen]: { ...doc.screens[screen], [key]: on } } }, screens);
  }
  const without = Object.fromEntries(Object.entries(doc.screens).map(([name, choices]) => [name,
    Object.fromEntries(Object.entries(choices).filter(([chosen]) => chosen !== key))]));
  return cleanLayerDocument({ general: { ...doc.general, [key]: on }, screens: without }, screens);
}

// The scopes `screen` reads from the document: its own and the general one.
function scopesOf(document, screen) {
  const general = isPlainObject(document?.general) ? document.general : NO_CHOICES;
  const own = isPlainObject(document?.screens) && isPlainObject(document.screens[screen])
    ? document.screens[screen] : NO_CHOICES;
  return { general, own };
}

/**
 * What `screen` applies from the document: each key its own scope keeps, else the general one, only the keys a person
 * can choose on this client (`{ [key]: boolean }` in the menu's order). resolveLayers gives the rest the default of the
 * view on screen, so the view never changes what was chosen.
 */
export function layerChoicesOf(document, screen) {
  const { general, own } = scopesOf(document, screen);
  const entries = LAYER_KEYS.filter(isChosenLayerKey).flatMap(key => {
    if (typeof own[key] === 'boolean') return [[key, own[key]]];
    return typeof general[key] === 'boolean' ? [[key, general[key]]] : [];
  });
  return entries.length === 0 ? NO_CHOICES : Object.freeze(Object.fromEntries(entries));
}

/**
 * Where what `screen` applies comes from, for each key a person chose (`{ [key]: 'screen' | 'general' }`); a key left
 * out follows the default of the view on screen.
 */
export function layerOriginsOf(document, screen) {
  const { general, own } = scopesOf(document, screen);
  const entries = LAYER_KEYS.filter(isChosenLayerKey).flatMap(key => {
    if (typeof own[key] === 'boolean') return [[key, 'screen']];
    return typeof general[key] === 'boolean' ? [[key, 'general']] : [];
  });
  return entries.length === 0 ? NO_CHOICES : Object.freeze(Object.fromEntries(entries));
}

/** The document with only the keys of this menu: a save the API refused is tried once more with it. */
export function withoutUnknownLayerKeys(document, screens = ACCOUNT_LAYER_SCREENS) {
  const doc = cleanLayerDocument(document, screens);
  const known = scope => Object.fromEntries(Object.entries(scope).filter(([key]) => LAYER_KEYS.includes(key)));
  return cleanLayerDocument({ general: known(doc.general),
    screens: Object.fromEntries(Object.entries(doc.screens).map(([screen, scope]) => [screen, known(scope)])) }, screens);
}

/**
 * The view each screen opened with until 10 December 2026, whose choices are the ones carried over: Región in Panorama,
 * Aeródromo in the Mapa de posiciones (fixed on the airport, M9) and Rampa in Planificación. Monitoreo opened on a
 * framing of its own (`rd`), which kept none.
 */
export const LEGACY_OPENING_VIEWS = Object.freeze({
  panorama: 'region', monitoreo: null, posiciones: 'airfield', planificacion: 'ramp',
});

// What a screen kept in each view until 10 December 2026: known keys that are neither locked nor weather, with a boolean.
function legacyViewChoices(value) {
  if (!isPlainObject(value)) return [];
  return MAP_VIEWS.filter(view => isPlainObject(value[view])).map(view => [view, Object.fromEntries(
    Object.entries(value[view]).filter(([key, on]) => isChosenLayerKey(key) && !WEATHER_LAYER_KEYS.includes(key)
      && typeof on === 'boolean'))]);
}

// The weather keys a screen turned on until 10 December 2026: a list of keys (or `{ [key]: true }`).
function legacyWeatherKeys(value) {
  const on = Array.isArray(value) ? value : isPlainObject(value) ? Object.keys(value).filter(key => value[key] === true) : [];
  return WEATHER_LAYER_KEYS.filter(key => on.includes(key));
}

/**
 * The account's document from the browser's entries of before 10 December 2026 (each already parsed), carried over once
 * (core/mapLayerPreferences.js):
 * - what each screen kept per view (`views[screen]`, LAYERS_STORAGE_PREFIX) becomes that screen's own, key by key: the
 *   value of the view the screen opened with (LEGACY_OPENING_VIEWS), else the value every view that kept the key agrees
 *   on; a key the views disagree on is left to the defaults;
 * - the weather keys a screen turned on (`weather[screen]`, WEATHER_V1_STORAGE_PREFIX) are on for that screen;
 * - the browser's entry of before CN-64 (`general`, LAYERS_V1_STORAGE_KEY) becomes the general set, only when no screen
 *   kept choices of its own (`hasViews` false: the browser never ran CN-64).
 */
export function legacyLayerDocument({ views = {}, weather = {}, general = null, hasViews = false } = {}) {
  const screens = {};
  for (const screen of ACCOUNT_LAYER_SCREENS) {
    const perView = legacyViewChoices(views?.[screen]);
    const opening = perView.find(([view]) => view === LEGACY_OPENING_VIEWS[screen])?.[1] ?? NO_CHOICES;
    const chosen = {};
    for (const key of LAYER_KEYS) {
      if (typeof opening[key] === 'boolean') {
        chosen[key] = opening[key];
        continue;
      }
      const kept = perView.map(([, choices]) => choices[key]).filter(on => typeof on === 'boolean');
      if (kept.length > 0 && kept.every(on => on === kept[0])) chosen[key] = kept[0];
    }
    for (const key of legacyWeatherKeys(weather?.[screen])) chosen[key] = true;
    screens[screen] = chosen;
  }
  const carried = hasViews ? NO_CHOICES : Object.fromEntries(Object.entries(cleanOverrides(general))
    .filter(([key]) => !WEATHER_LAYER_KEYS.includes(key)));
  return cleanLayerDocument({ general: carried, screens });
}
