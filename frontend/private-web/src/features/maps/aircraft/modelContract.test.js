// @vitest-environment node
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import { MAX_ENGINES, frameUniforms, liveryFrame } from './liveryMaterial';
import {
  AO_OPEN, COMPONENT_TYPES, DETAIL_LIMITS, DETAIL_THREE_ATTRIBUTE, MANIFEST_LEVELS, MANIFEST_SCHEMA, MAX_FRAME_ENGINES,
  MODEL_BUDGETS, MODEL_FILE_PATTERN, MODEL_TYPE_ORDER, REST_POSE, SURFACE, ZONE_HINT, assembleManifest, chainMatrixAt,
  chainSamples, decodeDetail, encodeDetail, frameFromLivery, inspectModelGlb, keyValueAt, liveryFrameOf, modelExtrasOf,
  modelFileName, modelFolderFiles, readAccessor, readGlb, transformPoint, validateEntry, validateManifest,
  validateModelExtras, validateModelGltf,
} from './modelContract.js';
import { AIRCRAFT_TYPES } from './types';

// The 3D model contract v2 (plan «Modelos 3D v2», PR 1): its constants, its arithmetic, and every check against the
// fixture GLB (tests/fixtures/models/occ-v2-fixture.glb, built by scripts/models/build-fixture.mjs) and its breakages.
const FIXTURE = fileURLToPath(new URL('../../../../tests/fixtures/models/occ-v2-fixture.glb', import.meta.url));
const fixtureBytes = () => new Uint8Array(fs.readFileSync(FIXTURE));
const fixture = () => readGlb(fixtureBytes());
const clone = value => JSON.parse(JSON.stringify(value));
const fixtureExtras = () => clone(modelExtrasOf(fixture().json));
const SHA = 'ab'.repeat(32);
// A point to the nanometre, without negative zeros.
const rounded = point => point.map(value => +value.toFixed(9) + 0);
const SHA2 = 'cd'.repeat(32);

// A GLB from a document and its binary chunk (padded as the format asks).
function glbOf(json, bin) {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = Math.ceil(text.byteLength / 4) * 4;
  const binLength = Math.ceil(bin.byteLength / 4) * 4;
  const out = new Uint8Array(28 + jsonLength + binLength);
  const view = new DataView(out.buffer);
  out.fill(0x20, 20, 20 + jsonLength);
  out.set(text, 20);
  out.set(bin, 28 + jsonLength);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.byteLength, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  view.setUint32(20 + jsonLength, binLength, true);
  view.setUint32(24 + jsonLength, 0x004e4942, true);
  return out;
}

function entryOf({ l1 = {}, l2 = null, ...rest } = {}) {
  return {
    name: 'Airbus A320',
    proxy: false,
    licence: 'GPL-2.0-only',
    changeDate: '2026-12-16',
    dims: { lengthM: 37.57, spanM: 35.8, heightM: 11.76 },
    gear: 'model',
    parts: 4,
    spinParts: 2,
    lights: 2,
    files: {
      l1: { file: modelFileName('l1', SHA), bytes: 200_000, sha256: SHA, triangles: 12_000, vertices: 9_000, ...l1 },
      ...(l2 === null ? {} : {
        l2: { file: modelFileName('l2', SHA2), bytes: 1_500_000, sha256: SHA2, triangles: 60_000, vertices: 70_000,
          primitives: 2, ...l2 },
      }),
    },
    sources: [{
      role: 'base', repository: 'FGMEMBERS/A320-family', commit: '0123456789abcdef0123456789abcdef01234567',
      files: ['Models/a320.ac'], licence: 'GPL-2.0-only', authors: ['FlightGear contributors'], upstream: null,
    }],
    ...rest,
  };
}

describe('the model contract v2: constants', () => {
  it('lists 32 types, each one in types.js; the 767-300, the 1900D and the Challenger 350 stay procedural', () => {
    expect(MODEL_TYPE_ORDER).toHaveLength(32);
    expect(new Set(MODEL_TYPE_ORDER).size).toBe(32);
    for (const type of MODEL_TYPE_ORDER) expect(AIRCRAFT_TYPES[type], type).toBeDefined();
    for (const type of ['B763', 'B190', 'CL35']) expect(MODEL_TYPE_ORDER).not.toContain(type);
  });

  it('fixes the budgets, the manifest levels and the frame to what the livery material reads', () => {
    expect(MODEL_BUDGETS).toEqual({
      l2: { maxTriangles: 150000, maxBytes: 2883584 },
      l1: { maxTriangles: 20000, maxBytes: 419430, primitives: 1, minTriangles: 8000 },
      maxVerticesPerPrimitive: 65535, maxParts: 63, maxSpinParts: 12, maxChainSteps: 4, maxKeysPerStep: 16,
      maxLights: 32, totalBytes: 83886080, partSamples: 32,
    });
    expect(Object.isFrozen(MODEL_BUDGETS.l1)).toBe(true);
    expect(MANIFEST_LEVELS).toEqual({ l1: { maxTriangles: 20000, primitives: 1 }, l2: { maxTriangles: 150000 } });
    expect(MAX_FRAME_ENGINES).toBe(MAX_ENGINES);
    expect(REST_POSE).toEqual({ gear: 1, flap: 0, spoiler: 0, reverser: 0 });
  });

  it('names a model file by its level and the first 12 hex digits of its SHA-256', () => {
    expect(modelFileName('l1', SHA)).toBe('l1.abababababab.glb');
    expect(modelFileName('l2', SHA2)).toMatch(MODEL_FILE_PATTERN);
    for (const name of ['l1.gltf', 'l2.bin', 'l3.abababababab.glb', 'l1.ABABABABABAB.glb', 'l1.abababababab.glb.map']) {
      expect(name).not.toMatch(MODEL_FILE_PATTERN);
    }
    expect(() => modelFileName('l3', SHA)).toThrow(TypeError);
    expect(() => modelFileName('l1', SHA.toUpperCase())).toThrow(TypeError);
    expect(() => modelFileName('l1', SHA.slice(1))).toThrow(TypeError);
    expect(modelFolderFiles(entryOf({ l2: {} }))).toEqual([
      'LICENSE', 'NOTICE.md', 'SOURCE.md', 'entry.json', 'l1.abababababab.glb', 'l2.cdcdcdcdcdcd.glb',
    ]);
  });
});

