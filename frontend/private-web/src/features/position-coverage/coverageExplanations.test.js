import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../i18n/languageStore';
import { coverageMessages } from './coverageMessages';
import { classifyAgents, classifyMentors, resolveWindow } from './coverageEligibility';
import {
  agentReasons, documentSentence, mentorReasons, outsideReason, unavailableReason, windowText,
} from './coverageExplanations';

// What «Asignar posiciones» says of each agent it cannot offer (10-dic). Santo Domingo is UTC−4: 10:00Z is 06:00 at
// the station.
const t = createTranslator(coverageMessages, 'es');
const en = createTranslator(coverageMessages, 'en');
const date = '2026-08-19';
const terminalA = { terminalId: 't-a', code: 'A', maxStandsPerAgent: 3, requiresBridgeQualification: false };
const terminalB = { terminalId: 't-b', code: 'B', maxStandsPerAgent: 2, requiresBridgeQualification: true };
const stand = (code, extra = {}) => ({ standId: `s-${code}`, code, terminalId: 't-a', isActive: true,
  hasBoardingBridge: false, ...extra });
const agent = (agentId, name, extra = {}) => ({ agentId, name, employeeNumber: `DEV-${agentId}`, terminalId: 't-a',
  terminalCode: 'A', shiftStartsAt: '2026-08-19T10:00:00Z', shiftEndsAt: '2026-08-19T18:00:00Z', isJunior: false,
  hasAirportPermit: true, hasDriverLicense: true, hasBridgeQualification: true, isAbsent: false, ...extra });
const coverage = (agentId, codes, startsAt, endsAt) => ({ id: `cv-${agentId}`, agentId, startsAt, endsAt,
  mentorAgentId: null, stands: codes.map(code => ({ standId: `s-${code}`, code })) });
const boardWith = (agents, extra = {}) => ({ date, stands: [stand('A01'), stand('A02'), stand('A03'),
  stand('A04', { hasBoardingBridge: true })], agents, coverages: [], ...extra });
const blockedEntry = (board, options = {}) => {
  const sorted = classifyAgents({ board, terminal: terminalA, date, ...options });
  return sorted.blocked[0];
};
const reasonsOf = (board, options = {}) => {
  const terminal = options.terminal ?? terminalA;
  const entry = classifyAgents({ board, terminal, date, ...options }).blocked[0];
  const stands = board.stands.filter(item => (options.standIds ?? []).includes(item.standId));
  return agentReasons(t, 'es-DO', { entry, terminal, stands, date });
};

describe('windowText', () => {
  it('writes a window in the station time, with how many days after the board date it starts or ends', () => {
    expect(windowText('es-DO', { startsAt: '2026-08-19T10:00:00Z', endsAt: '2026-08-19T18:00:00Z' }, date))
      .toBe('06:00–14:00');
    // A night shift ends the next day; an end at midnight is still the day it closes.
    expect(windowText('es-DO', { startsAt: '2026-08-20T02:00:00Z', endsAt: '2026-08-20T10:00:00Z' }, date))
      .toBe('22:00–06:00 (+1)');
    expect(windowText('es-DO', { startsAt: '2026-08-19T20:00:00Z', endsAt: '2026-08-20T04:00:00Z' }, date))
      .toBe('16:00–00:00');
    expect(windowText('es-DO', { startsAt: '2026-08-20T05:00:00Z', endsAt: '2026-08-20T06:00:00Z' }, date))
      .toBe('01:00 (+1)–02:00 (+1)');
    expect(windowText('en-US', { startsAt: '2026-08-19T10:00:00Z', endsAt: '2026-08-19T18:00:00Z' }, date))
      .toBe('06:00–14:00');
    expect(windowText('es-DO', { startsAt: null, endsAt: '2026-08-19T18:00:00Z' }, date)).toBe('—');
  });
});

describe('documentSentence', () => {
  it('says whether a document is missing, expired, ends before the hours do or is not valid yet, with its date', () => {
    const item = t('eligibility.items.airportPermit');
    expect(documentSentence(t, { state: 'missing' }, item)).toBe('Le falta: carnet aeroportuario.');
    expect(documentSentence(t, { state: 'expired', validUntil: '2026-12-08' }, item))
      .toBe('Carnet aeroportuario: venció el 08/12/2026.');
    expect(documentSentence(t, { state: 'expiresDuring', validUntil: '2026-08-19' }, item))
      .toBe('Carnet aeroportuario: vence el 19/08/2026, antes de que termine el horario.');
    expect(documentSentence(t, { state: 'notYet', validFrom: '2026-08-21' }, item))
      .toBe('Carnet aeroportuario: vigente desde el 21/08/2026.');
    expect(documentSentence(en, { state: 'expired', validUntil: '2026-12-08' }, en('eligibility.items.airportPermit')))
      .toBe('Airport permit: expired on 08/12/2026.');
  });
});

