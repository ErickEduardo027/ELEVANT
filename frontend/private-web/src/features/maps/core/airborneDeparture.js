// A departure whose aircraft the air picture shows live and in the air has left (PAN-02, note of 28 November 2026): the
// board, the pending list, the data block and Monitoreo say «En vuelo», never «Programado» nor «Debía salir … hace N
// min», even while the provider has not yet sent its runway time. Pure.

/**
 * How long before its planned time a departure may already be in the air and still count as departed. An aircraft in
 * the air much earlier than that is more likely the one still flying in for it (the inbound of the visit), not this
 * departure.
 */
export const DEPARTED_EARLY_MS = 30 * 60_000;

const CLOSED_PHASES = new Set(['cancelled', 'diverted']);
const normalize = value => String(value ?? '').replace(/[\s_-]+/g, '').toLowerCase();

function instant(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/**
 * Whether `flight` (a map flight, contracts 1.3, or a leg with the same times) is a departure that is in the air at
 * `nowMs`: its aircraft is live and airborne (`airborne`: `quality: 'live'`, `onGround: false`, as the caller read it),
 * it is neither cancelled nor diverted, and its planned time (its estimate, else its schedule) is at most
 * DEPARTED_EARLY_MS ahead of now. Without a planned time or a valid now nothing can tell it from its inbound: `false`.
 */
export function departedInTheAir(flight, { nowMs, airborne = false } = {}) {
  if (airborne !== true || flight?.direction !== 'Departure' || !Number.isFinite(nowMs)) return false;
  if (CLOSED_PHASES.has(normalize(flight.phase))) return false;
  const planned = instant(flight.estimatedAt) ?? instant(flight.scheduledAt);
  return planned !== null && planned - nowMs <= DEPARTED_EARLY_MS;
}
