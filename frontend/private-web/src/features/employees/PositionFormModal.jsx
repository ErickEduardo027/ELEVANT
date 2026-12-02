import { useEffect, useState } from 'react';
import Modal from '../../components/Modal';
import { DEPARTMENTS, DEPARTMENT_LABELS } from '../../services/departmentGovernanceService';
import { governanceMessage, savePosition } from '../../services/humanResourcesEmployeesService';
import { fieldClass } from './formStyles';

/** A new position of a department; `isRampPosition` only applies to Operations. */
export function newPositionDraft(department, { isRampPosition = false } = {}) {
  return { department: department || DEPARTMENTS.OPERATIONS, name: '', description: '', isRampPosition, isActive: true };
}

/**
 * Create or edit a position (CreateJobPosition / UpdateJobPosition), used by the Puestos tab and, from an employee
 * form, by «¿No está el puesto? Crear puesto» (CN-61). `fixed` keeps the department and creates an active position, and
 * `lockRamp` keeps the ramp flag a ramp agent's record needs, so the new position is always one the form can select.
 */
export default function PositionFormModal({ draft, fixed = false, lockRamp = false, onClose, onSaved }) {
  const [form, setForm] = useState(draft);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setForm(draft); setError(''); setBusy(false); }, [draft]);
  const set = patch => setForm(current => ({ ...current, ...patch }));

  async function submit(event) {
    event.preventDefault();
    // A portal-less modal still bubbles through React: the employee form around it must never submit.
    event.stopPropagation();
    setError('');
    setBusy(true);
    try {
      const result = await savePosition(form.id, { department: form.department, name: form.name.trim(), description: form.description.trim() || null,
        isRampPosition: form.department === DEPARTMENTS.OPERATIONS && form.isRampPosition, isActive: form.isActive,
        expectedVersion: form.version ?? null });
      await onSaved({ id: form.id ?? result?.id ?? null, created: !form.id });
    } catch (failure) {
      setError(governanceMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  // A save in flight finishes in this modal: closing it then would let the answer change a form the user left.
  const closeUnlessBusy = busy ? () => {} : onClose;
  const formId = fixed ? 'position-shortcut-form' : 'position-form';
  return (
    <Modal open={Boolean(draft && form)} onClose={closeUnlessBusy} title={form?.id ? 'Editar puesto' : 'Nuevo puesto'}
      footer={<div className="flex justify-end gap-2"><button type="button" onClick={closeUnlessBusy} disabled={busy} className="rounded-lg border px-4 py-2 text-sm disabled:opacity-60">Cancelar</button>
        <button type="submit" form={formId} disabled={busy} className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{busy ? 'Guardando…' : 'Guardar'}</button></div>}>
      {form && (
        <form id={formId} onSubmit={submit} className="space-y-3">
          {error && <p role="alert" className="rounded-lg bg-status-danger/10 p-3 text-sm text-status-danger">{error}</p>}
          {fixed && <p className="text-xs">El puesto se crea en {DEPARTMENT_LABELS[form.department]} y queda elegido en el expediente. Lo escrito en el formulario se conserva.</p>}
          <label className="block text-xs font-semibold">Departamento<select disabled={Boolean(form.id) || fixed} value={form.department} onChange={event => set({ department: event.target.value })} className={fieldClass}>
            {Object.values(DEPARTMENTS).map(key => <option key={key} value={key}>{DEPARTMENT_LABELS[key]}</option>)}</select></label>
          <label className="block text-xs font-semibold">Nombre<input required minLength={3} maxLength={120} value={form.name} onChange={event => set({ name: event.target.value })} className={fieldClass} /></label>
          <label className="block text-xs font-semibold">Descripción<textarea maxLength={500} rows={2} value={form.description} onChange={event => set({ description: event.target.value })} className={fieldClass} /></label>
          {form.department === DEPARTMENTS.OPERATIONS && (
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={lockRamp} checked={form.isRampPosition} onChange={event => set({ isRampPosition: event.target.checked })} />Puesto de rampa (trabaja con la app móvil)</label>
          )}
          {!fixed && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={event => set({ isActive: event.target.checked })} />Activo</label>}
        </form>
      )}
    </Modal>
  );
}
