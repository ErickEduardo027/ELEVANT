import { useEffect, useMemo, useRef, useState } from 'react';
import { getManualTurnaroundOptions } from '../../../services/planningService';
import { utcToStationLocalInput } from '../../../services/businessDay';
import { problemMessage } from '../../../services/problemMessages';
import { placementReasons } from '../../../services/occFlightFeedService';
import { sortByStandCode, standDisplayCode } from '../../../services/standCodes';
import { hasReason } from '../../../components/reasonList';
import { useTranslation } from '../../../i18n/LanguageScope';
import OccButton from '../../occ-ui/OccButton';
import { OccComboboxField, OccSelectField, OccTextareaField, OccTextField } from '../../occ-ui/OccField';
import {
  planningMessages, planningServerError, supportReference, TURNAROUND_PROBLEM_MESSAGES, TURNAROUND_REASON_MESSAGES,
} from '../planningMessages';
import { formatPlanningDate } from '../planningTime';
import { usePlanningTurnaround } from '../usePlanningTurnaround';
import {
  airportOptions, arrivalTimeError, departureTimeError, flightNumberError, flightRuleReasons, missingReason, reasonError,
} from './flightFormFields';
import { flightNumberProblem, normalizeFlightNumber, normalizeIata, sameMinute, scheduleProblems } from './flightFormRules';

const TITLES = { reschedule: 'change.rescheduleTitle', cancel: 'change.cancelTitle', divert: 'change.divertTitle' };
const HINTS = { reschedule: 'change.rescheduleHint', cancel: 'change.cancelHint', divert: 'change.divertHint' };
const SUBMITS = { reschedule: 'change.submitReschedule', cancel: 'change.submitCancel', divert: 'change.submitDivert' };

/** The form of «Editar vuelo» prefilled from the flight as the server has it, its times in the station's local time. */
function formFrom(detail) {
  const zone = detail.station?.ianaTimeZone ?? null;
  const { arrival, departure } = detail.turnaround;
  return {
    arrivalFlightNumber: arrival?.flightNumber ?? '',
    arrivalOriginIata: arrival?.origin?.iataCode ?? '',
    arrivalScheduledAt: utcToStationLocalInput(arrival?.scheduledAt, zone),
    departureFlightNumber: departure?.flightNumber ?? '',
    departureDestinationIata: departure?.destination?.iataCode ?? '',
    departureScheduledAt: utcToStationLocalInput(departure?.scheduledAt, zone),
    standId: '',
    aircraftTypeId: '',
    reason: '',
  };
}

/**
 * Why the server refused the change, in Spanish: the code, then the rules it breaks (stand, agent). After a 5xx or an
 * answer that never came nobody knows whether it was saved, and both say so, the 5xx with the reference for support
 * (10-dic): usePlanningTurnaround keeps the key, so the same data is sent as the same intent.
 */
function failureMessage(error, t) {
  const message = problemMessage(error, TURNAROUND_PROBLEM_MESSAGES, {
    serverError: planningServerError(t, { message: t('change.serverError') }), fallback: t('change.unanswered') });
  const reasons = error?.code === 'stand_unavailable'
    ? placementReasons(error)
    : error?.code === 'assigned_agent_unavailable'
      ? (error.reasons ?? []).map(reason => TURNAROUND_REASON_MESSAGES[reason]).filter(Boolean)
      : [];
  return reasons.length ? `${message} (${reasons.join('; ')})` : message;
}

/** The form says the same flight the server has: numbers and airports as it compares them, times to the minute. */
function unchanged(form, schedule, current) {
  return normalizeFlightNumber(form.arrivalFlightNumber) === normalizeFlightNumber(current?.arrival?.flightNumber) &&
    normalizeFlightNumber(form.departureFlightNumber) === normalizeFlightNumber(current?.departure?.flightNumber) &&
    normalizeIata(form.arrivalOriginIata) === normalizeIata(current?.arrival?.origin?.iataCode) &&
    normalizeIata(form.departureDestinationIata) === normalizeIata(current?.departure?.destination?.iataCode) &&
    sameMinute(schedule.arrivalAt, current?.arrival?.scheduledAt) &&
    sameMinute(schedule.departureAt, current?.departure?.scheduledAt) &&
    !form.standId && !form.aircraftTypeId;
}

