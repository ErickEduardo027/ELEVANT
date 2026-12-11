import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_ELEVANT_API_URL = 'https://api.elevant.test';
  return { request: vi.fn() };
});
vi.mock('../config/elevantApiClient', () => ({
  createPrivateWebApiClient: () => new Proxy({}, { get: () => api.request }),
}));
vi.mock('../features/auth/authService', () => ({ handleUnauthorizedResponse: vi.fn(), readSession: () => ({ token: 't' }) }));

import { cancelDemoFlight, createDemoFlight, demoFlightMessage, demoStationMessage, listDemoFlights, loadDemoFlightOptions,
  prepareDemoStation } from './demoFlightsService';
import { KEYED_WRITE_UNCONFIRMED, KEYED_WRITE_UNCONFIRMED_USTED } from './failedWrites';
import { contractPackageError, discardFinancePackage, financePackageError, listContractPackages, listFinancePackages,
  publishFinancePackage, retireFinancePackage, saveFinancePackageDraft, setContractPackages } from './financePackagesService';
import { applyTreasuryReceipt, getTreasuryReceipt, issueTreasuryAdjustment, listTreasuryReceipts, recordTreasuryReceipt,
  refundTreasuryReceipt, reverseTreasuryReceipt, treasuryError } from './financeTreasuryService';
import { createStation, listStations, stationMessage, updateStation } from './stationCatalogService';

const id = '20000000-0000-7000-8000-000000000004';
const key = 'a0000000-0000-7000-8000-000000000009';
const version = 'AAAAAAAAB9E=';
const trace = '00-4bf92f35-01';
const TREASURY = 'No se pudo confirmar el movimiento. Reintente con los mismos datos sin cerrar el formulario: el mismo envío no '
  + 'se aplica dos veces.';
const flight = { stationId: id, airlineId: id, originIata: 'MIA', destinationIata: null, aircraftTypeId: id, standChoice: 'None',
  standId: null, minutesToOnBlock: 8, groundMinutes: 60 };

/** Both ways out of the web fail the same: the shared client (a thrown error) and `commercialApi` (a fetch). */
function fail(status) {
  if (status === null) {
    api.request.mockRejectedValue(new TypeError('Failed to fetch'));
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    return;
  }
  api.request.mockRejectedValue(Object.assign(new Error('Server title'), { status, traceId: trace }));
  fetch.mockImplementation(async () => new Response(JSON.stringify({ title: 'Server title', traceId: trace }), { status }));
}
const message = async (explain, run) => explain(await run().catch(error => error));

beforeEach(() => {
  api.request.mockReset();
  vi.stubGlobal('fetch', vi.fn());
});

// 10 de diciembre de 2026 (B14): the demo flights, the stations, the packages and the treasury movements.
describe('the commands of Superadministración and Finanzas', () => {
  it.each([
    ['createDemoFlight', demoFlightMessage, () => createDemoFlight(flight, key), KEYED_WRITE_UNCONFIRMED_USTED],
    ['cancelDemoFlight', demoFlightMessage, () => cancelDemoFlight(id, 'Cancel', key), KEYED_WRITE_UNCONFIRMED_USTED],
    ['prepareDemoStation', demoStationMessage, () => prepareDemoStation(id, key), KEYED_WRITE_UNCONFIRMED_USTED],
    ['createStation', stationMessage, () => createStation({ code: 'MIA', name: 'AVIAM Miami', ianaTimeZone: 'America/New_York' }, key),
      KEYED_WRITE_UNCONFIRMED_USTED],
    ['updateStation', stationMessage, () => updateStation(id, { name: 'AVIAM Miami', ianaTimeZone: 'America/New_York', isActive: true,
      expectedVersion: version }, key), KEYED_WRITE_UNCONFIRMED_USTED],
    ['saveFinancePackageDraft', financePackageError, () => saveFinancePackageDraft(null, { requestId: key }), KEYED_WRITE_UNCONFIRMED_USTED],
    ['publishFinancePackage', financePackageError, () => publishFinancePackage(id, { requestId: key }), KEYED_WRITE_UNCONFIRMED_USTED],
    ['discardFinancePackage', financePackageError, () => discardFinancePackage(id, { expectedVersion: version }, key),
      KEYED_WRITE_UNCONFIRMED_USTED],
    ['retireFinancePackage', financePackageError, () => retireFinancePackage(id, { expectedVersion: version }, key),
      KEYED_WRITE_UNCONFIRMED_USTED],
    ['recordTreasuryReceipt', treasuryError, () => recordTreasuryReceipt({ requestId: key }), TREASURY],
    ['applyTreasuryReceipt', treasuryError, () => applyTreasuryReceipt(id, { requestId: key }), TREASURY],
    ['reverseTreasuryReceipt', treasuryError, () => reverseTreasuryReceipt(id, { requestId: key }), TREASURY],
    ['refundTreasuryReceipt', treasuryError, () => refundTreasuryReceipt(id, { requestId: key }), TREASURY],
    ['issueTreasuryAdjustment', treasuryError, () => issueTreasuryAdjustment(id, { requestId: key }), TREASURY],
  ])('%s says its result is not confirmed after a 5xx or without an answer', async (_name, explain, run, outcome) => {
    fail(503);
    expect(await message(explain, run)).toBe(`Falló el servidor; no es su conexión. ${outcome} Si sigue, avise a soporte con la `
      + `referencia ${trace}.`);
    fail(null);
    expect(await message(explain, run)).toBe(outcome);
    // The server refused it: the result is known.
    fail(429);
    expect(await message(explain, run)).toBe('Hubo demasiadas solicitudes seguidas. Espere un momento e intente de nuevo.');
  });

  it('the packages of a contract draft say it as tú', async () => {
    const run = () => setContractPackages(id, { requestId: key });
    fail(500);
    expect(await message(contractPackageError, run)).toBe(`Falló el servidor; no es tu conexión. ${KEYED_WRITE_UNCONFIRMED} Si sigue, `
      + `avisa a soporte con la referencia ${trace}.`);
    fail(null);
    expect(await message(contractPackageError, run)).toBe(KEYED_WRITE_UNCONFIRMED);
  });

  it.each([
    ['loadDemoFlightOptions', demoFlightMessage, () => loadDemoFlightOptions(id)],
    ['listDemoFlights', demoFlightMessage, () => listDemoFlights(id)],
    ['listStations', stationMessage, () => listStations()],
    ['listFinancePackages', financePackageError, () => listFinancePackages()],
    ['listContractPackages', contractPackageError, () => listContractPackages(id)],
    ['listTreasuryReceipts', treasuryError, () => listTreasuryReceipts()],
    ['getTreasuryReceipt', treasuryError, () => getTreasuryReceipt(id)],
  ])('%s only says that the server failed', async (_name, explain, run) => {
    fail(503);
    expect(await message(explain, run)).toMatch(new RegExp(`^Falló el servidor; no es (?:su|tu) conexión\\. Intent(?:e|a) de nuevo y, si `
      + `sigue, avis(?:e|a) a soporte con la referencia ${trace}\\.$`));
    fail(null);
    expect(await message(explain, run)).not.toContain('confirmar');
  });
});
