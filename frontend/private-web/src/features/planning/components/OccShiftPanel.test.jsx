import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OccShiftPanel from './OccShiftPanel';
import { createPlanningFlight, OPTIONS_STATE_SUCCESS } from '../testing/planningFixtures';
import { getOccAgentShift, programPlanningShift } from '../../../services/planningService';
import { adjustHumanResourcesShift } from '../../../services/humanResourcesShiftsReadService';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';

vi.mock('../../../services/planningService', () => ({ programPlanningShift: vi.fn(), getOccAgentShift: vi.fn() }));
vi.mock('../../../services/humanResourcesShiftsReadService', () => ({ adjustHumanResourcesShift: vi.fn() }));

const noShift = () => Object.assign(new Error('HTTP 404'), { status: 404, code: 'shift_not_found' });
const SHIFT = { shiftId: 'shift-1', agentId: 'agent-1', workDate: '2026-08-19', startsAtLocal: '08:00:00',
  endsAtLocal: '12:00:00', terminalCode: 'A', version: 'AAAAAAAAB9E=' };

// The flight's operation runs 12:15–14:30 local (America/Santo_Domingo) on 2026-08-19.
const flight = createPlanningFlight({
  assignedAgents: [], agents: [], hasAssignmentGap: true,
  operationCode: 'MAN-TEST',
});
const withOperation = (plannedStartAt, plannedEndAt, extra = {}) => createPlanningFlight({
  assignedAgents: [], agents: [], hasAssignmentGap: true, operationCode: 'MAN-HOURS',
  operation: { ...flight.operation, plannedStartAt, plannedEndAt }, ...extra,
});

const RILEY = { id: 'agent-1', displayName: 'Riley Ramp', employeeNumber: 'DEV-RA-001',
  eligible: false, eligibilityReasons: ['shift_not_compatible'] };
const optionsWith = agents => ({ ...OPTIONS_STATE_SUCCESS, data: { ...OPTIONS_STATE_SUCCESS.data, agents } });
const shiftOnlyOptions = optionsWith([RILEY]);

const agentField = (scope = screen) => scope.getByRole('combobox', { name: 'Agente para turno' });
const startField = (scope = screen) => scope.getByLabelText('Inicio del turno local');
const endField = (scope = screen) => scope.getByLabelText('Fin del turno local');

/** Opens the agent list and clicks the agent, as OCC does. */
async function chooseAgent(name = 'Riley Ramp') {
  await userEvent.click(agentField());
  await userEvent.click(screen.getByRole('option', { name: new RegExp(name) }));
}

async function typeHours(start, end) {
  await userEvent.clear(startField());
  if (start) await userEvent.type(startField(), start);
  await userEvent.clear(endField());
  if (end) await userEvent.type(endField(), end);
}

/** The reasons written under a disabled button (OccButton `disabledReason`). */
const reasonsOf = button => document.getElementById(button.getAttribute('aria-describedby'))?.textContent ?? '';

beforeEach(() => {
  resetLanguageForTests();
  vi.mocked(programPlanningShift).mockReset();
  vi.mocked(programPlanningShift).mockResolvedValue({ shiftId: 'shift-1', replayed: false });
  // Without a shift that day the panel programs one, as before 3-E.
  vi.mocked(getOccAgentShift).mockReset();
  vi.mocked(getOccAgentShift).mockRejectedValue(noShift());
  vi.mocked(adjustHumanResourcesShift).mockReset();
});

