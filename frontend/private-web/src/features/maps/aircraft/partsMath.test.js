// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  DRIVERS, MODEL_BUDGETS, PART_KINDS as CONTRACT_PART_KINDS, REST_POSE, SPIN_KINDS, chainMatrixAt, chainSamples,
} from './modelContract';
import {
  CHAIN_DRIVERS, DRIVER_REST, PART_KINDS, PART_SAMPLES, SPINNING_KINDS, chainMatrix, chainPivot, identity4,
  interpolateSamples, invertRigid, keyValue, multiply4, partMatrix, rodrigues, rotationAbout, rotationAboutRadians,
  sampleChain, sampleTimes, spinAngle, spinRevolutionsPerSecond, stepMatrix, transformDirection, transformPoint,
  translationAlong,
} from './partsMath';

// The moving parts of the v2 models: the chains of the model contract, their poses at the drivers' t and the samples
// the browser keeps of them.

const close = (actual, expected, digits = 9) => actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], digits));
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('keyValue', () => {
  it('interpolates linearly between keys and holds the ends', () => {
    const keys = [[0.2, 90], [0.8, 0]];
    expect(keyValue(keys, 0)).toBe(90);
    expect(keyValue(keys, 0.2)).toBe(90);
    expect(keyValue(keys, 0.5)).toBeCloseTo(45, 12);
    expect(keyValue(keys, 0.8)).toBe(0);
    expect(keyValue(keys, 1)).toBe(0);
    expect(keyValue([[0, 0], [0.25, 0.3], [0.75, 0.3], [1, 0.3]], 0.125)).toBeCloseTo(0.15, 12);
    // A jump: two keys at the same t; the later value from that t on.
    expect(keyValue([[0, 0], [0.5, 0], [0.5, 10], [1, 10]], 0.5)).toBe(0);
    expect(keyValue([[0, 0], [0.5, 0], [0.5, 10], [1, 10]], 0.5000001)).toBe(10);
    expect(keyValue([], 0.4)).toBe(0);
  });
});

