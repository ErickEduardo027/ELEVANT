import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSimulatedOccMapAdapter } from '../../services/occMapService';
import { administratorAccess, DepartmentAccessProvider } from '../access/DepartmentAccessContext';
import { DepartmentPermissionCodes } from '../access/testAccess';
import { createOccShellValue, OccShellTestProvider } from '../admin-occ/shell/testing/occShellFixtures';
import { haversineM } from './airport/geo';
import { landedMemory } from './core/airborneMemory';
import { PUJ_ARP } from './core/cameraPresets';
import { sampleTrajectory } from './kinematics/estimator';
import { createAirfieldPictures } from './testing/airfieldPictures';
import {
  createAirPicture, createCirclePicture, createMapFlights, createTrafficScenario, TRAFFIC_FLIGHT_KEY as KEY,
  TRAFFIC_HEX as HEX, TRAFFIC_NOON, TRAFFIC_STATION_ID,
} from './testing/trafficFixtures';
import {
  AIRFIELD_LOOK_AGE_MS, airPictureDelayMs, MAP_PERMISSIONS, PING_MIN_INTERVAL_MS, useMapSituation,
} from './useMapSituation';

const NOON = Date.parse(TRAFFIC_NOON);
const ACCESS = administratorAccess('operations', DepartmentPermissionCodes.operations);
const member = permissions => ({ ...ACCESS, kind: 'Member', canManageDepartmentUsers: false, permissions });
const WITHOUT_MAP = member(ACCESS.permissions.filter(code => !MAP_PERMISSIONS.includes(code)));
const refused = (status, code) => Object.assign(new Error('refused'), { status, code });
// A server that reads only the whole circle, at its pace of 10 s.
const atServerPace = () => createTrafficScenario({ picture: createCirclePicture() });

let visibility = 'visible';
function setVisibility(state) {
  visibility = state;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}

// Moves the fake clock and lets every answer and render that falls due settle.
const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function setup(props = {}, { access = ACCESS, shell = createOccShellValue(), scenario = createTrafficScenario(),
  service } = {}) {
  const adapter = service ?? createSimulatedOccMapAdapter({ scenario });
  const wrapper = ({ children }) => (
    <DepartmentAccessProvider initialAccess={access} load={vi.fn().mockResolvedValue(access)} observe={false}>
      <OccShellTestProvider value={shell}>{children}</OccShellTestProvider>
    </DepartmentAccessProvider>
  );
  const hook = renderHook(current => useMapSituation(current),
    { wrapper, initialProps: { stationId: TRAFFIC_STATION_ID, service: adapter, ...props } });
  return { ...hook, adapter, shell };
}

const readsOf = (adapter, read) => adapter.calls.filter(call => call.read === read);
const countOf = (adapter, read) => readsOf(adapter, read).length;
const airTraffic = shell => shell.sourceStore.getSnapshot().find(item => item.id === 'airTraffic') ?? null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(NOON);
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});

