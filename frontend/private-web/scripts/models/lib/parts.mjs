// The moving parts of a v2 aircraft model (plan «Modelos 3D v2», 16-dic-2026): from the FlightGear animations of a
// model and its pieces (the common format of lib/model.mjs) to the parts of the model contract (`extras.occ.parts`)
// and the part of every piece (_DETAIL.y). Pure: data in, data out; the arithmetic is the browser's
// (src/features/maps/aircraft/partsMath.js).
//
// FlightGear nests its animations: each one puts a transform right above the objects it names, so the animations of an
// object's parents are outside its own and, of two animations of one object, the later is inside (applied first to the
// vertices). A piece moves with every animation above it, which this module reads as a chain, first step innermost.
//
// A step is live or baked. A live step follows one of the app's drivers, t in [0, 1] (gear 1 down, flap 1 full landing
// flap, spoiler 1 deployed, reverser 1 deployed, or spin): DRIVER_MAP or the recipe's `driverMap` maps its property to
// a driver, and its factor, offset, clip or interpolation table become exact keys in t. Every other step (ailerons,
// rudder, elevators, wheel spin, steering, the shock absorber, passenger doors, whatever Nasal or multiplayer drives
// without a recipe mapping) is baked into the geometry at a fixed value of its property: the recipe's `bake`, the
// shock absorber's static stroke (`staticCompression`), 0 otherwise. A chain follows one driver; the recipe bakes the
// others.
//
// Then the geometry is posed at rest (DRIVER_REST: gear down, the rest stowed, no spin) and every chain re-based to be
// the identity there, so what the app draws without the parts is the parked aircraft. Pieces with the same chain share
// a part; ids 1 … 63 go by driver, then by name.

import { MAX_BLADES, MODEL_BUDGETS, PART_DRIVERS } from '../../../src/features/maps/aircraft/modelContract.js';
import {
  CHAIN_DRIVERS, DRIVER_REST, chainMatrix, identity4, keyValue, multiply4, normalize, rotationAbout,
  transformDirection, transformPoint, translationAlong,
} from '../../../src/features/maps/aircraft/partsMath.js';
import { pathSegments } from './model.mjs';

/** The drivers of the contract, in the order of the part ids. */
export const DRIVERS = Object.freeze([...CHAIN_DRIVERS, 'spin']);

/** Limits of the contract (MODEL_BUDGETS): parts, spinning parts, steps of a chain and keys of a step. */
export const MAX_PARTS = MODEL_BUDGETS.maxParts;
export const MAX_SPINNING = MODEL_BUDGETS.maxSpinParts;
export const MAX_STEPS = MODEL_BUDGETS.maxChainSteps;
export const MAX_KEYS = MODEL_BUDGETS.maxKeysPerStep;

/**
 * The properties that drive a step by themselves, as FlightGear names them (normalizeProperty). The first rule that
 * matches wins; every value is taken in [0, 1] (`input`), so a property in degrees needs the recipe.
 */
export const DRIVER_MAP = Object.freeze([
  { test: /^gear\/gear(\[\d+\])?\/position-norm$/, driver: 'gear' },
  { test: /slat/, driver: 'flap' },
  { test: /flap[^/]*-pos(ition)?-norm$/, driver: 'flap' },
  { test: /spoiler|speed-?brake/, driver: 'spoiler' },
  { test: /^engines\/engine(\[\d+\])?\/reverser-pos(ition)?-norm$/, driver: 'reverser' },
]);

/** The properties of a `spin` animation that make a spinning part, and the kind of part they suggest. */
export const SPIN_MAP = Object.freeze([
  { test: /^engines\/engine(\[\d+\])?\/(n1|n2)$/, kind: 'fan' },
  { test: /^engines\/engine(\[\d+\])?\/rpm$/, kind: 'propeller' },
  { test: /(^|\/)rotors?\/.*tail|tail[^/]*rotor/, kind: 'tail-rotor' },
  { test: /rotor/, kind: 'rotor' },
]);

/** Blades a spinning part is taken to have when the recipe does not say and its geometry does not tell. */
export const DEFAULT_BLADES = Object.freeze({ fan: 36, propeller: 8, rotor: 7, 'tail-rotor': 13 });

const TRANSFORMS = new Set(['rotate', 'translate', 'spin', 'knob', 'slider']);
const UNSUPPORTED = new Set(['locked-track', 'track-to', 'scale']);
const DEGREES_OR_RADIANS = /-(deg|rad)$/;
const COMPRESSION = /compression/;
const TINY = 1e-9;
/** Parts whose sizes differ by at most this (metres) are frozen together past the contract's limits. */
const FREEZE_TIE_M = 0.005;

/** A property path as FlightGear resolves it: no leading slash, and an index [0] the same as none. */
export const normalizeProperty = property => String(property ?? '').trim().replace(/^\/+/, '').replace(/\[0\]/g, '');

/** A recipe pattern for property paths: literal but for `*`, any run of characters within one path segment. */
export function propertyPattern(glob) {
  const body = normalizeProperty(glob).split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*');
  return new RegExp(`^${body}$`);
}

