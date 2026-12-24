// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  LEVEL_LIMITS, allocateTriangles, assembleMesh, buildHero, buildL1, buildLevels, engineClusters, estimateGlbBytes,
  partitionPrimitives,
} from './levels.mjs';
import { SURFACE, ZONE, createPiece } from './model.mjs';

// ── Synthetic pieces in the app's frame ────────────────────────────────────────────────────────────────────────────

// A tube along y from y0 to y1 of `radius` about (x, z), `segments` sides and `rings` rings, outward.
function tube({ x = 0, z = 0, radius, y0, y1, segments, rings }) {
  const positions = [];
  const indices = [];
  for (let r = 0; r <= rings; r += 1) {
    for (let s = 0; s < segments; s += 1) {
      const a = (2 * Math.PI * s) / segments;
      positions.push(x + radius * Math.cos(a), y0 + ((y1 - y0) * r) / rings, z + radius * Math.sin(a));
    }
  }
  for (let r = 0; r < rings; r += 1) {
    for (let s = 0; s < segments; s += 1) {
      const a = r * segments + s;
      const b = r * segments + ((s + 1) % segments);
      indices.push(a, a + segments, b, b, a + segments, b + segments);
    }
  }
  return { positions, indices };
}

// A flat grid from `corner` along `u` (n cells) and `v` (m cells), facing u × v.
function grid(corner, u, v, n, m = n) {
  const positions = [];
  const indices = [];
  for (let j = 0; j <= m; j += 1) {
    for (let i = 0; i <= n; i += 1) positions.push(...corner.map((c, k) => c + (u[k] * i) / n + (v[k] * j) / m));
  }
  for (let j = 0; j < m; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = j * (n + 1) + i;
      indices.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
    }
  }
  return { positions, indices };
}

// A box from min to max, outward.
function box([x0, y0, z0], [x1, y1, z1]) {
  return {
    positions: [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1],
    indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7],
  };
}

const piece = (name, geometry, fields = {}) => createPiece({ name, ...geometry, smooth: true, crease: 40, ...fields });

// A small airliner: a 40 m fuselage, a wing with a flap on its trailing edge (the hinge row shared), an engine with
// its fan, the gear leg, a tiny rigid antenna and a tiny moving door.
function airliner({ segments = 48, rings = 60 } = {}) {
  return [
    piece('fuselage', tube({ radius: 2, y0: -20, y1: 20, segments, rings }), { zone: ZONE.fuselage }),
    piece('wing', grid([2, -2, 0], [14, 0, 0], [0, 4, 0], 40, 12), { zone: ZONE.wing }),
    piece('flap', grid([2, -4, 0], [14, 0, 0], [0, 2, 0], 40, 6), { zone: ZONE.controlSurface, part: 5 }),
    piece('nacelle', tube({ x: 7, z: -1.5, radius: 1, y0: -1, y1: 3, segments: 32, rings: 16 }), { zone: ZONE.engine }),
    piece('cowl', tube({ x: 7, z: -1.5, radius: 0.9, y0: 2.6, y1: 3.2, segments: 32, rings: 4 }), { zone: ZONE.engine }),
    piece('fan', grid([6.2, 2.5, -2.3], [1.6, 0, 0], [0, 0, 1.6], 12), { zone: ZONE.engine, part: 9,
      surface: SURFACE.fan }),
    piece('gear', tube({ x: 3, z: -3, radius: 0.15, y0: -1, y1: 1, segments: 12, rings: 8 }), { zone: ZONE.auto,
      part: 2, surface: SURFACE.gear }),
    piece('antenna', box([0, 10, 2], [0.02, 10.05, 2.08]), { zone: ZONE.fuselage }),
    piece('door', box([1.9, 15, 0], [1.95, 15.06, 0.06]), { zone: ZONE.fuselage, part: 12 }),
  ];
}

const triangles = mesh => mesh.indices.length / 3;
const partsOf = mesh => new Set(Array.from(mesh.detail.filter((_, i) => i % 4 === 1)));
const pointKey = (p, i) => `${p[i * 3].toFixed(4)},${p[i * 3 + 1].toFixed(4)},${p[i * 3 + 2].toFixed(4)}`;
const pointsOf = geometry => new Set(Array.from({ length: geometry.positions.length / 3 },
  (_, i) => pointKey(geometry.positions, i)));

