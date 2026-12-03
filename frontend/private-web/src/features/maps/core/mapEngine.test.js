import { afterEach, describe, expect, it, vi } from 'vitest';
import { GPUInitializationError, createFakeMapLibre } from '../../../../tests/fakeMapLibre';
import { createImageResolver } from '../style/mapImages';
import { buildOccStyle, globeProjection, groupLayerIds } from '../style/occStyle';
import {
  BASEMAP_RETRY_DELAYS_MS, BASEMAP_TILE_RELOAD_MS, BASEMAP_TIMEOUT_MS, createMapEngine, ENGINE_MAX_ZOOM, ENGINE_MIN_ZOOM,
  liveEngineCount, ORBIT_AIR_TILES, TILE_LOD,
} from './mapEngine';
import { BASEMAP_SOURCE_ID } from '../style/basemapLayers';
import { mercatorCameraForBounds } from './cameraPresets';
import { occSky } from './mapSky';
import { MAPLIBRE_WORKER_URL } from './workerUrl';

// Point stands with clusters, their codes behind a derived threshold, and flights: enough to exercise every call.
const OVERLAY = {
  sources: {
    'occ-stands': { type: 'geojson', promoteId: 'code', cluster: true, clusterRadius: 40 },
    'occ-flights': { type: 'geojson', promoteId: 'id' },
  },
  layers: [
    {
      slot: 'stands', id: 'occ-stand-clusters', type: 'circle', source: 'occ-stands', filter: ['has', 'point_count'],
      metadata: { 'occ:group': 'stands', 'occ:pick': 'cluster', 'occ:pickId': 'cluster_id', 'occ:maxThreshold': 'polygons' },
    },
    {
      slot: 'stands', id: 'occ-stand-points', type: 'circle', source: 'occ-stands', filter: ['!', ['has', 'point_count']],
      metadata: { 'occ:group': 'stands', 'occ:pick': 'stand', 'occ:pickId': 'code' },
    },
    {
      slot: 'standLabels', id: 'occ-stand-codes', type: 'symbol', source: 'occ-stands', minzoom: 13, maxzoom: 22,
      layout: { 'text-field': ['get', 'code'], 'text-font': ['Noto Sans Bold'] },
      metadata: { 'occ:group': 'stands', 'occ:minThreshold': 'codes' },
    },
    {
      slot: 'traffic', id: 'occ-flights', type: 'circle', source: 'occ-flights',
      metadata: { 'occ:group': 'traffic', 'occ:pick': 'flight' },
    },
  ],
};
const STYLE = buildOccStyle({ overlays: [OVERLAY] });
const STANDS = {
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: { code: 'A1' }, geometry: { type: 'Point', coordinates: [-68.3655, 18.5701] } }],
};
const squareRasterizer = (shape, pixelRatio) => {
  const width = Math.round(shape.width * pixelRatio);
  const height = Math.round(shape.height * pixelRatio);
  return { width, height, alpha: new Uint8ClampedArray(width * height).fill(255, width * 4, width * 8) };
};

const engines = [];

function setup({ fake = createFakeMapLibre(), style = STYLE, ...options } = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const engine = createMapEngine({ maplibre: fake.module, host, style, ...options });
  engines.push(engine);
  return { engine, host, fake, state: fake.state, map: fake.state.maps.at(-1) ?? null };
}

const ready = context => {
  context.state.emit(context.map, 'style.load');
  return context;
};

