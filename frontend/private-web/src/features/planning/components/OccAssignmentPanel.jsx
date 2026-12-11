import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '../../../i18n/LanguageScope';
import { billingUnitQuantity } from '../../../services/billingUnits';
import { planningMessages, supportReference } from '../planningMessages';
import AppLink from '../../../components/AppLink';
import { coverageHref } from '../../position-coverage/coverageLink';
import { eligibilitySummary, ineligibleActions, orderedReasons, reasonTexts } from '../planningMappers';

// «Asignar mentor en Cobertura de posiciones» (10-dic) opens the coverage of the flight's day, in the terminal of its
// stand, with the trainee already chosen, so OCC only adds the mentor and the stands.
const mentorCoverageHref = (turnaround, agent) => coverageHref({ date: turnaround?.operationDate,
  terminal: turnaround?.stand?.terminal?.code, agentId: agent.id });
const NO_ELIGIBLE_AGENTS = 'assignment.noEligibleAgents';
const AGENT_NOT_ELIGIBLE = 'agent-not-eligible';

function EmptyValue({ children }) {
  return <p className="text-sm text-text-secondary-light dark:text-text-secondary-dark">{children}</p>;
}

function OptionsFailure({ state, onRetry }) {
  const { t } = useTranslation(planningMessages);
  if (state.status === 'unauthorized') {
    return <p role="alert" className="text-sm text-status-danger">{t('assignment.sessionExpired')}</p>;
  }

  if (state.status === 'forbidden') {
    return <p role="alert" className="text-sm text-status-danger">{t('assignment.forbidden')}</p>;
  }

  return (
    <div role="alert" className="space-y-2 rounded-xl border border-status-warning/30 bg-status-warning/10 p-3">
      <p className="text-xs font-semibold text-status-warning">
        {state.reason === 'options-conflict'
          ? t('assignment.optionsConflict')
          : [t('assignment.optionsError'), supportReference(t, state.error)].filter(Boolean).join(' ')}
      </p>
      {state.recoverable && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded text-xs font-semibold text-accent-600 hover:underline focus:outline-none focus:ring-2 focus:ring-accent-600 focus:ring-offset-2"
        >
          {t('assignment.retry')}
        </button>
      )}
    </div>
  );
}

function assignmentBlocker({ assignable, contract, services, agents, eligibleAgents, etag, isCharter }) {
  if (!assignable) return 'assignment.notAssignable';
  // A charter has no contract: the agent adds its services on the ramp (ADR-0033).
  if (!isCharter && !contract) return 'assignment.noContractBlocker';
  if (!isCharter && services.length === 0) return 'assignment.noServicesBlocker';
  // CN-62/63: with candidates but none eligible, the list itself says so and points at «No elegibles».
  if (eligibleAgents.length === 0) return agents.length > 0 ? NO_ELIGIBLE_AGENTS : 'assignment.noEligibleBlocker';
  if (!etag) return 'assignment.noEtagBlocker';
  return null;
}

/** «N elegibles · M no elegibles: 3 sin habilitación vigente, 1 sin turno compatible» (CN-62/63). */
function EligibilitySummary({ agents }) {
  const { t } = useTranslation(planningMessages);
  if (agents.length === 0) return null;
  const summary = eligibilitySummary(agents);
  const groupLabels = t('assignment.summaryGroups');
  const groupOne = t('assignment.summaryGroupsOne');
  const groups = summary.groups.map(({ group, count }) => t('assignment.summaryGroup', {
    count, group: (count === 1 ? groupOne[group] : null) ?? groupLabels[group] ?? groupLabels.unknown,
  })).join(', ');
  const eligible = summary.eligible === 1 ? t('assignment.eligibleOne')
    : t('assignment.eligibleMany', { count: summary.eligible });
  const ineligible = summary.ineligible === 1 ? t('assignment.ineligibleOne')
    : t('assignment.ineligibleMany', { count: summary.ineligible });
  return (
    <p data-testid="occ-eligibility-summary" className="text-xs text-text-secondary-light dark:text-text-secondary-dark">
      <span className="font-semibold text-ink-900 dark:text-text-primary-dark">{eligible}</span>
      {summary.ineligible > 0 && <> · {ineligible}: {groups}</>}
    </p>
  );
}

const ACTION_CLASS = 'inline-flex min-h-9 items-center rounded-lg border border-accent-600/40 px-3 text-[11px] ' +
  'font-semibold text-accent-600 hover:bg-accent-600/10 focus:outline-none focus:ring-2 focus:ring-accent-600 ' +
  'focus:ring-offset-2';

