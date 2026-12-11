import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../i18n/languageStore';
import { coverageMessages } from './coverageMessages';
import { clockText, dayWindowText } from './coverageExplanations';
import {
  coverageCandidate, coverageProblems, coveredWhen, precheckProblems, refusedHeadline, standCoverage,
} from './coverageProblems';

// What «Asignar posiciones» says a coverage lacks, before it is sent and in a refusal (10-dic). Santo Domingo is UTC−4:
// 10:00Z is 06:00 at the station.
const t = createTranslator(coverageMessages, 'es');
const en = createTranslator(coverageMessages, 'en');
const locale = 'es-DO';
const date = '2026-08-19';
const terminal = { terminalId: 't-a', code: 'A', maxStandsPerAgent: 3, requiresBridgeQualification: false };
const stand = (code, extra = {}) => ({ standId: `s-${code}`, code, terminalId: 't-a', isActive: true,
  hasBoardingBridge: false, ...extra });
const agent = (agentId, name, extra = {}) => ({ agentId, name, employeeNumber: `DEV-${agentId}`, terminalId: 't-a',
  terminalCode: 'A', shiftStartsAt: '2026-08-19T10:00:00Z', shiftEndsAt: '2026-08-19T18:00:00Z', isJunior: false,
  hasAirportPermit: true, hasDriverLicense: true, hasBridgeQualification: true, isAbsent: false, ...extra });
const coverage = (id, agentName, codes, startsAt, endsAt, extra = {}) => ({ id, agentId: `ag-${id}`, agentName,
  terminalId: 't-a', stands: codes.map(code => ({ standId: `s-${code}`, code })), startsAt, endsAt, mentorAgentId: null,
  ...extra });
const riley = agent('ag-1', 'Riley Ramp');
const board = (extra = {}) => ({ date, stands: [stand('A01'), stand('A02'), stand('A03'),
  stand('A04', { hasBoardingBridge: true })], agents: [riley], coverages: [], ...extra });
const command = (extra = {}) => ({ date, agentId: 'ag-1', terminalId: 't-a', standIds: ['s-A01'], startsAt: null,
  endsAt: null, mentorAgentId: null, vehicleCode: null, isReinforcement: false, ...extra });
const candidateOf = (boardValue, extra) => coverageCandidate({ board: boardValue, terminal, command: command(extra) });

describe('the windows of «Coberturas del día»', () => {
  it('says on which day a coverage that crosses midnight ends, and on which it began', () => {
    expect(dayWindowText(locale, { startsAt: '2026-08-19T10:00:00Z', endsAt: '2026-08-19T18:00:00Z' }, date))
      .toBe('06:00–14:00');
    expect(dayWindowText(locale, { startsAt: '2026-08-20T03:00:00Z', endsAt: '2026-08-20T12:00:00Z' }, date))
      .toBe('23:00 → 08:00 (+1)');
    expect(dayWindowText(locale, { startsAt: '2026-08-19T02:00:00Z', endsAt: '2026-08-19T10:00:00Z' }, date))
      .toBe('22:00 (−1) → 06:00');
    // An end at midnight is still the day it closes.
    expect(dayWindowText(locale, { startsAt: '2026-08-19T20:00:00Z', endsAt: '2026-08-20T04:00:00Z' }, date))
      .toBe('16:00–00:00');
    expect(dayWindowText(locale, { startsAt: 'never', endsAt: null }, date)).toBe('—');
    expect(clockText(locale, '2026-08-20T04:00:00Z', date, { end: true })).toBe('00:00');
    expect(clockText(locale, '2026-08-20T04:00:00Z', date)).toBe('00:00 (+1)');
  });
});

