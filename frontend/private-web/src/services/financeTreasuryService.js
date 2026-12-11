import { createPrivateWebApiClient } from '../config/elevantApiClient';
import { handleUnauthorizedResponse, readSession } from '../features/auth/authService';
import { businessToday } from './businessDay';
import { commercialApi } from './commercialGovernanceApi';
import { asWrite, unconfirmedWrite } from './failedWrites';
import { newRequestId } from './financeBookService';
import { TREASURY_PROBLEM_MESSAGES } from './financeErrors';
import { problemMessage } from './problemMessages';
import { downloadFile } from '../utils/downloadFile';

const query = values => {
  const search = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value !== null && value !== undefined && value !== '') search.set(key, String(value));
  });
  return search.size ? `?${search}` : '';
};
const read = (path, options) => commercialApi(path, { cache: 'no-store', ...options });
/** A command: its body carries the `requestId` of treasuryIntent, so treasuryError says its result is not confirmed (10-dic). */
const post = (path, body) => asWrite(() => commercialApi(path, { method: 'POST', body: JSON.stringify(body) }));
const id = value => encodeURIComponent(value);

/** Treasury cash receipts, applications and adjustment notes use the shared authenticated API. */
export const getTreasuryOptions = options => read('/finance/receipts/options', options);
export const listTreasuryReceipts = (filters = {}, options) => read(
  `/finance/receipts${query({ page: 1, limit: 25, ...filters })}`, options);
export const getTreasuryReceipt = (receiptId, options) => read(`/finance/receipts/${id(receiptId)}`, options);
export const recordTreasuryReceipt = body => post('/finance/receipts', body);
export const applyTreasuryReceipt = (receiptId, body) => post(`/finance/receipts/${id(receiptId)}/applications`, body);
export const reverseTreasuryReceipt = (receiptId, body) => post(`/finance/receipts/${id(receiptId)}/reversals`, body);
export const refundTreasuryReceipt = (receiptId, body) => post(`/finance/receipts/${id(receiptId)}/refunds`, body);
export const getTreasuryAdjustments = (invoiceId, options) => read(`/finance/invoices/${id(invoiceId)}/adjustment-notes`, options);
export const issueTreasuryAdjustment = (invoiceId, body) => post(`/finance/invoices/${id(invoiceId)}/adjustment-notes`, body);
export const getTreasuryStatement = (filters, options) => read(`/finance/statements${query(filters)}`, options);

const STATEMENT_EXPORT = 'exportFinanceStatement';

/**
 * Whether the API client can already give the statement as PDF and Excel (a later PR adds the endpoint with the common
 * engine). Until it can, «Estados de cuenta» shows no download button.
 */
export function statementExportsAvailable() {
  try {
    return typeof createPrivateWebApiClient({ getAccessToken: () => readSession()?.token })[STATEMENT_EXPORT] === 'function';
  } catch {
    return false;
  }
}

/** The statement at its cut-off as a PDF or Excel file, with the filters on screen (`asOf`, `stationId`, `airlineId`). */
export async function exportFinanceStatement(filters, format) {
  try {
    return await createPrivateWebApiClient({ getAccessToken: () => readSession()?.token })[STATEMENT_EXPORT](
      Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== '' && value != null)), format,
      { cache: 'no-store' });
  } catch (error) {
    if (error?.status === 401) handleUnauthorizedResponse({ status: 401 });
    throw error;
  }
}

/** «elevant-estado-de-cuenta-2026-11-21.pdf»; without an airline, the consolidated one of every airline. */
export const statementFileName = (filters, format) =>
  `elevant-estado-de-cuenta-${filters.airlineId ? '' : 'consolidado-'}${filters.asOf}.${format}`;

/** «elevant-recibo-RC-2026-11-01.pdf»: the receipt's reference made safe for a file name, or its id. */
export function receiptFileName(receipt) {
  const reference = String(receipt?.reference ?? '').trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return `elevant-recibo-${reference || receipt?.id}.pdf`;
}

/** The PDF of a treasury receipt (`GET finance/receipts/{id}/document`), saved with the single downloadFile. */
export async function downloadTreasuryReceiptDocument(receipt) {
  let blob;
  try {
    blob = await createPrivateWebApiClient({ getAccessToken: () => readSession()?.token })
      .getFinanceTreasuryReceiptDocument(receipt.id, { cache: 'no-store' });
  } catch (error) {
    if (error?.status === 401) handleUnauthorizedResponse({ status: 401 });
    throw error;
  }
  downloadFile(blob, receiptFileName(receipt));
}

/**
 * 4-N17: saves the PDF of a credit or debit note with a readable name: its e-NCF E34/E33 when it modifies an E31
 * invoice, the ITBIS frozen for each line and «Simulación — sin validez fiscal».
 */
