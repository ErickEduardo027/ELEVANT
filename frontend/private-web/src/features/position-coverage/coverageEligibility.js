// The assignment rules of PositionCoveragePolicy.cs (ADR-0030), evaluated in the browser with the coverage board so the
// form says what a coverage lacks before it is sent (10 de diciembre de 2026). Pure: no React, no DOM, no texts. The
// server stays the authority; what the board cannot show the server still checks:
// - agent_overlap sees the coverages of this station on the board's day, not those of another station or of the next
//   day a night window runs into; stand_taken likewise;
// - a coverage left open by an agent who no longer works the ramp takes no stand for the server. The board lists it
//   like any other, so stand_taken leaves the coverages of an agent the board does not know (workingAgentIds) to the
//   server;
// - agent_inactive: the board lists active agents only (an `isActive: false` is still honoured);
// - the terminal scope and the permits a stand requires are checked only when the board brings them (a read with
//   includeEligibility, 10-dic). Without them (an API before that) a document counts by its has-flag on the board's date.
import { BUSINESS_TIME_ZONE, addDays, businessToday, stationLocalToUtc } from '../../services/businessDay';

/** PositionCoveragePolicy.StandsWithoutVehicle: more stands than this need a driver licence and a vehicle. */
export const STANDS_WITHOUT_VEHICLE = 2;
/** PositionCoveragePolicy.MaxWindow, in hours. */
export const MAX_WINDOW_HOURS = 16;
const HOUR_MS = 3_600_000;
const MAX_WINDOW_MS = MAX_WINDOW_HOURS * HOUR_MS;

/** The permit types of the airport ID and the ramp driver licence (PermitDocumentTypes). */
export const AIRPORT_PERMIT = 'AirportId';
export const DRIVER_LICENSE = 'RampDriverLicense';

/** Every code PositionCoveragePolicy.Evaluate returns, in its order. */
export const COVERAGE_RULES = Object.freeze(['window_invalid', 'no_stands', 'stand_inactive', 'stand_other_terminal',
  'too_many_stands', 'driver_license_required', 'vehicle_required', 'agent_inactive', 'terminal_scope_missing',
  'airport_permit_required', 'required_permit_missing', 'bridge_qualification_required', 'shift_not_covering', 'absent',
  'agent_overlap', 'mentor_required', 'mentor_not_eligible', 'mentor_absent', 'mentor_permit_required', 'stand_taken']);

/**
 * The rules about the agent themself, with the window and the stands chosen so far: what an option of «Agente» says
 * it lacks. The other rules are about the stands, the window, the mentor or the vehicle, chosen after the agent.
 */
export const AGENT_RULES = Object.freeze(['driver_license_required', 'agent_inactive', 'terminal_scope_missing',
  'airport_permit_required', 'required_permit_missing', 'bridge_qualification_required', 'shift_not_covering', 'absent',
  'agent_overlap']);

const toMs = value => (typeof value === 'number' ? value : Date.parse(value ?? ''));
const isoOf = ms => new Date(ms).toISOString();
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The station's calendar day (`yyyy-mm-dd`) of an instant. */
export const stationDayOf = (instant, timeZone = BUSINESS_TIME_ZONE) => businessToday(new Date(toMs(instant)), timeZone);

/** The instant (ms) of the clock time `clock` («08:30») on the station's day `day`, or NaN. */
function instantAt(day, clock, timeZone) {
  if (!CLOCK.test(clock ?? '')) return Number.NaN;
  const iso = stationLocalToUtc(`${day}T${clock}`, timeZone);
  return iso ? Date.parse(iso) : Number.NaN;
}

/** Whether a window starts and ends after the board's date: its last moment is what counts, as for lastDayOf. */
function dayMarks(start, end, date, timeZone) {
  return {
    startsNextDay: stationDayOf(start, timeZone) > date,
    endsNextDay: end > start && stationDayOf(end - 1, timeZone) > date,
  };
}

