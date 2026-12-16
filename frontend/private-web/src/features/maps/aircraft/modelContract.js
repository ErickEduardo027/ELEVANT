// The contract of the OCC maps' 3D aircraft models, v2 (plan «Modelos 3D v2», PR 1 of 16 December 2026): what each
// type's folder under public/models/aircraft/ holds, what its GLB files may carry, what every vertex says about itself
// (the _DETAIL attribute), what a file says about its aircraft (asset.extras.occ: the frame of the livery, the moving
// parts, the lights, the cabin's doors) and the manifest v2, assembled from the folders' entry.json.
//
// Pure ESM without imports: no three, no DOM, no Node APIs (TextDecoder, a web standard, reads a GLB's JSON chunk).
// The app's loader and the pipeline of scripts/models read the same rules from here. Until the loader moves to v2, the
// runtime keeps reading the v1 manifest (aircraft/gltfModels.js), which validateManifest answers as `incompatible`.
//
// - Folder: LICENSE, NOTICE.md, SOURCE.md, entry.json, l1.<h12>.glb and, when the curated source has more than 20 000
//   triangles, l2.<h12>.glb (h12: the first 12 hex digits of the file's SHA-256). A GLB's name changes with its bytes,
//   so the server marks it immutable (next.config.mjs) and the manifest, revalidated on every read, names the current
//   one.
// - GLB: KHR_mesh_quantization only (used and required); no images, textures, samplers, animations, skins or cameras;
//   one material "occ" and one mesh, in the only node of the only scene (translation and uniform scale only, as the
//   quantizer leaves it); TRIANGLES with uint16 indices and at most 65 535 vertices per primitive; l1 in exactly one
//   primitive. Attributes, exactly: POSITION (SHORT normalized, 14 bits), NORMAL (BYTE normalized, 8 bits) and _DETAIL
//   (VEC4 UNSIGNED_BYTE, not normalized; three's GLTFLoader names it `_detail`).
// - Positions in the frame of the procedural models: x to the right, y toward the nose, z up, metres, centred on the
//   span and the length, the ground at z = 0 with the gear down. The file holds the rest pose (REST_POSE: gear down,
//   flaps, slats and spoilers retracted, reversers stowed): every step of a part's chain is 0 there.
// - asset.extras.occ (EXTRAS_KEY; whole-file metadata, readable from the JSON chunk without building a scene; three
//   hands it over as `gltf.asset.extras.occ`): `{ schema: 2, type, level, frame, parts, lights, cabin }`, checked by
//   validateModelExtras.

/** The schema of the manifest v2 and of every file's asset.extras.occ. */
export const MANIFEST_SCHEMA = 2;

/** The types with a model of their own in v2, in the order the pipeline works through them (each one in types.js). */
export const MODEL_TYPE_ORDER = Object.freeze([
  'A319', 'A320', 'A20N', 'A321', 'A21N', 'A332', 'A333', 'A339', 'A359', 'A388',
  'B737', 'B738', 'B739', 'B38M', 'B39M', 'B752', 'B772', 'B77W', 'B788', 'B789', 'B744',
  'CRJ9', 'E190', 'E195', 'AT76', 'DH8D', 'BCS3', 'C172', 'B350', 'GLF5', 'AS50', 'EC35',
]);

/** The levels of detail of a type's folder: `l1` always, `l2` only for a curated source above l1's triangles. */
export const MODEL_LEVELS = Object.freeze(['l1', 'l2']);

const deepFreeze = value => {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
};

/**
 * The budgets. `l2`: the followed aircraft (2.75 MiB); `l1`: the instanced ones (0.4 MiB, one primitive; with an l2 it
 * keeps at least min(l2's triangles, 8 000)). Per primitive at most 65 535 vertices (uint16 indices); per model at
 * most 63 parts (part ids 1–63 in _DETAIL), 12 of them spinning, 4 steps per chain, 16 keys per step and 32 lights.
 * All the GLB files together weigh at most 80 MiB. `partSamples`: how many evenly spaced values of t (0 to 1) a
 * part's chain is evaluated at when it is baked or checked (chainSamples).
 */
export const MODEL_BUDGETS = deepFreeze({
  l2: { maxTriangles: 150_000, maxBytes: 2_883_584 },
  l1: { maxTriangles: 20_000, maxBytes: 419_430, primitives: 1, minTriangles: 8_000 },
  maxVerticesPerPrimitive: 65_535,
  maxParts: 63,
  maxSpinParts: 12,
  maxChainSteps: 4,
  maxKeysPerStep: 16,
  maxLights: 32,
  totalBytes: 83_886_080,
  partSamples: 32,
});

/** The `levels` of the manifest v2, exactly. */
export const MANIFEST_LEVELS = deepFreeze({
  l1: { maxTriangles: MODEL_BUDGETS.l1.maxTriangles, primitives: MODEL_BUDGETS.l1.primitives },
  l2: { maxTriangles: MODEL_BUDGETS.l2.maxTriangles },
});

/** The texts of the manifest v2 (Spanish, as the v1 manifest's). */
export const MANIFEST_TEXT = Object.freeze({
  description: 'Modelos 3D de aviones de los mapas del OCC (contrato v2). Lo arma scripts/models con el entry.json de '
    + 'cada carpeta: no se edita a mano.',
  frame: 'x a la derecha, y hacia la nariz, z arriba, metros; centrado en la envergadura y la longitud; suelo en z = 0 '
    + 'con el tren abajo (el del modelo o el que dibuja la app)',
  format: 'GLB (glTF 2.0) l1|l2.<12 hex del SHA-256>.glb: KHR_mesh_quantization, una malla y un material «occ», sin '
    + 'texturas ni animaciones; _DETAIL por vértice y asset.extras.occ',
});

/** The default `generator` of an assembled manifest. */
export const MANIFEST_GENERATOR = 'ELEVANT scripts/models (contrato v2)';

/** The licences a model and each of its sources may carry (SPDX). */
export const MODEL_LICENCES = Object.freeze(['GPL-2.0-only', 'GPL-2.0-or-later', 'GPL-3.0-only', 'GPL-3.0-or-later']);

// Which licence a model may take from a source under each licence (the model's must be granted by every source).
const LICENCE_GRANTS = deepFreeze({
  'GPL-2.0-only': ['GPL-2.0-only'],
  'GPL-2.0-or-later': ['GPL-2.0-only', 'GPL-2.0-or-later', 'GPL-3.0-only', 'GPL-3.0-or-later'],
  'GPL-3.0-only': ['GPL-3.0-only'],
  'GPL-3.0-or-later': ['GPL-3.0-only', 'GPL-3.0-or-later'],
});

/** The notices of every type's folder, next to its entry.json and its GLB files. */
export const MODEL_NOTICE_FILES = Object.freeze(['LICENSE', 'NOTICE.md', 'SOURCE.md']);

/** The file of a type's folder the manifest is assembled from. */
export const ENTRY_FILE = 'entry.json';

/** The name of a model file: its level and the first 12 hex digits of its SHA-256. */
export const MODEL_FILE_PATTERN = /^l[12]\.[0-9a-f]{12}\.glb$/;

const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const ROLE = /^[a-z][a-z0-9-]*$/;

/** The file name of a level's model from its SHA-256 (64 lowercase hex digits), e.g. `l1.0123456789ab.glb`. */
export function modelFileName(level, sha256) {
  if (!MODEL_LEVELS.includes(level)) throw new TypeError(`A model level is l1 or l2, not ${String(level)}.`);
  if (typeof sha256 !== 'string' || !SHA256.test(sha256)) {
    throw new TypeError('A model file is named by its SHA-256: 64 lowercase hex digits.');
  }
  return `${level}.${sha256.slice(0, 12)}.glb`;
}

/** Every file a type's folder holds for an entry (validateEntry), sorted. */
export function modelFolderFiles(entry) {
  const models = MODEL_LEVELS.map(level => entry?.files?.[level]?.file).filter(file => typeof file === 'string');
  return [...MODEL_NOTICE_FILES, ENTRY_FILE, ...models].sort();
}

