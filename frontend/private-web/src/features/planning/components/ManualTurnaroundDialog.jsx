import { useEffect, useMemo, useRef, useState } from 'react';
import { createCharterAirline, createManualTurnaround, getManualTurnaroundOptions } from '../../../services/planningService';
import { BUSINESS_TIME_ZONE } from '../../../services/businessDay';
import { createCommandKeyHolder } from '../../../services/commandKeys';
import { problemMessage, problemReference } from '../../../services/problemMessages';
import { sortByStandCode, standDisplayCode } from '../../../services/standCodes';
import { hasReason } from '../../../components/reasonList';
import { useTranslation } from '../../../i18n/LanguageScope';
import OccButton from '../../occ-ui/OccButton';
import { OccComboboxField, OccTextField } from '../../occ-ui/OccField';
import { planningMessages, planningServerError, TURNAROUND_PROBLEM_MESSAGES } from '../planningMessages';
import { formatPlanningClock, formatPlanningDate } from '../planningTime';
import {
  airportOptions, arrivalTimeError, departureTimeError, flightNumberError, flightRuleReasons, missingReason,
} from './flightFormFields';
import { flightNumberProblem, normalizeFlightNumber, scheduleProblems } from './flightFormRules';

function newUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const EMPTY_FORM = {
  airlineId: '', standId: '', aircraftTypeId: '', arrivalFlightNumber: '', arrivalOriginIata: '', arrivalScheduledAt: '',
  departureFlightNumber: '', departureDestinationIata: '', departureScheduledAt: '',
};

const fieldClass = 'w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:border-accent-600 focus:ring-2 focus:ring-accent-600/20 dark:border-white/15 dark:bg-surface-dark-card dark:text-text-primary-dark';
const EMPTY_CHARTER_AIRLINE = { name: '', icaoCode: '', iataCode: '' };

/**
 * The minimal carrier of a charter that is not registered yet (3-N21): name, ICAO designator and optional IATA one.
 * Contratos completes it if the airline later signs a contract; a code already registered is never duplicated.
 */
function CharterAirlineForm({ onCreated, onExisting, onCancel }) {
  const { t } = useTranslation(planningMessages);
  const [airline, setAirline] = useState(EMPTY_CHARTER_AIRLINE);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const keys = useRef(createCommandKeyHolder());
  const nameRef = useRef(null);

  useEffect(() => { nameRef.current?.focus(); }, []);

  async function register() {
    if (status === 'submitting') return;
    const command = { name: airline.name, icaoCode: airline.icaoCode, iataCode: airline.iataCode || null };
    setStatus('submitting');
    setError('');
    try {
      const created = await keys.current.run('create-charter-airline', command,
        idempotencyKey => createCharterAirline(command, idempotencyKey));
      setStatus('idle');
      onCreated(created);
    } catch (failure) {
      setStatus('idle');
      if (failure?.code === 'airline_code_in_use') {
        setError(onExisting(command) ?? '');
        return;
      }
      setError(problemMessage(failure, TURNAROUND_PROBLEM_MESSAGES, {
        serverError: planningServerError(t, { message: t('manual.charterAirlineServerError') }),
        fallback: t('manual.charterAirlineError') }));
    }
  }

  const update = (name, value) => {
    setAirline(current => ({ ...current, [name]: value }));
    setError('');
  };
  // Enter registers the airline instead of submitting the flight around it.
  const onKeyDown = event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void register();
  };

  return (
    <div role="group" aria-labelledby="charter-airline-title" className="mt-2 space-y-2 rounded-lg border border-accent-600/20 bg-accent-600/5 p-3">
      <p id="charter-airline-title" className="text-sm font-semibold text-ink-900 dark:text-text-primary-dark">{t('manual.charterAirlineTitle')}</p>
      <p className="text-xs text-text-secondary-light dark:text-text-secondary-dark">{t('manual.charterAirlineHint')}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="block text-xs font-medium text-text-secondary-light dark:text-text-secondary-dark sm:col-span-3">{t('manual.charterAirlineName')}
          <input ref={nameRef} maxLength={160} value={airline.name} onKeyDown={onKeyDown} onChange={event => update('name', event.target.value)} className={`${fieldClass} mt-1`} />
        </label>
        <label className="block text-xs font-medium text-text-secondary-light dark:text-text-secondary-dark">{t('manual.charterAirlineIcao')}
          <input maxLength={3} value={airline.icaoCode} onKeyDown={onKeyDown} onChange={event => update('icaoCode', event.target.value.toUpperCase())} className={`${fieldClass} mt-1 font-mono uppercase`} />
        </label>
        <label className="block text-xs font-medium text-text-secondary-light dark:text-text-secondary-dark">{t('manual.charterAirlineIata')}
          <input maxLength={2} value={airline.iataCode} onKeyDown={onKeyDown} onChange={event => update('iataCode', event.target.value.toUpperCase())} className={`${fieldClass} mt-1 font-mono uppercase`} />
        </label>
      </div>
      {error && <p role="alert" className="text-xs text-status-danger">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={status === 'submitting'} className="rounded-lg border border-black/15 px-3 py-1.5 text-xs font-semibold text-ink-900 disabled:opacity-50 dark:border-white/15 dark:text-text-primary-dark">{t('manual.charterAirlineCancel')}</button>
        <button type="button" onClick={() => void register()} disabled={status === 'submitting'} className="rounded-lg bg-accent-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
          {status === 'submitting' ? t('manual.charterAirlineSubmitting') : t('manual.charterAirlineSubmit')}</button>
      </div>
    </div>
  );
}

