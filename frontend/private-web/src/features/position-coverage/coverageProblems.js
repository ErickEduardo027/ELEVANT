// What a coverage lacks, said with the board's names (10 de diciembre de 2026): the reasons «Asignar posiciones» gives
// before anything is sent (coverageEligibility.js), and the server's refusal after, by the same sentences. Each one
// names who lacks what, the stands and the hours: «A1 ya está cubierta por Mateo Ramp hasta 14:00.», «Riley Ramp no
// puede tomar esta cobertura. No tiene turno ese día.». Pure: `t` and `locale` are the screen's (coverageMessages), and
// every time is the station's.
import { BUSINESS_TIME_ZONE } from '../../services/businessDay';
import { standDisplayCode } from '../../services/standCodes';
import {
  STANDS_WITHOUT_VEHICLE, airportPermitOf, bridgeQualificationOf, driverLicenseOf, evaluateCoverage, leavesFreeHours,
  stationDayOf,
} from './coverageEligibility';
import { clockText, documentSentence, shiftText, windowText } from './coverageExplanations';

const toMs = value => (typeof value === 'number' ? value : Date.parse(value ?? ''));
const codes = stands => stands.map(stand => standDisplayCode(stand.code)).join(', ');
const capitalized = text => (text ? `${text.charAt(0).toLocaleUpperCase()}${text.slice(1)}` : text);
const overlaps = (coverage, window) => toMs(coverage.startsAt) < toMs(window.endsAt)
  && toMs(window.startsAt) < toMs(coverage.endsAt);
const shiftHolds = (agent, window) => Boolean(agent?.shiftStartsAt && window)
  && toMs(agent.shiftStartsAt) <= toMs(window.startsAt) && toMs(window.endsAt) <= toMs(agent.shiftEndsAt);

// The codes about the agent themself, in PositionCoveragePolicy's order: one sentence each after «… no puede tomar
// esta cobertura.».
const AGENT_CODES = new Set(['driver_license_required', 'agent_inactive', 'terminal_scope_missing',
  'airport_permit_required', 'required_permit_missing', 'bridge_qualification_required', 'shift_not_covering', 'absent',
  'agent_overlap']);
const MENTOR_CODES = new Set(['mentor_not_eligible', 'mentor_absent', 'mentor_permit_required']);
const STAND_CODES = new Set(['stand_inactive', 'stand_other_terminal', 'too_many_stands']);

/**
 * What a coverage is, with the board's people (a command of «Asignar posiciones»): `{ date, terminal, stands, agent,
 * agentName, mentor, mentorName, window, typed, vehicleCode, isReinforcement }`. `agent` and `mentor` are the board's;
 * `window` is the hours typed or, without them, the agent's whole shift as the board shows it (null when it shows
 * none); `typed` says which. `before` is the candidate as the form saw it when it sent the command: a board read after
 * a refusal that no longer lists the agent, the mentor or a stand keeps what it said of them.
 */
export function coverageCandidate({ board, terminal, command, before = null }) {
  const listed = id => (id ? board.agents.find(item => item.agentId === id) ?? null : null);
  const agent = listed(command.agentId) ?? before?.agent ?? null;
  const mentor = command.mentorAgentId ? listed(command.mentorAgentId) ?? before?.mentor ?? null : null;
  const standIds = command.standIds ?? [];
  const stands = board.stands.filter(stand => standIds.includes(stand.standId));
  const typed = Boolean(command.startsAt && command.endsAt);
  let window = null;
  if (typed) window = { startsAt: command.startsAt, endsAt: command.endsAt };
  else if (agent?.shiftStartsAt && agent?.shiftEndsAt) window = { startsAt: agent.shiftStartsAt, endsAt: agent.shiftEndsAt };
  return {
    date: command.date ?? board.date, terminal, typed, window, agent, mentor,
    stands: stands.length < standIds.length && before ? before.stands : stands,
    agentName: agent?.name ?? null, mentorName: mentor?.name ?? null,
    vehicleCode: command.vehicleCode ?? null, isReinforcement: command.isReinforcement === true,
  };
}

/**
 * PositionCoveragePolicy with the board (evaluateCoverage), for a candidate with an agent and hours; null without.
 * `workingAgents` (workingAgentIds) leaves the coverages of anyone else to the server.
 */