// ---------------------------------------------------------------------------------------------------------------------
// The GLB.

/** The only material of a model. */
export const MATERIAL_NAME = 'occ';

/** The extensions a model uses and requires, exactly. */
export const REQUIRED_EXTENSIONS = Object.freeze(['KHR_mesh_quantization']);

/** glTF component types. */
export const COMPONENT_TYPES = Object.freeze({
  BYTE: 5120, UNSIGNED_BYTE: 5121, SHORT: 5122, UNSIGNED_SHORT: 5123, UNSIGNED_INT: 5125, FLOAT: 5126,
});

/** The attributes of every primitive, exactly; `bits` is the quantization the pipeline applies. */
export const MODEL_ATTRIBUTES = deepFreeze({
  POSITION: { type: 'VEC3', componentType: COMPONENT_TYPES.SHORT, normalized: true, bits: 14 },
  NORMAL: { type: 'VEC3', componentType: COMPONENT_TYPES.BYTE, normalized: true, bits: 8 },
  _DETAIL: { type: 'VEC4', componentType: COMPONENT_TYPES.UNSIGNED_BYTE, normalized: false },
});

/** The name three's GLTFLoader gives _DETAIL (it lower-cases the attributes it does not know). */
export const DETAIL_THREE_ATTRIBUTE = '_detail';

const COMPONENT_BYTES = Object.freeze({ 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 });
const COMPONENT_NAMES = Object.freeze(Object.fromEntries(
  Object.entries(COMPONENT_TYPES).map(([name, code]) => [code, name]),
));
const TYPE_COMPONENTS = Object.freeze({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 });

// ---------------------------------------------------------------------------------------------------------------------
// _DETAIL: what every vertex is.

/** The channels of _DETAIL: x ambient occlusion, y part, z surface, w zone hint. */
export const DETAIL_CHANNELS = Object.freeze({ ao: 0, part: 1, surface: 2, zone: 3 });

/** _DETAIL x: the ambient occlusion baked into a vertex, 0 (closed) to 255 (open). */
export const AO_OPEN = 255;

/** _DETAIL z: what a vertex's surface is made of. */
export const SURFACE = Object.freeze({ paint: 0, glass: 1, dark: 2, metal: 3, gear: 4, tyre: 5, lens: 6, fan: 7 });

/** _DETAIL w: where the livery should take a vertex as being (0: let the livery's frame decide). */
export const ZONE_HINT = Object.freeze({
  auto: 0, fuselage: 1, belly: 2, fin: 3, stabiliser: 4, wing: 5, engine: 6, pylon: 7, nose: 8, controlSurface: 9,
  propeller: 10,
});

/** The largest value of each _DETAIL channel. */
export const DETAIL_LIMITS = Object.freeze({
  ao: AO_OPEN, part: MODEL_BUDGETS.maxParts, surface: Math.max(...Object.values(SURFACE)),
  zone: Math.max(...Object.values(ZONE_HINT)),
});

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);
const isInteger = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const isText = value => typeof value === 'string' && value.trim() !== '';

/**
 * The four bytes of a vertex's _DETAIL, `[ao, part, surface, zone]`: `ao` 0–255 (255, open, by default), `part` 0
 * (rigid) or 1–63, `surface` a value of SURFACE, `zone` a value of ZONE_HINT. Throws a RangeError for a value out of
 * its range.
 */
export function encodeDetail({ ao = AO_OPEN, part = 0, surface = SURFACE.paint, zone = ZONE_HINT.auto } = {}) {
  const values = { ao, part, surface, zone };
  const detail = [0, 0, 0, 0];
  for (const [name, value] of Object.entries(values)) {
    if (!isInteger(value, 0, DETAIL_LIMITS[name])) {
      throw new RangeError(`_DETAIL ${name} is an integer from 0 to ${DETAIL_LIMITS[name]}, not ${String(value)}.`);
    }
    detail[DETAIL_CHANNELS[name]] = value;
  }
  return detail;
}