describe('the model contract v2: _DETAIL', () => {
  it('packs occlusion, part, surface and zone in four bytes and reads them back', () => {
    expect(encodeDetail()).toEqual([AO_OPEN, 0, SURFACE.paint, ZONE_HINT.auto]);
    const detail = encodeDetail({ ao: 17, part: 63, surface: SURFACE.fan, zone: ZONE_HINT.propeller });
    expect(detail).toEqual([17, 63, 7, 10]);
    expect(decodeDetail([9, 9, 9, 9, ...detail], 4)).toEqual({ ao: 17, part: 63, surface: 7, zone: 10 });
    expect(DETAIL_LIMITS).toEqual({ ao: 255, part: 63, surface: 7, zone: 10 });
    expect(DETAIL_THREE_ATTRIBUTE).toBe('_detail');
  });

  it('refuses a value out of its channel', () => {
    for (const values of [{ ao: 256 }, { ao: -1 }, { part: 64 }, { surface: 8 }, { zone: 11 }, { part: 1.5 }, { zone: '1' }]) {
      expect(() => encodeDetail(values), JSON.stringify(values)).toThrow(RangeError);
    }
  });
});

describe('the model contract v2: chains', () => {
  it('interpolates keys linearly and holds them beyond their ends', () => {
    const keys = [[0.2, -90], [0.6, -30], [1, 0]];
    expect(keyValueAt(keys, 0)).toBe(-90);
    expect(keyValueAt(keys, 0.4)).toBeCloseTo(-60, 12);
    expect(keyValueAt(keys, 0.8)).toBeCloseTo(-15, 12);
    expect(keyValueAt(keys, 1)).toBe(0);
    expect(keyValueAt([], 0.5)).toBe(0);
  });

  it('turns a gear leg about its pivot (right-handed) and is the identity at rest', () => {
    const [leg] = fixtureExtras().parts;
    const foot = [-2.5, -1.5, 0.6];
    const rest = chainMatrixAt(leg.chain, REST_POSE.gear);
    rest.forEach((value, i) => expect(value).toBeCloseTo([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1][i], 12));
    // Retracted (t = 0): −90° about +y through the top of the leg brings the foot inboard, level with the pivot.
    expect(rounded(transformPoint(chainMatrixAt(leg.chain, 0), foot))).toEqual([-0.7, -1.5, 2.4]);
    const quarter = [{ op: 'rotate', pivot: [0, 0, 0], axis: [0, 0, 1], keys: [[0, 90], [1, 90]] }];
    expect(rounded(transformPoint(chainMatrixAt(quarter, 0.5), [1, 0, 0]))).toEqual([0, 1, 0]);
  });

  it('composes the steps in order, the first one innermost, and samples a chain 32 times from t = 0 to 1', () => {
    const chain = [
      { op: 'rotate', pivot: [0, 0, 0], axis: [0, 0, 1], keys: [[0, 90], [1, 90]] },
      { op: 'translate', pivot: [0, 0, 0], axis: [1, 0, 0], keys: [[0, 2], [1, 2]] },
    ];
    expect(rounded(transformPoint(chainMatrixAt(chain, 0.5), [1, 0, 0]))).toEqual([2, 1, 0]);
    const door = fixtureExtras().parts[1];
    const samples = chainSamples(door.chain);
    expect(samples).toHaveLength(MODEL_BUDGETS.partSamples);
    expect(samples[0]).toEqual(chainMatrixAt(door.chain, 0));
    expect(samples[31]).toEqual(chainMatrixAt(door.chain, 1));
    expect(samples[10]).toEqual(chainMatrixAt(door.chain, 10 / 31));
  });
});

describe('the model contract v2: the frame of the livery', () => {
  it('carries what liveryFrame measures, to the millimetre, and gives it back in the shape frameUniforms reads', () => {
    const measured = liveryFrame(new Float32Array(0), AIRCRAFT_TYPES.A333);
    const frame = frameFromLivery(measured);
    const extras = { ...fixtureExtras(), type: 'A333', frame };
    expect(validateModelExtras(extras, { type: 'A333', level: 'l1' })).toEqual([]);
    expect(frame.fuselage.noseYM).toBeCloseTo(measured.yMinM + 2 * measured.halfLengthM, 3);
    const back = liveryFrameOf(frame);
    expect(Object.isFrozen(back.engines[0])).toBe(true);
    expect(Object.keys(back).sort()).toEqual(Object.keys(measured).sort());
    const uniforms = frameUniforms(back);
    const expected = frameUniforms(measured);
    for (const [name, { value }] of Object.entries(expected)) {
      Array.from(value).forEach((number, i) => expect(uniforms[name].value[i], `${name}[${i}]`).toBeCloseTo(number, 2));
    }
  });
});

