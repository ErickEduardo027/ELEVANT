import {
  destinationPoint, fromEnu, haversineM, initialBearing, nearestOnPolyline, pointAlong, toEnu,
} from '../airport/geo.js';
import { sampleTrajectory, trajectoryLine } from './estimator.js';
import { headingAt } from './legs.js';
import { HEADING_RATES, angleDiff } from './smoothing.js';
import { ktToMs, normalizeDeg } from './units.js';

// The hand-off between live positions and estimates on the OCC map (PR M6, design F4, contracts 1.3). A track holds
// what the map knows of one aircraft: its last ADS-B fix, the trajectory planned for it (an ELEVANT flight), a blend
// in progress and the part of its trail it is on. Where it is drawn is derived from the time, never stored:
// - LIVE, a fix up to 15 s old: dead reckoning from the fix (its speed along its track, its height at its vertical
//   rate);
// - CN-31: on the ground a fix is carried on 3 s at most and then held: a real aircraft is never moved along an
//   estimated taxi route; once its fix ages it stays where it was reported (dimmed by its age) until it is dropped.
//   M3 (27-11-2026): those 3 s are the least; a fix is carried on 1.5 × the spacing of that aircraft's last two fixes,
//   6 s at most (3 s in a turn), so a taxiing aircraft read every few seconds rolls on without a stop until its next fix;
// - COAST, up to 60 s in the air: an ELEVANT flight advances along its planned path,
//   re-anchored where the fix projects on it, at the fix's speed; other traffic goes straight («Sin señal desde hace
//   N s»);
// - ESTIMATE, older: an ELEVANT flight follows the trajectory rebuilt from its last fix (the track store rebuilds it
//   when needsReplan says so and hands it over as a plan); other traffic fades out and is dropped at 120 s.
// A track without a fix (a demo flight, an ELEVANT flight without ADS-B) is an estimate from its plan alone. Each
// change of mode is eased over the blend time, so nothing jumps at 15 or 60 s. A new plan blends from where the
// aircraft is drawn over 6 s and a new fix over 1.5 s (CN-31), or snaps with a brief fade and a new trail part when the gap is more than 2 NM
// in the air or 150 m on the ground. The limits widen when the feed is slower than usual (`refreshAfterSeconds`).
// CN-18: an aircraft turning between its last two fixes is carried on along the arc of that turn (at most TURN.maxDegS
// for TURN.horizonS, then straight), so a new fix in a turn does not pull it back; a new plan of a flight drawn from its
// plan alone (no fix) blends over 10 to 20 s up to ten times the snap distance instead of snapping; and a blend that
// starts after the instant drawn (the render clock catching up) holds its starting state until then.
//
// Playback (10 December 2026, «Reproducción exacta del tráfico real»): with `config.playback` (PLAYBACK) a real
// aircraft is drawn a few seconds behind the render clock, at τ = t − D(t), along the fixes it reported. Between the two
// fixes around τ it follows a cubic Hermite curve whose tangents are their speeds and tracks, so it passes exactly
// through every fix, never stops between two and never leaves the curve of a taxiway; a stopped aircraft stands on one
// anchor. D is the aircraft's own (`delay`): how late its next fix reached the map after the position before it (the
// requirement samples, `lags`) plus a margin, raised at once and lowered slowly over a smooth ramp, so τ always moves
// forward (0.8 to ~1.1 × real time). The aircraft read at the airfield's pace keep at least the class floor their
// store passes (`floorS`, delayFloorS), and the airborne traffic of the whole circle at most PLAYBACK.airCapS. Past the
// newest fix (the next one more than D late, or none since) the rules above apply with the age τ − newest fix, so every
// limit comes D later; a jump between two consecutive fixes starts its new trail part when τ crosses it, and a fix that
// comes after τ passed the one before it hands over as before (a blend, or a snap beyond the snap distance). A track
// without a fix (a demo flight, a flight drawn from its plan) keeps D = 0, in real time. `playback: null`
// (TRACK_CONFIG) draws the newest fix carried on, exactly as before.
// SI units inside (metres, m/s, epoch milliseconds; seconds for ages and windows), degrees true, `[lng, lat]`. Pure:
// explicit '.js' imports, no clock, no randomness, no JSON; every track and every render is frozen.

/**
 * The age limits (s), the blends, the snap distances (m) and the fade after a snap (s) of the hand-off. CN-31: a new fix
 * blends in over `fixBlendS` (the mode changes and the plans keep `blendS`), and on the ground a fix is carried on at
 * most `groundReckonMaxS`: a real aircraft is drawn where it was reported, never along an estimated taxi route.
 * M3 (27-11-2026): `groundReckonMaxS` is the least; a ground fix is carried on `groundReckonFactor` × the spacing of
 * that aircraft's last two fixes, `groundReckonCapS` at most (groundReckonOf). `playback`: PLAYBACK to play the fixes
 * back D seconds late (10 December 2026), `null` to draw the newest fix carried on.
 */
export const TRACK_CONFIG = Object.freeze({
  liveMaxAgeS: 15,
  coastMaxAgeS: 60,
  groundCoastMaxAgeS: 20,
  blendS: 6,
  fixBlendS: 1.5,
  groundReckonMaxS: 3,
  groundReckonFactor: 1.5,
  groundReckonCapS: 6,
  snapAirM: 3704,
  snapGroundM: 150,
  dropOtherAfterS: 120,
  dropAviamAfterS: 600,
  snapFadeS: 1,
  playback: null,
});

/**
 * The playback of the fixes (10 December 2026), read from `config.playback`:
 * - D (s) from `minDelayS` to `maxDelayS`: the largest of the last `samples` requirement samples (of the `keepLags`
 *   kept) rounded up to a quarter second, plus `marginS`. The first fix of a track has none: it counts its own lateness
 *   plus `firstNearS` when it came within `firstLagS`, else plus `firstFarS`.
 * - A higher D is eased in at once, a lower one only after `downSamples` fixes in a row ask for less than the current
 *   one minus `downHysteresisS`; the ramp is a smoothstep of at least `minRampS` whose steepest slope is `upRate` up and
 *   `downRate` down (s of D per s), so τ = t − D runs from 0.8 to ~1.1 × real time.
 * - The class of an aircraft: 'airfield' while its fixes come at most `airfieldCadenceS` apart (the median of its last
 *   three spacings; the first fix by its lateness), else 'circle'. An airfield aircraft takes at least the class floor
 *   (the `floorPercentile` of its class's D, delayFloorS); an airborne circle one at most `airCapS`.
 * - Two consecutive fixes more than `maxGapGroundS` (on the ground) or `maxGapAirS` apart are a gap: no sample across
 *   it, and τ crossing it runs on from the older fix into the newer one. A fix under `stillKt` within `stillM` of the
 *   last one, also still, extends that anchor instead of adding a point.
 * - The history keeps the fixes of the last `maxDelayS` + `keepMarginS` seconds, `keepFixes` at most, and always the
 *   one at or just before τ.
 * - A fix's speed and track are the tangent of its curve while they are at least `tangentMinMs`, within
 *   `tangentMaxDeg` of the chord and from `tangentMinRatio` to `tangentMaxRatio` times its length; otherwise the
 *   Catmull-Rom tangent through its neighbours, and else the chord itself.
 * - On the ground an aircraft whose reported direction is more than `reverseDeg` away from its movement at both fixes
 *   goes backwards (a push-back: the feed sends its nose's heading when it has no track): it is drawn with that heading.
 */
export const PLAYBACK = Object.freeze({
  minDelayS: 2.5,
  maxDelayS: 24,
  marginS: 0.6,
  samples: 6,
  keepLags: 8,
  upRate: 0.2,
  downRate: 0.12,
  downHysteresisS: 0.75,
  downSamples: 3,
  minRampS: 4,
  firstLagS: 6,
  firstNearS: 3,
  firstFarS: 10,
  airfieldCadenceS: 6,
  floorPercentile: 0.75,
  airCapS: 12,
  maxGapGroundS: 15,
  maxGapAirS: 25,
  stillKt: 1,
  stillM: 2,
  keepFixes: 16,
  keepMarginS: 6,
  tangentMinMs: 1,
  tangentMaxDeg: 60,
  tangentMinRatio: 0.5,
  tangentMaxRatio: 2,
  reverseDeg: 100,
});

/**
 * The turn carried on from the last two fixes (CN-18): their turn rate in the air, from `minDegS` and at most `maxDegS`,
 * for `horizonS` seconds at most after the fix, from fixes up to `maxGapS` apart. On the ground no turn is carried on.
 */
export const TURN = Object.freeze({ minDegS: 0.2, maxDegS: 3, horizonS: 15, maxGapS: 30 });

/** Two ground fixes whose tracks differ by more than this (°) are in a turn: the fix is carried on the least (M3). */
export const GROUND_TURN_DEG = 10;

/** The long blend of a plan-only change (CN-18): `minS` to `maxS`, for a gap up to `maxFactor` times the snap distance. */
export const PLAN_BLEND = Object.freeze({ minS: 10, maxS: 20, maxFactor: 10 });

/** The live limit is this many times the feed's pace: 15 s for the usual 10 s. */
export const LIVE_REFRESH_FACTOR = 1.5;

const AGE_LIMITS = Object.freeze(['liveMaxAgeS', 'coastMaxAgeS', 'groundCoastMaxAgeS', 'dropOtherAfterS', 'dropAviamAfterS']);

/**
 * The limits for a feed that asks to be read every `refreshAfterSeconds` (contracts 1.3): `base` itself while
 * 1.5 × refreshAfterSeconds is within its live limit; for a slower feed every age limit moves later by the same
 * amount, frozen, so the live limit becomes 1.5 × refreshAfterSeconds, every limit is at least that, and the coast
 * and fade windows keep their lengths. The blend, the snap distances and the fade after a snap do not change.
 */
