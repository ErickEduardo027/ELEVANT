import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedFakeMapLibre } from '../../../../tests/fakeMapLibre';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';
import { haversineM } from '../airport/geo';
import {
  CLOSE_UP_ZOOM, ORBIT, ORBIT_AIR_PITCH, ORBIT_VIEWS, airPitchFloor, closeChaseZoom,
} from '../kinematics/orbitCamera';
import {
  createAirPicture, createDemoBlock, createDemoFlights, TRAFFIC_FLIGHT_KEY as KEY, TRAFFIC_HEX, TRAFFIC_NOON,
  TRAFFIC_SOURCE,
} from '../testing/trafficFixtures';
import { createMotionStore } from '../traffic/motionStore';
import { buildSituation, toFlightsModel, toPictureModel } from '../traffic/situationModel';
import { ThemeProvider, useTheme } from '../../shell/useTheme';
import Follow3dPanel from '../ui/Follow3dPanel';
import MapFollow3dButton from '../ui/MapFollow3dButton';
import MapFollowButton from '../ui/MapFollowButton';
import MapLegend from '../ui/MapLegend';
import MapSourceStatus from '../ui/MapSourceStatus';
import MapPresetSwitcher from '../ui/MapPresetSwitcher';
import { STAGE_INSET_GAP_PX, followBlockPadding, followKeyPadding } from '../ui/stageInsets';
import { MODE_3D_STORAGE_KEY } from './aircraft3d';
import { createRenderClock, metresPerPixel } from './frameLoop';
import { occSky } from './mapSky';
import OccMap from './OccMap';
import { useOccMap } from './OccMapContext';

// C4F: the follow camera as it is, watched: what the 2D «Seguir» frames each frame.
const followCameraSpy = vi.hoisted(() => ({ fn: null }));
vi.mock('../kinematics/followCamera', async original => {
  const actual = await original();
  followCameraSpy.fn = vi.fn(actual.followCamera);
  return { ...actual, followCamera: (...args) => followCameraSpy.fn(...args) };
});
vi.mock('maplibre-gl', async () => (await import('../../../../tests/fakeMapLibre.js')).sharedFakeMapLibre().module);
// ANTICONGELAMIENTO-3D: the options the map gives its 3D controller (frameZone), the controller itself unchanged.
// C4F: and how many writes of the traffic planned the 3D (one per write), to tell the frames between two writes.
const controllerOptions = vi.hoisted(() => ({ last: null, plans: 0 }));
vi.mock('./aircraft3d', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, createAircraft3dController: options => {
    controllerOptions.last = options;
    const controller = actual.createAircraft3dController(options);
    const { plan } = controller;
    controller.plan = (...args) => {
      controllerOptions.plans += 1;
      return plan.apply(controller, args);
    };
    return controller;
  } };
});

// «Seguir en 3D» (CN-30) on the fake MapLibre: the camera orbits the demo flight as its pivot every frame, the person's
// gestures and the panel's buttons turn, tilt and zoom it without ending follow mode, and «Dejar de seguir», Esc or
// another choice end it and fly the camera back.

const fake = sharedFakeMapLibre();
const PAGE = '/admin-occ/dashboard?stationId=s-1';
const DEMO_ID = `f:${KEY.demoArrival}`;
const OVERFLIGHT = TRAFFIC_HEX.overflight;
const query = () => new URLSearchParams(window.location.search);
const angle = (a, b) => Math.abs(((b - a + 540) % 360) - 180);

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
    run: () => {
      const due = [...frames.values()];
      frames.clear();
      act(() => due.forEach(callback => callback(0)));
      return due.length;
    },
  };
}

function Follow3dProbe() {
  const { follow, requestView } = useOccMap();
  const three = follow.three;
  return (
    <>
      <pre data-testid="three-probe">{JSON.stringify({ on: three?.on ?? false, view: three?.view ?? null,
        following: follow.following })}</pre>
      <button type="button" onClick={() => three.start()}>start</button>
      <button type="button" onClick={() => requestView('region')}>region</button>
      {/* R4-SEGUIR: the 2D «Seguir», why it cannot follow, and a docked data block where the test puts it. */}
      <button type="button" onClick={() => follow.toggle()}>follow2d</button>
      <pre data-testid="follow-blocked">{follow.blocked ?? ''}</pre>
      <button type="button" onClick={() => follow.setBlock(probeBlock.rect)}>block</button>
      {/* CN-74: the key of the map (the altitude scale) where the test puts it. */}
      <button type="button" onClick={() => follow.setKey(probeBlock.key)}>key</button>
    </>
  );
}

const probeBlock = { rect: null, key: null };

// ANTICONGELAMIENTO-3D: how often the follow panel's readings change, and how often a reader of the map's context
// renders, while it follows.
const rates = { subject: 0, context: 0 };
function RateProbe() {
  const { follow } = useOccMap();
  const store = follow.three?.subject ?? null;
  useSyncExternalStore(store?.subscribe ?? (() => () => {}), () => store?.get() ?? null);
  // Every render it commits.
  useEffect(() => {
    rates.context += 1;
  });
  return null;
}
function SubjectCounter() {
  const { follow } = useOccMap();
  const store = follow.three?.subject ?? null;
  useEffect(() => store?.subscribe(() => { rates.subject += 1; }), [store]);
  return null;
}

function ThemeButton() {
  const { toggleTheme } = useTheme();
  return <button type="button" onClick={toggleTheme}>tema</button>;
}
const threeProbe = () => JSON.parse(screen.getByTestId('three-probe').textContent);
// C4F: where the motion draws an aircraft at the render clock's instant, the frame's: the followed aircraft's camera
// takes it from the keyframes every frame, ahead of the GeoJSON between two writes.
function motionAt({ motion, situation }, id) {
  const item = situation.aircraft.find(entry => entry.id === id) ?? null;
  const at = motion.sampleOne(id, motion.clock.now(), item);
  return [at.lon, at.lat];
}

// The demo flight on its approach, chosen, on a map whose frames and server time the test moves.
// `live` draws the lab's whole air picture too (the overflight ZZZ804 among it), `switcher` the view selector, `themed`
// a ThemeProvider with its toggle («tema»).
// R4-SEGUIR: `dropped` makes the motion draw nothing for the demo flight, as it does for an ELEVANT aircraft
// «Sin actualizar desde…» past the time it carries it; `rail` adds the rail's «Seguir» and «Seguir en 3D».
function renderFollow3d({ appearS = 200, selection: initial = { kind: 'flight', id: KEY.demoArrival }, onSelect,
  live = false, switcher = false, themed = false, rateProbe = false, dropped = false, rail = false, credited = false } = {}) {
  const frames = controlledFrames();
  const block = createDemoBlock({ appearAt: Date.parse(TRAFFIC_NOON) - appearS * 1_000, imported: true });
  const response = createDemoFlights(block, { imported: true, standCode: 'A6' });
  const flights = { ...response, flights: response.flights.filter(row => row.isDemo) };
  const server = { at: Date.parse(TRAFFIC_NOON), now() { return this.at; } };
  const clock = createRenderClock({ clock: server });
  const motion = createMotionStore({ clock });
  const pictureModel = toPictureModel(live ? createAirPicture() : createAirPicture({ status: 'Disabled' }));
  const flightsModel = toFlightsModel(flights);
  motion.ingest({ picture: pictureModel, flights: flightsModel });
  const situation = buildSituation({ picture: pictureModel, flights: flightsModel, nowMs: server.now(),
    estimates: motion.estimatesAt(server.now()), estimatesChangeAt: motion.nextChangeAt(server.now()) });
  const drop = list => list.map(item => (item?.id === DEMO_ID ? null : item));
  const drawnMotion = dropped ? { ...motion, sample: (...args) => drop(motion.sample(...args)),
    sampleAhead: (...args) => drop(motion.sampleAhead(...args)) } : motion;
  const traffic = { aircraft: situation.aircraft, trails: { type: 'FeatureCollection', features: [] }, route: null,
    source: credited ? TRAFFIC_SOURCE : null, motion: drawnMotion };
  const map3d = selection => (
    <OccMap defaultView="airfield" basemap={false} traffic={traffic} selection={selection} onSelect={onSelect}>
      <Follow3dProbe />
      <SubjectCounter />
      {rateProbe && <RateProbe />}
      <Follow3dPanel flights={flightsModel.flights} />
      {switcher && <MapPresetSwitcher toggle3d={false} />}
      {rail && <><MapFollowButton /><MapFollow3dButton /></>}
      {credited && <><MapSourceStatus status="success" /><MapLegend defaultOpen={false} /></>}
    </OccMap>
  );
  const element = selection => (
    <LanguageScope>
      {themed ? <ThemeProvider><ThemeButton />{map3d(selection)}</ThemeProvider> : map3d(selection)}
    </LanguageScope>
  );
  const view = render(element(initial));
  const map = fake.state.liveMaps().at(-1);
  act(() => fake.state.emit(map, 'style.load'));
  frames.run();
  return {
    map, frames, server, motion, view, root: screen.getByTestId('occ-map'), situation,
    rerender: selection => view.rerender(element(selection)),
    aircraftAt: () => map.getSource('occ-traffic').data.features.find(feature => feature.properties.id === DEMO_ID),
    seconds: (count, step = 100) => {
      for (let ms = 0; ms < count * 1_000; ms += step) {
        server.at += step;
        frames.run();
      }
    },
  };
}

