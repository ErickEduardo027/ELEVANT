import { useId, useMemo } from 'react';
import AppLink from '../../components/AppLink';
import { useTranslation } from '../../i18n/LanguageScope';
import { useOptionalDepartmentAccess } from '../access/DepartmentAccessContext';
import { OccTextField } from '../occ-ui/OccField';
import { coverageMessages } from './coverageMessages';
import { classifyAgents, classifyMentors, resolveWindow } from './coverageEligibility';
import {
  agentReasons, mentorReasons, outsideReason, shiftText, unavailableReason,
} from './coverageExplanations';

// The pieces of «Asignar posiciones» that say who can take a coverage and why the others cannot (10 de diciembre de
// 2026): the hours («Desde», «Hasta») with their warnings, the options of «Agente» and «Mentor», and «¿Falta alguien?»
// at the foot of the list of agents.

const LINK = 'font-semibold text-occ-accent underline underline-offset-2';
const PROBLEM = 'text-xs font-medium text-occ-danger';
const NOTE = 'text-xs text-occ-text';
const HINT = 'text-xs text-occ-muted';
const shiftOf = agent => ({ startsAt: agent.shiftStartsAt, endsAt: agent.shiftEndsAt });
// A window the mentor can be judged against: the typed hours, unless they are incomplete or invalid.
const MENTOR_WINDOW_PROBLEMS = new Set([null, 'outsideShift']);

/**
 * What the form offers for the hours typed and the stands chosen (coverageEligibility.js):
 * - `span`, the coverage's window for the chosen agent (resolveWindow), what the command sends when hours are typed;
 * - `agentOptions` for OccComboboxField: «Disponibles» first, then the agents whose shift in another terminal the
 *   board cannot check (an API before 10-dic), then those on shift who lack something, disabled with their reasons;
 * - `missing`, who is not in the list and why, for «¿Falta alguien?»; `knowsUnavailable`, whether the board says who
 *   has no shift (unavailableAgents); `readsHours`, whether the list reads the hours typed (both, and valid for anyone);
 * - `mentorOptions`, those who may accompany a trainee first, the others disabled with their reasons.
 * The chosen agent always stays an option, so the field never shows less than what the form would send.
 */
export function useCoverageChoices({ board, terminal, date, from, until, standIds, agentId }) {
  const { t, locale } = useTranslation(coverageMessages);
  // The form derives a new array of stands on every render: the list is worked out again only when they change.
  const standKey = standIds.join('|');
  return useMemo(() => {
    const chosen = standKey ? standKey.split('|') : [];
    const stands = board.stands.filter(stand => chosen.includes(stand.standId));
    const sorted = classifyAgents({ board, terminal, date, from, until, standIds: chosen,
      keep: agentId ? [agentId] : [] });
    const hintOf = agent => [shiftText(locale, agent, date), agent.isJunior && t('eligibility.junior'),
      agent.terminalId !== terminal.terminalId && t('eligibility.terminal', { code: agent.terminalCode })]
      .filter(Boolean).join(' · ');
    const agentOption = (entry, group, reasons) => ({ value: entry.agent.agentId, label: entry.agent.name,
      keywords: [entry.agent.employeeNumber], hint: hintOf(entry.agent), group,
      ...(reasons ? { disabled: true, reason: reasons } : {}) });
    const agentOptions = [
      ...sorted.available.filter(entry => !entry.otherTerminal)
        .map(entry => agentOption(entry, t('eligibility.groups.available'))),
      ...sorted.available.filter(entry => entry.otherTerminal)
        .map(entry => agentOption(entry, t('eligibility.groups.otherTerminal'))),
      ...sorted.blocked.map(entry => agentOption(entry, t('eligibility.groups.blocked'),
        agentReasons(t, locale, { entry, terminal, stands, date }))),
    ];
    const missing = [
      ...sorted.outside.map(entry => ({ id: entry.agent.agentId, name: entry.agent.name,
        employeeNumber: entry.agent.employeeNumber, reason: outsideReason(t, locale, entry, date) })),
      ...(board.unavailableAgents ?? []).map(item => ({ id: item.agentId, name: item.name,
        employeeNumber: item.employeeNumber, reason: unavailableReason(t, locale, item, date) })),
    ];

    const agent = board.agents.find(item => item.agentId === agentId) ?? null;
    const span = resolveWindow({ date, from, until, shift: agent ? shiftOf(agent) : null });
    let mentorOptions = [];
    if (agent) {
      const mentorWindow = span.startsAt && MENTOR_WINDOW_PROBLEMS.has(span.problem) ? span
        : resolveWindow({ date, shift: shiftOf(agent) });
      const mentors = classifyMentors({ board, agent, window: mentorWindow, date });
      mentorOptions = [...mentors.filter(entry => entry.eligible), ...mentors.filter(entry => !entry.eligible)]
        .map(entry => ({ value: entry.agent.agentId, label: entry.agent.name, keywords: [entry.agent.employeeNumber],
          hint: [shiftText(locale, entry.agent, date), entry.agent.isJunior && t('eligibility.junior')]
            .filter(Boolean).join(' · '),
          group: t(entry.eligible ? 'eligibility.groups.mentorAvailable' : 'eligibility.groups.mentorBlocked'),
          ...(entry.eligible ? {} : { disabled: true,
            reason: mentorReasons(t, locale, { entry, window: mentorWindow, date }) }) }));
    }
    const typed = resolveWindow({ date, from, until });
    return { span, agentOptions, missing, knowsUnavailable: Array.isArray(board.unavailableAgents),
      readsHours: typed.typed && typed.problem === null, mentorOptions };
  }, [board, terminal, date, from, until, standKey, agentId, t, locale]);
}

const hoursFormat = locale => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });

