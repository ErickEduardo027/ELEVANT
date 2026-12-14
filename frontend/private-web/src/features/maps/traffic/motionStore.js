import { parseInstant } from '../../../services/serverClock';
import { normalizeStandCode } from '../../../services/standCodes';
import { MDPC_LAYOUT } from '../airport/airportLayout';
import { haversineM, initialBearing } from '../airport/geo';
import { indexLayout, matchStand } from '../airport/layoutIndex';
import { counterpartPoint } from '../airport/worldAirports';
import { runwayEnd, runwayEnds, runwayIdsInUse, runwayInUse } from '../airport/runwayInUse';
import { demoClock, endDemoTrajectory, fitDemoTrajectory } from '../kinematics/demoProfile';
import {
  buildArrivalTrajectory, buildDepartureTrajectory, departureAnchors, flightTimesFromRow, isInStand, isStoppedOnGround,
  landingConfirmed, plannedStandOf, shouldEstimate,
} from '../kinematics/estimator';
import {
  PLAYBACK, TRACK_CONFIG, clockInstantOf, createTrack, delayFloorS, drawnInstant, movesAhead, needsReplan,
  playbackStartAt, reduceTrack, renderTrack, trackConfigFor,
} from '../kinematics/handoff';
import { perfFor } from '../kinematics/perfProfiles';
import { HEADING_RATES, angleDiff, displayHeading } from '../kinematics/smoothing';
import { apronHoldFor } from '../kinematics/taxiRoute';
import { NM, ftToM } from '../kinematics/units';
import { claimFixes, fixIdentity } from './situationModel';

// What moves on an OCC map and how (PR M6, design F4's «track store»): the tracks of the hand-off
// (kinematics/handoff.js), one per aircraft the map draws, fed with every fix of the air picture and with the
// trajectory planned for each ELEVANT flight it estimates (kinematics/estimator.js for real flights,
// kinematics/demoProfile.js for the demo flight). It keeps state and a cache, so it lives here and not in the pure
// kinematics. Everything it answers is a function of an explicit server instant: the frame loop (core/frameLoop.js)
// samples it at the render clock's time, the data block reads one aircraft through the telemetry store, and the
// situation (traffic/situationModel.js) takes its estimates at the instant of the last read.
//
// - Decision F-1 decides which ELEVANT flight without a live fix is drawn at all (estimator.js: shouldEstimate); a demo
//   flight always is. One aircraft per visit: the departure takes the aircraft from its off-block (a demo flight) or
//   from the moment shouldEstimate draws it (its PUSHBACK, or a live fix); before that the arrival has it, parked at
//   its stand. An imported flight never leaves its stand by estimate. A visit with a live fix on either leg is drawn by
//   the fix alone.
// - A demo flight follows fitDemoTrajectory with the server's instants on runway 08 (contracts 2.3), its stand only
//   once OCC imported it, else its terminal's apron hold; imported later it continues from where it is drawn, at the
//   instant of the flights read that brought the import (every screen that reads that answer draws the same), and what
//   comes after (its off-block, its state) is rebuilt from that same continuation; cancelled it fades out where it is.
//   A demo visit a newer read of the station no longer lists (the server dismissed its rows before the import: a
//   cancellation, OCC's dismissal, «Terminar demo», the worker at vanishAt) fades out where it is too, from that read
//   on, and is forgotten once its fade is over (leavingDemo).
// - 12 December 2026 (CM425 and UA2122 drawn on one point of taxiway D at PUJ): a real flight nobody imported goes to
//   the stand the API suggests for it (the import form's CN-28 stand, `suggestedStandCode`) as to an assigned one, and
//   its paired departure leaves from it (both trajectories say so, `meta.standSuggested`, and the route marks that stand
//   «Posición sugerida»: kinematics/flightRoute.js); without one it waits at its own terminal's apron hold
//   (`terminalCode`), at most AWAITING_STAND_MAX_MS from reaching it. A real arrival whose landing nobody confirmed (no
//   matched ADS-B aircraft, runway or on-block time, BLOCK_ON or provider word that it is down: estimator.js
//   landingConfirmed) is drawn in the air only and fades out at its derived touchdown; its route still shows its way in.
// - A real flight lands and departs on the runway in use: the live arrivals seen on final in the newest picture that had
//   any, for FINAL_VOTE.keepMs after they were seen, then (from PR M8) the METAR wind, then the layout's preferred
//   runway (airport/runwayInUse.js).
// - A trajectory is built when its inputs change (planInputsKey), never per frame: a demo flight's takes about 15 ms.
// - CN-18: a read hands its fixes and plans over at the render clock's time when it is ingested, not at the instant the
//   server answered it, so a read that arrives late (a slow network, a busy main thread) still blends over its whole
//   time instead of having part of it gone before the first frame draws it. The map's frames (`sample`) turn the drawn
//   heading no faster than a real aircraft (kinematics/smoothing.js: displayHeading) and count as moving only what
//   `relevant` says the map shows.
// - An aircraft is one movement, whatever a read calls it (11 December 2026): when a flight claims other traffic, when
//   the matcher takes its flight away (an arrival leaves its window two hours after it landed) or gives it the next one
//   (`h:<hex>` ↔ `f:<flightKey>`), its history, delay, blend and heading go on under the new name, so it neither starts
//   over nor waits for its delay to fill. The flight it was keeps none of them: without another aircraft it has its plan
//   alone, and once it happened no estimate places it, nor the other leg of its visit, while the aircraft it was goes on
//   in the picture; but an aircraft parked in the flight's stand as other traffic stays drawn as the flight, as it was.
// - Per sample, a track whose fix aged past its coast is rebuilt once from that fix (handoff.js: needsReplan) at the
//   instant the coast ended, so every screen blends the same way; with `defer` (useMapSituation: when the browser is
//   idle) the rebuild runs after the frame, which draws the coast carried on meanwhile. A fix stopped on the ground starts nothing
//   (estimator.js, Decision F-1): an aircraft parked at its stand, or a departure nothing recorded leaving, waits where
//   the fix has it, and a departure with its PUSHBACK leaves its stand then.
// - Playback (10 December 2026, «Reproducción exacta del tráfico real»): the tracks play their fixes back a few seconds
//   late (handoff.js: PLAYBACK, unless the store is made with `playback: null`), each fix with the class floor of the
//   aircraft read at the airfield's pace (delayFloorS). Every limit the store times comes D later (the end of live and
//   of the coast, a rebuild from an aged fix), a stopped aircraft that is about to set off keeps the frames going and
//   wakes the situation when it does, and the samples say the instant drawn (`drawnAt`) and how late it is (`delayS`).
//   The trails and the route are cut at that instant (drawnInstantOfHex). Demo flights and flights drawn from their plan
//   stay in real time (D = 0).

/** Between two frames further apart than this the drawn heading starts again from the track (displayHeading). */
const HEADING_GAP_MS = 5_000;

/** How long the store keeps a track nobody draws any more, from the last read that named it. */
export const FORGET_AFTER_MS = 10 * 60_000;
/**
 * A live aircraft «on final» votes for its runway (runwayInUse): this close to the threshold, below this height, not
 * climbing, with the threshold ahead within `maxOffDeg`. The votes of the newest picture that had any keep the runway
 * of real flights for `keepMs` after the newest of them was seen (contracts 2.3: «recent live arrivals»), so the gaps
 * between arrivals neither turn the runway back to the preferred one nor rebuild the trajectories planned on it.
 */
export const FINAL_VOTE = Object.freeze({
  maxDistanceM: 15 * NM, maxHeightM: ftToM(6_000), maxOffDeg: 20, climbMs: 1, keepMs: 30 * 60_000,
});
// The taxi-out a departure nobody imported is placed back from its take-off by: the server's demo constant.
const NOMINAL_TAXI_OUT_MS = 5 * 60_000;
// Below this speed an aircraft stands still (a fix on the ground under 2 kt holds its position).
const MOVING_MS = 0.5;

