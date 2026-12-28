// The two levels of detail of an aircraft model v2 (plan «Modelos 3D v2»), from the curated pieces (lib/model.mjs, in
// the app's frame and in metres, in the pose the model is modelled in: gear down, flaps 0):
//
//   - l2, the hero (only the aircraft the map follows): the curated mesh when it fits the contract (≤ 150 000
//     triangles and the GLB's bytes); if not, simplified with meshoptimizer part by part (each moving part, each rigid
//     engine, the rest of the rigid airframe), each with a budget in proportion to its triangles (at least 64), each
//     engine with its fans at most ~25 000, the border between parts locked so they still meet, and an error of at most
//     0.002 × the length. Split into primitives of at most 65 535 vertices.
//   - l1, traffic (instanced): from the hero, part by part, at most 20 000 triangles and at least min(l2, 8 000): it
//     drops the pieces smaller than 0.3 % of the length (not the main piece of a moving part), welds at 0.1 mm and
//     leaves ONE primitive with uint16 indices (it fails past 65 535 vertices).
//
// Normals: each piece's own, with its crease (lib/normals.mjs; flat for flat-shaded pieces), computed on its full
// detail, as FlightGear shades its objects. A simplified level keeps them: meshoptimizer simplifies positions only
// (welded, so a crease does not lock its vertices), and each corner of a simplified triangle takes, among the normals
// the full mesh had at that vertex, the one nearest its face; a flat piece takes its faces' normals. A simplified mesh
// so keeps the smooth shading of the source and splits its vertices only where the source has a crease.
//
// Every vertex keeps its _DETAIL (lib/glb.mjs): x the occlusion baked on the hero (lib/ao.mjs; L1 takes the hero's
// nearest vertex of the same part), y the part, z the surface class, w the zone. Deterministic: same pieces, same
// bytes.

import { MeshoptSimplifier } from 'meshoptimizer';
import { AO_OPEN, MODEL_BUDGETS } from '../../../src/features/maps/aircraft/modelContract.js';
import { aoRayLength, bakeAo, transferAo } from './ao.mjs';
import { ZONE } from './model.mjs';
import { smoothNormals } from './normals.mjs';
import { classesNear, surfaceNear, valuesNear } from './surface-near.mjs';

/** The budgets of the contract (src/features/maps/aircraft/modelContract.js MODEL_BUDGETS) the levels must meet. */
export const LEVEL_LIMITS = Object.freeze({
  l2: Object.freeze({ triangles: MODEL_BUDGETS.l2.maxTriangles, bytes: MODEL_BUDGETS.l2.maxBytes }),
  l1: Object.freeze({
    triangles: MODEL_BUDGETS.l1.maxTriangles, bytes: MODEL_BUDGETS.l1.maxBytes, minTriangles: MODEL_BUDGETS.l1.minTriangles,
  }),
  primitiveVertices: MODEL_BUDGETS.maxVerticesPerPrimitive,
});

/** How the levels are made. */
export const LEVEL_SETTINGS = Object.freeze({
  /** The fewest triangles a part keeps when its level is simplified (all of them when it has fewer). */
  floorTriangles: 64,
  /** The most a simplified hero strays from the curated mesh, × the length (meshoptimizer's absolute error). */
  heroErrors: Object.freeze([0.002]),
  /** The most triangles one engine (its rigid pieces and the moving parts inside it) keeps in a simplified hero. */
  engineTriangles: 25000,
  /** L1 drops the pieces smaller than this share of the length, but the main piece of each moving part. */
  l1PieceShare: 0.003,
  /** A corner of L1 takes a normal its point had in the hero only within this many degrees of its face; farther, that
   * normal is of a frame or a joint the triangle no longer has, and the corner takes the mean of the faces around it that
   * turn no more than this from each other (facesNormals). */
  l1NormalDeg: 55,
  /** The errors L1 tries in turn, × the length, until it fits its budget. */
  l1Errors: Object.freeze([0.005, 0.01, 0.02, 0.04, 0.08]),
  /** Vertices closer than this, in metres, are one point when a level is simplified (and in L1, one vertex). */
  weldM: 1e-4,
  /** The crease of a smooth piece that does not declare one (AC3D's default). */
  defaultCreaseDeg: 61,
  /** What a vertex and a triangle weigh in the GLB (lib/glb.mjs): POSITION 6 + 2 bytes of padding, NORMAL 3 + 1, _DETAIL
   * 4; three uint16 indices. */
  glbBytesPerVertex: 16,
  glbBytesPerTriangle: 6,
  /** What else a GLB takes: its JSON chunk without asset.extras.occ, and in the hero the vertices copied where it is
   * cut into primitives. */
  glbJsonBytes: 8192,
  heroCopyBytes: 32768,
  /** What asset.extras.occ is taken to weigh when buildLevels is not told (its parts, lights and doors). */
  extrasBytes: 24576,
});

/** What a level's GLB takes besides its vertices and triangles, with asset.extras.occ of `extrasBytes`. */
export function reserveBytes(level, extrasBytes = LEVEL_SETTINGS.extrasBytes) {
  if (!(Number.isInteger(extrasBytes) && extrasBytes >= 0)) throw new RangeError('levels: extrasBytes is a byte count');
  return LEVEL_SETTINGS.glbJsonBytes + extrasBytes + (level === 'l2' ? LEVEL_SETTINGS.heroCopyBytes : 0);
}

const EMPTY_F32 = new Float32Array(0);
const EMPTY_U32 = new Uint32Array(0);
const QUANTUM = 127;
const NORMAL_COS = Math.cos((LEVEL_SETTINGS.l1NormalDeg * Math.PI) / 180);