describe('OccShiftPanel', () => {
  it('copies an overnight choice, says when it ends, and sends the local clocks unchanged', async () => {
    const overnightFlight = withOperation('2026-08-19T23:15:00-04:00', '2026-08-20T07:30:00-04:00');
    render(<OccShiftPanel flight={overnightFlight} optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    await userEvent.selectOptions(screen.getByLabelText('Horario precargado'), 'night-2300');
    expect(startField()).toHaveValue('23:00');
    expect(endField()).toHaveValue('08:00');
    expect(screen.getByText('Cruza la medianoche: termina al día siguiente a las 08:00, hora local de la estación.'))
      .toBeInTheDocument();
    expect(screen.getByText('Debe cubrir la operación del vuelo: de 23:15 a 07:30 del día siguiente, hora local de la '
      + 'estación.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Programar turno' }));
    await waitFor(() => expect(programPlanningShift).toHaveBeenCalledWith(overnightFlight.turnaroundId,
      { agentId: 'agent-1', startsAtLocal: '23:00:00', endsAtLocal: '08:00:00' },
      expect.objectContaining({ signal: expect.any(AbortSignal) })));
  });

  it('chooses the agent «Programar turno» asks for, and ignores one it cannot program (CN-62/63)', async () => {
    const { rerender } = render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} />);
    expect(agentField()).toHaveValue('');

    rerender(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions}
      requestedAgent={{ agentId: 'agent-9', nonce: 1 }} />);
    expect(agentField()).toHaveValue('');

    rerender(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions}
      requestedAgent={{ agentId: 'agent-1', nonce: 2 }} />);
    expect(agentField()).toHaveValue('Riley Ramp');
    expect(agentField()).toHaveFocus();
    await waitFor(() => expect(getOccAgentShift).toHaveBeenCalledWith(flight.turnaroundId, 'agent-1',
      expect.objectContaining({ signal: expect.any(AbortSignal) })));
  });

  it('keeps manual edits instead of reverting to a previously chosen preset', async () => {
    render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} />);
    await userEvent.selectOptions(screen.getByLabelText('Horario precargado'), 'morning-0700');
    await userEvent.clear(endField());
    expect(screen.queryByText(/termina al día siguiente/i)).not.toBeInTheDocument();
    await userEvent.type(endField(), '16:30');
    expect(screen.getByLabelText('Horario precargado')).toHaveValue('');
    expect(endField()).toHaveValue('16:30');
  });

  it('drops the old preset when a different flight replaces the drawer content', async () => {
    const { rerender } = render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} />);
    await userEvent.selectOptions(screen.getByLabelText('Horario precargado'), 'evening-1500');
    const nextFlight = createPlanningFlight({
      turnaroundId: '91000000-0000-0000-0000-000000000099',
      assignedAgents: [], agents: [], hasAssignmentGap: true,
      operation: { ...flight.operation, plannedStartAt: '2026-08-19T18:00:00-04:00',
        plannedEndAt: '2026-08-19T19:00:00-04:00' },
    });
    rerender(<OccShiftPanel flight={nextFlight} optionsState={shiftOnlyOptions} />);
    expect(screen.getByLabelText('Horario precargado')).toHaveValue('');
    expect(startField()).toHaveValue('18:00');
    expect(endField()).toHaveValue('19:00');
  });

  it('lists every agent, lets OCC choose only those a shift makes eligible, and says why for the others', async () => {
    const onProgrammed = vi.fn();
    const optionsState = optionsWith([
      RILEY,
      { id: 'agent-2', displayName: 'No Permit', employeeNumber: 'DEV-RA-002', eligible: false,
        eligibilityReasons: ['shift_not_compatible', 'airport_id_not_current'] },
      { id: 'agent-3', displayName: 'Ana Ruiz', employeeNumber: 'DEV-RA-003', eligible: true, eligibilityReasons: [] },
    ]);
    render(<OccShiftPanel flight={flight} optionsState={optionsState} onProgrammed={onProgrammed} />);

    await userEvent.click(agentField());
    expect(screen.getByRole('group', { name: 'Pueden recibir turno' })).toContainElement(
      screen.getByRole('option', { name: /Riley Ramp/ }));
    const noPermit = screen.getByRole('option', { name: /No Permit/ });
    expect(noPermit).toHaveAttribute('aria-disabled', 'true');
    expect(noPermit).toHaveAccessibleName(expect.stringContaining('no se puede elegir: Identificación aeroportuaria no '
      + 'vigente. Gestión Humana debe registrar la habilitación, la identificación, la licencia o el carnet vigente.'));
    expect(screen.getByRole('option', { name: /Ana Ruiz/ })).toHaveAccessibleName(expect.stringContaining(
      'Ya tiene un turno que cubre el vuelo: asígnelo en «Agente de rampa».'));
    // A click on an agent a shift does not help chooses nothing.
    await userEvent.click(noPermit);
    expect(agentField()).toHaveValue('');
    await userEvent.keyboard('{Escape}');

    // The employee number finds the agent too.
    await userEvent.type(agentField(), 'DEV-RA-001{Enter}');
    expect(agentField()).toHaveValue('Riley Ramp');
    await typeHours('08:00', '16:00');
    await userEvent.click(screen.getByRole('button', { name: 'Programar turno' }));

    await waitFor(() => expect(programPlanningShift).toHaveBeenCalledWith(flight.turnaroundId,
      { agentId: 'agent-1', startsAtLocal: '08:00:00', endsAtLocal: '16:00:00' },
      expect.objectContaining({ signal: expect.any(AbortSignal) })));
    expect(onProgrammed).toHaveBeenCalledTimes(1);
    // The agent has the shift now: the list starts over while the options are read again.
    expect(agentField()).toHaveValue('');
  });

  it('does not offer scheduling when no candidate is otherwise qualified', () => {
    const optionsState = optionsWith([{ id: 'agent-2', displayName: 'No Permit', eligible: false,
      eligibilityReasons: ['shift_not_compatible', 'airport_id_not_current'] }]);
    const { container } = render(<OccShiftPanel flight={flight} optionsState={optionsState} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('explains a conflict without a code with the hours it sent, and reads the options again', async () => {
    vi.mocked(programPlanningShift).mockRejectedValue({ status: 409, message: 'conflict' });
    const onProgrammed = vi.fn();
    const onStale = vi.fn();
    render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} onProgrammed={onProgrammed}
      onStale={onStale} />);
    await chooseAgent();
    await userEvent.click(screen.getByRole('button', { name: 'Programar turno' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No se programó el turno de 12:15 a 14:30: '
      + 'el vuelo, el agente o su alcance cambiaron mientras lo preparaba. Actualizamos las opciones: revise el horario '
      + 'del vuelo y el agente, e intente de nuevo.'));
    expect(screen.getByRole('alert')).not.toHaveTextContent(/mismos datos/);
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(onProgrammed).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: 404 }, 'El vuelo ya no existe o no está en su alcance. Actualizamos la planificación.', 1],
    [{ status: 400 }, 'El servidor no aceptó el agente o las horas del turno: revíselos e intente de nuevo.', 0],
    [{ status: 500 }, 'Falló el servidor; no es su conexión. No se pudo confirmar el turno: reintente con los mismos datos '
      + 'para comprobar si quedó guardado. Si sigue, avise a soporte.', 0],
    [{ status: 504, traceId: '00-4bf92f35-01' }, 'Falló el servidor; no es su conexión. No se pudo confirmar el turno: '
      + 'reintente con los mismos datos para comprobar si quedó guardado. Si sigue, avise a soporte. Referencia para '
      + 'soporte: 00-4bf92f35-01.', 0],
    [{ status: null, code: 'request-failed' }, 'No se pudo confirmar el turno: no llegó la respuesta del servidor. '
      + 'Reintente con los mismos datos para comprobar si quedó guardado.', 0],
    [{ status: 408 }, 'No se pudo confirmar el turno: no llegó la respuesta del servidor. Reintente con los mismos datos '
      + 'para comprobar si quedó guardado.', 0],
    // The server answered: neither says the answer never came.
    [{ status: 429 }, 'El servidor recibió demasiadas solicitudes. Espere unos segundos e intente de nuevo.', 0],
    [{ status: 422 }, 'El servidor no aceptó la solicitud. Actualice la planificación e intente de nuevo; si sigue, '
      + 'avise a soporte.', 0],
    [{ status: 403 }, 'Ya no tiene permiso para programar turnos.', 0],
  ])('says what a failed «Programar turno» means (%o)', async (failure, message, reads) => {
    vi.mocked(programPlanningShift).mockRejectedValue(failure);
    const onStale = vi.fn();
    render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} onStale={onStale} />);
    await chooseAgent();
    await userEvent.click(screen.getByRole('button', { name: 'Programar turno' }));
    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(onStale).toHaveBeenCalledTimes(reads);
  });
});

