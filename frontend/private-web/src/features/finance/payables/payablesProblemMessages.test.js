import { describe, expect, it } from 'vitest';
import { asWrite } from '../../../services/failedWrites';
import { isUncertain, needsReload, PAYABLES_PROBLEM_MESSAGES, payablesError } from './payablesProblemMessages';

const problem = (status, code) => Object.assign(new Error('Private server title'), { status, code });

describe('payables Problem Details in Spanish (4-N27)', () => {
  it.each([
    ['segregation_of_duties', 403, 'Otra persona de Finanzas debe aprobar o pagar este documento.'],
    ['duplicate_reference', 409, 'Ya existe una factura activa de este proveedor con ese número de documento.'],
    ['supplier_has_open_balance', 409, 'El proveedor tiene facturas en curso, saldo pendiente o pagos sin aplicar: anúlelos o liquídelos en Facturas de proveedores antes de retirarlo.'],
    ['supplier_inactive', 409, 'El proveedor está retirado: reactívelo en Proveedores para continuar.'],
    ['expense_date_outside_assignment', 400, 'La fecha del gasto está fuera de su asignación a esta estación.'],
    ['receipt_required', 400, 'Adjunte un comprobante antes de enviar.'],
    ['reason_required', 400, 'Indique el motivo (entre 5 y 500 caracteres).'],
    ['attachment_limit', 400, 'El documento ya tiene 20 comprobantes: quite uno antes de adjuntar otro.'],
  ])('explains %s by its code, never by the server title', (code, status, message) => {
    expect(payablesError(problem(status, code))).toBe(message);
  });

  it('explains every code of the module and never a raw title', () => {
    for (const code of ['forbidden', 'not_found', 'version_conflict', 'idempotency_conflict', 'invalid_state',
      'duplicate_supplier_code', 'invoice_has_applications', 'payment_has_applications', 'payment_voided', 'already_reversed',
      'balance_exceeded', 'invalid', 'invalid_attachment', 'unavailable'])
      expect(PAYABLES_PROBLEM_MESSAGES[code], code).toEqual(expect.any(String));
    expect(Object.isFrozen(PAYABLES_PROBLEM_MESSAGES)).toBe(true);
    expect(Object.values(PAYABLES_PROBLEM_MESSAGES).join(' ')).not.toMatch(/conflict|invalid|Private/);
  });

  it('keeps the session, permission and network fallbacks', () => {
    expect(payablesError(problem(401, 'unauthorized'))).toBe('La sesión expiró. Vuelva a iniciar sesión.');
    expect(payablesError(problem(403))).toBe('No tiene permiso para realizar esta acción.');
    expect(payablesError(new Error('fetch failed: ECONNRESET'))).toBe('No se pudo conectar o completar la operación. Intente de nuevo.');
    // A date outside the assignment is not a missing permission any more.
    expect(payablesError(problem(400, 'expense_date_outside_assignment'))).not.toMatch(/permiso/);
  });

  it('says that the result of a command is not confirmed after a 5xx or without an answer (10-dic)', async () => {
    const outcome = 'No se pudo confirmar el cambio. Reintente con los mismos datos: el mismo envío no se aplica dos veces.';
    const command = error => asWrite(() => Promise.reject(error)).catch(failure => failure);
    const failed = Object.assign(problem(503), { traceId: '00-4bf92f35-01' });
    // A read only says that the server failed.
    expect(payablesError(failed)).toBe('Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte con la '
      + 'referencia 00-4bf92f35-01.');
    expect(payablesError(await command(failed))).toBe(`Falló el servidor; no es su conexión. ${outcome} Si sigue, avise a soporte con la `
      + 'referencia 00-4bf92f35-01.');
    expect(payablesError(await command(new Error('No hay conexión')))).toBe(outcome);
    expect(payablesError(await command(problem(409, 'duplicate_reference')))).toBe(PAYABLES_PROBLEM_MESSAGES.duplicate_reference);
  });

  it('re-reads only when the document changed or moved to another status', () => {
    expect(needsReload(problem(409, 'version_conflict'))).toBe(true);
    expect(needsReload(problem(409, 'invalid_state'))).toBe(true);
    expect(needsReload(problem(409, 'already_reversed'))).toBe(true);
    expect(needsReload(problem(409))).toBe(true);
    expect(needsReload(problem(409, 'duplicate_reference'))).toBe(false);
    expect(needsReload(problem(409, 'supplier_has_open_balance'))).toBe(false);
    expect(needsReload(problem(400, 'reason_required'))).toBe(false);
  });

  it('retries only an uncertain result', () => {
    expect(isUncertain(new Error('Lost response'))).toBe(true);
    expect(isUncertain(problem(503, 'unavailable'))).toBe(true);
    expect(isUncertain(problem(500))).toBe(true);
    for (const status of [400, 401, 403, 404, 409]) expect(isUncertain(problem(status))).toBe(false);
  });
});
