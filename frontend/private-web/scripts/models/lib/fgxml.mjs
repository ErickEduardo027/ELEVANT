// FlightGear model XML of the pipeline v2 (plan «Modelos 3D v2»): walks a model as SimGear's sgLoad3DModel_internal
// (simgear/scene/model/SGReaderWriterXML.cxx) does and hands its .ac files, placed in the app's frame, and its
// animations in the common format (lib/model.mjs). Everything is read as data through a resolver of the pinned
// repository (lib/propertylist.mjs reads the XML); nothing is executed: <nasal> is text, <effect> is skipped.
//
// SimGear's rules this file follows:
//   - placement: a <model> element's <offsets> wrap the loaded XML, whose own root <offsets> wrap its .ac, its
//     sub-models and its animations: root = parent · E · O, each T(x, y, z) · Rz(heading) · Rx(roll) · Ry(pitch)
//     (osg makeRotate(pitch, Y, roll, X, heading, Z), then translate), in the FlightGear frame (x aft, y right, z up);
//     an .ac is turned into that frame ((x, −z, y), ACProcessPolicy) and flattened;
//   - paths: relative to the XML first, then "Aircraft/<this aircraft>/…" and the aircraft's folder; anything else
//     (FGDATA: Aircraft/Generic, Effects, Models/Airport…) is external;
//   - a sub-model's animations are installed when it loads, before its parent's, so `animations` lists them that
//     way; an animation finds its <object-name>s anywhere under its XML (its .ac, its sub-models by <name>, groups
//     named by earlier animations, <light>s) and wraps each in a new group right above it, so the animation declared
//     first on an object is the OUTERMOST: animationStacks gives every object its stack innermost first, as the
//     contract's chains want it, with the frame each step's centre and axis are read in (the place it was inserted);
//   - rotate, spin and translate read centre and axis (x/y/z or two points x1-m…z2-m, whose midpoint is the default
//     centre) unless an AC3D line names them (<axis><object-name>, or «<first object>-axis» without <axis>):
//     resolveAxisObjects reads those lines;
//   - value = property · factor + offset, clipped to min/max; with an <interpolation> table only the table applies;
//   - select without a condition deletes its objects; range picks levels of detail by distance.

import fs from 'node:fs';
import nodePath from 'node:path';
import { FRAMES, createAnimation } from './model.mjs';
import {
  copyProperties, evaluateCondition, readCondition, readExpression, readPropertyList,
} from './propertylist.mjs';

export {
  PropNode, XmlError, atof, atoi, compareValues, conditionProperties, copyProperties, decodeEntities, decodeXml,
  evaluateCondition, parsePropertyList, readCondition, readExpression, readPropertyList, readXml, toBool,
} from './propertylist.mjs';

// ── Matrices: row-major 4 × 4, column vectors (p' = M · p) ────────────────────────────────────────────────────────

export const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

const fromRows = rows => Object.freeze([...rows[0], 0, ...rows[1], 0, ...rows[2], 0, 0, 0, 0, 1]);
/** AC3D → FlightGear, FlightGear → app (lib/model.mjs FRAMES). */
export const AC_TO_FG = fromRows(FRAMES.acToFg);
export const FG_TO_APP = fromRows(FRAMES.fgToApp);

export function multiply(a, b) {
  const out = new Array(16).fill(0);
  for (let r = 0; r < 4; r += 1) {
    for (let c = 0; c < 4; c += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += a[r * 4 + k] * b[k * 4 + c];
      out[r * 4 + c] = sum;
    }
  }
  return out;
}

export const transformPoint = (m, [x, y, z]) => [
  m[0] * x + m[1] * y + m[2] * z + m[3] + 0,
  m[4] * x + m[5] * y + m[6] * z + m[7] + 0,
  m[8] * x + m[9] * y + m[10] * z + m[11] + 0,
];

export const transformDirection = (m, [x, y, z]) => [
  m[0] * x + m[1] * y + m[2] * z + 0,
  m[4] * x + m[5] * y + m[6] * z + 0,
  m[8] * x + m[9] * y + m[10] * z + 0,
];

/** The unit vector, or null for a vector too short to have a direction. */
export function unitVector(v) {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length > 1e-12 ? [v[0] / length + 0, v[1] / length + 0, v[2] / length + 0] : null;
}

