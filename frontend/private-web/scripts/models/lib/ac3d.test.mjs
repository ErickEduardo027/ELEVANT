// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseAc3d, readAc3dPieces, readAc3dTree } from './ac3d.mjs';
import { acToApp, acToFg, pieceErrors } from './model.mjs';

// A world with a group moved by `loc`, holding a quad (two triangles), a line surface and a hidden child.
const SAMPLE = `AC3Db
MATERIAL "fuselage" rgb 1 1 1  amb 0.8 0.8 0.8  emis 0 0 0  spec 0.5 0.5 0.5  shi 64 trans 0
MATERIAL "glass" rgb 0.1 0.1 0.1  amb 0.8 0.8 0.8  emis 0 0 0  spec 0.5 0.5 0.5  shi 64 trans 0.4
OBJECT world
kids 1
OBJECT group
name "body group"
loc 10 0 0
kids 2
OBJECT poly
name "skin"
data 9
skin.data
crease 40.0
texture "paint.png"
numvert 4
0 0 0
1 0 0
1 1 0
0 1 0
numsurf 2
SURF 0x10
mat 0
refs 4
0 0 0
1 1 0
2 1 1
3 0 1
SURF 0x02
mat 1
refs 2
0 0 0
2 1 1
kids 0
OBJECT poly
name "windshield"
hidden
numvert 3
0 0 1
1 0 1
0 1 1
numsurf 1
SURF 0x20
mat 1
refs 3
0 0 0
1 1 0
2 0 1
kids 0
`;

describe('AC3D reader (M5)', () => {
  it('reads materials, objects, polygons and their world positions, and skips lines', () => {
    const { materials, parts } = parseAc3d(SAMPLE);
    expect(materials).toEqual([
      { name: 'fuselage', rgb: [1, 1, 1], trans: 0 },
      { name: 'glass', rgb: [0.1, 0.1, 0.1], trans: 0.4 },
    ]);
    expect(parts.map(p => [p.name, p.path, p.material, p.crease, p.hidden, p.texture])).toEqual([
      ['skin', 'body group/skin', 'fuselage', 40, false, 'paint.png'],
      ['windshield', 'body group/windshield', 'glass', 30, true, null],
    ]);
    // The quad is fan-triangulated; the line surface adds nothing; the group's loc moves every vertex.
    expect(Array.from(parts[0].tri)).toEqual([0, 1, 2, 0, 2, 3]);
    expect(Array.from(parts[0].pos)).toEqual([10, 0, 0, 11, 0, 0, 11, 1, 0, 10, 1, 0]);
    expect(Array.from(parts[1].pos.subarray(0, 3))).toEqual([10, 0, 1]);
  });

  it('refuses a text that is not AC3D', () => {
    expect(() => parseAc3d('glTF')).toThrow(/AC3D/);
  });
});

// A world (named by its exporter) with a hidden group turned 90° about z and moved by `loc`; inside it a leg moved by
// its own `loc`, then a flat object that mixes two materials, smooth and flat, one- and two-sided polygons, a closed
// and an open line, a two-vertex polygon and a reference past its vertices; a `data` block whose text holds a newline
// and the keywords of the format; Windows line ends.
const TREE = [
  'AC3Db',
  'MATERIAL "skin" rgb 0.9 0.8 0.7  amb 0.2 0.2 0.2  emis 0 0 0  spec 0.5 0.5 0.5  shi 10  trans 0',
  'MATERIAL "glass" rgb 0.1 0.2 0.3  amb 0.2 0.2 0.2  emis 0 0 0  spec 1 1 1  shi 128  trans 0.5',
  'MATERIAL "halo" rgb 1.5 1 -0.2  amb 0.2 0.2 0.2  emis 0 0 0  spec 1 1 1  shi 128  trans 1e+0',
  'OBJECT world',
  'name "Blender_exporter__test.ac"',
  'kids 2',
  'OBJECT group',
  'name "gear"',
  'loc 1 2 3',
  'rot 0 -1 0 1 0 0 0 0 1',
  'hidden',
  'kids 1',
  'OBJECT poly',
  'name "leg"',
  'data 22',
  'numvert 9\nkids 4\nSURF ',
  'loc 0 1 0',
  'locked',
  'folded',
  'crease 61.5',
  'texture "gear.png"',
  'texrep 1 1',
  'url "https://example.invalid"',
  'numvert 3',
  '1 0 0',
  '0 1 0',
  '0 0 1',
  'numsurf 1',
  'SURF 0x30',
  'mat 0',
  'refs 3',
  '0 0 0',
  '1 1 0',
  '2 0 1',
  'kids 0',
  'OBJECT poly',
  'name "panel"',
  'numvert 5',
  '0 0 0',
  '2 0 0',
  '2 2 0',
  '0 2 0',
  '1 1 1',
  'numsurf 7',
  'SURF 0x10',
  'mat 0',
  'refs 4',
  '0 0 0',
  '1 1 0',
  '2 1 1',
  '3 0 1',
  'SURF 0x00',
  'mat 0',
  'refs 3',
  '0 0 0',
  '1 0 0',
  '4 0 0',
  'SURF 0x20',
  'mat 1',
  'refs 3',
  '0 0 0',
  '2 0 0',
  '4 0 0',
  'SURF 0x01',
  'mat 2',
  'refs 3',
  '0 0 0',
  '1 0 0',
  '2 0 0',
  'SURF 0x02',
  'mat 2',
  'refs 2',
  '0 0 0',
  '1 0 0',
  'SURF 0x10',
  'mat 2',
  'refs 2',
  '0 0 0',
  '3 0 0',
  'SURF 0x10',
  'mat 2',
  'refs 3',
  '0 0 0',
  '1 0 0',
  '9 0 0',
  'kids 0',
  '',
].join('\r\n');

