// A departure whose aircraft the air picture shows live and in the air has left (PAN-02, note of 28 November 2026): the
// board, the pending list, the data block and Monitoreo say «En vuelo», never «Programado» nor «Debía salir … hace N
// min», even while the provider has not yet sent its runway time. Pure.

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

const CLOSED_PHASES = new Set(['cancelled', 'diverted']);
const normalize = value => String(value ?? '').replace(/[\s_-]+/g, '').toLowerCase();

function instant(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/**
 * Whether a live airborne aircraft shows that it is outbound (review of the note of 28 November 2026): the air picture
 * matched it by its callsign (`matchedBy: 'Callsign'`, a callsign of the flight it was given), or it climbs
 * (`vrateMs` above CLIMBING_MS). The matcher looks at the registration first, so a departure without its arrival among
 * the map flights is given the inbound aircraft still on its approach: matched by registration, sinking or level, that
 * aircraft says nothing of the departure. Pure.
 */
export function outboundEvidence({ matchedBy = null, vrateMs = null } = {}) {
  return matchedBy === 'Callsign' || (Number.isFinite(vrateMs) && vrateMs > CLIMBING_MS);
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
