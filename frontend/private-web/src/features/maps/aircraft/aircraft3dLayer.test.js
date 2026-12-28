import { Matrix4, PerspectiveCamera, ShaderLib, Vector3, Vector4 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OCC_PALETTE } from '../../occ-ui/occPalette';
import { MDPC_LAYOUT } from '../airport/airportLayout';
import { destinationPoint } from '../airport/geo';
import { THREE_PARTS } from './aircraft3dChunk';
import {
  AIRCRAFT_3D_LAYER_ID, DETAIL_SHADOW, LIVERY_ZONE_ATTRIBUTES, MAX_MODEL_SCALE, SUN_STEP_DEG, UNUSED_MESH_MS, createAircraft3dLayer,
  SHADOW_INSTANCE_UP_SHARE, isShadowInstance, patchLiveryShader, sceneLighting,
} from './aircraft3dLayer';
import { triangleCount } from './aircraftGeometry';
import { CONTACT_SHADOW, contactShadowStrength } from './contactShadow';
import {
  SHADOW_LAYERS, SUN_SHADOW, linearRgb, liveryInstanceColours, mercatorFrame, penumbraMatrices, planInstances, planLabels, planSprites, sunShadowMatrix,
  poseMatrix, sunShadowPose, sunShadowStrength, trafficShadowPose,
} from './instancePlan';
import { LIVERIES, LIVERY_ZONES } from './liveries';
import { sunPosition } from '../traffic/solar';
import { billboardClip, createTrafficSprites } from './trafficSprites';
import { AIRCRAFT_TYPES } from './types';

// The layer's life with the real three, in Node, and an injected renderer: three's scene, meshes, lights and raycaster
// need no WebGL, the renderer does. The map is the least MapLibre gives a custom layer: events, the canvas and
// triggerRepaint. Aircraft are synthetic, placed around the ARP of Punta Cana.
const ARP = MDPC_LAYOUT.meta.arp;
const WIDTH = 1000;
const HEIGHT = 800;
const FRAME = mercatorFrame(ARP);

function fakeMap() {
  const listeners = new Map();
  const canvas = { clientWidth: WIDTH, clientHeight: HEIGHT };
  return {
    canvas,
    on: vi.fn((type, handler) => listeners.set(type, [...(listeners.get(type) ?? []), handler])),
    off: vi.fn((type, handler) => listeners.set(type, (listeners.get(type) ?? []).filter(item => item !== handler))),
    _fire(type) {
      for (const handler of [...(listeners.get(type) ?? [])]) handler({ type });
    },
    listenerCount: type => (listeners.get(type) ?? []).length,
    getCanvas: () => canvas,
    triggerRepaint: vi.fn(),
  };
}

// A WebGL2 context as the layer reads it: its drawing buffer, twice the canvas (a pixel ratio of 2).
const fakeContext = name => ({ name, drawingBufferWidth: 2 * WIDTH, drawingBufferHeight: 2 * HEIGHT });

function fakeRenderers() {
  const made = [];
  const createRenderer = vi.fn(({ canvas, context }) => {
    const renderer = {
      canvas, context, autoClear: true, calls: [], disposed: false, scene: null, camera: null,
      resetState() {
        renderer.calls.push('resetState');
      },
      setViewport(...area) {
        renderer.calls.push(['setViewport', ...area]);
      },
      render(scene, camera) {
        renderer.calls.push('render');
        renderer.scene = scene;
        renderer.camera = camera;
      },
      dispose() {
        renderer.disposed = true;
      },
    };
    made.push(renderer);
    return renderer;
  });
  return { createRenderer, made };
}

// A camera of the map, south of the field and above it: `mainMatrix` is what MapLibre would hand the layer (mercator
// to clip), so that mainMatrix × the frame's matrix is the camera's own projection of the local frame.
function viewOf({ from = [0, -1_200, 900], target = [0, 300, 0] } = {}) {
  const camera = new PerspectiveCamera(40, WIDTH / HEIGHT, 10, 30_000);
  camera.up.set(0, 0, 1);
  camera.position.set(...from);
  camera.lookAt(...target);
  camera.updateMatrixWorld();
  const localToClip = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const mainMatrix = new Matrix4().multiplyMatrices(localToClip, new Matrix4().fromArray(FRAME.matrix).invert());
  return {
    localToClip,
    input: { defaultProjectionData: { mainMatrix: Float64Array.from(mainMatrix.elements) } },
    // The CSS pixel of a local point, from the canvas's top-left corner.
    toPixel(point) {
      const clip = new Vector3(...point).applyMatrix4(localToClip);
      return { x: ((clip.x + 1) / 2) * WIDTH, y: ((1 - clip.y) / 2) * HEIGHT };
    },
  };
}

function aircraft(id, { bearing = 0, metres = 0, ...fields } = {}) {
  const [lon, lat] = destinationPoint(ARP, bearing, metres);
  return { id, kind: 'aviam', lon, lat, altM: 0, onGround: true, trackDeg: 0, typeIcao: 'A320', ...fields };
}

const planOf = list => planInstances(list, [], { zoom: 16, minZoom: 14, originLngLat: ARP });
const localOf = item => [...FRAME.toLocal([item.lon, item.lat])];
const meshesOf = scene => scene.children.filter(child => child.isInstancedMesh);
const meshOf = (scene, key) => meshesOf(scene).find(mesh => mesh.name === key);
const disposals = (...things) => {
  const seen = new Set();
  for (const thing of things) thing.addEventListener('dispose', () => seen.add(thing));
  return seen;
};

const GROUND = [
  aircraft('f:p:a', { bearing: 100, metres: 600, trackDeg: 90 }),
  aircraft('f:p:b', { bearing: 160, metres: 700, trackDeg: 175 }),
  aircraft('f:p:c', { bearing: 220, metres: 800, trackDeg: 175, typeIcao: 'B738' }),
];

afterEach(() => vi.restoreAllMocks());

