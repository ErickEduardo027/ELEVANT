// What a simplified triangle shows of the full mesh it lies on (27 December 2026): its class (surface and zone) and its
// occlusion. Its corners cannot tell: they are points where surfaces meet (the frame of a door, a strip between two
// windows, the joint of two panels), so a large triangle of skin took the class or the dark of a joint a few
// centimetres wide, and the L1 of the A320 family showed a black patch round its tail and the 777's torn sides. So the
// triangle is asked at points inside it. Pure and deterministic.

/** The edge of a cell of the search grid, in metres: a point farther than this from the full mesh has no answer. */
export const NEAR_CELL_M = 0.5;

/** A surface that faces more than this away from the triangle (the cosine) is the other side of a thin wall. */
const FACING = 0.3;

// Where a triangle is asked: its centre, then a point towards each corner (barycentric weights).
const SAMPLES = Object.freeze([[1 / 3, 1 / 3, 1 / 3], [2 / 3, 1 / 6, 1 / 6], [1 / 6, 2 / 3, 1 / 6], [1 / 6, 1 / 6, 2 / 3]]);

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/**
 * The point of the triangle `a`, `b`, `c` nearest to `p` (Ericson, Real-Time Collision Detection, 5.1.5): `[d, v, w]`,
 * the squared distance and its weights at `b` and `c`.
 */
export function nearestOnTriangle(p, a, b, c) {
  const ab = minus(b, a);
  const ac = minus(c, a);
  const to = (v, w) => {
    const d = [p[0] - a[0] - ab[0] * v - ac[0] * w, p[1] - a[1] - ab[1] * v - ac[1] * w, p[2] - a[2] - ab[2] * v - ac[2] * w];
    return [dot(d, d), v, w];
  };
  const ap = minus(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return to(0, 0);
  const bp = minus(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return to(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return to(d1 / (d1 - d3), 0);
  const cp = minus(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return to(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return to(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + d5 - d6);
    return to(1 - w, w);
  }
  const all = va + vb + vc;
  return to(vb / all, vc / all);
}

const normalOf = (a, b, c) => {
  const u = minus(b, a);
  const v = minus(c, a);
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const length = Math.hypot(...n);
  return length > 0 ? [n[0] / length, n[1] / length, n[2] / length] : null;
};

const inside = ([wa, wb, wc], a, b, c) => [0, 1, 2].map(k => a[k] * wa + b[k] * wb + c[k] * wc);

/**
 * The surface of a mesh ({ positions, indices }) ready to be asked: `(p, normal) → { corners, weights } | null`, the
 * point of it nearest to `p` among the triangles that face as `normal` does, as the three vertices of its triangle and
 * their weights.
 */
export function surfaceNear({ positions, indices }) {
  const cells = new Map();
  const triangles = [];
  const point = v => [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]];
  const cell = value => Math.floor(value / NEAR_CELL_M);
  for (let t = 0; t < indices.length; t += 3) {
    const vertices = [indices[t], indices[t + 1], indices[t + 2]];
    const corners = vertices.map(point);
    const normal = normalOf(...corners);
    if (normal === null) continue;
    const id = triangles.length;
    const box = [0, 1, 2].map(k => [Math.min(...corners.map(c => c[k])), Math.max(...corners.map(c => c[k]))]);
    triangles.push({ vertices, corners, normal, box });
    for (let x = cell(box[0][0]); x <= cell(box[0][1]); x += 1) {
      for (let y = cell(box[1][0]); y <= cell(box[1][1]); y += 1) {
        for (let z = cell(box[2][0]); z <= cell(box[2][1]); z += 1) {
          const key = `${x},${y},${z}`;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(id);
        }
      }
    }
  }
  // The point's own cell first: what it finds leaves out most of the triangles of the cells around.
  const STEPS = [0, -1, 1];
  return (p, normal) => {
    let best = -1;
    let found = [NEAR_CELL_M * NEAR_CELL_M, 0, 0];
    for (const dx of STEPS) {
      for (const dy of STEPS) {
        for (const dz of STEPS) {
          for (const id of cells.get(`${cell(p[0]) + dx},${cell(p[1]) + dy},${cell(p[2]) + dz}`) ?? []) {
            const { corners, normal: facing, box } = triangles[id];
            if (dot(facing, normal) < FACING) continue;
            let far = 0;
            for (let k = 0; k < 3; k += 1) {
              const out = Math.max(box[k][0] - p[k], p[k] - box[k][1], 0);
              far += out * out;
            }
            if (far > found[0]) continue;
            const at = nearestOnTriangle(p, ...corners);
            // The first of the mesh among equals, whatever the order of the cells.
            if (at[0] < found[0] || (at[0] === found[0] && id < best)) {
              best = id;
              found = at;
            }
          }
        }
      }
    }
    return best < 0 ? null
      : { corners: triangles[best].vertices, weights: [1 - found[1] - found[2], found[1], found[2]] };
  };
}

/**
 * The class a triangle shows: `(a, b, c) → class`, that of the surface `near` (surfaceNear) most of its samples lie on
 * (its centre's when they tie), or null with none near. `classOf(vertex)` is the same at the corners of a triangle.
 */
export function classesNear(near, classOf) {
  return (a, b, c) => {
    const normal = normalOf(a, b, c);
    if (normal === null) return null;
    const votes = new Map();
    let chosen = null;
    for (const weights of SAMPLES) {
      const at = near(inside(weights, a, b, c), normal);
      if (at === null) continue;
      const found = classOf(at.corners[0]);
      votes.set(found, (votes.get(found) ?? 0) + 1);
      if (chosen === null) chosen = found;
    }
    for (const [found, count] of votes) if (count > votes.get(chosen)) chosen = found;
    return chosen;
  };
}

/**
 * The value (0–255) of every vertex of a simplified mesh from that of the full mesh's vertices (`valueOf(vertex)`):
 * each of its triangles is asked at a point towards the vertex, inside, and the answers weigh as the triangles' areas.
 * A vertex whose triangles have nothing near keeps `before[vertex]`.
 */
export function valuesNear(near, valueOf, { positions, indices }, before) {
  const count = positions.length / 3;
  const sums = new Float64Array(count);
  const areas = new Float64Array(count);
  const point = v => [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]];
  for (let t = 0; t < indices.length; t += 3) {
    const vertices = [indices[t], indices[t + 1], indices[t + 2]];
    const corners = vertices.map(point);
    const normal = normalOf(...corners);
    if (normal === null) continue;
    const u = minus(corners[1], corners[0]);
    const v = minus(corners[2], corners[0]);
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    vertices.forEach((vertex, k) => {
      const at = near(inside(SAMPLES[k + 1], ...corners), normal);
      if (at === null) return;
      sums[vertex] += area * at.corners.reduce((sum, corner, i) => sum + valueOf(corner) * at.weights[i], 0);
      areas[vertex] += area;
    });
  }
  return Uint8Array.from(before, (value, v) => (areas[v] > 0 ? Math.round(sums[v] / areas[v]) : value));
}