// ── Budgets ────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Share `total` triangles among `items` ({ count, cap? }): each takes its count times one common ratio, at least
 * min(count, floor), at most min(count, cap); the ratio is the largest the total allows. Returns whole budgets in the
 * order of the items. Throws when even the floors do not fit.
 */
export function allocateTriangles(total, items, floor = LEVEL_SETTINGS.floorTriangles) {
  const lows = items.map(item => Math.min(item.count, floor));
  const highs = items.map(item => Math.min(item.count, item.cap ?? Infinity));
  const sum = values => values.reduce((s, value) => s + value, 0);
  if (sum(lows) > total) throw new Error(`levels: ${items.length} parts need ${sum(lows)} triangles, more than ${total}`);
  if (sum(highs) <= total) return highs.map(Math.floor);
  const at = ratio => items.map((item, i) => Math.min(highs[i], Math.max(lows[i], ratio * item.count)));
  let lo = 0;
  let hi = 1;
  for (let step = 0; step < 64; step += 1) {
    const mid = (lo + hi) / 2;
    if (sum(at(mid)) <= total) lo = mid;
    else hi = mid;
  }
  return at(lo).map(Math.floor);
}

// ── Geometry ───────────────────────────────────────────────────────────────────────────────────────────────────────

function boxOf(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      if (positions[i + k] < min[k]) min[k] = positions[i + k];
      if (positions[i + k] > max[k]) max[k] = positions[i + k];
    }
  }
  return { min, max };
}
const isEmptyBox = box => !(box.min[0] <= box.max[0]);
const sizeOf = box => (isEmptyBox(box) ? 0 : Math.max(...box.max.map((value, k) => value - box.min[k])));
const overlaps = (a, b, margin) => a.min.every((value, k) => value - margin <= b.max[k] && b.min[k] - margin <= a.max[k]);
const centreInside = (inner, outer, margin) => inner.min.every((value, k) => {
  const centre = (value + inner.max[k]) / 2;
  return centre >= outer.min[k] - margin && centre <= outer.max[k] + margin;
});
const union = boxes => boxes.reduce((a, b) => ({
  min: a.min.map((value, k) => Math.min(value, b.min[k])), max: a.max.map((value, k) => Math.max(value, b.max[k])),
}));
const triangleTotal = geometries => geometries.reduce((sum, g) => sum + g.indices.length / 3, 0);

const creaseOf = piece => (piece.smooth === false ? 0 : piece.crease ?? LEVEL_SETTINGS.defaultCreaseDeg);

/**
 * A curated piece as shaded geometry: its normals (lib/normals.mjs, with its crease) on its full detail, and its
 * detail bytes [occlusion (open), part, surface, zone].
 */
function shadePiece(piece, index) {
  const crease = creaseOf(piece);
  const shaded = piece.indices.length === 0
    ? { pos: EMPTY_F32, nor: EMPTY_F32, tri: EMPTY_U32 }
    : smoothNormals(piece.positions, piece.indices, crease);
  return {
    index, positions: shaded.pos, normals: shaded.nor, indices: shaded.tri, flat: crease === 0,
    detail: Uint8Array.of(AO_OPEN, piece.part, piece.surface, piece.zone),
    ...(piece.locked ? { locked: true } : {}),
  };
}

/**
 * The rigid engines among the pieces: the rigid pieces of the engine zone whose boxes touch (within 0.5 % of the
 * length) form one engine. Returns lists of piece indices, in the order of their first piece.
 */
export function engineClusters(pieces, boxes, lengthM) {
  const margin = 0.005 * lengthM;
  const members = pieces.map((_, i) => i)
    .filter(i => pieces[i].part === 0 && pieces[i].zone === ZONE.engine && !isEmptyBox(boxes[i]));
  const parent = new Map(members.map(i => [i, i]));
  const find = i => {
    let root = i;
    while (parent.get(root) !== root) root = parent.get(root);
    return root;
  };
  for (let a = 0; a < members.length; a += 1) {
    for (let b = a + 1; b < members.length; b += 1) {
      if (!overlaps(boxes[members[a]], boxes[members[b]], margin)) continue;
      const ra = find(members[a]);
      const rb = find(members[b]);
      if (ra !== rb) parent.set(Math.max(ra, rb), Math.min(ra, rb));
    }
  }
  const clusters = new Map();
  for (const i of members) {
    const root = find(i);
    if (!clusters.has(root)) clusters.set(root, []);
    clusters.get(root).push(i);
  }
  return [...clusters.values()];
}

// ── Simplification ─────────────────────────────────────────────────────────────────────────────────────────────────

const cellOf = (positions, v, weldM) => `${Math.round(positions[v * 3] / weldM)},`
  + `${Math.round(positions[v * 3 + 1] / weldM)},${Math.round(positions[v * 3 + 2] / weldM)}`;

/**
 * A group to simplify: its members (shaded geometries) welded into one mesh of positions. Within a member the
 * vertices of one point (to `weldM`) become one, whatever their normals; points are the same numbers across members,
 * so where two members meet meshoptimizer sees a seam and moves both sides together. Each vertex remembers its member,
 * its point (`cells`) and the normals the member had there (`wedges`, indices into the member's vertices).
 */