/** The channels of the _DETAIL that starts at `offset` of an array of bytes: `{ ao, part, surface, zone }`. */
export function decodeDetail(detail, offset = 0) {
  return {
    ao: detail[offset + DETAIL_CHANNELS.ao],
    part: detail[offset + DETAIL_CHANNELS.part],
    surface: detail[offset + DETAIL_CHANNELS.surface],
    zone: detail[offset + DETAIL_CHANNELS.zone],
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The moving parts.

/** What moves a part. t runs from 0 to 1: gear 1 = down and locked, flap 1 = full landing flap. */
export const DRIVERS = Object.freeze(['gear', 'flap', 'spoiler', 'reverser', 'spin']);

/** What a part is. */
export const PART_KINDS = Object.freeze([
  'gear-leg', 'gear-door', 'wheel', 'flap', 'slat', 'spoiler', 'reverser', 'fan', 'propeller', 'rotor', 'tail-rotor',
  'other',
]);

/** The kinds of part that spin (driver "spin": no chain, a pivot, an axis and blades). */
export const SPIN_KINDS = Object.freeze(['fan', 'propeller', 'rotor', 'tail-rotor']);

/** The drivers each kind of part may have. */
export const PART_DRIVERS = deepFreeze({
  'gear-leg': ['gear'], 'gear-door': ['gear'], wheel: ['gear'], flap: ['flap'], slat: ['flap'], spoiler: ['spoiler'],
  reverser: ['reverser'], fan: ['spin'], propeller: ['spin'], rotor: ['spin'], 'tail-rotor': ['spin'],
  other: ['gear', 'flap', 'spoiler', 'reverser'],
});

/** The operations of a chain's step: a rotation in degrees about `axis` through `pivot`, or a translation in metres. */
export const CHAIN_OPS = Object.freeze(['rotate', 'translate']);

/** The t of each driver in the pose the GLB holds: gear down, everything else retracted or stowed. */
export const REST_POSE = Object.freeze({ gear: 1, flap: 0, spoiler: 0, reverser: 0 });

/** How far from 1 the length of an axis or a direction may be. */
export const UNIT_AXIS_TOLERANCE = 1e-3;

/** The most blades a spinning part may declare. */
export const MAX_BLADES = 64;

const REST_TOLERANCE = 1e-6;
const LIGHT_KEYS = Object.freeze(['kind', 'pos', 'part']);
const DIRECTED_LIGHT_KEYS = Object.freeze(['kind', 'pos', 'dir', 'coneDeg', 'part']);
const PART_KEYS = Object.freeze(['id', 'name', 'kind', 'driver', 'chain']);
const SPIN_PART_KEYS = Object.freeze(['id', 'name', 'kind', 'driver', 'pivot', 'axis', 'blades']);
const STEP_KEYS = Object.freeze(['op', 'pivot', 'axis', 'keys']);

const isVec3 = value => Array.isArray(value) && value.length === 3 && value.every(isFiniteNumber);
const isUnitVec3 = value => isVec3(value) && Math.abs(Math.hypot(...value) - 1) <= UNIT_AXIS_TOLERANCE;

/** The value of a step's keys (`[[t, value], …]`, t increasing) at `t`: linear between keys, held beyond the ends. */
export function keyValueAt(keys, t) {
  if (!Array.isArray(keys) || keys.length === 0) return 0;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i += 1) {
    const [t1, v1] = keys[i];
    if (t <= t1) {
      const [t0, v0] = keys[i - 1];
      return t1 === t0 ? v1 : v0 + ((t - t0) / (t1 - t0)) * (v1 - v0);
    }
  }
  return keys[keys.length - 1][1];
}

const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

// a · b, both column-major 4×4.
function multiply(a, b) {
  const out = new Array(16);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

// The matrix of one step at its value: a right-handed rotation of `value` degrees about `axis` through `pivot`
// (Rodrigues), or a translation of `value` metres along `axis`.
function stepMatrix(step, value) {
  const [ax, ay, az] = step.axis;
  if (step.op === 'translate') return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ax * value, ay * value, az * value, 1];
  const angle = (value * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = 1 - c;
  const m = [
    ax * ax * k + c, ay * ax * k + az * s, az * ax * k - ay * s, 0,
    ax * ay * k - az * s, ay * ay * k + c, az * ay * k + ax * s, 0,
    ax * az * k + ay * s, ay * az * k - ax * s, az * az * k + c, 0,
    0, 0, 0, 1,
  ];
  const [px, py, pz] = step.pivot;
  m[12] = px - (m[0] * px + m[4] * py + m[8] * pz);
  m[13] = py - (m[1] * px + m[5] * py + m[9] * pz);
  m[14] = pz - (m[2] * px + m[6] * py + m[10] * pz);
  return m;
}

/**
 * The column-major 4×4 matrix of a part's chain at `t`: its steps composed in order, the first one innermost (applied
 * first to the part's vertices), all of them in the model's frame at rest. At the driver's REST_POSE it is the
 * identity.
 */
export function chainMatrixAt(chain, t) {
  let matrix = IDENTITY.slice();
  for (const step of Array.isArray(chain) ? chain : []) {
    matrix = multiply(stepMatrix(step, keyValueAt(step.keys, t)), matrix);
  }
  return matrix;
}

/** A chain's matrices at MODEL_BUDGETS.partSamples evenly spaced values of t, from 0 to 1. */
export function chainSamples(chain) {
  const last = MODEL_BUDGETS.partSamples - 1;
  return Array.from({ length: MODEL_BUDGETS.partSamples }, (_, i) => chainMatrixAt(chain, i / last));
}

/** A point `[x, y, z]` moved by a column-major 4×4 matrix. */
export function transformPoint(matrix, [x, y, z]) {
  return [
    matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
    matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
    matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// The lights and the cabin.

/** The kinds of light a model may place. */
export const LIGHT_KINDS = Object.freeze([
  'nav-left', 'nav-right', 'nav-tail', 'beacon-top', 'beacon-bottom', 'strobe-left', 'strobe-right', 'strobe-tail',
  'landing-left', 'landing-right', 'landing-nose', 'taxi', 'turnoff-left', 'turnoff-right', 'logo-left', 'logo-right',
  'wing-left', 'wing-right',
]);

/**
 * The lights that shine one way: they carry `dir` (a unit vector) and `coneDeg` (the full angle of their cone). The
 * others (navigation, beacons, strobes) carry neither: their kind says how they shine.
 */
export const DIRECTED_LIGHT_KINDS = Object.freeze([
  'landing-left', 'landing-right', 'landing-nose', 'taxi', 'turnoff-left', 'turnoff-right', 'logo-left', 'logo-right',
  'wing-left', 'wing-right',
]);

/** Where a model's cabin doors come from: the model itself, or the table of aircraft/cabinLayouts.js. */
export const CABIN_SOURCES = Object.freeze(['modelo', 'tabla']);

/** The kinds of door of a cabin (asset.extras.occ.cabin and aircraft/cabinLayouts.js). */
export const DOOR_KINDS = Object.freeze(['pax', 'service', 'emergency', 'overwing', 'cargo']);

/** The sides of a door in asset.extras.occ.cabin: L (left, x < 0) or R. */
export const DOOR_SIDES = Object.freeze(['L', 'R']);

/** The most doors asset.extras.occ.cabin may list (both sides). */
export const MAX_CABIN_DOORS = 64;

/** Who draws the landing gear: the model (its parts) or the app (its procedural gear). */
export const GEAR_SOURCES = Object.freeze(['model', 'app']);

// ---------------------------------------------------------------------------------------------------------------------
// The frame of the livery, precomputed.

/** The nacelles per side the frame describes (the livery material reads as many: liveryMaterial.js MAX_ENGINES). */
export const MAX_FRAME_ENGINES = 2;

/** The keys of each part of the frame. */
export const FRAME_KEYS = deepFreeze({
  fuselage: ['axisZM', 'radiusM', 'halfWidthM', 'noseYM', 'tailYM'],
  fin: ['rootZM', 'topZM', 'aftYM', 'rootChordM', 'markYM', 'markZM', 'markWidthM'],
  name: ['y0M', 'lengthM', 'z0M', 'heightM'],
  engine: ['xM', 'zM', 'reachM', 'y0M', 'y1M'],
});

const millimetres = value => {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
};
const pick = (object, keys) => Object.fromEntries(keys.map(key => [key, millimetres(object[key])]));

/**
 * The frame of asset.extras.occ from what liveryMaterial.js's liveryFrame measures on a model (`{ halfLengthM, yMinM,
 * axisZM, radiusM, halfWidthM, fin, name, engines: [{ x, z, reachM, y0M, y1M }] }`), rounded to the millimetre: the
 * pipeline measures once and the runtime reads it (liveryFrameOf) instead of cutting the model in the browser.
 */
export function frameFromLivery(livery) {
  return {
    fuselage: {
      axisZM: millimetres(livery.axisZM),
      radiusM: millimetres(livery.radiusM),
      halfWidthM: millimetres(livery.halfWidthM),
      noseYM: millimetres(livery.yMinM + 2 * livery.halfLengthM),
      tailYM: millimetres(livery.yMinM),
    },
    fin: pick(livery.fin, FRAME_KEYS.fin),
    name: pick(livery.name, FRAME_KEYS.name),
    engines: (livery.engines ?? []).slice(0, MAX_FRAME_ENGINES).map(engine => ({
      xM: millimetres(engine.x), zM: millimetres(engine.z), reachM: millimetres(engine.reachM),
      y0M: millimetres(engine.y0M), y1M: millimetres(engine.y1M),
    })),
  };
}

/** The frame liveryMaterial.js's frameUniforms reads (liveryFrame's shape, frozen) from asset.extras.occ's frame. */
export function liveryFrameOf(frame) {
  const { fuselage, fin, name } = frame;
  return deepFreeze({
    halfLengthM: (fuselage.noseYM - fuselage.tailYM) / 2,
    yMinM: fuselage.tailYM,
    axisZM: fuselage.axisZM,
    radiusM: fuselage.radiusM,
    halfWidthM: fuselage.halfWidthM,
    fin: Object.fromEntries(FRAME_KEYS.fin.map(key => [key, fin[key]])),
    name: Object.fromEntries(FRAME_KEYS.name.map(key => [key, name[key]])),
    engines: frame.engines.slice(0, MAX_FRAME_ENGINES).map(engine => ({
      x: engine.xM, z: engine.zM, reachM: engine.reachM, y0M: engine.y0M, y1M: engine.y1M,
    })),
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Checks. Every check answers a list of errors, each one `path: what is wrong` (empty when all is well).

// Reports a value that is not an object, a missing required key or a key the contract does not know.
function checkKeys(errors, path, value, required, optional = []) {
  if (!isObject(value)) {
    errors.push(`${path}: must be an object`);
    return false;
  }
  const before = errors.length;
  for (const key of required) if (!Object.hasOwn(value, key)) errors.push(`${path}.${key}: is missing`);
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) errors.push(`${path}.${key}: is not part of the contract`);
  }
  return errors.length === before;
}

// Reports the keys of `object` that are not finite numbers; true when all of them are.
function finiteNumbers(errors, path, object, keys) {
  if (!checkKeys(errors, path, object, keys)) return false;
  const bad = keys.filter(key => !isFiniteNumber(object[key]));
  for (const key of bad) errors.push(`${path}.${key}: must be a finite number`);
  return bad.length === 0;
}

function validateFrame(frame, path, errors) {
  const before = errors.length;
  if (!checkKeys(errors, path, frame, ['fuselage', 'fin', 'name', 'engines'])) return false;
  if (finiteNumbers(errors, `${path}.fuselage`, frame.fuselage, FRAME_KEYS.fuselage)) {
    const { radiusM, halfWidthM, noseYM, tailYM } = frame.fuselage;
    if (!(radiusM > 0)) errors.push(`${path}.fuselage.radiusM: must be positive`);
    if (!(halfWidthM > 0)) errors.push(`${path}.fuselage.halfWidthM: must be positive`);
    if (!(noseYM > tailYM)) errors.push(`${path}.fuselage.noseYM: must be ahead of tailYM`);
  }
  if (finiteNumbers(errors, `${path}.fin`, frame.fin, FRAME_KEYS.fin)) {
    if (!(frame.fin.topZM > frame.fin.rootZM)) errors.push(`${path}.fin.topZM: must be above rootZM`);
    if (frame.fin.rootChordM < 0) errors.push(`${path}.fin.rootChordM: must not be negative`);
    if (frame.fin.markWidthM < 0) errors.push(`${path}.fin.markWidthM: must not be negative`);
  }
  if (finiteNumbers(errors, `${path}.name`, frame.name, FRAME_KEYS.name)) {
    if (frame.name.lengthM < 0) errors.push(`${path}.name.lengthM: must not be negative`);
    if (frame.name.heightM < 0) errors.push(`${path}.name.heightM: must not be negative`);
  }
  if (!Array.isArray(frame.engines) || frame.engines.length > MAX_FRAME_ENGINES) {
    errors.push(`${path}.engines: must list at most ${MAX_FRAME_ENGINES} nacelles per side`);
  } else {
    frame.engines.forEach((engine, i) => {
      const where = `${path}.engines[${i}]`;
      if (!finiteNumbers(errors, where, engine, FRAME_KEYS.engine)) return;
      if (engine.xM < 0) errors.push(`${where}.xM: is measured from the centre line, never negative`);
      if (!(engine.reachM > 0)) errors.push(`${where}.reachM: must be positive`);
      if (!(engine.y1M > engine.y0M)) errors.push(`${where}.y1M: must be ahead of y0M`);
    });
  }
  return errors.length === before;
}

function validateKeys(keys, path, step, driver, errors) {
  const { maxKeysPerStep } = MODEL_BUDGETS;
  if (!Array.isArray(keys) || keys.length < 2) {
    errors.push(`${path}: must list 2 to ${maxKeysPerStep} keys [t, value]`);
    return;
  }
  if (keys.length > maxKeysPerStep) errors.push(`${path}: ${keys.length} keys, more than ${maxKeysPerStep}`);
  let previous = -Infinity;
  let sound = true;
  keys.forEach((key, i) => {
    if (!Array.isArray(key) || key.length !== 2 || !key.every(isFiniteNumber)) {
      errors.push(`${path}[${i}]: must be [t, value], two finite numbers`);
      sound = false;
      return;
    }
    const [t, value] = key;
    if (t < 0 || t > 1) {
      errors.push(`${path}[${i}]: t ${t} is outside [0, 1]`);
      sound = false;
    }
    if (t <= previous) {
      errors.push(`${path}[${i}]: t must increase strictly`);
      sound = false;
    }
    previous = t;
    if (step.op === 'rotate' && Math.abs(value) > 360) {
      errors.push(`${path}[${i}]: ${value} degrees is more than a turn`);
    }
  });
  if (sound && Object.hasOwn(REST_POSE, driver)) {
    const rest = keyValueAt(keys, REST_POSE[driver]);
    if (Math.abs(rest) > REST_TOLERANCE) {
      errors.push(`${path}: is ${rest} at rest (t = ${REST_POSE[driver]}), not 0: the GLB holds the rest pose`);
    }
  }
}

function validateChain(chain, path, driver, errors) {
  const { maxChainSteps } = MODEL_BUDGETS;
  if (!Array.isArray(chain) || chain.length === 0) {
    errors.push(`${path}: must list 1 to ${maxChainSteps} steps`);
    return;
  }
  if (chain.length > maxChainSteps) errors.push(`${path}: ${chain.length} steps, more than ${maxChainSteps}`);
  chain.forEach((step, i) => {
    const where = `${path}[${i}]`;
    if (!checkKeys(errors, where, step, STEP_KEYS)) return;
    if (!CHAIN_OPS.includes(step.op)) errors.push(`${where}.op: must be one of ${CHAIN_OPS.join(', ')}`);
    if (!isVec3(step.pivot)) errors.push(`${where}.pivot: must be three finite numbers`);
    if (!isUnitVec3(step.axis)) errors.push(`${where}.axis: must be a unit vector (±${UNIT_AXIS_TOLERANCE})`);
    validateKeys(step.keys, `${where}.keys`, step, driver, errors);
  });
}

// Checks the parts; answers the sound ones by id.
function validateParts(parts, path, errors) {
  const byId = new Map();
  const { maxParts, maxSpinParts } = MODEL_BUDGETS;
  if (!Array.isArray(parts)) {
    errors.push(`${path}: must be an array`);
    return byId;
  }
  if (parts.length > maxParts) errors.push(`${path}: ${parts.length} parts, more than ${maxParts}`);
  let spinning = 0;
  parts.forEach((part, i) => {
    const where = `${path}[${i}]`;
    const spin = isObject(part) && part.driver === 'spin';
    if (!checkKeys(errors, where, part, spin ? SPIN_PART_KEYS : PART_KEYS)) return;
    if (spin) spinning += 1;
    if (!isInteger(part.id, 1, maxParts)) errors.push(`${where}.id: must be an integer from 1 to ${maxParts}`);
    else if (byId.has(part.id)) errors.push(`${where}.id: ${part.id} is repeated`);
    else byId.set(part.id, part);
    if (!isText(part.name)) errors.push(`${where}.name: must be non-empty text`);
    if (!PART_KINDS.includes(part.kind)) errors.push(`${where}.kind: must be one of ${PART_KINDS.join(', ')}`);
    if (!DRIVERS.includes(part.driver)) errors.push(`${where}.driver: must be one of ${DRIVERS.join(', ')}`);
    else if (PART_KINDS.includes(part.kind) && !PART_DRIVERS[part.kind].includes(part.driver)) {
      const allowed = PART_DRIVERS[part.kind].join(' or ');
      errors.push(`${where}.driver: a ${part.kind} moves with ${allowed}, not ${part.driver}`);
    }
    if (spin) {
      if (!isVec3(part.pivot)) errors.push(`${where}.pivot: must be three finite numbers`);
      if (!isUnitVec3(part.axis)) errors.push(`${where}.axis: must be a unit vector (±${UNIT_AXIS_TOLERANCE})`);
      if (!isInteger(part.blades, 1, MAX_BLADES)) {
        errors.push(`${where}.blades: must be an integer from 1 to ${MAX_BLADES}`);
      }
    } else {
      validateChain(part.chain, `${where}.chain`, part.driver, errors);
    }
  });
  if (spinning > maxSpinParts) errors.push(`${path}: ${spinning} spinning parts, more than ${maxSpinParts}`);
  return byId;
}

function validateLights(lights, path, parts, errors) {
  const { maxLights, maxParts } = MODEL_BUDGETS;
  if (!Array.isArray(lights)) {
    errors.push(`${path}: must be an array`);
    return;
  }
  if (lights.length > maxLights) errors.push(`${path}: ${lights.length} lights, more than ${maxLights}`);
  lights.forEach((light, i) => {
    const where = `${path}[${i}]`;
    const directed = isObject(light) && DIRECTED_LIGHT_KINDS.includes(light.kind);
    if (!checkKeys(errors, where, light, directed ? DIRECTED_LIGHT_KEYS : LIGHT_KEYS)) return;
    if (!LIGHT_KINDS.includes(light.kind)) errors.push(`${where}.kind: must be one of ${LIGHT_KINDS.join(', ')}`);
    if (!isVec3(light.pos)) errors.push(`${where}.pos: must be three finite numbers`);
    if (directed) {
      if (!isUnitVec3(light.dir)) errors.push(`${where}.dir: must be a unit vector (±${UNIT_AXIS_TOLERANCE})`);
      if (!(isFiniteNumber(light.coneDeg) && light.coneDeg > 0 && light.coneDeg <= 180)) {
        errors.push(`${where}.coneDeg: must be more than 0 and at most 180`);
      }
    }
    if (!isInteger(light.part, 0, maxParts)) {
      errors.push(`${where}.part: must be 0 (rigid) or a part id from 1 to ${maxParts}`);
    } else if (light.part !== 0) {
      const part = parts.get(light.part);
      if (part === undefined) errors.push(`${where}.part: ${light.part} is not one of the parts`);
      else if (part.driver === 'spin') errors.push(`${where}.part: a light does not ride a spinning part`);
    }
  });
}

function validateCabin(cabin, path, fuselage, errors) {
  if (!checkKeys(errors, path, cabin, ['source', 'doors'])) return;
  if (!CABIN_SOURCES.includes(cabin.source)) errors.push(`${path}.source: must be one of ${CABIN_SOURCES.join(', ')}`);
  if (!Array.isArray(cabin.doors)) {
    errors.push(`${path}.doors: must be an array`);
    return;
  }
  if (cabin.doors.length > MAX_CABIN_DOORS) {
    errors.push(`${path}.doors: ${cabin.doors.length} doors, more than ${MAX_CABIN_DOORS}`);
  }
  cabin.doors.forEach((door, i) => {
    const where = `${path}.doors[${i}]`;
    if (!checkKeys(errors, where, door, ['side', 'kind', 'yM', 'zM', 'widthM', 'heightM'])) return;
    if (!DOOR_SIDES.includes(door.side)) errors.push(`${where}.side: must be L or R`);
    if (!DOOR_KINDS.includes(door.kind)) errors.push(`${where}.kind: must be one of ${DOOR_KINDS.join(', ')}`);
    for (const key of ['yM', 'zM']) {
      if (!isFiniteNumber(door[key])) errors.push(`${where}.${key}: must be a finite number`);
    }
    for (const key of ['widthM', 'heightM']) {
      if (!(isFiniteNumber(door[key]) && door[key] > 0)) errors.push(`${where}.${key}: must be a positive number`);
    }
    if (fuselage !== null && isFiniteNumber(door.yM) && (door.yM <= fuselage.tailYM || door.yM >= fuselage.noseYM)) {
      errors.push(`${where}.yM: ${door.yM} is outside the fuselage (${fuselage.tailYM} to ${fuselage.noseYM})`);
    }
  });
}

/** Where a model's own metadata lives: asset.extras[EXTRAS_KEY]. */
export const EXTRAS_KEY = 'occ';

/** A glTF document's asset.extras.occ, or null. */
export function modelExtrasOf(json) {
  const extras = json?.asset?.extras?.[EXTRAS_KEY];
  return extras === undefined ? null : extras;
}

/**
 * The errors of a model's asset.extras.occ (none: []): schema 2; `type` and `level` those of the file (when given);
 * the frame complete and finite; at most 63 parts with ids 1–63, each with a driver its kind allows, a chain of at
 * most 4 steps of unit axes and at most 16 keys with t in [0, 1] strictly increasing and 0 at rest, or (spinning, at
 * most 12) a pivot, a unit axis and blades; at most 32 lights of known kinds, on a rigid or a moving part; the cabin's
 * doors on L or R, inside the fuselage.
 */
export function validateModelExtras(extras, { type, level } = {}) {
  const errors = [];
  const path = EXTRAS_KEY;
  if (!checkKeys(errors, path, extras, ['schema', 'type', 'level', 'frame', 'parts', 'lights', 'cabin'])) return errors;
  if (extras.schema !== MANIFEST_SCHEMA) errors.push(`${path}.schema: must be ${MANIFEST_SCHEMA}`);
  if (!MODEL_TYPE_ORDER.includes(extras.type)) {
    errors.push(`${path}.type: ${String(extras.type)} is not a model type`);
  } else if (type !== undefined && extras.type !== type) {
    errors.push(`${path}.type: is ${extras.type}, not ${type}`);
  }
  if (!MODEL_LEVELS.includes(extras.level)) {
    errors.push(`${path}.level: must be l1 or l2`);
  } else if (level !== undefined && extras.level !== level) {
    errors.push(`${path}.level: is ${extras.level}, not ${level}`);
  }
  const frameSound = validateFrame(extras.frame, `${path}.frame`, errors);
  const parts = validateParts(extras.parts, `${path}.parts`, errors);
  validateLights(extras.lights, `${path}.lights`, parts, errors);
  validateCabin(extras.cabin, `${path}.cabin`, frameSound ? extras.frame.fuselage : null, errors);
  return errors;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading and checking a GLB.

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

/**
 * The JSON document and the binary chunk (a Uint8Array view, or null) of a GLB in memory (a Uint8Array, another
 * ArrayBuffer view or an ArrayBuffer). Throws a TypeError when it is not a GLB 2 of a JSON chunk and at most a BIN
 * chunk.
 */
export function readGlb(bytes) {
  let data = null;
  if (ArrayBuffer.isView(bytes)) data = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  else if (bytes instanceof ArrayBuffer) data = new Uint8Array(bytes);
  if (data === null) throw new TypeError('A GLB is read from bytes: a Uint8Array or an ArrayBuffer.');
  if (data.byteLength < 20) throw new TypeError('The GLB is shorter than its headers.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new TypeError('The file is not a GLB (no glTF magic).');
  if (view.getUint32(4, true) !== 2) throw new TypeError('The GLB is not version 2.');
  if (view.getUint32(8, true) !== data.byteLength) throw new TypeError('The GLB\'s length does not match its bytes.');
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== CHUNK_JSON || jsonLength % 4 !== 0 || 20 + jsonLength > data.byteLength) {
    throw new TypeError('The GLB does not start with a padded JSON chunk.');
  }
  let json;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(20, 20 + jsonLength)));
  } catch {
    throw new TypeError('The GLB\'s JSON chunk is not UTF-8 JSON.');
  }
  const offset = 20 + jsonLength;
  if (offset === data.byteLength) return { json, bin: null };
  if (offset + 8 > data.byteLength) throw new TypeError('The GLB ends inside a chunk header.');
  const binLength = view.getUint32(offset, true);
  if (view.getUint32(offset + 4, true) !== CHUNK_BIN || binLength % 4 !== 0
    || offset + 8 + binLength !== data.byteLength) {
    throw new TypeError('After its JSON chunk a GLB holds one padded BIN chunk and nothing else.');
  }
  return { json, bin: data.subarray(offset + 8, offset + 8 + binLength) };
}

const accessorAt = (json, index) => (Number.isInteger(index) && Array.isArray(json.accessors)
  && isObject(json.accessors[index]) ? json.accessors[index] : null);
const sameList = (value, expected) => Array.isArray(value) && value.length === expected.length
  && value.every((item, i) => item === expected[i]);
const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * The values of an accessor of a GLB (`json` and its `bin` chunk), as plain numbers in element order (interleaved
 * buffer views read through their stride). Throws a RangeError for an accessor it cannot read within its buffer view.
 */
export function readAccessor(json, bin, index) {
  const accessor = accessorAt(json, index);
  const view = accessor === null ? undefined : json.bufferViews?.[accessor.bufferView];
  const components = TYPE_COMPONENTS[accessor?.type];
  const size = COMPONENT_BYTES[accessor?.componentType];
  if (!isObject(view) || components === undefined || size === undefined || accessor.sparse !== undefined
    || !isInteger(accessor.count, 0, Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(`Accessor ${index} cannot be read.`);
  }
  const element = components * size;
  const stride = view.byteStride ?? element;
  const viewStart = view.byteOffset ?? 0;
  const start = viewStart + (accessor.byteOffset ?? 0);
  const end = accessor.count === 0 ? start : start + stride * (accessor.count - 1) + element;
  if (stride < element || end > viewStart + view.byteLength || end > bin.byteLength) {
    throw new RangeError(`Accessor ${index} runs past its buffer view.`);
  }
  const data = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const read = {
    5120: offset => data.getInt8(offset),
    5121: offset => data.getUint8(offset),
    5122: offset => data.getInt16(offset, true),
    5123: offset => data.getUint16(offset, true),
    5125: offset => data.getUint32(offset, true),
    5126: offset => data.getFloat32(offset, true),
  }[accessor.componentType];
  const values = new Array(accessor.count * components);
  for (let i = 0; i < accessor.count; i += 1) {
    for (let c = 0; c < components; c += 1) values[i * components + c] = read(start + i * stride + c * size);
  }
  return values;
}

function checkPrimitive(json, primitive, path, errors) {
  if (!isObject(primitive)) {
    errors.push(`${path}: must be an object`);
    return;
  }
  if (primitive.mode !== undefined && primitive.mode !== 4) errors.push(`${path}.mode: must be TRIANGLES (4)`);
  if (primitive.material !== 0) errors.push(`${path}.material: must be 0, the "${MATERIAL_NAME}" material`);
  if (primitive.targets !== undefined) errors.push(`${path}.targets: a model has no morph targets`);
  if (primitive.extensions !== undefined) errors.push(`${path}.extensions: a primitive declares no extensions`);
  const names = Object.keys(MODEL_ATTRIBUTES);
  const attributes = isObject(primitive.attributes) ? primitive.attributes : {};
  const keys = Object.keys(attributes);
  if (keys.length !== names.length || !names.every(name => keys.includes(name))) {
    errors.push(`${path}.attributes: must be exactly ${names.join(', ')}`);
  }
  let count = null;
  for (const [name, spec] of Object.entries(MODEL_ATTRIBUTES)) {
    const where = `${path}.attributes.${name}`;
    const accessor = accessorAt(json, attributes[name]);
    if (accessor === null) {
      errors.push(`${where}: names no accessor`);
      continue;
    }
    if (accessor.type !== spec.type || accessor.componentType !== spec.componentType
      || (accessor.normalized === true) !== spec.normalized) {
      errors.push(`${where}: must be ${spec.type} ${COMPONENT_NAMES[spec.componentType]}, `
        + `${spec.normalized ? 'normalized' : 'not normalized'}`);
    }
    if (accessor.sparse !== undefined) errors.push(`${where}: must not be sparse`);
    if (!Number.isInteger(accessor.bufferView)) errors.push(`${where}: must have a buffer view`);
    if (count === null) count = accessor.count;
    else if (accessor.count !== count) errors.push(`${where}: has ${accessor.count} vertices, not ${count}`);
    if (name === 'POSITION' && !(isVec3(accessor.min) && isVec3(accessor.max))) {
      errors.push(`${where}: must carry its min and max`);
    }
  }
  if (!isInteger(count, 1, MODEL_BUDGETS.maxVerticesPerPrimitive)) {
    errors.push(`${path}: must have 1 to ${MODEL_BUDGETS.maxVerticesPerPrimitive} vertices`);
  }
  const indices = accessorAt(json, primitive.indices);
  if (indices === null) {
    errors.push(`${path}.indices: names no accessor`);
  } else {
    if (indices.type !== 'SCALAR' || indices.componentType !== COMPONENT_TYPES.UNSIGNED_SHORT
      || indices.normalized === true) {
      errors.push(`${path}.indices: must be SCALAR UNSIGNED_SHORT`);
    }
    if (indices.sparse !== undefined) errors.push(`${path}.indices: must not be sparse`);
    if (!Number.isInteger(indices.bufferView)) errors.push(`${path}.indices: must have a buffer view`);
    if (!(isInteger(indices.count, 3, Number.MAX_SAFE_INTEGER) && indices.count % 3 === 0)) {
      errors.push(`${path}.indices: must hold whole triangles`);
    }
  }
}

function checkNodes(json, errors) {
  if (!Array.isArray(json.nodes) || json.nodes.length !== 1 || !isObject(json.nodes[0])) {
    errors.push('nodes: must be exactly one node');
  } else {
    const node = json.nodes[0];
    if (node.mesh !== 0) errors.push('nodes[0].mesh: must be 0');
    for (const key of ['children', 'matrix', 'skin', 'camera', 'weights', 'extensions']) {
      if (node[key] !== undefined) errors.push(`nodes[0].${key}: is not allowed`);
    }
    const identity = Array.isArray(node.rotation) && node.rotation.length === 4 && node.rotation.every(isFiniteNumber)
      && near(node.rotation[3], 1) && node.rotation.slice(0, 3).every(value => near(value, 0));
    if (node.rotation !== undefined && !identity) {
      errors.push('nodes[0].rotation: must be absent or the identity');
    }
    if (node.scale !== undefined && !(isVec3(node.scale) && node.scale[0] > 0 && near(node.scale[1], node.scale[0])
      && near(node.scale[2], node.scale[0]))) {
      errors.push('nodes[0].scale: must be absent or uniform and positive');
    }
    if (node.translation !== undefined && !isVec3(node.translation)) {
      errors.push('nodes[0].translation: must be three finite numbers');
    }
  }
  if (!Array.isArray(json.scenes) || json.scenes.length !== 1 || !sameList(json.scenes[0]?.nodes, [0])) {
    errors.push('scenes: must be exactly one scene holding node 0');
  }
  if (json.scene !== undefined && json.scene !== 0) errors.push('scene: must be 0');
}

function checkBuffers(json, errors) {
  const buffer = Array.isArray(json.buffers) && json.buffers.length === 1 ? json.buffers[0] : null;
  if (!isObject(buffer) || buffer.uri !== undefined || !isInteger(buffer.byteLength, 1, Number.MAX_SAFE_INTEGER)) {
    errors.push('buffers: must be exactly one buffer, the GLB\'s binary chunk (no uri)');
    return;
  }
  if (!Array.isArray(json.bufferViews)) {
    errors.push('bufferViews: must be an array');
    return;
  }
  json.bufferViews.forEach((view, i) => {
    const offset = view?.byteOffset ?? 0;
    if (!isObject(view) || view.buffer !== 0 || !isInteger(offset, 0, Number.MAX_SAFE_INTEGER)
      || !isInteger(view.byteLength, 1, Number.MAX_SAFE_INTEGER) || offset + view.byteLength > buffer.byteLength
      || (view.byteStride !== undefined && !(isInteger(view.byteStride, 4, 252) && view.byteStride % 4 === 0))) {
      errors.push(`bufferViews[${i}]: must lie inside buffer 0`);
    }
  });
}

/**
 * The errors of a model's glTF document (a GLB's JSON chunk) against the contract (none: []): see this module's
 * comment.
 * `type` and `level`, when given, must be those its asset.extras.occ names.
 */
export function validateModelGltf(json, { type, level } = {}) {
  if (!isObject(json)) return ['glTF: must be a JSON object'];
  const errors = [];
  if (!isObject(json.asset) || json.asset.version !== '2.0') errors.push('asset.version: must be "2.0"');
  if (json.asset?.minVersion !== undefined && json.asset.minVersion !== '2.0') {
    errors.push('asset.minVersion: must be "2.0"');
  }
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    if (!sameList(json[key], REQUIRED_EXTENSIONS)) {
      errors.push(`${key}: must be exactly ${JSON.stringify(REQUIRED_EXTENSIONS)}`);
    }
  }
  if (json.extensions !== undefined) errors.push('extensions: a model declares no root extensions');
  for (const key of ['images', 'textures', 'samplers', 'animations', 'skins', 'cameras']) {
    if (json[key] !== undefined && !(Array.isArray(json[key]) && json[key].length === 0)) {
      errors.push(`${key}: a model has none`);
    }
  }
  if (!Array.isArray(json.materials) || json.materials.length !== 1 || json.materials[0]?.name !== MATERIAL_NAME) {
    errors.push(`materials: must be exactly one material named "${MATERIAL_NAME}"`);
  } else if (json.materials[0].extensions !== undefined) {
    errors.push('materials[0].extensions: the material declares no extensions');
  }
  if (!Array.isArray(json.meshes) || json.meshes.length !== 1 || !isObject(json.meshes[0])) {
    errors.push('meshes: must be exactly one mesh');
  } else {
    const { primitives, weights } = json.meshes[0];
    if (weights !== undefined) errors.push('meshes[0].weights: a model has no morph targets');
    if (!Array.isArray(primitives) || primitives.length === 0) {
      errors.push('meshes[0].primitives: must not be empty');
    } else {
      if (level === 'l1' && primitives.length !== MODEL_BUDGETS.l1.primitives) {
        errors.push(`meshes[0].primitives: an l1 model has exactly ${MODEL_BUDGETS.l1.primitives} primitive`);
      }
      primitives.forEach((primitive, i) => checkPrimitive(json, primitive, `meshes[0].primitives[${i}]`, errors));
    }
  }
  checkNodes(json, errors);
  checkBuffers(json, errors);
  const assetExtras = json.asset?.extras;
  if (!isObject(assetExtras) || Object.keys(assetExtras).length !== 1 || !Object.hasOwn(assetExtras, EXTRAS_KEY)) {
    errors.push(`asset.extras: must hold only "${EXTRAS_KEY}"`);
  }
  if (isObject(assetExtras) && Object.hasOwn(assetExtras, EXTRAS_KEY)) {
    errors.push(...validateModelExtras(assetExtras[EXTRAS_KEY], { type, level }).map(error => `asset.extras.${error}`));
  }
  return errors;
}

// The data checks of a document that passed validateModelGltf: indices inside their primitive, _DETAIL in range and
// naming only parts of asset.extras.occ.
function checkModelData(json, bin, errors) {
  const extras = modelExtrasOf(json);
  const partIds = new Set(extras.parts.map(part => part.id));
  json.meshes[0].primitives.forEach((primitive, p) => {
    const path = `meshes[0].primitives[${p}]`;
    const count = json.accessors[primitive.attributes.POSITION].count;
    const indices = readAccessor(json, bin, primitive.indices);
    const outside = indices.findIndex(index => index >= count);
    if (outside >= 0) errors.push(`${path}.indices: index ${indices[outside]} is past the ${count} vertices`);
    const detail = readAccessor(json, bin, primitive.attributes._DETAIL);
    const reported = new Set();
    for (let v = 0; v < count; v += 1) {
      const { part, surface, zone } = decodeDetail(detail, 4 * v);
      if (part !== 0 && !partIds.has(part) && !reported.has('part')) {
        reported.add('part');
        errors.push(`${path}.attributes._DETAIL: vertex ${v} names part ${part}, not one of asset.extras.occ.parts`);
      }
      if (surface > DETAIL_LIMITS.surface && !reported.has('surface')) {
        reported.add('surface');
        errors.push(`${path}.attributes._DETAIL: vertex ${v} has surface ${surface}, beyond ${DETAIL_LIMITS.surface}`);
      }
      if (zone > DETAIL_LIMITS.zone && !reported.has('zone')) {
        reported.add('zone');
        errors.push(`${path}.attributes._DETAIL: vertex ${v} has zone ${zone}, beyond ${DETAIL_LIMITS.zone}`);
      }
    }
  });
}

/**
 * A model file (the GLB's bytes) against the contract and the budgets of its level: `{ errors, stats: { bytes,
 * triangles, vertices, primitives } | null, json, extras }`. `type` and `level` are those of the file it should be.
 */
export function inspectModelGlb(bytes, { type, level } = {}) {
  let glb;
  try {
    glb = readGlb(bytes);
  } catch (error) {
    return { errors: [`glb: ${error.message}`], stats: null, json: null, extras: null };
  }
  const { json, bin } = glb;
  const errors = validateModelGltf(json, { type, level });
  const primitives = Array.isArray(json?.meshes?.[0]?.primitives) ? json.meshes[0].primitives : [];
  const countOf = index => accessorAt(json, index)?.count ?? 0;
  const stats = {
    bytes: bytes.byteLength,
    triangles: primitives.reduce((sum, primitive) => sum + Math.floor(countOf(primitive?.indices) / 3), 0),
    vertices: primitives.reduce((sum, primitive) => sum + countOf(primitive?.attributes?.POSITION), 0),
    primitives: primitives.length,
  };
  const budget = MODEL_BUDGETS[level];
  if (budget !== undefined) {
    if (stats.bytes > budget.maxBytes) {
      errors.push(`glb: ${stats.bytes} bytes, more than ${budget.maxBytes} for ${level}`);
    }
    if (stats.triangles > budget.maxTriangles) {
      errors.push(`glb: ${stats.triangles} triangles, more than ${budget.maxTriangles} for ${level}`);
    }
    if (level === 'l2' && stats.triangles <= MODEL_BUDGETS.l1.maxTriangles) {
      errors.push(`glb: an l2 model has more than ${MODEL_BUDGETS.l1.maxTriangles} triangles (else l1 is the model)`);
    }
  }
  if (bin === null) {
    errors.push('glb: has no binary chunk');
  } else if (json.buffers?.[0]?.byteLength > bin.byteLength) {
    errors.push('glb: its binary chunk is shorter than buffer 0');
  }
  if (errors.length === 0) {
    try {
      checkModelData(json, bin, errors);
    } catch (error) {
      errors.push(`glb: ${error.message}`);
    }
  }
  return { errors, stats, json, extras: modelExtrasOf(json) };
}

// ---------------------------------------------------------------------------------------------------------------------
// entry.json and the manifest v2.

const ENTRY_KEYS = Object.freeze([
  'name', 'proxy', 'licence', 'changeDate', 'dims', 'gear', 'parts', 'spinParts', 'lights', 'files', 'sources',
]);
const FILE_KEYS = deepFreeze({
  l1: ['file', 'bytes', 'sha256', 'triangles', 'vertices'],
  l2: ['file', 'bytes', 'sha256', 'triangles', 'vertices', 'primitives'],
});
const SOURCE_KEYS = Object.freeze(['role', 'repository', 'commit', 'files', 'licence', 'authors', 'upstream']);
const MANIFEST_KEYS = Object.freeze([
  'schema', 'description', 'generator', 'frame', 'format', 'levels', 'totalBytes', 'aircraft',
]);

const isIsoDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};
const isTextList = value => Array.isArray(value) && value.length > 0 && value.every(isText);

function validateFiles(files, errors) {
  if (!checkKeys(errors, 'entry.files', files, ['l1'], ['l2'])) return;
  const { maxVerticesPerPrimitive } = MODEL_BUDGETS;
  const sound = {};
  for (const level of MODEL_LEVELS) {
    const file = files[level];
    const path = `entry.files.${level}`;
    if (file === undefined || !checkKeys(errors, path, file, FILE_KEYS[level])) continue;
    const budget = MODEL_BUDGETS[level];
    const before = errors.length;
    if (typeof file.sha256 !== 'string' || !SHA256.test(file.sha256)) {
      errors.push(`${path}.sha256: must be 64 lowercase hex digits`);
    } else if (file.file !== modelFileName(level, file.sha256)) {
      errors.push(`${path}.file: must be ${modelFileName(level, file.sha256)}, named by its SHA-256`);
    }
    if (!isInteger(file.bytes, 1, budget.maxBytes)) {
      errors.push(`${path}.bytes: must be an integer from 1 to ${budget.maxBytes}`);
    }
    if (!isInteger(file.triangles, 1, budget.maxTriangles)) {
      errors.push(`${path}.triangles: must be an integer from 1 to ${budget.maxTriangles}`);
    }
    const primitives = level === 'l1' ? MODEL_BUDGETS.l1.primitives : file.primitives;
    if (level === 'l2' && !isInteger(file.primitives, 1, Number.MAX_SAFE_INTEGER)) {
      errors.push(`${path}.primitives: must be a positive integer`);
    } else if (!isInteger(file.vertices, 3, primitives * maxVerticesPerPrimitive)) {
      errors.push(`${path}.vertices: must be an integer from 3 to ${primitives * maxVerticesPerPrimitive}`);
    }
    if (errors.length === before) sound[level] = file;
  }
  if (sound.l1 !== undefined && sound.l2 !== undefined) {
    const { l1, l2 } = sound;
    if (l2.triangles <= MODEL_BUDGETS.l1.maxTriangles) {
      errors.push(`entry.files.l2.triangles: an l2 exists only above ${MODEL_BUDGETS.l1.maxTriangles} triangles`);
    }
    const least = Math.min(l2.triangles, MODEL_BUDGETS.l1.minTriangles);
    if (l1.triangles < least) errors.push(`entry.files.l1.triangles: must be at least ${least} next to its l2`);
    if (l1.triangles > l2.triangles) errors.push('entry.files.l1.triangles: must not be more than its l2\'s');
  }
}

function validateSources(sources, licence, errors) {
  if (!Array.isArray(sources) || sources.length === 0) {
    errors.push('entry.sources: must list at least one source');
    return;
  }
  sources.forEach((source, i) => {
    const path = `entry.sources[${i}]`;
    if (!checkKeys(errors, path, source, SOURCE_KEYS)) return;
    if (typeof source.role !== 'string' || !ROLE.test(source.role)) {
      errors.push(`${path}.role: must be a lowercase slug`);
    }
    if (!isText(source.repository)) errors.push(`${path}.repository: must be non-empty text`);
    if (typeof source.commit !== 'string' || !COMMIT.test(source.commit)) {
      errors.push(`${path}.commit: must be a full commit (40 lowercase hex digits)`);
    }
    if (!isTextList(source.files)) errors.push(`${path}.files: must list at least one file`);
    if (!MODEL_LICENCES.includes(source.licence)) {
      errors.push(`${path}.licence: must be one of ${MODEL_LICENCES.join(', ')}`);
    } else if (MODEL_LICENCES.includes(licence) && !LICENCE_GRANTS[source.licence].includes(licence)) {
      errors.push(`${path}.licence: ${source.licence} does not allow the model to be ${licence}`);
    }
    if (!isTextList(source.authors)) errors.push(`${path}.authors: must list at least one author`);
    if (!(source.upstream === null || isText(source.upstream))) errors.push(`${path}.upstream: must be text or null`);
  });
}

/**
 * The errors of a type's entry.json (the manifest's aircraft[icao]), none: []. Each error's path starts at `entry`.
 * `{ name, proxy (true: another type's model, adapted), licence, changeDate (YYYY-MM-DD), dims: { lengthM, spanM,
 * heightM }, gear: "model"|"app", parts, spinParts, lights, files: { l1, l2? }, sources: [{ role, repository, commit,
 * files, licence, authors, upstream }] }`, within MODEL_BUDGETS and with each file named by its SHA-256.
 */
export function validateEntry(entry, icao) {
  const errors = [];
  if (!MODEL_TYPE_ORDER.includes(icao)) errors.push(`entry: ${String(icao)} is not a model type`);
  if (!checkKeys(errors, 'entry', entry, ENTRY_KEYS)) return errors;
  const { maxParts, maxSpinParts, maxLights } = MODEL_BUDGETS;
  if (!isText(entry.name)) errors.push('entry.name: must be non-empty text');
  if (typeof entry.proxy !== 'boolean') errors.push('entry.proxy: must be true or false');
  if (!MODEL_LICENCES.includes(entry.licence)) {
    errors.push(`entry.licence: must be one of ${MODEL_LICENCES.join(', ')}`);
  }
  if (!isIsoDate(entry.changeDate)) errors.push('entry.changeDate: must be a date YYYY-MM-DD');
  if (finiteNumbers(errors, 'entry.dims', entry.dims, ['lengthM', 'spanM', 'heightM'])) {
    for (const [key, value] of Object.entries(entry.dims)) {
      if (!(value > 0)) errors.push(`entry.dims.${key}: must be positive`);
    }
  }
  if (!GEAR_SOURCES.includes(entry.gear)) errors.push(`entry.gear: must be one of ${GEAR_SOURCES.join(', ')}`);
  if (!isInteger(entry.parts, 0, maxParts)) errors.push(`entry.parts: must be an integer from 0 to ${maxParts}`);
  const spinMax = Math.min(maxSpinParts, isInteger(entry.parts, 0, maxParts) ? entry.parts : maxParts);
  if (!isInteger(entry.spinParts, 0, spinMax)) errors.push(`entry.spinParts: must be an integer from 0 to ${spinMax}`);
  if (!isInteger(entry.lights, 0, maxLights)) errors.push(`entry.lights: must be an integer from 0 to ${maxLights}`);
  validateFiles(entry.files, errors);
  validateSources(entry.sources, entry.licence, errors);
  return errors;
}

const sortKeys = value => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortKeys(value[key])]));
};
const sameJson = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
const entryBytes = entry => MODEL_LEVELS.reduce((bytes, level) => bytes + (entry?.files?.[level]?.bytes ?? 0), 0);
const totalBytesOf = aircraft => Object.values(aircraft).reduce((sum, entry) => sum + entryBytes(entry), 0);

