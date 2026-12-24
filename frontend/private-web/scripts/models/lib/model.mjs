// The common intermediate format of the aircraft model pipeline v2 (plan «Modelos 3D v2», 16-dic-2026): the shapes
// the modules of scripts/models/lib hand each other between reading a FlightGear model (its AC3D files and its XML)
// and writing the GLB of the contract (src/features/maps/aircraft/modelContract.js). Plain objects and typed arrays,
// no three and no glTF; every function here is pure.
//
// Frames. AC3D is y up; FlightGear's model frame is x aft, y right, z up; the app's is x right, y toward the nose,
// z up, in metres:
//   AC3D → FlightGear   (x_fg, y_fg, z_fg) = (x_ac, −z_ac, y_ac)
//   FlightGear → app    (x, y, z) = (y_fg, −x_fg, z_fg)
//   AC3D → app          (x, y, z) = (−z_ac, −x_ac, y_ac)
// The three are proper rotations (determinant +1), so a triangle keeps its winding, and they turn points and
// directions alike. FlightGear's <offsets> (x-m, y-m, z-m, heading-deg, pitch-deg, roll-deg) and the centres and axes
// of its animations are in the FlightGear frame of the XML that declares them, composed with the offsets of every
// parent include. Positions, centres and axes of this format are in the app's frame unless a function says otherwise.

/** The surface class of a piece, _DETAIL.z of the contract. */
export const SURFACE = Object.freeze({ paint: 0, glass: 1, dark: 2, metal: 3, gear: 4, tyre: 5, lens: 6, fan: 7 });

/** The zone of a piece, _DETAIL.w of the contract; `auto` lets the build decide by position. */
export const ZONE = Object.freeze({
  auto: 0, fuselage: 1, belly: 2, fin: 3, stabiliser: 4, wing: 5, engine: 6, pylon: 7, nose: 8, controlSurface: 9,
  rotor: 10,
});

/** The highest part id (_DETAIL.y); 0 is rigid. */
export const MAX_PART_ID = 63;

/**
 * A piece's material as the source declares it (AC3D MATERIAL). It informs the class and the curation, never the
 * colour: the app paints the livery.
 * @typedef {object} PieceMaterial
 * @property {string} name
 * @property {[number, number, number]} rgb Diffuse colour, each 0–1.
 * @property {number} transparency 0 opaque … 1 invisible (AC3D `trans`).
 */

/**
 * A piece: the triangles of one source object (AC3D OBJECT) with one material. An object whose surfaces use several
 * materials, or mix smooth and flat or one- and two-sided surfaces, gives one piece per combination, all with its name
 * and path.
 * @typedef {object} Piece
 * @property {string} name The object's name in the source (AC3D `name`), what FlightGear animations refer to.
 * @property {string} path Its path in the source's hierarchy, parent first: "parent/child".
 * @property {string} source The file it comes from, relative to its source repository ("Models/737-9.ac").
 * @property {PieceMaterial} material
 * @property {Float32Array} positions x, y, z per vertex: in the app's frame and in metres, unless the function that
 *   hands it says otherwise (lib/ac3d.mjs can hand the AC3D or the FlightGear frame).
 * @property {Uint32Array} indices Three vertex indices per triangle.
 * @property {boolean} hidden The source hides it: AC3D `hidden` on the object or a parent. FlightGear draws it anyway.
 * @property {number} surface Its class, _DETAIL.z (SURFACE).
 * @property {number} zone Its zone, _DETAIL.w (ZONE).
 * @property {number} part The id of the part that moves it (1–MAX_PART_ID), 0 when rigid.
 * @property {boolean} keep Whether the model keeps it; the curation (lib/curate.mjs) decides.
 * @property {string} [reason] Why it was dropped: the code of the curation rule (lib/curate.mjs, REASONS).
 * @property {number} [crease] AC3D crease angle in degrees, for the normals.
 * @property {boolean} [smooth] Smooth-shaded surfaces (AC3D SURF flag 0x10); flat when false.
 * @property {boolean} [twoSided] Two-sided surfaces (AC3D SURF flag 0x20).
 */

