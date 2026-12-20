import {
  CHAIN_DRIVERS, DRIVER_CODES, DRIVER_REST, PART_KINDS, PART_SAMPLES, chainPivot, normalize, sampleChain,
  spinRevolutionsPerSecond,
} from './partsMath';

export { PART_KINDS };

// The moving parts of a v2 aircraft model on the GPU (plan «Modelos 3D v2»): one row of a float texture per part, read
// by the vertex shader of the model's material for the part of each vertex (its `_detail.y`, 0 rigid) and the drivers of
// its aircraft (the instance attributes occState: gear, flap, spoiler, reverser; occMisc.x: spin). `three` is a
// parameter of the builder, as for the other aircraft modules (design J: three travels in its own chunk).
//
// A row, RGBA32F texels from the left:
//   0  header: driver code (DRIVER_CODES), kind code (PART_KIND_CODES), blades (spinning) or steps (chain), turns per
//      second at full spin (spinning) or 0;
//   1  pivot: the point about which the pose is made rigid (chainPivot) or about which the part spins;
//   2  axis: of the chain's outermost rotation, or of the spin;
//   3 + 3k … 5 + 3k  sample k of the chain at t = k / (K − 1): the rows of its 3 × 4 matrix [A | b].
// Row 0 stands for the rigid airframe: identity samples that the shader never reads.

/** The texels of a row before its samples: header, pivot and axis. */
export const ROW_HEAD = 3;

/** At most this many parts (ids 1 … 63) per model. */
export const MAX_PART_ID = 63;

const IDENTITY_ROWS = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];

function checkIds(parts) {
  const seen = new Set();
  for (const part of parts) {
    if (!Number.isInteger(part.id) || part.id < 1 || part.id > MAX_PART_ID) {
      throw new Error(`parts: part «${part.name}» has id ${part.id} (1 … ${MAX_PART_ID})`);
    }
    if (seen.has(part.id)) throw new Error(`parts: two parts have id ${part.id}`);
    seen.add(part.id);
  }
}

/**
 * The texels of a model's parts: `{ data: Float32Array, width, height, samples }`, one row per id from 0 to the
 * largest (width 3 + 3K, height the largest id + 1). Throws on an id out of 1 … 63, a repeated id or a driver the shader
 * does not know.
 */
export function partTextureData(parts, samples = PART_SAMPLES) {
  checkIds(parts);
  const height = parts.reduce((top, part) => Math.max(top, part.id), 0) + 1;
  const width = ROW_HEAD + 3 * samples;
  const data = new Float32Array(width * height * 4);
  const texel = (row, column, values) => data.set(values, (row * width + column) * 4);
  for (let row = 0; row < height; row += 1) {
    texel(row, 2, [0, 0, 1, 0]);
    for (let k = 0; k < samples; k += 1) IDENTITY_ROWS.forEach((values, j) => texel(row, ROW_HEAD + 3 * k + j, values));
  }
  for (const part of parts) {
    const code = DRIVER_CODES[part.driver];
    if (!code) throw new Error(`parts: part «${part.name}» has driver ${part.driver}`);
    const kind = Math.max(0, PART_KINDS.indexOf(part.kind));
    if (part.driver === 'spin') {
      texel(part.id, 0, [code, kind, part.blades, spinRevolutionsPerSecond(part.blades)]);
      texel(part.id, 1, [...part.pivot, 0]);
      texel(part.id, 2, [...normalize(part.axis), 0]);
      continue;
    }
    const { pivot, axis } = chainPivot(part.chain);
    texel(part.id, 0, [code, kind, part.chain.length, 0]);
    texel(part.id, 1, [...pivot, 0]);
    texel(part.id, 2, [...axis, 0]);
    sampleChain(part.chain, samples).forEach((m, k) => {
      for (let j = 0; j < 3; j += 1) texel(part.id, ROW_HEAD + 3 * k + j, [m[j], m[4 + j], m[8 + j], m[12 + j]]);
    });
  }
  return { data, width, height, samples };
}

/**
 * The parts' texture of a model: a DataTexture RGBA32F of partTextureData, read texel by texel (NearestFilter, no
 * mipmaps). Bind it to the uniform `occParts` of PARTS_GLSL.
 */
export function buildPartTexture(three, parts, samples = PART_SAMPLES) {
  return partTextureOf(three, partTextureData(parts, samples));
}

/**
 * The parts' texture of texels partTextureData already computed (the models' loader does it in an idle task, so the
 * frame that first draws a model only wraps them): a DataTexture as buildPartTexture's.
 */
