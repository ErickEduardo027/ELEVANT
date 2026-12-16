// The moving parts of the v2 aircraft models (plan «Modelos 3D v2»): the arithmetic that the model build
// (scripts/models/lib/parts.mjs) and the browser (partsTexture.js) share. Pure: no three, no DOM.
//
// A part of a model (its glTF `extras.occ.parts`, modelContract.js, in the app's frame: x right, y toward the nose, z
// up, metres) moves with one of the aircraft's drivers, each a number t in [0, 1]: gear (1 down), flap (1 full landing
// flap), spoiler (1 fully deployed), reverser (1 deployed), or spins (fans, propellers and rotors) with the spin driver.
// A driven part has a chain of steps, the first the innermost (applied first to a vertex): `{ op: 'rotate', pivot,
// axis, keys }` turns about the line through `pivot` along `axis` by the degrees its keys give at t (right-handed, as
// FlightGear's rotate animation), `{ op: 'translate', pivot, axis, keys }` moves along `axis` by metres (its pivot
// moves nothing). Keys are `[t, value]` pairs in ascending t, interpolated linearly and held beyond their ends. A
// spinning part has `pivot`, `axis` and `blades` instead. The contract's chainMatrixAt is the same arithmetic.
//
// Matrices are 4 × 4, column-major (element of row r and column c at index 4c + r), as three and WebGL keep them.

import { MODEL_BUDGETS, PART_KINDS as CONTRACT_PART_KINDS, REST_POSE, SPIN_KINDS } from './modelContract.js';

/** How many poses of a part's chain the browser keeps (partsTexture.js): at t = k / (K − 1), k = 0 … K − 1. */
export const PART_SAMPLES = MODEL_BUDGETS.partSamples;

/**
 * The drivers of a chain, the contract's DRIVERS but spin, in the order of the instance attribute occState (x, y, z,
 * w).
 */
export const CHAIN_DRIVERS = Object.freeze(['gear', 'flap', 'spoiler', 'reverser']);

/** The code of each driver in the header of a part's texture row (0: a rigid row). */
export const DRIVER_CODES = Object.freeze({ gear: 1, flap: 2, spoiler: 3, reverser: 4, spin: 5 });

/** The pose of the drivers in which a model's geometry is modelled (the contract's REST_POSE), and no spin. */
export const DRIVER_REST = Object.freeze({ ...REST_POSE, spin: 0 });

/** The kinds of part of the model contract; a kind's index is its code in a row of the parts' texture. */
export const PART_KINDS = CONTRACT_PART_KINDS;

/** The kinds of a spinning part (driver spin); every other kind follows a chain. */
export const SPINNING_KINDS = SPIN_KINDS;

// A spinning part turns at most this share of the angle between two blades per frame at SPIN_FPS frames per second,
// so the eye never sees it turn backwards (the wagon-wheel effect).
export const SPIN_BLADE_SHARE = 0.35;
export const SPIN_FPS = 60;

const DEG = Math.PI / 180;

export const identity4 = () => Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);

/** The product a · b of two column-major 4 × 4 matrices (b is applied first). */
export function multiply4(a, b) {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

/** `m` applied to the point `[x, y, z]`. */
export function transformPoint(m, [x, y, z]) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

/** `m` applied to the direction `[x, y, z]` (no translation). */
export function transformDirection(m, [x, y, z]) {
  return [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
}

/** The inverse of a rigid matrix (a rotation and a translation): [Rᵀ | −Rᵀ·t]. */
export function invertRigid(m) {
  const out = identity4();
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) out[c * 4 + r] = m[r * 4 + c];
  }
  for (let r = 0; r < 3; r += 1) out[12 + r] = -(out[r] * m[12] + out[4 + r] * m[13] + out[8 + r] * m[14]);
  return out;
}

export function normalize([x, y, z]) {
  const length = Math.hypot(x, y, z);
  if (!(length > 0)) throw new Error('parts: an axis has no length');
  return [x / length, y / length, z / length];
}

/**
 * Rodrigues' rotation: the 3 × 3 matrix (column-major) that turns by `radians` about the unit `axis`, right-handed:
 * R = cos θ · I + sin θ · [k]× + (1 − cos θ) · k kᵀ.
 */
export function rodrigues([x, y, z], radians) {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  const t = 1 - c;
  return Float64Array.of(
    c + x * x * t, y * x * t + z * s, z * x * t - y * s,
    x * y * t - z * s, c + y * y * t, z * y * t + x * s,
    x * z * t + y * s, y * z * t - x * s, c + z * z * t,
  );
}

/** The matrix that turns by `radians` about the line through `pivot` along `axis` (made unit). */
export function rotationAboutRadians(pivot, axis, radians) {
  const r = rodrigues(normalize(axis), radians);
  const m = Float64Array.of(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1);
  const [px, py, pz] = pivot;
  m[12] = px - (r[0] * px + r[3] * py + r[6] * pz);
  m[13] = py - (r[1] * px + r[4] * py + r[7] * pz);
  m[14] = pz - (r[2] * px + r[5] * py + r[8] * pz);
  return m;
}

/** The matrix that turns by `degrees` about the line through `pivot` along `axis`. */
export const rotationAbout = (pivot, axis, degrees) => rotationAboutRadians(pivot, axis, degrees * DEG);

/** The matrix that moves by `metres` along `axis` (made unit). */
export function translationAlong(axis, metres) {
  const [x, y, z] = normalize(axis);
  const m = identity4();
  m[12] = x * metres;
  m[13] = y * metres;
  m[14] = z * metres;
  return m;
}

