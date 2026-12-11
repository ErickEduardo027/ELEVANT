import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  updateOccStandAttributes: vi.fn(), createOccCoverage: vi.fn(), releaseOccCoverage: vi.fn(),
  releaseOccOperationAgent: vi.fn(), getOccHandoverOptions: vi.fn(), handOverOccOperation: vi.fn(),
  getOccAttendanceAssignments: vi.fn(), getOccCoverage: vi.fn(),
}));
vi.mock('../features/auth/authService', () => ({ handleUnauthorizedResponse: vi.fn(), readSession: () => null }));
vi.mock('../config/elevantApiClient', () => ({ createPrivateWebApiClient: () => api }));

import { handleUnauthorizedResponse } from '../features/auth/authService';
import { createCommandKeyHolder } from './commandKeys';
import {
  createOccCoverage, describeReasons, handOverOccOperation, loadOccAttendanceAssignments, loadOccCoverage,
  loadOccHandoverOptions, releaseOccCoverage, releaseOccOperationAgent, STAND_PROBLEM_MESSAGES, translateCoverageError,
  updateOccStandAttributes,
} from './occCoverageService';

const key = '90000000-0000-4000-8000-000000000001';
const attributes = { date: '2026-08-19', hasBoardingBridge: false, isRemote: true, maxAircraftSize: null, isActive: true,
  expectedVersion: 'AAAAAAAAB9E=' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the coverage board read (G1)', () => {
  it('always asks who assigned each coverage, and the released ones only when the screen shows them', async () => {
    api.getOccCoverage.mockResolvedValue({ stationId: 's' });
    const signal = new AbortController().signal;
    await loadOccCoverage('s', '2026-11-20', { signal });
    await loadOccCoverage('s', '2026-11-20', { signal, includeReleased: true });
    expect(api.getOccCoverage.mock.calls).toEqual([
      ['s', '2026-11-20', { signal, includeAssignment: true, includeReleased: false }],
      ['s', '2026-11-20', { signal, includeAssignment: true, includeReleased: true }],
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
    await createOccCoverage({ agentId: 'ag-1' }, { idempotencyKey: key });
    await releaseOccCoverage('cv-1', '2026-11-09', { idempotencyKey: key });
    expect(api.createOccCoverage).toHaveBeenCalledWith({ agentId: 'ag-1' }, { idempotencyKey: key });
    expect(api.releaseOccCoverage).toHaveBeenCalledWith('cv-1', '2026-11-09', { idempotencyKey: key });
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
    expect(uncertain).toMatchObject({ status: null, message: 'No fue posible completar la acción. Intenta de nuevo.' });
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
