import { createPrivateWebApiClient } from '../config/elevantApiClient';
import { handleUnauthorizedResponse, readSession } from '../features/auth/authService';
import { problemMessage, problemReference } from './problemMessages';

function client() {
  return createPrivateWebApiClient({ getAccessToken: () => readSession()?.token });
}

const INVALID_DATE = 'Elige una fecha válida.';
const NOT_LOADED = 'No se pudieron cargar los contratos listos.';

const NO_ANSWER = 'No se pudieron cargar los contratos listos: no llegó la respuesta del servidor. Revisa la conexión e intenta de nuevo.';

export function translateReadyContractsError(error) {
  if (error?.name === 'AbortError') return error;
  if (error?.status === 401) handleUnauthorizedResponse({ status: 401 });
  const status = Number.isInteger(error?.status) ? error.status : null;
  // 11-dic: the answer arrived but this web cannot read it (another API version): neither the date nor the connection.
  if (error?.kind === 'malformed-response') {
    const reference = problemReference(error);
    return Object.assign(new Error('No se pudieron cargar los contratos listos: la respuesta del servidor no se pudo leer. '
      + (reference ? `Avisa a soporte con la referencia ${reference}.` : 'Avisa a soporte.')), { status });
  }
  // 10-dic: only a 400 is about the date; a call without an answer (the browser's TypeError, a 408) asks to check the connection.
  const shared = status === 400 ? INVALID_DATE : problemMessage(error, {}, { register: 'tu',
    forbidden: 'Tu acceso no incluye la planificación de esta estación.', fallback: NO_ANSWER });
  // Any other answer (a 5xx, a 429…) still says what could not be read before the shared reason; the fallback already says it.
  const message = status !== null && shared !== NO_ANSWER && ![400, 401, 403].includes(status) ? `${NOT_LOADED} ${shared}` : shared;
  return Object.assign(new Error(message), { status });
}

function isDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Contracts OCC can plan flights for at a station on a date (ADR-0027); a date the API would refuse is never sent. */
export async function listOccReadyContracts(stationId, date, { signal } = {}) {
  if (!isDateOnly(date)) throw Object.assign(new Error(INVALID_DATE), { status: 400 });
  try {
    return await client().listOccReadyContracts(stationId, date, { signal });
  } catch (error) {
    throw translateReadyContractsError(error);
  }
}