/**
 * The window of a coverage from the clock times typed in «Desde» (`from`) and «Hasta» (`until`), as the API reads
 * startsAt and endsAt (10-dic). `shift` is the agent's (`{ startsAt, endsAt }`), when one is chosen. Returns
 * `{ typed, startsAt, endsAt, problem, hours, backwards, startsNextDay, endsNextDay }`:
 * - nothing typed: the window is the agent's whole shift (none without a shift);
 * - one of the two typed: `missingStart` or `missingEnd`, as the API takes both or neither;
 * - «Desde» is on the board's `date`, or on the next day when only there it falls inside the agent's night shift
 *   (01:00 of a 22:00–06:00 shift); «Hasta» is the first such clock time after «Desde», so an earlier clock time ends
 *   the next day (`endsNextDay`, «+1»), as the server reads a shift;
 * - `sameTime` when both are the same clock time; `tooLong` past 16 h (`backwards` when «Hasta» is earlier on the
 *   clock than «Desde»); `outsideShift` when the agent's shift does not hold it.
 */
export function resolveWindow({ date, from = '', until = '', shift = null, timeZone = BUSINESS_TIME_ZONE }) {
  const typed = Boolean(from) || Boolean(until);
  const none = { typed, startsAt: null, endsAt: null, problem: null, hours: 0, backwards: false, startsNextDay: false,
    endsNextDay: false };
  const shiftStart = shift ? toMs(shift.startsAt) : Number.NaN;
  const shiftEnd = shift ? toMs(shift.endsAt) : Number.NaN;
  if (!typed) {
    if (!(shiftEnd > shiftStart)) return none;
    return { ...none, startsAt: isoOf(shiftStart), endsAt: isoOf(shiftEnd), hours: (shiftEnd - shiftStart) / HOUR_MS,
      ...dayMarks(shiftStart, shiftEnd, date, timeZone) };
  }
  let start = instantAt(date, from, timeZone);
  if (!Number.isFinite(start)) return { ...none, problem: 'missingStart' };
  if (!CLOCK.test(until ?? '')) return { ...none, problem: 'missingEnd' };
  if (from === until) return { ...none, problem: 'sameTime' };
  const inShift = instant => instant >= shiftStart && instant < shiftEnd;
  if (shift && !inShift(start)) {
    const nextDay = instantAt(addDays(date, 1), from, timeZone);
    if (inShift(nextDay)) start = nextDay;
  }
  const startDay = stationDayOf(start, timeZone);
  let end = instantAt(startDay, until, timeZone);
  if (end <= start) end = instantAt(addDays(startDay, 1), until, timeZone);
  const window = { ...none, startsAt: isoOf(start), endsAt: isoOf(end), hours: (end - start) / HOUR_MS,
    backwards: until < from, ...dayMarks(start, end, date, timeZone) };
  if (end - start > MAX_WINDOW_MS) return { ...window, problem: 'tooLong' };
  if (shift && !(shiftStart <= start && end <= shiftEnd)) return { ...window, problem: 'outsideShift' };
  return window;
}

/**
 * The last day a coverage's documents must still be current on (3-N05): the station's day of the window's last moment
 * when it ends on a later day than `date`, else `date` (EfPositionCoverageStore.CreateAsync).
 */
export function lastDayOf({ startsAt, endsAt }, date, timeZone = BUSINESS_TIME_ZONE) {
  const start = toMs(startsAt);
  const end = toMs(endsAt);
  if (!(end > start)) return date;
  const last = stationDayOf(end - 1, timeZone);
  return last > date ? last : date;
}

/** A document current on the date (its has-flag) and, when the board says its expiry, until the window's last day. */
const documentHeld = (has, validUntil, lastDay) => Boolean(has) && (validUntil == null || validUntil >= lastDay);

/**
 * How a document of the agent stands for a window whose documents must be current from `date` to `lastDay`:
 * `held`, `expiresDuring` (current on the date, ends before the last day), `expired` (its latest cycle ended before
 * the date), `notYet` (valid only from a later day) or `missing`. `validUntil` and `validFrom` say when, if known.
 */
