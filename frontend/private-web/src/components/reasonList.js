// The reasons why something cannot be chosen or done now: a disabled option of a Combobox, a disabled button
// (DisabledReason, OccButton's `disabledReason`). A caller gives one text or a list; these helpers make it a list the
// screens draw the same way, so the system never says less than what is missing (10 de diciembre de 2026).

/**
 * The reasons in `reason` (a text, a number, a list of them, or nothing), trimmed, without empty or repeated ones,
 * in their order. Anything else (null, false, an object) is left out, so `reasonList(ok ? null : 'Falta X')` works.
 */
export function reasonList(reason) {
  const seen = new Set();
  const list = [];
  for (const item of [reason].flat(Infinity)) {
    if (typeof item !== 'string' && typeof item !== 'number') continue;
    const text = String(item).trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    list.push(text);
  }
  return list;
}

/** True when `reason` holds at least one reason. */
export const hasReason = reason => reasonList(reason).length > 0;

// A sentence that already ends: its stop, perhaps inside closing quotes or brackets («… (opcional).», «… «Otro».»).
const CLOSED = /[.!?…][)\]»”"']*$/;

/**
 * The reasons as one text for an accessible name or a single line: each one a sentence (a full stop is added to one
 * that does not end in one), separated by a space.
 */
export function reasonSentence(reason) {
  return reasonList(reason).map(text => (CLOSED.test(text) ? text : `${text}.`)).join(' ');
}
