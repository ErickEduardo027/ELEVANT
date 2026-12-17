import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WeeklyShiftEditor, {
  MAX_SHIFT_MINUTES as legacyMaxMinutes, shiftDurationMinutes as legacyDurationMinutes,
  shiftDurationProblem as legacyDurationProblem,
} from './WeeklyShiftEditor';
import { MAX_SHIFT_MINUTES, shiftDurationMinutes, shiftDurationProblem } from '../../schedules/shiftRules';
import {
  adjustHumanResourcesShift, getAllHumanResourcesShifts, getHumanResourcesShiftAssignmentOptions,
  listRampAgentReadiness, recordHumanResourcesShift, removeHumanResourcesShift,
} from '../../../services/humanResourcesShiftsReadService';

import { getApprovedAbsences } from '../../../services/humanResourcesAvailabilityService';
import { businessToday } from '../../../services/businessDay';

vi.mock('../../../services/humanResourcesShiftsReadService', () => ({
  getAllHumanResourcesShifts: vi.fn(), getHumanResourcesShiftAssignmentOptions: vi.fn(), listRampAgentReadiness: vi.fn(),
  recordHumanResourcesShift: vi.fn(), removeHumanResourcesShift: vi.fn(), adjustHumanResourcesShift: vi.fn(),
}));
vi.mock('../../../services/humanResourcesAvailabilityService', () => ({ getApprovedAbsences: vi.fn() }));
// «Today» is fixed so a test can put a neighbouring shift in the past; the 2099 weeks stay in the future.
vi.mock('../../../services/businessDay', async importOriginal => ({ ...(await importOriginal()), businessToday: vi.fn() }));

const agent = { rampProfileId: 'p-1', agentName: 'Ana Ramp', employeeNumber: 'E-1', ready: true, items: [] };
const station = { id: 's-1', code: 'PUJ', terminals: [{ id: 't-1', code: 'T1' }] };
// A week fully in the future so every day is editable.
const weekStart = new Date(2099, 0, 5);
const existing = { id: 'sh-1', rampProfileId: 'p-1', agentName: 'Ana Ramp', employeeNumber: 'E-1', stationId: 's-1',
  stationCode: 'PUJ', terminalId: 't-1', terminalCode: 'T1', workDate: '2099-01-06', startsAtLocal: '07:00:00',
  endsAtLocal: '16:00:00', block: 'Morning', positionId: null, positionCode: null, version: 'AAAAAAAAB9E=' };

beforeEach(() => {
  businessToday.mockReturnValue('2026-12-10');
  listRampAgentReadiness.mockResolvedValue([agent, { ...agent, rampProfileId: 'p-2', agentName: 'Luis Ramp', ready: false }]);
  getAllHumanResourcesShifts.mockResolvedValue([existing]);
  getHumanResourcesShiftAssignmentOptions.mockResolvedValue({ rampProfileId: 'p-1', workDate: '2099-01-05', hasShift: false,
    stations: [station] });
  recordHumanResourcesShift.mockResolvedValue({ id: 'new' });
  removeHumanResourcesShift.mockResolvedValue(undefined);
  getApprovedAbsences.mockResolvedValue([]);
  vi.stubGlobal('crypto', { randomUUID: () => '00000000-0000-4000-8000-000000000001' });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

/**
 * Chooses the agent whose week the grid shows (16-dic): «Mostrar» first when given (the agents who can operate by
 * default), then the agent in «Agente».
 */
async function choose(name = 'Ana Ramp', filter) {
  if (filter) await userEvent.selectOptions(await screen.findByLabelText('Mostrar'), filter);
  await userEvent.click(await screen.findByRole('combobox', { name: 'Agente' }));
  await userEvent.click(screen.getByRole('option', { name: new RegExp(`^${name}`) }));
}

it('shows each agent with readiness, assigns a template and removes a future shift', async () => {
  const onChanged = vi.fn();
  render(<WeeklyShiftEditor weekStart={weekStart} onChanged={onChanged} />);
  const editor = await screen.findByRole('region', { name: 'Editor semanal de turnos' });
  await choose('Luis Ramp', 'all');
  expect(within(editor).getByText('Le falta algo', { selector: 'span' })).toBeInTheDocument();
  await choose();
  expect(within(editor).getByText('Puede operar', { selector: 'span' })).toBeInTheDocument();
  expect(within(editor).getByText('07:00–16:00')).toBeInTheDocument();

  // Wednesday night ends on Thursday at 08:00, after Tuesday's shift: nothing overlaps.
  await userEvent.click(screen.getByRole('button', { name: 'Asignar turno a Ana Ramp el 2099-01-07' }));
  const form = await screen.findByRole('form', { name: 'Asignar turno' });
  await userEvent.selectOptions(within(form).getByLabelText('Plantilla'), 'night-2300');
  expect(within(form).getByText('Termina al día siguiente a las 08:00, hora local de la estación.')).toBeInTheDocument();
  await userEvent.click(within(form).getByRole('button', { name: 'Asignar turno' }));
  expect(recordHumanResourcesShift).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000001', { rampProfileId: 'p-1',
    stationId: 's-1', terminalId: 't-1', workDate: '2099-01-07', startsAtLocal: '23:00:00', endsAtLocal: '08:00:00', notes: null });
  expect(await screen.findByText(/Turno 23:00–08:00 asignado a Ana Ramp el 2099-01-07/)).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Quitar turno de Ana Ramp el 2099-01-06' }));
  // The removal carries the shift's version and the intent's key (2-N11).
  expect(removeHumanResourcesShift).toHaveBeenCalledWith('sh-1', 'AAAAAAAAB9E=', '00000000-0000-4000-8000-000000000001');
  expect(onChanged).toHaveBeenCalledTimes(2);
});

