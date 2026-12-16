import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PermitRecordForm, { permitFailureMessage, permitNumberProblem } from './PermitRecordForm';
import { installFormValidation } from '../../../components/formValidation';
import { getRampProfiles } from '../../../services/commercialGovernanceApi';
import { getHumanResourcesPermits, recordHumanResourcesPermit } from
  '../../../services/humanResourcesPermitsReadService';

vi.mock('../../../services/commercialGovernanceApi', () => ({ getRampProfiles: vi.fn() }));
vi.mock('../../../services/humanResourcesPermitsReadService', () => ({
  getHumanResourcesPermits: vi.fn(), recordHumanResourcesPermit: vi.fn(),
}));

const agentId = '50000000-0000-7000-8000-000000000001';
const currentId = '50000000-0000-7000-8000-000000000003';
const current = { id: currentId, rampProfileId: agentId, documentType: 'AirportId',
  agentName: 'Riley Ramp', cycleNumber: 1 };

function catalog(extra = []) {
  getRampProfiles.mockResolvedValue({ profiles: [{ id: agentId, firstName: 'Riley',
    lastName: 'Ramp', employeeNumber: 'DEV-RA-001', isActive: true }, ...extra] });
}

// The agent field (10-dic): an exact Combobox found by name or by employee number.
const agentField = () => screen.findByRole('combobox', { name: 'Agente de rampa' });
const agentOptions = () => within(screen.getByRole('listbox', { name: 'Agente de rampa' })).getAllByRole('option')
  .map(option => option.textContent);
// What a disabled button says it waits for (DisabledReason, linked with aria-describedby): one line or a list.
function reasonsOf(button) {
  const id = button.getAttribute('aria-describedby');
  const element = id ? document.getElementById(id) : null;
  if (!element) return [];
  return element.tagName === 'UL' ? [...element.querySelectorAll('li')].map(item => item.textContent) : [element.textContent];
}

async function fillPermit(user) {
  await user.type(screen.getByLabelText('Número de documento'), 'DEV-AIRPORT-NEW');
  await user.type(screen.getByLabelText('Fecha de emisión'), '2026-02-01');
  await user.type(screen.getByLabelText('Fecha de vencimiento'), '2099-12-31');
}

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('records a first permit only after the exact agent and type lookup is empty', async () => {
  catalog();
  getHumanResourcesPermits.mockResolvedValue({ page: 1, limit: 1, hasMore: false, permits: [] });
  recordHumanResourcesPermit.mockImplementation(async id => ({ id, cycleNumber: 1 }));
  const user = userEvent.setup();
  const onRecorded = vi.fn();
  render(<PermitRecordForm onRecorded={onRecorded} onClose={vi.fn()} onDenied={vi.fn()} />);
  await user.type(await agentField(), 'Riley');
  await user.keyboard('{Enter}');
  await user.selectOptions(screen.getByLabelText('Tipo de documento'), 'AirportId');
  expect(await screen.findByText(/Primer ciclo para este agente y documento/)).toBeInTheDocument();
  await fillPermit(user);
  await user.click(screen.getByRole('button', { name: 'Registrar permiso' }));
  await waitFor(() => expect(recordHumanResourcesPermit).toHaveBeenCalledTimes(1));
  const [id, request] = recordHumanResourcesPermit.mock.calls[0];
  expect(id).toMatch(/^[0-9a-f-]{36}$/i);
  expect(request).toMatchObject({ rampProfileId: agentId, documentType: 'AirportId',
    expectedCurrentId: null, documentNumber: 'DEV-AIRPORT-NEW' });
  expect(getHumanResourcesPermits).toHaveBeenCalledWith({ page: 1, limit: 1,
    rampProfileId: agentId, documentType: 'AirportId' },
  expect.objectContaining({ signal: expect.any(AbortSignal) }));
  await waitFor(() => expect(onRecorded).toHaveBeenCalledWith({ id, cycleNumber: 1 }));
});

