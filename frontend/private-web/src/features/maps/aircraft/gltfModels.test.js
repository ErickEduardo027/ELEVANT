// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import {
  IDLE_SLICE_MS, MODELS_BASE_URL, MODEL_RETRY_MS, MODEL_RETRY_STEPS_MS, MODEL_STALL_MS, createGltfModels, runSliced, sceneMerger,
} from './gltfModels';
import { DETAIL_THREE_ATTRIBUTE, liveryFrameOf, modelFileName, readGlb } from './modelContract';
import { createModelMemory } from './modelMemory';
import { partTextureData } from './partsTexture';

// Modelos 3D v2 (PR 4): the loader reads the published manifest v2 and the A320's real GLB files, as the app serves them.
const PUBLIC = path.resolve(process.cwd(), 'public/models/aircraft');
const MANIFEST = JSON.parse(readFileSync(path.join(PUBLIC, 'manifest.json'), 'utf8'));
const fileBytes = (code, file) => {
  const buffer = readFileSync(path.join(PUBLIC, code, file));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
};
const sha = bytes => createHash('sha256').update(new Uint8Array(bytes)).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const A320_L1 = MANIFEST.aircraft.A320.files.l1;
const urlOf = (code, file) => `${MODELS_BASE_URL}${code}/${file}`;