describe('OccShiftPanel checks the hours before sending (10-dic)', () => {
  it('marks equal times and more than 16 hours in the fields, and the button says why it waits', async () => {
    render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    const submit = screen.getByRole('button', { name: 'Programar turno' });

    await typeHours('12:00', '12:00');
    expect(screen.getByRole('alert')).toHaveTextContent('El inicio y el fin no pueden coincidir.');
    expect(startField()).toHaveAttribute('aria-invalid', 'true');
    expect(endField()).toHaveAttribute('aria-invalid', 'true');
    expect(submit).toBeDisabled();
    expect(reasonsOf(submit)).toContain('Corrija las horas: el inicio y el fin coinciden.');

    await typeHours('20:00', '13:00');
    expect(screen.getByRole('alert')).toHaveTextContent('El turno dura como máximo 16 horas; así duraría 17 h.');
    expect(reasonsOf(submit)).toContain('Corrija las horas: el turno duraría 17 h y el máximo es 16 h.');
    // Refused hours never read as crossing midnight.
    expect(screen.queryByText(/Cruza la medianoche/)).not.toBeInTheDocument();
    await userEvent.click(submit);
    expect(programPlanningShift).not.toHaveBeenCalled();
  });

  it('says with the hours of both when the shift does not cover the flight: «termina 13:00; la operación, 14:30»',
    async () => {
      render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} />);
      await chooseAgent();
      expect(screen.getByText('Debe cubrir la operación del vuelo: de 12:15 a 14:30, hora local de la estación.'))
        .toBeInTheDocument();

      await typeHours('07:00', '13:00');
      expect(screen.getByRole('alert')).toHaveTextContent('El turno termina a las 13:00 y la operación del vuelo, a las '
        + '14:30: extienda el fin hasta las 14:30 o más tarde.');
      expect(endField()).toHaveAttribute('aria-invalid', 'true');
      expect(startField()).not.toHaveAttribute('aria-invalid');
      const submit = screen.getByRole('button', { name: 'Programar turno' });
      expect(submit).toBeDisabled();
      expect(reasonsOf(submit)).toBe('Corrija las horas: el turno no cubre toda la operación del vuelo.');

      await typeHours('13:00', '20:00');
      expect(screen.getByRole('alert')).toHaveTextContent('El turno empieza a las 13:00 y la operación del vuelo, a las '
        + '12:15: adelante el inicio a las 12:15 o antes.');
      expect(startField()).toHaveAttribute('aria-invalid', 'true');

      await typeHours('12:00', '14:30');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(submit).toBeEnabled();
    });

  it('names the next day when a night shift falls short of a night operation', async () => {
    const night = withOperation('2026-08-19T23:15:00-04:00', '2026-08-20T07:30:00-04:00');
    render(<OccShiftPanel flight={night} optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    await typeHours('23:00', '06:00');
    expect(screen.getByRole('alert')).toHaveTextContent('El turno termina a las 06:00 del día siguiente y la operación '
      + 'del vuelo, a las 07:30 del día siguiente: extienda el fin hasta las 07:30 o más tarde.');
    expect(screen.getByText('Cruza la medianoche: termina al día siguiente a las 06:00, hora local de la estación.'))
      .toBeInTheDocument();
  });

  it('counts the seconds of the operation\'s end like the server: 14:30:30 needs a shift until 14:31', async () => {
    render(<OccShiftPanel flight={withOperation('2026-08-19T12:15:00-04:00', '2026-08-19T14:30:30-04:00')}
      optionsState={shiftOnlyOptions} />);
    expect(endField()).toHaveValue('14:31');
    await chooseAgent();
    await typeHours('12:15', '14:30');
    expect(screen.getByRole('alert')).toHaveTextContent('extienda el fin hasta las 14:31 o más tarde.');
  });

  it('does not offer a shift the server cannot program: an operation of another day, or without hours', async () => {
    // The turnaround is of 19 August; its operation starts after midnight.
    const view = render(<OccShiftPanel flight={withOperation('2026-08-20T00:30:00-04:00', '2026-08-20T02:00:00-04:00')}
      optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    expect(screen.getByText(/La operación del vuelo empieza el .*20.*, otro día que el de la escala \(.*19.*\): un turno /))
      .toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Programar turno' });
    expect(submit).toBeDisabled();
    expect(reasonsOf(submit)).toBe('La operación empieza otro día: pida el turno a Gestión Humana.');
    view.unmount();

    render(<OccShiftPanel flight={withOperation('2026-08-19T12:15:00-04:00', null)} optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    expect(screen.getByText('El vuelo no tiene horario de operación planificado: no se puede programar un turno que lo '
      + 'cubra.')).toBeInTheDocument();
    expect(reasonsOf(screen.getByRole('button', { name: 'Programar turno' })))
      .toBe('El vuelo no tiene horario de operación planificado.');
  });

  it('says that no shift covers an operation over 16 hours, instead of asking for hours that cannot be', async () => {
    const overnight = withOperation('2026-08-19T16:00:00-04:00', '2026-08-20T10:00:00-04:00');
    render(<OccShiftPanel flight={overnight} optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    const submit = screen.getByRole('button', { name: 'Programar turno' });
    const only = () => {
      expect(screen.getByText('La operación del vuelo dura 18 h y un turno, como máximo 16 horas: ningún turno la cubre '
        + 'completa, así que aquí no se puede programar. Revise las horas del vuelo.')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(reasonsOf(submit)).toBe('La operación del vuelo dura 18 h: ningún turno la cubre (máximo 16 h).');
    };
    only();
    await typeHours('16:00', '08:00');
    only();
    expect(screen.queryByText(/extienda el fin/)).not.toBeInTheDocument();
  });

  it('says what the button waits for: the agent, the read of their shift and the hours', async () => {
    let resolve;
    vi.mocked(getOccAgentShift).mockReturnValueOnce(new Promise((_, reject) => { resolve = () => reject(noShift()); }));
    render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} />);
    const submit = screen.getByRole('button', { name: 'Programar turno' });
    expect(submit).toBeDisabled();
    expect(submit).toHaveAccessibleDescription('Elija el agente.');

    await chooseAgent();
    expect(reasonsOf(submit)).toBe('Espere: se está consultando el turno del agente.');
    resolve();
    await waitFor(() => expect(submit).toBeEnabled());

    await userEvent.clear(endField());
    expect(reasonsOf(submit)).toBe('Indique el inicio y el fin del turno.');
  });

  it('tells when the chosen agent can no longer get a shift after the options are read again', async () => {
    const { rerender } = render(<OccShiftPanel flight={flight} optionsState={optionsWith([RILEY,
      { ...RILEY, id: 'agent-2', displayName: 'Morgan Ramp', employeeNumber: 'DEV-RA-002' }])} />);
    await chooseAgent();
    rerender(<OccShiftPanel flight={flight} optionsState={optionsWith([
      { ...RILEY, eligibilityReasons: ['shift_not_compatible', 'approved_absence'] },
      { ...RILEY, id: 'agent-2', displayName: 'Morgan Ramp', employeeNumber: 'DEV-RA-002' }])} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Riley Ramp ya no puede recibir turno aquí: Ausencia aprobada '
      + 'para la fecha. Gestión Humana tiene una ausencia aprobada para la fecha: si el agente trabajará, debe anularla.');
    expect(agentField()).toHaveAttribute('aria-invalid', 'true');
    expect(reasonsOf(screen.getByRole('button', { name: 'Programar turno' })))
      .toBe('Elija otro agente: el elegido ya no puede recibir turno aquí.');
  });

  it('speaks English inside a translated scope', async () => {
    resetLanguageForTests('en');
    render(<LanguageScope><OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} /></LanguageScope>);
    await userEvent.click(screen.getByRole('combobox', { name: 'Agent for shift' }));
    await userEvent.click(screen.getByRole('option', { name: /Riley Ramp/ }));
    await userEvent.clear(screen.getByLabelText('Local shift end'));
    await userEvent.type(screen.getByLabelText('Local shift end'), '13:00');
    expect(screen.getByRole('alert')).toHaveTextContent("The shift ends at 13:00 and the flight's operation at 14:30: "
      + 'extend the end to 14:30 or later.');
    expect(reasonsOf(screen.getByRole('button', { name: 'Schedule shift' })))
      .toBe('Fix the hours: the shift does not cover the whole flight operation.');
  });

  it("explains a refused adjustment of the day's shift in English too (10-dic)", async () => {
    resetLanguageForTests('en');
    vi.mocked(getOccAgentShift).mockResolvedValue(SHIFT);
    vi.mocked(adjustHumanResourcesShift).mockRejectedValueOnce(Object.assign(new Error('Server title'),
      { status: 409, code: 'attendance_validated' })).mockRejectedValueOnce(Object.assign(new Error('Server title'), { status: 404 }));
    render(<LanguageScope><OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} /></LanguageScope>);
    await userEvent.click(screen.getByRole('combobox', { name: 'Agent for shift' }));
    await userEvent.click(screen.getByRole('option', { name: /Riley Ramp/ }));
    const form = await screen.findByRole('form', { name: "Adjust the day's shift" });
    await userEvent.type(within(form).getByLabelText('Reason for the adjustment'), 'Covers the afternoon flight');
    await userEvent.click(within(form).getByRole('button', { name: 'Adjust shift' }));
    expect(await screen.findByText("That shift's attendance was already validated; it cannot be adjusted.")).toBeInTheDocument();
    await userEvent.click(within(form).getByRole('button', { name: 'Adjust shift' }));
    expect(await screen.findByText('The record no longer exists.')).toBeInTheDocument();
  });
});

