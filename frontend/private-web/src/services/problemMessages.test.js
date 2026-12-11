import { describe, expect, it } from 'vitest';
import {
  problemMessage, problemReference, isConflict, isForbidden, isServerFailure, uncertainServerError,
} from './problemMessages';
import {
  COMMERCIAL_REQUEST_MESSAGES, airlinePermitMessage, commercialGovernanceMessage, commercialRequestMessage,
  contractDocumentMessage, contractLifecycleMessage, contractValidityMessage, provisioningMessage,
} from './commercialProblems';
import { createCommandKeyHolder } from './commandKeys';
import { representativeDomainCheck } from '../features/contracts/requests/representativeDomain';
import { countryName, documentLabel, requestStatusLabel } from '../features/contracts/requests/requestLabels';

const failure = (status, code, title = 'Commercial record changed or conflicts with another airline.') =>
  Object.assign(new Error(title), { status, code, title });

describe('problemMessage', () => {
  it('resolves session, area code, shared code, status and fallback in that order', () => {
    expect(problemMessage(failure(401, 'version_conflict'))).toBe('La sesión expiró. Vuelva a iniciar sesión.');
    expect(problemMessage(failure(409, 'custom'), { custom: 'Mensaje del área.' })).toBe('Mensaje del área.');
    expect(problemMessage(failure(409, 'version_conflict'))).toMatch(/^El registro cambió/);
    expect(problemMessage(failure(403))).toBe('No tiene permiso para esta acción.');
    expect(problemMessage(failure(403), {}, { forbidden: 'Sin acceso a solicitudes.' })).toBe('Sin acceso a solicitudes.');
    expect(problemMessage(failure(404))).toBe('El registro ya no existe.');
    expect(problemMessage(failure(409))).toBe('El registro cambió; actualice e intente de nuevo.');
    expect(problemMessage(failure(400))).toBe('Revise los datos e intente de nuevo.');
    expect(problemMessage(new TypeError('Failed to fetch'), {}, { fallback: 'Sin conexión.' })).toBe('Sin conexión.');
    expect(problemMessage(new TypeError('Failed to fetch'))).toBe('No se pudo completar la acción. Revise la conexión e intente de nuevo.');
    expect(problemMessage(failure(500))).toBe('Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte.');
  });

  it('never returns the server title or the exception text', () => {
    for (const error of [failure(409), failure(400, 'unknown_code'), failure(502), { message: 'Raw exception' }])
      expect(problemMessage(error)).not.toMatch(/Commercial record|Raw exception/);
    expect(problemMessage(failure(409, 'toString'))).toBe('El registro cambió; actualice e intente de nuevo.');
  });

  it('classifies unauthorized and conflicting answers', () => {
    expect(isForbidden({ status: 403 })).toBe(true);
    expect(isForbidden({ status: 401 })).toBe(false);
    expect(isConflict({ status: 409 })).toBe(true);
    expect(isServerFailure({ status: 503 })).toBe(true);
    expect(isServerFailure({ status: 499 })).toBe(false);
    expect(isServerFailure(new TypeError('Failed to fetch'))).toBe(false);
  });

  it('addresses the user as tú when the screen asks for it, and keeps usted by default (D-N36)', () => {
    const tu = { register: 'tu' };
    expect(problemMessage(failure(401, 'version_conflict'), {}, tu)).toBe('La sesión expiró. Vuelve a iniciar sesión.');
    expect(problemMessage(failure(409, 'custom'), { custom: 'Mensaje del área.' }, tu)).toBe('Mensaje del área.');
    expect(problemMessage(failure(409, 'version_conflict'), {}, tu))
      .toBe('El registro cambió mientras lo revisabas; actualiza e intenta de nuevo.');
    expect(problemMessage(failure(409, 'idempotency_conflict'), {}, tu))
      .toBe('Ese envío ya se usó con otros datos; actualiza e intenta de nuevo.');
    expect(problemMessage(failure(400, 'idempotency_key_required'), {}, tu)).toBe('No se pudo identificar el envío; intenta de nuevo.');
    expect(problemMessage(failure(428, 'expected_version_required'), {}, tu)).toBe('Actualiza el registro antes de guardar los cambios.');
    expect(problemMessage(failure(400, 'reason_required'), {}, tu)).toBe('Indica el motivo (entre 5 y 1000 caracteres).');
    expect(problemMessage(failure(404, 'not_found'), {}, tu)).toBe('El registro ya no existe.');
    expect(problemMessage(failure(403), {}, tu)).toBe('No tienes permiso para esta acción.');
    expect(problemMessage(failure(403), {}, { ...tu, forbidden: 'Sin acceso a solicitudes.' })).toBe('Sin acceso a solicitudes.');
    expect(problemMessage(failure(404), {}, tu)).toBe('El registro ya no existe.');
    expect(problemMessage(failure(409), {}, tu)).toBe('El registro cambió; actualiza e intenta de nuevo.');
    expect(problemMessage(failure(400), {}, tu)).toBe('Revisa los datos e intenta de nuevo.');
    expect(problemMessage(failure(500), {}, tu)).toBe('Falló el servidor; no es tu conexión. Intenta de nuevo y, si sigue, avisa a soporte.');
    expect(problemMessage(new TypeError('Failed to fetch'), {}, tu)).toBe('No se pudo completar la acción. Revisa la conexión e intenta de nuevo.');
    expect(problemMessage(new TypeError('Failed to fetch'), {}, { ...tu, fallback: 'Sin conexión.' })).toBe('Sin conexión.');
    expect(problemMessage(failure(409, 'toString'), {}, tu)).toBe('El registro cambió; actualiza e intenta de nuevo.');
    // Without the option, or with any other value, the screens not converted yet keep usted.
    expect(problemMessage(failure(401), {}, { register: 'usted' })).toBe('La sesión expiró. Vuelva a iniciar sesión.');
    expect(problemMessage(failure(403), {}, { register: 'vos' })).toBe('No tiene permiso para esta acción.');
  });
});

