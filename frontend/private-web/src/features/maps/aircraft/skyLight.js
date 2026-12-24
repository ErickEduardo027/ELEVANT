import { OCC_PALETTE } from '../../occ-ui/occPalette';
import { occSkyTokens } from '../core/mapSky';
import { CIVIL_TWILIGHT_DEG, dayPhase } from '../traffic/solar';
import { linearRgb } from './instancePlan';

// The sky the 3D models reflect (Modelos 3D v2, PR 2): no environment map (no PMREM, no RoomEnvironment, nothing the
// CSP would have to allow), but three bands of radiance the shader reads per pixel along the reflected ray: the zenith,
// the horizon and the ground. Their colours are those of the sky MapLibre draws behind a followed aircraft
// (core/mapSky.js: occSkyTokens of the map's theme and the part of the day), with half their chroma, so a white
// fuselage takes a hint of the sky and never its hue; their radiance follows the sun as the lights do
// (aircraft3dLayer.js: sceneLighting), from the night's to the day's through the civil twilight. The hemisphere light
// still gives the diffuse light: the sky only feeds the specular reflection (three's `radiance`), so nothing is counted
// twice. `three` is a parameter of the factory; the rest is pure.

/**
 * The radiance of the sky's bands in three's units (a white surface lit to its palette colour reflects 1), by day and
 * by night. Tuned with the lights so that the lit side of a livery keeps its palette colour under Neutral tone mapping
 * (aircraft3dLayer.colour.test.js): a horizon brighter than the zenith, as in haze, and a dim ground.
 */
export const SKY_RADIANCE = Object.freeze({
  day: Object.freeze({ zenith: 0.3, horizon: 0.6, ground: 0.2 }),
  night: Object.freeze({ zenith: 0.06, horizon: 0.15, ground: 0.03 }),
});

/** The share of their colour's chroma the sky's bands keep (1 the token's colour, 0 a neutral grey). */
export const SKY_CHROMA = 0.5;

/** The horizon's half width in the reflection, `SKY_BLUR.sharp + roughness²` of the ray's height (sine). */
export const SKY_BLUR = Object.freeze({ sharp: 0.02 });

const finite = value => typeof value === 'number' && Number.isFinite(value);
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function paletteColour(palette, token) {
  if (!Object.hasOwn(palette ?? {}, token)) throw new RangeError(`The palette has no ${token}`);
  return linearRgb(palette[token]);
}

// A token's colour at a radiance: its chromaticity (SKY_CHROMA of it) at that luminance; a black token is grey.
function tinted(colour, radiance) {
  const y = luminance(colour);
  if (!(y > 0)) return [radiance, radiance, radiance];
  return colour.map(value => (1 + (value / y - 1) * SKY_CHROMA) * radiance);
}

/**
 * The sky the models reflect for a sun `{ azimuthDeg, elevationDeg }` (traffic/solar.js: sunPosition; null or anything
 * else, the night's) in the map's `theme` and its `palette` (occ-ui/occPalette.js: the palette of that theme):
 * `{ phase, zenith, horizon, ground }`, each band a linear `[r, g, b]` radiance. The bands wear the colours of
 * core/mapSky.js's sky at the sun's part of the day (dayPhase); their radiance blends from SKY_RADIANCE.night to
 * SKY_RADIANCE.day over the civil twilight, as the lights do.
 */
export function skyUniforms(sun, palette = OCC_PALETTE, { theme = 'dark' } = {}) {
  const known = finite(sun?.azimuthDeg) && finite(sun?.elevationDeg);
  const phase = known ? dayPhase(sun.elevationDeg) : 'night';
  let share = phase === 'day' ? 1 : 0;
  if (phase === 'twilight') share = (sun.elevationDeg - CIVIL_TWILIGHT_DEG) / -CIVIL_TWILIGHT_DEG;
  const tokens = occSkyTokens(theme, phase);
  const band = (token, part) => Object.freeze(tinted(paletteColour(palette, token),
    SKY_RADIANCE.night[part] + (SKY_RADIANCE.day[part] - SKY_RADIANCE.night[part]) * share));
  return Object.freeze({
    phase,
    zenith: band(tokens.sky, 'zenith'),
    horizon: band(tokens.horizon, 'horizon'),
    ground: band(tokens.fog, 'ground'),
  });
}

const smoothstep = (low, high, x) => {
  const t = Math.min(1, Math.max(0, (x - low) / (high - low)));
  return t * t * (3 - 2 * t);
};
const mixed = (from, to, share) => from.map((value, index) => value + (to[index] - value) * share);

/**
 * The radiance of a sky (skyUniforms) toward a unit `direction` of the frame (east, north, up) for a surface of
 * `roughness`: the horizon blends into the zenith above and into the ground below, its edge softened by roughness.
 * The same arithmetic as SKY_GLSL's occSkyRadiance, for the tests.
 */
export function skyRadiance(sky, direction, roughness) {
  const up = Math.min(1, Math.max(-1, direction[2]));
  const width = SKY_BLUR.sharp + roughness * roughness;
  const above = mixed(sky.horizon, sky.zenith, Math.sqrt(Math.max(up, 0)));
  const below = mixed(sky.horizon, sky.ground, Math.sqrt(Math.max(-up, 0)));
  return mixed(below, above, smoothstep(-width, width, up));
}

const f = value => (Number.isInteger(value) ? `${value}.0` : String(value));

/** The GLSL of the sky: its uniforms and occSkyRadiance(direction, roughness), the arithmetic of skyRadiance. */
export const SKY_GLSL = `
uniform vec3 occSkyZenith;
uniform vec3 occSkyHorizon;
uniform vec3 occSkyGround;

vec3 occSkyRadiance(const in vec3 direction, const in float roughness) {
  float up = clamp(direction.z, -1.0, 1.0);
  float width = ${f(SKY_BLUR.sharp)} + roughness * roughness;
  vec3 above = mix(occSkyHorizon, occSkyZenith, sqrt(max(up, 0.0)));
  vec3 below = mix(occSkyHorizon, occSkyGround, sqrt(max(-up, 0.0)));
  return mix(below, above, smoothstep(-width, width, up));
}
`;

/** The uniforms of SKY_GLSL, `{ occSkyZenith, occSkyHorizon, occSkyGround }`, each `{ value }` a three Vector3. */
export function createSkyUniforms(three) {
  return {
    occSkyZenith: { value: new three.Vector3() },
    occSkyHorizon: { value: new three.Vector3() },
    occSkyGround: { value: new three.Vector3() },
  };
}

/** Writes a sky (skyUniforms) into the uniforms of createSkyUniforms. */
export function writeSkyUniforms(uniforms, sky) {
  uniforms.occSkyZenith.value.set(...sky.zenith);
  uniforms.occSkyHorizon.value.set(...sky.horizon);
  uniforms.occSkyGround.value.set(...sky.ground);
}