// The recipe's rules, compiled once: `bake` (property → fixed value) and `driverMap` (property → driver and keys from t
// to the property's value).
function compileRecipe(recipe) {
  const bake = Object.entries(recipe.bake ?? {}).map(([glob, value]) => {
    if (!Number.isFinite(value)) throw new Error(`parts: the recipe bakes ${glob} at ${value}, not a number`);
    return { glob, test: propertyPattern(glob), value };
  });
  const driverMap = Object.entries(recipe.driverMap ?? {}).map(([glob, entry]) => {
    const rule = typeof entry === 'string' ? { driver: entry } : entry;
    if (!DRIVERS.includes(rule.driver)) throw new Error(`parts: the recipe maps ${glob} to ${rule.driver}, not a driver`);
    let input = [[0, 0], [1, 1]];
    if (rule.keys) input = rule.keys.map(([t, value]) => [t, value]);
    else if (rule.input) input = [[0, rule.input[0]], [1, rule.input[1]]];
    const ascending = input.every(([t, value], i) => Number.isFinite(t) && Number.isFinite(value) && t >= 0 && t <= 1
      && (i === 0 || t > input[i - 1][0]));
    if (!ascending) throw new Error(`parts: the recipe's keys for ${glob} are not [t, value] in ascending t of [0, 1]`);
    return { glob, test: propertyPattern(glob), driver: rule.driver, input };
  });
  // Modelos 3D v2 (PR 6): `bakeAnimations` fixes one animation of some objects (not every animation of its property,
  // as `bake` does) at a value of its property.
  const bakeAnimations = (recipe.bakeAnimations ?? []).map(rule => {
    if (!Array.isArray(rule.objects) || rule.objects.length === 0 || !rule.property || !Number.isFinite(rule.value)) {
      throw new Error(`parts: the recipe bakes an animation without objects, property or value (${JSON.stringify(rule)})`);
    }
    return { objects: new Set(rule.objects), test: propertyPattern(rule.property), value: rule.value };
  });
  return { bake, driverMap, bakeAnimations };
}

/**
 * How a step follows its property: `{ live: true, driver, input, why }` (input: keys from the driver's t to the
 * property's value) or `{ live: false, value, why }`. `why` is `recipe`, `map` (DRIVER_MAP or SPIN_MAP), `constant` (no
 * property: its starting position, `animation.start`, or 0), `expression` (an <expression>, not evaluated: its output
 * taken as 0), `static` (the shock absorber), `spin` (a spin no driver follows) or `default`.
 */
function resolveProperty(animation, rules, recipe) {
  if (animation.expression) return { live: false, value: 0, why: 'expression' };
  const property = normalizeProperty(animation.property);
  const fixed = property && rules.bakeAnimations.find(rule => rule.test.test(property)
    && (animation.objects ?? []).some(object => rule.objects.has(object)));
  if (fixed) {
    fixed.used = true;
    return { live: false, value: fixed.value, why: 'recipe' };
  }
  if (!property) return { live: false, value: Number.isFinite(animation.start) ? animation.start : 0, why: 'constant' };
  const bake = rules.bake.find(rule => rule.test.test(property));
  if (bake) return { live: false, value: bake.value, why: 'recipe' };
  const mapped = rules.driverMap.find(rule => rule.test.test(property));
  if (mapped) return { live: true, driver: mapped.driver, input: mapped.input, why: 'recipe' };
  if (animation.type === 'spin') {
    const spin = SPIN_MAP.find(rule => rule.test.test(property));
    return spin ? { live: true, driver: 'spin', kind: spin.kind, why: 'map' } : { live: false, value: 0, why: 'spin' };
  }
  const rule = DRIVER_MAP.find(candidate => candidate.test.test(property));
  if (rule) return { live: true, driver: rule.driver, input: [[0, 0], [1, 1]], why: 'map' };
  if (COMPRESSION.test(property)) return { live: false, value: recipe.staticCompression ?? 0, why: 'static' };
  return { live: false, value: 0, why: 'default' };
}

/**
 * The output of an animation for a value of its property, as FlightGear reads it: the interpolation table when there
 * is one (factor, offset and clip ignored, the ends held; SGInterpTable keeps its entries in a map, so of two entries
 * with one input the later wins), else clip(value · factor + offset, min, max). With the property values at which the
 * output bends (`breaks`).
 */
export function animationOutput(animation) {
  const table = Array.isArray(animation.table) && animation.table.length > 0
    ? [...new Map(animation.table.map(([input, output]) => [input, output]))].sort((a, b) => a[0] - b[0]) : null;
  if (table) return { at: value => keyValue(table, value), breaks: table.map(([input]) => input) };
  const factor = animation.factor ?? 1;
  const offset = animation.offset ?? 0;
  const min = animation.min ?? null;
  const max = animation.max ?? null;
  const at = value => {
    let out = value * factor + offset;
    if (min !== null) out = Math.max(out, min);
    if (max !== null) out = Math.min(out, max);
    return out;
  };
  const breaks = factor === 0 ? [] : [min, max].filter(bound => bound !== null).map(bound => (bound - offset) / factor);
  return { at, breaks };
}

/** Keys without the inner ones that lie on the line of their neighbours (within `tolerance`). */
export function simplifyKeys(keys, tolerance = 1e-9) {
  const out = [];
  for (const key of keys) {
    if (out.length > 0 && out[out.length - 1][0] === key[0] && out[out.length - 1][1] === key[1]) continue;
    while (out.length >= 2) {
      const [t0, v0] = out[out.length - 2];
      const [t1, v1] = out[out.length - 1];
      const [t2, v2] = key;
      if (t2 === t0 || Math.abs(v0 + ((v2 - v0) * (t1 - t0)) / (t2 - t0) - v1) > tolerance) break;
      out.pop();
    }
    out.push([key[0], key[1]]);
  }
  return out;
}

/**
 * The keys in t of a live step: its output (animationOutput) of its property's value at t (`input`, keys from t to the
 * value), exact: a key at every bend of either.
 */
export function stepKeys(animation, input) {
  const { at, breaks } = animationOutput(animation);
  const times = new Set([0, 1, ...input.map(([t]) => t)]);
  for (let i = 0; i < input.length - 1; i += 1) {
    const [t0, v0] = input[i];
    const [t1, v1] = input[i + 1];
    for (const value of breaks) {
      if ((value - v0) * (value - v1) < 0) times.add(t0 + ((value - v0) * (t1 - t0)) / (v1 - v0));
    }
  }
  const sorted = [...times].filter(t => t >= 0 && t <= 1).sort((a, b) => a - b);
  return simplifyKeys(sorted.map(t => [t, at(keyValue(input, t))]));
}

