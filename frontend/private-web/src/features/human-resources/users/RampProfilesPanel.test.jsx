import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RampProfilesPanel from './RampProfilesPanel';
import { rampProfilesPanelMessages } from './rampProfilesPanelMessages';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';
import { getRampProfiles, saveRampProfile, uploadCommercialMedia } from '../../../services/commercialGovernanceApi';

vi.mock('../../../services/commercialGovernanceApi', () => ({
  getRampProfiles: vi.fn(), saveRampProfile: vi.fn(), uploadCommercialMedia: vi.fn(),
}));
vi.mock('../../../services/accountChangeObserver', () => ({
  createPrivateWebAccountChangeObserver: () => ({ start: vi.fn().mockResolvedValue(undefined), stop: vi.fn().mockResolvedValue(undefined) }),
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); act(() => resetLanguageForTests('es')); });

const agent = { id: 'agent-1', firstName: 'Lucia', lastName: 'Ramos', employeeNumber: 'RA-2',
  category: 'Agente', hireDate: '2025-04-01', stations: [{ id: 'station-1', code: 'PUJ' }], terminals: [],
  isActive: true, hasAccount: true, accountStatus: 'Active' };

it('is a read-only directory for Human Resources', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [agent], availableStations: [] });
  render(<RampProfilesPanel />);
  await screen.findByText('Lucia Ramos');
  expect(screen.queryByRole('button', { name: /Editar/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Guardar perfil' })).not.toBeInTheDocument();
  expect(screen.queryByText(/Solicitar acceso móvil/)).not.toBeInTheDocument();
});

it('draws its lead after its heading and before the directory, inside the page (N37)', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [agent], availableStations: [] });
  render(<RampProfilesPanel lead={<section aria-label="¿Puede operar?"><h2>¿Puede operar?</h2></section>} />);
  await screen.findByText('Lucia Ramos');
  const heading = screen.getByRole('heading', { level: 1, name: 'Agentes de rampa' });
  const lead = screen.getByRole('region', { name: '¿Puede operar?' });
  const directory = screen.getByRole('heading', { level: 2, name: 'Personal registrado' });
  expect(heading.compareDocumentPosition(lead) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(lead.compareDocumentPosition(directory) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(heading.closest('header').parentElement).toContainElement(lead);
});

it('draws no lead unless it is given one (N37)', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [agent], availableStations: [] });
  const { container } = render(<RampProfilesPanel />);
  await screen.findByText('Lucia Ramos');
  // The heading, then the directory: nothing in between.
  expect(container.querySelector('header').nextElementSibling).toContainElement(
    screen.getByRole('heading', { level: 2, name: 'Personal registrado' }));
});

