import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Combobox from '../../../components/Combobox';
import DisabledReason from '../../../components/DisabledReason';
import ReasonField, { validReason } from '../../../components/ReasonField';
import { hasReason } from '../../../components/reasonList';
import {
  adjustHumanResourcesShift, getAllHumanResourcesShifts, getHumanResourcesShiftAssignmentOptions,
  listRampAgentReadiness, recordHumanResourcesShift, removeHumanResourcesShift,
} from '../../../services/humanResourcesShiftsReadService';
import { getApprovedAbsences } from '../../../services/humanResourcesAvailabilityService';
import { businessToday } from '../../../services/businessDay';
import { createCommandKeyHolder } from '../../../services/commandKeys';
import { HUMAN_RESOURCES_PROBLEMS } from '../../../services/humanResourcesProblems';
import { isServerFailure, problemMessage, uncertainServerError } from '../../../services/problemMessages';
import { DEFAULT_SHIFT_PRESET_ID, OCC_SHIFT_PRESETS, getOccShiftPreset } from '../../planning/components/occShiftPresets';
import { sortByName } from '../users/sortByName';
import {
  formatShiftDuration, isEarlierOverlap, shiftDayLabel, shiftDurationProblem, shiftEndNote, shiftHoursProblem, shiftOverlapProblem,
  shiftOverlaps,
} from '../../schedules/shiftRules';
import { addDays, toDateKey } from './mappers';

// The hour rules live in features/schedules/shiftRules.js since 10 de diciembre de 2026; this path keeps them for the
// imports written before the move.
export { MAX_SHIFT_MINUTES, shiftDurationMinutes, shiftDurationProblem } from '../../schedules/shiftRules';

const DAY = new Intl.DateTimeFormat('es-DO', { weekday: 'short', day: 'numeric', month: 'short' });
const BLOCK = { Morning: 'Mañana', Afternoon: 'Tarde', Night: 'Noche' };
const time = value => value.slice(0, 5);
// The API takes local times with seconds (HH:mm:ss); the OCC presets are HH:mm.
const withSeconds = value => (value.length === 5 ? `${value}:00` : value);
// While a command runs every change of the week waits, and the screen says what it is waiting for.
const WAIT = 'Espera a que termine para hacer otro cambio.';

// What each call of the week could not confirm. The forms check the data before sending, so an error without a status is
// an answer that never came (fetch rejects with a TypeError), never wrong data; after a 5xx a write is as uncertain.
const UNCONFIRMED = Object.freeze({
  options: 'No pudimos consultar las estaciones del agente. Revisa la conexión y abre la celda otra vez.',
  record: 'No pudimos confirmar si el turno quedó guardado. Intenta de nuevo: un agente no recibe dos turnos el mismo día.',
  remove: 'No pudimos confirmar si el turno se quitó. Intenta de nuevo: la misma orden no se aplica dos veces.',
  copy: 'No pudimos leer la semana anterior. Revisa la conexión e intenta de nuevo.',
  adjust: 'No pudimos confirmar el ajuste. Intenta de nuevo: el mismo envío no lo ajusta dos veces.',
});
const READS = new Set(['options', 'copy']);

const failureOptions = action => ({ register: 'tu', fallback: UNCONFIRMED[action],
  ...(READS.has(action) ? {} : { serverError: uncertainServerError(UNCONFIRMED[action], { register: 'tu' }) }) });

const problem = (error, action) => problemMessage(error, HUMAN_RESOURCES_PROBLEMS, {
  ...failureOptions(action), forbidden: 'Tu acceso no permite programar turnos en esa estación.' });

/** What «Ajustar horario» says besides the shared Gestión Humana codes (3-E). */
const ADJUSTMENT_PROBLEMS = Object.freeze({
  ...HUMAN_RESOURCES_PROBLEMS,
  shift_in_past: 'Los turnos de días pasados no se ajustan: quedan en el historial.',
  invalid_shift: 'Revisa las horas: no pueden coincidir y el turno dura como máximo 16 horas.',
  version_conflict: 'El turno cambió mientras lo editabas. Actualizamos la semana; revisa e intenta de nuevo.',
});

const adjustmentProblem = error => problemMessage(error, ADJUSTMENT_PROBLEMS, {
  ...failureOptions('adjust'), forbidden: 'Tu acceso no permite ajustar turnos en esa estación.' });

/** «Mostrar» of the agent picker (16-dic): who can operate by default, those missing something, or everyone. */
const AGENT_FILTERS = Object.freeze([['ready', 'Pueden operar'], ['missing', 'Les falta algo'], ['all', 'Todos']]);

/**
 * Whether an agent of the week is offered under `filter`. An agent who left the ramp and still has shifts this week is
 * always offered, in its own group, so its shifts can be removed.
 */
const offeredUnder = (agent, filter) => agent.inactive || filter === 'all' || (filter === 'ready') === Boolean(agent.ready);

/** The approved absence of an agent on a date, if any (both dates included). */
function absenceOn(absences, rampProfileId, date) {
  return absences?.find(item => item.rampProfileId === rampProfileId && item.startsOn <= date && date <= item.endsOn)
    ?? null;
}

