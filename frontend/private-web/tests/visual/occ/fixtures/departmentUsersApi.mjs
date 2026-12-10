import { STATION } from './occApi.mjs';
import { SCREENS_ACCESS, createScreensApi } from './screensApi.mjs';

// Synthetic answers of the ELEVANT API for «Usuarios del departamento» of the Centro de Operaciones (/admin-occ/users)
// in the visual suite (lane L1, 10-dic): the OCC administrator who manages the department's users, the reads of the
// page and the one command its «Restablecer clave» sends. Everything else is fixtures/screensApi.mjs's (the frame's
// notices and change feed) in its `data` scenario. Every id, name and email is invented.

const DEPARTMENT = 'operations';
const BASE = `/api/v1/governance/departments/${DEPARTMENT}`;

export const DEPARTMENT_USERS_PATHS = Object.freeze({
  summary: `${BASE}/summary`,
  users: `${BASE}/users`,
  profiles: `${BASE}/access-profiles`,
  options: `${BASE}/options`,
  requests: '/api/v1/governance/access-requests',
  catalog: '/api/v1/governance/catalog',
});
// POST governance/departments/operations/users/{id}/password-reset; a spec matches it to cut the answer off.
export const DEPARTMENT_USER_RESET = new RegExp(`^${BASE}/users/([0-9a-f-]{36})/password-reset$`);
const RESET = DEPARTMENT_USER_RESET;

/** The OCC administrator of the screens, who also manages the department's users (`administratorsOnly` modules). */
export const DEPARTMENT_USERS_ACCESS = Object.freeze({ ...SCREENS_ACCESS, canManageDepartmentUsers: true });

const uuid = index => `3c4d5e6f-0000-4000-8000-${String(index).padStart(12, '0')}`;
const PUJ = Object.freeze({ id: STATION.stationId, code: STATION.stationCode });
const PROFILE = Object.freeze({ id: uuid(90), name: 'Coordinación de prueba' });

/** The ids of the users the spec works with. */
export const DEPARTMENT_USER_IDS = Object.freeze({
  administrator: uuid(1),
  member: uuid(2),
  rampAgent: uuid(3),
  inactive: uuid(4),
});

function account(id, [firstName, lastName, email], kind, { status = 'Active', profile = null, mustChangePassword = false } = {}) {
  return {
    id, firstName, lastName, email, kind, status, accessProfileId: profile?.id ?? null, accessProfileName: profile?.name ?? null,
    permissions: kind === 'Member' && !profile ? ['operations.review.read'] : [], stations: [PUJ],
    mustChangePassword, lastLoginAt: '2026-12-09T13:05:00Z', avatarMediaUrl: null,
    version: `AAAAAAAAB${id.slice(-2)}=`, employeeStations: [PUJ],
  };
}

/**
 * GET governance/departments/operations/users: the administrator (managed by Superadministración), an active
 * sub-user on a template, a ramp agent and an inactive sub-user. `resetIds` are the accounts whose password was reset:
 * the API then asks them to change it at their next sign-in.
 */
export function departmentUsers(resetIds = new Set()) {
  const pending = id => resetIds.has(id);
  const users = [
    account(DEPARTMENT_USER_IDS.administrator, ['Coordinación', 'Prueba', 'coordinacion.prueba@elevant.test'], 'Administrator'),
    account(DEPARTMENT_USER_IDS.member, ['Rosa', 'Prueba', 'rosa.prueba@elevant.test'], 'Member',
      { profile: PROFILE, mustChangePassword: pending(DEPARTMENT_USER_IDS.member) }),
    account(DEPARTMENT_USER_IDS.rampAgent, ['Agente', 'Prueba Uno', 'agente.uno@elevant.test'], 'RampAgent',
      { mustChangePassword: pending(DEPARTMENT_USER_IDS.rampAgent) }),
    account(DEPARTMENT_USER_IDS.inactive, ['Inés', 'Prueba', 'ines.prueba@elevant.test'], 'Member', { status: 'Disabled' }),
  ];
  return { page: 1, limit: 25, total: users.length, hasMore: false, users };
}

