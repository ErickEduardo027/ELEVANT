// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cleanupLegacy, legacyPieces, loadLegacyBase } from './legacy.mjs';
import { SURFACE } from './model.mjs';

// The v1 steps kept for the legacy types (lib/legacy.mjs): an AC3D base read into the app's frame and centred, v1's
// drops told in the log, and the parts as rigid v2 pieces with v1's class turned into the surface class.

// Two boxes in AC3D (nose −X, up +Y, right −Z: the REXO frame «nose-X»): the body from x −10 to 10 and a window.
const BOX = (name, material, [x0, y0, z0], [x1, y1, z1]) => [
  'OBJECT poly', `name "${name}"`, 'numvert 8',
  `${x0} ${y0} ${z0}`, `${x1} ${y0} ${z0}`, `${x1} ${y1} ${z0}`, `${x0} ${y1} ${z0}`,
  `${x0} ${y0} ${z1}`, `${x1} ${y0} ${z1}`, `${x1} ${y1} ${z1}`, `${x0} ${y1} ${z1}`,
  'numsurf 12',
  ...[[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6],
    [3, 0, 4], [3, 4, 7]].flatMap(t => ['SURF 0x10', `mat ${material}`, 'refs 3', ...t.map(i => `${i} 0 0`)]),
  'kids 0',
].join('\n');
const AC = ['AC3Db',
  'MATERIAL "paint" rgb 1 1 1  amb 1 1 1  emis 0 0 0  spec 0 0 0  shi 0 trans 0',
  'MATERIAL "glass" rgb 0.1 0.1 0.1  amb 1 1 1  emis 0 0 0  spec 0 0 0  shi 0 trans 0.5',
  'OBJECT world', 'kids 3',
  BOX('Fuselage', 0, [-10, 1, -2], [10, 5, 2]),
  BOX('Window', 1, [-9, 3, -2.1], [-8, 4, 2.1]),
  BOX('Halo', 0, [0, 6, -0.1], [0.2, 6.2, 0.1]),
  ''].join('\n');

describe('the legacy steps (legacy.mjs)', () => {
  it('reads an AC3D base into the app frame, centred on span and length, its lowest point on z = 0', async () => {
    const log = [];
    const sources = { read: (repo, file) => (repo === 'owner/repo' && file === 'm.ac' ? Buffer.from(AC, 'latin1') : null) };
    const parts = await loadLegacyBase(null, sources, { repo: 'owner/repo', model: 'm.ac', frame: 'nose-X' }, log);
    expect(parts.map(part => part.name)).toEqual(['Fuselage', 'Window', 'Halo']);
    const body = parts[0].pos;
    const ys = [];
    const zs = [];
    for (let i = 0; i < body.length; i += 3) {
      ys.push(body[i + 1]);
      zs.push(body[i + 2]);
    }
    // The nose (AC3D x −10) is the app's +y; the base sits on z = 0.
    expect(Math.max(...ys)).toBeCloseTo(10, 6);
    expect(Math.min(...ys)).toBeCloseTo(-10, 6);
    expect(Math.min(...zs)).toBeCloseTo(0, 6);
    expect(log[0]).toContain('«nose-X»');

    const cleaned = cleanupLegacy(parts, [/^Halo$/], log);
    expect(cleaned.dropped).toEqual(['Halo']);
    expect(log).toContain('Quitada 1 pieza (12 triángulos): Halo.');

    const pieces = legacyPieces(cleaned.parts, { source: 'm.ac' });
    expect(pieces.map(piece => [piece.name, piece.part, piece.surface]))
      .toEqual([['Fuselage', 0, SURFACE.paint], ['Window', 0, SURFACE.glass]]);
    expect(pieces[0].positions).toBeInstanceOf(Float32Array);
    expect(pieces[0].indices.length).toBe(36);
  });
});
