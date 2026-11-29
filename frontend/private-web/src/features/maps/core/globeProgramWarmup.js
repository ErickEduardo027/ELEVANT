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

export const GLOBE_SHADER_VARIANT = 'globe';
const MERCATOR_SHADER_VARIANT = 'mercator';
/** How long an idle callback may wait for the page to be idle before it runs anyway. */
export const GLOBE_WARMUP_IDLE_TIMEOUT_MS = 2_000;
/** How long the warm-up waits before it tries again while the map moves. */
export const GLOBE_WARMUP_RETRY_MS = 500;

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

/**
 * Starts the globe warm-up on `map` (a MapLibre map) and answers { kick, stop, pendingCount, warmedCount }: `kick()`
 * when the map rests (its `idle`), `stop()` on destroy (puts the cache's own getProgram back). `requestIdle(task)`
 * schedules a task for when the page is idle and answers its cancel; `retryMs` is the wait while the map moves.
 */
export function createGlobeProgramWarmup(map, { requestIdle = defaultRequestIdle, retryMs = GLOBE_WARMUP_RETRY_MS } = {}) {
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

  function wrapped(variant) {
    const program = original.call(this, variant);
    if (!stopped && program !== null && typeof program === 'object' && !seen.has(program)) {
      seen.add(program);
      if (variant?.projectionShaderVariant?.name === MERCATOR_SHADER_VARIANT) note(variant);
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
    if (map.isMoving?.()) {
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
