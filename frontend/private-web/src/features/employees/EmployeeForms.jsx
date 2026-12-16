import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  checkIdentityDocument, DOMINICAN_PASSPORT_PREFIX, identityDocumentRequirements, normalizePhone,
} from '@elevant/api-client';
import Drawer from '../../components/Drawer';
import Modal from '../../components/Modal';
import IdentityDocumentFields from './IdentityDocumentFields';
import { DEFAULT_IDENTIFICATION_TYPE, identificationForSubmit } from './identityDocumentValue';
import { formatPhone } from '../../components/inputMasks';
import { applyRule, trimmedLengthProblem, withRule } from '../../components/formValidation';
import { DEPARTMENTS, DEPARTMENT_LABELS } from '../../services/departmentGovernanceService';
import {
  createEmployee, EMPLOYEE_MESSAGES, governanceMessage, registerEmployee, terminateEmployee,
  transferEmployee, updateEmployee,
} from '../../services/humanResourcesEmployeesService';
import { addDays, businessToday } from '../../services/businessDay';
import { createCommandKeyHolder } from '../../services/commandKeys';
import { problemMessage } from '../../services/problemMessages';
import { useOptionalDepartmentAccess } from '../access/DepartmentAccessContext';
import { fieldClass } from './formStyles';
import PositionFormModal, { newPositionDraft } from './PositionFormModal';

export { fieldClass };
// AVIAM's business day, never the UTC one: from 20:00 in the Dominican Republic it is already tomorrow (2-N31).
const today = () => businessToday();
// A transfer or a termination never shows the server's title: its rule, or a Spanish message by status.
const commandMessage = failure => problemMessage(failure, EMPLOYEE_MESSAGES);

const DOCUMENT_KINDS = { CEDULA: 'Cedula', RESIDENCIA: 'Residence', PASAPORTE: 'Passport' };

/** Message for an identification that does not have the real format of its type, or ''. */
export function identificationProblem(type, number) {
  const kind = DOCUMENT_KINDS[type];
  if (!kind || !number.trim()) return '';
  // Same rule as IdentificationTypes.Check: a passport starting with RD is Dominican.
  const dominican = kind === 'Passport' && number.replace(/[ .-]/g, '').toUpperCase().startsWith(DOMINICAN_PASSPORT_PREFIX);
  return checkIdentityDocument(kind, number, dominican ? 'DO' : null).problem ?? '';
}

/**
 * The live checklist of a document number (hallazgo 1): each rule of its type and whether the number meets it, shown
 * under the field while it is typed and still wrong; `null` when there is nothing to show.
 */
export function identificationRequirements(type, number) {
  const kind = DOCUMENT_KINDS[type];
  if (!kind || !number.trim() || !identificationProblem(type, number)) return null;
  const dominican = kind === 'Passport' && number.replace(/[ .-]/g, '').toUpperCase().startsWith(DOMINICAN_PASSPORT_PREFIX);
  return identityDocumentRequirements(kind, number, dominican ? 'DO' : null);
}