/**
 * «Editar vuelo», «Cancelar vuelo» and «Marcar desviado» (3-A): the dialog reads the flight with its ETag and the
 * changes the server allows now, and sends the change with the intent's Idempotency-Key. Times are typed in the
 * station's local time and travel in UTC (3-N19). Nothing is deleted: the server keeps the history and the reason.
 *
 * 10 de diciembre de 2026: each field says before sending what the server would refuse in it (the flight numbers, a
 * departure after the arrival and within 24 hours: FlightIdentity, OccTurnaroundRules.IsValidSchedule), the airports
 * are chosen from the station's catalog in an exact list (the flight's own stay offered even when the catalog does not
 * list them or could not be read), a moved arrival says which operational day the flight takes, and the button says
 * what it waits for, also a change that changes nothing.
 */
export default function TurnaroundChangeDialog({ turnaroundId, mode, onChanged, onClose }) {
  const { t, locale } = useTranslation(planningMessages);
  const turnaround = usePlanningTurnaround(turnaroundId);
  // What OCC typed; until then the form shows the flight as the server has it.
  const [edited, setEdited] = useState(null);
  // The fields OCC left once: a missing value is only pointed out there.
  const [touched, setTouched] = useState({});
  // The station's stands, aircraft types and airports, tagged with the station, day and attempt they answer.
  const [catalog, setCatalog] = useState({ key: null, data: null, failed: false });
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [failure, setFailure] = useState('');
  const [refreshed, setRefreshed] = useState(false);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const detail = turnaround.detail;
  const zone = detail?.station?.ianaTimeZone ?? null;
  const station = detail?.station?.code ?? t('manual.theStation');
  const allowed = turnaround.allowedActions.includes(mode);
  const busy = turnaround.submitting;
  const titleId = `turnaround-change-title-${mode}`;
  const reschedule = mode === 'reschedule';

  useEffect(() => {
    const previous = document.activeElement;
    closeRef.current?.focus();
    return () => {
      if (previous?.isConnected && typeof previous.focus === 'function') previous.focus();
    };
  }, []);

  // The form follows the flight as read until OCC types in it; from then on a re-read keeps what OCC typed.
  const initialForm = useMemo(() => (detail ? formFrom(detail) : null), [detail]);
  const form = edited ?? initialForm;

  // Stands, aircraft types and airports of the station for «Editar vuelo»; without them the current ones are kept.
  const stationId = detail?.station?.id;
  const operationDate = detail?.turnaround?.operationDate;
  const catalogKey = reschedule && stationId && operationDate ? `${stationId}|${operationDate}#${catalogAttempt}` : null;
  useEffect(() => {
    if (!catalogKey) return undefined;
    const controller = new AbortController();
    getManualTurnaroundOptions(stationId, operationDate, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setCatalog({ key: catalogKey, data, failed: false }); })
      .catch(error => {
        if (controller.signal.aborted || error?.name === 'AbortError') return;
        setCatalog({ key: catalogKey, data: null, failed: true });
      });
    return () => controller.abort();
  }, [catalogKey, stationId, operationDate]);
  // Another station's or day's catalog is never offered.
  const catalogAnswered = Boolean(catalogKey) && catalog.key === catalogKey;
  const options = catalogAnswered ? catalog.data : null;

  function update(name, value) {
    setEdited(current => ({ ...(current ?? initialForm), [name]: value }));
    setFailure('');
  }

  const touch = name => setTouched(current => (current[name] ? current : { ...current, [name]: true }));

  const current = detail?.turnaround;
  const airports = useMemo(() => airportOptions(options?.airports, options?.stationAirport?.iataCode ?? null,
    [current?.arrival?.origin, current?.departure?.destination], t('flightForm.currentAirport')),
  [options, current, t]);

  // What the server would refuse, judged as it judges it (flightFormRules.js).
  const schedule = form && reschedule
    ? scheduleProblems({ arrival: form.arrivalScheduledAt, departure: form.departureScheduledAt, timeZone: zone })
    : null;
  const arrivalNumber = schedule ? flightNumberProblem(form.arrivalFlightNumber) : null;
  const departureNumber = schedule ? flightNumberProblem(form.departureFlightNumber) : null;
  const reason = form?.reason.trim() ?? '';
  const reasonValid = reason.length >= 5 && reason.length <= 500;
  const sameFlight = Boolean(schedule) && unchanged(form, schedule, current);
  // A moved arrival takes the flight to its local day, and a contracted flight to that day's contract.
  const newDay = schedule?.arrivalDate && operationDate && !schedule.arrival && schedule.arrivalDate !== operationDate
    ? t(detail?.isCharter ? 'change.newDayCharter' : 'change.newDay', { date: formatPlanningDate(schedule.arrivalDate, locale) })
    : '';

  // Why the button waits (10-dic: never a silent disabled button).
  const reasons = [
    turnaround.status === 'loading' && t('change.waitFlight'),
    turnaround.status === 'error' && t('change.loadErrorReason'),
    turnaround.status === 'success' && !allowed && t('change.notAllowedReason'),
    ...(schedule ? [
      missingReason(t, locale, [
        arrivalNumber === 'missing' && 'arrivalFlight', !form.arrivalOriginIata && 'arrivalOrigin',
        departureNumber === 'missing' && 'departureFlight', !form.departureDestinationIata && 'departureDestination',
        schedule.arrival === 'missing' && 'arrivalScheduled', schedule.departure === 'missing' && 'departureScheduled',
      ]),
      ...flightRuleReasons(t, { arrivalNumber, departureNumber, schedule }),
      sameFlight && t('change.nothingChanged'),
    ] : []),
    form && !reasonValid && t('flightForm.needReason'),
  ];
  const blocked = hasReason(reasons);

  function rescheduleCommand() {
    return {
      arrivalFlightNumber: normalizeFlightNumber(form.arrivalFlightNumber),
      arrivalOriginIata: normalizeIata(form.arrivalOriginIata),
      arrivalScheduledAt: schedule.arrivalAt,
      departureFlightNumber: normalizeFlightNumber(form.departureFlightNumber),
      departureDestinationIata: normalizeIata(form.departureDestinationIata),
      departureScheduledAt: schedule.departureAt,
      standId: form.standId || null, aircraftTypeId: form.aircraftTypeId || null, reason,
    };
  }

  async function submit(event) {
    event.preventDefault();
    if (!form || busy || blocked) return;
    const command = reschedule ? rescheduleCommand() : { reason };
    setFailure('');
    setRefreshed(false);
    const outcome = await turnaround.submit(mode, command);
    if (outcome.ok) {
      onChanged(mode, outcome.detail.turnaround.operationCode);
      return;
    }
    if (outcome.error?.name === 'AbortError' || !outcome.error) return;
    setRefreshed(outcome.refreshed);
    setFailure(failureMessage(outcome.error, t));
  }

  function handleKeys(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!busy) onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const elements = Array.from(dialogRef.current?.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])') ?? []);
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

  const stands = sortByStandCode(options?.stands);
  const types = options?.aircraftTypes ?? [];
  const field = name => ({ onBlur: () => touch(name), onChange: event => update(name, event.target.value) });

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink-900/60 p-3 sm:p-6">
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={handleKeys}
        className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/15 bg-white p-5 shadow-2xl dark:bg-surface-dark-card sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-accent-600">{t('change.eyebrow')}</p>
            <h2 id={titleId} className="mt-1 text-xl font-semibold text-ink-900 dark:text-text-primary-dark">{t(TITLES[mode])}</h2>
            {current && <p className="mt-1 font-mono text-xs text-text-secondary-light dark:text-text-secondary-dark">{current.operationCode}</p>}
            <p className="mt-1 text-xs text-text-secondary-light dark:text-text-secondary-dark">{t(HINTS[mode])}</p>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} disabled={busy}
            className="rounded-lg border border-black/10 px-3 py-1.5 text-sm text-ink-900 disabled:opacity-50 dark:border-white/15 dark:text-text-primary-dark">{t('change.close')}</button>
        </div>

        {turnaround.status === 'loading' && !form &&
          <p role="status" className="mt-5 text-sm text-text-secondary-light">{t('change.loading')}</p>}
        {turnaround.status === 'error' &&
          <div role="alert" className="mt-5 rounded-lg border border-status-danger/30 bg-status-danger/5 p-3 text-sm text-status-danger">
            {[t('change.loadError'), supportReference(t, turnaround.error)].filter(Boolean).join(' ')}
            <button type="button" onClick={turnaround.reload} className="ml-3 font-semibold underline">{t('change.retry')}</button>
          </div>}
        {['unauthorized', 'forbidden', 'not-found'].includes(turnaround.status) &&
          <p role="alert" className="mt-5 rounded-lg border border-status-danger/30 bg-status-danger/5 p-3 text-sm text-status-danger">
            {problemMessage(turnaround.error, TURNAROUND_PROBLEM_MESSAGES)}</p>}

        {form && turnaround.status !== 'unauthorized' && turnaround.status !== 'forbidden' && turnaround.status !== 'not-found' &&
          <form onSubmit={submit} className="mt-5 space-y-4" aria-busy={busy}>
            {turnaround.status === 'success' && !allowed &&
              <p role="status" className="rounded-lg border border-status-warning/30 bg-status-warning/10 p-3 text-sm text-ink-900">{t('change.notAllowed')}</p>}
            {reschedule && <>
              <div className="grid gap-3 sm:grid-cols-2">
                <OccTextField label={t('change.arrivalFlight')} required maxLength={20} value={form.arrivalFlightNumber}
                  error={flightNumberError(t, arrivalNumber, touched.arrivalFlightNumber) || undefined}
                  {...field('arrivalFlightNumber')} />
                <OccComboboxField label={t('change.arrivalOrigin')} required value={form.arrivalOriginIata} options={airports}
                  placeholder={t('flightForm.airportPlaceholder')} onChange={value => update('arrivalOriginIata', value)} />
                <OccTextField label={t('change.departureFlight')} required maxLength={20} value={form.departureFlightNumber}
                  error={flightNumberError(t, departureNumber, touched.departureFlightNumber) || undefined}
                  {...field('departureFlightNumber')} />
                <OccComboboxField label={t('change.departureDestination')} required value={form.departureDestinationIata}
                  options={airports} placeholder={t('flightForm.airportPlaceholder')}
                  onChange={value => update('departureDestinationIata', value)} />
                <OccTextField type="datetime-local" label={t('change.arrivalScheduled', { station })} required
                  value={form.arrivalScheduledAt} hint={newDay || undefined}
                  error={arrivalTimeError(t, schedule, touched.arrivalScheduledAt) || undefined} {...field('arrivalScheduledAt')} />
                <OccTextField type="datetime-local" label={t('change.departureScheduled', { station })} required
                  value={form.departureScheduledAt} {...field('departureScheduledAt')}
                  error={departureTimeError(t, schedule, { touched: touched.departureScheduledAt, timeZone: zone, locale }) || undefined} />
                <OccSelectField label={t('change.stand')} value={form.standId} onChange={event => update('standId', event.target.value)}>
                  <option value="">{current?.stand?.code ? `${t('change.keepStand')} (${standDisplayCode(current.stand.code)})` : t('change.keepStand')}</option>
                  {stands.filter(stand => stand.id !== current?.stand?.id).map(stand =>
                    <option key={stand.id} value={stand.id}>{t('manual.standOption', { code: standDisplayCode(stand.code), terminal: stand.terminal?.code ?? '—' })}</option>)}
                </OccSelectField>
                <OccSelectField label={t('change.aircraftType')} value={form.aircraftTypeId} onChange={event => update('aircraftTypeId', event.target.value)}>
                  <option value="">{current?.aircraft?.icaoCode ? `${t('change.keepAircraftType')} (${current.aircraft.icaoCode})` : t('change.keepAircraftType')}</option>
                  {types.filter(type => type.id !== current?.aircraft?.id).map(type =>
                    <option key={type.id} value={type.id}>{t('manual.aircraftTypeOption', { manufacturer: type.manufacturer, model: type.model, code: type.icaoCode })}</option>)}
                </OccSelectField>
              </div>
              {catalogKey && !catalogAnswered && <p role="status" className="text-xs text-occ-muted">{t('change.catalogLoading')}</p>}
              {catalogAnswered && catalog.failed && <div role="alert" className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-occ-danger">{t('change.catalogError')}</span>
                <OccButton size="sm" onClick={() => setCatalogAttempt(value => value + 1)}>{t('change.catalogRetry')}</OccButton>
              </div>}
              <p className="text-xs text-occ-muted">{t('change.localHint', { station, zone: zone ?? t('manual.stationZone') })}</p>
            </>}
            <OccTextareaField label={t('change.reason')} hint={t('change.reasonHint')} required maxLength={500} rows={3}
              value={form.reason} error={reasonError(t, form.reason, touched.reason) || undefined} {...field('reason')} />
            {refreshed && <p role="status" className="rounded-lg border border-status-warning/30 bg-status-warning/10 p-3 text-sm text-ink-900">{t('change.refreshed')}</p>}
            {failure && <p role="alert" className="rounded-lg border border-status-danger/30 bg-status-danger/5 p-3 text-sm text-status-danger">{failure}</p>}
            <div className="flex flex-wrap items-start justify-end gap-2 border-t border-black/10 pt-4 dark:border-white/10">
              <div className="flex flex-col items-end gap-1">
                <OccButton onClick={onClose} disabled={busy} disabledReason={t('change.waitSubmit')}>{t('change.close')}</OccButton>
              </div>
              <div className="flex max-w-md flex-col items-end gap-1">
                <OccButton type="submit" variant={reschedule ? 'primary' : 'danger'} disabled={blocked}
                  disabledReason={reasons} busy={busy} busyLabel={t('change.submitting')}>
                  {t(SUBMITS[mode])}
                </OccButton>
              </div>
            </div>
          </form>}
      </section>
    </div>
  );
}
