import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readSession, handleUnauthorizedResponse } from '../features/auth/authService';

vi.mock('../features/auth/authService', () => ({
  readSession: vi.fn(), handleUnauthorizedResponse: vi.fn(),
}));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_ELEVANT_API_URL', 'https://api.example.test');
  readSession.mockReturnValue({ token: 'hr-token' });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('preserves a live 403 status so HR forms fail closed without exposing the response body', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
    title: 'Forbidden', detail: 'private permission trace',
  }), { status: 403, headers: { 'content-type': 'application/problem+json' } })));
  const { getRampProfiles } = await import('./commercialGovernanceApi');
  await expect(getRampProfiles()).rejects.toMatchObject({ status: 403 });
  expect(handleUnauthorizedResponse).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
});

it('classifies a missing current session as unauthorized before requesting profiles', async () => {
  readSession.mockReturnValue(null);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const { getRampProfiles } = await import('./commercialGovernanceApi');
  await expect(getRampProfiles()).rejects.toMatchObject({ status: 401 });
  expect(fetch).not.toHaveBeenCalled();
});
it('provisions through the API client with the intent key and the request version (1-N13)', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ accountId: '40000000-0000-7000-8000-0000000000e1' }),
    { status: 201, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetch);
  const { provisionAirline } = await import('./commercialGovernanceApi');
  await expect(provisionAirline('70000000-0000-7000-8000-0000000000e1',
    { email: 'ana@demo.test', temporaryPassword: null, expectedVersion: 'AAAAAAAAB9E=' },
    'a0000000-0000-7000-8000-0000000000e1')).resolves.toEqual({ accountId: '40000000-0000-7000-8000-0000000000e1' });
  const [url, init] = fetch.mock.calls[0];
  expect(String(url)).toBe('https://api.example.test/api/v1/governance/provisioning/70000000-0000-7000-8000-0000000000e1');
  expect(new Headers(init.headers).get('idempotency-key')).toBe('a0000000-0000-7000-8000-0000000000e1');
  expect(JSON.parse(init.body)).toEqual({ email: 'ana@demo.test', expectedVersion: 'AAAAAAAAB9E=' });
});

it('saves an airline update with its Idempotency-Key and creates without one (1-N20)', async () => {
  const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ id: 'p-1' }),
    { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetch);
  const { saveManagedAirline } = await import('./commercialGovernanceApi');
  await saveManagedAirline('p-1', { displayName: 'Demo' }, 'a0000000-0000-7000-8000-0000000000e2');
  await saveManagedAirline(null, { displayName: 'Demo' }, 'a0000000-0000-7000-8000-0000000000e3');
  expect(fetch.mock.calls[0][1].headers['Idempotency-Key']).toBe('a0000000-0000-7000-8000-0000000000e2');
  expect(fetch.mock.calls[0][1].method).toBe('PUT');
  expect(fetch.mock.calls[1][1].headers['Idempotency-Key']).toBeUndefined();
});

it('saves a ramp profile update with its version and Idempotency-Key and creates without a key (2-N06)', async () => {
  const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ id: 'agent-1' }),
    { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetch);
  const { saveRampProfile } = await import('./commercialGovernanceApi');
  await saveRampProfile('agent-1', { isActive: false, expectedVersion: 'AAAAAAAAB9E=' },
    'a0000000-0000-7000-8000-0000000000e4');
  await saveRampProfile(null, { isActive: true }, 'a0000000-0000-7000-8000-0000000000e5');
  const [url, init] = fetch.mock.calls[0];
  expect(String(url)).toBe('https://api.example.test/api/v1/human-resources/ramp-profiles/agent-1');
  expect(init.method).toBe('PUT');
  expect(init.headers['Idempotency-Key']).toBe('a0000000-0000-7000-8000-0000000000e4');
  expect(JSON.parse(init.body)).toEqual({ isActive: false, expectedVersion: 'AAAAAAAAB9E=' });
  expect(fetch.mock.calls[1][1].method).toBe('POST');
  expect(fetch.mock.calls[1][1].headers['Idempotency-Key']).toBeUndefined();
});

it('reports an airline identity the api-client refuses as invalid_airline without calling the API (1-N16)', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: '70000000-0000-7000-8000-0000000000a1' }),
    { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetch);
  const { verifyCommercialRequestAirline } = await import('./commercialGovernanceApi');
  const requestId = '70000000-0000-7000-8000-0000000000a1';
  const key = 'a0000000-0000-7000-8000-0000000000e4';
  const identity = { expectedVersion: 'AAAAAAAAB9EAAAAAAAAH0g==', legalName: 'Copa S.A.', countryCode: 'PA', iataCode: '',
    icaoCode: 'CMP', verificationSourceUrl: 'https://www.copaair.com/' };
  for (const verificationSourceUrl of ['www.copaair.com', 'http://www.copaair.com/']) {
    const refused = await verifyCommercialRequestAirline(requestId, { ...identity, verificationSourceUrl }, key)
      .catch(error => error);
    expect(refused).toMatchObject({ code: 'invalid_airline' });
    expect(refused.status).toBeUndefined();
  }
  expect(fetch).not.toHaveBeenCalled();

  await expect(verifyCommercialRequestAirline(requestId, identity, key))
    .resolves.toEqual({ id: '70000000-0000-7000-8000-0000000000a1' });
  const [url, init] = fetch.mock.calls[0];
  expect(String(url)).toBe(`https://api.example.test/api/v1/contracts/commercial-requests/${requestId}/airline-verification`);
  expect(new Headers(init.headers).get('idempotency-key')).toBe(key);
  expect(JSON.parse(init.body)).toMatchObject({ expectedVersion: 'AAAAAAAAB9EAAAAAAAAH0g==', iataCode: null });
});