export function trackConfigFor(refreshAfterSeconds, base = TRACK_CONFIG) {
  const refresh = typeof refreshAfterSeconds === 'number' && Number.isFinite(refreshAfterSeconds) ? refreshAfterSeconds : 0;
  const extraS = LIVE_REFRESH_FACTOR * refresh - base.liveMaxAgeS;
  if (!(extraS > 0)) return base;
  const widened = { ...base };
  for (const key of AGE_LIMITS) widened[key] = base[key] + extraS;
  return Object.freeze(widened);
}

const NO_FIXES = Object.freeze([]);
const NO_SAMPLES = Object.freeze([]);
const ZERO = Object.freeze([0, 0]);

/**
 * A track with nothing known yet, frozen: `{ id, kind: 'aviam' | 'other', lastFix: null, fixes: [], delay: null,
 * lags: [], plan: null, blend: null, trailEpoch: 0, snapAtMs: null, dropped: false }`. `aviam` is an ELEVANT flight (a
 * plan can place it); anything else is other traffic. With playback `fixes` is the history of its fixes (oldest first,
 * `lastFix` always the last of them, each with the instant it was received and its trail part), `delay` how far behind
 * it is drawn (null: 0 s) and `lags` its last requirement samples (s).
 */
export function createTrack({ id = null, kind = 'other' } = {}) {
  return Object.freeze({
    id, kind: kind === 'aviam' ? 'aviam' : 'other', lastFix: null, fixes: NO_FIXES, delay: null, lags: NO_SAMPLES,
    plan: null, blend: null, trailEpoch: 0, snapAtMs: null, dropped: false,
  });
}

const finite = value => typeof value === 'number' && Number.isFinite(value);
const orNull = value => (finite(value) ? value : null);
const clamp01 = value => Math.min(1, Math.max(0, value));
const ease = u => (u <= 0 ? 0 : (u >= 1 ? 1 : u * u * (3 - 2 * u)));
const lerp = (a, b, w) => a + (b - a) * w;

function lerpOrNull(a, b, w) {
  if (finite(a) && finite(b)) return lerp(a, b, w);
  return finite(b) ? b : orNull(a);
}

function mixHeading(a, b, w) {
  if (finite(a) && finite(b)) return normalizeDeg(a + angleDiff(a, b) * w);
  return finite(b) ? b : orNull(a);
}

/**
 * The turn rate (°/s, positive to the right) an airborne fix carries on from the fix before it (TURN), or 0: both
 * moving in the air, newer, at most TURN.maxGapS apart, turning at least TURN.minDegS.
 */
function turnRateOf(previous, fix) {
  if (!previous || fix.onGround || previous.onGround || !isMoving(previous) || !isMoving(fix)) return 0;
  const gapS = (fix.positionAt - previous.positionAt) / 1000;
  if (!(gapS > 0) || gapS > TURN.maxGapS) return 0;
  const rate = angleDiff(previous.trackDeg, fix.trackDeg) / gapS;
  if (!finite(rate) || Math.abs(rate) < TURN.minDegS) return 0;
  return Math.sign(rate) * Math.min(TURN.maxDegS, Math.abs(rate));
}

/**
 * How long a ground fix is carried on (s, M3 amending CN-31): `groundReckonFactor` × the spacing of the aircraft's last
 * two fixes, from `groundReckonMaxS` up to `groundReckonCapS`; `groundReckonMaxS` without a fix before it, and in a turn
 * (tracks more than GROUND_TURN_DEG apart): carried straight on (no turn is carried on the ground) it would leave the
 * taxiway's curve.
 */
function groundReckonOf(previous, fix) {
  const least = TRACK_CONFIG.groundReckonMaxS;
  const gapS = previous ? (fix.positionAt - previous.positionAt) / 1000 : Number.NaN;
  if (!(gapS > 0)) return least;
  if (finite(previous.trackDeg) && finite(fix.trackDeg) && Math.abs(angleDiff(previous.trackDeg, fix.trackDeg)) > GROUND_TURN_DEG) {
    return least;
  }
  return Math.min(TRACK_CONFIG.groundReckonCapS, Math.max(least, TRACK_CONFIG.groundReckonFactor * gapS));
}

/** A fix in the map's units (traffic/situationModel.js) without what the hand-off does not read, frozen; `null` when unusable. */
function toFix(fix, turnDegS = 0, reckonS = TRACK_CONFIG.groundReckonMaxS) {
  if (!fix || !finite(fix.lon) || !finite(fix.lat) || !finite(fix.positionAt)) return null;
  return Object.freeze({
    lon: fix.lon,
    lat: fix.lat,
    altM: orNull(fix.altM),
    gsMs: finite(fix.gsMs) ? Math.max(0, fix.gsMs) : null,
    trackDeg: finite(fix.trackDeg) ? normalizeDeg(fix.trackDeg) : null,
    vrateMs: orNull(fix.vrateMs),
    onGround: fix.onGround === true,
    positionAt: fix.positionAt,
    turnDegS: finite(turnDegS) ? turnDegS : 0,
    reckonS: finite(reckonS) ? reckonS : TRACK_CONFIG.groundReckonMaxS,
  });
}

/** Whether a state moves: a speed and a track, and on the ground at 2 kt or more (below that a track is noise). */
function isMoving(state) {
  return finite(state.gsMs) && state.gsMs > 0 && finite(state.trackDeg)
    && !(state.onGround === true && state.gsMs < HEADING_RATES.holdBelowMs);
}

/**
 * Where a moving state is `dt` seconds later turning at `turnDegS` for `turnS` of them and then straight, and its
 * track then: `{ point, trackDeg }`.
 */
function alongArc(state, dt, turnDegS) {
  const turnS = Math.min(dt, TURN.horizonS);
  const h0 = (state.trackDeg * Math.PI) / 180;
  const omega = (turnDegS * Math.PI) / 180;
  const v = state.gsMs;
  const h1 = h0 + omega * turnS;
  const straightS = dt - turnS;
  const east = (v / omega) * (Math.cos(h0) - Math.cos(h1)) + v * straightS * Math.sin(h1);
  const north = (v / omega) * (Math.sin(h1) - Math.sin(h0)) + v * straightS * Math.cos(h1);
  return { point: fromEnu([state.lon, state.lat], [east, north]), trackDeg: normalizeDeg(state.trackDeg + turnDegS * turnS) };
}

/**
 * Where a state is `dtS` seconds later: its speed along its track (along the arc of its turn, TURN, when it carries
 * one), its height at its vertical rate.
 */
function deadReckon(state, dtS) {
  // CN-31: on the ground a fix is carried on a few seconds at most (its own `reckonS`, M3), then held where that leaves it.
  const reckonS = finite(state.reckonS) ? state.reckonS : TRACK_CONFIG.groundReckonMaxS;
  const dt = state.onGround === true ? Math.min(Math.max(0, dtS), reckonS) : Math.max(0, dtS);
  const turning = dt > 0 && isMoving(state) && finite(state.turnDegS) && state.turnDegS !== 0;
  let trackDeg = orNull(state.trackDeg);
  let lon = state.lon;
  let lat = state.lat;
  if (turning) {
    const arc = alongArc(state, dt, state.turnDegS);
    [lon, lat] = arc.point;
    trackDeg = arc.trackDeg;
  } else if (dt > 0 && isMoving(state)) {
    [lon, lat] = destinationPoint([state.lon, state.lat], state.trackDeg, state.gsMs * dt);
  }
  const climbs = state.onGround !== true && finite(state.altM) && finite(state.vrateMs);
  return {
    lon,
    lat,
    altM: climbs ? Math.max(0, state.altM + state.vrateMs * dt) : orNull(state.altM),
    gsMs: orNull(state.gsMs),
    trackDeg,
    vrateMs: orNull(state.vrateMs),
    onGround: state.onGround === true,
    phase: state.phase ?? null,
    // Still turning while within the turn's horizon: a blend carries its starting state on along the same arc.
    turnDegS: turning && dt < TURN.horizonS ? state.turnDegS : 0,
  };
}

/** Two states mixed by `w` (0 → `a`, 1 → `b`): the position in the east-north plane of `a`, the heading the short way. */
function mix(a, b, w) {
  if (!(w > 0)) return a;
  if (w >= 1) return b;
  const origin = [a.lon, a.lat];
  const [x, y] = toEnu(origin, [b.lon, b.lat]);
  const [lon, lat] = fromEnu(origin, [x * w, y * w]);
  return {
    lon,
    lat,
    altM: lerpOrNull(a.altM, b.altM, w),
    gsMs: lerpOrNull(a.gsMs, b.gsMs, w),
    trackDeg: mixHeading(a.trackDeg, b.trackDeg, w),
    vrateMs: lerpOrNull(a.vrateMs, b.vrateMs, w),
    onGround: w < 0.5 ? a.onGround : b.onGround,
    phase: b.phase ?? a.phase ?? null,
    turnDegS: lerpOrNull(a.turnDegS, b.turnDegS, w),
  };
}

const coastLimitS = (fix, config) => (fix.onGround ? config.groundCoastMaxAgeS : config.coastMaxAgeS);
const snapLimitM = (onGround, config) => (onGround ? config.snapGroundM : config.snapAirM);
const planTrajectory = track => track.plan?.trajectory ?? null;
const ageOf = (track, tMs) => (track.lastFix ? Math.max(0, (tMs - track.lastFix.positionAt) / 1000) : null);

/** The fix instant a trajectory was rebuilt from (estimator.js: `meta.anchor` of kind 'fix'), or `null`. */
function anchorFixAtOf(trajectory) {
  const anchor = trajectory?.meta?.anchor;
  return anchor?.kind === 'fix' && finite(anchor.fix?.positionAt) ? anchor.fix.positionAt : null;
}

/** Whether the plan was built from the last fix, or the track has no fix and its plan is all there is. */
function planIsCurrent(track) {
  if (planTrajectory(track) === null) return false;
  return track.lastFix === null || track.plan.anchorFixAt === track.lastFix.positionAt;
}