beforeEach(() => {
  probeBlock.rect = null;
  probeBlock.key = null;
  fake.state.reset();
  window.history.replaceState({}, '', PAGE);
});

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(MODE_3D_STORAGE_KEY);
  resetLanguageForTests('es');
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('OccMap «Seguir en 3D» (CN-30)', () => {
  it('orbits the followed aircraft as its pivot, behind it on its track, and hands MapLibre\'s gestures to the orbit', () => {
    const { map, seconds, aircraftAt } = renderFollow3d();
    const before = map.getCenter().toArray();
    expect(map.dragPan.isEnabled()).toBe(true);
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    expect(threeProbe()).toEqual({ on: true, view: 'chase', following: true });
    expect(query().get('follow')).toBe('1');
    expect(map.dragPan.isEnabled()).toBe(false);
    expect(map.scrollZoom.isEnabled()).toBe(false);
    expect(map.getMaxPitch()).toBe(85);
    expect(map.getCenterClampedToGround()).toBe(false);
    // The fly-in, then every frame on the aircraft where the frame drew it, its height as the centre's elevation.
    seconds(2);
    const feature = aircraftAt();
    const drawn = feature.geometry.coordinates;
    expect(haversineM(map.getCenter().toArray(), drawn)).toBeLessThan(0.5);
    expect(haversineM(map.getCenter().toArray(), before)).toBeGreaterThan(10);
    expect(angle(map.getBearing(), feature.properties.trk)).toBeLessThan(3);
    expect(map.getPitch()).toBeCloseTo(ORBIT_VIEWS.chase.pitch, 0);
    expect(map.getZoom()).toBeCloseTo(ORBIT_VIEWS.chase.zoom, 1);
    expect(map.getCenterElevation()).toBeGreaterThan(0);
    // The panel: the flight, its instruments and the camera.
    expect(screen.getByTestId('follow-3d-panel')).toHaveAttribute('data-follow-view', 'chase');
    expect(screen.getByRole('radio', { name: 'Persecución' })).toHaveAttribute('aria-checked', 'true');
    // The aircraft moves on: the camera stays on it, every frame.
    const jumps = map.cameraCalls.filter(call => call.method === 'jumpTo').length;
    seconds(1);
    expect(map.cameraCalls.filter(call => call.method === 'jumpTo').length - jumps).toBeGreaterThanOrEqual(9);
    expect(haversineM(map.getCenter().toArray(), aircraftAt().geometry.coordinates)).toBeLessThan(0.5);
  });

  it('takes the right slot occ-map.css gives it, left of the control column, flat, and folds to its header (M1)', () => {
    const { seconds, root } = renderFollow3d();
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(1);
    const panel = screen.getByTestId('follow-3d-panel');
    // Inside the map's root, the scope of occ-map.css, which places it (.occ-map-follow-panel): no place of its own, no
    // shadow and no blur.
    expect(root.contains(panel)).toBe(true);
    expect(panel).toHaveClass('occ-map-follow-panel', 'bg-occ-panel-float', 'rounded-[var(--occ-radius-overlay)]');
    expect(panel.className).not.toMatch(/(?:^|\s)(?:absolute|fixed|inset-\S+|top-\S+|right-\S+|bottom-\S+|left-\S+|z-\S+|w-\d+)(?=\s|$)/);
    expect(panel.className).not.toMatch(/shadow|blur|backdrop/);
    expect(panel).toHaveAttribute('data-open', 'true');
    // Folded, only its header stays (occ-map.css lifts its foot by `data-open`); unfolded again, its body comes back.
    act(() => { screen.getByRole('button', { name: 'Plegar el panel' }).click(); });
    expect(panel).toHaveAttribute('data-open', 'false');
    expect(screen.queryByRole('radio', { name: 'Persecución' })).not.toBeInTheDocument();
    act(() => { screen.getByRole('button', { name: 'Desplegar el panel' }).click(); });
    expect(panel).toHaveAttribute('data-open', 'true');
    expect(screen.getByRole('radio', { name: 'Persecución' })).toBeInTheDocument();
  });

  it('reads its instruments in the language\'s number format, and in English the direction is «Track» (MON-10)', () => {
    resetLanguageForTests('en');
    const { seconds } = renderFollow3d();
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(2);
    const panel = within(screen.getByTestId('follow-3d-panel'));
    expect(panel.getByText('Track')).toBeInTheDocument();
    expect(panel.queryByText('Heading')).not.toBeInTheDocument();
    const vertical = panel.getByText('Vertical').closest('div').querySelector('dd span').textContent;
    // A climb or a descent always carries its sign, in the format of the altitude beside it (no bare «-1200»).
    expect(vertical).toMatch(/^[+-]\d{1,3}(,\d{3})*$/);
  });

  // SEG-03, MON-01 (QA-SEGUIR3D, 2026-11-29): the open panel tells the map where it sits, and the orbit's camera leaves
  // it room, so the aircraft is drawn in the middle of the area left in sight, never under the panel; folded, the room
  // goes back to the stage insets.
  it('keeps the followed aircraft out from under its open panel and only from under its header folded (SEG-03, MON-07)', () => {
    const MAP = { left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900, x: 0, y: 0 };
    const PANEL = { left: 1008, top: 12, right: 1328, bottom: 888, width: 320, height: 876, x: 1008, y: 12 };
    const HEADER = { left: 1008, top: 12, right: 1328, bottom: 70, width: 320, height: 58, x: 1008, y: 12 };
    const NONE = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
      if (this.classList?.contains('occ-map')) return { ...MAP, toJSON: () => MAP };
      if (this.dataset?.testid === 'follow-3d-panel') {
        const box = this.dataset.open === 'false' ? HEADER : PANEL;
        return { ...box, toJSON: () => box };
      }
      return { ...NONE, toJSON: () => NONE };
    });
    const { map, seconds, root } = renderFollow3d();
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(2);
    const last = () => map.cameraCalls.filter(call => call.method === 'jumpTo').at(-1).options;
    // The panel's left edge is 432 px from the map's right edge: the camera keeps that and the gap clear on the right.
    expect(last().padding.right).toBeGreaterThanOrEqual(1440 - PANEL.left + STAGE_INSET_GAP_PX);
    expect(last().padding).toMatchObject({ top: 0, bottom: 0, left: 0 });
    // Folded, its header alone stays (MON-07): the room eases back to the stage insets but for the header's, at the top.
    act(() => { screen.getByRole('button', { name: 'Plegar el panel' }).click(); });
    seconds(2);
    expect(last().padding).toEqual({ top: HEADER.bottom + STAGE_INSET_GAP_PX, right: 0, bottom: 0, left: 0 });
    // Unfolded again, then ended: the map's padding is the stage insets again.
    act(() => { screen.getByRole('button', { name: 'Desplegar el panel' }).click(); });
    seconds(2);
    expect(map.padding.right).toBeGreaterThan(0);
    fireEvent(root, createEvent.keyDown(root, { key: 'Escape' }));
    expect(map.padding).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  // MON-08: the orbit's zoom is no view's: while it follows in 3D no view is pressed.
  it('presses no view of the selector while it follows in 3D (MON-08)', () => {
    const { seconds, root } = renderFollow3d({ switcher: true });
    const group = screen.getByTestId('map-preset-switcher');
    expect(within(group).getAllByRole('button', { pressed: true })).toHaveLength(1);
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(2);
    expect(within(group).queryAllByRole('button', { pressed: true })).toEqual([]);
    expect(group).toHaveAttribute('data-follow-3d', 'true');
    fireEvent(root, createEvent.keyDown(root, { key: 'Escape' }));
    expect(within(group).getAllByRole('button', { pressed: true })).toHaveLength(1);
    expect(group).not.toHaveAttribute('data-follow-3d');
  });

  // MON-16: the panel's reset is the orbit camera's, not the rail's «Restablecer vista».
  it('names its reset «Restablecer cámara» (MON-16)', () => {
    const { seconds } = renderFollow3d();
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(1);
    const panel = screen.getByTestId('follow-3d-panel');
    expect(within(panel).getByRole('button', { name: 'Restablecer cámara' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Restablecer vista' })).toBeNull();
  });

  // SEG-07: a page opened with follow=1 on a flight the traffic read draws nowhere says it waits, and a view asked for
  // then ends follow mode without «Dejaste de seguir a —».
  it('says it waits for a followed flight without a position, and never «Dejaste de seguir a —» (SEG-07)', () => {
    window.history.replaceState({}, '', `${PAGE}&follow=1`);
    const { seconds } = renderFollow3d({ selection: { kind: 'flight', id: 'p:sin-posicion' } });
    seconds(1);
    expect(screen.getByText('El vuelo elegido no tiene posición en el mapa: se seguirá en cuanto la tenga.'))
      .toHaveAttribute('role', 'status');
    act(() => { screen.getByRole('button', { name: 'region' }).click(); });
    seconds(1);
    expect(query().get('follow')).toBeNull();
    expect(screen.queryByText(/Dejaste de seguir/)).toBeNull();
    expect(screen.queryByText(/se seguirá en cuanto la tenga/)).toBeNull();
  });

  // SEG-08: a theme change re-creates the map; the «Seguir en 3D» it had goes on in the new one, view and orbit kept.
  it('keeps following in 3D, in its view, across a theme change (SEG-08)', () => {
    const { seconds } = renderFollow3d({ themed: true });
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(1);
    act(() => { screen.getByRole('radio', { name: 'Muy cerca' }).click(); });
    seconds(1);
    expect(threeProbe()).toEqual({ on: true, view: 'close', following: true });
    act(() => { screen.getByRole('button', { name: 'tema' }).click(); });
    const next = fake.state.liveMaps().at(-1);
    act(() => fake.state.emit(next, 'style.load'));
    seconds(2);
    expect(fake.state.liveMaps()).toHaveLength(1);
    expect(threeProbe()).toEqual({ on: true, view: 'close', following: true });
    expect(query().get('follow')).toBe('1');
    expect(next.dragPan.isEnabled()).toBe(false);
    expect(screen.getByTestId('follow-3d-panel')).toHaveAttribute('data-follow-view', 'close');
  });

  it('turns, tilts and zooms from the panel and by a drag without ending follow mode', () => {
    const { map, seconds } = renderFollow3d();
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(2);
    const bearing = map.getBearing();
    // A keyboard press of «Girar a la derecha» steps 15°.
    const right = screen.getByRole('button', { name: 'Girar a la derecha' });
    act(() => { fireEvent.click(right, { detail: 0 }); });
    seconds(2);
    expect(angle(map.getBearing(), bearing + ORBIT.rotateStepDeg)).toBeLessThan(2);
    // A drag on the map turns the camera round the aircraft and tilts it; follow mode goes on.
    const element = map.getContainer();
    act(() => {
      fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 500, clientY: 400, pointerType: 'mouse' });
      fireEvent.pointerMove(element, { pointerId: 1, clientX: 400, clientY: 300, pointerType: 'mouse' });
      fireEvent.pointerUp(element, { pointerId: 1, clientX: 400, clientY: 300, pointerType: 'mouse' });
    });
    seconds(2);
    expect(threeProbe().on).toBe(true);
    expect(angle(map.getBearing(), bearing + ORBIT.rotateStepDeg + 100 * ORBIT.dragDegPerPx)).toBeLessThan(2);
    // The views: «Desde arriba» looks straight down.
    act(() => { screen.getByRole('radio', { name: 'Desde arriba' }).click(); });
    seconds(2);
    expect(map.getPitch()).toBeLessThan(1);
    expect(threeProbe().view).toBe('top');
  });

  it('Esc stops following and flies the camera back; the gestures come back to MapLibre', () => {
    const { map, seconds, root } = renderFollow3d();
    const before = { center: map.getCenter().toArray(), zoom: map.getZoom() };
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(2);
    fireEvent(root, createEvent.keyDown(root, { key: 'Escape' }));
    expect(threeProbe()).toEqual({ on: false, view: null, following: false });
    expect(query().get('follow')).toBeNull();
    expect(screen.queryByTestId('follow-3d-panel')).not.toBeInTheDocument();
    expect(map.dragPan.isEnabled()).toBe(true);
    expect(map.getMaxPitch()).toBe(65);
    const back = map.cameraCalls.filter(call => call.method === 'easeTo').at(-1).options;
    expect(haversineM(back.center, before.center)).toBeLessThan(1);
    expect(back.zoom).toBeCloseTo(before.zoom, 6);
  });

  it('another choice ends it, and «Dejar de seguir» does too', () => {
    const { seconds, rerender } = renderFollow3d();
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(1);
    rerender({ kind: 'stand', id: 'A6' });
    expect(threeProbe().on).toBe(false);
    expect(query().get('follow')).toBeNull();
    rerender({ kind: 'flight', id: KEY.demoArrival });
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    expect(threeProbe().on).toBe(true);
    act(() => { screen.getByRole('button', { name: 'Dejar de seguir' }).click(); });
    expect(threeProbe().on).toBe(false);
  });

  it('refreshes the readings of the panel about four times a second, with no render of React per frame (ANTICONGELAMIENTO-3D)', () => {
    const { seconds } = renderFollow3d({ rateProbe: true });
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(2, 50);
    rates.subject = 0;
    rates.context = 0;
    // 80 frames in 4 s, at 20 frames a second.
    seconds(4, 50);
    expect(rates.subject).toBeGreaterThanOrEqual(14);
    expect(rates.subject).toBeLessThanOrEqual(17);
    // The context's readers render far less than once per frame (the readings are the subject's, not the context's).
    expect(rates.context).toBeLessThanOrEqual(rates.subject + 6);
  });

  it('shows the sky while it follows on a 2D map and takes it away when it ends (M4)', () => {
    const { map, seconds, root } = renderFollow3d();
    const skyCalls = () => map.calls.filter(call => call.method === 'setSky');
    // A 2D map has no sky, and MapLibre is never told so.
    expect(skyCalls()).toEqual([]);
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(1);
    // The scene's noon over Punta Cana: the day's sky (QA-CAMARA-CRUCERO).
    expect(map.getSky()).toEqual(occSky('dark', { phase: 'day' }));
    fireEvent(root, createEvent.keyDown(root, { key: 'Escape' }));
    expect(map.getSky()).toBeUndefined();
    expect(skyCalls()).toHaveLength(2);
    expect(map.styleCalls).toEqual([]);
  });
});

describe('OccMap «Seguir en 3D» high above the field (SEG-01, SEG-02)', () => {
  // The demo flight right after it appears, some 1 km over the field: high enough, close in, for the floor of the air.
  const panelButton = name => within(screen.getByTestId('follow-3d-panel')).getByRole('button', { name });

  it('«Desde arriba» close in on an aircraft in the air tilts no lower than the floor, and a tilt starts from there', () => {
    const { map, seconds } = renderFollow3d({ appearS: 5 });
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(2);
    act(() => { screen.getByRole('radio', { name: 'Desde arriba' }).click(); });
    for (let step = 0; step < 5; step += 1) act(() => { fireEvent.click(panelButton('Acercar'), { detail: 0 }); });
    seconds(2);
    const sizing = { latDeg: map.getCenter().lat, viewportHeightPx: map.getContainer().clientHeight };
    const floor = airPitchFloor({ heightM: map.getCenterElevation(), zoom: map.getZoom(), ...sizing });
    expect(map.getCenterElevation()).toBeGreaterThan(500);
    expect(floor).toBeGreaterThan(ORBIT_AIR_PITCH.minPitch - 1);
    // MapLibre gives every tile the zoom of the centre at or under 60°: never there with the pivot this high.
    expect(map.getPitch()).toBeGreaterThan(60);
    expect(map.cameraCalls.filter(call => call.method === 'jumpTo').every(call => call.options.pitch === undefined
      || call.options.elevation === undefined || call.options.pitch >= airPitchFloor({ heightM: call.options.elevation,
        zoom: call.options.zoom, ...sizing }) - 1e-6)).toBe(true);
    expect(threeProbe().view).toBe('top');
    // «Inclinar hacia el horizonte» moves the camera at once, from the floor, not from the orbit's own 0°.
    act(() => { fireEvent.click(panelButton('Inclinar hacia el horizonte'), { detail: 0 }); });
    seconds(2);
    expect(map.getPitch()).toBeGreaterThan(floor + ORBIT.tiltStepDeg - 1);
  });

  // Integration of QA-CAMARA-CRUCERO with SEG-01 (2026-11-29): in the air the camera's pitch is the greater of the chase
  // view's lift and the floor, so a tilt from under the floor starts where the camera is, the lift counted once.
  it('«Persecución» tilted under the floor of the air tilts back up from the floor, the lift counted once', () => {
    const { map, seconds } = renderFollow3d({ appearS: 5 });
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(2);
    expect(threeProbe().view).toBe('chase');
    for (let step = 0; step < 5; step += 1) act(() => { fireEvent.click(panelButton('Acercar'), { detail: 0 }); });
    for (let step = 0; step < 4; step += 1) {
      act(() => { fireEvent.click(panelButton('Inclinar hacia el suelo'), { detail: 0 }); });
    }
    seconds(2);
    const sizing = { latDeg: map.getCenter().lat, viewportHeightPx: map.getContainer().clientHeight };
    const floor = airPitchFloor({ heightM: map.getCenterElevation(), zoom: map.getZoom(), ...sizing });
    expect(floor).toBeGreaterThan(ORBIT_AIR_PITCH.minPitch - 1);
    expect(map.getPitch()).toBeCloseTo(floor, 0);
    act(() => { fireEvent.click(panelButton('Inclinar hacia el horizonte'), { detail: 0 }); });
    seconds(2);
    expect(map.getPitch()).toBeGreaterThan(floor + ORBIT.tiltStepDeg - 1.5);
    expect(map.getPitch()).toBeLessThan(floor + ORBIT.tiltStepDeg + 1.5);
  });

  it('keeps the altitude scale, the credit of the aircraft data and «Leyenda» in «Persecución» with the ground out of sight (CN-73)', () => {
    // VPS run of 2 December 2026 (p09-key-1440): behind AA827 at 21,664 ft the ground under it lay below the screen, out
    // of the area in sight, and the scale, the adsb.fi credit and «Leyenda» went away with it.
    const { map, seconds } = renderFollow3d({ appearS: 5, credited: true });
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(2);
    expect(threeProbe().view).toBe('chase');
    expect(screen.getByTestId('altitude-legend')).toBeTruthy();
    const away = map.getCenter().toArray().map((value, index) => value + (index === 0 ? 0.02 : 0));
    const speck = [[away[0], away[1]], [away[0] + 0.001, away[1] + 0.001]];
    vi.spyOn(map, 'getBounds').mockImplementation(() => ({ getWest: () => speck[0][0], getSouth: () => speck[0][1],
      getEast: () => speck[1][0], getNorth: () => speck[1][1] }));
    vi.spyOn(map, 'unproject').mockImplementation(([x, y]) => ({ lng: speck[0][0] + (x > 0 ? 0.001 : 0),
      lat: speck[0][1] + (y > 0 ? 0 : 0.001) }));
    seconds(4);
    expect(screen.getByTestId('altitude-legend')).toBeTruthy();
    expect(screen.getByTestId('map-source-status').textContent).toContain(TRAFFIC_SOURCE.name);
    expect(screen.getByRole('button', { name: /Leyenda/ })).toBeTruthy();
  });

  it('keeps moving the followed aircraft and the camera when the area in sight is a speck far from it', () => {
    const follow = renderFollow3d({ appearS: 5 });
    const { map, seconds, aircraftAt } = follow;
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(2);
    // As MapLibre at cruise with the pivot 11.6 km up (QA of 2026-11-28): the ground in sight a speck under the camera,
    // 2 km off the aircraft.
    const away = map.getCenter().toArray().map((value, index) => value + (index === 0 ? 0.02 : 0));
    const speck = [[away[0], away[1]], [away[0] + 0.001, away[1] + 0.001]];
    vi.spyOn(map, 'getBounds').mockImplementation(() => ({ getWest: () => speck[0][0], getSouth: () => speck[0][1],
      getEast: () => speck[1][0], getNorth: () => speck[1][1] }));
    vi.spyOn(map, 'unproject').mockImplementation(([x, y]) => ({ lng: speck[0][0] + (x > 0 ? 0.001 : 0),
      lat: speck[0][1] + (y > 0 ? 0 : 0.001) }));
    const before = aircraftAt().geometry.coordinates;
    const centre = map.getCenter().toArray();
    seconds(6);
    const after = aircraftAt().geometry.coordinates;
    // The approach at some 170 kt: well over 300 m in 6 s, the camera on it.
    expect(haversineM(before, after)).toBeGreaterThan(300);
    expect(haversineM(centre, map.getCenter().toArray())).toBeGreaterThan(300);
    // C4F: on it where this frame draws it, between two writes of its GeoJSON too.
    expect(haversineM(map.getCenter().toArray(), motionAt(follow, DEMO_ID))).toBeLessThan(3);
  });

  it('draws the traffic round the followed aircraft in every frame when the area in sight leaves it out', () => {
    // ANTICONGELAMIENTO-3D (2026-11-29): at the orbit's 72° on the ramp the area in sight MapLibre answered left out
    // every other aircraft, so the 3D layer drew only the followed one and a double click had nothing to aim at.
    const { map, seconds, aircraftAt } = renderFollow3d({ appearS: 5 });
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(2);
    const away = map.getCenter().toArray().map((value, index) => value + (index === 0 ? 0.02 : 0));
    const speck = [[away[0], away[1]], [away[0] + 0.001, away[1] + 0.001]];
    vi.spyOn(map, 'getBounds').mockImplementation(() => ({ getWest: () => speck[0][0], getSouth: () => speck[0][1],
      getEast: () => speck[1][0], getNorth: () => speck[1][1] }));
    vi.spyOn(map, 'unproject').mockImplementation(([x, y]) => ({ lng: speck[0][0] + (x > 0 ? 0.001 : 0),
      lat: speck[0][1] + (y > 0 ? 0 : 0.001) }));
    expect(controllerOptions.last?.frameZone, 'the 3D controller reads the area of each frame').toBeTypeOf('function');
    const zone = controllerOptions.last.frameZone();
    const [lng, lat] = aircraftAt().geometry.coordinates;
    // The followed aircraft and 2 km round it (the traffic the person may double-click) are in the frame's area.
    for (const [dLng, dLat] of [[0, 0], [0.02, 0], [-0.02, 0], [0, 0.018], [0, -0.018]]) {
      const [x, y] = [lng + dLng, lat + dLat];
      expect(x >= zone[0][0] && x <= zone[1][0] && y >= zone[0][1] && y <= zone[1][1], `${x}, ${y} in the frame's area`)
        .toBe(true);
    }
  });
});

describe('OccMap «Seguir en 3D» from far away (ANTICONGELAMIENTO-3D)', () => {
  // Flying 30 NM out to an aircraft at cruise, each frame of the fly-in asked MapLibre for another set of tiles and
  // aborted the last one: 120-350 ms long tasks on the owner's GPU. From farther than 5 km the camera jumps.
  const startFrom = (map, aircraftAt, eastDeg) => {
    const [lng, lat] = aircraftAt().geometry.coordinates;
    act(() => { map.jumpTo({ center: [lng + eastDeg, lat], zoom: 11, pitch: 0, bearing: 0 }); });
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
  };

  it('jumps to the orbit at once from a camera far from the aircraft', () => {
    const { map, seconds, aircraftAt } = renderFollow3d();
    // Some 20 km east of the aircraft.
    startFrom(map, aircraftAt, 0.19);
    seconds(0.1);
    // On the aircraft from the first frame (the orbit's own easing a step behind it at some 70 m/s).
    expect(haversineM(map.getCenter().toArray(), aircraftAt().geometry.coordinates)).toBeLessThan(20);
    expect(map.getZoom()).toBeCloseTo(ORBIT_VIEWS.chase.zoom, 1);
    expect(map.getPitch()).toBeCloseTo(ORBIT_VIEWS.chase.pitch, 0);
  });

  it('still flies in from a camera near the aircraft', () => {
    const { map, seconds, aircraftAt } = renderFollow3d();
    // Some 1 km east of the aircraft.
    startFrom(map, aircraftAt, 0.0095);
    seconds(0.1);
    expect(map.getZoom()).toBeLessThan(ORBIT_VIEWS.chase.zoom - 1);
    seconds(2);
    expect(haversineM(map.getCenter().toArray(), aircraftAt().geometry.coordinates)).toBeLessThan(0.5);
    expect(map.getZoom()).toBeCloseTo(ORBIT_VIEWS.chase.zoom, 1);
  });
});

describe('OccMap double click on an aircraft (M4)', () => {
  const AT = { point: { x: 100, y: 100 }, lngLat: { lng: -68.36, lat: 18.57 } };
  const demoUnder = { layer: { id: 'occ-traffic-aviam' }, properties: { id: DEMO_ID, flightKey: KEY.demoArrival } };
  const under = (map, features) => fake.state.setRenderedFeatures(map,
    (_geometry, options) => features.filter(feature => options.layers.includes(feature.layer.id)));

  it('chooses the aircraft and starts «Seguir en 3D» without the zoom of MapLibre; on empty map it zooms as always', () => {
    const onSelect = vi.fn();
    const { map, rerender, seconds } = renderFollow3d({ selection: null, onSelect });
    // On empty map the double click is MapLibre's: one level in, nothing chosen, nothing followed.
    under(map, []);
    const zoom = map.getZoom();
    let prevented;
    act(() => { prevented = fake.state.doubleClick(map, AT); });
    expect(prevented).toBe(false);
    expect(map.getZoom()).toBeCloseTo(zoom + 1, 5);
    expect(onSelect).not.toHaveBeenCalled();
    expect(threeProbe().on).toBe(false);
    // On the aircraft: chosen through the page's onSelect, no zoom, and once the page chooses it, the orbit starts.
    under(map, [demoUnder]);
    const before = map.getZoom();
    act(() => { prevented = fake.state.doubleClick(map, AT); });
    expect(prevented).toBe(true);
    expect(map.getZoom()).toBe(before);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ kind: 'flight', id: KEY.demoArrival });
    expect(threeProbe().on).toBe(false);
    act(() => rerender({ kind: 'flight', id: KEY.demoArrival }));
    expect(threeProbe()).toEqual({ on: true, view: 'close', following: true });
    expect(query().get('follow')).toBe('1');
    // Orbiting, MapLibre's double-click zoom is the orbit's; a double click on the followed aircraft changes nothing.
    seconds(1);
    expect(map.doubleClickZoom.isEnabled()).toBe(false);
    act(() => { prevented = fake.state.doubleClick(map, AT); });
    expect(threeProbe().on).toBe(true);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('on the aircraft already chosen (the first click of the double click chose it) it starts at once', () => {
    const onSelect = vi.fn();
    const { map } = renderFollow3d({ onSelect });
    under(map, [demoUnder]);
    const zoom = map.getZoom();
    let prevented;
    act(() => { prevented = fake.state.doubleClick(map, AT); });
    expect(prevented).toBe(true);
    expect(map.getZoom()).toBe(zoom);
    expect(onSelect).not.toHaveBeenCalled();
    expect(threeProbe()).toEqual({ on: true, view: 'close', following: true });
  });

  // Fix M4: the first click of the double click on another aircraft ends the 3D and starts the ease back; the 3D the
  // double click starts goes back to the view from before the first one, not to that ease partway.
  it('a double click on another aircraft while it follows keeps the view from before the first 3D to go back to', () => {
    // The ease back lasts FOLLOW_3D_RESTORE_MS of the browser's time (performance.now): held here, so a slow run
    // (a second between two acts on a loaded runner) cannot end it before the double click.
    let now = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { map, seconds, root, rerender } = renderFollow3d();
    const before = { center: map.getCenter().toArray(), zoom: map.getZoom(), pitch: map.getPitch() };
    under(map, [demoUnder]);
    act(() => { fake.state.doubleClick(map, AT); });
    expect(threeProbe().on).toBe(true);
    seconds(2);
    // The first click chooses the other aircraft: the 3D ends and flies back; MapLibre's ease is partway, close in.
    act(() => rerender(null));
    expect(threeProbe().on).toBe(false);
    // The double click comes 300 ms into the ease back.
    now += 300;
    const partway = { center: [-68.3601, 18.5701], zoom: 19.5, pitch: 70 };
    act(() => { map.jumpTo(partway); });
    act(() => rerender({ kind: 'flight', id: KEY.demoArrival }));
    act(() => { fake.state.doubleClick(map, AT); });
    expect(threeProbe()).toEqual({ on: true, view: 'close', following: true });
    seconds(2);
    fireEvent(root, createEvent.keyDown(root, { key: 'Escape' }));
    const back = map.cameraCalls.filter(call => call.method === 'easeTo').at(-1).options;
    expect(haversineM(back.center, before.center)).toBeLessThan(1);
    expect(back.zoom).toBeCloseTo(before.zoom, 6);
    expect(back.pitch).toBeCloseTo(before.pitch, 6);
  });

  // SEG-04 (QA-SEGUIR3D, 2026-11-29): Next's router takes a URL write later. The first click of the double click
  // chooses the other aircraft (the 3D of the first ends: follow=0 written), the double click starts its own (follow=1
  // written) before either lands: the 3D follows the new aircraft, with its panel and follow mode on.
  it('a double click on another aircraft while it follows hands the 3D over to it, the URL landing late (SEG-04)', () => {
    const router = globalThis.__nextRouterMock;
    const replace = router.replace;
    const queued = [];
    router.replace = href => { queued.push(href); };
    const land = () => act(() => {
      const href = queued.splice(0).at(-1);
      if (!href) return;
      window.history.replaceState({}, '', href);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    try {
      const follow = renderFollow3d({ live: true });
      const { map, seconds, rerender } = follow;
      under(map, [demoUnder]);
      act(() => { fake.state.doubleClick(map, AT); });
      land();
      seconds(2);
      expect(threeProbe()).toEqual({ on: true, view: 'close', following: true });
      // The first click: the page chooses the overflight; then the double click on it, both URL writes still queued.
      const other = { layer: { id: 'occ-traffic-other' }, properties: { id: `h:${OVERFLIGHT}`, hex: OVERFLIGHT } };
      act(() => rerender({ kind: 'aircraft', id: OVERFLIGHT }));
      under(map, [other]);
      act(() => { fake.state.doubleClick(map, AT); });
      seconds(1);
      land();
      seconds(2);
      expect(threeProbe()).toEqual({ on: true, view: 'close', following: true });
      expect(query().get('follow')).toBe('1');
      const panel = screen.getByTestId('follow-3d-panel');
      expect(within(panel).getByRole('heading', { level: 2 })).toHaveTextContent('ZZZ804');
      // The camera is on the overflight, not on its way back to the view from before: where this frame draws it (C4F).
      expect(haversineM(map.getCenter().toArray(), motionAt(follow, `h:${OVERFLIGHT}`))).toBeLessThan(5);
      // 10 December 2026: a real aircraft, played back a few seconds behind the clock, and followed there.
      const drawnAt = follow.motion.sampleOne(`h:${OVERFLIGHT}`, follow.server.at).drawnAt;
      expect(drawnAt).toBe(follow.motion.drawnInstantOfHex(OVERFLIGHT, follow.server.at));
      expect(follow.server.at - drawnAt).toBeGreaterThanOrEqual(2_500);
    } finally {
      router.replace = replace;
    }
  });

  it('a 3D started once the ease back is over keeps the camera it starts from', () => {
    let now = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { map, seconds, root, rerender } = renderFollow3d();
    under(map, [demoUnder]);
    act(() => { fake.state.doubleClick(map, AT); });
    seconds(1);
    act(() => rerender(null));
    now += 1_500;
    const later = { center: [-68.3601, 18.5701], zoom: 17.25, pitch: 30 };
    act(() => { map.jumpTo(later); });
    act(() => rerender({ kind: 'flight', id: KEY.demoArrival }));
    act(() => { fake.state.doubleClick(map, AT); });
    seconds(1);
    fireEvent(root, createEvent.keyDown(root, { key: 'Escape' }));
    const back = map.cameraCalls.filter(call => call.method === 'easeTo').at(-1).options;
    expect(haversineM(back.center, later.center)).toBeLessThan(1);
    expect(back.zoom).toBeCloseTo(later.zoom, 6);
  });

  it('another choice before the page chooses the aircraft forgets the waiting «Seguir en 3D»', () => {
    const onSelect = vi.fn();
    const { map, rerender } = renderFollow3d({ selection: null, onSelect });
    // Asked for the aircraft, then the page chose something else first: the waiting «Seguir en 3D» is forgotten.
    under(map, [demoUnder]);
    act(() => { fake.state.doubleClick(map, AT); });
    act(() => rerender({ kind: 'stand', id: 'A6' }));
    act(() => rerender({ kind: 'flight', id: KEY.demoArrival }));
    expect(threeProbe().on).toBe(false);
  });
});


describe('OccMap «Muy cerca» and the ultra zoom (M4)', () => {
  const AT = { point: { x: 100, y: 100 }, lngLat: { lng: -68.36, lat: 18.57 } };
  const demoUnder = { layer: { id: 'occ-traffic-aviam' }, properties: { id: DEMO_ID, flightKey: KEY.demoArrival } };
  const marked = (map, key) => map.layers.filter(layer => layer.metadata?.[key] !== undefined).map(layer => layer.id);
  const shown = (map, id) => map.getLayer(id).layout?.visibility ?? 'visible';
  // What the layers menu gives a marked layer: as the unmarked layers of its group (the rings, centrelines and night).
  const asGroup = (map, id) => {
    const group = map.getLayer(id).metadata['occ:group'];
    const sibling = map.layers.find(layer => layer.metadata?.['occ:group'] === group && !layer.metadata['occ:closeUp']
      && !layer.id.startsWith('slot-'));
    return sibling ? shown(map, sibling.id) : null;
  };

  it('the double click flies in close behind the tail past zoom 19.5, hides the crowding labels and gives all back', () => {
    const { map, seconds, root } = renderFollow3d();
    const hidden = marked(map, 'occ:closeUp');
    const narrowed = marked(map, 'occ:closeUpFilter');
    // Every tag, the selection rings, the stand designators and the references' words; the trails, estimated rings and
    // «Demo» plates keep all but the followed aircraft's (nothing of its own sits on its model's tail).
    expect(hidden).toEqual(expect.arrayContaining(['occ-traffic-tags-other', 'occ-traffic-tags', 'occ-traffic-selected-ring',
      'occ-selection-ring', 'occ-reference-arp']));
    expect(narrowed).toEqual(expect.arrayContaining(['occ-trails-live', 'occ-traffic-estimated-ring', 'occ-traffic-demo-plate']));
    const own = Object.fromEntries(narrowed.map(id => [id, map.getFilter(id)]));
    const notSelected = ['!=', ['get', 'selected'], true];
    const narrowedOf = id => (own[id] == null ? notSelected : ['all', own[id], notSelected]);
    const before = Object.fromEntries(hidden.map(id => [id, shown(map, id)]));
    fake.state.setRenderedFeatures(map, (_geometry, options) => [demoUnder]
      .filter(feature => options.layers.includes(feature.layer.id)));
    act(() => { fake.state.doubleClick(map, AT); });
    expect(threeProbe()).toEqual({ on: true, view: 'close', following: true });
    expect(screen.getByRole('radio', { name: 'Muy cerca' })).toHaveAttribute('aria-checked', 'true');
    expect(map.getMaxZoom()).toBe(ORBIT.maxZoom);
    seconds(3);
    expect(map.getZoom()).toBeGreaterThan(CLOSE_UP_ZOOM);
    expect(map.getPitch()).toBeCloseTo(ORBIT_VIEWS.close.pitch, 0);
    for (const id of hidden) expect(shown(map, id), id).toBe('none');
    for (const id of narrowed) expect(map.getFilter(id), id).toEqual(narrowedOf(id));
    // «Persecución» goes back under 19.5: the labels come back while it still follows.
    act(() => { screen.getByRole('radio', { name: 'Persecución' }).click(); });
    seconds(3);
    expect(map.getZoom()).toBeLessThan(CLOSE_UP_ZOOM);
    const grouped = hidden.filter(id => asGroup(map, id) !== null);
    expect(grouped).toEqual(expect.arrayContaining(['occ-night-label', 'occ-reference-centreline-label']));
    for (const id of grouped) expect(shown(map, id), id).toBe(asGroup(map, id));
    for (const id of narrowed) expect(map.getFilter(id) ?? null, id).toEqual(own[id] ?? null);
    // Close again, then Esc: the labels and the map's own zoom limit come back.
    act(() => { screen.getByRole('radio', { name: 'Muy cerca' }).click(); });
    seconds(3);
    expect(shown(map, hidden[0])).toBe('none');
    fireEvent(root, createEvent.keyDown(root, { key: 'Escape' }));
    expect(threeProbe().on).toBe(false);
    for (const id of hidden) expect(shown(map, id), id).toBe(before[id]);
    for (const id of narrowed) expect(map.getFilter(id) ?? null, id).toEqual(own[id] ?? null);
    expect(map.getMaxZoom()).toBe(19.5);
  });

  it('zoomed in all the way, the camera stops short of the model, under 22 on this map, and backs off at once', () => {
    const { map, seconds } = renderFollow3d();
    fake.state.setRenderedFeatures(map, (_geometry, options) => [demoUnder]
      .filter(feature => options.layers.includes(feature.layer.id)));
    act(() => { fake.state.doubleClick(map, AT); });
    seconds(3);
    const close = map.getZoom();
    const camera = within(screen.getByRole('region', { name: 'Cámara' }));
    for (let step = 0; step < 12; step += 1) act(() => { camera.getByRole('button', { name: 'Acercar' }).click(); });
    seconds(3);
    // The demo airliner on a map 900 px high: MapLibre's camera would stand some 24 m from its middle at 22.
    const closest = map.getZoom();
    expect(closest).toBeGreaterThan(close);
    expect(closest).toBeLessThan(ORBIT.maxZoom);
    expect(closest).toBeGreaterThan(closeChaseZoom({ lengthM: 38, latDeg: 18.57, viewportHeightPx: 900 }));
    act(() => { camera.getByRole('button', { name: 'Alejar' }).click(); });
    seconds(3);
    expect(map.getZoom()).toBeCloseTo(closest - ORBIT.zoomStep, 2);
  });
});

// R4-SEGUIR (QA of 2026-11-29): «Seguir» works on an aircraft «Sin actualizar desde…», a drag to orbit never chooses
// what is under its release, and the 2D «Seguir» keeps the aircraft out from under its own data block.
describe('OccMap «Seguir» that always follows and never ends on its own (R4-SEGUIR)', () => {
  const heldAt = situation => {
    const item = situation.aircraft.find(entry => entry.id === DEMO_ID);
    return [item.lon, item.lat];
  };

  it('follows in 3D an aircraft the motion no longer draws where it was last seen, its flight in the panel', () => {
    const { map, seconds, aircraftAt, situation, root } = renderFollow3d({ dropped: true });
    seconds(1);
    expect(aircraftAt()).toBeUndefined();
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    expect(threeProbe()).toEqual({ on: true, view: 'chase', following: true });
    // Never «Seguimiento en 3D de —»: the panel opens with its flight.
    const title = within(screen.getByTestId('follow-3d-panel')).getByRole('heading', { level: 2 }).textContent;
    expect(title).toMatch(/^Seguimiento en 3D de \S/);
    expect(title).not.toMatch(/—$/);
    seconds(2);
    // Drawn, and the camera on it, at its last known position.
    expect(aircraftAt().geometry.coordinates).toEqual(heldAt(situation));
    expect(haversineM(map.getCenter().toArray(), heldAt(situation))).toBeLessThan(0.5);
    // Ended, it is no longer drawn.
    fireEvent(root, createEvent.keyDown(root, { key: 'Escape' }));
    seconds(1);
    expect(aircraftAt()).toBeUndefined();
  });

  it('follows in 2D an aircraft the motion no longer draws where it was last seen', () => {
    const { map, seconds, aircraftAt, situation } = renderFollow3d({ dropped: true });
    seconds(1);
    const before = haversineM(map.getCenter().toArray(), heldAt(situation));
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    expect(threeProbe().following).toBe(true);
    seconds(4);
    expect(aircraftAt().geometry.coordinates).toEqual(heldAt(situation));
    expect(haversineM(map.getCenter().toArray(), heldAt(situation))).toBeLessThan(Math.max(before / 2, 50));
  });

  it('disables «Seguir» and «Seguir en 3D» for a chosen flight with no position at all, saying why', () => {
    const { seconds } = renderFollow3d({ selection: { kind: 'flight', id: 'p:sin-posicion' }, rail: true });
    seconds(1);
    expect(screen.getByTestId('follow-blocked').textContent).toBe('noPosition');
    const why = 'No se puede seguir: el vuelo elegido no tiene ninguna posición conocida en el mapa.';
    for (const name of [/Seguir$/, /Seguir en 3D$/]) {
      const button = screen.getByRole('button', { name });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('title', why);
    }
    // Nothing chosen: the usual «Elige un avión…».
    cleanup();
    renderFollow3d({ selection: null, rail: true });
    expect(screen.getByTestId('follow-blocked').textContent).toBe('');
    expect(screen.getByRole('button', { name: /Seguir$/ })).toHaveAttribute('title', 'Elige un avión del mapa para seguirlo.');
  });

  it('a drag to orbit released over an aircraft chooses nothing and keeps following; a click still chooses', () => {
    const onSelect = vi.fn();
    const { map, seconds } = renderFollow3d({ onSelect, live: true });
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    seconds(2);
    const other = { layer: { id: 'occ-traffic-other' }, properties: { id: `h:${OVERFLIGHT}`, hex: OVERFLIGHT } };
    fake.state.setRenderedFeatures(map,
      (_geometry, options) => [other].filter(feature => options.layers.includes(feature.layer.id)));
    const at = (x, y) => ({ point: { x, y }, lngLat: map.unproject([x, y]) });
    // The QA's drag: pressed at 502,361, the follow's frames running, released 200 px away over the other aircraft.
    act(() => fake.state.emit(map, 'mousedown', at(502, 361)));
    seconds(0.3);
    act(() => fake.state.emit(map, 'mousemove', at(602, 361)));
    seconds(0.3);
    act(() => fake.state.emit(map, 'click', at(702, 361)));
    seconds(1);
    expect(onSelect).not.toHaveBeenCalled();
    expect(threeProbe()).toMatchObject({ on: true, following: true });
    // A click (pressed and released in place) still chooses what is under it.
    act(() => fake.state.emit(map, 'mousedown', at(702, 361)));
    act(() => fake.state.emit(map, 'click', at(702, 361)));
    expect(onSelect).toHaveBeenCalledWith({ kind: 'aircraft', id: OVERFLIGHT });
  });

  it('frames the 2D follow out from under the docked data block, and gives the room back when it goes', () => {
    const { map, seconds } = renderFollow3d();
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    seconds(4);
    const lastJump = () => map.cameraCalls.filter(call => call.method === 'jumpTo').at(-1)?.options ?? null;
    const without = lastJump();
    expect(without).not.toBeNull();
    // The block docked at the top left: the camera looks north of where it looked, by half the room it takes at the
    // top, so the aircraft is drawn below the block, never beneath it.
    probeBlock.rect = { left: 12, top: 12, right: 1100, bottom: 312 };
    act(() => { screen.getByRole('button', { name: 'block' }).click(); });
    seconds(4);
    const withBlock = lastJump();
    const padding = followBlockPadding({ top: 0, right: 0, bottom: 0, left: 0 }, { width: 1440, height: 900 },
      probeBlock.rect);
    expect(padding.top).toBeGreaterThan(0);
    const pxPerDegLat = (512 * 2 ** withBlock.zoom) / 360 / Math.cos((withBlock.center[1] * Math.PI) / 180);
    expect((withBlock.center[1] - without.center[1]) * pxPerDegLat).toBeGreaterThan(padding.top / 2 - 40);
    // The map's own padding stays the stage insets: the block's room is in the centre only.
    expect(map.padding).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    // The block gone, the framing comes back.
    probeBlock.rect = null;
    act(() => { screen.getByRole('button', { name: 'block' }).click(); });
    seconds(4);
    // (The aircraft flies on meanwhile: a few pixels at this zoom.)
    expect((withBlock.center[1] - lastJump().center[1]) * pxPerDegLat).toBeGreaterThan(padding.top / 2 - 40);
  });

  it('frames the 2D follow over the key of the map at the bottom left (CN-74), and gives the room back when it goes', () => {
    const { map, seconds } = renderFollow3d();
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    seconds(4);
    const lastJump = () => map.cameraCalls.filter(call => call.method === 'jumpTo').at(-1)?.options ?? null;
    const without = lastJump();
    expect(without).not.toBeNull();
    // The altitude scale at the bottom left, the credit under it: the camera looks south of where it looked, by half
    // the room the key takes at the bottom, so the aircraft is drawn over the key, never beneath it.
    probeBlock.key = { left: 12, top: 790, right: 492, bottom: 856 };
    act(() => { screen.getByRole('button', { name: 'key' }).click(); });
    seconds(4);
    const withKey = lastJump();
    const padding = followKeyPadding({ top: 0, right: 0, bottom: 0, left: 0 }, { width: 1440, height: 900 },
      probeBlock.key);
    expect(padding.bottom).toBe(900 - 790 + STAGE_INSET_GAP_PX);
    const pxPerDegLat = (512 * 2 ** withKey.zoom) / 360 / Math.cos((withKey.center[1] * Math.PI) / 180);
    expect((without.center[1] - withKey.center[1]) * pxPerDegLat).toBeGreaterThan(padding.bottom / 2 - 40);
    // The map's own padding stays the stage insets: the key's room is in the centre only.
    expect(map.padding).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    probeBlock.key = null;
    act(() => { screen.getByRole('button', { name: 'key' }).click(); });
    seconds(4);
    // (The aircraft flies on meanwhile: a few pixels at this zoom.)
    expect((lastJump().center[1] - withKey.center[1]) * pxPerDegLat).toBeGreaterThan(padding.bottom / 2 - 40);
  });

  // C4F (7-dic, CM9007/CM9009 a saltos): with the 3D layer not animating the traffic (no WebGL here), the followed
  // aircraft is still taken from the keyframes of the last write every frame, so the camera moves every frame and not
  // only at the 2 to 15 writes a second.
  it('moves the 3D camera with the followed aircraft in every frame between two writes, the layer not animating (C4F)', () => {
    const { map, server, frames, aircraftAt } = renderFollow3d();
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    const frame = () => {
      server.at += 16;
      return frames.run();
    };
    for (let count = 0; count < 125; count += 1) frame();
    const samples = [];
    for (let count = 0; count < 62; count += 1) {
      const plans = controllerOptions.plans;
      expect(frame()).toBeGreaterThan(0);
      samples.push({ written: controllerOptions.plans !== plans, center: map.getCenter().toArray() });
    }
    const between = samples.slice(1).map((sample, index) => ({ ...sample, moved: haversineM(sample.center,
      samples[index].center) })).filter(sample => !sample.written).map(sample => sample.moved);
    // Most frames fall between two writes of the traffic: the camera moved in each of them.
    expect(between.length).toBeGreaterThan(20);
    for (const moved of between) expect(moved).toBeGreaterThan(0.01);
  });

  it('frames the 2D «Seguir» on the followed aircraft where each frame draws it, between the writes too (C4F)', () => {
    const { server, frames, aircraftAt } = renderFollow3d();
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    expect(threeProbe().following).toBe(true);
    const frame = () => {
      server.at += 16;
      return frames.run();
    };
    for (let count = 0; count < 125; count += 1) frame();
    const framings = [];
    const plans = controllerOptions.plans;
    for (let count = 0; count < 62; count += 1) {
      const before = followCameraSpy.fn.mock.calls.length;
      // The frames keep coming while the followed aircraft moves, converged or not.
      expect(frame()).toBeGreaterThan(0);
      const call = followCameraSpy.fn.mock.calls.slice(before).at(-1);
      if (call) framings.push({ aircraft: [call[0].aircraft.lon, call[0].aircraft.lat] });
    }
    expect(framings.length).toBeGreaterThan(50);
    const aimed = framings.map(({ aircraft }) => aircraft);
    const distinct = new Set(aimed.map(point => point.join(','))).size;
    const written = controllerOptions.plans - plans;
    expect(written).toBeGreaterThan(0);
    // The framing moves every frame, many more times than the GeoJSON is written.
    expect(distinct).toBeGreaterThan(written * 2);
    expect(distinct).toBeGreaterThan(50);
  });

  // C4F step 2 (7-dic: a doubled «CM9007» tag, a blinking ring): with the layer not animating the traffic, the followed
  // aircraft's GeoJSON point (its silhouette, tag, rings and «Demo» plate) moves where the frame draws it between two
  // writes too, as the chosen route does: at most every 100 ms (CN-18, review: never every frame, each write lays out
  // the whole traffic source again); the rest of the traffic keeps the writes' pace.
  it('moves the followed aircraft\'s GeoJSON marks with the 3D camera between two writes, never every frame (C4F)', () => {
    const { frames, server, aircraftAt, map } = renderFollow3d({ live: true });
    act(() => { screen.getByRole('button', { name: 'start' }).click(); });
    const frame = () => {
      server.at += 16;
      return frames.run();
    };
    for (let count = 0; count < 125; count += 1) frame();
    const source = map.getSource('occ-traffic');
    const samples = [];
    for (let count = 0; count < 62; count += 1) {
      const plans = controllerOptions.plans;
      const calls = source.updateDataCalls.length;
      expect(frame()).toBeGreaterThan(0);
      samples.push({ written: controllerOptions.plans !== plans, point: aircraftAt().geometry.coordinates,
        diffs: source.updateDataCalls.slice(calls) });
    }
    const between = samples.slice(1).map((sample, index) => ({ ...sample,
      moved: haversineM(sample.point, samples[index].point) })).filter(sample => !sample.written);
    expect(between.length).toBeGreaterThan(20);
    const marks = between.filter(sample => sample.diffs.length > 0);
    // About a second: the marks move between the writes several times, at most ten (every 100 ms), not every frame.
    expect(marks.length).toBeGreaterThanOrEqual(4);
    expect(marks.length).toBeLessThanOrEqual(11);
    for (const sample of marks) expect(sample.moved).toBeGreaterThan(0.01);
    // The whole second, the traffic source: the writes of CN-18 plus the followed marks' ten at most.
    const written = samples.filter(sample => sample.written).length;
    expect(samples.reduce((sum, sample) => sum + sample.diffs.length, 0)).toBeLessThanOrEqual(written + 11);
    for (const sample of between) {
      // One feature, the followed one: nothing else of the traffic is written between the writes.
      for (const diff of sample.diffs) {
        expect(diff.add).toEqual([]);
        expect(diff.remove).toEqual([]);
        expect(diff.update.map(change => change.id)).toEqual([DEMO_ID]);
      }
    }
  });

  // «Siempre fluido» (9 December 2026): with the animation effects of Windows off, Chrome asks for reduced motion, and the
  // loop ticked once a second: the 2D «Seguir» framed the aircraft where its write drew it and its marks waited for the
  // writes. The frames run as they do without it now, and the watchdog of «Seguir en 3D» hears them.
  it('under reduced motion frames the followed aircraft where each frame draws it and moves its marks (C4F)', () => {
    vi.stubGlobal('matchMedia', media => ({ matches: media === '(prefers-reduced-motion: reduce)', addEventListener() {},
      removeEventListener() {} }));
    const { server, frames, aircraftAt } = renderFollow3d();
    expect(controllerOptions.last.reducedMotion()).toBe(false);
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    const frame = () => {
      server.at += 16;
      return frames.run();
    };
    for (let count = 0; count < 125; count += 1) frame();
    const aimed = new Set();
    const points = new Set();
    const plans = controllerOptions.plans;
    for (let count = 0; count < 62; count += 1) {
      const before = followCameraSpy.fn.mock.calls.length;
      // The browser's frames, 16 ms apart, keep coming while the followed aircraft moves.
      expect(frame()).toBeGreaterThan(0);
      const call = followCameraSpy.fn.mock.calls.slice(before).at(-1);
      if (call) aimed.add(`${call[0].aircraft.lon},${call[0].aircraft.lat}`);
      points.add(aircraftAt().geometry.coordinates.join(','));
    }
    const written = controllerOptions.plans - plans;
    expect(written).toBeGreaterThan(0);
    // The framing moves every frame, many more times than the GeoJSON is written; the marks between the writes too.
    expect(aimed.size).toBeGreaterThan(50);
    expect(aimed.size).toBeGreaterThan(written * 2);
    expect(points.size).toBeGreaterThan(written);
  });

  it('keeps the followed aircraft\'s GeoJSON marks near where the 2D «Seguir» frames it, never writing every frame (C4F)', () => {
    const { server, frames, aircraftAt, map } = renderFollow3d();
    const source = map.getSource('occ-traffic');
    act(() => { screen.getByRole('button', { name: 'follow2d' }).click(); });
    const frame = () => {
      server.at += 16;
      return frames.run();
    };
    for (let count = 0; count < 125; count += 1) frame();
    const gaps = [];
    const points = new Set();
    const plans = controllerOptions.plans;
    const calls = source.updateDataCalls.length;
    for (let count = 0; count < 62; count += 1) {
      const before = followCameraSpy.fn.mock.calls.length;
      frame();
      const call = followCameraSpy.fn.mock.calls.slice(before).at(-1);
      const point = aircraftAt().geometry.coordinates;
      points.add(point.join(','));
      if (call) gaps.push(haversineM([call[0].aircraft.lon, call[0].aircraft.lat], point)
        / metresPerPixel(map.getZoom(), point[1]));
    }
    const written = controllerOptions.plans - plans;
    expect(written).toBeGreaterThan(0);
    expect(gaps.length).toBeGreaterThan(50);
    // The marks stay near the aircraft the camera frames (what it moves in 100 ms, about a pixel at this zoom), not
    // where the last write left it.
    for (const gap of gaps) expect(gap).toBeLessThan(1.5);
    // More points than writes of the traffic, but the source is not written every frame (CN-18, review): the writes
    // plus the followed marks' ten a second at most.
    expect(points.size).toBeGreaterThan(written);
    expect(source.updateDataCalls.length - calls).toBeLessThanOrEqual(written + 11);
  });
});
