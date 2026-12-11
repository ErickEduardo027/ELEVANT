// What «Cobertura de posiciones» says about each agent it cannot offer (10 de diciembre de 2026): the reasons of an
// option of «Agente» or «Mentor» that cannot be chosen, with where each is put right, and why someone is missing from
// the list («¿Falta alguien?»). Pure: `t` and `locale` are the screen's (coverageMessages), the facts are those of
// coverageEligibility.js, and every time is the station's.
import { BUSINESS_TIME_ZONE, addDays, formatBusinessDate } from '../../services/businessDay';
import { standDisplayCode } from '../../services/standCodes';
import { formatClock } from '../occ-ui/occTime';
import {
  STANDS_WITHOUT_VEHICLE, airportPermitOf, bridgeQualificationOf, driverLicenseOf, leavesFreeHours, stationDayOf,
} from './coverageEligibility';

const DAY_MS = 86_400_000;
const toMs = value => (typeof value === 'number' ? value : Date.parse(value ?? ''));
const daysAfter = (day, date) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / DAY_MS);
const mark = days => (days > 0 ? ` (+${days})` : '');
const capitalized = text => (text ? `${text.charAt(0).toLocaleUpperCase()}${text.slice(1)}` : text);
const codes = stands => stands.map(code => standDisplayCode(code)).join(', ');
// The reasons, then where each is put right, every sentence once (the option's tooltip lists them by their text).
const withFixes = (t, lines, fixes) => [...new Set([...lines, ...[...fixes].map(key => t(`eligibility.fixes.${key}`))])];

/**
 * A window as the form writes it, «06:00–14:00», in the station's time. A start or an end on a later day than `date`
 * carries how many days later, «22:00–06:00 (+1)»; an end at midnight is still the day it closes.
 */
