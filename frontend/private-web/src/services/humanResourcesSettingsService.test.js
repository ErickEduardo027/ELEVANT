import { ElevantApiError } from '@elevant/api-client';
import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  listHumanResourcesPermitTypes: vi.fn(), createHumanResourcesPermitType: vi.fn(), updateHumanResourcesPermitType: vi.fn(),
  createHumanResourcesEquipmentType: vi.fn(), updateHumanResourcesEquipmentType: vi.fn(),
}));
vi.mock('../config/elevantApiClient', () => ({ createPrivateWebApiClient: () => api }));
vi.mock('../features/auth/authService', () => ({ handleUnauthorizedResponse: vi.fn(), readSession: () => ({ token: 't' }) }));

import { listPermitTypes, saveEquipmentType, savePermitType, settingsMessage } from './humanResourcesSettingsService';

const key = '11111111-1111-4111-8111-111111111111';
const trace = '00-4bf92f35-01';
const failed = (status, traceId) => new ElevantApiError({ kind: 'http', status, title: 'Server title', traceId });
const SAVE = 'No se pudo confirmar el guardado. Reintenta con los mismos datos.';

beforeEach(() => vi.resetAllMocks());

it.each([
  ['createHumanResourcesPermitType', () => savePermitType(null, { code: 'ZONA', name: 'Zona', description: null }, key)],
  ['updateHumanResourcesPermitType', () => savePermitType('p1', { name: 'Zona' }, key)],
  ['createHumanResourcesEquipmentType', () => saveEquipmentType(null, { code: 'GPU', name: 'GPU' }, key)],
  ['updateHumanResourcesEquipmentType', () => saveEquipmentType('e1', { name: 'GPU' }, key)],
])('keeps the result of %s uncertain after a 503 or a 504 (10-dic)', async (method, run) => {
  const text = `Falló el servidor; no es tu conexión. ${SAVE} Si sigue, avisa a soporte`;
  api[method].mockRejectedValueOnce(failed(503, trace)).mockRejectedValueOnce(failed(504))
    .mockRejectedValueOnce(new TypeError('Failed to fetch'));
  expect(settingsMessage(await run().catch(error => error), SAVE)).toBe(`${text} con la referencia ${trace}.`);
  expect(settingsMessage(await run().catch(error => error), SAVE)).toBe(`${text}.`);
  expect(settingsMessage(await run().catch(error => error), SAVE)).toBe(SAVE);
});

it('says a failed read is the server, in tú, and nothing about a result', async () => {
  api.listHumanResourcesPermitTypes.mockRejectedValueOnce(failed(500, trace));
  expect(settingsMessage(await listPermitTypes().catch(error => error), 'No se pudieron cargar los tipos.'))
    .toBe(`Falló el servidor; no es tu conexión. Intenta de nuevo y, si sigue, avisa a soporte con la referencia ${trace}.`);
  expect(settingsMessage({ status: 401 }, SAVE)).toBe('La sesión expiró. Vuelve a iniciar sesión.');
});
