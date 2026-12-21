// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { scaleFgModel } from './build-aircraft-models.mjs';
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