const lines = new WeakMap();

/** The line a trajectory follows, measured for lookups by distance (cached per trajectory). */
function lineOf(trajectory) {
  let line = lines.get(trajectory);
  if (!line) {
    const { coords, cumM } = trajectoryLine(trajectory);
    line = Object.freeze({ coords, cumM, lengthM: cumM.length > 0 ? cumM[cumM.length - 1] : 0 });
    lines.set(trajectory, line);
  }
  return line;
}

const projections = new WeakMap();

/** Where a fix projects on a trajectory's line: `{ alongM, distanceM }`, cached per trajectory and fix. */
function projectionOf(trajectory, fix) {
  let byFix = projections.get(trajectory);
  if (!byFix) {
    byFix = new WeakMap();
    projections.set(trajectory, byFix);
  }
  if (!byFix.has(fix)) {
    const line = lineOf(trajectory);
    const hit = line.coords.length >= 2 ? nearestOnPolyline(line, [fix.lon, fix.lat]) : null;
    byFix.set(fix, hit ? Object.freeze({ alongM: hit.alongM, distanceM: hit.distanceM }) : null);
  }
  return byFix.get(fix);
}

/** The leg of a trajectory at `alongM` metres along its line: the last one that has begun there. */
function legAtAlong(trajectory, alongM) {
  const legs = trajectory.legs;
  if (legs.length === 0) return null;
  let low = 0;
  let high = legs.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (legs[middle].alongStartM <= alongM + 1e-6) low = middle;
    else high = middle - 1;
  }
  return legs[low];
}

/**
 * Where the fix projects on the plan's line, when the track is an ELEVANT flight with a plan whose line passes within
 * the snap distance of the fix: `{ trajectory, line, alongM }`; otherwise `null` (the plan cannot guide it).
 */
function planAnchor(track, config) {
  const trajectory = planTrajectory(track);
  const fix = track.lastFix;
  if (track.kind !== 'aviam' || trajectory === null || fix === null) return null;
  const line = lineOf(trajectory);
  if (line.coords.length < 2 || !(line.lengthM > 0)) return null;
  const hit = projectionOf(trajectory, fix);
  if (hit === null || hit.distanceM > snapLimitM(fix.onGround, config)) return null;
  return { trajectory, line, alongM: hit.alongM };
}

/** The phase of the plan where the last fix projects on it (planAnchor), or `null` for traffic no plan guides. */
function phaseOf(track, config) {
  const anchor = planAnchor(track, config);
  return anchor === null ? null : (legAtAlong(anchor.trajectory, anchor.alongM)?.phase ?? null);
}

/**
 * An ELEVANT flight coasting `ageS` seconds after its fix along its planned path: from where the fix projects on it, at
 * the fix's speed, its heading and phase the plan's there and its height the fix's at its vertical rate; `null` when
 * the plan cannot guide it.
 */
function coastOnPlan(track, ageS, config) {
  const anchor = planAnchor(track, config);
  if (anchor === null) return null;
  const fix = track.lastFix;
  const along = Math.min(anchor.line.lengthM, anchor.alongM + (isMoving(fix) ? fix.gsMs : 0) * ageS);
  const point = pointAlong(anchor.line, along).p;
  const leg = legAtAlong(anchor.trajectory, along);
  const climbs = !fix.onGround && finite(fix.altM) && finite(fix.vrateMs);
  return {
    lon: point[0],
    lat: point[1],
    altM: climbs ? Math.max(0, fix.altM + fix.vrateMs * ageS) : fix.altM,
    gsMs: along >= anchor.line.lengthM ? 0 : fix.gsMs,
    trackDeg: leg === null ? fix.trackDeg : headingAt(leg, along - leg.alongStartM),
    vrateMs: fix.vrateMs,
    onGround: fix.onGround,
    phase: leg?.phase ?? null,
  };
}

/**
 * The time scale of the part of its plan a trajectory sample is in (demoProfile.js: «Demo acelerada ×N»): its leg's
 * `timeScale`, or 1 when the leg has none.
 */
function scaleAt(trajectory, sample) {
  const scale = trajectory?.legs?.[sample?.legIndex]?.timeScale;
  return finite(scale) && scale > 0 ? scale : 1;
}

/** A trajectory sample (estimator.js) as a state. */
function fromSample(sample) {
  return {
    lon: sample.lon,
    lat: sample.lat,
    altM: orNull(sample.altM),
    gsMs: orNull(sample.gsMs),
    trackDeg: orNull(sample.trackDeg),
    vrateMs: orNull(sample.vrateMs),
    onGround: sample.onGround === true,
    phase: sample.phase ?? null,
  };
}

/** The mode of a fix's track at the drawn instant `tMs`, from the fix's age then (trackMode). */
function modeAt(fix, tMs, config) {
  const ageS = Math.max(0, (tMs - fix.positionAt) / 1000);
  if (ageS <= config.liveMaxAgeS) return 'live';
  if (ageS <= coastLimitS(fix, config)) return 'coast';
  return 'estimate';
}

/**
 * The mode of a track at `tMs`, from the age of its last fix at the instant it is drawn (drawnInstant: `tMs` itself
 * without playback): 'live' up to `liveMaxAgeS`, 'coast' up to `coastMaxAgeS` (`groundCoastMaxAgeS` for a fix on the
 * ground), 'estimate' after it and for a track without a fix.
 */
export function trackMode(track, tMs, config = TRACK_CONFIG) {
  const fix = track?.lastFix ?? null;
  if (fix === null) return 'estimate';
  return modeAt(fix, drawnInstant(track, tMs, config), config);
}

/**
 * The estimate of a track `ageS` seconds after its fix: `{ state, quality, statusKey, opacity, timeScale }`, or `null`
 * (not drawn).
 */
function estimateOf(track, tMs, ageS, config) {
  const fix = track.lastFix;
  if (track.kind === 'aviam') {
    if (planIsCurrent(track)) {
      const trajectory = planTrajectory(track);
      const sample = sampleTrajectory(trajectory, tMs);
      if (sample === null) return null;
      return {
        state: fromSample(sample), quality: 'estimated', statusKey: sample.statusKey ?? 'noSignal', opacity: sample.opacity,
        timeScale: scaleAt(trajectory, sample),
      };
    }
    // A plan that is not the last fix's: the flight keeps coasting along it until the store rebuilds one.
    const coasting = coastOnPlan(track, ageS, config);
    if (coasting !== null) return { state: coasting, quality: 'estimated', statusKey: 'noSignal', opacity: 1, timeScale: 1 };
  }
  // Nothing to estimate from: straight on, fading out from the end of the coast to the drop.
  const start = coastLimitS(fix, config);
  const end = config.dropOtherAfterS;
  if (ageS >= end) return null;
  const opacity = end > start ? clamp01(1 - (ageS - start) / (end - start)) : 0;
  return { state: deadReckon(fix, ageS), quality: 'coasted', statusKey: 'noSignal', opacity, timeScale: 1 };
}

/**
 * What a track draws at `tMs` from its last fix (its age then) or its plan, before any blend of a fix or a plan:
 * `{ state, mode, quality, ageS, statusKey, opacity, timeScale }`. Without playback `tMs` is the render clock's
 * instant; with it, the instant drawn (τ) once it is past the newest fix.
 */