/** Which of the two fields a window's problem is about, and what the form says of it. */
function windowProblem(t, locale, span, agent, date) {
  switch (span.problem) {
    case 'missingStart': return { text: t('form.window.problems.missingStart'), fields: ['from'], polite: true };
    case 'missingEnd': return { text: t('form.window.problems.missingEnd'), fields: ['until'], polite: true };
    case 'sameTime': return { text: t('form.window.problems.sameTime'), fields: ['until'] };
    case 'tooLong': return {
      text: t(span.backwards ? 'form.window.problems.tooLongBackwards' : 'form.window.problems.tooLong',
        { hours: hoursFormat(locale).format(span.hours) }),
      fields: ['until'],
    };
    case 'outsideShift': {
      const start = Date.parse(span.startsAt);
      const end = Date.parse(span.endsAt);
      const shiftStart = Date.parse(agent.shiftStartsAt);
      const shiftEnd = Date.parse(agent.shiftEndsAt);
      const fields = [start < shiftStart || start >= shiftEnd ? 'from' : null,
        end > shiftEnd || end <= shiftStart ? 'until' : null].filter(Boolean);
      return { text: t('form.window.problems.outsideShift', { name: agent.name, shift: shiftText(locale, agent, date) }),
        fields: fields.length > 0 ? fields : ['from', 'until'] };
    }
    default: return null;
  }
}

/**
 * «Horario»: «Desde» and «Hasta», optional, inside the agent's shift (10-dic); `span` is the form's window for them.
 * Before anything is sent it says what is wrong with them (more than 16 h, the same time, outside the chosen agent's
 * shift, which it names: an alert on the field it is about) and, politely, what is still missing (one of the two) or
 * that the window ends the next day («+1»); without hours, the whole shift of the chosen agent.
 */
export function CoverageWindowFields({ from, until, onFromChange, onUntilChange, span, agent, date }) {
  const { t, locale } = useTranslation(coverageMessages);
  const hintId = useId();
  const noteId = useId();
  const alertId = useId();
  const problem = windowProblem(t, locale, span, agent, date);
  let note = problem?.polite ? problem.text : null;
  if (!problem && span.typed && span.startsNextDay) note = t('form.window.bothNextDay');
  else if (!problem && span.typed && span.endsNextDay) note = t('form.window.nextDay');
  const alert = problem && !problem.polite ? problem : null;
  const hint = !span.typed && agent ? t('form.window.wholeShift', { shift: shiftText(locale, agent, date) })
    : t('form.window.hint');
  const field = key => ({
    'aria-describedby': [hintId, note ? noteId : null, alert ? alertId : null].filter(Boolean).join(' '),
    'aria-invalid': alert?.fields.includes(key) ? true : undefined,
  });
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-xs font-medium text-occ-muted">{t('form.window.legend')}</legend>
      <div className="flex flex-wrap items-end gap-2">
        <OccTextField type="time" label={t('form.window.from')} className="w-32" value={from}
          onChange={event => onFromChange(event.target.value)} {...field('from')} />
        <OccTextField type="time" label={t('form.window.until')} className="w-32" value={until}
          onChange={event => onUntilChange(event.target.value)} {...field('until')} />
      </div>
      <div className="space-y-1">
        <p id={hintId} className={HINT}>{hint}</p>
        {/* Present always, so a screen reader hears each note that appears in it; an alert is heard as it appears. */}
        <div id={noteId} role="status" className={NOTE}>{note}</div>
        {alert ? <p key={alert.text} id={alertId} role="alert" className={PROBLEM}>{alert.text}</p> : null}
      </div>
    </fieldset>
  );
}

/**
 * «¿Falta alguien?» at the foot of the list of agents (10-dic): how many agents of the station are not in it, and,
 * unfolded, each one with why (their shift does not hold the hours typed, or the board's unavailableAgents), or the
 * general rule when the board does not say who has no shift; then where a shift is scheduled, with a link to
 * Planificación for the date. `open` lives in the form, so the list is placed again when it unfolds.
 */
export function MissingAgents({ missing, knowsUnavailable, typed, date, open, onToggle }) {
  const { t } = useTranslation(coverageMessages);
  const access = useOptionalDepartmentAccess();
  const panelId = useId();
  const count = missing.length;
  let label = t('missingAgents.toggle');
  if (count > 0) label = t(typed ? 'missingAgents.toggleWindow' : 'missingAgents.toggleDay', { count });
  return (
    <div className="flex flex-col gap-1.5" data-coverage-missing="">
      <button type="button" aria-expanded={open} aria-controls={panelId} onClick={onToggle}
        className={`self-start text-left ${LINK}`}>
        {label}
      </button>
      <div id={panelId} hidden={!open} className="flex flex-col gap-1.5">
        {count > 0 ? (
          // It scrolls past a few names: the keyboard reaches it to scroll it too (occ.css draws its focus).
          <ul aria-label={t('missingAgents.label')} tabIndex={0} className="flex max-h-36 flex-col gap-1 overflow-y-auto">
            {missing.map(item => (
              <li key={item.id}>
                <span className="font-semibold text-occ-text">{item.name}</span> · {item.employeeNumber}: {item.reason}
              </li>
            ))}
          </ul>
        ) : null}
        {count === 0 && knowsUnavailable ? <p>{t('missingAgents.none')}</p> : null}
        {knowsUnavailable ? null : <p>{t('missingAgents.rule')}</p>}
        <p>{t('missingAgents.howTo')}</p>
        {access?.can('operations.planning.read') ? (
          <AppLink href={`/admin-occ/planning?date=${encodeURIComponent(date)}`} className={`self-start ${LINK}`}>
            {t('missingAgents.planning')}
          </AppLink>
        ) : null}
      </div>
    </div>
  );
}