/** The shifts of one agent among those read around the week. */
const shiftsOf = (shifts, rampProfileId) => (shifts ?? []).filter(item => item.rampProfileId === rampProfileId);

/** What to do about an overlap: a shift of today or later can be adjusted from its cell, a past one cannot. */
const overlapFix = (overlap, today, change) =>
  `${shiftOverlapProblem(overlap)} ${overlap.shift.workDate >= today ? `${change} o ajusta ese turno.` : `${change}.`}`;

/** An overlap the shift already had before the adjustment: it is told, and the hours can be saved. */
const earlierOverlapNote = (overlap, today) => `${shiftOverlapProblem(overlap)} Ya se solapaban antes de este ajuste: ${
  overlap.shift.workDate >= today ? 'puedes guardarlo, o corregir las horas de uno de los dos.' : 'puedes guardarlo así.'}`;

/**
 * Weekly shift editor for Gestión Humana (ADR-0026): the week of one ramp agent, one cell per day. The agent is chosen
 * in «Agente» (searchable by name or employee number) among those «Mostrar» offers: the ones who can operate by
 * default, those missing something, or everyone (16-dic); without one chosen the editor asks for one.
 * A cell takes a template (the same presets OCC uses) at a station and terminal of the agent,
 * or removes the shift if the day has not passed. «Copiar semana anterior» repeats last week's
 * shifts on the days that are still free, never on an approved absence (2-N24). «Today» is
 * AVIAM's business day, never the UTC one (2-N31). «Ajustar horario» changes the hours of a shift of
 * today or later with a reason, its version and the intent's key, as OCC does from planning (3-E):
 * it keeps covering the agent's coverages and operations, and a validated attendance freezes it.
 * Both forms say in the field what the server would refuse (shiftRules.js) and that a shift would overlap the agent's
 * shift of the day before or after, and the save button says why it waits (10 de diciembre de 2026).
 * A re-read of the week on screen that fails keeps the week, what the last command said and any open form, and says
 * that the last change may be missing (11 de diciembre de 2026).
 */