export function documentStatus({ has, validUntil = null, validFrom = null }, date, lastDay) {
  if (has) {
    return validUntil == null || validUntil >= lastDay ? { state: 'held', validUntil }
      : { state: 'expiresDuring', validUntil };
  }
  if (validUntil != null && validUntil < date) return { state: 'expired', validUntil };
  if (validFrom != null && validFrom > date) return { state: 'notYet', validFrom };
  return { state: 'missing' };
}

const permitOf = (agent, code) => (agent.permits ?? []).find(permit => permit.code === code) ?? null;

/** The airport ID of the agent (or the mentor) as documentStatus reads it. */
export const airportPermitOf = (agent, date, lastDay) => documentStatus({ has: agent.hasAirportPermit,
  validUntil: agent.airportPermitValidUntil, validFrom: permitOf(agent, AIRPORT_PERMIT)?.validFrom }, date, lastDay);

/** The ramp driver licence of the agent as documentStatus reads it. */
export const driverLicenseOf = (agent, date, lastDay) => documentStatus({ has: agent.hasDriverLicense,
  validUntil: agent.driverLicenseValidUntil, validFrom: permitOf(agent, DRIVER_LICENSE)?.validFrom }, date, lastDay);

/** The boarding-bridge qualification of the agent as documentStatus reads it. */
export const bridgeQualificationOf = (agent, date, lastDay) => documentStatus({ has: agent.hasBridgeQualification,
  validUntil: agent.bridgeQualificationValidUntil }, date, lastDay);

/**
 * The permits the stands require (ADR-0045), once each in the stands' order, each with the codes of the stands that
 * require it: `[{ code, name, stands }]`. null when a stand does not say (a board before 10-dic).
 */
export function requiredPermitsOf(stands) {
  if (stands.some(stand => !Array.isArray(stand.requiredPermits))) return null;
  const byCode = new Map();
  for (const stand of stands) {
    for (const permit of stand.requiredPermits) {
      const known = byCode.get(permit.code);
      if (known) known.stands.push(stand.code);
      else byCode.set(permit.code, { code: permit.code, name: permit.name, stands: [stand.code] });
    }
  }
  return [...byCode.values()];
}

/**
 * The permits the stands require that the agent holds no cycle of current from `date` to `lastDay`, each with how it
 * stands (documentStatus); null when the board brings neither the stands' permits nor the agent's.
 */
export function missingPermitsOf(agent, stands, date, lastDay) {
  const required = requiredPermitsOf(stands);
  if (required === null || !Array.isArray(agent.permits)) return null;
  return required.flatMap(permit => {
    const held = permitOf(agent, permit.code);
    const status = documentStatus({ has: Boolean(held && held.validFrom <= date && held.validUntil >= date),
      validUntil: held?.validUntil ?? null, validFrom: held?.validFrom ?? null }, date, lastDay);
    return status.state === 'held' ? [] : [{ ...permit, ...status }];
  });
}

/**
 * The active agents the board knows of: those it lists and those it says it does not list (`unavailableAgents`). null
 * when it does not say the latter (an API before 10-dic): a holder it does not list may then simply have no shift.
 */
export const workingAgentIds = board => (Array.isArray(board.unavailableAgents)
  ? new Set([...board.agents, ...board.unavailableAgents].map(item => item.agentId)) : null);

/** Whether some of `window` is left free by `coverages` taken together: other hours would avoid them. */
export function leavesFreeHours(coverages, window) {
  let free = toMs(window?.startsAt);
  const end = toMs(window?.endsAt);
  for (const item of [...coverages].sort((left, right) => toMs(left.startsAt) - toMs(right.startsAt))) {
    if (toMs(item.startsAt) > free) return true;
    free = Math.max(free, toMs(item.endsAt));
  }
  return free < end;
}

const overlaps = (coverage, start, end) => toMs(coverage.startsAt) < end && start < toMs(coverage.endsAt);
const shiftHolds = (agent, start, end) => toMs(agent.shiftStartsAt) <= start && end <= toMs(agent.shiftEndsAt);