/**
 * At most `limit` keys: the inner key whose removal moves the step least goes first. Returns `{ keys, error }`, the
 * error (degrees or metres) the largest removal made at its key.
 */
export function reduceKeys(keys, limit = MAX_KEYS) {
  const out = keys.map(([t, value]) => [t, value]);
  let error = 0;
  while (out.length > limit) {
    let best = -1;
    let bestError = Infinity;
    for (let i = 1; i < out.length - 1; i += 1) {
      const [t0, v0] = out[i - 1];
      const [t1, v1] = out[i];
      const [t2, v2] = out[i + 1];
      const removed = Math.abs(t2 > t0 ? v0 + ((v2 - v0) * (t1 - t0)) / (t2 - t0) - v1 : v1 - v0);
      if (removed < bestError) {
        bestError = removed;
        best = i;
      }
    }
    out.splice(best, 1);
    error = Math.max(error, bestError);
  }
  return { keys: out, error };
}

const inScope = (piece, animation) => !animation.scope || piece.path === animation.scope
  || piece.path.startsWith(`${animation.scope}/`);

/**
 * The animations above a piece, outermost first, as indices into `animations` (in the order FlightGear installs them):
 * an animation without objects is around the whole model (of its `scope`), the animations of the piece's parents come
 * before its own, and, at one object, the earlier before the later. An animation that names another's `name` (a named
 * group: FlightGear names every animation's group after its <name>) goes right above that one.
 *
 * Optional fields the common format may carry: `animation.name` (its <name>), `animation.scope` (the path of the
 * include whose XML declares it: FlightGear limits an XML's animations to its own model and sub-models).
 */
export function animationStack(piece, animations) {
  const segments = pathSegments(piece.path);
  if (segments[segments.length - 1] !== piece.name) segments.push(piece.name);
  const model = [];
  const levels = segments.map(() => []);
  animations.forEach((animation, index) => {
    if (!inScope(piece, animation)) return;
    if (!animation.objects || animation.objects.length === 0) {
      model.unshift(index);
      return;
    }
    const names = new Set(animation.objects);
    for (const level of [model, ...levels]) {
      // Above every group of an earlier animation named here, right above it (below what went above it before).
      for (let i = level.length - 1; i >= 0; i -= 1) {
        const group = animations[level[i]].name;
        if (group && names.has(group)) level.splice(i, 0, index);
      }
    }
    segments.forEach((segment, depth) => {
      if (names.has(segment) && !levels[depth].includes(index)) levels[depth].push(index);
    });
  });
  return [...model, ...levels.flat()];
}

const isIdentity = m => m.every((value, i) => Math.abs(value - (i % 5 === 0 ? 1 : 0)) < TINY);

// A live step seen through the rigid `matrix`: its pivot and axis moved by it.
function conjugate(step, matrix) {
  const out = { ...step, axis: normalize(transformDirection(matrix, step.axis)) };
  if (step.pivot) out.pivot = transformPoint(matrix, step.pivot);
  return out;
}

const chainOf = steps => steps.map(({ op, pivot, axis, keys }) => ({ op, pivot, axis, keys }));
const sameLine = (a, b) => Math.abs(Math.abs(a.axis[0] * b.axis[0] + a.axis[1] * b.axis[1] + a.axis[2] * b.axis[2]) - 1)
  < 1e-9;

// The sum of the keys of two steps along one axis (b's values with `sign`), at every key of either.
function addKeys(a, b, sign) {
  const times = [...new Set([...a.map(([t]) => t), ...b.map(([t]) => t)])].sort((x, y) => x - y);
  return simplifyKeys(times.map(t => [t, keyValue(a, t) + sign * keyValue(b, t)]));
}

// Neighbouring steps on one line become one: two turns about one hinge, two slides along one axis.
function mergeSteps(steps) {
  const out = [];
  for (const step of steps) {
    const last = out[out.length - 1];
    if (last && last.op === step.op && sameLine(last, step)) {
      const sign = Math.sign(last.axis[0] * step.axis[0] + last.axis[1] * step.axis[1] + last.axis[2] * step.axis[2]);
      if (step.op === 'translate') {
        out[out.length - 1] = { ...last, keys: addKeys(last.keys, step.keys, sign) };
        continue;
      }
      const d = [0, 1, 2].map(i => step.pivot[i] - last.pivot[i]);
      const along = d[0] * last.axis[0] + d[1] * last.axis[1] + d[2] * last.axis[2];
      if (Math.hypot(d[0] - along * last.axis[0], d[1] - along * last.axis[1], d[2] - along * last.axis[2]) < 1e-6) {
        out[out.length - 1] = { ...last, keys: addKeys(last.keys, step.keys, sign) };
        continue;
      }
    }
    out.push(step);
  }
  return out;
}

