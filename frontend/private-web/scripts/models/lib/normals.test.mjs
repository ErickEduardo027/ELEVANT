// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { smoothNormals } from './normals.mjs';

// A cube of side 2 at the origin: 8 corners, 12 outward triangles.
const CUBE = {
  positions: Float32Array.from([-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1]),
  indices: Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7]),
};

// A tube along y with `segments` sides and `rings` rings, radius 1, outward.
function tube(segments, rings) {
  const positions = [];
  const indices = [];
  for (let r = 0; r <= rings; r += 1) {
    for (let s = 0; s < segments; s += 1) {
      const a = (2 * Math.PI * s) / segments;
      positions.push(Math.cos(a), r, Math.sin(a));
    }
  }
  for (let r = 0; r < rings; r += 1) {
    for (let s = 0; s < segments; s += 1) {
      const a = r * segments + s;
      const b = r * segments + ((s + 1) % segments);
      indices.push(a, a + segments, b, b, a + segments, b + segments);
    }
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

const unitLength = nor => {
  for (let i = 0; i < nor.length; i += 3) expect(Math.hypot(nor[i], nor[i + 1], nor[i + 2])).toBeCloseTo(1, 5);
};

describe('normals by smoothing groups (Modelos 3D v2)', () => {
  it('splits a cube at its edges and keeps one normal per face', () => {
    for (const crease of [0, 35, 61]) {
      const { pos, nor, tri } = smoothNormals(CUBE.positions, CUBE.indices, crease);
      expect(pos.length / 3, `crease ${crease}`).toBe(24);
      expect(tri.length).toBe(36);
      unitLength(nor);
      for (let i = 0; i < nor.length; i += 3) {
        const n = [nor[i], nor[i + 1], nor[i + 2]];
        expect(n.filter(value => Math.abs(value) > 0.999).length).toBe(1);
        // Outward: the normal points the way of the corner on its axis.
        const axis = n.findIndex(value => Math.abs(value) > 0.999);
        expect(Math.sign(n[axis])).toBe(Math.sign(pos[i + axis]));
      }
    }
    // Past 90°, every edge is smooth: one vertex per corner, along the diagonal.
    const round = smoothNormals(CUBE.positions, CUBE.indices, 100);
    expect(round.pos.length / 3).toBe(8);
    for (let i = 0; i < 24; i += 3) {
      for (let k = 0; k < 3; k += 1) expect(round.nor[i + k]).toBeCloseTo(Math.sign(round.pos[i + k]) / Math.sqrt(3), 6);
    }
  });

  it('splits a tube only where its sides turn more than the crease', () => {
    const eight = tube(8, 3); // 45° between sides
    expect(smoothNormals(eight.positions, eight.indices, 50).pos.length / 3).toBe(32);
    expect(smoothNormals(eight.positions, eight.indices, 30).pos.length / 3).toBe(64);
    const smooth = smoothNormals(eight.positions, eight.indices, 50);
    for (let i = 0; i < smooth.pos.length; i += 3) {
      // Every normal points out from the axis, flat in y.
      expect(smooth.nor[i + 1]).toBeCloseTo(0, 6);
      expect(smooth.nor[i] * smooth.pos[i] + smooth.nor[i + 2] * smooth.pos[i + 2]).toBeCloseTo(1, 6);
    }
  });

  it('weights the faces by their angle at the vertex, welds 0.01 mm and drops what collapses', () => {
    // Two faces on the edge 0–2: +z with a 90° corner at the origin, and one tilted 45° with a 54.7° corner there.
    const positions = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, -1, 1, 1, 0.000001, 0, 0]);
    const indices = Uint32Array.from([0, 1, 2, 0, 2, 3, 0, 4, 1]);
    const { pos, nor, tri } = smoothNormals(positions, indices, 100);
    // Vertex 4 welds onto vertex 0 and its triangle collapses.
    expect(tri.length).toBe(6);
    expect(pos.length / 3).toBe(4);
    const origin = [0, 1, 2, 3].find(v => pos[v * 3] === 0 && pos[v * 3 + 1] === 0 && pos[v * 3 + 2] === 0);
    const tilt = Math.acos(1 / Math.sqrt(3));
    const sum = [tilt / Math.SQRT2, 0, Math.PI / 2 + tilt / Math.SQRT2];
    const length = Math.hypot(...sum);
    sum.forEach((value, k) => expect(nor[origin * 3 + k]).toBeCloseTo(value / length, 6));
  });

  it('drops the faces without an area, so no vertex is left without a normal', () => {
    // A triangle and a sliver on a line through two of its corners and a third point.
    const positions = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0]);
    const { pos, nor, tri } = smoothNormals(positions, Uint32Array.from([0, 1, 2, 0, 1, 3]), 35);
    expect(tri.length).toBe(3);
    expect(pos.length / 3).toBe(3);
    unitLength(nor);
  });

  it('gives the same arrays for the same mesh', () => {
    const mesh = tube(24, 6);
    const a = smoothNormals(mesh.positions, mesh.indices, 35);
    const b = smoothNormals(mesh.positions, mesh.indices, 35);
    expect(Array.from(a.pos)).toEqual(Array.from(b.pos));
    expect(Array.from(a.nor)).toEqual(Array.from(b.nor));
    expect(Array.from(a.tri)).toEqual(Array.from(b.tri));
  });
});