function ladderOf(track, tMs, config) {
  const fix = track.lastFix;
  if (fix === null) {
    if (!planIsCurrent(track)) return null;
    const trajectory = planTrajectory(track);
    const sample = sampleTrajectory(trajectory, tMs);
    if (sample === null) return null;
    return {
      state: fromSample(sample), mode: 'estimate', quality: 'estimated', ageS: null, statusKey: sample.statusKey ?? null,
      opacity: sample.opacity, timeScale: scaleAt(trajectory, sample),
    };
  }
  const ageS = ageOf(track, tMs);
  const mode = modeAt(fix, tMs, config);
  const live = () => {
    const state = deadReckon(fix, ageS);
    state.phase = phaseOf(track, config);
    return state;
  };
  if (mode === 'live') return { state: live(), mode, quality: 'live', ageS, statusKey: null, opacity: 1, timeScale: 1 };
  // CN-31: a real aircraft last reported on the ground stays where it was reported (carried on a few seconds at most):
  // no taxi route is estimated for it. Other traffic fades out from the end of the coast to its drop, as before; an
  // ELEVANT flight holds until its fix is dropped (the operation's milestones then place it, motionStore.js).
  if (fix.onGround) {
    // A plan rebuilt from this fix (the store keeps only a stopped fix in its stand: parked there, or leaving it at its
    // recorded PUSHBACK) places it: still where it was reported until that milestone, then the estimate.
    // Played back (10 December 2026) the instant drawn can come before that plan begins (a PUSHBACK the flights brought
    // less than D ago): until then the aircraft holds where it was reported, as it did before the plan came.
    const notBegun = planIsCurrent(track) && tMs < planTrajectory(track).startMs;
    if (track.kind === 'aviam' && mode === 'estimate' && planIsCurrent(track) && !notBegun) {
      const estimate = estimateOf(track, tMs, ageS, config);
      if (estimate === null) return null;
      const moving = finite(estimate.state.gsMs) && estimate.state.gsMs > 0;
      return { ...estimate, mode, ageS, quality: moving ? estimate.quality : 'coasted' };
    }
    // A rebuild from this fix that found it gone (an arrival's stand after its PUSHBACK: the departure has the
    // aircraft) places it nowhere; one the store skipped to hold it (`hold`) keeps it where it was reported.
    if (track.kind === 'aviam' && mode === 'estimate' && track.plan?.trajectory === null
      && track.plan.anchorFixAt === fix.positionAt && track.plan.hold !== true) return null;
    const start = coastLimitS(fix, config);
    const end = config.dropOtherAfterS;
    let opacity = 1;
    if (track.kind !== 'aviam') {
      if (ageS >= end) return null;
      opacity = ageS <= start ? 1 : (end > start ? clamp01(1 - (ageS - start) / (end - start)) : 0);
    }
    return { state: live(), mode, quality: 'coasted', ageS, statusKey: 'noSignal', opacity, timeScale: 1 };
  }
  // The coast, eased in from the live dead reckoning over the blend time after the live limit.
  const coasted = () => {
    const along = coastOnPlan(track, ageS, config) ?? deadReckon(fix, ageS);
    const w = ease((ageS - config.liveMaxAgeS) / config.blendS);
    return w >= 1 ? along : mix(live(), along, w);
  };
  if (mode === 'coast') {
    return { state: coasted(), mode, quality: 'coasted', ageS, statusKey: 'noSignal', opacity: 1, timeScale: 1 };
  }
  const estimate = estimateOf(track, tMs, ageS, config);
  if (estimate === null) return null;
  const w = ease((ageS - coastLimitS(fix, config)) / config.blendS);
  return {
    state: w >= 1 ? estimate.state : mix(coasted(), estimate.state, w),
    mode,
    quality: estimate.quality,
    ageS,
    statusKey: estimate.statusKey,
    opacity: estimate.opacity,
    timeScale: estimate.timeScale,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Playback (10 December 2026): the history of the fixes, the delay D and the curve between two fixes.

/** The playback settings of a configuration (PLAYBACK), or `null` when it draws the newest fix carried on. */
const playbackOf = config => (config?.playback != null && typeof config.playback === 'object' ? config.playback : null);

/** D (s) of a delay at `tMs`: its ramp eased from `fromS` to `toS`; 0 without one. */
function delayAt(delay, tMs) {
  if (delay == null) return 0;
  const { fromS, toS, startMs, durationMs } = delay;
  if (!(durationMs > 0) || tMs >= startMs + durationMs) return toS;
  if (tMs <= startMs) return fromS;
  return fromS + (toS - fromS) * ease((tMs - startMs) / durationMs);
}

/**
 * The instant a track's aircraft is drawn at when the render clock reads `tMs` (τ = t − D(t)): `tMs` itself without
 * playback and for a track without a fix (a demo flight, a flight drawn from its plan).
 */
export function drawnInstant(track, tMs, config = TRACK_CONFIG) {
  if (playbackOf(config) === null || !track || track.lastFix == null) return tMs;
  return tMs - delayAt(track.delay, tMs) * 1000;
}

// Bisection steps of clockInstantOf: a ramp of a few minutes at most, found to well under a millisecond.
const CLOCK_SEARCH_STEPS = 40;

/**
 * The render-clock instant at which a track's aircraft is drawn at `tauMs` (the inverse of drawnInstant): `tauMs`
 * itself without playback and for a track without a fix. τ = t − D(t) rises strictly (PLAYBACK.upRate below 1), so
 * there is exactly one; the track store adds it to every limit it times (the end of live and of the coast, a rebuild).
 */
export function clockInstantOf(track, tauMs, config = TRACK_CONFIG) {
  if (playbackOf(config) === null || !track || track.lastFix == null || !finite(tauMs)) return tauMs;
  const delay = track.delay;
  if (delay == null) return tauMs;
  const { fromS, toS, startMs, durationMs } = delay;
  if (!(durationMs > 0)) return tauMs + toS * 1000;
  if (tauMs + fromS * 1000 <= startMs) return tauMs + fromS * 1000;
  if (tauMs + toS * 1000 >= startMs + durationMs) return tauMs + toS * 1000;
  let low = startMs;
  let high = startMs + durationMs;
  for (let step = 0; step < CLOCK_SEARCH_STEPS; step += 1) {
    const middle = (low + high) / 2;
    if (middle - delayAt(delay, middle) * 1000 < tauMs) low = middle;
    else high = middle;
  }
  return high;
}

/**
 * The render-clock instant after `tMs` at which a still aircraft sets off in its playback (10 December 2026): τ reaches
 * the last still fix (PLAYBACK.stillKt) before a moving one, where the part from rest begins. `null` without playback,
 * without such a fix ahead of τ, or once τ is past it (the aircraft is moving already).
 */
export function playbackStartAt(track, tMs, config = TRACK_CONFIG) {
  const settings = playbackOf(config);
  if (settings === null || !track || track.lastFix == null || !finite(tMs)) return null;
  const fixes = track.fixes ?? NO_FIXES;
  const tauMs = drawnInstant(track, tMs, config);
  for (let index = Math.max(1, indexAtOrBefore(fixes, tauMs) + 1); index < fixes.length; index += 1) {
    const from = fixes[index - 1];
    if (from.positionAt > tauMs && isStill(from, settings) && !isStill(fixes[index], settings)) {
      return clockInstantOf(track, from.positionAt, config);
    }
  }
  return null;
}

/**
 * Whether a fix of a track's history still to be played back (after τ at `tMs`) lies more than `withinM` metres from
 * `point` (`[lng, lat]`, where its aircraft is drawn): it will move there, so the map's frames keep going while it waits
 * (a stopped aircraft about to set off). Never without playback.
 */
export function movesAhead(track, tMs, point, config = TRACK_CONFIG, withinM = 1) {
  if (playbackOf(config) === null || !track || track.lastFix == null || !Array.isArray(point)) return false;
  const fixes = track.fixes ?? NO_FIXES;
  const tauMs = drawnInstant(track, tMs, config);
  for (let index = fixes.length - 1; index >= 0 && fixes[index].positionAt > tauMs; index -= 1) {
    if (haversineM(point, [fixes[index].lon, fixes[index].lat]) > withinM) return true;
  }
  return false;
}

/**
 * The class floor of D (s, 10 December 2026): the PLAYBACK.floorPercentile of what the aircraft read at the airfield's
 * pace ask for (their `delay.needS`, before any floor or cap), so neighbours on the airfield are drawn equally late; the
 * track store passes it with each fix (`floorS`). With `atMs`, one silent then for longer than PLAYBACK.maxGapGroundS is
 * read at no pace and asks for nothing. `null` without any such aircraft.
 */
export function delayFloorS(tracks, config = TRACK_CONFIG, atMs = null) {
  const settings = playbackOf(config) ?? PLAYBACK;
  const needs = [];
  for (const track of tracks ?? []) {
    const delay = track?.delay;
    if (finite(atMs) && track?.lastFix && atMs - track.lastFix.positionAt > settings.maxGapGroundS * 1000) continue;
    if (track?.dropped !== true && delay?.cls === 'airfield' && finite(delay.needS)) needs.push(delay.needS);
  }
  if (needs.length === 0) return null;
  needs.sort((a, b) => a - b);
  const at = settings.floorPercentile * (needs.length - 1);
  const low = Math.floor(at);
  return lerp(needs[low], needs[Math.min(needs.length - 1, low + 1)], at - low);
}

/** The index of the last fix of a history at or before `tMs`, or −1 when `tMs` is before them all. */
function indexAtOrBefore(fixes, tMs) {
  let low = 0;
  let high = fixes.length - 1;
  if (high < 0 || fixes[0].positionAt > tMs) return -1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (fixes[middle].positionAt <= tMs) low = middle;
    else high = middle - 1;
  }
  return low;
}

const stillBelowMs = settings => ktToMs(settings.stillKt);
/** Whether a fix stands still: under PLAYBACK.stillKt (a stopped aircraft's track and small moves are noise). */
const isStill = (fix, settings) => finite(fix.gsMs) && fix.gsMs < stillBelowMs(settings);

/** A fix's velocity in the east-north plane (m/s), or `null` without a speed and a track. */
function velocityOf(fix) {
  if (!finite(fix.gsMs) || !finite(fix.trackDeg)) return null;
  const heading = (fix.trackDeg * Math.PI) / 180;
  return [fix.gsMs * Math.sin(heading), fix.gsMs * Math.cos(heading)];
}

/** Whether a tangent (m) fits a chord (m) of a part `spanS` long (PLAYBACK: speed, angle and length guards). */
function tangentFits(tangent, chord, spanS, settings) {
  const length = Math.hypot(tangent[0], tangent[1]);
  const chordM = Math.hypot(chord[0], chord[1]);
  if (!(length / spanS >= settings.tangentMinMs)) return false;
  const ratio = length / chordM;
  if (!(ratio >= settings.tangentMinRatio && ratio <= settings.tangentMaxRatio)) return false;
  const cosine = (tangent[0] * chord[0] + tangent[1] * chord[1]) / (length * chordM);
  return cosine >= Math.cos((settings.tangentMaxDeg * Math.PI) / 180);
}

// A chord shorter than this (m) is no movement: both of its tangents are zero.
const MIN_CHORD_M = 0.01;

/**
 * The part of a history from fix `a` to fix `b` (`before` the fix before `a`, or `null`), stored on `b` so it never
 * changes once τ is on it: `{ kind, durationMs, chord, m0, m1 }`, the chord and the tangents in metres in the
 * east-north plane of `a`. A 'curve' is a Hermite curve: a still fix's tangent is zero (it starts from rest), a moving
 * one's its speed and track over the part when they fit, else (at `a` only, along a curve) the Catmull-Rom tangent
 * through `before` and `b`, else the chord; a 'gap' or a 'break' (a jump) has none.
 */
function segmentOf(before, a, b, kind, settings) {
  const durationMs = b.positionAt - a.positionAt;
  const chord = toEnu([a.lon, a.lat], [b.lon, b.lat]);
  if (kind !== 'curve' || !(Math.hypot(chord[0], chord[1]) >= MIN_CHORD_M)) {
    return Object.freeze({ kind, durationMs, chord, m0: ZERO, m1: ZERO });
  }
  const spanS = durationMs / 1000;
  const scaled = velocity => (velocity === null ? null : [velocity[0] * spanS, velocity[1] * spanS]);
  const pick = (still, candidates) => {
    if (still) return ZERO;
    for (const tangent of candidates) if (tangent !== null && tangentFits(tangent, chord, spanS, settings)) return Object.freeze(tangent);
    return chord;
  };
  let catmullRom = null;
  if (before !== null && a.seg?.kind === 'curve') {
    const back = toEnu([a.lon, a.lat], [before.lon, before.lat]);
    const throughS = (b.positionAt - before.positionAt) / 1000;
    if (throughS > 0) catmullRom = [((chord[0] - back[0]) / throughS) * spanS, ((chord[1] - back[1]) / throughS) * spanS];
  }
  // The end tangent reads nothing after `b`: a fix to come never reshapes the part τ is on.
  const m0 = pick(isStill(a, settings), [scaled(velocityOf(a)), catmullRom]);
  const m1 = pick(isStill(b, settings), [scaled(velocityOf(b))]);
  return Object.freeze({ kind, durationMs, chord, m0, m1 });
}

/**
 * A fix with the mean speed of it and the next one, along the direction between their tracks (the only one known, or
 * the moving one's beside a still fix, whose track is noise): an aircraft that speeds up or brakes evenly between the
 * two, as a take-off or a landing roll does. `null` without both speeds, or with tracks too far apart to say a way.
 */
function meanMotion(a, b, settings) {
  if (!finite(a.gsMs) || !finite(b.gsMs)) return null;
  const from = isStill(a, settings) ? null : orNull(a.trackDeg);
  const to = isStill(b, settings) ? null : orNull(b.trackDeg);
  if (from !== null && to !== null && Math.abs(angleDiff(from, to)) > 2 * settings.tangentMaxDeg) return null;
  return { ...a, gsMs: (a.gsMs + b.gsMs) / 2, trackDeg: mixHeading(from, to, 0.5), turnDegS: 0 };
}

/**
 * What lies between two consecutive fixes: a 'break' when the newer is farther than the snap distance both from where
 * the older, carried straight on (not held on the ground), puts the aircraft then and from where their mean speed does
 * (meanMotion: a runway roll changes its speed by more than that in ten seconds) — a jump: a new trail part when τ
 * crosses it; never judged within a short trail, `seeded` —, a 'gap' when they are more than PLAYBACK.maxGapGroundS (on
 * the ground) or maxGapAirS apart, else a 'curve'. 11 December 2026: a speed without a track (some feeds give none on
 * the ground) says how far the aircraft went and not which way, so only the distance is judged then.
 */
function pairKind(a, b, config, settings, seeded = false) {
  const gapS = (b.positionAt - a.positionAt) / 1000;
  if (!seeded) {
    const limitM = snapLimitM(b.onGround, config);
    const explains = motion => {
      if (motion === null) return false;
      if (motion.trackDeg === null && finite(motion.gsMs)) {
        return haversineM([a.lon, a.lat], [b.lon, b.lat]) <= motion.gsMs * gapS + limitM;
      }
      const reckoned = deadReckon({ ...motion, reckonS: gapS }, gapS);
      return haversineM([reckoned.lon, reckoned.lat], [b.lon, b.lat]) <= limitM;
    };
    if (!explains(a) && !explains(meanMotion(a, b, settings))) return 'break';
  }
  return gapS > (b.onGround ? settings.maxGapGroundS : settings.maxGapAirS) ? 'gap' : 'curve';
}

/** A fix of a history, frozen: the fix, the instant it was received, its trail part and the part that leads to it. */
const entryOf = (fix, receivedAt, epoch, seg) => Object.freeze({ ...fix, receivedAt, epoch, seg });

/**
 * The points of a short trail (traffic/situationModel.js: `fix.trail`, the first read of an aircraft) before `fix`, as
 * fixes of its history: no speed or track comes with them, so both are the finite differences through their neighbours
 * (the fix itself after the last one). Only those of the history's window (PLAYBACK.maxDelayS + keepMarginS).
 */
function seedsOf(trail, fix, atMs, settings) {
  if (!Array.isArray(trail) || trail.length === 0) return [];
  const oldest = atMs - (settings.maxDelayS + settings.keepMarginS) * 1000;
  const points = [];
  for (const point of [...trail].sort((a, b) => (a?.at ?? 0) - (b?.at ?? 0))) {
    if (!point || !finite(point.at) || !finite(point.lon) || !finite(point.lat)) continue;
    if (point.at >= fix.positionAt || point.at < oldest || (points.length > 0 && point.at <= points.at(-1).positionAt)) continue;
    points.push({ lon: point.lon, lat: point.lat, altM: orNull(point.altM), onGround: point.onGround === true, positionAt: point.at });
  }
  const chain = [...points, fix];
  return points.map((point, index) => {
    const from = chain[Math.max(0, index - 1)];
    const to = chain[index + 1];
    const spanS = (to.positionAt - from.positionAt) / 1000;
    const metres = haversineM([from.lon, from.lat], [to.lon, to.lat]);
    const gsMs = spanS > 0 ? metres / spanS : null;
    const vrateMs = spanS > 0 && finite(from.altM) && finite(to.altM) && !point.onGround ? (to.altM - from.altM) / spanS : null;
    return Object.freeze({
      ...point,
      gsMs,
      trackDeg: gsMs > 0 ? initialBearing([from.lon, from.lat], [to.lon, to.lat]) : null,
      vrateMs,
      turnDegS: 0,
      reckonS: TRACK_CONFIG.groundReckonMaxS,
      seeded: true,
    });
  });
}

/** D wanted from the requirement samples (s): the largest of the last few, rounded up to a quarter second, plus the margin. */
function needOf(lags, settings) {
  const largest = Math.max(...lags.slice(-settings.samples));
  const rounded = Math.ceil(largest * 4 - 1e-9) / 4;
  return Math.min(settings.maxDelayS, Math.max(settings.minDelayS, rounded + settings.marginS));
}

/** The D a class asks for: an airfield aircraft at least the class floor, an airborne circle one at most the cap. */
function targetOf(needS, cls, fix, floorS, settings) {
  let target = needS;
  if (cls === 'airfield' && finite(floorS)) target = Math.max(target, Math.min(settings.maxDelayS, floorS));
  if (cls === 'circle' && fix.onGround !== true) target = Math.min(target, settings.airCapS);
  return target;
}

/** The class of an aircraft from the spacings of its fixes (s): the median of the last three; `fallback` without one. */
function classOf(spacings, fallback, settings) {
  if (spacings.length === 0) return fallback;
  const sorted = [...spacings].sort((a, b) => a - b);
  const median = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2;
  return median <= settings.airfieldCadenceS ? 'airfield' : 'circle';
}

/**
 * A delay going from `fromS` to `toS` from `atMs`: a smoothstep whose steepest slope is the rate of its direction
 * (PLAYBACK.upRate or downRate), at least PLAYBACK.minRampS long; none when they are equal. `extra` is kept with it.
 */
function rampTo(fromS, toS, atMs, settings, extra) {
  if (fromS === toS) return Object.freeze({ fromS, toS, startMs: atMs, durationMs: 0, ...extra });
  const rate = toS > fromS ? settings.upRate : settings.downRate;
  const durationMs = Math.max(settings.minRampS, (1.5 * Math.abs(toS - fromS)) / rate) * 1000;
  return Object.freeze({ fromS, toS, startMs: atMs, durationMs, ...extra });
}

/**
 * The delay after a fix received at `atMs` (`sampleS`: its requirement sample, `null` across a gap or a jump;
 * `spacingS`: the time since the fix before it, `null` across a gap): raised at once to a higher target, lowered only
 * after PLAYBACK.downSamples fixes in a row ask for less, kept otherwise. Without a sample the target stays.
 */
function nextDelay(previous, lags, sampleS, spacingS, fix, floorS, atMs, settings) {
  const spacings = Object.freeze(spacingS === null
    ? (previous?.spacingsS ?? NO_SAMPLES) : [...(previous?.spacingsS ?? NO_SAMPLES), spacingS].slice(-3));
  const cls = classOf(spacings, previous?.cls ?? 'airfield', settings);
  const current = delayAt(previous, atMs);
  const kept = previous ?? rampTo(current, current, atMs, settings, {});
  if (sampleS === null || lags.length === 0) return Object.freeze({ ...kept, cls, spacingsS: spacings });
  const needS = needOf(lags, settings);
  const target = targetOf(needS, cls, fix, floorS, settings);
  if (target > kept.toS) return rampTo(current, target, atMs, settings, { needS, cls, spacingsS: spacings, lowStreak: 0 });
  if (target < kept.toS - settings.downHysteresisS) {
    const lowStreak = (kept.lowStreak ?? 0) + 1;
    if (lowStreak >= settings.downSamples) {
      return rampTo(current, target, atMs, settings, { needS, cls, spacingsS: spacings, lowStreak: 0 });
    }
    return Object.freeze({ ...kept, needS, cls, spacingsS: spacings, lowStreak });
  }
  return Object.freeze({ ...kept, needS, cls, spacingsS: spacings, lowStreak: 0 });
}

/**
 * A history after a fix received at `atMs`, with τ then: the fixes of the last PLAYBACK.maxDelayS + keepMarginS
 * seconds, PLAYBACK.keepFixes at most, and always the one at or just before τ and every one after it (τ only moves on,
 * and each part carries what draws it). With the render clock paused τ stands still while the fixes go on coming: once
 * more than keepFixes come after the part τ is on, only that part (its two fixes) and the newest keepFixes stay, a gap
 * between them. τ never plays that gap back: resumed, the clock goes to the present, within the newest fixes.
 */
function pruneFixes(fixes, tauMs, atMs, settings, paused = false) {
  const cutoff = atMs - (settings.maxDelayS + settings.keepMarginS) * 1000;
  let start = fixes.findIndex(fix => fix.positionAt >= cutoff);
  if (start < 0) start = fixes.length - 1;
  start = Math.max(start, fixes.length - settings.keepFixes);
  const bracket = Math.max(0, indexAtOrBefore(fixes, tauMs));
  start = Math.min(start, bracket);
  const newest = fixes.length - settings.keepFixes;
  if (paused && newest > bracket + 2) {
    const after = fixes[newest];
    const gap = segmentOf(null, fixes[bracket + 1], after, 'gap', settings);
    return Object.freeze([
      fixes[bracket], fixes[bracket + 1], Object.freeze({ ...after, seg: gap }), ...fixes.slice(newest + 1),
    ]);
  }
  return start > 0 ? Object.freeze(fixes.slice(start)) : Object.freeze([...fixes]);
}

/**
 * The end of a stopped aircraft's anchor (PLAYBACK.stillM): where it stopped (`last`), at the instant of the newest
 * still fix; one already at the end of the anchor moves on in time, so the anchor stays two points however long it waits.
 */
function anchorEnd(last, fix, atMs) {
  const extend = last.anchor === true;
  const durationMs = (extend ? last.seg.durationMs : 0) + (fix.positionAt - last.positionAt);
  return Object.freeze({
    ...fix, lon: last.lon, lat: last.lat, altM: last.altM, trackDeg: last.trackDeg ?? fix.trackDeg, receivedAt: atMs,
    epoch: last.epoch ?? 0, anchor: true,
    seg: Object.freeze({ kind: 'curve', durationMs, chord: ZERO, m0: ZERO, m1: ZERO }),
  });
}

/**
 * The history, samples and delay of a track that starts (again) with `fix`: its short trail (`event.fix.trail`) and
 * the fix, and D from how late the fix came (PLAYBACK.firstLagS): set at once when nothing was drawn, eased up from the
 * D drawn so far (0 for a flight drawn from its plan) when something was. With the render clock paused the fix is as
 * late as `event.arrivedAt` says (onPlaybackFix).
 */
function startHistory(prev, event, fix, atMs, drawn, config, settings) {
  const epoch = prev.lastFix?.epoch ?? 0;
  const entries = [];
  for (const point of [...seedsOf(event.fix?.trail, fix, atMs, settings), fix]) {
    const before = entries.length > 0 ? entries[entries.length - 1] : null;
    const seg = before === null ? null : segmentOf(entries.length > 1 ? entries[entries.length - 2] : null, before, point,
      pairKind(before, point, config, settings, true), settings);
    entries.push(entryOf(point, atMs, epoch, seg));
  }
  const lagS = Math.max(0, ((finite(event.arrivedAt) ? event.arrivedAt : atMs) - fix.positionAt) / 1000);
  const near = lagS <= settings.firstLagS;
  const lags = Object.freeze([lagS + (near ? settings.firstNearS : settings.firstFarS)]);
  const cls = near ? 'airfield' : 'circle';
  const needS = needOf(lags, settings);
  const target = targetOf(needS, cls, fix, event.floorS, settings);
  const fromS = drawn === null ? target : delayAt(prev.delay, atMs);
  const delay = rampTo(fromS, target, atMs, settings, { needS, cls, spacingsS: NO_SAMPLES, lowStreak: 0 });
  return { fixes: pruneFixes(entries, atMs - delayAt(delay, atMs) * 1000, atMs, settings), lags, delay };
}

/**
 * The history, samples and delay of a track with a history after its next fix (anchors, gaps and jumps). A fix that
 * comes while the render clock is paused gives no requirement sample, so D is after the pause what it was before it.
 */
function extendHistory(prev, event, fix, atMs, config, settings) {
  const history = prev.fixes;
  const last = prev.lastFix;
  const kind = pairKind(last, fix, config, settings);
  let fixes;
  if (kind === 'curve' && isStill(last, settings) && isStill(fix, settings)
    && haversineM([last.lon, last.lat], [fix.lon, fix.lat]) < settings.stillM) {
    fixes = [...history.slice(0, last.anchor === true ? -1 : history.length), anchorEnd(last, fix, atMs)];
  } else {
    const before = history.length > 1 ? history[history.length - 2] : null;
    const epoch = (last.epoch ?? 0) + (kind === 'break' ? 1 : 0);
    fixes = [...history, entryOf(fix, atMs, epoch, segmentOf(before, last, fix, kind, settings))];
  }
  const paused = event.paused === true;
  const sampleS = kind === 'curve' && !paused ? (atMs - last.positionAt) / 1000 : null;
  let lags = prev.lags ?? NO_SAMPLES;
  if (kind === 'break') lags = NO_SAMPLES;
  else if (sampleS !== null) lags = Object.freeze([...lags, sampleS].slice(-settings.keepLags));
  const spacingS = kind === 'gap' ? null : (fix.positionAt - last.positionAt) / 1000;
  const delay = nextDelay(prev.delay ?? null, lags, sampleS, spacingS, fix, event.floorS, atMs, settings);
  return { fixes: pruneFixes(fixes, atMs - delayAt(delay, atMs) * 1000, atMs, settings, paused), lags, delay };
}

/** A fix as a state where it was reported. */
function stateOfFix(fix) {
  return {
    lon: fix.lon,
    lat: fix.lat,
    altM: orNull(fix.altM),
    gsMs: orNull(fix.gsMs),
    trackDeg: orNull(fix.trackDeg),
    vrateMs: orNull(fix.vrateMs),
    onGround: fix.onGround === true,
    phase: null,
    turnDegS: 0,
  };
}

/** Where a fix's aircraft was `dtS` seconds before it: straight back along its track in the air, at the fix on the ground. */
function backFrom(fix, dtS) {
  const state = stateOfFix(fix);
  if (fix.onGround === true || !(dtS > 0) || !isMoving(fix)) return state;
  [state.lon, state.lat] = destinationPoint([fix.lon, fix.lat], fix.trackDeg + 180, fix.gsMs * dtS);
  if (finite(fix.altM) && finite(fix.vrateMs)) state.altM = Math.max(0, fix.altM - fix.vrateMs * dtS);
  return state;
}

/** A height between two fixes: a Hermite curve with their vertical rates, kept within their two heights. */
function altitudeAt(a, b, u, spanS) {
  if (!finite(a.altM) || !finite(b.altM)) return lerpOrNull(a.altM, b.altM, u);
  const rise = b.altM - a.altM;
  const ma = finite(a.vrateMs) ? a.vrateMs * spanS : rise;
  const mb = finite(b.vrateMs) ? b.vrateMs * spanS : rise;
  const u2 = u * u;
  const u3 = u2 * u;
  const value = a.altM + (u3 - 2 * u2 + u) * ma + (3 * u2 - 2 * u3) * rise + (u3 - u2) * mb;
  return Math.min(Math.max(a.altM, b.altM), Math.max(Math.min(a.altM, b.altM), value));
}

// Below this speed along the curve (m/s) its tangent says no heading: the two fixes' tracks are mixed instead.
const CURVE_HEADING_MIN_MS = 0.05;

/**
 * Whether an aircraft goes backwards from fix `a` to fix `b`: both on the ground and, at both, the reported direction
 * more than PLAYBACK.reverseDeg away from where it goes (`a`'s may be unknown). The feed sends the heading of its nose
 * on the ground when it has no track (ReadsbV2Parser.cs), so a push-back reports the opposite of its movement.
 */
function movesBackwards(a, b, settings) {
  const [x, y] = b.seg.chord;
  if (a.onGround !== true || b.onGround !== true || !finite(b.trackDeg) || !(Math.hypot(x, y) >= MIN_CHORD_M)) return false;
  const goesDeg = (Math.atan2(x, y) * 180) / Math.PI;
  const away = deg => Math.abs(angleDiff(goesDeg, deg)) > settings.reverseDeg;
  return away(b.trackDeg) && (!finite(a.trackDeg) || away(a.trackDeg));
}

/**
 * The state on the Hermite curve from fix `a` to fix `b` (its part `b.seg`) at the instant `tauMs`: the position on
 * the curve, its heading the curve's tangent (the reported ones mixed when it goes backwards, movesBackwards), the speed
 * and the vertical rate mixed linearly, `onGround` the nearer fix's.
 */
function curveState(a, b, tauMs, phase, settings) {
  const { durationMs, chord, m0, m1 } = b.seg;
  const u = durationMs > 0 ? clamp01((tauMs - a.positionAt) / durationMs) : 1;
  const u2 = u * u;
  const u3 = u2 * u;
  const h10 = u3 - 2 * u2 + u;
  const h01 = 3 * u2 - 2 * u3;
  const h11 = u3 - u2;
  const d10 = 3 * u2 - 4 * u + 1;
  const d01 = 6 * u - 6 * u2;
  const d11 = 3 * u2 - 2 * u;
  const x = h10 * m0[0] + h01 * chord[0] + h11 * m1[0];
  const y = h10 * m0[1] + h01 * chord[1] + h11 * m1[1];
  const dx = d10 * m0[0] + d01 * chord[0] + d11 * m1[0];
  const dy = d10 * m0[1] + d01 * chord[1] + d11 * m1[1];
  const spanS = durationMs / 1000;
  const [lon, lat] = fromEnu([a.lon, a.lat], [x, y]);
  const speed = spanS > 0 ? Math.hypot(dx, dy) / spanS : 0;
  const alongCurve = speed >= CURVE_HEADING_MIN_MS && !movesBackwards(a, b, settings);
  return {
    lon,
    lat,
    altM: altitudeAt(a, b, u, spanS),
    gsMs: lerpOrNull(a.gsMs, b.gsMs, u),
    trackDeg: alongCurve ? normalizeDeg((Math.atan2(dx, dy) * 180) / Math.PI) : mixHeading(a.trackDeg, b.trackDeg, u),
    vrateMs: lerpOrNull(a.vrateMs, b.vrateMs, u),
    onGround: u < 0.5 ? a.onGround === true : b.onGround === true,
    phase,
    turnDegS: 0,
  };
}

const liveBase = state => ({ state, mode: 'live', quality: 'live', ageS: null, statusKey: null, opacity: 1, timeScale: 1 });

/**
 * What a track draws at the instant `tauMs` within its history (before its newest fix; `index`: the fix at or before
 * it, −1 before the oldest): the curve between the two fixes around it; before the oldest one, that fix carried back
 * (held on the ground); across a jump, the older fix carried on as the ladder carries a newest one (held on the ground
 * after its few seconds) until τ crosses the newer; across a gap the same, eased in the last `fixBlendS` into where the
 * newer fix comes from. Newer data is known, so it is live: no «Sin señal», no fading.
 */
function historyBase(track, fixes, index, tauMs, config) {
  if (index < 0) {
    const first = fixes[0];
    return liveBase({ ...backFrom(first, (first.positionAt - tauMs) / 1000), phase: phaseOf(track, config) });
  }
  const a = fixes[index];
  const b = fixes[index + 1];
  if (b.seg?.kind === 'curve') return liveBase(curveState(a, b, tauMs, phaseOf(track, config), playbackOf(config)));
  const incoming = () => ({ ...backFrom(b, (b.positionAt - tauMs) / 1000), phase: phaseOf(track, config) });
  let state = ladderOf({ ...track, lastFix: a }, tauMs, config)?.state ?? null;
  if (b.seg?.kind === 'gap') {
    const blendMs = config.fixBlendS * 1000;
    const w = blendMs > 0 ? ease((tauMs - (b.positionAt - blendMs)) / blendMs) : 1;
    if (state === null || w >= 1) state = incoming();
    else if (w > 0) state = mix(state, incoming(), w);
  }
  return liveBase(state ?? incoming());
}

/**
 * What a track draws at `tMs` with playback, before any blend: its history at τ = t − D(t), the ladder from its newest
 * fix once τ is past it, its plan alone (in real time) without a fix. `ageS` stays the age of the newest fix at `tMs`;
 * it adds `drawnAt` (τ), `delayS` (D), `ahead` (τ past the newest fix: carried on, not played back) and `fixEpoch` (the
 * trail part of the fix at or before τ). After a jump the aircraft fades in over `snapFadeS` of τ.
 */
function playbackBaseOf(track, tMs, config) {
  const newest = track.lastFix;
  const fixes = track.fixes ?? NO_FIXES;
  if (newest === null || fixes.length === 0) {
    const base = ladderOf(track, tMs, config);
    if (base === null) return null;
    return { ...base, drawnAt: tMs, delayS: 0, ahead: newest !== null && tMs > newest.positionAt, fixEpoch: newest?.epoch ?? 0 };
  }
  const delayS = delayAt(track.delay, tMs);
  const tauMs = tMs - delayS * 1000;
  const index = indexAtOrBefore(fixes, tauMs);
  const base = tauMs >= newest.positionAt ? ladderOf(track, tauMs, config) : historyBase(track, fixes, index, tauMs, config);
  if (base === null) return null;
  const from = fixes[Math.max(0, index)];
  let { opacity } = base;
  const fadeMs = config.snapFadeS * 1000;
  if (index >= 0 && from.seg?.kind === 'break' && fadeMs > 0 && tauMs < from.positionAt + fadeMs) {
    opacity *= clamp01((tauMs - from.positionAt) / fadeMs);
  }
  return {
    ...base, opacity, ageS: Math.max(0, (tMs - newest.positionAt) / 1000), drawnAt: tauMs, delayS,
    ahead: tauMs > newest.positionAt, fixEpoch: from.epoch ?? 0,
  };
}

/** What a track draws at `tMs` before any blend of a fix or a plan: the ladder, or its playback (PLAYBACK). */
function baseOf(track, tMs, config) {
  return playbackOf(config) === null ? ladderOf(track, tMs, config) : playbackBaseOf(track, tMs, config);
}

/**
 * Where a track's aircraft is drawn at `tMs` (design F4): `{ lon, lat, altM, gsMs, trackDeg, vrateMs, onGround,
 * phase, mode: 'live' | 'coast' | 'estimate', quality: 'live' | 'coasted' | 'estimated', ageS, statusKey, opacity,
 * timeScale, trailEpoch, drawnAt, delayS, ahead }`, frozen, or `null` when it is not drawn (nothing known, dropped,
 * faded out, or its plan has not begun or is over). The first eight keys are a trajectory sample's (estimator.js) and
 * what traffic/situationModel.js takes as an estimate.
 * - `mode` comes from the age of the last fix at the instant drawn (trackMode). `quality` says where the position
 *   comes from: the fixes ('live'), the fix carried on without a signal ('coasted': coasting, and other traffic fading
 *   out) or a plan ('estimated'). `ageS` is the age of the newest fix at `tMs` (`null` without one). `statusKey` is the
 *   plan's own status when the plan places the aircraft and has one (awaiting a stand, cancelled), else 'noSignal' from
 *   the coast on (kinematicsMessages.js: «Sin señal desde hace N s»), else `null`.
 * - `timeScale` is the time scale of the part of its plan the aircraft is in while the plan places it (demoProfile.js:
 *   a demo part that had to be compressed, «Demo acelerada ×N»), and 1 otherwise (a fix, live or carried on, runs in
 *   real time). A blend takes the scale of where it goes.
 * - `phase` is the plan's where the aircraft is, `null` for traffic no plan guides.
 * - A blend of a fix or a plan mixes, over its 6 s, the drawn state it started from (carried straight on) with the new
 *   one: the position in the east-north plane, the heading the short way, and the opacity. After a snap the opacity
 *   rises from 0 to 1 over `snapFadeS`. `trailEpoch` changes at every snap: a trail never joins across it.
 * - `drawnAt` is the instant drawn (τ = t − D with playback, `tMs` without), `delayS` its D (0 without playback and
 *   for a track without a fix) and `ahead` whether τ is past the newest fix (the aircraft carried on beyond its data).
 */
export function renderTrack(track, tMs, config = TRACK_CONFIG) {
  const drawn = drawnOf(track, tMs, config);
  if (drawn === null) return null;
  const { state, base } = drawn;
  const fix = track.lastFix;
  return Object.freeze({
    lon: state.lon,
    lat: state.lat,
    altM: state.altM,
    gsMs: state.gsMs,
    trackDeg: state.trackDeg,
    vrateMs: state.vrateMs,
    onGround: state.onGround,
    phase: state.phase,
    mode: base.mode,
    quality: base.quality,
    ageS: base.ageS,
    statusKey: base.statusKey,
    opacity: clamp01(drawn.opacity * snapFade(track, tMs, config)),
    timeScale: base.timeScale,
    trailEpoch: track.trailEpoch + (base.fixEpoch ?? 0),
    drawnAt: base.drawnAt ?? tMs,
    delayS: base.delayS ?? 0,
    ahead: base.ahead ?? (fix !== null && tMs > fix.positionAt),
  });
}

/** The state a track draws at `tMs` with its blend, and its opacity before the fade after a snap; `null` when none. */
function drawnOf(track, tMs, config) {
  if (!track || track.dropped === true || !finite(tMs)) return null;
  const base = baseOf(track, tMs, config);
  if (base === null) return null;
  let { state, opacity } = base;
  const blend = track.blend;
  // Before its start (a frame still catching up with the render clock) a blend holds where it starts from.
  if (blend != null && tMs < blend.startMs + blend.durationMs) {
    const w = ease((tMs - blend.startMs) / blend.durationMs);
    if (blend.opacityOnly !== true) state = mix(deadReckon(blend.from, (tMs - blend.startMs) / 1000), state, w);
    opacity = lerp(blend.from.opacity, opacity, w);
  }
  return { state, base, opacity };
}

/** The opacity factor of the fade-in after a snap: 0 at the snap, 1 once `snapFadeS` has passed. */
function snapFade(track, tMs, config) {
  if (!finite(track.snapAtMs)) return 1;
  const fadeMs = config.snapFadeS * 1000;
  if (!(fadeMs > 0) || tMs >= track.snapAtMs + fadeMs) return 1;
  return clamp01((tMs - track.snapAtMs) / fadeMs);
}

/** The drawn state a blend starts from, frozen: it is carried straight on while the blend lasts. */
function snapshotOf({ state, opacity }) {
  return Object.freeze({
    lon: state.lon,
    lat: state.lat,
    altM: state.altM,
    gsMs: state.gsMs,
    trackDeg: state.trackDeg,
    vrateMs: state.vrateMs,
    onGround: state.onGround,
    phase: state.phase,
    turnDegS: finite(state.turnDegS) ? state.turnDegS : 0,
    opacity,
  });
}

// A new state this close to the drawn one, the same way, needs no blend of its position: it is where it is drawn.
const SAME_M = 0.5;
const SAME_DEG = 1;
const SAME_OPACITY = 0.01;

/** Whether two states are where the eye sees one: within SAME_M, headings within SAME_DEG (or either unknown). */
function samePlace(a, b) {
  if (haversineM([a.lon, a.lat], [b.lon, b.lat]) > SAME_M) return false;
  return !(finite(a.trackDeg) && finite(b.trackDeg)) || Math.abs(angleDiff(a.trackDeg, b.trackDeg)) <= SAME_DEG;
}

/**
 * The track `next` (a draft of `prev` with its new fix or plan) after the hand-off at `atMs`, from `drawn` (what
 * `prev` drew then, drawnOf) to `target` (where `next` puts the aircraft, judged against `limitM`, with
 * `targetOpacity`): nothing drawn before → no blend (a fade-in when the aircraft comes back); a gap above `limitM` → a
 * snap (a new trail part and a fade-in); where it is drawn already (a plan continued from the one drawn) → no blend of
 * the position, and of its opacity only when that changes (a cancelled demo read late fades in from where it was
 * drawn); otherwise a blend from the drawn state. A fade-in under way goes on.
 */
function handOver(prev, next, { drawn, target, targetOpacity = 1, atMs, limitM, config, planOnly = false, blendS = null }) {
  if (drawn === null) {
    const comesBack = prev.lastFix !== null || planTrajectory(prev) !== null;
    return Object.freeze({
      ...next, blend: null, trailEpoch: prev.lastFix !== null ? prev.trailEpoch + 1 : prev.trailEpoch,
      snapAtMs: comesBack ? atMs : prev.snapAtMs,
    });
  }
  if (target === null) return Object.freeze({ ...next, blend: null });
  const gapM = haversineM([drawn.state.lon, drawn.state.lat], [target.lon, target.lat]);
  if (gapM > limitM) {
    // A flight drawn from its plan alone whose plan changed (a new estimate, a new stand) slides over to the new one.
    if (planOnly && gapM <= limitM * PLAN_BLEND.maxFactor) {
      const seconds = Math.min(PLAN_BLEND.maxS, Math.max(PLAN_BLEND.minS, (PLAN_BLEND.minS * gapM) / limitM));
      return Object.freeze({
        ...next,
        blend: Object.freeze({ from: snapshotOf(drawn), startMs: atMs, durationMs: seconds * 1000, opacityOnly: false }),
      });
    }
    return Object.freeze({ ...next, blend: null, trailEpoch: prev.trailEpoch + 1, snapAtMs: atMs });
  }
  const durationMs = (finite(blendS) ? blendS : config.blendS) * 1000;
  if (samePlace(drawn.state, target)) {
    if (Math.abs(drawn.opacity - targetOpacity) <= SAME_OPACITY) return Object.freeze({ ...next, blend: null });
    return Object.freeze({
      ...next, blend: Object.freeze({ from: snapshotOf(drawn), startMs: atMs, durationMs, opacityOnly: true }),
    });
  }
  return Object.freeze({
    ...next, blend: Object.freeze({ from: snapshotOf(drawn), startMs: atMs, durationMs, opacityOnly: false }),
  });
}

/**
 * A fix with playback: it joins the track's history (or starts one: nothing drawn, or no fix before) and D follows
 * its requirement sample; then what the track drew at `atMs` is handed over to what it draws now at the same instant.
 * A fix τ has not reached changes nothing drawn (no blend); one that comes after τ passed the fix before it (a late
 * fix) blends from where the aircraft was carried on, or snaps beyond the snap distance. With the render clock paused
 * (`event.paused`) `atMs` is the instant it stands at, before the fix: it says nothing of how late the fix came.
 */
function onPlaybackFix(prev, event, fix, atMs, config) {
  const settings = playbackOf(config);
  const drawn = drawnOf(prev, atMs, config);
  const fresh = drawn === null || prev.lastFix === null || (prev.fixes ?? NO_FIXES).length === 0;
  const { fixes, lags, delay } = fresh
    ? startHistory(prev, event, fix, atMs, drawn, config, settings)
    : extendHistory(prev, event, fix, atMs, config, settings);
  const next = { ...prev, lastFix: fixes[fixes.length - 1], fixes, lags, delay, dropped: false };
  const goal = drawnOf(Object.freeze({ ...next, blend: null }), atMs, config);
  return handOver(prev, next, {
    drawn, target: goal?.state ?? null, targetOpacity: goal?.opacity ?? 1, atMs,
    limitM: snapLimitM((goal?.state?.onGround ?? fix.onGround) === true, config), config,
    blendS: config.fixBlendS ?? config.blendS,
  });
}

function onFix(prev, event, config) {
  const plain = toFix(event.fix);
  if (plain === null) return prev;
  // An older fix, or the same one again, never moves the track back.
  if (prev.lastFix !== null && plain.positionAt <= prev.lastFix.positionAt) return prev;
  const fix = toFix(event.fix, turnRateOf(prev.lastFix, plain), groundReckonOf(prev.lastFix, plain));
  const atMs = finite(event.atMs) ? event.atMs : fix.positionAt;
  if (playbackOf(config) !== null) return onPlaybackFix(prev, event, fix, atMs, config);
  const drawn = drawnOf(prev, atMs, config);
  const next = { ...prev, lastFix: fix, fixes: Object.freeze([fix]), dropped: false };
  // Where the new fix puts the aircraft now: the fix carried straight on to `atMs`.
  const target = deadReckon(fix, (atMs - fix.positionAt) / 1000);
  return handOver(prev, next, {
    drawn, target, atMs, limitM: snapLimitM(fix.onGround, config), config, blendS: config.fixBlendS ?? config.blendS,
  });
}

function onPlan(prev, event, config) {
  if (!finite(event.atMs)) return prev;
  const trajectory = event.trajectory ?? null;
  const anchorFixAt = finite(event.anchorFixAt) ? event.anchorFixAt : anchorFixAtOf(trajectory);
  if (prev.plan === null ? trajectory === null && anchorFixAt === null
    : event.atMs < prev.plan.atMs || (trajectory !== null && trajectory === prev.plan.trajectory)) {
    return prev;
  }
  // A plan without a trajectory but with its fix records a rebuild that found no route, so it is not asked again.
  const plan = trajectory !== null || anchorFixAt !== null
    ? Object.freeze({ trajectory, atMs: event.atMs, anchorFixAt, ...(event.hold === true ? { hold: true } : {}) }) : null;
  const drawn = drawnOf(prev, event.atMs, config);
  const next = { ...prev, plan, dropped: false };
  const goal = drawnOf(Object.freeze({ ...next, blend: null }), event.atMs, config);
  const target = goal?.state ?? null;
  return handOver(prev, next, {
    drawn, target, targetOpacity: goal?.opacity ?? 1, atMs: event.atMs,
    limitM: snapLimitM(target?.onGround === true, config), config, planOnly: prev.lastFix === null,
  });
}

function shouldDrop(track, tMs, config) {
  const tauMs = drawnInstant(track, tMs, config);
  const ageS = ageOf(track, tauMs);
  if (track.kind !== 'aviam') return ageS === null || ageS >= config.dropOtherAfterS;
  // CN-31: an ELEVANT flight last reported on the ground (parked, on blocks with its transponder off) stays there while
  // the picture keeps its fix.
  if (track.lastFix?.onGround === true) return false;
  const trajectory = planTrajectory(track);
  const planned = trajectory !== null && !(tauMs > trajectory.endMs);
  return !planned && (ageS === null || ageS >= config.dropAviamAfterS);
}

function onTick(prev, event, config) {
  const tMs = event.tMs;
  if (!finite(tMs)) return prev;
  const blendOver = prev.blend != null && tMs >= prev.blend.startMs + prev.blend.durationMs;
  const fadeOver = finite(prev.snapAtMs) && tMs >= prev.snapAtMs + config.snapFadeS * 1000;
  const drop = !prev.dropped && shouldDrop(prev, tMs, config);
  if (!blendOver && !fadeOver && !drop) return prev;
  return Object.freeze({
    ...prev,
    blend: blendOver ? null : prev.blend,
    snapAtMs: fadeOver ? null : prev.snapAtMs,
    dropped: prev.dropped || drop,
  });
}

/**
 * The next state of a track (design F4), frozen; `prev` itself when the event changes nothing:
 * - `{ type: 'fix', fix, atMs, floorS?, paused?, arrivedAt? }`: a fix in the map's units (`{ lon, lat, altM, gsMs, trackDeg, vrateMs,
 *   onGround, positionAt, trail? }`) received at `atMs`. One not newer than the last fix is ignored. Without playback the
 *   state drawn at `atMs` is compared with the fix carried on to `atMs`: more than 2 NM apart in the air or 150 m on
 *   the ground (where the fix is) snaps, with a fade-in and a new trail part; closer, it blends from the drawn state over
 *   1.5 s. With playback (onPlaybackFix) the fix joins the history, its requirement sample moves D (`floorS`: the class
 *   floor, delayFloorS), and what was drawn at `atMs` is compared with what is drawn now at the same instant. `paused`:
 *   the render clock stands still at `atMs` (no sample, D as it is); a first fix is then as late as `arrivedAt` says.
 * - `{ type: 'plan', trajectory, atMs, anchorFixAt? }`: the trajectory planned for the flight from `atMs` (a stand or
 *   a runway changed, or one rebuilt from the last fix; `meta.anchor` says which). It blends from the drawn state to
 *   where the new plan puts the aircraft, and snaps like a fix beyond the snap distance; a plan that puts it where it
 *   is drawn (half a metre, a degree: one continued from the plan drawn) takes over without moving it, and blends only
 *   its opacity when that changes. An older plan, or the same one, is ignored; `trajectory: null` drops the plan, and
 *   with `anchorFixAt` records that no route was found from that fix (needsReplan stops asking).
 * - `{ type: 'tick', tMs }`: clears a finished blend and a finished fade, and drops other traffic 120 s after its fix
 *   and an ELEVANT flight 600 s after it when no plan can place it (none, or one that is over); with playback those
 *   ages are taken at the instant drawn.
 * The mode is never stored: renderTrack derives it from the time.
 */
export function reduceTrack(prev, event, config = TRACK_CONFIG) {
  const track = prev ?? createTrack();
  switch (event?.type) {
    case 'fix': return onFix(track, event, config);
    case 'plan': return onPlan(track, event, config);
    case 'tick': return onTick(track, event, config);
    default: return track;
  }
}

/**
 * Whether an ELEVANT flight needs its trajectory rebuilt from its last fix at `tMs`: it is estimated (older than the
 * coast at the instant drawn) and its plan was not built from that fix. The track store then calls
 * buildArrivalTrajectory (or buildDepartureTrajectory) with `anchor: { kind: 'fix', fix }` and dispatches the result as
 * a 'plan', so this reducer never needs the airport layout.
 */
export function needsReplan(track, tMs, config = TRACK_CONFIG) {
  if (!track || track.dropped === true || track.kind !== 'aviam' || track.lastFix === null || !finite(tMs)) return false;
  if (trackMode(track, tMs, config) !== 'estimate') return false;
  return track.plan === null || track.plan.anchorFixAt !== track.lastFix.positionAt;
}
