import { describe, expect, it } from 'vitest';
import {
  eligibilitySummary, ineligibleActions, isShiftCandidate, isShiftPanelAvailable, orderedReasons, primaryReasonGroup,
} from './planningMappers';

const agent = (eligibilityReasons, eligible = false) => ({ id: eligibilityReasons.join('+'), eligible, eligibilityReasons });

describe('eligibility summary (CN-62/63)', () => {
  it('orders the reasons as the server policy does, unknown ones last', () => {
    expect(orderedReasons(['assignment_conflict', 'future_reason', 'shift_not_compatible', 'agent_inactive']))
      .toEqual(['agent_inactive', 'shift_not_compatible', 'assignment_conflict', 'future_reason']);
  });

  it('names the main reason group, grouping qualifications, permits, licences and airport ids', () => {
    expect(primaryReasonGroup(['shift_not_compatible', 'ramp_driver_license_not_current'])).toBe('qualification');
    expect(primaryReasonGroup(['required_permit_missing'])).toBe('qualification');
    expect(primaryReasonGroup(['airport_id_not_current'])).toBe('qualification');
    expect(primaryReasonGroup(['terminal_scope_missing', 'agent_inactive'])).toBe('inactive');
    expect(primaryReasonGroup([])).toBe('unknown');
    expect(primaryReasonGroup(['future_reason'])).toBe('unknown');
  });

  it('counts each ineligible agent once, in the policy order of the groups', () => {
    expect(eligibilitySummary([
      agent([], true),
      agent(['mentor_required', 'shift_not_compatible']),
      agent(['qualification_not_current', 'shift_not_compatible']),
      agent(['required_permit_missing']),
      agent([]),
    ])).toEqual({
      eligible: 1,
      ineligible: 4,
      groups: [{ group: 'qualification', count: 2 }, { group: 'shift', count: 1 }, { group: 'unknown', count: 1 }],
    });
    expect(eligibilitySummary(undefined)).toEqual({ eligible: 0, ineligible: 0, groups: [] });
  });

  it('offers «Programar turno» only when the shift is the only reason', () => {
    expect(isShiftCandidate(agent(['shift_not_compatible']))).toBe(true);
    expect(isShiftCandidate(agent(['shift_not_compatible', 'mentor_required']))).toBe(false);
    expect(ineligibleActions(agent(['shift_not_compatible']))).toEqual(['scheduleShift']);
    expect(ineligibleActions(agent(['shift_not_compatible', 'mentor_required']))).toEqual(['mentor']);
  });

  it('turns the other reasons into one action each, without repeats', () => {
    expect(ineligibleActions(agent(['assignment_conflict', 'required_permit_missing', 'qualification_not_current',
      'station_scope_missing', 'mobile_account_unavailable', 'approved_absence', 'agent_inactive'])))
      .toEqual(['hrInactive', 'hrScope', 'hrQualification', 'hrAbsence', 'conflict']);
    expect(ineligibleActions(agent(['future_reason']))).toEqual([]);
  });

  it('shows the shift form only for a planned operation at a stand with a terminal', () => {
    const flight = { operation: { status: 'Planned' }, stand: { terminal: { code: 'A' } } };
    expect(isShiftPanelAvailable(flight, { status: 'success' })).toBe(true);
    expect(isShiftPanelAvailable(flight, { status: 'loading' })).toBe(false);
    expect(isShiftPanelAvailable({ ...flight, operation: { status: 'InProgress' } }, { status: 'success' })).toBe(false);
    expect(isShiftPanelAvailable({ ...flight, stand: null }, { status: 'success' })).toBe(false);
  });
});