describe('the 3D aircraft layer (design G1, G3 and G4)', () => {
  it('onAdd creates one renderer on the map canvas and context with autoClear off', () => {
    expect(AIRCRAFT_3D_LAYER_ID).toBe('occ-aircraft-3d');
    const { createRenderer, made } = fakeRenderers();
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, getInstances: () => null, createRenderer });
    expect(layer).toMatchObject({ id: 'occ-aircraft-3d', type: 'custom', renderingMode: '3d' });
    const map = fakeMap();
    const gl = fakeContext('gl');
    layer.onAdd(map, gl);
    expect(createRenderer).toHaveBeenCalledTimes(1);
    expect(createRenderer).toHaveBeenCalledWith({ canvas: map.canvas, context: gl });
    expect(made[0].autoClear).toBe(false);
    expect(map.on.mock.calls.map(([type]) => type)).toEqual(['webglcontextlost', 'webglcontextrestored']);
    // Added again on the same context, as after a style reload, it keeps its renderer and its listeners.
    layer.onAdd(map, gl);
    expect(createRenderer).toHaveBeenCalledTimes(1);
    expect(map.on).toHaveBeenCalledTimes(2);

    // Without an injected renderer it builds three's WebGLRenderer, antialiased, on the map's canvas and context.
    const built = [];
    const three = { ...THREE_PARTS, WebGLRenderer: class { constructor(options) { built.push(options); } } };
    createAircraft3dLayer({ three, originLngLat: ARP, getInstances: () => null }).onAdd(map, gl);
    expect(built).toEqual([{ canvas: map.canvas, context: gl, antialias: true }]);

    // A renderer that cannot be built warns once, in English, and reports the layer failed, so that the map shows its
    // 2D aircraft again; each onAdd tries again.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refusing = vi.fn(() => {
      throw new Error('no WebGL2');
    });
    const onFailedChange = vi.fn();
    const failing = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, getInstances: () => null,
      createRenderer: refusing, onFailedChange });
    // Not on a map yet, it has not failed.
    expect(failing.stats().failed).toBe(false);
    failing.onAdd(map, gl);
    expect(failing.stats()).toMatchObject({ failed: true, lost: false });
    expect(onFailedChange.mock.calls).toEqual([[true]]);
    failing.onAdd(map, gl);
    failing.render(gl, viewOf().input);
    expect(refusing).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe('The 3D aircraft could not be drawn; the map keeps its 2D aircraft.');
    expect(onFailedChange).toHaveBeenCalledTimes(1);
    expect(failing.stats().failed).toBe(true);
    expect(failing.pick({ x: 1, y: 1 })).toBeNull();
    // Off the map it has not failed: whether the map draws in 2D is again the map's choice.
    failing.onRemove(map, gl);
    expect(failing.stats().failed).toBe(false);
    expect(onFailedChange.mock.calls).toEqual([[true], [false]]);

    // What the layer cannot work without.
    expect(() => createAircraft3dLayer({ originLngLat: ARP, getInstances: () => null })).toThrow(TypeError);
    expect(() => createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP })).toThrow(TypeError);
    expect(() => createAircraft3dLayer({ three: THREE_PARTS, originLngLat: null, getInstances: () => null })).toThrow(RangeError);
    const { '--occ-muted': _withoutNightLight, ...partial } = OCC_PALETTE;
    expect(() => createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, getInstances: () => null, palette: partial }))
      .toThrow(RangeError);
  });

  it('render projects with mainMatrix times the ARP frame, resets the state and draws once', () => {
    const { createRenderer, made } = fakeRenderers();
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer,
      getInstances: () => ({ revision: 1, plan: planOf(GROUND) }) });
    const map = fakeMap();
    const gl = fakeContext('gl');
    const view = viewOf();
    layer.onAdd(map, gl);
    layer.render(gl, view.input);
    const [renderer] = made;
    // The state three expects first, then the drawing buffer's viewport, then one draw on the map's own frame.
    expect(renderer.calls).toEqual(['resetState', ['setViewport', 0, 0, 2 * WIDTH, 2 * HEIGHT], 'render']);
    // mainMatrix × the frame's matrix: the local frame of the ARP straight to clip space.
    const expected = new Matrix4().fromArray(view.input.defaultProjectionData.mainMatrix)
      .multiply(new Matrix4().fromArray(FRAME.matrix));
    expect(renderer.camera.projectionMatrix.elements).toEqual(expected.elements);
    // The camera's own projection, up to the rounding of a mercator coordinate taken out and put back (~1e-8).
    renderer.camera.projectionMatrix.elements.forEach((value, cell) => {
      expect(value).toBeCloseTo(view.localToClip.elements[cell], 6);
    });
    const identity = new Matrix4().multiplyMatrices(renderer.camera.projectionMatrix, renderer.camera.projectionMatrixInverse);
    identity.elements.forEach((value, cell) => expect(value).toBeCloseTo(new Matrix4().elements[cell], 9));
    // An aircraft lands on the pixel where the 2D layers draw its position.
    const [x, y] = localOf(GROUND[0]);
    const pixel = view.toPixel([x, y, 0]);
    const clip = new Vector3(x, y, 0).applyMatrix4(renderer.camera.projectionMatrix);
    expect(((clip.x + 1) / 2) * WIDTH).toBeCloseTo(pixel.x, 6);
    expect(((1 - clip.y) / 2) * HEIGHT).toBeCloseTo(pixel.y, 6);

    // Each frame draws once; a frame without MapLibre's projection data draws nothing.
    layer.render(gl, view.input);
    expect(renderer.calls.filter(call => call === 'render')).toHaveLength(2);
    layer.render(gl, {});
    expect(renderer.calls.filter(call => call === 'render')).toHaveLength(2);
  });

  it('builds one InstancedMesh per type present and copies matrices only when the plan revision changes', () => {
    const { createRenderer, made } = fakeRenderers();
    let state = { revision: 1, plan: planOf(GROUND) };
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer, getInstances: () => state });
    const map = fakeMap();
    const gl = fakeContext('gl');
    const { input } = viewOf();
    layer.onAdd(map, gl);
    layer.render(gl, input);
    const { scene } = made[0];
    expect(meshesOf(scene).map(mesh => mesh.name).sort()).toEqual(['A320', 'B738']);
    const a320 = meshOf(scene, 'A320');
    const b738 = meshOf(scene, 'B738');
    // Two A320s and their shadows; capacity rounded up to a power of two.
    expect(a320.count).toBe(4);
    expect(a320.instanceMatrix.count).toBe(4);
    expect(b738.count).toBe(2);
    expect(b738.instanceMatrix.count).toBe(2);
    expect(Array.from(a320.instanceMatrix.array)).toEqual(Array.from(state.plan.get('A320').matrices));
    expect(Array.from(a320.instanceColor.array)).toEqual(Array.from(state.plan.get('A320').colors));
    expect(a320.frustumCulled).toBe(false);
    // Each type its own model; one white Lambert material for all.
    expect(a320.geometry).not.toBe(b738.geometry);
    expect(triangleCount(a320.geometry)).toBeGreaterThanOrEqual(1500);
    expect(a320.material).toBe(b738.material);
    expect(a320.material.type).toBe('MeshLambertMaterial');
    expect(a320.material.color.getHex()).toBe(0xffffff);

    // Nothing moved: the same revision copies nothing.
    const version = a320.instanceMatrix.version;
    const colourVersion = a320.instanceColor.version;
    layer.render(gl, input);
    expect(a320.instanceMatrix.version).toBe(version);
    expect(a320.instanceColor.version).toBe(colourVersion);
    // Something moved: a new revision copies the new matrices.
    const moved = [{ ...GROUND[0], trackDeg: 120 }, GROUND[1], GROUND[2]];
    state = { revision: 2, plan: planOf(moved) };
    layer.render(gl, input);
    expect(a320.instanceMatrix.version).toBe(version + 1);
    expect(Array.from(a320.instanceMatrix.array)).toEqual(Array.from(state.plan.get('A320').matrices));

    // A third A320 outgrows the mesh: a new one of capacity 8 on the same model; the old one is disposed.
    const seen = disposals(a320, a320.geometry);
    state = { revision: 3, plan: planOf([...moved, aircraft('f:p:d', { bearing: 130, metres: 650, trackDeg: 175 })]) };
    layer.render(gl, input);
    const grown = meshOf(scene, 'A320');
    expect(grown).not.toBe(a320);
    expect(grown.count).toBe(6);
    expect(grown.instanceMatrix.count).toBe(8);
    expect(grown.geometry).toBe(a320.geometry);
    expect(seen.has(a320)).toBe(true);
    expect(seen.has(a320.geometry)).toBe(false);
    expect(scene.children).not.toContain(a320);
    expect(meshesOf(scene)).toHaveLength(2);

    const triangles = triangleCount(grown.geometry) * 6 + triangleCount(b738.geometry) * 2;
    // M4: and one draw call for the four contact shadows of the aircraft on the ground.
    expect(layer.stats()).toEqual({ meshes: 2, instances: 8, contacts: 4, triangles, drawCalls: 3, lost: false,
      failed: false, shading: 'pbr', castShadows: { elevationDeg: null } });
  });

  it('disposes a mesh unused for 5 minutes together with its geometry', () => {
    expect(UNUSED_MESH_MS).toBe(300_000);
    const { createRenderer, made } = fakeRenderers();
    let clock = 1_000;
    let state = { revision: 1, plan: planOf(GROUND) };
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer, now: () => clock,
      getInstances: () => state });
    const gl = fakeContext('gl');
    const { input } = viewOf();
    layer.onAdd(fakeMap(), gl);
    layer.render(gl, input);
    const { scene } = made[0];
    const b738 = meshOf(scene, 'B738');
    const seen = disposals(b738, b738.geometry, meshOf(scene, 'A320').geometry);

    // The B738 leaves: its mesh draws nothing but stays, in case it comes back.
    clock = 2_000;
    state = { revision: 2, plan: planOf(GROUND.slice(0, 2)) };
    layer.render(gl, input);
    expect(b738.count).toBe(0);
    expect(meshOf(scene, 'B738')).toBe(b738);
    expect(layer.stats()).toMatchObject({ meshes: 2, instances: 4, contacts: 2, drawCalls: 2 });
    clock = 2_000 + UNUSED_MESH_MS - 1;
    layer.render(gl, input);
    expect(meshOf(scene, 'B738')).toBe(b738);
    expect(seen.size).toBe(0);
    // Five minutes after its last aircraft, the mesh and its model are given up; the A320's stay.
    clock = 2_000 + UNUSED_MESH_MS;
    layer.render(gl, input);
    expect(meshOf(scene, 'B738')).toBeUndefined();
    expect(seen.has(b738)).toBe(true);
    expect(seen.has(b738.geometry)).toBe(true);
    expect(seen.has(meshOf(scene, 'A320').geometry)).toBe(false);
    expect(layer.stats().meshes).toBe(1);

    // A type that comes back within the five minutes keeps its mesh and its model, and its clock starts again.
    state = { revision: 3, plan: planOf(GROUND) };
    layer.render(gl, input);
    const back = meshOf(scene, 'B738');
    clock += 1_000;
    state = { revision: 4, plan: planOf(GROUND.slice(0, 2)) };
    layer.render(gl, input);
    clock += UNUSED_MESH_MS - 1_000;
    state = { revision: 5, plan: planOf(GROUND) };
    layer.render(gl, input);
    expect(meshOf(scene, 'B738')).toBe(back);
    clock += UNUSED_MESH_MS;
    layer.render(gl, input);
    expect(meshOf(scene, 'B738')).toBe(back);
    expect(back.count).toBe(2);
  });

  it('the sun lights the scene by day; at night a dim cool ambient and an overhead light', () => {
    const toRadians = degrees => (degrees * Math.PI) / 180;
    const day = sceneLighting({ azimuthDeg: 135, elevationDeg: 50 });
    expect(day.phase).toBe('day');
    // Toward the sun: (sin A cos e, cos A cos e, sin e) in east, north and up.
    expect(day.directional.direction[0]).toBeCloseTo(Math.sin(toRadians(135)) * Math.cos(toRadians(50)), 12);
    expect(day.directional.direction[1]).toBeCloseTo(Math.cos(toRadians(135)) * Math.cos(toRadians(50)), 12);
    expect(day.directional.direction[2]).toBeCloseTo(Math.sin(toRadians(50)), 12);
    // White light from the palette: the models keep their own greys.
    expect(day.directional.color).toEqual(linearRgb(OCC_PALETTE['--occ-primary-hover']));
    expect(day.hemisphere.skyColor).toEqual([1, 1, 1]);
    expect(day.hemisphere.groundColor).toEqual(linearRgb(OCC_PALETTE['--occ-line-strong']));
    expect(Object.isFrozen(day) && Object.isFrozen(day.directional.direction)).toBe(true);
    // A sun just over the horizon lights from 3° up, never from under the ground.
    expect(sceneLighting({ azimuthDeg: 90, elevationDeg: 0.5 }).directional.direction[2]).toBeCloseTo(Math.sin(toRadians(3)), 12);

    const night = sceneLighting({ azimuthDeg: 300, elevationDeg: -30 });
    expect(night.phase).toBe('night');
    const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // Dim and cool: well under half the sky light of the day (27 December 2026: more than before, when a dark fin was
    // black by night), bluer than it is red.
    expect(night.hemisphere.intensity * luminance(night.hemisphere.skyColor))
      .toBeLessThan((day.hemisphere.intensity * luminance(day.hemisphere.skyColor)) / 2.5);
    expect(night.hemisphere.skyColor[2]).toBeGreaterThan(night.hemisphere.skyColor[0]);
    expect(night.directional.intensity * luminance(night.directional.color))
      .toBeLessThan(day.directional.intensity * luminance(day.directional.color));
    // From high up, whatever the sun does below the horizon.
    expect(night.directional.direction[2]).toBeGreaterThan(Math.sin(toRadians(60)));
    expect(sceneLighting({ azimuthDeg: 20, elevationDeg: -70 }).directional).toEqual(night.directional);
    // Without a sun yet, the night's light, which keeps the models readable.
    expect(sceneLighting(null)).toEqual(night);
    // The civil twilight blends the two.
    const dusk = sceneLighting({ azimuthDeg: 250, elevationDeg: -3 });
    expect(dusk.phase).toBe('twilight');
    expect(dusk.directional.intensity).toBeGreaterThan(night.directional.intensity);
    expect(dusk.directional.intensity).toBeLessThan(day.directional.intensity);
    expect(Math.hypot(...dusk.directional.direction)).toBeCloseTo(1, 12);
    expect(() => sceneLighting({ azimuthDeg: 0, elevationDeg: 10 }, {})).toThrow(RangeError);

    // In the layer: the lights follow the sun at the ARP, step by step.
    const { createRenderer, made } = fakeRenderers();
    let sun = { azimuthDeg: 135, elevationDeg: 50 };
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer, getSun: () => sun,
      getInstances: () => ({ revision: 1, plan: planOf(GROUND) }) });
    const gl = fakeContext('gl');
    const { input } = viewOf();
    layer.onAdd(fakeMap(), gl);
    layer.render(gl, input);
    const { scene } = made[0];
    const sunLight = scene.children.find(child => child.isDirectionalLight);
    const hemisphere = scene.children.find(child => child.isHemisphereLight);
    const position = () => sunLight.position.toArray();
    position().forEach((value, axis) => expect(value).toBeCloseTo(day.directional.direction[axis], 12));
    expect(sunLight.intensity).toBe(day.directional.intensity);
    expect(hemisphere.position.toArray()).toEqual([0, 0, 1]);
    expect(hemisphere.intensity).toBe(day.hemisphere.intensity);
    expect(hemisphere.groundColor.toArray()).toEqual(day.hemisphere.groundColor);
    // A move smaller than SUN_STEP_DEG leaves the lights as they are; a larger one sets them again.
    expect(SUN_STEP_DEG).toBe(0.25);
    sun = { azimuthDeg: 135.1, elevationDeg: 50 };
    layer.render(gl, input);
    position().forEach((value, axis) => expect(value).toBeCloseTo(day.directional.direction[axis], 12));
    sun = { azimuthDeg: 137, elevationDeg: 49 };
    layer.render(gl, input);
    const later = sceneLighting(sun).directional.direction;
    position().forEach((value, axis) => expect(value).toBeCloseTo(later[axis], 12));
    // Night falls.
    sun = { azimuthDeg: 300, elevationDeg: -30 };
    layer.render(gl, input);
    position().forEach((value, axis) => expect(value).toBeCloseTo(night.directional.direction[axis], 12));
    expect(sunLight.intensity).toBe(night.directional.intensity);
    expect(hemisphere.color.toArray()).toEqual(night.hemisphere.skyColor);
  });

  it('pick returns the aircraft under the pointer and null where there is none, before the first frame or while the context is lost', () => {
    const gate = aircraft('f:p:gate', { bearing: 300, metres: 300, trackDeg: 90 });
    const final = aircraft('f:p:final', { bearing: 30, metres: 700, trackDeg: 80, onGround: false, altM: 120,
      typeIcao: 'B738' });
    const { createRenderer } = fakeRenderers();
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer,
      getInstances: () => ({ revision: 1, plan: planOf([gate, final]) }) });
    const map = fakeMap();
    const gl = fakeContext('gl');
    const view = viewOf();
    layer.onAdd(map, gl);
    // Before the first frame there is no projection to cast from.
    expect(layer.pick(view.toPixel([...localOf(gate), 3.5]))).toBeNull();
    layer.render(gl, view.input);

    // The fuselage's axis of each model (aircraft/aircraftGeometry.js: its belly 0.4 D above the wheels).
    const axis = spec => 0.4 * spec.fuselageDiaM + spec.fuselageDiaM / 2;
    const [gateX, gateY] = localOf(gate);
    expect(layer.pick(view.toPixel([gateX, gateY, axis(AIRCRAFT_TYPES.A320)]))).toEqual({ kind: 'aircraft', id: 'f:p:gate' });
    const [finalX, finalY] = localOf(final);
    const height = 120;
    const onFinal = view.toPixel([finalX, finalY, height + axis(AIRCRAFT_TYPES.B738)]);
    expect(layer.pick(onFinal)).toEqual({ kind: 'aircraft', id: 'f:p:final' });
    expect(layer.pick([onFinal.x, onFinal.y])).toEqual({ kind: 'aircraft', id: 'f:p:final' });
    // Under the airborne aircraft there is only its shadow, which is no aircraft; nor is the bare ground.
    expect(layer.pick(view.toPixel([finalX, finalY, 0.1]))).toBeNull();
    expect(layer.pick(view.toPixel([-600, 900, 0]))).toBeNull();
    expect(layer.pick({ x: Number.NaN, y: 3 })).toBeNull();
    expect(layer.pick(null)).toBeNull();

    // While the context is lost nothing is picked; once it is back and drawn, picking works again.
    map._fire('webglcontextlost');
    expect(layer.pick(onFinal)).toBeNull();
    map._fire('webglcontextrestored');
    layer.render(gl, view.input);
    expect(layer.pick(onFinal)).toEqual({ kind: 'aircraft', id: 'f:p:final' });
    // A canvas with no size picks nothing.
    map.canvas.clientWidth = 0;
    expect(layer.pick(onFinal)).toBeNull();
  });

  it('a lost context stops drawing; on restore a new renderer is built on the map context and a repaint is requested', () => {
    const { createRenderer, made } = fakeRenderers();
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer,
      getInstances: () => ({ revision: 1, plan: planOf(GROUND) }) });
    const map = fakeMap();
    const gl = fakeContext('gl');
    const { input } = viewOf();
    layer.onAdd(map, gl);
    layer.render(gl, input);
    const { scene } = made[0];
    const models = meshesOf(scene).map(mesh => mesh.geometry);
    const seen = disposals(...models);

    map._fire('webglcontextlost');
    expect(layer.stats().lost).toBe(true);
    layer.render(gl, input);
    expect(made[0].calls.filter(call => call === 'render')).toHaveLength(1);
    expect(map.triggerRepaint).not.toHaveBeenCalled();

    // Restored: the old renderer goes, a new one is built on the map's canvas and the same WebGL2 context.
    map._fire('webglcontextrestored');
    expect(made[0].disposed).toBe(true);
    expect(createRenderer).toHaveBeenCalledTimes(2);
    expect(createRenderer).toHaveBeenLastCalledWith({ canvas: map.canvas, context: gl });
    expect(made[1].autoClear).toBe(false);
    expect(map.triggerRepaint).toHaveBeenCalledTimes(1);
    expect(layer.stats().lost).toBe(false);
    // The scene and the models are plain objects the new renderer uploads again.
    layer.render(gl, input);
    expect(made[1].scene).toBe(scene);
    expect(meshesOf(scene).map(mesh => mesh.geometry)).toEqual(models);
    expect(seen.size).toBe(0);

    // A renderer that cannot free its resources on the lost context does not stop the next one.
    made[1].dispose = () => {
      throw new Error('context lost');
    };
    map._fire('webglcontextlost');
    map._fire('webglcontextrestored');
    expect(createRenderer).toHaveBeenCalledTimes(3);
    layer.render(gl, input);
    expect(made[2].calls).toContain('render');

    // The engine may add the layer again before the layer hears of the restore (it listens first): one renderer.
    map._fire('webglcontextlost');
    layer.onAdd(map, gl);
    expect(createRenderer).toHaveBeenCalledTimes(4);
    map._fire('webglcontextrestored');
    expect(createRenderer).toHaveBeenCalledTimes(4);
    expect(map.triggerRepaint).toHaveBeenCalledTimes(3);
    layer.render(gl, input);
    expect(made[3].calls).toContain('render');
  });

  it('a context that comes back refusing a renderer reports the layer failed until a renderer is built again', () => {
    const { createRenderer: build, made } = fakeRenderers();
    let refuse = false;
    const createRenderer = vi.fn(options => {
      if (refuse) throw new Error('context rejected');
      return build(options);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onFailedChange = vi.fn();
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer, onFailedChange,
      getInstances: () => ({ revision: 1, plan: planOf(GROUND) }) });
    const map = fakeMap();
    const gl = fakeContext('gl');
    const view = viewOf();
    const [x, y] = localOf(GROUND[0]);
    const onAircraft = view.toPixel([x, y, 3.5]);
    layer.onAdd(map, gl);
    layer.render(gl, view.input);
    expect(layer.pick(onAircraft)).toEqual({ kind: 'aircraft', id: 'f:p:a' });

    // Lost: nothing draws then, 2D included, so the layer has not failed.
    map._fire('webglcontextlost');
    expect(layer.stats()).toMatchObject({ lost: true, failed: false });
    expect(onFailedChange).not.toHaveBeenCalled();

    // Back, but three cannot build its renderer on it: the layer draws and picks nothing (the map picks in 2D) and says
    // so once, so that the map shows its 2D aircraft again.
    refuse = true;
    map._fire('webglcontextrestored');
    expect(createRenderer).toHaveBeenCalledTimes(2);
    expect(made[0].disposed).toBe(true);
    expect(layer.stats()).toMatchObject({ lost: false, failed: true });
    expect(onFailedChange.mock.calls).toEqual([[true]]);
    expect(warn).toHaveBeenCalledTimes(1);
    layer.render(gl, view.input);
    expect(made[0].calls.filter(call => call === 'render')).toHaveLength(1);
    expect(layer.pick(onAircraft)).toBeNull();

    // Added again on a context three accepts, it draws and picks again, and says so.
    refuse = false;
    layer.onAdd(map, gl);
    expect(createRenderer).toHaveBeenCalledTimes(3);
    expect(layer.stats().failed).toBe(false);
    expect(onFailedChange.mock.calls).toEqual([[true], [false]]);
    layer.render(gl, view.input);
    expect(made[1].calls).toContain('render');
    expect(layer.pick(onAircraft)).toEqual({ kind: 'aircraft', id: 'f:p:a' });

    // Failed on the next restore, then lost again: while nothing draws it has not failed, and the restore after that
    // tries again.
    refuse = true;
    map._fire('webglcontextlost');
    map._fire('webglcontextrestored');
    expect(layer.stats().failed).toBe(true);
    expect(onFailedChange.mock.calls).toEqual([[true], [false], [true]]);
    map._fire('webglcontextlost');
    expect(layer.stats()).toMatchObject({ lost: true, failed: false });
    expect(onFailedChange.mock.calls).toEqual([[true], [false], [true], [false]]);
    refuse = false;
    map._fire('webglcontextrestored');
    expect(createRenderer).toHaveBeenCalledTimes(5);
    expect(layer.stats().failed).toBe(false);
    expect(onFailedChange).toHaveBeenCalledTimes(4);
    layer.render(gl, view.input);
    expect(made[2].calls).toContain('render');
    // One warning on the page's console, however often it fails.
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('added again after a restore, it binds to the new context without a second set of listeners', () => {
    const { createRenderer, made } = fakeRenderers();
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer,
      getInstances: () => ({ revision: 1, plan: planOf(GROUND) }) });
    const map = fakeMap();
    const first = fakeContext('first');
    const second = { ...fakeContext('second'), drawingBufferWidth: 1_500, drawingBufferHeight: 1_200 };
    const { input } = viewOf();
    layer.onAdd(map, first);
    layer.render(first, input);
    map._fire('webglcontextlost');
    map._fire('webglcontextrestored');
    expect(made[1].context).toBe(first);

    // The engine adds the layer again on the context MapLibre now draws with.
    layer.onAdd(map, second);
    expect(made[1].disposed).toBe(true);
    expect(createRenderer).toHaveBeenCalledTimes(3);
    expect(made[2].context).toBe(second);
    expect(map.on).toHaveBeenCalledTimes(2);
    expect(map.listenerCount('webglcontextlost')).toBe(1);
    expect(map.listenerCount('webglcontextrestored')).toBe(1);
    layer.render(second, input);
    expect(made[2].calls).toEqual(['resetState', ['setViewport', 0, 0, 1_500, 1_200], 'render']);
    // Added again on the context it already draws on, nothing changes.
    layer.onAdd(map, second);
    expect(createRenderer).toHaveBeenCalledTimes(3);

    // Moved to another map, it listens there and no longer to the first, and draws on that map's canvas.
    const other = fakeMap();
    layer.onAdd(other, second);
    expect(map.listenerCount('webglcontextlost') + map.listenerCount('webglcontextrestored')).toBe(0);
    expect(other.on).toHaveBeenCalledTimes(2);
    expect(createRenderer).toHaveBeenCalledTimes(4);
    expect(made[3].canvas).toBe(other.canvas);

    // MapLibre 6.16 itself removes its custom layers when the context is lost (its style's destroy() calls onRemove
    // before `webglcontextlost`): nothing is rebuilt while the layer is out, and the engine's new add draws anew.
    layer.render(second, input);
    layer.onRemove(other, second);
    other._fire('webglcontextlost');
    other._fire('webglcontextrestored');
    expect(createRenderer).toHaveBeenCalledTimes(4);
    expect(other.triggerRepaint).not.toHaveBeenCalled();
    layer.onAdd(other, second);
    expect(createRenderer).toHaveBeenCalledTimes(5);
    layer.render(second, input);
    expect(made[4].calls.at(-1)).toBe('render');
    expect(meshesOf(made[4].scene).map(mesh => mesh.name).sort()).toEqual(['A320', 'B738']);
    expect(other.listenerCount('webglcontextlost')).toBe(1);
    expect(other.listenerCount('webglcontextrestored')).toBe(1);
  });

  it('onRemove disposes meshes, materials and the renderer and stops listening', () => {
    const { createRenderer, made } = fakeRenderers();
    const traffic = [...GROUND, aircraft('f:p:air', { bearing: 40, metres: 2_000, onGround: false, altM: 300 })];
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer,
      getInstances: () => ({ revision: 1, plan: planOf(traffic) }) });
    const map = fakeMap();
    const gl = fakeContext('gl');
    const view = viewOf();
    layer.onAdd(map, gl);
    layer.render(gl, view.input);
    const { scene } = made[0];
    const meshes = meshesOf(scene);
    const lines = scene.children.find(child => child.isLineSegments);
    expect(lines.geometry.drawRange.count).toBe(2);
    const seen = disposals(...meshes, ...meshes.map(mesh => mesh.geometry), meshes[0].material, lines.geometry,
      lines.material);

    layer.onRemove(map, gl);
    expect(seen.size).toBe(2 * meshes.length + 3);
    expect(made[0].disposed).toBe(true);
    expect(map.off.mock.calls.map(([type]) => type)).toEqual(['webglcontextlost', 'webglcontextrestored']);
    expect(map.listenerCount('webglcontextlost') + map.listenerCount('webglcontextrestored')).toBe(0);
    expect(scene.children).toHaveLength(0);
    expect(layer.stats()).toEqual({ meshes: 0, instances: 0, contacts: 0, triangles: 0, drawCalls: 0, lost: false,
      failed: false, shading: 'pbr', castShadows: { elevationDeg: null } });
    // Removed, it draws, picks and rebuilds nothing.
    layer.render(gl, view.input);
    expect(made[0].calls.filter(call => call === 'render')).toHaveLength(1);
    expect(layer.pick(view.toPixel([...localOf(GROUND[0]), 3]))).toBeNull();
    map._fire('webglcontextrestored');
    expect(createRenderer).toHaveBeenCalledTimes(1);

    // Added again, it builds its scene anew and draws.
    layer.onAdd(map, gl);
    layer.render(gl, view.input);
    expect(createRenderer).toHaveBeenCalledTimes(2);
    expect(made[1].scene).not.toBe(scene);
    expect(meshesOf(made[1].scene)).toHaveLength(2);
  });

  it('setQuality hides shadows and drop lines without switching the layer off', () => {
    const { createRenderer, made } = fakeRenderers();
    let state = { revision: 1, plan: planOf([GROUND[0], aircraft('f:p:air', { bearing: 40, metres: 2_000, onGround: false,
      altM: 300, typeIcao: 'B738' })]) };
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer, getInstances: () => state });
    const map = fakeMap();
    const gl = fakeContext('gl');
    const view = viewOf();
    layer.onAdd(map, gl);
    layer.render(gl, view.input);
    const { scene } = made[0];
    const lines = scene.children.find(child => child.isLineSegments);
    const a320 = meshOf(scene, 'A320');
    const b738 = meshOf(scene, 'B738');
    const triangles = triangleCount(a320.geometry) + triangleCount(b738.geometry);
    // Two aircraft, two shadows, one drop line and one contact shadow (M4: the one on the ground; the other flies at
    // 300 m, above CONTACT_SHADOW.fadeM): four draw calls.
    expect(layer.stats()).toEqual({ meshes: 2, instances: 4, contacts: 1, triangles: 2 * triangles, drawCalls: 4,
      lost: false, failed: false, shading: 'pbr', castShadows: { elevationDeg: null } });

    expect(layer.setQuality({ shadows: false, dropLines: false }))
      .toEqual({ shadows: false, dropLines: false, detail: 'l2', shading: 'pbr' });
    expect(map.triggerRepaint).toHaveBeenCalledTimes(1);
    layer.render(gl, view.input);
    expect(made[0].calls.filter(call => call === 'render')).toHaveLength(2);
    expect([a320.count, b738.count]).toEqual([1, 1]);
    expect(lines.visible).toBe(false);
    expect(layer.stats()).toEqual({ meshes: 2, instances: 2, contacts: 0, triangles, drawCalls: 2, lost: false,
      failed: false, shading: 'pbr', castShadows: { elevationDeg: null } });
    // The aircraft are still there to pick.
    const [x, y] = localOf(GROUND[0]);
    expect(layer.pick(view.toPixel([x, y, 3.5]))).toEqual({ kind: 'aircraft', id: 'f:p:a' });
    // A new plan keeps the lighter scene.
    state = { revision: 2, plan: state.plan };
    layer.render(gl, view.input);
    expect([a320.count, b738.count]).toEqual([1, 1]);

    // Back up, one lever at a time.
    expect(layer.setQuality({ shadows: true })).toEqual({ shadows: true, dropLines: false, detail: 'l2', shading: 'pbr' });
    expect([a320.count, b738.count]).toEqual([2, 2]);
    expect(lines.visible).toBe(false);
    expect(layer.setQuality({ dropLines: true })).toEqual({ shadows: true, dropLines: true, detail: 'l2', shading: 'pbr' });
    expect(lines.visible).toBe(true);
    expect(layer.setQuality()).toEqual({ shadows: true, dropLines: true, detail: 'l2', shading: 'pbr' });
    expect(layer.stats()).toMatchObject({ contacts: 1, drawCalls: 4 });
  });

  it("draws the traffic's models no shorter than minModelPx at the zoom of the frame, and parked ones to scale", () => {
    const { createRenderer } = fakeRenderers();
    const moving = aircraft('f:p:moving', { bearing: 100, metres: 600, trackDeg: 90 });
    const parked = { id: 's:A5', lon: moving.lon + 0.002, lat: moving.lat, headingDeg: 0, typeIcao: 'A320', kind: 'aviam' };
    const plan = planInstances([moving], [parked], { zoom: 16, minZoom: 14, originLngLat: ARP });
    expect([...plan.get('A320').floorLengths]).toEqual([AIRCRAFT_TYPES.A320.lengthM, 0, AIRCRAFT_TYPES.A320.lengthM, 0]
      .map(value => Math.fround(value)));
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, getInstances: () => ({ revision: 1, plan }),
      createRenderer, minModelPx: 30 });
    const map = { ...fakeMap(), zoom: 14 };
    map.getZoom = () => map.zoom;
    layer.onAdd(map, fakeContext('gl'));
    const { input } = viewOf();
    layer.render(fakeContext('gl'), input);
    const mesh = createRenderer.mock.results[0].value.scene.children.find(child => child.isInstancedMesh);
    // The columns of an instance's rotation: their length is its scale. Instances: moving, parked, then their shadows.
    const scaleOf = index => Math.hypot(...mesh.instanceMatrix.array.slice(16 * index, 16 * index + 3));
    const metresPerPixel = zoom => (40_075_016.686 / 512) * Math.cos((ARP[1] * Math.PI) / 180) / 2 ** zoom;
    expect(scaleOf(0)).toBeCloseTo(Math.min(MAX_MODEL_SCALE, (30 * metresPerPixel(14)) / AIRCRAFT_TYPES.A320.lengthM), 4);
    expect(scaleOf(1)).toBeCloseTo(1, 6);
    expect(scaleOf(2)).toBeCloseTo(scaleOf(0), 6);
    // Closer in, the floor gives way to the true size.
    map.zoom = 18;
    layer.render(fakeContext('gl'), input);
    expect(scaleOf(0)).toBeCloseTo(1, 6);
    // Far out, never more than MAX_MODEL_SCALE times its size.
    map.zoom = 11;
    layer.render(fakeContext('gl'), input);
    expect(scaleOf(0)).toBeCloseTo(MAX_MODEL_SCALE, 6);
  });

  it('the sun of Punta Cana at the render clock lights noon as day and midnight as night (M4)', () => {
    // PUJ is UTC-4: local noon is near 16:30 UTC, local midnight near 04:30 UTC.
    const noon = sunPosition(Date.parse('2026-11-28T16:30:00Z'), ARP);
    const midnight = sunPosition(Date.parse('2026-11-28T04:30:00Z'), ARP);
    expect(noon.elevationDeg).toBeGreaterThan(45);
    expect(sceneLighting(noon).phase).toBe('day');
    expect(sceneLighting(midnight).phase).toBe('night');
    // By day the sun is stronger than the night's overhead light, and at noon in late November it stands to the south.
    expect(sceneLighting(noon).directional.intensity).toBeGreaterThan(sceneLighting(midnight).directional.intensity);
    expect(sceneLighting(noon).directional.direction[1]).toBeLessThan(0);
    // In the layer the clock drives it: the same layer goes from day to night as getSun follows the clock.
    const { createRenderer, made } = fakeRenderers();
    let clock = Date.parse('2026-11-28T16:30:00Z');
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer,
      getSun: () => sunPosition(clock, ARP), getInstances: () => ({ revision: 1, plan: planOf(GROUND) }) });
    const gl = fakeContext('gl');
    const { input } = viewOf();
    layer.onAdd(fakeMap(), gl);
    layer.render(gl, input);
    const sunLight = made[0].scene.children.find(child => child.isDirectionalLight);
    expect(sunLight.intensity).toBe(sceneLighting(noon).directional.intensity);
    clock = Date.parse('2026-11-28T04:30:00Z');
    layer.render(gl, input);
    expect(sunLight.intensity).toBe(sceneLighting(midnight).directional.intensity);
  });

  it('draws a soft contact shadow under each aircraft on the ground, fading as it climbs (M4)', () => {
    const { createRenderer, made } = fakeRenderers();
    const climbing = aircraft('f:p:climb', { bearing: 40, metres: 1_500, onGround: false, altM: 20, typeIcao: 'B738' });
    let state = { revision: 1, plan: planOf([...GROUND, climbing]) };
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer, getInstances: () => state });
    const map = fakeMap();
    const gl = fakeContext('gl');
    const view = viewOf();
    layer.onAdd(map, gl);
    layer.render(gl, view.input);
    const { scene } = made[0];
    // One mesh for all of them, in a group of its own, so the scene's own meshes stay the types'.
    expect(meshesOf(scene).map(mesh => mesh.name).sort()).toEqual(['A320', 'B738']);
    const group = scene.children.find(child => child.isGroup);
    const contacts = group.children[0];
    expect(contacts.isInstancedMesh).toBe(true);
    expect(contacts.name).toBe('contact-shadows');
    expect(contacts.count).toBe(4);
    // It only darkens the ground (premultiplied subtractive), writes no depth and goes first: the models cover it.
    expect(contacts.material.blending).toBe(THREE_PARTS.SubtractiveBlending);
    expect(contacts.material.premultipliedAlpha).toBe(true);
    expect(contacts.material.depthWrite).toBe(false);
    expect(contacts.material.vertexColors).toBe(true);
    expect(contacts.renderOrder).toBe(-1);
    // Its disc is darkest in the middle (vertex colours) and each instance carries its strength: full on the ground,
    // less for the one climbing through 20 m.
    expect(contacts.geometry.getAttribute('color').getX(0)).toBeCloseTo(CONTACT_SHADOW.darkness, 6);
    const strengths = Array.from({ length: 4 }, (_, index) => contacts.instanceColor.getX(index));
    expect(strengths.filter(value => value === 1)).toHaveLength(3);
    const climbStrength = Math.min(...state.plan.get('B738').contactStrengths);
    expect(climbStrength).toBeGreaterThan(0);
    expect(climbStrength).toBeLessThan(1);
    expect(Math.min(...strengths)).toBeCloseTo(climbStrength, 6);
    // Under the aircraft, along its heading: the first A320 (track 90°) is long east-west.
    const [x, y] = localOf(GROUND[0]);
    const matrix = contacts.instanceMatrix.array.slice(0, 16);
    expect(matrix[12]).toBeCloseTo(x, 3);
    expect(matrix[13]).toBeCloseTo(y, 3);
    expect(matrix[14]).toBeCloseTo(CONTACT_SHADOW.heightM, 6);
    expect(Math.abs(matrix[4])).toBeCloseTo(CONTACT_SHADOW.alongShare * AIRCRAFT_TYPES.A320.lengthM, 3);
    expect(layer.stats()).toMatchObject({ contacts: 4 });

    // The governor's «shadows and drop lines» switch takes them away and gives them back.
    layer.setQuality({ shadows: false });
    expect(contacts.count).toBe(0);
    expect(layer.stats().contacts).toBe(0);
    layer.setQuality({ shadows: true });
    expect(contacts.count).toBe(4);

    // Above CONTACT_SHADOW.fadeM the climbing one has none; a new revision copies the rest.
    state = { revision: 2, plan: planOf([...GROUND, { ...climbing, altM: 200 }]) };
    layer.render(gl, view.input);
    expect(contacts.count).toBe(3);
    expect(contactShadowStrength(200)).toBe(0);

    // onRemove disposes its mesh, its disc and its material.
    const seen = disposals(contacts, contacts.geometry, contacts.material);
    layer.onRemove(map, gl);
    expect(seen.size).toBe(3);
  });

  it('gives the detailed aircraft its own contact shadow, scaled as its model and faded by its height (M4)', () => {
    const { createRenderer, made } = fakeRenderers();
    const built = [];
    const buildDetail = () => {
      const model = { object: new THREE_PARTS.Group(), pivot: { y: 0, z: 0 }, textured: false, setState: vi.fn(),
        dispose: vi.fn(), refreshLogo: () => false };
      built.push(model);
      return model;
    };
    const [lon, lat] = destinationPoint(ARP, 90, 400);
    let detail = Object.freeze({ id: 'f:p:followed', key: 'A320|cmp|', spec: AIRCRAFT_TYPES.A320, code: 'A320',
      livery: { id: 'cmp' }, registration: null, lon, lat, headingDeg: 0, heightM: 0, pitchDeg: 0, bankDeg: 0,
      gearDown: true, lights: {}, gsMs: 0, onStand: false });
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer, buildDetail,
      getInstances: () => ({ revision: 1, plan: new Map(), detail }) });
    const gl = fakeContext('gl');
    const view = viewOf();
    layer.onAdd(fakeMap(), gl);
    layer.render(gl, view.input);
    expect(built).toHaveLength(1);
    const detailScene = made[0].scene;
    const contact = detailScene.children.find(child => child.name === 'contact-shadows');
    expect(contact.isMesh && !contact.isInstancedMesh).toBe(true);
    expect(contact.visible).toBe(true);
    // Modelos 3D v2 (PR 2): before the two passes of the cast shadow, whose depth would hide it.
    expect(contact.renderOrder).toBe(-4);
    expect(contact.material.blending).toBe(THREE_PARTS.SubtractiveBlending);
    expect(contact.material.color.r).toBe(1);
    // North-up: its long axis is the y axis of its frame, the type's length times alongShare.
    expect(contact.matrix.elements[5]).toBeCloseTo(CONTACT_SHADOW.alongShare * AIRCRAFT_TYPES.A320.lengthM, 6);
    expect(contact.matrix.elements[0]).toBeCloseTo(CONTACT_SHADOW.acrossShare * AIRCRAFT_TYPES.A320.spanM, 6);
    // The contact shadow and the cast shadow's layers, two passes each.
    expect(layer.stats().detail.drawCalls).toBe(1 + 2 * SHADOW_LAYERS);
    // Climbing it fades; out of reach of the ground it is gone.
    detail = { ...detail, heightM: 15 };
    layer.render(gl, view.input);
    expect(contact.material.color.r).toBeCloseTo(contactShadowStrength(15), 6);
    expect(contact.visible).toBe(true);
    detail = { ...detail, heightM: 120 };
    layer.render(gl, view.input);
    expect(contact.visible).toBe(false);
    // The governor's switch hides it with the silhouette.
    detail = { ...detail, heightM: 0 };
    layer.setQuality({ shadows: false });
    layer.render(gl, view.input);
    expect(contact.visible).toBe(false);
  });
});

