import { haversineM, initialBearing } from '../airport/geo';
import { PUJ_ARP } from './cameraPresets';

// A departure whose aircraft the air picture shows live and in the air has left (PAN-02, note of 28 November 2026): the
// board, the pending list, the data block and Monitoreo say «En vuelo», never «Programado» nor «Debía salir … hace N
// min», even while the provider has not yet sent its runway time. Pure.
//
// Note of 29 November 2026 (R4-ESTADOS, QA round 3): what the air picture says of an arrival is bounded by its landing.
// An airborne aircraft is still an arrival only while it can still be flying in (arrivalStillInbound): before its
// landing, or after it while it descends, flies the approach or heads for the field (1 December 2026). The aircraft that
// climbs or flies away again is the next leg of its turnaround (TS286 → TS287, C-GOIE), never a reason to read the landed arrival
// as «Debía llegar … hace 1 h 47 min». And an arrival whose aircraft stands on the ground at the field after its time
// has landed (landedOnTheGround), before the provider's next read says so.

/**
 * How long before its planned time a departure may already be in the air and still count as departed. An aircraft in
 * the air much earlier than that is more likely the one still flying in for it (the inbound of the visit), not this
 * departure.
 */
export const DEPARTED_EARLY_MS = 30 * 60_000;

/**
 * The climb, in metres per second (about 200 ft/min), above which an airborne aircraft is leaving: an inbound on its
 * approach sinks or flies level.
 */
export const CLIMBING_MS = 1;

/** The approach area: this far from the field and this low, an airborne aircraft is on its way in. */
export const APPROACH_AREA_M = 15 * 1852;
export const APPROACH_CEILING_M = 6_000 * 0.3048;

/** On the ground this near the field's reference point and slower than this (40 kt), an aircraft is at the field. */
export const ON_FIELD_M = 4_000;
export const TAXI_MS = 40 * (1852 / 3_600);

/**
 * How long before its planned time an arrival may stand on the ground at the field and count as landed: an arrival
 * often lands early, and the aircraft that flies it in cannot be on the ground here much sooner than that.
 */
export const EARLY_LANDING_MS = 15 * 60_000;

/**
 * The `matchedBy` the map gives an aircraft it moved from a landed arrival to the departure of the same visit
 * (traffic/situationModel.js: claimFixes): it left as that departure, which is outbound evidence (outboundEvidence).
 */
export const TURNAROUND_MATCH = 'Turnaround';

const CLOSED_PHASES = new Set(['cancelled', 'diverted']);
const LANDED_PHASES = new Set(['landed', 'arrived']);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const normalize = value => String(value ?? '').replace(/[\s_-]+/g, '').toLowerCase();

