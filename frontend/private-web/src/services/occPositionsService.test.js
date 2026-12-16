import { ElevantApiError } from '@elevant/api-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createPrivateWebApiClient: vi.fn(),
  handleUnauthorizedResponse: vi.fn(),
}));

vi.mock('../config/elevantApiClient', () => ({ createPrivateWebApiClient: mocks.createPrivateWebApiClient }));
vi.mock('../features/auth/authService', () => ({
  handleUnauthorizedResponse: mocks.handleUnauthorizedResponse,
  readSession: () => null,
}));

const {
  assignOccStand, isStalePosition, loadOccPositions, locateOccStand, POSITION_PROBLEM_MESSAGES, positionVersionMessage, recordOccArrival,
  releaseOccStand, translatePositionError,
} = await import('./occPositionsService');

const turnaroundId = '70000000-0000-7000-8000-000000000012';
const standId = '20000000-0000-7000-8000-000000000005';
const key = '90000000-0000-4000-8000-000000000001';
const UNCONFIRMED = 'No se pudo confirmar el cambio. Reintenta con los mismos datos: el mismo envío no se aplica dos veces.';
// A location carries no key, so its text promises none.
const LOCATION_UNCONFIRMED = 'No se pudo confirmar el cambio de la ubicación. Puedes repetirlo: el resultado es el mismo.';
const problem = (status, code, reasons = []) => new ElevantApiError({ kind: 'http', status,
  title: 'The stand is not available for this turnaround.', code, reasons });

