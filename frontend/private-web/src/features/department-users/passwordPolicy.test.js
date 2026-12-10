import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../i18n/languageStore';
import { departmentUsersMessages } from './departmentUsersMessages';
import { missingPasswordRules, passwordPolicyProblem } from './passwordPolicy';
import { generateTemporaryPassword } from './temporaryPassword';
import { PASSWORD_PATTERN } from './useDepartmentGovernance';

const es = createTranslator(departmentUsersMessages, 'es');
const en = createTranslator(departmentUsersMessages, 'en');
// The browser compiles `pattern` with the v flag, anchored.
const pattern = new RegExp(`^(?:${PASSWORD_PATTERN})$`, 'v');

// The API's Identity takes only A-Z, a-z and 0-9 for letters and digits (InternalPasswordResetPolicyTests, 10-dic).
describe('password policy', () => {
  it('counts ñ, Ñ and accented letters as symbols, never as upper or lower case', () => {
    expect(missingPasswordRules('Mantequilla2026ñ')).toEqual([]);
    expect(missingPasswordRules('Cancióndel2026A')).toEqual([]);
    expect(missingPasswordRules('Ñandu-2026-seguro')).toEqual(['upper']);
    expect(missingPasswordRules('ÁRBOLES-2026-ÑU')).toEqual(['lower']);
    expect(missingPasswordRules('Synthetic-Reset!2026x')).toEqual([]);
    expect(missingPasswordRules('Corto1!')).toEqual(['length']);
    expect(missingPasswordRules('')).toEqual(['length', 'upper', 'lower', 'digit', 'symbol']);
  });

  it('agrees with the pattern the browser checks', () => {
    const samples = ['Mantequilla2026ñ', 'Cancióndel2026A', 'Ñandu-2026-seguro', 'ÁRBOLES-2026-ÑU', 'Synthetic-Reset!2026x',
      'Corto1!', 'sinmayusculas-2026', 'SINMINUSCULAS-2026', 'SinNumeros-Nunca', 'SinSimbolos2026Ab', '              ',
      'Espacios 2026 Ok', 'Contraseña2026Larga'];
    for (let index = 0; index < 50; index += 1) samples.push(generateTemporaryPassword());
    for (const sample of samples) expect(pattern.test(sample), sample).toBe(missingPasswordRules(sample).length === 0);
  });

  it('says everything a password still needs, and why an ñ did not count', () => {
    expect(passwordPolicyProblem('', es)).toBe('');
    expect(passwordPolicyProblem('Mantequilla2026ñ', es)).toBe('');
    expect(passwordPolicyProblem('Ñandu-2026-seguro', es)).toBe(
      'La contraseña necesita una mayúscula sin tilde (A-Z). La ñ y las letras con tilde cuentan como símbolo, no como letra.');
    expect(passwordPolicyProblem('abc', es)).toBe('La contraseña necesita al menos 14 caracteres (tiene 3), una mayúscula '
      + 'sin tilde (A-Z), un número (0-9) y un símbolo, como ! # $ % * + - = ? @ _.');
    expect(passwordPolicyProblem('SinSimbolos2026Ab', es)).toBe('La contraseña necesita un símbolo, como ! # $ % * + - = ? @ _.');
    expect(passwordPolicyProblem('abc', en)).toBe('The password needs at least 14 characters (it has 3), an unaccented '
      + 'uppercase letter (A-Z), a number (0-9) and a symbol, such as ! # $ % * + - = ? @ _.');
  });
});
