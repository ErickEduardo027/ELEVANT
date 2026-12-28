import { createRef } from 'react';
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedFakeMapLibre } from '../../../../tests/fakeMapLibre';
import { OCC_PALETTES } from '../../occ-ui/occPalette';
import { ThemeProvider, useTheme } from '../../shell/useTheme';
import { linearRgb } from '../aircraft/instancePlan';
import { destinationPoint, haversineM } from '../airport/geo';
import {
  createAirPicture, createDemoBlock, createDemoFlights, createEstimates, createMapFlights, TRAFFIC_FLIGHT_KEY, TRAFFIC_NOON,
  TRAFFIC_SOURCE,
} from '../testing/trafficFixtures';
import { createMotionStore } from '../traffic/motionStore';
import { buildSituation, toFlightsModel, toPictureModel } from '../traffic/situationModel';
import MapDock from '../ui/MapDock';
import MapPresetSwitcher from '../ui/MapPresetSwitcher';
import { globeProjection } from '../style/occStyle';
import { MODE_3D_STORAGE_KEY } from './aircraft3d';
import { PUJ_ARP } from './cameraPresets';
import { createRenderClock } from './frameLoop';
import OccMap from './OccMap';
import { useOccMap } from './OccMapContext';

// The 3D aircraft wired into OccMap (PR M7), on the fake MapLibre and the real 3D layer with an injected renderer:
// three's scene and raycaster need no WebGL, its renderer does. The chunk is the real one, handed over by a mocked
// loader, so no test reaches the network or a GPU.
// The follow camera as it is, watched (PR M2): what it frames each frame.
const followCameraSpy = vi.hoisted(() => ({ fn: null }));
vi.mock('../kinematics/followCamera', async original => {
  const actual = await original();
  followCameraSpy.fn = vi.fn(actual.followCamera);
  return { ...actual, followCamera: (...args) => followCameraSpy.fn(...args) };
});
vi.mock('maplibre-gl', async () => (await import('../../../../tests/fakeMapLibre.js')).sharedFakeMapLibre().module);

const hoisted = vi.hoisted(() => ({ layers: [], renderers: [], failRenderer: false, failLoad: false, createCanvas: null }));
vi.mock('../aircraft/loadAircraft3d', async () => {
  const chunk = await import('../aircraft/aircraft3dChunk');
  const renderer = () => {
    if (hoisted.failRenderer) throw new Error('No WebGL2 here.');
    const made = { autoClear: true, resetState: vi.fn(), setViewport: vi.fn(), render: vi.fn(), dispose: vi.fn() };
    hoisted.renderers.push(made);
    return made;
  };
  return {
    loadAircraft3d: vi.fn(() => (hoisted.failLoad ? Promise.reject(new Error('chunk')) : Promise.resolve({
      three: chunk.THREE_PARTS, buildAircraftGeometry: chunk.buildAircraftGeometry, sceneLighting: chunk.sceneLighting,
      AIRCRAFT_3D_LAYER_ID: chunk.AIRCRAFT_3D_LAYER_ID,
      createAircraft3dLayer: options => {
        const layer = chunk.createAircraft3dLayer({ ...options, createRenderer: renderer,
          ...(hoisted.createCanvas ? { createCanvas: hoisted.createCanvas } : {}) });
        hoisted.layers.push({ layer, options });
        return layer;
      },
    }))),
  };
});

const fake = sharedFakeMapLibre();
// A canvas whose 2D context draws nothing (jsdom has none): the atlas of the animated traffic (PR M2) is built on it.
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
const PAGE = '/admin-occ/console?stationId=s-1';
const LAYER_ID = 'occ-aircraft-3d';

function noonTraffic() {
  const picture = toPictureModel(createAirPicture());
  const situation = buildSituation({ picture, flights: toFlightsModel(createMapFlights()), nowMs: Date.parse(TRAFFIC_NOON),
    estimates: createEstimates() });
  // The picture's aircraft are all far from the field or other traffic on the ground (2D only): two more are close in,
  // an AVIAM arrival taxiing on the apron and another aircraft on short final at 300 m.
  const arrival = situation.aircraft.find(item => item.kind === 'aviam');
  const overflight = situation.aircraft.find(item => item.kind === 'other' && item.onGround !== true);
  const [taxiLng, taxiLat] = destinationPoint(PUJ_ARP, 200, 500);
  const [finalLng, finalLat] = destinationPoint(PUJ_ARP, 260, 4_000);
  const near = [
    { ...arrival, id: 'f:near-1', flightKey: 'near-1', lon: taxiLng, lat: taxiLat, onGround: true, altM: 0, gsMs: 7,
      trackDeg: 80, typeIcao: 'A320', quality: 'live' },
    { ...overflight, id: 'h:abc123', hex: 'abc123', lon: finalLng, lat: finalLat, onGround: false, altM: 300, trackDeg: 80,
      typeIcao: 'B738' },
  ];
  return { aircraft: [...situation.aircraft, ...near], trails: null, route: null, source: TRAFFIC_SOURCE };
}

const loadStyle = map => act(() => fake.state.emit(map, 'style.load'));
// The chunk resolves on a microtask; the layer is added once the style is there.
const settle = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});
const press = (target, key) => {
  const event = createEvent.keyDown(target, { key });
  fireEvent(target, event);
  return event;
};
const trafficProperties = map => {
  const byId = new Map();
  for (const call of map.getSource('occ-traffic').updateDataCalls) {
    for (const feature of call.add ?? []) byId.set(feature.properties.id, { ...feature.properties });
    for (const change of call.update ?? []) {
      const properties = byId.get(change.id);
      for (const { key, value } of change.addOrUpdateProperties ?? []) properties[key] = value;
    }
  }
  return byId;
};
// HOTFIX-3D: the 2D symbols give way only to what the layer really drew (aircraft3dLayer.js: drawnNow). One frame of
// the last layer, and the microtask after it, where the map writes its traffic again.
const drawLayer = async () => {
  hoisted.layers.at(-1).layer.render({ drawingBufferWidth: 200, drawingBufferHeight: 100 },
    { defaultProjectionData: { mainMatrix: Float64Array.from({ length: 16 }, (_, index) => (index % 5 === 0 ? 1 : 0)) } });
  await settle();
};
const plannedIds = () => {
  const { plan } = hoisted.layers.at(-1).options.getInstances();
  return [...plan.values()].flatMap(entry => entry.ids.filter(id => id !== null)).sort();
};

