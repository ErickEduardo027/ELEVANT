import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';
import OccAssignmentPanel from './OccAssignmentPanel';
import { OPTIONS_STATE_SUCCESS, PLANNING_OPTIONS } from '../testing/planningFixtures';

const IDLE_ASSIGNMENT = {
  status: 'idle',
  data: null,
  error: null,
  reason: null,
  refreshRequired: false,
};

// N21: one service per quantity and unit «Asignar agente» met, an unknown unit among them.
const UNIT_OPTIONS_STATE = {
  ...OPTIONS_STATE_SUCCESS,
  data: {
    ...PLANNING_OPTIONS,
    services: [['GPU', 'hour', 1], ['TOW', 'hour', 2], ['ASU', 'hour', 0.5], ['BAGGAGE', 'operation', 0],
      ['WATER', 'turno', 2]].map(([code, billingUnit, minimumQuantity], index) => ({
      ...PLANNING_OPTIONS.services[0], id: `service-option-${index + 1}`, code, name: `Servicio ${code}`, billingUnit,
      minimumQuantity,
    })),
  },
};

// The quantity each line of the manifest shows, in order.
const manifestQuantities = () => within(screen.getAllByRole('list')[0]).getAllByRole('listitem')
  .map(item => item.lastElementChild.textContent);

afterEach(() => {
  resetLanguageForTests();
});

function renderPanel(overrides = {}) {
  const props = {
    optionsState: OPTIONS_STATE_SUCCESS,
    assignmentState: IDLE_ASSIGNMENT,
    assignable: true,
    onAssign: vi.fn(),
    onRetryOptions: vi.fn(),
    ...overrides,
  };
  return { ...render(<OccAssignmentPanel {...props} />), props };
}

