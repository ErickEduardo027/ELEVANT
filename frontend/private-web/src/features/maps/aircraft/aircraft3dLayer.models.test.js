// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { Group, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { OCC_PALETTES } from '../../occ-ui/occPalette';
import { MDPC_LAYOUT } from '../airport/airportLayout';
import { destinationPoint } from '../airport/geo';
import { THREE_PARTS } from './aircraft3dChunk';
import { DETAIL_SHADOW, LIVERY_ZONE_ATTRIBUTES, createAircraft3dLayer } from './aircraft3dLayer';
import { buildAircraftGeometry, triangleCount } from './aircraftGeometry';
import { buildCodeAirframe } from './codeAirframe';
import { CODE_TYPES } from './codeSpecs';
import { MODELS_BASE_URL, createGltfModels } from './gltfModels';
import { mercatorFrame, planInstances } from './instancePlan';
import { LIVERIES } from './liveries';
import { LIVERY_ATLAS, LIVERY_ROWS, liveryRow } from './liveryMaterial';
import { L1_HYSTERESIS, L1_MIN_PX, metresPerPixel } from './modelLevels';
import { skyUniforms } from './skyLight';
import { AIRCRAFT_TYPES } from './types';
import { createAttitudeTracker } from './attitude';
import { GROUND_BIT, LIGHT_BITS } from './modelAircraft';

// The 3D layer's levels of detail (PR M5): the L1 model of a type up close, its shadows, the detailed aircraft's L2
// model and the livery logos, with the vendored A320 model of public/models/aircraft, injected models, canvases and
// images, and the real three in Node.
const ARP = MDPC_LAYOUT.meta.arp;
const PUBLIC = path.resolve(process.cwd(), 'public');
const A320 = AIRCRAFT_TYPES.A320;
const IDENTITY = { defaultProjectionData: { mainMatrix: Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) } };
const ATLAS_HEIGHT = LIVERY_ROWS.length * LIVERY_ATLAS.rowHeight;
const LOGO_URLS = [...new Set(LIVERY_ROWS.map(livery => livery.logoTexture).filter(Boolean))];