describe('the model contract v2: the fixture GLB', () => {
  it('passes every check as an A320 l1', () => {
    const report = inspectModelGlb(fixtureBytes(), { type: 'A320', level: 'l1' });
    expect(report.errors).toEqual([]);
    expect(report.stats).toEqual({ bytes: fixtureBytes().byteLength, triangles: 390, vertices: 1170, primitives: 1 });
    expect(report.extras.parts.map(part => part.id)).toEqual([1, 2, 3, 4]);
  });

  it('reads through three\'s GLTFLoader with _DETAIL as `_detail` bytes and the extras on gltf.asset', async () => {
    const bytes = fixtureBytes();
    const gltf = await new Promise((resolve, reject) => {
      new THREE_PARTS.GLTFLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '',
        resolve, reject);
    });
    expect(gltf.asset.extras.occ).toEqual(modelExtrasOf(fixture().json));
    const meshes = [];
    gltf.scene.traverse(object => {
      if (object.isMesh) meshes.push(object);
    });
    expect(meshes).toHaveLength(1);
    const detail = meshes[0].geometry.getAttribute(DETAIL_THREE_ATTRIBUTE);
    expect(detail.itemSize).toBe(4);
    expect(detail.normalized).toBe(false);
    expect(detail.array).toBeInstanceOf(Uint8Array);
    expect(meshes[0].material.name).toBe('occ');
  });

  it('describes itself in an entry that passes the contract', () => {
    const bytes = fixtureBytes();
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const { stats, extras } = inspectModelGlb(bytes, { type: 'A320', level: 'l1' });
    const entry = entryOf({
      parts: extras.parts.length,
      spinParts: extras.parts.filter(part => part.driver === 'spin').length,
      lights: extras.lights.length,
      l1: { file: modelFileName('l1', sha256), bytes: stats.bytes, sha256, triangles: stats.triangles, vertices: stats.vertices },
    });
    expect(validateEntry(entry, 'A320')).toEqual([]);
  });

  it('refuses a type, a level or budgets that are not the file\'s', () => {
    expect(inspectModelGlb(fixtureBytes(), { type: 'B738', level: 'l1' }).errors)
      .toEqual(['asset.extras.occ.type: is A320, not B738']);
    expect(inspectModelGlb(fixtureBytes(), { type: 'A320', level: 'l2' }).errors).toEqual([
      'asset.extras.occ.level: is l1, not l2',
      'glb: an l2 model has more than 20000 triangles (else l1 is the model)',
    ]);
    const { json, bin } = fixture();
    const padded = new Uint8Array(MODEL_BUDGETS.l1.maxBytes);
    padded.set(bin);
    expect(inspectModelGlb(glbOf(json, padded), { type: 'A320', level: 'l1' }).errors)
      .toEqual([expect.stringMatching(/^glb: \d+ bytes, more than 419430 for l1$/)]);
  });

  it('refuses what is not a GLB of one JSON and one BIN chunk', () => {
    const bytes = fixtureBytes();
    const broken = (mutate) => {
      const copy = bytes.slice();
      mutate(new DataView(copy.buffer), copy);
      return inspectModelGlb(copy, { type: 'A320', level: 'l1' }).errors;
    };
    expect(broken(view => view.setUint32(0, 0x12345678, true))).toEqual(['glb: The file is not a GLB (no glTF magic).']);
    expect(broken(view => view.setUint32(4, 1, true))).toEqual(['glb: The GLB is not version 2.']);
    expect(broken(view => view.setUint32(8, 12, true))).toEqual(['glb: The GLB\'s length does not match its bytes.']);
    const { json, bin } = fixture();
    const extra = new Uint8Array(glbOf(json, bin).byteLength + 12);
    extra.set(glbOf(json, bin));
    new DataView(extra.buffer).setUint32(8, extra.byteLength, true);
    expect(inspectModelGlb(extra).errors[0]).toMatch(/one padded BIN chunk and nothing else/);
    expect(() => readGlb('glTF')).toThrow(TypeError);
  });

  it('refuses a vertex of an unknown part, surface or zone, and an index past its vertices', () => {
    const { json, bin } = fixture();
    const primitive = json.meshes[0].primitives[0];
    const detailAccessor = json.accessors[primitive.attributes._DETAIL];
    const view = json.bufferViews[detailAccessor.bufferView];
    const at = vertex => (view.byteOffset ?? 0) + (detailAccessor.byteOffset ?? 0) + vertex * view.byteStride;
    const corrupt = bin.slice();
    corrupt[at(5) + 1] = 9;
    corrupt[at(6) + 2] = 8;
    corrupt[at(7) + 3] = 11;
    const indices = json.accessors[primitive.indices];
    const indexAt = (json.bufferViews[indices.bufferView].byteOffset ?? 0) + (indices.byteOffset ?? 0);
    new DataView(corrupt.buffer, corrupt.byteOffset).setUint16(indexAt, 4000, true);
    expect(inspectModelGlb(glbOf(json, corrupt), { type: 'A320', level: 'l1' }).errors).toEqual([
      'meshes[0].primitives[0].indices: index 4000 is past the 1170 vertices',
      'meshes[0].primitives[0].attributes._DETAIL: vertex 5 names part 9, not one of asset.extras.occ.parts',
      'meshes[0].primitives[0].attributes._DETAIL: vertex 6 has surface 8, beyond 7',
      'meshes[0].primitives[0].attributes._DETAIL: vertex 7 has zone 11, beyond 10',
    ]);
    expect(readAccessor(json, bin, primitive.indices).slice(0, 3)).toEqual([0, 1, 2]);
  });
});

