/**
 * Spanish messages for failed API calls, built from the Problem Details `code` and the HTTP status.
 * The server title and any exception text are never shown: a screen passes the messages of its
 * area and this module resolves them in a fixed order.
 *
 * AVIAM Web addresses its users as tú (D-N36). The screens already converted ask for `register: 'tu'`; the
 * others keep the default, usted, until their module is converted.
 *
 * 10 de diciembre de 2026: only a call that got no answer (a network failure, no status) asks to check the
 * connection. A 5xx says the server failed and that it is not the connection, with the reference support looks up
 * (the Problem Details `traceId`) when it came; a 429 asks to wait, and any other refusal says the server did not
 * accept the request. None of them is the screen's `fallback` any more. The screens that can be read in English (the OCC
 * space) ask for the shared messages with `language: 'en'`.
 */

export const SESSION_EXPIRED_MESSAGE = 'La sesión expiró. Vuelva a iniciar sesión.';
export const FORBIDDEN_MESSAGE = 'No tiene permiso para esta acción.';
/** Only for a call that got no answer: a network failure or an error without an HTTP status. */
export const DEFAULT_FALLBACK_MESSAGE = 'No se pudo completar la acción. Revise la conexión e intente de nuevo.';

const STATUS_MESSAGES = {
  404: 'El registro ya no existe.',
  409: 'El registro cambió; actualice e intente de nuevo.',
  // The version on screen no longer matches the server's (If-Match).
  412: 'El registro cambió; actualice e intente de nuevo.',
  400: 'Revise los datos e intente de nuevo.',
  422: 'Revise los datos e intente de nuevo.',
  428: 'Actualice el registro antes de guardar los cambios.',
  429: 'Hubo demasiadas solicitudes seguidas. Espere un momento e intente de nuevo.',
};

/** Codes every command module shares (stale version, reused key, missing reason…). */
export const COMMON_PROBLEM_MESSAGES = Object.freeze({
  version_conflict: 'El registro cambió mientras lo revisaba; actualice e intente de nuevo.',
  idempotency_conflict: 'Ese envío ya se usó con otros datos; actualice e intente de nuevo.',
  idempotency_key_required: 'No se pudo identificar el envío; intente de nuevo.',
  expected_version_required: 'Actualice el registro antes de guardar los cambios.',
  reason_required: 'Indique el motivo (entre 5 y 1000 caracteres).',
  not_found: 'El registro ya no existe.',
});

/** « con la referencia X» when the server sent a reference support can look up. */
const withReference = reference => (reference ? ` con la referencia ${reference}` : '');
const withEnglishReference = reference => (reference ? ` with the reference ${reference}` : '');

/** The shared messages, addressed as usted (the default) or as tú (D-N36), and in English. */
const SHARED_MESSAGES = Object.freeze({
  usted: Object.freeze({
    sessionExpired: SESSION_EXPIRED_MESSAGE, forbidden: FORBIDDEN_MESSAGE, fallback: DEFAULT_FALLBACK_MESSAGE,
    status: STATUS_MESSAGES, common: COMMON_PROBLEM_MESSAGES,
    serverError: reference => 'Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte'
      + `${withReference(reference)}.`,
    rejected: reference => 'El servidor no aceptó la solicitud. Actualice la página e intente de nuevo; si sigue, avise a '
      + `soporte${withReference(reference)}.`,
  }),
  tu: Object.freeze({
    sessionExpired: 'La sesión expiró. Vuelve a iniciar sesión.',
    forbidden: 'No tienes permiso para esta acción.',
    fallback: 'No se pudo completar la acción. Revisa la conexión e intenta de nuevo.',
    status: Object.freeze({
      404: 'El registro ya no existe.',
      409: 'El registro cambió; actualiza e intenta de nuevo.',
      412: 'El registro cambió; actualiza e intenta de nuevo.',
      400: 'Revisa los datos e intenta de nuevo.',
      422: 'Revisa los datos e intenta de nuevo.',
      428: 'Actualiza el registro antes de guardar los cambios.',
      429: 'Hubo demasiadas solicitudes seguidas. Espera un momento e intenta de nuevo.',
    }),
    common: Object.freeze({
      version_conflict: 'El registro cambió mientras lo revisabas; actualiza e intenta de nuevo.',
      idempotency_conflict: 'Ese envío ya se usó con otros datos; actualiza e intenta de nuevo.',
      idempotency_key_required: 'No se pudo identificar el envío; intenta de nuevo.',
      expected_version_required: 'Actualiza el registro antes de guardar los cambios.',
      reason_required: 'Indica el motivo (entre 5 y 1000 caracteres).',
      not_found: 'El registro ya no existe.',
    }),
    serverError: reference => 'Falló el servidor; no es tu conexión. Intenta de nuevo y, si sigue, avisa a soporte'
      + `${withReference(reference)}.`,
    rejected: reference => 'El servidor no aceptó la solicitud. Actualiza la página e intenta de nuevo; si sigue, avisa a '
      + `soporte${withReference(reference)}.`,
  }),
  en: Object.freeze({
    sessionExpired: 'Your session expired. Sign in again.',
    forbidden: 'You are not allowed to do this.',
    fallback: 'The action could not be completed. Check the connection and try again.',
    status: Object.freeze({
      404: 'The record no longer exists.',
      409: 'The record changed; refresh and try again.',
      412: 'The record changed; refresh and try again.',
      400: 'Check the data and try again.',
      422: 'Check the data and try again.',
      428: 'Refresh the record before saving the changes.',
      429: 'There were too many requests in a row. Wait a moment and try again.',
    }),
    common: Object.freeze({
      version_conflict: 'The record changed while you were reviewing it; refresh and try again.',
      idempotency_conflict: 'That submission was already used with other data; refresh and try again.',
      idempotency_key_required: 'The submission could not be identified; try again.',
      expected_version_required: 'Refresh the record before saving the changes.',
      reason_required: 'Enter the reason (5 to 1000 characters).',
      not_found: 'The record no longer exists.',
    }),
    serverError: reference => 'The server failed; it is not your connection. Try again and, if it persists, tell support'
      + `${withEnglishReference(reference)}.`,
    rejected: reference => 'The server did not accept the request. Refresh the page and try again; if it persists, tell '
      + `support${withEnglishReference(reference)}.`,
  }),
});

