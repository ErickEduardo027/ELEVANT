import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPrivateWebAccountChangeObserver } from '../../../services/accountChangeObserver';
import { useOptionalOccShellChannel } from '../../admin-occ/shell/occShellContext';
import { getRampProfiles, saveRampProfile, uploadCommercialMedia } from '../../../services/commercialGovernanceApi';
import Combobox from '../../../components/Combobox';
import FileDropField from '../../../components/FileDropField';
import PrivateMediaImage from '../../../components/PrivateMediaImage';
import { useTranslation } from '../../../i18n/LanguageScope';
import { rampProfilesPanelMessages } from './rampProfilesPanelMessages';
import { NO_SUPERVISOR, supervisorChoiceMessages, supervisorFieldError, supervisorOptions } from './supervisorChoice';
import { businessToday } from '../../../services/businessDay';
import { sortByName } from './sortByName';
import { createCommandKeyHolder } from '../../../services/commandKeys';
import { isServerFailure, problemReference } from '../../../services/problemMessages';

const blank = () => ({ firstName: '', lastName: '', employeeNumber: '', category: '',
  hireDate: '', isActive: true, stationIds: [], terminalIds: [],
  supervisorProfileId: NO_SUPERVISOR, avatarMediaUrl: null, expectedVersion: null });

/** Message key of each refusal of a save by its Problem Details code; the server title is never shown. */
const SAVE_ERRORS = Object.freeze({
  // Deactivating ends the agent's ramp duty, which an operation in progress or returned refuses (2-N06).
  agent_has_operation_in_progress: 'errors.operationInProgress',
  version_conflict: 'errors.changed',
  idempotency_conflict: 'errors.changed',
  expected_version_required: 'errors.changed',
  ramp_profile_conflict: 'errors.changed',
  employee_record_mismatch: 'errors.recordChanged',
  employee_terminated: 'errors.employeeTerminated',
  employee_number_in_use: 'errors.employeeNumberInUse',
  stations_invalid: 'errors.stationsInvalid',
  terminals_invalid: 'errors.terminalsInvalid',
  supervisor_invalid: 'errors.supervisorInvalid',
  supervisor_cycle: 'errors.supervisorCycle',
  avatar_invalid: 'errors.avatarInvalid',
  invalid_ramp_profile: 'errors.invalid',
  not_found: 'errors.notFound',
});
const STATUS_ERRORS = Object.freeze({ 400: 'errors.invalid', 401: 'errors.session', 403: 'errors.forbidden',
  404: 'errors.notFound', 409: 'errors.changed', 429: 'errors.tooMany' });
/** The profile moved on: the editor re-reads it before a new intent. */
const REREAD = new Set(['errors.changed', 'errors.recordChanged', 'errors.notFound']);

/**
 * A code first, then the status. After a 5xx, or without an answer, the result is uncertain and the retry keeps the key
 * (10-dic: only the call without an answer speaks of the connection); any other refusal is the server's.
 */
function saveError(failure) {
  const code = typeof failure?.code === 'string' ? failure.code : '';
  if (Object.prototype.hasOwnProperty.call(SAVE_ERRORS, code)) return SAVE_ERRORS[code];
  const status = typeof failure?.status === 'number' ? failure.status : null;
  if (status === null || status === 408) return 'errors.save';
  if (isServerFailure(failure)) return 'errors.saveServer';
  return STATUS_ERRORS[status] ?? 'errors.rejected';
}

/** Why the directory could not be read: no answer is the connection, a 5xx the server (10-dic). */
function refreshError(failure) {
  const status = typeof failure?.status === 'number' ? failure.status : null;
  if (status === null || status === 408) return 'errors.refresh';
  if (isServerFailure(failure)) return 'errors.refreshServer';
  return status === 403 ? 'errors.refreshForbidden' : status === 429 ? 'errors.tooMany' : 'errors.rejected';
}

/** The photo was not uploaded, so the profile was not sent. */
const photoError = failure => (failure?.code === 'media_rejected' ? 'errors.photoRejected' : 'errors.photoFailed');

function accountStatusKey(profile) {
  if (!profile.hasAccount) return 'account.none';
  if (profile.accountStatus === 'Active') return 'account.active';
  if (['Disabled', 'Blocked'].includes(profile.accountStatus)) return 'account.disabled';
  if (['PendingActivation', 'InvitationSent'].includes(profile.accountStatus))
    return 'account.pending';
  return 'account.unknown';
}