export function partTextureOf(three, { data, width, height }) {
  const texture = new three.DataTexture(data, width, height, three.RGBAFormat, three.FloatType);
  texture.name = 'occ-parts';
  texture.magFilter = three.NearestFilter;
  texture.minFilter = three.NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The clock of the parts' spin wraps every this many seconds (occTime), so that fract keeps its precision.
 */
export const OCC_TIME_WRAP_S = 3600;

/**
 * A spinning part's phase offset wraps every this many seconds at full spin: 21 blade angles a second
 * (SPIN_BLADE_SHARE · SPIN_FPS) times 40 s is 840, a whole number of turns for 1 to 8, 10, 12, 14 and 15 blades.
 */
export const SPIN_PHASE_WRAP_S = 40;

/**
 * The GLSL of the parts (vertex shader, WebGL 2): the uniforms `occParts` (buildPartTexture) and `occTime` (seconds of
 * the map's clock, wrapped every OCC_TIME_WRAP_S), and `occPartPose(part, state, spin, phase)`, which sets the pose of
 * a vertex's part for `occPartPoint` and `occPartNormal`. A chain blends its two samples about t and makes the blend
 * rigid again about the row's pivot (one Newton–Schulz step, as interpolateSamples in partsMath.js); a spinning part
 * turns by Rodrigues' formula, 2π · fract((occTime · spin + phase) · turns per second), at most SPIN_BLADE_SHARE of a
 * blade per frame at full spin. Modelos 3D v2 (PR 4): `spin` is the engines' speed in [0, 1], which ramps, and `phase`
 * the instance's offset (seconds at full spin, createSpinPhases in modelAircraft.js) that keeps the angle continuous
 * when the speed changes; the GPU turns a steady spin with no write.
 */
export const PARTS_GLSL = `
uniform highp sampler2D occParts;
uniform float occTime;
mat3 occPartLinear = mat3(1.0);
vec3 occPartShift = vec3(0.0);
bool occPartPosed = false;

vec4 occPartTexel(int column, int row) {
  return texelFetch(occParts, ivec2(column, row), 0);
}

void occPartPose(float part, vec4 state, float spin, float phase) {
  occPartPosed = true;
  occPartLinear = mat3(1.0);
  occPartShift = vec3(0.0);
  int row = int(part + 0.5);
  if (row <= 0 || row >= textureSize(occParts, 0).y) return;
  vec4 head = occPartTexel(0, row);
  vec3 pivot = occPartTexel(1, row).xyz;
  vec3 axis = occPartTexel(2, row).xyz;
  int driver = int(head.x + 0.5);
  if (driver == ${DRIVER_CODES.spin}) {
    float turns = (occTime * clamp(spin, 0.0, 1.0) + phase) * head.w;
    float angle = 6.283185307179586 * fract(turns);
    float cosine = cos(angle);
    float sine = sin(angle);
    mat3 skew = mat3(0.0, axis.z, -axis.y, -axis.z, 0.0, axis.x, axis.y, -axis.x, 0.0);
    occPartLinear = cosine * mat3(1.0) + sine * skew + (1.0 - cosine) * outerProduct(axis, axis);
    occPartShift = pivot - occPartLinear * pivot;
    return;
  }
  float t = driver == ${DRIVER_CODES.gear} ? state.x : driver == ${DRIVER_CODES.flap} ? state.y
    : driver == ${DRIVER_CODES.spoiler} ? state.z : state.w;
  int samples = (textureSize(occParts, 0).x - ${ROW_HEAD}) / 3;
  float position = clamp(t, 0.0, 1.0) * float(samples - 1);
  int k = min(int(position), samples - 2);
  float f = position - float(k);
  int column = ${ROW_HEAD} + 3 * k;
  vec4 r0 = mix(occPartTexel(column, row), occPartTexel(column + 3, row), f);
  vec4 r1 = mix(occPartTexel(column + 1, row), occPartTexel(column + 4, row), f);
  vec4 r2 = mix(occPartTexel(column + 2, row), occPartTexel(column + 5, row), f);
  mat3 blend = transpose(mat3(r0.xyz, r1.xyz, r2.xyz));
  mat3 rigid = blend * (3.0 * mat3(1.0) - transpose(blend) * blend) * 0.5;
  occPartLinear = rigid;
  occPartShift = blend * pivot + vec3(r0.w, r1.w, r2.w) - rigid * pivot;
}

vec3 occPartPoint(vec3 point) {
  return occPartLinear * point + occPartShift;
}

vec3 occPartNormal(vec3 normal) {
  return occPartLinear * normal;
}
`;

/**
 * The instance attributes the parts read: the chain drivers (gear, flap, spoiler, reverser) and, in occMisc x, the
 * spin's speed and, in w, its phase offset.
 */
export const PARTS_ATTRIBUTES_GLSL = `
attribute vec4 occState;
attribute vec4 occMisc;
`;

/** After three's `#include <beginnormal_vertex>`: the pose of the vertex's part (its `_detail.y`), on its normal. */
export const PARTS_BEGINNORMAL_GLSL = `
occPartPose(_detail.y, occState, occMisc.x, occMisc.w);
objectNormal = occPartNormal(objectNormal);
`;

/**
 * After three's `#include <begin_vertex>`: the same pose on its position (made here when the material compiled
 * `<beginnormal_vertex>` out, as three's basic material does without an environment map).
 */
export const PARTS_BEGIN_GLSL = `
if (!occPartPosed) occPartPose(_detail.y, occState, occMisc.x, occMisc.w);
transformed = occPartPoint(transformed);
`;

/**
 * The parts in the vertex shader of one of three's materials (its `#include` hooks), for a geometry with the
 * `_detail` attribute: declarations after `#include <common>`, the pose after `<beginnormal_vertex>` and
 * `<begin_vertex>`. `declareDetail` and `declareState` false when the shader declares `_detail`, or `occState` and
 * `occMisc`, already. Throws when a hook is missing.
 */
export function injectParts(vertexShader, { declareDetail = true, declareState = true } = {}) {
  for (const hook of ['#include <common>', '#include <beginnormal_vertex>', '#include <begin_vertex>']) {
    if (!vertexShader.includes(hook)) throw new Error(`The material's shader has no ${hook}.`);
  }
  const head = `${declareDetail ? '\nattribute vec4 _detail;' : ''}${declareState ? PARTS_ATTRIBUTES_GLSL : '\n'}`
    + PARTS_GLSL;
  return vertexShader.replace('#include <common>', `#include <common>${head}`)
    .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>${PARTS_BEGINNORMAL_GLSL}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>${PARTS_BEGIN_GLSL}`);
}

/**
 * What PARTS_GLSL computes for one vertex, in JavaScript (tests and picking): the pose `{ linear, shift }` (linear a
 * column-major 3 × 3) of row `part` of `texture` (partTextureData) for the drivers `state` (`{ gear, flap, spoiler,
 * reverser, spin, spinPhase }`, missing ones at DRIVER_REST, spinPhase 0), `seconds` into the map's clock.
 */
export function partPoseFromTexture({ data, width, height }, part, state = DRIVER_REST, seconds = 0) {
  const at = driver => (Number.isFinite(state?.[driver]) ? state[driver] : DRIVER_REST[driver]);
  const identity = { linear: [1, 0, 0, 0, 1, 0, 0, 0, 1], shift: [0, 0, 0] };
  const row = Math.round(part);
  if (row <= 0 || row >= height) return identity;
  const texel = column => Array.from(data.subarray((row * width + column) * 4, (row * width + column) * 4 + 4));
  const [code, , , turnsPerSecond] = texel(0);
  const pivot = texel(1).slice(0, 3);
  const axis = texel(2).slice(0, 3);
  const apply = (m, [x, y, z]) => [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z,
    m[2] * x + m[5] * y + m[8] * z];
  if (Math.round(code) === DRIVER_CODES.spin) {
    const phase = Number.isFinite(state?.spinPhase) ? state.spinPhase : 0;
    const turns = (seconds * Math.min(Math.max(at('spin'), 0), 1) + phase) * turnsPerSecond;
    const angle = 2 * Math.PI * (turns - Math.floor(turns));
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const [x, y, z] = axis;
    const linear = [c + (1 - c) * x * x, s * z + (1 - c) * y * x, -s * y + (1 - c) * z * x,
      -s * z + (1 - c) * x * y, c + (1 - c) * y * y, s * x + (1 - c) * z * y,
      s * y + (1 - c) * x * z, -s * x + (1 - c) * y * z, c + (1 - c) * z * z];
    const turned = apply(linear, pivot);
    return { linear, shift: pivot.map((value, i) => value - turned[i]) };
  }
  const driver = CHAIN_DRIVERS[Math.round(code) - 1] ?? 'reverser';
  const samples = (width - ROW_HEAD) / 3;
  const s = Math.min(Math.max(at(driver), 0), 1) * (samples - 1);
  const k = Math.min(Math.floor(s), samples - 2);
  const f = s - k;
  const rows = [0, 1, 2].map(j => {
    const a = texel(ROW_HEAD + 3 * k + j);
    const b = texel(ROW_HEAD + 3 * k + 3 + j);
    return a.map((value, i) => value + (b[i] - value) * f);
  });
  const blend = [rows[0][0], rows[1][0], rows[2][0], rows[0][1], rows[1][1], rows[2][1], rows[0][2], rows[1][2],
    rows[2][2]];
  const fix = new Array(9);
  for (let c = 0; c < 3; c += 1) {
    for (let r = 0; r < 3; r += 1) {
      const dot = blend[r * 3] * blend[c * 3] + blend[r * 3 + 1] * blend[c * 3 + 1] + blend[r * 3 + 2] * blend[c * 3 + 2];
      fix[c * 3 + r] = ((r === c ? 3 : 0) - dot) / 2;
    }
  }
  const linear = new Array(9);
  for (let c = 0; c < 3; c += 1) {
    for (let r = 0; r < 3; r += 1) {
      linear[c * 3 + r] = blend[r] * fix[c * 3] + blend[3 + r] * fix[c * 3 + 1] + blend[6 + r] * fix[c * 3 + 2];
    }
  }
  const blended = apply(blend, pivot);
  const rigid = apply(linear, pivot);
  return { linear, shift: [0, 1, 2].map(i => blended[i] + rows[i][3] - rigid[i]) };
}

/** A pose of partPoseFromTexture applied to the point `p`. */
export function applyPose({ linear: m, shift }, [x, y, z]) {
  return [m[0] * x + m[3] * y + m[6] * z + shift[0], m[1] * x + m[4] * y + m[7] * z + shift[1],
    m[2] * x + m[5] * y + m[8] * z + shift[2]];
}
