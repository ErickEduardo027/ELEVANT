import { BLINK } from './aircraftDetail';
import { LIGHT_BITS } from './modelAircraft';
import { partMatrix, transformDirection, transformPoint } from './partsMath';

// Modelos 3D v2 (PR 4): the lights of the aircraft models, where each model places them (asset.extras.occ.lights,
// modelContract.js: LIGHT_KINDS). `three` is a parameter, as for the other aircraft modules (design J).
//
// - Flares: additive points, out of tone mapping (toneMapped false), so a light keeps its exact colour by day and by
//   night: the navigation lights (red left, green right, white tail) steady, the red beacons and the white strobes
//   blinking as the procedural model's do (aircraftDetail.js: BLINK) on the GPU's clock (occTime). One draw call for
//   the detailed aircraft (createLightFlares in its own frame) and one for every L1 model of the traffic.
// - Lamps: the landing, taxi and turn-off lights shine along their `dir` within their cone: their flare is bright only
//   to an eye inside the cone and fades outside it, and by night the followed or chosen aircraft's throw faint pools of
//   light on the ground (createLightPools, one draw call).
// - Which lights shine is the instance's state (attitude.js: lightsFor and phaseLightsFor, as LIGHT_BITS).

/** How the lights look: their colours (linear-ish sRGB, kept exact), sizes (px) and the pools' numbers. */
export const AIRCRAFT_LIGHTS = Object.freeze({
  colours: Object.freeze({
    red: Object.freeze([1, 0.16, 0.12]), green: Object.freeze([0.12, 1, 0.35]), white: Object.freeze([1, 1, 1]),
    beacon: Object.freeze([1, 0.23, 0.18]), lamp: Object.freeze([1, 0.95, 0.82]), logo: Object.freeze([1, 1, 0.92]),
  }),
  // The flare's diameter: `metres` across at the aircraft, never under `minPx` nor over `maxPx` (a point, not a ball).
  // 27 December 2026 (the owner: the lights in the background): it was 0.9 m and up to 18 px.
  metres: 0.6,
  minPx: 2,
  maxPx: 9,
  // The share of its glow a steady light keeps by day (the sun outshines it), and a blink or a lamp by day and by night.
  dayShare: 0.15,
  brightDay: 0.45,
  brightNight: 0.7,
  // A lamp seen from outside its cone keeps this share of its glow.
  offAxis: 0.08,
  // The pools: only the followed or chosen aircraft's, `poolStrength` bright at their middle, below this height, this far ahead at most.
  poolAircraft: 1,
  poolStrength: 0.2,
  poolMaxHeightM: 80,
  poolMaxReachM: 160,
  poolLevelM: 0.08,
});

/** The most aircraft whose lamps throw pools of light at once. */
export const POOL_LIMIT = AIRCRAFT_LIGHTS.poolAircraft;

const BLINK_CODES = Object.freeze({ steady: 0, beacon: 1, strobe: 2 });

/**
 * How a light of a `kind` (LIGHT_KINDS) shines: `{ colour, blink, bits, lamp }`: its colour, its blink (steady, beacon
 * or strobe), the LIGHT_BITS that turn it on (any of them) and whether it is a lamp (it shines along its `dir`).
 */
export function lightStyle(kind) {
  const { colours } = AIRCRAFT_LIGHTS;
  if (kind === 'nav-left') return { colour: colours.red, blink: 'steady', bits: LIGHT_BITS.nav, lamp: false };
  if (kind === 'nav-right') return { colour: colours.green, blink: 'steady', bits: LIGHT_BITS.nav, lamp: false };
  if (kind === 'nav-tail') return { colour: colours.white, blink: 'steady', bits: LIGHT_BITS.nav, lamp: false };
  if (kind.startsWith('beacon')) return { colour: colours.beacon, blink: 'beacon', bits: LIGHT_BITS.beacon, lamp: false };
  if (kind.startsWith('strobe')) return { colour: colours.white, blink: 'strobe', bits: LIGHT_BITS.strobe, lamp: false };
  if (kind === 'landing-nose') {
    return { colour: colours.lamp, blink: 'steady', bits: LIGHT_BITS.landing | LIGHT_BITS.taxi, lamp: true };
  }
  if (kind.startsWith('landing')) return { colour: colours.lamp, blink: 'steady', bits: LIGHT_BITS.landing, lamp: true };
  if (kind === 'taxi' || kind.startsWith('turnoff')) {
    return { colour: colours.lamp, blink: 'steady', bits: LIGHT_BITS.taxi, lamp: true };
  }
  if (kind.startsWith('logo')) return { colour: colours.logo, blink: 'steady', bits: LIGHT_BITS.logo, lamp: true };
  if (kind.startsWith('wing')) return { colour: colours.lamp, blink: 'steady', bits: LIGHT_BITS.wing, lamp: true };
  return { colour: colours.white, blink: 'steady', bits: LIGHT_BITS.nav, lamp: false };
}

