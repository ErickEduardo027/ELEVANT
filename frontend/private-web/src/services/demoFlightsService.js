import { normalizedDemoFlightCreate, normalizedDemoFlightOptionsQuery } from '@elevant/api-client';
import { createPrivateWebApiClient } from '../config/elevantApiClient';
import { handleUnauthorizedResponse, readSession } from '../features/auth/authService';
import { asWrite, KEYED_WRITE_UNCONFIRMED_USTED, unconfirmedWrite } from './failedWrites';
import { problemMessage } from './problemMessages';

function client() {
  return createPrivateWebApiClient({ getAccessToken: () => readSession()?.token });
}

/**
 * Spanish explanation of each Problem Details code of the demo flights (ADR-0041). The server title is never shown; a
 * code this map does not list falls back to the shared messages by status.
 */
export const DEMO_FLIGHT_MESSAGES = Object.freeze({
  demo_flights_unavailable: 'Los vuelos demo no están disponibles en este entorno.',
  invalid_demo_flight: 'Revise los datos: la llegada va de 2 a 30 minutos y el tiempo en tierra de 20 a 240.',
  station_unavailable: 'La estación ya no está activa. Se actualizó la lista.',
  airline_inactive: 'La aerolínea o su organización no están activas.',
  contract_not_in_force: 'La aerolínea no tiene contrato vigente hoy en la estación.',
  contract_ambiguous: 'La aerolínea tiene más de un contrato vigente ese día. Pida a Contratos que lo revise.',
  aircraft_type_unavailable: 'El tipo de avión ya no está disponible. Elija otro.',
  demo_origin_unknown: 'No se conoce ese aeropuerto. Elija uno de la lista.',
  stand_unavailable: 'La posición ya no está libre para esa escala. Elija otra o «Sin posición».',
  stand_not_eligible:
    'Esa posición ya no tiene un agente elegible durante toda la escala. Elija otra, «Al azar» o «Sin posición».',
  no_eligible_stand:
    'Ninguna posición tiene un agente elegible durante toda la escala. Dispare sin posición o cree antes la cobertura.',
  demo_station_unsupported: 'Solo Punta Cana (PUJ) tiene un plano de referencia.',
  demo_flight_limit_reached: 'Ya hay demasiados vuelos demo activos en esta estación. Espere a que termine uno o cancélelo.',
  demo_flight_closed: 'Ese vuelo demo ya terminó o se canceló. Se actualizó la lista.',
  version_conflict: 'El vuelo demo cambió mientras lo revisaba. Se actualizó la lista; intente de nuevo.',
  not_found: 'La estación o el vuelo demo ya no existe. Se actualizó la lista.',
  forbidden: 'Solo el superadministrador dispara vuelos demo.',
});

/** A command, always with the key its holder repeats: after a 5xx or without an answer its result is not confirmed (10-dic). */
const unconfirmed = error => unconfirmedWrite(error, KEYED_WRITE_UNCONFIRMED_USTED, { register: 'usted' });

/**
 * The message of a failed demo flight call, from its code; never the server title. Without a status (no answer, a
 * network failure) a read asks to check the connection; «Disparar», «Cancelar» and «Terminar» say that their result is
 * not confirmed, after a 5xx too: the intent keeps its key for the retry.
 */
export function demoFlightMessage(error) {
  return problemMessage(error, DEMO_FLIGHT_MESSAGES, { forbidden: DEMO_FLIGHT_MESSAGES.forbidden,
    fallback: 'No se pudo completar la acción. Revise la conexión e intente de nuevo.', ...unconfirmed(error) });
}

/**
 * Spanish explanation of each Problem Details code of «Cargar posiciones de Punta Cana» (ADR-0041): the codes it shares
 * with the demo flights, and its own words for the station, a stand OCC created meanwhile (`version_conflict`) and the
 * superadministrator's refusal. The server title is never shown.
 */
export const DEMO_STATION_MESSAGES = Object.freeze({
  demo_flights_unavailable: DEMO_FLIGHT_MESSAGES.demo_flights_unavailable,
  demo_station_unsupported: DEMO_FLIGHT_MESSAGES.demo_station_unsupported,
  station_unavailable: 'La estación ya no está activa. Se actualizaron los datos.',
  not_found: 'La estación ya no existe. Se actualizaron los datos.',
  version_conflict: 'Las posiciones de la estación cambiaron mientras se cargaban. Se actualizaron los datos; intente de nuevo.',
  forbidden: 'Solo el superadministrador carga las posiciones de Punta Cana.',
});

/** The message of a failed «Cargar posiciones», from its code; never the server title. */
export function demoStationMessage(error) {
  return problemMessage(error, DEMO_STATION_MESSAGES, { forbidden: DEMO_STATION_MESSAGES.forbidden,
    fallback: 'No se pudo completar la acción. Revise la conexión e intente de nuevo.', ...unconfirmed(error) });
}

/** A request the server would refuse is explained as invalid data (400 with its code), never as a network failure. */
function validated(normalize, input) {
  try { normalize(input); } catch {
    throw Object.assign(new Error('invalid_demo_flight'), { status: 400, code: 'invalid_demo_flight' });
  }
}

async function guarded(request) {
  try { return await request(); } catch (error) {
    if (error?.status === 401) handleUnauthorizedResponse({ status: 401 });
    throw error;
  }
}

const sent = request => asWrite(() => guarded(request));

/**
 * What «Disparar vuelo demo» offers at a station (without one, the server's: Punta Cana, else the first by code), with
 * `enabled`, the server time and the station against the Punta Cana catalogue (`layout`). Superadministrator only.
 * With `window` (`{ aircraftTypeId, minutesToOnBlock, groundMinutes }`, the form's values) each stand comes evaluated
 * for that visit; without it, for the form's defaults. A window outside the form's ranges is refused before it is
 * sent, as invalid data (400 with its code).
 */
export const loadDemoFlightOptions = async (stationId, { signal, window } = {}) => {
  const query = window ? { stationId: stationId ?? null, ...window } : stationId ?? null;
  validated(normalizedDemoFlightOptionsQuery, query);
  return guarded(() => client().getDemoFlightOptions(query, { signal, cache: 'no-store' }));
};

/** The demo flights of the last 24 hours at a station, newest first, with the server time their countdowns use. */
export const listDemoFlights = (stationId, { signal } = {}) =>
  guarded(() => client().listDemoFlights(stationId ?? null, { signal, cache: 'no-store' }));

/**
 * «Disparar vuelo demo» with the intent's Idempotency-Key. The request is checked first (2 to 30 minutes to the stand,
 * 20 to 240 on the ground, a stand only with `Specific`: «Al azar» lets the server draw one): a refusal never reaches
 * the server.
 */
export const createDemoFlight = async (input, idempotencyKey) => {
  validated(normalizedDemoFlightCreate, input);
  return sent(() => client().createDemoFlight(input, idempotencyKey));
};

/** «Cancelar vuelo» (`Cancel`, before touchdown) or «Terminar demo» (`Finish`, after it), with the intent's key. */
export const cancelDemoFlight = (demoFlightId, intent, idempotencyKey) =>
  sent(() => client().cancelDemoFlight(demoFlightId, intent, idempotencyKey));

/**
 * «Cargar posiciones de Punta Cana» with the intent's key: the station gets the catalogue's terminals and stands it
 * lacks, and the answer is its state afterwards (the same `layout` the options carry), also when the key replays it.
 */
export const prepareDemoStation = (stationId, idempotencyKey) =>
  sent(() => client().prepareDemoStation(stationId, idempotencyKey));
