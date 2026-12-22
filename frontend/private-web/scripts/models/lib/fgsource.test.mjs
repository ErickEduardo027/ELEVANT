// @vitest-environment node
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rotationAbout, transformPoint } from '../../../src/features/maps/aircraft/partsMath.js';
import {
  addAnimations, addedLights, layeredResolver, objectLights, placeOf, readFgModel, rescalePieces, skipAnimations,
  splitPieces,
} from './fgsource.mjs';
import { createPiece, dropPiece } from './model.mjs';
import { sourceFileLayout } from './notices.mjs';
import { openSources, readPins } from './sources.mjs';

// A pinned FlightGear aircraft written to a temporary sources folder (the layout of fetch-aircraft-sources.mjs), read
// end to end by readFgModel through openSources: the -set.xml, its model XML and AC3D, the gear's animations and a
// light under them.

const REPO = 'owner/plane';
const COMMIT = 'a'.repeat(40);

// An AC3D world of triangulated objects, each `{ name, vertices: [[x, y, z]] (AC3D frame), triangles: [[a, b, c]] }`.
function ac3d(objects) {
  const lines = ['AC3Db', 'MATERIAL "paint" rgb 0.8 0.8 0.8  amb 0.8 0.8 0.8  emis 0 0 0  spec 0 0 0  shi 0 trans 0',
    'OBJECT world', `kids ${objects.length}`];
  for (const object of objects) {
    lines.push('OBJECT poly', `name "${object.name}"`, `numvert ${object.vertices.length}`,
      ...object.vertices.map(v => v.join(' ')), `numsurf ${object.triangles.length}`);
    for (const triangle of object.triangles) {
      lines.push('SURF 0x10', 'mat 0', 'refs 3', ...triangle.map(i => `${i} 0 0`));
    }
    lines.push('kids 0');
  }
  return `${lines.join('\n')}\n`;
}

// A box between two AC3D corners: 8 vertices, 12 triangles facing out.
function box(name, [x0, y0, z0], [x1, y1, z1]) {
  return {
    name,
    vertices: [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1],
      [x0, y1, z1]],
    triangles: [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7],
      [2, 7, 6], [3, 0, 4], [3, 4, 7]],
  };
}

// The fuselage: a closed tube along AC3D x (the app's y) from −10 to 10 m, radius 2 m.
function tube(name) {
  const sides = 24;
  const rings = 21;
  const vertices = [];
  for (let r = 0; r < rings; r += 1) {
    for (let s = 0; s < sides; s += 1) {
      const angle = (2 * Math.PI * s) / sides;
      vertices.push([-10 + r, 2 * Math.cos(angle), 2 * Math.sin(angle)].map(v => Number(v.toFixed(6))));
    }
  }
  const triangles = [];
  for (let r = 0; r < rings - 1; r += 1) {
    for (let s = 0; s < sides; s += 1) {
      const a = r * sides + s;
      const b = r * sides + ((s + 1) % sides);
      triangles.push([a, b, b + sides], [a, b + sides, a + sides]);
    }
  }
  return { name, vertices, triangles };
}