/** The ADS-B address of a fix as the store keeps it, or `null`. */
const addressOf = fix => (typeof fix?.hex === 'string' && fix.hex !== '' ? fix.hex.toLowerCase() : null);
/** The last trail part a track draws (handoff.js: renderTrack, `trailEpoch`). */
const lastPartOf = track => track.trailEpoch + (track.lastFix?.epoch ?? 0);
/** A track that lost its aircraft at `atMs`: nothing known of it, and what it draws next fades in as another trail part. */
const withoutAircraft = (track, atMs) => Object.freeze({
  ...createTrack({ id: track.id, kind: track.kind }), trailEpoch: lastPartOf(track) + 1, snapAtMs: atMs,
});

/**
 * CN-31: an ELEVANT aircraft stopped on the ground inside a stand's box is drawn on that stand's parking point with the
 * stand's heading, eased in over `easeMs`; one whose operation has its BLOCK_ON recorded (and no PUSHBACK) and whose
 * signal is gone stays on its assigned stand. A stand other than the assigned one is where it really is: it is drawn
 * there and the mismatch is said (`standMismatch`). The drawn turn rate (`turnDegS`, for the 3D bank) is smoothed with
 * the time constant `turnTauS`.
 */
export const STAND_PARKING = Object.freeze({ easeMs: 2_000, turnTauS: 1.5 });

const finite = value => typeof value === 'number' && Number.isFinite(value);
const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
// A counterpart's position: the API row's, else the region's or the world's airport of its code (M8).
const pointOf = counterpartPoint;
const angleBetween = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const milestoneAt = (row, code) => (Array.isArray(row?.milestones) ? row.milestones : [])
  .find(item => item?.code === code && item?.actualAt != null)?.actualAt ?? null;
const visitOf = row => row.visitKey ?? row.flightKey;
const registrationOf = row => text(row?.aircraft?.registration)?.toUpperCase().replace(/[^A-Z0-9]/g, '') || null;
/** Whether two legs of a visit fly one aircraft: unless both name a registration and they differ (a tail swap). */
const sameAircraft = (a, b) => a === b || registrationOf(a) === null || registrationOf(b) === null
  || registrationOf(a) === registrationOf(b);

/**
 * The key of what a flight's trajectory is built from (PR M6): equal keys, the same trajectory. It holds the flight's
 * key, direction and provider phase, its times (scheduled, estimated, actual and their kind), its BLOCK_ON and
 * PUSHBACK, whether it is imported, its stand (and, for a real flight nobody imported, the stand the API suggests:
 * estimator.js plannedStandOf), and from `ctx` the apron hold it waits at, the runway it lands and departs on, its
 * origin and destination, its performance category and whether ADS-B tracks it (`tracked`). Whether its landing is
 * confirmed (estimator.js: landingConfirmed) follows from those, its times, BLOCK_ON and phase. A demo flight's key holds its clock instead of
 * its phase and times: the server's demo phase and the row's phase move with the time while its instants stay, and a
 * rebuild would undo a continuation (fitDemoTrajectory: continueFrom).
 */
export function planInputsKey(flight, ctx = {}) {
  const demo = flight?.isDemo === true && flight?.demo ? flight.demo : null;
  const common = [
    flight?.flightKey ?? null, flight?.direction ?? null, flight?.imported === true,
    normalizeStandCode(text(flight?.stand?.code) ?? '') || null, ctx.apronHoldId ?? null,
    ctx.runway?.arrival ?? null, ctx.runway?.departure ?? null, pointOf(flight?.counterpart), ctx.destination ?? null,
    ctx.perfCategory ?? null,
  ];
  if (demo) {
    return JSON.stringify(['demo', ...common, demo.state ?? null, demo.appearAt ?? null, demo.touchdownAt ?? null,
      demo.onBlockAt ?? null, demo.scheduledOffBlockAt ?? null, demo.offBlockAt ?? null, demo.takeoffAt ?? null,
      demo.vanishAt ?? null]);
  }
  const planned = plannedStandOf(flight);
  return JSON.stringify(['flight', ...common, flight?.phase ?? null, flight?.scheduledAt ?? null,
    flight?.estimatedAt ?? null, flight?.actualAt ?? null, flight?.actualKind ?? null, milestoneAt(flight, 'BLOCK_ON'),
    milestoneAt(flight, 'PUSHBACK'), planned?.suggested === true ? normalizeStandCode(planned.code) || null : null,
    ctx.tracked === true]);
}

const indexes = new WeakMap();
function standOfCode(layout, code) {
  if (!layout || text(code) === null) return null;
  let index = indexes.get(layout);
  if (!index) {
    index = indexLayout(layout);
    indexes.set(layout, index);
  }
  const found = matchStand(code, index)?.stand ?? null;
  return found && found.retired !== true ? found : null;
}

/**
 * The live arrivals of a picture on final for a runway end of the layout, as runwayInUse takes them, with the instant
 * each was seen (`[{ trackDeg, positionAt }]`): airborne, not climbing, below 6 000 ft, within 15 NM of a threshold
 * that lies ahead of them on that end's heading.
 */
export function arrivalsOnFinal(fixes, layout) {
  const ends = runwayEnds(layout);
  const votes = [];
  for (const fix of Array.isArray(fixes) ? fixes : []) {
    if (fix?.onGround === true || !finite(fix?.trackDeg) || !finite(fix?.lon) || !finite(fix?.lat)) continue;
    if (finite(fix.vrateMs) && fix.vrateMs > FINAL_VOTE.climbMs) continue;
    const here = [fix.lon, fix.lat];
    const onFinal = ends.some(end => {
      const height = finite(fix.altM) ? fix.altM - ftToM(end.elevationFt) : 0;
      if (height > FINAL_VOTE.maxHeightM || haversineM(here, end.threshold) > FINAL_VOTE.maxDistanceM) return false;
      return angleBetween(initialBearing(here, end.threshold), end.headingTrue) <= FINAL_VOTE.maxOffDeg;
    });
    if (onFinal) votes.push({ trackDeg: fix.trackDeg, positionAt: fix.positionAt });
  }
  return votes;
}

/** A trajectory that never moves: a flight a stopped fix holds where it is (estimator.js), which is no route. */
const holdsStill = trajectory => trajectory.legs.every(leg => leg.kind === 'wait');

/**
 * A demo row as the map reads it once it took the flight for cancelled at `atMs` (leavingDemo): the flight cancelled,
 * and its demo clock as the server writes a cancelled one (no departure, vanishing then).
 */
function cancelledRow(row, atMs) {
  if (!row) return row;
  const demo = row.demo && typeof row.demo === 'object' ? Object.freeze({
    ...row.demo, state: 'Cancelled', phase: 'Gone', offBlockAt: null, takeoffAt: null,
    vanishAt: new Date(atMs).toISOString(),
  }) : row.demo;
  return Object.freeze({ ...row, phase: 'cancelled', demo });
}

/**
 * Whether a sample of a track moves: it has a speed, a blend or a fade under way, or it is fading out; with playback
 * (10 December 2026) also while a fix still to be played back lies more than a metre from where its track has it, so a
 * stopped aircraft about to set off keeps the frames going (handoff.js: movesAhead). Judged from its render, never from
 * the stand point an ELEVANT aircraft is drawn parked on (parkingOf): its still fixes are always off that one.
 */
function moves(track, render, tMs, config) {
  if (render === null) return false;
  if (finite(render.gsMs) && render.gsMs > MOVING_MS) return true;
  if (render.opacity < 1) return true;
  const blend = track?.blend;
  if (blend && tMs < blend.startMs + blend.durationMs) return true;
  if (finite(track?.snapAtMs) && tMs < track.snapAtMs + config.snapFadeS * 1_000) return true;
  return movesAhead(track, tMs, [render.lon, render.lat], config);
}

