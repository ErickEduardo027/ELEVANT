import { PUJ_COORDINATES } from '../../flight-monitoring/flightMonitoringMappers';
import { layoutBounds, standPolygonBounds } from '../airport/layoutBounds';

// The camera presets of the OCC maps (contracts 2.3): four views of one canvas, Región, Aproximación, Aeródromo and
// Rampa, plus one view per terminal. Pure: OccMap fits each target to the screen it has, and every zoom threshold
// and every boundary between views is derived at run time from those fitted zooms, never from fixed numbers.
// The airport views come from the airport layout (PR M3): Aeródromo frames the dataset's box plus 300 m, Rampa the
// active stand polygons plus 120 m, and each terminal its own polygons. The layout arrives as a parameter (OccMap
// passes the MDPC dataset): this module never imports the dataset, because core/mapSelection.js, which the services
// use, imports it. Without a layout the views fall back to the stand points.
// Coordinates are [longitude, latitude]; bounds are [[west, south], [east, north]], as MapLibre takes them.

export const VIEW_NAMES = Object.freeze(['region', 'approach', 'airfield', 'ramp']);

/**
 * The world view of M8 («0 Mundo»): only on a screen that opts into it (OccMap's `projection="globe"`, Monitoreo). It is
 * a camera of its own over the globe, centred near the Dominican Republic, not a fitted box, and it stays out of the
 * four views every threshold is derived from.
 */
export const WORLD_VIEW = 'world';
/** Every view a screen can show, from the farthest: the world first (where a screen has it), then the four. */
export const MAP_VIEWS = Object.freeze([WORLD_VIEW, ...VIEW_NAMES]);
export const WORLD_CAMERA = Object.freeze({ center: Object.freeze([-70.2, 18.8]), zoom: 1.7 });

/**
 * The framing Monitoreo opens on (M8): the island of Hispaniola's Dominican side and Puerto Rico, 17.3° N to 20.1° N
 * and 72.1° W to 65.2° W. It is not a view of the selector: at its fitted zoom the selector says «Región», and the
 * thresholds stay those of the four views.
 */
export const RD_FRAMING = 'rd';
export const RD_BOUNDS = Object.freeze([Object.freeze([-72.1, 17.3]), Object.freeze([-65.2, 20.1])]);
export const TERMINALS = Object.freeze(['A', 'B', 'FBO']);

/** The aerodrome reference point of Punta Cana. */
export const PUJ_ARP = Object.freeze([PUJ_COORDINATES.longitude, PUJ_COORDINATES.latitude]);

export const REGION_RADIUS_NM = 250;
export const APPROACH_RADIUS_NM = 40;
export const STAND_MARGIN_M = 120;
export const AIRFIELD_MARGIN_M = 300;
// Only without an airport layout: the airport box is then this ring around the ARP joined with the stand points.
export const FALLBACK_AIRFIELD_RADIUS_NM = 1.5;
// Only for a station without one located stand: the ramp then frames a small ring around the ARP.
export const RAMP_FALLBACK_RADIUS_NM = 0.6;
// The camera of a map fixed on the airport (M9, Mapa de posiciones): the airfield box plus 3 km bounds it, and it never
// zooms out past 13, so the screen keeps PUJ in sight.
export const AIRPORT_LOCK_MARGIN_M = 3000;
export const AIRPORT_LOCK_MIN_ZOOM = 13;
// While it follows an aircraft (M9), a map fixed on the airport may zoom in this far (the engine stops at 19.5).
export const AIRPORT_FOLLOW_MAX_ZOOM = 22;

/**
 * The tilt of the 3D mode by view (contracts 2.3): the ramp keeps today's values of the positions map, the airfield
 * tilts less so the whole field stays in sight. Region and approach stay 2D, except on a screen that opts in
 * (CAMERA_3D_WIDE).
 */
export const CAMERA_3D = Object.freeze({
  airfield: Object.freeze({ pitch: 40, bearing: -17 }),
  ramp: Object.freeze({ pitch: 55, bearing: -17 }),
});

/**
 * The tilt of Región and Aproximación in 3D on a screen that opts in (lane M7, 2026-11-28: Panorama opens in Región in
 * 3D with the weather): gentle enough that the 250 NM ring and the 40 NM approach stay in sight, north up over the
 * region and turned as the airport views over the approach. Every other screen keeps them flat.
 */
export const CAMERA_3D_WIDE = Object.freeze({
  region: Object.freeze({ pitch: 35, bearing: 0 }),
  approach: Object.freeze({ pitch: 45, bearing: -17 }),
});