export function checkCandidate(candidate, coverages, { workingAgents = null, timeZone = BUSINESS_TIME_ZONE } = {}) {
  if (!candidate.agent || !candidate.window) return null;
  return evaluateCoverage({ date: candidate.date, startsAt: candidate.window.startsAt, endsAt: candidate.window.endsAt,
    terminal: candidate.terminal, stands: candidate.stands, agent: candidate.agent, mentor: candidate.mentor,
    vehicleCode: candidate.vehicleCode, isReinforcement: candidate.isReinforcement, coverages, workingAgents,
    timeZone });
}

/**
 * For when another coverage covers a stand, from the hours `window` asks about: «hasta 14:00» when it already covers
 * it at their start, «de 14:00 a 22:00» when it starts later (and, without hours, whenever it starts that day).
 */
export function coveredWhen(t, locale, coverage, window, date) {
  const end = clockText(locale, coverage.endsAt, date, { end: true });
  const startsBefore = window ? toMs(coverage.startsAt) <= toMs(window.startsAt) : stationDayOf(coverage.startsAt) < date;
  return startsBefore ? t('problems.until', { end })
    : t('problems.between', { start: clockText(locale, coverage.startsAt, date), end });
}

/**
 * The open coverages that cover each stand of `stands` in `window` (or that day, without hours), by stand id:
 * `Map<standId, { coverages, text }>` with «Cubierta por Mateo Ramp hasta 14:00 y por Lucía Ramp de 14:00 a 22:00».
 * Only the stands someone covers are in it.
 */
export function standCoverage(t, locale, { stands, coverages, window, date }) {
  const notes = new Map();
  for (const stand of stands) {
    const covering = coverages.filter(item => item.stands.some(entry => entry.standId === stand.standId)
      && (!window || overlaps(item, window)));
    if (covering.length === 0) continue;
    const text = covering.map((item, index) => t(index === 0 ? 'form.covered.by' : 'form.covered.andBy',
      { name: item.agentName, when: coveredWhen(t, locale, item, window, date) })).join(' ');
    notes.set(stand.standId, { coverages: covering, text });
  }
  return notes;
}

// A document of the agent or the mentor as a sentence; one the board still shows as current says it is not current
// until the end of the hours (the server knew better).
function documentLine(t, status, item) {
  return status.state === 'held' ? t('problems.documentNotCurrent', { item: capitalized(item) })
    : documentSentence(t, status, item);
}

/** The sentences about the agent (AGENT_CODES), and where each is put right (`fixes`, eligibility.fixes keys). */
function agentLines(t, locale, code, { candidate, evaluation, missingPermits, fixes }) {
  const { agent, date, window, terminal, stands } = candidate;
  const lastDay = evaluation?.lastDay ?? date;
  switch (code) {
    case 'agent_inactive': return [t('eligibility.reasons.inactive')];
    case 'terminal_scope_missing':
      fixes.add('scope');
      return [t('eligibility.reasons.scope', { code: terminal.code })];
    case 'airport_permit_required':
      fixes.add('documents');
      return [documentLine(t, agent ? airportPermitOf(agent, date, lastDay) : { state: 'missing' },
        t('eligibility.items.airportPermit'))];
    case 'driver_license_required':
      fixes.add('documents');
      return [documentLine(t, agent ? driverLicenseOf(agent, date, lastDay) : { state: 'missing' },
        t('eligibility.items.driverLicense', { stands: STANDS_WITHOUT_VEHICLE }))];
    case 'required_permit_missing': {
      fixes.add('documents');
      const known = evaluation?.missingPermits ?? [];
      if (known.length > 0) {
        return known.map(permit => documentSentence(t, permit, t('eligibility.items.permit',
          { name: permit.name, stands: permit.stands.map(code => standDisplayCode(code)).join(', ') })));
      }
      return [missingPermits.length > 0 ? t('eligibility.missing', { item: missingPermits.join(', ') })
        : t('problems.permitRequired')];
    }
    case 'bridge_qualification_required': {
      fixes.add('bridge');
      const item = terminal.requiresBridgeQualification
        ? t('eligibility.items.bridgeTerminal', { code: terminal.code })
        : t('eligibility.items.bridgeStands', { stands: codes(stands.filter(stand => stand.hasBoardingBridge)) });
      return [documentLine(t, agent ? bridgeQualificationOf(agent, date, lastDay) : { state: 'missing' }, item)];
    }
    case 'shift_not_covering':
      // Without hours the coverage is the agent's whole shift: the server refuses it only when there is none that day.
      if (!candidate.typed) return [t('problems.noShift')];
      if (agent?.shiftStartsAt && !shiftHolds(agent, window)) {
        return [t('eligibility.reasons.shift', { shift: shiftText(locale, agent, date), window: windowText(locale, window, date) })];
      }
      return [t('problems.shiftChanged', { window: windowText(locale, window, date) })];
    case 'absent':
      fixes.add('absent');
      return [t('eligibility.reasons.absent')];
    case 'agent_overlap': {
      const known = evaluation?.overlapping ?? [];
      if (known.length > 0) {
        // Only a coverage of this board is released in «Coberturas del día».
        if (leavesFreeHours(known, window)) fixes.add('overlapHours');
        fixes.add('overlap');
        return known.map(item => t('eligibility.reasons.overlap', { stands: codes(item.stands),
          window: windowText(locale, item, date) }));
      }
      return [t('problems.overlapElsewhere', { window: window ? windowText(locale, window, date) : t('problems.wholeShift') })];
    }
    default: return [];
  }
}

