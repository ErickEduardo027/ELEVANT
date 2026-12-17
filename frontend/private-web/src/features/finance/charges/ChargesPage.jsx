import { useCallback, useEffect, useId, useRef, useState } from 'react';
import ConfirmDialog from '../../../components/ConfirmDialog';
import Drawer from '../../../components/Drawer';
import EmptyState from '../../../components/EmptyState';
import FieldError, { fieldErrorProps } from '../../../components/FieldError';
import { MAX_AMOUNT, amountProblem, hasProblems, requiredDateProblem } from '../../../components/fieldRules';
import PageHeader from '../../../components/PageHeader';
import StackedTable from '../../../components/StackedTable';
import StatusBadge from '../../../components/StatusBadge';
import Tabs from '../../../components/Tabs';
import { useDepartmentAccess } from '../../access/DepartmentAccessContext';
import { TariffIcon } from '../components/icons';
import LoadFailure, { loadFailure } from '../components/LoadFailure';
import { latestPublishedStart, tariffCommandKeys, VersionFacts, VersionList } from '../tariffs/ServiceTariffsPage';
import { createCommandKeyHolder } from '../../../services/commandKeys';
import { tariffBookMessage } from '../../../services/financeErrors';
import {
  createChargeTariffDraft, deleteChargeTariffDraft, FINANCE_CURRENCIES, formatMoney, getChargeTariff, listBillingUnits,
  listCharges, listChargeTariffs, listFinanceServices, publishChargeTariff, saveCharge, saveChargeTariffDraft,
} from '../../../services/financeBookService';
import { businessToday, formatBusinessDate } from '../../../services/businessDay';

const fieldClass = 'mt-1 block w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm dark:border-white/10 dark:bg-surface-dark';

export const CATEGORY_LABELS = { Surcharge: 'Recargo', AdditionalCharge: 'Cargo adicional', Minimum: 'Mínimo', Manual: 'Manual' };
export const METHOD_LABELS = {
  FixedAmount: 'Importe fijo', PercentOfService: '% del servicio', PerHour: 'Por hora', PerMinute: 'Por minuto', PerUnit: 'Por unidad',
};
export const RULE_LABELS = {
  One: 'Una vez', ServiceDuration: 'Duración del servicio', OperationOverrun: 'Exceso sobre el fin planificado',
  ArrivalDelay: 'Demora de la llegada', ServiceQuantity: 'Cantidad del servicio',
};
/** Rules each method accepts; mirrors the API's shape validation. */
export const RULES_BY_METHOD = {
  FixedAmount: ['One'], PercentOfService: ['One'], PerHour: ['ServiceDuration', 'OperationOverrun', 'ArrivalDelay'],
  PerMinute: ['ServiceDuration', 'OperationOverrun', 'ArrivalDelay'], PerUnit: ['One', 'ServiceQuantity'],
};

const blankCharge = () => ({
  code: '', name: '', description: '', category: 'Surcharge', method: 'PercentOfService', quantityRule: 'One',
  graceMinutes: 0, roundingIncrement: 0, appliesToAllServices: true, serviceIds: [], allowMultiple: false,
  visibleToAgents: true, isActive: true, billingUnit: '',
});