it('copies last week onto the free days only', async () => {
  getAllHumanResourcesShifts.mockResolvedValueOnce([existing])
    .mockResolvedValueOnce([{ ...existing, id: 'old-1', workDate: '2098-12-30' }, { ...existing, id: 'old-2', workDate: '2098-12-29' }]);
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Copiar semana anterior' }));
  // 12-29 → 01-05 is free; 12-30 → 01-06 already has a shift.
  expect(recordHumanResourcesShift).toHaveBeenCalledTimes(1);
  expect(recordHumanResourcesShift.mock.calls[0][1]).toMatchObject({ workDate: '2099-01-05', startsAtLocal: '07:00:00', endsAtLocal: '16:00:00' });
  expect(await screen.findByText(/1 turnos creados, 1 omitidos/)).toBeInTheDocument();
});

it('explains a forbidden editor', async () => {
  listRampAgentReadiness.mockRejectedValueOnce({ status: 403 });
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('No tienes acceso al editor de turnos.');
});

it('marks approved absences, never copies onto them and counts why each shift was skipped (2-N24)', async () => {
  getApprovedAbsences.mockResolvedValue([{ id: 'r-1', rampProfileId: 'p-2', type: 'DayOff', status: 'Approved',
    startsOn: '2099-01-05', endsOn: '2099-01-07' }]);
  getAllHumanResourcesShifts.mockResolvedValueOnce([existing]).mockResolvedValueOnce([
    { ...existing, id: 'old-1', rampProfileId: 'p-2', agentName: 'Luis Ramp', workDate: '2098-12-29' },
    { ...existing, id: 'old-2', workDate: '2098-12-31' },
    { ...existing, id: 'old-3', workDate: '2099-01-01' },
    // An agent who left the ramp gets no copy: skipped without asking the server.
    { ...existing, id: 'old-4', rampProfileId: 'p-9', agentName: 'Pérez Baja', workDate: '2099-01-02' },
  ]);
  recordHumanResourcesShift.mockResolvedValueOnce({ id: 'new' })
    .mockRejectedValueOnce({ status: 409, code: 'shift_on_approved_absence' });
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose('Luis Ramp', 'missing');
  const editor = await screen.findByRole('region', { name: 'Editor semanal de turnos' });
  expect(within(editor).getAllByText('Ausencia aprobada')).toHaveLength(3);
  // A day of the absence takes no new shift from the grid.
  expect(screen.queryByRole('button', { name: 'Asignar turno a Luis Ramp el 2099-01-05' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Asignar turno a Luis Ramp el 2099-01-08' })).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Copiar semana anterior' }));
  // Luis is off on 01-05: skipped before asking; the server refuses another absence it knows about.
  expect(recordHumanResourcesShift).toHaveBeenCalledTimes(2);
  expect(recordHumanResourcesShift.mock.calls.map(call => call[1].workDate)).toEqual(['2099-01-07', '2099-01-08']);
  expect(await screen.findByText('Semana copiada: 1 turnos creados, 3 omitidos (2 por ausencia aprobada, 1 sin acceso, sin alcance o agente inactivo).'))
    .toBeInTheDocument();
});

it('explains a shift still worked, reads the week again and lets former agents lose their shifts', async () => {
  const former = { ...existing, id: 'sh-9', rampProfileId: 'p-9', agentName: 'Pérez Baja', workDate: '2099-01-08',
    version: 'AAAAAAAAB9Z=' };
  getAllHumanResourcesShifts.mockResolvedValue([existing, former]);
  removeHumanResourcesShift.mockRejectedValueOnce({ status: 409, code: 'shift_in_use' });
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Quitar turno de Ana Ramp el 2099-01-06' }));
  expect(await screen.findByText(/ya cubre posiciones o tiene operaciones asignadas/)).toBeInTheDocument();
  await vi.waitFor(() => expect(getAllHumanResourcesShifts).toHaveBeenCalledTimes(2));

  // A shift of an agent who left the ramp before the release path stays removable.
  const editor = await screen.findByRole('region', { name: 'Editor semanal de turnos' });
  // An agent who left the ramp is offered under any «Mostrar», in its own group.
  await choose('Pérez Baja');
  expect(within(editor).getByText('Ya no trabaja en rampa')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Asignar turno a Pérez Baja el 2099-01-09' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Quitar turno de Pérez Baja el 2099-01-08' }));
  expect(removeHumanResourcesShift).toHaveBeenLastCalledWith('sh-9', 'AAAAAAAAB9Z=', '00000000-0000-4000-8000-000000000001');
});

it('keeps working when the absences cannot be read and offers a retry when the week fails', async () => {
  getApprovedAbsences.mockRejectedValueOnce({ status: 403 });
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  expect(await screen.findByText(/No pudimos leer las ausencias aprobadas/)).toBeInTheDocument();
  cleanup();
  listRampAgentReadiness.mockRejectedValueOnce(new Error('network'));
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByRole('region', { name: 'Editor semanal de turnos' })).toBeInTheDocument();
});