describe('who covers a stand', () => {
  const lucia = coverage('cv-7', 'Lucía Ramp', ['A01'], '2026-08-19T10:00:00Z', '2026-08-19T14:00:00Z');
  const mateo = coverage('cv-8', 'Mateo Ramp', ['A01', 'A02'], '2026-08-19T14:00:00Z', '2026-08-19T22:00:00Z');

  it('says until when from the hours asked about, and from when once it starts later', () => {
    const window = { startsAt: '2026-08-19T12:00:00Z', endsAt: '2026-08-19T16:00:00Z' };
    expect(coveredWhen(t, locale, lucia, window, date)).toBe('hasta 10:00');
    expect(coveredWhen(t, locale, mateo, window, date)).toBe('de 10:00 a 18:00');
    // Without hours, the day: one that began the day before covers until it ends.
    expect(coveredWhen(t, locale, lucia, null, date)).toBe('de 06:00 a 10:00');
    const lastNight = coverage('cv-9', 'Sam Ramp', ['A03'], '2026-08-19T02:00:00Z', '2026-08-19T10:00:00Z');
    expect(coveredWhen(t, locale, lastNight, null, date)).toBe('hasta 06:00');
  });

  it('lists each stand someone covers in the hours, with everyone who covers it', () => {
    const notes = standCoverage(t, locale, { stands: board().stands, coverages: [lucia, mateo], date,
      window: { startsAt: '2026-08-19T12:00:00Z', endsAt: '2026-08-19T16:00:00Z' } });
    expect([...notes.keys()]).toEqual(['s-A01', 's-A02']);
    expect(notes.get('s-A01').text).toBe('Cubierta por Lucía Ramp hasta 10:00 y por Mateo Ramp de 10:00 a 18:00');
    expect(notes.get('s-A02').text).toBe('Cubierta por Mateo Ramp de 10:00 a 18:00');
    // Hours that end before Mateo starts: only Lucía.
    const early = standCoverage(t, locale, { stands: board().stands, coverages: [lucia, mateo], date,
      window: { startsAt: '2026-08-19T10:00:00Z', endsAt: '2026-08-19T13:00:00Z' } });
    expect([...early.keys()]).toEqual(['s-A01']);
  });
});

