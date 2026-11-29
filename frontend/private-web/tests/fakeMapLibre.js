// A recording stand-in for the `maplibre-gl` module, shared by the map tests (design I2 of the OCC maps).
//
// It reproduces what the OCC map code relies on in MapLibre 6.16, and it is stricter than MapLibre wherever a mistake
// would otherwise pass unnoticed:
// - `new Map()` throws until the served worker URL is set, and throws `constructorError` when one is given;
// - style calls throw before `style.load` ("Style is not done loading.", as MapLibre does) and while the WebGL context
//   is lost (MapLibre then has no style at all);
// - a layer-scoped listener (`map.on(type, layerId, fn)`) throws: MapLibre 6.16 does not restore those after a context
//   loss or a worker restart, so the OCC maps listen on the map and read features with queryRenderedFeatures;
// - adding a layer twice or before a missing layer, querying a missing layer, and passing the query point as a plain
//   object (MapLibre would read it as the options) throw;
// - `updateData` applies its diff to the source's `data` as MapLibre 6.16 does, `removeAllProperties` dropping the
//   properties that come with it;
// - a raster source has `setTiles` (a list of URL templates, anything else throws) and `serialize`, and a context loss
//   rebuilds it with the tiles it was last given, as MapLibre 6.16 does;
// - a vector source has `setUrl` (a string, anything else throws), `setTiles` and `serialize`, as MapLibre 6.16's
//   VectorTileSource: each call is recorded and kept in the options it serializes;
// - `refreshTiles(sourceId, tileIds)` asks again for the given tiles of a source, as MapLibre 6.16's map.refreshTiles:
//   it throws for a missing source and, stricter than MapLibre, for an ID that is not `{ x, y, z }` integers; each call
//   is recorded;
// - `setFilter` replaces a layer's filter (a missing layer throws), and a context loss keeps it, as MapLibre 6.16 does.
// - `map.style.tileManagers[sourceId]` answers `getIds()` and `getTileByID(id)` of the tiles a test gave the source with
//   `setTileStates(map, sourceId, states)` (hotfix of 2026-11-28: a 404 tile is `errored`, MapLibre 6.16 fires no
//   `error` for it); there is no style while the context is lost or before `style.load`, and `setTiles` of a raster
//   source drops its tiles, as MapLibre reloads them.
// Camera moves are applied at once and fire their events synchronously: movestart, zoomstart, rotatestart and
// pitchstart for what changes, move, moveend. A person's gesture is `emit(map, 'dragstart', { originalEvent })` and the like,
// ended with `emit(map, 'moveend', { originalEvent })`. A double click is `doubleClick(map, { point, lngLat })`: the
// `dblclick` listeners first, then MapLibre's double-click zoom unless one of them prevented it.
//
// Engine tests create one fake per test and inject `module`. Component tests share one fake through vi.mock:
//   vi.mock('maplibre-gl', async () => (await import('<path>/tests/fakeMapLibre.js')).sharedFakeMapLibre().module);

// The path the worker is served from (scripts/copy-maplibre-worker.mjs).
export const SERVED_WORKER_URL = '/assets/maplibre/maplibre-gl-worker.mjs';

const TILE_SIZE = 512;
const POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

/** What the MapLibre constructor throws when the browser cannot create a WebGL2 context. */
export class GPUInitializationError extends Error {
  constructor(message = 'Failed to initialize WebGL2') {
    super(message);
    this.name = 'GPUInitializationError';
  }
}

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

class FakeLngLat {
  constructor(lng, lat) {
    this.lng = lng;
    this.lat = lat;
  }

  toArray() {
    return [this.lng, this.lat];
  }

  static convert(input) {
    if (input instanceof FakeLngLat) return input;
    if (Array.isArray(input)) return new FakeLngLat(input[0], input[1]);
    if (input && typeof input === 'object' && 'lng' in input) return new FakeLngLat(input.lng, input.lat);
    if (input && typeof input === 'object' && 'lon' in input) return new FakeLngLat(input.lon, input.lat);
    throw new TypeError(`Not a LngLatLike: ${JSON.stringify(input)}`);
  }
}

class FakeLngLatBounds {
  constructor(sw, ne) {
    this._sw = sw === undefined ? null : FakeLngLat.convert(sw);
    this._ne = ne === undefined ? null : FakeLngLat.convert(ne);
  }

  extend(input) {
    const points = input instanceof FakeLngLatBounds ? [input._sw, input._ne] : [FakeLngLat.convert(input)];
    for (const point of points) {
      if (this._sw === null) {
        this._sw = new FakeLngLat(point.lng, point.lat);
        this._ne = new FakeLngLat(point.lng, point.lat);
      } else {
        this._sw = new FakeLngLat(Math.min(this._sw.lng, point.lng), Math.min(this._sw.lat, point.lat));
        this._ne = new FakeLngLat(Math.max(this._ne.lng, point.lng), Math.max(this._ne.lat, point.lat));
      }
    }
    return this;
  }

  getWest() { return this._sw.lng; }

  getSouth() { return this._sw.lat; }

  getEast() { return this._ne.lng; }

  getNorth() { return this._ne.lat; }

  toArray() {
    return [this._sw.toArray(), this._ne.toArray()];
  }
}

// [[west, south], [east, north]] from a LngLatBounds, a pair of corners or [west, south, east, north].
function boundsCorners(bounds) {
  if (typeof bounds?.toArray === 'function') return bounds.toArray();
  if (Array.isArray(bounds) && bounds.length === 4 && bounds.every(Number.isFinite)) {
    return [[bounds[0], bounds[1]], [bounds[2], bounds[3]]];
  }
  if (Array.isArray(bounds) && bounds.length === 2) return bounds.map(corner => FakeLngLat.convert(corner).toArray());
  throw new TypeError(`Not a LngLatBoundsLike: ${JSON.stringify(bounds)}`);
}

function paddingOf(padding) {
  if (typeof padding === 'number') return { top: padding, right: padding, bottom: padding, left: padding };
  return { top: 0, right: 0, bottom: 0, left: 0, ...padding };
}

function featureKey({ source, sourceLayer, id }) {
  return `${source}\u0000${sourceLayer ?? ''}\u0000${typeof id}:${id}`;
}

