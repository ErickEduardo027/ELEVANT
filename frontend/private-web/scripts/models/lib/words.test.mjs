// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { counted, decimal, integer, removed, tally } from './words.mjs';

describe('the words of the model change log', () => {
  it('agrees with one piece and with many (TRA-12)', () => {
    expect(removed(1, 'primitiva de líneas o puntos', 'primitivas de líneas o puntos'))
      .toBe('Quitada 1 primitiva de líneas o puntos');
    expect(removed(3, 'pieza duplicada superpuesta', 'piezas duplicadas superpuestas'))
      .toBe('Quitadas 3 piezas duplicadas superpuestas');
    expect(counted(1, 'triángulo', 'triángulos')).toBe('1 triángulo');
    expect(counted(32, 'triángulo', 'triángulos')).toBe('32 triángulos');
  });

  it('writes decimals as the Spanish locale did, without the locale data of the runtime', () => {
    const cases = [
      [0, '0,00'], [0.005, '0,01'], [1.005, '1,00'], [-1.5, '-1,50'], [37.57, '37,57'], [1234.5, '1234,50'],
      [12345.678, '12.345,68'], [123456789.1, '123.456.789,10'], [-12345.6, '-12.345,60'], [999.995, '1000,00'],
      [9999.995, '10.000,00'], [-0.001, '0,00'],
    ];
    for (const [value, text] of cases) expect(decimal(value), String(value)).toBe(text);
    expect(decimal(3.14159, 4)).toBe('3,1416');
    expect(decimal(2.5, 0)).toBe('3');
    expect(() => decimal(Number.NaN)).toThrow(/finite/);
  });

  it('writes whole numbers with their thousands apart from five digits up', () => {
    expect([0, 7, 1234, 8000, 12345, 150000, 2883584, -65535].map(integer))
      .toEqual(['0', '7', '1234', '8000', '12 345', '150 000', '2 883 584', '-65 535']);
    expect(tally(1, 'triángulo', 'triángulos')).toBe('1 triángulo');
    expect(tally(150000, 'triángulo', 'triángulos')).toBe('150 000 triángulos');
    expect(() => integer(1.5)).toThrow(/whole/);
  });
});
