import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlanningDrawer from './PlanningDrawer';
import {
  createPlanningFlight,
  OPTIONS_STATE_SUCCESS,
  STATION_ID,
} from '../testing/planningFixtures';

const attendance = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn() }));
vi.mock('../../../services/attendanceDraftService', () => ({
  readAttendanceDraft: attendance.read,
  saveOccAttendanceDraft: attendance.save,
}));
vi.mock('../../../services/accountChangeObserver', () => ({
  createPrivateWebAccountChangeObserver: () => ({ start: async () => {}, stop: async () => {} }),
}));
// 3-G: the live incidents panel has its own tests; here it shows which operation it reads and its re-read token.
vi.mock('../../incidents/OperationIncidentsPanel', () => ({
  default: ({ operationId, refreshToken }) => (
    <div data-testid="incidents-panel" data-operation={operationId} data-refresh={String(refreshToken)} />
  ),
}));
// CN-62/63: «Programar turno» reads the chosen agent's shift; here the agent has none that day.
const shifts = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../../services/planningService', async importOriginal => ({
  ...(await importOriginal()),
  getOccAgentShift: shifts.read,
}));
const agents = vi.hoisted(() => ({ release: vi.fn(), options: vi.fn(), handOver: vi.fn(), attendance: vi.fn() }));
vi.mock('../../../services/occCoverageService', () => ({
  releaseOccOperationAgent: agents.release,
  loadOccHandoverOptions: agents.options,
  handOverOccOperation: agents.handOver,
  loadOccAttendanceAssignments: agents.attendance,
}));

const ASSIGNED_FLIGHT = createPlanningFlight();
const FLIGHT = createPlanningFlight({
  assignedAgents: [],
  agents: [],
  resourceState: {
    ...ASSIGNED_FLIGHT.resourceState,
    agentsAssigned: false,
  },
  hasAssignmentGap: true,
});

beforeEach(() => {
  attendance.read.mockReset();
  attendance.read.mockImplementation(() => new Promise(() => {}));
  attendance.save.mockReset();
  for (const mock of Object.values(agents)) mock.mockReset();
  agents.attendance.mockImplementation(() => new Promise(() => {}));
});

const STARTED = createPlanningFlight({ operationStatus: 'InProgress' });
const RELEASE_AFTER_503 = 'No se pudo confirmar la liberación. Reintente: el mismo envío no libera dos veces. Falló el '
  + 'servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte. Referencia para soporte: 00-4bf92f35-01.';
const HANDOVER_OPTIONS = {
  turnaroundId: STARTED.turnaroundId, operationId: 'operation-1', operationStatus: 'InProgress',
  currentAssignmentId: 'assignment-agent-1', currentAgentId: 'agent-1', currentAgentName: 'Riley Ramp',
  remainingFrom: '2026-08-19T14:10:00Z', remainingUntil: '2026-08-19T15:00:00Z',
  agents: [
    { id: 'agent-2', displayName: 'Ximena Ramp', employeeNumber: 'QA-RA-302', eligible: true, eligibilityReasons: [] },
    { id: 'agent-3', displayName: 'Mateo Ramp', employeeNumber: 'DEV-RA-002', eligible: false,
      eligibilityReasons: ['mentor_required', 'assignment_conflict'] },
  ],
};
const conflict = code => Object.assign(new Error(`HTTP 409 ${code}`), { status: 409, code });
const handoverField = form => within(form).getByRole('combobox', { name: 'Agente que recibe la operación' });
/** Opens the list of «Relevar agente» and clicks the agent, as OCC does (10-dic: a combobox of exact choice). */
async function chooseHandoverAgent(form, name) {
  await userEvent.click(handoverField(form));
  await userEvent.click(within(form).getByRole('option', { name: new RegExp(name) }));
}
/** The reasons written under a disabled button (OccButton `disabledReason`). */
const reasonsOf = button => document.getElementById(button.getAttribute('aria-describedby'))?.textContent ?? '';
// 3-F: Riley started the flight and OCC handed it to Ximena; the board lists Ximena's open assignment only.
const XIMENA = { ...ASSIGNED_FLIGHT.assignedAgents[0], assignmentId: 'assignment-agent-2', agentId: 'agent-2',
  displayName: 'Ximena Ramp', employeeNumber: 'QA-RA-302' };
const HANDED_OVER = createPlanningFlight({
  operationStatus: 'InProgress',
  operation: { ...ASSIGNED_FLIGHT.operation, status: 'InProgress', actualStartAt: '2026-08-19T10:05:00-04:00' },
  assignedAgents: [XIMENA],
});
const RELIEVED_RILEY = { assignmentId: 'assignment-agent-1', agentId: 'agent-1', displayName: 'Riley Ramp',
  employeeNumber: 'DEV-RA-001', assignedAt: '2026-08-19T10:00:00-04:00', releasedAt: '2026-08-19T10:40:00-04:00' };
