// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AO_BIAS_M, AO_RAYS, aoRayLength, bakeAo, hash32, hemisphere, transferAo } from './ao.mjs';

// A flat quad from `corner` along `u` and `v`, cut into n × n cells, with its normal: { positions, normals, indices }.
function grid(corner, u, v, n, normal) {
  const positions = [];
  const normals = [];
  const indices = [];
  for (let j = 0; j <= n; j += 1) {
    for (let i = 0; i <= n; i += 1) {
      positions.push(...corner.map((c, k) => c + (u[k] * i) / n + (v[k] * j) / n));
      normals.push(...normal);
    }
  }
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = j * (n + 1) + i;
      indices.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
    }
  }
  return { positions, normals, indices };
}

function merge(meshes) {
  const positions = [];
  const normals = [];
  const indices = [];
  const ranges = [];
  for (const mesh of meshes) {
    const offset = positions.length / 3;
    ranges.push([offset, offset + mesh.positions.length / 3]);
    positions.push(...mesh.positions);
    normals.push(...mesh.normals);
    indices.push(...mesh.indices.map(i => i + offset));
  }
  return {
    positions: Float32Array.from(positions), normals: Float32Array.from(normals), indices: Uint32Array.from(indices),
    ranges,
  };
}

// A 1 m box on z = 0 … 1 (one grid per face, flat normals) under a 100 m plane at z = 1.5 that faces down.
function boxUnderPlane(n = 1) {
  return merge([
    grid([-0.5, -0.5, 1], [1, 0, 0], [0, 1, 0], n, [0, 0, 1]), // top
    grid([-0.5, -0.5, 0], [0, 1, 0], [1, 0, 0], n, [0, 0, -1]), // bottom
    grid([0.5, -0.5, 0], [0, 1, 0], [0, 0, 1], n, [1, 0, 0]), // right
    grid([-0.5, -0.5, 0], [0, 0, 1], [0, 1, 0], n, [-1, 0, 0]), // left
    grid([-0.5, 0.5, 0], [1, 0, 0], [0, 0, 1], n, [0, 1, 0]), // front
    grid([-0.5, -0.5, 0], [0, 0, 1], [1, 0, 0], n, [0, -1, 0]), // back
    grid([-50, -50, 1.5], [0, 100, 0], [100, 0, 0], n, [0, 0, -1]), // the plane
  ]);
}

describe('the ambient occlusion baked into the vertices (Modelos 3D v2)', () => {
  it('casts 96 cosine-weighted rays over the hemisphere, as long as half the fuselage diameter within 0.6–3 m', () => {
    expect(AO_RAYS).toBe(96);
    const rays = hemisphere();
    let weight = 0;
    for (let k = 0; k < AO_RAYS; k += 1) {
      const [x, y, z, w] = rays.subarray(k * 4, k * 4 + 4);
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 12);
      expect(z).toBeGreaterThan(0);
      expect(w).toBe(z);
      weight += w;
    }
    expect(weight).toBeCloseTo(48, 9);
    expect(aoRayLength(1)).toBe(0.6);
    expect(aoRayLength(3.95)).toBe(1.975);
    expect(aoRayLength(7.1)).toBe(3);
    expect(() => aoRayLength(0)).toThrow(/diameter/);
    expect([0, 1, 2, 3].map(hash32)).toEqual([0, 1753845952, 3507691905, 1408362973]);
    expect(new Set(Array.from({ length: 1000 }, (_, i) => hash32(i))).size).toBe(1000);
  });

  it('darkens a box under a plane as the rays say: the top by the share of rays the plane stops, the bottom open', async () => {
    const scene = boxUnderPlane(1);
    const rayLength = aoRayLength(2); // 1 m
    const ao = await bakeAo({ ...scene, rayLength, workers: 1 });
    // From the top face (z = 1), a ray reaches the plane 0.5 m above when 0.5 m / its cosine is shorter than 1 m.
    const rays = hemisphere();
    let blocked = 0;
    let total = 0;
    for (let k = 0; k < AO_RAYS; k += 1) {
      const z = rays[k * 4 + 2];
      total += z;
      if ((0.5 - AO_BIAS_M) / z < rayLength) blocked += z;
    }
    const expectedTop = Math.round(255 * (1 - blocked / total));
    expect(expectedTop).toBe(64);
    const [top, bottom, right, , , , plane] = scene.ranges;
    for (let v = top[0]; v < top[1]; v += 1) expect(ao[v], `top ${v}`).toBe(expectedTop);
    for (let v = bottom[0]; v < bottom[1]; v += 1) expect(ao[v], `bottom ${v}`).toBe(255);
    // The sides: the upper corners see the plane, the lower ones nothing; the far corners of the plane see nothing.
    const side = Array.from(ao.subarray(right[0], right[1]));
    expect(side.slice(0, 2).every(value => value === 255)).toBe(true);
    expect(side.slice(2).every(value => value > expectedTop && value < 255)).toBe(true);
    expect(Array.from(ao.subarray(plane[0], plane[1]))).toEqual([255, 255, 255, 255]);
    // The same mesh gives the same bytes.
    expect(Array.from(await bakeAo({ ...scene, rayLength, workers: 1 }))).toEqual(Array.from(ao));
  });

  it('gives the same bytes on one thread and on several, whatever the chunks', async () => {
    const scene = boxUnderPlane(12);
    const rayLength = aoRayLength(2);
    const one = await bakeAo({ ...scene, rayLength, workers: 1 });
    const three = await bakeAo({ ...scene, rayLength, workers: 3, chunkSize: 97, minWorkerVertices: 0 });
    expect(Buffer.from(three).equals(Buffer.from(one))).toBe(true);
    // The top of the box sees the plane everywhere alike; its sides grow lighter toward the ground.
    const [top, , right] = scene.ranges;
    expect(new Set(one.subarray(top[0], top[1]))).toEqual(new Set([64]));
    const row = z => Array.from(one.subarray(right[0], right[1])).filter((_, i) => Math.floor(i / 13) === z);
    const mean = values => values.reduce((s, v) => s + v, 0) / values.length;
    expect(mean(row(0))).toBeGreaterThan(mean(row(12)));
  }, 30000);

  it('hands L1 the occlusion of the nearest hero vertex of the same part, the normal settling ties', () => {
    // Two parts on the same spot (a wing and its flap edge), and a sheet with both faces on one position.
    const from = {
      positions: Float32Array.from([0, 0, 0, 0, 0, 0, 0.01, 0, 0, 5, 5, 5, 1, 0, 0, 1, 0, 0]),
      normals: Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1]),
      parts: Uint8Array.from([0, 3, 3, 0, 0, 0]),
      ao: Uint8Array.from([10, 20, 30, 40, 50, 60]),
    };
    const to = {
      positions: Float32Array.from([0, 0, 0, 0.004, 0, 0, 0.009, 0, 0, 4.9, 5, 5, 1, 0, 0, 1, 0, 0, 2, 2, 2]),
      normals: Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 1, 0, 0, 1]),
      parts: Uint8Array.from([0, 3, 3, 0, 0, 0, 7]),
    };
    // A part-3 vertex takes the nearest part-3 vertex even where a part-0 one lies as close; on the sheet each face
    // takes the side its normal agrees with; a part the hero lacks takes the nearest vertex of any part.
    expect(Array.from(transferAo(from, to))).toEqual([10, 20, 30, 40, 60, 50, 50]);
    expect(Array.from(transferAo({ ...from, positions: new Float32Array(0) }, to))).toEqual([255, 255, 255, 255,
      255, 255, 255]);
  });
});