// How the derived stand thresholds sit against the fitted zooms (contracts 2.3).
const THRESHOLD_OFFSET = Object.freeze({ polygons: -0.3, codes: -0.3, threeLine: 0.8 });

// Camera transitions (design A5): a flight above this zoom change, an ease below it.
const FLY_ABOVE_ZOOM_STEPS = 2.5;
const FLY_CURVE = 1.42;
const DURATION_BASE_MS = 600;
const DURATION_PER_ZOOM_MS = 220;
const DURATION_MIN_MS = 600;
const DURATION_MAX_MS = 2600;

const EARTH_RADIUS_M = 6371008.8;
const METRES_PER_NM = 1852;

const toRadians = degrees => (degrees * Math.PI) / 180;
const toDegrees = radians => (radians * 180) / Math.PI;
const isCoordinate = value => typeof value === 'number' && Number.isFinite(value);

/** Great-circle distance in nautical miles. */
export function distanceNm([fromLng, fromLat], [toLng, toLat]) {
  const fromPhi = toRadians(fromLat);
  const toPhi = toRadians(toLat);
  const halfChord = Math.sin(toRadians(toLat - fromLat) / 2) ** 2
    + Math.cos(fromPhi) * Math.cos(toPhi) * Math.sin(toRadians(toLng - fromLng) / 2) ** 2;
  return (2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(halfChord)))) / METRES_PER_NM;
}

/** The point `distance` nautical miles from `origin` on the initial bearing `bearing` (degrees from north). */
export function destinationPoint([lng, lat], bearing, distance) {
  const angle = (distance * METRES_PER_NM) / EARTH_RADIUS_M;
  const theta = toRadians(bearing);
  const phi = toRadians(lat);
  const sinPhi = Math.sin(phi) * Math.cos(angle) + Math.cos(phi) * Math.sin(angle) * Math.cos(theta);
  const lambda = toRadians(lng) + Math.atan2(
    Math.sin(theta) * Math.sin(angle) * Math.cos(phi),
    Math.cos(angle) - Math.sin(phi) * sinPhi,
  );
  return [toDegrees(lambda), toDegrees(Math.asin(sinPhi))];
}

/**
 * The box around a ring of `radiusNm` around `center`: north and south on the centre's meridian, east and west on the
 * meridians the ring touches (the widest longitude of a circle on the sphere is not on the centre's parallel).
 */
export function ringBounds([lng, lat], radiusNm) {
  const angle = (radiusNm * METRES_PER_NM) / EARTH_RADIUS_M;
  const dLat = toDegrees(angle);
  const dLng = toDegrees(Math.asin(Math.min(1, Math.sin(angle) / Math.cos(toRadians(lat)))));
  return [[lng - dLng, lat - dLat], [lng + dLng, lat + dLat]];
}

const isBounds = bounds => Array.isArray(bounds) && bounds.length === 2 && bounds.flat().every(isCoordinate);

/** `bounds` grown by `metres` on every side; the longitude margin holds at the latitude farthest from the equator. */
export function padBounds(bounds, metres) {
  if (!isBounds(bounds)) return null;
  const [[west, south], [east, north]] = bounds;
  const dLat = toDegrees(metres / EARTH_RADIUS_M);
  const farthest = toRadians(Math.max(Math.abs(south), Math.abs(north)));
  const dLng = toDegrees(metres / (EARTH_RADIUS_M * Math.cos(farthest)));
  return [[west - dLng, south - dLat], [east + dLng, north + dLat]];
}

/** The box around every given box; `null` entries are skipped, and `null` comes back when none is left. */
export function unionBounds(...boxes) {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const box of boxes) {
    if (!isBounds(box)) continue;
    west = Math.min(west, box[0][0]);
    south = Math.min(south, box[0][1]);
    east = Math.max(east, box[1][0]);
    north = Math.max(north, box[1][1]);
  }
  return west === Infinity ? null : [[west, south], [east, north]];
}

