import { useEffect, useRef, useState } from 'react';
import Modal from '../../components/Modal';
import { useTranslation } from '../../i18n/LanguageScope';
import { resetDepartmentUserPassword } from '../../services/departmentGovernanceService';
import { departmentUsersMessages } from './departmentUsersMessages';
import GeneratePasswordField from './GeneratePasswordField';

const fieldClass = 'mt-1 block w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm dark:border-white/10 dark:bg-surface-dark';
const alertClass = 'rounded-lg border border-status-danger/30 bg-status-danger/10 p-3 text-sm text-status-danger';

/**
 * The Problem Details codes of POST governance/departments/{department}/users/{id}/password-reset that the dialog
 * explains in its own words: a weak or blank password, another administrator or another department's account, the
 * caller's own account, an account that is gone, and a concurrent change.
 */
export const RESET_ERROR_CODES = Object.freeze(['password_policy', 'forbidden', 'protected_user', 'not_found', 'version_conflict']);

/**
 * What the dialog says about a failed reset, never the server's text. A 5xx is the server's failure, not the
 * connection's (until 10-dic it was the only answer: Identity had no token provider and the reset always failed); only
 * an error without a status (no answer at all) asks to check the connection.
 */
export function resetFailureMessage(failure, t) {
  const status = typeof failure?.status === 'number' ? failure.status : undefined;
  const code = typeof failure?.code === 'string' ? failure.code : undefined;
  if (status === undefined) return t('reset.errors.network');
  if (status === 401) return t('reset.errors.session');
  if (status >= 500) return t('reset.errors.server');
  if (status === 429) return t('reset.errors.rate_limited');
  if (code !== undefined && RESET_ERROR_CODES.includes(code)) return t(`reset.errors.${code}`);
  if (status === 403) return t('reset.errors.forbidden');
  if (status === 404) return t('reset.errors.not_found');
  if (status === 409) return t('reset.errors.version_conflict');
  if (status === 400 || status === 422) return t('reset.errors.invalid');
  return t('reset.errors.unknown');
}

/** The answers after which the list on screen is stale: the account is gone or changed meanwhile. */
const listIsStale = failure => failure?.status === 404 || (failure?.status === 409 && failure?.code !== 'protected_user');

/**
 * «Restablecer clave» of a department user (L1, 10-dic). Everything it has to say stays in the dialog: why a reset
 * failed (in its words, while the typed password stays for the next attempt) and, once done, what happens next. One
 * request at a time: while it runs the dialog is busy, cannot be closed and sends nothing else. `onReset(user)` runs
 * after a reset (the page writes its notice and re-reads the list); `onStale()` when the answer says the list is out of
 * date. The page mounts it per user, so each opening starts empty.
 */
export default function ResetPasswordDialog({ department, user, onClose, onReset, onStale }) {
  const { t } = useTranslation(departmentUsersMessages);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [copy, setCopy] = useState('idle');
  const running = useRef(false);
  const closeButton = useRef(null);
  const name = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim();

  // Once done, the form leaves: the focus goes to «Cerrar» instead of being lost with it.
  useEffect(() => { if (done) closeButton.current?.focus(); }, [done]);

  async function submit(event) {
    event.preventDefault();
    if (running.current || done) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await resetDepartmentUserPassword(department, user.id, password);
      setDone(true);
      onReset?.(user);
    } catch (failure) {
      setError(resetFailureMessage(failure, t));
      if (listIsStale(failure)) onStale?.();
    } finally {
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
      <button type="submit" form="department-reset-form" disabled={busy} className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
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
        <form id="department-reset-form" className="space-y-3" aria-busy={busy || undefined} onSubmit={submit}>
          <p>{t('reset.description', { name })}</p>
          {error && <p role="alert" className={alertClass}>{error}</p>}
          <fieldset disabled={busy} className="min-w-0">
            <GeneratePasswordField fieldClassName="text-sm font-semibold" inputClassName={fieldClass} label={t('reset.newPassword')}
              id="department-reset-password" value={password} onChange={setPassword} />
          </fieldset>
        </form>
      )}
    </Modal>
  );
}