const rotationX = a => [1, 0, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, 0, Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1];
const rotationY = a => [Math.cos(a), 0, Math.sin(a), 0, 0, 1, 0, 0, -Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1];
const rotationZ = a => [Math.cos(a), -Math.sin(a), 0, 0, Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const DEG = Math.PI / 180;

/** SimGear's rotation of heading, pitch and roll in degrees: Rz(heading) · Rx(roll) · Ry(pitch). */
export function headingPitchRoll(headingDeg = 0, pitchDeg = 0, rollDeg = 0) {
  return multiply(rotationZ(headingDeg * DEG), multiply(rotationX(rollDeg * DEG), rotationY(pitchDeg * DEG)));
}

/** The matrix of an <offsets> node (FlightGear frame): T(x-m, y-m, z-m) · Rz(heading) · Rx(roll) · Ry(pitch). */
export function offsetsMatrix(node) {
  if (!node) return IDENTITY;
  const matrix = headingPitchRoll(node.number('heading-deg', 0), node.number('pitch-deg', 0), node.number('roll-deg', 0));
  matrix[3] = node.number('x-m', 0);
  matrix[7] = node.number('y-m', 0);
  matrix[11] = node.number('z-m', 0);
  return matrix;
}

// ── Files of the pinned repository ────────────────────────────────────────────────────────────────────────────────

/** A repository path without "." and "..", with forward slashes; null when it climbs out of the repository. */
export function normalizeRepoPath(path) {
  const out = [];
  for (const part of String(path).replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out.join('/');
}

export const dirOf = path => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const baseOf = path => String(path ?? '').replace(/\\/g, '/').split('/').pop() ?? '';
const joinRepo = (dir, ref) => normalizeRepoPath(dir ? `${dir}/${ref}` : ref);

// FGDATA's own folders under Aircraft/: never the aircraft being read.
const FGDATA_AIRCRAFT = new Set(['Generic', 'Instruments', 'Instruments-3d']);
// Paths of FGDATA (FG_ROOT): a relative path the aircraft does not have that starts so is external, not missing.
const FGDATA_ROOT = new RegExp('^(?:Effects|Textures|Shaders|Materials|Sounds|Nasal|Huds?|Fonts|Scenery|Environment|gui'
  + '|Input|Navaids|Timezone|Translations|Compositor|Aircraft|Models/(?:Airport|Effects|Geometry|Industrial|Misc|Power'
  + '|Residential|Transport|Communications|Commercial|Fauna|Lighthouses|Maritime|Military|Sport|Structures|Trees|Urban'
  + '|Weather|Bridges|Buildings|Agriculture|Aircraft|Boundaries|Volcanoes|Castles|Religion))/');

/**
 * @typedef {object} Resolver
 * Reads the files of one pinned repository (scripts/models/fetch-aircraft-sources.mjs puts them on disk).
 * @property {(path: string) => (string | Uint8Array | null)} read A file by its path from the repository's root
 *   ("Models/A320.xml"); null when the repository (or its pinned copy) has no such file.
 * @property {(path: string) => boolean} [exists] Whether it has the file, without reading it.
 */

/**
 * The files of a model: reads through the resolver (once per file), resolves FlightGear paths to repository paths and
 * records what it could not find. `aircraftDir` is the aircraft's folder as FlightGear paths name it
 * ("Aircraft/<aircraftDir>/…"; learnt from the first such path that exists when not given) and `aircraftRoot` the
 * folder of the repository that holds it ('' for the root).
 * @param {Resolver | ((path: string) => (string | Uint8Array | null))} resolver
 */
export function openFiles(resolver, { aircraftDir = null, aircraftRoot = '' } = {}) {
  const read = typeof resolver === 'function' ? resolver : resolver.read.bind(resolver);
  const existsFn = typeof resolver === 'object' && typeof resolver.exists === 'function'
    ? resolver.exists.bind(resolver) : null;
  const texts = new Map();
  const present = new Map();
  const fetchData = path => {
    if (!texts.has(path)) {
      const data = read(path);
      texts.set(path, data ?? null);
      present.set(path, data !== null && data !== undefined);
      if (data !== null && data !== undefined) files.read.push(path);
    }
    return texts.get(path);
  };
  const files = {
    aircraftDir,
    aircraftRoot: normalizeRepoPath(aircraftRoot) ?? '',
    /** Repository paths read, in order. */
    read: [],
    /** { path, from, as } of files the repository (or its pinned copy) lacks. */
    missing: [],
    /** { path, from, as } of files outside the repository (FGDATA). */
    external: [],
    load(path) {
      const data = fetchData(path);
      if (data === null) throw new Error(`${path} is not in the repository`);
      return data;
    },
    exists(path) {
      if (path === null || path === '') return false;
      if (!present.has(path)) {
        if (existsFn) present.set(path, Boolean(existsFn(path)));
        else fetchData(path);
      }
      return present.get(path);
    },
    /**
     * A FlightGear path written in `from` → { path } in the repository, { missing } (the aircraft's, but not
     * here), { external } (FGDATA or another aircraft), or null for an empty path.
     */
    resolve(ref, from) {
      const text = String(ref ?? '').trim().replace(/\\/g, '/');
      if (text === '') return null;
      const local = joinRepo(dirOf(from ?? ''), text);
      if (local !== null && files.exists(local)) return { path: local };
      const aircraft = /^\/?Aircraft\/([^/]+)\/(.+)$/.exec(text);
      if (aircraft) {
        const [, dir, rest] = aircraft;
        const candidate = joinRepo(files.aircraftRoot, rest);
        const ours = files.aircraftDir === null
          ? !FGDATA_AIRCRAFT.has(dir) && candidate !== null && files.exists(candidate)
          : dir === files.aircraftDir;
        if (!ours) return { external: text };
        if (files.aircraftDir === null) files.aircraftDir = dir;
        return candidate !== null && files.exists(candidate) ? { path: candidate } : { missing: candidate ?? text };
      }
      const inAircraft = joinRepo(files.aircraftRoot, text);
      if (inAircraft !== null && files.exists(inAircraft)) return { path: inAircraft };
      return FGDATA_ROOT.test(text) ? { external: text } : { missing: local ?? text };
    },
    note(result, from, as) {
      if (!result) return;
      const list = result.external !== undefined ? files.external : files.missing;
      const path = result.external ?? result.missing;
      if (!list.some(item => item.path === path && item.from === from)) list.push({ path, from, as });
    },
  };
  files.io = {
    load: path => files.load(path),
    include(ref, from) {
      const result = files.resolve(ref, from);
      if (result?.path) return result.path;
      files.note(result, from, 'include');
      return null;
    },
  };
  return files;
}

/** A resolver of a repository copied to a folder (paths outside it are refused). */
export function fsResolver(rootDir) {
  const root = nodePath.resolve(rootDir);
  const full = path => {
    const file = nodePath.resolve(root, String(path));
    return file === root || file.startsWith(root + nodePath.sep) ? file : null;
  };
  const isFile = file => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  };
  return {
    read(path) {
      const file = full(path);
      return file && isFile(file) ? fs.readFileSync(file) : null;
    },
    exists(path) {
      const file = full(path);
      return Boolean(file) && isFile(file);
    },
  };
}

// ── Animations ────────────────────────────────────────────────────────────────────────────────────────────────────

/** The animation types SimGear knows (SGAnimation::animate); any other is skipped by it, and recorded here. */
export const ANIMATION_TYPES = Object.freeze(['alpha-test', 'billboard', 'blend', 'dist-scale', 'flash', 'interaction',
  'material', 'noshadow', 'pick', 'knob', 'slider', 'touch', 'range', 'rotate', 'spin', 'scale', 'select', 'shader',
  'textranslate', 'texrotate', 'textrapezoid', 'texmultiple', 'timed', 'locked-track', 'translate', 'light', 'null',
  'none']);
/** The types that move what they wrap. */
export const TRANSFORM_TYPES = Object.freeze(['rotate', 'spin', 'translate', 'knob', 'slider', 'scale',
  'locked-track', 'billboard', 'dist-scale']);
const CORE_TYPES = new Set(['rotate', 'spin', 'translate', 'select', 'range']);
const UNITS = Object.freeze({ rotate: '-deg', spin: '-deg', knob: '-deg', translate: '-m', slider: '-m', range: '-m' });
const MOVING = new Set(['rotate', 'spin', 'translate', 'knob', 'slider']);
const SLIDING = new Set(['translate', 'slider']);

const vec = (node, base, keys, fallback) => keys.map((key, i) => node.number(`${base}/${key}`, fallback[i]));

/** An <interpolation> as SGInterpTable keeps it: by input, the last of equal inputs winning. */
function readTable(node) {
  if (!node) return null;
  const byInput = new Map();
  for (const entry of node.getChildren('entry')) byInput.set(entry.number('ind', 0), entry.number('dep', 0));
  return [...byInput.entries()].sort((a, b) => a[0] - b[0]);
}

// SimGear's readRotationCenterAndAxis / readTranslateAxis, before the axis lines (resolveAxisObjects).
function readCenterAndAxis(node, objects, sliding) {
  const axisNode = node.getChild('axis');
  let axisObject = null;
  if (axisNode?.getChild('object-name')) axisObject = { name: axisNode.string('object-name'), implicit: false };
  else if (!axisNode && objects.length > 0 && objects[0] !== '') {
    axisObject = { name: `${objects[0]}-axis`, implicit: true };
  }
  let center = [0, 0, 0];
  let axis;
  if (node.hasValue('axis/x1-m')) {
    const a = vec(node, 'axis', ['x1-m', 'y1-m', 'z1-m'], [0, 0, 0]);
    const b = vec(node, 'axis', ['x2-m', 'y2-m', 'z2-m'], [0, 0, 0]);
    center = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    axis = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  } else axis = vec(node, 'axis', ['x', 'y', 'z'], [0, 0, 0]);
  if (!sliding) center = vec(node, 'center', ['x-m', 'y-m', 'z-m'], center);
  return { center: sliding ? null : center, axis, axisObject };
}

function placeWritten(written, matrix) {
  return {
    center: written.center ? transformPoint(matrix, written.center) : null,
    axis: written.axis ? unitVector(transformDirection(matrix, written.axis)) : null,
  };
}

/**
 * One <animation> in the common format (lib/model.mjs FgAnimation), centre and axis in the app's frame for the
 * declaring XML, plus: `id` (its position in `animations`), `instance`, `name` (the group it names, or null),
 * `where` ("file:line"), `written` ({ center, axis } as written: the FlightGear frame of the XML, see
 * placeAnimation), `start` (its value without a property: starting-position), `expression` (an <expression>; then
 * `property` is null), `axisObject` ({ name, implicit } when an AC3D line may define centre and axis), `ignored`
 * (factor, offset, min and max that a table overrides), `personality`, `minProperty`/`maxProperty` (range) and `raw`
 * (the whole element, for the types other than rotate, spin, translate, select and range).
 */
function readAnimation(node, instance, order, file, id) {
  const type = node.getChild('type') ? node.string('type').trim() || 'none' : 'none';
  const objects = node.getChildren('object-name').map(child => child.getString());
  const unit = UNITS[type] ?? '';
  const has = path => node.getNode(path) !== null;
  const expressionNode = node.getChild('expression');
  const expression = expressionNode ? readExpression(expressionNode.children[0] ?? null) : null;
  const property = !expression && has('property') ? node.string('property').trim() || null : null;
  const table = readTable(node.getChild('interpolation'));
  let factor = has('factor') ? node.number('factor') : 1;
  let offset = has(`offset${unit}`) ? node.number(`offset${unit}`) : 0;
  let min = has(`min${unit}`) ? node.number(`min${unit}`) : null;
  let max = has(`max${unit}`) ? node.number(`max${unit}`) : null;
  const extras = {};
  if (type === 'range') {
    min = (min ?? 0) * node.number('min-factor', 1);
    max = max === null ? null : max * node.number('max-factor', 1);
    if (has('min-property')) extras.minProperty = node.string('min-property').trim();
    if (has('max-property')) extras.maxProperty = node.string('max-property').trim();
  }
  if (table && (factor !== 1 || offset !== 0 || min !== null || max !== null)) {
    extras.ignored = { factor, offset, min, max };
    factor = 1;
    offset = 0;
    min = null;
    max = null;
  }
  let written = null;
  if (MOVING.has(type)) {
    const read = readCenterAndAxis(node, objects, SLIDING.has(type));
    written = { center: read.center, axis: read.axis };
    if (read.axisObject) extras.axisObject = read.axisObject;
  } else if (has('center') || has('axis/x') || has('axis/y') || has('axis/z')) {
    written = {
      center: has('center') ? vec(node, 'center', ['x-m', 'y-m', 'z-m'], [0, 0, 0]) : null,
      axis: has('axis/x') || has('axis/y') || has('axis/z') ? vec(node, 'axis', ['x', 'y', 'z'], [0, 0, 0]) : null,
    };
  }
  const placed = written ? placeWritten(written, instance.matrix) : { center: null, axis: null };
  const startKey = `starting-position${unit}`;
  if (has(startKey)) extras.start = node.number(startKey);
  if (expression) extras.expression = expression;
  if (node.bool('use-personality', false)) extras.personality = true;
  if (!CORE_TYPES.has(type)) extras.raw = node.toJSON();
  const condition = readCondition(node.getChild('condition'));
  const animation = createAnimation({
    type, objects, property, factor, offset, min, max, table, center: placed.center, axis: placed.axis,
    ...(condition ? { condition } : {}), xml: file, order,
  });
  return Object.assign(animation, {
    id, instance: instance.id, name: node.getChild('name') ? node.string('name') : null, where: node.where,
    written, ...extras,
  });
}

/**
 * An animation's centre and axis in the app's frame when its group sits in the frame of `frame` (an instance id;
 * animationStacks says which): SimGear reads them in the frame of the node it wraps, which is its own XML's unless
 * the object it wraps lies inside a sub-model (then that sub-model's, with its offsets).
 */
export function placeAnimation(model, animation, frame) {
  const item = typeof animation === 'number' ? model.animations[animation] : animation;
  if (!item.written) return { center: item.center, axis: item.axis };
  return placeWritten(item.written, model.instances[frame ?? item.instance].matrix);
}

// ── The model ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * @typedef {object} FgInstance One model XML the walk loaded (or tried to): the root, a <model>, or the XML a <path>
 *   names.
 * @property {number} id
 * @property {number | null} parent
 * @property {number[]} children
 * @property {string} name The <model><name> ('' for the root and for <path>).
 * @property {string} ref The path as written.
 * @property {string | null} file Its repository path (null when it is not in the repository).
 * @property {'xml' | 'ac' | 'discarded' | 'missing' | 'external' | 'error' | 'unsupported'} kind
 * @property {'root' | 'model' | 'path'} via
 * @property {string} label Names from the root: "A320/FuselageContainer".
 * @property {object | null} condition Its <model><condition> (lib/propertylist.mjs readCondition).
 * @property {string | null} usage
 * @property {object | null} overlay Its <model><overlay>, as plain data.
 * @property {object | null} offsets Its <model><offsets>, as plain data.
 * @property {object | null} rootOffsets The <offsets> of its own XML.
 * @property {number[]} matrixFg Row-major 4 × 4: its frame (FlightGear axes) → the root's FlightGear frame.
 * @property {number[]} matrix Its frame (FlightGear axes) → the app's frame.
 * @property {number | null} ac The id of its .ac in `acs`.
 * @property {string | null} discarded Why it is not loaded (assembleExterior).
 */

/**
 * @typedef {object} FgAcFile An .ac file of the model, placed.
 * @property {number} id
 * @property {number} instance
 * @property {string} source Its repository path.
 * @property {string} ref
 * @property {number[]} matrixFg AC3D frame of the file → the root's FlightGear frame.
 * @property {number[]} matrix AC3D frame of the file → the app's frame (positions of lib/model.mjs pieces).
 */

/**
 * Walk a model XML: its .ac, its <model>s (recursively), its <light>s and its <animation>s.
 * @param {string} xmlPath The model XML's repository path.
 * @param {Resolver | ((path: string) => (string | Uint8Array | null)) | ReturnType<typeof openFiles>} resolver
 * @param {{ aircraftDir?: string, aircraftRoot?: string,
 *   skip?: (sub: { ref: string, path: string | null, name: string, usage: string | null, from: string }) => (string | null) }} [options]
 *   `skip` returns why a <model> is not loaded (it is then recorded as kind "discarded"), or null.
 * @returns {{ xml: string, aircraftDir: string | null, instances: FgInstance[], acs: FgAcFile[],
 *   animations: object[], lights: object[], missing: object[], external: object[], errors: object[],
 *   warnings: string[], files: string[] }}
 *   `lights` are the compositor <light> elements: { id, instance, name, config (plain data), where }.
 */
export function loadModel(xmlPath, resolver, options = {}) {
  const files = resolver && typeof resolver.resolve === 'function' && resolver.io ? resolver : openFiles(resolver, options);
  const skip = options.skip ?? (() => null);
  const xml = normalizeRepoPath(xmlPath);
  if (!xml) throw new Error(`bad model path ${xmlPath}`);
  const model = {
    xml, aircraftDir: files.aircraftDir, instances: [], acs: [], animations: [], lights: [],
    missing: files.missing, external: files.external, errors: [], warnings: [], files: files.read,
  };

  const addAc = (instance, source, ref) => {
    const matrixFg = multiply(instance.matrixFg, AC_TO_FG);
    const ac = { id: model.acs.length, instance: instance.id, source, ref, matrixFg, matrix: multiply(FG_TO_APP, matrixFg) };
    model.acs.push(ac);
    instance.ac = ac.id;
  };

  function place(spec, depth) {
    const parent = spec.parent === null ? null : model.instances[spec.parent];
    const outer = parent ? multiply(parent.matrixFg, spec.element) : spec.element;
    const instance = {
      id: model.instances.length, parent: spec.parent, children: [], name: spec.name, ref: spec.ref,
      file: spec.file ?? null, kind: spec.kind ?? 'xml', via: spec.via,
      label: [parent?.label, spec.name || baseOf(spec.ref)].filter(Boolean).join('/'),
      condition: spec.condition ?? null, usage: spec.usage ?? null, overlay: spec.overlay?.toJSON() ?? null,
      offsets: spec.offsets ?? null, rootOffsets: null, matrixFg: outer, matrix: multiply(FG_TO_APP, outer), ac: null,
      discarded: spec.discarded ?? null,
    };
    model.instances.push(instance);
    if (parent) parent.children.push(instance.id);
    if (spec.kind) return instance;
    const lower = spec.file.toLowerCase();
    // Modelos 3D v2 (PR 6): a .3ds file is read as an .ac (lib/threeds.mjs turns it into the AC3D frame).
    if (lower.endsWith('.ac') || lower.endsWith('.3ds')) {
      instance.kind = 'ac';
      addAc(instance, spec.file, spec.ref);
      return instance;
    }
    if (!lower.endsWith('.xml')) {
      instance.kind = 'unsupported';
      model.warnings.push(`${spec.from}: ${spec.ref} is neither XML nor AC3D`);
      return instance;
    }
    if (depth > 24) {
      instance.kind = 'error';
      model.errors.push({ file: spec.file, message: 'models nested more than 24 deep' });
      return instance;
    }
    let props;
    try {
      props = readPropertyList(spec.file, files.io);
    } catch (error) {
      instance.kind = 'error';
      model.errors.push({ file: spec.file, message: error.message });
      return instance;
    }
    if (spec.overlay) copyProperties(spec.overlay, props);
    const rootOffsets = props.getChild('offsets');
    if (rootOffsets) {
      instance.rootOffsets = rootOffsets.toJSON();
      instance.matrixFg = multiply(outer, offsetsMatrix(rootOffsets));
      instance.matrix = multiply(FG_TO_APP, instance.matrixFg);
    }

    const acRef = props.getChild('path') ? props.string('path').trim() : '';
    if (acRef !== '') {
      const result = files.resolve(acRef, spec.file);
      if (result?.path?.toLowerCase().endsWith('.xml')) {
        place({ parent: instance.id, ref: acRef, file: result.path, name: '', element: IDENTITY, via: 'path',
          from: spec.file }, depth + 1);
      } else if (result?.path) addAc(instance, result.path, acRef);
      else {
        files.note(result, spec.file, 'model');
        instance.acMissing = result?.missing ?? result?.external ?? acRef;
      }
    }

    for (const sub of props.getChildren('model')) {
      const ref = sub.string('path', '').trim();
      const name = sub.string('name', '');
      const offsets = sub.getChild('offsets');
      const base = {
        parent: instance.id, ref, name, element: offsetsMatrix(offsets), offsets: offsets?.toJSON() ?? null,
        condition: readCondition(sub.getChild('condition')), usage: sub.getChild('usage') ? sub.string('usage').trim() : null,
        overlay: sub.getChild('overlay'), via: 'model', from: spec.file,
      };
      if (ref === '') {
        model.warnings.push(`${spec.file}: <model> «${name}» has no path`);
        continue;
      }
      const result = files.resolve(ref, spec.file);
      const reason = skip({ ref, path: result?.path ?? null, name, usage: base.usage, from: spec.file });
      if (reason) place({ ...base, kind: 'discarded', discarded: reason, file: result?.path ?? null }, depth + 1);
      else if (result?.path) place({ ...base, file: result.path }, depth + 1);
      else {
        files.note(result, spec.file, 'model');
        place({ ...base, kind: result?.external !== undefined ? 'external' : 'missing' }, depth + 1);
      }
    }

    for (const light of props.getChildren('light')) {
      model.lights.push({ id: model.lights.length, instance: instance.id, name: light.string('name', ''),
        config: light.toJSON(), where: light.where });
    }
    // A sub-model's animations were installed when it loaded: before these.
    props.getChildren('animation').forEach((node, order) => {
      model.animations.push(readAnimation(node, instance, order, spec.file, model.animations.length));
    });
    instance.effects = props.getChildren('effect').length;
    instance.nasal = props.getChild('nasal') !== null;
    return instance;
  }

  place({ parent: null, ref: xmlPath, file: xml, name: '', element: IDENTITY, via: 'root', from: null }, 0);
  model.aircraftDir = files.aircraftDir;
  return model;
}

// ── The exterior ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The words that mark a <model> path as no part of the exterior, matched (any case) where a word of the path starts:
 * after a separator, at a capital after a small letter or digit, or at a letter after a digit ("A320-interior.xml",
 * "Models/FlightDeck/…", "a320Cockpit.xml"). The plan's list, with cabin, passenger and crew doors and windows kept,
 * plus particles, vehicles, airport props and condensation; "VC" counts only as a whole word.
 */
export const DISCARD_WORDS = Object.freeze([
  /^interior/, /^cockpit/, /^flight[-_ ]?deck/, /^cabin(?![-_ ]?(?:doors?|windows?))/, /^pax(?![-_ ]?doors?)/,
  /^seats?/, /^pilots?/, /^crew(?![-_ ]?doors?)/, /^humans?/, /^instruments?/, /^panels?/, /^pedestal/, /^overhead/,
  /^effects?/, /^smoke/, /^contrails?/, /^rain/, /^ground/, /^services?/, /^pushback/, /^autopush/, /^stairs?/,
  /^jetways?/, /^follow[-_ ]?me/, /^cones/, /^chocks?/, /^light[-_ ]?(?:cones?|beams?)/, /^shadows?/, /^reflect/,
  /^damage/, /^liver(?:y|ies)/, /^splash/,
  /^particles?/, /^vehicles?/, /^fire[-_ ]?trucks?/, /^airport/, /^condensation/, /^vapou?r/,
]);

const ALNUM = /[A-Za-z0-9]/;
function wordStarts(text) {
  const starts = [];
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (!ALNUM.test(c)) continue;
    const p = text[i - 1] ?? '';
    const n = text[i + 1] ?? '';
    if (i === 0 || !ALNUM.test(p)
      || (/[a-z0-9]/.test(p) && /[A-Z]/.test(c))
      || (/[0-9]/.test(p) && /[A-Za-z]/.test(c))
      || (/[A-Z]/.test(p) && /[A-Z]/.test(c) && /[a-z]/.test(n))) starts.push(i);
  }
  return starts;
}

