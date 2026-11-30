import { createPropertyExpression, expression, latest } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it, vi } from 'vitest';
import { buildOccStyle } from '../style/occStyle';
import { flightRoutesOverlay } from '../style/flightRouteLayers';
import { referenceOverlay } from '../style/referenceLayers';
import { routesOverlay } from '../style/routeLayers';
import { trafficOverlay } from '../traffic/trafficLayers';
import { regionalOverlay, weatherOverlay } from '../traffic/weatherLayers';
import {
  WARMUP_FRAMES, WARMUP_LAYER_PREFIX, WARMUP_OPACITY, WARMUP_SOURCE_ID, drawsMercator, paintBinding, programSignature,
  startProgramWarmup, warmupFeatures, warmupLayers, warmupProperties,
} from './programWarmup';

// SEG-05 (QA-SEGUIR3D, 2026-11-29): MapLibre's programs drawn once each, unseen, when the map is idle, so a zoom to the
// ramp, the sky or «Seguir en 3D» links none on its first frame. The signatures, the layers and the features are pure;
// the driver runs on a map of its own that draws a frame when asked.

describe('the signature of a layer\'s programs', () => {
  it('tells a uniform from an attribute and from an attribute interpolated by zoom', () => {
    expect(paintBinding('line-width', 2)).toBe('u');
    expect(paintBinding('line-width', ['interpolate', ['linear'], ['zoom'], 10, 1, 18, 4])).toBe('u');
    expect(paintBinding('line-color', ['get', 'colour'])).toBe('a');
    expect(paintBinding('line-color', ['match', ['get', 'kind'], 'a', '#000', '#fff'])).toBe('a');
    expect(paintBinding('line-width', ['interpolate', ['linear'], ['zoom'], 10, ['get', 'w'], 18, 4])).toBe('z');
    expect(paintBinding('fill-opacity', ['case', ['boolean', ['feature-state', 'hover'], false], 1, 0.5])).toBe('a');
    // A literal holds no expression; a get of an object's key reads no feature.
    expect(paintBinding('line-dasharray', ['literal', [2, 2]])).toBe('u');
    expect(paintBinding('line-color', ['get', 'k', ['literal', { k: '#fff' }]])).toBe('u');
    // A cross-faded property reading data is an attribute whatever the zoom.
    expect(paintBinding('line-dasharray', ['interpolate', ['linear'], ['zoom'], 10, ['get', 'd'], 18, ['get', 'e']])).toBe('a');
    // Legacy functions.
    expect(paintBinding('line-width', { stops: [[10, 1], [18, 4]] })).toBe('u');
    expect(paintBinding('line-color', { property: 'c', type: 'categorical', stops: [['a', '#000']] })).toBe('a');
    expect(paintBinding('line-width', { property: 'w', stops: [[{ zoom: 10, value: 1 }, 1]] })).toBe('z');
  });

  it('is the same for layers drawn with the same programs, and differs where a program does', () => {
    const line = (paint, extra = {}) => programSignature({ id: 'x', type: 'line', source: 's', paint, ...extra });
    // A constant and a zoom function are both uniforms; the filter, the zoom range and the layout change nothing.
    expect(line({ 'line-width': 2, 'line-color': '#fff' }))
      .toBe(line({ 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 18, 4] }, {
        minzoom: 15, filter: ['==', 'a', 1], layout: { 'line-cap': 'round' } }));
    expect(line({ 'line-color': ['get', 'c'] })).not.toBe(line({ 'line-color': '#fff' }));
    expect(line({ 'line-color': ['get', 'c'] })).not.toBe(line({ 'line-width': ['get', 'c'] }));
    expect(line({ 'line-dasharray': [2, 2] })).not.toBe(line({}));
    expect(line({ 'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, '#000', 1, '#fff'] }))
      .not.toBe(line({}));
    const fill = paint => programSignature({ id: 'f', type: 'fill', source: 's', paint });
    expect(fill({ 'fill-antialias': false })).not.toBe(fill({}));
    expect(fill({ 'fill-color': ['get', 'c'] })).not.toBe(fill({}));
    expect(programSignature({ id: 's', type: 'symbol', source: 's' })).toBeNull();
    expect(programSignature({ id: 'b', type: 'background' })).toBeNull();
  });
});

describe('the warm-up\'s layers and features', () => {
  it('copies one layer per signature, near-transparent, drawn at any zoom and on the warm-up\'s source', () => {
    const styleLayers = [
      { id: 'bg', type: 'background', paint: { 'background-color': '#000' } },
      { id: 'a', type: 'fill', source: 'x', 'source-layer': 'y', minzoom: 16, filter: ['==', 'k', 1],
        paint: { 'fill-color': ['get', 'c'], 'fill-opacity': 0.8 } },
      { id: 'b', type: 'fill', source: 'z', paint: { 'fill-color': ['get', 'd'], 'fill-opacity': 0.3 } },
      { id: 'c', type: 'line', source: 'x', layout: { visibility: 'none', 'line-cap': 'round' },
        paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0, 18, 3], 'line-opacity': ['get', 'o'] } },
      { id: 'd', type: 'symbol', source: 'x', layout: { 'text-field': 'x' } },
      { id: 'e', type: 'fill-extrusion', source: 'x', paint: { 'fill-extrusion-height': ['get', 'h'],
        'fill-extrusion-opacity': 1 } },
    ];
    const layers = warmupLayers(styleLayers);
    expect(layers.map(layer => layer.type)).toEqual(['fill', 'line', 'fill-extrusion']);
    const [fill, line, extrusion] = layers;
    expect(fill).toMatchObject({ id: `${WARMUP_LAYER_PREFIX}0`, source: WARMUP_SOURCE_ID,
      filter: ['==', ['geometry-type'], 'Polygon'], layout: { visibility: 'visible' } });
    expect(fill).not.toHaveProperty('minzoom');
    expect(fill).not.toHaveProperty('source-layer');
    // The data-driven paint as it is (its program reads it), the constant opacity unseen (still a uniform).
    expect(fill.paint).toEqual({ 'fill-color': ['get', 'c'], 'fill-opacity': WARMUP_OPACITY });
    // A width of 0 at the zoom would skip the line: a width of 1 (a uniform as before); its data opacity stays.
    expect(line.paint).toEqual({ 'line-width': 1, 'line-opacity': ['get', 'o'] });
    expect(line.layout).toEqual({ visibility: 'visible', 'line-cap': 'butt' });
    expect(extrusion.paint['fill-extrusion-opacity']).toBe(WARMUP_OPACITY);
    for (const layer of layers) expect(programSignature(layer)).toBe(layer.metadata['occ:warmup']);
    // The source layers are left as they were.
    expect(styleLayers[1].paint['fill-opacity']).toBe(0.8);
  });

  it('covers every program of the OCC style with fewer layers than it has', () => {
    const style = buildOccStyle({ basemap: true });
    const layers = warmupLayers(style.layers);
    const kinds = style.layers.filter(layer => programSignature(layer) !== null);
    expect(layers.length).toBeGreaterThan(0);
    expect(layers.length).toBeLessThan(kinds.length);
    expect(new Set(layers.map(layer => layer.metadata['occ:warmup'])))
      .toEqual(new Set(kinds.map(layer => programSignature(layer))));
  });

  it('puts a speck of a polygon, a line and a point at the centre, large enough for the tiles to keep', () => {
    const { features } = warmupFeatures([-70.6, 18.5], 17.4);
    expect(features.map(feature => feature.geometry.type)).toEqual(['Polygon', 'LineString', 'Point']);
    const ring = features[0].geometry.coordinates[0];
    const widthDeg = ring[1][0] - ring[0][0];
    // At zoom 17, 0.4 px or 6 tile units, whichever is larger, and never a whole pixel.
    const pxDeg = 360 / (512 * 2 ** 17);
    expect(widthDeg).toBeGreaterThanOrEqual(0.4 * pxDeg - 1e-12);
    expect(widthDeg).toBeGreaterThanOrEqual((6 / 8192) * (360 / 2 ** 17) - 1e-12);
    expect(widthDeg).toBeLessThan(pxDeg);
    expect(features[2].geometry.coordinates).toEqual([-70.6, 18.5]);
  });

  it('gives its features the properties the copied rules read, so MapLibre warns of none (QA of 2026-11-29)', () => {
    // «layers[occ-program-warmup:6].paint.line-width[2]: Expected value to be of type number, but found null»: the
    // routes' width interpolates «flights», which the warm-up's features did not carry.
    const overlays = [];
    for (const overlay of [routesOverlay(), flightRoutesOverlay(), referenceOverlay(), trafficOverlay(), weatherOverlay(),
      regionalOverlay()]) {
      const taken = new Set(overlays.flatMap(each => Object.keys(each.sources ?? {})));
      if (!Object.keys(overlay.sources ?? {}).some(id => taken.has(id))) overlays.push(overlay);
    }
    const style = buildOccStyle({ basemap: true, overlays });
    const layers = warmupLayers(style.layers);
    const properties = warmupProperties(layers);
    expect(properties.flights).toBe(1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const feature of warmupFeatures([-70.6, 18.5], 9, properties).features) {
        const type = { Point: 1, LineString: 2, Polygon: 3 }[feature.geometry.type];
        for (const layer of layers) {
          for (const [name, value] of Object.entries(layer.paint ?? {})) {
            const spec = latest[`paint_${layer.type}`]?.[name];
            if (!spec || name.endsWith('-transition') || !expression.isExpression(value)) continue;
            const parsed = createPropertyExpression(value, `layers.${layer.id}.paint.${name}`, spec);
            expect(parsed.result, `${layer.id} ${name}`).toBe('success');
            parsed.value.evaluate({ zoom: 9 }, { type, properties: feature.properties }, {});
          }
        }
      }
      expect(warn.mock.calls.map(call => String(call[0]))).toEqual([]);
    } finally {
      warn.mockRestore();
    }
    // Without them the route's width warns as on the VPS: the test sees the failure it guards against.
    const bare = layers.find(layer => JSON.stringify(layer.paint?.['line-width'] ?? null).includes('"flights"'));
    expect(bare).toBeDefined();
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      createPropertyExpression(bare.paint['line-width'], 'w', latest.paint_line['line-width'])
        .value.evaluate({ zoom: 9 }, { type: 2, properties: {} }, {});
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

// A map that draws a frame (its `render` event) each time a test calls frame(), with a source that loads when told.
function fakeMap({ projection = 'mercator' } = {}) {
  const listeners = new Map();
  const layers = [];
  const sources = new Map();
  const map = {
    style: { projection: { shaderVariantName: projection } },
    moving: false,
    loaded: true,
    sky: undefined,
    calls: [],
    repaints: 0,
    on(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    off(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    listenerCount: type => listeners.get(type)?.size ?? 0,
    isMoving: () => map.moving,
    isSourceLoaded: id => sources.has(id) && map.loaded,
    triggerRepaint() {
      map.repaints += 1;
    },
    getCenter: () => ({ lng: -70.6, lat: 18.5 }),
    getZoom: () => 17,
    getBounds: () => ({ contains: () => true }),
    addSource(id, spec) {
      map.calls.push(['addSource', id]);
      sources.set(id, { spec, setData: vi.fn() });
    },
    getSource: id => sources.get(id),
    removeSource(id) {
      map.calls.push(['removeSource', id]);
      sources.delete(id);
    },
    addLayer(layer, beforeId) {
      map.calls.push(['addLayer', layer.id, beforeId]);
      layers.push(layer);
    },
    getLayer: id => layers.find(layer => layer.id === id),
    removeLayer(id) {
      map.calls.push(['removeLayer', id]);
      layers.splice(layers.findIndex(layer => layer.id === id), 1);
    },
    setSky(sky) {
      map.calls.push(['setSky', sky === undefined ? 'none' : 'sky']);
      map.sky = sky;
    },
    layers,
    sources,
    frame() {
      for (const listener of [...(listeners.get('render') ?? [])]) listener();
    },
  };
  return map;
}

function idleQueue() {
  const tasks = [];
  const schedule = vi.fn(task => {
    tasks.push(task);
    return () => {
      const index = tasks.indexOf(task);
      if (index >= 0) tasks.splice(index, 1);
    };
  });
  const run = () => {
    for (const task of tasks.splice(0)) task();
  };
  return { schedule, run, tasks };
}

const STYLE_LAYERS = [
  { id: 'bg', type: 'background' },
  { id: 'fill', type: 'fill', source: 'x', paint: { 'fill-color': ['get', 'c'] } },
  { id: 'dash', type: 'line', source: 'x', paint: { 'line-dasharray': [2, 2] } },
  { id: 'cube', type: 'fill-extrusion', source: 'x', paint: { 'fill-extrusion-height': ['get', 'h'] } },
];

describe('the warm-up driver', () => {
  it('draws one layer per idle step for two frames once its source has loaded, then the sky, then cleans up', () => {
    const map = fakeMap();
    const idle = idleQueue();
    let skySet = false;
    const onDone = vi.fn();
    const warmup = startProgramWarmup(map, { styleLayers: STYLE_LAYERS, beforeId: 'fill', schedule: idle.schedule,
      sky: { spec: { 'sky-color': '#000' }, isSet: () => skySet }, onDone });
    expect(warmup.state()).toBe('running');
    // Nothing before the page is idle.
    expect(map.calls).toEqual([]);
    idle.run();
    expect(map.calls).toEqual([['addSource', WARMUP_SOURCE_ID], ['addLayer', `${WARMUP_LAYER_PREFIX}0`, 'fill']]);
    expect(map.sources.get(WARMUP_SOURCE_ID).spec).toMatchObject({ type: 'geojson', tolerance: 0, lineMetrics: true });
    // The source still loading: no frame counts.
    map.loaded = false;
    map.frame();
    map.frame();
    expect(map.layers).toHaveLength(1);
    map.loaded = true;
    for (let frame = 0; frame < WARMUP_FRAMES; frame += 1) map.frame();
    expect(map.layers).toHaveLength(0);
    // The next layer at the next idle step; a 3D layer goes on top.
    expect(idle.tasks).toHaveLength(1);
    idle.run();
    for (let frame = 0; frame < WARMUP_FRAMES; frame += 1) map.frame();
    idle.run();
    expect(map.calls.filter(([call]) => call === 'addLayer').map(([, id, before]) => [id, before])).toEqual([
      [`${WARMUP_LAYER_PREFIX}0`, 'fill'], [`${WARMUP_LAYER_PREFIX}1`, 'fill'], [`${WARMUP_LAYER_PREFIX}2`, undefined],
    ]);
    for (let frame = 0; frame < WARMUP_FRAMES; frame += 1) map.frame();
    // The sky for two frames, then none again.
    idle.run();
    expect(map.sky).toEqual({ 'sky-color': '#000' });
    for (let frame = 0; frame < WARMUP_FRAMES; frame += 1) map.frame();
    expect(map.sky).toBeUndefined();
    idle.run();
    expect(warmup.state()).toBe('done');
    expect(onDone).toHaveBeenCalledWith('done');
    expect(map.sources.size).toBe(0);
    expect(map.listenerCount('render')).toBe(0);
    expect(map.repaints).toBeGreaterThan(0);
  });

  it('says whether a step is on the map, for the globe’s warm-up (integration, 2026-11-29)', () => {
    const map = fakeMap();
    const idle = idleQueue();
    const warmup = startProgramWarmup(map, { styleLayers: STYLE_LAYERS.slice(0, 2), schedule: idle.schedule });
    expect(warmup.drawing()).toBe(false);
    idle.run();
    expect(warmup.drawing()).toBe(true);
    for (let frame = 0; frame < WARMUP_FRAMES; frame += 1) map.frame();
    expect(warmup.drawing()).toBe(false);
    idle.run();
    expect(warmup.state()).toBe('done');
    expect(warmup.drawing()).toBe(false);
    expect(startProgramWarmup({}, {}).drawing()).toBe(false);
  });

  it('never takes away a sky the map set meanwhile, and leaves one already set alone', () => {
    const map = fakeMap();
    const idle = idleQueue();
    let skySet = false;
    startProgramWarmup(map, { styleLayers: [], schedule: idle.schedule,
      sky: { spec: { 'sky-color': '#000' }, isSet: () => skySet } });
    idle.run();
    expect(map.sky).toEqual({ 'sky-color': '#000' });
    // «Seguir en 3D» sets the map's own sky before the step ends.
    skySet = true;
    map.frame();
    map.frame();
    expect(map.calls).toEqual([['setSky', 'sky']]);

    const shown = fakeMap();
    const second = idleQueue();
    startProgramWarmup(shown, { styleLayers: [], schedule: second.schedule,
      sky: { spec: { 'sky-color': '#000' }, isSet: () => true } });
    second.run();
    shown.frame();
    shown.frame();
    second.run();
    expect(shown.calls).toEqual([]);
  });

  it('waits while the map moves, and gives a step up after its timeout', () => {
    const map = fakeMap();
    const idle = idleQueue();
    let time = 0;
    startProgramWarmup(map, { styleLayers: STYLE_LAYERS.slice(0, 2), schedule: idle.schedule, now: () => time,
      stepTimeoutMs: 100 });
    map.moving = true;
    idle.run();
    idle.run();
    expect(map.calls).toEqual([]);
    map.moving = false;
    idle.run();
    expect(map.layers).toHaveLength(1);
    // The source never loads: after its timeout the step ends.
    map.loaded = false;
    time = 150;
    map.frame();
    expect(map.layers).toHaveLength(0);
  });

  it('cancels at once: its layer and its source go, and no step runs after', () => {
    const map = fakeMap();
    const idle = idleQueue();
    const onDone = vi.fn();
    const warmup = startProgramWarmup(map, { styleLayers: STYLE_LAYERS, schedule: idle.schedule, onDone });
    idle.run();
    expect(map.layers).toHaveLength(1);
    warmup.cancel();
    expect(warmup.state()).toBe('cancelled');
    expect(onDone).toHaveBeenCalledWith('cancelled');
    expect(map.layers).toHaveLength(0);
    expect(map.sources.size).toBe(0);
    expect(idle.tasks).toHaveLength(0);
    expect(map.listenerCount('render')).toBe(0);
    map.frame();
    idle.run();
    expect(map.calls.filter(([call]) => call === 'addLayer')).toHaveLength(1);
    // Cancelled twice, nothing more happens.
    warmup.cancel();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('does nothing on the globe, nor on a map without what it needs', () => {
    expect(drawsMercator(fakeMap())).toBe(true);
    expect(drawsMercator(fakeMap({ projection: 'globe' }))).toBe(false);
    expect(drawsMercator({ getProjection: () => ({ type: 'globe' }) })).toBe(false);
    expect(drawsMercator({ getProjection: () => ({ type: 'mercator' }) })).toBe(true);
    const idle = idleQueue();
    const globe = fakeMap({ projection: 'globe' });
    expect(startProgramWarmup(globe, { styleLayers: STYLE_LAYERS, schedule: idle.schedule }).state()).toBe('skipped');
    const { isSourceLoaded: _loaded, ...bare } = fakeMap();
    expect(startProgramWarmup(bare, { styleLayers: STYLE_LAYERS, schedule: idle.schedule }).state()).toBe('skipped');
    expect(startProgramWarmup(fakeMap(), { styleLayers: [], schedule: idle.schedule }).state()).toBe('skipped');
    expect(idle.schedule).not.toHaveBeenCalled();
  });
});
