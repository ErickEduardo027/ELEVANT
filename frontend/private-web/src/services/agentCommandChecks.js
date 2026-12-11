import { normalizedTurnaroundReason } from '@elevant/api-client';

/**
 * What the shared client refuses of a command on an operation's agent, checked before sending it (10 de diciembre de
 * 2026). The client refuses a body with a TypeError and fetch rejects with another one when no answer comes; once the
 * body passed these checks, the TypeError of the call is always the lost answer.
 *
 * The client does not export its own checks of these two commands (`validatedHandoverCommand` and `validatedUuid` in
 * packages/api-client/src/client.ts), so the same rules are written here: the ids are canonical UUIDs and the reason is
 * the one of every turnaround change, 5 to 500 characters (normalizedTurnaroundReason).
 */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_ID = '00000000-0000-0000-0000-000000000000';
const isId = value => typeof value === 'string' && ID.test(value) && value !== EMPTY_ID;

/** `expected_version_required` when the release names no assignment (a key needs the one on screen), or null. */
export function agentReleaseRefusal({ expectedAssignmentId = null, idempotencyKey = null } = {}) {
  const invalid = expectedAssignmentId === null ? idempotencyKey !== null : !isId(expectedAssignmentId);
  return invalid ? 'expected_version_required' : null;
}

/** `invalid_handover` when the handover lacks its agent, the assignment on screen or a valid reason, or null. */
export function agentHandoverRefusal(command) {
  if (!isId(command?.agentId) || !isId(command.expectedAssignmentId)) return 'invalid_handover';
  try { normalizedTurnaroundReason(command.reason); } catch { return 'invalid_handover'; }
  return null;
}
