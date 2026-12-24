// A reader for AC3D (.ac), the text format of FlightGear models (scripts/models/build-aircraft-models.mjs and the v2
// pipeline). It reads the text as data and executes nothing: MATERIAL lines, then OBJECT blocks with `name`, `data`,
// `texture`, `texrep`, `texoff`, `url`, `crease`, `subdiv`, `loc`, `rot`, `hidden`, `locked`, `folded`, `numvert`,
// `numsurf` (SURF, `mat`, `refs`) and `kids`. Textures are ignored. Polygons are fan-triangulated (the concave ones by
// their ears when readAc3dPieces is asked to, lib/polygon.mjs); closed and open
// lines (SURF types 1 and 2) are skipped. Each object's vertices go to the file's frame with its parents' `loc` and
// `rot`: world = parent · T(loc) · R(rot), R row-major as written (what OpenSceneGraph's AC3D loader does). Pure.
//
// readAc3dTree gives the objects as they are; readAc3dPieces gives the pieces of the common format (lib/model.mjs), in
// the AC3D frame or, on request, in FlightGear's or the app's; parseAc3d is the reader of the v1 build.

import { acToApp, acToFg, createMaterial, createPiece } from './model.mjs';
import { isThreeDs, readThreeDsTree } from './threeds.mjs';
import { concaveTriangles } from './polygon.mjs';

const unquote = value => {
  const match = /^"(.*)"$/.exec(value.trim());
  return match ? match[1] : value.trim();
};

function parseMaterial(line) {
  const name = /"([^"]*)"/.exec(line)?.[1] ?? '';
  const rgb = /\brgb\s+([-\d.e+]+)\s+([-\d.e+]+)\s+([-\d.e+]+)/i.exec(line);
  const trans = /\btrans\s+([-\d.e+]+)/i.exec(line);
  return {
    name, rgb: rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : [1, 1, 1], trans: trans ? Number(trans[1]) : 0,
  };
}

const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

// Row-major 4 × 4 products.
function multiply(a, b) {
  const out = new Array(16).fill(0);
  for (let r = 0; r < 4; r += 1) {
    for (let c = 0; c < 4; c += 1) {
      for (let k = 0; k < 4; k += 1) out[r * 4 + c] += a[r * 4 + k] * b[k * 4 + c];
    }
  }
  return out;
}

/** The SURF type of a surface's flags: 0 polygon, 1 closed line, 2 open line. */
export const surfaceType = flags => flags & 0x0f;
const SMOOTH = 0x10;
const TWO_SIDED = 0x20;

const decode = input => (typeof input === 'string' ? input
  : Buffer.from(input.buffer, input.byteOffset, input.byteLength).toString('latin1'));

// The text, line by line, with the offset of each line kept so a `data` block (a byte count) can be skipped exactly.
function cursor(text) {
  let at = 0;
  return {
    get done() { return at >= text.length; },
    line() {
      let end = text.indexOf('\n', at);
      if (end < 0) end = text.length;
      const line = text.slice(at, end);
      at = end + 1;
      return line.endsWith('\r') ? line.slice(0, -1) : line;
    },
    peek() {
      let end = text.indexOf('\n', at);
      if (end < 0) end = text.length;
      return text.slice(at, end);
    },
    skip(count) { at = Math.min(text.length, at + count); },
  };
}

/**
 * @typedef {object} AcObject
 * @property {number} index Its position in `objects` (depth first, parents before kids).
 * @property {string} type "world", "poly", "group", "light"…
 * @property {string} name
 * @property {string} path The names from the top object down to it: "parent/child".
 * @property {number} depth
 * @property {number} parent The index of its parent, −1 for a top object.
 * @property {number[]} kids The indices of its kids.
 * @property {number[]} loc
 * @property {number[]} rot Row-major 3 × 3.
 * @property {number[]} world Row-major 4 × 4 from its vertices to the file's frame (parents' loc and rot included).
 * @property {boolean} hidden Its own `hidden` flag.
 * @property {boolean} hiddenInTree Its own or a parent's.
 * @property {boolean} locked
 * @property {boolean} folded
 * @property {number | null} crease
 * @property {string | null} texture The first `texture`; ignored by the pipeline.
 * @property {Float64Array} vertices x, y, z per vertex, in the object's own frame.
 * @property {Array<{ flags: number, mat: number | null, refs: Uint32Array }>} surfaces
 */

