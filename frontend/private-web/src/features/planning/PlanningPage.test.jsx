import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, within, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlanningPage from './PlanningPage';
import { LanguageScope } from '../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../i18n/languageStore';
import { usePlanningOptions } from './usePlanningOptions';
import { usePlanningAssignment } from './usePlanningAssignment';
import { useAssignmentReadiness } from './useAssignmentReadiness';

vi.mock('./components/ManualTurnaroundDialog', () => ({
  default: ({ onCreated, onClose }) => <div role="dialog" aria-label="Nuevo vuelo manual">
    <button type="button" onClick={() => onCreated('2026-09-26', 'MAN-TEST')}>Simular creación</button>
    <button type="button" onClick={onClose}>Cerrar nuevo vuelo</button>
  </div>,
}));
vi.mock('./components/TurnaroundChangeDialog', () => ({
  default: ({ turnaroundId, mode, onChanged, onClose }) => <div role="dialog" aria-label={`Cambio ${mode} ${turnaroundId}`}>
    <button type="button" onClick={() => onChanged(mode, 'PUJ-20260819-002')}>Simular cambio</button>
    <button type="button" onClick={onClose}>Cerrar cambio</button>
  </div>,
}));
vi.mock('./components/OccShiftPanel', () => ({
  default: ({ onProgrammed }) => <button type="button" onClick={onProgrammed}>Simular turno programado</button>,
}));
// Page-level tests exercise selection and planning; the real attendance drawer is
// exercised by PlanningDrawer/OccAttendancePanel tests with a controlled API boundary.
vi.mock('./components/OccAttendancePanel', () => ({ default: () => null }));
vi.mock('../incidents/OperationIncidentsPanel', () => ({ default: () => null }));
import {
  createPlanningFlight,
  createPlanningSnapshot,
  OPTIONS_STATE_SUCCESS,
  STATION_ID,
  STATION_SCOPES,
} from './testing/planningFixtures';

vi.mock('./usePlanningOptions', () => ({ usePlanningOptions: vi.fn() }));
vi.mock('./usePlanningAssignment', () => ({ usePlanningAssignment: vi.fn() }));
vi.mock('./useAssignmentReadiness', () => ({ useAssignmentReadiness: vi.fn() }));

const assignmentHook = {
  status: 'idle',
  data: null,
  error: null,
  reason: null,
  refreshRequired: false,
  assign: vi.fn(),
  reset: vi.fn(),
};

const BASE_ASSIGNED_FLIGHT = createPlanningFlight();
const ASSIGNED_FLIGHT = createPlanningFlight({
  arrival: { ...BASE_ASSIGNED_FLIGHT.arrival, estimatedAt: null },
});
const UNASSIGNED_DELAYED_FLIGHT = createPlanningFlight({
  id: '91000000-0000-0000-0000-000000000003',
  turnaroundId: '91000000-0000-0000-0000-000000000003',
  operationCode: 'DEV-TAT-0003',
  status: 'Confirmed',
  stand: null,
  position: null,
  terminal: null,
  terminalCode: null,
  assignedAgents: [],
  assignedEquipment: [],
  assignedServices: [],
  agents: [],
  equipment: [],
  services: [],
  resourceState: {
    standAssigned: false,
    agentsAssigned: false,
    equipmentAssigned: false,
    servicesPlanned: false,
  },
  hasAssignmentGap: true,
});
const SNAPSHOT = createPlanningSnapshot([ASSIGNED_FLIGHT, UNASSIGNED_DELAYED_FLIGHT]);

const DEFAULT_PROPS = {
  status: 'success',
  data: SNAPSHOT,
  error: null,
  onRetry: () => {},
  stationScopes: STATION_SCOPES,
  selectedStationId: STATION_ID,
  selectedDate: SNAPSHOT.date,
  onDateChange: () => {},
};

function renderPage(overrides = {}) {
  return render(<PlanningPage {...DEFAULT_PROPS} {...overrides} />);
}

