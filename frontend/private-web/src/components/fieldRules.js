// Rules the editors of prices and validity check before a command leaves the browser (16-dic). Each returns '' when the
// value holds, else the Spanish message the field shows under itself. The API keeps the final word: these rules only
// spare the person a round trip and say which field is wrong, never a bare «no se pudo guardar».

/**
 * The largest amount an editor accepts: the API refuses a negotiated charge above 900 000 000
 * (EfContractDraftStore.ValidUpdate) and stores every price as decimal(19,4).
 */
export const MAX_AMOUNT = 900_000_000;

const AMOUNT = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 4 });

/**
 * A price, a minimum or an amount: required unless `required` is false, a finite number, never negative and at most
 * `max`. An input of type number reports text it cannot read as '' (validity.badInput); `badInput` says so.
 */
export function amountProblem(value, { required = true, max = MAX_AMOUNT, badInput = false } = {}) {
  if (badInput) return 'Escribe un número válido.';
  const text = String(value ?? '').trim();
  if (!text) return required ? 'Escribe un valor; usa 0 si no se cobra.' : '';
  const number = Number(text);
  if (!Number.isFinite(number)) return 'Escribe un número válido.';
  if (number < 0) return 'El valor no puede ser negativo.';
  if (number > max) return `El valor máximo es ${AMOUNT.format(max)}.`;
  return '';
}

/** A required date of the form yyyy-MM-dd. */
export function requiredDateProblem(value, label = 'la fecha') {
  return String(value ?? '').trim() ? '' : `Indica ${label}.`;
}

/**
 * The end of a validity against its start: an end, when given, must come after the start (both yyyy-MM-dd, compared as
 * text). `fromLabel` names the start as the form does.
 */
export function dateOrderProblem(from, to, { fromLabel = 'Vigente desde' } = {}) {
  if (!from || !to) return '';
  return to <= from ? `La fecha final debe ser posterior a «${fromLabel}».` : '';
}

/** A required text that spaces alone do not fill (an empty one is left to `required`). */
export function blankTextProblem(value, label = 'el texto') {
  const raw = String(value ?? '');
  return raw && !raw.trim() ? `Escribe ${label}: no puede quedar solo con espacios.` : '';
}

/** True when `problems` (an object whose leaves are messages) holds at least one message. */
export function hasProblems(problems) {
  if (!problems) return false;
  if (typeof problems === 'string') return problems.length > 0;
  return Object.values(problems).some(hasProblems);
}