describe('problemMessage, a failure of the server is never read as the connection (10-dic)', () => {
  const traced = (status, traceId, code) => Object.assign(failure(status, code), { traceId });
  const trace = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';

  it('says a 5xx without an area code is the server, not the connection, in the screen\'s register', () => {
    for (const status of [500, 502, 503, 504]) {
      expect(problemMessage(failure(status))).toBe('Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte.');
      expect(problemMessage(failure(status), {}, { register: 'tu' }))
        .toBe('Falló el servidor; no es tu conexión. Intenta de nuevo y, si sigue, avisa a soporte.');
    }
    // Even where the screen wrote its own text for a call without an answer.
    expect(problemMessage(failure(500), {}, { fallback: 'No se pudo leer el mapa. Revise la conexión e intente de nuevo.' }))
      .not.toMatch(/conexión e intente/);
    expect(problemMessage(new TypeError('Failed to fetch'), {}, { fallback: 'No se pudo leer el mapa. Revise la conexión e intente de nuevo.' }))
      .toBe('No se pudo leer el mapa. Revise la conexión e intente de nuevo.');
  });

  it('gives support the traceId of the Problem Details when it came, and only when it looks like one', () => {
    expect(problemMessage(traced(500, trace))).toBe('Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a '
      + `soporte con la referencia ${trace}.`);
    expect(problemMessage(traced(503, '0HN7ABCDEF:00000002'), {}, { register: 'tu' })).toBe('Falló el servidor; no es tu conexión. '
      + 'Intenta de nuevo y, si sigue, avisa a soporte con la referencia 0HN7ABCDEF:00000002.');
    expect(problemReference(traced(500, '|4bf92f35.1.'))).toBe('|4bf92f35.1.');
    for (const traceId of ['', 'stack trace: NullReferenceException at Elevant.Api', 'a'.repeat(129), '<b>x</b>', 42, null])
      expect(problemMessage(traced(500, traceId))).toBe('Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte.');
    expect(problemReference(new TypeError('Failed to fetch'))).toBeNull();
  });

  it('keeps the area\'s code first, also on a 5xx, and lets a screen write its own server failure', () => {
    expect(problemMessage(failure(503, 'storage_unavailable'), { storage_unavailable: 'El almacén de fotos no responde.' }))
      .toBe('El almacén de fotos no responde.');
    expect(problemMessage(failure(500), {}, { serverError: 'The server failed.' })).toBe('The server failed.');
    expect(problemMessage(traced(500, trace), {}, { serverError: reference => `Server failed (${reference}).` }))
      .toBe(`Server failed (${trace}).`);
    expect(problemMessage(failure(500), {}, { serverError: reference => `Server failed (${reference}).` })).toBe('Server failed (null).');
    // The server error is only for a 5xx: a call without an answer keeps the fallback.
    expect(problemMessage(new TypeError('offline'), {}, { serverError: 'The server failed.', fallback: 'Offline.' })).toBe('Offline.');
  });

  it('explains every other answer without the connection: stale version, invalid data, too many requests, any refusal', () => {
    expect(problemMessage(failure(412))).toBe('El registro cambió; actualice e intente de nuevo.');
    expect(problemMessage(failure(422))).toBe('Revise los datos e intente de nuevo.');
    expect(problemMessage(failure(428))).toBe('Actualice el registro antes de guardar los cambios.');
    expect(problemMessage(failure(429))).toBe('Hubo demasiadas solicitudes seguidas. Espere un momento e intente de nuevo.');
    expect(problemMessage(failure(429), {}, { register: 'tu' }))
      .toBe('Hubo demasiadas solicitudes seguidas. Espera un momento e intenta de nuevo.');
    expect(problemMessage(failure(412), {}, { register: 'tu' })).toBe('El registro cambió; actualiza e intenta de nuevo.');
    for (const status of [405, 410, 413, 415]) {
      expect(problemMessage(failure(status))).toBe('El servidor no aceptó la solicitud. Actualice la página e intente de nuevo; si '
        + 'sigue, avise a soporte.');
      expect(problemMessage(traced(status, trace), {}, { register: 'tu' })).toBe('El servidor no aceptó la solicitud. Actualiza la '
        + `página e intenta de nuevo; si sigue, avisa a soporte con la referencia ${trace}.`);
    }
    // Only a call that got no answer (or a 408, the server tired of waiting for it) asks to check the connection.
    for (const error of [new TypeError('Failed to fetch'), failure(408), { status: 0 }, { message: 'Raw exception' }, null])
      expect(problemMessage(error)).toBe('No se pudo completar la acción. Revise la conexión e intente de nuevo.');
    for (const status of [400, 404, 409, 412, 422, 428, 429, 405, 500, 503])
      expect(problemMessage(failure(status))).not.toMatch(/conexión e/);
  });

});