// Web Mercator, as MapLibre lays it out: the world is 512 px wide at zoom 0.
const MERCATOR_TILE_PX = 512;
const MERCATOR_MAX_LAT = 85.051129;
const mercatorX = lng => (lng + 180) / 360;
const mercatorY = lat => {
  const phi = toRadians(Math.min(Math.max(lat, -MERCATOR_MAX_LAT), MERCATOR_MAX_LAT));
  return (1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2;
};
const latitudeOfY = y => toDegrees(2 * Math.atan(Math.exp(Math.PI * (1 - 2 * y))) - Math.PI / 2);

// How far above the least zoom that keeps the world's centre the world camera sits, so rounding never lets the clamp in.
const WORLD_ZOOM_MARGIN = 0.02;

/**
 * The zoom of the world camera («0 Mundo», M8) in a room (QA of 29 November 2026: at 1920 × 1080 the globe opened on
 * 54.9° W instead of 70.2° W). While the globe still blends from Mercator (a flight from a nearer view), MapLibre keeps
 * a map without world copies inside the world's square: the area the padding leaves (`viewport` minus `padding`, both
 * in px) may not reach past the world's edges, so at zoom 1.7 a room wider than the world (1663 px) moves the centre.
 * This is `zoom` (the camera's) or, when that room needs it, the least zoom at which the world is wide and tall enough
 * round `center` that the clamp leaves it there; `zoom` without a size.
 */
export function worldCameraZoom(zoom, { center = WORLD_CAMERA.center, viewport = null, padding = null } = {}) {
  if (!Number.isFinite(zoom) || !Array.isArray(center) || !center.every(isCoordinate)) return zoom;
  const width = (viewport?.width ?? 0) - (padding?.left ?? 0) - (padding?.right ?? 0);
  const height = (viewport?.height ?? 0) - (padding?.top ?? 0) - (padding?.bottom ?? 0);
  if (!(width > 0) || !(height > 0)) return zoom;
  const x = mercatorX(center[0]);
  const y = mercatorY(center[1]);
  // The world, in px, the room needs on each side of the centre: half the room's width and half its height.
  const worldPx = Math.max(width / (2 * Math.min(x, 1 - x)), height / (2 * Math.min(y, 1 - y)));
  const needed = Math.log2(worldPx / MERCATOR_TILE_PX);
  return Number.isFinite(needed) && needed + WORLD_ZOOM_MARGIN > zoom ? needed + WORLD_ZOOM_MARGIN : zoom;
}

/**
 * The north-up camera that fits `bounds` in Web Mercator inside a `width` × `height` px viewport less `padding`
 * (`{ top, right, bottom, left }`, the map's padding once the camera is applied): `{ center, zoom, bearing: 0, padding }`
 * as MapLibre's cameraForBounds answers with `absolutePadding`, the zoom capped at `maxZoom`. `null` when the box or the
 * room is empty. QA of 2026-11-28 (MON-02, MON-14): while the globe of Monitoreo is drawn, MapLibre 6.16 fits with its
 * vertical-perspective helper, which fits the box to the edges of the viewport around the padded centre and so ignores
 * asymmetric padding; every view it fits is drawn flat (stableGlobeBlend), so the engine fits them in Mercator.
 */
export function mercatorCameraForBounds(bounds, { width, height, padding = {}, maxZoom = Infinity } = {}) {
  if (!isBounds(bounds) || !(width > 0) || !(height > 0)) return null;
  const pad = Object.fromEntries(['top', 'right', 'bottom', 'left']
    .map(side => [side, Math.max(0, Number(padding?.[side]) || 0)]));
  const [[west, south], [east, north]] = bounds;
  const spanX = Math.abs(mercatorX(east) - mercatorX(west)) * MERCATOR_TILE_PX;
  const spanY = Math.abs(mercatorY(south) - mercatorY(north)) * MERCATOR_TILE_PX;
  const roomX = width - pad.left - pad.right;
  const roomY = height - pad.top - pad.bottom;
  if (roomX <= 0 || roomY <= 0) return null;
  const scale = Math.min(spanX > 0 ? roomX / spanX : Infinity, spanY > 0 ? roomY / spanY : Infinity);
  const zoom = Math.min(Number.isFinite(scale) ? Math.log2(scale) : Infinity, maxZoom);
  if (!Number.isFinite(zoom)) return null;
  const center = [(west + east) / 2, latitudeOfY((mercatorY(south) + mercatorY(north)) / 2)];
  return { center, zoom, bearing: 0, padding: pad };
}

/**
 * R4-SEGUIR (2026-11-29): the camera centre that draws `center` (`[lng, lat]`) in the middle of the area `padding`
 * leaves, on a map whose own padding is `mapPadding` (both `{ top, right, bottom, left }` in px), at `zoom` and
 * `bearing`: MapLibre puts a camera's centre in the middle of the map's padding, so the centre moves by half the
 * difference of the two paddings, turned by the bearing, in Web Mercator. `center` itself when they match.
 */
export function centerForPadding(center, { zoom, bearing = 0, padding = null, mapPadding = null } = {}) {
  if (!Array.isArray(center) || !center.every(isCoordinate) || !Number.isFinite(zoom)) return center;
  const side = (pad, key) => Math.max(0, Number(pad?.[key]) || 0);
  const dx = ((side(padding, 'left') - side(mapPadding, 'left')) - (side(padding, 'right') - side(mapPadding, 'right'))) / 2;
  const dy = ((side(padding, 'top') - side(mapPadding, 'top')) - (side(padding, 'bottom') - side(mapPadding, 'bottom'))) / 2;
  if (dx === 0 && dy === 0) return center;
  const turn = toRadians(Number.isFinite(bearing) ? bearing : 0);
  const wx = dx * Math.cos(turn) - dy * Math.sin(turn);
  const wy = dx * Math.sin(turn) + dy * Math.cos(turn);
  const world = MERCATOR_TILE_PX * 2 ** zoom;
  const x = mercatorX(center[0]) - wx / world;
  const y = Math.min(1, Math.max(0, mercatorY(center[1]) - wy / world));
  return [x * 360 - 180, latitudeOfY(y)];
}

/**
 * SEG-02 (2026-11-28): `zone` grown to take in the box `metres` round `point` (`[lng, lat]`, the aircraft «Seguir en 3D»
 * follows): `zone` itself when it is null (everything counts) or without a point, the box alone when `zone` is no box.
 */
export function withFollowedZone(zone, point, metres) {
  if (zone === null || !Array.isArray(point) || !point.every(isCoordinate)) return zone;
  return unionBounds(zone, padBounds([point, point], metres));
}

/** The middle of `bounds` as `[lng, lat]`, or `null` when it is not a box. */
export function boundsCenter(bounds) {
  if (!isBounds(bounds)) return null;
  return [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2];
}

/** Whether `[lng, lat]` lies inside `bounds` (edges included). */
export function isInBounds(point, bounds) {
  if (!Array.isArray(point) || !isBounds(bounds)) return false;
  const [lng, lat] = point;
  return lng >= bounds[0][0] && lng <= bounds[1][0] && lat >= bounds[0][1] && lat <= bounds[1][1];
}

// Stands reach the map in two shapes: the reference catalogue ({ id, terminal, lat, lon }) and the positions of a
// screen ({ id | code, terminal | terminalCode, latitude, longitude, status }).

/** The point of a stand or a flight as `[lng, lat]`, or `null` when it has no finite coordinates. */
export function lngLatOf(item) {
  const lng = item?.longitude ?? item?.lon;
  const lat = item?.latitude ?? item?.lat;
  return isCoordinate(lng) && isCoordinate(lat) ? [lng, lat] : null;
}

export const standCodeOf = stand => String(stand?.code ?? stand?.id ?? '');
export const standTerminalOf = stand => stand?.terminal ?? stand?.terminalCode ?? null;
export const isRetired = stand => stand?.retired === true;

/** The stands that are drawn inside `bounds`: retired stands are never drawn, and no bounds means every stand. */
export function standsInView(stands = [], bounds = null) {
  return (stands ?? []).filter(stand => stand != null && !isRetired(stand)
    && (bounds === null || isInBounds(lngLatOf(stand), bounds)));
}

/** The bounds of the non-retired stand points (of one terminal when given) plus 120 m, or `null` with no point. */
export function standBounds(stands = [], { terminal } = {}) {
  const points = (stands ?? [])
    .filter(stand => !isRetired(stand) && (terminal == null || standTerminalOf(stand) === terminal))
    .map(lngLatOf)
    .filter(Boolean);
  if (points.length === 0) return null;
  const lngs = points.map(([lng]) => lng);
  const lats = points.map(([, lat]) => lat);
  return padBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], STAND_MARGIN_M);
}