// The gear leg is modelled retracted, along FlightGear x from −5 to −3 m under the fuselage (z −2 m); a strut beside it
// shares the leg's rotate but turns first by a rotate of its own. The taxi light hangs at the leg's end and only the
// shared rotate moves it. Gear down (at rest) is 90° of that rotate: the leg, the strut and the light are posed.
const FILES = {
  'Pl-set.xml': '<PropertyList><sim><model><path>Aircraft/Pl/Models/plane.xml</path></model></sim></PropertyList>',
  'Models/plane.xml': `<PropertyList>
    <path>plane.ac</path>
    <model><name>TaxiLight</name><path>Lights/taxi.xml</path><offsets><x-m>-3</x-m><z-m>-2</z-m></offsets></model>
    <animation><type>rotate</type><object-name>Strut</object-name>
      <property>gear/gear[0]/position-norm</property><factor>20</factor>
      <center><x-m>-4</x-m><z-m>-2</z-m></center><axis><y>1</y></axis></animation>
    <animation><type>rotate</type><object-name>LegL</object-name><object-name>Strut</object-name>
      <object-name>TaxiLight</object-name>
      <property>gear/gear[0]/position-norm</property><factor>90</factor>
      <center><x-m>-5</x-m><z-m>-2</z-m></center><axis><y>1</y></axis></animation>
  </PropertyList>`,
  'Models/plane.ac': ac3d([
    tube('Fuselage'),
    box('LegL', [-5, -2.15, -0.15], [-3, -1.85, 0.15]),
    box('Strut', [-4.6, -2.15, 0.35], [-3.4, -1.95, 0.55]),
  ]),
  'Models/Lights/taxi.xml': '<PropertyList><path>taxi.ac</path></PropertyList>',
  'Models/Lights/taxi.ac': 'AC3Db\n',
  LICENSE: 'GNU GENERAL PUBLIC LICENSE\n',
};

const RECIPE = {
  kind: 'fg', icao: 'TEST', name: 'Test plane', gear: 'model', cabin: { source: 'tabla' },
  sources: [{ role: 'model', repo: REPO, set: 'Pl-set.xml', licence: 'GPL-2.0-or-later', authors: ['Someone'],
    upstream: null, files: ['LICENSE'] }],
};

const sha256 = data => createHash('sha256').update(data).digest('hex');
const pinsOf = files => readPins({
  schema: 2,
  repositories: [{
    repo: REPO, commit: COMMIT,
    files: Object.entries(files).map(([file, text]) => ({
      path: file, role: 'model', bytes: Buffer.byteLength(text), sha256: sha256(text), licence: 'GPL-2.0-or-later',
      authors: 'Someone',
    })),
  }],
});

// AC3D → app: (−z, −x, y).
const acToApp = ([x, y, z]) => [-z, -x, y];

let root;
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'elevant-fgsource-'));
  for (const [file, text] of Object.entries(FILES)) {
    const target = path.join(root, ...sourceFileLayout(REPO, COMMIT, file).split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const bounds = positions => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      min[k] = Math.min(min[k], positions[i + k]);
      max[k] = Math.max(max[k], positions[i + k]);
    }
  }
  return [min, max];
};

describe('the pinned sources (sources.mjs openSources)', () => {
  it('reads a pinned file by its layout and remembers it; refuses an unpinned or a changed one', () => {
    const sources = openSources(root, pinsOf(FILES));
    expect(sources.read(REPO, 'LICENSE').toString()).toBe(FILES.LICENSE);
    expect([...sources.used.keys()]).toEqual([`${REPO}:LICENSE`]);
    expect(sources.commitOf(REPO)).toBe(COMMIT);
    expect(() => sources.read(REPO, 'README')).toThrow(/is not pinned/);
    expect(() => sources.commitOf('owner/other')).toThrow(/no file of owner\/other/);
    const resolver = sources.resolverOf(REPO);
    expect([resolver.exists('LICENSE'), resolver.exists('README'), resolver.read('README')]).toEqual([true, false, null]);

    const changed = openSources(root, pinsOf({ ...FILES, LICENSE: 'GNU LESSER GENERAL PUBLIC LICENSE\n' }));
    expect(() => changed.read(REPO, 'LICENSE')).toThrow(/is not the pinned file/);
    expect(() => readPins({ schema: 1, repositories: [] })).toThrow(/schema 2/);
  });

  it('builds nothing from a model whose files do not match their pins', () => {
    const changed = openSources(root, pinsOf({ ...FILES, 'Models/plane.xml': '<PropertyList/>' }));
    expect(() => readFgModel(RECIPE, changed)).toThrow(/Models\/plane\.xml is not the pinned file/);
  });
});