describe('commercial messages', () => {
  it('explain the review and governance codes in Spanish', () => {
    expect(commercialRequestMessage(failure(409, 'airline_already_contracted'))).toMatch(/enmienda o una renovación/);
    expect(commercialRequestMessage(failure(409, 'airline_has_portal_account'))).toMatch(/cuentas activas en el portal/);
    expect(commercialRequestMessage(failure(409, 'airline_code_in_use'))).toMatch(/IATA o ICAO/);
    expect(commercialRequestMessage(failure(409, 'representative_unconfirmed'))).toMatch(/confirmación del representante/);
    expect(commercialRequestMessage(failure(400, 'invalid_airline'))).toMatch(/ICAO obligatorio/);
    // Clientes answers email_in_use for any registered email, a portal account included; only provisioning knows
    // that the email is not a portal account.
    expect(commercialGovernanceMessage(failure(409, 'email_in_use')))
      .toBe('Ese correo ya está registrado en ELEVANT. Use otro correo o revise los usuarios existentes.');
    expect(provisioningMessage(failure(409, 'email_in_use'))).toMatch(/no es una cuenta del portal/);
    expect(provisioningMessage(failure(409, 'email_has_account'))).toMatch(/Puede vincularla/);
    expect(provisioningMessage(failure(409, 'version_conflict'))).toMatch(/cambió mientras lo editaba/);
    // 1-N13: whether the existing account can be linked and, if not, why.
    expect(commercialGovernanceMessage(failure(409, 'email_has_account'))).toMatch(/Puede vincularla/);
    expect(commercialGovernanceMessage(failure(409, 'email_in_use_other_airline'))).toMatch(/otra aerolínea/);
    expect(commercialGovernanceMessage(failure(409, 'account_disabled'))).toMatch(/Reactívela desde Clientes/);
    expect(commercialGovernanceMessage(failure(409, 'airline_identity_locked'))).toMatch(/ya opera con AVIAM/);
    expect(commercialGovernanceMessage(failure(400, 'registry_check_required'))).toMatch(/registro público/);
  });

  it('address Contratos as tú and keep usted for Superadministración (D-N36)', () => {
    expect(commercialRequestMessage(failure(409, 'airline_already_contracted')))
      .toBe('La aerolínea ya tiene un contrato vigente o en curso. Amplía los servicios con una enmienda o una renovación de ese contrato.');
    expect(commercialRequestMessage(failure(409, 'version_conflict')))
      .toBe('La solicitud cambió mientras la revisabas. Se actualizó; revisa los datos e intenta de nuevo.');
    expect(commercialRequestMessage(failure(400, 'confirmation_note_required')))
      .toBe('Describe cómo confirmaste al representante (entre 5 y 1000 caracteres).');
    expect(commercialRequestMessage(failure(409, 'airline_not_in_public_registry'))).toBe('La aerolínea no figura en los '
      + 'registros públicos (o figura inactiva o con otros datos). Pide a Superadministración que la verifique a mano con una '
      + 'fuente oficial en Superadministración › Aerolíneas; luego actualiza y aprueba.');
    expect(commercialRequestMessage(failure(401))).toBe('La sesión expiró. Vuelve a iniciar sesión.');
    expect(commercialRequestMessage(failure(403))).toBe('No tienes permiso para esta acción.');
    expect(commercialRequestMessage(new TypeError('offline')))
      .toBe('No se pudo completar la acción. Revisa la conexión e intenta de nuevo.');
    expect(COMMERCIAL_REQUEST_MESSAGES).toMatchObject({
      request_closed: 'La solicitud ya fue decidida o cancelada. Actualiza la bandeja.',
      airline_unverified: 'Verifica la identidad de la aerolínea con una fuente oficial antes de aprobar.',
      representative_unconfirmed: 'Registra la confirmación del representante antes de aprobar.',
      representative_already_confirmed: 'La confirmación del representante ya estaba registrada. Actualiza la solicitud.',
      airline_has_portal_account: 'La aerolínea todavía tiene cuentas activas en el portal. Si su contrato anterior terminó, pide a '
        + 'Superadministración que las desactive (Usuarios › Clientes › Desactivar) y luego aprueba la solicitud; si sigue vigente, amplía '
        + 'los servicios con una enmienda o una renovación.',
      airline_code_in_use: 'El código IATA o ICAO ya pertenece a otra aerolínea que opera con AVIAM. Si es la misma, enmienda o '
        + 'renueva su contrato.',
      airline_profile_conflict: 'Otra ficha verificada ya usa ese código IATA o ICAO. Vincula la solicitud a esa ficha.',
      airline_already_linked: 'La solicitud ya está vinculada a una ficha de aerolínea. Actualiza la solicitud.',
      profile_not_found: 'La ficha elegida ya no existe. Actualiza el listado de aerolíneas.',
      stations_invalid: 'Elige entre 1 y 30 estaciones activas.',
      reason_required: 'Indica el motivo (entre 5 y 1000 caracteres).',
      invalid_commercial_request: 'Revisa los datos de la decisión e intenta de nuevo.',
      invalid_tax_registration: 'Revisa el identificador fiscal: una aerolínea dominicana indica su RNC (9 dígitos con su '
        + 'dígito verificador); otra, su identificador de 3 a 32 caracteres con su país.',
    });
    // The contract screens of Contratos already wrote their codes as tú; their shared fallbacks now say tú too.
    for (const message of [contractLifecycleMessage, contractDocumentMessage, contractValidityMessage, airlinePermitMessage]) {
      expect(message(failure(401))).toBe('La sesión expiró. Vuelve a iniciar sesión.');
      expect(message(failure(409))).toBe('El registro cambió; actualiza e intenta de nuevo.');
    }
    // Superadministración is not converted yet.
    expect(commercialGovernanceMessage(failure(401))).toBe('La sesión expiró. Vuelva a iniciar sesión.');
    expect(provisioningMessage(failure(403))).toBe('No tiene permiso para esta acción.');
  });
});

