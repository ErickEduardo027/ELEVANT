import {
  AIRCRAFT_TYPE_MTOW_MAX_KG, AIRCRAFT_TYPE_MTOW_MIN_KG, normalizedAircraftTypeCreate, normalizedAircraftTypeUpdate, normalizedStandCreate, normalizedStandUpdate,
  normalizedStandRequiredPermits, normalizedStandRequiredPermitsBatch, normalizedTerminalCreate, normalizedTerminalUpdate,
} from '@elevant/api-client';
import { createPrivateWebApiClient } from '../config/elevantApiClient';
import { handleUnauthorizedResponse, readSession } from '../features/auth/authService';
import { asWrite, KEYED_WRITE_UNCONFIRMED, unconfirmedWrite } from './failedWrites';
import { problemMessage } from './problemMessages';

function client() {
  return createPrivateWebApiClient({ getAccessToken: () => readSession()?.token });
}

/** Largest aircraft a stand admits and the size of an aircraft type; empty means any size or unknown. */
export const AIRCRAFT_SIZES = Object.freeze({ Narrowbody: 'Fuselaje estrecho', Widebody: 'Fuselaje ancho' });

/**
 * Spanish explanation of each Problem Details code of OCC master data (phase 2, block C, 2-A). The server title is
 * never shown; a code this map does not list falls back to the shared messages by status.
 */
export const MASTER_DATA_MESSAGES = Object.freeze({
  forbidden: 'Tu acceso no permite gestionar los datos maestros de esta estación.',
  not_found: 'El registro ya no existe o no está en tu estación. Se actualizó la lista.',
  invalid_master_data: 'Revisa los datos e intenta de nuevo.',
  invalid_terminal: 'El código de la terminal lleva de 1 a 16 letras, números o guiones, y el nombre de 2 a 120 caracteres.',
  invalid_stand: 'El código de la posición lleva de 1 a 24 letras, números o guiones; elige una terminal de la estación.',
  // Hallazgo 3 (15-dic): the MTOW the tablet offers the ramp agent.
  invalid_aircraft_type_mtow: 'El MTOW va en kg, sin decimales, de 5 000 a 600 000 (por ejemplo 79016 para un B738); vacío, el tipo queda sin MTOW.',
  invalid_aircraft_type: 'El tipo de avión necesita el designador OACI de 4 caracteres (por ejemplo B738), el fabricante y el modelo; el código IATA, si lo tiene, es de 3.',
  terminal_code_taken: 'Ya existe una terminal con ese código en la estación.',
  stand_code_taken: 'Ya existe una posición con ese código en la estación.',
  aircraft_type_code_taken: 'Ya existe un tipo de avión con ese designador OACI.',
  terminal_code_locked: 'La terminal ya tiene turnos, coberturas o posiciones usadas: su código no cambia.',
  stand_code_locked: 'La posición ya tiene vuelos o coberturas: su código y su terminal no cambian.',
  terminal_in_use: 'La terminal tiene posiciones activas, coberturas abiertas o turnos programados: desactívalos antes.',
  stand_in_use: 'La posición tiene vuelos sin terminar o coberturas abiertas: no se puede desactivar.',
  aircraft_type_in_use: 'Hay vuelos sin terminar con ese tipo de avión: no se puede desactivar.',
  terminal_inactive: 'La terminal está desactivada: reactívala antes de crear o reactivar sus posiciones.',
  version_conflict: 'El registro cambió mientras lo editabas. Se actualizó la lista; revisa e intenta de nuevo.',
  // ADR-0045: the permits a stand requires.
  invalid_required_permits: 'Elige hasta 10 carnets activos de «Gestión Humana › Configuración» y al menos una posición.',
});

/**
 * The message of a failed master-data call, from its code; never the server title. Without a status (no answer, a
 * network failure) a read asks to check the connection; a command says that its result is not confirmed, after a 5xx too
 * (10-dic): the intent keeps its key for the retry.
 */
export function masterDataMessage(error) {
  return problemMessage(error, MASTER_DATA_MESSAGES, { register: 'tu', forbidden: MASTER_DATA_MESSAGES.forbidden,
    fallback: 'No fue posible completar la acción. Revisa la conexión e intenta de nuevo.',
    ...unconfirmedWrite(error, KEYED_WRITE_UNCONFIRMED) });
}

