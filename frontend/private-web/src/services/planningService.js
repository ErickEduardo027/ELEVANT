import {
  ElevantApiError, normalizedCharterAirline, normalizedTurnaroundReschedule, normalizedTurnaroundStatusChange,
} from '@elevant/api-client';
import { createPrivateWebApiClient } from '../config/elevantApiClient';
import { handleUnauthorizedResponse, readSession } from '../features/auth/authService';
import { problemReference } from './problemMessages';

const PLANNING_LOAD_ERROR = 'No fue posible cargar la planificación operativa.';
const OPTIONS_LOAD_ERROR = 'No fue posible cargar las opciones de planificación.';
const MANUAL_OPTIONS_ERROR = 'No fue posible cargar las opciones del vuelo manual.';
const MANUAL_CREATE_ERROR = 'No fue posible confirmar el nuevo vuelo. Puede reintentar con los mismos datos.';
const MANUAL_CONFLICT_ERROR = 'El vuelo o su contrato cambiaron. Revise los datos antes de intentar otra vez.';
const SHIFT_PROGRAM_ERROR = 'No fue posible confirmar el turno. Puede reintentar con los mismos datos.';
const SHIFT_CONFLICT_ERROR = 'El turno, agente o alcance cambió. Actualice las opciones antes de intentarlo de nuevo.';
const ASSIGNMENT_UNKNOWN_ERROR =
  'No fue posible confirmar la asignación. La planificación se actualizará antes de volver a intentar.';
const UNAUTHORIZED_ERROR = 'La sesión expiró. Inicia sesión nuevamente.';
const FORBIDDEN_ERROR = 'Su cuenta no tiene permiso para consultar esta planificación.';
const ASSIGNMENT_FORBIDDEN_ERROR = 'Su cuenta no tiene permiso para asignar esta operación.';
const ASSIGNMENT_NOT_FOUND_ERROR =
  'La escala ya no está disponible para asignación. La planificación se actualizará.';
const ASSIGNMENT_CONFLICT_ERROR =
  'La operación o el agente cambiaron mientras preparaba la asignación. Revise las opciones actualizadas.';
const ASSIGNMENT_STALE_ERROR =
  'Las opciones de asignación cambiaron. Revise la versión actual antes de confirmar nuevamente.';
// CN-62: the API refused the agent with the coded 409 `agent_not_eligible`; the panel names the agent and its reasons.
const AGENT_NOT_ELIGIBLE_ERROR =
  'El agente ya no es elegible para esta operación. Revise las opciones actualizadas y elija otro agente.';
const OPTIONS_CONFLICT_ERROR =
  'No fue posible preparar una versión asignable de esta operación. Actualice la planificación y revise su estado.';

class PlanningServiceError extends Error {
  constructor(
    message,
    {
      status = null,
      code = 'request-failed',
      recoverable = true,
      refreshRequired = false,
      problemCode = null,
      reasons = [],
      missingPermits = [],
      traceId = null,
    } = {}
  ) {
    super(message);
    this.name = 'PlanningServiceError';
    this.status = status;
    this.code = code;
    this.recoverable = recoverable;
    this.refreshRequired = refreshRequired;
    // The Problem Details code of the API, so a screen can explain the cause (`aircraft_type_unavailable`, 2-A).
    this.problemCode = problemCode;
    // The rule codes and permit names of a coded refusal (`agent_not_eligible`, CN-62), already filtered by the client.
    this.reasons = [...reasons];
    this.missingPermits = [...missingPermits];
    // 10-dic: the reference support looks up, only for a failure that does not explain itself and only when it looks
    // like one (problemReference), so a screen can show «Referencia para soporte: …».
    if (traceId) this.traceId = traceId;
  }
}

function isAbortError(error) {
  return error !== null && typeof error === 'object' && error.name === 'AbortError';
}

function createPlanningClient() {
  return createPrivateWebApiClient({
    // The shared client invokes this immediately before every authenticated request.
    // Reading here avoids retaining a token that may have expired or been replaced.
    getAccessToken: () => readSession()?.token,
  });
}

