import { describe, expect, it } from 'vitest';
import { hasReason, reasonList, reasonSentence } from './reasonList';

describe('reasonList', () => {
  it('turns a text, a number or a nested list into trimmed reasons, without empty or repeated ones', () => {
    expect(reasonList('  Elige un agente.  ')).toEqual(['Elige un agente.']);
    expect(reasonList(['Elige un agente.', '', '  ', 'Elige un agente.', ['Elige una posición.', [3]]]))
      .toEqual(['Elige un agente.', 'Elige una posición.', '3']);
    // A screen writes its conditions inline: false, null and undefined are no reason.
    const agentId = '';
    const stands = ['A1'];
    expect(reasonList([!agentId && 'Elige un agente.', !stands.length && 'Elige una posición.', null, undefined]))
      .toEqual(['Elige un agente.']);
    for (const nothing of [null, undefined, '', [], false, {}, [null, '']]) expect(reasonList(nothing)).toEqual([]);
  });

  it('hasReason says whether there is at least one', () => {
    expect(hasReason('Falta el motivo.')).toBe(true);
    expect(hasReason([false, ''])).toBe(false);
    expect(hasReason(undefined)).toBe(false);
  });

  it('reasonSentence makes each reason a sentence and joins them for one line or an accessible name', () => {
    expect(reasonSentence(['Le falta: licencia de conducir (más de 2 posiciones)', 'Permiso X vencido el 08-dic']))
      .toBe('Le falta: licencia de conducir (más de 2 posiciones). Permiso X vencido el 08-dic.');
    // A reason that already ends keeps its stop, also inside closing quotes or brackets.
    expect(reasonSentence(['¿Tiene turno?', 'Elige «Otro».', 'Revisa la fecha (UTC).', 'Listo…', 'Sin «permiso.»']))
      .toBe('¿Tiene turno? Elige «Otro». Revisa la fecha (UTC). Listo… Sin «permiso.»');
    expect(reasonSentence(null)).toBe('');
  });
});