/**
 * Parse an AC3D text (or its bytes, read as Latin-1, so a `data` count of bytes stays a count of characters). Returns
 * `{ materials: [{ name, rgb, trans }], objects: AcObject[] }`. Modelos 3D v2 (PR 6): the bytes of a 3D Studio file
 * (.3ds) are read by lib/threeds.mjs into the same shape, so a model's .3ds pieces walk as its .ac ones.
 */
export function readAc3dTree(input) {
  if (isThreeDs(input)) return readThreeDsTree(input);
  const text = decode(input);
  const lines = cursor(text);
  if (!/^AC3D/.test(lines.line())) throw new Error('ac3d: the file does not start with AC3D');
  const materials = [];
  const objects = [];

  function readObject(header, parent) {
    const parentNode = parent >= 0 ? objects[parent] : null;
    const node = {
      index: objects.length, type: header.trim().split(/\s+/)[1] ?? '', name: '', path: '',
      depth: parentNode ? parentNode.depth + 1 : 0, parent, kids: [], loc: [0, 0, 0], rot: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      world: null, hidden: false, hiddenInTree: false, locked: false, folded: false, crease: null, texture: null,
      vertices: new Float64Array(0), surfaces: [],
    };
    objects.push(node);
    let kids = 0;
    while (!lines.done) {
      const line = lines.line();
      const tok = line.trim().split(/\s+/);
      const key = tok[0];
      if (key === '') continue;
      if (key === 'name') node.name = unquote(line.trim().slice(4));
      else if (key === 'data') {
        lines.skip(Number(tok[1]) || 0);
        lines.line(); // the end of the data block's line
      }
      else if (key === 'texture') node.texture ??= unquote(line.trim().slice(7));
      else if (key === 'crease') node.crease = Number(tok[1]);
      else if (key === 'loc') node.loc = tok.slice(1, 4).map(Number);
      else if (key === 'rot') node.rot = tok.slice(1, 10).map(Number);
      else if (key === 'hidden') node.hidden = true;
      else if (key === 'locked') node.locked = true;
      else if (key === 'folded') node.folded = true;
      else if (key === 'numvert') {
        const n = Number(tok[1]);
        const vertices = new Float64Array(n * 3);
        for (let k = 0; k < n; k += 1) {
          const v = lines.line().trim().split(/\s+/);
          vertices[k * 3] = Number(v[0]);
          vertices[k * 3 + 1] = Number(v[1]);
          vertices[k * 3 + 2] = Number(v[2]);
        }
        node.vertices = vertices;
      }
      else if (key === 'numsurf') {
        const n = Number(tok[1]);
        for (let s = 0; s < n && !lines.done; s += 1) {
          const flags = Number.parseInt(lines.line().trim().split(/\s+/)[1], 16) || 0;
          let mat = null;
          if (lines.peek().trim().startsWith('mat')) mat = Number(lines.line().trim().split(/\s+/)[1]);
          const k = Number(lines.line().trim().split(/\s+/)[1]) || 0;
          const refs = new Uint32Array(k);
          for (let r = 0; r < k; r += 1) refs[r] = Number(lines.line().trim().split(/\s+/)[0]);
          node.surfaces.push({ flags, mat, refs });
        }
      }
      else if (key === 'kids') {
        kids = Number(tok[1]) || 0;
        break;
      }
      // texrep, texoff, url, subdiv and anything unknown: one line, ignored.
    }
    node.path = parentNode && parentNode.path ? `${parentNode.path}/${node.name}` : node.name;
    node.hiddenInTree = node.hidden || Boolean(parentNode?.hiddenInTree);
    const { rot, loc } = node;
    const local = [rot[0], rot[1], rot[2], loc[0], rot[3], rot[4], rot[5], loc[1], rot[6], rot[7], rot[8], loc[2],
      0, 0, 0, 1];
    node.world = multiply(parentNode ? parentNode.world : IDENTITY, local);
    for (let k = 0; k < kids; k += 1) {
      let next = null;
      while (!lines.done) {
        const line = lines.line();
        if (line.startsWith('OBJECT')) {
          next = line;
          break;
        }
      }
      if (next === null) break;
      node.kids.push(objects.length);
      readObject(next, node.index);
    }
  }

  while (!lines.done) {
    const line = lines.line();
    if (line.startsWith('MATERIAL')) materials.push(parseMaterial(line));
    else if (line.startsWith('OBJECT')) readObject(line, -1);
  }
  return { materials, objects };
}