it('lets Operations limit terminals to chosen stations and only offer its own stations', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [agent], availableStations: [
    { id: 'station-1', code: 'PUJ', name: 'Punta Cana' },
    { id: 'station-2', code: 'MIA', name: 'Miami' },
    { id: 'station-3', code: 'SDQ', name: 'Santo Domingo' },
  ], availableTerminals: [
    { id: 'terminal-a', stationId: 'station-1', code: 'A', name: 'Terminal A' },
    { id: 'terminal-b', stationId: 'station-2', code: 'B', name: 'Terminal B' },
  ] });
  saveRampProfile.mockResolvedValue({ id: 'agent-1' });
  render(<RampProfilesPanel canEdit stationFilter={['station-1', 'station-2']} />);
  await screen.findByText('Lucia Ramos');
  await userEvent.click(screen.getByRole('button', { name: 'Editar perfil operativo' }));
  expect(screen.queryByRole('checkbox', { name: /SDQ/ })).not.toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: /Terminal A/ })).toBeInTheDocument();
  expect(screen.queryByRole('checkbox', { name: /Terminal B/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('checkbox', { name: /Terminal A/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  await waitFor(() => expect(saveRampProfile).toHaveBeenCalledWith('agent-1',
    expect.objectContaining({ terminalIds: ['terminal-a'], stationIds: ['station-1'] }), expect.stringMatching(/^[0-9a-f-]{36}$/)));
  expect(screen.getByRole('status')).toHaveTextContent('Perfil operativo guardado.');
});

const accountProfile = (id, firstName, hasAccount, accountStatus) => ({ id, firstName,
  lastName: 'Rampa', employeeNumber: id, category: 'Agente', hireDate: '2025-01-01',
  stations: [], terminals: [], isActive: true, hasAccount, accountStatus });
const accountProfiles = () => ({ profiles: [
  accountProfile('RA-1', 'Lucia', true, 'Active'),
  accountProfile('RA-2', 'Miguel', true, 'Disabled'),
  accountProfile('RA-3', 'Ana', false, null),
], availableStations: [], availableTerminals: [] });

it('labels the access account lifecycle without implying effective mobile access or naming IAM (N36)', async () => {
  getRampProfiles.mockResolvedValue(accountProfiles());
  render(<RampProfilesPanel />);
  await screen.findByText('Lucia Rampa');
  expect(screen.getByText(/Cuenta de acceso activa; acceso móvil según permisos/)).toBeInTheDocument();
  expect(screen.getByText(/Cuenta de acceso deshabilitada/)).toBeInTheDocument();
  expect(screen.getByText(/Sin cuenta móvil vinculada/)).toBeInTheDocument();
  expect(screen.queryByText(/\bIAM\b/)).not.toBeInTheDocument();
});

it('labels the access account lifecycle in English without naming IAM (N36)', async () => {
  getRampProfiles.mockResolvedValue(accountProfiles());
  act(() => resetLanguageForTests('en'));
  render(<LanguageScope><RampProfilesPanel /></LanguageScope>);
  await screen.findByText('Lucia Rampa');
  expect(screen.getByText(/Access account active; mobile access according to permissions/)).toBeInTheDocument();
  expect(screen.getByText(/Access account disabled/)).toBeInTheDocument();
  expect(screen.getByText(/No linked mobile account/)).toBeInTheDocument();
  expect(screen.queryByText(/\bIAM\b/)).not.toBeInTheDocument();
});

it('loads persisted terminal and supervisor and clears both on deactivation', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [
    { id: 'supervisor-1', firstName: 'Ana', lastName: 'Pérez', employeeNumber: 'RA-1',
      category: 'Supervisora', hireDate: '2025-01-01', stations: [], terminals: [],
      isActive: true, hasAccount: true, accountStatus: 'Active' },
    { id: 'agent-1', firstName: 'Lucia', lastName: 'Ramos', employeeNumber: 'RA-2',
      category: 'Agente', hireDate: '2025-04-01',
      stations: [{ id: 'station-1', code: 'PUJ' }],
      terminals: [{ id: 'terminal-a', stationId: 'station-1', code: 'A', name: 'Terminal A' }],
      supervisorProfileId: 'supervisor-1', isActive: true, hasAccount: true,
      accountStatus: 'Active' },
  ], availableStations: [{ id: 'station-1', code: 'PUJ', name: 'Punta Cana' }],
  availableTerminals: [{ id: 'terminal-a', stationId: 'station-1', code: 'A', name: 'Terminal A' }] });
  saveRampProfile.mockResolvedValue({ id: 'agent-1' });
  render(<RampProfilesPanel canEdit />);
  await screen.findByText('Lucia Ramos');
  await userEvent.click(within(screen.getByText('Lucia Ramos').closest('li')).getByRole('button', { name: 'Editar perfil operativo' }));
  expect(screen.getByRole('checkbox', { name: /Terminal A/ })).toBeChecked();
  // The supervisor field (10-dic) shows the supervisor's name; «Sin supervisor» is an option of its list.
  expect(screen.getByRole('combobox', { name: 'Supervisor' })).toHaveValue('Ana Pérez');
  await userEvent.click(screen.getByRole('checkbox', { name: 'Perfil activo' }));
  await userEvent.click(screen.getByRole('checkbox', { name: /Terminal A/ }));
  await userEvent.click(screen.getByRole('combobox', { name: 'Supervisor' }));
  await userEvent.click(screen.getByRole('option', { name: 'Sin supervisor' }));
  expect(screen.getByRole('combobox', { name: 'Supervisor' })).toHaveValue('Sin supervisor');
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  await waitFor(() => expect(saveRampProfile).toHaveBeenCalledWith('agent-1',
    expect.objectContaining({ isActive: false, terminalIds: [], supervisor: { id: null } }), expect.stringMatching(/^[0-9a-f-]{36}$/)));
});