function prepareGroup(members, weldM) {
  const snap = new Map();
  const positions = [];
  const owner = [];
  const cells = [];
  const wedgeLists = [];
  const indices = [];
  members.forEach((member, slot) => {
    const ids = new Map();
    const remap = new Uint32Array(member.positions.length / 3);
    for (let v = 0; v < remap.length; v += 1) {
      const cell = cellOf(member.positions, v, weldM);
      if (!snap.has(cell)) snap.set(cell, [member.positions[v * 3], member.positions[v * 3 + 1], member.positions[v * 3 + 2]]);
      let id = ids.get(cell);
      if (id === undefined) {
        id = owner.length;
        ids.set(cell, id);
        positions.push(...snap.get(cell));
        owner.push(slot);
        cells.push(cell);
        wedgeLists.push([]);
      }
      wedgeLists[id].push(v);
      remap[v] = id;
    }
    for (let t = 0; t < member.indices.length; t += 3) {
      const a = remap[member.indices[t]];
      const b = remap[member.indices[t + 1]];
      const c = remap[member.indices[t + 2]];
      if (a !== b && b !== c && a !== c) indices.push(a, b, c);
    }
  });
  return {
    members, positions: Float32Array.from(positions), indices: Uint32Array.from(indices), owner: Uint32Array.from(owner),
    cells, wedges: wedgeLists, lock: null,
  };
}

// Lock the vertices of each group that lie on a point of another group: the border between parts stays where it is.
function lockSharedBorders(groups) {
  const seen = new Map();
  groups.forEach((group, g) => {
    for (const cell of group.cells) {
      const first = seen.get(cell);
      if (first === undefined) seen.set(cell, g);
      else if (first !== g) seen.set(cell, -1);
    }
  });
  for (const group of groups) {
    const lock = new Uint8Array(group.cells.length);
    let any = false;
    group.cells.forEach((cell, v) => {
      if (seen.get(cell) === -1) {
        lock[v] = 1;
        any = true;
      }
    });
    group.lock = any ? lock : null;
  }
}

// Modelos 3D v2 (PR 6): lock every point of the `locked` geometries among `geometries` too (a recipe's panes,
// lib/panes.mjs): L1 simplified the A380's six cockpit windows down to slivers of the two at the sides.
function lockPieces(groups, geometries) {
  const cells = new Set();
  for (const g of geometries.filter(geometry => geometry.locked)) {
    for (let v = 0; v < g.positions.length / 3; v += 1) cells.add(cellOf(g.positions, v, LEVEL_SETTINGS.weldM));
  }
  if (cells.size === 0) return;
  for (const group of groups) {
    group.cells.forEach((cell, v) => {
      if (!cells.has(cell)) return;
      group.lock ??= new Uint8Array(group.cells.length);
      group.lock[v] = 1;
    });
  }
}

const EMPTY_ATTRIBUTES = new Float32Array(0);

// Simplify a group to at most `targetTriangles` within `errorM` metres. Returns its triangles and the error reached.
function simplifyGroup(group, targetTriangles, errorM) {
  const triangles = group.indices.length / 3;
  if (targetTriangles >= triangles) return { indices: group.indices, error: 0 };
  const target = Math.max(0, Math.floor(targetTriangles)) * 3;
  const flags = ['ErrorAbsolute'];
  const [indices, error] = group.lock
    ? MeshoptSimplifier.simplifyWithAttributes(group.indices, group.positions, 3, EMPTY_ATTRIBUTES, 0, [], group.lock,
      target, errorM, flags)
    : MeshoptSimplifier.simplify(group.indices, group.positions, 3, target, errorM, flags);
  return { indices, error };
}

/**
 * The triangles `indices` of a prepared group handed back to its members (by their first vertex), each a shaded
 * geometry again: a corner takes, among the normals its member had at that point, the one nearest the face (a flat
 * member takes the face's own normal), and corners that take the same normal share a vertex.
 */
function shadeBack(group, indices) {
  const P = group.positions;
  const out = group.members.map(() => ({ ids: new Map(), positions: [], normals: [], indices: [] }));
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3; const b = indices[t + 1] * 3; const c = indices[t + 2] * 3;
    const ux = P[b] - P[a]; const uy = P[b + 1] - P[a + 1]; const uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a]; const vy = P[c + 1] - P[a + 1]; const vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy; let ny = uz * vx - ux * vz; let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length > 0) {
      nx /= length;
      ny /= length;
      nz /= length;
    }
    const slot = group.owner[indices[t]];
    const member = group.members[slot];
    const target = out[slot];
    for (let k = 0; k < 3; k += 1) {
      const w = indices[t + k];
      let normal;
      let key;
      if (member.flat && length > 0) {
        normal = [nx, ny, nz];
        key = `${w},${Math.round(nx * QUANTUM)},${Math.round(ny * QUANTUM)},${Math.round(nz * QUANTUM)}`;
      } else {
        const source = group.members[group.owner[w]];
        let best = group.wedges[w][0];
        let bestDot = -Infinity;
        for (const wedge of group.wedges[w]) {
          const dot = source.normals[wedge * 3] * nx + source.normals[wedge * 3 + 1] * ny + source.normals[wedge * 3 + 2] * nz;
          if (dot > bestDot) {
            best = wedge;
            bestDot = dot;
          }
        }
        normal = [source.normals[best * 3], source.normals[best * 3 + 1], source.normals[best * 3 + 2]];
        key = `${w},${Math.round(normal[0] * QUANTUM)},${Math.round(normal[1] * QUANTUM)},${Math.round(normal[2] * QUANTUM)}`;
      }
      let id = target.ids.get(key);
      if (id === undefined) {
        id = target.ids.size;
        target.ids.set(key, id);
        target.positions.push(P[w * 3], P[w * 3 + 1], P[w * 3 + 2]);
        target.normals.push(...normal);
      }
      target.indices.push(id);
    }
  }
  return out.map(g => ({
    positions: Float32Array.from(g.positions), normals: Float32Array.from(g.normals), indices: Uint32Array.from(g.indices),
  }));
}

// ── Assembly ───────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A level mesh from shaded geometries ({ positions, normals, indices, detail }; `detail` is [ao, part, surface, zone]
 * for all its vertices, or four bytes per vertex): `{ positions, normals, indices, detail, primitives: [{ vertexStart,
 * vertexCount, indexStart, indexCount }] }` with one primitive, its indices global.
 */
