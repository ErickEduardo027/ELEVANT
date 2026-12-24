// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SURFACE, createPiece } from './model.mjs';
import { checkPoses, distanceToLine, heightField, outsideBox } from './poses.mjs';

// The pose checks of the build: the gear inside the airframe with the gear up, the flaps near their hinge with full
// flap, every part near its box at rest at every sample.

function box(name, [x0, y0, z0], [x1, y1, z1], fields = {}) {
  return createPiece({
    name, path: name, positions: [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0,
      y1, z1],
    indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7],
    ...fields,
  });
}

// An airframe: a fuselage and a wing; the right main gear hangs from a trunnion in the wing and folds inward, 90°
// about the aircraft's long axis, into the fuselage; its door hangs on the leg and folds with it.
const trunnion = [2.7, -1, -1.6];
const legSwing = { op: 'rotate', pivot: trunnion, axis: [0, 1, 0], keys: [[0, 90], [1, 0]] };
function aircraft({ legKeys = legSwing.keys } = {}) {
  const leg = { ...legSwing, keys: legKeys };
  const parts = [
    { id: 1, name: 'Leg', kind: 'gear-leg', driver: 'gear', chain: [leg] },
    { id: 2, name: 'LegDoor', kind: 'gear-door', driver: 'gear',
      chain: [{ op: 'rotate', pivot: [3, -1, -3], axis: [0, 0, 1], keys: [[0, 0], [0.5, 30], [1, 0]] }, leg] },
  ];
  const pieces = [
    box('Fuselage', [-2, -20, -2], [2, 20, 2]),
    box('Wing', [-15, -4, -1.8], [15, 2, -1.4]),
    box('Leg', [2.5, -1.2, -4], [2.9, -0.8, -1.6], { part: 1 }),
    box('LegDoor', [2.95, -1.3, -3.5], [3.0, -0.7, -2], { part: 2 }),
  ];
  return { pieces, parts };
}

describe('the geometry of the checks', () => {
  it('measures a point against a box and a line', () => {
    const b = { min: [0, 0, 0], max: [1, 1, 1] };
    expect(outsideBox([0.5, 0.5, 0.5], b)).toBe(0);
    expect(outsideBox([4, 5, 0.5], b)).toBeCloseTo(5, 12);
    expect(distanceToLine([3, 4, 9], [0, 0, 1], [0, 0, 1])).toBeCloseTo(5, 12);
  });

  it('closes over a hole in the underside, not over the open sky', () => {
    // A belly with a slot 1 m wide (a wheel well whose skin is the tyre) under a roof.
    const pieces = [box('BellyAft', [-2, -20, -2], [2, -0.5, -1.8]), box('BellyFwd', [-2, 0.5, -2], [2, 20, -1.8]),
      box('Roof', [-2, -20, 1.8], [2, 20, 2])];
    const [low, high] = heightField(pieces).span(0, 0, 0);
    expect(low).toBeCloseTo(-2, 6);
    expect(high).toBeCloseTo(2, 6);
    expect(heightField(pieces, { fillM: 0 }).span(0, 0, 0)[0]).toBeCloseTo(1.8, 6);
    // The outline stays: half a metre beyond the side there is no airframe; a cell beyond it, within reach, there is.
    expect(heightField(pieces).span(2.5, 0, 0)).toBeNull();
    expect(heightField(pieces).span(2.1, 0, 1)[0]).toBeCloseTo(-2, 6);
    expect(heightField(pieces).span(6, 0, 1)).toBeNull();
  });
});

