import { createTranslator } from '../../i18n/languageStore';
import { planningMessages } from './planningMessages';

function copyAirport(airport) {
  return airport ? { ...airport } : null;
}

function copyFlightLeg(leg) {
  if (!leg) return null;

  return {
    ...leg,
    origin: copyAirport(leg.origin),
    destination: copyAirport(leg.destination),
  };
}

function copyStand(stand) {
  if (!stand) return null;

  return {
    ...stand,
    terminal: stand.terminal ? { ...stand.terminal } : null,
  };
}

function selectTimelineTime(turnaround, arrival, departure) {
  if (turnaround.operation?.plannedStartAt) {
    return {
      timelineTime: turnaround.operation.plannedStartAt,
      timelineTimeSource: 'operation.plannedStartAt',
    };
  }

  if (arrival?.scheduledAt) {
    return {
      timelineTime: arrival.scheduledAt,
      timelineTimeSource: 'arrival.scheduledAt',
    };
  }

  if (departure?.scheduledAt) {
    return {
      timelineTime: departure.scheduledAt,
      timelineTimeSource: 'departure.scheduledAt',
    };
  }

  return { timelineTime: null, timelineTimeSource: null };
}

function uniqueText(values) {
  return [...new Set(values.filter(value => typeof value === 'string' && value.length > 0))];
}

function mapTurnaround(turnaround, station) {
  const airline = { ...turnaround.airline };
  const aircraft = turnaround.aircraft ? { ...turnaround.aircraft } : null;
  const stand = copyStand(turnaround.stand);
  const arrival = copyFlightLeg(turnaround.arrival);
  const departure = copyFlightLeg(turnaround.departure);
  const operation = turnaround.operation ? { ...turnaround.operation } : null;
  const assignedAgents = turnaround.agents.map(agent => ({ ...agent }));
  const assignedEquipment = turnaround.equipment.map(equipment => ({ ...equipment }));
  const assignedServices = turnaround.services.map(service => ({ ...service }));
  const { timelineTime, timelineTimeSource } = selectTimelineTime(turnaround, arrival, departure);
  const flightNumbers = uniqueText([arrival?.flightNumber, departure?.flightNumber]);
  const resourceState = {
    standAssigned: stand !== null,
    agentsAssigned: assignedAgents.length > 0,
    equipmentAssigned: assignedEquipment.length > 0,
    servicesPlanned: assignedServices.length > 0,
  };

  return {
    id: turnaround.id,
    turnaroundId: turnaround.id,
    operationCode: turnaround.operationCode,
    operationDate: turnaround.operationDate,
    status: turnaround.status,
    // A demo flight the superadministrator triggered (ADR-0041); the server sends the mark only when true.
    isDemo: turnaround.isDemo === true,
    operationStatus: operation?.status ?? null,
    station: { ...station },
    airline,
    airlineIata: airline.iataCode,
    airlineName: airline.name,
    aircraft,
    aircraftType: aircraft?.icaoCode ?? null,
    stand,
    position: stand?.code ?? null,
    terminal: stand?.terminal ?? null,
    terminalCode: stand?.terminal?.code ?? null,
    arrival,
    departure,
    operation,
    timelineTime,
    timelineTimeSource,
    scheduledTime: timelineTime,
    flightNumber: flightNumbers.join(' / ') || null,
    origin: arrival?.origin?.iataCode ?? departure?.origin?.iataCode ?? null,
    destination: departure?.destination?.iataCode ?? arrival?.destination?.iataCode ?? null,
    assignedAgents,
    assignedEquipment,
    assignedServices,
    agents: assignedAgents.map(agent => agent.displayName),
    equipment: assignedEquipment.map(equipment => equipment.assetCode),
    services: assignedServices.map(service => service.name),
    resourceState,
    hasAssignmentGap: !resourceState.standAssigned || !resourceState.agentsAssigned,
  };
}

export function mapOccPlanningSnapshot(snapshot) {
  const station = { ...snapshot.station };

  return {
    station,
    date: snapshot.date,
    flights: snapshot.turnarounds.map(turnaround => mapTurnaround(turnaround, station)),
  };
}

/** A cancelled, diverted or completed flight keeps its history on the board but is no longer operated (3-A). */
const CLOSED_TURNAROUNDS = new Set(['cancelled', 'diverted', 'completed']);