describe('AC3D reader v2: the tree', () => {
  it('keeps names, paths, flags, kids and the accumulated loc and rot of every object', () => {
    const { materials, objects } = readAc3dTree(TREE);
    expect(materials.map(m => [m.name, m.trans])).toEqual([['skin', 0], ['glass', 0.5], ['halo', 1]]);
    expect(objects.map(o => [o.type, o.name, o.path, o.depth, o.parent, o.kids])).toEqual([
      ['world', 'Blender_exporter__test.ac', 'Blender_exporter__test.ac', 0, -1, [1, 3]],
      ['group', 'gear', 'Blender_exporter__test.ac/gear', 1, 0, [2]],
      ['poly', 'leg', 'Blender_exporter__test.ac/gear/leg', 2, 1, []],
      ['poly', 'panel', 'Blender_exporter__test.ac/panel', 1, 0, []],
    ]);
    const [, gear, leg, panel] = objects;
    expect([gear.hidden, gear.hiddenInTree, leg.hidden, leg.hiddenInTree, panel.hiddenInTree])
      .toEqual([true, true, false, true, false]);
    expect([leg.locked, leg.folded, leg.crease, leg.texture]).toEqual([true, true, 61.5, 'gear.png']);
    expect([panel.locked, panel.folded, panel.crease, panel.texture]).toEqual([false, false, null, null]);
    // The data block is skipped by its count, newline and keywords included: the leg keeps its own three vertices.
    expect(Array.from(leg.vertices)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    // world = gear (T(1, 2, 3) · R(90° about z)) · leg (T(0, 1, 0)): (1, 0, 0) → (1, 1, 0) → (−1, 1, 0) → (0, 3, 3).
    expect(leg.world).toEqual([0, -1, 0, 0, 1, 0, 0, 2, 0, 0, 1, 3, 0, 0, 0, 1]);
    expect(panel.surfaces.map(s => [s.flags, s.mat, s.refs.length])).toEqual([
      [0x10, 0, 4], [0, 0, 3], [0x20, 1, 3], [0x01, 2, 3], [0x02, 2, 2], [0x10, 2, 2], [0x10, 2, 3],
    ]);
  });

  it('reads the bytes of a file as Latin-1', () => {
    const text = TREE.replace('name "leg"', 'name "Gouvernail é"').replace('data 22', 'data 23').replace('SURF ', 'SURF é');
    const { objects } = readAc3dTree(Buffer.from(text, 'latin1'));
    expect(objects[2].name).toBe('Gouvernail é');
    expect(Array.from(objects[2].vertices)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });
});

describe('AC3D reader v2: the pieces', () => {
  it('gives one piece per object, material, shading and sidedness, with the vertices its triangles use', () => {
    const { pieces, stats } = readAc3dPieces(TREE, { source: 'Models/test.ac' });
    // Paths start below the world, which the exporter names.
    expect(pieces.map(p => [p.name, p.path, p.material.name, p.smooth, p.twoSided, p.indices.length / 3,
      p.positions.length / 3, p.hidden])).toEqual([
      ['leg', 'gear/leg', 'skin', true, true, 1, 3, true],
      ['panel', 'panel', 'skin', true, false, 2, 4, false],
      ['panel', 'panel', 'skin', false, false, 1, 3, false],
      ['panel', 'panel', 'glass', false, true, 1, 3, false],
    ]);
    for (const piece of pieces) {
      expect(pieceErrors(piece)).toEqual([]);
      expect(piece).toMatchObject({ source: 'Models/test.ac', surface: 0, zone: 0, part: 0, keep: true });
    }
    expect(pieces[0].crease).toBe(61.5);
    expect(pieces[1]).not.toHaveProperty('crease');
    // The leg's vertices in the file's frame: the gear's loc and rot and its own loc.
    expect(Array.from(pieces[0].positions)).toEqual([0, 3, 3, -1, 2, 3, 0, 2, 4]);
    // The quad is fan-triangulated over its own four vertices; the fifth vertex is not in it.
    expect(Array.from(pieces[1].indices)).toEqual([0, 1, 2, 0, 2, 3]);
    expect(Array.from(pieces[1].positions)).toEqual([0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0]);
    // Colours and transparency as declared (clamped to 0–1).
    expect(pieces[3].material).toEqual({ name: 'glass', rgb: [0.1, 0.2, 0.3], transparency: 0.5 });
    expect(stats).toEqual({ objects: 4, polygons: 5, triangles: 5, lines: 2, otherSurfaces: 0, shortPolygons: 1,
      badTriangles: 1, missingMaterials: 0 });
  });

  it('turns the pieces to the FlightGear or the app frame on request', () => {
    const ac = readAc3dPieces(TREE).pieces;
    for (const [frame, turn] of [['fg', acToFg], ['app', acToApp]]) {
      const turned = readAc3dPieces(TREE, { frame }).pieces;
      turned.forEach((piece, p) => {
        expect(Array.from(piece.indices)).toEqual(Array.from(ac[p].indices));
        for (let i = 0; i < piece.positions.length; i += 3) {
          expect(Array.from(piece.positions.subarray(i, i + 3)))
            .toEqual(turn(Array.from(ac[p].positions.subarray(i, i + 3))));
        }
      });
    }
    // The leg's first vertex (0, 3, 3) in the app: x = −z, y = −x, z = y.
    expect(Array.from(readAc3dPieces(TREE, { frame: 'app' }).pieces[0].positions.subarray(0, 3))).toEqual([-3, 0, 3]);
    expect(() => readAc3dPieces(TREE, { frame: 'gltf' })).toThrow(/unknown frame gltf/);
  });

  it('cuts a concave polygon by its ears on request, and leaves the hole a bridge edge leads to open', () => {
    // Modelos 3D v2 (PR 6): a 10 × 4 panel with a 2 × 2 window, one ring of 10 vertices, as the 777's skin.
    const at = [[0, 0], [10, 0], [10, 4], [0, 4], [4, 1], [4, 3], [6, 3], [6, 1]];
    const ring = [0, 1, 2, 3, 0, 4, 5, 6, 7, 4];
    const text = ['AC3Db', 'MATERIAL "skin" rgb 1 1 1 amb 0 0 0 emis 0 0 0 spec 0 0 0 shi 0 trans 0', 'OBJECT world', 'kids 1',
      'OBJECT poly', 'name "panel"', 'numvert 8', ...at.map(([x, y]) => `${x} ${y} 0`), 'numsurf 1', 'SURF 0x0', 'mat 0',
      'refs 10', ...ring.map(v => `${v} 0 0`), 'kids 0', ''].join('\n');
    const areas = piece => Array.from({ length: piece.indices.length / 3 }, (_, t) => {
      const [a, b, c] = [0, 1, 2].map(k => piece.positions.subarray(piece.indices[t * 3 + k] * 3));
      return ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    });
    const covers = (piece, x, y) => Array.from({ length: piece.indices.length / 3 }, (_, t) => t).filter(t => {
      const p = [0, 1, 2].map(k => piece.positions.subarray(piece.indices[t * 3 + k] * 3));
      const turns = p.map((a, k) => (p[(k + 1) % 3][0] - a[0]) * (y - a[1]) - (p[(k + 1) % 3][1] - a[1]) * (x - a[0]));
      return turns.every(v => v > 0) || turns.every(v => v < 0);
    }).length;
    const fanned = readAc3dPieces(text).pieces[0];
    expect(covers(fanned, 5.1, 2.3)).toBeGreaterThan(0);
    const { pieces: [cut], stats } = readAc3dPieces(text, { tessellate: true });
    expect(stats.concave).toBe(1);
    expect(cut.indices.length).toBe(fanned.indices.length);
    expect(areas(cut).every(area => area >= 0)).toBe(true);
    expect(areas(cut).reduce((sum, area) => sum + area, 0)).toBeCloseTo(36, 6);
    expect(covers(cut, 5.1, 2.3)).toBe(0);
    for (const [x, y] of [[1.1, 2.3], [5.1, 0.4], [5.1, 3.6], [8.7, 2.2]]) expect(covers(cut, x, y)).toBe(1);
    // A convex polygon keeps its fan.
    expect(Array.from(readAc3dPieces(TREE, { tessellate: true }).pieces[1].indices)).toEqual([0, 1, 2, 0, 2, 3]);
  });

  it('skips the triangles with a vertex that is not a number, and takes white for a material it does not declare', () => {
    const broken = TREE.replace('2 2 0\r\n0 2 0', '2 2 0\r\nnan 2 0').replace('mat 1\r\n', 'mat 7\r\n');
    const { pieces, stats } = readAc3dPieces(broken);
    expect(pieces.map(p => [p.material.name, p.indices.length / 3])).toEqual([
      ['skin', 1], ['skin', 1], ['skin', 1], ['', 1],
    ]);
    expect(pieces[3].material).toEqual({ name: '', rgb: [1, 1, 1], transparency: 0 });
    expect(stats).toMatchObject({ triangles: 4, badTriangles: 2, missingMaterials: 1 });
  });

  it('keeps reading the files of the v1 build the same way', () => {
    const { parts } = parseAc3d(TREE);
    expect(parts.map(p => [p.name, p.material, p.crease, p.hidden, p.tri.length / 3])).toEqual([
      ['leg', 'skin', 61.5, false, 1],
      ['panel', 'skin', 30, false, 4],
    ]);
  });
});