function renderConsole(props = {}) {
  const ref = createRef();
  const view = render(
    <OccMap ref={ref} defaultView="ramp" traffic={noonTraffic()} mapOptions={{ fadeDuration: 0 }} {...props}>
      <MapDock><MapPresetSwitcher /></MapDock>
    </OccMap>,
  );
  const map = fake.state.liveMaps().at(-1);
  return { ...view, ref, map, root: screen.getByTestId('occ-map') };
}

beforeEach(() => {
  fake.state.reset();
  hoisted.layers.length = 0;
  hoisted.renderers.length = 0;
  hoisted.failRenderer = false;
  hoisted.failLoad = false;
  hoisted.createCanvas = null;
  window.localStorage.clear();
  window.history.replaceState({}, '', PAGE);
  // A browser that draws WebGL2 (jsdom does not): the 3D is on by default there.
  vi.stubGlobal('WebGL2RenderingContext', function WebGL2RenderingContext() {});
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.classList.remove('dark');
  window.history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('OccMap 3D aircraft (PR M7)', () => {
  it('opens in 3D in Rampa by default, D and the dock switch it, and the choice is remembered', async () => {
    const { map, root, unmount } = renderConsole();
    loadStyle(map);
    // Contracts 2.3: pitch 55 and bearing −17 in Rampa.
    expect(map.getPitch()).toBe(55);
    expect(map.getBearing()).toBe(-17);
    const toggle = screen.getByRole('button', { name: '3D' });
    expect(toggle).toHaveAttribute('data-testid', 'map-3d-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveAttribute('aria-keyshortcuts', 'D');
    expect(press(root, 'd').defaultPrevented).toBe(true);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(window.localStorage.getItem(MODE_3D_STORAGE_KEY)).toBe('2d');
    expect(root).toHaveAttribute('data-occ-3d', 'off');
    unmount();

    // Another visit opens in 2D, as left; the dock's 3D button brings it back.
    const again = renderConsole();
    loadStyle(again.map);
    expect(again.map.getPitch()).toBe(0);
    act(() => screen.getByRole('button', { name: '3D' }).click());
    expect(window.localStorage.getItem(MODE_3D_STORAGE_KEY)).toBe('3d');
    // Aeródromo tilts to 40.
    act(() => press(again.root, '3'));
    expect(again.map.getPitch()).toBe(40);
  });

  it('a page that sets the mode keeps it: no control without onPitchModeChange, its callback with one', () => {
    const { root } = renderConsole({ pitchMode: '2d' });
    expect(screen.queryByTestId('map-3d-toggle')).toBeNull();
    expect(press(root, 'd').defaultPrevented).toBe(false);
    cleanup();
    const change = vi.fn();
    const controlled = renderConsole({ pitchMode: '2d', onPitchModeChange: change });
    press(controlled.root, 'd');
    expect(change).toHaveBeenCalledWith('3d');
    expect(window.localStorage.getItem(MODE_3D_STORAGE_KEY)).toBeNull();
  });

  it('loads the layer at the 3D threshold into the models slot, fed by the same writes as the 2D, which give way', async () => {
    const { map, root, ref } = renderConsole();
    loadStyle(map);
    await settle();
    const ids = map.layerIds();
    expect(ids).toContain(LAYER_ID);
    expect(ids.indexOf(LAYER_ID)).toBeGreaterThan(ids.indexOf('slot-models'));
    expect(ids.indexOf(LAYER_ID)).toBeLessThan(ids.indexOf('slot-standLabels'));
    expect(root).toHaveAttribute('data-occ-3d', 'ready');
    expect(hoisted.renderers).toHaveLength(1);
    // The layer's plan holds the aircraft near the airfield the write drew; exactly those leave their 2D silhouette.
    // A write after the layer arrived carries the flags.
    act(() => map.jumpTo({ zoom: map.getZoom() + 0.01 }));
    // Until the layer drew them, they keep their 2D silhouette (HOTFIX-3D).
    expect([...trafficProperties(map).values()].some(feature => feature.model3d)).toBe(false);
    await drawLayer();
    act(() => map.jumpTo({ zoom: map.getZoom() + 0.01 }));
    const planned = plannedIds();
    // h:f0a004 is on the ground (28 December 2026: in 3D on every map).
    expect(planned).toEqual(['f:near-1', 'h:abc123', 'h:f0a004']);
    const properties = trafficProperties(map);
    for (const [id, feature] of properties) expect(feature.model3d, id).toBe(planned.includes(id));
    // Its origin is the ARP and its light the sun at the traffic's instant.
    expect(hoisted.layers[0].options.originLngLat).toEqual([-68.36345, 18.56732].map(value => expect.closeTo(value, 2)));
    expect(ref.current.aircraft3d()).toMatchObject({ enabled: true, status: 'ready', stats: { failed: false } });

    // Out to the approach: below the threshold the plan is empty and every 2D silhouette is back.
    act(() => ref.current.jumpTo({ zoom: 11 }));
    expect(plannedIds()).toEqual([]);
    expect([...trafficProperties(map).values()].some(feature => feature.model3d)).toBe(false);
  });

  it('a 3D pick comes first and is translated to the map selection; nothing under it falls back to the 2D pick', async () => {
    const onSelect = vi.fn();
    const { map } = renderConsole({ onSelect });
    loadStyle(map);
    await settle();
    const layer = map.layers.find(item => item.id === LAYER_ID);
    const flightKey = 'p:5b000000-0000-4000-8000-000000000161';
    vi.spyOn(layer, 'pick').mockReturnValue({ kind: 'aircraft', id: `f:${flightKey}` });
    fake.state.setRenderedFeatures(map, () => []);
    fake.state.emit(map, 'click', { point: { x: 300, y: 200 }, lngLat: { lng: -68.36, lat: 18.56 } });
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'flight', id: flightKey });
    layer.pick.mockReturnValue({ kind: 'aircraft', id: 'h:abc123' });
    fake.state.emit(map, 'click', { point: { x: 300, y: 200 }, lngLat: { lng: -68.36, lat: 18.56 } });
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'aircraft', id: 'abc123' });
    layer.pick.mockReturnValue({ kind: 'aircraft', id: 's:A6' });
    fake.state.emit(map, 'click', { point: { x: 300, y: 200 }, lngLat: { lng: -68.36, lat: 18.56 } });
    expect(onSelect).toHaveBeenLastCalledWith({ kind: 'stand', id: 'A6' });
    // Nothing in 3D under the pointer: the 2D pick (a stand polygon here) stands.
    layer.pick.mockReturnValue(null);
    const stand = { layer: { id: 'occ-stands-fill' }, id: 'B1', properties: { code: 'B1' } };
    fake.state.setRenderedFeatures(map, () => [stand]);
    fake.state.emit(map, 'click', { point: { x: 300, y: 200 }, lngLat: { lng: -68.36, lat: 18.56 } });
    expect(layer.pick).toHaveBeenCalledTimes(4);
  });

  it('falls back to 2D with its notice when the layer cannot draw or the chunk fails', async () => {
    hoisted.failRenderer = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { map, root } = renderConsole();
    loadStyle(map);
    await settle();
    expect(root).toHaveAttribute('data-occ-3d', 'failed');
    expect(screen.getByRole('status')).toHaveTextContent('No pudimos mostrar los aviones en 3D; los mostramos en 2D.');
    act(() => map.jumpTo({ zoom: map.getZoom() + 0.01 }));
    expect([...trafficProperties(map).values()].some(feature => feature.model3d)).toBe(false);
    expect(warn).toHaveBeenCalled();
    cleanup();

    hoisted.failRenderer = false;
    hoisted.failLoad = true;
    const failed = renderConsole();
    loadStyle(failed.map);
    await settle();
    expect(failed.root).toHaveAttribute('data-occ-3d', 'failed');
    expect(failed.map.layerIds()).not.toContain(LAYER_ID);
  });

  it('a lost context removes the layer as MapLibre 6.16 does and the restored style adds it again on a new renderer', async () => {
    const { map, root } = renderConsole();
    loadStyle(map);
    await settle();
    const first = hoisted.renderers[0];
    act(() => fake.state.loseContext(map));
    expect(first.dispose).toHaveBeenCalled();
    act(() => fake.state.restoreContext(map));
    loadStyle(map);
    expect(map.layerIds()).toContain(LAYER_ID);
    expect(hoisted.renderers).toHaveLength(2);
    expect(root).toHaveAttribute('data-occ-3d', 'ready');
  });

  it('the governor\'s pause says so and «Volver a 3D» brings it back', async () => {
    const { map, ref, root } = renderConsole();
    loadStyle(map);
    await settle();
    act(() => ref.current.aircraft3d().pause());
    expect(root).toHaveAttribute('data-occ-3d', 'paused');
    expect(map.layerIds()).not.toContain(LAYER_ID);
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('Pausamos la vista 3D para que el mapa siga fluido.');
    act(() => within(notice).getByRole('button', { name: 'Volver a 3D' }).click());
    expect(root).toHaveAttribute('data-occ-3d', 'ready');
    expect(map.layerIds()).toContain(LAYER_ID);
  });

  it('survives the theme change: the new map gets its own layer, in the theme\'s colours, and the old one is disposed', async () => {
    function ThemeButton() {
      const { toggleTheme } = useTheme();
      return <button type="button" onClick={toggleTheme}>tema</button>;
    }
    window.localStorage.setItem('elevant-theme', 'dark');
    render(<ThemeProvider><ThemeButton /><OccMap defaultView="ramp" traffic={noonTraffic()} /></ThemeProvider>);
    const dark = fake.state.liveMaps().at(-1);
    loadStyle(dark);
    await settle();
    expect(dark.layerIds()).toContain(LAYER_ID);
    act(() => screen.getByRole('button', { name: 'tema' }).click());
    const light = fake.state.liveMaps().at(-1);
    expect(light).not.toBe(dark);
    expect(hoisted.renderers[0].dispose).toHaveBeenCalled();
    loadStyle(light);
    await settle();
    expect(light.layerIds()).toContain(LAYER_ID);
    expect(hoisted.layers).toHaveLength(2);
    // Contracts 2.4: the chosen aircraft in the theme's cyan.
    act(() => light.jumpTo({ zoom: light.getZoom() + 0.01 }));
    const { plan } = hoisted.layers[1].options.getInstances();
    const colours = [...plan.values()].flatMap(entry => [...entry.colors]);
    const lightAviam = linearRgb(OCC_PALETTES.light['--occ-panel']);
    expect(colours.some((value, index) => index % 3 === 0 && Math.abs(value - lightAviam[0]) < 1e-6)).toBe(true);
  });
});

