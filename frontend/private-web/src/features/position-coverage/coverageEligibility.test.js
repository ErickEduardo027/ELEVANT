import { describe, expect, it } from 'vitest';
import {
  AGENT_RULES, COVERAGE_RULES, agentWindow, classifyAgents, classifyMentors, documentStatus, evaluateCoverage,
  lastDayOf, missingPermitsOf, requiredPermitsOf, resolveWindow,
} from './coverageEligibility';

// The scenarios of backend/tests/Elevant.UnitTests/Application/PositionCoveragePolicyTests.cs, with the board's data:
// the work date 2026-11-07, a window of 8 h from 10:00Z (06:00 in Santo Domingo, UTC−4), two active stands of a
// terminal of up to 3 stands that does not require the bridge qualification, and an active senior agent with an
// airport permit, a shift that holds the window, no licence and no bridge qualification.
const DATE = '2026-11-07';
const START = '2026-11-07T10:00:00.000Z';
const END = '2026-11-07T18:00:00.000Z';
const terminalOf = ({ max = 3, requiresBridge = false } = {}) => ({ terminalId: 't-a', code: 'A', maxStandsPerAgent: max,
  requiresBridgeQualification: requiresBridge });
const standOf = (code, extra = {}) => ({ standId: `s-${code}`, code, terminalId: 't-a', isActive: true,
  hasBoardingBridge: false, ...extra });
const senior = (extra = {}) => ({ agentId: 'ag-1', name: 'Riley Ramp', terminalId: 't-a', shiftStartsAt: START,
  shiftEndsAt: END, isJunior: false, hasAirportPermit: true, hasDriverLicense: false, hasBridgeQualification: false,
  isAbsent: false, ...extra });
const mentorOf = (extra = {}) => senior({ agentId: 'ag-m', name: 'Mateo Ramp', ...extra });
const coverageOf = (agentId, codes, extra = {}) => ({ id: `cv-${agentId}`, agentId, startsAt: START, endsAt: END,
  stands: codes.map(code => ({ standId: `s-${code}`, code })), mentorAgentId: null, ...extra });

function candidate({ stands = 2, requiresBridge = false, max = 3, ...extra } = {}) {
  return { date: DATE, startsAt: START, endsAt: END, terminal: terminalOf({ max, requiresBridge }),
    stands: Array.from({ length: stands }, (_, index) => standOf(`A0${index + 1}`)), agent: senior(), mentor: null,
    vehicleCode: null, isReinforcement: false, coverages: [], ...extra };
}
const reasonsOf = value => evaluateCoverage(value).reasons;