describe('the model contract v2: the glTF document', () => {
  const check = mutate => {
    const { json } = fixture();
    mutate(json);
    return validateModelGltf(json, { type: 'A320', level: 'l1' });
  };
  const attribute = (json, name) => json.accessors[json.meshes[0].primitives[0].attributes[name]];

  it('asks for KHR_mesh_quantization alone, no images, textures, samplers, animations, skins or cameras', () => {
    expect(check(json => json.extensionsUsed.push('KHR_draco_mesh_compression')))
      .toEqual(['extensionsUsed: must be exactly ["KHR_mesh_quantization"]']);
    expect(check(json => { json.extensionsRequired = []; }))
      .toEqual(['extensionsRequired: must be exactly ["KHR_mesh_quantization"]']);
    for (const key of ['images', 'textures', 'samplers', 'animations', 'skins', 'cameras']) {
      expect(check(json => { json[key] = [{}]; })).toEqual([`${key}: a model has none`]);
    }
    expect(check(json => { json.extensions = { EXT_meshopt_compression: {} }; }))
      .toEqual(['extensions: a model declares no root extensions']);
  });

  it('asks for one material "occ", one mesh, one node of translation and uniform scale, one scene', () => {
    expect(check(json => { json.materials[0].name = 'body'; })).toEqual(['materials: must be exactly one material named "occ"']);
    expect(check(json => json.materials.push({ name: 'occ' }))).toEqual(['materials: must be exactly one material named "occ"']);
    expect(check(json => json.meshes.push(clone(json.meshes[0])))).toEqual(['meshes: must be exactly one mesh']);
    expect(check(json => { json.nodes[0].rotation = [0, 0, 0.7071068, 0.7071068]; }))
      .toEqual(['nodes[0].rotation: must be absent or the identity']);
    expect(check(json => { json.nodes[0].scale = [1, 2, 1]; })).toEqual(['nodes[0].scale: must be absent or uniform and positive']);
    expect(check(json => { json.nodes[0].matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }))
      .toEqual(['nodes[0].matrix: is not allowed']);
    expect(check(json => { json.scenes[0].nodes = []; })).toEqual(['scenes: must be exactly one scene holding node 0']);
    expect(check(json => { json.buffers[0].uri = 'l1.bin'; }))
      .toEqual(['buffers: must be exactly one buffer, the GLB\'s binary chunk (no uri)']);
  });

  it('asks for triangles of uint16 indices, POSITION, NORMAL and _DETAIL exactly, and one primitive in l1', () => {
    expect(check(json => { attribute(json, '_DETAIL').normalized = true; }))
      .toEqual(['meshes[0].primitives[0].attributes._DETAIL: must be VEC4 UNSIGNED_BYTE, not normalized']);
    expect(check(json => { attribute(json, 'POSITION').componentType = COMPONENT_TYPES.FLOAT; }))
      .toEqual(['meshes[0].primitives[0].attributes.POSITION: must be VEC3 SHORT, normalized']);
    expect(check(json => { attribute(json, 'NORMAL').normalized = false; }))
      .toEqual(['meshes[0].primitives[0].attributes.NORMAL: must be VEC3 BYTE, normalized']);
    expect(check(json => { json.meshes[0].primitives[0].attributes.TEXCOORD_0 = 0; }))
      .toEqual(['meshes[0].primitives[0].attributes: must be exactly POSITION, NORMAL, _DETAIL']);
    expect(check(json => { json.accessors[json.meshes[0].primitives[0].indices].componentType = COMPONENT_TYPES.UNSIGNED_INT; }))
      .toEqual(['meshes[0].primitives[0].indices: must be SCALAR UNSIGNED_SHORT']);
    expect(check(json => { json.meshes[0].primitives[0].mode = 1; })).toEqual(['meshes[0].primitives[0].mode: must be TRIANGLES (4)']);
    expect(check(json => { json.meshes[0].primitives[0].targets = [{}]; }))
      .toEqual(['meshes[0].primitives[0].targets: a model has no morph targets']);
    expect(check(json => json.meshes[0].primitives.push(clone(json.meshes[0].primitives[0]))))
      .toEqual(['meshes[0].primitives: an l1 model has exactly 1 primitive']);
    expect(check(json => { attribute(json, 'POSITION').count = 70000; })).toEqual(expect.arrayContaining([
      'meshes[0].primitives[0]: must have 1 to 65535 vertices',
    ]));
  });

  it('asks for asset.extras holding only occ, and checks it', () => {
    expect(check(json => { json.asset.extras.other = 1; })).toEqual(['asset.extras: must hold only "occ"']);
    expect(check(json => { delete json.asset.extras; })).toEqual(['asset.extras: must hold only "occ"']);
    expect(check(json => { json.asset.extras.occ.schema = 1; })).toEqual(['asset.extras.occ.schema: must be 2']);
  });
});

