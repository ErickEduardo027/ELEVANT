import { describe, expect, it } from 'vitest';
import { PUJ_ARP } from './cameraPresets';
import { createDepartedMemory, landedStaleSinceOf } from './airborneMemory';

// CN-65, revisión del 2 de diciembre de 2026: una página abierta o recargada después de que el avión se estacionó fuera
// de la cobertura lee su última posición «sin actualizar» en tierra en el campo, desde el instante de esa posición.
const NOW = Date.parse('2026-12-02T19:25:00Z');
const KEY = 'p:dl1916';
const FLIGHTS = [{ flightKey: KEY, direction: 'Arrival', flightNumber: 'DL1916', phase: 'Approaching',
  scheduledAt: '2026-12-02T19:30:00Z', estimatedAt: '2026-12-02T19:23:00Z', actualAt: null }];
const FIX_AT = NOW - 11 * 60_000;
const parked = extra => ({ flightKey: KEY, direction: 'Arrival', quality: 'stale', onGround: true, gsMs: 0,
  lon: PUJ_ARP[0] + 0.01, lat: PUJ_ARP[1], positionAt: FIX_AT, ...extra });

describe('landedStaleSinceOf (CN-65)', () => {
  it('a stale fix on the ground at the field lands the arrival from the instant of the fix', () => {
    const since = landedStaleSinceOf([parked()], FLIGHTS, NOW);
    expect(since).toEqual({ [KEY]: FIX_AT });
    const memory = createDepartedMemory();
    memory.rememberSince(since, NOW);
    expect(memory.getEntries()).toEqual({ [KEY]: FIX_AT });
    // A key already remembered keeps its instant.
    memory.rememberSince({ [KEY]: FIX_AT - 60_000 }, NOW);
    expect(memory.since(KEY)).toBe(FIX_AT);
  });

  it('nothing else: a live or estimated fix, airborne, away from the field, a fix long before the estimate, a runway time', () => {
    expect(landedStaleSinceOf([parked({ quality: 'live' })], FLIGHTS, NOW)).toEqual({});
    expect(landedStaleSinceOf([parked({ quality: 'estimated' })], FLIGHTS, NOW)).toEqual({});
    expect(landedStaleSinceOf([parked({ onGround: false })], FLIGHTS, NOW)).toEqual({});
    expect(landedStaleSinceOf([parked({ lon: PUJ_ARP[0] + 0.1 })], FLIGHTS, NOW)).toEqual({});
    expect(landedStaleSinceOf([parked({ positionAt: NOW - 3 * 60 * 60_000 })], FLIGHTS, NOW)).toEqual({});
    expect(landedStaleSinceOf([parked()], [{ ...FLIGHTS[0], actualAt: '2026-12-02T19:14:00Z' }], NOW)).toEqual({});
    expect(landedStaleSinceOf([parked({ direction: 'Departure' })], [{ ...FLIGHTS[0], direction: 'Departure' }], NOW)).toEqual({});
  });
});