describe('OccShiftPanel adjusts the shift the agent already has that day (3-E)', () => {
  it('proposes the shift widened to cover the flight and sends it with the reason, the version and a key', async () => {
    vi.mocked(getOccAgentShift).mockResolvedValue(SHIFT);
    vi.mocked(adjustHumanResourcesShift).mockResolvedValue({ id: 'shift-1', startsAtLocal: '08:00:00',
      endsAtLocal: '14:30:00', version: 'AAAAAAAAB9I=' });
    const onProgrammed = vi.fn();
    render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} onProgrammed={onProgrammed} />);
    await chooseAgent();

    const form = await screen.findByRole('form', { name: 'Ajustar turno del día' });
    expect(getOccAgentShift).toHaveBeenCalledWith(flight.turnaroundId, 'agent-1',
      expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(within(form).getByText('Turno actual: 08:00–12:00 · Terminal A')).toBeInTheDocument();
    // The flight runs 12:15–14:30 local: the proposal keeps the morning and covers the flight.
    expect(startField(within(form))).toHaveValue('08:00');
    expect(endField(within(form))).toHaveValue('14:30');
    expect(within(form).queryByLabelText('Horario precargado')).not.toBeInTheDocument();
    const submit = within(form).getByRole('button', { name: 'Ajustar turno' });
    expect(submit).toBeDisabled();
    expect(reasonsOf(submit)).toBe('Escriba el motivo del ajuste (entre 5 y 500 caracteres).');
    await userEvent.type(within(form).getByLabelText('Motivo del ajuste'), '  Cubre el vuelo de la tarde  ');
    await userEvent.click(submit);

    await waitFor(() => expect(onProgrammed).toHaveBeenCalledWith('adjusted'));
    expect(adjustHumanResourcesShift).toHaveBeenCalledWith('shift-1', { startsAtLocal: '08:00:00',
      endsAtLocal: '14:30:00', reason: 'Cubre el vuelo de la tarde', expectedVersion: 'AAAAAAAAB9E=' },
      expect.any(String));
    expect(programPlanningShift).not.toHaveBeenCalled();
    expect(agentField()).toHaveValue('');

    // Choosing the agent again reads the shift again: the old answer, with the old version, is never offered.
    let answer;
    vi.mocked(getOccAgentShift).mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    await chooseAgent();
    expect(getOccAgentShift).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Consultando el turno del agente…')).toBeInTheDocument();
    expect(screen.queryByText('Turno actual: 08:00–12:00 · Terminal A')).not.toBeInTheDocument();
    answer({ ...SHIFT, endsAtLocal: '14:30:00', version: 'AAAAAAAAB9I=' });
    const again = await screen.findByRole('form', { name: 'Ajustar turno del día' });
    expect(within(again).getByText('Turno actual: 08:00–14:30 · Terminal A')).toBeInTheDocument();
    await userEvent.type(within(again).getByLabelText('Motivo del ajuste'), 'Confirma el turno de la tarde');
    // The shift already has the proposed hours: the server would answer without writing anything (10-dic).
    const repeated = within(again).getByRole('button', { name: 'Ajustar turno' });
    expect(repeated).toBeDisabled();
    expect(reasonsOf(repeated)).toBe('Cambie el inicio o el fin: ese ya es el horario del turno.');
    await userEvent.clear(endField(within(again)));
    await userEvent.type(endField(within(again)), '15:00');
    await userEvent.click(within(again).getByRole('button', { name: 'Ajustar turno' }));
    await waitFor(() => expect(adjustHumanResourcesShift).toHaveBeenLastCalledWith('shift-1', {
      startsAtLocal: '08:00:00', endsAtLocal: '15:00:00', reason: 'Confirma el turno de la tarde',
      expectedVersion: 'AAAAAAAAB9I=' }, expect.any(String)));
  });

  it('warns when the new hours do not cover the flight, and still sends them: the server takes them', async () => {
    vi.mocked(getOccAgentShift).mockResolvedValue(SHIFT);
    render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    const form = await screen.findByRole('form', { name: 'Ajustar turno del día' });
    await userEvent.type(within(form).getByLabelText('Motivo del ajuste'), 'Cubre el vuelo de la tarde');
    await userEvent.clear(endField(within(form)));
    await userEvent.type(endField(within(form)), '13:00');

    expect(within(form).queryByRole('alert')).not.toBeInTheDocument();
    const warning = within(form.querySelector('[data-shift-coverage-warning]'));
    // Only the stable sentence is announced; the fields name the hours (aria-describedby).
    expect(within(form).getByRole('status').textContent).toBe(
      'Puede ajustar el turno así, pero el agente no podrá recibir este vuelo.');
    expect(warning.getByText('El turno termina a las 13:00 y la operación del vuelo, a las 14:30: extienda el fin hasta las '
      + '14:30 o más tarde.')).toBeInTheDocument();
    expect(warning.getByText('Puede ajustar el turno así, pero el agente no podrá recibir este vuelo.')).toBeInTheDocument();
    expect(endField(within(form))).not.toHaveAttribute('aria-invalid');
    expect(endField(within(form))).toHaveAccessibleDescription(expect.stringContaining('extienda el fin hasta las 14:30'));
    const submit = within(form).getByRole('button', { name: 'Ajustar turno' });
    expect(submit).toBeEnabled();
    vi.mocked(adjustHumanResourcesShift).mockResolvedValue({ id: 'shift-1' });
    await userEvent.click(submit);
    await waitFor(() => expect(adjustHumanResourcesShift).toHaveBeenCalledWith('shift-1', {
      startsAtLocal: '08:00:00', endsAtLocal: '13:00:00', reason: 'Cubre el vuelo de la tarde',
      expectedVersion: SHIFT.version }, expect.any(String)));
  });

  it('adjusts a shift that cannot cover an operation over 16 hours, saying so', async () => {
    vi.mocked(getOccAgentShift).mockResolvedValue({ ...SHIFT, startsAtLocal: '14:00:00', endsAtLocal: '22:00:00' });
    render(<OccShiftPanel flight={withOperation('2026-08-19T16:00:00-04:00', '2026-08-20T10:00:00-04:00')}
      optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    const form = await screen.findByRole('form', { name: 'Ajustar turno del día' });
    // The shift stays as it is: no hours would cover the flight.
    expect(startField(within(form))).toHaveValue('14:00');
    expect(endField(within(form))).toHaveValue('22:00');
    expect(within(form).getByText(/Cubrir la operación del vuelo pide 18 h y un turno dura como máximo 16 horas/))
      .toBeInTheDocument();
    expect(within(form).queryByText(/extienda el fin/)).not.toBeInTheDocument();
    expect(endField(within(form))).toHaveAccessibleDescription(expect.stringContaining('pide 18 h'));
    await userEvent.type(within(form).getByLabelText('Motivo del ajuste'), 'Cubre otro vuelo');
    // Those are the shift's own hours: nothing would change, so the button waits for other ones.
    const submit = within(form).getByRole('button', { name: 'Ajustar turno' });
    expect(submit).toBeDisabled();
    expect(reasonsOf(submit)).toBe('Cambie el inicio o el fin: ese ya es el horario del turno.');
    await userEvent.clear(endField(within(form)));
    await userEvent.type(endField(within(form)), '23:00');
    expect(submit).toBeEnabled();
  });

  it('turns «Programar turno» into the adjustment when the agent already has a shift that day', async () => {
    vi.mocked(getOccAgentShift).mockRejectedValueOnce(noShift()).mockResolvedValueOnce(SHIFT);
    vi.mocked(programPlanningShift).mockRejectedValueOnce({ status: 409, problemCode: 'shift_day_taken' });
    const onStale = vi.fn();
    render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} onStale={onStale} />);
    await chooseAgent();
    await waitFor(() => expect(getOccAgentShift).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('button', { name: 'Programar turno' }));

    expect(await screen.findByRole('form', { name: 'Ajustar turno del día' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('El agente ya tiene turno ese día: ajústelo para cubrir el vuelo.');
    expect(getOccAgentShift).toHaveBeenCalledTimes(2);
    expect(onStale).not.toHaveBeenCalled();
  });

  it('reads the shift again on a version conflict and keeps the form on a broken rule', async () => {
    vi.mocked(getOccAgentShift).mockResolvedValue(SHIFT);
    vi.mocked(adjustHumanResourcesShift)
      .mockRejectedValueOnce(Object.assign(new Error('HTTP 409'), { status: 409, code: 'shift_uncovers_work' }))
      .mockRejectedValueOnce(Object.assign(new Error('HTTP 409'), { status: 409, code: 'version_conflict' }));
    render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    const form = await screen.findByRole('form', { name: 'Ajustar turno del día' });
    await userEvent.type(within(form).getByLabelText('Motivo del ajuste'), 'Cubre el vuelo de la tarde');
    await userEvent.click(within(form).getByRole('button', { name: 'Ajustar turno' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'El nuevo horario deja sin cubrir posiciones u operaciones ya asignadas al agente.');
    expect(getOccAgentShift).toHaveBeenCalledTimes(1);

    await userEvent.click(within(form).getByRole('button', { name: 'Ajustar turno' }));
    expect(await screen.findByText('El turno cambió mientras lo revisaba. Se actualizó; revise e intente de nuevo.'))
      .toBeInTheDocument();
    await waitFor(() => expect(getOccAgentShift).toHaveBeenCalledTimes(2));
    // The reason OCC typed survives the new read.
    expect(within(screen.getByRole('form', { name: 'Ajustar turno del día' })).getByLabelText('Motivo del ajuste'))
      .toHaveValue('Cubre el vuelo de la tarde');
  });

  it('says a server failure is not the connection, and a lost answer is not wrong hours', async () => {
    vi.mocked(getOccAgentShift).mockResolvedValue(SHIFT);
    vi.mocked(adjustHumanResourcesShift)
      .mockRejectedValueOnce(Object.assign(new Error('HTTP 500'), { status: 500, traceId: '00-4bf92f35-01' }))
      // fetch rejects with a TypeError when the answer never comes.
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ id: 'shift-1', startsAtLocal: '08:00:00', endsAtLocal: '14:30:00', version: 'AAAAAAAAB9I=' });
    const onProgrammed = vi.fn();
    render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} onProgrammed={onProgrammed} />);
    await chooseAgent();
    const form = await screen.findByRole('form', { name: 'Ajustar turno del día' });
    await userEvent.type(within(form).getByLabelText('Motivo del ajuste'), 'Cubre el vuelo de la tarde');
    await userEvent.click(within(form).getByRole('button', { name: 'Ajustar turno' }));
    // The adjustment keeps its key on a 5xx, so retrying with the same data is safe; support gets the reference.
    expect(await screen.findByRole('alert')).toHaveTextContent('Falló el servidor; no es su conexión. No se pudo confirmar el '
      + 'turno: reintente con los mismos datos para comprobar si quedó guardado. Si sigue, avise a soporte. Referencia para '
      + 'soporte: 00-4bf92f35-01.');

    await userEvent.click(within(form).getByRole('button', { name: 'Ajustar turno' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No se pudo confirmar el turno: no llegó la '
      + 'respuesta del servidor. Reintente con los mismos datos para comprobar si quedó guardado.'));
    expect(screen.getByRole('alert')).not.toHaveTextContent(/Revise las horas/);

    // The same data repeats the same intent: the server answers it once.
    await userEvent.click(within(form).getByRole('button', { name: 'Ajustar turno' }));
    await waitFor(() => expect(onProgrammed).toHaveBeenCalledWith('adjusted'));
    const keys = vi.mocked(adjustHumanResourcesShift).mock.calls.map(([, , key]) => key);
    expect(new Set(keys).size).toBe(1);
  });

  it('shows the read in flight, a recoverable error, the missing access and another terminal', async () => {
    let resolve;
    vi.mocked(getOccAgentShift).mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const view = render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    expect(screen.getByRole('status')).toHaveTextContent('Consultando el turno del agente…');
    resolve({ ...SHIFT, terminalCode: 'B' });
    // The shift is in another terminal: adjusting its hours would not make the agent available for this flight.
    expect(await screen.findByText(/Terminal B y el vuelo es de la Terminal A/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Motivo del ajuste'), 'Cubre el vuelo de la tarde');
    const adjust = screen.getByRole('button', { name: 'Ajustar turno' });
    expect(adjust).toBeDisabled();
    expect(reasonsOf(adjust)).toBe('El turno es de otra terminal: ajustarlo no habilita al agente para este vuelo.');
    view.unmount();

    vi.mocked(getOccAgentShift).mockRejectedValueOnce(Object.assign(new Error('HTTP 503'), { status: 503 }))
      .mockResolvedValueOnce(SHIFT);
    const failing = render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    expect(await screen.findByRole('alert')).toHaveTextContent('No fue posible consultar el turno del agente.');
    expect(screen.queryByRole('button', { name: 'Programar turno' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('form', { name: 'Ajustar turno del día' })).toBeInTheDocument();
    failing.unmount();

    vi.mocked(getOccAgentShift).mockRejectedValueOnce(Object.assign(new Error('HTTP 403'), { status: 403 }));
    render(<OccShiftPanel flight={flight} optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    expect(await screen.findByRole('alert')).toHaveTextContent('Ya no tiene permiso para programar turnos.');
    expect(screen.queryByRole('button', { name: /Programar turno|Ajustar turno/ })).not.toBeInTheDocument();
  });
});

describe('OccShiftPanel adjusts a shift for an operation already late (OccShiftCoveragePolicy.WindowToCover)', () => {
  // 15:00 local of 19 August: the operation was planned from 06:00 to 23:00 and has not started.
  beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-08-19T15:00:30-04:00')); });
  afterEach(() => { vi.restoreAllMocks(); });
  const late = withOperation('2026-08-19T06:00:00-04:00', '2026-08-19T23:00:00-04:00');

  it('proposes and asks only for what is left of it', async () => {
    vi.mocked(getOccAgentShift).mockResolvedValue({ ...SHIFT, startsAtLocal: '14:00:00', endsAtLocal: '22:00:00' });
    vi.mocked(adjustHumanResourcesShift).mockResolvedValue({ id: 'shift-1' });
    render(<OccShiftPanel flight={late} optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    const form = await screen.findByRole('form', { name: 'Ajustar turno del día' });
    expect(startField(within(form))).toHaveValue('14:00');
    expect(endField(within(form))).toHaveValue('23:00');
    expect(within(form).getByText('La operación ya debió empezar. Para recibir el vuelo, el turno debe cubrir lo que queda: '
      + 'de 15:00 a 23:00, hora local de la estación.')).toBeInTheDocument();
    expect(within(form).queryByText(/Puede ajustar el turno así/)).not.toBeInTheDocument();

    await userEvent.clear(startField(within(form)));
    await userEvent.type(startField(within(form)), '16:00');
    expect(within(form).getByText('El turno empieza a las 16:00 y la operación del vuelo ya debió empezar: para cubrir lo '
      + 'que queda, adelante el inicio a las 15:00 o antes.')).toBeInTheDocument();
    // That hour moves every minute, so it stays out of the live region (10-dic).
    for (const region of within(form).getAllByRole('status')) expect(region).not.toHaveTextContent('15:00');
    await userEvent.clear(startField(within(form)));
    await userEvent.type(startField(within(form)), '14:00');
    await userEvent.type(within(form).getByLabelText('Motivo del ajuste'), 'El vuelo sigue en tierra');
    await userEvent.click(within(form).getByRole('button', { name: 'Ajustar turno' }));
    await waitFor(() => expect(adjustHumanResourcesShift).toHaveBeenCalledWith('shift-1', {
      startsAtLocal: '14:00:00', endsAtLocal: '23:00:00', reason: 'El vuelo sigue en tierra',
      expectedVersion: SHIFT.version }, expect.any(String)));
  });

  it('still asks for the whole operation to program a new shift, as the server does', async () => {
    render(<OccShiftPanel flight={withOperation('2026-08-19T14:00:00-04:00', '2026-08-19T18:00:00-04:00')}
      optionsState={shiftOnlyOptions} />);
    await chooseAgent();
    await typeHours('15:00', '23:00');
    expect(screen.getByRole('alert')).toHaveTextContent('adelante el inicio a las 14:00 o antes.');
    expect(screen.getByRole('button', { name: 'Programar turno' })).toBeDisabled();
  });
});