describe('agentReasons', () => {
  it('names each broken rule in the server order and then, once each, where it is put right', () => {
    const board = boardWith([agent('ag-1', 'Riley Ramp', { hasAirportPermit: false, airportPermitValidUntil: '2026-08-08',
      isAbsent: true, terminalIds: ['t-b'], permits: [] })],
    { coverages: [coverage('ag-1', ['A01', 'A03'], '2026-08-19T10:00:00Z', '2026-08-19T14:00:00Z')] });
    expect(reasonsOf(board)).toEqual([
      'No tiene alcance en la Terminal A.',
      'Carnet aeroportuario: venció el 08/08/2026.',
      'Tiene una ausencia aprobada ese día.',
      'Ya cubre A1, A3 (06:00–10:00).',
      'Gestión Humana se lo da en «Agentes de rampa» (terminales autorizadas).',
      'Gestión Humana los registra en «Carnets y permisos aeroportuarios».',
      'Si va a trabajar, Gestión Humana anula la ausencia en «Horarios y disponibilidad».',
      // That coverage ends at 10:00: the rest of the shift is free.
      'Para otras horas no hace falta liberar nada: escríbelas en «Desde» y «Hasta».',
      'Para sumarle posiciones, libera esa cobertura en «Coberturas del día» y asígnaselas todas juntas.',
    ]);
  });

  it('offers other hours only when the coverages leave some of them free', () => {
    const free = /Para otras horas no hace falta liberar nada/;
    const reasons = (...windows) => reasonsOf(boardWith([agent('ag-1', 'Riley Ramp')],
      { coverages: windows.map(([from, until]) => coverage('ag-1', ['A01'], `2026-08-19T${from}:00Z`, `2026-08-19T${until}:00Z`)) }))
      .join(' ');
    expect(reasons(['16:00', '18:00'])).toMatch(free);
    expect(reasons(['10:00', '13:00'], ['14:00', '18:00'])).toMatch(free);
    expect(reasons(['10:00', '18:00'])).not.toMatch(free);
    expect(reasons(['10:00', '14:00'], ['14:00', '18:00'])).not.toMatch(free);
  });

  it('asks for the licence from the third stand, the bridge the stands or the terminal need and each permit a stand requires', () => {
    const permits = [{ code: 'RAMP-X', name: 'Permiso de plataforma', validFrom: '2025-01-01', validUntil: '2026-08-10' }];
    const board = boardWith([agent('ag-1', 'Riley Ramp', { hasDriverLicense: false, hasBridgeQualification: false,
      bridgeQualificationValidUntil: undefined, permits, terminalIds: ['t-a', 't-b'] })], {
      stands: [stand('A01', { requiredPermits: [{ code: 'RAMP-X', name: 'Permiso de plataforma' }] }),
        stand('A02', { requiredPermits: [{ code: 'RAMP-X', name: 'Permiso de plataforma' },
          { code: 'FUEL', name: 'Permiso de combustible' }] }),
        stand('A04', { hasBoardingBridge: true, requiredPermits: [] })],
    });
    expect(reasonsOf(board, { standIds: ['s-A01', 's-A02', 's-A04'] })).toEqual([
      'Le falta: licencia de conducir (más de 2 posiciones).',
      'Permiso de plataforma (lo exige A1, A2): venció el 10/08/2026.',
      'Le falta: Permiso de combustible (lo exige A2).',
      'Le falta: habilitación de puente (puente en A4).',
      'Gestión Humana los registra en «Carnets y permisos aeroportuarios».',
      'Gestión Humana la registra en «Habilitaciones y certificaciones».',
    ]);
    // Terminal B asks for the bridge itself.
    const inB = boardWith([agent('ag-1', 'Riley Ramp', { hasBridgeQualification: false })]);
    expect(reasonsOf(inB, { terminal: terminalB })).toEqual([
      'Le falta: habilitación de puente (la exige la Terminal B).',
      'Gestión Humana la registra en «Habilitaciones y certificaciones».',
    ]);
  });

  it('says why the shift of the chosen agent no longer holds the hours typed, and that an agent is not active', () => {
    const board = boardWith([agent('ag-1', 'Riley Ramp', { isActive: false })]);
    expect(reasonsOf(board, { from: '15:00', until: '18:00', keep: ['ag-1'] })).toEqual([
      'No está activo.', 'Su turno, 06:00–14:00, no cubre 15:00–18:00.',
    ]);
    expect(blockedEntry(board).reasons).toEqual(['agent_inactive']);
  });
});

