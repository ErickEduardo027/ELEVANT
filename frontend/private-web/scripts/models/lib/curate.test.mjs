// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  REASONS, SKIN_NAMES, cleanTriangles, curate, curationNotes, dropStrayTriangles, hullProfile, insideHull, nameRule, pieceInsideHull,
  pieceSize, sectionProfile, sourceIsOutside,
} from './curate.mjs';
import { createPiece, dropPiece } from './model.mjs';

// An axis-aligned box: 8 corners, 12 triangles.
function boxMesh([cx, cy, cz], size) {
  const [sx, sy, sz] = Array.isArray(size) ? size : [size, size, size];
  const positions = [];
  for (let i = 0; i < 8; i += 1) {
    positions.push(cx + (i & 1 ? sx : -sx) / 2, cy + (i & 2 ? sy : -sy) / 2, cz + (i & 4 ? sz : -sz) / 2);
  }
  const quads = [[0, 2, 6, 4], [1, 5, 7, 3], [0, 4, 5, 1], [2, 3, 7, 6], [0, 1, 3, 2], [4, 6, 7, 5]];
  return { positions, indices: quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]) };
}

const piece = (name, { path = name, material = 'skin', transparency = 0, at = [0, 0, 0], size = 0.2 } = {}) =>
  createPiece({ name, path, material: { name: material, transparency }, ...boxMesh(at, size) });

const mesh = (name, positions, indices) => createPiece({ name, material: { name: 'skin' }, positions, indices });

// A square of two triangles at height y, with a copy of the first (the same turn), its two-sided twin (the other
// turn), a triangle with two corners 0.01 mm apart and one without area.
const plate = (name = 'plate', y = 0) => mesh(name,
  [0, y, 0, 1, y, 0, 1, y + 1, 0, 0, y + 1, 0, 0.00001, y, 0, 2, y, 0],
  [0, 1, 2, 0, 2, 3, 1, 2, 0, 0, 2, 1, 0, 4, 2, 0, 1, 5]);

// A fuselage: a tube of radius 2 m along y from −10 to 10 (48 sides, rings every 0.5 m) without the quads of a door
// on its left (172.5°–202.5° around, y 2–4), and a fin: a plate x = 0 from z 2 to 6 over y −10 to −6.
function tube(name = 'fuselage') {
  const sides = 48;
  const rings = 40;
  const positions = [];
  const indices = [];
  for (let j = 0; j <= rings; j += 1) {
    for (let i = 0; i < sides; i += 1) {
      const angle = (i / sides) * 2 * Math.PI;
      positions.push(2 * Math.cos(angle), -10 + j * 0.5, 2 * Math.sin(angle));
    }
  }
  const at = (j, i) => j * sides + (i % sides);
  for (let j = 0; j < rings; j += 1) {
    const y = -10 + (j + 0.5) * 0.5;
    for (let i = 0; i < sides; i += 1) {
      const middle = ((i + 0.5) / sides) * 360;
      if (y > 2 && y < 4 && middle > 170 && middle < 200) continue;
      indices.push(at(j, i), at(j, i + 1), at(j + 1, i + 1), at(j, i), at(j + 1, i + 1), at(j + 1, i));
    }
  }
  const fin = positions.length / 3;
  positions.push(0, -10, 2, 0, -6, 2, 0, -6, 6, 0, -10, 6);
  indices.push(fin, fin + 1, fin + 2, fin, fin + 2, fin + 3);
  return createPiece({ name, material: { name: 'skin' }, positions, indices });
}

const outcome = result => result.pieces.map(p => [p.name, p.keep, p.reason ?? null]);

