import { describe, expect, it } from 'vitest';
import { INACTIVE_AGENT_REASON, MISSING_AGENT_REASON, agentName, rampAgentOptions, rampAgentProblem } from './rampAgentOptions';

const profile = (id, firstName, lastName, employeeNumber, isActive = true) => ({ id, firstName, lastName, employeeNumber, isActive });
const profiles = [
  profile('a3', 'Óscar', 'Núñez', 'RA-010'),
  profile('a1', 'Riley', 'Ramp', 'RA-001'),
  profile('a2', 'Ana', 'Ruiz', 'RA-002'),
  profile('a9', 'Inés', 'Baja', 'RA-009', false),
];

describe('rampAgentOptions', () => {
  it('lists the active agents by name, with the employee number as hint and keyword', () => {
    expect(rampAgentOptions(profiles)).toEqual([
      { value: 'a2', label: 'Ana Ruiz', hint: 'RA-002', keywords: ['RA-002'] },
      { value: 'a3', label: 'Óscar Núñez', hint: 'RA-010', keywords: ['RA-010'] },
      { value: 'a1', label: 'Riley Ramp', hint: 'RA-001', keywords: ['RA-001'] },
    ]);
    expect(agentName(profiles[0])).toBe('Óscar Núñez');
    expect(rampAgentOptions(undefined)).toEqual([]);
  });

  it('keeps the agent of a renewed record in the field, as an option that cannot be chosen and says why', () => {
    // An active agent is simply chosen.
    expect(rampAgentOptions(profiles, { id: 'a1', name: 'Riley Ramp' })).toHaveLength(3);
    // An inactive one leads the list with its number.
    const inactive = rampAgentOptions(profiles, { id: 'a9', name: 'Inés Baja' });
    expect(inactive[0]).toEqual({ value: 'a9', label: 'Inés Baja', hint: 'RA-009', keywords: ['RA-009'], disabled: true,
      reason: INACTIVE_AGENT_REASON });
    expect(inactive).toHaveLength(4);
    // One the directory no longer lists keeps the record's name.
    expect(rampAgentOptions(profiles, { id: 'gone', name: 'Pedro Ido' })[0]).toEqual({ value: 'gone', label: 'Pedro Ido',
      disabled: true, reason: MISSING_AGENT_REASON });
  });

  it('names the problem of a chosen agent that cannot be chosen, and nothing otherwise', () => {
    const options = rampAgentOptions(profiles, { id: 'a9', name: 'Inés Baja' });
    expect(rampAgentProblem(options, 'a9')).toBe('Inés Baja ya no está activo en rampa. Elige otro agente.');
    expect(rampAgentProblem(options, 'a1')).toBe('');
    expect(rampAgentProblem(options, '')).toBe('');
  });
});