it('shows an inactive linked supervisor and keeps that relationship on an unrelated edit', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [
    { id: 'supervisor-1', firstName: 'Ana', lastName: 'Pérez', employeeNumber: 'RA-1',
      category: 'Supervisora', hireDate: '2025-01-01', stations: [], terminals: [],
      isActive: false, hasAccount: true, accountStatus: 'Disabled' },
    { id: 'agent-1', firstName: 'Lucia', lastName: 'Ramos', employeeNumber: 'RA-2',
      category: 'Agente', hireDate: '2025-04-01',
      stations: [{ id: 'station-1', code: 'PUJ' }], terminals: [],
      supervisorProfileId: 'supervisor-1', isActive: true, hasAccount: true,
      accountStatus: 'Active' },
  ], availableStations: [{ id: 'station-1', code: 'PUJ', name: 'Punta Cana' }] });
  saveRampProfile.mockResolvedValue({ id: 'agent-1' });
  render(<RampProfilesPanel canEdit />);
  await screen.findByText('Lucia Ramos');
  await userEvent.click(within(screen.getByText('Lucia Ramos').closest('li')).getByRole('button', { name: 'Editar perfil operativo' }));
  const supervisor = screen.getByRole('combobox', { name: 'Supervisor' });
  // The linked supervisor is shown, never an empty field, and stays a choice the server keeps.
  expect(supervisor).toHaveValue('Ana Pérez');
  await userEvent.click(supervisor);
  expect(screen.getByRole('option', { name: /Ana Pérez.*inactiva/i })).toHaveAccessibleName(
    'Ana Pérez RA-1 · Inactiva (relación existente)');
  expect(screen.getByRole('option', { name: /Ana Pérez/ })).not.toHaveAttribute('aria-disabled');
  await userEvent.keyboard('{Escape}');
  // Identity comes from the HR employee record; the operational edit is the active flag.
  expect(screen.getByRole('textbox', { name: 'Categoría' })).toHaveAttribute('readonly');
  await userEvent.click(screen.getByRole('checkbox', { name: 'Perfil activo' }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  await waitFor(() => expect(saveRampProfile).toHaveBeenCalledWith('agent-1',
    expect.objectContaining({ category: 'Agente', isActive: false, supervisor: { id: 'supervisor-1' } }), expect.stringMatching(/^[0-9a-f-]{36}$/)));
});

// The directory of the supervisor tests: Lucia is edited, Marco reports to her, Inés is inactive.
const supervisorDirectory = () => ({ profiles: [
  { ...agent, id: 'supervisor-1', firstName: 'Ana', lastName: 'Pérez', employeeNumber: 'RA-1', category: 'Supervisora' },
  agent,
  { ...agent, id: 'agent-4', firstName: 'Marco', lastName: 'Díaz', employeeNumber: 'RA-4', supervisorProfileId: 'agent-1' },
  { ...agent, id: 'agent-9', firstName: 'Inés', lastName: 'Baja', employeeNumber: 'RA-9', isActive: false },
], availableStations: [{ id: 'station-1', code: 'PUJ', name: 'Punta Cana' }] });