export default function WeeklyShiftEditor({ weekStart, revision = 0, onChanged }) {
  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
  const from = toDateKey(days[0]);
  const to = toDateKey(days[6]);
  // One day more on each side: the Sunday night shift before the week runs into Monday, and a Sunday night shift of
  // the week meets the next Monday's.
  const dayBefore = toDateKey(addDays(days[0], -1));
  const dayAfter = toDateKey(addDays(days[6], 1));
  const today = businessToday();
  const [state, setState] = useState({ status: 'loading' });
  const [localRevision, setLocalRevision] = useState(0);
  const [cell, setCell] = useState(null);
  // What the command in flight is doing ('' when none): every change of the week waits for it.
  const [working, setWorking] = useState('');
  const busy = working !== '';
  const [notice, setNotice] = useState('');
  const removal = useRef(createCommandKeyHolder());
  const [adjusting, setAdjusting] = useState(null);
  const adjustment = useRef(createCommandKeyHolder());
  const [agentFilter, setAgentFilter] = useState('ready');
  const [agentId, setAgentId] = useState('');
  const agentFieldId = useId();

  const load = useCallback(async signal => {
    const [agents, nearby, absences] = await Promise.all([listRampAgentReadiness(),
      getAllHumanResourcesShifts(dayBefore, dayAfter, { signal }),
      // Without access to the requests the editor still works: the server refuses a shift on an absence anyway.
      getApprovedAbsences(from, to, { signal }).catch(error => {
        if (error?.name === 'AbortError') throw error;
        return null;
      })]);
    // The grid shows the week; the day on each side only counts for the overlaps.
    const shifts = nearby.filter(item => from <= item.workDate && item.workDate <= to);
    return { agents, shifts, nearby, absences };
  }, [from, to, dayBefore, dayAfter]);

  useEffect(() => {
    const controller = new AbortController();
    const range = `${from}|${to}`;
    // A refresh of the same week keeps the grid (and an open form) on screen; another week starts loading.
    setState(current => current.status === 'success' && current.range === range ? current : { status: 'loading' });
    load(controller.signal)
      .then(data => { if (!controller.signal.aborted) setState({ status: 'success', range, ...data }); })
      .catch(error => {
        if (controller.signal.aborted || error?.name === 'AbortError') return;
        const status = error?.status === 401 ? 'unauthorized' : error?.status === 403 ? 'forbidden' : 'error';
        // «Copiar semana anterior» can use up the requests of the minute, and the re-read that follows is refused too:
        // losing the week here would also lose how many shifts it copied and that it asks to wait.
        setState(current => status === 'error' && current.status === 'success' && current.range === range
          ? { ...current, stale: true } : { status });
      });
    return () => controller.abort();
  }, [load, from, to, revision, localRevision]);

  async function openCell(agent, date) {
    setNotice('');
    setAdjusting(null);
    setCell({ agent, date, status: 'loading' });
    try {
      const options = await getHumanResourcesShiftAssignmentOptions({ rampProfileId: agent.rampProfileId, workDate: date });
      const station = options.stations[0];
      const preset = getOccShiftPreset(DEFAULT_SHIFT_PRESET_ID);
      setCell({ agent, date, status: 'ready', stations: options.stations, stationId: station?.id ?? '',
        terminalId: station?.terminals[0]?.id ?? '', presetId: preset.id, startsAtLocal: preset.startsAtLocal,
        endsAtLocal: preset.endsAtLocal, hasShift: options.hasShift === true });
      // Someone programmed that day meanwhile (the server would answer shift_day_taken): the week is read again.
      if (options.hasShift === true) setLocalRevision(value => value + 1);
    } catch (error) {
      setCell({ agent, date, status: 'error', message: problem(error, 'options') });
    }
  }

  async function saveCell() {
    // The hours on screen: a template's, or the ones typed over it (16-dic).
    const { startsAtLocal, endsAtLocal } = cell;
    setWorking('Asignando el turno…');
    try {
      await recordHumanResourcesShift(crypto.randomUUID(), { rampProfileId: cell.agent.rampProfileId,
        stationId: cell.stationId, terminalId: cell.terminalId, workDate: cell.date,
        startsAtLocal: withSeconds(startsAtLocal), endsAtLocal: withSeconds(endsAtLocal), notes: null });
      setCell(null);
      setNotice(`Turno ${startsAtLocal}–${endsAtLocal} asignado a ${cell.agent.agentName} el ${cell.date}.`);
      onChanged?.();
    } catch (error) {
      setCell(current => ({ ...current, message: problem(error, 'record') }));
      if (error?.status === 409) setLocalRevision(value => value + 1);
    } finally {
      setWorking('');
    }
  }

  async function remove(shift) {
    setWorking('Quitando el turno…');
    setNotice('');
    try {
      // One intent per shift and version: an uncertain answer repeats the same key (2-N11).
      await removal.current.run('remove', [shift.id, shift.version], key =>
        removeHumanResourcesShift(shift.id, shift.version, key));
      setNotice(`Turno del ${shift.workDate} de ${shift.agentName} eliminado.`);
      onChanged?.();
    } catch (error) {
      setNotice(problem(error, 'remove'));
      // The shift changed, is past or is still worked: the week is read again.
      if (error?.status === 409 || error?.status === 404) setLocalRevision(value => value + 1);
    } finally {
      setWorking('');
    }
  }

  function openAdjustment(shift) {
    setNotice('');
    setCell(null);
    setAdjusting({ shift, startsAtLocal: time(shift.startsAtLocal), endsAtLocal: time(shift.endsAtLocal), reason: '',
      message: '' });
  }

  async function saveAdjustment() {
    const { shift, startsAtLocal, endsAtLocal } = adjusting;
    const command = { startsAtLocal: withSeconds(startsAtLocal), endsAtLocal: withSeconds(endsAtLocal),
      reason: adjusting.reason.trim(), expectedVersion: shift.version };
    setWorking('Guardando el horario…');
    try {
      // One intent per shift and body: an uncertain answer repeats the same key, so the shift is adjusted once.
      await adjustment.current.run('adjust', [shift.id, command], key =>
        adjustHumanResourcesShift(shift.id, command, key));
      setAdjusting(null);
      setNotice(`Horario del ${shift.workDate} de ${shift.agentName} ajustado a ${startsAtLocal}–${endsAtLocal}.`);
      onChanged?.();
    } catch (error) {
      // The shift changed or is gone: the week is read again and the form closes; a broken rule keeps the form.
      if (error?.status === 404 || (error?.status === 409 &&
          (error.code === 'version_conflict' || error.code === 'idempotency_conflict'))) {
        setAdjusting(null);
        setNotice(adjustmentProblem(error));
        setLocalRevision(value => value + 1);
      } else {
        setAdjusting(current => current && { ...current, message: adjustmentProblem(error) });
      }
    } finally {
      setWorking('');
    }
  }

  async function copyPreviousWeek() {
    setWorking('Copiando la semana anterior…');
    setNotice('');
    try {
      const previous = await getAllHumanResourcesShifts(toDateKey(addDays(days[0], -7)), toDateKey(addDays(days[0], -1)));
      const taken = new Set(state.shifts.map(item => `${item.rampProfileId}|${item.workDate}`));
      // An agent who left the ramp gets no new shift: skipped without asking the server.
      const activeAgents = new Set(state.agents.map(agent => agent.rampProfileId));
      // The agents' shifts around the week plus the copies made so far: a copy never overlaps any of them.
      const placed = [...state.nearby];
      let created = 0;
      let absent = 0;
      let occupied = 0;
      let overlapping = 0;
      let unconfirmed = 0;
      let throttled = 0;
      let other = 0;
      for (const shift of previous) {
        const date = toDateKey(addDays(new Date(`${shift.workDate}T12:00:00`), 7));
        if (date < today || taken.has(`${shift.rampProfileId}|${date}`)) { occupied++; continue; }
        if (absenceOn(state.absences, shift.rampProfileId, date)) { absent++; continue; }
        if (!activeAgents.has(shift.rampProfileId)) { other++; continue; }
        const copy = { rampProfileId: shift.rampProfileId, workDate: date, startsAtLocal: shift.startsAtLocal,
          endsAtLocal: shift.endsAtLocal };
        if (shiftOverlaps(copy, shiftsOf(placed, shift.rampProfileId)).length) { overlapping++; continue; }
        // After the first 429 the rest of the week would only be refused too: it is counted without sending it.
        if (throttled) { throttled++; continue; }
        try {
          await recordHumanResourcesShift(crypto.randomUUID(), { rampProfileId: shift.rampProfileId, stationId: shift.stationId,
            terminalId: shift.terminalId, workDate: date, startsAtLocal: withSeconds(shift.startsAtLocal),
            endsAtLocal: withSeconds(shift.endsAtLocal), notes: null });
          created++;
          placed.push(copy);
        } catch (error) {
          if (error?.code === 'shift_on_approved_absence') absent++;
          else if (error?.code === 'shift_day_taken') occupied++;
          // No answer (a 408 neither), or a server failure: the shift may be saved or not; copying again only fills the
          // free days.
          else if (typeof error?.status !== 'number' || error.status === 408 || isServerFailure(error)) unconfirmed++;
          else if (error.status === 429) throttled++;
          else other++;
        }
      }
      const skipped = absent + occupied + overlapping + unconfirmed + throttled + other;
      const details = [absent && `${absent} por ausencia aprobada`, occupied && `${occupied} por día ocupado o pasado`,
        overlapping && `${overlapping} por solaparse con otro turno del agente`,
        unconfirmed && `${unconfirmed} sin confirmar porque el servidor falló o no respondió: copia la semana otra vez`,
        throttled && `${throttled} sin copiar por demasiadas solicitudes seguidas: espera un minuto y copia la semana otra vez`,
        other && `${other} sin acceso, sin alcance o agente inactivo`].filter(Boolean).join(', ');
      setNotice(previous.length === 0 ? 'La semana anterior no tiene turnos.'
        : `Semana copiada: ${created} turnos creados${skipped ? `, ${skipped} omitidos (${details})` : ''}.`);
      onChanged?.();
    } catch (error) {
      setNotice(problem(error, 'copy'));
    } finally {
      setWorking('');
    }
  }

  if (state.status === 'loading') return <p role="status" className="rounded-xl bg-white/70 p-5 text-sm dark:bg-surface-dark-card">Cargando la semana…</p>;
  if (state.status !== 'success') return <div role="alert" className="rounded-xl border border-status-danger/30 p-5 text-sm text-status-danger">
    <p>{state.status === 'forbidden' ? 'No tienes acceso al editor de turnos.'
      : state.status === 'unauthorized' ? 'La sesión expiró. Vuelve a iniciar sesión.' : 'No se pudo cargar la semana.'}</p>
    {state.status === 'error' && <button type="button" onClick={() => setLocalRevision(value => value + 1)}
      className="mt-3 rounded-lg bg-accent-600 px-3 py-2 text-sm font-semibold text-white">Reintentar</button>}
  </div>;

  const byCell = new Map(state.shifts.map(item => [`${item.rampProfileId}|${item.workDate}`, item]));
  const active = new Set(state.agents.map(agent => agent.rampProfileId));
  // Shifts left by an agent who no longer works the ramp (before the release path existed) are shown to be removed.
  const former = [...new Map(state.shifts.filter(item => !active.has(item.rampProfileId))
    .map(item => [item.rampProfileId, { rampProfileId: item.rampProfileId, agentName: item.agentName,
      employeeNumber: item.employeeNumber, inactive: true }]))
    .values()];
  const everyone = [...state.agents, ...former];
  // The picker offers the agents «Mostrar» keeps, alphabetically; the grid shows the week of the chosen one.
  const choices = sortByName(everyone.filter(agent => offeredUnder(agent, agentFilter)), agent => agent.agentName);
  const agentOptions = choices.map(agent => ({ value: agent.rampProfileId, label: agent.agentName,
    hint: agent.employeeNumber || undefined, keywords: agent.employeeNumber ? [agent.employeeNumber] : [],
    group: agent.inactive ? 'Ya no trabajan en rampa' : agent.ready ? 'Pueden operar' : 'Les falta algo' }));
  const chosen = choices.find(agent => agent.rampProfileId === agentId) ?? null;
  const rows = chosen ? [chosen] : [];
  const counts = { ready: state.agents.filter(agent => agent.ready).length,
    missing: state.agents.filter(agent => !agent.ready).length, all: state.agents.length };

  /** Another agent closes the forms of the one before: they belong to its row. */
  function chooseAgent(value) {
    if (value === agentId) return;
    setAgentId(value);
    setCell(null);
    setAdjusting(null);
  }

  return (
    <section aria-label="Editor semanal de turnos" className="space-y-3 rounded-2xl border border-black/5 bg-white/70 p-4 shadow-sm dark:border-white/5 dark:bg-surface-dark-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Programar turnos · semana del {from} al {to}</h2>
          <p className="text-xs text-text-secondary-light">Elige una celda para asignar una plantilla en una estación y terminal del agente.</p>
        </div>
        <button type="button" disabled={busy} onClick={copyPreviousWeek}
          className="rounded-lg border border-accent-600 px-3 py-2 text-sm font-semibold text-accent-600 disabled:opacity-50">
          Copiar semana anterior</button>
      </div>
      {working && <p role="status" className="text-sm text-text-secondary-light">{working} {WAIT}</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {state.stale && <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-text-secondary-light">
        No se pudo volver a leer la semana: puede faltar el último cambio.
        <button type="button" onClick={() => setLocalRevision(value => value + 1)}
          className="rounded-lg border border-accent-600 px-2 py-1 text-xs font-semibold text-accent-600">
          Actualizar la semana</button></p>}
      {state.absences === null && <p className="text-xs text-text-secondary-light">
        No pudimos leer las ausencias aprobadas de la semana; ELEVANT igual impide programar un turno sobre ellas.</p>}
      {everyone.length > 0 && <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs font-semibold">Mostrar
          <select value={agentFilter} onChange={event => {
            const filter = event.target.value;
            setAgentFilter(filter);
            // An agent the new filter leaves out is no longer the chosen one.
            if (agentId && !everyone.some(agent => agent.rampProfileId === agentId && offeredUnder(agent, filter))) chooseAgent('');
          }} className="rounded-lg border bg-white p-2 text-sm font-normal dark:bg-surface-dark">
            {AGENT_FILTERS.map(([value, label]) => <option key={value} value={value}>{`${label} (${counts[value]})`}</option>)}
          </select></label>
        <Combobox id={agentFieldId} label="Agente" className="min-w-[16rem] flex-1 sm:max-w-sm" value={chosen ? agentId : ''}
          options={agentOptions} allowOther={false} clearable placeholder="Busca por nombre o número de empleado"
          emptyText="Ningún agente coincide." onChange={chooseAgent} />
      </div>}
      {everyone.length === 0 ? <p className="rounded-xl border p-6 text-center text-sm">No hay agentes de rampa activos.</p>
        : agentOptions.length === 0 ? <p className="rounded-xl border p-6 text-center text-sm">
          Ningún agente {agentFilter === 'ready' ? 'puede operar' : 'tiene requisitos pendientes'} esta semana. Elige «Todos» en «Mostrar».</p>
        : !chosen ? <p role="note" className="rounded-xl border border-dashed p-6 text-center text-sm text-text-secondary-light">
          Elige un agente en «Agente» para ver y programar su semana.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] border-separate border-spacing-1 text-left text-xs">
            <thead><tr><th className="p-2 text-text-secondary-light">Agente</th>
              {days.map(day => <th key={toDateKey(day)} className="p-2 font-semibold capitalize">{DAY.format(day)}</th>)}</tr></thead>
            <tbody>{rows.map(agent => <tr key={agent.rampProfileId}>
              <th scope="row" className="p-2 align-top font-semibold">{agent.agentName}
                {agent.inactive
                  ? <span className="mt-1 block w-max rounded-full bg-black/10 px-2 py-0.5 text-[10px] font-semibold">
                    Ya no trabaja en rampa</span>
                  : <span className={`mt-1 block w-max rounded-full px-2 py-0.5 text-[10px] font-semibold ${agent.ready
                    ? 'bg-status-success/15 text-status-success' : 'bg-status-danger/15 text-status-danger'}`}>
                    {agent.ready ? 'Puede operar' : 'Le falta algo'}</span>}</th>
              {days.map(day => {
                const date = toDateKey(day);
                const shift = byCell.get(`${agent.rampProfileId}|${date}`);
                const past = date < today;
                const absence = absenceOn(state.absences, agent.rampProfileId, date);
                return <td key={date} className="h-16 rounded-lg border border-black/5 p-1 align-top dark:border-white/10">
                  {absence && <p className="mb-1 w-max rounded-full bg-status-warning/15 px-2 py-0.5 text-[10px] font-semibold text-status-warning">
                    {absence.type === 'Restriction' ? 'Restricción aprobada' : 'Ausencia aprobada'}</p>}
                  {shift ? <div className="space-y-1">
                    <p className="font-semibold">{time(shift.startsAtLocal)}–{time(shift.endsAtLocal)}</p>
                    <p className="text-text-secondary-light">{BLOCK[shift.block]} · {shift.stationCode} {shift.terminalCode}</p>
                    {!past && <div className="flex flex-wrap gap-2">
                      {!agent.inactive && <button type="button" disabled={busy} onClick={() => openAdjustment(shift)}
                        aria-label={`Ajustar horario de ${agent.agentName} el ${date}`}
                        className="text-accent-600 underline disabled:opacity-50">Ajustar</button>}
                      <button type="button" disabled={busy} onClick={() => remove(shift)}
                        aria-label={`Quitar turno de ${agent.agentName} el ${date}`}
                        className="text-status-danger underline disabled:opacity-50">Quitar</button>
                    </div>}
                  </div> : !past && !absence && !agent.inactive && <button type="button" disabled={busy}
                    onClick={() => openCell(agent, date)}
                    aria-label={`Asignar turno a ${agent.agentName} el ${date}`}
                    className="h-full w-full rounded-md text-text-secondary-light hover:bg-accent-600/10 disabled:opacity-50">+</button>}
                </td>;
              })}
            </tr>)}</tbody>
          </table>
        </div>
      )}
      {adjusting && <ShiftAdjustmentForm adjusting={adjusting} agentShifts={shiftsOf(state.nearby, adjusting.shift.rampProfileId)}
        today={today} working={working} onSave={saveAdjustment}
        onChange={changes => setAdjusting(current => ({ ...current, ...changes, message: '' }))}
        onCancel={() => setAdjusting(null)} />}
      {cell && <ShiftCellForm cell={cell} agentShifts={shiftsOf(state.nearby, cell.agent.rampProfileId)} today={today}
        working={working} onSave={saveCell}
        onChange={changes => setCell(current => ({ ...current, ...changes, message: '' }))}
        onCancel={() => setCell(null)} />}
    </section>
  );
}