describe('curation by names, materials and recipe (curate.mjs, rules 0–2)', () => {
  it('drops the effects and keeps the physical pieces whose names hold the same words', () => {
    for (const name of [
      'Shadow', 'LightCone.L', 'halo.wing', 'lpropblur', 'propdisc', 'Light.fx', 'LightFX', 'exhaust.flame',
      'HeatExhaust', 'HotSpot', 'pick.door', 'Collision', 'dummy.001', 'Helper', 'Reflection', 'Glare', 'vapour.trail',
      'TaxiBeam',
    ]) {
      expect(nameRule(name), name).toBe(REASONS.effect);
    }
    for (const name of [
      'n1.exhaust', 'ExhaustCFM56L', 'apu.exhaust', 'Flexbeam', 'StaticDischarger', 'StaticDiscL', 'BeaconOffX',
      'Antenna', 'Fuselage', 'Glareshield_1', '',
    ]) {
      expect(nameRule(name), name).toBeNull();
    }
  });

  it('drops the interior and keeps the outside pieces whose names say interior, panel or pilot', () => {
    for (const name of [
      'interior.fwd', 'CockpitSeatL', 'overhead.panel', 'Yoke', 'AftLav', 'cabin.windows.inner', 'mcp', 'Galley1',
      'cabin.floor', 'instrument.panel',
    ]) {
      expect(nameRule(name), name).toBe(REASONS.interior);
    }
    for (const name of [
      'n1.interior', 'IntakeInterior', 'n1.panel', 'NLGFittingPanel', 'AccessPanelL', 'CockpitWindows', 'cabin.windows',
      'gpu.pilot-call', 'SlaveLinkL1', 'lowerpanel', 'cabindoor', 'Cabin', 'door_cabin01.001',
    ]) {
      expect(nameRule(name), name).toBeNull();
    }
  });

  it('lets a source file of the outside and a shader group keep their pieces', () => {
    expect(sourceIsOutside('Models/CRJ700-engine.ac')).toBe(true);
    expect(sourceIsOutside('Models\\LWing.ac')).toBe(true);
    expect(sourceIsOutside('Models/Fuselage/res/A320-216.ac')).toBe(false);
    expect(sourceIsOutside('')).toBe(false);
    expect(nameRule('Interior', { outside: true })).toBeNull();
    expect(nameRule('effect-group', { group: true })).toBeNull();
    expect(nameRule('effect-group')).toBe(REASONS.effect);
    const result = curate([
      createPiece({
        name: 'Interior', source: 'Models/CRJ700-engine.ac', material: { name: 'skin' }, ...boxMesh([0, 0, 0], 0.2),
      }),
      piece('pw.nacelle0', { path: 'effect-group/engine0/pw.nacelle0', at: [1, 0, 0] }),
      piece('iCone', { path: 'engine.1/shadow/iCone', at: [2, 0, 0] }),
      piece('Glareshield_1', { path: 'cockpit/Glareshield/Glareshield_1', at: [3, 0, 0] }),
    ]);
    expect(outcome(result)).toEqual([
      ['Interior', true, null],
      ['pw.nacelle0', true, null],
      ['iCone', false, REASONS.effect],
      ['Glareshield_1', false, REASONS.interior],
    ]);
  });

  it('applies the recipe first: an override with keep, then exclude, then include, then the names of the groups', () => {
    const list = [
      ['halo.L'], ['Fuselage.001'], ['overlay.fuse1'], ['Plane', { material: 'overlay' }],
      ['Object.9', { path: 'Placards/Object.9' }], ['interior.fwd'], ['X'], ['Object.10', { path: 'Shadow/Object.10' }],
      ['n1.fan'],
    ];
    const pieces = list.map(([name, options = {}], i) => piece(name, { at: [i, 50, 0], ...options }));
    const result = curate(pieces, {
      overrides: [
        { match: 'halo.L', keep: true },
        { match: 'Fuselage.001', keep: false, reason: 'recipe:livery' },
        { match: 'X', keep: true },
        { match: 'n1.fan', surface: 'dark' },
      ],
      exclude: [/^overlay\./, { material: /^overlay/ }, 'Placards', 'X'],
      include: ['interior.fwd'],
    });
    expect(outcome(result)).toEqual([
      ['halo.L', true, null],
      ['Fuselage.001', false, 'recipe:livery'],
      ['overlay.fuse1', false, REASONS.exclude],
      ['Plane', false, REASONS.exclude],
      ['Object.9', false, REASONS.exclude],
      ['interior.fwd', true, null],
      ['X', true, null],
      ['Object.10', false, REASONS.effect],
      ['n1.fan', true, null],
    ]);
  });

  it('drops invisible materials and keeps glass and lenses whatever their transparency', () => {
    const list = [
      ['Object.4', { material: 'Invisible' }], ['Object.5', { transparency: 0.97 }], ['Object.6', { material: 'Null.001' }],
      ['Windsheild', { material: 'glass', transparency: 1 }], ['navglass.sharklet', { material: 'glass', transparency: 1 }],
      ['Object.7', { material: 'glass', transparency: 1 }], ['Object.8', { material: 'tint', transparency: 0.5 }],
    ];
    const result = curate(list.map(([name, options], i) => piece(name, { at: [i, 50, 0], ...options })));
    expect(outcome(result)).toEqual([
      ['Object.4', false, REASONS.invisible],
      ['Object.5', false, REASONS.invisible],
      ['Object.6', false, REASONS.invisible],
      ['Windsheild', true, null],
      ['navglass.sharklet', true, null],
      ['Object.7', true, null],
      ['Object.8', true, null],
    ]);
  });

  it('leaves a piece that came in dropped as it came', () => {
    const result = curate([dropPiece(piece('gear.select'), 'fg:select'), piece('Object.1', { at: [3, 0, 0] })]);
    expect(outcome(result)).toEqual([['gear.select', false, 'fg:select'], ['Object.1', true, null]]);
    expect(result.stats.byReason['fg:select'])
      .toEqual({ pieces: 1, triangles: 12, names: ['gear.select'], piecesByName: { 'gear.select': 1 } });
  });
});