export function assembleMesh(geometries) {
  const vertexCount = geometries.reduce((sum, g) => sum + g.positions.length / 3, 0);
  const indexCount = geometries.reduce((sum, g) => sum + g.indices.length, 0);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const detail = new Uint8Array(vertexCount * 4);
  const indices = new Uint32Array(indexCount);
  let v = 0;
  let t = 0;
  for (const g of geometries) {
    const count = g.positions.length / 3;
    positions.set(g.positions, v * 3);
    normals.set(g.normals, v * 3);
    if (g.detail.length === count * 4) detail.set(g.detail, v * 4);
    else for (let i = 0; i < count; i += 1) detail.set(g.detail, (v + i) * 4);
    for (let i = 0; i < g.indices.length; i += 1) indices[t + i] = g.indices[i] + v;
    v += count;
    t += g.indices.length;
  }
  return {
    positions, normals, indices, detail,
    primitives: [{ vertexStart: 0, vertexCount, indexStart: 0, indexCount }],
  };
}

/**
 * The mesh cut into primitives of at most `maxVertices` vertices each, in triangle order: a primitive closes when the
 * next triangle would bring too many vertices; a vertex two primitives use is copied. Each primitive's vertices are
 * one contiguous run; indices stay global (lib/glb.mjs makes them local).
 */
export function partitionPrimitives(mesh, maxVertices = LEVEL_LIMITS.primitiveVertices) {
  const vertexCount = mesh.positions.length / 3;
  if (vertexCount <= maxVertices) {
    return { ...mesh, primitives: [{ vertexStart: 0, vertexCount, indexStart: 0, indexCount: mesh.indices.length }] };
  }
  const local = new Int32Array(vertexCount).fill(-1);
  const stamp = new Int32Array(vertexCount).fill(-1);
  const order = [];
  const indices = new Uint32Array(mesh.indices.length);
  const primitives = [];
  let current = { vertexStart: 0, vertexCount: 0, indexStart: 0, indexCount: 0 };
  let id = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const corners = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]];
    const fresh = new Set(corners.filter(v => stamp[v] !== id)).size;
    if (current.vertexCount + fresh > maxVertices) {
      primitives.push(current);
      id += 1;
      current = { vertexStart: order.length, vertexCount: 0, indexStart: t, indexCount: 0 };
    }
    corners.forEach((v, c) => {
      if (stamp[v] !== id) {
        stamp[v] = id;
        local[v] = order.length;
        order.push(v);
        current.vertexCount += 1;
      }
      indices[t + c] = local[v];
    });
    current.indexCount += 3;
  }
  primitives.push(current);
  const positions = new Float32Array(order.length * 3);
  const normals = new Float32Array(order.length * 3);
  const detail = new Uint8Array(order.length * 4);
  order.forEach((v, i) => {
    positions.set(mesh.positions.subarray(v * 3, v * 3 + 3), i * 3);
    normals.set(mesh.normals.subarray(v * 3, v * 3 + 3), i * 3);
    detail.set(mesh.detail.subarray(v * 4, v * 4 + 4), i * 4);
  });
  return { positions, normals, indices, detail, primitives };
}

/** What the GLB of a mesh will weigh at most (lib/glb.mjs), with `reserve` bytes for its JSON and extras. */
export function estimateGlbBytes(mesh, reserve = reserveBytes('l2')) {
  return (mesh.positions.length / 3) * LEVEL_SETTINGS.glbBytesPerVertex
    + (mesh.indices.length / 3) * LEVEL_SETTINGS.glbBytesPerTriangle + reserve;
}

// Simplify `groups` (prepared) to `budgets` with the first error of `errors` (× length) that brings the total within
// `target`: groups that reach their budget give room to those the error stops early. Returns per group its triangles
// and error, or throws.
function simplifyToTarget(groups, budgets, target, errors, lengthM) {
  const floors = groups.map(group => Math.min(group.indices.length / 3, LEVEL_SETTINGS.floorTriangles));
  let last = null;
  for (const share of errors) {
    const errorM = share * lengthM;
    const outcome = groups.map((group, g) => ({ budget: budgets[g], ...simplifyGroup(group, budgets[g], errorM) }));
    const total = () => outcome.reduce((sum, o) => sum + o.indices.length / 3, 0);
    for (let pass = 0; pass < 4 && total() > target; pass += 1) {
      const over = total() - target;
      const flexible = outcome.map((o, g) => g).filter(g => outcome[g].indices.length / 3 <= outcome[g].budget
        && outcome[g].budget > floors[g]);
      if (flexible.length === 0) break;
      const room = flexible.reduce((sum, g) => sum + outcome[g].budget, 0);
      for (const g of flexible) {
        const budget = Math.max(floors[g], Math.floor(outcome[g].budget - (over * outcome[g].budget) / room) - 1);
        outcome[g] = { budget, ...simplifyGroup(groups[g], budget, errorM) };
      }
    }
    if (total() <= target) return { outcome, errorM };
    last = { total: total(), errorM, outcome };
  }
  const stuck = last.outcome.map((o, g) => ({ o, g })).filter(({ o }) => o.indices.length / 3 > o.budget)
    .map(({ o, g }) => `${groups[g].key} ${o.indices.length / 3}/${o.budget}`);
  throw new Error(`levels: ${last.total} triangles remain (> ${target}) within an error of ${last.errorM.toFixed(4)} m;`
    + ` held by the error: ${stuck.join(', ') || 'none'}`);
}

// ── L2, the hero ───────────────────────────────────────────────────────────────────────────────────────────────────

