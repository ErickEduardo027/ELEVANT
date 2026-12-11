import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import QualificationRecordForm, { qualificationFailureMessage } from './QualificationRecordForm';
import { installFormValidation } from '../../../components/formValidation';
import { getRampProfiles } from '../../../services/commercialGovernanceApi';
import { getHumanResourcesQualificationEquipmentTypes, getHumanResourcesQualifications,
  recordHumanResourcesQualification } from '../../../services/humanResourcesQualificationsReadService';

vi.mock('../../../services/commercialGovernanceApi', () => ({ getRampProfiles: vi.fn() }));
vi.mock('../../../services/humanResourcesQualificationsReadService', () => ({
  getHumanResourcesQualificationEquipmentTypes: vi.fn(),
  getHumanResourcesQualifications: vi.fn(),
  recordHumanResourcesQualification: vi.fn(),
}));

const agentId = '50000000-0000-7000-8000-000000000001';
const equipmentId = '20000000-0000-7000-8000-000000000007';
const currentId = '50000000-0000-7000-8000-000000000002';
const current = { id: currentId, rampProfileId: agentId, equipmentTypeId: equipmentId,
  agentName: 'Riley Ramp', equipmentName: 'Unidad generadora de energía (GPU)', cycleNumber: 1 };

function catalogs(extra = []) {
  getRampProfiles.mockResolvedValue({ profiles: [{ id: agentId, firstName: 'Riley',
    lastName: 'Ramp', employeeNumber: 'DEV-RA-001', isActive: true }, ...extra], availableStations: [] });
  getHumanResourcesQualificationEquipmentTypes.mockResolvedValue([
    { id: equipmentId, code: 'GPU', name: 'Unidad generadora de energía (GPU)' },
  ]);
}

async function fillDatesAndIssuer(user) {
  await user.type(screen.getByLabelText('Fecha de formación'), '2026-01-02');
  await user.type(screen.getByLabelText('Fecha de obtención'), '2026-01-03');
  await user.type(screen.getByLabelText('Fecha de vencimiento'), '2099-12-31');
  await user.type(screen.getByLabelText('Entidad certificadora'), 'Synthetic Training Center');
  await user.type(screen.getByLabelText('Instructor'), 'Development Instructor');
}

afterEach(() => { cleanup(); vi.resetAllMocks(); });

// The agent field (10-dic): an exact Combobox found by name or by employee number.
const agentField = () => screen.findByRole('combobox', { name: 'Agente de rampa' });

it('records the first real cycle only after an exact empty lookup', async () => {
  catalogs();
  getHumanResourcesQualifications.mockResolvedValue({ page: 1, limit: 1,
    hasMore: false, qualifications: [] });
  recordHumanResourcesQualification.mockImplementation(async id => ({ id, cycleNumber: 1 }));
  const onRecorded = vi.fn();
  const user = userEvent.setup();
  render(<QualificationRecordForm onRecorded={onRecorded} onClose={vi.fn()} onDenied={vi.fn()} />);
  // The employee number finds the agent; Enter takes the only match.
  await user.type(await agentField(), 'DEV-RA-001');
  await user.keyboard('{Enter}');
  expect(await agentField()).toHaveValue('Riley Ramp');
  await user.selectOptions(screen.getByLabelText('Equipo'), equipmentId);
  expect(await screen.findByText(/Primer ciclo para este agente y equipo/)).toBeInTheDocument();
  await fillDatesAndIssuer(user);
  await user.click(screen.getByRole('button', { name: 'Registrar habilitación' }));
  await waitFor(() => expect(recordHumanResourcesQualification).toHaveBeenCalledTimes(1));
  const [id, request] = recordHumanResourcesQualification.mock.calls[0];
  expect(id).toMatch(/^[0-9a-f-]{36}$/i);
  expect(request).toMatchObject({ rampProfileId: agentId, equipmentTypeId: equipmentId,
    expectedCurrentId: null, obtainedOn: '2026-01-03' });
  expect(getHumanResourcesQualifications).toHaveBeenCalledWith({ page: 1, limit: 1,
    rampProfileId: agentId, equipmentTypeId: equipmentId },
  expect.objectContaining({ signal: expect.any(AbortSignal) }));
  await waitFor(() => expect(onRecorded).toHaveBeenCalledWith({ id, cycleNumber: 1 }));
});

