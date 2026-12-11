import { createElevantApiClient } from '@elevant/api-client';
import { describe, expect, it } from 'vitest';
import { classifyAgents } from '../src/features/position-coverage/coverageEligibility';
import { STATION } from './visual/occ/fixtures/occApi.mjs';
import { API_PATHS, COVERAGE_AGENTS, COVERAGE_TERMINALS } from './visual/occ/fixtures/screensApi.mjs';
import {
  COVERAGE_IDS, FREE_AGENT, STAND_TAKEN_REFUSAL, TAKEN_COVERAGE, UNAVAILABLE_AGENTS, createCoverageApi,
  eligibilityCoverageBoard,
} from './visual/occ/fixtures/coverageApi.mjs';

// The coverage API of the visual suite since 10-dic (tests/visual/occ/fixtures/coverageApi.mjs) must be answers the
// app accepts, and tell the story the coverage spec reads: the shared client validates them strictly, so a fixture
// that drifted from the contract would leave the screen in its error state instead of drawing what the screenshots
// are for.

function clientAnswering(body, { status = 200 } = {}) {
  return createElevantApiClient({
    baseUrl: 'https://api.elevant.test',
    getAccessToken: () => 'visual-suite-token',
    fetch: async () => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json' },
    }),
  });
}

// What the stub answers, as the isolation of the visual suite would ask it.
const answer = (api, method, path, body = null) => api.handle({ method: () => method, postDataJSON: () => body },
  new URL(`https://api.elevant.test${path}`));
const DATE = '2026-12-10';
const KEY = '8f0e1d2c-3b4a-4596-8877-665544332211';
const READ = `${API_PATHS.coverage}?stationId=${STATION.stationId}&date=${DATE}&includeAssignment=true`
  + '&includeEligibility=true';
const terminalA = board => board.terminals.find(item => item.code === 'A');
const names = entries => entries.map(entry => entry.agent.name);