/** English has one register; in Spanish, any other than 'tu' keeps usted. */
const sharedMessages = (register, language) => {
  if (language === 'en') return SHARED_MESSAGES.en;
  return register === 'tu' ? SHARED_MESSAGES.tu : SHARED_MESSAGES.usted;
};

/**
 * The `serverError` of problemMessage for a write: after a 5xx nobody knows whether it was saved, so the message keeps
 * what the screen says about it (`outcome`, usually its `fallback`: what could not be confirmed and how to go on) between
 * «it is not your connection» and the support line. Without it a 5xx only asks to try again.
 *
 * @param {string} outcome complete sentences, in the register (and the language) of the screen.
 * @param {{ register?: 'usted' | 'tu', language?: 'es' | 'en' }} [options]
 * @returns {(reference: string | null) => string}
 */
export const uncertainServerError = (outcome, { register = 'usted', language = 'es' } = {}) => reference => {
  if (language === 'en')
    return `The server failed; it is not your connection. ${outcome} If it persists, tell support${withEnglishReference(reference)}.`;
  return register === 'tu'
    ? `Falló el servidor; no es tu conexión. ${outcome} Si sigue, avisa a soporte${withReference(reference)}.`
    : `Falló el servidor; no es su conexión. ${outcome} Si sigue, avise a soporte${withReference(reference)}.`;
};

const own = (messages, code) => typeof code === 'string' && Object.prototype.hasOwnProperty.call(messages, code);

// What ASP.NET Core writes as traceId (W3C «00-…-01», «|abc.1.» or «0HN…:00000001»); anything else is never shown.
const SAFE_REFERENCE = /^[\w.:|-]{1,128}$/;

/**
 * The reference support looks up for a failed call: the `traceId` of its Problem Details, only when it looks like
 * one; `null` otherwise.
 *
 * @param {unknown} error
 * @returns {string | null}
 */
export function problemReference(error) {
  const traceId = error?.traceId;
  return typeof traceId === 'string' && SAFE_REFERENCE.test(traceId) ? traceId : null;
}

/**
 * Message for `error`, in this order: an expired session (401); the code in the area's messages,
 * then in the shared ones; permission (403); missing record (404); conflict or stale version (409, 412);
 * invalid data (400, 422); missing version (428); too many requests (429); a server failure (5xx, with
 * the reference when it came); any other refusal (4xx); and only then `fallback`, for a call that got
 * no answer (network failure, no status, 408). `register: 'tu'` writes the shared messages as tú and `language: 'en'`
 * in English; the area's messages are its own. `serverError` replaces the 5xx message: a text, or a function that
 * receives the reference (or `null`), for the screens with their own texts (es/en) and for the writes that must say
 * their result is uncertain (`uncertainServerError`).
 *
 * @param {unknown} error ElevantApiError or the error of a private-web adapter (`status`, `code`, `traceId`).
 * @param {Record<string, string>} [codeMessages]
 * @param {{ fallback?: string, forbidden?: string, register?: 'usted' | 'tu', language?: 'es' | 'en',
 *   serverError?: string | ((reference: string | null) => string) }} [options]
 * @returns {string}
 */
export function problemMessage(error, codeMessages = {}, { register = 'usted', language = 'es',
  fallback = sharedMessages(register, language).fallback, forbidden = sharedMessages(register, language).forbidden,
  serverError = sharedMessages(register, language).serverError } = {}) {
  const shared = sharedMessages(register, language);
  const status = typeof error?.status === 'number' ? error.status : undefined;
  const code = typeof error?.code === 'string' ? error.code : undefined;
  if (status === 401) return shared.sessionExpired;
  if (own(codeMessages, code)) return codeMessages[code];
  if (own(shared.common, code)) return shared.common[code];
  if (status === 403) return forbidden;
  if (status !== undefined && own(shared.status, String(status))) return shared.status[status];
  if (status >= 500 && status < 600)
    return typeof serverError === 'function' ? serverError(problemReference(error)) : serverError;
  // A 408 is the server tired of waiting for the request: the connection, like no answer at all.
  if (status >= 400 && status < 500 && status !== 408) return shared.rejected(problemReference(error));
  return fallback;
}

/** The server failed (5xx): the call got an answer, so it is not the connection. */
export const isServerFailure = error => typeof error?.status === 'number' && error.status >= 500 && error.status < 600;

/** The server refused the caller (403): the view shows its unauthorized state, not an error. */
export const isForbidden = error => error?.status === 403;

/** The record changed or is in another state (409): the view re-reads before a new attempt. */
export const isConflict = error => error?.status === 409;
