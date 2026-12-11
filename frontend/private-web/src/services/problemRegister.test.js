import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../config/elevantApiClient', () => ({
  createPrivateWebApiClient: () => new Proxy({}, { get: () => api.request }),
}));
vi.mock('../features/auth/authService', () => ({ handleUnauthorizedResponse: vi.fn(), readSession: () => ({ token: 't' }) }));

import { deviceProblemMessage } from './deviceProblemMessages';
import { listHumanResourcesReports } from './humanResourcesVerifiedReportsService';
import { flightFeedMessage } from './occFlightFeedService';
import { masterDataMessage } from './occMasterDataService';
import { listOccReports } from './occReportsService';

// The screens of these adapters address the person as tú, so the shared messages do too (10 de diciembre de 2026).
const said = call => error => {
  api.request.mockRejectedValueOnce(error);
  return call().then(() => null, failure => failure.message);
};

describe('the adapters whose screens speak in tú', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['deviceProblemMessage', deviceProblemMessage],
    ['masterDataMessage', masterDataMessage],
    ['flightFeedMessage', flightFeedMessage],
    ['occReportsService', said(() => listOccReports())],
    ['humanResourcesVerifiedReportsService', said(() => listHumanResourcesReports())],
  ])('%s writes the shared messages in tú, with the reference for support', async (_name, message) => {
    const trace = '00-4bf92f35-01';
    expect(await message({ status: 500, traceId: trace })).toBe('Falló el servidor; no es tu conexión. Intenta de nuevo y, si '
      + `sigue, avisa a soporte con la referencia ${trace}.`);
    expect(await message({ status: 503, traceId: 'stack trace at Elevant.Api' })).toBe('Falló el servidor; no es tu conexión. '
      + 'Intenta de nuevo y, si sigue, avisa a soporte.');
    expect(await message({ status: 401 })).toBe('La sesión expiró. Vuelve a iniciar sesión.');
  });
});
