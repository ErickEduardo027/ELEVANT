// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  B744_HUMP_AXIS_RISE_M, CABIN_DOOR_SIDES, CABIN_LAYOUTS, CABIN_TYPES, WINDOW_CLEARANCE_M, cabinDoorsInFrame,
  cabinLayoutFor, doorsOnSide, windowRuns,
} from './cabinLayouts.js';
import { liveryFrame } from './liveryMaterial';
import {
  DOOR_KINDS, MANIFEST_SCHEMA, MODEL_TYPE_ORDER, frameFromLivery, validateModelExtras,
} from './modelContract.js';
import { AIRCRAFT_TYPES } from './types';

// The cabin of each fixed-wing type (plan «Modelos 3D v2», PR 1): doors, windows and registration where a fuselage
// has room for them, the windows cut around the doors of their side, and the doors in a model's frame as the
// contract's asset.extras.occ.cabin wants them.
const TYPES = [
  'A20N', 'A21N', 'A319', 'A320', 'A321', 'A332', 'A333', 'A339', 'AT76', 'B38M', 'B39M', 'B737', 'B738', 'B739',
  'B752', 'B772', 'B77W', 'B788', 'B789', 'CRJ9', 'E190', 'E195',
  'A359', 'A388', 'B744', 'B763', 'BCS3', 'DH8D', 'B350', 'B190', 'GLF5', 'CL35',
];
const span = (centre, size) => [centre - size / 2, centre + size / 2];
const overlaps = ([a0, a1], [b0, b1]) => a0 < b1 && b0 < a1;
const windowCentres = row => row.runs.flatMap(run => Array.from({ length: run.count },
  (_, k) => run.fromNoseM + k * row.pitchM));
// Room for the letters of a registration: up to six characters, each 0.8 of their height wide (test estimate).
const registrationSpan = (layout, lengthM) => span(lengthM - layout.registration.fromTailM,
  6 * 0.8 * layout.registration.heightM);