// Web Mercator in world pixels at `scale` (TILE_SIZE × 2^zoom), and back.
function worldPixels({ lng, lat }, scale) {
  const sin = Math.sin((lat * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * scale, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale };
}

function lngLatAt(x, y, scale) {
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / scale))) * 180) / Math.PI;
  return [(x / scale) * 360 - 180, lat];
}

class FakeControl {
  constructor(options = {}) {
    this.options = options;
    this.map = null;
    this.element = null;
  }

  onAdd(map) {
    this.map = map;
    this.element = document.createElement('div');
    this.element.className = `maplibregl-ctrl ${this.constructor.controlClass}`;
    return this.element;
  }

  onRemove() {
    this.element?.remove();
    this.map = null;
  }
}

// The UI strings of MapLibre 6.16 (default_locale.ts) the OCC maps word, so a fake map without a locale has them too.
const DEFAULT_LOCALE = Object.freeze({
  'Map.Title': 'Map',
  'NavigationControl.ZoomIn': 'Zoom in',
  'NavigationControl.ZoomOut': 'Zoom out',
  'NavigationControl.ResetBearing': 'Drag to rotate map, click to reset north',
  'AttributionControl.ToggleAttribution': 'Toggle attribution',
  'ScaleControl.NauticalMiles': 'nm',
});

// A control's title and aria-label from the map's UI strings, as MapLibre's _setButtonTitle and _setElementTitle.
function titled(element, map, key) {
  const text = map?._locale?.[key] ?? DEFAULT_LOCALE[key];
  element.title = text;
  element.setAttribute('aria-label', text);
  return element;
}

class FakeNavigationControl extends FakeControl {
  static controlClass = 'maplibregl-ctrl-group';

  // The zoom and compass buttons of MapLibre 6.16, titled from the map's locale when they are added.
  onAdd(map) {
    const element = super.onAdd(map);
    for (const [name, key] of [['zoom-in', 'ZoomIn'], ['zoom-out', 'ZoomOut'], ['compass', 'ResetBearing']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `maplibregl-ctrl-${name}`;
      element.append(titled(button, map, `NavigationControl.${key}`));
    }
    return element;
  }
}

class FakeScaleControl extends FakeControl {
  static controlClass = 'maplibregl-ctrl-scale';

  constructor(options = {}) {
    super(options);
    this.unitCalls = [];
  }

  // As MapLibre 6.16's setUnit: the unit changes and the scale is drawn again.
  setUnit(unit) {
    this.options.unit = unit;
    this.unitCalls.push(unit);
  }
}

class FakeAttributionControl extends FakeControl {
  static controlClass = 'maplibregl-ctrl-attrib';

  getDefaultPosition() {
    return 'bottom-right';
  }