describe('a FlightGear model end to end (fgsource.mjs readFgModel)', () => {
  it('reads the pieces in the app frame, posed at rest, with their parts, and the light posed with its own part', () => {
    const sources = openSources(root, pinsOf(FILES));
    const model = readFgModel(RECIPE, sources);
    expect(model.errors).toEqual([]);
    const byName = Object.fromEntries(model.pieces.filter(p => p.keep !== false).map(p => [p.name, p]));
    expect(Object.keys(byName).sort()).toEqual(['Fuselage', 'LegL', 'Strut']);
    expect(byName.Fuselage.part).toBe(0);
    // The leg and the strut ride two parts: one shared rotate, but the strut turns first by its own.
    expect(byName.LegL.part).toBeGreaterThan(0);
    expect(byName.Strut.part).toBeGreaterThan(0);
    expect(byName.Strut.part).not.toBe(byName.LegL.part);
    expect(model.parts).toHaveLength(2);
    for (const part of model.parts) expect(part.driver).toBe('gear');

    // The leg is posed by the shared rotate at rest (gear down: 90°) about its top, (0, 5, −2) in the app frame.
    const retracted = box('LegL', [-5, -2.15, -0.15], [-3, -1.85, 0.15]).vertices.map(acToApp);
    const [posedMin, posedMax] = bounds(byName.LegL.positions);
    const pose = [90, -90].map(angle => rotationAbout([0, 5, -2], [1, 0, 0], angle))
      .find(matrix => {
        const [min, max] = bounds(retracted.flatMap(p => transformPoint(matrix, p)));
        return [...min, ...max].every((v, i) => Math.abs(v - [...posedMin, ...posedMax][i]) < 1e-3);
      });
    expect(pose).toBeDefined();

    // The taxi light: at the leg's end, moved as the leg is, riding the leg's part (never the strut's).
    const taxi = model.lights.filter(light => light.kind === 'taxi');
    expect(taxi).toHaveLength(1);
    expect(taxi[0].part).toBe(byName.LegL.part);
    transformPoint(pose, [0, 3, -2]).forEach((value, i) => expect(taxi[0].pos[i]).toBeCloseTo(value, 3));
    expect(Math.hypot(taxi[0].pos[0] - 0, taxi[0].pos[1] - 3, taxi[0].pos[2] + 2)).toBeGreaterThan(1);

    // Every file the build read is pinned and remembered (the notices list them).
    expect([...sources.used.keys()].sort()).toEqual([
      `${REPO}:Models/Lights/taxi.ac`, `${REPO}:Models/Lights/taxi.xml`, `${REPO}:Models/plane.ac`,
      `${REPO}:Models/plane.xml`, `${REPO}:Pl-set.xml`,
    ]);
  });
});

describe('lights on objects of the model (objectLights, recipe.lights.objects)', () => {
  // A billboard quad (two triangles) centred at (x, y, z).
  const quad = (name, [x, y, z], part = 0) => createPiece({
    name, material: { name: 'emit' }, part,
    positions: [x - 0.1, y, z - 0.1, x + 0.1, y, z - 0.1, x + 0.1, y, z + 0.1, x - 0.1, y, z + 0.1],
    indices: [0, 1, 2, 0, 2, 3],
  });

  it('places each at the centre of its object, dropped or not, riding its part; directed kinds take their beam', () => {
    const pieces = [dropPiece(quad('rednav', [-18, -3, 1]), 'recipe:exclude'), quad('taxi_light', [0, 15, -2], 4)];
    const recipe = { lights: { objects: { rednav: 'nav-left', taxi_light: 'taxi' }, cone: { taxi: 30 } } };
    expect(objectLights(pieces, recipe)).toEqual([
      { kind: 'nav-left', pos: [-18, -3, 1], part: 0 },
      { kind: 'taxi', pos: [0, 15, -2], dir: [0, 0.981, -0.1951], coneDeg: 30, part: 4 },
    ]);
    expect(objectLights(pieces, {})).toEqual([]);
    expect(() => objectLights(pieces, { lights: { objects: { rednav: 'red' } } })).toThrow(/of kind red/);
    expect(() => objectLights(pieces, { lights: { objects: { greennav: 'nav-right' } } })).toThrow(/no piece/);
  });
});