/**
 * «Asignar turno» of one free cell: a template at a station and terminal of the agent, whose «Inicio» and «Fin» can be
 * typed over (the template then reads «Personalizado», as in OCC's OccShiftPanel; 16-dic). Before sending it says what
 * the server would refuse (equal times, more than 16 hours, a station without terminal, a shift the agent already has
 * that day) and that the hours would overlap the agent's shift of the day before or after; each template that would
 * says so in the list. The button says why it waits.
 */
function ShiftCellForm({ cell, agentShifts, today, working, onSave, onChange, onCancel }) {
  const ids = useId();
  const presetHelp = `${ids}-preset`;
  const reasonId = `${ids}-reason`;
  const selected = cell.stations?.find(item => item.id === cell.stationId);
  const preset = getOccShiftPreset(cell.presetId);
  const { startsAtLocal = '', endsAtLocal = '' } = cell;
  const overlapsOf = item => shiftOverlaps({ workDate: cell.date, startsAtLocal: item.startsAtLocal,
    endsAtLocal: item.endsAtLocal }, agentShifts);
  const complete = Boolean(startsAtLocal && endsAtLocal);
  const hoursProblem = complete ? shiftDurationProblem(startsAtLocal, endsAtLocal) : '';
  const overlaps = complete && !hoursProblem ? overlapsOf({ startsAtLocal, endsAtLocal }) : [];
  const endNote = complete ? shiftEndNote(startsAtLocal, endsAtLocal) : '';
  // A template that does not fit is changed in the list; typed hours, in the fields.
  const change = preset ? 'Elige otra plantilla' : 'Cambia las horas';
  const ready = cell.status === 'ready' && cell.stations.length > 0;
  const reasons = ready ? [
    working && `${working} ${WAIT}`,
    cell.hasShift && `${cell.agent.agentName} ya tiene un turno ese día.`,
    !startsAtLocal && 'Escribe la hora de inicio o elige una plantilla.',
    !endsAtLocal && 'Escribe la hora de fin o elige una plantilla.',
    hoursProblem && (preset ? 'Elige otra plantilla: sus horas no son válidas.' : hoursReason(startsAtLocal, endsAtLocal)),
    ...overlaps.map(overlap => `${change}: se solapa con el turno del ${shiftDayLabel(overlap.shift.workDate)}.`),
    !cell.stationId && 'Elige una estación.',
    cell.stationId && !cell.terminalId && 'Elige una terminal de la estación.',
  ] : [];
  const blocked = hasReason(reasons);
  const hoursInvalid = Boolean(hoursProblem) || overlaps.length > 0;
  const overlapIds = overlaps.map((_, index) => `${ids}-overlap-${index}`);
  const presetDescribers = [(hoursProblem || endNote) && presetHelp, ...overlapIds].filter(Boolean).join(' ');
  // «Inicio» names the overlap with the day before, «Fin» the one with the next day, as «Ajustar horario» does.
  const timeDescribers = field => [hoursProblem && presetHelp, field === 'end' && !hoursProblem && endNote && presetHelp,
    ...overlaps.map((overlap, index) => (overlap.before === (field === 'start') ? overlapIds[index] : null))]
    .filter(Boolean).join(' ') || undefined;
  const timeInvalid = field => Boolean(hoursProblem) || overlaps.some(overlap => overlap.before === (field === 'start'));

  function submit(event) {
    event.preventDefault();
    if (!blocked) void onSave();
  }

  return (
    <form onSubmit={submit} aria-label="Asignar turno" className="grid gap-2 rounded-xl border border-accent-600/30 p-3 sm:grid-cols-3">
      <p className="sm:col-span-3 font-semibold">{cell.agent.agentName} · {cell.date}</p>
      {cell.status === 'loading' && <p role="status" className="sm:col-span-3 text-sm">Cargando estaciones del agente…</p>}
      {cell.status === 'error' && <p role="alert" className="sm:col-span-3 text-sm text-status-danger">{cell.message}</p>}
      {cell.status === 'ready' && (cell.stations.length === 0
        ? <p role="alert" className="sm:col-span-3 text-sm text-status-danger">El agente no tiene estación ni terminal vigente ese día.</p>
        : <>
          <label className="grid gap-1 text-sm">Plantilla
            <select value={cell.presetId} onChange={event => {
              const chosen = getOccShiftPreset(event.target.value);
              // A template fills «Inicio» and «Fin»; «Personalizado» keeps the hours on screen to be typed over.
              onChange(chosen ? { presetId: chosen.id, startsAtLocal: chosen.startsAtLocal, endsAtLocal: chosen.endsAtLocal }
                : { presetId: '' });
            }}
              aria-invalid={preset && hoursInvalid ? true : undefined}
              aria-describedby={(preset && presetDescribers) || undefined}
              className="rounded-lg border px-2 py-2"><option value="">Personalizado</option>{OCC_SHIFT_PRESETS.map(item => {
                const clash = overlapsOf(item)[0];
                return <option key={item.id} value={item.id}>{clash
                  ? `${item.label} · se solapa con el turno del ${shiftDayLabel(clash.shift.workDate)}` : item.label}</option>;
              })}</select></label>
          <div className="grid grid-cols-2 gap-2 sm:col-span-2">
            <label className="grid gap-1 text-sm">Inicio
              <input type="time" step="60" required value={startsAtLocal} aria-invalid={timeInvalid('start') ? true : undefined}
                aria-describedby={timeDescribers('start')}
                onChange={event => onChange({ startsAtLocal: event.target.value, presetId: '' })}
                className="rounded-lg border px-2 py-2" /></label>
            <label className="grid gap-1 text-sm">Fin
              <input type="time" step="60" required value={endsAtLocal} aria-invalid={timeInvalid('end') ? true : undefined}
                aria-describedby={timeDescribers('end')}
                onChange={event => onChange({ endsAtLocal: event.target.value, presetId: '' })}
                className="rounded-lg border px-2 py-2" /></label>
          </div>
          <label className="grid gap-1 text-sm">Estación
            <select value={cell.stationId} onChange={event => {
              const station = cell.stations.find(item => item.id === event.target.value);
              onChange({ stationId: event.target.value, terminalId: station?.terminals[0]?.id ?? '' });
            }} className="rounded-lg border px-2 py-2">{cell.stations.map(station =>
              <option key={station.id} value={station.id}>{station.code}</option>)}</select></label>
          <label className="grid gap-1 text-sm">Terminal
            <select value={cell.terminalId} onChange={event => onChange({ terminalId: event.target.value })}
              className="rounded-lg border px-2 py-2">{(selected?.terminals ?? []).map(terminal =>
                <option key={terminal.id} value={terminal.id}>{terminal.code}</option>)}</select></label>
          {hoursProblem
            ? <p id={presetHelp} role="alert" className="sm:col-span-3 text-xs font-medium text-status-danger">
              {hoursProblem} {change}.</p>
            : endNote && <p id={presetHelp} className="sm:col-span-3 text-xs text-text-secondary-light">{endNote}</p>}
          {overlaps.map((overlap, index) => <p key={overlap.shift.id ?? index} id={`${ids}-overlap-${index}`} role="alert"
            className="sm:col-span-3 text-xs font-medium text-status-danger">
            {overlapFix(overlap, today, change)}</p>)}
          {cell.hasShift && <p role="alert" className="sm:col-span-3 text-xs font-medium text-status-danger">
            {cell.agent.agentName} ya tiene un turno el {shiftDayLabel(cell.date)}: se programó después de cargar la
            semana. La actualizamos para mostrarlo; ajústalo desde su celda.</p>}
          <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
            <button type="submit" disabled={blocked} aria-describedby={blocked ? reasonId : undefined}
              className="rounded-lg bg-accent-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Asignar turno</button>
            <button type="button" onClick={onCancel} className="rounded-lg border px-3 py-2 text-sm">Cancelar</button>
          </div>
          <DisabledReason id={reasonId} reason={blocked ? reasons : null} className="sm:col-span-3" />
          {cell.message && <p role="alert" className="sm:col-span-3 text-sm text-status-danger">{cell.message}</p>}
        </>)}
    </form>
  );
}