it('adjusts the hours of a future shift with a reason, its version and the intent key (3-E)', async () => {
  const onChanged = vi.fn();
  adjustHumanResourcesShift
    .mockRejectedValueOnce(Object.assign(new Error('HTTP 409'), { status: 409, code: 'shift_uncovers_work' }))
    .mockResolvedValueOnce({ id: 'sh-1', startsAtLocal: '06:00:00', endsAtLocal: '17:30:00', version: 'AAAAAAAAB9I=' });
  render(<WeeklyShiftEditor weekStart={weekStart} onChanged={onChanged} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajustar horario de Ana Ramp el 2099-01-06' }));
  const form = await screen.findByRole('form', { name: 'Ajustar horario' });
  expect(within(form).getByText(/Turno actual 07:00–16:00/)).toBeInTheDocument();
  expect(within(form).getByLabelText('Inicio')).toHaveValue('07:00');
  const save = within(form).getByRole('button', { name: 'Guardar horario' });
  expect(save).toBeDisabled();
  await userEvent.clear(within(form).getByLabelText('Inicio'));
  await userEvent.type(within(form).getByLabelText('Inicio'), '06:00');
  await userEvent.clear(within(form).getByLabelText('Fin'));
  await userEvent.type(within(form).getByLabelText('Fin'), '17:30');
  await userEvent.type(within(form).getByLabelText('Motivo del ajuste'), '  Refuerzo por vuelos retrasados  ');
  await userEvent.click(save);

  // A broken rule keeps the form with the reason in Spanish.
  expect(await within(form).findByRole('alert')).toHaveTextContent(
    'El nuevo horario deja sin cubrir posiciones u operaciones que el agente ya tiene en ese turno.');
  await userEvent.click(save);
  expect(await screen.findByText('Horario del 2099-01-06 de Ana Ramp ajustado a 06:00–17:30.')).toBeInTheDocument();
  const command = { startsAtLocal: '06:00:00', endsAtLocal: '17:30:00', reason: 'Refuerzo por vuelos retrasados',
    expectedVersion: 'AAAAAAAAB9E=' };
  expect(adjustHumanResourcesShift).toHaveBeenNthCalledWith(1, 'sh-1', command, '00000000-0000-4000-8000-000000000001');
  expect(adjustHumanResourcesShift).toHaveBeenNthCalledWith(2, 'sh-1', command, '00000000-0000-4000-8000-000000000001');
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('form', { name: 'Ajustar horario' })).not.toBeInTheDocument();
});

it('refuses more than 16 hours on the client, crossing midnight, and counts the reason live (3-E)', async () => {
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajustar horario de Ana Ramp el 2099-01-06' }));
  const form = await screen.findByRole('form', { name: 'Ajustar horario' });
  const save = within(form).getByRole('button', { name: 'Guardar horario' });
  const reason = within(form).getByLabelText('Motivo del ajuste');
  expect(reason.tagName).toBe('TEXTAREA');
  expect(within(form).getByText('Faltan 5 caracteres.')).toBeInTheDocument();
  await userEvent.type(reason, 'Refuerzo');
  expect(within(form).getByText('8 de 500.')).toBeInTheDocument();
  // 20:00 to 13:00 ends the next day: 17 hours, one more than the server takes.
  await userEvent.clear(within(form).getByLabelText('Inicio'));
  await userEvent.type(within(form).getByLabelText('Inicio'), '20:00');
  await userEvent.clear(within(form).getByLabelText('Fin'));
  await userEvent.type(within(form).getByLabelText('Fin'), '13:00');
  expect(within(form).getByRole('alert')).toHaveTextContent('El turno dura como máximo 16 horas; así duraría 17 h.');
  expect(within(form).getByLabelText('Fin')).toHaveAttribute('aria-invalid', 'true');
  expect(save).toBeDisabled();
  // 20:00 to 12:00 is exactly 16 hours: allowed, and it says it finishes the next day.
  await userEvent.clear(within(form).getByLabelText('Fin'));
  await userEvent.type(within(form).getByLabelText('Fin'), '12:00');
  expect(within(form).queryByRole('alert')).not.toBeInTheDocument();
  expect(within(form).getByText('Termina al día siguiente a las 12:00, hora local de la estación.')).toBeInTheDocument();
  expect(save).toBeEnabled();
  expect(adjustHumanResourcesShift).not.toHaveBeenCalled();
});

it('keeps the hour rules at their old path: the same functions as the shared module (10-dic)', () => {
  expect(legacyMaxMinutes).toBe(MAX_SHIFT_MINUTES);
  expect(legacyDurationMinutes).toBe(shiftDurationMinutes);
  expect(legacyDurationProblem).toBe(shiftDurationProblem);
  expect(legacyDurationMinutes('22:00', '06:00')).toBe(480);
  expect(legacyDurationProblem('06:00', '22:30')).toBe('El turno dura como máximo 16 horas; así duraría 16 h 30 min.');
});

it('reads the week again when the shift changed meanwhile (3-E)', async () => {
  adjustHumanResourcesShift.mockRejectedValueOnce(Object.assign(new Error('HTTP 409'), { status: 409,
    code: 'version_conflict' }));
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajustar horario de Ana Ramp el 2099-01-06' }));
  const form = await screen.findByRole('form', { name: 'Ajustar horario' });
  await userEvent.type(within(form).getByLabelText('Motivo del ajuste'), 'Refuerzo por vuelos retrasados');
  await userEvent.clear(within(form).getByLabelText('Fin'));
  await userEvent.type(within(form).getByLabelText('Fin'), '18:00');
  await userEvent.click(within(form).getByRole('button', { name: 'Guardar horario' }));
  expect(await screen.findByText('El turno cambió mientras lo editabas. Actualizamos la semana; revisa e intenta de nuevo.'))
    .toBeInTheDocument();
  await vi.waitFor(() => expect(getAllHumanResourcesShifts).toHaveBeenCalledTimes(2));
});


it('a refresh of the same week keeps the grid and the open form on screen while it re-reads them', async () => {
  const { rerender } = render(<WeeklyShiftEditor weekStart={weekStart} revision={0} />);
  await choose();
  await screen.findByRole('region', { name: 'Editor semanal de turnos' });
  await userEvent.click(screen.getByRole('button', { name: 'Asignar turno a Ana Ramp el 2099-01-05' }));
  await screen.findByRole('form', { name: 'Asignar turno' });

  let release;
  getAllHumanResourcesShifts.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve([existing]); }));
  rerender(<WeeklyShiftEditor weekStart={weekStart} revision={1} />);
  // While the refresh is in flight nothing is replaced by «Cargando la semana…».
  expect(screen.queryByText('Cargando la semana…')).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Editor semanal de turnos' })).toBeInTheDocument();
  expect(screen.getByRole('form', { name: 'Asignar turno' })).toBeInTheDocument();
  release();
  expect(await screen.findByRole('form', { name: 'Asignar turno' })).toBeInTheDocument();
  expect(getAllHumanResourcesShifts).toHaveBeenCalledTimes(2);
});

