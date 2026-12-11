'use client';

import { OCC_AIR_PICTURE_LIMITS } from '@elevant/api-client';
import { startTransition, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { abortForEffectCleanup, isAbortError } from '../../lib/abort';
import { occMapService } from '../../services/occMapService';
import { serverClock, syncServerClock } from '../../services/serverClock';
import { useDepartmentAccess } from '../access/DepartmentAccessContext';
import { OCC_COALESCE_MS, OCC_SAFETY_POLL_MS } from '../admin-occ/live/occCadence';
import { useOccResource } from '../admin-occ/live/useOccResource';
import { useTransitionSnapshot } from '../admin-occ/live/useTransitionSnapshot';
import { useOptionalOccShellChannel } from '../admin-occ/shell/occShellContext';
import { useLanguage } from '../../i18n/LanguageScope';
import {
  arrivalAirborneKeysOf, departedAirborneKeysOf, departedGroundedKeysOf, departedMemory, departedOutOfSightKeysOf,
  departedSeenKeysOf, departedSeenMemory, landedGroundedKeysOf, landedMemory, landedStaleSinceOf, useDepartedAirborne,
} from './core/airborneMemory';
import { createRenderClock } from './core/frameLoop';
import { MAP_PERMISSIONS } from './mapPermissions';
import { createMotionStore } from './traffic/motionStore';
import { buildRoute } from './traffic/routeFeatures';
import {
  airTrafficSourceState, buildSituation, selectionTarget, toFlightsModel, toPictureModel, toTrackModel,
} from './traffic/situationModel';
import { createTelemetryStore } from './traffic/telemetryStore';
import { createTrailStore, trailFeatures } from './traffic/trailStore';

// What an OCC map shows of the sky and of the ELEVANT flights (contracts 1.3 and 2.7), read through the shell's single
// loop (useOccResource): the air picture at the pace the server asks for, and the map flights on `occ_planning` plus a
// safety poll. Both pause while the tab is hidden. The page passes the service (occMapService, or the simulated adapter
// in the lab and the tests); this hook never chooses the source. Every read goes into the map's motion store (PR M6,
// traffic/motionStore.js), which estimates the ELEVANT flights without a live fix (Decision F-1, the demo flight) and
// gives the map its frame-by-frame motion on the render clock (core/frameLoop.js); no read is added for it.

// Any of them lets an OCC account read the map (contracts 1.3, OccMapAccess); the list is maps/mapPermissions.js's.

// Runs `callback` when the browser is idle (at most 250 ms later), else on the next turn of the event loop.
function deferToIdle(callback) {
  if (typeof globalThis.requestIdleCallback === 'function') globalThis.requestIdleCallback(callback, { timeout: 250 });
  else globalThis.setTimeout(callback, 0);
}

export { MAP_PERMISSIONS };

// The reads the motion store has taken before the first one (PR M2).
const NO_READS = Object.freeze({ picture: null, flights: null });

// The reads a motion store has taken (PR M2): `take(picture, flights)` hands it a new pair (outside any render) and tells
// the subscribers; the same pair again does nothing.
function createIngestedReads(motion) {
  let current = NO_READS;
  const listeners = new Set();
  return {
    get: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    take(picture, flights) {
      if (current.picture === picture && current.flights === flights) return;
      motion.ingest({ picture, flights });
      current = Object.freeze({ picture, flights });
      for (const listener of listeners) listener();
    },
  };
}

/**
 * CN-31: the pace of the air picture while the server reads the airfield every few seconds between its reads of the
 * whole circle. 10 December 2026: every 2 s (it was 5 s), so the motion store plays each aircraft at the airfield back
 * from a fix every 2 s or so, a few seconds late (kinematics/handoff.js: PLAYBACK). The air picture is then read 27
 * times a minute (12 at 5 s, 6 at the server's 10 s), within the request budget of 10 December 2026
 * (admin-occ/live/occRequestPlan.js: OCC_REQUEST_BUDGET).
 */
export const AIRFIELD_PICTURE_POLL_MS = 2_000;

/**
 * How long the airfield pace holds after the last picture that carried the server's airfield reads (10 December 2026),
 * in server time. The server keeps the instant of its read of the whole circle as the picture's (AirPictureService.cs:
 * IntegrateAirfield), so the picture that follows each read of the whole circle carries no airfield read until the next
 * one, a few seconds later; without this the pace fell to 10 s there, once every 10 s.
 */
export const AIRFIELD_PACE_HOLD_MS = 20_000;

/**
 * How old the server's read of the whole circle has to be, in server time, for a picture without airfield reads to mean
 * that none come (11 December 2026). The first airfield read goes out 2 s after it and its aircraft arrive a few seconds
 * late, so a younger picture cannot tell yet: the map asks again when that read is this old. It waited 10 s, almost the
 * length of the server's own cycle, so a map opened in that moment kept landing in it, at 10 s for a minute or two.
 */
export const AIRFIELD_LOOK_AGE_MS = 6_000;

const instantMs = value => (typeof value === 'number' ? value : (typeof value === 'string' ? Date.parse(value) : Number.NaN));

// A live picture at the usual pace: the only one the airfield pace applies to.
const atUsualPace = picture => picture?.status === 'Live'
  && picture.refreshAfterSeconds === OCC_AIR_PICTURE_LIMITS.minRefreshSeconds;

/**
 * Whether a live picture at the usual pace carries airfield reads (CN-31): an aircraft placed after the instant the
 * picture describes. A read of the whole circle never places one later than its own instant, so only the server's
 * airfield read, merged between two of them, does; the contract does not change.
 */
function carriesAirfieldReads(picture) {
  if (!atUsualPace(picture)) return false;
  const observedAt = instantMs(picture.observedAt);
  if (!Number.isFinite(observedAt) || !Array.isArray(picture.aircraft)) return false;
  return picture.aircraft.some(item => instantMs(item?.positionAt) > observedAt);
}

/**
 * The server instant (`serverTime`) of the newest picture that carried the server's airfield reads (10 December 2026):
 * `picture`'s when it carries them, else `previous` (null before the first). useMapSituation keeps it for
 * airPictureDelayMs, which holds the airfield pace AIRFIELD_PACE_HOLD_MS after it.
 */
export function airfieldSeenAtOf(picture, previous = null) {
  if (!carriesAirfieldReads(picture)) return previous;
  const at = instantMs(picture.serverTime);
  return Number.isFinite(at) ? at : previous;
}

// The airfield pace: the picture carries airfield reads, or a live picture at the usual pace comes at most
// AIRFIELD_PACE_HOLD_MS after the last one that did (a server instant earlier than that one holds nothing).
function airfieldPace(picture, airfieldSeenAt) {
  if (carriesAirfieldReads(picture)) return true;
  if (!atUsualPace(picture)) return false;
  const elapsed = instantMs(picture.serverTime) - instantMs(airfieldSeenAt);
  return elapsed >= 0 && elapsed <= AIRFIELD_PACE_HOLD_MS;
}

// What is left until a picture at the usual pace can tell whether the server reads the airfield (AIRFIELD_LOOK_AGE_MS);
// 0 when it already can. A picture that came in the first moments after a read of the whole circle cannot.
function airfieldLookMs(picture) {
  if (!atUsualPace(picture)) return 0;
  const age = instantMs(picture.serverTime) - instantMs(picture.observedAt);
  return age >= 0 && age < AIRFIELD_LOOK_AGE_MS ? Math.max(AIRFIELD_PICTURE_POLL_MS, AIRFIELD_LOOK_AGE_MS - age) : 0;
}

/**
 * The pace of the air picture: the `refreshAfterSeconds` of its last answer, never faster (10 s before the first one);
 * every 2 s while a live picture at the usual pace carries the server's airfield reads (CN-31) and, from 10 December
 * 2026, while one comes at most AIRFIELD_PACE_HOLD_MS after `airfieldSeenAt` (the server instant of the last picture
 * that carried them: airfieldSeenAtOf); one too young to tell whether they come is asked again as soon as it can
 * (AIRFIELD_LOOK_AGE_MS); after failed reads, twice as long for each failure, up to a minute.
 */
export function airPictureDelayMs(picture, failures = 0, airfieldSeenAt = null) {
  const asked = picture?.refreshAfterSeconds;
  const base = (Number.isFinite(asked) && asked > 0 ? asked : OCC_AIR_PICTURE_LIMITS.minRefreshSeconds) * 1_000;
  if (!(failures > 0)) {
    if (airfieldPace(picture, airfieldSeenAt)) return Math.min(base, AIRFIELD_PICTURE_POLL_MS);
    return Math.min(base, airfieldLookMs(picture) || base);
  }
  return Math.max(base, Math.min(base * 2 ** failures, OCC_AIR_PICTURE_LIMITS.maxRefreshSeconds * 1_000));
}

/**
 * The two reads of the map and their cadence (contracts 2.7), one table for this hook and the request-budget test.
 * `pollMs` counts from the last finished read; the air picture's is a function of its last answer, of the failed reads
 * since and of the server instant of the last answer that carried the server's airfield reads.
 */
export const MAP_SITUATION_READS = Object.freeze({
  airPicture: Object.freeze({ key: 'occMap.airPicture', read: 'getOccAirPicture', resources: Object.freeze([]),
    pollMs: airPictureDelayMs, coalesceMs: OCC_COALESCE_MS }),
  mapFlights: Object.freeze({ key: 'occMap.flights', read: 'getOccMapFlights', resources: Object.freeze(['occ_planning']),
    pollMs: OCC_SAFETY_POLL_MS, coalesceMs: OCC_COALESCE_MS }),
});

/** The clock is asked again when the tab shows, unless it was asked this recently. */
export const PING_MIN_INTERVAL_MS = 30_000;

const ANSWERED = new Set(['success', 'empty']);
const FAILED = new Set(['error', 'timeout']);
const REFUSED = new Set(['unauthorized', 'forbidden']);
const HEX = /^[0-9a-f]{6}$/i;
const hasNoAircraft = picture => picture.aircraft.length === 0;
const hasNoFlights = flights => flights.flights.length === 0;

/**
 * The five states of the map's remote view (plus `idle` while it reads nothing). Both reads share their access rule,
 * so a refused flights read, or a 401 on either, is `unauthorized`. Each read fails alone: the ELEVANT flights decide
 * the map's state, and only a flights read that failed is an `error`. An air picture that fails, or that the server
 * refuses at a station without live traffic (a 404, which useOccResource reads as forbidden), leaves the map with its
 * flights and no aircraft (`success` or `empty`, `picture` null), and the source state says why
 * (traffic/situationModel.js: airTrafficSourceState).
 */
function situationStatus({ reading, access, granted, picture, flights, situation }) {
  if (!reading) return 'idle';
  if (!access) return 'loading';
  if (!granted) return 'unauthorized';
  if (REFUSED.has(flights.status) || picture.status === 'unauthorized') return 'unauthorized';
  const pictureDone = ANSWERED.has(picture.status) || FAILED.has(picture.status) || picture.status === 'forbidden';
  const flightsDone = ANSWERED.has(flights.status) || FAILED.has(flights.status);
  if (!pictureDone || !flightsDone) return 'loading';
  if (FAILED.has(flights.status)) return 'error';
  if (situation === null) return 'loading';
  const drawn = situation.aircraft.some(item => !item.hiddenInStand);
  return drawn || situation.flights.length > 0 ? 'success' : 'empty';
}

/**
 * The live situation of a station's map.
 *
 * - `stationId` (none: nothing is read, `idle`); `enabled: false` reads nothing either.
 * - `service`: `{ getAirPicture, getMapFlights, getAircraftTrack, ping, clock }` (src/services/occMapService.js).
 * - `selectedHex`: the chosen aircraft; its track is read once each time it changes.
 * - `selection`: the URL selection of the map (`{ kind: 'flight' | 'aircraft', id }`, contracts 2.1). It names the
 *   `target` (traffic/situationModel.js: selectionTarget); without `selectedHex`, the target's aircraft is the chosen
 *   one, whose track is read.
 * - `allTrails`: also the trails of other traffic («Estelas de todo el tráfico», their last 2 minutes; the map shows
 *   them only while that layer is on).
 *
 * Reads only when the account holds any of MAP_PERMISSIONS (otherwise `unauthorized`, with no request). The air picture
 * asks `trails=short` until it has one of the station, then `none`, every `refreshAfterSeconds` (every 2 s while the
 * server's airfield reads come, up to 20 s after the last one: airPictureDelayMs); its state (Live,
 * Stale, Warming, Unavailable, Disabled) is data, never an error, and a failed or refused read of it leaves the map
 * with its flights (situationStatus). The flights re-read on `occ_planning` (at most one every 3 s) and every 60 s.
 * The server clock is asked once on start and when the tab shows again. The air traffic's state goes to the shell's
 * source list (`sourceState`).
 *
 * Returns `{ status: 'loading'|'success'|'empty'|'error'|'unauthorized'|'idle', picture, flights, situation, trails,
 * track, target, route, routeAt, telemetry, clock, sourceState, refreshing, refreshFailed, retry, motion, renderClock,
 * traffic }`: the models of situationModel.js, the trails as a FeatureCollection, the chosen aircraft's track (or null),
 * what the selection names (or null), its route (traffic/routeFeatures.js: buildRoute, PR M6: from its aircraft's
 * trail and the trajectory of the motion store, the split where the situation has it) and `routeAt(tMs, [lng, lat])`,
 * the same route with the aircraft where a frame draws it, the
 * telemetry store the data block reads (traffic/telemetryStore.js, fed with every situation and reading the moving
 * aircraft where the map draws them) and the clock the reads feed. `sourceState` is the state of the air traffic from
 * the picture's read alone, for its chip (ui/MapSourceStatus.jsx) and the shell; `refreshing` and `refreshFailed`
 * speak of the two reads together, so they never describe the traffic. PR M6 adds the motion store
 * (traffic/motionStore.js: the estimates of the situation come from it), the render clock the map draws at
 * (core/frameLoop.js: «Pausar movimiento» freezes it while the reads go on) and `traffic`, the `traffic` prop of OccMap
 * (`{ aircraft, trails, route, routeAt, source, motion }`).
 */
export function useMapSituation({ stationId = null, enabled = true, service = occMapService, selectedHex = null,
  selection = null, allTrails = false } = {}) {
  const { access } = useDepartmentAccess();
  const granted = MAP_PERMISSIONS.find(code => access?.can(code)) ?? null;
  const reading = Boolean(enabled) && typeof stationId === 'string' && stationId !== '';
  const active = reading && granted !== null;
  const scopeKey = reading ? stationId : '';
  const clock = service.clock ?? serverClock;
  const hex = typeof selectedHex === 'string' && HEX.test(selectedHex) ? selectedHex.toLowerCase() : null;

  const [trailStore] = useState(createTrailStore);
  // PERF-FLUIDEZ (2026-11-29): the reads, the trails and the reads the motion store took render the map's screen as
  // transitions (useTransitionSnapshot), in slices the map draws between, never in one task after each read.
  const trailSnapshot = useTransitionSnapshot(trailStore.subscribe, trailStore.getSnapshot);
  const failuresRef = useRef(0);
  // The station whose short trail arrived: from then on the picture asks for none.
  const shortTrailRef = useRef(null);
  // The server instant of the last picture that carried the server's airfield reads (10 December 2026: the airfield pace
  // holds AIRFIELD_PACE_HOLD_MS after it, between a read of the whole circle and the next airfield read).
  const airfieldSeenRef = useRef(null);

  // A new station starts its trails, its pace and its short trail again (before its first read starts below).
  useEffect(() => {
    trailStore.clear();
    failuresRef.current = 0;
    shortTrailRef.current = null;
    airfieldSeenRef.current = null;
  }, [scopeKey, trailStore]);

  const loadPicture = useCallback(async ({ signal }) => {
    const trails = shortTrailRef.current === stationId ? 'none' : 'short';
    try {
      const picture = toPictureModel(await service.getAirPicture({ stationId, trails, signal }));
      // An answer that arrives after its read was cancelled draws nothing.
      if (signal?.aborted) throw signal.reason ?? new DOMException('The read was cancelled.', 'AbortError');
      failuresRef.current = 0;
      shortTrailRef.current = stationId;
      airfieldSeenRef.current = airfieldSeenAtOf(picture, airfieldSeenRef.current);
      trailStore.ingestPicture(picture);
      return picture;
    } catch (error) {
      if (!isAbortError(error)) failuresRef.current += 1;
      throw error;
    }
  }, [service, stationId, trailStore]);

  const loadFlights = useCallback(async ({ signal }) =>
    toFlightsModel(await service.getMapFlights({ stationId, signal })), [service, stationId]);

  // Read when the poll is armed, after the read that changed the failure count and the last airfield read seen.
  const pollPicture = useCallback(picture => MAP_SITUATION_READS.airPicture.pollMs(picture, failuresRef.current,
    airfieldSeenRef.current), []);

  const permission = granted ?? MAP_PERMISSIONS[0];
  const pictureRead = useOccResource({
    key: MAP_SITUATION_READS.airPicture.key, load: loadPicture, permission, scopeKey, enabled: reading,
    resources: MAP_SITUATION_READS.airPicture.resources, pollMs: pollPicture,
    coalesceMs: MAP_SITUATION_READS.airPicture.coalesceMs, isEmpty: hasNoAircraft, transition: true,
  });
  const flightsRead = useOccResource({
    key: MAP_SITUATION_READS.mapFlights.key, load: loadFlights, permission, scopeKey, enabled: reading,
    resources: MAP_SITUATION_READS.mapFlights.resources, pollMs: MAP_SITUATION_READS.mapFlights.pollMs,
    coalesceMs: MAP_SITUATION_READS.mapFlights.coalesceMs, isEmpty: hasNoFlights, transition: true,
  });

  // The server clock: once on start and when the tab shows again (not twice within PING_MIN_INTERVAL_MS).
  const lastPingRef = useRef(null);
  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    const sync = () => {
      lastPingRef.current = clock.localNow();
      syncServerClock({ ping: service.ping, clock, signal: controller.signal }).catch(() => {});
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') return;
      if (lastPingRef.current !== null && clock.localNow() - lastPingRef.current < PING_MIN_INTERVAL_MS) return;
      sync();
    };
    sync();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      abortForEffectCleanup(controller);
    };
  }, [active, clock, service]);

  // The motion of the map (PR M6): the render clock it draws at, over the clock the reads feed, and the motion store,
  // one each for the life of the hook, as the telemetry store below.
  const [renderClock] = useState(() => createRenderClock({ clock }));
  // A rebuild from an aged fix runs when the browser is idle, never inside a frame (CN-18).
  const [motion] = useState(() => createMotionStore({ clock: renderClock, defer: deferToIdle }));

  // The situation at the newest server instant known: the last answer's, or the next instant something changes without
  // a new read (a live aircraft turning stale, a demo flight appearing, landing, parking or leaving). Every read goes
  // into the motion store first, whose estimates the situation draws; ingesting the same reads again does nothing.
  // PR M2 (2026-11-28): the store takes a read in an effect after the render that brought it, never inside a render (a
  // demo flight's trajectories take some 15 ms to build), and the situation is drawn from the reads it has taken.
  const [tickAt, setTickAt] = useState(0);
  const picture = pictureRead.data;
  const flights = flightsRead.data;
  const [reads] = useState(() => createIngestedReads(motion));
  useEffect(() => {
    reads.take(picture, flights);
  }, [flights, picture, reads]);
  const ingested = useTransitionSnapshot(reads.subscribe, reads.get);
  const caughtUp = ingested.picture === picture && ingested.flights === flights;
  const nowMs = Math.max(ingested.picture?.serverTime ?? 0, ingested.flights?.serverTime ?? 0, tickAt);
  const estimated = useMemo(() => ({ estimates: motion.estimatesAt(nowMs), changeAt: motion.nextChangeAt(nowMs),
    reads: ingested }), [ingested, motion, nowMs]);
  const situation = useMemo(() => buildSituation({ picture: estimated.reads.picture, flights: estimated.reads.flights,
    nowMs, estimates: estimated.estimates, estimatesChangeAt: estimated.changeAt }), [estimated, nowMs]);
  // PAN-02 (note of 29 November 2026): the departures seen in the air stay in the air for the screens once their
  // aircraft leaves the ADS-B coverage (core/airborneMemory.js).
  // A remembered departure whose aircraft stands at the field again never left (review of 1 December 2026).
  // PAN-02, corrida 4 (2 de diciembre de 2026, P57027): a departure this page saw in the air (departedSeenMemory) whose
  // aircraft turns stale or estimated, or whose stale fix is itself surely outbound, has left: the open page recomputes
  // it then (departedOutOfSightKeysOf) instead of going back to «Debía salir».
  const seenDepartures = useDepartedAirborne(departedSeenMemory);
  const departedKey = [...new Set([...departedAirborneKeysOf(situation.aircraft, situation.flights, nowMs),
    ...departedOutOfSightKeysOf(situation.aircraft, situation.flights, nowMs, seenDepartures)])].sort().join(' ');
  const seenKey = departedSeenKeysOf(situation.aircraft, situation.flights, nowMs).join(' ');
  const groundedKey = departedGroundedKeysOf(situation.aircraft, situation.flights, nowMs).join(' ');
  useEffect(() => {
    if (groundedKey !== '') {
      departedMemory.forget(groundedKey.split(' '));
      departedSeenMemory.forget(groundedKey.split(' '));
    }
    if (seenKey !== '') departedSeenMemory.remember(seenKey.split(' '), nowMs);
    if (departedKey !== '') departedMemory.remember(departedKey.split(' '), nowMs);
  }, [departedKey, groundedKey, nowMs, seenKey]);
  // CN-65 (2 December 2026): an arrival seen landed on the ground at the field keeps the instant it was first seen there,
  // its estimated landing, once its aircraft parks out of the ADS-B coverage; one whose aircraft flies again is forgotten.
  const landedKey = landedGroundedKeysOf(situation.aircraft, situation.flights, nowMs).join(' ');
  const flyingKey = arrivalAirborneKeysOf(situation.aircraft, situation.flights).join(' ');
  // Review of 2 December 2026: a page opened after the aircraft parked out of the coverage reads its stale fix on the
  // ground at the field, from the instant of that fix (landedStaleSinceOf).
  const staleLandedKey = JSON.stringify(landedStaleSinceOf(situation.aircraft, situation.flights, nowMs));
  useEffect(() => {
    if (flyingKey !== '') landedMemory.forget(flyingKey.split(' '));
    if (landedKey !== '') landedMemory.remember(landedKey.split(' '), nowMs);
    if (staleLandedKey !== '{}') landedMemory.rememberSince(JSON.parse(staleLandedKey), nowMs);
  }, [flyingKey, landedKey, nowMs, staleLandedKey]);
  useEffect(() => {
    const due = situation.changesAt;
    if (due === null) return undefined;
    const timer = setTimeout(() => startTransition(() => setTickAt(Math.max(due, clock.now()))),
      Math.max(0, due - clock.now()));
    return () => clearTimeout(timer);
  }, [clock, situation]);

  // What the selection names, and the chosen aircraft: the one asked for, else the selection's own (contracts 2.1).
  const selectionKind = typeof selection?.kind === 'string' ? selection.kind : null;
  const selectionId = selection?.id == null ? null : String(selection.id);
  const target = useMemo(() => (selectionKind === null ? null
    : selectionTarget({ kind: selectionKind, id: selectionId }, situation)), [selectionId, selectionKind, situation]);
  const targetHex = target?.aircraft?.hex;
  const chosenHex = hex ?? (typeof targetHex === 'string' && HEX.test(targetHex) ? targetHex.toLowerCase() : null);

  // The chosen aircraft's track, once per choice: it replaces the older part of that trail.
  const [track, setTrack] = useState(null);
  useEffect(() => {
    if (!active || chosenHex === null) return undefined;
    const controller = new AbortController();
    service.getAircraftTrack({ stationId, hex: chosenHex, signal: controller.signal }).then(response => {
      if (controller.signal.aborted) return;
      const model = toTrackModel(response);
      trailStore.ingestTrack(model.hex, model.points);
      startTransition(() => setTrack(model));
    }, () => {});
    return () => abortForEffectCleanup(controller);
  }, [active, chosenHex, service, stationId, trailStore]);
  const chosenTrack = track !== null && track.hex === chosenHex ? track : null;

  const aviamHexes = useMemo(() => new Set(situation.aircraft
    .filter(item => item.kind === 'aviam' && item.hex !== null).map(item => item.hex)), [situation]);
  // CN-29: while a flight or an aircraft is chosen the other trails are dimmed (the layers hide the other ELEVANT ones), so
  // only the chosen one's route and trail read as a line.
  const selectionActive = target !== null;
  // Playback (10 December 2026): each trail is cut where its aircraft is drawn at the situation's instant (the motion
  // store plays the real traffic back a few seconds late), so no trail runs ahead of its aircraft; the map closes the
  // gap to the aircraft between two reads (core/OccMap.jsx: the tips of the trails). While «Pausar movimiento» holds
  // the render clock, at the instant it holds.
  const pausedAt = useSyncExternalStore(renderClock.subscribe, renderClock.pausedAt, renderClock.pausedAt);
  const trailsAt = Number.isFinite(pausedAt) ? Math.min(nowMs, pausedAt) : nowMs;
  const trails = useMemo(() => trailFeatures(trailSnapshot, { includeOther: allTrails, selectedHex: chosenHex, aviamHexes,
    nowMs, selectionActive, drawnAtOf: address => motion.drawnInstantOfHex(address, trailsAt) }),
  [allTrails, aviamHexes, chosenHex, motion, nowMs, trailSnapshot, trailsAt, selectionActive]);

  // The chosen flight's route (PR M6, traffic/routeFeatures.js): what it flew observed (its aircraft's trail, the
  // server's track in it once read), estimated and still to fly, along the trajectory the motion store plans for it (or
  // builds from its schedule for the route alone), in the screen's language. `route` is where the situation has it now,
  // for the legend; `routeAt(tMs, [lng, lat])` is the same route where the map draws the aircraft on a frame
  // (core/OccMap.jsx), so the split between flown and still to fly follows it, cut at the instant that frame draws it
  // (10 December 2026: a real aircraft played back a few seconds late; nothing is drawn ahead of it).
  const { language } = useLanguage();
  const routeHex = typeof target?.aircraft?.hex === 'string' ? target.aircraft.hex.toLowerCase() : null;
  const routeTrail = routeHex === null ? null : trailSnapshot.entries.get(routeHex)?.points ?? null;
  const routeInputs = useMemo(() => (target === null ? null : {
    target,
    segments: routeTrail === null ? [] : [routeTrail],
    track: chosenTrack,
    trajectory: target.flight ? motion.trajectoryForRoute(target.flight) : null,
    breakMs: trailSnapshot.breakMs,
    language,
  }), [chosenTrack, language, motion, routeTrail, target, trailSnapshot.breakMs]);
  const route = useMemo(() => (routeInputs === null ? buildRoute() : buildRoute({ ...routeInputs, nowMs })),
    [nowMs, routeInputs]);
  const routeAt = useCallback((tMs, aircraft, state = null) => (routeInputs === null ? buildRoute()
    : buildRoute({ ...routeInputs, nowMs: tMs, aircraft, state,
      drawnAt: routeHex === null ? null : motion.drawnInstantOfHex(routeHex, tMs) })), [motion, routeHex, routeInputs]);

  // The telemetry the data block reads, outside React: every new situation goes in, and it ticks while it is watched,
  // reading each aircraft where the map draws it on the render clock.
  const [telemetry] = useState(() => createTelemetryStore({ clock: renderClock,
    sample: (id, tMs, aircraft) => motion.sampleOne(id, tMs, aircraft) }));
  useEffect(() => {
    telemetry.set(situation);
  }, [situation, telemetry]);

  // Until the store has taken the first reads, the situation has nothing of them yet: still loading.
  const firstReads = !caughtUp && ingested === NO_READS;
  const status = situationStatus({ reading, access, granted: granted !== null, picture: pictureRead,
    flights: flightsRead, situation: firstReads ? null : situation });

  // The air traffic in the shell's source list, with the tags of what the map draws.
  const channel = useOptionalOccShellChannel();
  const sourceState = airTrafficSourceState(picture?.status ?? null, pictureRead.status,
    { refreshFailed: pictureRead.refreshFailed, flightsStatus: flightsRead.status });
  const sourceAt = sourceState === 'ok' || sourceState === 'delayed' ? (picture?.observedAt ?? null) : null;
  const sourceReason = picture?.reason ?? null;
  const sourceTags = [
    situation.aircraft.some(item => item.isDemo && !item.hiddenInStand) ? 'demo' : null,
    situation.aircraft.some(item => item.quality === 'estimated') ? 'estimated' : null,
  ].filter(Boolean).join(' ');
  useEffect(() => {
    if (!channel || !reading) return;
    channel.sources.report('airTraffic', { state: sourceState, at: sourceAt, detail: sourceReason,
      tags: sourceTags === '' ? [] : sourceTags.split(' ') });
  }, [channel, reading, sourceAt, sourceReason, sourceState, sourceTags]);
  useEffect(() => (channel && reading ? () => channel.sources.remove('airTraffic') : undefined), [channel, reading]);

  const { retry: retryPicture } = pictureRead;
  const { retry: retryFlights } = flightsRead;
  const retry = useCallback(() => {
    retryPicture();
    retryFlights();
  }, [retryFlights, retryPicture]);
  const refreshing = pictureRead.refreshing || flightsRead.refreshing;
  const refreshFailed = pictureRead.refreshFailed || flightsRead.refreshFailed;

  // What OccMap draws of the traffic, with the motion its frames sample and the route they rebuild (core/OccMap.jsx: its
  // `traffic` prop), and the map flights, whose counterparts the references emphasise (PR M8).
  const traffic = useMemo(() => Object.freeze({ aircraft: situation.aircraft, trails, route, routeAt,
    source: situation.source, motion, flights: situation.flights }), [motion, route, routeAt, situation, trails]);

  return useMemo(() => ({
    status, picture, flights, situation, trails, track: chosenTrack, target, route, routeAt, telemetry, clock,
    sourceState, refreshing, refreshFailed, retry, motion, renderClock, traffic,
  }), [chosenTrack, clock, flights, motion, picture, refreshFailed, refreshing, renderClock, retry, route, routeAt,
    situation, sourceState, status, target, telemetry, traffic, trails]);
}
