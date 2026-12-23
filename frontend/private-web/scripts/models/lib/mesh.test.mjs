import { describe, expect, it } from 'vitest';
import { weldPositions } from './mesh.mjs';

describe('aircraft model geometry (mesh.mjs)', () => {
  it('welds the corners that share a position and drops the triangles that collapse', () => {
    // Two triangles of a unit square with their own corners, a fifth of a tenth of a millimetre apart, and a sliver.
    const pos = Float64Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0.00002, 1, 1, 0, 0, 1, 0]);
    const welded = weldPositions(pos, Uint32Array.from([0, 1, 2, 3, 4, 5, 0, 3, 1]));
    expect(welded.pos.length / 3).toBe(4);
    expect(Array.from(welded.tri)).toEqual([0, 1, 2, 0, 2, 3]);
  });
});
