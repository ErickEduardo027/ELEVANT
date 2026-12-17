import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DepartmentAccessProvider } from '../../access/DepartmentAccessContext';
import { readSession } from '../../auth/authService';
import {
  closeOperationsWithoutCharge, downloadInvoiceDocument, getFinancePendingOperations, getInvoiceEmailDeliveries,
  issueInvoiceFromOperations,
} from '../../../services/invoicingService';
import ToInvoicePage from './ToInvoicePage';
import { calendarMonth, estimatedTaxOf, selectionProblem, toRow } from './useToInvoiceData';

const observer = vi.hoisted(() => ({ factory: vi.fn() }));
vi.mock('../../auth/authService', () => ({ readSession: vi.fn() }));
vi.mock('../../../services/invoicingService', async importOriginal => ({
  ...(await importOriginal()), issueInvoiceFromOperations: vi.fn(), downloadInvoiceDocument: vi.fn(),
  getInvoiceEmailDeliveries: vi.fn(), getFinancePendingOperations: vi.fn(), closeOperationsWithoutCharge: vi.fn(),
}));
vi.mock('../../../services/accountChangeObserver', () => ({ createPrivateWebAccountChangeObserver: observer.factory }));

const STATION_ID = '20000000-0000-7000-8000-000000000003';
const DEMO = '50000000-0000-7000-8000-000000000006';
const OTHER = '50000000-0000-7000-8000-000000000007';
const LIMITS = { maxOperations: 100, maxLines: 500, maxDays: 31 };
const operation = (id, operationCode, airlineId, airlineName, extra = {}) => ({
  operationId: id, version: `v-${id}`, operationCode, operationDate: '2026-08-19', airlineId, airlineName,
  flightNumber: `${operationCode}-F`, contractCode: 'DEV-CTR', currencyCode: 'USD', serviceCount: 1, lineEstimate: 2,
  estimatedNet: 150, ready: true, blockingReasons: [],
  services: [{ serviceId: `s-${id}`, serviceCode: 'BAG', serviceName: 'Baggage', ready: true, blockingReason: null,
    amount: 150, chargeCount: 1 }],
  ...extra,
});
const OPERATIONS = [
  operation('op-1', 'DEV-TAT-0001', DEMO, 'Demo Airlines', { operationDate: '2026-08-18' }),
  operation('op-2', 'DEV-TAT-0002', DEMO, 'Demo Airlines', { estimatedNet: 100 }),
  operation('op-3', 'DEV-TAT-0003', OTHER, 'Other Airline'),
  operation('op-4', 'DEV-TAT-0004', DEMO, 'Demo Airlines', { ready: false, blockingReasons: ['exchange_rate_missing'] }),
];
const page = (operations = OPERATIONS, extra = {}) => ({
  stationId: STATION_ID, limits: LIMITS, airlines: [{ airlineId: DEMO, airlineName: 'Demo Airlines', pendingCount: 3 },
    { airlineId: OTHER, airlineName: 'Other Airline', pendingCount: 1 }], operations, nextCursor: null,
  totalPending: operations.length, ...extra,
});

function renderPage(permissions = ['finance.invoicing.read', 'finance.invoicing.issue'], props = {}) {
  return render(<DepartmentAccessProvider observe={false} initialAccess={{ kind: 'Member', department: 'finance', permissions }}>
    <ToInvoicePage {...props} />
  </DepartmentAccessProvider>);
}