/** Whether a light of a `kind` shines with the instance's lights `bits` (LIGHT_BITS). */
export const lightOn = (kind, bits) => (lightStyle(kind).bits & (Number.isInteger(bits) ? bits : 0)) !== 0;

/** The beacon's phase of a light: the bottom one flashes half a period after the top one. */
const phaseOf = kind => (kind === 'beacon-bottom' ? 0.5 : 0);

/**
 * A light's place and direction in its model's frame with its part posed by `state` (partsMath.js: partMatrix; the
 * part's `parts` of the model), `{ pos, dir }` (dir null for a light without one).
 */
export function posedLight(light, parts = [], state = null, seconds = 0) {
  const part = light.part > 0 ? parts.find(item => item.id === light.part) ?? null : null;
  if (part === null || state === null) return { pos: light.pos, dir: light.dir ?? null };
  const m = partMatrix(part, state, seconds);
  return { pos: transformPoint(m, light.pos), dir: light.dir ? transformDirection(m, light.dir) : null };
}

/** Whether a flare blinks on at `timeMs` (what the GPU does, in JavaScript): beacon, strobe or steady. */
export function flareOn(blink, timeMs, phase = 0) {
  if (blink === 'beacon') {
    const t = (((timeMs + phase * BLINK.beaconPeriodMs) % BLINK.beaconPeriodMs) + BLINK.beaconPeriodMs) % BLINK.beaconPeriodMs;
    return t < BLINK.beaconOnMs;
  }
  if (blink === 'strobe') {
    const t = ((timeMs % BLINK.strobePeriodMs) + BLINK.strobePeriodMs) % BLINK.strobePeriodMs;
    return BLINK.strobeFlashes.some(([from, to]) => t >= from && t < to);
  }
  return true;
}

/**
 * How bright a lamp looks from `eye` (frame metres): 1 inside its cone (`coneDeg` full angle along `dir`), fading over
 * a quarter of the cone's half angle to AIRCRAFT_LIGHTS.offAxis outside; 1 for a light without a direction.
 */
export function lampGlow(pos, dir, coneDeg, eye) {
  if (dir == null || !(coneDeg > 0) || eye == null) return 1;
  const to = [eye[0] - pos[0], eye[1] - pos[1], eye[2] - pos[2]];
  const length = Math.hypot(...to);
  if (!(length > 0)) return 1;
  const cos = (to[0] * dir[0] + to[1] * dir[1] + to[2] * dir[2]) / length;
  const half = (coneDeg * Math.PI) / 360;
  const inner = Math.cos(half);
  const outer = Math.cos(half * 1.25);
  const t = Math.min(1, Math.max(0, (cos - outer) / Math.max(1e-6, inner - outer)));
  return AIRCRAFT_LIGHTS.offAxis + (1 - AIRCRAFT_LIGHTS.offAxis) * t * t * (3 - 2 * t);
}

const f = value => (Number.isInteger(value) ? `${value}.0` : String(value));

