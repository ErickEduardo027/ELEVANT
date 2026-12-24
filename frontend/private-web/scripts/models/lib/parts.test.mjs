// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { validateModelExtras } from '../../../src/features/maps/aircraft/modelContract.js';
import {
  chainMatrix, identity4, multiply4, rotationAbout, transformPoint, translationAlong,
} from '../../../src/features/maps/aircraft/partsMath.js';
import { FIXTURE_EXTRAS } from './fixture.mjs';
import { createAnimation, createPiece } from './model.mjs';
import {
  DEFAULT_BLADES, MAX_KEYS, animationOutput, animationStack, buildParts, countBlades, joinSlides, normalizeProperty, partKind,
  propertyPattern, reduceKeys, simplifyKeys, stepKeys, transformParts,
} from './parts.mjs';

// The moving parts of the v2 models from FlightGear's animations: which steps follow a driver and which are baked,
// their keys in t, the nesting of FlightGear's animations, the pose at rest and the parts the pieces share.

// A box as a piece: 8 corners, 12 triangles.
function box(name, path, [x0, y0, z0], [x1, y1, z1], fields = {}) {
  return createPiece({
    name, path, source: 'Models/test.ac',
    positions: [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1],
    indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7],
    ...fields,
  });
}

let order = 0;
const animation = fields => createAnimation({ xml: 'Models/test.xml', order: order++, ...fields });

// FlightGear's own reading of a piece, independent of the parts: every animation above it (animationStack), innermost
// first, at its property's value (`values`; a spin stays still), as SGRotateAnimation and SGTranslateAnimation do.
function flightGearPose(piece, animations, values) {
  const stack = animationStack(piece, animations);
  let matrix = identity4();
  for (const index of [...stack].reverse()) {
    const a = animations[index];
    if (a.type !== 'rotate' && a.type !== 'translate') continue;
    const value = animationOutput(a).at(values[normalizeProperty(a.property)] ?? 0);
    const step = a.type === 'rotate' ? rotationAbout(a.center, a.axis, value) : translationAlong(a.axis, value);
    matrix = multiply4(step, matrix);
  }
  return points(piece.positions).map(p => transformPoint(matrix, p));
}

const points = positions => Array.from({ length: positions.length / 3 },
  (_, i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]);
const close3 = (a, b) => a.forEach((value, i) => expect(value).toBeCloseTo(b[i], 5));
const farthest = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1], p[2] - b[i][2])));

describe('properties and recipe patterns', () => {
  it('reads a property as FlightGear resolves it, and a recipe pattern literally but for *', () => {
    expect(normalizeProperty('/gear/gear[0]/position-norm')).toBe('gear/gear/position-norm');
    expect(normalizeProperty('gear/gear[2]/position-norm')).toBe('gear/gear[2]/position-norm');
    const spoilers = propertyPattern('systems/fcs/spoiler-*/final-deg');
    expect(spoilers.test('systems/fcs/spoiler-l1/final-deg')).toBe(true);
    expect(spoilers.test('systems/fcs/spoiler-l1/x/final-deg')).toBe(false);
    const multiplay = propertyPattern('sim/multiplay/generic/float[12]');
    expect(multiplay.test('sim/multiplay/generic/float[12]')).toBe(true);
    expect(multiplay.test('sim/multiplay/generic/float1')).toBe(false);
  });
});

describe('keys in t', () => {
  it('turns factor, offset and clip into exact keys, with a key at every bend', () => {
    const flap = animation({ type: 'rotate', objects: ['F'], factor: 40, offset: -5, min: 0, max: 30, axis: [1, 0, 0] });
    expect(stepKeys(flap, [[0, 0], [1, 1]])).toEqual([[0, 0], [0.125, 0], [0.875, 30], [1, 30]]);
  });

  it('reads an interpolation table in any order, ignoring factor and offset, and holds its ends', () => {
    // The REXO 737 MAX writes some tables backwards (1 → 45, 0.9 → 0).
    const cover = animation({ type: 'rotate', objects: ['C'], factor: 3, offset: 9, table: [[1, 45], [0.9, 0]],
      axis: [1, 0, 0] });
    expect(stepKeys(cover, [[0, 0], [1, 1]])).toEqual([[0, 0], [0.9, 0], [1, 45]]);
    // Two rows with one input: SGInterpTable keeps the later, so the output ramps up to it (no jump).
    const twice = animationOutput({ table: [[0, 0], [0.5, 0], [0.5, 10], [1, 10]] });
    expect([0.25, 0.5, 0.75].map(twice.at)).toEqual([5, 10, 10]);
  });

  it('composes the recipe\'s keys from t to the property with the step\'s table (a door that opens in transit)', () => {
    const door = animation({ type: 'rotate', objects: ['D'], table: [[0, 0], [1, -90]], axis: [1, 0, 0] });
    const sequence = [[0, 0], [0.15, 1], [0.85, 1], [1, 0]];
    expect(stepKeys(door, sequence)).toEqual([[0, 0], [0.15, -90], [0.85, -90], [1, 0]]);
    // A spoiler in degrees: t 0 … 1 is 0° … 50°; its actuator rod's table (A320) loses its collinear rows.
    const rod = animation({ type: 'translate', objects: ['R'], axis: [1, 0, 0],
      table: [[0, -0.02], [10, -0.008], [20, 0.004], [30, 0.016], [40, 0.024], [50, 0.033]] });
    const keys = stepKeys(rod, [[0, 0], [1, 50]]);
    expect(keys.map(([t]) => t)).toEqual([0, 0.6, 0.8, 1]);
    expect(keys.map(([, value]) => value)).toEqual([-0.02, 0.016, 0.024, 0.033].map(v => expect.closeTo(v, 12)));
  });

  it('drops collinear keys and, past the limit, the keys whose loss moves the step least', () => {
    expect(simplifyKeys([[0, 0], [0.25, 1], [0.5, 2], [1, 2], [1, 2]])).toEqual([[0, 0], [0.5, 2], [1, 2]]);
    const wavy = Array.from({ length: 21 }, (_, i) => [i / 20, Math.sin(i / 3) * 10 + (i === 7 ? 0.01 : 0)]);
    const { keys, error } = reduceKeys(wavy, MAX_KEYS);
    expect(keys).toHaveLength(MAX_KEYS);
    expect(keys[0]).toEqual(wavy[0]);
    expect(keys[MAX_KEYS - 1]).toEqual(wavy[20]);
    expect(error).toBeGreaterThan(0);
    expect(error).toBeLessThan(1.5);
  });
});

