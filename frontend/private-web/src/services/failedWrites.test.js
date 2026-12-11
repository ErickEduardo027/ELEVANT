import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../config/elevantApiClient', () => ({
  createPrivateWebApiClient: () => new Proxy({}, { get: () => api.request }),
}));
vi.mock('../features/auth/authService', () => ({ handleUnauthorizedResponse: vi.fn(), readSession: () => ({ token: 't' }) }));

import { deviceProblemMessage } from './deviceProblemMessages';
import { KEYED_WRITE_UNCONFIRMED } from './failedWrites';
import { loadOccDevices, revokeOccDevice, unbindOccDevice } from './occDevicesService';
import { dismissOccFlightProposal, flightFeedMessage, importOccFlightProposals, loadOccFlightFeed, restoreOccFlightProposal } from
  './occFlightFeedService';
import { applyOccStandRequiredPermits, createOccAircraftType, createOccStand, createOccTerminal, loadOccMasterData, masterDataMessage,
  setOccStandRequiredPermits, updateOccAircraftType, updateOccStand, updateOccTerminal } from './occMasterDataService';

const id = '20000000-0000-7000-8000-000000000004';
const other = '20000000-0000-7000-8000-000000000005';
const key = 'a0000000-0000-7000-8000-000000000009';
const version = 'AAAAAAAAB9E=';
const trace = '00-4bf92f35-01';
const failed = (status, traceId) => Object.assign(new Error('Server title'), { status, traceId });

const terminal = { code: 'A', name: 'Terminal A' };
const stand = { terminalId: id, code: 'A1', maxAircraftSize: null, hasBoardingBridge: false, isRemote: false };
const type = { iataCode: null, manufacturer: 'Boeing', model: '737-800', sizeCategory: null };

// 10 de diciembre de 2026: after a 5xx, or without an answer, nobody knows whether a command was saved.
describe('the commands whose message helper also explains reads', () => {
  beforeEach(() => api.request.mockReset());

  it.each([
    ['unbindOccDevice', deviceProblemMessage, () => unbindOccDevice(id, { expectedVersion: version, reason: null }, key)],
    ['revokeOccDevice', deviceProblemMessage, () => revokeOccDevice(id, { expectedVersion: version, reason: 'Tablet extraviada' }, key)],
    ['createOccTerminal', masterDataMessage, () => createOccTerminal({ stationId: id, ...terminal }, key)],
    ['updateOccTerminal', masterDataMessage, () => updateOccTerminal(id, { ...terminal, isActive: true, expectedVersion: version }, key)],
    ['createOccStand', masterDataMessage, () => createOccStand({ stationId: id, ...stand }, key)],
    ['updateOccStand', masterDataMessage, () => updateOccStand(id, { ...stand, isActive: true, expectedVersion: version }, key)],
    ['createOccAircraftType', masterDataMessage, () => createOccAircraftType({ icaoCode: 'B738', ...type }, key)],
    ['updateOccAircraftType', masterDataMessage, () => updateOccAircraftType(id, { ...type, isActive: true, expectedVersion: version }, key)],
    ['setOccStandRequiredPermits', masterDataMessage, () => setOccStandRequiredPermits(id,
      { documentTypeCodes: [], expectedVersion: version }, key)],
    ['applyOccStandRequiredPermits', masterDataMessage, () => applyOccStandRequiredPermits({ stationId: id,
      standIds: [id], documentTypeCodes: [] }, key)],
    ['importOccFlightProposals', flightFeedMessage, () => importOccFlightProposals({ arrivalProposalId: id,
      departureProposalId: other, expectedArrivalVersion: version, expectedDepartureVersion: version }, key)],
    ['dismissOccFlightProposal', flightFeedMessage, () => dismissOccFlightProposal(id, version, key)],
    ['restoreOccFlightProposal', flightFeedMessage, () => restoreOccFlightProposal(id, version, key)],
  ])('%s says its result is not confirmed after a 5xx or without an answer', async (_name, message, run) => {
    api.request.mockRejectedValueOnce(failed(503, trace)).mockRejectedValueOnce(failed(504))
      .mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(failed(429));
    const text = `Falló el servidor; no es tu conexión. ${KEYED_WRITE_UNCONFIRMED} Si sigue, avisa a soporte`;
    expect(message(await run().catch(error => error))).toBe(`${text} con la referencia ${trace}.`);
    expect(message(await run().catch(error => error))).toBe(`${text}.`);
    expect(message(await run().catch(error => error))).toBe(KEYED_WRITE_UNCONFIRMED);
    // The server refused it: the result is known.
    expect(message(await run().catch(error => error))).toBe('Hubo demasiadas solicitudes seguidas. Espera un momento e intenta de nuevo.');
    expect(api.request).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['loadOccDevices', deviceProblemMessage, () => loadOccDevices(id)],
    ['loadOccMasterData', masterDataMessage, () => loadOccMasterData(id)],
    ['loadOccFlightFeed', flightFeedMessage, () => loadOccFlightFeed(id, '2026-12-10')],
  ])('%s only says that the server failed', async (_name, message, run) => {
    api.request.mockRejectedValueOnce(failed(503, trace)).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(message(await run().catch(error => error))).toBe('Falló el servidor; no es tu conexión. Intenta de nuevo y, si sigue, '
      + `avisa a soporte con la referencia ${trace}.`);
    expect(message(await run().catch(error => error))).not.toContain('confirmar');
  });
});
