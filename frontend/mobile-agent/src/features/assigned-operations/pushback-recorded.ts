import type { FlightReportOutboxItem } from '../../synchronization/flight-report-outbox';

/** The flight report's last milestone (ADR-0031): the aircraft leaves the stand. */
export const PUSHBACK_MILESTONE = 'PUSHBACK';

/**
 * CN-24: what the Service Order's signature and the close say while the push-back is not recorded. Only a warning: the
 * Order signs as before, and recording the push-back afterwards makes its signatures stale (it sets the departure time).
 */
export const PUSHBACK_BEFORE_SIGNING =
  'Registra el push-back antes de firmar: al registrarlo cambia la hora de salida y habrá que firmar de nuevo.';

type RecordedMilestonesInput = Readonly<{
  milestones?: readonly Readonly<{ code: string }>[] | null;
  confirmed?: readonly Readonly<{ code: string }>[] | null;
  items: readonly FlightReportOutboxItem[];
  operationId: string;
}>;

/**
 * The operation's milestones as the agent recorded them: the ones on ELEVANT's last read, the ones in the last answer
 * the device kept, and the ones still waiting in the device's queue (CN-24, CN-46). One per code; a milestone ELEVANT
 * refused is not recorded.
 */
export function recordedMilestones(input: RecordedMilestonesInput): readonly Readonly<{ code: string }>[] {
  const codes = new Set<string>();
  for (const item of input.milestones ?? []) codes.add(item.code);
  for (const item of input.confirmed ?? []) codes.add(item.code);
  const id = input.operationId.toLowerCase();
  for (const item of input.items) {
    if (item.state === 'pending' && item.command.kind === 'milestone' && item.command.operationId.toLowerCase() === id) {
      codes.add(item.command.code);
    }
  }
  return [...codes].map(code => ({ code }));
}

/**
 * Whether the operation's push-back is recorded: confirmed by ELEVANT (on the operation or in the last answer the
 * device kept) or waiting in the device's queue. A push-back ELEVANT refused is not recorded.
 */
export function isPushbackRecorded(input: RecordedMilestonesInput) {
  return recordedMilestones(input).some(item => item.code === PUSHBACK_MILESTONE);
}

type TimedMilestone = Readonly<{ code: string; actualAt: string }>;

/**
 * CN-68: the operation's milestones with their times: ELEVANT's last read, then the last answer the device kept (a
 * milestone that left the queue before the next read, CN-24/CN-46), then the ones still waiting in the device's queue
 * (at the time the agent recorded them). So the board moves the moment the agent records the push-back, with or without
 * signal, and does not fall back while ELEVANT's confirmation waits for the next read. The first source that has a code
 * wins; a milestone ELEVANT refused is left out.
 */
export function boardMilestones(
  milestones: readonly TimedMilestone[] | null | undefined,
  items: readonly FlightReportOutboxItem[],
  operationId: string,
  confirmed?: readonly TimedMilestone[] | null,
): TimedMilestone[] {
  const known = [...(milestones ?? [])];
  const codes = new Set(known.map(item => item.code));
  for (const item of confirmed ?? []) {
    if (codes.has(item.code) || !item.actualAt) continue;
    codes.add(item.code);
    known.push({ code: item.code, actualAt: item.actualAt });
  }
  const id = operationId.toLowerCase();
  for (const item of items) {
    const command = item.command;
    if (item.state !== 'pending' || command.kind !== 'milestone' || command.operationId.toLowerCase() !== id) continue;
    if (codes.has(command.code)) continue;
    codes.add(command.code);
    known.push({ code: command.code, actualAt: command.occurredAt });
  }
  return known;
}
