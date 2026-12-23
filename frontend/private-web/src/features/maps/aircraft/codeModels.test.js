// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import { createCodeModels, withCodeModels } from './codeModels';
import { CODE_TYPES } from './codeSpecs';
import { MODELS_BASE_URL, createGltfModels } from './gltfModels';
import { instancedModelGeometry, modelFrame, modelHasCabinWindows, modelPartsTexture } from './modelAircraft';

// The aircraft drawn by code as the map asks for them (Modelos 3D v2, PR 7).
afterEach(() => {
  vi.restoreAllMocks();
});

const loaded = (code, level, options = {}) => new Promise(resolve => {
  const models = createCodeModels({ three: THREE_PARTS, onLoad: which => resolve({ models, which }), ...options });
  models.get(code, level);
});

describe('codeModels', () => {
  it('builds a type the first time it is asked for, in idle slices, and answers as a model from a file does', async () => {
    const heard = vi.fn();
    const tasks = [];
    let clock = 0;
    const models = createCodeModels({ three: THREE_PARTS, onLoad: heard, schedule: task => tasks.push(task),
      // Every look at the clock takes 5 ms: a slice of 8 ms holds a piece or two.
      clock: () => (clock += 5) });
    expect(models.status('CL35', 'l1')).toBe('idle');
    expect(models.get('CL35', 'l1')).toBeNull();
    expect(models.status('CL35', 'l1')).toBe('loading');
    let slices = 0;
    while (heard.mock.calls.length === 0 && slices < 200) {
      tasks.shift()?.();
      slices += 1;
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    }
    expect(slices).toBeGreaterThan(8);
    expect(heard).toHaveBeenCalledExactlyOnceWith({ code: 'CL35', level: 'l1' });
    const model = models.get('CL35', 'l1');
    expect(models.status('CL35', 'l1')).toBe('ready');
    expect(model).toMatchObject({ code: 'CL35', level: 'l1', entry: { name: 'Bombardier Challenger 350', gear: 'model' } });
    expect(model.geometry.getAttribute('_detail').itemSize).toBe(4);
    expect(model.geometry.getIndex().count).toBe(3 * model.triangles);
    // What the layer does with it: its own copy, its frame, its parts' texture; its windows are painted, not modelled.
    const geometry = instancedModelGeometry(THREE_PARTS, model);
    expect(geometry.getAttribute('position').count).toBe(model.vertices);
    expect(modelPartsTexture(THREE_PARTS, model)).not.toBeNull();
    expect(modelFrame(model).halfLengthM).toBeCloseTo(10.46);
    expect(modelHasCabinWindows(model, modelFrame(model))).toBe(false);
    geometry.dispose();
    models.dispose();
    expect(models.get('CL35', 'l1')).toBeNull();
  });

  it('paints the cabin windows of every type: none of its glass is behind the cockpit', async () => {
    for (const code of CODE_TYPES) {
      const { models } = await loaded(code, 'l2');
      const model = models.get(code, 'l2');
      expect(modelHasCabinWindows(model, modelFrame(model)), code).toBe(false);
      models.dispose();
    }
  }, 30_000);

  it('serves no other type or level, and hands nothing over once disposed', async () => {
    const heard = vi.fn();
    const models = createCodeModels({ three: THREE_PARTS, onLoad: heard });
    expect([models.status('A320', 'l1'), models.status('B763', 'l0'), models.status(null, 'l1')]).toEqual(['none', 'none', 'none']);
    expect(models.get('A320', 'l1')).toBeNull();
    expect(models.entry('A320')).toBeNull();
    models.get('B763', 'l2');
    models.dispose();
    await new Promise(resolve => {
      setTimeout(resolve, 200);
    });
    expect(heard).not.toHaveBeenCalled();
  });

  it('frees its geometries, one that ends after the map closed too, and the files\' models with them', async () => {
    const freed = vi.spyOn(THREE_PARTS.BufferGeometry.prototype, 'dispose');
    const { models } = await loaded('CL35', 'l1');
    const held = models.get('CL35', 'l1').geometry;
    const files = { dispose: vi.fn() };
    withCodeModels(files, models).dispose();
    expect(files.dispose).toHaveBeenCalledOnce();
    expect(freed.mock.contexts).toEqual([held]);

    // The map closes while the last piece, its geometry, is on its way.
    freed.mockClear();
    let late = null;
    class LateGeometry extends THREE_PARTS.BufferGeometry {
      constructor() {
        super();
        late.dispose();
      }
    }
    late = createCodeModels({ three: { BufferAttribute: THREE_PARTS.BufferAttribute, BufferGeometry: LateGeometry } });
    late.get('CL35', 'l1');
    await vi.waitFor(() => expect(freed).toHaveBeenCalledOnce(), { timeout: 8000 });
  }, 20_000);

  it('gives up on a type whose build fails, once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const models = createCodeModels({ three: { BufferAttribute: THREE_PARTS.BufferAttribute, BufferGeometry: class {
      constructor() {
        throw new Error('no geometry');
      }
    } } });
    models.get('CL35', 'l1');
    await vi.waitFor(() => expect(models.status('CL35', 'l1')).toBe('failed'), { timeout: 8000 });
    expect(models.get('CL35', 'l1')).toBeNull();
    expect(models.status('CL35', 'l1')).toBe('failed');
    expect(warn).toHaveBeenCalledOnce();
  }, 20_000);

  it('draws its types with a v1 manifest too, which leaves the others without a model', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchResource = async () => ({ ok: true, json: async () => ({ schema: 1, types: { B763: {}, A320: {} } }) });
    let resolve;
    const ready = new Promise(done => {
      resolve = done;
    });
    const files = createGltfModels({ three: THREE_PARTS, baseUrl: MODELS_BASE_URL, fetchResource });
    const models = withCodeModels(files, createCodeModels({ three: THREE_PARTS, onLoad: resolve }));
    expect(await models.ready()).toBeNull();
    expect(models.manifestStatus()).toBe('incompatible');
    expect(models.get('A320', 'l1')).toBeNull();
    expect(models.status('A320', 'l1')).toBe('unknown');
    models.get('B763', 'l1');
    expect(await ready).toEqual({ code: 'B763', level: 'l1' });
    expect(models.get('B763', 'l1').triangles).toBeGreaterThan(10_000);
    expect(models.entry('B763').name).toBe('Boeing 767-300ER');
    models.dispose();
  });
});