/**
 * PositionCoveragePolicy.Evaluate with the board's data. `candidate`:
 * - `date` (the board's, `yyyy-mm-dd`), `startsAt`/`endsAt` (the window's instants) and `timeZone` (the station's);
 * - `terminal` and `stands` (the board's, the chosen ones), `agent` and `mentor` (agents of the board, or null),
 *   `vehicleCode` and `isReinforcement`;
 * - `coverages`, the board's open coverages, and `workingAgents` (workingAgentIds), the holders whose coverages take a
 *   stand: the coverage of anyone else is left to the server. null counts them all.
 * Returns `{ reasons, missingPermits, lastDay, overlapping, taken }`: the broken rules as the server's codes in its
 * order, the permits the stands require that the agent lacks (missingPermitsOf), the day the documents must last
 * until, the agent's own coverages in the window (agent_overlap) and the stands someone else covers (stand_taken).
 */
export function evaluateCoverage({ date, startsAt, endsAt, terminal, stands = [], agent, mentor = null,
  vehicleCode = null, isReinforcement = false, coverages = [], workingAgents = null,
  timeZone = BUSINESS_TIME_ZONE }) {
  const reasons = [];
  const add = code => { if (!reasons.includes(code)) reasons.push(code); };
  const start = toMs(startsAt);
  const end = toMs(endsAt);
  const lastDay = lastDayOf({ startsAt, endsAt }, date, timeZone);

  if (!(end > start) || end - start > MAX_WINDOW_MS) add('window_invalid');
  if (stands.length === 0) add('no_stands');
  if (stands.some(stand => !stand.isActive)) add('stand_inactive');
  if (stands.some(stand => stand.terminalId !== terminal.terminalId)) add('stand_other_terminal');
  if (stands.length > terminal.maxStandsPerAgent) add('too_many_stands');
  if (stands.length > STANDS_WITHOUT_VEHICLE) {
    if (!documentHeld(agent.hasDriverLicense, agent.driverLicenseValidUntil, lastDay)) add('driver_license_required');
    if (!vehicleCode?.trim()) add('vehicle_required');
  }

  if (agent.isActive === false) add('agent_inactive');
  if (Array.isArray(agent.terminalIds) && !agent.terminalIds.includes(terminal.terminalId)) add('terminal_scope_missing');
  if (!documentHeld(agent.hasAirportPermit, agent.airportPermitValidUntil, lastDay)) add('airport_permit_required');
  const missingPermits = missingPermitsOf(agent, stands, date, lastDay) ?? [];
  if (missingPermits.length > 0) add('required_permit_missing');
  const needsBridge = terminal.requiresBridgeQualification || stands.some(stand => stand.hasBoardingBridge);
  if (needsBridge && !documentHeld(agent.hasBridgeQualification, agent.bridgeQualificationValidUntil, lastDay)) {
    add('bridge_qualification_required');
  }
  if (!shiftHolds(agent, start, end)) add('shift_not_covering');
  if (agent.isAbsent) add('absent');
  const overlapping = coverages.filter(item => item.agentId === agent.agentId && overlaps(item, start, end));
  if (overlapping.length > 0) add('agent_overlap');

  if (!mentor) {
    if (agent.isJunior) add('mentor_required');
  } else {
    if (mentor.isActive === false || mentor.isJunior || !shiftHolds(mentor, start, end)) add('mentor_not_eligible');
    if (mentor.isAbsent) add('mentor_absent');
    if (!documentHeld(mentor.hasAirportPermit, mentor.airportPermitValidUntil, lastDay)) add('mentor_permit_required');
  }

  // A stand already covered by someone else is only shared by a trainee with their mentor, or as a reinforcement.
  const chosen = new Set(stands.map(stand => stand.standId));
  const taken = coverages.filter(item => item.agentId !== agent.agentId && overlaps(item, start, end)
    && (workingAgents === null || workingAgents.has(item.agentId))
    && item.stands.some(stand => chosen.has(stand.standId))
    && !(mentor && item.agentId === mentor.agentId) && item.mentorAgentId !== agent.agentId);
  if (!isReinforcement && taken.length > 0) add('stand_taken');

  return { reasons, missingPermits, lastDay, overlapping, taken };
}

