import { useEffect, useRef, useState } from 'react';
import Modal from '../../components/Modal';
import { useTranslation } from '../../i18n/LanguageScope';
import { resetDepartmentUserPassword } from '../../services/departmentGovernanceService';
import { departmentUsersMessages } from './departmentUsersMessages';
import GeneratePasswordField from './GeneratePasswordField';

const fieldClass = 'mt-1 block w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm dark:border-white/10 dark:bg-surface-dark';
// A refusal or a failure is written in danger; a result nobody can confirm, which may have been applied, in warning.
const ALERT_CLASSES = Object.freeze({
  danger: 'rounded-lg border border-status-danger/30 bg-status-danger/10 p-3 text-sm text-status-danger',
  warning: 'rounded-lg border border-status-warning/30 bg-status-warning/10 p-3 text-sm text-ink-900 dark:text-text-primary-dark',
});
const FORM_ID = 'department-reset-form';
const FIELD_ID = 'department-reset-password';
const ALERT_ID = 'department-reset-error';

/**
 * The Problem Details codes of POST governance/departments/{department}/users/{id}/password-reset that the dialog
 * explains in its own words: a weak or blank password, another administrator or another department's account, the
 * caller's own account, an account that is gone, and a concurrent change.
 */
export const RESET_ERROR_CODES = Object.freeze(['password_policy', 'forbidden', 'protected_user', 'not_found', 'version_conflict']);

/**
 * How long the dialog waits for the reset. A stalled API (its serializable transaction retries on SQL contention) would
 * otherwise keep the dialog busy, and unclosable, for minutes; once it stops waiting the result is unknown.
 */
export const RESET_TIMEOUT_MS = 45_000;

/** Answers of a gateway in front of the API: it may or may not have applied the reset. */
const GATEWAY_STATUSES = Object.freeze([502, 503, 504]);

/**
 * Whether a failed reset may have been applied all the same: no answer at all (the connection dropped, perhaps after
 * the request left, or the dialog stopped waiting) or a gateway's answer. The route takes no Idempotency-Key yet, so
 * nobody can ask the API what happened: the dialog says so and re-reads the list.
 */
export function resetIsUnconfirmed(failure, { timedOut = false } = {}) {
  return timedOut || typeof failure?.status !== 'number' || GATEWAY_STATUSES.includes(failure.status);
}

/**
 * What the dialog says about a failed reset, never the server's text. A 5xx the API itself answered is the server's
 * failure, not the connection's (until 10-dic it was the only answer: Identity had no token provider and the reset
 * always failed). When the dialog cannot know the result (resetIsUnconfirmed) it says so, and that the password may
 * already be set for `name`.
 */
export function resetFailureMessage(failure, t, { name = '', timedOut = false } = {}) {
  const status = typeof failure?.status === 'number' ? failure.status : undefined;
  const code = typeof failure?.code === 'string' ? failure.code : undefined;
  const unconfirmed = cause => `${t(`reset.errors.${cause}`, { seconds: RESET_TIMEOUT_MS / 1000 })} ${t('reset.errors.unconfirmed', { name })}`;
  if (timedOut) return unconfirmed('timeout');
  if (status === undefined) return unconfirmed('network');
  if (status === 401) return t('reset.errors.session');
  if (GATEWAY_STATUSES.includes(status)) return unconfirmed('gateway');
  if (status >= 500) return t('reset.errors.server');
  if (status === 429) return t('reset.errors.rate_limited');
  if (code !== undefined && RESET_ERROR_CODES.includes(code)) return t(`reset.errors.${code}`);
  if (status === 403) return t('reset.errors.forbidden');
  if (status === 404) return t('reset.errors.not_found');
  if (status === 409) return t('reset.errors.version_conflict');
  if (status === 400 || status === 422) return t('reset.errors.invalid');
  return t('reset.errors.unknown');
}

/**
 * The answers after which the list on screen may be stale: the account is gone or changed meanwhile, or the reset may
 * have been applied without an answer saying so.
 */
const listIsStale = (failure, timedOut) => resetIsUnconfirmed(failure, { timedOut }) || failure?.status === 404
  || (failure?.status === 409 && failure?.code !== 'protected_user');

// A held button ignores a press, Enter and Space (OccButton): the request on its way is the only one.
const holdPress = event => { event.preventDefault(); };

