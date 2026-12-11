import { FLIGHT_REPORT_PHASES } from '@elevant/api-client';
import { describe, expect, it } from 'vitest';
import { COMBOBOX_MESSAGES } from '../../components/useCombobox';
import { consoleMessages } from '../dashboard/noc/consoleMessages';
import { occUiMessages } from './occUiMessages';

// Every leaf of a message tree as a dotted path, sorted.
function leafPaths(node, prefix = '') {
  return Object.entries(node).flatMap(([key, value]) => (value !== null && typeof value === 'object'
    ? leafPaths(value, `${prefix}${key}.`)
    : [`${prefix}${key}`])).sort();
}

const textAt = (messages, path) => path.split('.').reduce((node, key) => node[key], messages);
const placeholdersOf = text => [...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name).sort();

describe('occUiMessages', () => {
  it('es and en carry the same keys and no empty text', () => {
    const paths = leafPaths(occUiMessages.es);
    expect(leafPaths(occUiMessages.en)).toEqual(paths);
    // The primitives of the console, the ones of the work screens and registers, and the ones that were already there.
    for (const section of ['legend', 'alerts', 'drawer', 'toasts', 'panel', 'skeleton', 'stat', 'time', 'flightStrip',
      'timeline', 'milestones', 'table', 'dialog', 'combobox']) {
      expect(paths.some(path => path.startsWith(`${section}.`)), section).toBe(true);
    }
    for (const path of paths) {
      for (const language of ['es', 'en']) {
        const text = textAt(occUiMessages[language], path);
        expect(typeof text === 'string' && text.trim().length > 0, `${language}: ${path}`).toBe(true);
      }
      // A placeholder keeps its English name in both languages, so one call fills either.
      expect(placeholdersOf(textAt(occUiMessages.en, path)), path).toEqual(placeholdersOf(textAt(occUiMessages.es, path)));
    }
    // The stale notice is the console's own sentence (the old dashboard's, word for word).
    expect(occUiMessages.es.panel.stale).toBe(consoleMessages.es.states.refreshFailed);
    expect(occUiMessages.en.panel.stale).toBe(consoleMessages.en.states.refreshFailed);
  });

  it('the combobox speaks in Spanish with the shared texts in tú, and has an English text for each', () => {
    // The OCC addresses the person as tú (D-N36): the same sentences as every converted screen's Combobox.
    expect(occUiMessages.es.combobox).toEqual(COMBOBOX_MESSAGES.tu);
    expect(Object.keys(occUiMessages.en.combobox).sort()).toEqual(Object.keys(COMBOBOX_MESSAGES.tu).sort());
    // In English, the OCC field and an AVIAM Web Combobox on a translated screen (Agentes de rampa) say the same.
    expect(occUiMessages.en.combobox).toEqual(COMBOBOX_MESSAGES.en);
    for (const [key, text] of Object.entries(COMBOBOX_MESSAGES.tu)) {
      expect(placeholdersOf(COMBOBOX_MESSAGES.en[key]), key).toEqual(placeholdersOf(text));
    }
    // The usted texts of the other screens say the same with the same placeholders, and differ only in the verb.
    expect(Object.keys(COMBOBOX_MESSAGES.usted).sort()).toEqual(Object.keys(COMBOBOX_MESSAGES.tu).sort());
    for (const [key, text] of Object.entries(COMBOBOX_MESSAGES.tu)) {
      const formal = COMBOBOX_MESSAGES.usted[key];
      expect(placeholdersOf(formal), key).toEqual(placeholdersOf(text));
      expect(formal.replace(/\b([Ee])lija\b/g, '$1lige'), key).toBe(text);
    }
  });

  it('the phase words in Spanish equal FLIGHT_REPORT_PHASES', () => {
    const ids = FLIGHT_REPORT_PHASES.map(phase => phase.id);
    expect(ids).toEqual(['arrival', 'on_stand', 'departure', 'pushback']);
    expect(Object.keys(occUiMessages.es.milestones.phases)).toEqual(ids);
    expect(Object.keys(occUiMessages.en.milestones.phases)).toEqual(ids);
    for (const phase of FLIGHT_REPORT_PHASES) expect(occUiMessages.es.milestones.phases[phase.id]).toBe(phase.label);
  });
});