// The groups the hero simplifies apart, and how the budget is shared: the rigid airframe, every rigid engine (with the
// moving parts inside its box, under the engine cap) and every other moving part.
function heroGroups(shaded, pieces, boxes, lengthM, engineTriangles) {
  const engines = engineClusters(pieces, boxes, lengthM);
  const inEngine = new Set(engines.flat());
  const airframe = { key: 'airframe', pieces: [] };
  const byPart = new Map();
  pieces.forEach((piece, i) => {
    if (piece.part !== 0) {
      if (!byPart.has(piece.part)) byPart.set(piece.part, { key: `part ${piece.part}`, pieces: [] });
      byPart.get(piece.part).pieces.push(i);
    } else if (!inEngine.has(i)) airframe.pieces.push(i);
  });
  const engineGroups = engines.map((members, k) => ({ key: `engine ${k + 1}`, pieces: members }));
  const partGroups = [...byPart.keys()].sort((a, b) => a - b).map(part => byPart.get(part));
  const groups = [...(airframe.pieces.length > 0 ? [airframe] : []), ...engineGroups, ...partGroups];
  const items = [];
  const taken = new Set();
  for (const engine of engineGroups) {
    const box = union(engine.pieces.map(i => boxes[i]));
    const inside = partGroups.filter(group => !taken.has(group) && group.pieces.every(i => isEmptyBox(boxes[i])
      || centreInside(boxes[i], box, 0.005 * lengthM)));
    for (const group of inside) taken.add(group);
    items.push({ groups: [engine, ...inside], cap: engineTriangles });
  }
  for (const group of groups) {
    if (!engineGroups.includes(group) && !taken.has(group)) items.push({ groups: [group], cap: Infinity });
  }
  for (const group of groups) Object.assign(group, prepareGroup(group.pieces.map(i => shaded[i]), LEVEL_SETTINGS.weldM));
  lockSharedBorders(groups);
  lockPieces(groups, shaded);
  return { groups, items };
}

// The budget of every group for a hero of `target` triangles.
function heroBudgets(groups, items, target) {
  const count = group => group.indices.length / 3;
  const itemBudgets = allocateTriangles(target, items.map(item => ({
    count: item.groups.reduce((sum, group) => sum + count(group), 0), cap: item.cap,
  })));
  const budgets = new Map();
  items.forEach((item, i) => {
    const shares = allocateTriangles(itemBudgets[i], item.groups.map(group => ({ count: count(group) })));
    item.groups.forEach((group, k) => budgets.set(group, shares[k]));
  });
  return groups.map(group => budgets.get(group));
}

/**
 * The hero (l2) of the curated `pieces` (those with keep false are left out). Options: `lengthM` (the model's length;
 * by default the y extent of the pieces), `maxTriangles`, `maxBytes`, `reserve` (reserveBytes), `errors` (× length, tried in
 * turn), `engineTriangles` (the cap of each engine). Returns `{ mesh, pieces: [{ index, positions, normals, indices,
 * detail }], stats }`: `mesh` is a level mesh (assembleMesh) with its occlusion still open (255) and one primitive;
 * buildLevels bakes and cuts it.
 */
export async function buildHero(pieces, { lengthM, maxTriangles = LEVEL_LIMITS.l2.triangles,
  maxBytes = LEVEL_LIMITS.l2.bytes, reserve = reserveBytes('l2'),
  errors = LEVEL_SETTINGS.heroErrors, engineTriangles = LEVEL_SETTINGS.engineTriangles } = {}) {
  await MeshoptSimplifier.ready;
  if (errors.length === 0) throw new Error('levels: the hero needs at least one error');
  const kept = pieces.map((piece, index) => ({ piece, index })).filter(({ piece }) => piece.keep !== false);
  const shaded = kept.map(({ piece, index }) => shadePiece(piece, index));
  const boxes = shaded.map(g => boxOf(g.positions));
  const used = boxes.filter(box => !isEmptyBox(box));
  if (used.length === 0) throw new Error('levels: no piece has a triangle');
  const length = lengthM ?? Math.max(...used.map(box => box.max[1])) - Math.min(...used.map(box => box.min[1]));
  if (!(length > 0)) throw new Error('levels: the model has no length');
  const sourceTriangles = triangleTotal(shaded);
  let prepared = null;
  let target = Math.min(maxTriangles, sourceTriangles);
  for (let round = 0; round < 10; round += 1) {
    let result = shaded;
    let stats = { simplified: false, errorM: 0, errorReachedM: 0, groups: [] };
    if (target < sourceTriangles) {
      prepared ??= heroGroups(shaded, kept.map(({ piece }) => piece), boxes, length, engineTriangles);
      const { groups, items } = prepared;
      const budgets = heroBudgets(groups, items, target);
      const { outcome, errorM } = simplifyToTarget(groups, budgets, target, errors, length);
      result = shaded.map(g => ({ ...g }));
      groups.forEach((group, g) => {
        shadeBack(group, outcome[g].indices).forEach((back, k) => Object.assign(result[group.pieces[k]], back));
      });
      stats = {
        simplified: true, errorM, errorReachedM: Math.max(0, ...outcome.map(o => o.error)),
        groups: groups.map((group, g) => ({ group: group.key, triangles: group.indices.length / 3,
          budget: outcome[g].budget, kept: outcome[g].indices.length / 3, errorM: outcome[g].error })),
      };
    }
    const heroPieces = result.filter(g => g.indices.length > 0);
    const mesh = assembleMesh(heroPieces);
    const bytes = estimateGlbBytes(mesh, reserve);
    const triangles = mesh.indices.length / 3;
    if (bytes <= maxBytes) {
      return {
        mesh, pieces: heroPieces,
        stats: { lengthM: length, sourceTriangles, triangles, vertices: mesh.positions.length / 3, estimatedBytes: bytes,
          ...stats },
      };
    }
    // Too heavy for the GLB: fewer triangles, in proportion to the excess.
    target = Math.floor(Math.min(target, triangles) * ((maxBytes - reserve) / (bytes - reserve)) * 0.98);
  }
  throw new Error(`levels: the hero does not fit in ${maxBytes} bytes`);
}

