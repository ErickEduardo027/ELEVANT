import { OCC_PALETTE, occPaletteFor } from '../../occ-ui/occPalette';
import { CIVIL_TWILIGHT_DEG, dayPhase } from '../traffic/solar';
import { buildDetailedAircraft, nextBlinkInMs } from './aircraftDetail';
import { buildAircraftGeometry, triangleCount, withLiveryZones } from './aircraftGeometry';
import { cabinLightLevel } from './cabinPaint';
import { contactDisc, contactShadowMatrix, contactShadowSize, contactShadowStrength } from './contactShadow';
import { createCodeModels, withCodeModels } from './codeModels';
import { createGltfModels } from './gltfModels';
import { scheduleIdle } from './idleTask';
import { DEFAULT_LIVERY, LIVERY_ZONES } from './liveries';
import {
  SHADOW_LAYERS, SUN_SHADOW, eyeInFrame, eyeInModel, linearRgb, mercatorFrame, penumbraMatrices, poseMatrix, sunShadowMatrix, sunShadowPose, sunShadowStrength,
  trafficShadowPose,
} from './instancePlan';
import { LIVERY_ROWS, SHADING_TIERS, createLiveryTextures, createModelMaterial, createModelUniforms, liveryFont,
  tintLogo } from './liveryMaterial';
import { airframeMaterialKey, buildModelAirframe, createSpinPhases, instancedModelGeometry, lightBits, lightsOfAttitude,
  modelFrame, modelMaterialKey, modelPartsTexture, modelSpins, writeInstanceState,
  writeRegistrationSlots } from './modelAircraft';
import { driversMoving, partsAt } from './attitude';
import { createFlareMaterial, createLightFlares, createLightPools, lightStyle, modelFlareRows, nearestPools,
  posedLight } from './aircraftLights';
import { OCC_TIME_WRAP_S } from './partsTexture';
import { detailLevel, instancedLevel, metresPerPixel, wantsL1 } from './modelLevels';
import { pageModelMemory } from './modelMemory';
import { normalizeRegistration } from './registrationAtlas';
import { skyUniforms, writeSkyUniforms } from './skyLight';
import { createTrafficLabels } from './trafficLabels';
import { createTrafficSprites } from './trafficSprites';
import { AIRCRAFT_TYPES } from './types';

// The 3D aircraft as one MapLibre custom layer (design G1, G3 and G4): three draws the instance plan
// (aircraft/instancePlan.js) on the map's own canvas and WebGL context, in the depth buffer the terminals' extrusions
// share, so a building hides an aircraft behind it.
//
// - Frame: the scene is the local frame of the ARP (x east, y north, z up, in metres); the projection is the map's
//   mainMatrix times the frame's matrix, so no camera moves and the models stand where the 2D layers draw them.
// - One InstancedMesh per type present, each with its own model (aircraft/aircraftGeometry.js) and one white Lambert
//   material shared by all, tinted per instance: a handful of draw calls and no model files (Decision G-1). M9: the
//   tint is per zone of the livery (aircraft/liveries.js: LIVERY_ZONES), the fuselage in three's instanceColor and the
//   belly, fin, engines and wings in instance attributes of their own, chosen by the model's `liveryZone`
//   (patchLiveryShader), so an aircraft wears its airline's colours in the same single draw call.
// - The matrices are copied only when the plan's revision changes; a type that leaves the plan keeps its mesh for
//   five minutes, in case it comes back, and then gives it and its model up.
// - Light: a hemisphere light and a directional light from the sun by day; by night a dim cool ambient and a fixed
//   light from high up, so the models still read; the civil twilight blends the two.
// - Contact shadows (M4, 2026-11-28): a soft ellipse on the ground under each aircraft (contactShadow.js), one
//   InstancedMesh for all, drawn first without depth writes and blended as ground × (1 − darkness × strength), so it
//   only darkens what is under it; the detailed aircraft has its own. The governor's shadows switch takes them away.
// - Models (PR M5, aircraft/modelLevels.js): a type whose aircraft are drawn large enough on screen and that has a 3D
//   model (aircraft/gltfModels.js, read on demand from public/models/aircraft/) draws its L1 model instead of its
//   procedural one, still one InstancedMesh, in each AVIAM aircraft's airline livery (aircraft/liveryMaterial.js; other
//   traffic keeps its plain colour; with the plan's `livery`, M9, every aircraft but the chosen one): the same colours (aircraft/liveries.js: liveryPaint) as the procedural models' zones. Its
//   shadows stay in its procedural model, in a second mesh, so a shadow never costs a model's triangles. The detailed aircraft draws its type's L2 model. Until a model loads, and for a type without one, the procedural model stays.
// - Picking: a ray from the inverse projection through the meshes; a hit names the aircraft, a shadow names nothing.
// - Context loss: MapLibre 6.16 removes its custom layers when it loses the context (its style's destroy() calls
//   onRemove, then the map fires `webglcontextlost`), and the engine adds the layer again once the style is back, so
//   onAdd builds the scene again on the map's context. A worker restart fires the same two events but drops the layer
//   without onRemove: the layer then stops drawing on `webglcontextlost` and builds a new renderer on the map's context
//   on `webglcontextrestored`; its geometries and materials are plain objects the new renderer uploads again. Added
//   again on another context or map, it moves its renderer there.
// - Failure: when three cannot build its renderer on the map's context (in onAdd or on a restored context), the layer
//   warns once, draws and picks nothing and reports itself failed (stats().failed and onFailedChange), so that the map
//   shows its 2D aircraft again (design G4: if 3D fails, 2D); the next onAdd or restored context tries again.
// - Animated traffic (PR M2): an answer with `sprites` (instancePlan.js: planSprites) draws them too, the flat
//   silhouettes, dashed rings and «Demo» plates of aircraft/trafficSprites.js, sized in pixels at the zoom of every frame
//   and picked on the CPU. The map then writes a new answer each frame an aircraft moves. Sprites that cannot be built
//   (no 2D canvas for their atlas) say so once (onSpritesFailedChange) and the map keeps its GeoJSON icons. The answer's
//   `labels` (instancePlan.js: planLabels) are the tags and the chosen aircraft's ring (aircraft/trafficLabels.js), over
//   everything, laid out on the CPU a few times a second and picked there too; built and failed with the sprites.
// - Shaders (HOTFIX-3D, 2026-11-28): three compiles a material's program on its first draw and, to read its uniforms,
//   waits for the driver to finish it: on the owner's laptop «Seguir en 3D» froze the page long enough for Chrome's
//   «La página no responde». So nothing is drawn with a program that is not ready. The layer compiles in the background
//   with three's compileAsync (KHR_parallel_shader_compile): at onAdd, in idle time, the programs of the instanced
//   models, the contact shadows, the drop lines and a detailed aircraft (WARM_TYPE); a loaded L1 or L2 model before it
//   replaces the procedural one (the procedural model draws until then); the sprites and the tags, and any other
//   object, before their first draw (they wait on a layer the camera does not see, WAITING_LAYER). The materials are
//   made once and shared (by type and level, by part and colour) until onRemove, so following another aircraft or a
//   change of level makes no new program, and outside development and the tests three no longer reads every program's
//   log (debug.checkShaderErrors). compile() only creates and links programs: it changes none of the GL state MapLibre
//   or three's resetState() rely on.
// - Warm-up of the types on screen (QA-SEGUIR3D, 2026-11-29, SEG-05): the answer may name `warm`, the types the map may
//   soon follow or show up close (the chosen aircraft's first: core/aircraft3d.js, warmTypesOf). When the page is idle
//   or shortly after (aircraft/idleTask.js),
//   one step per idle callback, the layer reads their L2 and L1 models, makes them (the livery frame of each, the
//   probes) and compiles them, so that «Seguir en 3D» finds its model loaded and its programs ready instead of building
//   and compiling them on the click. A compiled program is then used once in idle time (its uniforms and attributes
//   read: what three does at its first draw, and waits there for the driver), and the livery textures are uploaded to
//   the GPU (initTexture) at the start of a frame, one per frame, where the GL state is the layer's to change.
//
// `three` is a parameter (aircraft/aircraft3dChunk.js: THREE_PARTS), so this module imports neither three nor
// maplibre-gl. It names three's renderer, so only the 3D chunk may import it (scripts/verify-map-chunks.mjs).

// The zones besides the fuselage, each an instance attribute of the model: `instanceBelly`, `instanceTail`…
const EXTRA_ZONES = Object.freeze(LIVERY_ZONES.filter(zone => zone !== 'fuselage'));
const zoneAttribute = zone => `instance${zone[0].toUpperCase()}${zone.slice(1)}`;

/** The instance attributes of the zones of a livery besides the fuselage (three's instanceColor), in LIVERY_ZONES order. */
export const LIVERY_ZONE_ATTRIBUTES = Object.freeze(EXTRA_ZONES.map(zoneAttribute));

// The vertex colour of a zone: liveryZone < 0.5 the fuselage, < 1.5 the belly, … the last zone otherwise.
const ZONE_COLOURS = ['instanceColor.rgb', ...LIVERY_ZONE_ATTRIBUTES];
const ZONE_CHOICE = ZONE_COLOURS.slice(0, -1).map((name, index) => `liveryZone < ${index + 0.5} ? ${name} : `).join('')
  + ZONE_COLOURS.at(-1);
const LIVERY_PARS_VERTEX = ['#include <color_pars_vertex>', 'attribute float liveryZone;',
  ...LIVERY_ZONE_ATTRIBUTES.map(name => `attribute vec3 ${name};`)].join('\n');
const LIVERY_COLOR_VERTEX = ['#include <color_vertex>', '#ifdef USE_INSTANCING_COLOR', `  vColor.rgb = ${ZONE_CHOICE};`,
  '#endif'].join('\n');

/**
 * Modelos 3D v2 (PR 2): an instance of the traffic is a shadow when the length of the up row of its 3 × 3 matrix is
 * less than this share of its east row's. A shadow is its aircraft's pose cast on the ground (instancePlan.js:
 * sunShadowPose), its heights SUN_SHADOW.depthShare (a hundredth) of the aircraft's, and its east row no shorter than
 * the aircraft's; an aircraft's rows are as long as each other (a rotation and one scale).
 */
export const SHADOW_INSTANCE_UP_SHARE = 0.1;

/** Whether the instance matrix in `elements` from `offset` (column-major) is a shadow's (SHADOW_INSTANCE_UP_SHARE). */
export function isShadowInstance(elements, offset = 0) {
  const up = elements[offset + 2] ** 2 + elements[offset + 6] ** 2 + elements[offset + 10] ** 2;
  const east = elements[offset] ** 2 + elements[offset + 4] ** 2 + elements[offset + 8] ** 2;
  return up < SHADOW_INSTANCE_UP_SHARE ** 2 * east;
}

// three turns the normals by the instance matrix (defaultnormal_vertex: «shear transforms are not supported»), so the
// sun's shear of a shadow turned its normals away from the light (a black shadow) and some toward it (lit triangles).
// A shadow's normal is up instead, the light of the flat vertical shadow of before: the same program, no draw call more.
const SHADOW_NORMAL_VERTEX = ['#include <defaultnormal_vertex>', '#ifdef USE_INSTANCING',
  '  vec3 occUpRow = vec3( instanceMatrix[ 0 ].z, instanceMatrix[ 1 ].z, instanceMatrix[ 2 ].z );',
  '  vec3 occEastRow = vec3( instanceMatrix[ 0 ].x, instanceMatrix[ 1 ].x, instanceMatrix[ 2 ].x );',
  `  if ( dot( occUpRow, occUpRow ) < ${(SHADOW_INSTANCE_UP_SHARE ** 2).toFixed(4)} * dot( occEastRow, occEastRow ) ) {`,
  '    transformedNormal = normalMatrix * vec3( 0.0, 0.0, 1.0 );', '  }', '#endif'].join('\n');

/**
 * The instanced models' material reads the livery (M9): `shader` (three's onBeforeCompile argument) gets the
 * `liveryZone` vertex attribute and the instance attributes of LIVERY_ZONE_ATTRIBUTES, and its vertex colour is the
 * instance colour of the vertex's zone (0 the fuselage, instanceColor). Modelos 3D v2 (PR 2): a shadow's instance
 * (isShadowInstance) has its normal up (SHADOW_NORMAL_VERTEX). A shader without three's colour or normal chunks throws,
 * so an upgrade of three that renames them fails the tests, not the map. Answers the shader.
 */
export function patchLiveryShader(shader) {
  const source = shader?.vertexShader;
  if (typeof source !== 'string' || !source.includes('#include <color_pars_vertex>')
    || !source.includes('#include <color_vertex>')) {
    throw new Error('The 3D aircraft shader has no colour chunks to paint the livery with');
  }
  if (!source.includes('#include <defaultnormal_vertex>')) {
    throw new Error('The 3D aircraft shader has no normal chunk to light the shadows with');
  }
  shader.vertexShader = source.replace('#include <color_pars_vertex>', LIVERY_PARS_VERTEX)
    .replace('#include <color_vertex>', LIVERY_COLOR_VERTEX)
    .replace('#include <defaultnormal_vertex>', SHADOW_NORMAL_VERTEX);
  return shader;
}

/** The id of the layer in the map's style. */
export const AIRCRAFT_3D_LAYER_ID = 'occ-aircraft-3d';

/** How long a type's mesh outlives its last aircraft before it is disposed with its model. */
export const UNUSED_MESH_MS = 300_000;

/**
 * The size floor of the traffic's models (PR M7): at a far zoom an aircraft of the traffic is drawn at least
 * `minModelPx` CSS pixels long, as its 2D symbol is never a speck, and at most MAX_MODEL_SCALE times its size; an
 * aircraft on its stand keeps the stand's scale (instancePlan.js: floorLengths). The floor follows the zoom of every
 * frame, so a zoom never makes a model jump at its end.
 */
export const MAX_MODEL_SCALE = 4;
// The equator in metres over the 512 px of a MapLibre world at zoom 0.
const METRES_PER_PIXEL_Z0 = 40_075_016.686 / 512;
// A floor that moved less than this share is not written again.
const FLOOR_STEP = 0.01;
// Modelos 3D v2 (PR 4): a spin at or under this share of its speed is still (its last steps of a spool-down).
const SPIN_STILL = 1e-3;

/** How far the sun moves, in degrees, before the lights are set again. */
export const SUN_STEP_DEG = 0.25;

// The colours and strengths of the light (three's physical units: a Lambert surface facing a light of intensity π
// at full albedo is fully lit). By day: a white sky over a grey ground and a white sun. By night: a dim slate sky and
// a slate light from high up in the south-south-east, behind the cameras of the airfield and ramp views (bearing −17°),
// so the faces they see are lit. Both are the palette's cool greys, never its cyan: the models keep their greys, and
// the chosen aircraft its cyan, day and night. Modelos 3D v2 (PR 2): the night's light a little stronger (1.9 → 2.0),
// so that under Neutral tone mapping, with the sky's reflection (aircraft/skyLight.js), the sunlit side of a PBR livery
// keeps its palette colour by day and the night's look of before (CIEDE2000 under 6, aircraft3dLayer.colour.test.js),
// while the Lambert models, out of the tone mapping, move less than 2. The sun stays at 2.1 by day: at 2.2 the Lambert
// level (a modest GPU's, SwiftShader's), which nothing compresses, burnt the top of a white fuselage to full white in
// almost twice as many pixels as before.
export const DAY_LIGHT = Object.freeze({ sky: '--occ-primary-hover', ground: '--occ-line-strong', hemisphere: 1.1,
  sun: '--occ-primary-hover', directional: 2.1 });
