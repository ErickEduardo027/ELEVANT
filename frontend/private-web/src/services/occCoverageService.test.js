import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  updateOccStandAttributes: vi.fn(), createOccCoverage: vi.fn(), releaseOccCoverage: vi.fn(),
  releaseOccOperationAgent: vi.fn(), getOccHandoverOptions: vi.fn(), handOverOccOperation: vi.fn(),
  getOccAttendanceAssignments: vi.fn(), getOccCoverage: vi.fn(), updateOccTerminalRules: vi.fn(),
  addOccStandConstraint: vi.fn(), removeOccStandConstraint: vi.fn(),
}));
vi.mock('../features/auth/authService', () => ({ handleUnauthorizedResponse: vi.fn(), readSession: () => null }));
vi.mock('../config/elevantApiClient', () => ({ createPrivateWebApiClient: () => api }));

import { handleUnauthorizedResponse } from '../features/auth/authService';
import { createCommandKeyHolder } from './commandKeys';
import { KEYED_WRITE_UNCONFIRMED } from './failedWrites';
import {
  addOccStandConstraint, coverageCommandProblem, createOccCoverage, describeReasons, handOverOccOperation,
  loadOccAttendanceAssignments, loadOccCoverage, loadOccHandoverOptions, releaseOccCoverage, releaseOccOperationAgent,
  removeOccStandConstraint, STAND_PROBLEM_MESSAGES, translateCoverageError, updateOccStandAttributes,
  updateOccTerminalRules,
} from './occCoverageService';

const key = '90000000-0000-4000-8000-000000000001';
const station = '20000000-0000-0000-0000-000000000003';
const uuid = n => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// A coverage the API takes: the ids are canonical UUIDs (the api-client's checks, client.ts).
const command = { stationId: station, date: '2026-08-19', agentId: uuid(1), terminalId: uuid(2), standIds: [uuid(3), uuid(4)],
  startsAt: null, endsAt: null, mentorAgentId: null, vehicleCode: null, isReinforcement: false };
const attributes = { date: '2026-08-19', hasBoardingBridge: false, isRemote: true, maxAircraftSize: null, isActive: true,
  expectedVersion: 'AAAAAAAAB9E=' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the coverage board read (G1, 10-dic)', () => {
  it('always asks who assigned each coverage and what the form needs to explain each choice, and the released ones only when the screen shows them', async () => {
    api.getOccCoverage.mockResolvedValue({ stationId: station });
    const signal = new AbortController().signal;
    await loadOccCoverage(station, '2026-11-20', { signal });
    await loadOccCoverage(station, '2026-11-20', { signal, includeReleased: true });
    expect(api.getOccCoverage.mock.calls).toEqual([
      [station, '2026-11-20', { signal, includeAssignment: true, includeReleased: false, includeEligibility: true }],
      [station, '2026-11-20', { signal, includeAssignment: true, includeReleased: true, includeEligibility: true }],
    ]);
  });
});