// Modelos 3D v2 (PR 5): two neighbouring slides along different axes (they commute) as one slide along the line of
// their largest joint travel, for a chain one step over the contract's limit (the recipe's mergeSlides). Exact where
// one of them is still or both keep their ratio; elsewhere off by `error` metres at most (sampled every 1/200 of t).
export function joinSlides(a, b) {
  const sum = t => {
    const [va, vb] = [keyValue(a.keys, t), keyValue(b.keys, t)];
    return [0, 1, 2].map(i => a.axis[i] * va + b.axis[i] * vb);
  };
  const times = [...new Set([...a.keys.map(([t]) => t), ...b.keys.map(([t]) => t)])].sort((x, y) => x - y);
  const far = times.map(sum).reduce((best, v) => (Math.hypot(...v) > Math.hypot(...best) ? v : best), [0, 0, 0]);
  const axis = normalize(far);
  const along = v => v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
  const keys = simplifyKeys(times.map(t => [t, along(sum(t))]));
  let error = 0;
  for (let k = 0; k <= 200; k += 1) {
    const v = sum(k / 200);
    const merged = keyValue(keys, k / 200);
    error = Math.max(error, Math.hypot(...v.map((c, i) => c - axis[i] * merged)));
  }
  return { step: { op: 'translate', pivot: a.pivot, axis, keys }, error };
}

// The chain with neighbouring slides joined (joinSlides), the least costly pair first, until it fits the contract.
function joinSlidesToFit(steps, notes) {
  let out = steps;
  while (out.length > MAX_STEPS) {
    let best = null;
    for (let i = 0; i + 1 < out.length; i += 1) {
      if (out[i].op !== 'translate' || out[i + 1].op !== 'translate') continue;
      const joined = joinSlides(out[i], out[i + 1]);
      if (!best || joined.error < best.joined.error) best = { i, joined };
    }
    if (!best) break;
    notes.push(`two slides joined into one (off by up to ${best.joined.error.toFixed(3)} m between their keys)`);
    out = [...out.slice(0, best.i), best.joined.step, ...out.slice(best.i + 2)];
  }
  return out;
}

/**
 * A chain re-based at `rest`: the chain that moves the geometry posed at rest (chainMatrix(steps, rest) applied) as
 * `steps` moved the geometry before. Step j turns or slides by its value less its value at rest, about its pivot and
 * axis as the steps outside it at rest carry them; the chain is the identity at rest.
 */
export function rebaseChain(steps, rest) {
  const out = new Array(steps.length);
  let outside = identity4();
  for (let j = steps.length - 1; j >= 0; j -= 1) {
    const step = steps[j];
    const restValue = keyValue(step.keys, rest);
    out[j] = conjugate({ ...step, keys: step.keys.map(([t, value]) => [t, value - restValue]) }, outside);
    outside = multiply4(outside, chainMatrix([{ ...step }], rest));
  }
  return out;
}

const NAMES = {
  door: /door|cover|panel|fairing|hatch|flap/i,
  wheel: /wheel|tire|tyre|rim|hub/i,
  slat: /slat|krueger/i,
  flap: /flap/i,
  spoiler: /spoiler|speed.?brake|air.?brake/i,
  mechanism: /actuator|rod|link|jack|arm|strut|mechanism/i,
  tail: /tail|trotor|fenestron/i,
  propeller: /prop|blade/i,
  rotor: /rotor/i,
};

/** The kind of a part from its driver and the names of its objects (and, for a spin, the kind its property suggests). */
export function partKind(driver, names, hint = null) {
  const all = pattern => names.length > 0 && names.every(name => pattern.test(name));
  const any = pattern => names.some(name => pattern.test(name));
  if (driver === 'gear') {
    if (all(NAMES.door) && !any(NAMES.wheel)) return 'gear-door';
    return all(NAMES.wheel) ? 'wheel' : 'gear-leg';
  }
  if (driver === 'flap') {
    if (all(NAMES.slat)) return 'slat';
    return any(NAMES.flap) && !any(NAMES.mechanism) ? 'flap' : 'other';
  }
  if (driver === 'spoiler') return all(NAMES.spoiler) && !any(NAMES.mechanism) ? 'spoiler' : 'other';
  if (driver === 'reverser') return 'reverser';
  if (driver !== 'spin') return 'other';
  if (hint === 'fan' || (hint === 'propeller' && any(/fan/i))) return 'fan';
  if (hint === 'rotor' || hint === 'tail-rotor' || any(NAMES.rotor)) {
    return hint === 'tail-rotor' || any(NAMES.tail) ? 'tail-rotor' : 'rotor';
  }
  return hint === 'propeller' || any(NAMES.propeller) ? 'propeller' : 'fan';
}

/**
 * The blades of a spinning part from its geometry: the pieces' outer ring (beyond 60 % of the largest radius about
 * the axis) falls apart into one patch per blade. Null when the count is not credible (2 … 60 patches of like size).
 */
export function countBlades(pieces, pivot, axis) {
  const a = normalize(axis);
  const radius = ([x, y, z]) => {
    const d = [x - pivot[0], y - pivot[1], z - pivot[2]];
    const along = d[0] * a[0] + d[1] * a[1] + d[2] * a[2];
    return Math.hypot(d[0] - along * a[0], d[1] - along * a[1], d[2] - along * a[2]);
  };
  let largest = 0;
  for (const { positions } of pieces) {
    for (let i = 0; i < positions.length; i += 3) {
      largest = Math.max(largest, radius([positions[i], positions[i + 1], positions[i + 2]]));
    }
  }
  if (!(largest > 0)) return null;
  // Welded vertices of the outer ring, joined by the triangles that lie wholly in it.
  const ids = new Map();
  const parent = [];
  const find = i => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const corner = (positions, v) => [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]];
  const weld = p => {
    const key = p.map(value => Math.round(value * 1e4)).join(',');
    if (!ids.has(key)) {
      ids.set(key, parent.length);
      parent.push(parent.length);
    }
    return ids.get(key);
  };
  for (const { positions, indices } of pieces) {
    for (let i = 0; i < indices.length; i += 3) {
      const corners = [indices[i], indices[i + 1], indices[i + 2]].map(v => corner(positions, v));
      if (corners.some(p => radius(p) < 0.6 * largest)) continue;
      const [first, ...rest] = corners.map(weld);
      for (const other of rest) parent[find(other)] = find(first);
    }
  }
  const sizes = new Map();
  for (let i = 0; i < parent.length; i += 1) sizes.set(find(i), (sizes.get(find(i)) ?? 0) + 1);
  const counts = [...sizes.values()].sort((x, y) => y - x);
  if (counts.length < 2) return null;
  const blades = counts.filter(count => count >= 0.5 * counts[0]);
  const credible = blades.length >= 2 && blades.length <= 60 && blades.length >= 0.8 * counts.filter(c => c > 2).length;
  return credible ? blades.length : null;
}

