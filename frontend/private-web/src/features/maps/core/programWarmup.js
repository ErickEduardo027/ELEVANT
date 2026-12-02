// SEG-05 (QA-SEGUIR3D, 2026-11-29): MapLibre's own programs, compiled ahead. MapLibre 6.16 links a WebGL program the
// first time a frame draws a layer with it, synchronously, inside that frame: «Seguir en 3D» from Panorama in 2D flew
// down to the ramp and, on reaching it, linked five at once (fill 60, fillOutline 93, line 129 and 113, lineSDF 98 ms:
// the airfield's data-driven layers, drawn only from their zoom up), and the first sky on top. So, once the style is
// ready and the page idle, the map draws each kind of program its style will need once, unseen: one representative
// layer per program (programSignature), on a source of its own holding a speck of a polygon, a line and a point at
// the centre of the map, near-transparent and under every other layer, drawn for two frames and taken away, one
// layer per idle step; then the sky (core/mapSky.js) for two frames when the map shows none. The programs stay in
// MapLibre's cache (ProgramCache: name + ProgramConfiguration.cacheKey + projection variant + terrain), so the
// follow, a zoom to the ramp or the sky later link nothing.
//
// - What decides a program (MapLibre 6.16, maplibre-gl-dev.mjs: ProgramConfiguration and the draw_* functions): the
//   layer's type, its pattern, dash array or gradient (linePattern, lineSDF, lineGradient…; fill-antialias adds
//   fillOutline), and for every data-driven paint property whether its value is a uniform (a constant or a zoom
//   function: u_), an attribute (data: a_) or an attribute interpolated by zoom (data and zoom: z_; a cross-faded one,
//   a dash array or a pattern, is a_ either way). The filter, the zoom range and the layout change no program.
// - Only the programs of the projection the map draws now: on Monitoreo's globe MapLibre draws the globe variants, and
//   those are not the Mercator ones the close-up uses; there the warm-up does nothing (known limit, ADR-0043 note of
//   2026-11-29). Symbols (their glyphs and placement) are not warmed: their programs were not among the slow ones.
// - Nothing runs without what it needs (`isSourceLoaded`, `triggerRepaint`): the tests' fake maps add nothing.

/** The layer types warmed: those whose programs a zoom or a tilt brings in. */
export const WARMUP_LAYER_TYPES = Object.freeze(['fill', 'line', 'fill-extrusion', 'circle']);
/** The warm-up's own source and the prefix of its layers' ids. */
export const WARMUP_SOURCE_ID = 'occ-program-warmup';
export const WARMUP_LAYER_PREFIX = 'occ-program-warmup:';
/** A step that has not drawn its layer twice by then gives up and the next one starts. */
export const WARMUP_STEP_TIMEOUT_MS = 3_000;
/** The opacity of a warm-up layer: drawn (MapLibre skips a layer at 0), never seen. */
export const WARMUP_OPACITY = 0.01;
/** The frames each step waits for once its source has loaded. */
export const WARMUP_FRAMES = 2;

const CROSS_FADED = new Set(['line-dasharray', 'line-pattern', 'fill-pattern', 'fill-extrusion-pattern']);
const DATA_OPERATORS = new Set(['properties', 'feature-state', 'geometry-type', 'id', 'accumulated']);
// The opacities and widths that would skip a layer at 0, and the value that keeps it drawn and unseen.
const DRAWN_VALUES = Object.freeze({
  fill: Object.freeze({ 'fill-opacity': WARMUP_OPACITY }),
  line: Object.freeze({ 'line-opacity': WARMUP_OPACITY, 'line-width': 1 }),
  circle: Object.freeze({ 'circle-opacity': WARMUP_OPACITY, 'circle-stroke-opacity': WARMUP_OPACITY }),
  'fill-extrusion': Object.freeze({ 'fill-extrusion-opacity': WARMUP_OPACITY }),
});
const GEOMETRY_OF = Object.freeze({ fill: 'Polygon', 'fill-extrusion': 'Polygon', line: 'LineString', circle: 'Point' });