const matchesRule = (rule, text) => (rule instanceof RegExp ? rule.test(text) : text.includes(String(rule)));

/**
 * Why a <model> path is no part of the exterior ("path:Interior", "drop:<rule>"), or null. `keep` rules (RegExp or
 * text) win over everything; `drop` rules add to DISCARD_WORDS.
 */
export function discardReason(ref, { keep = [], drop = [] } = {}) {
  const text = String(ref ?? '');
  if (keep.some(rule => matchesRule(rule, text))) return null;
  const extra = drop.find(rule => matchesRule(rule, text));
  if (extra !== undefined) return `drop:${extra}`;
  const lower = text.toLowerCase();
  const starts = wordStarts(text);
  for (const start of starts) {
    const rest = lower.slice(start);
    for (const word of DISCARD_WORDS) {
      const match = word.exec(rest);
      if (match) return `path:${text.slice(start, start + match[0].length)}`;
    }
  }
  for (let k = 0; k < starts.length; k += 1) {
    const word = text.slice(starts[k], starts[k + 1] ?? text.length).replace(/[^A-Za-z0-9]+$/, '');
    if (word.toLowerCase() === 'vc') return `path:${word}`;
  }
  return null;
}

/** "/a[0]/b[2]": a property path with every index written, from the root. */
export function canonicalPath(path) {
  const parts = [];
  for (const part of String(path).trim().split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      parts.pop();
      continue;
    }
    const match = /^([^[\]]+)(?:\[(\d+)\])?$/.exec(part.trim());
    parts.push(match ? `${match[1]}[${match[2] ?? 0}]` : part);
  }
  return `/${parts.join('/')}`;
}