async function loadModel(code, level) {
  const fetchResource = async url => {
    const file = path.join(PUBLIC, url.replace(/^\//, ''));
    if (!fs.existsSync(file)) return { ok: false, status: 404 };
    const bytes = fs.readFileSync(file);
    return {
      ok: true,
      json: async () => JSON.parse(bytes.toString('utf8')),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
  };
  let resolve;
  const loaded = new Promise(done => {
    resolve = done;
  });
  const models = createGltfModels({ three: THREE_PARTS, baseUrl: MODELS_BASE_URL, fetchResource, onLoad: resolve });
  await models.ready();
  models.get(code, level);
  await loaded;
  return models.get(code, level);
}

const MODELS = {};
beforeAll(async () => {
  MODELS['A320:l1'] = await loadModel('A320', 'l1');
  MODELS['A320:l2'] = await loadModel('A320', 'l2');
});

// The models of the layer: `loaded` are those get() answers; load(key) makes one ready and calls the layer's onLoad.
// With `status`, they also answer status() as gltfModels.js does ('ready', 'loading' once asked, else 'idle').
function fakeModels(loaded = [], { status = false } = {}) {
  const state = { onLoad: null, loaded: new Set(loaded), asked: [], statusOf: {} };
  const createModels = onLoad => {
    state.onLoad = onLoad;
    const models = {
      get(code, level) {
        const key = `${code}:${level}`;
        state.asked.push(key);
        return state.loaded.has(key) ? MODELS[key] ?? null : null;
      },
    };
    if (status) {
      models.status = (code, level) => {
        const key = `${code}:${level}`;
        if (state.statusOf[key] !== undefined) return state.statusOf[key];
        if (state.loaded.has(key)) return 'ready';
        return state.asked.includes(key) ? 'loading' : 'idle';
      };
    }
    return models;
  };
  state.load = key => {
    state.loaded.add(key);
    state.onLoad();
  };
  return { createModels, state };
}

// Canvases with a 2D context that records what is drawn on it.
function fakeCanvases() {
  const made = [];
  const createCanvas = (width, height) => {
    const draws = [];
    const target = {
      draws,
      measureText: text => ({ width: 10 * String(text).length }),
      drawImage: (...args) => draws.push(args),
      getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(4 * w * h), width: w, height: h }),
    };
    const context = new Proxy(target, {
      get: (object, key) => (key in object ? object[key] : () => {}),
      set: (object, key, value) => {
        object[key] = value;
        return true;
      },
    });
    const canvas = { width, height, draws, getContext: () => context };
    made.push(canvas);
    return canvas;
  };
  return { createCanvas, atlases: () => made.filter(canvas => canvas.width === LIVERY_ATLAS.width && canvas.height === ATLAS_HEIGHT) };
}

function fakeMap(zoom) {
  const canvas = { clientWidth: 1000, clientHeight: 800 };
  return { canvas, zoom, getZoom() { return this.zoom; }, on: vi.fn(), off: vi.fn(), getCanvas: () => canvas,
    triggerRepaint: vi.fn() };
}

const fakeRenderer = () => ({ autoClear: true, resetState() {}, setViewport() {}, render() {}, dispose() {} });
const context = { drawingBufferWidth: 2000, drawingBufferHeight: 1600 };

// The zoom at which an A320 is drawn `pixels` CSS pixels long over the ARP.
const zoomFor = pixels => Math.log2((pixels * metresPerPixel(0, ARP[1])) / A320.lengthM);

function aircraft(id, { bearing = 0, metres = 0, ...fields } = {}) {
  const [lon, lat] = destinationPoint(ARP, bearing, metres);
  return { id, kind: 'aviam', lon, lat, altM: 0, onGround: true, trackDeg: 0, typeIcao: 'A320', airlineIcao: 'UAL', ...fields };
}

const planOf = list => planInstances(list, [], { zoom: 18, minZoom: 14, originLngLat: ARP });
const flush = async () => {
  for (let round = 0; round < 5; round += 1) await new Promise(done => setTimeout(done, 0));
};
const meshesOf = layer => layer._scene().children.filter(child => child.isInstancedMesh);

function setup({ list = [aircraft('f:a')], zoom = zoomFor(80), loaded = [], detail = null, status = false, ...options } = {}) {
  const models = fakeModels(loaded, { status });
  const canvases = fakeCanvases();
  const answer = { revision: 1, plan: planOf(list), detail };
  let scene = null;
  const layer = createAircraft3dLayer({
    three: THREE_PARTS, originLngLat: ARP, getInstances: () => answer, createModels: models.createModels,
    createRenderer: () => ({ ...fakeRenderer(), render: drawn => { scene ??= drawn; } }),
    createCanvas: canvases.createCanvas, ...options,
  });
  layer._scene = () => scene;
  const map = fakeMap(zoom);
  layer.onAdd(map, context);
  const frame = () => layer.render(context, IDENTITY);
  const replan = next => {
    answer.revision += 1;
    answer.plan = planOf(next);
  };
  return { layer, map, models, canvases, answer, frame, replan };
}

const disposals = (...things) => {
  const seen = new Set();
  for (const thing of things) thing.addEventListener('dispose', () => seen.add(thing));
  return seen;
};

describe('the 3D layer\'s levels of detail (PR M5)', () => {
  it('draws a type\'s L1 model only once it is loaded and drawn large enough, with a hysteresis, rebuilding only on a change', () => {
    const { layer, map, models, frame } = setup({ zoom: zoomFor(40) });
    frame();
    // Drawn small: the procedural model, and its L1 model is not even asked for.
    expect(models.state.asked).toEqual([]);
    expect(layer.stats().models).toBeUndefined();
    const [procedural] = meshesOf(layer);
    expect(procedural.material.isMeshLambertMaterial).toBe(true);

    // Large enough but not loaded yet: asked for, and the procedural model stays, the same mesh.
    map.zoom = zoomFor(80);
    frame();
    expect(models.state.asked).toContain('A320:l1');
    expect(meshesOf(layer)[0]).toBe(procedural);
    expect(layer.stats().models).toBeUndefined();

    // Once it loads the map repaints, and the next frame draws the type from its L1 model in a mesh of its own.
    const oldOnes = disposals(procedural.geometry);
    models.state.load('A320:l1');
    expect(map.triggerRepaint).toHaveBeenCalled();
    frame();
    const [l1] = meshesOf(layer).filter(mesh => mesh.name === 'A320');
    expect(l1).not.toBe(procedural);
    expect(oldOnes.has(procedural.geometry)).toBe(true);
    expect(l1.material).not.toBe(procedural.material);
    expect(l1.geometry.getAttribute('occLivery').array[0]).toBe(liveryRow('UAL'));
    expect(layer.stats().models).toBe(1);
    frame();
    expect(meshesOf(layer).find(mesh => mesh.name === 'A320')).toBe(l1);

    // Inside the hysteresis band it keeps L1; below it, back to the procedural model, the L1 mesh freed. HOTFIX-3D: its
    // livery material is the type's, kept (and its program with it) for the next time it draws at L1.
    map.zoom = zoomFor(((1 + L1_HYSTERESIS) / 2) * L1_MIN_PX);
    frame();
    expect(meshesOf(layer).find(mesh => mesh.name === 'A320')).toBe(l1);
    const shadow = meshesOf(layer).find(mesh => mesh.name === 'A320:shadow');
    const freed = disposals(l1.geometry, l1.material, shadow.geometry);
    map.zoom = zoomFor(0.8 * L1_MIN_PX);
    frame();
    expect(freed).toEqual(new Set([l1.geometry, shadow.geometry]));
    const [back] = meshesOf(layer);
    expect(meshesOf(layer).map(mesh => mesh.name)).toEqual(['A320', 'A320:shadow', 'A320:shadow-depth']);
    expect(back.material.isMeshLambertMaterial).toBe(true);
    expect(layer.stats().models).toBeUndefined();
    // Inside the band from the procedural model, it stays procedural.
    map.zoom = zoomFor(((1 + L1_HYSTERESIS) / 2) * L1_MIN_PX);
    frame();
    expect(meshesOf(layer)).toHaveLength(3);
    expect(meshesOf(layer)[0]).toBe(back);
    // Up close again: a new mesh, the same livery material.
    map.zoom = zoomFor(80);
    frame();
    expect(meshesOf(layer).find(mesh => mesh.name === 'A320').material).toBe(l1.material);
    // The layer removed, its shared materials go with it.
    layer.onRemove();
    expect(freed.has(l1.material)).toBe(true);
  });

  it('draws the types drawn by code with their own models by default, though the files\' manifest is out of reach', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 404 }));
    try {
      for (const code of CODE_TYPES) {
        // No createModels: the layer's own, the files' models with the code's before them.
        const { layer, frame, map } = setup({ list: [aircraft('f:a', { typeIcao: code })], zoom: 18.5, createModels: undefined });
        frame();
        await vi.waitFor(() => {
          map.triggerRepaint.mockClear();
          frame();
          expect(layer.stats().models, code).toBe(1);
        }, { timeout: 8000, interval: 20 });
        const l1 = meshesOf(layer).find(mesh => mesh.name === code);
        expect(triangleCount(l1.geometry), code).toBe(buildCodeAirframe(code, 'l1').triangles);
        layer.onRemove();
      }
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  }, 30_000);

  it('draws the shadows of a type at L1 from its procedural model, in a mesh of their own', () => {
    const list = [aircraft('f:a'), aircraft('f:b', { bearing: 90, metres: 200 }), aircraft('f:c', { bearing: 180, metres: 200 })];
    const { layer, frame, replan } = setup({ list, loaded: ['A320:l1'] });
    frame();
    const l1 = meshesOf(layer).find(mesh => mesh.name === 'A320');
    const shadow = meshesOf(layer).find(mesh => mesh.name === 'A320:shadow');
    const l1Triangles = triangleCount(l1.geometry);
    const proceduralTriangles = triangleCount(buildAircraftGeometry(THREE_PARTS, A320));
    expect(l1Triangles).toBeGreaterThan(3 * proceduralTriangles);
    // A veil as dark as the followed aircraft's, after a depth pass that shares its matrices.
    const depth = meshesOf(layer).find(mesh => mesh.name === 'A320:shadow-depth');
    expect([shadow.material.transparent, shadow.material.opacity]).toEqual([true, DETAIL_SHADOW.opacity]);
    expect(depth.material.colorWrite).toBe(false);
    expect(depth.instanceMatrix).toBe(shadow.instanceMatrix);
    expect([depth.count, depth.geometry]).toEqual([3, shadow.geometry]);
    expect(depth.renderOrder).toBeLessThan(shadow.renderOrder);
    expect(triangleCount(shadow.geometry)).toBe(proceduralTriangles);
    expect([l1.count, shadow.count]).toEqual([3, 3]);
    const plan = planOf(list).get('A320');
    expect([...shadow.instanceMatrix.array.slice(0, 48)]).toEqual([...plan.matrices.slice(48, 96)]);
    expect([...l1.instanceMatrix.array.slice(0, 48)]).toEqual([...plan.matrices.slice(0, 48)]);
    // Integration of M5 with M4: the three contact shadows are one more draw call, of their own mesh.
    expect(layer.stats()).toMatchObject({ instances: 6, contacts: 3, drawCalls: 4, models: 1,
      triangles: 3 * l1Triangles + 2 * 3 * proceduralTriangles });
    // Neither the shadows nor the L1 model, which paints its livery in its own material, carry zone attributes.
    expect(shadow.instanceColor).toBeNull();
    for (const name of LIVERY_ZONE_ATTRIBUTES) {
      expect(shadow.geometry.getAttribute(name), name).toBeUndefined();
      expect(l1.geometry.getAttribute(name), name).toBeUndefined();
    }
    // A shadow names nothing: only the L1 mesh is picked.
    expect(shadow.userData.shadow).toBe(true);

    // Without shadows only the models draw.
    layer.setQuality({ shadows: false });
    expect(layer.stats()).toMatchObject({ instances: 3, drawCalls: 1, triangles: 3 * l1Triangles });
    layer.setQuality({ shadows: true });

    // More aircraft than the meshes hold: both grow, and so do the livery's instance attributes.
    replan([...list, aircraft('f:d', { bearing: 270, metres: 200, airlineIcao: 'DAL' }),
      aircraft('f:e', { bearing: 0, metres: 300, airlineIcao: 'DAL' })]);
    frame();
    const grown = meshesOf(layer).find(mesh => mesh.name === 'A320');
    expect(grown.count).toBe(5);
    expect(meshesOf(layer).find(mesh => mesh.name === 'A320:shadow').count).toBe(5);
    const index = grown.geometry.getAttribute('occLivery');
    expect(index.count).toBeGreaterThanOrEqual(8);
    expect([...index.array.slice(0, 5)]).toEqual(['f:a', 'f:b', 'f:c', 'f:d', 'f:e']
      .map(id => liveryRow(id === 'f:d' || id === 'f:e' ? 'DAL' : 'UAL')));
    expect(layer.stats().triangles).toBe(5 * l1Triangles + 2 * 5 * proceduralTriangles);
  });

  it('repaints the detailed aircraft\'s fin only with its own livery\'s logo, and a layer added again keeps its logos', async () => {
    const [lon, lat] = destinationPoint(ARP, 45, 300);
    const detail = { key: 'd', id: 'f:d', code: 'B763', spec: AIRCRAFT_TYPES.B763, livery: LIVERIES.DAL,
      registration: 'N1', lon, lat, headingDeg: 0, heightM: 0, pitchDeg: 0, bankDeg: 0, gsMs: 0, lights: {},
      gearDown: true, onStand: false };
    const refreshLogo = vi.fn(() => true);
    const buildDetail = () => ({ object: new Group(), pivot: { y: 0, z: 0 }, setState() {}, dispose() {}, refreshLogo,
      textured: false });
    const loadImage = vi.fn(url => Promise.resolve({ width: 120, height: 40, url }));
    const { layer, map, canvases, frame } = setup({ loaded: ['A320:l1'], detail, buildDetail, loadImage });
    frame();
    await flush();
    // Every livery's logo loads, once; the detailed aircraft's fin is painted with its own only.
    expect(loadImage.mock.calls.map(([url]) => url).sort()).toEqual([...LOGO_URLS].sort());
    expect(refreshLogo).toHaveBeenCalledTimes(1);
    const [tinted] = refreshLogo.mock.calls[0];
    expect(tinted.draws[0][0].url).toBe(LIVERIES.DAL.logoTexture);
    const [first] = canvases.atlases();
    const logosOn = atlas => new Set(atlas.draws.map(([image]) => image.draws?.[0]?.[0]?.url).filter(Boolean));
    expect(logosOn(first)).toEqual(new Set(LOGO_URLS));

    // Removed and added again (3D off and on, a pause of the governor): the new atlas wears the logos at once.
    layer.onRemove();
    layer.onAdd(map, context);
    frame();
    const atlases = canvases.atlases();
    expect(atlases).toHaveLength(2);
    expect(logosOn(atlases[1])).toEqual(new Set(LOGO_URLS));
    expect(loadImage).toHaveBeenCalledTimes(LOGO_URLS.length);
  });

  it('draws the detailed aircraft from its type\'s L2 model once it loads, and says so in stats()', () => {
    const [lon, lat] = destinationPoint(ARP, 45, 300);
    const detail = { key: 'd', id: 'f:d', code: 'A320', spec: A320, livery: LIVERIES.UAL, registration: 'N2', lon,
      lat, headingDeg: 0, heightM: 0, pitchDeg: 0, bankDeg: 0, gsMs: 0, lights: {}, gearDown: true, onStand: false };
    const built = [];
    const buildDetail = (three, spec, options) => {
      const object = new Group();
      for (const mesh of options.airframe?.meshes ?? []) object.add(mesh);
      const model = { object, pivot: { y: 0, z: 0 }, setState() {}, dispose: vi.fn(), refreshLogo: () => false,
        textured: false };
      built.push({ options, model });
      return model;
    };
    const { layer, models, frame } = setup({ list: [], detail, buildDetail, loadImage: () => new Promise(() => {}) });
    frame();
    expect(models.state.asked).toContain('A320:l2');
    expect(built).toHaveLength(1);
    expect(built[0].options.airframe).toBeNull();
    expect(layer.stats().detail.level).toBeUndefined();

    models.state.load('A320:l2');
    frame();
    expect(built).toHaveLength(2);
    expect(built[0].model.dispose).toHaveBeenCalled();
    expect(built[1].options.airframe).not.toBeNull();
    expect(layer.stats().detail).toMatchObject({ key: 'd', level: 'l2' });
    expect(layer.stats().detail.triangles).toBeGreaterThan(0);
    // The same detail on the next frame keeps its model.
    frame();
    expect(built).toHaveLength(2);
  });

  // Modelos 3D v2 (PR 4, G5): a followed aircraft shows its type's model from the first moment, the L1 while the hero
  // loads, and the L1 airframe waits hidden for the step back.
  it('draws the detailed aircraft from its L1 model while its L2 hero loads, then from the hero', () => {
    const [lon, lat] = destinationPoint(ARP, 45, 300);
    const detail = { key: 'd', id: 'f:d', code: 'A320', spec: A320, livery: LIVERIES.UAL, registration: 'N2', lon,
      lat, headingDeg: 0, heightM: 0, pitchDeg: 0, bankDeg: 0, gsMs: 0, lights: {}, gearDown: true, onStand: false };
    const built = [];
    const buildDetail = (three, spec, options) => {
      const object = new Group();
      for (const mesh of options.airframe?.meshes ?? []) object.add(mesh);
      const model = { object, pivot: { y: 0, z: 0 }, setState() {}, dispose: vi.fn(), refreshLogo: () => false,
        textured: false };
      built.push({ options, model });
      return model;
    };
    const { layer, models, frame } = setup({ list: [], detail, buildDetail, loaded: ['A320:l1'],
      loadImage: () => new Promise(() => {}) });
    frame();
    expect(models.state.asked).toContain('A320:l2');
    expect(built).toHaveLength(1);
    expect(built[0].options.airframe).not.toBeNull();
    expect(layer.stats().detail.level).toBe('l1');
    models.state.load('A320:l2');
    frame();
    expect(built).toHaveLength(2);
    expect(layer.stats().detail.level).toBe('l2');
    expect(built[0].model.dispose).not.toHaveBeenCalled();
    expect(built[0].model.object.visible).toBe(false);
    layer.onRemove();
  });

  // Modelos 3D v2 (PR 4, G5): cold, the L1 model is asked for and shown first; the hero (L2) is asked for only then, so
  // its reading and compiling never hold back the L1.
  it('asks for the hero (L2) only once the L1 model shows the detailed aircraft', () => {
    const [lon, lat] = destinationPoint(ARP, 45, 300);
    const detail = { key: 'd', id: 'f:d', code: 'A320', spec: A320, livery: LIVERIES.UAL, registration: 'N2', lon,
      lat, headingDeg: 0, heightM: 0, pitchDeg: 0, bankDeg: 0, gsMs: 0, lights: {}, gearDown: true, onStand: false };
    const built = [];
    const buildDetail = (three, spec, options) => {
      const object = new Group();
      for (const mesh of options.airframe?.meshes ?? []) object.add(mesh);
      const model = { object, pivot: { y: 0, z: 0 }, setState() {}, dispose: vi.fn(), refreshLogo: () => false,
        textured: false };
      built.push({ options, model });
      return model;
    };
    const { layer, models, frame } = setup({ list: [], detail, buildDetail, status: true,
      loadImage: () => new Promise(() => {}) });
    frame();
    frame();
    expect(models.state.asked).toContain('A320:l1');
    expect(models.state.asked).not.toContain('A320:l2');
    expect(built).toHaveLength(1);
    expect(built[0].options.airframe).toBeNull();
    models.state.load('A320:l1');
    frame();
    // The L1 shows; only from that frame on is the hero asked for.
    const firstHeroAsk = models.state.asked.indexOf('A320:l2');
    const firstL1Ask = models.state.asked.indexOf('A320:l1');
    expect(firstHeroAsk).toBeGreaterThan(firstL1Ask);
    expect(layer.stats().detail.level).toBe('l1');
    expect(built).toHaveLength(2);
    models.state.load('A320:l2');
    frame();
    expect(layer.stats().detail.level).toBe('l2');
    expect(built).toHaveLength(3);
    layer.onRemove();
  });

  it('shows a hero made already at once, and asks for the hero at once when the type has no L1 to show', () => {
    const [lon, lat] = destinationPoint(ARP, 45, 300);
    const detail = { key: 'd', id: 'f:d', code: 'A320', spec: A320, livery: LIVERIES.UAL, registration: 'N2', lon,
      lat, headingDeg: 0, heightM: 0, pitchDeg: 0, bankDeg: 0, gsMs: 0, lights: {}, gearDown: true, onStand: false };
    const buildDetail = (three, spec, options) => {
      const object = new Group();
      for (const mesh of options.airframe?.meshes ?? []) object.add(mesh);
      return { object, pivot: { y: 0, z: 0 }, setState() {}, dispose: vi.fn(), refreshLogo: () => false, textured: false };
    };
    const ready = setup({ list: [], detail, buildDetail, status: true, loaded: ['A320:l2'],
      loadImage: () => new Promise(() => {}) });
    ready.frame();
    expect(ready.layer.stats().detail.level).toBe('l2');
    expect(ready.models.state.asked).not.toContain('A320:l1');
    ready.layer.onRemove();

    const lacking = setup({ list: [], detail, buildDetail, status: true, loadImage: () => new Promise(() => {}) });
    const state = lacking.models.state;
    lacking.frame();
    expect(state.asked).not.toContain('A320:l2');
    // The L1 failed (or the manifest names none): the hero is asked for on the next frame, and shows once loaded.
    state.statusOf['A320:l1'] = 'failed';
    lacking.frame();
    expect(state.asked).toContain('A320:l2');
    state.load('A320:l2');
    lacking.frame();
    expect(lacking.layer.stats().detail.level).toBe('l2');
    lacking.layer.onRemove();
  });

  it('lightened by the watchdog, draws the L1 model and swaps back to the L2 one it kept, building neither again', () => {
    const [lon, lat] = destinationPoint(ARP, 45, 300);
    const detail = { key: 'd', id: 'f:d', code: 'A320', spec: A320, livery: LIVERIES.UAL, registration: 'N2', lon,
      lat, headingDeg: 0, heightM: 0, pitchDeg: 0, bankDeg: 0, gsMs: 0, lights: {}, gearDown: true, onStand: false };
    const built = [];
    const buildDetail = (three, spec, options) => {
      const object = new Group();
      for (const mesh of options.airframe?.meshes ?? []) object.add(mesh);
      const model = { object, pivot: { y: 0, z: 0 }, setState() {}, dispose: vi.fn(), refreshLogo: () => false,
        textured: false };
      built.push({ options, model });
      return model;
    };
    const { layer, models, frame } = setup({ list: [], detail, buildDetail, loaded: ['A320:l2'],
      loadImage: () => new Promise(() => {}) });
    frame();
    expect(layer.stats().detail).toMatchObject({ level: 'l2' });
    expect(built).toHaveLength(1);
    // L1 asked for but not loaded yet: the L2 model stays, nothing is built.
    expect(layer.setQuality({ detail: 'l1' })).toMatchObject({ detail: 'l1' });
    frame();
    expect(models.state.asked).toContain('A320:l1');
    expect(built).toHaveLength(1);
    expect(layer.stats().detail.level).toBe('l2');
    models.state.load('A320:l1');
    frame();
    expect(built).toHaveLength(2);
    expect(built[1].options.airframe).not.toBeNull();
    expect(layer.stats().detail.level).toBe('l1');
    // The L2 model is kept hidden, not disposed, and comes back without a build.
    expect(built[0].model.dispose).not.toHaveBeenCalled();
    expect(built[0].model.object.visible).toBe(false);
    layer.setQuality({ detail: 'l2' });
    frame();
    expect(built).toHaveLength(2);
    expect(layer.stats().detail.level).toBe('l2');
    expect(built[0].model.object.visible).toBe(true);
    expect(built[1].model.object.visible).toBe(false);
    layer.setQuality({ detail: 'l1' });
    frame();
    expect(built).toHaveLength(2);
    expect(layer.stats().detail.level).toBe('l1');
    // Taken off the map, both go.
    layer.onRemove();
    expect(built[0].model.dispose).toHaveBeenCalled();
    expect(built[1].model.dispose).toHaveBeenCalled();
  });
});

