// PERF-FLUIDEZ (2026-11-29; ADR-0043, note «Fluidez de los tres mapas»): the globe's programs, linked before «0 Mundo».
// MapLibre 6.16 links a WebGL program the first time a frame draws with it, synchronously, inside that frame
// (ProgramCache.getProgram → new Program → getProgramParameter). Monitoreo's projection is a globe that blends into
// Mercator from just under the region fit (style/occStyle.js: globeProjection): at the region and closer every layer
// draws with its Mercator program, and pressing 0 drew the world for the first time with the globe's variant of each
// one, all of them in the same frame: 0.9-2.6 s with the map frozen on the Intel UHD.
//
// So, on a map whose projection is that globe, the warm-up notes each Mercator program MapLibre asks for (a wrapper on
// the painter's ProgramCache.getProgram, one WeakSet lookup per call), and, once the map rests and the page is idle,
// links the globe's variant of each one, one program per idle callback (requestIdleCallback), with the same
// configuration, terrain, overdraw and defines. The programs stay in MapLibre's cache (its key: name + the
// configuration's cacheKey + '/globe' + …), so the world later links only what the region never drew.
//
// - Internal API of MapLibre 6.16, read defensively: `map.painter.programCache` and the vertical-perspective projection
//   a GlobeProjection keeps (`_verticalPerspectiveProjection`: shaderVariantName 'globe', shaderDefine, the prelude).
//   Without them, or on a Mercator map, nothing is wrapped and nothing runs.
// - A program is linked only while the map stands still (`isMoving`); one that fails to link is dropped, never retried.
// - A painter replaced (a WebGL context restored) ends the warm-up: the wrapper belonged to the old cache.
// - The Mercator programs the region does not draw (the airfield's layers, the sky) are the other warm-up's
//   (QA-SEGUIR3D, SEG-05); this one only adds the globe's variant of what was already drawn.
// - Integration of the two warm-ups (2026-11-29): the other one wraps nothing (it draws a speck with a layer of each
//   program and takes it away), so the cache is wrapped once, here. While one of its steps is on the map (`busy()`),
//   the programs its frames ask for are not noted (its layers draw nowhere, so their globe variant would be linked for
//   nothing; a real layer's program is noted the next frame it draws after the step) and no globe program is linked,
//   so the two never add their work to the same frames.

export const GLOBE_SHADER_VARIANT = 'globe';
const MERCATOR_SHADER_VARIANT = 'mercator';
/** How long an idle callback may wait for the page to be idle before it runs anyway. */
export const GLOBE_WARMUP_IDLE_TIMEOUT_MS = 2_000;
/** How long the warm-up waits before it tries again while the map moves. */
export const GLOBE_WARMUP_RETRY_MS = 500;

/** The programs only the globe draws, warmed first: its depth pass (the costliest, ~0.5 s) and its atmosphere. */
export const GLOBE_ONLY_PROGRAMS = Object.freeze(['depth', 'atmosphere']);

const INERT = Object.freeze({ kick() {}, stop() {}, pendingCount: () => 0, warmedCount: () => 0 });

function defaultRequestIdle(task) {
  if (typeof globalThis.requestIdleCallback === 'function') {
    const handle = globalThis.requestIdleCallback(task, { timeout: GLOBE_WARMUP_IDLE_TIMEOUT_MS });
    return () => globalThis.cancelIdleCallback?.(handle);
  }
  const handle = setTimeout(task, 50);
  return () => clearTimeout(handle);
}

/**
 * The globe's shader variant of `map` as MapLibre's ProgramCache takes it ({ name, define, prelude }), or null when
 * its projection is no globe (or MapLibre keeps it elsewhere).
 */
export function globeShaderVariant(map) {
  const projection = map?.style?.projection;
  if (projection?.name !== 'globe') return null;
  const globe = projection._verticalPerspectiveProjection;
  if (globe?.shaderVariantName !== GLOBE_SHADER_VARIANT) return null;
  const define = globe.shaderDefine;
  const prelude = globe.shaderPreludeCode;
  if (typeof define !== 'string' || !prelude) return null;
  return { name: GLOBE_SHADER_VARIANT, define, prelude };
}

