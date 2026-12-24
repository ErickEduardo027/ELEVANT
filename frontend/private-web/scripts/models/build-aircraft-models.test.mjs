// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  cutFgModel, pitchFgModel, resizeFgModel, scaleFgModel, stretchFgModel,
} from './build-aircraft-models.mjs';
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

describe('pieces of a FlightGear model resized in place (resizeFgModel, recipe.resize: PR 6, the A330-900\'s engines)', () => {
  const read = () => ({
    pieces: [
      createPiece({ name: 'engine0/nacelle', positions: [0, 0, 0, 2, 0, 0, 0, 2, 0], indices: [0, 1, 2], part: 0 }),
      createPiece({ name: 'engine0/fan', positions: [0, 1, 0, 1, 1, 0, 0, 1, 1], indices: [0, 1, 2], part: 2 }),
      createPiece({ name: 'engine0/pylon', positions: [0, 0, 2, 1, 0, 2, 0, 1, 2], indices: [0, 1, 2], part: 0 }),
      createPiece({ name: 'reverser', positions: [0, -1, 0, 1, -1, 0, 0, -1, 1], indices: [0, 1, 2], part: 1 }),
    ],
    parts: [
      { id: 1, name: 'reverser', driver: 'reverser',
        chain: [{ op: 'translate', pivot: [0, -1, 0], axis: [0, -1, 0], keys: [[0, 0], [1, 0.5]] }] },
      { id: 2, name: 'fan', driver: 'spin', pivot: [0, 1, 0] },
    ],
    lights: [],
    errors: [],
  });
  const rule = { objects: [/^engine0/], except: [/pylon/], scale: 2, aboutM: [0, 1, 0], note: 'The engine grows.' };

  it('scales the matching pieces about aboutM, and the parts wholly theirs; the others stay', () => {
    const { read: sized, resized } = resizeFgModel(read(), [rule]);
    expect(Array.from(sized.pieces[0].positions)).toEqual([0, -1, 0, 4, -1, 0, 0, 3, 0]);
    expect(Array.from(sized.pieces[1].positions)).toEqual([0, 1, 0, 2, 1, 0, 0, 1, 2]);
    expect(Array.from(sized.pieces[2].positions)).toEqual(Array.from(read().pieces[2].positions));
    expect(sized.parts[1].pivot).toEqual([0, 1, 0]);
    expect(sized.parts[0]).toEqual(read().parts[0]);
    expect(resized).toEqual([{ ...rule, pieces: ['engine0/fan', 'engine0/nacelle'] }]);
  });

  it('moves the pivots and stretches the translations of a part it resizes, and refuses a part it would split', () => {
    const { read: sized } = resizeFgModel(read(), [{ ...rule, objects: ['reverser'], except: [] }]);
    expect(sized.parts[0].chain).toEqual([{ op: 'translate', pivot: [0, -3, 0], axis: [0, -1, 0], keys: [[0, 0], [1, 1]] }]);
    const split = read();
    split.pieces[2] = { ...split.pieces[2], part: 2 };
    expect(() => resizeFgModel(split, [rule])).toThrow(/only partly resized/);
    expect(() => resizeFgModel(read(), [{ ...rule, objects: ['nothing'] }])).toThrow(/no piece is/);
    expect(() => resizeFgModel(read(), [{ ...rule, scale: 0 }])).toThrow(/positive scale/);
    const model = read();
    expect(resizeFgModel(model).read).toBe(model);
  });
});

