import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../i18n/languageStore';
import { AGENT_COMMAND_PROBLEM_MESSAGES, planningMessages, planningServerError, SHIFT_PROBLEM_MESSAGES, supportReference }
  from './planningMessages';

// Every leaf of a message tree as a dotted path, sorted.
function leafPaths(node, prefix = '') {
  return Object.entries(node).flatMap(([key, value]) => (value !== null && typeof value === 'object'
    ? leafPaths(value, `${prefix}${key}.`)
    : [`${prefix}${key}`])).sort();
}

const textAt = (messages, path) => path.split('.').reduce((node, key) => node[key], messages);
const placeholdersOf = text => [...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name).sort();

describe('planningMessages', () => {
  it('es and en carry the same keys, the same placeholders and no empty text', () => {
    const paths = leafPaths(planningMessages.es);
    expect(leafPaths(planningMessages.en)).toEqual(paths);
    for (const path of paths) {
      for (const language of ['es', 'en']) {
        const text = textAt(planningMessages[language], path);
        expect(typeof text === 'string' && text.trim().length > 0, `${language}: ${path}`).toBe(true);
      }
      expect(placeholdersOf(textAt(planningMessages.en, path)), path)
        .toEqual(placeholdersOf(textAt(planningMessages.es, path)));
    }
  });

  it('explains the refusals of a shift and of an agent command in Spanish and English with the same codes (10-dic)', () => {
    for (const messages of [SHIFT_PROBLEM_MESSAGES, AGENT_COMMAND_PROBLEM_MESSAGES]) {
      expect(Object.keys(messages).sort()).toEqual(['en', 'es']);
      expect(Object.keys(messages.en).sort()).toEqual(Object.keys(messages.es).sort());
      for (const text of Object.values(messages.en)) expect(text).not.toMatch(/[áéíóúñ¿]|Revise|Intente/);
    }
  });

  it('never asks to retry «Programar turno» with the same data unless the answer never came (10-dic)', () => {
    const shift = planningMessages.es.shift;
    const retries = Object.entries(shift).filter(([, text]) => /mismos datos/.test(text)).map(([key]) => key).sort();
    // Only an answer that never came, and a server failure, are retried as they were: the server keeps one shift.
    expect(retries).toEqual(['error', 'serverError']);
    expect(shift.conflict).toBe('No se programó el turno de {start} a {end}: el vuelo, el agente o su alcance '
      + 'cambiaron mientras lo preparaba. Actualizamos las opciones: revise el horario del vuelo y el agente, e intente '
      + 'de nuevo.');
    expect(shift.serverError).toMatch(/no es su conexión/);
  });

  it('says what the hours of a shift break and whether they cover the flight, as usted', () => {
    const shift = planningMessages.es.shift;
    expect(shift.sameTime).toBe('El inicio y el fin no pueden coincidir.');
    expect(shift.tooLong).toBe('El turno dura como máximo 16 horas; así duraría {duration}.');
    expect(shift.overnight).toBe('Cruza la medianoche: termina al día siguiente a las {end}, hora local de la estación.');
    expect(shift.endsEarly).toBe('El turno termina a las {shift} y la operación del vuelo, a las {flight}: extienda el '
      + 'fin hasta las {clock} o más tarde.');
    expect(shift.startsLate).toBe('El turno empieza a las {shift} y la operación del vuelo, a las {flight}: adelante el '
      + 'inicio a las {clock} o antes.');
  });

  it("says a 5xx is the server, after what failed and with the reference, in the screen's language (10-dic)", () => {
    const es = createTranslator(planningMessages, 'es');
    const en = createTranslator(planningMessages, 'en');
    expect(planningServerError(es)(null)).toBe('Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte.');
    expect(planningServerError(es, { context: es('drawer.handoverLoadError') })('00-ab-01')).toBe('No fue posible consultar los '
      + 'agentes para el relevo. Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte. Referencia '
      + 'para soporte: 00-ab-01.');
    expect(planningServerError(es, { message: es('shift.serverError') })(null)).toBe(planningMessages.es.shift.serverError);
    expect(planningServerError(en)('00-ab-01')).toBe('The server failed; it is not your connection. Try again and, if it '
      + 'persists, tell support. Reference for support: 00-ab-01.');
    expect(planningServerError(en)(null)).not.toMatch(/connection and try|Revise la conexión/);
    expect(supportReference(es, { status: 500, traceId: '00-ab-01' })).toBe('Referencia para soporte: 00-ab-01.');
    for (const none of [null, { status: 409, traceId: '00-ab-01' }, { status: 500 }, { status: 500, traceId: 'at Elevant.Api' }])
      expect(supportReference(es, none)).toBeNull();
    // A command the server failed is unconfirmed in both languages, never only «intente de nuevo».
    for (const [scope, key] of [['shift', 'serverError'], ['change', 'serverError'], ['manual', 'serverError'],
      ['manual', 'charterAirlineServerError']]) {
      expect(planningMessages.es[scope][key], `es ${scope}.${key}`).toMatch(/No se pudo confirmar/);
      expect(planningMessages.en[scope][key], `en ${scope}.${key}`).toMatch(/could not be confirmed/);
    }
    // The panel of the day's read speaks of the connection only for a read without an answer.
    expect(planningMessages.es.states.errorHint).not.toMatch(/conexión/);
    expect(planningMessages.en.states.errorHint).not.toMatch(/connection/);
    expect(planningMessages.es.states.errorUnanswered).toMatch(/Revise la conexión/);
    expect(planningMessages.en.states.errorUnanswered).toMatch(/Check the connection/);
  });
});
