import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../../i18n/languageStore';
import { TAGS } from '../../occ-ui/statusVocabulary';
import {
  ROUTE_LABELS, STATUS_MESSAGES, TIME_SCALE_FINE, formatTimeScale, kinematicsMessages, timeScaleMessage,
} from './kinematicsMessages.js';

// Every leaf of a message tree as `a.b.c`.
function leafPaths(tree, prefix = '') {
  return Object.entries(tree).flatMap(([key, value]) => (value !== null && typeof value === 'object'
    ? leafPaths(value, `${prefix}${key}.`)
    : [`${prefix}${key}`]));
}

describe('kinematics messages', () => {
  it('Spanish and English carry the same keys', () => {
    expect(Object.keys(kinematicsMessages)).toEqual(['es', 'en']);
    const spanish = leafPaths(kinematicsMessages.es);
    expect(leafPaths(kinematicsMessages.en)).toEqual(spanish);
    for (const language of ['es', 'en']) {
      const t = createTranslator(kinematicsMessages, language);
      for (const path of spanish) {
        const text = t(path);
        expect(typeof text, `${language} ${path}`).toBe('string');
        expect(text.trim(), `${language} ${path}`).not.toBe('');
        expect(text, `${language} ${path}`).toBe(text.trim());
      }
    }
    const es = createTranslator(kinematicsMessages, 'es');
    const en = createTranslator(kinematicsMessages, 'en');
    expect(es('demo.awaitingStandNotImported')).toBe('Esperando posición · sin importar');
    expect(es('demo.awaitingStand')).toBe('Esperando posición');
    expect(es('demo.cancelled')).toBe('Cancelado por el proveedor (demo)');
    // The hand-off's words for an aircraft without a recent signal, and the route's labels.
    expect(es('track.noSignal', { seconds: 45 })).toBe('Sin señal desde hace 45 s');
    expect(en('track.noSignal', { seconds: 45 })).toBe('No signal for 45 s');
    expect(es('route.flownEstimated')).toBe('Trayecto estimado');
    expect(es('route.positionPending')).toBe('Posición por asignar');
    expect(en('route.flownEstimated')).toBe('Estimated path');
    expect(en('route.positionPending')).toBe('Stand to be assigned');
    // 12 December 2026: the stand mark of a flight nobody imported, on the stand the API only suggests.
    expect(es('route.suggestedStand')).toBe('Posición sugerida');
    expect(en('route.suggestedStand')).toBe('Suggested stand');
    // Every status a trajectory sample or a track render can carry, and every label of a route feature, has its
    // words in both languages.
    // 12 December 2026: a real flight on the stand the API suggests, and one whose landing nobody confirmed.
    expect(es('plan.suggestedStandNotImported', { stand: 'B21' })).toBe('Posición sugerida B21 · sin importar');
    expect(en('plan.suggestedStandNotImported', { stand: 'B21' })).toBe('Suggested stand B21 · not imported');
    expect(es('plan.landingUnconfirmed')).toBe('Aterrizaje sin confirmar');
    expect(en('plan.landingUnconfirmed')).toBe('Landing not confirmed');
    expect(Object.keys(STATUS_MESSAGES).sort()).toEqual(['awaitingStand', 'awaitingStandNotImported',
      'cancelledByProvider', 'landingUnconfirmed', 'noSignal', 'suggestedStandNotImported']);
    for (const path of Object.values(STATUS_MESSAGES)) expect(spanish).toContain(path);
    expect(Object.keys(ROUTE_LABELS).sort()).toEqual(['flownEstimated', 'positionPending', 'suggestedStand']);
    for (const path of Object.values(ROUTE_LABELS)) expect(spanish).toContain(path);
    // The tags keep their one source: no message repeats «Demo» or «est.» on its own.
    const texts = ['es', 'en'].flatMap(language => leafPaths(kinematicsMessages[language])
      .map(path => createTranslator(kinematicsMessages, language)(path)));
    for (const tag of [TAGS.demo.es, TAGS.demo.en, TAGS.estimated.es, TAGS.estimated.en]) expect(texts).not.toContain(tag);
  });

  it('formats the time scale with a decimal comma in Spanish', () => {
    expect(formatTimeScale(1.9, 'es')).toBe('×1,9');
    expect(formatTimeScale(1.9, 'en')).toBe('×1.9');
    expect(formatTimeScale(1.94, 'es')).toBe('×1,9');
    expect(formatTimeScale(4.18, 'es')).toBe('×4,2');
    expect(formatTimeScale(2, 'es')).toBe('×2,0');
    // Spanish by default; a slow-down never reads ×0,0.
    expect(formatTimeScale(1.39)).toBe('×1,4');
    expect(formatTimeScale(0.685, 'es')).toBe('×0,7');
    expect(formatTimeScale(0.02, 'es')).toBe('×0,1');
    expect(formatTimeScale(1, 'es')).toBe('×1,0');
    // Between ×0,9 and ×1,1 (both left out) two decimals, so a small compression reads as it is, never a rounded-up
    // ×1,1; and a scale off 1 never reads ×1,00, either way.
    expect(TIME_SCALE_FINE).toEqual({ below: 1.1, above: 0.9 });
    expect(formatTimeScale(1.012, 'es')).toBe('×1,01');
    expect(formatTimeScale(1.012, 'en')).toBe('×1.01');
    expect(formatTimeScale(1.019, 'es')).toBe('×1,02');
    expect(formatTimeScale(1.004, 'es')).toBe('×1,01');
    expect(formatTimeScale(1.096, 'es')).toBe('×1,10');
    expect(formatTimeScale(0.97, 'es')).toBe('×0,97');
    expect(formatTimeScale(0.97, 'en')).toBe('×0.97');
    expect(formatTimeScale(0.996, 'es')).toBe('×0,99');
    expect(formatTimeScale(0.905, 'es')).toBe('×0,91');
    // The edges of the band have one decimal again.
    expect(formatTimeScale(1.1, 'es')).toBe('×1,1');
    expect(formatTimeScale(1.12, 'es')).toBe('×1,1');
    expect(formatTimeScale(0.9, 'es')).toBe('×0,9');
    for (const value of [0, -1, Number.NaN, Infinity, null, '1.9']) expect(formatTimeScale(value, 'es'), String(value)).toBe('');
    // The label the data block shows, faster or slower than real time; nothing in real time.
    const es = createTranslator(kinematicsMessages, 'es');
    const en = createTranslator(kinematicsMessages, 'en');
    expect(timeScaleMessage(1.9)).toBe('demo.accelerated');
    expect(timeScaleMessage(0.685)).toBe('demo.slowed');
    for (const value of [1, 0, -1, Number.NaN, Infinity, null, '1.9']) expect(timeScaleMessage(value), String(value)).toBeNull();
    expect(es(timeScaleMessage(1.9), { factor: formatTimeScale(1.9, 'es') })).toBe('Demo acelerada ×1,9');
    expect(en(timeScaleMessage(1.9), { factor: formatTimeScale(1.9, 'en') })).toBe('Accelerated demo ×1.9');
    expect(es(timeScaleMessage(0.685), { factor: formatTimeScale(0.685, 'es') })).toBe('Demo ralentizada ×0,7');
    expect(en(timeScaleMessage(0.685), { factor: formatTimeScale(0.685, 'en') })).toBe('Slowed-down demo ×0.7');
    expect(es(timeScaleMessage(1.019), { factor: formatTimeScale(1.019, 'es') })).toBe('Demo acelerada ×1,02');
  });
});