describe('mentorReasons', () => {
  it('says why each agent cannot accompany a trainee, and where it is put right', () => {
    const trainee = agent('ag-1', 'Riley Ramp', { isJunior: true });
    const board = boardWith([trainee,
      agent('ag-2', 'Mateo Ramp', { isJunior: true, isAbsent: true }),
      agent('ag-3', 'Lucía Ramp', { hasAirportPermit: false, airportPermitValidUntil: '2026-08-01',
        shiftStartsAt: '2026-08-19T18:00:00Z', shiftEndsAt: '2026-08-20T02:00:00Z' }),
      agent('ag-4', 'Pedro Ramp', { isActive: false })]);
    const window = resolveWindow({ date, shift: { startsAt: trainee.shiftStartsAt, endsAt: trainee.shiftEndsAt } });
    const [mateo, lucia, pedro] = classifyMentors({ board, agent: trainee, window, date });
    expect(mentorReasons(t, 'es-DO', { entry: mateo, window, date })).toEqual([
      'Tiene menos de 3 meses: no puede ser mentor.', 'Tiene una ausencia aprobada ese día.',
      'Si va a trabajar, Gestión Humana anula la ausencia en «Horarios y disponibilidad».',
    ]);
    expect(mentorReasons(t, 'es-DO', { entry: lucia, window, date })).toEqual([
      'Su turno, 14:00–22:00, no cubre 06:00–14:00.', 'Carnet aeroportuario: venció el 01/08/2026.',
      'Gestión Humana los registra en «Carnets y permisos aeroportuarios».',
    ]);
    expect(mentorReasons(t, 'es-DO', { entry: pedro, window, date })).toEqual(['No está activo.']);
  });
});

describe('who is not in the list', () => {
  it('explains each of the board unavailableAgents by its reason, with the shift that explains it', () => {
    const item = (reason, extra = {}) => ({ agentId: 'ag-9', name: 'Sam Ramp', employeeNumber: 'DEV-9', reason, ...extra });
    expect(unavailableReason(t, 'es-DO', item('no_shift'), date)).toBe('Sin turno ese día.');
    expect(unavailableReason(t, 'es-DO', item('absent'), date)).toBe('Sin turno: ausencia aprobada ese día.');
    // The night shift of the day before: 22:00 on the 18th to 06:00 on the 19th.
    expect(unavailableReason(t, 'es-DO', item('previous_day_shift', { shiftStartsAt: '2026-08-19T02:00:00Z',
      shiftEndsAt: '2026-08-19T10:00:00Z', terminalCode: 'A' }), date))
      .toBe('Su turno de noche empezó el día anterior (22:00–06:00 (+1), Terminal A): se cubre en la fecha 18/08/2026.');
    expect(unavailableReason(t, 'es-DO', item('previous_day_shift'), date))
      .toBe('Su turno de noche empezó el día anterior: se cubre en la fecha 18/08/2026.');
    expect(unavailableReason(t, 'es-DO', item('other_station', { stationCode: 'SDQ' }), date))
      .toBe('Ese día trabaja en otra estación (SDQ).');
    expect(unavailableReason(t, 'es-DO', item('other_station'), date)).toBe('Ese día trabaja en otra estación.');
    expect(unavailableReason(t, 'es-DO', item('terminal_inactive', { shiftStartsAt: '2026-08-19T10:00:00Z',
      shiftEndsAt: '2026-08-19T18:00:00Z', terminalCode: 'C' }), date))
      .toBe('Su turno, 06:00–14:00, es en la Terminal C, que está desactivada.');
    expect(unavailableReason(t, 'es-DO', item('terminal_inactive'), date)).toBe('Su turno es en una terminal desactivada.');
    // A reason this web does not know yet still says something true.
    expect(unavailableReason(t, 'es-DO', item('suspended'), date)).toBe('No está disponible ese día.');
    expect(unavailableReason(en, 'en-US', item('no_shift'), date)).toBe('No shift that day.');
  });

  it('says whose shift does not hold the hours typed', () => {
    const board = boardWith([agent('ag-1', 'Riley Ramp')]);
    const [entry] = classifyAgents({ board, terminal: terminalA, date, from: '15:00', until: '18:00' }).outside;
    expect(outsideReason(t, 'es-DO', entry, date)).toBe('Turno 06:00–14:00: no cubre 15:00–18:00.');
    expect(outsideReason(en, 'en-US', entry, date)).toBe('Shift 06:00–14:00: does not cover 15:00–18:00.');
  });
});
