import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AvailabilityRequestForm from './AvailabilityRequestForm';
import { recordHumanResourcesAvailabilityRequest } from '../../../services/humanResourcesAvailabilityService';
import { getRampProfiles } from '../../../services/commercialGovernanceApi';

vi.mock('../../../services/humanResourcesAvailabilityService', () => ({ recordHumanResourcesAvailabilityRequest: vi.fn() }));
vi.mock('../../../services/commercialGovernanceApi', () => ({ getRampProfiles: vi.fn() }));

// The agent field of «Registrar solicitud» (10-dic): only an agent of the list, found by name or by employee number.
const riley = { id: '50000000-0000-7000-8000-000000000001', firstName: 'Riley', lastName: 'Ramp', employeeNumber: 'DEV-RA-001',
  isActive: true };
const ana = { id: '50000000-0000-7000-8000-000000000002', firstName: 'Ana', lastName: 'Núñez', employeeNumber: 'DEV-RA-002',
  isActive: true };
const gone = { id: '50000000-0000-7000-8000-000000000003', firstName: 'Inés', lastName: 'Baja', employeeNumber: 'DEV-RA-003',
  isActive: false };

afterEach(() => { cleanup(); vi.resetAllMocks(); });

function renderForm() {
  const props = { onClose: vi.fn(), onRecorded: vi.fn(), onConflict: vi.fn(), onDenied: vi.fn() };
  render(<><AvailabilityRequestForm initialDate="2026-10-05" {...props} /><button type="button">Fuera</button></>);
  return props;
}

const agentOptions = () => within(screen.getByRole('listbox', { name: 'Agente' })).getAllByRole('option')
  .map(option => option.textContent);
// The live region that announces the field's notices (useCombobox: present from the start, not role="status").
const notice = () => document.querySelector('[data-combobox-notice]');

it('finds an active agent by name or number, and lists only the active ones', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [riley, ana, gone] });
  const user = userEvent.setup();
  renderForm();
  const field = await screen.findByRole('combobox', { name: 'Agente' });
  expect(field).toHaveValue('');
  expect(field).toHaveAttribute('placeholder', 'Busca por nombre o número de empleado');
  await user.click(field);
  expect(agentOptions()).toEqual(['Ana Núñez DEV-RA-002', 'Riley Ramp DEV-RA-001']);
  await user.type(field, 'ana nunez');
  expect(agentOptions()).toEqual(['Ana Núñez DEV-RA-002']);
  await user.clear(field);
  await user.type(field, 'ra-001');
  expect(agentOptions()).toEqual(['Riley Ramp DEV-RA-001']);
  await user.keyboard('{Enter}');
  expect(field).toHaveValue('Riley Ramp');
});

it('registers nothing while no agent of the list is chosen, and sends the chosen one', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [riley, ana] });
  recordHumanResourcesAvailabilityRequest.mockImplementation(async id => ({ id, status: 'Pending' }));
  const user = userEvent.setup();
  const { onRecorded } = renderForm();
  const field = await screen.findByRole('combobox', { name: 'Agente' });
  // Required, as the select it replaced was, with no asterisk that its neighbours lack; the button says what it waits for.
  expect(field).toHaveAttribute('aria-required', 'true');
  expect(screen.queryByText('*')).not.toBeInTheDocument();
  const submit = screen.getByRole('button', { name: 'Registrar solicitud' });
  expect(submit).toHaveAccessibleDescription(/Elige un agente de la lista\.\s*Escribe el motivo\./);
  await user.type(screen.getByLabelText('Motivo'), 'Cita médica');
  expect(submit).toBeDisabled();
  expect(submit).toHaveAccessibleDescription('Elige un agente de la lista.');
  // Several agents match a partial name: Enter takes none of them and says how many match.
  await user.type(field, 'a');
  await user.keyboard('{Enter}');
  expect(field).toHaveAccessibleDescription('2 opciones coinciden con «a»: elige una de la lista.');
  // A text that names no agent stays with its problem when the field is left: still no agent, still nothing to send.
  await user.clear(field);
  await user.type(field, 'Riley Rampa');
  await user.click(screen.getByRole('button', { name: 'Fuera' }));
  expect(field).toHaveAccessibleDescription('Elige una opción de la lista.');
  expect(submit).toBeDisabled();
  expect(recordHumanResourcesAvailabilityRequest).not.toHaveBeenCalled();

  await user.clear(field);
  await user.type(field, 'Riley Ramp');
  await user.tab();
  expect(field).toHaveValue('Riley Ramp');
  expect(submit).toBeEnabled();
  expect(submit).not.toHaveAttribute('aria-describedby');
  await user.click(submit);
  await waitFor(() => expect(recordHumanResourcesAvailabilityRequest).toHaveBeenCalledWith(expect.any(String),
    { rampProfileId: riley.id, startsOn: '2026-10-05', endsOn: '2026-10-05', type: 'DayOff', reason: 'Cita médica' }));
  await waitFor(() => expect(onRecorded).toHaveBeenCalledTimes(1));
});

it('says when there is no active agent to choose', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [gone] });
  const user = userEvent.setup();
  renderForm();
  await user.click(await screen.findByRole('combobox', { name: 'Agente' }));
  expect(notice()).toHaveTextContent('No hay agentes de rampa activos.');
});