// PR M2: the traffic of a motion store, animated by the layer every frame from the keyframes of the writes.
describe('OccMap animated traffic (PR M2)', () => {
  const NOON = Date.parse(TRAFFIC_NOON);
  const DEMO_ID = `f:${TRAFFIC_FLIGHT_KEY.demoArrival}`;

  // The demo flight on final at noon and nothing else, on a render clock whose server time the test moves.
  function demoTraffic() {
    const server = { at: NOON, now() { return this.at; } };
    const clock = createRenderClock({ clock: server });
    const motion = createMotionStore({ clock });
    const block = createDemoBlock({ appearAt: NOON - 240_000 });
    const response = createDemoFlights(block);
    const flights = { ...response, flights: response.flights.filter(row => row.isDemo) };
    const picture = toPictureModel(createAirPicture({ status: 'Disabled' }));
    const flightsModel = toFlightsModel(flights);
    motion.ingest({ picture, flights: flightsModel });
    const situation = buildSituation({ picture, flights: flightsModel, nowMs: NOON, estimates: motion.estimatesAt(NOON),
      estimatesChangeAt: motion.nextChangeAt(NOON) });
    return { server, traffic: { aircraft: situation.aircraft, trails: null, route: null, source: TRAFFIC_SOURCE, motion } };
  }

  // Animation frames the test runs by hand.
  function controlledFrames() {
    const frames = new Map();
    let next = 1;
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(callback => {
      const handle = next++;
      frames.set(handle, callback);
      return handle;
    });
    vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(handle => { frames.delete(handle); });
    return {
      pending: () => frames.size,
      run: () => {
        const due = [...frames.values()];
        frames.clear();
        act(() => due.forEach(callback => callback(0)));
        return due.length;
      },
    };
  }

  const repaints = map => map.calls.filter(call => call.method === 'triggerRepaint').length;
  const spriteXY = (sprites, id) => {
    const index = sprites.ids.indexOf(id);
    return index < 0 ? null : [sprites.matrices[16 * index + 12], sprites.matrices[16 * index + 13]];
  };
  const renderOnce = layer => layer.render({ drawingBufferWidth: 200, drawingBufferHeight: 100 },
    { defaultProjectionData: { mainMatrix: Float64Array.from({ length: 16 }, (_, index) => (index % 5 === 0 ? 1 : 0)) } });

  it('draws every aircraft in the layer between the writes, repaints only while one moves, and hides its icons', async () => {
    hoisted.createCanvas = fakeCanvas;
    vi.stubGlobal('Path2D', class Path2D {});
    window.localStorage.setItem(MODE_3D_STORAGE_KEY, '2d');
    const frames = controlledFrames();
    const { server, traffic } = demoTraffic();
    render(<OccMap defaultView="approach" traffic={traffic} mapOptions={{ fadeDuration: 0 }} />);
    const map = fake.state.liveMaps().at(-1);
    loadStyle(map);
    await settle();
    // 2D, and the 3D chunk loaded for the animation: the layer is on the map.
    expect(map.layerIds()).toContain(LAYER_ID);
    server.at += 500;
    frames.run();
    // Until the layer drew a whole animated frame, the GeoJSON icon stays (HOTFIX-3D).
    expect(trafficProperties(map).get(DEMO_ID)).toMatchObject({ model3d: false, animated: false });
    await drawLayer();
    server.at += 100;
    frames.run();
    const feature = trafficProperties(map).get(DEMO_ID);
    // Its icon, its dashed ring, its «Demo» plate and its tag are the layer's now (the GeoJSON ones are the fallback).
    expect(feature).toMatchObject({ model3d: true, animated: true, demo: true });
    const { getInstances } = hoisted.layers.at(-1).options;
    const first = getInstances();
    expect(first.plan.size).toBe(0);
    expect(spriteXY(first.sprites, DEMO_ID)).not.toBeNull();
    // The plate travels with it.
    expect([...first.sprites.ids].filter(id => id === null).length).toBeGreaterThan(0);
    // So does its tag: the layer anchors it where the frame draws the aircraft, with the words of the write.
    const tagOf = answer => answer.labels.tags.find(tag => tag.id === DEMO_ID) ?? null;
    expect(tagOf(first)?.tag).toMatchObject({ aviam: true, dir: 'arr' });
    expect(tagOf(first).x).toBeCloseTo(spriteXY(first.sprites, DEMO_ID)[0], 3);
    expect(tagOf(first).y).toBeCloseTo(spriteXY(first.sprites, DEMO_ID)[1], 3);

    // Every frame while it moves repaints the map once and draws it further along, without a write in between.
    const writes = map.getSource('occ-traffic').updateDataCalls.length;
    const before = repaints(map);
    server.at += 100;
    frames.run();
    const later = getInstances();
    expect(repaints(map)).toBe(before + 1);
    expect(map.getSource('occ-traffic').updateDataCalls).toHaveLength(writes);
    expect(later.revision).toBeGreaterThan(first.revision);
    expect(spriteXY(later.sprites, DEMO_ID)).not.toEqual(spriteXY(first.sprites, DEMO_ID));
    expect(tagOf(later).x).toBeCloseTo(spriteXY(later.sprites, DEMO_ID)[0], 3);
    expect(Math.hypot(tagOf(later).x - tagOf(first).x, tagOf(later).y - tagOf(first).y)).toBeGreaterThan(1);
    renderOnce(hoisted.layers.at(-1).layer);
    expect(map.layers.find(item => item.id === LAYER_ID).stats()).toMatchObject({ sprites: first.sprites.count });

    // An hour later it waits at its apron hold: the frames stop and the map rests.
    server.at = NOON + 3_600_000;
    frames.run();
    frames.run();
    expect(frames.pending()).toBe(0);
    const resting = repaints(map);
    expect(getInstances()).toBe(getInstances());
    expect(repaints(map)).toBe(resting);
  });

  it('answers where the last frame drew an aircraft, hears every drawn frame and shows the meter on Ctrl+Alt+F (PR M2)', async () => {
    hoisted.createCanvas = fakeCanvas;
    vi.stubGlobal('Path2D', class Path2D {});
    window.localStorage.setItem(MODE_3D_STORAGE_KEY, '2d');
    const frames = controlledFrames();
    const { server, traffic } = demoTraffic();
    const ref = createRef();
    render(<OccMap ref={ref} defaultView="approach" traffic={traffic} mapOptions={{ fadeDuration: 0 }} />);
    const map = fake.state.liveMaps().at(-1);
    loadStyle(map);
    await settle();
    server.at += 500;
    frames.run();
    const { getInstances } = hoisted.layers.at(-1).options;
    getInstances();
    server.at += 100;
    frames.run();
    getInstances();
    // The frame's interpolated position, not the last write's.
    const framed = ref.current.framePosition(DEMO_ID);
    expect(framed).not.toBeNull();
    expect(framed).not.toEqual(ref.current.drawnPosition(DEMO_ID));

    // Every frame MapLibre draws reaches the listeners, with its instant, until they stop.
    const heard = vi.fn();
    const stop = ref.current.onRender(heard);
    act(() => fake.state.emit(map, 'render'));
    act(() => fake.state.emit(map, 'render'));
    expect(heard).toHaveBeenCalledTimes(2);
    expect(Number.isFinite(heard.mock.calls[0][0])).toBe(true);
    stop();
    act(() => fake.state.emit(map, 'render'));
    expect(heard).toHaveBeenCalledTimes(2);
    expect(ref.current.frameMeter()).toMatchObject({ frames: 3, renderer: null, aircraft: expect.any(Number) });
    expect(ref.current.frameMeter().aircraft).toBeGreaterThan(0);
    // PERF-MONITOREO: the meter reads the GPU's name from WebGL once per context, not at each of its reads.
    const gl = { RENDERER: 0x1f01, VENDOR: 0x1f00, getParameter: vi.fn(key => (key === 0x1f01 ? 'Intel UHD' : 'Intel')),
      getExtension: vi.fn(() => null) };
    map.painter = { context: { gl } };
    for (let read = 0; read < 10; read += 1) expect(ref.current.frameMeter().renderer).toBe('Intel UHD');
    expect(ref.current.rendererInfo()).toEqual({ renderer: 'Intel UHD', vendor: 'Intel' });
    expect(gl.getParameter).toHaveBeenCalledTimes(2);
    act(() => fake.state.emit(map, 'webglcontextlost'));
    act(() => fake.state.emit(map, 'webglcontextrestored'));
    for (let read = 0; read < 10; read += 1) ref.current.frameMeter();
    expect(gl.getParameter).toHaveBeenCalledTimes(4);
    expect(gl.getExtension).toHaveBeenCalledTimes(2);
    delete map.painter;

    // Hidden by default; Ctrl+Alt+F anywhere on the page shows it with its Spanish words, and hides it again.
    expect(screen.queryByTestId('occ-frame-meter')).toBeNull();
    fireEvent.keyDown(window, { key: 'f', code: 'KeyF', ctrlKey: true });
    expect(screen.queryByTestId('occ-frame-meter')).toBeNull();
    fireEvent.keyDown(window, { key: 'f', code: 'KeyF', ctrlKey: true, altKey: true });
    const meter = screen.getByTestId('occ-frame-meter');
    expect(within(meter).getByText('Medidor de cuadros')).toBeTruthy();
    expect(within(meter).getByText('Cuadros por segundo')).toBeTruthy();
    expect(within(meter).getByText('Cuadro p95')).toBeTruthy();
    expect(within(meter).getByText('Aviones dibujados')).toBeTruthy();
    expect(meter.querySelector('[data-frame-meter="renderer"]').textContent).toBe('GPU: desconocida');
    fireEvent.keyDown(window, { key: 'f', code: 'KeyF', ctrlKey: true, altKey: true });
    expect(screen.queryByTestId('occ-frame-meter')).toBeNull();
  });

  it('writes the GeoJSON at most twice a second while the layer animates the traffic; the keyframes carry the rest', async () => {
    hoisted.createCanvas = fakeCanvas;
    vi.stubGlobal('Path2D', class Path2D {});
    window.localStorage.setItem(MODE_3D_STORAGE_KEY, '2d');
    // Two seconds of 16 ms frames at zoom 16 on the demo flight on final: some 30 px a second, 15 writes a second
    // without the animation (CN-18).
    const writesIn2s = async options => {
      const frames = controlledFrames();
      const { server, traffic } = demoTraffic();
      const ref = createRef();
      const view = render(<OccMap ref={ref} defaultView="approach" traffic={traffic} mapOptions={{ fadeDuration: 0 }}
        aircraft3d={options} />);
      const map = fake.state.liveMaps().at(-1);
      loadStyle(map);
      await settle();
      server.at += 500;
      frames.run();
      const [lon, lat] = map.getSource('occ-traffic').data.features
        .find(feature => feature.properties.id === DEMO_ID).geometry.coordinates;
      act(() => { ref.current.jumpTo({ center: [lon, lat], zoom: 16 }); });
      frames.run();
      const source = map.getSource('occ-traffic');
      const before = source.updateDataCalls.length;
      const answers = [];
      for (let frame = 0; frame < 125; frame += 1) {
        server.at += 16;
        frames.run();
        if (options === null) answers.push(spriteXY(hoisted.layers.at(-1).options.getInstances().sprites, DEMO_ID));
      }
      const written = source.updateDataCalls.length - before;
      // C4F (9-dic): the path the last write took, for a live report, on the map's container.
      const root = screen.getByTestId('occ-map');
      const diagnosis = { animated: root.getAttribute('data-occ-traffic-animated'),
        writeMs: Number(root.getAttribute('data-occ-traffic-write-ms')) };
      view.unmount();
      vi.restoreAllMocks();
      return { written, answers, diagnosis };
    };
    const animated = await writesIn2s(null);
    expect(animated.written).toBeGreaterThanOrEqual(3);
    expect(animated.written).toBeLessThanOrEqual(5);
    expect(animated.diagnosis).toEqual({ animated: 'true', writeMs: 500 });
    // Between the writes every frame draws the aircraft further along (the keyframes of the last write).
    const steps = animated.answers.slice(1).map((xy, index) => Math.hypot(xy[0] - animated.answers[index][0],
      xy[1] - animated.answers[index][1]));
    expect(steps.every(step => step > 0)).toBe(true);
    vi.stubGlobal('Path2D', class Path2D {});
    const icons = await writesIn2s({ animate: false });
    expect(icons.written).toBeGreaterThanOrEqual(20);
    // Without the animation: the CN-18 pace (15 writes a second here), said as such.
    expect(icons.diagnosis.animated).toBe('false');
    expect(icons.diagnosis.writeMs).toBeGreaterThanOrEqual(66);
    expect(icons.diagnosis.writeMs).toBeLessThan(150);
  });

  it('reads what the map draws when it settles at most once a second while the traffic moves, the last one after', async () => {
    hoisted.createCanvas = fakeCanvas;
    vi.stubGlobal('Path2D', class Path2D {});
    const frames = controlledFrames();
    const { server, traffic } = demoTraffic();
    render(<OccMap defaultView="approach" traffic={traffic} mapOptions={{ fadeDuration: 0 }} />);
    const map = fake.state.liveMaps().at(-1);
    loadStyle(map);
    await settle();
    server.at += 500;
    frames.run();
    const queries = () => map.calls.filter(call => call.method === 'queryRenderedFeatures').length;
    act(() => fake.state.emit(map, 'idle'));
    const once = queries();
    // MapLibre settles after each write while the traffic moves: those reads wait for their second.
    for (let index = 0; index < 5; index += 1) act(() => fake.state.emit(map, 'idle'));
    expect(queries()).toBe(once);
    expect(screen.getByTestId('occ-map')).toHaveAttribute('data-occ-settled', 'true');
    await act(() => new Promise(resolve => { setTimeout(resolve, 1_100); }));
    expect(queries()).toBeGreaterThan(once);
  });

  it('«Seguir en 3D» poses the camera on the animated aircraft every frame without a write every frame', async () => {
    hoisted.createCanvas = fakeCanvas;
    vi.stubGlobal('Path2D', class Path2D {});
    const frames = controlledFrames();
    const { server, traffic } = demoTraffic();
    function Start() {
      const { follow } = useOccMap();
      return <button type="button" onClick={() => follow.three.start()}>start</button>;
    }
    render(<OccMap defaultView="airfield" traffic={traffic} selection={{ kind: 'flight', id: TRAFFIC_FLIGHT_KEY.demoArrival }}
      mapOptions={{ fadeDuration: 0 }}><Start /></OccMap>);
    const map = fake.state.liveMaps().at(-1);
    loadStyle(map);
    await settle();
    server.at += 16;
    frames.run();
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    await settle();
    // The fly-in.
    for (let frame = 0; frame < 125; frame += 1) {
      server.at += 16;
      frames.run();
    }
    const controller = hoisted.layers.at(-1);
    expect(controller).toBeDefined();
    // C4F: the layer drew a whole animated frame, the followed aircraft's marks among it (HOTFIX-3D): its GeoJSON point
    // is not moved between the writes.
    await drawLayer();
    const source = map.getSource('occ-traffic');
    const writes = source.updateDataCalls.length;
    const centers = [];
    for (let frame = 0; frame < 62; frame += 1) {
      server.at += 16;
      frames.run();
      centers.push(map.getCenter().toArray());
    }
    // About a second: twice a second the traffic is written (it was every frame), and the camera moves every frame.
    expect(source.updateDataCalls.length - writes).toBeLessThanOrEqual(3);
    const moves = centers.slice(1).map((center, index) => Math.hypot(center[0] - centers[index][0],
      center[1] - centers[index][1]));
    expect(moves.every(move => move > 0)).toBe(true);
  });

  // C4F (review): before the layer draws a whole animated frame (the fly-in, programs compiling) it does not draw the
  // followed aircraft's marks, so they move between the writes; at most every 100 ms, never every frame (CN-18).
  it('«Seguir en 3D» before the layer draws a whole frame writes the traffic at most a dozen times a second', async () => {
    hoisted.createCanvas = fakeCanvas;
    vi.stubGlobal('Path2D', class Path2D {});
    const frames = controlledFrames();
    const { server, traffic } = demoTraffic();
    function Start() {
      const { follow } = useOccMap();
      return <button type="button" onClick={() => follow.three.start()}>start</button>;
    }
    render(<OccMap defaultView="airfield" traffic={traffic} selection={{ kind: 'flight', id: TRAFFIC_FLIGHT_KEY.demoArrival }}
      mapOptions={{ fadeDuration: 0 }}><Start /></OccMap>);
    const map = fake.state.liveMaps().at(-1);
    loadStyle(map);
    await settle();
    server.at += 16;
    frames.run();
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    await settle();
    for (let frame = 0; frame < 125; frame += 1) {
      server.at += 16;
      frames.run();
    }
    const source = map.getSource('occ-traffic');
    const writes = source.updateDataCalls.length;
    const centers = [];
    for (let frame = 0; frame < 62; frame += 1) {
      server.at += 16;
      frames.run();
      centers.push(map.getCenter().toArray());
    }
    // About a second: twice a second the traffic, and the followed marks at most every 100 ms (it was every frame).
    expect(source.updateDataCalls.length - writes).toBeLessThanOrEqual(3 + 11);
    const moves = centers.slice(1).map((center, index) => Math.hypot(center[0] - centers[index][0],
      center[1] - centers[index][1]));
    expect(moves.every(move => move > 0)).toBe(true);
  });

  it('follows in 2D and draws the chosen route from where each frame draws the aircraft, between the writes too', async () => {
    hoisted.createCanvas = fakeCanvas;
    vi.stubGlobal('Path2D', class Path2D {});
    window.localStorage.setItem(MODE_3D_STORAGE_KEY, '2d');
    const frames = controlledFrames();
    const { server, traffic } = demoTraffic();
    const routeAt = vi.fn((tMs, point) => ({ type: 'FeatureCollection', features: [{ type: 'Feature',
      properties: { id: 'route:remaining:0', part: 'remaining', hex: '' },
      geometry: { type: 'LineString', coordinates: [point, PUJ_ARP] } }] }));
    function Follow() {
      const { follow } = useOccMap();
      return <button type="button" onClick={() => follow.toggle()}>follow</button>;
    }
    const ref = createRef();
    render(<OccMap ref={ref} defaultView="approach" traffic={{ ...traffic, routeAt }}
      selection={{ kind: 'flight', id: TRAFFIC_FLIGHT_KEY.demoArrival }} mapOptions={{ fadeDuration: 0 }}><Follow /></OccMap>);
    const map = fake.state.liveMaps().at(-1);
    loadStyle(map);
    await settle();
    server.at += 500;
    frames.run();
    act(() => { screen.getByRole('button', { name: 'follow' }).click(); });
    // The engage move, then a second of frames to settle on the aircraft.
    for (let frame = 0; frame < 62; frame += 1) {
      server.at += 16;
      frames.run();
    }
    const { getInstances } = hoisted.layers.at(-1).options;
    // C4F: the layer drew a whole animated frame (HOTFIX-3D), so it draws the followed aircraft's marks itself.
    await drawLayer();
    const source = map.getSource('occ-traffic');
    const routeHead = () => map.getSource('occ-route').data.features[0]?.geometry.coordinates[0] ?? null;
    const framings = [];
    const heads = [];
    const writes = source.updateDataCalls.length;
    const routes = routeAt.mock.calls.length;
    for (let frame = 0; frame < 125; frame += 1) {
      server.at += 16;
      const followed = followCameraSpy.fn.mock.calls.length;
      frames.run();
      getInstances();
      const framed = ref.current.framePosition(DEMO_ID);
      expect(framed).not.toBeNull();
      // The follow camera frames the aircraft where this frame draws it, not where the last write did.
      const call = followCameraSpy.fn.mock.calls.slice(followed).at(-1);
      if (call) framings.push({ aircraft: [call[0].aircraft.lon, call[0].aircraft.lat], framed,
        drawn: ref.current.drawnPosition(DEMO_ID) });
      heads.push({ head: routeHead(), framed });
    }
    // Two seconds: the GeoJSON at most twice a second, the route far more often, one small line each time.
    expect(source.updateDataCalls.length - writes).toBeLessThanOrEqual(5);
    const routeWrites = routeAt.mock.calls.length - routes;
    expect(routeWrites).toBeGreaterThan(source.updateDataCalls.length - writes);
    expect(routeWrites).toBeLessThanOrEqual(21);
    expect(framings.length).toBeGreaterThan(100);
    for (const { aircraft, framed } of framings) {
      expect(aircraft[0]).toBeCloseTo(framed[0], 9);
      expect(aircraft[1]).toBeCloseTo(framed[1], 9);
    }
    expect(framings.filter(({ aircraft, drawn }) => aircraft[0] !== drawn[0] || aircraft[1] !== drawn[1]).length)
      .toBeGreaterThan(framings.length / 2);
    // The route starts where a frame of the last 100 ms drew the aircraft: never more than 100 ms behind it.
    for (const { head, framed } of heads.slice(10)) {
      expect(head).not.toBeNull();
      expect(haversineM(head, framed)).toBeLessThan(10);
    }
  });

  // Integration of M2 with M4: the double click reaches the aircraft through the layer's CPU pick, as a click does.
  it('a double click on an animated aircraft picks it in the layer and starts «Seguir en 3D» without the zoom (M4)', async () => {
    hoisted.createCanvas = fakeCanvas;
    vi.stubGlobal('Path2D', class Path2D {});
    window.localStorage.setItem(MODE_3D_STORAGE_KEY, '2d');
    const frames = controlledFrames();
    const { server, traffic } = demoTraffic();
    const onSelect = vi.fn();
    render(<OccMap defaultView="approach" traffic={traffic} onSelect={onSelect} mapOptions={{ fadeDuration: 0 }} />);
    const map = fake.state.liveMaps().at(-1);
    loadStyle(map);
    await settle();
    server.at += 500;
    frames.run();
    await drawLayer();
    server.at += 100;
    frames.run();
    expect(trafficProperties(map).get(DEMO_ID)).toMatchObject({ animated: true });
    // The GeoJSON icons are not drawn: only the layer's pick finds the aircraft.
    fake.state.setRenderedFeatures(map, () => []);
    const layer = map.layers.find(item => item.id === LAYER_ID);
    vi.spyOn(layer, 'pick').mockReturnValue({ kind: 'aircraft', id: DEMO_ID });
    const zoom = map.getZoom();
    let prevented;
    act(() => { prevented = fake.state.doubleClick(map, { point: { x: 100, y: 100 }, lngLat: { lng: -68.4, lat: 18.55 } }); });
    expect(layer.pick).toHaveBeenCalled();
    expect(prevented).toBe(true);
    expect(map.getZoom()).toBe(zoom);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ kind: 'flight', id: DEMO_ID.slice(2) });
  });

  // Integration of M2 with M8 (perf lane of 2026-11-28): the layer animates nothing while the projection is not all
  // Mercator (its frames are Mercator's), so the GeoJSON icons draw every aircraft of the world view and of the blend;
  // where the globe of the fits is all Mercator (Región and closer) the layer animates as in Panorama.
  it('on the globe keeps the GeoJSON icons while the projection is not all Mercator, and animates where it is (M8)', async () => {
    hoisted.createCanvas = fakeCanvas;
    vi.stubGlobal('Path2D', class Path2D {});
    window.localStorage.setItem(MODE_3D_STORAGE_KEY, '2d');
    const frames = controlledFrames();
    const { server, traffic } = demoTraffic();
    const ref = createRef();
    const { container } = render(<OccMap ref={ref} defaultView="approach" projection="globe" traffic={traffic}
      mapOptions={{ fadeDuration: 0, minZoom: 1 }} />);
    const map = fake.state.liveMaps().at(-1);
    loadStyle(map);
    await settle();
    // The engine set the blend of the fits with setProjection: all globe below `globe`, all Mercator from `mercator`.
    const blend = ref.current.projectionBlend();
    expect(blend.globe).toBeLessThan(blend.mercator);
    expect(map.getProjection()).toEqual(globeProjection(blend));
    const root = container.querySelector('[data-occ-zoom]');
    // The approach view is all Mercator: the layer animates there, as in Panorama.
    expect(map.getZoom()).toBeGreaterThanOrEqual(blend.mercator);
    expect(root.getAttribute('data-occ-projection')).toBe('mercator');
    act(() => ref.current.jumpTo({ zoom: blend.globe - 1 }));
    expect(root.getAttribute('data-occ-projection')).toBe('globe');
    server.at += 500;
    frames.run();
    await settle();
    server.at += 500;
    frames.run();
    expect(trafficProperties(map).get(DEMO_ID)).toMatchObject({ animated: false });
    // In the blend: still the icons.
    act(() => ref.current.jumpTo({ zoom: (blend.globe + blend.mercator) / 2 }));
    expect(root.getAttribute('data-occ-projection')).toBe('blend');
    server.at += 500;
    frames.run();
    await settle();
    expect(trafficProperties(map).get(DEMO_ID)).toMatchObject({ animated: false });
    // In where the projection is all Mercator: the same frame's write hands the aircraft to the layer.
    act(() => ref.current.jumpTo({ zoom: blend.mercator }));
    expect(root.getAttribute('data-occ-projection')).toBe('mercator');
    await settle();
    server.at += 500;
    frames.run();
    // Once the layer drew the animated frame (HOTFIX-3D).
    await drawLayer();
    server.at += 100;
    frames.run();
    expect(trafficProperties(map).get(DEMO_ID)).toMatchObject({ animated: true });
    // Into the blend again: the icons are back at once, before the next due write.
    act(() => ref.current.jumpTo({ zoom: blend.mercator - 0.05 }));
    expect(trafficProperties(map).get(DEMO_ID)).toMatchObject({ animated: false });
  });

  // Review of the perf lane (2026-11-28): in MapLibre 6.16 every setProjection of an expression rebuilds the projection
  // and reloads every source, so the inspector, the board or a resize must not move the blend (stableGlobeBlend).
  it('on the globe, insets and a resize within the margins set no projection again (perf lane of 2026-11-28)', async () => {
    const ref = createRef();
    const view = props => <OccMap ref={ref} defaultView="region" projection="globe" mapOptions={{ fadeDuration: 0, minZoom: 1 }}
      {...props} />;
    const { rerender } = render(view({ insets: { top: 0, right: 0, bottom: 0, left: 0 } }));
    const map = fake.state.liveMaps().at(-1);
    loadStyle(map);
    await settle();
    const blend = ref.current.projectionBlend();
    const reloads = map.projectionReloads ?? 0;
    // The inspector opens and closes, the board unfolds: the fits move, the blend and the map's sources stay.
    rerender(view({ insets: { top: 0, right: 220, bottom: 0, left: 0 } }));
    await settle();
    rerender(view({ insets: { top: 0, right: 220, bottom: 0, left: 120 } }));
    await settle();
    rerender(view({ insets: { top: 0, right: 0, bottom: 0, left: 0 } }));
    await settle();
    act(() => fake.state.resize(map, { width: 1300 }));
    await settle();
    expect(ref.current.projectionBlend()).toEqual(blend);
    expect(map.projectionReloads ?? 0).toBe(reloads);
    // A screen so narrow that Región would no longer be all Mercator: one new blend, once.
    act(() => fake.state.resize(map, { width: 500 }));
    await settle();
    const narrow = ref.current.projectionBlend();
    expect(narrow.mercator).toBeLessThan(blend.mercator);
    expect(map.getProjection()).toEqual(globeProjection(narrow));
    expect(map.projectionReloads).toBe(reloads + 1);
    act(() => fake.state.resize(map, { width: 500 }));
    await settle();
    expect(map.projectionReloads).toBe(reloads + 1);
  });

  it('a Mercator map sets no projection and exposes no blend (perf lane of 2026-11-28)', async () => {
    const ref = createRef();
    const { container } = render(<OccMap ref={ref} defaultView="approach" mapOptions={{ fadeDuration: 0 }} />);
    const map = fake.state.liveMaps().at(-1);
    loadStyle(map);
    await settle();
    expect(ref.current.projectionBlend()).toBeNull();
    expect(map.calls.filter(call => call.method === 'setProjection')).toEqual([]);
    expect(map.getProjection()).toBeUndefined();
    expect(container.querySelector('[data-occ-zoom]').hasAttribute('data-occ-projection')).toBe(false);
  });

  it('keeps the GeoJSON icons when the layer cannot build its sprites, and without motion', async () => {
    hoisted.createCanvas = () => null;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.localStorage.setItem(MODE_3D_STORAGE_KEY, '2d');
    const frames = controlledFrames();
    const { server, traffic } = demoTraffic();
    render(<OccMap defaultView="approach" traffic={traffic} mapOptions={{ fadeDuration: 0 }} />);
    const map = fake.state.liveMaps().at(-1);
    loadStyle(map);
    await settle();
    server.at += 500;
    frames.run();
    // Animated, but the layer drew nothing yet: the GeoJSON icon stays (HOTFIX-3D).
    expect(trafficProperties(map).get(DEMO_ID)).toMatchObject({ animated: false });
    // The first frame cannot build the atlas: the layer goes and the icons stay.
    renderOnce(hoisted.layers.at(-1).layer);
    await settle();
    expect(warn).toHaveBeenCalled();
    expect(map.layerIds()).not.toContain(LAYER_ID);
    expect(trafficProperties(map).get(DEMO_ID)).toMatchObject({ model3d: false, animated: false });
    cleanup();

    // Traffic without motion has no frame loop: nothing to animate, the 2D map loads no 3D.
    const still = renderConsole();
    loadStyle(still.map);
    await settle();
    expect(still.map.layerIds()).not.toContain(LAYER_ID);
  });
});
