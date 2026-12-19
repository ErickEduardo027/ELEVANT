// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createPiece } from './model.mjs';
import { pieceVisibility } from './visibility.mjs';

// A box from min to max, outward.
function box(name, [x0, y0, z0], [x1, y1, z1]) {
  return createPiece({
    name,
    positions: [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1],
    indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7],
  });
}

// An open tube along y about (x, z), no caps.
function tube(name, { x, z, radius, y0, y1, segments = 24 }) {
  const positions = [];
  const indices = [];
  for (const y of [y0, y1]) {
    for (let s = 0; s < segments; s += 1) {
      const a = (2 * Math.PI * s) / segments;
      positions.push(x + radius * Math.cos(a), y, z + radius * Math.sin(a));
    }
  }
  for (let s = 0; s < segments; s += 1) {
    const n = (s + 1) % segments;
    indices.push(s, s + segments, n, n, s + segments, n + segments);
  }
  return createPiece({ name, positions, indices });
}

// A disc across y (a fan) about (x, y, z).
function disc(name, { x, y, z, radius, segments = 24 }) {
  const positions = [x, y, z];
  const indices = [];
  for (let s = 0; s < segments; s += 1) {
    const a = (2 * Math.PI * s) / segments;
    positions.push(x + radius * Math.cos(a), y, z + radius * Math.sin(a));
    indices.push(0, 1 + s, 1 + ((s + 1) % segments));
  }
  return createPiece({ name, positions, indices });
}

const scene = () => [
  box('hull', [-5, -10, -2], [5, 10, 2]),
  box('cabin wall', [-4, -8, -1.5], [4, 8, 1.5]),
  tube('nacelle', { x: 8, z: 0, radius: 1, y0: -2, y1: 2 }),
  disc('fan', { x: 8, y: 0, z: 0, radius: 0.9 }),
  { ...box('dropped', [20, 0, 0], [21, 1, 1]), keep: false, reason: 'test' },
  box('aerial', [0, 0, 2], [0.05, 0.3, 2.4]),
];

describe('what of a model is seen from outside (Modelos 3D v2)', () => {
  it('finds the pieces no ray leaves, and keeps those seen through an opening', () => {
    const seen = pieceVisibility(scene());
    expect(seen.map(entry => entry?.hidden ?? null)).toEqual([false, true, false, false, null, false]);
    const [hull, wall, nacelle, fan] = seen;
    expect(wall.escapes).toBe(0);
    expect(wall.sampled).toBe(12);
    expect(wall.rays).toBe(12 * 2 * 32);
    // The hull's outer side is open (but where the nacelle and the aerial stand), its inner side closed.
    expect(hull.escapes).toBeGreaterThan(hull.rays / 3);
    expect(hull.escapes).toBeLessThanOrEqual(hull.rays / 2);
    expect(nacelle.escapes).toBeGreaterThan(0);
    expect(fan.escapes).toBeGreaterThan(0);
    expect(fan.escapes).toBeLessThan(fan.rays / 2);
  });

  it('samples at most so many triangles and gives the same counts every time', () => {
    const a = pieceVisibility(scene(), { samples: 5, rays: 16 });
    const b = pieceVisibility(scene(), { samples: 5, rays: 16 });
    expect(a).toEqual(b);
    expect(a[0]).toMatchObject({ triangles: 12, sampled: 5, rays: 5 * 2 * 16 });
    expect(pieceVisibility([])).toEqual([]);
    expect(pieceVisibility([{ ...box('gone', [0, 0, 0], [1, 1, 1]), keep: false }])).toEqual([null]);
  });
});