it('bounds each date by the obtención and says the rule next to the field', async () => {
  catalogs();
  getHumanResourcesQualifications.mockResolvedValue({ page: 1, limit: 1, hasMore: false, qualifications: [current] });
  const uninstall = installFormValidation(document);
  try {
    const user = userEvent.setup();
    render(<QualificationRecordForm initialQualification={current} onRecorded={vi.fn()} onClose={vi.fn()} onDenied={vi.fn()} />);
    expect(await screen.findByText(/Renovará el ciclo 1/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Fecha de obtención/), '2026-01-03');
    expect(screen.getByLabelText(/^Fecha de formación/)).toHaveAttribute('max', '2026-01-03');
    expect(screen.getByLabelText(/^Fecha de vencimiento/)).toHaveAttribute('min', '2026-01-03');
    await user.type(screen.getByLabelText(/^Fecha de formación/), '2026-01-04');
    await user.type(screen.getByLabelText(/^Fecha de vencimiento/), '2026-01-02');
    await user.type(screen.getByLabelText(/^Entidad certificadora/), 'Synthetic Training Center');
    await user.type(screen.getByLabelText(/^Instructor/), 'Development Instructor');
    await user.click(screen.getByRole('button', { name: 'Guardar renovación' }));
    expect(recordHumanResourcesQualification).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Fecha de formación/)).toHaveAccessibleDescription(
      'La formación debe ser igual o anterior a la obtención (03/01/2026).');
    expect(screen.getByLabelText(/^Fecha de vencimiento/)).toHaveAccessibleDescription(
      'El vencimiento debe ser igual o posterior a la obtención (03/01/2026).');
    // The server accepts the same day: equal dates are valid.
    await user.clear(screen.getByLabelText(/^Fecha de vencimiento/));
    await user.type(screen.getByLabelText(/^Fecha de vencimiento/), '2026-01-03');
    expect(screen.getByLabelText(/^Fecha de vencimiento/)).toBeValid();
  } finally { uninstall(); }
});

it('explains a refused record by its status instead of one generic sentence', () => {
  expect(qualificationFailureMessage({ status: 404 })).toMatch(/agente o el equipo ya no existe/);
  expect(qualificationFailureMessage({ status: 400 })).toMatch(/formación ≤ obtención ≤ vencimiento/);
});

