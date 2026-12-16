// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  COMPONENT_TYPES, MODEL_FILE_PATTERN, inspectModelGlb, readAccessor, readGlb,
} from '../../../src/features/maps/aircraft/modelContract.js';
import { FIXTURE_EXTRAS } from './fixture.mjs';
import { GLB_GENERATOR, writeModelGlb } from './glb.mjs';
import { assembleMesh, estimateGlbBytes, partitionPrimitives, reserveBytes } from './levels.mjs';
import { smoothNormals } from './normals.mjs';

// A tube along y about (x, z), outward, as shaded geometry with one _DETAIL for all its vertices.
function tube({ x = 0, z = 0, radius, y0, y1, segments, rings, detail }) {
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
  const { pos, nor, tri } = smoothNormals(Float32Array.from(positions), Uint32Array.from(indices), 40);
  return { positions: pos, normals: nor, indices: tri, detail: Uint8Array.from(detail) };
}

// A small aircraft-like level: a fuselage, a nacelle with its fan (part 3), a gear leg (part 1), a door (part 2).
const smallMesh = () => assembleMesh([
  tube({ radius: 2, y0: -18, y1: 18, segments: 24, rings: 12, detail: [255, 0, 0, 1] }),
  tube({ x: 5.75, z: 1.9, radius: 1.1, y0: 3.6, y1: 7.6, segments: 16, rings: 3, detail: [230, 0, 3, 6] }),
  tube({ x: 5.75, z: 1.9, radius: 0.9, y0: 7.1, y1: 7.3, segments: 16, rings: 1, detail: [120, 3, 7, 6] }),
  tube({ x: -2.5, z: 1.5, radius: 0.1, y0: -1.6, y1: -1.4, segments: 8, rings: 2, detail: [160, 1, 4, 0] }),
  tube({ x: -1.9, z: 1.3, radius: 0.3, y0: -1.9, y1: -1.1, segments: 8, rings: 1, detail: [180, 2, 0, 2] }),
]);

const l1Extras = () => JSON.parse(JSON.stringify(FIXTURE_EXTRAS));
const l2Extras = () => ({ ...l1Extras(), level: 'l2' });

// The metres and unit vectors a GLB's primitive holds, read back through its node's offset and uniform scale; `step`
// is the size of a 14-bit position step in metres (the half extent over 2^13 - 1).
function readBack(bytes, p) {
  const { json, bin } = readGlb(bytes);
  const primitive = json.meshes[0].primitives[p];
  const { translation = [0, 0, 0], scale = [1, 1, 1] } = json.nodes[0];
  const position = readAccessor(json, bin, primitive.attributes.POSITION)
    .map((value, i) => translation[i % 3] + scale[i % 3] * Math.max(value / 32767, -1));
  const normal = readAccessor(json, bin, primitive.attributes.NORMAL).map(value => Math.max(value / 127, -1));
  return {
    json, bin, position, normal, step: scale[0] / 8191,
    detail: readAccessor(json, bin, primitive.attributes._DETAIL),
    indices: readAccessor(json, bin, primitive.indices),
  };
}

