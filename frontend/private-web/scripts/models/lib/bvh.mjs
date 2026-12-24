// A bounding volume hierarchy over triangles, for the ambient occlusion the build bakes into the aircraft models
// (lib/ao.mjs, plan «Modelos 3D v2»). Deterministic: every node splits its triangles at the median of their centroids
// along the longest axis of the centroids' box, ties broken by the triangle's index, so the same mesh gives the same
// tree and the same answers on every machine and in every worker. Flat typed arrays, no recursion when tracing a ray.
//
// Layout: nodes in depth-first order, the left child right after its parent. Per node, six bounds in `boxes` (min x,
// y, z, max x, y, z) and two words in `meta`: for an inner node the index of its right child and its split axis
// (with the high bit clear); for a leaf its first triangle (in `order`) and its triangle count with the high bit set.
// `tris` holds each triangle in leaf order as its first corner and its two edges (9 numbers), what the ray test reads.

const LEAF = 0x80000000;
const EPSILON_DET = 1e-14;
const TINY = 1e-30;

// A strict total order on triangles: the centroid on `axis`, then the triangle's index.
function before(centroids, axis, a, b) {
  const ca = centroids[a * 3 + axis];
  const cb = centroids[b * 3 + axis];
  return ca < cb || (ca === cb && a < b);
}

// Reorder order[lo, hi) so order[k] is the triangle sorted at k, smaller ones before it and larger ones after it
// (a quickselect with a median-of-three pivot; deterministic, since the order is strict and total).
function select(order, centroids, axis, lo, hi, k) {
  let left = lo;
  let right = hi - 1;
  while (right > left) {
    const mid = (left + right) >>> 1;
    const a = order[left];
    const b = order[mid];
    const c = order[right];
    const pivot = before(centroids, axis, a, b)
      ? (before(centroids, axis, b, c) ? b : (before(centroids, axis, a, c) ? c : a))
      : (before(centroids, axis, a, c) ? a : (before(centroids, axis, b, c) ? c : b));
    let i = left;
    let j = right;
    while (i <= j) {
      while (before(centroids, axis, order[i], pivot)) i += 1;
      while (before(centroids, axis, pivot, order[j])) j -= 1;
      if (i <= j) {
        const swap = order[i];
        order[i] = order[j];
        order[j] = swap;
        i += 1;
        j -= 1;
      }
    }
    if (k <= j) right = j;
    else if (k >= i) left = i;
    else return;
  }
}

/**
 * A BVH over the triangles `indices` (three vertex indices each) of `positions` (x, y, z per vertex). Leaves hold at
 * most `leafSize` triangles.
 * @returns {{ boxes: Float64Array, meta: Uint32Array, order: Uint32Array, tris: Float64Array, nodeCount: number,
 *   triangleCount: number, depth: number }}
 */
export function buildBvh(positions, indices, { leafSize = 4 } = {}) {
  if (indices.length % 3 !== 0) throw new Error('bvh: indices is not a list of triangles');
  const triangleCount = indices.length / 3;
  const centroids = new Float64Array(triangleCount * 3);
  const triBoxes = new Float64Array(triangleCount * 6);
  const order = new Uint32Array(triangleCount);
  for (let t = 0; t < triangleCount; t += 1) {
    order[t] = t;
    for (let k = 0; k < 3; k += 1) {
      const a = positions[indices[t * 3] * 3 + k];
      const b = positions[indices[t * 3 + 1] * 3 + k];
      const c = positions[indices[t * 3 + 2] * 3 + k];
      centroids[t * 3 + k] = (a + b + c) / 3;
      triBoxes[t * 6 + k] = Math.min(a, b, c);
      triBoxes[t * 6 + 3 + k] = Math.max(a, b, c);
    }
  }
  const capacity = Math.max(1, 2 * Math.ceil(triangleCount / Math.max(1, leafSize)) + 1);
  let boxes = new Float64Array(capacity * 6);
  let meta = new Uint32Array(capacity * 2);
  let nodeCount = 0;
  let depth = 0;
  const grow = () => {
    const nextBoxes = new Float64Array(boxes.length * 2);
    nextBoxes.set(boxes);
    boxes = nextBoxes;
    const nextMeta = new Uint32Array(meta.length * 2);
    nextMeta.set(meta);
    meta = nextMeta;
  };
  // Depth-first, left first, with an explicit stack of [lo, hi, parent, level].
  const stack = [[0, triangleCount, -1, 0]];
  while (stack.length > 0) {
    const [lo, hi, parent, level] = stack.pop();
    if (nodeCount * 6 >= boxes.length) grow();
    const node = nodeCount;
    nodeCount += 1;
    if (parent >= 0) meta[parent * 2] = node; // the right child of `parent` (left children follow their parent)
    depth = Math.max(depth, level);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    const cmin = [Infinity, Infinity, Infinity];
    const cmax = [-Infinity, -Infinity, -Infinity];
    for (let i = lo; i < hi; i += 1) {
      const t = order[i];
      for (let k = 0; k < 3; k += 1) {
        if (triBoxes[t * 6 + k] < min[k]) min[k] = triBoxes[t * 6 + k];
        if (triBoxes[t * 6 + 3 + k] > max[k]) max[k] = triBoxes[t * 6 + 3 + k];
        const c = centroids[t * 3 + k];
        if (c < cmin[k]) cmin[k] = c;
        if (c > cmax[k]) cmax[k] = c;
      }
    }
    for (let k = 0; k < 3; k += 1) {
      boxes[node * 6 + k] = triangleCount === 0 ? 0 : min[k];
      boxes[node * 6 + 3 + k] = triangleCount === 0 ? 0 : max[k];
    }
    const count = hi - lo;
    if (count <= leafSize) {
      meta[node * 2] = lo;
      meta[node * 2 + 1] = (count | LEAF) >>> 0;
      continue;
    }
    const spans = [0, 1, 2].map(k => cmax[k] - cmin[k]);
    const axis = spans[0] >= spans[1] && spans[0] >= spans[2] ? 0 : (spans[1] >= spans[2] ? 1 : 2);
    const mid = lo + (count >>> 1);
    select(order, centroids, axis, lo, hi, mid);
    meta[node * 2 + 1] = axis;
    // The right child is pushed first so the left one is built next, right after its parent.
    stack.push([mid, hi, node, level + 1]);
    stack.push([lo, mid, -1, level + 1]);
  }
  const tris = new Float64Array(triangleCount * 9);
  for (let i = 0; i < triangleCount; i += 1) {
    const t = order[i];
    const a = indices[t * 3] * 3;
    const b = indices[t * 3 + 1] * 3;
    const c = indices[t * 3 + 2] * 3;
    for (let k = 0; k < 3; k += 1) {
      tris[i * 9 + k] = positions[a + k];
      tris[i * 9 + 3 + k] = positions[b + k] - positions[a + k];
      tris[i * 9 + 6 + k] = positions[c + k] - positions[a + k];
    }
  }
  return {
    boxes: boxes.slice(0, nodeCount * 6), meta: meta.slice(0, nodeCount * 2), order, tris, nodeCount, triangleCount,
    depth,
  };
}