function instant(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/**
 * Whether a live airborne aircraft shows that it is outbound (review of the note of 28 November 2026): the air picture
 * matched it by its callsign (`matchedBy: 'Callsign'`, a callsign of the flight it was given), the map moved it to it
 * from its landed inbound (`matchedBy: TURNAROUND_MATCH`, note of 29 November 2026), or it climbs
 * (`vrateMs` above CLIMBING_MS). The matcher looks at the registration first, so a departure without its arrival among
 * the map flights is given the inbound aircraft still on its approach: matched by registration, sinking or level, that
 * aircraft says nothing of the departure. Pure.
 */
export function outboundEvidence({ matchedBy = null, vrateMs = null } = {}) {
  return matchedBy === 'Callsign' || matchedBy === TURNAROUND_MATCH
    || (Number.isFinite(vrateMs) && vrateMs > CLIMBING_MS);
}

/**
 * Whether a drawn aircraft (a RenderAircraft: `quality`, `onGround`, `direction`, `matchedBy`, `vrateMs`) counts as in
 * the air for its flight: live and airborne, and, when its flight is a departure, outbound (outboundEvidence). An
 * arrival's live airborne aircraft always contradicts its landing.
 */
export function inTheAirForItsFlight(aircraft) {
  if (aircraft?.quality !== 'live' || aircraft.onGround !== false) return false;
  return aircraft.direction !== 'Departure' || outboundEvidence(aircraft);
}

/**
 * Whether `flight` (a map flight, contracts 1.3, or a leg with the same times) is a departure that is in the air at
 * `nowMs`: its aircraft is live, airborne and outbound (`airborne`, as the caller read it: inTheAirForItsFlight),
 * it is neither cancelled nor diverted, and its planned time (its estimate, else its schedule) is at most
 * DEPARTED_EARLY_MS ahead of now. Without a planned time or a valid now nothing can tell it from its inbound: `false`.
 */
export function departedInTheAir(flight, { nowMs, airborne = false } = {}) {
  if (airborne !== true || flight?.direction !== 'Departure' || !Number.isFinite(nowMs)) return false;
  if (CLOSED_PHASES.has(normalize(flight.phase))) return false;
  const planned = instant(flight.estimatedAt) ?? instant(flight.scheduledAt);
  return planned !== null && planned - nowMs <= DEPARTED_EARLY_MS;
}

const pointOf = item => (finite(item?.lon) && finite(item?.lat) ? [item.lon, item.lat] : null);
const onBlockOf = flight => (flight.actualAt != null && flight.actualKind === 'OnBlock')
  || (Array.isArray(flight.milestones) && flight.milestones.some(item => item?.code === 'BLOCK_ON' && item.actualAt != null));

/**
 * Whether an airborne aircraft (`aircraft`: `vrateMs`, `lon`, `lat`, `altM`, `trackDeg`, a fix or a RenderAircraft)
 * given to the arrival `flight` can still be that arrival flying in at `nowMs` (note of 29 November 2026). Always while
 * nothing says that it landed (no runway time gone by, no «landed» nor «arrived»; a runway time still ahead is the
 * provider's prediction). Never once it is on its block (an on-block time, a BLOCK_ON). Once the provider says that it
 * landed, only positive outbound evidence takes the aircraft from it (review of 1 December 2026), however long ago its
 * runway time (a stale prediction that a later read judged as gone by): it climbs, or it flies outside the approach
 * area (APPROACH_AREA_M around `station`, below APPROACH_CEILING_M) away from the field or with no track to tell. An
 * aircraft that descends, flies the approach area or heads for the field stays the arrival. `false` for a leg that is
 * not an arrival.
 */
export function arrivalStillInbound(flight, aircraft, { nowMs, station = PUJ_ARP } = {}) {
  if (flight?.direction !== 'Arrival') return false;
  const landedAt = instant(flight.actualAt);
  if (landedAt !== null && finite(nowMs) && landedAt > nowMs && flight.actualKind !== 'OnBlock') return true;
  if (onBlockOf(flight)) return false;
  if (landedAt === null && !LANDED_PHASES.has(normalize(flight.phase))) return true;
  const vrate = finite(aircraft?.vrateMs) ? aircraft.vrateMs : null;
  if (vrate !== null && vrate > CLIMBING_MS) return false;
  if (vrate !== null && vrate < -CLIMBING_MS) return true;
  const point = pointOf(aircraft);
  if (point === null || !Array.isArray(station)) return false;
  if (insideApproachArea(aircraft, point, station)) return true;
  return finite(aircraft.trackDeg) && closingOnStation(point, aircraft.trackDeg, station);
}

// Inside the approach area: within APPROACH_AREA_M of `station` and below APPROACH_CEILING_M (or with no altitude).
function insideApproachArea(aircraft, point, station) {
  return haversineM(point, station) <= APPROACH_AREA_M && (!finite(aircraft?.altM) || aircraft.altM <= APPROACH_CEILING_M);
}

// Whether a track of `trackDeg` from `point` closes on `station`: less than 90° off the bearing to it.
function closingOnStation(point, trackDeg, station) {
  const off = Math.abs(((((trackDeg - initialBearing(point, station)) % 360) + 540) % 360) - 180);
  return off < 90;
}

/**
 * Whether a live airborne aircraft (a RenderAircraft) is surely outbound, enough for the screens to remember its
 * departure as left for the day (core/airborneMemory.js, review of 1 December 2026): matched by its callsign, or
 * outbound (outboundEvidence) outside the approach area (APPROACH_AREA_M around `station`, below APPROACH_CEILING_M).
 * Inside it a single climb reading of a registration match can be an inbound levelling off or going around. Pure.
 */
export function surelyOutbound(aircraft, { station = PUJ_ARP } = {}) {
  if (aircraft?.matchedBy === 'Callsign') return true;
  if (!outboundEvidence(aircraft ?? {})) return false;
  const point = pointOf(aircraft);
  return point !== null && Array.isArray(station) && !insideApproachArea(aircraft, point, station);
}

/**
 * Whether an airborne fix the screens no longer see live (a stale or estimated RenderAircraft: `vrateMs`, `lon`, `lat`,
 * `altM`, `trackDeg`) looks like an aircraft leaving the field rather than one flying in (review of the corrida 4 lane,
 * 2 December 2026): it does not descend (`vrateMs` not below -CLIMBING_MS), and it is outside the approach area
 * (APPROACH_AREA_M around `station`, below APPROACH_CEILING_M), or inside it on a known track that does not close on the
 * field. A departure seen once climbing near the field (departedSeenMemory) whose aircraft then goes stale on short
 * final, descending or heading for the runway, was an inbound levelling off or going around, not the departure. Pure.
 */
export function leavingTheField(aircraft, { station = PUJ_ARP } = {}) {
  if (finite(aircraft?.vrateMs) && aircraft.vrateMs < -CLIMBING_MS) return false;
  const point = pointOf(aircraft);
  if (point === null || !Array.isArray(station)) return false;
  if (!insideApproachArea(aircraft, point, station)) return true;
  return finite(aircraft.trackDeg) && !closingOnStation(point, aircraft.trackDeg, station);
}

/**
 * Whether a drawn aircraft (a RenderAircraft: `quality`, `onGround`, `gsMs`, `lon`, `lat`, `direction`) stands live on
 * the ground at the field: within ON_FIELD_M of `station` and slower than TAXI_MS (taxiing or stopped, not on a take-off
 * roll). CN-65 (2 December 2026, B61078): the aircraft of an arrival is on the ground at the field at any speed, its
 * landing roll included; only a departure's (or an unknown leg's) fast roll may be a take-off.
 */
export function onTheGroundAtStation(aircraft, { station = PUJ_ARP } = {}) {
  if (aircraft?.quality !== 'live' || aircraft.onGround !== true) return false;
  if (aircraft.direction !== 'Arrival' && finite(aircraft.gsMs) && aircraft.gsMs >= TAXI_MS) return false;
  const point = pointOf(aircraft);
  return point !== null && Array.isArray(station) && haversineM(point, station) <= ON_FIELD_M;
}

/** The planned time of a leg at `nowMs`: its estimate, else a runway time still ahead, else its schedule; or `null`. */
export function plannedAt(flight, nowMs = null) {
  const given = instant(flight?.actualAt);
  const ahead = given !== null && finite(nowMs) && given > nowMs ? given : null;
  return instant(flight?.estimatedAt) ?? ahead ?? instant(flight?.scheduledAt);
}

/**
 * Whether the arrival `flight` has landed by what the air picture shows at `nowMs` (note of 29 November 2026, AC1798):
 * its aircraft stands on the ground at the field (`grounded`, as the caller read it: onTheGroundAtStation, or as the
 * screens remember it since `groundedSinceMs`, core/airborneMemory.js: landedMemory, CN-65), it is neither cancelled
 * nor diverted, no runway time gone by says so already, and its planned time (plannedAt) was at most EARLY_LANDING_MS
 * ahead when its aircraft was first seen there (`groundedSinceMs`, else now). Its time is landedGroundAt, an estimate:
 * «Aterrizó 20:57 · ADS-B est.».
 */
export function landedOnTheGround(flight, { nowMs, grounded = false, groundedSinceMs = null } = {}) {
  if (grounded !== true || flight?.direction !== 'Arrival' || !finite(nowMs)) return false;
  if (CLOSED_PHASES.has(normalize(flight.phase))) return false;
  const given = instant(flight.actualAt);
  if (given !== null && given <= nowMs) return false;
  const planned = plannedAt(flight, nowMs);
  return planned !== null && planned - seenAt(groundedSinceMs, nowMs) <= EARLY_LANDING_MS;
}

// When an aircraft was first seen on the ground at the field: `groundedSinceMs` when it is not after now, else now.
const seenAt = (groundedSinceMs, nowMs) => (finite(groundedSinceMs) && groundedSinceMs <= nowMs ? groundedSinceMs : nowMs);

/**
 * The time of the landing of an arrival that landedOnTheGround reads as landed (CN-65, 2 December 2026, DL1916): its
 * planned time (plannedAt), never later than when its aircraft was first seen on the ground at the field
 * (`groundedSinceMs`, else `nowMs`). An aircraft already on the ground before its estimate landed before it: «Aterrizó
 * 15:14 · ADS-B est.» and «aterrizó hace 1 min», never «llega en 9 min». `null` without a planned time.
 */
export function landedGroundAt(flight, { nowMs, groundedSinceMs = null } = {}) {
  const planned = plannedAt(flight, nowMs);
  if (planned === null) return null;
  return finite(nowMs) ? Math.min(planned, seenAt(groundedSinceMs, nowMs)) : planned;
}
