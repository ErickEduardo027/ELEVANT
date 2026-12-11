import { uncertainServerError } from './problemMessages';

/**
 * The failed commands of the adapters whose message helper explains reads and writes alike. After a 5xx, or without an
 * answer, nobody knows whether a write was saved, unlike a read: the adapter sends its commands through `asWrite` and
 * its helper adds `unconfirmedWrite` to the options of problemMessage (10 de diciembre de 2026).
 */
const failed = new WeakSet();

/** Sends a command and remembers its failure, which it rethrows as it came. */
export async function asWrite(request) {
  try { return await request(); } catch (error) {
    if (error !== null && typeof error === 'object') failed.add(error);
    throw error;
  }
}

export const isFailedWrite = error => failed.has(error);

/** Only for a command that carries its Idempotency-Key, which a retry with the same data repeats. */
export const KEYED_WRITE_UNCONFIRMED =
  'No se pudo confirmar el cambio. Reintenta con los mismos datos: el mismo envío no se aplica dos veces.';

/** The same for the screens that still address their users as usted. */
export const KEYED_WRITE_UNCONFIRMED_USTED =
  'No se pudo confirmar el cambio. Reintente con los mismos datos: el mismo envío no se aplica dos veces.';

/**
 * What a write says when its result is unknown: `outcome` when no answer came, and the same next to the server's failure
 * after a 5xx. Nothing for a read.
 *
 * @param {unknown} error
 * @param {string} outcome complete sentences: what could not be confirmed and how to go on.
 * @param {{ register?: 'usted' | 'tu' }} [options]
 */
export const unconfirmedWrite = (error, outcome, { register = 'tu' } = {}) => (isFailedWrite(error)
  ? { fallback: outcome, serverError: uncertainServerError(outcome, { register }) } : {});
