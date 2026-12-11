'use client';

import { useEffect, useId, useState } from 'react';
import DisabledReason from '../../../components/DisabledReason';
import { useOptionalDepartmentAccess } from '../../access/DepartmentAccessContext';
import { billingUnitLabel } from '../../../services/billingUnits';
import { formatBusinessDate } from '../../../services/businessDay';
import { formatMoney } from '../../../services/financeBookService';
import {
  contractPackageError, createPackageCommand, listContractPackages, listFinancePackages, setContractPackages,
} from '../../../services/financePackagesService';
import { FLIGHT_DIRECTION_LABELS, PACKAGE_STATUS, packageScopeLabel, statusMeta } from '../../finance/financeLabels';

const buttonClass = 'rounded-lg border border-black/15 px-3 py-2 text-xs font-semibold disabled:opacity-50 dark:border-white/15';

// DateOnly values arrive as ISO dates: compare calendar days without timezone conversion.
// A retired publication stays in the history: it is never offered, and it never lets the version it
// replaced become effective again (1-N27).
function eligiblePackages(catalog, draft) {
  if (!draft.validFrom) return [];
  const effective = new Map();
  for (const item of catalog) {
    if (!['Published', 'Superseded', 'Retired'].includes(item.status) ||
        item.currencyCode !== draft.currencyCode || item.validFrom > draft.validFrom) continue;
    const previous = effective.get(item.code);
    if (!previous || item.validFrom > previous.validFrom ||
        (item.validFrom === previous.validFrom && item.versionNumber > previous.versionNumber))
      effective.set(item.code, item);
  }
  // Check coverage after selecting the effective version; an expired replacement must not revive an older one.
  return [...effective.values()].filter(item => item.status !== 'Retired' &&
    (!item.validTo || (draft.validTo && item.validTo >= draft.validTo)));
}

// The same coverage eligiblePackages asks for: from the contract's start and until its end, or with no end date.
function coverage(draft) {
  if (!draft.validFrom) return '';
  const from = formatBusinessDate(draft.validFrom);
  return draft.validTo ? ` vigente del ${from} al ${formatBusinessDate(draft.validTo)} (o sin fecha final)`
    : ` vigente desde el ${from} y sin fecha final`;
}

// CN-42: Contracts cannot open Finance, so the empty state says who creates packages and what to ask for.
function NoEligiblePackages({ catalog, draft }) {
  const currency = draft.currencyCode;
  const published = catalog.some(item => item.currencyCode === currency && ['Published', 'Superseded'].includes(item.status));
  return <p className="text-xs text-text-secondary-light">
    {published ? `No hay paquetes en ${currency} elegibles para la vigencia del contrato.`
      : `Finanzas todavía no tiene paquetes publicados en ${currency}.`}
    {' '}Finanzas crea y publica los paquetes en Configuración › Paquetes: pídele uno en {currency}
    {coverage(draft)} y luego pulsa «Actualizar paquetes».</p>;
}

function PackageDefinition({ item }) {
  return <div className="min-w-0 text-xs">
    <strong className="block break-words text-sm">{item.code} · v{item.versionNumber} · {item.name}</strong>
    <p className="mt-1">{statusMeta(PACKAGE_STATUS, item.status).label} · {formatMoney(item.basePrice, item.currencyCode)} · {packageScopeLabel(item.scope)}
      {item.scope === 'Flight' && ` · ${FLIGHT_DIRECTION_LABELS[item.flightDirection] ?? 'Sin dirección'}`}
      {item.scope === 'Period' && ` · ${item.periodDays} días`}</p>
    <p className="mt-1 text-text-secondary-light">Desde {formatBusinessDate(item.validFrom)}{item.validTo ? ` hasta ${formatBusinessDate(item.validTo)}` : ' · sin fecha final'}</p>
    <ul className="mt-2 space-y-1 text-text-secondary-light dark:text-text-secondary-dark">
      {item.components.map(component => <li key={component.serviceId} className="break-words">
        {component.serviceCode} · {component.serviceName}: incluye {component.includedQuantity} (unidad: {billingUnitLabel(component.billingUnit)}); excedente de {component.excessBlockSize} por {formatMoney(component.excessBlockPrice, item.currencyCode)}.
      </li>)}
    </ul>
  </div>;
}

