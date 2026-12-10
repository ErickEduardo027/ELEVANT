import { describe, expect, it } from 'vitest';
import { exactOption, filterOptions, foldText, prepareOptions, sectionsOf } from './comboboxModel';

const agents = prepareOptions([
  { value: 'a1', label: 'Ana Ruiz', hint: '06:00–14:00', keywords: ['A-1023'], group: 'Disponibles' },
  { value: 'a2', label: 'Juan Pérez', hint: '06:00–14:00', group: 'No disponibles', disabled: true,
    reason: ['Le falta: licencia de conducir.', 'Le falta: licencia de conducir.', ''] },
  { value: 'a3', label: 'Lucía Núñez', hint: '14:00–22:00', keywords: 'A-2040', group: 'Disponibles' },
  { value: 'a4', label: 'Pedro Gómez', disabled: true },
  { value: 'a5', label: 'Ana Ruiz', hint: '22:00–06:00', keywords: ['A-3001'], group: 'Disponibles' },
]);
const labels = options => options.map(option => `${option.label}${option.hint ? ` ${option.hint}` : ''}`);

describe('foldText', () => {
  it('compares without accents, case, dash kind or extra spaces', () => {
    expect(foldText('  Núñez   PÉREZ ')).toBe('nunez perez');
    expect(foldText('Ñandú')).toBe('nandu');
    expect(foldText('06:00–14:00 — B')).toBe('06:00-14:00 - b');
    expect(foldText(null)).toBe('');
    expect(foldText(undefined)).toBe('');
    expect(foldText(42)).toBe('42');
  });
});

describe('prepareOptions', () => {
  it('keeps each option and adds its key, its keywords, its group and the reasons of a disabled one', () => {
    const [ana, juan, lucia, pedro] = agents;
    expect(ana).toMatchObject({ key: 'a1', label: 'Ana Ruiz', keywords: ['A-1023'], group: 'Disponibles',
      disabled: false, reasons: [], hint: '06:00–14:00' });
    // The reasons of a disabled option are trimmed and repeated ones are left out.
    expect(juan).toMatchObject({ disabled: true, reasons: ['Le falta: licencia de conducir.'] });
    expect(lucia.keywords).toEqual(['A-2040']);
    expect(pedro).toMatchObject({ group: null, disabled: true, reasons: [] });
    // A reason on an option that can be chosen is never shown.
    expect(prepareOptions([{ value: 'x', label: 'X', reason: 'Nada' }])[0].reasons).toEqual([]);
    // Without a label the value names it; numbers become keys; '' is an option too.
    expect(prepareOptions([{ value: 7 }, { value: '', label: 'Sin mentor', group: '' }]))
      .toMatchObject([{ key: '7', label: '7', group: null }, { key: '', label: 'Sin mentor', group: null }]);
    expect(prepareOptions(null)).toEqual([]);
  });
});

describe('filterOptions', () => {
  it('finds every word in the label, value, hint or keywords, in any order and without accents', () => {
    expect(labels(filterOptions(agents, 'perez juan'))).toEqual(['Juan Pérez 06:00–14:00']);
    expect(labels(filterOptions(agents, 'NUNEZ'))).toEqual(['Lucía Núñez 14:00–22:00']);
    // A keyword (the employee number) and the value find it too.
    expect(labels(filterOptions(agents, 'a-2040'))).toEqual(['Lucía Núñez 14:00–22:00']);
    expect(labels(filterOptions(agents, 'a4'))).toEqual(['Pedro Gómez']);
    // The hint, typed with a plain hyphen.
    expect(labels(filterOptions(agents, '06:00-14:00'))).toEqual(['Ana Ruiz 06:00–14:00', 'Juan Pérez 06:00–14:00']);
    // Every word must be found: «ana 14» finds Ana's day shift and not her night shift.
    expect(labels(filterOptions(agents, 'ana 14:00'))).toEqual(['Ana Ruiz 06:00–14:00']);
    expect(filterOptions(agents, 'zzz')).toEqual([]);
    expect(filterOptions(agents, '   ')).toBe(agents);
  });
});

describe('exactOption', () => {
  it('is the one option a text names by its label, else by its value or a keyword', () => {
    expect(exactOption(agents, 'lucia nunez')?.key).toBe('a3');
    expect(exactOption(agents, 'A-2040')?.key).toBe('a3');
    expect(exactOption(agents, 'a4')?.key).toBe('a4');
    // A disabled option can be named: the field then says why it cannot be chosen.
    expect(exactOption(agents, 'Juan Pérez')).toMatchObject({ key: 'a2', disabled: true });
    // A part of a name is no exact name.
    expect(exactOption(agents, 'Lucía')).toBeNull();
    // Two options with that label are no answer, but each one's number still is.
    expect(exactOption(agents, 'ana ruiz')).toBeNull();
    expect(exactOption(agents, 'a-3001')?.key).toBe('a5');
    expect(exactOption(agents, '')).toBeNull();
    // A label wins over another option's keyword.
    const stands = prepareOptions([{ value: 's1', label: 'B1' }, { value: 's2', label: 'Remota 1', keywords: ['B1'] }]);
    expect(exactOption(stands, 'b1')?.key).toBe('s1');
    // Two options with that keyword are no answer either.
    const twins = prepareOptions([{ value: 'x', label: 'X', keywords: 'K' }, { value: 'y', label: 'Y', keywords: 'K' }]);
    expect(exactOption(twins, 'k')).toBeNull();
  });
});

describe('sectionsOf', () => {
  it('groups the options in the order each group first appears, ungrouped ones in a section of their own', () => {
    expect(sectionsOf(agents).map(section => [section.group, section.options.map(option => option.key)])).toEqual([
      ['Disponibles', ['a1', 'a3', 'a5']],
      ['No disponibles', ['a2']],
      [null, ['a4']],
    ]);
    expect(sectionsOf([])).toEqual([]);
  });
});
