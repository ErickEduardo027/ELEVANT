import { BASEMAP_SOURCE_ID, SLOT_GROUP, nextSlot, slotMarkerId } from '../style/occStyle';
import { collapseCompactAttribution } from './attribution';
import { mercatorCameraForBounds } from './cameraPresets';
import { createGlobeProgramWarmup, createMercatorSymbolWarmup } from './globeProgramWarmup';
import { occSky } from './mapSky';
import { startProgramWarmup } from './programWarmup';
import { ensureWorkerUrl } from './workerUrl';
import { ORBIT } from '../kinematics/orbitCamera.js';
import { scaleSpanM, scaleUnitFor } from './mapScale';

// The only module of the OCC maps that constructs a MapLibre Map (design A2). Everything a screen draws is declared in
// the style document (style/occStyle.js); the engine is the thin imperative shell around it:
// - it owns its container, created inside the host, so a StrictMode double mount never reuses a div;
// - only a throwing constructor, or a WebGL context that comes back without WebGL2, is fatal (`unavailable`, which is
//   terminal: the map is gone and the screen shows its fallback); the map is `ready` on `style.load`, because the
//   airfield and the stands are own data and work without the base map, whose health is reported apart (`degraded`
//   is a chip) and which recovers by itself: a missing base map is loaded again with back-off while the page is
//   visible, and one that is up reloads its source when single tiles fail (2026-11-28);
// - calls that need the style (data, feature state, visibility, filters, zoom ranges, clusters, custom layers) wait
//   until it has loaded and then run in the order they were made;
// - after a WebGL context loss or a worker restart MapLibre 6.16 rebuilds the style with its data and images, but not
//   the custom layers or the feature state: the engine puts those back;
// - listeners are map-level only and read features with queryRenderedFeatures (MapLibre 6.16 does not restore
//   layer-scoped listeners);
// - the style is never swapped after start: there is no setStyle anywhere (noSetStyle.test.js).

/** How long the vector base map may go without a first tile before the engine reports it degraded. */
export const BASEMAP_TIMEOUT_MS = 8000;
/**
 * The waits before each new attempt to load a missing base map (2026-11-28): 2 s, 5 s, 10 s, then every 30 s while the
 * page is visible, until a tile arrives.
 */
export const BASEMAP_RETRY_DELAYS_MS = Object.freeze([2000, 5000, 10000, 30000]);
/**
 * A base map that is up asks again for the tiles that failed, and only those (map.refreshTiles), at most this often,
 * so the holes fill in without reloading its TileJSON or the tiles it already drew (2026-11-28).
 */
export const BASEMAP_TILE_RELOAD_MS = 10000;
/** The zoom range every OCC map starts with; `setCameraLimits` goes back to it for a limit given as `null`. */
export const ENGINE_MIN_ZOOM = 4.5;
export const ENGINE_MAX_ZOOM = 19.5;
/**
 * FOLLOW-ALTITUD (2026-11-28): «Seguir en 3D» of an aircraft in the air. MapLibre 6.16 splits a vector source's tiles
 * down to the map's maxZoom − 4 (its zoomLevelsToOverscale) and asks for the source's own tile again for every piece
 * (tile/tile_manager.ts, source/vector_tile_source.ts), and with the centre up at the aircraft's height every tile wants
 * the zoom of a camera some hundred metres from it (geo/projection/covering_tiles.ts): at cruise the base map (z14) was
 * asked for some 700 times at z14 in 45 s. From `aboveM` over the field until it is back under `belowM`, the map's
 * maxZoom is `maxZoom` (14 + 4: no piece past the base map's own z14, the ground still drawn from its tiles) while a
 * constrain of its own (map.setTransformConstrain) lets the orbit's camera keep its zoom up to 22. On the ground and
 * near it the orbit is as before.
 */
export const ORBIT_AIR_TILES = Object.freeze({ maxZoom: 18, aboveM: 300, belowM: 150 });

/**
 * ANTICONGELAMIENTO-3D (2026-11-29): MapLibre's tile level of detail, `[maxZoomLevelsOnScreen, tileCountMaxMinRatio]`
 * of setSourceTileLodParams: `full` its own defaults (MapLibre 6.16: 9.314 and 3), `reduced` the last step of the 3D
 * watchdog, fewer zoom levels towards the horizon and at most half again the tiles of a camera looking straight down.
 */
export const TILE_LOD = Object.freeze({ full: Object.freeze([9.314, 3]), reduced: Object.freeze([4, 1.5]) });

const PICK_TOLERANCE_PX = 4;
// R4-SEGUIR: how far a press may travel and still be a click, as MapLibre's own clickTolerance (3 px).
const CLICK_TOLERANCE_PX = 3;
const CLUSTER_EASE_MS = 500;
const INSET_SIDES = ['top', 'right', 'bottom', 'left'];
const ATTRIBUTION_SELECTOR = 'details.maplibregl-ctrl-attrib';

// The gestures of a person (follow mode, design A6). MapLibre 6.16 fires these with the DOM event that started them
// (`originalEvent`: a drag, the wheel, a pinch, a click on a zoom button, a key); the moves the code makes (jumpTo,
// easeTo, flyTo) carry none. Its keyboard handler pans with the arrow keys through an easeTo, which starts a move with
// the key and no drag.
const GESTURE_EVENTS = Object.freeze({ dragstart: 'pan', zoomstart: 'zoom', rotatestart: 'rotate', pitchstart: 'pitch' });
const PAN_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

let liveEngines = 0;

/** How many engines hold a live map right now (a StrictMode double mount must leave exactly one). */
export function liveEngineCount() {
  return liveEngines;
}

function cameraOptions(camera) {
  if (!camera) return {};
  if (camera.bounds) {
    return camera.padding === undefined
      ? { bounds: camera.bounds }
      : { bounds: camera.bounds, fitBoundsOptions: { padding: camera.padding } };
  }
  const { center, zoom, bearing, pitch } = camera;
  return Object.fromEntries(Object.entries({ center, zoom, bearing, pitch }).filter(([, value]) => value !== undefined));
}

const isGpuError = (maplibre, error) =>
  typeof maplibre.GPUInitializationError === 'function' && error instanceof maplibre.GPUInitializationError;

const normalizeInsets = insets =>
  Object.fromEntries(INSET_SIDES.map(side => [side, Math.max(0, Number(insets?.[side]) || 0)]));

const stateKey = (source, id) => `${source}\u0000${typeof id}:${String(id)}`;

// The style the map starts with: without the sources and layers of the optional parts that are not shown
// (CLIMA-OPCIONAL). The same style when every part is shown or there is none.
function withoutHiddenParts(style, parts) {
  const hidden = [...parts.values()].filter(part => !part.shown);
  if (!style || hidden.length === 0) return style;
  const sources = new Set(hidden.flatMap(part => part.sources));
  const layers = new Set(hidden.flatMap(part => part.layers));
  return {
    ...style,
    sources: Object.fromEntries(Object.entries(style.sources ?? {}).filter(([id]) => !sources.has(id))),
    layers: (style.layers ?? []).filter(layer => !layers.has(layer.id)),
  };
}

/**
 * Creates the map inside `host`.
 *
 * @param {object} options
 * @param {object} options.maplibre the `maplibre-gl` module (injected: tests pass tests/fakeMapLibre.js).
 * @param {HTMLElement} options.host the element the engine puts its own container in.
 * @param {object} options.style the StyleSpecification from buildOccStyle().
 * @param {object} [options.camera] `{ center, zoom, bearing, pitch }` or `{ bounds, padding }`.
 * @param {boolean} [options.interactive=true]
 * @param {string|string[]} [options.attribution] the custom attribution of the compact control.
 * @param {(id: string) => object|null} [options.imageResolver] images the style names (style/mapImages.js).
 * @param {object} [options.mapOptions] extra MapLibre options, applied last.
 * @param {boolean} [options.warmPrograms=true] SEG-05 (2026-11-29): once the style is ready and the map first idle,
 *   draw each of MapLibre's programs the style will need once, unseen (core/programWarmup.js), so that a zoom to the
 *   ramp, the sky or «Seguir en 3D» links none on its first frame; again after a WebGL context comes back.
 * @param {(status: object) => void} [options.onStatus] `{ engine: 'starting'|'ready'|'unavailable', basemap:
 *   'off'|'loading'|'ok'|'degraded', reason: null|'webgl'|'error' }`, on every change. `unavailable` comes with
 *   `basemap: 'off'` and is the last status reported: the map never started, or the engine removed it when its WebGL
 *   context came back without WebGL2.
 * @param {(camera: object, details: { byUser: boolean }) => void} [options.onCamera] after every move.
 * @param {() => void} [options.onIdle] after every frame MapLibre draws with nothing left to load, place or move (its
 *   `idle` event): what renderedFeatures answers is then final, as the tiles of a new zoom have loaded.
 * @param {() => void} [options.onRender] after every frame MapLibre draws (its `render` event; PR M2: the frame meter).
 * @param {() => void} [options.onResize] after MapLibre has resized the map to its container (the fitted zooms change).
 * @param {(event: object) => void} [options.onClick] `{ point, lngLat, hit }`, `hit` as pickAt answers.
 * @param {(event: object) => void} [options.onDoubleClick] the same for a double click (M4, «Seguir en 3D»), with
 *   `preventDefault()`: called, MapLibre's own double-click zoom does nothing (MapLibre 6.16 skips its handler for a
 *   `dblclick` whose default was prevented); not called, the map zooms in as always.
 * @param {(event: object|null) => void} [options.onPointerMove] the same while the pointer moves, `null` when it
 *   leaves; its `hit` is picked when first read, so a caller that reads it once per frame picks once per frame.
 * @param {(gesture: { kind: 'pan'|'zoom'|'rotate'|'pitch' }) => void} [options.onUserGesture] when a person starts to
 *   move the map: a drag or an arrow key pans, the wheel, a pinch or a zoom button zooms, and the map rotates or tilts.
 *   Moves made by code never call it. From then until the move ends `isInteracting()` is true.
 * @param {(event: { sourceId: string, tile: object|null, error: unknown }) => boolean} [options.onSourceError] when a
 *   source other than the base map reports an error MapLibre fires (hotfix of 2026-11-28: a frame of the satellite
 *   loop); `true` means it was handled and is not logged. An error of a raster source given new tiles and not yet
 *   reloaded belongs to its tiles before and is not reported. MapLibre 6.16 fires none for a 404 tile (failedTiles).
 * @param {object} [options.optional] parts of `style` that are in the map only while they are shown (CLIMA-OPCIONAL,
 *   29 November 2026: the weather of the OCC maps opens off, and its sources and layers are not in the map until a
 *   person turns one of its keys on): `{ [id]: { sources: string[], layers: string[], shown: boolean } }`, the ids of
 *   sources and layers of `style`. A part that is not shown starts out of the map; setOptionalShown adds it where the
 *   style puts it, or takes it out, never with a setStyle.
 */
