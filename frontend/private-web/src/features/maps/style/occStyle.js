import { occThemeColor } from '../../occ-ui/occPalette';
import { BASEMAP_SOURCE_ID, FONT_STACKS, basemapLayers } from './basemapLayers';
import { mapColorsFor } from './mapColors';
import { basemapThemeColor } from './mapTheme';

// The one style document of the OCC maps, built in code and handed to the map as an object: the NOC base map over
// the OpenFreeMap vector tiles, an invisible marker at the base of every slot, and the overlay layers of the screen
// with their GeoJSON sources born empty (the map engine fills them) and, from PR M8, the raster sources of the
// satellite images with their own https tiles (the engine pins them to the time of the image). `theme` (dark by
// default, or light) picks the base-map colours (mapTheme.js) and the OCC palette: the overlays are written with the
// dark palette, and every colour of theirs is carried to the same token (or base-map key) of the theme. There is no
// sprite: icons are generated as SDF images (mapImages.js), and the style is never swapped after start: a theme change
// re-creates the map (OccMap).

export { BASEMAP_SOURCE_ID, FONT_STACKS };

/** The OpenFreeMap planet as TileJSON: its dated tile path changes with every planet build. */
export const OPENFREEMAP_TILEJSON = 'https://tiles.openfreemap.org/planet';

/** The glyph server of OpenFreeMap; it only serves the three stacks of FONT_STACKS. */
export const GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

// The credit of the base map's data and tiles. It replaces the HTML of the remote TileJSON on the vector source, and
// core/attribution.js puts the same text first in every map's credit line: MapLibre drops a credit that another one
// contains, so it shows once. It names OpenStreetMap once for the whole map, with its licence (the ODbL), so the
// airfield drawn from an OpenStreetMap extract does not name it again (TRA-13, QA of 2026-11-28).
const creditLink = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;

/**
 * The separator of the credit line: MapLibre joins the credits of its sources with « | », so the map's own credits use
 * it too and the line has one separator (TRA-13).
 */
export const ATTRIBUTION_SEPARATOR = ' | ';

/** «©» held to its name by a no-break space, so a line of the credits never ends on it (TRA-13). */
export const COPYRIGHT = '©\u00a0';

export const OPENFREEMAP_ATTRIBUTION = [
  `${creditLink('https://www.openstreetmap.org/copyright', `${COPYRIGHT}OpenStreetMap contributors`)} `
    + `(${creditLink('https://opendatacommons.org/licenses/odbl/', 'ODbL')})`,
  creditLink('https://openfreemap.org', 'OpenFreeMap'),
  creditLink('https://www.openmaptiles.org/', `${COPYRIGHT}OpenMapTiles`),
].join(ATTRIBUTION_SEPARATOR);

/** Slots from the bottom of the map to the top. */
export const SLOT_ORDER = Object.freeze([
  'base', 'shade', 'weather', 'reference', 'baseLabels', 'airfield', 'stands', 'routes', 'footprints', 'extrusions',
  'models', 'standLabels', 'traffic', 'selection',
]);

/** The group of the slot markers: never shown, never toggled. */
export const SLOT_GROUP = 'slot';

/**
 * Zoom thresholds derived at run time from the fitted views (contracts 2.3), named in layer metadata: `polygons`,
 * `codes` and `threeLine` for the stands, `airfield`, the boundary of the Aeródromo view, where the airfield of the
 * own dataset takes over from the tiles, and `approach`, the boundary between Región and Aproximación, where the range
 * rings of one view give way to the other's (PR M8).
 */
export const THRESHOLD_NAMES = Object.freeze(['polygons', 'codes', 'threeLine', 'airfield', 'approach']);

const THRESHOLD_KEYS = ['occ:minThreshold', 'occ:maxThreshold'];
const EMPTY_COLLECTION = Object.freeze({ type: 'FeatureCollection', features: Object.freeze([]) });

/**
 * The deepest zoom MapLibre cuts the GeoJSON overlays into tiles at (PR M2, 2026-11-28); beyond it those tiles are drawn
 * overzoomed. MapLibre's own default (18) cut «Seguir en 3D» (zoom 18.3, pitch 72) into some 25 tiles per source, and
 * the CPU profile had MapLibre choosing, clipping and drawing those tiles of 11 sources as the largest cost of the
 * main thread. At 16 a tile of the airfield is about 580 m wide, cut into 8192 units of 7 cm: under a third of a pixel
 * at the map's deepest zoom (19.5), so nothing drawn moves. A source that names its own `maxzoom` keeps it.
 */
export const OVERLAY_MAX_ZOOM = 16;

const RGBA = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/;
const hexOf = channels => `#${channels.map(value => Number(value).toString(16).padStart(2, '0')).join('')}`;

// One colour written with the dark palette or the dark base map, as `theme` paints it. An `rgba()` colour (the fading
// trails) keeps its alpha.
function themeColour(value, theme) {
  const rgba = RGBA.exec(value);
  if (rgba === null) return basemapThemeColor(occThemeColor(value, theme), theme);
  const swapped = themeColour(hexOf(rgba.slice(1, 4)), theme);
  if (swapped === hexOf(rgba.slice(1, 4))) return value;
  const [red, green, blue] = [1, 3, 5].map(start => Number.parseInt(swapped.slice(start, start + 2), 16));
  return `rgba(${red}, ${green}, ${blue}, ${rgba[4]})`;
}

