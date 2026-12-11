import { useEffect, useId, useRef, useState } from 'react';
import { getOccAgentShift, programPlanningShift } from '../../../services/planningService';
import { adjustHumanResourcesShift } from '../../../services/humanResourcesShiftsReadService';
import { utcToStationLocalInput } from '../../../services/businessDay';
import { createCommandKeyHolder } from '../../../services/commandKeys';
import { problemMessage, problemReference } from '../../../services/problemMessages';
import { hasReason, reasonSentence } from '../../../components/reasonList';
import { useMinuteClock } from '../../maps/core/useMinuteClock';
import OccButton from '../../occ-ui/OccButton';
import { OccComboboxField, OccSelectField, OccTextareaField, OccTextField } from '../../occ-ui/OccField';
import {
  MAX_SHIFT_MINUTES, MINUTES_PER_DAY, clockMinutes, clockText, formatShiftDuration, shiftDurationMinutes,
  shiftEndsNextDay, shiftHoursProblem, shiftWindowCoverage,
} from '../../schedules/shiftRules';
import { OCC_SHIFT_PRESETS, getOccShiftPreset } from './occShiftPresets';
import { useTranslation } from '../../../i18n/LanguageScope';
import { planningMessages, planningServerError, SHIFT_PROBLEM_MESSAGES } from '../planningMessages';
import {
  ineligibleActions, isShiftCandidate, isShiftPanelAvailable, orderedReasons, reasonTexts,
} from '../planningMappers';
import { formatPlanningDate } from '../planningTime';