// The fan triangles of an object's polygons, with what was skipped.
function fanTriangles(node, keep = () => true) {
  const count = node.vertices.length / 3;
  const tri = [];
  let skipped = 0;
  for (const surface of node.surfaces) {
    if (surfaceType(surface.flags) !== 0 || !keep(surface)) continue;
    const { refs } = surface;
    for (let t = 1; t < refs.length - 1; t += 1) {
      if (refs[0] < count && refs[t] < count && refs[t + 1] < count) tri.push(refs[0], refs[t], refs[t + 1]);
      else skipped += 1;
    }
  }
  return { tri, skipped };
}

const toWorld = (world, x, y, z) => [
  world[0] * x + world[1] * y + world[2] * z + world[3],
  world[4] * x + world[5] * y + world[6] * z + world[7],
  world[8] * x + world[9] * y + world[10] * z + world[11],
];

/**
 * Parse an AC3D text: the reader of the v1 build. Returns `{ materials: [{ name, rgb, trans }], parts: [{ name, path,
 * material, crease, hidden, texture, pos: Float64Array, tri: Uint32Array }] }`, one part per object with triangles, in
 * the world frame of the file. A part takes the material of its first polygon.
 */
export function parseAc3d(text) {
  const { materials, objects } = readAc3dTree(text);
  const parts = [];
  for (const node of objects) {
    const { tri } = fanTriangles(node);
    if (node.vertices.length === 0 || tri.length === 0) continue;
    const first = node.surfaces.find(s => surfaceType(s.flags) === 0 && s.refs.length >= 3 && s.mat !== null);
    const pos = new Float64Array(node.vertices.length);
    for (let k = 0; k < pos.length; k += 3) {
      pos.set(toWorld(node.world, node.vertices[k], node.vertices[k + 1], node.vertices[k + 2]), k);
    }
    parts.push({ name: node.name, path: node.path, material: first ? materials[first.mat]?.name ?? null : null,
      crease: node.crease ?? 30, hidden: node.hidden, texture: node.texture, pos, tri: Uint32Array.from(tri) });
  }
  return { materials, parts };
}

/** The frames readAc3dPieces hands: the file's, FlightGear's and the app's (lib/model.mjs). */
const FRAME_TURNS = Object.freeze({ ac: v => v, fg: acToFg, app: acToApp });

const clampUnit = value => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

/**
 * Parse an AC3D text into pieces of the common format (lib/model.mjs): one per object and combination of material,
 * smooth shading and two-sidedness, with only the vertices its triangles use. `source` is the file's path in its
 * repository; `frame` is "ac" (the file's, by default), "fg" (FlightGear's: x aft, y right, z up) or "app" (x right,
 * y toward the nose, z up). A piece's path runs from the top object under the file's world (named after its exporter)
 * down to its own; unnamed objects leave no name in it. Every piece is kept, rigid, class paint and zone auto: curation
 * and classes come later.
 * `tessellate` cuts the concave polygons as OpenSceneGraph does (lib/polygon.mjs) instead of fanning them; the recipe
 * asks for it, so the types built before it keep their bytes; `stats.concave` counts them.
 * Returns `{ materials, objects, pieces, stats }`; `stats` counts objects, polygons, triangles, the line surfaces and
 * the other non-polygon surfaces skipped, polygons of fewer than three vertices, triangles with a vertex out of range
 * or not finite, and the pieces whose material the file does not declare (they take AC3D's white).
 */
