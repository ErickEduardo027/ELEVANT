import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import AppLink from '../../components/AppLink';
import { useToast } from '../../hooks/useToast';
import { useTranslation } from '../../i18n/LanguageScope';
import { useOptionalDepartmentAccess } from '../access/DepartmentAccessContext';
import { createRefreshScheduler } from '../admin-occ/live/refreshScheduler';
import { useOccShellChannel } from '../admin-occ/shell/occShellContext';
import { useOccStation } from '../admin-occ/useOccStation';
import { OCC_CLASSES } from '../occ-ui/classes';
import OccButton, { occButtonClass } from '../occ-ui/OccButton';
import OccDataTable from '../occ-ui/OccDataTable';
import OccEmptyState from '../occ-ui/OccEmptyState';
import { OccComboboxField, OccTextField } from '../occ-ui/OccField';
import OccPanel, { OccRemoteView } from '../occ-ui/OccPanel';
import OccPlate from '../occ-ui/OccPlate';
import OccSegmented from '../occ-ui/OccSegmented';
import OccStatusLegend from '../occ-ui/OccStatusLegend';
import OccStatusPill from '../occ-ui/OccStatusPill';
import OccToastStack from '../occ-ui/OccToastStack';
import OccToolbar from '../occ-ui/OccToolbar';
import { formatClock } from '../occ-ui/occTime';
import { BUSINESS_TIME_ZONE, formatBusinessDate } from '../../services/businessDay';
import { createCommandKeyHolder } from '../../services/commandKeys';
import { standDisplayCode } from '../../services/standCodes';
import { stationDate } from '../../services/positionsMapService';
import {
  createOccCoverage, describeReasons, loadOccCoverage, releaseOccCoverage,
} from '../../services/occCoverageService';
import CoverageConfiguration from './CoverageConfiguration';
import { CoverageWindowFields, MissingAgents, useCoverageChoices } from './CoverageChoices';
import { CHECK, CHECKBOX, CoverageConfirm, CoverageProblem, MASTER_DETAIL, problemOf } from './CoverageParts';
import { STANDS_WITHOUT_VEHICLE, workingAgentIds } from './coverageEligibility';
import { dayWindowText, unavailableReason } from './coverageExplanations';
import { readCoverageLink } from './coverageLink';
import { coverageMessages } from './coverageMessages';
import { orderCoverageBoard } from './coverageOrder';
import {
  coverageCandidate, coverageProblems, precheckProblems, refusedHeadline, standCoverage,
} from './coverageProblems';
import { useFocusFallback } from './useFocusFallback';

// Template C of the design («Mesa de trabajo»): the toolbar with the page title and the date, the terminal and the view
// as segmented controls, then the board at the left and the form docked at the right from 1280 px (MASTER_DETAIL).
// The states of the page without a board (loading, refused, failed, without terminals) sit on one panel slab.
const STATE_SLAB = 'rounded-md border border-occ-line bg-occ-panel text-occ-text';
// The lists whose refresh failed stay on screen, dimmed as OccRemoteView does (design D26).
const STALE = 'opacity-70';
// A stand to hand to the agent: a toggle with its code in the identifiers' face, chosen = cyan on its soft slab.
const STAND_TOGGLE = 'inline-flex h-8 min-w-12 items-center justify-center gap-1 rounded border px-2 font-mono text-sm '
  + 'font-semibold [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11';
const STAND_ON = 'border-occ-accent bg-occ-accent-soft text-occ-accent';
const STAND_OFF = 'border-occ-line-strong text-occ-text hover:bg-occ-panel-raised';
// A stand someone already covers in those hours (10-dic): its joint is dashed, and the list under the stands says who
// and until when.
const STAND_COVERED = 'border-dashed';
// The tone of each mark the boards draw, read by their pills and by their legends, so a legend shows the board's own
// shapes: an attribute of a stand («Puente», «Estrecho») is a plain mark, the hollow circle; a deactivated stand is
// out of service, the slashed circle; and a coverage that reinforces stands already covered is a plain mark too.
// G1: a coverage OCC has just assigned is live (the filled circle) for a few seconds; a released one is out of service.
const MARK_TONES = Object.freeze({ attribute: 'neutral', inactive: 'muted', reinforcement: 'neutral', recent: 'active',
  released: 'muted' });
// How long a new coverage says «Recién asignada».
const RECENT_MS = 8000;
// How long a notice of the screen stays in the OCC's stack (a command that went through).
const NOTICE_MS = 6000;

// G1: the dates in the station's time as AVIAM writes them (N36): «20/11/2026», and «20/11» before a window.
const stationDay = value => formatBusinessDate(value, { timeZone: BUSINESS_TIME_ZONE });
const stationDayMonth = value => stationDay(value).slice(0, 5);
const standCodes = stands => stands.map(stand => standDisplayCode(stand.code)).join(', ');

/** What a coverage covers, «20/11 06:00–14:00»; a window that ends the next day names both days. */
function coveredWindow(t, coverage, locale) {
  const day = stationDayMonth(coverage.startsAt);
  const endDay = stationDayMonth(coverage.endsAt);
  return t(endDay === day ? 'board.window' : 'board.windowOvernight', { day, endDay,
    start: formatClock(coverage.startsAt, locale, BUSINESS_TIME_ZONE), end: formatClock(coverage.endsAt, locale, BUSINESS_TIME_ZONE) });
}

/** When and by whom OCC assigned a coverage, «20/11/2026 09:41 · Alex Operations»; null while the board does not say. */
function assignedLine(t, coverage, locale) {
  if (!coverage.assignedAt || !coverage.assignedByName) return null;
  return t('board.assigned', { date: stationDay(coverage.assignedAt),
    time: formatClock(coverage.assignedAt, locale, BUSINESS_TIME_ZONE), name: coverage.assignedByName });
}

const instantOrNone = value => {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
};
const descending = (left, right) => (left === right ? 0 : left < right ? 1 : -1);

/**
 * «Asignación más reciente» (G1): what OCC has just assigned first, then the latest assignment; rows without one keep
 * their order (the sort is stable), so the stands nobody covers stay in natural order at the bottom.
 */
const byRecentAssignment = rank => (left, right) => descending(rank(left).recent, rank(right).recent)
  || descending(rank(left).at, rank(right).at);

/**
 * The board a command answers does not say who assigned each coverage (G1): it keeps what the last read said of the
 * coverages it already knew, and the released ones, until the next read.
 */
