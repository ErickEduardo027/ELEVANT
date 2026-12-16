import { PUJ_COORDINATES } from '../flight-monitoring/flightMonitoringMappers';
import { createTranslator } from '../../i18n/languageStore';
import { normalizeStandCode } from '../../services/standCodes';
import { positionsMapMessages } from './positionsMapMessages';

const spanish = createTranslator(positionsMapMessages, 'es');

export { PUJ_COORDINATES };

export const TERMINAL_FILTERS = [
  { id: 'all', label: 'Todas' },
  { id: 'A', label: 'Terminal A' },
  { id: 'B', label: 'Terminal B' },
  { id: 'FBO', label: 'FBO' },
];

export const TERMINAL_LABELS = {
  A: 'Terminal A',
  B: 'Terminal B',
  FBO: 'FBO / Aviación local',
};

export function matchesTerminalFilter(position, terminalFilter) {
  return terminalFilter === 'all' || position.terminal === terminalFilter;
}

export function matchesPositionSearch(position, query) {
  if (!query) return true;
  const haystack = `${position.id} ${position.flightNumber ?? ''} ${position.aircraftRegistration ?? ''}`.toLowerCase();
  return haystack.includes(query.trim().toLowerCase());
}

export function findPositionByQuery(positions, query) {
  const normalized = query.trim().toUpperCase();
  if (!normalized) return null;
  return (
    positions.find(position => position.id === normalized) ??
    positions.find(position => position.flightNumber?.toUpperCase() === normalized) ??
    positions.find(position => position.aircraftRegistration?.toUpperCase() === normalized) ??
    null
  );
}

// A flight number, callsign or registration as typed or as received: upper case, without spaces nor hyphens, so
// «n-2038j» finds N2038J and «b6 174» finds B6174.
const compactId = value => String(value ?? '').toUpperCase().replace(/[\s-]+/g, '');

/**
 * The aircraft of the map's air picture a search names (QA of 2026-11-28, POS-04): by its flight number, its callsign
 * or its registration, in that order. An aircraft drawn hidden in a stand someone owns is not one the map shows.
 * `null` when none matches.
 */
export function findAircraftByQuery(aircraft, query) {
  const wanted = compactId(query);
  if (wanted === '' || !Array.isArray(aircraft)) return null;
  const shown = aircraft.filter(item => item != null && item.hiddenInStand !== true);
  for (const field of ['flightNumber', 'callsign', 'registration']) {
    const found = shown.find(item => compactId(item[field]) === wanted);
    if (found) return found;
  }
  return null;
}

/** What selecting an aircraft the search found is (useMapSelection): its flight when it is AVIAM's, else its address. */
export function trafficSelectionOfAircraft(aircraft) {
  if (aircraft?.kind === 'aviam' && aircraft.flightKey) return { kind: 'flight', id: String(aircraft.flightKey) };
  return aircraft?.hex ? { kind: 'aircraft', id: String(aircraft.hex) } : null;
}

export function computePositionsSummary(positions) {
  return positions.reduce(
    (summary, position) => {
      summary.total += 1;
      summary[position.status] = (summary[position.status] ?? 0) + 1;
      return summary;
    },
    { total: 0, planned: 0, unverified: 0, available: 0, occupied: 0, disabled: 0, releasing: 0 }
  );
}

// Deriva el texto explicativo de una posición inhabilitada por configuración combinada
// exclusivamente a partir del modelo de datos (combinedConfiguration/linkedPositionId) — nunca
// inventa la relación en el cliente.
export function getCombinedConfigExplanation(position, t = spanish) {
  if (position.status !== 'disabled' || !position.combinedConfiguration) return null;
  return {
    reason: t('combined.reason', { configuration: position.combinedConfiguration }),
    relation: position.linkedPositionId
      ? t('combined.relationLinked', { linked: position.linkedPositionId, position: position.id })
      : t('combined.relation', { position: position.id }),
  };
}

export function buildDisabledToast(position, t = spanish) {
  return {
    title: t('toast.disabledTitle', { position: position.id }),
    description: position.combinedConfiguration
      ? t('combined.reason', { configuration: position.combinedConfiguration })
      : t('toast.disabledFallback'),
  };
}

