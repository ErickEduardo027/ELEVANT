// The password policy of every account, as the API checks it: ASP.NET Core Identity's PasswordValidator with the
// options of database/DevelopmentDB/Elevant.Persistence/DependencyInjection.cs (at least 14 characters, an upper-case
// letter, a lower-case letter, a digit and a symbol). Identity only knows A-Z, a-z and 0-9 as letters and digits, and
// counts the length in UTF-16 code units like `String.length`: ñ, Ñ and the accented letters count as symbols, never as
// upper or lower case (InternalPasswordResetPolicyTests pins it on the server, 10-dic). The browser checks the same:
// the classes with `pattern` (PASSWORD_PATTERN) and the length with `minLength`, which also counts UTF-16 code units
// (the pattern's v flag would count an emoji once). This module says what a password still needs.
export const PASSWORD_MIN_LENGTH = 14;

const RULES = Object.freeze([
  ['upper', /[A-Z]/],
  ['lower', /[a-z]/],
  ['digit', /[0-9]/],
  ['symbol', /[^A-Za-z0-9]/],
]);
// A letter Identity does not take for one: any letter outside A-Z and a-z (ñ, Ñ, á, Ü…).
const NON_ASCII_LETTER = /(?![A-Za-z])\p{L}/u;

/** The rules `value` misses, in the order a message names them: length, upper, lower, digit, symbol. */
export function missingPasswordRules(value) {
  const text = String(value ?? '');
  const missing = text.length < PASSWORD_MIN_LENGTH ? ['length'] : [];
  for (const [rule, pattern] of RULES) if (!pattern.test(text)) missing.push(rule);
  return missing;
}

/**
 * The custom validity of a temporary password, in the words of `t` (departmentUsersMessages): '' when it meets the
 * policy or is empty (an empty field is left to `required`), else everything it still needs, and why an ñ or an
 * accented letter did not count as the upper or lower case it lacks.
 */
export function passwordPolicyProblem(value, t) {
  const text = String(value ?? '');
  if (!text) return '';
  const missing = missingPasswordRules(text);
  if (missing.length === 0) return '';
  const items = missing.map(rule => t(`password.rules.${rule}`, { count: text.length, min: PASSWORD_MIN_LENGTH }));
  const list = items.length === 1 ? items[0] : `${items.slice(0, -1).join(', ')}${t('password.rules.and')}${items.at(-1)}`;
  const accents = (missing.includes('upper') || missing.includes('lower')) && NON_ASCII_LETTER.test(text);
  return accents ? `${t('password.needs', { items: list })} ${t('password.rules.accents')}` : t('password.needs', { items: list });
}
