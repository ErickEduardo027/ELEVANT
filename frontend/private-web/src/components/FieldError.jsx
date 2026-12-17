/**
 * The message of a field a form checks itself (fieldRules.js), drawn like the validation layer's own messages
 * (formValidation.js): under the field, in the danger color, announced as an alert. The field points at it with
 * `aria-describedby={id}` and `aria-invalid`; see `fieldErrorProps`.
 */
export default function FieldError({ id, message }) {
  if (!message) return null;
  return <p id={id} role="alert" className="form-validation-message">{message}</p>;
}

/** The ARIA attributes of a field whose message `FieldError` draws with `id`; none while the field holds. */
export function fieldErrorProps(id, message) {
  return message ? { 'aria-invalid': true, 'aria-describedby': id } : {};
}