// ── L1, traffic ────────────────────────────────────────────────────────────────────────────────────────────────────

// The hero pieces L1 keeps: none smaller than `share` of the length, but the largest piece of each moving part.
function l1Keeps(heroPieces, lengthM, share) {
  const sizes = heroPieces.map(g => sizeOf(boxOf(g.positions)));
  const main = new Map();
  heroPieces.forEach((g, i) => {
    const part = g.detail[1];
    if (part === 0) return;
    const best = main.get(part);
    if (best === undefined || sizes[i] > sizes[best]
      || (sizes[i] === sizes[best] && g.indices.length > heroPieces[best].indices.length)) main.set(part, i);
  });
  const mains = new Set(main.values());
  return heroPieces.map((g, i) => sizes[i] >= share * lengthM || mains.has(i));
}

// What L1 simplifies: one group per part, all its pieces welded into one member (so the border between a window and
// the skin around it is no seam that holds triangles back: a hero of a 777 kept 23 844 that way), each vertex
// remembering the details of the pieces it came from; and the hero pieces it drops.
function l1Groups(hero, lengthM, floorTriangles) {
  const keeps = l1Keeps(hero.pieces, lengthM, LEVEL_SETTINGS.l1PieceShare);
  let kept = hero.pieces.filter((_, i) => keeps[i]);
  if (triangleTotal(kept) < floorTriangles) kept = hero.pieces;
  const keep = new Set(kept);
  const dropped = hero.pieces.filter(g => !keep.has(g));
  const parts = new Map();
  for (const g of kept) {
    const part = g.detail[1];
    if (!parts.has(part)) parts.set(part, []);
    parts.get(part).push(g);
  }
  const groups = [...parts.keys()].sort((a, b) => a - b).map(part => ({
    key: `part ${part}`,
    ...prepareGroup([{ ...assembleMesh(parts.get(part)), flat: false }], LEVEL_SETTINGS.weldM),
  }));
  lockSharedBorders(groups);
  lockPieces(groups, kept);
  return { groups, dropped };
}

// The normals of a simplified mesh's own faces at each vertex, for the corners whose vertex had none that suits them:
// `(vertex, face normal) → normal`, the mean by area of the faces round the vertex within NORMAL_COS of the first of
// them, so neighbours share it (and its vertex) instead of each taking its own.
function facesNormals(P, indices) {
  const around = new Map();
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const area = Math.hypot(...cross);
    if (!(area > 0)) continue;
    for (let k = 0; k < 3; k += 1) {
      const w = indices[t + k];
      if (!around.has(w)) around.set(w, []);
      const groups = around.get(w);
      const own = groups.find(({ first }) => (first[0] * cross[0] + first[1] * cross[1] + first[2] * cross[2]) / area >= NORMAL_COS);
      if (own === undefined) groups.push({ first: cross.map(value => value / area), sum: [...cross] });
      else cross.forEach((value, i) => { own.sum[i] += value; });
    }
  }
  return (w, face) => {
    const { sum } = around.get(w)
      .find(({ first }) => first[0] * face[0] + first[1] * face[1] + first[2] * face[2] >= NORMAL_COS);
    const length = Math.hypot(...sum);
    return sum.map(value => value / length);
  };
}

/**
 * The triangles `indices` of an L1 group (one member, its detail per vertex) shaded again, as one geometry with its
 * detail per vertex: a triangle takes the surface and zone of the hero's surface it lies on (lib/surface-near.mjs; with
 * none near, those most of its corners had, then the one more of their hero vertices had, then the lowest), each corner the normal nearest the face among those its point
 * had with that surface and zone; corners that take the same detail and normal share a vertex, so two classes meet
 * on the same positions and no crack opens between them.
 */
function shadeBackByDetail(group, indices) {
  const P = group.positions;
  const member = group.members[0];
  const D = member.detail;
  const N = member.normals;
  const ids = new Map();
  const positions = [];
  const normals = [];
  const detail = [];
  const out = [];
  const classOf = wedge => D[wedge * 4 + 2] * 256 + D[wedge * 4 + 3];
  const classAt = classesNear(surfaceNear(member), classOf);
  const faceNormal = facesNormals(P, indices);
  const point = w => [P[w * 3], P[w * 3 + 1], P[w * 3 + 2]];
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3; const b = indices[t + 1] * 3; const c = indices[t + 2] * 3;
    const ux = P[b] - P[a]; const uy = P[b + 1] - P[a + 1]; const uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a]; const vy = P[c + 1] - P[a + 1]; const vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy; let ny = uz * vx - ux * vz; let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length > 0) {
      nx /= length;
      ny /= length;
      nz /= length;
    }
    const votes = new Map();
    for (let k = 0; k < 3; k += 1) {
      const seen = new Set();
      for (const wedge of group.wedges[indices[t + k]]) {
        const key = classOf(wedge);
        const vote = votes.get(key) ?? [0, 0];
        if (!seen.has(key)) {
          seen.add(key);
          vote[0] += 1;
        }
        vote[1] += 1;
        votes.set(key, vote);
      }
    }
    let chosen = -1;
    let best = null;
    for (const [key, vote] of votes) {
      if (best === null || vote[0] > best[0] || (vote[0] === best[0] && (vote[1] > best[1]
        || (vote[1] === best[1] && key < chosen)))) {
        chosen = key;
        best = vote;
      }
    }
    chosen = classAt(point(indices[t]), point(indices[t + 1]), point(indices[t + 2])) ?? chosen;
    for (let k = 0; k < 3; k += 1) {
      const w = indices[t + k];
      const wedges = group.wedges[w];
      const own = wedges.some(wedge => classOf(wedge) === chosen) ? wedges.filter(wedge => classOf(wedge) === chosen)
        : wedges;
      let pick = own[0];
      let pickDot = -Infinity;
      for (const wedge of own) {
        const dot = N[wedge * 3] * nx + N[wedge * 3 + 1] * ny + N[wedge * 3 + 2] * nz;
        if (dot > pickDot) {
          pick = wedge;
          pickDot = dot;
        }
      }
      const n = length > 0 && pickDot < NORMAL_COS ? faceNormal(w, [nx, ny, nz])
        : [N[pick * 3], N[pick * 3 + 1], N[pick * 3 + 2]];
      const key = `${w},${chosen},${Math.round(n[0] * QUANTUM)},${Math.round(n[1] * QUANTUM)},${Math.round(n[2] * QUANTUM)}`;
      let id = ids.get(key);
      if (id === undefined) {
        id = ids.size;
        ids.set(key, id);
        positions.push(P[w * 3], P[w * 3 + 1], P[w * 3 + 2]);
        normals.push(...n);
        detail.push(AO_OPEN, D[pick * 4 + 1], chosen >> 8, chosen & 255);
      }
      out.push(id);
    }
  }
  return {
    positions: Float32Array.from(positions), normals: Float32Array.from(normals), indices: Uint32Array.from(out),
    detail: Uint8Array.from(detail),
  };
}