describe('the GLB of a model level (Modelos 3D v2)', () => {
  it('writes an l1 that meets the contract, the same bytes twice, named by its SHA-256', async () => {
    const mesh = smallMesh();
    const extras = l1Extras();
    const first = await writeModelGlb({ ...mesh, extras });
    const second = await writeModelGlb({ ...mesh, extras });
    expect(Buffer.from(first.bytes).equals(Buffer.from(second.bytes))).toBe(true);
    expect(first.sha256).toBe(createHash('sha256').update(first.bytes).digest('hex'));
    expect(first.name).toBe(`l1.${first.sha256.slice(0, 12)}.glb`);
    expect(first.name).toMatch(MODEL_FILE_PATTERN);
    expect(first.stats).toEqual({ bytes: first.bytes.byteLength, triangles: mesh.indices.length / 3,
      vertices: mesh.positions.length / 3, primitives: 1 });
    expect(inspectModelGlb(first.bytes, { type: 'A320', level: 'l1' }).errors).toEqual([]);
    const { json } = readGlb(first.bytes);
    expect(json.extensionsUsed).toEqual(['KHR_mesh_quantization']);
    expect(json.extensionsRequired).toEqual(['KHR_mesh_quantization']);
    expect(json.extensions).toBeUndefined();
    expect(json.extras).toBeUndefined();
    expect(json.asset.generator).toBe(GLB_GENERATOR);
    expect(json.asset.extras).toEqual({ occ: extras });
    expect(json.materials).toEqual([expect.objectContaining({ name: 'occ' })]);
    expect(json.meshes).toHaveLength(1);
    const [primitive] = json.meshes[0].primitives;
    const accessor = name => json.accessors[primitive.attributes[name]];
    expect(accessor('POSITION')).toMatchObject({ componentType: COMPONENT_TYPES.SHORT, normalized: true });
    expect(accessor('NORMAL')).toMatchObject({ componentType: COMPONENT_TYPES.BYTE, normalized: true });
    expect(accessor('_DETAIL')).toMatchObject({ type: 'VEC4', componentType: COMPONENT_TYPES.UNSIGNED_BYTE });
    expect(accessor('_DETAIL').normalized ?? false).toBe(false);
    expect(json.accessors[primitive.indices].componentType).toBe(COMPONENT_TYPES.UNSIGNED_SHORT);
    for (const key of ['images', 'textures', 'samplers', 'animations', 'skins', 'cameras']) {
      expect(json).not.toHaveProperty(key);
    }
  });

  it('keeps every vertex: _DETAIL and the indices exact, positions and normals within their quantization', async () => {
    const mesh = smallMesh();
    const { bytes } = await writeModelGlb({ ...mesh, extras: l1Extras() });
    const back = readBack(bytes, 0);
    expect(back.detail).toEqual(Array.from(mesh.detail));
    expect(back.indices).toEqual(Array.from(mesh.indices));
    // 14 bits over the 36 m of the length: a step under 2.3 mm.
    expect(back.step).toBeLessThan(0.0023);
    // Rounding takes half a step; glTF-Transform's bit replication into the 16-bit short, less than another half.
    back.position.forEach((value, i) => expect(Math.abs(value - mesh.positions[i])).toBeLessThanOrEqual(back.step));
    back.normal.forEach((value, i) => expect(Math.abs(value - mesh.normals[i])).toBeLessThanOrEqual(0.5 / 127 + 1e-6));
  });

  it('writes an l2 in several primitives, each with its own vertices and local uint16 indices', async () => {
    // 21 120 triangles in 10 656 vertices, cut into primitives of at most 4 000 vertices.
    const whole = assembleMesh([tube({ radius: 2, y0: -20, y1: 20, segments: 96, rings: 110, detail: [200, 0, 0, 1] })]);
    // Occlusion that changes from vertex to vertex, so no two primitives hold the same _DETAIL (glTF-Transform would
    // write one accessor for both).
    for (let v = 0; v < whole.detail.length / 4; v += 1) whole.detail[v * 4] = v % 251;
    const mesh = partitionPrimitives(whole, 4000);
    expect(mesh.primitives.length).toBeGreaterThanOrEqual(3);
    const extras = l2Extras();
    const { bytes, name, stats } = await writeModelGlb({ ...mesh, extras });
    expect(name).toMatch(/^l2\.[0-9a-f]{12}\.glb$/);
    expect(inspectModelGlb(bytes, { type: 'A320', level: 'l2' }).errors).toEqual([]);
    expect(stats).toMatchObject({ triangles: mesh.indices.length / 3, vertices: mesh.positions.length / 3,
      primitives: mesh.primitives.length });
    mesh.primitives.forEach((p, k) => {
      const back = readBack(bytes, k);
      expect(back.indices).toEqual(Array.from(mesh.indices.subarray(p.indexStart, p.indexStart + p.indexCount),
        index => index - p.vertexStart));
      expect(back.detail).toEqual(Array.from(mesh.detail.subarray(p.vertexStart * 4, (p.vertexStart + p.vertexCount) * 4)));
    });
    // What a vertex and a triangle weigh is what lib/levels.mjs counts on.
    const { bin } = readGlb(bytes);
    const geometry = 16 * stats.vertices + 6 * stats.triangles;
    expect(bin.byteLength).toBeGreaterThanOrEqual(geometry);
    expect(bin.byteLength).toBeLessThanOrEqual(geometry + 4 * stats.primitives);
    const extrasBytes = Buffer.byteLength(JSON.stringify(extras));
    expect(bytes.byteLength).toBeLessThanOrEqual(estimateGlbBytes(mesh, reserveBytes('l2', extrasBytes)));
  });

  it('refuses a mesh it cannot write and a file that breaks the contract', async () => {
    const mesh = smallMesh();
    await expect(writeModelGlb({ ...mesh, extras: { ...l1Extras(), level: 'l3' } })).rejects.toThrow(/l1 or l2/);
    const half = mesh.indices.length / 2 - ((mesh.indices.length / 2) % 3);
    const split = partitionPrimitives(mesh, Math.ceil(mesh.positions.length / 6));
    expect(split.primitives.length).toBeGreaterThan(1);
    await expect(writeModelGlb({ ...split, extras: l1Extras() })).rejects.toThrow(/exactly 1 primitive/);
    const gap = { ...mesh, primitives: [{ vertexStart: 0, vertexCount: mesh.positions.length / 3, indexStart: 0,
      indexCount: half }] };
    await expect(writeModelGlb({ ...gap, extras: l1Extras() })).rejects.toThrow(/cover the mesh/);
    const tilted = { ...mesh, normals: mesh.normals.map(value => value * 1.1) };
    await expect(writeModelGlb({ ...tilted, extras: l1Extras() })).rejects.toThrow(/not a unit vector/);
    const big = assembleMesh([{ positions: new Float32Array(65536 * 3).map((_, i) => i), normals:
      new Float32Array(65536 * 3).map((_, i) => (i % 3 === 2 ? 1 : 0)), indices: Uint32Array.of(0, 1, 65535),
      detail: [255, 0, 0, 0] }]);
    await expect(writeModelGlb({ ...big, extras: l2Extras() })).rejects.toThrow(/65536 vertices/);
    // Part 7 is not one of the fixture's parts (1 to 4).
    const stray = { ...mesh, detail: mesh.detail.map((value, i) => (i === 1 ? 7 : value)) };
    const error = await writeModelGlb({ ...stray, extras: l1Extras() }).catch(caught => caught);
    expect(error.errors).toEqual([expect.stringMatching(/names part 7/)]);
    // An l2 needs more triangles than l1 may have.
    await expect(writeModelGlb({ ...mesh, extras: l2Extras() })).rejects.toThrow(/more than 20000 triangles/);
  });
});