// M9: the instanced models wear their airlines' liveries, per zone, in the same draw call.
describe("the 3D aircraft layer's liveries (M9)", () => {
  it("patches three's Lambert vertex shader to pick the instance colour of each vertex's zone", () => {
    expect(LIVERY_ZONE_ATTRIBUTES).toEqual(['instanceBelly', 'instanceTail', 'instanceEngine', 'instanceWing']);
    const shader = patchLiveryShader({ vertexShader: ShaderLib.lambert.vertexShader, uniforms: {} });
    const source = shader.vertexShader;
    expect(source).toContain('attribute float liveryZone;');
    for (const name of LIVERY_ZONE_ATTRIBUTES) expect(source).toContain(`attribute vec3 ${name};`);
    // Three's own chunks stay, and the zone's colour comes after them, for instanced colours only.
    expect(source.indexOf('#include <color_vertex>')).toBeLessThan(source.indexOf('vColor.rgb = liveryZone < 0.5'));
    expect(source).toContain('vColor.rgb = liveryZone < 0.5 ? instanceColor.rgb : liveryZone < 1.5 ? instanceBelly : '
      + 'liveryZone < 2.5 ? instanceTail : liveryZone < 3.5 ? instanceEngine : instanceWing;');
    expect(() => patchLiveryShader({ vertexShader: 'void main() {}' })).toThrow(/colour chunks/);
    // Modelos 3D v2 (PR 2): a shadow's normal is up, after three's own normal chunk.
    expect(source.indexOf('#include <defaultnormal_vertex>'))
      .toBeLessThan(source.indexOf('transformedNormal = normalMatrix * vec3( 0.0, 0.0, 1.0 );'));
    expect(source).toContain('if ( dot( occUpRow, occUpRow ) < 0.0100 * dot( occEastRow, occEastRow ) ) {');
    const noNormal = ShaderLib.lambert.vertexShader.replace('#include <defaultnormal_vertex>', '');
    expect(() => patchLiveryShader({ vertexShader: noNormal })).toThrow(/normal chunk/);
  });

  it("gives each model its zones and copies the plan's zone colours into the instance attributes", () => {
    const { createRenderer, made } = fakeRenderers();
    const traffic = [aircraft('f:p:jbu', { bearing: 100, metres: 600, callsign: 'JBU1234' }),
      aircraft('f:p:cmp', { bearing: 160, metres: 700, callsign: 'CMP893' })];
    let state = { revision: 1, plan: planInstances(traffic, [], { zoom: 16, minZoom: 14, originLngLat: ARP, livery: true }) };
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer, getInstances: () => state });
    const gl = fakeContext('gl');
    const { input } = viewOf();
    layer.onAdd(fakeMap(), gl);
    layer.render(gl, input);
    const a320 = meshOf(made[0].scene, 'A320');
    expect(a320.material.onBeforeCompile).toBe(patchLiveryShader);
    expect(a320.material.customProgramCacheKey()).toBe('occ-aircraft-livery-zones');
    // Every zone of the livery is somewhere on the model: the fin is the tail, the nacelles the engines…
    const zones = new Set(a320.geometry.getAttribute('liveryZone').array);
    expect([...zones].sort()).toEqual(LIVERY_ZONES.map((zone, index) => index));
    const entry = state.plan.get('A320');
    LIVERY_ZONE_ATTRIBUTES.forEach((name, index) => {
      const attribute = a320.geometry.getAttribute(name);
      expect(attribute.isInstancedBufferAttribute, name).toBe(true);
      expect(attribute.count, name).toBe(a320.instanceMatrix.count);
      expect(Array.from(attribute.array), name).toEqual(Array.from(entry.zoneColors[LIVERY_ZONES[index + 1]]));
    });
    // cmp sorts first: its fin is Copa's blue.
    expect(Array.from(a320.geometry.getAttribute('instanceTail').array.slice(0, 3)))
      .toEqual(Array.from(Float32Array.from(liveryInstanceColours({ airlineIcao: 'CMP' }).tail)));

    // A plan without zones paints every zone in its instance colour.
    const { zoneColors: _ignored, ...older } = entry;
    state = { revision: 2, plan: new Map([['A320', older]]) };
    layer.render(gl, input);
    for (const name of LIVERY_ZONE_ATTRIBUTES) {
      expect(Array.from(a320.geometry.getAttribute(name).array)).toEqual(Array.from(entry.colors));
    }
  });
});