describe('evaluateCoverage keeps the rules of PositionCoveragePolicy (parity)', () => {
  it('accepts two stands in terminal A with a shift and the permits', () => {
    expect(reasonsOf(candidate())).toEqual([]);
  });

  it('asks for a driving licence and a vehicle from the third stand', () => {
    expect(reasonsOf(candidate({ stands: 3 }))).toEqual(['driver_license_required', 'vehicle_required']);
    expect(reasonsOf(candidate({ stands: 3, vehicleCode: 'VH-07', agent: senior({ hasDriverLicense: true }) })))
      .toEqual([]);
    // A vehicle of blanks is no vehicle.
    expect(reasonsOf(candidate({ stands: 3, vehicleCode: '  ', agent: senior({ hasDriverLicense: true }) })))
      .toEqual(['vehicle_required']);
  });

  it('keeps the terminal maximum configurable', () => {
    expect(reasonsOf(candidate({ stands: 3, max: 2 }))).toContain('too_many_stands');
    expect(reasonsOf(candidate({ stands: 1, max: 1 }))).not.toContain('too_many_stands');
  });

  it('asks for the bridge qualification in terminal B or on a bridge stand', () => {
    expect(reasonsOf(candidate({ requiresBridge: true }))).toContain('bridge_qualification_required');
    const bridgeStand = candidate({ stands: 0 });
    bridgeStand.stands = [standOf('B10', { hasBoardingBridge: true })];
    expect(reasonsOf(bridgeStand)).toContain('bridge_qualification_required');
    expect(reasonsOf({ ...bridgeStand, agent: senior({ hasBridgeQualification: true }) })).toEqual([]);
  });

  it('asks a junior for a senior mentor', () => {
    const junior = candidate({ agent: senior({ isJunior: true }) });
    expect(reasonsOf(junior)).toEqual(['mentor_required']);
    expect(reasonsOf({ ...junior, mentor: mentorOf() })).toEqual([]);
    expect(reasonsOf({ ...junior, mentor: mentorOf({ isJunior: true }) })).toEqual(['mentor_not_eligible']);
    // The mentor's shift must hold the window too.
    expect(reasonsOf({ ...junior, mentor: mentorOf({ shiftStartsAt: '2026-11-07T12:00:00Z' }) }))
      .toEqual(['mentor_not_eligible']);
  });

  it('lets no mentor on an approved absence or without an airport permit accompany anyone (2-N23)', () => {
    const junior = candidate({ agent: senior({ isJunior: true }) });
    expect(reasonsOf({ ...junior, mentor: mentorOf({ isAbsent: true }) })).toEqual(['mentor_absent']);
    expect(reasonsOf({ ...junior, mentor: mentorOf({ hasAirportPermit: false }) })).toEqual(['mentor_permit_required']);
    expect(reasonsOf({ ...junior, mentor: mentorOf({ isActive: false, isAbsent: true, hasAirportPermit: false }) }))
      .toEqual(['mentor_not_eligible', 'mentor_absent', 'mentor_permit_required']);
  });

  it('needs the agent\'s scope in the coverage\'s terminal (3-N05)', () => {
    expect(reasonsOf(candidate({ agent: senior({ terminalIds: ['t-b'] }) }))).toEqual(['terminal_scope_missing']);
    expect(reasonsOf(candidate({ agent: senior({ terminalIds: ['t-b', 't-a'] }) }))).toEqual([]);
    // A board without the scopes (an API before 10-dic) leaves the rule to the server.
    expect(reasonsOf(candidate({ agent: senior({ terminalId: 't-b' }) }))).toEqual([]);
  });

  it('needs a shift that holds the whole window, and an absence blocks', () => {
    const value = candidate({ agent: senior({ shiftStartsAt: '2026-11-07T12:00:00Z', isAbsent: true,
      hasAirportPermit: false }) });
    expect(reasonsOf(value)).toEqual(['airport_permit_required', 'shift_not_covering', 'absent']);
  });

  it('shares a covered stand only with a mentor pair or as a reinforcement', () => {
    const taken = candidate({ coverages: [coverageOf('ag-2', ['A01'])] });
    expect(reasonsOf(taken)).toEqual(['stand_taken']);
    expect(evaluateCoverage(taken).taken.map(item => item.agentId)).toEqual(['ag-2']);
    expect(reasonsOf({ ...taken, isReinforcement: true })).toEqual([]);
    // The mentor's own coverage, and a coverage this agent mentors.
    const trainee = candidate({ agent: senior({ isJunior: true }), mentor: mentorOf(),
      coverages: [coverageOf('ag-m', ['A01'])] });
    expect(reasonsOf(trainee)).toEqual([]);
    const mentoring = candidate({ coverages: [coverageOf('ag-3', ['A02'], { mentorAgentId: 'ag-1' })] });
    expect(reasonsOf(mentoring)).toEqual([]);
    // A coverage of the stand outside the window takes nothing.
    const later = candidate({ coverages: [coverageOf('ag-2', ['A01'], { startsAt: END, endsAt: '2026-11-07T22:00:00Z' })] });
    expect(reasonsOf(later)).toEqual([]);
  });

  it('keeps the window positive and at most 16 hours', () => {
    expect(reasonsOf(candidate({ endsAt: START }))).toContain('window_invalid');
    expect(reasonsOf(candidate({ endsAt: '2026-11-08T03:00:00.000Z' }))).toContain('window_invalid');
    expect(reasonsOf(candidate({ stands: 0 }))).toEqual(['no_stands']);
  });

  it('refuses an inactive or other-terminal stand and a coverage of the same agent in the window', () => {
    const value = candidate();
    value.stands = [standOf('A01', { isActive: false }), standOf('B01', { terminalId: 't-b' })];
    expect(reasonsOf(value)).toEqual(['stand_inactive', 'stand_other_terminal']);
    const busy = candidate({ coverages: [coverageOf('ag-1', ['A09'], { startsAt: '2026-11-07T16:00:00Z' })] });
    expect(reasonsOf(busy)).toEqual(['agent_overlap']);
    expect(evaluateCoverage(busy).overlapping).toHaveLength(1);
  });

  it('returns its codes in the server\'s order, and every agent rule is one of them', () => {
    const everything = candidate({ stands: 4, max: 3, requiresBridge: true, isReinforcement: false,
      agent: senior({ isActive: false, terminalIds: [], hasAirportPermit: false, shiftStartsAt: END, isAbsent: true,
        isJunior: true, permits: [] }),
      coverages: [coverageOf('ag-1', ['A09'], { startsAt: '2026-11-07T08:00:00Z' }), coverageOf('ag-2', ['A01'])] });
    everything.stands[0] = { ...everything.stands[0], isActive: false, requiredPermits: [{ code: 'P1', name: 'Plataforma' }] };
    everything.stands = everything.stands.map(stand => ({ requiredPermits: [], ...stand }));
    const { reasons } = evaluateCoverage(everything);
    expect(reasons).toEqual(COVERAGE_RULES.filter(code => reasons.includes(code)));
    expect(reasons).toEqual(['stand_inactive', 'too_many_stands', 'driver_license_required', 'vehicle_required',
      'agent_inactive', 'terminal_scope_missing', 'airport_permit_required', 'required_permit_missing',
      'bridge_qualification_required', 'shift_not_covering', 'absent', 'agent_overlap', 'mentor_required',
      'stand_taken']);
    expect(AGENT_RULES.every(code => COVERAGE_RULES.includes(code))).toBe(true);
  });
});

