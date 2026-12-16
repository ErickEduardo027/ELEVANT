// @vitest-environment node
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  COMPONENT_TYPES, DETAIL_CHANNELS, SURFACE, ZONE_HINT, inspectModelGlb, modelExtrasOf, readAccessor, readGlb,
} from '../../src/features/maps/aircraft/modelContract.js';
import { FIXTURE_EXTRAS, FIXTURE_LEVEL, FIXTURE_PATH, FIXTURE_TYPE, buildFixtureGlb } from './lib/fixture.mjs';

// The fixture of the 3D model contract v2 (lib/fixture.mjs), as tests/fixtures/models/occ-v2-fixture.glb keeps it:
// built again in memory it gives the same bytes, it passes the contract, and its accessors are what the contract asks
// of a quantized model (POSITION and NORMAL quantized, _DETAIL four plain bytes, uint16 indices, one primitive).
const kept = () => new Uint8Array(fs.readFileSync(FIXTURE_PATH));
const same = (a, b) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));

describe('the model contract v2 fixture GLB', () => {
  it('is rebuilt byte for byte, and the same twice (rebuild it with node scripts/models/build-fixture.mjs)', async () => {
    const first = await buildFixtureGlb();
    const second = await buildFixtureGlb();
    expect(same(first, second)).toBe(true);
    expect(same(first, kept())).toBe(true);
  });

  it('passes the contract as an A320 l1 and carries its extras in asset.extras.occ', () => {
    const { errors, stats, json } = inspectModelGlb(kept(), { type: FIXTURE_TYPE, level: FIXTURE_LEVEL });
    expect(errors).toEqual([]);
    expect(stats).toMatchObject({ triangles: 390, vertices: 1170, primitives: 1 });
    expect(modelExtrasOf(json)).toEqual(FIXTURE_EXTRAS);
    expect(json.asset.generator).toBe('ELEVANT scripts/models/lib/fixture.mjs (contrato v2)');
  });

  it('quantizes POSITION to SHORT and NORMAL to BYTE, keeps _DETAIL as plain bytes and the indices as uint16', () => {
    const { json } = readGlb(kept());
    expect(json.extensionsUsed).toEqual(['KHR_mesh_quantization']);
    expect(json.extensionsRequired).toEqual(['KHR_mesh_quantization']);
    expect(json.meshes).toHaveLength(1);
    expect(json.meshes[0].primitives).toHaveLength(1);
    const [primitive] = json.meshes[0].primitives;
    expect(Object.keys(primitive.attributes).sort()).toEqual(['NORMAL', 'POSITION', '_DETAIL']);
    const accessor = name => json.accessors[primitive.attributes[name]];
    expect(accessor('POSITION')).toMatchObject({ type: 'VEC3', componentType: COMPONENT_TYPES.SHORT, normalized: true });
    expect(accessor('NORMAL')).toMatchObject({ type: 'VEC3', componentType: COMPONENT_TYPES.BYTE, normalized: true });
    expect(accessor('_DETAIL')).toMatchObject({ type: 'VEC4', componentType: COMPONENT_TYPES.UNSIGNED_BYTE });
    expect(accessor('_DETAIL').normalized ?? false).toBe(false);
    expect(json.accessors[primitive.indices]).toMatchObject({ type: 'SCALAR', componentType: COMPONENT_TYPES.UNSIGNED_SHORT });
    expect(json.materials).toEqual([expect.objectContaining({ name: 'occ' })]);
    for (const key of ['images', 'textures', 'samplers', 'animations', 'skins']) expect(json).not.toHaveProperty(key);
  });

  it('paints every surface, several zones, parts and occlusions in _DETAIL, and stands on the ground', () => {
    const { json, bin } = readGlb(kept());
    const [primitive] = json.meshes[0].primitives;
    const detail = readAccessor(json, bin, primitive.attributes._DETAIL);
    const values = name => [...new Set(detail.filter((_, i) => i % 4 === DETAIL_CHANNELS[name]))].sort((a, b) => a - b);
    expect(values('surface')).toEqual(Object.values(SURFACE));
    expect(values('part')).toEqual([0, 1, 2, 3, 4]);
    expect(values('zone')).toEqual([ZONE_HINT.auto, ZONE_HINT.fuselage, ZONE_HINT.belly, ZONE_HINT.fin, ZONE_HINT.stabiliser,
      ZONE_HINT.wing, ZONE_HINT.engine, ZONE_HINT.nose]);
    expect(values('ao')).toEqual(expect.arrayContaining([120, 160, 220, 255]));
    // Through its node's offset and uniform scale, the quantized positions are metres: the wheel on z = 0, the fin
    // 11.89 m up, the nose and the tail at ±18.785 m.
    const { translation, scale } = json.nodes[0];
    const position = readAccessor(json, bin, primitive.attributes.POSITION);
    const axis = k => position.filter((_, i) => i % 3 === k).map(value => translation[k] + scale[k] * Math.max(value / 32767, -1));
    expect(Math.min(...axis(2))).toBeCloseTo(0, 2);
    expect(Math.max(...axis(2))).toBeCloseTo(11.89, 2);
    expect(Math.max(...axis(1))).toBeCloseTo(18.785, 2);
    expect(Math.min(...axis(1))).toBeCloseTo(-18.785, 2);
  });
});
