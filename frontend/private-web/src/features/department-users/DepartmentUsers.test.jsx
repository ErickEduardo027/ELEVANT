import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DepartmentAccessProvider } from '../access/DepartmentAccessContext';
import { LanguageScope } from '../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../i18n/languageStore';
import DepartmentUsersPage from './DepartmentUsersPage';
import AccessValidationsPage from './AccessValidationsPage';
import ResetPasswordDialog, { RESET_TIMEOUT_MS } from './ResetPasswordDialog';
import { togglePermission } from './PermissionMatrix';
import { departmentUsersMessages } from './departmentUsersMessages';
import {
  createDepartmentAdministrator, getDepartmentOptions, getDepartmentSummary, getPermissionCatalog, listAccessProfiles,
  listAccessRequests, listDepartmentUsers, rejectAccessRequest, requestDepartmentUserAccess,
  resetDepartmentUserPassword, updateDepartmentUser, validateAccessRequest,
} from '../../services/departmentGovernanceService';
import { listAccessCandidates, listDepartmentActivity } from '../../services/humanResourcesEmployeesService';
import { generateTemporaryPassword } from './temporaryPassword';

vi.mock('../../services/departmentGovernanceService', async importOriginal => ({
  ...(await importOriginal()),
  getDepartmentSummary: vi.fn(), listDepartmentUsers: vi.fn(), listAccessProfiles: vi.fn(), listAccessRequests: vi.fn(),
  getDepartmentOptions: vi.fn(), getPermissionCatalog: vi.fn(), requestDepartmentUserAccess: vi.fn(),
  validateAccessRequest: vi.fn(), rejectAccessRequest: vi.fn(), createDepartmentAdministrator: vi.fn(),
  updateDepartmentUser: vi.fn(), resetDepartmentUserPassword: vi.fn(),
}));
vi.mock('../../services/humanResourcesEmployeesService', async importOriginal => ({
  ...(await importOriginal()),
  listAccessCandidates: vi.fn(), listDepartmentActivity: vi.fn(),
}));
vi.mock('../../services/accountChangeObserver', () => ({
  createPrivateWebAccountChangeObserver: () => ({ start: vi.fn().mockResolvedValue(undefined), stop: vi.fn() }),
}));
vi.mock('../../services/commercialGovernanceApi', () => ({ commercialApi: vi.fn(), uploadCommercialMedia: vi.fn(), getRampProfiles: vi.fn(), saveRampProfile: vi.fn() }));

const requestsModule = { key: 'requests', label: 'Solicitudes', actions: [
  { code: 'contracts.requests.read', action: 'read', label: 'Ver' },
  { code: 'contracts.requests.verify', action: 'verify', label: 'Verificar aerolínea' },
  { code: 'contracts.requests.approve', action: 'approve', label: 'Aprobar' },
] };
const catalog = [{ department: 'contracts', label: 'Contratos', modules: [requestsModule] }];
const summary = { department: 'contracts', label: 'Contratos', administrators: 1, members: 0, rampAgents: 0, inactive: 0,
  pendingRequests: 1, pendingFirstLogin: 0, activeProfiles: 0 };
const pending = { id: 'req-1', department: 'contracts', kind: 'BackOfficeUser', status: 'Pending', requestedBy: 'Carla Admin',
  requestedAt: '2026-10-07T10:00:00Z', firstName: 'Rosa', lastName: 'Solicitudes', email: 'rosa@example.test',
  permissions: ['contracts.requests.read'], stations: [{ id: 'st-1', code: 'PUJ' }], terminals: [], version: 'v1' };
const admin = { kind: 'Administrator', department: 'contracts', permissions: [], stations: [{ id: 'st-1', code: 'PUJ' }],
  canManageDepartmentUsers: true, canValidateAccessRequests: false };

const candidate = { employeeId: 'emp-1', firstName: 'Luis', lastName: 'Pérez', employeeNumber: 'CON-010',
  position: { id: 'pos-1', name: 'Analista comercial', isRampPosition: false }, suggestedAccessProfileId: null,
  stations: [{ id: 'st-1', code: 'PUJ' }], email: 'luis@example.test', accountStatus: null };