// PR M2: the sprites of the animated traffic, drawn by the same layer, with a 2D canvas that records nothing.
describe('the sprites of the animated traffic (PR M2)', () => {
  function fakeCanvas(width, height) {
    const context = new Proxy({}, {
      get: (target, key) => (key in target ? target[key] : () => {}),
      set: (target, key, value) => {
        target[key] = value;
        return true;
      },
    });
    return { width, height, getContext: type => (type === '2d' ? context : null) };
  }

  function spriteWorld({ createCanvas = fakeCanvas, onTagBoxes } = {}) {
    vi.stubGlobal('Path2D', class Path2D {});
    const { createRenderer } = fakeRenderers();
    const made = [];
    const onSpritesFailedChange = vi.fn();
    let answer = { revision: 0, plan: new Map(), sprites: null };
    const layer = createAircraft3dLayer({
      three: THREE_PARTS, originLngLat: ARP, getInstances: () => answer, createRenderer, createCanvas,
      onSpritesFailedChange, minModelPx: 30, onTagBoxes,
      createSprites: options => {
        const sprites = createTrafficSprites(options);
        vi.spyOn(sprites, 'sync');
        made.push(sprites);
        return sprites;
      },
    });
    const map = { ...fakeMap(), zoom: 15 };
    map.getZoom = () => map.zoom;
    layer.onAdd(map, fakeContext('gl'));
    return {
      layer, map, made, createRenderer, onSpritesFailedChange,
      answer: next => {
        answer = next;
      },
    };
  }

  afterEach(() => vi.unstubAllGlobals());

  it('draws the sprites of each new answer in one draw call, sized at the zoom of every frame, and picks them', () => {
    const { layer, map, made, answer, createRenderer } = spriteWorld();
    const view = viewOf();
    const items = [aircraft('f:p:a', { bearing: 10, metres: 300, trackDeg: 90 }),
      aircraft('h:p:b', { kind: 'other', bearing: 40, metres: 900, onGround: false, altM: 600 })];
    answer({ revision: 1, plan: new Map(), sprites: planSprites(items, { originLngLat: ARP }) });
    layer.render(fakeContext('gl'), view.input);
    expect(made).toHaveLength(1);
    expect(made[0].sync).toHaveBeenCalledTimes(1);
    expect(layer.stats()).toMatchObject({ instances: 0, drawCalls: 1, sprites: 2, spritesFailed: false });
    // The square of a sprite is its pixel size times the metres of a pixel at the frame's zoom (512 px tiles).
    const metresPerPixel = zoom => (40_075_016.686 / 512) * Math.cos((ARP[1] * Math.PI) / 180) / 2 ** zoom;
    expect(made[0].metresPerPx()).toBeCloseTo(metresPerPixel(15), 6);
    map.zoom = 17;
    layer.render(fakeContext('gl'), view.input);
    expect(made[0].metresPerPx()).toBeCloseTo(metresPerPixel(17), 6);
    // The same revision copies nothing; a new one (the next frame of a moving aircraft) does.
    expect(made[0].sync).toHaveBeenCalledTimes(1);
    const moved = items.map(item => ({ ...item, lat: item.lat + 0.0002 }));
    answer({ revision: 2, plan: new Map(), sprites: planSprites(moved, { originLngLat: ARP }) });
    layer.render(fakeContext('gl'), view.input);
    expect(made[0].sync).toHaveBeenCalledTimes(2);
    // Picked on the CPU where the frame drew it: the sprite's centre, not where it was.
    const at = view.toPixel([...localOf(moved[1]), 0]);
    expect(layer.pick(at)).toEqual({ kind: 'aircraft', id: 'h:p:b' });
    expect(layer.pick({ x: at.x + 200, y: at.y + 200 })).toBeNull();
    // The scene holds them as one InstancedMesh in its own group, never among the models.
    const { scene } = createRenderer.mock.results[0].value;
    expect(meshesOf(scene)).toEqual([]);
    const group = scene.children.find(child => child.name === 'traffic-sprites');
    expect(group.children).toHaveLength(1);
    expect(group.children[0]).toMatchObject({ isInstancedMesh: true, count: 2, frustumCulled: false });
    expect(group.children[0].material).toMatchObject({ transparent: true, depthTest: false, depthWrite: false });
    layer.onRemove();
    expect(layer.stats().sprites ?? 0).toBe(0);
  });

  it('draws the tags and the chosen ring over the sprites, and picks a tag where this frame drew it', () => {
    const { layer, answer, createRenderer } = spriteWorld();
    const view = viewOf();
    const items = [aircraft('f:p:a', { bearing: 10, metres: 300, flightNumber: 'DM101' }),
      aircraft('h:p:b', { kind: 'other', bearing: 40, metres: 900, onGround: false, altM: 600 })];
    const labelsOf = list => planLabels(list, { originLngLat: ARP, zoom: 15, selectedId: 'f:p:a' });
    answer({ revision: 1, plan: new Map(), sprites: planSprites(items, { originLngLat: ARP }), labels: labelsOf(items) });
    layer.render(fakeContext('gl'), view.input);
    expect(layer.stats()).toMatchObject({ sprites: 2, labels: 1, drawCalls: 2 });
    const { scene } = createRenderer.mock.results[0].value;
    const group = scene.children.find(child => child.name === 'traffic-labels');
    const mesh = group.children[0];
    // The ring and the chosen aircraft's tag, over the sprites; its canvas pixels are the drawing buffer's (ratio 2).
    expect(mesh).toMatchObject({ isInstancedMesh: true, count: 2, renderOrder: 20 });
    expect(mesh.material.uniforms.viewport.value.toArray()).toEqual([WIDTH, HEIGHT]);
    expect(mesh.material.uniforms.pixelRatio.value).toBe(2);
    // The centre of the tag (the last quad): its aircraft where the frame drew it, plus its offset.
    const centre = () => {
      const anchor = mesh.geometry.getAttribute('instanceAnchor').array;
      const offset = mesh.geometry.getAttribute('instanceOffset').array;
      const at = view.toPixel([anchor[3], anchor[4], 0]);
      return { x: at.x + offset[2], y: at.y + offset[3] };
    };
    expect(layer.pick(centre())).toEqual({ kind: 'aircraft', id: 'f:p:a' });
    // The next frame moves the tag with its aircraft; it is picked there.
    const moved = items.map(item => ({ ...item, lat: item.lat + 0.001 }));
    answer({ revision: 2, plan: new Map(), sprites: planSprites(moved, { originLngLat: ARP }), labels: labelsOf(moved) });
    const before = centre();
    layer.render(fakeContext('gl'), view.input);
    expect(Math.hypot(centre().x - before.x, centre().y - before.y)).toBeGreaterThan(5);
    expect(layer.pick(centre())).toEqual({ kind: 'aircraft', id: 'f:p:a' });
    layer.onRemove();
    expect(layer.stats().labels).toBeUndefined();
  });

  // QA 2026-11-28 (PAN-03): the map hears the boxes of the tags after the frame that laid them out, and none once the
  // layer is gone, so its words under them give way and come back.
  it('tells the map the boxes of the tags after the frame that laid them out, and none once the layer is removed', async () => {
    const onTagBoxes = vi.fn();
    const { layer, answer } = spriteWorld({ onTagBoxes });
    const view = viewOf();
    const items = [aircraft('f:p:a', { bearing: 10, metres: 300, flightNumber: 'DM101' })];
    answer({ revision: 1, plan: new Map(), sprites: planSprites(items, { originLngLat: ARP }),
      labels: planLabels(items, { originLngLat: ARP, zoom: 15, selectedId: 'f:p:a' }) });
    layer.render(fakeContext('gl'), view.input);
    // Never inside MapLibre's render.
    expect(onTagBoxes).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(onTagBoxes).toHaveBeenCalledOnce();
    const [boxes] = onTagBoxes.mock.calls[0];
    expect(boxes.map(box => box.id)).toEqual(['f:p:a']);
    expect(boxes[0].right).toBeGreaterThan(boxes[0].left);
    expect(boxes[0].bottom).toBeGreaterThan(boxes[0].top);
    layer.onRemove();
    await Promise.resolve();
    expect(onTagBoxes).toHaveBeenLastCalledWith([]);
  });

  it('draws the «Demo» plate facing the screen: its size and offset in pixels are the same at pitch 0 and at pitch 60', () => {
    const { layer, made, answer } = spriteWorld();
    const demo = aircraft('f:p:demo', { bearing: 30, metres: 400, isDemo: true });
    const sprites = planSprites([demo], { originLngLat: ARP });
    answer({ revision: 1, plan: new Map(), sprites });
    layer.render(fakeContext('gl'), viewOf().input);
    // The layer hands the sprites the canvas in CSS pixels, which sizes the billboards.
    expect(made[0].viewport()).toEqual({ width: WIDTH, height: HEIGHT });
    const index = sprites.plain.indexOf(1);
    expect(index).toBeGreaterThanOrEqual(0);
    const [width, height] = sprites.sizes.slice(2 * index, 2 * index + 2);
    const [offsetX, offsetY] = sprites.offsets.slice(2 * index, 2 * index + 2);
    const at = new Vector3(...localOf(demo), 0);
    // The plate on screen as the shader puts it (billboardClip), in CSS pixels from the top-left corner.
    const plateOn = view => {
      const clip = new Vector4(at.x, at.y, at.z, 1).applyMatrix4(view.localToClip).toArray();
      const pixel = ([x, y, , w]) => ({ x: ((x / w + 1) / 2) * WIDTH, y: ((1 - y / w) / 2) * HEIGHT });
      const corner = (cx, cy) => pixel(billboardClip(clip, [cx * width + offsetX, cy * height + offsetY],
        { width: WIDTH, height: HEIGHT }));
      const centre = pixel(clip);
      const top = corner(0.5, 0.5);
      const bottom = corner(-0.5, -0.5);
      return { width: top.x - bottom.x, height: bottom.y - top.y, below: (top.y + bottom.y) / 2 - centre.y };
    };
    // Straight down (pitch 0) and pitched 60° from the south, at the same distance.
    const flat = plateOn(viewOf({ from: [at.x, at.y - 1, at.z + 2_000], target: [at.x, at.y, at.z] }));
    const pitched = plateOn(viewOf({ from: [at.x, at.y - 2_000 * Math.sin(Math.PI / 3), 2_000 * Math.cos(Math.PI / 3)],
      target: [at.x, at.y, at.z] }));
    for (const plate of [flat, pitched]) {
      expect(plate.width).toBeCloseTo(width, 6);
      expect(plate.height).toBeCloseTo(height, 6);
      // Below its aircraft by its offset (y up in the plan, down on screen).
      expect(plate.below).toBeCloseTo(-offsetY, 6);
    }
  });

  it('without a 2D canvas for the atlas it says so once and keeps drawing its models', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { layer, onSpritesFailedChange, answer, createRenderer } = spriteWorld({ createCanvas: () => null });
    const items = [aircraft('f:p:a', { bearing: 10, metres: 300 })];
    answer({ revision: 1, plan: planOf(items), sprites: planSprites(items, { originLngLat: ARP }) });
    layer.render(fakeContext('gl'), viewOf().input);
    expect(onSpritesFailedChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(layer.stats()).toMatchObject({ instances: 2, sprites: 0, spritesFailed: true, failed: false });
    answer({ revision: 2, plan: planOf(items), sprites: planSprites(items, { originLngLat: ARP }) });
    layer.render(fakeContext('gl'), viewOf().input);
    expect(onSpritesFailedChange).toHaveBeenCalledTimes(1);
    expect(createRenderer.mock.results[0].value.calls.filter(call => call === 'render').length).toBeGreaterThan(0);
  });
});

