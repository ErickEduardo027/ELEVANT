import { STATION } from './occApi.mjs';
import { API_PATHS, COVERAGE_AGENTS, COVERAGE_TERMINALS, coverageBoard, createScreensApi } from './screensApi.mjs';

// «Cobertura de posiciones» as the API answers it since 10 de diciembre de 2026, for the visual suite (lane L3): the
// board of screensApi.mjs read with includeEligibility=true, and the two commands the coverage specs send.
// - The board has one more agent, who lacks nothing (FREE_AGENT). The read with includeEligibility brings what the
//   form needs to explain each choice before sending it: each agent's permits with their validity, the expiries of
//   the airport ID, the ramp driving licence and the bridge qualification, their terminal scope (Tres only in B, Siete
//   in A and B), the permits each stand requires (none) and the station's ramp agents the board does not list
//   (UNAVAILABLE_AGENTS). Cuatro's airport ID ended three days before the date. A read without the parameter answers
//   the same board without those keys, as an API before 10-dic would.
// - A new coverage is refused because another seat has just covered A4 (STAND_TAKEN_REFUSAL): from then on the board
//   has that coverage (TAKEN_COVERAGE, «Agente de prueba Seis» on A4 06:00–11:00), so the page names who covers it
//   and until when after reading the board again.
// - «Liberar» releases a coverage of the board and answers the board without it, as a command answers it: none of the
//   keys of includeAssignment or includeEligibility. A coverage it does not know answers a 404.
// Every other path is createScreensApi('data')'s. Times are UTC: 10:00Z is 06:00 at the station (UTC−4). Every
// answer passes the strict validators of @elevant/api-client (tests/visualCoverageFixtures.test.js checks them).

const uuid = (group, index) => `${group}-0000-4000-8000-${String(index).padStart(12, '0')}`;
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString()
  .slice(0, 10);
const RELEASE_PATH = /^\/api\/v1\/occ\/coverage\/([0-9a-f-]{36})\/release$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The agent the eligibility read adds: shift 06:00–14:00 in Terminal A, with a scope in A and B, every document
 * current and no coverage.
 */
export const FREE_AGENT = Object.freeze({ agentId: uuid('c2a1b2c3', 7), name: 'Agente de prueba Siete',
  employeeNumber: 'VIS-RA-007', terminal: 'A', shift: Object.freeze(['10:00', '18:00']) });

/**
 * The station's active ramp agents the board does not list, with why (unavailableAgents): Ocho has no shift that day,
 * Nueve an approved absence, and Diez a night shift that began the day before (22:00–06:00 at the station, in A).
 */
export const UNAVAILABLE_AGENTS = Object.freeze({
  ocho: Object.freeze({ agentId: uuid('c2a1b2c3', 8), name: 'Agente de prueba Ocho', employeeNumber: 'VIS-RA-008',
    reason: 'no_shift' }),
  nueve: Object.freeze({ agentId: uuid('c2a1b2c3', 9), name: 'Agente de prueba Nueve', employeeNumber: 'VIS-RA-009',
    reason: 'absent' }),
  diez: Object.freeze({ agentId: uuid('c2a1b2c3', 10), name: 'Agente de prueba Diez', employeeNumber: 'VIS-RA-010',
    reason: 'previous_day_shift', terminalCode: 'A' }),
});

/** The coverages of the board by agent (screensApi.mjs): what «Liberar» acts on. */
export const COVERAGE_IDS = Object.freeze({ uno: uuid('c3a1b2c3', 1), dos: uuid('c3a1b2c3', 2),
  seisReinforcement: uuid('c3a1b2c3', 3), tres: uuid('c3a1b2c3', 4) });

/** The coverage another seat records while the spec is choosing: Seis on A4, 06:00–11:00 at the station. */
export const TAKEN_COVERAGE = Object.freeze({ id: uuid('c3a1b2c3', 5), agent: 'seis', stand: 'A4',
  window: Object.freeze(['10:00', '15:00']) });

/** What the API answers the new coverage: a stand of it is already covered in those hours (a 422). */
export const STAND_TAKEN_REFUSAL = Object.freeze({
  type: 'https://tools.ietf.org/html/rfc4918#section-11.2', title: 'Unprocessable Entity', status: 422,
  code: 'coverage_rejected', reasons: Object.freeze(['stand_taken']),
});

const COVERAGE_NOT_FOUND = Object.freeze({
  type: 'https://tools.ietf.org/html/rfc9110#section-15.5.5', title: 'Not Found', status: 404,
  code: 'coverage_not_found',
});

// What each agent holds besides the board's has-flags: the latest cycle of each permit and the expiries. A document
// the board says the agent has is current well past the date; Cuatro's airport ID ended three days before it.
function documentsOf(key, agent, date) {
  const permits = [];
  const facts = {};
  if (agent.hasAirportPermit) {
    permits.push({ code: 'AirportId', name: 'Carnet aeroportuario', validFrom: addDays(date, -300),
      validUntil: addDays(date, 400) });
    facts.airportPermitValidUntil = addDays(date, 400);
  } else if (key === 'cuatro') {
    permits.push({ code: 'AirportId', name: 'Carnet aeroportuario', validFrom: addDays(date, -368),
      validUntil: addDays(date, -3) });
    facts.airportPermitValidUntil = addDays(date, -3);
  }
  if (agent.hasDriverLicense) {
    permits.push({ code: 'RampDriverLicense', name: 'Licencia de conducir de rampa', validFrom: addDays(date, -200),
      validUntil: addDays(date, 300) });
    facts.driverLicenseValidUntil = addDays(date, 300);
  }
  if (agent.hasBridgeQualification) facts.bridgeQualificationValidUntil = addDays(date, 250);
  return { permits, ...facts };
}