function renderWith(access, ui) {
  return render(<DepartmentAccessProvider observe={false} initialAccess={access}>{ui}</DepartmentAccessProvider>);
}

beforeEach(() => {
  getDepartmentSummary.mockResolvedValue(summary);
  listDepartmentUsers.mockResolvedValue({ page: 1, limit: 25, total: 0, hasMore: false, users: [] });
  listAccessProfiles.mockResolvedValue([]);
  listAccessRequests.mockResolvedValue({ page: 1, limit: 50, hasMore: false, requests: [pending] });
  getDepartmentOptions.mockResolvedValue({ stations: [{ id: 'st-1', code: 'PUJ' }], terminals: [], supervisors: [] });
  getPermissionCatalog.mockResolvedValue(catalog);
  listAccessCandidates.mockResolvedValue([candidate]);
  listDepartmentActivity.mockResolvedValue({ entries: [], nextCursor: null });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); act(() => resetLanguageForTests('es')); });

describe('permission matrix', () => {
  it('grants read with any action and clears the module when read is removed', () => {
    const verify = requestsModule.actions[1];
    const read = requestsModule.actions[0];
    expect(togglePermission([], requestsModule, verify, true)).toEqual(['contracts.requests.read', 'contracts.requests.verify']);
    expect(togglePermission(['contracts.requests.read', 'contracts.requests.verify'], requestsModule, read, false)).toEqual([]);
  });
});