// Modelos 3D v2 (PR 2): the models under Neutral tone mapping, and what keeps its exact colour out of it.
describe("the 3D aircraft layer's tone mapping (Modelos 3D v2)", () => {
  const materialsIn = scene => {
    const found = new Set();
    scene.traverse(node => {
      if (node.material) found.add(node.material);
    });
    return [...found];
  };

  it('tone maps with Neutral at an exposure of 1, and keeps out of it what must keep its colour', () => {
    const { createRenderer, made } = fakeRenderers();
    const [lon, lat] = destinationPoint(ARP, 90, 400);
    const detail = Object.freeze({ id: 'f:p:followed', key: 'B738|cmp|HP-1', spec: AIRCRAFT_TYPES.B738, code: 'B738',
      livery: LIVERIES.CMP, registration: 'HP-1', lon, lat, headingDeg: 0, heightM: 0, pitchDeg: 0, bankDeg: 0,
      gearDown: true, lights: { beacon: true, nav: true, strobes: true }, gsMs: 0, onStand: false });
    const plan = planOf([...GROUND, aircraft('f:p:air', { bearing: 40, metres: 2_000, onGround: false, altM: 300 })]);
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer, createCanvas: () => null,
      getInstances: () => ({ revision: 1, plan, detail }) });
    const gl = fakeContext('gl');
    layer.onAdd(fakeMap(), gl);
    // Set where the renderer is made, before any program compiles (the tone mapping is part of their keys).
    expect(made[0].toneMapping).toBe(THREE_PARTS.NeutralToneMapping);
    expect(made[0].toneMappingExposure).toBe(1);
    const scenes = [];
    made[0].render = scene => scenes.push(scene);
    layer.render(gl, viewOf().input);
    expect(scenes).toHaveLength(2);
    const [main, detailScene] = scenes;
    // The far procedural models keep their Lambert program and their colours, the drop lines and contact shadows theirs.
    const far = materialsIn(main);
    expect(far.map(material => material.type)).toEqual(expect.arrayContaining(['MeshLambertMaterial',
      'LineBasicMaterial', 'MeshBasicMaterial']));
    for (const material of far) expect(material.toneMapped, material.type).toBe(false);
    // Nor the procedural detailed aircraft (a type without a model, or one whose model still loads): its lights, their
    // halos and its shadows keep their colours, and its PBR parts, which reflect no sky, their look of before.
    const near = materialsIn(detailScene);
    expect(near.filter(material => material.isMeshStandardMaterial).length).toBeGreaterThanOrEqual(3);
    expect(near.filter(material => material.isMeshBasicMaterial).length).toBeGreaterThanOrEqual(3);
    for (const material of near) expect(material.toneMapped, `${material.type} ${material.name}`).toBe(false);
  });
});

