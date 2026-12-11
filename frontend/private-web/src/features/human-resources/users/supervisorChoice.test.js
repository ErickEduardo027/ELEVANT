import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../../i18n/languageStore';
import { NO_SUPERVISOR, closesSupervisionLoop, supervisorChoiceMessages, supervisorFieldError, supervisorOptions,
  supervisorProblem } from './supervisorChoice';

const leafPaths = (node, prefix = '') => Object.entries(node).flatMap(([key, value]) => (typeof value === 'object'
  ? leafPaths(value, `${prefix}${key}.`) : [`${prefix}${key}`])).sort();
const t = createTranslator(supervisorChoiceMessages, 'es');
const profile = (id, firstName, isActive = true, supervisorProfileId = null) => ({ id, firstName, lastName: 'Prueba',
  employeeNumber: id.toUpperCase(), isActive, supervisorProfileId });

describe('supervisorChoice', () => {
  it('has every text in Spanish and in English', () => {
    expect(leafPaths(supervisorChoiceMessages.en)).toEqual(leafPaths(supervisorChoiceMessages.es));
  });

  it('finds a loop up the chain of supervisors, as the server does', () => {
    // b reports to a, c to b: under a, neither b nor c can supervise a; d's own chain loops (d ↔ e) without a.
    const supervisorOf = new Map([['a', null], ['b', 'a'], ['c', 'b'], ['d', 'e'], ['e', 'd'], ['f', null]]);
    expect(closesSupervisionLoop(supervisorOf, 'a', 'b')).toBe(true);
    expect(closesSupervisionLoop(supervisorOf, 'a', 'c')).toBe(true);
    expect(closesSupervisionLoop(supervisorOf, 'a', 'd')).toBe(true);
    expect(closesSupervisionLoop(supervisorOf, 'a', 'f')).toBe(false);
    expect(closesSupervisionLoop(supervisorOf, 'c', 'a')).toBe(false);
  });

  it('keeps the inactive supervisor already linked as a choice, and says why the others cannot be chosen', () => {
    const profiles = [profile('ra-1', 'Ana'), profile('ra-2', 'Bruno', true, 'ra-3'), profile('ra-3', 'Carla', false),
      profile('ra-4', 'Dario', false), profile('ra-5', 'Elena', true, 'ra-2')];
    const options = supervisorOptions({ profiles, editingId: 'ra-2', persistedSupervisorId: 'ra-3',
      noSupervisorLabel: 'Sin supervisor', inactiveLinkedHint: 'Inactiva (relación existente)', t });
    expect(options.map(({ value, hint, group, disabled, reason }) => ({ value, hint, group, disabled, reason }))).toEqual([
      { value: NO_SUPERVISOR, hint: undefined, group: undefined, disabled: undefined, reason: undefined },
      { value: 'ra-1', hint: 'RA-1', group: 'Pueden supervisar', disabled: undefined, reason: undefined },
      { value: 'ra-3', hint: 'RA-3 · Inactiva (relación existente)', group: 'Pueden supervisar', disabled: undefined,
        reason: undefined },
      { value: 'ra-2', hint: 'RA-2', group: 'No se pueden elegir', disabled: true, reason: t('reasons.self') },
      { value: 'ra-4', hint: 'RA-4', group: 'No se pueden elegir', disabled: true, reason: t('reasons.inactive') },
      { value: 'ra-5', hint: 'RA-5', group: 'No se pueden elegir', disabled: true, reason: t('reasons.cycle') },
    ]);
    expect(options[1]).toMatchObject({ label: 'Ana Prueba', keywords: ['RA-1'] });
    expect(supervisorProblem(options, 'ra-5')).toBe(t('reasons.cycle'));
    expect(supervisorProblem(options, 'ra-1')).toBe('');
    expect(supervisorProblem(options, NO_SUPERVISOR)).toBe('');
    expect(supervisorOptions({ profiles: undefined, noSupervisorLabel: 'Sin supervisor', t }))
      .toEqual([{ value: NO_SUPERVISOR, label: 'Sin supervisor' }]);
  });

  it('says what the field lacks when it holds no option, in Spanish and in English, and why one cannot be chosen', () => {
    const options = supervisorOptions({ profiles: [profile('ra-1', 'Ana'), profile('ra-2', 'Beto')], editingId: 'ra-2',
      noSupervisorLabel: 'Sin supervisor', inactiveLinkedHint: 'Inactiva (relación existente)', t });
    // '' is no option: only a text that named nobody leaves it, and the save waits on the field.
    expect(supervisorFieldError(options, '', { t, noSupervisorLabel: 'Sin supervisor' }))
      .toBe('Elige «Sin supervisor» o un agente de la lista.');
    const en = createTranslator(supervisorChoiceMessages, 'en');
    expect(supervisorFieldError(options, '', { t: en, noSupervisorLabel: 'No supervisor' }))
      .toBe('Choose “No supervisor” or an agent from the list.');
    expect(supervisorFieldError(options, 'ra-2', { t, noSupervisorLabel: 'Sin supervisor' })).toBe(t('reasons.self'));
    expect(supervisorFieldError(options, NO_SUPERVISOR, { t, noSupervisorLabel: 'Sin supervisor' })).toBe('');
    expect(supervisorFieldError(options, 'ra-1', { t, noSupervisorLabel: 'Sin supervisor' })).toBe('');
  });
});
