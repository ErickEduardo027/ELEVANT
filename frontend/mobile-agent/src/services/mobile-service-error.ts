import { ElevantApiError } from '@elevant/api-client';
import {
  isMobileAgentNetworkError,
} from '../config/elevant-api';
import { MobileSessionStorageError } from '../storage/mobile-session';

export type MobileServiceErrorCode =
  | 'authentication_failed'
  | 'unauthenticated'
  | 'forbidden'
  | 'session_expired'
  | 'network_unavailable'
  | 'request_timeout'
  | 'not_found'
  | 'conflict'
  | 'device_conflict'
  | 'device_in_use'
  | 'device_revoked'
  | 'malformed_response'
  | 'request_failed'
  | 'storage_unavailable'
  | 'cancelled'
  | 'password_change_required'
  | 'password_policy_rejected'
  | 'current_password_invalid'
  | 'rate_limited';

const messages: Record<MobileServiceErrorCode, string> = {
  authentication_failed: 'Las credenciales no son válidas.',
  unauthenticated: 'Inicia sesión para continuar.',
  forbidden: 'La cuenta no tiene acceso a Mobile Agent.',
  session_expired: 'La sesión expiró. Inicia sesión nuevamente.',
  network_unavailable: 'No fue posible conectar con ELEVANT.',
  request_timeout: 'ELEVANT tardó demasiado en responder.',
  not_found: 'La operación ya no está disponible.',
  conflict: 'La operación cambió y debe actualizarse.',
  device_conflict: 'El registro seguro del dispositivo entró en conflicto.',
  device_in_use: 'Otro agente usa esta tablet en una operación en curso.',
  device_revoked: 'OCC revocó esta tablet.',
  malformed_response: 'ELEVANT devolvió una respuesta no compatible.',
  request_failed: 'No fue posible completar la solicitud.',
  storage_unavailable: 'No fue posible acceder al almacenamiento seguro.',
  cancelled: 'La solicitud fue cancelada.',
  password_change_required: 'Debes cambiar la contraseña temporal antes de entrar.',
  password_policy_rejected:
    'La nueva contraseña no cumple la política: mínimo 14 caracteres, mayúscula, minúscula, número y símbolo.',
  current_password_invalid:
    'La contraseña temporal no es válida. Revísala o pide a Gestión Humana una nueva.',
  rate_limited: 'Demasiados intentos. Espera un minuto antes de reintentar.',
};

/**
 * The Problem Details codes the tablet explains in Spanish (phase 3, block B). The server's title is never shown; a
 * code this version does not know keeps the message of its status, as the deployed APK does.
 */
const problemMessages: ReadonlyMap<string, string> = new Map([
  // 3-N04: the airline's contract stopped being in force before the operation started.
  ['contract_not_in_force',
    'El contrato de la aerolínea no está vigente. No inicies la operación y avisa a OCC.'],
  // Phase 3 block C: the tablet's evidence and its times (3-I, 3-N25, 3-N09).
  ['time_outside_operation_window',
    'La hora queda fuera de la ventana de la operación. Revísala y corrígela.'],
  ['milestone_out_of_order', 'Bloqueo debe ser anterior al Push-back.'],
  ['service_time_out_of_order',
    'La hora del servicio es anterior a su último cambio registrado. Revisa la hora y vuelve a registrarlo.'],
  ['ramp_operation_state_conflict',
    'La operación ya no admite este registro: está entregada, aprobada o en otro estado.'],
  ['invalid_ramp_command', 'ELEVANT no aceptó el registro. Revisa los datos e inténtalo de nuevo.'],
  ['idempotency_conflict', 'Este registro ya se envió con otros datos. Revísalo en Sincronización.'],
  // 3-N06: the tablet's own reasons not to hand the operation off to OCC yet.
  ['pending_queue', 'Faltan registros por enviar a ELEVANT. Abre Sincronización y espera a que se envíen.'],
  ['service_order_unsigned', 'Falta firmar la Orden de Servicio (aerolínea y AVIAM) sobre su contenido actual.'],
  // N1: the checklist and the incident reports, which the close now lists and checks too.
  ['checklist_not_submitted', 'Falta enviar el checklist a ELEVANT: ábrelo, complétalo y envíalo antes de entregar.'],
  ['pending_incidents',
    'Hay incidencias de esta operación que no llegaron a ELEVANT: ábrelas en Incidencias antes de entregar.'],
  // 3-N06: a walk-around photo that does not reach ELEVANT never holds the hand-off without a way out.
  ['walkaround_photo_unavailable',
    'ELEVANT no pudo guardar la foto; la tablet la reintenta sola. Para entregar la operación sin ella, descártala.'],
  ['walkaround_photo_unreadable',
    'No se pudo leer la foto guardada en la tablet. Descártala: el daño queda marcado sin foto.'],
  ['damage_mark_refused',
    'ELEVANT rechazó la marca de este daño: descarta la foto y, si hace falta, vuelve a marcar el daño con su foto.'],
  // 3-N24: Finance confirmed the charter's prepayment; a new service needs a new quotation first.
  ['charter_prepayment_confirmed',
    'El prepago del charter ya está confirmado: pide a Finanzas una nueva cotización para agregar servicios.'],
]);

/** Whether the message of this failure names its cause from a Problem Details code (not only its status). */
export function explainsProblem(error: MobileServiceError) {
  return error.problemCode !== undefined && problemMessages.has(error.problemCode);
}

type MobileServiceErrorOptions = Readonly<{
  status?: number;
  traceId?: string;
  retryable?: boolean;
  problemCode?: string;
  reasons?: readonly string[];
}>;