// What an expression (or a legacy function) reads: the zoom, the feature's data.
function reads(value, found = { zoom: false, data: false }) {
  if (Array.isArray(value)) {
    const [head] = value;
    if (head === 'literal') return found;
    if (head === 'zoom') found.zoom = true;
    if ((head === 'get' || head === 'has') && value.length === 2) found.data = true;
    if (DATA_OPERATORS.has(head)) found.data = true;
    for (const item of value.slice(1)) reads(item, found);
    return found;
  }
  if (value !== null && typeof value === 'object' && Array.isArray(value.stops)) {
    if (typeof value.property === 'string') found.data = true;
    const first = value.stops[0]?.[0];
    if (first !== null && typeof first === 'object') {
      found.zoom = true;
      found.data = true;
    } else if (typeof value.property !== 'string') {
      found.zoom = true;
    }
  }
  return found;
}

/**
 * How MapLibre binds a paint property's value in a program: 'u' a uniform (a constant, or a function of the zoom
 * only), 'a' an attribute (it reads the feature's data; a cross-faded property's always), 'z' an attribute
 * interpolated by zoom (data and zoom).
 */
export function paintBinding(property, value) {
  const { zoom, data } = reads(value);
  if (!data) return 'u';
  if (CROSS_FADED.has(property) || !zoom) return 'a';
  return 'z';
}

/**
 * The signature of the programs a style layer draws with (fill, line, fill-extrusion and circle; null for any other
 * type): its type, the flags that choose its program and the data-driven paint properties with their binding, so
 * two layers of one signature use the same programs.
 */
export function programSignature(layer) {
  if (!WARMUP_LAYER_TYPES.includes(layer?.type)) return null;
  const paint = layer.paint ?? {};
  const flags = [];
  if (layer.type === 'fill') {
    if (paint['fill-pattern'] != null) flags.push('pattern');
    if (paint['fill-antialias'] !== false) flags.push('outline');
    if (paint['fill-outline-color'] != null) flags.push('outline-colour');
  } else if (layer.type === 'line') {
    if (paint['line-pattern'] != null) flags.push('pattern');
    if (paint['line-dasharray'] != null) flags.push('dash');
    if (paint['line-gradient'] != null) flags.push('gradient');
  } else if (layer.type === 'fill-extrusion' && paint['fill-extrusion-pattern'] != null) {
    flags.push('pattern');
  }
  const layerOpacity = paint[`${layer.type}-layer-opacity`];
  if (layerOpacity != null && layerOpacity !== 1) flags.push('layer-opacity');
  const bindings = Object.entries(paint)
    .filter(([property]) => !property.endsWith('-transition'))
    .map(([property, value]) => [property, paintBinding(property, value)])
    .filter(([, binding]) => binding !== 'u')
    .map(([property, binding]) => `${binding}_${property}`)
    .sort();
  return [layer.type, flags.join('+'), bindings.join(',')].join('|');
}

/**
 * The warm-up's layers for `styleLayers` (style layer objects, in order): one per program signature, its first layer
 * copied with the same paint but for the opacities and widths that are constant or follow the zoom (they would hide
 * it, and stay uniforms: WARMUP_OPACITY and a width of 1), on `sourceId`, without its zoom range, filter or
 * source-layer, drawing only its geometry's kind, visible. Ids `${WARMUP_LAYER_PREFIX}${index}`.
 */
export function warmupLayers(styleLayers = [], sourceId = WARMUP_SOURCE_ID) {
  const seen = new Set();
  const layers = [];
  for (const layer of Array.isArray(styleLayers) ? styleLayers : []) {
    const signature = programSignature(layer);
    if (signature === null || seen.has(signature)) continue;
    seen.add(signature);
    const paint = structuredClone(layer.paint ?? {});
    for (const [property, value] of Object.entries(DRAWN_VALUES[layer.type])) {
      if (paintBinding(property, paint[property]) === 'u') paint[property] = value;
    }
    const layout = { ...(layer.layout ?? {}), visibility: 'visible' };
    if (layer.type === 'line') layout['line-cap'] = 'butt';
    layers.push({
      id: `${WARMUP_LAYER_PREFIX}${layers.length}`,
      type: layer.type,
      source: sourceId,
      filter: ['==', ['geometry-type'], GEOMETRY_OF[layer.type]],
      layout,
      paint,
      metadata: { 'occ:warmup': signature },
    });
  }
  return layers;
}