const round = (value, digits) => Number(value.toFixed(digits)) + 0;
const roundVector = (vector, digits) => vector.map(value => round(value, digits));

// The contract's form of a step: a micrometre for the pivot (the origin for a translation, which it does not move),
// 1e-7 of the axis, 1e-5 of a degree or metre and 1e-6 of t. Its t must increase strictly: a key that the rounding
// puts on its predecessor's t goes a millionth later (a steep stretch stays steep), and should that pass t = 1, the
// last keys a millionth earlier each. The keys at t 0 and 1, and so the rest value, stay where they were.
function contractStep({ op, pivot, axis, keys }) {
  const out = keys.map(([t, value]) => [round(t, 6), round(value, 5)]);
  for (let i = 1; i < out.length; i += 1) {
    if (out[i][0] <= out[i - 1][0]) out[i][0] = round(out[i - 1][0] + 1e-6, 6);
  }
  if (out.length > 0 && out[out.length - 1][0] > 1) {
    out[out.length - 1][0] = 1;
    for (let i = out.length - 2; i >= 0 && out[i][0] >= out[i + 1][0]; i -= 1) out[i][0] = round(out[i + 1][0] - 1e-6, 6);
  }
  return { op, pivot: op === 'rotate' ? roundVector(pivot, 6) : [0, 0, 0], axis: roundVector(axis, 7), keys: out };
}

// What groups pieces into one part: the same driver and the same steps (or spin).
const signature = entry => JSON.stringify(entry.driver === 'spin'
  ? ['spin', roundVector(entry.spin.pivot, 4), roundVector(entry.spin.axis, 5)]
  : [entry.driver, entry.steps.map(contractStep)]);

function transformPositions(positions, matrix) {
  if (isIdentity(matrix)) return positions;
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = transformPoint(matrix, [positions[i], positions[i + 1], positions[i + 2]]);
    out[i] = x;
    out[i + 1] = y;
    out[i + 2] = z;
  }
  return out;
}

function boxDiagonal(pieces) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const { positions } of pieces) {
    for (let i = 0; i < positions.length; i += 3) {
      for (let k = 0; k < 3; k += 1) {
        min[k] = Math.min(min[k], positions[i + k]);
        max[k] = Math.max(max[k], positions[i + k]);
      }
    }
  }
  return min[0] <= max[0] ? Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) : 0;
}

const describeProperty = animation => animation.property ?? '(none)';
const describeAnimation = (animation, index) => `${animation.xml}#${animation.order ?? index} ${animation.type} `
  + `${describeProperty(animation)} [${animation.objects.join(', ')}]`;

/**
 * The parts of a model. `pieces` are in the app's frame (lib/model.mjs); `animations` are its FlightGear animations in
 * the order FlightGear installs them. The recipe (all optional):
 *   driverMap  { property: driver | { driver, input: [value at t 0, value at t 1] } | { driver, keys: [[t, value]] } }
 *              for properties DRIVER_MAP does not know (Nasal, multiplayer, a spoiler in degrees, door sequences);
 *   bake       { property: value }: steps fixed at that value of their property, even when a driver could follow them;
 *   bakeAnimations  [{ objects: [names], property, value }]: the animations of that property naming one of those
 *              objects fixed at that value (one animation of a property, where `bake` fixes them all);
 *   staticCompression  the shock absorbers' property value on the ground (0, as modelled, by default);
 *   blades     { object name: blades } of a spinning part; kinds { object name: kind };
 *   mergeSlides  true: a chain over the contract's steps joins neighbouring slides along different axes into one
 *              (joinSlides; approximate between their keys, the error in the report's notes);
 *   ride       { object name: object name }: pieces FlightGear moves by animations the parts cannot follow (a gear's
 *              side stays and drag struts, by locked-track), each moved by the whole stack of the other object's first
 *              piece instead of its own, so it folds with that part (a leg) and never hangs out with the gear up.
 * Property names may use `*` for any run of characters within a path segment. Other options: `maxParts` and
 * `maxSpinning` (the contract's budgets by default), and `stacks`, `(piece, i) => [...]`, the animations above
 * pieces[i] innermost first as SimGear nests them (the walker's animationStacks), each an index into `animations` or
 * `{ animation, center, axis }` with the centre and axis SimGear reads in the frame of the node it wraps
 * (placeAnimation); by default animationStack nests them from the pieces' paths and the animations' objects.
 *
 * `extraStacks`, a list of stacks given as `stacks` gives them, are things that are not pieces (lights) but must be
 * posed as the pieces are.
 *
 * Returns `{ pieces, parts, extra, report, errors }`: new pieces posed at rest with their part ids (the input is
 * untouched), the contract's parts by id, for every extra stack `{ matrix, part }` (the static pose its pieces would
 * get, baked steps and the rest pose of its chain, a partsMath column-major matrix; and the id of the part with its
 * very chain, or 0 when it has none or that part was frozen), what was made, baked, ignored and frozen and why, and
 * the readable faults that must stop the build (empty when none).
 */