// 10 de diciembre de 2026 (B10): the api-client refuses a body with a TypeError, as fetch does without an answer.
it('reports a service command the api-client refuses as invalid_service without calling the API', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const { retireManagedService, updateManagedService } = await import('./commercialGovernanceApi');
  const id = '50000000-0000-7000-8000-000000000001';
  const key = 'a0000000-0000-7000-8000-000000000009';
  await expect(updateManagedService(id, { code: 'RAMP-TOW', name: 'Remolque', description: 'Remolque de aeronaves',
    billingUnit: 'x'.repeat(40), displayOrder: 1, isPublic: false, isActive: true, version: 'AAAAAAAAB9E=' }, key))
    .rejects.toMatchObject({ status: 400, code: 'invalid_service' });
  await expect(retireManagedService(id, { expectedVersion: 'AAAAAAAAB9E=', reason: 'corto' }, key))
    .rejects.toMatchObject({ status: 400, code: 'invalid_service' });
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps the reference of a 5xx and tells a refused file apart from a failed upload', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ title: 'Boom', traceId: '00-4bf92f35-01' }), { status: 500 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ title: 'Media type, size or permission is invalid.' }), { status: 400 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ title: 'Boom', traceId: '00-4bf92f35-02' }), { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  const { getRampProfiles, uploadCommercialMedia } = await import('./commercialGovernanceApi');
  await expect(getRampProfiles()).rejects.toMatchObject({ status: 500, traceId: '00-4bf92f35-01' });
  const file = new File(['x'], 'photo.png', { type: 'image/png' });
  await expect(uploadCommercialMedia('avatar', file)).rejects.toMatchObject({ code: 'media_rejected' });
  await expect(uploadCommercialMedia('avatar', file)).rejects.toMatchObject({ status: 503, traceId: '00-4bf92f35-02' });
});

it('gives the screens the support reference of a 5xx, only when it looks like one (A2)', async () => {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ title: 'Boom', traceId: '00-4bf92f35a1-01' }), { status: 500 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ title: 'Boom', traceId: '<script>alert(1)</script>' }), { status: 500 })));
  const { getGovernance } = await import('./commercialGovernanceApi');
  const { commercialGovernanceMessage, commercialRequestMessage } = await import('./commercialProblems');
  const failure = await getGovernance().catch(error => error);
  expect(failure).toMatchObject({ status: 500, traceId: '00-4bf92f35a1-01' });
  expect(commercialGovernanceMessage(failure)).toContain('00-4bf92f35a1-01');
  expect(commercialGovernanceMessage(failure)).not.toMatch(/conexión con ELEVANT|Revise la conexión/);
  expect(commercialRequestMessage(failure)).toContain('00-4bf92f35a1-01');
  const unsafe = await getGovernance().catch(error => error);
  expect(unsafe.status).toBe(500);
  expect(unsafe.traceId).toBeUndefined();
  expect(commercialGovernanceMessage(unsafe)).not.toContain('script');
});

it('rethrows a cancelled request as an AbortError, never as a lost connection (A2)', async () => {
  const controller = new AbortController();
  vi.stubGlobal('fetch', vi.fn((url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
  })));
  const { commercialApi } = await import('./commercialGovernanceApi');
  const pending = commercialApi('/governance', { signal: controller.signal });
  controller.abort();
  const failure = await pending.catch(error => error);
  expect(failure.name).toBe('AbortError');
  expect(failure.message).not.toMatch(/conexión/);
  expect(failure.status).toBeUndefined();
});

it('still reads no answer at all as the connection', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  const { commercialApi } = await import('./commercialGovernanceApi');
  await expect(commercialApi('/governance')).rejects.toThrow('No hay conexión con ELEVANT. Intente de nuevo.');
});

it('keeps an abort while the refusal is being read an AbortError', async () => {
  const controller = new AbortController();
  const response = new Response('{}', { status: 500 });
  vi.spyOn(response, 'json').mockImplementation(() => {
    controller.abort();
    return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
  });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  const { commercialApi } = await import('./commercialGovernanceApi');
  const failure = await commercialApi('/governance', { signal: controller.signal }).catch(error => error);
  expect(failure.name).toBe('AbortError');
});