/**
 * A FlightGear animation (an <animation> of a model XML), as lib/fg-xml reads it. Numbers the XML leaves out are
 * FlightGear's defaults (factor 1, offset 0) or null.
 * @typedef {object} FgAnimation
 * @property {string} type "rotate" | "translate" | "spin" | "select" | "range" | any other FlightGear type.
 * @property {string[]} objects The AC3D object names it moves (<object-name>); a group moves all its children.
 * @property {string | null} property The property that drives it.
 * @property {number} factor
 * @property {number} offset
 * @property {number | null} min
 * @property {number | null} max
 * @property {Array<[number, number]> | null} table <interpolation> rows: [input, output].
 * @property {[number, number, number] | null} center In the app's frame, metres.
 * @property {[number, number, number] | null} axis Unit vector in the app's frame.
 * @property {object} [condition] The <condition>, as parsed.
 * @property {string} xml The XML it comes from, relative to its source repository.
 * @property {number} order Its position in that XML.
 */

/** Rows of the rotations between the frames (see the head of this file). */
export const FRAMES = Object.freeze({
  acToFg: Object.freeze([[1, 0, 0], [0, 0, -1], [0, 1, 0]]),
  fgToApp: Object.freeze([[0, 1, 0], [-1, 0, 0], [0, 0, 1]]),
  acToApp: Object.freeze([[0, 0, -1], [-1, 0, 0], [0, 1, 0]]),
});

// `+ 0` keeps a negated zero out of the results.
/** A point or direction from the AC3D frame to FlightGear's. */
export const acToFg = ([x, y, z]) => [x + 0, -z + 0, y + 0];
/** A point or direction from FlightGear's frame to the app's. */
export const fgToApp = ([x, y, z]) => [y + 0, -x + 0, z + 0];
/** A point or direction from the AC3D frame to the app's. */
export const acToApp = ([x, y, z]) => [-z + 0, -x + 0, y + 0];

/** New positions: `rows` (3 × 3, as FRAMES) times every x, y, z of `positions`. */
export function transformPositions(positions, rows) {
  const out = new Float32Array(positions.length);
  const [[a, b, c], [d, e, f], [g, h, k]] = rows;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]; const y = positions[i + 1]; const z = positions[i + 2];
    out[i] = a * x + b * y + c * z;
    out[i + 1] = d * x + e * y + f * z;
    out[i + 2] = g * x + h * y + k * z;
  }
  return out;
}

const asFloat32 = values => (values instanceof Float32Array ? values : Float32Array.from(values ?? []));
const asUint32 = values => (values instanceof Uint32Array ? values : Uint32Array.from(values ?? []));

/** A material with the defaults of AC3D (white, opaque). */
export function createMaterial({ name = '', rgb = [1, 1, 1], transparency = 0 } = {}) {
  return { name, rgb: [rgb[0], rgb[1], rgb[2]], transparency };
}

/**
 * A piece from its fields: `name`, `positions` and `indices` are required; the rest take their defaults (path = name,
 * rigid, class paint, zone auto, kept). Typed arrays are converted when given as plain arrays. Throws when the piece
 * is not valid (pieceErrors).
 * @returns {Piece}
 */
export function createPiece({ name, path = name, source = '', material, positions, indices, hidden = false,
  surface = SURFACE.paint, zone = ZONE.auto, part = 0, keep = true, reason, ...optional }) {
  const piece = {
    name, path, source, material: createMaterial(material), positions: asFloat32(positions), indices: asUint32(indices),
    hidden, surface, zone, part, keep, ...(reason === undefined ? {} : { reason }), ...optional,
  };
  assertPiece(piece);
  return piece;
}

const isUnit = value => typeof value === 'number' && value >= 0 && value <= 1;
const isCode = (value, codes) => Number.isInteger(value) && Object.values(codes).includes(value);