describe('the documents last until the window\'s last day (3-N05, ADR-0045)', () => {
  // A night window: 22:00 of the 7th to 06:00 of the 8th in Santo Domingo.
  const night = { startsAt: '2026-11-08T02:00:00.000Z', endsAt: '2026-11-08T10:00:00.000Z' };

  it('takes the station\'s day of the window\'s last moment', () => {
    expect(lastDayOf(night, DATE)).toBe('2026-11-08');
    expect(lastDayOf({ startsAt: START, endsAt: END }, DATE)).toBe(DATE);
    // Ending at midnight, its last moment is still the 7th; a broken window counts the date.
    expect(lastDayOf({ startsAt: START, endsAt: '2026-11-08T04:00:00.000Z' }, DATE)).toBe(DATE);
    expect(lastDayOf({ startsAt: END, endsAt: START }, DATE)).toBe(DATE);
  });

  it('refuses a document current on the date that ends before the window does', () => {
    const value = candidate({ ...night, stands: 3, vehicleCode: 'VH-07', terminal: terminalOf({ requiresBridge: true }),
      agent: senior({ shiftStartsAt: night.startsAt, shiftEndsAt: night.endsAt, hasDriverLicense: true,
        hasBridgeQualification: true, airportPermitValidUntil: DATE, driverLicenseValidUntil: DATE,
        bridgeQualificationValidUntil: DATE }) });
    expect(reasonsOf(value)).toEqual(['driver_license_required', 'airport_permit_required',
      'bridge_qualification_required']);
    const renewed = { ...value, agent: { ...value.agent, airportPermitValidUntil: '2026-11-08',
      driverLicenseValidUntil: '2027-01-01', bridgeQualificationValidUntil: '2026-11-08' } };
    expect(reasonsOf(renewed)).toEqual([]);
    // Without the expiries (an API before 10-dic) the has-flags of the date decide.
    const { airportPermitValidUntil: _a, driverLicenseValidUntil: _d, bridgeQualificationValidUntil: _b, ...flags } = value.agent;
    expect(reasonsOf({ ...value, agent: flags })).toEqual([]);
  });

  it('names the permits the stands require that the agent lacks, held or not, once each', () => {
    const stands = [standOf('A05', { requiredPermits: [{ code: 'PLAT', name: 'Carnet de plataforma' }] }),
      standOf('A06', { requiredPermits: [{ code: 'PLAT', name: 'Carnet de plataforma' }, { code: 'FUEL', name: 'Combustible' }] })];
    expect(requiredPermitsOf(stands)).toEqual([{ code: 'PLAT', name: 'Carnet de plataforma', stands: ['A05', 'A06'] },
      { code: 'FUEL', name: 'Combustible', stands: ['A06'] }]);
    const agent = senior({ permits: [
      { code: 'PLAT', name: 'Carnet de plataforma', validFrom: '2026-01-01', validUntil: '2026-11-05' },
      { code: 'FUEL', name: 'Combustible', validFrom: '2026-01-01', validUntil: '2027-01-01' }] });
    const value = candidate({ agent });
    value.stands = stands;
    const result = evaluateCoverage(value);
    expect(result.reasons).toEqual(['required_permit_missing']);
    expect(result.missingPermits).toEqual([{ code: 'PLAT', name: 'Carnet de plataforma', stands: ['A05', 'A06'],
      state: 'expired', validUntil: '2026-11-05' }]);
    // Not yet valid, and never held.
    const notYet = senior({ permits: [{ code: 'PLAT', name: 'Carnet de plataforma', validFrom: '2026-11-09',
      validUntil: '2027-11-09' }] });
    expect(missingPermitsOf(notYet, stands, DATE, DATE)).toEqual([
      { code: 'PLAT', name: 'Carnet de plataforma', stands: ['A05', 'A06'], state: 'notYet', validFrom: '2026-11-09' },
      { code: 'FUEL', name: 'Combustible', stands: ['A06'], state: 'missing' }]);
    // Current on the date, ending before a night window does.
    const ending = senior({ permits: [{ code: 'FUEL', name: 'Combustible', validFrom: '2026-01-01', validUntil: DATE },
      { code: 'PLAT', name: 'Carnet de plataforma', validFrom: '2026-01-01', validUntil: '2027-01-01' }] });
    expect(missingPermitsOf(ending, stands, DATE, '2026-11-08')).toEqual([
      { code: 'FUEL', name: 'Combustible', stands: ['A06'], state: 'expiresDuring', validUntil: DATE }]);
    // A board without the stands' permits or the agent's leaves the rule to the server.
    expect(missingPermitsOf(agent, [standOf('A05')], DATE, DATE)).toBeNull();
    expect(missingPermitsOf(senior(), stands, DATE, DATE)).toBeNull();
    expect(reasonsOf({ ...value, agent: senior() })).toEqual([]);
  });

  it('says how a document stands for the window', () => {
    expect(documentStatus({ has: true, validUntil: '2026-12-31' }, DATE, DATE)).toEqual({ state: 'held', validUntil: '2026-12-31' });
    expect(documentStatus({ has: true }, DATE, '2026-11-08')).toEqual({ state: 'held', validUntil: null });
    expect(documentStatus({ has: true, validUntil: DATE }, DATE, '2026-11-08')).toEqual({ state: 'expiresDuring', validUntil: DATE });
    expect(documentStatus({ has: false, validUntil: '2026-11-01' }, DATE, DATE)).toEqual({ state: 'expired', validUntil: '2026-11-01' });
    expect(documentStatus({ has: false, validFrom: '2026-11-10' }, DATE, DATE)).toEqual({ state: 'notYet', validFrom: '2026-11-10' });
    expect(documentStatus({ has: false }, DATE, DATE)).toEqual({ state: 'missing' });
  });
});