function safeRequestError(
  error,
  fallbackMessage,
  { conflictMessage = null, conflictCode = 'request-conflict' } = {}
) {
  if (isAbortError(error)) return error;

  if (error instanceof ElevantApiError && error.status === 401) {
    handleUnauthorizedResponse({ status: 401 });
    return new PlanningServiceError(UNAUTHORIZED_ERROR, {
      status: 401,
      code: 'unauthorized',
      recoverable: false,
    });
  }

  if (error instanceof ElevantApiError && error.status === 403) {
    return new PlanningServiceError(FORBIDDEN_ERROR, {
      status: 403,
      code: 'forbidden',
      recoverable: false,
    });
  }

  if (error instanceof ElevantApiError && error.status === 409 && conflictMessage) {
    return new PlanningServiceError(conflictMessage, {
      status: 409,
      code: conflictCode,
      recoverable: true,
      problemCode: error.code ?? null,
    });
  }

  return new PlanningServiceError(fallbackMessage, {
    status: error instanceof ElevantApiError ? error.status : null,
    problemCode: error instanceof ElevantApiError ? error.code ?? null : null,
    traceId: problemReference(error),
  });
}

function safeAssignmentError(error) {
  if (error instanceof ElevantApiError && error.status === 401) {
    handleUnauthorizedResponse({ status: 401 });
    return new PlanningServiceError(UNAUTHORIZED_ERROR, {
      status: 401,
      code: 'unauthorized',
      recoverable: false,
    });
  }

  if (error instanceof ElevantApiError && error.status === 403) {
    return new PlanningServiceError(ASSIGNMENT_FORBIDDEN_ERROR, {
      status: 403,
      code: 'forbidden',
      recoverable: false,
    });
  }

  if (error instanceof ElevantApiError && error.status === 404) {
    return new PlanningServiceError(ASSIGNMENT_NOT_FOUND_ERROR, {
      status: 404,
      code: 'not-found',
      refreshRequired: true,
    });
  }

  // CN-62: the agent stopped being eligible. The drawer stays open, re-reads the options and explains why; the reasons
  // may be empty when the agent is no longer a candidate.
  if (error instanceof ElevantApiError && error.status === 409 && error.code === 'agent_not_eligible') {
    return new PlanningServiceError(AGENT_NOT_ELIGIBLE_ERROR, {
      status: 409,
      code: 'agent-not-eligible',
      problemCode: 'agent_not_eligible',
      reasons: error.reasons ?? [],
      missingPermits: error.missingPermits ?? [],
    });
  }

  if (error instanceof ElevantApiError && error.status === 409) {
    return new PlanningServiceError(ASSIGNMENT_CONFLICT_ERROR, {
      status: 409,
      code: 'conflict',
      refreshRequired: true,
    });
  }

  if (error instanceof ElevantApiError && error.status === 412) {
    return new PlanningServiceError(ASSIGNMENT_STALE_ERROR, {
      status: 412,
      code: 'stale',
      refreshRequired: true,
    });
  }

  return new PlanningServiceError(ASSIGNMENT_UNKNOWN_ERROR, {
    status: error instanceof ElevantApiError ? error.status : null,
    code: 'unknown-outcome',
    refreshRequired: true,
    traceId: problemReference(error),
  });
}

async function executeSafely(request, fallbackMessage, options) {
  try {
    return await request();
  } catch (error) {
    throw safeRequestError(error, fallbackMessage, options);
  }
}

export async function getPlanningSnapshot({ stationId, date, signal } = {}) {
  const parameters = {
    ...(stationId === undefined ? {} : { stationId }),
    ...(date === undefined ? {} : { date }),
  };

  return executeSafely(
    () => createPlanningClient().getOccPlanningSnapshot(parameters, { signal }),
    PLANNING_LOAD_ERROR
  );
}

const READINESS_LOAD_ERROR = 'No fue posible comprobar si los agentes asignados pueden operar.';

/**
 * The planning board's marks (2-N25): the assignments of the station's operations on the date whose agent is
 * inactive, on an approved absence or without a current airport permit or ramp licence. Nothing is released.
 */
export async function getAssignmentReadiness({ stationId, date, signal } = {}) {
  return executeSafely(
    () => createPlanningClient().getOccAssignmentReadiness({ stationId, date }, { signal }),
    READINESS_LOAD_ERROR
  );
}

export async function getPlanningOptions(turnaroundId, { signal } = {}) {
  return executeSafely(
    () => createPlanningClient().getOccPlanningOptionsWithMetadata(turnaroundId, { signal }),
    OPTIONS_LOAD_ERROR,
    { conflictMessage: OPTIONS_CONFLICT_ERROR, conflictCode: 'options-conflict' }
  );
}