// Every string of a paint or layout value (expressions included), carried to `theme`.
function themed(value, theme) {
  if (typeof value === 'string') return themeColour(value, theme);
  if (Array.isArray(value)) return value.map(item => themed(item, theme));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, themed(item, theme)]));
  }
  return value;
}

const themedLayer = (layer, theme) => (theme !== 'light' ? layer : {
  ...layer,
  ...(layer.paint ? { paint: themed(layer.paint, theme) } : {}),
  // A formatted label carries its colours in the layout (`format` sections).
  ...(layer.layout ? { layout: themed(layer.layout, theme) } : {}),
});

function slotIndex(slot) {
  const index = SLOT_ORDER.indexOf(slot);
  if (index < 0) throw new RangeError(`Unknown map slot: ${String(slot)}`);
  return index;
}

/** The id of the marker layer at the base of a slot. */
export function slotMarkerId(slot) {
  slotIndex(slot);
  return `slot-${slot}`;
}

/** The slot above `slot`, or `null` for the top one. */
export function nextSlot(slot) {
  return SLOT_ORDER[slotIndex(slot) + 1] ?? null;
}

/** The ids of the layers of a style whose `metadata['occ:group']` is `group`, in drawing order. */
export function groupLayerIds(style, group) {
  return (style?.layers ?? []).filter(layer => layer.metadata?.['occ:group'] === group).map(layer => layer.id);
}

const slotMarker = slot => ({
  id: slotMarkerId(slot),
  type: 'background',
  layout: { visibility: 'none' },
  paint: { 'background-opacity': 0 },
  metadata: { 'occ:group': SLOT_GROUP, 'occ:slot': slot },
});

function overlayLayerProblem(layer, slot) {
  if (typeof layer.id !== 'string' || layer.id === '') return 'has no id';
  if (!SLOT_ORDER.includes(slot)) return `names an unknown slot: ${String(slot)}`;
  if (typeof layer.metadata?.['occ:group'] !== 'string') return 'has no occ:group in its metadata';
  for (const key of THRESHOLD_KEYS) {
    const name = layer.metadata[key];
    if (name !== undefined && !THRESHOLD_NAMES.includes(name)) return `names an unknown threshold in ${key}: ${name}`;
  }
  return null;
}

// A raster source of an overlay (PR M8): its tiles are a list of https URL templates, and it has no TileJSON of its own.
const HTTPS_TILE = /^https:\/\/[^/\s]+\/\S*$/;
const isHttpsRaster = source => source?.type === 'raster' && source.url === undefined && Array.isArray(source.tiles)
  && source.tiles.length > 0 && source.tiles.every(tile => typeof tile === 'string' && HTTPS_TILE.test(tile));

/** The projections a screen can ask for: Mercator (every map until M8) or the globe of Monitoreo (M8). */
export const PROJECTIONS = Object.freeze(['mercator', 'globe']);

/**
 * Where Monitoreo's globe (M8) gives way to Mercator (perf lane of 2026-11-28): the globe is drawn as a vertical
 * perspective up to `globe` and blends into plain Mercator at `mercator`, a MapLibre projection expression. Reprojecting
 * the map onto the sphere cost the Intel UHD about 9 ms a frame in the Región view (ADR-0043, «Monitoreo al arrastrar»),
 * where the curvature no longer shows, so the globe stays only where the world is seen from afar. These zooms are the
 * fallback before the views are fitted: OccMap derives the real ones from the fits (core/cameraPresets.js:
 * globeBlendFromFits), so «0 Mundo» is all globe and Región, Aproximación, Aeródromo and Rampa are all Mercator.
 */
export const GLOBE_BLEND_ZOOMS = Object.freeze({ globe: 3.5, mercator: 5 });

/**
 * The zoom from which the globe of the fallback blend is plain Mercator: below it the three.js aircraft, which compose
 * Mercator frames, and the animated traffic layer stay off (core/aircraft3d.js: projected3d); OccMap uses the blend of
 * the fits once it has them.
 */
export const GLOBE_MERCATOR_ZOOM = GLOBE_BLEND_ZOOMS.mercator;

/**
 * The projection of Monitoreo's globe for a blend `{ globe, mercator }` (GLOBE_BLEND_ZOOMS by default): vertical
 * perspective up to `globe`, Mercator from `mercator`, a linear blend between them. The engine sets it with
 * setProjection, never setStyle; a blend that is not two finite zooms in order falls back to GLOBE_BLEND_ZOOMS.
 */
export function globeProjection(blend = GLOBE_BLEND_ZOOMS) {
  const ordered = Number.isFinite(blend?.globe) && Number.isFinite(blend?.mercator) && blend.globe < blend.mercator;
  const { globe, mercator } = ordered ? blend : GLOBE_BLEND_ZOOMS;
  return { type: ['interpolate', ['linear'], ['zoom'], globe, 'vertical-perspective', mercator, 'mercator'] };
}

