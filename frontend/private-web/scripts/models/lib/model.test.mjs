// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  FRAMES, SURFACE, ZONE, acToApp, acToFg, animationErrors, assertPiece, createAnimation, createPiece, dropPiece,
  fgToApp, isUnder, keepPiece, pieceErrors, piecesBounds, sweptBounds, transformPositions, triangleCount,
} from './model.mjs';

const det = ([[a, b, c], [d, e, f], [g, h, k]]) => a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g);
const apply = (rows, v) => rows.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);

const quad = (fields = {}) => createPiece({
  name: 'skin', path: 'body/skin', source: 'Models/test.ac', positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
  indices: [0, 1, 2, 0, 2, 3], ...fields,
});

describe('the common format of the model pipeline v2', () => {
  it('turns AC3D, FlightGear and app frames into each other with proper rotations', () => {
    for (const rows of Object.values(FRAMES)) expect(det(rows)).toBe(1);
    // FlightGear: x aft, y right, z up. The app: x right, y toward the nose, z up.
    expect(fgToApp([1, 0, 0])).toEqual([0, -1, 0]);
    expect(fgToApp([0, 1, 0])).toEqual([1, 0, 0]);
    expect(fgToApp([0, 0, 1])).toEqual([0, 0, 1]);
    // AC3D is y up; FlightGear's x is AC3D's x.
    expect(acToFg([1, 2, 3])).toEqual([1, -3, 2]);
    // Both steps make the AC3D → app turn, and the function agrees with its rows.
    for (const v of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.5, -2, 3]]) {
      expect(acToApp(v)).toEqual(fgToApp(acToFg(v)));
      expect(apply(FRAMES.acToApp, v)).toEqual(acToApp(v));
      expect(apply(FRAMES.acToFg, v)).toEqual(acToFg(v));
      expect(apply(FRAMES.fgToApp, v)).toEqual(fgToApp(v));
    }
    expect(Array.from(transformPositions(Float64Array.from([1, 2, 3, -1, 0, 0]), FRAMES.acToApp)))
      .toEqual([-3, -1, 2, 0, 1, 0]);
  });

  it('builds a piece with its defaults and typed arrays', () => {
    const piece = quad();
    expect(piece).toMatchObject({
      name: 'skin', path: 'body/skin', hidden: false, surface: SURFACE.paint, zone: ZONE.auto, part: 0, keep: true,
      material: { name: '', rgb: [1, 1, 1], transparency: 0 },
    });
    expect(piece.positions).toBeInstanceOf(Float32Array);
    expect(piece.indices).toBeInstanceOf(Uint32Array);
    expect(piece).not.toHaveProperty('reason');
    expect(createPiece({ name: 'n', positions: [], indices: [] }).path).toBe('n');
    expect(triangleCount([piece, piece])).toBe(4);
    expect(piecesBounds([piece])).toEqual({ min: [0, 0, 0], max: [1, 1, 0] });
  });

  it('names every fault of a piece', () => {
    expect(pieceErrors(quad())).toEqual([]);
    expect(() => quad({ indices: [0, 1, 4] })).toThrow(/body\/skin: indices points past the 4 vertices/);
    expect(() => quad({ surface: 9 })).toThrow(/surface 9 is not a SURFACE code/);
    expect(() => quad({ zone: 11 })).toThrow(/zone 11/);
    expect(() => quad({ part: 64 })).toThrow(/part 64 is not 0–63/);
    expect(() => quad({ material: { transparency: 1.5 } })).toThrow(/transparency/);
    expect(() => quad({ positions: [0, 0, Number.NaN], indices: [] })).toThrow(/not finite/);
    expect(() => quad({ keep: false })).toThrow(/a dropped piece has no reason/);
    const broken = { ...quad(), positions: [0, 0, 0], hidden: 'no' };
    expect(pieceErrors(broken)).toEqual(['positions is not a Float32Array of x, y, z', 'hidden is not a boolean']);
    expect(() => assertPiece(broken)).toThrow(/^piece body\/skin: /);
  });

  it('drops and keeps a piece without touching the original', () => {
    const piece = quad();
    const dropped = dropPiece(piece, 'name:halo');
    expect(dropped).toMatchObject({ keep: false, reason: 'name:halo' });
    expect(piece.keep).toBe(true);
    expect(pieceErrors(dropped)).toEqual([]);
    const kept = keepPiece(dropped);
    expect(kept.keep).toBe(true);
    expect(kept).not.toHaveProperty('reason');
  });

  it('finds the pieces an animation of a group object moves', () => {
    const wheel = quad({ name: 'wheel', path: 'gear/leg/wheel' });
    expect(isUnder(wheel, 'leg')).toBe(true);
    expect(isUnder(wheel, 'wheel')).toBe(true);
    expect(isUnder(wheel, 'le')).toBe(false);
  });

  it('builds an animation with FlightGear defaults and checks it', () => {
    const animation = createAnimation({ type: 'rotate', objects: ['Rudder'], property: 'surface-positions/rudder-pos-norm',
      center: [0, -15, 6], axis: [0, 0, 1], xml: 'Models/fuselage.xml', order: 3 });
    expect(animation).toEqual({
      type: 'rotate', objects: ['Rudder'], property: 'surface-positions/rudder-pos-norm', factor: 1, offset: 0, min: null,
      max: null, table: null, center: [0, -15, 6], axis: [0, 0, 1], xml: 'Models/fuselage.xml', order: 3,
    });
    expect(() => createAnimation({ type: 'rotate', axis: [0, 0, 2], xml: 'a.xml' })).toThrow(/axis is not a unit vector/);
    expect(animationErrors({ ...animation, table: [[0, 1, 2]], order: -1 }))
      .toEqual(['table is not a list of [input, output]', 'order is not a position']);
  });
});

describe('the bounds with the disc a main rotor sweeps (sweptBounds)', () => {
  it('reaches the rotor\'s radius all around its pivot, and is piecesBounds without a rotor', () => {
    const body = createPiece({ name: 'body', positions: [-1, -6, 0, 1, 2, 0, 0, 0, 2], indices: [0, 1, 2] });
    // Three blades 5 m long about (0, -1, 2), one of them forward: at rest they reach neither the span nor the nose.
    const blades = createPiece({ name: 'blades', part: 1,
      positions: [0, 4, 2, -4.33, -3.5, 2, 4.33, -3.5, 2], indices: [0, 1, 2] });
    const rotor = { id: 1, driver: 'spin', kind: 'rotor', pivot: [0, -1, 2], axis: [0, 0, 1] };
    const box = sweptBounds([body, blades], [rotor]);
    expect(box.min.map(v => Number(v.toFixed(3)))).toEqual([-5, -6, 0]);
    expect(box.max.map(v => Number(v.toFixed(3)))).toEqual([5, 4, 2]);
    expect(sweptBounds([body, blades], [{ ...rotor, kind: 'tail-rotor' }])).toEqual(piecesBounds([body, blades]));
  });
});