describe('visual suite coverage fixtures (10-dic)', () => {
  it('the read with includeEligibility passes the strict validator; one that did not ask refuses its keys', async () => {
    const board = eligibilityCoverageBoard({ date: DATE });
    await expect(clientAnswering(board).getOccCoverage(STATION.stationId, DATE,
      { includeAssignment: true, includeEligibility: true })).resolves.toEqual(board);
    await expect(clientAnswering(board).getOccCoverage(STATION.stationId, DATE)).rejects.toThrow();
    // Without the parameter, the board of an API before 10-dic: no key of includeEligibility, and valid.
    const plain = eligibilityCoverageBoard({ date: DATE, eligibility: false });
    expect(plain).not.toHaveProperty('unavailableAgents');
    expect(plain.agents.every(agent => !('permits' in agent) && !('terminalIds' in agent))).toBe(true);
    expect(plain.agents.map(agent => agent.agentId)).toEqual(board.agents.map(agent => agent.agentId));
    expect(plain.agents.at(-1)).toMatchObject({ agentId: FREE_AGENT.agentId, name: 'Agente de prueba Siete' });
    await expect(clientAnswering(plain).getOccCoverage(STATION.stationId, DATE)).resolves.toEqual(plain);
    // The stub answers the read by its parameters.
    const api = createCoverageApi();
    expect(answer(api, 'GET', READ).json).toEqual(board);
    expect(answer(api, 'GET', `${API_PATHS.coverage}?stationId=${STATION.stationId}&date=${DATE}`).json).toEqual(plain);
    expect(api.readsOf(API_PATHS.coverage)).toBe(2);
  });

  it('says who has what: the free agent, the expired airport ID, the scopes and the agents not listed', () => {
    const board = eligibilityCoverageBoard({ date: DATE });
    const agent = id => board.agents.find(item => item.agentId === id);
    expect(agent(FREE_AGENT.agentId)).toMatchObject({ name: 'Agente de prueba Siete', terminalCode: 'A',
      shiftStartsAt: `${DATE}T10:00:00Z`, shiftEndsAt: `${DATE}T18:00:00Z`, hasAirportPermit: true,
      terminalIds: [COVERAGE_TERMINALS.A.terminalId, COVERAGE_TERMINALS.B.terminalId] });
    expect(agent(COVERAGE_AGENTS.cuatro.agentId)).toMatchObject({ hasAirportPermit: false,
      airportPermitValidUntil: '2026-12-07' });
    expect(agent(COVERAGE_AGENTS.tres.agentId).terminalIds).toEqual([COVERAGE_TERMINALS.B.terminalId]);
    expect(agent(COVERAGE_AGENTS.dos.agentId)).not.toHaveProperty('driverLicenseValidUntil');
    expect(board.stands.every(stand => Array.isArray(stand.requiredPermits) && stand.requiredPermits.length === 0))
      .toBe(true);
    expect(board.unavailableAgents).toEqual([
      { agentId: UNAVAILABLE_AGENTS.ocho.agentId, name: 'Agente de prueba Ocho', employeeNumber: 'VIS-RA-008',
        reason: 'no_shift' },
      { agentId: UNAVAILABLE_AGENTS.nueve.agentId, name: 'Agente de prueba Nueve', employeeNumber: 'VIS-RA-009',
        reason: 'absent' },
      { agentId: UNAVAILABLE_AGENTS.diez.agentId, name: 'Agente de prueba Diez', employeeNumber: 'VIS-RA-010',
        reason: 'previous_day_shift', shiftStartsAt: `${DATE}T02:00:00Z`, shiftEndsAt: `${DATE}T10:00:00Z`,
        terminalCode: 'A' },
    ]);
  });

  it('tells the story of the spec with the web\'s own rules: the hours typed free Seis and leave Cinco out', () => {
    const board = eligibilityCoverageBoard({ date: DATE });
    const terminal = terminalA(board);
    const whole = classifyAgents({ board, terminal, date: DATE });
    expect(names(whole.available)).toEqual(['Agente de prueba Siete']);
    expect(whole.blocked.map(entry => [entry.agent.name, entry.reasons])).toEqual([
      ['Agente de prueba Uno', ['agent_overlap']],
      ['Agente de prueba Dos', ['agent_overlap']],
      ['Agente de prueba Tres', ['terminal_scope_missing', 'agent_overlap']],
      ['Agente de prueba Cuatro', ['airport_permit_required']],
      ['Agente de prueba Cinco', ['absent']],
      ['Agente de prueba Seis', ['agent_overlap']],
    ]);
    expect(whole.outside).toEqual([]);
    // 06:00–11:00 at the station: Seis's reinforcement is at 12:00 and his mentoring is not a coverage of his own.
    const morning = classifyAgents({ board, terminal, date: DATE, from: '06:00', until: '11:00' });
    expect(names(morning.available)).toEqual(['Agente de prueba Seis', 'Agente de prueba Siete']);
    expect(names(morning.outside)).toEqual(['Agente de prueba Cinco']);
  });

  it('refuses the new coverage because A4 was just covered, and the next read has that coverage', async () => {
    const api = createCoverageApi();
    const before = answer(api, 'GET', READ).json;
    const a4 = before.stands.find(stand => stand.code === 'A4');
    expect(a4.coveredBy).toEqual([]);
    const command = { stationId: STATION.stationId, date: DATE, agentId: FREE_AGENT.agentId,
      terminalId: COVERAGE_TERMINALS.A.terminalId, standIds: [a4.standId], startsAt: null, endsAt: null,
      mentorAgentId: null, vehicleCode: null, isReinforcement: false };
    const refused = answer(api, 'POST', API_PATHS.coverage, command);
    expect(refused).toEqual({ status: 422, json: STAND_TAKEN_REFUSAL });
    expect(api.commands).toEqual([API_PATHS.coverage]);
    expect(api.bodies).toEqual([command]);
    await expect(clientAnswering(refused.json, { status: 422 }).createOccCoverage(command, { idempotencyKey: KEY }))
      .rejects.toMatchObject({ kind: 'http', status: 422, code: 'coverage_rejected', reasons: ['stand_taken'] });

    const after = answer(api, 'GET', READ).json;
    expect(after.stands.find(stand => stand.code === 'A4').coveredBy).toEqual(['Agente de prueba Seis']);
    expect(after.coverages.find(item => item.id === TAKEN_COVERAGE.id)).toMatchObject({
      agentId: COVERAGE_AGENTS.seis.agentId, stands: [{ standId: a4.standId, code: 'A4' }],
      startsAt: `${DATE}T10:00:00Z`, endsAt: `${DATE}T15:00:00Z` });
    await expect(clientAnswering(after).getOccCoverage(STATION.stationId, DATE,
      { includeAssignment: true, includeEligibility: true })).resolves.toEqual(after);
  });

  it('releases a coverage it knows with a command\'s board, and answers a 404 for one it does not', async () => {
    const api = createCoverageApi();
    const path = `/api/v1/occ/coverage/${COVERAGE_IDS.uno}/release?date=${DATE}`;
    const released = answer(api, 'POST', path);
    expect(released.status).toBe(200);
    expect(released.json.coverages.map(item => item.id)).not.toContain(COVERAGE_IDS.uno);
    expect(released.json.stands.find(stand => stand.code === 'A2').coveredBy).toEqual([]);
    await expect(clientAnswering(released.json).releaseOccCoverage(COVERAGE_IDS.uno, DATE, { idempotencyKey: KEY }))
      .resolves.toEqual(released.json);
    // A command's board carries no key of includeEligibility: the client would refuse it.
    await expect(clientAnswering(eligibilityCoverageBoard({ date: DATE }))
      .releaseOccCoverage(COVERAGE_IDS.uno, DATE, { idempotencyKey: KEY })).rejects.toThrow();
    // The next read no longer has it; releasing it again, or a coverage the API never had, is a 404.
    expect(answer(api, 'GET', READ).json.coverages.map(item => item.id)).not.toContain(COVERAGE_IDS.uno);
    expect(answer(api, 'POST', path).status).toBe(404);
    expect(answer(api, 'POST', `/api/v1/occ/coverage/${TAKEN_COVERAGE.id}/release?date=${DATE}`).status).toBe(404);
    expect(api.commands).toHaveLength(3);
  });
});