describe('the nesting of FlightGear\'s animations', () => {
  const pieces = {
    leg: box('Leg', 'Gear/Leg', [0, 0, 0], [1, 1, 1]),
    wheel: box('Wheel', 'Gear/Leg/Wheel', [0, 0, 0], [1, 1, 1]),
  };

  it('puts a parent\'s animations outside its kids\' and, at one object, the earlier outside the later', () => {
    const list = [
      animation({ type: 'rotate', objects: ['Wheel'], property: 'a', axis: [1, 0, 0], center: [0, 0, 0] }),
      animation({ type: 'rotate', objects: ['Leg'], property: 'b', axis: [1, 0, 0], center: [0, 0, 0] }),
      animation({ type: 'translate', objects: ['Wheel'], property: 'c', axis: [0, 0, 1] }),
      animation({ type: 'rotate', objects: ['Gear'], property: 'd', axis: [1, 0, 0], center: [0, 0, 0] }),
    ];
    expect(animationStack(pieces.wheel, list)).toEqual([3, 1, 0, 2]);
    expect(animationStack(pieces.leg, list)).toEqual([3, 1]);
  });

  it('puts an animation that names another\'s group right above that group, and a model-wide one outside all', () => {
    // A320: an animation with only a <name> groups two sibling objects; later ones animate the group by that name.
    const rod = box('Rod', 'Gear/Rod', [0, 0, 0], [1, 1, 1]);
    const arm = box('Arm', 'Gear/Arm', [0, 0, 0], [1, 1, 1]);
    const list = [
      animation({ type: 'rotate', objects: ['Rod'], property: 'a', axis: [1, 0, 0], center: [0, 0, 0] }),
      { ...animation({ type: 'group', objects: ['Rod', 'Arm'] }), name: 'Assembly' },
      animation({ type: 'translate', objects: ['Rod'], property: 'c', axis: [0, 0, 1] }),
      animation({ type: 'locked-track', objects: ['Assembly'], center: [0, 0, 0] }),
      animation({ type: 'rotate', objects: ['Assembly'], property: 'e', axis: [1, 0, 0], center: [0, 0, 0] }),
      animation({ type: 'rotate', objects: [], property: 'f', axis: [1, 0, 0], center: [0, 0, 0] }),
    ];
    // FlightGear: model ⊃ 5 ⊃ Gear ⊃ 0 ⊃ 3 ⊃ 4 ⊃ group 1 ⊃ 2 ⊃ Rod, and Gear ⊃ 3 ⊃ 4 ⊃ group 1 ⊃ Arm.
    expect(animationStack(rod, list)).toEqual([5, 0, 3, 4, 1, 2]);
    expect(animationStack(arm, list)).toEqual([5, 3, 4, 1]);
  });

  it('keeps an include\'s animations to its own pieces', () => {
    const left = box('Fan', 'EngineL/Fan', [0, 0, 0], [1, 1, 1]);
    const right = box('Fan', 'EngineR/Fan', [0, 0, 0], [1, 1, 1]);
    const list = [{ ...animation({ type: 'spin', objects: ['Fan'], property: 'n1', axis: [0, 1, 0] }),
      scope: 'EngineL' }];
    expect(animationStack(left, list)).toEqual([0]);
    expect(animationStack(right, list)).toEqual([]);
  });
});