describe('the model contract v2: asset.extras.occ', () => {
  const check = (mutate, options = { type: 'A320', level: 'l1' }) => {
    const extras = fixtureExtras();
    mutate(extras);
    return validateModelExtras(extras, options);
  };
  const gearPart = id => ({
    id, name: `part ${id}`, kind: 'gear-door', driver: 'gear',
    chain: [{ op: 'rotate', pivot: [0, 0, 1], axis: [1, 0, 0], keys: [[0, 90], [1, 0]] }],
  });
  const spinPart = id => ({ id, name: `fan ${id}`, kind: 'fan', driver: 'spin', pivot: [0, 0, 1], axis: [0, 1, 0], blades: 18 });

  it('accepts the fixture\'s and names its type and level', () => {
    expect(check(() => {})).toEqual([]);
    expect(check(() => {}, { type: 'A321', level: 'l1' })).toEqual(['occ.type: is A320, not A321']);
    expect(check(extras => { extras.type = 'B763'; }, {})).toEqual(['occ.type: B763 is not a model type']);
    expect(check(extras => { extras.level = 'l3'; })).toEqual(['occ.level: must be l1 or l2']);
    expect(check(extras => { extras.extra = true; })).toEqual(['occ.extra: is not part of the contract']);
    expect(validateModelExtras(null)).toEqual(['occ: must be an object']);
  });

  it('asks for a complete, finite frame of at most two nacelles per side', () => {
    expect(check(extras => { extras.frame.fuselage.noseYM = extras.frame.fuselage.tailYM; }))
      .toEqual(['occ.frame.fuselage.noseYM: must be ahead of tailYM']);
    expect(check(extras => { extras.frame.fin.topZM = Number.NaN; })).toEqual(['occ.frame.fin.topZM: must be a finite number']);
    expect(check(extras => { delete extras.frame.name.heightM; })).toEqual(['occ.frame.name.heightM: is missing']);
    expect(check(extras => { extras.frame.engines = [0, 1, 2].map(() => clone(extras.frame.engines[0])); }))
      .toEqual(['occ.frame.engines: must list at most 2 nacelles per side']);
    expect(check(extras => { extras.frame.engines[0].xM = -5.75; }))
      .toEqual(['occ.frame.engines[0].xM: is measured from the centre line, never negative']);
  });

  it('holds at most 63 parts with unique ids from 1 to 63, 12 of them spinning', () => {
    expect(check(extras => { extras.parts = Array.from({ length: 64 }, (_, i) => gearPart(i + 1)); })).toEqual([
      'occ.parts: 64 parts, more than 63',
      'occ.parts[63].id: must be an integer from 1 to 63',
    ]);
    expect(check(extras => { extras.parts = Array.from({ length: 63 }, (_, i) => gearPart(i + 1)); })).toEqual([]);
    expect(check(extras => { extras.parts[1].id = 1; })).toEqual(['occ.parts[1].id: 1 is repeated']);
    expect(check(extras => { extras.parts[0].id = 0; })).toEqual(['occ.parts[0].id: must be an integer from 1 to 63']);
    expect(check(extras => { extras.parts = Array.from({ length: 13 }, (_, i) => spinPart(i + 1)); }))
      .toEqual(['occ.parts: 13 spinning parts, more than 12']);
    expect(check(extras => { extras.parts = Array.from({ length: 12 }, (_, i) => spinPart(i + 1)); })).toEqual([]);
  });

  it('gives each kind of part the drivers it may have, and spinning parts a pivot, an axis and blades', () => {
    // The rest pose follows the driver declared: a flap rests at t = 0, where this leg is −90°.
    expect(check(extras => { extras.parts[0].driver = 'flap'; })).toEqual([
      'occ.parts[0].driver: a gear-leg moves with gear, not flap',
      'occ.parts[0].chain[0].keys: is -90 at rest (t = 0), not 0: the GLB holds the rest pose',
    ]);
    expect(check(extras => { extras.parts[0].kind = 'landing-gear'; })).toEqual([expect.stringMatching(/^occ\.parts\[0\]\.kind: must be one of/)]);
    expect(check(extras => { extras.parts[2].kind = 'flap'; })).toEqual(['occ.parts[2].driver: a flap moves with flap, not spin']);
    expect(check(extras => { extras.parts[2].blades = 0; })).toEqual(['occ.parts[2].blades: must be an integer from 1 to 64']);
    expect(check(extras => { extras.parts[2].axis = [0, 1.01, 0]; }))
      .toEqual(['occ.parts[2].axis: must be a unit vector (±0.001)']);
    expect(check(extras => { extras.parts[2].chain = []; })).toEqual(['occ.parts[2].chain: is not part of the contract']);
  });

  it('keeps chains within 4 steps of unit axes and 16 increasing keys in [0, 1], 0 at rest', () => {
    const step = { op: 'rotate', pivot: [0, 0, 1], axis: [1, 0, 0], keys: [[0, 90], [1, 0]] };
    expect(check(extras => { extras.parts[0].chain = [1, 2, 3, 4, 5].map(() => clone(step)); }))
      .toEqual(['occ.parts[0].chain: 5 steps, more than 4']);
    expect(check(extras => { extras.parts[0].chain = [1, 2, 3, 4].map(() => clone(step)); })).toEqual([]);
    const keys = Array.from({ length: 17 }, (_, i) => [i / 16, i === 16 ? 0 : 10]);
    expect(check(extras => { extras.parts[0].chain[0].keys = keys; }))
      .toEqual(['occ.parts[0].chain[0].keys: 17 keys, more than 16']);
    expect(check(extras => { extras.parts[0].chain[0].keys = keys.slice(1); })).toEqual([]);
    expect(check(extras => { extras.parts[0].chain[0].keys = [[0, -90], [0, -20], [1, 0]]; }))
      .toEqual(['occ.parts[0].chain[0].keys[1]: t must increase strictly']);
    expect(check(extras => { extras.parts[0].chain[0].keys = [[-0.1, -90], [1, 0]]; }))
      .toEqual(['occ.parts[0].chain[0].keys[0]: t -0.1 is outside [0, 1]']);
    expect(check(extras => { extras.parts[0].chain[0].keys = [[0, 0]]; }))
      .toEqual(['occ.parts[0].chain[0].keys: must list 2 to 16 keys [t, value]']);
    expect(check(extras => { extras.parts[0].chain[0].keys = [[0, -90], [1, -5]]; }))
      .toEqual(['occ.parts[0].chain[0].keys: is -5 at rest (t = 1), not 0: the GLB holds the rest pose']);
    expect(check(extras => { extras.parts[0].chain[0].axis = [0, 0.9, 0]; }))
      .toEqual(['occ.parts[0].chain[0].axis: must be a unit vector (±0.001)']);
    expect(check(extras => { extras.parts[0].chain[0].op = 'scale'; }))
      .toEqual(['occ.parts[0].chain[0].op: must be one of rotate, translate']);
    expect(check(extras => { extras.parts[0].chain[0].keys = [[0, -400], [1, 0]]; }))
      .toEqual(['occ.parts[0].chain[0].keys[0]: -400 degrees is more than a turn']);
    // A flap rests retracted (t = 0).
    expect(check(extras => {
      extras.parts[0] = { id: 1, name: 'flap', kind: 'flap', driver: 'flap',
        chain: [{ op: 'rotate', pivot: [0, 0, 1], axis: [1, 0, 0], keys: [[0, 0], [1, 35]] }] };
    })).toEqual([]);
  });

  it('places at most 32 lights of known kinds, any of them with an optional direction and cone', () => {
    const nav = { kind: 'beacon-top', pos: [0, 0, 5.2], part: 0 };
    expect(check(extras => { extras.lights = Array.from({ length: 33 }, () => clone(nav)); }))
      .toEqual(['occ.lights: 33 lights, more than 32']);
    expect(check(extras => { extras.lights = Array.from({ length: 32 }, () => clone(nav)); })).toEqual([]);
    expect(check(extras => { extras.lights[0].kind = 'searchlight'; })).toEqual([expect.stringMatching(/^occ\.lights\[0\]\.kind:/)]);
    // A landing light without its beam, a navigation light with its sector: both are in the contract.
    expect(check(extras => { extras.lights[0] = { kind: 'landing-left', pos: [-5, 2, 2], part: 1 }; })).toEqual([]);
    expect(check(extras => {
      extras.lights[0] = { kind: 'nav-left', pos: [-5, 2, 2], dir: [-1, 0, 0], coneDeg: 110, part: 0 };
    })).toEqual([]);
    expect(check(extras => {
      extras.lights[0] = { kind: 'taxi', pos: [0, 15, 1.2], dir: [0, 1, 0], coneDeg: 40, part: 1 };
    })).toEqual([]);
    expect(check(extras => { extras.lights[0].dir = [0, 1, 0]; })).toEqual([]);
    expect(check(extras => { extras.lights[0].coneDeg = 180; })).toEqual([]);
    // Given, they must be valid.
    expect(check(extras => { extras.lights[0].dir = [0, 2, 0]; }))
      .toEqual([expect.stringMatching(/^occ\.lights\[0\]\.dir: must be a unit vector/)]);
    expect(check(extras => { extras.lights[0].dir = null; }))
      .toEqual([expect.stringMatching(/^occ\.lights\[0\]\.dir: must be a unit vector/)]);
    for (const coneDeg of [0, -10, 181, Number.NaN, '40', null]) {
      expect(check(extras => { extras.lights[0].coneDeg = coneDeg; }), String(coneDeg))
        .toEqual(['occ.lights[0].coneDeg: must be more than 0 and at most 180']);
    }
    expect(check(extras => { extras.lights[0].colour = 'red'; }))
      .toEqual(['occ.lights[0].colour: is not part of the contract']);
    expect(check(extras => { extras.lights[0].part = 3; })).toEqual(['occ.lights[0].part: a light does not ride a spinning part']);
    expect(check(extras => { extras.lights[0].part = 9; })).toEqual(['occ.lights[0].part: 9 is not one of the parts']);
  });

  it('lists the cabin\'s doors on L or R, of known kinds, inside the fuselage', () => {
    expect(check(extras => { extras.cabin.source = 'estimado'; })).toEqual(['occ.cabin.source: must be one of modelo, tabla']);
    expect(check(extras => { extras.cabin.doors[0].side = 'LR'; })).toEqual(['occ.cabin.doors[0].side: must be L or R']);
    expect(check(extras => { extras.cabin.doors[0].kind = 'hatch'; }))
      .toEqual(['occ.cabin.doors[0].kind: must be one of pax, service, emergency, overwing, cargo']);
    expect(check(extras => { extras.cabin.doors[0].yM = 30; }))
      .toEqual(['occ.cabin.doors[0].yM: 30 is outside the fuselage (-18.785 to 18.785)']);
    expect(check(extras => { extras.cabin.doors[1].widthM = 0; })).toEqual(['occ.cabin.doors[1].widthM: must be a positive number']);
    expect(check(extras => { extras.cabin = { source: 'tabla', doors: [] }; })).toEqual([]);
  });
});

