import { describe, expect, it } from 'vitest';
import { DEFAULT_SHIFT_PRESET_ID, OCC_SHIFT_PRESETS, getOccShiftPreset } from './occShiftPresets';

describe('OCC per-flight shift presets', () => {
  it('contains exactly the sixteen reviewed complete intervals, ordered by their start (16-dic)', () => {
    expect(OCC_SHIFT_PRESETS.map(({ startsAtLocal, endsAtLocal }) =>
      `${startsAtLocal}–${endsAtLocal}`)).toEqual([
      '04:00–13:00', '05:00–14:00', '06:00–15:00', '07:00–16:00', '08:00–17:00', '09:00–18:00', '10:00–19:00',
      '11:00–20:00', '12:00–21:00', '13:00–22:00', '14:00–23:00', '15:00–00:00', '16:00–01:00', '18:00–03:00',
      '22:00–07:00', '23:00–08:00',
    ]);
    expect(OCC_SHIFT_PRESETS.every(item => item.label === `${item.startsAtLocal}–${item.endsAtLocal}`)).toBe(true);
    expect(new Set(OCC_SHIFT_PRESETS.map(item => item.id)).size).toBe(OCC_SHIFT_PRESETS.length);
    expect(getOccShiftPreset(DEFAULT_SHIFT_PRESET_ID)).toMatchObject({ startsAtLocal: '07:00', endsAtLocal: '16:00' });
    expect(OCC_SHIFT_PRESETS.every(item => Object.isFrozen(item))).toBe(true);
    expect(Object.isFrozen(OCC_SHIFT_PRESETS)).toBe(true);
  });

  it('resolves a reviewed choice and rejects an unknown one', () => {
    expect(getOccShiftPreset('night-2300')).toMatchObject({
      startsAtLocal: '23:00', endsAtLocal: '08:00',
    });
    expect(getOccShiftPreset('unknown')).toBeNull();
  });
});
