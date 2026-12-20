// The Spanish words of the change log the build writes into NOTICE.md and manifest.json (TRA-12, QA of 2026-11-28):
// one piece is «Quitada 1 pieza», never «Quitadas 1 piezas». The numbers are written here, never with
// toLocaleString: the text must not depend on the locale data of the Node that runs the build (same sources, same
// bytes).

/** «1 pieza» or «3 piezas». */
export const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** «Quitada 1 pieza» or «Quitadas 3 piezas». */
export const removed = (n, one, many) => `${n === 1 ? 'Quitada' : 'Quitadas'} ${counted(n, one, many)}`;

// Groups of three digits from the right, joined by `separator`, from five digits up (Spanish leaves 1234 whole).
function group(digits, separator) {
  if (digits.length < 5) return digits;
  const head = digits.length % 3;
  const groups = head > 0 ? [digits.slice(0, head)] : [];
  for (let i = head; i < digits.length; i += 3) groups.push(digits.slice(i, i + 3));
  return groups.join(separator);
}

/**
 * A number rounded to `digits` decimals with a decimal comma: «37,57», «1234,50», «12.345,68». It writes what
 * `toLocaleString('es', { minimumFractionDigits: digits, maximumFractionDigits: digits })` wrote after rounding half
 * away from zero (the build's old `fmt`), without the runtime's locale data; a negative zero is «0,00».
 */
export function decimal(value, digits = 2) {
  if (!Number.isFinite(value)) throw new Error(`decimal: ${value} is not a finite number`);
  const scale = 10 ** digits;
  const rounded = Math.round(Math.abs(value) * scale) / scale;
  const [whole, fraction] = rounded.toFixed(digits).split('.');
  const sign = value < 0 && rounded > 0 ? '-' : '';
  return `${sign}${group(whole, '.')}${fraction ? `,${fraction}` : ''}`;
}

/** A whole number with its thousands apart from five digits up: «1234», «12 345», «150 000». */
export function integer(n) {
  if (!Number.isSafeInteger(n)) throw new Error(`integer: ${n} is not a whole number`);
  return `${n < 0 ? '-' : ''}${group(String(Math.abs(n)), ' ')}`;
}

/** «1 triángulo», «8000 triángulos» or «150 000 triángulos». */
export const tally = (n, one, many) => `${integer(n)} ${n === 1 ? one : many}`;