// What tells two variants apart in MapLibre's cache, but for the projection.
function variantKey(variant) {
  const configuration = variant.programConfiguration ? variant.programConfiguration.cacheKey : '';
  const defines = Array.isArray(variant.defines) ? variant.defines.join('/') : '';
  return `${variant.name}${configuration}${variant.showOverdrawInspector ? '/overdraw' : ''}`
    + `${variant.useTerrain ? '/terrain' : ''}/${defines}`;
}

// The zoom from which the projection of `map` is all Mercator: the last stop of its blend (style/occStyle.js:
// globeProjection), or Infinity when it says none.
export function globeMaxZoom(map) {
  const type = map?.getProjection?.()?.type;
  if (!Array.isArray(type)) return Infinity;
  const stops = type.filter(value => typeof value === 'number' && Number.isFinite(value));
  return stops.length > 0 ? Math.max(...stops) : Infinity;
}

// Whether a symbol layer's icon is an SDF image: true, false, or null when its image is an expression (both then).
function iconIsSdf(map, layer) {
  const image = layer.layout?.get?.('icon-image');
  const value = image?.value;
  if (value?.kind !== 'constant') return null;
  const name = value.value?.name ?? value.value;
  if (typeof name !== 'string' || name === '') return false;
  const found = map.style?.getImage?.(name);
  return found ? Boolean(found.sdf) : null;
}

/**
 * The program variants (Mercator, as noted) the visible symbol layers of `map` draw with, built with MapLibre's
 * ProgramConfiguration class `Configuration` (constructor(layer, zoom, filterProperties)) as SymbolBucket builds its
 * text and icon sets: a text draws with symbolSDF (symbolTextAndIcon when its text carries images), an icon with
 * symbolSDF or symbolIcon after its image (both when the image is an expression). Answers [] when the map does not
 * say its layers. `onGlobeOnly: false` (SEG-05, 1-dic) keeps the layers that start where the globe is Mercator again.
 */
export function symbolProgramVariants(map, Configuration, { onGlobeOnly = true } = {}) {
  const ids = typeof map?.getLayersOrder === 'function' ? map.getLayersOrder() : [];
  const zoom = typeof map?.getZoom === 'function' ? map.getZoom() : 0;
  const globeBelow = onGlobeOnly ? globeMaxZoom(map) : Infinity;
  const variants = [];
  const add = (name, programConfiguration) => variants.push({
    name, programConfiguration, showOverdrawInspector: false, useTerrain: false, defines: [],
  });
  for (const id of ids) {
    const layer = map.getLayer?.(id);
    if (layer?.type !== 'symbol' || layer.visibility === 'none' || !layer.paint) continue;
    // A layer that starts where the globe is all Mercator again never draws on it.
    if (Number.isFinite(layer.minzoom) && layer.minzoom >= globeBelow) continue;
    let text = null;
    let icon = null;
    try {
      text = new Configuration(layer, zoom, property => property.startsWith('text'));
      icon = new Configuration(layer, zoom, property => property.startsWith('icon'));
    } catch {
      continue;
    }
    const spec = typeof layer.serialize === 'function' ? layer.serialize() : {};
    const layout = spec.layout ?? {};
    if (layout['text-field'] !== undefined) {
      add('symbolSDF', text);
      if (JSON.stringify(layout['text-field']).includes('"image"')) add('symbolTextAndIcon', text);
    }
    if (layout['icon-image'] !== undefined) {
      const sdf = iconIsSdf(map, layer);
      if (sdf !== false) add('symbolSDF', icon);
      if (sdf !== true) add('symbolIcon', icon);
    }
  }
  return variants;
}