function RequirementList({ items }) {
  if (!items) return null;
  return (
    <ul aria-label="Requisitos del documento" className="mt-1 space-y-0.5 text-xs font-normal">
      {items.map(item => (
        <li key={item.label} className={item.met ? 'text-status-success' : 'text-text-secondary-light dark:text-text-secondary-dark'}>
          <span aria-hidden="true">{item.met ? '✓ ' : '• '}</span>{item.label}
          <span className="sr-only">{item.met ? ' (cumple)' : ' (falta)'}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Message for a first or last name that is not letters, spaces, hyphens and apostrophes starting and ending with a
 * letter (accents and ñ included), as the server checks it (hallazgo 1), or ''. An empty value is left to `required`.
 */
export function personNameProblem(value, label = 'El nombre') {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return '';
  return /^\p{L}[\p{L}\p{M} '’-]*[\p{L}\p{M}]$/u.test(trimmed)
    ? '' : `${label} solo admite letras, espacios, guiones y apóstrofos, p. ej. María José o Núñez-Pérez.`;
}

/** The field of the employee form each refusal of the server belongs to (hallazgo 1). */
const FIELD_OF_CODE = {
  first_name_invalid: 'firstName', last_name_invalid: 'lastName',
  identification_invalid: 'identification', identification_in_use: 'identification', identification_mismatch: 'identification',
  employee_number_invalid: 'employeeNumber', employee_number_in_use: 'employeeNumber',
  phone_invalid: 'phone', email_invalid: 'email', email_in_use: 'email', employee_email_locked: 'email',
  hire_date_invalid: 'hireDate', position_invalid: 'position', department_invalid: 'department',
  stations_invalid: 'stations', stations_outside_employee: 'stations',
};

/** The form fields a change of the record's values touches, so their refusal from the server goes away. */
const FIELDS_OF_VALUE = {
  firstName: ['firstName'], lastName: ['lastName'], identificationType: ['identification'],
  identificationNumber: ['identification'], employeeNumber: ['employeeNumber'], phoneNumber: ['phone'],
  corporateEmail: ['email'], hireDate: ['hireDate'], positionId: ['position'], department: ['department', 'position'],
  stationIds: ['stations'],
};

/** The field a server refusal names, or null when it is not about one field (hallazgo 1). */
export function failureField(failure) {
  return FIELD_OF_CODE[failure?.code] ?? null;
}

/**
 * The refusals of the server next to their field (hallazgo 1): `rule(name, problem)` is the ref of a field, whose
 * own rule wins and else shows the server's; after a refused save the field is marked, says why and takes the focus.
 * `clear(patch)` forgets the refusals of the fields a change touched.
 */
function useServerFieldErrors() {
  const [errors, setErrors] = useState({});
  const fields = useRef({});
  const rule = (name, problem = '') => field => {
    if (field) fields.current[name] = field;
    applyRule(field, problem || errors[name] || '');
  };
  const clear = patch => setErrors(current => {
    const touched = Object.keys(patch).flatMap(key => FIELDS_OF_VALUE[key] ?? []).filter(name => current[name]);
    if (touched.length === 0) return current;
    const next = { ...current };
    for (const name of touched) delete next[name];
    return next;
  });
  /** Puts the refusal next to its field and returns true, or false when it belongs to no field. */
  const show = (failure, message) => {
    const name = failureField(failure);
    if (!name) return false;
    setErrors({ [name]: message });
    return true;
  };
  useEffect(() => {
    const [name] = Object.keys(errors);
    // The layer shows the message under the field and focuses it (components/formValidation.js).
    if (name) fields.current[name]?.reportValidity?.();
  }, [errors]);
  return { errors, rule, clear, show, reset: () => setErrors({}) };
}

/** Message for a phone that is neither a Dominican number nor an international one, or ''. */
export function phoneProblem(phone) {
  return phone.trim() && !normalizePhone(phone)
    ? 'Use un teléfono dominicano de 10 dígitos (809, 829 o 849) o uno extranjero con su prefijo (+ o 00).' : '';
}

/** Stations an employee, a transfer or a registered record may have: the server takes 1 to 20. */
export const MAX_STATIONS = 20;

/** Message for a station selection outside 1 to 20, or ''. */
export function stationsProblem(stationIds) {
  const count = stationIds?.length ?? 0;
  if (count === 0) return 'Marca al menos una estación.';
  if (count > MAX_STATIONS) return `Máximo ${MAX_STATIONS} estaciones.`;
  return '';
}

/** Oldest hire date the server takes, and the message of the range ending 30 days after AVIAM's today. */
export const EARLIEST_HIRE_DATE = '1950-01-01';
export const latestHireDate = () => addDays(today(), 30);
const formatDay = iso => iso.split('-').reverse().join('/');
const hireDateError = () => `La fecha de ingreso va del 01/01/1950 al ${formatDay(latestHireDate())} (hasta 30 días después de hoy).`;

/** Reason of a transfer or a termination: 3 to 500 characters after trimming, like the server. */
export const reasonProblem = reason => trimmedLengthProblem(reason, 3, 500);

/** The phone input of a record: tel keyboard and autofill, the Dominican mask and the normalizePhone rule. */
function PhoneInput({ value, onChange, rule = withRule }) {
  return <input type="tel" inputMode="tel" autoComplete="tel" maxLength={32} placeholder="809-555-0100"
    ref={rule(phoneProblem(value ?? ''))} value={value ?? ''}
    onChange={event => onChange(formatPhone(event.target.value))} className={fieldClass} />;
}

function HireDateInput({ value, onChange, rule = withRule }) {
  return <input required type="date" min={EARLIEST_HIRE_DATE} max={latestHireDate()} data-error={hireDateError()}
    ref={rule(value && (value < EARLIEST_HIRE_DATE || value > latestHireDate()) ? hireDateError() : '')}
    value={value} onChange={event => onChange(event.target.value)} className={fieldClass} />;
}

/** The format of an employee number, said under its field (hallazgo 1). */
const EMPLOYEE_NUMBER_HINT = 'De 2 a 32 letras, dígitos o guiones, p. ej. QA-FIN-010.';
const EMPLOYEE_NUMBER_ERROR = 'Usa de 2 a 32 letras, dígitos o guiones, p. ej. QA-FIN-010.';

/**
 * The stations of a record. The server takes 1 to 20: more than 20 is said at once, none once the person unmarked the
 * last one or tried to save (`attempted`), next to the group.
 */
function StationChecks({ stations, value, onChange, attempted = false, serverProblem = '' }) {
  const [touched, setTouched] = useState(false);
  const messageId = useId();
  const own = stationsProblem(value);
  // Hallazgo 1: a refusal of the server about the stations is said here too.
  const problem = own || serverProblem;
  const visible = problem && (touched || attempted || value.length > MAX_STATIONS || (!own && serverProblem));
  return (
    <fieldset aria-describedby={visible ? messageId : undefined}>
      <legend className="text-xs font-semibold">Estaciones donde trabaja</legend>
      <div className="mt-1 flex flex-wrap gap-2">
        {stations.map(station => (
          <label key={station.id} className="flex min-h-[36px] items-center gap-2 rounded-lg border border-black/10 px-3 text-sm dark:border-white/10">
            <input type="checkbox" checked={value.includes(station.id)} aria-invalid={visible ? true : undefined}
              onChange={() => {
                setTouched(true);
                onChange(value.includes(station.id) ? value.filter(id => id !== station.id) : [...value, station.id]);
              }} />
            {station.code}
          </label>
        ))}
      </div>
      {/* Never the layer's `form-validation-message` class: its observer removes messages that no field of its own names. */}
      {visible && <p id={messageId} role="alert" className="mt-1 text-xs font-medium text-status-danger">{problem}</p>}
    </fieldset>
  );
}

const keepOpen = () => {};

/**
 * «¿No está el puesto? Crear puesto» next to a form's Puesto selector (CN-61): shown only with
 * human_resources.positions.create and when the page can reload the options. The form stays open with what was typed;
 * after saving, the options are read again and the new position is chosen. While the small modal is open, the form
 * around it ignores Escape, so one Escape closes only the modal.
 */
function usePositionShortcut(onPositionsChanged, choose) {
  const access = useOptionalDepartmentAccess();
  const allowed = Boolean(onPositionsChanged) && Boolean(access?.can('human_resources.positions.create'));
  const [draft, setDraft] = useState(null);
  const close = useCallback(() => setDraft(null), []);
  // The modal cannot be closed while it saves, so the form is still waiting for this answer. The new position is
  // chosen only when the reloaded options offer it: never a hidden value the selector cannot show.
  async function saved({ id }) {
    let next = null;
    try { next = await onPositionsChanged(); } catch { /* The position exists; the selector shows it on the next read. */ }
    setDraft(null);
    if (id && next?.positions?.some(position => position.id === id)) choose(id);
  }
  // `ramp` starts the ramp flag ticked; `lock` keeps it (a ramp agent's record can only take a ramp position).
  const link = (department, { ramp = false, lock = ramp } = {}) => allowed && department ? (
    <button type="button" onClick={() => setDraft({ ...newPositionDraft(department, { isRampPosition: ramp }), lockRamp: lock })}
      className="mt-1 text-xs font-semibold text-accent-600 underline-offset-2 hover:underline">¿No está el puesto? Crear puesto</button>
  ) : null;
  const modal = <PositionFormModal draft={draft} fixed lockRamp={Boolean(draft?.lockRamp)} onClose={close} onSaved={saved} />;
  return { link, modal, open: Boolean(draft) };
}

function ErrorLine({ text }) {
  return text ? <p role="alert" className="rounded-lg bg-status-danger/10 p-3 text-sm text-status-danger">{text}</p> : null;
}

const blank = () => ({
  firstName: '', lastName: '', identificationType: DEFAULT_IDENTIFICATION_TYPE, identificationNumber: '', phoneNumber: '', corporateEmail: '',
  employeeNumber: '', department: DEPARTMENTS.OPERATIONS, positionId: '', stationIds: [], hireDate: today(),
});

/** Create or edit an employee record. Changing department is a transfer, so it is fixed when editing. */
export function EmployeeDrawer({ open, employee, options, onClose, onSaved, onPositionsChanged }) {
  const [form, setForm] = useState(blank);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const intent = useRef(createCommandKeyHolder());
  const server = useServerFieldErrors();
  const { reset: resetServer } = server;
  const numberHintId = useId();
  useEffect(() => {
    if (!open) return;
    setError('');
    setAttempted(false);
    resetServer();
    setForm(employee ? {
      firstName: employee.summary.firstName, lastName: employee.summary.lastName,
      identificationType: employee.identificationIsPlaceholder ? DEFAULT_IDENTIFICATION_TYPE : employee.identificationType,
      identificationNumber: employee.identificationIsPlaceholder ? '' : employee.identificationNumber,
      phoneNumber: employee.phoneNumber ?? '', corporateEmail: employee.summary.corporateEmail ?? '',
      employeeNumber: employee.summary.employeeNumber, department: employee.summary.department,
      positionId: employee.summary.position.id, stationIds: employee.summary.stations.map(station => station.id),
      hireDate: employee.summary.hireDate,
    } : blank());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resetServer only clears state; reopening is what counts.
  }, [open, employee]);
  const set = patch => {
    server.clear(patch);
    setForm(current => ({ ...current, ...patch }));
  };
  const shortcut = usePositionShortcut(onPositionsChanged, positionId => set({ positionId }));
  const positions = useMemo(() => (options?.positions ?? []).filter(position =>
    position.department === form.department && (position.isActive || position.id === form.positionId)), [options, form.department, form.positionId]);
  const emailLocked = Boolean(employee?.summary.account);

  async function submit(event) {
    event.preventDefault();
    setAttempted(true);
    if (stationsProblem(form.stationIds)) return;
    setBusy(true);
    setError('');
    const values = {
      ...form, identificationNumber: identificationForSubmit(form.identificationType, form.identificationNumber),
      phoneNumber: form.phoneNumber.trim() || null, corporateEmail: form.corporateEmail.trim() || null,
      // Requisitions left the version 1 interface (ADR-0047): a new record never covers one.
      requisitionId: null,
    };
    try {
      if (employee) {
        const body = { ...values, expectedVersion: employee.summary.version };
        // One intent per body: an uncertain answer repeats the same key, so a release that moving to an office
        // position already did is never repeated (2-N06).
        await intent.current.run('update', [employee.summary.id, body], key =>
          updateEmployee(employee.summary.id, body, key));
      } else await createEmployee(values);
      onSaved(employee ? 'Expediente actualizado.' : 'Empleado registrado.');
    } catch (failure) {
      // Hallazgo 1: a refusal about one field is said under it; the band is for the rest.
      const message = governanceMessage(failure);
      if (!server.show(failure, message)) setError(message);
    } finally {
      setBusy(false);
    }
  }

  return (<>
    <Drawer open={open} onClose={shortcut.open ? keepOpen : onClose} title={employee ? 'Editar expediente' : 'Registrar empleado'} widthClassName="lg:w-[600px]"
      description="Datos del empleado en AVIAM. El acceso a ELEVANT lo solicita después su departamento."
      footer={<div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 text-sm">Cancelar</button>
        <button type="submit" form="employee-form" disabled={busy} className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{busy ? 'Guardando…' : 'Guardar'}</button></div>}>
      {open && (
        <form id="employee-form" onSubmit={submit} className="space-y-4">
          <ErrorLine text={error} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold">Nombre<input required minLength={2} maxLength={100} autoComplete="given-name"
              ref={server.rule('firstName', personNameProblem(form.firstName, 'El nombre'))} value={form.firstName}
              onChange={event => set({ firstName: event.target.value })} className={fieldClass} /></label>
            <label className="text-xs font-semibold">Apellido<input required minLength={2} maxLength={100} autoComplete="family-name"
              ref={server.rule('lastName', personNameProblem(form.lastName, 'El apellido'))} value={form.lastName}
              onChange={event => set({ lastName: event.target.value })} className={fieldClass} /></label>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <IdentityDocumentFields type={form.identificationType} number={form.identificationNumber} required
              types={options?.identificationTypes} fieldClass={fieldClass} onChange={set}
              hint={<RequirementList items={identificationRequirements(form.identificationType, form.identificationNumber)} />}
              inputRef={server.rule('identification', identificationProblem(form.identificationType, form.identificationNumber))} />
          </div>
          {employee?.identificationIsPlaceholder && <p className="text-xs text-status-warning">Este expediente tiene una identificación provisional: registre la real.</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold">Correo corporativo{emailLocked ? ' (bloqueado: tiene cuenta)' : ' (necesario para dar acceso)'}
              <input type="email" maxLength={256} disabled={emailLocked} ref={server.rule('email')} value={form.corporateEmail} onChange={event => set({ corporateEmail: event.target.value })} className={fieldClass} /></label>
            <label className="text-xs font-semibold">Teléfono<PhoneInput value={form.phoneNumber} rule={problem => server.rule('phone', problem)} onChange={phoneNumber => set({ phoneNumber })} /></label>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div><label className="block text-xs font-semibold">Número de empleado<input required pattern="[A-Za-z0-9\-]{2,32}" data-error={EMPLOYEE_NUMBER_ERROR}
              aria-describedby={numberHintId} ref={server.rule('employeeNumber')} value={form.employeeNumber} onChange={event => set({ employeeNumber: event.target.value.toUpperCase() })} className={fieldClass} /></label>
              <p id={numberHintId} className="mt-1 text-xs text-text-secondary-light dark:text-text-secondary-dark">{EMPLOYEE_NUMBER_HINT}</p></div>
            <label className="text-xs font-semibold">Fecha de ingreso<HireDateInput value={form.hireDate} rule={problem => server.rule('hireDate', problem)} onChange={hireDate => set({ hireDate })} /></label>
            <label className="text-xs font-semibold">Departamento<select disabled={Boolean(employee)} ref={server.rule('department')} value={form.department} onChange={event => set({ department: event.target.value, positionId: '' })} className={fieldClass}>
              {Object.values(DEPARTMENTS).map(key => <option key={key} value={key}>{DEPARTMENT_LABELS[key]}</option>)}</select></label>
          </div>
          <div><label className="block text-xs font-semibold">Puesto<select required ref={server.rule('position')} value={form.positionId} onChange={event => set({ positionId: event.target.value })} className={fieldClass}>
            <option value="">Selecciona…</option>{positions.map(position => <option key={position.id} value={position.id}>{position.name}{position.isRampPosition ? ' · rampa' : ''}</option>)}</select></label>
            {shortcut.link(form.department, { ramp: Boolean(employee?.summary.position.isRampPosition), lock: false })}</div>
          <StationChecks stations={options?.stations ?? []} value={form.stationIds} attempted={attempted}
            serverProblem={server.errors.stations} onChange={stationIds => set({ stationIds })} />
        </form>
      )}
    </Drawer>
    {shortcut.modal}
  </>);
}

/** Transfer to another department: the current access ends until the new department requests it. */
export function TransferModal({ employee, options, onClose, onDone, onPositionsChanged }) {
  const [form, setForm] = useState({ department: '', positionId: '', stationIds: [], reason: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const intent = useRef(createCommandKeyHolder());
  const shortcut = usePositionShortcut(onPositionsChanged, positionId => setForm(current => ({ ...current, positionId })));
  useEffect(() => {
    if (employee) setForm({ department: '', positionId: '', stationIds: employee.summary.stations.map(station => station.id), reason: '' });
    setError('');
    setAttempted(false);
  }, [employee]);
  if (!employee) return null;
  const positions = (options?.positions ?? []).filter(position => position.department === form.department && position.isActive);
  async function submit(event) {
    event.preventDefault();
    setAttempted(true);
    if (stationsProblem(form.stationIds) || reasonProblem(form.reason)) return;
    setBusy(true);
    try {
      const body = { ...form, reason: form.reason.trim(), expectedVersion: employee.summary.version };
      // One intent per body: an uncertain answer repeats the same key (expand phase of 2-N06).
      await intent.current.run('transfer', [employee.summary.id, body], key =>
        transferEmployee(employee.summary.id, body, key));
      onDone('Empleado trasladado. Su cuenta quedó desactivada hasta que el nuevo departamento solicite el acceso.');
    } catch (failure) {
      setError(commandMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  return (<>
    <Modal open onClose={shortcut.open ? keepOpen : onClose} title={`Trasladar a ${employee.summary.firstName} ${employee.summary.lastName}`}
      footer={<div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 text-sm">Cancelar</button>
        <button type="submit" form="transfer-form" disabled={busy} className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">Trasladar</button></div>}>
      <form id="transfer-form" onSubmit={submit} className="space-y-3">
        <ErrorLine text={error} />
        <p className="text-sm">El acceso actual termina: el departamento de destino deberá solicitarlo de nuevo.</p>
        {employee.summary.position.isRampPosition && positions.some(position => position.id === form.positionId &&
          !position.isRampPosition) && <p className="text-sm">Al salir de rampa se liberan sus coberturas de posición, las
          operaciones que aún no empiezan y sus turnos futuros, y OCC recibe un aviso por cada operación liberada. Si tiene
          una operación en curso o devuelta para corrección, el traslado no se registra hasta que el agente la envíe desde
          la tablet.</p>}
        <label className="block text-xs font-semibold">Departamento de destino<select required value={form.department} onChange={event => setForm(current => ({ ...current, department: event.target.value, positionId: '' }))} className={fieldClass}>
          <option value="">Selecciona…</option>{Object.values(DEPARTMENTS).filter(key => key !== employee.summary.department).map(key => <option key={key} value={key}>{DEPARTMENT_LABELS[key]}</option>)}</select></label>
        <div><label className="block text-xs font-semibold">Puesto<select required value={form.positionId} onChange={event => setForm(current => ({ ...current, positionId: event.target.value }))} className={fieldClass}>
          <option value="">Selecciona…</option>{positions.map(position => <option key={position.id} value={position.id}>{position.name}</option>)}</select></label>
          {shortcut.link(form.department)}</div>
        <StationChecks stations={options?.stations ?? []} value={form.stationIds} attempted={attempted} onChange={stationIds => setForm(current => ({ ...current, stationIds }))} />
        <label className="block text-xs font-semibold">Motivo<textarea required minLength={3} maxLength={500} rows={2} ref={withRule(reasonProblem(form.reason))} value={form.reason} onChange={event => setForm(current => ({ ...current, reason: event.target.value }))} className={fieldClass} /></label>
      </form>
    </Modal>
    {shortcut.modal}
  </>);
}

/** Termination: shows what it will revoke before confirming. */
export function TerminateModal({ employee, onClose, onDone }) {
  const [form, setForm] = useState({ terminatedOn: today(), reason: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const intent = useRef(createCommandKeyHolder());
  useEffect(() => { setForm({ terminatedOn: today(), reason: '' }); setError(''); }, [employee]);
  if (!employee) return null;
  const account = employee.summary.account;
  async function submit(event) {
    event.preventDefault();
    if (reasonProblem(form.reason)) return;
    setBusy(true);
    try {
      const body = { ...form, reason: form.reason.trim(), expectedVersion: employee.summary.version };
      await intent.current.run('terminate', [employee.summary.id, body], key =>
        terminateEmployee(employee.summary.id, body, key));
      // The answer does not say what was released: an agent without coverages, operations or shifts releases
      // nothing, and OCC is only notified of each released operation. The copy never claims that OCC was told.
      onDone(employee.summary.position.isRampPosition
        ? 'Baja registrada. La cuenta quedó desactivada y sin alcances. Si tenía coberturas, operaciones sin iniciar o turnos futuros, se liberaron; OCC recibe un aviso por cada operación liberada.'
        : 'Baja registrada. La cuenta quedó desactivada y sin alcances.');
    } catch (failure) {
      setError(commandMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open tone="danger" onClose={onClose} title={`Dar de baja a ${employee.summary.firstName} ${employee.summary.lastName}`}
      footer={<div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 text-sm">Cancelar</button>
        <button type="submit" form="terminate-form" disabled={busy} className="rounded-lg bg-status-danger px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">Dar de baja</button></div>}>
      <form id="terminate-form" onSubmit={submit} className="space-y-3">
        <ErrorLine text={error} />
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>{account ? `Su cuenta (${account.status === 'Active' ? 'activa' : 'inactiva'}) se desactiva y pierde sus estaciones.` : 'No tiene cuenta en ELEVANT.'}</li>
          {employee.pendingAccessRequests > 0 && <li>Se cancelan {employee.pendingAccessRequests} solicitud(es) de acceso pendientes.</li>}
          {employee.summary.position.isRampPosition && <li>Su perfil de agente de rampa queda inactivo: se liberan sus
            coberturas de posición y las operaciones que aún no empiezan, y OCC recibe un aviso por cada operación
            liberada. Si tiene una operación en curso o devuelta para corrección, la baja no se registra hasta que el
            agente la envíe desde la tablet.</li>}
          {employee.futureShifts > 0 && <li>Se quitan sus turnos que aún no empiezan (tiene {employee.futureShifts} desde hoy).</li>}
          <li>La baja es definitiva: la cuenta no podrá reactivarse.</li>
        </ul>
        <label className="block text-xs font-semibold">Fecha de baja<input required type="date" max={today()} min={employee.summary.hireDate} value={form.terminatedOn} onChange={event => setForm(current => ({ ...current, terminatedOn: event.target.value }))} className={fieldClass} /></label>
        <label className="block text-xs font-semibold">Motivo<textarea required minLength={3} maxLength={500} rows={2} ref={withRule(reasonProblem(form.reason))} value={form.reason} onChange={event => setForm(current => ({ ...current, reason: event.target.value }))} className={fieldClass} /></label>
      </form>
    </Modal>
  );
}

/** Creates the record of an account or ramp agent that predates employees. */
export function RegisterDrawer({ person, options, onClose, onSaved, onPositionsChanged }) {
  const [form, setForm] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const server = useServerFieldErrors();
  const { reset: resetServer } = server;
  const update = patch => {
    server.clear(patch);
    setForm(current => ({ ...current, ...patch }));
  };
  const shortcut = usePositionShortcut(onPositionsChanged, positionId => update({ positionId }));
  useEffect(() => {
    if (!person) return;
    setError('');
    setAttempted(false);
    resetServer();
    setForm({ identificationType: DEFAULT_IDENTIFICATION_TYPE, identificationNumber: '', employeeNumber: person.employeeNumber ?? '',
      positionId: '', hireDate: today(), phoneNumber: '', stationIds: person.stations.map(station => station.id) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resetServer only clears state; another person is what counts.
  }, [person]);
  const positions = (options?.positions ?? []).filter(position => position.department === person?.department &&
    position.isActive && (!person?.rampAgentId || position.isRampPosition));
  async function submit(event) {
    event.preventDefault();
    setAttempted(true);
    if (stationsProblem(form.stationIds)) return;
    setBusy(true);
    try {
      await registerEmployee({ ...form,
        identificationNumber: identificationForSubmit(form.identificationType, form.identificationNumber),
        phoneNumber: form.phoneNumber?.trim() || null,
        accountId: person.accountId ?? null, rampAgentId: person.accountId ? null : person.rampAgentId });
      onSaved('Expediente registrado.');
    } catch (failure) {
      const message = governanceMessage(failure);
      if (!server.show(failure, message)) setError(message);
    } finally {
      setBusy(false);
    }
  }
  return (<>
    <Drawer open={Boolean(person)} onClose={shortcut.open ? keepOpen : onClose} title="Registrar expediente" widthClassName="lg:w-[560px]"
      description={person ? `${person.firstName} ${person.lastName} · ${DEPARTMENT_LABELS[person.department] ?? 'Sin departamento'}` : ''}
      footer={<div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 text-sm">Cancelar</button>
        <button type="submit" form="register-form" disabled={busy} className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">Registrar</button></div>}>
      {person && (
        <form id="register-form" onSubmit={submit} className="space-y-4">
          <ErrorLine text={error} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
            {form.identificationType && (
              <IdentityDocumentFields type={form.identificationType} number={form.identificationNumber ?? ''} required
                types={options?.identificationTypes ?? []} fieldClass={fieldClass}
                onChange={update}
                hint={<RequirementList items={identificationRequirements(form.identificationType, form.identificationNumber ?? '')} />}
                inputRef={server.rule('identification', identificationProblem(form.identificationType, form.identificationNumber ?? ''))} />
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold">Número de empleado<input required disabled={Boolean(person.employeeNumber)} pattern="[A-Za-z0-9\-]{2,32}"
              data-error={EMPLOYEE_NUMBER_ERROR} ref={server.rule('employeeNumber')} value={form.employeeNumber} onChange={event => update({ employeeNumber: event.target.value.toUpperCase() })} className={fieldClass} /></label>
            <label className="text-xs font-semibold">Fecha de ingreso<HireDateInput value={form.hireDate} rule={problem => server.rule('hireDate', problem)} onChange={hireDate => update({ hireDate })} /></label>
          </div>
          <div><label className="block text-xs font-semibold">Puesto<select required ref={server.rule('position')} value={form.positionId} onChange={event => update({ positionId: event.target.value })} className={fieldClass}>
            <option value="">Selecciona…</option>{positions.map(position => <option key={position.id} value={position.id}>{position.name}</option>)}</select></label>
            {shortcut.link(person.department, { ramp: Boolean(person.rampAgentId) })}</div>
          <label className="block text-xs font-semibold">Teléfono<PhoneInput value={form.phoneNumber} rule={problem => server.rule('phone', problem)} onChange={phoneNumber => update({ phoneNumber })} /></label>
          <StationChecks stations={options?.stations ?? []} value={form.stationIds ?? []} attempted={attempted}
            serverProblem={server.errors.stations} onChange={stationIds => update({ stationIds })} />
        </form>
      )}
    </Drawer>
    {shortcut.modal}
  </>);
}