const MINUTE_MS = 60_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The station's local date and minute of the day of an instant, or null when it is unknown. `up` counts a time with
 * seconds as the next minute (the end of the flight's operation): the server compares the seconds too, so a shift that
 * ends at 14:30 does not cover an operation that ends at 14:30:30.
 */
function localMoment(instant, timeZone, up = false) {
  const local = utcToStationLocalInput(instant ?? '', timeZone);
  if (!local) return null;
  const time = instant instanceof Date ? instant.getTime() : Date.parse(instant);
  const extra = up && time % MINUTE_MS !== 0 ? 1 : 0;
  return { date: local.slice(0, 10), minutes: clockMinutes(local.slice(11, 16)) + extra };
}

/** Minutes of a local moment from the start of `workDate` in the station's calendar, or null when it is unknown. */
function minutesFrom(workDate, moment) {
  if (!moment || !ISO_DATE.test(workDate ?? '')) return null;
  const days = (Date.parse(`${moment.date}T00:00:00Z`) - Date.parse(`${workDate}T00:00:00Z`)) / 86_400_000;
  return Number.isFinite(days) ? days * MINUTES_PER_DAY + moment.minutes : null;
}

/**
 * The flight's planned operation in minutes from the start of `workDate` (`{ from, until, remaining }`; past 1440 is
 * the next day), the window a shift must cover (OccShiftCoveragePolicy.CoversInterval); null without a complete window.
 * With `now` (milliseconds), once the planned start has passed and until the planned end, it is what is left of the
 * operation from now (`remaining`), as the server judges whether a shift the agent already has lets them work it
 * (OccShiftCoveragePolicy.WindowToCover). To program a shift the server requires the whole operation: no `now`.
 */
function flightWindow(flight, workDate, now = null) {
  const timeZone = flight?.station?.ianaTimeZone;
  const { plannedStartAt, plannedEndAt } = flight?.operation ?? {};
  const remaining = now !== null && Date.parse(plannedStartAt) < now && now < Date.parse(plannedEndAt);
  const from = minutesFrom(workDate, localMoment(remaining ? new Date(now).toISOString() : plannedStartAt, timeZone));
  const until = minutesFrom(workDate, localMoment(plannedEndAt, timeZone, true));
  return from === null || until === null || until <= from ? null : { from, until, remaining };
}

/** No shift covers the window: it lasts more than the 16 hours the server takes. */
const exceedsShift = window => Boolean(window) && window.until - window.from > MAX_SHIFT_MINUTES;

/**
 * The hours «Ajustar turno del día» proposes (3-E): the agent's shift widened to cover the flight, so it keeps covering
 * what the shift already holds (the server checks it: `shift_uncovers_work`). When that would exceed sixteen hours it
 * proposes the flight's window, and the agent's shift as it is when no shift of that day covers the window or it is
 * unknown. Of an operation already late it covers what is left (`now`).
 */
function coveringHours(shift, flight, now) {
  const start = clockMinutes(shift.startsAtLocal) ?? 0;
  const end = start + (shiftDurationMinutes(shift.startsAtLocal, shift.endsAtLocal) ?? 0);
  const toCover = flightWindow(flight, shift.workDate, now);
  if (!toCover || exceedsShift(toCover)) return { start: clockText(start), end: clockText(end) };
  const wideStart = Math.min(start, toCover.from);
  const wideEnd = Math.max(end, toCover.until);
  if (wideStart >= 0 && wideStart < MINUTES_PER_DAY && wideEnd - wideStart <= MAX_SHIFT_MINUTES)
    return { start: clockText(wideStart), end: clockText(wideEnd) };
  const ownDay = toCover.from >= 0 && toCover.from < MINUTES_PER_DAY;
  return ownDay ? { start: clockText(toCover.from), end: clockText(toCover.until) }
    : { start: clockText(start), end: clockText(end) };
}

/**
 * Why the panel cannot give an agent a shift, with the words of «No elegibles» (CN-62/63): an eligible agent already
 * has a shift that covers the flight; any other agent first needs what a shift does not give, and who provides it.
 */
function shiftRefusal(agent, t) {
  if (agent.eligible === true) return [t('shift.alreadyCovered')];
  const labels = t('assignment.reasons');
  const others = orderedReasons(agent.eligibilityReasons).filter(reason => reason !== 'shift_not_compatible');
  const texts = reasonTexts(others, agent.missingPermits, reason => labels[reason] ?? t('assignment.unknownReason'),
    names => t('assignment.missingPermit', { names }));
  if (!texts.length) return [t('assignment.unknownReason')];
  return [...texts, ...ineligibleActions(agent).map(action => t(`assignment.actions.${action}`))];
}

/**
 * Every agent of the flight's options, by name or employee number: first those a shift makes eligible, then the others,
 * listed but not chosen, each with why (10-dic: the list says who is missing and why).
 */
function agentOptions(agents, t) {
  const candidates = [];
  const others = [];
  for (const agent of agents) {
    const option = { value: agent.id, label: agent.displayName, hint: agent.employeeNumber,
      keywords: [agent.employeeNumber] };
    if (isShiftCandidate(agent)) candidates.push({ ...option, group: t('shift.groupCandidates') });
    else others.push({ ...option, group: t('shift.groupOthers'), disabled: true, reason: shiftRefusal(agent, t) });
  }
  return [...candidates, ...others];
}

/**
 * What a failed «Programar turno» means. After the panel checked the hours against the flight on screen, a 409 without
 * a code means the server saw another flight or agent; only an answer that never came (no status, or a 408) says so.
 */
function programFailure(failure, sent, t) {
  const status = failure?.status;
  if (status === 401) return t('shift.sessionEnded');
  if (status === 403) return t('shift.forbidden');
  if (status === 404) return t('shift.notFound');
  if (status === 409) return t('shift.conflict', sent);
  if (status === 400) return t('shift.invalid');
  if (status === 429) return t('shift.tooManyRequests');
  if (typeof status === 'number' && status >= 500)
    return planningServerError(t, { message: t('shift.serverError') })(problemReference(failure));
  if (typeof status === 'number' && status >= 400 && status !== 408) return t('shift.rejected');
  return t('shift.error');
}

const validReason = text => text.length >= 5 && text.length <= 500;

const IDLE_SHIFT = Object.freeze({ status: 'idle', shift: null });
const LOADING_SHIFT = Object.freeze({ status: 'loading', shift: null });

/**
 * «Programar turno» for the agents who meet every other rule but have no shift that covers the flight (ADR-0026).
 * Choosing an agent reads the shift they already have that day (3-E): without one the panel programs it; with one it
 * becomes «Ajustar turno del día», which widens that same shift with a reason, its version and the intent's key
 * (`adjustHumanResourcesShift`, shared with Gestión Humana). A conflict reads the agent's shift or the options again
 * before a new intent.
 *
 * 10-dic: each field says before sending what the server would refuse (features/schedules/shiftRules.js: equal times,
 * more than 16 hours) and whether the shift covers the flight's planned operation, with the hours of both; a shift
 * that crosses midnight says when it ends. The agent is chosen in a list that also names the agents a shift does not
 * help, with why, and the button says what it waits for. Hours that do not cover the flight stop a shift being
 * programmed, as the server does; adjusting only warns, because the server takes them (ShiftAdjustmentRules.Check) and
 * judges the agent against what is left of a late operation. An operation over 16 hours says that no shift covers it.
 */
export default function OccShiftPanel({ flight, optionsState, requestedAgent = null, onProgrammed, onStale }) {
  const { t, locale, language } = useTranslation(planningMessages);
  const ids = useId();
  const agentFieldId = `${ids}-agent`;
  const hoursId = `${ids}-hours`;
  const endNoteId = `${ids}-end`;
  const windowId = `${ids}-window`;
  const startWarningId = `${ids}-start-warning`;
  const endWarningId = `${ids}-end-warning`;
  const longOperationId = `${ids}-long-operation`;
  const [agentId, setAgentId] = useState('');
  const [startsAtLocal, setStartsAtLocal] = useState('');
  const [endsAtLocal, setEndsAtLocal] = useState('');
  const [presetId, setPresetId] = useState('');
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  // The answer of one read of the chosen agent's shift (the flight, the agent and the attempt it belongs to).
  const [shiftAnswer, setShiftAnswer] = useState(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const controllerRef = useRef(null);
  const formRef = useRef(null);
  const adjustment = useRef(createCommandKeyHolder());
  const turnaroundId = flight?.turnaroundId;
  const plannedStartAt = flight?.operation?.plannedStartAt;
  const plannedEndAt = flight?.operation?.plannedEndAt;
  const timeZone = flight?.station?.ianaTimeZone;
  const now = useMinuteClock();
  // The latest flight, for the hours proposed when a shift read in flight arrives.
  const flightRef = useRef(flight);
  useEffect(() => { flightRef.current = flight; });

  useEffect(() => {
    // The flight's operation, the end rounded up to the minute like the server compares it.
    const start = localMoment(plannedStartAt, timeZone);
    const end = localMoment(plannedEndAt, timeZone, true);
    setAgentId('');
    setStartsAtLocal(start ? clockText(start.minutes) : '');
    setEndsAtLocal(end ? clockText(end.minutes) : '');
    setPresetId('');
    setReason('');
    setStatus('idle');
    setError('');
    return () => controllerRef.current?.abort();
    // Only another flight resets the form; a new read of the same flight keeps what OCC typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnaroundId]);

  const agents = optionsState?.data?.agents ?? [];
  // CN-62/63: «Programar turno» in «No elegibles» chooses its agent here and brings the form into view.
  const candidateIds = agents.filter(isShiftCandidate).map(agent => agent.id).join('|');
  useEffect(() => {
    if (!requestedAgent?.agentId || !candidateIds.split('|').includes(requestedAgent.agentId)) return;
    setAgentId(requestedAgent.agentId);
    setError('');
    formRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    formRef.current?.ownerDocument.getElementById(agentFieldId)?.focus({ preventScroll: true });
    // Only a new request moves the form; a new read of the options keeps what OCC chose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedAgent?.nonce]);

  // 3-E: the shift the chosen agent already has that day decides between programming and adjusting.
  const shiftRequest = agentId && turnaroundId ? `${turnaroundId}:${agentId}:${readAttempt}` : null;
  useEffect(() => {
    if (!shiftRequest) return undefined;
    const controller = new AbortController();
    getOccAgentShift(turnaroundId, agentId, { signal: controller.signal })
      .then(shift => {
        if (controller.signal.aborted) return;
        setShiftAnswer({ request: shiftRequest, status: 'found', shift });
        const proposed = coveringHours(shift, flightRef.current, Date.now());
        setStartsAtLocal(proposed.start);
        setEndsAtLocal(proposed.end);
        setPresetId('');
      })
      .catch(failure => {
        if (controller.signal.aborted || failure?.name === 'AbortError') return;
        // No shift that day (`shift_not_found`): the agent's shift is programmed, as before.
        setShiftAnswer({ request: shiftRequest, status: failure?.status === 404 ? 'none'
          : failure?.status === 403 ? 'forbidden' : failure?.status === 401 ? 'unauthorized' : 'error', shift: null });
      });
    return () => controller.abort();
  }, [agentId, turnaroundId, shiftRequest]);
  const agentShift = !shiftRequest ? IDLE_SHIFT : shiftAnswer?.request === shiftRequest ? shiftAnswer : LOADING_SHIFT;

  if (!isShiftPanelAvailable(flight, optionsState)) return null;
  if (!candidateIds) return null;

  const shift = agentShift.status === 'found' ? agentShift.shift : null;
  const flightTerminal = flight.stand.terminal.code;
  const otherTerminal = Boolean(shift && flightTerminal && shift.terminalCode !== flightTerminal);
  const trimmedReason = reason.trim();
  const blocked = agentShift.status === 'error' || agentShift.status === 'forbidden' ||
    agentShift.status === 'unauthorized';

  // The chosen agent after a new read of the options: one a shift no longer helps says why.
  const chosen = agentId ? agents.find(agent => agent.id === agentId) ?? null : null;
  let agentProblem = '';
  if (agentId && !chosen) agentProblem = t('shift.agentGone');
  else if (chosen && !isShiftCandidate(chosen)) {
    agentProblem = t('shift.agentNotCandidate', { name: chosen.displayName,
      reasons: reasonSentence(shiftRefusal(chosen, t)) });
  }

  // The hours against the rules of every shift and against the flight's operation on the shift's day: the whole
  // operation to program a shift, what is left of it to adjust one.
  const toCover = flightWindow(flight, shift?.workDate ?? flight.operationDate, shift ? now : null);
  // The server programs a shift only on the turnaround's day, for an operation that starts that day.
  const otherDay = Boolean(!shift && toCover && (toCover.from < 0 || toCover.from >= MINUTES_PER_DAY));
  // More than 16 hours: no hours cover it, so neither field asks to widen the shift.
  const longOperation = !otherDay && exceedsShift(toCover);
  const operationDuration = longOperation ? formatShiftDuration(toCover.until - toCover.from) : '';
  // A flight the server programs no shift for says only that: no hours would help.
  const noShiftForFlight = !shift && (!toCover || otherDay || longOperation);
  const hoursProblem = shiftHoursProblem(startsAtLocal, endsAtLocal);
  const coverage = toCover && !otherDay && !longOperation
    ? shiftWindowCoverage(startsAtLocal, endsAtLocal, toCover.from, toCover.until) : null;
  const crossesMidnight = !hoursProblem && shiftEndsNextDay(startsAtLocal, endsAtLocal);
  const duration = hoursProblem?.code === 'too_long' ? formatShiftDuration(hoursProblem.minutes) : '';
  const hoursText = !shift && longOperation ? '' : hoursProblem?.code === 'same_time' ? t('shift.sameTime')
    : hoursProblem ? t('shift.tooLong', { duration }) : '';
  // «09:30», or «07:30 del día siguiente» for a minute past the shift's day.
  const when = minutes => {
    const day = Math.floor(minutes / MINUTES_PER_DAY);
    const clock = clockText(minutes);
    if (day > 0) return t('shift.nextDay', { clock });
    return day < 0 ? t('shift.previousDay', { clock }) : clock;
  };
  const startText = coverage?.startsLate ? t(toCover.remaining ? 'shift.startsLateRemaining' : 'shift.startsLate', {
    shift: when(coverage.start), flight: when(toCover.from), clock: clockText(toCover.from) }) : '';
  const endText = coverage?.endsEarly ? t('shift.endsEarly', { shift: when(coverage.end),
    flight: when(toCover.until), clock: clockText(toCover.until) }) : '';
  // Programming, the field holds an error; adjusting, a warning that stops nothing.
  const startError = shift ? '' : startText;
  const endError = shift ? '' : endText;
  const startWarning = shift ? startText : '';
  const endWarning = shift ? endText : '';
  // The server answers an adjustment to the same hours without writing anything: it would not be an adjustment.
  const unchanged = Boolean(shift) && startsAtLocal === shift.startsAtLocal.slice(0, 5)
    && endsAtLocal === shift.endsAtLocal.slice(0, 5);
  const operationDay = otherDay ? utcToStationLocalInput(plannedStartAt, timeZone).slice(0, 10) : '';

  // Why the button waits: never a silent disabled button (10-dic).
  const missing = [
    !agentId && t('shift.needAgent'),
    agentProblem && t('shift.needOtherAgent'),
    Boolean(agentId) && agentShift.status === 'loading' && t('shift.waitShift'),
    !shift && !toCover && t('shift.noWindowReason'),
    otherDay && t('shift.otherDayReason'),
    !shift && longOperation && t('shift.longOperationReason', { duration: operationDuration }),
    ...(noShiftForFlight ? [] : [
      (!startsAtLocal || !endsAtLocal) && t('shift.needHours'),
      hoursProblem?.code === 'same_time' && t('shift.fixSameTime'),
      hoursProblem?.code === 'too_long' && t('shift.fixTooLong', { duration }),
      !shift && coverage && !coverage.covers && t('shift.fixCoverage'),
    ]),
    otherTerminal && t('shift.fixTerminal'),
    // In another terminal no hours would help, so nothing asks to change them.
    unchanged && !otherTerminal && t('shift.needChange'),
    Boolean(shift) && !validReason(trimmedReason) && t('shift.needReason'),
  ];
  const cannotSend = hasReason(missing);

  async function program() {
    const controller = new AbortController();
    controllerRef.current = controller;
    const sent = { start: startsAtLocal, end: endsAtLocal };
    setStatus('submitting');
    setError('');
    try {
      await programPlanningShift(flight.turnaroundId, {
        agentId, startsAtLocal: `${startsAtLocal}:00`, endsAtLocal: `${endsAtLocal}:00`,
      }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setStatus('success');
      // The agent now has the shift: the options are read again and the list starts over.
      setAgentId('');
      onProgrammed?.('programmed');
    } catch (failure) {
      if (controller.signal.aborted || failure?.name === 'AbortError') return;
      setStatus('error');
      // 3-E: the agent already has a shift that day: it is read again to be adjusted, never doubled.
      if (failure?.status === 409 && failure?.problemCode === 'shift_day_taken') {
        setError(t('shift.dayTaken'));
        setReadAttempt(value => value + 1);
        return;
      }
      setError(programFailure(failure, sent, t));
      // The flight, the agent or their scope changed, or the flight left the scope: read again before a new intent.
      if (failure?.status === 409 || failure?.status === 404) onStale?.();
    }
  }

  async function adjust() {
    const command = { startsAtLocal: `${startsAtLocal}:00`, endsAtLocal: `${endsAtLocal}:00`, reason: trimmedReason,
      expectedVersion: shift.version };
    setStatus('submitting');
    setError('');
    try {
      // One intent per shift and body: an uncertain answer repeats the same key, so the shift is adjusted once.
      await adjustment.current.run('adjust', [shift.shiftId, command],
        key => adjustHumanResourcesShift(shift.shiftId, command, key));
      setStatus('success');
      setReason('');
      setAgentId('');
      onProgrammed?.('adjusted');
    } catch (failure) {
      if (failure?.name === 'AbortError') return;
      setStatus('error');
      // The fields already hold valid hours and reason, so an error without a status is an answer that never came
      // (fetch rejects with a TypeError): it is retried with the same key, never read as wrong hours.
      setError(problemMessage(failure, SHIFT_PROBLEM_MESSAGES[language] ?? SHIFT_PROBLEM_MESSAGES.es, { language,
        forbidden: t('shift.forbidden'),
        serverError: planningServerError(t, { message: t('shift.serverError') }), fallback: t('shift.error') }));
      // Another version of the shift, or no shift any more: it is read again; a broken rule keeps the form as it is.
      if (failure?.status === 404 || (failure?.status === 409 &&
          (failure.code === 'version_conflict' || failure.code === 'idempotency_conflict'))) {
        setReadAttempt(value => value + 1);
      }
    }
  }

  function submit(event) {
    event.preventDefault();
    if (status === 'submitting' || blocked || cannotSend) return;
    if (shift) void adjust();
    else void program();
  }

  const showsWindow = Boolean(toCover) && !longOperation;
  const describedBy = (...items) => items.filter(Boolean).join(' ') || undefined;
  return (
    <form ref={formRef} onSubmit={submit} aria-label={shift ? t('shift.adjustTitle') : t('shift.formLabel')} className="space-y-3 rounded-xl border border-accent-600/20 bg-accent-600/[0.04] p-3">
      <div>
        <p className="text-xs font-semibold text-ink-900 dark:text-text-primary-dark">
          {shift ? t('shift.adjustTitle') : t('shift.title')}</p>
        <p className="mt-1 text-[11px] text-text-secondary-light dark:text-text-secondary-dark">
          {shift ? t('shift.adjustHint') : t('shift.hint')}
        </p>
      </div>
      <OccComboboxField id={agentFieldId} label={t('shift.agent')} value={agentId} required
        options={agentOptions(agents, t)} placeholder={t('shift.agentPlaceholder')} error={agentProblem || undefined}
        onChange={value => {
          setAgentId(value);
          setError('');
          // Each choice reads the agent's shift again, also an agent chosen before: never an old version.
          setReadAttempt(attempt => attempt + 1);
        }} />
      {agentShift.status === 'loading' && <p role="status" className="text-xs">{t('shift.loadingShift')}</p>}
      {agentShift.status === 'error' && <div role="alert" className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-status-danger">{t('shift.shiftReadError')}</span>
        <button type="button" onClick={() => setReadAttempt(value => value + 1)}
          className="min-h-11 rounded-lg border border-accent-600/40 px-3 font-semibold text-accent-600">{t('shift.retryShift')}</button>
      </div>}
      {agentShift.status === 'forbidden' && <p role="alert" className="text-xs text-status-danger">{t('shift.forbidden')}</p>}
      {agentShift.status === 'unauthorized' && <p role="alert" className="text-xs text-status-danger">{t('shift.sessionEnded')}</p>}
      {shift && <p className="text-xs">{t('shift.current', { start: shift.startsAtLocal.slice(0, 5),
        end: shift.endsAtLocal.slice(0, 5), terminal: shift.terminalCode })}</p>}
      {otherTerminal && <p role="status" className="text-xs font-semibold text-status-warning">
        {t('shift.otherTerminal', { shift: shift.terminalCode, flight: flight.stand.terminal.code })}</p>}
      {!blocked && <>
        {!shift && <OccSelectField label={t('shift.preset')} value={presetId} onChange={event => {
          const preset = getOccShiftPreset(event.target.value);
          setPresetId(preset?.id ?? '');
          if (preset) {
            setStartsAtLocal(preset.startsAtLocal);
            setEndsAtLocal(preset.endsAtLocal);
          }
        }}>
          <option value="">{t('shift.custom')}</option>
          {OCC_SHIFT_PRESETS.map(preset =>
            <option key={preset.id} value={preset.id}>{preset.label}</option>)}
        </OccSelectField>}
        <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
          <OccTextField type="time" step="60" required label={t('shift.start')} value={startsAtLocal}
            error={startError || undefined} aria-invalid={hoursText ? true : undefined}
            aria-describedby={describedBy(hoursText && hoursId, startWarning && startWarningId, longOperation && longOperationId,
              showsWindow && windowId)}
            onChange={event => { setStartsAtLocal(event.target.value); setPresetId(''); }} />
          <OccTextField type="time" step="60" required label={t('shift.end')} value={endsAtLocal}
            error={endError || undefined} aria-invalid={hoursText ? true : undefined}
            aria-describedby={describedBy(hoursText && hoursId, endWarning && endWarningId, longOperation && longOperationId,
              crossesMidnight && endNoteId, showsWindow && windowId)}
            onChange={event => { setEndsAtLocal(event.target.value); setPresetId(''); }} />
        </div>
        {hoursText && <p id={hoursId} role="alert" data-shift-hours-problem=""
          className="text-xs font-medium text-occ-danger">{hoursText}</p>}
        {/* Only the stable sentence is announced: what is left of a late operation changes every minute. The fields name
            the rest (aria-describedby). */}
        {(startWarning || endWarning) && <div data-shift-coverage-warning=""
          className="space-y-1 text-xs font-semibold text-status-warning">
          {startWarning && <p id={startWarningId}>{startWarning}</p>}
          {endWarning && <p id={endWarningId}>{endWarning}</p>}
          <p role="status">{t('shift.adjustUncovered')}</p>
        </div>}
        {crossesMidnight && <p id={endNoteId} className="text-xs text-occ-muted">
          {t('shift.overnight', { end: clockText(clockMinutes(endsAtLocal)) })}</p>}
        {showsWindow && <p id={windowId} className="text-xs text-occ-muted">
          {t(toCover.remaining ? 'shift.windowRemaining' : 'shift.window',
            { start: when(toCover.from), end: when(toCover.until) })}</p>}
        {longOperation && <p id={longOperationId} role={toCover.remaining ? undefined : 'status'}
          className="text-xs font-semibold text-status-warning">
          {t(shift ? 'shift.longOperationAdjust' : 'shift.longOperation', { duration: operationDuration })}</p>}
        {!shift && !toCover && <p className="text-xs font-semibold text-status-warning">{t('shift.noWindow')}</p>}
        {otherDay && <p className="text-xs font-semibold text-status-warning">{t('shift.otherDay', {
          date: formatPlanningDate(operationDay, locale),
          workDate: formatPlanningDate(flight.operationDate, locale) })}</p>}
        {shift && <OccTextareaField label={t('shift.reason')} hint={t('shift.reasonHint')} value={reason}
          maxLength={500} rows={2} onChange={event => setReason(event.target.value)} />}
      </>}
      {error && <p role="alert" className="text-xs text-status-danger">{error}</p>}
      {!blocked && <div className="flex flex-col items-start gap-1">
        <OccButton type="submit" variant="primary" disabled={cannotSend} disabledReason={missing}
          busy={status === 'submitting'} busyLabel={shift ? t('shift.adjustSubmitting') : t('shift.submitting')}>
          {shift ? t('shift.adjustSubmit') : t('shift.submit')}
        </OccButton>
      </div>}
    </form>
  );
}