export function windowText(locale, { startsAt, endsAt }, date, timeZone = BUSINESS_TIME_ZONE) {
  const start = toMs(startsAt);
  const end = toMs(endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '—';
  const startDays = daysAfter(stationDayOf(start, timeZone), date);
  const endDays = end > start ? daysAfter(stationDayOf(end - 1, timeZone), date) : 0;
  return `${formatClock(start, locale, timeZone)}${mark(startDays)}–${formatClock(end, locale, timeZone)}${mark(endDays)}`;
}

/** An agent's shift on the board, as windowText writes it. */
export const shiftText = (locale, agent, date) => windowText(locale,
  { startsAt: agent.shiftStartsAt, endsAt: agent.shiftEndsAt }, date);

// A day before the board date reads «(−1)», with the minus sign.
const signedMark = days => (days < 0 ? ` (−${-days})` : mark(days));

/**
 * A clock time in the station's time, with how many days after («(+1)») or before («(−1)») `date` it falls. An `end`
 * at midnight is still the day it closes, as in windowText.
 */
export function clockText(locale, instant, date, { end = false } = {}, timeZone = BUSINESS_TIME_ZONE) {
  const ms = toMs(instant);
  if (!Number.isFinite(ms)) return '—';
  return `${formatClock(ms, locale, timeZone)}${signedMark(daysAfter(stationDayOf(end ? ms - 1 : ms, timeZone), date))}`;
}

/**
 * A coverage of «Coberturas del día» (10-dic): «06:00–14:00» inside the date; one that crosses midnight, with an arrow
 * and the day it ends, «23:00 → 08:00 (+1)», and one that began the day before, «22:00 (−1) → 06:00».
 */
export function dayWindowText(locale, { startsAt, endsAt }, date, timeZone = BUSINESS_TIME_ZONE) {
  const start = toMs(startsAt);
  const end = toMs(endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '—';
  const startDays = daysAfter(stationDayOf(start, timeZone), date);
  const endDays = end > start ? daysAfter(stationDayOf(end - 1, timeZone), date) : startDays;
  const clock = ms => formatClock(ms, locale, timeZone);
  if (startDays === 0 && endDays === 0) return `${clock(start)}–${clock(end)}`;
  return `${clock(start)}${signedMark(startDays)} → ${clock(end)}${signedMark(endDays)}`;
}

/** How a document stands, in a sentence: «Le falta: …», «…: venció el 08/12/2026.», «…: vence el …», «…: vigente desde el …». */
export function documentSentence(t, status, item) {
  const date = formatBusinessDate(status.state === 'notYet' ? status.validFrom : status.validUntil);
  if (status.state === 'expired') return t('eligibility.expired', { item: capitalized(item), date });
  if (status.state === 'expiresDuring') return t('eligibility.expiresDuring', { item: capitalized(item), date });
  if (status.state === 'notYet') return t('eligibility.notYet', { item: capitalized(item), date });
  return t('eligibility.missing', { item });
}

/**
 * Why an agent of the board cannot take the coverage (classifyAgents' `blocked` entry): one sentence per broken rule
 * about the agent, in the server's order, then where each is put right, once. `terminal` and `stands` are the form's
 * (the chosen stands, for the licence, the bridge and the permits they require).
 */
export function agentReasons(t, locale, { entry, terminal, stands, date }) {
  const { agent, evaluation, window: span } = entry;
  const lastDay = evaluation?.lastDay ?? date;
  const lines = [];
  const fixes = new Set();
  for (const code of entry.reasons) {
    if (code === 'agent_inactive') lines.push(t('eligibility.reasons.inactive'));
    if (code === 'terminal_scope_missing') {
      lines.push(t('eligibility.reasons.scope', { code: terminal.code }));
      fixes.add('scope');
    }
    if (code === 'airport_permit_required') {
      lines.push(documentSentence(t, airportPermitOf(agent, date, lastDay), t('eligibility.items.airportPermit')));
      fixes.add('documents');
    }
    if (code === 'driver_license_required') {
      lines.push(documentSentence(t, driverLicenseOf(agent, date, lastDay),
        t('eligibility.items.driverLicense', { stands: STANDS_WITHOUT_VEHICLE })));
      fixes.add('documents');
    }
    if (code === 'required_permit_missing') {
      for (const permit of evaluation.missingPermits) {
        lines.push(documentSentence(t, permit, t('eligibility.items.permit',
          { name: permit.name, stands: codes(permit.stands) })));
      }
      fixes.add('documents');
    }
    if (code === 'bridge_qualification_required') {
      const item = terminal.requiresBridgeQualification
        ? t('eligibility.items.bridgeTerminal', { code: terminal.code })
        : t('eligibility.items.bridgeStands', { stands: codes(stands.filter(stand => stand.hasBoardingBridge)
          .map(stand => stand.code)) });
      lines.push(documentSentence(t, bridgeQualificationOf(agent, date, lastDay), item));
      fixes.add('bridge');
    }
    if (code === 'shift_not_covering') {
      lines.push(t('eligibility.reasons.shift', { shift: shiftText(locale, agent, date),
        window: windowText(locale, span, date) }));
    }
    if (code === 'absent') {
      lines.push(t('eligibility.reasons.absent'));
      fixes.add('absent');
    }
    if (code === 'agent_overlap') {
      for (const coverage of evaluation.overlapping) {
        lines.push(t('eligibility.reasons.overlap', { stands: codes(coverage.stands.map(stand => stand.code)),
          window: windowText(locale, coverage, date) }));
      }
      // Free for some of those hours: typing others is enough, nothing has to be released.
      if (leavesFreeHours(evaluation.overlapping, span)) fixes.add('overlapHours');
      fixes.add('overlap');
    }
  }
  return withFixes(t, lines, fixes);
}

/** Why an agent cannot accompany the trainee as mentor (classifyMentors' entry), with where it is put right. */
export function mentorReasons(t, locale, { entry, window: span, date }) {
  const lines = [];
  const fixes = new Set();
  if (entry.inactive) lines.push(t('eligibility.reasons.inactive'));
  if (entry.junior) lines.push(t('eligibility.reasons.junior'));
  if (entry.outsideShift) {
    lines.push(t('eligibility.reasons.shift', { shift: shiftText(locale, entry.agent, date),
      window: windowText(locale, span, date) }));
  }
  if (entry.absent) {
    lines.push(t('eligibility.reasons.absent'));
    fixes.add('absent');
  }
  if (entry.permit.state !== 'held') {
    lines.push(documentSentence(t, entry.permit, t('eligibility.items.airportPermit')));
    fixes.add('documents');
  }
  return withFixes(t, lines, fixes);
}

/**
 * Why an agent of the station is not in the list (10-dic): one of the board's `unavailableAgents`, by its `reason`
 * (an unknown one says so plainly), with the shift that explains it when the board sends one.
 */
export function unavailableReason(t, locale, item, date) {
  const shift = item.shiftStartsAt && item.shiftEndsAt ? { startsAt: item.shiftStartsAt, endsAt: item.shiftEndsAt } : null;
  switch (item.reason) {
    case 'no_shift': return t('missingAgents.reasons.noShift');
    case 'absent': return t('missingAgents.reasons.absent');
    case 'previous_day_shift': {
      const previous = addDays(date, -1);
      const day = formatBusinessDate(previous);
      return shift && item.terminalCode
        ? t('missingAgents.reasons.previousDayShift', { shift: windowText(locale, shift, previous),
          terminal: item.terminalCode, day })
        : t('missingAgents.reasons.previousDayShiftBare', { day });
    }
    case 'other_station':
      return item.stationCode ? t('missingAgents.reasons.otherStation', { station: item.stationCode })
        : t('missingAgents.reasons.otherStationBare');
    case 'terminal_inactive':
      return shift && item.terminalCode
        ? t('missingAgents.reasons.terminalInactive', { shift: windowText(locale, shift, date), terminal: item.terminalCode })
        : t('missingAgents.reasons.terminalInactiveBare');
    default: return t('missingAgents.reasons.unknown');
  }
}

/** Why an agent of the board is not in the list for the hours typed: their shift does not hold them. */
export const outsideReason = (t, locale, entry, date) => t('missingAgents.reasons.window', {
  shift: shiftText(locale, entry.agent, date), window: windowText(locale, entry.window, date) });