function plannedTurnaroundSummary(turnaround) {
  return {
    id: turnaround.id,
    operationCode: turnaround.operationCode,
    status: turnaround.status,
    airline: turnaround.airline?.name ?? null,
    arrivalFlight: turnaround.arrival?.flightNumber ?? null,
    departureFlight: turnaround.departure?.flightNumber ?? null,
    agents: (turnaround.agents ?? []).map(agent => agent.displayName).filter(Boolean),
  };
}

// A reference row marked `retired: true` (B33 in positionsData.js, ADR-0041) stays in the data as history: no map
// draws it from the reference, so the map draws the stands the API's Punta Cana catalogue creates.
function drawnReferences(rampPositions) {
  return rampPositions.filter(coords => !coords.retired);
}

// Convierte las escalas planificadas de PUJ en el catálogo de posiciones del
// mapa. Varias escalas pueden compartir posición en el mismo día: todas se
// conservan en `plannedTurnarounds` y los campos sueltos describen la primera,
// por compatibilidad con el detalle existente. `planned` significa asignación
// planificada, nunca ocupación física verificada.
export function mapTurnaroundsToRampPositions(rampPositions, turnarounds = [], nowIso = new Date().toISOString()) {
  const plannedByStand = new Map();
  for (const turnaround of turnarounds) {
    const code = turnaround.stand?.code?.toUpperCase();
    if (!code) continue;
    if (!plannedByStand.has(code)) plannedByStand.set(code, []);
    plannedByStand.get(code).push(turnaround);
  }
  return drawnReferences(rampPositions).map(coords => {
    const planned = plannedByStand.get(coords.id) ?? [];
    const first = planned[0];
    return {
      id: coords.id, terminal: coords.terminal,
      latitude: coords.lat, longitude: coords.lon,
      status: first ? 'planned' : 'unverified',
      flightId: first?.arrival?.id ?? first?.departure?.id ?? null,
      flightNumber: first?.arrival?.flightNumber ?? first?.departure?.flightNumber ?? null,
      airline: first?.airline?.name ?? null,
      aircraftRegistration: first?.aircraft?.registration ?? null,
      aircraftType: first?.aircraft?.model ?? null,
      assignedAgent: first?.agents?.[0]?.displayName ?? null,
      plannedTurnarounds: planned.map(plannedTurnaroundSummary),
      estimatedReleaseTime: null,
      updatedAt: nowIso,
      combinedConfiguration: null,
      linkedPositionId: null,
    };
  });
}

/**
 * Stand codes in the database pad the number (A01); the map uses A1. The rule is the one the API applies
 * (ADR-0041): this name stays for the map's callers.
 */
export const mapStandCode = normalizeStandCode;

/**
 * The coverage windows of a board stand (N26), `{ date, windows: [{ agentName, startsAt, endsAt, isReinforcement }] }`
 * with the board's operation date, as copies; `null` when the board brought none (a read that did not ask for them, an
 * older API, or a map position without a stand row): unknown, never empty.
 */
function coverageOf(stand, board) {
  if (!Array.isArray(stand?.coverage)) return null;
  return {
    date: board?.operationDate ?? null,
    windows: stand.coverage.map(window => ({
      agentName: window?.agentName, startsAt: window?.startsAt, endsAt: window?.endsAt,
      isReinforcement: window?.isReinforcement === true,
    })),
  };
}

function occupancyTurnaround(item) {
  return {
    id: item.turnaroundId, operationCode: item.operationCode, status: item.status, airline: item.airlineName,
    arrivalFlight: item.arrivalFlightNumber, departureFlight: item.departureFlightNumber,
    aircraftRegistration: item.aircraftRegistration, arrivalScheduledAt: item.arrivalScheduledAt,
    arrivedAt: item.arrivedAt, departureScheduledAt: item.departureScheduledAt,
    // Hallazgo 2: the agents assigned to the turnaround (a board read with includeAgents), empty from an older API.
    agents: (Array.isArray(item.agents) ? item.agents : []).map(agent => agent?.displayName).filter(Boolean),
  };
}