it('keeps the expiry on or after the issue next to its field and accepts the same day', async () => {
  catalog();
  getHumanResourcesPermits.mockResolvedValue({ page: 1, limit: 1, hasMore: false, permits: [current] });
  const uninstall = installFormValidation(document);
  try {
    const user = userEvent.setup();
    render(<PermitRecordForm initialPermit={current} onRecorded={vi.fn()} onClose={vi.fn()} onDenied={vi.fn()} />);
    expect(await screen.findByText(/Renovará el ciclo 1/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Número de documento/), '  A  ');
    await user.type(screen.getByLabelText(/^Fecha de emisión/), '2026-02-01');
    expect(screen.getByLabelText(/^Fecha de vencimiento/)).toHaveAttribute('min', '2026-02-01');
    await user.type(screen.getByLabelText(/^Fecha de vencimiento/), '2026-01-31');
    await user.click(screen.getByRole('button', { name: 'Guardar renovación' }));
    expect(recordHumanResourcesPermit).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Fecha de vencimiento/)).toHaveAccessibleDescription(
      'El vencimiento debe ser igual o posterior a la emisión (01/02/2026).');
    // The number counts without its outer spaces, like the server (2 to 64).
    expect(screen.getByLabelText(/^Número de documento/)).toHaveAccessibleDescription(
      'Escribe al menos 2 caracteres sin contar los espacios de los extremos (ahora tiene 1).');
    await user.clear(screen.getByLabelText(/^Fecha de vencimiento/));
    await user.type(screen.getByLabelText(/^Fecha de vencimiento/), '2026-02-01');
    expect(screen.getByLabelText(/^Fecha de vencimiento/)).toBeValid();
  } finally { uninstall(); }
});

it('explains a refused permit by its status and says «igual o posterior»', () => {
  expect(permitFailureMessage({ status: 404 })).toMatch(/agente ya no existe/);
  expect(permitFailureMessage({ status: 400 })).toMatch(/vencimiento igual o posterior/);
});