/** What is wrong with a piece, one sentence per fault; empty when it is valid. */
export function pieceErrors(piece) {
  const errors = [];
  if (!piece || typeof piece !== 'object') return ['not an object'];
  for (const key of ['name', 'path', 'source']) if (typeof piece[key] !== 'string') errors.push(`${key} is not a string`);
  const m = piece.material;
  if (!m || typeof m.name !== 'string') errors.push('material.name is not a string');
  else {
    if (!Array.isArray(m.rgb) || m.rgb.length !== 3 || !m.rgb.every(isUnit)) errors.push('material.rgb is not 3 × 0–1');
    if (!isUnit(m.transparency)) errors.push('material.transparency is not 0–1');
  }
  const { positions, indices } = piece;
  if (!(positions instanceof Float32Array) || positions.length % 3 !== 0) {
    errors.push('positions is not a Float32Array of x, y, z');
  } else if (!positions.every(Number.isFinite)) errors.push('positions has a value that is not finite');
  if (!(indices instanceof Uint32Array) || indices.length % 3 !== 0) {
    errors.push('indices is not a Uint32Array of triangles');
  } else if (positions instanceof Float32Array) {
    const count = positions.length / 3;
    if (indices.some(i => i >= count)) errors.push(`indices points past the ${count} vertices`);
  }
  if (typeof piece.hidden !== 'boolean') errors.push('hidden is not a boolean');
  if (!isCode(piece.surface, SURFACE)) errors.push(`surface ${piece.surface} is not a SURFACE code`);
  if (!isCode(piece.zone, ZONE)) errors.push(`zone ${piece.zone} is not a ZONE code`);
  if (!Number.isInteger(piece.part) || piece.part < 0 || piece.part > MAX_PART_ID) {
    errors.push(`part ${piece.part} is not 0–${MAX_PART_ID}`);
  }
  if (typeof piece.keep !== 'boolean') errors.push('keep is not a boolean');
  if (piece.keep === false && (typeof piece.reason !== 'string' || piece.reason === '')) {
    errors.push('a dropped piece has no reason');
  }
  if (piece.reason !== undefined && typeof piece.reason !== 'string') errors.push('reason is not a string');
  return errors;
}

/** Throw when the piece is not valid, naming it and every fault. */
export function assertPiece(piece) {
  const errors = pieceErrors(piece);
  if (errors.length > 0) throw new Error(`piece ${piece?.path ?? piece?.name ?? '?'}: ${errors.join('; ')}`);
  return piece;
}

/** The piece, dropped for `reason` (a copy). */
export const dropPiece = (piece, reason) => ({ ...piece, keep: false, reason });

/** The piece, kept (a copy without a reason). */
export function keepPiece(piece) {
  const kept = { ...piece, keep: true };
  delete kept.reason;
  return kept;
}

/** The triangles of a piece. */
export const pieceTriangles = piece => piece.indices.length / 3;

/** The triangles of the pieces. */
export const triangleCount = pieces => pieces.reduce((sum, piece) => sum + pieceTriangles(piece), 0);

/** The box of the vertices the triangles of the pieces use: `{ min: [x, y, z], max: [x, y, z] }`. */
export function piecesBounds(pieces) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const { positions, indices } of pieces) {
    for (const v of indices) {
      for (let k = 0; k < 3; k += 1) {
        const value = positions[v * 3 + k];
        if (value < min[k]) min[k] = value;
        if (value > max[k]) max[k] = value;
      }
    }
  }
  return { min, max };
}

/** The names of a path, parent first. */
export const pathSegments = path => path.split('/').filter(Boolean);

/** Whether a piece is the object `name` or lies under it: what an animation of that object moves. */
export const isUnder = (piece, name) => piece.name === name || pathSegments(piece.path).includes(name);

/**
 * An animation from its fields: `type`, `objects` and `xml` are required; the rest take FlightGear's defaults (factor
 * 1, offset 0) or null. Throws when it is not valid (animationErrors).
 * @returns {FgAnimation}
 */