describe('DepartmentUsersPage', () => {
  it('requests access for a registered employee with custom permissions and a stable request id', async () => {
    requestDepartmentUserAccess.mockResolvedValue({ id: 'req-2' });
    renderWith(admin, <DepartmentUsersPage department="contracts" />);
    expect(await screen.findByText('Pendientes de validar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nombrar administrador' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Solicitar acceso' }));
    const form = screen.getByRole('dialog', { name: 'Solicitar acceso para un empleado' });
    expect(within(form).queryByRole('textbox', { name: 'Nombre' })).not.toBeInTheDocument();
    await userEvent.click(await within(form).findByRole('button', { name: /Luis Pérez/ }));
    expect(within(form).getByRole('checkbox', { name: 'PUJ' })).toBeChecked();
    await userEvent.click(within(form).getByRole('radio', { name: 'Permisos personalizados' }));
    await userEvent.click(within(form).getByRole('checkbox', { name: 'Solicitudes: Aprobar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Enviar a Gestión Humana' }));
    expect(requestDepartmentUserAccess).toHaveBeenCalledWith('contracts', expect.objectContaining({
      employeeId: 'emp-1', stationIds: ['st-1'], accessProfileId: null,
      permissionCodes: ['contracts.requests.approve', 'contracts.requests.read'],
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
    }));
    expect(requestDepartmentUserAccess.mock.calls[0][1]).not.toHaveProperty('email');
    expect(await screen.findByText(/Gestión Humana la validará/)).toBeInTheDocument();
  });

  it.each(['contracts', 'finance', 'operations', 'human-resources'])('offers no requisitions nor «Pedir personal» in %s (ADR-0047)', async department => {
    renderWith({ ...admin, department }, <DepartmentUsersPage department={department} />);
    const tabs = await screen.findByRole('tablist');
    expect(within(tabs).queryByRole('tab', { name: /Requisiciones/ })).not.toBeInTheDocument();
    expect(within(tabs).getByRole('tab', { name: 'Puestos' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pedir personal' })).not.toBeInTheDocument();
  });

  it('lets only the super administrator name an administrator from an employee', async () => {
    createDepartmentAdministrator.mockResolvedValue({ id: 'acc-9' });
    renderWith({ ...admin, kind: 'SuperAdministrator', department: null }, <DepartmentUsersPage department="contracts" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Nombrar administrador' }));
    const form = screen.getByRole('dialog', { name: 'Nombrar administrador' });
    await userEvent.click(await within(form).findByRole('button', { name: /Luis Pérez/ }));
    await userEvent.click(within(form).getByRole('button', { name: 'Generar contraseña' }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    // 2-N39: the naming carries the intent's Idempotency-Key, so a retry after a lost answer replays it.
    expect(createDepartmentAdministrator).toHaveBeenCalledWith('contracts', expect.objectContaining({
      employeeId: 'emp-1', stationIds: ['st-1'],
      temporaryPassword: expect.stringMatching(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{16}$/),
    }), expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(screen.queryByRole('button', { name: 'Crear sub-usuario' })).not.toBeInTheDocument();
  });

  it('edits a member within the stations of its employee record and explains a transferred account', async () => {
    const member = { id: 'acc-3', firstName: 'Rosa', lastName: 'Solicitudes', email: 'rosa@example.test', kind: 'Member',
      status: 'Active', accessProfileId: null, accessProfileName: null, permissions: ['contracts.requests.read'],
      stations: [{ id: 'st-1', code: 'PUJ' }], mustChangePassword: false, lastLoginAt: null, avatarMediaUrl: null,
      version: 'v-acc-3', employeeStations: [{ id: 'st-1', code: 'PUJ' }] };
    listDepartmentUsers.mockResolvedValue({ page: 1, limit: 25, total: 1, hasMore: false, users: [member] });
    getDepartmentOptions.mockResolvedValue({ stations: [{ id: 'st-1', code: 'PUJ' }, { id: 'st-2', code: 'SDQ' }],
      terminals: [], supervisors: [] });
    renderWith(admin, <DepartmentUsersPage department="contracts" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    const form = screen.getByRole('dialog', { name: 'Editar acceso' });
    // 2-N21: SDQ is the actor's but not the employee's; the edit only offers the employee's stations.
    expect(await within(form).findByRole('checkbox', { name: 'PUJ' })).toBeInTheDocument();
    expect(within(form).queryByRole('checkbox', { name: 'SDQ' })).not.toBeInTheDocument();
    expect(within(form).getByText('Estaciones del expediente del empleado que usted también tiene asignadas.'))
      .toBeInTheDocument();
    // 2-N07: the employee moved to another department; the code is explained, never the server title.
    updateDepartmentUser.mockRejectedValueOnce(Object.assign(new Error('Raw server title'),
      { status: 409, code: 'employee_transferred' }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(updateDepartmentUser).toHaveBeenCalledWith('contracts', 'acc-3', expect.objectContaining({
      stationIds: ['st-1'], expectedVersion: 'v-acc-3' }), expect.stringMatching(/^[0-9a-f-]{36}$/));
    const alert = await within(form).findByRole('alert');
    expect(alert).toHaveTextContent('se trasladó a otro departamento');
    expect(alert).not.toHaveTextContent('Raw server title');
  });

  it('leaves out of the edit a station an older edit kept outside the employee record and says so', async () => {
    // 2-N21: SDQ came from an edit before the rule; the record only has PUJ, so any save without it would be refused.
    const member = { id: 'acc-4', firstName: 'Ana', lastName: 'Heredada', email: 'ana@example.test', kind: 'Member',
      status: 'Active', accessProfileId: null, accessProfileName: null, permissions: ['contracts.requests.read'],
      stations: [{ id: 'st-1', code: 'PUJ' }, { id: 'st-2', code: 'SDQ' }], mustChangePassword: false, lastLoginAt: null,
      avatarMediaUrl: null, version: 'v-acc-4', employeeStations: [{ id: 'st-1', code: 'PUJ' }] };
    listDepartmentUsers.mockResolvedValue({ page: 1, limit: 25, total: 1, hasMore: false, users: [member] });
    getDepartmentOptions.mockResolvedValue({ stations: [{ id: 'st-1', code: 'PUJ' }, { id: 'st-2', code: 'SDQ' }],
      terminals: [], supervisors: [] });
    updateDepartmentUser.mockResolvedValue({ id: 'acc-4' });
    renderWith(admin, <DepartmentUsersPage department="contracts" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Editar' }));
    const form = screen.getByRole('dialog', { name: 'Editar acceso' });
    expect(await within(form).findByRole('checkbox', { name: 'PUJ' })).toBeChecked();
    expect(within(form).queryByRole('checkbox', { name: 'SDQ' })).not.toBeInTheDocument();
    expect(within(form).getByText(
      'La cuenta tiene estaciones que no están en el expediente del empleado (SDQ): al guardar se retiran.'))
      .toBeInTheDocument();
    // A change of permissions saves with the record's stations only.
    await userEvent.click(within(form).getByRole('checkbox', { name: 'Solicitudes: Aprobar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(updateDepartmentUser).toHaveBeenCalledWith('contracts', 'acc-4', expect.objectContaining({
      stationIds: ['st-1'], expectedVersion: 'v-acc-4',
      permissionCodes: ['contracts.requests.approve', 'contracts.requests.read'],
    }), expect.stringMatching(/^[0-9a-f-]{36}$/));
  });
});

// L1, 10-dic: until then the reset always failed (the API's Identity had no token provider) and its error went to the
// page behind the dialog's veil. Now the dialog says everything: what will happen, why a reset failed, that the result
// is unknown when no answer came, and what happens next; one request at a time, and the focus never drops to the page.
describe('DepartmentUsersPage «Restablecer clave»', () => {
  const rosa = { id: 'acc-3', firstName: 'Rosa', lastName: 'Solicitudes', email: 'rosa@example.test', kind: 'Member',
    status: 'Active', accessProfileId: null, accessProfileName: null, permissions: ['contracts.requests.read'],
    stations: [{ id: 'st-1', code: 'PUJ' }], mustChangePassword: false, lastLoginAt: null, avatarMediaUrl: null,
    version: 'v-acc-3', employeeStations: [{ id: 'st-1', code: 'PUJ' }] };
  const ines = { ...rosa, id: 'acc-5', firstName: 'Inés', lastName: 'Inactiva', email: 'ines@example.test',
    status: 'Disabled', version: 'v-acc-5' };
  const problem = (status, code) => Object.assign(new Error('Raw server title'), { status, code });
  const password = 'Synthetic-Reset!2026x';

  beforeEach(() => {
    listDepartmentUsers.mockResolvedValue({ page: 1, limit: 25, total: 2, hasMore: false, users: [rosa, ines] });
  });

  const rowOf = async email => (await screen.findByText(email)).closest('tr');
  const passwordOf = dialog => within(dialog).getByLabelText('Nueva contraseña temporal');
  const waited = { signal: expect.any(AbortSignal) };
  // Without an answer the reset may have been applied (the route takes no Idempotency-Key): the dialog says so.
  const unconfirmed = 'Puede que ya esté asignada. Se actualizó la lista. Si aún no se la ha dado a Rosa Solicitudes, '
    + 'reenvíela con la misma contraseña; si ya se la dio, pregúntele antes si pudo entrar, porque reenviarla reemplaza la '
    + 'clave que haya elegido.';
  async function openReset(access = admin, title = 'Restablecer clave de Rosa Solicitudes', button = 'Restablecer clave',
    wrap = ui => ui) {
    renderWith(access, wrap(<DepartmentUsersPage department="contracts" />));
    await userEvent.click(within(await rowOf('rosa@example.test')).getByRole('button', { name: button }));
    return screen.getByRole('dialog', { name: title });
  }

  it('assigns the temporary password and says in the dialog what happens next', async () => {
    resetDepartmentUserPassword.mockResolvedValue({ id: 'acc-3' });
    const dialog = await openReset();
    expect(dialog).toHaveTextContent('Al restablecerla se cierran las sesiones abiertas de Rosa Solicitudes');
    await userEvent.type(passwordOf(dialog), password);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Restablecer' }));
    expect(resetDepartmentUserPassword).toHaveBeenCalledWith('contracts', 'acc-3', password, waited);
    const done = await within(dialog).findByRole('status');
    expect(done).toHaveTextContent('Contraseña temporal asignada a Rosa Solicitudes. Entréguela por un canal autorizado: '
      + 'deberá cambiarla al entrar. Sus sesiones abiertas se cerraron y, si la cuenta estaba bloqueada por intentos '
      + 'fallidos, quedó desbloqueada.');
    expect(within(dialog).getByRole('button', { name: 'Cerrar' })).toHaveFocus();
    // The list is read again: the row then shows the first sign-in still pending.
    await waitFor(() => expect(listDepartmentUsers).toHaveBeenCalledTimes(2));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Contraseña temporal asignada a Rosa Solicitudes. Deberá cambiarla al entrar.');
  });

  it('explains a server failure inside the dialog, never as a connection problem, and keeps the password to retry', async () => {
    resetDepartmentUserPassword.mockRejectedValueOnce(problem(500)).mockResolvedValueOnce({ id: 'acc-3' });
    const dialog = await openReset();
    await userEvent.type(passwordOf(dialog), password);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Restablecer' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo restablecer la clave por un fallo del servidor, no de su conexión.');
    expect(alert).not.toHaveTextContent(/revise la conexión|no se sabe|Raw server title/i);
    expect(alert).toHaveAttribute('data-tone', 'danger');
    // The reason is in the open dialog, not on the page behind its veil.
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(passwordOf(dialog)).toHaveValue(password);
    // The focus left on «Restablecer» goes to the password, which now reads the reason before the policy.
    expect(passwordOf(dialog)).toHaveFocus();
    expect(passwordOf(dialog)).toHaveAccessibleDescription(/^No se pudo restablecer la clave por un fallo del servidor.*Al menos 14 caracteres/);
    expect(listDepartmentUsers).toHaveBeenCalledTimes(1);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Restablecer' }));
    expect(await within(dialog).findByRole('status')).toHaveTextContent('deberá cambiarla al entrar');
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    expect(resetDepartmentUserPassword).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a weak password', problem(400, 'password_policy'), 'La contraseña temporal no cumple la política', false, 'danger'],
    ['another administrator', problem(403, 'forbidden'), 'la de un administrador solo la restablece el superadministrador', false, 'danger'],
    ['the own account', problem(409, 'protected_user'), 'Esa cuenta está protegida: no puede modificarla desde aquí.', false, 'danger'],
    ['an account that left', problem(404, 'not_found'), 'ya no pertenece a este departamento. Se actualizó la lista.', true, 'danger'],
    ['a concurrent change', problem(409, 'version_conflict'), 'La cuenta cambió mientras restablecía la clave', true, 'danger'],
    ['too many requests', problem(429), 'Espere un minuto e inténtelo de nuevo.', false, 'danger'],
    ['no answer', new Error('No hay conexión con ELEVANT. Intente de nuevo.'),
      `No hubo respuesta del servidor (revise la conexión), así que no se sabe si la clave se restableció. ${unconfirmed}`, true, 'warning'],
    ['a gateway that timed out', problem(504), `El servidor no confirmó el resultado, así que no se sabe si la clave se restableció. ${unconfirmed}`, true, 'warning'],
    ['a gateway without the API', problem(502), 'El servidor no confirmó el resultado, así que no se sabe si la clave se restableció.', true, 'warning'],
    ['an unavailable service', problem(503), 'El servidor no confirmó el resultado, así que no se sabe si la clave se restableció.', true, 'warning'],
  ])('explains %s in its own words inside the dialog', async (_case, failure, text, rereads, tone) => {
    resetDepartmentUserPassword.mockRejectedValue(failure);
    const dialog = await openReset();
    await userEvent.type(passwordOf(dialog), password);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Restablecer' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent(/Raw server title|ELEVANT/);
    // A result nobody can confirm, which may have been applied, is a warning, never a failure.
    expect(alert).toHaveAttribute('data-tone', tone);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    // The typed password stays for the next attempt, identical when the result is unknown.
    expect(passwordOf(dialog)).toHaveValue(password);
    if (rereads) await waitFor(() => expect(listDepartmentUsers).toHaveBeenCalledTimes(2));
    else expect(listDepartmentUsers).toHaveBeenCalledTimes(1);
  });

  it('is busy while the reset runs and sends it once, even on a double click', async () => {
    let finish;
    resetDepartmentUserPassword.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const dialog = await openReset();
    await userEvent.type(passwordOf(dialog), password);
    await userEvent.dblClick(within(dialog).getByRole('button', { name: 'Restablecer' }));
    // Held, not disabled: a disabled control would drop the keyboard's focus to the page behind the dialog.
    const held = within(dialog).getByRole('button', { name: 'Restableciendo…' });
    expect(held).toHaveAttribute('aria-disabled', 'true');
    expect(held).not.toBeDisabled();
    expect(held).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Generar contraseña' })).toBeDisabled();
    expect(passwordOf(dialog)).toHaveAttribute('readonly');
    expect(passwordOf(dialog)).not.toBeDisabled();
    expect(dialog).toHaveAttribute('aria-busy', 'true');
    // Enter or Space on the held button sends nothing either.
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    // Neither another submit nor Escape gets through while it runs.
    fireEvent.submit(dialog.querySelector('form'));
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Restablecer clave de Rosa Solicitudes' })).toBeInTheDocument();
    expect(resetDepartmentUserPassword).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ id: 'acc-3' }); });
    expect(await within(dialog).findByRole('status')).toHaveTextContent('deberá cambiarla al entrar');
    expect(dialog).not.toHaveAttribute('aria-busy');
    expect(resetDepartmentUserPassword).toHaveBeenCalledTimes(1);
  });

  it('counts ñ and accented letters as the API does: symbols, never upper or lower case', async () => {
    resetDepartmentUserPassword.mockResolvedValue({ id: 'acc-3' });
    const dialog = await openReset();
    const input = passwordOf(dialog);
    expect(input).toHaveAccessibleDescription(
      'Al menos 14 caracteres con mayúscula, minúscula, número y símbolo; la ñ y las letras con tilde cuentan como símbolo.');
    // «Ñ» is no upper case for the API: refused here with the reason, and nothing is sent.
    await userEvent.type(input, 'Ñandu-2026-seguro');
    expect(input.validationMessage).toBe(
      'La contraseña necesita una mayúscula sin tilde (A-Z). La ñ y las letras con tilde cuentan como símbolo, no como letra.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Restablecer' }));
    expect(resetDepartmentUserPassword).not.toHaveBeenCalled();
    // «ñ» as the only symbol is enough, as it is for the API.
    await userEvent.clear(input);
    await userEvent.type(input, 'Mantequilla2026ñ');
    expect(input.validity.valid).toBe(true);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Restablecer' }));
    expect(resetDepartmentUserPassword).toHaveBeenCalledWith('contracts', 'acc-3', 'Mantequilla2026ñ', waited);
  });

  it('keeps the focus in the field sent with Enter and names the reason there when the reset fails', async () => {
    let fail;
    resetDepartmentUserPassword.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    const dialog = await openReset();
    const input = passwordOf(dialog);
    await userEvent.type(input, `${password}{Enter}`);
    expect(resetDepartmentUserPassword).toHaveBeenCalledTimes(1);
    // While it runs the field is read-only, not disabled: the keyboard stays in it.
    expect(input).toHaveAttribute('readonly');
    expect(input).not.toBeDisabled();
    expect(input).toHaveFocus();
    await userEvent.type(input, 'x');
    expect(input).toHaveValue(password);
    await act(async () => { fail(problem(400, 'password_policy')); });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('La contraseña temporal no cumple la política');
    expect(input).toHaveFocus();
    expect(input).not.toHaveAttribute('readonly');
    expect(input).toHaveAccessibleDescription(/^La contraseña temporal no cumple la política/);
  });

  it('stops waiting after 45 seconds: the result is unknown, the list is re-read and the password stays', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // The API never answers; the dialog's signal ends the wait, as it ends a real fetch.
      resetDepartmentUserPassword.mockImplementationOnce((_department, _id, _password, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('No hay conexión con ELEVANT. Intente de nuevo.')));
      }));
      const onStale = vi.fn();
      render(<ResetPasswordDialog department="contracts" user={rosa} onClose={vi.fn()} onReset={vi.fn()} onStale={onStale} />);
      const dialog = screen.getByRole('dialog', { name: 'Restablecer clave de Rosa Solicitudes' });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.type(passwordOf(dialog), `${password}{Enter}`);
      expect(resetDepartmentUserPassword).toHaveBeenCalledWith('contracts', 'acc-3', password, waited);
      await act(async () => { await vi.advanceTimersByTimeAsync(RESET_TIMEOUT_MS - 1_000); });
      expect(within(dialog).getByRole('button', { name: 'Restableciendo…' })).toHaveAttribute('aria-disabled', 'true');
      expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        `El servidor no respondió en 45 segundos, así que no se sabe si la clave se restableció. ${unconfirmed}`);
      expect(within(dialog).getByRole('alert')).toHaveAttribute('data-tone', 'warning');
      expect(onStale).toHaveBeenCalledTimes(1);
      expect(passwordOf(dialog)).toHaveValue(password);
      expect(passwordOf(dialog)).toHaveFocus();
      expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeEnabled();
      expect(within(dialog).getByRole('button', { name: 'Restablecer' })).not.toHaveAttribute('aria-disabled');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not offer it to an inactive account and says why', async () => {
    renderWith(admin, <DepartmentUsersPage department="contracts" />);
    const row = await rowOf('ines@example.test');
    const reset = within(row).getByRole('button', { name: 'Restablecer clave' });
    expect(reset).toBeDisabled();
    expect(reset).toHaveAccessibleDescription(
      'Reactive la cuenta para restablecer su clave: una cuenta inactiva no puede entrar.');
    expect(within(row).getByRole('button', { name: 'Reactivar' })).toBeEnabled();
    expect(within(await rowOf('rosa@example.test')).getByRole('button', { name: 'Restablecer clave' })).toBeEnabled();
  });

  it('speaks English inside a language scope', async () => {
    act(() => resetLanguageForTests('en'));
    resetDepartmentUserPassword.mockRejectedValueOnce(problem(500)).mockRejectedValueOnce(problem(504));
    const dialog = await openReset(admin, 'Reset password for Rosa Solicitudes', 'Reset password', ui => <LanguageScope>{ui}</LanguageScope>);
    await userEvent.type(within(dialog).getByLabelText('New temporary password'), password);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reset' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The password could not be reset because of a server failure, not your connection.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('The server did not confirm the result, so '
      + 'it is not known whether the password was reset. It may already be set. The list was refreshed. If you have not '
      + 'given it to Rosa Solicitudes yet, send it again with the same password; if you already did, first ask whether they '
      + 'could sign in, because sending it again replaces the password they chose.'));
  });
});

