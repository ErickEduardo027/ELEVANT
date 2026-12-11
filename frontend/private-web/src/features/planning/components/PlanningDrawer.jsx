import { useEffect, useRef, useState } from 'react';
import { XIcon } from './icons';
import StatusBadge from '../../../components/StatusBadge';
import { getPlanningStatusMeta } from '../planningStatus';
import {
  isInitialAssignmentCandidate, isShiftPanelAvailable, isTurnaroundChangeCandidate, orderedReasons, reasonTexts,
} from '../planningMappers';
import { hasReason } from '../../../components/reasonList';
import OccButton from '../../occ-ui/OccButton';
import { OccComboboxField, OccTextareaField } from '../../occ-ui/OccField';
import { formatPlanningClock, formatPlanningDate } from '../planningTime';
import OccAssignmentPanel from './OccAssignmentPanel';
import {
  handOverOccOperation, loadOccAttendanceAssignments, loadOccHandoverOptions, releaseOccOperationAgent,
} from '../../../services/occCoverageService';
import { createCommandKeyHolder } from '../../../services/commandKeys';
import { problemMessage } from '../../../services/problemMessages';
import { standDisplayCode } from '../../../services/standCodes';
import OccShiftPanel from './OccShiftPanel';
import OccAttendancePanel from './OccAttendancePanel';
import { useTranslation } from '../../../i18n/LanguageScope';
import { AGENT_COMMAND_PROBLEM_MESSAGES, planningMessages, planningServerError } from '../planningMessages';
import { useOptionalDepartmentAccess } from '../../access/DepartmentAccessContext';
import { equipmentStatusLabel, operationStatusLabel, unitLabel } from '../../operations/operationLabels';
import OperationIncidentsPanel from '../../incidents/OperationIncidentsPanel';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function Section({ title, children }) {
  return (
    <section className="space-y-2 border-b border-black/5 pb-4 dark:border-white/5">
      <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-text-secondary-light dark:text-text-secondary-dark">{title}</h3>
      <div className="text-sm text-ink-900 dark:text-text-primary-dark">{children}</div>
    </section>
  );
}

function EmptyValue({ children }) {
  return <p className="text-text-secondary-light dark:text-text-secondary-dark">{children}</p>;
}

function FlightLegDetail({ kind, leg, timeZone }) {
  const { t, locale } = useTranslation(planningMessages);
  const label = t(`drawer.${kind}`);
  if (!leg) return <EmptyValue>{t(kind === 'arrival' ? 'drawer.noArrival' : 'drawer.noDeparture')}</EmptyValue>;
  return (
    <div className="rounded-lg border border-black/5 p-3 dark:border-white/5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-accent-600">{label}</span>
        <span className="font-mono text-xs font-semibold">{leg.flightNumber}</span>
      </div>
      <p className="mt-1 font-mono text-sm">{leg.origin.iataCode} → {leg.destination.iataCode}</p>
      <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
        <div><dt className="text-text-secondary-light dark:text-text-secondary-dark">{t('drawer.scheduled')}</dt><dd className="font-mono">{formatPlanningClock(leg.scheduledAt, timeZone, locale)}</dd></div>
        <div><dt className="text-text-secondary-light dark:text-text-secondary-dark">{t('drawer.estimated')}</dt><dd className="font-mono">{formatPlanningClock(leg.estimatedAt, timeZone, locale)}</dd></div>
        <div><dt className="text-text-secondary-light dark:text-text-secondary-dark">{t('drawer.actual')}</dt><dd className="font-mono">{formatPlanningClock(leg.actualAt, timeZone, locale)}</dd></div>
      </dl>
    </div>
  );
}

/**
 * The message of a failed command on the operation's agent, by its Problem Details code (3-J, 3-F), in the language of
 * Planificación (10-dic). `fallback` is for an answer that never came; a 5xx says the server failed (`serverError`),
 * never «Revise la conexión».
 */
function agentProblem(t, language, error, fallback, serverError) {
  return problemMessage(error, AGENT_COMMAND_PROBLEM_MESSAGES[language] ?? AGENT_COMMAND_PROBLEM_MESSAGES.es, {
    language,
    forbidden: t('drawer.agentForbidden'),
    fallback,
    serverError,
  });
}