const attendanceAssignments = (...assignments) => ({
  turnaroundId: HANDED_OVER.turnaroundId, operationId: HANDED_OVER.operation.id,
  assignments: [...assignments, { assignmentId: XIMENA.assignmentId, agentId: XIMENA.agentId,
    displayName: XIMENA.displayName, employeeNumber: XIMENA.employeeNumber,
    assignedAt: RELIEVED_RILEY.releasedAt, releasedAt: null }],
});
const attendanceOptions = () => within(screen.getByRole('combobox', { name: 'Agente para asistencia' }))
  .getAllByRole('option').map(option => option.textContent);

function renderDrawer(overrides = {}) {
  const props = {
    flight: FLIGHT,
    onClose: vi.fn(),
    optionsState: OPTIONS_STATE_SUCCESS,
    onRetryOptions: vi.fn(),
    ...overrides,
  };
  const result = render(<PlanningDrawer {...props} />);
  return { ...result, props };
}

function optionsSection() {
  return screen.getByRole('heading', { name: 'Asignación OCC' }).closest('section');
}

function DrawerHarness() {
  const [flight, setFlight] = useState(null);

  return (
    <>
      <button type="button" onClick={() => setFlight(FLIGHT)}>Abrir detalle operativo</button>
      <PlanningDrawer
        flight={flight}
        onClose={() => setFlight(null)}
        optionsState={OPTIONS_STATE_SUCCESS}
        onRetryOptions={() => {}}
      />
    </>
  );
}