// Tres works only in B and Siete in A and B; the others only in A.
const terminalScope = key => ({ tres: ['B'], siete: ['A', 'B'] }[key] ?? ['A'])
  .map(code => COVERAGE_TERMINALS[code].terminalId);

/**
 * The board of `date` (screensApi.mjs's operation date without one) with what the API has recorded meanwhile
 * (`taken`, the coverage of TAKEN_COVERAGE, and the coverages `released`), with the keys of includeEligibility when
 * `eligibility` asks for them.
 */
export function eligibilityCoverageBoard({ stationId = STATION.stationId, date: asked, eligibility = true,
  taken = false, released = [] } = {}) {
  const base = coverageBoard('data', { stationId, date: asked });
  // The date asked for, or screensApi.mjs's operation date.
  const { date } = base;
  const standOf = code => base.stands.find(stand => stand.code === code);
  const owner = COVERAGE_AGENTS[TAKEN_COVERAGE.agent];
  const coverages = [
    ...base.coverages,
    ...(taken ? [{
      id: TAKEN_COVERAGE.id, agentId: owner.agentId, agentName: owner.name,
      terminalId: COVERAGE_TERMINALS.A.terminalId, terminalCode: 'A',
      stands: [{ standId: standOf(TAKEN_COVERAGE.stand).standId, code: TAKEN_COVERAGE.stand }],
      startsAt: `${date}T${TAKEN_COVERAGE.window[0]}:00Z`, endsAt: `${date}T${TAKEN_COVERAGE.window[1]}:00Z`,
      mentorAgentId: null, mentorName: null, vehicleCode: null, isReinforcement: false,
    }] : []),
  ].filter(item => !released.includes(item.id));
  const coveredBy = code => coverages.filter(item => item.stands.some(stand => stand.code === code))
    .map(item => item.agentName);
  const stands = base.stands.map(stand => ({ ...stand, coveredBy: coveredBy(stand.code) }));
  // Siete is an agent of the board like the others: only what explains each choice depends on the parameter.
  const free = {
    agentId: FREE_AGENT.agentId, name: FREE_AGENT.name, employeeNumber: FREE_AGENT.employeeNumber,
    terminalId: COVERAGE_TERMINALS.A.terminalId, terminalCode: 'A',
    shiftStartsAt: `${date}T${FREE_AGENT.shift[0]}:00Z`, shiftEndsAt: `${date}T${FREE_AGENT.shift[1]}:00Z`,
    isJunior: false, hasAirportPermit: true, hasDriverLicense: true, hasBridgeQualification: true, isAbsent: false,
  };
  const board = { ...base, coverages, stands, agents: [...base.agents, free] };
  if (!eligibility) return board;

  const keys = [...Object.keys(COVERAGE_AGENTS), 'siete'];
  return {
    ...board,
    stands: board.stands.map(stand => ({ ...stand, requiredPermits: [] })),
    agents: board.agents.map((agent, index) => ({ ...agent, ...documentsOf(keys[index], agent, date),
      terminalIds: terminalScope(keys[index]) })),
    // Diez's shift runs from 22:00 of the day before to 06:00 of the date, at the station.
    unavailableAgents: Object.values(UNAVAILABLE_AGENTS).map(({ terminalCode, ...item }) => (terminalCode
      ? { ...item, shiftStartsAt: `${date}T02:00:00Z`, shiftEndsAt: `${date}T10:00:00Z`, terminalCode } : item)),
  };
}

/**
 * The API handler of the coverage specs (support/isolate.mjs): createScreensApi('data') with the board of
 * eligibilityCoverageBoard and the two commands above. `reads` and `readsOf` count the answers by path, `commands`
 * lists the paths of the commands and `bodies` what each creation sent; `taken` and `released` are what the API has
 * recorded so far.
 */
export function createCoverageApi() {
  const api = createScreensApi('data');
  const base = api.handle;
  api.bodies = [];
  api.taken = false;
  api.released = [];
  const known = () => new Set([...Object.values(COVERAGE_IDS), ...(api.taken ? [TAKEN_COVERAGE.id] : [])]);
  api.handle = (request, url) => {
    const method = request.method();
    const release = RELEASE_PATH.exec(url.pathname)?.[1];
    if (method === 'POST' && url.pathname === API_PATHS.coverage) {
      api.commands.push(url.pathname);
      let body = null;
      try { body = request.postDataJSON?.() ?? null; } catch { body = null; }
      api.bodies.push(body);
      api.taken = true;
      return { status: 422, json: STAND_TAKEN_REFUSAL };
    }
    if (method === 'POST' && release) {
      api.commands.push(url.pathname);
      const date = url.searchParams.get('date');
      if (!DATE.test(date ?? '') || !known().has(release) || api.released.includes(release)) {
        return { status: 404, json: COVERAGE_NOT_FOUND };
      }
      api.released.push(release);
      // A command answers the board without the keys of includeAssignment and includeEligibility.
      return { status: 200, json: eligibilityCoverageBoard({ date, eligibility: false, taken: api.taken,
        released: api.released }) };
    }
    if (method === 'GET' && url.pathname === API_PATHS.coverage) {
      api.reads.set(url.pathname, (api.reads.get(url.pathname) ?? 0) + 1);
      return { status: 200, json: eligibilityCoverageBoard({
        stationId: url.searchParams.get('stationId') ?? undefined, date: url.searchParams.get('date') ?? undefined,
        eligibility: url.searchParams.get('includeEligibility') === 'true', taken: api.taken, released: api.released,
      }) };
    }
    return base(request, url);
  };
  return api;
}