const nodePathOf = node => {
  const parts = [];
  for (let n = node; n?.parent; n = n.parent) parts.unshift(`${n.name}[${n.index}]`);
  return `/${parts.join('/')}`;
};

/** Set a property of a tree (through an alias to its target), as the recipes do. */
export function setProperty(root, path, value) {
  const node = root.getNode(path, true);
  if (!node) throw new Error(`bad property path ${path}`);
  const target = node.alias === null ? node : node.target() ?? node.getNode(node.alias, true);
  target.value = typeof value === 'boolean' || typeof value === 'number' ? value : String(value);
  target.type = typeof value === 'boolean' ? 'bool' : typeof value === 'number' ? 'double' : 'string';
  return target;
}

const and3 = (a, b) => (a === false || b === false ? false : a === null || b === null ? null : true);

/** Whether a range animation shows its objects up close, at the finest level of detail. */
function rangeShowsUpClose(animation) {
  if (animation.minProperty) return false;
  return animation.min <= 0 && (animation.maxProperty !== undefined || animation.max === null || animation.max > 0);
}

// A memo of a resolver's reads, so that two walks over the same files read each once.
function memoResolver(resolver) {
  const read = typeof resolver === 'function' ? resolver : resolver.read.bind(resolver);
  const cache = new Map();
  const memo = { read: path => (cache.has(path) ? cache.get(path) : cache.set(path, read(path) ?? null).get(path)) };
  if (typeof resolver === 'object' && typeof resolver.exists === 'function') {
    memo.exists = path => (cache.has(path) ? cache.get(path) !== null : resolver.exists(path));
  }
  return memo;
}