// Modelos 3D v2 (PR 2): the shadows cast along the sun.
describe("the 3D aircraft layer's cast shadows (Modelos 3D v2)", () => {
  const toward = ({ azimuthDeg, elevationDeg }) => {
    const a = (azimuthDeg * Math.PI) / 180;
    const e = (elevationDeg * Math.PI) / 180;
    return [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)];
  };
  // The shadows a mesh should hold: each aircraft's matrix as drawn, cast with `shadow` (none above fadeM).
  const castOf = (shadow, aircraftMatrices, count) => {
    const out = new Float32Array(16 * count);
    for (let index = 0; index < count; index += 1) trafficShadowPose(shadow, aircraftMatrices, out, 16 * index, 16 * index);
    return Array.from(out);
  };

  it("casts the traffic's shadows along the sun, again when the sun moves, and straight down at night", () => {
    const { createRenderer, made } = fakeRenderers();
    const climbing = aircraft('f:p:climb', { bearing: 60, metres: 900, onGround: false, altM: 120, trackDeg: 70 });
    // Higher than SUN_SHADOW.fadeM: no shadow, by day or by night (from a 15° sun it would fall 3.7 km away).
    const high = aircraft('f:p:high', { bearing: 200, metres: 1200, onGround: false, altM: 1000, trackDeg: 20 });
    const state = { revision: 1, plan: planOf([...GROUND, climbing, high]) };
    let sun = { azimuthDeg: 135, elevationDeg: 40 };
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer,
      getSun: () => sun, getInstances: () => state });
    const gl = fakeContext('gl');
    const { input } = viewOf();
    layer.onAdd(fakeMap(), gl);
    layer.render(gl, input);
    const a320 = meshOf(made[0].scene, 'A320');
    const entry = state.plan.get('A320');
    const n = entry.aircraftCount;
    expect(n).toBe(4);
    const shadowsOf = () => Array.from(a320.instanceMatrix.array.slice(16 * n, 32 * n));
    const highIndex = entry.ids.indexOf('f:p:high');
    expect(entry.matrices[16 * highIndex + 14]).toBeGreaterThan(SUN_SHADOW.fadeM);
    const highShadow = () => shadowsOf().slice(16 * highIndex, 16 * highIndex + 16);
    // The aircraft as planned; their shadows their whole poses cast toward the north-west, away from a south-east sun.
    expect(Array.from(a320.instanceMatrix.array.slice(0, 16 * n))).toEqual(Array.from(entry.matrices.slice(0, 16 * n)));
    expect(shadowsOf()).toEqual(castOf(sunShadowMatrix(toward(sun)), entry.matrices, n));
    const index = entry.ids.indexOf('f:p:climb');
    const [x, y] = [entry.matrices[16 * index + 12], entry.matrices[16 * index + 13]];
    const height = entry.matrices[16 * index + 14];
    const [sx, sy, sz] = shadowsOf().slice(16 * index + 12, 16 * index + 15);
    expect(Math.hypot(sx - x, sy - y)).toBeCloseTo((height - 0.05) / Math.tan((40 * Math.PI) / 180), 2);
    expect(sx).toBeLessThan(x);
    expect(sy).toBeGreaterThan(y);
    expect(sz).toBeCloseTo(0.05, 6);
    expect(layer.stats().castShadows).toEqual({ elevationDeg: 40 });
    expect(highShadow()).toEqual(new Array(16).fill(0));

    // The sun moves: the shadows are cast again with no new plan.
    sun = { azimuthDeg: 250, elevationDeg: 8 };
    layer.render(gl, input);
    expect(shadowsOf()).toEqual(castOf(sunShadowMatrix(toward(sun)), entry.matrices, n));
    expect(highShadow()).toEqual(new Array(16).fill(0));
    // A sun under 15° casts from 15°.
    expect(layer.stats().castShadows).toEqual({ elevationDeg: SUN_SHADOW.minElevationDeg });

    // At night they fall straight down, as the plan has them.
    sun = { azimuthDeg: 300, elevationDeg: -20 };
    layer.render(gl, input);
    expect(shadowsOf()).toEqual(Array.from(entry.matrices.slice(16 * n, 32 * n)));
    expect(highShadow()).toEqual(new Array(16).fill(0));
    expect(layer.stats().castShadows).toEqual({ elevationDeg: null });
  });

  // three's normal of an instance (defaultnormal_vertex: each column's squared length divides, then the matrix turns),
  // and the one the patched shader gives (SHADOW_NORMAL_VERTEX: a shadow's is up).
  const threeNormal = (m, n) => {
    const columns = [0, 4, 8].map(at => new Vector3(m[at], m[at + 1], m[at + 2]));
    const scaled = n.map((value, axis) => value / columns[axis].lengthSq());
    return columns.reduce((sum, column, axis) => sum.addScaledVector(column, scaled[axis]), new Vector3()).normalize();
  };
  const patchedNormal = (m, n) => (isShadowInstance(m) ? new Vector3(0, 0, 1) : threeNormal(m, n));
  // Lambert's irradiance (three's hemisphere and directional lights), the sum of its channels.
  const irradiance = (lighting, normal) => {
    const { hemisphere, directional } = lighting;
    const share = 0.5 * normal.z + 0.5;
    const sun = Math.max(0, normal.dot(new Vector3(...directional.direction)));
    return [0, 1, 2].reduce((sum, channel) => sum + hemisphere.intensity * (hemisphere.groundColor[channel]
      + (hemisphere.skyColor[channel] - hemisphere.groundColor[channel]) * share)
      + directional.intensity * directional.color[channel] * sun, 0);
  };

  it("lights the traffic's cast shadows as the flat vertical shadow of before, under a low sun and a high one", () => {
    const pose = poseMatrix({ x: 40, y: -30, z: 0, headingDeg: 70, pitchDeg: 4, bankDeg: -6, pivotY: -2, pivotZ: 2,
      scale: 2.5 });
    // Only aircraft are aircraft: whatever their attitude or scale. Every shadow is a shadow.
    expect(SUN_SHADOW.depthShare).toBeLessThan(SHADOW_INSTANCE_UP_SHARE / 5);
    expect(isShadowInstance(pose)).toBe(false);
    expect(isShadowInstance(poseMatrix({ headingDeg: 200, pitchDeg: 25, bankDeg: 45, scale: 0.3 }))).toBe(false);
    expect(isShadowInstance(sunShadowPose(sunShadowMatrix(null), pose))).toBe(true);
    // The vertical shadow of before under an aircraft on the ground (level): three flattened its normals up.
    const level = poseMatrix({ x: 40, y: -30, headingDeg: 70, scale: 2.5 });
    const vertical = sunShadowPose(sunShadowMatrix(null), level);
    expect(isShadowInstance(vertical)).toBe(true);
    // The faces a shadow shows from above (the fuselage's back, the wings' tops), and the faces the shear turned.
    const normals = [[0, 0, 1], [0.6, 0, 0.8], [-0.6, 0.3, 0.74], [0, -0.85, 0.53], [0.7, 0.7, 0.14], [-1, 0, 0]]
      .map(n => new Vector3(...n).normalize().toArray());
    for (const elevationDeg of [15, 70]) {
      const sun = { azimuthDeg: 135, elevationDeg };
      const lighting = sceneLighting(sun);
      const before = irradiance(lighting, threeNormal(vertical, [0, 0, 1]));
      expect(threeNormal(vertical, [0, 0, 1]).z).toBeCloseTo(1, 6);
      for (const source of [level, pose]) {
        const cast = sunShadowPose(sunShadowMatrix(toward(sun)), source);
        expect(isShadowInstance(cast), `${elevationDeg}°`).toBe(true);
        for (const n of normals) {
          // Every face of the cast shadow takes the light of the vertical shadow's (up, as three flattened it).
          expect(irradiance(lighting, patchedNormal(cast, n)), `${elevationDeg}° ${n}`).toBeCloseTo(before, 9);
          if (n[2] >= 0.5 && source === level) {
            expect(Math.abs(irradiance(lighting, threeNormal(vertical, n)) - before) / before).toBeLessThan(0.03);
          }
        }
      }
      // What three alone did: the shear turned some faces away from the light (darker) and some toward it.
      const cast = sunShadowPose(sunShadowMatrix(toward(sun)), level);
      const sheared = normals.map(n => irradiance(lighting, threeNormal(cast, n)));
      expect(Math.min(...sheared), `${elevationDeg}°`).toBeLessThan(0.8 * before);
    }
    // The aircraft keep three's normals.
    const n = new Vector3(0.6, 0, 0.8).toArray();
    expect(patchedNormal(pose, n).toArray()).toEqual(threeNormal(pose, n).toArray());
  });

  it('casts the shadows from the models as drawn at a far zoom (minModelPx)', () => {
    const { createRenderer, made } = fakeRenderers();
    const state = { revision: 1, plan: planOf(GROUND) };
    const sun = { azimuthDeg: 200, elevationDeg: 55 };
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer, minModelPx: 60,
      getSun: () => sun, getInstances: () => state });
    const gl = fakeContext('gl');
    const map = fakeMap();
    map.getZoom = () => 11;
    layer.onAdd(map, gl);
    layer.render(gl, viewOf().input);
    const a320 = meshOf(made[0].scene, 'A320');
    const n = state.plan.get('A320').aircraftCount;
    const drawn = a320.instanceMatrix.array;
    // Grown by the floor: the aircraft are larger than planned, and their shadows are theirs.
    expect(Math.hypot(drawn[0], drawn[1], drawn[2])).toBeGreaterThan(1);
    expect(Array.from(drawn.slice(16 * n, 32 * n))).toEqual(castOf(sunShadowMatrix(toward(sun)), drawn, n));
  });

  it("draws the detailed aircraft's shadow in layers along the sun, two passes each, lighter as it climbs", () => {
    const { createRenderer, made } = fakeRenderers();
    const buildDetail = () => ({ object: new THREE_PARTS.Group(), pivot: { y: -2, z: 2 }, textured: false,
      setState: vi.fn(), dispose: vi.fn(), refreshLogo: () => false });
    const [lon, lat] = destinationPoint(ARP, 90, 400);
    let detail = Object.freeze({ id: 'f:p:followed', key: 'A320|cmp|', spec: AIRCRAFT_TYPES.A320, code: 'A320',
      livery: { id: 'cmp' }, registration: null, lon, lat, headingDeg: 30, heightM: 0, pitchDeg: 0, bankDeg: 0,
      gearDown: true, lights: {}, gsMs: 0, onStand: false });
    const sun = { azimuthDeg: 120, elevationDeg: 35 };
    const layer = createAircraft3dLayer({ three: THREE_PARTS, originLngLat: ARP, createRenderer, buildDetail,
      getSun: () => sun, getInstances: () => ({ revision: 1, plan: new Map(), detail }) });
    const gl = fakeContext('gl');
    const view = viewOf();
    layer.onAdd(fakeMap(), gl);
    layer.render(gl, view.input);
    const detailScene = made[0].scene;
    const depths = detailScene.children.filter(child => child.name === 'detail-shadow-depth');
    const colours = detailScene.children.filter(child => child.name === 'detail-shadow');
    expect([depths.length, colours.length]).toEqual([SHADOW_LAYERS, SHADOW_LAYERS]);
    const [depth] = depths;
    const [colour] = colours;
    const model = detailScene.children.find(child => child.isGroup);
    // One geometry, two passes: depth only first, then colour where that depth is, never written again.
    expect(depth.geometry).toBe(colour.geometry);
    // Each layer's depth after the colour of the layer before, all of them transparent: three draws every opaque object
    // first, and the depths together would leave only the top layer to be seen.
    const order = depths.flatMap((mesh, layerAt) => [mesh.renderOrder, colours[layerAt].renderOrder]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
    expect(depth.material.colorWrite).toBe(false);
    expect(depth.material.depthWrite).toBe(true);
    expect(depth.material.transparent).toBe(true);
    expect(colour.material.depthFunc).toBe(THREE_PARTS.EqualDepth);
    expect(colour.material.depthWrite).toBe(false);
    expect(colour.material.transparent).toBe(true);
    expect(colour.material.toneMapped).toBe(false);
    // The contact shadow draws before the depth pass.
    expect(detailScene.children.find(child => child.name === 'contact-shadows').renderOrder).toBeLessThan(-3);
    // Both passes the model's whole pose cast along the sun.
    const castAt = layerAt => Array.from(sunShadowPose(penumbraMatrices(toward(sun))[layerAt], model.matrix.elements));
    const expected = castAt(0);
    expect(colours.at(-1).matrix.elements).toEqual(castAt(SHADOW_LAYERS - 1).map(value => expect.closeTo(value, 4)));
    expect(colour.matrix.elements).toEqual(expected.map(value => expect.closeTo(value, 5)));
    expect(depth.matrix.elements).toEqual(colour.matrix.elements);
    // All the layers together darken as one veil of DETAIL_SHADOW.opacity.
    expect(1 - (1 - colour.material.opacity) ** SHADOW_LAYERS).toBeCloseTo(DETAIL_SHADOW.opacity, 6);
    expect([depth.visible, colour.visible]).toEqual([true, true]);

    // Climbing, banked: the shadow follows the pose every frame and lightens.
    detail = { ...detail, heightM: 150, bankDeg: 20, pitchDeg: 8 };
    layer.render(gl, view.input);
    const banked = castAt(0);
    expect(colour.matrix.elements).toEqual(banked.map(value => expect.closeTo(value, 4)));
    expect(colour.matrix.elements[14]).toBeCloseTo(0.05, 6);
    expect(1 - (1 - colour.material.opacity) ** SHADOW_LAYERS).toBeCloseTo(DETAIL_SHADOW.opacity * sunShadowStrength(150), 6);
    expect(sunShadowStrength(150)).toBeLessThan(1);

    // The governor's switch takes both passes away.
    layer.setQuality({ shadows: false });
    layer.render(gl, view.input);
    expect([depth.visible, colour.visible]).toEqual([false, false]);
    expect(layer.stats().detail.drawCalls).toBe(0);
  });
});