/** The sentences about the mentor (MENTOR_CODES), with where each is put right. */
function mentorLines(t, locale, code, { candidate, evaluation, fixes }) {
  const { mentor, date, window } = candidate;
  const lastDay = evaluation?.lastDay ?? date;
  if (code === 'mentor_absent') {
    fixes.add('absent');
    return [t('eligibility.reasons.absent')];
  }
  if (code === 'mentor_permit_required') {
    fixes.add('documents');
    return [documentLine(t, mentor ? airportPermitOf(mentor, date, lastDay) : { state: 'missing' },
      t('eligibility.items.airportPermit'))];
  }
  // mentor_not_eligible: what the board says of them; nothing, when the board is older than the server's answer.
  const lines = [];
  if (mentor?.isActive === false) lines.push(t('eligibility.reasons.inactive'));
  if (mentor?.isJunior) lines.push(t('eligibility.reasons.junior'));
  if (mentor && window && !shiftHolds(mentor, window)) {
    lines.push(t('eligibility.reasons.shift', { shift: shiftText(locale, mentor, date),
      window: windowText(locale, window, date) }));
  }
  return lines.length > 0 ? lines
    : [t('problems.mentorChanged', { window: window ? windowText(locale, window, date) : t('problems.wholeShift') })];
}

/**
 * The stands someone else covers in the hours (stand_taken), one sentence per coverage, «A1 ya está cubierta por
 * Mateo Ramp hasta 14:00.», then what to do; without them on the board (another seat assigned them meanwhile), which.
 */
function takenLines(t, locale, { candidate, evaluation }) {
  const chosen = new Set(candidate.stands.map(stand => stand.standId));
  const known = evaluation?.taken ?? [];
  const lines = known.map(item => {
    const shared = item.stands.filter(stand => chosen.has(stand.standId));
    return t(shared.length === 1 ? 'problems.takenOne' : 'problems.takenMany', { stands: codes(shared),
      name: item.agentName, when: coveredWhen(t, locale, item, candidate.window, candidate.date) });
  });
  if (lines.length === 0) lines.push(t('problems.takenElsewhere', { stands: codes(candidate.stands) }));
  // Free for some of those hours: other hours are one more way out.
  return [...lines, t(known.length > 0 && leavesFreeHours(known, candidate.window) ? 'problems.takenFixHours'
    : 'problems.takenFix')];
}

/**
 * The reasons a coverage cannot be assigned, one item per who lacks what (an OccButton's `disabledReason`, or the
 * items under a refusal): the hours, the stands, the agent («Riley Ramp no puede tomar esta cobertura.» and each
 * reason, then where it is put right), the mentor, the vehicle and the stands someone else covers, in the order their
 * codes come. `codes` are PositionCoveragePolicy's (the web's check or the server's refusal), `missingPermits` the
 * names the server gave, `coverages` the board's open ones and `evaluation` what checkCandidate says of the candidate
 * with them (worked out when not given). A code this module does not know is said by `fallback(code)`.
 */