describe('the hull (curate.mjs, rule 3)', () => {
  it('cuts the skin every 0.25 m and fills its openings around the circle, not its fin', () => {
    expect(SKIN_NAMES.test('Fuselage.001')).toBe(true);
    expect(SKIN_NAMES.test('fuselage.L')).toBe(true);
    expect(SKIN_NAMES.test('belly')).toBe(true);
    expect(SKIN_NAMES.test('Fuselage.Placards')).toBe(false);
    expect(SKIN_NAMES.test('nose-gear')).toBe(false);

    const hull = hullProfile([tube()]);
    expect([hull.yMin, hull.yMax, hull.stations.length]).toEqual([-10, 10, 81]);
    const door = hull.stations.find(station => station.y === 3);
    expect(Array.from(door.radius).every(r => r > 1.85 && r < 2.15)).toBe(true);
    // In the doorway, inside; out of it, outside.
    expect(insideHull(hull, -1.5, 3, 0)).toBe(true);
    expect(insideHull(hull, -2.5, 3, 0)).toBe(false);
    // Within 8 cm of the skin.
    expect(insideHull(hull, 0, 0, 1.96)).toBe(false);
    expect(insideHull(hull, 0, 0, 1.96, 0)).toBe(true);
    // Beside the fin, above the tube; beyond the nose.
    expect(insideHull(hull, 0.6, -8, 3)).toBe(false);
    expect(insideHull(hull, 0, 10.5, 0)).toBe(false);
    expect(insideHull(null, 0, 0, 0)).toBe(false);
    expect(hullProfile([])).toBeNull();
    expect(sectionProfile(Float64Array.of(0, 0, 1, 0))).toBeNull();
  });

  it('drops what is inside, not the skin, the gear, what an opening shows, safe pieces or what reaches the skin', () => {
    const result = curate([
      tube(),
      piece('Object.box', { size: 1 }),
      piece('Object.doorway', { at: [-1.5, 3, 0], size: 0.4 }),
      piece('Object.wall', { at: [0, 0, 1], size: [0.2, 0.2, 1.9] }),
      piece('Object.out', { at: [-2.5, 3, 0], size: 0.4 }),
      piece('Object.fin', { at: [0.6, -8, 3], size: 0.3 }),
      piece('mlg.bay', { at: [0, -1, -1], size: 0.5 }),
      piece('Object.11', { path: 'MLG/Object.11', at: [0, -3, -1], size: 0.5 }),
      piece('apu.exhaust', { at: [0, -9, 0], size: 0.3 }),
      piece('ULD45', { at: [0, 5, -1], size: 0.5 }),
    ], { include: ['ULD45'] });
    expect(result.dropped.map(p => [p.name, p.reason])).toEqual([
      ['Object.box', REASONS.hull], ['Object.doorway', REASONS.hull],
    ]);
    expect(result.stats.byReason[REASONS.hull]).toEqual({ pieces: 2, triangles: 24, names: ['Object.box', 'Object.doorway'],
      piecesByName: { 'Object.box': 1, 'Object.doorway': 1 } });
    const { axisZM, radiusM, halfWidthM, noseYM, tailYM } = result.fuselage;
    expect(axisZM).toBeCloseTo(0, 1);
    expect(radiusM).toBeCloseTo(2, 1);
    expect(halfWidthM).toBeCloseTo(2, 1);
    expect([noseYM, tailYM]).toEqual([10, -10]);
  });

  it('counts a piece inside by the share of its vertices, and needs a skin', () => {
    const hull = hullProfile([tube()]);
    const wall = piece('Object.wall', { at: [0, 0, 1], size: [0.2, 0.2, 1.9] });
    expect(pieceInsideHull(wall, hull)).toBe(false);
    expect(pieceInsideHull(wall, hull, { share: 0.5 })).toBe(true);
    const box = piece('Object.box', { size: 1 });
    expect(outcome(curate([tube('tube'), box], { skin: ['tube'] }))[1]).toEqual(['Object.box', false, REASONS.hull]);
    const unnamed = curate([tube('tube'), box]);
    expect(unnamed.dropped).toEqual([]);
    expect([unnamed.hull, unnamed.fuselage]).toEqual([null, null]);
  });
});