/** The value of `keys` (`[t, value]`, ascending t) at `t`: linear between keys, held beyond the first and the last. */
export function keyValue(keys, t) {
  if (!Array.isArray(keys) || keys.length === 0) return 0;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i += 1) {
    const [t0, v0] = keys[i];
    const [t1, v1] = keys[i + 1];
    if (t <= t1) return t1 > t0 ? v0 + ((v1 - v0) * (t - t0)) / (t1 - t0) : v1;
  }
  return keys[keys.length - 1][1];
}

/** One step of a chain at `t`, as a matrix. */
export function stepMatrix(step, t) {
  const value = keyValue(step.keys, t);
  if (step.op === 'rotate') return rotationAbout(step.pivot, step.axis, value);
  if (step.op === 'translate') return translationAlong(step.axis, value);
  throw new Error(`parts: unknown step ${step.op}`);
}

/** A chain at `t`: the product of its steps, the first applied first (the innermost). */
export function chainMatrix(chain, t) {
  let m = identity4();
  for (const step of chain) m = multiply4(stepMatrix(step, t), m);
  return m;
}

/** The `count` sample times of a chain: k / (count − 1). */
export const sampleTimes = (count = PART_SAMPLES) => Array.from({ length: count }, (_, k) => k / (count - 1));

/** A chain at its `count` sample times. */
export const sampleChain = (chain, count = PART_SAMPLES) => sampleTimes(count).map(t => chainMatrix(chain, t));

/**
 * The point about which the browser makes the interpolated pose of a chain rigid (interpolateSamples): the pivot of its
 * outermost rotation, which no step of the chain moves when the chain turns about one hinge; the origin when the chain
 * only translates. With `axis` that rotation's axis (informative, for the texture's row).
 */
export function chainPivot(chain) {
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    if (chain[i].op === 'rotate') return { pivot: [...chain[i].pivot], axis: normalize(chain[i].axis) };
  }
  return { pivot: [0, 0, 0], axis: [0, 0, 1] };
}

/**
 * The pose of a chain at `t` from its samples (sampleChain), as the browser makes it (PARTS_GLSL): the two samples about
 * t are blended linearly, L = mix(A₀, A₁, f) and b = mix(b₀, b₁, f), then L is made a rotation again with one
 * Newton–Schulz step, X = L (3I − LᵀL) / 2, about `pivot`: the pose maps v to X (v − c) + L c + b. A linear blend alone
 * cuts the arc's chord (3 m from a hinge turning 100° over 32 samples, 1.2 mm off); the step brings that under 1 µm.
 */
export function interpolateSamples(samples, t, pivot) {
  const count = samples.length;
  const s = Math.min(Math.max(t, 0), 1) * (count - 1);
  const k = Math.min(Math.floor(s), count - 2);
  const f = s - k;
  const a = samples[k];
  const b = samples[k + 1];
  const blend = new Float64Array(16);
  for (let i = 0; i < 16; i += 1) blend[i] = a[i] + (b[i] - a[i]) * f;
  // L, column-major 3 × 3.
  const l = [blend[0], blend[1], blend[2], blend[4], blend[5], blend[6], blend[8], blend[9], blend[10]];
  // P = (3I − LᵀL) / 2.
  const p = new Array(9);
  for (let c = 0; c < 3; c += 1) {
    for (let r = 0; r < 3; r += 1) {
      const dot = l[r * 3] * l[c * 3] + l[r * 3 + 1] * l[c * 3 + 1] + l[r * 3 + 2] * l[c * 3 + 2];
      p[c * 3 + r] = ((r === c ? 3 : 0) - dot) / 2;
    }
  }
  const out = identity4();
  for (let c = 0; c < 3; c += 1) {
    for (let r = 0; r < 3; r += 1) {
      out[c * 4 + r] = l[r] * p[c * 3] + l[3 + r] * p[c * 3 + 1] + l[6 + r] * p[c * 3 + 2];
    }
  }
  const [cx, cy, cz] = pivot;
  for (let r = 0; r < 3; r += 1) {
    const lc = l[r] * cx + l[3 + r] * cy + l[6 + r] * cz;
    const xc = out[r] * cx + out[4 + r] * cy + out[8 + r] * cz;
    out[12 + r] = lc + blend[12 + r] - xc;
  }
  return out;
}

/** The turns per second of a spinning part at full spin: at most SPIN_BLADE_SHARE of a blade's angle per frame. */
export const spinRevolutionsPerSecond = blades => (SPIN_BLADE_SHARE * SPIN_FPS) / Math.max(1, Math.round(blades) || 1);

/** The angle (radians, in [0, 2π)) of a spinning part `seconds` into the map's clock at spin `spinT` in [0, 1]. */
export function spinAngle(seconds, blades, spinT) {
  const turns = seconds * spinRevolutionsPerSecond(blades) * Math.min(Math.max(spinT, 0), 1);
  return 2 * Math.PI * (turns - Math.floor(turns));
}

/**
 * A part's matrix in the drivers' `state` (`{ gear, flap, spoiler, reverser, spin }`, each in [0, 1]; a missing driver
 * is at DRIVER_REST) `seconds` into the map's clock: its chain at its driver's t, exactly, or its spin.
 */
export function partMatrix(part, state = DRIVER_REST, seconds = 0) {
  const at = driver => (Number.isFinite(state?.[driver]) ? state[driver] : DRIVER_REST[driver]);
  if (part.driver === 'spin') return rotationAboutRadians(part.pivot, part.axis, spinAngle(seconds, part.blades, at('spin')));
  return chainMatrix(part.chain, at(part.driver));
}