/**
 * OCC frees the agent of an operation not yet started to hand it to someone else (ADR-0030); with the arrival
 * already recorded the operation takes another agent too (3-C). The release names the assignment on screen and keeps
 * its Idempotency-Key while OCC retries after an uncertain answer (3-J): another agent is never released by mistake,
 * and a conflict reads the board again.
 */
function ReleaseAgent({ flight, onReleased, onStale }) {
  const { t, language } = useTranslation(planningMessages);
  const [state, setState] = useState({ status: 'idle', error: null });
  const release = useRef(createCommandKeyHolder());
  if (flight.operationStatus !== 'Assigned' || !(flight.assignedAgents ?? []).length || !onReleased) return null;
  const run = async () => {
    if (!window.confirm(t('drawer.releaseConfirm'))) return;
    setState({ status: 'submitting', error: null });
    const expectedAssignmentId = flight.assignedAgents[0].assignmentId ?? null;
    try {
      await release.current.run('release', [flight.turnaroundId, expectedAssignmentId], key =>
        releaseOccOperationAgent(flight.turnaroundId,
          expectedAssignmentId ? { expectedAssignmentId, idempotencyKey: key } : {}));
      setState({ status: 'idle', error: null });
      onReleased();
    } catch (error) {
      setState({ status: 'idle', error });
      // Another agent holds it now or it already started: the board is read again before a new intent.
      if (error?.status === 409) onStale?.();
    }
  };
  return (
    <div className="mt-2 space-y-1">
      <button type="button" onClick={() => void run()} disabled={state.status === 'submitting'}
        className="min-h-11 rounded-lg border border-status-danger/40 px-3 text-xs font-semibold text-status-danger disabled:opacity-50">
        {state.status === 'submitting' ? t('drawer.releasing') : t('drawer.releaseAgent')}</button>
      {state.error && <p role="alert" className="text-xs text-status-danger">
        {agentProblem(t, language, state.error, t('drawer.releaseError'),
          planningServerError(t, { context: t('drawer.releaseError') }))}</p>}
    </div>
  );
}

const LOADING_HANDOVER_OPTIONS = Object.freeze({ status: 'loading', data: null, error: null });

/**
 * «Relevar agente» (3-F): OCC hands an operation the agent already started, or one returned for correction, to another
 * eligible agent of the station with a reason. The operation keeps its status and its evidence (each row keeps its
 * author) and both agents are told. The options are evaluated for what is left of the operation; the command names
 * the assignment on screen and keeps its Idempotency-Key while OCC retries after an uncertain answer. A conflict reads
 * the options and the board again before a new intent.
 */