/**
 * The instants of a trajectory at which what the situation draws changes: it appears, lands, parks, leaves, fades, ends,
 * and moves on after a wait. 9 December 2026: nothing else woke the map's frames at the end of a wait in the middle of a
 * part (before the lead-in of a stand, at a holding point), so with nothing else moving in sight the aircraft stood
 * there until the next read, then jumped.
 */
function trajectoryInstants(trajectory) {
  if (!trajectory) return [];
  const instants = [trajectory.startMs];
  const first = phases => trajectory.legs.find(leg => phases.includes(leg.phase))?.t0Ms;
  instants.push(first(['landing']), first(['parked', 'holding']), first(['pushback', 'taxiOut']));
  trajectory.legs.forEach((leg, index) => {
    const next = trajectory.legs[index + 1];
    if (leg.kind === 'wait' && leg.durationMs > 0 && next !== undefined && next.kind !== 'wait') instants.push(leg.t1Ms);
  });
  const fade = trajectory.meta?.fade;
  if (fade) instants.push(fade.startMs);
  instants.push(trajectory.endMs);
  return instants.filter(finite);
}

/**
 * The motion of one map.
 * - `layout` (MDPC by default), `clock` (the render clock: core/frameLoop.js createRenderClock; the frame loop draws at
 *   its time, and a read is handed over at its `now()` when ingested), `perf` (perfFor), `build` (the trajectory
 *   builders, for the tests), `defer` (a function that runs a callback later: a rebuild from an aged fix waits for
 *   it instead of running inside a frame; none by default) and `playback` (handoff.js: PLAYBACK by default, the fixes
 *   played back D seconds late; `null` draws the newest fix carried on, as the map lab's frozen scenes do).
 * - `ingest({ picture, flights })`: the models of situationModel.js (toPictureModel, toFlightsModel), after every read;
 *   the same two again change nothing.
 * - `estimatesAt(tMs)`: the positions of the ELEVANT flights it estimates, for buildSituation's `estimates`. A demo
 *   flight a newer read no longer lists, while it fades out (leavingDemo), comes with its last row as `flight`: the
 *   situation draws it from that row, cancelled when it left before its touchdown.
 * - `sample(aircraft, tMs, { relevant })`: the aircraft of a situation where they are drawn at `tMs`, for the map's
 *   frames (their heading turns smoothly from frame to frame; `relevant(sampled)` says which count for isAnimating, all
 *   by default): each one the store knows takes
 *   its track's render (position, height, speed, heading, phase, mode, ageS, statusKey, opacity, timeScale, the instant
 *   drawn `drawnAt`, its delay `delayS`, `ahead` when it is carried on past its newest fix and, where a plan places it,
 *   quality 'estimated'), `null` when its track draws nothing then; one it does not know is as given.
 *   `sampleOne(id, tMs, aircraft)` does it for one. `sampleAhead(sampled, tMs)` says where the aircraft of a sample
 *   are drawn at a later instant without changing anything (the traffic layer's keyframes, traffic/keyframes.js).
 * - `isAnimating(tMs)`: whether anything drawn moves; `nextChangeAt(tMs)`: the next instant after `tMs` when what it
 *   estimates changes (an appearance, a touchdown, an on-block, an off-block, the end of a wait it moves on from, a fade,
 *   an ELEVANT flight's fix losing its signal or its coast at the instant drawn, an aircraft played back setting off
 *   from a stop), or `null`.
 * - `drawnInstantOfHex(hex, tMs)`: the instant the aircraft of an ADS-B address is drawn at when the render clock reads
 *   `tMs` (handoff.js: drawnInstant; `tMs` itself without playback, for an address it does not know and for one drawn
 *   in real time): the trails and the route are cut there.
 * - `trajectoryOf(flightKey)` and `followTargets(flightKey)` (`{ airport, threshold, stand, apronHold }`, for
 *   kinematics/followCamera.js): of a flight it plans.
 * - `trajectoryForRoute(flight)` (PR M6, for the chosen flight's route, traffic/routeFeatures.js): the trajectory it
 *   plans for a flight row, else, for one it does not draw (Decision F-1: merely scheduled, a departure waiting for
 *   its push-back, the other leg of a visit drawn as one aircraft), one built from its schedule for the route alone
 *   (cached by its inputs, never sampled for a position): an arrival from its origin to its stand, a departure from
 *   its stand at its planned off-block. A flight a stopped fix holds where it is (estimator.js) takes its visit's plan,
 *   else its schedule's, as one it does not draw. `null` for a cancelled or diverted flight, a demo flight it does not
 *   plan or that fades out after it left the reads, or without the instants.
 * - `aircraftOfFlight(flightKey)` (11 December 2026): the id the aircraft a flight last was goes on under in the last
 *   read, when that is not the flight itself (other traffic, or its next flight), else `null`.
 * - `runway()`: the runway in use for real flights (`{ arrival, departure, source }`: FINAL_VOTE), `dataAt()`: the
 *   server instant of the last read; `subscribe(listener)` hears every ingest; `clock` is the clock it was given.
 */