describe('animations the recipe adds (addAnimations)', () => {
  it('joins each to the animations and puts it outermost on the stacks of its objects', () => {
    const pieces = [{ name: 'leg' }, { name: 'bay' }, { name: 'tire' }];
    const stacks = [[{ animation: 0, center: [0, 0, 0], axis: [0, 0, 1] }], [], []];
    const animations = [{ type: 'rotate', objects: ['leg'] }];
    const recipe = { addAnimations: [{ objects: ['leg', 'tire'], type: 'rotate', property: 'gear/gear[0]/position-norm',
      factor: 90, offset: -90, center: [0, 1, -1], axis: [1, 0, 0], why: 'pliega el tren' }] };
    const out = addAnimations(recipe, pieces, animations, stacks);
    expect(out.animations).toHaveLength(2);
    expect(out.animations[1]).toEqual({ type: 'rotate', objects: ['leg', 'tire'], property: 'gear/gear[0]/position-norm',
      factor: 90, offset: -90, center: [0, 1, -1], axis: [1, 0, 0], xml: 'recipe.addAnimations', order: 0, written: null });
    expect(out.stacks[0].map(item => item.animation)).toEqual([0, 1]);
    expect(out.stacks[1]).toEqual([]);
    expect(out.stacks[2]).toEqual([{ animation: 1, center: [0, 1, -1], axis: [1, 0, 0] }]);
    // The inputs stay as they were.
    expect(animations).toHaveLength(1);
    expect(stacks[0]).toHaveLength(1);
    expect(addAnimations({}, pieces, animations, stacks)).toEqual({ animations, stacks });
    expect(() => addAnimations({ addAnimations: [{ ...recipe.addAnimations[0], objects: ['wing'] }] }, pieces,
      animations, stacks)).toThrow(/animates wing, but no piece/);
  });
});

describe('animations the recipe skips (skipAnimations)', () => {
  it('takes every animation that names a left-out object off every stack', () => {
    // The c172p: the blurred disc spins the spinner a second time with the blades.
    const animations = [
      { type: 'spin', objects: ['Propeller', 'Spinner'] },
      { type: 'spin', objects: ['Propeller.Fast', 'Spinner'] },
      { type: 'blend', objects: ['Propeller.Fast'] },
    ];
    const stacks = [[{ animation: 0 }], [{ animation: 0 }, { animation: 1 }], [{ animation: 1 }, { animation: 2 }]];
    const recipe = { skipAnimations: [{ object: 'Propeller.Fast', why: 'el disco borroso' }] };
    expect(skipAnimations(recipe, animations, stacks)).toEqual([[{ animation: 0 }], [{ animation: 0 }], []]);
    expect(stacks[1]).toHaveLength(2);
    expect(skipAnimations({}, animations, stacks)).toBe(stacks);
    expect(() => skipAnimations({ skipAnimations: [{ object: 'Rotor', why: '' }] }, animations, stacks))
      .toThrow(/skips the animations of Rotor, but none names it/);
  });
});

describe('lights the recipe adds (lights.add) and donor repositories (layeredResolver)', () => {
  it('adds rigid lights, a directed kind with its default beam', () => {
    expect(addedLights({ lights: { add: [{ kind: 'landing-left', pos: [-2, 5, -0.5], why: 'x' },
      { kind: 'nav-tail', pos: [0, -20, 1], why: 'y' }], cone: { 'landing-left': 30 } } })).toEqual([
      { kind: 'landing-left', pos: [-2, 5, -0.5], dir: [0, 0.995, -0.0998], coneDeg: 30, part: 0 },
      { kind: 'nav-tail', pos: [0, -20, 1], part: 0 },
    ]);
    expect(addedLights({})).toEqual([]);
    expect(() => addedLights({ lights: { add: [{ kind: 'lamp', pos: [0, 0, 0] }] } })).toThrow(/of kind lamp/);
  });

  it('reads a path from the first repository that pins it', () => {
    const files = { 'a/x': { 'Models/plane.ac': 'A', 'LICENSE': 'LA' }, 'b/y': { 'Models/wing.ac': 'B', 'LICENSE': 'LB' } };
    const sources = { resolverOf: repo => ({ exists: p => p in files[repo], read: p => files[repo][p] ?? null }) };
    const resolver = layeredResolver(sources, ['a/x', 'b/y']);
    expect([resolver.read('Models/plane.ac'), resolver.read('Models/wing.ac'), resolver.read('LICENSE')])
      .toEqual(['A', 'B', 'LA']);
    expect([resolver.exists('Models/wing.ac'), resolver.exists('Models/tail.ac'), resolver.read('Models/tail.ac')])
      .toEqual([true, false, null]);
  });
});