export function readAc3dPieces(input, { source = '', frame = 'ac', tessellate = false } = {}) {
  const turn = FRAME_TURNS[frame];
  if (!turn) throw new Error(`ac3d: unknown frame ${frame}`);
  const { materials, objects } = readAc3dTree(input);
  const stats = { objects: objects.length, polygons: 0, triangles: 0, lines: 0, otherSurfaces: 0, shortPolygons: 0,
    badTriangles: 0, missingMaterials: 0,
    ...(tessellate ? { concave: 0 } : {}) };
  // A piece's path starts below the file's world, whose name is the exporter's («Blender_exporter_v3.3__737-9.ac»).
  const pathOf = node => {
    const names = [];
    for (let at = node; at; at = at.parent >= 0 ? objects[at.parent] : null) {
      if (!(at.parent < 0 && at.type === 'world')) names.unshift(at.name);
    }
    return names.filter(Boolean).join('/');
  };
  const pieces = [];
  for (const node of objects) {
    const count = node.vertices.length / 3;
    // Each vertex in the chosen frame, computed once; null when a coordinate is not a finite number.
    const placed = new Array(count);
    const place = v => {
      if (placed[v] === undefined) {
        const world = toWorld(node.world, node.vertices[v * 3], node.vertices[v * 3 + 1], node.vertices[v * 3 + 2]);
        placed[v] = world.every(Number.isFinite) ? turn(world) : null;
      }
      return placed[v];
    };
    const usable = v => v < count && place(v) !== null;
    const groups = new Map();
    for (const surface of node.surfaces) {
      const type = surfaceType(surface.flags);
      if (type === 1 || type === 2) { stats.lines += 1; continue; }
      if (type !== 0) { stats.otherSurfaces += 1; continue; }
      const { refs } = surface;
      if (refs.length < 3) { stats.shortPolygons += 1; continue; }
      stats.polygons += 1;
      const key = `${surface.mat ?? -1}|${surface.flags & SMOOTH ? 1 : 0}|${surface.flags & TWO_SIDED ? 1 : 0}`;
      if (!groups.has(key)) {
        groups.set(key, { mat: surface.mat, smooth: Boolean(surface.flags & SMOOTH),
          twoSided: Boolean(surface.flags & TWO_SIDED), tri: [] });
      }
      const { tri } = groups.get(key);
      const cut = tessellate && refs.length > 3 && refs.every(usable) ? concaveTriangles(Array.from(refs, place)) : null;
      if (cut) {
        stats.concave += 1;
        for (const k of cut) tri.push(refs[k]);
        continue;
      }
      for (let t = 1; t < refs.length - 1; t += 1) {
        if (usable(refs[0]) && usable(refs[t]) && usable(refs[t + 1])) tri.push(refs[0], refs[t], refs[t + 1]);
        else stats.badTriangles += 1;
      }
    }
    for (const group of groups.values()) {
      if (group.tri.length === 0) continue;
      const remap = new Int32Array(count).fill(-1);
      const positions = [];
      const indices = new Uint32Array(group.tri.length);
      group.tri.forEach((v, i) => {
        if (remap[v] < 0) {
          remap[v] = positions.length / 3;
          positions.push(...placed[v]);
        }
        indices[i] = remap[v];
      });
      const declared = group.mat === null ? undefined : materials[group.mat];
      if (!declared) stats.missingMaterials += 1;
      stats.triangles += indices.length / 3;
      pieces.push(createPiece({
        name: node.name, path: pathOf(node), source,
        material: createMaterial(declared
          ? { name: declared.name, rgb: declared.rgb.map(clampUnit), transparency: clampUnit(declared.trans) } : {}),
        positions, indices, hidden: node.hiddenInTree, smooth: group.smooth, twoSided: group.twoSided,
        ...(node.crease === null ? {} : { crease: node.crease }),
      }));
    }
  }
  return { materials, objects, pieces, stats };
}