describe('createCommandKeyHolder', () => {
  it('keeps the key while an uncertain result is retried and renews it after an answer', async () => {
    let next = 0;
    const holder = createCommandKeyHolder(() => `key-${++next}`);
    const keys = [];
    const send = outcome => key => { keys.push(key); if (outcome) return Promise.reject(outcome); return Promise.resolve('ok'); };
    await expect(holder.run('cancel', { id: 1 }, send(new TypeError('offline')))).rejects.toThrow('offline');
    await expect(holder.run('cancel', { id: 1 }, send(Object.assign(new Error(), { status: 503 })))).rejects.toBeDefined();
    await expect(holder.run('cancel', { id: 1 }, send(null))).resolves.toBe('ok');
    await expect(holder.run('cancel', { id: 1 }, send(Object.assign(new Error(), { status: 409 })))).rejects.toBeDefined();
    await holder.run('cancel', { id: 1 }, send(null));
    expect(keys).toEqual(['key-1', 'key-1', 'key-1', 'key-2', 'key-3']);
    // Another body is another intent.
    expect(holder.keyFor('cancel', { id: 1 })).not.toBe(holder.keyFor('cancel', { id: 2 }));
    holder.reset();
  });

  it('resends the command of the first attempt on every retry of the same intent', async () => {
    let next = 0;
    const holder = createCommandKeyHolder(() => `key-${++next}`);
    const sent = [];
    let version = 'v1';
    const send = outcome => (key, command) => {
      sent.push([key, command]);
      return outcome ? Promise.reject(outcome) : Promise.resolve('ok');
    };
    const build = () => ({ expectedVersion: version, body: 'Hola' });
    await expect(holder.run('reply', { id: 1, body: 'Hola' }, send(new TypeError('offline')), build)).rejects.toThrow('offline');
    // The record moved on while the result was uncertain: the retry is still the first command, with its key.
    version = 'v2';
    await expect(holder.run('reply', { id: 1, body: 'Hola' }, send(null), build)).resolves.toBe('ok');
    // A settled intent builds the next command with the version on screen.
    await holder.run('reply', { id: 1, body: 'Hola' }, send(null), build);
    expect(sent).toEqual([
      ['key-1', { expectedVersion: 'v1', body: 'Hola' }],
      ['key-1', { expectedVersion: 'v1', body: 'Hola' }],
      ['key-2', { expectedVersion: 'v2', body: 'Hola' }],
    ]);
  });

  it('uses random UUIDs by default', () => {
    expect(createCommandKeyHolder().keyFor('decide', {})).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});

describe('uncertainServerError', () => {
  it('keeps what a write could not confirm after a 5xx, with the reference, as usted or tú', () => {
    const outcome = 'No se pudo confirmar la emisión. Puede reintentar: la misma selección no duplica la factura.';
    const options = { fallback: outcome, serverError: uncertainServerError(outcome) };
    expect(problemMessage(Object.assign(failure(504), { traceId: '00-ab-01' }), {}, options)).toBe(
      `Falló el servidor; no es su conexión. ${outcome} Si sigue, avise a soporte con la referencia 00-ab-01.`);
    expect(problemMessage(failure(503), {}, options)).toBe(
      `Falló el servidor; no es su conexión. ${outcome} Si sigue, avise a soporte.`);
    expect(problemMessage(new TypeError('Failed to fetch'), {}, options)).toBe(outcome);
    expect(uncertainServerError('Actualiza la lista.', { register: 'tu' })(null))
      .toBe('Falló el servidor; no es tu conexión. Actualiza la lista. Si sigue, avisa a soporte.');
  });
});

describe('representative domain check', () => {
  it('compares the email domain with the official site, ignoring AVIAM, Wikipedia and Wikidata', () => {
    expect(representativeDomainCheck('ana@copaair.com', ['https://www.copaair.com/'])).toMatchObject({ kind: 'match' });
    expect(representativeDomainCheck('ana@cm.copaair.com', ['https://www.copaair.com/'])).toMatchObject({ kind: 'match' });
    expect(representativeDomainCheck('x@tuifly.com', ['https://en.tuifly.com/'])).toMatchObject({ kind: 'match' });
    expect(representativeDomainCheck('ana@gmail.com', ['https://www.copaair.com/']))
      .toEqual({ kind: 'mismatch', emailDomain: 'gmail.com', site: 'copaair.com' });
    expect(representativeDomainCheck('x@caa.com', ['https://aa.com'])).toMatchObject({ kind: 'mismatch' });
    expect(representativeDomainCheck('ana@copaair.com', ['https://www.aviamltd.com/nosotros/',
      'https://es.wikipedia.org/wiki/Copa', 'https://www.wikidata.org/wiki/Q1'])).toMatchObject({ kind: 'unknown' });
    expect(representativeDomainCheck('ana@copaair.com', ['https://www.aviamltd.com/', 'https://www.copaair.com']))
      .toMatchObject({ kind: 'match', site: 'copaair.com' });
    expect(representativeDomainCheck('ana@copaair.com', [null, 'not a url'])).toMatchObject({ kind: 'unknown' });
  });
});

describe('request labels', () => {
  it('names countries, documents and statuses in Spanish', () => {
    expect(countryName('DO')).toBe('República Dominicana');
    expect(countryName(null)).toBeNull();
    expect(documentLabel('NationalId')).toBe('Cédula');
    expect(documentLabel('Passport')).toBe('Pasaporte');
    expect(documentLabel('Other')).toBe('Otro documento');
    expect(requestStatusLabel('InReview')).toBe('En revisión');
    expect(requestStatusLabel('Cancelled')).toBe('Cancelada');
  });
});

// 10 de diciembre de 2026: the screens of the OCC space that can be read in English.
describe('problemMessage in English', () => {
  const failure = (status, extra = {}) => Object.assign(new Error('Server title'), { status, ...extra });
  it('writes the shared messages in English and only blames the connection without an answer', () => {
    expect(problemMessage(failure(401), {}, { language: 'en' })).toBe('Your session expired. Sign in again.');
    expect(problemMessage(failure(409), {}, { language: 'en' })).toBe('The record changed; refresh and try again.');
    expect(problemMessage(failure(409, { code: 'version_conflict' }), {}, { language: 'en' }))
      .toBe('The record changed while you were reviewing it; refresh and try again.');
    expect(problemMessage(failure(503, { traceId: '00-4bf92f35-01' }), {}, { language: 'en' })).toBe('The server failed; it is '
      + 'not your connection. Try again and, if it persists, tell support with the reference 00-4bf92f35-01.');
    expect(problemMessage(failure(418), {}, { language: 'en' })).toBe('The server did not accept the request. Refresh the page and '
      + 'try again; if it persists, tell support.');
    expect(problemMessage(new TypeError('Failed to fetch'), {}, { language: 'en' }))
      .toBe('The action could not be completed. Check the connection and try again.');
    expect(uncertainServerError('The change could not be confirmed.', { language: 'en' })(null)).toBe('The server failed; it is not '
      + 'your connection. The change could not be confirmed. If it persists, tell support.');
  });
});
