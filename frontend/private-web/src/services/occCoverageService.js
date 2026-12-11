import { normalizedStandAttributes } from '@elevant/api-client';
import { createPrivateWebApiClient } from '../config/elevantApiClient';
import { handleUnauthorizedResponse, readSession } from '../features/auth/authService';
import { agentHandoverRefusal, agentReleaseRefusal } from './agentCommandChecks';
import { KEYED_WRITE_UNCONFIRMED } from './failedWrites';
import { problemMessage, uncertainServerError } from './problemMessages';

function client() {
  return createPrivateWebApiClient({ getAccessToken: () => readSession()?.token });
}

/** What each assignment or stand rule means for OCC (ADR-0030). */
export const COVERAGE_REASON_MESSAGES = {
  window_invalid: 'El horario no es válido: debe terminar después de empezar y durar como máximo 16 horas.',
  no_stands: 'Elige al menos una posición.',
  stand_inactive: 'Alguna posición está desactivada.',
  stand_other_terminal: 'Todas las posiciones deben ser de la terminal elegida.',
  too_many_stands: 'Supera el máximo de posiciones por agente de esta terminal.',
  driver_license_required: 'Más de 2 posiciones exige licencia de conducir en rampa vigente.',
  vehicle_required: 'Más de 2 posiciones exige asignarle un vehículo.',
  agent_inactive: 'El agente no está activo.',
  // 3-N05: the tablet only lets the agent work stands of a terminal in their scope.
  terminal_scope_missing: 'El agente no tiene alcance vigente en esa terminal.',
  airport_permit_required: 'El agente no tiene el carnet aeroportuario vigente hasta el final del horario.',
  // ADR-0045: a stand requires a permit the agent holds no current cycle of; the refusal names it.
  required_permit_missing: 'Le falta un carnet que exige la posición, vigente hasta el final del horario.',
  bridge_qualification_required: 'La Terminal B y las posiciones con puente exigen la habilitación de puente vigente.',
  shift_not_covering: 'El turno del agente no cubre todo ese horario.',
  absent: 'El agente tiene una ausencia aprobada ese día.',
  agent_overlap: 'El agente ya cubre posiciones en ese horario.',
  mentor_required: 'El agente tiene menos de 3 meses: necesita un mentor experimentado.',
  mentor_not_eligible: 'El mentor debe tener 3 meses o más, estar activo y tener turno en ese horario.',
  // 2-N23: a mentor on an approved absence or without a current airport permit accompanies nobody.
  mentor_absent: 'El mentor tiene una ausencia aprobada ese día.',
  mentor_permit_required: 'El mentor no tiene el carnet aeroportuario vigente.',
  stand_taken: 'Otra persona ya cubre alguna de esas posiciones. Márcalo como refuerzo si es intencional.',
  stand_cancelled: 'Esa posición está anulada por una posición combinada ocupada (por ejemplo 9A anula la 10).',
  stand_narrowbody_only: 'Esa posición solo admite aviones de fuselaje estrecho en este momento.',
  neighbour_widebody: 'Ocuparla limitaría a estrecho una posición vecina que ya tiene un avión ancho.',
  // A stand in use is never deactivated, from Configuración either (2-A).
  stand_in_use: 'La posición tiene vuelos sin terminar o coberturas abiertas: no se puede desactivar.',
  // Nor is a stand of an inactive terminal reactivated there (2-A).
  terminal_inactive: 'La terminal de esta posición está desactivada: reactívala primero en «Datos maestros».',
};

/**
 * Spanish explanation of each Problem Details code of the coverage commands (ADR-0030, 2-A, 3-J): the rule a refused
 * change breaks, a version that changed meanwhile, a reused key or a missing version. The server title is never shown;
 * a code-less answer of an older server is explained by its status.
 */
export const COVERAGE_PROBLEM_MESSAGES = Object.freeze({
  stand_in_use: COVERAGE_REASON_MESSAGES.stand_in_use,
  terminal_inactive: COVERAGE_REASON_MESSAGES.terminal_inactive,
  coverage_rejected: 'La cobertura no cumple las reglas de asignación.',
  invalid_coverage_request: 'Revisa los datos del formulario.',
  not_found: 'El agente, la terminal o la posición ya no está disponible.',
  version_conflict: 'Los datos cambiaron mientras trabajabas. Se actualizó la vista; inténtalo de nuevo.',
  idempotency_conflict: 'Ese envío ya se usó con otros datos. Se actualizó la vista; inténtalo de nuevo.',
  expected_version_required: 'Actualiza la vista antes de guardar los cambios.',
  idempotency_key_required: 'No se pudo identificar el envío; inténtalo de nuevo.',
});