/** What a refusal names in `reasons` (the fields of the flight data, hallazgo 3): snake_case codes, at most 16. */
function safeReasons(value: readonly string[] | undefined) {
  return (value ?? []).filter(reason => safeProblemCode(reason) !== undefined).slice(0, 16);
}

/** A Problem Details code as the API sends it (snake_case), or undefined. */
function safeProblemCode(value: string | undefined) {
  return typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value)
    ? value
    : undefined;
}

function messageFor(code: MobileServiceErrorCode, problemCode: string | undefined) {
  return (problemCode === undefined ? undefined : problemMessages.get(problemCode)) ?? messages[code];
}

function safeTraceId(value: string | undefined) {
  if (typeof value !== 'string') return undefined;
  const sanitized = value
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .trim()
    .slice(0, 128);
  return sanitized || undefined;
}

export class MobileServiceError extends Error {
  readonly code: MobileServiceErrorCode;
  readonly status: number | undefined;
  readonly traceId: string | undefined;
  readonly retryable: boolean;
  /**
   * The Problem Details code the API sent (`contract_not_in_force`, 3-N04), so a screen explains the cause; `code`
   * stays the kind of failure every screen already handles.
   */
  readonly problemCode: string | undefined;
  /**
   * What the refusal names besides its code, such as the fields of the flight data ELEVANT refused
   * (`mtow_out_of_range`…, hallazgo 3 del 15 de diciembre de 2026); empty when it names nothing.
   */
  readonly reasons: readonly string[];

  constructor(
    code: MobileServiceErrorCode,
    options: MobileServiceErrorOptions = {},
  ) {
    super(messageFor(code, safeProblemCode(options.problemCode)));
    this.name = 'MobileServiceError';
    this.code = code;
    this.status = Number.isInteger(options.status) ? options.status : undefined;
    this.traceId = safeTraceId(options.traceId);
    this.problemCode = safeProblemCode(options.problemCode);
    this.reasons = safeReasons(options.reasons);
    this.retryable =
      options.retryable ??
      [
        'network_unavailable',
        'request_timeout',
        'request_failed',
        'storage_unavailable',
      ].includes(code);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

function isAbortError(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'AbortError'
  );
}

/**
 * `login` is the sign-in (createSession and what follows it); `password_change` is the unauthenticated change of a
 * temporary password, whose 400/401/429 name the cause instead of a generic failure.
 */
export type MobileServiceErrorContext = 'login' | 'authenticated' | 'password_change';

export function asMobileServiceError(
  error: unknown,
  context: MobileServiceErrorContext = 'authenticated',
) {
  if (error instanceof MobileServiceError) return error;
  if (isAbortError(error)) return new MobileServiceError('cancelled');
  if (isMobileAgentNetworkError(error)) {
    return new MobileServiceError(
      error.reason === 'timeout' ? 'request_timeout' : 'network_unavailable',
    );
  }
  if (error instanceof MobileSessionStorageError) {
    return new MobileServiceError('storage_unavailable');
  }
  if (error instanceof ElevantApiError) {
    if (error.kind === 'malformed-response') {
      return new MobileServiceError('malformed_response', {
        status: error.status,
        traceId: error.traceId,
      });
    }
    // 2-N02: the server names why the tablet cannot be used by this account.
    if (error.code === 'device_in_use_by_active_agent') {
      return new MobileServiceError('device_in_use', {
        status: error.status,
        traceId: error.traceId,
        retryable: false,
      });
    }
    if (error.code === 'device_revoked') {
      return new MobileServiceError('device_revoked', {
        status: error.status,
        traceId: error.traceId,
        retryable: false,
      });
    }
    // An account created with a temporary password must replace it before its first session (Gestión Humana).
    if (error.status === 409 && error.code === 'password_change_required') {
      return new MobileServiceError('password_change_required', {
        status: error.status,
        traceId: error.traceId,
        retryable: false,
        problemCode: error.code,
      });
    }
    if (context === 'password_change' && (error.status === 400 || error.status === 401)) {
      return new MobileServiceError(
        error.status === 400 ? 'password_policy_rejected' : 'current_password_invalid',
        { status: error.status, traceId: error.traceId, retryable: false },
      );
    }
    // Sign-in and the password change share the API's session-creation rate limit.
    if (context !== 'authenticated' && error.status === 429) {
      return new MobileServiceError('rate_limited', {
        status: error.status,
        traceId: error.traceId,
        retryable: true,
      });
    }
    if (error.status === 401) {
      return new MobileServiceError(
        context === 'login' ? 'authentication_failed' : 'unauthenticated',
        { status: error.status, traceId: error.traceId },
      );
    }
    if (error.status === 403) {
      return new MobileServiceError('forbidden', {
        status: error.status,
        traceId: error.traceId,
      });
    }
    // 3-N04: the Problem Details code travels with the failure, so a screen names the cause (the contract that is no
    // longer in force) while every screen keeps reacting to the kind of failure it already knows.
    if (error.status === 404) {
      return new MobileServiceError('not_found', {
        status: error.status,
        traceId: error.traceId,
        problemCode: error.code,
      });
    }
    if (error.status === 409) {
      return new MobileServiceError('conflict', {
        status: error.status,
        traceId: error.traceId,
        problemCode: error.code,
        reasons: error.reasons,
      });
    }

    return new MobileServiceError('request_failed', {
      status: error.status,
      traceId: error.traceId,
      retryable: error.status >= 500 || error.status === 429,
      problemCode: error.code,
      reasons: error.reasons,
    });
  }

  return new MobileServiceError('request_failed');
}