export async function downloadAdjustmentNoteDocument(noteId, fileName) {
  let blob;
  try {
    blob = await createPrivateWebApiClient({ getAccessToken: () => readSession()?.token })
      .getFinanceAdjustmentNoteDocument(noteId, { cache: 'no-store' });
  } catch (error) {
    if (error?.status === 401) handleUnauthorizedResponse({ status: 401 });
    throw error;
  }
  downloadFile(blob, fileName);
}

/** 4-N17: a note on an E31 invoice has its own simulated e-NCF: E34 credits the invoice, E33 debits it. */
export const isFiscalNoteNumber = number => /^E3[34][0-9]{10}$/.test(String(number ?? ''));

/** «Nota de crédito electrónica E34…» for a note with an e-NCF; the internal TC-/TD- number otherwise. */
export function adjustmentNoteTitle(note) {
  const kind = note?.kind === 'Credit' ? 'crédito' : 'débito';
  return isFiscalNoteNumber(note?.number) ? `Nota de ${kind} electrónica ${note.number}` : `Nota de ${kind} ${note?.number ?? ''}`.trim();
}

/**
 * What a form of Tesorería refuses before sending it: treasuryError shows its own text. Any other error without a status
 * is a call that got no answer (10-dic).
 */
export class TreasuryInputError extends Error {}

/** Rejects invalid decimal text and amounts that would lose precision during JSON conversion. */
export function parseTreasuryAmount(value, { allowZero = false } = {}) {
  const text = String(value ?? '').trim();
  if (!/^\d{1,12}(?:\.\d{1,4})?$/.test(text)) throw new TreasuryInputError('Escriba un importe válido con hasta cuatro decimales.');
  const scaled = decimalUnits(text);
  const amount = Number(text);
  if ((!allowZero && scaled === 0n) || scaled > 9000000000000000n || !Number.isFinite(amount) ||
      decimalUnits(String(amount)) !== scaled) throw new TreasuryInputError('El importe debe ser positivo y conservar hasta cuatro decimales.');
  return amount;
}
function decimalUnits(text) {
  const [whole, fraction = ''] = text.split('.');
  if (!/^\d+$/.test(whole) || !/^\d{0,4}$/.test(fraction)) return -1n;
  return BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0'));
}
export function treasuryIntent(previous, payload) {
  const signature = JSON.stringify(payload);
  return previous?.signature === signature ? previous : { signature, body: { requestId: newRequestId(), ...payload } };
}
/** 4-N10: the day of Finance is the business day of AVIAM in Santo Domingo, the one the server checks. */
export const treasuryToday = (now = new Date()) => businessToday(now);
export function formatTreasuryMoney(value, currency) {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '—';
  return `${currency ? `${currency} ` : ''}${Number(value).toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
}
/** The default code of a treasury refusal by its status, for an answer that carries none. */
const TREASURY_DEFAULT_CODES = Object.freeze({ 400: 'invalid_treasury_request', 404: 'not_found', 409: 'treasury_conflict' });

/** Spanish text of a note PDF that could not be downloaded (4-N17), by its Problem Details code. */
export function noteDocumentError(error) {
  return problemMessage(error, TREASURY_PROBLEM_MESSAGES, {
    forbidden: 'No tiene permiso para descargar las notas de ajuste de esta estación.',
    fallback: 'No se pudo descargar el PDF de la nota. Intente de nuevo.',
  });
}

/**
 * A receipt, an application, a reversal, a refund or a note whose result nobody knows. The form keeps the command, with
 * its `requestId`, until it closes: a new form starts another one.
 */
const TREASURY_UNCONFIRMED = 'No se pudo confirmar el movimiento. Reintente con los mismos datos sin cerrar el formulario: el '
  + 'mismo envío no se aplica dos veces.';

/**
 * Spanish text of a treasury failure (phase 4, block A): the code names the cause (4-N10: a date before the day of the
 * invoice or the receipt); an answer without a code takes the default of its status. A command says that its result is
 * not confirmed after a 5xx or without an answer (10-dic). Never the server's text.
 */
export function treasuryError(error) {
  if (error instanceof TreasuryInputError) return error.message;
  const code = typeof error?.code === 'string' ? error.code : TREASURY_DEFAULT_CODES[error?.status];
  return problemMessage(code ? { status: error.status, code, traceId: error.traceId } : error, TREASURY_PROBLEM_MESSAGES, {
    fallback: 'No se pudo completar la acción. Revise la conexión e intente de nuevo.',
    ...unconfirmedWrite(error, TREASURY_UNCONFIRMED, { register: 'usted' }),
  });
}
