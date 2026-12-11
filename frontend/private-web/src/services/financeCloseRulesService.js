import { normalizedAllowance, normalizedHoliday } from '@elevant/api-client';
import { createPrivateWebApiClient } from '../config/elevantApiClient';
import { handleUnauthorizedResponse, readSession } from '../features/auth/authService';

function client() {
  return createPrivateWebApiClient({ getAccessToken: () => readSession()?.token });
}

const INVALID = 'Revisa los datos: minutos entre 15 y 720, fecha válida y un nombre de 2 a 120 caracteres.';

/** The commands check their data before sending, so a TypeError of the call is an answer that never came (10-dic). */
function translate(error) {
  if (error?.name === 'AbortError') return error;
  if (error?.status === 401) handleUnauthorizedResponse({ status: 401 });
  const status = Number.isInteger(error?.status) ? error.status : null;
  const message = status === 403 ? 'Tu acceso no incluye las reglas de cierre de Finanzas.'
    : status === 404 ? 'El festivo ya no existe.'
      : status === 409 ? 'Otra persona cambió esta regla o esa fecha ya tiene otro festivo. Se actualizó la página.'
        : status === 400 ? INVALID
          : 'No se pudieron cargar o guardar las reglas de cierre. Intenta nuevamente.';
  return Object.assign(new Error(message), { status });
}

async function guarded(request) {
  try { return await request(); } catch (error) { throw translate(error); }
}

// An impossible date («2026-13-06») makes the client's check throw; it is as invalid as the ones it answers null for.
function checked(normalize, command) {
  let valid = null;
  try { valid = normalize(command); } catch { /* invalid */ }
  if (!valid) throw Object.assign(new Error(INVALID), { status: 400 });
}

/** Ground time allowances and holidays the automatic surcharges read (ADR-0034). */
export const loadCloseRules = ({ signal } = {}) => guarded(() => client().getFinanceCloseRules({ signal }));

export async function saveGroundTime(category, allowedMinutes, version) {
  const command = { allowedMinutes, version: version ?? null };
  checked(normalizedAllowance, command);
  return guarded(() => client().setGroundTimeAllowance(category, command));
}

export async function addHoliday(date, name) {
  checked(normalizedHoliday, { date, name });
  return guarded(() => client().addFinanceHoliday({ date, name }));
}

export const removeHoliday = holidayId => guarded(() => client().removeFinanceHoliday(holidayId));