/**
 * The bounds of the active stand polygons of an airport layout (of one terminal when given) plus 120 m, or `null`
 * without a layout or a polygon.
 */
export function standPolygonPresetBounds(layout, { terminal } = {}) {
  return layout ? padBounds(standPolygonBounds(layout, { terminal }), STAND_MARGIN_M) : null;
}

/**
 * The airport box plus 300 m: the box of the airport layout (`meta.bbox`), or without one the union of a 1.5 NM ring
 * around the ARP and the stand bounds.
 */
export function airfieldBounds({ stands = [], layout = null } = {}) {
  const box = layoutBounds(layout) ?? unionBounds(ringBounds(PUJ_ARP, FALLBACK_AIRFIELD_RADIUS_NM), standBounds(stands));
  return padBounds(box, AIRFIELD_MARGIN_M);
}

/**
 * The smallest bounds centred on `centre` (`[lng, lat]`) that hold `bounds`, or `bounds` as they are without a centre.
 */
export function centredBounds(bounds, centre) {
  if (!isBounds(bounds) || !Array.isArray(centre) || !isCoordinate(centre[0]) || !isCoordinate(centre[1])) return bounds;
  const [[west, south], [east, north]] = bounds;
  const [lng, lat] = centre;
  const dLng = Math.max(Math.abs(lng - west), Math.abs(east - lng));
  const dLat = Math.max(Math.abs(lat - south), Math.abs(north - lat));
  return [[lng - dLng, lat - dLat], [lng + dLng, lat + dLat]];
}