const summary = resetIds => ({
  department: DEPARTMENT, label: 'Centro de Operaciones', administrators: 1, members: 2, rampAgents: 1, inactive: 1,
  pendingRequests: 0, pendingFirstLogin: resetIds.size, activeProfiles: 1,
});

const PROFILES = Object.freeze([{
  id: PROFILE.id, department: DEPARTMENT, name: PROFILE.name, description: 'Consulta de la revisión de cierres.',
  isActive: true, permissions: ['operations.review.read'], members: 1, version: 'AAAAAAAAC90=',
}]);

const CATALOG = Object.freeze([{
  department: DEPARTMENT, label: 'Centro de Operaciones',
  modules: [{ key: 'review', label: 'Revisión', section: 'Operación', actions: [
    { code: 'operations.review.read', action: 'read', label: 'Ver' },
  ] }],
}]);

/**
 * The Problem Details of the API's exception handler (GlobalExceptionHandler): a 500 with no `code`, as the reset
 * answered before 10-dic. The dialog explains it with its own words, never with this title.
 */
export const RESET_SERVER_ERROR = Object.freeze({
  type: 'https://www.rfc-editor.org/rfc/rfc9110.html#name-500-internal-server-error',
  title: 'An unexpected error occurred.', status: 500, instance: '/api/v1/governance/departments/operations/users',
  traceId: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
});

/**
 * The API handler for support/isolate.mjs: the access of DEPARTMENT_USERS_ACCESS and the reads of the page. Its
 * password reset answers 200 with the account id (`reset: 'ok'`, and the account's next read asks for the change of
 * password), RESET_SERVER_ERROR (`reset: 'server-error'`) or, as the proxy in front of the API does when the API does
 * not answer in time, a 504 without Problem Details (`reset: 'gateway-timeout'`). With `hold`, every reset waits for
 * `releaseReset()` before it answers, so a spec sees the dialog while it runs. `resets` lists the resets that reached
 * the API: the account and the body.
 */
export function createDepartmentUsersApi({ reset = 'ok', hold = false } = {}) {
  if (!['ok', 'server-error', 'gateway-timeout'].includes(reset)) throw new RangeError(`Unknown reset answer: ${reset}`);
  const screens = createScreensApi('data');
  const resetIds = new Set();
  const held = [];
  const api = { resets: [], reads: new Map() };
  api.readsOf = path => api.reads.get(path) ?? 0;
  api.releaseReset = () => { held.splice(0).forEach(release => release()); };
  const served = (url, answer) => {
    api.reads.set(url.pathname, (api.reads.get(url.pathname) ?? 0) + 1);
    return answer;
  };
  api.handle = async (request, url) => {
    const target = RESET.exec(url.pathname)?.[1];
    if (request.method() === 'POST' && target) {
      api.resets.push({ id: target, body: request.postDataJSON() });
      if (hold) await new Promise(release => { held.push(release); });
      if (reset === 'server-error') return { status: 500, json: { ...RESET_SERVER_ERROR, instance: url.pathname } };
      if (reset === 'gateway-timeout') return { status: 504 };
      resetIds.add(target);
      return { status: 200, json: { id: target } };
    }
    if (request.method() !== 'GET') return screens.handle(request, url);
    if (url.pathname === '/api/v1/governance/me/access') return served(url, { status: 200, json: DEPARTMENT_USERS_ACCESS });
    if (url.pathname === DEPARTMENT_USERS_PATHS.summary) return served(url, { status: 200, json: summary(resetIds) });
    if (url.pathname === DEPARTMENT_USERS_PATHS.users) return served(url, { status: 200, json: departmentUsers(resetIds) });
    if (url.pathname === DEPARTMENT_USERS_PATHS.profiles) return served(url, { status: 200, json: PROFILES });
    if (url.pathname === DEPARTMENT_USERS_PATHS.options) {
      return served(url, { status: 200, json: { stations: [PUJ], terminals: [], supervisors: [] } });
    }
    if (url.pathname === DEPARTMENT_USERS_PATHS.requests) {
      return served(url, { status: 200, json: { page: 1, limit: 50, hasMore: false, requests: [] } });
    }
    if (url.pathname === DEPARTMENT_USERS_PATHS.catalog) return served(url, { status: 200, json: CATALOG });
    return screens.handle(request, url);
  };
  return api;
}
