import { useCallback, useEffect, useState } from 'react';
import EmptyState from '../../components/EmptyState';
import StackedTable from '../../components/StackedTable';
import StatusBadge from '../../components/StatusBadge';
import { useOptionalDepartmentAccess } from '../access/DepartmentAccessContext';
import { BriefcaseIcon } from '../shell/components/icons';
import { DEPARTMENTS, DEPARTMENT_LABELS } from '../../services/departmentGovernanceService';
import { governanceMessage, listPositions } from '../../services/humanResourcesEmployeesService';
import { fieldClass } from './formStyles';
import PositionFormModal, { newPositionDraft } from './PositionFormModal';

/** Organisational positions per department, a tab of Empleados (ADR-0047); Human Resources owns the organigram. */
export default function PositionsPage({ onChanged }) {
  const access = useOptionalDepartmentAccess();
  const canCreate = Boolean(access?.can('human_resources.positions.create'));
  const canManage = Boolean(access?.can('human_resources.positions.update'));
  const [department, setDepartment] = useState('');
  const [positions, setPositions] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try { setPositions(await listPositions(department || undefined)); }
    catch (failure) { setPositions([]); setError(governanceMessage(failure)); }
  }, [department]);
  useEffect(() => { void load(); }, [load]);

  async function saved({ created }) {
    setNotice(created ? 'Puesto creado.' : 'Puesto actualizado.');
    setForm(null);
    await load();
    // Empleados reloads the positions its forms offer (CN-61).
    onChanged?.();
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-text-secondary-light">Cargos del organigrama de cada departamento. Cada departamento decide qué perfil de acceso sugiere para sus puestos.</p>
        {canCreate && <button type="button" onClick={() => { setError(''); setForm(newPositionDraft(department)); }}
          className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold text-white">Nuevo puesto</button>}
      </div>
      <label className="block max-w-xs text-xs font-semibold">Departamento<select value={department} onChange={event => setDepartment(event.target.value)} className={fieldClass}>
        <option value="">Todos</option>{Object.values(DEPARTMENTS).map(key => <option key={key} value={key}>{DEPARTMENT_LABELS[key]}</option>)}</select></label>
      {notice && <p role="status" className="rounded-lg bg-status-success/10 p-3 text-sm">{notice}</p>}
      {error && <p role="alert" className="rounded-lg bg-status-danger/10 p-3 text-sm text-status-danger">{error}</p>}
      {!positions ? <p role="status" className="text-sm">Cargando puestos…</p> : positions.length === 0 ? (
        <EmptyState icon={BriefcaseIcon} title="Sin puestos" description="Crea los cargos del organigrama." />
      ) : (
        <StackedTable className="rounded-xl border border-black/5 bg-white dark:border-white/5 dark:bg-surface-dark-card">
          <table className="table-stack w-full min-w-[720px] text-left text-sm">
            <thead className="bg-black/[.03] text-xs uppercase text-text-secondary-light dark:bg-white/[.03]">
              <tr><th className="p-3">Puesto</th><th className="p-3">Departamento</th><th className="p-3">Perfil sugerido</th><th className="p-3">Empleados</th><th className="p-3">Estado</th>{canManage && <th className="p-3">Acción</th>}</tr>
            </thead>
            <tbody>{positions.map(position => (
              <tr key={position.id} className="border-t border-black/5 dark:border-white/5">
                <td className="p-3"><strong>{position.name}</strong>{position.isRampPosition && <span className="ml-2 rounded bg-accent-600/10 px-1.5 py-0.5 text-[10px] font-semibold text-accent-600">RAMPA</span>}
                  {position.description && <span className="block text-xs text-text-secondary-light">{position.description}</span>}</td>
                <td className="p-3">{DEPARTMENT_LABELS[position.department]}</td>
                <td className="p-3 text-xs">{position.isRampPosition ? 'App móvil' : position.suggestedAccessProfileName ?? '—'}</td>
                <td className="p-3">{position.employees}</td>
                <td className="p-3"><StatusBadge tone={position.isActive ? 'success' : 'neutral'} label={position.isActive ? 'Activo' : 'Inactivo'} /></td>
                {canManage && <td className="p-3"><button type="button" onClick={() => { setError(''); setForm({ ...position, description: position.description ?? '' }); }} className="min-h-[32px] text-xs font-semibold text-accent-600">Editar</button></td>}
              </tr>
            ))}</tbody>
          </table>
        </StackedTable>
      )}
      <PositionFormModal draft={form} onClose={() => setForm(null)} onSaved={saved} />
    </section>
  );
}