describe('the model contract v2: entry.json', () => {
  it('accepts a sound entry, with and without l2', () => {
    expect(validateEntry(entryOf(), 'A320')).toEqual([]);
    expect(validateEntry(entryOf({ l2: {} }), 'A320')).toEqual([]);
    expect(validateEntry(entryOf(), 'B763')).toEqual(['entry: B763 is not a model type']);
    expect(validateEntry(entryOf({ hasGear: false }), 'A320')).toEqual(['entry.hasGear: is not part of the contract']);
  });

  it('names each file by its hash and keeps it within its level\'s budget', () => {
    expect(validateEntry(entryOf({ l1: { file: 'l1.gltf' } }), 'A320'))
      .toEqual(['entry.files.l1.file: must be l1.abababababab.glb, named by its SHA-256']);
    expect(validateEntry(entryOf({ l1: { sha256: SHA.toUpperCase() } }), 'A320'))
      .toEqual(['entry.files.l1.sha256: must be 64 lowercase hex digits']);
    expect(validateEntry(entryOf({ l1: { bytes: 419431 } }), 'A320'))
      .toEqual(['entry.files.l1.bytes: must be an integer from 1 to 419430']);
    expect(validateEntry(entryOf({ l1: { triangles: 20001 } }), 'A320'))
      .toEqual(['entry.files.l1.triangles: must be an integer from 1 to 20000']);
    expect(validateEntry(entryOf({ l1: { vertices: 65536 } }), 'A320'))
      .toEqual(['entry.files.l1.vertices: must be an integer from 3 to 65535']);
    expect(validateEntry(entryOf({ l2: { bytes: 2883585 } }), 'A320'))
      .toEqual(['entry.files.l2.bytes: must be an integer from 1 to 2883584']);
    expect(validateEntry(entryOf({ l2: { triangles: 150001 } }), 'A320'))
      .toEqual(['entry.files.l2.triangles: must be an integer from 1 to 150000']);
    expect(validateEntry(entryOf({ l2: { vertices: 131071, primitives: 2 } }), 'A320'))
      .toEqual(['entry.files.l2.vertices: must be an integer from 3 to 131070']);
    expect(validateEntry(entryOf({ l2: { triangles: 20000 } }), 'A320'))
      .toEqual(['entry.files.l2.triangles: an l2 exists only above 20000 triangles']);
    expect(validateEntry(entryOf({ l1: { triangles: 7999 }, l2: {} }), 'A320'))
      .toEqual(['entry.files.l1.triangles: must be at least 8000 next to its l2']);
    expect(validateEntry(entryOf({ l1: { triangles: 7999 } }), 'A320')).toEqual([]);
    expect(validateEntry(entryOf({ files: { l2: entryOf({ l2: {} }).files.l2 } }), 'A320')).toEqual(['entry.files.l1: is missing']);
  });

  it('counts parts, spinning parts and lights within the budgets', () => {
    expect(validateEntry(entryOf({ parts: 64 }), 'A320')).toEqual(['entry.parts: must be an integer from 0 to 63']);
    expect(validateEntry(entryOf({ parts: 20, spinParts: 13 }), 'A320')).toEqual(['entry.spinParts: must be an integer from 0 to 12']);
    expect(validateEntry(entryOf({ parts: 1, spinParts: 2 }), 'A320')).toEqual(['entry.spinParts: must be an integer from 0 to 1']);
    expect(validateEntry(entryOf({ lights: 33 }), 'A320')).toEqual(['entry.lights: must be an integer from 0 to 32']);
    // «app», the app's own gear under a v1 model, went with v1.
    expect(validateEntry(entryOf({ gear: 'app' }), 'A320')).toEqual(['entry.gear: must be one of model']);
    expect(validateEntry(entryOf({ dims: { lengthM: 0, spanM: 1, heightM: 1 } }), 'A320')).toEqual(['entry.dims.lengthM: must be positive']);
    expect(validateEntry(entryOf({ changeDate: '2026-02-30' }), 'A320')).toEqual(['entry.changeDate: must be a date YYYY-MM-DD']);
    expect(validateEntry(entryOf({ proxy: 'A320' }), 'A320')).toEqual(['entry.proxy: must be true or false']);
  });

  it('asks for SPDX GPL licences every source allows, and complete sources', () => {
    expect(validateEntry(entryOf({ licence: 'MIT' }), 'A320')).toEqual([expect.stringMatching(/^entry\.licence: must be one of GPL-2\.0-only/)]);
    expect(validateEntry(entryOf({ licence: 'GPL-3.0-only' }), 'A320'))
      .toEqual(['entry.sources[0].licence: GPL-2.0-only does not allow the model to be GPL-3.0-only']);
    const later = entryOf();
    later.sources[0].licence = 'GPL-2.0-or-later';
    expect(validateEntry({ ...later, licence: 'GPL-3.0-or-later' }, 'A320')).toEqual([]);
    expect(validateEntry(entryOf({ sources: [] }), 'A320')).toEqual(['entry.sources: must list at least one source']);
    const broken = entryOf();
    Object.assign(broken.sources[0], { role: 'Base', commit: 'abc123', files: [], authors: [''], upstream: 7 });
    expect(validateEntry(broken, 'A320')).toEqual([
      'entry.sources[0].role: must be a lowercase slug',
      'entry.sources[0].commit: must be a full commit (40 lowercase hex digits)',
      'entry.sources[0].files: must list at least one file',
      'entry.sources[0].authors: must list at least one author',
      'entry.sources[0].upstream: must be text or null',
    ]);
  });
});