describe('coverage errors (ADR-0030)', () => {
  it('keeps the rule codes so the screen can explain each one', () => {
    const error = translateCoverageError({ status: 422, reasons: ['too_many_stands', 'unknown_rule'] });
    expect(error.message).toBe('La cobertura no cumple las reglas de asignación.');
    expect(error.reasons).toEqual(['too_many_stands']);
    expect(describeReasons(error.reasons)).toEqual(['Supera el máximo de posiciones por agente de esta terminal.']);
  });

  it('names the permit a stand requires that the agent lacks (ADR-0045)', () => {
    const error = translateCoverageError({ status: 422, code: 'coverage_rejected', reasons: ['required_permit_missing'],
      missingPermits: ['Carnet de zona restringida'] });
    expect(error.reasons).toEqual(['required_permit_missing']);
    expect(describeReasons(error.reasons, error.missingPermits)).toEqual(['Le falta: Carnet de zona restringida.']);
    expect(describeReasons(['required_permit_missing'])).toEqual(
      ['Le falta un carnet que exige la posición, vigente hasta el final del horario.']);
  });

  it('says why a stand in use cannot be deactivated from Configuración (2-A)', () => {
    const error = translateCoverageError({ status: 422, code: 'stand_in_use', reasons: ['stand_in_use'] });
    expect(error.message).toBe('La posición tiene vuelos sin terminar o coberturas abiertas: no se puede desactivar.');
    expect(error.reasons).toEqual(['stand_in_use']);
  });

  it('falls back to the status when there are no known reasons', () => {
    expect(translateCoverageError({ status: 409 }).message).toMatch(/cambiaron/);
    expect(translateCoverageError({ status: 403, reasons: [] }).reasons).toEqual([]);
    expect(translateCoverageError({ status: 403 }).message).toBe('Tu acceso no permite gestionar la cobertura de posiciones.');
  });

  it('explains the Problem Details code and keeps it with the status (3-J)', () => {
    const rejected = translateCoverageError({ status: 422, code: 'coverage_rejected', reasons: ['terminal_scope_missing'] });
    expect([rejected.status, rejected.code]).toEqual([422, 'coverage_rejected']);
    expect(describeReasons(rejected.reasons)).toEqual(['El agente no tiene alcance vigente en esa terminal.']);
    expect(translateCoverageError({ status: 409, code: 'idempotency_conflict' }).message)
      .toBe('Ese envío ya se usó con otros datos. Se actualizó la vista; inténtalo de nuevo.');
    expect(translateCoverageError({ status: 409, code: 'version_conflict' }).code).toBe('version_conflict');
    expect(translateCoverageError(new TypeError('bad'))).toMatchObject({ status: 400, code: 'invalid_coverage_request',
      message: 'Revisa los datos del formulario.' });
  });
});

