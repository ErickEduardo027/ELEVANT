import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render as renderView, screen, waitFor, within } from '@testing-library/react';
import CoverageRoute from './CoverageRoute';
import { LanguageScope } from '../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../i18n/languageStore';
import { administratorAccess, DepartmentAccessProvider } from '../access/DepartmentAccessContext';
import { DepartmentPermissionCodes } from '../access/testAccess';
import { createOccShellValue, OccShellTestProvider } from '../admin-occ/shell/testing/occShellFixtures';
import { createPrivateWebAccountChangeObserver } from '../../services/accountChangeObserver';
import {
  addOccStandConstraint, createOccCoverage, loadOccCoverage, releaseOccCoverage, removeOccStandConstraint,
  updateOccStandAttributes, updateOccTerminalRules,
} from '../../services/occCoverageService';

const stationId = '20000000-0000-0000-0000-000000000003';
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ session: { stationScopes: [{ stationId, stationCode: 'PUJ' }] } }) }));
// A spy: the page must not open an observer of its own (contratos 2.7).
vi.mock('../../services/accountChangeObserver', () => ({
  createPrivateWebAccountChangeObserver: vi.fn(() => ({
    start: vi.fn().mockResolvedValue(undefined), stop: vi.fn().mockResolvedValue(undefined),
  })),
}));
vi.mock('../../services/occCoverageService', async importOriginal => ({
  ...(await importOriginal()),
  loadOccCoverage: vi.fn(), createOccCoverage: vi.fn(), releaseOccCoverage: vi.fn(), updateOccStandAttributes: vi.fn(),
  updateOccTerminalRules: vi.fn(), addOccStandConstraint: vi.fn(), removeOccStandConstraint: vi.fn(),
}));

const terminalA = { terminalId: 't-a', code: 'A', name: 'Terminal A', maxStandsPerAgent: 3, requiresBridgeQualification: false };
const terminalB = { terminalId: 't-b', code: 'B', name: 'Terminal B', maxStandsPerAgent: 2, requiresBridgeQualification: true };
const stand = (code, terminalId, extra = {}) => ({ standId: `s-${code}`, code, terminalId, isActive: true, hasBoardingBridge: false,
  isRemote: false, maxAircraftSize: null, coveredBy: [], version: `v-${code}`, ...extra });
const agent = { agentId: 'ag-1', name: 'Riley Ramp', employeeNumber: 'DEV-RA-001', terminalId: 't-a', terminalCode: 'A',
  shiftStartsAt: '2026-08-19T10:00:00Z', shiftEndsAt: '2026-08-19T18:00:00Z', isJunior: true, hasAirportPermit: true,
  hasDriverLicense: false, hasBridgeQualification: false, isAbsent: false };
const board = { stationId, stationCode: 'PUJ', date: '2026-08-19', canAssign: true, canConfigure: true,
  terminals: [terminalA, terminalB], stands: [stand('A01', 't-a'), stand('A02', 't-a'), stand('B01', 't-b', { hasBoardingBridge: true })],
  constraints: [], agents: [agent], coverages: [] };
// Riley with three months or more: nobody has to go with them.
const senior = { ...agent, isJunior: false };
const seniorBoard = { ...board, agents: [senior] };

// Every case renders inside the OCC frame, whose shell channel brings the feed's announcements (contratos 2.7).
let shell;
beforeEach(() => { shell = createOccShellValue(); });
// A reset drops the answers a case queued (`…Once`) and did not use too: a case that fails never changes the next one.
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function InFrame({ children }) {
  return <OccShellTestProvider value={shell}>{children}</OccShellTestProvider>;
}
const render = ui => renderView(ui, { wrapper: InFrame });

// Chooses, in the combobox named `label` of `scope`, the option named `name` as a person does: types it and presses
// Enter. The field takes only an option of its list (10-dic).
function choose(scope, label, name) {
  const input = within(scope).getByRole('combobox', { name: label });
  fireEvent.change(input, { target: { value: name } });
  fireEvent.keyDown(input, { key: 'Enter' });
  return input;
}

// The options of a combobox, its list opened as with the down arrow.
function optionsOf(scope, label) {
  const input = within(scope).getByRole('combobox', { name: label });
  if (input.getAttribute('aria-expanded') !== 'true') fireEvent.keyDown(input, { key: 'ArrowDown' });
  return within(document.getElementById(input.getAttribute('aria-controls'))).getAllByRole('option');
}

it('assigns stands to an agent once nothing is missing, and confirms it in the OCC stack', async () => {
  const mentor = { ...agent, agentId: 'ag-2', name: 'Mateo Ramp', employeeNumber: 'DEV-RA-002', isJunior: false };
  const withMentor = { ...board, agents: [agent, mentor] };
  loadOccCoverage.mockResolvedValueOnce(withMentor);
  render(<CoverageRoute />);
  const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
  const submit = within(form).getByRole('button', { name: 'Asignar posiciones' });
  choose(form, 'Agente', 'Riley Ramp');
  expect(within(form).getByText('Menos de 3 meses: va con mentor')).toBeInTheDocument();
  fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
  fireEvent.click(within(form).getByRole('button', { name: 'A2' }));
  // 10-dic: a trainee without a mentor is not sent; the button says what is missing, by name.
  expect(submit).toBeDisabled();
  expect(submit).toHaveAccessibleDescription('Elige un mentor: Riley Ramp tiene menos de 3 meses.');
  choose(form, 'Mentor', 'Mateo Ramp');
  expect(submit).toBeEnabled();

  const covered = { ...withMentor, stands: [stand('A01', 't-a', { coveredBy: ['Riley Ramp'] }),
    stand('A02', 't-a', { coveredBy: ['Riley Ramp'] }), ...board.stands.slice(2)],
  coverages: [{ id: 'cv-1', agentId: 'ag-1', agentName: 'Riley Ramp', terminalId: 't-a', terminalCode: 'A',
    stands: [{ standId: 's-A01', code: 'A01' }, { standId: 's-A02', code: 'A02' }], startsAt: '2026-08-19T10:00:00Z',
    endsAt: '2026-08-19T18:00:00Z', mentorAgentId: 'ag-2', mentorName: 'Mateo Ramp', vehicleCode: null,
    isReinforcement: false }] };
  createOccCoverage.mockResolvedValueOnce(covered);
  // G1: after the command the board is read again, with who assigned the new coverage and when.
  loadOccCoverage.mockResolvedValue(covered);
  fireEvent.click(submit);
  // CN-43: a visible notice names the stands as the map draws them and the agent, in the OCC's stack at the foot of
  // the work area (10-dic: the screen's old toast moved there).
  const notice = await screen.findByText('Posiciones A1, A2 asignadas a Riley Ramp.');
  expect(notice.closest('[role="status"]')).not.toBeNull();
  expect(notice.closest('[data-occ-toasts]')).toHaveAttribute('data-placement', 'workArea');
  expect(createOccCoverage).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'ag-1', terminalId: 't-a',
    standIds: ['s-A01', 's-A02'], mentorAgentId: 'ag-2', vehicleCode: null, isReinforcement: false }),
  { idempotencyKey: expect.any(String) });
  const day = await screen.findByRole('region', { name: 'Coberturas del día' });
  expect(await within(day).findByText('Riley Ramp')).toBeInTheDocument();
  await waitFor(() => expect(loadOccCoverage).toHaveBeenCalledTimes(2));
});

it('retries an uncertain coverage with the same key and re-reads the board on a conflict (3-J)', async () => {
  loadOccCoverage.mockResolvedValue(seniorBoard);
  createOccCoverage
    .mockRejectedValueOnce(Object.assign(new Error('No fue posible completar la acción. Intenta de nuevo.'), { status: null }))
    .mockRejectedValueOnce(Object.assign(new Error('Ese envío ya se usó con otros datos.'), { status: 409,
      code: 'idempotency_conflict', reasons: [] }))
    .mockResolvedValueOnce(seniorBoard);
  render(<CoverageRoute />);
  const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
  choose(form, 'Agente', 'Riley Ramp');
  fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
  fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
  expect(await screen.findByText('No fue posible completar la acción. Intenta de nuevo.')).toBeInTheDocument();
  // The same coverage after an answer that never came: the same key, so the server never covers twice.
  fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
  expect(await screen.findByText('Ese envío ya se usó con otros datos.')).toBeInTheDocument();
  const [first, second] = createOccCoverage.mock.calls.map(call => call[1].idempotencyKey);
  expect(second).toBe(first);
  // A conflict settles the intent and the board is read again; the next attempt is a new intent.
  await waitFor(() => expect(loadOccCoverage).toHaveBeenCalledTimes(2));
  fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
  await waitFor(() => expect(createOccCoverage).toHaveBeenCalledTimes(3));
  expect(createOccCoverage.mock.calls[2][1].idempotencyKey).not.toBe(first);
  // CN-43: one stand reads in the singular; the refused attempts said nothing of the kind.
  expect(await screen.findByText('Posición A1 asignada a Riley Ramp.')).toBeInTheDocument();
});

it('retries with the same key a coverage the board already shows, after an answer that was lost (3-J)', async () => {
  const saved = { ...seniorBoard, coverages: [{ id: 'cv-1', agentId: 'ag-1', agentName: 'Riley Ramp', terminalId: 't-a',
    terminalCode: 'A', stands: [{ standId: 's-A01', code: 'A01' }], startsAt: '2026-08-19T10:00:00Z',
    endsAt: '2026-08-19T18:00:00Z', mentorAgentId: null, mentorName: null, vehicleCode: null, isReinforcement: false }] };
  // The server recorded it and announced it; its answer never came.
  loadOccCoverage.mockResolvedValueOnce(seniorBoard).mockResolvedValue(saved);
  createOccCoverage
    .mockRejectedValueOnce(Object.assign(new Error('No fue posible completar la acción. Intenta de nuevo.'), { status: null }))
    .mockResolvedValueOnce(saved);
  render(<CoverageRoute />);
  const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
  const submit = within(form).getByRole('button', { name: 'Asignar posiciones' });
  choose(form, 'Agente', 'Riley Ramp');
  fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
  fireEvent.click(submit);
  await screen.findByText('No fue posible completar la acción. Intenta de nuevo.');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Mostrar liberadas' }));
  await within(screen.getByRole('region', { name: 'Coberturas del día' })).findByText('Riley Ramp');
  // Its own coverage does not stop the retry «Intenta de nuevo» asks for; any other command is checked as always.
  expect(submit).toBeEnabled();
  fireEvent.click(within(form).getByRole('button', { name: 'A2' }));
  expect(submit).toBeDisabled();
  expect(submit).toHaveAccessibleDescription(/Ya cubre A1 \(06:00–14:00\)\./);
  fireEvent.click(within(form).getByRole('button', { name: 'A2' }));
  submit.focus();
  fireEvent.click(submit);
  expect(await screen.findByText('Posición A1 asignada a Riley Ramp.')).toBeInTheDocument();
  const [first, second] = createOccCoverage.mock.calls;
  expect(second[0]).toEqual(first[0]);
  expect(second[1].idempotencyKey).toBe(first[1].idempotencyKey);
  expect(within(form).getByRole('combobox', { name: 'Agente' })).toHaveValue('');
  // The cleared form has nothing to send: the keyboard goes on from its top, not from the top of the page.
  expect(submit).toBeDisabled();
  await waitFor(() => expect(submit).not.toHaveFocus());
  expect(form).toContainElement(document.activeElement);
});

