import { isOpenAfterDeparture } from '../../operations/openAfterDeparture';
import { isInOperation } from '../../occ-ui/statusVocabulary';
import { awaitingDecision, classifyTurnarounds } from '../dashboardModel';
import {
  airborneFlightKeys, filterVisits, flightPhaseAt, groundedFlightKeys, groundedSinceOf, hasMilestone, shownTime,
} from './boardModel';

// The six figures of the day (contratos 2.5, design D.1): «Escalas», «En operación», «Llegan en 60 min», «Sin
// recursos», «Por revisar» and «Completadas». Pure, and no thresholds of its own: they only group and count what the
// reads answered. A figure whose read has not answered is `null`, which the tile shows as «—», never a zero nobody
// counted. `nowMs` is the server's time in milliseconds.

/** «Llegan en 60 min» counts the arrivals whose best time falls in this window from now. */
export const ARRIVING_WINDOW_MS = 60 * 60_000;

const NOT_COMING = new Set(['landed', 'arrived', 'cancelled', 'diverted']);
const normalize = value => String(value ?? '').toLowerCase();

// An arrival still to land whose best time falls in [now, now + 60 min], read as the board reads it (boardModel.js:
// flightPhaseAt and shownTime with the server's time, note of 28 November 2026): a landing time still ahead is the
// provider's prediction, so that arrival is still coming and counts; one whose aircraft is live in the air has not landed,
// and one whose aircraft stands on the ground at the field after its time has (note of 29 November 2026).
function arrivesWithin(flight, nowMs, airborneKeys, groundedKeys, groundedSince) {
  if (flight?.direction !== 'Arrival' || hasMilestone(flight, 'BLOCK_ON')) return false;
  const airborne = airborneKeys.has(flight.flightKey);
  const grounded = groundedKeys.has(flight.flightKey);
  const groundedSinceMs = groundedSince.get(flight.flightKey) ?? null;
  if (NOT_COMING.has(normalize(flightPhaseAt(flight, { nowMs, airborne, grounded, groundedSinceMs })))) return false;
  const time = shownTime(flight, { nowMs, airborne, grounded, groundedSinceMs });
  return time !== null && time.kind !== 'actual' && time.at >= nowMs && time.at <= nowMs + ARRIVING_WINDOW_MS;
}

/**
 * The figures from the console's reads: `planning` (useConsoleData's `planning.data`, its `turnarounds` as the API
 * sends them), `reviewQueue` (its `operations` and `hasMore`), `flights` (the map flights' rows, or their model with
 * `flights`), `visits` (the board's «Escalas», boardModel.js: buildBoard over the same planning snapshot, once the
 * map flights answered) and `aircraft` (the air picture's aircraft the board reads, buildBoard). Returns
 * `{ turnarounds, inOperation, openAfterDeparture, arriving60, needsResources, toReview, toReviewIsLowerBound,
 * completed }`:
 * - `turnarounds`, `needsResources` (open turnarounds without a stand or an agent) and `completed` from the planning
 *   snapshot, through the old dashboard's classifyTurnarounds; with `visits`, `needsResources` counts the visits that
 *   «Escalas» files under «Sin recursos» (filterVisits), whose stand is the one the map flights give a visit they hold,
 *   so the figure and the filter say the same while the snapshot waits for its next read;
 * - `inOperation` counts the turnarounds isInOperation reads as in operation: the turnaround InProgress, or its
 *   operation InProgress or Returned (a demo flight's turnaround stays Confirmed while the agent works);
 * - `openAfterDeparture` (N30): how many of those `inOperation` counts have a visit whose operation is still open more
 *   than an hour after its aircraft left (operations/openAfterDeparture.js, the rule of «Pendientes de la jornada»).
 *   They stay in `inOperation` (D-N30), which says so beside its figure. `null` until the board has its visits and the
 *   server's time is known;
 * - `arriving60`: the map's arrivals not landed yet whose best time is in the next 60 minutes, a time window: the rows
 *   the board shows, «Por importar» included, an arrival whose landing time is still ahead included (it is an
 *   estimate), one whose aircraft `aircraft` shows live in the air never as landed (boardModel.js: flightPhaseAt);
 * - `toReview`: the queue's operations awaiting a decision, with `toReviewIsLowerBound` when the queue has more than it
 *   answered (at most 100 operations).
 */
export function buildFigures({ planning = null, reviewQueue = null, flights = null, visits = null, aircraft = null,
  nowMs } = {}) {
  const turnarounds = Array.isArray(planning?.turnarounds) ? planning.turnarounds : null;
  const groups = turnarounds === null ? null : classifyTurnarounds(turnarounds);
  const operations = Array.isArray(reviewQueue?.operations) ? reviewQueue.operations : null;
  let rows = null;
  if (Array.isArray(flights)) rows = flights;
  else if (Array.isArray(flights?.flights)) rows = flights.flights;
  let needsResources = null;
  if (groups !== null) {
    needsResources = Array.isArray(visits) ? filterVisits(visits, 'needsResources').length : groups.needsResources.length;
  }
  const working = turnarounds === null ? null : turnarounds.filter(item => isInOperation(item));
  const airborne = airborneFlightKeys(aircraft);
  const grounded = groundedFlightKeys(aircraft);
  const groundedSince = groundedSinceOf(aircraft);
  let openAfterDeparture = null;
  if (working !== null && Array.isArray(visits) && Number.isFinite(nowMs)) {
    const ids = new Set(working.map(item => item.id));
    openAfterDeparture = visits.filter(visit => ids.has(visit?.turnaroundId)
      && isOpenAfterDeparture(visit.operationStatus, visit.departedAt, nowMs)).length;
  }
  return Object.freeze({
    turnarounds: groups === null ? null : groups.all.length,
    inOperation: working === null ? null : working.length,
    openAfterDeparture,
    arriving60: rows === null || !Number.isFinite(nowMs) ? null
      : rows.filter(item => arrivesWithin(item, nowMs, airborne, grounded, groundedSince)).length,
    needsResources,
    toReview: operations === null ? null : awaitingDecision(operations).length,
    toReviewIsLowerBound: operations !== null && reviewQueue.hasMore === true,
    completed: groups === null ? null : groups.completed.length,
  });
}