function IneligibleAction({ action, agent, turnaround, onScheduleShift }) {
  const { t } = useTranslation(planningMessages);
  const label = t(`assignment.actions.${action}`);
  if (action === 'scheduleShift') {
    if (!onScheduleShift) return null;
    return (
      <button type="button" onClick={() => onScheduleShift(agent.id)}
        aria-label={`${label} · ${agent.displayName}`} className={ACTION_CLASS}>
        {label}
      </button>
    );
  }
  if (action === 'mentor') {
    return <AppLink href={mentorCoverageHref(turnaround, agent)} className={ACTION_CLASS}>{label}</AppLink>;
  }
  return <p className="text-[11px] leading-relaxed text-text-secondary-light dark:text-text-secondary-dark">{label}</p>;
}

/** The agents who cannot be assigned, collapsed: each with all its reasons and what OCC can do (CN-62/63). */
function IneligibleAgents({ agents, turnaround, onScheduleShift }) {
  const { t } = useTranslation(planningMessages);
  if (agents.length === 0) return null;
  const reasonLabels = t('assignment.reasons');
  return (
    <details className="group rounded-xl border border-black/10 dark:border-white/10">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-xl px-3 text-xs font-semibold text-ink-900 focus:outline-none focus:ring-2 focus:ring-accent-600 dark:text-text-primary-dark">
        {t('assignment.ineligibleTitle', { count: agents.length })}
        <span aria-hidden="true" className="text-text-secondary-light transition-transform group-open:rotate-180 dark:text-text-secondary-dark">▾</span>
      </summary>
      <div className="space-y-2 border-t border-black/5 px-3 pb-3 pt-2 dark:border-white/5">
        <p className="text-[11px] text-text-secondary-light dark:text-text-secondary-dark">{t('assignment.ineligibleHint')}</p>
        <ul className="space-y-2">
          {agents.map(agent => {
            const reasons = reasonTexts(orderedReasons(agent.eligibilityReasons), agent.missingPermits,
              reason => reasonLabels[reason] ?? t('assignment.unknownReason'),
              names => t('assignment.missingPermit', { names }));
            const actions = ineligibleActions(agent);
            return (
              <li key={agent.id} data-testid="occ-ineligible-agent"
                className="rounded-lg border border-black/5 bg-black/[0.025] p-2.5 dark:border-white/5 dark:bg-white/[0.025]">
                <p className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold">{agent.displayName}</span>
                  <span className="font-mono text-[10px] text-text-secondary-light dark:text-text-secondary-dark">{agent.employeeNumber}</span>
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed text-status-warning">
                  {(reasons.length ? reasons : [t('assignment.unknownReason')]).map(text => <li key={text}>{text}</li>)}
                </ul>
                {actions.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {actions.map(action => (
                      <IneligibleAction key={action} action={action} agent={agent} turnaround={turnaround}
                        onScheduleShift={onScheduleShift} />
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}

/** «Ana Pérez ya no es elegible: Turno no compatible, Le falta: Carnet AILA» (CN-62); generic without reasons. */
function AssignmentError({ assignmentState, agentName }) {
  const { t } = useTranslation(planningMessages);
  const error = assignmentState.error;
  let message = [error?.message ?? t('assignment.submitError'), supportReference(t, error)].filter(Boolean).join(' ');
  if (assignmentState.reason === AGENT_NOT_ELIGIBLE) {
    const reasonLabels = t('assignment.reasons');
    const reasons = reasonTexts(orderedReasons(error?.reasons ?? []), error?.missingPermits,
      reason => reasonLabels[reason] ?? t('assignment.unknownReason'),
      names => t('assignment.missingPermit', { names })).join(', ');
    const agent = agentName ?? t('assignment.theAgent');
    message = reasons ? t('assignment.agentNotEligible', { agent, reasons })
      : t('assignment.agentNotEligibleGeneric', { agent });
  }
  return (
    <p role="alert" data-testid="occ-assignment-error"
      className="rounded-xl border border-status-danger/25 bg-status-danger/10 p-3 text-xs text-status-danger">
      {message}
    </p>
  );
}

export default function OccAssignmentPanel({
  optionsState,
  assignmentState,
  assignable = true,
  onAssign,
  onRetryOptions,
  onScheduleShift,
}) {
  const { t, locale } = useTranslation(planningMessages);
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const optionVersion = `${optionsState.data?.turnaround?.id ?? ''}|${optionsState.etag ?? ''}`;

  // The agent of the last submit, so a refusal names it even after the re-read drops it from the list (CN-62).
  const [submittedAgentName, setSubmittedAgentName] = useState(null);
  const handledErrorRef = useRef(null);
  const assignmentError = assignmentState.error;
  const refusedAsIneligible = assignmentState.status === 'error' && assignmentState.reason === AGENT_NOT_ELIGIBLE;

  useEffect(() => {
    setSelectedAgentId('');
  }, [optionVersion]);

  // CN-62: once per refusal, the selection clears and the options are read again under the server's current rules.
  useEffect(() => {
    if (!refusedAsIneligible || !assignmentError || handledErrorRef.current === assignmentError) return;
    handledErrorRef.current = assignmentError;
    setSelectedAgentId('');
    onRetryOptions?.();
  }, [refusedAsIneligible, assignmentError, onRetryOptions]);

  if (!assignable) {
    return (
      <div className="space-y-3">
        <p role="status" className="rounded-xl border border-status-warning/25 bg-status-warning/10 p-3 text-xs text-status-warning">
          {t('assignment.notAssignable')}
        </p>
        <button
          type="button"
          disabled
          className="w-full cursor-not-allowed rounded-xl bg-accent-600 px-4 py-3 text-sm font-semibold text-white opacity-45"
        >
          {t('assignment.submit')}
        </button>
      </div>
    );
  }

  if (optionsState.status === 'idle' || optionsState.status === 'loading') {
    return (
      <p role="status" className="animate-pulse text-sm text-text-secondary-light dark:text-text-secondary-dark">
        {t('assignment.loading')}
      </p>
    );
  }

  if (['unauthorized', 'forbidden', 'error'].includes(optionsState.status)) {
    return <OptionsFailure state={optionsState} onRetry={onRetryOptions} />;
  }

  const { contract = null, services = [], agents = [], isCharter = false } = optionsState.data ?? {};
  const eligibleAgents = agents.filter(agent => agent.eligible === true);
  const ineligibleAgents = agents.filter(agent => agent.eligible !== true);
  const blocker = assignmentBlocker({
    assignable,
    contract,
    services,
    agents,
    eligibleAgents,
    etag: optionsState.etag,
    isCharter,
  });
  const isSubmitting = assignmentState.status === 'submitting';
  const canSubmit = !blocker && Boolean(selectedAgentId) && !isSubmitting;

  function submitAssignment(event) {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmittedAgentName(agents.find(agent => agent.id === selectedAgentId)?.displayName ?? null);
    onAssign(selectedAgentId);
  }

  return (
    <form
      onSubmit={submitAssignment}
      aria-label={t('assignment.formLabel')}
      aria-busy={isSubmitting}
      className="space-y-4"
    >
      <div className="overflow-hidden rounded-2xl border border-ink-900/10 bg-white shadow-sm dark:border-white/10 dark:bg-white/[0.025]">
        <div className="border-l-4 border-signal-500 bg-ink-900/[0.035] px-4 py-3 dark:bg-white/[0.035]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-signal-500">
                {t('assignment.manifest')}
              </p>
              <p className="mt-1 text-sm font-semibold text-ink-900 dark:text-text-primary-dark">
                {t('assignment.manifestTitle')}
              </p>
            </div>
            <span className="rounded-full border border-status-success/25 bg-status-success/10 px-2 py-1 text-[10px] font-semibold text-status-success">
              {t('assignment.synced')}
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-text-secondary-light dark:text-text-secondary-dark">
            {t('assignment.manifestHint')}
          </p>
        </div>

        <div className="space-y-4 p-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-text-secondary-light dark:text-text-secondary-dark">
              {t('assignment.contract')}
            </p>
            {isCharter ? (
              <p className="mt-1 rounded-lg border border-status-warning/30 bg-status-warning/10 p-2 text-sm text-status-warning">
                {t('assignment.charter')}
              </p>
            ) : contract ? (
              <p className="mt-1 text-sm font-medium">
                {contract.code} <span className="text-text-secondary-light dark:text-text-secondary-dark">{t('assignment.contractVersion', { version: contract.version, currency: contract.currencyCode })}</span>
              </p>
            ) : (
              <EmptyValue>{t('assignment.noContract')}</EmptyValue>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between gap-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-text-secondary-light dark:text-text-secondary-dark">
                {t('assignment.services')}
              </p>
              {services.length > 0 && (
                <span className="font-mono text-[10px] text-text-secondary-light dark:text-text-secondary-dark">
                  {t(services.length === 1 ? 'assignment.lineOne' : 'assignment.lineMany', { count: services.length })}
                </span>
              )}
            </div>
            {services.length === 0 ? (
              <EmptyValue>{t(isCharter ? 'assignment.charterServices' : 'assignment.noServices')}</EmptyValue>
            ) : (
              <ol className="mt-2 divide-y divide-black/5 border-y border-black/5 dark:divide-white/5 dark:border-white/5">
                {services.map((service, index) => (
                  <li key={service.id} className="grid grid-cols-[1.75rem_1fr_auto] items-start gap-2 py-2.5">
                    <span className="font-mono text-[10px] font-semibold text-signal-500">{String(index + 1).padStart(2, '0')}</span>
                    <span className="text-xs">
                      <strong>{service.code}</strong> · {service.name}
                    </span>
                    {/* N21: the minimum with its unit in words («1 hora», «2 operaciones»), never the unit code. */}
                    <span className="whitespace-nowrap font-mono text-[10px] text-text-secondary-light dark:text-text-secondary-dark">
                      {billingUnitQuantity(service.minimumQuantity, service.billingUnit, locale)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <p className="mt-2 text-[11px] text-text-secondary-light dark:text-text-secondary-dark">
              {t('assignment.servicesHint')}
            </p>
          </div>
        </div>
      </div>

      <fieldset disabled={isSubmitting || Boolean(blocker)} className="space-y-2">
        <legend className="text-[10px] font-semibold uppercase tracking-[0.14em] text-text-secondary-light dark:text-text-secondary-dark">
          {t('assignment.rampAgent')}
        </legend>
        <EligibilitySummary agents={agents} />
        {agents.length === 0 ? (
          <EmptyValue>{t('assignment.noCandidates')}</EmptyValue>
        ) : eligibleAgents.length === 0 ? (
          <p role="status" className="rounded-xl border border-status-warning/25 bg-status-warning/10 p-3 text-xs text-status-warning">
            {t(NO_ELIGIBLE_AGENTS)}
          </p>
        ) : (
          // CN-62/63: only the agents OCC can assign; the others wait in «No elegibles» with their reasons.
          <div className="space-y-2">
            {eligibleAgents.map(agent => {
              const isSelected = selectedAgentId === agent.id;
              return (
                <label
                  key={agent.id}
                  className={`block rounded-xl border px-3 py-3 transition-colors ${
                    isSelected
                      ? 'border-accent-600 bg-accent-600/[0.06] ring-1 ring-accent-600'
                      : 'cursor-pointer border-black/10 hover:border-accent-600/45 dark:border-white/10'
                  }`}
                >
                  <span className="flex items-start gap-3">
                    <input
                      type="radio"
                      name="occ-assignment-agent"
                      value={agent.id}
                      checked={isSelected}
                      disabled={isSubmitting || Boolean(blocker)}
                      onChange={() => setSelectedAgentId(agent.id)}
                      className="mt-0.5 h-4 w-4 accent-accent-600 focus:ring-2 focus:ring-accent-600 focus:ring-offset-2"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold">{agent.displayName}</span>
                        <span className="rounded-full bg-status-success/10 px-2 py-0.5 text-[10px] font-semibold text-status-success">
                          {t('assignment.eligible')}
                        </span>
                      </span>
                      <span className="mt-0.5 block font-mono text-[10px] text-text-secondary-light dark:text-text-secondary-dark">
                        {agent.employeeNumber}
                      </span>
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </fieldset>

      {/* Outside the fieldset: its actions stay usable while no agent can be assigned. */}
      <IneligibleAgents agents={ineligibleAgents} turnaround={optionsState.data?.turnaround}
        onScheduleShift={onScheduleShift} />

      {blocker && blocker !== NO_ELIGIBLE_AGENTS && (
        <p role="status" className="rounded-xl border border-status-warning/25 bg-status-warning/10 p-3 text-xs text-status-warning">
          {t(blocker)}
        </p>
      )}

      {assignmentState.status === 'error' && (
        <AssignmentError assignmentState={assignmentState} agentName={submittedAgentName} />
      )}

      <button
        type="submit"
        disabled={!canSubmit}
        className="w-full rounded-xl bg-accent-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-accent-600/90 focus:outline-none focus:ring-2 focus:ring-accent-600 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-45"
      >
        {isSubmitting ? t('assignment.submitting') : t('assignment.submit')}
      </button>
    </form>
  );
}