// The occlusion of the hero's surface under the triangles of a simplified mesh, part by part (`before` where none is near).
function occlusionUnder(heroMesh, mesh, before) {
  const trianglesByPart = ({ indices, detail }) => {
    const byPart = new Map();
    for (let t = 0; t < indices.length; t += 3) {
      const part = detail[indices[t] * 4 + 1];
      if (!byPart.has(part)) byPart.set(part, []);
      byPart.get(part).push(indices[t], indices[t + 1], indices[t + 2]);
    }
    return byPart;
  };
  const heroParts = trianglesByPart(heroMesh);
  let ao = before;
  for (const [part, indices] of trianglesByPart(mesh)) {
    if (!heroParts.has(part)) continue;
    const near = surfaceNear({ positions: heroMesh.positions, indices: heroParts.get(part) });
    ao = valuesNear(near, v => heroMesh.detail[v * 4], { positions: mesh.positions, indices }, ao);
  }
  return ao;
}

/**
 * L1 from a hero (buildHero; `hero.mesh.detail` with its occlusion baked). Options: `lengthM`, `maxTriangles`,
 * `minTriangles`, `maxBytes`, `reserve` (reserveBytes: what the GLB's JSON and extras take). When the hero fits L1's
 * budgets it is L1; if not, L1 is simplified, with fewer triangles until it fits one uint16 primitive and the bytes,
 * never below min(l2, minTriangles). Returns `{ mesh, stats }`, one primitive.
 */
export async function buildL1(hero, { lengthM = hero.stats.lengthM, maxTriangles = LEVEL_LIMITS.l1.triangles,
  minTriangles = LEVEL_LIMITS.l1.minTriangles, maxBytes = LEVEL_LIMITS.l1.bytes, reserve = reserveBytes('l1') } = {}) {
  await MeshoptSimplifier.ready;
  const heroTriangles = hero.mesh.indices.length / 3;
  const floorTriangles = Math.min(heroTriangles, minTriangles);
  const measure = mesh => ({
    vertices: mesh.positions.length / 3, triangles: mesh.indices.length / 3, bytes: estimateGlbBytes(mesh, reserve),
  });
  const fits = ({ vertices, bytes }) => vertices <= LEVEL_LIMITS.primitiveVertices && bytes <= maxBytes;
  let mesh = null;
  let stats = { simplified: false, droppedPieces: 0, droppedTriangles: 0, errorM: 0, errorReachedM: 0 };
  if (heroTriangles <= maxTriangles) {
    mesh = assembleMesh(hero.pieces);
    if (!fits(measure(mesh))) mesh = null;
  }
  if (!mesh) {
    const { groups, dropped } = l1Groups(hero, lengthM, floorTriangles);
    let total = Math.min(maxTriangles, triangleTotal(groups));
    for (let round = 0; round < 12; round += 1) {
      const budgets = allocateTriangles(total, groups.map(group => ({ count: group.indices.length / 3 })));
      const { outcome, errorM } = simplifyToTarget(groups, budgets, total, LEVEL_SETTINGS.l1Errors, lengthM);
      const geometries = groups.map((group, g) => shadeBackByDetail(group, outcome[g].indices))
        .filter(geometry => geometry.indices.length > 0);
      const candidate = assembleMesh(geometries);
      const size = measure(candidate);
      stats = { simplified: true, droppedPieces: dropped.length, droppedTriangles: triangleTotal(dropped), errorM,
        errorReachedM: Math.max(0, ...outcome.map(o => o.error)) };
      if (fits(size)) {
        mesh = candidate;
        break;
      }
      // Too many vertices or bytes: fewer triangles, in proportion to the excess.
      const ratio = Math.min(1, LEVEL_LIMITS.primitiveVertices / size.vertices,
        (maxBytes - reserve) / (size.bytes - reserve));
      const next = Math.floor(Math.min(total, size.triangles) * ratio * 0.98);
      if (next < floorTriangles) {
        throw new Error(`levels: L1 does not fit (${size.vertices} vertices, about ${size.bytes} bytes) with `
          + `${floorTriangles} triangles or more`);
      }
      total = next;
    }
    if (!mesh) throw new Error('levels: L1 does not fit its budgets');
  }
  const { triangles, vertices, bytes } = measure(mesh);
  if (triangles < floorTriangles) throw new Error(`levels: L1 has ${triangles} triangles (< ${floorTriangles})`);
  // The occlusion of the hero's nearest vertex of the same part, and then, where the mesh was simplified, that of the
  // hero's surface under its triangles: a vertex on a dark joint would darken the skin all around it.
  const ao = transferAo(
    { positions: hero.mesh.positions, normals: hero.mesh.normals, parts: hero.mesh.detail.filter((_, i) => i % 4 === 1),
      ao: hero.mesh.detail.filter((_, i) => i % 4 === 0) },
    { positions: mesh.positions, normals: mesh.normals, parts: mesh.detail.filter((_, i) => i % 4 === 1) },
  );
  const occlusion = stats.simplified ? occlusionUnder(hero.mesh, mesh, ao) : ao;
  for (let v = 0; v < vertices; v += 1) mesh.detail[v * 4] = occlusion[v];
  return { mesh, stats: { ...stats, triangles, vertices, estimatedBytes: bytes } };
}