/** The GLSL of the flares: the vertex and fragment shaders of their ShaderMaterial. */
export const FLARE_VERTEX = `
attribute vec3 occLightColour;
attribute vec4 occLightDir;
attribute vec3 occLightBlink;
uniform float occTime;
uniform vec3 occEye;
uniform float occViewportHeight;
uniform float occLightNight;
varying vec3 vColour;
varying float vGlow;

float occFlareOn(float blink, float phase) {
  float ms = occTime * 1000.0;
  if (blink > 1.5) {
    float t = mod(ms, ${f(BLINK.strobePeriodMs)});
    return (t < ${f(BLINK.strobeFlashes[0][1])} || (t >= ${f(BLINK.strobeFlashes[1][0])} && t < ${f(BLINK.strobeFlashes[1][1])}))
      ? 1.0 : 0.0;
  }
  if (blink > 0.5) return mod(ms + phase * ${f(BLINK.beaconPeriodMs)}, ${f(BLINK.beaconPeriodMs)}) < ${f(BLINK.beaconOnMs)}
    ? 1.0 : 0.0;
  return 1.0;
}

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 clip = projectionMatrix * viewMatrix * world;
  vec4 above = projectionMatrix * viewMatrix * (world + vec4(0.0, 0.0, ${f(AIRCRAFT_LIGHTS.metres)}, 0.0));
  float pixels = clip.w > 0.0 && above.w > 0.0
    ? length(above.xy / above.w - clip.xy / clip.w) * 0.5 * occViewportHeight : 0.0;
  float on = occLightBlink.z * occFlareOn(occLightBlink.x, occLightBlink.y);
  float glow = 1.0;
  if (occLightDir.w > 0.0) {
    vec3 dir = normalize(mat3(modelMatrix) * occLightDir.xyz);
    float cosine = dot(dir, normalize(occEye - world.xyz));
    float inner = occLightDir.w;
    float outer = cos(acos(inner) * 1.25);
    float t = clamp((cosine - outer) / max(1e-6, inner - outer), 0.0, 1.0);
    glow = ${f(AIRCRAFT_LIGHTS.offAxis)} + ${f(1 - AIRCRAFT_LIGHTS.offAxis)} * t * t * (3.0 - 2.0 * t);
  } else if (occLightBlink.x < 0.5) {
    glow = mix(${f(AIRCRAFT_LIGHTS.dayShare)}, 1.0, occLightNight);
  }
  if (occLightDir.w > 0.0 || occLightBlink.x > 0.5) {
    glow *= mix(${f(AIRCRAFT_LIGHTS.brightDay)}, ${f(AIRCRAFT_LIGHTS.brightNight)}, occLightNight);
  }
  vGlow = on * glow;
  vColour = occLightColour;
  gl_Position = clip;
  gl_PointSize = vGlow > 0.0 ? clamp(pixels, ${f(AIRCRAFT_LIGHTS.minPx)}, ${f(AIRCRAFT_LIGHTS.maxPx)}) : 0.0;
}
`;

export const FLARE_FRAGMENT = `
varying vec3 vColour;
varying float vGlow;

void main() {
  vec2 centre = gl_PointCoord - vec2(0.5);
  float r2 = dot(centre, centre) * 4.0;
  if (vGlow <= 0.0 || r2 > 1.0) discard;
  float core = exp(-r2 * 6.0);
  gl_FragColor = vec4(mix(vColour, vec3(1.0), core * 0.6) * vGlow, (0.2 + 0.6 * core) * vGlow);
}
`;

/** The program keys of the lights' materials (one program each, compiled in the layer's warm-up). */
export const LIGHT_PROGRAM_KEYS = Object.freeze({ flares: 'occ-aircraft-flares', pools: 'occ-aircraft-light-pools' });

/**
 * The flares' material: additive, out of tone mapping, depth tested but never written. `uniforms` the layer's shared
 * model uniforms (liveryMaterial.js: createModelUniforms, for occTime and occEye); its own `occViewportHeight` and
 * `occLightNight` (1 by night) in `material.uniforms`.
 */
export function createFlareMaterial(three, uniforms = null) {
  const material = new three.ShaderMaterial({
    uniforms: {
      occTime: uniforms?.occTime ?? { value: 0 },
      occEye: uniforms?.occEye ?? { value: new three.Vector3(0, 0, 1e5) },
      occViewportHeight: { value: 900 },
      occLightNight: { value: 0 },
    },
    vertexShader: FLARE_VERTEX,
    fragmentShader: FLARE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: three.AdditiveBlending,
  });
  material.toneMapped = false;
  material.name = 'aircraft-flares';
  material.customProgramCacheKey = () => LIGHT_PROGRAM_KEYS.flares;
  return material;
}

/**
 * A set of flares, `capacity` at most, in one Points object: `{ object, count, write(rows), dispose }`. `write(rows)`
 * takes `{ pos, dir, coneDeg, colour, blink, phase, on }` per flare (in the object's frame) and answers how many it
 * drew; one draw call for all.
 */