describe('departmentUsersMessages', () => {
  it('keeps Spanish and English in step', () => {
    const keys = (tree, prefix = '') => Object.entries(tree).flatMap(([key, value]) =>
      (value && typeof value === 'object' ? keys(value, `${prefix}${key}.`) : [`${prefix}${key}`]));
    expect(keys(departmentUsersMessages.en).sort()).toEqual(keys(departmentUsersMessages.es).sort());
  });
});

describe('DepartmentUsersPage language', () => {
  it('follows English inside a language scope', async () => {
    act(() => resetLanguageForTests('en'));
    renderWith(admin, <LanguageScope><DepartmentUsersPage department="contracts" /></LanguageScope>);
    expect(await screen.findByRole('heading', { name: 'Department users' })).toBeInTheDocument();
    expect(screen.getByText('Pending validation')).toBeInTheDocument();
    expect(screen.getByText('No users')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: /Requests/ }));
    expect(screen.getByText('Requested by')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel request' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Activity' }));
    expect(await screen.findByText('No activity')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Sign-ins' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Request access' }));
    const form = screen.getByRole('dialog', { name: 'Request access for an employee' });
    await userEvent.click(await within(form).findByRole('button', { name: /Luis Pérez/ }));
    expect(within(form).getByRole('radio', { name: 'Custom permissions' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send to Human Resources' })).toBeInTheDocument();
  });

  it('stays in Spanish outside a language scope even when English was chosen', async () => {
    act(() => resetLanguageForTests('en'));
    renderWith(admin, <DepartmentUsersPage department="contracts" />);
    expect(await screen.findByRole('heading', { name: 'Usuarios del departamento' })).toBeInTheDocument();
    expect(screen.getByText('Pendientes de validar')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Solicitar acceso' })).toBeInTheDocument();
  });
});

