// Modelos 3D v2 (PR 5): the low view of the models' parts sheet (tests/visual/lab/map-lab.models.spec.mjs). The camera
// stands beside the aircraft, under its wing, and looks across at it almost level, so the main gear shows between the
// belly and the ground. MapLibre places its camera from the centre it looks at: `{ center, zoom, bearing, pitch }`
// and, with the centre free of the ground (the engine's orbit mode, mapEngine.js setOrbitMode), the centre's
// `elevation` in metres. Here the centre is the aircraft and the camera's eye is `eyeM` over the ground, `distanceM`
// away across the ground: the zoom gives the distance and the elevation puts the eye at its height.

/** MapLibre's vertical field of view (its default, 2·atan(3/4)), in degrees. */
export const MAPLIBRE_FOV_DEG = 36.8699;
const EARTH_CIRCUMFERENCE_M = 40075016.686;
const TILE_PX = 512;
const rad = deg => (deg * Math.PI) / 180;

// MapLibre's camera-to-centre distance in CSS px for a viewport `heightPx` tall.
const centreDistancePx = (heightPx, fovDeg) => (0.5 * heightPx) / Math.tan(rad(fovDeg) / 2);
// Metres per CSS px at `zoom` and `latitude` (Web Mercator, 512 px tiles).
const metresPerPx = (zoom, latitude) => (EARTH_CIRCUMFERENCE_M * Math.cos(rad(latitude))) / (TILE_PX * 2 ** zoom);

/**
 * The camera of the low side view: `{ center, zoom, bearing, pitch, elevation }` for MapLibre's jumpTo, looking at
 * `center` (`[lng, lat]`, the aircraft) on `bearing`, tilted `pitch` degrees (85, the orbit's limit), from `distanceM`
 * across the ground with its eye `eyeM` over it, in a viewport `heightPx` tall.
 */
export function lowSideCamera({ center, bearing, distanceM, eyeM, heightPx, pitch = 85, fovDeg = MAPLIBRE_FOV_DEG }) {
  if (!(distanceM > 0) || !(heightPx > 0) || !(pitch > 0 && pitch < 90)) {
    throw new Error('lowSideCamera: distanceM and heightPx above 0, pitch between 0 and 90');
  }
  // Along the line of sight to the centre, the camera is `distanceM / sin(pitch)` away and `distanceM / tan(pitch)`
  // above the centre.
  const sightM = distanceM / Math.sin(rad(pitch));
  const zoom = Math.log2((centreDistancePx(heightPx, fovDeg) * EARTH_CIRCUMFERENCE_M * Math.cos(rad(center[1])))
    / (TILE_PX * sightM));
  return { center: [...center], zoom, bearing, pitch, elevation: eyeM - distanceM / Math.tan(rad(pitch)) };
}

/** Where a camera of lowSideCamera stands: `{ distanceM, eyeM }` (the ground distance and its eye's height). */
export function lowSideEye({ center, zoom, pitch, elevation }, { heightPx, fovDeg = MAPLIBRE_FOV_DEG }) {
  const sightM = centreDistancePx(heightPx, fovDeg) * metresPerPx(zoom, center[1]);
  return { distanceM: sightM * Math.sin(rad(pitch)), eyeM: elevation + sightM * Math.cos(rad(pitch)) };
}

/**
 * How far above the centre of a viewport `heightPx` tall a point `targetM` over the ground beside the aircraft shows in
 * the low side view, in CSS px. At 85° of tilt the line of sight to the centre runs 5° below the horizon, so the
 * aircraft stands well above the middle of the picture: a cut round it goes up by this much.
 */
export function lowSideOffsetPx({ distanceM, eyeM, targetM, heightPx, pitch = 85, fovDeg = MAPLIBRE_FOV_DEG }) {
  const below = rad(90 - pitch);
  const above = Math.atan2(targetM - eyeM, distanceM);
  return centreDistancePx(heightPx, fovDeg) * Math.tan(below + above);
}