it('says when the account cannot see the coverage instead of offering a retry', async () => {
  loadOccCoverage.mockRejectedValue(Object.assign(new Error('Tu acceso no permite gestionar la cobertura de posiciones.'),
    { status: 403 }));
  render(<CoverageRoute />);
  // The no-permission state of OccRemoteView: one plain sentence, no alert and no retry.
  expect(await screen.findByText('Tu acceso no permite ver la cobertura de posiciones de esta estación.')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
});

it('switches terminals and shows the bridge stands of terminal B', async () => {
  loadOccCoverage.mockResolvedValue(board);
  render(<CoverageRoute />);
  fireEvent.click(await screen.findByRole('button', { name: 'Terminal B' }));
  const stands = screen.getByRole('region', { name: 'Posiciones de la terminal' });
  expect(within(stands).getByText('B1')).toBeInTheDocument();
  expect(within(stands).getByText('Puente')).toBeInTheDocument();
  expect(screen.getByText(/exige habilitación de puente/)).toBeInTheDocument();
});

it('explains in Configuración why a stand in use stays active, and where new stands are created (2-A)', async () => {
  const { translateCoverageError } = await vi.importActual('../../services/occCoverageService');
  loadOccCoverage.mockResolvedValue(board);
  updateOccStandAttributes.mockRejectedValueOnce(translateCoverageError({ status: 422, code: 'stand_in_use',
    reasons: ['stand_in_use'] }));
  render(<CoverageRoute />);
  fireEvent.click(await screen.findByRole('button', { name: 'Configuración' }));
  const stands = screen.getByRole('region', { name: 'Atributos de las posiciones' });
  const row = within(stands).getByText('A1').closest('tr');
  fireEvent.click(within(row).getByLabelText('Activa'));
  fireEvent.click(within(row).getByRole('button', { name: 'Guardar' }));
  expect(await within(row).findByRole('alert')).toHaveTextContent('La posición tiene vuelos sin terminar o coberturas abiertas');
  // The change carries the stand's version on the board and the intent's key (2-A).
  expect(updateOccStandAttributes).toHaveBeenCalledWith('s-A01', expect.objectContaining({ isActive: false,
    expectedVersion: 'v-A01' }), expect.stringMatching(/^[0-9a-f-]{36}$/));
});

it('keeps the key of an uncertain stand change and reads the board again when the stand changed meanwhile (2-A)', async () => {
  const { STAND_PROBLEM_MESSAGES, translateCoverageError } = await vi.importActual('../../services/occCoverageService');
  const renamed = { ...board, stands: [stand('A01', 't-a', { version: 'v-A01-b' }), ...board.stands.slice(1)] };
  loadOccCoverage.mockResolvedValueOnce(board).mockResolvedValueOnce(renamed);
  updateOccStandAttributes.mockRejectedValueOnce(Object.assign(new Error('No fue posible completar la acción. Intenta de nuevo.'),
    { status: null, reasons: [] }))
    .mockRejectedValueOnce(translateCoverageError({ status: 409, code: 'version_conflict' }, STAND_PROBLEM_MESSAGES));
  render(<CoverageRoute />);
  fireEvent.click(await screen.findByRole('button', { name: 'Configuración' }));
  const stands = screen.getByRole('region', { name: 'Atributos de las posiciones' });
  const row = within(stands).getByText('A1').closest('tr');
  fireEvent.click(within(row).getByLabelText('Remota'));
  fireEvent.click(within(row).getByRole('button', { name: 'Guardar' }));
  expect(await within(row).findByRole('alert')).toHaveTextContent('No fue posible completar la acción');
  fireEvent.click(within(row).getByRole('button', { name: 'Guardar' }));
  // The stand changed in «Datos maestros»: the message stays while the board is read again with its new version.
  expect(await screen.findByText(/La posición cambió mientras la editabas, aquí o en «Datos maestros»/)).toBeInTheDocument();
  await waitFor(() => expect(loadOccCoverage).toHaveBeenCalledTimes(2));
  const [first, second] = updateOccStandAttributes.mock.calls;
  expect(second[2]).toBe(first[2]);
  expect(second[1]).toEqual({ date: expect.any(String), hasBoardingBridge: false, isRemote: true, maxAircraftSize: null,
    isActive: true, expectedVersion: 'v-A01' });
  expect(screen.queryByText(/data changed/i)).not.toBeInTheDocument();
});

it('explains why a stand of an inactive terminal is not reactivated from Configuración (2-A)', async () => {
  const { translateCoverageError } = await vi.importActual('../../services/occCoverageService');
  loadOccCoverage.mockResolvedValue({ ...board, stands: [stand('A01', 't-a', { isActive: false }), ...board.stands.slice(1)] });
  updateOccStandAttributes.mockRejectedValueOnce(translateCoverageError({ status: 422, code: 'terminal_inactive',
    reasons: ['terminal_inactive'] }));
  render(<CoverageRoute />);
  fireEvent.click(await screen.findByRole('button', { name: 'Configuración' }));
  const row = within(screen.getByRole('region', { name: 'Atributos de las posiciones' })).getByText('A1').closest('tr');
  fireEvent.click(within(row).getByLabelText('Activa'));
  fireEvent.click(within(row).getByRole('button', { name: 'Guardar' }));
  expect(await within(row).findByRole('alert')).toHaveTextContent('La terminal de esta posición está desactivada');
});

it('says where terminals are created when the station has none active', async () => {
  loadOccCoverage.mockResolvedValue({ ...board, terminals: [], stands: [] });
  render(<CoverageRoute />);
  expect(await screen.findByText(/La estación no tiene terminales activas. OCC las crea en «Datos maestros»./)).toBeInTheDocument();
});

it('marks absent or permitless mentors and explains the mentor rules of 2-N23', async () => {
  const absentMentor = { ...agent, agentId: 'ag-2', name: 'Mateo Ramp', isJunior: false, isAbsent: true };
  const permitless = { ...agent, agentId: 'ag-3', name: 'Lucía Ramp', isJunior: false, hasAirportPermit: false };
  const fit = { ...agent, agentId: 'ag-4', name: 'Pedro Ramp', isJunior: false };
  loadOccCoverage.mockResolvedValue({ ...board, agents: [agent, absentMentor, permitless, fit] });
  createOccCoverage.mockRejectedValueOnce(Object.assign(new Error('La cobertura no cumple las reglas de asignación.'),
    { status: 422, reasons: ['mentor_absent', 'mentor_permit_required'] }));
  render(<CoverageRoute />);
  const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
  choose(form, 'Agente', 'Riley Ramp');
  // 10-dic: who may accompany the trainee comes first; each of the others says why not, and where it is put right.
  const mentors = optionsOf(form, 'Mentor');
  expect(mentors.map(option => [option.dataset.value, option.getAttribute('aria-disabled')]))
    .toEqual([['ag-4', null], ['ag-2', 'true'], ['ag-3', 'true']]);
  expect(mentors[1]).toHaveAccessibleName(/^Mateo Ramp .*, no se puede elegir: Tiene una ausencia aprobada ese día\. Si va a trabajar, Gestión Humana anula la ausencia/);
  expect(mentors[2]).toHaveAccessibleName(/^Lucía Ramp .*, no se puede elegir: Le falta: carnet aeroportuario\. Gestión Humana los registra en «Carnets y permisos aeroportuarios»\.$/);
  expect(within(form).getByRole('group', { name: 'Pueden acompañarlo' })).toHaveTextContent('Pedro Ramp');
  expect(within(form).getByRole('group', { name: 'No pueden ser mentor' })).toHaveTextContent('Mateo Ramp');
  // A mentor that cannot be chosen is not chosen by its name either.
  choose(form, 'Mentor', 'Mateo Ramp');
  expect(within(form).getByRole('combobox', { name: 'Mentor' })).toHaveAccessibleDescription(/«Mateo Ramp» no se puede elegir/);
  choose(form, 'Mentor', 'Pedro Ramp');
  fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
  fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
  // The server still decides: a mentor who became absent meanwhile is named, with what the server found and where it
  // is put right (10-dic).
  expect(await screen.findByText('No se asignó la posición A1 a Riley Ramp (06:00–14:00).')).toBeInTheDocument();
  expect(screen.getByText('Pedro Ramp no puede ser su mentor. Tiene una ausencia aprobada ese día. Carnet '
    + 'aeroportuario: no está vigente hasta el final del horario. Si va a trabajar, Gestión Humana anula la ausencia en '
    + '«Horarios y disponibilidad». Gestión Humana los registra en «Carnets y permisos aeroportuarios».'))
    .toBeInTheDocument();
});

it('offers Reintentar when the board cannot be read, with the service\'s own sentence', async () => {
  loadOccCoverage.mockRejectedValueOnce(Object.assign(new Error('No fue posible completar la acción. Intenta de nuevo.'),
    { status: 500, reasons: [] })).mockResolvedValueOnce(board);
  render(<CoverageRoute />);
  expect(await screen.findByRole('alert')).toHaveTextContent('No fue posible completar la acción. Intenta de nuevo.');
  expect(screen.queryByRole('navigation', { name: 'Terminal y vista' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByRole('form', { name: 'Asignar posiciones' })).toBeInTheDocument();
  expect(loadOccCoverage).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('switches terminal and view with segmented buttons inside the «Terminal y vista» navigation', async () => {
  loadOccCoverage.mockResolvedValue(board);
  const access = administratorAccess('operations', DepartmentPermissionCodes.operations);
  render(<DepartmentAccessProvider initialAccess={access} observe={false}><CoverageRoute /></DepartmentAccessProvider>);
  const nav = await screen.findByRole('navigation', { name: 'Terminal y vista' });
  const terminals = within(nav).getByRole('group', { name: 'Terminal' });
  const views = within(nav).getByRole('group', { name: 'Vista' });
  // The cycle E2E and the guide press «Terminal A» by its exact name inside this navigation.
  expect(within(terminals).getAllByRole('button').map(button => button.textContent)).toEqual(['Terminal A', 'Terminal B']);
  expect(within(terminals).getByRole('button', { name: 'Terminal A' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(views).getByRole('button', { name: 'Cobertura' })).toHaveAttribute('aria-pressed', 'true');
  // The page title sits on its own line, with the date as the toolbar's control; no subtitle and no station badge
  // (the station is in the frame's status bar). What the module does is said where it is empty: «Coberturas del día».
  const title = screen.getByRole('heading', { level: 1, name: 'Cobertura de posiciones' });
  expect(within(screen.getByRole('toolbar', { name: 'Cobertura de posiciones' })).getByLabelText('Fecha')).toHaveAttribute('type', 'date');
  expect(title.closest('[data-occ-toolbar]')).not.toHaveTextContent(/Qué agente cubre/);
  expect(within(screen.getByRole('region', { name: 'Coberturas del día' }))
    .getByText(/Qué agente cubre cada posición durante su turno/)).toBeInTheDocument();
  expect(screen.queryByText('Punta Cana International Airport')).toBeNull();

  fireEvent.click(within(terminals).getByRole('button', { name: 'Terminal B' }));
  expect(within(terminals).getByRole('button', { name: 'Terminal B' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(terminals).getByRole('button', { name: 'Terminal A' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByRole('region', { name: 'Posiciones de la terminal' })).toHaveTextContent('Terminal B');
  expect(screen.getByRole('region', { name: 'Asignar posiciones' })).toHaveTextContent('Terminal B');

  fireEvent.click(within(views).getByRole('button', { name: 'Configuración' }));
  expect(within(views).getByRole('button', { name: 'Configuración' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(views).getByRole('button', { name: 'Cobertura' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByRole('region', { name: 'Reglas de la terminal' })).toHaveTextContent('Terminal B');
  const attributes = screen.getByRole('region', { name: 'Atributos de las posiciones' });
  expect(within(attributes).getByRole('link', { name: 'Datos maestros' })).toHaveAttribute('href', '/admin-occ/master-data');
  expect(screen.queryByRole('form', { name: 'Asignar posiciones' })).toBeNull();
  // Both choices are the screen's own: nothing is read again.
  expect(loadOccCoverage).toHaveBeenCalledTimes(1);
});

it('offers no «Configuración» to an account that only reads the coverage', async () => {
  loadOccCoverage.mockResolvedValue({ ...board, canAssign: false, canConfigure: false });
  render(<CoverageRoute />);
  const nav = await screen.findByRole('navigation', { name: 'Terminal y vista' });
  expect(within(within(nav).getByRole('group', { name: 'Vista' })).getAllByRole('button').map(button => button.textContent))
    .toEqual(['Cobertura']);
  expect(screen.getByText('Tu acceso permite ver la cobertura, no asignarla.')).toBeInTheDocument();
  expect(screen.queryByRole('form', { name: 'Asignar posiciones' })).toBeNull();
});

it('shows the board as a table and the day coverages as a list', async () => {
  const senior = { ...agent, agentId: 'ag-2', name: 'Mateo Ramp', isJunior: false, hasDriverLicense: true,
    hasBridgeQualification: true, hasAirportPermit: false, isAbsent: true };
  loadOccCoverage.mockResolvedValue({ ...board, agents: [agent, senior],
    stands: [stand('A01', 't-a', { coveredBy: ['Riley Ramp'] }), stand('A02', 't-a', { isActive: false }),
      stand('A03', 't-a', { maxAircraftSize: 'Narrowbody' }), stand('A04', 't-a', { hasBoardingBridge: true }),
      ...board.stands.slice(2)],
    coverages: [{ id: 'cv-1', agentId: 'ag-1', agentName: 'Riley Ramp', terminalId: 't-a', terminalCode: 'A',
      stands: [{ standId: 's-A01', code: 'A01' }, { standId: 's-A03', code: 'A03' }],
      startsAt: '2026-08-19T10:00:00Z', endsAt: '2026-08-19T18:00:00Z', mentorAgentId: 'ag-2', mentorName: 'Mateo Ramp',
      vehicleCode: 'VH-07', isReinforcement: true }] });
  render(<CoverageRoute />);

  // The terminal's stands: a table of six columns, none of them called «Puente».
  const standsRegion = await screen.findByRole('region', { name: 'Posiciones de la terminal' });
  const table = within(standsRegion).getByRole('table', { name: 'Posiciones de la terminal' });
  expect(within(table).getAllByRole('columnheader').map(header => header.textContent))
    .toEqual(['Posición', 'Atributos', 'Cubierta por', 'Cubre', 'Asignada', 'Estado']);
  const rowOf = code => within(table).getByText(code).closest('tr');
  expect(rowOf('A1').querySelector('[data-occ-plate="stand"]').textContent).toBe('A1');
  expect(rowOf('A1')).toHaveTextContent('Riley Ramp');
  expect(rowOf('A2').querySelector('[data-occ-status]')).toHaveAttribute('data-tone', 'muted');
  expect(rowOf('A2')).toHaveTextContent('Desactivada');
  // An attribute is a word with its glyph, never an alarm: «Estrecho» is no longer amber.
  expect(within(rowOf('A3')).getByText('Estrecho').closest('[data-occ-status]')).toHaveAttribute('data-tone', 'neutral');
  expect(within(rowOf('A4')).getByText('Puente').closest('[data-occ-status]')).toHaveAttribute('data-tone', 'neutral');
  expect(rowOf('A4')).toHaveTextContent('Sin agente');
  // A normal stand says nothing in «Estado».
  expect(rowOf('A1').querySelector('[data-occ-status]')).toBeNull();

  // The coverages of the day: one item per agent, with its stands as plates and its window in the identifiers' face.
  const day = screen.getByRole('region', { name: 'Coberturas del día' });
  const [item] = within(within(day).getByRole('list', { name: 'Coberturas del día' })).getAllByRole('listitem');
  expect(within(item).getByText('Riley Ramp').tagName).toBe('STRONG');
  expect(within(item).getByText('Refuerzo').closest('[data-occ-status]')).toHaveAttribute('data-tone', 'neutral');
  expect([...item.querySelectorAll('[data-occ-plate="stand"]')].map(plate => plate.textContent)).toEqual(['A1', 'A3']);
  expect(within(item).getByText('06:00–14:00').closest('.font-mono')).not.toBeNull();
  expect(item).toHaveTextContent('Mateo Ramp');
  expect(item.querySelector('[data-occ-plate="code"]')).toHaveTextContent('VH-07');
  expect(within(item).getByRole('button', { name: 'Liberar' })).toBeInTheDocument();

  // The form: «Agente» by its exact name, the stands by their code (the bridge mark only describes them), and what
  // blocks a coverage asks for attention, never urgency.
  const form = screen.getByRole('form', { name: 'Asignar posiciones' });
  expect(within(form).getByRole('combobox', { name: 'Agente' })).toBeRequired();
  const bridgeStand = within(form).getByRole('button', { name: 'A4' });
  expect(bridgeStand).toHaveAccessibleDescription('con puente');
  expect(bridgeStand).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(bridgeStand);
  expect(bridgeStand).toHaveAttribute('aria-pressed', 'true');
  expect(within(form).getByText('Posiciones (1/3)')).toBeInTheDocument();
  // 10-dic: Riley already covers A1 and A3 for the whole shift and has no bridge qualification for A4, and Mateo is
  // absent and without a current airport permit: neither can be chosen, and each option says why and where it is put
  // right.
  const [riley, mateo] = optionsOf(form, 'Agente');
  expect(riley).toHaveAccessibleName('Riley Ramp 06:00–14:00 · menos de 3 meses, no se puede elegir: Le falta: '
    + 'habilitación de puente (puente en A4). Ya cubre A1, A3 (06:00–14:00). Gestión Humana la registra en '
    + '«Habilitaciones y certificaciones». Para sumarle posiciones, libera esa cobertura en «Coberturas del día» y '
    + 'asígnaselas todas juntas.');
  expect(mateo).toHaveAccessibleName(/^Mateo Ramp .*, no se puede elegir: Le falta: carnet aeroportuario\. Tiene una ausencia aprobada ese día\./);
  choose(form, 'Agente', 'Mateo Ramp');
  expect(within(form).queryByRole('list', { name: 'Condiciones del agente' })).toBeNull();
  expect(within(form).getByRole('button', { name: 'Asignar posiciones' })).toBeDisabled();
  expect(within(form).getByRole('button', { name: 'Asignar posiciones' })).toHaveAccessibleDescription('Elige un agente.');
});

it('shows the conditions of the chosen agent, what blocks a coverage asking for attention, never urgency', async () => {
  const senior = { ...agent, agentId: 'ag-2', name: 'Mateo Ramp', isJunior: false, hasDriverLicense: true,
    hasBridgeQualification: true };
  loadOccCoverage.mockResolvedValue({ ...board, agents: [agent, senior] });
  render(<CoverageRoute />);
  const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
  choose(form, 'Agente', 'Mateo Ramp');
  let conditions = within(form).getByRole('list', { name: 'Condiciones del agente' });
  const toneOf = text => within(conditions).getByText(text).closest('[data-occ-status]').dataset.tone;
  expect(toneOf('Licencia de conducir')).toBe('active');
  expect(toneOf('Habilitado en puente')).toBe('active');
  choose(form, 'Agente', 'Riley Ramp');
  conditions = within(form).getByRole('list', { name: 'Condiciones del agente' });
  expect(toneOf('Menos de 3 meses: va con mentor')).toBe('attention');
  expect(toneOf('Sin licencia de conducir')).toBe('neutral');
  expect(conditions.querySelector('[data-tone="urgent"]')).toBeNull();
  fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
  // 10-dic: what is still missing, said on the button; a mentor who may accompany them frees it.
  const submit = within(form).getByRole('button', { name: 'Asignar posiciones' });
  expect(submit).toBeDisabled();
  expect(submit).toHaveAccessibleDescription('Elige un mentor: Riley Ramp tiene menos de 3 meses.');
  choose(form, 'Mentor', 'Mateo Ramp');
  expect(submit).toBeEnabled();
});

it('shows in the header of each board the legend of the marks it draws (contratos 2.4)', async () => {
  loadOccCoverage.mockResolvedValue({ ...board,
    stands: [stand('A01', 't-a', { hasBoardingBridge: true }), stand('A02', 't-a', { maxAircraftSize: 'Narrowbody' }),
      stand('A03', 't-a', { isActive: false }), ...board.stands.slice(2)],
    coverages: [{ id: 'cv-1', agentId: 'ag-1', agentName: 'Riley Ramp', terminalId: 't-a', terminalCode: 'A',
      stands: [{ standId: 's-A01', code: 'A01' }], startsAt: '2026-08-19T10:00:00Z', endsAt: '2026-08-19T18:00:00Z',
      mentorAgentId: null, mentorName: null, vehicleCode: null, isReinforcement: true }] });
  render(<CoverageRoute />);
  const shapeOf = element => element.querySelector('svg').dataset.shape;
  const entriesOf = legend => within(legend).getAllByRole('listitem')
    .map(item => [item.textContent, item.dataset.tone, shapeOf(item)]);

  // «Posiciones de la terminal»: the legend sits in the board's header, beside its title, with the board's two shapes
  // in order: the hollow circle of an attribute, then the slashed circle of a deactivated stand.
  const stands = await screen.findByRole('region', { name: 'Posiciones de la terminal' });
  const legend = within(stands).getByRole('list', { name: 'Atributos y estado' });
  expect(legend.closest('header')).toContainElement(within(stands).getByRole('heading', { name: 'Posiciones de la terminal' }));
  expect(entriesOf(legend)).toEqual([['Atributo', 'neutral', 'hollow-circle'], ['Desactivada', 'muted', 'slashed-circle']]);
  // Each entry is the shape the board draws for its mark.
  const table = within(stands).getByRole('table', { name: 'Posiciones de la terminal' });
  const pillOf = text => within(table).getByText(text).closest('[data-occ-status]');
  for (const attribute of ['Puente', 'Estrecho']) expect(shapeOf(pillOf(attribute)), attribute).toBe('hollow-circle');
  expect(shapeOf(pillOf('Desactivada'))).toBe('slashed-circle');
  // The legend names the kind of mark: «Puente» stays the only one of the board.
  expect(within(stands).getAllByText('Puente')).toHaveLength(1);

  // «Coberturas del día»: its one mark, «Refuerzo», with the same hollow circle, in its header and not in the list.
  const day = screen.getByRole('region', { name: 'Coberturas del día' });
  const dayLegend = within(day).getByRole('list', { name: 'Tipo de cobertura' });
  expect(dayLegend.closest('header')).toContainElement(within(day).getByRole('heading', { name: 'Coberturas del día' }));
  expect(entriesOf(dayLegend)).toEqual([['Refuerzo', 'neutral', 'hollow-circle']]);
  const items = within(within(day).getByRole('list', { name: 'Coberturas del día' })).getAllByRole('listitem');
  expect(items).toHaveLength(1);
  expect(shapeOf(within(items[0]).getByText('Refuerzo').closest('[data-occ-status]'))).toBe('hollow-circle');
});

it('reads the board again when the frame announces occ_planning, without an observer of its own', async () => {
  // The first read, then the board after another OCC seat covered A01.
  const covered = { ...board, stands: [stand('A01', 't-a', { coveredBy: ['Riley Ramp'] }), ...board.stands.slice(1)] };
  loadOccCoverage.mockResolvedValue(covered).mockResolvedValueOnce(board);
  const view = render(<CoverageRoute />);
  await screen.findByRole('region', { name: 'Posiciones de la terminal' });
  const rowOf = code => within(screen.getByRole('table', { name: 'Posiciones de la terminal' })).getByText(code).closest('tr');
  expect(rowOf('A1')).toHaveTextContent('Sin agente');
  // It listens on the shell's channel, to occ_planning only: the tab's one observer stays the frame's (contratos 2.7).
  expect(shell.subscriptions()).toEqual(['occ_planning']);
  expect(createPrivateWebAccountChangeObserver).not.toHaveBeenCalled();

  // What other modules announce reads nothing here.
  act(() => shell.announce(['mobile_devices', 'operation_messages', 'notifications']));
  expect(loadOccCoverage).toHaveBeenCalledTimes(1);

  // Another OCC seat covered A01: the page reads the day's board again and shows who covers it. A burst of
  // announcements takes one read per window (OCC_COALESCE_MS, CN-11), never one read each.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  act(() => { shell.announce(['occ_planning']); shell.announce(['occ_planning']); shell.announce(['occ_planning']); });
  await act(async () => { vi.advanceTimersByTime(3_000); });
  vi.useRealTimers();
  await waitFor(() => expect(rowOf('A1')).toHaveTextContent('Riley Ramp'));
  expect(loadOccCoverage).toHaveBeenCalledTimes(2);
  // The same station and day, read once more.
  const [first, second] = loadOccCoverage.mock.calls;
  expect(first[0]).toBe(stationId);
  expect(second.slice(0, 2)).toEqual(first.slice(0, 2));

  // Leaving the page stops listening.
  view.unmount();
  expect(shell.subscriptions()).toEqual([]);
});

describe('CoverageRoute in English', () => {
  afterEach(() => act(() => resetLanguageForTests('es')));

  it('renders the coverage in English inside the OCC scope', async () => {
    act(() => resetLanguageForTests('en'));
    loadOccCoverage.mockResolvedValue(board);
    render(<LanguageScope><CoverageRoute /></LanguageScope>);
    expect(await screen.findByRole('heading', { level: 1, name: 'Stand coverage' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Terminal and view' });
    expect(within(nav).getByRole('button', { name: 'Terminal A' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(nav).getByRole('button', { name: 'Coverage' })).toBeInTheDocument();
    const standsRegion = screen.getByRole('region', { name: 'Terminal stands' });
    const table = within(standsRegion).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map(header => header.textContent))
      .toEqual(['Stand', 'Attributes', 'Covered by', 'Covers', 'Assigned', 'State']);
    expect(within(table).getAllByText('No agent')).toHaveLength(2);
    // The legends speak English too, with the pills' own words.
    expect(within(within(standsRegion).getByRole('list', { name: 'Attributes and state' })).getAllByRole('listitem')
      .map(item => item.textContent)).toEqual(['Attribute', 'Deactivated']);
    const day = screen.getByRole('region', { name: 'Coverage of the day' });
    expect(within(day).getByRole('list', { name: 'Coverage type' })).toHaveTextContent('Reinforcement');
    expect(within(day).getByText('No agents are assigned in this terminal yet.')).toBeInTheDocument();
    const form = screen.getByRole('form', { name: 'Assign stands' });
    expect(within(form).getByText('Up to 3 per agent.')).toBeInTheDocument();
    expect(within(form).getByRole('group', { name: 'Hours' })).toHaveTextContent(
      'Optional, within the agent’s shift. Without hours, the coverage lasts their whole shift.');
    expect(within(form).getByRole('button', { name: 'Assign stands' })).toHaveAccessibleDescription(
      'Choose an agent. Choose at least one stand.');
    choose(form, 'Agent', 'Riley Ramp');
    expect(optionsOf(form, 'Agent')[0]).toHaveAccessibleName('Riley Ramp 06:00–14:00 · under 3 months');
    expect(within(form).getByRole('group', { name: 'Available' })).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Someone missing?' })).toBeInTheDocument();
    expect(within(form).getByText('Under 3 months: works with a mentor')).toBeInTheDocument();
    expect(within(form).getByText('Without hours, it covers their whole shift: 06:00–14:00.')).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Assign stands' })).toBeDisabled();
    expect(within(form).getByRole('button', { name: 'Assign stands' })).toHaveAccessibleDescription(
      'Choose at least one stand. Choose a mentor: Riley Ramp has less than 3 months.');
    fireEvent.click(within(nav).getByRole('button', { name: 'Configuration' }));
    expect(screen.getByRole('region', { name: 'Stand attributes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save rules' })).toBeInTheDocument();
    expect(screen.queryByText('Cobertura de posiciones')).toBeNull();
  });

  it('explains the hours, the agents that cannot be chosen and who is missing in English (10-dic)', async () => {
    act(() => resetLanguageForTests('en'));
    const unscoped = { ...agent, agentId: 'ag-4', name: 'Pedro Ramp', employeeNumber: 'DEV-RA-004', isJunior: false,
      terminalIds: ['t-b'], permits: [] };
    loadOccCoverage.mockResolvedValue({ ...board, agents: [{ ...agent, terminalIds: ['t-a'], permits: [] }, unscoped],
      stands: board.stands.map(item => ({ ...item, requiredPermits: [] })),
      unavailableAgents: [{ agentId: 'ag-9', name: 'Sam Ramp', employeeNumber: 'DEV-RA-009', reason: 'no_shift' }] });
    render(<LanguageScope><CoverageRoute /></LanguageScope>);
    const form = await screen.findByRole('form', { name: 'Assign stands' });
    const options = optionsOf(form, 'Agent');
    expect(options[1]).toHaveAccessibleName('Pedro Ramp 06:00–14:00, cannot be chosen: No scope in Terminal A. Human '
      + 'Resources grants it in «Ramp agents» (authorized terminals).');
    const toggle = within(form).getByRole('button', { name: 'Someone missing? 1 not in the list' });
    fireEvent.click(toggle);
    expect(within(within(form).getByRole('list', { name: 'Agents not listed' })).getByRole('listitem'))
      .toHaveTextContent('Sam Ramp · DEV-RA-009: No shift that day.');
    choose(form, 'Agent', 'Riley Ramp');
    const hours = within(form).getByRole('group', { name: 'Hours' });
    fireEvent.change(within(hours).getByLabelText('From'), { target: { value: '12:00' } });
    fireEvent.change(within(hours).getByLabelText('Until'), { target: { value: '16:00' } });
    expect(within(hours).getByRole('alert')).toHaveTextContent('Outside the shift of Riley Ramp (06:00–14:00). Type '
      + 'hours within their shift or leave «From» and «Until» empty.');
    expect(within(form).getByRole('button', { name: 'Assign stands' })).toHaveAccessibleDescription(
      'Choose at least one stand. Fix the hours («From» and «Until»).');
  });
});

// G1 (the professor's review, 2:09-2:13): beside «Cubierta por», for when the coverage is («Cubre») and when and by
// whom OCC assigned it («Asignada»), in the station's time and on 24 hours.
const assignedCoverage = (id, agentName, code, startsAt, endsAt, assignment = {}) => ({ id, agentId: `ag-${id}`, agentName,
  terminalId: 't-a', terminalCode: 'A', stands: [{ standId: `s-${code}`, code }], startsAt, endsAt, mentorAgentId: null,
  mentorName: null, vehicleCode: null, isReinforcement: false, ...assignment });
const riley = assignedCoverage('cv-1', 'Riley Ramp', 'A01', '2026-08-19T10:00:00Z', '2026-08-19T18:00:00Z',
  { assignedAt: '2026-08-19T13:41:00Z', assignedByName: 'Alex Operations' });
const mateo = assignedCoverage('cv-2', 'Mateo Ramp', 'A02', '2026-08-19T14:00:00Z', '2026-08-19T22:00:00Z',
  { assignedAt: '2026-08-19T14:05:00Z', assignedByName: 'Sam Supervisor' });
const assignedBoard = { ...board, coverages: [riley, mateo],
  stands: [stand('A01', 't-a', { coveredBy: ['Riley Ramp'] }), stand('A02', 't-a', { coveredBy: ['Mateo Ramp'] }),
    ...board.stands.slice(2)] };

describe('when each coverage was assigned and what it covers (G1)', () => {
  afterEach(() => vi.useRealTimers());

  const table = () => screen.getByRole('table', { name: 'Posiciones de la terminal' });
  const rowOf = code => within(table()).getByText(code).closest('tr');
  const standOrder = () => [...table().querySelectorAll('[data-occ-plate="stand"]')].map(plate => plate.textContent);
  const dayItems = () => within(within(screen.getByRole('region', { name: 'Coberturas del día' }))
    .getByRole('list', { name: 'Coberturas del día' })).getAllByRole('listitem');

  it('shows «Cubre» and «Asignada» beside «Cubierta por» and in the coverages of the day', async () => {
    loadOccCoverage.mockResolvedValue(assignedBoard);
    render(<CoverageRoute />);
    await screen.findByRole('table', { name: 'Posiciones de la terminal' });
    expect(within(table()).getAllByRole('columnheader').map(header => header.textContent))
      .toEqual(['Posición', 'Atributos', 'Cubierta por', 'Cubre', 'Asignada', 'Estado']);
    // Santo Domingo is UTC−4: 10:00Z is 06:00 at the station.
    expect(rowOf('A1')).toHaveTextContent('Riley Ramp');
    expect(rowOf('A1')).toHaveTextContent('19/08 06:00–14:00');
    expect(rowOf('A1')).toHaveTextContent('19/08/2026 09:41 · Alex Operations');
    expect(rowOf('A2')).toHaveTextContent('19/08 10:00–18:00');
    expect(rowOf('A2')).toHaveTextContent('19/08/2026 10:05 · Sam Supervisor');
    // The read always asks who assigned each coverage; the released ones stay out until asked.
    expect(loadOccCoverage).toHaveBeenCalledWith(stationId, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      expect.objectContaining({ includeReleased: false }));

    const [first] = dayItems();
    expect(first).toHaveTextContent('Riley Ramp');
    expect(within(first).getByText('06:00–14:00')).toBeInTheDocument();
    expect(first).toHaveTextContent('19/08/2026 09:41 · Alex Operations');
  });

  it('sorts by stand or by the most recent assignment, so a new coverage does not fall to the bottom', async () => {
    loadOccCoverage.mockResolvedValue(assignedBoard);
    render(<CoverageRoute />);
    await screen.findByRole('table', { name: 'Posiciones de la terminal' });
    const order = screen.getByRole('group', { name: 'Ordenar' });
    expect(within(order).getByRole('button', { name: 'Posición' })).toHaveAttribute('aria-pressed', 'true');
    expect(standOrder()).toEqual(['A1', 'A2']);
    expect(dayItems().map(item => item.querySelector('strong').textContent)).toEqual(['Riley Ramp', 'Mateo Ramp']);

    fireEvent.click(within(order).getByRole('button', { name: 'Asignación más reciente' }));
    expect(within(order).getByRole('button', { name: 'Asignación más reciente' })).toHaveAttribute('aria-pressed', 'true');
    // Mateo was assigned at 10:05, after Riley at 09:41: his stand and his coverage go first.
    expect(standOrder()).toEqual(['A2', 'A1']);
    expect(dayItems().map(item => item.querySelector('strong').textContent)).toEqual(['Mateo Ramp', 'Riley Ramp']);
    // Choosing the order reads nothing again.
    expect(loadOccCoverage).toHaveBeenCalledTimes(1);
  });

  it('marks the new coverage «Recién asignada» for a few seconds and reads its assignment again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { assignedAt: _at, assignedByName: _by, ...answered } = riley;
    // The command's board does not say who assigned it; the read that follows does.
    const fresh = { ...seniorBoard, coverages: [answered], stands: [stand('A01', 't-a', { coveredBy: ['Riley Ramp'] }),
      ...board.stands.slice(1)] };
    const reread = { ...fresh, coverages: [riley] };
    loadOccCoverage.mockResolvedValueOnce(seniorBoard).mockResolvedValue(reread);
    createOccCoverage.mockResolvedValueOnce(fresh);
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    choose(form, 'Agente', 'Riley Ramp');
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));

    await waitFor(() => expect(rowOf('A1')).toHaveTextContent('Recién asignada'));
    expect(within(rowOf('A1')).getByText('Recién asignada').closest('[data-occ-status]')).toHaveAttribute('data-tone', 'active');
    expect(dayItems()[0]).toHaveTextContent('Recién asignada');
    await waitFor(() => expect(rowOf('A1')).toHaveTextContent('19/08/2026 09:41 · Alex Operations'));
    expect(loadOccCoverage).toHaveBeenCalledTimes(2);
    expect(rowOf('A2')).not.toHaveTextContent('Recién asignada');

    act(() => { vi.advanceTimersByTime(10_000); });
    expect(rowOf('A1')).not.toHaveTextContent('Recién asignada');
    expect(rowOf('A1')).toHaveTextContent('19/08/2026 09:41 · Alex Operations');
  });

  it('shows the released coverages of the day with when and by whom, when asked', async () => {
    const released = { ...assignedCoverage('cv-0', 'Pedro Guzmán', 'A02', '2026-08-19T10:00:00Z', '2026-08-19T18:00:00Z',
      { assignedAt: '2026-08-19T12:30:00Z', assignedByName: 'Alex Operations' }),
    releasedAt: '2026-08-19T14:02:00Z', releasedByName: 'Sam Supervisor' };
    loadOccCoverage.mockImplementation((_station, _date, options) => Promise.resolve(options?.includeReleased
      ? { ...assignedBoard, releasedCoverages: [released] } : assignedBoard));
    render(<CoverageRoute />);
    await screen.findByRole('table', { name: 'Posiciones de la terminal' });
    expect(dayItems()).toHaveLength(2);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Mostrar liberadas' }));
    await waitFor(() => expect(dayItems()).toHaveLength(3));
    expect(loadOccCoverage).toHaveBeenLastCalledWith(stationId, expect.any(String),
      expect.objectContaining({ includeReleased: true }));
    const item = dayItems().find(row => row.textContent.includes('Pedro Guzmán'));
    expect(item).toHaveTextContent('Liberada el 19/08/2026 10:02 por Sam Supervisor');
    expect(item).toHaveTextContent('19/08/2026 08:30 · Alex Operations');
    expect(within(item).getByText('Liberada').closest('[data-occ-status]')).toHaveAttribute('data-tone', 'muted');
    // A released coverage is history: it is not released again and covers no stand.
    expect(within(item).queryByRole('button', { name: 'Liberar' })).toBeNull();
    expect(rowOf('A2')).not.toHaveTextContent('Pedro Guzmán');
    expect(within(screen.getByRole('list', { name: 'Tipo de cobertura' })).getAllByRole('listitem')
      .map(entry => entry.textContent)).toEqual(['Refuerzo', 'Liberada']);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Mostrar liberadas' }));
    await waitFor(() => expect(dayItems()).toHaveLength(2));
  });
});

it('lists the stands in natural order on the board, the form and each coverage row', async () => {
  const codes = ['A10', 'A01', 'A3', 'A11', 'A02', 'A9'];
  loadOccCoverage.mockResolvedValue({ ...board, stands: codes.map(code => stand(code, 't-a')),
    coverages: [{ id: 'cv-9', agentId: 'ag-1', agentName: 'Riley Ramp', terminalId: 't-a', terminalCode: 'A',
      stands: [{ standId: 's-A10', code: 'A10' }, { standId: 's-A9', code: 'A9' }], startsAt: '2026-08-19T10:00:00Z',
      endsAt: '2026-08-19T18:00:00Z', mentorAgentId: null, mentorName: null, vehicleCode: null, isReinforcement: false }] });
  render(<CoverageRoute />);
  const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
  // Shown as the map draws them (N27): the seed's A01 and A02 are A1 and A2.
  const natural = ['A1', 'A2', 'A3', 'A9', 'A10', 'A11'];
  expect(within(form).getAllByRole('button').map(button => button.textContent).filter(text => natural.includes(text)))
    .toEqual(natural);
  const day = await screen.findByRole('region', { name: 'Coberturas del día' });
  const row = within(day).getByText('Riley Ramp').closest('[data-occ-row]');
  expect(within(row).getByText('A9').compareDocumentPosition(within(row).getByText('A10')) & Node.DOCUMENT_POSITION_FOLLOWING)
    .toBeTruthy();
});

it('shows every stand by the code the map draws, without its zero padding, and sends its id (N27)', async () => {
  // The seed's A01 and A02 are the plan's A1 and A2; a code with separators is shown as typed.
  const padded = { ...seniorBoard,
    stands: [stand('A01', 't-a', { hasBoardingBridge: true }), stand('A02', 't-a'), stand('E2E-XXXX-1', 't-a'),
      stand('B01', 't-b')],
    constraints: [{ id: 'c-1', standId: 's-A01', standCode: 'A01', affectedStandId: 's-A02', affectedStandCode: 'A02',
      kind: 'Cancels' }],
    coverages: [{ id: 'cv-1', agentId: 'ag-9', agentName: 'Sam Ramp', terminalId: 't-a', terminalCode: 'A',
      stands: [{ standId: 's-A01', code: 'A01' }, { standId: 's-A02', code: 'A02' }], startsAt: '2026-08-19T10:00:00Z',
      endsAt: '2026-08-19T18:00:00Z', mentorAgentId: null, mentorName: null, vehicleCode: null, isReinforcement: false }] };
  loadOccCoverage.mockResolvedValue(padded);
  createOccCoverage.mockResolvedValueOnce(padded);
  render(<CoverageRoute />);
  const plates = region => [...region.querySelectorAll('[data-occ-plate="stand"]')].map(plate => plate.textContent);

  const table = await screen.findByRole('table', { name: 'Posiciones de la terminal' });
  expect(plates(table)).toEqual(['A1', 'A2', 'E2E-XXXX-1']);
  expect(plates(screen.getByRole('list', { name: 'Coberturas del día' }))).toEqual(['A1', 'A2']);
  const form = screen.getByRole('form', { name: 'Asignar posiciones' });
  // The bridge mark describes a stand, and so does who covers it (10-dic): Sam's coverage that day, by the code shown.
  expect(within(form).getByRole('button', { name: 'A1' }))
    .toHaveAccessibleDescription('con puente Cubierta por Sam Ramp de 06:00 a 14:00');
  expect(plates(within(form).getByRole('list', { name: 'Ya cubiertas ese día' }))).toEqual(['A1', 'A2']);
  expect(within(form).getByRole('button', { name: 'E2E-XXXX-1' })).toBeInTheDocument();
  expect(within(form).queryByRole('button', { name: /^A0/ })).toBeNull();
  // The command names the stands by their ids, never by the code on screen.
  choose(form, 'Agente', 'Riley Ramp');
  fireEvent.click(within(form).getByRole('button', { name: 'E2E-XXXX-1' }));
  fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
  await waitFor(() => expect(within(form).getByRole('combobox', { name: 'Agente' })).toHaveValue(''));
  expect(createOccCoverage).toHaveBeenCalledWith(expect.objectContaining({ standIds: ['s-E2E-XXXX-1'] }),
    { idempotencyKey: expect.any(String) });

  fireEvent.click(screen.getByRole('button', { name: 'Configuración' }));
  const attributes = screen.getByRole('region', { name: 'Atributos de las posiciones' });
  expect(plates(attributes)).toEqual(['A1', 'A2', 'E2E-XXXX-1']);
  expect(within(attributes).getByRole('combobox', { name: 'Tamaño máximo de A1' })).toBeInTheDocument();
  const combined = screen.getByRole('region', { name: 'Posiciones combinadas' });
  expect(plates(combined)).toEqual(['A1', 'A2']);
  const when = within(combined).getByRole('combobox', { name: 'Si se ocupa' });
  expect(within(when).getAllByRole('option').map(option => option.textContent).slice(1))
    .toEqual(['A1', 'A2', 'B1', 'E2E-XXXX-1']);
  fireEvent.change(when, { target: { value: 's-A01' } });
  expect(when).toHaveDisplayValue('A1');
});

describe('the form follows the assignment rules before it is sent (CN-11)', () => {
  const four = { ...board, terminals: [terminalA], agents: [agent, { ...agent, agentId: 'ag-2', name: 'Mateo Ramp', isJunior: false }],
    stands: [stand('A01', 't-a'), stand('A02', 't-a'), stand('A03', 't-a'), stand('A04', 't-a')] };

  it('stops at the terminal maximum and asks for the vehicle from the third stand', async () => {
    loadOccCoverage.mockResolvedValue(four);
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    choose(form, 'Agente', 'Mateo Ramp');
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    fireEvent.click(within(form).getByRole('button', { name: 'A2' }));
    expect(within(form).queryByLabelText('Vehículo asignado')).toBeNull();
    fireEvent.click(within(form).getByRole('button', { name: 'A3' }));
    // More than two stands: the vehicle and why, before anything is sent.
    expect(within(form).getByLabelText('Vehículo asignado'))
      .toHaveAccessibleDescription(/Con más de 2 posiciones .* licencia de conducir y un vehículo asignado/);
    // At the maximum (3) the other stands cannot be chosen, and the form says why.
    const fourth = within(form).getByRole('button', { name: 'A4' });
    expect(fourth).toBeDisabled();
    expect(fourth).toHaveAccessibleDescription(/máximo de 3 posiciones por agente/);
    fireEvent.click(fourth);
    expect(within(form).getByText('Posiciones (3/3)')).toBeInTheDocument();
    // Removing one frees the others again.
    fireEvent.click(within(form).getByRole('button', { name: 'A3' }));
    expect(within(form).getByRole('button', { name: 'A4' })).toBeEnabled();
    expect(createOccCoverage).not.toHaveBeenCalled();
  });

  it('starts over with another agent: no stands and no mentor of the previous one', async () => {
    loadOccCoverage.mockResolvedValue(four);
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    choose(form, 'Agente', 'Riley Ramp');
    choose(form, 'Mentor', 'Mateo Ramp');
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    fireEvent.click(within(form).getByRole('button', { name: 'A2' }));
    choose(form, 'Agente', 'Mateo Ramp');
    expect(within(form).getByText('Posiciones (0/3)')).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'A1' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(form).queryByRole('combobox', { name: 'Mentor' })).toBeNull();
  });

  it('keeps what was chosen while «Agente» is left empty, until another agent is chosen', async () => {
    const three = { ...four, agents: [...four.agents, { ...four.agents[1], agentId: 'ag-3', name: 'Lucía Ramp' }] };
    loadOccCoverage.mockResolvedValue(three);
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    const field = choose(form, 'Agente', 'Riley Ramp');
    choose(form, 'Mentor', 'Mateo Ramp');
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    // A name typed to look someone up, and the field left without choosing: nobody is chosen, nothing else is lost.
    const lookUp = () => {
      act(() => field.focus());
      fireEvent.change(field, { target: { value: 'Nadie así' } });
      act(() => field.blur());
      expect(within(form).getByText('Elige una opción de la lista.')).toBeInTheDocument();
      expect(within(form).queryByRole('list', { name: 'Condiciones del agente' })).toBeNull();
    };
    lookUp();
    expect(within(form).getByText('Posiciones (1/3)')).toBeInTheDocument();
    choose(form, 'Agente', 'Riley Ramp');
    expect(within(form).getByText('Posiciones (1/3)')).toBeInTheDocument();
    expect(within(form).getByRole('combobox', { name: 'Mentor' })).toHaveValue('Mateo Ramp');
    expect(within(form).getByRole('button', { name: 'Asignar posiciones' })).toBeEnabled();
    // Someone else, also through an empty field, starts over.
    lookUp();
    choose(form, 'Agente', 'Lucía Ramp');
    expect(within(form).getByText('Posiciones (0/3)')).toBeInTheDocument();
    expect(within(form).queryByRole('combobox', { name: 'Mentor' })).toBeNull();
  });

  it('starts over with another agent when a re-read no longer lists the one chosen', async () => {
    const lucia = { ...four.agents[1], agentId: 'ag-3', name: 'Lucía Ramp' };
    const three = { ...four, agents: [...four.agents, lucia] };
    // Gestión Humana removed Riley's shift meanwhile: the read after the refusal no longer lists them.
    loadOccCoverage.mockResolvedValueOnce(three).mockResolvedValue({ ...three, agents: three.agents.slice(1) });
    createOccCoverage.mockRejectedValueOnce(Object.assign(new Error('La cobertura no cumple las reglas de asignación.'),
      { status: 422, code: 'coverage_rejected', reasons: ['shift_not_covering'], missingPermits: [] }));
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    const field = choose(form, 'Agente', 'Riley Ramp');
    choose(form, 'Mentor', 'Mateo Ramp');
    for (const code of ['A1', 'A2']) fireEvent.click(within(form).getByRole('button', { name: code }));
    fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
    await waitFor(() => expect(field).toHaveValue(''));
    // The refusal and what was chosen for Riley stay until someone else is chosen.
    expect(within(form).getByText(/^No se asignaron las posiciones A1, A2 a Riley Ramp/)).toBeInTheDocument();
    expect(within(form).getByText('Posiciones (2/3)')).toBeInTheDocument();
    choose(form, 'Agente', 'Lucía Ramp');
    expect(within(form).getByText('Posiciones (0/3)')).toBeInTheDocument();
    expect(within(form).queryByRole('combobox', { name: 'Mentor' })).toBeNull();
    expect(within(form).queryByText(/^No se asignaron las posiciones/)).toBeNull();
  });

  // 11-dic: a field never goes empty on its own without a word.
  it.each([
    { field: 'Agente', left: ['ag-3'], gone: { agentId: 'ag-1', name: 'Riley Ramp', reason: 'no_shift' },
      note: 'Riley Ramp ya no aparece en la lista: Sin turno ese día.', missing: /Elige un agente\./ },
    { field: 'Mentor', left: ['ag-1', 'ag-3'], gone: { agentId: 'ag-2', name: 'Mateo Ramp', reason: 'absent' },
      note: 'Mateo Ramp ya no aparece en la lista: Sin turno: ausencia aprobada ese día.',
      missing: 'Elige un mentor: Riley Ramp tiene menos de 3 meses.' },
  ])('says whom a live re-read took off «$field», and why, until someone else is chosen', async ({ field, left, gone, note, missing }) => {
    const three = { ...four, agents: [...four.agents, { ...four.agents[1], agentId: 'ag-3', name: 'Lucía Ramp' }],
      unavailableAgents: [] };
    loadOccCoverage.mockResolvedValueOnce(three)
      .mockResolvedValue({ ...three, agents: three.agents.filter(item => left.includes(item.agentId)),
        unavailableAgents: [{ ...gone, employeeNumber: 'DEV-RA-00X' }] });
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    choose(form, 'Agente', 'Riley Ramp');
    choose(form, 'Mentor', 'Mateo Ramp');
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    expect(within(form).getByRole('button', { name: 'Asignar posiciones' })).toBeEnabled();
    expect(within(form).queryByText(/ya no aparece en la lista/)).toBeNull();
    // Gestión Humana changed the shifts: the frame announces it and the board is read again, with nothing pressed.
    act(() => shell.announce(['occ_planning']));
    expect(await within(form).findByText(note, {}, { timeout: 5_000 })).toHaveAttribute('role', 'status');
    expect(within(form).getByRole('combobox', { name: field })).toHaveValue('');
    expect(within(form).getByRole('button', { name: 'Asignar posiciones' })).toHaveAccessibleDescription(missing);
    choose(form, field, 'Lucía Ramp');
    expect(within(form).queryByText(/ya no aparece en la lista/)).toBeNull();
  }, 15_000);

  it('names whom a re-read dropped with the rule of the list when the board does not say why', async () => {
    // An API before 10-dic (no unavailableAgents), or an agent who is no longer an active ramp agent of the station.
    loadOccCoverage.mockResolvedValueOnce(four).mockResolvedValue({ ...four, agents: four.agents.slice(1) });
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    choose(form, 'Agente', 'Riley Ramp');
    act(() => shell.announce(['occ_planning']));
    expect(await within(form).findByText('Riley Ramp ya no aparece en la lista, que solo trae a los agentes de rampa '
      + 'activos con turno ese día en una terminal activa de la estación.', {}, { timeout: 5_000 })).toBeInTheDocument();
  }, 15_000);

  it('keeps a valid selection after a refused assignment', async () => {
    // Mateo drives: with a vehicle, three stands are his to take.
    const licensed = { ...four, agents: [agent, { ...four.agents[1], hasDriverLicense: true }] };
    loadOccCoverage.mockResolvedValue(licensed);
    // A coverage of his the board cannot show (another station): only the server sees it.
    createOccCoverage.mockRejectedValueOnce(Object.assign(new Error('La cobertura no cumple las reglas de asignación.'),
      { status: 422, code: 'coverage_rejected', reasons: ['agent_overlap'] }));
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    choose(form, 'Agente', 'Mateo Ramp');
    for (const code of ['A1', 'A2', 'A3']) fireEvent.click(within(form).getByRole('button', { name: code }));
    fireEvent.change(within(form).getByLabelText('Vehículo asignado'), { target: { value: 'VH-07' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
    await waitFor(() => expect(createOccCoverage).toHaveBeenCalled());
    expect(createOccCoverage.mock.calls[0][0]).toMatchObject({ vehicleCode: 'VH-07' });
    // The refusal names the stands, the agent and the hours, and what the board could not show (10-dic).
    expect(await screen.findByText('No se asignaron las posiciones A1, A2, A3 a Mateo Ramp (06:00–14:00).'))
      .toBeInTheDocument();
    expect(screen.getByText('Mateo Ramp no puede tomar esta cobertura. Ya tiene otra cobertura que se cruza con '
      + '06:00–14:00 y que esta vista no mostraba: de otra estación, del día siguiente o recién asignada.')).toBeInTheDocument();
    // The board is read again before a new intent.
    await waitFor(() => expect(loadOccCoverage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(form).getByRole('button', { name: 'Asignar posiciones' })).toBeEnabled());
    expect(within(form).getByText('Posiciones (3/3)')).toBeInTheDocument();
    expect(within(form).getAllByRole('button', { pressed: true })).toHaveLength(3);
  });
});

describe('who can take the coverage, for the hours typed (10-dic)', () => {
  // A read with includeEligibility: each agent's terminal scope and permits, the permits each stand requires and who
  // has no shift. Santo Domingo is UTC−4: Riley works 06:00–14:00, Mateo 14:00–22:00, Lucía 06:00–14:00 in terminal B
  // (with scope in A too) and Pedro 06:00–14:00 without scope in A.
  const withEligibility = (extra = {}) => ({ ...agent, isJunior: false, terminalIds: ['t-a'], permits: [], ...extra });
  const people = [
    withEligibility(),
    withEligibility({ agentId: 'ag-2', name: 'Mateo Ramp', employeeNumber: 'DEV-RA-002',
      shiftStartsAt: '2026-08-19T18:00:00Z', shiftEndsAt: '2026-08-20T02:00:00Z' }),
    withEligibility({ agentId: 'ag-3', name: 'Lucía Ramp', employeeNumber: 'DEV-RA-003', terminalId: 't-b',
      terminalCode: 'B', terminalIds: ['t-a', 't-b'] }),
    withEligibility({ agentId: 'ag-4', name: 'Pedro Ramp', employeeNumber: 'DEV-RA-004', terminalIds: ['t-b'] }),
  ];
  const unavailableAgents = [
    { agentId: 'ag-9', name: 'Sam Ramp', employeeNumber: 'DEV-RA-009', reason: 'no_shift' },
    { agentId: 'ag-10', name: 'Noa Ramp', employeeNumber: 'DEV-RA-010', reason: 'previous_day_shift',
      shiftStartsAt: '2026-08-19T02:00:00Z', shiftEndsAt: '2026-08-19T10:00:00Z', terminalCode: 'A' },
  ];
  const read = { ...board, agents: people, stands: board.stands.map(item => ({ ...item, requiredPermits: [] })),
    unavailableAgents };
  const valuesOf = options => options.map(option => [option.dataset.value, option.getAttribute('aria-disabled')]);
  const missingToggle = form => within(form).getByRole('button', { name: /^¿Falta alguien\?/ });
  const missingList = form => within(within(form).getByRole('list', { name: 'Agentes que no aparecen' }))
    .getAllByRole('listitem').map(item => item.textContent);
  const hoursOf = form => {
    const hours = within(form).getByRole('group', { name: 'Horario' });
    return { hours, from: within(hours).getByLabelText('Desde'), until: within(hours).getByLabelText('Hasta') };
  };
  const type = (field, value) => fireEvent.change(field, { target: { value } });

  it('lists first who is available for the hours typed and says who is missing and why', async () => {
    const access = administratorAccess('operations', DepartmentPermissionCodes.operations);
    loadOccCoverage.mockResolvedValue(read);
    createOccCoverage.mockResolvedValueOnce(read);
    render(<DepartmentAccessProvider initialAccess={access} observe={false}><CoverageRoute /></DepartmentAccessProvider>);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    // Without hours, everyone on shift that day: Lucía's shift is in B, with scope in A; Pedro has no scope in A.
    const options = optionsOf(form, 'Agente');
    expect(valuesOf(options)).toEqual([['ag-1', null], ['ag-2', null], ['ag-3', null], ['ag-4', 'true']]);
    expect(options[2]).toHaveAccessibleName('Lucía Ramp 06:00–14:00 · Terminal B');
    expect(options[3]).toHaveAccessibleName('Pedro Ramp 06:00–14:00, no se puede elegir: No tiene alcance en la '
      + 'Terminal A. Gestión Humana se lo da en «Agentes de rampa» (terminales autorizadas).');
    expect(within(form).getByRole('group', { name: 'Disponibles' })).toHaveTextContent('Lucía Ramp');
    expect(within(form).getByRole('group', { name: 'Con turno, les falta algo' })).toHaveTextContent('Pedro Ramp');

    // «¿Falta alguien?» says how many are not in the list and, unfolded, why each one is not.
    const toggle = missingToggle(form);
    expect(toggle).toHaveTextContent('¿Falta alguien? 2 fuera de la lista');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(form).queryByRole('list', { name: 'Agentes que no aparecen' })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(missingList(form)).toEqual(['Sam Ramp · DEV-RA-009: Sin turno ese día.', 'Noa Ramp · DEV-RA-010: Su turno de '
      + 'noche empezó el día anterior (22:00–06:00 (+1), Terminal A): se cubre en la fecha 18/08/2026.']);
    expect(within(form).getByText(/^Los turnos los programa Gestión Humana en «Horarios y disponibilidad»/))
      .toBeInTheDocument();
    expect(within(form).getByRole('link', { name: 'Abrir Planificación' }))
      .toHaveAttribute('href', '/admin-occ/planning?date=2026-08-19');

    // With hours, only those whose shift holds them; the others join the missing, with their shift.
    const { from, until } = hoursOf(form);
    type(from, '15:00');
    type(until, '18:00');
    expect(valuesOf(optionsOf(form, 'Agente'))).toEqual([['ag-2', null]]);
    expect(missingToggle(form)).toHaveTextContent('¿Falta alguien? 5 fuera de la lista para ese horario');
    expect(missingList(form).slice(0, 3)).toEqual(['Riley Ramp · DEV-RA-001: Turno 06:00–14:00: no cubre 15:00–18:00.',
      'Lucía Ramp · DEV-RA-003: Turno 06:00–14:00: no cubre 15:00–18:00.',
      'Pedro Ramp · DEV-RA-004: Turno 06:00–14:00: no cubre 15:00–18:00.']);
    // Hours nobody's shift holds: the open list says so (the combobox may also say it to a screen reader apart).
    type(from, '23:00');
    type(until, '23:30');
    expect(within(form).getAllByText('Nadie tiene turno en ese horario.')
      .some(text => text.closest('[data-combobox-popup]'))).toBe(true);
    expect(missingToggle(form)).toHaveTextContent('¿Falta alguien? 6 fuera de la lista para ese horario');

    // The hours typed are the coverage's window, sent as instants.
    type(from, '15:00');
    type(until, '18:00');
    choose(form, 'Agente', 'Mateo Ramp');
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
    await waitFor(() => expect(createOccCoverage).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'ag-2',
      date: '2026-08-19', standIds: ['s-A01'], startsAt: '2026-08-19T19:00:00.000Z', endsAt: '2026-08-19T22:00:00.000Z' }),
    { idempotencyKey: expect.any(String) }));
    // They were that coverage's: the next one starts without hours.
    await screen.findByText('Posición A1 asignada a Mateo Ramp.');
    expect(from).toHaveValue('');
    expect(until).toHaveValue('');
  });

  it('leaves to the server a stand still covered by someone who no longer works the ramp', async () => {
    const coveredBy = agentId => ({ ...read, coverages: [{ id: 'cv-9', agentId, agentName: 'Gus Ramp', terminalId: 't-a',
      terminalCode: 'A', stands: [{ standId: 's-A01', code: 'A01' }], startsAt: '2026-08-19T10:00:00Z',
      endsAt: '2026-08-19T18:00:00Z', mentorAgentId: null, mentorName: null, vehicleCode: null, isReinforcement: false }] });
    const takeA1 = async () => {
      render(<CoverageRoute />);
      const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
      choose(form, 'Agente', 'Riley Ramp');
      fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
      return within(form).getByRole('button', { name: 'Asignar posiciones' });
    };
    // Neither on the list nor among those the board says are not on it: the server takes no account of him.
    loadOccCoverage.mockResolvedValue(coveredBy('ag-gone'));
    const submit = await takeA1();
    expect(submit).toBeEnabled();
    // Who covers it is still said.
    expect(screen.getByText('Cubierta por Gus Ramp hasta 14:00')).toBeInTheDocument();
    cleanup();
    // Sam, whom the board knows (no shift that day), does take the stand.
    loadOccCoverage.mockResolvedValue(coveredBy('ag-9'));
    expect(await takeA1()).toBeDisabled();
  });

  it('sends no hours without them: the coverage is the agent’s whole shift', async () => {
    loadOccCoverage.mockResolvedValue(read);
    createOccCoverage.mockResolvedValueOnce(read);
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    const { hours } = hoursOf(form);
    expect(hours).toHaveTextContent('Opcional, dentro del turno del agente. Sin horas, la cobertura dura todo su turno.');
    choose(form, 'Agente', 'Riley Ramp');
    expect(hours).toHaveTextContent('Sin horas, cubre todo su turno: 06:00–14:00.');
    expect(within(form).getByLabelText(/^Refuerzo \(segundo agente en posiciones ya cubiertas; si es solo por unas horas/))
      .not.toBeChecked();
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
    await waitFor(() => expect(createOccCoverage).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'ag-1',
      startsAt: null, endsAt: null }), { idempotencyKey: expect.any(String) }));
  });

  it('warns about the hours in the field before anything is sent', async () => {
    loadOccCoverage.mockResolvedValue(read);
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    const { hours, from, until } = hoursOf(form);
    const submit = within(form).getByRole('button', { name: 'Asignar posiciones' });
    choose(form, 'Agente', 'Riley Ramp');
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    expect(submit).toBeEnabled();
    // One of the two: the API takes both or neither.
    type(from, '08:00');
    expect(within(hours).getByRole('status')).toHaveTextContent('Escribe también la hora de fin («Hasta»).');
    expect(submit).toBeDisabled();
    expect(submit).toHaveAccessibleDescription('Corrige el horario («Desde» y «Hasta»).');
    // Outside the chosen agent's shift, which it names; the field that leaves it is the one marked.
    type(until, '16:00');
    expect(within(hours).getByRole('alert')).toHaveTextContent('Fuera del turno de Riley Ramp (06:00–14:00). Escribe '
      + 'horas dentro de su turno o deja vacíos «Desde» y «Hasta».');
    expect(until).toHaveAttribute('aria-invalid', 'true');
    expect(from).not.toHaveAttribute('aria-invalid');
    expect(until).toHaveAccessibleDescription(/Fuera del turno de Riley Ramp/);
    // The kept agent says it too, in the list.
    expect(optionsOf(form, 'Agente')[0]).toHaveAccessibleName(/Su turno, 06:00–14:00, no cubre 08:00–16:00\.$/);
    // The same time, an end earlier on the clock past 16 h, more than 16 h.
    type(until, '08:00');
    expect(within(hours).getByRole('alert')).toHaveTextContent('«Hasta» debe ser posterior a «Desde».');
    type(until, '07:00');
    expect(within(hours).getByRole('alert')).toHaveTextContent('«Hasta» es anterior a «Desde»: si termina al día '
      + 'siguiente duraría 23 h, y el máximo es 16 h.');
    type(from, '05:00');
    type(until, '23:00');
    expect(within(hours).getByRole('alert')).toHaveTextContent('Dura 18 h y el máximo es 16 h.');
    expect(submit).toBeDisabled();
    // Inside the shift: nothing to say, and the button can be pressed.
    type(from, '08:00');
    type(until, '12:00');
    expect(within(hours).queryByRole('alert')).toBeNull();
    expect(within(hours).getByRole('status')).toBeEmptyDOMElement();
    expect(from).not.toHaveAttribute('aria-invalid');
    expect(until).not.toHaveAttribute('aria-invalid');
    expect(submit).toBeEnabled();
    expect(createOccCoverage).not.toHaveBeenCalled();
  });

  it('says when the hours end the next day, inside a night shift', async () => {
    const night = withEligibility({ agentId: 'ag-5', name: 'Nora Ramp', employeeNumber: 'DEV-RA-005',
      shiftStartsAt: '2026-08-20T02:00:00Z', shiftEndsAt: '2026-08-20T10:00:00Z' });
    loadOccCoverage.mockResolvedValue({ ...read, agents: [night] });
    createOccCoverage.mockResolvedValueOnce({ ...read, agents: [night] });
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    const { hours, from, until } = hoursOf(form);
    choose(form, 'Agente', 'Nora Ramp');
    expect(hours).toHaveTextContent('Sin horas, cubre todo su turno: 22:00–06:00 (+1).');
    type(from, '23:00');
    type(until, '03:00');
    expect(within(hours).getByRole('status')).toHaveTextContent('Termina al día siguiente (+1).');
    // A time after midnight is the next day's, within the night shift.
    type(from, '01:00');
    expect(within(hours).getByRole('status')).toHaveTextContent('Es del día siguiente (+1), dentro de su turno de noche.');
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
    await waitFor(() => expect(createOccCoverage).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'ag-5',
      startsAt: '2026-08-20T05:00:00.000Z', endsAt: '2026-08-20T07:00:00.000Z' }), { idempotencyKey: expect.any(String) }));
  });

  it('lists the agents of the other terminal too, their scope left to the server on an API before 10-dic', async () => {
    // No terminalIds, unavailableAgents or requiredPermits: what the API answered before 10-dic.
    const bridged = { ...agent, agentId: 'ag-2', name: 'Mateo Ramp', employeeNumber: 'DEV-RA-002', isJunior: false,
      hasBridgeQualification: true };
    const inB = { ...agent, agentId: 'ag-3', name: 'Lucía Ramp', employeeNumber: 'DEV-RA-003', isJunior: false,
      terminalId: 't-b', terminalCode: 'B', hasBridgeQualification: true };
    loadOccCoverage.mockResolvedValue({ ...board, agents: [agent, bridged, inB] });
    render(<CoverageRoute />);
    let form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    expect(valuesOf(optionsOf(form, 'Agente'))).toEqual([['ag-1', null], ['ag-2', null], ['ag-3', null]]);
    expect(within(form).getByRole('group', { name: 'Turno en otra terminal (su alcance se comprueba al asignar)' }))
      .toHaveTextContent('Lucía Ramp');
    // Without the board saying who has no shift, the general rule.
    fireEvent.click(missingToggle(form));
    expect(missingToggle(form)).toHaveTextContent(/^¿Falta alguien\?$/);
    expect(within(form).getByText('La lista solo trae a los agentes de rampa activos con turno ese día en una terminal '
      + 'activa de la estación.')).toBeInTheDocument();
    expect(within(form).queryByRole('list', { name: 'Agentes que no aparecen' })).toBeNull();
    // Without access to Planificación, no link to it.
    expect(within(form).queryByRole('link', { name: 'Abrir Planificación' })).toBeNull();

    // Terminal B no longer lists everyone as it did: it requires the bridge qualification, which Riley lacks.
    fireEvent.click(screen.getByRole('button', { name: 'Terminal B' }));
    form = screen.getByRole('form', { name: 'Asignar posiciones' });
    const options = optionsOf(form, 'Agente');
    expect(valuesOf(options)).toEqual([['ag-3', null], ['ag-2', null], ['ag-1', 'true']]);
    expect(options[1]).toHaveAccessibleName('Mateo Ramp 06:00–14:00 · Terminal A');
    expect(options[2]).toHaveAccessibleName('Riley Ramp 06:00–14:00 · menos de 3 meses · Terminal A, no se puede '
      + 'elegir: Le falta: habilitación de puente (la exige la Terminal B). Gestión Humana la registra en «Habilitaciones '
      + 'y certificaciones».');
  });

  it('keeps what the last read said of each agent after a command, until the board is read again', async () => {
    const plain = item => {
      const copy = { ...item };
      delete copy.terminalIds;
      delete copy.permits;
      return copy;
    };
    // The board a command answers: without the keys of a read with includeEligibility.
    const answered = { ...board, agents: people.map(plain),
      stands: [stand('A01', 't-a', { coveredBy: ['Riley Ramp'] }), ...board.stands.slice(1)],
      coverages: [{ id: 'cv-1', agentId: 'ag-1', agentName: 'Riley Ramp', terminalId: 't-a', terminalCode: 'A',
        stands: [{ standId: 's-A01', code: 'A01' }], startsAt: '2026-08-19T10:00:00Z', endsAt: '2026-08-19T18:00:00Z',
        mentorAgentId: null, mentorName: null, vehicleCode: null, isReinforcement: false }] };
    // The read after the command does not answer in this case.
    loadOccCoverage.mockResolvedValueOnce(read).mockReturnValueOnce(new Promise(() => {}));
    createOccCoverage.mockResolvedValueOnce(answered);
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    choose(form, 'Agente', 'Riley Ramp');
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
    expect(await screen.findByText('Posición A1 asignada a Riley Ramp.')).toBeInTheDocument();
    await waitFor(() => expect(loadOccCoverage).toHaveBeenCalledTimes(2));
    const options = optionsOf(form, 'Agente');
    expect(valuesOf(options)).toEqual([['ag-2', null], ['ag-3', null], ['ag-1', 'true'], ['ag-4', 'true']]);
    expect(options[2]).toHaveAccessibleName(/Ya cubre A1 \(06:00–14:00\)\./);
    expect(options[3]).toHaveAccessibleName(/No tiene alcance en la Terminal A\./);
    expect(missingToggle(form)).toHaveTextContent('¿Falta alguien? 2 fuera de la lista');
  });
});

// 10 de diciembre de 2026: no button stays silent, a refusal names the stand, the agent and the hours, the messages say
// what really happened, and every state of the screen says what it shows.
describe('nothing left unsaid: buttons, named refusals, messages and states (10-dic)', () => {
  // Lucía covers some stands of terminal A; she is not on shift at the station this day (another seat assigned her).
  const lucia = (codes, startsAt, endsAt) => ({ id: 'cv-7', agentId: 'ag-7', agentName: 'Lucía Ramp', terminalId: 't-a',
    terminalCode: 'A', stands: codes.map(code => ({ standId: `s-${code}`, code })), startsAt, endsAt, mentorAgentId: null,
    mentorName: null, vehicleCode: null, isReinforcement: false });
  const refused = (reasons, message = 'La cobertura no cumple las reglas de asignación.') => Object.assign(new Error(message),
    { status: 422, code: 'coverage_rejected', reasons, missingPermits: [] });
  const takeA1 = form => {
    choose(form, 'Agente', 'Riley Ramp');
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
  };

  it('says everything a coverage still lacks before it is sent, by name, and never sends a hidden vehicle', async () => {
    const mentor = { ...agent, agentId: 'ag-2', name: 'Mateo Ramp', employeeNumber: 'DEV-RA-002', isJunior: false,
      hasDriverLicense: true };
    // Lucía covers A3 from 06:00 to 10:00 (UTC−4).
    loadOccCoverage.mockResolvedValue({ ...board, terminals: [terminalA], agents: [agent, mentor],
      stands: [stand('A01', 't-a'), stand('A02', 't-a'), stand('A03', 't-a')],
      coverages: [lucia(['A03'], '2026-08-19T10:00:00Z', '2026-08-19T14:00:00Z')] });
    createOccCoverage.mockResolvedValueOnce(seniorBoard);
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    const submit = within(form).getByRole('button', { name: 'Asignar posiciones' });
    // A stand someone covers says who and when: that day before an agent is chosen, then in the agent's hours.
    expect(within(form).getByRole('button', { name: 'A3' })).toHaveAccessibleDescription('Cubierta por Lucía Ramp de 06:00 a 10:00');
    expect(within(within(form).getByRole('list', { name: 'Ya cubiertas ese día' }))
      .getByText('Cubierta por Lucía Ramp de 06:00 a 10:00')).toBeInTheDocument();
    choose(form, 'Agente', 'Riley Ramp');
    for (const code of ['A1', 'A2', 'A3']) fireEvent.click(within(form).getByRole('button', { name: code }));
    expect(within(form).getByRole('button', { name: 'A3' })).toHaveAccessibleDescription('Cubierta por Lucía Ramp hasta 10:00');
    expect(within(form).getByRole('list', { name: 'Ya cubiertas en ese horario' })).toBeInTheDocument();
    // Everything missing, each with who lacks it and where it is put right; nothing is sent.
    expect(submit).toBeDisabled();
    expect(submit).toHaveAccessibleDescription('Riley Ramp no puede tomar esta cobertura. Le falta: licencia de conducir '
      + '(más de 2 posiciones). Gestión Humana los registra en «Carnets y permisos aeroportuarios». Escribe el vehículo '
      + 'asignado: con más de 2 posiciones lo necesita. Elige un mentor: Riley Ramp tiene menos de 3 meses. A3 ya está '
      + 'cubierta por Lucía Ramp hasta 10:00. Si es intencional, marca «Refuerzo»; si no, escribe en «Desde» y «Hasta» otras '
      + 'horas, elige otras posiciones o libera esa cobertura en «Coberturas del día».');
    const vehicle = within(form).getByLabelText('Vehículo asignado');
    expect(vehicle).toBeRequired();
    fireEvent.change(vehicle, { target: { value: 'VH-07' } });
    choose(form, 'Mentor', 'Mateo Ramp');
    fireEvent.click(within(form).getByLabelText(/^Refuerzo/));
    // What is left is Riley's licence, which only more than two stands need.
    expect(submit).toHaveAccessibleDescription('Riley Ramp no puede tomar esta cobertura. Le falta: licencia de conducir '
      + '(más de 2 posiciones). Gestión Humana los registra en «Carnets y permisos aeroportuarios».');
    fireEvent.click(within(form).getByRole('button', { name: 'A3' }));
    expect(within(form).queryByLabelText('Vehículo asignado')).toBeNull();
    expect(submit).toBeEnabled();
    expect(submit).not.toHaveAttribute('aria-describedby');
    fireEvent.click(submit);
    // The vehicle typed for three stands is not sent with two.
    await waitFor(() => expect(createOccCoverage).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'ag-1',
      standIds: ['s-A01', 's-A02'], mentorAgentId: 'ag-2', vehicleCode: null, isReinforcement: true }),
    { idempotencyKey: expect.any(String) }));
  });

  it('names the stand, the agent and the hours of a refusal with the board read after it', async () => {
    // Another seat gave A1 to Lucía from 07:00 to 11:00 meanwhile: only the read after the refusal shows it.
    const taken = { ...seniorBoard, coverages: [lucia(['A01'], '2026-08-19T11:00:00Z', '2026-08-19T15:00:00Z')],
      stands: [stand('A01', 't-a', { coveredBy: ['Lucía Ramp'] }), ...board.stands.slice(1)] };
    loadOccCoverage.mockResolvedValueOnce(seniorBoard).mockResolvedValue(taken);
    createOccCoverage.mockRejectedValueOnce(refused(['stand_taken']));
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    const hours = within(form).getByRole('group', { name: 'Horario' });
    fireEvent.change(within(hours).getByLabelText('Desde'), { target: { value: '08:00' } });
    fireEvent.change(within(hours).getByLabelText('Hasta'), { target: { value: '12:00' } });
    takeA1(form);
    const headline = await within(form).findByText('No se asignó la posición A1 a Riley Ramp (08:00–12:00).');
    const refusal = headline.closest('[role="alert"]');
    await waitFor(() => expect(refusal).toHaveTextContent('A1 ya está cubierta por Lucía Ramp hasta 11:00. Si es '
      + 'intencional, marca «Refuerzo»; si no, escribe en «Desde» y «Hasta» otras horas, elige otras posiciones o libera '
      + 'esa cobertura en «Coberturas del día».'));
    expect(loadOccCoverage).toHaveBeenCalledTimes(2);
    expect(refusal).not.toHaveTextContent('Otra persona ya cubre alguna de esas posiciones. Márcalo como refuerzo');
  });

  it('keeps the keyboard in the form when the read after a refusal disables «Asignar posiciones»', async () => {
    const taken = { ...seniorBoard, coverages: [lucia(['A01'], '2026-08-19T11:00:00Z', '2026-08-19T15:00:00Z')] };
    let readAgain;
    loadOccCoverage.mockResolvedValueOnce(seniorBoard).mockReturnValueOnce(new Promise(resolve => { readAgain = resolve; }));
    createOccCoverage.mockRejectedValueOnce(refused(['stand_taken']));
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    const submit = within(form).getByRole('button', { name: 'Asignar posiciones' });
    choose(form, 'Agente', 'Riley Ramp');
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    act(() => submit.focus());
    fireEvent.click(submit);
    await within(form).findByText('No se asignó la posición A1 a Riley Ramp (06:00–14:00).');
    await waitFor(() => expect(loadOccCoverage).toHaveBeenCalledTimes(2));
    // Until the read comes the button can still be pressed, so it keeps the focus.
    expect(submit).toBeEnabled();
    expect(submit).toHaveFocus();
    await act(async () => readAgain(taken));
    expect(submit).toBeDisabled();
    expect(submit).not.toHaveFocus();
    expect(form).toContainElement(document.activeElement);
  });

  it('leaves the focus where the person took it while the read after a refusal was on its way', async () => {
    const taken = { ...seniorBoard, coverages: [lucia(['A01'], '2026-08-19T11:00:00Z', '2026-08-19T15:00:00Z')] };
    let readAgain;
    loadOccCoverage.mockResolvedValueOnce(seniorBoard).mockReturnValueOnce(new Promise(resolve => { readAgain = resolve; }));
    createOccCoverage.mockRejectedValueOnce(refused(['stand_taken']));
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    const submit = within(form).getByRole('button', { name: 'Asignar posiciones' });
    act(() => submit.focus());
    takeA1(form);
    await within(form).findByText('No se asignó la posición A1 a Riley Ramp (06:00–14:00).');
    const from = within(form).getByLabelText('Desde');
    act(() => from.focus());
    await act(async () => readAgain(taken));
    expect(submit).toBeDisabled();
    expect(from).toHaveFocus();
  });

  it('says the agent has no shift that day when the server finds none', async () => {
    loadOccCoverage.mockResolvedValue(seniorBoard);
    createOccCoverage.mockRejectedValueOnce(refused(['shift_not_covering']));
    render(<CoverageRoute />);
    takeA1(await screen.findByRole('form', { name: 'Asignar posiciones' }));
    expect(await screen.findByText('Riley Ramp no puede tomar esta cobertura. No tiene turno ese día.')).toBeInTheDocument();
    expect(screen.getByText('No se asignó la posición A1 a Riley Ramp (06:00–14:00).')).toBeInTheDocument();
    expect(screen.queryByText(/no cubre todo ese horario/)).toBeNull();
  });

  it('reads the board again after a 404 and says which field to check on a 400', async () => {
    loadOccCoverage.mockResolvedValue(seniorBoard);
    createOccCoverage
      .mockRejectedValueOnce(Object.assign(new Error('El agente, la terminal o la posición ya no está disponible.'),
        { status: 404, code: 'not_found', reasons: [] }))
      .mockRejectedValueOnce(Object.assign(new Error('Revisa el horario: escribe «Desde» y «Hasta», o deja los dos vacíos.'),
        { status: 400, code: 'invalid_coverage_request', field: 'window', reasons: [] }));
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    takeA1(form);
    expect(await screen.findByText('Algo de lo elegido para Riley Ramp (A1) ya no está disponible: el agente, el mentor, '
      + 'la Terminal A o una de las posiciones se quitó o se desactivó mientras trabajabas. Se actualizó la vista: revisa '
      + 'la selección.')).toBeInTheDocument();
    await waitFor(() => expect(loadOccCoverage).toHaveBeenCalledTimes(2));
    fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
    expect(await screen.findByText('Revisa el horario: escribe «Desde» y «Hasta», o deja los dos vacíos.')).toBeInTheDocument();
    // A body the API refuses is not a change on the board: nothing to read again.
    expect(loadOccCoverage).toHaveBeenCalledTimes(2);
  });

  it('asks before releasing a coverage, waits for the answer and confirms it', async () => {
    const coverage = { id: 'cv-1', agentId: 'ag-1', agentName: 'Riley Ramp', terminalId: 't-a', terminalCode: 'A',
      stands: [{ standId: 's-A01', code: 'A01' }, { standId: 's-A02', code: 'A02' }], startsAt: '2026-08-19T10:00:00Z',
      endsAt: '2026-08-19T18:00:00Z', mentorAgentId: null, mentorName: null, vehicleCode: null, isReinforcement: false };
    loadOccCoverage.mockResolvedValue({ ...seniorBoard, coverages: [coverage],
      stands: [stand('A01', 't-a', { coveredBy: ['Riley Ramp'] }), stand('A02', 't-a', { coveredBy: ['Riley Ramp'] }),
        ...board.stands.slice(2)] });
    let answer;
    releaseOccCoverage
      .mockRejectedValueOnce(Object.assign(new Error('El agente, la terminal o la posición ya no está disponible.'),
        { status: 404, code: 'not_found', reasons: [] }))
      .mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
    render(<CoverageRoute />);
    const day = await screen.findByRole('region', { name: 'Coberturas del día' });
    const opener = within(day).getByRole('button', { name: 'Liberar' });
    opener.focus();
    fireEvent.click(opener);
    // Nothing is released until OCC confirms what changes; the dialog starts on «Cancelar».
    let dialog = screen.getByRole('alertdialog', { name: 'Liberar la cobertura de Riley Ramp' });
    expect(dialog).toHaveAccessibleDescription('Riley Ramp deja de cubrir A1, A2 (06:00–14:00). Las operaciones que ya '
      + 'tiene asignadas no cambian. La cobertura queda en el historial del día («Mostrar liberadas»).');
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    // Outside the list, which would hold a fixed dialog.
    expect(dialog.closest('[data-occ-row]')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(opener).toHaveFocus();
    expect(releaseOccCoverage).not.toHaveBeenCalled();

    // Released meanwhile: the dialog says so and the board is read again.
    fireEvent.click(within(day).getByRole('button', { name: 'Liberar' }));
    dialog = screen.getByRole('alertdialog', { name: 'Liberar la cobertura de Riley Ramp' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Liberar' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('La cobertura de Riley Ramp ya no existe. Se actualizó la vista.');
    await waitFor(() => expect(loadOccCoverage).toHaveBeenCalledTimes(2));

    // While the answer is on its way the dialog waits: it says so, and nothing closes it.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Liberar' }));
    expect(releaseOccCoverage).toHaveBeenLastCalledWith('cv-1', '2026-08-19', { idempotencyKey: expect.any(String) });
    expect(within(dialog).getByRole('button', { name: 'Liberando…' })).toHaveAttribute('aria-busy', 'true');
    const cancel = within(dialog).getByRole('button', { name: 'Cancelar' });
    expect(cancel).toBeDisabled();
    expect(cancel).toHaveAccessibleDescription('Espera la respuesta antes de cerrar.');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await act(async () => { answer(seniorBoard); });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const notice = await screen.findByText('Cobertura de Riley Ramp liberada: A1, A2 (06:00–14:00).');
    expect(notice.closest('[data-occ-toasts]')).toHaveAttribute('data-placement', 'workArea');
    expect(within(day).queryByRole('button', { name: 'Liberar' })).toBeNull();
    // The button that asked is gone with its row: the keyboard goes on from the list, not from the top of the page.
    await waitFor(() => expect(within(day).getByRole('group', { name: 'Coberturas del día' })).toHaveFocus());
  });

  it('says on which day a coverage of the day ends when it crosses midnight', async () => {
    const night = { ...lucia(['A01'], '2026-08-20T03:00:00Z', '2026-08-20T12:00:00Z'), id: 'cv-n', agentName: 'Nora Ramp' };
    const lastNight = { ...lucia(['A02'], '2026-08-19T02:00:00Z', '2026-08-19T10:00:00Z'), id: 'cv-y', agentId: 'ag-9',
      agentName: 'Sam Ramp' };
    loadOccCoverage.mockResolvedValue({ ...board, coverages: [lastNight, night] });
    render(<CoverageRoute />);
    const day = await screen.findByRole('region', { name: 'Coberturas del día' });
    const items = within(within(day).getByRole('list', { name: 'Coberturas del día' })).getAllByRole('listitem');
    expect(within(items[0]).getByText('22:00 (−1) → 06:00')).toBeInTheDocument();
    expect(within(items[1]).getByText('23:00 → 08:00 (+1)')).toBeInTheDocument();
  });

  it('keeps the board on screen when a refresh fails, saying when it was read, until a retry reads it', async () => {
    const covered = { ...board, coverages: [lucia(['A01'], '2026-08-19T10:00:00Z', '2026-08-19T18:00:00Z')] };
    loadOccCoverage.mockResolvedValueOnce(covered)
      .mockRejectedValueOnce(Object.assign(new Error('No se pudo cargar la cobertura de posiciones. Revisa la conexión e '
        + 'inténtalo de nuevo.'), { status: null, reasons: [] }))
      .mockResolvedValue(covered);
    render(<CoverageRoute />);
    await screen.findByRole('table', { name: 'Posiciones de la terminal' });
    // «Mostrar liberadas» reads the board again: that read fails.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mostrar liberadas' }));
    const note = await screen.findByText(/^La última actualización falló; se muestran los datos consultados a las \d{2}:\d{2}\.$/);
    expect(note).toHaveAttribute('role', 'status');
    expect(screen.getByRole('table', { name: 'Posiciones de la terminal' }).closest('[data-stale]')).not.toBeNull();
    // Only the lists are dimmed: under an opacity the form's floating list and the dialogs would lose theirs, and
    // their place above the frame.
    expect(screen.getByRole('form', { name: 'Asignar posiciones' }).closest('[data-stale]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Liberar' }));
    expect(screen.getByRole('alertdialog').closest('[data-stale]')).toBeNull();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(screen.queryByText(/La última actualización falló/)).toBeNull());
    expect(screen.getByRole('table', { name: 'Posiciones de la terminal' }).closest('[data-stale]')).toBeNull();
    expect(loadOccCoverage).toHaveBeenCalledTimes(3);
  });

  it('never shows the board of another date: a date whose read fails says so, and no date asks for one', async () => {
    loadOccCoverage.mockResolvedValueOnce(board)
      .mockRejectedValueOnce(Object.assign(new Error('No se pudo cargar la cobertura de posiciones. Revisa la conexión e '
        + 'inténtalo de nuevo.'), { status: null, reasons: [] }));
    render(<CoverageRoute />);
    await screen.findByRole('table', { name: 'Posiciones de la terminal' });
    const date = within(screen.getByRole('toolbar', { name: 'Cobertura de posiciones' })).getByLabelText('Fecha');
    fireEvent.change(date, { target: { value: '2026-08-20' } });
    // While the new date is read, and once its read fails, the previous date's board is gone.
    expect(screen.queryByRole('table', { name: 'Posiciones de la terminal' })).toBeNull();
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar la cobertura de posiciones. Revisa la '
      + 'conexión e inténtalo de nuevo.');
    expect(screen.queryByRole('form', { name: 'Asignar posiciones' })).toBeNull();
    expect(loadOccCoverage).toHaveBeenLastCalledWith(stationId, '2026-08-20', expect.anything());
    // Without a date there is nothing to read.
    fireEvent.change(date, { target: { value: '' } });
    expect(screen.getByText('Elige una fecha para ver la cobertura de posiciones.')).toBeInTheDocument();
    expect(loadOccCoverage).toHaveBeenCalledTimes(2);
  });

  it('says nobody has a shift that day, with the way to Planificación and who is missing', async () => {
    const access = administratorAccess('operations', DepartmentPermissionCodes.operations);
    loadOccCoverage.mockResolvedValue({ ...board, agents: [],
      unavailableAgents: [{ agentId: 'ag-9', name: 'Sam Ramp', employeeNumber: 'DEV-RA-009', reason: 'no_shift' }] });
    render(<DepartmentAccessProvider initialAccess={access} observe={false}><CoverageRoute /></DepartmentAccessProvider>);
    const panel = await screen.findByRole('region', { name: 'Asignar posiciones' });
    expect(within(panel).getByText('Nadie tiene turno ese día en esta estación: no hay a quién asignar posiciones.'))
      .toBeInTheDocument();
    expect(within(panel).getByText(/^Los turnos los programa Gestión Humana en «Horarios y disponibilidad»/)).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Abrir Planificación' }))
      .toHaveAttribute('href', '/admin-occ/planning?date=2026-08-19');
    expect(within(within(panel).getByRole('list', { name: 'Agentes que no aparecen' })).getByRole('listitem'))
      .toHaveTextContent('Sam Ramp · DEV-RA-009: Sin turno ese día.');
    expect(screen.queryByRole('form', { name: 'Asignar posiciones' })).toBeNull();
  });

  describe('in Configuración', () => {
    const openConfiguration = async () => fireEvent.click(await screen.findByRole('button', { name: 'Configuración' }));

    it('checks the maximum of stands per agent in its field, shows its failure in its panel and confirms the save', async () => {
      const saved = { ...board, terminals: [{ ...terminalA, maxStandsPerAgent: 4 }, terminalB] };
      loadOccCoverage.mockResolvedValue(board);
      updateOccTerminalRules
        .mockRejectedValueOnce(Object.assign(new Error('Los datos cambiaron mientras trabajabas. Se actualizó la vista; '
          + 'inténtalo de nuevo.'), { status: 409, code: 'version_conflict', reasons: [] }))
        .mockResolvedValueOnce(saved);
      render(<CoverageRoute />);
      await openConfiguration();
      const rules = screen.getByRole('region', { name: 'Reglas de la terminal' });
      const max = within(rules).getByLabelText('Máximo de posiciones por agente');
      const save = within(rules).getByRole('button', { name: 'Guardar reglas' });
      expect(max).toHaveValue(3);
      expect(max).toBeRequired();
      expect(save).toBeDisabled();
      expect(save).toHaveAccessibleDescription('No hay cambios que guardar.');
      // Never empty, and a whole number from 1 to 6: said in the field, before anything is sent.
      fireEvent.change(max, { target: { value: '' } });
      expect(within(rules).getByRole('alert')).toHaveTextContent('Escribe un número entero del 1 al 6.');
      expect(max).toHaveAccessibleDescription('Escribe un número entero del 1 al 6.');
      expect(save).toHaveAccessibleDescription('Corrige el máximo de posiciones por agente (del 1 al 6).');
      fireEvent.change(max, { target: { value: '7' } });
      expect(save).toBeDisabled();
      fireEvent.change(max, { target: { value: '4' } });
      expect(within(rules).queryByRole('alert')).toBeNull();
      expect(save).toBeEnabled();
      fireEvent.click(save);
      // Its failure shows in its own panel, and the board is read again.
      expect(await within(rules).findByRole('alert')).toHaveTextContent('Los datos cambiaron mientras trabajabas.');
      await waitFor(() => expect(loadOccCoverage).toHaveBeenCalledTimes(2));
      save.focus();
      fireEvent.click(save);
      expect(await screen.findByText('Reglas de la Terminal A guardadas: máximo 4 posiciones por agente.')).toBeInTheDocument();
      expect(updateOccTerminalRules).toHaveBeenLastCalledWith('t-a',
        { date: '2026-08-19', maxStandsPerAgent: 4, requiresBridgeQualification: false });
      expect(updateOccTerminalRules).toHaveBeenCalledTimes(2);
      expect(max).toHaveValue(4);
      expect(save).toHaveAccessibleDescription('No hay cambios que guardar.');
      // «Guardar reglas», disabled now, held the focus: it goes on from the panel's field.
      await waitFor(() => expect(max).toHaveFocus());
    });

    it('keeps the drafts of the other panels when the terminal rules change', async () => {
      loadOccCoverage.mockResolvedValue(board);
      updateOccTerminalRules.mockResolvedValueOnce({ ...board, terminals: [{ ...terminalA, maxStandsPerAgent: 2 }, terminalB] });
      render(<CoverageRoute />);
      await openConfiguration();
      // A draft in each of the other panels: an attribute of A1 and a combined rule.
      const attributes = () => screen.getByRole('region', { name: 'Atributos de las posiciones' });
      fireEvent.click(within(within(attributes()).getByText('A1').closest('tr')).getByLabelText('Remota'));
      const combined = () => screen.getByRole('region', { name: 'Posiciones combinadas' });
      fireEvent.change(within(combined()).getByRole('combobox', { name: 'Si se ocupa' }), { target: { value: 's-A01' } });
      const rules = screen.getByRole('region', { name: 'Reglas de la terminal' });
      fireEvent.change(within(rules).getByLabelText('Máximo de posiciones por agente'), { target: { value: '2' } });
      fireEvent.click(within(rules).getByRole('button', { name: 'Guardar reglas' }));
      expect(await screen.findByText('Reglas de la Terminal A guardadas: máximo 2 posiciones por agente.')).toBeInTheDocument();
      // The terminal's rules changed on the board; the drafts are still there.
      const row = within(attributes()).getByText('A1').closest('tr');
      expect(within(row).getByLabelText('Remota')).toBeChecked();
      expect(within(row).getByRole('button', { name: 'Guardar' })).toBeInTheDocument();
      expect(within(combined()).getByRole('combobox', { name: 'Si se ocupa' })).toHaveValue('s-A01');
    });

    it('stops a rule that already exists before sending it, and asks before removing one', async () => {
      const rule = { id: 'c-1', standId: 's-A01', standCode: 'A01', affectedStandId: 's-A02', affectedStandCode: 'A02',
        kind: 'Cancels' };
      const narrow = { ...rule, id: 'c-2', kind: 'NarrowbodyOnly' };
      loadOccCoverage.mockResolvedValue({ ...board, constraints: [rule] });
      addOccStandConstraint.mockResolvedValueOnce({ ...board, constraints: [rule, narrow] });
      removeOccStandConstraint.mockResolvedValueOnce({ ...board, constraints: [narrow] });
      render(<CoverageRoute />);
      await openConfiguration();
      const combined = screen.getByRole('region', { name: 'Posiciones combinadas' });
      const add = within(combined).getByRole('button', { name: 'Añadir regla' });
      expect(add).toBeDisabled();
      expect(add).toHaveAccessibleDescription('Elige la posición que se ocupa («Si se ocupa»). Elige la posición afectada '
        + '(«entonces»).');
      const when = within(combined).getByRole('combobox', { name: 'Si se ocupa' });
      const then = within(combined).getByRole('combobox', { name: 'entonces' });
      fireEvent.change(when, { target: { value: 's-A01' } });
      fireEvent.change(then, { target: { value: 's-A01' } });
      expect(add).toHaveAccessibleDescription('Elige dos posiciones distintas.');
      fireEvent.change(then, { target: { value: 's-A02' } });
      // The same rule twice is stopped before it is sent, saying which one it is.
      expect(add).toBeDisabled();
      expect(add).toHaveAccessibleDescription('Esa regla ya existe: si se ocupa A1, A2 queda anulada.');
      fireEvent.change(within(combined).getByRole('combobox', { name: 'Efecto' }), { target: { value: 'NarrowbodyOnly' } });
      expect(add).toBeEnabled();
      fireEvent.click(add);
      expect(await screen.findByText('Regla añadida: si se ocupa A1, A2 solo admite estrecho.')).toBeInTheDocument();
      expect(addOccStandConstraint).toHaveBeenCalledTimes(1);
      expect(addOccStandConstraint).toHaveBeenCalledWith({ date: '2026-08-19', standId: 's-A01', kind: 'NarrowbodyOnly',
        affectedStandId: 's-A02' });

      // «Quitar» asks first and says what changes; «Quitar regla» confirms it.
      fireEvent.click(within(combined).getAllByRole('button', { name: 'Quitar' })[0]);
      expect(removeOccStandConstraint).not.toHaveBeenCalled();
      const dialog = screen.getByRole('alertdialog', { name: 'Quitar la regla' });
      expect(dialog).toHaveAccessibleDescription('Regla: si se ocupa A1, A2 queda anulada. Desde ahora, ocupar A1 ya no '
        + 'cambia A2.');
      expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Quitar regla' }));
      expect(await screen.findByText('Regla quitada: si se ocupa A1, A2 queda anulada.')).toBeInTheDocument();
      expect(removeOccStandConstraint).toHaveBeenCalledWith('c-1', '2026-08-19');
      expect(screen.queryByRole('alertdialog')).toBeNull();
      // «Quitar» left with its rule: the keyboard stays in the panel.
      await waitFor(() => expect(combined).toContainElement(document.activeElement));
    });

    it('says when a rule could not be added because an identical one appeared meanwhile', async () => {
      const rule = { id: 'c-1', standId: 's-A01', standCode: 'A01', affectedStandId: 's-A02', affectedStandCode: 'A02',
        kind: 'Cancels' };
      let readAgain;
      loadOccCoverage.mockResolvedValueOnce(board).mockReturnValueOnce(new Promise(resolve => { readAgain = resolve; }));
      addOccStandConstraint.mockRejectedValueOnce(Object.assign(new Error('Los datos cambiaron mientras trabajabas. Se '
        + 'actualizó la vista; inténtalo de nuevo.'), { status: 409, code: 'version_conflict', reasons: [] }));
      render(<CoverageRoute />);
      await openConfiguration();
      const combined = screen.getByRole('region', { name: 'Posiciones combinadas' });
      fireEvent.change(within(combined).getByRole('combobox', { name: 'Si se ocupa' }), { target: { value: 's-A01' } });
      fireEvent.change(within(combined).getByRole('combobox', { name: 'entonces' }), { target: { value: 's-A02' } });
      const add = within(combined).getByRole('button', { name: 'Añadir regla' });
      act(() => add.focus());
      fireEvent.click(add);
      expect(await within(combined).findByRole('alert')).toHaveTextContent('No se añadió la regla: ya existe una igual o '
        + 'los datos cambiaron mientras trabajabas. Se actualizó la vista.');
      await waitFor(() => expect(loadOccCoverage).toHaveBeenCalledTimes(2));
      // The read brings that rule and disables the button that held the focus: the keyboard stays in the panel.
      expect(add).toHaveFocus();
      await act(async () => readAgain({ ...board, constraints: [rule] }));
      expect(add).toBeDisabled();
      expect(add).not.toHaveFocus();
      expect(combined).toContainElement(document.activeElement);
    });

    // 11-dic: the rules carry no Idempotency-Key, so nothing promises that sending one again is safe.
    it('reads the board again after a rule change nobody confirmed, and the read says whether it was saved', async () => {
      const unconfirmed = (text, status = null) => Object.assign(new Error(text), { status, reasons: [] });
      const four = { ...board, terminals: [{ ...terminalA, maxStandsPerAgent: 4 }, terminalB] };
      const rule = { id: 'c-1', standId: 's-A01', standCode: 'A01', affectedStandId: 's-A02', affectedStandCode: 'A02',
        kind: 'Cancels' };
      loadOccCoverage.mockResolvedValueOnce(board).mockResolvedValueOnce(four)
        .mockResolvedValueOnce({ ...four, constraints: [rule] }).mockResolvedValue(four);
      updateOccTerminalRules.mockRejectedValueOnce(unconfirmed('Comprueba las reglas de la terminal antes de repetirlo.', 503));
      addOccStandConstraint.mockRejectedValueOnce(unconfirmed('Comprueba si la regla ya está en la lista antes de repetirlo.'));
      removeOccStandConstraint.mockRejectedValueOnce(unconfirmed('Comprueba si la regla sigue en la lista antes de repetirlo.', 504));
      render(<CoverageRoute />);
      await openConfiguration();
      const rules = screen.getByRole('region', { name: 'Reglas de la terminal' });
      fireEvent.change(within(rules).getByLabelText('Máximo de posiciones por agente'), { target: { value: '4' } });
      const save = within(rules).getByRole('button', { name: 'Guardar reglas' });
      fireEvent.click(save);
      expect(await within(rules).findByRole('alert')).toHaveTextContent('Comprueba las reglas de la terminal');
      // It was saved: the board says so, and there is nothing to send again.
      await waitFor(() => expect(save).toHaveAccessibleDescription('No hay cambios que guardar.'));
      expect(loadOccCoverage).toHaveBeenCalledTimes(2);

      const combined = screen.getByRole('region', { name: 'Posiciones combinadas' });
      fireEvent.change(within(combined).getByRole('combobox', { name: 'Si se ocupa' }), { target: { value: 's-A01' } });
      fireEvent.change(within(combined).getByRole('combobox', { name: 'entonces' }), { target: { value: 's-A02' } });
      const add = within(combined).getByRole('button', { name: 'Añadir regla' });
      fireEvent.click(add);
      expect(await within(combined).findByRole('alert')).toHaveTextContent('Comprueba si la regla ya está en la lista');
      await waitFor(() => expect(add).toHaveAccessibleDescription('Esa regla ya existe: si se ocupa A1, A2 queda anulada.'));
      expect(addOccStandConstraint).toHaveBeenCalledTimes(1);

      fireEvent.click(within(combined).getByRole('button', { name: 'Quitar' }));
      const dialog = screen.getByRole('alertdialog', { name: 'Quitar la regla' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Quitar regla' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Comprueba si la regla sigue en la lista');
      // Removed after all: the list behind the dialog no longer has it.
      await waitFor(() => expect(within(combined).queryByRole('button', { name: 'Quitar', hidden: true })).toBeNull());
      expect(loadOccCoverage).toHaveBeenCalledTimes(4);
    });

    it('keeps the keyboard in the panel when another seat saved the same rules or changed the stand meanwhile', async () => {
      const conflict = () => Object.assign(new Error('Los datos cambiaron mientras trabajabas.'),
        { status: 409, code: 'version_conflict', reasons: [] });
      const four = { ...board, terminals: [{ ...terminalA, maxStandsPerAgent: 4 }, terminalB] };
      const reads = [];
      loadOccCoverage.mockResolvedValueOnce(board).mockImplementation(() => new Promise(resolve => { reads.push(resolve); }));
      updateOccTerminalRules.mockRejectedValueOnce(conflict());
      updateOccStandAttributes.mockRejectedValueOnce(conflict());
      render(<CoverageRoute />);
      await openConfiguration();
      const rules = screen.getByRole('region', { name: 'Reglas de la terminal' });
      const max = within(rules).getByLabelText('Máximo de posiciones por agente');
      const save = within(rules).getByRole('button', { name: 'Guardar reglas' });
      fireEvent.change(max, { target: { value: '4' } });
      act(() => save.focus());
      fireEvent.click(save);
      await within(rules).findByRole('alert');
      expect(save).toHaveFocus();
      await act(async () => reads[0](four));
      expect(save).toHaveAccessibleDescription('No hay cambios que guardar.');
      expect(max).toHaveFocus();
      // The row starts again from the stand's new version, and its «Guardar» goes away with the draft.
      const stands = screen.getByRole('region', { name: 'Atributos de las posiciones' });
      fireEvent.click(within(within(stands).getByText('A1').closest('tr')).getByLabelText('Remota'));
      const saveRow = within(stands).getByRole('button', { name: 'Guardar' });
      act(() => saveRow.focus());
      fireEvent.click(saveRow);
      await within(stands).findByRole('alert');
      expect(saveRow).toHaveFocus();
      await act(async () => reads[1]({ ...four,
        stands: [stand('A01', 't-a', { version: 'v-A01-b' }), ...board.stands.slice(1)] }));
      expect(saveRow).not.toBeInTheDocument();
      expect(stands).toContainElement(document.activeElement);
    });
  });
});

describe('a link opens the screen on its date, terminal and agent (10-dic)', () => {
  const PAGE = '/admin-occ/position-coverage';
  const open = query => window.history.replaceState({}, '', `${PAGE}${query}`);
  const toolbarDate = () => within(screen.getByRole('toolbar', { name: 'Cobertura de posiciones' })).getByLabelText('Fecha');
  const terminalButton = code => within(screen.getByRole('navigation', { name: 'Terminal y vista' }))
    .getByRole('button', { name: `Terminal ${code}` });
  afterEach(() => window.history.replaceState({}, '', '/'));

  it('reads the date, chooses the terminal and starts the form with the agent; another terminal starts with nobody', async () => {
    open('?date=2026-08-21&terminal=b&agent=ag-1');
    loadOccCoverage.mockResolvedValue({ ...board, date: '2026-08-21' });
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    expect(loadOccCoverage).toHaveBeenCalledWith(stationId, '2026-08-21', expect.anything());
    expect(toolbarDate()).toHaveValue('2026-08-21');
    expect(terminalButton('B')).toHaveAttribute('aria-pressed', 'true');
    expect(within(form).getByRole('combobox', { name: 'Agente' })).toHaveValue('Riley Ramp');
    // Planificación's «Asignar mentor en Cobertura de posiciones»: the trainee is chosen, and the mentor is asked for.
    expect(within(form).getByText('Menos de 3 meses: va con mentor')).toBeInTheDocument();
    expect(within(form).getByRole('combobox', { name: 'Mentor' })).toBeInTheDocument();

    fireEvent.click(terminalButton('A'));
    const other = screen.getByRole('form', { name: 'Asignar posiciones' });
    expect(within(other).getByRole('combobox', { name: 'Agente' })).toHaveValue('');
    fireEvent.click(terminalButton('B'));
    expect(within(screen.getByRole('form', { name: 'Asignar posiciones' })).getByRole('combobox', { name: 'Agente' }))
      .toHaveValue('');
    // Choosing a terminal reads nothing again.
    expect(loadOccCoverage).toHaveBeenCalledTimes(1);
  });

  it('asks for the agent of the link only until it is used', async () => {
    const mateo = { ...senior, agentId: 'ag-2', name: 'Mateo Ramp', employeeNumber: 'DEV-RA-002' };
    const two = { ...seniorBoard, agents: [senior, mateo] };
    const agentField = async () => within(await screen.findByRole('form', { name: 'Asignar posiciones' }))
      .getByRole('combobox', { name: 'Agente' });
    const view = name => fireEvent.click(screen.getByRole('button', { name }));
    loadOccCoverage.mockImplementation((_, date) => Promise.resolve({ ...two, date }));
    createOccCoverage.mockResolvedValue({ ...two, date: '2026-08-19' });
    const start = async () => {
      open('?date=2026-08-19&agent=ag-1');
      render(<CoverageRoute />);
      expect(await agentField()).toHaveValue('Riley Ramp');
    };
    // Not used yet: a visit to «Configuración» keeps it.
    await start();
    view('Configuración');
    view('Cobertura');
    expect(await agentField()).toHaveValue('Riley Ramp');
    // Assigned: neither the form that starts again nor another date asks for Riley again.
    const form = screen.getByRole('form', { name: 'Asignar posiciones' });
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Asignar posiciones' }));
    await screen.findByText('Posición A1 asignada a Riley Ramp.');
    view('Configuración');
    view('Cobertura');
    expect(await agentField()).toHaveValue('');
    cleanup();
    // OCC chose someone else.
    await start();
    choose(screen.getByRole('form', { name: 'Asignar posiciones' }), 'Agente', 'Mateo Ramp');
    view('Configuración');
    view('Cobertura');
    expect(await agentField()).toHaveValue('');
    cleanup();
    // OCC went to another date.
    await start();
    fireEvent.change(toolbarDate(), { target: { value: '2026-08-20' } });
    await waitFor(() => expect(loadOccCoverage).toHaveBeenLastCalledWith(stationId, '2026-08-20', expect.anything()));
    expect(await agentField()).toHaveValue('');
  });

  it('says why the agent of a link is not in the list, until another one is chosen', async () => {
    open('?agent=ag-9');
    loadOccCoverage.mockResolvedValue({ ...seniorBoard,
      unavailableAgents: [{ agentId: 'ag-9', name: 'Sam Ramp', employeeNumber: 'DEV-RA-009', reason: 'no_shift' }] });
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    const note = within(form).getByText('El enlace pedía a Sam Ramp, que no aparece en la lista: Sin turno ese día.');
    expect(note).toHaveAttribute('role', 'status');
    expect(within(form).getByRole('combobox', { name: 'Agente' })).toHaveValue('');
    expect(within(form).getByRole('button', { name: 'Asignar posiciones' })).toHaveAccessibleDescription(/Elige un agente\./);
    choose(form, 'Agente', 'Riley Ramp');
    expect(within(form).queryByText(/El enlace pedía/)).toBeNull();
  });

  it('says that the agent of a link is no longer listed once a re-read drops them', async () => {
    open('?agent=ag-1');
    loadOccCoverage.mockResolvedValueOnce({ ...seniorBoard, unavailableAgents: [] });
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    expect(within(form).getByRole('combobox', { name: 'Agente' })).toHaveValue('Riley Ramp');
    loadOccCoverage.mockResolvedValue({ ...seniorBoard, agents: [{ ...senior, agentId: 'ag-2', name: 'Mateo Ramp' }],
      unavailableAgents: [{ agentId: 'ag-1', name: 'Riley Ramp', employeeNumber: 'DEV-RA-001', reason: 'no_shift' }] });
    act(() => shell.announce(['occ_planning']));
    expect(await screen.findByText('Riley Ramp ya no aparece en la lista: Sin turno ese día.', {}, { timeout: 5_000 }))
      .toBeInTheDocument();
    expect(screen.queryByText(/El enlace pedía/)).toBeNull();
  }, 15_000);

  it('keeps the stands ticked first when the agent of the link was never listed', async () => {
    open('?agent=ag-9');
    loadOccCoverage.mockResolvedValue(seniorBoard);
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    fireEvent.click(within(form).getByRole('button', { name: 'A1' }));
    choose(form, 'Agente', 'Riley Ramp');
    expect(within(form).getByText('Posiciones (1/3)')).toBeInTheDocument();
  });

  it('says the rule of the list when the board does not say who has no shift (an API before 10-dic)', async () => {
    open('?agent=ag-7');
    loadOccCoverage.mockResolvedValue(seniorBoard);
    render(<CoverageRoute />);
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    expect(within(form).getByText('El enlace pedía un agente que no aparece en la lista de ese día. La lista solo trae a '
      + 'los agentes de rampa activos con turno ese día en una terminal activa de la estación.')).toHaveAttribute('role', 'status');
  });

  it('opens as always on what it cannot use, and follows a new link while it is open', async () => {
    open('?date=2026-02-30&terminal=Z9&agent=');
    loadOccCoverage.mockResolvedValue(board);
    render(<CoverageRoute />);
    await screen.findByRole('form', { name: 'Asignar posiciones' });
    const [, firstDate] = loadOccCoverage.mock.calls[0];
    expect(firstDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(firstDate).not.toBe('2026-02-30');
    expect(toolbarDate()).toHaveValue(firstDate);
    // A terminal the station does not have: its first terminal.
    expect(terminalButton('A')).toHaveAttribute('aria-pressed', 'true');

    // Back or forward to another link of this page (Next's own history shape): its date, terminal and agent.
    act(() => window.history.pushState(null, '', `${PAGE}?date=2026-08-19&terminal=B&agent=ag-1`));
    await waitFor(() => expect(loadOccCoverage).toHaveBeenLastCalledWith(stationId, '2026-08-19', expect.anything()));
    expect(toolbarDate()).toHaveValue('2026-08-19');
    expect(terminalButton('B')).toHaveAttribute('aria-pressed', 'true');
    const form = await screen.findByRole('form', { name: 'Asignar posiciones' });
    expect(within(form).getByRole('combobox', { name: 'Agente' })).toHaveValue('Riley Ramp');
  });
});