/** A refused stand change (2-A) says where its version may have changed meanwhile: here or in «Datos maestros». */
export const STAND_PROBLEM_MESSAGES = Object.freeze({
  ...COVERAGE_PROBLEM_MESSAGES,
  version_conflict: 'La posición cambió mientras la editabas, aquí o en «Datos maestros». Se actualizó la vista; revisa e inténtalo de nuevo.',
  expected_version_required: 'Actualiza la vista antes de guardar los cambios de la posición.',
});

const STATUS_CODES = { 400: 'invalid_coverage_request', 404: 'not_found', 409: 'version_conflict', 422: 'coverage_rejected' };

const UNCERTAIN_MESSAGE = 'No fue posible completar la acción. Intenta de nuevo.';
/**
 * 11-dic: the rules of «Configuración» carry no Idempotency-Key, so after a 5xx or no answer nothing promises that
 * sending them again is safe: the screen reads the board again and these say what to look at first.
 */
const RULE_UNCONFIRMED = Object.freeze({
  terminal: 'No se pudo confirmar el cambio. Comprueba las reglas de la terminal antes de repetirlo.',
  add: 'No se pudo confirmar el cambio. Comprueba si la regla ya está en la lista antes de repetirlo.',
  remove: 'No se pudo confirmar el cambio. Comprueba si la regla sigue en la lista antes de repetirlo.',
});
/** A read that got no answer: the network, never the form (10-dic). */
const READ_NO_ANSWER_MESSAGE = 'No se pudo cargar la cobertura de posiciones. Revisa la conexión e inténtalo de nuevo.';
/** The board read of a station the account no longer has in scope, or that was deactivated (the read's 404). */
const READ_PROBLEM_MESSAGES = Object.freeze({
  ...COVERAGE_PROBLEM_MESSAGES,
  not_found: 'Esta estación ya no está disponible para tu cuenta: perdió el alcance en ella o se desactivó.',
});

/**
 * What to check when a command would be refused as invalid (a 400), by the field the screen shows (10 de diciembre de
 * 2026): «revisa <campo>», never «Revisa los datos del formulario» without saying which.
 */
export const COVERAGE_FIELD_MESSAGES = Object.freeze({
  station: 'Revisa la estación: tu cuenta no tiene una estación OCC válida.',
  date: 'Revisa la fecha: elige un día del calendario.',
  agent: 'Revisa el agente: elígelo de la lista.',
  terminal: 'Revisa la terminal: elígela en «Terminal y vista».',
  stands: 'Revisa las posiciones: elige de 1 a 6, sin repetir.',
  window: 'Revisa el horario: escribe «Desde» y «Hasta», o deja los dos vacíos.',
  mentor: 'Revisa el mentor: elígelo de la lista, y que no sea el mismo agente.',
  vehicle: 'Revisa el vehículo asignado: como máximo 32 caracteres.',
  reinforcement: 'Revisa «Refuerzo».',
  coverage: 'Revisa la cobertura: elígela en «Coberturas del día».',
  maxStandsPerAgent: 'Revisa el máximo de posiciones por agente: un número entero del 1 al 6.',
  requiresBridgeQualification: 'Revisa «Exige habilitación de puente».',
  rule: 'Revisa la regla: elige dos posiciones distintas y su efecto.',
  constraint: 'Revisa la regla: elígela en «Posiciones combinadas».',
});