/** The short reason of a broken hours rule, for the save button (the field says the long one). */
function hoursReason(startsAtLocal, endsAtLocal) {
  const broken = shiftHoursProblem(startsAtLocal, endsAtLocal);
  if (!broken) return '';
  return broken.code === 'same_time' ? 'Corrige las horas: el inicio y el fin coinciden.'
    : `Corrige las horas: el turno duraría ${formatShiftDuration(broken.minutes)} y el máximo es 16 h.`;
}

/**
 * «Ajustar horario» of one shift (3-E): the new local start and end (an end before the start finishes the next day)
 * and the reason the audit keeps. Each field says what the server would refuse (equal times, more than 16 hours) and
 * which neighbouring shift of the agent the new hours would overlap: the start for the shift of the day before, the end
 * for the next day's. An overlap the shift already had, not lengthened, is a warning that stops nothing. The button says why it waits, also when the hours are the ones the shift already has.
 */
function ShiftAdjustmentForm({ adjusting, agentShifts, today, working, onSave, onChange, onCancel }) {
  const { shift, startsAtLocal, endsAtLocal } = adjusting;
  const ids = useId();
  const hoursId = `${ids}-hours`;
  const endNoteId = `${ids}-end`;
  const reasonId = `${ids}-reason`;
  const overlapId = index => `${ids}-overlap-${index}`;
  const durationProblem = shiftDurationProblem(startsAtLocal, endsAtLocal);
  const endNote = shiftEndNote(startsAtLocal, endsAtLocal);
  const current = shiftOverlaps(shift, agentShifts);
  const overlaps = durationProblem ? [] : shiftOverlaps({ id: shift.id, workDate: shift.workDate, startsAtLocal,
    endsAtLocal }, agentShifts).map(overlap => ({ ...overlap, earlier: isEarlierOverlap(overlap, current) }));
  const broken = overlaps.filter(overlap => !overlap.earlier);
  const unchanged = startsAtLocal === time(shift.startsAtLocal) && endsAtLocal === time(shift.endsAtLocal);
  const reasons = [
    working && `${working} ${WAIT}`,
    !startsAtLocal && 'Escribe la hora de inicio.',
    !endsAtLocal && 'Escribe la hora de fin.',
    hoursReason(startsAtLocal, endsAtLocal),
    ...broken.map(overlap => `Corrige las horas: se solapan con el turno del ${shiftDayLabel(overlap.shift.workDate)}.`),
    unchanged && 'Cambia el inicio o el fin: ese ya es el horario del turno.',
    !validReason(adjusting.reason) && 'Escribe el motivo del ajuste (de 5 a 500 caracteres).',
  ];
  const blocked = hasReason(reasons);
  const describers = (field, own) => [durationProblem && hoursId, ...own,
    ...overlaps.map((overlap, index) => (overlap.before === (field === 'start') ? overlapId(index) : null))]
    .filter(Boolean).join(' ') || undefined;
  const startInvalid = Boolean(durationProblem) || broken.some(overlap => overlap.before);
  const endInvalid = Boolean(durationProblem) || broken.some(overlap => !overlap.before);

  function submit(event) {
    event.preventDefault();
    if (!blocked) void onSave();
  }

  return (
    <form onSubmit={submit} aria-label="Ajustar horario"
      className="grid gap-2 rounded-xl border border-accent-600/30 p-3 sm:grid-cols-4">
      <p className="sm:col-span-4 font-semibold">{shift.agentName} · {shift.workDate} · Turno actual
        {' '}{time(shift.startsAtLocal)}–{time(shift.endsAtLocal)} · {shift.stationCode} {shift.terminalCode}</p>
      <label className="grid gap-1 text-sm">Inicio
        <input type="time" step="60" required value={startsAtLocal} aria-invalid={startInvalid ? true : undefined}
          aria-describedby={describers('start', [])}
          onChange={event => onChange({ startsAtLocal: event.target.value })} className="rounded-lg border px-2 py-2" /></label>
      <label className="grid gap-1 text-sm">Fin
        <input type="time" step="60" required value={endsAtLocal} aria-invalid={endInvalid ? true : undefined}
          aria-describedby={describers('end', [endNote && endNoteId])}
          onChange={event => onChange({ endsAtLocal: event.target.value })} className="rounded-lg border px-2 py-2" /></label>
      <div className="sm:col-span-2">
        <ReasonField label="Motivo del ajuste" value={adjusting.reason} onChange={reason => onChange({ reason })}
          hint="Queda en la auditoría." />
      </div>
      {durationProblem && <p id={hoursId} role="alert" className="sm:col-span-4 text-xs font-medium text-status-danger">{durationProblem}</p>}
      {endNote && <p id={endNoteId} className="sm:col-span-4 text-xs text-text-secondary-light">{endNote}</p>}
      {overlaps.map((overlap, index) => <p key={overlap.shift.id ?? index} id={overlapId(index)}
        role={overlap.earlier ? 'status' : 'alert'} className={`sm:col-span-4 text-xs font-medium ${overlap.earlier
          ? 'text-status-warning' : 'text-status-danger'}`}>
        {overlap.earlier ? earlierOverlapNote(overlap, today) : overlapFix(overlap, today, 'Cambia las horas')}</p>)}
      <p className="sm:col-span-4 text-xs text-text-secondary-light">El nuevo horario debe seguir cubriendo las posiciones
        y operaciones del agente y dura como máximo 16 horas.</p>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-4">
        <button type="submit" disabled={blocked} aria-describedby={blocked ? reasonId : undefined}
          className="rounded-lg bg-accent-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Guardar horario</button>
        <button type="button" onClick={onCancel} className="rounded-lg border px-3 py-2 text-sm">Cancelar</button>
      </div>
      <DisabledReason id={reasonId} reason={blocked ? reasons : null} className="sm:col-span-4" />
      {adjusting.message && <p role="alert" className="sm:col-span-4 text-sm text-status-danger">{adjusting.message}</p>}
    </form>
  );
}