describe('a FlightGear model pitched whole (pitchFgModel, recipe.pitchDeg)', () => {
  const read = () => ({
    pieces: [createPiece({ name: 'Nose', positions: [0, 10, 0, 1, 0, 0, 0, 0, 1], indices: [0, 1, 2] })],
    parts: [
      { id: 1, driver: 'gear', chain: [{ op: 'rotate', pivot: [0, 10, -1], axis: [1, 0, 0], keys: [[0, 90], [1, 0]] }] },
      { id: 2, driver: 'spin', pivot: [2, 0, 0], axis: [0, 1, 0] },
    ],
    lights: [{ kind: 'taxi', pos: [0, 10, 0], dir: [0, 1, 0], coneDeg: 50, part: 0 }],
    errors: [],
  });

  it('turns the pieces, the pivots, the axes and the lights about the x axis (negative: nose down)', () => {
    // 2° nose down: the nose 10 m ahead goes 0.349 m down.
    const [c, s] = [Math.cos(Math.PI / 90), Math.sin(Math.PI / 90)];
    const pitched = pitchFgModel(read(), -2);
    const p = Array.from(pitched.pieces[0].positions);
    [0, 10 * c, -10 * s, 1, 0, 0, 0, s, c].forEach((value, i) => expect(p[i]).toBeCloseTo(value, 5));
    const step = pitched.parts[0].chain[0];
    expect(step.axis).toEqual([1, 0, 0]);
    [0, 10 * c - s, -10 * s - c].forEach((value, i) => expect(step.pivot[i]).toBeCloseTo(value, 6));
    [0, c, -s].forEach((value, i) => expect(pitched.parts[1].axis[i]).toBeCloseTo(value, 6));
    expect(pitched.parts[1].pivot).toEqual([2, 0, 0]);
    [0, 10 * c, -10 * s].forEach((value, i) => expect(pitched.lights[0].pos[i]).toBeCloseTo(value, 6));
    [0, c, -s].forEach((value, i) => expect(pitched.lights[0].dir[i]).toBeCloseTo(value, 6));
  });

  it('leaves the model as it is at 0 and refuses a turn that is not small', () => {
    const model = read();
    expect(pitchFgModel(model, 0)).toBe(model);
    expect(() => pitchFgModel(model, 12)).toThrow(/not small/);
  });
});

describe('a FlightGear model stretched along its length (stretchFgModel, recipe.stretch)', () => {
  const read = () => ({
    pieces: [
      createPiece({ name: 'Boom', positions: [0, -10, 0, 0, 2, 0, 1, 0, 0], indices: [0, 1, 2] }),
      createPiece({ name: 'Blades', part: 1, positions: [0, 1, 2, 0, -7, 2, 4, -3, 2], indices: [0, 1, 2] }),
    ],
    parts: [{ id: 1, name: 'Blades', driver: 'spin', kind: 'rotor', pivot: [0, -3, 2], axis: [0, 0, 1] }],
    lights: [{ kind: 'taxi', pos: [0, 2, 0], dir: [0, 1, -1], part: 0 }, { kind: 'beacon-top', pos: [0, -3, 3], part: 1 }],
    errors: [],
  });

  it('stretches the airframe about y = 0 and moves each spinning part whole with its pivot', () => {
    const stretched = stretchFgModel(read(), 1.1);
    expect(Array.from(stretched.pieces[0].positions)).toEqual([0, -11, 0, 0, Math.fround(2.2), 0, 1, 0, 0]);
    expect(Array.from(stretched.pieces[1].positions).map(v => Number(v.toFixed(5))))
      .toEqual([0, 0.7, 2, 0, -7.3, 2, 4, -3.3, 2]);
    expect(stretched.parts[0].pivot).toEqual([0, -3.3, 2]);
    expect(stretched.lights[0].pos).toEqual([0, 2.2, 0]);
    expect(stretched.lights[0].dir.map(v => Number(v.toFixed(5)))).toEqual([0, 0.73994, -0.67267]);
    expect(stretched.lights[1].pos).toEqual([0, -3.3, 3]);
  });

  it('leaves the model as it is at 1, and refuses a big stretch or a part that is not spinning', () => {
    const model = read();
    expect(stretchFgModel(model, 1)).toBe(model);
    expect(stretchFgModel(model, undefined)).toBe(model);
    expect(() => stretchFgModel(model, 1.5)).toThrow(/not small/);
    expect(() => stretchFgModel({ ...model, parts: [{ id: 2, name: 'Door', driver: 'gear', chain: [] }] }, 1.05))
      .toThrow(/Door would not stay rigid/);
  });
});
