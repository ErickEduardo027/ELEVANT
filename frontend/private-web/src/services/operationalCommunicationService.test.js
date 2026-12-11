import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ElevantApiError } from '@elevant/api-client';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../config/elevantApiClient', () => ({
  createPrivateWebApiClient: () => new Proxy({}, { get: () => api.request }),
}));
vi.mock('../features/auth/authService', () => ({ handleUnauthorizedResponse: vi.fn(), readSession: () => ({ token: 't' }) }));

const { loadOperationalNotifications, setOperationalNotificationRead } = await import('./operationalCommunicationService');
const id = '20000000-0000-7000-8000-000000000004';

// 10 de diciembre de 2026 (B15): only a call without an answer asks to check the connection.
describe('operational notifications', () => {
  beforeEach(() => api.request.mockReset());

  it('says that the server failed, with its reference, when a notification cannot be marked as read', async () => {
    api.request.mockRejectedValueOnce(new ElevantApiError({ kind: 'http', status: 503, title: 'Boom', traceId: '00-4bf92f35-01' }));
    await expect(setOperationalNotificationRead(id, true)).rejects.toMatchObject({ status: 503, message: 'Falló el servidor; '
      + 'no es tu conexión. Intenta de nuevo y, si sigue, avisa a soporte con la referencia 00-4bf92f35-01.' });
    api.request.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(setOperationalNotificationRead(id, true)).rejects.toThrow('No fue posible completar la solicitud. Comprueba la '
      + 'conexión e intenta nuevamente.');
    api.request.mockRejectedValueOnce(new ElevantApiError({ kind: 'http', status: 500, title: 'Boom' }));
    await expect(loadOperationalNotifications()).rejects.toThrow(/^Falló el servidor; no es tu conexión/);
  });
});
