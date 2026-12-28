import { describe, expect, it } from 'vitest';
import { classesNear, nearestOnTriangle, surfaceNear, valuesNear } from './surface-near.mjs';

// A square of skin (class 0, open) 4 m a side with a dark joint (class 7, shut) 5 cm wide across its middle, facing up.
function panel() {
  const positions = [];
  const indices = [];
  const classes = [];
  const quad = (y0, y1, kind) => {
    const at = positions.length / 3;
    positions.push(0, y0, 0, 4, y0, 0, 4, y1, 0, 0, y1, 0);
    classes.push(kind, kind, kind, kind);
    indices.push(at, at + 1, at + 2, at, at + 2, at + 3);
  };
  quad(0, 1.975, 0);
  quad(1.975, 2.025, 7);
  quad(2.025, 4, 0);
  return { mesh: { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }, classes };
}

describe('nearestOnTriangle', () => {
  const [a, b, c] = [[0, 0, 0], [2, 0, 0], [0, 2, 0]];
  it('finds the point inside, on an edge and at a corner', () => {
    expect(nearestOnTriangle([0.5, 0.5, 3], a, b, c)).toEqual([9, 0.25, 0.25]);
    expect(nearestOnTriangle([1, -1, 0], a, b, c)).toEqual([1, 0.5, 0]);
    expect(nearestOnTriangle([-3, -4, 0], a, b, c)).toEqual([25, 0, 0]);
    expect(nearestOnTriangle([2, 2, 0], a, b, c)).toEqual([2, 0.5, 0.5]);
  });
});

describe('what a simplified triangle shows (27 December 2026)', () => {
  const { mesh, classes } = panel();
  const near = surfaceNear(mesh);
  // Its three corners lie on the edge of the joint and of the panel; the triangle itself covers skin.
  const large = [[0, 2.025, 0.01], [4, 2.025, 0.01], [2, 4, 0.01]];

  it('is the skin it covers, not the joint its corners touch', () => {
    const classAt = classesNear(near, v => classes[v]);
    expect(classAt(...large)).toBe(0);
    expect(classAt([1, 1.98, 0], [2, 1.98, 0], [1.5, 2.02, 0])).toBe(7);
  });

  it('has no answer from a surface that faces the other way or is far', () => {
    const classAt = classesNear(near, v => classes[v]);
    expect(classAt(large[0], large[2], large[1])).toBeNull();
    expect(classAt([0, 0, 2], [1, 0, 2], [0, 1, 2])).toBeNull();
    expect(classAt([0, 0, 0], [1, 0, 0], [2, 0, 0])).toBeNull();
  });

  it('takes the occlusion of the skin under it, and keeps what it had where nothing is near', () => {
    const positions = Float32Array.from([...large.flat(), 0, 0, 9, 1, 0, 9, 0, 1, 9]);
    const values = valuesNear(near, v => (classes[v] === 7 ? 0 : 200), { positions, indices: Uint32Array.from([0, 1, 2, 3, 4, 5]) },
      Uint8Array.from([0, 0, 0, 11, 12, 13]));
    expect([...values]).toEqual([200, 200, 200, 11, 12, 13]);
  });
});