// QA of confirmation (2026-11-29, «layers[occ-program-warmup:6].paint.line-width[2]: Expected value to be of type
// number, but found null»): the warm-up's features carried no properties, so a copied rule that reads one where a
// number is due (the routes' width, an interpolation of «flights») failed on them and MapLibre warned on every map of
// Panorama. The features now carry a value of the right kind for each property the warm-up's layers read; the paint is
// still the layer's own, so its programs are the same.
const NUMERIC_OPERATORS = new Set(['+', '-', '*', '/', '%', '^', 'min', 'max', 'abs', 'round', 'floor', 'ceil', 'sqrt',
  'ln', 'log10', 'log2', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'number', 'to-number']);
const COMPARISONS = new Set(['==', '!=', '<', '>', '<=', '>=']);
const SAMPLE_OF = Object.freeze({ number: 1, string: 'x', boolean: false, color: '#000000' });
const kindOf = value => {
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'boolean') return 'boolean';
  return null;
};
// The kind a paint property's value is: a colour, a number, or one this walk does not need to know.
function propertyKind(property) {
  if (property.endsWith('-color')) return 'color';
  if (/-(opacity|width|gap-width|offset|blur|radius|height|base|stroke-width|intensity|weight)$/.test(property)) {
    return 'number';
  }
  return null;
}

// Notes in `out` a sample value for each feature property `value` reads, of the kind its place in the expression wants.
function sampleReads(value, expected, out) {
  if (!Array.isArray(value)) return;
  const [head] = value;
  if (head === 'literal') return;
  if (head === 'get' && value.length === 2 && typeof value[1] === 'string') {
    if (!(value[1] in out) && expected in SAMPLE_OF) out[value[1]] = SAMPLE_OF[expected];
    return;
  }
  const walk = (item, kind = null) => sampleReads(item, kind, out);
  if (head === 'interpolate' || head === 'interpolate-hcl' || head === 'interpolate-lab') {
    walk(value[2], 'number');
    for (let i = 4; i < value.length; i += 2) walk(value[i], expected);
  } else if (head === 'step') {
    walk(value[1], 'number');
    for (let i = 2; i < value.length; i += 2) walk(value[i], expected);
  } else if (head === 'match') {
    // The input is of the labels' kind and takes the first label, a value the expression knows.
    const label = Array.isArray(value[2]) ? value[2][0] : value[2];
    const input = value[1];
    if (Array.isArray(input) && input[0] === 'get' && input.length === 2 && kindOf(label) !== null) {
      if (!(input[1] in out)) out[input[1]] = label;
    } else {
      walk(input, kindOf(label));
    }
    for (let i = 3; i < value.length; i += 2) walk(value[i], expected);
    walk(value.at(-1), expected);
  } else if (head === 'case') {
    for (let i = 1; i < value.length - 1; i += 2) {
      walk(value[i], 'boolean');
      walk(value[i + 1], expected);
    }
    walk(value.at(-1), expected);
  } else if (NUMERIC_OPERATORS.has(head)) {
    for (const item of value.slice(1)) walk(item, 'number');
  } else if (COMPARISONS.has(head)) {
    const kind = kindOf(value[1]) ?? kindOf(value[2]);
    walk(value[1], kind);
    walk(value[2], kind);
  } else if (head === 'to-string' || head === 'string' || head === 'concat') {
    for (const item of value.slice(1)) walk(item, 'string');
  } else if (head === '!' || head === 'all' || head === 'any' || head === 'boolean' || head === 'to-boolean') {
    for (const item of value.slice(1)) walk(item, 'boolean');
  } else if (head === 'coalesce') {
    for (const item of value.slice(1)) walk(item, expected);
  } else if (head === 'to-color') {
    for (const item of value.slice(1)) walk(item, 'color');
  } else {
    for (const item of value.slice(1)) walk(item);
  }
}

/**
 * The properties the warm-up's features carry for `layers` (warmupLayers): for each feature property their paint reads,
 * a value of the kind it is read as (a number for an interpolation's input or a width, a match's first label, a
 * colour…), so no copied rule fails on a missing property; the first reading of a property decides.
 */
