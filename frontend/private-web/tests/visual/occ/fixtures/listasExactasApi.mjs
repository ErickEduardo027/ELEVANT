import { STATION } from './occApi.mjs';
import { SCREENS_ACCESS, createScreensApi } from './screensApi.mjs';

// Synthetic answers of the ELEVANT API for the exact lists of AVIAM Web in the visual suite (lane L2, 10 de diciembre
// de 2026): «Usuarios del departamento» of the OCC (/admin-occ/users) and its «Perfiles operativos» tab, the ramp
// agents' directory (RampProfilesPanel), whose «Supervisor» field is the exact Combobox (src/components/Combobox.jsx).
// On top of screensApi.mjs (the OCC frame's reads), it answers the account of an OCC administrator who also manages
// the department's users, the department's governance reads and the directory. It accepts no command: a save gets the
// isolation's 404, and the spec checks that none is sent. Every id, name and employee number is invented.

const uuid = (group, index) => `${group}-0000-4000-8000-${String(index).padStart(12, '0')}`;
const STATION_NAME = 'Aeropuerto de prueba de Punta Cana';

/** The OCC administrator of the work screens, who also manages the department's users (the module is theirs). */
export const LISTAS_ACCESS = Object.freeze({ ...SCREENS_ACCESS, canManageDepartmentUsers: true });

export const LISTAS_PATHS = Object.freeze({
  access: '/api/v1/governance/me/access',
  summary: '/api/v1/governance/departments/operations/summary',
  users: '/api/v1/governance/departments/operations/users',
  accessProfiles: '/api/v1/governance/departments/operations/access-profiles',
  options: '/api/v1/governance/departments/operations/options',
  accessRequests: '/api/v1/governance/access-requests',
  catalog: '/api/v1/governance/catalog',
  rampProfiles: '/api/v1/human-resources/ramp-profiles',
});

const TERMINALS = Object.freeze({
  A: Object.freeze({ id: uuid('a7e1c0d2', 1), stationId: STATION.stationId, code: 'A', name: 'Terminal A' }),
  B: Object.freeze({ id: uuid('a7e1c0d2', 2), stationId: STATION.stationId, code: 'B', name: 'Terminal B' }),
});

/**
 * The ramp agents of the directory, by who they are to the supervisor field of Lucía Prueba Ramos (the profile the
 * spec edits): Ana, Carla and Óscar can supervise her; Marco reports to her (choosing him would close a loop), Inés is
 * inactive, and Lucía cannot supervise herself.
 */
export const RAMP_AGENTS = Object.freeze({
  ana: Object.freeze({ id: uuid('a5e1c0d2', 1), firstName: 'Ana', lastName: 'Prueba Pérez', employeeNumber: 'VIS-RA-101',
    category: 'Supervisora de rampa' }),
  lucia: Object.freeze({ id: uuid('a5e1c0d2', 2), firstName: 'Lucía', lastName: 'Prueba Ramos', employeeNumber: 'VIS-RA-102' }),
  marco: Object.freeze({ id: uuid('a5e1c0d2', 3), firstName: 'Marco', lastName: 'Prueba Díaz', employeeNumber: 'VIS-RA-103',
    supervisor: 'lucia' }),
  ines: Object.freeze({ id: uuid('a5e1c0d2', 4), firstName: 'Inés', lastName: 'Prueba Baja', employeeNumber: 'VIS-RA-104',
    isActive: false }),
  oscar: Object.freeze({ id: uuid('a5e1c0d2', 5), firstName: 'Óscar', lastName: 'Prueba Núñez', employeeNumber: 'VIS-RA-105',
    supervisor: 'ana', terminal: 'B' }),
  carla: Object.freeze({ id: uuid('a5e1c0d2', 6), firstName: 'Carla', lastName: 'Prueba Méndez', employeeNumber: 'VIS-RA-106',
    terminal: 'B' }),
});

/** «Nombre Apellidos» of an agent of RAMP_AGENTS, as the field and the directory write it. */
export const agentName = key => `${RAMP_AGENTS[key].firstName} ${RAMP_AGENTS[key].lastName}`;

function rampProfile(agent, index) {
  const isActive = agent.isActive ?? true;
  const terminal = TERMINALS[agent.terminal ?? 'A'];
  return {
    id: agent.id, firstName: agent.firstName, lastName: agent.lastName, employeeNumber: agent.employeeNumber,
    category: agent.category ?? 'Agente de rampa', hireDate: '2024-03-01', isActive,
    stations: isActive ? [{ id: STATION.stationId, code: STATION.stationCode, name: STATION_NAME }] : [],
    hasAccount: true, avatarMediaUrl: null, terminals: isActive ? [{ ...terminal }] : [],
    supervisorProfileId: agent.supervisor ? RAMP_AGENTS[agent.supervisor].id : null,
    accountStatus: isActive ? 'Active' : 'Disabled', version: `AAAAAAAAR${String(index + 1).padStart(2, '0')}=`,
  };
}

/** GET human-resources/ramp-profiles: the directory, the station of the account and its terminals. */
export function rampDirectory() {
  return {
    profiles: Object.values(RAMP_AGENTS).map(rampProfile),
    availableStations: [{ id: STATION.stationId, code: STATION.stationCode, name: STATION_NAME }],
    availableTerminals: Object.values(TERMINALS).map(terminal => ({ ...terminal })),
  };
}

/** GET governance/departments/operations/summary. */
export const departmentSummary = () => ({
  department: 'operations', label: 'Centro de Operaciones', administrators: 1, members: 0, rampAgents: 6, inactive: 1,
  pendingRequests: 0, pendingFirstLogin: 0, activeProfiles: 0,
});

// The department's other reads: no user account besides the administrator's, no template and no request.
function governanceAnswer(url) {
  switch (url.pathname) {
    case LISTAS_PATHS.access: return { status: 200, json: LISTAS_ACCESS };
    case LISTAS_PATHS.summary: return { status: 200, json: departmentSummary() };
    case LISTAS_PATHS.users: return { status: 200, json: { page: 1, limit: 25, total: 0, hasMore: false, users: [] } };
    case LISTAS_PATHS.accessProfiles: return { status: 200, json: [] };
    case LISTAS_PATHS.accessRequests: return { status: 200, json: { page: 1, limit: 50, hasMore: false, requests: [] } };
    case LISTAS_PATHS.options:
      return { status: 200, json: { stations: [{ id: STATION.stationId, code: STATION.stationCode, name: STATION_NAME }],
        terminals: [], supervisors: [] } };
    case LISTAS_PATHS.catalog: return { status: 200, json: [] };
    case LISTAS_PATHS.rampProfiles: return { status: 200, json: rampDirectory() };
    default: return null;
  }
}

/**
 * The API handler for support/isolate.mjs: the reads above, then every read of screensApi.mjs (the OCC frame) in its
 * `data` scenario. Any command gets the isolation's 404.
 */
export function createListasExactasApi() {
  const screens = createScreensApi('data');
  return {
    handle(request, url) {
      if (request.method() !== 'GET') return null;
      return governanceAnswer(url) ?? screens.handle(request, url);
    },
  };
}