describe('what a coverage lacks before it is sent', () => {
  it('says nothing of a coverage the board finds complete', () => {
    expect(precheckProblems(t, locale, { candidate: candidateOf(board()), coverages: [] })).toEqual([]);
    // Without an agent there is nothing to check yet.
    expect(precheckProblems(t, locale, { candidate: candidateOf(board(), { agentId: '' }) })).toEqual([]);
  });

  it('names who lacks what, once each, with where it is put right', () => {
    const trainee = agent('ag-1', 'Riley Ramp', { isJunior: true, hasDriverLicense: false, hasBridgeQualification: false,
      isAbsent: true });
    const lucia = coverage('cv-7', 'Lucía Ramp', ['A03'], '2026-08-19T10:00:00Z', '2026-08-19T14:00:00Z');
    const value = board({ agents: [trainee], coverages: [lucia] });
    const candidate = candidateOf(value, { standIds: ['s-A01', 's-A03', 's-A04'] });
    expect(precheckProblems(t, locale, { candidate, coverages: value.coverages })).toEqual([
      'Riley Ramp no puede tomar esta cobertura. Le falta: licencia de conducir (más de 2 posiciones). Le falta: '
        + 'habilitación de puente (puente en A4). Tiene una ausencia aprobada ese día. Gestión Humana los registra en '
        + '«Carnets y permisos aeroportuarios». Gestión Humana la registra en «Habilitaciones y certificaciones». Si va a '
        + 'trabajar, Gestión Humana anula la ausencia en «Horarios y disponibilidad».',
      'Escribe el vehículo asignado: con más de 2 posiciones lo necesita.',
      'Elige un mentor: Riley Ramp tiene menos de 3 meses.',
      'A3 ya está cubierta por Lucía Ramp hasta 10:00. Si es intencional, marca «Refuerzo»; si no, escribe en '
        + '«Desde» y «Hasta» otras horas, elige otras posiciones o libera esa cobertura en «Coberturas del día».',
    ]);
    // A reinforcement shares the stand on purpose: the rest is still said.
    const reinforcement = precheckProblems(t, locale, { candidate: { ...candidate, isReinforcement: true },
      coverages: value.coverages });
    expect(reinforcement).toHaveLength(3);
    expect(reinforcement.filter(text => text.startsWith('A3 ya está cubierta'))).toEqual([]);
  });

  it('says the agent already covers stands in those hours, and how to add more', () => {
    const own = coverage('cv-1', 'Riley Ramp', ['A02'], '2026-08-19T10:00:00Z', '2026-08-19T18:00:00Z', { agentId: 'ag-1' });
    const value = board({ coverages: [own] });
    expect(precheckProblems(t, locale, { candidate: candidateOf(value), coverages: value.coverages })).toEqual([
      'Riley Ramp no puede tomar esta cobertura. Ya cubre A2 (06:00–14:00). Para sumarle posiciones, libera esa '
        + 'cobertura en «Coberturas del día» y asígnaselas todas juntas.',
    ]);
    // One that leaves part of the shift free: other hours are enough, and nothing has to be released.
    const part = board({ coverages: [{ ...own, startsAt: '2026-08-19T16:00:00Z' }] });
    expect(precheckProblems(t, locale, { candidate: candidateOf(part), coverages: part.coverages })).toEqual([
      'Riley Ramp no puede tomar esta cobertura. Ya cubre A2 (12:00–14:00). Para otras horas no hace falta liberar '
        + 'nada: escríbelas en «Desde» y «Hasta». Para sumarle posiciones, libera esa cobertura en «Coberturas del día» '
        + 'y asígnaselas todas juntas.',
    ]);
  });

  it('offers other hours for a taken stand only when it is free for some of them', () => {
    const said = (from, until) => {
      const value = board({ coverages: [coverage('cv-7', 'Lucía Ramp', ['A01'], from, until)] });
      return precheckProblems(t, locale, { candidate: candidateOf(value), coverages: value.coverages });
    };
    expect(said('2026-08-19T10:00:00Z', '2026-08-19T14:00:00Z')).toEqual(['A1 ya está cubierta por Lucía Ramp hasta '
      + '10:00. Si es intencional, marca «Refuerzo»; si no, escribe en «Desde» y «Hasta» otras horas, elige otras '
      + 'posiciones o libera esa cobertura en «Coberturas del día».']);
    expect(said('2026-08-19T10:00:00Z', '2026-08-19T18:00:00Z')).toEqual(['A1 ya está cubierta por Lucía Ramp hasta '
      + '14:00. Si es intencional, marca «Refuerzo»; si no, elige otras posiciones o libera esa cobertura en '
      + '«Coberturas del día».']);
  });

  it('leaves the coverage of an agent the board does not know to the server, and still explains its refusal', () => {
    const left = coverage('gone', 'Sam Ramp', ['A01'], '2026-08-19T10:00:00Z', '2026-08-19T18:00:00Z');
    const value = board({ coverages: [left] });
    const candidate = candidateOf(value);
    expect(precheckProblems(t, locale, { candidate, coverages: value.coverages,
      workingAgents: new Set(['ag-1']) })).toEqual([]);
    expect(precheckProblems(t, locale, { candidate, coverages: value.coverages,
      workingAgents: new Set(['ag-1', 'ag-gone']) })).toHaveLength(1);
    expect(coverageProblems(t, locale, { codes: ['stand_taken'], candidate, coverages: value.coverages })[0])
      .toMatch(/^A1 ya está cubierta por Sam Ramp hasta 14:00\./);
  });
});

