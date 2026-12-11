'use client';

import { useId, useMemo } from 'react';
import { useCombobox } from '../../components/useCombobox';
import { useTranslation } from '../../i18n/LanguageScope';
import { occUiMessages } from './occUiMessages';

/** The controls a field can hold: a one-line input, a list to choose from, or a text of several lines. */
export const OCC_CONTROL_KINDS = Object.freeze(['input', 'select', 'textarea']);

// The well of a control (design A.1 and H.2): the field token inside a strong joint, plain text and a faint
// placeholder, on the 4 px control radius. A one-line control is 32 px high, 44 px on a touch screen; a text of several
// lines grows with its rows. An invalid control keeps the red joint of the OCC, also outside the legacy bridge.
const CONTROL = 'min-w-0 rounded border border-occ-line-strong bg-occ-field px-2 text-sm text-occ-text '
  + 'placeholder:text-occ-faint disabled:cursor-not-allowed disabled:border-occ-line disabled:text-occ-faint '
  + 'aria-[invalid=true]:border-occ-danger';
const ONE_LINE = 'h-8 [@media(pointer:coarse)]:h-11';
const MULTI_LINE = 'py-1.5';
// The error under a control: secondary size, in the red of the OCC (4.5:1 on every surface a field sits on).
const ERROR = 'text-xs font-medium text-occ-danger';
// An error that floats under its control (`errorPlacement="float"`, QA of 2026-11-28, POS-11): a flat slab over what is
// below, so a bar keeps its height when the error shows.
const FLOAT_ERROR = 'absolute left-0 top-full z-20 mt-1 max-w-[min(28rem,90vw)] rounded border border-occ-line '
  + 'bg-occ-panel-float px-2 py-1';

/**
 * The classes of an OCC control of a `kind` (`input`, `select` or `textarea`), for a control that is not inside an
 * OccField, such as the inline edit rows of a register. It sets no width: a field stretches it, a row gives it one.
 * An unknown kind throws.
 */
export function occControlClass({ kind = 'input' } = {}) {
  if (!OCC_CONTROL_KINDS.includes(kind)) throw new RangeError(`Unknown OCC control kind: ${String(kind)}`);
  return `${CONTROL} ${kind === 'textarea' ? MULTI_LINE : ONE_LINE}`;
}

const joinIds = (...ids) => ids.filter(Boolean).join(' ') || undefined;

/**
 * A form field of the OCC (design F): its label, its control, an optional hint and an optional error.
 * - The label is a `label` for the control with exactly the text given: no asterisk and no «(obligatorio)», since
 *   tests and the cycle E2E find controls by their exact name. A required control says so with `required`.
 * - `children(control)` draws the control: `control` is `{ id, 'aria-describedby', 'aria-invalid' }`, to spread on
 *   it. `id` is the caller's or a generated one.
 * - `hint` is secondary text under the control, and describes it.
 * - `error` is a message of its own with `role="alert"` (`data-occ-field-error`): it describes the control and marks
 *   it `aria-invalid`. It never takes the class of the system's validation messages, `form-validation-message`: the
 *   observer that app/layout.jsx installs on every route (src/components/formValidation.js) removes each message of
 *   that class that none of its own fields names, so it would take this one away, and React would then fail to remove
 *   it when the error clears.
 * `errorPlacement` is `flow` (default: the error takes a line under the control), `float` (it floats under the
 * control, over what follows, so the field never changes height) or `below` (QA of 2026-11-29: it floats under the
 * nearest positioned box around the field, such as a bar floating over a map, so it covers none of the bar's own
 * buttons, even those a narrow bar wraps under the field: Mapa de posiciones' search).
 * `className` goes on the field.
 */
export default function OccField({ id, label, hint, error, errorPlacement = 'flow', className = '', children }) {
  const generated = useId();
  const controlId = id ?? `occ-field${generated}`;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const control = { id: controlId, 'aria-describedby': joinIds(hintId, errorId), 'aria-invalid': error ? true : undefined };
  const floats = errorPlacement === 'float' || errorPlacement === 'below';
  return (
    <div data-occ-field="" className={`${errorPlacement === 'float' ? 'relative ' : ''}flex min-w-0 flex-col gap-1 ${className}`}>
      <label htmlFor={controlId} className="text-xs font-medium text-occ-muted">{label}</label>
      {children(control)}
      {hint ? <p id={hintId} className="text-xs text-occ-muted">{hint}</p> : null}
      {error ? <p id={errorId} role="alert" data-occ-field-error="" data-occ-field-error-placement={errorPlacement}
        className={floats ? `${ERROR} ${FLOAT_ERROR}` : ERROR}>{error}</p> : null}
    </div>
  );
}

// The props a helper keeps for the field; everything else belongs to its control. A caller's own description is
// kept next to the field's.
function controlProps(field, { controlClassName = '', 'aria-describedby': describedBy, ...props }, kind) {
  return {
    ...props,
    ...field,
    'aria-describedby': joinIds(field['aria-describedby'], describedBy),
    'aria-invalid': field['aria-invalid'] ?? props['aria-invalid'],
    className: `${occControlClass({ kind })} ${controlClassName}`,
  };
}