describe('the model contract v2: the manifest', () => {
  it('assembles a sorted manifest from the entries and reads it back as sound', () => {
    const manifest = assembleManifest({ B738: entryOf({ name: 'Boeing 737-800' }), A320: entryOf({ l2: {} }) });
    expect(Object.keys(manifest)).toEqual(['aircraft', 'description', 'format', 'frame', 'generator', 'levels', 'schema',
      'totalBytes']);
    expect(Object.keys(manifest.aircraft)).toEqual(['A320', 'B738']);
    expect(Object.keys(manifest.aircraft.A320.files.l2)).toEqual(['bytes', 'file', 'primitives', 'sha256', 'triangles',
      'vertices']);
    expect(manifest.schema).toBe(MANIFEST_SCHEMA);
    expect(manifest.totalBytes).toBe(200_000 + 1_500_000 + 200_000);
    expect(manifest).not.toHaveProperty('types');
    const read = validateManifest(JSON.parse(JSON.stringify(manifest)));
    expect(read.ok).toBe(true);
    expect(read.manifest).toEqual(manifest);
    expect(Object.isFrozen(read.manifest.aircraft.A320.files.l1)).toBe(true);
    expect(validateManifest(assembleManifest(new Map())).ok).toBe(true);
  });

  it('refuses entries that break the contract or weigh more than 80 MiB together', () => {
    expect(() => assembleManifest({ A320: entryOf({ parts: 99 }) })).toThrow(/aircraft\.A320\.parts: must be an integer/);
    const heavy = Object.fromEntries(MODEL_TYPE_ORDER.map(type => [type, entryOf({
      l1: { bytes: MODEL_BUDGETS.l1.maxBytes }, l2: { bytes: MODEL_BUDGETS.l2.maxBytes },
    })]));
    expect(() => assembleManifest(heavy)).toThrow(/totalBytes: \d+, more than 83886080/);
    expect(() => assembleManifest([])).toThrow(TypeError);
  });

  it('answers the v1 manifest as incompatible (the runtime keeps v1 until the loader moves)', () => {
    // The shape of the v1 manifest (plan M5), which public/models/aircraft held before the pipeline moved to v2.
    const v1Manifest = {
      description: 'Modelos 3D de aviones de los mapas del OCC (M5).', changeDate: '2026-11-27', totalBytes: 12571589,
      types: { A320: { name: 'Airbus A320', files: { l2: [{ file: 'l2.gltf' }], l1: [{ file: 'l1.gltf' }] } } },
    };
    expect(validateManifest(v1Manifest)).toEqual({
      ok: false, status: 'incompatible', errors: ['manifest: v1 (types) is not schema 2'],
    });
    expect(validateManifest({ schema: 3, aircraft: {} }).status).toBe('incompatible');
    expect(validateManifest(null)).toEqual({ ok: false, status: 'invalid', errors: ['manifest: must be a JSON object'] });
  });

  it('answers a v2 that breaks the contract as invalid', () => {
    const manifest = clone(assembleManifest({ A320: entryOf() }));
    const invalid = mutate => {
      const copy = clone(manifest);
      mutate(copy);
      const result = validateManifest(copy);
      expect(result.status).toBe('invalid');
      return result.errors;
    };
    expect(invalid(copy => { copy.totalBytes += 1; })).toEqual(['manifest.totalBytes: must be 200000, the bytes of every GLB']);
    expect(invalid(copy => { copy.aircraft.B763 = copy.aircraft.A320; }))
      .toEqual(['manifest.aircraft.B763: B763 is not a model type', 'manifest.totalBytes: must be 400000, the bytes of every GLB']);
    expect(invalid(copy => { copy.levels.l1.maxTriangles = 15000; })).toEqual([expect.stringMatching(/^manifest\.levels: must be/)]);
    expect(invalid(copy => { copy.aircraft.A320.files.l1.sha256 = SHA2; }))
      .toEqual(['manifest.aircraft.A320.files.l1.file: must be l1.cdcdcdcdcdcd.glb, named by its SHA-256']);
    expect(invalid(copy => { delete copy.description; })).toEqual([
      'manifest.description: is missing', 'manifest.description: must be non-empty text',
    ]);
  });
});