/**
 * The manifest v2 from every type's entry.json (an object or a Map by ICAO type), its keys sorted at every level:
 * `{ schema: 2, description, generator, frame, format, levels, totalBytes (the bytes of every GLB), aircraft }`. Pure;
 * throws an Error listing every broken rule when an entry breaks the contract or the GLB files weigh over the budget.
 */
export function assembleManifest(entries, { generator = MANIFEST_GENERATOR } = {}) {
  let list = null;
  if (entries instanceof Map) list = [...entries.entries()];
  else if (isObject(entries)) list = Object.entries(entries);
  if (list === null) throw new TypeError('assembleManifest takes the entries by ICAO type: an object or a Map.');
  const errors = [];
  for (const [icao, entry] of list) {
    errors.push(...validateEntry(entry, icao).map(error => error.replace(/^entry/, `aircraft.${icao}`)));
  }
  if (!isText(generator)) errors.push('generator: must be non-empty text');
  const aircraft = Object.fromEntries(list);
  const totalBytes = totalBytesOf(aircraft);
  if (totalBytes > MODEL_BUDGETS.totalBytes) {
    errors.push(`totalBytes: ${totalBytes}, more than ${MODEL_BUDGETS.totalBytes}`);
  }
  if (errors.length > 0) throw new Error(`The model entries break the contract:\n${errors.join('\n')}`);
  return sortKeys({
    schema: MANIFEST_SCHEMA,
    description: MANIFEST_TEXT.description,
    generator,
    frame: MANIFEST_TEXT.frame,
    format: MANIFEST_TEXT.format,
    levels: MANIFEST_LEVELS,
    totalBytes,
    aircraft,
  });
}

