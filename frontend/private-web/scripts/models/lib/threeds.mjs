// A reader of Autodesk 3D Studio (.3ds) meshes for the FlightGear walk (Modelos 3D v2, PR 6): FGMEMBERS/A380 keeps its
// horizontal tail, its pylons, its belly fairing and its engines in .3ds files next to its .ac ones. Only the editor
// chunks are read (objects, triangle meshes, face materials, smoothing groups and materials' names, diffuse colours,
// transparency and two-sidedness); the keyframer, cameras, lights and textures are skipped. The file is data: every
// chunk and count is checked against the bytes, and nothing in it is executed. Pure.
//
// The result has the shape of lib/ac3d.mjs readAc3dTree (`{ materials, objects }`), so the walk and the pieces read
// a .3ds as an .ac: OpenSceneGraph's 3DS loader keeps the file's coordinates as the model's (FlightGear's frame: x aft,
// y right, z up) with the vertices as written (the world frame of 3D Studio), so each vertex is turned into the AC3D
// frame here (x, z, −y), which the walk turns back (ACProcessPolicy's (x, −z, y)).

const MAIN = 0x4d4d;
const EDITOR = 0x3d3d;
const OBJECT = 0x4000;
const TRIMESH = 0x4100;
const VERTICES = 0x4110;
const FACES = 0x4120;
const FACE_MATERIAL = 0x4130;
const SMOOTHING = 0x4150;
const MATERIAL = 0xafff;
const MATERIAL_NAME = 0xa000;
const DIFFUSE = 0xa020;
const TRANSPARENCY = 0xa050;
const TWO_SIDED = 0xa081;
const COLOR_FLOAT = 0x0010;
const COLOR_24 = 0x0011;
const LIN_COLOR_24 = 0x0012;
const LIN_COLOR_FLOAT = 0x0013;
const PERCENT_INT = 0x0030;
const PERCENT_FLOAT = 0x0031;

// lib/ac3d.mjs surface flags: a polygon (type 0), smooth shaded, two-sided.
const SMOOTH_FLAG = 0x10;
const TWO_SIDED_FLAG = 0x20;

const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** True when the bytes start as a 3D Studio file (its main chunk). */
export function isThreeDs(input) {
  return input instanceof Uint8Array && input.length >= 6 && input[0] === 0x4d && input[1] === 0x4d;
}

// The chunks inside [start, end): { id, start (of its data), end }.
function chunks(view, start, end) {
  const out = [];
  let at = start;
  while (at + 6 <= end) {
    const id = view.getUint16(at, true);
    const length = view.getUint32(at + 2, true);
    if (length < 6 || at + length > end) throw new Error(`3ds: chunk 0x${id.toString(16)} at ${at} runs past its parent`);
    out.push({ id, start: at + 6, end: at + length });
    at += length;
  }
  return out;
}

// A zero-terminated name at `at` (Latin-1), and where its data ends.
function cString(bytes, at, end) {
  let stop = at;
  while (stop < end && bytes[stop] !== 0) stop += 1;
  if (stop >= end) throw new Error(`3ds: a name at ${at} has no end`);
  return { text: String.fromCharCode(...bytes.subarray(at, stop)), next: stop + 1 };
}

function colourOf(view, chunk) {
  for (const sub of chunks(view, chunk.start, chunk.end)) {
    if ((sub.id === COLOR_24 || sub.id === LIN_COLOR_24) && sub.end - sub.start >= 3) {
      return [0, 1, 2].map(k => view.getUint8(sub.start + k) / 255);
    }
    if ((sub.id === COLOR_FLOAT || sub.id === LIN_COLOR_FLOAT) && sub.end - sub.start >= 12) {
      return [0, 1, 2].map(k => view.getFloat32(sub.start + 4 * k, true));
    }
  }
  return [1, 1, 1];
}

function percentOf(view, chunk) {
  for (const sub of chunks(view, chunk.start, chunk.end)) {
    if (sub.id === PERCENT_INT && sub.end - sub.start >= 2) return view.getInt16(sub.start, true) / 100;
    if (sub.id === PERCENT_FLOAT && sub.end - sub.start >= 4) return view.getFloat32(sub.start, true) / 100;
  }
  return 0;
}

function readMaterial(view, bytes, chunk) {
  const material = { name: '', rgb: [1, 1, 1], trans: 0, twoSided: false };
  for (const sub of chunks(view, chunk.start, chunk.end)) {
    if (sub.id === MATERIAL_NAME) material.name = cString(bytes, sub.start, sub.end).text;
    else if (sub.id === DIFFUSE) material.rgb = colourOf(view, sub);
    else if (sub.id === TRANSPARENCY) material.trans = percentOf(view, sub);
    else if (sub.id === TWO_SIDED) material.twoSided = true;
  }
  return material;
}