function HandoverAgent({ flight, onHandedOver, onStale }) {
  const { t, language, locale } = useTranslation(planningMessages);
  const access = useOptionalDepartmentAccess();
  const visible = (flight.operationStatus === 'InProgress' || flight.operationStatus === 'Returned') &&
    Boolean(onHandedOver) && (access?.can('operations.planning.assign') ?? true);
  // The answer of one read (the flight and the attempt it belongs to); until it arrives the options are loading.
  const [answer, setAnswer] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [agentId, setAgentId] = useState('');
  const [reason, setReason] = useState('');
  const [submit, setSubmit] = useState({ status: 'idle', error: null });
  const handover = useRef(createCommandKeyHolder());
  const request = `${flight.turnaroundId}:${attempt}`;

  useEffect(() => {
    if (!visible) return undefined;
    const controller = new AbortController();
    loadOccHandoverOptions(flight.turnaroundId, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setAnswer({ request, status: 'success', data, error: null }); })
      .catch(error => {
        if (controller.signal.aborted || error?.name === 'AbortError') return;
        setAnswer({ request, status: error?.status === 403 ? 'forbidden' : 'error', data: null, error });
      });
    return () => controller.abort();
  }, [visible, flight.turnaroundId, request]);

  if (!visible) return null;
  const options = answer?.request === request ? answer : LOADING_HANDOVER_OPTIONS;
  const timeZone = flight.station?.ianaTimeZone;
  const reasonLabels = t('assignment.reasons');
  const describe = agent => reasonTexts(agent.eligibilityReasons, agent.missingPermits,
    item => reasonLabels[item] ?? t('assignment.unknownReason'), names => t('assignment.missingPermit', { names }))
    .join(', ');
  const data = options.data;
  const eligible = data?.agents.filter(agent => agent.eligible) ?? [];
  const ineligible = data?.agents.filter(agent => !agent.eligible) ?? [];
  // 10-dic: the agents who cannot take it are listed too, never chosen, each with its reasons (hover or keyboard).
  const agentOptions = [
    ...eligible.map(agent => ({ value: agent.id, label: agent.displayName, hint: agent.employeeNumber,
      keywords: [agent.employeeNumber], group: t('drawer.handoverGroupEligible') })),
    ...ineligible.map(agent => ({ value: agent.id, label: agent.displayName, hint: agent.employeeNumber,
      keywords: [agent.employeeNumber], group: t('drawer.handoverGroupIneligible'), disabled: true,
      reason: reasonTexts(orderedReasons(agent.eligibilityReasons), agent.missingPermits,
        item => reasonLabels[item] ?? t('assignment.unknownReason'), names => t('assignment.missingPermit', { names })) })),
  ];
  const trimmed = reason.trim();
  const missing = [
    !agentId && t('drawer.handoverNeedAgent'),
    (trimmed.length < 5 || trimmed.length > 500) && t('drawer.handoverNeedReason'),
  ];
  const canSubmit = !hasReason(missing) && submit.status !== 'submitting';

  const send = async event => {
    event.preventDefault();
    if (!canSubmit || !data) return;
    const command = { agentId, expectedAssignmentId: data.currentAssignmentId, reason: trimmed };
    setSubmit({ status: 'submitting', error: null });
    try {
      const result = await handover.current.run('handover', [flight.turnaroundId, command],
        key => handOverOccOperation(flight.turnaroundId, command, key));
      const name = eligible.find(agent => agent.id === result.agentId)?.displayName ?? '';
      setSubmit({ status: 'idle', error: null });
      setAgentId('');
      setReason('');
      // The operation has another agent and assignment now: the options are read again, so the section never offers
      // the agent who just took it nor sends the released assignment in a second handover.
      setAttempt(value => value + 1);
      onHandedOver(name);
    } catch (error) {
      setSubmit({ status: 'idle', error });
      // The agent, the operation or the eligibility changed: the options are read again before a new intent.
      if (error?.status === 409) {
        setAgentId('');
        setAttempt(value => value + 1);
        onStale?.();
      }
    }
  };

  return (
    <Section title={t('drawer.handover')}>
      <p className="text-xs text-text-secondary-light dark:text-text-secondary-dark">{t('drawer.handoverHint')}</p>
      {options.status === 'loading' && <p role="status" className="mt-2 text-xs">{t('drawer.handoverLoading')}</p>}
      {options.status === 'forbidden' && <p role="alert" className="mt-2 text-xs text-status-danger">
        {t('drawer.handoverForbidden')}</p>}
      {options.status === 'error' && <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-status-danger">{agentProblem(t, language, options.error, t('drawer.handoverLoadError'),
          planningServerError(t, { context: t('drawer.handoverLoadError') }))}</span>
        <button type="button" onClick={() => setAttempt(value => value + 1)}
          className="min-h-11 rounded-lg border border-accent-600/40 px-3 font-semibold text-accent-600">{t('drawer.handoverRetry')}</button>
      </div>}
      {options.status === 'success' && data && <form onSubmit={send} aria-label={t('drawer.handover')} className="mt-2 space-y-2">
        <p className="text-xs">{t('drawer.handoverCurrent', { name: data.currentAgentName })} · {t('drawer.handoverRemaining', {
          from: formatPlanningClock(data.remainingFrom, timeZone, locale),
          until: formatPlanningClock(data.remainingUntil, timeZone, locale) })}</p>
        {eligible.length === 0
          ? <p role="status" className="text-xs font-semibold">{t('drawer.handoverEmpty')}</p>
          : <OccComboboxField label={t('drawer.handoverAgent')} value={agentId} options={agentOptions} required
            placeholder={t('drawer.handoverSelect')} onChange={setAgentId} />}
        {ineligible.length > 0 && <p className="text-[11px] text-text-secondary-light dark:text-text-secondary-dark">
          {t('drawer.handoverIneligible', { list: ineligible.map(agent => `${agent.displayName} (${describe(agent)})`)
            .join('; ') })}</p>}
        {eligible.length > 0 && <>
          <OccTextareaField label={t('drawer.handoverReason')} hint={t('drawer.handoverReasonHint')} value={reason}
            maxLength={500} rows={2} onChange={event => setReason(event.target.value)} />
          {submit.error && <p role="alert" className="text-xs text-status-danger">
            {agentProblem(t, language, submit.error, t('drawer.handoverError'),
              planningServerError(t, { context: t('drawer.handoverError') }))}</p>}
          <div className="flex flex-col items-start gap-1">
            <OccButton type="submit" variant="primary" disabled={hasReason(missing)} disabledReason={missing}
              busy={submit.status === 'submitting'} busyLabel={t('drawer.handoverSubmitting')}>
              {t('drawer.handoverSubmit')}</OccButton>
          </div>
        </>}
      </form>}
    </Section>
  );
}