/** Why «Crear vuelo» waits while the options of the date are not read. */
const OPTIONS_WAIT = Object.freeze({
  loading: 'manual.waitOptions', error: 'manual.optionsErrorReason', unauthorized: 'manual.optionsUnauthorized',
  forbidden: 'manual.optionsForbidden',
});

/** An airline as the list names it: «Elevant Demo · EV», or the name alone when it has no IATA code. */
const airlineLabel = airline => (airline.iataCode ? `${airline.name} · ${airline.iataCode}` : airline.name);

/**
 * Why the server refused the new flight, as a planning message (10-dic: never a misleading one). A coded refusal is
 * named by its code; a 409 without one, once every field was checked here, by the stand and the hours sent, and the
 * options are read again; a 404 reads them again too. Only a server failure, with its `reference` for support, and an
 * answer that never came leave the flight unconfirmed and ask to retry with the same data: the same key creates one
 * flight.
 */
function failureOf(error, sent) {
  const status = typeof error?.status === 'number' ? error.status : null;
  if (status === 401) return { key: 'manual.sessionEnded' };
  if (status === 403) return { key: 'manual.forbidden' };
  if (error?.problemCode === 'aircraft_type_unavailable') return { key: 'manual.aircraftTypeUnavailable', reread: true };
  if (error?.problemCode === 'stand_unavailable') return { key: 'manual.standTooSmall' };
  if (error?.problemCode === 'flight_already_planned') return { key: 'manual.flightAlreadyPlanned' };
  if (status === 409) return { key: 'manual.conflict', values: sent, reread: true };
  if (status === 404) return { key: 'manual.notFound', reread: true };
  if (status === 400) return { key: 'manual.invalidRequest' };
  if (status === 429) return { key: 'manual.tooManyRequests' };
  if (status !== null && status >= 500) return { key: 'manual.serverError', reference: problemReference(error) };
  // Any other refusal was an answer; a 408 is the server tired of waiting for the request, like no answer at all.
  if (status !== null && status >= 400 && status !== 408) return { key: 'manual.rejected' };
  return { key: 'manual.error' };
}