describe('steps and chains', () => {
  it('turns about its pivot: the pivot and its axis stay put, a point 3 m off turns right-handed', () => {
    const pivot = [-3.8, 1.2, 0.9];
    const axis = [0, 0, 2];
    const m = rotationAbout(pivot, axis, 90);
    close(transformPoint(m, pivot), pivot, 12);
    close(transformPoint(m, [pivot[0], pivot[1], pivot[2] + 5]), [pivot[0], pivot[1], pivot[2] + 5], 12);
    // x toward y about +z.
    close(transformPoint(m, [pivot[0] + 3, pivot[1], pivot[2]]), [pivot[0], pivot[1] + 3, pivot[2]], 12);
    // Any axis: the rotation keeps lengths and the side of the turn is right-handed.
    const tilted = rotationAbout([1, 2, 3], [0.3, -0.5, 0.8], 37);
    const r = Array.from(tilted);
    expect(Math.abs(r[0] * (r[5] * r[10] - r[9] * r[6]) - r[4] * (r[1] * r[10] - r[9] * r[2]) + r[8] * (r[1] * r[6] - r[5] * r[2])))
      .toBeCloseTo(1, 12);
    close(transformDirection(tilted, [0.3, -0.5, 0.8]), [0.3, -0.5, 0.8], 12);
  });

  it('moves along its axis by metres, whatever the axis length', () => {
    close(transformPoint(translationAlong([1, 0, -0.5], Math.sqrt(1.25)), [0, 0, 0]), [1, 0, -0.5], 12);
    close(transformPoint(stepMatrix({ op: 'translate', axis: [0, 3, 0], keys: [[0, 0], [1, 0.3]] }, 0.5), [1, 1, 1]),
      [1, 1.15, 1], 12);
    expect(() => stepMatrix({ op: 'scale', axis: [1, 0, 0], keys: [[0, 1]] }, 0)).toThrow(/unknown step/);
    expect(() => translationAlong([0, 0, 0], 1)).toThrow(/no length/);
  });

  it('composes a chain with its first step innermost: a door on a gear leg goes where the leg takes it', () => {
    // The leg turns 90° about a trunnion along y; the door, hinged on the leg 2 m below the trunnion, opens 60° about z.
    const trunnion = [0, 0, 3];
    const hinge = [0, 0, 1];
    const door = { op: 'rotate', pivot: hinge, axis: [0, 0, 1], keys: [[0, 60], [1, 0]] };
    const leg = { op: 'rotate', pivot: trunnion, axis: [0, 1, 0], keys: [[0, 90], [1, 0]] };
    const chain = [door, leg];
    const point = [0.5, 0, 1];
    const expected = transformPoint(stepMatrix(leg, 0), transformPoint(stepMatrix(door, 0), point));
    close(transformPoint(chainMatrix(chain, 0), point), expected, 12);
    // The hinge only moves with the leg: down to 2 m beside the trunnion, at the trunnion's height.
    close(transformPoint(chainMatrix(chain, 0), hinge), [-2, 0, 3], 12);
    // The other order turns the door about its hinge where the hinge was, after the leg moved it: another place.
    expect(distance(transformPoint(chainMatrix([leg, door], 0), point), expected)).toBeGreaterThan(0.5);
    // At t = 1 the whole chain is at rest.
    close(transformPoint(chainMatrix(chain, 1), point), point, 12);
    close(Array.from(chainMatrix([], 0.3)), Array.from(identity4()), 12);
  });

  it('keeps K poses at k / (K − 1), the ends exact', () => {
    expect(sampleTimes(5)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    const chain = [{ op: 'rotate', pivot: [0, 0, 0], axis: [1, 0, 0], keys: [[0, 0], [1, 100]] }];
    const samples = sampleChain(chain);
    expect(samples).toHaveLength(PART_SAMPLES);
    close(Array.from(samples[0]), Array.from(chainMatrix(chain, 0)), 12);
    close(Array.from(samples[PART_SAMPLES - 1]), Array.from(chainMatrix(chain, 1)), 12);
  });

  it('inverts a rigid matrix', () => {
    const m = multiply4(rotationAbout([1, -2, 0.5], [0.2, 0.9, -0.1], 73), translationAlong([1, 1, 0], 2));
    close(Array.from(multiply4(invertRigid(m), m)), Array.from(identity4()), 12);
  });
});

describe('interpolateSamples (the browser\'s pose between two samples)', () => {
  const pivot = [4.2, -1.5, 0.8];
  const axis = [0.6, 0.8, 0];
  const chain = [{ op: 'rotate', pivot, axis, keys: [[0, 0], [1, 100]] }];
  // A point 3 m from the hinge line, square to it.
  const point = [pivot[0] + 3 * 0.8, pivot[1] - 3 * 0.6, pivot[2]];

  function worstError(pose) {
    let worst = 0;
    for (let i = 0; i <= 2000; i += 1) {
      const t = i / 2000;
      worst = Math.max(worst, distance(transformPoint(pose(t), point), transformPoint(chainMatrix(chain, t), point)));
    }
    return worst;
  }

  it('stays under 1 mm 3 m from a hinge turning 100° over K = 32 samples, exact at the samples', () => {
    expect(distance(point, pivot)).toBeCloseTo(3, 12);
    const samples = sampleChain(chain, 32);
    const { pivot: centre } = chainPivot(chain);
    expect(worstError(t => interpolateSamples(samples, t, centre))).toBeLessThan(0.001);
    for (const t of [0, 5 / 31, 1]) {
      close(transformPoint(interpolateSamples(samples, t, centre), point), transformPoint(chainMatrix(chain, t), point), 9);
    }
  });

  it('needs its rigid step: a linear blend alone cuts the chord, 1.2 mm off', () => {
    const samples = sampleChain(chain, 32);
    const linear = t => {
      const s = t * 31;
      const k = Math.min(Math.floor(s), 30);
      return samples[k].map((value, i) => value + (samples[k + 1][i] - value) * (s - k));
    };
    const worst = worstError(linear);
    expect(worst).toBeGreaterThan(0.001);
    expect(worst).toBeCloseTo(3 * (1 - Math.cos(((100 / 31) * Math.PI) / 360)), 4);
  });

  it('follows a leg and its door within a millimetre, and a slide exactly', () => {
    const chain2 = [
      { op: 'rotate', pivot: [0.4, 0.1, 1.0], axis: [0, 0, 1], keys: [[0, 0], [0.2, 80], [0.8, 80], [1, 0]] },
      { op: 'rotate', pivot: [0, 0, 3], axis: [0, 1, 0], keys: [[0.2, 90], [0.8, 0]] },
    ];
    const samples = sampleChain(chain2, 32);
    const { pivot: centre } = chainPivot(chain2);
    expect(centre).toEqual([0, 0, 3]);
    let worst = 0;
    // Away from the kinks of the keys (0.2 and 0.8), where any sampling rounds the corner.
    for (let i = 0; i <= 1000; i += 1) {
      const t = 0.25 + (0.5 * i) / 1000;
      worst = Math.max(worst, distance(transformPoint(interpolateSamples(samples, t, centre), [1, 0.2, 1]),
        transformPoint(chainMatrix(chain2, t), [1, 0.2, 1])));
    }
    expect(worst).toBeLessThan(0.001);
    const slide = [{ op: 'translate', axis: [1, 0, -0.5], keys: [[0, 0], [1, 0.3]] }];
    const slid = sampleChain(slide, 32);
    close(transformPoint(interpolateSamples(slid, 0.437, chainPivot(slide).pivot), [2, 3, 4]),
      transformPoint(chainMatrix(slide, 0.437), [2, 3, 4]), 12);
  });
});

describe('spinning parts', () => {
  it('turns by Rodrigues\' formula about its axis', () => {
    const r = rodrigues([0, 1, 0], Math.PI / 2);
    // z toward x about +y.
    close([r[6], r[7], r[8]], [1, 0, 0], 12);
    const m = rotationAboutRadians([0, 12, 2], [0, 1, 0], Math.PI);
    close(transformPoint(m, [1, 12, 2]), [-1, 12, 2], 12);
  });

  it('turns at most 0.35 of a blade per frame at 60 frames per second, and wraps its angle', () => {
    expect(spinRevolutionsPerSecond(18)).toBeCloseTo(21 / 18, 12);
    expect(spinRevolutionsPerSecond(6)).toBeCloseTo(3.5, 12);
    expect(spinRevolutionsPerSecond(0)).toBeCloseTo(21, 12);
    // One frame at full spin advances 0.35 of the angle between two blades.
    const blades = 22;
    const step = spinAngle(1 / 60, blades, 1) - spinAngle(0, blades, 1);
    expect(step / ((2 * Math.PI) / blades)).toBeCloseTo(0.35, 9);
    expect(spinAngle(1e5, 18, 1)).toBeGreaterThanOrEqual(0);
    expect(spinAngle(1e5, 18, 1)).toBeLessThan(2 * Math.PI);
    expect(spinAngle(123, 18, 0)).toBe(0);
    expect(spinAngle(10, 18, 3)).toBeCloseTo(spinAngle(10, 18, 1), 12);
  });
});

describe('partMatrix', () => {
  it('poses a chain part at its driver\'s t, a missing driver at rest, and a spinning part by the clock', () => {
    const gear = { id: 1, name: 'NLG', kind: 'gear-leg', driver: 'gear',
      chain: [{ op: 'rotate', pivot: [0, 10, 2], axis: [1, 0, 0], keys: [[0.2, 90], [0.8, 0]] }] };
    close(transformPoint(partMatrix(gear, { gear: 0 }), [0, 10, 0]), [0, 12, 2], 12);
    close(transformPoint(partMatrix(gear, {}), [0, 10, 0]), [0, 10, 0], 12);
    expect(DRIVER_REST.gear).toBe(1);
    const fan = { id: 2, name: 'Fan', kind: 'fan', driver: 'spin', pivot: [5, 3, 1.5], axis: [0, 1, 0], blades: 18 };
    close(transformPoint(partMatrix(fan, { spin: 0 }, 12), [6, 3, 1.5]), [6, 3, 1.5], 12);
    const turned = transformPoint(partMatrix(fan, { spin: 1 }, 0.25), [6, 3, 1.5]);
    expect(distance(turned, [5, 3, 1.5])).toBeCloseTo(1, 12);
    expect(turned[1]).toBeCloseTo(3, 12);
  });
});

describe('the model contract (modelContract.js)', () => {
  it('shares its samples, rest pose, kinds and drivers', () => {
    expect(PART_SAMPLES).toBe(MODEL_BUDGETS.partSamples);
    expect(DRIVER_REST).toEqual({ ...REST_POSE, spin: 0 });
    expect(PART_KINDS).toBe(CONTRACT_PART_KINDS);
    expect(SPINNING_KINDS).toBe(SPIN_KINDS);
    expect([...CHAIN_DRIVERS, 'spin'].sort()).toEqual([...DRIVERS].sort());
  });

  it('poses a chain as the contract\'s chainMatrixAt does, a translation\'s pivot moving nothing', () => {
    const chain = [
      { op: 'translate', pivot: [9, 9, 9], axis: [0, 0.6, 0.8], keys: [[0, 0.3], [0.5, 0.1], [1, 0]] },
      { op: 'rotate', pivot: [-2.5, -1.5, 2.4], axis: [0, 1, 0], keys: [[0, -90], [0.6, -25], [1, 0]] },
      { op: 'rotate', pivot: [1, 2, 3], axis: [0.48, 0.6, 0.64], keys: [[0, 12], [1, 0]] },
    ];
    for (const t of [0, 0.1, 0.37, 0.6, 0.93, 1]) close(Array.from(chainMatrix(chain, t)), chainMatrixAt(chain, t), 12);
    sampleChain(chain).forEach((m, k) => close(Array.from(m), chainSamples(chain)[k], 12));
  });
});
