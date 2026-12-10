import { describe, expect, it } from 'vitest';
import { trafficOverlay } from '../traffic/trafficLayers';
import { flightRoutesOverlay } from '../style/flightRouteLayers';
import { buildOccStyle } from '../style/occStyle';
import { referenceOverlay } from '../style/referenceLayers';
import { routesOverlay } from '../style/routeLayers';
import { weatherOverlay } from '../traffic/weatherLayers';
import { VIEW_NAMES } from './cameraPresets';
import {
  OCC_MAP_LAYER_KEY_MAX_LENGTH, OCC_MAP_LAYER_MAX_PER_SCOPE, OCC_MAP_LAYER_SCREENS, isOccMapLayerKey,
} from '@elevant/api-client';
import {
  ACCOUNT_LAYER_SCREENS, EMPTY_LAYER_DOCUMENT, LAYERS_STORAGE_PREFIX, LAYERS_V1_STORAGE_KEY, LAYER_DEFAULTS,
  LAYER_GROUPS, LAYER_KEYS, LAYER_KEY_MAX_LENGTH, LEGACY_OPENING_VIEWS, LOCKED_LAYERS, MAP_LAYER_SCREENS,
  WEATHER_V1_STORAGE_PREFIX, applyLayerOperation, availableLayerKeys, cleanLayerDocument, cleanOverrides,
  engineGroupsFor, isChosenLayerKey, isLayerKey, layerChoicesOf, layerKeyCeilings, layerOriginsOf, legacyLayerDocument,
  reachableLayerKeys, readLayerOverrides, resolveLayers, sameLayerDocument, setLayerOverride, withoutUnknownLayerKeys,
} from './layersMenu';

const TRAFFIC_KEYS = ['traffic.aviam', 'traffic.other', 'traffic.labels', 'traffic.trails', 'route', 'traffic.routes'];
// What every traffic map draws: the great circles of every AVIAM flight (M8) are Monitoreo's globe's alone.
const DRAWN_TRAFFIC = TRAFFIC_KEYS.filter(key => key !== 'traffic.routes');
const REFERENCE_KEYS = ['reference.airports', 'reference.routes', 'rings', 'centrelines', 'navaids', 'daynight'];
// The references of each view (design E7): rings and airports in Región and Aproximación, the routes from Punta Cana in
// Región, the centrelines in Aproximación, the navaids in Aproximación and Aeródromo, day and night in Región and
// Aproximación.
const REFERENCE_DEFAULTS = Object.freeze({
  region: { 'reference.airports': true, 'reference.routes': true, rings: true, centrelines: false, navaids: false, daynight: true },
  approach: { 'reference.airports': true, 'reference.routes': false, rings: true, centrelines: true, navaids: true, daynight: true },
  airfield: { 'reference.airports': false, 'reference.routes': false, rings: false, centrelines: false, navaids: true, daynight: false },
  ramp: { 'reference.airports': false, 'reference.routes': false, rings: false, centrelines: false, navaids: false, daynight: false },
});
const NO_REFERENCES = Object.freeze(Object.fromEntries(REFERENCE_KEYS.map(key => [key, false])));
// The regional weather of lane M7 (on the maps that opt in), then the satellite images and the wind of PR M8.
const REGIONAL_KEYS = ['weather.loop', 'weather.radar', 'weather.stations', 'weather.sigmet'];
const PR_M8_WEATHER_KEYS = ['weather.goes', 'weather.imerg', 'weather.wind'];
const WEATHER_KEYS = [...REGIONAL_KEYS, ...PR_M8_WEATHER_KEYS];
const regionalOn = on => Object.fromEntries(REGIONAL_KEYS.map(key => [key, on]));
// The weather of each view (design E7): the satellite images off everywhere until a person turns them on, the wind at
// the airfield in Aproximación and Aeródromo; the regional weather (lane M7) on in Región and Aproximación.
// CLIMA-OPCIONAL (29 November 2026): every weather key opens off in every view (until then the regional weather showed
// in Región and Aproximación, and the wind in Aproximación and Aeródromo).
const WEATHER_OFF = Object.freeze({ ...regionalOn(false), 'weather.goes': false, 'weather.imerg': false, 'weather.wind': false });
const WEATHER_DEFAULTS = Object.freeze({ region: WEATHER_OFF, approach: WEATHER_OFF, airfield: WEATHER_OFF, ramp: WEATHER_OFF });
const NO_WEATHER = Object.freeze(Object.fromEntries(WEATHER_KEYS.map(key => [key, false])));