afterEach(() => {
  cleanup();
  landedMemory.clear();
  delete document.visibilityState;
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useMapSituation (contracts 1.3 and 2.7)', () => {
  it('asks the air picture with trails=short once, then none, every refreshAfterSeconds', async () => {
    const { adapter, result, rerender } = setup({}, { scenario: atServerPace() });
    await flush();
    expect(readsOf(adapter, 'airPicture').map(call => call.trails)).toEqual(['short']);
    expect(result.current.status).toBe('success');
    // The short trail drew the ELEVANT arrival's trail at once.
    expect(result.current.trails.features.map(feature => feature.properties.hex)).toEqual([HEX.arrival]);

    await flush(30_000);
    const pictures = readsOf(adapter, 'airPicture');
    expect(pictures.map(call => call.trails)).toEqual(['short', 'none', 'none', 'none']);
    expect(pictures.map(call => call.at - NOON)).toEqual([0, 10_000, 20_000, 30_000]);
    expect(pictures.every(call => call.stationId === TRAFFIC_STATION_ID)).toBe(true);
    expect(result.current.picture).toMatchObject({ status: 'Live', refreshAfterSeconds: 10 });

    // Another station asks its own short trail first, and starts its trails again.
    const other = '5a000000-0000-4000-8000-000000000002';
    rerender({ stationId: other, service: adapter });
    await flush(10_000);
    expect(readsOf(adapter, 'airPicture').filter(call => call.stationId === other).map(call => call.trails))
      .toEqual(['short', 'none']);
    expect(result.current.picture.stationId).toBe(other);
  });

  it('never asks faster than refreshAfterSeconds', async () => {
    const slow = setup({}, { scenario: createTrafficScenario({ picture: createAirPicture({ refreshAfterSeconds: 30 }) }) });
    await flush(95_000);
    expect(readsOf(slow.adapter, 'airPicture').map(call => call.at - NOON)).toEqual([0, 30_000, 60_000, 90_000]);
    cleanup();

    // While the server warms up it asks again in 2 s, and the hook follows it.
    const warmingStart = Date.now();
    const warming = setup({}, { scenario: createTrafficScenario({ picture: createAirPicture({ status: 'Warming' }) }) });
    await flush(5_000);
    expect(readsOf(warming.adapter, 'airPicture').map(call => call.at - warmingStart)).toEqual([0, 2_000, 4_000]);
    cleanup();

    // Failed reads wait longer each time: 20 s, 40 s, then a minute at most.
    const simulated = createSimulatedOccMapAdapter({ scenario: createTrafficScenario() });
    const asked = [];
    const failing = { ...simulated, getAirPicture: vi.fn(async () => {
      asked.push(Date.now());
      throw refused(503);
    }) };
    const failingStart = Date.now();
    const down = setup({}, { service: failing });
    await flush(185_000);
    expect(asked.map(at => at - failingStart)).toEqual([0, 20_000, 60_000, 120_000, 180_000]);
    // The flights answered all along: the map keeps them, and only the source says that the traffic is offline.
    expect(down.result.current).toMatchObject({ status: 'success', picture: null, sourceState: 'offline' });
    expect(down.result.current.situation.flights).toHaveLength(8);
  });

  it('asks every 2 s while the server reads the airfield, also right after a read of the whole circle, and every 10 s from 20 s after the last airfield read (CN-31, 10 December 2026)', async () => {
    // The server reads the whole circle at −5 s, 5 s, 15 s… and the airfield from 3 s after each of those reads, until
    // the airfield reads stop at 30 s.
    const pictures = createAirfieldPictures({ airfieldUntil: NOON + 30_000 });
    // The picture right after a read of the whole circle carries no airfield read: alone it would wait 5 s, until that
    // read is 6 s old and can tell (11 December 2026).
    expect(airPictureDelayMs(pictures({ nowMs: NOON + 6_000 }))).toBe(5_000);
    expect(airPictureDelayMs(pictures({ nowMs: NOON + 8_000 }))).toBe(2_000);
    const { adapter, result } = setup({}, { scenario: createTrafficScenario({ picture: pictures }) });
    await flush(75_000);
    // Every 2 s up to 50 s, held after the reads of the whole circle (6 s, 16 s, 26 s) by the airfield read seen before;
    // the last one came at 28 s, so the read at 50 s, 22 s later, is held no more. Its read of the whole circle is 5 s
    // old, too young to tell: one more at 52 s, and then every 10 s.
    expect(readsOf(adapter, 'airPicture').map(call => call.at - NOON))
      .toEqual([...Array.from({ length: 27 }, (_, index) => index * 2_000), 62_000, 72_000]);
    expect(result.current.status).toBe('success');
  });

  it('a map opened right after a read of the whole circle asks again when that read is 6 s old, and then every 2 s (11 December 2026)', async () => {
    // The server read the whole circle a second before the map opened; its airfield reads show from 3 s after it. With
    // a wait of 10 s, the length of the server's own cycle, every read of the map would land in that same moment.
    const { adapter } = setup({}, { scenario: createTrafficScenario({
      picture: createAirfieldPictures({ circleFrom: NOON - 1_000 }) }) });
    await flush(21_000);
    expect(readsOf(adapter, 'airPicture').map(call => call.at - NOON))
      .toEqual([0, AIRFIELD_LOOK_AGE_MS - 1_000, 7_000, 9_000, 11_000, 13_000, 15_000, 17_000, 19_000, 21_000]);
  });

  it('a new station starts the airfield pace again: its first picture, too young to tell, is asked again when its read of the whole circle is 6 s old', async () => {
    const { adapter, rerender } = setup({}, { scenario: createTrafficScenario({ picture: createAirfieldPictures() }) });
    await flush(5_500);
    expect(readsOf(adapter, 'airPicture').map(call => call.at - NOON)).toEqual([0, 2_000, 4_000]);
    // The other station's first picture comes half a second after a read of the whole circle (at 5 s), with no airfield
    // read yet; the one the first station saw at 4 s does not hold its pace (it would ask again at 7.5 s).
    const other = '5a000000-0000-4000-8000-000000000002';
    rerender({ stationId: other, service: adapter });
    await flush(11_000);
    expect(readsOf(adapter, 'airPicture').filter(call => call.stationId === other).map(call => call.at - NOON))
      .toEqual([5_500, 11_000, 13_000, 15_000]);
  });

  it('pauses both reads while the tab is hidden and reads once when it shows again', async () => {
    const { adapter, shell } = setup({}, { scenario: atServerPace() });
    await flush();
    const counts = () => ({ airPicture: countOf(adapter, 'airPicture'), mapFlights: countOf(adapter, 'mapFlights'),
      ping: countOf(adapter, 'ping') });
    expect(counts()).toEqual({ airPicture: 1, mapFlights: 1, ping: 1 });

    setVisibility('hidden');
    await flush(120_000);
    act(() => shell.announce(['occ_planning']));
    await flush(5_000);
    expect(counts()).toEqual({ airPicture: 1, mapFlights: 1, ping: 1 });

    setVisibility('visible');
    await flush();
    // One picture, one flights read for the poll and the announcement it missed, and the clock asked again.
    expect(counts()).toEqual({ airPicture: 2, mapFlights: 2, ping: 2 });
    await flush(9_000);
    expect(counts()).toEqual({ airPicture: 2, mapFlights: 2, ping: 2 });

    // Back after a short absence the clock is not asked again.
    setVisibility('hidden');
    await flush(PING_MIN_INTERVAL_MS - 20_000);
    setVisibility('visible');
    await flush();
    expect(counts().ping).toBe(2);
  });

  it('re-reads the flights on occ_planning at most once every 3 s and every 60 s otherwise', async () => {
    const { adapter, shell } = setup({}, { scenario: atServerPace() });
    await flush(10_000);
    expect(countOf(adapter, 'mapFlights')).toBe(1);

    for (const wait of [0, 200, 200, 200, 200]) {
      await flush(wait);
      act(() => shell.announce(['occ_planning']));
    }
    // One read at once, one trailing read for the other four.
    expect(countOf(adapter, 'mapFlights')).toBe(2);
    await flush(3_000);
    expect(readsOf(adapter, 'mapFlights').map(call => call.at - NOON)).toEqual([0, 10_000, 13_000]);
    // Other resources are not the map's business.
    act(() => shell.announce(['notifications', 'occ_review']));
    await flush(56_000);
    expect(countOf(adapter, 'mapFlights')).toBe(3);
    // The safety poll, a minute after the last read.
    await flush(4_000);
    expect(readsOf(adapter, 'mapFlights').map(call => call.at - NOON)).toEqual([0, 10_000, 13_000, 73_000]);
    // The air picture keeps its own pace.
    expect(readsOf(adapter, 'airPicture').map(call => call.at - NOON).slice(0, 3)).toEqual([0, 10_000, 20_000]);
  });

  it('carries Disabled, Unavailable, Stale and Warming as data, never as an error', async () => {
    // Without live traffic the AVIAM flights F-1 draws are estimated from the schedule (PR M6): ZZ161 approaching,
    // ZZ300 parked, ZZ500 en route, ZZ700 leaving and the demo flight. A Stale picture still draws its six fixes, ZZ161
    // among them.
    const cases = [
      ['Disabled', 'not_configured', 'unconfigured', 0, 5],
      ['Unavailable', 'provider_error', 'offline', 0, 5],
      ['Stale', 'provider_error', 'delayed', 6, 4],
      ['Warming', null, 'idle', 0, 5],
    ];
    for (const [status, reason, source, fixes, estimated] of cases) {
      const shell = createOccShellValue();
      const { result } = setup({}, { shell, scenario: createTrafficScenario({ picture: createAirPicture({ status }) }) });
      await flush();
      expect(result.current.status, status).toBe('success');
      expect(result.current.picture, status).toMatchObject({ status, reason });
      expect(result.current.situation, status).toMatchObject({ status, reason });
      const { aircraft } = result.current.situation;
      expect(aircraft.filter(item => item.hex !== null), status).toHaveLength(fixes);
      expect(aircraft.filter(item => item.quality === 'estimated'), status).toHaveLength(estimated);
      expect(aircraft, status).toHaveLength(fixes + estimated);
      if (status === 'Stale') expect(aircraft.filter(item => item.hex !== null).every(item => item.quality === 'stale')).toBe(true);
      expect(airTraffic(shell), status).toMatchObject({ state: source, detail: reason });
      cleanup();
      expect(airTraffic(shell), `${status} after unmount`).toBeNull();
    }

    // Live: the source is current, from the instant the network described, and its tags say that the map also draws
    // estimated positions and a demo flight (contracts 2.5).
    const shell = createOccShellValue();
    setup({}, { shell });
    await flush();
    expect(airTraffic(shell)).toMatchObject({ state: 'ok', at: NOON - 2_000, detail: null, tags: ['demo', 'estimated'] });
  });

  it('reports loading, success, empty, recoverable error with retry, and unauthorized without a request', async () => {
    // Loading until both reads answered, then success.
    const slow = createSimulatedOccMapAdapter({ scenario: createTrafficScenario(), latencyMs: 500 });
    const loading = setup({}, { service: slow });
    expect(loading.result.current).toMatchObject({ status: 'loading', picture: null, flights: null });
    await flush(500);
    expect(loading.result.current.status).toBe('success');
    expect(loading.result.current.situation.byId.get(`f:${KEY.arrival}`).hex).toBe(HEX.arrival);
    cleanup();

    // Nothing in the sky and no flight: empty.
    const quiet = setup({}, { scenario: createTrafficScenario({ picture: createAirPicture({ aircraft: [] }),
      flights: createMapFlights({ flights: [] }) }) });
    await flush();
    expect(quiet.result.current.status).toBe('empty');
    cleanup();

    // A failed first read is a recoverable error; retry() reads both again.
    const simulated = createSimulatedOccMapAdapter({ scenario: createTrafficScenario() });
    const flaky = { ...simulated,
      getMapFlights: vi.fn().mockRejectedValueOnce(refused(503)).mockImplementation(simulated.getMapFlights) };
    const broken = setup({}, { service: flaky });
    await flush();
    expect(broken.result.current.status).toBe('error');
    act(() => broken.result.current.retry());
    await flush();
    expect(broken.result.current.status).toBe('success');
    expect(flaky.getMapFlights).toHaveBeenCalledTimes(2);
    expect(countOf(simulated, 'airPicture')).toBe(2);
    cleanup();

    // Each read fails alone: an air picture that fails (a 503) while the flights answer leaves the map with its
    // flights and no live aircraft (only the estimated AVIAM flights); the source list says that the traffic is
    // offline, and retry() asks for it again.
    const offlineShell = createOccShellValue();
    const noPicture = { ...simulated,
      getAirPicture: vi.fn().mockRejectedValueOnce(refused(503)).mockImplementation(simulated.getAirPicture) };
    const unavailable = setup({}, { service: noPicture, shell: offlineShell });
    await flush();
    expect(unavailable.result.current).toMatchObject({ status: 'success', picture: null, sourceState: 'offline' });
    expect(unavailable.result.current.situation.flights).toHaveLength(8);
    expect(unavailable.result.current.situation.aircraft.every(item => item.quality === 'estimated' && item.hex === null))
      .toBe(true);
    expect(unavailable.result.current.situation.aircraft).toHaveLength(5);
    expect(airTraffic(offlineShell)).toMatchObject({ state: 'offline' });
    act(() => unavailable.result.current.retry());
    await flush();
    expect(unavailable.result.current)
      .toMatchObject({ status: 'success', sourceState: 'ok', picture: { status: 'Live' } });
    expect(noPicture.getAirPicture).toHaveBeenCalledTimes(2);
    cleanup();

    // Without a map permission: unauthorized, and nothing is asked, not even the clock.
    const shell = createOccShellValue();
    const denied = setup({}, { access: WITHOUT_MAP, shell });
    await flush(60_000);
    expect(denied.result.current.status).toBe('unauthorized');
    expect(denied.adapter.calls).toEqual([]);
    expect(airTraffic(shell)).toMatchObject({ state: 'forbidden' });
    cleanup();

    // Any one of the four permissions opens the map.
    const monitoring = setup({}, { access: member(['operations.flight_monitoring.read']) });
    await flush();
    expect(monitoring.result.current.status).toBe('success');
    cleanup();

    // A 401 on the flights is unauthorized; a station without an air picture (404) keeps its flights.
    const expired = setup({}, { service: { ...simulated, getMapFlights: vi.fn().mockRejectedValue(refused(401)) } });
    await flush();
    expect(expired.result.current.status).toBe('unauthorized');
    cleanup();
    // While the flights are on their way the refusal is not judged; once they answer, the source list says that the
    // environment does not provide live traffic at this station, never that the account may not read it, and the
    // refused picture is not asked again.
    const notFound = () => vi.fn().mockRejectedValue(refused(404, 'not_found'));
    const pending = () => new Promise(() => {});
    const waiting = setup({}, { service: { ...simulated, getAirPicture: notFound(), getMapFlights: pending } });
    await flush();
    expect(waiting.result.current).toMatchObject({ status: 'loading', sourceState: 'idle' });
    cleanup();
    const elsewhereShell = createOccShellValue();
    const noTraffic = { ...simulated, getAirPicture: notFound() };
    const elsewhere = setup({}, { service: noTraffic, shell: elsewhereShell });
    await flush();
    expect(elsewhere.result.current).toMatchObject({ status: 'success', picture: null, sourceState: 'unconfigured' });
    expect(elsewhere.result.current.situation.aircraft.filter(item => item.quality !== 'estimated')).toEqual([]);
    expect(airTraffic(elsewhereShell)).toMatchObject({ state: 'unconfigured' });
    await flush(60_000);
    expect(noTraffic.getAirPicture).toHaveBeenCalledTimes(1);
    cleanup();

    // No station: nothing is read.
    const idle = setup({ stationId: null });
    await flush(10_000);
    expect(idle.result.current.status).toBe('idle');
    expect(idle.adapter.calls).toEqual([]);
  });

  it('feeds the server clock from serverTime and the ping', async () => {
    // The simulated server runs five minutes ahead of this browser.
    const ahead = () => createSimulatedOccMapAdapter({ scenario: createTrafficScenario(), now: () => Date.now() + 300_000 });
    const adapter = ahead();
    const { result } = setup({}, { service: adapter });
    await flush();
    expect(result.current.clock).toBe(adapter.clock);
    expect(adapter.clock.offsetMs()).toBe(300_000);
    expect(result.current.clock.now()).toBe(Date.now() + 300_000);
    expect(countOf(adapter, 'ping')).toBe(1);
    // The situation is drawn at the server's time: the arrival's fix is 4 s old there.
    expect(result.current.situation.byId.get(`f:${KEY.arrival}`).ageS).toBe(4);
    cleanup();

    // While the map reads have not answered, the ping alone sets the clock.
    const pinged = ahead();
    const pending = () => new Promise(() => {});
    setup({}, { service: { ...pinged, getAirPicture: pending, getMapFlights: pending } });
    await flush();
    expect(pinged.clock.isSynced()).toBe(true);
    expect(pinged.clock.offsetMs()).toBe(300_000);
  });

  it('reads the track once when an aircraft is chosen', async () => {
    const { adapter, result, rerender } = setup();
    await flush();
    expect(countOf(adapter, 'aircraftTrack')).toBe(0);
    expect(result.current.track).toBeNull();

    rerender({ stationId: TRAFFIC_STATION_ID, service: adapter, selectedHex: HEX.overflight.toUpperCase() });
    await flush();
    expect(readsOf(adapter, 'aircraftTrack').map(call => call.hex)).toEqual([HEX.overflight]);
    expect(result.current.track).toMatchObject({ hex: HEX.overflight });
    expect(result.current.track.points).toHaveLength(30);
    // The chosen aircraft's trail is drawn whole, from the track.
    const drawn = result.current.trails.features.filter(feature => feature.properties.hex === HEX.overflight);
    expect(drawn).toHaveLength(1);
    expect(drawn[0].properties).toMatchObject({ kind: 'other', selected: true });
    expect(drawn[0].geometry.coordinates.length).toBeGreaterThanOrEqual(30);

    // The same choice, and the picture's polls, read nothing more.
    rerender({ stationId: TRAFFIC_STATION_ID, service: adapter, selectedHex: HEX.overflight });
    await flush(30_000);
    expect(countOf(adapter, 'aircraftTrack')).toBe(1);

    // Another aircraft is read once; no choice reads nothing and shows no track.
    rerender({ stationId: TRAFFIC_STATION_ID, service: adapter, selectedHex: HEX.arrival });
    await flush();
    expect(readsOf(adapter, 'aircraftTrack').map(call => call.hex)).toEqual([HEX.overflight, HEX.arrival]);
    expect(result.current.track.hex).toBe(HEX.arrival);
    rerender({ stationId: TRAFFIC_STATION_ID, service: adapter, selectedHex: null });
    await flush();
    expect(result.current.track).toBeNull();
    expect(countOf(adapter, 'aircraftTrack')).toBe(2);

    // An aircraft the server no longer remembers (404) leaves the trail as the pictures drew it.
    rerender({ stationId: TRAFFIC_STATION_ID, service: adapter, selectedHex: 'abcdef' });
    await flush();
    expect(result.current.track).toBeNull();
    expect(result.current.status).toBe('success');
  });

  it('names what the selection chooses, reads its aircraft track once and gives its route and telemetry', async () => {
    const props = selection => ({ stationId: TRAFFIC_STATION_ID, service: adapter, selection });
    const { adapter, result, rerender } = setup({ selection: { kind: 'flight', id: KEY.arrival } });
    await flush();
    expect(result.current.target).toMatchObject({ kind: 'flight', flight: { flightKey: KEY.arrival },
      aircraft: { id: `f:${KEY.arrival}`, hex: HEX.arrival } });
    // The flight's aircraft is the chosen one: its track is read once, and the route (PR M6) draws what it flew observed
    // (the trail with the track), estimated from Miami, and still to fly along its trajectory to its stand A5, with the
    // touchdown, the runway exit and the stand marked.
    expect(readsOf(adapter, 'aircraftTrack').map(call => call.hex)).toEqual([HEX.arrival]);
    expect(result.current.track).toMatchObject({ hex: HEX.arrival });
    const parts = () => result.current.route.features.map(feature => feature.properties.part);
    expect(parts()).toEqual(['flownObserved', 'flownEstimated', 'remaining', 'mark', 'mark', 'mark']);
    const [flown] = result.current.route.features;
    expect(flown.geometry.coordinates.length).toBeGreaterThanOrEqual(30);
    expect(flown.properties).toMatchObject({ hex: HEX.arrival, flightKey: KEY.arrival });
    expect(result.current.route.features.at(-1).properties).toMatchObject({ mark: 'stand', standCode: 'A5' });
    // routeAt is the same route with the aircraft where a frame draws it: the split moves there.
    const ahead = result.current.routeAt(NOON + 2_000, [-68.45, 18.55]);
    expect(ahead.features.find(feature => feature.properties.part === 'remaining').geometry.coordinates[0])
      .toEqual([-68.45, 18.55]);
    expect(result.current.traffic.routeAt).toBe(result.current.routeAt);
    // The telemetry store holds the situation's aircraft for the data block, where the map draws it (PR M6). Played back
    // (10 December 2026): the fix is 4 s old at noon and the aircraft is drawn 7.6 s late (its lateness plus 3.6 s), so
    // 3.6 s before that fix, 768 ft/min down from 2 600 ft, it reads 2 646 ft, and what it shows is 7 s old.
    expect(result.current.motion.drawnInstantOfHex(HEX.arrival, NOON)).toBeCloseTo(NOON - 7_600, 0);
    expect(result.current.telemetry.telemetryOf(`f:${KEY.arrival}`)).toMatchObject({ altFt: 2_646, gsKt: 150, quality: 'live',
      mode: 'live', ageS: 7, delayS: 7 });
    await flush(30_000);
    expect(countOf(adapter, 'aircraftTrack')).toBe(1);

    // Other traffic by its address: its own track, its route without a next point.
    rerender(props({ kind: 'aircraft', id: HEX.overflight }));
    await flush();
    expect(result.current.target).toMatchObject({ kind: 'aircraft', flight: null, aircraft: { hex: HEX.overflight } });
    expect(readsOf(adapter, 'aircraftTrack').map(call => call.hex)).toEqual([HEX.arrival, HEX.overflight]);
    expect(parts()).toEqual(['flownObserved']);

    // A flight without a position (ZZ162 waits for its push-back: F-1 draws no estimate of it): no aircraft and no read,
    // and its planned way out from A5, all still to fly; nothing chosen, nothing named.
    rerender(props({ kind: 'flight', id: KEY.departure }));
    await flush();
    expect(result.current.target).toMatchObject({ kind: 'flight', aircraft: null });
    expect(parts()).toEqual(['remaining', 'mark']);
    expect(result.current.route.features[1].properties).toMatchObject({ mark: 'stand', standCode: 'A5' });
    expect(result.current.track).toBeNull();
    rerender(props(null));
    await flush();
    expect(result.current.target).toBeNull();
    expect(countOf(adapter, 'aircraftTrack')).toBe(2);
  });

  it('estimates the demo flight from its trajectory', async () => {
    const { result } = setup();
    await flush();
    const { situation, motion } = result.current;
    // ZZ9001 appeared 3 minutes ago for its stand in 8: on the 08 final, drawn where its fitted trajectory has it.
    const demo = situation.byId.get(`f:${KEY.demoArrival}`);
    expect(demo).toMatchObject({ kind: 'aviam', isDemo: true, quality: 'estimated', hex: null, onGround: false,
      mode: 'estimate', statusKey: null, timeScale: 1, opacity: 1 });
    const trajectory = motion.trajectoryOf(KEY.demoArrival);
    expect(trajectory.meta).toMatchObject({ runwayIdent: '08', departureRunwayIdent: '08', standCode: null, apronHoldId: 'ah-b' });
    const sample = sampleTrajectory(trajectory, NOON);
    expect([demo.lon, demo.lat]).toEqual([sample.lon, sample.lat]);
    // Its data block reads it where the map draws it, on the render clock.
    expect(result.current.telemetry.telemetryOf(demo.id)).toMatchObject({ quality: 'estimated', mode: 'estimate',
      runwayIdent: '08', runwaySource: 'demo', onGround: false });
    // ZZ161 has its fix: drawn live, never estimated; the situation's next change is the motion store's next instant.
    expect(situation.byId.get(`f:${KEY.arrival}`)).toMatchObject({ quality: 'live', mode: null });
    expect(situation.changesAt).toBe(Math.min(motion.nextChangeAt(NOON), NOON - 8_000 + 30_001));
  });

  it('returns the traffic with its motion', async () => {
    const { result, rerender, adapter } = setup();
    await flush();
    const { traffic, motion, renderClock, situation, trails, route, routeAt } = result.current;
    expect(traffic).toEqual({ aircraft: situation.aircraft, trails, route, routeAt, source: situation.source, motion,
      flights: situation.flights });
    expect(typeof routeAt).toBe('function');
    expect(Object.isFrozen(traffic)).toBe(true);
    // The motion draws on the render clock, which follows the clock the reads feed.
    expect(motion.clock).toBe(renderClock);
    expect(renderClock.now()).toBe(result.current.clock.now());
    expect(motion.dataAt()).toBe(NOON);
    // A render that changes nothing keeps the same objects; the same motion for the hook's whole life.
    rerender({ stationId: TRAFFIC_STATION_ID, service: adapter });
    expect(result.current.traffic).toBe(traffic);
    await flush(10_000);
    expect(result.current.motion).toBe(motion);
    expect(result.current.traffic.motion).toBe(motion);
    expect(result.current.traffic).not.toBe(traffic);
  });

  it('pausing the render clock keeps reading', async () => {
    const { result, adapter } = setup({}, { scenario: atServerPace() });
    await flush();
    const { renderClock, telemetry } = result.current;
    const demoId = `f:${KEY.demoArrival}`;
    telemetry.subscribe(() => {});
    act(() => renderClock.pause());
    expect(renderClock.isPaused()).toBe(true);
    expect(renderClock.pausedAt()).toBe(NOON);
    const frozen = telemetry.telemetryOf(demoId);
    // Thirty seconds on, the reads go on at their pace and the situation follows the server's time...
    await flush(30_000);
    expect(countOf(adapter, 'airPicture')).toBe(4);
    expect(result.current.picture.serverTime).toBe(NOON + 30_000);
    expect(result.current.situation.byId.get(`f:${KEY.arrival}`).ageS).toBe(8);
    // ...while the map draws the paused instant: the telemetry the data block reads stays where it was.
    expect(renderClock.now()).toBe(NOON);
    expect(telemetry.getSnapshot().nowMs).toBe(NOON);
    expect(telemetry.telemetryOf(demoId)).toMatchObject({ altFt: frozen.altFt, gsKt: frozen.gsKt });
    // Resumed, it draws the server's time again.
    act(() => renderClock.resume());
    expect(renderClock.now()).toBe(NOON + 30_000);
  });

  it('cuts each trail where its aircraft is drawn, never ahead of it, also while the motion is paused', async () => {
    const { result } = setup();
    await flush();
    const trailEnd = () => result.current.trails.features.find(feature => feature.properties.hex === HEX.arrival)
      .geometry.coordinates.at(-1);
    const fix = result.current.picture.aircraft.find(item => item.hex === HEX.arrival);
    // Played back (10 December 2026) 7.6 s late, ZZ161 is drawn 3.6 s before its fix, some 280 m short of it at 150 kt:
    // its trail ends where it is drawn, between its short trail and that fix, which is not drawn yet.
    const end = trailEnd();
    const drawn = result.current.motion.sampleOne(`f:${KEY.arrival}`, NOON);
    expect(haversineM(end, [fix.lon, fix.lat])).toBeGreaterThan(250);
    expect(haversineM(end, [drawn.lon, drawn.lat])).toBeLessThan(5);
    // «Pausar movimiento» holds the map at noon: a later read cuts the trail where the paused map still draws it.
    act(() => result.current.renderClock.pause());
    await flush(12_000);
    expect(result.current.picture.serverTime).toBe(NOON + 12_000);
    expect(trailEnd()).toEqual(end);
    // Resumed, the next read cuts it at the instant drawn then, past that fix.
    act(() => result.current.renderClock.resume());
    await flush(12_000);
    expect(haversineM(trailEnd(), end)).toBeGreaterThan(250);
  });
});