// The api-client's own checks of these commands (packages/api-client/src/client.ts), made before anything is sent:
// the client throws a TypeError for a body it refuses, and so does fetch for a request that got no answer. Checking
// first tells the two apart, so a lost answer is never «revisa los datos» and keeps its key (3-J).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const INSTANT = /^(\d{4}-\d{2}-\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,7})?([zZ]|[+-](\d{2}):(\d{2}))$/;
const STAND_RULE_KINDS = new Set(['Cancels', 'NarrowbodyOnly']);
const isUuid = value => typeof value === 'string' && UUID.test(value) && value.toLowerCase() !== NIL_UUID;
function isDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function isInstant(value) {
  const match = typeof value === 'string' ? INSTANT.exec(value) : null;
  if (!match || !isDateOnly(match[1]) || Number(match[2]) > 23 || Number(match[3]) > 59 || Number(match[4]) > 59) return false;
  if (match[5].toLowerCase() !== 'z' && (Number(match[6]) > 14 || Number(match[7]) > 59
    || (Number(match[6]) === 14 && Number(match[7]) !== 0))) return false;
  return !Number.isNaN(Date.parse(value));
}

/**
 * The first field of a new coverage the API would refuse as invalid, by the api-client's checks and the server's
 * (CreateAsync: the mentor is not the agent), or null: `station`, `date`, `agent`, `terminal`, `stands`, `window`,
 * `mentor`, `vehicle` or `reinforcement` (keys of COVERAGE_FIELD_MESSAGES).
 */
export function coverageCommandProblem(command) {
  if (!isUuid(command?.stationId)) return 'station';
  if (!isDateOnly(command.date)) return 'date';
  if (!isUuid(command.agentId)) return 'agent';
  if (!isUuid(command.terminalId)) return 'terminal';
  const stands = Array.isArray(command.standIds) ? command.standIds : [];
  if (stands.length === 0 || stands.length > 6 || !stands.every(isUuid)
    || new Set(stands.map(id => id.toLowerCase())).size !== stands.length) return 'stands';
  const startsAt = command.startsAt ?? null;
  const endsAt = command.endsAt ?? null;
  if ((startsAt === null) !== (endsAt === null) || (startsAt !== null && (!isInstant(startsAt) || !isInstant(endsAt)))) {
    return 'window';
  }
  const mentor = command.mentorAgentId || null;
  if (mentor !== null && (!isUuid(mentor) || mentor.toLowerCase() === command.agentId.toLowerCase())) return 'mentor';
  if (typeof command.vehicleCode === 'string' && command.vehicleCode.trim().length > 32) return 'vehicle';
  if (typeof command.isReinforcement !== 'boolean') return 'reinforcement';
  return null;
}

/** The terminal rules' field the API would refuse (`terminal`, `date`, `maxStandsPerAgent`, `requiresBridgeQualification`), or null. */
export function terminalRulesProblem(terminalId, rules) {
  if (!isUuid(terminalId)) return 'terminal';
  if (!isDateOnly(rules?.date)) return 'date';
  const max = rules.maxStandsPerAgent ?? null;
  if (max !== null && (!Number.isInteger(max) || max < 1 || max > 6)) return 'maxStandsPerAgent';
  if (typeof rules.requiresBridgeQualification !== 'boolean') return 'requiresBridgeQualification';
  return null;
}

/** A combined-stand rule's field the API would refuse (`date` or `rule`), or null. */
export function standRuleProblem(rule) {
  if (!isDateOnly(rule?.date)) return 'date';
  if (!isUuid(rule.standId) || !isUuid(rule.affectedStandId) || !STAND_RULE_KINDS.has(rule.kind)
    || rule.standId.toLowerCase() === rule.affectedStandId.toLowerCase()) return 'rule';
  return null;
}

/** A command the screen should not send: «revisa <campo>», with the field (400, as the server would answer). */
const invalidField = field => Object.assign(new Error(COVERAGE_FIELD_MESSAGES[field]),
  { status: 400, code: 'invalid_coverage_request', field, reasons: [], missingPermits: [] });

/**
 * Sends a request whose body was already checked. A TypeError now is a request that got no answer (a network
 * failure): uncertain, so it keeps no status and the intent keeps its key (3-J); any other failure is translated.
 * `outcome` (11-dic) is what a command says when nobody knows whether it was saved, without an answer and after a 5xx
 * alike; a read passes its `noAnswer` instead.
 */
async function sent(request, { outcome = null, noAnswer = outcome ?? UNCERTAIN_MESSAGE,
  messages = COVERAGE_PROBLEM_MESSAGES } = {}) {
  try { return await request(); } catch (error) {
    if (error instanceof TypeError) {
      throw Object.assign(new Error(noAnswer), { status: null, code: undefined, reasons: [], missingPermits: [] });
    }
    throw translateCoverageError(error, messages, { outcome });
  }
}