/**
 * «Nuevo vuelo» (3-A): a contract-covered or charter flight OCC types by hand, in the station's local time (3-N19).
 *
 * 10 de diciembre de 2026: the airline, the stand, the aircraft type and both airports are chosen in exact lists of
 * the options the server sent for the station and the date; each field says before sending what the server would
 * refuse in it (FlightIdentity, OccTurnaroundRules.IsValidSchedule, and the arrival on the operational date, which
 * EfManualTurnaroundStore answers with a 409 without a code); a choice the options no longer list is pointed out
 * instead of being sent; and the button says what it waits for.
 */
export default function ManualTurnaroundDialog({ stationId, initialDate, onCreated, onClose }) {
  const { t, locale } = useTranslation(planningMessages);
  const [date, setDate] = useState(initialDate);
  const [form, setForm] = useState(EMPTY_FORM);
  // The fields OCC left once: a missing value is only pointed out there.
  const [touched, setTouched] = useState({});
  // The last reading of the options: `{ key, value, status }`, `key` naming the station, the date and the attempt.
  const [optionsRead, setOptionsRead] = useState({ key: null, value: null, status: null });
  const [optionsRetry, setOptionsRetry] = useState(0);
  const [submitStatus, setSubmitStatus] = useState('idle');
  // The planning message of the last refusal: `{ key, values, reference }`.
  const [formError, setFormError] = useState(null);
  const [charter, setCharter] = useState(false);
  const [showCharterAirline, setShowCharterAirline] = useState(false);
  const [charterNotice, setCharterNotice] = useState('');
  // The carrier just registered (3-N21) is selected once the options read after it list it.
  const pendingAirlineId = useRef(null);
  const idempotencyId = useRef(null);
  const dialogRef = useRef(null);
  const dateRef = useRef(null);
  const submitController = useRef(null);

  useEffect(() => {
    const previous = document.activeElement;
    dateRef.current?.focus();
    return () => {
      submitController.current?.abort();
      if (previous?.isConnected && typeof previous.focus === 'function') previous.focus();
    };
  }, []);

  // The options belong to the station and the date: without a date there is nothing to read, and while the reading the
  // date wants is pending, or after it failed, there are none (the lists never offer another date's choices).
  const optionsKey = stationId && date ? `${stationId}|${date}#${optionsRetry}` : null;
  const currentRead = optionsKey && optionsRead.key === optionsKey ? optionsRead : null;
  const optionsState = !date ? 'noDate' : currentRead?.status ?? 'loading';
  const options = currentRead?.value ?? null;

  useEffect(() => {
    if (!optionsKey) return undefined;
    const controller = new AbortController();
    getManualTurnaroundOptions(stationId, date, { signal: controller.signal })
      .then(value => {
        if (controller.signal.aborted) return;
        setOptionsRead({ key: optionsKey, value, status: 'success' });
        const pending = pendingAirlineId.current;
        pendingAirlineId.current = null;
        if (pending && (value.charterAirlines ?? []).some(airline => airline.id === pending)) {
          idempotencyId.current = null;
          setForm(current => ({ ...current, airlineId: pending }));
        }
      })
      .catch(error => {
        if (controller.signal.aborted || error?.name === 'AbortError') return;
        setOptionsRead({ key: optionsKey, value: null,
          status: error?.status === 401 ? 'unauthorized' : error?.status === 403 ? 'forbidden' : 'error' });
      });
    return () => controller.abort();
  }, [optionsKey, stationId, date]);

  function charterAirlineCreated(airline) {
    setShowCharterAirline(false);
    setCharterNotice(t('manual.charterAirlineCreated', { name: airline.name }));
    pendingAirlineId.current = airline.id;
    setOptionsRetry(value => value + 1);
  }

  /** A code already registered: the airline is selected when it can fly as a charter, never duplicated. */
  function charterAirlineExisting(command) {
    const iata = command.iataCode?.trim().toUpperCase() ?? '';
    const name = command.name.trim().split(/\s+/).join(' ').toLowerCase();
    const matches = airline => (iata && airline.iataCode === iata) || airline.name.toLowerCase() === name;
    const charterMatch = (options?.charterAirlines ?? []).find(matches);
    if (charterMatch) {
      setShowCharterAirline(false);
      setCharterNotice(t('manual.charterAirlineExisting'));
      updateField('airlineId', charterMatch.id);
      return null;
    }
    if ((options?.airlines ?? []).some(matches)) return t('manual.charterAirlineContracted');
    // Registered meanwhile under another name: the list is read again so OCC can pick it.
    setOptionsRetry(value => value + 1);
    return t('manual.charterAirlineInUse');
  }

  function updateField(name, value) {
    idempotencyId.current = null;
    setForm(current => ({ ...current, [name]: value }));
    setFormError(null);
  }

  function updateDate(value) {
    idempotencyId.current = null;
    setDate(value);
    setFormError(null);
  }

  const touch = name => setTouched(current => (current[name] ? current : { ...current, [name]: true }));

  // The exact lists of the options the server sent for the station and the date.
  const ready = optionsState === 'success';
  const airlineChoices = useMemo(() => (charter ? options?.charterAirlines : options?.airlines) ?? [], [charter, options]);
  const airlineOptions = useMemo(() => airlineChoices.map(airline => ({
    value: airline.id, label: airlineLabel(airline), keywords: [airline.iataCode].filter(Boolean),
  })), [airlineChoices]);
  const stands = useMemo(() => sortByStandCode(options?.stands), [options]);
  const standOptions = useMemo(() => stands.map(stand => ({
    value: stand.id, label: t('manual.standOption', { code: standDisplayCode(stand.code), terminal: stand.terminal?.code ?? '—' }),
    keywords: [stand.code],
  })), [stands, t]);
  const types = useMemo(() => options?.aircraftTypes ?? [], [options]);
  const typeOptions = useMemo(() => types.map(type => ({
    value: type.id, label: t('manual.aircraftTypeOption', { manufacturer: type.manufacturer, model: type.model, code: type.icaoCode }),
    keywords: [type.icaoCode, type.iataCode].filter(Boolean),
  })), [types, t]);
  const airports = useMemo(() => airportOptions(options?.airports, options?.stationAirport?.iataCode ?? null), [options]);

  // A choice the options read last no longer list is never sent: the field says so.
  const listed = (list, value) => !ready || !value || list.some(option => option.value === value);
  const airlineGone = !listed(airlineOptions, form.airlineId);
  const standGone = !listed(standOptions, form.standId);
  const typeGone = !listed(typeOptions, form.aircraftTypeId);
  const originGone = !listed(airports, form.arrivalOriginIata);
  const destinationGone = !listed(airports, form.departureDestinationIata);

  // What the server would refuse, judged as it judges it (flightFormRules.js); typed in the station's local time.
  const zone = options?.station?.ianaTimeZone ?? null;
  const schedule = scheduleProblems({ arrival: form.arrivalScheduledAt, departure: form.departureScheduledAt,
    timeZone: zone, operationDate: date || null });
  const arrivalNumber = flightNumberProblem(form.arrivalFlightNumber);
  const departureNumber = flightNumberProblem(form.departureFlightNumber);
  const fieldName = name => t(`flightForm.fields.${name}`);

  // Why «Crear vuelo» waits (10-dic: never a silent disabled button). Until the options of the date are read, the date
  // or the reading is the only reason: what the lists offer is not known yet, so no list is said to be missing.
  const optionsWait = OPTIONS_WAIT[optionsState];
  const reasons = !ready ? [optionsWait ? t(optionsWait) : missingReason(t, locale, ['operationDate'])] : [
    !airlineChoices.length && t(charter ? 'manual.noCharterAirlines' : 'manual.noAirlines'),
    !stands.length && t('manual.noStands'),
    !airports.length && t('manual.noAirports'),
    missingReason(t, locale, [
      !form.airlineId && airlineOptions.length > 0 && 'airline',
      !form.standId && standOptions.length > 0 && 'stand',
      arrivalNumber === 'missing' && 'arrivalFlight',
      !form.arrivalOriginIata && airports.length > 0 && 'arrivalOrigin',
      departureNumber === 'missing' && 'departureFlight',
      !form.departureDestinationIata && airports.length > 0 && 'departureDestination',
      schedule.arrival === 'missing' && 'arrivalScheduled',
      schedule.departure === 'missing' && 'departureScheduled',
    ]),
    airlineGone && t('flightForm.fixChoice', { field: fieldName('airline') }),
    standGone && t('flightForm.fixChoice', { field: fieldName('stand') }),
    typeGone && t('flightForm.fixChoice', { field: fieldName('aircraftType') }),
    originGone && t('flightForm.fixChoice', { field: fieldName('arrivalOrigin') }),
    destinationGone && t('flightForm.fixChoice', { field: fieldName('departureDestination') }),
    ...flightRuleReasons(t, { arrivalNumber, departureNumber, schedule }),
    schedule.arrival === 'otherDay' && t('manual.fixOtherDay'),
  ];
  const blocked = hasReason(reasons);
  const submitting = submitStatus === 'submitting';

  async function submit(event) {
    event.preventDefault();
    if (blocked || submitting) return;
    const controller = new AbortController();
    submitController.current = controller;
    idempotencyId.current ??= newUuid();
    // What a 409 without a code names: the stand and the hours sent, in the station's local time.
    const stand = stands.find(item => item.id === form.standId);
    const clockZone = zone ?? BUSINESS_TIME_ZONE;
    const sent = {
      stand: stand ? standDisplayCode(stand.code) : '—',
      arrival: formatPlanningClock(schedule.arrivalAt, clockZone, locale),
      departure: formatPlanningClock(schedule.departureAt, clockZone, locale),
    };
    setSubmitStatus('submitting');
    setFormError(null);
    try {
      const result = await createManualTurnaround({
        turnaroundId: idempotencyId.current,
        stationId, airlineId: form.airlineId, standId: form.standId,
        operationDate: date,
        // As the server writes them: without spaces, in capitals.
        arrivalFlightNumber: normalizeFlightNumber(form.arrivalFlightNumber),
        arrivalOriginIata: form.arrivalOriginIata,
        // Typed in the station's local time, sent in UTC (3-N19).
        arrivalScheduledAt: schedule.arrivalAt,
        departureFlightNumber: normalizeFlightNumber(form.departureFlightNumber),
        departureDestinationIata: form.departureDestinationIata,
        departureScheduledAt: schedule.departureAt,
        charter,
        // Typed once here, the aircraft type sizes the stand and the ground time later (2-A).
        aircraftTypeId: form.aircraftTypeId || null,
      }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setSubmitStatus('success');
      onCreated(date, result.operationCode);
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError') return;
      setSubmitStatus('error');
      const failure = failureOf(error, sent);
      setFormError(failure);
      if (failure.reread) setOptionsRetry(value => value + 1);
    }
  }

  function handleKeys(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
    if (event.key !== 'Tab') return;
    const elements = Array.from(dialogRef.current?.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled])') ?? []);
    if (!elements.length) return;
    const first = elements[0];
    const last = elements.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const stationLabel = options?.station?.code ?? t('manual.theStation');
  const arrivalError = schedule.arrival === 'otherDay'
    ? t('manual.otherDay', { arrival: formatPlanningDate(schedule.arrivalDate, locale), date: formatPlanningDate(date, locale) })
    : arrivalTimeError(t, schedule, touched.arrivalScheduledAt);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/60 p-3 sm:p-6">
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="manual-turnaround-title"
        onKeyDown={handleKeys}
        className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/15 bg-white p-5 shadow-2xl dark:bg-surface-dark-card sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-accent-600">{t('manual.eyebrow')}</p>
            <h2 id="manual-turnaround-title" className="mt-1 text-xl font-semibold text-ink-900 dark:text-text-primary-dark">{t('manual.title')}</h2>
            <p className="mt-1 text-xs text-text-secondary-light dark:text-text-secondary-dark">{t('manual.subtitle')}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t('manual.closeLabel')}
            className="rounded-lg border border-black/10 px-3 py-1.5 text-sm text-ink-900 dark:border-white/15 dark:text-text-primary-dark">{t('manual.close')}</button>
        </div>

        <form onSubmit={submit} className="mt-5 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <OccTextField ref={dateRef} type="date" required label={t('manual.operationalDate')} value={date}
              error={!date && touched.date ? t('manual.dateMissing') : undefined}
              onBlur={() => touch('date')} onChange={event => updateDate(event.target.value)} />
            <OccComboboxField label={t(charter ? 'manual.charterAirline' : 'manual.airline')} required value={form.airlineId}
              options={airlineOptions} placeholder={t('manual.selectAirline')}
              error={airlineGone ? t('manual.airlineGone') : undefined} onChange={value => updateField('airlineId', value)} />
            <div className="sm:col-span-2">
              <label className="flex items-center gap-2 text-sm font-medium text-ink-900 dark:text-text-primary-dark">
                <input type="checkbox" checked={charter} onChange={event => {
                  setCharter(event.target.checked); setShowCharterAirline(false); setCharterNotice(''); updateField('airlineId', '');
                }}
                  className="h-4 w-4 rounded border-black/20 text-accent-600 focus:ring-accent-600" />
                {t('manual.charterToggle')}
              </label>
              {charter && <p className="mt-1 text-xs text-status-warning">{t(!ready || airlineChoices.length ? 'manual.charterHint' : 'manual.noCharterAirlines')}</p>}
              {charter && charterNotice && <p role="status" className="mt-1 text-xs font-semibold text-accent-600">{charterNotice}</p>}
              {charter && ready && !showCharterAirline &&
                <button type="button" onClick={() => { setShowCharterAirline(true); setCharterNotice(''); }}
                  className="mt-1 text-xs font-semibold text-accent-600 underline">{t('manual.newCharterAirline')}</button>}
              {charter && showCharterAirline &&
                <CharterAirlineForm onCreated={charterAirlineCreated} onExisting={charterAirlineExisting}
                  onCancel={() => setShowCharterAirline(false)} />}
            </div>
            <OccComboboxField label={t('manual.stand')} required value={form.standId} options={standOptions}
              placeholder={t('manual.selectStand')} error={standGone ? t('manual.standGone') : undefined}
              onChange={value => updateField('standId', value)} />
            <OccComboboxField label={t('manual.aircraftType')} value={form.aircraftTypeId} options={typeOptions} clearable
              placeholder={t('manual.noAircraftType')} error={typeGone ? t('manual.aircraftTypeGone') : undefined}
              onChange={value => updateField('aircraftTypeId', value)} />
          </div>

          {optionsState === 'loading' && <p role="status" className="text-sm text-text-secondary-light">{t('manual.loading')}</p>}
          {ready && options?.airlines.length === 0 &&
            <p role="status" className="rounded-lg border border-status-warning/30 bg-status-warning/10 p-3 text-sm text-ink-900">{t('manual.noAirlines')}</p>}
          {ready && airports.length === 0 &&
            <p role="status" className="rounded-lg border border-status-warning/30 bg-status-warning/10 p-3 text-sm text-ink-900">{t('manual.noAirports')}</p>}
          {ready && !options?.stands.length &&
            <p role="status" className="rounded-lg border border-status-warning/30 bg-status-warning/10 p-3 text-sm text-ink-900">{t('manual.noStands')}</p>}
          {['error', 'unauthorized', 'forbidden'].includes(optionsState) &&
            <div role="alert" className="rounded-lg border border-status-danger/30 bg-status-danger/5 p-3 text-sm text-status-danger">
              {optionsState === 'unauthorized' ? t('manual.optionsUnauthorized') : optionsState === 'forbidden'
                ? t('manual.optionsForbidden') : t('manual.optionsError')}
              {optionsState === 'error' && <button type="button" onClick={() => setOptionsRetry(value => value + 1)} className="ml-3 font-semibold underline">{t('manual.retry')}</button>}
            </div>}

          <div className="grid gap-3 sm:grid-cols-2">
            <OccTextField label={t('manual.arrivalFlight')} required maxLength={20} value={form.arrivalFlightNumber} placeholder="EV 311"
              error={flightNumberError(t, arrivalNumber, touched.arrivalFlightNumber) || undefined} onBlur={() => touch('arrivalFlightNumber')}
              onChange={event => updateField('arrivalFlightNumber', event.target.value)} />
            <OccComboboxField label={t('manual.arrivalOrigin')} required value={form.arrivalOriginIata} options={airports}
              placeholder={t('flightForm.airportPlaceholder')} error={originGone ? t('flightForm.airportGone') : undefined}
              onChange={value => updateField('arrivalOriginIata', value)} />
            <OccTextField label={t('manual.departureFlight')} required maxLength={20} value={form.departureFlightNumber} placeholder="EV 312"
              error={flightNumberError(t, departureNumber, touched.departureFlightNumber) || undefined} onBlur={() => touch('departureFlightNumber')}
              onChange={event => updateField('departureFlightNumber', event.target.value)} />
            <OccComboboxField label={t('manual.departureDestination')} required value={form.departureDestinationIata}
              options={airports} placeholder={t('flightForm.airportPlaceholder')}
              error={destinationGone ? t('flightForm.airportGone') : undefined}
              onChange={value => updateField('departureDestinationIata', value)} />
            <OccTextField type="datetime-local" label={t('manual.arrivalScheduled', { station: stationLabel })} required
              value={form.arrivalScheduledAt} min={date ? `${date}T00:00` : undefined} max={date ? `${date}T23:59` : undefined}
              error={arrivalError || undefined} onBlur={() => touch('arrivalScheduledAt')}
              onChange={event => updateField('arrivalScheduledAt', event.target.value)} />
            <OccTextField type="datetime-local" label={t('manual.departureScheduled', { station: stationLabel })} required
              value={form.departureScheduledAt} onBlur={() => touch('departureScheduledAt')}
              onChange={event => updateField('departureScheduledAt', event.target.value)}
              error={departureTimeError(t, schedule, { touched: touched.departureScheduledAt, timeZone: zone, locale }) || undefined} />
          </div>
          <p className="text-xs text-text-secondary-light dark:text-text-secondary-dark">{t('manual.localHint', { station: stationLabel, zone: zone ?? t('manual.stationZone') })}</p>
          {formError && <p role="alert" className="rounded-lg border border-status-danger/30 bg-status-danger/5 p-3 text-sm text-status-danger">
            {planningServerError(t, { message: t(formError.key, formError.values) })(formError.reference ?? null)}</p>}
          <div className="flex flex-wrap items-start justify-end gap-2 border-t border-black/10 pt-4 dark:border-white/10">
            <OccButton onClick={onClose}>{t('manual.cancel')}</OccButton>
            <div className="flex max-w-md flex-col items-end gap-1">
              <OccButton type="submit" variant="primary" disabled={blocked} disabledReason={reasons}
                busy={submitting} busyLabel={t('manual.submitting')}>{t('manual.submit')}</OccButton>
            </div>
          </div>
        </form>
      </section>
    </div>
  );
}