describe('the budgets of the levels (Modelos 3D v2)', () => {
  it('shares triangles in proportion, with a floor of 64 and caps, never past the total', () => {
    expect(allocateTriangles(1000, [{ count: 3000 }, { count: 1000 }])).toEqual([750, 250]);
    // A part under the floor keeps all it has; one at the floor keeps 64.
    const floors = allocateTriangles(1000, [{ count: 100000 }, { count: 40 }, { count: 500 }]);
    expect(floors[1]).toBe(40);
    expect(floors[2]).toBe(64);
    expect(floors.reduce((s, v) => s + v, 0)).toBeLessThanOrEqual(1000);
    // A cap gives its share to the others.
    const capped = allocateTriangles(10000, [{ count: 30000, cap: 2000 }, { count: 30000 }]);
    expect(capped[0]).toBe(2000);
    expect(capped[1]).toBeGreaterThanOrEqual(7999);
    expect(capped[0] + capped[1]).toBeLessThanOrEqual(10000);
    expect(allocateTriangles(10000, [{ count: 300 }, { count: 200 }])).toEqual([300, 200]);
    expect(() => allocateTriangles(100, [{ count: 1000 }, { count: 1000 }])).toThrow(/need 128 triangles/);
  });

  it('finds each rigid engine from the engine pieces whose boxes touch', () => {
    const pieces = [
      { part: 0, zone: ZONE.engine }, { part: 0, zone: ZONE.engine }, { part: 0, zone: ZONE.wing },
      { part: 0, zone: ZONE.engine }, { part: 4, zone: ZONE.engine },
    ];
    const boxes = [
      { min: [5, 0, 0], max: [7, 4, 2] }, { min: [6.9, 3.9, 0.5], max: [7.5, 4.5, 1.5] }, { min: [0, 0, 0], max: [20, 4, 1] },
      { min: [-7, 0, 0], max: [-5, 4, 2] }, { min: [5.5, 1, 0.5], max: [6.5, 2, 1.5] },
    ];
    expect(engineClusters(pieces, boxes, 40)).toEqual([[0, 1], [3]]);
  });

  it('estimates the bytes of a GLB from its vertices and triangles', () => {
    const mesh = assembleMesh([{ ...box([0, 0, 0], [1, 1, 1]), normals: new Float32Array(24), detail: [255, 0, 0, 0] }]);
    expect(estimateGlbBytes(mesh, 1000)).toBe(8 * 16 + 12 * 6 + 1000);
  });
});