export function createLightFlares(three, { capacity = 64, material }) {
  let size = Math.max(1, capacity);
  const geometry = new three.BufferGeometry();
  const object = new three.Points(geometry, material);
  object.name = 'aircraft-flares';
  object.frustumCulled = false;
  object.matrixAutoUpdate = false;
  object.renderOrder = 5;
  function allocate(next) {
    size = next;
    const attribute = (name, width) => {
      const made = new three.BufferAttribute(new Float32Array(width * size), width);
      made.setUsage?.(three.DynamicDrawUsage);
      geometry.setAttribute(name, made);
    };
    attribute('position', 3);
    attribute('occLightColour', 3);
    attribute('occLightDir', 4);
    attribute('occLightBlink', 3);
  }
  allocate(size);
  const flares = {
    object,
    count: 0,
    write(rows) {
      if (rows.length > size) allocate(2 ** Math.ceil(Math.log2(rows.length)));
      const position = geometry.getAttribute('position');
      const colour = geometry.getAttribute('occLightColour');
      const dir = geometry.getAttribute('occLightDir');
      const blink = geometry.getAttribute('occLightBlink');
      rows.forEach((row, at) => {
        position.array.set(row.pos, 3 * at);
        colour.array.set(row.colour, 3 * at);
        const lamp = row.dir != null && row.coneDeg > 0;
        dir.array.set(lamp ? [...row.dir, Math.cos((row.coneDeg * Math.PI) / 360)] : [0, 0, 1, 0], 4 * at);
        blink.array.set([BLINK_CODES[row.blink] ?? 0, row.phase ?? 0, row.on ? 1 : 0], 3 * at);
      });
      for (const attribute of [position, colour, dir, blink]) attribute.needsUpdate = true;
      geometry.setDrawRange(0, rows.length);
      flares.count = rows.length;
      object.visible = rows.length > 0;
      return rows.length;
    },
    dispose() {
      object.removeFromParent();
      geometry.dispose();
    },
  };
  return flares;
}

/**
 * The flares of one model's lights (asset.extras.occ.lights) with the instance's lights `bits`, in the model's frame
 * (or through the column-major `matrix` into another, as the instanced L1 models are): rows for createLightFlares.
 * `parts` and `state` pose a light on a moving part.
 */