export function warmupProperties(layers = []) {
  const out = {};
  for (const layer of Array.isArray(layers) ? layers : []) {
    for (const [property, value] of Object.entries(layer.paint ?? {})) {
      if (property.endsWith('-transition')) continue;
      sampleReads(value, propertyKind(property), out);
    }
  }
  return out;
}

/**
 * The warm-up's features at `center` ([lng, lat]) on a map at `zoom`: a square of about 0.4 px, its outline as a line
 * and its centre as a point; at least 6 units of the tiles of floor(zoom) across (8192 to a 512 px tile), so the
 * tiles keep it. A GeoJSON FeatureCollection whose features carry `properties` (warmupProperties: the values the
 * warm-up's layers read; none by default).
 */
export function warmupFeatures(center, zoom, properties = {}) {
  const [lng, lat] = center;
  const z = Math.max(0, Math.floor(Number.isFinite(zoom) ? zoom : 0));
  // Degrees of longitude per pixel at z (512 px tiles), and of latitude scaled by the latitude's cosine.
  const lngPerPx = 360 / (512 * 2 ** z);
  const half = Math.max(0.4 * lngPerPx, (6 / 8192) * (360 / 2 ** z)) / 2;
  const latHalf = half * Math.cos((lat * Math.PI) / 180);
  const ring = [[lng - half, lat - latHalf], [lng + half, lat - latHalf], [lng + half, lat + latHalf],
    [lng - half, lat + latHalf], [lng - half, lat - latHalf]];
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { ...properties }, geometry: { type: 'Polygon', coordinates: [ring] } },
      { type: 'Feature', properties: { ...properties }, geometry: { type: 'LineString', coordinates: ring.slice(0, 3) } },
      { type: 'Feature', properties: { ...properties }, geometry: { type: 'Point', coordinates: [lng, lat] } },
    ],
  };
}

// A task for when the page is idle (requestIdleCallback, else a timer): answers its cancel.
function scheduleIdle(task) {
  if (typeof globalThis.requestIdleCallback === 'function') {
    const handle = globalThis.requestIdleCallback(task, { timeout: 1_000 });
    return () => globalThis.cancelIdleCallback?.(handle);
  }
  const handle = setTimeout(task, 50);
  return () => clearTimeout(handle);
}

/** Whether `map` draws with MapLibre's Mercator programs now (not the globe's), as far as it says. */
export function drawsMercator(map) {
  const variant = map?.style?.projection?.shaderVariantName;
  if (typeof variant === 'string') return variant === 'mercator';
  const type = map?.getProjection?.()?.type;
  return type == null || type === 'mercator';
}

const NO_WARMUP = Object.freeze({ cancel() {}, state: () => 'skipped', drawing: () => false });

/**
 * Starts the warm-up of MapLibre's programs on `map` (a MapLibre Map whose style has loaded): `{ cancel(), state(),
 * drawing() }`, state 'running', 'done', 'cancelled' or 'skipped' (a map without what it needs, or drawing the globe),
 * and `drawing()` whether a step is on the map now (its layer or its sky drawn), so that the globe's warm-up
 * (globeProgramWarmup.js) neither notes the programs those frames ask for nor links one meanwhile.
 * - `styleLayers`: the style's layers (objects); `beforeId`: the layer the warm-up's go under (the first one drawn
 *   over the background), or undefined for the top (a fill-extrusion always goes on top);
 * - `sky`: `{ spec, isSet() }`, the sky to draw for two frames when `isSet()` says the map shows none (the map's own
 *   sky is never touched: one set meanwhile stays), or null;
 * - `schedule(task)` answers a cancel (requestIdleCallback by default), `now()` milliseconds, `stepTimeoutMs`;
 * - `onDone(state)` hears the end ('done' or 'cancelled').
 * One step per idle callback: the map not moving, the source at the map's centre, a layer added, two frames drawn
 * once the source has loaded, the layer taken away; the source goes at the end. A step that throws ends the warm-up.
 */