/**
 * The exterior of an aircraft from its -set.xml: the global property tree (the set and its includes, with the
 * recipe's `properties` written over it), the model of /sim/model/path walked without the <model>s DISCARD_WORDS
 * (or `drop`) name or that are <usage>interior</usage>, and every condition evaluated:
 *   - instance.visible: its <model><condition>; instance.shown: with its parents' and discarded ones false;
 *   - select animations: visible (no condition: false, SimGear deletes the objects);
 *   - range animations: visible at the finest level of detail (up close), and their condition;
 *   - other animations: active (their own condition).
 * A property is known when the recipe sets it (or the alias it reads leads to one it sets) or when its value in the
 * tree lives under one of `staticPrefixes` (default /options/: the variant options of the set); every other one
 * (lights, gear, engines: the state of a flight) is unknown and leaves its conditions null, kept for the app.
 * @param {string} setXmlPath
 * @param {Resolver | ((path: string) => (string | Uint8Array | null))} resolver
 * @param {{ properties?: Record<string, string | number | boolean>, staticPrefixes?: string[],
 *   keep?: Array<RegExp | string>, drop?: Array<RegExp | string>, aircraftDir?: string }} [options]
 */
export function assembleExterior(setXmlPath, resolver, options = {}) {
  const { properties = {}, staticPrefixes = ['/options/'], keep = [], drop = [] } = options;
  const set = normalizeRepoPath(setXmlPath);
  if (!set) throw new Error(`bad set path ${setXmlPath}`);
  const source = memoResolver(resolver);
  // The aircraft's folder name comes from /sim/model/path: read the set once to learn it, then again knowing it, so
  // that the set's own includes of "Aircraft/<it>/…" resolve as the aircraft's.
  let aircraftDir = options.aircraftDir ?? null;
  if (aircraftDir === null) {
    const probe = readPropertyList(set, openFiles(source, { aircraftRoot: dirOf(set) }).io);
    aircraftDir = /^\/?Aircraft\/([^/]+)\//.exec(probe.string('sim/model/path', '').trim())?.[1] ?? null;
  }
  const files = openFiles(source, { aircraftDir, aircraftRoot: dirOf(set) });
  const globals = readPropertyList(set, files.io);
  const recipe = new Set();
  for (const [path, value] of Object.entries(properties)) recipe.add(nodePathOf(setProperty(globals, path, value)));
  const modelRef = globals.string('sim/model/path', '').trim();
  if (modelRef === '') throw new Error(`${set}: no /sim/model/path`);
  const resolved = files.resolve(modelRef, set);
  if (!resolved?.path) throw new Error(`${set}: /sim/model/path ${modelRef} is not in the repository`);

  const prefixes = staticPrefixes.map(prefix => canonicalPath(prefix));
  const known = new Map();
  const lookup = path => {
    const node = globals.getNode(path);
    const target = node?.target();
    if (!target || target.value === undefined) return undefined;
    const at = nodePathOf(target);
    const isStatic = recipe.has(at) || prefixes.some(prefix => at === prefix || at.startsWith(`${prefix}/`));
    return isStatic ? target.value : undefined;
  };
  const read = path => {
    const value = lookup(path);
    known.set(canonicalPath(path), value === undefined ? null : value);
    return value;
  };

  const skip = ({ ref, usage }) => (usage === 'interior' ? 'usage:interior' : discardReason(ref, { keep, drop }));
  const model = loadModel(resolved.path, files, { skip });
  for (const instance of model.instances) {
    instance.visible = instance.condition ? evaluateCondition(instance.condition, read) : true;
    const own = instance.discarded ? false : instance.visible;
    const parent = instance.parent === null ? null : model.instances[instance.parent];
    instance.shown = parent ? and3(parent.shown, own) : own;
  }
  for (const animation of model.animations) {
    if (animation.type === 'select') {
      animation.visible = animation.condition ? evaluateCondition(animation.condition, read) : false;
    } else if (animation.type === 'range') {
      animation.visible = and3(rangeShowsUpClose(animation),
        animation.condition ? evaluateCondition(animation.condition, read) : true);
    } else animation.active = animation.condition ? evaluateCondition(animation.condition, read) : true;
  }
  const unknownProperties = [...known.entries()].filter(([, value]) => value === null).map(([path]) => path).sort();
  return Object.assign(model, {
    set, modelRef, globals, lookup,
    properties: Object.fromEntries([...known.entries()].sort(([a], [b]) => (a < b ? -1 : 1))),
    unknownProperties,
    discarded: model.instances.filter(i => i.discarded).map(i => ({ instance: i.id, ref: i.ref, reason: i.discarded })),
  });
}

