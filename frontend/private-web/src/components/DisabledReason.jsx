import { reasonList } from './reasonList';

/**
 * Why a button cannot act now, written next to it: a disabled button never stays silent (10 de diciembre de 2026). It
 * draws nothing while `reason` is empty, so a screen can always render it. The button names it with
 * `aria-describedby`, as ReasonField does for its counter, so a screen reader says the reason with the button:
 *
 *   const reasonId = useId();
 *   const missing = [!agentId && 'Elige un agente.', !stands.length && 'Elige al menos una posición.'];
 *   const blocked = hasReason(missing);
 *   <button type="submit" disabled={blocked} aria-describedby={blocked ? reasonId : undefined}>Asignar</button>
 *   <DisabledReason id={reasonId} reason={missing} />
 *
 * `reason` is a text or a list (reasonList.js: empty, false and repeated items are left out): one reason is a line,
 * several a list. `className` goes on that element, after its own classes. An OccButton takes `disabledReason` instead.
 */
export default function DisabledReason({ id, reason, className = '' }) {
  const reasons = reasonList(reason);
  if (reasons.length === 0) return null;
  const look = `text-xs font-normal text-text-secondary-light dark:text-text-secondary-dark ${className}`;
  if (reasons.length === 1) return <p id={id} data-disabled-reason="" className={look}>{reasons[0]}</p>;
  return (
    <ul id={id} data-disabled-reason="" className={`list-disc space-y-0.5 pl-4 ${look}`}>
      {reasons.map(text => <li key={text}>{text}</li>)}
    </ul>
  );
}