describe('triangles and size (curate.mjs, rules 4 and 5)', () => {
  it('cleans degenerate and duplicate triangles, keeps a two-sided pair and compacts the vertices', () => {
    const seen = new Set();
    const clean = cleanTriangles(plate(), seen);
    expect([clean.degenerate, clean.duplicate]).toEqual([2, 1]);
    expect(Array.from(clean.indices)).toEqual([0, 1, 2, 0, 2, 3, 0, 2, 1]);
    expect(clean.positions).toHaveLength(12);
    expect([seen.size, clean.added.size]).toEqual([0, 3]);
    const again = cleanTriangles(plate(), clean.added);
    expect([again.degenerate, again.duplicate, again.indices.length]).toEqual([2, 4, 0]);
  });

  it('drops a piece left without triangles; only the pieces kept count for the duplicates of the next', () => {
    const result = curate([
      piece('Object.a', { at: [5, 0, 0] }),
      piece('Object.b', { at: [5, 0, 0] }),
      mesh('Object.c', [0, 0, 0, 1, 0, 0, 2, 0, 0], [0, 1, 2]),
      mesh('Object.t', [0, 0, 9, 0.01, 0, 9, 0, 0.01, 9], [0, 1, 2]),
      mesh('Object.u', [0, 0, 9, 0.01, 0, 9, 0, 0.01, 9, 3, 0, 9], [0, 1, 2, 0, 3, 2]),
      plate(),
    ]);
    expect(result.pieces.map(p => [p.name, p.keep, p.reason ?? null, p.indices.length / 3])).toEqual([
      ['Object.a', true, null, 12],
      ['Object.b', false, REASONS.duplicate, 12],
      ['Object.c', false, REASONS.degenerate, 1],
      ['Object.t', false, REASONS.tiny, 1],
      ['Object.u', true, null, 2],
      ['plate', true, null, 3],
    ]);
    expect([result.stats.degenerateTriangles, result.stats.duplicateTriangles]).toEqual([2, 1]);
  });

  it('drops the stray triangles of the pieces the recipe names, and tells them in Spanish', () => {
    // A scissor link of two triangles and a sliver to the other side's gear, 5.6 m away (REXO's mlg.scissorLL).
    const scissor = () => mesh('mlg.scissorLL', [-3, 0, 0, -2.8, 0, 0, -2.8, 0.3, 0, -3, 0.3, 0, 2.8, 0.01, 0],
      [0, 1, 2, 0, 2, 3, 1, 4, 2]);
    expect(dropStrayTriangles(scissor()).stray).toBe(1);
    expect(Array.from(dropStrayTriangles(scissor(), 10).piece.indices)).toHaveLength(9);
    const plain = curate([scissor()]);
    expect([plain.kept[0].indices.length / 3, plain.stats.strayTriangles]).toEqual([3, undefined]);
    const result = curate([scissor()], { strays: [{ match: /^mlg\.scissor/ }] });
    expect([result.kept[0].indices.length / 3, result.kept[0].positions.length / 3]).toEqual([2, 4]);
    expect(result.stats.strayTriangles).toBe(1);
    expect(curationNotes(result)).toContain('Quitado 1 triángulo suelto (con una esquina lejos del resto de su pieza: '
      + 'astillas que cruzan el avión) de las piezas que la receta nombra.');
  });

  it('drops the pieces under 4 cm, but not antennas, lights or what the recipe keeps', () => {
    const list = [
      ['Object.bolt', { size: 0.02 }], ['Antenna.vhf', { size: 0.02 }],
      ['Object.12', { path: 'VHF1/Object.12', size: 0.02 }], ['light.taxi', { size: 0.02 }],
      ['Object.nut', { size: 0.02 }], ['Object.washer', { size: 0.05 }],
    ];
    const pieces = list.map(([name, options], i) => piece(name, { at: [i, 0, 0], ...options }));
    expect(curate(pieces, { include: ['Object.nut'] }).dropped.map(p => [p.name, p.reason])).toEqual([
      ['Object.bolt', REASONS.tiny],
    ]);
    expect(curate(pieces, { include: ['Object.nut'], minSizeM: 0.01 }).dropped).toEqual([]);
    expect(pieceSize(piece('Object.bolt', { size: [0.02, 0.5, 0.01] }))).toBeCloseTo(0.5);
  });
});

