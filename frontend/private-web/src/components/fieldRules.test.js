import { describe, expect, it } from 'vitest';
import { MAX_AMOUNT, amountProblem, blankTextProblem, dateOrderProblem, hasProblems, requiredDateProblem } from './fieldRules';

describe('fieldRules (16-dic)', () => {
  it('accepts a price from 0 up to the maximum and names what is wrong otherwise', () => {
    expect(amountProblem('0')).toBe('');
    expect(amountProblem(130.5)).toBe('');
    expect(amountProblem(MAX_AMOUNT)).toBe('');
    expect(amountProblem('')).toBe('Escribe un valor; usa 0 si no se cobra.');
    expect(amountProblem('', { required: false })).toBe('');
    expect(amountProblem('-1')).toBe('El valor no puede ser negativo.');
    expect(amountProblem('abc')).toBe('Escribe un número válido.');
    expect(amountProblem('Infinity')).toBe('Escribe un número válido.');
    expect(amountProblem('', { badInput: true })).toBe('Escribe un número válido.');
    expect(amountProblem(MAX_AMOUNT + 1)).toMatch(/^El valor máximo es 900.000.000\.$/);
  });

  it('wants an end after the start and a start to begin with', () => {
    expect(dateOrderProblem('2026-10-01', '')).toBe('');
    expect(dateOrderProblem('2026-10-01', '2026-10-02')).toBe('');
    expect(dateOrderProblem('2026-10-01', '2026-10-01')).toBe('La fecha final debe ser posterior a «Vigente desde».');
    expect(dateOrderProblem('2026-10-01', '2026-09-30', { fromLabel: 'Nueva vigencia desde' }))
      .toBe('La fecha final debe ser posterior a «Nueva vigencia desde».');
    expect(requiredDateProblem('', 'la fecha «Vigente desde»')).toBe('Indica la fecha «Vigente desde».');
    expect(requiredDateProblem('2026-10-01')).toBe('');
  });

  it('refuses a text of spaces alone and finds any message in a tree of problems', () => {
    expect(blankTextProblem('   ', 'las condiciones')).toBe('Escribe las condiciones: no puede quedar solo con espacios.');
    expect(blankTextProblem('')).toBe('');
    expect(blankTextProblem(' Términos ')).toBe('');
    expect(hasProblems({ a: '', b: { c: '' } })).toBe(false);
    expect(hasProblems({ a: '', b: { c: 'mal' } })).toBe(true);
    expect(hasProblems({ rates: [{ unitPrice: '' }, { unitPrice: 'mal' }] })).toBe(true);
  });
});