export function isPendingAssignment(flight) {
  // Its stand and agents were released on purpose: it never waits for an assignment.
  if (CLOSED_TURNAROUNDS.has(String(flight?.status).toLowerCase())) return false;
  if (flight.resourceState) {
    return !flight.resourceState.standAssigned || !flight.resourceState.agentsAssigned;
  }

  const hasStand = Boolean(flight.stand ?? flight.position);
  const agents = flight.assignedAgents ?? flight.agents;
  return !hasStand || !Array.isArray(agents) || agents.length === 0;
}

/**
 * The operation takes its first agent (or another after a release) while it is still Planned. A recorded arrival
 * (turnaround InProgress) only means the aircraft is on blocks (3-C); the server applies the same rule.
 */
export function isInitialAssignmentCandidate(flight) {
  const turnaroundStatus = String(flight?.status).toLowerCase();
  const plannedStart = validTimestamp(flight?.operation?.plannedStartAt);
  const plannedEnd = validTimestamp(flight?.operation?.plannedEndAt);

  return (
    (turnaroundStatus === 'scheduled' || turnaroundStatus === 'confirmed' || turnaroundStatus === 'inprogress') &&
    String(flight?.operationStatus).toLowerCase() === 'planned' &&
    (flight?.assignedAgents?.length ?? 0) === 0 &&
    plannedStart !== null &&
    plannedEnd !== null &&
    plannedStart < plannedEnd
  );
}

/**
 * Whether the board offers «Editar vuelo», «Cancelar vuelo» and «Marcar desviado» (3-A): an open flight whose operation
 * has not started. The dialog reads the server's `allowedActions` before sending anything.
 */
export function isTurnaroundChangeCandidate(flight) {
  const turnaroundStatus = String(flight?.status).toLowerCase();
  const operationStatus = flight?.operationStatus == null ? 'planned' : String(flight.operationStatus).toLowerCase();
  return ['scheduled', 'confirmed', 'inprogress'].includes(turnaroundStatus) &&
    (operationStatus === 'planned' || operationStatus === 'assigned');
}

