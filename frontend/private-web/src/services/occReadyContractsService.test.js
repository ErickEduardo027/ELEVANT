import { describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ listOccReadyContracts: vi.fn() }));
vi.mock('../features/auth/authService', () => ({ handleUnauthorizedResponse: vi.fn(), readSession: () => null }));
vi.mock('../config/elevantApiClient', () => ({ createPrivateWebApiClient: () => api }));

const { listOccReadyContracts, translateReadyContractsError } = await import('./occReadyContractsService');
const station = '20000000-0000-7000-8000-000000000003';

describe('translateReadyContractsError', () => {
  it('turns statuses into Spanish messages and keeps aborts', () => {
    expect(translateReadyContractsError({ status: 403 })).toMatchObject({ status: 403,
      message: 'Tu acceso no incluye la planificación de esta estación.' });
    expect(translateReadyContractsError({ status: 400 }).message).toBe('Elige una fecha válida.');
    // 10-dic: a call without an answer is the connection, a 5xx the server; neither is the date.
    expect(translateReadyContractsError(new TypeError('Failed to fetch')).message).toBe('No se pudieron cargar los contratos '
      + 'listos: no llegó la respuesta del servidor. Revisa la conexión e intenta de nuevo.');
    expect(translateReadyContractsError({ status: 500, traceId: '00-4bf92f35-01' }).message).toBe('No se pudieron cargar los '
      + 'contratos listos. Falló el servidor; no es tu conexión. Intenta de nuevo y, si sigue, avisa a soporte con la referencia '
      + '00-4bf92f35-01.');
    expect(translateReadyContractsError({ status: 500 }).message).toBe('No se pudieron cargar los contratos listos. Falló el '
      + 'servidor; no es tu conexión. Intenta de nuevo y, si sigue, avisa a soporte.');
    expect(translateReadyContractsError({ status: 429 }).message).toMatch(/^No se pudieron cargar los contratos listos\. \S/);
    // 11-dic: a 408 is the connection, said once; an answer this web cannot read is not the connection.
    expect(translateReadyContractsError({ status: 408 }).message).toBe('No se pudieron cargar los contratos listos: no llegó '
      + 'la respuesta del servidor. Revisa la conexión e intenta de nuevo.');
    expect(translateReadyContractsError({ status: 200, kind: 'malformed-response' }).message).toBe('No se pudieron cargar '
      + 'los contratos listos: la respuesta del servidor no se pudo leer. Avisa a soporte.');
    expect(translateReadyContractsError({ status: 200, kind: 'malformed-response', traceId: '00-4bf92f35-01' }).message)
      .toBe('No se pudieron cargar los contratos listos: la respuesta del servidor no se pudo leer. Avisa a soporte con la '
      + 'referencia 00-4bf92f35-01.');
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    expect(translateReadyContractsError(abort)).toBe(abort);
  });

  it('refuses a date the API would refuse before sending it', async () => {
    await expect(listOccReadyContracts(station, '2026-02-30')).rejects.toMatchObject({ status: 400,
      message: 'Elige una fecha válida.' });
    expect(api.listOccReadyContracts).not.toHaveBeenCalled();
    api.listOccReadyContracts.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(listOccReadyContracts(station, '2026-02-28')).rejects.toMatchObject({ status: null,
      message: expect.stringMatching(/no llegó la respuesta del servidor/) });
  });
});
