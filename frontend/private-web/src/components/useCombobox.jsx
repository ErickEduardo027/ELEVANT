import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import Tooltip from './Tooltip';
import { exactOption, filterOptions, prepareOptions, sectionsOf } from './comboboxModel';
import { followField, useFollow } from './floatingPlacement';
import { reasonSentence } from './reasonList';

/** The value of the «Otro» option (`allowOther`): the caller replaces it with the text of its own field before saving. */
export const OTHER_OPTION = '__other__';

/**
 * The texts a combobox writes itself, addressed as tú (AVIAM Web, D-N36) or as usted, and in English (`en`) for a
 * screen translated into it (Combobox reads the language of its LanguageScope). `{name}` is filled in. The OCC field
 * takes them from occUiMessages (`combobox`), whose Spanish is `tu` and whose English is `en`.
 */
export const COMBOBOX_MESSAGES = Object.freeze({
  tu: Object.freeze({
    notInList: 'Elige una opción de la lista.',
    several: '{count} opciones coinciden con «{query}»: elige una de la lista.',
    cannotChoose: '«{label}» no se puede elegir: {reason}',
    noMatches: 'Sin coincidencias con «{query}».',
    noMatchesOther: 'Sin coincidencias con «{query}». Elige «{other}» para escribirlo.',
    empty: 'No hay opciones para elegir.',
    unavailable: 'No se puede elegir',
    unavailableNote: 'no se puede elegir: {reason}',
    noReason: 'No está disponible.',
    toggle: 'Mostrar opciones de {label}',
    toggleBare: 'Mostrar opciones',
    clear: 'Borrar la selección de {label}',
    clearBare: 'Borrar la selección',
  }),
  usted: Object.freeze({
    notInList: 'Elija una opción de la lista.',
    several: '{count} opciones coinciden con «{query}»: elija una de la lista.',
    cannotChoose: '«{label}» no se puede elegir: {reason}',
    noMatches: 'Sin coincidencias con «{query}».',
    noMatchesOther: 'Sin coincidencias con «{query}». Elija «{other}» para escribirlo.',
    empty: 'No hay opciones para elegir.',
    unavailable: 'No se puede elegir',
    unavailableNote: 'no se puede elegir: {reason}',
    noReason: 'No está disponible.',
    toggle: 'Mostrar opciones de {label}',
    toggleBare: 'Mostrar opciones',
    clear: 'Borrar la selección de {label}',
    clearBare: 'Borrar la selección',
  }),
  en: Object.freeze({
    notInList: 'Choose an option from the list.',
    several: '{count} options match “{query}”: choose one from the list.',
    cannotChoose: '“{label}” cannot be chosen: {reason}',
    noMatches: 'No option matches “{query}”.',
    noMatchesOther: 'No option matches “{query}”. Choose “{other}” to type it.',
    empty: 'There are no options to choose from.',
    unavailable: 'Cannot be chosen',
    unavailableNote: 'cannot be chosen: {reason}',
    noReason: 'Not available.',
    toggle: 'Show the options of {label}',
    toggleBare: 'Show the options',
    clear: 'Clear the selection of {label}',
    clearBare: 'Clear the selection',
  }),
});

const EMPTY = Object.freeze([]);
const NO_LOOK = Object.freeze({});
// Keys PageUp and PageDown move by.
const PAGE = 10;
// What a footer may hold that Tab reaches while the list is open.
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), '
  + 'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
// A press on one of these takes the focus; a press anywhere else in the list leaves it in the field.
const TEXT_ENTRY = 'input, textarea, select, [contenteditable="true"]';

const fill = (text, values) => String(text ?? '').replace(/\{(\w+)\}/g, (_, key) => String(values?.[key] ?? ''));
const joinIds = (...ids) => ids.filter(Boolean).join(' ') || undefined;
const cx = (...names) => names.filter(Boolean).join(' ');
const keepFocus = event => { event.preventDefault(); };