it('finds a supervisor by name or number, says why each other agent cannot supervise, and saves the one chosen', async () => {
  getRampProfiles.mockResolvedValue(supervisorDirectory());
  saveRampProfile.mockResolvedValue({ id: 'agent-1' });
  const user = userEvent.setup();
  render(<RampProfilesPanel canEdit />);
  await screen.findByText('Lucia Ramos');
  await user.click(within(screen.getByText('Lucia Ramos').closest('li')).getByRole('button', { name: 'Editar perfil operativo' }));
  const field = screen.getByRole('combobox', { name: 'Supervisor' });
  expect(field).toHaveValue('Sin supervisor');
  expect(field).toHaveAttribute('placeholder', 'Busca por nombre o número de empleado');
  await user.click(field);
  const listbox = screen.getByRole('listbox', { name: 'Supervisor' });
  expect(within(listbox).getAllByRole('group').map(group => group.getAttribute('aria-labelledby'))
    .map(id => document.getElementById(id).textContent)).toEqual(['Pueden supervisar', 'No se pueden elegir']);
  // «Sin supervisor» first, then who can supervise, then everyone else (✕) with the reason they cannot.
  expect(within(listbox).getAllByRole('option').map(option => `${option.dataset.value}${option.getAttribute('aria-disabled')
    ? ' ✕' : ''}`)).toEqual(['none', 'supervisor-1', 'agent-9 ✕', 'agent-1 ✕', 'agent-4 ✕']);
  expect(within(listbox).getByRole('option', { name: /Inés Baja/ })).toHaveAccessibleName(
    'Inés Baja RA-9, no se puede elegir: Su perfil está inactivo: solo un agente activo puede supervisar.');
  expect(within(listbox).getByRole('option', { name: /Lucia Ramos/ })).toHaveAccessibleName(
    'Lucia Ramos RA-2, no se puede elegir: Es el agente que editas: nadie se supervisa a sí mismo.');
  await user.keyboard('{Escape}');

  // Marco reports to Lucia: found by his number, he is listed with the reason, and Enter does not take him.
  await user.clear(field);
  await user.type(field, 'ra-4');
  expect(screen.getByRole('tooltip')).toHaveTextContent(
    'Depende de este agente en la cadena de supervisión: elegirlo cerraría un ciclo.');
  await user.keyboard('{Enter}');
  expect(field).toHaveAccessibleDescription('«Marco Díaz» no se puede elegir: Depende de este agente en la cadena de '
    + 'supervisión: elegirlo cerraría un ciclo.');
  // Ana, by her name without accent, is.
  await user.clear(field);
  await user.type(field, 'ana perez');
  await user.keyboard('{Enter}');
  expect(field).toHaveValue('Ana Pérez');
  await user.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  await waitFor(() => expect(saveRampProfile).toHaveBeenCalledWith('agent-1',
    expect.objectContaining({ supervisor: { id: 'supervisor-1' } }), expect.stringMatching(/^[0-9a-f-]{36}$/)));
});

it('never saves a supervisor text that names nobody: the field says so and takes the focus', async () => {
  getRampProfiles.mockResolvedValue(supervisorDirectory());
  const user = userEvent.setup();
  render(<RampProfilesPanel canEdit />);
  await screen.findByText('Lucia Ramos');
  await user.click(within(screen.getByText('Lucia Ramos').closest('li')).getByRole('button', { name: 'Editar perfil operativo' }));
  const field = screen.getByRole('combobox', { name: 'Supervisor' });
  await user.clear(field);
  await user.type(field, 'Pedro');
  await user.tab();
  expect(field).toHaveValue('Pedro');
  expect(field).toHaveAccessibleDescription('Elige una opción de la lista.');
  // Before 10-dic «Sin supervisor» was the empty value: a mistyped name would have cleared the supervisor.
  await user.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  expect(saveRampProfile).not.toHaveBeenCalled();
  expect(field).toHaveFocus();
  expect(field).toHaveAttribute('aria-invalid', 'true');
});

it('still says why «Guardar perfil» waits once Esc or an emptied text took the rejected text away', async () => {
  getRampProfiles.mockResolvedValue(supervisorDirectory());
  const user = userEvent.setup();
  render(<><RampProfilesPanel canEdit /><button type="button">Fuera</button></>);
  await screen.findByText('Lucia Ramos');
  await user.click(within(screen.getByText('Lucia Ramos').closest('li')).getByRole('button', { name: 'Editar perfil operativo' }));
  const field = screen.getByRole('combobox', { name: 'Supervisor' });
  await user.clear(field);
  await user.type(field, 'Pedro');
  await user.tab();
  // The list opened again on the text and closed with Esc: the text and the field's own message go, and nothing is
  // chosen. The field still says what to do, and the save waits on it.
  await user.click(field);
  await user.keyboard('{Escape}');
  expect(field).toHaveValue('');
  expect(field).toHaveAccessibleDescription('Elige «Sin supervisor» o un agente de la lista.');
  expect(field).toHaveAttribute('aria-invalid', 'true');
  await user.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  expect(saveRampProfile).not.toHaveBeenCalled();
  expect(field).toHaveFocus();
  // An emptied text left on the field ends the same way.
  await user.type(field, 'Pedro');
  await user.click(screen.getByRole('button', { name: 'Fuera' }));
  await user.clear(field);
  await user.click(screen.getByRole('button', { name: 'Fuera' }));
  expect(field).toHaveValue('');
  expect(field).toHaveAccessibleDescription('Elige «Sin supervisor» o un agente de la lista.');
  // «Sin supervisor» is a choice like any other: the field takes it and has nothing more to say.
  await user.click(field);
  await user.click(screen.getByRole('option', { name: 'Sin supervisor' }));
  expect(field).not.toHaveAttribute('aria-invalid');
});

