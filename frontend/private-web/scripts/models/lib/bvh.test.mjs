// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildBvh, occluded, traceRay } from './bvh.mjs';

// A small deterministic generator, so the scenes are the same on every run.
function generator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// `count` random triangles in a 10 m cube.
function soup(count, seed = 7) {
  const random = generator(seed);
  const positions = new Float32Array(count * 9);
  for (let i = 0; i < count; i += 1) {
    const base = [random() * 10, random() * 10, random() * 10];
    for (let c = 0; c < 3; c += 1) {
      for (let k = 0; k < 3; k += 1) positions[i * 9 + c * 3 + k] = base[k] + (random() - 0.5) * 1.5;
    }
  }
  return { positions, indices: Uint32Array.from({ length: count * 3 }, (_, i) => i) };
}

// The nearest hit by testing every triangle.
function bruteForce({ positions, indices }, o, d, tMin, tMax) {
  let best = null;
  for (let t = 0; t < indices.length / 3; t += 1) {
    const [a, b, c] = [0, 1, 2].map(k => [0, 1, 2].map(j => positions[indices[t * 3 + k] * 3 + j]));
    const e1 = b.map((v, j) => v - a[j]);
    const e2 = c.map((v, j) => v - a[j]);
    const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
    if (Math.abs(det) < 1e-14) continue;
    const s = o.map((v, j) => v - a[j]);
    const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det;
    if (u < 0 || u > 1) continue;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
    if (v < 0 || u + v > 1) continue;
    const dist = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
    if (dist > tMin && dist < tMax && (!best || dist < best.t)) best = { t: dist, triangle: t };
  }
  return best;
}

describe('the BVH of the baked occlusion (Modelos 3D v2)', () => {
  it('finds the same nearest hit as testing every triangle', () => {
    const mesh = soup(600);
    const bvh = buildBvh(mesh.positions, mesh.indices);
    expect(bvh.triangleCount).toBe(600);
    const random = generator(11);
    let hits = 0;
    for (let i = 0; i < 400; i += 1) {
      const o = [random() * 12 - 1, random() * 12 - 1, random() * 12 - 1];
      const d = [random() - 0.5, random() - 0.5, random() - 0.5];
      const length = Math.hypot(...d);
      const dir = d.map(v => v / length);
      const tMax = i % 2 === 0 ? Infinity : 3;
      const expected = bruteForce(mesh, o, dir, 0, tMax);
      const got = traceRay(bvh, ...o, ...dir, 0, tMax);
      if (expected) {
        hits += 1;
        expect(got?.triangle, `ray ${i}`).toBe(expected.triangle);
        expect(got.t).toBeCloseTo(expected.t, 9);
      } else expect(got, `ray ${i}`).toBeNull();
      expect(occluded(bvh, ...o, ...dir, 0, tMax)).toBe(expected !== null);
    }
    expect(hits).toBeGreaterThan(50);
  });

  it('splits at the median with stable ties, so the same mesh always gives the same tree', () => {
    const mesh = soup(1000, 3);
    const a = buildBvh(mesh.positions, mesh.indices);
    const b = buildBvh(mesh.positions, mesh.indices);
    expect(Array.from(a.order)).toEqual(Array.from(b.order));
    expect(Array.from(a.meta)).toEqual(Array.from(b.meta));
    expect(Array.from(a.boxes)).toEqual(Array.from(b.boxes));
    // Every centroid on one point: the ties keep the index order and the tree stays balanced.
    const flat = new Float32Array(64 * 9).fill(1);
    for (let i = 0; i < 64; i += 1) flat.set([0, 0, 0, 1, 0, 0, 0, 1, 0], i * 9);
    const tied = buildBvh(flat, Uint32Array.from({ length: 64 * 3 }, (_, i) => i));
    expect(Array.from(tied.order)).toEqual(Array.from({ length: 64 }, (_, i) => i));
    expect(tied.depth).toBe(4);
    expect(tied.nodeCount).toBe(31);
  });

  it('sees both faces, honours tMin and tMax and handles axis-aligned rays', () => {
    // One triangle in the plane z = 1 facing up.
    const positions = Float32Array.from([-1, -1, 1, 1, -1, 1, 0, 1, 1]);
    const bvh = buildBvh(positions, Uint32Array.from([0, 1, 2]));
    expect(traceRay(bvh, 0, 0, 0, 0, 0, 1)).toEqual({ t: 1, triangle: 0 });
    expect(traceRay(bvh, 0, 0, 2, 0, 0, -1)).toEqual({ t: 1, triangle: 0 });
    expect(traceRay(bvh, 0, 0, 0, 0, 0, 1, 0, 0.99)).toBeNull();
    expect(traceRay(bvh, 0, 0, 0, 0, 0, 1, 1.01)).toBeNull();
    expect(traceRay(bvh, 0, 0, 0, 0, 0, -1)).toBeNull();
    expect(traceRay(bvh, 0, -5, 1, 0, 1, 0)).toBeNull(); // in the triangle's plane
    expect(buildBvh(new Float32Array(0), new Uint32Array(0)).triangleCount).toBe(0);
    expect(traceRay(buildBvh(new Float32Array(0), new Uint32Array(0)), 0, 0, 0, 0, 0, 1)).toBeNull();
  });
});