function Chevron({ open }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`}>
      <path fill="currentColor" d="M5.3 7.3a1 1 0 0 1 1.4 0L10 10.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 0-1.4Z" />
    </svg>
  );
}

function ClearIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-3.5 w-3.5">
      <path fill="currentColor" d="M5.3 5.3a1 1 0 0 1 1.4 0L10 8.6l3.3-3.3a1 1 0 1 1 1.4 1.4L11.4 10l3.3 3.3a1 1 0 0 1-1.4 1.4L10 11.4l-3.3 3.3a1 1 0 0 1-1.4-1.4L8.6 10 5.3 6.7a1 1 0 0 1 0-1.4Z" />
    </svg>
  );
}

/**
 * The floating list, placed under or over its field (followField) in its own layout effect. It is drawn before the
 * tooltip, so in a commit that opens or moves the list React places the list first and the tooltip measures the option
 * where it is drawn: a component's layout effects run after its children's, and placed by the hook the list moved after
 * the tooltip had measured it, so a list opened onto a disabled option left its tooltip by the screen's top-left corner
 * (10 de diciembre de 2026).
 */
function FloatingList({ popupRef, fieldRef, open, children, ...rest }) {
  useFollow(popupRef, open, node => followField(node, fieldRef.current));
  return <div ref={popupRef} hidden={!open} {...rest}>{children}</div>;
}

// The mark of an option that cannot be chosen: a barred circle, beside its label.
function UnavailableMark({ className }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" data-combobox-unavailable="" className={cx('mt-0.5 h-3.5 w-3.5 shrink-0', className)}>
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M3.8 12.2 12.2 3.8" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/**
 * The behaviour of a combobox whose value is always one of its options (WAI-ARIA 1.2 combobox with a listbox popup):
 * the core of Combobox (AVIAM Web) and OccComboboxField (OCC). It returns `{ problem, render, open }`:
 * - `render(field)` draws the control: the text field with its buttons, the floating list, the live region that
 *   announces the list's notices («Sin coincidencias…», `emptyText`), the tooltip of a disabled option and, with `name`,
 *   a hidden input with the value. `field` is what OccField hands its control:
 *   `{ 'aria-describedby', 'aria-invalid' }`.
 * - `problem` is what is wrong with the text in the field («Elige una opción de la lista.»), or null: the wrapper shows
 *   it as the field's error, before its own `error`.
 * - `open` says whether the list is open.
 *
 * Props: `id` (required: the wrappers resolve it), `value`, `onChange(value)` (a value, never an event), `options`,
 * `label` (the text that names the list and the buttons; the wrapper draws the label itself), `placeholder`,
 * `required`, `disabled`, `clearable`, `name`, `emptyText`, `footer`, `allowOther`/`otherLabel`/`otherHint`,
 * `messages` (COMBOBOX_MESSAGES.tu by default), `look` (the classes that paint it), `inputClassName`, `autoFocus`,
 * `aria-label`, `aria-labelledby`, `aria-describedby` and `data-testid` (on the text field).
 *
 * Only an option of the list is ever chosen:
 * - Typing filters by every word, in the label, hint and keywords, without accents or case; the value only as a whole
 *   (it is often an opaque id: comboboxModel.js). A text that names one option exactly (its label, else its value or a
 *   keyword) or that finds a single option makes it the active one.
 * - Enter chooses the active option: the one the arrows or the pointer are on, or the exact or the single match; never
 *   the first of several partial matches, which keep the list open and say how many match.
 * - Tab chooses the option the arrows are on, or the exact match. Leaving the field otherwise chooses only the exact
 *   match. Any other text stays in the field with `problem`, and the value becomes '' (nothing chosen), so a form never
 *   sends an option the field no longer shows; a text that names, or only finds, an option that cannot be chosen says
 *   why. An emptied text clears a `clearable` field and is undone in another.
 * - Esc closes the list and undoes the typing, without reaching the dialog or drawer around the field.
 * A disabled option (`disabled`, with `reason`: a text or a list) is listed and reachable with the arrows, never
 * chosen: its reason is part of its accessible name, and a tooltip beside the list (never over it) shows it while the
 * pointer or the keyboard is on it, or after a tap. Options with a `group` are listed under its heading, in the order
 * the groups first appear. `footer` (for «¿Falta alguien?») sits under the list: a press there keeps the list open, and
 * Tab moves into its controls when there is nothing to choose (Esc there comes back to the field). A value that is not
 * among the options shows an empty field: add it as an option (Contratos lists a legacy billing unit as «heredada»).
 * `required` is announced (`aria-required`); the form checks the value itself, as a typed text is not a value.
 * `options` is prepared again whenever its array changes: memoize a long list.
 */
export function useCombobox({
  id, value, options = EMPTY, onChange, label, placeholder, required = false, disabled = false, clearable = false,
  name, emptyText, footer, allowOther = false, otherLabel = 'Otro', otherHint, messages = COMBOBOX_MESSAGES.tu,
  look = NO_LOOK, inputClassName = '', autoFocus, 'aria-label': ariaLabel, 'aria-labelledby': labelledBy,
  'aria-describedby': ownDescription, 'data-testid': testId,
}) {
  const [open, setOpen] = useState(false);
  // What the person typed, `problem` once it was judged, and `base`: the value it was typed over. A new value from the
  // caller drops it.
  const [draft, setDraft] = useState(null);
  // The option the arrows, the pointer or the typed text are on: `{ key, source: 'keyboard' | 'pointer' | 'auto' }`.
  const [active, setActive] = useState(null);
  const valueKey = String(value ?? '');
  const [seenValue, setSeenValue] = useState(valueKey);
  if (seenValue !== valueKey) {
    setSeenValue(valueKey);
    if (draft && draft.base !== valueKey) setDraft(null);
  }
  const rootRef = useRef(null);
  const fieldRef = useRef(null);
  const inputRef = useRef(null);
  const popupRef = useRef(null);
  // True while there is something to judge when the focus leaves: a typed text, or a list the person browses. A ref,
  // so a blur that follows a Tab in the same task sees that Tab already judged it.
  const pendingRef = useRef(false);

  // A caller may pass only the texts it changes.
  const words = useMemo(() => ({ ...COMBOBOX_MESSAGES.tu, ...messages }), [messages]);
  const prepared = useMemo(() => prepareOptions(options), [options]);
  const other = useMemo(() => (allowOther
    ? { ...prepareOptions([{ value: OTHER_OPTION, label: otherLabel, hint: otherHint }])[0], isOther: true }
    : null), [allowOther, otherLabel, otherHint]);
  const all = other ? [...prepared, other] : prepared;
  const editing = draft && draft.base === valueKey ? draft : null;
  const query = editing ? editing.text : null;
  const problem = editing?.problem ?? null;
  const selected = all.find(option => option.key === valueKey) ?? null;
  const searching = query !== null && query.trim() !== '';
  const matches = searching ? filterOptions(prepared, query) : prepared;
  const sections = sectionsOf(matches);
  const visible = [...sections.flatMap(section => section.options), ...(other ? [other] : [])];
  const indexOf = new Map(visible.map((option, index) => [option.key, index]));
  const activeIndex = open && active ? indexOf.get(active.key) ?? -1 : -1;
  const activeOption = activeIndex >= 0 ? visible[activeIndex] : null;
  const listboxId = `${id}-listbox`;
  const optionId = index => `${id}-option-${index}`;
  const naming = label || ariaLabel || '';

  useEffect(() => {
    if (activeIndex < 0 || active?.source === 'pointer') return;
    inputRef.current?.ownerDocument.getElementById(`${id}-option-${activeIndex}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, active?.source, id]);

  function close() {
    setOpen(false);
    setActive(null);
  }

  function settle() {
    pendingRef.current = false;
  }

  // The option a typed text points at: the one it names exactly, else the only one it finds.
  function suggestion(text) {
    if (!text.trim()) return null;
    const exact = exactOption(all, text);
    if (exact) return { key: exact.key, source: 'auto' };
    const found = filterOptions(prepared, text);
    return found.length === 1 ? { key: found[0].key, source: 'auto' } : null;
  }

  // `how`: 'pointer' opens on the chosen option, if any; 'first' and 'last' (the arrows) also start at an end.
  function openList(how) {
    if (disabled) return;
    pendingRef.current = true;
    setOpen(true);
    const start = selected ? indexOf.get(selected.key) ?? -1 : -1;
    if (how === 'pointer') {
      setActive(start >= 0 ? { key: visible[start].key, source: 'auto' } : null);
      return;
    }
    const index = start >= 0 ? start : how === 'last' ? visible.length - 1 : 0;
    setActive(visible[index] ? { key: visible[index].key, source: 'keyboard' } : null);
  }

  function choose(option) {
    if (!option || option.disabled) return false;
    settle();
    setDraft(null);
    close();
    if (option.key !== valueKey) onChange?.(option.value);
    // A choice made with the pointer while the focus was in the footer brings it back to the field.
    const input = inputRef.current;
    const focused = input?.ownerDocument.activeElement;
    if (input && focused !== input && rootRef.current?.contains(focused)) input.focus();
    return true;
  }

  const refusal = option => fill(words.cannotChoose, {
    label: option.label, reason: reasonSentence(option.reasons) || words.noReason,
  });

  // Judges the text when Enter is pressed (`enter`) or the focus leaves (`tab`, `blur`). Returns what happened.
  function judge(trigger) {
    const picked = activeOption && (trigger === 'enter' || (trigger === 'tab' && active?.source === 'keyboard'));
    if (picked && !activeOption.disabled) return choose(activeOption) ? 'chosen' : 'none';
    if (picked && trigger === 'enter') {
      // Enter on an option that cannot be chosen chooses nothing: its tooltip shows why, and so does a typed text.
      if (query !== null) setDraft({ text: query, problem: refusal(activeOption), base: valueKey });
      return 'blocked';
    }
    if (query === null) {
      if (trigger !== 'enter') { settle(); close(); }
      return 'none';
    }
    const text = query.trim();
    if (!text) {
      settle();
      setDraft(null);
      close();
      if (clearable && valueKey !== '') onChange?.('');
      return 'cleared';
    }
    const exact = exactOption(all, text);
    if (exact && !exact.disabled) return choose(exact) ? 'chosen' : 'none';
    const found = filterOptions(prepared, text);
    const single = found.length === 1 ? found[0] : null;
    // Enter takes a single match; leaving the field takes only an exact one.
    if (!exact && trigger === 'enter' && single && !single.disabled) return choose(single) ? 'chosen' : 'none';
    // A text that points only at an option that cannot be chosen says why.
    const unavailable = exact ?? (single?.disabled ? single : null);
    let message = words.notInList;
    if (unavailable) message = refusal(unavailable);
    else if (found.length > 1) message = fill(words.several, { count: found.length, query: text });
    if (trigger === 'enter') {
      // The list stays open on the text; a disabled match becomes the active option, so its tooltip shows.
      setDraft({ text: query, problem: message, base: valueKey });
      if (unavailable) setActive({ key: unavailable.key, source: 'auto' });
      return 'rejected';
    }
    settle();
    close();
    setDraft({ text: query, problem: message, base: '' });
    if (valueKey !== '') onChange?.('');
    return 'rejected';
  }

  function moveTo(index) {
    const option = visible[Math.min(Math.max(index, 0), visible.length - 1)];
    if (!option) return;
    pendingRef.current = true;
    setActive({ key: option.key, source: 'keyboard' });
  }

  function move(delta) {
    if (activeIndex < 0) moveTo(delta > 0 ? 0 : visible.length - 1);
    else moveTo(activeIndex + delta);
  }

  const footerHasControls = () => Boolean(popupRef.current?.querySelector('[data-combobox-footer]')
    ?.querySelector(FOCUSABLE));

  // Whether Tab has an option to choose: the one the arrows are on, or the one the text names exactly.
  function tabChooses() {
    if (activeOption && active?.source === 'keyboard') return !activeOption.disabled;
    const exact = query?.trim() ? exactOption(all, query) : null;
    return Boolean(exact && !exact.disabled);
  }

  function onKeyDown(event) {
    // A key that composes a character (an IME) belongs to the composition.
    if (event.nativeEvent?.isComposing) return;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault();
        if (open) move(event.key === 'ArrowDown' ? 1 : -1);
        else if (event.altKey) openList('pointer');
        else openList(event.key === 'ArrowDown' ? 'first' : 'last');
        return;
      case 'Home':
      case 'End':
        if (!open) return;
        event.preventDefault();
        moveTo(event.key === 'Home' ? 0 : visible.length - 1);
        return;
      case 'PageDown':
      case 'PageUp':
        if (!open) return;
        event.preventDefault();
        move(event.key === 'PageDown' ? PAGE : -PAGE);
        return;
      case 'Enter':
        if (!open) {
          // A text that names no option never sends the form: the list opens again on it.
          if (problem) { event.preventDefault(); openList('pointer'); }
          return;
        }
        event.preventDefault();
        if (judge('enter') === 'none') { settle(); close(); }
        return;
      case 'Escape':
        // Closed, Esc belongs to the dialog or the drawer around the field.
        if (!open) return;
        event.preventDefault();
        event.stopPropagation();
        settle();
        setDraft(null);
        close();
        return;
      case 'Tab':
        if (!open && !pendingRef.current) return;
        // With nothing to choose, Tab moves into the footer's controls and the list stays open.
        if (open && !event.shiftKey && !tabChooses() && footerHasControls()) return;
        judge('tab');
        return;
      default:
    }
  }

  function onInput(event) {
    const text = event.target.value;
    pendingRef.current = true;
    setDraft({ text, problem: null, base: valueKey });
    setOpen(true);
    setActive(suggestion(text));
  }

  function onBlur(event) {
    const next = event.relatedTarget;
    if (next && rootRef.current?.contains(next)) return;
    // The window lost the focus (another application): the field keeps it and gets it back.
    if (!next && event.target.ownerDocument.activeElement === event.target) return;
    if (!pendingRef.current) {
      if (open) close();
      return;
    }
    judge('blur');
  }

  // Esc from a control of the footer closes the list and goes back to the field.
  function onRootKeyDown(event) {
    if (event.key !== 'Escape' || !open || event.target === inputRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    settle();
    setDraft(null);
    close();
    inputRef.current?.focus();
  }

  function toggle() {
    if (disabled) return;
    if (open) {
      judge('blur');
      return;
    }
    inputRef.current?.focus();
    openList('pointer');
  }

  function clearValue() {
    settle();
    setDraft(null);
    close();
    if (valueKey !== '') onChange?.('');
    inputRef.current?.focus();
  }

  function keepFocusInList(event) {
    if (event.target instanceof Element && event.target.closest(TEXT_ENTRY)) return;
    event.preventDefault();
  }

  function renderOption(option) {
    const index = indexOf.get(option.key);
    const isActive = index === activeIndex;
    const isSelected = option.key === valueKey;
    return (
      <div key={option.key} id={optionId(index)} role="option" aria-selected={isSelected}
        aria-disabled={option.disabled || undefined} data-active={isActive || undefined} data-value={option.key}
        onMouseMove={() => { if (active?.key !== option.key) setActive({ key: option.key, source: 'pointer' }); }}
        onClick={() => {
          // A tap on a disabled option shows its reason, as a hover does.
          if (option.disabled) setActive({ key: option.key, source: 'pointer' });
          else choose(option);
        }}
        className={cx('flex items-start gap-2', option.disabled ? 'cursor-not-allowed' : 'cursor-pointer', look.option,
          option.isOther && look.other, isActive && look.optionActive, isSelected && look.optionSelected,
          option.disabled && look.optionDisabled)}>
        <span className="min-w-0 flex-1 break-words">{option.label}</span>
        {option.hint ? <>{' '}<span className={cx('shrink-0', look.optionHint)}>{option.hint}</span></> : null}
        {option.disabled ? <>
          <span className="sr-only">
            {`, ${fill(words.unavailableNote, { reason: reasonSentence(option.reasons) || words.noReason })}`}
          </span>
          <UnavailableMark className={look.optionMark} />
        </> : null}
      </div>
    );
  }

  function render(field = {}) {
    const invalid = Boolean(field['aria-invalid']);
    const showClear = clearable && !disabled && (valueKey !== '' || Boolean(query));
    let notice = null;
    if (open && prepared.length === 0 && !other) notice = emptyText ?? words.empty;
    else if (open && searching && matches.length === 0) {
      notice = fill(other ? words.noMatchesOther : words.noMatches, { query: query.trim(), other: otherLabel });
    }
    const tooltipOpen = Boolean(activeOption?.disabled);
    const reasons = activeOption?.reasons ?? EMPTY;
    return (
      <div ref={rootRef} data-combobox="" onBlur={onBlur} onKeyDown={onRootKeyDown} className={cx('relative', look.root)}>
        <div ref={fieldRef} className="relative">
          <input ref={inputRef} id={id} type="text" role="combobox" data-testid={testId} autoComplete="off"
            spellCheck={false} aria-expanded={open} aria-controls={listboxId} aria-autocomplete="list"
            aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
            aria-required={required || undefined} aria-invalid={invalid || undefined} aria-label={ariaLabel}
            aria-labelledby={labelledBy} aria-describedby={joinIds(field['aria-describedby'], ownDescription)}
            placeholder={placeholder} disabled={disabled} autoFocus={autoFocus}
            value={query ?? selected?.label ?? ''} onChange={onInput} onKeyDown={onKeyDown}
            onClick={() => { if (!open) openList('pointer'); }}
            className={cx(look.input, invalid ? look.inputInvalid : look.inputValid, showClear ? 'pr-16' : 'pr-9',
              inputClassName)} />
          <span className="absolute inset-y-0 right-0 flex items-stretch">
            {showClear ? (
              <button type="button" tabIndex={-1} onMouseDown={keepFocus} onClick={clearValue}
                aria-label={naming ? fill(words.clear, { label: naming }) : words.clearBare}
                className={cx('flex w-7 items-center justify-center', look.button)}>
                <ClearIcon />
              </button>
            ) : null}
            <button type="button" tabIndex={-1} disabled={disabled} onMouseDown={keepFocus} onClick={toggle}
              aria-label={naming ? fill(words.toggle, { label: naming }) : words.toggleBare}
              className={cx('flex w-9 items-center justify-center', look.button)}>
              <Chevron open={open} />
            </button>
          </span>
        </div>
        {/* What a screen reader hears of the list's notices: a live region present from the start and outside the list,
            which is hidden while closed, so the first notice is announced too (a region inserted with its text is not).
            It is not role="status", so the screen's own status stays the only one (10 de diciembre de 2026). */}
        <div aria-live="polite" aria-atomic="true" data-combobox-notice="" className="sr-only">{notice ?? ''}</div>
        <FloatingList popupRef={popupRef} fieldRef={fieldRef} open={open} data-combobox-popup=""
          onMouseDown={keepFocusInList}
          className={cx('fixed left-0 top-0 z-overlay flex-col overflow-hidden', open && 'flex', look.popup)}>
          {/* The notice as it is seen; the live region above says it. */}
          {notice ? <p aria-hidden="true" className={look.message}>{notice}</p> : null}
          <div id={listboxId} role="listbox" aria-label={labelledBy ? undefined : naming || undefined}
            aria-labelledby={labelledBy}
            onMouseLeave={() => { if (active?.source === 'pointer') setActive(null); }}
            className={cx('max-h-60 min-h-0 flex-1 overflow-y-auto overscroll-contain', look.list)}>
            {open ? sections.map((section, sectionIndex) => {
              if (section.group === null) {
                return <Fragment key={`options-${sectionIndex}`}>{section.options.map(renderOption)}</Fragment>;
              }
              const headingId = `${id}-group-${sectionIndex}`;
              return (
                <div key={`group-${section.group}`} role="group" aria-labelledby={headingId}>
                  <div role="presentation" id={headingId} className={look.groupLabel}>{section.group}</div>
                  {section.options.map(renderOption)}
                </div>
              );
            }) : null}
            {open && other ? renderOption(other) : null}
          </div>
          {open && footer ? <div data-combobox-footer="" className={look.footer}>{footer}</div> : null}
        </FloatingList>
        <Tooltip id={`${id}-reason`} open={tooltipOpen} avoid={popupRef} className={look.tooltip}
          anchor={() => inputRef.current?.ownerDocument.getElementById(optionId(activeIndex)) ?? null}>
          <p className={look.tooltipTitle}>{words.unavailable}</p>
          {reasons.length > 1 ? (
            <ul className="list-disc pl-4">{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
          ) : <p>{reasons[0] ?? words.noReason}</p>}
        </Tooltip>
        {name ? <input type="hidden" name={name} value={valueKey} disabled={disabled} /> : null}
      </div>
    );
  }

  return { problem, render, open };
}