/**
 * The atmosphere round the globe (M8), in the colours of `theme`: space, a rim of air at the horizon and a fog of the
 * sea's colour. The atmosphere shows from afar and fades out between zoom 5 and 7, so the Región view and closer look
 * as they do in Mercator; the fog stays at the horizon, off the ground of a tilted airfield.
 */
export function globeSky(theme = 'dark') {
  const { space, horizon, fog } = mapColorsFor(theme).sky;
  return {
    'sky-color': space,
    'horizon-color': horizon,
    'fog-color': fog,
    'sky-horizon-blend': 0.6,
    'horizon-fog-blend': 0.5,
    'fog-ground-blend': 0.9,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0],
  };
}

/**
 * Builds the style. `basemap: false` leaves out the vector source and every tile layer (the land colour stays as the
 * background), which the map lab uses to render without the network. An overlay is
 * `{ sources: { id: GeoJSONSourceSpecification }, layers: [{ slot, ...LayerSpecification }] }`: every layer names
 * its slot and its `metadata['occ:group']`, may name a threshold in `occ:minThreshold` / `occ:maxThreshold`, and
 * keeps its order inside the slot. A source is GeoJSON, born empty, or (PR M8) a raster with its https `tiles`, taken
 * as given. Duplicate ids, other sources, unknown slots or thresholds and missing sources throw.
 * `projection` (M8) is 'mercator' (the default: the style names no projection and no sky, as before) or 'globe': the
 * style then carries the globe that blends into Mercator (globeProjection of `globeBlend`, GLOBE_BLEND_ZOOMS by
 * default) and, unless `sky` is false or a sky of its own, the atmosphere of globeSky in the theme's colours. A screen
 * opts into the globe this way, at start, never with setStyle; the engine moves the blend with setProjection.
 */
export function buildOccStyle({
  basemap = true, overlays = [], theme = 'dark', projection = 'mercator', sky, globeBlend = GLOBE_BLEND_ZOOMS,
} = {}) {
  if (!PROJECTIONS.includes(projection)) throw new RangeError(`Unknown map projection: ${String(projection)}`);
  const sources = {};
  const slots = new Map(SLOT_ORDER.map(slot => [slot, []]));
  const layers = basemapLayers({ theme });

  if (basemap) {
    sources[BASEMAP_SOURCE_ID] = { type: 'vector', url: OPENFREEMAP_TILEJSON, attribution: OPENFREEMAP_ATTRIBUTION };
    slots.get('base').push(...layers.base);
    slots.get('baseLabels').push(...layers.baseLabels);
    slots.get('airfield').push(...layers.airfield);
    slots.get('extrusions').push(...layers.extrusions);
  } else {
    slots.get('base').push(...layers.base.filter(layer => layer.source === undefined));
  }

  for (const overlay of overlays) {
    for (const [id, source] of Object.entries(overlay?.sources ?? {})) {
      if (Object.hasOwn(sources, id)) throw new Error(`Map source ${id} is defined twice`);
      // A raster of PR M8 (the satellite images) is taken as given, with its own https tiles and no data.
      if (isHttpsRaster(source)) {
        sources[id] = { ...source, tiles: [...source.tiles] };
        continue;
      }
      if (source?.type !== 'geojson') {
        throw new Error(`Overlay source ${id} must be a GeoJSON source or a raster source with https tiles`);
      }
      sources[id] = { maxzoom: OVERLAY_MAX_ZOOM, ...source, data: EMPTY_COLLECTION };
    }
  }
  for (const overlay of overlays) {
    for (const { slot, ...layer } of overlay?.layers ?? []) {
      const problem = overlayLayerProblem(layer, slot);
      if (problem !== null) throw new Error(`Overlay layer ${String(layer.id)} ${problem}`);
      if (layer.source !== undefined && !Object.hasOwn(sources, layer.source)) {
        throw new Error(`Overlay layer ${layer.id} reads a source the style does not have: ${layer.source}`);
      }
      slots.get(slot).push(themedLayer(layer, theme));
    }
  }

  const ordered = SLOT_ORDER.flatMap(slot => [
    slotMarker(slot),
    ...slots.get(slot).map(layer => ({ ...layer, metadata: { ...layer.metadata, 'occ:slot': slot } })),
  ]);
  const seen = new Set();
  for (const { id } of ordered) {
    if (seen.has(id)) throw new Error(`Map layer ${id} is defined twice`);
    seen.add(id);
  }

  // A plain copy: nothing frozen or shared with the constants reaches MapLibre or the caller.
  const globe = projection === 'globe';
  const skySpec = sky === false || !globe ? null : (sky !== null && typeof sky === 'object' ? sky : globeSky(theme));
  return JSON.parse(JSON.stringify({
    version: 8, name: 'OCC', glyphs: GLYPHS_URL, sources, layers: ordered,
    ...(globe ? { projection: globeProjection(globeBlend) } : {}),
    ...(skySpec ? { sky: skySpec } : {}),
  }));
}
