import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DepartmentAccessProvider } from '../../access/DepartmentAccessContext';
import { commercialApi } from '../../../services/commercialGovernanceApi';
import PackagesPage from '../packages/PackagesPage';
import PayablesPage from './PayablesPage';
import SuppliersPage from './SuppliersPage';

vi.mock('../../../services/commercialGovernanceApi', async importOriginal => ({
  ...(await importOriginal()), commercialApi: vi.fn(),
}));
vi.mock('../../auth/authService', async importOriginal => ({
  ...(await importOriginal()),
  readSession: () => ({ accountId: 'me', stationScopes: [{ stationId: 'st1', stationCode: 'PUJ' }] }), handleUnauthorizedResponse: vi.fn(),
}));

const options = { stations: [{ id: 'st1', code: 'PUJ', name: 'Punta Cana' }], suppliers: [], airlines: [], services: [], turnarounds: [], currencies: ['USD'] };
const serverFailure = () => Object.assign(new Error('Private server exception text'), { status: 500, traceId: '00-4bf92f35a1-01' });
function mount(ui, permissions) {
  return render(<DepartmentAccessProvider observe={false} initialAccess={{ kind: 'Employee', department: 'finance', permissions }}>{ui}</DepartmentAccessProvider>);
}
/** The reason written next to `button`, the element its aria-describedby names. */
function reasonOf(button) {
  const id = button.getAttribute('aria-describedby');
  return id ? document.getElementById(id) : null;
}
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('M12: the create buttons of Finanzas say why they wait, next to them', () => {
  it('«Nuevo paquete» while the packages load and after they fail, and nothing once they are read', async () => {
    let release;
    commercialApi.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    mount(<PackagesPage />, ['finance.packages.read', 'finance.packages.create']);
    const create = screen.getByRole('button', { name: 'Nuevo paquete' });
    expect(create).toBeDisabled();
    expect(create).not.toHaveAttribute('title');
    expect(reasonOf(create)).toHaveTextContent('Espere a que carguen los paquetes.');
    expect(reasonOf(create)).toBeVisible();
    release([]);

    cleanup();
    commercialApi.mockReset();
    commercialApi.mockRejectedValueOnce(serverFailure()).mockResolvedValue([]);
    mount(<PackagesPage />, ['finance.packages.read', 'finance.packages.create']);
    expect(await screen.findByText('Los paquetes no se pudieron leer: pulse «Actualizar».')).toBeInTheDocument();
    const failed = screen.getByRole('button', { name: 'Nuevo paquete' });
    expect(failed).toBeDisabled();
    expect(reasonOf(failed)).toHaveTextContent('Los paquetes no se pudieron leer: pulse «Actualizar».');

    await userEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    const ready = await screen.findByRole('button', { name: 'Nuevo paquete' });
    await vi.waitFor(() => expect(ready).toBeEnabled());
    expect(ready).not.toHaveAttribute('aria-describedby');
    expect(document.querySelector('[data-disabled-reason]')).toBeNull();
  });

  it('«Nueva factura de proveedor» while the suppliers load and after the options fail', async () => {
    let release;
    commercialApi.mockImplementation(path => (path.includes('/options')
      ? new Promise(resolve => { release = resolve; }) : Promise.resolve([])));
    mount(<PayablesPage />, ['finance.payables.read', 'finance.payables.create']);
    const create = await screen.findByRole('button', { name: 'Nueva factura de proveedor' });
    expect(create).toBeDisabled();
    expect(create).not.toHaveAttribute('title');
    expect(reasonOf(create)).toHaveTextContent('Espere a que carguen los proveedores.');
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(reasonOf(create)).toHaveTextContent(/^Espere a que carguen/);
    release(options);
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Nueva factura de proveedor' })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Nueva factura de proveedor' })).not.toHaveAttribute('aria-describedby');

    cleanup();
    commercialApi.mockReset();
    commercialApi.mockImplementation(async path => { if (path.includes('/options')) throw serverFailure(); return []; });
    mount(<PayablesPage />, ['finance.payables.read', 'finance.payables.create']);
    const failed = await screen.findByRole('button', { name: 'Nueva factura de proveedor' });
    await vi.waitFor(() => expect(reasonOf(failed)).toHaveTextContent('Los datos no se pudieron cargar: pulse «Reintentar carga».'));
    expect(failed).toBeDisabled();
  });

  it('«Nuevo proveedor» while the stations load and after the options fail', async () => {
    let release;
    commercialApi.mockImplementation(path => (path.includes('/options')
      ? new Promise(resolve => { release = resolve; }) : Promise.resolve([])));
    mount(<SuppliersPage />, ['finance.suppliers.read', 'finance.suppliers.create']);
    const create = await screen.findByRole('button', { name: 'Nuevo proveedor' });
    expect(create).toBeDisabled();
    expect(create).not.toHaveAttribute('title');
    expect(reasonOf(create)).toHaveTextContent('Espere a que carguen las estaciones.');
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(reasonOf(create)).toHaveTextContent(/^Espere a que carguen/);
    release(options);
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Nuevo proveedor' })).toBeEnabled());
    expect(document.querySelector('[data-disabled-reason]')).toBeNull();

    cleanup();
    commercialApi.mockReset();
    commercialApi.mockImplementation(async path => { if (path.includes('/options')) throw serverFailure(); return []; });
    mount(<SuppliersPage />, ['finance.suppliers.read', 'finance.suppliers.create']);
    const failed = await screen.findByRole('button', { name: 'Nuevo proveedor' });
    await vi.waitFor(() => expect(reasonOf(failed)).toHaveTextContent('Los datos no se pudieron cargar: pulse «Reintentar carga».'));
    expect(failed).toBeDisabled();
  });

  it('speaks of the access, not of a retry, when the load answers 403', async () => {
    const refused = () => Object.assign(new Error('Forbidden'), { status: 403 });
    commercialApi.mockRejectedValue(refused());
    mount(<PackagesPage />, ['finance.packages.read', 'finance.packages.create']);
    const create = await screen.findByRole('button', { name: 'Nuevo paquete' });
    await vi.waitFor(() => expect(reasonOf(create)).toHaveTextContent('Su acceso ya no permite consultar los paquetes.'));
    expect(create).toBeDisabled();
    expect(screen.queryByText(/pulse «Actualizar»/)).not.toBeInTheDocument();

    cleanup();
    commercialApi.mockReset();
    commercialApi.mockImplementation(async path => { if (path.includes('/options')) throw refused(); return []; });
    mount(<PayablesPage />, ['finance.payables.read', 'finance.payables.create']);
    const failed = await screen.findByRole('button', { name: 'Nueva factura de proveedor' });
    await vi.waitFor(() => expect(reasonOf(failed)).toHaveTextContent('Su acceso ya no permite consultar estos datos.'));
    expect(failed).toBeDisabled();
    expect(reasonOf(failed)).not.toHaveTextContent(/Reintentar carga/);
  });

  it('never blames a failed load when the account has no station', async () => {
    const auth = await import('../../auth/authService');
    vi.spyOn(auth, 'readSession').mockReturnValue({ accountId: 'me', stationScopes: [] });
    commercialApi.mockResolvedValue([]);
    mount(<SuppliersPage />, ['finance.suppliers.read', 'finance.suppliers.create']);
    expect(await screen.findByText('Solicite el ámbito de estación a su administrador.')).toBeInTheDocument();
    const create = screen.getByRole('button', { name: 'Nuevo proveedor' });
    expect(create).toBeDisabled();
    expect(reasonOf(create)).toHaveTextContent('No tiene estaciones asignadas.');
    expect(screen.queryByText(/no se pudieron cargar/)).not.toBeInTheDocument();
  });
});