// ── What moves what: SimGear's scene graph, rebuilt ───────────────────────────────────────────────────────────────

class GraphNode {
  /** `inner`: the instance whose frame the node's children are placed in. */
  constructor(kind, name, ref, inner) {
    this.kind = kind;
    this.name = name;
    this.ref = ref;
    this.inner = inner;
    this.parent = null;
    this.children = [];
  }

  add(child) {
    child.parent = this;
    this.children.push(child);
    return child;
  }
}

// alpha-test changes its objects in place: every other type SimGear knows wraps them in a new group.
const GROUPLESS = new Set(['alpha-test']);

/** A piece-style path (lib/ac3d.mjs readAc3dPieces): names from below the file's world, unnamed objects left out. */
function piecePath(objects, object) {
  const names = [];
  for (let at = object; at; at = at.parent >= 0 ? objects[at.parent] : null) {
    if (!(at.parent < 0 && at.type === 'world')) names.unshift(at.name);
  }
  return names.filter(Boolean).join('/');
}

/**
 * The animations that move each thing of a model, as SimGear nests them: every AC3D object (when `objectsOf` gives
 * the objects of an .ac: lib/ac3d.mjs readAc3dTree objects, or "a/b" paths), every instance (the node its <model>
 * makes), every compositor <light> and every animation's own groups. A stack lists animation ids from the innermost
 * (applied first to the vertices) to the outermost, the order of the contract's chains; `frames[i]` is the instance
 * whose frame the centre and axis of `stack[i]` are read in (placeAnimation); `removedBy` is the select without
 * condition that deleted it. An object is { ac, index (in its .ac's objects, or null), path (as the pieces write it),
 * name, stack, frames, removedBy }.
 * @param {ReturnType<typeof loadModel>} model
 * @param {((source: string, ac: FgAcFile) => Array<string | object>) | null} [objectsOf]
 */