export function createMotionStore({
  layout = MDPC_LAYOUT, clock = null, perf = perfFor,
  build = { fitDemoTrajectory, buildArrivalTrajectory, buildDepartureTrajectory }, defer = null, playback = PLAYBACK,
} = {}) {
  const listeners = new Set();
  const tracks = new Map();
  const seenAt = new Map();
  // The heading each aircraft was drawn with by the last frame (`{ deg, tMs, epoch }`), and the rebuilds waiting.
  const headings = new Map();
  const pendingReplans = new Set();
  // CN-31: since when each ELEVANT aircraft stands parked on a stand (`{ code, sinceMs, from }`).
  const parking = new Map();
  // The trajectories built for the route of a flight the store does not draw, by its key: `{ key, trajectory }`.
  let routePlans = new Map();
  let plans = new Map();
  let units = [];
  let flightsByKey = new Map();
  // The limits of the tracks: with the store's playback, widened for a slow feed at every read (trackConfigFor).
  const baseConfig = playback === TRACK_CONFIG.playback ? TRACK_CONFIG : Object.freeze({ ...TRACK_CONFIG, playback });
  let config = baseConfig;
  // The track each ADS-B address went to with its last fix (`h:<hex>`, or the flight that claimed it): drawnInstantOfHex.
  // `holders`: the address whose fixes each track holds. `lastAircraft`: the address each flight last was.
  const hexIds = new Map();
  const holders = new Map();
  let lastAircraft = new Map();
  // The ids the last read drew or brought (ingest: `current`).
  let lastIds = new Set();
  let lastPicture;
  let lastFlights;
  let runway = runwayInUse({ layout });
  // The arrivals on final of the newest picture that had any, and when the newest of them was seen (FINAL_VOTE).
  let finalVote = null;
  let dataAt = null;
  let lastSample = null;

  const arp = Array.isArray(layout?.meta?.arp) ? layout.meta.arp : null;

  function trackOf(id, kind) {
    return tracks.get(id) ?? createTrack({ id, kind });
  }

  // The apron hold a flight without a stand waits at: its stand's terminal's, else the terminal the provider names
  // (`terminalCode`, a flight nobody imported: 12 December 2026, CM425 and UA2122 said terminal B and waited at A's),
  // else its suggested stand's terminal's (a demo not imported, a suggestion the layout does not place), or none.
  function apronHoldOf(row) {
    const terminal = text(row?.stand?.terminalCode) ?? text(row?.terminalCode)
      ?? standOfCode(layout, row?.suggestedStandCode)?.terminal ?? null;
    return apronHoldFor(layout, terminal);
  }

  function contextOf(row, { destination = null } = {}) {
    const hold = apronHoldOf(row);
    return {
      apronHoldId: hold?.id ?? null,
      apronHold: hold,
      runway,
      destination,
      perf: perf({ typeIcao: row?.aircraft?.typeIcaoCode ?? null, sizeCategory: row?.aircraft?.sizeCategory ?? null }),
    };
  }

  // The layout's stand a flight is planned to (its assigned one, else the one the API suggests for a flight nobody
  // imported: plannedStandOf) and whether it is the suggested one, or `{ stand: null }`.
  function plannedStand(row) {
    const planned = plannedStandOf(row);
    const stand = planned === null ? null : standOfCode(layout, planned.code);
    return { stand, suggested: stand !== null && planned.suggested };
  }

  // A real flight's trajectory from its schedule (or anchored at a live fix), or `null`. An arrival whose landing
  // nobody confirmed (estimator.js: landingConfirmed) and no ADS-B aircraft tracks (`ctx.tracked`: matched to it in this
  // read or before) is drawn in the air only, unless the trajectory is for its route (`route`): the route draws all its
  // way to its stand or hold.
  function realTrajectory(row, ctx, anchor = undefined, { route = false } = {}) {
    const { stand, suggested } = plannedStand(row);
    const activeRunwayIds = runwayIdsInUse(layout, ctx.runway);
    const times = flightTimesFromRow(row, parseInstant);
    if (row.direction === 'Departure') {
      const anchors = departureAnchors(times, {
        imported: row.imported === true, liveFixAtMs: null, nominalTaxiOutMs: NOMINAL_TAXI_OUT_MS,
      });
      return build.buildDepartureTrajectory({
        times: anchors, destination: pointOf(row.counterpart), layout, runwayEnd: runwayEnd(layout, ctx.runway.departure),
        stand, apronHold: stand ? null : ctx.apronHold, perf: ctx.perf, activeRunwayIds, suggested,
        ...(anchor === undefined ? {} : { anchor }),
      });
    }
    return build.buildArrivalTrajectory({
      times, origin: pointOf(row.counterpart), layout, runwayEnd: runwayEnd(layout, ctx.runway.arrival), stand,
      apronHold: stand ? null : ctx.apronHold, perf: ctx.perf, imported: row.imported === true, activeRunwayIds,
      suggested, confirmed: route || row.isDemo === true || ctx.tracked === true || landingConfirmed(times, row.phase),
      ...(anchor === undefined ? {} : { anchor }),
    });
  }

  // A demo visit's trajectory: fitted to the server's instants, continued from the one drawn when it was imported or
  // given another stand after the touchdown, and faded where it is when cancelled. A continuation lasts: rebuilt for its
  // same stand (an off-block, «Terminar demo», a new state), the trajectory continues again from the instant the drawn
  // one did (its `meta.anchor.continuedAtMs`, before any off-block), so its taxi stays as drawn and only what follows
  // the arrival changes.
  function demoTrajectory(unit, previous, flights) {
    const clockOfDemo = demoClock(unit.demo, parseInstant);
    if (clockOfDemo === null) return null;
    const imported = unit.arrival.imported === true;
    const stand = standOfCode(layout, unit.arrival.stand?.code ?? unit.departure?.stand?.code);
    const target = imported && stand ? stand.code : null;
    const old = previous?.trajectory ?? null;
    const continuedAtMs = old?.meta?.anchor?.continuedAtMs;
    let continueFrom = null;
    if (old !== null) {
      if (clockOfDemo.state === 'Cancelled') {
        if (previous.state !== 'Cancelled') continueFrom = { trajectory: old };
      } else if (target !== null && previous.target !== target && finite(flights?.serverTime)) {
        continueFrom = { trajectory: old, atMs: flights.serverTime };
      } else if (target !== null && previous.target === target && finite(continuedAtMs)) {
        continueFrom = { trajectory: old, atMs: continuedAtMs };
      }
    }
    const trajectory = build.fitDemoTrajectory({
      demo: clockOfDemo, imported, stand, apronHold: unit.ctx.apronHold, counterpart: pointOf(unit.arrival.counterpart),
      destination: unit.ctx.destination, perf: unit.ctx.perf, layout, continueFrom,
    });
    return { trajectory, state: clockOfDemo.state, target, offBlockAtMs: clockOfDemo.offBlockAtMs };
  }

  // Whether `id` is other traffic on the ground inside `row`'s stand: the stand hides it (situationModel.js:
  // ownedStandCodes) and the flight goes on drawing it there, as it does for a transponder parked there unrecognised.
  function parkedInStand(row, id) {
    if (row === null || !id.startsWith('h:')) return false;
    const fix = tracks.get(id)?.lastFix ?? null;
    return fix?.onGround === true && isInStand(standOfCode(layout, row?.stand?.code), [fix.lon, fix.lat]);
  }

  // Whether the aircraft of `row`'s visit (`legs`) goes on in the picture (`current`: the ids of this read) under a name
  // that is none of the visit's, so no estimate places `row`: the aircraft a leg last was, once that leg happened (an
  // arrival that landed, a departure that took off; before it a match the server withdrew says nothing of where the
  // flight is), the other leg's unless the legs name different registrations (a tail swap). As another flight, or as
  // other traffic anywhere but on the ground in `row`'s stand (parkedInStand).
  function goesOnElsewhere(row, legs, current) {
    const visitIds = new Set(legs.map(leg => `f:${leg.flightKey}`));
    return legs.some(leg => {
      if (leg.actualAt == null || !sameAircraft(leg, row)) return false;
      const id = hexIds.get(lastAircraft.get(leg.flightKey));
      if (id === undefined || visitIds.has(id) || !current.has(id)) return false;
      return !parkedInStand(row, id);
    });
  }

  // The visits of the flights and what the store plans for each (one aircraft per visit). `current`: the ids of the
  // aircraft this read brought.
  function unitsOf(flights, claimed, current) {
    const visits = new Map();
    for (const row of flights?.flights ?? []) {
      if (row?.flightKey == null) continue;
      const legs = visits.get(visitOf(row)) ?? [];
      legs.push(row);
      visits.set(visitOf(row), legs);
    }
    const planned = [];
    for (const [visitKey, legs] of visits) {
      const arrival = legs.find(leg => leg.direction !== 'Departure') ?? null;
      const departure = legs.find(leg => leg.direction === 'Departure') ?? null;
      const demoLeg = legs.find(leg => leg.isDemo === true && leg.demo) ?? null;
      if (demoLeg) {
        const first = arrival ?? demoLeg;
        const ctx = contextOf(first, { destination: pointOf(departure?.counterpart) ?? pointOf(first.counterpart) });
        // A demo flight always uses the layout's preferred runway: the runway in use is not one of its inputs.
        planned.push({
          id: `v:${visitKey}`, kind: 'demo', demo: demoLeg.demo, arrival: first, departure, ctx, estimated: true,
          key: planInputsKey({ ...first, demo: demoLeg.demo }, {
            apronHoldId: ctx.apronHoldId, destination: ctx.destination, perfCategory: ctx.perf.category,
          }),
        });
        continue;
      }
      const live = legs.find(leg => claimed.has(leg.flightKey) && leg.direction === 'Departure')
        ?? legs.find(leg => claimed.has(leg.flightKey)) ?? null;
      const departureDrawn = departure !== null && shouldEstimate(departure, { hasLiveFix: claimed.has(departure.flightKey) }).draw;
      for (const row of [arrival, departure]) {
        if (row === null) continue;
        const hasFix = claimed.has(row.flightKey);
        const drawn = row.direction === 'Departure' ? departureDrawn : shouldEstimate(row).draw;
        // A visit with a live fix is drawn by the fix: its leg plans only to coast along; the other leg draws nothing.
        if (live !== null && row !== live) continue;
        if (live === null && row === arrival && departureDrawn) continue;
        if (!drawn) continue;
        // A live ADS-B aircraft matched to the flight, now or before, confirms its landing (12 December 2026).
        const ctx = { ...contextOf(row), tracked: hasFix || lastAircraft.has(row.flightKey) };
        planned.push({
          id: `${row.direction === 'Departure' ? 'd' : 'a'}:${row.flightKey}`, kind: 'flight', row, ctx,
          estimated: !hasFix && !goesOnElsewhere(row, legs, current),
          key: planInputsKey(row, { ...ctx, perfCategory: ctx.perf.category }),
        });
      }
    }
    return planned;
  }

  // The flight keys a unit draws its aircraft as at `tMs`.
  function drawnKeyAt(unit, tMs) {
    if (unit.kind !== 'demo') return unit.row.flightKey;
    const offBlock = unit.plan?.offBlockAtMs;
    if (unit.departure && finite(offBlock) && tMs >= offBlock) return unit.departure.flightKey;
    return unit.arrival.flightKey;
  }
  const keysOf = unit => (unit.kind === 'demo'
    ? [unit.arrival.flightKey, ...(unit.departure ? [unit.departure.flightKey] : [])]
    : [unit.row.flightKey]);

  function dispatchPlan(unit, atMs) {
    for (const key of keysOf(unit)) {
      const id = `f:${key}`;
      const track = trackOf(id, 'aviam');
      tracks.set(id, reduceTrack(track, { type: 'plan', trajectory: unit.plan?.trajectory ?? null, atMs }, config));
    }
  }

  // A demo visit of the last read that a newer read of the same station no longer lists (the server dismissed its rows
  // before the import: a cancellation, OCC's dismissal, «Terminar demo», the worker at vanishAt): the unit it leaves
  // as, fading out where it is drawn from `atMs` (the instant of that read; kinematics/demoProfile.js:
  // endDemoTrajectory), or `null` once nothing of it is left to draw at `nowMs`. Before its touchdown a flight nobody
  // imported leaves the reads only cancelled (contracts 1.1: «Cancelar vuelo» before it, «Terminar demo» after; OCC's
  // dismissal cancels it too), so it fades out cancelled by the provider and its rows read as cancelled; after it, or
  // imported (its rows are never dismissed: OCC cancelled its turnaround), nothing new is said. One that was fading
  // already (cancelled, past its own vanishAt, or leaving) goes on as it is.
  function leavingDemo(unit, atMs, nowMs) {
    const trajectory = unit.plan?.trajectory ?? null;
    if (trajectory === null) return null;
    let leaving = unit;
    if (unit.leaving !== true) {
      const fade = trajectory.meta?.fade ?? null;
      if (unit.plan.state === 'Cancelled' || (fade !== null && fade.startMs <= atMs)) {
        leaving = { ...unit, leaving: true };
      } else {
        const clockOfDemo = demoClock(unit.demo, parseInstant);
        const cancelled = unit.arrival.imported !== true && clockOfDemo !== null && atMs < clockOfDemo.touchdownAtMs;
        const ended = endDemoTrajectory(trajectory, { atMs, statusKey: cancelled ? 'cancelledByProvider' : null });
        if (ended === null) return null;
        leaving = {
          ...unit,
          leaving: true,
          arrival: cancelled ? cancelledRow(unit.arrival, atMs) : unit.arrival,
          departure: cancelled ? cancelledRow(unit.departure, atMs) : unit.departure,
          plan: {
            ...unit.plan, key: `${unit.plan.key}|left`, trajectory: ended, state: cancelled ? 'Cancelled' : unit.plan.state,
          },
        };
      }
    }
    return nowMs < leaving.plan.trajectory.endMs ? leaving : null;
  }

  function ingest({ picture = null, flights = null } = {}) {
    if (picture === lastPicture && flights === lastFlights) return;
    const previousFlights = lastFlights ?? null;
    const previousUnits = units;
    lastPicture = picture;
    lastFlights = flights;
    config = trackConfigFor(picture?.refreshAfterSeconds, baseConfig);
    flightsByKey = flights?.byKey ?? new Map((flights?.flights ?? []).map(row => [row.flightKey, row]));
    dataAt = Math.max(picture?.serverTime ?? -Infinity, flights?.serverTime ?? -Infinity);
    if (!finite(dataAt)) dataAt = null;
    const owners = claimFixes({ picture, flights });
    const current = new Set();
    // The instant the read is handed over at (CN-18): the render clock's now, else the server's answer.
    const clockNow = clock?.now?.();
    const receivedAt = finite(clockNow) ? clockNow : null;
    // «Pausar movimiento»: that now stands still while the reads go on, so it does not say how late a fix came (the
    // server's answer does, for an aircraft's first one).
    const paused = clock?.isPaused?.() === true;
    const arrivedAt = paused && finite(picture?.serverTime) ? picture.serverTime : null;

    // Every fix of the picture on its aircraft's track, received now. Also when only the flights changed: a picture
    // read before the flights left the fix of an ELEVANT flight on other traffic's track, and the flight takes it now
    // (with the track other traffic had, when the flight's own draws nothing); a track that has the fix already keeps
    // it as it is (handoff.js: onFix).
    // Playback: the class floor of D (handoff.js: delayFloorS), the same for every fix of this read and only of the
    // aircraft it brings: one gone from the picture, whose track is kept a while, delays nobody.
    const named = owners.fixes.map(fix => ({ fix, hex: addressOf(fix), ...fixIdentity(fix, owners) }));
    const renamed = renamedAircraft(named);
    const floorS = delayFloorS(named.map(({ id }) => renamed.get(id)?.track ?? tracks.get(id)), config,
      receivedAt ?? picture?.serverTime ?? null);
    // The flights whose track lost its aircraft in this read: their plan is handed to it again.
    const bereft = new Set();
    for (const { fix, hex, id, flight } of named) {
      current.add(id);
      const fixAt = receivedAt ?? (finite(picture?.serverTime) ? picture.serverTime : fix.positionAt);
      if (hex !== null && tracks.get(id)?.lastFix != null && holders.get(id) !== hex) {
        tracks.set(id, withoutAircraft(tracks.get(id), fixAt));
        bereft.add(id);
      }
      tracks.set(id, reduceTrack(trackForFix(id, flight, renamed.get(id) ?? null, fixAt), {
        type: 'fix', fix, atMs: fixAt, floorS, paused, arrivedAt,
      }, config));
      if (hex === null) continue;
      hexIds.set(hex, id);
      holders.set(id, hex);
      if (flight) lastAircraft.set(flight.flightKey, hex);
    }
    for (const [id, { fromId }] of renamed) {
      if (current.has(fromId)) continue;
      // A flight whose aircraft stays parked in its stand as other traffic goes on drawing it there (goesOnElsewhere):
      // its track stays as it was, at full opacity and in its parking, and is rebuilt from that fix once it aged.
      if (fromId.startsWith('f:') && parkedInStand(flightsByKey.get(fromId.slice(2)) ?? null, id)) continue;
      for (const map of [holders, headings, parking]) map.delete(fromId);
      if (fromId.startsWith('h:')) {
        tracks.delete(fromId);
        seenAt.delete(fromId);
      } else {
        tracks.set(fromId, withoutAircraft(tracks.get(fromId), receivedAt ?? dataAt ?? 0));
        bereft.add(fromId);
      }
    }
    lastAircraft = new Map([...lastAircraft].filter(([key]) => flightsByKey.has(key)));

    // The runway in use for real flights (FINAL_VOTE): the arrivals on final of the newest picture that had any, while
    // they are recent; then a plan for every visit the map draws.
    const onFinal = arrivalsOnFinal(owners.fixes, layout);
    const seenOnFinal = Math.max(...onFinal.map(vote => vote.positionAt));
    if (onFinal.length > 0 && (finalVote === null || seenOnFinal >= finalVote.seenAt)) {
      finalVote = { arrivals: onFinal, seenAt: seenOnFinal };
    }
    const recent = finalVote !== null && dataAt !== null && dataAt - finalVote.seenAt <= FINAL_VOTE.keepMs;
    runway = runwayInUse({ recentLiveArrivals: recent ? finalVote.arrivals : [], wind: null, layout });
    const atMs = finite(flights?.serverTime) ? flights.serverTime : (dataAt ?? 0);
    const planAt = receivedAt ?? atMs;
    const next = new Map();
    units = unitsOf(flights, owners.claimed, current);
    for (const unit of units) {
      const previous = plans.get(unit.id) ?? null;
      if (previous !== null && previous.key === unit.key) {
        unit.plan = previous;
      } else if (unit.kind === 'demo') {
        unit.plan = { key: unit.key, ...demoTrajectory(unit, previous, flights) };
      } else {
        unit.plan = { key: unit.key, trajectory: realTrajectory(unit.row, unit.ctx) };
      }
      next.set(unit.id, unit.plan);
      if (unit.plan !== previous || keysOf(unit).some(key => bereft.has(`f:${key}`))) dispatchPlan(unit, planAt);
      for (const key of keysOf(unit)) current.add(`f:${key}`);
    }
    // A demo visit that left the reads of its station fades out where it is before it is forgotten (leavingDemo).
    if (flights !== null && previousFlights !== null && flights.stationId === previousFlights.stationId) {
      const listed = new Set(units.map(unit => unit.id));
      for (const unit of previousUnits) {
        if (unit.kind !== 'demo' || listed.has(unit.id)) continue;
        const leaving = leavingDemo(unit, atMs, dataAt ?? atMs);
        if (leaving === null) continue;
        units.push(leaving);
        next.set(leaving.id, leaving.plan);
        if (leaving.plan !== unit.plan) dispatchPlan(leaving, planAt);
        for (const key of keysOf(leaving)) current.add(`f:${key}`);
      }
    }
    plans = next;
    // A route's own trajectory goes with its flight's row.
    routePlans = new Map([...routePlans].filter(([key]) => flightsByKey.has(key)));

    // A track nobody draws is kept a while (an aircraft may come back) and then forgotten.
    const now = dataAt ?? 0;
    for (const id of current) seenAt.set(id, now);
    lastIds = current;
    for (const id of [...tracks.keys()]) {
      if (current.has(id)) continue;
      if (now - (seenAt.get(id) ?? now) > FORGET_AFTER_MS) {
        tracks.delete(id);
        seenAt.delete(id);
      }
    }
    for (const [hex, id] of [...hexIds]) if (!tracks.has(id)) hexIds.delete(hex);
    for (const id of [...holders.keys()]) if (!tracks.has(id)) holders.delete(id);
    lastSample = null;
    listeners.forEach(listener => listener());
  }

  function estimatesAt(tMs) {
    const estimates = [];
    for (const unit of units) {
      if (!unit.estimated || !unit.plan?.trajectory) continue;
      const flightKey = drawnKeyAt(unit, tMs);
      const render = renderTrack(tracks.get(`f:${flightKey}`), tMs, config);
      if (render === null) continue;
      // A demo visit no read lists any more brings the row it is drawn from (leavingDemo).
      const row = unit.leaving === true ? [unit.arrival, unit.departure].find(leg => leg?.flightKey === flightKey) : null;
      estimates.push(Object.freeze({
        flightKey, lon: render.lon, lat: render.lat, altM: render.altM, gsMs: render.gsMs, trackDeg: render.trackDeg,
        vrateMs: render.vrateMs, onGround: render.onGround, positionAt: tMs, statusKey: render.statusKey,
        timeScale: render.timeScale, opacity: render.opacity, mode: render.mode, ...(row ? { flight: row } : {}),
      }));
    }
    return Object.freeze(estimates);
  }

  // A track whose fix aged past its coast gets the trajectory rebuilt from that fix, once, at the instant the coast
  // ended (handoff.js: needsReplan), so every screen blends the same way. The builders keep Decision F-1 with a stopped
  // fix (estimator.js): the row's times and stand say whether it waits or leaves its stand. With playback the coast ends
  // when the instant drawn reaches it, D later (handoff.js: clockInstantOf).
  function replanFromFix(id, track, item) {
    const fix = track.lastFix;
    const row = flightsByKey.get(item?.flightKey) ?? null;
    const coastS = fix.onGround ? config.groundCoastMaxAgeS : config.coastMaxAgeS;
    const atMs = Math.max(clockInstantOf(track, fix.positionAt + coastS * 1_000, config), track.plan?.atMs ?? -Infinity);
    let trajectory = null;
    // CN-31: a fix on the ground is rebuilt only when it has the aircraft stopped in its own stand (parked there, or
    // leaving it at its recorded PUSHBACK); anywhere else a real aircraft holds where it was reported and no taxi route
    // is estimated for it (the plan records the fix without a trajectory, so it is not asked again).
    const groundHold = fix.onGround === true
      && !(isStoppedOnGround(fix) && isInStand(standOfCode(layout, row?.stand?.code), [fix.lon, fix.lat]));
    if (row !== null && !groundHold) {
      const ctx = contextOf(row);
      trajectory = realTrajectory(row, ctx, { kind: 'fix', fix });
    }
    const next = reduceTrack(track, { type: 'plan', trajectory, atMs, anchorFixAt: fix.positionAt, hold: groundHold }, config);
    tracks.set(id, next);
    return next;
  }

  // The aircraft a read names otherwise than the one before, by their new id: `{ fromId, track, heading, stand }`, what
  // each had under its old name. All looked up before any fix of the read is added, so two aircraft that exchange their
  // flights keep each its own.
  function renamedAircraft(named) {
    const renamed = new Map();
    for (const { hex, id } of named) {
      const fromId = hex === null ? undefined : hexIds.get(hex);
      if (fromId === undefined || fromId === id || holders.get(fromId) !== hex || !tracks.has(fromId)) continue;
      renamed.set(id, {
        fromId, track: tracks.get(fromId), heading: headings.get(fromId) ?? null, stand: parking.get(fromId) ?? null,
      });
    }
    return renamed;
  }

  // The track a fix goes on: its own, or, for an aircraft under a new name (`before`: renamedAircraft) still drawn at
  // `atMs`, the one it had (its fixes, delay, blend and trail part) with the plan of the flight it is now, so it goes on
  // where it was drawn. Its trail part is never the one that name was last drawn in: the layers join no two aircraft.
  function trackForFix(id, flight, before, atMs) {
    const own = trackOf(id, flight ? 'aviam' : 'other');
    if (before === null || before.track.lastFix === null || renderTrack(before.track, atMs, config) === null) return own;
    const { track } = before;
    const trailEpoch = tracks.has(id) ? Math.max(track.trailEpoch, lastPartOf(own) + 1) : track.trailEpoch;
    if (before.heading !== null) {
      headings.set(id, { ...before.heading, epoch: before.heading.epoch - track.trailEpoch + trailEpoch });
    }
    if (flight && before.stand !== null) parking.set(id, before.stand);
    else parking.delete(id);
    return Object.freeze({ ...track, id, kind: own.kind, plan: own.plan, trailEpoch });
  }

  // A rebuild from an aged fix (replanFromFix) after the frame that found it due, when `defer` runs it.
  function replanLater(id, item, tMs) {
    if (pendingReplans.has(id)) return;
    pendingReplans.add(id);
    defer(() => {
      pendingReplans.delete(id);
      const track = tracks.get(id);
      if (track && needsReplan(track, tMs, config)) replanFromFix(id, track, item);
    });
  }

  function sampleItem(item, tMs, smooth = false) {
    if (item == null) return null;
    let track = tracks.get(item.id);
    if (!track) return item;
    if (needsReplan(track, tMs, config)) {
      if (typeof defer === 'function') replanLater(item.id, item, tMs);
      else track = replanFromFix(item.id, track, item);
    }
    track = reduceTrack(track, { type: 'tick', tMs }, config);
    tracks.set(item.id, track);
    const render = renderTrack(track, tMs, config);
    if (render === null) {
      if (smooth) headings.delete(item.id);
      return null;
    }
    let trackDeg = smooth ? smoothedHeading(item.id, render, tMs) : render.trackDeg;
    const parked = parkingOf(item, render, tMs);
    let { lon, lat } = render;
    if (parked !== null) {
      ({ lon, lat } = parked);
      trackDeg = parked.trackDeg;
      if (smooth) headings.set(item.id, { ...(headings.get(item.id) ?? {}), deg: trackDeg, tMs, epoch: render.trailEpoch, turn: 0 });
    }
    const turnDegS = smooth ? (headings.get(item.id)?.turn ?? 0) : 0;
    let quality = render.quality === 'estimated' ? 'estimated' : item.quality;
    // The operation's own BLOCK_ON on its assigned stand is the real state, not an estimate (CN-31).
    if (parked?.reported === true) quality = 'reported';
    return {
      sampled: Object.freeze({
        ...item,
        lon,
        lat,
        altM: render.altM,
        gsMs: render.gsMs,
        trackDeg,
        vrateMs: render.vrateMs,
        onGround: render.onGround,
        phase: render.phase ?? item.phase ?? null,
        mode: render.mode,
        quality,
        turnDegS,
        parkedStand: parked?.code ?? null,
        standMismatch: parked?.mismatch ?? null,
        ageS: render.ageS ?? item.ageS ?? 0,
        statusKey: render.statusKey,
        opacity: render.opacity,
        timeScale: render.timeScale,
        runwayIdent: runwayIdentOf(track, item),
        runwaySource: runwaySourceOf(track, item),
        // The part of its trail it is in: the keyframes never join two of them (traffic/keyframes.js).
        trailEpoch: render.trailEpoch,
        // Playback (10 December 2026): the instant drawn, how late it is and whether it is carried on past its data.
        drawnAt: render.drawnAt,
        delayS: render.delayS,
        ahead: render.ahead,
      }),
      moving: moves(track, render, tMs, config) || parked?.easing === true,
    };
  }

  // The stand a point lies in (its box), the assigned one first.
  function standAt(point, assigned) {
    if (assigned && isInStand(assigned, point)) return assigned;
    return (layout?.stands ?? []).find(stand => stand.retired !== true && isInStand(stand, point)) ?? null;
  }

  // Where an ELEVANT aircraft stands parked (STAND_PARKING), or null: `{ lon, lat, trackDeg, code, mismatch, reported,
  // easing }`.
  // With `peek` (sampleAhead) it reads the parking state and changes nothing.
  function parkingOf(item, render, tMs, { peek = false } = {}) {
    const stopped = render.onGround === true && !(finite(render.gsMs) && render.gsMs >= HEADING_RATES.holdBelowMs);
    if (item.kind !== 'aviam' || !stopped) {
      if (!peek) parking.delete(item.id);
      return null;
    }
    const row = flightsByKey.get(item.flightKey) ?? null;
    const assigned = standOfCode(layout, row?.stand?.code);
    const times = row ? flightTimesFromRow(row, parseInstant) : null;
    const onBlocks = row !== null && row.direction !== 'Departure' && finite(times?.blockOnAtMs) && !finite(times?.pushbackAtMs);
    let stand = standAt([render.lon, render.lat], assigned);
    // Its signal gone after the BLOCK_ON on its assigned stand: it is there (the tablet said so).
    if (stand === null && onBlocks && assigned !== null && render.quality !== 'live' && render.mode !== 'live') stand = assigned;
    if (stand === null) {
      if (!peek) parking.delete(item.id);
      return null;
    }
    let state = parking.get(item.id);
    if (!state || state.code !== stand.code || tMs < state.sinceMs) {
      state = { code: stand.code, sinceMs: tMs, from: { lon: render.lon, lat: render.lat, trackDeg: render.trackDeg } };
      if (!peek) parking.set(item.id, state);
    }
    const u = Math.min(1, Math.max(0, (tMs - state.sinceMs) / STAND_PARKING.easeMs));
    const w = u * u * (3 - 2 * u);
    const [cx, cy] = stand.center;
    const fromDeg = finite(state.from.trackDeg) ? state.from.trackDeg : stand.headingTrue;
    const trackDeg = ((fromDeg + angleDiff(fromDeg, stand.headingTrue) * w) % 360 + 360) % 360;
    return {
      lon: state.from.lon + (cx - state.from.lon) * w,
      lat: state.from.lat + (cy - state.from.lat) * w,
      trackDeg,
      code: stand.code,
      mismatch: assigned !== null && assigned.code !== stand.code
        ? Object.freeze({ assigned: assigned.code, actual: stand.code }) : null,
      // Said as the tablet's on-block only while no live signal says where it is.
      reported: onBlocks && assigned !== null && assigned.code === stand.code && render.mode !== 'live',
      easing: u < 1,
    };
  }

  // The runway a flight's plan lands or departs on, and where that choice comes from (the data block says it).
  function runwayIdentOf(track, item) {
    const meta = track.plan?.trajectory?.meta;
    if (!meta || item.kind !== 'aviam') return null;
    return (item.direction === 'Departure' ? meta.departureRunwayIdent : meta.runwayIdent) ?? meta.runwayIdent ?? null;
  }
  function runwaySourceOf(track, item) {
    if (runwayIdentOf(track, item) === null) return null;
    return item.isDemo === true ? 'demo' : runway.source;
  }

  // The heading a frame draws (displayHeading): turned from the last frame's no faster than a real aircraft, except
  // where a plan places it (the tangent of its path), after a snap or after a gap between frames.
  function headingAfter(previous, render, tMs) {
    const usable = previous !== null && previous.epoch === render.trailEpoch && tMs >= previous.tMs
      && tMs - previous.tMs <= HEADING_GAP_MS;
    const deg = displayHeading({
      prevDeg: usable ? previous.deg : null, trackDeg: render.trackDeg, gsMs: render.gsMs, onGround: render.onGround,
      dtS: usable ? (tMs - previous.tMs) / 1000 : 0, estimated: render.quality === 'estimated',
    });
    return { usable, deg };
  }
  function smoothedHeading(id, render, tMs) {
    const previous = headings.get(id) ?? null;
    const { usable, deg } = headingAfter(previous, render, tMs);
    if (finite(deg)) {
      // The drawn turn rate, smoothed (STAND_PARKING.turnTauS): the 3D layer banks the aircraft by it.
      let turn = 0;
      if (usable && tMs > previous.tMs) {
        const dtS = (tMs - previous.tMs) / 1000;
        const rate = angleDiff(previous.deg, deg) / dtS;
        const k = 1 - Math.exp(-dtS / STAND_PARKING.turnTauS);
        turn = (previous.turn ?? 0) + ((finite(rate) ? rate : 0) - (previous.turn ?? 0)) * k;
      } else if (usable) turn = previous.turn ?? 0;
      headings.set(id, { deg, tMs, epoch: render.trailEpoch, turn });
    } else headings.delete(id);
    return finite(deg) ? deg : render.trackDeg;
  }

  function sample(aircraft, tMs, { relevant = null } = {}) {
    const list = Array.isArray(aircraft) ? aircraft : [];
    let moving = false;
    const result = list.map(item => {
      const out = sampleItem(item, tMs, true);
      if (out === null) return null;
      if (out === item) return item;
      if (out.moving && !moving && (typeof relevant !== 'function' || relevant(out.sampled))) moving = true;
      return out.sampled;
    });
    lastSample = { tMs, moving, ids: new Set(list.map(item => item?.id)) };
    return result;
  }

  // Where the aircraft of a frame's sample (`sampled`, sample's answer) are drawn at a later `tMs`, changing nothing:
  // no tick, no rebuild, no heading or parking state kept (PR M2: the traffic layer's keyframes). Each one the store
  // knows takes `{ id, lon, lat, altM, gsMs, trackDeg, onGround, opacity, trailEpoch }`, its heading turned from the
  // one the last frame drew no faster than sample would; `null` when its track draws nothing then; one it does not know
  // stays as given.
  function sampleAhead(sampled, tMs) {
    const list = Array.isArray(sampled) ? sampled : [];
    return list.map(item => {
      if (item == null) return null;
      const track = tracks.get(item.id);
      if (!track) return item;
      const render = renderTrack(track, tMs, config);
      if (render === null) return null;
      const parked = parkingOf(item, render, tMs, { peek: true });
      let trackDeg;
      if (parked !== null) trackDeg = parked.trackDeg;
      else {
        const { deg } = headingAfter(headings.get(item.id) ?? null, render, tMs);
        trackDeg = finite(deg) ? deg : render.trackDeg;
      }
      return Object.freeze({
        id: item.id,
        lon: parked?.lon ?? render.lon,
        lat: parked?.lat ?? render.lat,
        altM: render.altM,
        gsMs: render.gsMs,
        trackDeg,
        onGround: render.onGround,
        opacity: render.opacity,
        trailEpoch: render.trailEpoch,
      });
    });
  }

  function sampleOne(id, tMs, aircraft = null) {
    const item = aircraft ?? (tracks.has(id) ? { id } : null);
    const out = sampleItem(item, tMs);
    if (out === null || out === item) return out;
    return out.sampled;
  }

  function isAnimating(tMs) {
    if (lastSample !== null && lastSample.tMs === tMs) return lastSample.moving;
    for (const [id, track] of tracks) {
      if (lastSample !== null && !lastSample.ids.has(id)) continue;
      if (moves(track, renderTrack(track, tMs, config), tMs, config)) return true;
    }
    return false;
  }

  function nextChangeAt(tMs) {
    let next = null;
    const consider = at => {
      if (finite(at) && at > tMs && (next === null || at < next)) next = at;
    };
    for (const unit of units) {
      trajectoryInstants(unit.plan?.trajectory).forEach(consider);
      consider(unit.plan?.offBlockAtMs);
    }
    // An ELEVANT flight's fix losing its signal, then its coast, at the instant drawn (with playback D later); other
    // traffic changes nothing the situation holds (its frames carry it on and fade it out), so its ages add no instant.
    // Playback: any aircraft standing still at the instant drawn that sets off later wakes the frames then.
    for (const track of tracks.values()) {
      const fix = track.lastFix;
      if (!fix) continue;
      consider(playbackStartAt(track, tMs, config));
      if (track.kind !== 'aviam') continue;
      consider(clockInstantOf(track, fix.positionAt + config.liveMaxAgeS * 1_000, config) + 1);
      consider(clockInstantOf(track, fix.positionAt
        + (fix.onGround ? config.groundCoastMaxAgeS : config.coastMaxAgeS) * 1_000, config) + 1);
    }
    return next;
  }

  function drawnInstantOfHex(hex, tMs) {
    const id = typeof hex === 'string' ? hexIds.get(hex.toLowerCase()) : undefined;
    return drawnInstant(id === undefined ? null : tracks.get(id) ?? null, tMs, config);
  }

  function trajectoryOf(flightKey) {
    const fromTrack = tracks.get(`f:${flightKey}`)?.plan?.trajectory ?? null;
    if (fromTrack) return fromTrack;
    const unit = units.find(candidate => keysOf(candidate).includes(flightKey));
    return unit?.plan?.trajectory ?? null;
  }

  // A departure's trajectory for its route alone: from its stand (or apron hold) at its push-back, else its planned
  // off-block, without any rule of when it may be drawn leaving. A stand the API only suggests stays one
  // (`meta.standSuggested`: the route marks it «Posición sugerida», 12 December 2026).
  function routeDeparture(row, ctx) {
    const times = flightTimesFromRow(row, parseInstant);
    const offBlockMs = [times.pushbackAtMs, times.estimatedAtMs, times.scheduledAtMs].find(finite) ?? null;
    if (offBlockMs === null) return null;
    const { stand, suggested } = plannedStand(row);
    return build.buildDepartureTrajectory({
      times: { offBlockMs, takeoffMs: times.actualKind === 'Runway' ? times.actualAtMs : null },
      destination: pointOf(row.counterpart), layout, runwayEnd: runwayEnd(layout, ctx.runway.departure), stand,
      apronHold: stand ? null : ctx.apronHold, perf: ctx.perf, activeRunwayIds: runwayIdsInUse(layout, ctx.runway),
      suggested,
    });
  }

  // What the store plans now for a flight it draws: its track's plan (rebuilt from its last fix once that aged) unless
  // that only holds it where a stopped fix left it, else its visit's; `null` for a flight no visit of the last read
  // draws, and for a demo visit that left the reads and fades out (leavingDemo).
  function plannedFor(flightKey) {
    const unit = units.find(candidate => keysOf(candidate).includes(flightKey));
    if (!unit || unit.leaving === true) return null;
    const tracked = tracks.get(`f:${flightKey}`)?.plan?.trajectory ?? null;
    if (tracked !== null && !holdsStill(tracked)) return tracked;
    return unit.plan?.trajectory ?? null;
  }

  function trajectoryForRoute(row) {
    const key = row?.flightKey ?? null;
    if (key === null || row.phase === 'cancelled' || row.phase === 'diverted') return null;
    const planned = plannedFor(key);
    if (row.isDemo === true) return planned;
    // An arrival drawn in the air only (its landing unconfirmed) still shows its way to its stand or hold.
    if (planned && planned.meta?.landing !== 'unconfirmed') return planned;
    const ctx = contextOf(row);
    const inputs = planInputsKey(row, { ...ctx, perfCategory: ctx.perf.category });
    const cached = routePlans.get(key);
    if (cached?.key === inputs) return cached.trajectory;
    const trajectory = row.direction === 'Departure' ? routeDeparture(row, ctx) : realTrajectory(row, ctx, undefined, { route: true });
    routePlans.set(key, { key: inputs, trajectory });
    return trajectory;
  }

  // The id the aircraft a flight last was goes on under in the last read when that is another one (`h:<hex>`, or the
  // next flight's `f:`), else `null`: a selection of the flight can follow its aircraft there.
  function aircraftOfFlight(flightKey) {
    const id = hexIds.get(lastAircraft.get(flightKey));
    return id === undefined || id === `f:${flightKey}` || !lastIds.has(id) ? null : id;
  }

  function followTargets(flightKey) {
    const trajectory = trajectoryOf(flightKey);
    const row = flightsByKey.get(flightKey) ?? null;
    const meta = trajectory?.meta ?? null;
    const ident = row?.direction === 'Departure' ? (meta?.departureRunwayIdent ?? meta?.runwayIdent) : meta?.runwayIdent;
    const end = ident ? runwayEnd(layout, ident) : null;
    const stand = standOfCode(layout, meta?.standCode ?? row?.stand?.code);
    const hold = (layout?.apronHolds ?? []).find(item => item.id === meta?.apronHoldId) ?? null;
    return Object.freeze({
      airport: arp ? [arp[0], arp[1]] : null,
      threshold: end ? [end.threshold[0], end.threshold[1]] : null,
      stand: stand ? [stand.center[0], stand.center[1]] : null,
      apronHold: hold ? [hold.p[0], hold.p[1]] : null,
    });
  }

  return Object.freeze({
    clock,
    ingest,
    estimatesAt,
    sample,
    sampleAhead,
    sampleOne,
    isAnimating,
    nextChangeAt,
    drawnInstantOfHex,
    trajectoryOf,
    trajectoryForRoute,
    followTargets,
    aircraftOfFlight,
    runway: () => runway,
    dataAt: () => dataAt,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  });
}