/**
 * The bounds a map fixed on the airport keeps its camera in (M9): the airfield box (the layout's, else the 1.5 NM ring
 * with the stands) plus 3 km, as MapLibre's `maxBounds` takes them.
 */
export function airportLockBounds({ stands = [], layout = null } = {}) {
  const box = layoutBounds(layout) ?? unionBounds(ringBounds(PUJ_ARP, FALLBACK_AIRFIELD_RADIUS_NM), standBounds(stands));
  return padBounds(box, AIRPORT_LOCK_MARGIN_M);
}

/** The MapLibre options of a map fixed on the airport (M9): `maxBounds` (airportLockBounds) and `minZoom` 13. */
export function airportLockOptions({ stands = [], layout = null } = {}) {
  return { maxBounds: airportLockBounds({ stands, layout }), minZoom: AIRPORT_LOCK_MIN_ZOOM };
}

/**
 * The camera limits of a map fixed on the airport while it follows an aircraft (M9, OccMap `followLimits`): no bounds
 * and the engine's own minimum zoom, so a departure climbing out or an arrival further out than the airfield box plus
 * 3 km stays framed, and zoom 22 at most; the lock of airportLockOptions comes back when following ends.
 */
export function airportFollowLimits() {
  return { maxBounds: null, minZoom: null, maxZoom: AIRPORT_FOLLOW_MAX_ZOOM };
}

const northUp = bounds => ({ bounds, pitch: 0, bearing: 0 });
const boxOf = bounds => bounds.map(corner => [...corner]);

/**
 * What each view frames, 2D and north-up: `{ region, approach, airfield, ramp, terminals: { A, B, FBO } }`, each
 * `{ bounds, pitch: 0, bearing: 0 }`. With an airport layout the airfield is its box plus 300 m, the ramp its active
 * stand polygons plus 120 m and each terminal its own polygons plus 120 m; without one, the stand points frame them
 * (each plus its margin). A terminal without a stand to frame is `null` and falls back to the ramp. `airfieldCentre`
 * (`[lng, lat]`, M9: the ARP on Mapa de posiciones) centres the airfield on that point: its box grows to the smallest
 * one centred there that holds it.
 */
export function presetTargets({ stands = [], layout = null, airfieldCentre = null } = {}) {
  const ramp = standPolygonPresetBounds(layout)
    ?? standBounds(stands)
    ?? padBounds(ringBounds(PUJ_ARP, RAMP_FALLBACK_RADIUS_NM), STAND_MARGIN_M);
  return {
    // M8: the world camera and the framing of the Dominican Republic, for the screens that use them.
    world: { center: [...WORLD_CAMERA.center], zoom: WORLD_CAMERA.zoom, pitch: 0, bearing: 0 },
    rd: northUp(boxOf(RD_BOUNDS)),
    region: northUp(ringBounds(PUJ_ARP, REGION_RADIUS_NM)),
    approach: northUp(ringBounds(PUJ_ARP, APPROACH_RADIUS_NM)),
    airfield: northUp(centredBounds(airfieldBounds({ stands, layout }), airfieldCentre)),
    ramp: northUp(ramp),
    terminals: Object.fromEntries(TERMINALS.map(code => {
      const bounds = layout ? standPolygonPresetBounds(layout, { terminal: code }) : standBounds(stands, { terminal: code });
      return [code, bounds && northUp(bounds)];
    })),
  };
}

const FRAMINGS = Object.freeze([...MAP_VIEWS, RD_FRAMING]);

/**
 * The target of a view (the world and the RD framing of M8 included), the terminal preset when `view` is `ramp` and the
 * terminal has stands. The world's target is a camera (`center`, `zoom`), every other one a box (`bounds`).
 */