/**
 * «Asistencia compartida»: OCC records the attendance of each agent of the operation, also of one relieved after the
 * start (3-F), who worked until the handover. The board lists open assignments only, so once the operation started the
 * relieved ones are read from the server, again with every read of the board; the last answer stays on screen
 * meanwhile, so the panel of the agent OCC is editing never resets under it.
 */
function AttendanceSection({ flight, dataRevision }) {
  const { t, language } = useTranslation(planningMessages);
  const access = useOptionalDepartmentAccess();
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('');
  // The answer of one read (the board's read and the attempt it belongs to); a failed one keeps the last list.
  const [answer, setAnswer] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const operationId = flight.operation?.id;
  const turnaroundId = flight.turnaroundId;
  const readsRelieved = Boolean(operationId && flight.operation?.actualStartAt) &&
    (access?.can('operations.attendance.read') ?? true);
  const request = `${dataRevision}:${attempt}`;

  useEffect(() => {
    if (!readsRelieved) return undefined;
    const controller = new AbortController();
    loadOccAttendanceAssignments(turnaroundId, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setAnswer({ request, status: 'success', data, error: null }); })
      .catch(error => {
        if (controller.signal.aborted || error?.name === 'AbortError') return;
        setAnswer(previous => ({ request, status: error?.status === 401 || error?.status === 403 ? 'denied' : 'error',
          data: previous?.data ?? null, error }));
      });
    return () => controller.abort();
  }, [readsRelieved, turnaroundId, request]);

  if (!operationId) return null;
  let status = 'idle';
  if (readsRelieved) {
    status = !answer || (answer.request !== request && answer.status !== 'success') ? 'loading' : answer.status;
  }
  const open = (flight.assignedAgents ?? []).filter(agent => agent.assignmentId);
  const released = readsRelieved ? (answer?.data?.assignments ?? []).filter(item => item.releasedAt) : [];
  const releasedIds = new Set(released.map(item => item.assignmentId));
  const openIds = new Set(open.map(agent => agent.assignmentId));
  const agents = [
    ...open.map(agent => ({ ...agent, relieved: releasedIds.has(agent.assignmentId) })),
    ...released.filter(item => !openIds.has(item.assignmentId)).map(item => ({
      assignmentId: item.assignmentId, agentId: item.agentId, displayName: item.displayName,
      employeeNumber: item.employeeNumber, relieved: true,
    })),
  ];
  const agent = agents.find(item => item.assignmentId === selectedAssignmentId) ?? agents[0];
  if (!agent && !['loading', 'error', 'denied'].includes(status)) return null;
  const label = item => (item.relieved ? t('drawer.attendanceRelieved', { name: item.displayName }) : item.displayName);

  return (
    <Section title={t('drawer.attendance')}>
      {agent && <label className="block text-xs">{t('drawer.attendanceAgent')}
        <select value={agent.assignmentId}
          onChange={event => setSelectedAssignmentId(event.target.value)}
          className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm focus-visible:ring-2 focus-visible:ring-accent-600 dark:border-slate-700 dark:bg-surface-dark-card">
          {agents.map(item => <option key={item.assignmentId}
            value={item.assignmentId}>{label(item)} · {item.employeeNumber}</option>)}
        </select>
      </label>}
      {agents.some(item => item.relieved) && <p className="mt-1 text-[11px] text-text-secondary-light dark:text-text-secondary-dark">
        {t('drawer.attendanceRelievedHint')}</p>}
      {status === 'loading' && <p role="status" className="mt-2 text-xs">{t('drawer.attendanceRelievedLoading')}</p>}
      {(status === 'error' || status === 'denied') && <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-status-danger">{problemMessage(answer.error,
          AGENT_COMMAND_PROBLEM_MESSAGES[language] ?? AGENT_COMMAND_PROBLEM_MESSAGES.es, { language,
          forbidden: t('drawer.attendanceRelievedForbidden'), fallback: t('drawer.attendanceRelievedError'),
          serverError: planningServerError(t, { context: t('drawer.attendanceRelievedError') }) })}</span>
        {status === 'error' && <button type="button" onClick={() => setAttempt(value => value + 1)}
          className="min-h-11 rounded-lg border border-accent-600/40 px-3 font-semibold text-accent-600">
          {t('drawer.attendanceRelievedRetry')}</button>}
      </div>}
      {agent && <div className="mt-3">
        <OccAttendancePanel
          key={`${operationId}|${agent.assignmentId}`}
          operationId={operationId}
          assignmentId={agent.assignmentId}
          displayName={label(agent)}
        />
      </div>}
    </Section>
  );
}