/**
 * Starts the globe warm-up on `map` (a MapLibre map) and answers { kick, stop, pendingCount, warmedCount }: `kick()`
 * when the map rests (its `idle`), `stop()` on destroy (puts the cache's own getProgram back). `requestIdle(task)`
 * schedules a task for when the page is idle and answers its cancel; `retryMs` is the wait while the map moves;
 * `globeOnly` names the programs only the globe draws, warmed first; `busy()` says a step of the Mercator warm-up
 * (programWarmup.js) is on the map: meanwhile nothing is noted or linked.
 */
export function createGlobeProgramWarmup(map, {
  requestIdle = defaultRequestIdle, retryMs = GLOBE_WARMUP_RETRY_MS, globeOnly = GLOBE_ONLY_PROGRAMS,
  busy = () => false,
} = {}) {
  const cache = map?.painter?.programCache;
  if (!cache || typeof cache.getProgram !== 'function' || globeShaderVariant(map) === null) return INERT;
  const original = cache.getProgram;
  const seen = new WeakSet();
  const pending = new Map();
  const warmed = new Set();
  let cancel = null;
  let retry = null;
  let stopped = false;

  function note(variant) {
    const key = variantKey(variant);
    if (warmed.has(key) || pending.has(key)) return;
    pending.set(key, { ...variant });
  }

  // The symbol layers the region never draws (the 2D aircraft and their tags, drawn only where the 3D does not reach,
  // that is on the globe): their programs, planned once from the style layers with MapLibre's own ProgramConfiguration
  // (the class of a configuration the map drew), as drawSymbols would ask for them.
  let symbolsPlanned = false;
  function planSymbols(Configuration) {
    symbolsPlanned = true;
    for (const variant of symbolProgramVariants(map, Configuration)) note(variant);
  }

  for (const name of globeOnly) {
    note({ name, programConfiguration: null, showOverdrawInspector: false, useTerrain: false, defines: [] });
  }

  function wrapped(variant) {
    const program = original.call(this, variant);
    if (!stopped && program !== null && typeof program === 'object' && !seen.has(program) && busy() !== true) {
      seen.add(program);
      if (variant?.projectionShaderVariant?.name === MERCATOR_SHADER_VARIANT) note(variant);
      if (!symbolsPlanned && typeof variant?.programConfiguration?.constructor === 'function'
        && typeof variant.programConfiguration.cacheKey === 'string') {
        planSymbols(variant.programConfiguration.constructor);
      }
      else if (variant?.projectionShaderVariant?.name === GLOBE_SHADER_VARIANT) {
        // The world drew it itself: nothing left to warm for that one.
        const key = variantKey(variant);
        pending.delete(key);
        warmed.add(key);
      }
    }
    return program;
  }
  cache.getProgram = wrapped;

  function stop() {
    if (stopped) return;
    stopped = true;
    cancel?.();
    cancel = null;
    if (retry !== null) clearTimeout(retry);
    retry = null;
    pending.clear();
    if (cache.getProgram === wrapped) cache.getProgram = original;
  }

  function step() {
    cancel = null;
    if (stopped) return;
    if (map.painter?.programCache !== cache) {
      stop();
      return;
    }
    const globe = globeShaderVariant(map);
    if (globe === null || pending.size === 0) return;
    if (map.isMoving?.() || busy() === true) {
      retry = setTimeout(() => {
        retry = null;
        kick();
      }, retryMs);
      return;
    }
    const [key, variant] = pending.entries().next().value;
    pending.delete(key);
    warmed.add(key);
    try {
      original.call(cache, { ...variant, projectionShaderVariant: globe });
    } catch {
      // A program that does not link is MapLibre's to report when it draws it; the warm-up drops it.
    }
    kick();
  }

  function kick() {
    if (stopped || cancel !== null || retry !== null || pending.size === 0) return;
    cancel = requestIdle(step);
  }

  return { kick, stop, pendingCount: () => pending.size, warmedCount: () => warmed.size };
}