it('hides a previously visible profile after an authorized revalidation fails', async () => {
  getRampProfiles.mockResolvedValueOnce({ profiles: [{ id: 'old-profile', firstName: 'Old', lastName: 'Agent',
    employeeNumber: 'RA-OLD', category: 'Rampa', hireDate: '2026-01-01', stations: [], isActive: true, hasAccount: true }],
  availableStations: [] }).mockRejectedValueOnce(new Error('private server details'));
  render(<RampProfilesPanel canEdit />);
  expect(await screen.findByText('Old Agent')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Editar perfil operativo' }));
  expect(screen.getByRole('textbox', { name: 'Nombre' })).toHaveValue('Old');
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(await screen.findByRole('alert')).toHaveTextContent(/No fue posible actualizar los perfiles/);
  expect(screen.queryByText('Old Agent')).not.toBeInTheDocument();
  expect(screen.queryByText(/Cargando perfiles/)).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Nombre' })).not.toBeInTheDocument();
  expect(screen.queryByText('private server details')).not.toBeInTheDocument();
});

it('does not restore an older profile snapshot after a newer refresh resolves', async () => {
  let finishFirst;
  getRampProfiles.mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
    .mockResolvedValueOnce({ profiles: [{ id: 'new-profile', firstName: 'New', lastName: 'Agent',
      employeeNumber: 'RA-NEW', category: 'Rampa', stations: [], isActive: true, hasAccount: true }],
    availableStations: [] });
  render(<RampProfilesPanel />);
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(await screen.findByText('New Agent')).toBeInTheDocument();
  await act(async () => finishFirst({ profiles: [{ id: 'old-profile', firstName: 'Old', lastName: 'Agent',
    employeeNumber: 'RA-OLD', category: 'Rampa', stations: [], isActive: true, hasAccount: true }],
  availableStations: [] }));
  expect(screen.queryByText('Old Agent')).not.toBeInTheDocument();
});

it('revalidates the persistent profile list through polling when no change hint arrives', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  getRampProfiles.mockResolvedValueOnce({ profiles: [], availableStations: [] })
    .mockResolvedValueOnce({ profiles: [{ id: 'polled-profile', firstName: 'Polled', lastName: 'Agent',
      employeeNumber: 'RA-POLL', category: 'Rampa', stations: [], isActive: true, hasAccount: true }],
    availableStations: [] });
  render(<RampProfilesPanel />);
  expect(await screen.findByText('Aún no hay perfiles.')).toBeInTheDocument();
  await act(async () => vi.advanceTimersByTimeAsync(25_000));
  expect(await screen.findByText('Polled Agent')).toBeInTheDocument();
});

it('keeps an unsaved edit without exposing a server exception', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [agent], availableStations: [
    { id: 'station-1', code: 'PUJ', name: 'Punta Cana' },
  ] });
  saveRampProfile.mockRejectedValue(new Error('SQL connection string and internal trace'));
  render(<RampProfilesPanel canEdit />);
  await screen.findByText('Lucia Ramos');
  await userEvent.click(screen.getByRole('button', { name: 'Editar perfil operativo' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Perfil activo' }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/^No se pudo confirmar si el perfil se guardó: no llegó la respuesta/);
  expect(screen.queryByText(/SQL connection string/)).not.toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: 'Perfil activo' })).not.toBeChecked();
});