// A Storage in memory that can be told to refuse every call, as a private window may.
function memoryStorage(initial = {}, { refuse = false } = {}) {
  const items = new Map(Object.entries(initial));
  const guard = () => {
    if (refuse) throw new DOMException('The storage refused.', 'SecurityError');
  };
  return {
    items,
    getItem: key => { guard(); return items.has(key) ? items.get(key) : null; },
    setItem: (key, value) => { guard(); items.set(key, String(value)); },
    removeItem: key => { guard(); items.delete(key); },
  };
}

describe('layers menu', () => {
  it('lists the Tráfico group of design E7, with its defaults in every view', () => {
    expect(LAYER_GROUPS[0]).toEqual({ id: 'traffic', keys: TRAFFIC_KEYS });
    expect(LAYER_KEYS.slice(0, TRAFFIC_KEYS.length)).toEqual(TRAFFIC_KEYS);
    expect(LOCKED_LAYERS).toEqual(['traffic.aviam']);
    expect(LAYERS_STORAGE_PREFIX).toBe('elevant-occ-map-layers:v2:');
    expect(LAYERS_V1_STORAGE_KEY).toBe('elevant-occ-map-layers:v1');
    for (const view of VIEW_NAMES) {
      expect(LAYER_DEFAULTS[view], view).toMatchObject({
        'traffic.aviam': true, 'traffic.other': true, 'traffic.labels': false, 'traffic.trails': false, route: true,
        // M8: the routes of every AVIAM flight from afar (the globe's Mundo and Región).
        'traffic.routes': view === 'region',
        // The airports from the Región and Aproximación views; closer in, the airfield is on screen.
        'reference.airports': view === 'region' || view === 'approach',
        // The routes from Punta Cana (AeroDataBox) in the Región view only.
        'reference.routes': view === 'region',
      });
    }
    // Before the map knows its view, a key is on only when every view has it on: the traffic keys of every view, and
    // none of the references, which no view shows all of.
    expect(resolveLayers(null, {})).toEqual({
      'traffic.aviam': true, 'traffic.other': true, 'traffic.labels': false, 'traffic.trails': false, route: true,
      'traffic.routes': false, ...NO_REFERENCES, ...NO_WEATHER,
    });
  });

  it('M8: the world view shows the traffic, the route, the airports, the routes from Punta Cana and day and night', () => {
    expect(LAYER_DEFAULTS.world).toEqual({
      'traffic.aviam': true, 'traffic.other': true, 'traffic.labels': false, 'traffic.trails': false, route: true,
      'traffic.routes': true, 'reference.airports': true, 'reference.routes': true, rings: false, centrelines: false, navaids: false,
      // The regional weather of lane M7 is Región's and Aproximación's: off on the globe.
      daynight: true, ...regionalOn(false), 'weather.goes': false, 'weather.imerg': false, 'weather.wind': false,
    });
    expect(resolveLayers('world', { daynight: false })).toMatchObject({ daynight: false, 'reference.routes': true });
    expect(setLayerOverride({}, 'world', 'rings', true)).toEqual({ rings: true });
    expect(setLayerOverride({}, 'world', 'reference.routes', true)).toEqual({});
    // The four views keep their defaults, and so does a map that does not know its view yet.
    expect(Object.keys(LAYER_DEFAULTS)).toEqual(['world', ...VIEW_NAMES]);
    expect(resolveLayers('rd', {})).toEqual(resolveLayers(null, {}));
  });

  it('the Referencias group follows Tráfico with the defaults of design E7', () => {
    expect(LAYER_GROUPS.map(group => group.id)).toEqual(['traffic', 'reference', 'weather']);
    expect(LAYER_GROUPS[1].keys).toEqual(REFERENCE_KEYS);
    expect(LAYER_KEYS).toEqual([...TRAFFIC_KEYS, ...REFERENCE_KEYS, ...WEATHER_KEYS]);
    // The FIR waits for an extract of its boundary: no key without one.
    expect(LAYER_KEYS).not.toContain('fir');
    for (const view of VIEW_NAMES) {
      const defaults = Object.fromEntries(REFERENCE_KEYS.map(key => [key, LAYER_DEFAULTS[view][key]]));
      expect(defaults, view).toEqual(REFERENCE_DEFAULTS[view]);
    }
    // None of them is locked: each can be turned off, and a choice is kept as a difference from the view on screen.
    expect(REFERENCE_KEYS.filter(key => LOCKED_LAYERS.includes(key))).toEqual([]);
    expect(setLayerOverride({}, 'region', 'rings', false)).toEqual({ rings: false });
    expect(setLayerOverride({}, 'ramp', 'rings', true)).toEqual({ rings: true });
    expect(setLayerOverride({ rings: false }, 'region', 'rings', true)).toEqual({});
    expect(resolveLayers('approach', { navaids: false })).toMatchObject({ ...REFERENCE_DEFAULTS.approach, navaids: false });
    // Each key is a group of the map of its own: what the menu shows, the map shows.
    expect(engineGroupsFor(resolveLayers('approach', { 'reference.airports': false }))).toMatchObject({
      'reference.airports': false, rings: true, centrelines: true, navaids: true, daynight: true,
    });
    expect(engineGroupsFor(resolveLayers('ramp', {}))).toMatchObject(NO_REFERENCES);
    expect(engineGroupsFor({})).toMatchObject(NO_REFERENCES);
  });

  it('the Meteorología group follows Referencias with the defaults of design E7', () => {
    expect(LAYER_GROUPS[2]).toEqual({ id: 'weather', keys: WEATHER_KEYS });
    for (const view of VIEW_NAMES) {
      const defaults = Object.fromEntries(WEATHER_KEYS.map(key => [key, LAYER_DEFAULTS[view][key]]));
      expect(defaults, view).toEqual(WEATHER_DEFAULTS[view]);
    }
    // None is locked: the satellite images are a person's choice, kept as a difference from the view on screen.
    expect(WEATHER_KEYS.filter(key => LOCKED_LAYERS.includes(key))).toEqual([]);
    expect(setLayerOverride({}, 'region', 'weather.goes', true)).toEqual({ 'weather.goes': true });
    expect(setLayerOverride({}, 'approach', 'weather.wind', true)).toEqual({ 'weather.wind': true });
    expect(setLayerOverride({ 'weather.wind': true }, 'airfield', 'weather.wind', false)).toEqual({});
    // The browser's old choices leave the weather out: each screen keeps its own (core/weatherChoice.js), and a
    // weather key kept before CLIMA-OPCIONAL is ignored.
    expect(readLayerOverrides(memoryStorage({ [LAYERS_V1_STORAGE_KEY]: '{"weather.imerg":true,"route":false}' })))
      .toEqual({ route: false });
    // Each key is a group of the map of its own (OccMap also keeps a satellite image hidden until it is pinned).
    expect(engineGroupsFor(resolveLayers('region', { 'weather.goes': true }))).toMatchObject({
      'weather.goes': true, 'weather.imerg': false, 'weather.wind': false,
    });
    // The regional weather (lane M7): off in every view, each key a group of its own, and a person's choice kept as a
    // difference from the view.
    expect(engineGroupsFor(resolveLayers('approach', { 'weather.radar': true }))).toMatchObject({
      ...regionalOn(false), 'weather.radar': true,
    });
    expect(setLayerOverride({}, 'region', 'weather.sigmet', true)).toEqual({ 'weather.sigmet': true });
    expect(setLayerOverride({}, 'airfield', 'weather.stations', true)).toEqual({ 'weather.stations': true });
    expect(setLayerOverride({}, 'region', 'weather.loop', false)).toEqual({});
    expect(engineGroupsFor(resolveLayers('airfield', {}))).toMatchObject(WEATHER_DEFAULTS.airfield);
    expect(engineGroupsFor({})).toMatchObject(NO_WEATHER);
  });

  it('stores only the differences from the preset defaults', () => {
    let overrides = {};
    overrides = setLayerOverride(overrides, 'region', 'traffic.labels', true);
    expect(overrides).toEqual({ 'traffic.labels': true });
    overrides = setLayerOverride(overrides, 'approach', 'traffic.other', false);
    expect(overrides).toEqual({ 'traffic.labels': true, 'traffic.other': false });
    // A choice equal to the default is not stored: going back to it removes the entry.
    expect(setLayerOverride(overrides, 'ramp', 'route', true)).toEqual(overrides);
    overrides = setLayerOverride(overrides, 'region', 'traffic.labels', false);
    expect(overrides).toEqual({ 'traffic.other': false });
    expect(resolveLayers('airfield', overrides)).toEqual({
      'traffic.aviam': true, 'traffic.other': false, 'traffic.labels': false, 'traffic.trails': false, route: true,
      'traffic.routes': false, ...REFERENCE_DEFAULTS.airfield, ...WEATHER_DEFAULTS.airfield,
    });

    // What the map shows: the tags and the trails of all the traffic follow «Otro tráfico».
    expect(engineGroupsFor(resolveLayers('region', { 'traffic.labels': true, 'traffic.trails': true }))).toEqual({
      'traffic.aviam': true, 'traffic.other': true, 'traffic.labels': true, 'traffic.trails': true, route: true,
      'traffic.routes': true, ...REFERENCE_DEFAULTS.region, ...WEATHER_DEFAULTS.region,
    });
    expect(engineGroupsFor(resolveLayers('region', { 'traffic.other': false, 'traffic.labels': true, 'traffic.trails': true,
      route: false, 'reference.airports': false }))).toEqual({
      'traffic.aviam': true, 'traffic.other': false, 'traffic.labels': false, 'traffic.trails': false, route: false,
      'traffic.routes': true, ...REFERENCE_DEFAULTS.region, 'reference.airports': false, ...WEATHER_DEFAULTS.region,
    });

    // The browser's entry of before CN-64 reads as it was kept (legacyLayerDocument carries it over).
    const storage = memoryStorage({ [LAYERS_V1_STORAGE_KEY]: '{"route":false,"traffic.labels":true}' });
    expect(readLayerOverrides(storage)).toEqual({ route: false, 'traffic.labels': true });
  });

  it('Vuelos de AVIAM cannot be turned off', () => {
    const overrides = { 'traffic.other': false };
    expect(setLayerOverride(overrides, 'region', 'traffic.aviam', false)).toBe(overrides);
    // Not even through a stored choice or a hand-made one.
    expect(resolveLayers('ramp', { 'traffic.aviam': false })['traffic.aviam']).toBe(true);
    expect(cleanOverrides({ 'traffic.aviam': false })).toEqual({});
    expect(readLayerOverrides(memoryStorage({ [LAYERS_V1_STORAGE_KEY]: '{"traffic.aviam":false}' }))).toEqual({});
    expect(engineGroupsFor({ 'traffic.aviam': false })['traffic.aviam']).toBe(true);
  });

  it('ignores bad JSON and unknown keys', () => {
    for (const text of ['{not json', '[]', '"route"', 'null', '42']) {
      expect(readLayerOverrides(memoryStorage({ [LAYERS_V1_STORAGE_KEY]: text })), text).toEqual({});
    }
    expect(readLayerOverrides(memoryStorage({ [LAYERS_V1_STORAGE_KEY]: '{"fir":true,"route":"no","traffic.trails":true}' })))
      .toEqual({ 'traffic.trails': true });
    expect(setLayerOverride({}, 'region', 'weather.lightning', true)).toEqual({});
    // A storage that refuses every call, or none at all, reads nothing and writes nothing, without throwing.
    const refusing = memoryStorage({}, { refuse: true });
    expect(readLayerOverrides(refusing)).toEqual({});
    expect(readLayerOverrides(undefined)).toEqual({});
  });

  it('offers only the keys whose layers the map has', () => {
    const DRAWN_REFERENCES = REFERENCE_KEYS.filter(key => key !== 'reference.routes');
    expect(availableLayerKeys(buildOccStyle({ overlays: [trafficOverlay()] }))).toEqual(DRAWN_TRAFFIC);
    expect(availableLayerKeys(buildOccStyle({ overlays: [trafficOverlay(), flightRoutesOverlay()] }))).toEqual(TRAFFIC_KEYS);
    expect(availableLayerKeys(buildOccStyle({ overlays: [referenceOverlay()] }))).toEqual(DRAWN_REFERENCES);
    // A map without traffic draws no region's airports.
    expect(availableLayerKeys(buildOccStyle({ overlays: [referenceOverlay({ airports: false })] })))
      .toEqual(DRAWN_REFERENCES.filter(key => key !== 'reference.airports'));
    expect(availableLayerKeys(buildOccStyle({ overlays: [trafficOverlay(), referenceOverlay(), routesOverlay()] })))
      .toEqual([...DRAWN_TRAFFIC, ...REFERENCE_KEYS]);
    // A map that does not opt in to the regional weather (lane M7) never lists its keys.
    expect(availableLayerKeys(buildOccStyle({ overlays: [weatherOverlay()] }))).toEqual(PR_M8_WEATHER_KEYS);
    expect(availableLayerKeys(buildOccStyle({ overlays: [weatherOverlay({ regional: true })] }))).toEqual(WEATHER_KEYS);
    expect(availableLayerKeys(buildOccStyle({
      overlays: [
        trafficOverlay(), flightRoutesOverlay(), referenceOverlay(), routesOverlay(), weatherOverlay({ regional: true }),
      ],
    }))).toEqual(LAYER_KEYS);
    expect(availableLayerKeys(buildOccStyle({ overlays: [] }))).toEqual([]);
    expect(availableLayerKeys(null)).toEqual([]);
  });
});

