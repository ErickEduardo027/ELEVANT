import { selectedAircraftId } from '../traffic/trafficFeatures';
import { matchFlight } from './mapSelection';

// D11 (11 December 2026): «Seguir» and «Seguir en 3D» go on with the aircraft when the flight they follow loses it.
//
// Since PR #279 an ELEVANT flight that already happened (its `actualAt` set) and whose aircraft the server's matcher no
// longer gives it (an arrival out of its two-hour window while its aircraft taxis out, a tail swap, a matcher that
// flaps) is not drawn any more when that aircraft goes on in the picture under another id: as other traffic
// (`h:<hex>`) or as the next flight of another visit (`f:<flightKey>`) (traffic/motionStore.js: goesOnElsewhere). The
// selection of the flight then names nothing the map draws, and the camera stood still on it. The motion store knows
// the id its aircraft goes on under (aircraftOfFlight); OccMap hands the selection over to it, once, and keeps
// following without a new camera. Pure: OccMap decides at a write and calls the page out of the frame path.

const keyOf = selection => `${selection.kind}:${selection.id}`;
const filled = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/**
 * The selection a followed flight hands over to, or `null`.
 *
 * - `selection`: what the map follows (`{ kind, id }`); only a flight's (`kind` 'flight') is handed over: an aircraft's
 *   (its ADS-B address) still names its aircraft as another flight or as other traffic.
 * - `drawn`: the aircraft the write draws (a selection that names one of them is followed as it is).
 * - `flights`, `trafficFlights`: the page's rows and the situation's map flights, where a flight id (its flightKey, its
 *   leg…) is read (core/mapSelection.js: matchFlight) to its flightKey, the map flights first. 11 December 2026 (review
 *   of D11): Monitoreo de vuelos hands the map its own rows (a leg id, no flightKey) for the flights the traffic no
 *   longer draws, exactly the followed one here: a row without a flightKey no longer hides the map flight's. A demo
 *   flight, in either list, is never handed over (the server plays it, no matcher).
 * - `aircraftOfFlight(flightKey)`: the motion store's, the id the flight's aircraft goes on under in the last read.
 *
 * Answers `{ selection, item, toId, fromId, flight }`: the selection to choose (`{ kind: 'aircraft', id: <hex> }` for
 * other traffic, `{ kind: 'flight', id: <flightKey> }` for another flight), the aircraft it names in `drawn` and its id,
 * the id the followed flight was drawn under (`f:<flightKey>`), and what the notice calls the flight that lost it (its
 * flight number, else the selection's id). A flight the follow left a moment ago may be handed back to: a matcher that
 * flaps gives the aircraft back to it, and only that selection then names it (OccMap says so once per pair).
 */
export function followHandoff({ selection, drawn, flights = null, trafficFlights = null, aircraftOfFlight = null }) {
  if (selection?.kind !== 'flight' || selection.id == null || typeof aircraftOfFlight !== 'function') return null;
  const list = Array.isArray(drawn) ? drawn.filter(Boolean) : [];
  if (selectedAircraftId(list, selection) !== null) return null;
  const rows = [trafficFlights, flights]
    .map(source => matchFlight(Array.isArray(source) ? source : [], selection.id))
    .filter(Boolean);
  const row = rows.find(found => found.flightKey != null) ?? null;
  if (row === null || rows.some(found => found.isDemo === true)) return null;
  const id = aircraftOfFlight(row.flightKey);
  const fromId = `f:${row.flightKey}`;
  if (typeof id !== 'string' || id === fromId) return null;
  const item = list.find(entry => entry.id === id) ?? null;
  if (item === null) return null;
  let next = null;
  if (id.startsWith('h:') && filled(item.hex) !== null) next = { kind: 'aircraft', id: item.hex.trim().toLowerCase() };
  else if (id.startsWith('f:') && item.isDemo !== true) next = { kind: 'flight', id: id.slice(2) };
  if (next === null || next.id === '' || keyOf(next) === keyOf(selection)) return null;
  // The selection must name that very aircraft where the write draws it, or the follow would lose it again.
  if (selectedAircraftId(list, next) !== id) return null;
  const flight = rows.map(found => filled(found.flightNumber)).find(Boolean) ?? String(selection.id);
  return Object.freeze({ selection: Object.freeze(next), item, toId: id, fromId, flight });
}

/**
 * Whether the page's `selection` took a handoff (`{ to, toId }`): the selection handed over (`to`, its key) or one
 * that names the same aircraft where `drawn` draws it. A page may write it under its own id: Monitoreo de vuelos
 * chooses the next flight by its leg (flight-monitoring/components/FlightMap.jsx: handleSelect), not by its flightKey.
 */
export function handoffLanded(handoff, selection, drawn) {
  if (!handoff || !selection) return false;
  if (keyOf(selection) === handoff.to) return true;
  return handoff.toId != null && selectedAircraftId(Array.isArray(drawn) ? drawn : [], selection) === handoff.toId;
}

/** The key OccMap gives a selection (`kind:id`), or '' for none. */
export function followSelectionKey(selection) {
  return selection ? keyOf(selection) : '';
}