describe('the hero (l2) and traffic (l1) levels (Modelos 3D v2)', () => {
  it('keeps the curated mesh as the hero when it fits, with its detail and unit normals', async () => {
    const pieces = airliner();
    const hero = await buildHero(pieces);
    const source = pieces.reduce((sum, p) => sum + p.indices.length / 3, 0);
    expect(hero.stats.simplified).toBe(false);
    expect(triangles(hero.mesh)).toBe(source);
    expect(hero.stats.lengthM).toBeCloseTo(40, 5);
    expect(hero.pieces.map(g => g.index)).toEqual(pieces.map((_, i) => i));
    for (let v = 0; v < hero.mesh.positions.length / 3; v += 1) {
      const n = hero.mesh.normals.subarray(v * 3, v * 3 + 3);
      expect(Math.hypot(...n)).toBeCloseTo(1, 5);
      expect(hero.mesh.detail[v * 4]).toBe(255);
    }
    expect([...partsOf(hero.mesh)].sort((a, b) => a - b)).toEqual([0, 2, 5, 9, 12]);
    // A dropped piece is left out.
    const dropped = pieces.map((p, i) => (i === 6 ? { ...p, keep: false, reason: 'test' } : p));
    expect(partsOf((await buildHero(dropped)).mesh).has(2)).toBe(false);
  });

  it('simplifies an oversized hero part by part: proportional budgets, the engine cap, parts still meeting', async () => {
    const pieces = airliner();
    const hinge = new Set(Array.from({ length: 41 }, (_, i) => `${(2 + (14 * i) / 40).toFixed(4)},-2.0000,0.0000`));
    const hero = await buildHero(pieces, { maxTriangles: 3000, engineTriangles: 300 });
    expect(hero.stats.simplified).toBe(true);
    expect(triangles(hero.mesh)).toBeLessThanOrEqual(3000);
    expect(hero.stats.errorReachedM).toBeLessThanOrEqual(hero.stats.errorM);
    expect(hero.stats.errorM).toBeCloseTo(0.002 * 40, 6);
    const groups = Object.fromEntries(hero.stats.groups.map(g => [g.group, g]));
    expect(Object.keys(groups)).toEqual(['airframe', 'engine 1', 'part 2', 'part 5', 'part 9', 'part 12']);
    for (const g of hero.stats.groups) {
      expect(g.kept, g.group).toBeLessThanOrEqual(g.budget);
      expect(g.budget, g.group).toBeGreaterThanOrEqual(Math.min(g.triangles, 64));
    }
    // The engine and its fan share the engine cap.
    expect(groups['engine 1'].budget + groups['part 9'].budget).toBeLessThanOrEqual(300);
    // Every part keeps its pieces and their detail; the flap still meets the wing all along the hinge.
    expect([...partsOf(hero.mesh)].sort((a, b) => a - b)).toEqual([0, 2, 5, 9, 12]);
    const flap = hero.pieces.find(g => g.index === 2);
    const wing = hero.pieces.find(g => g.index === 1);
    for (const point of hinge) {
      expect(pointsOf(flap).has(point), point).toBe(true);
      expect(pointsOf(wing).has(point), point).toBe(true);
    }
    // The fuselage keeps the smooth normals of its full detail: every one points out from the axis.
    const fuselage = hero.pieces.find(g => g.index === 0);
    for (let v = 0; v < fuselage.positions.length / 3; v += 1) {
      const [x, , z] = fuselage.positions.subarray(v * 3, v * 3 + 3);
      const [nx, ny, nz] = fuselage.normals.subarray(v * 3, v * 3 + 3);
      expect(ny).toBeCloseTo(0, 5);
      expect((x * nx + z * nz) / Math.hypot(x, z)).toBeCloseTo(1, 4);
    }
  });

  it('takes triangles off a hero that would weigh too much', async () => {
    const pieces = airliner();
    const full = await buildHero(pieces);
    const maxBytes = Math.floor(full.stats.estimatedBytes * 0.6);
    const light = await buildHero(pieces, { maxBytes });
    expect(light.stats.simplified).toBe(true);
    expect(light.stats.estimatedBytes).toBeLessThanOrEqual(maxBytes);
    expect(triangles(light.mesh)).toBeLessThan(triangles(full.mesh));
  });

  it('makes L1 from the hero: one primitive within its budgets, small pieces out but the main piece of every part', async () => {
    const pieces = airliner();
    const hero = await buildHero(pieces);
    // A known occlusion per part on the hero: L1 must take it from the same part.
    for (let v = 0; v < hero.mesh.detail.length / 4; v += 1) hero.mesh.detail[v * 4] = 100 + hero.mesh.detail[v * 4 + 1];
    const l1 = await buildL1(hero, { maxTriangles: 2000, minTriangles: 800 });
    expect(l1.mesh.primitives).toHaveLength(1);
    expect(triangles(l1.mesh)).toBeLessThanOrEqual(2000);
    expect(triangles(l1.mesh)).toBeGreaterThanOrEqual(800);
    expect(l1.mesh.positions.length / 3).toBeLessThanOrEqual(LEVEL_LIMITS.primitiveVertices);
    expect(l1.stats.simplified).toBe(true);
    // The antenna (rigid, 2 cm) is dropped; the door (part 12, 6 cm) stays as its part's main piece.
    expect(l1.stats.droppedPieces).toBe(1);
    expect([...partsOf(l1.mesh)].sort((a, b) => a - b)).toEqual([0, 2, 5, 9, 12]);
    for (let v = 0; v < l1.mesh.detail.length / 4; v += 1) {
      expect(l1.mesh.detail[v * 4]).toBe(100 + l1.mesh.detail[v * 4 + 1]);
    }
    // A hero within L1's budgets is L1 as it is.
    const small = await buildL1(hero, { maxTriangles: 100000 });
    expect(small.stats.simplified).toBe(false);
    expect(triangles(small.mesh)).toBe(triangles(hero.mesh));
    // Never fewer than min(l2, minTriangles).
    await expect(buildL1(hero, { maxTriangles: 2000, minTriangles: 800, maxBytes: 20000 }))
      .rejects.toThrow(/does not fit/);
  });

  it('welds the classes of a part in L1: each triangle takes the class most of its corners had, and no crack opens', async () => {
    // A 20 × 8 m sheet: its left half paint, its right half glass, sharing the column at x = 10.
    const pieces = [
      piece('skin', grid([0, 0, 0], [10, 0, 0], [0, 8, 0], 40, 32), { zone: ZONE.fuselage }),
      piece('window', grid([10, 0, 0], [10, 0, 0], [0, 8, 0], 40, 32), { zone: ZONE.fuselage, surface: SURFACE.glass }),
    ];
    const hero = await buildHero(pieces);
    const l1 = await buildL1(hero, { maxTriangles: 400, minTriangles: 100 });
    const { positions, indices, detail } = l1.mesh;
    expect(triangles(l1.mesh)).toBeLessThanOrEqual(400);
    const surfaces = new Set();
    for (let t = 0; t < indices.length; t += 3) {
      const corners = [indices[t], indices[t + 1], indices[t + 2]];
      const surface = detail[corners[0] * 4 + 2];
      surfaces.add(surface);
      // The three corners of a triangle carry one class, and it is the class of the side its centre lies on.
      for (const v of corners) expect(detail[v * 4 + 2]).toBe(surface);
      const x = corners.reduce((sum, v) => sum + positions[v * 3], 0) / 3;
      if (x < 9) expect(surface).toBe(SURFACE.paint);
      if (x > 11) expect(surface).toBe(SURFACE.glass);
    }
    expect([...surfaces].sort()).toEqual([SURFACE.paint, SURFACE.glass]);
    // Welded by position, the only open edges are those of the sheet's outline.
    const key = v => pointKey(positions, v);
    const edges = new Map();
    for (let t = 0; t < indices.length; t += 3) {
      for (let k = 0; k < 3; k += 1) {
        const pair = [key(indices[t + k]), key(indices[t + ((k + 1) % 3)])].sort().join('|');
        edges.set(pair, (edges.get(pair) ?? 0) + 1);
      }
    }
    const onOutline = point => {
      const [x, y] = point.split(',').map(Number);
      return Math.abs(x) < 1e-3 || Math.abs(x - 20) < 1e-3 || Math.abs(y) < 1e-3 || Math.abs(y - 8) < 1e-3;
    };
    for (const [pair, count] of edges) {
      if (count === 1) expect(pair.split('|').every(onOutline), pair).toBe(true);
    }
  });

  it('cuts a mesh into primitives of at most so many vertices, copying the shared ones', () => {
    const mesh = assembleMesh([{ ...grid([0, 0, 0], [1, 0, 0], [0, 1, 0], 10), normals: new Float32Array(121 * 3),
      detail: [9, 1, 2, 3] }]);
    const cut = partitionPrimitives(mesh, 30);
    expect(cut.primitives.length).toBeGreaterThan(4);
    let next = 0;
    let index = 0;
    for (const p of cut.primitives) {
      expect(p.vertexStart).toBe(next);
      expect(p.indexStart).toBe(index);
      expect(p.vertexCount).toBeLessThanOrEqual(30);
      for (let i = p.indexStart; i < p.indexStart + p.indexCount; i += 1) {
        expect(cut.indices[i]).toBeGreaterThanOrEqual(p.vertexStart);
        expect(cut.indices[i]).toBeLessThan(p.vertexStart + p.vertexCount);
      }
      next += p.vertexCount;
      index += p.indexCount;
    }
    expect(index).toBe(mesh.indices.length);
    // Every corner keeps its point and its detail.
    for (let i = 0; i < mesh.indices.length; i += 1) {
      expect(pointKey(cut.positions, cut.indices[i])).toBe(pointKey(mesh.positions, mesh.indices[i]));
    }
    expect(new Set(Array.from(cut.detail))).toEqual(new Set([9, 1, 2, 3]));
    expect(partitionPrimitives(mesh, 1000).primitives).toEqual([{ vertexStart: 0, vertexCount: 121, indexStart: 0,
      indexCount: 600 }]);
  });

  it('builds both levels with the occlusion baked, the same bytes every time; a small model is its own L1', async () => {
    const run = () => buildLevels(airliner(), { fuselageDiameterM: 4, workers: 1 });
    const a = await run();
    const b = await run();
    // 8 984 triangles: no more than L1 may have, so L1 is the model and there is no l2.
    expect(a.l2).toBeNull();
    expect(a.stats.l2).toBeNull();
    expect(a.stats.l1.simplified).toBe(false);
    expect(triangles(a.l1)).toBe(a.stats.hero.sourceTriangles);
    for (const key of ['positions', 'normals', 'indices', 'detail']) {
      expect(Buffer.from(a.l1[key].buffer).equals(Buffer.from(b.l1[key].buffer)), key).toBe(true);
    }
    expect(a.stats.hero.rayLengthM).toBe(2);
    expect(a.l1.primitives).toHaveLength(1);
    // The fan inside the nacelle is darker than the top of the fuselage.
    const mean = (mesh, part, test) => {
      let sum = 0;
      let count = 0;
      for (let v = 0; v < mesh.detail.length / 4; v += 1) {
        if (mesh.detail[v * 4 + 1] === part && test(v)) {
          sum += mesh.detail[v * 4];
          count += 1;
        }
      }
      return sum / count;
    };
    const fan = mean(a.l1, 9, () => true);
    const top = mean(a.l1, 0, v => a.l1.positions[v * 3 + 2] > 1.9 && Math.abs(a.l1.positions[v * 3 + 1]) < 15);
    expect(fan).toBeLessThan(top);
    expect(top).toBeGreaterThan(200);
    expect(a.stats.l1.ao.mean).toBeGreaterThan(0);
  }, 60000);

  it('keeps L1 alone above its budget when asked (withHero: false, a recipe\'s hero: false: PR 6, the A380)', async () => {
    const levels = await buildLevels(airliner({ segments: 96, rings: 120 }), { fuselageDiameterM: 4, workers: 4,
      withHero: false });
    expect(levels.stats.hero.sourceTriangles).toBeGreaterThan(LEVEL_LIMITS.l1.triangles);
    expect([levels.l2, levels.stats.l2]).toEqual([null, null]);
    expect(triangles(levels.l1)).toBeLessThanOrEqual(LEVEL_LIMITS.l1.triangles);
  }, 60000);

  it('keeps every point of a locked piece in L1 (PR 6: the panes of the A380\'s cockpit)', async () => {
    const pieces = airliner({ segments: 192, rings: 240 });
    // A flat pane of 800 triangles, 1 m across: a simplifier takes it down to a few.
    const pane = createPiece({ name: 'pane', part: 0, surface: SURFACE.glass, zone: ZONE.nose,
      ...grid([0, 5, 9], [1, 0, 0], [0, 1, 0], 20) });
    const glassOf = async piece => {
      const { l1 } = await buildLevels([...pieces, piece], { fuselageDiameterM: 4, workers: 4, withHero: false });
      let count = 0;
      for (let i = 0; i < l1.indices.length; i += 3) if (l1.detail[4 * l1.indices[i] + 2] === SURFACE.glass) count += 1;
      return count;
    };
    expect(await glassOf(pane)).toBeLessThan(400);
    expect(await glassOf({ ...pane, locked: true })).toBe(800);
  }, 120000);

  it('leaves the pieces the caller names without occlusion', async () => {
    const pieces = airliner();
    const levels = await buildLevels(pieces, { fuselageDiameterM: 4, workers: 1, open: piece => piece.part === 9 });
    const shades = part => Array.from({ length: levels.l1.detail.length / 4 }, (_, v) => v)
      .filter(v => levels.l1.detail[v * 4 + 1] === part).map(v => levels.l1.detail[v * 4]);
    expect(shades(9).length).toBeGreaterThan(0);
    expect(shades(9).every(shade => shade === 255)).toBe(true);
    expect(shades(0).some(shade => shade < 255)).toBe(true);
  }, 60000);

  it('casts no occlusion from the pieces the caller calls decals', async () => {
    const levels = decal => buildLevels(airliner(), { fuselageDiameterM: 4, workers: 1, ...(decal ? { decal } : {}) });
    const mean = ({ l1 }) => {
      const own = Array.from({ length: l1.detail.length / 4 }, (_, v) => v).filter(v => l1.detail[v * 4 + 1] === 9);
      return own.reduce((sum, v) => sum + l1.detail[v * 4], 0) / own.length;
    };
    const dark = mean(await levels());
    expect(mean(await levels(piece => piece.part !== 9))).toBeGreaterThan(dark);
  }, 60000);

  it('keeps the hero as l2 when the curated model has more triangles than L1 may', async () => {
    const levels = await buildLevels(airliner({ segments: 96, rings: 120 }), { fuselageDiameterM: 4, workers: 4 });
    expect(levels.l2).not.toBeNull();
    expect(levels.stats.l2.triangles).toBe(levels.stats.hero.sourceTriangles);
    expect(levels.stats.l2.triangles).toBeGreaterThan(LEVEL_LIMITS.l1.triangles);
    expect(levels.l2.primitives).toHaveLength(1);
    expect(levels.stats.l1.simplified).toBe(true);
    expect(triangles(levels.l1)).toBeLessThanOrEqual(LEVEL_LIMITS.l1.triangles);
    expect(triangles(levels.l1)).toBeGreaterThanOrEqual(LEVEL_LIMITS.l1.minTriangles);
    expect([...partsOf(levels.l1)].sort((a, b) => a - b)).toEqual([0, 2, 5, 9, 12]);
  }, 120000);
});