describe('a model assembled from groups of objects (Modelos 3D v2, PR 5: sources with objects and offsetM)', () => {
  it('takes only the named objects of each source and moves a group with its animations and lights', () => {
    const sources = openSources(root, pinsOf(FILES));
    const whole = readFgModel(RECIPE, openSources(root, pinsOf(FILES)));
    const [own] = RECIPE.sources;
    const recipe = {
      ...RECIPE,
      sources: [
        { ...own, objects: ['LegL', 'Strut'], offsetM: [0, 2, 0] },
        { ...own, objects: ['Fuselage'] },
      ],
    };
    const model = readFgModel(recipe, sources);
    expect(model.errors).toEqual([]);
    const kept = model.pieces.filter(p => p.keep !== false);
    expect(kept.map(p => p.name).sort()).toEqual(['Fuselage', 'LegL', 'Strut']);
    const byName = list => Object.fromEntries(list.filter(p => p.keep !== false).map(p => [p.name, p]));
    const [before, after] = [byName(whole.pieces), byName(model.pieces)];
    // The legs, posed at rest about their moved centres, are where they were, 2 m toward the nose; the fuselage stays.
    for (const name of ['LegL', 'Strut']) {
      const [[min0, max0], [min1, max1]] = [before[name], after[name]].map(piece => bounds(piece.positions));
      [0, 1, 2].forEach(k => {
        expect(min1[k]).toBeCloseTo(min0[k] + (k === 1 ? 2 : 0), 4);
        expect(max1[k]).toBeCloseTo(max0[k] + (k === 1 ? 2 : 0), 4);
      });
    }
    expect(bounds(after.Fuselage.positions)).toEqual(bounds(before.Fuselage.positions));
    expect(model.parts).toHaveLength(2);
    // The first source's light moves with it and still rides the leg's part.
    const [taxi] = model.lights.filter(light => light.kind === 'taxi');
    const [was] = whole.lights.filter(light => light.kind === 'taxi');
    expect(taxi.part).toBe(after.LegL.part);
    taxi.pos.forEach((value, k) => expect(value).toBeCloseTo(was.pos[k] + (k === 1 ? 2 : 0), 3));
  });

  it('stops when a source names no object it has', () => {
    const recipe = { ...RECIPE, sources: [{ ...RECIPE.sources[0], objects: ['Wing'] }] };
    expect(() => readFgModel(recipe, openSources(root, pinsOf(FILES)))).toThrow(/none of its objects/);
  });
});