describe('PlanningDrawer', () => {
  it('scopes attendance to the selected assignment and hides it without an operation', async () => {
    attendance.read.mockImplementation(async (operationId, assignmentId) => ({
      operationId, assignmentId, stationId: STATION_ID, occ: null, rampAgent: null,
    }));
    const second = { ...ASSIGNED_FLIGHT.assignedAgents[0], assignmentId: 'assignment-agent-2',
      displayName: 'Morgan Ramp', employeeNumber: 'DEV-RA-002' };
    const flight = createPlanningFlight({
      assignedAgents: [...ASSIGNED_FLIGHT.assignedAgents, second],
    });
    const view = renderDrawer({ flight });
    expect(await screen.findByRole('heading', { name: 'Asistencia de Riley Ramp' })).toBeInTheDocument();
    expect(attendance.read).toHaveBeenCalledWith(flight.operation.id,
      ASSIGNED_FLIGHT.assignedAgents[0].assignmentId, expect.anything());
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Agente para asistencia' }),
      second.assignmentId);
    expect(await screen.findByRole('heading', { name: 'Asistencia de Morgan Ramp' })).toBeInTheDocument();
    await waitFor(() => expect(attendance.read).toHaveBeenCalledWith(flight.operation.id,
      second.assignmentId, expect.anything()));

    view.rerender(<PlanningDrawer flight={{ ...flight, operation: null }}
      onClose={() => {}} optionsState={OPTIONS_STATE_SUCCESS} onRetryOptions={() => {}} />);
    expect(screen.queryByRole('heading', { name: /Asistencia de/ })).not.toBeInTheDocument();
  });

  it('lists the agent relieved after the start and records their attendance (3-F)', async () => {
    attendance.read.mockImplementation(async (operationId, assignmentId) => ({
      operationId, assignmentId, stationId: STATION_ID, occ: null, rampAgent: null,
    }));
    attendance.save.mockResolvedValue({ contribution: { revision: 1, authorAccountId: 'occ-1',
      recordedAt: '2026-08-19T15:00:00Z', observedStartAt: null, observedEndAt: null,
      incidentNote: 'Trabajó hasta el relevo.' }, replayed: false });
    let reread;
    agents.attendance.mockResolvedValueOnce(attendanceAssignments(RELIEVED_RILEY))
      .mockImplementationOnce(() => new Promise(resolve => { reread = resolve; }));
    const { rerender, props } = renderDrawer({ flight: HANDED_OVER, dataRevision: 2 });

    // The current agent first; the relieved one, whose assignment the board no longer lists, after it.
    expect(await screen.findByRole('option', { name: 'Riley Ramp (relevado) · DEV-RA-001' })).toBeInTheDocument();
    expect(attendanceOptions()).toEqual(['Ximena Ramp · QA-RA-302', 'Riley Ramp (relevado) · DEV-RA-001']);
    expect(agents.attendance).toHaveBeenCalledWith(HANDED_OVER.turnaroundId, { signal: expect.any(AbortSignal) });
    expect(screen.getByText('Incluye a los agentes relevados después del inicio: trabajaron hasta el relevo.'))
      .toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Agente para asistencia' }),
      RELIEVED_RILEY.assignmentId);
    expect(await screen.findByRole('heading', { name: 'Asistencia de Riley Ramp (relevado)' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Nota de OCC'), 'Trabajó hasta el relevo.');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar observación OCC' }));
    await waitFor(() => expect(attendance.save).toHaveBeenCalledWith(HANDED_OVER.operation.id,
      RELIEVED_RILEY.assignmentId, { expectedRevision: 0, observedStartAt: null, observedEndAt: null,
        incidentNote: 'Trabajó hasta el relevo.' }, expect.any(String)));

    // The board's next read reads the list again; the one on screen (and the panel OCC is using) stays meanwhile.
    rerender(<PlanningDrawer {...props} dataRevision={3} />);
    await waitFor(() => expect(agents.attendance).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('heading', { name: 'Asistencia de Riley Ramp (relevado)' })).toBeInTheDocument();
    expect(screen.queryByText('Buscando agentes relevados…')).not.toBeInTheDocument();
    reread(attendanceAssignments(RELIEVED_RILEY));
    expect(await screen.findByRole('option', { name: 'Riley Ramp (relevado) · DEV-RA-001' })).toBeInTheDocument();
  });

  it('shows the loading, empty, recoverable-error and unauthorized states of the relieved agents (3-F)', async () => {
    // Before the start nobody was relieved: nothing is read.
    const notStarted = renderDrawer({ flight: STARTED });
    expect(agents.attendance).not.toHaveBeenCalled();
    notStarted.unmount();

    const loading = renderDrawer({ flight: HANDED_OVER });
    expect(screen.getByText('Buscando agentes relevados…')).toBeInTheDocument();
    // The current agent's attendance does not wait for the list.
    expect(attendanceOptions()).toEqual(['Ximena Ramp · QA-RA-302']);
    loading.unmount();

    agents.attendance.mockResolvedValueOnce(attendanceAssignments());
    const empty = renderDrawer({ flight: HANDED_OVER });
    await waitFor(() => expect(screen.queryByText('Buscando agentes relevados…')).not.toBeInTheDocument());
    expect(attendanceOptions()).toEqual(['Ximena Ramp · QA-RA-302']);
    expect(screen.queryByText(/relevados después del inicio/)).not.toBeInTheDocument();
    empty.unmount();

    agents.attendance.mockRejectedValueOnce(Object.assign(new Error('network'), { status: 503 }))
      .mockResolvedValueOnce(attendanceAssignments(RELIEVED_RILEY));
    const failing = renderDrawer({ flight: HANDED_OVER });
    // A 5xx says what failed and that it was the server, never the connection (10-dic).
    expect(await screen.findByText('No fue posible consultar los agentes relevados. Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('option', { name: 'Riley Ramp (relevado) · DEV-RA-001' })).toBeInTheDocument();
    expect(screen.queryByText('No fue posible consultar los agentes relevados.')).not.toBeInTheDocument();
    failing.unmount();

    agents.attendance.mockRejectedValueOnce(Object.assign(new Error('missing'), { status: 404, code: 'not_found' }));
    const missing = renderDrawer({ flight: HANDED_OVER });
    expect(await screen.findByText('El vuelo ya no existe o no está en su alcance. Actualice la planificación.'))
      .toBeInTheDocument();
    missing.unmount();

    agents.attendance.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 }));
    renderDrawer({ flight: HANDED_OVER });
    expect(await screen.findByText('Su acceso no permite consultar la asistencia de los agentes relevados.'))
      .toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
  });

  it("mounts the operation's live incidents, re-read with the board (3-G)", () => {
    const { rerender, props } = renderDrawer({ flight: ASSIGNED_FLIGHT, dataRevision: 4 });
    expect(screen.getByTestId('incidents-panel')).toHaveAttribute('data-operation', 'operation-1');
    expect(screen.getByTestId('incidents-panel')).toHaveAttribute('data-refresh', '4');
    rerender(<PlanningDrawer {...props} flight={{ ...ASSIGNED_FLIGHT, operation: null }} />);
    expect(screen.queryByTestId('incidents-panel')).not.toBeInTheDocument();
  });

  it('gives the handover and the attendance their own keys, so React never sees two siblings with one key', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      renderDrawer({ flight: ASSIGNED_FLIGHT });
      expect(screen.getByTestId('incidents-panel')).toBeInTheDocument();
      const duplicateKeys = errors.mock.calls.filter(args => args.map(String).join(' ').includes('same key'));
      expect(duplicateKeys).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  it('renders nothing when no turnaround is selected', () => {
    const { container } = render(<PlanningDrawer flight={null} onClose={() => {}} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('renders canonical context, both legs, and assigned resources', () => {
    renderDrawer({ flight: ASSIGNED_FLIGHT });

    expect(screen.getByText('DEV-TAT-0002')).toBeInTheDocument();
    expect(screen.getByText('19/08/2026')).toBeInTheDocument();
    expect(screen.getByText('PUJ · Punta Cana')).toBeInTheDocument();
    expect(screen.getByText('ZZ · Demo Airlines')).toBeInTheDocument();
    expect(screen.getByText('ZZ102')).toBeInTheDocument();
    expect(screen.getByText('SDQ → PUJ')).toBeInTheDocument();
    expect(screen.getByText('ZZ103')).toBeInTheDocument();
    expect(screen.getByText('PUJ → JFK')).toBeInTheDocument();
    expect(screen.getByText(/Airbus A320-200 · HI-DEV2/)).toBeInTheDocument();
    expect(screen.getAllByText(/Riley Ramp/).length).toBeGreaterThan(0);
    expect(screen.getByText(/GPU-DEV-01 · Ground power unit/)).toBeInTheDocument();
    expect(screen.getAllByText(/BAGGAGE · Baggage handling/).length).toBeGreaterThan(0);
  });

  it("names the stand by the code the map draws: the seed's A02 is A2 (N27)", () => {
    renderDrawer({ flight: ASSIGNED_FLIGHT });
    const section = screen.getByRole('heading', { name: 'Aeronave y posición' }).closest('section');
    expect(section).toHaveTextContent('Posición A2 · Terminal A');
    expect(section).not.toHaveTextContent('A02');
  });

  it('shows the operation, equipment and unit codes in Spanish (3-N22)', () => {
    renderDrawer({ flight: createPlanningFlight({ operationStatus: 'PendingReview' }) });

    expect(screen.getByText('Pendiente de revisión')).toBeInTheDocument();
    expect(screen.getByText('(Disponible)')).toBeInTheDocument();
    expect(screen.getByText('0/1 por operación')).toBeInTheDocument();
    expect(screen.queryByText(/PendingReview|Available/)).not.toBeInTheDocument();
  });

  it('renders contract, service, and agent eligibility returned by the options endpoint', () => {
    renderDrawer();
    const section = within(optionsSection());

    expect(section.getByText('DEV-CONTRACT').closest('p')).toHaveTextContent('DEV-CONTRACT · versión 1 · USD');
    expect(section.getByText('BAGGAGE').parentElement).toHaveTextContent('BAGGAGE · Baggage handling');
    // N21: the minimum says its unit in words, as «Asignar agente» of the console shows it too.
    expect(section.getByText('BAGGAGE').closest('li')).toHaveTextContent(/1 operación$/);
    expect(section.getByText('Elegible')).toBeInTheDocument();
    // CN-62/63: the ineligible agent is not offered; it waits under «No elegibles» with its reasons.
    expect(section.queryByRole('radio', { name: /Morgan Ramp/ })).not.toBeInTheDocument();
    expect(section.getByText('No elegibles (1)')).toBeInTheDocument();
    expect(section.getByText('Turno no compatible')).toBeInTheDocument();
  });

  it('opens the shift form with the agent chosen from «No elegibles» › «Programar turno» (CN-62/63)', async () => {
    shifts.read.mockReset();
    shifts.read.mockRejectedValue(Object.assign(new Error('HTTP 404'), { status: 404, code: 'shift_not_found' }));
    renderDrawer();
    const section = within(optionsSection());

    const agentField = section.getByRole('combobox', { name: 'Agente para turno' });
    expect(agentField).toHaveValue('');
    await userEvent.click(section.getByText('No elegibles (1)'));
    await userEvent.click(section.getByRole('button', { name: 'Programar turno · Morgan Ramp' }));

    expect(agentField).toHaveValue('Morgan Ramp');
    expect(agentField).toHaveFocus();
    await waitFor(() => expect(shifts.read).toHaveBeenCalledWith(FLIGHT.turnaroundId, 'agent-2', expect.anything()));
  });

  it('names the refused agent and its reasons, clears the choice and re-reads the options once (CN-62)', async () => {
    const onAssign = vi.fn();
    const { props, rerender } = renderDrawer({ onAssign });
    const section = within(optionsSection());
    await userEvent.click(section.getByRole('radio', { name: /Riley Ramp/ }));
    await userEvent.click(section.getByRole('button', { name: 'Asignar operación' }));
    expect(onAssign).toHaveBeenCalledWith('agent-1');

    const error = Object.assign(new Error('El agente ya no es elegible para esta operación.'), {
      code: 'agent-not-eligible', reasons: ['required_permit_missing', 'agent_inactive'], missingPermits: ['Carnet AILA'],
    });
    const refused = { status: 'error', data: null, error, reason: 'agent-not-eligible', refreshRequired: false };
    rerender(<PlanningDrawer {...props} onAssign={onAssign} assignmentState={refused} />);

    expect(section.getByRole('alert')).toHaveTextContent(
      'Riley Ramp ya no es elegible: Agente inactivo, Le falta: Carnet AILA. Actualizamos las opciones: elija otro agente.');
    expect(section.getByRole('radio', { name: /Riley Ramp/ })).not.toBeChecked();
    expect(props.onRetryOptions).toHaveBeenCalledTimes(1);

    rerender(<PlanningDrawer {...props} onAssign={onAssign} assignmentState={{ ...refused }} />);
    expect(props.onRetryOptions).toHaveBeenCalledTimes(1);
  });

  it('explains a refusal without reasons with a generic text (CN-62)', () => {
    const error = Object.assign(new Error('x'), { code: 'agent-not-eligible', reasons: [], missingPermits: [] });
    renderDrawer({ assignmentState: { status: 'error', data: null, error, reason: 'agent-not-eligible', refreshRequired: false } });

    expect(within(optionsSection()).getByRole('alert')).toHaveTextContent(
      'El agente ya no es elegible para esta operación. Actualizamos las opciones: elija otro agente.');
  });

  it('shows a loading state while authorized options are requested', () => {
    renderDrawer({
      optionsState: { status: 'loading', data: null, error: null, reason: null, recoverable: false },
    });

    expect(within(optionsSection()).getByRole('status')).toHaveTextContent('Consultando contrato y elegibilidad');
  });

  it('shows truthful empty option values', () => {
    renderDrawer({
      optionsState: {
        status: 'empty',
        data: { contract: null, services: [], agents: [] },
        error: null,
        reason: null,
        recoverable: false,
      },
    });
    const section = within(optionsSection());

    expect(section.getByText('Sin contrato aplicable para esta escala.')).toBeInTheDocument();
    expect(section.getByText('Sin servicios contratados disponibles.')).toBeInTheDocument();
    expect(section.getByText('Sin agentes candidatos para este contexto.')).toBeInTheDocument();
  });

  it('explains a 409 contract ambiguity and retries when requested', async () => {
    const { props } = renderDrawer({
      optionsState: {
        status: 'error',
        data: null,
        error: new Error('safe view error'),
        reason: 'options-conflict',
        recoverable: true,
      },
    });

    expect(screen.getByRole('alert')).toHaveTextContent('La operación cambió o no tiene una versión asignable');
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(props.onRetryOptions).toHaveBeenCalledTimes(1);
  });

  it('shows a recoverable generic options failure without internal error details', async () => {
    const { props } = renderDrawer({
      optionsState: {
        status: 'error',
        data: null,
        error: new Error('sensitive upstream detail'),
        reason: 'request-failed',
        recoverable: true,
      },
    });

    expect(screen.getByRole('alert')).toHaveTextContent('No fue posible consultar las opciones de esta escala.');
    expect(screen.queryByText('sensitive upstream detail')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(props.onRetryOptions).toHaveBeenCalledTimes(1);
  });

  it('shows an unauthorized options state without offering a retry', () => {
    renderDrawer({
      optionsState: {
        status: 'unauthorized',
        data: null,
        error: new Error('expired'),
        reason: 'unauthorized',
        recoverable: false,
      },
    });

    expect(screen.getByRole('alert')).toHaveTextContent('La sesión expiró');
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
  });

  it('shows a forbidden options state without offering a retry', () => {
    renderDrawer({
      optionsState: {
        status: 'forbidden',
        data: null,
        error: new Error('private policy detail'),
        reason: 'forbidden',
        recoverable: false,
      },
    });

    expect(screen.getByRole('alert')).toHaveTextContent('no tiene permiso');
    expect(screen.queryByText('private policy detail')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
  });

  it('blocks reassignment and shows no placeholder actions (3-N28)', () => {
    renderDrawer({ flight: ASSIGNED_FLIGHT });

    expect(screen.getByRole('button', { name: 'Asignar operación' })).toBeDisabled();
    expect(within(optionsSection()).getByRole('status')).toHaveTextContent('ya tiene un agente activo');

    for (const label of ['Editar planificación', 'Crear Work Order']) {
      expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
    }
    expect(screen.queryByTitle('Próximamente')).not.toBeInTheDocument();
  });

  it('offers editing, cancelling and diverting the flight before its operation starts (3-A)', async () => {
    const onChangeFlight = vi.fn();
    const { unmount } = renderDrawer({ flight: ASSIGNED_FLIGHT, onChangeFlight });

    expect(screen.getByRole('heading', { name: 'Cambios del vuelo' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Editar vuelo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar vuelo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Marcar desviado' }));
    expect(onChangeFlight.mock.calls).toEqual([['reschedule'], ['cancel'], ['divert']]);
    unmount();

    // An operation already started, or a closed flight, is closed through the review: nothing to change here.
    for (const flight of [
      createPlanningFlight({ operationStatus: 'InProgress' }),
      createPlanningFlight({ status: 'Cancelled' }),
    ]) {
      const view = renderDrawer({ flight, onChangeFlight });
      expect(screen.queryByRole('button', { name: 'Editar vuelo' })).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('asks before releasing the agent and tells that another one can be assigned after the arrival (3-C)', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderDrawer({ flight: createPlanningFlight({ operationStatus: 'Assigned' }), onAgentReleased: vi.fn() });

    await userEvent.click(screen.getByRole('button', { name: 'Liberar agente' }));

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('también con la llegada ya registrada'));
    expect(agents.release).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('releases the agent OCC sees with the intent key, and re-reads when another agent took it (3-J)', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onAgentReleased = vi.fn();
    const onStale = vi.fn();
    // fetch rejects with a TypeError when the answer never comes.
    agents.release.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(Object.assign(new Error('HTTP 503'), { status: 503, traceId: '00-4bf92f35-01' }))
      .mockRejectedValueOnce(conflict('assignment_changed'))
      .mockResolvedValueOnce(undefined);
    renderDrawer({ flight: createPlanningFlight({ operationStatus: 'Assigned' }), onAgentReleased, onStale });

    await userEvent.click(screen.getByRole('button', { name: 'Liberar agente' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo confirmar la liberación');
    // The same intent after an answer that never came keeps its key, so the server replays it.
    await userEvent.click(screen.getByRole('button', { name: 'Liberar agente' }));
    // After a 5xx the release is as uncertain, and the message keeps saying so (10-dic).
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(RELEASE_AFTER_503));
    await userEvent.click(screen.getByRole('button', { name: 'Liberar agente' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Otro usuario cambió el agente de la operación'));
    const [first, second, third] = agents.release.mock.calls;
    expect(first).toEqual([STARTED.turnaroundId, { expectedAssignmentId: 'assignment-agent-1',
      idempotencyKey: expect.any(String) }]);
    expect(second[1].idempotencyKey).toBe(first[1].idempotencyKey);
    expect(third[1].idempotencyKey).toBe(first[1].idempotencyKey);
    expect(onStale).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Liberar agente' }));
    await waitFor(() => expect(onAgentReleased).toHaveBeenCalledTimes(1));
    expect(agents.release.mock.calls[3][1].idempotencyKey).not.toBe(first[1].idempotencyKey);
    confirm.mockRestore();
  });

  it('hands a started operation to an eligible agent with a reason and the assignment on screen (3-F)', async () => {
    agents.options.mockResolvedValue(HANDOVER_OPTIONS);
    agents.handOver.mockResolvedValue({ turnaroundId: STARTED.turnaroundId, assignmentId: 'assignment-agent-2',
      agentId: 'agent-2', previousAgentId: 'agent-1', replayed: false });
    const onAgentHandedOver = vi.fn();
    renderDrawer({ flight: STARTED, onAgentReleased: vi.fn(), onAgentHandedOver });

    const form = await screen.findByRole('form', { name: 'Relevar agente' });
    expect(within(form).getByText(/Agente actual: Riley Ramp/)).toHaveTextContent('Queda de 10:10 a 11:00 (hora local).');
    // The release before the start is not offered once the agent started.
    expect(screen.queryByRole('button', { name: 'Liberar agente' })).not.toBeInTheDocument();
    expect(within(form).getByText(/No elegibles:/)).toHaveTextContent(
      'Mateo Ramp (Menos de 3 meses: necesita un mentor en su cobertura, Ya tiene 3 operaciones simultáneas)');
    const submit = within(form).getByRole('button', { name: 'Relevar agente' });
    expect(submit).toBeDisabled();
    expect(reasonsOf(submit)).toBe('Elija el agente que recibe la operación.Escriba el motivo del relevo (entre 5 y 500 '
      + 'caracteres).');
    // 10-dic: the list names the agent who cannot take it, with its reasons, and never chooses it.
    await userEvent.click(handoverField(form));
    const mateo = within(form).getByRole('option', { name: /Mateo Ramp/ });
    expect(mateo).toHaveAttribute('aria-disabled', 'true');
    expect(mateo).toHaveAccessibleName(expect.stringContaining('no se puede elegir: Menos de 3 meses: necesita un '
      + 'mentor en su cobertura. Ya tiene 3 operaciones simultáneas.'));
    await userEvent.click(mateo);
    expect(handoverField(form)).toHaveValue('');
    await userEvent.click(within(form).getByRole('option', { name: /Ximena Ramp/ }));
    expect(handoverField(form)).toHaveValue('Ximena Ramp');
    expect(submit).toBeDisabled();
    expect(reasonsOf(submit)).toBe('Escriba el motivo del relevo (entre 5 y 500 caracteres).');
    await userEvent.type(within(form).getByLabelText('Motivo del relevo'), '  Riley terminó su turno.  ');
    await userEvent.click(submit);

    await waitFor(() => expect(onAgentHandedOver).toHaveBeenCalledWith('Ximena Ramp'));
    expect(agents.handOver).toHaveBeenCalledWith(STARTED.turnaroundId, { agentId: 'agent-2',
      expectedAssignmentId: 'assignment-agent-1', reason: 'Riley terminó su turno.' }, expect.any(String));
    expect(agents.options).toHaveBeenCalledWith(STARTED.turnaroundId, { signal: expect.any(AbortSignal) });
  });

  it('reads the options again after a handover: the agent who took it is the current one (3-F)', async () => {
    const after = { ...HANDOVER_OPTIONS, currentAssignmentId: 'assignment-agent-2', currentAgentId: 'agent-2',
      currentAgentName: 'Ximena Ramp', agents: [{ id: 'agent-1', displayName: 'Riley Ramp', employeeNumber: 'DEV-RA-001',
        eligible: true, eligibilityReasons: [] }] };
    // The read after the second handover stays pending: this test ends with that command.
    agents.options.mockResolvedValueOnce(HANDOVER_OPTIONS).mockResolvedValueOnce(after)
      .mockImplementation(() => new Promise(() => {}));
    agents.handOver.mockResolvedValue({ turnaroundId: STARTED.turnaroundId, assignmentId: 'assignment-agent-2',
      agentId: 'agent-2', previousAgentId: 'agent-1', replayed: false });
    const onAgentHandedOver = vi.fn();
    renderDrawer({ flight: STARTED, onAgentHandedOver });
    const form = await screen.findByRole('form', { name: 'Relevar agente' });
    await chooseHandoverAgent(form, 'Ximena Ramp');
    await userEvent.type(within(form).getByLabelText('Motivo del relevo'), 'Riley terminó su turno.');
    await userEvent.click(within(form).getByRole('button', { name: 'Relevar agente' }));

    await waitFor(() => expect(onAgentHandedOver).toHaveBeenCalledWith('Ximena Ramp'));
    expect(await screen.findByText(/Agente actual: Ximena Ramp/)).toBeInTheDocument();
    expect(agents.options).toHaveBeenCalledTimes(2);
    const refreshed = screen.getByRole('form', { name: 'Relevar agente' });
    // The agent who just took it is no longer offered; a second handover names the new assignment.
    await userEvent.click(handoverField(refreshed));
    expect(within(refreshed).queryByRole('option', { name: /Ximena Ramp/ })).not.toBeInTheDocument();
    await userEvent.click(within(refreshed).getByRole('option', { name: /Riley Ramp/ }));
    await userEvent.type(within(refreshed).getByLabelText('Motivo del relevo'), 'Riley retoma la operación.');
    await userEvent.click(within(refreshed).getByRole('button', { name: 'Relevar agente' }));
    await waitFor(() => expect(agents.handOver).toHaveBeenLastCalledWith(STARTED.turnaroundId, { agentId: 'agent-1',
      expectedAssignmentId: 'assignment-agent-2', reason: 'Riley retoma la operación.' }, expect.any(String)));
  });

  it('reads the options again when the agent or the eligibility changed, and explains the code (3-F)', async () => {
    agents.options.mockResolvedValue(HANDOVER_OPTIONS);
    agents.handOver.mockRejectedValueOnce(conflict('agent_not_eligible'));
    const onStale = vi.fn();
    renderDrawer({ flight: STARTED, onAgentHandedOver: vi.fn(), onStale });
    const form = await screen.findByRole('form', { name: 'Relevar agente' });
    await chooseHandoverAgent(form, 'Ximena Ramp');
    await userEvent.type(within(form).getByLabelText('Motivo del relevo'), 'Riley terminó su turno.');
    await userEvent.click(within(form).getByRole('button', { name: 'Relevar agente' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('El agente ya no es elegible para lo que queda de la operación');
    await waitFor(() => expect(agents.options).toHaveBeenCalledTimes(2));
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it('repeats a handover whose answer was lost with the same key, and never calls it wrong data (10-dic)', async () => {
    agents.options.mockResolvedValue(HANDOVER_OPTIONS);
    agents.handOver
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(Object.assign(new Error('HTTP 503'), { status: 503 }))
      .mockResolvedValueOnce({ agentId: 'agent-2' });
    const onAgentHandedOver = vi.fn();
    renderDrawer({ flight: STARTED, onAgentHandedOver });
    const form = await screen.findByRole('form', { name: 'Relevar agente' });
    await chooseHandoverAgent(form, 'Ximena Ramp');
    await userEvent.type(within(form).getByLabelText('Motivo del relevo'), 'Riley terminó su turno.');
    const submit = within(form).getByRole('button', { name: 'Relevar agente' });
    const uncertain = 'No se pudo confirmar el relevo. Reintente con los mismos datos para comprobar el resultado.';
    await userEvent.click(submit);
    expect((await within(form).findByRole('alert')).textContent).toBe(uncertain);
    // After a 5xx the result is as uncertain, and the message keeps saying so.
    await userEvent.click(submit);
    await waitFor(() => expect(within(form).getByRole('alert')).toHaveTextContent(`${uncertain} Falló el servidor; no es su `
      + 'conexión.'));
    await userEvent.click(submit);
    await waitFor(() => expect(onAgentHandedOver).toHaveBeenCalledTimes(1));
    expect(new Set(agents.handOver.mock.calls.map(([, , key]) => key)).size).toBe(1);
  });

  it('shows the empty, recoverable-error and unauthorized states of the handover (3-F)', async () => {
    agents.options.mockResolvedValueOnce({ ...HANDOVER_OPTIONS, agents: [HANDOVER_OPTIONS.agents[1]] });
    const empty = renderDrawer({ flight: STARTED, onAgentHandedOver: vi.fn() });
    expect(await screen.findByText('No hay agentes elegibles ahora.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Relevar agente' })).not.toBeInTheDocument();
    empty.unmount();

    agents.options.mockRejectedValueOnce(Object.assign(new Error('network'), { status: 503 }))
      .mockResolvedValueOnce(HANDOVER_OPTIONS);
    const failing = renderDrawer({ flight: STARTED, onAgentHandedOver: vi.fn() });
    expect(await screen.findByText('No fue posible consultar los agentes para el relevo. Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('form', { name: 'Relevar agente' })).toBeInTheDocument();
    failing.unmount();

    agents.options.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 }));
    renderDrawer({ flight: STARTED, onAgentHandedOver: vi.fn() });
    expect(await screen.findByText('Su acceso no permite relevar agentes en esta estación.')).toBeInTheDocument();
    // A returned operation is handed over too; an assigned one is released instead.
    expect(createPlanningFlight({ operationStatus: 'Returned' }).operationStatus).toBe('Returned');
  });

  it('focuses the close control and dismisses with the Escape key', async () => {
    const { props } = renderDrawer();

    expect(screen.getByRole('button', { name: 'Cerrar panel' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('cannot be dismissed while the assignment command is in flight', async () => {
    const { props } = renderDrawer({
      flight: createPlanningFlight({ assignedAgents: [], agents: [] }),
      assignmentState: {
        status: 'submitting',
        data: null,
        error: null,
        reason: null,
        refreshRequired: false,
      },
    });

    expect(screen.getByRole('button', { name: 'Cerrar panel' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('traps keyboard focus inside the modal drawer', async () => {
    renderDrawer({
      optionsState: {
        status: 'error',
        data: null,
        error: new Error('safe view error'),
        reason: 'request-failed',
        recoverable: true,
      },
    });

    const closeButton = screen.getByRole('button', { name: 'Cerrar panel' });
    const retryButton = screen.getByRole('button', { name: 'Reintentar' });

    expect(closeButton).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(retryButton).toHaveFocus();
    await userEvent.tab();
    expect(closeButton).toHaveFocus();
  });

  it('returns focus to the control that opened the drawer', async () => {
    render(<DrawerHarness />);
    const trigger = screen.getByRole('button', { name: 'Abrir detalle operativo' });

    await userEvent.click(trigger);
    expect(screen.getByRole('button', { name: 'Cerrar panel' })).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Cerrar panel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('locks background scrolling while open and restores the previous body style', () => {
    document.body.style.overflow = 'clip';
    const { unmount } = renderDrawer();

    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('clip');
    document.body.style.overflow = '';
  });

  it('exposes dialog semantics and safe fallbacks for optional API values', () => {
    const flight = createPlanningFlight({
      station: null,
      airline: null,
      airlineName: null,
      aircraft: null,
      position: null,
      terminal: null,
      operationStatus: null,
      arrival: null,
      departure: null,
      assignedAgents: [],
      assignedEquipment: [],
      assignedServices: [],
    });
    renderDrawer({ flight });

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'planning-drawer-title');
    expect(dialog).toHaveAttribute('aria-describedby', 'planning-drawer-description');
    expect(dialog).toHaveAccessibleName('DEV-TAT-0002');
    expect(dialog).toHaveAccessibleDescription('Escala operativa · asignación controlada');
    expect(screen.getByText('Sin estación')).toBeInTheDocument();
    expect(screen.getByText('Sin aerolínea')).toBeInTheDocument();
    expect(screen.getByText('Sin operación creada')).toBeInTheDocument();
    expect(screen.getByText('Sin aeronave registrada')).toBeInTheDocument();
    expect(screen.getByText('Sin agentes asignados.')).toBeInTheDocument();
    expect(screen.getByText('Sin equipos asignados.')).toBeInTheDocument();
    expect(screen.getByText('Sin servicios planificados.')).toBeInTheDocument();
  });
});