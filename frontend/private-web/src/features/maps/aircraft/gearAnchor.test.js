// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import { GEAR_TOP_INSET_M, anchorLegs, createUndersideProbe } from './gearAnchor';

// Where the app's gear meets the mesh it hangs from (Modelos 3D v2, PR 4), on a mesh of two stacked plates.
const plate = (z, half = 2) => new THREE_PARTS.Float32BufferAttribute([
  -half, -half, z, half, -half, z, half, half, z,
  -half, -half, z, half, half, z, -half, half, z,
], 3);

describe('gearAnchor', () => {
  it('answers the lowest surface straight above each point higher than its floor, or null where it misses', () => {
    const probe = createUndersideProbe([{ position: plate(3) }, { position: plate(1.5, 1) }]);
    expect(probe([{ x: 0, y: 0 }, { x: 1.5, y: 0 }, { x: 0, y: 0, above: 2 }, { x: 5, y: 0 }]))
      .toEqual([1.5, 3, 3, null]);
  });

  it('leaves out the triangles it is told to keep out', () => {
    const position = plate(1);
    const probe = createUndersideProbe([{ position, keep: vertex => vertex >= 3 }]);
    // Only the second triangle (x ≤ y) is kept.
    expect(probe([{ x: -1, y: 1 }, { x: 1, y: -1 }])).toEqual([1, null]);
  });

  it('moves each leg to its first candidate under the mesh and within its heights, its top just inside', () => {
    const probe = createUndersideProbe([{ position: plate(2, 1) }]);
    const [moved, kept] = anchorLegs([
      { kind: 'main', x: 3, y: 0, top: 1, candidates: [[3, 0], [0.5, 0]], above: 0.5, below: 4 },
      { kind: 'nose', x: 0, y: 0, top: 1, candidates: [[0, 0]], above: 0.5, below: 1.5 },
    ], probe);
    expect(moved).toEqual({ kind: 'main', x: 0.5, y: 0, top: 2 + GEAR_TOP_INSET_M, underside: 2, anchored: true });
    expect(kept).toEqual({ kind: 'nose', x: 0, y: 0, top: 1, anchored: false });
  });
});