export function modelFlareRows(lights, bits, { matrix = null, parts = [], state = null, out = [] } = {}) {
  for (const light of lights ?? []) {
    const style = lightStyle(light.kind);
    const on = (style.bits & bits) !== 0;
    if (!on) continue;
    let { pos, dir } = posedLight(light, parts, state);
    if (matrix !== null) {
      pos = transformPoint(matrix, pos);
      if (dir) {
        const turned = transformDirection(matrix, dir);
        const length = Math.hypot(...turned) || 1;
        dir = turned.map(value => value / length);
      }
    }
    out.push({ pos, dir: style.lamp ? dir : null, coneDeg: style.lamp ? light.coneDeg ?? 40 : 0, colour: style.colour,
      blink: style.blink, phase: phaseOf(light.kind), on: true });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------- pools

export const POOL_VERTEX = `
attribute float occPoolStrength;
varying vec2 vPool;
varying float vStrength;

void main() {
  vPool = position.xy;
  vStrength = occPoolStrength;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

export const POOL_FRAGMENT = `
varying vec2 vPool;
varying float vStrength;

void main() {
  float r2 = dot(vPool, vPool);
  if (r2 > 1.0) discard;
  float fall = (1.0 - r2) * (1.0 - r2);
  gl_FragColor = vec4(vec3(1.0, 0.93, 0.78) * fall * vStrength * ${f(AIRCRAFT_LIGHTS.poolStrength)}, 1.0);
}
`;

/**
 * Where a lamp at `pos` (frame metres, z over the ground) shining along `dir` within `coneDeg` lights the ground:
 * `{ x, y, alongM, acrossM, headingRad, strength }`, or null when it reaches no ground near enough. A lamp level with
 * the ground (taxi lights) lights a patch some 25 m ahead.
 */
export function poolOf(pos, dir, coneDeg) {
  if (dir == null || !(pos[2] >= 0) || pos[2] > AIRCRAFT_LIGHTS.poolMaxHeightM) return null;
  const horizontal = Math.hypot(dir[0], dir[1]);
  if (!(horizontal > 1e-3)) return null;
  const down = -dir[2];
  let reach = down > 0.02 ? pos[2] / down : 25;
  reach = Math.min(AIRCRAFT_LIGHTS.poolMaxReachM, Math.max(6, Math.min(reach, 25 + pos[2] * 2)));
  const half = Math.tan(((Math.min(coneDeg ?? 40, 120)) * Math.PI) / 360);
  const acrossM = Math.min(30, Math.max(3, reach * half * 0.7));
  const alongM = Math.min(3 * acrossM, acrossM / Math.max(0.33, Math.min(1, down * 3 + 0.33)));
  const strength = Math.max(0, 1 - pos[2] / AIRCRAFT_LIGHTS.poolMaxHeightM);
  return { x: pos[0] + (dir[0] / horizontal) * reach, y: pos[1] + (dir[1] / horizontal) * reach, alongM, acrossM,
    headingRad: Math.atan2(dir[0], dir[1]), strength };
}

/**
 * The pools of light of the lamps on the ground by night: one InstancedMesh of discs (one draw call), additive, out
 * of tone mapping, `capacity` pools at most (two per aircraft: its landing and its taxi lamps).
 * `write(pools)` takes poolOf's answers (frame metres) and answers how many it drew.
 */
export function createLightPools(three, { capacity = 2 * POOL_LIMIT } = {}) {
  const disc = new three.CircleGeometry(1, 24);
  const strength = new three.InstancedBufferAttribute(new Float32Array(capacity), 1);
  strength.setUsage?.(three.DynamicDrawUsage);
  disc.setAttribute('occPoolStrength', strength);
  const material = new three.ShaderMaterial({ vertexShader: POOL_VERTEX, fragmentShader: POOL_FRAGMENT,
    transparent: true, depthWrite: false, depthTest: true, blending: three.AdditiveBlending });
  material.toneMapped = false;
  material.name = 'aircraft-light-pools';
  material.customProgramCacheKey = () => LIGHT_PROGRAM_KEYS.pools;
  const mesh = new three.InstancedMesh(disc, material, capacity);
  mesh.name = 'aircraft-light-pools';
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.renderOrder = 4;
  const pools = {
    object: mesh,
    material,
    count: 0,
    write(list) {
      const count = Math.min(capacity, list.length);
      const array = mesh.instanceMatrix.array;
      for (let at = 0; at < count; at += 1) {
        const pool = list[at];
        const c = Math.cos(pool.headingRad);
        const s = Math.sin(pool.headingRad);
        // The disc's x across and y along the lamp's heading (clockwise from +y), at the ground's level.
        array.set([pool.acrossM * c, -pool.acrossM * s, 0, 0, pool.alongM * s, pool.alongM * c, 0, 0, 0, 0, 1, 0,
          pool.x, pool.y, AIRCRAFT_LIGHTS.poolLevelM, 1], 16 * at);
        strength.array[at] = pool.strength;
      }
      mesh.instanceMatrix.needsUpdate = true;
      strength.needsUpdate = true;
      mesh.count = count;
      mesh.visible = count > 0;
      pools.count = count;
      return count;
    },
    dispose() {
      mesh.removeFromParent();
      disc.dispose();
      material.dispose();
    },
  };
  return pools;
}

/**
 * The pools of the aircraft `candidates` (`{ eyeDistanceM, lamps: [{ pos, dir, coneDeg, kind }] }`, frame metres,
 * lamps that shine now), for the POOL_LIMIT nearest to the eye: one pool per aircraft for its landing lamps and one for
 * its taxi lamps (their mean place and direction).
 */
export function nearestPools(candidates) {
  const sorted = [...candidates].filter(item => item.lamps.length > 0)
    .sort((a, b) => a.eyeDistanceM - b.eyeDistanceM).slice(0, POOL_LIMIT);
  const out = [];
  for (const item of sorted) {
    for (const group of ['landing', 'taxi']) {
      const lamps = item.lamps.filter(lamp => (group === 'landing' ? lamp.kind.startsWith('landing') && lamp.kind !== 'landing-nose'
        : lamp.kind === 'taxi' || lamp.kind === 'landing-nose' || lamp.kind.startsWith('turnoff')));
      if (lamps.length === 0) continue;
      const mean = index => lamps.reduce((sum, lamp) => sum + lamp.pos[index], 0) / lamps.length;
      const dirMean = index => lamps.reduce((sum, lamp) => sum + lamp.dir[index], 0) / lamps.length;
      const dir = [dirMean(0), dirMean(1), dirMean(2)];
      const length = Math.hypot(...dir) || 1;
      const pool = poolOf([mean(0), mean(1), mean(2)], dir.map(value => value / length),
        Math.max(...lamps.map(lamp => lamp.coneDeg ?? 40)));
      if (pool !== null) out.push(pool);
    }
  }
  return out;
}
