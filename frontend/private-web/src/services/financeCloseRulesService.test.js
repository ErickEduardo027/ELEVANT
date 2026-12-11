import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = { getFinanceCloseRules: vi.fn(), setGroundTimeAllowance: vi.fn(), addFinanceHoliday: vi.fn(), removeFinanceHoliday: vi.fn() };
vi.mock('../features/auth/authService', () => ({ handleUnauthorizedResponse: vi.fn(), readSession: () => ({ token: 't' }) }));
vi.mock('../config/elevantApiClient', () => ({ createPrivateWebApiClient: () => api }));

import { addHoliday, loadCloseRules, removeHoliday, saveGroundTime } from './financeCloseRulesService';
import { sundayWeek } from '../features/finance/invoicing/weeks';

const UNCONFIRMED = 'No se pudo confirmar el cambio. Comprueba en la página si quedó guardado antes de intentarlo de nuevo.';

describe('finance close rules (ADR-0034)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends the version read and explains conflicts and invalid input', async () => {
    api.setGroundTimeAllowance.mockResolvedValue({});
    await saveGroundTime('Narrowbody', 80, 'abc');
    expect(api.setGroundTimeAllowance).toHaveBeenCalledWith('Narrowbody', { allowedMinutes: 80, version: 'abc' });
    api.addFinanceHoliday.mockRejectedValue({ status: 409 });
    await expect(addHoliday('2026-11-06', 'Otro')).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/ya tiene otro festivo/) });
    // Checked with the client's own rules before sending.
    vi.clearAllMocks();
    const invalid = { status: 400, message: expect.stringMatching(/minutos entre 15 y 720/) };
    await expect(saveGroundTime('Narrowbody', 10)).rejects.toMatchObject(invalid);
    await expect(addHoliday('2026-13-06', 'Otro')).rejects.toMatchObject(invalid);
    await expect(addHoliday('2026-11-06', 'O')).rejects.toMatchObject(invalid);
    expect(api.setGroundTimeAllowance).not.toHaveBeenCalled();
    expect(api.addFinanceHoliday).not.toHaveBeenCalled();
  });

  it('never reads a lost answer as invalid data (10-dic)', async () => {
    const lost = new TypeError('Failed to fetch');
    api.getFinanceCloseRules.mockRejectedValueOnce(lost);
    await expect(loadCloseRules()).rejects.toMatchObject({ status: null,
      message: 'No se pudieron cargar las reglas de cierre. Revisa la conexión e intenta de nuevo.' });
    const uncertain = { status: null, message: UNCONFIRMED };
    api.setGroundTimeAllowance.mockRejectedValueOnce(lost);
    await expect(saveGroundTime('Narrowbody', 80)).rejects.toMatchObject(uncertain);
    api.addFinanceHoliday.mockRejectedValueOnce(lost);
    await expect(addHoliday('2026-11-06', 'Otro')).rejects.toMatchObject(uncertain);
  });

  it('says a change the server failed is not confirmed, unlike a read, with the reference for support (10-dic)', async () => {
    const failed = { status: 504, traceId: '00-4bf92f35-01' };
    for (const [method, run] of [['setGroundTimeAllowance', () => saveGroundTime('Narrowbody', 80)],
      ['addFinanceHoliday', () => addHoliday('2026-11-06', 'Otro')], ['removeFinanceHoliday', () => removeHoliday('h1')]]) {
      api[method].mockRejectedValueOnce(failed);
      await expect(run()).rejects.toMatchObject({ status: 504, message: `Falló el servidor; no es tu conexión. ${UNCONFIRMED} `
        + 'Si sigue, avisa a soporte con la referencia 00-4bf92f35-01.' });
    }
    api.getFinanceCloseRules.mockRejectedValueOnce(failed);
    await expect(loadCloseRules()).rejects.toMatchObject({ message: 'Falló el servidor; no es tu conexión. Intenta de nuevo y, '
      + 'si sigue, avisa a soporte con la referencia 00-4bf92f35-01.' });
  });

  it('builds the Sunday-to-Saturday week Finance reviews', () => {
    expect(sundayWeek('2026-11-05')).toEqual({ from: '2026-11-01', to: '2026-11-07' });
    expect(sundayWeek('2026-11-01')).toEqual({ from: '2026-11-01', to: '2026-11-07' });
    expect(sundayWeek('2026-11-07', -1)).toEqual({ from: '2026-10-25', to: '2026-10-31' });
    expect(sundayWeek('2026-01-02', -1)).toEqual({ from: '2025-12-21', to: '2025-12-27' });
  });
});
