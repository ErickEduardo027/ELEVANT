import { describe, expect, it } from 'vitest';
import { counted, removed } from './words.mjs';

describe('the words of the model change log', () => {
  it('agrees with one piece and with many (TRA-12)', () => {
    expect(removed(1, 'primitiva de líneas o puntos', 'primitivas de líneas o puntos'))
      .toBe('Quitada 1 primitiva de líneas o puntos');
    expect(removed(3, 'pieza duplicada superpuesta', 'piezas duplicadas superpuestas'))
      .toBe('Quitadas 3 piezas duplicadas superpuestas');
    expect(counted(1, 'triángulo', 'triángulos')).toBe('1 triángulo');
    expect(counted(32, 'triángulo', 'triángulos')).toBe('32 triángulos');
  });
});