it('another week starts loading again', async () => {
  const { rerender } = render(<WeeklyShiftEditor weekStart={weekStart} revision={0} />);
  await choose();
  await screen.findByRole('region', { name: 'Editor semanal de turnos' });
  getAllHumanResourcesShifts.mockImplementationOnce(() => new Promise(() => {}));
  rerender(<WeeklyShiftEditor weekStart={new Date(2099, 0, 12)} revision={0} />);
  expect(await screen.findByText('Cargando la semana…')).toBeInTheDocument();
});

it('refuses a template that would overlap the agent\'s next shift, in the list, the field and the button (10-dic)', async () => {
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Asignar turno a Ana Ramp el 2099-01-05' }));
  const form = await screen.findByRole('form', { name: 'Asignar turno' });
  const template = within(form).getByLabelText('Plantilla');
  // Before choosing, the list says which template would run into Tuesday's 07:00 shift.
  expect(within(template).getByRole('option', { name: '23:00–08:00 · se solapa con el turno del mar, 6 ene' }))
    .toBeInTheDocument();
  expect(within(template).getByRole('option', { name: '07:00–16:00' })).toBeInTheDocument();
  const assign = within(form).getByRole('button', { name: 'Asignar turno' });
  expect(assign).toBeEnabled();

  await userEvent.selectOptions(template, 'night-2300');
  expect(within(form).getByRole('alert')).toHaveTextContent('Se solapa con el turno del mar, 6 ene (07:00–16:00): los dos '
    + 'coincidirían de 07:00 a 08:00 del mar, 6 ene. Elige otra plantilla o ajusta ese turno.');
  expect(template).toHaveAttribute('aria-invalid', 'true');
  expect(template).toHaveAccessibleDescription(expect.stringContaining('los dos coincidirían de 07:00 a 08:00 del mar, 6 ene'));
  expect(assign).toBeDisabled();
  expect(assign).toHaveAccessibleDescription('Elige otra plantilla: se solapa con el turno del mar, 6 ene.');
  await userEvent.click(assign);
  expect(recordHumanResourcesShift).not.toHaveBeenCalled();

  // 15:00 to 00:00 ends at midnight, before Tuesday's shift starts: allowed, and it says when it ends.
  await userEvent.selectOptions(template, 'evening-1500');
  expect(within(form).queryByRole('alert')).not.toBeInTheDocument();
  expect(within(form).getByText('Termina al día siguiente a las 00:00, hora local de la estación.')).toBeInTheDocument();
  expect(template).not.toHaveAttribute('aria-invalid');
  expect(assign).toBeEnabled();
  expect(assign).not.toHaveAccessibleDescription();
  await userEvent.click(assign);
  expect(recordHumanResourcesShift).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    workDate: '2099-01-05', startsAtLocal: '15:00:00', endsAtLocal: '00:00:00' }));
});

it('reads one day around the week, so the Sunday night shift before it counts on Monday (10-dic)', async () => {
  const sundayNight = { ...existing, id: 'sh-0', workDate: '2099-01-04', startsAtLocal: '23:00:00', endsAtLocal: '08:00:00',
    block: 'Night', version: 'AAAAAAAAB9A=' };
  getAllHumanResourcesShifts.mockResolvedValue([sundayNight, existing]);
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  const editor = await screen.findByRole('region', { name: 'Editor semanal de turnos' });
  expect(getAllHumanResourcesShifts).toHaveBeenCalledWith('2099-01-04', '2099-01-12', expect.anything());
  // The grid shows the week only.
  expect(within(editor).queryByText('23:00–08:00')).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Asignar turno a Ana Ramp el 2099-01-05' }));
  const form = await screen.findByRole('form', { name: 'Asignar turno' });
  // The first template starts at 07:00, while Sunday's night shift runs until 08:00.
  expect(within(form).getByRole('alert')).toHaveTextContent('Se solapa con el turno del dom, 4 ene (23:00–08:00): los dos '
    + 'coincidirían de 07:00 a 08:00 del lun, 5 ene.');
  expect(within(form).getByRole('button', { name: 'Asignar turno' })).toBeDisabled();
  // 08:00 starts when Sunday's shift ends: they touch, they do not overlap.
  await userEvent.selectOptions(within(form).getByLabelText('Plantilla'), 'morning-0800');
  expect(within(form).queryByRole('alert')).not.toBeInTheDocument();
  expect(within(form).getByRole('button', { name: 'Asignar turno' })).toBeEnabled();
});