// The distance along the ray to triangle `i` of `tris` (Möller–Trumbore, both faces), or Infinity.
function hitTriangle(tris, i, ox, oy, oz, dx, dy, dz) {
  const b = i * 9;
  const e1x = tris[b + 3]; const e1y = tris[b + 4]; const e1z = tris[b + 5];
  const e2x = tris[b + 6]; const e2y = tris[b + 7]; const e2z = tris[b + 8];
  const px = dy * e2z - dz * e2y;
  const py = dz * e2x - dx * e2z;
  const pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (det > -EPSILON_DET && det < EPSILON_DET) return Infinity;
  const inv = 1 / det;
  const tx = ox - tris[b]; const ty = oy - tris[b + 1]; const tz = oz - tris[b + 2];
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return Infinity;
  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < 0 || u + v > 1) return Infinity;
  return (e2x * qx + e2y * qy + e2z * qz) * inv;
}

const safeInverse = value => 1 / (Math.abs(value) < TINY ? (value < 0 ? -TINY : TINY) : value);
const STACKS = new WeakMap();

/**
 * Trace a ray from (ox, oy, oz) along (dx, dy, dz) through the BVH and return the nearest hit with a distance in
 * (tMin, tMax): `{ t, triangle }` (the index of the triangle in the mesh), or null. With `anyHit`, the first hit found
 * (not the nearest), which is all occlusion needs.
 */
export function traceRay(bvh, ox, oy, oz, dx, dy, dz, tMin = 0, tMax = Infinity, anyHit = false) {
  const { boxes, meta, tris, order } = bvh;
  if (bvh.triangleCount === 0) return null;
  const ix = safeInverse(dx);
  const iy = safeInverse(dy);
  const iz = safeInverse(dz);
  // One stack per tree, reused: a thread traces one ray at a time.
  let stack = STACKS.get(bvh);
  if (!stack) {
    stack = new Uint32Array(bvh.depth + 2);
    STACKS.set(bvh, stack);
  }
  let sp = 0;
  let node = 0;
  let best = tMax;
  let bestTriangle = -1;
  for (;;) {
    const b = node * 6;
    let t0 = (boxes[b] - ox) * ix;
    let t1 = (boxes[b + 3] - ox) * ix;
    let near = t0 < t1 ? t0 : t1;
    let far = t0 < t1 ? t1 : t0;
    t0 = (boxes[b + 1] - oy) * iy;
    t1 = (boxes[b + 4] - oy) * iy;
    near = Math.max(near, t0 < t1 ? t0 : t1);
    far = Math.min(far, t0 < t1 ? t1 : t0);
    t0 = (boxes[b + 2] - oz) * iz;
    t1 = (boxes[b + 5] - oz) * iz;
    near = Math.max(near, t0 < t1 ? t0 : t1, tMin);
    far = Math.min(far, t0 < t1 ? t1 : t0, best);
    if (near <= far) {
      const info = meta[node * 2 + 1];
      if (info & LEAF) {
        const first = meta[node * 2];
        const count = (info & ~LEAF) >>> 0;
        for (let i = first; i < first + count; i += 1) {
          const t = hitTriangle(tris, i, ox, oy, oz, dx, dy, dz);
          if (t > tMin && t < best) {
            best = t;
            bestTriangle = order[i];
            if (anyHit) return { t, triangle: bestTriangle };
          }
        }
      } else {
        // Near child first: the left one when the ray runs up the split axis.
        const right = meta[node * 2];
        const towards = info === 0 ? dx : (info === 1 ? dy : dz);
        if (towards >= 0) {
          stack[sp] = right;
          node += 1;
        } else {
          stack[sp] = node + 1;
          node = right;
        }
        sp += 1;
        continue;
      }
    }
    if (sp === 0) break;
    sp -= 1;
    node = stack[sp];
  }
  return bestTriangle < 0 ? null : { t: best, triangle: bestTriangle };
}

/** Whether anything lies on the ray within (tMin, tMax): the test of one ambient occlusion ray. */
export function occluded(bvh, ox, oy, oz, dx, dy, dz, tMin, tMax) {
  return traceRay(bvh, ox, oy, oz, dx, dy, dz, tMin, tMax, true) !== null;
}