/** The broken rules in words; with the names of the missing permits, «Le falta: …» (ADR-0045). */
export function describeReasons(reasons, missingPermits = []) {
  return (reasons ?? []).map(reason => (reason === 'required_permit_missing' && missingPermits?.length
    ? `Le falta: ${missingPermits.join(', ')}.` : COVERAGE_REASON_MESSAGES[reason])).filter(Boolean);
}

/**
 * The coverage failure in Spanish, keeping its status, code and the rules it broke (each one explained on screen).
 * `messages` is the area's explanation of each code: the coverage commands by default, a stand change its own. With
 * `outcome` a 5xx also says that the result of the command is not confirmed and how to go on.
 */
export function translateCoverageError(error, messages = COVERAGE_PROBLEM_MESSAGES, { outcome = null } = {}) {
  if (error?.name === 'AbortError') return error;
  if (error instanceof TypeError) {
    return Object.assign(new Error(messages.invalid_coverage_request),
      { status: 400, code: 'invalid_coverage_request', reasons: [], missingPermits: [] });
  }
  if (error?.status === 401) handleUnauthorizedResponse({ status: 401 });
  const status = Number.isInteger(error?.status) ? error.status : null;
  const code = typeof error?.code === 'string' ? error.code : undefined;
  // Keep the rule codes: screens explain each one with describeReasons.
  const reasons = (error?.reasons ?? []).filter(reason => reason in COVERAGE_REASON_MESSAGES);
  // A code with its own message (stand_in_use, terminal_inactive…) explains itself; the other broken rules are listed.
  const explained = code !== undefined && code !== 'coverage_rejected'
    && Object.prototype.hasOwnProperty.call(messages, code);
  const message = reasons.length && !explained ? messages.coverage_rejected
    : problemMessage({ status, code: code ?? STATUS_CODES[status], traceId: error?.traceId }, messages, {
      register: 'tu',
      forbidden: 'Tu acceso no permite gestionar la cobertura de posiciones.',
      fallback: outcome ?? UNCERTAIN_MESSAGE,
      ...(outcome ? { serverError: uncertainServerError(outcome, { register: 'tu' }) } : {}),
    });
  const missingPermits = Array.isArray(error?.missingPermits) ? error.missingPermits.filter(name => typeof name === 'string') : [];
  return Object.assign(new Error(message), { status, code, reasons, missingPermits });
}

/**
 * The coverage board of a station and date. G1: it always asks when and by whom OCC assigned each coverage, which the
 * screen shows beside «Cubierta por»; `includeReleased` also asks for the coverages of the date OCC released. 10-dic:
 * it always asks what the form needs to explain each choice before sending it (`includeEligibility`: the permits each
 * stand requires, each agent's permits, expiries and terminal scopes, and the agents the board does not list, with
 * why). An API before that answers without those keys, and the screen falls back to the board's has-flags. A read
 * that got no answer says so (the network), and a 404 says the station is no longer the account's.
 */
export async function loadOccCoverage(stationId, date, { signal, includeReleased = false } = {}) {
  if (!isUuid(stationId)) throw invalidField('station');
  if (!isDateOnly(date)) throw invalidField('date');
  return sent(() => client().getOccCoverage(stationId, date, { signal, includeAssignment: true,
    includeReleased: includeReleased === true, includeEligibility: true }),
  { noAnswer: READ_NO_ANSWER_MESSAGE, messages: READ_PROBLEM_MESSAGES });
}

/**
 * Hands an agent their stands; the intent's key replays a creation whose answer was lost (3-J). A body the API would
 * refuse is not sent: the error names the field to check (`field`, COVERAGE_FIELD_MESSAGES).
 */
export async function createOccCoverage(command, { idempotencyKey } = {}) {
  const field = coverageCommandProblem(command);
  if (field) throw invalidField(field);
  return sent(() => client().createOccCoverage(command, { idempotencyKey }), { outcome: KEYED_WRITE_UNCONFIRMED });
}