const shiftOf = agent => ({ startsAt: agent.shiftStartsAt, endsAt: agent.shiftEndsAt });
// The typed hours an agent's list can read: a window that is only wrong for one agent is that agent's matter.
const LIST_PROBLEMS = new Set(['missingStart', 'missingEnd', 'sameTime', 'tooLong']);

/**
 * The window of one agent for the hours typed in «Desde» and «Hasta»: the typed hours inside that agent's shift, or
 * the whole shift when none (or an incomplete or invalid pair) is typed. `problem` is null or `outsideShift`.
 */
export function agentWindow(agent, { date, from = '', until = '', timeZone = BUSINESS_TIME_ZONE }) {
  const typed = resolveWindow({ date, from, until, shift: shiftOf(agent), timeZone });
  return LIST_PROBLEMS.has(typed.problem) ? resolveWindow({ date, shift: shiftOf(agent), timeZone }) : typed;
}

/**
 * The agents of the board for «Agente» in one terminal (10-dic), each with its window (agentWindow) and the rules about
 * the agent it breaks there (AGENT_RULES, with the chosen stands): `{ agent, window, evaluation, reasons,
 * otherTerminal }`, sorted into
 * - `available`: a shift that holds the window and nothing missing;
 * - `blocked`: a shift that holds the window and something missing (`reasons`), or an agent in `keep` (the one the
 *   form has chosen) whose shift no longer holds it;
 * - `outside`: a shift that does not hold the typed window, what «¿Falta alguien?» lists.
 * `otherTerminal` marks an agent whose shift is in another terminal while the board does not say their terminal scope
 * (an API before 10-dic): the server checks it when the coverage is sent.
 */
export function classifyAgents({ board, terminal, date, from = '', until = '', standIds = [], keep = [],
  timeZone = BUSINESS_TIME_ZONE }) {
  const stands = board.stands.filter(stand => standIds.includes(stand.standId));
  const groups = { available: [], blocked: [], outside: [] };
  for (const agent of board.agents) {
    const window = agentWindow(agent, { date, from, until, timeZone });
    const otherTerminal = !Array.isArray(agent.terminalIds) && agent.terminalId !== terminal.terminalId;
    if (window.problem === 'outsideShift' && !keep.includes(agent.agentId)) {
      groups.outside.push({ agent, window, evaluation: null, reasons: ['shift_not_covering'], otherTerminal });
      continue;
    }
    const evaluation = evaluateCoverage({ date, startsAt: window.startsAt, endsAt: window.endsAt, terminal, stands,
      agent, coverages: board.coverages, timeZone });
    const reasons = evaluation.reasons.filter(code => AGENT_RULES.includes(code));
    groups[reasons.length > 0 ? 'blocked' : 'available'].push({ agent, window, evaluation, reasons, otherTerminal });
  }
  return groups;
}

/**
 * Whether each agent of the board may accompany `agent` as mentor in `window` (2-N23, mentor_not_eligible,
 * mentor_absent and mentor_permit_required): `{ agent: mentor, inactive, junior, outsideShift, absent, permit }`, with
 * `permit` the airport ID's documentStatus until the window's last day, and `eligible` when none of them blocks. The
 * chosen agent is left out.
 */
export function classifyMentors({ board, agent, window, date, timeZone = BUSINESS_TIME_ZONE }) {
  const start = toMs(window?.startsAt);
  const end = toMs(window?.endsAt);
  const lastDay = lastDayOf({ startsAt: window?.startsAt, endsAt: window?.endsAt }, date, timeZone);
  return board.agents.filter(item => item.agentId !== agent?.agentId).map(mentor => {
    const facts = { agent: mentor, inactive: mentor.isActive === false, junior: Boolean(mentor.isJunior),
      outsideShift: !shiftHolds(mentor, start, end), absent: Boolean(mentor.isAbsent),
      permit: airportPermitOf(mentor, date, lastDay) };
    return { ...facts, eligible: !facts.inactive && !facts.junior && !facts.outsideShift && !facts.absent
      && facts.permit.state === 'held' };
  });
}