export const NIGHT_LIGHT = Object.freeze({ sky: '--occ-line-strong', ground: '--occ-line', hemisphere: 1.7,
  overhead: '--occ-muted', directional: 2, azimuthDeg: 163, elevationDeg: 65 });
// A sun on the horizon still lights from a little above it, never from below the ground. Under it the shadows fall
// straight down again (instancePlan.js: SUN_SHADOW.nightBelowDeg, the same 3°).
const LOWEST_SUN_DEG = SUN_SHADOW.nightBelowDeg;
const DROP_LINE_TOKEN = '--occ-line-strong';
// Every colour the layer reads from its palette, checked when the layer is made.
const PALETTE_TOKENS = Object.freeze([DAY_LIGHT.sky, DAY_LIGHT.ground, DAY_LIGHT.sun, NIGHT_LIGHT.sky, NIGHT_LIGHT.ground,
  NIGHT_LIGHT.overhead, DROP_LINE_TOKEN]);
const MIN_LINE_VERTICES = 64;
const EMPTY_PLAN = new Map();
const NO_FLOATS = new Float32Array(0);
const CONTACT_MESH_NAME = 'contact-shadows';
const NO_IDS = Object.freeze([]);

// The detailed aircraft (CN-30): its propellers turn at this speed while it moves or its beacon is on, and its ground
// shadow is a dark veil of its instanced model. Modelos 3D v2 (PR 2): the veil is cast along the sun
// (instancePlan.js: sunShadowMatrix), lightens as the aircraft climbs (sunShadowStrength), and is drawn in two passes
// of the same geometry, depth first (`depthOrder`, no colour) and then colour where the depth is the one just written
// (`colourOrder`, three's EqualDepth, no depth), so each pixel is darkened once however many triangles overlap there.
// Its contact shadow draws before both (`contactOrder`): the depth pass would hide it, two centimetres lower.
const PROPELLER_RPM = 1200;
// 27 December 2026 (the owner: shadows and lights in the background): lighter (it was 0.42), and with a penumbra: it is
// cast SHADOW_LAYERS times from suns a little apart (instancePlan.js: penumbraMatrices), so its edge is soft and the
// softer the higher the part that casts it, as a real one. `opacity` is that of all the layers together, where they all
// fall. Each layer is a depth pass and a colour pass, a centimetre over the one before.
export const DETAIL_SHADOW = Object.freeze({ colour: '#0b0f14', opacity: 0.1, depthOrder: -3, colourOrder: -2.99,
  contactOrder: -4, layerStep: 0.02 });
/** The opacity of each of `layers` veils that together darken as one of `opacity`. */
export const layerOpacity = (opacity, layers) => 1 - (1 - opacity) ** (1 / layers);

/** The type of the detailed aircraft whose programs the layer compiles at onAdd (HOTFIX-3D): Copa's 737-800. */
export const WARM_TYPE = 'B738';

/**
 * SEG-05: at most this many types of the answer's `warm` are read and compiled ahead. 27 December 2026: the L1 of all
 * of them first, what any map shows, and only then the L2 of the first WARM_HEROES_MAX, the likeliest to be followed.
 */
export const WARM_TYPES_MAX = 8;
export const WARM_HEROES_MAX = 4;
const WARM_LEVELS = Object.freeze(['l1', 'l2']);
const NO_WARM = Object.freeze([]);

/** The layer of three's camera layers on which an object waits, undrawn, for its programs (HOTFIX-3D). */
export const WAITING_LAYER = 31;
const DRAWN_LAYER = 0;
const PARALLEL_COMPILE = 'KHR_parallel_shader_compile';
/** What a layer that has drawn nothing yet answers from drawnNow() (HOTFIX-3D). */
export const NOTHING_DRAWN = Object.freeze({ detail: null, keys: Object.freeze(new Set()), animated: false });

// Whether two answers of drawnNow() say the same.
function sameDrawn(a, b) {
  if (a.detail !== b.detail || a.animated !== b.animated || a.keys.size !== b.keys.size) return false;
  for (const key of a.keys) if (!b.keys.has(key)) return false;
  return true;
}

// The value of NODE_ENV (Next inlines it in the browser's bundle), or undefined where there is none.
function nodeEnv() {
  try {
    return process.env.NODE_ENV;
  } catch {
    return undefined;
  }
}

/**
 * Whether three checks every program's compilation (debug.checkShaderErrors) under `env` (NODE_ENV): only in
 * development and in the tests, so a broken shader still says so there; in production reading the logs would make the
 * page wait for every program (HOTFIX-3D).
 */
export function shaderErrorChecks(env = nodeEnv()) {
  return env === 'development' || env === 'test';
}

// A task for when the page is idle (requestIdleCallback, else a timer): answers its cancel.

// The materials of an object and its children, once each.
function materialsOf(object) {
  const found = new Set();
  object.traverse(node => {
    if (!node.material) return;
    for (const item of Array.isArray(node.material) ? node.material : [node.material]) found.add(item);
  });
  return [...found];
}

// A canvas for the detailed aircraft's textures where the page has a document; none in Node.
const documentCanvas = (width, height) => {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

// A licensed logo of a livery (aircraft/liveries.js: logoTexture), from the application's own origin only. SEG-05: a
// raster logo is decoded off the main thread (createImageBitmap); an SVG, which createImageBitmap does not take, by the
// browser's own decode() before it is drawn, so that drawing it on the fin decodes nothing.
const sameOrigin = url => typeof url === 'string' && url.startsWith('/') && !url.startsWith('//');

function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      const decoded = typeof image.decode === 'function' ? image.decode() : null;
      Promise.resolve(decoded).then(() => resolve(image), () => resolve(image));
    };
    image.onerror = () => reject(new Error(`The livery logo ${url} did not load.`));
    image.src = url;
  });
}

/**
 * SEG-05: a logo of the application's own origin (`url`), decoded where possible off the main thread: an ImageBitmap
 * for a raster image (fetch, then createImageBitmap), else an HTMLImageElement decoded by decode(). For tests.
 */
