// Vertex normals with a crease angle by smoothing groups, for the levels of the aircraft models v2 (lib/levels.mjs).
//
// lib/mesh.mjs creaseNormals gives each corner the average of the faces around its vertex that turn less than the
// crease from its own face (as OpenSceneGraph reads AC3D): on a dense mesh the corners of a vertex agree, but on a
// simplified one the faces around a vertex turn more and every corner ends with its own normal, so a vertex splits
// into as many copies as it has corners (a hero of 93 000 triangles came out with 138 000 vertices). Here the faces
// around a vertex are grouped by the edges they share when those edges are smooth (their faces turn less than the
// crease, and only two faces meet there): a vertex splits only across a crease or an open seam, and each group gets
// one normal, the average of its faces weighted by their angle at the vertex. A flat piece (crease 0) keeps one normal
// per face, shared by the corners whose normals round alike. Deterministic and pure.

import { weldPositions } from './mesh.mjs';

const QUANTUM = 127;

/**
 * Smooth normals with a crease of `creaseDeg` degrees. Returns `{ pos: Float32Array, nor: Float32Array, tri:
 * Uint32Array }` with vertices split only where the shading breaks (positions welded to 0.01 mm first; triangles that
 * collapse or have no area are dropped, so every normal is a unit vector).
 */
export function smoothNormals(positions, indices, creaseDeg = 35) {
  const welded = weldPositions(positions, indices, 1e-5);
  const P = welded.pos;
  const vertexCount = P.length / 3;
  // The faces with an area (one without has no normal and draws nothing) and their unit normals.
  const kept = [];
  const normals = [];
  for (let f = 0; f < welded.tri.length / 3; f += 1) {
    const a = welded.tri[f * 3] * 3; const b = welded.tri[f * 3 + 1] * 3; const c = welded.tri[f * 3 + 2] * 3;
    const ux = P[b] - P[a]; const uy = P[b + 1] - P[a + 1]; const uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a]; const vy = P[c + 1] - P[a + 1]; const vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz; const nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (!(length > 0)) continue;
    kept.push(welded.tri[f * 3], welded.tri[f * 3 + 1], welded.tri[f * 3 + 2]);
    normals.push(nx / length, ny / length, nz / length);
  }
  const T = Uint32Array.from(kept);
  const faces = T.length / 3;
  const unit = Float64Array.from(normals);
  // The faces of every vertex (compressed rows, in face order) and the faces of every edge.
  const start = new Uint32Array(vertexCount + 1);
  for (let i = 0; i < T.length; i += 1) start[T[i] + 1] += 1;
  for (let v = 0; v < vertexCount; v += 1) start[v + 1] += start[v];
  const fill = start.slice(0, vertexCount);
  const around = new Uint32Array(T.length);
  for (let f = 0; f < faces; f += 1) {
    for (let c = 0; c < 3; c += 1) {
      const v = T[f * 3 + c];
      around[fill[v]] = f;
      fill[v] += 1;
    }
  }
  const edges = new Map();
  const edgeKey = (a, b) => (a < b ? a * vertexCount + b : b * vertexCount + a);
  for (let f = 0; f < faces; f += 1) {
    for (let c = 0; c < 3; c += 1) {
      const key = edgeKey(T[f * 3 + c], T[f * 3 + ((c + 1) % 3)]);
      const list = edges.get(key);
      if (list) list.push(f);
      else edges.set(key, [f]);
    }
  }
  const cos = Math.cos((creaseDeg * Math.PI) / 180);
  const smooth = (f, g) => unit[f * 3] * unit[g * 3] + unit[f * 3 + 1] * unit[g * 3 + 1] + unit[f * 3 + 2] * unit[g * 3 + 2]
    >= cos;
  // The angle of face f at its corner c.
  const cornerAngle = (f, c) => {
    const o = T[f * 3 + c] * 3; const p = T[f * 3 + ((c + 1) % 3)] * 3; const q = T[f * 3 + ((c + 2) % 3)] * 3;
    const ax = P[p] - P[o]; const ay = P[p + 1] - P[o + 1]; const az = P[p + 2] - P[o + 2];
    const bx = P[q] - P[o]; const by = P[q + 1] - P[o + 1]; const bz = P[q + 2] - P[o + 2];
    const cross = Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
    return Math.atan2(cross, ax * bx + ay * by + az * bz);
  };
  const outPos = [];
  const outNor = [];
  const outTri = new Uint32Array(T.length);
  const ids = new Map();
  const parent = new Map();
  const find = f => {
    let root = f;
    while (parent.get(root) !== root) root = parent.get(root);
    let at = f;
    while (parent.get(at) !== root) {
      const next = parent.get(at);
      parent.set(at, root);
      at = next;
    }
    return root;
  };
  for (let v = 0; v < vertexCount; v += 1) {
    const first = start[v];
    const last = start[v + 1];
    if (first === last) continue;
    parent.clear();
    for (let i = first; i < last; i += 1) parent.set(around[i], around[i]);
    // Join the faces of v across its smooth edges.
    for (let i = first; i < last; i += 1) {
      const f = around[i];
      for (let c = 0; c < 3; c += 1) {
        const w = T[f * 3 + c];
        if (w === v) continue;
        const shared = edges.get(edgeKey(v, w));
        if (shared.length !== 2) continue;
        const g = shared[0] === f ? shared[1] : shared[0];
        if (g === f || !parent.has(g) || !smooth(f, g)) continue;
        const rf = find(f);
        const rg = find(g);
        if (rf !== rg) parent.set(Math.max(rf, rg), Math.min(rf, rg));
      }
    }
    // One normal per group, weighted by the faces' angles at v.
    const sums = new Map();
    for (let i = first; i < last; i += 1) {
      const f = around[i];
      const c = T[f * 3] === v ? 0 : (T[f * 3 + 1] === v ? 1 : 2);
      const weight = cornerAngle(f, c);
      const root = find(f);
      const sum = sums.get(root) ?? [0, 0, 0];
      sum[0] += unit[f * 3] * weight;
      sum[1] += unit[f * 3 + 1] * weight;
      sum[2] += unit[f * 3 + 2] * weight;
      sums.set(root, sum);
    }
    for (let i = first; i < last; i += 1) {
      const f = around[i];
      const c = T[f * 3] === v ? 0 : (T[f * 3 + 1] === v ? 1 : 2);
      const sum = sums.get(find(f));
      const length = Math.hypot(sum[0], sum[1], sum[2]);
      const n = length > 0 ? sum.map(value => value / length) : [unit[f * 3], unit[f * 3 + 1], unit[f * 3 + 2]];
      const key = `${v},${Math.round(n[0] * QUANTUM)},${Math.round(n[1] * QUANTUM)},${Math.round(n[2] * QUANTUM)}`;
      let id = ids.get(key);
      if (id === undefined) {
        id = ids.size;
        ids.set(key, id);
        outPos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
        outNor.push(n[0], n[1], n[2]);
      }
      outTri[f * 3 + c] = id;
    }
  }
  return { pos: Float32Array.from(outPos), nor: Float32Array.from(outNor), tri: outTri };
}