describe('what a refused coverage says', () => {
  it('names the stands, the agent and the hours in its first line', () => {
    expect(refusedHeadline(t, locale, candidateOf(board(), { standIds: ['s-A01', 's-A02'] })))
      .toBe('No se asignaron las posiciones A1, A2 a Riley Ramp (06:00–14:00).');
    expect(refusedHeadline(t, locale, candidateOf(board(), { startsAt: '2026-08-19T12:00:00.000Z',
      endsAt: '2026-08-19T16:00:00.000Z' }))).toBe('No se asignó la posición A1 a Riley Ramp (08:00–12:00).');
    expect(refusedHeadline(en, 'en-US', candidateOf(board(), { standIds: ['s-A01', 's-A02'] })))
      .toBe('Stands A1, A2 were not assigned to Riley Ramp (06:00–14:00).');
  });

  it('says what the board could not show: no shift, a shift that changed, another coverage, another holder', () => {
    const value = board();
    const whole = candidateOf(value);
    const typed = candidateOf(value, { startsAt: '2026-08-19T12:00:00.000Z', endsAt: '2026-08-19T16:00:00.000Z' });
    const said = (candidate, codes) => coverageProblems(t, locale, { codes, candidate, coverages: value.coverages });
    expect(said(whole, ['shift_not_covering'])).toEqual(['Riley Ramp no puede tomar esta cobertura. No tiene turno ese día.']);
    expect(said(typed, ['shift_not_covering'])).toEqual(['Riley Ramp no puede tomar esta cobertura. Su turno ya no cubre '
      + '08:00–12:00: cambió o se quitó.']);
    expect(said(whole, ['agent_overlap'])).toEqual(['Riley Ramp no puede tomar esta cobertura. Ya tiene otra cobertura que '
      + 'se cruza con 06:00–14:00 y que esta vista no mostraba: de otra estación, del día siguiente o recién asignada.']);
    expect(said(whole, ['stand_taken'])).toEqual(['Otra persona ya cubre alguna de esas posiciones (A1) en ese horario. Si '
      + 'es intencional, marca «Refuerzo»; si no, elige otras posiciones o libera esa cobertura en «Coberturas del día».']);
    // A document the board still shows as current was not, until the end of the hours.
    expect(said(whole, ['airport_permit_required'])).toEqual(['Riley Ramp no puede tomar esta cobertura. Carnet '
      + 'aeroportuario: no está vigente hasta el final del horario. Gestión Humana los registra en «Carnets y permisos '
      + 'aeroportuarios».']);
    // The permits the server named.
    expect(coverageProblems(t, locale, { codes: ['required_permit_missing'], missingPermits: ['Zona restringida'],
      candidate: whole })).toEqual(['Riley Ramp no puede tomar esta cobertura. Le falta: Zona restringida. Gestión '
      + 'Humana los registra en «Carnets y permisos aeroportuarios».']);
  });

  it('says why the mentor cannot go, from the board, or that they stopped qualifying since it was read', () => {
    const mateo = agent('ag-2', 'Mateo Ramp', { shiftStartsAt: '2026-08-19T12:00:00Z' });
    const trainee = agent('ag-1', 'Riley Ramp', { isJunior: true });
    const value = board({ agents: [trainee, mateo] });
    const candidate = candidateOf(value, { mentorAgentId: 'ag-2' });
    expect(coverageProblems(t, locale, { codes: ['mentor_not_eligible'], candidate })).toEqual(['Mateo Ramp no puede ser su '
      + 'mentor. Su turno, 08:00–14:00, no cubre 06:00–14:00.']);
    // The board read before the answer still shows a mentor who qualifies: what changed is said without guessing.
    const fit = candidateOf(board({ agents: [trainee, { ...mateo, shiftStartsAt: '2026-08-19T10:00:00Z' }] }),
      { mentorAgentId: 'ag-2' });
    expect(coverageProblems(t, locale, { codes: ['mentor_not_eligible'], candidate: fit })).toEqual(['Mateo Ramp no puede '
      + 'ser su mentor. Ya no cumple lo que se pide a un mentor en 06:00–14:00: 3 meses o más, estar activo y tener '
      + 'turno en ese horario.']);
  });

  it('keeps what the form saw when the board read after the refusal no longer lists the agent or a stand', () => {
    const before = candidateOf(board(), { standIds: ['s-A01', 's-A02'] });
    const after = coverageCandidate({ board: board({ agents: [], stands: [stand('A01')] }), terminal,
      command: command({ standIds: ['s-A01', 's-A02'] }), before });
    expect(after.agentName).toBe('Riley Ramp');
    expect(after.stands.map(item => item.code)).toEqual(['A01', 'A02']);
    expect(refusedHeadline(t, locale, after)).toBe('No se asignaron las posiciones A1, A2 a Riley Ramp (06:00–14:00).');
    // Without what the form saw, «este agente» opens the sentence.
    const unknown = coverageCandidate({ board: board({ agents: [] }), terminal, command: command() });
    expect(coverageProblems(t, locale, { codes: ['absent'], candidate: unknown })).toEqual(['Este agente no puede tomar '
      + 'esta cobertura. Tiene una ausencia aprobada ese día. Si va a trabajar, Gestión Humana anula la ausencia en '
      + '«Horarios y disponibilidad».']);
  });

  it('says a code it does not know with the fallback, and leaves out one without words', () => {
    const candidate = candidateOf(board());
    expect(coverageProblems(t, locale, { codes: ['terminal_inactive', 'brand_new_rule'], candidate,
      fallback: code => (code === 'terminal_inactive' ? 'La terminal está desactivada.' : null) }))
      .toEqual(['La terminal está desactivada.']);
  });
});