/**
 * The stands of the positions board (`board`, getOccPositions) over a list of reference stands. Real occupancy
 * (teacher review, Phase 7): `occupied` means the aircraft arrived and is parked, `planned` an assignment whose
 * aircraft has not arrived, `available` a registered free stand and `unverified` a map position with no stand
 * registered for the station.
 *
 * `rampPositions` are the references, `[{ id, terminal, lat, lon, retired? }]`: `layoutStandReferences(layout)` of
 * the airport layout (maps/airport/layoutIndex.js), or the short list of positionsData.js, which gives the same
 * positions. A retired reference is never drawn from the reference; a stand OCC placed is (ADR-0027).
 *
 * Each position keeps the board's own stand fields for the maps (PR M4): `coveredBy` (a copy of the board's list;
 * `null` without a stand row, unknown rather than empty), `maxAircraftSize`, `standType`, `isRemote` and the raw
 * `cancelledBy` code, next to its normalized `linkedPositionId`. N26: `coverage`, the coverage windows of the board's
 * date when the read asked for them (coverageOf), from which the maps read who covers the stand now
 * (maps/stands/standModel.js).
 */
export function mapOccupancyToRampPositions(rampPositions, board, nowIso = new Date().toISOString()) {
  const byCode = new Map((board?.positions ?? []).map(position => [mapStandCode(position.code), position]));
  const references = drawnReferences(rampPositions);
  const referenceCodes = new Set(references.map(coords => coords.id));
  // Stands OCC placed on the map that the internal reference does not draw (ADR-0027), a retired code included.
  const placedOnly = (board?.positions ?? [])
    .filter(stand => stand.latitude != null && stand.longitude != null && !referenceCodes.has(mapStandCode(stand.code)))
    .map(stand => ({ id: mapStandCode(stand.code), terminal: stand.terminalCode ?? null, lat: stand.latitude, lon: stand.longitude }));
  return [...references, ...placedOnly].map(reference => {
    const stand = byCode.get(reference.id);
    // Coordinates saved by OCC replace the unverified internal reference.
    const located = stand?.latitude != null && stand?.longitude != null;
    const coords = located ? { ...reference, lat: stand.latitude, lon: stand.longitude } : reference;
    const parked = stand?.turnarounds ?? [];
    const current = parked.find(item => item.arrivedAt) ?? parked[0];
    return {
      id: coords.id, terminal: coords.terminal, latitude: coords.lat, longitude: coords.lon,
      standId: stand?.standId ?? null,
      locationSource: located ? 'occ' : 'reference',
      // A free stand cancelled by an occupied combined stand (ADR-0030) is shown disabled, as an alert to OCC.
      status: !stand ? 'unverified' : stand.cancelledBy && stand.status === 'available' ? 'disabled' : stand.status,
      // Monitoring is keyed by flight leg, which the occupancy board does not carry.
      flightId: null,
      flightNumber: current?.arrivalFlightNumber ?? current?.departureFlightNumber ?? null,
      airline: current?.airlineName ?? null,
      aircraftRegistration: current?.aircraftRegistration ?? null,
      aircraftType: null,
      // A demo flight the superadministrator triggered (ADR-0041): the drawer labels it «Demo».
      isDemo: current?.isDemo === true,
      assignedAgent: stand?.coveredBy?.length ? stand.coveredBy.join(', ') : null,
      coveredBy: Array.isArray(stand?.coveredBy) ? [...stand.coveredBy] : null,
      coverage: coverageOf(stand, board),
      maxAircraftSize: stand?.maxAircraftSize ?? null,
      standType: stand?.standType ?? null,
      isRemote: stand?.isRemote ?? false,
      hasBoardingBridge: stand?.hasBoardingBridge ?? false,
      // ADR-0045: the names of the permits the stand requires (absent: none or an older server).
      requiredPermits: Array.isArray(stand?.requiredPermits) ? [...stand.requiredPermits] : [],
      narrowbodyOnly: stand?.narrowbodyOnly ?? false,
      arrivedAt: current?.arrivedAt ?? null,
      turnarounds: parked,
      plannedTurnarounds: parked.map(occupancyTurnaround),
      estimatedReleaseTime: current?.departureScheduledAt ?? null,
      updatedAt: board?.asOf ?? nowIso,
      combinedConfiguration: stand?.cancelledBy ?? null,
      linkedPositionId: stand?.cancelledBy ? mapStandCode(stand.cancelledBy) : null,
      cancelledBy: stand?.cancelledBy ?? null,
    };
  });
}