// A triangle mesh: its vertices (in the AC3D frame) and its faces as surfaces of lib/ac3d.mjs.
function readMesh(view, bytes, chunk, materialIndex, twoSided) {
  let vertices = new Float64Array(0);
  const surfaces = [];
  for (const sub of chunks(view, chunk.start, chunk.end)) {
    if (sub.id === VERTICES) {
      const count = view.getUint16(sub.start, true);
      if (sub.start + 2 + count * 12 > sub.end) throw new Error('3ds: a vertex list runs past its chunk');
      vertices = new Float64Array(count * 3);
      for (let v = 0; v < count; v += 1) {
        const [x, y, z] = [0, 1, 2].map(k => view.getFloat32(sub.start + 2 + v * 12 + k * 4, true));
        // FlightGear's frame to AC3D's: (x, y, z) → (x, z, −y).
        vertices.set([x, z, -y + 0], v * 3);
      }
    } else if (sub.id === FACES) {
      const count = view.getUint16(sub.start, true);
      const facesEnd = sub.start + 2 + count * 8;
      if (facesEnd > sub.end) throw new Error('3ds: a face list runs past its chunk');
      const mats = new Array(count).fill(null);
      const smooth = new Uint32Array(count);
      for (const part of chunks(view, facesEnd, sub.end)) {
        if (part.id === FACE_MATERIAL) {
          const { text, next } = cString(bytes, part.start, part.end);
          const n = view.getUint16(next, true);
          if (next + 2 + n * 2 > part.end) throw new Error('3ds: a face material list runs past its chunk');
          const mat = materialIndex.get(text) ?? null;
          for (let i = 0; i < n; i += 1) {
            const face = view.getUint16(next + 2 + i * 2, true);
            if (face < count) mats[face] = mat;
          }
        } else if (part.id === SMOOTHING) {
          if (part.start + count * 4 > part.end) throw new Error('3ds: a smoothing list runs past its chunk');
          for (let i = 0; i < count; i += 1) smooth[i] = view.getUint32(part.start + i * 4, true);
        }
      }
      for (let i = 0; i < count; i += 1) {
        const at = sub.start + 2 + i * 8;
        const refs = Uint32Array.of(view.getUint16(at, true), view.getUint16(at + 2, true), view.getUint16(at + 4, true));
        const flags = (smooth[i] !== 0 ? SMOOTH_FLAG : 0) | (mats[i] !== null && twoSided[mats[i]] ? TWO_SIDED_FLAG : 0);
        surfaces.push({ flags, mat: mats[i], refs });
      }
    }
  }
  return { vertices, surfaces };
}

/**
 * Parse a 3D Studio file's bytes. Returns `{ materials: [{ name, rgb, trans }], objects }` as lib/ac3d.mjs
 * readAc3dTree does: one top-level object per named triangle mesh, in the file's order, its vertices in the AC3D frame
 * and its faces as triangles (smooth when the face has a smoothing group). Throws for bytes that are not a 3DS file.
 */
export function readThreeDsTree(input) {
  if (!isThreeDs(input)) throw new Error('3ds: the file does not start with a 3DS main chunk');
  const bytes = input;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [main] = chunks(view, 0, Math.min(bytes.length, 6 + view.getUint32(2, true)));
  if (main?.id !== MAIN) throw new Error('3ds: no main chunk');
  const editor = chunks(view, main.start, main.end).find(chunk => chunk.id === EDITOR);
  if (!editor) return { materials: [], objects: [] };
  const inside = chunks(view, editor.start, editor.end);
  const found = inside.filter(chunk => chunk.id === MATERIAL).map(chunk => readMaterial(view, bytes, chunk));
  const materials = found.map(({ name, rgb, trans }) => ({ name, rgb, trans }));
  const materialIndex = new Map(found.map((material, i) => [material.name, i]));
  const twoSided = found.map(material => material.twoSided);
  const objects = [];
  for (const chunk of inside.filter(item => item.id === OBJECT)) {
    const { text: name, next } = cString(bytes, chunk.start, chunk.end);
    for (const sub of chunks(view, next, chunk.end)) {
      if (sub.id !== TRIMESH) continue;
      const { vertices, surfaces } = readMesh(view, bytes, sub, materialIndex, twoSided);
      objects.push({
        index: objects.length, type: 'poly', name, path: name, depth: 0, parent: -1, kids: [], loc: [0, 0, 0],
        rot: [1, 0, 0, 0, 1, 0, 0, 0, 1], world: [...IDENTITY], hidden: false, hiddenInTree: false, locked: false,
        folded: false, crease: null, texture: null, vertices, surfaces,
      });
    }
  }
  return { materials, objects };
}
