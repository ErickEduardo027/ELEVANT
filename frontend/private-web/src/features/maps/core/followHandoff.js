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
 * - `flights`, `trafficFlights`: the map's flight rows, where a flight id is read (core/mapSelection.js: matchFlight) to
 *   its flightKey, as the rest of the map does; a demo flight is never handed over (the server plays it, no matcher).
 * - `aircraftOfFlight(flightKey)`: the motion store's, the id the flight's aircraft goes on under in the last read.
 * - `visited`: the selection keys this follow already handed over from; never one of them again (no loop).
 *
 * Answers `{ selection, item, flight }`: the selection to choose (`{ kind: 'aircraft', id: <hex> }` for other traffic,
 * `{ kind: 'flight', id: <flightKey> }` for another flight), the aircraft it names in `drawn`, and what the notice calls
 * the flight that lost it (its flight number, else the selection's id).
 */
export function followHandoff({
  selection, drawn, flights = null, trafficFlights = null, aircraftOfFlight = null, visited = null,
}) {
  if (selection?.kind !== 'flight' || selection.id == null || typeof aircraftOfFlight !== 'function') return null;
  const list = Array.isArray(drawn) ? drawn.filter(Boolean) : [];
  if (selectedAircraftId(list, selection) !== null) return null;
  const row = matchFlight(Array.isArray(flights) ? flights : [], selection.id)
    ?? matchFlight(Array.isArray(trafficFlights) ? trafficFlights : [], selection.id);
  if (row?.flightKey == null || row.isDemo === true) return null;
  const id = aircraftOfFlight(row.flightKey);
  if (typeof id !== 'string' || id === `f:${row.flightKey}`) return null;
  const item = list.find(entry => entry.id === id) ?? null;
  if (item === null) return null;
  let next = null;
  if (id.startsWith('h:') && filled(item.hex) !== null) next = { kind: 'aircraft', id: item.hex.trim().toLowerCase() };
  else if (id.startsWith('f:') && item.isDemo !== true) next = { kind: 'flight', id: id.slice(2) };
  if (next === null || next.id === '' || keyOf(next) === keyOf(selection) || visited?.has?.(keyOf(next))) return null;
  // The selection must name that very aircraft where the write draws it, or the follow would lose it again.
  if (selectedAircraftId(list, next) !== id) return null;
  return Object.freeze({ selection: Object.freeze(next), item, flight: filled(row.flightNumber) ?? String(selection.id) });
}

/** The key OccMap gives a selection (`kind:id`), or '' for none. */
export function followSelectionKey(selection) {
  return selection ? keyOf(selection) : '';
}
