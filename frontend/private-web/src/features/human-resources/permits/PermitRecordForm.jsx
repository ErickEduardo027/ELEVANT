import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Combobox from '../../../components/Combobox';
import DisabledReason from '../../../components/DisabledReason';
import { hasReason } from '../../../components/reasonList';
import { businessToday } from '../../../services/businessDay';
import { getRampProfiles } from '../../../services/commercialGovernanceApi';
import { getHumanResourcesPermits, recordHumanResourcesPermit } from
  '../../../services/humanResourcesPermitsReadService';
import usePermitTypeCatalog from './usePermitTypeCatalog';
import { trimmedLengthProblem, withRule } from '../../../components/formValidation';

/**
 * Message for a permit's document number that is not 2 to 64 letters, digits and the separators a document carries
 * (hyphen, slash, dot, space), starting with a letter or digit (hallazgo 1), or ''. Empty is left to `required`.
 */
export function permitNumberProblem(value) {
  const length = trimmedLengthProblem(value, 2, 64);
  if (length) return length;
  const trimmed = (value ?? '').trim();
  return !trimmed || /^[\p{L}\d][\p{L}\d ./-]*$/u.test(trimmed)
    ? '' : 'Usa letras, dígitos, guiones, barras o puntos, p. ej. IDAC-2026-0145.';
}
import { AGENT_PLACEHOLDER, CHOOSE_ACTIVE_AGENT, CHOOSE_AGENT, NO_ACTIVE_AGENTS, rampAgentOptions, rampAgentProblem }
  from '../rampAgentOptions';

const day = iso => iso.split('-').reverse().join('/');

/** The expiry rule next to its field: the same day as the issue or later, like the server, or ''. */
export const permitExpiryProblem = ({ issuedOn, expiresOn }) => (expiresOn && issuedOn && expiresOn < issuedOn
  ? `El vencimiento debe ser igual o posterior a la emisión (${day(issuedOn)}).` : '');

/** What a refused record says by status: the server sends no Problem Details code for these rules. */
export function permitFailureMessage(failure) {
  return failure?.status === 404
    ? 'El agente ya no existe o dejó de estar activo, o el tipo de documento no está disponible. Revisa la selección.'
    : 'No se pudo guardar. Revisa el número (2 a 64 caracteres) y las fechas: emisión no futura y vencimiento igual o posterior.';
}