function ChargeDrawer({ open, charge, services, units, onClose, onSaved }) {
  const [form, setForm] = useState(blankCharge);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saveKeys = useRef(createCommandKeyHolder());
  useEffect(() => {
    if (!open) return;
    setForm(charge ? { ...blankCharge(), ...charge, description: charge.description ?? '', billingUnit: charge.billingUnit ?? '' }
      : blankCharge());
    setError('');
  }, [open, charge]);
  const set = patch => setForm(current => ({ ...current, ...patch }));
  const timeBased = form.method === 'PerHour' || form.method === 'PerMinute';

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const id = charge?.id;
    const values = {
      ...form, description: form.description || null, billingUnit: form.billingUnit || null,
      graceMinutes: Number(form.graceMinutes), roundingIncrement: Number(form.roundingIncrement),
      serviceIds: form.appliesToAllServices ? null : form.serviceIds, expectedVersion: charge?.version ?? null,
    };
    try {
      // The same key goes with a retry of the same charge after an uncertain result (1-E).
      await saveKeys.current.run('save', { id: id ?? null, ...values }, key => saveCharge(id, values, key));
      onSaved(charge ? 'Cargo actualizado.' : 'Cargo creado. Asígnale un importe en el tarifario de cargos.');
    } catch (failure) {
      setError(tariffBookMessage(failure, { fallback: 'No se pudo guardar el cargo. Intenta de nuevo.' }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer open={open} onClose={onClose} title={charge ? 'Editar cargo' : 'Nuevo cargo'} widthClassName="lg:w-[560px]"
      description="Los agentes de rampa marcan el cargo; Finanzas lo valora con el tarifario de cargos."
      footer={<div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 text-sm">Cancelar</button>
        <button type="submit" form="charge-form" disabled={busy} className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{busy ? 'Guardando…' : 'Guardar cargo'}</button></div>}>
      {open && (
        <form id="charge-form" onSubmit={submit} className="space-y-4">
          {error && <p role="alert" className="rounded-lg bg-status-danger/10 p-3 text-sm text-status-danger">{error}</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <label className="text-xs font-semibold">Código<input required minLength={2} maxLength={32} pattern="[A-Za-z0-9_\-]+" value={form.code} onChange={event => set({ code: event.target.value.toUpperCase() })} className={fieldClass} /></label>
            <label className="text-xs font-semibold">Nombre<input required maxLength={120} value={form.name} onChange={event => set({ name: event.target.value })} className={fieldClass} /></label>
          </div>
          <label className="block text-xs font-semibold">Descripción para el agente<textarea maxLength={500} rows={2} value={form.description} onChange={event => set({ description: event.target.value })} className={fieldClass} /></label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-xs font-semibold">Categoría<select value={form.category} onChange={event => set({ category: event.target.value })} className={fieldClass}>
              {Object.entries(CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label className="text-xs font-semibold">Cálculo<select value={form.method} onChange={event => set({ method: event.target.value, quantityRule: RULES_BY_METHOD[event.target.value][0] })} className={fieldClass}>
              {Object.entries(METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label className="text-xs font-semibold">Cantidad<select value={form.quantityRule} onChange={event => set({ quantityRule: event.target.value })} className={fieldClass}>
              {RULES_BY_METHOD[form.method].map(value => <option key={value} value={value}>{RULE_LABELS[value]}</option>)}</select></label>
          </div>
          {timeBased && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold">Minutos de gracia<input type="number" min="0" max="1440" value={form.graceMinutes} onChange={event => set({ graceMinutes: event.target.value })} className={fieldClass} /></label>
              <label className="text-xs font-semibold">Redondear hacia arriba cada ({form.method === 'PerHour' ? 'horas' : 'minutos'})<input type="number" min="0" step="0.25" value={form.roundingIncrement} onChange={event => set({ roundingIncrement: event.target.value })} className={fieldClass} /></label>
            </div>
          )}
          <label className="block text-xs font-semibold">Unidad de cobro{form.method === 'PerUnit' ? '' : ' (opcional)'}
            <select required={form.method === 'PerUnit'} value={form.billingUnit} onChange={event => set({ billingUnit: event.target.value })} className={fieldClass}>
              <option value="">—</option>{units.map(unit => <option key={unit.code} value={unit.code}>{unit.name}</option>)}</select></label>
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold">Servicios a los que aplica</legend>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.appliesToAllServices} onChange={event => set({ appliesToAllServices: event.target.checked })} />Todos los servicios</label>
            {!form.appliesToAllServices && (
              <div className="flex max-h-48 flex-wrap gap-2 overflow-y-auto">
                {services.map(service => (
                  <label key={service.id} className="flex min-h-[36px] items-center gap-2 rounded-lg border border-black/10 px-2 text-xs dark:border-white/10">
                    <input type="checkbox" checked={form.serviceIds.includes(service.id)} onChange={() => set({
                      serviceIds: form.serviceIds.includes(service.id) ? form.serviceIds.filter(id => id !== service.id) : [...form.serviceIds, service.id],
                    })} />{service.code}</label>
                ))}
              </div>
            )}
          </fieldset>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {[['allowMultiple', 'Puede aplicarse varias veces'], ['visibleToAgents', 'Visible en la app de rampa'], ['isActive', 'Activo']].map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form[key]} onChange={event => set({ [key]: event.target.checked })} />{label}</label>
            ))}
          </div>
        </form>
      )}
    </Drawer>
  );
}

function Catalog({ perms }) {
  const [charges, setCharges] = useState(null);
  const [services, setServices] = useState([]);
  const [units, setUnits] = useState([]);
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  // A list that failed to load shows a recoverable error, never «Sin cargos».
  const [loadError, setLoadError] = useState(null);
  const load = useCallback(async () => {
    try { setCharges(await listCharges()); setLoadError(null); }
    catch (failure) {
      setLoadError(loadFailure(failure, tariffBookMessage(failure, {
        fallback: 'No se pudieron cargar los cargos. Revisa la conexión e intenta de nuevo.',
        forbidden: 'No tienes permiso para consultar los cargos.' })));
    }
  }, []);
  useEffect(() => {
    void load();
    Promise.all([listFinanceServices().catch(() => []), listBillingUnits().catch(() => [])]).then(([serviceList, unitList]) => {
      setServices(serviceList.filter(service => service.isActive));
      setUnits(unitList.filter(unit => unit.isActive));
    });
  }, [load]);
  return (
    <section className="space-y-3">
      {perms.create && <div className="flex justify-end"><button type="button" onClick={() => { setEditing(null); setOpen(true); }} className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white">Nuevo cargo</button></div>}
      {notice && <p role="status" className="rounded-lg bg-status-success/10 p-3 text-sm">{notice}</p>}
      <LoadFailure failure={loadError} onRetry={() => { void load(); }} />
      {!charges ? !loadError && <p role="status" className="text-sm">Cargando cargos…</p> : charges.length === 0 ? (
        <EmptyState icon={TariffIcon} title="Sin cargos" description="Crea los cargos y recargos que los agentes podrán aplicar." />
      ) : (
        <StackedTable className="rounded-xl border border-black/5 bg-white dark:border-white/5 dark:bg-surface-dark-card">
          <table className="table-stack w-full min-w-[720px] text-left text-sm">
            <thead className="bg-black/[.03] text-xs uppercase text-text-secondary-light dark:bg-white/[.03]"><tr><th className="p-3">Cargo</th><th className="p-3">Categoría</th><th className="p-3">Cálculo</th><th className="p-3">Alcance</th><th className="p-3">Estado</th>{perms.update && <th className="p-3">Acción</th>}</tr></thead>
            <tbody>{charges.map(charge => (
              <tr key={charge.id} className="border-t border-black/5 dark:border-white/5">
                <td className="p-3"><strong>{charge.name}</strong><span className="block text-xs text-text-secondary-light">{charge.code}</span></td>
                <td className="p-3">{CATEGORY_LABELS[charge.category] ?? charge.category}</td>
                <td className="p-3 text-xs">{METHOD_LABELS[charge.method]} · {RULE_LABELS[charge.quantityRule]}{charge.graceMinutes ? ` · gracia ${charge.graceMinutes} min` : ''}</td>
                <td className="p-3 text-xs">{charge.appliesToAllServices ? 'Todos los servicios' : `${charge.serviceIds.length} servicio(s)`}{charge.visibleToAgents ? '' : ' · oculto en rampa'}</td>
                <td className="p-3"><StatusBadge tone={charge.isActive ? 'success' : 'neutral'} label={charge.isActive ? 'Activo' : 'Inactivo'} /></td>
                {perms.update && <td className="p-3"><button type="button" onClick={() => { setEditing(charge); setOpen(true); }} className="min-h-[32px] text-xs font-semibold text-accent-600">Editar</button></td>}
              </tr>
            ))}</tbody>
          </table>
        </StackedTable>
      )}
      <ChargeDrawer open={open} charge={editing} services={services} units={units} onClose={() => setOpen(false)}
        onSaved={message => { setOpen(false); setNotice(message); void load(); }} />
    </section>
  );
}

/**
 * What a charge tariff draft still has wrong before «Guardar» or «Publicar» (16-dic), which are not a form's submit: a
 * start date, and for every charge an amount (empty means «Sin importe») and a minimum (empty means 0) that are numbers
 * between 0 and MAX_AMOUNT. `rates` is keyed by the charge id.
 */
export function chargeTariffProblems(validFrom, rates) {
  return {
    validFrom: requiredDateProblem(validFrom, 'la fecha «Vigente desde»'),
    rates: Object.fromEntries(rates.map(rate => [rate.chargeId, {
      value: amountProblem(rate.value, { required: false }), minimumAmount: amountProblem(rate.minimumAmount, { required: false }),
    }])),
  };
}

function ChargeTariff({ perms }) {
  const [currency, setCurrency] = useState('USD');
  const [versions, setVersions] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [rates, setRates] = useState([]);
  const [charges, setCharges] = useState([]);
  const [validFrom, setValidFrom] = useState('');
  const errorId = useId();
  // The fields say what is wrong once «Guardar» or «Publicar» was tried, and keep saying it while they are corrected.
  const [checked, setChecked] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ tone: '', text: '' });
  // A list that failed to load shows a recoverable error, never «Sin tarifario de cargos».
  const [loadError, setLoadError] = useState(null);
  /** Bumped on every list read so the selected detail and its version are re-read after a save. */
  const [reloads, setReloads] = useState(0);
  const commandKeys = useRef(tariffCommandKeys());

  const load = useCallback(async keep => {
    try {
      const list = await listChargeTariffs(currency);
      setVersions(list);
      setLoadError(null);
      setReloads(value => value + 1);
      setSelectedId(keep && list.some(item => item.id === keep) ? keep
        : list.find(item => item.status === 'Draft')?.id ?? list.find(item => item.status === 'Published')?.id ?? list[0]?.id ?? null);
    } catch (failure) {
      setVersions(null);
      setLoadError(loadFailure(failure, tariffBookMessage(failure, {
        fallback: 'No se pudo cargar el tarifario de cargos. Revisa la conexión e intenta de nuevo.',
        forbidden: 'No tienes permiso para consultar el tarifario de cargos.' })));
    }
  }, [currency]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { listCharges().then(setCharges).catch(() => setCharges([])); }, []);
  useEffect(() => {
    if (!selectedId) { setDetail(null); return undefined; }
    let active = true;
    getChargeTariff(selectedId).then(result => {
      if (!active) return;
      setDetail(result);
      setRates(result.rates);
      setValidFrom(result.summary.validFrom);
      setChecked(false);
    }).catch(failure => active && setMessage({ tone: 'error', text: tariffBookMessage(failure, {
      fallback: 'No se pudo cargar la versión. Revisa la conexión e intenta de nuevo.' }) }));
    return () => { active = false; };
  }, [selectedId, reloads]);

  const editable = perms.update && detail?.summary.status === 'Draft';
  const draftActions = (perms.update || perms.delete || perms.publish) && detail?.summary.status === 'Draft';
  /**
   * Runs a command with the Idempotency-Key of its intent (`create`, `save`, `publish`, `delete`): a retry after an
   * uncertain result sends the same key with the same body. A failure is explained by its code (1-E); the versions
   * are read again either way.
   */
  async function run(intent, body, send, success) {
    setBusy(true);
    setMessage({ tone: '', text: '' });
    try {
      const result = await commandKeys.current[intent].run(intent, body, send);
      setMessage({ tone: 'success', text: success });
      await load(result?.id ?? selectedId);
    } catch (failure) {
      setMessage({ tone: 'error', text: tariffBookMessage(failure) });
      await load(selectedId);
    } finally {
      setBusy(false);
    }
  }
  const rows = charges.filter(charge => charge.isActive || rates.some(rate => rate.chargeId === charge.id)).map(charge => ({
    charge, rate: rates.find(item => item.chargeId === charge.id),
  }));
  const setRate = (charge, patch) => setRates(current => {
    const existing = current.find(item => item.chargeId === charge.id);
    if (!existing) return [...current, { chargeId: charge.id, chargeCode: charge.code, chargeName: charge.name, method: charge.method, value: 0, minimumAmount: 0, ...patch }];
    return current.map(item => (item.chargeId === charge.id ? { ...item, ...patch } : item));
  });
  function createDraft() {
    const values = { currencyCode: currency, validFrom: businessToday(), note: null,
      copyFromVersionId: versions?.find(version => version.status === 'Published')?.id ?? null };
    return run('create', values, key => createChargeTariffDraft(values, key), 'Borrador creado.');
  }
  const problems = chargeTariffProblems(validFrom, rates);
  const shown = checked ? problems : null;
  function validate() {
    setChecked(true);
    if (!hasProblems(problems)) return true;
    setMessage({ tone: 'error', text: 'Corrige los campos marcados: hay una fecha vacía o importes negativos o fuera de rango.' });
    return false;
  }
  function save() {
    if (!validate()) return Promise.resolve();
    const { id } = detail.summary;
    const values = {
      validFrom, validTo: null, note: detail.summary.note, expectedVersion: detail.summary.version,
      rates: rates.filter(rate => rate.value !== '' && rate.value !== null).map(rate => ({ chargeId: rate.chargeId,
        value: Number(rate.value), minimumAmount: Number(rate.minimumAmount || 0) })),
    };
    return run('save', { id, ...values }, key => saveChargeTariffDraft(id, values, key), 'Borrador guardado.');
  }
  function publish() {
    const { id, version } = detail.summary;
    return run('publish', { id, expectedVersion: version }, key => publishChargeTariff(id, version, key),
      'Tarifario publicado.');
  }
  function discardDraft() {
    const { id, version } = detail.summary;
    return run('delete', { id, expectedVersion: version }, key => deleteChargeTariffDraft(id, version, key),
      'Borrador descartado.');
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold">Moneda<select value={currency} onChange={event => setCurrency(event.target.value)} className={fieldClass}>{FINANCE_CURRENCIES.map(code => <option key={code}>{code}</option>)}</select></label>
        {perms.create && !versions?.some(version => version.status === 'Draft') && (
          <button type="button" disabled={busy} onClick={() => void createDraft()}
            className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">Nueva versión</button>
        )}
      </div>
      {message.text && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`rounded-lg p-3 text-sm ${message.tone === 'error' ? 'bg-status-danger/10 text-status-danger' : 'bg-status-success/10'}`}>{message.text}</p>}
      <LoadFailure failure={loadError} onRetry={() => { void load(selectedId); }} />
      {!versions ? (loadError ? null : <p role="status" className="text-sm">Cargando…</p>) : versions.length === 0 ? (
        <EmptyState icon={TariffIcon} title="Sin tarifario de cargos" description={`Aún no hay importes de cargos en ${currency}.`} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(14rem,18rem)_minmax(0,1fr)]">
          <VersionList versions={versions} selectedId={selectedId} onSelect={setSelectedId} />
          {detail && (
            <section className="min-w-0 space-y-3 rounded-xl border border-black/5 bg-white p-4 dark:border-white/5 dark:bg-surface-dark-card">
              {editable ? <div className="max-w-xs"><label className="block text-xs font-semibold">Vigente desde<input type="date" required value={validFrom} onChange={event => setValidFrom(event.target.value)} {...fieldErrorProps(`${errorId}-from`, shown?.validFrom)} className={fieldClass} /></label>
                <FieldError id={`${errorId}-from`} message={shown?.validFrom} /></div>
                : <VersionFacts facts={[['Vigente desde', formatBusinessDate(detail.summary.validFrom)]]} />}
              <StackedTable>
                <table className="table-stack w-full min-w-[560px] text-left text-sm">
                  <thead className="text-xs uppercase text-text-secondary-light"><tr><th className="p-2">Cargo</th><th className="p-2">Cálculo</th><th className="p-2">Importe</th><th className="p-2">Mínimo</th></tr></thead>
                  <tbody>{rows.map(({ charge, rate }) => (
                    <tr key={charge.id} className="border-t border-black/5 dark:border-white/5">
                      <td className="p-2"><strong>{charge.name}</strong><span className="block text-xs text-text-secondary-light">{charge.code}</span></td>
                      <td className="p-2 text-xs">{METHOD_LABELS[charge.method]}</td>
                      <td className="p-2">{editable ? <><input aria-label={`Importe de ${charge.code}`} type="number" min="0" max={MAX_AMOUNT} step="0.01" value={rate?.value ?? ''} placeholder="Sin importe" onChange={event => setRate(charge, { value: event.target.value })} {...fieldErrorProps(`${errorId}-${charge.id}-value`, shown?.rates[charge.id]?.value)} className={fieldClass} />
                        <FieldError id={`${errorId}-${charge.id}-value`} message={shown?.rates[charge.id]?.value} /></>
                        : rate ? (charge.method === 'PercentOfService' ? `${rate.value} %` : formatMoney(rate.value, detail.summary.currencyCode)) : '—'}</td>
                      <td className="p-2">{editable ? <><input aria-label={`Mínimo de ${charge.code}`} type="number" min="0" max={MAX_AMOUNT} step="0.01" value={rate?.minimumAmount ?? ''} onChange={event => setRate(charge, { minimumAmount: event.target.value })} {...fieldErrorProps(`${errorId}-${charge.id}-minimum`, shown?.rates[charge.id]?.minimumAmount)} className={fieldClass} />
                        <FieldError id={`${errorId}-${charge.id}-minimum`} message={shown?.rates[charge.id]?.minimumAmount} /></>
                        : rate ? formatMoney(rate.minimumAmount, detail.summary.currencyCode) : '—'}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </StackedTable>
              {draftActions && (
                <div className="flex flex-wrap justify-end gap-2">
                  {perms.delete && <button type="button" disabled={busy} onClick={() => setConfirm('delete')} className="rounded-lg border border-status-danger/40 px-4 py-2 text-sm font-semibold text-status-danger">Descartar borrador</button>}
                  {perms.update && <button type="button" disabled={busy} onClick={() => void save()} className="rounded-lg border border-accent-600 px-4 py-2 text-sm font-semibold text-accent-600">Guardar</button>}
                  {perms.publish && <button type="button" disabled={busy} onClick={() => { if (validate()) setConfirm('publish'); }} className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white">Publicar</button>}
                </div>
              )}
            </section>
          )}
        </div>
      )}
      <ConfirmDialog open={confirm === 'publish'} title="Publicar tarifario de cargos" description="La versión pasa a ser la vigente y la anterior queda como histórica. Guarda antes los cambios pendientes."
        confirmLabel="Publicar" onClose={() => setConfirm(null)}
        onConfirm={async () => {
          setConfirm(null);
          const latest = latestPublishedStart(versions);
          if (latest && detail.summary.validFrom <= latest) {
            setMessage({ tone: 'error', text: `La vigencia debe empezar después del ${formatBusinessDate(latest, { style: 'long' })}, inicio de la última versión publicada. Cambia «Vigente desde» y guarda.` });
            return;
          }
          await publish();
        }} />
      <ConfirmDialog open={confirm === 'delete'} title="Descartar borrador" description="El borrador se eliminará." confirmLabel="Descartar"
        onClose={() => setConfirm(null)}
        onConfirm={async () => { setConfirm(null); await discardDraft(); }} />
    </div>
  );
}

export default function ChargesPage() {
  const { access } = useDepartmentAccess();
  // «Crear» opens drafts, «Modificar» edits them, «Eliminar» discards them and «Publicar» makes them current.
  const perms = { create: Boolean(access?.can('finance.charges.create')), update: Boolean(access?.can('finance.charges.update')),
    delete: Boolean(access?.can('finance.charges.delete')), publish: Boolean(access?.can('finance.charges.publish')) };
  const [tab, setTab] = useState('catalog');
  return (
    <div className="mx-auto max-w-[1440px] space-y-5 3xl:max-w-[1760px]">
      <PageHeader eyebrow="Finanzas" title="Tarifario de cargos"
        description="Recargos y cargos que los agentes de rampa aplican a los servicios, y sus importes por moneda." />
      <Tabs activeId={tab} onChange={setTab} tabs={[{ id: 'catalog', label: 'Catálogo de cargos' }, { id: 'tariff', label: 'Importes' }]} />
      {tab === 'catalog' ? <Catalog perms={perms} /> : <ChargeTariff perms={perms} />}
    </div>
  );
}