function withKnownAssignments(next, previous) {
  if (!next || !previous) return next;
  const known = new Map((previous.coverages ?? []).map(item => [item.id, item]));
  return {
    ...next,
    coverages: (next.coverages ?? []).map(item => {
      const before = known.get(item.id);
      return item.assignedAt || !before?.assignedAt ? item
        : { ...item, assignedAt: before.assignedAt, assignedByName: before.assignedByName };
    }),
    releasedCoverages: next.releasedCoverages ?? previous.releasedCoverages,
  };
}

// What a read with includeEligibility adds to the board (10-dic), by agent, by stand and for the board.
const AGENT_ELIGIBILITY_KEYS = Object.freeze(['permits', 'airportPermitValidUntil', 'driverLicenseValidUntil',
  'bridgeQualificationValidUntil', 'terminalIds']);

/**
 * Nor does it say what the form needs to explain each choice (10-dic): the permits and scopes of each agent, the
 * permits each stand requires and who has no shift. A coverage command changes none of them, so the board keeps what
 * the last read of the same station and date said, until the next read. Only a key the last read had is carried: an
 * agent without an expiry had no such document.
 */
function withKnownEligibility(next, previous) {
  if (!next || !previous || next.stationId !== previous.stationId || next.date !== previous.date) return next;
  if (!Array.isArray(previous.unavailableAgents) || Array.isArray(next.unavailableAgents)) return next;
  const agents = new Map((previous.agents ?? []).map(item => [item.agentId, item]));
  const stands = new Map((previous.stands ?? []).map(item => [item.standId, item]));
  return {
    ...next,
    agents: (next.agents ?? []).map(item => {
      const before = agents.get(item.agentId);
      if (!before) return item;
      const carried = Object.fromEntries(AGENT_ELIGIBILITY_KEYS.filter(key => before[key] !== undefined)
        .map(key => [key, before[key]]));
      return { ...carried, ...item };
    }),
    stands: (next.stands ?? []).map(item => {
      const before = stands.get(item.standId);
      return item.requiredPermits || !before?.requiredPermits ? item : { ...item, requiredPermits: before.requiredPermits };
    }),
    unavailableAgents: previous.unavailableAgents,
  };
}

/**
 * What a refused coverage says (10-dic). A refusal of the rules (422) names the stands, the agent and the hours, then
 * each reason with the board's data: the board read after the refusal once it comes, so a stand another seat covered
 * meanwhile is named with who covers it and until when. A 404 says what may have gone; any other failure is the
 * service's sentence (a body the API would refuse names the field to check, «Revisa …»).
 */
function refusalOf(t, locale, { refusal, board, terminal }) {
  const { failure, command, before } = refusal;
  const candidate = coverageCandidate({ board, terminal, command, before });
  if (failure?.status === 422 && failure.reasons?.length > 0) {
    return {
      message: refusedHeadline(t, locale, candidate),
      items: coverageProblems(t, locale, { codes: failure.reasons, missingPermits: failure.missingPermits ?? [],
        candidate, coverages: board.coverages, fallback: code => describeReasons([code])[0] ?? null }),
    };
  }
  if (failure?.status === 404) {
    return { message: t('problems.notFound', { agent: candidate.agentName ?? t('problems.theAgent'),
      stands: standCodes(candidate.stands), terminal: terminal.code }) };
  }
  return problemOf(failure);
}

/** The conditions of the chosen agent, each with its glyph and its word: what blocks a coverage asks for attention. */
function AgentConditions({ agent }) {
  const { t } = useTranslation(coverageMessages);
  const conditions = [
    agent.isJunior && { key: 'junior', tone: 'attention', label: t('form.badges.junior') },
    { key: 'license', tone: agent.hasDriverLicense ? 'active' : 'neutral',
      label: t(agent.hasDriverLicense ? 'form.badges.license' : 'form.badges.noLicense') },
    { key: 'bridge', tone: agent.hasBridgeQualification ? 'active' : 'neutral',
      label: t(agent.hasBridgeQualification ? 'form.badges.bridge' : 'form.badges.noBridge') },
    !agent.hasAirportPermit && { key: 'permit', tone: 'attention', label: t('form.badges.permitExpired') },
    agent.isAbsent && { key: 'absent', tone: 'attention', label: t('form.badges.absent') },
  ].filter(Boolean);
  return (
    <ul aria-label={t('form.badges.label')} className="flex flex-wrap gap-x-3 gap-y-1.5">
      {conditions.map(item => <li key={item.key}><OccStatusPill size="sm" tone={item.tone} label={item.label} /></li>)}
    </ul>
  );
}

/**
 * Nobody has a shift that day at the station (10-dic): nothing to assign, so the panel says so, where the shifts are
 * scheduled with the way to Planificación for the date, and who is not on the list and why when the board says it.
 */