describe('checkPoses', () => {
  it('passes a gear that folds into the airframe and a door that travels with its leg', () => {
    const { pieces, parts } = aircraft();
    expect(checkPoses(pieces, parts)).toEqual({ errors: [], checked: { gearPieces: 2, flaps: 0, parts: 2 } });
  });

  it('stops a gear that stays down with the gear up', () => {
    const { pieces, parts } = aircraft({ legKeys: [[0, 2], [1, 0]] });
    const { errors } = checkPoses(pieces, parts);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(/^gear up: part 1 «Leg» \(gear-leg\) sticks out of the fuselage, wings and nacelles by up to 2\.\d\d m \(\d+ vertices; worst at x .*\)$/);
  });

  it('stops a rigid gear piece below the airframe, and lets a tyre that closes its own well pass', () => {
    const rigid = box('Strut', [2.5, -1.2, -4], [2.9, -0.8, -1.6], { surface: SURFACE.gear });
    expect(checkPoses([...aircraft().pieces, rigid], aircraft().parts).errors).toEqual([
      expect.stringMatching(/^gear up: rigid gear piece «Strut» sticks out .* by up to 2\.\d\d m/),
    ]);
    // A gear that never retracts (a helicopter's skids, recipe.poses.fixedGear) has no gear-up pose.
    expect(checkPoses([...aircraft().pieces, rigid], aircraft().parts, { fixedGear: true }).errors).toEqual([]);
    // The tyre rises 1 m into a slot of the belly 1.4 m wide, whose rim is beyond its reach: its lowest point, 2 m
    // down, is the belly's.
    const tyre = box('Tyre', [-0.4, -0.4, -3], [0.4, 0.4, -2.2], { part: 1 });
    const pieces = [box('BellyAft', [-2, -20, -2], [2, -0.7, -1.8]), box('BellyFwd', [-2, 0.7, -2], [2, 20, -1.8]),
      box('Roof', [-2, -20, 1.8], [2, 20, 2]), tyre];
    const rises = metres => [{ id: 1, name: 'Tyre', kind: 'wheel', driver: 'gear',
      chain: [{ op: 'translate', axis: [0, 0, 1], keys: [[0, metres], [1, 0]] }] }];
    expect(checkPoses(pieces, rises(1)).errors).toEqual([]);
    expect(checkPoses(pieces, rises(0.2)).errors)
      .toEqual([expect.stringMatching(/^gear up: part 1 «Tyre» \(wheel\) sticks out .* by up to 0\.65 m/)]);
  });

  it('keeps a flap within 0.3 m of its stowed hinge line at full flap', () => {
    const hinge = { op: 'rotate', pivot: [0, -2, -1.4], axis: [1, 0, 0], keys: [[0, 0], [1, -40]] };
    const flap = box('Flap', [-6, -4, -1.5], [-2, -2.05, -1.4], { part: 1 });
    const fowler = [{ op: 'translate', axis: [0, -1, 0], keys: [[0, 0], [1, 0.25]] }, hinge];
    const ok = checkPoses([flap], [{ id: 1, name: 'Flap', kind: 'flap', driver: 'flap', chain: fowler }]);
    expect(ok.errors).toEqual([]);
    expect(ok.checked.flaps).toBe(1);
    const far = [{ ...fowler[0], keys: [[0, 0], [1, 0.5]] }, hinge];
    expect(checkPoses([flap], [{ id: 1, name: 'Flap', kind: 'flap', driver: 'flap', chain: far }]).errors).toEqual([
      'full flap: part 1 «Flap» (flap) ends 0.50 m farther from its hinge line than at rest (0.05 m → 0.55 m; '
        + 'at most 0.3 m)',
    ]);
  });

  it('measures the aft segment of a double-slotted flap from its own hinge, where the main flap carries it', () => {
    const main = [{ op: 'translate', axis: [0, -1, 0], keys: [[0, 0], [1, 0.25]] },
      { op: 'rotate', pivot: [0, -2, -1.4], axis: [1, 0, 0], keys: [[0, 0], [1, -40]] }];
    const aft = slide => [{ op: 'translate', axis: [0, -1, 0], keys: [[0, 0], [1, slide]] },
      { op: 'rotate', pivot: [0, -4, -1.45], axis: [1, 0, 0], keys: [[0, 0], [1, -20]] }, ...main];
    const pieces = [box('Flap', [-6, -4, -1.5], [-2, -2.05, -1.4], { part: 1 }),
      box('AftFlap', [-6, -4.6, -1.5], [-2, -4.05, -1.4], { part: 2 })];
    const parts = slide => [{ id: 1, name: 'Flap', kind: 'flap', driver: 'flap', chain: main },
      { id: 2, name: 'AftFlap', kind: 'flap', driver: 'flap', chain: aft(slide) }];
    // From the main hinge, stowed, the aft segment would end 0.32 m farther: its own slide and the main flap's.
    expect(checkPoses(pieces, parts(0.1))).toEqual({ errors: [], checked: { gearPieces: 0, flaps: 2, parts: 2 } });
    expect(checkPoses(pieces, parts(0.5)).errors).toEqual([
      'full flap: part 2 «AftFlap» (flap) ends 0.48 m farther from its hinge line than at rest (0.07 m → 0.55 m; '
        + 'at most 0.3 m)',
    ]);
  });

  it('stops a part that leaves its box at rest by more than 1.2 times its size: a wrong pivot, a fan off its axis', () => {
    const door = box('Door', [0, 0, 0], [1, 0.1, 1], { part: 1 });
    const swung = pivot => [{ id: 1, name: 'Door', kind: 'other', driver: 'spoiler',
      chain: [{ op: 'rotate', pivot, axis: [0, 0, 1], keys: [[0, 0], [1, 120]] }] }];
    expect(checkPoses([door], swung([0, 0, 0])).errors).toEqual([]);
    expect(checkPoses([door], swung([12, 0, 0])).errors).toEqual([
      expect.stringMatching(/^at spoiler 1\.000: part 1 «Door» \(other\) leaves its box at rest by 1\d\.\d\d m \(at most 1\.\d\d m/),
    ]);
    const fan = box('Fan', [-1, 0, -1], [1, 0.2, 1], { part: 1 });
    const spinning = pivot => [{ id: 1, name: 'Fan', kind: 'fan', driver: 'spin', pivot, axis: [0, 1, 0], blades: 18 }];
    expect(checkPoses([fan], spinning([0, 0.1, 0])).errors).toEqual([]);
    expect(checkPoses([fan], spinning([5, 0.1, 0])).errors).toEqual([
      expect.stringMatching(/^at 180° of a turn: part 1 «Fan» \(fan\) leaves its box at rest by/),
    ]);
  });
});