export function targetFor(targets, view, terminal = null) {
  if (!targets || !FRAMINGS.includes(view)) return null;
  if (view === 'ramp' && terminal != null) return targets.terminals?.[terminal] ?? targets.ramp;
  return targets[view];
}

/** The middle of a target: the world's centre, else the middle of its box. */
export function targetCenter(target) {
  const center = target?.center;
  return Array.isArray(center) && center.length === 2 && center.every(isCoordinate) ? [...center] : boundsCenter(target?.bounds);
}

/**
 * The zoom at which each view fits the screen: `{ region, approach, airfield, ramp }`, or `null` while any of them
 * cannot be fitted. `cameraForBounds(bounds, { bearing })` is the map's (the caller adds the padding). With `world`
 * (M8) the result also carries the world's zoom: its camera's, raised for the room of `viewport` and `padding` (the
 * map's size and padding) by worldCameraZoom.
 */
export function fitZooms(cameraForBounds, targets, { world = false, viewport = null, padding = null } = {}) {
  if (typeof cameraForBounds !== 'function' || !targets) return null;
  const fits = {};
  for (const view of VIEW_NAMES) {
    const target = targets[view];
    const zoom = target?.bounds ? cameraForBounds(target.bounds, { bearing: target.bearing ?? 0 })?.zoom : undefined;
    if (!Number.isFinite(zoom)) return null;
    fits[view] = zoom;
  }
  if (world) {
    // The world camera's zoom in this room (worldCameraZoom), the one applyView flies to.
    const zoom = worldCameraZoom(targets.world?.zoom, { center: targets.world?.center, viewport, padding });
    if (!Number.isFinite(zoom)) return null;
    fits.world = zoom;
  }
  return fits;
}

// MapLibre's default vertical field of view (6.16: 36.87°), from which the camera's distance to the centre follows.
const MAP_FOV_DEG = 36.87;
// How far below its flat fit a tilted view may go: less than the 0.3 by which the stand polygons and codes start below
// the airfield and ramp fits (THRESHOLD_OFFSET), so a tilted view still draws what it is for.
export const TILT_FIT_MAX_DROP = 0.25;
const radians = degrees => (degrees * Math.PI) / 180;
// The box's corners in Web Mercator through mercatorX and mercatorY above (the same projection mercatorCameraForBounds
// fits with, its latitude clamped as MapLibre's).

/**
 * The zoom at which a box fitted flat at `zoom` (cameraForBounds with the same `bearing` and `padding`) still fits the
 * area in sight once the camera tilts to `pitch` (PAN-08, 29 November 2026: Aeródromo at 40° and Rampa at 55°, turned
 * −17°, ran under the panels and the control column). Under a tilt the near edge of the box, at the bottom of the
 * screen, grows by D / (D − d·sin pitch), D the camera's distance to the centre in pixels: the near corners must still
 * fit the width and the near edge the height. Never above `zoom`, nor more than TILT_FIT_MAX_DROP below `flatZoom`;
 * `zoom` itself flat, or without a size or a box.
 * `flatZoom` is the fit north up (bearing 0) the fits and thresholds are built from (fitZooms, thresholdsFromFits),
 * `zoom` when absent: turning the box costs zoom of its own (0.55 for Aeródromo at 1366 × 768), so the cap is measured
 * from it, and the result may then stand above `zoom` (29 November 2026: Rampa and Aeródromo in 3D still draw the stand
 * codes and polygons).
 * `viewport` is `{ width, height }` in CSS pixels and `padding` `{ top, right, bottom, left }`.
 */