describe('the cabin table', () => {
  it('holds the 22 types with a 3D model today and ten more, all fixed-wing with a cabin', () => {
    expect([...CABIN_TYPES].sort()).toEqual([...TYPES].sort());
    for (const type of CABIN_TYPES) {
      expect(AIRCRAFT_TYPES[type], type).toBeDefined();
      expect(['helicopter', 'pistonSingle']).not.toContain(AIRCRAFT_TYPES[type].family);
    }
    for (const type of ['C172', 'AS50', 'EC35', 'ZZZZ', '', undefined, null, 'toString', '__proto__']) {
      expect(cabinLayoutFor(type), String(type)).toBeNull();
    }
    expect(cabinLayoutFor('A320')).toBe(CABIN_LAYOUTS.A320);
  });

  it('is frozen to its leaves', () => {
    expect(Object.isFrozen(CABIN_LAYOUTS)).toBe(true);
    expect(Object.isFrozen(CABIN_LAYOUTS.A388.doors[5])).toBe(true);
    expect(Object.isFrozen(CABIN_LAYOUTS.A388.windows[1].runs[0])).toBe(true);
    expect(Object.isFrozen(CABIN_LAYOUTS.B350.registration)).toBe(true);
  });

  it.each(TYPES)('%s: cites its source and keeps its doors inside the fuselage, apart from each other', type => {
    const layout = CABIN_LAYOUTS[type];
    const { lengthM, fuselageDiaM } = AIRCRAFT_TYPES[type];
    // The fuselages are up to 1.2 times as high as they are wide (the A380, the 767, the E-Jets).
    const reach = 0.6 * fuselageDiaM;
    expect(layout.source === 'estimado' || /^(Airbus|Boeing), .+/.test(layout.source)).toBe(true);
    expect(layout.doors.length).toBeGreaterThan(0);
    expect(new Set(layout.doors.map(door => door.id)).size).toBe(layout.doors.length);
    expect(doorsOnSide(layout, 'L').some(door => door.kind === 'pax')).toBe(true);
    for (const door of layout.doors) {
      expect(CABIN_DOOR_SIDES).toContain(door.sides);
      expect(DOOR_KINDS).toContain(door.kind);
      for (const key of ['fromNoseM', 'widthM', 'heightM']) expect(door[key], `${door.id}.${key}`).toBeGreaterThan(0);
      expect(Number.isFinite(door.centreAboveAxisM)).toBe(true);
      expect(door.fromNoseM - door.widthM / 2, door.id).toBeGreaterThan(0);
      expect(door.fromNoseM + door.widthM / 2, door.id).toBeLessThan(lengthM);
      expect(Math.abs(door.centreAboveAxisM) + door.heightM / 2, door.id).toBeLessThanOrEqual(reach);
    }
    for (const side of ['L', 'R']) {
      const doors = doorsOnSide(layout, side);
      for (const [i, a] of doors.entries()) {
        for (const b of doors.slice(i + 1)) {
          const apart = !overlaps(span(a.fromNoseM, a.widthM), span(b.fromNoseM, b.widthM))
            || !overlaps(span(a.centreAboveAxisM, a.heightM), span(b.centreAboveAxisM, b.heightM));
          expect(apart, `${side} ${a.id} and ${b.id}`).toBe(true);
        }
      }
    }
  });

  it.each(TYPES)('%s: lays its windows and its registration on the fuselage, off its doors', type => {
    const layout = CABIN_LAYOUTS[type];
    const { lengthM, fuselageDiaM } = AIRCRAFT_TYPES[type];
    expect(layout.windows.length).toBe(['A388', 'B744'].includes(type) ? 2 : 1);
    for (const row of layout.windows) {
      for (const key of ['pitchM', 'widthM', 'heightM']) expect(row[key]).toBeGreaterThan(0);
      expect(row.widthM).toBeLessThan(row.pitchM);
      expect(Math.abs(row.centreAboveAxisM) + row.heightM / 2).toBeLessThanOrEqual(0.6 * fuselageDiaM);
      for (const run of row.runs) {
        expect(run.fromNoseM).toBeGreaterThan(0);
        expect(run.toNoseM).toBeGreaterThan(run.fromNoseM);
        expect(run.toNoseM).toBeLessThan(lengthM);
      }
    }
    const { registration } = layout;
    expect(registration.heightM).toBeGreaterThanOrEqual(0.25);
    expect(registration.heightM).toBeLessThanOrEqual(0.8);
    const letters = registrationSpan(layout, lengthM);
    expect(letters[0]).toBeGreaterThan(0);
    expect(letters[1]).toBeLessThan(lengthM);
    const lettersHeight = span(registration.centreAboveAxisM, registration.heightM);
    for (const side of ['L', 'R']) {
      for (const door of doorsOnSide(layout, side)) {
        const clear = !overlaps(letters, span(door.fromNoseM, door.widthM))
          || !overlaps(lettersHeight, span(door.centreAboveAxisM, door.heightM));
        expect(clear, `registration and ${side} ${door.id}`).toBe(true);
      }
    }
    for (const row of layout.windows) {
      if (!overlaps(lettersHeight, span(row.centreAboveAxisM, row.heightM))) continue;
      for (const run of row.runs) {
        expect(overlaps(letters, [run.fromNoseM - row.widthM / 2, run.toNoseM + row.widthM / 2])).toBe(false);
      }
    }
  });
});