export function animationStacks(model, objectsOf = null) {
  const animationsOf = new Map(model.instances.map(instance => [instance.id, []]));
  for (const animation of model.animations) animationsOf.get(animation.instance).push(animation);
  const lightsOf = new Map(model.instances.map(instance => [instance.id, []]));
  for (const light of model.lights) lightsOf.get(light.instance).push(light);

  const objects = [];
  const tops = new Map();
  const lights = new Map();
  const groups = new Map();

  const acNode = ac => {
    const frame = ac.instance;
    const root = new GraphNode('ac', '', ac.id, frame);
    const list = objectsOf?.(ac.source, ac) ?? [];
    if (list.length > 0 && typeof list[0] === 'object' && typeof list[0].parent === 'number') {
      const nodes = list.map(object => new GraphNode('object', object.name ?? '', ac.id, frame));
      list.forEach((object, i) => {
        (object.parent >= 0 ? nodes[object.parent] : root).add(nodes[i]);
        objects.push({ node: nodes[i], ac: ac.id, index: object.index ?? i, path: piecePath(list, object) });
      });
      return root;
    }
    const byPath = new Map();
    for (const item of list) {
      const path = typeof item === 'string' ? item : item?.path ?? '';
      let parent = root;
      let prefix = '';
      for (const name of path.split('/').filter(Boolean)) {
        prefix = prefix ? `${prefix}/${name}` : name;
        if (!byPath.has(prefix)) {
          const node = parent.add(new GraphNode('object', name, ac.id, frame));
          byPath.set(prefix, node);
          objects.push({ node, ac: ac.id, index: null, path: prefix });
        }
        parent = byPath.get(prefix);
      }
    }
    return root;
  };

  const install = (animation, group) => {
    if (!ANIMATION_TYPES.includes(animation.type) || GROUPLESS.has(animation.type)) return;
    const detach = animation.type === 'select' && !animation.condition;
    const made = [];
    const wrapIn = (parent, matched) => {
      const wrapper = new GraphNode('animation', animation.name ?? '', animation.id, parent.inner);
      if (detach) wrapper.detached = true;
      else parent.add(wrapper);
      for (const child of matched) {
        parent.children.splice(parent.children.indexOf(child), 1);
        wrapper.add(child);
      }
      made.push(wrapper);
    };
    const names = animation.objects;
    if (names.length === 0) {
      if (group.children.length > 0) wrapIn(group, [...group.children]);
    } else {
      const installed = new Set();
      const visit = node => {
        for (const child of [...node.children]) visit(child);
        const matched = [];
        for (const name of names) {
          for (let i = node.children.length - 1; i >= 0; i -= 1) {
            const child = node.children[i];
            if (!installed.has(child) && child.name === name) {
              installed.add(child);
              matched.push(child);
            }
          }
        }
        if (matched.length > 0) wrapIn(node, matched);
      };
      visit(group);
    }
    groups.set(animation.id, made);
  };

  const build = instance => {
    if (instance.kind === 'ac') return acNode(model.acs[instance.ac]);
    const group = new GraphNode('xml', '', instance.id, instance.id);
    if (instance.ac !== null) group.add(acNode(model.acs[instance.ac]));
    for (const id of instance.children) {
      const child = model.instances[id];
      if (child.via === 'path') {
        tops.set(child.id, group.add(build(child)));
        continue;
      }
      const holder = child.condition
        ? group.add(new GraphNode('switch', 'submodel condition switch', child.id, instance.id)) : group;
      const sub = holder.add(new GraphNode('model', child.name, child.id, child.id));
      tops.set(child.id, sub);
      if (child.kind === 'xml' || child.kind === 'ac') sub.add(build(child));
    }
    for (const light of lightsOf.get(instance.id)) {
      lights.set(light.id, group.add(new GraphNode('light', light.name, light.id, instance.id)));
    }
    for (const animation of animationsOf.get(instance.id)) install(animation, group);
    return group;
  };

  if (model.instances.length > 0) tops.set(0, build(model.instances[0]));

  const stackOf = node => {
    const stack = [];
    const frames = [];
    let removedBy = null;
    for (let at = node?.parent ?? null; at; at = at.parent) {
      if (at.kind !== 'animation') continue;
      if (at.detached) removedBy = at.ref;
      else {
        stack.push(at.ref);
        frames.push(at.inner);
      }
    }
    return { stack, frames, removedBy };
  };

  return {
    objects: objects.map(({ node, ac, index, path }) => ({ ac, index, path, name: node.name, ...stackOf(node) })),
    instances: model.instances.map(instance => stackOf(tops.get(instance.id) ?? null)),
    lights: model.lights.map(light => stackOf(lights.get(light.id) ?? null)),
    animations: model.animations.map(animation => {
      const made = groups.get(animation.id) ?? [];
      if (made.length === 0) return null;
      return { ...stackOf(made[0]), groups: made.length, placedIn: made.map(group => group.inner) };
    }),
  };
}