/**
 * Operational profiles of ramp agents. Human Resources consults them; the
 * Operations administrator maintains them (`canEdit`). New agents are requested
 * by Operations and created when Human Resources validates the request.
 * `lead` is drawn inside the page, after its heading and before the directory:
 * Human Resources puts «¿Puede operar?» there (N37).
 */
export default function RampProfilesPanel({ canEdit = false, embedded = false, stationFilter = null, lead = null }) {
  const { t } = useTranslation(rampProfilesPanelMessages);
  const { t: tSupervisor } = useTranslation(supervisorChoiceMessages);
  const supervisorFieldId = useId();
  const [catalog, setCatalog] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [avatar, setAvatar] = useState(null);
  // Message keys, translated at render time so a language change also applies to them.
  const [error, setErrorKey] = useState('');
  // The reference support looks up, when a 5xx brought one.
  const [reference, setReference] = useState(null);
  const setError = useCallback((key, failure = null) => {
    setErrorKey(key);
    setReference(isServerFailure(failure) ? problemReference(failure) : null);
  }, []);
  const [notice, setNotice] = useState('');
  const requestVersion = useRef(0);
  // One Idempotency-Key per save intent (2-N06), and the photo that intent uploaded: a retry after an uncertain
  // answer sends the same body with the same key, so the server answers the first save.
  const intent = useRef(createCommandKeyHolder());
  const uploaded = useRef(null);
  /** Re-reads the directory; answers the catalog it shows, or null. */
  const refresh = useCallback(async () => {
    const request = ++requestVersion.current;
    try {
      const nextCatalog = await getRampProfiles();
      if (request !== requestVersion.current) return null;
      setCatalog(nextCatalog);
      setError('');
      return nextCatalog;
    } catch (failure) {
      if (request !== requestVersion.current) return null;
      setCatalog(null);
      setError(refreshError(failure), failure);
      return null;
    }
  }, [setError]);
  useEffect(() => {
    void refresh();
    return () => { requestVersion.current += 1; };
  }, [refresh]);
  // Inside the OCC frame it hears the shell's single observer; only outside it does it open one of its own.
  const subscribe = useOptionalOccShellChannel()?.subscribe;
  useEffect(() => {
    const onChange = () => { void refresh(); };
    const observer = subscribe ? null : createPrivateWebAccountChangeObserver(resources => {
      if (resources.some(resource => ['ramp_profiles', 'department_users'].includes(resource))) onChange();
    });
    const unsubscribe = subscribe ? subscribe(['ramp_profiles', 'department_users'], onChange) : null;
    void observer?.start().catch(() => {});
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    const poll = window.setInterval(() => void refresh(), 25_000);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      unsubscribe?.();
      void observer?.stop();
    };
  }, [refresh, subscribe]);
  useEffect(() => {
    if (!editingId || catalog?.profiles.some(profile => profile.id === editingId)) return;
    setEditingId(null);
    setForm(blank());
    setAvatar(null);
    uploaded.current = null;
    intent.current.reset();
  }, [catalog, editingId]);

  // The supervisor field's options: who can supervise the agent being edited, and why each other agent cannot.
  const directory = catalog?.profiles;
  const persistedSupervisorId = directory?.find(profile => profile.id === editingId)?.supervisorProfileId;
  const supervisorChoices = useMemo(() => supervisorOptions({ profiles: directory, editingId, persistedSupervisorId,
    noSupervisorLabel: t('noSupervisor'), inactiveLinkedHint: t('inactiveSupervisor'), t: tSupervisor }),
  [directory, editingId, persistedSupervisorId, t, tSupervisor]);
  // Why the field cannot be saved, under it: no option at all (even once the field drops its own problem), or one
  // that cannot be chosen.
  const supervisorError = supervisorFieldError(supervisorChoices, form.supervisorProfileId,
    { t: tSupervisor, noSupervisorLabel: t('noSupervisor') });

  function edit(profile) {
    setAvatar(null);
    uploaded.current = null;
    intent.current.reset();
    setEditingId(profile.id);
    setForm({ firstName: profile.firstName, lastName: profile.lastName,
      employeeNumber: profile.employeeNumber, category: profile.category,
      hireDate: profile.hireDate, isActive: profile.isActive,
      stationIds: profile.stations.map(station => station.id),
      terminalIds: profile.terminals?.map(terminal => terminal.id) ?? [],
      supervisorProfileId: profile.supervisorProfileId ?? NO_SUPERVISOR,
      avatarMediaUrl: profile.avatarMediaUrl ?? null,
      // The version the server compares: a save of a profile that changed meanwhile is refused.
      expectedVersion: profile.version ?? null });
    setNotice('');
  }
  function close() {
    setEditingId(null); setForm(blank()); setAvatar(null);
    uploaded.current = null;
    intent.current.reset();
  }
  async function uploadedAvatar(file) {
    if (uploaded.current?.file !== file)
      uploaded.current = { file, url: (await uploadCommercialMedia('avatar', file)).url };
    return uploaded.current.url;
  }
  async function save(event) {
    event.preventDefault();
    setError(''); setNotice('');
    if (!form.stationIds.length) { setError('errors.noStation'); return; }
    if (form.isActive && catalog?.availableTerminals && !form.terminalIds.length) {
      setError('errors.noTerminal'); return;
    }
    // A supervisor field whose text names nobody, or names someone who cannot supervise, says why next to it: the save
    // waits there instead of clearing or sending it.
    if (supervisorError) {
      document.getElementById(supervisorFieldId)?.focus();
      return;
    }
    setBusy(true);
    try {
      const values = { ...form,
        supervisor: { id: form.supervisorProfileId === NO_SUPERVISOR ? null : form.supervisorProfileId } };
      delete values.supervisorProfileId;
      if (!catalog?.availableTerminals) delete values.terminalIds;
      if (avatar) {
        try { values.avatarMediaUrl = await uploadedAvatar(avatar); } catch (failure) {
          setError(photoError(failure), failure);
          return;
        }
      }
      await intent.current.run('saveRampProfile', [editingId, values], key =>
        saveRampProfile(editingId, values, key));
      setNotice('saved');
      close();
      await refresh();
    } catch (failure) {
      const message = saveError(failure);
      // A 409 means re-reading before a new intent: the form takes the profile as it is now.
      if (REREAD.has(message)) {
        const next = await refresh();
        if (!next) return;
        const current = next.profiles.find(profile => profile.id === editingId);
        if (current) edit(current);
      }
      setError(message, failure);
    }
    finally { setBusy(false); }
  }
  const showForm = canEdit && editingId;
  return <div className={embedded ? 'space-y-5' : 'mx-auto max-w-[1440px] 3xl:max-w-[1760px] space-y-5'}>
    {!embedded && <header><p className="text-xs font-bold uppercase tracking-[.18em] text-signal-500">{t('eyebrow')}</p>
      <h1 className="mt-1 text-2xl font-bold">{t('title')}</h1>
      <p className="mt-1 text-sm text-text-secondary-light">{t('description')}</p></header>}
    {lead}
    {notice && <p role="status" className="rounded-lg bg-status-success/10 p-3 text-sm">{t(notice)}</p>}
    {error && <p role="alert" className="rounded-lg bg-status-danger/10 p-3 text-sm">{t(error)}
      {reference && ` ${t('errors.reference', { reference })}`}</p>}
    <div className={showForm ? 'grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)] xl:grid-cols-[minmax(0,1fr)_390px]' : 'grid grid-cols-1 gap-5'}>
      <section className="rounded-xl border border-black/5 bg-white p-5 dark:bg-surface-dark-card">
        <div className="flex items-center justify-between"><h2 className="font-bold">{t('registered')}</h2><button type="button" onClick={refresh} className="text-xs font-semibold text-accent-600">{t('refresh')}</button></div>
        {!catalog ? !error && <p className="mt-4 text-sm">{t('loading')}</p> : catalog.profiles.length === 0 ? <p className="mt-4 text-sm">{t('empty')}</p> :
          <ul className="mt-4 divide-y divide-black/5 dark:divide-white/5">{sortByName(catalog.profiles, profile => `${profile.firstName} ${profile.lastName}`).map(profile =>
            <li key={profile.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div className="flex items-center gap-3"><div className="grid h-12 w-12 place-items-center overflow-hidden rounded-full bg-accent-600/10 text-xs font-bold text-accent-600"><PrivateMediaImage url={profile.avatarMediaUrl} alt={t('photoOf', { name: `${profile.firstName} ${profile.lastName}` })} className="h-12 w-12 object-cover" />{!profile.avatarMediaUrl && profile.firstName.slice(0, 1)}</div><div><strong>{profile.firstName} {profile.lastName}</strong><p className="text-xs text-text-secondary-light">{profile.employeeNumber} · {profile.category} · {profile.stations.map(station => station.code).join(', ') || t('noActiveStation')}</p><p className="text-xs">{profile.isActive ? t('active') : t('inactive')} · {t(accountStatusKey(profile))}</p></div></div>
              {canEdit && <div className="flex gap-3"><button type="button" onClick={() => edit(profile)} className="min-h-[32px] text-xs font-semibold text-accent-600">{t('edit')}</button></div>}
            </li>)}</ul>}
      </section>
      {showForm && <form onSubmit={save} className="h-fit rounded-xl border border-black/5 bg-white p-5 dark:bg-surface-dark-card">
        <h2 className="font-bold">{t('edit')}</h2>
        {['firstName', 'lastName', 'employeeNumber', 'category'].map(key =>
          <label key={key} className="mt-4 block text-xs font-semibold">{t(`fields.${key}`)}<input required readOnly title={t('editedInRecord')} maxLength={key === 'employeeNumber' ? 32 : key === 'category' ? 120 : 100} value={form[key]} onChange={event => setForm(current => ({ ...current, [key]: event.target.value }))} className="mt-1 w-full rounded-lg border p-2 text-sm dark:bg-surface-dark" /></label>)}
        <p className="mt-4 rounded-lg bg-black/[.03] p-3 text-xs dark:bg-white/[.04]">{t('recordNotice')}</p>
        <label className="mt-4 block text-xs font-semibold">{t('hireDate')}<input required readOnly type="date" max={businessToday()} value={form.hireDate} onChange={event => setForm(current => ({ ...current, hireDate: event.target.value }))} className="mt-1 w-full rounded-lg border p-2 text-sm dark:bg-surface-dark" /></label>
        {form.avatarMediaUrl && !avatar && <PrivateMediaImage url={form.avatarMediaUrl} alt={t('currentPhoto')} className="mt-4 h-20 w-20 rounded-full object-cover" />}
        <FileDropField label={t('photo')} accept="image/png,image/jpeg,image/webp" file={avatar} onFile={setAvatar} hint={t('photoHint')} />
        <fieldset className="mt-4"><legend className="text-xs font-semibold">{t('stations')}</legend><div className="mt-2 space-y-2">{catalog?.availableStations.filter(station => !stationFilter || stationFilter.includes(station.id) ||
          form.stationIds.includes(station.id)).map(station =>
          <label key={station.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.stationIds.includes(station.id)} onChange={event => setForm(current => {
            const stationIds = event.target.checked ? [...current.stationIds, station.id]
              : current.stationIds.filter(id => id !== station.id);
            return { ...current, stationIds,
              terminalIds: current.terminalIds.filter(id => catalog?.availableTerminals?.some(
                terminal => terminal.id === id && stationIds.includes(terminal.stationId))) };
          })} />{station.code} · {station.name}</label>)}</div></fieldset>
        {catalog?.availableTerminals && <fieldset className="mt-4"><legend className="text-xs font-semibold">{t('terminals')}</legend>
          <div className="mt-2 space-y-2">{catalog.availableTerminals.filter(terminal =>
            form.stationIds.includes(terminal.stationId)).map(terminal =>
            <label key={terminal.id} className="flex items-center gap-2 text-sm"><input type="checkbox"
              checked={form.terminalIds.includes(terminal.id)} onChange={event => setForm(current => ({ ...current,
                terminalIds: event.target.checked ? [...current.terminalIds, terminal.id]
                  : current.terminalIds.filter(id => id !== terminal.id) }))} />
              {terminal.name} ({terminal.code})</label>)}</div>
          {form.stationIds.length > 0 && !catalog.availableTerminals.some(terminal =>
            form.stationIds.includes(terminal.stationId)) && <p className="mt-2 text-xs text-status-danger">{t('noTerminals')}</p>}
        </fieldset>}
        {/* Only an option of the list (10-dic): who can supervise, and everyone else with the reason they cannot. */}
        <Combobox id={supervisorFieldId} label={t('supervisor')} className="mt-4" value={form.supervisorProfileId}
          options={supervisorChoices} allowOther={false} placeholder={tSupervisor('placeholder')}
          error={supervisorError || undefined}
          onChange={value => setForm(current => ({ ...current, supervisorProfileId: value }))} />
        {editingId && <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={event => setForm(current => ({ ...current, isActive: event.target.checked }))} />{t('profileActive')}</label>}
        <div className="mt-5 flex gap-2"><button disabled={busy || !catalog} className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{t('save')}</button><button type="button" onClick={close} className="rounded-lg border px-4 py-2 text-sm">{t('cancel')}</button></div>
      </form>}
    </div>
  </div>;
}