describe('positions map adapter (3-N08, 3-N10, 3-B)', () => {
  const client = { recordOccArrival: vi.fn(), assignOccStand: vi.fn(), releaseOccStand: vi.fn(), getOccPositions: vi.fn(),
    locateOccStand: vi.fn() };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createPrivateWebApiClient.mockReturnValue(client);
    for (const method of Object.values(client)) method.mockResolvedValue({ positions: [] });
  });

  it('sends the arrival with its local time converted, its type and reason, with the key and the ETag', async () => {
    const arrival = { aircraftRegistration: 'HI1055', arrivedAt: '2026-11-05T17:05:00.000Z',
      aircraftTypeId: '60000000-0000-7000-8000-000000000001', reason: null };
    const command = { ifMatch: '"AAAAAAAAB+E="', idempotencyKey: key };
    await recordOccArrival(turnaroundId, arrival, command);
    expect(client.recordOccArrival).toHaveBeenCalledWith(turnaroundId, arrival, command);
    // An untouched time travels empty: the server records the moment it saves.
    await recordOccArrival(turnaroundId, { aircraftRegistration: 'HI1055' }, command);
    expect(client.recordOccArrival).toHaveBeenLastCalledWith(turnaroundId, { aircraftRegistration: 'HI1055', arrivedAt: null,
      aircraftTypeId: null, reason: null }, command);
    await assignOccStand(turnaroundId, standId, null, command);
    expect(client.assignOccStand).toHaveBeenCalledWith(turnaroundId, { standId, reason: null }, command);
    await releaseOccStand(turnaroundId, command);
    expect(client.releaseOccStand).toHaveBeenCalledWith(turnaroundId, command);
  });

  it('reads the board with the coverage windows of the day and the assigned agents (N26, hallazgo 2)', async () => {
    const controller = new AbortController();
    const stationId = '20000000-0000-7000-8000-000000000003';
    await loadOccPositions(stationId, '2026-11-16', { signal: controller.signal });
    expect(client.getOccPositions).toHaveBeenCalledWith(stationId, '2026-11-16',
      { signal: controller.signal, includeCoverage: true, includeAgents: true });
  });

  it('never sends a command without its key and the version it expects (3-N10)', async () => {
    for (const headers of [undefined, { ifMatch: null, idempotencyKey: key }, { ifMatch: '"AAAAAAAAB+E="', idempotencyKey: null }]) {
      await expect(recordOccArrival(turnaroundId, { aircraftRegistration: 'HI1055' }, headers)).rejects.toMatchObject({
        status: 428, code: 'expected_version_required', message: POSITION_PROBLEM_MESSAGES.expected_version_required });
      await expect(assignOccStand(turnaroundId, standId, null, headers)).rejects.toMatchObject({ status: 428 });
      await expect(releaseOccStand(turnaroundId, headers)).rejects.toMatchObject({ status: 428 });
    }
    // The screen reads the flight again before a new intent.
    expect(isStalePosition({ status: 428 })).toBe(true);
    for (const method of Object.values(client)) expect(method).not.toHaveBeenCalled();
  });

  it('explains in Spanish why the flight version could not be read, never with the server title', () => {
    expect(positionVersionMessage(problem(401))).toBe('La sesión expiró. Vuelve a iniciar sesión.');
    expect(positionVersionMessage(problem(403))).toBe(
      'Tu acceso no permite consultar este vuelo: no puedes registrar su llegada ni cambiar su posición.');
    expect(positionVersionMessage(problem(404, 'not_found'))).toBe(POSITION_PROBLEM_MESSAGES.not_found);
    // A 5xx is the server, with the reference support looks up (10-dic); the network or an unreadable answer, a retry.
    expect(positionVersionMessage(Object.assign(problem(503), { traceId: '00-4bf92f35-01' }))).toBe('Falló el servidor; no es '
      + 'tu conexión. Intenta de nuevo y, si sigue, avisa a soporte con la referencia 00-4bf92f35-01.');
    const retry = 'No se pudo consultar la versión del vuelo. Revisa la conexión e intenta de nuevo.';
    expect(positionVersionMessage(new TypeError('Failed to fetch'))).toBe(retry);
    expect(positionVersionMessage({ status: 400, code: 'invalid_turnaround_change' })).toBe(retry);
    expect(positionVersionMessage(new ElevantApiError({ kind: 'malformed-response', status: 200 }))).toBe(retry);
  });

  it('explains each refusal by its code in Spanish and keeps its status, code and rules', async () => {
    for (const code of ['arrival_locked', 'reason_required', 'aircraft_type_locked', 'aircraft_type_unavailable',
      'turnaround_closed', 'version_conflict', 'idempotency_conflict', 'expected_version_required']) {
      const translated = translatePositionError(problem(code === 'version_conflict' ? 412 : 409, code));
      expect(translated.message).toBe(POSITION_PROBLEM_MESSAGES[code]);
      expect(translated.code).toBe(code);
      expect(translated.message).not.toMatch(/stand is not available/);
    }
    // A combined-stand rule names itself; the rules stay for the screen.
    const narrow = translatePositionError(problem(409, 'stand_unavailable', ['stand_narrowbody_only']));
    expect([narrow.status, narrow.code, narrow.reasons]).toEqual([409, 'stand_unavailable', ['stand_narrowbody_only']]);
    expect(narrow.message).not.toBe(POSITION_PROBLEM_MESSAGES.stand_unavailable);
    expect(narrow.message).toMatch(/estrech/i);
    expect(translatePositionError(problem(409, 'stand_unavailable')).message).toBe(POSITION_PROBLEM_MESSAGES.stand_unavailable);
    expect(translatePositionError(problem(403)).message).toBe('Tu acceso no permite registrar llegadas ni asignar posiciones.');
    expect(translatePositionError(Object.assign(problem(500), { traceId: '00-4bf92f35-01' })).message).toBe('Falló el servidor; '
      + 'no es tu conexión. Intenta de nuevo y, si sigue, avisa a soporte con la referencia 00-4bf92f35-01.');
    client.releaseOccStand.mockRejectedValueOnce(problem(401));
    await expect(releaseOccStand(turnaroundId, { ifMatch: '"AAAAAAAAB+E="', idempotencyKey: key }))
      .rejects.toMatchObject({ status: 401 });
    expect(mocks.handleUnauthorizedResponse).toHaveBeenCalledWith({ status: 401 });
  });

  it('checks a body with the rules of the client before sending it, never confused with the network (10-dic)', async () => {
    const headers = { ifMatch: '"AAAAAAAAB+E="', idempotencyKey: key };
    const arrival = { aircraftRegistration: 'HI1055' };
    const invalid = { status: 400, code: 'invalid_position_request', message: POSITION_PROBLEM_MESSAGES.invalid_position_request };
    for (const change of [{ aircraftRegistration: 'HI 1055!' }, { aircraftRegistration: undefined }, { arrivedAt: 'ayer' },
      { arrivedAt: '2026-11-05T17:05:00' }, { aircraftTypeId: 'B738' }, { reason: 'mal' }])
      await expect(recordOccArrival(turnaroundId, { ...arrival, ...change }, headers)).rejects.toMatchObject(invalid);
    await expect(assignOccStand(turnaroundId, '', null, headers)).rejects.toMatchObject(invalid);
    await expect(assignOccStand(turnaroundId, standId, 'x'.repeat(501), headers)).rejects.toMatchObject(invalid);
    for (const [latitude, longitude] of [[18.5, null], [91, -68.3], [18.5, -181], ['18.5', -68.3]])
      await expect(locateOccStand(standId, latitude, longitude, '2026-11-16')).rejects.toMatchObject({ status: 400,
        message: 'La ubicación no es válida: elige un punto dentro del mapa.' });
    for (const method of Object.values(client)) expect(method).not.toHaveBeenCalled();
    await locateOccStand(standId, null, null, '2026-11-16');
    expect(client.locateOccStand).toHaveBeenCalledWith(standId, { latitude: null, longitude: null, operationDate: '2026-11-16' });
  });

  it('reads a lost answer as no answer: no status, so the intent keeps its key (10-dic)', async () => {
    const headers = { ifMatch: '"AAAAAAAAB+E="', idempotencyKey: key };
    for (const method of Object.values(client)) method.mockRejectedValue(new TypeError('Failed to fetch'));
    const lost = { status: null, code: null, message: UNCONFIRMED };
    await expect(recordOccArrival(turnaroundId, { aircraftRegistration: 'HI1055' }, headers)).rejects.toMatchObject(lost);
    await expect(assignOccStand(turnaroundId, standId, null, headers)).rejects.toMatchObject(lost);
    await expect(releaseOccStand(turnaroundId, headers)).rejects.toMatchObject(lost);
    await expect(locateOccStand(standId, 18.5, -68.3, '2026-11-16')).rejects.toMatchObject({ ...lost, message: LOCATION_UNCONFIRMED });
    await expect(loadOccPositions(standId, '2026-11-16')).rejects.toMatchObject({ status: null,
      message: 'No se pudieron leer las posiciones. Revisa la conexión e intenta de nuevo.' });
  });

  it('says a command the server failed is not confirmed, unlike a read, with the reference for support (10-dic)', async () => {
    const headers = { ifMatch: '"AAAAAAAAB+E="', idempotencyKey: key };
    const trace = '00-4bf92f35-01';
    for (const method of Object.values(client)) method.mockRejectedValue(Object.assign(problem(504), { traceId: trace }));
    const uncertain = text => ({ status: 504,
      message: `Falló el servidor; no es tu conexión. ${text} Si sigue, avisa a soporte con la referencia ${trace}.` });
    await expect(recordOccArrival(turnaroundId, { aircraftRegistration: 'HI1055' }, headers)).rejects.toMatchObject(uncertain(UNCONFIRMED));
    await expect(assignOccStand(turnaroundId, standId, null, headers)).rejects.toMatchObject(uncertain(UNCONFIRMED));
    await expect(releaseOccStand(turnaroundId, headers)).rejects.toMatchObject(uncertain(UNCONFIRMED));
    await expect(locateOccStand(standId, null, null, '2026-11-16')).rejects.toMatchObject(uncertain(LOCATION_UNCONFIRMED));
    await expect(loadOccPositions(standId, '2026-11-16')).rejects.toMatchObject({ message: 'Falló el servidor; no es tu conexión. '
      + `Intenta de nuevo y, si sigue, avisa a soporte con la referencia ${trace}.` });
  });

  it('asks the screen to read the flight again after a stale version, a missing one or a conflict', () => {
    expect([409, 412, 428].map(status => isStalePosition({ status }))).toEqual([true, true, true]);
    expect([400, 403, 404, null].map(status => isStalePosition({ status }))).toEqual([false, false, false, false]);
  });
});