/**
 * Every AC3D object of the exterior with its stack and whether it shows: false when its instance is not shown, a
 * select without condition deleted it, or a select or range of its stack is false; null when one of those is unknown
 * (a state of the flight); true otherwise. `hiddenBy` says why.
 * @param {ReturnType<typeof assembleExterior>} exterior
 * @param {(source: string, ac: FgAcFile) => Array<string | object>} objectsOf
 */
export function objectStates(exterior, objectsOf) {
  const stacks = animationStacks(exterior, objectsOf);
  return stacks.objects.map(object => {
    const instance = exterior.instances[exterior.acs[object.ac].instance];
    const hiddenBy = [];
    let visible = instance.shown ?? true;
    if (visible === false) hiddenBy.push(`instance ${instance.id}`);
    if (object.removedBy !== null) {
      visible = false;
      hiddenBy.push(`animation ${object.removedBy}: select without condition`);
    }
    for (const id of object.stack) {
      const animation = exterior.animations[id];
      if (animation.visible === undefined) continue;
      if (animation.visible === false) hiddenBy.push(`animation ${id}: ${animation.type}`);
      visible = and3(visible, animation.visible);
    }
    return { ...object, visible, hiddenBy };
  });
}

// The last line segment of an AC3D object (osg's LineCollector keeps them all and SimGear uses the last), in the
// file's frame: open lines (SURF type 2) go vertex to vertex, closed ones (type 1) back to the first.
function lastLineSegment(object) {
  const lines = (object.surfaces ?? []).filter(s => [1, 2].includes(s.flags & 0x0f) && s.refs.length >= 2);
  const surface = lines.at(-1);
  if (!surface || !object.vertices || !object.world) return null;
  const { refs } = surface;
  const closed = (surface.flags & 0x0f) === 1 && refs.length > 2;
  const [a, b] = closed ? [refs[refs.length - 1], refs[0]] : [refs[refs.length - 2], refs[refs.length - 1]];
  const at = index => transformPoint(object.world,
    [object.vertices[index * 3], object.vertices[index * 3 + 1], object.vertices[index * 3 + 2]]);
  return [at(a), at(b)];
}

/**
 * Centre and axis from AC3D axis lines, as SimGear's setCenterAndAxisFromObject: for every animation with an
 * `axisObject`, the first object of that name under its XML (its .ac, then its sub-models in order, depth first)
 * with a line gives the axis (the last segment, start to end) and, but for translate, the centre (its midpoint).
 * SimGear reads the line in the FlightGear frame of its own .ac and uses those numbers as written in the
 * animation's XML. The animations found get `axisFrom: "object"`; the others keep the values of their XML.
 * @param {ReturnType<typeof loadModel>} model
 * @param {(source: string, ac: FgAcFile) => Array<{ name: string, surfaces?: object[], vertices?: Float64Array,
 *   world?: number[] }>} objectsOf lib/ac3d.mjs readAc3dTree objects.
 * @returns {number} How many animations took their axis from a line.
 */
export function resolveAxisObjects(model, objectsOf) {
  const cache = new Map();
  const objectsOfAc = ac => {
    if (!cache.has(ac.id)) cache.set(ac.id, objectsOf(ac.source, ac) ?? []);
    return cache.get(ac.id);
  };
  const find = (instance, name) => {
    if (instance.ac !== null) {
      const object = objectsOfAc(model.acs[instance.ac]).find(item => item.name === name && lastLineSegment(item));
      if (object) return object;
    }
    for (const id of instance.children) {
      const child = model.instances[id];
      if (child.kind !== 'xml' && child.kind !== 'ac') continue;
      const found = find(child, name);
      if (found) return found;
    }
    return null;
  };
  let count = 0;
  for (const animation of model.animations) {
    if (!animation.axisObject) continue;
    const instance = model.instances[animation.instance];
    const object = find(instance, animation.axisObject.name);
    if (!object) continue;
    const [a, b] = lastLineSegment(object).map(point => transformPoint(AC_TO_FG, point));
    const axis = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    if (!unitVector(axis)) continue;
    const sliding = SLIDING.has(animation.type);
    animation.written = {
      center: sliding ? null : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
      axis,
    };
    const placed = placeWritten(animation.written, instance.matrix);
    animation.axis = placed.axis;
    if (!sliding) animation.center = placed.center;
    animation.axisFrom = 'object';
    count += 1;
  }
  return count;
}