/**
 * SEG-05 (1-dic): the Mercator programs of the symbol layers, linked at rest before a zoom first draws them. The QA
 * of 29-nov still measured one long task (128-158 ms) on the first «Seguir en 3D» of a new page: MapLibre linking, in
 * that frame, the program of a symbol layer the map had not drawn yet (the ramp's words start at a closer zoom). The
 * Mercator warm-up (programWarmup.js) draws no symbols (they need glyphs, images and placement), so this one plans the
 * symbol programs of the visible layers with MapLibre's own ProgramConfiguration, as the globe's warm-up does, and links
 * each one MapLibre has not linked yet with the Mercator variant, one per idle callback, only with the map at rest.
 *
 * - It wraps the painter's ProgramCache.getProgram (stacked on the globe's wrapper on Monitoreo): from the calls it
 *   learns the ProgramConfiguration class and the Mercator variant, and which programs the map already drew.
 * - Answers { kick, stop, pendingCount, warmedCount } as createGlobeProgramWarmup; nothing runs without a program
 *   cache. `busy()` says a step of the Mercator warm-up is on the map: meanwhile nothing is linked.
 */
export function createMercatorSymbolWarmup(map, {
  requestIdle = defaultRequestIdle, retryMs = GLOBE_WARMUP_RETRY_MS, busy = () => false,
} = {}) {
  const cache = map?.painter?.programCache;
  if (!cache || typeof cache.getProgram !== 'function') return INERT;
  const original = cache.getProgram;
  // The warm-up links with the cache's own method (not the globe's wrapper, which would queue the globe variant of a
  // ramp's words the globe never draws); a cache without one in its class (the tests' fakes) with what it has.
  const own = Object.getPrototypeOf(cache)?.getProgram;
  const link = typeof own === 'function' ? own : original;
  const pending = new Map();
  const warmed = new Set();
  let mercator = null;
  let planned = false;
  let cancel = null;
  let retry = null;
  let stopped = false;

  function wrapped(variant) {
    const program = original.call(this, variant);
    if (!stopped && variant?.projectionShaderVariant?.name === MERCATOR_SHADER_VARIANT) {
      mercator = variant.projectionShaderVariant;
      const key = variantKey(variant);
      if (!warmed.has(key)) {
        warmed.add(key);
        pending.delete(key);
      }
      const Configuration = variant.programConfiguration?.constructor;
      if (!planned && typeof Configuration === 'function' && typeof variant.programConfiguration.cacheKey === 'string') {
        planned = true;
        for (const symbol of symbolProgramVariants(map, Configuration, { onGlobeOnly: false })) {
          const symbolKey = variantKey(symbol);
          if (!warmed.has(symbolKey) && !pending.has(symbolKey)) pending.set(symbolKey, symbol);
        }
      }
    }
    return program;
  }
  cache.getProgram = wrapped;

  function stop() {
    if (stopped) return;
    stopped = true;
    cancel?.();
    cancel = null;
    if (retry !== null) clearTimeout(retry);
    retry = null;
    pending.clear();
    if (cache.getProgram === wrapped) cache.getProgram = original;
  }

  function step() {
    cancel = null;
    if (stopped) return;
    if (map.painter?.programCache !== cache) {
      stop();
      return;
    }
    if (mercator === null || pending.size === 0) return;
    if (map.isMoving?.() || busy() === true) {
      retry = setTimeout(() => {
        retry = null;
        kick();
      }, retryMs);
      return;
    }
    const [key, variant] = pending.entries().next().value;
    pending.delete(key);
    warmed.add(key);
    try {
      link.call(cache, { ...variant, projectionShaderVariant: mercator });
    } catch {
      // A program that does not link is MapLibre's to report when it draws it; the warm-up drops it.
    }
    kick();
  }

  function kick() {
    if (stopped || cancel !== null || retry !== null || pending.size === 0) return;
    cancel = requestIdle(step);
  }

  return { kick, stop, pendingCount: () => pending.size, warmedCount: () => warmed.size };
}