describe('coverage and agent commands with the intent key (3-J, 3-F)', () => {
  it('sends the key of a coverage creation and release', async () => {
    api.createOccCoverage.mockResolvedValue({ coverages: [] });
    api.releaseOccCoverage.mockResolvedValue({ coverages: [] });
    await createOccCoverage(command, { idempotencyKey: key });
    await releaseOccCoverage(uuid(9), '2026-11-09', { idempotencyKey: key });
    expect(api.createOccCoverage).toHaveBeenCalledWith(command, { idempotencyKey: key });
    expect(api.releaseOccCoverage).toHaveBeenCalledWith(uuid(9), '2026-11-09', { idempotencyKey: key });
  });

  // The ids the client takes for an operation's agent (validatedUuid).
  const agentId = '50000000-0000-4000-8000-000000000002';
  const assignmentId = '60000000-0000-4000-8000-000000000001';

  it('releases the agent OCC saw and keeps the code of a refusal for the drawer', async () => {
    api.releaseOccOperationAgent.mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(Object.assign(new Error('HTTP 409'), { status: 409, code: 'assignment_changed' }));
    await releaseOccOperationAgent('ta-1', { expectedAssignmentId: assignmentId, idempotencyKey: key });
    expect(api.releaseOccOperationAgent).toHaveBeenCalledWith('ta-1', { expectedAssignmentId: assignmentId, idempotencyKey: key });
    await expect(releaseOccOperationAgent('ta-1', { expectedAssignmentId: assignmentId, idempotencyKey: key }))
      .rejects.toMatchObject({ status: 409, code: 'assignment_changed' });
    // A key without the assignment OCC saw is refused before sending, like the client and the server do.
    for (const expectedAssignmentId of [undefined, 'as-1'])
      await expect(releaseOccOperationAgent('ta-1', { expectedAssignmentId, idempotencyKey: key }))
        .rejects.toMatchObject({ status: 400, code: 'expected_version_required' });
    expect(api.releaseOccOperationAgent).toHaveBeenCalledTimes(2);
  });

  it('reads the handover options and hands over with the key; a session that ended goes to the login', async () => {
    api.getOccHandoverOptions.mockResolvedValue({ agents: [] });
    api.handOverOccOperation.mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 }));
    const controller = new AbortController();
    await expect(loadOccHandoverOptions('ta-1', { signal: controller.signal })).resolves.toEqual({ agents: [] });
    expect(api.getOccHandoverOptions).toHaveBeenCalledWith('ta-1', { signal: controller.signal });
    const command = { agentId, expectedAssignmentId: assignmentId, reason: 'Fin de turno' };
    await expect(handOverOccOperation('ta-1', command, key)).rejects.toMatchObject({ status: 401 });
    expect(handleUnauthorizedResponse).toHaveBeenCalledWith({ status: 401 });
    expect(api.handOverOccOperation).toHaveBeenCalledWith('ta-1', command, key);
    // What the client refuses is checked before sending: the agent, the assignment and the reason.
    for (const change of [{ agentId: '' }, { agentId: '00000000-0000-0000-0000-000000000000' },
      { expectedAssignmentId: null }, { reason: 'Fin' }, { reason: 'x'.repeat(501) }])
      await expect(handOverOccOperation('ta-1', { ...command, ...change }, key))
        .rejects.toMatchObject({ status: 400, code: 'invalid_handover' });
    expect(api.handOverOccOperation).toHaveBeenCalledTimes(1);
  });

  it('never reads a lost answer of an agent command as invalid data: the intent keeps its key (10-dic)', async () => {
    const lost = () => new TypeError('Failed to fetch');
    const command = { agentId, expectedAssignmentId: assignmentId, reason: 'Fin de turno' };
    for (const [method, send] of [
      ['releaseOccOperationAgent', intentKey => releaseOccOperationAgent('ta-1',
        { expectedAssignmentId: assignmentId, idempotencyKey: intentKey })],
      ['handOverOccOperation', intentKey => handOverOccOperation('ta-1', command, intentKey)],
    ]) {
      api[method].mockRejectedValueOnce(lost()).mockResolvedValueOnce({});
      const intent = createCommandKeyHolder();
      const keys = [];
      const attempt = () => intent.run(method, 'the same body', intentKey => { keys.push(intentKey); return send(intentKey); });
      const failure = await attempt().catch(error => error);
      expect([failure.status, failure.code], method).toEqual([undefined, undefined]);
      await attempt();
      expect(keys[1], method).toBe(keys[0]);
    }
    api.getOccHandoverOptions.mockRejectedValueOnce(lost());
    const read = await loadOccHandoverOptions('ta-1').catch(error => error);
    expect([read.status, read.code]).toEqual([undefined, undefined]);
  });

  it('gives support the reference of a server failure, in tú like the screen (10-dic)', () => {
    expect(translateCoverageError({ status: 503, traceId: '00-4bf92f35-01' }).message).toBe('Falló el servidor; no es tu '
      + 'conexión. Intenta de nuevo y, si sigue, avisa a soporte con la referencia 00-4bf92f35-01.');
    expect(translateCoverageError({ status: 500, traceId: 'stack trace at Elevant.Api' }).message).toBe('Falló el servidor; '
      + 'no es tu conexión. Intenta de nuevo y, si sigue, avisa a soporte.');
    expect(translateCoverageError({ status: 401 }).message).toBe('La sesión expiró. Vuelve a iniciar sesión.');
  });

  it('reads the assignments whose attendance OCC records, the relieved ones too, keeping a refusal code (3-F)', async () => {
    const listed = { turnaroundId: 'ta-1', operationId: 'op-1', assignments: [] };
    api.getOccAttendanceAssignments.mockResolvedValueOnce(listed)
      .mockRejectedValueOnce(Object.assign(new Error('HTTP 404'), { status: 404, code: 'not_found' }))
      .mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const controller = new AbortController();
    await expect(loadOccAttendanceAssignments('ta-1', { signal: controller.signal })).resolves.toEqual(listed);
    expect(api.getOccAttendanceAssignments).toHaveBeenCalledWith('ta-1', { signal: controller.signal });
    await expect(loadOccAttendanceAssignments('ta-1')).rejects.toMatchObject({ status: 404, code: 'not_found' });
    await expect(loadOccAttendanceAssignments('ta-1')).rejects.toMatchObject({ status: 401 });
    expect(handleUnauthorizedResponse).toHaveBeenCalledWith({ status: 401 });
    // An answer that never came says nothing about the operation.
    const lost = await loadOccAttendanceAssignments('ta-1').catch(error => error);
    expect([lost.status, lost.code]).toEqual([undefined, undefined]);
  });

  it('explains every code of a refused stand change in Spanish, never by the server title (2-A)', () => {
    const inactive = translateCoverageError({ status: 422, code: 'terminal_inactive', reasons: ['terminal_inactive'],
      title: 'The coverage breaks assignment rules.' });
    expect(inactive.message).toBe('La terminal de esta posición está desactivada: reactívala primero en «Datos maestros».');
    expect(describeReasons(inactive.reasons)).toEqual([inactive.message]);
    expect(translateCoverageError({ status: 409, code: 'version_conflict' }, STAND_PROBLEM_MESSAGES).message)
      .toMatch(/La posición cambió mientras la editabas, aquí o en «Datos maestros»/);
    expect(translateCoverageError({ status: 409, code: 'idempotency_conflict' }, STAND_PROBLEM_MESSAGES).message)
      .toMatch(/ya se usó con otros datos/);
    expect(translateCoverageError({ status: 400, code: 'expected_version_required' }, STAND_PROBLEM_MESSAGES).message)
      .toBe('Actualiza la vista antes de guardar los cambios de la posición.');
    expect(translateCoverageError({ status: 409, code: 'version_conflict' }, STAND_PROBLEM_MESSAGES))
      .toMatchObject({ status: 409, code: 'version_conflict' });
    // A coverage command is no stand change: its changed version says nothing of «Datos maestros».
    expect(translateCoverageError({ status: 409, code: 'version_conflict' }).message)
      .toBe('Los datos cambiaron mientras trabajabas. Se actualizó la vista; inténtalo de nuevo.');
  });

  it('refuses invalid stand data before sending and keeps a network failure uncertain (2-A)', async () => {
    await expect(updateOccStandAttributes('s-1', { ...attributes, expectedVersion: '' }, key))
      .rejects.toMatchObject({ status: 400, message: 'Revisa los datos del formulario.' });
    expect(api.updateOccStandAttributes).not.toHaveBeenCalled();
    api.updateOccStandAttributes.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const uncertain = await updateOccStandAttributes('s-1', attributes, key).catch(error => error);
    // No status: the intent keeps its key and the retry replays the first result.
    expect(uncertain).toMatchObject({ status: null, message: KEYED_WRITE_UNCONFIRMED });
    // A stand that changed meanwhile says where it may have changed.
    api.updateOccStandAttributes.mockRejectedValueOnce(Object.assign(new Error('HTTP 409'),
      { status: 409, code: 'version_conflict' }));
    await expect(updateOccStandAttributes('s-1', attributes, key)).rejects.toMatchObject({ status: 409,
      code: 'version_conflict', message: expect.stringMatching(/aquí o en «Datos maestros»/) });
    api.updateOccStandAttributes.mockResolvedValueOnce({ stationId: 'st' });
    await expect(updateOccStandAttributes('s-1', attributes, key)).resolves.toEqual({ stationId: 'st' });
    expect(api.updateOccStandAttributes).toHaveBeenLastCalledWith('s-1', attributes, key);
  });
});