/**
 * A manifest read from public/models/aircraft/manifest.json: `{ ok: true, manifest }` (a frozen copy) when it is a
 * sound v2, else `{ ok: false, status, errors }`: `incompatible` for another schema (the v1 manifest, with its `types`,
 * reads so: the loader keeps the procedural models), `invalid` for a v2 that breaks the contract.
 */
export function validateManifest(json) {
  if (!isObject(json)) return { ok: false, status: 'invalid', errors: ['manifest: must be a JSON object'] };
  if (Object.hasOwn(json, 'types') || json.schema !== MANIFEST_SCHEMA) {
    const schema = Object.hasOwn(json, 'types') ? 'v1 (types)' : `schema ${String(json.schema)}`;
    return { ok: false, status: 'incompatible', errors: [`manifest: ${schema} is not schema ${MANIFEST_SCHEMA}`] };
  }
  const errors = [];
  checkKeys(errors, 'manifest', json, MANIFEST_KEYS);
  for (const key of ['description', 'generator', 'frame', 'format']) {
    if (!isText(json[key])) errors.push(`manifest.${key}: must be non-empty text`);
  }
  if (!sameJson(json.levels, MANIFEST_LEVELS)) {
    errors.push(`manifest.levels: must be ${JSON.stringify(MANIFEST_LEVELS)}`);
  }
  if (!isObject(json.aircraft)) {
    errors.push('manifest.aircraft: must be an object');
  } else {
    for (const [icao, entry] of Object.entries(json.aircraft)) {
      errors.push(...validateEntry(entry, icao).map(error => error.replace(/^entry/, `manifest.aircraft.${icao}`)));
    }
    const totalBytes = totalBytesOf(json.aircraft);
    if (json.totalBytes !== totalBytes) {
      errors.push(`manifest.totalBytes: must be ${totalBytes}, the bytes of every GLB`);
    }
    if (totalBytes > MODEL_BUDGETS.totalBytes) {
      errors.push(`manifest.totalBytes: ${totalBytes}, more than ${MODEL_BUDGETS.totalBytes}`);
    }
  }
  if (errors.length > 0) return { ok: false, status: 'invalid', errors };
  return { ok: true, manifest: deepFreeze(JSON.parse(JSON.stringify(json))) };
}