describe('reachableLayerKeys (QA of 2026-11-28, POS-07)', () => {
  // The thresholds a 1440 px map derives (cameraPresets.js: thresholdsFromFits), as in its tests.
  const THRESHOLDS = Object.freeze({ polygons: 13.7, codes: 15.2, threeLine: 16.3, airfield: 11.5, approach: 7.5 });
  const style = buildOccStyle({ overlays: [trafficOverlay(), referenceOverlay({ airports: true }), weatherOverlay()] });
  const keys = availableLayerKeys(style);
  const ceilings = layerKeyCeilings(style);

  it('reads how far in each key draws: a threshold name, a zoom, or null when nothing ends it', () => {
    expect(ceilings['reference.airports'].every(ceiling => ceiling === 'airfield')).toBe(true);
    expect(ceilings.daynight.every(ceiling => ceiling === 'airfield')).toBe(true);
    expect(ceilings.rings).toEqual(expect.arrayContaining(['approach', 'airfield']));
    expect(ceilings['traffic.aviam']).toContain(null);
    expect(layerKeyCeilings({ layers: [{ id: 'x', maxzoom: 9, metadata: { 'occ:group': 'navaids' } },
      { id: 'y', metadata: { 'occ:group': 'not-a-key' } }] })).toEqual({ navaids: [9] });
  });

  it('leaves out of a map locked at zoom 13 the keys it can never draw, and the satellite views note with them', () => {
    const reachable = reachableLayerKeys(keys, ceilings, { thresholds: THRESHOLDS, minZoom: 13 });
    for (const key of ['reference.airports', 'rings', 'daynight', 'weather.goes', 'weather.imerg']) {
      expect(keys, key).toContain(key);
      expect(reachable, key).not.toContain(key);
    }
    // What still draws there stays: the traffic, the centrelines, the navaids (up to the polygons) and the wind.
    for (const key of ['traffic.aviam', 'traffic.other', 'centrelines', 'navaids', 'weather.wind']) {
      expect(reachable, key).toContain(key);
    }
  });

  it('keeps every key on a map without a lowest zoom, or while its thresholds are not known', () => {
    expect(reachableLayerKeys(keys, ceilings, { thresholds: THRESHOLDS, minZoom: null })).toBe(keys);
    expect(reachableLayerKeys(keys, ceilings, { thresholds: null, minZoom: 13 })).toBe(keys);
    // A lowest zoom under every threshold keeps them all too, as the same list.
    expect(reachableLayerKeys(keys, ceilings, { thresholds: THRESHOLDS, minZoom: 3 })).toBe(keys);
  });
});