function server(files) {
  const asked = [];
  const inits = [];
  const fetchResource = vi.fn(async (url, init) => {
    asked.push(url);
    inits.push(init);
    if (!Object.hasOwn(files, url)) return { ok: false, status: 404 };
    const body = files[url];
    return {
      ok: true,
      status: 200,
      json: async () => clone(body),
      arrayBuffer: async () => body.slice(0),
    };
  });
  return { fetchResource, asked, inits };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
async function until(check, tries = 400) {
  for (let at = 0; at < tries && !check(); at += 1) await settle();
}

// A GLB of a JSON document and a BIN chunk, both padded (glTF 2.0 §4.4.3).
function packGlb(json, bin) {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = Math.ceil(text.byteLength / 4) * 4;
  const total = 12 + 8 + jsonLength + 8 + bin.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  out.fill(0x20, 20 + text.byteLength, 20 + jsonLength);
  view.setUint32(20 + jsonLength, bin.byteLength, true);
  view.setUint32(24 + jsonLength, 0x004e4942, true);
  out.set(bin, 28 + jsonLength);
  return out.buffer;
}

// The manifest with the A320's l1 replaced by `bytes` (named, sized and hashed as the pipeline would).
function manifestWithL1(bytes) {
  const manifest = clone(MANIFEST);
  const digest = sha(bytes);
  const before = manifest.aircraft.A320.files.l1;
  const file = modelFileName('l1', digest);
  manifest.aircraft.A320.files.l1 = { ...before, file, bytes: bytes.byteLength, sha256: digest };
  manifest.totalBytes += bytes.byteLength - before.bytes;
  return { manifest, file };
}

describe('createGltfModels (contract v2)', () => {
  it('reads the manifest v2 without the cache, then a type\'s GLB into one indexed geometry with _detail', async () => {
    const { fetchResource, asked, inits } = server({
      [`${MODELS_BASE_URL}manifest.json`]: MANIFEST,
      [urlOf('A320', A320_L1.file)]: fileBytes('A320', A320_L1.file),
    });
    const onLoad = vi.fn();
    const models = createGltfModels({ three: THREE_PARTS, fetchResource, onLoad });
    expect(models.status('A320', 'l1')).toBe('unknown');
    expect(models.manifestStatus()).toBe('unknown');
    expect(models.get('A320', 'l1')).toBeNull();
    await until(() => onLoad.mock.calls.length > 0);
    expect(onLoad).toHaveBeenCalledWith({ code: 'A320', level: 'l1' });
    expect(models.manifestStatus()).toBe('ready');
    expect(models.status('A320', 'l1')).toBe('ready');
    const model = models.get('A320', 'l1');
    expect(model).toMatchObject({ code: 'A320', level: 'l1', triangles: A320_L1.triangles, vertices: A320_L1.vertices });
    expect(model.entry).toBe(models.entry('A320'));
    expect(model.entry.gear).toBe('model');
    // Its asset.extras.occ, checked, and the livery's frame read from it rather than cut from the mesh.
    expect(model.extras).toMatchObject({ schema: 2, type: 'A320', level: 'l1' });
    expect(model.extras.parts.length).toBeGreaterThan(0);
    expect(model.frame).toEqual(liveryFrameOf(model.extras.frame));
    // One indexed geometry: float positions and normals, the four bytes of _DETAIL per vertex as the file has them.
    const { geometry } = model;
    expect(geometry.getIndex()).not.toBeNull();
    expect(geometry.getIndex().count).toBe(3 * A320_L1.triangles);
    expect(Object.keys(geometry.attributes).sort()).toEqual(['_detail', 'normal', 'position']);
    const detail = geometry.getAttribute(DETAIL_THREE_ATTRIBUTE);
    expect(detail.array).toBeInstanceOf(Uint8Array);
    expect(detail.itemSize).toBe(4);
    expect(detail.normalized).toBe(false);
    expect(detail.count).toBe(A320_L1.vertices);
    const position = geometry.getAttribute('position');
    expect(position.array).toBeInstanceOf(Float32Array);
    // In metres in the models' frame: the wheels on the ground, as long and as wide as the type.
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    expect(Math.abs(min.z)).toBeLessThan(0.1);
    expect(Math.abs(max.y - min.y - model.entry.dims.lengthM)).toBeLessThan(0.5);
    expect(Math.abs(max.x - min.x - model.entry.dims.spanM)).toBeLessThan(0.5);
    const normal = geometry.getAttribute('normal');
    expect(Math.hypot(normal.getX(7), normal.getY(7), normal.getZ(7))).toBeCloseTo(1, 5);
    // Several surfaces and parts among its vertices: the A320 is the pilot's real model.
    const surfaces = new Set();
    const parts = new Set();
    for (let at = 0; at < detail.count; at += 1) {
      parts.add(detail.getY(at));
      surfaces.add(detail.getZ(at));
    }
    expect(surfaces.size).toBeGreaterThan(2);
    expect(parts.size).toBeGreaterThan(1);
    // Once each: the manifest (revalidated) and the GLB, under the application's own folder.
    expect(asked).toEqual([`${MODELS_BASE_URL}manifest.json`, urlOf('A320', A320_L1.file)]);
    expect(inits[0]).toMatchObject({ cache: 'no-cache' });
    expect(models.get('A320', 'l1')).toBe(model);
    expect(fetchResource).toHaveBeenCalledTimes(2);
    models.dispose();
  });

  it('refuses a GLB whose SHA-256 differs from the manifest before parsing it, then retries after a while', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tampered = new Uint8Array(fileBytes('A320', A320_L1.file));
    tampered[tampered.byteLength - 9] ^= 0xff;
    const { fetchResource } = server({
      [`${MODELS_BASE_URL}manifest.json`]: MANIFEST,
      [urlOf('A320', A320_L1.file)]: tampered.buffer,
    });
    const parse = vi.fn();
    const three = { ...THREE_PARTS, GLTFLoader: class { parse(...args) { parse(...args); } } };
    let clock = 0;
    const models = createGltfModels({ three, fetchResource, now: () => clock });
    await models.ready();
    expect(models.get('A320', 'l1')).toBeNull();
    await until(() => models.status('A320', 'l1') === 'failed');
    expect(models.status('A320', 'l1')).toBe('failed');
    expect(parse).not.toHaveBeenCalled();
    expect(String(warn.mock.calls.at(-1)[1])).toMatch(/SHA-256/);
    expect(models.get('A320', 'l1')).toBeNull();
    clock = MODEL_RETRY_MS;
    expect(models.get('A320', 'l1')).toBeNull();
    expect(models.status('A320', 'l1')).toBe('loading');
    await until(() => models.status('A320', 'l1') === 'failed');
    warn.mockRestore();
  });

  it('refuses a file of another size than the manifest\'s', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bytes = fileBytes('A320', A320_L1.file);
    const { fetchResource } = server({
      [`${MODELS_BASE_URL}manifest.json`]: MANIFEST,
      [urlOf('A320', A320_L1.file)]: bytes.slice(0, bytes.byteLength - 4),
    });
    const models = createGltfModels({ three: THREE_PARTS, fetchResource });
    await models.ready();
    models.get('A320', 'l1');
    await until(() => models.status('A320', 'l1') === 'failed');
    expect(String(warn.mock.calls.at(-1)[1])).toMatch(/bytes/);
    warn.mockRestore();
  });

  it('refuses a GLB whose asset.extras.occ breaks the contract or names another type or level', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { json, bin } = readGlb(fileBytes('A320', A320_L1.file));
    const cases = [
      extras => ({ ...extras, level: 'l2' }),
      extras => ({ ...extras, type: 'A319' }),
      extras => ({ ...extras, frame: { ...extras.frame, fuselage: { ...extras.frame.fuselage, radiusM: -1 } } }),
      extras => ({ ...extras, parts: [{ id: 99, name: 'x', kind: 'flap', driver: 'gear', chain: [] }] }),
    ];
    for (const change of cases) {
      const document = clone(json);
      document.asset.extras.occ = change(document.asset.extras.occ);
      const bytes = packGlb(document, bin);
      const { manifest, file } = manifestWithL1(bytes);
      const parse = vi.fn();
      const three = { ...THREE_PARTS, GLTFLoader: class { parse(...args) { parse(...args); } } };
      const { fetchResource } = server({ [`${MODELS_BASE_URL}manifest.json`]: manifest, [urlOf('A320', file)]: bytes });
      const models = createGltfModels({ three, fetchResource });
      expect(await models.ready()).not.toBeNull();
      models.get('A320', 'l1');
      await until(() => models.status('A320', 'l1') === 'failed');
      expect(models.status('A320', 'l1')).toBe('failed');
      expect(parse).not.toHaveBeenCalled();
      expect(String(warn.mock.calls.at(-1)[1])).toMatch(/asset\.extras\.occ/);
    }
    warn.mockRestore();
  });

  it('takes a v1 manifest as incompatible (procedural models, read again after a while) and a broken v2 as invalid', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let clock = 0;
    const v1 = { types: { A320: { files: { l1: [{ file: 'l1.gltf' }, { file: 'l1.bin' }] } } } };
    const { fetchResource, asked } = server({ [`${MODELS_BASE_URL}manifest.json`]: v1 });
    const models = createGltfModels({ three: THREE_PARTS, fetchResource, now: () => clock });
    expect(await models.ready()).toBeNull();
    expect(models.manifestStatus()).toBe('incompatible');
    expect(models.get('A320', 'l1')).toBeNull();
    expect(models.entry('A320')).toBeNull();
    await settle();
    expect(asked).toEqual([`${MODELS_BASE_URL}manifest.json`]);
    clock = MODEL_RETRY_MS - 1;
    expect(await models.ready()).toBeNull();
    expect(fetchResource).toHaveBeenCalledTimes(1);
    clock = MODEL_RETRY_MS;
    await models.ready();
    expect(fetchResource).toHaveBeenCalledTimes(2);

    const broken = clone(MANIFEST);
    broken.totalBytes += 1;
    const other = server({ [`${MODELS_BASE_URL}manifest.json`]: broken });
    const strict = createGltfModels({ three: THREE_PARTS, fetchResource: other.fetchResource });
    expect(await strict.ready()).toBeNull();
    expect(strict.manifestStatus()).toBe('invalid');
    warn.mockRestore();
  });

  it('answers null for good for a type or a level the manifest lacks, and fetches nothing for it', async () => {
    const { fetchResource, asked } = server({ [`${MODELS_BASE_URL}manifest.json`]: MANIFEST });
    const models = createGltfModels({ three: THREE_PARTS, fetchResource });
    await models.ready();
    expect(models.get('B763', 'l1')).toBeNull();
    expect(models.get('A320', 'l3')).toBeNull();
    expect(models.status('B763', 'l1')).toBe('none');
    expect(models.status('A320', 'l3')).toBe('none');
    await settle();
    expect(asked).toEqual([`${MODELS_BASE_URL}manifest.json`]);
  });

  it('keeps working without a manifest and needs a folder of the app and three\'s loader', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { fetchResource } = server({});
    const models = createGltfModels({ three: THREE_PARTS, fetchResource });
    expect(await models.ready()).toBeNull();
    expect(models.manifestStatus()).toBe('failed');
    expect(() => createGltfModels({ three: THREE_PARTS, baseUrl: 'https://cdn.test/models/' })).toThrow(TypeError);
    expect(() => createGltfModels({ three: THREE_PARTS, baseUrl: '//cdn.test/models/' })).toThrow(TypeError);
    expect(() => createGltfModels({ three: {} })).toThrow(TypeError);
    expect(() => createGltfModels({ three: { GLTFLoader: class {} } })).toThrow(TypeError);
    warn.mockRestore();
  });

  it('parses and merges in idle tasks of at most IDLE_SLICE_MS (the L2 hero of the A320 in several of them)', async () => {
    const l2 = MANIFEST.aircraft.A320.files.l2;
    const { fetchResource } = server({
      [`${MODELS_BASE_URL}manifest.json`]: MANIFEST,
      [urlOf('A320', l2.file)]: fileBytes('A320', l2.file),
    });
    // A clock that runs 1 ms per look: each task of the merge copies a few batches and yields.
    let clock = 0;
    const tasks = [];
    const schedule = task => {
      tasks.push(task);
      setTimeout(task, 0);
      return () => {};
    };
    const onLoad = vi.fn();
    const models = createGltfModels({ three: THREE_PARTS, fetchResource, onLoad, schedule, clock: () => (clock += 1) });
    models.get('A320', 'l2');
    await until(() => onLoad.mock.calls.length > 0, 4000);
    const model = models.get('A320', 'l2');
    expect(model.triangles).toBe(l2.triangles);
    expect(model.vertices).toBe(l2.vertices);
    // Two primitives merged into one geometry: more than 65 535 vertices, so 32-bit indices.
    expect(model.geometry.getIndex().array).toBeInstanceOf(Uint32Array);
    // The extras' check, the parse, more than one task of the merge and the parts' texels in one more task.
    expect(tasks.length).toBeGreaterThan(4);
    expect(model.partsData).toEqual(partTextureData(model.extras.parts));
    expect(model.partsData.data).toBeInstanceOf(Float32Array);
  });
});