it('says which neighbouring shift new hours would overlap: the start for the day before, the end for the next (10-dic)', async () => {
  const mondayNight = { ...existing, id: 'sh-0', workDate: '2099-01-05', startsAtLocal: '23:00:00', endsAtLocal: '08:00:00',
    block: 'Night', version: 'AAAAAAAAB9A=' };
  const wednesday = { ...existing, id: 'sh-2', workDate: '2099-01-07', version: 'AAAAAAAAB9C=' };
  getAllHumanResourcesShifts.mockResolvedValue([mondayNight, existing, wednesday]);
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajustar horario de Ana Ramp el 2099-01-06' }));
  const form = await screen.findByRole('form', { name: 'Ajustar horario' });
  const start = within(form).getByLabelText('Inicio');
  const end = within(form).getByLabelText('Fin');
  // Tuesday's shift already starts before Monday's night shift ends; starting earlier lengthens the overlap.
  await userEvent.clear(start);
  await userEvent.type(start, '06:00');
  expect(within(form).getByRole('alert')).toHaveTextContent('Se solapa con el turno del lun, 5 ene (23:00–08:00): los dos '
    + 'coincidirían de 06:00 a 08:00 del mar, 6 ene. Cambia las horas o ajusta ese turno.');
  expect(start).toHaveAttribute('aria-invalid', 'true');
  expect(start).toHaveAccessibleDescription(expect.stringContaining('Se solapa con el turno del lun, 5 ene'));
  expect(end).not.toHaveAttribute('aria-invalid');

  // 20:00 to 08:00 leaves Monday's night shift behind and runs into Wednesday's 07:00 shift.
  await userEvent.clear(start);
  await userEvent.type(start, '20:00');
  await userEvent.clear(end);
  await userEvent.type(end, '08:00');
  expect(within(form).getByRole('alert')).toHaveTextContent('Se solapa con el turno del mié, 7 ene (07:00–16:00): los dos '
    + 'coincidirían de 07:00 a 08:00 del mié, 7 ene. Cambia las horas o ajusta ese turno.');
  expect(start).not.toHaveAttribute('aria-invalid');
  expect(end).toHaveAttribute('aria-invalid', 'true');
  expect(end).toHaveAccessibleDescription(expect.stringContaining('Se solapa con el turno del mié, 7 ene'));
  await userEvent.type(within(form).getByLabelText('Motivo del ajuste'), 'Cambio a turno de noche');
  const save = within(form).getByRole('button', { name: 'Guardar horario' });
  expect(save).toBeDisabled();
  expect(save).toHaveAccessibleDescription('Corrige las horas: se solapan con el turno del mié, 7 ene.');

  // Ending when Wednesday's shift starts is allowed.
  await userEvent.clear(end);
  await userEvent.type(end, '07:00');
  expect(within(form).queryByRole('alert')).not.toBeInTheDocument();
  expect(within(form).getByText('Termina al día siguiente a las 07:00, hora local de la estación.')).toBeInTheDocument();
  expect(save).toBeEnabled();
  await userEvent.click(save);
  expect(adjustHumanResourcesShift).toHaveBeenCalledWith('sh-1', { startsAtLocal: '20:00:00', endsAtLocal: '07:00:00',
    reason: 'Cambio a turno de noche', expectedVersion: 'AAAAAAAAB9E=' }, '00000000-0000-4000-8000-000000000001');
});

it('an overlap with a past shift only asks to change the hours: a past shift is not adjusted (10-dic)', async () => {
  businessToday.mockReturnValue('2099-01-06');
  const mondayNight = { ...existing, id: 'sh-0', workDate: '2099-01-05', startsAtLocal: '23:00:00', endsAtLocal: '08:00:00',
    block: 'Night', version: 'AAAAAAAAB9A=' };
  getAllHumanResourcesShifts.mockResolvedValue([mondayNight, existing]);
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajustar horario de Ana Ramp el 2099-01-06' }));
  const form = await screen.findByRole('form', { name: 'Ajustar horario' });
  await userEvent.clear(within(form).getByLabelText('Inicio'));
  await userEvent.type(within(form).getByLabelText('Inicio'), '06:00');
  expect(within(form).getByRole('alert')).toHaveTextContent(/de 06:00 a 08:00 del mar, 6 ene\. Cambia las horas\.$/);
  // Monday is past: its shift has no «Ajustar».
  expect(screen.queryByRole('button', { name: 'Ajustar horario de Ana Ramp el 2099-01-05' })).not.toBeInTheDocument();
});

it('saves hours that leave an earlier overlap as it was, telling it: the server has no overlap rule (10-dic)', async () => {
  businessToday.mockReturnValue('2099-01-06');
  // Yesterday's night shift, which nobody can adjust, already ran into today's.
  const mondayNight = { ...existing, id: 'sh-0', workDate: '2099-01-05', startsAtLocal: '23:00:00', endsAtLocal: '08:00:00',
    block: 'Night', version: 'AAAAAAAAB9A=' };
  getAllHumanResourcesShifts.mockResolvedValue([mondayNight, existing]);
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajustar horario de Ana Ramp el 2099-01-06' }));
  const form = await screen.findByRole('form', { name: 'Ajustar horario' });
  await userEvent.clear(within(form).getByLabelText('Fin'));
  await userEvent.type(within(form).getByLabelText('Fin'), '18:00');
  await userEvent.type(within(form).getByLabelText('Motivo del ajuste'), 'Refuerzo por vuelos retrasados');
  expect(within(form).queryByRole('alert')).not.toBeInTheDocument();
  expect(within(form).getByRole('status')).toHaveTextContent('Se solapa con el turno del lun, 5 ene (23:00–08:00): los dos '
    + 'coincidirían de 07:00 a 08:00 del mar, 6 ene. Ya se solapaban antes de este ajuste: puedes guardarlo así.');
  expect(within(form).getByLabelText('Inicio')).not.toHaveAttribute('aria-invalid');
  const save = within(form).getByRole('button', { name: 'Guardar horario' });
  expect(save).toBeEnabled();
  await userEvent.click(save);
  expect(adjustHumanResourcesShift).toHaveBeenCalledWith('sh-1', expect.objectContaining({ startsAtLocal: '07:00:00',
    endsAtLocal: '18:00:00' }), expect.any(String));
});