describe('resolveWindow reads «Desde» and «Hasta» as the API reads startsAt and endsAt', () => {
  const day = { startsAt: '2026-11-07T10:00:00Z', endsAt: '2026-11-07T18:00:00Z' };
  const nightShift = { startsAt: '2026-11-08T02:00:00Z', endsAt: '2026-11-08T10:00:00Z' };

  it('is the whole shift without hours, and nothing without a shift either', () => {
    expect(resolveWindow({ date: DATE, shift: day })).toMatchObject({ typed: false, problem: null,
      startsAt: '2026-11-07T10:00:00.000Z', endsAt: '2026-11-07T18:00:00.000Z', hours: 8, endsNextDay: false });
    expect(resolveWindow({ date: DATE, shift: nightShift })).toMatchObject({ endsNextDay: true, startsNextDay: false });
    expect(resolveWindow({ date: DATE })).toMatchObject({ typed: false, startsAt: null, endsAt: null, problem: null });
  });

  it('takes the station\'s time on the date, and an earlier «Hasta» on the next day (+1)', () => {
    expect(resolveWindow({ date: DATE, from: '08:00', until: '12:00', shift: day })).toMatchObject({ typed: true,
      problem: null, startsAt: '2026-11-07T12:00:00.000Z', endsAt: '2026-11-07T16:00:00.000Z', hours: 4 });
    expect(resolveWindow({ date: DATE, from: '22:00', until: '04:00', shift: nightShift })).toMatchObject({
      problem: null, startsAt: '2026-11-08T02:00:00.000Z', endsAt: '2026-11-08T08:00:00.000Z', backwards: true,
      endsNextDay: true, startsNextDay: false });
    // Inside a night shift, 01:00 is the next day's.
    expect(resolveWindow({ date: DATE, from: '01:00', until: '05:00', shift: nightShift })).toMatchObject({
      problem: null, startsAt: '2026-11-08T05:00:00.000Z', endsAt: '2026-11-08T09:00:00.000Z', startsNextDay: true,
      endsNextDay: true });
    // Without a shift the date is the start's day.
    expect(resolveWindow({ date: DATE, from: '01:00', until: '05:00' })).toMatchObject({
      startsAt: '2026-11-07T05:00:00.000Z', startsNextDay: false });
  });

  it('says what is wrong before anything is sent', () => {
    expect(resolveWindow({ date: DATE, from: '08:00', shift: day }).problem).toBe('missingEnd');
    expect(resolveWindow({ date: DATE, until: '12:00', shift: day }).problem).toBe('missingStart');
    expect(resolveWindow({ date: DATE, from: '08:00', until: '08:00', shift: day }).problem).toBe('sameTime');
    expect(resolveWindow({ date: DATE, from: '04:00', until: '22:00' })).toMatchObject({ problem: 'tooLong', hours: 18,
      backwards: false });
    expect(resolveWindow({ date: DATE, from: '14:00', until: '10:00' })).toMatchObject({ problem: 'tooLong', hours: 20,
      backwards: true });
    expect(resolveWindow({ date: DATE, from: '05:00', until: '12:00', shift: day })).toMatchObject({
      problem: 'outsideShift', startsAt: '2026-11-07T09:00:00.000Z' });
    expect(resolveWindow({ date: DATE, from: '10:00', until: '15:00', shift: day }).problem).toBe('outsideShift');
    // Exactly 16 hours is allowed.
    expect(resolveWindow({ date: DATE, from: '04:00', until: '20:00' })).toMatchObject({ problem: null, hours: 16 });
  });

  it('reads an incomplete or invalid pair as the whole shift for the list of agents', () => {
    const agent = senior();
    expect(agentWindow(agent, { date: DATE, from: '08:00' })).toMatchObject({ typed: false, problem: null,
      startsAt: '2026-11-07T10:00:00.000Z' });
    expect(agentWindow(agent, { date: DATE, from: '05:00', until: '12:00' }).problem).toBe('outsideShift');
  });
});