afterEach(() => {
  engines.splice(0).forEach(engine => engine.destroy());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('map engine', () => {
  it('sets the worker URL before creating the map and passes the engine map options', () => {
    const { engine, host, map, state } = setup({ camera: { center: [-68.3634, 18.5674], zoom: 15, pitch: 0 } });
    expect(state.calls.map(call => call.fn)).toEqual(['setWorkerUrl', 'prewarm', 'Map']);
    expect(state.calls[0].args).toEqual([MAPLIBRE_WORKER_URL]);
    expect(map.options).toMatchObject({
      attributionControl: false,
      pixelRatio: 1,
      maxPitch: 65,
      minZoom: 4.5,
      maxZoom: 19.5,
      renderWorldCopies: false,
      canvasContextAttributes: { antialias: true },
      validateStyle: true,
      // PR M2: a 150 ms fade, so the frames drawn continuously do not each pay a full placement of the labels.
      fadeDuration: 150,
      interactive: true,
      center: [-68.3634, 18.5674],
      zoom: 15,
      pitch: 0,
    });
    expect(map.options.style).toBe(STYLE);
    // The engine's own container, inside the host.
    expect(map.options.container).toBe(engine.container);
    expect(engine.container.classList.contains('occ-map-engine')).toBe(true);
    expect(engine.container.parentElement).toBe(host);

    // The pixel ratio is capped at 2; the map lab's options come last; bounds become a fit.
    vi.stubGlobal('devicePixelRatio', 3);
    const lab = setup({
      camera: { bounds: [[-68.38, 18.55], [-68.34, 18.58]], padding: 40 }, interactive: false, mapOptions: { fadeDuration: 0 },
    });
    expect(lab.map.options).toMatchObject({
      pixelRatio: 2, fadeDuration: 0, interactive: false, bounds: [[-68.38, 18.55], [-68.34, 18.58]],
      fitBoundsOptions: { padding: 40 },
    });
    expect(lab.state.calls.map(call => call.fn)).toEqual(['setWorkerUrl', 'prewarm', 'Map']);
  });

  it('reports unavailable (webgl) when the constructor throws GPUInitializationError and creates no map', async () => {
    const before = liveEngineCount();
    const onStatus = vi.fn();
    const { engine, state, host } = setup({
      fake: createFakeMapLibre({ constructorError: new GPUInitializationError() }), onStatus,
    });
    expect(state.maps).toHaveLength(0);
    expect(engine.map).toBeNull();
    expect(engine.status()).toEqual({ engine: 'unavailable', basemap: 'off', reason: 'webgl' });
    expect(engine.isReady()).toBe(false);
    expect(liveEngineCount()).toBe(before);
    expect(host.contains(engine.container)).toBe(true);
    // Reported in a microtask, after the caller has its engine.
    expect(onStatus).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(onStatus).toHaveBeenCalledExactlyOnceWith({ engine: 'unavailable', basemap: 'off', reason: 'webgl' });

    // Every call is harmless without a map.
    engine.setData('occ-stands', STANDS);
    engine.setInsets({ top: 10 });
    await expect(engine.updateData('occ-flights', { add: [] })).resolves.toBeUndefined();
    await expect(engine.expandCluster('occ-stands', 1, [0, 0])).resolves.toBe(false);
    expect(engine.pickAt([1, 2])).toBeNull();
    expect(engine.getCamera()).toBeNull();
    expect(engine.cameraForBounds([[0, 0], [1, 1]])).toBeNull();

    // Any other constructor failure is unavailable too, with reason «error» and a trace.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const other = setup({ fake: createFakeMapLibre({ constructorError: new Error('Invalid style') }) });
    expect(other.engine.status()).toEqual({ engine: 'unavailable', basemap: 'off', reason: 'error' });
    expect(error).toHaveBeenCalledOnce();
  });

  it('is ready on style.load, not on idle', () => {
    const onStatus = vi.fn();
    const { engine, map, state } = setup({ onStatus });
    expect(engine.status()).toEqual({ engine: 'starting', basemap: 'loading', reason: null });
    state.emit(map, 'idle');
    expect(engine.isReady()).toBe(false);
    expect(onStatus).not.toHaveBeenCalled();
    state.emit(map, 'style.load');
    expect(engine.isReady()).toBe(true);
    expect(onStatus).toHaveBeenCalledExactlyOnceWith({ engine: 'ready', basemap: 'loading', reason: null });
  });

  it('reports a degraded base map on an openmaptiles error and after 8 s without tiles, without hiding the map', () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onStatus = vi.fn();
    const { engine, map, state } = ready(setup({ onStatus }));
    vi.advanceTimersByTime(BASEMAP_TIMEOUT_MS - 1);
    expect(engine.status().basemap).toBe('loading');
    vi.advanceTimersByTime(1);
    expect(engine.status()).toEqual({ engine: 'ready', basemap: 'degraded', reason: null });
    expect(onStatus).toHaveBeenLastCalledWith({ engine: 'ready', basemap: 'degraded', reason: null });
    // A chip, not a fallback: the map stays.
    expect(engine.isReady()).toBe(true);
    expect(engine.map).toBe(map);
    expect(engine.container.isConnected).toBe(true);
    expect(engine.container.style.display).toBe('');

    // A tile of the base map brings it back; an error of another source does not touch it; once the base map is up, one
    // of its own is a hole to fill (2026-11-28: a reload of the source), not a missing base map.
    state.emit(map, 'sourcedata', { sourceId: 'openmaptiles', tile: {} });
    expect(engine.status().basemap).toBe('ok');
    state.emit(map, 'error', { sourceId: 'occ-stands', error: new Error('Bad GeoJSON') });
    expect(engine.status().basemap).toBe('ok');
    state.emit(map, 'error', { sourceId: 'openmaptiles', error: new Error('Failed to fetch') });
    expect(engine.status()).toEqual({ engine: 'ready', basemap: 'ok', reason: null });
    // An error before the first tile is a missing base map.
    const failing = ready(setup());
    failing.state.emit(failing.map, 'error', { sourceId: 'openmaptiles', error: new Error('Failed to fetch') });
    expect(failing.engine.status()).toEqual({ engine: 'ready', basemap: 'degraded', reason: null });

    // A first tile in time means the timer never fires.
    const early = ready(setup());
    early.state.emit(early.map, 'sourcedata', { sourceId: 'openmaptiles', tile: {} });
    vi.advanceTimersByTime(BASEMAP_TIMEOUT_MS * 2);
    expect(early.engine.status().basemap).toBe('ok');
    // Source data without a tile (the TileJSON arriving) is not a tile.
    const metadataOnly = setup();
    metadataOnly.state.emit(metadataOnly.map, 'sourcedata', { sourceId: 'openmaptiles', sourceDataType: 'metadata' });
    expect(metadataOnly.engine.status().basemap).toBe('loading');
  });

  describe('base-map recovery (2026-11-28)', () => {
    const TILEJSON = 'https://tiles.openfreemap.org/planet';
    const basemapSource = map => map.getSource('openmaptiles');
    const reloads = map => map.calls.filter(call => call.method === 'setUrl' || call.method === 'setTiles');
    const fail = (state, map, extra = {}) =>
      state.emit(map, 'error', { sourceId: 'openmaptiles', error: new Error('net::ERR_CONNECTION_RESET'), ...extra });
    const setVisibility = value => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    afterEach(() => {
      delete document.visibilityState;
    });

    it('retries a failing base map with back-off through setUrl and goes back to ok on its first tile', () => {
      vi.useFakeTimers();
      const onStatus = vi.fn();
      const { engine, map, state } = ready(setup({ onStatus }));
      fail(state, map);
      expect(engine.status().basemap).toBe('degraded');

      // 2 s, 5 s, 10 s, then every 30 s: the same TileJSON URL again, and nothing else.
      const calls = map.calls.length;
      const delays = [...BASEMAP_RETRY_DELAYS_MS, 30000, 30000];
      expect(delays).toEqual([2000, 5000, 10000, 30000, 30000, 30000]);
      for (const [index, delay] of delays.entries()) {
        vi.advanceTimersByTime(delay - 1);
        expect(basemapSource(map).setUrlCalls, `before attempt ${index + 1}`).toHaveLength(index);
        vi.advanceTimersByTime(1);
        expect(basemapSource(map).setUrlCalls, `attempt ${index + 1}`).toHaveLength(index + 1);
        // Another error while an attempt is planned does not bring the next one forward.
        fail(state, map);
      }
      expect(basemapSource(map).setUrlCalls.every(url => url === TILEJSON)).toBe(true);
      expect(map.calls.slice(calls).map(call => call.method)).toEqual(Array(6).fill('setUrl'));
      expect(engine.status().basemap).toBe('degraded');

      // A tile brings it back and stops the attempts.
      state.emit(map, 'sourcedata', { sourceId: 'openmaptiles', tile: {} });
      expect(onStatus).toHaveBeenLastCalledWith({ engine: 'ready', basemap: 'ok', reason: null });
      vi.advanceTimersByTime(120000);
      expect(basemapSource(map).setUrlCalls).toHaveLength(6);
    });

    it('retries after the first-tile timeout, and reloads a tile list with setTiles', () => {
      vi.useFakeTimers();
      const { engine, map } = ready(setup());
      vi.advanceTimersByTime(BASEMAP_TIMEOUT_MS);
      expect(engine.status().basemap).toBe('degraded');
      vi.advanceTimersByTime(BASEMAP_RETRY_DELAYS_MS[0]);
      expect(basemapSource(map).setUrlCalls).toEqual([TILEJSON]);

      const tiles = ['https://tiles.example.test/{z}/{x}/{y}.pbf'];
      const style = { ...STYLE, sources: { ...STYLE.sources, openmaptiles: { type: 'vector', tiles } } };
      const listed = ready(setup({ style }));
      fail(listed.state, listed.map);
      vi.advanceTimersByTime(BASEMAP_RETRY_DELAYS_MS[0]);
      expect(basemapSource(listed.map).setTilesCalls).toEqual([tiles]);
      expect(basemapSource(listed.map).setUrlCalls).toEqual([]);
    });

    it('waits for the style before reloading, and touches neither the style nor an OCC source', () => {
      vi.useFakeTimers();
      const { engine, map, state } = setup();
      fail(state, map);
      vi.advanceTimersByTime(BASEMAP_RETRY_DELAYS_MS[0]);
      expect(reloads(map)).toEqual([]);
      state.emit(map, 'style.load');
      vi.advanceTimersByTime(BASEMAP_RETRY_DELAYS_MS[1]);
      expect(reloads(map).map(call => call.args)).toEqual([['openmaptiles', TILEJSON]]);
      expect(map.calls.some(call => call.method === 'setStyle')).toBe(false);
      expect(engine.status().basemap).toBe('degraded');
    });

    it('asks again only for the tiles that failed on a base map that is up, at most once every 10 s', () => {
      vi.useFakeTimers();
      const { engine, map, state } = ready(setup());
      const tile = (x, y, z) => ({ tileID: { canonical: { x, y, z } } });
      const refreshes = () => map.calls.filter(call => call.method === 'refreshTiles').map(call => call.args);
      state.emit(map, 'sourcedata', { sourceId: 'openmaptiles', tile: {} });
      fail(state, map, { tile: tile(10, 20, 6) });
      fail(state, map, { tile: tile(11, 20, 6) });
      fail(state, map, { tile: tile(10, 20, 6) });
      vi.advanceTimersByTime(0);
      expect(refreshes()).toEqual([['openmaptiles', [{ x: 10, y: 20, z: 6 }, { x: 11, y: 20, z: 6 }]]]);
      // The base map is up: a hole is no notice, and neither its TileJSON nor the tiles it drew are asked for again.
      expect(engine.status().basemap).toBe('ok');
      expect(reloads(map)).toEqual([]);

      fail(state, map, { tile: tile(12, 21, 6) });
      vi.advanceTimersByTime(BASEMAP_TILE_RELOAD_MS - 1);
      expect(refreshes()).toHaveLength(1);
      fail(state, map, { tile: tile(13, 21, 6) });
      vi.advanceTimersByTime(1);
      expect(refreshes()).toEqual([
        ['openmaptiles', [{ x: 10, y: 20, z: 6 }, { x: 11, y: 20, z: 6 }]],
        ['openmaptiles', [{ x: 12, y: 21, z: 6 }, { x: 13, y: 21, z: 6 }]],
      ]);
      vi.advanceTimersByTime(BASEMAP_TILE_RELOAD_MS * 3);
      expect(refreshes()).toHaveLength(2);

      // An error without a tile (a TileJSON read again) changes nothing: the source keeps the one it has.
      fail(state, map);
      fail(state, map, { tile: {} });
      vi.advanceTimersByTime(BASEMAP_TILE_RELOAD_MS * 3);
      expect(refreshes()).toHaveLength(2);
      expect(reloads(map)).toEqual([]);
      expect(engine.status().basemap).toBe('ok');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('waits for a hidden page before asking again for failed tiles, and asks for none after destroy', () => {
      vi.useFakeTimers();
      const { engine, map, state } = ready(setup());
      const refreshes = () => map.calls.filter(call => call.method === 'refreshTiles').map(call => call.args);
      state.emit(map, 'sourcedata', { sourceId: 'openmaptiles', tile: {} });
      setVisibility('hidden');
      fail(state, map, { tile: { tileID: { canonical: { x: 1, y: 2, z: 3 } } } });
      vi.advanceTimersByTime(120000);
      expect(refreshes()).toEqual([]);
      setVisibility('visible');
      vi.advanceTimersByTime(0);
      expect(refreshes()).toEqual([['openmaptiles', [{ x: 1, y: 2, z: 3 }]]]);

      // A tile that failed before destroy is never asked for.
      fail(state, map, { tile: { tileID: { canonical: { x: 4, y: 5, z: 6 } } } });
      engine.destroy();
      vi.advanceTimersByTime(120000);
      expect(refreshes()).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('makes no attempt while the page is hidden and resumes when it is shown', () => {
      vi.useFakeTimers();
      const { engine, map, state } = ready(setup());
      fail(state, map);
      setVisibility('hidden');
      vi.advanceTimersByTime(120000);
      expect(basemapSource(map).setUrlCalls).toEqual([]);
      expect(engine.status().basemap).toBe('degraded');
      setVisibility('visible');
      vi.advanceTimersByTime(BASEMAP_RETRY_DELAYS_MS[0]);
      expect(basemapSource(map).setUrlCalls).toEqual([TILEJSON]);

      // A first-tile timeout of a hidden page waits for it too.
      setVisibility('hidden');
      const late = ready(setup());
      vi.advanceTimersByTime(BASEMAP_TIMEOUT_MS + 120000);
      expect(late.engine.status().basemap).toBe('degraded');
      expect(basemapSource(late.map).setUrlCalls).toEqual([]);
      setVisibility('visible');
      vi.advanceTimersByTime(BASEMAP_RETRY_DELAYS_MS[0]);
      expect(basemapSource(late.map).setUrlCalls).toEqual([TILEJSON]);
    });

    // FOLLOW-ALTITUD (2026-11-28): the notice of the base map never comes back while it is drawn.
    const refreshesOf = map => map.calls.filter(call => call.method === 'refreshTiles').map(call => call.args);
    const tileAt = (x, y, z) => ({ tileID: { canonical: { x, y, z } } });

    it('takes a failed tile for a hole, never for a missing base map: the timer decides before the first tile', () => {
      vi.useFakeTimers();
      const onStatus = vi.fn();
      const { engine, map, state } = ready(setup({ onStatus }));
      // One request in four cut by the network, before any tile arrived: no notice, and the failed tile is asked for
      // again once the base map is up.
      fail(state, map, { tile: tileAt(1, 2, 3) });
      expect(engine.status().basemap).toBe('loading');
      state.emit(map, 'sourcedata', { sourceId: 'openmaptiles', tile: tileAt(1, 3, 3) });
      expect(engine.status().basemap).toBe('ok');
      vi.advanceTimersByTime(0);
      expect(refreshesOf(map)).toEqual([['openmaptiles', [{ x: 1, y: 2, z: 3 }]]]);
      expect(onStatus.mock.calls.map(([status]) => status.basemap)).not.toContain('degraded');
      expect(reloads(map)).toEqual([]);

      // Every tile failing: the first-tile timer says so, at its time.
      const cut = ready(setup());
      fail(cut.state, cut.map, { tile: tileAt(1, 2, 3) });
      fail(cut.state, cut.map, { tile: tileAt(1, 3, 3) });
      vi.advanceTimersByTime(BASEMAP_TIMEOUT_MS - 1);
      expect(cut.engine.status().basemap).toBe('loading');
      vi.advanceTimersByTime(1);
      expect(cut.engine.status().basemap).toBe('degraded');
      // A tile failing while it is missing plans nothing more; the first tile asks for it again.
      fail(cut.state, cut.map, { tile: tileAt(2, 2, 3) });
      cut.state.emit(cut.map, 'sourcedata', { sourceId: 'openmaptiles', tile: tileAt(1, 3, 3) });
      vi.advanceTimersByTime(0);
      expect(refreshesOf(cut.map)).toEqual([['openmaptiles', [{ x: 2, y: 2, z: 3 }]]]);
    });

    it('retries a base map whose TileJSON loaded with its tiles only, never reading the TileJSON again', () => {
      vi.useFakeTimers();
      const { engine, map, state } = ready(setup());
      state.emit(map, 'sourcedata', { sourceId: 'openmaptiles', sourceDataType: 'metadata' });
      vi.advanceTimersByTime(BASEMAP_TIMEOUT_MS);
      expect(engine.status().basemap).toBe('degraded');
      vi.advanceTimersByTime(BASEMAP_RETRY_DELAYS_MS[0]);
      expect(refreshesOf(map)).toEqual([['openmaptiles', undefined]]);
      vi.advanceTimersByTime(BASEMAP_RETRY_DELAYS_MS[1]);
      expect(refreshesOf(map)).toHaveLength(2);
      expect(reloads(map)).toEqual([]);
      state.emit(map, 'sourcedata', { sourceId: 'openmaptiles', tile: {} });
      expect(engine.status().basemap).toBe('ok');
      vi.advanceTimersByTime(120000);
      expect(refreshesOf(map)).toHaveLength(2);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('loads again without a notice a base map that is up and lost its TileJSON with a rebuilt style', () => {
      vi.useFakeTimers();
      const onStatus = vi.fn();
      const { engine, map, state } = ready(setup({ onStatus }));
      const up = context => {
        context.state.emit(context.map, 'sourcedata', { sourceId: 'openmaptiles', sourceDataType: 'metadata' });
        context.state.emit(context.map, 'sourcedata', { sourceId: 'openmaptiles', tile: {} });
      };
      const rebuild = context => {
        context.state.loseContext(context.map);
        context.state.restoreContext(context.map);
        context.state.emit(context.map, 'style.load');
      };
      up({ map, state });
      rebuild({ map, state });
      // The rebuilt source reads its TileJSON again and the read fails: the drawn tiles went with the old source.
      fail(state, map);
      expect(engine.status().basemap).toBe('ok');
      vi.advanceTimersByTime(BASEMAP_RETRY_DELAYS_MS[0] - 1);
      expect(basemapSource(map).setUrlCalls).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(basemapSource(map).setUrlCalls).toEqual([TILEJSON]);
      fail(state, map);
      vi.advanceTimersByTime(BASEMAP_RETRY_DELAYS_MS[1]);
      expect(basemapSource(map).setUrlCalls).toEqual([TILEJSON, TILEJSON]);
      state.emit(map, 'sourcedata', { sourceId: 'openmaptiles', tile: {} });
      vi.advanceTimersByTime(120000);
      expect(basemapSource(map).setUrlCalls).toHaveLength(2);
      expect(onStatus.mock.calls.map(([status]) => status.basemap)).not.toContain('degraded');
      expect(vi.getTimerCount()).toBe(0);

      // A rebuilt TileJSON that hangs: loaded again after the first-tile wait, still without a notice.
      const hanging = ready(setup());
      up(hanging);
      rebuild(hanging);
      vi.advanceTimersByTime(BASEMAP_TIMEOUT_MS + BASEMAP_RETRY_DELAYS_MS[0]);
      expect(basemapSource(hanging.map).setUrlCalls).toEqual([TILEJSON]);
      expect(hanging.engine.status().basemap).toBe('ok');

      // Tiles in time after the rebuild: nothing is loaded again, and a failed TileJSON read after them changes nothing.
      const quick = ready(setup());
      up(quick);
      rebuild(quick);
      up(quick);
      fail(quick.state, quick.map);
      vi.advanceTimersByTime(120000);
      expect(reloads(quick.map)).toEqual([]);
      expect(refreshesOf(quick.map)).toEqual([]);
      expect(quick.engine.status().basemap).toBe('ok');
    });

    it('stops every attempt on destroy and when the map becomes unavailable', () => {
      vi.useFakeTimers();
      const { engine, map, state } = ready(setup());
      fail(state, map);
      const source = basemapSource(map);
      engine.destroy();
      vi.advanceTimersByTime(120000);
      setVisibility('hidden');
      setVisibility('visible');
      vi.advanceTimersByTime(120000);
      expect(source.setUrlCalls).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);

      const lost = ready(setup());
      fail(lost.state, lost.map);
      const lostSource = basemapSource(lost.map);
      lost.state.emit(lost.map, 'error', { error: new GPUInitializationError('WebGL2 is gone') });
      expect(lost.engine.status().engine).toBe('unavailable');
      vi.advanceTimersByTime(120000);
      expect(lostSource.setUrlCalls).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it('reports the base map off when the style has no vector source', () => {
    vi.useFakeTimers();
    const onStatus = vi.fn();
    const { engine } = ready(setup({ style: buildOccStyle({ basemap: false, overlays: [OVERLAY] }), onStatus }));
    vi.advanceTimersByTime(BASEMAP_TIMEOUT_MS * 2);
    expect(engine.status()).toEqual({ engine: 'ready', basemap: 'off', reason: null });
    expect(onStatus).toHaveBeenCalledExactlyOnceWith({ engine: 'ready', basemap: 'off', reason: null });
  });

  it('adds its own navigation, nautical scale and compact attribution controls', () => {
    const { fake, map, state } = setup({ attribution: 'Datos de aeronaves: adsb.fi' });
    expect(map.options.attributionControl).toBe(false);
    const [navigation, attribution, scale] = map.controls;
    expect(navigation.control).toBeInstanceOf(fake.module.NavigationControl);
    expect(navigation).toMatchObject({ position: 'top-right', control: { options: { visualizePitch: true } } });
    expect(attribution.control).toBeInstanceOf(fake.module.AttributionControl);
    expect(attribution).toMatchObject({
      position: 'bottom-right', control: { options: { compact: true, customAttribution: 'Datos de aeronaves: adsb.fi' } },
    });
    expect(scale.control).toBeInstanceOf(fake.module.ScaleControl);
    expect(scale).toMatchObject({ position: 'bottom-right', control: { options: { unit: 'nautical' } } });

    // The attribution keeps the corner, with the scale above it, and starts closed.
    const corner = map.controlPositions['bottom-right'];
    expect(corner.firstElementChild).toBe(scale.control.element);
    const details = corner.lastElementChild;
    expect(details.matches('details.maplibregl-ctrl-attrib')).toBe(true);
    expect(details.hasAttribute('open')).toBe(false);
    expect(details.classList.contains('maplibregl-compact-show')).toBe(false);
    // MapLibre reopens it when its content changes; the engine closes it again until the person opens it.
    details.setAttribute('open', '');
    state.emit(map, 'styledata');
    expect(details.hasAttribute('open')).toBe(false);
    details.querySelector('summary').click();
    details.setAttribute('open', '');
    state.emit(map, 'sourcedata', { sourceId: 'occ-stands' });
    expect(details.hasAttribute('open')).toBe(true);
  });

  it('queues data, feature-state, visibility and zoom-range calls made before style.load and flushes them in order', async () => {
    const { engine, map, state } = setup();
    const before = map.calls.length;
    engine.setData('occ-stands', STANDS);
    engine.setFeatureState('occ-stands', 'A1', { selected: true });
    engine.setGroupVisibility('traffic', false);
    engine.applyThresholds({ polygons: 14.2, codes: 15.1, threeLine: 16.4 });
    const update = engine.updateData('occ-flights', { add: [] });
    engine.setClusterOptions('occ-stands', { cluster: false });
    expect(map.calls).toHaveLength(before);

    state.emit(map, 'style.load');
    expect(map.calls.slice(before).map(call => call.method)).toEqual([
      'setData', 'setFeatureState', 'setLayoutProperty', 'setLayerZoomRange', 'setLayerZoomRange', 'updateData',
      'setClusterOptions',
    ]);
    await expect(update).resolves.toBeUndefined();
    expect(map.getSource('occ-stands').data).toEqual(STANDS);
    expect(map.featureStateOf('occ-stands', 'A1')).toEqual({ selected: true });
    expect(map.getLayer('occ-flights').layout.visibility).toBe('none');
    // A min threshold keeps the layer's own maximum and the other way round.
    expect(map.zoomRangeCalls).toEqual([
      { id: 'occ-stand-clusters', minzoom: 0, maxzoom: 14.2 },
      { id: 'occ-stand-codes', minzoom: 15.1, maxzoom: 22 },
    ]);
    expect(map.getSource('occ-stands').clusterOptions.cluster).toBe(false);

    // Once ready, calls run at once; a threshold that is not a number leaves the layer alone.
    engine.setData('occ-flights', STANDS);
    expect(map.calls.at(-1)).toEqual({ method: 'setData', args: ['occ-flights', STANDS] });
    engine.applyThresholds({ polygons: Number.NaN, codes: 15.4 });
    expect(map.zoomRangeCalls.at(-1)).toEqual({ id: 'occ-stand-codes', minzoom: 15.4, maxzoom: 22 });
    expect(map.zoomRangeCalls).toHaveLength(3);
  });

  it('a queued call that fails is traced, the others still run and the map still reports ready', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onStatus = vi.fn();
    const { engine, map, state } = setup({ onStatus });
    // MapLibre refuses a feature state without an id; the fake throws.
    engine.setFeatureState('occ-stands', undefined, { selected: true });
    engine.setData('occ-stands', STANDS);
    state.emit(map, 'style.load');
    expect(error).toHaveBeenCalledOnce();
    expect(map.getSource('occ-stands').data).toEqual(STANDS);
    expect(onStatus).toHaveBeenLastCalledWith({ engine: 'ready', basemap: 'loading', reason: null });
  });

  it('setInsets sets the map padding and the --occ-map-inset-* variables', () => {
    const { engine, map } = setup();
    const insetOf = side => engine.container.style.getPropertyValue(`--occ-map-inset-${side}`);
    expect(['top', 'right', 'bottom', 'left'].map(insetOf)).toEqual(['0px', '0px', '0px', '0px']);
    // Padding is camera state: it applies before the style loads.
    engine.setInsets({ top: 56, right: 320, bottom: 48 });
    expect(map.getPadding()).toEqual({ top: 56, right: 320, bottom: 48, left: 0 });
    expect(['top', 'right', 'bottom', 'left'].map(insetOf)).toEqual(['56px', '320px', '48px', '0px']);
    engine.setInsets({ top: -4, right: 'wide', bottom: null });
    expect(map.getPadding()).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(insetOf('top')).toBe('0px');
  });

  it('setCameraLimits sets the bounds and zoom range, null for the engine defaults, and waits for a move with afterMove', () => {
    const { engine, map } = setup();
    expect(map.options).toMatchObject({ minZoom: ENGINE_MIN_ZOOM, maxZoom: ENGINE_MAX_ZOOM });
    const box = [[-68.42, 18.53], [-68.32, 18.6]];
    engine.setCameraLimits({ maxBounds: box, minZoom: 13 });
    expect(map.options).toMatchObject({ maxBounds: box, minZoom: 13, maxZoom: ENGINE_MAX_ZOOM });
    engine.setCameraLimits({ maxBounds: null, minZoom: null, maxZoom: 22 });
    expect(map.options).toMatchObject({ maxBounds: null, minZoom: ENGINE_MIN_ZOOM, maxZoom: 22 });
    // A move on its way: the limits wait for its end; a later call replaces a wait not yet applied.
    map.moving = true;
    engine.setCameraLimits({ maxBounds: box, minZoom: 12 }, { afterMove: true });
    engine.setCameraLimits({ maxBounds: box, minZoom: 13 }, { afterMove: true });
    expect(map.options.maxBounds).toBeNull();
    map.moving = false;
    map._fire('moveend', {});
    expect(map.options).toMatchObject({ maxBounds: box, minZoom: 13, maxZoom: ENGINE_MAX_ZOOM });
    expect(map.calls.filter(call => call.method === 'setMinZoom').map(call => call.args[0])).toEqual([13, ENGINE_MIN_ZOOM, 13]);
  });

  // QA of 2026-11-28 (TRA-01): MapLibre constrains the camera into new limits without a move event.
  it('setCameraLimits that move the camera announce it with one jump where it stands, and only then', () => {
    const onCamera = vi.fn();
    const { engine, map } = setup({ camera: { center: [-68.36, 18.57], zoom: 7.8 }, onCamera });
    engine.setCameraLimits({ maxBounds: null, minZoom: 4.5 });
    expect(map.calls.filter(call => call.method === 'jumpTo')).toEqual([]);
    expect(onCamera).not.toHaveBeenCalled();
    engine.setCameraLimits({ maxBounds: null, minZoom: 13 });
    expect(map.getZoom()).toBe(13);
    expect(map.calls.filter(call => call.method === 'jumpTo')).toHaveLength(1);
    expect(onCamera).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 13 }), { byUser: false });
  });

  // QA of 2026-11-28 (TRB-02): the panels are measured before MapLibre's throttled ResizeObserver resizes the map.
  // MapLibre 6's Map has no public `transform` (2026-11-29): the canvas, which MapLibre sizes as its transform, says it.
  it('syncSize resizes the map only when its container no longer has the size of its canvas', () => {
    const onResize = vi.fn();
    const { engine, map, state } = setup({ onResize });
    const box = map.getContainer();
    let size = { width: 1440, height: 900 };
    Object.defineProperties(box, {
      clientWidth: { configurable: true, get: () => size.width },
      clientHeight: { configurable: true, get: () => size.height },
    });
    expect(map.transform).toBeUndefined();
    vi.spyOn(map, 'resize').mockImplementation(() => {
      state.resize(map, size);
      return map;
    });
    expect(engine.syncSize()).toBe(false);
    // A fractional container is floored, as MapLibre's _containerDimensions floors it.
    size = { width: 1440.6, height: 900.4 };
    expect(engine.syncSize()).toBe(false);
    size = { width: 1366, height: 768 };
    expect(engine.syncSize()).toBe(true);
    expect(map.resize).toHaveBeenCalledTimes(1);
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(engine.syncSize()).toBe(false);
    // A container without size (hidden) is left alone.
    size = { width: 0, height: 0 };
    expect(engine.syncSize()).toBe(false);
  });

  // QA of 2026-11-28 (MON-02, MON-14): MapLibre's globe helper ignores asymmetric padding.
  it('fits north-up boxes in Web Mercator with their padding while the globe is drawn', () => {
    const { engine, map } = setup();
    const fit = vi.spyOn(map, 'cameraForBounds');
    const box = [[-72.1, 17.3], [-65.2, 20.1]];
    const padding = { top: 0, right: 112, bottom: 0, left: 404 };
    // No `transform` on MapLibre 6's Map: the viewport is the canvas's CSS size (1440 × 900 in the fake).
    expect(map.transform).toBeUndefined();
    // Flat: MapLibre's own answer.
    engine.cameraForBounds(box, { padding, absolutePadding: true });
    expect(fit).toHaveBeenCalledTimes(1);
    Object.defineProperty(map, 'style', { configurable: true, get: () => ({ projection: { transitionState: 1 } }) });
    const camera = engine.cameraForBounds(box, { padding, absolutePadding: true, bearing: 0 });
    expect(fit).toHaveBeenCalledTimes(1);
    expect(camera).toEqual(mercatorCameraForBounds(box, { width: 1440, height: 900, padding, maxZoom: map.getMaxZoom() }));
    // A bearing (follow mode) or a relative padding stays MapLibre's.
    engine.cameraForBounds(box, { padding, absolutePadding: true, bearing: 30 });
    engine.cameraForBounds(box, { padding });
    expect(fit).toHaveBeenCalledTimes(3);
  });

  // TRB (QA of 29 November 2026): MapLibre warned «Map cannot fit within canvas» on a fit asked for before the canvas
  // had a size; without room the engine answers nothing and never asks MapLibre.
  it('fits nothing while the canvas has no size or the padding fills it (canFit)', () => {
    const { engine, map, state } = setup();
    const fit = vi.spyOn(map, 'cameraForBounds');
    const box = [[-72.1, 17.3], [-65.2, 20.1]];
    expect(engine.canFit({ top: 0, right: 112, bottom: 0, left: 404 })).toBe(true);
    expect(engine.canFit(12)).toBe(true);
    // The padding takes the whole width (1440) or the whole height (900).
    expect(engine.canFit({ top: 0, right: 1040, bottom: 0, left: 400 })).toBe(false);
    expect(engine.canFit({ top: 500, right: 0, bottom: 400, left: 0 })).toBe(false);
    expect(engine.cameraForBounds(box, { padding: { left: 1440 }, absolutePadding: true })).toBeNull();
    expect(fit).not.toHaveBeenCalled();
    // A canvas not laid out yet.
    state.resize(map, { width: 0, height: 0 });
    expect(engine.canFit({ top: 0, right: 0, bottom: 0, left: 0 })).toBe(false);
    expect(engine.cameraForBounds(box, { padding: 0, absolutePadding: true })).toBeNull();
    expect(fit).not.toHaveBeenCalled();
    state.resize(map, { width: 1366, height: 768 });
    expect(engine.canFit({ top: 0, right: 0, bottom: 0, left: 0 })).toBe(true);
    expect(engine.cameraForBounds(box, { padding: 0, absolutePadding: true })).not.toBeNull();
    expect(fit).toHaveBeenCalledTimes(1);
    engine.destroy();
    expect(engine.canFit(0)).toBe(false);
  });

  it('setGroupVisibility toggles only the layers of that group', () => {
    const { engine, map } = ready(setup());
    const stands = groupLayerIds(STYLE, 'stands');
    const visibility = () => Object.fromEntries(map.layers.map(layer => [layer.id, layer.layout.visibility]));
    const start = visibility();
    engine.setGroupVisibility('stands', false);
    expect(map.layoutCalls.map(call => call.id)).toEqual(stands);
    const hidden = visibility();
    for (const id of Object.keys(start)) expect(hidden[id], id).toBe(stands.includes(id) ? 'none' : start[id]);
    engine.setGroupVisibility('stands', true);
    for (const id of stands) expect(map.getLayer(id).layout.visibility).toBe('visible');
    engine.setGroupVisibility('buildings-3d', true);
    expect(map.getLayer('building-3d').layout.visibility).toBe('visible');
    // The slot markers are never shown.
    const calls = map.layoutCalls.length;
    engine.setGroupVisibility('slot', true);
    expect(map.layoutCalls).toHaveLength(calls);
    expect(map.getLayer('slot-stands').layout.visibility).toBe('none');
  });

  it('pickAt returns the kind and id from layer metadata and queries only existing layers', () => {
    const early = setup();
    expect(early.engine.pickAt({ x: 1, y: 1 })).toBeNull();
    expect(early.map.calls.some(call => call.method === 'queryRenderedFeatures')).toBe(false);

    const { engine, map, state } = ready(setup());
    const queries = [];
    let answer = [{ id: 7, layer: { id: 'occ-stand-points' }, properties: { code: 'A5' } }];
    state.setRenderedFeatures(map, (geometry, options) => {
      queries.push({ geometry, options });
      return answer;
    });
    expect(engine.pickAt({ x: 100, y: 200 })).toEqual({ kind: 'stand', id: 'A5', feature: answer[0] });
    expect(queries[0]).toEqual({
      geometry: [[96, 196], [104, 204]], options: { layers: ['occ-stand-clusters', 'occ-stand-points', 'occ-flights'] },
    });
    answer = [{ id: 'f:p:1', layer: { id: 'occ-flights' }, properties: {} }];
    expect(engine.pickAt([10, 20])).toMatchObject({ kind: 'flight', id: 'f:p:1' });
    answer = [{ id: 3, layer: { id: 'occ-stand-clusters' }, properties: { cluster_id: 42, point_count: 5 } }];
    expect(engine.pickAt([10, 20])).toMatchObject({ kind: 'cluster', id: 42 });
    answer = [];
    expect(engine.pickAt([10, 20])).toBeNull();

    // A layer that is gone is not queried (MapLibre would answer nothing and fire an error).
    map.removeLayer('occ-flights');
    engine.pickAt([10, 20]);
    expect(queries.at(-1).options.layers).toEqual(['occ-stand-clusters', 'occ-stand-points']);
  });

  it('expandCluster awaits the expansion zoom before easing (MapLibre 6 promise)', async () => {
    const { engine, map } = ready(setup());
    const source = map.getSource('occ-stands');
    let answerZoom;
    source.getClusterExpansionZoom = vi.fn(() => new Promise(resolve => {
      answerZoom = resolve;
    }));
    const expanded = engine.expandCluster('occ-stands', 12, [-68.3655, 18.5701]);
    await Promise.resolve();
    expect(map.cameraCalls.filter(call => call.method === 'easeTo')).toEqual([]);
    answerZoom(16.5);
    await expect(expanded).resolves.toBe(true);
    expect(source.getClusterExpansionZoom).toHaveBeenCalledExactlyOnceWith(12);
    expect(map.cameraCalls.at(-1)).toEqual({
      method: 'easeTo', options: { center: [-68.3655, 18.5701], zoom: 16.5, duration: 500 },
    });

    source.getClusterExpansionZoom = vi.fn(() => Promise.reject(new Error('No cluster with the specified id.')));
    await expect(engine.expandCluster('occ-stands', 99, [0, 0])).resolves.toBe(false);
    await expect(engine.expandCluster('occ-unknown', 1, [0, 0])).resolves.toBe(false);
    expect(map.cameraCalls.filter(call => call.method === 'easeTo')).toHaveLength(1);
  });

  it('addCustomLayer inserts below the marker of the next slot', () => {
    const { engine, map, state } = setup();
    const models = { id: 'occ-aircraft-3d', type: 'custom', renderingMode: '3d', onAdd: vi.fn(), render() {} };
    engine.addCustomLayer(models, 'models');
    expect(map.layerIds()).toEqual([]);
    state.emit(map, 'style.load');
    const ids = map.layerIds();
    expect(ids.indexOf('occ-aircraft-3d')).toBe(ids.indexOf('slot-standLabels') - 1);
    expect(ids.indexOf('occ-aircraft-3d')).toBeGreaterThan(ids.indexOf('slot-models'));
    expect(map.getLayer('occ-aircraft-3d')).toBe(models);
    expect(models.onAdd).toHaveBeenCalledOnce();

    engine.addCustomLayer({ id: 'occ-top', type: 'custom', render() {} }, 'selection');
    expect(map.layerIds().at(-1)).toBe('occ-top');
    expect(() => engine.addCustomLayer({ id: 'x', type: 'custom', render() {} }, 'ramp')).toThrow(RangeError);
    engine.removeCustomLayer('occ-top');
    expect(map.getLayer('occ-top')).toBeUndefined();
  });

  it('re-adds custom layers and re-applies feature state on webglcontextrestored', () => {
    const { engine, map, state } = ready(setup());
    const models = { id: 'occ-aircraft-3d', type: 'custom', render() {} };
    engine.addCustomLayer(models, 'models');
    engine.setData('occ-stands', STANDS);
    engine.setFeatureState('occ-stands', 'A1', { selected: true });
    engine.setFeatureState('occ-stands', 'A1', { related: true });
    engine.setFeatureState('occ-flights', 'f:1', { hover: true });
    engine.removeFeatureState('occ-flights', 'f:1');
    engine.setFeatureState('occ-flights', 'f:2', { hover: true, selected: true });
    engine.removeFeatureState('occ-flights', 'f:2', 'hover');

    state.loseContext(map);
    // MapLibre has no style while the context is lost: calls wait instead of throwing.
    engine.setFeatureState('occ-stands', 'A2', { selected: true });
    engine.setGroupVisibility('traffic', false);
    state.restoreContext(map);
    // The rebuilt style loads after the event: nothing can be added yet.
    expect(map.layerIds()).toEqual([]);
    state.emit(map, 'style.load');

    const ids = map.layerIds();
    expect(ids.filter(id => id === 'occ-aircraft-3d')).toHaveLength(1);
    expect(ids.indexOf('occ-aircraft-3d')).toBe(ids.indexOf('slot-standLabels') - 1);
    expect(map.featureStateOf('occ-stands', 'A1')).toEqual({ selected: true, related: true });
    expect(map.featureStateOf('occ-stands', 'A2')).toEqual({ selected: true });
    expect(map.featureStateOf('occ-flights', 'f:1')).toBeUndefined();
    expect(map.featureStateOf('occ-flights', 'f:2')).toEqual({ selected: true });
    expect(map.getLayer('occ-flights').layout.visibility).toBe('none');
    // MapLibre kept the data itself.
    expect(map.getSource('occ-stands').data).toEqual(STANDS);
    expect(engine.isReady()).toBe(true);

    // The synthetic pair of a worker restart is handled the same way.
    state.restartWorkers(map);
    state.emit(map, 'style.load');
    expect(map.layerIds().filter(id => id === 'occ-aircraft-3d')).toHaveLength(1);
    expect(map.featureStateOf('occ-stands', 'A1')).toEqual({ selected: true, related: true });

    // When the style is already there at the event, the engine restores at once.
    map.removeLayer('occ-aircraft-3d');
    map.featureStates.clear();
    state.emit(map, 'webglcontextrestored');
    expect(map.getLayer('occ-aircraft-3d')).toBe(models);
    expect(map.featureStateOf('occ-stands', 'A2')).toEqual({ selected: true });
  });

  it('CLIMA-OPCIONAL: an optional part starts out of the map and comes in where the style puts it, without setStyle', () => {
    const latest = 'https://gibs.example/wmts/epsg3857/best/Clouds/default/default/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png';
    const pinned = latest.replace('/default/default/', '/default/2026-11-13T14:50:00Z/');
    const weather = {
      sources: {
        'occ-weather-goes': { type: 'raster', tiles: [latest], tileSize: 256, maxzoom: 6 },
        'occ-weather-wind': { type: 'geojson' },
      },
      layers: [
        { slot: 'weather', id: 'occ-weather-goes-image', type: 'raster', source: 'occ-weather-goes',
          layout: { visibility: 'none' }, metadata: { 'occ:group': 'weather.goes' } },
        { slot: 'stands', id: 'occ-weather-wind-arrow', type: 'symbol', source: 'occ-weather-wind',
          metadata: { 'occ:group': 'weather.wind', 'occ:pick': 'wind', 'occ:minThreshold': 'codes' } },
      ],
    };
    const style = buildOccStyle({ overlays: [OVERLAY, weather] });
    const optional = { weather: { sources: Object.keys(weather.sources), layers: weather.layers.map(layer => layer.id),
      shown: false } };
    const context = setup({ style, optional });
    const { engine, map, state } = context;
    // Out of the map at start: neither its sources nor its layers, and the rest of the style as it is.
    expect(map.options.style.layers.map(layer => layer.id)).toEqual(style.layers.map(layer => layer.id)
      .filter(id => !id.startsWith('occ-weather-')));
    expect(Object.keys(map.options.style.sources).filter(id => id.startsWith('occ-weather-'))).toEqual([]);
    // What is asked of it meanwhile is kept for when it comes in.
    engine.setGroupVisibility('weather.wind', true);
    engine.applyThresholds({ codes: 15 });
    engine.setRasterTiles('occ-weather-goes', [pinned]);
    ready(context);
    expect(engine.isOptionalShown('weather')).toBe(false);
    expect(map.layerIds().filter(id => id.startsWith('occ-weather-'))).toEqual([]);
    expect(engine.pickAt({ x: 10, y: 10 })).toBeNull();

    engine.setOptionalShown('weather', true);
    expect(engine.isOptionalShown('weather')).toBe(true);
    const ids = map.layerIds();
    expect(ids.indexOf('occ-weather-goes-image')).toBe(ids.indexOf('slot-reference') - 1);
    expect(ids.indexOf('occ-weather-wind-arrow')).toBeLessThan(ids.indexOf('slot-routes'));
    expect(ids.indexOf('occ-weather-wind-arrow')).toBeGreaterThan(ids.indexOf('occ-stand-points'));
    expect(map.getSource('occ-weather-goes').serialize().tiles).toEqual([pinned]);
    expect(map.getLayer('occ-weather-wind-arrow').layout.visibility).toBe('visible');
    expect(map.getLayer('occ-weather-goes-image').layout.visibility).toBe('none');
    expect(map.getLayer('occ-weather-wind-arrow').minzoom).toBe(15);
    expect(map.calls.some(call => call.method === 'setStyle')).toBe(false);
    // The same value again changes nothing.
    const added = map.calls.filter(call => call.method === 'addLayer').length;
    engine.setOptionalShown('weather', true);
    expect(map.calls.filter(call => call.method === 'addLayer')).toHaveLength(added);

    // A context loss keeps it in the map once shown.
    state.loseContext(map);
    state.restoreContext(map);
    state.emit(map, 'style.load');
    expect(map.layerIds().filter(id => id.startsWith('occ-weather-'))).toEqual(['occ-weather-goes-image',
      'occ-weather-wind-arrow']);

    // Out again: its layers and its sources go.
    engine.setOptionalShown('weather', false);
    expect(map.layerIds().filter(id => id.startsWith('occ-weather-'))).toEqual([]);
    expect(map.getSource('occ-weather-goes')).toBeUndefined();
    expect(map.getSource('occ-weather-wind')).toBeUndefined();
    // An unknown part is ignored.
    expect(() => engine.setOptionalShown('nothing', true)).not.toThrow();
    expect(engine.isOptionalShown('nothing')).toBe(false);
  });

  it('setRasterTiles sets the tiles and restores them after a context loss', () => {
    // A raster source of PR M8 (a satellite image of GIBS), its tiles the latest image until they are pinned.
    const latest = 'https://gibs.example/wmts/epsg3857/best/Clouds/default/default/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png';
    const pinned = latest.replace('/default/default/', '/default/2026-11-13T14:50:00Z/');
    const style = buildOccStyle({ overlays: [OVERLAY, {
      sources: { 'occ-weather-goes': { type: 'raster', tiles: [latest], tileSize: 256, maxzoom: 6 } },
      layers: [{ slot: 'weather', id: 'occ-weather-goes-image', type: 'raster', source: 'occ-weather-goes',
        layout: { visibility: 'none' }, metadata: { 'occ:group': 'weather.goes' } }],
    }] });
    const { engine, map, state } = setup({ style });
    // Asked before the style loads, it waits for it, like every call that needs the style.
    engine.setRasterTiles('occ-weather-goes', [pinned]);
    state.emit(map, 'style.load');
    const source = map.getSource('occ-weather-goes');
    expect(source.setTilesCalls).toEqual([[pinned]]);
    expect(source.serialize().tiles).toEqual([pinned]);
    // The same tiles again: MapLibre would reload the source for nothing, so nothing is called.
    engine.setRasterTiles('occ-weather-goes', [pinned]);
    expect(source.setTilesCalls).toHaveLength(1);

    // A context loss: MapLibre 6.16 rebuilds the source with the tiles it was last given, and the engine adds nothing.
    state.loseContext(map);
    state.restoreContext(map);
    state.emit(map, 'style.load');
    expect(map.getSource('occ-weather-goes').serialize().tiles).toEqual([pinned]);
    expect(map.getSource('occ-weather-goes').setTilesCalls).toEqual([]);
    // A style rebuilt without them (another MapLibre, a worker restart that lost them) gets them back from the engine.
    state.loseContext(map);
    map.snapshot.sources['occ-weather-goes'].tiles = [latest];
    state.restoreContext(map);
    state.emit(map, 'style.load');
    expect(map.getSource('occ-weather-goes').setTilesCalls).toEqual([[pinned]]);
    expect(map.getSource('occ-weather-goes').tiles).toEqual([pinned]);

    // Only a list of URL templates; a source that is not a raster, or none, is left alone.
    for (const tiles of [[], pinned, null, [''], [42]]) {
      expect(() => engine.setRasterTiles('occ-weather-goes', tiles), JSON.stringify(tiles)).toThrow(TypeError);
    }
    expect(() => engine.setRasterTiles('occ-stands', [pinned])).not.toThrow();
    expect(() => engine.setRasterTiles('nowhere', [pinned])).not.toThrow();
    // After destroy nothing reaches MapLibre.
    engine.destroy();
    expect(() => engine.setRasterTiles('occ-weather-goes', [latest])).not.toThrow();
    expect(map.calls.filter(call => call.method === 'setTiles')).toHaveLength(2);
  });

  // TRB-04 (2026-11-29): MapLibre 6.16 takes new tiles at once, so a layer shown in the same frame asks for every tile in
  // view, and the `content` of setTiles one frame later reloads them as expired, asking for each one twice.
  it('shows a hidden raster given new tiles only once MapLibre has taken them, so no tile is asked for twice', () => {
    const latest = 'https://gibs.example/wmts/epsg3857/best/GeoColor/default/default/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png';
    const at = time => latest.replace('/default/default/', `/default/${time}/`);
    const style = buildOccStyle({ overlays: [OVERLAY, {
      sources: Object.fromEntries([0, 1].map(index => [`occ-weather-loop-${index}`,
        { type: 'raster', tiles: [latest], tileSize: 256, maxzoom: 7 }])),
      layers: [0, 1].map(index => ({ slot: 'weather', id: `occ-weather-loop-${index}-image`, type: 'raster',
        source: `occ-weather-loop-${index}`, layout: { visibility: 'none' }, metadata: { 'occ:group': 'weather.loop' } })),
    }] });
    const { engine, map, state } = ready(setup({ style }));
    const visibility = index => map.getLayoutProperty(`occ-weather-loop-${index}-image`, 'visibility');
    // The loop opens: both frames pinned, then the group shown, in the same commit. Source 1 already had its tiles.
    engine.setRasterTiles('occ-weather-loop-0', [at('2026-11-29T14:00:00Z')]);
    engine.setGroupVisibility('weather.loop', true);
    expect(visibility(0)).toBe('none');
    expect(visibility(1)).toBe('visible');
    // Another source's reload changes nothing; its own `content` shows it.
    state.emit(map, 'sourcedata', { sourceId: 'occ-weather-loop-1', sourceDataType: 'content' });
    expect(visibility(0)).toBe('none');
    state.emit(map, 'sourcedata', { sourceId: 'occ-weather-loop-0', sourceDataType: 'content' });
    expect(visibility(0)).toBe('visible');
    // A layer already drawn keeps being drawn when its source gets new tiles (TRB-05: only the frame that changed):
    // MapLibre does not ask again for a tile already in view, and the `content` asks for each once while the tile before
    // is still drawn (review of 2026-11-29).
    engine.setRasterTiles('occ-weather-loop-0', [at('2026-11-29T14:10:00Z')]);
    engine.setGroupVisibility('weather.loop', true);
    expect(visibility(0)).toBe('visible');
    state.emit(map, 'sourcedata', { sourceId: 'occ-weather-loop-0', sourceDataType: 'content' });
    expect(visibility(0)).toBe('visible');
    // The same for a visible raster given new tiles with no group change (the radar re-pinned every 5 minutes).
    engine.setRasterTiles('occ-weather-loop-1', [at('2026-11-29T14:10:00Z')]);
    expect(visibility(1)).toBe('visible');
    state.emit(map, 'sourcedata', { sourceId: 'occ-weather-loop-1', sourceDataType: 'content' });
    expect(visibility(1)).toBe('visible');
    expect(map.calls.filter(call => call.method === 'setLayoutProperty'
      && call.args?.[0] === 'occ-weather-loop-1-image' && call.args?.[2] === 'none')).toHaveLength(0);
    // Hidden again before the `content`: it stays hidden after it.
    engine.setGroupVisibility('weather.loop', false);
    engine.setRasterTiles('occ-weather-loop-0', [at('2026-11-29T14:20:00Z')]);
    engine.setGroupVisibility('weather.loop', true);
    engine.setGroupVisibility('weather.loop', false);
    state.emit(map, 'sourcedata', { sourceId: 'occ-weather-loop-0', sourceDataType: 'content' });
    expect(visibility(0)).toBe('none');
    expect(visibility(1)).toBe('none');
  });

  // Hotfix of 2026-11-28, step 2: a frame of the satellite loop whose tiles fail, by an `error` or by a quiet 404.
  it('reports the tiles a raster source failed to load, through onSourceError and failedTiles, and heldTiles', () => {
    const latest = 'https://gibs.example/wmts/epsg3857/best/GeoColor/default/default/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png';
    const at = time => latest.replace('/default/default/', `/default/${time}/`);
    const style = buildOccStyle({ overlays: [OVERLAY, {
      sources: { 'occ-weather-loop-0': { type: 'raster', tiles: [latest], tileSize: 256, maxzoom: 7 } },
      layers: [{ slot: 'weather', id: 'occ-weather-loop-0-image', type: 'raster', source: 'occ-weather-loop-0',
        layout: { visibility: 'none' }, metadata: { 'occ:group': 'weather.loop' } }],
    }] });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onSourceError = vi.fn(({ sourceId }) => sourceId === 'occ-weather-loop-0');
    const { engine, map, state } = ready(setup({ style, onSourceError }));
    expect(engine.failedTiles('occ-weather-loop-0')).toBe(0);

    // A 404: MapLibre 6.16 fires nothing and keeps the tile `errored`; failedTiles counts it, without a request.
    state.setTileStates(map, 'occ-weather-loop-0', ['loaded', 'errored', 'errored', 'loading']);
    const calls = map.calls.length;
    expect(engine.failedTiles('occ-weather-loop-0')).toBe(2);
    expect(engine.failedTiles('nowhere')).toBe(0);
    // HOTFIX-GOES-2: heldTiles counts every tile it holds, whatever its state, the same guarded way.
    expect(engine.heldTiles('occ-weather-loop-0')).toBe(4);
    expect(engine.heldTiles('nowhere')).toBe(0);
    expect(engine.loadedTiles('occ-weather-loop-0')).toBe(1);
    expect(engine.loadedTiles('nowhere')).toBe(0);
    expect(map.calls).toHaveLength(calls);
    // HOTFIX-GOES-2 review: MapLibre never asks again for an errored tile; reloadFailedTiles asks for those only.
    expect(engine.reloadFailedTiles('occ-weather-loop-0')).toBe(2);
    expect(map.calls.slice(calls)).toEqual([{ method: 'refreshTiles',
      args: ['occ-weather-loop-0', [{ x: 1, y: 0, z: 6 }, { x: 2, y: 0, z: 6 }]] }]);
    expect(engine.reloadFailedTiles('nowhere')).toBe(0);
    state.setTileStates(map, 'occ-weather-loop-0', ['loaded', 'loading']);
    expect(engine.reloadFailedTiles('occ-weather-loop-0')).toBe(0);
    expect(map.calls).toHaveLength(calls + 1);
    state.setTileStates(map, 'occ-weather-loop-0', ['loaded', 'errored', 'errored', 'loading']);

    // Another failure fires `error` with the source: handled, it is not logged; a source nobody handles is.
    const tile = { tileID: { canonical: { x: 1, y: 2, z: 5 } } };
    const failure = new Error('Internal Server Error');
    state.emit(map, 'error', { sourceId: 'occ-weather-loop-0', tile, error: failure });
    expect(onSourceError).toHaveBeenCalledExactlyOnceWith({ sourceId: 'occ-weather-loop-0', tile, error: failure });
    expect(error).not.toHaveBeenCalled();
    state.emit(map, 'error', { sourceId: 'occ-stands', error: new Error('Bad GeoJSON') });
    expect(onSourceError).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledTimes(1);

    // New tiles: until MapLibre reloads the source (its `content` source data), what it holds and what fails are of
    // the tiles before, so nothing is reported.
    engine.setRasterTiles('occ-weather-loop-0', [at('2026-11-28T16:20:00Z')]);
    state.setTileStates(map, 'occ-weather-loop-0', ['errored', 'loaded']);
    expect(engine.failedTiles('occ-weather-loop-0')).toBe(0);
    expect(engine.heldTiles('occ-weather-loop-0')).toBe(0);
    expect(engine.reloadFailedTiles('occ-weather-loop-0')).toBe(0);
    state.emit(map, 'error', { sourceId: 'occ-weather-loop-0', tile, error: failure });
    expect(onSourceError).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledTimes(1);
    state.emit(map, 'sourcedata', { sourceId: 'occ-weather-loop-0', sourceDataType: 'content' });
    expect(engine.failedTiles('occ-weather-loop-0')).toBe(1);
    expect(engine.heldTiles('occ-weather-loop-0')).toBe(2);
    state.emit(map, 'error', { sourceId: 'occ-weather-loop-0', tile, error: failure });
    expect(onSourceError).toHaveBeenCalledTimes(3);

    // Without a style (a context loss) or a map, there is nothing to read.
    state.loseContext(map);
    expect(engine.failedTiles('occ-weather-loop-0')).toBe(0);
    expect(engine.heldTiles('occ-weather-loop-0')).toBe(0);
    expect(engine.reloadFailedTiles('occ-weather-loop-0')).toBe(0);
    engine.destroy();
    expect(engine.failedTiles('occ-weather-loop-0')).toBe(0);
    expect(engine.heldTiles('occ-weather-loop-0')).toBe(0);
    expect(engine.loadedTiles('occ-weather-loop-0')).toBe(0);
    expect(engine.reloadFailedTiles('occ-weather-loop-0')).toBe(0);
  });

  it('setPaint sets a paint property of a layer once the style has loaded, and leaves a missing layer alone', () => {
    // Lane M7: the frames of a weather loop switch their raster-opacity.
    const { engine, map, state } = setup();
    const paintCalls = () => map.calls.filter(call => call.method === 'setPaintProperty');
    engine.setPaint('occ-stand-codes', 'text-opacity', 0.5);
    expect(paintCalls()).toEqual([]);
    state.emit(map, 'style.load');
    expect(map.getLayer('occ-stand-codes').paint['text-opacity']).toBe(0.5);
    expect(() => engine.setPaint('occ-nowhere', 'raster-opacity', 0)).not.toThrow();
    expect(paintCalls().map(call => call.args)).toEqual([['occ-stand-codes', 'text-opacity', 0.5]]);
    engine.destroy();
    expect(() => engine.setPaint('occ-stand-codes', 'text-opacity', 1)).not.toThrow();
    expect(paintCalls()).toHaveLength(1);
  });

  it('setFilter gives a layer its filter once the style has loaded, and MapLibre keeps it through a context loss', () => {
    const { engine, map, state } = setup();
    const filter = ['!=', ['get', 'code'], 'A11'];
    const filterCalls = () => map.calls.filter(call => call.method === 'setFilter');
    // Asked before the style loads, it waits for it, like every call that needs the style.
    engine.setFilter('occ-stand-codes', filter);
    expect(filterCalls()).toEqual([]);
    state.emit(map, 'style.load');
    expect(map.getLayer('occ-stand-codes').filter).toEqual(filter);
    // It replaces the layer's filter; null takes it away. A layer the style lacks is left alone.
    engine.setFilter('occ-stand-points', null);
    expect(map.getLayer('occ-stand-points')).not.toHaveProperty('filter');
    expect(() => engine.setFilter('occ-nowhere', filter)).not.toThrow();
    expect(filterCalls().map(call => call.args.slice(0, 2))).toEqual([['occ-stand-codes', filter], ['occ-stand-points', null]]);

    // MapLibre 6.16 rebuilds the style after a context loss or a worker restart with the filters it was last given, so
    // the engine puts nothing back.
    state.loseContext(map);
    state.restoreContext(map);
    state.emit(map, 'style.load');
    expect(map.getLayer('occ-stand-codes').filter).toEqual(filter);
    expect(map.getLayer('occ-stand-points')).not.toHaveProperty('filter');
    state.restartWorkers(map);
    state.emit(map, 'style.load');
    expect(map.getLayer('occ-stand-codes').filter).toEqual(filter);
    expect(filterCalls()).toHaveLength(2);
    // After destroy nothing reaches MapLibre.
    engine.destroy();
    expect(() => engine.setFilter('occ-stand-codes', null)).not.toThrow();
    expect(filterCalls()).toHaveLength(2);
  });

  it('stays unavailable when the context comes back without WebGL2 and removes the map at once', async () => {
    vi.useFakeTimers();
    const onStatus = vi.fn();
    const { engine, map, state } = ready(setup({ onStatus }));
    engine.addCustomLayer({ id: 'occ-aircraft-3d', type: 'custom', render() {} }, 'models');
    engine.setFeatureState('occ-stands', 'A1', { selected: true });
    const before = liveEngineCount();
    state.loseContext(map);
    // Calls made while the context is lost wait for the rebuilt style.
    const update = engine.updateData('occ-flights', { add: [] });
    const idle = engine.whenIdle();

    // MapLibre 6.16 rebuilds the style, cannot create its painter and fires error instead of webglcontextrestored.
    state.failContextRestore(map);
    const unavailable = { engine: 'unavailable', basemap: 'off', reason: 'webgl' };
    expect(engine.status()).toEqual(unavailable);
    expect(onStatus).toHaveBeenLastCalledWith(unavailable);
    expect(engine.isReady()).toBe(false);
    expect(engine.map).toBeNull();
    // The engine removed the map, as MapLibre's constructor cleans up after the same error: no canvas or control is
    // left in the container under the screen's fallback, and no listener of the engine is left on the map.
    expect(map.removed).toBe(true);
    expect(map.listenerCount()).toBe(0);
    expect(liveEngineCount()).toBe(before - 1);
    expect(engine.container.isConnected).toBe(true);
    expect(engine.container.childElementCount).toBe(0);
    // What was waiting settles instead of hanging.
    await expect(update).resolves.toBeUndefined();
    await expect(idle).resolves.toBe(false);

    // The style it rebuilt loading on a later frame, a tile of the base map, its timer or a worker restart change
    // nothing: the map does not come back, nothing is put back on it, and later calls are dropped instead of waiting
    // for a style that will never draw.
    const calls = map.calls.length;
    state.emit(map, 'style.load');
    state.emit(map, 'sourcedata', { sourceId: 'openmaptiles', tile: {} });
    vi.advanceTimersByTime(BASEMAP_TIMEOUT_MS * 2);
    state.restartWorkers(map);
    state.emit(map, 'style.load');
    expect(engine.status()).toEqual(unavailable);
    expect(engine.isReady()).toBe(false);
    expect(map.getLayer('occ-aircraft-3d')).toBeUndefined();
    expect(map.featureStateOf('occ-stands', 'A1')).toBeUndefined();
    engine.setData('occ-stands', STANDS);
    engine.setFeatureState('occ-stands', 'A2', { selected: true });
    engine.setGroupVisibility('traffic', false);
    engine.addCustomLayer({ id: 'occ-top', type: 'custom', render() {} }, 'selection');
    engine.flyTo({ center: [-68.36, 18.57], zoom: 16 });
    await expect(engine.updateData('occ-flights', { add: [] })).resolves.toBeUndefined();
    expect(map.calls).toHaveLength(calls);
    expect(engine.pickAt([10, 20])).toBeNull();
    expect(engine.getCamera()).toBeNull();
    await expect(engine.whenIdle()).resolves.toBe(false);
    expect(onStatus.mock.calls.map(([status]) => status.engine)).toEqual(['ready', 'unavailable']);

    // destroy has only the container left to take away.
    engine.destroy();
    expect(engine.container.isConnected).toBe(false);
    expect(map.calls.filter(call => call.method === 'remove')).toHaveLength(1);
    expect(liveEngineCount()).toBe(before - 1);
  });

  it('refuses to remove a key without a feature id, as MapLibre does, so a context loss puts back what the map shows', () => {
    const { engine, map, state } = ready(setup());
    const shown = () => [
      map.featureStateOf('occ-flights', 'f:1'), map.featureStateOf('occ-flights', 'f:2'), map.featureStateOf('occ-stands', 'A1'),
    ];
    const loseAndRestore = () => {
      state.loseContext(map);
      state.restoreContext(map);
      state.emit(map, 'style.load');
    };
    engine.setFeatureState('occ-flights', 'f:1', { hover: true, selected: true });
    engine.setFeatureState('occ-flights', 'f:2', { hover: true });
    const calls = map.calls.length;
    expect(() => engine.removeFeatureState('occ-flights', undefined, 'hover')).toThrow(TypeError);
    expect(() => engine.removeFeatureState('occ-flights', null, 'hover')).toThrow(TypeError);
    // Nothing reached MapLibre, which refuses the combination and removes nothing (the fake throws on it).
    expect(map.calls).toHaveLength(calls);
    expect(shown()).toEqual([{ hover: true, selected: true }, { hover: true }, undefined]);
    // Neither did the engine's memory: after a context loss it puts back what the map showed.
    loseAndRestore();
    expect(shown()).toEqual([{ hover: true, selected: true }, { hover: true }, undefined]);

    // MapLibre's three forms stay in step through a context loss: one key, a feature's whole state (an empty key counts
    // as none) and every state of the source.
    engine.removeFeatureState('occ-flights', 'f:1', 'hover');
    engine.removeFeatureState('occ-flights', 'f:2', '');
    engine.setFeatureState('occ-stands', 'A1', { selected: true });
    expect(shown()).toEqual([{ selected: true }, undefined, { selected: true }]);
    loseAndRestore();
    expect(shown()).toEqual([{ selected: true }, undefined, { selected: true }]);
    engine.removeFeatureState('occ-flights');
    expect(shown()).toEqual([undefined, undefined, { selected: true }]);
    loseAndRestore();
    expect(shown()).toEqual([undefined, undefined, { selected: true }]);
  });

  it('destroy removes the map, its listeners and its container and is idempotent', async () => {
    vi.useFakeTimers();
    const onStatus = vi.fn();
    const { engine, map, host } = setup({ onStatus });
    const pendingUpdate = engine.updateData('occ-flights', { add: [] });
    const before = liveEngineCount();
    expect(map.listenerCount()).toBeGreaterThan(0);

    engine.destroy();
    expect(map.removed).toBe(true);
    expect(map.listenerCount()).toBe(0);
    expect(host.querySelector('.occ-map-engine')).toBeNull();
    expect(engine.container.isConnected).toBe(false);
    expect(engine.map).toBeNull();
    expect(engine.isReady()).toBe(false);
    expect(liveEngineCount()).toBe(before - 1);
    // A call that was waiting for the style settles instead of hanging.
    await expect(pendingUpdate).resolves.toBeUndefined();

    engine.destroy();
    expect(liveEngineCount()).toBe(before - 1);
    expect(map.calls.filter(call => call.method === 'remove')).toHaveLength(1);
    // The base-map timer is gone and nothing is reported after destroy.
    vi.advanceTimersByTime(BASEMAP_TIMEOUT_MS * 2);
    expect(onStatus).not.toHaveBeenCalled();
    engine.setData('occ-stands', STANDS);
    engine.flyTo({ zoom: 12 });
    expect(map.calls.at(-1).method).toBe('remove');
  });

  it('whenIdle asks for a frame and resolves on the next idle event, and false once the map is gone', async () => {
    const { engine, map, state } = ready(setup());
    const idle = engine.whenIdle();
    expect(map.calls.at(-1).method).toBe('triggerRepaint');
    let settled = false;
    void idle.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    state.emit(map, 'idle');
    await expect(idle).resolves.toBe(true);
    expect(map.listenerCount('idle')).toBe(0);

    // A wait cut short by destroy settles false and leaves no listener behind.
    const cut = engine.whenIdle();
    engine.destroy();
    await expect(cut).resolves.toBe(false);
    expect(map.listenerCount()).toBe(0);
    await expect(engine.whenIdle()).resolves.toBe(false);

    // Without a map there is nothing to wait for.
    const failing = setup({ fake: createFakeMapLibre({ constructorError: new GPUInitializationError() }) });
    await expect(failing.engine.whenIdle()).resolves.toBe(false);
  });

  it('a StrictMode-like create-destroy-create leaves exactly one live map and one container in the host', () => {
    const before = liveEngineCount();
    const fake = createFakeMapLibre();
    const host = document.createElement('div');
    document.body.append(host);
    const first = createMapEngine({ maplibre: fake.module, host, style: STYLE });
    first.destroy();
    const second = createMapEngine({ maplibre: fake.module, host, style: STYLE });
    engines.push(second);

    expect(host.querySelectorAll('.occ-map-engine')).toHaveLength(1);
    expect(host.firstElementChild).toBe(second.container);
    expect(host.querySelectorAll('canvas.maplibregl-canvas')).toHaveLength(1);
    expect(fake.state.maps).toHaveLength(2);
    expect(fake.state.liveMaps()).toEqual([fake.state.maps[1]]);
    // Never the same div twice, and one worker pool for both maps.
    expect(fake.state.maps[1].container).not.toBe(fake.state.maps[0].container);
    expect(fake.state.prewarmCount).toBe(1);
    expect(liveEngineCount()).toBe(before + 1);
  });

  it('never calls setStyle during the whole lifecycle', () => {
    const { engine, map, state } = setup({
      imageResolver: createImageResolver({ rasterize: squareRasterizer }), attribution: 'OCC',
    });
    expect(engine).not.toHaveProperty('applyStyle');
    expect(engine).not.toHaveProperty('setStyle');
    state.emit(map, 'style.load');
    engine.setData('occ-stands', STANDS);
    engine.setFeatureState('occ-stands', 'A1', { selected: true });
    engine.setGroupVisibility('stands', false);
    engine.applyThresholds({ polygons: 14, codes: 15, threeLine: 16 });
    engine.setInsets({ top: 40 });
    engine.flyTo({ center: [-68.36, 18.57], zoom: 16 });
    engine.setAttribution('OCC · Datos de aeronaves: adsb.fi');
    engine.addCustomLayer({ id: 'occ-aircraft-3d', type: 'custom', render() {} }, 'models');
    state.requestImage(map, 'airport-arp');
    state.loseContext(map);
    state.restoreContext(map);
    state.emit(map, 'style.load');
    engine.destroy();
    expect(map.styleCalls).toEqual([]);
    expect(map.calls.filter(call => call.method === 'setStyle')).toEqual([]);
  });

  it('hands the images the style names to MapLibre with what the resolver says of them', () => {
    const { map, state } = ready(setup({ imageResolver: createImageResolver({ rasterize: squareRasterizer }) }));
    const added = state.requestImage(map, 'airport-arp');
    expect(added.options).toEqual({ pixelRatio: 2, sdf: true });
    expect(added.image).toMatchObject({ width: 56, height: 40 });
    expect(added.image.data).toHaveLength(56 * 40 * 4);
    // Asking again adds nothing (the fake would throw on a second addImage); an unknown id adds nothing.
    expect(state.requestImage(map, 'airport-arp')).toBe(added);
    expect(state.requestImage(map, 'not-an-icon')).toBeNull();
    // A pattern is painted, not an SDF; an image stretched around a text says where it stretches, in image pixels.
    expect(state.requestImage(map, 'stand-hatch-pattern').options).toEqual({ pixelRatio: 2, sdf: false });
    expect(state.requestImage(map, 'stand-chip').options).toEqual({
      pixelRatio: 2, sdf: true, stretchX: [[12, 28]], stretchY: [[12, 20]], content: [10, 10, 30, 22],
    });
  });

  it('reports camera moves, clicks and pointer moves with what is under the pointer', () => {
    const onCamera = vi.fn();
    const onClick = vi.fn();
    const onPointerMove = vi.fn();
    const { engine, map, state } = ready(setup({ onCamera, onClick, onPointerMove }));
    engine.jumpTo({ center: [-68.36, 18.57], zoom: 16, bearing: -17, pitch: 55 });
    expect(onCamera).toHaveBeenLastCalledWith({ center: [-68.36, 18.57], zoom: 16, bearing: -17, pitch: 55 }, { byUser: false });
    expect(engine.getCamera()).toEqual({ center: [-68.36, 18.57], zoom: 16, bearing: -17, pitch: 55 });
    state.emit(map, 'moveend', { originalEvent: new MouseEvent('mouseup') });
    expect(onCamera).toHaveBeenLastCalledWith(expect.any(Object), { byUser: true });

    const feature = { id: 1, layer: { id: 'occ-stand-points' }, properties: { code: 'B21' } };
    state.setRenderedFeatures(map, () => [feature]);
    state.emit(map, 'click', { point: { x: 10, y: 20 }, lngLat: { lng: -68.36, lat: 18.57 } });
    expect(onClick).toHaveBeenCalledExactlyOnceWith({
      point: { x: 10, y: 20 }, lngLat: [-68.36, 18.57], hit: { kind: 'stand', id: 'B21', feature }, originalEvent: undefined,
    });
    state.emit(map, 'mousemove', { point: { x: 11, y: 21 }, lngLat: { lng: -68.36, lat: 18.57 } });
    expect(onPointerMove).toHaveBeenLastCalledWith(expect.objectContaining({ hit: { kind: 'stand', id: 'B21', feature } }));
    state.emit(map, 'mouseout');
    expect(onPointerMove).toHaveBeenLastCalledWith(null);

    engine.setCursor('pointer');
    expect(map.getCanvas().style.cursor).toBe('pointer');
    expect(engine.project([-68.36, 18.57])).toEqual({ x: 720, y: 450 });
    expect(engine.cameraForBounds([[-68.4, 18.55], [-68.33, 18.59]])).toMatchObject({ bearing: 0 });

    // Without handlers the engine does not listen to clicks or the pointer at all.
    const quiet = setup();
    expect(quiet.map.listenerCount('click') + quiet.map.listenerCount('mousemove')).toBe(0);
  });

  it('drops a click whose press travelled further than a click may: a drag, even after MapLibre forgot its press (R4-SEGUIR)', () => {
    const onClick = vi.fn();
    const { map, state } = ready(setup({ onClick }));
    const at = (x, y) => ({ point: { x, y }, lngLat: { lng: -68.36, lat: 18.57 } });
    // The QA's drag to orbit: pressed at 502,361, released 200 px away, where MapLibre still fires its click.
    state.emit(map, 'mousedown', at(502, 361));
    state.emit(map, 'mousemove', at(600, 361));
    state.emit(map, 'click', at(702, 361));
    expect(onClick).not.toHaveBeenCalled();
    // A drag that comes back to where it began is a gesture too.
    state.emit(map, 'mousedown', at(300, 300));
    state.emit(map, 'mousemove', at(340, 300));
    state.emit(map, 'click', at(300, 300));
    expect(onClick).not.toHaveBeenCalled();
    // A click that wobbles within 3 px is a click, and so is one by touch.
    state.emit(map, 'mousedown', at(100, 100));
    state.emit(map, 'mousemove', at(102, 101));
    state.emit(map, 'click', at(102, 101));
    expect(onClick).toHaveBeenCalledTimes(1);
    state.emit(map, 'touchstart', at(50, 50));
    state.emit(map, 'click', at(51, 50));
    expect(onClick).toHaveBeenCalledTimes(2);
    // A drag by touch is not.
    state.emit(map, 'touchstart', at(50, 50));
    state.emit(map, 'touchmove', at(90, 50));
    state.emit(map, 'click', at(90, 50));
    expect(onClick).toHaveBeenCalledTimes(2);
    // A click with no press seen (a keyboard's, a test's) still counts.
    state.emit(map, 'click', at(10, 10));
    expect(onClick).toHaveBeenCalledTimes(3);
  });

  it('reports a double click with what is under it; prevented, MapLibre does not zoom, else it zooms in (M4)', () => {
    let prevent = true;
    const onDoubleClick = vi.fn(event => { if (prevent) event.preventDefault(); });
    const { engine, map, state } = ready(setup({ onDoubleClick }));
    engine.jumpTo({ center: [-68.36, 18.57], zoom: 16 });
    const feature = { id: 1, layer: { id: 'occ-stand-points' }, properties: { code: 'B21' } };
    state.setRenderedFeatures(map, () => [feature]);
    const at = { point: { x: 10, y: 20 }, lngLat: { lng: -68.36, lat: 18.57 } };
    expect(state.doubleClick(map, at)).toBe(true);
    expect(onDoubleClick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      point: { x: 10, y: 20 }, lngLat: [-68.36, 18.57], hit: { kind: 'stand', id: 'B21', feature },
      preventDefault: expect.any(Function),
    }));
    expect(map.getZoom()).toBe(16);
    // Not prevented (nothing to follow under it): MapLibre's own zoom, one level in.
    prevent = false;
    expect(state.doubleClick(map, at)).toBe(false);
    expect(map.getZoom()).toBe(17);
    // Without the handler the engine does not listen to double clicks.
    expect(setup().map.listenerCount('dblclick')).toBe(0);
  });

  it('setOrbitMode lifts the zoom limit to 22 with the tilt and gives both back, easing the camera within (M4)', () => {
    const { engine, map } = ready(setup({ camera: { center: [-68.36, 18.57], zoom: 17 } }));
    expect(map.getMaxZoom()).toBe(19.5);
    engine.setOrbitMode(true);
    expect([map.getMaxZoom(), map.getMaxPitch()]).toEqual([22, 85]);
    expect(map.doubleClickZoom.isEnabled()).toBe(false);
    engine.jumpTo({ zoom: 21.6, pitch: 80 });
    expect(map.getZoom()).toBe(21.6);
    // Twice is once: the limits saved are the map's own, not the orbit's.
    engine.setOrbitMode(true);
    engine.setOrbitMode(false);
    expect([map.getMaxZoom(), map.getMaxPitch()]).toEqual([19.5, 65]);
    expect(map.getZoom()).toBe(19.5);
    expect(map.doubleClickZoom.isEnabled()).toBe(true);
  });

  it('following an aircraft in the air lowers the map\'s maxZoom to 18 for the base map\'s tiles, the camera keeps its zoom (FOLLOW-ALTITUD)', () => {
    const { engine, map } = ready(setup({ camera: { center: [-68.36, 18.57], zoom: 17 } }));
    expect(ORBIT_AIR_TILES).toEqual({ maxZoom: 18, aboveM: 300, belowM: 150 });
    const from = map.calls.length;
    const calls = name => map.calls.slice(from).filter(call => call.method === name);
    engine.setOrbitMode(true);
    // On the ground and near it (taxiing, parked, the first metres of a climb): the orbit as before.
    engine.jumpTo({ center: [-68.36, 18.57], zoom: 20.9, pitch: 74, elevation: 0 });
    engine.jumpTo({ zoom: 20.9, elevation: 299 });
    expect([map.getMaxZoom(), map.getZoom()]).toEqual([22, 20.9]);
    expect(calls('setTransformConstrain')).toEqual([]);
    // From 300 m: the map's limit is 14 + 4 (no split past the base map's z14), the orbit's own constrain keeps the
    // camera's zoom up to 22; once, not every frame.
    engine.jumpTo({ zoom: 20.9, elevation: 10_000 });
    expect([map.getMaxZoom(), map.getZoom()]).toEqual([18, 20.9]);
    engine.jumpTo({ zoom: 22.5, elevation: 10_100 });
    engine.jumpTo({ zoom: 21.6, elevation: 10_200 });
    expect(map.getZoom()).toBe(21.6);
    expect(calls('setTransformConstrain').map(call => call.args)).toEqual([['function']]);
    expect(calls('setMaxZoom').filter(call => call.args[0] === 18)).toHaveLength(1);
    // A screen's limits while in the air (M9) wait for the orbit to come down; they never undo the tiles' limit.
    engine.setCameraLimits({ maxBounds: null, minZoom: null, maxZoom: 22 });
    expect(map.getMaxZoom()).toBe(18);
    // Between 150 and 300 m it stays; under 150 m the orbit's 22 and MapLibre's own constrain are back.
    engine.jumpTo({ zoom: 21.6, elevation: 200 });
    expect(map.getMaxZoom()).toBe(18);
    engine.jumpTo({ zoom: 21.6, elevation: 120 });
    expect([map.getMaxZoom(), map.getZoom(), map.transformConstrain]).toEqual([22, 21.6, null]);
    // Back in the air, then «Dejar de seguir»: everything restored exactly, the camera within the map's own range.
    engine.jumpTo({ zoom: 21.6, elevation: 9_000 });
    expect(map.getMaxZoom()).toBe(18);
    engine.setOrbitMode(false);
    expect([map.getMaxZoom(), map.getZoom(), map.transformConstrain, map.getMaxPitch()]).toEqual([22, 21.6, null, 65]);
    // Outside the orbit an elevation changes nothing.
    engine.setCameraLimits({});
    engine.jumpTo({ zoom: 16, elevation: 5_000 });
    expect([map.getMaxZoom(), map.transformConstrain]).toEqual([ENGINE_MAX_ZOOM, null]);
    // The overlay sources are never touched: no source call but the base map's zoom function (2026-11-29,
    // applyAirTileZoom), built once with MapLibre's own LOD.
    const sourceCalls = map.calls.slice(from).filter(call => /Source|setTiles|setUrl|setStyle/.test(call.method));
    expect(sourceCalls.map(call => [call.method, ...call.args])).toEqual([
      ['setSourceTileLodParams', ...TILE_LOD.full, BASEMAP_SOURCE_ID],
    ]);
  });

  it('a second «Seguir en 3D» in the air lowers the maxZoom to 18 again and nothing lifts it while in the air (FOLLOW-ALTITUD)', () => {
    const { engine, map } = ready(setup({ camera: { center: [-68.36, 18.57], zoom: 17 } }));
    // First follow in the air, then «Dejar de seguir»: the map's own range is back.
    engine.setOrbitMode(true);
    engine.jumpTo({ center: [-68.36, 18.57], zoom: 20.9, pitch: 74, elevation: 10_000 });
    expect(map.getMaxZoom()).toBe(18);
    engine.setOrbitMode(false);
    expect([map.getMaxZoom(), map.transformConstrain]).toEqual([ENGINE_MAX_ZOOM, null]);
    // The re-entry: the orbit's 22 on the ground, and 18 again with the first jump in the air, with its constrain.
    const from = map.calls.length;
    const calls = name => map.calls.slice(from).filter(call => call.method === name);
    engine.setOrbitMode(true);
    expect(map.getMaxZoom()).toBe(22);
    engine.jumpTo({ center: [-68.5, 18.9], zoom: 20.9, pitch: 74, elevation: 10_400 });
    expect([map.getMaxZoom(), map.getZoom(), typeof map.transformConstrain]).toEqual([18, 20.9, 'function']);
    expect(calls('setTransformConstrain').map(call => call.args)).toEqual([['function']]);
    // While in the air, no way a maxZoom reaches the map lifts it past 18: the frames of the follow, «Muy cerca»
    // (zoom 22) and a screen's limits (M9), with or without a move on the way.
    const inAir = map.calls.length;
    for (let frame = 0; frame < 30; frame += 1) {
      engine.jumpTo({ center: [-68.5 + frame * 1e-4, 18.9], zoom: frame % 2 ? 22 : 20.9, pitch: 80, elevation: 10_400 });
    }
    engine.setCameraLimits({ maxBounds: null, minZoom: null, maxZoom: 22 });
    engine.setCameraLimits({ maxBounds: null, minZoom: null, maxZoom: 24 }, { afterMove: true });
    map._fire('moveend', {});
    expect(map.calls.slice(inAir).filter(call => call.method === 'setMaxZoom' && call.args[0] > 18)).toEqual([]);
    expect([map.getMaxZoom(), map.getZoom()]).toEqual([18, 22]);
    // Down again, the orbit gives back the latest screen limit (24) over its own 22.
    engine.setOrbitMode(false);
    expect([map.getMaxZoom(), map.transformConstrain]).toEqual([24, null]);
  });

  it('in the air no base map tile is reparsed past its z14, so a camera that travels asks for each tile once (FOLLOW-ALTITUD, 2026-11-29)', () => {
    const context = ready(setup({ camera: { center: [-68.36, 18.57], zoom: 17 } }));
    const { engine, map, state } = context;
    const basemap = () => map.getSource(BASEMAP_SOURCE_ID);
    const overlays = () => [...map.sources.values()].filter(source => source.type !== 'vector');
    expect(basemap().type).toBe('vector');
    // The zoom a tile under the camera wants at cruise (covering_tiles.ts: measured to the centre up at the aircraft).
    const wants = 20.6;
    engine.setOrbitMode(true);
    engine.jumpTo({ center: [-68.36, 18.57], zoom: 20.9, pitch: 74, elevation: 0 });
    expect(basemap().calculateTileZoom).toBeUndefined();
    // From 300 m: capped at the source's maxzoom (14), a tile farther away keeps the lower zoom it wants.
    engine.jumpTo({ zoom: 20.9, pitch: 82, elevation: 10_000 });
    expect(basemap().calculateTileZoom(wants, 0, 0, 0, 36.87)).toBe(14);
    expect(basemap().calculateTileZoom(11.2, 0, 0, 0, 36.87)).toBe(11.2);
    // The overlays (GeoJSON, raster) keep MapLibre's own.
    expect(overlays().every(source => source.calculateTileZoom === undefined)).toBe(true);
    // Once, not every frame.
    const capped = basemap().calculateTileZoom;
    for (let frame = 0; frame < 10; frame += 1) engine.jumpTo({ center: [-68.36 - frame * 1e-3, 18.57], elevation: 10_000 });
    expect(basemap().calculateTileZoom).toBe(capped);
    // The 3D watchdog's fewer tiles (setTileLod) in the air: its function, capped too; back to full, capped again.
    engine.setTileLod('reduced');
    expect(basemap().calculateTileZoom(wants, 0, 0, 0, 36.87)).toBe(14);
    expect(map.calls.filter(call => call.method === 'setSourceTileLodParams').at(-1).args.slice(0, 2))
      .toEqual([...TILE_LOD.reduced]);
    engine.setTileLod('full');
    expect(basemap().calculateTileZoom(wants, 0, 0, 0, 36.87)).toBe(14);
    // A context loss rebuilds the style: its new base map is capped once it is ready.
    state.loseContext(map);
    state.restoreContext(map);
    state.emit(map, 'style.load');
    expect(basemap().calculateTileZoom?.(wants, 0, 0, 0, 36.87)).toBe(14);
    // Down under 150 m the function the source had is back, and with «Dejar de seguir» too.
    engine.jumpTo({ zoom: 20.9, elevation: 100 });
    expect(basemap().calculateTileZoom(wants, 0, 0, 0, 36.87)).toBe(wants);
    engine.jumpTo({ zoom: 20.9, elevation: 10_000 });
    expect(basemap().calculateTileZoom(wants, 0, 0, 0, 36.87)).toBe(14);
    engine.setOrbitMode(false);
    expect(basemap().calculateTileZoom(wants, 0, 0, 0, 36.87)).toBe(wants);
  });

  it('setCameraLimits and setOrbitMode do not fight: the orbit keeps zoom 22 and gives back the latest limits (M4, M9)', () => {
    const { engine, map } = ready(setup({ camera: { center: [-68.36, 18.57], zoom: 15 } }));
    const box = [[-68.42, 18.53], [-68.32, 18.6]];
    // The airport lock of Mapa de posiciones (M9), then «Seguir en 3D» and, after it, the release of the lock.
    engine.setCameraLimits({ maxBounds: box, minZoom: 13 });
    engine.setOrbitMode(true);
    expect(map.getMaxZoom()).toBe(22);
    engine.setCameraLimits({ maxBounds: null, minZoom: null, maxZoom: 22 });
    expect(map.options).toMatchObject({ maxBounds: null, minZoom: ENGINE_MIN_ZOOM, maxZoom: 22 });
    // A screen's lower limit during the orbit waits for its end: the orbit keeps 22 meanwhile.
    engine.setCameraLimits({ maxBounds: null, minZoom: null, maxZoom: 20 });
    expect(map.getMaxZoom()).toBe(22);
    engine.jumpTo({ zoom: 21.6 });
    engine.setOrbitMode(false);
    expect([map.getMaxZoom(), map.getZoom()]).toEqual([20, 20]);
    // As OccMap ends it: the orbit off, the flight home under way, then the lock back once it lands (afterMove), which
    // restores the screen's own range.
    engine.setOrbitMode(true);
    engine.setOrbitMode(false);
    map.moving = true;
    engine.setCameraLimits({ maxBounds: box, minZoom: 13 }, { afterMove: true });
    expect(map.getMaxZoom()).toBe(20);
    map.moving = false;
    map._fire('moveend', {});
    expect(map.options).toMatchObject({ maxBounds: box, minZoom: 13, maxZoom: ENGINE_MAX_ZOOM });
    // A wait still pending when the orbit ends applies at the end of its jump, not under the limit it gives back.
    engine.setOrbitMode(true);
    engine.setCameraLimits({ maxBounds: null, minZoom: null, maxZoom: 22 });
    map.moving = true;
    engine.setCameraLimits({ maxBounds: box, minZoom: 13 }, { afterMove: true });
    engine.setOrbitMode(false);
    map.moving = false;
    map._fire('moveend', {});
    expect(map.options).toMatchObject({ maxBounds: box, minZoom: 13, maxZoom: ENGINE_MAX_ZOOM });
    // Without the release (Panorama, Monitoreo) the orbit gives back the map's own limit.
    engine.setOrbitMode(true);
    engine.setOrbitMode(false);
    expect(map.getMaxZoom()).toBe(ENGINE_MAX_ZOOM);
  });

  it('setCloseUp hides the layers marked for it and narrows the filtered ones; their groups win back (M4)', () => {
    const overlay = {
      sources: { 'occ-traffic': { type: 'geojson', promoteId: 'id' }, 'occ-stands': { type: 'geojson' } },
      layers: [
        { slot: 'traffic', id: 'occ-traffic-points', type: 'circle', source: 'occ-traffic',
          metadata: { 'occ:group': 'traffic' } },
        { slot: 'traffic', id: 'occ-traffic-tags', type: 'symbol', source: 'occ-traffic', filter: ['==', ['get', 'own'], false],
          layout: { visibility: 'none' }, metadata: { 'occ:group': 'traffic.labels', 'occ:closeUp': 'hide' } },
        { slot: 'traffic', id: 'occ-aviam-tags', type: 'symbol', source: 'occ-traffic', filter: ['get', 'own'],
          metadata: { 'occ:group': 'traffic', 'occ:closeUpFilter': ['get', 'selected'] } },
        { slot: 'standLabels', id: 'occ-stand-codes', type: 'symbol', source: 'occ-stands',
          metadata: { 'occ:group': 'stands', 'occ:closeUp': 'hide' } },
      ],
    };
    const style = buildOccStyle({ overlays: [overlay] });
    const { engine, map } = ready(setup({ style }));
    const shown = id => map.getLayer(id).layout.visibility ?? 'visible';
    expect(engine.isCloseUp()).toBe(false);
    // The other traffic's tags are on from the layers menu.
    engine.setGroupVisibility('traffic.labels', true);
    engine.setCloseUp(true);
    expect(engine.isCloseUp()).toBe(true);
    expect(['occ-traffic-points', 'occ-traffic-tags', 'occ-stand-codes', 'occ-aviam-tags'].map(shown))
      .toEqual(['visible', 'none', 'none', 'visible']);
    expect(map.getFilter('occ-aviam-tags')).toEqual(['all', ['get', 'own'], ['get', 'selected']]);
    // Nothing more while the answer stays.
    const calls = map.layoutCalls.length + map.filterCalls.length;
    engine.setCloseUp(true);
    expect(map.layoutCalls.length + map.filterCalls.length).toBe(calls);
    // A group turned on close up stays hidden until the camera goes back; one turned off stays off after it.
    engine.setGroupVisibility('stands', true);
    expect(shown('occ-stand-codes')).toBe('none');
    engine.setGroupVisibility('traffic.labels', false);
    engine.setCloseUp(false);
    expect(['occ-traffic-tags', 'occ-stand-codes'].map(shown)).toEqual(['none', 'visible']);
    expect(map.getFilter('occ-aviam-tags')).toEqual(['get', 'own']);
    engine.setGroupVisibility('traffic.labels', true);
    engine.setCloseUp(true);
    engine.setCloseUp(false);
    expect(shown('occ-traffic-tags')).toBe('visible');
  });

  it('setSky waits for the style, sets the sky once, takes it away and puts it back after a context loss (M4)', () => {
    const context = setup();
    const { engine, map, state } = context;
    const skyCalls = () => map.calls.filter(call => call.method === 'setSky');
    const sky = occSky('dark');
    // No sky asked for: MapLibre is never told to have none.
    engine.setSky(null);
    expect(engine.getSky()).toBeNull();
    // Before the style has loaded the call waits.
    engine.setSky(sky);
    expect(skyCalls()).toHaveLength(0);
    ready(context);
    expect(skyCalls()).toHaveLength(1);
    expect(map.getSky()).toEqual(sky);
    expect(engine.getSky()).toEqual(sky);
    // The same sky again, even as another object, changes nothing; a copy is kept, so changing the caller's does not.
    engine.setSky(occSky('dark'));
    sky['sky-color'] = '#ff0000';
    expect(skyCalls()).toHaveLength(1);
    expect(engine.getSky()['sky-color']).toBe(occSky('dark')['sky-color']);
    // A context loss drops it with the style; the rebuilt style gets it back.
    state.loseContext(map);
    state.restoreContext(map);
    state.emit(map, 'style.load');
    expect(skyCalls()).toHaveLength(2);
    expect(map.getSky()).toEqual(occSky('dark'));
    // null takes it away (MapLibre's setSky(undefined)), and a context loss then brings none back.
    engine.setSky(null);
    expect(skyCalls().at(-1).args).toEqual([undefined]);
    expect(map.getSky()).toBeUndefined();
    state.loseContext(map);
    state.restoreContext(map);
    state.emit(map, 'style.load');
    expect(skyCalls()).toHaveLength(3);
    // The sky is a property of the style: never a setStyle.
    expect(map.styleCalls).toHaveLength(0);
  });

  it('a map with the globe warms the globe programs at rest, from each painter, and lets go on destroy (PERF-FLUIDEZ, 2026-11-29)', () => {
    const context = ready(setup({ style: buildOccStyle({ basemap: false, projection: 'globe' }) }));
    const { engine, map, state } = context;
    const linked = [];
    const programCache = {
      programs: {},
      getProgram(variant) {
        const key = `${variant.name}/${variant.projectionShaderVariant.name}`;
        if (!this.programs[key]) linked.push(key);
        this.programs[key] ||= { key };
        return this.programs[key];
      },
    };
    const own = programCache.getProgram;
    map.painter = { programCache };
    const style = { projection: { name: 'globe', _verticalPerspectiveProjection: {
      shaderVariantName: 'globe', shaderDefine: '#define GLOBE', shaderPreludeCode: { vertexSource: '' },
    } } };
    Object.defineProperty(map, 'style', { configurable: true, get: () => style });
    const idle = [];
    vi.stubGlobal('requestIdleCallback', task => idle.push(task));
    const repaints = () => map.calls.filter(call => call.method === 'triggerRepaint').length;
    const before = repaints();
    state.emit(map, 'idle');
    // The first idle wraps the cache and asks for a frame that shows it the programs drawn.
    expect(programCache.getProgram).not.toBe(own);
    expect(repaints()).toBe(before + 1);
    programCache.getProgram({ name: 'fill', projectionShaderVariant: { name: 'mercator' } });
    state.emit(map, 'idle');
    expect(idle).toHaveLength(1);
    // One program per idle callback: the globe's depth pass and atmosphere first, then what the map drew.
    for (let step = 0; step < 3; step += 1) idle.shift()();
    expect(linked).toEqual(['fill/mercator', 'depth/globe', 'atmosphere/globe', 'fill/globe']);
    engine.destroy();
    expect(programCache.getProgram).toBe(own);
  });

  it('a map with a painter links at rest the Mercator programs of its symbol layers not drawn yet (SEG-05, 1-dic)', () => {
    const linked = [];
    const programCache = {
      programs: {},
      getProgram(variant) {
        const key = `${variant.name}${variant.programConfiguration?.cacheKey ?? ''}/${variant.projectionShaderVariant.name}`;
        if (!this.programs[key]) linked.push(key);
        this.programs[key] ||= { key };
        return this.programs[key];
      },
    };
    const own = programCache.getProgram;
    const fake = createFakeMapLibre();
    const Base = fake.module.Map;
    fake.module.Map = class extends Base {
      constructor(options) {
        super(options);
        this.painter = { programCache };
      }
    };
    const context = ready(setup({ fake, style: buildOccStyle({ basemap: false }) }));
    const { engine, map, state } = context;
    class Configuration {
      constructor(layer, zoom, filter) {
        this.cacheKey = Object.keys(layer.paintSpec).filter(filter).map(key => `/u_${key}`).join('');
      }
    }
    const stands = { type: 'symbol', id: 'stands', visibility: 'visible', minzoom: 15, paint: {},
      paintSpec: { 'text-color': 1 }, layout: { get: () => null }, serialize: () => ({ layout: { 'text-field': 'x' } }) };
    map.getLayersOrder = () => ['stands'];
    const getLayer = map.getLayer.bind(map);
    map.getLayer = id => (id === 'stands' ? stands : getLayer(id));
    const idle = [];
    vi.stubGlobal('requestIdleCallback', task => idle.push(task));
    state.emit(map, 'idle');
    expect(programCache.getProgram).not.toBe(own);
    programCache.getProgram({ name: 'fill', programConfiguration: new Configuration({ paintSpec: {} }, 12, () => true),
      projectionShaderVariant: { name: 'mercator' } });
    state.emit(map, 'idle');
    expect(idle.length).toBeGreaterThan(0);
    while (idle.length > 0) idle.shift()();
    expect(linked).toContain('symbolSDF/u_text-color/mercator');
    engine.destroy();
    expect(programCache.getProgram).toBe(own);
  });

  it('a Mercator map wraps no program cache', () => {
    const context = ready(setup({ style: buildOccStyle({ basemap: false }) }));
    const programCache = { getProgram: () => ({}) };
    const own = programCache.getProgram;
    context.map.painter = { programCache };
    context.state.emit(context.map, 'idle');
    expect(programCache.getProgram).toBe(own);
  });

  it('setSkySuppressed takes the sky away for the 3D watchdog and puts the one set back (ANTICONGELAMIENTO-3D)', () => {
    const context = setup();
    const { engine, map } = context;
    const skyCalls = () => map.calls.filter(call => call.method === 'setSky');
    ready(context);
    // Without a sky set, suppressing it tells MapLibre nothing.
    engine.setSkySuppressed(true);
    expect(skyCalls()).toHaveLength(0);
    engine.setSky(occSky('dark'));
    expect(skyCalls()).toHaveLength(1);
    expect(map.getSky()).toBeUndefined();
    expect(engine.getSky()).toEqual(occSky('dark'));
    engine.setSkySuppressed(false);
    expect(map.getSky()).toEqual(occSky('dark'));
    engine.setSkySuppressed(true);
    expect(map.getSky()).toBeUndefined();
    expect(engine.isSkySuppressed()).toBe(true);
    // The same answer again changes nothing.
    engine.setSkySuppressed(true);
    expect(skyCalls()).toHaveLength(3);
    engine.setSkySuppressed(false);
    expect(map.getSky()).toEqual(occSky('dark'));
    expect(map.styleCalls).toHaveLength(0);
  });

  it('setTileLod asks MapLibre for fewer tiles and for its own again, once per change (ANTICONGELAMIENTO-3D)', () => {
    const context = setup();
    const { engine, map, state } = context;
    const lodCalls = () => map.calls.filter(call => call.method === 'setSourceTileLodParams');
    expect(engine.getTileLod()).toBe('full');
    engine.setTileLod('full');
    // Before the style the call waits.
    engine.setTileLod('reduced');
    expect(lodCalls()).toHaveLength(0);
    ready(context);
    expect(lodCalls().map(call => call.args.slice(0, 2))).toEqual([[...TILE_LOD.reduced]]);
    engine.setTileLod('reduced');
    expect(lodCalls()).toHaveLength(1);
    // Kept across a context loss.
    state.loseContext(map);
    state.restoreContext(map);
    state.emit(map, 'style.load');
    expect(lodCalls()).toHaveLength(2);
    engine.setTileLod('full');
    expect(lodCalls().at(-1).args.slice(0, 2)).toEqual([...TILE_LOD.full]);
    expect(engine.getTileLod()).toBe('full');
  });

  it('setProjection moves the globe blend once, without a setStyle, and puts it back after a context loss (perf lane, 2026-11-28)', () => {
    const style = buildOccStyle({ basemap: false, projection: 'globe' });
    const context = setup({ style });
    const { engine, map, state } = context;
    const projectionCalls = () => map.calls.filter(call => call.method === 'setProjection');
    // The style's projection until the engine moves it.
    expect(engine.getProjection()).toEqual(globeProjection());
    const blend = globeProjection({ globe: 3.9, mercator: 5.85 });
    // Before the style has loaded the call waits.
    engine.setProjection(blend);
    expect(projectionCalls()).toHaveLength(0);
    ready(context);
    expect(projectionCalls()).toHaveLength(1);
    expect(map.getProjection()).toEqual(blend);
    // The same blend again, even as another object, changes nothing; a copy is kept.
    engine.setProjection(globeProjection({ globe: 3.9, mercator: 5.85 }));
    blend.type[3] = 1;
    expect(projectionCalls()).toHaveLength(1);
    expect(engine.getProjection()).toEqual(globeProjection({ globe: 3.9, mercator: 5.85 }));
    // A context loss drops it with the style; the rebuilt style gets the moved blend back.
    state.loseContext(map);
    state.restoreContext(map);
    state.emit(map, 'style.load');
    expect(projectionCalls()).toHaveLength(2);
    expect(map.getProjection()).toEqual(globeProjection({ globe: 3.9, mercator: 5.85 }));
    // Nothing asked: nothing changes. The projection is a property of the style: never a setStyle.
    engine.setProjection(null);
    expect(projectionCalls()).toHaveLength(2);
    expect(map.styleCalls).toHaveLength(0);
  });

  it('a style without a projection is never given one by a context loss (perf lane, 2026-11-28)', () => {
    const context = ready(setup());
    const { engine, map, state } = context;
    expect(engine.getProjection()).toBeNull();
    state.loseContext(map);
    state.restoreContext(map);
    state.emit(map, 'style.load');
    expect(map.calls.filter(call => call.method === 'setProjection')).toHaveLength(0);
  });

  it('onUserGesture hears a person pan, zoom, rotate and tilt the map, never a move the code makes', () => {
    const onUserGesture = vi.fn();
    const onCamera = vi.fn();
    const { engine, map, state } = ready(setup({ onUserGesture, onCamera, camera: { center: [-68.36, 18.57], zoom: 12 } }));
    const person = type => ({ originalEvent: new MouseEvent(type) });
    // The moves the code makes, whatever they change, carry no DOM event: no gesture, nobody interacting.
    engine.jumpTo({ center: [-68.37, 18.58], zoom: 13, bearing: -17, pitch: 40 });
    engine.easeTo({ zoom: 14, duration: 0 });
    engine.flyTo({ zoom: 10, duration: 0 });
    state.emit(map, 'zoomstart');
    expect(onUserGesture).not.toHaveBeenCalled();
    expect(engine.isInteracting()).toBe(false);
    // A drag pans; it lasts until its move ends, and meanwhile the person is moving the map.
    state.emit(map, 'dragstart', person('mousedown'));
    expect(onUserGesture).toHaveBeenLastCalledWith({ kind: 'pan' });
    expect(engine.isInteracting()).toBe(true);
    state.emit(map, 'moveend', person('mouseup'));
    expect(engine.isInteracting()).toBe(false);
    expect(onCamera).toHaveBeenLastCalledWith(expect.any(Object), { byUser: true });
    // The wheel (or a zoom button) zooms, the right button rotates and tilts.
    for (const [type, kind] of [['zoomstart', 'zoom'], ['rotatestart', 'rotate'], ['pitchstart', 'pitch']]) {
      state.emit(map, type, person('wheel'));
      expect(onUserGesture, type).toHaveBeenLastCalledWith({ kind });
      expect(engine.isInteracting(), type).toBe(true);
      state.emit(map, 'moveend', person('mouseup'));
    }
    // A zoom the map makes for a person (its zoom buttons pass the click) is theirs too.
    map.easeTo({ zoom: 11, originalEvent: new MouseEvent('click') });
    expect(onUserGesture).toHaveBeenLastCalledWith({ kind: 'zoom' });
    expect(engine.isInteracting()).toBe(false);
    // MapLibre's keyboard pans with the arrow keys: a move that starts with one is a pan; Shift rotates or tilts, and
    // the + and − keys zoom (their zoomstart says so).
    const calls = onUserGesture.mock.calls.length;
    state.emit(map, 'movestart', { originalEvent: new KeyboardEvent('keydown', { key: 'ArrowLeft' }) });
    expect(onUserGesture).toHaveBeenLastCalledWith({ kind: 'pan' });
    state.emit(map, 'movestart', { originalEvent: new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true }) });
    state.emit(map, 'movestart', { originalEvent: new KeyboardEvent('keydown', { key: '+' }) });
    state.emit(map, 'movestart', person('wheel'));
    expect(onUserGesture).toHaveBeenCalledTimes(calls + 1);
    state.emit(map, 'moveend');
    // Without a handler the engine still knows who moves the map; without a map nobody does.
    const quiet = ready(setup());
    quiet.state.emit(quiet.map, 'dragstart', person('mousedown'));
    expect(quiet.engine.isInteracting()).toBe(true);
    quiet.engine.destroy();
    expect(quiet.engine.isInteracting()).toBe(false);
  });

  // QA of 2026-11-29 (MON-RUEDA): MapLibre 6.16 ends a wheel or trackpad zoom with a moveend without a DOM event.
  it('a move a person started is theirs even when its moveend carries no DOM event; isMoving reads MapLibre', () => {
    const onCamera = vi.fn();
    const { engine, map, state } = ready(setup({ onCamera, camera: { center: [-68.36, 18.57], zoom: 12 } }));
    state.emit(map, 'zoomstart', { originalEvent: new WheelEvent('wheel') });
    state.emit(map, 'moveend');
    expect(onCamera).toHaveBeenLastCalledWith(expect.any(Object), { byUser: true });
    // The next move the code makes is not.
    engine.jumpTo({ zoom: 13 });
    expect(onCamera).toHaveBeenLastCalledWith(expect.any(Object), { byUser: false });
    expect(engine.isMoving()).toBe(false);
    map.moving = true;
    expect(engine.isMoving()).toBe(true);
    map.moving = false;
  });

  // Round 3 of the QA of 2 December 2026 (rueda, noc/mon/fm-1440.json): one notch of the wheel (deltaY 100) starts
  // MapLibre's zoom from a 40 ms timer, whose zoomstart carries no DOM event; the scroll zoom handler is active then.
  it('a single wheel notch is the zoom of a person though its zoomstart carries no DOM event; a move of the code is not', () => {
    const onCamera = vi.fn();
    const onUserGesture = vi.fn();
    const { map, state } = ready(setup({ onCamera, onUserGesture, camera: { center: [-68.65, 18.7058], zoom: 6.11 } }));
    let wheeling = false;
    map.scrollZoom.isActive = () => wheeling;
    // A move of the code (an easeTo of a view): no DOM event and the wheel idle.
    state.emit(map, 'zoomstart');
    state.emit(map, 'moveend');
    expect(onUserGesture).not.toHaveBeenCalled();
    expect(onCamera).toHaveBeenLastCalledWith(expect.any(Object), { byUser: false });
    // The notch.
    wheeling = true;
    state.emit(map, 'zoomstart');
    expect(onUserGesture).toHaveBeenCalledWith({ kind: 'zoom' });
    state.emit(map, 'moveend');
    expect(onCamera).toHaveBeenLastCalledWith(expect.any(Object), { byUser: true });
    // A drag start without its DOM event is still not a gesture, wheel or not.
    onUserGesture.mockClear();
    state.emit(map, 'dragstart');
    expect(onUserGesture).not.toHaveBeenCalled();
  });

  it('getViewport is the size of the map on screen, or nothing without one', () => {
    const { engine, state, map } = ready(setup());
    expect(engine.getViewport()).toEqual({ width: 1440, height: 900 });
    state.resize(map, { width: 1920, height: 1080 });
    expect(engine.getViewport()).toEqual({ width: 1920, height: 1080 });
    state.resize(map, { width: 0, height: 1080 });
    expect(engine.getViewport()).toBeNull();
    engine.destroy();
    expect(engine.getViewport()).toBeNull();
  });

  it('reports resizes and the bounds on screen, and picks under a moving pointer only when the hit is read', () => {
    const onResize = vi.fn();
    const onPointerMove = vi.fn();
    const { engine, map, state } = ready(setup({ onResize, onPointerMove, camera: { center: [-68.3634, 18.5674], zoom: 15 } }));
    const [[west, south], [east, north]] = engine.getBounds();
    expect([west < -68.3634, east > -68.3634, south < 18.5674, north > 18.5674]).toEqual([true, true, true, true]);

    // MapLibre resized the map to its container: the caller hears it after the new size is in.
    state.resize(map, { width: 720 });
    expect(onResize).toHaveBeenCalledOnce();
    const [[narrowWest], [narrowEast]] = engine.getBounds();
    expect(narrowEast - narrowWest).toBeCloseTo((east - west) / 2, 9);

    const queries = [];
    const feature = { id: 1, layer: { id: 'occ-stand-points' }, properties: { code: 'B21' } };
    state.setRenderedFeatures(map, geometry => {
      queries.push(geometry);
      return [feature];
    });
    state.emit(map, 'mousemove', { point: { x: 11, y: 21 }, lngLat: { lng: -68.36, lat: 18.57 } });
    state.emit(map, 'mousemove', { point: { x: 12, y: 22 }, lngLat: { lng: -68.36, lat: 18.57 } });
    expect(onPointerMove).toHaveBeenCalledTimes(2);
    expect(queries).toEqual([]);
    const latest = onPointerMove.mock.calls.at(-1)[0];
    expect(latest).toMatchObject({ point: { x: 12, y: 22 }, lngLat: [-68.36, 18.57] });
    expect(latest.hit).toEqual({ kind: 'stand', id: 'B21', feature });
    expect(latest.hit).toBe(latest.hit);
    expect(queries).toEqual([[[8, 18], [16, 26]]]);

    // Without a handler the engine's only resize listener is its own size cache (PERF-FLUIDEZ); without a map there
    // are no bounds.
    expect(setup().map.listenerCount('resize')).toBe(1);
    engine.destroy();
    expect(engine.getBounds()).toBeNull();
    expect(onResize).toHaveBeenCalledOnce();
  });

  it('reads the canvas size once and again only after MapLibre resizes it (PERF-FLUIDEZ, 2026-11-29)', () => {
    const { engine, map, state } = ready(setup());
    state.setRenderedFeatures(map, () => []);
    const canvas = map.getCanvas();
    let reads = 0;
    const width = Object.getOwnPropertyDescriptor(canvas, 'clientWidth');
    Object.defineProperty(canvas, 'clientWidth', { configurable: true, get: () => { reads += 1; return width.get(); } });
    for (let index = 0; index < 5; index += 1) {
      engine.getVisibleBounds();
      engine.renderedFeatures(['occ-stand-points']);
    }
    expect(reads).toBe(1);
    // A resize is the only way MapLibre changes the canvas size: the next read takes the new one.
    state.resize(map, { width: 720 });
    const queries = [];
    state.setRenderedFeatures(map, geometry => {
      queries.push(geometry);
      return [];
    });
    engine.renderedFeatures(['occ-stand-points']);
    engine.renderedFeatures(['occ-stand-points']);
    expect(reads).toBe(2);
    expect(queries).toEqual([[[0, 0], [720, 900]], [[0, 0], [720, 900]]]);
  });

  it('does not keep the size of a map that has none yet', () => {
    const fake = createFakeMapLibre();
    fake.state.size.width = 0;
    const { engine, map, state } = ready(setup({ fake }));
    expect(engine.renderedFeatures(['occ-stand-points'])).toEqual([]);
    fake.state.size.width = 1440;
    const queries = [];
    state.setRenderedFeatures(map, geometry => {
      queries.push(geometry);
      return [];
    });
    engine.renderedFeatures(['occ-stand-points']);
    expect(queries).toEqual([[[0, 0], [1440, 900]]]);
  });

  it('renderedFeatures answers what is drawn of the given layers in the area the insets leave in sight', () => {
    const early = setup();
    expect(early.engine.renderedFeatures(['occ-stand-points'])).toEqual([]);
    expect(early.map.calls.some(call => call.method === 'queryRenderedFeatures')).toBe(false);

    const { engine, map, state } = ready(setup());
    const queries = [];
    const drawn = [{ id: 'A5', layer: { id: 'occ-stand-points' }, properties: { code: 'A5' } }];
    state.setRenderedFeatures(map, (geometry, options) => {
      queries.push({ geometry, options });
      return drawn;
    });
    // Without insets the whole 1440 × 900 map; with them the rectangle between the panels.
    expect(engine.renderedFeatures(['occ-stand-points', 'occ-stand-clusters'])).toBe(drawn);
    expect(queries).toEqual([{ geometry: [[0, 0], [1440, 900]], options: { layers: ['occ-stand-points', 'occ-stand-clusters'] } }]);
    engine.renderedFeatures(['occ-stand-points'], { top: 56, right: 320, bottom: 48, left: 0 });
    expect(queries.at(-1).geometry).toEqual([[0, 56], [1120, 852]]);
    // A layer the style lacks is not queried (MapLibre would answer nothing and fire an error).
    engine.renderedFeatures(['occ-stand-points', 'occ-missing']);
    expect(queries.at(-1).options.layers).toEqual(['occ-stand-points']);
    // No layer of the style, or insets that leave no room: nothing to ask.
    const asked = queries.length;
    expect(engine.renderedFeatures(['occ-missing'])).toEqual([]);
    expect(engine.renderedFeatures([])).toEqual([]);
    expect(engine.renderedFeatures(['occ-stand-points'], { left: 800, right: 700 })).toEqual([]);
    // Nothing while the WebGL context is lost, nor once the map is gone.
    state.loseContext(map);
    expect(engine.renderedFeatures(['occ-stand-points'])).toEqual([]);
    engine.destroy();
    expect(engine.renderedFeatures(['occ-stand-points'])).toEqual([]);
    expect(queries).toHaveLength(asked);
  });

  // QA-PANORAMA-3 (2026-11-29): the words under the tags and the route under the pointer ask only for the layers the
  // map shows; a hidden layer answers nothing, so it is never queried.
  it('featuresIn asks only for the layers the style has and shows, and layerShown tells which those are', () => {
    const early = setup();
    expect(early.engine.layerShown('occ-flights')).toBe(false);
    expect(early.engine.featuresIn([[0, 0], [10, 10]], ['occ-flights'])).toEqual([]);

    const { engine, map, state } = ready(setup());
    const queries = [];
    state.setRenderedFeatures(map, (geometry, options) => {
      queries.push({ geometry, options });
      return [];
    });
    expect(engine.layerShown('occ-flights')).toBe(true);
    expect(engine.layerShown('occ-missing')).toBe(false);
    engine.featuresIn([[0, 0], [10, 10]], ['occ-flights', 'occ-stand-points', 'occ-missing']);
    expect(queries.at(-1)).toEqual({ geometry: [[0, 0], [10, 10]], options: { layers: ['occ-flights', 'occ-stand-points'] } });
    engine.setGroupVisibility('stands', false);
    expect(engine.layerShown('occ-stand-points')).toBe(false);
    engine.featuresIn([[0, 0], [10, 10]], ['occ-flights', 'occ-stand-points']);
    expect(queries.at(-1).options.layers).toEqual(['occ-flights']);
    const asked = queries.length;
    expect(engine.featuresIn([[0, 0], [10, 10]], ['occ-stand-points', 'occ-missing'])).toEqual([]);
    expect(queries).toHaveLength(asked);
    engine.destroy();
    expect(engine.layerShown('occ-flights')).toBe(false);
  });

  it('reports every idle frame to onIdle, and listens to idle only with a handler', () => {
    const onIdle = vi.fn();
    const { engine, map, state } = ready(setup({ onIdle }));
    state.emit(map, 'idle');
    state.emit(map, 'idle');
    expect(onIdle).toHaveBeenCalledTimes(2);
    expect(onIdle.mock.calls[0]).toEqual([]);
    // A wait for an idle frame goes on working beside it, and destroy removes both.
    const idle = engine.whenIdle();
    state.emit(map, 'idle');
    expect(onIdle).toHaveBeenCalledTimes(3);
    engine.destroy();
    expect(map.listenerCount()).toBe(0);
    expect(setup().map.listenerCount('idle')).toBe(0);
    return expect(idle).resolves.toBe(true);
  });

  it('reports every frame MapLibre draws to onRender, and listens to render only with a handler (PR M2)', () => {
    const onRender = vi.fn();
    const { engine, map, state } = ready(setup({ onRender }));
    state.emit(map, 'render');
    state.emit(map, 'render');
    expect(onRender).toHaveBeenCalledTimes(2);
    expect(onRender.mock.calls[0]).toEqual([]);
    engine.destroy();
    expect(map.listenerCount()).toBe(0);
    expect(setup().map.listenerCount('render')).toBe(0);
  });

  it('rendererInfo reads the GPU from the WebGL context of the map, unmasked where it can (PR M2)', () => {
    const { engine, map } = ready(setup());
    expect(engine.rendererInfo()).toBeNull();
    const debug = { UNMASKED_RENDERER_WEBGL: 0x9246, UNMASKED_VENDOR_WEBGL: 0x9245 };
    const values = new Map([[0x9246, 'ANGLE (Intel, Intel(R) UHD Graphics Direct3D11)'], [0x9245, 'Google Inc. (Intel)'],
      [0x1f01, 'WebKit WebGL'], [0x1f00, 'WebKit']]);
    const gl = { RENDERER: 0x1f01, VENDOR: 0x1f00, getParameter: key => values.get(key), getExtension: () => debug };
    map.painter = { context: { gl } };
    expect(engine.rendererInfo()).toEqual({ renderer: 'ANGLE (Intel, Intel(R) UHD Graphics Direct3D11)',
      vendor: 'Google Inc. (Intel)' });
    // A browser without the extension answers the plain strings (another context: read again).
    map.painter = { context: { gl: { ...gl, getExtension: () => null } } };
    expect(engine.rendererInfo()).toEqual({ renderer: 'WebKit WebGL', vendor: 'WebKit' });
    engine.destroy();
    expect(engine.rendererInfo()).toBeNull();
  });

  it('renderStats counts the tiles of each source by zoom, the overscaled ones and the centre height (FOLLOW-ALTITUD)', () => {
    const { engine, map } = ready(setup());
    const tile = (z, overscaledZ = z) => ({ tileID: { canonical: { z }, overscaledZ } });
    // The base map split past its z14 (MapLibre's zoomLevelsToOverscale) and overscaled past that.
    const tiles = new Map([['a', tile(12)], ['b', tile(14)], ['c', tile(16)], ['d', tile(18)], ['e', tile(18)],
      ['f', tile(18, 20)]]);
    const style = {
      _layers: { land: { type: 'fill', source: 'openmaptiles', isHidden: () => false },
        traffic: { type: 'custom', source: 'traffic' } },
      tileManagers: { openmaptiles: { getRenderableIds: () => [...tiles.keys()], getTileByID: key => tiles.get(key) } },
    };
    // The fake's map.style is a getter of the tiles a test gives with setTileStates (#247), without the layers and the
    // renderable IDs renderStats reads: this map answers MapLibre's internals of its own.
    Object.defineProperty(map, 'style', { configurable: true, value: style });
    map.getCenterElevation = () => 10_349.4;
    expect(engine.renderStats()).toMatchObject({
      elevation: 10_349.4,
      layers: 1,
      sources: [{ id: 'openmaptiles', tiles: 6, byZoom: { 12: 1, 14: 1, 16: 1, 18: 3 }, overscaled: { 20: 1 } }],
    });
    // A source MapLibre holds no tiles of yet, and a map without a centre height.
    style.tileManagers = {};
    map.getCenterElevation = () => undefined;
    expect(engine.renderStats()).toMatchObject({ elevation: null,
      sources: [{ id: 'openmaptiles', tiles: null, byZoom: null, overscaled: null }] });
  });

  it('rendererInfo asks WebGL once per context, again after a context loss or restore (PERF-MONITOREO)', () => {
    const { engine, map, state } = ready(setup());
    const gl = { RENDERER: 0x1f01, VENDOR: 0x1f00, getParameter: vi.fn(key => (key === 0x1f01 ? 'GPU' : 'Vendor')),
      getExtension: vi.fn(() => null) };
    map.painter = { context: { gl } };
    for (let read = 0; read < 20; read += 1) expect(engine.rendererInfo()).toEqual({ renderer: 'GPU', vendor: 'Vendor' });
    expect(gl.getExtension).toHaveBeenCalledTimes(1);
    expect(gl.getParameter).toHaveBeenCalledTimes(2);
    // A caller that changes the answer does not change the cache.
    engine.rendererInfo().renderer = 'changed';
    expect(engine.rendererInfo().renderer).toBe('GPU');

    // The browser may hand back the same context object after a restore: it is read again all the same.
    state.emit(map, 'webglcontextlost');
    state.emit(map, 'webglcontextrestored');
    engine.rendererInfo();
    engine.rendererInfo();
    expect(gl.getExtension).toHaveBeenCalledTimes(2);
    expect(gl.getParameter).toHaveBeenCalledTimes(4);
    engine.destroy();
  });

  it('getVisibleBounds is the part of the map the insets leave in sight, never more than getBounds', () => {
    const { engine, fake, map, state } = ready(setup({ camera: { center: [-68.3634, 18.5674], zoom: 15 } }));
    const [[west, south], [east, north]] = engine.getBounds();
    const expectBox = (box, expected) => box.flat().forEach((value, index) => expect(value).toBeCloseTo(expected.flat()[index], 9));

    // No insets, or insets that are not lengths: the whole map.
    expectBox(engine.getVisibleBounds(), [[west, south], [east, north]]);
    expectBox(engine.getVisibleBounds({ top: -4, right: 'wide', bottom: null }), [[west, south], [east, north]]);

    // Panels on three sides of the 1440 × 900 map: the box of the rectangle between them.
    const insets = { top: 56, right: 320, bottom: 48, left: 0 };
    const visible = engine.getVisibleBounds(insets);
    expect(visible[0][0]).toBeCloseTo(west, 9);
    expect(map.project([visible[1][0], 18.5674]).x).toBeCloseTo(1440 - 320, 6);
    expect(map.project([-68.3634, visible[1][1]]).y).toBeCloseTo(56, 6);
    expect(map.project([-68.3634, visible[0][1]]).y).toBeCloseTo(900 - 48, 6);
    // What lies under the right panel is not in sight; what is next to it is.
    const underPanel = map.unproject([1300, 450]);
    const beside = map.unproject([1100, 450]);
    expect(underPanel.lng > visible[1][0] && underPanel.lng < east).toBe(true);
    expect(beside.lng < visible[1][0]).toBe(true);
    // The insets are read as setInsets reads them and do not move the camera.
    expect(map.cameraCalls).toEqual([]);

    // Insets that cover the map, or a map without a size, leave nothing in sight.
    expect(engine.getVisibleBounds({ left: 800, right: 700 })).toBeNull();
    expect(engine.getVisibleBounds({ top: 450, bottom: 450 })).toBeNull();
    state.resize(map, { width: 0 });
    expect(engine.getVisibleBounds()).toBeNull();
    state.resize(map, { width: 1440 });

    // Tilted, a corner above the horizon has no ground: unproject answers a point far away, and the box stops at
    // getBounds, which MapLibre cuts at the horizon.
    const ground = map.unproject.bind(map);
    vi.spyOn(map, 'unproject').mockImplementation(point => (point[1] < 100 ? new fake.module.LngLat(-60, 40) : ground(point)));
    const tilted = engine.getVisibleBounds({ top: 10 });
    expect(tilted[1][0]).toBeCloseTo(east, 9);
    expect(tilted[1][1]).toBeCloseTo(north, 9);
    expect(tilted[0][0]).toBeCloseTo(west, 9);

    engine.destroy();
    expect(engine.getVisibleBounds(insets)).toBeNull();
  });

  it('writes the scale in metres below 0.1 NM and in nautical miles above, setting the unit only when it changes (SEG-10)', () => {
    const { engine, fake, map } = setup({ camera: { center: [-68.3634, 18.5674], zoom: 14, pitch: 0 } });
    const scaleOf = () => map.controls.find(entry => entry.control instanceof fake.module.ScaleControl).control;
    const first = scaleOf();
    expect(first.options.unit).toBe('nautical');
    expect(first.unitCalls).toEqual([]);
    map.jumpTo({ zoom: 19 });
    expect(first.options.unit).toBe('metric');
    // Moves that cross nothing ask nothing of the control.
    map.jumpTo({ zoom: 18 });
    map.jumpTo({ center: [-68.36, 18.57] });
    expect(first.unitCalls).toEqual(['metric']);
    map.jumpTo({ zoom: 14 });
    expect(first.unitCalls).toEqual(['metric', 'nautical']);

    // A new attribution brings a new scale control, which starts nautical and follows the same rule at once.
    map.jumpTo({ zoom: 19 });
    engine.setAttribution('OCC · Datos de aeronaves: adsb.fi');
    const renewed = scaleOf();
    expect(renewed).not.toBe(first);
    expect(renewed.unitCalls).toEqual(['metric']);
    map.jumpTo({ zoom: 14 });
    expect(renewed.unitCalls).toEqual(['metric', 'nautical']);
    expect(first.unitCalls).toEqual(['metric', 'nautical', 'metric']);
    // One listener of the engine for every control it makes.
    expect(map.listenerCount('move')).toBe(1);
  });

  it('setAttribution replaces the attribution and keeps it in the corner, closed', () => {
    const { engine, map } = setup({ attribution: 'OCC' });
    engine.setAttribution('OCC · Datos de aeronaves: adsb.fi');
    expect(map.controls).toHaveLength(3);
    const corner = map.controlPositions['bottom-right'];
    expect(corner.children).toHaveLength(2);
    expect(corner.firstElementChild.className).toContain('maplibregl-ctrl-scale');
    expect(corner.lastElementChild.textContent).toBe('OCC · Datos de aeronaves: adsb.fi');
    expect(corner.lastElementChild.hasAttribute('open')).toBe(false);
  });

  it('setLocale words the canvas and the controls in the new language in place, keeping every control (TRA-09)', () => {
    const { engine, map } = setup({ attribution: 'OCC', mapOptions: { locale: { 'Map.Title': 'Mapa del OCC' } } });
    expect(map.getCanvas()).toHaveAttribute('aria-label', 'Mapa del OCC');
    const controls = [...map.controls];
    const removals = map.calls.filter(call => call.method === 'removeControl').length;
    engine.setLocale({
      'Map.Title': 'OCC map', 'NavigationControl.ZoomIn': 'Zoom in', 'NavigationControl.ZoomOut': 'Zoom out',
      'NavigationControl.ResetBearing': 'Reset north', 'AttributionControl.ToggleAttribution': 'Show or hide the map credits',
    });
    expect(map.controls).toEqual(controls);
    expect(map.calls.filter(call => call.method === 'removeControl')).toHaveLength(removals);
    expect(map._locale['Map.Title']).toBe('OCC map');
    // MapLibre's other words stay: the new ones are merged over them.
    expect(map._locale['ScaleControl.NauticalMiles']).toBeTruthy();
    expect(map.getCanvas()).toHaveAttribute('aria-label', 'OCC map');
    const host = map.getContainer();
    for (const [selector, words] of [['.maplibregl-ctrl-zoom-in', 'Zoom in'], ['.maplibregl-ctrl-zoom-out', 'Zoom out'],
      ['.maplibregl-ctrl-compass', 'Reset north'], ['.maplibregl-ctrl-attrib-button', 'Show or hide the map credits']]) {
      expect(host.querySelector(selector)).toHaveAttribute('title', words);
      expect(host.querySelector(selector)).toHaveAttribute('aria-label', words);
    }
    // Nothing to word without a map, or without words.
    expect(() => engine.setLocale(null)).not.toThrow();
    engine.destroy();
    expect(() => engine.setLocale({ 'Map.Title': 'x' })).not.toThrow();
  });

  describe('SEG-05: the warm-up of MapLibre’s programs', () => {
    const warmCalls = (map, method) => map.calls.filter(call => call.method === method
      && String(call.args[0]).startsWith('occ-program-warmup'));

    it('adds nothing on a map that cannot say when a source has loaded (the fake)', () => {
      vi.useFakeTimers();
      const context = ready(setup());
      context.state.emit(context.map, 'idle');
      vi.advanceTimersByTime(5_000);
      expect(warmCalls(context.map, 'addLayer')).toEqual([]);
      expect(warmCalls(context.map, 'addSource')).toEqual([]);
    });

    it('starts at the first idle after the style, under the first layer over the background, and stops on a loss', () => {
      vi.useFakeTimers();
      const context = ready(setup());
      context.map.isSourceLoaded = () => true;
      // Not before the map rests.
      vi.advanceTimersByTime(5_000);
      expect(warmCalls(context.map, 'addLayer')).toEqual([]);
      context.state.emit(context.map, 'idle');
      vi.advanceTimersByTime(100);
      const added = warmCalls(context.map, 'addLayer');
      expect(added).toHaveLength(1);
      const firstOver = STYLE.layers.find(layer => layer.type !== 'background').id;
      expect(added[0].args[1]).toBe(firstOver);
      expect(context.map.getSource('occ-program-warmup')).toBeDefined();
      // Two frames later the layer goes and the next one comes at the next idle step.
      context.state.emit(context.map, 'render');
      context.state.emit(context.map, 'render');
      expect(warmCalls(context.map, 'removeLayer')).toHaveLength(1);
      vi.advanceTimersByTime(100);
      expect(warmCalls(context.map, 'addLayer')).toHaveLength(2);
      // A lost context takes the programs: the warm-up stops and adds nothing more.
      context.state.loseContext(context.map);
      vi.advanceTimersByTime(5_000);
      context.state.emit(context.map, 'render');
      context.state.emit(context.map, 'render');
      vi.advanceTimersByTime(5_000);
      expect(warmCalls(context.map, 'addLayer')).toHaveLength(2);
    });

    it('can be turned off, and goes with the engine', () => {
      vi.useFakeTimers();
      const off = ready(setup({ warmPrograms: false }));
      off.map.isSourceLoaded = () => true;
      off.state.emit(off.map, 'idle');
      vi.advanceTimersByTime(1_000);
      expect(warmCalls(off.map, 'addLayer')).toEqual([]);

      const on = ready(setup());
      on.map.isSourceLoaded = () => true;
      on.state.emit(on.map, 'idle');
      vi.advanceTimersByTime(100);
      expect(warmCalls(on.map, 'addLayer')).toHaveLength(1);
      on.engine.destroy();
      vi.advanceTimersByTime(5_000);
      expect(warmCalls(on.map, 'addLayer')).toHaveLength(1);
    });
  });
});