/**
 * «Restablecer clave» of a department user (L1, 10-dic). Everything it has to say stays in the dialog: why a reset
 * failed (in its words, while the typed password stays for the next attempt), that its result is unknown when no answer
 * came, and, once done, what happens next. One request at a time, for at most RESET_TIMEOUT_MS: while it runs the dialog
 * cannot be closed and sends nothing else, and the focus stays where the keyboard left it (the button is held and the
 * field read-only, never disabled, which would drop the focus to the page); after a failure it goes to the field, which
 * names the reason. `onReset(user)` runs after a reset (the page writes its notice and re-reads the list); `onStale()`
 * when the list on screen may be out of date. The page mounts it per user, so each opening starts empty.
 */
export default function ResetPasswordDialog({ department, user, onClose, onReset, onStale }) {
  const { t } = useTranslation(departmentUsersMessages);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  // The last failure: what the dialog says, and whether it is a result nobody can confirm.
  const [error, setError] = useState(null);
  const [failures, setFailures] = useState(0);
  const [done, setDone] = useState(false);
  const [copy, setCopy] = useState('idle');
  const running = useRef(false);
  const form = useRef(null);
  const closeButton = useRef(null);
  const name = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim();

  // Once done, the form leaves: the focus goes to «Cerrar» instead of being lost with it.
  useEffect(() => { if (done) closeButton.current?.focus(); }, [done]);
  // After a failure the focus goes to the password, which now names the reason: a correction is typed where it belongs.
  useEffect(() => { if (failures > 0) form.current?.elements.namedItem(FIELD_ID)?.focus(); }, [failures]);

  async function submit(event) {
    event.preventDefault();
    if (running.current || done) return;
    running.current = true;
    setBusy(true);
    setError(null);
    const waiting = new AbortController();
    const timer = setTimeout(() => waiting.abort(), RESET_TIMEOUT_MS);
    try {
      await resetDepartmentUserPassword(department, user.id, password, { signal: waiting.signal });
      setDone(true);
      onReset?.(user);
    } catch (failure) {
      const timedOut = waiting.signal.aborted;
      setError({ text: resetFailureMessage(failure, t, { name, timedOut }), unconfirmed: resetIsUnconfirmed(failure, { timedOut }) });
      setFailures(count => count + 1);
      if (listIsStale(failure, timedOut)) onStale?.();
    } finally {
      clearTimeout(timer);
      running.current = false;
      setBusy(false);
    }
  }

  async function copyPassword() {
    try {
      await navigator.clipboard.writeText(password);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  }

  const footer = done ? (
    <div className="flex justify-end gap-2">
      <button type="button" onClick={() => void copyPassword()} className="rounded-lg border border-accent-600 px-4 py-2 text-sm font-semibold text-accent-600">
        {copy === 'copied' ? t('reset.copied') : copy === 'failed' ? t('reset.copyFailed') : t('reset.copy')}
      </button>
      <button ref={closeButton} type="button" onClick={onClose} className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white">{t('reset.close')}</button>
    </div>
  ) : (
    <div className="flex justify-end gap-2">
      <button type="button" disabled={busy} onClick={onClose} className="rounded-lg border px-4 py-2 text-sm disabled:opacity-50">{t('common.cancel')}</button>
      <button type="submit" form={FORM_ID} aria-disabled={busy || undefined} onClick={busy ? holdPress : undefined}
        className={`rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white${busy ? ' cursor-wait opacity-60' : ''}`}>
        {busy ? t('reset.submitting') : t('reset.submit')}
      </button>
    </div>
  );

  return (
    <Modal open onClose={busy ? () => {} : onClose} busy={busy} title={t('reset.title', { name })} footer={footer}>
      {done ? (
        <p role="status" className="rounded-lg border border-status-success/30 bg-status-success/10 p-3 text-sm text-ink-900 dark:text-text-primary-dark">
          {t('reset.done', { name })}
        </p>
      ) : (
        <form ref={form} id={FORM_ID} className="space-y-3" aria-busy={busy || undefined} onSubmit={submit}>
          <p>{t('reset.description', { name })}</p>
          {error && (
            <p id={ALERT_ID} role="alert" data-tone={error.unconfirmed ? 'warning' : 'danger'}
              className={ALERT_CLASSES[error.unconfirmed ? 'warning' : 'danger']}>{error.text}</p>
          )}
          <GeneratePasswordField fieldClassName="text-sm font-semibold" inputClassName={fieldClass} label={t('reset.newPassword')}
            id={FIELD_ID} value={password} onChange={setPassword} readOnly={busy} describedBy={error ? ALERT_ID : undefined} />
        </form>
      )}
    </Modal>
  );
}