// 10 de diciembre de 2026: a body the API would refuse is not sent and says which field to check («revisa <campo>»),
// and a request that got no answer is never «revisa los datos».
describe('what a coverage command says before and after it is sent (10-dic)', () => {
  it('names the field of a coverage the API would refuse, and sends nothing', async () => {
    expect(coverageCommandProblem(command)).toBeNull();
    const cases = [
      [{ stationId: 'PUJ' }, 'station', 'Revisa la estación: tu cuenta no tiene una estación OCC válida.'],
      [{ date: '2026-02-30' }, 'date', 'Revisa la fecha: elige un día del calendario.'],
      [{ agentId: '' }, 'agent', 'Revisa el agente: elígelo de la lista.'],
      [{ terminalId: '00000000-0000-0000-0000-000000000000' }, 'terminal', 'Revisa la terminal: elígela en «Terminal y vista».'],
      [{ standIds: [] }, 'stands', 'Revisa las posiciones: elige de 1 a 6, sin repetir.'],
      [{ standIds: [uuid(3), uuid(3).toUpperCase()] }, 'stands', 'Revisa las posiciones: elige de 1 a 6, sin repetir.'],
      [{ standIds: [1, 2, 3, 4, 5, 6, 7].map(uuid) }, 'stands', 'Revisa las posiciones: elige de 1 a 6, sin repetir.'],
      [{ startsAt: '2026-08-19T12:00:00.000Z' }, 'window', 'Revisa el horario: escribe «Desde» y «Hasta», o deja los dos vacíos.'],
      [{ startsAt: '2026-08-19T25:00:00Z', endsAt: '2026-08-19T26:00:00Z' }, 'window',
        'Revisa el horario: escribe «Desde» y «Hasta», o deja los dos vacíos.'],
      [{ mentorAgentId: uuid(1) }, 'mentor', 'Revisa el mentor: elígelo de la lista, y que no sea el mismo agente.'],
      [{ vehicleCode: 'V'.repeat(33) }, 'vehicle', 'Revisa el vehículo asignado: como máximo 32 caracteres.'],
      [{ isReinforcement: undefined }, 'reinforcement', 'Revisa «Refuerzo».'],
    ];
    for (const [change, field, message] of cases) {
      await expect(createOccCoverage({ ...command, ...change }, { idempotencyKey: key }), field)
        .rejects.toMatchObject({ status: 400, code: 'invalid_coverage_request', field, message });
    }
    // Hours typed as instants with their offset, and a vehicle within 32 characters once trimmed, are sent.
    expect(coverageCommandProblem({ ...command, startsAt: '2026-08-19T08:00:00-04:00', endsAt: '2026-08-19T12:00:00.000Z',
      vehicleCode: ` ${'V'.repeat(32)} ` })).toBeNull();
    expect(api.createOccCoverage).not.toHaveBeenCalled();
  });

  it('keeps a coverage whose answer never came uncertain, with its key, instead of «revisa los datos»', async () => {
    api.createOccCoverage.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(createOccCoverage(command, { idempotencyKey: key }))
      .rejects.toMatchObject({ status: null, message: KEYED_WRITE_UNCONFIRMED });
    api.releaseOccCoverage.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(releaseOccCoverage(uuid(9), '2026-08-19', { idempotencyKey: key }))
      .rejects.toMatchObject({ status: null, message: KEYED_WRITE_UNCONFIRMED });
    // A refusal keeps its status, code and rules.
    api.createOccCoverage.mockRejectedValueOnce(Object.assign(new Error('HTTP 422'), { status: 422,
      code: 'coverage_rejected', reasons: ['stand_taken'] }));
    await expect(createOccCoverage(command, { idempotencyKey: key })).rejects.toMatchObject({ status: 422,
      code: 'coverage_rejected', reasons: ['stand_taken'] });
  });

  it('says a board that got no answer is the connection, and a 404 that the station is no longer the account’s', async () => {
    await expect(loadOccCoverage(station, '2026-13-01')).rejects.toMatchObject({ status: 400, field: 'date' });
    expect(api.getOccCoverage).not.toHaveBeenCalled();
    api.getOccCoverage.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(Object.assign(new Error('HTTP 404'), { status: 404 }));
    await expect(loadOccCoverage(station, '2026-08-19')).rejects.toMatchObject({ status: null,
      message: 'No se pudo cargar la cobertura de posiciones. Revisa la conexión e inténtalo de nuevo.' });
    await expect(loadOccCoverage(station, '2026-08-19')).rejects.toMatchObject({ status: 404,
      message: 'Esta estación ya no está disponible para tu cuenta: perdió el alcance en ella o se desactivó.' });
    // An aborted read stays an abort: the screen ignores it.
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    api.getOccCoverage.mockRejectedValueOnce(abort);
    await expect(loadOccCoverage(station, '2026-08-19')).rejects.toBe(abort);
  });

  it('checks the terminal rules and the combined stands before sending them (2-A)', async () => {
    await expect(updateOccTerminalRules(uuid(2), { date: '2026-08-19', maxStandsPerAgent: 0,
      requiresBridgeQualification: false })).rejects.toMatchObject({ status: 400, field: 'maxStandsPerAgent',
      message: 'Revisa el máximo de posiciones por agente: un número entero del 1 al 6.' });
    await expect(updateOccTerminalRules(uuid(2), { date: '2026-08-19', maxStandsPerAgent: 2.5,
      requiresBridgeQualification: false })).rejects.toMatchObject({ field: 'maxStandsPerAgent' });
    expect(api.updateOccTerminalRules).not.toHaveBeenCalled();
    api.updateOccTerminalRules.mockResolvedValueOnce({ stationId: station });
    await updateOccTerminalRules(uuid(2), { date: '2026-08-19', maxStandsPerAgent: 6, requiresBridgeQualification: true });
    expect(api.updateOccTerminalRules).toHaveBeenCalledWith(uuid(2),
      { date: '2026-08-19', maxStandsPerAgent: 6, requiresBridgeQualification: true });

    await expect(addOccStandConstraint({ date: '2026-08-19', standId: uuid(3), affectedStandId: uuid(3).toUpperCase(),
      kind: 'Cancels' })).rejects.toMatchObject({ status: 400, field: 'rule',
      message: 'Revisa la regla: elige dos posiciones distintas y su efecto.' });
    await expect(addOccStandConstraint({ date: '2026-08-19', standId: uuid(3), affectedStandId: uuid(4),
      kind: 'Widens' })).rejects.toMatchObject({ field: 'rule' });
    expect(api.addOccStandConstraint).not.toHaveBeenCalled();
    await expect(removeOccStandConstraint('c-1', '2026-08-19')).rejects.toMatchObject({ status: 400, field: 'constraint',
      message: 'Revisa la regla: elígela en «Posiciones combinadas».' });
    api.removeOccStandConstraint.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(removeOccStandConstraint(uuid(5), '2026-08-19')).rejects.toMatchObject({ status: null });
  });

  // 11-dic: after a 5xx nobody knows whether the command was saved. Only the ones that carry their Idempotency-Key
  // promise that sending them again is safe; the rules say what to look at first.
  it('says after a 5xx that the result of a command is not confirmed, with the reference, and not for a read', async () => {
    const down = () => Object.assign(new Error('HTTP 503'), { status: 503, traceId: '00-4bf92f35-01' });
    const says = outcome => ({ status: 503, message: `Falló el servidor; no es tu conexión. ${outcome} Si sigue, avisa a `
      + 'soporte con la referencia 00-4bf92f35-01.' });
    api.createOccCoverage.mockRejectedValueOnce(down());
    await expect(createOccCoverage(command, { idempotencyKey: key })).rejects.toMatchObject(says(KEYED_WRITE_UNCONFIRMED));
    api.releaseOccCoverage.mockRejectedValueOnce(down());
    await expect(releaseOccCoverage(uuid(9), '2026-08-19', { idempotencyKey: key }))
      .rejects.toMatchObject(says(KEYED_WRITE_UNCONFIRMED));
    api.updateOccStandAttributes.mockRejectedValueOnce(down());
    await expect(updateOccStandAttributes('s-1', attributes, key)).rejects.toMatchObject(says(KEYED_WRITE_UNCONFIRMED));

    const terminal = 'No se pudo confirmar el cambio. Comprueba las reglas de la terminal antes de repetirlo.';
    api.updateOccTerminalRules.mockRejectedValueOnce(down()).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const rules = { date: '2026-08-19', maxStandsPerAgent: 4, requiresBridgeQualification: false };
    await expect(updateOccTerminalRules(uuid(2), rules)).rejects.toMatchObject(says(terminal));
    await expect(updateOccTerminalRules(uuid(2), rules)).rejects.toMatchObject({ status: null, message: terminal });
    api.addOccStandConstraint.mockRejectedValueOnce(down());
    await expect(addOccStandConstraint({ date: '2026-08-19', standId: uuid(3), affectedStandId: uuid(4), kind: 'Cancels' }))
      .rejects.toMatchObject(says('No se pudo confirmar el cambio. Comprueba si la regla ya está en la lista antes de repetirlo.'));
    api.removeOccStandConstraint.mockRejectedValueOnce(down());
    await expect(removeOccStandConstraint(uuid(5), '2026-08-19'))
      .rejects.toMatchObject(says('No se pudo confirmar el cambio. Comprueba si la regla sigue en la lista antes de repetirlo.'));

    // A read changes nothing: it only says that the server failed. A refusal settles the command and keeps its words.
    api.getOccCoverage.mockRejectedValueOnce(down());
    await expect(loadOccCoverage(station, '2026-08-19')).rejects.toMatchObject({ status: 503,
      message: expect.not.stringContaining('confirmar') });
    api.createOccCoverage.mockRejectedValueOnce(Object.assign(new Error('HTTP 403'), { status: 403 }));
    await expect(createOccCoverage(command, { idempotencyKey: key })).rejects.toMatchObject({ status: 403,
      message: 'Tu acceso no permite gestionar la cobertura de posiciones.' });
  });
});