/**
 * «Editar vuelo», «Cancelar vuelo» and «Marcar desviado» (3-A, 3-N28) while the operation has not started; the dialog
 * reads the flight's current version and the changes the server allows before sending anything.
 */
function FlightChanges({ flight, onChangeFlight }) {
  const { t } = useTranslation(planningMessages);
  const access = useOptionalDepartmentAccess();
  if (!onChangeFlight || !isTurnaroundChangeCandidate(flight) ||
      !(access?.can('operations.planning.update') ?? true)) return null;
  const button = 'min-h-11 rounded-lg border px-3 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-600';
  return (
    <Section title={t('drawer.flightChanges')}>
      <p className="text-xs text-text-secondary-light dark:text-text-secondary-dark">{t('drawer.flightChangesHint')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={() => onChangeFlight('reschedule')}
          className={`${button} border-accent-600/30 text-accent-600 hover:bg-accent-600/10`}>{t('drawer.editFlight')}</button>
        <button type="button" onClick={() => onChangeFlight('cancel')}
          className={`${button} border-status-danger/40 text-status-danger hover:bg-status-danger/5`}>{t('drawer.cancelFlight')}</button>
        <button type="button" onClick={() => onChangeFlight('divert')}
          className={`${button} border-status-warning/40 text-ink-900 hover:bg-status-warning/10 dark:text-text-primary-dark`}>{t('drawer.divertFlight')}</button>
      </div>
    </Section>
  );
}

function ResourceList({ items, emptyLabel, children }) {
  if (!items?.length) return <EmptyValue>{emptyLabel}</EmptyValue>;
  return <ul className="space-y-2">{items.map(children)}</ul>;
}

export default function PlanningDrawer({
  flight,
  onClose,
  optionsState = { status: 'idle', data: null, etag: null, reason: null, recoverable: false },
  assignmentState = { status: 'idle', data: null, error: null, reason: null, refreshRequired: false },
  onAssign,
  onRetryOptions,
  onShiftProgrammed,
  onAgentReleased,
  onAgentHandedOver,
  onStale,
  onChangeFlight,
  // The board's read counter: the operation's incidents (3-G) and its relieved agents (3-F) are read again with it.
  dataRevision = 0,
}) {
  const { t, language, locale } = useTranslation(planningMessages);
  const dialogRef = useRef(null);
  const closeButtonRef = useRef(null);
  const returnFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const isSubmittingRef = useRef(false);
  const isSubmitting = assignmentState.status === 'submitting';
  // CN-62/63: «Programar turno» in «No elegibles» opens the shift form with that agent chosen; each click is a new request.
  const [shiftRequest, setShiftRequest] = useState(null);
  const requestShift = agentId => setShiftRequest(previous => ({ agentId, nonce: (previous?.nonce ?? 0) + 1 }));

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    isSubmittingRef.current = isSubmitting;
  }, [isSubmitting]);

  useEffect(() => {
    if (!flight) return undefined;

    if (document.activeElement instanceof HTMLElement) {
      returnFocusRef.current = document.activeElement;
    }

    const dialog = dialogRef.current;
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!isSubmittingRef.current) onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab' || !dialog) return;

      const focusableElements = [...dialog.querySelectorAll(FOCUSABLE_SELECTOR)]
        .filter(element => element.getAttribute('aria-hidden') !== 'true');

      if (focusableElements.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const firstElement = focusableElements[0];
      const lastElement = focusableElements.at(-1);
      const focusIsOutside = !dialog.contains(document.activeElement);

      if (event.shiftKey && (document.activeElement === firstElement || focusIsOutside)) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && (document.activeElement === lastElement || focusIsOutside)) {
        event.preventDefault();
        firstElement.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousBodyOverflow;
      const returnTarget = returnFocusRef.current;
      returnFocusRef.current = null;
      if (returnTarget?.isConnected) returnTarget.focus();
    };
  }, [flight?.id]);

  if (!flight) return null;

  const meta = getPlanningStatusMeta(flight.status, language);
  const timeZone = flight.station?.ianaTimeZone;
  const isInitialAssignmentAvailable = isInitialAssignmentCandidate(flight);

  return (
    <>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-40 bg-ink-900/40 backdrop-blur-sm"
        onClick={isSubmitting ? undefined : onClose}
      />
      <aside
        ref={dialogRef}
        data-testid="planning-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="planning-drawer-title"
        aria-describedby="planning-drawer-description"
        tabIndex={-1}
        className="fixed inset-y-0 right-0 z-50 w-full max-w-lg overflow-y-auto border-l border-black/5 bg-white/95 p-5 shadow-lg backdrop-blur-md dark:border-white/5 dark:bg-surface-dark-card"
      >
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <p id="planning-drawer-description" className="text-[10px] font-semibold uppercase tracking-[0.16em] text-text-secondary-light dark:text-text-secondary-dark">{t('drawer.description')}</p>
            <h2 id="planning-drawer-title" className="mt-1 font-mono text-base font-semibold text-ink-900 dark:text-text-primary-dark">{flight.operationCode}</h2>
            <div className="mt-2"><StatusBadge tone={meta.color} label={meta.label} /></div>
          </div>
          <button ref={closeButtonRef} type="button" aria-label={t('drawer.close')} onClick={onClose} disabled={isSubmitting} title={isSubmitting ? t('drawer.waitAssignment') : undefined} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-text-secondary-light hover:bg-black/5 focus:outline-none focus:ring-2 focus:ring-accent-600 disabled:cursor-wait disabled:opacity-40 dark:text-text-secondary-dark dark:hover:bg-white/5">
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4">
          <Section title={t('drawer.context')}>
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div><dt className="text-text-secondary-light dark:text-text-secondary-dark">{t('drawer.date')}</dt><dd>{formatPlanningDate(flight.operationDate, locale)}</dd></div>
              <div><dt className="text-text-secondary-light dark:text-text-secondary-dark">{t('drawer.station')}</dt><dd>{flight.station ? `${flight.station.code} · ${flight.station.name}` : t('drawer.noStation')}</dd></div>
              <div><dt className="text-text-secondary-light dark:text-text-secondary-dark">{t('drawer.airline')}</dt><dd>{flight.airline ? `${flight.airline.iataCode} · ${flight.airline.name}` : (flight.airlineName ?? t('drawer.noAirline'))}</dd></div>
              <div><dt className="text-text-secondary-light dark:text-text-secondary-dark">{t('drawer.operation')}</dt><dd>{flight.operationStatus ? operationStatusLabel(flight.operationStatus, language) : t('drawer.noOperation')}</dd></div>
            </dl>
          </Section>

          <Section title={t('drawer.legs')}>
            <div className="space-y-2">
              <FlightLegDetail kind="arrival" leg={flight.arrival} timeZone={timeZone} />
              <FlightLegDetail kind="departure" leg={flight.departure} timeZone={timeZone} />
            </div>
          </Section>

          <Section title={t('drawer.aircraftAndPosition')}>
            <p>{flight.aircraft ? `${flight.aircraft.manufacturer} ${flight.aircraft.model}${flight.aircraft.registration ? ` · ${flight.aircraft.registration}` : ''}` : t('drawer.noAircraft')}</p>
            <p className="mt-1 text-xs text-text-secondary-light dark:text-text-secondary-dark">
              {flight.position ? t('drawer.position', { code: standDisplayCode(flight.position) }) : t('drawer.noPosition')} · {flight.terminal ? flight.terminal.name : t('drawer.noTerminal')}
            </p>
          </Section>

          <Section title={t('drawer.agents')}>
            <ResourceList items={flight.assignedAgents ?? []} emptyLabel={t('drawer.noAgents')}>
              {agent => <li key={agent.assignmentId}>{agent.displayName} <span className="font-mono text-xs text-text-secondary-light dark:text-text-secondary-dark">{agent.employeeNumber}{agent.positionCode ? ` · ${agent.positionCode}` : ''}</span>
                {agent.unfitReasons?.length > 0 && <span className="mt-0.5 block text-xs font-semibold text-status-danger">
                  {t('drawer.unfit', { reasons: reasonTexts(agent.unfitReasons, agent.missingPermits, reason => {
                    const label = t(`drawer.unfitReasons.${reason}`);
                    return label === `drawer.unfitReasons.${reason}` ? t('drawer.unfitReasons.other') : label;
                  }, names => t('drawer.unfitReasons.missingPermit', { names })).join(', ') })}</span>}</li>}
            </ResourceList>
            <ReleaseAgent flight={flight} onReleased={onAgentReleased} onStale={onStale} />
          </Section>

          {/* Each keyed by its flight, so its state resets when OCC opens another one; the prefixes keep the two
              sibling keys apart (one shared key made React warn and could drop or duplicate a section). */}
          <HandoverAgent key={`handover-${flight.turnaroundId}`} flight={flight} onHandedOver={onAgentHandedOver}
            onStale={onStale} />

          {flight.operation?.id && <AttendanceSection key={`attendance-${flight.turnaroundId}`} flight={flight}
            dataRevision={dataRevision} />}

          {/* 3-G: OCC follows and manages the operation's live incidents from the flight too. */}
          {flight.operation?.id && <OperationIncidentsPanel operationId={flight.operation.id} refreshToken={dataRevision} />}

          <Section title={t('drawer.equipment')}>
            <ResourceList items={flight.assignedEquipment ?? []} emptyLabel={t('drawer.noEquipment')}>
              {equipment => <li key={equipment.assignmentId}>{equipment.assetCode} · {equipment.equipmentTypeName} <span className="text-xs text-text-secondary-light dark:text-text-secondary-dark">({equipmentStatusLabel(equipment.status, language)})</span></li>}
            </ResourceList>
          </Section>

          <Section title={t('drawer.services')}>
            <ResourceList items={flight.assignedServices ?? []} emptyLabel={t('drawer.noServices')}>
              {service => <li key={service.id}>{service.code} · {service.name} <span className="font-mono text-xs text-text-secondary-light dark:text-text-secondary-dark">{t('drawer.serviceQuantity', { executed: service.executedQuantity, contracted: service.contractedQuantity, unit: unitLabel(service.billingUnit) })}</span></li>}
            </ResourceList>
          </Section>

          <FlightChanges flight={flight} onChangeFlight={onChangeFlight} />

          <Section title={t('drawer.occAssignment')}>
            <OccShiftPanel flight={flight} optionsState={optionsState} requestedAgent={shiftRequest}
              onProgrammed={onShiftProgrammed} onStale={onStale} />
            <OccAssignmentPanel
              optionsState={optionsState}
              assignmentState={assignmentState}
              assignable={isInitialAssignmentAvailable}
              onAssign={onAssign}
              onRetryOptions={onRetryOptions}
              onScheduleShift={isShiftPanelAvailable(flight, optionsState) ? requestShift : undefined}
            />
          </Section>
        </div>
      </aside>
    </>
  );
}
