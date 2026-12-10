// The pure rules of a Combobox (src/components/useCombobox.jsx): how options are searched, which one a typed text
// names exactly, and how they are grouped. No React and no DOM, so each rule has its own test.
import { reasonList } from './reasonList';

// Every dash a label may carry (‐ ‑ ‒ – — ― −) reads as the hyphen a keyboard types: «06:00–14:00» is found as
// «06:00-14:00».
const DASHES = /[‐-―−]/g;

/**
 * A text as the search compares it: without accents or case (NFD, so «Núñez» is «nunez»), with every dash a hyphen
 * and every run of spaces one space, trimmed. null and undefined are ''.
 */
export function foldText(text) {
  return String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(DASHES, '-').toLowerCase()
    .replace(/\s+/g, ' ').trim();
}

const asList = value => [value ?? []].flat().filter(item => item !== null && item !== undefined && item !== '');

/**
 * The options as the combobox reads them: each keeps its own fields and gains
 * - `key`, its value as a string (the value '' is an option too, when a list has one);
 * - `label` (its value when it has none), `keywords` (a list), `group` (null when it has none), `disabled` and
 *   `reasons` (reasonList of its `reason`, read only when it is disabled);
 * - what the search compares: `search` (label, value, hint and keywords, folded) and the exact names (`exactLabel`,
 *   and `exactIds`: its value and keywords).
 */
export function prepareOptions(options) {
  return (options ?? []).map(option => {
    const label = String(option.label ?? option.value ?? '');
    const keywords = asList(option.keywords).map(String);
    const disabled = Boolean(option.disabled);
    return {
      ...option,
      key: String(option.value ?? ''),
      label,
      keywords,
      group: option.group === undefined || option.group === null || option.group === '' ? null : String(option.group),
      disabled,
      reasons: disabled ? reasonList(option.reason) : [],
      search: [label, option.value, option.hint, ...keywords].map(foldText).join('\n'),
      exactLabel: foldText(label),
      exactIds: [option.value, ...keywords].map(foldText).filter(Boolean),
    };
  });
}

/**
 * The options a query finds: each word of the query (folded) appears in the option's label, value, hint or keywords,
 * in any order («pérez juan» finds «Juan Pérez»). An empty query finds them all.
 */
export function filterOptions(prepared, query) {
  const words = foldText(query).split(' ').filter(Boolean);
  if (words.length === 0) return prepared;
  return prepared.filter(option => words.every(word => option.search.includes(word)));
}

/**
 * The one option a text names exactly, or null: first by its label; when no label is that text, by its value or a
 * keyword (an IATA code, an employee number). Two options with that name are no answer: the person chooses in the list.
 */
export function exactOption(prepared, text) {
  const folded = foldText(text);
  if (!folded) return null;
  const byLabel = prepared.filter(option => option.exactLabel === folded);
  if (byLabel.length > 0) return byLabel.length === 1 ? byLabel[0] : null;
  const byId = prepared.filter(option => option.exactIds.includes(folded));
  return byId.length === 1 ? byId[0] : null;
}

/**
 * The options in sections, one per group, in the order each group first appears; options without a group form a
 * section of their own (group null) at the place of the first of them. Each section is `{ group, options }`.
 */
export function sectionsOf(prepared) {
  const sections = [];
  const byGroup = new Map();
  for (const option of prepared) {
    let section = byGroup.get(option.group);
    if (!section) {
      section = { group: option.group, options: [] };
      byGroup.set(option.group, section);
      sections.push(section);
    }
    section.options.push(option);
  }
  return sections;
}