export function createMapEngine({
  maplibre, host, style, camera, interactive = true, attribution, imageResolver, mapOptions, warmPrograms = true,
  onStatus, onCamera, onIdle, onRender, onResize, onClick, onDoubleClick, onPointerMove, onUserGesture, onSourceError,
  optional,
} = {}) {
  if (!maplibre) throw new TypeError('createMapEngine needs the maplibre-gl module');
  if (!host?.ownerDocument) throw new TypeError('createMapEngine needs a host element');

  const container = host.ownerDocument.createElement('div');
  container.className = 'occ-map-engine';
  container.style.width = '100%';
  container.style.height = '100%';
  for (const side of INSET_SIDES) container.style.setProperty(`--occ-map-inset-${side}`, '0px');
  host.append(container);

  const styleLayers = new Map((style?.layers ?? []).map(layer => [layer.id, layer]));
  const pickableLayerIds = [...styleLayers.values()].filter(layer => layer.metadata?.['occ:pick']).map(layer => layer.id);
  const hasBasemap = Boolean(style?.sources?.[BASEMAP_SOURCE_ID]);
  // The optional parts of the style (CLIMA-OPCIONAL): what each one holds and whether it is shown, and the order of
  // every layer of the style, so a part added later goes where the style puts it.
  const optionalParts = new Map(Object.entries(optional ?? {}).map(([id, part]) => [id, {
    sources: Object.freeze([...(part?.sources ?? [])].filter(source => Object.hasOwn(style?.sources ?? {}, source))),
    layers: Object.freeze([...(part?.layers ?? [])].filter(layer => styleLayers.has(layer))),
    shown: part?.shown === true,
  }]));
  const layerOrder = (style?.layers ?? []).map(layer => layer.id);
  // The zoom ranges applyThresholds gave last, by layer: an optional layer added later takes its own.
  const zoomRanges = new Map();
  const startStyle = withoutHiddenParts(style, optionalParts);

  let status = { engine: 'starting', basemap: hasBasemap ? 'loading' : 'off', reason: null };
  let map = null;
  let destroyed = false;
  let styleReady = false;
  let loadedOnce = false;
  let pending = [];
  let basemapTimer = null;
  // The recovery of the base map (2026-11-28): the next attempt while it is missing, how many came before it, and the
  // tiles that failed on a base map that is up, asked again together. A hidden page makes no attempt; it resumes when
  // shown.
  let basemapRetryTimer = null;
  let basemapAttempts = 0;
  let basemapRetryPaused = false;
  // FOLLOW-ALTITUD (2026-11-28): whether the base map's TileJSON loaded in the current style (a retry then asks for its
  // tiles again and never reads the TileJSON again), whether one of its tiles loaded in it, and whether a base map that
  // is up lost its source when MapLibre rebuilt the style (a WebGL context restored, a worker restart): that one is
  // loaded again with the same back-off, without a notice.
  let basemapMetadata = false;
  let basemapDrawn = false;
  let basemapQuietRetry = false;
  let tileReloadTimer = null;
  let tileReloadPaused = false;
  const failedTiles = new Map();
  let lastTileReloadAt = -Infinity;
  let attributionControl = null;
  let scaleControl = null;
  // The unit the scale control writes (SEG-10): every new control starts in nautical miles.
  let scaleUnit = 'nautical';
  let customAttribution = attribution;
  let attributionPristine = true;
  // Whether a person is moving the map: from the start of a gesture until the move ends.
  let interacting = false;
  const listeners = [];
  const customLayers = new Map();
  const featureStates = new Map();
  // The tiles a raster source was given at run time (PR M8: the satellite images pinned to their time), by source.
  const rasterTiles = new Map();
  // The raster sources given new tiles that MapLibre has not reloaded yet (hotfix of 2026-11-28): until their next
  // `content` source data, the tiles MapLibre holds of them, failed or not, are of their tiles before.
  const reloadingRaster = new Set();
  // The hidden raster layers a group shows while their source reloads its new tiles (TRB-04, 2026-11-29): drawn only
  // once that source's `content` arrives. MapLibre 6.16 takes the new tiles at once, so a layer shown in the same frame
  // asks for every tile in view, and one frame later the `content` of setTiles reloads them all as expired, asking for
  // each tile still loading a second time.
  const showAfterReload = new Map();
  const idleWaiters = new Set();
  // PERF-FLUIDEZ (2026-11-29): on a map with the globe (Monitoreo), the globe's variant of each program the map draws,
  // linked at rest before «0 Mundo» needs it (core/globeProgramWarmup.js), and the program cache it wraps.
  let globeWarmup = null;
  let globeWarmupCache = null;
  // SEG-05 (1-dic): the Mercator programs of the symbol layers, linked at rest (createMercatorSymbolWarmup), and the
  // program cache it wraps.
  let symbolWarmup = null;
  let symbolWarmupCache = null;
  // SEG-05: the warm-up of MapLibre's programs running now (startProgramWarmup) and the first idle it waits for.
  let programWarmup = null;
  let warmupOnIdle = null;

  // Every status change goes through here, and `unavailable` is terminal: once a map could not start or lost WebGL for
  // good, nothing changes the status again or brings back `ready`.
  function report(patch) {
    if (status.engine === 'unavailable') return;
    const next = { ...status, ...patch };
    if (next.engine === status.engine && next.basemap === status.basemap && next.reason === status.reason) return;
    status = next;
    if (!destroyed) onStatus?.({ ...status });
  }

  const live = () => map !== null && !destroyed;
  // rendererInfo's reading of the GPU and the WebGL context it came from (`{ gl, renderer, vendor }`), or null.
  let gpuInfo = null;

  // Runs a call that needs the style now, or keeps it for when the style has loaded. `drop` settles a caller that
  // waits for the call when the map goes first (destroyed or unavailable).
  function whenStyleReady(run, drop) {
    if (!live()) {
      drop?.();
      return;
    }
    if (styleReady) run();
    else pending.push({ run, drop });
  }

  // Runs inside MapLibre's style.load, whose loader swallows exceptions: one failing call must neither hide the
  // others nor the ready status, so each failure is traced and the rest go on.
  function runWhileLoading(run) {
    try {
      run();
    } catch (error) {
      console.error('An OCC map call failed after the style loaded.', error);
    }
  }

  function flushPending() {
    const calls = pending;
    pending = [];
    for (const { run } of calls) runWhileLoading(run);
  }

  function clearBasemapTimer() {
    if (basemapTimer !== null) clearTimeout(basemapTimer);
    basemapTimer = null;
  }

  const ownerDocument = host.ownerDocument;
  const pageHidden = () => ownerDocument.visibilityState === 'hidden';

  // Loads the base map again through MapLibre's public API, never setStyle. With its TileJSON loaded, its tiles only
  // (map.refreshTiles without a list: the errored ones load again, a hanging one is answered when it ends), so a retry
  // never reads the TileJSON again and a failing read cannot reset the source; without it, the same TileJSON URL again
  // (setUrl asks for the TileJSON and then its tiles), or the same tile list (setTiles). Only the base-map source is
  // touched.
  function reloadBasemap() {
    if (!live() || !styleReady) return;
    try {
      if (basemapMetadata && typeof map.refreshTiles === 'function') {
        map.refreshTiles(BASEMAP_SOURCE_ID);
        return;
      }
      const source = map.getSource(BASEMAP_SOURCE_ID);
      const spec = typeof source?.serialize === 'function' ? source.serialize() : null;
      if (typeof spec?.url === 'string' && typeof source.setUrl === 'function') source.setUrl(spec.url);
      else if (Array.isArray(spec?.tiles) && typeof source.setTiles === 'function') source.setTiles([...spec.tiles]);
    } catch (error) {
      console.error('The OCC map could not reload its base map.', error);
    }
  }

  function clearBasemapRetry() {
    if (basemapRetryTimer !== null) clearTimeout(basemapRetryTimer);
    basemapRetryTimer = null;
    if (tileReloadTimer !== null) clearTimeout(tileReloadTimer);
    tileReloadTimer = null;
  }

  // A base map to load again: missing, or up but lost with a rebuilt style (basemapQuietRetry).
  const basemapNeedsRetry = () => status.basemap === 'degraded' || (status.basemap === 'ok' && basemapQuietRetry);

  // While the base map is missing: one attempt after each wait of BASEMAP_RETRY_DELAYS_MS, the next one planned with it
  // (a request that hangs fires no error), until a tile arrives. An error while an attempt is planned changes nothing.
  function scheduleBasemapRetry() {
    if (!live() || basemapRetryTimer !== null || !basemapNeedsRetry()) return;
    if (pageHidden()) {
      basemapRetryPaused = true;
      return;
    }
    const delay = BASEMAP_RETRY_DELAYS_MS[Math.min(basemapAttempts, BASEMAP_RETRY_DELAYS_MS.length - 1)];
    basemapAttempts += 1;
    basemapRetryTimer = setTimeout(() => {
      basemapRetryTimer = null;
      if (!live() || !basemapNeedsRetry()) return;
      if (pageHidden()) {
        basemapRetryPaused = true;
        return;
      }
      reloadBasemap();
      scheduleBasemapRetry();
    }, delay);
  }

  // The tiles of a base map that is up which failed since the last refresh, by canonical tile ID.
  function rememberFailedTile(tile) {
    const canonical = tile?.tileID?.canonical;
    if (!Number.isInteger(canonical?.z) || !Number.isInteger(canonical?.x) || !Number.isInteger(canonical?.y)) {
      return false;
    }
    const { x, y, z } = canonical;
    failedTiles.set(`${z}/${x}/${y}`, { x, y, z });
    return true;
  }

  // Asks MapLibre again for the failed tiles only: map.refreshTiles reloads those (errored ones included) and leaves the
  // TileJSON, the other tiles and the tiles out of view as they are.
  function refreshFailedTiles() {
    const ids = [...failedTiles.values()];
    failedTiles.clear();
    if (!live() || !styleReady || ids.length === 0) return;
    try {
      map.refreshTiles(BASEMAP_SOURCE_ID, ids);
    } catch (error) {
      console.error('The OCC map could not ask again for its base-map tiles.', error);
    }
  }

  // A base map that is up and loses single tiles: one refresh of those tiles, at most once every BASEMAP_TILE_RELOAD_MS.
  function scheduleTileReload() {
    if (!live() || tileReloadTimer !== null || failedTiles.size === 0) return;
    if (pageHidden()) {
      tileReloadPaused = true;
      return;
    }
    const delay = Math.max(0, lastTileReloadAt + BASEMAP_TILE_RELOAD_MS - Date.now());
    tileReloadTimer = setTimeout(() => {
      tileReloadTimer = null;
      if (!live() || status.basemap !== 'ok') return;
      if (pageHidden()) {
        tileReloadPaused = true;
        return;
      }
      lastTileReloadAt = Date.now();
      refreshFailedTiles();
    }, delay);
  }

  function basemapMissing() {
    clearBasemapTimer();
    if (tileReloadTimer !== null) clearTimeout(tileReloadTimer);
    tileReloadTimer = null;
    tileReloadPaused = false;
    failedTiles.clear();
    report({ basemap: 'degraded' });
    scheduleBasemapRetry();
  }

  // A tile of the base map loaded: MapLibre 6.16 fires `sourcedata` with `tile` (and `coord`) for it
  // (tile/tile_manager.ts _tileLoaded), and with no `tile` for the TileJSON (`sourceDataType: 'metadata'`, then
  // 'content'), a visibility change or an idle source. The tiles that failed before it are asked for again.
  function basemapTile() {
    clearBasemapTimer();
    if (basemapRetryTimer !== null) clearTimeout(basemapRetryTimer);
    basemapRetryTimer = null;
    basemapAttempts = 0;
    basemapRetryPaused = false;
    basemapDrawn = true;
    basemapQuietRetry = false;
    report({ basemap: 'ok' });
    scheduleTileReload();
  }

  // A base map that is up and lost its source with a rebuilt style: loaded again, the status stays `ok`.
  function basemapLost() {
    if (basemapQuietRetry || basemapDrawn || status.basemap !== 'ok') return;
    clearBasemapTimer();
    basemapQuietRetry = true;
    basemapAttempts = 0;
    scheduleBasemapRetry();
  }

  // MapLibre rebuilt the style (markStyleReady with `restore`): the base-map source is a new one, whose TileJSON and
  // tiles load again. One that is up keeps its status; without a tile within BASEMAP_TIMEOUT_MS (its TileJSON hangs) it
  // is loaded again as basemapLost does.
  function basemapRebuilt() {
    basemapMetadata = false;
    if (!hasBasemap || status.basemap !== 'ok') return;
    basemapDrawn = false;
    basemapQuietRetry = false;
    if (basemapRetryTimer !== null) clearTimeout(basemapRetryTimer);
    basemapRetryTimer = null;
    clearBasemapTimer();
    basemapTimer = setTimeout(() => {
      basemapTimer = null;
      basemapLost();
    }, BASEMAP_TIMEOUT_MS);
  }

  function onVisibilityChange() {
    if (!live()) return;
    if (pageHidden()) {
      // No attempt while nobody looks: the planned ones wait for the page to be shown again.
      if (basemapRetryTimer !== null) basemapRetryPaused = true;
      if (tileReloadTimer !== null) tileReloadPaused = true;
      clearBasemapRetry();
      return;
    }
    if (basemapRetryPaused) {
      basemapRetryPaused = false;
      basemapAttempts = 0;
      scheduleBasemapRetry();
    }
    if (tileReloadPaused) {
      tileReloadPaused = false;
      if (status.basemap === 'ok') scheduleTileReload();
    }
  }

  function stopBasemapRecovery() {
    clearBasemapTimer();
    clearBasemapRetry();
    basemapRetryPaused = false;
    tileReloadPaused = false;
    failedTiles.clear();
    ownerDocument.removeEventListener('visibilitychange', onVisibilityChange);
  }

  // Settles every call that waits for the style and every wait for an idle frame as never happening, then removes the
  // map. The engine's listeners go first, so nothing the map fires while it goes reaches the engine.
  function releaseMap() {
    dropLimitsWaiter();
    stopProgramWarmup();
    const dropped = pending;
    pending = [];
    for (const { drop } of dropped) drop?.();
    globeWarmup?.stop();
    globeWarmup = null;
    globeWarmupCache = null;
    symbolWarmup?.stop();
    symbolWarmup = null;
    symbolWarmupCache = null;
    if (map === null) return;
    const removed = map;
    map = null;
    liveEngines -= 1;
    for (const waiter of idleWaiters) {
      removed.off('idle', waiter.onIdle);
      waiter.settle(false);
    }
    idleWaiters.clear();
    for (const [type, handler] of listeners) removed.off(type, handler);
    listeners.length = 0;
    removed.remove();
  }

  // MapLibre 6.16 rebuilds the style before it creates its painter again. When the WebGL context comes back without
  // WebGL2 it fires `error` with a GPUInitializationError instead of `webglcontextrestored`, and the rebuilt style would
  // still load on a later frame and then render with the painter it lost, which throws on every frame. Such a map can
  // never draw again: the engine reports it unavailable, as it reports a constructor without WebGL2, and removes it at
  // once, as MapLibre's constructor cleans up after the same error. The rebuilt style never loads, no canvas or control
  // is left under the screen's fallback, and later calls are dropped as after destroy().
  function becomeUnavailable(reason) {
    if (!live()) return;
    stopBasemapRecovery();
    report({ engine: 'unavailable', basemap: 'off', reason });
    releaseMap();
  }

  function beforeIdFor(slot) {
    const next = nextSlot(slot);
    if (next === null) return undefined;
    const marker = slotMarkerId(next);
    return map.getLayer(marker) ? marker : undefined;
  }

  function addCustomLayerNow(id) {
    const entry = customLayers.get(id);
    if (!entry || map.getLayer(id)) return;
    map.addLayer(entry.layer, beforeIdFor(entry.slot));
  }

  // An optional part of the style (CLIMA-OPCIONAL) into the map: its sources as the style declares them (a raster with
  // the tiles it was last given), then each layer before the next layer of the style the map holds, with the visibility
  // of its group, its zoom range, the close-up filter and the feature state remembered. What the map holds already
  // stays as it is.
  function addOptionalNow(id) {
    const part = optionalParts.get(id);
    if (!part) return;
    for (const sourceId of part.sources) {
      if (map.getSource(sourceId)) continue;
      const spec = structuredClone(style.sources[sourceId]);
      if (rasterTiles.has(sourceId)) spec.tiles = [...rasterTiles.get(sourceId)];
      map.addSource(sourceId, spec);
    }
    for (const layerId of layerOrder.filter(layer => part.layers.includes(layer))) {
      if (map.getLayer(layerId)) continue;
      const own = styleLayers.get(layerId);
      const layer = structuredClone(own);
      layer.layout = { ...layer.layout, visibility: layerVisibility(own) };
      const range = zoomRanges.get(layerId);
      if (range) [layer.minzoom, layer.maxzoom] = range;
      const narrow = own.metadata?.['occ:closeUpFilter'];
      if (closeUp && Array.isArray(narrow)) layer.filter = own.filter == null ? narrow : ['all', own.filter, narrow];
      const before = layerOrder.slice(layerOrder.indexOf(layerId) + 1).find(next => map.getLayer(next));
      map.addLayer(layer, before);
    }
    for (const { source, id: featureId, state } of featureStates.values()) {
      if (part.sources.includes(source)) applyFeatureState(source, featureId, state);
    }
  }

  // An optional part out of the map: its layers, then its sources; the tiles a raster was given stay for its return.
  function removeOptionalNow(id) {
    const part = optionalParts.get(id);
    if (!part) return;
    for (const layerId of part.layers) {
      showAfterReload.delete(layerId);
      if (map.getLayer(layerId)) map.removeLayer(layerId);
    }
    for (const sourceId of part.sources) {
      reloadingRaster.delete(sourceId);
      if (map.getSource(sourceId)) map.removeSource(sourceId);
    }
  }

  function applyFeatureState(source, id, state) {
    if (map.getSource(source)) map.setFeatureState({ source, id }, state);
  }

  // The tiles MapLibre holds of a source (failedTiles, heldTiles, loadedTiles, reloadFailedTiles): none without a map or
  // a style, for a source it does not have, and for a raster source given new tiles that it has not reloaded yet.
  // No request.
  function heldTilesOf(sourceId) {
    if (!live() || reloadingRaster.has(sourceId)) return [];
    const managers = map.style?.tileManagers ?? map.style?.sourceCaches ?? null;
    const manager = managers?.[sourceId];
    if (typeof manager?.getIds !== 'function' || typeof manager.getTileByID !== 'function') return [];
    return manager.getIds().map(id => manager.getTileByID(id));
  }

  function countTiles(sourceId, matches) {
    return heldTilesOf(sourceId).filter(matches).length;
  }

  // A raster source takes `tiles` only when it does not have them already: MapLibre reloads a source on every setTiles.
  // A visible layer of it stays visible (the loop frame that takes a new instant, TRB-05; the radar every 5 minutes):
  // MapLibre 6.16 does not ask again for a tile already in view (TileManager._addTile) in the frame before `content`,
  // whose reload(true) asks for each one once while the tile before keeps being drawn. Hiding it would drop those
  // tiles and blank the radar until the new ones arrive. Only a tile still loading at that moment is asked for again.
  function applyRasterTiles(sourceId, tiles) {
    const source = map.getSource(sourceId);
    if (typeof source?.setTiles !== 'function') return;
    const current = typeof source.serialize === 'function' ? source.serialize()?.tiles : source.tiles;
    if (JSON.stringify(current ?? null) === JSON.stringify(tiles)) return;
    source.setTiles([...tiles]);
    reloadingRaster.add(sourceId);
  }

  // What MapLibre does not keep through a context loss or a worker restart. MapLibre 6.16 rebuilds a raster source with
  // the tiles it was last given; the engine puts them back only when a rebuilt style comes without them.
  function restoreRuntimeState() {
    for (const [id, part] of optionalParts) if (part.shown) runWhileLoading(() => addOptionalNow(id));
    for (const id of customLayers.keys()) runWhileLoading(() => addCustomLayerNow(id));
    for (const { source, id, state } of featureStates.values()) runWhileLoading(() => applyFeatureState(source, id, state));
    for (const [sourceId, tiles] of rasterTiles) runWhileLoading(() => applyRasterTiles(sourceId, tiles));
    if (sky !== null) runWhileLoading(applySky);
    if (tileLod !== 'full') runWhileLoading(applyTileLod);
    // The rebuilt style's sources in the air (FOLLOW-ALTITUD: applyAirTileZoom); applyTileLod caps them itself.
    else if (orbitAir) runWhileLoading(applyAirTileZoom);
    if (projectionMoved) runWhileLoading(applyProjection);
  }

  function markStyleReady({ restore }) {
    // A style that loads once the map is gone (unavailable or destroyed) puts nothing back and runs nothing.
    if (!live()) return;
    styleReady = true;
    if (restore) {
      basemapRebuilt();
      restoreRuntimeState();
    }
    flushPending();
    report({ engine: 'ready' });
    scheduleProgramWarmup();
  }

  function stopProgramWarmup() {
    if (warmupOnIdle !== null) map?.off('idle', warmupOnIdle);
    warmupOnIdle = null;
    programWarmup?.cancel();
    programWarmup = null;
  }

  // SEG-05: MapLibre's programs, drawn once each when the map first rests after its style (or a context) is ready.
  // The warm-up's layers go under the first layer drawn over the background.
  function scheduleProgramWarmup() {
    if (!warmPrograms || !live() || typeof map.once !== 'function') return;
    stopProgramWarmup();
    const layers = [...styleLayers.values()];
    const beforeId = layers.find(layer => layer.type !== 'background')?.id;
    warmupOnIdle = () => {
      warmupOnIdle = null;
      if (!live() || !styleReady) return;
      programWarmup = startProgramWarmup(map, {
        styleLayers: layers,
        beforeId: beforeId !== undefined && map.getLayer(beforeId) ? beforeId : undefined,
        sky: { spec: occSky(), isSet: () => sky !== null },
      });
    };
    map.once('idle', warmupOnIdle);
  }

  // MapLibre opens a compact attribution with content as soon as it is added, and again when its content first
  // arrives. Keep it closed until the person opens it.
  function keepAttributionClosed() {
    if (attributionPristine) collapseCompactAttribution(container);
  }

  // Bottom-right corner: MapLibre stacks a later bottom control above the earlier ones, so the attribution goes first
  // and keeps the corner, with the scale above it.
  function addBottomControls() {
    attributionControl = new maplibre.AttributionControl({ compact: true, customAttribution });
    map.addControl(attributionControl, 'bottom-right');
    scaleControl = new maplibre.ScaleControl({ unit: 'nautical' });
    scaleUnit = 'nautical';
    map.addControl(scaleControl, 'bottom-right');
    attributionPristine = true;
    container.querySelector(`${ATTRIBUTION_SELECTOR} > summary`)?.addEventListener('click', () => {
      attributionPristine = false;
    }, { once: true });
    keepAttributionClosed();
    syncScaleUnit();
  }

  // Metres below 0.1 NM, nautical miles above (SEG-10, core/mapScale.js). Runs on every move, and asks the control to
  // draw again only when the unit changes: setUnit draws it at once in the new unit.
  function syncScaleUnit() {
    if (!live() || scaleControl === null) return;
    const unit = scaleUnitFor(scaleSpanM(map));
    if (unit === null || unit === scaleUnit) return;
    scaleUnit = unit;
    scaleControl.setUnit?.(unit);
  }

  // Whether the loaded style has the layer `id` and does not hide it (featuresIn, layerShown).
  function shown(id) {
    return Boolean(map.getLayer(id)) && map.getLayoutProperty(id, 'visibility') !== 'none';
  }

  function readCamera() {
    const center = map.getCenter();
    return { center: [center.lng, center.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
  }

  // The rectangle of the canvas that `insets` leave in sight, `[[left, top], [right, bottom]]` in pixels from its
  // top-left corner, or null when they leave no room (or the map has no size).
  // Reading the canvas's client size forces a layout whenever the page has touched the DOM since the last frame, and
  // the traffic asks for it on every write (PERF-FLUIDEZ, 2026-11-29: 85-270 ms per 20 s). MapLibre sizes its canvas
  // only in Map.resize(), which fires `resize`: the size is read once and again after each resize. A map without a
  // size yet is not kept, so the first real size is read.
  let canvasSize = null;
  function sizeInSight() {
    if (canvasSize !== null) return canvasSize;
    const canvas = map.getCanvas();
    const size = { width: canvas.clientWidth, height: canvas.clientHeight };
    if (size.width > 0 && size.height > 0) canvasSize = size;
    return size;
  }

  function areaInSight(insets) {
    const { top, right, bottom, left } = normalizeInsets(insets);
    const { width, height } = sizeInSight();
    if (!(width - left - right > 0) || !(height - top - bottom > 0)) return null;
    return [[left, top], [width - right, height - bottom]];
  }

  function pickAt(point) {
    if (!live() || !styleReady || point == null) return null;
    const [x, y] = Array.isArray(point) ? point : [point.x, point.y];
    const layers = pickableLayerIds.filter(id => map.getLayer(id));
    if (layers.length === 0) return null;
    const box = [[x - PICK_TOLERANCE_PX, y - PICK_TOLERANCE_PX], [x + PICK_TOLERANCE_PX, y + PICK_TOLERANCE_PX]];
    const [feature] = map.queryRenderedFeatures(box, { layers });
    if (!feature) return null;
    const metadata = styleLayers.get(feature.layer?.id)?.metadata ?? {};
    const idProperty = metadata['occ:pickId'];
    const id = idProperty === undefined ? feature.id : feature.properties?.[idProperty];
    return { kind: metadata['occ:pick'], id: id ?? null, feature };
  }

  function pointerEvent(event) {
    const point = event.point ? { x: event.point.x, y: event.point.y } : null;
    const lngLat = event.lngLat ? [event.lngLat.lng, event.lngLat.lat] : null;
    return { point, lngLat, hit: point === null ? null : pickAt(point), originalEvent: event.originalEvent };
  }

  // A pointer move fires at the screen's rate: its `hit` is picked on first read, at most once.
  function pointerMoveEvent(event) {
    const point = event.point ? { x: event.point.x, y: event.point.y } : null;
    const lngLat = event.lngLat ? [event.lngLat.lng, event.lngLat.lat] : null;
    let hit;
    return Object.defineProperty({ point, lngLat, originalEvent: event.originalEvent }, 'hit', {
      enumerable: true,
      get() {
        if (hit === undefined) hit = point === null ? null : pickAt(point);
        return hit;
      },
    });
  }

  // The gestures and limits «Seguir en 3D» took from MapLibre (setOrbitMode), to give back.
  let orbitSaved = null;
  // The camera limits setCameraLimits waits to apply until the move on the way ends (M9), and the listener that does it.
  let limitsWaiter = null;

  function dropLimitsWaiter() {
    if (limitsWaiter === null) return;
    map?.off?.('moveend', limitsWaiter);
    limitsWaiter = null;
  }

  // Integration of M4 and M9: while «Seguir en 3D» holds the orbit (setOrbitMode), the maximum zoom given here is the one
  // the orbit gives back when it ends (the latest the screen set, whichever came first), and the map keeps at least the
  // orbit's zoom 22 until then.
  function applyLimits(limits) {
    const before = readCamera();
    setLimits(limits);
    // QA of 2026-11-28 (TRA-01): MapLibre 6.16 constrains the camera into new bounds or a new zoom range through
    // applyTransformChange, without movestart, move or moveend, so OccMap would keep the view, the zoom and the scale
    // of before. A camera the limits moved is announced with one jump where it stands, which emits them.
    const after = readCamera();
    const moved = before.zoom !== after.zoom || before.center[0] !== after.center[0] || before.center[1] !== after.center[1];
    if (moved) map.jumpTo?.({ center: after.center, zoom: after.zoom });
  }

  function setLimits({ maxBounds = null, minZoom = null, maxZoom = null }) {
    const limit = Number.isFinite(maxZoom) ? maxZoom : ENGINE_MAX_ZOOM;
    map.setMaxBounds?.(maxBounds ?? null);
    map.setMinZoom?.(Number.isFinite(minZoom) ? minZoom : ENGINE_MIN_ZOOM);
    if (orbitSaved !== null) {
      orbitSaved.maxZoom = limit;
      // In the air (ORBIT_AIR_TILES) the map's own limit stays where the tiles want it until the orbit comes down.
      if (!orbitAir) map.setMaxZoom?.(orbitMaxZoom());
      return;
    }
    map.setMaxZoom?.(limit);
  }

  // Whether MapLibre draws the globe now (M8): its projection's transition is past Mercator.
  const globeRendering = () => {
    const state = map.style?.projection?.transitionState;
    return typeof state === 'number' && state > 0;
  };

  // The orbit's zoom limit: 22, or a larger one a screen gave (M4, M9).
  function orbitMaxZoom() {
    return Math.max(orbitSaved?.maxZoom ?? ENGINE_MAX_ZOOM, ORBIT.maxZoom);
  }

  // FOLLOW-ALTITUD (2026-11-28, ORBIT_AIR_TILES): whether the orbit holds an aircraft in the air, and the constrain that
  // keeps its camera's zoom within the orbit's own range while the map's maxZoom is lower. The centre is the aircraft's
  // as it is: the camera limits are released while following (M9).
  let orbitAir = false;
  const orbitAirConstrain = (center, zoom) => ({
    center, zoom: Math.min(Math.max(+zoom, map.getMinZoom?.() ?? ENGINE_MIN_ZOOM), orbitMaxZoom()),
  });

  function setOrbitAir(on) {
    if (on === orbitAir || typeof map.setTransformConstrain !== 'function') return;
    orbitAir = on;
    // The constrain first on the way up and last on the way down, so the camera's zoom is never clamped between.
    if (on) {
      map.setTransformConstrain(orbitAirConstrain);
      map.setMaxZoom?.(ORBIT_AIR_TILES.maxZoom);
    } else {
      map.setMaxZoom?.(orbitMaxZoom());
      map.setTransformConstrain(null);
    }
    applyAirTileZoom();
  }

  // FOLLOW-ALTITUD (2026-11-29, integration of the QA): in the air the zoom each tile of a vector source wants is capped
  // at the source's own maxzoom. MapLibre 6.16 (geo/projection/covering_tiles.ts) reparses a tile of the source's
  // maxzoom at the zoom it wants (`overscaledZ`, reparseOverscaled), measured from the camera to the centre up at the
  // aircraft (z15-z21 for the z14 tiles under the camera at cruise), and each overscaledZ is a tile of its own
  // (tile_manager.ts: its key) that asks for the same z14 URL again (vector_tile_source.ts). Since SEG-02 the camera
  // travels with the aircraft, so those zooms change every few seconds and the same z14 tiles were asked for 28-55
  // times over in 45 s (map-lab.follow3d-tiles.spec.mjs). Capped, the cover is the same tiles at the same zooms, only
  // without an overscaledZ past the source's maxzoom, so each is asked for once, and the ground 10 km below is drawn
  // from the base map's own z14. Only `vector` sources (the base map): the overlays and the GeoJSON of the traffic are
  // never touched. The function the source had comes back on the way down; applyTileLod caps its new ones again.
  const AIR_CAP = Symbol('occ:airTileZoom');
  const airZoomCaps = new Map();
  function applyAirTileZoom() {
    for (const [id, inner] of airZoomCaps) {
      const source = map.getSource?.(id);
      if (source?.calculateTileZoom?.[AIR_CAP] === true) source.calculateTileZoom = inner;
    }
    airZoomCaps.clear();
    if (!orbitAir || typeof map.getSource !== 'function') return;
    let ids = [];
    try {
      ids = Object.keys(map.getStyle?.()?.sources ?? {});
    } catch {
      // A style still loading: restoreRuntimeState caps its sources once it is ready.
    }
    for (const id of ids) {
      const source = map.getSource(id);
      if (source?.type !== 'vector') continue;
      // MapLibre's default zoom function is not exported: setSourceTileLodParams with the LOD in use builds it.
      if (typeof source.calculateTileZoom !== 'function' && typeof map.setSourceTileLodParams === 'function') {
        try {
          map.setSourceTileLodParams(...TILE_LOD[tileLod], id);
        } catch {
          continue;
        }
      }
      const inner = source.calculateTileZoom;
      if (typeof inner !== 'function') continue;
      // Read on each call: the base map's TileJSON (occStyle.js: `url`) gives its maxzoom (14) only once it loaded, and
      // a style rebuilt after a context loss is capped while it still says MapLibre's 22.
      const capped = (...args) => {
        const wanted = inner(...args);
        return Number.isFinite(source.maxzoom) ? Math.min(source.maxzoom, wanted) : wanted;
      };
      capped[AIR_CAP] = true;
      airZoomCaps.set(id, inner);
      source.calculateTileZoom = capped;
    }
  }

  // The height of the orbit's pivot over the field, as a jump gives it: in the air from aboveM, back down under belowM.
  function followAltitude(elevation) {
    if (orbitSaved === null || !Number.isFinite(elevation)) return;
    if (!orbitAir && elevation >= ORBIT_AIR_TILES.aboveM) setOrbitAir(true);
    else if (orbitAir && elevation < ORBIT_AIR_TILES.belowM) setOrbitAir(false);
  }

  // The sky (M4, setSky): the SkySpecification the map shows, or null for none; put back after a context loss.
  let sky = null;
  let skyKey = 'null';
  // ANTICONGELAMIENTO-3D (setSkySuppressed): the 3D watchdog took the sky away for now; the sky set stays to come back.
  let skySuppressed = false;
  function applySky() {
    if (typeof map.setSky === 'function') map.setSky(skySuppressed ? undefined : (sky ?? undefined));
  }

  // ANTICONGELAMIENTO-3D (setTileLod): fewer tiles towards the horizon while the 3D watchdog asks for them.
  let tileLod = 'full';
  function applyTileLod() {
    if (typeof map.setSourceTileLodParams !== 'function') return;
    const [levels, ratio] = TILE_LOD[tileLod];
    try {
      map.setSourceTileLodParams(levels, ratio);
    } catch {
      // A source that went away meanwhile: the next style keeps MapLibre's own.
    }
    // In the air its new functions are capped again (applyAirTileZoom).
    if (orbitAir) applyAirTileZoom();
  }

  // The projection (perf lane of 2026-11-28, setProjection): the style's at start, as the engine last set it after.
  // MapLibre's setProjection needs no setStyle, but for an expression it rebuilds the projection and reloads every
  // source (see setProjection below), so the engine sets it only when it changes; put back after a context loss only
  // once the engine has moved it.
  let projection = style?.projection ? structuredClone(style.projection) : null;
  let projectionKey = JSON.stringify(projection);
  let projectionMoved = false;
  function applyProjection() {
    if (projection !== null && typeof map.setProjection === 'function') map.setProjection(structuredClone(projection));
  }

  // Close up (M4, setCloseUp): the layers whose metadata says `'occ:closeUp': 'hide'` are hidden whatever their group,
  // and those with an `'occ:closeUpFilter'` draw only what it lets through, on top of their own filter. The visibility
  // each group was last given (setGroupVisibility) is what a hidden layer gets back.
  let closeUp = false;
  const groupVisible = new Map();
  const closeUpHidden = [...styleLayers.values()].filter(layer => layer.metadata?.['occ:closeUp'] === 'hide');
  const closeUpFiltered = [...styleLayers.values()].filter(layer => Array.isArray(layer.metadata?.['occ:closeUpFilter']));
  function layerVisibility(layer) {
    if (closeUp && layer.metadata?.['occ:closeUp'] === 'hide') return 'none';
    const group = layer.metadata?.['occ:group'];
    if (groupVisible.has(group)) return groupVisible.get(group) ? 'visible' : 'none';
    return layer.layout?.visibility ?? 'visible';
  }

  // Gives a group's visibility to a layer (setGroupVisibility): a hidden raster whose source reloads new tiles waits for
  // its `content` (showAfterReload, TRB-04) before it is shown, so each of its tiles is asked for once.
  function applyLayerVisibility(layer) {
    if (!map.getLayer(layer.id)) return;
    const next = layerVisibility(layer);
    if (next === 'visible' && reloadingRaster.has(layer.source) && map.getLayoutProperty(layer.id, 'visibility') === 'none') {
      showAfterReload.set(layer.id, layer);
      return;
    }
    showAfterReload.delete(layer.id);
    map.setLayoutProperty(layer.id, 'visibility', next);
  }

  function showReloadedLayers(sourceId) {
    for (const [layerId, layer] of [...showAfterReload]) {
      if (layer.source !== sourceId) continue;
      showAfterReload.delete(layerId);
      if (map.getLayer(layerId)) map.setLayoutProperty(layerId, 'visibility', layerVisibility(layer));
    }
  }

  // R4-SEGUIR: where the press of the next click began, and whether it travelled further than a click may.
  let press = null;
  function pressStarts(event) {
    const point = event?.point;
    press = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? { x: point.x, y: point.y, moved: false } : null;
  }
  function pressMoves(event) {
    const point = event?.point;
    if (press === null || press.moved || !point) return;
    if (Math.hypot(point.x - press.x, point.y - press.y) > CLICK_TOLERANCE_PX) press.moved = true;
  }
  // Round 3 of the QA of 2 December 2026 (rueda): a single notch of a mouse wheel (deltaY ±100 or ±400, as Chrome on
  // Windows sends it) is not a multiple of MapLibre's wheelZoomDelta, so its ScrollZoomHandler waits 40 ms to type it
  // and starts the zoom without keeping the event: its zoomstart carries no DOM event. The handler is active from that
  // start to 200 ms after the zoom ends; the moves the code makes never make it so.
  function wheelZooming() {
    try {
      return map?.scrollZoom?.isActive?.() === true;
    } catch {
      return false;
    }
  }

  function pressWasGesture(event) {
    if (press === null) return false;
    pressMoves(event);
    const moved = press.moved;
    press = null;
    return moved;
  }

  // The room cameraForBounds fits in: the canvas's CSS size less the padding (plus the map's own padding unless the
  // padding is absolute), as MapLibre's cameraForBoxAndBearing measures it; `true` while both sides keep some.
  function roomFor(padding, absolute) {
    const canvas = map?.getCanvas?.();
    const width = canvas?.clientWidth;
    const height = canvas?.clientHeight;
    if (!(width > 0) || !(height > 0)) return false;
    const pad = typeof padding === 'number'
      ? Object.fromEntries(INSET_SIDES.map(side => [side, padding])) : (padding ?? {});
    const own = absolute ? {} : (map.getPadding?.() ?? {});
    const side = key => (Number.isFinite(pad[key]) ? pad[key] : 0) + (Number.isFinite(own[key]) ? own[key] : 0);
    return width - side('left') - side('right') > 0 && height - side('top') - side('bottom') > 0;
  }

  function listen(type, handler) {
    map.on(type, handler);
    listeners.push([type, handler]);
  }

  try {
    ensureWorkerUrl(maplibre);
    map = new maplibre.Map({
      attributionControl: false,
      pixelRatio: Math.min(globalThis.devicePixelRatio || 1, 2),
      maxPitch: 65,
      minZoom: ENGINE_MIN_ZOOM,
      maxZoom: ENGINE_MAX_ZOOM,
      renderWorldCopies: false,
      canvasContextAttributes: { antialias: true },
      validateStyle: process.env.NODE_ENV !== 'production',
      // PR M2 (2026-11-28): a 150 ms symbol fade. With 0 (CN-18), every frame MapLibre draws starts and finishes a full
      // placement of every label; with a fade the placement runs again at most once per fade, in slices of a few
      // milliseconds, so the frames the animated traffic draws continuously cost no placement. The traffic itself is
      // never written every frame (CN-18), and while the 3D layer animates it, twice a second (core/OccMap.jsx).
      fadeDuration: 150,
      interactive,
      ...cameraOptions(camera),
      ...mapOptions,
      container,
      style: startStyle,
    });
  } catch (error) {
    const reason = isGpuError(maplibre, error) ? 'webgl' : 'error';
    // A missing WebGL2 is a fact of the browser; anything else is a fault worth a trace.
    if (reason === 'error') console.error('The OCC map could not start.', error);
    status = { engine: 'unavailable', basemap: 'off', reason };
    queueMicrotask(() => {
      if (!destroyed) onStatus?.({ ...status });
    });
  }

  if (map !== null) {
    liveEngines += 1;
    listen('style.load', () => {
      const restore = loadedOnce;
      loadedOnce = true;
      markStyleReady({ restore });
    });
    listen('webglcontextlost', () => {
      styleReady = false;
      gpuInfo = null;
      // The programs go with the context: they are warmed again once it is back (markStyleReady).
      stopProgramWarmup();
    });
    // MapLibre 6.16 rebuilds the style after this event and loads it on a later frame: restore on that style.load,
    // or now when the style is already there.
    listen('webglcontextrestored', () => {
      gpuInfo = null;
      if (map.isStyleLoaded()) markStyleReady({ restore: true });
    });
    listen('error', event => {
      if (event?.sourceId === BASEMAP_SOURCE_ID) {
        // A tile that failed is a hole to fill, never a missing base map by itself (FOLLOW-ALTITUD, 2026-11-28: a
        // network that cuts one request in four would show the notice at every load): it is asked for again once the
        // base map is up, and before that the first-tile timer and the TileJSON decide. An error without a tile is the
        // TileJSON: one that is missing says so and tries again; one that is up keeps the TileJSON it has, unless a
        // rebuilt style lost it (basemapLost, without a notice).
        if (event.tile) {
          if (rememberFailedTile(event.tile) && status.basemap === 'ok') scheduleTileReload();
        } else if (status.basemap !== 'ok') basemapMissing();
        else basemapLost();
      } else if (isGpuError(maplibre, event?.error)) {
        becomeUnavailable('webgl');
      } else {
        const sourceId = typeof event?.sourceId === 'string' ? event.sourceId : null;
        if (sourceId !== null && reloadingRaster.has(sourceId)) return;
        if (sourceId !== null && onSourceError?.({ sourceId, tile: event.tile ?? null, error: event.error }) === true) return;
        console.error(event?.error ?? event);
      }
    });
    listen('sourcedata', event => {
      if (event?.sourceDataType === 'content') {
        reloadingRaster.delete(event.sourceId);
        showReloadedLayers(event.sourceId);
      }
      keepAttributionClosed();
      if (event?.sourceId !== BASEMAP_SOURCE_ID) return;
      if (event.tile) basemapTile();
      else if (event.sourceDataType === 'metadata') basemapMetadata = true;
    });
    listen('styledata', keepAttributionClosed);
    const gesture = kind => {
      interacting = true;
      onUserGesture?.({ kind });
    };
    for (const [type, kind] of Object.entries(GESTURE_EVENTS)) {
      listen(type, event => {
        if (event?.originalEvent || (type === 'zoomstart' && wheelZooming())) gesture(kind);
      });
    }
    listen('movestart', event => {
      const key = event?.originalEvent;
      if (key?.type === 'keydown' && PAN_KEYS.has(key.key) && !key.shiftKey) gesture('pan');
    });
    listen('move', syncScaleUnit);
    // QA of 2026-11-29 (MON-RUEDA): MapLibre 6.16 ends a wheel or trackpad zoom with a moveend that carries no DOM
    // event, though its zoomstart carried the wheel's; a move a person's gesture started is theirs however it ends.
    listen('moveend', event => {
      const byUser = Boolean(event?.originalEvent) || interacting;
      interacting = false;
      onCamera?.(readCamera(), { byUser });
    });
    // At rest, the globe's programs (PERF-FLUIDEZ): the warm-up starts on the first idle of each painter (a context
    // restored brings a new one), asks for one frame so it sees the programs drawn, and links one per idle callback.
    if (projection !== null) {
      listen('idle', () => {
        const cache = map.painter?.programCache ?? null;
        if (cache === null) return;
        if (globeWarmupCache !== cache) {
          globeWarmup?.stop();
          // One wrapper on the cache: the Mercator warm-up (SEG-05) wraps nothing, and while one of its steps is on
          // the map the globe's warm-up neither notes its programs nor links one (globeProgramWarmup.js).
          globeWarmup = createGlobeProgramWarmup(map, { busy: () => programWarmup?.drawing?.() === true });
          globeWarmupCache = cache;
          map.triggerRepaint?.();
          return;
        }
        globeWarmup.kick();
      });
    }
    // SEG-05 (1-dic): at rest, the Mercator programs of the symbol layers not drawn yet (the ramp's words), one per idle
    // callback, on every map that warms its programs and has a painter (MapLibre makes it in the constructor); after
    // the globe's wrapper, on top of it, on Monitoreo.
    if (warmPrograms && map.painter?.programCache) {
      listen('idle', () => {
        const cache = map.painter?.programCache ?? null;
        if (cache === null) return;
        if (symbolWarmupCache !== cache) {
          symbolWarmup?.stop();
          symbolWarmup = createMercatorSymbolWarmup(map, { busy: () => programWarmup?.drawing?.() === true });
          symbolWarmupCache = cache;
          map.triggerRepaint?.();
          return;
        }
        symbolWarmup.kick();
      });
    }
    if (onIdle) listen('idle', () => onIdle());
    if (onRender) listen('render', () => onRender());
    listen('resize', () => {
      canvasSize = null;
      onResize?.();
    });
    if (onClick) {
      // R4-SEGUIR (QA of 2026-11-29): a press that travelled more than CLICK_TOLERANCE_PX is a gesture, not a click.
      // MapLibre checks this itself, but every jumpTo of «Seguir en 3D» stops its handlers and forgets where the press
      // began, so a drag to orbit fired a click where it was released (choosing the stand or aircraft there and ending
      // the follow). The engine keeps its own press.
      listen('mousedown', pressStarts);
      listen('touchstart', pressStarts);
      listen('mousemove', pressMoves);
      listen('touchmove', pressMoves);
      listen('click', event => {
        if (pressWasGesture(event)) return;
        onClick(pointerEvent(event));
      });
    }
    if (onDoubleClick) {
      listen('dblclick', event => onDoubleClick({ ...pointerEvent(event), preventDefault: () => event.preventDefault?.() }));
    }
    if (onPointerMove) {
      listen('mousemove', event => onPointerMove(pointerMoveEvent(event)));
      listen('mouseout', () => onPointerMove(null));
    }

    // An icon or a pattern the style names: the pixels go to MapLibre with what the resolver says of them (the pixel
    // ratio, whether it is an SDF, and where an image stretched around a text may stretch).
    if (imageResolver) {
      map.setMissingStyleImageResolver(id => {
        if (map === null || map.hasImage(id)) return;
        const image = imageResolver(id);
        if (!image) return;
        const { width, height, data, ...metadata } = image;
        map.addImage(id, { width, height, data }, metadata);
      });
    }

    map.addControl(new maplibre.NavigationControl({ visualizePitch: true }), 'top-right');
    addBottomControls();

    if (hasBasemap) {
      basemapTimer = setTimeout(() => {
        basemapTimer = null;
        if (status.basemap === 'loading') basemapMissing();
      }, BASEMAP_TIMEOUT_MS);
      ownerDocument.addEventListener('visibilitychange', onVisibilityChange);
    }
  }

  return {
    container,

    /** The MapLibre map, or `null` when it could not start, once it is unavailable and after destroy(). */
    get map() {
      return live() ? map : null;
    },

    status: () => ({ ...status }),

    isReady: () => live() && status.engine === 'ready',

    /**
     * Pixels covered by the page around the map: --occ-map-inset-* for the controls, and the camera padding, which is
     * `cameraPadding` when given (OccMap adds the control column's reserve at the right, QA of 2026-11-28, MON-14).
     */
    setInsets(insets, cameraPadding = insets) {
      const next = normalizeInsets(insets);
      for (const side of INSET_SIDES) container.style.setProperty(`--occ-map-inset-${side}`, `${next[side]}px`);
      if (live()) map.setPadding(normalizeInsets(cameraPadding));
    },

    /**
     * QA of 2026-11-28 (TRB-02): a window resized in one step re-measures the page's panels before MapLibre's own
     * throttled ResizeObserver resizes the map, so a camera fitted then would be fitted for the old canvas. This resizes
     * the map first when its container no longer has the size of its canvas (MapLibre then fires `resize`, and so
     * onResize); `true` when it did. MapLibre 6 keeps its transform private (`Map` has no `transform`): its
     * _resizeCanvas gives the canvas the CSS size of the transform, so the canvas stands in for it (2026-11-29).
     */
    syncSize() {
      if (!live()) return false;
      const box = map.getContainer?.();
      const canvas = map.getCanvas?.();
      if (!box || !canvas) return false;
      // MapLibre's _containerDimensions floors the container's size.
      const width = Math.floor(box.clientWidth);
      const height = Math.floor(box.clientHeight);
      if (!(width > 0 && height > 0) || (width === canvas.clientWidth && height === canvas.clientHeight)) return false;
      map.resize();
      return true;
    },

    /**
     * Shows or hides every layer of a layers-menu group (the slot markers are never shown). A hidden raster whose source
     * was just given new tiles (setRasterTiles) is shown once MapLibre has taken them (TRB-04, 2026-11-29).
     */
    setGroupVisibility(group, visible) {
      if (group === SLOT_GROUP) return;
      groupVisible.set(group, Boolean(visible));
      const layers = [...styleLayers.values()].filter(layer => layer.metadata?.['occ:group'] === group);
      whenStyleReady(() => {
        for (const layer of layers) applyLayerVisibility(layer);
      });
    },

    /**
     * Close up (M4: «Seguir en 3D» past zoom 19.5): `true` hides the labels that would crowd the followed aircraft (the
     * layers marked `'occ:closeUp': 'hide'`: every tag, the selection rings, the stand designators, the references'
     * words) and narrows those with an `'occ:closeUpFilter'` (the trails, the estimated rings and the «Demo» plates:
     * all but the followed aircraft's, which sat on its model's tail); `false` gives back what their groups show. One
     * call per change; nothing without a map.
     */
    setCloseUp(on) {
      const next = on === true;
      if (!live() || next === closeUp) return;
      closeUp = next;
      whenStyleReady(() => {
        for (const layer of closeUpHidden) {
          if (map.getLayer(layer.id)) map.setLayoutProperty(layer.id, 'visibility', layerVisibility(layer));
        }
        for (const layer of closeUpFiltered) {
          if (!map.getLayer(layer.id)) continue;
          const own = layer.filter ?? null;
          const narrowed = own === null ? layer.metadata['occ:closeUpFilter'] : ['all', own, layer.metadata['occ:closeUpFilter']];
          map.setFilter(layer.id, closeUp ? narrowed : own);
        }
      });
    },

    /** Whether the map is close up (setCloseUp). */
    isCloseUp() {
      return closeUp;
    },

    /**
     * The sky (M4: core/mapSky.js, on in the 3D views and while following in 3D): a MapLibre SkySpecification, or
     * null to take it away. MapLibre's setSky changes a property of the style, never the style (no setStyle). The same
     * sky again changes nothing; a map without one is never told to have none. Nothing without a map.
     */
    setSky(next) {
      if (!live()) return;
      const value = next == null ? null : structuredClone(next);
      const key = JSON.stringify(value);
      if (key === skyKey) return;
      sky = value;
      skyKey = key;
      whenStyleReady(applySky);
    },

    /** The sky set (setSky), a copy, or null. */
    getSky() {
      return sky === null ? null : structuredClone(sky);
    },

    /**
     * ANTICONGELAMIENTO-3D (2026-11-29): `on` takes the sky and its atmosphere away while the 3D watchdog lightens
     * «Seguir en 3D» (core/aircraft3d.js); off puts the sky set (setSky) back. The same answer changes nothing; a map
     * without a sky is never told to have none.
     */
    setSkySuppressed(on) {
      const next = on === true;
      if (!live() || next === skySuppressed) return;
      skySuppressed = next;
      if (sky !== null) whenStyleReady(applySky);
    },

    /** Whether the sky is taken away for now (setSkySuppressed). */
    isSkySuppressed() {
      return skySuppressed;
    },

    /**
     * ANTICONGELAMIENTO-3D (2026-11-29): `'reduced'` asks MapLibre for fewer tiles towards the horizon on every source
     * (setSourceTileLodParams with TILE_LOD.reduced), `'full'` for its own again. Kept across a context loss; the same
     * answer changes nothing.
     */
    setTileLod(next) {
      const value = next === 'reduced' ? 'reduced' : 'full';
      if (!live() || value === tileLod) return;
      tileLod = value;
      whenStyleReady(applyTileLod);
    },

    /** The tiles asked for (setTileLod): `'full'` or `'reduced'`. */
    getTileLod() {
      return tileLod;
    },

    /**
     * The projection (perf lane of 2026-11-28: Monitoreo's globe blends into Mercator at zooms derived from the fits,
     * style/occStyle.js: globeProjection): a MapLibre ProjectionSpecification, without a setStyle. It is not cheap:
     * MapLibre 6.16 compares the name of its projection with the `type` of the new one, which never match for an
     * expression, so each call destroys the projection, builds a new one and its transform, and reloads every source
     * (style.ts: setProjection, _applyProjection). Callers keep it stable (core/cameraPresets.js: stableGlobeBlend);
     * the same projection again changes nothing here. Nothing without a map or without a projection.
     */
    setProjection(next) {
      if (!live() || next == null) return;
      const value = structuredClone(next);
      const key = JSON.stringify(value);
      if (key === projectionKey) return;
      projection = value;
      projectionKey = key;
      projectionMoved = true;
      whenStyleReady(applyProjection);
    },

    /** The projection of the style or the last setProjection, a copy, or null. */
    getProjection() {
      return projection === null ? null : structuredClone(projection);
    },

    setData(sourceId, data) {
      whenStyleReady(() => {
        map.getSource(sourceId)?.setData(data);
      });
    },

    /**
     * Gives a raster source of the style new tile URL templates (PR M8: a satellite image pinned to the time GIBS
     * reports) and remembers them, so a style rebuilt without them after a context loss gets them back. The same tiles
     * again change nothing. Throws a TypeError for anything but a list of URL templates.
     */
    setRasterTiles(sourceId, tiles) {
      if (!Array.isArray(tiles) || tiles.length === 0 || !tiles.every(tile => typeof tile === 'string' && tile !== '')) {
        throw new TypeError(`setRasterTiles needs a list of tile URL templates for ${sourceId}`);
      }
      const list = Object.freeze([...tiles]);
      rasterTiles.set(sourceId, list);
      whenStyleReady(() => applyRasterTiles(sourceId, list));
    },

    /**
     * How many tiles MapLibre holds of the source `sourceId` that failed to load (hotfix of 2026-11-28: a frame of the
     * satellite loop GIBS answers with 404, which MapLibre 6.16 keeps quiet, tile_manager.ts `_loadTile`), read from its
     * tile manager; 0 without a map or a style, for a source it does not have, and for a raster source given new tiles
     * that it has not reloaded yet. It reads what MapLibre holds: no request.
     */
    failedTiles(sourceId) {
      return countTiles(sourceId, tile => tile?.state === 'errored');
    },

    /**
     * How many tiles MapLibre holds of the source `sourceId`, in any state (hotfix of 2026-11-28, HOTFIX-GOES-2: the
     * loop skips a satellite frame only when most of them failed), read the same guarded way as `failedTiles`.
     */
    heldTiles(sourceId) {
      return countTiles(sourceId, () => true);
    },

    /**
     * How many tiles MapLibre holds of the source `sourceId` that loaded (HOTFIX-GOES-2: a skipped satellite frame
     * shows again once most of its tiles load), read the same guarded way as `failedTiles`.
     */
    loadedTiles(sourceId) {
      return countTiles(sourceId, tile => tile?.state === 'loaded');
    },

    /**
     * Asks MapLibre once again for the tiles of the source `sourceId` that failed, and only those (HOTFIX-GOES-2:
     * MapLibre never asks again for an `errored` tile until the source reloads; map.refreshTiles, as the base map does).
     * Returns how many it asked for: 0 without a map or a style, while a raster source given new tiles reloads, or with
     * no failed tile.
     */
    reloadFailedTiles(sourceId) {
      if (!styleReady) return 0;
      const ids = [];
      for (const tile of heldTilesOf(sourceId)) {
        const canonical = tile?.tileID?.canonical;
        if (tile?.state !== 'errored' || !['x', 'y', 'z'].every(key => Number.isInteger(canonical?.[key]))) continue;
        ids.push({ x: canonical.x, y: canonical.y, z: canonical.z });
      }
      if (ids.length === 0) return 0;
      try {
        map.refreshTiles(sourceId, ids);
      } catch (error) {
        console.error(`The OCC map could not ask again for the tiles of ${sourceId}.`, error);
        return 0;
      }
      return ids.length;
    },

    /** Applies a GeoJSONSourceDiff; the promise settles when MapLibre has taken it (or at once without a map). */
    updateData(sourceId, diff) {
      return new Promise((resolve, reject) => {
        whenStyleReady(() => {
          const source = map.getSource(sourceId);
          if (!source) resolve();
          else Promise.resolve(source.updateData(diff)).then(resolve, reject);
        }, resolve);
      });
    },

    /** Merges `state` into a feature's state and remembers it, so it survives a context loss. */
    setFeatureState(sourceId, id, state) {
      const key = stateKey(sourceId, id);
      const entry = featureStates.get(key) ?? { source: sourceId, id, state: {} };
      entry.state = { ...entry.state, ...state };
      featureStates.set(key, entry);
      whenStyleReady(() => applyFeatureState(sourceId, id, state));
    },

    /**
     * Removes one key of a feature's state (`id` and `key`), a feature's whole state (no `key`) or every state of the
     * source (neither). A key without a feature id throws a TypeError and changes nothing: MapLibre refuses that
     * combination and removes nothing, and what the engine remembers, which it puts back after a context loss, must
     * stay what the map shows. As in MapLibre, an empty key counts as no key.
     */
    removeFeatureState(sourceId, id, key) {
      if (key && typeof id !== 'string' && typeof id !== 'number') {
        throw new TypeError(`removeFeatureState needs a feature id to remove the key "${key}", as MapLibre does`);
      }
      for (const [entryKey, entry] of featureStates) {
        if (entry.source !== sourceId || (id !== undefined && entryKey !== stateKey(sourceId, id))) continue;
        if (!key) featureStates.delete(entryKey);
        else {
          const rest = { ...entry.state };
          delete rest[key];
          entry.state = rest;
        }
      }
      whenStyleReady(() => {
        if (map.getSource(sourceId)) map.removeFeatureState(id === undefined ? { source: sourceId } : { source: sourceId, id }, key);
      });
    },

    /**
     * Gives a layer of the style `filter` in place of its own (`null` takes it away; N29: the stand labels leave out
     * the selected stand's). MapLibre keeps it in the style it rebuilds after a context loss or a worker restart, as it
     * keeps the zoom ranges, so the engine has nothing to put back. A layer the style lacks is left alone.
     */
    setFilter(layerId, filter) {
      whenStyleReady(() => {
        if (map.getLayer(layerId)) map.setFilter(layerId, filter ?? null);
      });
    },

    /**
     * Sets one paint property of a layer of the style (lane M7: the raster-opacity of a frame of a weather loop, the
     * saturation of the loop's band). MapLibre takes the same value again as no change. Not remembered: the loop's
     * clock sets it again on its next frame, also after a context loss. A layer the style lacks is left alone.
     */
    setPaint(layerId, property, value) {
      whenStyleReady(() => {
        if (map.getLayer(layerId)) map.setPaintProperty(layerId, property, value);
      });
    },

    /** Sets the zoom range of the layers whose metadata names a threshold: `{ polygons, codes, threeLine }`. */
    applyThresholds(thresholds) {
      const ranges = [];
      for (const layer of styleLayers.values()) {
        const minName = layer.metadata?.['occ:minThreshold'];
        const maxName = layer.metadata?.['occ:maxThreshold'];
        if (minName === undefined && maxName === undefined) continue;
        const minzoom = minName === undefined ? layer.minzoom ?? 0 : thresholds?.[minName];
        const maxzoom = maxName === undefined ? layer.maxzoom ?? 24 : thresholds?.[maxName];
        if (Number.isFinite(minzoom) && Number.isFinite(maxzoom)) ranges.push([layer.id, minzoom, maxzoom]);
      }
      for (const [id, minzoom, maxzoom] of ranges) zoomRanges.set(id, [minzoom, maxzoom]);
      whenStyleReady(() => {
        for (const [id, minzoom, maxzoom] of ranges) {
          if (map.getLayer(id)) map.setLayerZoomRange(id, minzoom, maxzoom);
        }
      });
    },

    setClusterOptions(sourceId, options) {
      whenStyleReady(() => {
        map.getSource(sourceId)?.setClusterOptions?.(options);
      });
    },

    /**
     * The camera that fits `bounds`, as MapLibre's cameraForBounds answers. North up with `absolutePadding` while the
     * globe is drawn (M8, QA of 2026-11-28: MON-02, MON-14), the fit is Web Mercator's (cameraPresets.js:
     * mercatorCameraForBounds), since MapLibre's globe helper ignores asymmetric padding and every view is drawn flat.
     * The viewport is the canvas's CSS size, as getViewport reads it (MapLibre 6 has no public `transform`).
     */
    cameraForBounds(bounds, options) {
      if (!live()) return null;
      const canvas = map.getCanvas?.();
      const width = canvas?.clientWidth;
      const height = canvas?.clientHeight;
      // Without room (canFit) MapLibre answers nothing but a «Map cannot fit within canvas» warning (TRB, 29 November).
      if (!roomFor(options?.padding, options?.absolutePadding === true)) return null;
      if (options?.absolutePadding && !options.bearing && width > 0 && height > 0 && globeRendering()) {
        const pad = typeof options.padding === 'number'
          ? Object.fromEntries(INSET_SIDES.map(side => [side, options.padding])) : options.padding;
        return mercatorCameraForBounds(bounds, { width, height, padding: pad,
          maxZoom: Number.isFinite(options.maxZoom) ? options.maxZoom : map.getMaxZoom?.() ?? ENGINE_MAX_ZOOM });
      }
      return map.cameraForBounds(bounds, options) ?? null;
    },

    /**
     * Whether a box can be fitted in the map with `padding` (`{ top, right, bottom, left }` or a number, in px, the
     * camera padding cameraForBounds is given with `absolutePadding`): `false` while the canvas has no size (a map
     * created in a container not laid out yet) or the padding leaves no width or no height, the cases in which MapLibre
     * warns «Map cannot fit within canvas» (TRB, QA of 29 November 2026). OccMap refits once a resize gives it room.
     */
    canFit(padding) {
      return live() && roomFor(padding, true);
    },

    fitBounds(bounds, options) {
      if (live()) map.fitBounds(bounds, options);
    },

    flyTo(options) {
      if (live()) map.flyTo(options);
    },

    easeTo(options) {
      if (live()) map.easeTo(options);
    },

    jumpTo(options) {
      if (!live()) return;
      // «Seguir en 3D» (FOLLOW-ALTITUD): the pivot's height decides how deep the base map's tiles go (ORBIT_AIR_TILES).
      followAltitude(options?.elevation);
      map.jumpTo(options);
    },

    /** `{ center: [lng, lat], zoom, bearing, pitch }`, or `null` without a map. */
    getCamera() {
      return live() ? readCamera() : null;
    },

    /**
     * «Seguir en 3D» (CN-30): `true` hands the gestures to the orbit of follow mode (OccMap): MapLibre's own drag, rotate,
     * zoom, double click and keys stop, the tilt may reach 85° and the centre may stand above the ground (the followed
     * aircraft in the air) and the zoom 22 (M4, «Muy cerca»); `false` gives them back as they were. While it is on, a
     * jump whose `elevation` puts the pivot in the air lowers the map's maxZoom for the base map's tiles
     * (ORBIT_AIR_TILES, FOLLOW-ALTITUD). Nothing without a map.
     */
    setOrbitMode(on) {
      if (!live()) return;
      const handlers = ['dragPan', 'dragRotate', 'scrollZoom', 'touchZoomRotate', 'doubleClickZoom', 'keyboard', 'boxZoom',
        'touchPitch'];
      if (on === true) {
        if (orbitSaved !== null) return;
        orbitSaved = {
          handlers: handlers.filter(name => map[name]?.isEnabled?.() === true),
          maxPitch: map.getMaxPitch?.() ?? null,
          maxZoom: map.getMaxZoom?.() ?? null,
          clamped: map.getCenterClampedToGround?.() ?? null,
        };
        for (const name of orbitSaved.handlers) map[name].disable();
        map.setMaxPitch?.(85);
        // M4 (2026-11-27): «Muy cerca» and the ultra zoom reach 22 (kinematics/orbitCamera.js: ORBIT.maxZoom).
        map.setMaxZoom?.(ORBIT.maxZoom);
        map.setCenterClampedToGround?.(false);
        return;
      }
      if (orbitSaved === null) return;
      // In the air, the map's maxZoom and its own constrain come back first (FOLLOW-ALTITUD).
      setOrbitAir(false);
      const saved = orbitSaved;
      orbitSaved = null;
      // The zoom limit first: the jump below ends a move, and limits that waited for it (setCameraLimits with afterMove)
      // then apply on top of it rather than under it. setMaxZoom eases a camera beyond the old limit back within it.
      if (Number.isFinite(saved.maxZoom)) map.setMaxZoom?.(saved.maxZoom);
      map.jumpTo?.({ elevation: 0 });
      map.setCenterClampedToGround?.(saved.clamped ?? true);
      if (Number.isFinite(saved.maxPitch)) map.setMaxPitch?.(saved.maxPitch);
      for (const name of saved.handlers) map[name]?.enable?.();
    },

    /**
     * The camera's limits (M9: a map fixed on the airport lets its camera go while it follows an aircraft):
     * `{ maxBounds, minZoom, maxZoom }`, each `null` for none (bounds) or the engine's own (zoom). With `afterMove`, a
     * move on the way (the flight back of «Seguir en 3D», a drag) ends first, so the new bounds do not cut it short; a
     * later call replaces a wait not yet applied. Nothing without a map.
     */
    setCameraLimits(limits = {}, { afterMove = false } = {}) {
      if (!live()) return;
      dropLimitsWaiter();
      if (afterMove && map.isMoving?.() === true) {
        limitsWaiter = () => {
          limitsWaiter = null;
          map.off('moveend', handler);
          if (live()) applyLimits(limits);
        };
        const handler = limitsWaiter;
        map.on('moveend', handler);
        return;
      }
      applyLimits(limits);
    },

    /** Whether the camera is moving now, by a person or by a move the code made (MapLibre's isMoving). */
    isMoving() {
      return live() && map.isMoving?.() === true;
    },

    /** Whether a person is moving the map now (see `onUserGesture`): a move then must not take the camera from them. */
    isInteracting() {
      return live() && interacting;
    },

    /** The size of the map on screen, `{ width, height }` in CSS px, or `null` without a map or before it has one. */
    getViewport() {
      if (!live()) return null;
      const canvas = map.getCanvas();
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      return width > 0 && height > 0 ? { width, height } : null;
    },

    /** What the map shows, `[[west, south], [east, north]]` (the box around it when tilted), or `null` without a map. */
    getBounds() {
      if (!live()) return null;
      const bounds = map.getBounds();
      return [[bounds.getWest(), bounds.getSouth()], [bounds.getEast(), bounds.getNorth()]];
    },

    /**
     * What the map shows in the area that `insets` (`{ top, right, bottom, left }` in px, as setInsets takes them)
     * leave in sight: the box around the corners of that free rectangle, `[[west, south], [east, north]]`, or `null`
     * without a map or when the insets leave no room. The page's panels hide what lies under them. It never reaches
     * past getBounds(), which stops at the horizon of a tilted map, where unproject has no ground to answer.
     */
    getVisibleBounds(insets) {
      if (!live()) return null;
      const area = areaInSight(insets);
      if (area === null) return null;
      const [[left, top], [right, bottom]] = area;
      const corners = [[left, top], [right, top], [right, bottom], [left, bottom]].map(point => map.unproject(point));
      const lngs = corners.map(corner => corner.lng);
      const lats = corners.map(corner => corner.lat);
      if (![...lngs, ...lats].every(Number.isFinite)) return null;
      const whole = map.getBounds();
      return [
        [Math.max(Math.min(...lngs), whole.getWest()), Math.max(Math.min(...lats), whole.getSouth())],
        [Math.min(Math.max(...lngs), whole.getEast()), Math.min(Math.max(...lats), whole.getNorth())],
      ];
    },

    /**
     * What MapLibre draws of `layers` in the area that `insets` leave in sight, as queryRenderedFeatures answers it (a
     * feature drawn in two tiles comes twice): `[]` without a map, before the style has loaded, when the insets leave
     * no room or when the style has none of the layers. A layer the style lacks is not queried (MapLibre would answer
     * nothing and fire an error). Right after a move the tiles of the new zoom may still be loading: the answer is final
     * on the next idle (onIdle).
     */
    renderedFeatures(layers, insets) {
      if (!live() || !styleReady) return [];
      const ids = (layers ?? []).filter(id => map.getLayer(id));
      const area = ids.length === 0 ? null : areaInSight(insets);
      return area === null ? [] : map.queryRenderedFeatures(area, { layers: ids });
    },

    /**
     * What MapLibre draws of `layers` in `box` (`[[left, top], [right, bottom]]`, CSS pixels from the canvas's top-left
     * corner), as queryRenderedFeatures answers it: for a symbol layer, the words it placed there (QA 2026-11-28: the
     * words under a tag of the traffic, style/labelPriority.js; the route under the pointer). `[]` without a map, before
     * the style has loaded or when the style has none of the layers or hides them all; a layer the style lacks or hides
     * is never queried (QA-PANORAMA-3: a hidden layer answers nothing, so asking would only cost the frame).
     */
    featuresIn(box, layers) {
      if (!live() || !styleReady || !Array.isArray(box)) return [];
      const ids = (layers ?? []).filter(shown);
      return ids.length === 0 ? [] : map.queryRenderedFeatures(box, { layers: ids });
    },

    /** Whether the style has the layer `id` and shows it (its visibility is not 'none'); false before it has loaded. */
    layerShown(id) {
      return live() && styleReady && shown(id);
    },

    /** The top feature of a pickable layer under `point`: `{ kind, id, feature }` from `occ:pick` / `occ:pickId`. */
    pickAt,

    /** Zooms into a cluster. MapLibre 6 answers the expansion zoom with a promise. */
    async expandCluster(sourceId, clusterId, lngLat) {
      if (!live() || !styleReady) return false;
      const source = map.getSource(sourceId);
      if (typeof source?.getClusterExpansionZoom !== 'function') return false;
      let zoom;
      try {
        zoom = await source.getClusterExpansionZoom(clusterId);
      } catch {
        return false;
      }
      if (!live()) return false;
      map.easeTo({ center: lngLat, zoom, duration: CLUSTER_EASE_MS });
      return true;
    },

    /**
     * Shows or takes out an optional part of the style (`options.optional`, CLIMA-OPCIONAL): `true` adds its sources and
     * layers where the style puts them, `false` removes them, so a part that is off asks for nothing and holds no
     * source. The same value again changes nothing; an unknown part is ignored. Kept through context losses.
     */
    setOptionalShown(id, shown) {
      const part = optionalParts.get(id);
      const next = shown === true;
      if (!part || part.shown === next) return;
      part.shown = next;
      whenStyleReady(() => {
        if (part.shown !== next) return;
        if (next) addOptionalNow(id);
        else removeOptionalNow(id);
      });
    },

    /** Whether an optional part of the style is shown (setOptionalShown); false for an unknown one. */
    isOptionalShown(id) {
      return optionalParts.get(id)?.shown === true;
    },

    /** Adds a custom layer at the top of `slot` (below the next slot's marker) and keeps it through context losses. */
    addCustomLayer(layer, slot) {
      nextSlot(slot);
      customLayers.set(layer.id, { layer, slot });
      whenStyleReady(() => addCustomLayerNow(layer.id));
    },

    removeCustomLayer(id) {
      customLayers.delete(id);
      whenStyleReady(() => {
        if (map.getLayer(id)) map.removeLayer(id);
      });
    },

    /**
     * The GPU the map draws with (PR M2: the frame meter and the visual suite's GPU runs), `{ renderer, vendor }` as
     * WebGL reports them (unmasked where the browser allows it), or null without a map or a context. Read once per
     * WebGL context (2026-11-28, PERF-MONITOREO: getExtension and two getParameter stall the GPU pipeline ~10 ms on an
     * Intel UHD, and the meter asked every FRAME_METER_READ_MS); a context loss, its restore or another context reads
     * it again.
     */
    rendererInfo() {
      if (!live()) return null;
      const gl = map.painter?.context?.gl ?? null;
      if (!gl || typeof gl.getParameter !== 'function') return null;
      if (gpuInfo?.gl !== gl) {
        const debug = typeof gl.getExtension === 'function' ? gl.getExtension('WEBGL_debug_renderer_info') : null;
        const renderer = gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
        const vendor = gl.getParameter(debug ? debug.UNMASKED_VENDOR_WEBGL : gl.VENDOR);
        gpuInfo = { gl, renderer: typeof renderer === 'string' ? renderer : null,
          vendor: typeof vendor === 'string' ? vendor : null };
      }
      return { renderer: gpuInfo.renderer, vendor: gpuInfo.vendor };
    },

    /**
     * What MapLibre has to go through each frame (PR M2, 2026-11-28: the map lab's CPU profile of «Seguir en 3D»), or
     * null without a style: `{ zoom, pitch, layers, sources: [{ id, tiles }] }`, the layers it draws at this zoom and,
     * for each source one of them reads, the tiles it holds for the frame. Read from MapLibre's internals, for the lab.
     * FOLLOW-ALTITUD (2026-11-28): also `elevation`, the height of the camera's centre in metres (the followed aircraft's
     * in the air, or null), and each source's tiles by their zoom (`byZoom`: `{ [z]: count }`) and, past the source's
     * own zoom, by the zoom MapLibre reparses them at (`overscaled`: each one a request of its own for the same tile).
     * SEG-05 (2026-11-29): and `programWarmup`, the state of the warm-up of MapLibre's programs.
     */
    renderStats() {
      const style = live() ? map.style : null;
      if (!style?._layers) return null;
      const zoom = map.getZoom();
      const layers = Object.values(style._layers).filter(layer => layer.type !== 'custom' && !layer.isHidden?.(zoom));
      const used = new Set(layers.map(layer => layer.source).filter(Boolean));
      const managers = style.tileManagers ?? style.sourceCaches ?? {};
      const sources = [...used].map(id => {
        const ids = managers[id]?.getRenderableIds?.() ?? null;
        if (ids === null) return { id, tiles: null, byZoom: null, overscaled: null };
        const byZoom = {};
        const overscaled = {};
        for (const key of ids) {
          const tileID = managers[id].getTileByID?.(key)?.tileID ?? null;
          const z = tileID?.canonical?.z;
          if (Number.isFinite(z)) byZoom[z] = (byZoom[z] ?? 0) + 1;
          if (Number.isFinite(tileID?.overscaledZ) && tileID.overscaledZ > z) {
            overscaled[tileID.overscaledZ] = (overscaled[tileID.overscaledZ] ?? 0) + 1;
          }
        }
        return { id, tiles: ids.length, byZoom, overscaled };
      });
      const elevation = map.getCenterElevation?.();
      // SEG-05: where the warm-up of MapLibre's programs is: 'waiting' for the first idle, 'running', 'done',
      // 'cancelled' or 'skipped' (programWarmup.js), or null when it is off.
      let warmup = programWarmup?.state() ?? null;
      if (warmupOnIdle !== null) warmup = 'waiting';
      return { zoom, pitch: map.getPitch(), elevation: Number.isFinite(elevation) ? elevation : null, layers: layers.length,
        sources, programWarmup: warmup };
    },

    /** The pixel ratio the map draws at, or null without a map (PR M7: the 3D governor lowers it). */
    getPixelRatio() {
      return live() && typeof map.getPixelRatio === 'function' ? map.getPixelRatio() : null;
    },

    setPixelRatio(ratio) {
      if (live() && Number.isFinite(ratio) && ratio > 0 && typeof map.setPixelRatio === 'function') map.setPixelRatio(ratio);
    },

    /** Replaces the custom attribution (for example when a traffic source becomes active). */
    setAttribution(html) {
      customAttribution = html;
      if (!live()) return;
      map.removeControl(scaleControl);
      map.removeControl(attributionControl);
      addBottomControls();
    },

    /**
     * The words MapLibre puts on the canvas and its controls (`{ 'Map.Title': …, 'NavigationControl.ZoomIn': … }`), in
     * the screen's language once it changes (TRA-09, PAN-14, POS-08; QA of 2026-11-28). MapLibre 6.16 has no public
     * setLocale: it reads `map._locale` whenever a control draws (the scale on every move, the attribution when it is
     * added again), so the engine merges the new words there and writes them in place on what is already drawn (the
     * canvas's label, the zoom and compass buttons, the attribution's button), without taking any control away.
     */
    setLocale(locale) {
      if (!live() || locale === null || typeof locale !== 'object') return;
      map._locale = { ...map._locale, ...locale };
      const words = key => (typeof map._locale?.[key] === 'string' ? map._locale[key] : null);
      const label = (element, key) => {
        const text = words(key);
        if (!element || text === null) return;
        element.title = text;
        element.setAttribute('aria-label', text);
      };
      const title = words('Map.Title');
      if (title !== null) map.getCanvas?.()?.setAttribute('aria-label', title);
      label(container.querySelector('.maplibregl-ctrl-zoom-in'), 'NavigationControl.ZoomIn');
      label(container.querySelector('.maplibregl-ctrl-zoom-out'), 'NavigationControl.ZoomOut');
      label(container.querySelector('.maplibregl-ctrl-compass'), 'NavigationControl.ResetBearing');
      label(container.querySelector('.maplibregl-ctrl-attrib-button'), 'AttributionControl.ToggleAttribution');
    },

    setCursor(cursor) {
      if (live()) map.getCanvas().style.cursor = cursor ?? '';
    },

    project(lngLat) {
      return live() ? map.project(lngLat) : null;
    },

    /**
     * Resolves `true` after the next frame MapLibre draws with nothing left to load, place or move (its `idle`
     * event, after a repaint asked for here), and `false` without a map or when the engine is destroyed first. The
     * visual suite waits on it before it takes a screenshot.
     */
    whenIdle() {
      if (!live()) return Promise.resolve(false);
      return new Promise(resolve => {
        const waiter = { settle: resolve };
        waiter.onIdle = () => {
          idleWaiters.delete(waiter);
          resolve(true);
        };
        idleWaiters.add(waiter);
        map.once('idle', waiter.onIdle);
        map.triggerRepaint();
      });
    },

    /**
     * Removes the map, its listeners, its timers and its container; safe to call twice. MapLibre observes the size of
     * its own container, so the engine has no ResizeObserver of its own to disconnect.
     */
    destroy() {
      if (destroyed) return;
      destroyed = true;
      gpuInfo = null;
      stopBasemapRecovery();
      releaseMap();
      customLayers.clear();
      featureStates.clear();
      rasterTiles.clear();
      container.remove();
    },
  };
}