// CN-65 (2 de diciembre de 2026, DL1916 en PUJ): la página recuerda la llegada que vio en tierra en el campo, con el
// instante en que la vio, para que el tablero, «Pendientes» y el bloque sigan diciendo «aterrizó» cuando el avión se
// estaciona fuera de la cobertura; una página abierta después lee la última posición «sin actualizar» en tierra.
describe('useMapSituation: landedMemory (CN-65)', () => {
  // ZZ161 (estimate 15:10) with its aircraft on the ground at the field, its fix `secondsAgo` before noon.
  const parkedPicture = secondsAgo => {
    const base = createAirPicture();
    const aircraft = base.aircraft.map(item => (item.hex !== HEX.arrival ? item : { ...item,
      longitude: PUJ_ARP[0], latitude: PUJ_ARP[1], altitudeFeet: null, onGround: true, groundSpeedKnots: 0,
      verticalRateFeetPerMinute: null, positionAt: new Date(NOON - secondsAgo * 1_000).toISOString(), trail: [] }));
    return { ...base, aircraft };
  };

  it('remembers an arrival seen live on the ground at the field from the instant it saw it', async () => {
    setup({}, { scenario: createTrafficScenario({ picture: parkedPicture(4) }) });
    await flush();
    expect(landedMemory.getEntries()).toEqual({ [KEY.arrival]: NOON });
  });

  it('forgets a remembered arrival whose aircraft flies again', async () => {
    landedMemory.remember([KEY.arrival], NOON - 60_000);
    setup();
    await flush();
    expect(landedMemory.has(KEY.arrival)).toBe(false);
  });

  it('a page opened after the aircraft parked out of the coverage reads its stale fix on the ground', async () => {
    const { result } = setup({}, { scenario: createTrafficScenario({ picture: parkedPicture(120) }) });
    await flush();
    expect(result.current.situation.byId.get(`f:${KEY.arrival}`)).toMatchObject({ quality: 'stale', onGround: true });
    expect(landedMemory.getEntries()).toEqual({ [KEY.arrival]: NOON - 120_000 });
  });
});