/** CN-15: «Emitir factura» asks first; the confirmation issues. */
function confirmIssue() {
  fireEvent.click(screen.getByRole('button', { name: 'Emitir factura' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Emitir factura' })).getByRole('button', { name: 'Confirmar emisión' }));
}

beforeEach(() => {
  vi.mocked(readSession).mockReturnValue({ accountId: 'finance', stationScopes: [{ stationId: STATION_ID, stationCode: 'PUJ' }] });
  observer.factory.mockReset();
  observer.factory.mockReturnValue({ start: vi.fn().mockResolvedValue(), stop: vi.fn() });
  vi.mocked(getFinancePendingOperations).mockReset();
  vi.mocked(getFinancePendingOperations).mockResolvedValue(page());
  vi.mocked(issueInvoiceFromOperations).mockReset();
  vi.mocked(closeOperationsWithoutCharge).mockReset();
  vi.mocked(downloadInvoiceDocument).mockReset();
  vi.mocked(getInvoiceEmailDeliveries).mockReset();
  vi.mocked(getInvoiceEmailDeliveries).mockResolvedValue({ invoiceId: 'inv-1', smtpConfigured: true, deliveries: [] });
});

describe('selection limits (4-N06)', () => {
  it('a calendar month stays a calendar month', () => {
    expect(calendarMonth('2026-08-19')).toEqual({ from: '2026-08-01', to: '2026-08-31' });
    expect(calendarMonth('2026-03-05', -1)).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(calendarMonth('2026-01-10', -1)).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });

  it('names the limit an operation would break, never cutting silently', () => {
    const rows = OPERATIONS.map(toRow);
    expect(selectionProblem([], rows[0], LIMITS)).toBeNull();
    expect(selectionProblem([rows[0]], rows[2], LIMITS)).toMatch(/misma aerolínea/);
    expect(selectionProblem([rows[0]], { ...rows[1], currency: 'DOP' }, LIMITS)).toMatch(/misma moneda/);
    expect(selectionProblem([rows[0]], { ...rows[1], lineEstimate: 499 }, LIMITS)).toMatch(/500 líneas/);
    expect(selectionProblem([rows[0]], { ...rows[1], operationDate: '2026-09-18' }, LIMITS)).toMatch(/31 días/);
    expect(selectionProblem([rows[0]], { ...rows[1], operationDate: '2026-09-17' }, LIMITS)).toBeNull();
    expect(selectionProblem([rows[0]], rows[1], { ...LIMITS, maxOperations: 1 })).toMatch(/hasta 1 operaciones/);
    expect(selectionProblem([], rows[3], LIMITS)).toMatch(/no está lista/);
  });
});

describe('ToInvoicePage', () => {
  it('lists in the server order (the newest first), publishes the limits and names every block in Spanish', async () => {
    vi.mocked(getFinancePendingOperations).mockResolvedValue(page([...OPERATIONS].reverse()));
    renderPage();
    const rows = await screen.findAllByRole('checkbox');
    expect(rows.map(row => row.getAttribute('aria-label'))).toEqual(['Seleccionar DEV-TAT-0004', 'Seleccionar DEV-TAT-0003',
      'Seleccionar DEV-TAT-0002', 'Seleccionar DEV-TAT-0001']);
    expect(screen.getByRole('region', { name: 'Límites de una factura' })).toHaveTextContent('100 operaciones, 500 líneas');
    expect(screen.getByLabelText('Motivos de DEV-TAT-0004')).toHaveTextContent('Falta la tasa de cambio del día de la operación');
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0004')).toBeDisabled();
    expect(screen.getByText('Mostrando 4 de 4 pendientes.')).toBeInTheDocument();
    // Dates are optional filters: everything pending is read without them.
    expect(getFinancePendingOperations).toHaveBeenCalledWith({ stationId: STATION_ID, from: null, to: null, airlineId: null,
      limit: 50 }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('issues one airline with the versions on screen and keeps the key after an uncertain result', async () => {
    vi.mocked(issueInvoiceFromOperations).mockRejectedValueOnce(Object.assign(new Error('network'), { status: 0 }))
      .mockResolvedValueOnce({ invoiceId: 'inv-1', number: 'NF-1', fiscalNumber: 'E310000000001', total: 295, currencyCode: 'USD', replayed: false });
    renderPage();
    fireEvent.click(await screen.findByLabelText('Seleccionar DEV-TAT-0001'));
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0003')).toBeDisabled();
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0003')).toHaveAccessibleDescription(/misma aerolínea/);
    fireEvent.click(screen.getByLabelText('Seleccionar DEV-TAT-0002'));
    const summary = screen.getByRole('region', { name: 'Resumen de la factura' });
    expect(summary).toHaveTextContent('2 operaciones · Demo Airlines');
    expect(summary).toHaveTextContent('4 de 500 líneas');
    expect(screen.getByText(/ITBIS 18 %/)).toHaveTextContent('45.00');

    confirmIssue();
    expect(await screen.findByRole('alert')).toHaveTextContent('Puede reintentar');
    confirmIssue();
    expect(await screen.findByText('e-NCF E310000000001')).toBeInTheDocument();
    const [first, second] = vi.mocked(issueInvoiceFromOperations).mock.calls.map(([request]) => request);
    expect(first).toEqual({ stationId: STATION_ID, operationIds: ['op-1', 'op-2'], requestId: expect.any(String),
      operationVersions: [{ operationId: 'op-1', version: 'v-op-1' }, { operationId: 'op-2', version: 'v-op-2' }] });
    expect(second).toEqual(first);

    fireEvent.click(screen.getByRole('button', { name: 'Descargar PDF' }));
    await waitFor(() => expect(downloadInvoiceDocument).toHaveBeenCalledWith('inv-1', 'factura-E310000000001.pdf'));
    expect(await screen.findByText(/No quedó ningún correo en cola/)).toBeInTheDocument();
  });

  it('adds the ITBIS the server estimated line by line, as the invoice (CN-34)', async () => {
    // Two lines of 10.25: 18 % of each rounds to 1.85, so the invoice charges 3.70, not 18 % of 20.50 (3.69).
    vi.mocked(getFinancePendingOperations).mockResolvedValue(page([
      operation('op-1', 'DEV-TAT-0001', DEMO, 'Demo Airlines', { estimatedNet: 20.5, estimatedTax: 3.7 }),
      operation('op-2', 'DEV-TAT-0002', DEMO, 'Demo Airlines', { estimatedNet: 380, estimatedTax: 68.4 }),
    ]));
    renderPage();
    fireEvent.click(await screen.findByLabelText('Seleccionar DEV-TAT-0001'));
    fireEvent.click(screen.getByLabelText('Seleccionar DEV-TAT-0002'));
    const summary = screen.getByRole('region', { name: 'Resumen de la factura' });
    expect(summary).toHaveTextContent(/subtotal\s*US\$\s*400\.50/);
    expect(summary).toHaveTextContent(/ITBIS 18 %\s*US\$\s*72\.10/);
    expect(summary).toHaveTextContent(/total\s*US\$\s*472\.60/);

    fireEvent.click(screen.getByRole('button', { name: 'Emitir factura' }));
    const invoice = within(screen.getByRole('dialog', { name: 'Emitir factura' }));
    expect(invoice.getByText('ITBIS estimado').nextElementSibling).toHaveTextContent(/US\$\s*72\.10/);
    expect(invoice.getByText('Total estimado').nextElementSibling).toHaveTextContent(/US\$\s*472\.60/);
  });

  it('falls back to 18 % of each operation when an older server sends no estimated tax (CN-34)', () => {
    const rows = [toRow(operation('a', 'A', DEMO, 'Demo', { estimatedNet: 10.25 })),
      toRow(operation('b', 'B', DEMO, 'Demo', { estimatedNet: 10.25, estimatedTax: null })),
      toRow(operation('c', 'C', DEMO, 'Demo', { estimatedNet: 100, estimatedTax: 18 }))];
    expect(estimatedTaxOf(rows)).toBe(21.7);
    expect(estimatedTaxOf([])).toBe(0);
  });

  it('reads what the invoice queued and follows the queue until the server reports it (1-N08)', async () => {
    vi.mocked(issueInvoiceFromOperations).mockResolvedValue({ invoiceId: 'inv-1', number: 'NF-1',
      fiscalNumber: 'E310000000001', total: 295, currencyCode: 'USD', replayed: false });
    const queued = { recipient: 'billing@demo.example.com', status: 'Pending', reason: null,
      createdAt: '2026-11-06T10:00:00Z', sentAt: null };
    vi.mocked(getInvoiceEmailDeliveries)
      .mockResolvedValueOnce({ invoiceId: 'inv-1', smtpConfigured: true, deliveries: [queued] })
      .mockResolvedValue({ invoiceId: 'inv-1', smtpConfigured: true,
        deliveries: [{ ...queued, status: 'Failed', reason: 'smtp_rejected' }] });
    renderPage(undefined, { emailPollMs: 10 });
    fireEvent.click(await screen.findByLabelText('Seleccionar DEV-TAT-0001'));
    confirmIssue();
    const status = await screen.findByLabelText('Correo de la factura');
    expect(status).toHaveTextContent('Correo en cola para 1 destinatario(s)');
    await waitFor(() => expect(screen.getByLabelText('Correo de la factura'))
      .toHaveTextContent('Falló · El servidor de correo rechazó el mensaje o el destinatario.'));
  });

  it('explains a refusal by its code, never by the server title, and re-reads the list', async () => {
    vi.mocked(issueInvoiceFromOperations).mockRejectedValue(Object.assign(new Error('The operations changed.'),
      { status: 409, code: 'version_conflict', title: 'The operations changed.' }));
    renderPage();
    fireEvent.click(await screen.findByLabelText('Seleccionar DEV-TAT-0001'));
    confirmIssue();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Alguna operación cambió desde que cargó la lista');
    expect(alert).not.toHaveTextContent('The operations changed');
    await waitFor(() => expect(getFinancePendingOperations).toHaveBeenCalledTimes(2));
  });

  it('selects a whole airline from the oldest until the limit and says where it stopped', async () => {
    // 16-dic: the list comes newest first; the airline selection still fills the invoice from the oldest.
    vi.mocked(getFinancePendingOperations).mockResolvedValue(page([
      operation('op-3', 'DEV-TAT-0003', DEMO, 'Demo Airlines', { lineEstimate: 100, operationDate: '2026-08-03' }),
      operation('op-2', 'DEV-TAT-0002', DEMO, 'Demo Airlines', { lineEstimate: 150, operationDate: '2026-08-02' }),
      operation('op-1', 'DEV-TAT-0001', DEMO, 'Demo Airlines', { lineEstimate: 300, operationDate: '2026-08-01' }),
    ]));
    renderPage();
    fireEvent.click(await screen.findByLabelText('Seleccionar DEV-TAT-0001'));
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0003')).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Toda la aerolínea del período' }));
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0001')).toBeChecked();
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0002')).toBeChecked();
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0003')).not.toBeChecked();
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0003')).toBeDisabled();
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0003')).toHaveAccessibleDescription(/500 líneas/);
    expect(screen.getByText(/Se eligieron 2 de 3 operaciones de Demo Airlines/)).toHaveTextContent('Superaría las 500 líneas');
  });

  it('selects the whole airline across the pages still on the server, never only the loaded rows (4-N06)', async () => {
    const demo = (day, extra = {}) => operation(`op-${day}`, `DEV-TAT-00${day}`, DEMO, 'Demo Airlines',
      { operationDate: `2026-08-${day}`, ...extra });
    const other = operation('op-other', 'DEV-TAT-0099', OTHER, 'Other Airline', { operationDate: '2026-08-11' });
    // 16-dic: every page comes newest first, so the oldest of the airline are on its last page.
    vi.mocked(getFinancePendingOperations)
      .mockResolvedValueOnce(page([demo('14', { lineEstimate: 499 }), demo('13'), other], { nextCursor: 'cursor-2', totalPending: 5 }))
      .mockResolvedValueOnce(page([demo('14', { lineEstimate: 499 }), demo('13')], { nextCursor: 'airline-2', totalPending: 4 }))
      .mockResolvedValueOnce(page([demo('12'), demo('10')], { nextCursor: null, totalPending: 4 }));
    renderPage();
    fireEvent.click(await screen.findByLabelText('Seleccionar DEV-TAT-0013'));
    fireEvent.change(screen.getByLabelText('Buscar operaciones'), { target: { value: '0013' } });
    fireEvent.click(screen.getByRole('button', { name: 'Toda la aerolínea del período' }));
    expect(await screen.findByText(/Se eligieron 3 de 4 operaciones de Demo Airlines/))
      .toHaveTextContent('Superaría las 500 líneas');
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0010')).toBeChecked();
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0012')).toBeChecked();
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0013')).toBeChecked();
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0014')).not.toBeChecked();
    expect(screen.getByRole('region', { name: 'Resumen de la factura' })).toHaveTextContent('3 operaciones · Demo Airlines');
    // All the airline's own pages, at the largest page the server takes; the search no longer hides any.
    const [, firstRead, secondRead] = vi.mocked(getFinancePendingOperations).mock.calls.map(([query]) => query);
    expect(firstRead).toMatchObject({ stationId: STATION_ID, airlineId: DEMO, cursor: null, limit: 100 });
    expect(secondRead).toMatchObject({ airlineId: DEMO, cursor: 'airline-2', limit: 100 });
    expect(screen.getByLabelText('Buscar operaciones')).toHaveValue('');
    expect(screen.getAllByRole('checkbox').map(row => row.getAttribute('aria-label'))).toEqual([
      'Seleccionar DEV-TAT-0014', 'Seleccionar DEV-TAT-0013', 'Seleccionar DEV-TAT-0012', 'Seleccionar DEV-TAT-0099',
      'Seleccionar DEV-TAT-0010']);
  });

  it('says so when the airline pages cannot be read and keeps what it could choose', async () => {
    vi.mocked(getFinancePendingOperations)
      .mockResolvedValueOnce(page(OPERATIONS.slice(0, 2), { nextCursor: 'cursor-2', totalPending: 4 }))
      .mockRejectedValueOnce(Object.assign(new Error('x'), { status: 503 }));
    renderPage();
    fireEvent.click(await screen.findByLabelText('Seleccionar DEV-TAT-0001'));
    fireEvent.click(screen.getByRole('button', { name: 'Toda la aerolínea del período' }));
    expect(await screen.findByText(/No se pudieron leer todas las operaciones pendientes de Demo Airlines/))
      .toHaveTextContent('se eligieron 2 de las cargadas');
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0002')).toBeChecked();
    expect(screen.getByRole('button', { name: 'Toda la aerolínea del período' })).toBeEnabled();
  });

  it('never shows another station\'s rows while the new one loads, nor calls them the previous data when it fails', async () => {
    const secondStation = '20000000-0000-7000-8000-000000000004';
    vi.mocked(readSession).mockReturnValue({ accountId: 'finance', stationScopes: [
      { stationId: STATION_ID, stationCode: 'PUJ' }, { stationId: secondStation, stationCode: 'SDQ' }] });
    let fail;
    vi.mocked(getFinancePendingOperations)
      .mockResolvedValueOnce(page())
      .mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    renderPage();
    expect(await screen.findByLabelText('Seleccionar DEV-TAT-0001')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Estación'), { target: { value: secondStation } });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByTestId('to-invoice-loading')).toBeInTheDocument();
    expect(vi.mocked(getFinancePendingOperations).mock.calls[1][0]).toMatchObject({ stationId: secondStation });
    fail(Object.assign(new Error('x'), { status: 503 }));
    expect(await screen.findByText('No se pudieron cargar las operaciones por facturar.')).toBeInTheDocument();
    expect(screen.queryByText(/se muestran los datos anteriores/)).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('keeps the rows of the same filters when their revalidation fails and says they were not updated', async () => {
    renderPage();
    expect(await screen.findByLabelText('Seleccionar DEV-TAT-0001')).toBeInTheDocument();
    const onChange = observer.factory.mock.calls[0][0];
    vi.mocked(getFinancePendingOperations).mockRejectedValueOnce(Object.assign(new Error('x'), { status: 503 }));
    onChange(['finance_invoices']);
    expect(await screen.findByText(/se muestran los datos anteriores/)).toBeInTheDocument();
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0001')).toBeEnabled();
  });

  it('loads more pages after the cursor and keeps the list when the next page fails', async () => {
    vi.mocked(getFinancePendingOperations)
      .mockResolvedValueOnce(page(OPERATIONS.slice(0, 2), { nextCursor: 'cursor-2', totalPending: 4 }))
      .mockRejectedValueOnce(Object.assign(new Error('x'), { status: 503 }))
      .mockResolvedValueOnce(page(OPERATIONS.slice(2), { nextCursor: null, totalPending: 4 }));
    renderPage();
    expect(await screen.findByText('Mostrando 2 de 4 pendientes.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    expect(await screen.findByText(/No se pudieron cargar más operaciones/)).toBeInTheDocument();
    expect(screen.getByLabelText('Seleccionar DEV-TAT-0002')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Mostrando 4 de 4 pendientes.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    expect(vi.mocked(getFinancePendingOperations).mock.calls[2][0]).toMatchObject({ cursor: 'cursor-2', limit: 50 });
  });

  it('closes a selection valued at zero without charge with a reason and the same key on a retry (4-N07)', async () => {
    vi.mocked(issueInvoiceFromOperations).mockRejectedValue(Object.assign(new Error('zero'), { status: 422, code: 'zero_total' }));
    vi.mocked(closeOperationsWithoutCharge)
      .mockRejectedValueOnce(Object.assign(new Error('gateway'), { status: 503 }))
      .mockResolvedValueOnce({ closureId: 'c-1', operationIds: ['op-1'], replayed: false });
    renderPage();
    fireEvent.click(await screen.findByLabelText('Seleccionar DEV-TAT-0001'));
    confirmIssue();
    expect(await screen.findByRole('alert')).toHaveTextContent('no se emite una factura de 0');
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sin cargo' }));
    const dialog = screen.getByRole('dialog', { name: 'Cerrar sin cargo' });
    const confirm = within(dialog).getByRole('button', { name: 'Confirmar cierre' });
    expect(confirm).toBeDisabled();
    // 10-dic: the disabled confirmation says what it waits for.
    expect(confirm).toHaveAccessibleDescription('Indique el motivo del cierre sin cargo (entre 5 y 500 caracteres).');
    fireEvent.change(within(dialog).getByLabelText('Motivo del cierre sin cargo'), { target: { value: 'Servicios sin tarifa' } });
    expect(confirm).not.toHaveAccessibleDescription();
    fireEvent.click(confirm);
    // 10-dic: after a 5xx nobody knows whether it was closed, so the message says it and that the retry keeps the key.
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Falló el servidor; no es su conexión. No se pudo '
      + 'confirmar el cierre. Puede reintentar: el mismo motivo conserva su clave y no repite el cierre. Si sigue, avise a soporte.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar cierre' }));
    expect(await screen.findByText('1 operación cerrada sin cargo.')).toBeInTheDocument();
    const [[firstCommand, firstKey], [secondCommand, secondKey]] = vi.mocked(closeOperationsWithoutCharge).mock.calls;
    expect(firstCommand).toEqual({ stationId: STATION_ID, reason: 'Servicios sin tarifa',
      operations: [{ operationId: 'op-1', version: 'v-op-1' }] });
    expect([secondCommand, secondKey]).toEqual([firstCommand, firstKey]);
  });

  it('confirms airline, operations and estimated net before issuing, and cancelling issues nothing (CN-15)', async () => {
    vi.mocked(issueInvoiceFromOperations).mockResolvedValue({ invoiceId: 'inv-1', number: 'NF-1',
      fiscalNumber: 'E310000000001', total: 295, currencyCode: 'USD', replayed: false });
    renderPage();
    fireEvent.click(await screen.findByLabelText('Seleccionar DEV-TAT-0001'));
    fireEvent.click(screen.getByLabelText('Seleccionar DEV-TAT-0002'));
    fireEvent.click(screen.getByRole('button', { name: 'Emitir factura' }));
    const dialog = screen.getByRole('dialog', { name: 'Emitir factura' });
    const facts = within(dialog).getByLabelText('Factura por emitir');
    expect(facts).toHaveTextContent('Demo Airlines');
    expect(facts).toHaveTextContent('Operaciones2');
    expect(facts).toHaveTextContent('250.00');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog', { name: 'Emitir factura' })).not.toBeInTheDocument();
    expect(issueInvoiceFromOperations).not.toHaveBeenCalled();
    confirmIssue();
    expect(await screen.findByText('e-NCF E310000000001')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Emitir factura' })).not.toBeInTheDocument();
    // CN-07: the e-NCF is the human code; the internal number is not repeated.
    expect(screen.getByRole('region', { name: 'Factura emitida' })).not.toHaveTextContent('NF-1');
  });

  it('returns the airline filter to «Todas» when its last operations were invoiced (CN-15)', async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText('Filtrar por aerolínea'), { target: { value: OTHER } });
    vi.mocked(getFinancePendingOperations).mockImplementation(async request => (request.airlineId === OTHER
      ? page([], { airlines: [{ airlineId: DEMO, airlineName: 'Demo Airlines', pendingCount: 3 }] }) : page(OPERATIONS.slice(0, 2))));
    window.dispatchEvent(new Event('focus'));
    expect(await screen.findByText(/Other Airline no tiene más operaciones por facturar/)).toBeInTheDocument();
    expect(screen.getByLabelText('Filtrar por aerolínea')).toHaveValue('all');
    expect(await screen.findByLabelText('Seleccionar DEV-TAT-0001')).toBeInTheDocument();
  });

  it('tells a filter that matches nothing apart from everything invoiced (CN-15)', async () => {
    vi.mocked(getFinancePendingOperations).mockResolvedValue(page([], { airlines: [] }));
    renderPage();
    expect(await screen.findByText('No hay operaciones aprobadas pendientes de facturar.')).toBeInTheDocument();
    vi.mocked(getFinancePendingOperations).mockResolvedValue(page([]));
    fireEvent.change(screen.getByLabelText('Operaciones desde'), { target: { value: '2026-08-01' } });
    expect(await screen.findByText(/Ninguna operación pendiente coincide con los filtros elegidos/)).toBeInTheDocument();
  });

  it('hides issuing without the issue permission and shows the empty state', async () => {
    vi.mocked(getFinancePendingOperations).mockResolvedValue(page([]));
    renderPage(['finance.invoicing.read']);
    expect(await screen.findByText(/No hay operaciones aprobadas pendientes/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Emitir factura' })).not.toBeInTheDocument();
  });

  it('shows a recoverable error, then the list', async () => {
    vi.mocked(getFinancePendingOperations).mockRejectedValueOnce(Object.assign(new Error('x'), { status: 500 }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByLabelText('Seleccionar DEV-TAT-0001')).toBeInTheDocument();
  });

  it('reads the list again when an invoice of another analyst is announced, and only then (4-N11)', async () => {
    renderPage();
    expect(await screen.findByLabelText('Seleccionar DEV-TAT-0001')).toBeInTheDocument();
    const onChange = observer.factory.mock.calls[0][0];
    const calls = vi.mocked(getFinancePendingOperations).mock.calls.length;
    vi.mocked(getFinancePendingOperations).mockResolvedValue(page(OPERATIONS.slice(2)));
    onChange(['finance_invoices']);
    await waitFor(() => expect(screen.queryByLabelText('Seleccionar DEV-TAT-0001')).not.toBeInTheDocument());
    expect(getFinancePendingOperations).toHaveBeenCalledTimes(calls + 1);
    onChange(['finance_receipts']);
    onChange(['finance_approved_services']);
    await waitFor(() => expect(getFinancePendingOperations).toHaveBeenCalledTimes(calls + 2));
  });

  it('tells an expired session and a station without access apart', async () => {
    vi.mocked(getFinancePendingOperations).mockRejectedValueOnce(Object.assign(new Error('x'), { status: 401 }));
    const { unmount } = renderPage();
    expect(await screen.findByText(/Su sesión expiró/)).toBeInTheDocument();
    unmount();
    vi.mocked(getFinancePendingOperations).mockRejectedValueOnce(Object.assign(new Error('x'), { status: 403 }));
    renderPage();
    expect(await screen.findByText(/no tiene acceso vigente a la estación/)).toBeInTheDocument();
  });
});