function validTimestamp(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function hasEstimatedDelay(flight) {
  if (String(flight.status).toLowerCase() === 'delayed') return true;

  return [flight.arrival, flight.departure].some(leg => {
    const scheduledAt = validTimestamp(leg?.scheduledAt);
    const observedAt = validTimestamp(leg?.actualAt ?? leg?.estimatedAt);
    return scheduledAt !== null && observedAt !== null && observedAt > scheduledAt;
  });
}

export function computeKpis(flights) {
  const assignedPositions = new Set(
    flights.map(flight => flight.stand?.code ?? flight.position).filter(Boolean)
  );
  const flightLegs = flights.reduce(
    (count, flight) => count + Number(Boolean(flight.arrival)) + Number(Boolean(flight.departure)),
    0
  );

  return {
    turnarounds: flights.length,
    flightLegs,
    pendingAssignment: flights.filter(isPendingAssignment).length,
    positionsAssigned: assignedPositions.size,
    conflicts: null,
    conflictsAvailable: false,
  };
}

export function extractDateFromIso(iso) {
  if (typeof iso !== 'string') return '';
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function hourLabel(iso, timeZone, t) {
  if (typeof iso !== 'string' || Number.isNaN(Date.parse(iso))) return t('time.none');

  try {
    const hour = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      hour12: false,
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date(iso));
    return `${hour}:00`;
  } catch {
    return t('time.none');
  }
}

function compareTimelineTime(left, right) {
  const leftTime = left.timelineTime ?? left.scheduledTime;
  const rightTime = right.timelineTime ?? right.scheduledTime;
  if (!leftTime && !rightTime) return 0;
  if (!leftTime) return 1;
  if (!rightTime) return -1;
  return leftTime.localeCompare(rightTime);
}

export function groupFlightsByHour(flights, timeZone, language = 'es') {
  const t = createTranslator(planningMessages, language);
  const sorted = [...flights].sort(compareTimelineTime);
  const groups = [];

  for (const flight of sorted) {
    const label = hourLabel(flight.timelineTime ?? flight.scheduledTime, timeZone, t);
    const currentGroup = groups[groups.length - 1];
    if (currentGroup && currentGroup.hourLabel === label) {
      currentGroup.flights.push(flight);
    } else {
      groups.push({ hourLabel: label, flights: [flight] });
    }
  }

  return groups;
}

export function formatCountdown(scheduledIso, nowIso, language = 'es') {
  const t = createTranslator(planningMessages, language);
  const scheduled = validTimestamp(scheduledIso);
  const now = validTimestamp(nowIso);
  if (scheduled === null || now === null) return t('time.none');

  const diffMinutes = Math.round((scheduled - now) / 60000);
  if (diffMinutes === 0) return t('time.now');
  const absoluteMinutes = Math.abs(diffMinutes);
  const direction = diffMinutes > 0 ? 'time.in' : 'time.ago';

  if (absoluteMinutes < 60) return t(direction, { value: `${absoluteMinutes} min` });
  if (absoluteMinutes < 1440) return t(direction, { value: `${Math.round(absoluteMinutes / 60)} h` });

  const days = Math.round(absoluteMinutes / 1440);
  return t(direction, { value: `${days} ${t(days === 1 ? 'time.day' : 'time.days')}` });
}

function uniqueSorted(values) {
  return [...new Set(values.filter(value => typeof value === 'string' && value.length > 0))].sort();
}

export function getFilterOptions(flights) {
  return {
    airlines: uniqueSorted(flights.map(flight => flight.airline?.iataCode ?? flight.airlineIata)),
    statuses: uniqueSorted(flights.map(flight => flight.status)),
    aircraftTypes: uniqueSorted(flights.map(flight => flight.aircraft?.icaoCode ?? flight.aircraftType)),
    positions: uniqueSorted(flights.map(flight => flight.stand?.code ?? flight.position)),
    terminals: uniqueSorted(flights.map(flight => flight.terminal?.code ?? flight.terminalCode)),
    agents: uniqueSorted(
      flights.flatMap(flight =>
        flight.assignedAgents?.map(agent => agent.displayName) ?? flight.agents ?? []
      )
    ),
  };
}

/**
 * The words of each reason an agent is not eligible or unfit: `required_permit_missing` names the permits the stand
 * requires that the agent lacks (ADR-0045, «Le falta: …») when the answer carries them.
 *
 * @param {string[]} reasons @param {string[] | undefined} missingPermits
 * @param {(reason: string) => string} label the screen's word for a reason
 * @param {(names: string) => string} missingLabel «Le falta: {names}»
 */
export function reasonTexts(reasons, missingPermits, label, missingLabel) {
  return (reasons ?? []).map(reason => (reason === 'required_permit_missing' && missingPermits?.length
    ? missingLabel(missingPermits.join(', ')) : label(reason)));
}

/**
 * The order of the reasons in the server's eligibility policy (OccAgentEligibilityPolicy): an agent's main reason is the
 * first of its reasons in this order (CN-62/63).
 */
export const ELIGIBILITY_POLICY_ORDER = Object.freeze([
  'agent_inactive', 'mobile_account_unavailable', 'station_scope_missing', 'terminal_scope_missing',
  'operational_position_unavailable', 'qualification_not_current', 'airport_id_not_current',
  'ramp_driver_license_not_current', 'required_permit_missing', 'shift_not_compatible', 'approved_absence',
  'mentor_required', 'assignment_conflict',
]);

// The summary's groups: the qualification, airport id, ramp licence and permit reasons read as «sin habilitación
// vigente»; the account and scope reasons as one group. No new field from the API.
const REASON_GROUPS = Object.freeze({
  agent_inactive: 'inactive',
  mobile_account_unavailable: 'scope',
  station_scope_missing: 'scope',
  terminal_scope_missing: 'scope',
  operational_position_unavailable: 'scope',
  qualification_not_current: 'qualification',
  airport_id_not_current: 'qualification',
  ramp_driver_license_not_current: 'qualification',
  required_permit_missing: 'qualification',
  shift_not_compatible: 'shift',
  approved_absence: 'absence',
  mentor_required: 'mentor',
  assignment_conflict: 'conflict',
});
const GROUP_ORDER = Object.freeze(['inactive', 'scope', 'qualification', 'shift', 'absence', 'mentor', 'conflict',
  'unknown']);

const policyIndex = reason => {
  const index = ELIGIBILITY_POLICY_ORDER.indexOf(reason);
  return index === -1 ? ELIGIBILITY_POLICY_ORDER.length : index;
};

/** An agent's reasons in the policy's order; unknown reasons go last. */
export function orderedReasons(reasons) {
  return [...(reasons ?? [])].sort((left, right) => policyIndex(left) - policyIndex(right));
}

/** The summary group of an agent's main reason (its first reason in the policy's order), `unknown` without one. */
export function primaryReasonGroup(reasons) {
  const [first] = orderedReasons(reasons);
  return REASON_GROUPS[first] ?? 'unknown';
}

/**
 * «N elegibles · M no elegibles: …» (CN-62/63): each agent who is not eligible counts once, under the group of its main
 * reason; the groups follow the policy's order.
 *
 * @returns {{ eligible: number, ineligible: number, groups: { group: string, count: number }[] }}
 */
export function eligibilitySummary(agents) {
  const list = agents ?? [];
  const counts = new Map();
  let eligible = 0;
  for (const agent of list) {
    if (agent.eligible === true) { eligible += 1; continue; }
    const group = primaryReasonGroup(agent.eligibilityReasons);
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  const groups = GROUP_ORDER.filter(group => counts.has(group)).map(group => ({ group, count: counts.get(group) }));
  return { eligible, ineligible: list.length - eligible, groups };
}

/**
 * «Programar turno» suits an agent whose only reason is the shift: the server programs a shift only when it makes the
 * agent eligible (ADR-0026), so an agent with another reason first needs that reason solved.
 */
export function isShiftCandidate(agent) {
  return agent?.eligible === false && agent.eligibilityReasons?.length === 1 &&
    agent.eligibilityReasons[0] === 'shift_not_compatible';
}

/** Whether the shift form can show for this flight: a planned operation at a stand with a terminal (ADR-0026). */
export function isShiftPanelAvailable(flight, optionsState) {
  return Boolean(flight && flight.operation?.status === 'Planned' && flight.stand?.terminal &&
    optionsState?.status === 'success');
}

const HR_ACTIONS = Object.freeze({
  agent_inactive: 'hrInactive',
  mobile_account_unavailable: 'hrScope',
  station_scope_missing: 'hrScope',
  terminal_scope_missing: 'hrScope',
  operational_position_unavailable: 'hrScope',
  qualification_not_current: 'hrQualification',
  airport_id_not_current: 'hrQualification',
  ramp_driver_license_not_current: 'hrQualification',
  required_permit_missing: 'hrQualification',
  approved_absence: 'hrAbsence',
});

/**
 * What OCC can do about an agent who is not eligible, in the policy's order and without repeats: `scheduleShift`
 * («Programar turno»), `mentor` (Cobertura de posiciones), `conflict`, or a Gestión Humana instruction (`hr…`): OCC
 * cannot open Gestión Humana.
 */
export function ineligibleActions(agent) {
  if (isShiftCandidate(agent)) return ['scheduleShift'];
  const actions = [];
  for (const reason of orderedReasons(agent?.eligibilityReasons)) {
    const action = HR_ACTIONS[reason] ?? (reason === 'mentor_required' ? 'mentor'
      : reason === 'assignment_conflict' ? 'conflict' : null);
    if (action && !actions.includes(action)) actions.push(action);
  }
  return actions;
}

/**
 * The flights with the planning board's marks (2-N25): each assigned agent whose assignment is unfit gets its
 * `unfitReasons`, and the flight counts them in `unfitAgentCount`. Fit flights keep their identity.
 */
export function withAssignmentReadiness(flights, readiness) {
  if (!Array.isArray(readiness?.assignments) || readiness.assignments.length === 0) return flights;
  const reasons = new Map(readiness.assignments.map(item => [String(item.assignmentId).toLowerCase(), item.reasons]));
  const missing = new Map(readiness.assignments.map(item => [String(item.assignmentId).toLowerCase(), item.missingPermits]));
  return flights.map(flight => {
    let unfit = 0;
    const agents = (flight.assignedAgents ?? []).map(agent => {
      const found = agent.assignmentId ? reasons.get(String(agent.assignmentId).toLowerCase()) : undefined;
      if (!found?.length) return agent;
      unfit += 1;
      const permits = missing.get(String(agent.assignmentId).toLowerCase());
      return { ...agent, unfitReasons: [...found], ...(permits?.length ? { missingPermits: [...permits] } : {}) };
    });
    return unfit === 0 ? flight : { ...flight, assignedAgents: agents, unfitAgentCount: unfit };
  });
}