// Capas en la cuenta (10 December 2026): the account's document and its pure rules (core/mapLayerPreferences.js keeps it).
describe('the layers kept in the account', () => {
  const set = (scope, key, on, screen) => ({ kind: 'set', scope, key, on, ...(scope === 'screen' ? { screen } : {}) });
  const reset = (scope, screen) => ({ kind: 'reset', scope, ...(scope === 'screen' ? { screen } : {}) });
  const apply = (...operations) => operations.reduce((doc, op) => applyLayerOperation(doc, op), EMPTY_LAYER_DOCUMENT);

  it('follows the rules of the API client: the four screens, the keys and their limits', () => {
    expect(ACCOUNT_LAYER_SCREENS).toEqual([...OCC_MAP_LAYER_SCREENS]);
    expect(ACCOUNT_LAYER_SCREENS.every(screen => Object.values(MAP_LAYER_SCREENS).includes(screen))).toBe(true);
    expect(MAP_LAYER_SCREENS.map).toBe('mapa');
    expect(ACCOUNT_LAYER_SCREENS).not.toContain(MAP_LAYER_SCREENS.map);
    expect(LAYER_KEY_MAX_LENGTH).toBe(OCC_MAP_LAYER_KEY_MAX_LENGTH);
    // Every key of the menu fits in one scope, and the client and the API agree on each key.
    expect(LAYER_KEYS.length).toBeLessThanOrEqual(OCC_MAP_LAYER_MAX_PER_SCOPE);
    const samples = [...LAYER_KEYS, 'traffic.future', 'a.b.c.d', 'a1.b2', 'x'.repeat(40), 'x'.repeat(41), 'a.b.c.d.e',
      'Weather.radar', 'weather..radar', '.route', 'route.', '1route', 'weather-radar', 'weather_radar', '', ' route',
      'á', null, 42];
    for (const sample of samples) expect(isLayerKey(sample), String(sample)).toBe(isOccMapLayerKey(sample));
    for (const key of LAYER_KEYS) expect(isLayerKey(key), key).toBe(true);
    // A person chooses every key of the menu but the locked one.
    expect(LAYER_KEYS.filter(isChosenLayerKey)).toEqual(LAYER_KEYS.filter(key => !LOCKED_LAYERS.includes(key)));
    expect(isChosenLayerKey('traffic.future')).toBe(false);
  });

  it('keeps one document as the API does: valid keys with a boolean, sorted, empty scopes left out', () => {
    expect(cleanLayerDocument(null)).toBe(EMPTY_LAYER_DOCUMENT);
    expect(cleanLayerDocument({ general: { rings: 'no' }, screens: { panorama: {} } })).toBe(EMPTY_LAYER_DOCUMENT);
    const doc = cleanLayerDocument({
      general: { route: false, rings: true, 'traffic.future': true, 'Bad Key': true },
      screens: { posiciones: { navaids: false }, mapa: { rings: false }, panorama: { 'weather.radar': true }, monitoreo: [] },
    });
    // A key of a newer web is kept; a screen the account does not keep is dropped.
    expect(doc).toEqual({ general: { rings: true, route: false, 'traffic.future': true },
      screens: { panorama: { 'weather.radar': true }, posiciones: { navaids: false } } });
    expect(Object.keys(doc.general)).toEqual(['rings', 'route', 'traffic.future']);
    expect(Object.keys(doc.screens)).toEqual(['panorama', 'posiciones']);
    expect(sameLayerDocument(doc, { screens: { posiciones: { navaids: false }, panorama: { 'weather.radar': true } },
      general: { 'traffic.future': true, route: false, rings: true } })).toBe(true);
    expect(withoutUnknownLayerKeys(doc)).toEqual({ general: { rings: true, route: false },
      screens: { panorama: { 'weather.radar': true }, posiciones: { navaids: false } } });
  });

  it("applies the screen's own choice, else the general one, else the view's default, whatever the view", () => {
    const doc = apply(set('general', 'rings', false), set('screen', 'rings', true, 'panorama'),
      set('screen', 'route', true, 'panorama'), set('general', 'weather.radar', true));
    expect(layerChoicesOf(doc, 'panorama')).toEqual({ route: true, rings: true, 'weather.radar': true });
    expect(layerOriginsOf(doc, 'panorama')).toEqual({ route: 'screen', rings: 'screen', 'weather.radar': 'general' });
    expect(layerChoicesOf(doc, 'monitoreo')).toEqual({ rings: false, 'weather.radar': true });
    expect(layerOriginsOf(doc, 'monitoreo')).toEqual({ rings: 'general', 'weather.radar': 'general' });
    // A choice equal to a view's default is kept as chosen (the route is on by default): no view ever undoes it.
    expect(doc.screens.panorama).toEqual({ rings: true, route: true });
    // The view gives only the defaults of the keys nobody chose: the rings stay off in every view of Monitoreo.
    for (const view of ['world', 'region', 'approach', 'airfield', 'ramp', 'rd']) {
      expect(resolveLayers(view, layerChoicesOf(doc, 'monitoreo')).rings, view).toBe(false);
      expect(resolveLayers(view, layerChoicesOf(doc, 'monitoreo'))['traffic.aviam'], view).toBe(true);
    }
    // Keys a person cannot choose here are not applied (a newer web's, the locked one).
    const kept = cleanLayerDocument({ general: { 'traffic.future': true, 'traffic.aviam': false }, screens: {} });
    expect(layerChoicesOf(kept, 'panorama')).toEqual({});
  });

  it('a general choice clears the screens of that key; «Restablecer» empties a screen, or everything', () => {
    let doc = apply(set('screen', 'rings', true, 'panorama'), set('screen', 'rings', false, 'monitoreo'),
      set('screen', 'navaids', true, 'monitoreo'));
    doc = applyLayerOperation(doc, set('general', 'rings', false));
    expect(doc).toEqual({ general: { rings: false }, screens: { monitoreo: { navaids: true } } });
    expect(layerChoicesOf(doc, 'panorama')).toEqual({ rings: false });
    const screenReset = applyLayerOperation(doc, reset('screen', 'monitoreo'));
    expect(screenReset).toEqual({ general: { rings: false }, screens: {} });
    expect(applyLayerOperation(doc, reset('general'))).toBe(EMPTY_LAYER_DOCUMENT);
    // A locked key, an unknown one, a screen the account does not keep or a malformed choice change nothing.
    for (const op of [set('general', 'traffic.aviam', false), set('general', 'traffic.future', true),
      set('screen', 'rings', true, 'mapa'), set('general', 'rings', 'yes'), { kind: 'flip', scope: 'general' }, null]) {
      expect(applyLayerOperation(doc, op), JSON.stringify(op)).toEqual(doc);
    }
    // Another set of screens (a screen kept in memory only) takes its own choices.
    expect(applyLayerOperation(EMPTY_LAYER_DOCUMENT, set('screen', 'rings', false, 'mapa'), ['mapa']))
      .toEqual({ general: {}, screens: { mapa: { rings: false } } });
  });

  it("carries the browser's choices of before over: the opening view, else what every view agrees on, and the weather", () => {
    expect(LEGACY_OPENING_VIEWS).toEqual({ panorama: 'region', monitoreo: null, posiciones: 'airfield',
      planificacion: 'ramp' });
    const doc = legacyLayerDocument({
      hasViews: true,
      views: {
        // Panorama opened in Región: its value wins; the other views agree on the labels, not on the navaids.
        panorama: { region: { rings: false }, approach: { rings: true, 'traffic.labels': true, navaids: true },
          airfield: { 'traffic.labels': true, navaids: false, 'weather.radar': true, 'traffic.aviam': false } },
        // Monitoreo kept nothing of its own framing; the views it kept agree on the route.
        monitoreo: { region: { route: false }, world: { route: false }, moon: { route: true } },
        posiciones: 'not an object',
      },
      weather: { panorama: ['weather.radar', 'route'], posiciones: { 'weather.wind': true, 'weather.goes': false } },
      // Ignored: the screens already kept their own (the browser ran CN-64).
      general: { centrelines: true },
    });
    expect(doc).toEqual({ general: {}, screens: {
      monitoreo: { route: false },
      panorama: { rings: false, 'traffic.labels': true, 'weather.radar': true },
      posiciones: { 'weather.wind': true },
    } });
    // A browser that never ran CN-64: its single entry becomes the general set, without the weather keys.
    expect(legacyLayerDocument({ general: { centrelines: true, 'weather.goes': true, 'traffic.aviam': false } }))
      .toEqual({ general: { centrelines: true }, screens: {} });
    expect(legacyLayerDocument()).toBe(EMPTY_LAYER_DOCUMENT);
    expect(WEATHER_V1_STORAGE_PREFIX).toBe('elevant-occ-map-weather:v1:');
    expect(LAYERS_STORAGE_PREFIX).toBe('elevant-occ-map-layers:v2:');
  });
});
