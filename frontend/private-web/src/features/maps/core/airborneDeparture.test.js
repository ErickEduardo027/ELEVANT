import { describe, expect, it } from 'vitest';
import { DEPARTED_EARLY_MS, departedInTheAir } from './airborneDeparture';

const NOW = Date.parse('2026-11-28T19:42:00Z');
const MINUTE = 60_000;
const at = minutes => new Date(NOW + minutes * MINUTE).toISOString();
const departure = extra => ({ direction: 'Departure', phase: 'scheduled', scheduledAt: at(-34), estimatedAt: null,
  ...extra });

describe('departedInTheAir (PAN-02)', () => {
  it('is a departure live in the air within half an hour of its planned time', () => {
    expect(DEPARTED_EARLY_MS).toBe(30 * MINUTE);
    expect(departedInTheAir(departure(), { nowMs: NOW, airborne: true })).toBe(true);
    expect(departedInTheAir(departure({ scheduledAt: at(30) }), { nowMs: NOW, airborne: true })).toBe(true);
    expect(departedInTheAir(departure({ scheduledAt: at(31) }), { nowMs: NOW, airborne: true })).toBe(false);
    // Its estimate decides before its schedule; the server's milliseconds as well as its instants.
    expect(departedInTheAir(departure({ scheduledAt: at(120), estimatedAt: at(25) }), { nowMs: NOW, airborne: true }))
      .toBe(true);
    expect(departedInTheAir(departure({ scheduledAt: NOW - MINUTE }), { nowMs: NOW, airborne: true })).toBe(true);
  });

  it('needs the live airborne aircraft, a departure, a planned time and the server time', () => {
    expect(departedInTheAir(departure(), { nowMs: NOW })).toBe(false);
    expect(departedInTheAir(departure(), { nowMs: NOW, airborne: 'yes' })).toBe(false);
    // The inbound of a visit is an arrival: it is en route, never a departure that left.
    expect(departedInTheAir(departure({ direction: 'Arrival' }), { nowMs: NOW, airborne: true })).toBe(false);
    expect(departedInTheAir(departure({ scheduledAt: null }), { nowMs: NOW, airborne: true })).toBe(false);
    expect(departedInTheAir(departure(), { nowMs: null, airborne: true })).toBe(false);
    expect(departedInTheAir(null, { nowMs: NOW, airborne: true })).toBe(false);
    expect(departedInTheAir(departure({ phase: 'cancelled' }), { nowMs: NOW, airborne: true })).toBe(false);
    expect(departedInTheAir(departure({ phase: 'Diverted' }), { nowMs: NOW, airborne: true })).toBe(false);
  });
});
