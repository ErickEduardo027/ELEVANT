import { useId } from 'react';
import { useLanguage } from '../i18n/LanguageScope';
import { COMBOBOX_MESSAGES, OTHER_OPTION, useCombobox } from './useCombobox';

// The «Otro» option's value: a caller replaces it with its own custom text before saving (Contratos, Servicios).
export { COMBOBOX_MESSAGES, OTHER_OPTION };

// How the AVIAM Web field looks, in the classes of its forms. Each colour class is one the OCC bridge repaints
// (src/styles/occLegacyBridgeMap.js), so the field also reads right on a screen mounted under /admin-occ; a screen of
// the OCC itself uses OccComboboxField (occ-ui/OccField.jsx).
const LOOK = Object.freeze({
  input: 'block w-full rounded-lg border bg-white p-2 text-sm font-normal focus:border-accent-600 focus:outline-none '
    + 'focus:ring-2 focus:ring-accent-600/20 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-surface-dark',
  inputValid: 'border-black/10 dark:border-white/10',
  inputInvalid: 'border-status-danger',
  button: 'text-text-secondary-light hover:text-ink-900 disabled:cursor-not-allowed dark:text-text-secondary-dark '
    + 'dark:hover:text-text-primary-dark',
  popup: 'rounded-lg border border-black/10 bg-white text-ink-900 shadow-lg dark:border-white/10 dark:bg-surface-dark '
    + 'dark:text-text-primary-dark',
  list: 'py-1',
  message: 'px-3 py-2 text-xs font-normal text-text-secondary-light dark:text-text-secondary-dark',
  groupLabel: 'px-3 pb-1 pt-2 text-xs font-semibold text-text-secondary-light dark:text-text-secondary-dark',
  option: 'px-3 py-2 text-sm font-normal',
  optionActive: 'bg-accent-600/10',
  optionSelected: 'font-semibold text-accent-600',
  optionDisabled: 'text-text-secondary-light dark:text-text-secondary-dark',
  optionHint: 'text-xs text-text-secondary-light dark:text-text-secondary-dark',
  optionMark: 'text-text-secondary-light dark:text-text-secondary-dark',
  other: 'border-t border-black/10 dark:border-white/10',
  footer: 'border-t border-black/10 px-3 py-2 text-xs font-normal dark:border-white/10',
  tooltip: 'space-y-1 rounded-lg border border-black/10 bg-white px-3 py-2 text-xs font-normal text-ink-900 shadow-lg '
    + 'dark:border-white/10 dark:bg-surface-dark dark:text-text-primary-dark',
  tooltipTitle: 'font-semibold',
});

/**
 * A field to choose one option of a list by typing or browsing it, in AVIAM Web's forms (WAI-ARIA 1.2 combobox). Its
 * value is always an option of the list, or '' when none is chosen: typing only searches (useCombobox.jsx has the whole
 * behaviour). An OCC screen uses OccComboboxField instead (occ-ui/OccField.jsx), with the same options and props.
 *
 *   <Combobox label="Agente" value={agentId} onChange={setAgentId} clearable footer={<MissingAgents />} options={[
 *     { value: 'a1', label: 'Ana Ruiz', hint: '06:00–14:00', keywords: ['A-1023'], group: 'Disponibles' },
 *     { value: 'a2', label: 'Juan Pérez', group: 'No disponibles', disabled: true,
 *       reason: ['Le falta: licencia de conducir (más de 2 posiciones).', 'Permiso X vencido el 08-dic.'] },
 *   ]} />
 *
 * - `options`: `{ value, label, hint?, group?, disabled?, reason? (a text or a list), keywords? }`.
 * - `onChange(value)` receives the chosen value ('' when cleared, or when the text left in the field names no option).
 * - `label` draws a label with the asterisk of a `required` field; without one, name it with `aria-labelledby` or
 *   `aria-label`. `required` is announced (`aria-required`) either way; `requiredMark={false}` leaves the asterisk out
 *   on a form whose required fields carry none (Gestión Humana, «Estaciones»), so the field still says it is required
 *   to a screen reader without standing out from its neighbours (10 de diciembre de 2026). `hint` describes it; `error` (the form's) and the field's own problem («Elige una opción de la
 *   lista.», which wins while the text names no option) replace the hint and mark it invalid.
 * - `allowOther` adds «Otro» (`otherLabel`, `otherHint`; value OTHER_OPTION) at the end of the list. It is on by
 *   default, as Contratos' «Nombre del servicio» has always had it: a list of fixed choices passes
 *   `allowOther={false}`.
 * - `clearable`, `disabled`, `name` (a hidden input with the value), `placeholder`, `emptyText`, `footer` and
 *   `register` ('tu', the default, or 'usted' for the texts it writes itself) complete it. `id` is the input's; one is
 *   made when absent. `className` goes on the field.
 * - The texts it writes itself follow the language of its LanguageScope, as every translated screen does: English on a
 *   screen of the OCC frame whose account chose English (Agentes de rampa under /admin-occ/users), Spanish everywhere
 *   else, where `register` applies.
 */
export default function Combobox({
  id, label, hint, error, required = false, requiredMark = true, allowOther = true, register = 'tu', className = '',
  ...props
}) {
  const generated = useId();
  const inputId = id ?? `combobox${generated}`;
  const { language } = useLanguage();
  let messages = register === 'usted' ? COMBOBOX_MESSAGES.usted : COMBOBOX_MESSAGES.tu;
  if (language === 'en') messages = COMBOBOX_MESSAGES.en;
  const combobox = useCombobox({ ...props, id: inputId, label, required, allowOther, look: LOOK, messages });
  const message = combobox.problem ?? error;
  const messageId = `${inputId}-message`;
  const described = Boolean(message || hint);
  return (
    <div className={`block text-xs font-semibold ${className}`}>
      {label ? (
        <label htmlFor={inputId}>
          {label}{required && requiredMark ? <span aria-hidden="true" className="ml-0.5 text-status-danger">*</span> : null}
        </label>
      ) : null}
      <div className={label ? 'mt-1' : ''}>
        {combobox.render({ 'aria-describedby': described ? messageId : undefined, 'aria-invalid': message ? true : undefined })}
      </div>
      {described ? (
        // The field's own problem is a new element each time it appears, so a screen reader announces it.
        <p key={combobox.problem ? 'problem' : 'message'} id={messageId} role={combobox.problem ? 'alert' : undefined}
          className={`mt-1 text-xs font-normal ${message ? 'text-status-danger' : 'text-text-secondary-light dark:text-text-secondary-dark'}`}>
          {message || hint}
        </p>
      ) : null}
    </div>
  );
}
