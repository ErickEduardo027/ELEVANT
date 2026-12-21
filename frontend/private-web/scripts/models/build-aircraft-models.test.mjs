// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cutFgModel, scaleFgModel } from './build-aircraft-models.mjs';
import { createPiece } from './lib/model.mjs';

describe('a FlightGear model scaled whole (scaleFgModel, recipe.scale)', () => {
  const read = () => ({
    pieces: [createPiece({ name: 'Wing', positions: [1, 2, 3, -1, 0, 0, 0, 1, 0], indices: [0, 1, 2] })],
    parts: [
      { id: 1, driver: 'reverser', chain: [{ op: 'translate', pivot: [0, 0, 0], axis: [0, -1, 0], keys: [[0, 0], [1, 0.7]] },
        { op: 'rotate', pivot: [2, -4, 1], axis: [1, 0, 0], keys: [[0, 0], [1, 30]] }] },
      { id: 2, driver: 'spin', pivot: [5, 10, -1] },
    ],
    lights: [{ kind: 'nav-left', pos: [-18, -3, 1], part: 0 }],
    errors: [],
  });

  it('scales the pieces, the pivots, the translations (not the angles) and the lights about the origin', () => {
    const scaled = scaleFgModel(read(), 1.5);
    expect(Array.from(scaled.pieces[0].positions)).toEqual([1.5, 3, 4.5, -1.5, 0, 0, 0, 1.5, 0]);
    expect(scaled.parts[0].chain).toEqual([
      { op: 'translate', pivot: [0, 0, 0], axis: [0, -1, 0], keys: [[0, 0], [1, 1.05]] },
      { op: 'rotate', pivot: [3, -6, 1.5], axis: [1, 0, 0], keys: [[0, 0], [1, 30]] },
    ]);
    expect(scaled.parts[1].pivot).toEqual([7.5, 15, -1.5]);
    expect(scaled.lights[0].pos).toEqual([-27, -4.5, 1.5]);
  });

  it('leaves the model as it is at 1 and refuses a scale that is not a positive number', () => {
    const model = read();
    expect(scaleFgModel(model, 1)).toBe(model);
    expect(() => scaleFgModel(model, 0)).toThrow(/not a positive number/);
  });
});

describe('a FlightGear model shortened by slabs of fuselage (cutFgModel, recipe.cuts)', () => {
  // A fuselage from y −10 to y 10 (half-width 2), a wing piece at x 8 across y −3…1, a window wholly in the slab.
  const read = () => ({
    pieces: [
      createPiece({ name: 'Body', positions: [0, 10, 0, 1, -10, 0, 0, -10, 1, 1, 4, 0], indices: [0, 1, 2, 0, 3, 2] }),
      createPiece({ name: 'Wing', positions: [8, 1, 0, 9, -3, 0, 8, -3, 0.1], indices: [0, 1, 2] }),
      createPiece({ name: 'Window', positions: [1, 6, 0, 1, 5, 0, 1, 5, 1], indices: [0, 1, 2] }),
    ],
    parts: [{ id: 1, driver: 'gear', chain: [{ op: 'rotate', pivot: [0, 8, -1], axis: [1, 0, 0], keys: [[0, 90], [1, 0]] }] }],
    lights: [{ kind: 'nav-left', pos: [-8, -3, 0], part: 0 }, { kind: 'taxi', pos: [0, 9, -1], part: 0 }],
    curation: { fuselage: { halfWidthM: 2 } },
    errors: [],
  });

  it('closes a slab ahead of the wing: what lies ahead moves aft, what lies in it closes onto its aft face', () => {
    // Slab from 3 m to 7 m from the nose (y 7 to y 3).
    const { read: cut, taken } = cutFgModel(read(), [{ fromM: 3, lengthM: 4, wing: 'behind' }]);
    expect(Array.from(cut.pieces[0].positions)).toEqual([0, 6, 0, 1, -10, 0, 0, -10, 1, 1, 3, 0]);
    expect(Array.from(cut.pieces[1].positions)).toEqual(Array.from(read().pieces[1].positions));
    expect(cut.pieces[2]).toMatchObject({ keep: false, reason: 'recipe:cut' });
    expect(cut.parts[0].chain[0].pivot).toEqual([0, 4, -1]);
    expect(cut.lights.map(light => light.pos)).toEqual([[-8, -3, 0], [0, 5, -1]]);
    expect(taken).toEqual([{ fromM: 3, lengthM: 4, wing: 'behind', pieces: ['Window'] }]);
  });

  it('moves what lies across a slab behind the wing with the wing, runs the aft cut first, and refuses a bad slab', () => {
    const { read: cut } = cutFgModel(read(), [
      { fromM: 3, lengthM: 1, wing: 'behind' }, { fromM: 11, lengthM: 2, wing: 'ahead' },
    ]);
    // The wing (outside the band, across y −1…−3) moves with what lies ahead: 2 m aft; the nose 3 m.
    expect(Array.from(cut.pieces[1].positions)).toEqual([8, -1, 0, 9, -3, 0, 8, -3, Math.fround(0.1)]);
    expect(cut.pieces[0].positions[1]).toBe(7);
    expect(cutFgModel(read(), []).read).toEqual(read());
    expect(() => cutFgModel(read(), [{ fromM: 3, lengthM: 1 }])).toThrow(/where the wing is/);
    expect(() => cutFgModel({ ...read(), curation: {} }, [{ fromM: 3, lengthM: 1, wing: 'ahead' }])).toThrow(/band/);
  });
});