// ── Both ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Both levels of a model from its curated pieces: the hero with its occlusion baked (rays of aoRayLength of
 * `fuselageDiameterM`, or `rayLength`) and L1 from it. The hero is l2, cut into primitives, only when the curated
 * pieces have more triangles than L1 may (the contract: else L1 is the model and the folder has no l2). Options:
 * `lengthM`, `workers` (lib/ao.mjs bakeAo), `open` (whether a piece bakes no occlusion: a low-detail fin whose few
 * vertices are buried in the fuselage would darken from root to tip), `decal` (whether a piece casts none: panes laid
 * over the skin would blacken the skin's own vertices under them) and `extrasBytes` (what asset.extras.occ weighs in UTF-8; reserveBytes);
 * the budgets are the contract's. Returns `{ l2: mesh | null, l1: mesh, stats: { hero, l2 | null, l1 }, timings: {
 * heroMs, aoMs, l1Ms } }`, each mesh one lib/glb.mjs writes; the timings are for the build's log, never its files.
 * `withHero: false` (a recipe's `hero: false`, Modelos 3D v2 PR 6) keeps L1 alone even above that budget, for a
 * source barely over it, whose l2 would show nothing L1 does not.
 */
export async function buildLevels(pieces, { fuselageDiameterM, rayLength, lengthM, workers,
  extrasBytes = LEVEL_SETTINGS.extrasBytes, withHero = true, open = () => false, decal = () => false } = {}) {
  const rayLengthM = rayLength ?? aoRayLength(fuselageDiameterM);
  const clock = [performance.now()];
  const hero = await buildHero(pieces, { lengthM, reserve: reserveBytes('l2', extrasBytes) });
  clock.push(performance.now());
  // assembleMesh keeps the triangles piece by piece, in the order of the pieces.
  let from = 0;
  const occluders = hero.pieces.flatMap(piece => {
    const own = hero.mesh.indices.subarray(from, from + piece.indices.length);
    from += piece.indices.length;
    return decal(pieces[piece.index]) ? [] : [own];
  });
  const indices = new Uint32Array(occluders.reduce((sum, own) => sum + own.length, 0));
  occluders.reduce((at, own) => { indices.set(own, at); return at + own.length; }, 0);
  const ao = await bakeAo({ positions: hero.mesh.positions, normals: hero.mesh.normals, indices,
    rayLength: rayLengthM, ...(workers === undefined ? {} : { workers }) });
  clock.push(performance.now());
  for (let v = 0; v < ao.length; v += 1) hero.mesh.detail[v * 4] = ao[v];
  // The hero's vertices run piece by piece (assembleMesh).
  let first = 0;
  for (const piece of hero.pieces) {
    const count = piece.positions.length / 3;
    if (open(pieces[piece.index])) for (let v = first; v < first + count; v += 1) hero.mesh.detail[v * 4] = AO_OPEN;
    first += count;
  }
  const l1 = await buildL1(hero, { lengthM: hero.stats.lengthM, reserve: reserveBytes('l1', extrasBytes) });
  clock.push(performance.now());
  const [heroMs, aoMs, l1Ms] = [1, 2, 3].map(i => Math.round(clock[i] - clock[i - 1]));
  const withL2 = withHero && hero.stats.sourceTriangles > LEVEL_LIMITS.l1.triangles
    && hero.mesh.indices.length / 3 > LEVEL_LIMITS.l1.triangles;
  const l2 = withL2 ? partitionPrimitives(hero.mesh) : null;
  return {
    l2, l1: l1.mesh,
    stats: {
      hero: { ...hero.stats, rayLengthM, ao: aoSummary(hero.mesh.detail) },
      l2: l2 && { triangles: l2.indices.length / 3, vertices: l2.positions.length / 3, primitives: l2.primitives.length,
        estimatedBytes: estimateGlbBytes(l2, reserveBytes('l2', extrasBytes)) },
      l1: { ...l1.stats, primitives: 1, ao: aoSummary(l1.mesh.detail) },
    },
    timings: { heroMs, aoMs, l1Ms },
  };
}

// How open a level's vertices are: the mean occlusion and the share of vertices darker than a quarter (0–1).
function aoSummary(detail) {
  const count = detail.length / 4;
  let sum = 0;
  let dark = 0;
  for (let v = 0; v < count; v += 1) {
    sum += detail[v * 4];
    if (detail[v * 4] < AO_OPEN / 4) dark += 1;
  }
  return {
    mean: count === 0 ? 0 : Math.round(sum / count),
    darkShare: count === 0 ? 0 : Math.round((1000 * dark) / count) / 1000,
  };
}