export default function PermitRecordForm({ initialPermit, onRecorded, onClose, onDenied }) {
  const [rampProfileId, setRampProfileId] = useState(initialPermit?.rampProfileId ?? '');
  const [documentType, setDocumentType] = useState(initialPermit?.documentType ?? '');
  const [fields, setFields] = useState({ documentNumber: '', issuedOn: '', expiresOn: '' });
  const [catalog, setCatalog] = useState({ status: 'loading', profiles: [] });
  const [lookup, setLookup] = useState({ status: 'idle', current: null });
  const [lookupRevision, setLookupRevision] = useState(0);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // ADR-0045: the system types and the active custom ones of «Configuración» (the system ones without the catalog).
  const permitTypes = usePermitTypeCatalog();
  const documentTypes = permitTypes.types.filter(type => type.isActive || type.code === initialPermit?.documentType);
  const mounted = useRef(true);
  const reasonId = useId();
  // AVIAM's business day, like the server validates it (2-N31).
  const today = businessToday();

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    getRampProfiles()
      .then(result => {
        // Every profile: the agent field lists the active ones, and a renewal's inactive agent as one it cannot take.
        if (active) setCatalog({ status: 'ready', profiles: result.profiles });
      })
      .catch(failure => {
        if (!active) return;
        if (failure?.status === 401 || failure?.status === 403) onDenied(failure.status);
        else setCatalog({ status: 'error', profiles: [] });
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!rampProfileId || !documentType) {
      setLookup({ status: 'idle', current: null });
      return undefined;
    }
    const controller = new AbortController();
    setLookup({ status: 'loading', current: null });
    getHumanResourcesPermits({ page: 1, limit: 1, rampProfileId, documentType },
      { signal: controller.signal })
      .then(page => {
        if (!controller.signal.aborted)
          setLookup({ status: 'ready', current: page.permits[0] ?? null,
            rampProfileId, documentType });
      })
      .catch(failure => {
        if (controller.signal.aborted || failure?.name === 'AbortError') return;
        if (failure?.status === 401 || failure?.status === 403) onDenied(failure.status);
        else setLookup({ status: 'error', current: null });
      });
    return () => controller.abort();
  }, [rampProfileId, documentType, lookupRevision]);

  function changeSelection(name, value) {
    if (name === 'agent') setRampProfileId(value);
    else setDocumentType(value);
    setPending(null);
    setError('');
  }

  function changeField(name, value) {
    setFields(previous => ({ ...previous, [name]: value }));
    setPending(null);
    setError('');
  }

  async function submitRecord() {
    if (busy || catalog.status !== 'ready' || lookup.status !== 'ready' ||
        lookup.rampProfileId !== rampProfileId || lookup.documentType !== documentType) return;
    if (!fields.documentNumber.trim() || fields.documentNumber.trim().length < 2 ||
        fields.documentNumber.trim().length > 64 || !fields.issuedOn || !fields.expiresOn ||
        fields.issuedOn > today || fields.issuedOn > fields.expiresOn) {
      setError('Revisa el número y las fechas: emisión no futura y vencimiento igual o posterior.');
      return;
    }
    const request = { rampProfileId, documentType,
      expectedCurrentId: lookup.current?.id ?? null, ...fields };
    const intent = pending ?? { id: crypto.randomUUID(), request };
    setPending(intent);
    setBusy(true);
    setError('');
    try {
      const receipt = await recordHumanResourcesPermit(intent.id, intent.request);
      if (!mounted.current) return;
      setPending(null);
      onRecorded(receipt);
    } catch (failure) {
      if (!mounted.current) return;
      if (failure?.status === 409) {
        setPending(null);
        setLookup({ status: 'loading', current: null });
        setLookupRevision(value => value + 1);
        setError('El ciclo cambió mientras editabas. Revisamos el registro actual; confirma antes de guardar de nuevo.');
      } else if (failure?.status === 401 || failure?.status === 403) {
        setPending(null);
        onDenied(failure.status);
      } else if (failure?.status === 400 || failure?.status === 404) {
        setPending(null);
        setLookup({ status: 'loading', current: null });
        setLookupRevision(value => value + 1);
        setError(permitFailureMessage(failure));
      } else {
        setError('No pudimos confirmar el resultado. Reintenta el mismo registro sin modificarlo para evitar duplicados.');
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const agentOptions = useMemo(() => rampAgentOptions(catalog.profiles, initialPermit?.rampProfileId
    ? { id: initialPermit.rampProfileId, name: initialPermit.agentName } : null), [catalog.profiles, initialPermit]);
  const agentProblem = rampAgentProblem(agentOptions, rampProfileId);
  const lookupFresh = lookup.status === 'ready' && lookup.rampProfileId === rampProfileId &&
    lookup.documentType === documentType;
  const canSubmit = catalog.status === 'ready' && lookupFresh && !!rampProfileId && !agentProblem && !!documentType &&
    !busy;
  // Why «Registrar permiso» waits, next to it (10-dic): a disabled button never stays silent. While it saves, its own
  // text says so.
  const waitingFor = busy ? [] : [!rampProfileId && CHOOSE_AGENT, !!agentProblem && CHOOSE_ACTIVE_AGENT,
    !documentType && 'Elige el tipo de documento.',
    !!rampProfileId && !!documentType && !lookupFresh && (lookup.status === 'error'
      ? 'No se pudo consultar el ciclo actual: reintenta la consulta.' : 'Consultando el ciclo actual…')];
  const blocked = !canSubmit && hasReason(waitingFor);
  return <section className="rounded-2xl border border-accent-600/20 bg-white p-5 shadow-sm dark:bg-surface-dark-card">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-lg font-bold">Registrar carnet o permiso</h2>
      <button type="button" disabled={busy} onClick={onClose}
        className="rounded-lg border px-3 py-2 text-sm disabled:opacity-40">Cerrar</button>
    </div>
    {catalog.status === 'loading' && <p role="status" className="mt-3 text-sm">Cargando agentes…</p>}
    {catalog.status === 'error' && <p role="alert" className="mt-3 text-sm text-status-danger">
      No se pudieron cargar los agentes. Cierra y vuelve a intentarlo.
    </p>}
    {catalog.status === 'ready' && <form className="mt-4 grid gap-4 md:grid-cols-2"
      onSubmit={event => { event.preventDefault(); void submitRecord(); }}>
      {/* Only an agent of the list: found by name or number (10-dic); '' while none is chosen, so «Registrar» waits. */}
      <Combobox label="Agente de rampa" className="text-sm" value={rampProfileId} options={agentOptions} required
        requiredMark={false} allowOther={false} placeholder={AGENT_PLACEHOLDER} emptyText={NO_ACTIVE_AGENTS}
        error={agentProblem || undefined} onChange={value => changeSelection('agent', value)} />
      <label className="text-sm font-semibold">Tipo de documento
        <select required value={documentType}
          onChange={event => changeSelection('documentType', event.target.value)}
          className="mt-1 w-full rounded-lg border p-2 dark:bg-surface-dark">
          <option value="">Selecciona un tipo</option>
          {documentTypes.map(type => <option key={type.code} value={type.code}>{type.name}</option>)}
        </select>
      </label>
      {lookup.status === 'loading' && <p role="status" className="md:col-span-2 text-sm">Consultando el ciclo actual…</p>}
      {lookup.status === 'error' && <p role="alert" className="md:col-span-2 text-sm text-status-danger">
        No se pudo consultar el ciclo actual. No es seguro registrar sin volver a cargarlo.
        <button type="button" onClick={() => setLookupRevision(value => value + 1)}
          className="ml-2 underline">Reintentar consulta</button>
      </p>}
      {lookup.status === 'ready' && <p className="md:col-span-2 rounded-lg bg-accent-600/5 p-3 text-sm">
        {lookup.current ? `Renovará el ciclo ${lookup.current.cycleNumber} de ${lookup.current.agentName}.`
          : 'Primer ciclo para este agente y documento.'}
      </p>}
      <label className="text-sm font-semibold">Número de documento
        <input required minLength={2} maxLength={64} value={fields.documentNumber}
          ref={withRule(permitNumberProblem(fields.documentNumber))}
          onChange={event => changeField('documentNumber', event.target.value)}
          className="mt-1 w-full rounded-lg border p-2 dark:bg-surface-dark" />
      </label>
      {[['issuedOn', 'Fecha de emisión'], ['expiresOn', 'Fecha de vencimiento']].map(([name, label]) =>
        <label key={name} className="text-sm font-semibold">{label}
          <input required type="date" max={name === 'issuedOn' ? today : undefined}
            min={name === 'expiresOn' ? fields.issuedOn || undefined : undefined}
            ref={withRule(name === 'expiresOn' ? permitExpiryProblem(fields) : '')}
            value={fields[name]} onChange={event => changeField(name, event.target.value)}
            className="mt-1 w-full rounded-lg border p-2 dark:bg-surface-dark" />
        </label>)}
      {error && <p role="alert" className="md:col-span-2 text-sm text-status-danger">{error}</p>}
      <div className="md:col-span-2 flex gap-3">
        <button type="submit" disabled={!canSubmit} aria-describedby={blocked ? reasonId : undefined}
          className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
          {busy ? 'Guardando…' : lookup.current ? 'Guardar renovación' : 'Registrar permiso'}
        </button>
        {pending && error.startsWith('No pudimos confirmar') && <button type="button"
          disabled={busy} onClick={() => void submitRecord()}
          className="rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-40">
          Reintentar el mismo registro</button>}
      </div>
      {blocked && <DisabledReason id={reasonId} reason={waitingFor} className="md:col-span-2" />}
    </form>}
  </section>;
}