it('says that the server failed, with its reference, and never blames the connection (10-dic)', async () => {
  getRampProfiles.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 503, traceId: '00-4bf92f35-01' }))
    .mockResolvedValue({ profiles: [agent], availableStations: [{ id: 'station-1', code: 'PUJ', name: 'Punta Cana' }] });
  saveRampProfile.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 500, traceId: '00-4bf92f35-02' }));
  render(<RampProfilesPanel canEdit />);
  expect(await screen.findByRole('alert')).toHaveTextContent('No fue posible actualizar los perfiles: falló el servidor, no es tu '
    + 'conexión. Vuelve a intentarlo y, si sigue, avisa a soporte. Referencia para soporte: 00-4bf92f35-01.');
  await act(async () => window.dispatchEvent(new Event('focus')));
  await screen.findByText('Lucia Ramos');
  await userEvent.click(screen.getByRole('button', { name: 'Editar perfil operativo' }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(/^Falló el servidor; no es tu conexión\. No se pudo confirmar si el perfil se guardó/);
  expect(alert).toHaveTextContent('Referencia para soporte: 00-4bf92f35-02.');
  expect(alert).not.toHaveTextContent(/Comprueba la conexión/);
});

const photoStations = { profiles: [agent], availableStations: [{ id: 'station-1', code: 'PUJ', name: 'Punta Cana' }] };
async function saveWithPhoto() {
  render(<RampProfilesPanel canEdit />);
  await screen.findByText('Lucia Ramos');
  await userEvent.click(screen.getByRole('button', { name: 'Editar perfil operativo' }));
  await userEvent.upload(screen.getByLabelText('Foto del agente'), new File(['x'], 'lucia.png', { type: 'image/png' }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  return screen.findByRole('alert');
}

it('says that a refused photo is the file and never sends the profile (11-dic)', async () => {
  getRampProfiles.mockResolvedValue(photoStations);
  uploadCommercialMedia.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 400, code: 'media_rejected' }));
  const alert = await saveWithPhoto();
  expect(alert).toHaveTextContent('No se pudo cargar la foto: usa un PNG, JPG o WebP de hasta 8 MB. El perfil no se guardó.');
  expect(uploadCommercialMedia).toHaveBeenCalledWith('avatar', expect.any(File));
  expect(saveRampProfile).not.toHaveBeenCalled();
});

it('says that a photo the server failed to take left the profile unsent, with its reference (11-dic)', async () => {
  getRampProfiles.mockResolvedValue(photoStations);
  uploadCommercialMedia.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 503, traceId: '00-4bf92f35-01' }));
  const alert = await saveWithPhoto();
  expect(alert).toHaveTextContent('No se pudo cargar la foto, así que el perfil no se guardó. Vuelve a intentarlo. '
    + 'Referencia para soporte: 00-4bf92f35-01.');
  expect(alert).not.toHaveTextContent(/No se pudo confirmar si el perfil se guardó/);
  expect(saveRampProfile).not.toHaveBeenCalled();
});

it('says a refused directory is the access and a burst of saves asks to wait (11-dic)', async () => {
  getRampProfiles.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 403 }));
  const view = render(<RampProfilesPanel canEdit />);
  expect(await screen.findByRole('alert')).toHaveTextContent('No tienes permiso para consultar los perfiles.');
  view.unmount();

  getRampProfiles.mockResolvedValue(photoStations);
  saveRampProfile.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 429 }));
  render(<RampProfilesPanel canEdit />);
  await screen.findByText('Lucia Ramos');
  await userEvent.click(screen.getByRole('button', { name: 'Editar perfil operativo' }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Hubo demasiadas solicitudes seguidas. Espera un momento e intenta de nuevo.');
});

it('keeps the same keys in both languages', () => {
  const keys = messages => Object.keys(messages.errors).sort();
  expect(keys(rampProfilesPanelMessages.en)).toEqual(keys(rampProfilesPanelMessages.es));
});