export default function ContractPackagesPanel({ draft, canEdit = true, disabled = false, onSaved, onBusyChange, onDirtyChange }) {
  const access = useOptionalDepartmentAccess();
  const editable = canEdit && (access?.can('contracts.drafts.update') ?? canEdit) && (draft.versionStatus ?? 'Draft') === 'Draft';
  const [state, setState] = useState({ status: 'loading', bound: [], catalog: [], error: '', catalogError: '' });
  const [selectedIds, setSelectedIds] = useState([]);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [awaitingVersion, setAwaitingVersion] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [command] = useState(createPackageCommand);

  useEffect(() => {
    let active = true;
    setState(current => ({ ...current, status: 'loading' }));
    setAwaitingVersion(false); setError('');
    onDirtyChange?.(false);
    Promise.allSettled([listContractPackages(draft.id), editable ? listFinancePackages() : Promise.resolve([])])
      .then(([bound, catalog]) => {
        if (!active) return;
        setState({ status: bound.status === 'fulfilled' ? 'ready' : 'error',
          bound: bound.status === 'fulfilled' ? bound.value : [], catalog: catalog.status === 'fulfilled' ? catalog.value : [],
          error: bound.status === 'rejected' ? contractPackageError(bound.reason) : '',
          catalogError: catalog.status === 'rejected' ? contractPackageError(catalog.reason) : '' });
        setSelectedIds(bound.status === 'fulfilled' ? bound.value.map(item => item.id) : []);
      });
    return () => { active = false; };
  }, [draft.id, draft.version, draft.currencyCode, draft.validFrom, draft.validTo, editable, reload, onDirtyChange]);

  const available = eligiblePackages(state.catalog, draft);
  const choices = [...state.bound, ...available.filter(item => !state.bound.some(bound => bound.id === item.id))];
  const dirty = selectedIds.length !== state.bound.length || selectedIds.some(id => !state.bound.some(item => item.id === id));
  const hasIneligible = selectedIds.some(id => !available.some(item => item.id === id));
  const locked = disabled || busy || awaitingVersion || !draft.version;
  const refreshReasonId = useId();
  const saveReasonId = useId();
  // 10-dic: what «Actualizar paquetes» and «Guardar paquetes» wait for (never a silent disabled button; a command on
  // its way is not a reason). The same rules as their `disabled`.
  const waitsForDraft = disabled ? 'Guarda primero los cambios del borrador.'
    : awaitingVersion ? 'Espera la versión nueva del borrador; si no llega, actualiza el borrador.'
      : !draft.version ? 'Actualiza el borrador para obtener su versión vigente.' : null;
  const refreshWaits = busy ? null : (disabled || awaitingVersion ? waitsForDraft : null);
  const saveBlockers = [waitsForDraft,
    state.catalogError ? 'Los paquetes no se pudieron leer: pulsa «Actualizar paquetes».'
      : hasIneligible ? 'Quita el paquete que ya no es elegible.' : null].filter(Boolean);
  const saveWaits = busy || !(locked || !dirty || hasIneligible || state.catalogError) ? []
    : saveBlockers.length ? saveBlockers : ['Marca o quita un paquete: la selección no cambió.'];

  function toggle(id, checked) {
    const next = checked ? [...selectedIds, id] : selectedIds.filter(value => value !== id);
    setSelectedIds(next); setError(''); setNotice('');
    onDirtyChange?.(next.length !== state.bound.length || next.some(value => !state.bound.some(item => item.id === value)));
  }

  async function save() {
    if (!editable || locked || !dirty || hasIneligible || state.status !== 'ready' || state.catalogError) return;
    setBusy(true); onBusyChange?.(true); setError(''); setNotice('');
    try {
      await command(`bind:${draft.id}`, { expectedVersion: draft.version, packageVersionIds: [...selectedIds].sort() }, body => setContractPackages(draft.id, body));
      setAwaitingVersion(true);
      setState(current => ({ ...current, bound: choices.filter(item => selectedIds.includes(item.id)) }));
      onDirtyChange?.(false);
      setNotice('Paquetes guardados.');
      try { await onSaved?.(); }
      catch { setError('Los paquetes se guardaron. Actualiza el borrador para obtener su versión vigente antes de continuar.'); }
    } catch (failure) { setError(contractPackageError(failure)); }
    finally { setBusy(false); onBusyChange?.(false); }
  }

  return <section aria-label="Paquetes del contrato" className="mt-5 space-y-3 border-t border-black/10 pt-4 dark:border-white/10">
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-bold">Paquetes del contrato</h3>
      <p className="mt-1 text-xs text-text-secondary-light">Definidos por Finanzas en {draft.currencyCode}. Precio y cobertura se conservan por versión.</p></div>
      <button type="button" disabled={busy || disabled || awaitingVersion} onClick={() => setReload(value => value + 1)}
        aria-describedby={refreshWaits ? refreshReasonId : undefined} className={buttonClass}>Actualizar paquetes</button>
      <DisabledReason id={refreshReasonId} reason={refreshWaits} className="basis-full text-right" /></div>
    {state.status === 'loading' ? <p role="status" className="text-xs">Cargando paquetes del contrato…</p>
      : state.status === 'error' ? <p role="alert" className="text-xs text-status-danger">{state.error}</p>
        : <>
          {state.bound.length === 0 && <p className="text-xs text-text-secondary-light">Este contrato no tiene paquetes seleccionados.</p>}
          {state.catalogError && <p role="alert" className="text-xs text-status-danger">{state.catalogError}</p>}
          {editable && <p className="text-xs text-text-secondary-light">Selecciona la versión vigente al inicio y con cobertura durante todo el contrato. Cada servicio puede estar cubierto por un solo paquete.</p>}
          {choices.map(item => <div key={item.id} role="group" aria-label={`Paquete ${item.code} v${item.versionNumber}`} className="flex items-start gap-3 rounded-lg border border-black/10 p-3 dark:border-white/10">
            {editable && <input type="checkbox" aria-label={`Seleccionar ${item.code} v${item.versionNumber}`} checked={selectedIds.includes(item.id)}
              disabled={locked || Boolean(state.catalogError) || (!selectedIds.includes(item.id) && !available.some(candidate => candidate.id === item.id))}
              onChange={event => toggle(item.id, event.target.checked)} className="mt-1 shrink-0" />}
            <PackageDefinition item={item} />
          </div>)}
          {editable && available.length === 0 && !state.catalogError && <NoEligiblePackages catalog={state.catalog} draft={draft} />}
          {editable && !state.catalogError && hasIneligible && <p role="alert" className="text-xs text-status-danger">Un paquete seleccionado ya no es elegible. Quita esa selección y elige una versión vigente en la moneda del contrato antes de guardar.</p>}
          {editable && disabled && <p className="text-xs text-text-secondary-light">Guarda primero los cambios del borrador para seleccionar paquetes.</p>}
          {editable && !draft.version && <p role="alert" className="text-xs text-status-danger">Actualiza el borrador para obtener su versión vigente.</p>}
          {editable && <button type="button" disabled={locked || !dirty || hasIneligible || Boolean(state.catalogError)} onClick={() => void save()}
            aria-describedby={saveWaits.length ? saveReasonId : undefined} className={`${buttonClass} border-accent-600 text-accent-600`}>Guardar paquetes</button>}
          {editable && <DisabledReason id={saveReasonId} reason={saveWaits} />}
        </>}
    {notice && <p role="status" className="text-xs text-status-success">{notice}</p>}
    {error && <p role="alert" className="text-xs text-status-danger">{error}</p>}
  </section>;
}