describe('windowRuns', () => {
  it.each(TYPES)('%s: cuts every window row around the doors of each side, and only there', type => {
    const layout = CABIN_LAYOUTS[type];
    for (const side of ['L', 'R']) {
      const rows = windowRuns(layout, side);
      expect(rows).toHaveLength(layout.windows.length);
      for (const [index, row] of rows.entries()) {
        const source = layout.windows[index];
        expect(row).toMatchObject({ pitchM: source.pitchM, widthM: source.widthM, heightM: source.heightM,
          centreAboveAxisM: source.centreAboveAxisM });
        const rowHeight = span(row.centreAboveAxisM, row.heightM);
        const cutting = doorsOnSide(layout, side)
          .filter(door => overlaps(span(door.centreAboveAxisM, door.heightM), rowHeight));
        const kept = windowCentres(row);
        expect(kept.length).toBeGreaterThan(0);
        for (const run of row.runs) {
          expect(run.count).toBe(Math.round((run.toNoseM - run.fromNoseM) / row.pitchM) + 1);
        }
        // Every window kept clears every door of its side at its height; every window of the table it drops is
        // too close to one of them.
        const room = door => (door.widthM + row.widthM) / 2 + WINDOW_CLEARANCE_M;
        for (const at of kept) {
          for (const door of cutting) expect(Math.abs(at - door.fromNoseM) + 1e-3).toBeGreaterThanOrEqual(room(door));
          expect(source.runs.some(run => at >= run.fromNoseM - 1e-6 && at <= run.toNoseM + 1e-6)).toBe(true);
        }
        const all = windowCentres({ pitchM: source.pitchM, runs: source.runs.map(run => ({ ...run,
          count: Math.floor((run.toNoseM - run.fromNoseM) / source.pitchM + 1e-9) + 1 })) });
        for (const at of all) {
          const isKept = kept.some(value => Math.abs(value - at) < 1e-3);
          const blocked = cutting.some(door => Math.abs(at - door.fromNoseM) < room(door));
          expect(isKept, `${side} window at ${at}`).toBe(!blocked);
        }
      }
    }
  });

  it('gives the A320 the same windows on both sides (its holds are below them), 15 and 24 around its exits', () => {
    const left = windowRuns(CABIN_LAYOUTS.A320, 'L');
    expect(windowRuns(CABIN_LAYOUTS.A320, 'R')).toEqual(left);
    expect(left).toEqual([{ pitchM: 0.533, widthM: 0.23, heightM: 0.33, centreAboveAxisM: 0.6, runs: [
      { fromNoseM: 6, toNoseM: 13.462, count: 15 },
      { fromNoseM: 16.127, toNoseM: 28.386, count: 24 },
    ] }]);
  });

  it('cuts each A380 deck only around its own doors', () => {
    const [main, upper] = windowRuns(CABIN_LAYOUTS.A388, 'L');
    const near = (row, at) => windowCentres(row).some(value => Math.abs(value - at) < 0.3);
    // M2 (16.5 m) is a main deck door, U1 (20.94 m) an upper deck one.
    expect(near(main, 16.5)).toBe(false);
    expect(near(upper, 16.5)).toBe(true);
    expect(near(upper, 20.94)).toBe(false);
    expect(near(main, 20.94)).toBe(true);
  });

  it('cuts a door of one side only on that side: the King Air 350 exit is on the right', () => {
    const [left] = windowRuns(CABIN_LAYOUTS.B350, 'L');
    const [right] = windowRuns(CABIN_LAYOUTS.B350, 'R');
    expect(left.runs).toEqual([{ fromNoseM: 4.6, toNoseM: 8.32, count: 7 }]);
    expect(right.runs).toEqual([
      { fromNoseM: 4.6, toNoseM: 5.22, count: 2 },
      { fromNoseM: 7.08, toNoseM: 8.32, count: 3 },
    ]);
  });

  it('keeps more windows with less clearance, and none for no cabin or another side', () => {
    const count = rows => rows.reduce((sum, row) => sum + windowCentres(row).length, 0);
    expect(count(windowRuns(CABIN_LAYOUTS.A321, 'L', { clearanceM: 0 })))
      .toBeGreaterThanOrEqual(count(windowRuns(CABIN_LAYOUTS.A321, 'L')));
    expect(count(windowRuns(CABIN_LAYOUTS.A321, 'L', { clearanceM: 2 })))
      .toBeLessThan(count(windowRuns(CABIN_LAYOUTS.A321, 'L')));
    expect(windowRuns(null, 'L')).toEqual([]);
    expect(windowRuns(CABIN_LAYOUTS.A320, 'LR')).toEqual([]);
    expect(doorsOnSide(undefined, 'L')).toEqual([]);
    expect(doorsOnSide(CABIN_LAYOUTS.A320, 'X')).toEqual([]);
    expect(doorsOnSide(CABIN_LAYOUTS.A320, 'L').map(door => door.id)).toEqual(['1', 'E1', 'E2', '2']);
    expect(doorsOnSide(CABIN_LAYOUTS.A320, 'R').map(door => door.id)).toEqual(['1', 'E1', 'E2', '2', 'C1', 'C2', 'C3']);
  });
});