describe('classifyAgents sorts the board\'s agents for «Agente»', () => {
  const board = {
    stands: [standOf('A01'), standOf('A02'), standOf('A03'), standOf('A04', { hasBoardingBridge: true })],
    agents: [
      senior({ agentId: 'ana', name: 'Ana', hasDriverLicense: true, hasBridgeQualification: true }),
      senior({ agentId: 'beto', name: 'Beto' }),
      senior({ agentId: 'caro', name: 'Caro', shiftStartsAt: '2026-11-07T18:00:00Z', shiftEndsAt: '2026-11-08T02:00:00Z' }),
      senior({ agentId: 'dani', name: 'Dani', isAbsent: true }),
      senior({ agentId: 'eli', name: 'Eli', terminalId: 't-b' }),
    ],
    coverages: [coverageOf('beto', ['A01'], { startsAt: '2026-11-07T10:00:00Z', endsAt: '2026-11-07T13:00:00Z' })],
  };
  const names = list => list.map(item => item.agent.name);

  it('keeps out of the list the shifts that do not hold the typed hours, and explains the others', () => {
    const all = classifyAgents({ board, terminal: terminalOf(), date: DATE });
    expect(names(all.available)).toEqual(['Ana', 'Caro', 'Eli']);
    expect(all.blocked.map(item => [item.agent.name, item.reasons])).toEqual([['Beto', ['agent_overlap']],
      ['Dani', ['absent']]]);
    expect(all.outside).toEqual([]);
    // Eli's shift is in another terminal and the board does not say Eli's scopes.
    expect(all.available.find(item => item.agent.name === 'Eli').otherTerminal).toBe(true);

    // From 10:00 to 12:00 (14:00Z–16:00Z): Beto is free again, Caro's shift starts later.
    const late = classifyAgents({ board, terminal: terminalOf(), date: DATE, from: '10:00', until: '12:00' });
    expect(names(late.available)).toEqual(['Ana', 'Beto', 'Eli']);
    expect(names(late.outside)).toEqual(['Caro']);
    expect(late.outside[0].reasons).toEqual(['shift_not_covering']);
    // The agent the form has chosen stays an option, unavailable for that window.
    const kept = classifyAgents({ board, terminal: terminalOf(), date: DATE, from: '10:00', until: '12:00', keep: ['caro'] });
    expect(kept.blocked.map(item => [item.agent.name, item.reasons])).toEqual([['Caro', ['shift_not_covering']],
      ['Dani', ['absent']]]);
  });

  it('judges the documents with the stands chosen so far', () => {
    const three = classifyAgents({ board, terminal: terminalOf(), date: DATE, from: '10:00', until: '12:00',
      standIds: ['s-A02', 's-A03', 's-A04'] });
    expect(names(three.available)).toEqual(['Ana']);
    expect(three.blocked.find(item => item.agent.name === 'Beto').reasons)
      .toEqual(['driver_license_required', 'bridge_qualification_required']);
  });

  it('uses the scopes when the board brings them', () => {
    const scoped = { ...board, agents: [senior({ agentId: 'eli', name: 'Eli', terminalId: 't-b', terminalIds: ['t-b'] }),
      senior({ agentId: 'fer', name: 'Fer', terminalId: 't-b', terminalIds: ['t-b', 't-a'] })] };
    const sorted = classifyAgents({ board: scoped, terminal: terminalOf(), date: DATE });
    expect(names(sorted.available)).toEqual(['Fer']);
    expect(sorted.available[0].otherTerminal).toBe(false);
    expect(sorted.blocked.map(item => [item.agent.name, item.reasons])).toEqual([['Eli', ['terminal_scope_missing']]]);
  });
});

describe('classifyMentors', () => {
  it('says why each agent cannot accompany the trainee in the window', () => {
    const board = { agents: [senior({ isJunior: true }), mentorOf(), mentorOf({ agentId: 'ag-j', isJunior: true }),
      mentorOf({ agentId: 'ag-l', shiftStartsAt: '2026-11-07T14:00:00Z' }), mentorOf({ agentId: 'ag-a', isAbsent: true }),
      mentorOf({ agentId: 'ag-p', hasAirportPermit: false, airportPermitValidUntil: '2026-11-01' })] };
    const mentors = classifyMentors({ board, agent: board.agents[0], window: { startsAt: START, endsAt: END }, date: DATE });
    expect(mentors.map(item => [item.agent.agentId, item.eligible])).toEqual([['ag-m', true], ['ag-j', false],
      ['ag-l', false], ['ag-a', false], ['ag-p', false]]);
    expect(mentors[1].junior).toBe(true);
    expect(mentors[2].outsideShift).toBe(true);
    expect(mentors[3].absent).toBe(true);
    expect(mentors[4].permit).toEqual({ state: 'expired', validUntil: '2026-11-01' });
  });
});
