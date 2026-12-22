import { describe, expect, it } from 'vitest';
import { makePanes, openLoops } from './panes.mjs';

// A 4 × 4 m plate facing up (z), in 1 m squares, without its squares (1, 0) and (2, 2).
function plate() {
  const positions = [];
  const indices = [];
  for (let y = 0; y <= 4; y += 1) for (let x = 0; x <= 4; x += 1) positions.push(x, y, 0);
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      if ((x === 1 && y === 0) || (x === 2 && y === 2)) continue;
      const a = y * 5 + x;
      indices.push(a, a + 1, a + 6, a, a + 6, a + 5);
    }
  }
  return { name: 'Fuselage', path: 'Fuselage', material: { name: 'frame' }, positions: Float32Array.from(positions),
    indices: Uint32Array.from(indices) };
}
const closed = () => {
  const piece = plate();
  // The square (1, 0) is on the plate's edge, a notch and no hole: it is filled in.
  return { ...piece, indices: Uint32Array.from([...piece.indices, 1, 2, 7, 1, 7, 6]) };
};
const rule = { object: 'Fuselage', material: 'frame', count: 1, name: 'cockpit.windshield', note: 'x' };

describe('panes', () => {
  it('finds a piece\'s outline and its holes', () => {
    expect(openLoops(closed()).map(loop => loop.length).sort((a, b) => a - b)).toEqual([4, 16]);
  });

  it('closes a hole with triangles that face as the skin does and cover it', () => {
    const [{ of, piece }] = makePanes([closed()], [rule]);
    expect(of).toBe(0);
    expect(piece).toMatchObject({ name: 'cockpit.windshield', material: { name: 'cockpit.windshield' }, locked: true });
    let area = 0;
    for (let i = 0; i < piece.indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map(k => [...piece.positions.slice(3 * piece.indices[i + k], 3 * piece.indices[i + k] + 3)]);
      const twice = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      expect(twice).toBeGreaterThan(0);
      area += twice / 2;
    }
    expect(area).toBeCloseTo(1, 5);
  });

  it('stops when the piece or its number of holes is not the recipe\'s', () => {
    expect(() => makePanes([closed()], [{ ...rule, material: 'other' }])).toThrow('no piece Fuselage of other');
    expect(() => makePanes([closed()], [{ ...rule, count: 6 }])).toThrow('has 1 holes, not 6');
    expect(makePanes([closed()])).toEqual([]);
  });
});
