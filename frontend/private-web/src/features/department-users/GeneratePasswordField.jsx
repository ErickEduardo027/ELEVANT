import { useState } from 'react';
import PasswordField from '../../components/PasswordField';
import { withRule } from '../../components/formValidation';
import { useTranslation } from '../../i18n/LanguageScope';
import { departmentUsersMessages } from './departmentUsersMessages';
import { PASSWORD_MIN_LENGTH, passwordPolicyProblem } from './passwordPolicy';
import { generateTemporaryPassword } from './temporaryPassword';
import { PASSWORD_PATTERN } from './useDepartmentGovernance';

/**
 * Temporary password input with "generate" and "copy"; the value only lives in the form state. The policy is written
 * under the field, and a password that misses it says what it still needs (passwordPolicy.js) instead of the bare hint.
 * `readOnly` holds the value while a form sends it: the field keeps the focus (a disabled one would drop it to the
 * page) and «Generar contraseña» waits. `describedBy` names more of the form's text about the field, such as why a send
 * failed; it is read before the policy.
 */
export default function GeneratePasswordField({ id, value, onChange, label, fieldClassName, inputClassName, readOnly = false, describedBy }) {
  const { t } = useTranslation(departmentUsersMessages);
  const [copied, setCopied] = useState(false);
  const hintId = `${id}-hint`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="space-y-2">
      <PasswordField fieldClassName={fieldClassName} inputClassName={inputClassName} label={label ?? t('password.label')} id={id} required
        minLength={PASSWORD_MIN_LENGTH} pattern={PASSWORD_PATTERN} title={t('password.hint')}
        aria-describedby={describedBy ? `${describedBy} ${hintId}` : hintId} autoComplete="new-password" value={value}
        readOnly={readOnly || undefined} ref={withRule(passwordPolicyProblem(value, t))}
        onChange={event => { setCopied(false); onChange(event.target.value); }} />
      <p id={hintId} className="text-xs text-text-secondary-light dark:text-text-secondary-dark">{t('password.hint')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={readOnly} onClick={() => { setCopied(false); onChange(generateTemporaryPassword()); }}
          className="min-h-[36px] rounded-lg border border-accent-600 px-3 text-xs font-semibold text-accent-600 disabled:opacity-50">{t('password.generate')}</button>
        <button type="button" disabled={!value} onClick={() => void copy()}
          className="min-h-[36px] rounded-lg border border-black/10 px-3 text-xs font-semibold disabled:opacity-50 dark:border-white/10">{copied ? t('password.copied') : t('password.copy')}</button>
        <span className="text-xs text-text-secondary-light dark:text-text-secondary-dark">{t('password.delivery')}</span>
      </div>
    </div>
  );
}