  // The <details> of MapLibre 6.16: a compact attribution with content is added open and «shown»; an attribution
  // without content is marked empty.
  onAdd(map) {
    this.map = map;
    const details = document.createElement('details');
    details.className = 'maplibregl-ctrl maplibregl-ctrl-attrib';
    const summary = document.createElement('summary');
    summary.className = 'maplibregl-ctrl-attrib-button';
    titled(summary, map, 'AttributionControl.ToggleAttribution');
    const inner = document.createElement('div');
    inner.className = 'maplibregl-ctrl-attrib-inner';
    const texts = [this.options.customAttribution].flat().filter(text => typeof text === 'string' && text.trim() !== '');
    this.attribution = texts.join(' | ');
    inner.textContent = this.attribution;
    details.append(summary, inner);
    if (texts.length === 0) details.classList.add('maplibregl-attrib-empty');
    else if (this.options.compact !== false) {
      details.setAttribute('open', '');
      details.classList.add('maplibregl-compact', 'maplibregl-compact-show');
    } else details.setAttribute('open', '');
    this.element = details;
    return details;
  }
}

function createState({ constructorError = null, width = 1440, height = 900, expansionZoom = 16 } = {}) {
  return {
    workerUrl: null,
    prewarmCount: 0,
    now: null,
    protocols: new Map(),
    calls: [],
    maps: [],
    constructorError,
    size: { width, height },
    initialSize: Object.freeze({ width, height }),
    expansionZoom,
  };
}

// As MapLibre 6.16 (applyPropertyUpdates of its geojson-vt): `removeAllProperties` empties the properties and the
// `removeProperties` and `addOrUpdateProperties` that come with it are dropped.
function updatedProperties(properties, update) {
  if (update.removeAllProperties) return {};
  const next = { ...properties };
  for (const key of update.removeProperties ?? []) delete next[key];
  for (const { key, value } of update.addOrUpdateProperties ?? []) next[key] = value;
  return next;
}

// A GeoJSONSourceDiff applied to a FeatureCollection as MapLibre 6.16 does: everything goes with `removeAll`; a feature
// in `remove` or `add` goes, then those of `add` join; an update replaces the geometry and changes the properties of
// the feature with its id (the `promoteId` property when the source has one). Anything else is left as it is.
function applySourceDiff(data, diff, promoteId) {
  if (data?.type !== 'FeatureCollection' || !diff) return data;
  const idOf = feature => (promoteId ? feature?.properties?.[promoteId] : feature?.id);
  let features = diff.removeAll ? [] : [...data.features];
  const leaving = new Set([...(diff.remove ?? []), ...(diff.add ?? []).map(idOf)]);
  features = features.filter(feature => !leaving.has(idOf(feature))).concat(diff.add ?? []);
  const updates = new Map((diff.update ?? []).map(update => [update.id, update]));
  features = features.map(feature => {
    const update = updates.get(idOf(feature));
    if (!update) return feature;
    const changesProperties = Boolean(update.removeAllProperties || update.removeProperties?.length
      || update.addOrUpdateProperties?.length);
    return {
      ...feature,
      geometry: update.newGeometry ?? feature.geometry,
      properties: changesProperties ? updatedProperties(feature.properties ?? {}, update) : feature.properties,
    };
  });
  return { ...data, features };
}

// What a raster source adds, as MapLibre 6.16's RasterTileSource: setTiles takes a list of URL templates and keeps it
// in the options it serializes, so a context loss rebuilds the source with them; serialize answers those options.
function rasterMethods(map, id, spec) {
  return {
    tiles: Array.isArray(spec.tiles) ? [...spec.tiles] : null,
    setTilesCalls: [],
    setTiles(tiles) {
      if (!Array.isArray(tiles)) throw new TypeError(`setTiles of ${id} takes a list of tile URLs, not ${JSON.stringify(tiles)}`);
      map._record('setTiles', [id, tiles]);
      this.setTilesCalls.push(tiles);
      this.tiles = [...tiles];
      this.spec = { ...this.spec, tiles: [...tiles] };
      map.tileStates.delete(id);
      return this;
    },
    serialize() {
      return clone(this.spec);
    },
  };
}

// What a vector source adds, as MapLibre 6.16's VectorTileSource: setUrl asks for the TileJSON again and setTiles takes
// a list of URL templates; both reload the source and are kept in the options it serializes.
function vectorMethods(map, id, spec) {
  return {
    setUrlCalls: [],
    setTilesCalls: [],
    setUrl(url) {
      if (typeof url !== 'string') throw new TypeError(`setUrl of ${id} takes a TileJSON URL, not ${JSON.stringify(url)}`);
      map._record('setUrl', [id, url]);
      this.setUrlCalls.push(url);
      this.spec = { ...this.spec, url };
      return this;
    },
    setTiles(tiles) {
      if (!Array.isArray(tiles)) throw new TypeError(`setTiles of ${id} takes a list of tile URLs, not ${JSON.stringify(tiles)}`);
      map._record('setTiles', [id, tiles]);
      this.setTilesCalls.push(tiles);
      this.spec = { ...this.spec, tiles: [...tiles] };
      return this;
    },
    serialize() {
      return clone(this.spec);
    },
  };
}

// What a source keeps of itself in a snapshot of the style: its options, and its data when it is GeoJSON.
const sourceSnapshot = source => (source.type === 'geojson' ? { ...source.spec, data: source.data } : { ...source.spec });

function createModule(state) {
  function createSource(map, id, spec) {
    const source = {
      id,
      type: spec.type,
      spec,
      // As MapLibre 6.16 once a vector source's TileJSON loaded: its maxzoom (the OCC base map's is 14), and no zoom
      // function of its own until setSourceTileLodParams gives it one (calculateTileZoom).
      maxzoom: Number.isFinite(spec.maxzoom) ? spec.maxzoom : (spec.type === 'vector' ? 14 : undefined),
      calculateTileZoom: undefined,
      data: spec.data ?? null,
      setDataCalls: [],
      updateDataCalls: [],
      clusterOptions: spec.type === 'geojson'
        ? { cluster: spec.cluster === true, clusterMaxZoom: spec.clusterMaxZoom, clusterRadius: spec.clusterRadius }
        : null,
      clusterOptionCalls: [],
      expansionZoom: state.expansionZoom,
      expansionZoomCalls: [],
      setData(data) {
        map._record('setData', [id, data]);
        this.data = data;
        this.setDataCalls.push(data);
        return Promise.resolve();
      },
      // The diff is applied to `data` as MapLibre 6.16 applies it in its worker (applySourceDiff of its geojson-vt), so a
      // test reads what the map would draw after it.
      updateData(diff) {
        map._record('updateData', [id, diff]);
        this.updateDataCalls.push(diff);
        this.data = applySourceDiff(this.data, diff, spec.promoteId);
        return Promise.resolve();
      },
      // As MapLibre 6.16: `cluster` is taken from every call (leaving it out turns clustering off), the radius and the
      // maximum zoom only when given, and a maximum zoom that is not an integer is rounded.
      setClusterOptions(options) {
        map._record('setClusterOptions', [id, options]);
        this.clusterOptions = {
          ...this.clusterOptions,
          cluster: options.cluster,
          ...(options.clusterRadius === undefined ? {} : { clusterRadius: options.clusterRadius }),
          ...(options.clusterMaxZoom === undefined ? {} : { clusterMaxZoom: Math.round(options.clusterMaxZoom) }),
        };
        this.clusterOptionCalls.push(options);
        return Promise.resolve();
      },
      getClusterOptions() {
        return { ...this.clusterOptions };
      },
      // MapLibre 6 answers with a promise; the callback form of earlier versions is gone.
      getClusterExpansionZoom(clusterId) {
        this.expansionZoomCalls.push(clusterId);
        return Promise.resolve(this.expansionZoom);
      },
    };
    if (spec.type === 'raster') return Object.assign(source, rasterMethods(map, id, spec));
    return spec.type === 'vector' ? Object.assign(source, vectorMethods(map, id, spec)) : source;
  }

  const normalizeLayer = layer => ({ ...layer, layout: { ...layer.layout }, paint: { ...layer.paint } });

  class FakeMap {
    constructor(options = {}) {
      state.calls.push({ fn: 'Map', args: [options] });
      if (state.workerUrl !== SERVED_WORKER_URL) {
        throw new Error(`MapLibre worker URL must be configured before creating a map (it is ${state.workerUrl})`);
      }
      if (state.constructorError) throw state.constructorError;
      const { container } = options;
      if (!(container instanceof HTMLElement)) throw new TypeError("Invalid type: 'container' must be an HTMLElement.");

      this.options = options;
      this.container = container;
      this.removed = false;
      this.styleLoaded = false;
      this.contextLost = false;
      this.pixelRatio = options.pixelRatio ?? 1;
      this.pendingStyle = options.style ?? null;
      this.snapshot = null;
      this.calls = [];
      this.sources = new Map();
      this.tileStates = new Map();
      this.layers = [];
      this.paintCalls = [];
      this.layoutCalls = [];
      this.zoomRangeCalls = [];
      this.filterCalls = [];
      this.featureStates = new Map();
      this.cameraCalls = [];
      this.controls = [];
      this.padding = { top: 0, right: 0, bottom: 0, left: 0 };
      this.styleCalls = [];
      this.images = new Map();
      this.missingImageResolver = null;
      this.listeners = new Map();
      this.renderedFeatures = () => [];
      // The gesture handlers MapLibre 6.16 exposes (CN-30: «Seguir en 3D» disables them and gives them back), the
      // centre's elevation and whether it is clamped to the ground.
      const handler = () => {
        let enabled = options.interactive !== false;
        return { enable() { enabled = true; }, disable() { enabled = false; }, isEnabled: () => enabled };
      };
      for (const name of ['dragPan', 'dragRotate', 'scrollZoom', 'touchZoomRotate', 'doubleClickZoom', 'keyboard',
        'boxZoom', 'touchPitch']) this[name] = handler();
      this.centerElevation = 0;
      this.centerClampedToGround = true;

      // The DOM of MapLibre's _setupContainer: a canvas and the four control corners inside the container.
      container.classList.add('maplibregl-map');
      this.canvasContainer = document.createElement('div');
      this.canvasContainer.className = 'maplibregl-canvas-container';
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'maplibregl-canvas';
      // MapLibre gives its canvas the CSS size of the viewport: the fake's canvas reports the fake viewport, as a laid
      // out canvas does (jsdom lays nothing out).
      Object.defineProperties(this.canvas, {
        clientWidth: { configurable: true, get: () => state.size.width },
        clientHeight: { configurable: true, get: () => state.size.height },
      });
      this.canvasContainer.append(this.canvas);
      // MapLibre's UI strings: its defaults with the map's `locale` over them, and the canvas labelled with its title.
      this._locale = { ...DEFAULT_LOCALE, ...options.locale };
      this.canvas.setAttribute('aria-label', this._locale['Map.Title']);
      this.controlContainer = document.createElement('div');
      this.controlContainer.className = 'maplibregl-control-container';
      this.controlPositions = Object.fromEntries(POSITIONS.map(position => {
        const corner = document.createElement('div');
        corner.className = `maplibregl-ctrl-${position}`;
        this.controlContainer.append(corner);
        return [position, corner];
      }));
      container.append(this.canvasContainer, this.controlContainer);

      this.camera = { center: new FakeLngLat(0, 0), zoom: 0, bearing: 0, pitch: 0 };
      this._setCamera(options);
      if (options.bounds) this._setCamera(this.cameraForBounds(options.bounds, options.fitBoundsOptions) ?? {});
      state.maps.push(this);
    }

    _record(method, args) {
      this.calls.push({ method, args });
    }

    _fire(type, payload = {}) {
      const event = { type, target: this, ...payload };
      for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
    }

    // Style calls need a loaded style, as in MapLibre; after a context loss MapLibre has no style object at all.
    _requireStyle() {
      if (this.removed) throw new Error('The map was removed.');
      if (this.contextLost) throw new TypeError("Cannot read properties of null (reading 'style')");
      if (!this.styleLoaded) throw new Error('Style is not done loading.');
    }

    _readStyle() {
      if (this.contextLost) throw new TypeError("Cannot read properties of null (reading 'style')");
      return this.styleLoaded;
    }

    _installStyle(style) {
      this.sources = new Map(Object.entries(style?.sources ?? {})
        .map(([id, spec]) => [id, createSource(this, id, clone(spec))]));
      this.layers = clone(style?.layers ?? []).map(normalizeLayer);
      // M4: the sky of the style; the snapshot of a context loss keeps none, so the engine puts it back.
      this.sky = style?.sky === undefined ? undefined : clone(style.sky);
      // The projection of the style (M8 and the perf lane of 2026-11-28); the snapshot of a context loss keeps none.
      this.projection = style?.projection === undefined ? undefined : clone(style.projection);
      this.styleLoaded = true;
    }

    // M4: as MapLibre 6.16, a property of the style (no setStyle); undefined takes it away.
    setSky(sky) {
      this._requireStyle();
      this._record('setSky', [sky === undefined ? undefined : clone(sky)]);
      this.sky = sky === undefined ? undefined : clone(sky);
    }

    getSky() {
      return this.sky === undefined ? undefined : clone(this.sky);
    }

    // ANTICONGELAMIENTO-3D: as MapLibre 6.16, the tile level of detail of every source (or of one); recorded only.
    setSourceTileLodParams(maxZoomLevelsOnScreen, tileCountMaxMinRatio, sourceId) {
      this._requireStyle();
      this._record('setSourceTileLodParams', [maxZoomLevelsOnScreen, tileCountMaxMinRatio, sourceId]);
      if (sourceId !== undefined && !this.sources.has(sourceId)) {
        throw new Error(`There is no source with ID "${sourceId}", cannot set LOD parameters`);
      }
      // Each source (or the one named) gets a zoom function of its own; this one gives back the zoom asked for, tagged
      // with the parameters it was made with.
      for (const [id, source] of this.sources) {
        if (sourceId !== undefined && id !== sourceId) continue;
        const zoomOf = requestedCenterZoom => requestedCenterZoom;
        zoomOf.lod = [maxZoomLevelsOnScreen, tileCountMaxMinRatio];
        source.calculateTileZoom = zoomOf;
      }
      if (sourceId === undefined) this.tileLod = [maxZoomLevelsOnScreen, tileCountMaxMinRatio];
      return this;
    }

    // As MapLibre 6.16 (style.ts: setProjection): no setStyle, but an expression projection never matches the name of
    // the projection in place, so every call rebuilds it and reloads every source; the fake records that reload
    // ('reloadSources') and counts it (projectionReloads), so tests can pin how often it happens.
    setProjection(projection) {
      this._requireStyle();
      this._record('setProjection', [clone(projection)]);
      this.projection = clone(projection);
      this.projectionReloads = (this.projectionReloads ?? 0) + 1;
      this._record('reloadSources', []);
    }

    getProjection() {
      return this.projection === undefined ? undefined : clone(this.projection);
    }

    _layer(id) {
      const layer = this.layers.find(item => item.id === id);
      if (!layer) throw new Error(`The layer '${id}' does not exist in the map's style.`);
      return layer;
    }

    getMaxPitch() {
      return this.options.maxPitch ?? 60;
    }

    setMaxPitch(maxPitch) {
      this.options = { ...this.options, maxPitch };
      return this;
    }

    // The camera limits (M9): kept in `options`, as the constructor's; a minimum zoom above the camera's zooms it in, as
    // MapLibre does. The bounds are not enforced. `isMoving()` answers `moving`, which a test sets to stand in for a move
    // on its way (the fake's own moves end at once).
    getMaxBounds() {
      return this.options.maxBounds ?? null;
    }

    setMaxBounds(maxBounds) {
      this._record('setMaxBounds', [maxBounds]);
      this.options = { ...this.options, maxBounds: maxBounds ?? null };
      return this;
    }

    getMinZoom() {
      return this.options.minZoom ?? 0;
    }

    setMinZoom(minZoom) {
      this._record('setMinZoom', [minZoom]);
      this.options = { ...this.options, minZoom };
      if (this.camera.zoom < minZoom) this.camera.zoom = minZoom;
      return this;
    }

    // M4: «Seguir en 3D» lifts the zoom limit to 22; as in MapLibre 6.16 a camera beyond a lowered limit comes back
    // within it.
    getMaxZoom() {
      return this.options.maxZoom ?? 22;
    }

    setMaxZoom(maxZoom) {
      this._record('setMaxZoom', [maxZoom]);
      this.options = { ...this.options, maxZoom: maxZoom ?? 22 };
      if (this.transformConstrain) return this;
      if (this.camera.zoom > this.options.maxZoom) this.jumpTo({ zoom: this.options.maxZoom });
      return this;
    }

    // FOLLOW-ALTITUD: as MapLibre 6.16's setTransformConstrain, a function `(lngLat, zoom) => { center, zoom }` that
    // replaces the map's own clamp of the zoom to its range (and of the centre to the world); `null` gives it back,
    // clamping the camera at once without a move.
    setTransformConstrain(constrain) {
      this._record('setTransformConstrain', [constrain ? 'function' : null]);
      this.transformConstrain = typeof constrain === 'function' ? constrain : null;
      if (this.transformConstrain === null) this.camera.zoom = this._clampZoom(this.camera.zoom);
      return this;
    }

    _clampZoom(zoom) {
      if (this.transformConstrain) return this.transformConstrain(this.camera.center, zoom).zoom;
      return Math.min(Math.max(zoom, this.options.minZoom ?? 0), this.options.maxZoom ?? 22);
    }

    isMoving() {
      return this.moving === true;
    }

    getCenterClampedToGround() {
      return this.centerClampedToGround;
    }

    setCenterClampedToGround(clamped) {
      this.centerClampedToGround = clamped !== false;
    }

    getCenterElevation() {
      return this.centerElevation;
    }

    _setCamera({ center, zoom, bearing, pitch, elevation }) {
      if (elevation !== undefined) this.centerElevation = elevation;
      if (center !== undefined) this.camera.center = FakeLngLat.convert(center);
      if (zoom !== undefined) this.camera.zoom = this._clampZoom(zoom);
      if (bearing !== undefined) this.camera.bearing = bearing;
      if (pitch !== undefined) this.camera.pitch = Math.min(Math.max(pitch, 0), this.options.maxPitch ?? 60);
    }

    // As MapLibre 6.16's jumpTo and easeTo: movestart, then zoomstart/rotatestart/pitchstart (each with its end) for what
    // changes, then move and moveend. Every event carries `originalEvent` only when the move does (a test standing in for a
    // person's gesture passes one in the options); the moves code makes carry none.
    _move(method, options, camera = options) {
      this._record(method, [options]);
      this.cameraCalls.push({ method, options });
      if (camera.padding !== undefined) this.padding = paddingOf(camera.padding);
      const before = { zoom: this.camera.zoom, bearing: this.camera.bearing, pitch: this.camera.pitch };
      this._setCamera(camera);
      const originalEvent = options?.originalEvent;
      this._fire('movestart', { originalEvent });
      for (const [key, type] of [['zoom', 'zoom'], ['bearing', 'rotate'], ['pitch', 'pitch']]) {
        if (this.camera[key] === before[key]) continue;
        this._fire(`${type}start`, { originalEvent });
        this._fire(`${type}end`, { originalEvent });
      }
      this._fire('move', { originalEvent });
      this._fire('moveend', { originalEvent });
      return this;
    }

    // Events.
    on(type, layerOrListener, listener) {
      if (typeof layerOrListener !== 'function' || listener !== undefined) {
        throw new Error(`map.on('${type}', '${layerOrListener}', …) is a layer-scoped listener: MapLibre 6.16 does not `
          + 'restore those after a context loss or a worker restart. Listen on the map and use queryRenderedFeatures.');
      }
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(layerOrListener);
      return this;
    }

    // As MapLibre's Evented, `off` also removes a listener that was added with `once`.
    off(type, listener) {
      const listeners = this.listeners.get(type);
      for (const entry of [...(listeners ?? [])]) {
        if (entry === listener || entry.original === listener) listeners.delete(entry);
      }
      return this;
    }

    once(type, listener) {
      const wrapper = event => {
        this.off(type, wrapper);
        listener(event);
      };
      wrapper.original = listener;
      return this.on(type, wrapper);
    }

    listenerCount(type) {
      if (type !== undefined) return this.listeners.get(type)?.size ?? 0;
      return [...this.listeners.values()].reduce((total, listeners) => total + listeners.size, 0);
    }

    // Sources and layers.
    addSource(id, spec) {
      this._requireStyle();
      this._record('addSource', [id, spec]);
      if (this.sources.has(id)) throw new Error(`There is already a source with ID "${id}".`);
      this.sources.set(id, createSource(this, id, clone(spec)));
      return this;
    }

    getSource(id) {
      return this._readStyle() ? this.sources.get(id) : undefined;
    }

    // As MapLibre 6.16's map.style (internal): its tile managers, by source, with the tiles a test gave them.
    get style() {
      if (this.removed || this.contextLost || !this.styleLoaded) return null;
      const tileManagers = {};
      for (const id of this.sources.keys()) {
        const tiles = this.tileStates.get(id) ?? [];
        tileManagers[id] = {
          getIds: () => tiles.map((_, index) => `tile-${index}`),
          getTileByID: key => {
            const index = Number(String(key).replace('tile-', ''));
            // Each tile at its own canonical ID, z6 x = its index (map.refreshTiles takes those).
            return Number.isInteger(index) && index < tiles.length
              ? { state: tiles[index], tileID: { canonical: { x: index, y: 0, z: 6 } } }
              : undefined;
          },
        };
      }
      return { tileManagers };
    }

    // As MapLibre 6.16: the given tiles of a source are asked for again (all of them without a list); nothing else moves.
    refreshTiles(sourceId, tileIds) {
      if (this.removed) throw new Error('The map was removed.');
      if (this.contextLost) throw new TypeError("Cannot read properties of null (reading 'tileManagers')");
      if (!this.sources.has(sourceId)) {
        throw new Error(`There is no tile manager with ID "${sourceId}", cannot refresh tile`);
      }
      const isId = id => ['x', 'y', 'z'].every(key => Number.isInteger(id?.[key]));
      if (tileIds !== undefined && !(Array.isArray(tileIds) && tileIds.every(isId))) {
        throw new TypeError(`refreshTiles of ${sourceId} takes { x, y, z } tile IDs, not ${JSON.stringify(tileIds)}`);
      }
      this._record('refreshTiles', [sourceId, tileIds === undefined ? undefined : clone(tileIds)]);
    }

    removeSource(id) {
      this._requireStyle();
      this._record('removeSource', [id]);
      this.sources.delete(id);
      return this;
    }

    addLayer(layer, beforeId) {
      this._requireStyle();
      this._record('addLayer', [layer.id, beforeId]);
      if (this.layers.some(item => item.id === layer.id)) throw new Error(`Layer "${layer.id}" already exists on this map.`);
      if (layer.type !== 'custom' && typeof layer.source === 'string' && !this.sources.has(layer.source)) {
        throw new Error(`Source "${layer.source}" not found for layer "${layer.id}".`);
      }
      const record = layer.type === 'custom' ? layer : normalizeLayer(clone(layer));
      if (beforeId === undefined) this.layers.push(record);
      else {
        const index = this.layers.findIndex(item => item.id === beforeId);
        if (index < 0) throw new Error(`Cannot add layer "${layer.id}" before non-existing layer "${beforeId}".`);
        this.layers.splice(index, 0, record);
      }
      if (layer.type === 'custom') layer.onAdd?.(this, null);
      return this;
    }

    getLayer(id) {
      return this._readStyle() ? this.layers.find(layer => layer.id === id) : undefined;
    }

    removeLayer(id) {
      this._requireStyle();
      this._record('removeLayer', [id]);
      const layer = this._layer(id);
      this.layers = this.layers.filter(item => item !== layer);
      if (layer.type === 'custom') layer.onRemove?.(this, null);
      return this;
    }

    layerIds() {
      return this.layers.map(layer => layer.id);
    }

    setLayoutProperty(id, name, value) {
      this._requireStyle();
      this._record('setLayoutProperty', [id, name, value]);
      this._layer(id).layout[name] = value;
      this.layoutCalls.push({ id, name, value });
      return this;
    }

    getLayoutProperty(id, name) {
      this._requireStyle();
      return this._layer(id).layout?.[name];
    }

    setPaintProperty(id, name, value) {
      this._requireStyle();
      this._record('setPaintProperty', [id, name, value]);
      this._layer(id).paint[name] = value;
      this.paintCalls.push({ id, name, value });
      return this;
    }

    setLayerZoomRange(id, minzoom, maxzoom) {
      this._requireStyle();
      this._record('setLayerZoomRange', [id, minzoom, maxzoom]);
      const layer = this._layer(id);
      layer.minzoom = minzoom;
      layer.maxzoom = maxzoom;
      this.zoomRangeCalls.push({ id, minzoom, maxzoom });
      return this;
    }

    // As MapLibre 6.16: the filter replaces the layer's own, and null or undefined takes it away. The layer keeps it, so
    // the snapshot of a context loss does too. Stricter than MapLibre, which fires an error: a missing layer throws.
    setFilter(id, filter, options) {
      this._requireStyle();
      this._record('setFilter', [id, filter, options]);
      const layer = this._layer(id);
      if (filter === null || filter === undefined) delete layer.filter;
      else layer.filter = clone(filter);
      this.filterCalls.push({ id, filter: filter ?? null });
      return this;
    }

    getFilter(id) {
      this._requireStyle();
      const { filter } = this._layer(id);
      return filter === undefined ? undefined : clone(filter);
    }

    // Feature state.
    setFeatureState(target, featureState) {
      this._requireStyle();
      this._record('setFeatureState', [target, featureState]);
      if (!this.sources.has(target.source)) throw new Error(`The source '${target.source}' does not exist in the map's style.`);
      if (target.id === undefined) throw new Error('The feature id parameter must be provided.');
      const key = featureKey(target);
      this.featureStates.set(key, { ...this.featureStates.get(key), ...featureState });
      return this;
    }

    // As MapLibre 6.16 (Style.removeFeatureState): a key needs a string or number feature id, else MapLibre fires an
    // error and removes nothing (the fake throws). Without a key, or with an empty one, the feature's whole state goes,
    // and without an id every state of the source.
    removeFeatureState(target, key) {
      this._requireStyle();
      this._record('removeFeatureState', [target, key]);
      if (key && typeof target.id !== 'string' && typeof target.id !== 'number') {
        throw new Error('A feature id is required to remove its specific state property.');
      }
      if (target.id === undefined) {
        const prefix = `${target.source}\u0000`;
        for (const stateKey of [...this.featureStates.keys()]) {
          if (stateKey.startsWith(prefix)) this.featureStates.delete(stateKey);
        }
      } else if (!key) this.featureStates.delete(featureKey(target));
      else {
        const current = this.featureStates.get(featureKey(target));
        if (current) delete current[key];
      }
      return this;
    }

    getFeatureState(target) {
      return this.featureStates.get(featureKey(target)) ?? {};
    }

    featureStateOf(source, id) {
      return this.featureStates.get(featureKey({ source, id }));
    }

    queryRenderedFeatures(geometry, options = {}) {
      this._record('queryRenderedFeatures', [geometry, options]);
      if (geometry !== undefined && !Array.isArray(geometry)) {
        throw new TypeError('Pass the query geometry as [x, y] or [[x1, y1], [x2, y2]]: MapLibre reads a plain object as '
          + 'the options.');
      }
      if (this.contextLost || !this.styleLoaded) return [];
      for (const id of options.layers ?? []) {
        if (!this.layers.some(layer => layer.id === id)) {
          throw new Error(`The layer '${id}' does not exist in the map's style and cannot be queried for features.`);
        }
      }
      return this.renderedFeatures(geometry, options) ?? [];
    }

    // Images.
    addImage(id, image, options = {}) {
      this._record('addImage', [id, options]);
      if (this.images.has(id)) throw new Error(`An image named "${id}" already exists.`);
      this.images.set(id, { image, options });
      return this;
    }

    hasImage(id) {
      return this.images.has(id);
    }

    removeImage(id) {
      this.images.delete(id);
      return this;
    }

    setMissingStyleImageResolver(resolver) {
      this._record('setMissingStyleImageResolver', [resolver]);
      this.missingImageResolver = resolver;
      return this;
    }

    // Controls.
    addControl(control, position = control.getDefaultPosition?.() ?? 'top-right') {
      this._record('addControl', [control, position]);
      const element = control.onAdd(this);
      this.controls.push({ control, position });
      const corner = this.controlPositions[position];
      if (position.includes('bottom')) corner.insertBefore(element, corner.firstChild);
      else corner.append(element);
      return this;
    }

    removeControl(control) {
      this._record('removeControl', [control]);
      const index = this.controls.findIndex(entry => entry.control === control);
      if (index >= 0) {
        this.controls.splice(index, 1);
        control.onRemove(this);
      }
      return this;
    }

    hasControl(control) {
      return this.controls.some(entry => entry.control === control);
    }

    // Camera.
    jumpTo(options = {}) {
      return this._move('jumpTo', options);
    }

    easeTo(options = {}) {
      return this._move('easeTo', options);
    }

    flyTo(options = {}) {
      return this._move('flyTo', options);
    }

    // As MapLibre: no move when the bounds cannot be fitted; with `absolutePadding` the padding goes to the map.
    fitBounds(bounds, options = {}) {
      const camera = this.cameraForBounds(bounds, options);
      if (!camera) return this;
      return this._move('fitBounds', { bounds: boundsCorners(bounds), ...options }, camera);
    }

    // Deterministic: the zoom at which the width of the bounds fills the free width of the fake viewport (1440 px
    // unless given). It ignores the latitude and the height of the bounds. As in MapLibre 6.16, the free width is the
    // viewport less `padding` and the map's own padding, or less `padding` alone with `absolutePadding` (and the
    // answer then carries that padding); a viewport with no room left answers nothing, and one with exactly none
    // answers an infinite zoom out.
    cameraForBounds(bounds, options = {}) {
      const [[west, south], [east, north]] = boundsCorners(bounds);
      const padding = paddingOf(options.padding);
      const mapPadding = options.absolutePadding ? paddingOf(0) : this.padding;
      const width = state.size.width - padding.left - padding.right - mapPadding.left - mapPadding.right;
      if (width < 0) return undefined;
      const boundsWidthAtZoomZero = (TILE_SIZE * Math.max(east - west, 1e-9)) / 360;
      const zoom = Math.min(Math.log2(width / boundsWidthAtZoomZero), options.maxZoom ?? this.options.maxZoom ?? 22);
      const camera = { center: new FakeLngLat((west + east) / 2, (south + north) / 2), zoom, bearing: options.bearing ?? 0 };
      return options.absolutePadding ? { ...camera, padding } : camera;
    }

    setPadding(padding) {
      this._record('setPadding', [padding]);
      this.cameraCalls.push({ method: 'setPadding', options: padding });
      this.padding = paddingOf(padding);
      this._fire('movestart');
      this._fire('moveend');
      return this;
    }

    getPadding() {
      return { ...this.padding };
    }

    getCenter() {
      return new FakeLngLat(this.camera.center.lng, this.camera.center.lat);
    }

    getZoom() {
      return this.camera.zoom;
    }

    getBearing() {
      return this.camera.bearing;
    }

    getPitch() {
      return this.camera.pitch;
    }

    // Web Mercator around the current centre, in pixels of the fake viewport. Pitch, bearing and padding are ignored:
    // the centre is always the middle of the viewport (MapLibre puts it in the middle of the padded area).
    project(lngLat) {
      const scale = TILE_SIZE * 2 ** this.camera.zoom;
      const centre = worldPixels(this.camera.center, scale);
      const point = worldPixels(FakeLngLat.convert(lngLat), scale);
      return { x: point.x - centre.x + state.size.width / 2, y: point.y - centre.y + state.size.height / 2 };
    }

    // The inverse of project: a pixel of the fake viewport (a Point or [x, y], as MapLibre takes it) back to a LngLat.
    unproject(point) {
      const [x, y] = Array.isArray(point) ? point : [point?.x, point?.y];
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError(`Not a PointLike: ${JSON.stringify(point)}`);
      const scale = TILE_SIZE * 2 ** this.camera.zoom;
      const centre = worldPixels(this.camera.center, scale);
      const [lng, lat] = lngLatAt(centre.x + x - state.size.width / 2, centre.y + y - state.size.height / 2, scale);
      return new FakeLngLat(lng, lat);
    }

    // The rectangle of the fake viewport around the centre, in Web Mercator; pitch and bearing are ignored.
    getBounds() {
      const scale = TILE_SIZE * 2 ** this.camera.zoom;
      const centre = worldPixels(this.camera.center, scale);
      const { width, height } = state.size;
      const [west, north] = lngLatAt(centre.x - width / 2, centre.y - height / 2, scale);
      const [east, south] = lngLatAt(centre.x + width / 2, centre.y + height / 2, scale);
      return new FakeLngLatBounds([west, south], [east, north]);
    }

    // Everything else the OCC maps use.
    getContainer() {
      return this.container;
    }

    getCanvas() {
      return this.canvas;
    }

    getCanvasContainer() {
      return this.canvasContainer;
    }

    isStyleLoaded() {
      return this.styleLoaded && !this.contextLost;
    }

    loaded() {
      return this.isStyleLoaded();
    }

    getStyle() {
      return {
        version: 8,
        sources: Object.fromEntries([...this.sources].map(([id, source]) => [id, sourceSnapshot(source)])),
        layers: this.layers.filter(layer => layer.type !== 'custom').map(clone),
      };
    }

    // Recorded only: the OCC maps never swap the style after start.
    setStyle(style, options) {
      this._record('setStyle', [style, options]);
      this.styleCalls.push({ style, options });
      return this;
    }

    resize() {
      this._record('resize', []);
      return this;
    }

    triggerRepaint() {
      this._record('triggerRepaint', []);
    }

    getPixelRatio() {
      return this.pixelRatio;
    }

    setPixelRatio(ratio) {
      this._record('setPixelRatio', [ratio]);
      this.pixelRatio = ratio;
    }

    remove() {
      if (this.removed) return;
      this._record('remove', []);
      for (const { control } of [...this.controls]) control.onRemove(this);
      this.controls = [];
      this.canvasContainer.remove();
      this.controlContainer.remove();
      this.container.classList.remove('maplibregl-map');
      this.removed = true;
      this._fire('remove');
    }
  }

  return {
    Map: FakeMap,
    NavigationControl: FakeNavigationControl,
    ScaleControl: FakeScaleControl,
    AttributionControl: FakeAttributionControl,
    LngLat: FakeLngLat,
    LngLatBounds: FakeLngLatBounds,
    GPUInitializationError,
    setWorkerUrl(url) {
      state.calls.push({ fn: 'setWorkerUrl', args: [url] });
      state.workerUrl = url;
    },
    getWorkerUrl() {
      return state.workerUrl;
    },
    prewarm() {
      state.calls.push({ fn: 'prewarm', args: [] });
      state.prewarmCount += 1;
    },
    setNow(timestamp) {
      state.calls.push({ fn: 'setNow', args: [timestamp] });
      state.now = timestamp;
    },
    restoreNow() {
      state.calls.push({ fn: 'restoreNow', args: [] });
      state.now = null;
    },
    addProtocol(name, loadFn) {
      state.calls.push({ fn: 'addProtocol', args: [name] });
      state.protocols.set(name, loadFn);
    },
    removeProtocol(name) {
      state.calls.push({ fn: 'removeProtocol', args: [name] });
      state.protocols.delete(name);
    },
  };
}

function addHelpers(state) {
  return Object.assign(state, {
    liveMaps() {
      return state.maps.filter(map => !map.removed);
    },

    // The states of the tiles MapLibre holds of a source ('loaded', 'errored', 'loading'...), as map.style answers them.
    setTileStates(map, sourceId, states) {
      map.tileStates.set(sourceId, [...states]);
    },

    // Fires an event on a map. The first `style.load` installs the style given to the constructor, and the one after
    // a context restore installs the snapshot, as MapLibre loads a style before it announces it.
    emit(map, type, payload = {}) {
      if (type === 'style.load' && !map.styleLoaded && !map.contextLost) map._installStyle(map.pendingStyle);
      map._fire(type, payload);
    },

    // A person's double click (M4): MapLibre 6.16 fires `dblclick` on the map first, and its double-click zoom runs only
    // when no listener called `preventDefault()` and the handler is on (in orbit mode it is off): one zoom level in,
    // around the point. Answers whether the default was prevented.
    doubleClick(map, payload = {}) {
      let prevented = false;
      map._fire('dblclick', { ...payload, preventDefault() { prevented = true; }, get defaultPrevented() { return prevented; } });
      if (!prevented && map.doubleClickZoom.isEnabled()) {
        map.easeTo({ zoom: map.getZoom() + 1, originalEvent: payload.originalEvent ?? { type: 'dblclick' } });
      }
      return prevented;
    },

    // What queryRenderedFeatures answers: `resolver(geometry, options)` returns the features.
    setRenderedFeatures(map, resolver) {
      map.renderedFeatures = resolver;
    },

    // MapLibre asking for an image that the style names and the map does not have.
    requestImage(map, id) {
      if (!map.hasImage(id)) map.missingImageResolver?.(id);
      return map.images.get(id) ?? null;
    },

    // MapLibre 6.16 on a lost WebGL context: it keeps a snapshot of the style (sources with their data, layers with
    // their layout, paint, filters and zoom ranges, images), drops the style, and loses custom layers and feature
    // state. Its style's destroy() calls onRemove of every custom layer before the map fires `webglcontextlost` (PR M7);
    // a worker restart (restartWorkers) drops them without it.
    loseContext(map, { removeCustomLayers = true } = {}) {
      if (removeCustomLayers) {
        for (const layer of map.layers.filter(item => item.type === 'custom')) layer.onRemove?.(map, null);
      }
      map.snapshot = {
        version: 8,
        sources: Object.fromEntries([...map.sources].map(([id, source]) => [id, sourceSnapshot(source)])),
        layers: map.layers.filter(layer => layer.type !== 'custom').map(clone),
      };
      map.sources = new Map();
      map.layers = [];
      map.featureStates.clear();
      map.styleLoaded = false;
      map.contextLost = true;
      map._fire('webglcontextlost');
    },

    // ...and on its restore: the snapshot becomes the style to load, which happens after the event, on the next
    // `style.load` (call `emit(map, 'style.load')`).
    restoreContext(map) {
      map.contextLost = false;
      map.pendingStyle = map.snapshot;
      map._fire('webglcontextrestored');
    },

    // A worker restart fires the same synthetic pair.
    restartWorkers(map) {
      state.loseContext(map, { removeCustomLayers: false });
      state.restoreContext(map);
    },

    // A restore after loseContext that gets no WebGL2 context back: MapLibre 6.16 rebuilds the style from the snapshot
    // first (it loads on a later `style.load`), then fails to create its painter, fires `error` with the
    // GPUInitializationError and never fires `webglcontextrestored`. The map keeps a style it can no longer draw until
    // the app removes it.
    failContextRestore(map, error = new GPUInitializationError()) {
      map.contextLost = false;
      map.pendingStyle = map.snapshot;
      map._fire('error', { error });
    },

    // MapLibre after its container changed size: the viewport takes the new size (the fake has one size for all its
    // maps), then movestart, resize and moveend fire, as Map.resize() fires them.
    resize(map, { width = state.size.width, height = state.size.height } = {}) {
      state.size.width = width;
      state.size.height = height;
      map._fire('movestart');
      map._fire('resize');
      map._fire('moveend');
    },

    // Forgets the maps and the recorded calls and restores the viewport size. The worker URL stays set: like in
    // MapLibre it is configuration of the page, and the engine sets it once per module.
    reset({ constructorError = null } = {}) {
      state.maps.length = 0;
      state.calls.length = 0;
      state.prewarmCount = 0;
      state.now = null;
      state.protocols.clear();
      state.constructorError = constructorError;
      state.size.width = state.initialSize.width;
      state.size.height = state.initialSize.height;
    },
  });
}

/** A fresh fake: `module` stands for `maplibre-gl`, `state` records what the code under test did with it. */
export function createFakeMapLibre(options = {}) {
  const state = addHelpers(createState(options));
  return { module: createModule(state), state };
}

let shared = null;

/** One fake per test file for vi.mock('maplibre-gl'); call `state.reset()` between tests. */
export function sharedFakeMapLibre() {
  shared ??= createFakeMapLibre();
  return shared;
}