export function buildParts(pieces, animations, options = {}) {
  const { recipe = {}, maxParts = MAX_PARTS, maxSpinning = MAX_SPINNING } = options;
  const rules = compileRecipe(recipe);
  const errors = [];
  const warnings = [];
  const baked = new Map();
  const ignored = new Map();

  // An animation as a piece sees it: its centre and axis are its own unless the stack gives those SimGear reads in the
  // frame of the node it wraps (options.stacks); once per animation and frame.
  const resolvedOnce = new Map();
  const resolve = (index, center, axis) => {
    const key = JSON.stringify([index, center, axis]);
    if (!resolvedOnce.has(key)) resolvedOnce.set(key, resolveAnimation(animations[index], index, center, axis));
    return resolvedOnce.get(key);
  };

  function resolveAnimation(animation, index, center, axisIn) {
    const type = animation.type === 'knob' ? 'rotate' : animation.type === 'slider' ? 'translate' : animation.type;
    if (UNSUPPORTED.has(type)) return { type, unsupported: true };
    if (!TRANSFORMS.has(type)) return { type, skip: true };
    if (!axisIn || !(Math.hypot(...axisIn) > 0)) {
      warnings.push(`${describeAnimation(animation, index)}: no axis, ignored`);
      return { type, skip: true };
    }
    const how = resolveProperty({ ...animation, type }, rules, recipe);
    const axis = normalize(axisIn);
    const pivot = center ?? [0, 0, 0];
    if (!center && type !== 'translate') {
      warnings.push(`${describeAnimation(animation, index)}: no center, turned about the origin`);
    }
    if (type === 'spin') {
      if (!how.live) return { type, live: false, matrix: identity4(), how };
      if (how.driver !== 'spin') {
        errors.push(`${describeAnimation(animation, index)}: a spin cannot follow the ${how.driver} driver`);
        return { type, skip: true };
      }
      const sign = (animation.factor ?? 1) < 0 ? -1 : 1;
      return { type, live: true, how, step: { op: 'spin', driver: 'spin', pivot, axis: axis.map(v => v * sign) } };
    }
    if (how.live && how.driver === 'spin') {
      if (type !== 'rotate') {
        errors.push(`${describeAnimation(animation, index)}: only a rotation can spin`);
        return { type, skip: true };
      }
      const sign = (animation.factor ?? 1) < 0 ? -1 : 1;
      return { type, live: true, how, step: { op: 'spin', driver: 'spin', pivot, axis: axis.map(v => v * sign) } };
    }
    if (how.live) {
      if (DEGREES_OR_RADIANS.test(normalizeProperty(animation.property)) && how.why === 'map') {
        warnings.push(`${describeAnimation(animation, index)}: ${animation.property} is not a 0–1 value; give its `
          + 'range in the recipe\'s driverMap');
      }
      const keys = stepKeys(animation, how.input);
      const op = type;
      return { type, live: true, how, step: { op, driver: how.driver, pivot, axis, keys } };
    }
    const value = how.why === 'expression' ? 0 : animationOutput(animation).at(how.value);
    const matrix = type === 'rotate' ? rotationAbout(pivot, axis, value) : translationAlong(axis, value);
    return { type, live: false, how, value, matrix };
  }

  // The animations above a piece, innermost first, each with the centre and axis it is read with.
  const readAbove = (given, what, option) => {
    if (!Array.isArray(given)) throw new Error(`parts: options.${option} gave no list for ${what}`);
    return given.map(item => {
      const index = typeof item === 'number' ? item : item?.animation;
      if (!Number.isInteger(index) || index < 0 || index >= animations.length) {
        throw new Error(`parts: options.${option} gave ${JSON.stringify(item)} for ${what}, not an animation`);
      }
      const own = animations[index];
      return { index, center: item?.center ?? own.center ?? null, axis: item?.axis ?? own.axis ?? null };
    });
  };
  const aboveOf = (piece, i) => readAbove(
    options.stacks ? options.stacks(piece, i) : [...animationStack(piece, animations)].reverse(), piece.name, 'stacks');

  // What every stack of animations makes of what it moves, once per distinct stack.
  const stacks = new Map();
  const composedOf = above => {
    const key = JSON.stringify(above);
    if (!stacks.has(key)) stacks.set(key, { key, ...composeStack(above) });
    return stacks.get(key);
  };
  const stackOf = (piece, i) => composedOf(aboveOf(piece, i));

  function composeStack(above) {
    let matrix = identity4();
    let live = [];
    const sources = [];
    for (const { index, center, axis } of above) {
      const entry = resolve(index, center, axis);
      if (entry.skip) continue;
      if (entry.unsupported) {
        sources.push({ index, unsupported: true, entry });
        continue;
      }
      if (!entry.live) {
        sources.push({ index, live: false, entry });
        if (isIdentity(entry.matrix)) continue;
        live = live.map(step => conjugate(step, entry.matrix));
        matrix = multiply4(entry.matrix, matrix);
        continue;
      }
      sources.push({ index, live: true, entry });
      live.push({ ...entry.step, animation: index, kind: entry.how.kind });
    }
    const drivers = [...new Set(live.map(step => step.driver))];
    if (drivers.length > 1 || live.filter(step => step.op === 'spin').length > 1) {
      const which = live.map(step => `${step.driver} (${describeAnimation(animations[step.animation], step.animation)})`);
      return { matrix, sources, error: `follows ${drivers.length > 1 ? 'more than one driver' : 'two spins'}: `
        + `${which.join('; ')}; bake one in the recipe` };
    }
    if (live.length === 0) return { matrix, sources, driver: null };
    if (drivers[0] === 'spin') return { matrix, sources, driver: 'spin', spin: live[0], kindHint: live[0].kind ?? null };
    const driver = drivers[0];
    const rest = DRIVER_REST[driver];
    const restMatrix = chainMatrix(chainOf(live), rest);
    let steps = mergeSteps(rebaseChain(chainOf(live), rest))
      .filter(step => step.keys.some(([, value]) => Math.abs(value) > 1e-7));
    const notes = [];
    if (recipe.mergeSlides && steps.length > MAX_STEPS) steps = joinSlidesToFit(steps, notes);
    steps = steps.map(step => {
      const keys = simplifyKeys(step.keys, 1e-7);
      if (keys.length <= MAX_KEYS) return { ...step, keys };
      const reduced = reduceKeys(keys);
      notes.push(`${keys.length} keys reduced to ${MAX_KEYS} (off by up to ${reduced.error.toFixed(3)} `
        + `${step.op === 'rotate' ? '°' : 'm'})`);
      return { ...step, keys: reduced.keys };
    });
    if (steps.length === 0) return { matrix: multiply4(restMatrix, matrix), sources, driver: null };
    if (steps.length > MAX_STEPS) {
      return { matrix: multiply4(restMatrix, matrix), sources, error: `has ${steps.length} live steps (at most `
        + `${MAX_STEPS} after merging the steps on one line)` };
    }
    const turns = steps.flatMap(step => (step.op === 'rotate' ? step.keys.map(([, value]) => Math.abs(value)) : []));
    if (turns.some(value => value > 360 + 1e-6)) {
      return { matrix: multiply4(restMatrix, matrix), sources, error: `turns by ${Math.max(...turns).toFixed(1)}° from `
        + 'its rest pose, more than the contract\'s one turn; bake it in the recipe' };
    }
    return { matrix: multiply4(restMatrix, matrix), sources, driver, steps, notes };
  }

  // Every piece: its stack (or, riding another object, that object's: recipe.ride), and its geometry posed at rest.
  const rides = recipe.ride ?? {};
  const firstNamed = new Map();
  pieces.forEach((piece, i) => {
    if (!firstNamed.has(piece.name)) firstNamed.set(piece.name, i);
  });
  const ridden = new Map();
  for (const [rider, host] of Object.entries(rides)) {
    if (!firstNamed.has(rider)) errors.push(`${rider}: the recipe has it ride ${host}, but no piece has its name`);
    else if (!firstNamed.has(host)) errors.push(`${rider}: the recipe has it ride ${host}, which no piece is named`);
    else if (Object.hasOwn(rides, host)) errors.push(`${rider}: the recipe has it ride ${host}, which rides another`);
    else ridden.set(rider, host);
  }
  // Whether FlightGear moves a rider by its own animation the parts cannot follow (locked-track, track-to, scale).
  const movedUnfollowed = name => {
    const i = firstNamed.get(name);
    return aboveOf(pieces[i], i).some(({ index }) => UNSUPPORTED.has(animations[index].type));
  };
  const posed = pieces.map((piece, i) => {
    const host = ridden.has(piece.name) ? firstNamed.get(ridden.get(piece.name)) : null;
    const stack = host === null ? stackOf(piece, i) : stackOf(pieces[host], host);
    return { piece, stack, positions: transformPositions(piece.positions, stack.matrix) };
  });

  // The extra stacks (options.extraStacks: lights), after the pieces' so these keep their order in the report.
  const extraComposed = (options.extraStacks ?? [])
    .map((given, i) => composedOf(readAbove(given, `extra stack ${i}`, 'extraStacks')));

  for (const stack of stacks.values()) {
    const owners = posed.filter(entry => entry.stack === stack);
    // A stack only extra things (lights) ride speaks through the pieces of its parts, not by itself.
    if (owners.length === 0) continue;
    const objects = [...new Set(owners.map(({ piece }) => piece.name))];
    if (stack.error) errors.push(`${objects.slice(0, 6).join(', ')}${objects.length > 6 ? '…' : ''}: ${stack.error}`);
    for (const source of stack.sources) {
      const animation = animations[source.index];
      const { entry } = source;
      const target = source.unsupported ? ignored : source.live ? null : baked;
      if (!target) continue;
      const key = source.index;
      if (!target.has(key)) {
        target.set(key, source.unsupported
          ? { type: entry.type, property: animation.property ?? null, objects: new Set(), why: 'unsupported' }
          : { type: entry.type, property: animation.property ?? null, value: entry.how.value, output: entry.value ?? 0,
            why: entry.how.why, objects: new Set() });
      }
      for (const name of objects) target.get(key).objects.add(name);
    }
  }

  // Parts: the kept pieces of each distinct driven stack, by signature.
  const groups = new Map();
  for (const entry of posed) {
    const { piece, stack } = entry;
    if (piece.keep === false || !stack.driver || stack.error || piece.indices.length === 0) continue;
    const key = signature(stack);
    if (!groups.has(key)) groups.set(key, { stack, entries: [] });
    groups.get(key).entries.push(entry);
  }
  let parts = [...groups.values()].map(({ stack, entries }) => {
    const names = [...new Set(entries.map(({ piece }) => piece.name))].sort();
    const override = names.map(name => recipe.kinds?.[name]).find(Boolean);
    const kind = override ?? partKind(stack.driver, names, stack.kindHint ?? null);
    if (!Object.hasOwn(PART_DRIVERS, kind) || !PART_DRIVERS[kind].includes(stack.driver)) {
      errors.push(`${names[0]}: the kind ${kind} does not fit a part of the ${stack.driver} driver`);
    }
    const size = boxDiagonal(entries.map(({ positions }) => ({ positions })));
    return { stack, entries, names, kind, size, driver: stack.driver };
  });

  // The contract's limits: the smallest parts stay at rest, with the rigid airframe. Parts of the same size (within
  // FREEZE_TIE_M: the two sides of a mirrored model) stay at rest together, so a model never moves one side only.
  const frozen = [];
  const freeze = (candidates, limit, what) => {
    if (candidates.length <= limit) return;
    const sorted = [...candidates].sort((a, b) => a.size - b.size);
    const cutoff = sorted[candidates.length - limit - 1].size + FREEZE_TIE_M;
    const smallest = sorted.filter(part => part.size <= cutoff);
    for (const part of smallest) {
      frozen.push({ name: part.names[0], objects: part.names, driver: part.driver, sizeM: round(part.size, 3),
        why: `more than ${limit} ${what}` });
    }
    parts = parts.filter(part => !smallest.includes(part));
  };
  freeze(parts.filter(part => part.driver === 'spin'), maxSpinning, 'spinning parts');
  freeze(parts, maxParts, 'parts');

  const driverOrder = driver => DRIVERS.indexOf(driver);
  const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  parts.sort((a, b) => driverOrder(a.driver) - driverOrder(b.driver) || byName(a.names[0], b.names[0])
    || a.names.length - b.names.length || byName(a.names.join('|'), b.names.join('|')));

  const contractParts = parts.map((part, i) => {
    const id = i + 1;
    for (const entry of part.entries) entry.part = id;
    // The contract wants a name: the first of its objects that has one.
    part.name = part.names.find(name => typeof name === 'string' && name.trim() !== '') ?? `part ${id}`;
    if (part.driver !== 'spin') {
      return { id, name: part.name, kind: part.kind, driver: part.driver, chain: part.stack.steps.map(contractStep) };
    }
    const { pivot, axis } = part.stack.spin;
    const fromRecipe = part.names.map(name => recipe.blades?.[name]).find(value => value !== undefined);
    if (fromRecipe !== undefined && !(Number.isInteger(fromRecipe) && fromRecipe >= 1 && fromRecipe <= MAX_BLADES)) {
      throw new Error(`parts: the recipe gives ${part.name} ${fromRecipe} blades, not a whole number 1 … ${MAX_BLADES}`);
    }
    const counted = fromRecipe ?? countBlades(part.entries.map(({ positions, piece }) => ({ positions,
      indices: piece.indices })), pivot, axis);
    const blades = fromRecipe ?? counted ?? DEFAULT_BLADES[part.kind] ?? DEFAULT_BLADES.fan;
    part.blades = { blades, how: fromRecipe ? 'recipe' : counted ? 'counted' : 'default' };
    return { id, name: part.name, kind: part.kind, driver: 'spin', pivot: roundVector(pivot, 6),
      axis: roundVector(axis, 7), blades };
  });

  // An extra stack rides the part of its own signature (a part that was frozen, or none, leaves it rigid at rest).
  const partBySignature = new Map(parts.map((part, i) => [signature(part.stack), i + 1]));
  const extra = extraComposed.map(stack => ({
    matrix: stack.matrix,
    part: stack.driver && !stack.error ? partBySignature.get(signature(stack)) ?? 0 : 0,
  }));

  const outPieces = posed.map(({ piece, positions, part = 0 }) => ({ ...piece, positions, part }));
  const byDriver = Object.fromEntries(DRIVERS.map(driver => [driver, contractParts.filter(p => p.driver === driver).length]));
  const listOf = map => [...map.values()].map(item => ({ ...item, objects: [...item.objects].sort() }));
  const report = {
    byDriver,
    parts: parts.map((part, i) => ({
      id: i + 1, name: part.name, kind: part.kind, driver: part.driver, objects: part.names,
      steps: part.driver === 'spin' ? 0 : part.stack.steps.length,
      ...(part.blades ? { blades: part.blades.blades, bladesFrom: part.blades.how } : {}),
      ...(part.stack.notes?.length ? { notes: part.stack.notes } : {}),
    })),
    baked: listOf(baked),
    ignored: listOf(ignored),
    frozen,
    // The objects that ride another's part (recipe.ride), and whether FlightGear moves them by an animation the parts
    // cannot follow (locked-track and the like) or leaves them static (moved: false).
    ridden: [...ridden].map(([object, rides]) => ({ object, rides, moved: movedUnfollowed(object) })),
    // An animation read in several frames speaks once.
    warnings: [...new Set(warnings)],
  };
  (recipe.bakeAnimations ?? []).forEach((rule, i) => {
    if (!rules.bakeAnimations[i].used) {
      errors.push(`the recipe bakes ${rule.property} of ${rule.objects.join(', ')}, but no animation of those objects has it`);
    }
  });
  return { pieces: outPieces, parts: contractParts, extra, report, errors: [...new Set(errors)] };
}

/**
 * The parts placed with their model: every pivot scaled by `scale` about the origin, then moved by `offset`; the
 * metres of a translation scaled; degrees and axes as they were. For the build's last placing of a model (modelContract:
 * centred on its span and length, the ground at z = 0 with the gear down), applied to the pieces' positions alike.
 */
export function transformParts(parts, { offset = [0, 0, 0], scale = 1 } = {}) {
  if (!(Number.isFinite(scale) && scale > 0) || !Array.isArray(offset) || offset.length !== 3
    || !offset.every(Number.isFinite)) {
    throw new Error(`parts: cannot place the parts by ${JSON.stringify(offset)} and scale ${scale}`);
  }
  const place = point => point.map((value, i) => round(value * scale + offset[i], 6));
  return parts.map(part => (part.driver === 'spin'
    ? { ...part, pivot: place(part.pivot), axis: [...part.axis] }
    : {
      ...part,
      chain: part.chain.map(step => ({
        op: step.op, pivot: step.op === 'rotate' ? place(step.pivot) : [0, 0, 0], axis: [...step.axis],
        keys: step.keys.map(([t, value]) => [t, step.op === 'translate' ? round(value * scale, 5) : value]),
      })),
    }));
}