/**
 * Checks the input with the shared client's rules before sending it, so a value the server would refuse is explained
 * as invalid data (400 with the server's code) and never confused with a network failure.
 */
function validated(normalize, input, code) {
  try { normalize(input); } catch {
    throw Object.assign(new Error(code), { status: 400, code });
  }
}

async function guarded(request) {
  try { return await request(); } catch (error) {
    if (error?.status === 401) handleUnauthorizedResponse({ status: 401 });
    throw error;
  }
}

/** A command, always with its key: the result of a failed one is not confirmed (masterDataMessage, 10-dic). */
const sent = request => asWrite(() => guarded(request));

/**
 * Terminals, stands and aircraft types of the station, active or not (`operations.master_data.read`). With
 * `includeMtow` each type that has one carries its MTOW (`mtowKg`, hallazgo 3).
 */
export const loadOccMasterData = (stationId, { signal, includeMtow = false } = {}) =>
  guarded(() => client().getOccMasterData(stationId, includeMtow ? { signal, includeMtow: true } : { signal }));

/** The MTOW OCC typed: '' clears it (null); otherwise whole kg in ELEVANT's range, or NaN when it is not. */
export function parsedAircraftTypeMtow(text) {
  const value = String(text ?? '').replace(/[\s.,]/g, '');
  if (!value) return null;
  if (!/^\d{1,7}$/.test(value)) return Number.NaN;
  const kg = Number(value);
  return kg >= AIRCRAFT_TYPE_MTOW_MIN_KG && kg <= AIRCRAFT_TYPE_MTOW_MAX_KG ? kg : Number.NaN;
}

/** An MTOW that is no number of kg in range is its own error, named so, before the rest of the type is checked. */
function checkedMtow(input) {
  const mtow = input?.mtowKg;
  if (mtow === undefined || mtow === null) return;
  if (!Number.isSafeInteger(mtow) || mtow < AIRCRAFT_TYPE_MTOW_MIN_KG || mtow > AIRCRAFT_TYPE_MTOW_MAX_KG)
    throw Object.assign(new Error('invalid_aircraft_type_mtow'), { status: 400, code: 'invalid_aircraft_type_mtow' });
}

export const createOccTerminal = async (input, idempotencyKey) => {
  validated(normalizedTerminalCreate, input, 'invalid_terminal');
  return sent(() => client().createOccTerminal(input, idempotencyKey));
};

export const updateOccTerminal = async (terminalId, input, idempotencyKey) => {
  validated(normalizedTerminalUpdate, input, 'invalid_terminal');
  return sent(() => client().updateOccTerminal(terminalId, input, idempotencyKey));
};

export const createOccStand = async (input, idempotencyKey) => {
  validated(normalizedStandCreate, input, 'invalid_stand');
  return sent(() => client().createOccStand(input, idempotencyKey));
};

export const updateOccStand = async (standId, input, idempotencyKey) => {
  validated(normalizedStandUpdate, input, 'invalid_stand');
  return sent(() => client().updateOccStand(standId, input, idempotencyKey));
};

export const createOccAircraftType = async (input, idempotencyKey) => {
  checkedMtow(input);
  validated(normalizedAircraftTypeCreate, input, 'invalid_aircraft_type');
  return sent(() => client().createOccAircraftType(input, idempotencyKey));
};

export const updateOccAircraftType = async (aircraftTypeId, input, idempotencyKey) => {
  checkedMtow(input);
  validated(normalizedAircraftTypeUpdate, input, 'invalid_aircraft_type');
  return sent(() => client().updateOccAircraftType(aircraftTypeId, input, idempotencyKey));
};

/** The exact permits a stand requires (ADR-0045), with the stand's version on screen. */
export const setOccStandRequiredPermits = async (standId, input, idempotencyKey) => {
  validated(normalizedStandRequiredPermits, input, 'invalid_required_permits');
  return sent(() => client().setOccStandRequiredPermits(standId, input, idempotencyKey));
};

/** «Aplicar a varias posiciones» (ADR-0045): every chosen stand requires exactly these permits afterwards. */
export const applyOccStandRequiredPermits = async (input, idempotencyKey) => {
  validated(normalizedStandRequiredPermitsBatch, input, 'invalid_required_permits');
  return sent(() => client().applyOccStandRequiredPermits(input, idempotencyKey));
};
