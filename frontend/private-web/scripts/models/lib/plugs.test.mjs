// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createPiece } from './model.mjs';
import { makePlugs, plugShift } from './plugs.mjs';

// The fuselage plugs of the build (Modelos 3D v2, PR 5): a run of the fuselage stretched or squeezed, what lies
// ahead of it moved with the nose, the wing outside the band moved whole by its outer station, parts and lights with
// their vertices.

function box(name, [x0, y0, z0], [x1, y1, z1], fields = {}) {
  return createPiece({
    name, path: name, positions: [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0,
      y1, z1],
    indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7],
    ...fields,
  });
}

// A fuselage from y 20 (the nose, s 0) to y −20 (s 40), with a ring at s 10 and s 12 (y 10 and 8); a wing outside
// the band from s 16 to s 24; a spoiler on it (part 1) and a nose door (part 2) ahead of everything.
function model() {
  const fuselage = createPiece({
    name: 'Fuselage', path: 'Fuselage',
    positions: [0, 20, 0, 1, 10, 0, 1, 8, 0, 1, -20, 0, -1, 10, 0, -1, 8, 0],
    indices: [0, 1, 4, 1, 2, 5, 1, 5, 4, 2, 3, 5],
  });
  const wing = box('Wings', [3, -4, -0.1], [15, 4, 0.1]);
  const spoiler = box('Spoiler', [5, -3, 0.1], [7, -2, 0.2], { part: 1 });
  const door = box('NoseDoor', [-0.5, 17, -1], [0.5, 18, -0.9], { part: 2 });
  const parts = [
    { id: 1, name: 'Spoiler', kind: 'spoiler', driver: 'spoiler',
      chain: [{ op: 'rotate', pivot: [6, -2, 0.1], axis: [0, 1, 0], keys: [[0, 0], [1, 50]] }] },
    { id: 2, name: 'NoseDoor', kind: 'gear-door', driver: 'gear',
      chain: [{ op: 'rotate', pivot: [0, 18, -1], axis: [1, 0, 0], keys: [[0, 90], [1, 0]] },
        { op: 'translate', pivot: [0, 0, 0], axis: [0, 0, 1], keys: [[0, 0], [1, 0.1]] }] },
  ];
  const lights = [
    { kind: 'nav-right', pos: [15, -2, 0], part: 0 },
    { kind: 'taxi', pos: [0, 18, -1], part: 2 },
    { kind: 'strobe-tail', pos: [0, -20, 1], part: 0 },
  ];
  return { pieces: [fuselage, wing, spoiler, door], parts, lights };
}

const ys = piece => Array.from({ length: piece.positions.length / 3 }, (_, v) => piece.positions[v * 3 + 1]);

describe('plugShift', () => {
  it('moves the band ahead of the run, the run in proportion and the outside ahead of its outer station', () => {
    const shift = plugShift({ fromM: 10, toM: 12, deltaM: 3, outerM: 30 }, 20, 2);
    expect(shift(0, 15)).toBe(3); // s 5, ahead of the run
    expect(shift(0, 5)).toBe(0); // s 15, behind it
    expect(shift(0, 9)).toBeCloseTo(1.5, 9); // s 11, half way
    expect(shift(5, -5)).toBe(3); // s 25, outside the band and ahead of s 30
    expect(shift(5, -15)).toBe(0); // s 35, outside and behind
  });

  it('refuses an empty run, a removal that leaves too little and a plug without its stations', () => {
    expect(() => plugShift({ fromM: 12, toM: 10, deltaM: 1, outerM: 10 }, 0, 2)).toThrow(/empty/);
    expect(() => plugShift({ fromM: 10, toM: 12, deltaM: -1.8, outerM: 10 }, 0, 2)).toThrow(/too little/);
    expect(() => plugShift({ fromM: 10, toM: 12, deltaM: 1 }, 0, 2)).toThrow(/outerM/);
  });
});