export function coverageProblems(t, locale, { codes: reasons = [], missingPermits = [], candidate, coverages = [],
  evaluation = checkCandidate(candidate, coverages), fallback = () => null }) {
  const agentName = candidate.agentName ?? t('problems.theAgent');
  const items = new Map();
  const fixes = new Set();
  const agentDetails = [];
  const mentorDetails = [];
  const mentorFixes = new Set();
  for (const code of reasons) {
    if (AGENT_CODES.has(code)) {
      if (!items.has('agent')) items.set('agent', null);
      for (const line of agentLines(t, locale, code, { candidate, evaluation, missingPermits, fixes })) {
        if (!agentDetails.includes(line)) agentDetails.push(line);
      }
    } else if (MENTOR_CODES.has(code)) {
      if (!items.has('mentor')) items.set('mentor', null);
      for (const line of mentorLines(t, locale, code, { candidate, evaluation, fixes: mentorFixes })) {
        if (!mentorDetails.includes(line)) mentorDetails.push(line);
      }
    } else if (code === 'mentor_required') {
      items.set(code, t('problems.mentorRequired', { agent: agentName }));
    } else if (code === 'vehicle_required') {
      items.set(code, t('problems.vehicle', { stands: STANDS_WITHOUT_VEHICLE }));
    } else if (code === 'stand_taken') {
      items.set(code, takenLines(t, locale, { candidate, evaluation }).join(' '));
    } else if (code === 'window_invalid') {
      items.set(code, t('problems.window', { window: candidate.window
        ? windowText(locale, candidate.window, candidate.date) : t('problems.wholeShift') }));
    } else if (code === 'no_stands') {
      items.set(code, t('form.missing.stands'));
    } else if (STAND_CODES.has(code)) {
      items.set(code, t(`problems.stands.${code}`, { stands: codes(candidate.stands), code: candidate.terminal.code }));
    } else {
      const text = fallback(code);
      if (text) items.set(code, text);
    }
  }
  const fixText = set => [...set].map(key => t(`eligibility.fixes.${key}`));
  if (items.has('agent')) {
    items.set('agent', [t('problems.agent', { agent: agentName }), ...agentDetails, ...fixText(fixes)].join(' '));
  }
  if (items.has('mentor')) {
    items.set('mentor', [t('problems.mentor', { mentor: candidate.mentorName ?? t('problems.theMentor') }),
      ...mentorDetails, ...fixText(mentorFixes)].join(' '));
  }
  // «este agente …» opens a sentence when the board no longer names them.
  return [...items.values()].filter(Boolean).map(capitalized);
}

/**
 * What «Asignar posiciones» says before anything is sent (10-dic): PositionCoveragePolicy with the board, as
 * coverageProblems words it, for a candidate with an agent and hours (none without). «Elige al menos una posición» is
 * the form's own reason, so `no_stands` is left to it. `workingAgents`, as for checkCandidate: a coverage the server
 * may ignore never stops one it would accept.
 */
export function precheckProblems(t, locale, { candidate, coverages = [], workingAgents = null }) {
  const evaluation = checkCandidate(candidate, coverages, { workingAgents });
  if (!evaluation) return [];
  return coverageProblems(t, locale, { codes: evaluation.reasons.filter(code => code !== 'no_stands'), candidate,
    coverages, evaluation });
}

/**
 * The first line of a refused coverage, with what it was: «No se asignaron las posiciones A1, A2 a Riley Ramp
 * (06:00–14:00).» (the hours typed or, without them, the agent's shift as the board showed it).
 */
export function refusedHeadline(t, locale, candidate) {
  const window = candidate.window ? windowText(locale, candidate.window, candidate.date) : t('problems.wholeShift');
  return t(candidate.stands.length === 1 ? 'problems.refusedOne' : 'problems.refusedMany', { stands: codes(candidate.stands),
    agent: candidate.agentName ?? t('problems.theAgent'), window });
}