export function tiltedFitZoom(zoom, { bounds, bearing = 0, pitch = 0, viewport, padding, flatZoom } = {}) {
  if (!Number.isFinite(zoom) || !(pitch > 0) || !Array.isArray(bounds) || !(viewport?.width > 0)
    || !(viewport?.height > 0)) return zoom;
  const [[west, south], [east, north]] = bounds;
  const turn = radians(-bearing);
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const corners = [[west, north], [east, north], [east, south], [west, south]]
    .map(([lng, lat]) => [mercatorX(lng), mercatorY(lat)])
    .map(([x, y]) => [x * cos - y * sin, x * sin + y * cos]);
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const worldSize = 512 * 2 ** zoom;
  const halfWidth = ((Math.max(...xs) - Math.min(...xs)) * worldSize) / 2;
  const halfHeight = ((Math.max(...ys) - Math.min(...ys)) * worldSize) / 2;
  const room = side => Math.max(0, Number(padding?.[side]) || 0);
  const roomWidth = (viewport.width - room('left') - room('right')) / 2;
  const roomHeight = (viewport.height - room('top') - room('bottom')) / 2;
  if (!(halfWidth > 0) || !(halfHeight > 0) || !(roomWidth > 0) || !(roomHeight > 0)) return zoom;
  const distance = (viewport.height / 2) / Math.tan(radians(MAP_FOV_DEG) / 2);
  const [tiltCos, tiltSin] = [Math.cos(radians(pitch)), Math.sin(radians(pitch))];
  const byWidth = (roomWidth * distance) / (distance * halfWidth + roomWidth * halfHeight * tiltSin);
  const byHeight = (roomHeight * distance) / (halfHeight * (distance * tiltCos + roomHeight * tiltSin));
  const scale = Math.min(1, byWidth, byHeight);
  const floor = (Number.isFinite(flatZoom) ? flatZoom : zoom) - TILT_FIT_MAX_DROP;
  return scale > 0 ? Math.max(floor, zoom + Math.log2(scale)) : zoom;
}

/** Whether two results of fitZooms are the same. */
export function sameFits(first, second) {
  if (first === second) return true;
  if (!first || !second) return false;
  if (Number.isFinite(first.world) !== Number.isFinite(second.world)) return false;
  return [...VIEW_NAMES, ...(Number.isFinite(first.world) ? [WORLD_VIEW] : [])]
    .every(view => Math.abs(first[view] - second[view]) < 1e-9);
}

/**
 * The zoom thresholds named in layer metadata: stand polygons from the airfield fit − 0.3, codes from the ramp fit
 * − 0.3, three-line labels from the ramp fit + 0.8, and `airfield`, where the airfield of the own dataset takes over
 * from the tiles: half way between the approach and airfield fits, the very boundary presetForZoom draws between those
 * views, so whenever the selector says «Aeródromo» the airfield comes from the dataset. With the region fit too,
 * `approach`: half way between the region and approach fits, where the range rings of Región give way to those of
 * Aproximación (PR M8), again the boundary of the selector. `null` before the fit.
 */
export function thresholdsFromFits(fits) {
  if (!Number.isFinite(fits?.approach) || !Number.isFinite(fits?.airfield) || !Number.isFinite(fits?.ramp)) return null;
  return {
    polygons: fits.airfield + THRESHOLD_OFFSET.polygons,
    codes: fits.ramp + THRESHOLD_OFFSET.codes,
    threeLine: fits.ramp + THRESHOLD_OFFSET.threeLine,
    airfield: (fits.approach + fits.airfield) / 2,
    ...(Number.isFinite(fits.region) ? { approach: (fits.region + fits.approach) / 2 } : {}),
  };
}

// Where the globe of Monitoreo (M8) blends into Mercator against the fits (perf lane of 2026-11-28): Mercator from this
// far below the region fit, so Región and every closer view are drawn flat, and the blend at least this long.
const GLOBE_FLAT_BELOW_REGION = 0.25;
const GLOBE_BLEND_MIN_STEPS = 0.5;

/**
 * The zooms where the globe of a map with the world (M8) blends into Mercator, `{ globe, mercator }`, from the fits:
 * all globe up to the boundary between «Mundo» and «Región» that presetForZoom draws (or earlier, so the blend lasts at
 * least GLOBE_BLEND_MIN_STEPS), all Mercator from GLOBE_FLAT_BELOW_REGION under the region fit. The world's fit stays
 * all globe. `null` without the world's or the region's fit.
 */
export function globeBlendFromFits(fits) {
  if (!Number.isFinite(fits?.world) || !Number.isFinite(fits?.region)) return null;
  const flat = fits.region - GLOBE_FLAT_BELOW_REGION;
  const globe = Math.max(fits.world, Math.min((fits.world + fits.region) / 2, flat - GLOBE_BLEND_MIN_STEPS));
  return { globe, mercator: Math.max(flat, globe + GLOBE_BLEND_MIN_STEPS) };
}

// How far (in zoom steps) a blend may drift from the one of the fits before it is replaced, and how far under the
// region fit a new blend goes flat on top of GLOBE_FLAT_BELOW_REGION, so the panels may take that much from the fits
// without moving it (stableGlobeBlend).
const GLOBE_BLEND_DRIFT = 1;
const GLOBE_BLEND_HEADROOM = 0.5;