it('explains that an operation in progress keeps the agent active (2-N06)', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [agent], availableStations: [
    { id: 'station-1', code: 'PUJ', name: 'Punta Cana' },
  ] });
  saveRampProfile.mockRejectedValue(Object.assign(new Error('Ramp profile conflicts with current state.'),
    { status: 409, code: 'agent_has_operation_in_progress' }));
  render(<RampProfilesPanel canEdit />);
  await screen.findByText('Lucia Ramos');
  await userEvent.click(screen.getByRole('button', { name: 'Editar perfil operativo' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Perfil activo' }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  // Only the agent unblocks it from the tablet; OCC has no action that closes an operation in progress.
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(/Debe enviarla desde la tablet \(si fue devuelta, corregirla y reenviarla\)/);
  expect(alert).not.toHaveTextContent(/OCC/);
  expect(screen.queryByText(/conflicts with current state/)).not.toBeInTheDocument();
  // The form keeps the intent; nothing was released.
  expect(screen.getByRole('checkbox', { name: 'Perfil activo' })).not.toBeChecked();
});

it('sends the version on screen with the intent key and repeats both after an uncertain answer (2-N06)', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [{ ...agent, version: 'AAAAAAAAB9E=' }], availableStations: [
    { id: 'station-1', code: 'PUJ', name: 'Punta Cana' },
  ] });
  saveRampProfile.mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce({ id: 'agent-1' });
  render(<RampProfilesPanel canEdit />);
  await screen.findByText('Lucia Ramos');
  await userEvent.click(screen.getByRole('button', { name: 'Editar perfil operativo' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Perfil activo' }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/No se pudo confirmar si el perfil se guardó/);
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Perfil operativo guardado.');
  expect(saveRampProfile).toHaveBeenCalledTimes(2);
  const [id, body, key] = saveRampProfile.mock.calls[0];
  expect(id).toBe('agent-1');
  expect(body).toEqual(expect.objectContaining({ isActive: false, expectedVersion: 'AAAAAAAAB9E=' }));
  expect(key).toMatch(/^[0-9a-f-]{36}$/);
  // The same intent: same body and same key, so the server answers the first save instead of releasing again.
  expect(saveRampProfile.mock.calls[1]).toEqual(saveRampProfile.mock.calls[0]);
});

it('re-reads a profile that changed meanwhile and saves it again with its new version (2-N06)', async () => {
  const station = { id: 'station-1', code: 'PUJ', name: 'Punta Cana' };
  getRampProfiles.mockResolvedValueOnce({ profiles: [{ ...agent, version: 'AAAAAAAAB9E=' }], availableStations: [station] })
    .mockResolvedValue({ profiles: [{ ...agent, category: 'Agente líder', version: 'AAAAAAAAB9I=' }],
      availableStations: [station] });
  saveRampProfile.mockRejectedValueOnce(Object.assign(new Error('El registro cambió.'), { status: 409, code: 'version_conflict' }))
    .mockResolvedValueOnce({ id: 'agent-1' });
  render(<RampProfilesPanel canEdit />);
  await screen.findByText('Lucia Ramos');
  await userEvent.click(screen.getByRole('button', { name: 'Editar perfil operativo' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Perfil activo' }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'El perfil cambió mientras lo editabas. Cargamos sus datos actuales: revísalos y guarda de nuevo.');
  expect(screen.queryByText('El registro cambió.')).not.toBeInTheDocument();
  // The form now shows the profile as it is, active again: the user decides on the current data.
  expect(screen.getByRole('textbox', { name: 'Categoría' })).toHaveValue('Agente líder');
  expect(screen.getByRole('checkbox', { name: 'Perfil activo' })).toBeChecked();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Perfil activo' }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Perfil operativo guardado.');
  const [first, second] = saveRampProfile.mock.calls;
  expect(second[1]).toEqual(expect.objectContaining({ category: 'Agente líder', expectedVersion: 'AAAAAAAAB9I=' }));
  expect(second[2]).not.toBe(first[2]);
});

it('explains a refused supervisor by its code and keeps the edit', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [agent], availableStations: [
    { id: 'station-1', code: 'PUJ', name: 'Punta Cana' },
  ] });
  saveRampProfile.mockRejectedValue(Object.assign(new Error('Los datos no son válidos.'),
    { status: 400, code: 'supervisor_cycle' }));
  render(<RampProfilesPanel canEdit />);
  await screen.findByText('Lucia Ramos');
  await userEvent.click(screen.getByRole('button', { name: 'Editar perfil operativo' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Perfil activo' }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('El supervisor elegido depende de este agente. Elige otro.');
  expect(getRampProfiles).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('checkbox', { name: 'Perfil activo' })).not.toBeChecked();
});

it('tells as tú why a profile cannot be saved (N36)', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [{ ...agent, stations: [] }], availableStations: [
    { id: 'station-1', code: 'PUJ', name: 'Punta Cana' },
  ] });
  saveRampProfile.mockRejectedValueOnce(Object.assign(new Error('Los datos no son válidos.'), { status: 400, code: 'stations_invalid' }))
    .mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }))
    .mockRejectedValueOnce(Object.assign(new Error('Expired'), { status: 401 }));
  render(<RampProfilesPanel canEdit />);
  await screen.findByText('Lucia Ramos');
  await userEvent.click(screen.getByRole('button', { name: 'Editar perfil operativo' }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Selecciona al menos una estación.');
  expect(saveRampProfile).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('checkbox', { name: /PUJ/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(
    'Alguna estación ya no está activa o no está bajo tu alcance. Actualiza la lista y elige de nuevo.'));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No tienes permiso para guardar este perfil.'));
  await userEvent.click(screen.getByRole('button', { name: 'Guardar perfil' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('La sesión expiró. Vuelve a iniciar sesión.'));
});

it('words the other refusals of a profile as tú too (N36)', () => {
  expect(rampProfilesPanelMessages.es.errors).toMatchObject({
    noTerminal: 'Selecciona al menos una terminal de las estaciones autorizadas.',
    recordChanged: 'El expediente del empleado cambió mientras editabas el perfil. Cargamos los datos actuales: revísalos y '
      + 'guarda de nuevo.',
    employeeNumberInUse: 'El número de empleado ya pertenece a otro agente. Corrígelo en el expediente de Gestión Humana.',
    terminalsInvalid: 'Alguna terminal ya no está activa o no pertenece a las estaciones elegidas. Actualiza la lista y elige '
      + 'de nuevo.',
    supervisorInvalid: 'El supervisor elegido ya no es un agente activo. Elige otro.',
    avatarInvalid: 'La foto ya no está disponible; vuelve a cargarla.',
    invalid: 'Revisa los datos del perfil e intenta de nuevo.',
  });
});

it('follows the English choice inside a language scope', async () => {
  getRampProfiles.mockResolvedValue({ profiles: [agent], availableStations: [
    { id: 'station-1', code: 'PUJ', name: 'Punta Cana' },
  ], availableTerminals: [] });
  act(() => resetLanguageForTests('en'));
  render(<LanguageScope><RampProfilesPanel canEdit /></LanguageScope>);
  await screen.findByText('Lucia Ramos');
  expect(screen.getByText(/Access account active; mobile access according to permissions/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Edit operational profile' }));
  expect(screen.getByRole('textbox', { name: 'Category' })).toHaveAttribute('title', 'Edited in the Human Resources employee record');
  // The supervisor field speaks English too: its own texts and the combobox's.
  const supervisor = screen.getByRole('combobox', { name: 'Supervisor' });
  expect(supervisor).toHaveValue('No supervisor');
  expect(supervisor).toHaveAttribute('placeholder', 'Search by name or employee number');
  expect(screen.getByRole('button', { name: 'Show the options of Supervisor' })).toBeInTheDocument();
  await userEvent.click(supervisor);
  expect(screen.getByRole('option', { name: /Lucia Ramos/ })).toHaveAccessibleName(
    'Lucia Ramos RA-2, cannot be chosen: This is the agent you are editing: nobody supervises themselves.');
  await userEvent.keyboard('{Escape}');
  expect(screen.getByText('There are no active terminals for the selected station.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Select at least one terminal from the authorized stations.');
  expect(saveRampProfile).not.toHaveBeenCalled();
});

it('lists the registered staff alphabetically by the name it shows, accents and case aside (16-dic)', async () => {
  getRampProfiles.mockResolvedValue({ availableStations: [], profiles: [
    { ...agent, id: 'a-1', firstName: 'Zoila', lastName: 'Mena', employeeNumber: 'RA-1' },
    { ...agent, id: 'a-2', firstName: 'ángel', lastName: 'Ruiz', employeeNumber: 'RA-2' },
    { ...agent, id: 'a-3', firstName: 'Beatriz', lastName: 'Lora', employeeNumber: 'RA-3' },
    { ...agent, id: 'a-4', firstName: 'Ana', lastName: 'Zapata', employeeNumber: 'RA-4' }] });
  render(<RampProfilesPanel />);
  await screen.findByText('Zoila Mena');
  const names = screen.getAllByText(/^(Zoila|ángel|Beatriz|Ana) /, { selector: 'strong' }).map(name => name.textContent);
  expect(names).toEqual(['Ana Zapata', 'ángel Ruiz', 'Beatriz Lora', 'Zoila Mena']);
});