it('renews the observed permit and retries an uncertain response with the same UUID', async () => {
  catalog();
  getHumanResourcesPermits.mockResolvedValue({ page: 1, limit: 1,
    hasMore: false, permits: [current] });
  recordHumanResourcesPermit.mockRejectedValueOnce(new TypeError('network'))
    .mockImplementation(async id => ({ id, cycleNumber: 2 }));
  const user = userEvent.setup();
  render(<PermitRecordForm initialPermit={current} onRecorded={vi.fn()}
    onClose={vi.fn()} onDenied={vi.fn()} />);
  expect(await screen.findByText(/Renovará el ciclo 1/)).toBeInTheDocument();
  await fillPermit(user);
  await user.click(screen.getByRole('button', { name: 'Guardar renovación' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/No pudimos confirmar/);
  await user.click(screen.getByRole('button', { name: 'Reintentar el mismo registro' }));
  await waitFor(() => expect(recordHumanResourcesPermit).toHaveBeenCalledTimes(2));
  expect(recordHumanResourcesPermit.mock.calls[1]).toEqual(recordHumanResourcesPermit.mock.calls[0]);
  expect(recordHumanResourcesPermit.mock.calls[1][1].expectedCurrentId).toBe(currentId);
});

it('re-reads the exact pair after 409 before allowing another intent', async () => {
  catalog();
  const nextCurrent = { ...current, id: '50000000-0000-7000-8000-000000000044', cycleNumber: 2 };
  let resolveRecheck;
  getHumanResourcesPermits.mockResolvedValueOnce({ page: 1, limit: 1,
    hasMore: false, permits: [current] })
    .mockImplementationOnce(() => new Promise(resolve => { resolveRecheck = resolve; }));
  recordHumanResourcesPermit.mockRejectedValueOnce({ status: 409 })
    .mockImplementation(async id => ({ id, cycleNumber: 3 }));
  const user = userEvent.setup();
  render(<PermitRecordForm initialPermit={current} onRecorded={vi.fn()}
    onClose={vi.fn()} onDenied={vi.fn()} />);
  expect(await screen.findByText(/Renovará el ciclo 1/)).toBeInTheDocument();
  await fillPermit(user);
  await user.click(screen.getByRole('button', { name: 'Guardar renovación' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/ciclo cambió/);
  expect(screen.getByRole('button', { name: 'Registrar permiso' })).toBeDisabled();
  resolveRecheck({ page: 1, limit: 1, hasMore: false, permits: [nextCurrent] });
  expect(await screen.findByText(/Renovará el ciclo 2/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Guardar renovación' }));
  await waitFor(() => expect(recordHumanResourcesPermit).toHaveBeenCalledTimes(2));
  expect(recordHumanResourcesPermit.mock.calls[1][0]).not.toBe(recordHumanResourcesPermit.mock.calls[0][0]);
  expect(recordHumanResourcesPermit.mock.calls[1][1].expectedCurrentId).toBe(nextCurrent.id);
});

it('closes access on a denied exact lookup without sending a write', async () => {
  catalog();
  getHumanResourcesPermits.mockRejectedValue({ status: 403 });
  const onDenied = vi.fn();
  render(<PermitRecordForm initialPermit={current} onRecorded={vi.fn()}
    onClose={vi.fn()} onDenied={onDenied} />);
  await waitFor(() => expect(onDenied).toHaveBeenCalledWith(403));
  expect(recordHumanResourcesPermit).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Registrar permiso' })).toBeDisabled();
});
it('finds the agent by name or by employee number and takes only an agent of the list', async () => {
  catalog([{ id: '50000000-0000-7000-8000-000000000009', firstName: 'Ana', lastName: 'Núñez',
    employeeNumber: 'DEV-RA-002', isActive: true }]);
  getHumanResourcesPermits.mockResolvedValue({ page: 1, limit: 1, hasMore: false, permits: [] });
  const user = userEvent.setup();
  render(<PermitRecordForm onRecorded={vi.fn()} onClose={vi.fn()} onDenied={vi.fn()} />);
  const field = await agentField();
  expect(field).toHaveAttribute('placeholder', 'Busca por nombre o número de empleado');
  await user.selectOptions(screen.getByLabelText('Tipo de documento'), 'AirportId');
  // The name finds the agent, without accents; the number too. The old select began with the number only.
  await user.type(field, 'nunez');
  expect(agentOptions()).toEqual(['Ana Núñez DEV-RA-002']);
  await user.clear(field);
  await user.type(field, 'dev-ra-001');
  expect(agentOptions()).toEqual(['Riley Ramp DEV-RA-001']);
  await user.keyboard('{Enter}');
  expect(field).toHaveValue('Riley Ramp');
  expect(await screen.findByText(/Primer ciclo para este agente y documento/)).toBeInTheDocument();
  await fillPermit(user);
  expect(screen.getByRole('button', { name: 'Registrar permiso' })).toBeEnabled();

  // A text that names no agent is no agent: the field says so, and nothing can be registered.
  await user.clear(field);
  await user.type(field, 'Riley Rampa');
  await user.tab();
  expect(field).toHaveAccessibleDescription('Elige una opción de la lista.');
  expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(screen.queryByText(/Primer ciclo/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Registrar permiso' })).toBeDisabled();
  await user.click(screen.getByLabelText('Número de documento'));
  await user.keyboard('{Enter}');
  expect(recordHumanResourcesPermit).not.toHaveBeenCalled();
});

it('says next to «Registrar permiso» what it waits for, also once an escaped text left the agent field blank', async () => {
  catalog();
  let answer;
  getHumanResourcesPermits.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
  const user = userEvent.setup();
  render(<PermitRecordForm onRecorded={vi.fn()} onClose={vi.fn()} onDenied={vi.fn()} />);
  const field = await agentField();
  // Required, as the select it replaced was: a screen reader says so, with no asterisk that its neighbours lack.
  expect(field).toHaveAttribute('aria-required', 'true');
  expect(screen.queryByText('*')).not.toBeInTheDocument();
  const submit = screen.getByRole('button', { name: 'Registrar permiso' });
  expect(submit).toBeDisabled();
  expect(reasonsOf(submit)).toEqual(['Elige un agente de la lista.', 'Elige el tipo de documento.']);
  await user.selectOptions(screen.getByLabelText('Tipo de documento'), 'AirportId');
  expect(reasonsOf(submit)).toEqual(['Elige un agente de la lista.']);

  // A name that is nobody's, left with Tab; then the list opened again and closed with Esc. The field is blank and
  // says nothing more, and the button still says what is missing.
  await user.type(field, 'Riley Rampa');
  await user.tab();
  expect(field).toHaveAccessibleDescription('Elige una opción de la lista.');
  await user.click(field);
  await user.keyboard('{Escape}');
  expect(field).toHaveValue('');
  expect(field).not.toHaveAttribute('aria-invalid');
  expect(submit).toBeDisabled();
  expect(submit).toHaveAccessibleDescription('Elige un agente de la lista.');

  // With the agent chosen it waits for the current cycle, and says so; then nothing is missing.
  await user.type(field, 'Riley Ramp');
  await user.tab();
  expect(reasonsOf(submit)).toEqual(['Consultando el ciclo actual…']);
  answer({ page: 1, limit: 1, hasMore: false, permits: [] });
  expect(await screen.findByText(/Primer ciclo para este agente y documento/)).toBeInTheDocument();
  expect(submit).toBeEnabled();
  expect(submit).not.toHaveAttribute('aria-describedby');
  expect(recordHumanResourcesPermit).not.toHaveBeenCalled();
});

it('shows the inactive agent of a renewed permit, explains why it cannot be chosen, and waits for another', async () => {
  const inactiveId = '50000000-0000-7000-8000-000000000077';
  catalog([{ id: inactiveId, firstName: 'Inés', lastName: 'Baja', employeeNumber: 'DEV-RA-077', isActive: false }]);
  getHumanResourcesPermits.mockResolvedValue({ page: 1, limit: 1, hasMore: false,
    permits: [{ ...current, id: '50000000-0000-7000-8000-000000000078', rampProfileId: inactiveId, agentName: 'Inés Baja' }] });
  const user = userEvent.setup();
  render(<PermitRecordForm initialPermit={{ ...current, rampProfileId: inactiveId, agentName: 'Inés Baja' }}
    onRecorded={vi.fn()} onClose={vi.fn()} onDenied={vi.fn()} />);
  const field = await agentField();
  // The field shows who the record is of, never an empty field, and says what to do before the server refuses it.
  expect(field).toHaveValue('Inés Baja');
  expect(field).toHaveAccessibleDescription('El perfil de rampa de Inés Baja está inactivo: elige otro agente.');
  expect(await screen.findByText(/Renovará el ciclo 1/)).toBeInTheDocument();
  await fillPermit(user);
  expect(screen.getByRole('button', { name: 'Guardar renovación' })).toBeDisabled();
  await user.click(field);
  const listbox = screen.getByRole('listbox', { name: 'Agente de rampa' });
  expect(within(listbox).getByRole('option', { name: /Inés Baja/ })).toHaveAccessibleName(
    'Inés Baja DEV-RA-077, no se puede elegir: Su perfil de rampa está inactivo: no admite registros nuevos.');
  expect(screen.getByRole('tooltip')).toHaveTextContent('Su perfil de rampa está inactivo: no admite registros nuevos.');
  await user.click(within(listbox).getByRole('option', { name: /Riley Ramp/ }));
  expect(field).toHaveValue('Riley Ramp');
  expect(field).not.toHaveAccessibleDescription(/ya no está activo/);
  expect(recordHumanResourcesPermit).not.toHaveBeenCalled();
});

it('takes a document number of letters, digits and its separators only (hallazgo 1)', () => {
  for (const number of ['IDAC-2026-0145', 'LIC 2024/001', 'CESAC.12', 'Ñ1']) expect(permitNumberProblem(number), number).toBe('');
  for (const number of ['#123', 'ABC_123', '-123', 'AB*1'])
    expect(permitNumberProblem(number), number).toBe('Usa letras, dígitos, guiones, barras o puntos, p. ej. IDAC-2026-0145.');
  expect(permitNumberProblem('A')).toMatch(/2/);
  expect(permitNumberProblem('')).toBe('');
});