function NoAgents({ board, date }) {
  const { t, locale } = useTranslation(coverageMessages);
  const access = useOptionalDepartmentAccess();
  const unavailable = board.unavailableAgents ?? [];
  return (
    <div className="flex flex-col gap-3 p-3">
      <OccEmptyState title={t('form.noAgents')} description={t('missingAgents.howTo')}
        action={access?.can('operations.planning.read') ? (
          <AppLink href={`/admin-occ/planning?date=${encodeURIComponent(date)}`} className={occButtonClass()}>
            {t('missingAgents.planning')}
          </AppLink>
        ) : null} />
      {unavailable.length > 0 && (
        <ul aria-label={t('missingAgents.label')} className="flex flex-col gap-1 text-xs text-occ-muted">
          {unavailable.map(item => (
            <li key={item.agentId}>
              <span className="font-semibold text-occ-text">{item.name}</span> · {item.employeeNumber}:{' '}
              {unavailableReason(t, locale, item, date)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * What the form says when the agent a link asked for (10-dic, `?agent=`) is not on the board's list: who and why, from
 * the board's unavailableAgents, or the list's rule when the board does not say who has no shift (an API before 10-dic).
 */
function LinkedAgentNote({ board, agentId, date }) {
  const { t, locale } = useTranslation(coverageMessages);
  const item = (board.unavailableAgents ?? []).find(entry => entry.agentId === agentId);
  return (
    <p role="status" className="text-xs text-occ-text">
      {item ? t('link.agentUnavailable', { name: item.name, reason: unavailableReason(t, locale, item, date) })
        : t('link.agentUnknown')}
    </p>
  );
}

/**
 * Why «Agente» or «Mentor» went empty on their own (11-dic): a read of the board no longer lists whom the form showed
 * there, `person`, with nothing pressed. Who and why, as LinkedAgentNote says it.
 */
function DroppedNote({ board, person, date }) {
  const { t, locale } = useTranslation(coverageMessages);
  const item = (board.unavailableAgents ?? []).find(entry => entry.agentId === person.agentId);
  return (
    <p role="status" className="text-xs text-occ-text">
      {item ? t('dropped.agentUnavailable', { name: item.name, reason: unavailableReason(t, locale, item, date) })
        : t('dropped.agentUnknown', { name: person.name })}
    </p>
  );
}

/**
 * Form to hand an agent their stands for the shift, or for some hours of it («Desde», «Hasta», 10-dic); the server
 * applies Pillier's rules. The form already applies them with the board (coverageEligibility.js): «Agente» lists first
 * who is available for those hours, explains on each of the others what they lack, and «¿Falta alguien?» says who is
 * not in the list and why. «Asignar posiciones» says everything the coverage still lacks, by name (coverageProblems.js),
 * the stands someone already covers are marked with who and until when, and a refusal names the stands, the agent and
 * the hours. One intent keeps its Idempotency-Key while OCC retries the same coverage after an uncertain answer (3-J),
 * so a lost answer never turns into «El agente ya cubre posiciones en ese horario»: the board read meanwhile may
 * already show that very coverage, so until it is answered the server decides, not the form's check. `initialAgentId`
 * is the agent a link opened the screen with (`?agent=`, 10-dic): chosen from the start, or explained while the board
 * does not list them; `onLinkUsed` says when OCC chose someone or assigned a coverage, and the link asks for no one.
 * An agent or a mentor a later read takes off the list is named beside their field, with why (DroppedNote).
 */
function CoverageForm({ board, terminal, date: shownDate, initialAgentId = '', onLinkUsed, onDone, onStale }) {
  const { t, locale } = useTranslation(coverageMessages);
  // The shifts, coverages and hours of the form are those of the board's date: what it sends is what it shows.
  const date = board.date ?? shownDate;
  const bridgeMarkId = useId();
  const limitId = useId();
  const coveredId = useId();
  const stands = board.stands.filter(stand => stand.terminalId === terminal.terminalId && stand.isActive);
  const [agentId, setAgentId] = useState(initialAgentId);
  // Whose stands, mentor and vehicle are on the form: the last agent it showed as chosen (`{ agentId, name }`), also
  // once «Agente» is empty (a text that names no one, or a re-read that no longer lists them). Nobody until then, and
  // after a success.
  const [draftAgent, setDraftAgent] = useState(null);
  const [picked, setSelected] = useState([]);
  // The mentor as chosen, `{ agentId, name }`: their name outlives the board that listed them.
  const [mentor, setMentor] = useState(null);
  const [vehicle, setVehicle] = useState('');
  const [reinforcement, setReinforcement] = useState(false);
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  const [missingOpen, setMissingOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // The last refused attempt: `{ failure, command, before }`, said with the board on screen (refusalOf).
  const [refusal, setRefusal] = useState(null);
  const creation = useRef(createCommandKeyHolder());
  // The last command sent, while its answer is unknown: what `creation` keeps its key for.
  const [unanswered, setUnanswered] = useState(null);
  // «Asignar posiciones» has nothing to send after a success, and may not be pressed again after a refusal whose
  // re-read says why: the keyboard goes on from the top of the form.
  const topRef = useRef(null);
  useFocusFallback(busy, topRef);
  // An agent or a mentor a re-read no longer lists is no longer chosen: the form never sends what it does not show.
  const agent = board.agents.find(item => item.agentId === agentId) ?? null;
  const chosenAgentId = agent ? agentId : '';
  // Adjusted while rendering: an agent of a link the board never listed had nothing chosen for them.
  if (agent && draftAgent?.agentId !== agentId) setDraftAgent({ agentId, name: agent.name });
  const listsMentor = board.agents.some(item => item.agentId === mentor?.agentId);
  const chosenMentorId = listsMentor && mentor.agentId !== chosenAgentId ? mentor.agentId : '';
  const max = terminal.maxStandsPerAgent;
  // CN-11: never more stands than the terminal allows, and only stands still active here (a re-read can change both).
  const selected = picked.filter(id => stands.some(stand => stand.standId === id)).slice(0, max);
  const atLimit = selected.length >= max;
  // The server's rule (vehicle_required): more than STANDS_WITHOUT_VEHICLE stands need a licence and a vehicle.
  const needsVehicle = selected.length > STANDS_WITHOUT_VEHICLE;
  const { span, agentOptions, missing, knowsUnavailable, readsHours, mentorOptions } = useCoverageChoices({ board,
    terminal, date, from, until, standIds: selected, agentId: chosenAgentId });
  const windowBlocks = span.typed && span.problem !== null;
  // What the form would send. Typed hours are the window; without them the server takes the agent's whole shift. The
  // vehicle goes only where it is asked for: one typed for three stands is never sent with two (10-dic).
  const command = { stationId: board.stationId, date, agentId: chosenAgentId, terminalId: terminal.terminalId,
    standIds: selected, startsAt: span.typed ? span.startsAt : null, endsAt: span.typed ? span.endsAt : null,
    mentorAgentId: chosenMentorId || null, vehicleCode: needsVehicle ? vehicle.trim() || null : null,
    isReinforcement: reinforcement };
  const candidate = coverageCandidate({ board, terminal, command });
  const intent = JSON.stringify(command);
  // PositionCoveragePolicy with the board, once an agent and valid hours are chosen: each thing still missing, by name.
  // Not for a command that may already be recorded: its own coverage would stop the retry that confirms it (3-J).
  const problems = chosenAgentId && !windowBlocks && unanswered !== intent
    ? precheckProblems(t, locale, { candidate, coverages: board.coverages, workingAgents: workingAgentIds(board) }) : [];
  const blocked = !chosenAgentId || selected.length === 0 || windowBlocks || problems.length > 0;
  // The stands someone covers in the hours typed or the chosen agent's shift; with neither, that day.
  const looked = !windowBlocks && span.startsAt ? { startsAt: span.startsAt, endsAt: span.endsAt } : null;
  const covered = standCoverage(t, locale, { stands, coverages: board.coverages, window: looked, date });
  const coveredNoteId = standId => `${coveredId}-${standId}`;
  const refused = refusal ? refusalOf(t, locale, { refusal, board, terminal }) : null;
  const toggle = id => setSelected(() => {
    if (selected.includes(id)) return selected.filter(item => item !== id);
    return selected.length >= max ? selected : [...selected, id];
  });
  // Another agent starts over: their stands and mentor are chosen for them, never carried from the previous agent.
  // The first choice of an agent keeps the stands already ticked, and the hours stay: they chose the list. An empty
  // field is no other agent, whatever emptied it (draftAgent): the same one again finds it all there.
  const chooseAgent = id => {
    if (id && draftAgent && id !== draftAgent.agentId) {
      setSelected([]);
      setMentor(null);
      setVehicle('');
      setRefusal(null);
    }
    setAgentId(id);
    onLinkUsed?.();
  };
  const chooseMentor = id => setMentor(board.agents.find(item => item.agentId === id) ?? null);
  // Whom the form showed as chosen and the board no longer lists: `agentId` still names them, until OCC chooses.
  const droppedAgent = !agent && agentId && draftAgent?.agentId === agentId ? draftAgent : null;

  const submit = async event => {
    event.preventDefault();
    if (blocked) return;
    setBusy(true);
    setRefusal(null);
    setUnanswered(intent);
    try {
      const result = await creation.current.run('create', command,
        key => createOccCoverage(command, { idempotencyKey: key }));
      // CN-43: the notice names the agent and the stands as the form showed them, before the form is cleared.
      const notice = t(selected.length === 1 ? 'form.assignedOne' : 'form.assigned',
        { stands: standCodes(candidate.stands), agent: agent?.name ?? '' });
      // The next coverage starts from nothing, its hours included: some hours of reinforcement never carry over to an
      // agent who takes the whole shift.
      setSelected([]); setMentor(null); setVehicle(''); setReinforcement(false); setAgentId('');
      setDraftAgent(null); setFrom(''); setUntil(''); setUnanswered(null);
      onLinkUsed?.();
      onDone(result, notice);
    } catch (failure) {
      setRefusal({ failure, command, before: candidate });
      // A 4xx settles it (createCommandKeyHolder); no answer or a 5xx does not.
      if (failure?.status >= 400 && failure.status < 500) setUnanswered(null);
      // CN-11: what stays chosen is a valid selection (`selected` is already within the terminal's rules).
      setSelected(selected);
      // The board said yes and the server no, or something moved meanwhile: the board is read again before a new
      // intent, and the refusal is said with what that read brings.
      if ([404, 409, 422].includes(failure?.status)) onStale?.();
    } finally { setBusy(false); }
  };

  if (board.agents.length === 0) {
    return (
      <OccPanel title={t('form.label')} meta={t('terminal', { code: terminal.code })}>
        <NoAgents board={board} date={date} />
      </OccPanel>
    );
  }

  const rules = terminal.requiresBridgeQualification ? 'form.rulesWithBridge' : 'form.rules';
  const footer = (
    <MissingAgents missing={missing} knowsUnavailable={knowsUnavailable} typed={readsHours} date={date}
      open={missingOpen} onToggle={() => setMissingOpen(value => !value)} />
  );
  return (
    <OccPanel title={t('form.label')} meta={t('terminal', { code: terminal.code })}>
      <form onSubmit={submit} aria-label={t('form.label')} className="flex flex-col gap-3 p-3">
        <p ref={topRef} tabIndex={-1} className="text-xs text-occ-muted">{t(rules, { max: terminal.maxStandsPerAgent })}</p>
        <CoverageWindowFields from={from} until={until} onFromChange={setFrom} onUntilChange={setUntil} span={span}
          agent={agent} date={date} />
        <OccComboboxField label={t('form.agent')} value={chosenAgentId} onChange={chooseAgent} options={agentOptions}
          placeholder={t('form.agentPlaceholder')} required footer={footer}
          emptyText={t(board.agents.length > 0 ? 'form.agentEmptyWindow' : 'form.agentEmpty')} />
        {droppedAgent ? <DroppedNote board={board} person={droppedAgent} date={date} /> : null}
        {initialAgentId && agentId === initialAgentId && !agent && !droppedAgent
          ? <LinkedAgentNote board={board} agentId={initialAgentId} date={date} /> : null}
        {agent && <AgentConditions agent={agent} />}
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-occ-muted">
            {t('form.stands', { selected: selected.length, max: terminal.maxStandsPerAgent })}
          </legend>
          {stands.length === 0 ? <p className="text-sm text-occ-muted">{t('form.noStands')}</p> : (
            <div className="flex flex-wrap gap-1.5">
              {stands.map(stand => {
                const on = selected.includes(stand.standId);
                const limited = !on && atLimit;
                const note = covered.get(stand.standId);
                // The name is the stand's code alone, as the map draws it (N27: the seed's A01 is A1; the cycle E2E
                // presses it); the bridge mark and who covers it describe it.
                return (
                  <button key={stand.standId} type="button" aria-pressed={on} onClick={() => toggle(stand.standId)}
                    disabled={limited} title={note?.text}
                    aria-describedby={[stand.hasBoardingBridge ? bridgeMarkId : null,
                      note ? coveredNoteId(stand.standId) : null, limited ? limitId : null]
                      .filter(Boolean).join(' ') || undefined}
                    className={`${STAND_TOGGLE} ${on ? STAND_ON : STAND_OFF} ${note ? STAND_COVERED : ''} disabled:cursor-not-allowed disabled:opacity-40`}>
                    {standDisplayCode(stand.code)}{stand.hasBoardingBridge ? <span aria-hidden="true">⌁</span> : null}
                  </button>
                );
              })}
            </div>
          )}
          {atLimit && stands.length > max && (
            <p id={limitId} role="status" className="text-xs text-occ-muted">{t('form.limitReached', { max })}</p>
          )}
          {stands.some(stand => stand.hasBoardingBridge) && (
            <p className="text-xs text-occ-muted"><span aria-hidden="true">⌁ </span><span id={bridgeMarkId}>{t('form.bridgeMark')}</span></p>
          )}
          {covered.size > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-xs font-medium text-occ-muted">{t(looked ? 'form.covered.window' : 'form.covered.day')}</p>
              <ul aria-label={t(looked ? 'form.covered.window' : 'form.covered.day')} className="flex flex-col gap-1 text-xs text-occ-text">
                {stands.filter(stand => covered.has(stand.standId)).map(stand => (
                  // A text of two lines (two agents on one stand) wraps beside its plate, never under it.
                  <li key={stand.standId} className="flex items-baseline gap-1.5">
                    <OccPlate kind="stand">{stand.code}</OccPlate>
                    <span id={coveredNoteId(stand.standId)} className="min-w-0">{covered.get(stand.standId).text}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </fieldset>
        {/* 2-N23: a mentor who is junior, absent, without a current airport permit or without a shift that holds the
            window cannot accompany anyone: each says why. */}
        {agent && (agent.isJunior || chosenMentorId) && (
          <OccComboboxField label={t('form.mentor')} value={chosenMentorId} onChange={chooseMentor} options={mentorOptions}
            placeholder={t('form.mentorPlaceholder')} clearable />
        )}
        {agent?.isJunior && mentor && !listsMentor ? <DroppedNote board={board} person={mentor} date={date} /> : null}
        {needsVehicle && (
          <OccTextField label={t('form.vehicle')} value={vehicle} maxLength={32} required
            onChange={event => setVehicle(event.target.value)} placeholder={t('form.vehiclePlaceholder')}
            hint={t('form.vehicleHint', { stands: STANDS_WITHOUT_VEHICLE })} />
        )}
        <label className={CHECK}>
          <input type="checkbox" className={CHECKBOX} checked={reinforcement} onChange={event => setReinforcement(event.target.checked)} />
          {t('form.reinforcement')}
        </label>
        {refused ? <CoverageProblem {...refused} /> : null}
        <div className="flex flex-col items-start gap-1">
          <OccButton type="submit" variant="primary" busy={busy} busyLabel={t('form.saving')} disabled={blocked}
            disabledReason={[!chosenAgentId && t('form.missing.agent'), selected.length === 0 && t('form.missing.stands'),
              windowBlocks && t('form.missing.window'), ...problems]}>
            {t('form.submit')}
          </OccButton>
        </div>
      </form>
    </OccPanel>
  );
}

/** One line per coverage of a stand, or a quiet dash when it has none. */
function Lines({ items, render }) {
  if (items.length === 0) return <span className="text-occ-muted">—</span>;
  return <span className="flex flex-col gap-0.5">{items.map(item => <span key={item.id}>{render(item)}</span>)}</span>;
}

/**
 * The terminal's stands with who covers each, for when («Cubre») and since when and by whom («Asignada», G1), and the
 * coverages of the day with their «Liberar». `order` is «Posición» (`stand`) or «Asignación más reciente» (`recent`);
 * `recentIds` are the coverages OCC has just assigned; with `showReleased` the released coverages of the day follow.
 * 10-dic: «Liberar» asks first and says what changes, waits for the answer and confirms it (`notify`); a coverage that
 * crosses midnight says on which day it ends, «23:00 → 08:00 (+1)». `stale` dims the two lists, and only them: the last
 * refresh failed.
 */
function CoverageBoard({ board, terminal, date, stale, order, onOrderChange, recentIds, showReleased, onShowReleasedChange,
  onChange, onReleased, onStale, notify }) {
  const { t, locale } = useTranslation(coverageMessages);
  // The coverage «Liberar» asks about: `{ item, busy, problem }`.
  const [releasing, setReleasing] = useState(null);
  const releases = useRef(createCommandKeyHolder());
  // What stays after a release takes its row away, for the keyboard to go on from.
  const listRef = useRef(null);
  const isRecent = coverage => recentIds.has(coverage.id);
  const rankOf = coverage => ({ recent: isRecent(coverage) ? 1 : 0, at: instantOrNone(coverage.assignedAt) });
  // The open coverages behind each stand, by start (the board's order): the same ones as «Cubierta por».
  const windowsByStand = new Map();
  for (const coverage of board.coverages) {
    for (const { standId } of coverage.stands) windowsByStand.set(standId, [...(windowsByStand.get(standId) ?? []), coverage]);
  }
  const windowsOf = stand => windowsByStand.get(stand.standId) ?? [];
  // A stand ranks by its newest coverage: one OCC has just assigned, then the latest assignment.
  const standRank = stand => {
    const ranks = windowsOf(stand).map(rankOf);
    return { recent: Math.max(0, ...ranks.map(rank => rank.recent)),
      at: Math.max(Number.NEGATIVE_INFINITY, ...ranks.map(rank => rank.at)) };
  };
  const active = board.coverages.filter(item => item.terminalId === terminal.terminalId);
  const standsOfTerminal = board.stands.filter(stand => stand.terminalId === terminal.terminalId);
  const stands = order === 'recent' ? [...standsOfTerminal].sort(byRecentAssignment(standRank)) : standsOfTerminal;
  const released = showReleased ? (board.releasedCoverages ?? []).filter(item => item.terminalId === terminal.terminalId) : [];
  const coverages = [...(order === 'recent' ? [...active].sort(byRecentAssignment(rankOf)) : active), ...released];
  // What a coverage is, in the words of «Liberar»: who, which stands and when.
  const describe = item => ({ agent: item.agentName, stands: standCodes(item.stands), window: dayWindowText(locale, item, date) });
  // A release retried after an uncertain answer keeps its key and answers the board again (3-J).
  const release = async () => {
    const { item } = releasing;
    setReleasing(value => ({ ...value, busy: true, problem: null }));
    try {
      onChange(await releases.current.run('release', [item.id, date],
        key => releaseOccCoverage(item.id, date, { idempotencyKey: key })));
      setReleasing(null);
      notify(t('coverages.releaseDialog.done', describe(item)));
      onReleased?.();
    } catch (failure) {
      const message = failure?.status === 404 ? t('coverages.releaseDialog.notFound', { agent: item.agentName })
        : failure?.message;
      setReleasing(value => value && { ...value, busy: false, problem: problemOf(failure, message) });
      // Released or changed meanwhile: the board is read again.
      if (failure?.status === 404 || failure?.status === 409) onStale?.();
    }
  };
  const closeRelease = () => setReleasing(value => (value?.busy ? value : null));
  const meta = t('terminal', { code: terminal.code });
  const anyRecent = active.some(isRecent);
  // Each board's legend, in its header (contratos 2.4): the marks it draws, with the shape and the word of its pills.
  // «Recién asignada» and «Liberada» are drawn only for a while or on request, and so are their entries.
  const standLegend = (
    <OccStatusLegend label={t('board.legend.label')} items={[
      { key: 'attribute', tone: MARK_TONES.attribute, label: t('board.legend.attribute') },
      { key: 'inactive', tone: MARK_TONES.inactive, label: t('board.inactive') },
      ...(anyRecent ? [{ key: 'recent', tone: MARK_TONES.recent, label: t('board.recent') }] : []),
    ]} />
  );
  const coverageLegend = (
    <OccStatusLegend label={t('coverages.legend.label')} items={[
      { key: 'reinforcement', tone: MARK_TONES.reinforcement, label: t('coverages.reinforcement') },
      ...(showReleased ? [{ key: 'released', tone: MARK_TONES.released, label: t('coverages.released') }] : []),
    ]} />
  );

  // No header is called «Puente», and neither is a word of the legend: the attribute's word is the only «Puente» of the
  // board.
  const standColumns = [
    { key: 'stand', header: t('board.columns.stand'), width: '6rem', render: stand => <OccPlate kind="stand">{stand.code}</OccPlate> },
    {
      key: 'attributes', header: t('board.columns.attributes'), width: '10rem',
      render: stand => (
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          {stand.hasBoardingBridge && <OccStatusPill size="sm" tone={MARK_TONES.attribute} label={t('board.bridge')} />}
          {stand.maxAircraftSize === 'Narrowbody'
            && <OccStatusPill size="sm" tone={MARK_TONES.attribute} label={t('board.narrowbody')} />}
        </span>
      ),
    },
    {
      key: 'coveredBy', header: t('board.columns.coveredBy'),
      render: stand => {
        if (stand.coveredBy.length > 0) return stand.coveredBy.join(', ');
        return <span className="text-occ-muted">{stand.isActive ? t('board.noAgent') : '—'}</span>;
      },
    },
    // G1: for when each coverage of the stand is, and when and by whom OCC assigned it, one line per coverage.
    {
      key: 'window', header: t('board.columns.window'), width: '9.5rem', mono: true,
      render: stand => <Lines items={windowsOf(stand)}
        render={coverage => <span className="whitespace-nowrap">{coveredWindow(t, coverage, locale)}</span>} />,
    },
    {
      key: 'assigned', header: t('board.columns.assigned'),
      render: stand => <Lines items={windowsOf(stand)} render={coverage => assignedLine(t, coverage, locale) ?? '—'} />,
    },
    {
      key: 'state', header: t('board.columns.state'), width: '8.5rem',
      // A normal stand carries nothing: a deactivated one says so, and one OCC has just covered for a few seconds.
      render: stand => {
        if (!stand.isActive) return <OccStatusPill size="sm" tone={MARK_TONES.inactive} label={t('board.inactive')} />;
        return windowsOf(stand).some(isRecent)
          ? <OccStatusPill size="sm" tone={MARK_TONES.recent} label={t('board.recent')} /> : null;
      },
    },
  ];

  const coverageColumns = [
    {
      key: 'agent', header: t('coverages.columns.agent'), width: 'minmax(0,1.2fr)',
      render: item => (
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <strong className="font-semibold">{item.agentName}</strong>
          {item.isReinforcement
            && <OccStatusPill size="sm" tone={MARK_TONES.reinforcement} label={t('coverages.reinforcement')} />}
          {item.releasedAt && <OccStatusPill size="sm" tone={MARK_TONES.released} label={t('coverages.released')} />}
          {!item.releasedAt && isRecent(item)
            && <OccStatusPill size="sm" tone={MARK_TONES.recent} label={t('board.recent')} />}
        </span>
      ),
    },
    {
      key: 'stands', header: t('coverages.columns.stands'), width: 'minmax(0,1fr)',
      render: item => (
        <span className="flex flex-wrap gap-1">
          {item.stands.map(stand => <OccPlate key={stand.standId} kind="stand">{stand.code}</OccPlate>)}
        </span>
      ),
    },
    {
      // 10-dic: a window inside the day, «06:00–14:00»; one that crosses midnight, «23:00 → 08:00 (+1)».
      key: 'window', header: t('coverages.columns.window'), width: '9rem', mono: true,
      render: item => <span className="whitespace-nowrap">{dayWindowText(locale, item, date)}</span>,
    },
    {
      // G1: when and by whom OCC assigned it, and a released one when and by whom it was released.
      key: 'assigned', header: t('coverages.columns.assigned'), width: 'minmax(0,1.3fr)',
      render: item => (
        <span className="flex min-w-0 flex-col gap-0.5">
          <span>{assignedLine(t, item, locale) ?? '—'}</span>
          {item.releasedAt && (
            <span className="text-occ-muted">
              {t('coverages.releasedValue', { date: stationDay(item.releasedAt),
                time: formatClock(item.releasedAt, locale, BUSINESS_TIME_ZONE), name: item.releasedByName })}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'support', header: t('coverages.columns.support'), width: 'minmax(0,1fr)',
      render: item => (item.mentorName || item.vehicleCode ? (
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {item.mentorName ? <span>{item.mentorName}</span> : null}
          {item.vehicleCode ? <OccPlate kind="code">{item.vehicleCode}</OccPlate> : null}
        </span>
      ) : <span className="text-occ-muted">—</span>),
    },
    ...(board.canAssign ? [{
      key: 'release', header: '', width: '6rem', align: 'end',
      // A released coverage is history: it is not released again.
      render: item => (item.releasedAt ? null
        : <OccButton size="sm" onClick={() => setReleasing({ item, busy: false, problem: null })}>{t('coverages.release')}</OccButton>),
    }] : []),
  ];

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {/* G1: the order of both lists, and the released coverages of the day in the same view. */}
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <OccSegmented label={t('view.order')} value={order} onChange={onOrderChange}
          options={[{ id: 'stand', label: t('view.byStand') }, { id: 'recent', label: t('view.byRecent') }]} />
        <label className={CHECK}>
          <input type="checkbox" className={CHECKBOX} checked={showReleased}
            onChange={event => onShowReleasedChange(event.target.checked)} />
          {t('view.showReleased')}
        </label>
      </div>
      <div data-stale={stale ? '' : undefined} className={`flex min-w-0 flex-col gap-3 ${stale ? STALE : ''}`}>
        <OccPanel title={t('board.title')} meta={meta} actions={standLegend}>
          <OccDataTable caption={t('board.title')} columns={standColumns} rows={stands} getRowId={stand => stand.standId} />
        </OccPanel>
        <OccPanel title={t('coverages.title')} meta={meta} actions={coverageLegend}>
          <div ref={listRef} tabIndex={-1} role="group" aria-label={t('coverages.title')}>
            <OccDataTable as="list" caption={t('coverages.title')} columns={coverageColumns} rows={coverages}
              emptyState={<OccEmptyState title={t('coverages.empty')} description={t('coverages.about')} />} />
          </div>
        </OccPanel>
      </div>
      {/* Outside the list: the dialog is fixed to the screen, and the list's container would hold it. */}
      <CoverageConfirm open={releasing !== null} busy={releasing?.busy === true} problem={releasing?.problem}
        title={releasing ? t('coverages.releaseDialog.title', { agent: releasing.item.agentName }) : ''}
        body={releasing ? t('coverages.releaseDialog.body', describe(releasing.item)) : ''}
        confirmLabel={t('coverages.releaseDialog.confirm')} busyLabel={t('coverages.releaseDialog.busy')}
        onConfirm={() => void release()} onClose={closeRelease} fallbackRef={listRef} />
    </div>
  );
}

/**
 * «Cobertura de posiciones» (ADR-0030): which agent covers which stands during their shift, with
 * the rules OCC applies today (Pillier) checked by the API, and the stand configuration of PUJ.
 * 10-dic: the board on screen is always the one of the station and date chosen (another date's never stands in for
 * it, also when its read fails); a refresh that fails keeps it, its lists dimmed, with the time it was read; the
 * screen's notices go to the OCC's toast stack, at the bottom of the work area. A link opens the screen on its date,
 * terminal and agent (`?date=&terminal=&agent=`, coverageLink.js); without them, today at the station and terminal A.
 */
export default function CoverageRoute() {
  const { t } = useTranslation(coverageMessages);
  const station = useOccStation();
  // The frame's stable channel: listening on it does not re-render the page when the live link or the notices move.
  const { subscribe } = useOccShellChannel();
  // The page is rendered for each request (the root layout awaits connection()) under the layout's Suspense boundary,
  // so its search parameters are read on the server too (Next 16, useSearchParams).
  const link = readCoverageLink(useSearchParams());
  const linkKey = `${link.date}|${link.terminal}|${link.agentId}`;
  const [date, setDate] = useState(() => link.date || stationDate());
  // The last read: `{ key, status, board, error, fetchedAt, refreshFailed }`, `key` being the station and the date
  // it was for.
  const [state, setState] = useState({ key: null, status: 'loading' });
  const [terminalCode, setTerminalCode] = useState(() => link.terminal || 'A');
  // The agent the link asks for, given to the form when it starts (`generation` starts it again for a new link), until
  // it is used (forgetLinkedAgent): OCC chose someone, assigned a coverage, or went to another terminal or date. The
  // form that starts after that has nobody chosen, as before.
  const [linked, setLinked] = useState(() => ({ key: linkKey, agentId: link.agentId, generation: 0 }));
  if (linked.key !== linkKey) {
    // Another link to this page while it is open (back or forward): its date, terminal and agent.
    setLinked(value => ({ key: linkKey, agentId: link.agentId, generation: value.generation + 1 }));
    if (link.date) setDate(link.date);
    if (link.terminal) setTerminalCode(link.terminal);
  }
  const forgetLinkedAgent = useCallback(() => setLinked(value => (value.agentId ? { ...value, agentId: '' } : value)), []);
  const [tab, setTab] = useState('coverage');
  const [attempt, setAttempt] = useState(0);
  // G1: the order of the lists, the released coverages of the day and the coverages OCC has just assigned.
  const [order, setOrder] = useState('stand');
  const [showReleased, setShowReleased] = useState(false);
  const [recentIds, setRecentIds] = useState(() => new Set());
  const live = useRef(() => {});
  const announced = useRef(() => {});
  const shown = useRef(null);
  const recentTimer = useRef(null);
  const { toasts, showToast, dismissToast } = useToast();
  useEffect(() => () => clearTimeout(recentTimer.current), []);
  // What the screen confirms, as a notice of the OCC's stack.
  const notify = useCallback(message => { showToast(message, 'success', NOTICE_MS); }, [showToast]);
  const stack = useMemo(() => toasts.map(toast => ({ id: toast.id, message: toast.message,
    priority: toast.tone === 'error' ? 'attention' : 'notice' })), [toasts]);
  const key = station.stationId && date ? `${station.stationId}|${date}` : null;

  useEffect(() => {
    if (!station.stationId || !date) return undefined;
    const readKey = `${station.stationId}|${date}`;
    const controller = new AbortController();
    let inFlight = false;
    const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
    let read = () => Promise.resolve();
    // CN-11 (request budget, contratos 2.7): one read at a time. An announcement that arrives during a read joins the
    // one after it, and the announcements of a burst take one read per window (OCC_COALESCE_MS).
    const scheduler = createRefreshScheduler({ isHidden, run: () => { void read(); } });
    read = () => {
      inFlight = true;
      scheduler.started();
      return loadOccCoverage(station.stationId, date, { signal: controller.signal, includeReleased: showReleased })
        .then(board => setState({ key: readKey, status: 'success', board: orderCoverageBoard(board),
          fetchedAt: Date.now(), refreshFailed: false }))
        .catch(error => {
          if (error?.name === 'AbortError') return;
          setState(value => {
            // Without access the view says so and offers no retry.
            if (error?.status === 403) return { key: readKey, status: 'forbidden' };
            // A refresh of the board on screen that fails keeps it, with the time it was read.
            if (value.key === readKey && value.board) return { ...value, refreshFailed: true };
            // A date (or a station) whose first read fails shows the failure, never another date's board.
            return { key: readKey, status: 'error', error };
          });
        })
        .finally(() => { inFlight = false; scheduler.settled(); });
    };
    // A command of this seat (an assignment, a refused change) reads at once, or joins the read already on its way.
    live.current = () => { if (inFlight) scheduler.request(); else void read(); };
    announced.current = () => scheduler.request();
    const onVisible = () => { if (!isHidden()) scheduler.becameVisible(); };
    document.addEventListener('visibilitychange', onVisible);
    void read();
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      scheduler.dispose();
      live.current = () => {};
      announced.current = () => {};
      controller.abort();
    };
  }, [station.stationId, date, attempt, showReleased]);

  // Another OCC seat, HR or the airport changes something: re-read under current permissions. The announcement comes
  // from the tab's single account-change observer, the OCC frame's (contratos 2.7): the page opens none of its own.
  useEffect(() => subscribe(['occ_planning'], () => { announced.current(); }), [subscribe]);

  // The read of the station and date chosen; until it comes, none (another date's board never stands in for it).
  const current = state.key === key ? state : null;
  const board = current?.board ?? null;
  useEffect(() => { shown.current = board; }, [board]);
  const terminal = useMemo(() => board?.terminals.find(item => item.code === terminalCode) ?? board?.terminals[0],
    [board, terminalCode]);
  // The toolbar keeps the terminals and views of the station while another date is read.
  const navBoard = board ?? (state.key?.startsWith(`${station.stationId}|`) ? state.board ?? null : null);
  const navTerminal = navBoard?.terminals.find(item => item.code === terminalCode) ?? navBoard?.terminals[0];
  // A command answers the board without who assigned each coverage (G1) and without what explains each choice of the
  // form (10-dic): what the last read said is kept. One that answers after another date was chosen is left out.
  const onChange = useCallback(next => setState(value => {
    if (!next || !value.board || next.stationId !== value.board.stationId || next.date !== value.board.date) return value;
    return { ...value, status: 'success', fetchedAt: Date.now(), refreshFailed: false,
      board: orderCoverageBoard(withKnownEligibility(withKnownAssignments(next, value.board), value.board)) };
  }), []);
  // A refused change because the data moved meanwhile reads the board again before a new attempt.
  const onStale = useCallback(() => { void live.current(); }, []);
  // G1: the coverages a creation added say «Recién asignada» for a few seconds, and the board is read again to tell
  // when and by whom they were assigned.
  const onAssigned = useCallback((next, notice) => {
    if (notice) notify(notice);
    const before = new Set((shown.current?.coverages ?? []).map(item => item.id));
    const added = (next?.coverages ?? []).map(item => item.id).filter(id => !before.has(id));
    onChange(next);
    if (added.length > 0) {
      clearTimeout(recentTimer.current);
      setRecentIds(new Set(added));
      recentTimer.current = setTimeout(() => setRecentIds(new Set()), RECENT_MS);
    }
    void live.current();
  }, [onChange, notify]);
  // A released coverage joins the released ones of the day on the next read, when they are shown.
  const onReleased = useCallback(() => { if (showReleased) void live.current(); }, [showReleased]);

  // The read as one of the states of OccRemoteView: a station without terminals is an empty board.
  let view = 'loading';
  if (current?.status === 'forbidden') view = 'forbidden';
  else if (current?.status === 'error') view = 'error';
  else if (current?.status === 'success') view = terminal ? 'success' : 'empty';

  // The commands carry the date of the board they act on.
  const day = board?.date ?? date;
  const staleSince = current?.refreshFailed ? current.fetchedAt : null;
  let body = null;
  if (view === 'success' && tab === 'configuration') {
    // Keyed by the terminal only: saving its rules no longer starts the drafts of the other panels again (10-dic).
    body = <CoverageConfiguration key={terminal.terminalId} board={board} terminal={terminal} date={day}
      onChange={onChange} onStale={onStale} notify={notify} />;
  } else if (view === 'success') {
    body = (
      <div className={MASTER_DETAIL}>
        <CoverageBoard board={board} terminal={terminal} date={day} stale={staleSince !== null} order={order} onOrderChange={setOrder}
          recentIds={recentIds} showReleased={showReleased} onShowReleasedChange={setShowReleased} onChange={onChange}
          onReleased={onReleased} onStale={onStale} notify={notify} />
        {board.canAssign ? <CoverageForm key={`${terminal.terminalId}|${linked.generation}`} board={board}
          terminal={terminal} date={day} initialAgentId={linked.agentId} onLinkUsed={forgetLinkedAgent} onDone={onAssigned}
          onStale={onStale} />
          : <p className={OCC_CLASSES.card}>{t('states.readOnly')}</p>}
      </div>
    );
  }

  const labels = {
    loading: t('states.loading'), forbidden: t('states.forbidden'), retry: t('states.retry'),
    // The service's own sentence (services/occCoverageService.js), never the server's title.
    error: current?.error?.message || t('states.error'), empty: t('states.noTerminals'),
  };
  const views = [{ id: 'coverage', label: t('tabs.coverage') }];
  if (navBoard?.canConfigure) views.push({ id: 'configuration', label: t('tabs.configuration') });

  let content;
  if (!station.stationId) content = <p role="alert" className={OCC_CLASSES.card}>{t('states.noStation')}</p>;
  else if (!date) content = <p className={OCC_CLASSES.card}>{t('states.noDate')}</p>;
  else {
    const retry = () => setAttempt(value => value + 1);
    // The note of a failed refresh is a view of its own, above the body: OccRemoteView dims all it holds, and the
    // form, its lists and the dialogs must stay plain and above the OCC frame (an opacity would hold them under it).
    content = (
      <>
        {staleSince !== null ? (
          <OccRemoteView status="success" labels={labels} onRetry={retry} staleSince={staleSince}
            timeZone={BUSINESS_TIME_ZONE} className="min-w-0" />
        ) : null}
        <OccRemoteView status={view} labels={labels} onRetry={retry} className={view === 'success' ? 'min-w-0' : STATE_SLAB}>
          {body}
        </OccRemoteView>
      </>
    );
  }

  // The station is in the status bar of the OCC frame: the page has no badge of its own, nor a line under its title.
  // The terminal and the view sit on the toolbar's line, after the date, so no line is left half empty.
  return (
    <section className="flex min-w-0 flex-col gap-3 text-occ-text">
      <OccToolbar title={t('title')}>
        <OccTextField type="date" label={t('date')} className="w-44" value={date}
          onChange={event => { forgetLinkedAgent(); setDate(event.target.value); }} />
        {station.stationId && navBoard ? (
          <nav aria-label={t('nav.label')} className="flex flex-wrap items-end gap-x-4 gap-y-2">
            {navBoard.terminals.length > 0 && (
              <OccSegmented label={t('nav.terminal')} value={navTerminal?.terminalId}
                onChange={id => {
                  forgetLinkedAgent();
                  setTerminalCode(navBoard.terminals.find(item => item.terminalId === id)?.code ?? terminalCode);
                }}
                options={navBoard.terminals.map(item => ({ id: item.terminalId, label: t('terminal', { code: item.code }) }))} />
            )}
            <OccSegmented label={t('nav.view')} value={tab} onChange={setTab} options={views} />
          </nav>
        ) : null}
      </OccToolbar>
      {content}
      <OccToastStack toasts={stack} onDismiss={dismissToast} placement="workArea" />
    </section>
  );
}