describe('cabinDoorsInFrame', () => {
  const fuselage = { axisZM: 3.2, radiusM: 1.975, halfWidthM: 1.975, noseYM: 18.785, tailYM: -18.785 };

  it('places each door of a side in the model frame (nose towards +Y), the left side first', () => {
    const doors = cabinDoorsInFrame(CABIN_LAYOUTS.A320, fuselage);
    expect(doors).toHaveLength(11);
    expect(doors[0]).toEqual({ side: 'L', kind: 'pax', yM: 13.745, zM: 3.725, widthM: 0.81, heightM: 1.85 });
    expect(doors[1]).toEqual({ side: 'R', kind: 'pax', yM: 13.745, zM: 3.725, widthM: 0.81, heightM: 1.85 });
    expect(doors.find(door => door.kind === 'cargo')).toEqual({ side: 'R', kind: 'cargo', yM: 10.625, zM: 2.03,
      widthM: 1.82, heightM: 1.24 });
    expect(cabinDoorsInFrame(CABIN_LAYOUTS.A320, fuselage, { lengthM: 37.57 })).toEqual(doors);
    expect(cabinDoorsInFrame(null, fuselage)).toEqual([]);
  });

  it("stretches the stations to the model's length, not the doors' sizes", () => {
    const twice = { ...fuselage, noseYM: 37.57, tailYM: -37.57 };
    const [first] = cabinDoorsInFrame(CABIN_LAYOUTS.A320, twice, { lengthM: 37.57 });
    expect(first).toEqual({ side: 'L', kind: 'pax', yM: 27.49, zM: 3.725, widthM: 0.81, heightM: 1.85 });
  });

  it("measures the 747's heights from the axis liveryFrame finds in its hump, not its main section's", () => {
    const spec = AIRCRAFT_TYPES.B744;
    const radius = spec.fuselageDiaM / 2;
    const mainAxisZ = 4.2;
    const humpRise = 2 * B744_HUMP_AXIS_RISE_M;
    // A fuselage of rings along y (the nose at +L/2): a circle of the main section, its upper half raised by the hump
    // over the first 30 m from the nose (the upper deck's windows run to 24 m).
    const steps = 24;
    const ring = y => Array.from({ length: steps }, (_, k) => {
      const angle = (2 * Math.PI * k) / steps;
      const up = Math.sin(angle);
      const hump = spec.lengthM / 2 - y <= 30 && up > 0 ? humpRise * up : 0;
      return [radius * Math.cos(angle), y, mainAxisZ + radius * up + hump];
    });
    const rings = Array.from({ length: Math.ceil(spec.lengthM) + 1 },
      (_, i) => ring(Math.min(-spec.lengthM / 2 + i, spec.lengthM / 2)));
    const positions = [];
    for (let i = 0; i + 1 < rings.length; i += 1) {
      for (let k = 0; k < steps; k += 1) {
        const [a, b, c, d] = [rings[i][k], rings[i][(k + 1) % steps], rings[i + 1][k], rings[i + 1][(k + 1) % steps]];
        positions.push(...a, ...b, ...c, ...b, ...d, ...c);
      }
    }
    const frame = frameFromLivery(liveryFrame(new Float32Array(positions), spec));
    expect(frame.fuselage.axisZM).toBeCloseTo(mainAxisZ + B744_HUMP_AXIS_RISE_M, 2);
    const doors = cabinDoorsInFrame(CABIN_LAYOUTS.B744, frame.fuselage, { lengthM: spec.lengthM });
    // Door 1: a 1.93 m door on the main deck, its floor 0.6 m below the main section's axis.
    expect(doors[0].zM).toBeCloseTo(mainAxisZ - 0.6 + 1.93 / 2, 2);
    // U1: the upper deck's exit, its floor 2.2 m above that axis and its sill 0.1 m above the floor.
    const upper = doors.find(door => door.heightM === 1.22);
    expect(upper.zM).toBeCloseTo(mainAxisZ + 2.2 + 0.1 + 1.22 / 2, 2);
    expect(upper.zM + upper.heightM / 2).toBeLessThan(mainAxisZ + radius + humpRise);
    expect(upper.zM - upper.heightM / 2).toBeGreaterThan(mainAxisZ + radius - 1.5);
  });

  it.each(TYPES.filter(type => MODEL_TYPE_ORDER.includes(type)))(
    '%s: gives doors that asset.extras.occ.cabin takes (source "tabla")',
    type => {
      const spec = AIRCRAFT_TYPES[type];
      const frame = frameFromLivery(liveryFrame(new Float32Array(0), spec));
      const doors = cabinDoorsInFrame(CABIN_LAYOUTS[type], frame.fuselage, { lengthM: spec.lengthM });
      const extras = { schema: MANIFEST_SCHEMA, type, level: 'l1', frame, parts: [], lights: [],
        cabin: { source: 'tabla', doors } };
      expect(validateModelExtras(extras, { type, level: 'l1' })).toEqual([]);
    },
  );
});