describe('makePlugs', () => {
  it('lengthens the fuselage and moves the wing, the parts, their pivots and the lights whole', () => {
    const input = model();
    const made = makePlugs(input, [{ fromM: 10, toM: 12, deltaM: 4, outerM: 30 }], { bandHalfWidthM: 2 });
    const [fuselage, wing, spoiler, door] = made.pieces;
    expect(ys(fuselage)).toEqual([24, 14, 8, -20, 14, 8]);
    expect(ys(wing).every((y, i) => y === ys(input.pieces[1])[i] + 4)).toBe(true);
    expect(ys(spoiler).every((y, i) => y === ys(input.pieces[2])[i] + 4)).toBe(true);
    expect(ys(door).every((y, i) => y === ys(input.pieces[3])[i] + 4)).toBe(true);
    expect(made.parts[0].chain[0].pivot).toEqual([6, 2, 0.1]);
    expect(made.parts[1].chain[0].pivot).toEqual([0, 22, -1]);
    expect(made.parts[1].chain[1].pivot).toEqual([0, 0, 0]);
    expect(made.lights.map(light => light.pos[1])).toEqual([2, 22, -20]);
    expect(made.report).toEqual([{ fromM: 10, toM: 12, deltaM: 4, outerM: 30, stretched: [], torn: 0 }]);
    // The input is untouched.
    expect(ys(input.pieces[0])).toEqual([20, 10, 8, -20, 10, 8]);
    expect(input.parts[0].chain[0].pivot).toEqual([6, -2, 0.1]);
  });

  it('shortens a run ahead of the wing and leaves the wing, behind it, where it was', () => {
    const made = makePlugs(model(), [{ fromM: 9, toM: 13, deltaM: -2, outerM: 9 }], { bandHalfWidthM: 2 });
    const [fuselage, wing] = made.pieces;
    expect(ys(fuselage)).toEqual([18, 8.5, 7.5, -20, 8.5, 7.5]);
    expect(ys(wing)).toEqual(ys(model().pieces[1]));
    expect(made.lights.map(light => light.pos[1])).toEqual([-2, 16, -20]);
  });

  it('makes several plugs in turn, each from the nose as the last one left it', () => {
    const made = makePlugs(model(), [
      { fromM: 30, toM: 34, deltaM: 2, outerM: 30 },
      { fromM: 10, toM: 12, deltaM: 1, outerM: 10 },
    ], { bandHalfWidthM: 2 });
    expect(Math.max(...ys(made.pieces[0]))).toBe(23);
    expect(made.report.map(plug => plug.deltaM)).toEqual([2, 1]);
  });

  it('names the pieces other than the skin a run stretches', () => {
    const input = model();
    input.pieces.push(box('Antenna', [-0.1, 8.5, 1], [0.1, 9.5, 1.2]));
    const made = makePlugs(input, [{ fromM: 10, toM: 12, deltaM: 1, outerM: 30 }], { bandHalfWidthM: 2 });
    expect(made.report[0].stretched).toEqual(['Antenna']);
  });

  it('counts the triangles a plug tears between the band and the outside', () => {
    const input = model();
    input.pieces.push(box('Root', [1, -4, 0], [3, 4, 0.1]));
    const made = makePlugs(input, [{ fromM: 10, toM: 12, deltaM: 4, outerM: 30 }], { bandHalfWidthM: 2 });
    expect(made.report[0].torn).toBeGreaterThan(0);
  });

  it('stops when a run would pull a moving part apart', () => {
    const input = model();
    input.pieces[2] = box('Spoiler', [-1, -3, 0.1], [7, -2, 0.2], { part: 1 });
    expect(() => makePlugs(input, [{ fromM: 10, toM: 12, deltaM: 4, outerM: 30 }], { bandHalfWidthM: 2 }))
      .toThrow(/part 1 \(Spoiler\) apart/);
  });
});
