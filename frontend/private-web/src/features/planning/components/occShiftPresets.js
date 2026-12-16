// The templates of a shift, ordered by their start: OCC (OccShiftPanel) and Gestión Humana (WeeklyShiftEditor) offer
// the same list. Every one lasts nine hours; an end before its start finishes the next day (16-dic adds ten).
export const OCC_SHIFT_PRESETS = Object.freeze([
  { id: 'early-0400', label: '04:00–13:00', startsAtLocal: '04:00', endsAtLocal: '13:00' },
  { id: 'early-0500', label: '05:00–14:00', startsAtLocal: '05:00', endsAtLocal: '14:00' },
  { id: 'early-0600', label: '06:00–15:00', startsAtLocal: '06:00', endsAtLocal: '15:00' },
  { id: 'morning-0700', label: '07:00–16:00', startsAtLocal: '07:00', endsAtLocal: '16:00' },
  { id: 'morning-0800', label: '08:00–17:00', startsAtLocal: '08:00', endsAtLocal: '17:00' },
  { id: 'morning-0900', label: '09:00–18:00', startsAtLocal: '09:00', endsAtLocal: '18:00' },
  { id: 'morning-1000', label: '10:00–19:00', startsAtLocal: '10:00', endsAtLocal: '19:00' },
  { id: 'day-1100', label: '11:00–20:00', startsAtLocal: '11:00', endsAtLocal: '20:00' },
  { id: 'day-1200', label: '12:00–21:00', startsAtLocal: '12:00', endsAtLocal: '21:00' },
  { id: 'day-1300', label: '13:00–22:00', startsAtLocal: '13:00', endsAtLocal: '22:00' },
  { id: 'day-1400', label: '14:00–23:00', startsAtLocal: '14:00', endsAtLocal: '23:00' },
  { id: 'evening-1500', label: '15:00–00:00', startsAtLocal: '15:00', endsAtLocal: '00:00' },
  { id: 'evening-1600', label: '16:00–01:00', startsAtLocal: '16:00', endsAtLocal: '01:00' },
  { id: 'evening-1800', label: '18:00–03:00', startsAtLocal: '18:00', endsAtLocal: '03:00' },
  { id: 'night-2200', label: '22:00–07:00', startsAtLocal: '22:00', endsAtLocal: '07:00' },
  { id: 'night-2300', label: '23:00–08:00', startsAtLocal: '23:00', endsAtLocal: '08:00' },
].map(item => Object.freeze(item)));

/** The template Gestión Humana proposes first for a free day, as it did before the list grew. */
export const DEFAULT_SHIFT_PRESET_ID = 'morning-0700';

export function getOccShiftPreset(id) {
  return OCC_SHIFT_PRESETS.find(item => item.id === id) ?? null;
}