export async function getManualTurnaroundOptions(stationId, date, { signal } = {}) {
  return executeSafely(
    () => createPlanningClient().getManualTurnaroundOptions({ stationId, date }, { signal }),
    MANUAL_OPTIONS_ERROR
  );
}

export async function createManualTurnaround(request, { signal } = {}) {
  return executeSafely(
    () => createPlanningClient().createManualTurnaround(request, { signal }),
    MANUAL_CREATE_ERROR,
    { conflictMessage: MANUAL_CONFLICT_ERROR, conflictCode: 'manual-conflict' }
  );
}

export async function programPlanningShift(turnaroundId, request, { signal } = {}) {
  return executeSafely(
    () => createPlanningClient().programOccShift(turnaroundId, request, { signal }),
    SHIFT_PROGRAM_ERROR,
    { conflictMessage: SHIFT_CONFLICT_ERROR, conflictCode: 'shift-conflict' }
  );
}

export async function assignPlanningOperation(
  turnaroundId,
  agentId,
  etag,
  { signal } = {}
) {
  try {
    return await createPlanningClient().assignOccPlanningOperationWithMetadata(
      turnaroundId,
      { agentId },
      etag,
      { signal }
    );
  } catch (error) {
    throw safeAssignmentError(error);
  }
}

/**
 * Checks a command with the shared client's own rules before sending it: a body the client refuses is invalid data (a
 * 400 with the area's code). The client refuses with a TypeError and so does fetch when no answer comes, so once the
 * body passed, a TypeError is always a lost answer (10-dic).
 */
function checked(normalize, command, invalidCode) {
  try { normalize(command); } catch {
    throw Object.assign(new Error(invalidCode), { status: 400, code: invalidCode });
  }
}

/**
 * A turnaround call keeps its failure as it came: an ElevantApiError with its status, code and reasons, which the screen
 * explains by its Problem Details code (3-A, 3-N21), or the TypeError of an answer that never came, without a status, so
 * the intent keeps its Idempotency-Key and the retry replays the first result (commandKeys.js).
 */
async function turnaroundRequest(request) {
  try {
    return await request();
  } catch (error) {
    if (error instanceof ElevantApiError && error.status === 401) handleUnauthorizedResponse({ status: 401 });
    throw error;
  }
}

/** One turnaround with its ETag and the changes its state allows (3-A). */
export const getTurnaround = (turnaroundId, { signal } = {}) =>
  turnaroundRequest(() => createPlanningClient().getOccTurnaround(turnaroundId, { signal }));

/** «Editar vuelo» with the intent's key and the ETag on screen. */
export async function rescheduleTurnaround(turnaroundId, command, { ifMatch, idempotencyKey }) {
  checked(normalizedTurnaroundReschedule, command, 'invalid_turnaround_change');
  return turnaroundRequest(() => createPlanningClient().rescheduleOccTurnaround(turnaroundId, command,
    { ifMatch, idempotencyKey }));
}

/** «Cancelar vuelo» (`Cancelled`) or «Marcar desviado» (`Diverted`) with its reason. */
export async function changeTurnaroundStatus(turnaroundId, command, { ifMatch, idempotencyKey }) {
  checked(normalizedTurnaroundStatusChange, command, 'invalid_turnaround_change');
  return turnaroundRequest(() => createPlanningClient().changeOccTurnaroundStatus(turnaroundId, command,
    { ifMatch, idempotencyKey }));
}

/**
 * The shift the agent already has on the flight's day at its station, with its `version` (3-E): OCC adjusts it with
 * «Ajustar turno del día» instead of programming a second one. Without one the API answers 404 `shift_not_found`.
 */
export const getOccAgentShift = (turnaroundId, agentId, { signal } = {}) =>
  turnaroundRequest(() => createPlanningClient().getOccAgentShift(turnaroundId, agentId, { signal }));

/** The minimal carrier of a charter (3-N21). */
export async function createCharterAirline(command, idempotencyKey) {
  checked(normalizedCharterAirline, command, 'invalid_charter_airline');
  return turnaroundRequest(() => createPlanningClient().createOccCharterAirline(command, idempotencyKey));
}