describe('runSliced and sceneMerger', () => {
  const triangle = (three, detail) => {
    const geometry = new three.BufferGeometry();
    geometry.setAttribute('position', new three.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    geometry.setAttribute('normal', new three.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    geometry.setAttribute('_detail', new three.BufferAttribute(new Uint8Array([...detail, ...detail, ...detail]), 4));
    geometry.setIndex([0, 1, 2]);
    return geometry;
  };

  it('merges a scene\'s meshes with their world matrices into one indexed geometry, _detail kept byte for byte', () => {
    const three = THREE_PARTS;
    const scene = new three.Group();
    const a = new three.Mesh(triangle(three, [255, 0, 0, 0]), new three.MeshBasicMaterial());
    const b = new three.Mesh(triangle(three, [128, 3, 1, 5]), new three.MeshBasicMaterial());
    b.position.set(5, 0, 0);
    b.scale.set(2, 2, 2);
    scene.add(a, b);
    const merger = sceneMerger(three, scene);
    // Every look at the clock says the task is over: one mesh per step.
    let steps = 1;
    while (!merger.step(() => true)) steps += 1;
    expect(steps).toBe(2);
    const { geometry, triangles, vertices } = merger.result();
    expect([triangles, vertices]).toEqual([2, 6]);
    expect([...geometry.getIndex().array]).toEqual([0, 1, 2, 3, 4, 5]);
    expect(geometry.getAttribute('position').getX(4)).toBe(7);
    expect(geometry.getAttribute('normal').getZ(4)).toBeCloseTo(1, 6);
    expect([...geometry.getAttribute('_detail').array.slice(12, 16)]).toEqual([128, 3, 1, 5]);
  });

  it('refuses a mesh without _detail, and a scene without a mesh', () => {
    const three = THREE_PARTS;
    const geometry = triangle(three, [255, 0, 0, 0]);
    geometry.deleteAttribute('_detail');
    const scene = new three.Group();
    scene.add(new three.Mesh(geometry, new three.MeshBasicMaterial()));
    expect(() => sceneMerger(three, scene)).toThrow(TypeError);
    expect(() => sceneMerger(three, new three.Group())).toThrow(TypeError);
  });

  it('runs a step per task until it is done, each with its own budget', async () => {
    let clock = 0;
    const budgets = [];
    let left = 3;
    await runSliced(expired => {
      const start = clock;
      while (!expired()) clock += 1;
      budgets.push(clock - start);
      left -= 1;
      return left === 0;
    }, { schedule: task => setTimeout(task, 0), clock: () => clock });
    expect(budgets).toEqual([IDLE_SLICE_MS, IDLE_SLICE_MS, IDLE_SLICE_MS]);
    await expect(runSliced(() => {
      throw new Error('no');
    }, { schedule: task => setTimeout(task, 0) })).rejects.toThrow('no');
  });
});

describe('createGltfModels on a bad connection (27 December 2026)', () => {
  const GLB = urlOf('A320', A320_L1.file);
  // A server whose `answers[url]` are functions, one per read (the last one stays), with timers and `online` by hand.
  function world(answers, options = {}) {
    const reads = {};
    const fetchResource = vi.fn(async (url, init) => {
      const list = answers[url];
      const at = reads[url] ?? 0;
      reads[url] = at + 1;
      return list[Math.min(at, list.length - 1)](init);
    });
    const timers = [];
    const delay = (task, ms) => {
      const timer = { task, ms, on: true };
      timers.push(timer);
      return () => { timer.on = false; };
    };
    const waits = () => timers.filter(timer => timer.on && timer.ms !== MODEL_STALL_MS);
    const fire = timer => {
      timer.on = false;
      timer.task();
    };
    const events = new EventTarget();
    const onLoad = vi.fn();
    const models = createGltfModels({ three: THREE_PARTS, fetchResource, delay, events, onLoad, now: () => 0, ...options });
    return { models, reads, timers, waits, fire, events, onLoad };
  }
  const manifest = () => ({ ok: true, status: 200, json: async () => clone(MANIFEST) });
  const file = () => ({ ok: true, status: 200, arrayBuffer: async () => fileBytes('A320', A320_L1.file) });
  const cut = () => { throw new TypeError('Failed to fetch'); };
  const MANIFEST_URL = `${MODELS_BASE_URL}manifest.json`;
  let warn;
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => warn.mockRestore());

  it('tries a model again by itself after 1, 3 and 10 s, without the map asking', async () => {
    const w = world({ [MANIFEST_URL]: [manifest], [GLB]: [cut, cut, cut, file] });
    await w.models.ready();
    w.models.get('A320', 'l1');
    for (const ms of MODEL_RETRY_STEPS_MS) {
      await until(() => w.waits().length === 1);
      expect(w.waits()[0].ms).toBe(ms);
      w.fire(w.waits()[0]);
    }
    await until(() => w.models.status('A320', 'l1') === 'ready');
    expect(w.reads[GLB]).toBe(4);
    expect(w.onLoad).toHaveBeenLastCalledWith({ code: 'A320', level: 'l1' });
    w.models.dispose();
  });

  it('gives up on a download that stops and asks for the file again', async () => {
    let signal = null;
    const w = world({ [MANIFEST_URL]: [manifest], [GLB]: [init => {
      signal = init.signal;
      return new Promise(() => {});
    }, file] });
    await w.models.ready();
    w.models.get('A320', 'l1');
    await until(() => w.timers.some(timer => timer.on && timer.ms === MODEL_STALL_MS));
    w.fire(w.timers.find(timer => timer.on && timer.ms === MODEL_STALL_MS));
    await until(() => w.waits().length === 1);
    expect(signal.aborted).toBe(true);
    expect(w.models.status('A320', 'l1')).toBe('failed');
    w.fire(w.waits()[0]);
    await until(() => w.models.status('A320', 'l1') === 'ready');
    w.models.dispose();
  });

  it('asks at once for what failed when the connection is back', async () => {
    const w = world({ [MANIFEST_URL]: [cut, manifest], [GLB]: [cut, file] });
    expect(await w.models.ready()).toBeNull();
    w.events.dispatchEvent(new Event('online'));
    await until(() => w.onLoad.mock.calls.some(([event]) => event.manifest === true));
    w.models.get('A320', 'l1');
    await until(() => w.models.status('A320', 'l1') === 'failed');
    w.events.dispatchEvent(new Event('online'));
    await until(() => w.models.status('A320', 'l1') === 'ready');
    w.models.dispose();
  });

  it('reads the manifest again when a file is no longer served (a new version of the application)', async () => {
    const gone = () => ({ ok: false, status: 404 });
    const w = world({ [MANIFEST_URL]: [manifest], [GLB]: [gone, file] });
    await w.models.ready();
    w.models.get('A320', 'l1');
    await until(() => w.waits().length === 1);
    w.fire(w.waits()[0]);
    await until(() => w.models.status('A320', 'l1') === 'ready');
    expect(w.reads[MANIFEST_URL]).toBe(2);
    w.models.dispose();
  });

  it('gives another map of the page the model at once, in a geometry of its own', async () => {
    const memory = createModelMemory();
    const first = world({ [MANIFEST_URL]: [manifest], [GLB]: [file] }, { memory });
    await first.models.ready();
    first.models.get('A320', 'l1');
    await until(() => first.models.status('A320', 'l1') === 'ready');
    const one = first.models.get('A320', 'l1');
    const second = world({ [MANIFEST_URL]: [cut], [GLB]: [cut] }, { memory });
    const other = second.models.get('A320', 'l1');
    expect(other).toMatchObject({ code: 'A320', triangles: one.triangles, vertices: one.vertices });
    expect(other.geometry).not.toBe(one.geometry);
    expect(other.geometry.getAttribute('position').array).toBe(one.geometry.getAttribute('position').array);
    expect(second.reads).toEqual({});
    first.models.dispose();
    expect(second.models.get('A320', 'l1')).toBe(other);
    second.models.dispose();
  });

  it('prepares the model the person looks at without waiting for an idle moment', async () => {
    const schedule = vi.fn();
    const w = world({ [MANIFEST_URL]: [manifest], [GLB]: [file] }, { schedule });
    await w.models.ready();
    w.models.get('A320', 'l1', { urgent: true });
    await until(() => w.models.status('A320', 'l1') === 'ready');
    expect(w.models.status('A320', 'l1')).toBe('ready');
    expect(schedule).not.toHaveBeenCalled();
    w.models.dispose();
  });
});