it('renews the observed cycle and reuses its UUID after an uncertain response', async () => {
  catalogs();
  getHumanResourcesQualifications.mockResolvedValue({ page: 1, limit: 1,
    hasMore: false, qualifications: [current] });
  recordHumanResourcesQualification.mockRejectedValueOnce(new TypeError('network')).mockImplementation(
    async id => ({ id, cycleNumber: 2 }));
  const user = userEvent.setup();
  render(<QualificationRecordForm initialQualification={current}
    onRecorded={vi.fn()} onClose={vi.fn()} onDenied={vi.fn()} />);
  expect(await screen.findByText(/Renovará el ciclo 1/)).toBeInTheDocument();
  await fillDatesAndIssuer(user);
  await user.click(screen.getByRole('button', { name: 'Guardar renovación' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/No pudimos confirmar/);
  await user.click(screen.getByRole('button', { name: 'Reintentar el mismo registro' }));
  await waitFor(() => expect(recordHumanResourcesQualification).toHaveBeenCalledTimes(2));
  expect(recordHumanResourcesQualification.mock.calls[1][0])
    .toBe(recordHumanResourcesQualification.mock.calls[0][0]);
  expect(recordHumanResourcesQualification.mock.calls[1][1])
    .toMatchObject({ expectedCurrentId: currentId });
});
it('takes only an agent of the list, by name, and registers nothing while none is chosen', async () => {
  catalogs();
  getHumanResourcesQualifications.mockResolvedValue({ page: 1, limit: 1, hasMore: false, qualifications: [] });
  const user = userEvent.setup();
  render(<><QualificationRecordForm onRecorded={vi.fn()} onClose={vi.fn()} onDenied={vi.fn()} />
    <button type="button">Fuera</button></>);
  const field = await agentField();
  // Required, as the select it replaced was, with no asterisk that its neighbours lack; the button says what it waits for.
  expect(field).toHaveAttribute('aria-required', 'true');
  expect(screen.queryByText('*')).not.toBeInTheDocument();
  const submit = screen.getByRole('button', { name: 'Registrar habilitación' });
  expect(submit).toHaveAccessibleDescription(/Elige un agente de la lista\.\s*Elige el equipo\./);
  await user.selectOptions(screen.getByLabelText('Equipo'), equipmentId);
  await fillDatesAndIssuer(user);
  // A name that is no agent's stays in the field with its problem: no agent is chosen and nothing can be registered.
  await user.type(field, 'Riley Rampa');
  await user.click(screen.getByRole('button', { name: 'Fuera' }));
  expect(field).toHaveValue('Riley Rampa');
  expect(field).toHaveAccessibleDescription('Elige una opción de la lista.');
  expect(submit).toBeDisabled();
  expect(submit).toHaveAccessibleDescription('Elige un agente de la lista.');
  expect(getHumanResourcesQualifications).not.toHaveBeenCalled();
  // The exact name, typed and left with Tab, is the agent.
  await user.clear(field);
  await user.type(field, 'riley ramp');
  await user.tab();
  expect(field).toHaveValue('Riley Ramp');
  expect(await screen.findByText(/Primer ciclo para este agente y equipo/)).toBeInTheDocument();
  expect(submit).toBeEnabled();
  expect(submit).not.toHaveAttribute('aria-describedby');
  expect(recordHumanResourcesQualification).not.toHaveBeenCalled();
});

it('shows the inactive agent of a renewed qualification as one it cannot take, with the reason', async () => {
  const inactiveId = '50000000-0000-7000-8000-000000000077';
  catalogs([{ id: inactiveId, firstName: 'Inés', lastName: 'Baja', employeeNumber: 'DEV-RA-077', isActive: false }]);
  getHumanResourcesQualifications.mockResolvedValue({ page: 1, limit: 1, hasMore: false,
    qualifications: [{ ...current, rampProfileId: inactiveId, agentName: 'Inés Baja' }] });
  const user = userEvent.setup();
  render(<QualificationRecordForm initialQualification={{ ...current, rampProfileId: inactiveId, agentName: 'Inés Baja' }}
    onRecorded={vi.fn()} onClose={vi.fn()} onDenied={vi.fn()} />);
  const field = await agentField();
  expect(field).toHaveValue('Inés Baja');
  expect(field).toHaveAccessibleDescription('El perfil de rampa de Inés Baja está inactivo: elige otro agente.');
  expect(await screen.findByText(/Renovará el ciclo 1/)).toBeInTheDocument();
  await fillDatesAndIssuer(user);
  expect(screen.getByRole('button', { name: 'Guardar renovación' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Guardar renovación' }))
    .toHaveAccessibleDescription('Elige un agente activo de la lista.');
  await user.click(field);
  expect(within(screen.getByRole('listbox', { name: 'Agente de rampa' })).getByRole('option', { name: /Inés Baja/ }))
    .toHaveAttribute('aria-disabled', 'true');
  expect(screen.getByRole('tooltip')).toHaveTextContent('Su perfil de rampa está inactivo: no admite registros nuevos.');
  expect(recordHumanResourcesQualification).not.toHaveBeenCalled();
});