describe('the curation stats and the NOTICE (curate.mjs)', () => {
  it('accounts for every triangle and tells each rule in Spanish', () => {
    const result = curate([
      tube(),
      piece('Object.box', { size: 1 }),
      piece('Shadow', { at: [0, 20, 0] }),
      piece('Fuselage.Placards', { at: [1, 20, 0] }),
      piece('Object.bolt', { at: [2, 20, 0], size: 0.02 }),
      piece('Object.nut', { at: [3, 20, 0], size: 0.02 }),
      plate('plate', 30),
    ], { exclude: ['Fuselage.Placards'] });
    const { stats } = result;
    expect([stats.pieces, stats.kept.pieces, stats.dropped.pieces]).toEqual([7, 2, 5]);
    expect(stats.triangles).toBe(stats.kept.triangles + stats.dropped.triangles + stats.degenerateTriangles
      + stats.duplicateTriangles);
    expect(curationNotes(result)).toEqual([
      'Quitada 1 pieza excluida por la receta (12 triángulos): Fuselage.Placards.',
      'Quitada 1 pieza de efectos (sombras, halos, conos de luz, discos difuminados, zonas de clic o ayudas) '
        + '(12 triángulos): Shadow.',
      'Quitada 1 pieza dentro del fuselaje, que no se ve desde fuera (12 triángulos): Object.box.',
      'Quitadas 2 piezas de menos de 4 cm (24 triángulos): Object.bolt, Object.nut.',
      'Quitados 2 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.',
      'Quitado 1 triángulo repetido de las piezas que quedan.',
    ]);
    expect(curationNotes(result, { maxNames: 1 })[3])
      .toBe('Quitadas 2 piezas de menos de 4 cm (24 triángulos): Object.bolt y 1 pieza más.');
    expect(curationNotes({
      stats: { byReason: { 'fg:select': { pieces: 1, triangles: 4, names: ['gear.select'] } }, degenerateTriangles: 0,
        duplicateTriangles: 0 },
    })).toEqual(['Quitada 1 pieza oculta en FlightGear con los valores que fija la receta («select») (4 triángulos): '
      + 'gear.select.']);
  });

  it('counts the pieces behind each name, never the names, and says in Spanish what hid them in FlightGear', () => {
    const stats = {
      byReason: {
        [REASONS.exclude]: { pieces: 6, triangles: 60, names: ['A', 'B', 'C'], piecesByName: { A: 3, B: 1, C: 2 } },
        'fg:animation 17: select': { pieces: 3, triangles: 9, names: ['Flap'], piecesByName: { Flap: 3 } },
        'fg:instance 4; animation 9: select without condition': { pieces: 1, triangles: 2, names: ['X'] },
        other: { pieces: 2, triangles: 4, names: ['Y'], piecesByName: { Y: 2 } },
      },
      degenerateTriangles: 0, duplicateTriangles: 0,
    };
    expect(curationNotes({ stats }, { maxNames: 2 })).toEqual([
      'Quitadas 6 piezas excluidas por la receta (60 triángulos): A (3 piezas), B y 2 piezas más.',
      'Quitadas 3 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 17 del '
        + 'modelo) (9 triángulos): Flap (3 piezas).',
      'Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la instancia 4, que no se muestra; la '
        + 'animación select n.º 9 del modelo, sin condición) (2 triángulos): X.',
      'Quitadas 2 piezas por la regla «other» (4 triángulos): Y (2 piezas).',
    ]);
  });
});