describe('a donor\'s piece fitted onto another wing (placeOf, a source\'s placeM: PR 6, the A330-900\'s sharklets)', () => {
  it('takes fromM to toM and scales each axis about it', () => {
    const place = placeOf({ fromM: [30, -9, 4], toM: [29, -13, 0.5], scale: [1, 0.5, 2] });
    expect(place([30, -9, 4])).toEqual([29, -13, 0.5]);
    expect(place([31, -7, 5])).toEqual([30, -12, 2.5]);
    expect(placeOf(undefined)).toBeNull();
    expect(() => placeOf({ fromM: [0, 0, 0], toM: [0, 0, 0], scale: [1, 0, 1] })).toThrow(/placeM/);
    expect(() => placeOf({ fromM: [0, 0], toM: [0, 0, 0], scale: [1, 1, 1] })).toThrow(/placeM/);
  });

  it('moves a source\'s objects with their animations, before its offset', () => {
    const recipe = { ...RECIPE, sources: [{ ...RECIPE.sources[0], objects: ['LegL', 'Strut'],
      placeM: { fromM: [0, 0, 0], toM: [0, 0, 0], scale: [1, 1, 1] }, offsetM: [0, 2, 0] }] };
    const offsetOnly = { ...RECIPE, sources: [{ ...RECIPE.sources[0], objects: ['LegL', 'Strut'], offsetM: [0, 2, 0] }] };
    const [placed, moved] = [recipe, offsetOnly].map(r => readFgModel(r, openSources(root, pinsOf(FILES))));
    expect(placed.errors).toEqual([]);
    const keptOf = model => model.pieces.filter(p => p.keep !== false).map(p => [p.name, Array.from(p.positions)]);
    expect(keptOf(placed)).toEqual(keptOf(moved));
    expect(placed.parts).toEqual(moved.parts);
  });
});

describe('islands split off into pieces of their own (splitPieces, recipe.splits)', () => {
  // A body triangle above, and two skid triangles below sharing a corner: one island.
  const body = createPiece({
    name: 'fuselage_0', path: 'grp/fuselage_0',
    positions: [0, 0, 1, 1, 0, 1, 0, 1, 1, -1, 0, -1, -1, 1, -1, -1, 2, -1, -1, 2, -1.2],
    indices: [0, 1, 2, 3, 4, 5, 3, 5, 6],
  });
  const rule = { match: /^fuselage_/, as: 'Skids', box: { min: [-2, -2, -2], max: [2, 3, 0] }, why: 'test' };

  it('moves the islands wholly inside the box, keeping the material and the stack', () => {
    const { pieces, stacks, moved } = splitPieces({ splits: [rule] }, [body], [['stack']]);
    expect(pieces.map(piece => [piece.name, piece.path, piece.indices.length / 3]))
      .toEqual([['fuselage_0', 'grp/fuselage_0', 1], ['Skids', 'grp/Skids', 2]]);
    expect(Array.from(pieces[1].positions)).toEqual([-1, 0, -1, -1, 1, -1, -1, 2, -1, -1, 2, Math.fround(-1.2)]);
    expect(stacks).toEqual([['stack'], ['stack']]);
    expect(moved).toEqual([{ as: 'Skids', triangles: 2 }]);
  });

  it('leaves an island that crosses the box and refuses a rule that moves nothing', () => {
    expect(() => splitPieces({ splits: [{ ...rule, box: { min: [-2, -2, -2], max: [2, 1.5, 0] } }] }, [body], [[]]))
      .toThrow(/no island lies in its box/);
    expect(splitPieces({}, [body], [[]]).pieces).toEqual([body]);
  });
});

describe('the pieces of a file rescaled about a centre (rescalePieces, recipe.rescale)', () => {
  it('scales the pieces of the matching files only, and refuses a rule no piece matches', () => {
    const tail = createPiece({ name: 'blade', source: 'Models/TailRotor/blade.ac', positions: [1, 2, 3, 3, 2, 1, 1, 1, 1],
      indices: [0, 1, 2] });
    const body = createPiece({ name: 'body', source: 'Models/body.ac', positions: [1, 2, 3, 3, 2, 1, 1, 1, 1],
      indices: [0, 1, 2] });
    const rule = { file: /^Models\/TailRotor\//, factor: 0.5, center: [1, 1, 1] };
    const [scaled, same] = rescalePieces({ rescale: [rule] }, [tail, body]);
    expect(Array.from(scaled.positions)).toEqual([1, 1.5, 2, 2, 1.5, 1, 1, 1, 1]);
    expect(same).toBe(body);
    expect(() => rescalePieces({ rescale: [rule] }, [body])).toThrow(/no piece comes from it/);
  });
});