describe('OccAssignmentPanel', () => {
  it('renders the server-controlled dispatch manifest', () => {
    renderPanel();

    expect(screen.getByText('Manifiesto de despacho')).toBeInTheDocument();
    expect(screen.getByText(/DEV-CONTRACT/)).toHaveTextContent('versión 1 · USD');
    expect(screen.getByText('BAGGAGE').parentElement).toHaveTextContent('Baggage handling');
    expect(screen.getByText(/Se incluirán automáticamente/)).toBeInTheDocument();
    expect(screen.getByText(/servidor valida el alcance/)).toBeInTheDocument();
  });

  it('writes each minimum with its unit in words, never the unit code (N21)', () => {
    renderPanel({ optionsState: UNIT_OPTIONS_STATE });

    expect(manifestQuantities()).toEqual(['1 hora', '2 horas', '0.5 horas', '0 operaciones', '2 × turno']);
  });

  it('writes the minimums in English inside an English scope (N21)', () => {
    resetLanguageForTests('en');
    render(
      <LanguageScope>
        <OccAssignmentPanel optionsState={UNIT_OPTIONS_STATE} assignmentState={IDLE_ASSIGNMENT} onAssign={vi.fn()}
          onRetryOptions={vi.fn()} />
      </LanguageScope>
    );

    expect(screen.getByText('Dispatch manifest')).toBeInTheDocument();
    expect(manifestQuantities()).toEqual(['1 hour', '2 hours', '0.5 hours', '0 operations', '2 × turno']);
  });

  it('lists only the eligible agents and explains every reason of the others under «No elegibles» (CN-62/63)', () => {
    renderPanel({
      optionsState: {
        ...OPTIONS_STATE_SUCCESS,
        data: {
          ...PLANNING_OPTIONS,
          agents: [
            PLANNING_OPTIONS.agents[0],
            {
              ...PLANNING_OPTIONS.agents[1],
              eligibilityReasons: [
                'shift_not_compatible',
                'operational_position_unavailable',
                'assignment_conflict',
                'approved_absence',
                'mentor_required',
              ],
            },
          ],
        },
      },
    });

    expect(screen.getByRole('radio', { name: /Riley Ramp/ })).toBeEnabled();
    expect(screen.queryByRole('radio', { name: /Morgan Ramp/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(1);
    // Counted once, under its first reason in the policy's order.
    expect(screen.getByTestId('occ-eligibility-summary')).toHaveTextContent(
      '1 elegible · 1 no elegible: 1 sin cuenta móvil o alcance para esta escala');
    expect(screen.getByText('No elegibles (1)').closest('details')).not.toHaveAttribute('open');
    const morgan = screen.getByTestId('occ-ineligible-agent');
    expect(within(morgan).getAllByRole('listitem').map(item => item.textContent)).toEqual([
      'Sin posición operativa compatible',
      'Turno no compatible',
      'Ausencia aprobada para la fecha',
      // 3-D: a junior without a mentor never works alone; the conflict is the fourth simultaneous operation.
      'Menos de 3 meses: necesita un mentor en su cobertura',
      'Ya tiene 3 operaciones simultáneas',
    ]);
    // With other reasons the shift alone does not make them eligible: no «Programar turno».
    expect(within(morgan).queryByRole('button', { name: /Programar turno/ })).not.toBeInTheDocument();
    expect(within(morgan).getByText(/Gestión Humana debe revisar su cuenta móvil/)).toBeInTheDocument();
    expect(within(morgan).getByText(/Gestión Humana tiene una ausencia aprobada/)).toBeInTheDocument();
    // 10-dic: it opens the coverage of the flight's day with the trainee chosen (this flight has no stand yet).
    expect(within(morgan).getByRole('link', { name: 'Asignar mentor en Cobertura de posiciones' }))
      .toHaveAttribute('href', '/admin-occ/position-coverage?date=2026-08-19&agent=agent-2');
    expect(within(morgan).getByText(/Espere a que termine una de sus operaciones/)).toBeInTheDocument();
  });

  it('opens Cobertura de posiciones on the flight\'s day and terminal with the trainee chosen (10-dic)', () => {
    const stand = { id: 'stand-1', code: 'A01', terminal: { id: 'terminal-a', code: 'A', name: 'Terminal A' } };
    renderPanel({
      optionsState: {
        ...OPTIONS_STATE_SUCCESS,
        data: {
          ...PLANNING_OPTIONS,
          turnaround: { ...PLANNING_OPTIONS.turnaround, operationDate: '2026-12-10', stand },
          agents: [PLANNING_OPTIONS.agents[0], { ...PLANNING_OPTIONS.agents[1], eligibilityReasons: ['mentor_required'] }],
        },
      },
    });

    expect(within(screen.getByTestId('occ-ineligible-agent'))
      .getByRole('link', { name: 'Asignar mentor en Cobertura de posiciones' }))
      .toHaveAttribute('href', '/admin-occ/position-coverage?date=2026-12-10&terminal=A&agent=agent-2');
  });

  it('counts each agent once under its main reason, groups the qualifications and names missing permits (CN-62/63)', () => {
    const agent = (id, eligibilityReasons, extra = {}) => ({
      id, displayName: `Agente ${id}`, employeeNumber: `DEV-${id}`, eligible: false, eligibilityReasons, ...extra });
    renderPanel({
      optionsState: {
        ...OPTIONS_STATE_SUCCESS,
        data: {
          ...PLANNING_OPTIONS,
          agents: [
            PLANNING_OPTIONS.agents[0],
            agent('a', ['shift_not_compatible', 'qualification_not_current']),
            agent('b', ['airport_id_not_current']),
            agent('c', ['required_permit_missing'], { missingPermits: ['Carnet de zona restringida'] }),
            agent('d', ['shift_not_compatible']),
            agent('e', ['agent_inactive']),
            agent('f', ['agent_inactive', 'approved_absence']),
          ],
        },
      },
    });

    expect(screen.getByTestId('occ-eligibility-summary')).toHaveTextContent(
      '1 elegible · 6 no elegibles: 2 inactivos, 3 sin habilitación vigente, 1 sin turno compatible');
    expect(screen.getByText('No elegibles (6)')).toBeInTheDocument();
    expect(screen.getByText('Le falta: Carnet de zona restringida')).toBeInTheDocument();
    const [first] = screen.getAllByTestId('occ-ineligible-agent');
    expect(within(first).getAllByRole('listitem').map(item => item.textContent))
      .toEqual(['Habilitación no vigente', 'Turno no compatible']);
  });

  it('offers «Programar turno» for an agent whose only reason is the shift (CN-62/63)', async () => {
    const onScheduleShift = vi.fn();
    renderPanel({ onScheduleShift });

    await userEvent.click(screen.getByText('No elegibles (1)'));
    await userEvent.click(screen.getByRole('button', { name: 'Programar turno · Morgan Ramp' }));

    expect(onScheduleShift).toHaveBeenCalledWith('agent-2');
  });

  it('leaves out «Programar turno» when the shift form cannot show (CN-62/63)', () => {
    renderPanel();

    expect(screen.queryByRole('button', { name: /Programar turno/ })).not.toBeInTheDocument();
  });

  it('requires an explicit agent selection before sending one assignment', async () => {
    const { props } = renderPanel();
    const submit = screen.getByRole('button', { name: 'Asignar operación' });

    expect(submit).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: /Riley Ramp/ }));
    expect(submit).toBeEnabled();
    await userEvent.click(submit);

    expect(props.onAssign).toHaveBeenCalledTimes(1);
    expect(props.onAssign).toHaveBeenCalledWith('agent-1');
  });

  it.each([
    ['missing contract', { contract: null }, 'necesita un contrato aplicable'],
    ['missing services', { services: [] }, 'no contiene servicios operativos'],
    ['no eligible agents', { agents: PLANNING_OPTIONS.agents.map(agent => ({ ...agent, eligible: false })) }, 'Ningún agente es elegible para esta operación. Abra «No elegibles»'],
    ['no candidate agents', { agents: [] }, 'No hay agentes elegibles'],
  ])('blocks assignment for %s', (_label, dataOverride, expectedMessage) => {
    const { props } = renderPanel({
      optionsState: {
        ...OPTIONS_STATE_SUCCESS,
        data: { ...PLANNING_OPTIONS, ...dataOverride },
      },
    });

    expect(screen.getByRole('status')).toHaveTextContent(expectedMessage);
    expect(screen.getByRole('button', { name: 'Asignar operación' })).toBeDisabled();
    expect(props.onAssign).not.toHaveBeenCalled();
  });

  it('blocks assignment when the operation is already assigned or the ETag is unavailable', () => {
    const { rerender } = render(
      <OccAssignmentPanel
        optionsState={OPTIONS_STATE_SUCCESS}
        assignmentState={IDLE_ASSIGNMENT}
        assignable={false}
        onAssign={() => {}}
        onRetryOptions={() => {}}
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent('ya tiene un agente activo');

    rerender(
      <OccAssignmentPanel
        optionsState={{ ...OPTIONS_STATE_SUCCESS, etag: null }}
        assignmentState={IDLE_ASSIGNMENT}
        onAssign={() => {}}
        onRetryOptions={() => {}}
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent('versión operativa no está disponible');
  });

  it('locks the manifest while a command is in flight', () => {
    renderPanel({ assignmentState: { ...IDLE_ASSIGNMENT, status: 'submitting' } });

    expect(screen.getByRole('form')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('radio', { name: /Riley Ramp/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Asignando operación…' })).toBeDisabled();
  });

  it('renders only the sanitized assignment failure', () => {
    renderPanel({
      assignmentState: {
        ...IDLE_ASSIGNMENT,
        status: 'error',
        reason: 'stale',
        refreshRequired: true,
        error: new Error('Las opciones de asignación cambiaron. Revise la versión actual.'),
      },
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Las opciones de asignación cambiaron');
  });

  it('gives the reference support looks up after a server failure, and never a text that is not one (10-dic)', () => {
    const failed = traceId => Object.assign(new Error('No fue posible confirmar la asignación.'), { status: 500, traceId });
    const { props, rerender } = renderPanel({
      assignmentState: { ...IDLE_ASSIGNMENT, status: 'error', reason: 'unknown-outcome', error: failed('00-4bf92f35-01') },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('No fue posible confirmar la asignación. Referencia para soporte: '
      + '00-4bf92f35-01.');
    rerender(<OccAssignmentPanel {...props}
      assignmentState={{ ...IDLE_ASSIGNMENT, status: 'error', reason: 'unknown-outcome', error: failed('at Elevant.Api <b>') }} />);
    expect(screen.getByRole('alert')).not.toHaveTextContent('Referencia');
    rerender(<OccAssignmentPanel {...props} assignmentState={IDLE_ASSIGNMENT} optionsState={{ status: 'error', data: null,
      etag: null, error: failed('00-4bf92f35-02'), reason: 'request-failed', recoverable: true }} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Referencia para soporte: 00-4bf92f35-02.');
  });

  it('renders option loading and recoverable failure states', async () => {
    const { props, rerender } = renderPanel({
      optionsState: {
        status: 'loading',
        data: null,
        etag: null,
        error: null,
        reason: null,
        recoverable: false,
      },
    });
    expect(screen.getByRole('status')).toHaveTextContent('Consultando contrato y elegibilidad');

    rerender(
      <OccAssignmentPanel
        optionsState={{
          status: 'error',
          data: null,
          etag: null,
          error: new Error('safe conflict'),
          reason: 'options-conflict',
          recoverable: true,
        }}
        assignmentState={IDLE_ASSIGNMENT}
        onAssign={props.onAssign}
        onRetryOptions={props.onRetryOptions}
      />
    );
    expect(screen.getByRole('alert')).toHaveTextContent('La operación cambió o no tiene una versión asignable');
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(props.onRetryOptions).toHaveBeenCalledTimes(1);
  });
});