export function createAnimation({ type, objects = [], property = null, factor = 1, offset = 0, min = null,
  max = null, table = null, center = null, axis = null, condition, xml, order = 0 }) {
  const animation = {
    type, objects: [...objects], property, factor, offset, min, max, table: table && table.map(([a, b]) => [a, b]),
    center: center && [center[0], center[1], center[2]], axis: axis && [axis[0], axis[1], axis[2]],
    ...(condition === undefined ? {} : { condition }), xml, order,
  };
  const errors = animationErrors(animation);
  if (errors.length > 0) throw new Error(`animation ${xml}#${order}: ${errors.join('; ')}`);
  return animation;
}

const isVector = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

/** What is wrong with an animation, one sentence per fault; empty when it is valid. */
export function animationErrors(animation) {
  const errors = [];
  if (typeof animation.type !== 'string' || animation.type === '') errors.push('type is not a string');
  if (!Array.isArray(animation.objects) || !animation.objects.every(name => typeof name === 'string')) {
    errors.push('objects is not a list of names');
  }
  if (animation.property !== null && typeof animation.property !== 'string') errors.push('property is not a string');
  for (const key of ['factor', 'offset']) if (!Number.isFinite(animation[key])) errors.push(`${key} is not a number`);
  for (const key of ['min', 'max']) {
    if (animation[key] !== null && !Number.isFinite(animation[key])) errors.push(`${key} is not a number`);
  }
  if (animation.table !== null && !(Array.isArray(animation.table)
    && animation.table.every(row => Array.isArray(row) && row.length === 2 && row.every(Number.isFinite)))) {
    errors.push('table is not a list of [input, output]');
  }
  if (animation.center !== null && !isVector(animation.center)) errors.push('center is not x, y, z');
  if (animation.axis !== null) {
    if (!isVector(animation.axis)) errors.push('axis is not x, y, z');
    else if (Math.abs(Math.hypot(...animation.axis) - 1) > 1e-6) errors.push('axis is not a unit vector');
  }
  if (typeof animation.xml !== 'string' || animation.xml === '') errors.push('xml is not a string');
  if (!Number.isInteger(animation.order) || animation.order < 0) errors.push('order is not a position');
  return errors;
}

/**
 * Modelos 3D v2 (PR 6): the bounds of the pieces with the disc each main rotor sweeps (a spin part of kind `rotor`:
 * the farthest corner of its pieces from its axis, about its pivot), as types.js measures a helicopter: its span is
 * the rotor's diameter, its length from the forward blade tip to the tail. A three-bladed rotor at rest reaches
 * neither. Without a rotor, piecesBounds.
 */
export function sweptBounds(pieces, parts) {
  const box = piecesBounds(pieces);
  for (const part of parts) {
    if (part.driver !== 'spin' || part.kind !== 'rotor') continue;
    const [px, py, pz] = part.pivot;
    const [ax, ay, az] = part.axis;
    let radius = 0;
    for (const { positions, indices, part: id } of pieces) {
      if (id !== part.id) continue;
      for (const v of indices) {
        const dx = positions[v * 3] - px;
        const dy = positions[v * 3 + 1] - py;
        const dz = positions[v * 3 + 2] - pz;
        const along = dx * ax + dy * ay + dz * az;
        radius = Math.max(radius, Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - along * along)));
      }
    }
    // The disc's half extent along x and y: the radius times the share of the disc's plane along that direction.
    const reach = [Math.sqrt(Math.max(0, 1 - ax * ax)), Math.sqrt(Math.max(0, 1 - ay * ay))].map(share => radius * share);
    for (let k = 0; k < 2; k += 1) {
      box.min[k] = Math.min(box.min[k], part.pivot[k] - reach[k]);
      box.max[k] = Math.max(box.max[k], part.pivot[k] + reach[k]);
    }
  }
  return box;
}