// Modelos 3D v2 (PR 2): the models' view vector, the sky they reflect and their shading tier.
describe('the 3D layer\'s models under the sky (Modelos 3D v2)', () => {
  // A followed A320 300 m north-east of the ARP.
  const [DETAIL_LON, DETAIL_LAT] = destinationPoint(ARP, 45, 300);
  const followed = (fields = {}) => ({ key: 'd', id: 'f:d', code: 'A320', spec: A320, livery: LIVERIES.UAL,
    registration: 'N2', lon: DETAIL_LON, lat: DETAIL_LAT, headingDeg: 0, heightM: 0, pitchDeg: 0, bankDeg: 0, gsMs: 0,
    lights: {}, gearDown: true, onStand: false, ...fields });
  // What MapLibre would hand the layer for a camera standing at `from` in the frame of the ARP, looking at `target`.
  const cameraAt = (from, target = [0, 0, 0]) => {
    const camera = new PerspectiveCamera(40, 1000 / 800, 10, 30_000);
    camera.up.set(0, 0, 1);
    camera.position.set(...from);
    camera.lookAt(...target);
    camera.updateMatrixWorld();
    const mainMatrix = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .multiply(new Matrix4().fromArray(mercatorFrame(ARP).matrix).invert());
    return { defaultProjectionData: { mainMatrix: Float64Array.from(mainMatrix.elements) } };
  };
  // The uniforms of the first model material of a scene, or null.
  const modelUniformsIn = scene => {
    let uniforms = null;
    scene.traverse(node => {
      uniforms ??= node.material?.userData?.liveryUniforms ?? null;
    });
    return uniforms;
  };

  it('hands the models the eye of the camera about to draw, in its own frame: the map\'s, then the detailed aircraft\'s', () => {
    const eyes = [];
    const { layer } = setup({ loaded: ['A320:l1', 'A320:l2'], detail: followed(),
      createRenderer: () => ({ ...fakeRenderer(), render: scene => eyes.push(modelUniformsIn(scene)?.occEye.value.toArray()) }) });
    // three's vViewPosition points at the frame's origin (the layer's view is the identity); the models read the eye.
    const from = [150, -900, 650];
    layer.render(context, cameraAt(from));
    expect(eyes).toHaveLength(2);
    eyes[0].forEach((value, axis) => expect(value).toBeCloseTo(from[axis], 2));
    // The detailed aircraft is drawn in a frame of its own, 300 m north-east: the same camera, seen from there.
    const inDetail = new Vector3(...from).applyMatrix4(new Matrix4().fromArray(mercatorFrame(ARP).matrix))
      .applyMatrix4(new Matrix4().fromArray(mercatorFrame([DETAIL_LON, DETAIL_LAT]).matrix).invert());
    eyes[1].forEach((value, axis) => expect(value).toBeCloseTo(inDetail.getComponent(axis), 2));
    expect(eyes[0][0] - eyes[1][0]).toBeCloseTo(300 * Math.SQRT1_2, 0);
    expect(eyes[0][1] - eyes[1][1]).toBeCloseTo(300 * Math.SQRT1_2, 0);
    // The camera moves: so does the eye, every frame.
    const next = [-400, 200, 300];
    layer.render(context, cameraAt(next, [0, 300, 0]));
    expect(eyes).toHaveLength(4);
    eyes[2].forEach((value, axis) => expect(value).toBeCloseTo(next[axis], 2));
  });

  it('reflects the sky of the map\'s theme at the sun of the hour, the night\'s without one', () => {
    let sun = { azimuthDeg: 120, elevationDeg: 45 };
    const { layer, frame } = setup({ loaded: ['A320:l1'], theme: 'light', getSun: () => sun });
    frame();
    const [l1] = meshesOf(layer);
    const uniforms = l1.material.userData.liveryUniforms;
    const bands = () => ['Zenith', 'Horizon', 'Ground'].map(band => uniforms[`occSky${band}`].value.toArray());
    const expectSky = sky => bands().forEach((band, index) => band.forEach((value, channel) => {
      expect(value).toBeCloseTo([sky.zenith, sky.horizon, sky.ground][index][channel], 9);
    }));
    const day = skyUniforms(sun, OCC_PALETTES.light, { theme: 'light' });
    expect(day.phase).toBe('day');
    expectSky(day);
    sun = { azimuthDeg: 300, elevationDeg: -30 };
    frame();
    const night = skyUniforms(sun, OCC_PALETTES.light, { theme: 'light' });
    expect(night.phase).toBe('night');
    expectSky(night);
    expect(night.zenith[1]).toBeLessThan(day.zenith[1]);
    sun = null;
    frame();
    expectSky(night);
  });

  it('moves every model to the shading tier asked for, the detailed aircraft\'s airframe too, and says so in stats()', () => {
    const built = [];
    const buildDetail = (three, spec, options) => {
      const object = new Group();
      for (const mesh of options.airframe?.meshes ?? []) object.add(mesh);
      const model = { object, pivot: { y: 0, z: 0 }, setState() {}, dispose: vi.fn(), refreshLogo: () => false,
        textured: false };
      built.push({ options, model });
      return model;
    };
    let detail = followed();
    const { layer, map, frame, answer } = setup({ loaded: ['A320:l1', 'A320:l2'], detail, buildDetail,
      loadImage: () => new Promise(() => {}) });
    frame();
    const [l1] = meshesOf(layer);
    const pbr = l1.material;
    expect(pbr.isMeshStandardMaterial && pbr.customProgramCacheKey()).toBe('occ-model-v2-pbr');
    const airframe = built[0].options.airframe;
    const tiers = item => item.meshes.map(mesh => (mesh.material.isMeshStandardMaterial ? 'pbr' : 'lambert'));
    expect(new Set(tiers(airframe))).toEqual(new Set(['pbr']));
    expect(layer.stats().shading).toBe('pbr');

    expect(layer.setQuality({ shading: 'lambert' })).toMatchObject({ shading: 'lambert' });
    frame();
    expect(layer.stats().shading).toBe('lambert');
    // The same meshes in the tier's materials: nothing is built again.
    expect(meshesOf(layer)[0]).toBe(l1);
    expect(l1.material.isMeshLambertMaterial && l1.material.customProgramCacheKey()).toBe('occ-model-v2-lambert');
    expect(new Set(tiers(airframe))).toEqual(new Set(['lambert']));
    expect(built).toHaveLength(1);
    // What is made now is made in Lambert: another aircraft followed, the type's L1 mesh made again.
    detail = followed({ key: 'e', registration: 'N3' });
    answer.detail = detail;
    frame();
    expect(built).toHaveLength(2);
    expect(new Set(tiers(built[1].options.airframe))).toEqual(new Set(['lambert']));
    map.zoom = zoomFor(10);
    frame();
    map.zoom = zoomFor(80);
    frame();
    const [again] = meshesOf(layer).filter(mesh => mesh.name === 'A320' && mesh.material.userData.shading);
    expect(again).not.toBe(l1);
    expect(again.material.isMeshLambertMaterial).toBe(true);

    // Back to PBR: the materials of before. A tier it does not know changes nothing.
    layer.setQuality({ shading: 'pbr' });
    frame();
    expect(layer.stats().shading).toBe('pbr');
    expect(meshesOf(layer).find(mesh => mesh.material.userData.shading).material).toBe(pbr);
    expect(new Set(tiers(built[1].options.airframe))).toEqual(new Set(['pbr']));
    expect(layer.setQuality({ shading: 'phong' })).toMatchObject({ shading: 'pbr' });
  });
});