/** A one-line field: every prop but `label`, `hint`, `error`, `id` and `className` reaches its `input`. */
export function OccTextField({ id, label, hint, error, className, type = 'text', ...props }) {
  return (
    <OccField id={id} label={label} hint={hint} error={error} className={className}>
      {field => <input type={type} {...controlProps(field, props, 'input')} />}
    </OccField>
  );
}

/** A field to choose from a list: its `option` children and every other prop reach its `select`. */
export function OccSelectField({ id, label, hint, error, className, children, ...props }) {
  return (
    <OccField id={id} label={label} hint={hint} error={error} className={className}>
      {field => <select {...controlProps(field, props, 'select')}>{children}</select>}
    </OccField>
  );
}

/** A field of several lines (three by default): every other prop reaches its `textarea`. */
export function OccTextareaField({ id, label, hint, error, className, rows = 3, ...props }) {
  return (
    <OccField id={id} label={label} hint={hint} error={error} className={className}>
      {field => <textarea rows={rows} {...controlProps(field, props, 'textarea')} />}
    </OccField>
  );
}

// The texts OccComboboxField writes itself (occUiMessages `combobox`), in the screen's language.
const COMBOBOX_TEXTS = Object.freeze(Object.keys(occUiMessages.es.combobox));

// How an OCC combobox looks (design F, 10 de diciembre de 2026), on occ tokens only: the well of OccTextField, its two
// buttons in the muted ink, and a list on the raised slab with a strong joint and the overlay radius, flat as
// OccPopover's panel. The active option takes the cyan tint of a selection; one that cannot be chosen keeps the
// secondary ink, legible, with its barred mark. The tooltip that explains it is the floating slab of the OCC.
const OCC_COMBOBOX_LOOK = Object.freeze({
  input: `${occControlClass({ kind: 'input' })} w-full`,
  button: 'text-occ-muted hover:text-occ-text disabled:cursor-not-allowed disabled:text-occ-faint',
  popup: 'rounded-[var(--occ-radius-overlay)] border border-occ-line-strong bg-occ-panel-raised text-occ-text',
  list: 'py-1',
  message: 'px-2 py-1.5 text-xs text-occ-muted',
  groupLabel: 'px-2 pb-1 pt-2 text-xs font-medium text-occ-muted',
  option: 'px-2 py-1.5 text-sm text-occ-text',
  optionActive: 'bg-occ-accent-soft',
  optionSelected: 'font-semibold',
  optionDisabled: 'text-occ-muted',
  optionHint: 'text-xs text-occ-muted',
  optionMark: 'text-occ-muted',
  other: 'border-t border-occ-line',
  footer: 'border-t border-occ-line px-2 py-1.5 text-xs text-occ-muted',
  tooltip: 'space-y-1 rounded-[var(--occ-radius-overlay)] border border-occ-line-strong bg-occ-panel-float px-2 py-1.5 '
    + 'text-xs text-occ-text',
  tooltipTitle: 'font-semibold',
});

/**
 * A field to choose one option of a list by typing or browsing it (10 de diciembre de 2026): OccField's label, hint
 * and error around the combobox of src/components/useCombobox.jsx, painted with occ tokens and speaking the screen's
 * language. Where a select would offer a long list, or one with options that cannot be chosen, this says why.
 *
 *   <OccComboboxField label="Agente" value={agentId} onChange={setAgentId} placeholder="Nombre o número"
 *     options={agents} footer={<MissingAgents />} clearable />
 *
 * - `options`: `{ value, label, hint?, group?, disabled?, reason? (a text or a list), keywords? }`. A disabled option
 *   stays listed and reachable with the arrows, and is never chosen: its reason is in its accessible name and in a
 *   tooltip beside the list while the pointer or the keyboard is on it. `group` lists it under that heading
 *   («Disponibles», «No disponibles»), in the order the groups first appear.
 * - `onChange(value)` receives a value, never an event: '' when cleared, or when the text left in the field names no
 *   option, which then shows «Elige una opción de la lista.» as the field's error (before `error`).
 * - `label`, `hint`, `error`, `id` and `className` are OccField's (the label is the control's exact name). Every
 *   other prop reaches the combobox: `placeholder`, `required`, `disabled`, `clearable`, `name`, `emptyText`,
 *   `footer` (under the list; Tab reaches its controls), `allowOther`, `inputClassName`, `autoFocus` and
 *   `data-testid`. Only an option of the list is ever chosen (useCombobox.jsx describes Enter, Tab and Esc).
 */
export function OccComboboxField({ id, label, hint, error, className, ...props }) {
  const generated = useId();
  const controlId = id ?? `occ-field${generated}`;
  const { t } = useTranslation(occUiMessages);
  const messages = useMemo(() => Object.fromEntries(COMBOBOX_TEXTS.map(key => [key, t(`combobox.${key}`)])), [t]);
  const combobox = useCombobox({ ...props, id: controlId, label, messages, look: OCC_COMBOBOX_LOOK });
  return (
    <OccField id={controlId} label={label} hint={hint} error={combobox.problem ?? error} className={className}>
      {field => combobox.render(field)}
    </OccField>
  );
}
