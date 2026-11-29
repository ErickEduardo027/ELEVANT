import { describe, expect, it } from 'vitest';
import {
  CLIMBING_MS, DEPARTED_EARLY_MS, departedInTheAir, inTheAirForItsFlight, outboundEvidence,
} from './airborneDeparture';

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

// Review of the note of 28 November 2026: the matcher gives a departure without its arrival among the map flights the
// inbound aircraft still on its approach, by its registration. That aircraft is no evidence that the departure left.
describe('inTheAirForItsFlight (PAN-02, an outbound aircraft only)', () => {
  const live = extra => ({ quality: 'live', onGround: false, direction: 'Departure', matchedBy: 'Registration',
    vrateMs: -4, ...extra });

  it('takes the aircraft of a departure matched by its callsign or climbing as outbound', () => {
    expect(CLIMBING_MS).toBe(1);
    expect(outboundEvidence({ matchedBy: 'Callsign' })).toBe(true);
    expect(outboundEvidence({ matchedBy: 'Registration', vrateMs: 9 })).toBe(true);
    expect(outboundEvidence({ matchedBy: 'Registration', vrateMs: CLIMBING_MS })).toBe(false);
    expect(outboundEvidence({ matchedBy: 'Registration', vrateMs: null })).toBe(false);
    expect(outboundEvidence()).toBe(false);
    expect(inTheAirForItsFlight(live({ matchedBy: 'Callsign' }))).toBe(true);
    expect(inTheAirForItsFlight(live({ vrateMs: 9 }))).toBe(true);
  });

  it('never takes the inbound on its approach, given to the departure by its registration, as the departure', () => {
    // HI1001 is due out at 15:00; at 14:35 its inbound, late, still sinks towards the station.
    expect(inTheAirForItsFlight(live())).toBe(false);
    expect(inTheAirForItsFlight(live({ vrateMs: 0 }))).toBe(false);
    expect(inTheAirForItsFlight(live({ vrateMs: null }))).toBe(false);
  });

  it('keeps the live airborne aircraft of an arrival in the air, and nothing else', () => {
    expect(inTheAirForItsFlight(live({ direction: 'Arrival' }))).toBe(true);
    expect(inTheAirForItsFlight(live({ direction: null }))).toBe(true);
    expect(inTheAirForItsFlight(live({ matchedBy: 'Callsign', onGround: true }))).toBe(false);
    expect(inTheAirForItsFlight(live({ matchedBy: 'Callsign', quality: 'estimated' }))).toBe(false);
    expect(inTheAirForItsFlight(live({ matchedBy: 'Callsign', quality: 'stale' }))).toBe(false);
    expect(inTheAirForItsFlight(null)).toBe(false);
  });
});