// Modelos 3D v2 (PR 4): the real A320's moving parts and its own lights in the layer.
describe('the 3D layer moves the models\' parts and shows their own lights (Modelos 3D v2, PR 4)', () => {
  const FIELD = 0;
  // An A320 2 s after its lift-off, its gear on its way up, through the attitude tracker as the map feeds it.
  function climbing(clock) {
    const tracker = createAttitudeTracker();
    const item = aircraft('f:a', { altM: 20, onGround: false, gsMs: 75, vrateMs: 10, phase: 'climb' });
    tracker.update('f:a', { ...item, altM: 5, vrateMs: 10 }, { nowMs: clock.t - 1500, fieldElevationM: FIELD });
    const attitude = tracker.update('f:a', { ...item, altM: 30 }, { nowMs: clock.t, fieldElevationM: FIELD });
    return { item, attitudes: new Map([['f:a', attitude]]) };
  }

  it('writes each aircraft\'s drivers and lights, moves its parts every frame on its own and forces them for the lab', () => {
    const clock = { t: 10_000 };
    const { item, attitudes } = climbing(clock);
    const plan = planInstances([item], [], { zoom: 18, minZoom: 14, originLngLat: ARP, attitudes });
    const { layer, frame, map, answer } = setup({ list: [], loaded: ['A320:l1'], now: () => clock.t });
    answer.plan = plan;
    answer.revision += 1;
    // Two seconds after the plan was written: the layer moves the gear on from the plan's drivers by itself.
    clock.t += 2000;
    frame();
    const l1 = meshesOf(layer).find(mesh => mesh.name === 'A320');
    const state = () => [...l1.geometry.getAttribute('occState').array.slice(0, 4)];
    const misc = () => [...l1.geometry.getAttribute('occMisc').array.slice(0, 4)];
    const gear0 = state()[0];
    expect(gear0).toBeGreaterThan(0);
    expect(gear0).toBeLessThan(1);
    expect(misc()[0]).toBe(1);
    expect(misc()[1] & LIGHT_BITS.nav).toBeTruthy();
    expect(misc()[1] & LIGHT_BITS.landing).toBeTruthy();
    expect(misc()[1] & GROUND_BIT).toBe(0);
    // A second later, the same plan: the gear went on up and the map draws again («siempre fluido»).
    const repaints = map.triggerRepaint.mock.calls.length;
    clock.t += 1000;
    frame();
    expect(state()[0]).toBeLessThan(gear0);
    expect(map.triggerRepaint.mock.calls.length).toBeGreaterThan(repaints);
    // The flares of its own lights (16 on the A320) in one draw call, and its parts counted.
    expect(layer.stats()).toMatchObject({ parts: MODELS['A320:l1'].extras.parts.length });
    expect(layer.stats().flares).toBeGreaterThan(3);
    // The laboratory forces the gear down, the flaps out and the reversers deployed.
    layer.setPartsOverride({ gear: 1, flap: 1, spoiler: 0, reverser: 1, spin: 0, lights: { nav: true } });
    frame();
    expect(state()).toEqual([1, 1, 0, 1]);
    expect(misc()[0]).toBe(0);
    expect(misc()[1] & LIGHT_BITS.landing).toBe(0);
    layer.setPartsOverride(null);
    frame();
    expect(state()[0]).toBeLessThan(1);
  });

  it('writes the frame its drivers arrive, so a fan spooled down while the plan rests ends still and the map stops drawing', () => {
    const clock = { t: 20_000 };
    const tracker = createAttitudeTracker();
    const taxiing = aircraft('f:a', { altM: 0, onGround: true, gsMs: 8, phase: 'taxiIn' });
    tracker.update('f:a', taxiing, { nowMs: clock.t - 1000, fieldElevationM: FIELD });
    const parked = { ...taxiing, gsMs: 0, phase: 'parked' };
    const attitude = tracker.update('f:a', parked, { nowMs: clock.t, fieldElevationM: FIELD });
    expect(attitude.drivers.targets.spin).toBe(0);
    expect(attitude.drivers.values.spin).toBeGreaterThan(0.9);
    const plan = planInstances([parked], [], { zoom: 18, minZoom: 14, originLngLat: ARP,
      attitudes: new Map([['f:a', attitude]]) });
    const { layer, frame, map, answer } = setup({ list: [], loaded: ['A320:l1'], now: () => clock.t });
    answer.plan = plan;
    answer.revision += 1;
    frame();
    const l1 = meshesOf(layer).find(mesh => mesh.name === 'A320');
    const misc = () => [...l1.geometry.getAttribute('occMisc').array.slice(0, 4)];
    expect(misc()[0]).toBeGreaterThan(0);
    // The spool-down at 60 fps over the plan that rests, past its 15 s: the last frame writes the fan still.
    for (let step = 0; step < 20 * 60; step += 1) {
      clock.t += 1000 / 60;
      frame();
    }
    expect(misc()[0]).toBe(0);
    expect([...l1.geometry.getAttribute('occState').array.slice(0, 4)]).toEqual([1, 0, 0, 0]);
    // At rest nothing asks the map to draw again.
    const repaints = map.triggerRepaint.mock.calls.length;
    clock.t += 1000;
    frame();
    frame();
    expect(map.triggerRepaint.mock.calls.length).toBe(repaints);
  });

  it('shows the hero\'s own lights as flares in its frame instead of the estimated lamps, and by night pools of light', () => {
    const clock = { t: 50_000 };
    const [lon, lat] = destinationPoint(ARP, 45, 300);
    const tracker = createAttitudeTracker();
    const taxiing = { id: 'f:d', altM: 0, onGround: true, gsMs: 8, trackDeg: 0, phase: 'taxiOut' };
    const attitude = tracker.update('f:d', taxiing, { nowMs: clock.t, fieldElevationM: FIELD });
    const detail = { key: 'd', id: 'f:d', code: 'A320', spec: A320, livery: LIVERIES.UAL, registration: 'N2', lon, lat,
      headingDeg: 0, heightM: 0, pitchDeg: 0, bankDeg: 0, gsMs: 8, lights: attitude.lights, gearDown: true,
      drivers: attitude.drivers, onStand: false };
    const { layer, frame } = setup({ list: [], detail, loaded: ['A320:l2'], now: () => clock.t,
      loadImage: () => new Promise(() => {}), getSun: () => ({ altitudeDeg: -30, azimuthDeg: 0 }) });
    frame();
    frame();
    const stats = layer.stats();
    expect(stats.detail).toMatchObject({ level: 'l2', heroTriangles: MODELS['A320:l2'].triangles,
      parts: MODELS['A320:l2'].extras.parts.length });
    expect(stats.heroTriangles).toBe(MODELS['A320:l2'].triangles);
    const hero = layer._detailScene?.() ?? null;
    expect(hero === null || hero.isScene === true).toBe(true);
    // Taxiing by night: the taxi lamps throw a pool ahead.
    expect(stats.pools).toBeGreaterThan(0);
    // Its own flares are counted, and drawn: one draw call of the hero's, gone with its lights off.
    expect(stats.flares).toBeGreaterThan(3);
    layer.setPartsOverride({ gear: 1, flap: 0, spoiler: 0, reverser: 0, spin: 0, lights: {} });
    frame();
    const dark = layer.stats();
    expect(dark.detail.drawCalls).toBe(stats.detail.drawCalls - 1);
    expect(dark.drawCalls).toBeLessThan(stats.drawCalls);
  });
});