beforeEach(() => {
  vi.mocked(usePlanningOptions).mockReset();
  vi.mocked(usePlanningOptions).mockReturnValue(OPTIONS_STATE_SUCCESS);
  assignmentHook.assign.mockReset();
  assignmentHook.reset.mockReset();
  assignmentHook.assign.mockResolvedValue({ ok: true, data: { assignment: {} } });
  vi.mocked(usePlanningAssignment).mockReset();
  vi.mocked(usePlanningAssignment).mockReturnValue(assignmentHook);
  vi.mocked(useAssignmentReadiness).mockReset();
  vi.mocked(useAssignmentReadiness).mockReturnValue({ status: 'idle', marks: null });
});

describe('PlanningPage', () => {
  it('renders a successful, station-and-date-scoped planning snapshot', () => {
    renderPage();

    expect(screen.getByRole('heading', { name: 'Planificación Operativa' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Estación' })).toHaveTextContent('PUJ');
    expect(screen.getByLabelText('Fecha operativa')).toHaveValue('2026-08-19');
    expect(screen.getByText('Escalas operativas')).toBeInTheDocument();
    expect(screen.getByText('Tramos de vuelo')).toBeInTheDocument();
    expect(screen.getByText('DEV-TAT-0002')).toBeInTheDocument();
    expect(screen.getByText('DEV-TAT-0003')).toBeInTheDocument();
  });

  it('renders an announced skeleton and keeps scope controls available while loading', () => {
    renderPage({ status: 'loading', data: null, selectedDate: '' });

    expect(screen.getByTestId('planning-skeleton')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Cargando planificación operativa' })).toBeInTheDocument();
    expect(document.querySelector('dl[aria-label="Cifras del día"]').querySelectorAll('[data-occ-stat]')).toHaveLength(4);
    expect(screen.getByRole('group', { name: 'Estación' })).toBeInTheDocument();
    expect(screen.getByLabelText('Fecha operativa')).toBeEnabled();
  });

  // The station's today comes with the day's read: until it answers the date is unknown, and «Importar vuelos» waits for
  // the same thing as «Nuevo vuelo». The bar never asks for a station that is already chosen.
  it.each([
    ['loading', 'Espere a que cargue la planificación del día.'],
    ['error', 'La planificación del día no se pudo leer: pulse «Actualizar».'],
    ['forbidden', 'Su acceso no permite planificar en esta estación.'],
  ])('gives one reason for «Nuevo vuelo» and «Importar vuelos» while the day is %s (10-dic)', (status, reason) => {
    renderPage({ status, data: null, selectedDate: '' });

    for (const name of ['Nuevo vuelo', 'Importar vuelos']) {
      const button = screen.getByRole('button', { name });
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(reason);
    }
    expect(screen.queryByText(/Elija una estación y una fecha/)).not.toBeInTheDocument();
  });

  it('keeps «Importar vuelos» on for a chosen date the server failed to read (10-dic)', () => {
    renderPage({ status: 'error', data: null });

    expect(screen.getByRole('button', { name: 'Importar vuelos' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Nuevo vuelo' }))
      .toHaveAccessibleDescription('La planificación del día no se pudo leer: pulse «Actualizar».');
  });

  it('renders the server-backed empty state', () => {
    renderPage({ status: 'empty', data: createPlanningSnapshot([]) });

    expect(screen.getByText('Sin vuelos programados')).toBeInTheDocument();
    expect(screen.queryByTestId('flight-card')).not.toBeInTheDocument();
  });

  it('opens «Cancelar vuelo» from the drawer, refreshes the board and confirms the change (3-A)', async () => {
    const onRetry = vi.fn();
    renderPage({ onRetry });

    await userEvent.click(screen.getByText('DEV-TAT-0003'));
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar vuelo' }));

    expect(screen.queryByTestId('planning-drawer')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: `Cambio cancel ${UNASSIGNED_DELAYED_FLIGHT.turnaroundId}` })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Simular cambio' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Vuelo PUJ-20260819-002 cancelado.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /^Cambio/ })).not.toBeInTheDocument();
  });

  it('opens manual flight entry and changes to the newly created operation date', async () => {
    const onDateChange = vi.fn();
    const onRetry = vi.fn();
    renderPage({ status: 'empty', data: createPlanningSnapshot([]), onDateChange, onRetry });

    await userEvent.click(screen.getByRole('button', { name: 'Nuevo vuelo' }));
    expect(screen.getByRole('dialog', { name: 'Nuevo vuelo manual' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Simular creación' }));
    expect(onDateChange).toHaveBeenCalledWith('2026-09-26');
    expect(screen.queryByRole('dialog', { name: 'Nuevo vuelo manual' })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Vuelo MAN-TEST creado');
  });

  it('refreshes OCC options and its ETag after a shift is programmed', async () => {
    renderPage();
    await userEvent.click(screen.getByText('DEV-TAT-0003'));
    await userEvent.click(screen.getByRole('button', { name: 'Simular turno programado' }));
    await waitFor(() => expect(vi.mocked(usePlanningOptions)).toHaveBeenLastCalledWith(
      expect.objectContaining({ turnaroundId: UNASSIGNED_DELAYED_FLIGHT.turnaroundId, refreshToken: 1 })));
    expect(assignmentHook.reset).toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Turno programado');
  });

  it('renders a recoverable error and retries without exposing its internal detail', async () => {
    const onRetry = vi.fn();
    renderPage({
      status: 'error',
      data: null,
      error: new Error('private upstream failure'),
      onRetry,
    });

    expect(screen.getByRole('alert')).toHaveTextContent('No se pudo cargar la planificación operativa.');
    // 10-dic: a read without an answer (no status) is the connection.
    expect(screen.getByRole('alert')).toHaveTextContent('No llegó la respuesta del servidor. Revise la conexión e intente de nuevo.');
    expect(screen.queryByText('private upstream failure')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('gives support the reference of a server failure of the day (10-dic)', () => {
    renderPage({ status: 'error', data: null,
      error: Object.assign(new Error('No fue posible cargar la planificación operativa.'), { status: 500, traceId: '00-4bf92f35-01' }) });
    expect(screen.getByRole('alert')).toHaveTextContent('Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, '
      + 'avise a soporte. Referencia para soporte: 00-4bf92f35-01.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Revise la conexión');
  });

  it('tells a failed server from a lost connection in English too (10-dic)', () => {
    act(() => resetLanguageForTests('en'));
    const { unmount } = render(<LanguageScope><PlanningPage {...DEFAULT_PROPS} status="error" data={null}
      error={Object.assign(new Error('x'), { status: 503, traceId: '00-4bf92f35-01' })} /></LanguageScope>);
    expect(screen.getByRole('alert')).toHaveTextContent('The server failed; it is not your connection. Try again and, if it '
      + 'persists, tell support. Reference for support: 00-4bf92f35-01.');
    unmount();
    render(<LanguageScope><PlanningPage {...DEFAULT_PROPS} status="error" data={null}
      error={Object.assign(new Error('x'), { status: null })} /></LanguageScope>);
    expect(screen.getByRole('alert')).toHaveTextContent("The server's answer did not arrive. Check the connection and try again.");
    act(() => resetLanguageForTests('es'));
  });

  it('renders an unauthorized state without a retry action', () => {
    renderPage({ status: 'unauthorized', data: null });

    expect(screen.getByRole('status')).toHaveTextContent('La sesión ya no está disponible.');
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Estación')).not.toBeInTheDocument();
  });

  it('renders non-recoverable permission guidance for a forbidden snapshot', () => {
    renderPage({ status: 'forbidden', data: null });

    expect(screen.getByRole('alert')).toHaveTextContent('No tiene permiso para consultar esta planificación.');
    expect(screen.getByRole('alert')).toHaveTextContent('revise su rol y alcance de estación');
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Estación')).not.toBeInTheDocument();
  });

  it('renders no-station-scope guidance before issuing planning controls', () => {
    renderPage({
      status: 'idle',
      data: null,
      stationScopes: [],
      selectedStationId: '',
      selectedDate: '',
      hasStationScope: false,
    });

    expect(screen.getByRole('status')).toHaveTextContent('Sin estaciones habilitadas');
    expect(screen.queryByLabelText('Estación')).not.toBeInTheDocument();
    expect(vi.mocked(usePlanningOptions)).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
  });

  it('filters only delayed or pending-resource turnarounds with the supported quick filters', async () => {
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: 'Con retraso' }));
    expect(screen.queryByText('DEV-TAT-0002')).not.toBeInTheDocument();
    expect(screen.getByText('DEV-TAT-0003')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Con retraso' }));
    await userEvent.click(screen.getByRole('button', { name: 'Pendientes de recursos' }));
    expect(screen.queryByText('DEV-TAT-0002')).not.toBeInTheDocument();
    expect(screen.getByText('DEV-TAT-0003')).toBeInTheDocument();
  });

  it('opens assigned detail without requesting an obsolete assignment version', async () => {
    renderPage();

    await userEvent.click(screen.getByText('DEV-TAT-0002'));
    expect(screen.getByTestId('planning-drawer')).toBeInTheDocument();
    expect(vi.mocked(usePlanningOptions)).toHaveBeenLastCalledWith({
      turnaroundId: ASSIGNED_FLIGHT.turnaroundId,
      refreshToken: 0,
      enabled: false,
    });
    expect(screen.getByRole('status')).toHaveTextContent('ya tiene un agente activo');

    await userEvent.click(screen.getByRole('button', { name: 'Cerrar panel' }));
    expect(screen.queryByTestId('planning-drawer')).not.toBeInTheDocument();
  });

  it('retries a recoverable options conflict for the selected turnaround', async () => {
    vi.mocked(usePlanningOptions).mockReturnValue({
      status: 'error',
      data: null,
      error: new Error('safe conflict'),
      reason: 'options-conflict',
      recoverable: true,
    });
    renderPage();

    await userEvent.click(screen.getByText('DEV-TAT-0003'));
    expect(screen.getByRole('alert')).toHaveTextContent('La operación cambió o no tiene una versión asignable');
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => {
      expect(vi.mocked(usePlanningOptions)).toHaveBeenLastCalledWith({
        turnaroundId: UNASSIGNED_DELAYED_FLIGHT.turnaroundId,
        refreshToken: 1,
        enabled: true,
      });
    });
  });

  it('invalidates selected assignment options when the station snapshot revision changes', async () => {
    const { rerender } = renderPage({ dataRevision: 0 });
    await userEvent.click(screen.getByText('DEV-TAT-0003'));
    expect(vi.mocked(usePlanningOptions)).toHaveBeenLastCalledWith(expect.objectContaining({
      refreshToken: 0,
      enabled: true,
    }));

    rerender(<PlanningPage {...DEFAULT_PROPS} dataRevision={1} />);
    expect(vi.mocked(usePlanningOptions)).toHaveBeenLastCalledWith(expect.objectContaining({
      refreshToken: 1,
      enabled: true,
    }));
  });

  it('submits an eligible initial assignment, refreshes the snapshot, and confirms success', async () => {
    const onRetry = vi.fn();
    renderPage({ onRetry });

    await userEvent.click(screen.getByText('DEV-TAT-0003'));
    await userEvent.click(screen.getByRole('radio', { name: /Riley Ramp/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Asignar operación' }));

    await waitFor(() => {
      expect(assignmentHook.assign).toHaveBeenCalledWith({
        turnaroundId: UNASSIGNED_DELAYED_FLIGHT.turnaroundId,
        agentId: 'agent-1',
        etag: '"planning-options-v1"',
      });
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(assignmentHook.reset).toHaveBeenCalled();
    expect(screen.queryByTestId('planning-drawer')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Operación asignada a Riley Ramp.');
  });

  it.each([
    ['not-found', 'La escala ya no está disponible para asignación.'],
    ['conflict', 'La operación o el agente cambiaron mientras preparaba la asignación.'],
    ['stale', 'Las opciones de asignación cambiaron.'],
    ['unknown-outcome', 'No fue posible confirmar la asignación.'],
    ['unknown-outcome', 'No fue posible confirmar la asignación. Referencia para soporte: 00-4bf92f35-01.',
      { status: 500, traceId: '00-4bf92f35-01' }],
  ])(
    'closes and refreshes after %s without resubmitting the command',
    async (reason, message, detail = {}) => {
      const onRetry = vi.fn();
      const safeError = Object.assign(new Error(message.replace(/ Referencia.*/, '')), detail);
      assignmentHook.assign.mockResolvedValue({
        ok: false,
        error: safeError,
        reason,
        refreshRequired: true,
      });
      renderPage({ onRetry });

      await userEvent.click(screen.getByText('DEV-TAT-0003'));
      await userEvent.click(screen.getByRole('radio', { name: /Riley Ramp/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Asignar operación' }));

      await waitFor(() => expect(screen.queryByTestId('planning-drawer')).not.toBeInTheDocument());
      expect(assignmentHook.assign).toHaveBeenCalledTimes(1);
      expect(assignmentHook.reset).toHaveBeenCalled();
      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('alert')).toHaveTextContent(message);
    }
  );

  it('keeps the drawer open after the coded agent_not_eligible refusal, without a toast or a board refresh (CN-62)', async () => {
    const onRetry = vi.fn();
    assignmentHook.assign.mockResolvedValue({
      ok: false,
      error: Object.assign(new Error('El agente ya no es elegible para esta operación.'), {
        code: 'agent-not-eligible', reasons: ['agent_inactive'], missingPermits: [],
      }),
      reason: 'agent-not-eligible',
      refreshRequired: false,
    });
    renderPage({ onRetry });

    await userEvent.click(screen.getByText('DEV-TAT-0003'));
    assignmentHook.reset.mockClear();
    await userEvent.click(screen.getByRole('radio', { name: /Riley Ramp/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Asignar operación' }));

    await waitFor(() => expect(assignmentHook.assign).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('planning-drawer')).toBeInTheDocument();
    expect(assignmentHook.reset).not.toHaveBeenCalled();
    expect(onRetry).not.toHaveBeenCalled();
    expect(screen.queryByText('El agente ya no es elegible para esta operación.')).not.toBeInTheDocument();
  });

  it('shows the day as a table and as the stand band, and each opens the drawer of a turnaround', async () => {
    renderPage();
    const cards = screen.getAllByTestId('flight-card').length;

    await userEvent.click(screen.getByRole('button', { name: 'Tabla' }));
    expect(screen.queryByTestId('flight-timeline')).not.toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Escalas del día' });
    const rows = within(table).getAllByTestId('planning-table-row');
    expect(rows).toHaveLength(cards);
    expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent.replace(/Ordenar por .*$/, '').trim()))
      .toEqual(['Vuelo', 'Aerolínea', 'Llegada', 'Salida', 'Posición', 'Agente', 'Estado']);
    await userEvent.click(rows[0]);
    expect(rows[0]).toHaveAttribute('aria-selected', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'Posiciones' }));
    const band = screen.getByRole('region', { name: 'Posiciones del día' });
    expect(within(band).queryByRole('group', { name: 'Posiciones del día' }) ?? within(band).getByText(/Ninguna escala/))
      .toBeInTheDocument();
  });

  it('supports deterministic preview states without replacing real data contracts', () => {
    const { rerender } = render(<PlanningPage {...DEFAULT_PROPS} forceState="planningNoResults" />);
    expect(screen.getByText('Sin resultados')).toBeInTheDocument();

    rerender(<PlanningPage {...DEFAULT_PROPS} forceState="planningError" />);
    // 11-dic: the forced error has no failure behind it, so it does not blame the connection.
    expect(screen.getByRole('alert')).toHaveTextContent('Intente de nuevo; si sigue, avise a soporte.');
    expect(screen.getByRole('alert')).not.toHaveTextContent(/conexión/);

    rerender(<PlanningPage {...DEFAULT_PROPS} forceState="loading" />);
    expect(screen.getByTestId('planning-skeleton')).toBeInTheDocument();
  });
});

describe('PlanningPage in English', () => {
  afterEach(() => act(() => resetLanguageForTests('es')));

  it('renders the planning chrome, filters and turnaround cards in English inside the OCC scope', async () => {
    act(() => resetLanguageForTests('en'));
    render(<LanguageScope><PlanningPage {...DEFAULT_PROPS} /></LanguageScope>);

    expect(screen.getByRole('heading', { name: 'Operational Planning' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Station' })).toHaveTextContent('PUJ');
    expect(screen.getByLabelText('Operational date')).toHaveValue('2026-08-19');
    expect(screen.getByText('Operational turnarounds')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Confirmed' })).toBeInTheDocument();
    expect(screen.getAllByText('Needs resources').length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('button', { name: 'Delayed' }));
    await userEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(screen.getByRole('table', { name: 'Turnarounds of the day' })).toBeInTheDocument();
  });

  it('renders the empty state in English', () => {
    act(() => resetLanguageForTests('en'));
    render(<LanguageScope><PlanningPage {...DEFAULT_PROPS} status="empty" data={createPlanningSnapshot([])} /></LanguageScope>);

    expect(screen.getByText('No scheduled flights')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New flight' })).toBeEnabled();
  });
});
describe('PlanningPage readiness marks (2-N25)', () => {
  it('marks the flight and the drawer agent who cannot do the operation, and reads them for the board scope', async () => {
    vi.mocked(useAssignmentReadiness).mockReturnValue({ status: 'success', marks: { stationId: STATION_ID,
      date: SNAPSHOT.date, assignments: [{ assignmentId: 'assignment-agent-1', turnaroundId: ASSIGNED_FLIGHT.turnaroundId,
        agentId: 'agent-1', reasons: ['airport_id_not_current', 'approved_absence'] }] } });
    renderPage();
    expect(vi.mocked(useAssignmentReadiness)).toHaveBeenLastCalledWith(expect.objectContaining({
      stationId: SNAPSHOT.station.id, date: SNAPSHOT.date, enabled: true }));
    expect(screen.getByText('Agente no apto')).toBeInTheDocument();
    await userEvent.click(screen.getByText('DEV-TAT-0002'));
    expect(screen.getByTestId('planning-drawer')).toBeInTheDocument();
    expect(await screen.findByText('No apto: carnet aeroportuario no vigente, ausencia aprobada')).toBeInTheDocument();
  });

  it('keeps the flights and offers a retry when the marks cannot be read', async () => {
    vi.mocked(useAssignmentReadiness).mockReturnValue({ status: 'error', marks: null });
    renderPage();
    expect(screen.getByText(/No pudimos comprobar si los agentes asignados pueden operar/)).toBeInTheDocument();
    expect(screen.queryByText('Agente no apto')).not.toBeInTheDocument();
    const before = vi.mocked(useAssignmentReadiness).mock.calls.at(-1)[0].refreshToken;
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar comprobación' }));
    expect(vi.mocked(useAssignmentReadiness).mock.calls.at(-1)[0].refreshToken).toBe(before + 1);
  });
});