describe('buildParts', () => {
  // A main gear: the leg swings up about its trunnion, its wheel steers (baked at a recipe value) and its shock absorber
  // sits at its static stroke; a door opens in transit, sliding and turning; a wing flexes the whole gear group (baked,
  // outside the live steps); an engine's fan spins; a fuselage stays put.
  const trunnion = [-3.8, -1.2, -0.9];
  function scene() {
    const pieces = [
      box('Fuselage', 'Fuselage', [-2, -20, -2], [2, 20, 2]),
      box('Leg', 'Gear/Leg', [-4, -1.4, -3.6], [-3.6, -1, -0.9]),
      box('Wheel', 'Gear/Leg/Wheel', [-4.3, -1.8, -4.1], [-3.3, -0.6, -3.1]),
      box('Axle', 'Gear/Leg/Axle', [-4.4, -1.3, -3.7], [-3.2, -1.1, -3.5]),
      box('Door', 'Gear/Door', [-4.4, -2, -1], [-3, -0.4, -0.9]),
      box('Fan', 'Engine/Fan', [-5.5, 3, -1.5], [-3.5, 3.2, 0.5]),
    ];
    const animations = [
      animation({ type: 'rotate', objects: ['Gear'], property: 'sim/systems/wingflexer/z-m', factor: 20,
        center: [0, 0, 0], axis: [0, 1, 0] }),
      animation({ type: 'rotate', objects: ['Leg'], property: 'gear/gear[1]/position-norm',
        table: [[0.2, -90], [0.8, 0]], center: trunnion, axis: [0, 1, 0] }),
      animation({ type: 'rotate', objects: ['Wheel', 'Axle'], property: 'sim/multiplay/generic/float[1]', factor: 30,
        center: [-3.8, -1.2, -3.6], axis: [0, 0, 1] }),
      animation({ type: 'translate', objects: ['Wheel', 'Axle'], property: 'gear/gear[1]/compression-norm',
        factor: -0.3, axis: [0, 0, 1] }),
      animation({ type: 'rotate', objects: ['Door'], property: 'gear/gear[1]/position-norm',
        table: [[0, 0], [0.15, 80], [0.85, 80], [1, 0]], center: [-4.4, -1.2, -0.95], axis: [0, 1, 0] }),
      animation({ type: 'translate', objects: ['Door'], property: 'gear/gear[1]/position-norm',
        table: [[0, 0], [0.8, 0.05]], axis: [0, 0, -1] }),
      animation({ type: 'spin', objects: ['Fan'], property: 'engines/engine[0]/n1', factor: -5,
        center: [-4.5, 3.1, -0.5], axis: [0, 1, 0] }),
      animation({ type: 'rotate', objects: ['Leg'], property: 'gear/gear[1]/rollspeed-ms', factor: 0.1,
        center: [0, 0, 0], axis: [1, 0, 0] }),
    ];
    return { pieces, animations };
  }
  const recipe = { bake: { 'sim/multiplay/generic/float[1]': 0.5, 'sim/systems/wingflexer/z-m': 0.1 },
    staticCompression: 0.4 };

  it('moves every piece at every t as FlightGear does, from the parked aircraft', () => {
    const { pieces, animations } = scene();
    const built = buildParts(pieces, animations, { recipe });
    expect(built.errors).toEqual([]);
    const fixed = { 'sim/multiplay/generic/float[1]': 0.5, 'sim/systems/wingflexer/z-m': 0.1,
      'gear/gear[1]/compression-norm': 0.4 };
    for (const t of [0, 0.1, 0.2, 0.37, 0.5, 0.8, 0.91, 1]) {
      const values = { ...fixed, 'gear/gear[1]/position-norm': t };
      built.pieces.forEach((piece, i) => {
        if (piece.name === 'Fan') return;
        const part = built.parts.find(p => p.id === piece.part);
        const matrix = part ? chainMatrix(part.chain, t) : identity4();
        const app = points(piece.positions).map(p => transformPoint(matrix, p));
        expect(farthest(app, flightGearPose(pieces[i], animations, values)), `${piece.name} at t ${t}`)
          .toBeLessThan(2e-5);
      });
    }
    // The geometry is the parked aircraft: every chain is the identity with the gear down.
    const identity = identity4();
    for (const part of built.parts.filter(p => p.chain)) {
      chainMatrix(part.chain, 1).forEach((value, i) => expect(value).toBeCloseTo(identity[i], 9));
    }
    expect(pieces[1].positions).not.toBe(built.pieces[1].positions);
  });

  // Modelos 3D v2 (PR 4): a gear's side stay, moved in FlightGear by a locked-track the parts cannot follow, rides its
  // leg's part (recipe.ride), so it folds with the leg instead of hanging out of the airframe with the gear up.
  it('moves a piece the recipe has ride another object exactly as that object, in its part', () => {
    const { pieces, animations } = scene();
    pieces.push(box('Stay', 'Gear/Stay', [-3.6, -1.3, -2], [-2.4, -1.1, -1.8]));
    animations.push(animation({ type: 'locked-track', objects: ['Stay'], center: [-2.4, -1.2, -1.8] }));
    const alone = buildParts(pieces, animations, { recipe });
    expect(alone.pieces.find(p => p.name === 'Stay').part).toBe(0);
    expect(alone.report.ignored.map(item => item.type)).toContain('locked-track');
    const built = buildParts(pieces, animations, { recipe: { ...recipe, ride: { Stay: 'Leg' } } });
    expect(built.errors).toEqual([]);
    const leg = built.pieces.find(p => p.name === 'Leg');
    const stay = built.pieces.find(p => p.name === 'Stay');
    expect(stay.part).toBe(leg.part);
    expect(stay.part).toBeGreaterThan(0);
    expect(built.report.ridden).toEqual([{ object: 'Stay', rides: 'Leg', moved: true }]);
    // PR 5: a rider FlightGear leaves static is told apart (the NOTICE does not say it moves by locked-track).
    const still = scene();
    still.pieces.push(box('Stay', 'Gear/Stay', [-3.6, -1.3, -2], [-2.4, -1.1, -1.8]));
    expect(buildParts(still.pieces, still.animations, { recipe: { ...recipe, ride: { Stay: 'Leg' } } }).report.ridden)
      .toEqual([{ object: 'Stay', rides: 'Leg', moved: false }]);
    // With the gear up it turns about the leg's trunnion as the leg does.
    const part = built.parts.find(p => p.id === stay.part);
    const up = chainMatrix(part.chain, 0);
    const legUp = flightGearPose(pieces[1], animations, { 'gear/gear[1]/position-norm': 0,
      'sim/multiplay/generic/float[1]': 0.5, 'sim/systems/wingflexer/z-m': 0.1 });
    expect(farthest(points(leg.positions).map(p => transformPoint(up, p)), legUp)).toBeLessThan(2e-5);
    // A ride the recipe cannot honour stops the build.
    expect(buildParts(pieces, animations, { recipe: { ...recipe, ride: { Stay: 'Nothing' } } }).errors)
      .toEqual(['Stay: the recipe has it ride Nothing, which no piece is named']);
    expect(buildParts(pieces, animations, { recipe: { ...recipe, ride: { Ghost: 'Leg' } } }).errors)
      .toEqual(['Ghost: the recipe has it ride Leg, but no piece has its name']);
  });

  it('shares a part between pieces with one chain and numbers the parts by driver, then by name', () => {
    const { pieces, animations } = scene();
    const { parts, pieces: out, report } = buildParts(pieces, animations, { recipe });
    expect(parts.map(({ id, name, kind, driver }) => ({ id, name, kind, driver }))).toEqual([
      { id: 1, name: 'Axle', kind: 'gear-leg', driver: 'gear' },
      { id: 2, name: 'Door', kind: 'gear-door', driver: 'gear' },
      { id: 3, name: 'Fan', kind: 'fan', driver: 'spin' },
    ]);
    // Wheel and axle steer and compress (baked into their geometry) inside the leg's swing: one part with the leg.
    expect(out.filter(p => p.part === 1).map(p => p.name)).toEqual(['Leg', 'Wheel', 'Axle']);
    expect(out.find(p => p.name === 'Fuselage').part).toBe(0);
    expect(report.byDriver).toEqual({ gear: 2, flap: 0, spoiler: 0, reverser: 0, spin: 1 });
    expect(report.parts.find(p => p.name === 'Axle').objects).toEqual(['Axle', 'Leg', 'Wheel']);
    const door = parts.find(p => p.name === 'Door');
    expect(door.chain.map(step => step.op)).toEqual(['translate', 'rotate']);
    expect(door.chain[1].keys).toEqual([[0, 0], [0.15, 80], [0.85, 80], [1, 0]]);
  });

  it('spins a fan about its centre, the way its factor turns, with its blades from the recipe, its geometry or a default', () => {
    const { pieces, animations } = scene();
    const fan = buildParts(pieces, animations, { recipe: { ...recipe, blades: { Fan: 22 } } }).parts.find(p => p.kind === 'fan');
    expect(fan).toEqual({ id: 3, name: 'Fan', kind: 'fan', driver: 'spin', pivot: [-4.5, 3.1, -0.5], axis: [0, -1, 0],
      blades: 22 });
    const plain = buildParts(pieces, animations, { recipe });
    expect(plain.parts.find(p => p.kind === 'fan').blades).toBe(DEFAULT_BLADES.fan);
    expect(plain.report.parts.find(p => p.kind === 'fan').bladesFrom).toBe('default');
  });

  it('reports what it baked and why, and what it could not follow', () => {
    const { pieces, animations } = scene();
    const tracked = [...animations, animation({ type: 'locked-track', objects: ['Door'], center: [0, 0, 0] })];
    const { report } = buildParts(pieces, tracked, { recipe });
    const why = Object.fromEntries(report.baked.map(item => [normalizeProperty(item.property), item.why]));
    expect(why).toEqual({
      'sim/systems/wingflexer/z-m': 'recipe', 'sim/multiplay/generic/float[1]': 'recipe',
      'gear/gear[1]/compression-norm': 'static', 'gear/gear[1]/rollspeed-ms': 'default',
    });
    expect(report.baked.find(item => item.why === 'static')).toMatchObject({ value: 0.4, output: expect.closeTo(-0.12, 12),
      objects: ['Axle', 'Wheel'] });
    expect(report.ignored).toEqual([{ type: 'locked-track', property: null, objects: ['Door'], why: 'unsupported' }]);
  });

  it('stops at a chain that follows two drivers, unless the recipe bakes one', () => {
    const pieces = [box('Flap', 'Wing/Flap', [0, 0, 0], [1, 1, 1])];
    const animations = [
      animation({ type: 'rotate', objects: ['Wing'], property: 'gear/gear/position-norm', factor: 10, center: [0, 0, 0],
        axis: [1, 0, 0] }),
      animation({ type: 'rotate', objects: ['Flap'], property: 'surface-positions/flap-pos-norm', factor: 30,
        center: [0, 0, 0], axis: [1, 0, 0] }),
    ];
    const broken = buildParts(pieces, animations);
    expect(broken.errors).toHaveLength(1);
    expect(broken.errors[0]).toMatch(/^Flap: follows more than one driver: flap .*gear .*bake one in the recipe$/);
    expect(broken.parts).toEqual([]);
    const fixed = buildParts(pieces, animations, { recipe: { bake: { 'gear/gear/position-norm': 1 } } });
    expect(fixed.errors).toEqual([]);
    expect(fixed.parts).toMatchObject([{ id: 1, kind: 'flap', driver: 'flap' }]);
  });

  it('fixes one animation of some objects at a value (recipe.bakeAnimations), not the others of its property', () => {
    // Modelos 3D v2 (PR 6): the 777's bogie tilts for the retraction under the leg's own swing, both on gear[1].
    const pieces = [box('Bogie', 'Leg/Bogie', [0, 0, -3], [1, 2, -2.5]), box('Leg', 'Leg', [0, 0, -2.5], [0.2, 0.2, 0])];
    const animations = [
      animation({ type: 'rotate', objects: ['Leg'], property: 'gear/gear[1]/position-norm', factor: -80, offset: 80,
        center: [0, 0, 0], axis: [0, 1, 0] }),
      animation({ type: 'rotate', objects: ['Bogie'], property: 'gear/gear[1]/position-norm', table: [[0.95, -18], [1, 0]],
        center: [0, 1, -2.75], axis: [1, 0, 0] }),
    ];
    const free = buildParts(pieces, animations);
    expect(free.parts.find(part => part.name === 'Bogie').chain).toHaveLength(2);
    const level = buildParts(pieces, animations,
      { recipe: { bakeAnimations: [{ objects: ['Bogie'], property: 'gear/gear[1]/position-norm', value: 1 }] } });
    expect(level.errors).toEqual([]);
    const bogie = level.parts.find(part => part.name === 'Bogie');
    expect(bogie.chain).toHaveLength(1);
    expect(level.parts.find(part => part.name === 'Leg')).toBeUndefined();
    expect(bogie.chain[0].keys).toEqual([[0, 80], [1, 0]]);
    const unused = buildParts(pieces, animations,
      { recipe: { bakeAnimations: [{ objects: ['Wheel'], property: 'gear/gear[1]/position-norm', value: 1 }] } });
    expect(unused.errors).toEqual(['the recipe bakes gear/gear[1]/position-norm of Wheel, but no animation of those '
      + 'objects has it']);
  });

  it('merges two turns about one hinge and stops past four steps', () => {
    const pieces = [box('Slat', 'Slat', [0, 0, 0], [1, 1, 1])];
    const turn = (axis, extra = {}) => animation({ type: 'rotate', objects: ['Slat'], property: 'surface-positions/slat-pos-norm',
      factor: 10, center: [0, 0, 0], axis, ...extra });
    // The second turns the other way about an axis drawn the other way, from another point of the same hinge line.
    const merged = buildParts(pieces, [turn([1, 0, 0]), turn([-1, 0, 0], { factor: -5, center: [3, 0, 0] })]);
    expect(merged.parts[0].chain).toEqual([{ op: 'rotate', pivot: [3, 0, 0], axis: [-1, 0, 0], keys: [[0, 0], [1, -15]] }]);
    expect(merged.parts[0].kind).toBe('slat');
    const many = [0, 1, 2, 3, 4].map(i => turn(i % 2 ? [1, 0, 0] : [0, 1, 0], { center: [i, 0, 0] }));
    const broken = buildParts(pieces, many);
    expect(broken.errors).toEqual(['Slat: has 5 live steps (at most 4 after merging the steps on one line)']);
  });

  it('keeps the smallest parts at rest past the contract\'s limits', () => {
    const pieces = [1, 2, 3].map(size => box(`Spoiler${size}`, `Spoiler${size}`, [size * 10, 0, 0], [size * 11, size, 1]));
    const animations = pieces.map((piece, i) => animation({ type: 'rotate', objects: [piece.name],
      property: `controls/flight/spoiler-${i}`, factor: 40, center: [i * 10, 0, 0], axis: [0, 1, 0] }));
    const { parts, pieces: out, report } = buildParts(pieces, animations, { maxParts: 2 });
    expect(parts.map(p => p.name)).toEqual(['Spoiler2', 'Spoiler3']);
    expect(out.map(p => p.part)).toEqual([0, 1, 2]);
    expect(report.frozen).toEqual([{ name: 'Spoiler1', objects: ['Spoiler1'], driver: 'spoiler', sizeM: expect.any(Number),
      why: 'more than 2 parts' }]);
  });

  it('keeps both sides of a mirrored pair at rest when the limit falls between them', () => {
    const pieces = [
      box('RodL', 'RodL', [-5, 0, 0], [-4.9, 0.1, 0.1]), box('RodR', 'RodR', [4.9, 0, 0], [5, 0.1, 0.1]),
      box('SpoilerL', 'SpoilerL', [-6, 0, 0], [-4, 1, 0.1]), box('SpoilerR', 'SpoilerR', [4, 0, 0], [6, 1, 0.1]),
    ];
    const animations = pieces.map((piece, i) => animation({ type: 'rotate', objects: [piece.name],
      property: `controls/flight/spoiler-${i}`, factor: 40, center: [i, 0, 0], axis: [0, 1, 0] }));
    const { parts, report } = buildParts(pieces, animations, { maxParts: 3 });
    expect(parts.map(p => p.name)).toEqual(['SpoilerL', 'SpoilerR']);
    expect(report.frozen.map(f => f.name).sort()).toEqual(['RodL', 'RodR']);
  });

  it('follows Nasal and multiplayer properties only through the recipe, and warns of a spoiler in degrees', () => {
    const pieces = [box('FlapL1', 'FlapL1', [0, 0, 0], [1, 1, 1]), box('SpoilerL1', 'SpoilerL1', [0, 2, 0], [1, 3, 1])];
    const animations = [
      animation({ type: 'rotate', objects: ['FlapL1'], property: 'sim/multiplay/generic/float[12]', factor: -40,
        center: [0, 0, 0], axis: [0, 1, 0] }),
      animation({ type: 'rotate', objects: ['SpoilerL1'], property: 'systems/fcs/spoiler-l1/final-deg', factor: 1,
        center: [0, 2, 0], axis: [0, 1, 0] }),
    ];
    const plain = buildParts(pieces, animations);
    expect(plain.parts.map(p => p.driver)).toEqual(['spoiler']);
    expect(plain.report.warnings).toEqual([expect.stringMatching(/final-deg is not a 0–1 value; give its range/)]);
    const mapped = buildParts(pieces, animations, { recipe: { driverMap: {
      'sim/multiplay/generic/float[12]': 'flap', 'systems/fcs/spoiler-*/final-deg': { driver: 'spoiler', input: [0, 50] },
    } } });
    expect(mapped.report.warnings).toEqual([]);
    expect(mapped.parts.map(p => [p.name, p.driver, p.chain[0].keys])).toEqual([
      ['FlapL1', 'flap', [[0, 0], [1, -40]]], ['SpoilerL1', 'spoiler', [[0, 0], [1, 50]]],
    ]);
  });

  it('hands over parts the model contract takes: a pivot on every step, t strictly increasing, 0 at rest', () => {
    const { pieces, animations } = scene();
    // A door that snaps open: two table inputs a ten-millionth apart, one t once rounded.
    animations.push(animation({ type: 'rotate', objects: ['Hatch'], property: 'gear/gear[1]/position-norm',
      table: [[0, 0], [0.5, 0], [0.5000001, 10], [1, 10]], center: [3, 0, -2], axis: [0, 1, 0] }));
    animations.push(animation({ type: 'rotate', objects: ['Latch'], property: 'gear/gear[1]/position-norm',
      table: [[0, 0], [0.9999999, 10], [1, 0]], center: [3, 2, -2], axis: [0, 1, 0] }));
    pieces.push(box('Hatch', 'Gear/Hatch', [2.5, -0.5, -2.1], [3.5, 0.5, -2]));
    pieces.push(box('Latch', 'Gear/Latch', [2.5, 1.5, -2.1], [3.5, 2.5, -2]));
    const built = buildParts(pieces, animations, { recipe });
    expect(built.errors).toEqual([]);
    expect(validateModelExtras({ ...FIXTURE_EXTRAS, parts: built.parts })).toEqual([]);
    expect(built.parts.find(p => p.name === 'Door').chain[0]).toMatchObject({ op: 'translate', pivot: [0, 0, 0],
      keys: [[0, -0.05], [0.8, 0], [1, 0]] });
    expect(built.parts.find(p => p.name === 'Hatch').chain[0].keys)
      .toEqual([[0, -10], [0.5, -10], [0.500001, 0], [1, 0]]);
    // A latch that snaps shut in the gear's last ten-millionth: its keys step back from t = 1, the rest pose kept.
    expect(built.parts.find(p => p.name === 'Latch').chain[0].keys).toEqual([[0, 0], [0.999999, 10], [1, 0]]);
    expect(() => buildParts(pieces, animations, { recipe: { ...recipe, blades: { Fan: 22.5 } } }))
      .toThrow(/gives Fan 22.5 blades/);
    // More than a turn from rest: the contract cannot carry it.
    animations.push(animation({ type: 'rotate', objects: ['Hatch'], property: 'gear/gear[1]/position-norm',
      factor: 400, center: [3, 0, -2], axis: [1, 0, 0] }));
    expect(buildParts(pieces, animations, { recipe }).errors)
      .toEqual([expect.stringMatching(/^Hatch: turns by 400\.0° from its rest pose, more than the contract's one turn/)]);
  });

  it('places the parts with their model: pivots scaled and moved, a translation\'s metres scaled', () => {
    const { pieces, animations } = scene();
    const { parts } = buildParts(pieces, animations, { recipe });
    const offset = [0.5, -1.25, 4.1];
    const scale = 1.2;
    const placed = transformParts(parts, { offset, scale });
    const move = p => p.map((value, i) => value * scale + offset[i]);
    for (const [i, part] of parts.entries()) {
      if (part.driver === 'spin') {
        expect(placed[i].pivot).toEqual(move(part.pivot).map(v => Number(v.toFixed(6))));
        continue;
      }
      for (const t of [0, 0.3, 0.85, 1]) {
        for (const p of [[-4, -1.4, -3.6], [-3, -0.4, -0.9], [1, 2, 3]]) {
          const expected = move(transformPoint(chainMatrix(part.chain, t), p));
          const actual = transformPoint(chainMatrix(placed[i].chain, t), move(p));
          expect(Math.hypot(...actual.map((v, k) => v - expected[k])), `${part.name} at ${t}`).toBeLessThan(1e-5);
        }
      }
    }
    expect(validateModelExtras({ ...FIXTURE_EXTRAS, parts: placed })).toEqual([]);
    expect(() => transformParts(parts, { scale: 0 })).toThrow(/cannot place/);
  });

  it('takes the walker\'s stacks, innermost first, with the centre and axis of the frame each animation is read in', () => {
    const { pieces, animations } = scene();
    const nested = piece => [...animationStack(piece, animations)].reverse();
    const plain = buildParts(pieces, animations, { recipe });
    const given = buildParts(pieces, animations, { recipe, stacks: nested });
    expect(given.parts).toEqual(plain.parts);
    expect(given.pieces.map(p => p.part)).toEqual(plain.pieces.map(p => p.part));
    // The door's turn read in a sub-model's frame 2 m aft: its hinge goes with that frame.
    const turn = animations.findIndex(a => a.type === 'rotate' && a.objects.includes('Door'));
    const framed = buildParts(pieces, animations, { recipe, stacks: piece => nested(piece)
      .map(index => (index === turn ? { animation: index, center: [-4.4, -3.2, -0.95] } : index)) });
    expect(plain.parts.find(p => p.name === 'Door').chain[1].pivot[1]).toBe(-1.2);
    expect(framed.parts.find(p => p.name === 'Door').chain[1].pivot[1]).toBe(-3.2);
    expect(() => buildParts(pieces, animations, { recipe, stacks: () => [99] })).toThrow(/gave 99 for Fuselage/);
  });

  it('reads an animation without a property at its starting position, and an expression as 0', () => {
    const pieces = [box('Probe', 'Probe', [0, 0, 0], [1, 1, 1]), box('Vane', 'Vane', [0, 2, 0], [1, 3, 1])];
    const animations = [
      Object.assign(animation({ type: 'rotate', objects: ['Probe'], factor: 2, offset: 1, center: [0, 0, 0],
        axis: [0, 0, 1] }), { start: 10 }),
      Object.assign(animation({ type: 'rotate', objects: ['Vane'], factor: 2, offset: 1, center: [0, 2, 0],
        axis: [0, 0, 1] }), { expression: { op: 'property', value: 'orientation/alpha-deg' } }),
    ];
    const { report } = buildParts(pieces, animations);
    expect(report.baked.map(({ objects, value, output, why }) => ({ objects, value, output, why }))).toEqual([
      { objects: ['Probe'], value: 10, output: 21, why: 'constant' },
      { objects: ['Vane'], value: 0, output: 0, why: 'expression' },
    ]);
  });
});

describe('extra stacks (lights)', () => {
  // One gear rotation is the only step of a cable and the outer step of a side stay (under its own inner rotation);
  // a fixed tilt of the whole gear is baked at a value that is not zero.
  function scene() {
    const pieces = [
      box('Fuselage', 'Fuselage', [-2, -20, -2], [2, 20, 2]),
      box('Cable', 'Gear/Cable', [-4, -1.4, -3], [-3.8, -1.2, -1]),
      box('Stay', 'Gear/Stay', [-4.2, -1.4, -3], [-4, -1.2, -1]),
    ];
    const animations = [
      animation({ type: 'rotate', objects: ['Cable', 'Stay'], property: 'gear/gear[1]/position-norm',
        table: [[0, -90], [1, 0]], center: [-3.8, -1.2, -1], axis: [0, 1, 0] }),
      animation({ type: 'rotate', objects: ['Stay'], property: 'gear/gear[1]/position-norm',
        table: [[0, 30], [1, 0]], center: [-4, -1.3, -2], axis: [1, 0, 0] }),
      animation({ type: 'rotate', objects: ['Cable', 'Stay'], property: 'sim/systems/tilt', factor: 10,
        center: [0, 0, 0], axis: [0, 1, 0] }),
    ];
    const stacks = [[], [0, 2], [1, 0, 2]];
    return { pieces, animations, stacks };
  }

  it('gives a stack shared by several parts the part whose chain is its own, whatever the order of the pieces', () => {
    for (const reverse of [false, true]) {
      const { pieces, animations, stacks } = scene();
      const order = reverse ? [0, 2, 1] : [0, 1, 2];
      const built = buildParts(order.map(i => pieces[i]), animations, {
        recipe: { bake: { 'sim/systems/tilt': 0.5 } }, stacks: (piece, i) => stacks[order[i]],
        extraStacks: [[0, 2], [1, 0, 2], [2], []],
      });
      expect(built.errors).toEqual([]);
      const partOf = name => built.pieces.find(piece => piece.name === name).part;
      expect(partOf('Cable')).not.toBe(partOf('Stay'));
      expect(built.extra.map(item => item.part)).toEqual([partOf('Cable'), partOf('Stay'), 0, 0]);
    }
  });

  it('poses an extra stack as its pieces: the baked steps and the rest of the chain', () => {
    const { pieces, animations, stacks } = scene();
    const built = buildParts(pieces, animations, {
      recipe: { bake: { 'sim/systems/tilt': 0.5 } }, stacks: (piece, i) => stacks[i], extraStacks: [[0, 2], [2], []],
    });
    // A point of the cable, carried as the cable's own corner is.
    const corner = [-4, -1.4, -3];
    const posed = built.pieces.find(piece => piece.name === 'Cable').positions;
    close3(transformPoint(built.extra[0].matrix, corner), [posed[0], posed[1], posed[2]]);
    // Baked at 5°, away from the identity; the empty stack is the identity.
    close3(transformPoint(built.extra[1].matrix, [1, 0, 0]), transformPoint(rotationAbout([0, 0, 0], [0, 1, 0], 5), [1, 0, 0]));
    expect(built.extra[2].matrix).toEqual(identity4());
    // A light-only stack adds nothing to the report.
    expect(built.report.parts).toHaveLength(2);
  });
});

describe('kinds and blades', () => {
  it('names a part by its driver and its objects', () => {
    expect(partKind('gear', ['NLGAftDoorL', 'NLGAftDoorL.Inner'])).toBe('gear-door');
    expect(partKind('gear', ['mlg.coverL1'])).toBe('gear-door');
    expect(partKind('gear', ['MLGFittingL', 'MLGWheelsL', 'MLGWingDoorL1'])).toBe('gear-leg');
    expect(partKind('gear', ['NoseWheel'])).toBe('wheel');
    expect(partKind('flap', ['slat.L2', 'slat.L3'])).toBe('slat');
    expect(partKind('flap', ['FlapL1'])).toBe('flap');
    expect(partKind('flap', ['FairingL1'])).toBe('other');
    expect(partKind('spoiler', ['SpoilerL1'])).toBe('spoiler');
    expect(partKind('spoiler', ['SpoilerActuatorRodL1'])).toBe('other');
    expect(partKind('reverser', ['n1.reverser'])).toBe('reverser');
    expect(partKind('spin', ['n1.fan', 'n1.cone'], 'fan')).toBe('fan');
    expect(partKind('spin', ['Blades'], 'fan')).toBe('fan');
    expect(partKind('spin', ['Propeller'], 'propeller')).toBe('propeller');
    expect(partKind('spin', ['MainRotor'], null)).toBe('rotor');
    expect(partKind('spin', ['TailRotor'], 'rotor')).toBe('tail-rotor');
  });

  it('counts the blades of a fan from its outer ring', () => {
    // Five blades, each a strip of quads from radius 0.3 to 1.
    const positions = [];
    const indices = [];
    const quad = corners => {
      const at = positions.length / 3;
      positions.push(...corners.flat());
      indices.push(at, at + 1, at + 2, at, at + 2, at + 3);
    };
    const ring = (r, angle) => [r * Math.cos(angle), 0, r * Math.sin(angle)];
    for (let k = 0; k < 5; k += 1) {
      const a = (2 * Math.PI * k) / 5;
      const b = a + 0.25;
      for (const [r0, r1] of [[0.3, 0.475], [0.475, 0.65], [0.65, 0.825], [0.825, 1]]) {
        quad([ring(r0, a), ring(r1, a), ring(r1, b), ring(r0, b)]);
      }
    }
    const fan = createPiece({ name: 'Fan', positions, indices });
    expect(countBlades([fan], [0, 0, 0], [0, 1, 0])).toBe(5);
    // A disc is no fan: no credible count.
    const disc = createPiece({ name: 'Disc', positions: [1, 0, 0, 0, 0, 1, -1, 0, 0, 0, 0, -1], indices: [0, 1, 2, 0, 2, 3] });
    expect(countBlades([disc], [0, 0, 0], [0, 1, 0])).toBeNull();
  });
});

describe('slides joined to fit the contract (Modelos 3D v2, PR 5: recipe.mergeSlides)', () => {
  // An ATR-like main gear: down 0.5 m, swung 80°, aft 0.65 m (held to 0.3), down 0.1 m and turned 45°: five live steps.
  function gear() {
    const pieces = [box('Leg', 'Gear/Leg', [2, 0, -1], [2.2, 0.2, 0])];
    const along = (axis, table) => animation({ type: 'translate', objects: ['Leg'], property: 'gear/gear[1]/position-norm',
      table, axis });
    const turn = (axis, table, center) => animation({ type: 'rotate', objects: ['Leg'],
      property: 'gear/gear[1]/position-norm', table, center, axis });
    const animations = [
      along([0, 0, 1], [[0, 0.5], [1, 0]]),
      turn([0, 1, 0], [[0, -80], [0.2, -80], [1, 0]], [2, 0.1, 0]),
      along([0, 1, 0], [[0, -0.65], [0.3, -0.65], [1, 0]]),
      along([0, 0, 1], [[0, -0.1], [1, 0]]),
      turn([1, 0, 0], [[0, -45], [0.3, -45], [1, 0]], [2.1, 0, -0.5]),
    ];
    return { pieces, animations };
  }

  it('stops at five steps, and with mergeSlides joins the two neighbouring slides, exact down and up', () => {
    const { pieces, animations } = gear();
    expect(buildParts(pieces, animations).errors.join()).toMatch(/has 5 live steps/);
    const built = buildParts(pieces, animations, { recipe: { mergeSlides: true } });
    expect(built.errors).toEqual([]);
    const [part] = built.parts;
    expect(part.chain).toHaveLength(4);
    expect(built.report.parts[0].notes.join()).toMatch(/two slides joined into one \(off by up to 0\.0\d\d m/);
    for (const t of [0, 1]) {
      const values = { 'gear/gear[1]/position-norm': t };
      const app = points(built.pieces[0].positions).map(p => transformPoint(chainMatrix(part.chain, t), p));
      expect(farthest(app, flightGearPose(pieces[0], animations, values)), `t ${t}`).toBeLessThan(2e-5);
    }
  });

  it('joins two slides along the line of their largest travel, with the distance it is off', () => {
    const a = { op: 'translate', pivot: [0, 0, 0], axis: [1, 0, 0], keys: [[0, 2], [0.5, 2], [1, 0]] };
    const b = { op: 'translate', pivot: [0, 0, 0], axis: [0, 0, 1], keys: [[0, 1], [1, 0]] };
    const { step, error } = joinSlides(a, b);
    close3(step.axis, [2 / Math.sqrt(5), 0, 1 / Math.sqrt(5)]);
    expect(step.keys[0]).toEqual([0, expect.closeTo(Math.sqrt(5), 9)]);
    expect(step.keys.at(-1)).toEqual([1, 0]);
    // At t 0.5 the slides stand at (2, 0, 0.5), 0.45 m off the joined line (1.8, 0, 0.9).
    expect(error).toBeGreaterThan(0.3);
    expect(error).toBeLessThan(0.5);
    // Proportional slides join exactly.
    expect(joinSlides(a, { ...b, keys: [[0, 1], [0.5, 1], [1, 0]] }).error).toBeLessThan(1e-12);
  });
});