export function loadSameOriginImage(url) {
  if (!sameOrigin(url)) return Promise.reject(new Error('A livery logo is a path of the application.'));
  const raster = !/\.svgz?(?:[?#]|$)/i.test(url);
  if (raster && typeof globalThis.createImageBitmap === 'function' && typeof globalThis.fetch === 'function') {
    return globalThis.fetch(url, { credentials: 'same-origin' })
      .then(response => {
        if (!response?.ok) throw new Error(`The livery logo ${url} answered ${response?.status ?? 'nothing'}.`);
        return response.blob();
      })
      .then(blob => globalThis.createImageBitmap(blob));
  }
  if (typeof Image !== 'function') return Promise.reject(new Error('A livery logo needs a page to load in.'));
  return loadImageElement(url);
}

const toRadians = degrees => (degrees * Math.PI) / 180;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const isSun = sun => finite(sun?.azimuthDeg) && finite(sun?.elevationDeg);
const nextPowerOfTwo = value => 2 ** Math.ceil(Math.log2(Math.max(1, value)));
const mix = (from, to, share) => from.map((value, index) => value + (to[index] - value) * share);

/** The unit vector toward a direction of the sky (azimuth from north, clockwise), in east, north and up. */
function skyDirection({ azimuthDeg, elevationDeg }) {
  const azimuth = toRadians(azimuthDeg);
  const elevation = toRadians(elevationDeg);
  return [Math.sin(azimuth) * Math.cos(elevation), Math.cos(azimuth) * Math.cos(elevation), Math.sin(elevation)];
}

function normalized(vector) {
  const length = Math.hypot(...vector);
  return length > 0 ? vector.map(value => value / length) : [0, 0, 1];
}

function paletteColour(palette, token) {
  if (!Object.hasOwn(palette ?? {}, token)) throw new RangeError(`The palette has no ${token}`);
  return linearRgb(palette[token]);
}

const frozenLighting = ({ phase, hemisphere, directional }) => Object.freeze({
  phase,
  hemisphere: Object.freeze({ skyColor: Object.freeze([...hemisphere.skyColor]),
    groundColor: Object.freeze([...hemisphere.groundColor]), intensity: hemisphere.intensity }),
  directional: Object.freeze({ direction: Object.freeze([...directional.direction]),
    color: Object.freeze([...directional.color]), intensity: directional.intensity }),
});

/**
 * The light of the scene for a sun `{ azimuthDeg, elevationDeg }` (traffic/solar.js: sunPosition at the ARP):
 * `{ phase, hemisphere: { skyColor, groundColor, intensity }, directional: { direction, color, intensity } }`, colours
 * as linear `[r, g, b]` from `palette` (the OCC palette) and `direction` the unit vector toward the light in east,
 * north and up. By day (phase `'day'`) the directional light comes from the sun, `(sin A cos e, cos A cos e, sin e)`,
 * and never from below LOWEST_SUN_DEG; at night a dim cool ambient and a fixed light from high up; in the civil
 * twilight (`'twilight'`, 0° to −6°) the two blend with the sun's height. Without a sun, the night's light.
 */
export function sceneLighting(sun, palette = OCC_PALETTE) {
  const night = {
    phase: 'night',
    hemisphere: {
      skyColor: paletteColour(palette, NIGHT_LIGHT.sky),
      groundColor: paletteColour(palette, NIGHT_LIGHT.ground),
      intensity: NIGHT_LIGHT.hemisphere,
    },
    directional: {
      direction: skyDirection(NIGHT_LIGHT),
      color: paletteColour(palette, NIGHT_LIGHT.overhead),
      intensity: NIGHT_LIGHT.directional,
    },
  };
  if (!isSun(sun)) return frozenLighting(night);
  const phase = dayPhase(sun.elevationDeg);
  if (phase === 'night') return frozenLighting(night);
  const day = {
    phase: 'day',
    hemisphere: {
      skyColor: paletteColour(palette, DAY_LIGHT.sky),
      groundColor: paletteColour(palette, DAY_LIGHT.ground),
      intensity: DAY_LIGHT.hemisphere,
    },
    directional: {
      direction: skyDirection({ azimuthDeg: sun.azimuthDeg, elevationDeg: Math.max(sun.elevationDeg, LOWEST_SUN_DEG) }),
      color: paletteColour(palette, DAY_LIGHT.sun),
      intensity: DAY_LIGHT.directional,
    },
  };
  if (phase === 'day') return frozenLighting(day);
  // 0 at the end of the civil twilight, 1 with the sun on the horizon.
  const share = (sun.elevationDeg - CIVIL_TWILIGHT_DEG) / -CIVIL_TWILIGHT_DEG;
  return frozenLighting({
    phase: 'twilight',
    hemisphere: {
      skyColor: mix(night.hemisphere.skyColor, day.hemisphere.skyColor, share),
      groundColor: mix(night.hemisphere.groundColor, day.hemisphere.groundColor, share),
      intensity: night.hemisphere.intensity + (day.hemisphere.intensity - night.hemisphere.intensity) * share,
    },
    directional: {
      direction: normalized(mix(night.directional.direction, day.directional.direction, share)),
      color: mix(night.directional.color, day.directional.color, share),
      intensity: night.directional.intensity + (day.directional.intensity - night.directional.intensity) * share,
    },
  });
}

// Whether two directions of the sun (unit vectors, or null when there is none) are within SUN_STEP_DEG.
function sameSun(a, b) {
  if (a === null || b === null) return a === b;
  const cosine = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return cosine >= Math.cos(toRadians(SUN_STEP_DEG));
}

/**
 * The 3D aircraft layer (design G1): a MapLibre CustomLayerInterface `{ id, type: 'custom', renderingMode: '3d',
 * onAdd, render, onRemove, pick, setQuality, stats }`.
 * - `three`: the parts of three (aircraft/aircraft3dChunk.js: THREE_PARTS); `originLngLat`: the ARP;
 * - `getInstances()` → `{ revision, plan }`, the plan of instancePlan.js: its matrices are copied when `revision`
 *   changes (compared with Object.is), never otherwise;
 * - `getSun()` → `{ azimuthDeg, elevationDeg }` at the ARP, or null; `palette`: the OCC palette;
 * - `minModelPx` (PR M7): the size floor of the traffic's models in CSS pixels (MAX_MODEL_SCALE), 0 for none;
 * - `onFailedChange(failed)` hears every change of `stats().failed`, after the lifecycle call that made it, so that a
 *   map that hides its 2D aircraft under the 3D ones shows them again while the layer has failed;
 * - QA 2026-11-28: `onTagBoxes(boxes)` hears, after the frame, the boxes of the tags each time they are laid out
 *   (aircraft/trafficLabels.js: boxes), and `[]` once they are gone, so the map's words under them give way;
 * - PR M2: `getInstances()` may also answer `sprites` (planSprites), drawn over the models; `theme` colours the atlas's
 *   «Demo» plate and `onSpritesFailedChange(failed)` hears when the sprites cannot be built;
 * - `createRenderer({ canvas, context })`, `buildGeometry(three, spec)`, `createModels(onLoad)` (aircraft/gltfModels.js:
 *   createGltfModels, or null for none) and `now()` (milliseconds, monotonic) are for tests;
 * - HOTFIX-3D: `checkShaderErrors` is three's debug.checkShaderErrors (shaderErrorChecks: only in development and the
 *   tests) and `idle(task)` runs the warm-up of the programs when the page is idle, answering its cancel;
 *   `drawnNow()` → `{ detail, keys, animated }` says what the last frame really drew, so that only that takes the place
 *   of the 2D symbols: the key of the detailed aircraft drawn (or null), the keys of the plan whose meshes were drawn,
 *   and whether the animated frame was drawn whole (its sprites, tags, meshes and detailed aircraft); NOTHING_DRAWN
 *   before the first frame, after onRemove and while the context is lost. `onDrawnChange()` hears every change of it,
 *   after the frame (or the loss) that made it, so the map writes its traffic again.
 *
 * `pick({ x, y })` (CSS pixels from the canvas's top-left corner) answers `{ kind: 'aircraft', id }` with the plan's id
 * of the aircraft under the pointer, or `null` when the ray meets no aircraft (a shadow is no aircraft), before the
 * first frame, while the context is lost and while the layer has failed: the map then picks in 2D.
 * `setQuality({ shadows, dropLines, detail, shading })` lets the frame loop's governor lighten the scene without
 * switching it off; `detail` 'l1' (ANTICONGELAMIENTO-3D, the 3D watchdog) draws the detailed aircraft with its type's
 * L1 model once that is ready, the L2 one kept hidden for the step back (and 'l2' swaps them again without building
 * either); `shading` (Modelos 3D v2) 'lambert' or 'pbr' moves the models to that tier once all of them have its programs
 * ready, and the models' warm-up compiles PBR only while it is wanted (Lambert always).
 * `stats()` → `{ meshes, instances, contacts, triangles, drawCalls, lost, failed, shading, castShadows }` (`castShadows`,
 * Modelos 3D v2 PR 2: `{ elevationDeg }`, the sun's elevation the shadows are cast from, null when they fall straight
 * down; the detailed aircraft's shadow counts two draw calls, its two passes) (and `programs`, three's programs,
 * with a renderer that counts them, HOTFIX-3D; `sprites`, `spritesFailed`
 * once the animated traffic asked for sprites, PR M2; `registrationSlots`, the cells of the registration atlas lent,
 * once it exists, Modelos 3D v2 PR 3; `heroTriangles`, `parts`, `pools` and `flares`, Modelos 3D v2 PR 4: the hero
 * model's triangles, the moving parts of the models drawn, the pools of light and the flares of the models' own lights;
 * `setPartsOverride(override)` forces the parts and lights for the laboratory): the meshes held, the instances and triangles drawn, the contact
 * shadows drawn (M4), the draw calls of the scene, whether the context is lost and whether the layer has failed. It has
 * failed while
 * it is on a map whose context works and three could not build its renderer on that context, so it draws nothing; it
 * has not failed before onAdd, after onRemove or while the context is lost, when nothing draws, 2D included.
 */
export function createAircraft3dLayer({
  three, originLngLat, getInstances, palette = OCC_PALETTE, getSun = () => null, onFailedChange, minModelPx = 0,
  createRenderer = ({ canvas, context }) => new three.WebGLRenderer({ canvas, context, antialias: true }),
  buildGeometry = buildAircraftGeometry, now = () => performance.now(), buildDetail = buildDetailedAircraft,
  createCanvas = documentCanvas, loadImage = loadSameOriginImage, theme = 'dark', onSpritesFailedChange,
  createSprites = createTrafficSprites, createLabels = createTrafficLabels,
  pixelRatio = () => globalThis.devicePixelRatio ?? 1, fonts = globalThis.document?.fonts ?? null,
  createModels = onLoad => (typeof three?.GLTFLoader === 'function'
    ? withCodeModels(createGltfModels({ three, onLoad, memory: pageModelMemory }), createCodeModels({ three, onLoad })) : null),
  checkShaderErrors = shaderErrorChecks(), idle = scheduleIdle, onDrawnChange, onTagBoxes,
} = {}) {
  if (three == null) throw new TypeError('The 3D aircraft layer needs the parts of three');
  if (typeof getInstances !== 'function') throw new TypeError('The 3D aircraft layer needs getInstances()');
  const frameMatrix = new three.Matrix4().fromArray(mercatorFrame(originLngLat).matrix);
  const originCos = Math.cos((originLngLat[1] * Math.PI) / 180);
  PALETTE_TOKENS.forEach(token => paletteColour(palette, token));
  const dropLineColour = paletteColour(palette, DROP_LINE_TOKEN);

  const projection = new three.Matrix4();
  const raycaster = new three.Raycaster();
  const near = new three.Vector3();
  const far = new three.Vector3();
  // `detail` (ANTICONGELAMIENTO-3D): the level the detailed aircraft wants, its type's 'l2' model or, lightened by the
  // 3D watchdog, its 'l1' one. `shading` (Modelos 3D v2): the tier the models want, 'pbr' or, lightened, 'lambert'.
  const quality = { shadows: true, dropLines: true, detail: 'l2', shading: 'pbr' };
  // The tier the models are drawn in: the one wanted once all of them have its programs ready (syncShading).
  let appliedShading = 'pbr';
  // The eye and the sky every model material reads (liveryMaterial.js: createModelUniforms), and the palette of the
  // map's theme the sky is tinted from.
  const modelUniforms = createModelUniforms(three);
  const skyPalette = occPaletteFor(theme);
  // key → { geometry, triangles, mesh, capacity, aircraftCount, instances, ids, idleSince }
  const meshes = new Map();

  let scene = null;
  let camera = null;
  let material = null;
  let hemisphere = null;
  let sunLight = null;
  let lines = null;
  let lineMaterial = null;
  let map = null;
  let context = null;
  let renderer = null;
  let listening = null;
  let removed = true;
  let lost = false;
  let rebuild = false;
  let drawn = false;
  let copied = false;
  let revision;
  let appliedSun;
  let warned = false;
  let failed = false;
  // The floor in metres the matrices were last written with (0: none).
  let floorM = 0;
  // Modelos 3D v2 (PR 2): the projection of the shadows (instancePlan.js: sunShadowMatrix) for the sun applied, and the
  // elevation it casts from (null: straight down, at night or without a sun).
  let castShadow = sunShadowMatrix(null);
  let castElevationDeg = null;
  let castPenumbra = penumbraMatrices(null);
  // Modelos 3D v2 (PR 3): the registration atlas the cells were last lent from and the detailed aircraft's
  // registration then (syncRegistrations).
  let registrationAtlas = null;
  let registrationHero = null;
  // CN-30: the detailed aircraft, in a scene of its own drawn in the local frame of its own position (so it stands
  // exactly at any distance from the ARP): `{ key, model, shadow, idleSince }`, its lights, its camera and the timer of
  // the next blink of its lights.
  let detailScene = null;
  let detailCamera = null;
  let detailHemisphere = null;
  let detailSun = null;
  let detailHeld = null;
  // ANTICONGELAMIENTO-3D: the same aircraft's model at the level it last left (hidden), so the watchdog's step back up
  // to L2, or down again, swaps two models already made and compiled instead of building one at the step.
  let detailSpare = null;
  let detailDrawn = null;
  let blinkTimer = null;
  let night = true;
  // Modelos 3D v2 (PR 4): the spinning parts' phase offsets per aircraft, the map's clock of the parts (occTime), the
  // drivers and lights the laboratory forces (setPartsOverride), the flares of the L1 models' own lights and the pools
  // of light of their lamps by night (aircraftLights.js), and whether a spinning part was drawn (the map draws again).
  const spinPhases = createSpinPhases();
  let clockS = 0;
  let partsOverride = null;
  let l1Flares = null;
  let heroPools = null;
  let spinningDrawn = false;
  let frameEye = null;
  let viewportHeight = 900;
  const logos = new Map();
  // M4: the contact shadows of the traffic, in a group of their own (so the scene's direct meshes stay the types'):
  // their disc, material and mesh, the matrices as planned, the floor lengths and how many there are.
  let contactGroup = null;
  let contactGeometry = null;
  let contactMaterial = null;
  let contactMesh = null;
  let contactCapacity = 0;
  let contactCount = 0;
  let contactBase = NO_FLOATS;
  let contactFloors = NO_FLOATS;
  // PR M2: the sprites of the animated traffic, built at their first answer; whether they could not be.
  let sprites = null;
  let spritesFailed = false;
  // PR M2: the tags and the chosen aircraft's ring of the animated traffic, built with the sprites.
  let labels = null;
  // Whether the map was last told of tags on screen (onTagBoxes), so their removal tells it there are none.
  let toldTags = false;
  // PR M5: the types' 3D models, read on demand, and the textures every livery material shares (made on first use).
  const models = createModels(() => {
    copied = false;
    if (!removed) map?.triggerRepaint();
    // SEG-05: a model of a type to warm has loaded: it is made and compiled when the page is idle.
    scheduleModelWarm();
  });
  let liveryTextures = null;
  // HOTFIX-3D: the materials every model of the layer shares (key → material), kept until onRemove so that three keeps
  // their programs; the materials whose programs are ready on the current renderer, the objects compiling on it, the
  // loaded models whose airframe compiled on it, the probes that compile a loaded model before it draws, and the
  // objects of the warm-up at onAdd with its cancel.
  const shared = new Map();
  let compiled = new WeakSet();
  let compiling = new Set();
  let readyAirframes = new Set();
  const probes = new Map();
  let warmed = null;
  let cancelWarm = null;
  let compileWarned = false;
  // SEG-05 (QA-SEGUIR3D, 2026-11-29): the types to warm (the answer's `warm`, as last read), the models of them made
  // and compiled on the current renderer (`${code}:${level}`), those whose probe compiles now, the step waiting for an
  // idle callback, the programs compiled and not used yet (finishPrograms) and the textures to upload in a frame.
  let warmInput = null;
  let warmTypes = NO_WARM;
  let warmKey = '';
  let warmDone = new Set();
  let warmWaiting = new Set();
  let cancelModelWarm = null;
  let warmManifest = false;
  let finishing = [];
  let cancelFinish = null;
  const uploads = new Set();
  // What the last frame really drew (drawnNow), and whether the map hears of a change after this frame.
  let drawnState = NOTHING_DRAWN;

  function setDrawn(next) {
    if (sameDrawn(next, drawnState)) return;
    drawnState = next;
    onDrawnChange?.();
  }

  function sharedMaterial(key, make) {
    let made = shared.get(key);
    if (made === undefined) {
      made = make();
      shared.set(key, made);
    }
    return made;
  }

  // The livery material of a loaded model (PR M5), one per type, level and shading tier, shared by its meshes.
  const liveryMaterialOf = (model, spec, tier = appliedShading) => sharedMaterial(modelMaterialKey(model, tier),
    () => createModelMaterial(three, { tier, frame: modelFrame(model), textures: sharedLiveryTextures(),
      uniforms: modelUniforms, type: model.code, spec,
      parts: modelPartsTexture(three, model) }));

  const canPrecompile = () => typeof renderer?.compileAsync === 'function';

  // Whether the programs of `materials` are ready now (three's own check, with the parallel compile only: without it
  // three calls every program ready at once).
  function programsReady(materials) {
    if (renderer?.extensions?.has?.(PARALLEL_COMPILE) !== true || typeof renderer.properties?.get !== 'function') return false;
    return materials.every(item => renderer.properties.get(item)?.currentProgram?.isReady?.() === true);
  }

  /**
   * Whether `object` can be drawn now without three waiting for its programs: true once every material of it compiled
   * on the current renderer (and always with a renderer without compileAsync, as before). Otherwise it starts compiling
   * them in the background, with the lights of `target` and the camera `view`, and the map draws again when they are
   * ready; a renderer replaced or a layer removed meanwhile drops the answer.
   */
  function precompiled(object, target, view) {
    if (renderer === null) return false;
    if (!canPrecompile()) return true;
    const materials = materialsOf(object);
    if (materials.every(item => compiled.has(item))) return true;
    if (compiling.has(object)) return false;
    const owner = renderer;
    const ready = compiled;
    const waiting = compiling;
    let promise;
    try {
      promise = renderer.compileAsync(object, view, target);
    } catch (error) {
      if (!compileWarned) {
        compileWarned = true;
        console.warn('The 3D aircraft\'s shaders could not be compiled ahead; they compile when first drawn.', error);
      }
      for (const item of materials) ready.add(item);
      return true;
    }
    // Programs three had already (another material of the same kind) are ready at once.
    if (programsReady(materials)) {
      for (const item of materials) ready.add(item);
      return true;
    }
    waiting.add(object);
    Promise.resolve(promise).then(() => {
      waiting.delete(object);
      if (owner !== renderer || ready !== compiled) return;
      for (const item of materials) ready.add(item);
      finishPrograms(materials);
      if (!removed && !lost) map?.triggerRepaint();
      // SEG-05: a model being warmed may have compiled: its next step (or the next type) when the page is idle.
      if (warmWaiting.size > 0) {
        warmWaiting = new Set();
        scheduleModelWarm();
      }
    }, () => {
      waiting.delete(object);
    });
    return false;
  }

  // Draws `object` only once its programs are ready: until then it waits on a layer the camera does not see (its
  // `visible` stays the layer's own, as the lights' blink and the governor's switches set it).
  function drawWhenCompiled(object, target, view) {
    if (object == null) return true;
    const ready = precompiled(object, target, view);
    object.traverse(node => {
      if (node.material) node.layers.set(ready ? DRAWN_LAYER : WAITING_LAYER);
    });
    return ready;
  }

  // The objects of the main scene, each drawn once its programs are ready. Answers the keys of the plan whose meshes
  // are drawn and whether all of them and the animated traffic's sprites and tags are.
  function gateScene() {
    const keys = new Set();
    let whole = true;
    for (const [key, held] of meshes) {
      if (held.mesh !== null && drawWhenCompiled(held.mesh, scene, camera)) keys.add(key);
      // A mesh left out of the plan (waiting to be retired) draws nothing the map needs.
      else if (held.idleSince === null) whole = false;
      if (held.shadow?.mesh) {
        drawWhenCompiled(held.shadow.depth, scene, camera);
        drawWhenCompiled(held.shadow.mesh, scene, camera);
      }
    }
    drawWhenCompiled(contactMesh, scene, camera);
    drawWhenCompiled(lines, scene, camera);
    const spritesDrawn = drawWhenCompiled(sprites?.object, scene, camera);
    const labelsDrawn = drawWhenCompiled(labels?.object, scene, camera);
    return { keys, animated: whole && sprites !== null && spritesDrawn && labelsDrawn };
  }

  // A mesh of one instance with an instance colour, as the types' meshes are, to compile a material with.
  function instancedProbe(geometry, probeMaterial) {
    const probe = new three.InstancedMesh(geometry, probeMaterial, 1);
    probe.instanceColor = new three.InstancedBufferAttribute(new Float32Array(3), 3);
    return probe;
  }

  // Whether a type's loaded L1 model can replace its procedural one: once its livery material (of `tier`) compiled.
  function l1Ready(model, spec, tier = appliedShading) {
    if (!canPrecompile()) return true;
    const key = modelMaterialKey(model, tier);
    const livery = liveryMaterialOf(model, spec, tier);
    if (compiled.has(livery)) return true;
    let probe = probes.get(key);
    if (probe === undefined) {
      const object = instancedProbe(model.geometry, livery);
      probe = { object, dispose: () => object.dispose() };
      probes.set(key, probe);
    }
    if (!precompiled(probe.object, scene, camera)) return false;
    probes.delete(key);
    probe.dispose();
    return true;
  }

  // Whether a type's loaded L2 model can be the detailed aircraft's airframe: once a probe of it compiled in the
  // detailed aircraft's scene (its materials, of `tier`, are the shared ones the airframe then uses).
  // Its key is the airframe's own (airframeMaterialKey): an L1 model's probe here is never the traffic's (l1Ready), and
  // the L1 traffic of the type compiled does not make its airframe, another program, count as compiled.
  function l2Ready(model, detail, tier = appliedShading) {
    if (!canPrecompile()) return true;
    const key = airframeMaterialKey(model, tier);
    if (readyAirframes.has(key)) return true;
    let probe = probes.get(key);
    if (probe === undefined) {
      const airframe = buildModelAirframe(three, model, { spec: detail.spec, livery: detail.livery,
        textures: sharedLiveryTextures(), materials: sharedMaterial, shading: tier, uniforms: modelUniforms });
      const object = new three.Group();
      for (const mesh of airframe.meshes) object.add(mesh);
      // PR 4: a model with its own lights draws their flares too (aircraftLights.js): their program with it.
      const flares = airframe.lights.length > 0 ? createLightFlares(three, { capacity: 1, material: flareMaterial() }) : null;
      if (flares !== null) object.add(flares.object);
      probe = { object, dispose: () => {
        flares?.dispose();
        airframe.dispose();
      } };
      probes.set(key, probe);
    }
    if (!precompiled(probe.object, detailScene, detailCamera)) return false;
    probes.delete(key);
    probe.dispose();
    readyAirframes.add(key);
    return true;
  }

  // The detailed aircraft's shadow and contact shadow materials: one of each, as one detailed aircraft draws at a time.
  // Modelos 3D v2 (PR 2): the shadow's two passes, its depth and then its colour where that depth is (DETAIL_SHADOW).
  const detailShadowMaterial = () => sharedMaterial('layer:detail-shadow', () => new three.MeshBasicMaterial({
    color: DETAIL_SHADOW.colour, transparent: true, opacity: DETAIL_SHADOW.opacity, depthWrite: false,
    depthFunc: three.EqualDepth, toneMapped: false,
  }));
  const detailShadowDepthMaterial = () => sharedMaterial('layer:detail-shadow-depth', () => new three.MeshBasicMaterial({
    // Transparent, though it draws no colour: three draws every opaque object before the transparent ones, and each
    // layer's depth must come after the colour of the layer before (DETAIL_SHADOW: layerStep).
    colorWrite: false, depthWrite: true, transparent: true, toneMapped: false,
  }));
  // The shadows of the types at L1, a veil as dark as the followed aircraft's (they were opaque, and black by night),
  // in the same two passes.
  const trafficShadowMaterial = () => sharedMaterial('layer:traffic-shadow', () => new three.MeshBasicMaterial({
    color: DETAIL_SHADOW.colour, transparent: true, opacity: DETAIL_SHADOW.opacity, depthWrite: false,
    depthFunc: three.EqualDepth, toneMapped: false,
  }));
  const detailContactMaterial = () => sharedMaterial('layer:detail-contact', contactShadowMaterial);

  // A canvas small enough to paint the warm-up's textures in no time: their programs are those of any size.
  const warmCanvas = (width, height) => createCanvas?.(Math.min(width, 8), Math.min(height, 8)) ?? null;

  // The warm-up's objects, never drawn: what the instanced models, the contact shadows and a detailed aircraft draw.
  function warmObjects() {
    const geometry = new three.BufferGeometry();
    geometry.setAttribute('position', new three.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    const units = [
      { object: instancedProbe(geometry, material), detail: false },
      { object: instancedProbe(contactGeometry, contactMaterial), detail: false },
      { object: lines, detail: false },
      { object: new three.Mesh(geometry, detailShadowMaterial()), detail: true },
      { object: new three.Mesh(geometry, detailShadowDepthMaterial()), detail: true },
      { object: new three.Mesh(contactGeometry, detailContactMaterial()), detail: true },
    ];
    // PR 4: the lights' programs (aircraftLights.js): the flares and the pools, in both scenes.
    const flares = createLightFlares(three, { capacity: 1, material: flareMaterial() });
    const pools = createLightPools(three, { capacity: 1 });
    units.push({ object: flares.object, detail: false }, { object: pools.object, detail: false });
    let model = null;
    try {
      model = buildDetail(three, AIRCRAFT_TYPES[WARM_TYPE], { code: WARM_TYPE, livery: DEFAULT_LIVERY,
        createCanvas: warmCanvas, night, materials: sharedMaterial });
      units.push({ object: model.object, detail: true });
    } catch {
      // The warm-up is a head start only: the detailed aircraft still waits for its programs when it first shows.
    }
    return {
      units,
      dispose() {
        geometry.dispose();
        flares.dispose();
        pools.dispose();
        // The detailed model kept its textured materials (and so their programs) until the layer went.
        model?.dispose();
      },
    };
  }

  // The programs the layer will need, compiled when the page is idle after onAdd or on a new renderer.
  function scheduleWarmUp() {
    cancelWarm?.();
    cancelWarm = null;
    if (!canPrecompile()) return;
    cancelWarm = idle(() => {
      cancelWarm = null;
      if (removed || lost || renderer === null || scene === null || !canPrecompile()) return;
      warmed ??= warmObjects();
      for (const unit of warmed.units) {
        precompiled(unit.object, unit.detail ? detailScene : scene, unit.detail ? detailCamera : camera);
      }
    });
  }

  /**
   * SEG-05: three reads a program's uniforms and attributes at its first draw, and there waits for the driver to have
   * linked it (with the log of every program in development and the tests). The programs of `materials`, just
   * compiled, are used so once each when the page is idle instead, one per idle callback; no GL state changes.
   */
  function finishPrograms(materials = []) {
    finishing.push(...materials);
    if (cancelFinish !== null || finishing.length === 0) return;
    cancelFinish = idle(function finishNext() {
      cancelFinish = null;
      if (removed || lost || renderer === null) {
        finishing = [];
        return;
      }
      const item = finishing.shift();
      try {
        const program = renderer.properties?.get?.(item)?.currentProgram;
        program?.getUniforms?.();
        program?.getAttributes?.();
      } catch {
        // A head start only: three reads them at the first draw as before.
      }
      if (finishing.length > 0) cancelFinish = idle(finishNext);
    });
  }

  // SEG-05: the livery textures every model shares, uploaded ahead in a frame (uploadAhead).
  function queueLiveryUploads() {
    if (liveryTextures === null) return;
    uploads.add(liveryTextures.palette);
    if (liveryTextures.atlas !== null) uploads.add(liveryTextures.atlas);
    if (liveryTextures.registrations !== null) uploads.add(liveryTextures.registrations.texture);
    if (!removed && !lost) map?.triggerRepaint();
  }

  // At the start of a frame (the GL state is the layer's after resetState), one texture waiting is uploaded to the GPU,
  // so that the first draw of a livery uploads nothing; a texture already up to date uploads nothing again.
  function uploadAhead() {
    if (uploads.size === 0) return;
    const [texture] = uploads;
    uploads.delete(texture);
    if (typeof renderer?.initTexture === 'function') {
      try {
        renderer.initTexture(texture);
      } catch {
        // Uploaded at its first draw then, as before.
      }
    }
    if (uploads.size > 0 && !removed) map?.triggerRepaint();
  }

  // SEG-05: the types the answer names to warm (only types the app models, WARM_TYPES_MAX of them, in its order).
  function noteWarmTypes(codes) {
    if (codes === warmInput) return;
    warmInput = codes;
    const list = (Array.isArray(codes) ? codes : [])
      .filter((code, index, all) => typeof code === 'string' && Object.hasOwn(AIRCRAFT_TYPES, code)
        && all.indexOf(code) === index)
      .slice(0, WARM_TYPES_MAX);
    const key = list.join(',');
    if (key === warmKey) return;
    warmKey = key;
    warmTypes = Object.freeze(list);
    scheduleModelWarm();
  }

  // The next step of the models' warm-up, or null when every type named is made and compiled, or waits (its model
  // loading, its manifest being read, its probe compiling: each of those schedules the warm-up again when it ends).
  function nextModelWarmStep() {
    if (typeof models?.status !== 'function' || typeof models.ready !== 'function') return null;
    // While an L1 is on its way no L2 is asked for: the hero's megabytes never hold it back.
    const lightLoading = warmTypes.some(code => models.status(code, 'l1') === 'loading');
    for (const [level, tier] of warmSteps()) {
      for (const code of warmTypesAt(level)) {
        const spec = AIRCRAFT_TYPES[code];
        const id = `${code}:${level}:${tier}`;
        if (warmDone.has(id) || warmWaiting.has(id)) continue;
        const state = models.status(code, level);
        if (state === 'unknown') {
          // The manifest is read once; its answer schedules the warm-up again.
          if (warmManifest) return null;
          return () => {
            warmManifest = true;
            models.ready().then(manifest => {
              warmManifest = false;
              if (manifest !== null) scheduleModelWarm();
            });
          };
        }
        if (state === 'none' || state === 'loading' || state === 'failed') continue;
        if (state === 'idle') {
          if (level === 'l2' && lightLoading) continue;
          return () => models.get(code, level);
        }
        return () => {
          const model = models.get(code, level);
          if (model === null) return;
          // The probes are those the map's own draws use (l1Ready, l2Ready): what is made here is not made again.
          // The L1 model is warmed both as the traffic's and as the followed aircraft's airframe (the watchdog's
          // 'detail' step, and a modest GPU from the start): two programs, compiled together.
          const airframe = l2Ready(model, { spec, livery: DEFAULT_LIVERY }, tier);
          const ready = level === 'l2' ? airframe : l1Ready(model, spec, tier) && airframe;
          queueLiveryUploads();
          if (ready) warmDone.add(id);
          else warmWaiting.add(id);
        };
      }
    }
    return null;
  }

  // Modelos 3D v2: the levels and shading tiers the models' warm-up compiles, in order: the tier wanted first and
  // Lambert always (a modest GPU, which wants Lambert, never compiles the PBR programs ahead).
  function warmSteps() {
    const tiers = quality.shading === 'pbr' ? SHADING_TIERS : ['lambert'];
    return tiers.flatMap(tier => WARM_LEVELS.map(level => [level, tier]));
  }

  const warmTypesAt = level => (level === 'l2' ? warmTypes.slice(0, WARM_HEROES_MAX) : warmTypes);

  // Whether the models' warm-up has nothing left: every type named made and compiled, or without a model to warm.
  function warmFinished() {
    if (typeof models?.status !== 'function') return true;
    return warmSteps().every(([level, tier]) => warmTypesAt(level).every(code => warmDone.has(`${code}:${level}:${tier}`)
      || ['none', 'failed'].includes(models.status(code, level))));
  }

  // Runs the models' warm-up one step per idle callback while there is a step to run.
  function scheduleModelWarm() {
    if (cancelModelWarm !== null || removed || warmTypes.length === 0) return;
    cancelModelWarm = idle(function warmNext() {
      cancelModelWarm = null;
      if (removed || lost || renderer === null || scene === null || detailScene === null) return;
      const step = nextModelWarmStep();
      if (step === null) return;
      try {
        step();
      } catch (error) {
        console.warn('A 3D model could not be prepared ahead; it is prepared when first drawn.', error);
        return;
      }
      cancelModelWarm = idle(warmNext);
    });
  }

  function stopModelWarm() {
    cancelModelWarm?.();
    cancelModelWarm = null;
    cancelFinish?.();
    cancelFinish = null;
    finishing = [];
    uploads.clear();
  }

  function sharedLiveryTextures() {
    if (liveryTextures === null) {
      liveryTextures = createLiveryTextures(three, { createCanvas, font: liveryFont() });
      // A layer added again keeps the logos it already read: its new atlas is painted with them at once.
      if ([...logos.values()].some(Boolean)) liveryTextures.refresh(logos);
      for (const livery of LIVERY_ROWS) requestLogo(livery);
    }
    return liveryTextures;
  }

  // A livery's logo (its logoTexture, a path of the application), read once and tinted in its fin's text colour
  // (aircraft/liveryMaterial.js: tintLogo); the atlas and the detailed model's fin are painted again when it loads.
  function requestLogo(livery) {
    const url = livery?.logoTexture;
    if (typeof url !== 'string' || url === '' || logos.has(url)) return;
    logos.set(url, null);
    loadImage(url).then(loaded => {
      const image = tintLogo(loaded, livery.tailText, createCanvas);
      logos.set(url, image);
      const atlas = liveryTextures?.refresh(logos) === true;
      // SEG-05: the atlas painted again is uploaded at the start of the next frame, before a livery draws it.
      if (atlas) uploads.add(liveryTextures.atlas);
      // Only the detailed aircraft whose livery has this logo repaints its fin: every livery's logo loads here.
      const fin = detailHeld?.logoTexture === url && detailHeld.model.refreshLogo(image) === true;
      if (detailSpare?.logoTexture === url) detailSpare.model.refreshLogo(image);
      if ((atlas || fin) && !removed) map?.triggerRepaint();
    }, () => {});
  }

  const mapScale = () => metresPerPixel(map?.getZoom?.(), originLngLat[1]);

  // The L1 model a type's instances draw now (aircraft/modelLevels.js), or null for its procedural model: asked for
  // only once its aircraft are drawn large enough, and used once it has loaded.
  function instancedModel(key, spec, current) {
    if (models === null || typeof key !== 'string' || key.startsWith('@')) return null;
    const scale = mapScale();
    if (!wantsL1({ lengthM: spec.lengthM, metresPerPixel: scale, current })) return null;
    const loaded = models.get(key, 'l1');
    // HOTFIX-3D: a loaded model replaces the procedural one only once its program is ready (l1Ready).
    const model = loaded !== null && (current === 'l1' || l1Ready(loaded, spec)) ? loaded : null;
    const level = instancedLevel({ lengthM: spec.lengthM, metresPerPixel: scale, hasModel: model !== null, current });
    return level === 'l1' ? model : null;
  }

  const levelOf = (key, spec, current) => (instancedModel(key, spec, current) === null ? 'procedural' : 'l1');

  // Whether a type on the map should change its level (the zoom crossed the threshold, or its model loaded).
  function levelsChanged() {
    for (const [key, held] of meshes) {
      if (held.instances > 0 && levelOf(key, held.spec, held.level) !== held.level) return true;
    }
    return false;
  }

  // What a type's mesh draws: its geometry and, for a model, its own livery material.
  function heldOf(key, spec) {
    const model = instancedModel(key, spec, 'procedural');
    if (model !== null) {
      const geometry = instancedModelGeometry(three, model);
      // HOTFIX-3D: the type's one livery material, kept when its level changes (its program with it).
      return { geometry, triangles: triangleCount(geometry), level: 'l1', material: liveryMaterialOf(model, spec), model };
    }
    // M9: the procedural model carries the zone of each vertex for the livery's instance colours (patchLiveryShader).
    const geometry = withLiveryZones(three, buildGeometry(three, spec));
    return { geometry, triangles: triangleCount(geometry), level: 'procedural', material: null };
  }

  function buildScene() {
    scene = new three.Scene();
    camera = new three.Camera();
    // Modelos 3D v2: the far procedural models keep their Lambert program and their colours, out of tone mapping.
    material = new three.MeshLambertMaterial({ color: 0xffffff, toneMapped: false });
    material.onBeforeCompile = patchLiveryShader;
    material.customProgramCacheKey = () => 'occ-aircraft-livery-zones';
    hemisphere = new three.HemisphereLight();
    // three's lights point along +y by default; up is +z here.
    hemisphere.position.set(0, 0, 1);
    sunLight = new three.DirectionalLight();
    lineMaterial = new three.LineBasicMaterial({ color: new three.Color().setRGB(...dropLineColour), toneMapped: false });
    lines = new three.LineSegments(lineGeometry(MIN_LINE_VERTICES), lineMaterial);
    lines.frustumCulled = false;
    lines.matrixAutoUpdate = false;
    lines.visible = quality.dropLines;
    scene.add(hemisphere, sunLight, lines);
    detailScene = new three.Scene();
    detailCamera = new three.Camera();
    detailHemisphere = new three.HemisphereLight();
    detailHemisphere.position.set(0, 0, 1);
    detailSun = new three.DirectionalLight();
    detailScene.add(detailHemisphere, detailSun);
    contactGroup = new three.Group();
    contactGroup.matrixAutoUpdate = false;
    scene.add(contactGroup);
    contactGeometry = discGeometry();
    contactMaterial = contactShadowMaterial();
    contactMesh = null;
    contactCapacity = 0;
    contactCount = 0;
    copied = false;
    appliedSun = undefined;
  }

  // The unit disc of the contact shadows (contactShadow.js), its darkness in its vertex colours.
  function discGeometry() {
    const disc = contactDisc();
    const geometry = new three.BufferGeometry();
    geometry.setAttribute('position', new three.Float32BufferAttribute(disc.positions, 3));
    geometry.setAttribute('color', new three.Float32BufferAttribute(disc.colors, 3));
    geometry.setIndex(Array.from(disc.indices));
    return geometry;
  }

  // Ground × (1 − colour): three's subtractive blend, premultiplied, only darkens; no depth written, so the models and
  // their silhouettes drawn after it cover it.
  function contactShadowMaterial() {
    return new three.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, blending: three.SubtractiveBlending,
      premultipliedAlpha: true, depthWrite: false, toneMapped: false });
  }

  // Copies the contact shadows of the plan (each entry's `contacts` with a strength above 0) into the one mesh.
  function syncContacts(plan) {
    let count = 0;
    for (const entry of plan.values()) {
      for (let index = 0; index < entry.aircraftCount; index += 1) if (entry.contactStrengths?.[index] > 0) count += 1;
    }
    if (count > contactCapacity) {
      if (contactMesh !== null) {
        contactGroup.remove(contactMesh);
        contactMesh.dispose();
      }
      contactCapacity = nextPowerOfTwo(count);
      contactMesh = new three.InstancedMesh(contactGeometry, contactMaterial, contactCapacity);
      contactMesh.instanceMatrix.setUsage(three.DynamicDrawUsage);
      contactMesh.instanceColor = new three.InstancedBufferAttribute(new Float32Array(3 * contactCapacity), 3);
      contactMesh.instanceColor.setUsage(three.DynamicDrawUsage);
      contactMesh.frustumCulled = false;
      contactMesh.matrixAutoUpdate = false;
      contactMesh.renderOrder = -1;
      contactMesh.name = CONTACT_MESH_NAME;
      contactGroup.add(contactMesh);
    }
    // Kept while they fit: the animated traffic (PR M2) plans the contact shadows every frame an aircraft moves.
    if (contactFloors.length < count) {
      contactBase = new Float32Array(16 * contactCapacity);
      contactFloors = new Float32Array(contactCapacity);
    }
    let at = 0;
    for (const entry of plan.values()) {
      for (let index = 0; index < entry.aircraftCount; index += 1) {
        const strength = entry.contactStrengths?.[index];
        if (!(strength > 0)) continue;
        contactBase.set(entry.contacts.subarray(16 * index, 16 * index + 16), 16 * at);
        contactFloors[at] = entry.floorLengths?.[index] ?? 0;
        contactMesh.instanceColor.array.fill(strength, 3 * at, 3 * at + 3);
        at += 1;
      }
    }
    contactCount = count;
    if (contactMesh !== null) contactMesh.instanceColor.needsUpdate = true;
    writeContacts();
  }

  // The contact shadows' matrices with the floor of the zoom, as the models' (scaleHeld).
  function writeContacts() {
    if (contactMesh === null) return;
    const target = contactMesh.instanceMatrix.array;
    for (let index = 0; index < contactCount; index += 1) {
      const length = contactFloors[index];
      const factor = floorM > 0 && length > 0 ? Math.min(MAX_MODEL_SCALE, Math.max(1, floorM / length)) : 1;
      const offset = 16 * index;
      for (let element = 0; element < 16; element += 1) {
        const scaled = element < 12 && element % 4 !== 3;
        target[offset + element] = scaled ? contactBase[offset + element] * factor : contactBase[offset + element];
      }
    }
    contactMesh.instanceMatrix.needsUpdate = true;
    applyContactCount();
  }

  function applyContactCount() {
    if (contactMesh === null) return;
    contactMesh.count = quality.shadows ? contactCount : 0;
    contactMesh.boundingSphere = null;
    contactMesh.boundingBox = null;
  }

  function lineGeometry(vertices) {
    const geometry = new three.BufferGeometry();
    const position = new three.Float32BufferAttribute(new Float32Array(3 * vertices), 3);
    position.setUsage(three.DynamicDrawUsage);
    geometry.setAttribute('position', position);
    geometry.setDrawRange(0, 0);
    return geometry;
  }

  function instancedMesh(key, geometry, capacity, own = null) {
    const mesh = new three.InstancedMesh(geometry, own ?? material, capacity);
    mesh.instanceMatrix.setUsage(three.DynamicDrawUsage);
    mesh.instanceColor = new three.InstancedBufferAttribute(new Float32Array(3 * capacity), 3);
    mesh.instanceColor.setUsage(three.DynamicDrawUsage);
    // The livery's other zones (M9), on the procedural model's geometry, sized as the mesh; an L1 model (PR M5) paints
    // its livery in its own material.
    for (const name of own === null ? LIVERY_ZONE_ATTRIBUTES : NO_IDS) {
      const attribute = new three.InstancedBufferAttribute(new Float32Array(3 * capacity), 3);
      attribute.setUsage(three.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
    }
    mesh.count = 0;
    // The projection is the map's, not a camera's: three's frustum test would cull on a wrong box.
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.name = key;
    mesh.userData.key = key;
    scene.add(mesh);
    return mesh;
  }

  // Shadows come after the aircraft in a procedural mesh, so drawing only the first `aircraftCount` instances drops
  // them. A type at L1 draws its aircraft from its model and their shadows from its procedural model, in a mesh of
  // their own (`held.shadow`): a flat dark veil needs no model of 15 000 triangles.
  function applyCount(held) {
    const l1 = held.level === 'l1';
    held.mesh.count = l1 || !quality.shadows ? held.aircraftCount : held.instances;
    held.mesh.boundingSphere = null;
    held.mesh.boundingBox = null;
    if (held.shadow?.mesh) {
      held.shadow.mesh.count = quality.shadows ? held.aircraftCount : 0;
      held.shadow.depth.count = held.shadow.mesh.count;
      held.shadow.mesh.boundingSphere = null;
      held.shadow.mesh.boundingBox = null;
    }
  }

  function disposeHeld(held) {
    scene?.remove(held.mesh);
    held.mesh.dispose();
    held.geometry.dispose();
    // Its material is the layer's (the procedural one, or its type's livery material): kept for its next mesh.
    if (held.shadow != null) {
      if (held.shadow.mesh !== null) {
        scene?.remove(held.shadow.mesh, held.shadow.depth);
        held.shadow.mesh.dispose();
        held.shadow.depth.dispose();
      }
      held.shadow.geometry.dispose();
    }
  }

  // The instances `from` to `to` of a plan's array (a typed array's own view, else a copy).
  const slice = (array, from, to) => (ArrayBuffer.isView(array) ? array.subarray(from, to) : array.slice(from, to));

  // The shadows of a type at L1: the plan's second half, in the procedural model, a depth pass and a veil.
  function writeShadows(key, held, entry) {
    const n = entry.aircraftCount;
    if (held.shadow === null) {
      const geometry = buildGeometry(three, held.spec);
      held.shadow = { geometry, triangles: triangleCount(geometry), mesh: null, depth: null, capacity: 0 };
    }
    const shadow = held.shadow;
    if (shadow.mesh === null || shadow.capacity < n) {
      if (shadow.mesh !== null) {
        scene.remove(shadow.mesh, shadow.depth);
        shadow.mesh.dispose();
        shadow.depth.dispose();
      }
      shadow.capacity = nextPowerOfTwo(n);
      shadow.mesh = instancedMesh(key, shadow.geometry, shadow.capacity, trafficShadowMaterial());
      shadow.mesh.name = `${key}:shadow`;
      shadow.mesh.renderOrder = DETAIL_SHADOW.colourOrder;
      shadow.depth = instancedMesh(key, shadow.geometry, shadow.capacity, detailShadowDepthMaterial());
      shadow.depth.name = `${key}:shadow-depth`;
      shadow.depth.renderOrder = DETAIL_SHADOW.depthOrder;
      // One set of matrices for the two passes, and no colour of their own.
      shadow.depth.instanceMatrix = shadow.mesh.instanceMatrix;
      for (const mesh of [shadow.mesh, shadow.depth]) {
        mesh.instanceColor = null;
        mesh.userData.shadow = true;
      }
    }
    shadow.mesh.instanceMatrix.array.set(slice(entry.matrices, 16 * n, 32 * n));
    shadow.mesh.instanceMatrix.needsUpdate = true;
  }

  // Modelos 3D v2 (PR 2): the shadows of a type's aircraft cast along the sun (castShadow), from the aircraft's matrices
  // as drawn (the floor of the zoom included): after them in its procedural mesh, or in its L1 shadow mesh. A
  // procedural type's shadows (small on screen) are opaque, in its material lit as if flat (SHADOW_NORMAL_VERTEX); an aircraft above SUN_SHADOW.fadeM has none (trafficShadowPose). `marked`: the target's
  // matrices are already marked for upload this frame.
  function writeCastShadows(held, marked = false) {
    if (held.mesh === null) return;
    const n = held.aircraftCount;
    const l1 = held.level === 'l1';
    const target = l1 ? held.shadow?.mesh ?? null : held.mesh;
    if (target === null || n === 0) return;
    const source = held.mesh.instanceMatrix.array;
    const array = target.instanceMatrix.array;
    const first = l1 ? 0 : n;
    for (let index = 0; index < n; index += 1) {
      trafficShadowPose(castShadow, source, array, 16 * (first + index), 16 * index);
    }
    if (!marked) target.instanceMatrix.needsUpdate = true;
    target.boundingSphere = null;
    target.boundingBox = null;
  }

  // The zones of the livery besides the fuselage (M9) of the plan's instances `from` to `to`, into a procedural model's
  // instance attributes from its first instance. A plan without zones (one of before M9) paints every zone in the
  // instance colour.
  function writeZoneColours(geometry, entry, from, to) {
    EXTRA_ZONES.forEach((zone, index) => {
      const attribute = geometry.getAttribute(LIVERY_ZONE_ATTRIBUTES[index]);
      if (attribute === undefined) return;
      attribute.array.set(slice(entry.zoneColors?.[zone] ?? entry.colors, 3 * from, 3 * to));
      attribute.needsUpdate = true;
    });
  }

  function writeLines(segments) {
    const floats = segments.reduce((total, part) => total + part.length, 0);
    const vertices = floats / 3;
    if (vertices > lines.geometry.getAttribute('position').count) {
      lines.geometry.dispose();
      lines.geometry = lineGeometry(nextPowerOfTwo(vertices));
    }
    const position = lines.geometry.getAttribute('position');
    let offset = 0;
    for (const part of segments) {
      position.array.set(part, offset);
      offset += part.length;
    }
    position.needsUpdate = true;
    lines.geometry.setDrawRange(0, vertices);
  }

  // The CSS pixel of a point of the frame in a canvas of `width` × `height` CSS pixels, at the camera of the last
  // frame; null behind the camera.
  function pixelMapper(width, height) {
    const e = camera.projectionMatrix.elements;
    return (px, py, pz) => {
      const w = e[3] * px + e[7] * py + e[11] * pz + e[15];
      if (!(w > 0)) return null;
      const x = (e[0] * px + e[4] * py + e[8] * pz + e[12]) / w;
      const y = (e[1] * px + e[5] * py + e[9] * pz + e[13]) / w;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { x: ((x + 1) / 2) * width, y: ((1 - y) / 2) * height };
    };
  }

  // The tags of this frame (PR M2): laid out again when due, written every frame where their aircraft are. The sprites
  // take the canvas's size too, for the «Demo» plate that faces the screen (trafficSprites.js: billboardClip).
  function syncLabels(answer, target, time) {
    if (labels === null) return;
    const canvas = map?.getCanvas?.();
    const width = canvas?.clientWidth;
    const height = canvas?.clientHeight;
    if (!(width > 0) || !(height > 0)) return;
    sprites?.setViewport(width, height);
    const laidOut = labels.frame(answer?.labels ?? null, { toPixel: pixelMapper(width, height),
      viewport: { width, height }, pixelRatio: (target?.drawingBufferWidth ?? width) / width, nowMs: time });
    if (laidOut === true) tellTags(labels.boxes());
  }

  // QA 2026-11-28 (PAN-03): the boxes of the tags laid out, after this frame (never inside MapLibre's render), so the
  // map's words under them give way (style/labelPriority.js).
  function tellTags(boxes) {
    if (typeof onTagBoxes !== 'function' || (boxes.length === 0 && !toldTags)) return;
    toldTags = boxes.length > 0;
    Promise.resolve().then(() => onTagBoxes(boxes));
  }

  // The sprites of an answer (PR M2), built the first time there are any.
  function syncSprites(answer) {
    const next = answer?.sprites ?? null;
    const words = answer?.labels ?? null;
    const wanted = next?.count > 0 || words?.tags?.length > 0 || words?.ring != null;
    if (sprites === null && (!wanted || spritesFailed)) return;
    if (sprites === null) {
      try {
        const ratio = Math.min(2, Math.max(1, Number(pixelRatio()) || 1));
        sprites = createSprites({ three, createCanvas, theme });
        labels = createLabels({ three, createCanvas, theme, ratio });
        scene.add(sprites.object, labels.object);
        // The tags were written in the font there was: once the app's font is in, they are written again.
        fonts?.ready?.then?.(() => {
          labels?.invalidate();
          if (!removed) map?.triggerRepaint();
        }, () => {});
      } catch (error) {
        sprites?.dispose();
        sprites = null;
        labels = null;
        spritesFailed = true;
        console.warn('The animated traffic could not be drawn; the map keeps its 2D icons.', error);
        onSpritesFailedChange?.(true);
        return;
      }
    }
    sprites.sync(next);
  }

  // Copies the plan into the meshes when its revision changed; answers whether it did.
  function syncInstances(time, answer) {
    const nextRevision = answer?.revision;
    if (copied && Object.is(nextRevision, revision)) return false;
    copied = true;
    revision = nextRevision;
    syncSprites(answer);
    const plan = answer?.plan instanceof Map ? answer.plan : EMPTY_PLAN;
    const segments = [];
    for (const [key, entry] of plan) {
      let held = meshes.get(key);
      // PR M5: a type whose level changed draws from a new mesh.
      if (held !== undefined && levelOf(key, entry.spec, held.level) !== held.level) {
        disposeHeld(held);
        meshes.delete(key);
        held = undefined;
      }
      if (held === undefined) {
        held = { ...heldOf(key, entry.spec), spec: entry.spec, mesh: null, capacity: 0, aircraftCount: 0, instances: 0,
          ids: NO_IDS, idleSince: null, shadow: null };
        meshes.set(key, held);
      }
      const l1 = held.level === 'l1';
      // At L1 the model's mesh holds the aircraft only; their shadows go to the procedural one (writeShadows).
      const need = l1 ? entry.aircraftCount : entry.count;
      if (held.mesh === null || held.capacity < need) {
        if (held.mesh !== null) {
          scene.remove(held.mesh);
          held.mesh.dispose();
        }
        held.capacity = nextPowerOfTwo(need);
        held.mesh = instancedMesh(key, held.geometry, held.capacity, held.material);
      }
      held.base = entry.matrices;
      held.floors = entry.floorLengths ?? null;
      // Modelos 3D v2 (PR 3): the registration each aircraft of an L1 model paints (syncRegistrations lends the cells).
      held.registrations = l1 ? entry.registrations ?? null : null;
      held.mesh.instanceMatrix.array.set(l1 ? slice(entry.matrices, 0, 16 * need) : entry.matrices);
      held.mesh.instanceColor.array.set(l1 ? slice(entry.colors, 0, 3 * need) : entry.colors);
      // M9: the procedural model's other zones of the livery; an L1 model paints its livery in its own material.
      if (!l1) writeZoneColours(held.geometry, entry, 0, entry.count);
      held.mesh.instanceMatrix.needsUpdate = true;
      held.mesh.instanceColor.needsUpdate = true;
      if (l1) {
        // PR 4: each aircraft's drivers, spin phase and lights (instancePlan.js: states), or its gear alone.
        const states = Array.isArray(entry.states) ? entry.states.map(state => instanceStateOf(state)) : null;
        held.states = states;
        held.planStates = Array.isArray(entry.states) ? entry.states : null;
        writeInstanceState(three, held.geometry, { capacity: held.capacity, count: need,
          liveries: entry.liveries ?? null, gear: states === null ? entry.gear ?? null : null, states });
        writeShadows(key, held, entry);
      }
      held.aircraftCount = entry.aircraftCount;
      held.instances = entry.count;
      held.ids = entry.ids;
      held.idleSince = null;
      applyCount(held);
      if (floorM > 0) scaleHeld(held, floorM);
      else writeCastShadows(held, true);
      if (entry.dropLines?.length > 0) segments.push(entry.dropLines);
    }
    for (const [key, held] of meshes) {
      if (plan.has(key) || held.idleSince !== null) continue;
      held.aircraftCount = 0;
      held.instances = 0;
      held.ids = NO_IDS;
      held.idleSince = time;
      applyCount(held);
    }
    writeLines(segments);
    syncContacts(plan);
    return true;
  }

  // Modelos 3D v2 (PR 4): an aircraft's state for its model's instance (modelAircraft.js: writeInstanceState): its drivers
  // (or the laboratory's, setPartsOverride), its spin's phase offset at this frame's clock and its lights as bits.
  function instanceStateOf(state) {
    const forced = partsOverride;
    const drivers = forced === null ? state : { ...state, ...forced };
    const lights = forced?.lights ?? state?.lights ?? null;
    const spin = Number.isFinite(drivers?.spin) ? drivers.spin : 0;
    return {
      gear: drivers?.gear, flap: drivers?.flap, spoiler: drivers?.spoiler, reverser: drivers?.reverser, spin,
      spinPhase: state?.id == null ? 0 : spinPhases.phase(state.id, spin, clockS),
      lights: lightBits(lightsOfAttitude(lights)), ground: state?.ground !== false,
    };
  }

  // Modelos 3D v2 (PR 4): the moving parts of the L1 models that have them, every frame while a driver is on its way
  // (attitude.js: partsAt on the drivers of the plan), even while the plan rests; only occState and occMisc's spin
  // (x) and phase (w) are written again, the registration's cell (z) stays; the frame its drivers arrive is written
  // once more (held.settled keeps the drivers already written at rest), so a part ends on its target and a fan spooled
  // down ends still. Answers whether one moved.
  function animateParts(time) {
    let moved = false;
    for (const held of meshes.values()) {
      if (held.level !== 'l1' || held.mesh === null || !Array.isArray(held.planStates) || !Array.isArray(held.states)
        || !(held.model?.extras?.parts?.length > 0)) continue;
      const state = held.geometry.getAttribute('occState');
      const misc = held.geometry.getAttribute('occMisc');
      if (!state || !misc) continue;
      let changed = false;
      if (!Array.isArray(held.settled)) held.settled = [];
      for (let at = 0; at < held.aircraftCount && at < held.planStates.length; at += 1) {
        const planned = held.planStates[at];
        if (planned?.drivers == null || partsOverride !== null) continue;
        const moving = driversMoving(planned.drivers, time);
        if (!moving && held.settled[at] === planned.drivers) continue;
        held.settled[at] = moving ? null : planned.drivers;
        const next = instanceStateOf({ ...planned, ...partsAt(planned.drivers, time) });
        held.states[at] = next;
        const unit = value => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);
        state.array.set([unit(next.gear), unit(next.flap), unit(next.spoiler), unit(next.reverser)], 4 * at);
        misc.array[4 * at] = unit(next.spin);
        misc.array[4 * at + 3] = next.spinPhase;
        changed = true;
      }
      if (changed) {
        state.needsUpdate = true;
        misc.needsUpdate = true;
        moved = true;
      }
    }
    return moved;
  }

  // Modelos 3D v2 (PR 4): the flares of the L1 models' own lights (one draw call; their lamps light no ground,
  // 27 December 2026); whether a spinning part of an L1 model is drawn.
  function syncModelLights() {
    const rows = [];
    let spinning = false;
    for (const held of meshes.values()) {
      if (held.level !== 'l1' || held.mesh === null || held.model == null || !Array.isArray(held.states)) continue;
      const lights = held.model.extras?.lights ?? [];
      const spins = modelSpins(held.model);
      const parts = held.model.extras?.parts ?? [];
      const array = held.mesh.instanceMatrix.array;
      for (let at = 0; at < held.aircraftCount && at < held.states.length; at += 1) {
        const state = held.states[at];
        if (spins && state.spin > SPIN_STILL) spinning = true;
        if (lights.length === 0 || state.lights === 0) continue;
        const matrix = array.subarray(16 * at, 16 * at + 16);
        modelFlareRows(lights, state.lights, { matrix, parts, state, out: rows });
      }
    }
    if (rows.length > 0 && l1Flares === null) {
      l1Flares = createLightFlares(three, { capacity: 64, material: flareMaterial() });
      scene.add(l1Flares.object);
    }
    l1Flares?.write(rows);
    return spinning;
  }

  // The flares' material (aircraftLights.js), the layer's one, with its night and the viewport's height of this frame.
  function flareMaterial() {
    const made = sharedMaterial('layer:flares', () => createFlareMaterial(three, modelUniforms));
    made.uniforms.occLightNight.value = night ? 1 : 0;
    made.uniforms.occViewportHeight.value = viewportHeight;
    return made;
  }

  // Modelos 3D v2 (PR 3): the cells of the registration atlas (aircraft/registrationAtlas.js) of the aircraft of the
  // L1 models and of the detailed aircraft, after the plan was copied (`changed`), when the detailed aircraft's
  // registration changed or while one waits for its cell; at most one new registration is written per frame, and while
  // some wait the map draws again.
  function syncRegistrations(answer, time, changed) {
    const atlas = liveryTextures?.registrations ?? null;
    if (atlas === null) return;
    const hero = normalizeRegistration(answer?.detail?.registration ?? null);
    if (!changed && atlas === registrationAtlas && hero === registrationHero && !atlas.pending) return;
    registrationAtlas = atlas;
    registrationHero = hero;
    // The detailed aircraft's first: the one seen closest.
    const wanted = new Set(hero === null ? [] : [hero]);
    for (const held of meshes.values()) {
      if (held.registrations == null) continue;
      for (let at = 0; at < held.aircraftCount; at += 1) {
        const text = held.registrations[at];
        if (text != null) wanted.add(text);
      }
    }
    const { pending } = atlas.update(wanted, { frame: time });
    for (const held of meshes.values()) {
      if (held.level !== 'l1' || held.mesh === null) continue;
      const texts = held.registrations;
      writeRegistrationSlots(held.geometry, held.aircraftCount, at => atlas.slotOf(texts?.[at] ?? null));
    }
    if (pending && !removed) map?.triggerRepaint();
  }

  // The matrices of a mesh with the traffic's models no shorter than `floor` metres (MAX_MODEL_SCALE at most): the 3 × 3
  // part of each one with a floor length is scaled about its own origin; the rest stay as planned.
  // At L1 the aircraft and their shadows are in two meshes (writeShadows).
  // Their shadows are then cast again from the scaled aircraft (writeCastShadows).
  function scaleHeld(held, floor) {
    const l1 = held.level === 'l1';
    scaleMesh(held, held.mesh, 0, l1 ? held.aircraftCount : held.instances, floor);
    writeCastShadows(held, !l1);
  }

  // The plan's instances `start` to `start + count` of a type, written into `mesh` from its first instance.
  function scaleMesh({ base, floors }, mesh, start, count, floor) {
    if (!base || !floors) return;
    const target = mesh.instanceMatrix.array;
    for (let index = 0; index < count; index += 1) {
      const source = start + index;
      const length = floors[source];
      const factor = length > 0 ? Math.min(MAX_MODEL_SCALE, Math.max(1, floor / length)) : 1;
      for (let element = 0; element < 16; element += 1) {
        const scaled = element < 12 && element % 4 !== 3;
        const value = base[16 * source + element];
        target[16 * index + element] = scaled ? value * factor : value;
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.boundingSphere = null;
    mesh.boundingBox = null;
  }

  // The floor of the zoom on screen: every mesh again when it moved more than FLOOR_STEP. The sprites (PR M2) take the
  // metres of a pixel at every frame's zoom.
  function syncFloor() {
    if (typeof map?.getZoom !== 'function') return;
    const zoom = map.getZoom();
    if (!finite(zoom)) return;
    sprites?.setMetresPerPx((METRES_PER_PIXEL_Z0 * originCos) / 2 ** zoom);
    if (!(minModelPx > 0)) return;
    const next = minModelPx * (METRES_PER_PIXEL_Z0 * originCos) / 2 ** zoom;
    if (floorM > 0 && Math.abs(next - floorM) <= FLOOR_STEP * floorM) return;
    floorM = next;
    for (const held of meshes.values()) scaleHeld(held, floorM);
    writeContacts();
  }

  function retireIdle(time) {
    for (const [key, held] of meshes) {
      if (held.idleSince !== null && time - held.idleSince >= UNUSED_MESH_MS) {
        disposeHeld(held);
        meshes.delete(key);
      }
    }
    if (detailHeld?.idleSince != null && time - detailHeld.idleSince >= UNUSED_MESH_MS) disposeDetail();
    if (detailSpare?.idleSince != null && time - detailSpare.idleSince >= UNUSED_MESH_MS) disposeSpare();
  }

  function disposeHeldDetail(held) {
    held.flares?.dispose();
    held.model.dispose();
    for (const { colour, depth } of held.shadows) {
      colour.removeFromParent();
      depth.removeFromParent();
    }
    held.shadows[0].colour.geometry.dispose();
    // Its contact shadow shares the traffic's disc; both materials are the layer's (HOTFIX-3D), kept for the next one.
    held.contact.removeFromParent();
  }

  function disposeSpare() {
    if (detailSpare === null) return;
    disposeHeldDetail(detailSpare);
    detailSpare = null;
  }

  function disposeDetail() {
    disposeSpare();
    if (detailHeld === null) return;
    disposeHeldDetail(detailHeld);
    detailHeld = null;
  }

  function showShadows(held, visible) {
    for (const { colour, depth } of held.shadows) {
      colour.visible = visible;
      depth.visible = visible;
    }
  }

  function hideDetail(held, time) {
    held.model.object.visible = false;
    showShadows(held, false);
    held.contact.visible = false;
    held.idleSince ??= time;
  }

  // The level of a loaded model of the detailed aircraft's type that can draw it now (its programs ready, or one of
  // the two models held already at that level), or null.
  function usableLevel(detail, level) {
    const loaded = models !== null && typeof detail.code === 'string' ? models.get(detail.code, level, { urgent: true }) : null;
    if (loaded === null) return null;
    const holds = held => held?.level === level && held.code === detail.code;
    return holds(detailHeld) || holds(detailSpare) || l2Ready(loaded, detail) ? level : null;
  }

  // Whether the detailed aircraft's hero (its type's L2 model) can draw it now without reading or compiling anything:
  // loaded, and held already or its airframe's programs compiled (l2Ready).
  function heroMade(detail) {
    if (models.status(detail.code, 'l2') !== 'ready') return false;
    const holds = held => held?.level === 'l2' && held.code === detail.code;
    if (holds(detailHeld) || holds(detailSpare) || !canPrecompile()) return true;
    const loaded = models.get(detail.code, 'l2');
    return loaded !== null && readyAirframes.has(airframeMaterialKey(loaded, appliedShading));
  }

  // The level of the model that draws the detailed aircraft now, or null (the procedural one). Lightened
  // (quality.detail 'l1'): its type's L1 model, and the L2 one until that is ready. Modelos 3D v2 (PR 4, G5): the L1
  // model is asked for, made and compiled first, and the hero (L2) only once the L1 shows (or the type has none, or it
  // failed), so the hero's reading and compiling never hold back the L1 of a cold selection; a hero made already shows
  // at once. Models without status() (no manifest to ask) ask both at once, the hero first.
  function detailLevelOf(detail) {
    if (quality.detail === 'l1') return usableLevel(detail, 'l1') ?? usableLevel(detail, 'l2');
    if (typeof models?.status !== 'function' || typeof detail.code !== 'string') {
      return usableLevel(detail, 'l2') ?? usableLevel(detail, 'l1');
    }
    if (heroMade(detail)) return 'l2';
    const first = usableLevel(detail, 'l1');
    if (first === null && !['none', 'failed'].includes(models.status(detail.code, 'l1'))) return null;
    return usableLevel(detail, 'l2') ?? first;
  }

  // The detailed aircraft's model for `detail` (built once per type, livery and registration), with its logo once it
  // loads.
  function detailModel(detail, time) {
    // PR M5: its type's L2 model once it has loaded, else the procedural one. HOTFIX-3D: a model replaces the
    // procedural airframe only once its programs are ready (l2Ready, which compiles any level's airframe).
    // ANTICONGELAMIENTO-3D: lightened (quality.detail 'l1'), its type's L1 model, and the L2 one until that is ready.
    // Modelos 3D v2 (PR 4, G5): the L1 model, first, while the hero (L2) loads, so a model shows from the first moment
    // (detailLevelOf).
    const found = detailLevelOf(detail);
    const level = detailLevel({ hasModel: found !== null, level: found ?? 'l2' });
    if (detailHeld !== null && detailHeld.key === detail.key && detailHeld.level === level) return detailHeld;
    // The other level of the same aircraft, held from the last step: swapped in, made and compiled already.
    if (detailSpare !== null && detailSpare.key === detail.key && detailSpare.level === level) {
      const spare = detailSpare;
      detailSpare = detailHeld;
      if (detailSpare !== null) hideDetail(detailSpare, time);
      detailHeld = spare;
      return detailHeld;
    }
    if (detailHeld !== null && detailHeld.key === detail.key && found !== null && detailHeld.level !== 'procedural') {
      // Another level of the same aircraft: the one shown waits, hidden, for the step back.
      disposeSpare();
      detailSpare = detailHeld;
      hideDetail(detailSpare, time);
      detailHeld = null;
    } else {
      disposeDetail();
    }
    const loaded = found === null ? null : models.get(detail.code, found);
    const airframe = loaded === null ? null : buildModelAirframe(three, loaded, { spec: detail.spec,
      livery: detail.livery, textures: sharedLiveryTextures(), materials: sharedMaterial, shading: appliedShading,
      uniforms: modelUniforms });
    const model = buildDetail(three, detail.spec, {
      code: detail.code, livery: detail.livery, registration: detail.registration, createCanvas, night,
      logo: logos.get(detail.livery.logoTexture) ?? null, airframe, materials: sharedMaterial,
    });
    model.object.matrixAutoUpdate = false;
    // Its shadow: SHADOW_LAYERS veils of one geometry, each in two passes, depth then colour (DETAIL_SHADOW).
    const shadowGeometry = buildGeometry(three, detail.spec);
    const shadows = Array.from({ length: SHADOW_LAYERS }, (_, layer) => {
      const pass = (name, own, order) => {
        const mesh = new three.Mesh(shadowGeometry, own);
        mesh.matrixAutoUpdate = false;
        mesh.frustumCulled = false;
        mesh.renderOrder = order + layer * DETAIL_SHADOW.layerStep;
        mesh.name = name;
        return mesh;
      };
      return { depth: pass('detail-shadow-depth', detailShadowDepthMaterial(), DETAIL_SHADOW.depthOrder),
        colour: pass('detail-shadow', detailShadowMaterial(), DETAIL_SHADOW.colourOrder) };
    });
    const contact = new three.Mesh(contactGeometry, detailContactMaterial());
    contact.matrixAutoUpdate = false;
    contact.frustumCulled = false;
    contact.renderOrder = DETAIL_SHADOW.contactOrder;
    contact.name = CONTACT_MESH_NAME;
    detailScene.add(contact, model.object, ...shadows.flatMap(({ depth, colour }) => [depth, colour]));
    // PR 4: the model's own lights as flares, in its own frame (aircraftLights.js), one draw call.
    const flares = model.modelLights?.length > 0 ? createLightFlares(three, { capacity: 32, material: flareMaterial() })
      : null;
    if (flares !== null) model.object.add(flares.object);
    detailHeld = { key: detail.key, code: detail.code ?? null, level, model, shadows, contact, idleSince: null, flares,
      builtAt: time, logoTexture: detail.livery.logoTexture ?? null, readyOn: null, airframe, loaded,
      detail: { spec: detail.spec, livery: detail.livery } };
    requestLogo(detail.livery);
    return detailHeld;
  }

  // Poses and draws the detailed aircraft of the plan, if any, in its own frame; schedules the next blink.
  function renderDetail(detail, mainMatrix, target, time) {
    detailDrawn = null;
    if (detail == null || detailScene === null) {
      if (detailHeld !== null) hideDetail(detailHeld, time);
      return;
    }
    const held = detailModel(detail, time);
    held.idleSince = null;
    // Modelos 3D v2 (PR 3): its registration's cell, once lent (the procedural model paints its own on its canvas).
    held.airframe?.setRegistration?.(liveryTextures?.registrations?.slotOf(normalizeRegistration(detail.registration)) ?? -1);
    const frame = mercatorFrame([detail.lon, detail.lat]);
    detailCamera.projectionMatrix.fromArray(mainMatrix).multiply(new three.Matrix4().fromArray(frame.matrix));
    detailCamera.projectionMatrixInverse.copy(detailCamera.projectionMatrix).invert();
    // The floor of the zoom (minModelPx) applies to it as to the traffic: never a speck at a far zoom.
    const length = detail.spec.lengthM;
    const scale = floorM > 0 && !detail.onStand ? Math.min(MAX_MODEL_SCALE, Math.max(1, floorM / length)) : 1;
    held.model.object.matrix.fromArray(poseMatrix({
      z: detail.heightM, headingDeg: detail.headingDeg, pitchDeg: detail.pitchDeg, bankDeg: detail.bankDeg,
      pivotY: held.model.pivot.y, pivotZ: held.model.pivot.z, scale,
    }));
    held.model.object.matrixWorldNeedsUpdate = true;
    held.model.object.visible = true;
    // Modelos 3D v2 (PR 2): its whole pose cast along the sun, lighter as it climbs; the depth pass the same matrix.
    held.shadows.forEach(({ colour, depth }, layer) => {
      sunShadowPose(castPenumbra[layer], held.model.object.matrix.elements, colour.matrix.elements);
      depth.matrix.copy(colour.matrix);
      colour.matrixWorldNeedsUpdate = true;
      depth.matrixWorldNeedsUpdate = true;
    });
    detailShadowMaterial().opacity = layerOpacity(DETAIL_SHADOW.opacity * sunShadowStrength(detail.heightM), SHADOW_LAYERS);
    showShadows(held, quality.shadows);
    // M4: its contact shadow, scaled as the model and fading as it climbs.
    const strength = contactShadowStrength(detail.heightM);
    const size = contactShadowSize(detail.spec, detail.heightM);
    held.contact.matrix.fromArray(contactShadowMatrix({ headingDeg: detail.headingDeg, alongM: size.alongM * scale,
      acrossM: size.acrossM * scale }));
    held.contact.matrixWorldNeedsUpdate = true;
    held.contact.material.color.setScalar(strength);
    held.contact.visible = quality.shadows && strength > 0;
    const moving = detail.gsMs > 0.5 || detail.lights?.beacon === true;
    // SEG-12: how far the eye is from the model, in the model's own metres, so that its lights stay points up close;
    // and (1-dic) the eye in the model's own frame, so each lamp shrinks for its own distance (eyeInModel).
    const eye = eyeInFrame(detailCamera.projectionMatrixInverse.elements);
    const viewDistanceM = eye === null ? null
      : Math.hypot(eye[0], eye[1], eye[2] - detail.heightM) / scale;
    const viewEye = eye === null ? null : eyeInModel(eye, held.model.object.matrix.elements);
    // PR 4: its moving parts' drivers at this frame (attitude.js: partsAt) or the laboratory's, its spin's phase and its
    // lights; its own lights' flares and, by night, the pools of its lamps.
    const drivers = partsOverride === null ? partsAt(detail.drivers ?? null, time) : null;
    const parts = drivers === null && partsOverride === null ? null
      : instanceStateOf({ ...(drivers ?? {}), id: detail.id, lights: detail.lights ?? null, ground: detail.heightM <= 0 });
    held.model.setState({ gearDown: detail.gearDown, lights: detail.lights ?? {}, timeMs: time, night,
      propellerRpm: moving ? PROPELLER_RPM : 0, viewDistanceM, viewEye,
      parts: detail.drivers == null && partsOverride === null ? null : parts });
    if (held.airframe?.spins === true && (parts?.spin ?? (moving ? 1 : 0)) > 0) spinningDrawn = true;
    if (held.loaded?.extras?.parts?.length > 0 && partsOverride === null && driversMoving(detail.drivers ?? null, time)) {
      spinningDrawn = true;
    }
    syncHeroLights(held, parts, eyeInFrame(detailCamera.projectionMatrixInverse.elements), detail.lights ?? null);
    // HOTFIX-3D: drawn once its programs are ready; until then the map draws again when they are.
    if (held.readyOn !== renderer) {
      const ready = [held.model.object, held.shadows[0].depth, held.shadows[0].colour, held.contact]
        .map(object => precompiled(object, detailScene, detailCamera)).every(Boolean);
      if (!ready) return;
      held.readyOn = renderer;
    }
    writeEye(eye);
    renderer.render(detailScene, detailCamera);
    detailDrawn = held;
    const wait = nextBlinkInMs(time, detail.lights ?? {});
    if (Number.isFinite(wait) && blinkTimer === null) {
      blinkTimer = setTimeout(() => {
        blinkTimer = null;
        if (!removed) map?.triggerRepaint();
      }, wait);
    }
    if (target === null) return;
  }

  // PR 4: the detailed aircraft's own lights, as flares in its frame, and by night the pools of its lamps.
  function syncHeroLights(held, parts, eye, attitudeLights) {
    const lights = held.model.modelLights ?? [];
    if (held.flares === null || held.flares === undefined || lights.length === 0) {
      heroPools?.write([]);
      return;
    }
    const bits = parts?.lights ?? lightBits(lightsOfAttitude(attitudeLights));
    const modelParts = held.loaded?.extras?.parts ?? [];
    flareMaterial();
    held.flares.write(modelFlareRows(lights, bits, { parts: modelParts, state: parts }));
    if (!night) {
      heroPools?.write([]);
      return;
    }
    const matrix = held.model.object.matrix.elements;
    const lamps = [];
    for (const light of lights) {
      const style = lightStyle(light.kind);
      if (!style.lamp || (style.bits & bits) === 0 || light.dir == null || light.kind.startsWith('wing')
        || light.kind.startsWith('logo')) continue;
      const posed = posedLight(light, modelParts, parts);
      const pos = [0, 1, 2].map(i => matrix[i] * posed.pos[0] + matrix[4 + i] * posed.pos[1] + matrix[8 + i] * posed.pos[2]
        + matrix[12 + i]);
      const turned = [0, 1, 2].map(i => matrix[i] * posed.dir[0] + matrix[4 + i] * posed.dir[1] + matrix[8 + i] * posed.dir[2]);
      const length = Math.hypot(...turned) || 1;
      lamps.push({ kind: light.kind, pos, dir: turned.map(value => value / length), coneDeg: light.coneDeg });
    }
    const pools = nearestPools([{ eyeDistanceM: eye === null ? 0 : Math.hypot(...eye), lamps }]);
    if (pools.length > 0 && heroPools === null) {
      heroPools = createLightPools(three, { capacity: 2 });
      detailScene.add(heroPools.object);
    }
    heroPools?.write(pools);
  }

  function syncLighting() {
    const sun = getSun();
    const direction = isSun(sun) ? skyDirection(sun) : null;
    if (appliedSun !== undefined && sameSun(appliedSun, direction)) return;
    appliedSun = direction;
    const lighting = sceneLighting(sun, palette);
    hemisphere.color.setRGB(...lighting.hemisphere.skyColor);
    hemisphere.groundColor.setRGB(...lighting.hemisphere.groundColor);
    hemisphere.intensity = lighting.hemisphere.intensity;
    sunLight.color.setRGB(...lighting.directional.color);
    sunLight.intensity = lighting.directional.intensity;
    // A directional light shines from its position toward its target, which stays at the origin.
    sunLight.position.set(...lighting.directional.direction);
    // The detailed aircraft's scene has the same light; its halos glow brighter by night.
    detailHemisphere.color.copy(hemisphere.color);
    detailHemisphere.groundColor.copy(hemisphere.groundColor);
    detailHemisphere.intensity = hemisphere.intensity;
    detailSun.color.copy(sunLight.color);
    detailSun.intensity = sunLight.intensity;
    detailSun.position.copy(sunLight.position);
    night = lighting.phase !== 'day';
    // Modelos 3D v2: the sky the models reflect, the map's at the same sun (aircraft/skyLight.js).
    writeSkyUniforms(modelUniforms, skyUniforms(sun, skyPalette, { theme }));
    // Modelos 3D v2 (PR 3): the cabins' windows glow from sunset on (aircraft/cabinPaint.js).
    modelUniforms.occCabinLight.value = cabinLightLevel(sun);
    // Modelos 3D v2 (PR 2): the shadows cast along this sun, the traffic's written again (the detailed aircraft's are
    // every frame).
    castShadow = sunShadowMatrix(direction);
    castPenumbra = penumbraMatrices(direction);
    castElevationDeg = castShadow[8] === 0 && castShadow[9] === 0 ? null
      : Math.max(sun.elevationDeg, SUN_SHADOW.minElevationDeg);
    for (const held of meshes.values()) writeCastShadows(held);
  }

  // Modelos 3D v2: the eye of the camera about to draw, in its frame (instancePlan.js: eyeInFrame), for the models'
  // view vectors; a projection without one keeps the last.
  function writeEye(eye) {
    if (eye !== null) modelUniforms.occEye.value.set(eye[0], eye[1], eye[2]);
  }

  // Modelos 3D v2: the models move to the shading tier wanted (setQuality's `shading`) only once every one drawn has
  // its programs ready in it (the warm-up's, or compiled now in the background): never a frame that waits for one.
  function syncShading() {
    const tier = quality.shading;
    if (tier === appliedShading) return;
    let ready = true;
    for (const held of meshes.values()) {
      if (held.level === 'l1' && held.model != null && !l1Ready(held.model, held.spec, tier)) ready = false;
    }
    for (const held of [detailHeld, detailSpare]) {
      if (held?.loaded != null && !l2Ready(held.loaded, held.detail, tier)) ready = false;
    }
    if (!ready) return;
    appliedShading = tier;
    for (const held of meshes.values()) {
      if (held.level !== 'l1' || held.model == null) continue;
      held.material = liveryMaterialOf(held.model, held.spec, tier);
      held.mesh.material = held.material;
    }
    for (const held of [detailHeld, detailSpare]) {
      if (held?.airframe == null) continue;
      held.airframe.setShading(tier);
      held.readyOn = null;
    }
  }

  function replaceRenderer(nextContext) {
    const previous = renderer;
    renderer = null;
    if (previous !== null) {
      try {
        previous.dispose();
      } catch {
        // A renderer of a lost context may fail to free what the GPU has already dropped.
      }
    }
    context = nextContext;
    try {
      renderer = createRenderer({ canvas: map.getCanvas(), context: nextContext });
      renderer.autoClear = false;
      // Modelos 3D v2: Neutral tone mapping (Khronos PBR Neutral), set before any program compiles (it is part of their
      // keys): it shapes the models' PBR materials, which reflect the sky. What must keep its exact colour (lights,
      // halos, lines, rings, tags, shadows, the procedural aircraft, the Lambert models) says toneMapped: false.
      if (three.NeutralToneMapping !== undefined) {
        renderer.toneMapping = three.NeutralToneMapping;
        renderer.toneMappingExposure = 1;
      }
      // HOTFIX-3D: outside development and the tests three reads no program's log, so no draw waits for one.
      if (renderer.debug != null) renderer.debug.checkShaderErrors = checkShaderErrors === true;
    } catch (error) {
      renderer = null;
      if (!warned) {
        warned = true;
        console.warn('The 3D aircraft could not be drawn; the map keeps its 2D aircraft.', error);
      }
    }
    rebuild = renderer === null;
    // Programs belong to a renderer: a new one compiles them again, in the background.
    compiled = new WeakSet();
    compiling = new Set();
    readyAirframes = new Set();
    warmDone = new Set();
    warmWaiting = new Set();
    stopModelWarm();
    // Modelos 3D v2 (PR 3): the new renderer has none of the registration atlas; its first upload carries it whole.
    liveryTextures?.registrations?.restart();
    if (renderer !== null) {
      scheduleWarmUp();
      scheduleModelWarm();
    }
  }

  // On a map whose context works but without a renderer, the layer draws and picks nothing. It reports every change of
  // that state, last in each lifecycle call, so that the map shows its 2D aircraft again while the layer has failed.
  function reportFailed() {
    const next = !removed && !lost && renderer === null;
    if (next === failed) return;
    failed = next;
    onFailedChange?.(failed);
  }

  function onContextLost() {
    lost = true;
    rebuild = true;
    // Nothing draws while the context is lost: the map shows the 2D symbols again (HOTFIX-3D).
    setDrawn(NOTHING_DRAWN);
    reportFailed();
  }

  function onContextRestored() {
    lost = false;
    if (removed || map === null) return;
    if (rebuild) replaceRenderer(context);
    map.triggerRepaint();
    reportFailed();
  }

  function listenTo(nextMap) {
    if (listening === nextMap) return;
    stopListening();
    nextMap.on('webglcontextlost', onContextLost);
    nextMap.on('webglcontextrestored', onContextRestored);
    listening = nextMap;
  }

  function stopListening() {
    if (listening === null) return;
    listening.off('webglcontextlost', onContextLost);
    listening.off('webglcontextrestored', onContextRestored);
    listening = null;
  }

  return {
    id: AIRCRAFT_3D_LAYER_ID,
    type: 'custom',
    renderingMode: '3d',

    onAdd(nextMap, nextContext) {
      if (scene === null) buildScene();
      const moved = nextMap !== map;
      listenTo(nextMap);
      map = nextMap;
      removed = false;
      // MapLibre adds a layer only with a working painter: a context it adds the layer on again is a working one.
      lost = false;
      if (renderer === null || rebuild || moved || nextContext !== context) replaceRenderer(nextContext);
      reportFailed();
    },

    render(frameContext, options) {
      if (removed || lost || renderer === null) return;
      const mainMatrix = options?.defaultProjectionData?.mainMatrix;
      if (mainMatrix == null) return;
      projection.fromArray(mainMatrix).multiply(frameMatrix);
      camera.projectionMatrix.copy(projection);
      camera.projectionMatrixInverse.copy(projection).invert();
      const time = now();
      // PR 4: the parts' clock (occTime), wrapped, the same for the offsets of this frame's spin phases.
      clockS = ((time / 1000) % OCC_TIME_WRAP_S + OCC_TIME_WRAP_S) % OCC_TIME_WRAP_S;
      modelUniforms.occTime.value = clockS;
      spinningDrawn = false;
      const answer = getInstances();
      noteWarmTypes(answer?.warm ?? null);
      // Before the meshes are made: a type that turns up now is made in the tier the models are drawn in.
      syncShading();
      if (levelsChanged()) copied = false;
      const changed = syncInstances(time, answer);
      syncRegistrations(answer, time, changed);
      syncFloor();
      frameEye = eyeInFrame(camera.projectionMatrixInverse.elements);
      viewportHeight = (frameContext ?? context)?.drawingBufferHeight ?? viewportHeight;
      flareMaterial();
      if (animateParts(time)) spinningDrawn = true;
      if (syncModelLights()) spinningDrawn = true;
      syncLabels(answer, frameContext ?? context, time);
      retireIdle(time);
      syncLighting();
      // state.reset() sets the viewport to the canvas: the drawing buffer's is set after it.
      const target = frameContext ?? context;
      const gated = gateScene();
      renderer.resetState();
      renderer.setViewport(0, 0, target.drawingBufferWidth, target.drawingBufferHeight);
      uploadAhead();
      writeEye(eyeInFrame(camera.projectionMatrixInverse.elements));
      renderer.render(scene, camera);
      const detail = answer?.detail ?? null;
      renderDetail(detail, mainMatrix, target, time);
      drawn = true;
      // HOTFIX-3D: only what this frame drew takes the place of its 2D symbol (an object still compiling did not).
      const detailKey = detailDrawn?.key ?? null;
      setDrawn({ detail: detailKey, keys: gated.keys,
        animated: gated.animated && (detail === null || detailKey === detail.key) });
      // PR 4: a fan or a propeller turning, or a moving part on its way, is drawn again next frame («siempre fluido»),
      // also with reduced motion.
      if (spinningDrawn && !removed) map?.triggerRepaint?.();
      // Forget the spin phases of aircraft no longer drawn.
      if (changed) {
        const ids = new Set();
        for (const held of meshes.values()) for (const id of held.ids ?? []) if (id !== null) ids.add(id);
        if (detail?.id != null) ids.add(detail.id);
        spinPhases.retain(ids);
      }
    },

    onRemove() {
      removed = true;
      drawn = false;
      // Taken off the map, the layer draws nothing; the map's controller knows it (no word needed).
      drawnState = NOTHING_DRAWN;
      stopListening();
      for (const held of meshes.values()) disposeHeld(held);
      meshes.clear();
      disposeDetail();
      detailDrawn = null;
      if (blinkTimer !== null) {
        clearTimeout(blinkTimer);
        blinkTimer = null;
      }
      l1Flares?.dispose();
      l1Flares = null;
      heroPools?.dispose();
      heroPools = null;
      detailScene?.clear();
      detailScene = null;
      contactMesh?.dispose();
      contactGeometry?.dispose();
      contactMaterial?.dispose();
      contactGroup = null;
      contactGeometry = null;
      contactMaterial = null;
      contactMesh = null;
      contactCapacity = 0;
      contactCount = 0;
      contactBase = NO_FLOATS;
      contactFloors = NO_FLOATS;
      detailCamera = null;
      detailHemisphere = null;
      detailSun = null;
      sprites?.dispose();
      sprites = null;
      labels?.dispose();
      labels = null;
      tellTags([]);
      liveryTextures?.dispose();
      liveryTextures = null;
      registrationAtlas = null;
      registrationHero = null;
      // HOTFIX-3D: the warm-up, the probes and the shared materials go with the layer.
      cancelWarm?.();
      cancelWarm = null;
      warmed?.dispose();
      warmed = null;
      stopModelWarm();
      warmDone = new Set();
      warmWaiting = new Set();
      for (const probe of probes.values()) probe.dispose();
      probes.clear();
      for (const item of shared.values()) item.dispose();
      shared.clear();
      if (scene !== null) {
        lines.geometry.dispose();
        lineMaterial.dispose();
        material.dispose();
        scene.clear();
      }
      scene = null;
      camera = null;
      material = null;
      hemisphere = null;
      sunLight = null;
      lines = null;
      lineMaterial = null;
      if (renderer !== null) {
        try {
          renderer.dispose();
        } catch {
          // Nothing is left to free on a lost context.
        }
      }
      renderer = null;
      map = null;
      context = null;
      rebuild = false;
      reportFailed();
    },

    pick(point) {
      if (removed || lost || renderer === null || !drawn || map === null) return null;
      const x = Array.isArray(point) ? point[0] : point?.x;
      const y = Array.isArray(point) ? point[1] : point?.y;
      const canvas = map.getCanvas();
      const width = canvas?.clientWidth;
      const height = canvas?.clientHeight;
      if (!finite(x) || !finite(y) || !(width > 0) || !(height > 0)) return null;
      const ndcX = (2 * x) / width - 1;
      const ndcY = 1 - (2 * y) / height;
      near.set(ndcX, ndcY, -1).applyMatrix4(camera.projectionMatrixInverse);
      far.set(ndcX, ndcY, 1).applyMatrix4(camera.projectionMatrixInverse).sub(near);
      if (![near.x, near.y, near.z, far.x, far.y, far.z].every(Number.isFinite) || far.lengthSq() === 0) return null;
      // The detailed aircraft first, in its own frame (its lights and halos are no aircraft).
      if (detailDrawn !== null && detailCamera !== null) {
        const detailNear = new three.Vector3(ndcX, ndcY, -1).applyMatrix4(detailCamera.projectionMatrixInverse);
        const detailFar = new three.Vector3(ndcX, ndcY, 1).applyMatrix4(detailCamera.projectionMatrixInverse).sub(detailNear);
        if ([detailNear.x, detailNear.y, detailNear.z, detailFar.x, detailFar.y, detailFar.z].every(Number.isFinite)
          && detailFar.lengthSq() > 0) {
          raycaster.set(detailNear, detailFar.normalize());
          const hit = raycaster.intersectObject(detailDrawn.model.object, true)
            .find(item => item.object.visible && item.object.name !== 'light' && item.object.name !== 'halo');
          const id = getInstances()?.detail?.id;
          if (hit && id != null) return { kind: 'aircraft', id };
        }
      }
      raycaster.set(near, far.normalize());
      const targets = [...meshes.values()].filter(held => held.mesh.count > 0).map(held => held.mesh);
      for (const hit of raycaster.intersectObjects(targets, false)) {
        const id = meshes.get(hit.object.userData.key)?.ids[hit.instanceId];
        if (id != null) return { kind: 'aircraft', id };
      }
      // The sprites (PR M2), on the CPU: the silhouette whose centre is nearest the pointer, within its size; then the
      // tags, where this frame drew them.
      const toPixel = pixelMapper(width, height);
      const spriteId = sprites?.pick(x, y, toPixel) ?? labels?.pick(x, y, toPixel) ?? null;
      return spriteId === null ? null : { kind: 'aircraft', id: spriteId };
    },

    setQuality({ shadows, dropLines, detail, shading } = {}) {
      if (typeof shadows === 'boolean') quality.shadows = shadows;
      if (typeof dropLines === 'boolean') quality.dropLines = dropLines;
      if (detail === 'l1' || detail === 'l2') quality.detail = detail;
      if (SHADING_TIERS.includes(shading) && shading !== quality.shading) {
        quality.shading = shading;
        // The warm-up compiles the tier now wanted too (warmSteps).
        scheduleModelWarm();
      }
      for (const held of meshes.values()) applyCount(held);
      applyContactCount();
      if (lines !== null) lines.visible = quality.dropLines;
      if (!removed) map?.triggerRepaint();
      return { ...quality };
    },

    /** HOTFIX-3D: what the last frame really drew, `{ detail, keys, animated }` (see above). */
    drawnNow: () => drawnState,

    /**
     * Modelos 3D v2 (PR 4), the laboratory: forces the moving parts and the lights of every model, `{ gear, flap,
     * spoiler, reverser, spin, lights }` (drivers 0 to 1; lights as attitude.js gives them), or null to follow the
     * aircraft again. The map draws again.
     */
    setPartsOverride(override) {
      partsOverride = override == null ? null : Object.freeze({ ...override });
      copied = false;
      if (!removed) map?.triggerRepaint?.();
    },

    stats() {
      let instances = 0;
      let triangles = 0;
      let drawCalls = 0;
      let modelled = 0;
      for (const held of meshes.values()) {
        if (held.level === 'l1' && held.mesh.count > 0) modelled += 1;
        instances += held.mesh.count;
        triangles += held.mesh.count * held.triangles;
        if (held.mesh.count > 0) drawCalls += 1;
        // A type at L1: its shadows, in its procedural model.
        const shadows = held.shadow?.mesh?.count ?? 0;
        if (shadows > 0) {
          instances += shadows;
          triangles += 2 * shadows * held.shadow.triangles;
          drawCalls += 2;
        }
      }
      if (lines !== null && lines.visible && lines.geometry.drawRange.count > 0) drawCalls += 1;
      const contacts = contactMesh?.count ?? 0;
      if (contacts > 0) drawCalls += 1;
      // PR 4: the L1 models' flares and the pools of light (one draw call each), and their moving parts.
      const l1FlareCount = l1Flares?.count ?? 0;
      if (l1FlareCount > 0) drawCalls += 1;
      // The hero's flares are drawn with it (its draw call is counted with the detailed aircraft's, below).
      const heroFlares = detailDrawn?.flares?.object?.visible ? detailDrawn.flares.count : 0;
      const flares = l1FlareCount + heroFlares;
      const pools = heroPools?.count ?? 0;
      if ((heroPools?.count ?? 0) > 0) drawCalls += 1;
      let parts = 0;
      for (const held of meshes.values()) {
        if (held.level === 'l1' && held.mesh.count > 0) parts += held.model?.extras?.parts?.length ?? 0;
      }
      // The sprites of the animated traffic (PR M2): one draw call for all of them.
      const spriteCount = sprites?.stats().count ?? 0;
      if (spriteCount > 0) drawCalls += 1;
      const labelStats = labels?.stats() ?? null;
      if (labelStats !== null && (labelStats.count > 0 || labelStats.ring)) drawCalls += 1;
      // The detailed aircraft (CN-30): what of it is on screen.
      let detail = null;
      if (detailDrawn !== null) {
        let detailTriangles = 0;
        let detailCalls = 0;
        detailDrawn.model.object.traverseVisible(node => {
          // PR 4: its own lights' flares (a Points object in its frame) are one draw call more, without triangles.
          if (node.isPoints) {
            detailCalls += 1;
            return;
          }
          if (!node.isMesh) return;
          const index = node.geometry.getIndex();
          detailTriangles += (index === null ? node.geometry.getAttribute('position').count : index.count) / 3;
          detailCalls += 1;
        });
        // Its shadow's layers, two passes each.
        if (detailDrawn.shadows[0].colour.visible) detailCalls += 2 * SHADOW_LAYERS;
        if (detailDrawn.contact.visible) detailCalls += 1;
        triangles += detailTriangles;
        drawCalls += detailCalls;
        detail = { key: detailDrawn.key, triangles: detailTriangles, drawCalls: detailCalls,
          // PR 4: the hero model's own triangles and its moving parts.
          ...(detailDrawn.loaded?.triangles > 0 ? { heroTriangles: detailDrawn.loaded.triangles,
            parts: detailDrawn.loaded.extras?.parts?.length ?? 0 } : {}),
          textured: detailDrawn.model.textured, ...(detailDrawn.level === 'procedural' ? {} : { level: detailDrawn.level }) };
      }
      // HOTFIX-3D: how many programs three holds, with a renderer that says.
      const programs = renderer?.info?.programs;
      // `models`: how many types draw their L1 model (PR M5), when any does.
      // `castShadows` (Modelos 3D v2, PR 2): the elevation the shadows are cast from, null straight down.
      return { meshes: meshes.size, instances, contacts, triangles, drawCalls, lost, failed, shading: appliedShading,
        castShadows: { elevationDeg: castElevationDeg },
        // Modelos 3D v2 (PR 4): the hero's model triangles, the moving parts drawn (L1 types and hero), the pools of
        // light and the flares of the models' own lights.
        ...(detail?.heroTriangles > 0 ? { heroTriangles: detail.heroTriangles } : {}),
        ...(parts + (detail?.parts ?? 0) > 0 ? { parts: parts + (detail?.parts ?? 0) } : {}),
        ...(l1Flares === null && heroPools === null && heroFlares === 0 ? {} : { pools, flares }),
        ...(Array.isArray(programs) ? { programs: programs.length } : {}),
        ...(sprites === null && !spritesFailed ? {} : { sprites: spriteCount, spritesFailed }),
        ...(labelStats === null ? {} : { labels: labelStats.count }),
        ...(modelled > 0 ? { models: modelled } : {}), ...(detail === null ? {} : { detail }),
        // Modelos 3D v2 (PR 3): the registration atlas's cells lent, once it exists.
        ...(liveryTextures?.registrations ? { registrationSlots: liveryTextures.registrations.used() } : {}),
        // SEG-05: the types named to warm and how many of their models are made and compiled.
        ...(warmTypes.length === 0 ? {} : { warm: { types: [...warmTypes], ready: warmDone.size, done: warmFinished() } }) };
    },
  };
}
