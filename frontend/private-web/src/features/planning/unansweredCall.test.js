import { describe, expect, it } from 'vitest';
import { ElevantApiError } from '@elevant/api-client';
import { unansweredCall } from './unansweredCall';

/** What the adapters reject with for a TypeError of the client or of fetch. */
const adapterRefusal = code => Object.assign(new Error(code), { status: 400, code });

describe('unansweredCall (10-dic)', () => {
  it('gives the result through', async () => {
    await expect(unansweredCall(async () => 'ok')).resolves.toBe('ok');
  });

  it('takes the invented 400 off an answer that never came, so the intent keeps its key', async () => {
    const refusal = adapterRefusal('invalid_handover');
    const error = await unansweredCall(() => Promise.reject(refusal)).catch(failure => failure);
    expect(error.status).toBeUndefined();
    expect(error.code).toBeUndefined();
    expect(error.cause).toBe(refusal);
  });

  it('keeps the refusal of a body the client does not take, and every error of the server', async () => {
    const refusal = adapterRefusal('invalid_charter_airline');
    await expect(unansweredCall(() => Promise.reject(refusal), () => { throw new TypeError('no name'); })).rejects.toBe(refusal);
    const refused = new ElevantApiError({ kind: 'http', status: 400, code: 'invalid_turnaround_change' });
    await expect(unansweredCall(() => Promise.reject(refused))).rejects.toBe(refused);
    const aborted = new DOMException('Aborted', 'AbortError');
    await expect(unansweredCall(() => Promise.reject(aborted))).rejects.toBe(aborted);
  });
});
