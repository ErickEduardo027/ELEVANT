import { useState } from 'react';
import './PasswordField.css';

/** Vertical margin utilities (`mt-1`, `sm:my-2`, `-mt-px`…) among the input's classes. */
const VERTICAL_MARGIN = /^(?:[\w-]+:)*-?m[tby]?-/;

/**
 * Splits the input's classes: its vertical margin goes on the box that holds the input and the eye, so the input's row
 * of that box is exactly as tall as the input and the eye, centred on the row (PasswordField.css), is centred on it.
 */
export function splitInputClasses(inputClassName = '') {
  const tokens = inputClassName.split(/\s+/).filter(Boolean);
  return {
    box: tokens.filter(token => VERTICAL_MARGIN.test(token)).join(' '),
    input: tokens.filter(token => !VERTICAL_MARGIN.test(token)).join(' '),
  };
}

/**
 * Password input with a show/hide eye. The eye is anchored to the input's own row of the box, never to the whole box:
 * the validation layer (formValidation.js) inserts its message right after the input, inside the box, and an eye
 * centred on the box would slide towards the message.
 */
export default function PasswordField({ label, id, fieldClassName = '', labelClassName = '', inputClassName = '', showVerb = 'Mostrar', hideVerb = 'Ocultar', ...inputProps }) {
  const [visible, setVisible] = useState(false);
  const classes = splitInputClasses(inputClassName);
  return <div className={fieldClassName}>
    <label htmlFor={id} className={labelClassName}>{label}</label>
    <div className={['elevant-password-field', classes.box].filter(Boolean).join(' ')}>
      <input {...inputProps} id={id} type={visible ? 'text' : 'password'} className={[classes.input, 'elevant-password-field__input'].filter(Boolean).join(' ')} />
      <button type="button" className="elevant-password-field__toggle" aria-label={`${visible ? hideVerb : showVerb} ${label.toLowerCase()}`} aria-pressed={visible} onClick={() => setVisible(value => !value)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
          <circle cx="12" cy="12" r="3" />
          {!visible && <path d="M3 3 21 21" />}
        </svg>
      </button>
    </div>
  </div>;
}