/**
 * The blend `current` while it still serves the fits, else a new one, so the globe of Monitoreo (M8) does not move
 * with every inset or resize (review of the perf lane of 2026-11-28): in MapLibre 6.16 a new expression projection
 * rebuilds the projection and reloads every source. `current` serves while it is two finite zooms in order, the
 * world's fit is all globe (`globe` at or above it), the region fit all Mercator (`mercator` at or below
 * GLOBE_FLAT_BELOW_REGION under it) and neither zoom is more than GLOBE_BLEND_DRIFT from the fits' blend
 * (globeBlendFromFits); the same object is returned then. A new blend is the one of the fits with the region fit
 * GLOBE_BLEND_HEADROOM lower, so opening a panel leaves it. `current` (or null) without the world's or the region's fit.
 */
export function stableGlobeBlend(current, fits) {
  const ideal = globeBlendFromFits(fits);
  if (ideal === null) return current ?? null;
  const serves = Number.isFinite(current?.globe) && Number.isFinite(current?.mercator)
    && current.globe < current.mercator
    && current.globe >= fits.world
    && current.mercator <= fits.region - GLOBE_FLAT_BELOW_REGION
    && Math.abs(current.globe - ideal.globe) <= GLOBE_BLEND_DRIFT
    && Math.abs(current.mercator - ideal.mercator) <= GLOBE_BLEND_DRIFT;
  if (serves) return current;
  return globeBlendFromFits({ ...fits, region: Math.max(fits.world, fits.region - GLOBE_BLEND_HEADROOM) });
}

/**
 * The view the camera really shows at `zoom`: each boundary lies half way between two consecutive fitted zooms, so
 * the view selector stays truthful when the user zooms freely. `null` before the fit. With the world's zoom in the fits
 * (M8), a zoom below half way between it and the region fit is the world.
 */
export function presetForZoom(zoom, fits) {
  if (!Number.isFinite(zoom) || !fits) return null;
  const zooms = VIEW_NAMES.map(view => fits[view]);
  if (!zooms.every(Number.isFinite)) return null;
  if (Number.isFinite(fits.world) && zoom < (fits.world + fits.region) / 2) return WORLD_VIEW;
  for (let index = 0; index < VIEW_NAMES.length - 1; index += 1) {
    if (zoom < (zooms[index] + zooms[index + 1]) / 2) return VIEW_NAMES[index];
  }
  return VIEW_NAMES[VIEW_NAMES.length - 1];
}

/**
 * How the camera travels between two zooms: `flyTo` with curve 1.42 above 2.5 zoom steps, `easeTo` below, both with
 * an explicit duration of clamp(600 + 220 × |Δzoom|, 600, 2600) ms. There is no maxDuration (MapLibre turns an
 * over-long flight into a jump) and `essential` is false, so MapLibre makes the move instant under reduced motion.
 */
export function transitionFor(fromZoom, toZoom) {
  const steps = Number.isFinite(fromZoom) && Number.isFinite(toZoom) ? Math.abs(toZoom - fromZoom) : 0;
  const duration = Math.round(Math.min(Math.max(DURATION_BASE_MS + DURATION_PER_ZOOM_MS * steps, DURATION_MIN_MS),
    DURATION_MAX_MS));
  return steps > FLY_ABOVE_ZOOM_STEPS
    ? { method: 'flyTo', duration, curve: FLY_CURVE, essential: false }
    : { method: 'easeTo', duration, essential: false };
}

/**
 * Pitch and bearing of a view: the 3D tilt of airfield and ramp when the mode is 3D, and of region and approach as well
 * with `wide` (CAMERA_3D_WIDE, a screen that opts in); flat and north-up otherwise.
 */
export function cameraAngles(view, pitchMode, { wide = false } = {}) {
  if (pitchMode !== '3d') return { pitch: 0, bearing: 0 };
  let tilt = Object.hasOwn(CAMERA_3D, view) ? CAMERA_3D[view] : null;
  if (tilt === null && wide === true && Object.hasOwn(CAMERA_3D_WIDE, view)) tilt = CAMERA_3D_WIDE[view];
  return tilt ? { ...tilt } : { pitch: 0, bearing: 0 };
}

/**
 * The view Monitoreo opens on: `approach` when the linked flight has a position within 40 NM of the ARP, else `wide`
 * (`region` by default; M8 opens Monitoreo on the RD framing, `rd`).
 */
export function defaultFlightView(flight, { wide = 'region' } = {}) {
  const point = lngLatOf(flight?.position ?? flight);
  return point !== null && distanceNm(point, PUJ_ARP) <= APPROACH_RADIUS_NM ? 'approach' : wide;
}