it('never reads a lost answer or a server failure as wrong data (10-dic)', async () => {
  // fetch rejects with a TypeError when no answer comes.
  const lost = () => new TypeError('Failed to fetch');
  recordHumanResourcesShift.mockRejectedValueOnce(lost());
  removeHumanResourcesShift.mockRejectedValueOnce(lost());
  adjustHumanResourcesShift.mockRejectedValueOnce(lost())
    .mockRejectedValueOnce(Object.assign(new Error('HTTP 504'), { status: 504, traceId: '00-4bf92f35-01' }));
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Asignar turno a Ana Ramp el 2099-01-08' }));
  const assign = await screen.findByRole('form', { name: 'Asignar turno' });
  await userEvent.click(within(assign).getByRole('button', { name: 'Asignar turno' }));
  expect(await within(assign).findByRole('alert')).toHaveTextContent('No pudimos confirmar si el turno quedó guardado. '
    + 'Intenta de nuevo: un agente no recibe dos turnos el mismo día.');

  await userEvent.click(screen.getByRole('button', { name: 'Quitar turno de Ana Ramp el 2099-01-06' }));
  expect(await screen.findByText('No pudimos confirmar si el turno se quitó. Intenta de nuevo: la misma orden no se aplica '
    + 'dos veces.')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Ajustar horario de Ana Ramp el 2099-01-06' }));
  const form = await screen.findByRole('form', { name: 'Ajustar horario' });
  await userEvent.clear(within(form).getByLabelText('Fin'));
  await userEvent.type(within(form).getByLabelText('Fin'), '18:00');
  await userEvent.type(within(form).getByLabelText('Motivo del ajuste'), 'Refuerzo por vuelos retrasados');
  await userEvent.click(within(form).getByRole('button', { name: 'Guardar horario' }));
  const uncertain = 'No pudimos confirmar el ajuste. Intenta de nuevo: el mismo envío no lo ajusta dos veces.';
  expect((await within(form).findByRole('alert')).textContent).toBe(uncertain);
  // After a 5xx the adjustment may be saved too: the message keeps saying that a retry is safe.
  await userEvent.click(within(form).getByRole('button', { name: 'Guardar horario' }));
  await vi.waitFor(() => expect(within(form).getByRole('alert').textContent).toBe('Falló el servidor; no es tu conexión. '
    + `${uncertain} Si sigue, avisa a soporte con la referencia 00-4bf92f35-01.`));
});

it('counts the copies it could not confirm apart from those without access (10-dic)', async () => {
  getAllHumanResourcesShifts.mockResolvedValueOnce([existing])
    .mockResolvedValueOnce([{ ...existing, id: 'old-1', workDate: '2098-12-29' }, { ...existing, id: 'old-2', workDate: '2098-12-31' }]);
  recordHumanResourcesShift.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce({ status: 403 });
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Copiar semana anterior' }));
  expect(await screen.findByText('Semana copiada: 0 turnos creados, 2 omitidos (1 sin confirmar porque el servidor falló o no '
    + 'respondió: copia la semana otra vez, 1 sin acceso, sin alcance o agente inactivo).')).toBeInTheDocument();
});

it('stops copying at the first 429 and says to wait, never that the access is missing; a 408 is unconfirmed (10-dic)', async () => {
  getAllHumanResourcesShifts.mockResolvedValueOnce([existing]).mockResolvedValueOnce(['2098-12-29', '2098-12-31', '2099-01-01',
    '2099-01-02'].map((workDate, index) => ({ ...existing, id: `old-${index}`, workDate })));
  recordHumanResourcesShift.mockRejectedValueOnce({ status: 408 }).mockRejectedValueOnce({ status: 429 });
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Copiar semana anterior' }));
  expect(await screen.findByText('Semana copiada: 0 turnos creados, 4 omitidos (1 sin confirmar porque el servidor falló o no '
    + 'respondió: copia la semana otra vez, 3 sin copiar por demasiadas solicitudes seguidas: espera un minuto y copia la semana '
    + 'otra vez).')).toBeInTheDocument();
  expect(recordHumanResourcesShift).toHaveBeenCalledTimes(2);
});

// The page re-reads the week after every change (CurrentShiftsPage). After a 429 that read is refused too, and it took
// the whole editor away, with how many shifts were copied and that the rest has to wait (11-dic).
it('keeps the week and what the copy said when the read that follows is refused, and reads it again on request', async () => {
  function Page() {
    const [revision, setRevision] = useState(0);
    return <WeeklyShiftEditor weekStart={weekStart} revision={revision} onChanged={() => setRevision(value => value + 1)} />;
  }
  const copied = { ...existing, id: 'sh-2', workDate: '2099-01-05' };
  getAllHumanResourcesShifts.mockResolvedValueOnce([existing])
    .mockResolvedValueOnce([{ ...existing, id: 'old-1', workDate: '2098-12-29' }, { ...existing, id: 'old-2', workDate: '2098-12-31' }])
    .mockRejectedValueOnce({ status: 429 }).mockRejectedValueOnce({ status: 429 }).mockResolvedValue([existing, copied]);
  recordHumanResourcesShift.mockResolvedValueOnce({ id: 'sh-2' }).mockRejectedValueOnce({ status: 429 });
  render(<Page />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Copiar semana anterior' }));
  expect(await screen.findByText(/^No se pudo volver a leer la semana: puede faltar el último cambio./)).toBeInTheDocument();
  const said = 'Semana copiada: 1 turnos creados, 1 omitidos (1 sin copiar por demasiadas solicitudes seguidas: espera un '
    + 'minuto y copia la semana otra vez).';
  expect(screen.getByText(said)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ajustar horario de Ana Ramp el 2099-01-06' })).toBeInTheDocument();
  // Within the same minute it is refused again: nothing on screen is lost.
  const again = screen.getByRole('button', { name: 'Actualizar la semana' });
  await userEvent.click(again);
  await vi.waitFor(() => expect(getAllHumanResourcesShifts).toHaveBeenCalledTimes(4));
  expect(screen.getByText(said)).toBeInTheDocument();
  await userEvent.click(again);
  expect(await screen.findByRole('button', { name: 'Ajustar horario de Ana Ramp el 2099-01-05' })).toBeInTheDocument();
  expect(screen.queryByText(/No se pudo volver a leer la semana/)).toBeNull();
  expect(screen.getByText(said)).toBeInTheDocument();
});

it('still says that the week could not be read when there is none on screen, or the session or the access is gone', async () => {
  getAllHumanResourcesShifts.mockRejectedValueOnce({ status: 429 }).mockResolvedValueOnce([existing])
    .mockRejectedValueOnce({ status: 403 });
  const { rerender } = render(<WeeklyShiftEditor weekStart={weekStart} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar la semana.');
  await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  await screen.findByRole('region', { name: 'Editor semanal de turnos' });
  rerender(<WeeklyShiftEditor weekStart={weekStart} revision={1} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('No tienes acceso al editor de turnos.');
});

it('lists on the save button what «Ajustar horario» still needs, also hours that change nothing (10-dic)', async () => {
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajustar horario de Ana Ramp el 2099-01-06' }));
  const form = await screen.findByRole('form', { name: 'Ajustar horario' });
  const save = within(form).getByRole('button', { name: 'Guardar horario' });
  const start = within(form).getByLabelText('Inicio');
  expect(save).toHaveAccessibleDescription('Cambia el inicio o el fin: ese ya es el horario del turno. '
    + 'Escribe el motivo del ajuste (de 5 a 500 caracteres).');
  await userEvent.clear(start);
  expect(save).toHaveAccessibleDescription('Escribe la hora de inicio. Escribe el motivo del ajuste (de 5 a 500 caracteres).');
  // 16:00 to 16:00: the server refuses equal times; both fields say it.
  await userEvent.type(start, '16:00');
  expect(within(form).getByRole('alert')).toHaveTextContent('El inicio y el fin no pueden coincidir.');
  expect(start).toHaveAttribute('aria-invalid', 'true');
  expect(within(form).getByLabelText('Fin')).toHaveAttribute('aria-invalid', 'true');
  expect(save).toHaveAccessibleDescription(expect.stringContaining('Corrige las horas: el inicio y el fin coinciden.'));
  await userEvent.clear(start);
  await userEvent.type(start, '20:00');
  expect(save).toHaveAccessibleDescription(
    expect.stringContaining('Corrige las horas: el turno duraría 20 h y el máximo es 16 h.'));
  await userEvent.clear(start);
  await userEvent.type(start, '06:00');
  await userEvent.type(within(form).getByLabelText('Motivo del ajuste'), 'Refuerzo');
  expect(save).toBeEnabled();
  expect(save).not.toHaveAccessibleDescription();
});

it('a day programmed after the week was read: the form says so, reads the week again and waits (10-dic)', async () => {
  getHumanResourcesShiftAssignmentOptions.mockResolvedValueOnce({ rampProfileId: 'p-1', workDate: '2099-01-05',
    hasShift: true, stations: [station] });
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Asignar turno a Ana Ramp el 2099-01-05' }));
  const form = await screen.findByRole('form', { name: 'Asignar turno' });
  expect(await within(form).findByText('Ana Ramp ya tiene un turno el lun, 5 ene: se programó después de cargar la semana. '
    + 'La actualizamos para mostrarlo; ajústalo desde su celda.')).toBeInTheDocument();
  const assign = within(form).getByRole('button', { name: 'Asignar turno' });
  expect(assign).toBeDisabled();
  expect(assign).toHaveAccessibleDescription('Ana Ramp ya tiene un turno ese día.');
  await vi.waitFor(() => expect(getAllHumanResourcesShifts).toHaveBeenCalledTimes(2));
  expect(recordHumanResourcesShift).not.toHaveBeenCalled();
});

it('while a command runs the week says what it waits for, and so does the save button (10-dic)', async () => {
  let finish;
  recordHumanResourcesShift.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ id: 'new' }); }));
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Asignar turno a Ana Ramp el 2099-01-08' }));
  const form = await screen.findByRole('form', { name: 'Asignar turno' });
  const assign = within(form).getByRole('button', { name: 'Asignar turno' });
  await userEvent.click(assign);
  const waiting = 'Asignando el turno… Espera a que termine para hacer otro cambio.';
  expect(screen.getByText(waiting, { selector: '[role="status"]' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Copiar semana anterior' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Quitar turno de Ana Ramp el 2099-01-06' })).toBeDisabled();
  expect(assign).toBeDisabled();
  expect(assign).toHaveAccessibleDescription(waiting);
  finish();
  expect(await screen.findByText('Turno 07:00–16:00 asignado a Ana Ramp el 2099-01-08.')).toBeInTheDocument();
  expect(screen.queryByText(waiting, { selector: '[role="status"]' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Copiar semana anterior' })).toBeEnabled();
});

it('copies last week without overlapping any shift around the week, nor a copy it just made (10-dic)', async () => {
  const nextMonday = { ...existing, id: 'sh-9', workDate: '2099-01-12', version: 'AAAAAAAAB9F=' };
  const previousNight = { ...existing, block: 'Night', startsAtLocal: '23:00:00', endsAtLocal: '08:00:00' };
  getAllHumanResourcesShifts.mockResolvedValueOnce([existing, nextMonday]).mockResolvedValueOnce([
    // Sunday night → Sunday 2099-01-11 23:00, into the next Monday's 07:00 shift: skipped.
    { ...previousNight, id: 'old-1', workDate: '2099-01-04' },
    // Monday night → Monday 2099-01-05 23:00, into Tuesday's 07:00 shift: skipped.
    { ...previousNight, id: 'old-2', workDate: '2098-12-29' },
    // Luis's Monday night is copied; his Tuesday 07:00 would overlap that copy: skipped.
    { ...previousNight, id: 'old-3', rampProfileId: 'p-2', agentName: 'Luis Ramp', workDate: '2098-12-29' },
    { ...existing, id: 'old-4', rampProfileId: 'p-2', agentName: 'Luis Ramp', workDate: '2098-12-30' },
    { ...existing, id: 'old-5', workDate: '2098-12-31' },
  ]);
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Copiar semana anterior' }));
  expect(await screen.findByText('Semana copiada: 2 turnos creados, 3 omitidos (3 por solaparse con otro turno del agente).'))
    .toBeInTheDocument();
  expect(recordHumanResourcesShift.mock.calls.map(call => [call[1].rampProfileId, call[1].workDate]))
    .toEqual([['p-2', '2099-01-05'], ['p-1', '2099-01-07']]);
});

it('shows one agent\'s week at a time, chosen among those «Mostrar» keeps, and asks for one first (16-dic)', async () => {
  listRampAgentReadiness.mockResolvedValue([{ ...agent, rampProfileId: 'p-3', agentName: 'Zoe Ramp', employeeNumber: 'E-3' },
    agent, { ...agent, rampProfileId: 'p-2', agentName: 'Luis Ramp', employeeNumber: 'E-2', ready: false }]);
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  const editor = await screen.findByRole('region', { name: 'Editor semanal de turnos' });
  expect(within(editor).getByText('Elige un agente en «Agente» para ver y programar su semana.')).toBeInTheDocument();
  expect(within(editor).queryByRole('table')).not.toBeInTheDocument();
  const show = within(editor).getByLabelText('Mostrar');
  expect(show).toHaveValue('ready');
  expect(within(show).getAllByRole('option').map(option => option.textContent))
    .toEqual(['Pueden operar (2)', 'Les falta algo (1)', 'Todos (3)']);

  // By default only who can operate, alphabetically; the employee number finds one too.
  const field = within(editor).getByRole('combobox', { name: 'Agente' });
  await userEvent.click(field);
  expect(within(screen.getByRole('listbox')).getAllByRole('option').map(option => option.textContent)).toEqual(['Ana Ramp E-1', 'Zoe Ramp E-3']);
  await userEvent.type(field, 'E-3');
  expect(within(screen.getByRole('listbox')).getAllByRole('option').map(option => option.textContent)).toEqual(['Zoe Ramp E-3']);
  await userEvent.click(screen.getByRole('option', { name: /^Zoe Ramp/ }));
  const rows = within(within(editor).getByRole('table')).getAllByRole('row');
  // The header and the chosen agent's single week row.
  expect(rows).toHaveLength(2);
  expect(within(rows[1]).getByRole('rowheader')).toHaveTextContent('Zoe Ramp');
  expect(within(rows[1]).getAllByRole('cell')).toHaveLength(7);

  // A filter that leaves the chosen agent out asks for another one.
  await userEvent.selectOptions(show, 'missing');
  expect(within(editor).queryByRole('table')).not.toBeInTheDocument();
  await choose('Luis Ramp');
  expect(screen.getByRole('button', { name: 'Asignar turno a Luis Ramp el 2099-01-05' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Ana Ramp/ })).not.toBeInTheDocument();
});

it('copies last week for every agent, not only the one on screen (16-dic)', async () => {
  getAllHumanResourcesShifts.mockResolvedValueOnce([existing]).mockResolvedValueOnce([
    { ...existing, id: 'old-1', rampProfileId: 'p-2', agentName: 'Luis Ramp', workDate: '2098-12-29' },
    { ...existing, id: 'old-2', workDate: '2098-12-31' }]);
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Copiar semana anterior' }));
  expect(recordHumanResourcesShift.mock.calls.map(call => [call[1].rampProfileId, call[1].workDate]))
    .toEqual([['p-2', '2099-01-05'], ['p-1', '2099-01-07']]);
  expect(await screen.findByText('Semana copiada: 2 turnos creados.')).toBeInTheDocument();
});

it('fills «Inicio» and «Fin» from the template, takes typed hours as «Personalizado» and checks them (16-dic)', async () => {
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Asignar turno a Ana Ramp el 2099-01-08' }));
  const form = await screen.findByRole('form', { name: 'Asignar turno' });
  const template = within(form).getByLabelText('Plantilla');
  const start = within(form).getByLabelText('Inicio');
  const end = within(form).getByLabelText('Fin');
  expect([template.value, start.value, end.value]).toEqual(['morning-0700', '07:00', '16:00']);
  // The new templates are offered, ordered by their start.
  expect(within(template).getAllByRole('option').slice(0, 4).map(option => option.textContent))
    .toEqual(['Personalizado', '04:00–13:00', '05:00–14:00', '06:00–15:00']);
  await userEvent.selectOptions(template, 'evening-1600');
  expect([start.value, end.value]).toEqual(['16:00', '01:00']);
  expect(within(form).getByText('Termina al día siguiente a las 01:00, hora local de la estación.')).toBeInTheDocument();

  // More than 16 hours: the fields say so and the button waits.
  await userEvent.clear(start);
  await userEvent.type(start, '06:00');
  expect(template).toHaveValue('');
  const assign = within(form).getByRole('button', { name: 'Asignar turno' });
  expect(start).toHaveAttribute('aria-invalid', 'true');
  expect(end).toHaveAttribute('aria-invalid', 'true');
  expect(assign).toBeDisabled();
  expect(assign).toHaveAccessibleDescription('Corrige las horas: el turno duraría 19 h y el máximo es 16 h.');
  expect(within(form).getByRole('alert')).toHaveTextContent(/Cambia las horas\.$/);

  await userEvent.clear(end);
  await userEvent.type(end, '14:30');
  expect(start).not.toHaveAttribute('aria-invalid');
  expect(assign).toBeEnabled();
  await userEvent.click(assign);
  expect(recordHumanResourcesShift).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    workDate: '2099-01-08', startsAtLocal: '06:00:00', endsAtLocal: '14:30:00' }));
  expect(await screen.findByText('Turno 06:00–14:30 asignado a Ana Ramp el 2099-01-08.')).toBeInTheDocument();
});

it('says which typed hours overlap the agent\'s next shift, on «Fin» (16-dic)', async () => {
  render(<WeeklyShiftEditor weekStart={weekStart} />);
  await choose();
  await userEvent.click(await screen.findByRole('button', { name: 'Asignar turno a Ana Ramp el 2099-01-05' }));
  const form = await screen.findByRole('form', { name: 'Asignar turno' });
  const start = within(form).getByLabelText('Inicio');
  const end = within(form).getByLabelText('Fin');
  await userEvent.clear(start);
  await userEvent.type(start, '22:30');
  await userEvent.clear(end);
  await userEvent.type(end, '07:30');
  expect(end).toHaveAttribute('aria-invalid', 'true');
  expect(start).not.toHaveAttribute('aria-invalid');
  expect(end).toHaveAccessibleDescription(expect.stringContaining('Cambia las horas o ajusta ese turno.'));
  expect(within(form).getByRole('button', { name: 'Asignar turno' }))
    .toHaveAccessibleDescription('Cambia las horas: se solapa con el turno del mar, 6 ene.');
});