export async function releaseOccCoverage(coverageId, date, { idempotencyKey } = {}) {
  if (!isUuid(coverageId)) throw invalidField('coverage');
  if (!isDateOnly(date)) throw invalidField('date');
  return sent(() => client().releaseOccCoverage(coverageId, date, { idempotencyKey }), { outcome: KEYED_WRITE_UNCONFIRMED });
}

/**
 * The attributes of a stand from Configuración (2-A), with its version on the board and the intent's Idempotency-Key.
 * A value the server would refuse is explained as invalid data before sending; no answer at all (a network failure) is
 * uncertain: it keeps no status, so the intent keeps its key and the retry replays the first result.
 */
export async function updateOccStandAttributes(standId, attributes, idempotencyKey) {
  try { normalizedStandAttributes(attributes); } catch {
    throw Object.assign(new Error('Revisa los datos del formulario.'), { status: 400, reasons: [] });
  }
  return sent(() => client().updateOccStandAttributes(standId, attributes, idempotencyKey),
    { outcome: KEYED_WRITE_UNCONFIRMED, messages: STAND_PROBLEM_MESSAGES });
}

/** The rules of a terminal (2-A); a maximum outside 1–6 is not sent («revisa el máximo…»). */
export async function updateOccTerminalRules(terminalId, rules) {
  const field = terminalRulesProblem(terminalId, rules);
  if (field) throw invalidField(field);
  return sent(() => client().updateOccTerminalRules(terminalId, rules), { outcome: RULE_UNCONFIRMED.terminal });
}

/** A combined-stand rule (2-A): two distinct stands and its effect, or it is not sent. */
export async function addOccStandConstraint(rule) {
  const field = standRuleProblem(rule);
  if (field) throw invalidField(field);
  return sent(() => client().addOccStandConstraint(rule), { outcome: RULE_UNCONFIRMED.add });
}

export async function removeOccStandConstraint(constraintId, date) {
  if (!isUuid(constraintId)) throw invalidField('constraint');
  if (!isDateOnly(date)) throw invalidField('date');
  return sent(() => client().removeOccStandConstraint(constraintId, date),
    { outcome: RULE_UNCONFIRMED.remove });
}

/**
 * A command on an operation's agent (3-J, 3-F) keeps its failure as it came: the ElevantApiError with its status and
 * code, which the drawer explains by its Problem Details code, or the TypeError of an answer that never came, without a
 * status, so the intent keeps its Idempotency-Key (10-dic). `refusal` is the code of a body the client would refuse
 * (agentCommandChecks.js), null when it takes it: then nothing is sent and it is explained as invalid data (400).
 */
async function agentCommand(request, refusal = null) {
  if (refusal) throw Object.assign(new Error(refusal), { status: 400, code: refusal });
  try {
    return await request();
  } catch (error) {
    if (error?.status === 401) handleUnauthorizedResponse({ status: 401 });
    throw error;
  }
}

/**
 * Releases the agent OCC saw (`expectedAssignmentId`) of an operation not started yet, with the intent's key (3-J):
 * another agent is `assignment_changed`, a started operation `operation_started`.
 */
export const releaseOccOperationAgent = (turnaroundId, { expectedAssignmentId, idempotencyKey } = {}) =>
  agentCommand(() => client().releaseOccOperationAgent(turnaroundId, { expectedAssignmentId, idempotencyKey }),
    agentReleaseRefusal({ expectedAssignmentId, idempotencyKey }));

/** «Relevar agente» (3-F): who works the started operation and the agents that may take what is left of it. */
export const loadOccHandoverOptions = (turnaroundId, { signal } = {}) =>
  agentCommand(() => client().getOccHandoverOptions(turnaroundId, { signal }));

/** «Relevar agente» (3-F): the agent, the assignment OCC saw and the reason, with the intent's key. */
export const handOverOccOperation = (turnaroundId, command, idempotencyKey) =>
  agentCommand(() => client().handOverOccOperation(turnaroundId, command, idempotencyKey), agentHandoverRefusal(command));

/**
 * 3-F: the assignments whose attendance OCC records, the current ones and the ones a handover released after the start
 * (`releasedAt`), which the board no longer lists. A refusal keeps its status and Problem Details code for the drawer.
 */
export const loadOccAttendanceAssignments = (turnaroundId, { signal } = {}) =>
  agentCommand(() => client().getOccAttendanceAssignments(turnaroundId, { signal }));
