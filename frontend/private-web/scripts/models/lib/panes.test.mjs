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

  // PR 6: the 777's windscreen, one hole that wraps round the nose; its skin leaves other loops open.
  it('takes only the holes of a box', () => {
    const piece = plate();
    const box = { min: [1.5, 1.5, -1], max: [3.5, 3.5, 1] };
    expect(makePanes([piece], [{ ...rule, box }])[0].piece.indices).toHaveLength(12);
    expect(() => makePanes([piece], [{ ...rule, box: { min: [3.5, 3.5, -1], max: [4, 4, 1] } }])).toThrow('has 0 holes, not 1');
  });

  it('closes a hole that wraps round the nose with a strip that follows it, inside the skin and facing out', () => {
    // A tube 1 m in radius about z, its skin facing out, open between the heights 1 and 2 on its half y > 0.
    const steps = 16;
    const positions = [];
    const indices = [];
    for (const z of [0, 1, 2, 3]) {
      for (let k = 0; k < steps; k += 1) {
        positions.push(Math.cos((2 * Math.PI * k) / steps), Math.sin((2 * Math.PI * k) / steps), z);
      }
    }
    for (let row = 0; row < 3; row += 1) {
      for (let k = 0; k < steps; k += 1) {
        if (row === 1 && k < steps / 2) continue;
        const [a, b] = [row * steps + k, row * steps + ((k + 1) % steps)];
        indices.push(a, b, b + steps, a, b + steps, a + steps);
      }
    }
    const tube = { name: 'Fuselage', path: 'Fuselage', material: { name: 'frame' }, positions: Float32Array.from(positions),
      indices: Uint32Array.from(indices) };
    const band = { ...rule, band: true, insetM: 0.03, box: { min: [-2, -0.1, 0.9], max: [2, 2, 2.1] } };
    const [{ piece }] = makePanes([tube], [band]);
    let area = 0;
    for (let i = 0; i < piece.indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map(k => [...piece.positions.slice(3 * piece.indices[i + k], 3 * piece.indices[i + k] + 3)]);
      const [u, v] = [b, c].map(p => p.map((value, k) => value - a[k]));
      const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const middle = [0, 1, 2].map(k => (a[k] + b[k] + c[k]) / 3);
      expect(normal[0] * middle[0] + normal[1] * middle[1]).toBeGreaterThan(0);
      // On the skin, not across the inside: a fan about the middle would pass by the axis.
      expect(Math.hypot(middle[0], middle[1])).toBeGreaterThan(0.9);
      area += Math.hypot(...normal) / 2;
    }
    expect(area).toBeGreaterThan(0.9 * Math.PI);
    for (let i = 0; i < piece.positions.length; i += 3) {
      expect(Math.hypot(piece.positions[i], piece.positions[i + 1])).toBeCloseTo(0.97, 1);
      expect(Math.hypot(piece.positions[i], piece.positions[i + 1])).toBeLessThan(0.985);
    }
  });
});