export function startProgramWarmup(map, {
  styleLayers = [], beforeId, sky = null, schedule = scheduleIdle, now = () => performance.now(),
  stepTimeoutMs = WARMUP_STEP_TIMEOUT_MS, onDone,
} = {}) {
  if (typeof map?.isSourceLoaded !== 'function' || typeof map.triggerRepaint !== 'function'
    || typeof map.addLayer !== 'function' || typeof map.on !== 'function' || !drawsMercator(map)) {
    return NO_WARMUP;
  }
  const layers = warmupLayers(styleLayers);
  const properties = warmupProperties(layers);
  const steps = layers.map(layer => ({ kind: 'layer', layer }));
  if (sky?.spec != null && typeof sky.isSet === 'function' && typeof map.setSky === 'function') {
    steps.push({ kind: 'sky' });
  }
  if (steps.length === 0) return NO_WARMUP;

  let state = 'running';
  let cancelTask = null;
  let current = null;
  let sourceCenter = null;

  function finish(next) {
    if (state !== 'running') return;
    state = next;
    cancelTask?.();
    cancelTask = null;
    endStep();
    try {
      if (map.getSource?.(WARMUP_SOURCE_ID)) map.removeSource(WARMUP_SOURCE_ID);
    } catch {
      // A map being removed takes its sources with it.
    }
    onDone?.(state);
  }

  function endStep() {
    if (current === null) return;
    const step = current;
    current = null;
    map.off?.('render', step.onRender);
    try {
      if (step.kind === 'layer' && map.getLayer?.(step.layer.id)) map.removeLayer(step.layer.id);
      if (step.kind === 'sky' && step.applied && !sky.isSet()) map.setSky(undefined);
    } catch {
      // A map being removed takes its layers with it.
    }
  }

  // The source at the map's centre now (set again when the map moved away from the speck).
  function placeSource() {
    const centre = map.getCenter?.();
    const lngLat = centre ? [centre.lng, centre.lat] : [0, 0];
    const data = warmupFeatures(lngLat, map.getZoom?.(), properties);
    const source = map.getSource?.(WARMUP_SOURCE_ID);
    if (!source) {
      map.addSource(WARMUP_SOURCE_ID, { type: 'geojson', data, tolerance: 0, buffer: 0, lineMetrics: true });
    } else {
      const bounds = map.getBounds?.();
      if (sourceCenter !== null && bounds?.contains?.(sourceCenter)) return;
      source.setData(data);
    }
    sourceCenter = lngLat;
  }

  function startStep(step) {
    const started = now();
    current = { ...step, frames: 0, applied: false, onRender: null };
    const held = current;
    held.onRender = () => {
      if (current !== held) return;
      const loaded = held.kind === 'sky' || map.isSourceLoaded(WARMUP_SOURCE_ID);
      if (loaded) held.frames += 1;
      if (held.frames >= WARMUP_FRAMES || now() - started > stepTimeoutMs) {
        endStep();
        next();
        return;
      }
      map.triggerRepaint();
    };
    map.on('render', held.onRender);
    if (step.kind === 'layer') {
      placeSource();
      // A 3D layer under the others would take them out of MapLibre's opaque pass for its frames: it goes on top.
      map.addLayer(step.layer, step.layer.type === 'fill-extrusion' ? undefined : beforeId);
    } else if (!sky.isSet()) {
      map.setSky(sky.spec);
      held.applied = true;
    }
    map.triggerRepaint();
  }

  function runStep() {
    cancelTask = null;
    if (state !== 'running') return;
    // A moving map draws every frame already: the step waits for it to rest, so that it adds nothing to a move.
    if (map.isMoving?.() === true || !drawsMercator(map)) {
      cancelTask = schedule(runStep);
      return;
    }
    const step = steps.shift();
    if (step === undefined) {
      finish('done');
      return;
    }
    try {
      startStep(step);
    } catch (error) {
      console.warn('The map could not prepare its programs ahead; it prepares them when first drawn.', error);
      finish('done');
    }
  }

  function next() {
    if (state !== 'running') return;
    cancelTask = schedule(runStep);
  }

  next();
  return {
    cancel: () => finish('cancelled'),
    state: () => state,
    drawing: () => current !== null,
  };
}