describe('temporary password generator', () => {
  it('always satisfies the policy and avoids look-alike characters', () => {
    for (let index = 0; index < 200; index += 1) {
      const password = generateTemporaryPassword();
      expect(password).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{16}$/);
      expect(password).not.toMatch(/[0O1lI]/);
    }
    expect(() => generateTemporaryPassword(10)).toThrow(RangeError);
  });
});

describe('AccessValidationsPage', () => {
  const validator = { kind: 'Administrator', department: 'human-resources', permissions: [], stations: [],
    canManageDepartmentUsers: true, canValidateAccessRequests: true };

  it('validates a request with the temporary password and its version', async () => {
    validateAccessRequest.mockResolvedValue({ id: 'account-1' });
    renderWith(validator, <AccessValidationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Validar' }));
    await userEvent.type(screen.getByLabelText('Contraseña temporal'), 'Synthetic-Member!5678');
    await userEvent.click(screen.getByRole('button', { name: 'Validar y crear cuenta' }));
    expect(validateAccessRequest).toHaveBeenCalledWith('req-1', 'Synthetic-Member!5678', 'v1');
    expect(await screen.findByText(/Cuenta de Rosa Solicitudes creada/)).toBeInTheDocument();
  });

  it('requires a reason to reject and reports a concurrent decision', async () => {
    rejectAccessRequest.mockRejectedValue(Object.assign(new Error('conflict'), { status: 409 }));
    renderWith(validator, <AccessValidationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Rechazar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Rechazar solicitud' }));
    expect(rejectAccessRequest).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole('textbox', { name: 'Motivo del rechazo' }), 'Correo personal');
    await userEvent.click(screen.getByRole('button', { name: 'Rechazar solicitud' }));
    expect(rejectAccessRequest).toHaveBeenCalledWith('req-1', 'Correo personal', 'v1');
    expect(await screen.findByText(/ya fue resuelta/)).toBeInTheDocument();
  });

  it('counts the rejection reason without the spaces at its ends, like the server (3 to 500)', async () => {
    renderWith(validator, <AccessValidationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Rechazar' }));
    const reason = screen.getByRole('textbox', { name: 'Motivo del rechazo' });
    await userEvent.type(reason, '   ab   ');
    expect(reason.validationMessage).toBe('Escriba al menos 3 caracteres sin contar los espacios de los extremos (ahora tiene 2).');
    await userEvent.click(screen.getByRole('button', { name: 'Rechazar solicitud' }));
    expect(rejectAccessRequest).not.toHaveBeenCalled();
    await userEvent.type(reason, 'c');
    expect(reason.validity.valid).toBe(true);
  });

  it('explains a request whose administrator left the department and re-reads the queue (2-N33)', async () => {
    validateAccessRequest.mockRejectedValue(Object.assign(new Error('Raw server title'),
      { status: 409, code: 'requester_no_longer_administrator' }));
    renderWith(validator, <AccessValidationsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Validar' }));
    await userEvent.type(screen.getByLabelText('Contraseña temporal'), 'Synthetic-Member!5678');
    await userEvent.click(screen.getByRole('button', { name: 'Validar y crear cuenta' }));
    const alert = await screen.findByText(/Quien pidió este acceso ya no administra el departamento/);
    expect(alert).not.toHaveTextContent('Raw server title');
    expect(listAccessRequests.mock.calls.length).toBeGreaterThan(1);
  });

  it('hides decisions from accounts that cannot validate', async () => {
    renderWith({ ...validator, canValidateAccessRequests: false }, <AccessValidationsPage />);
    expect(await screen.findByText('Rosa Solicitudes')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Validar' })).not.toBeInTheDocument();
  });
});
