import type { OperationalNotificationResponse } from '@elevant/api-client';

/**
 * CN-56: the notice carries no reason (ADR-0039: the response gains no keys), so the reason comes from the operations
 * kept on the device. It shows only on the newest «devolvió» notice of each operation, and only while that operation is
 * still Returned there; any other «devolvió» notice asks to open the operation.
 */
export function returnReasonsByNotification(
  notifications: readonly OperationalNotificationResponse[],
  operations: readonly Readonly<{ operation: Readonly<{ id: string; status: string }>; review?: Readonly<{ status: string; returnReason?: string | null }> | null }>[],
): ReadonlyMap<string, string> {
  const reasons = new Map<string, string>();
  for (const item of operations) {
    const reason = item.review?.returnReason;
    if (item.operation.status === 'Returned' && item.review?.status === 'Returned' && reason) reasons.set(item.operation.id, reason);
  }
  const newest = new Map<string, OperationalNotificationResponse>();
  for (const item of notifications) {
    if (item.kind !== 'operation_returned') continue;
    const current = newest.get(item.operationId);
    if (!current || Date.parse(item.occurredAt) > Date.parse(current.occurredAt)) newest.set(item.operationId, item);
  }
  const result = new Map<string, string>();
  for (const [operationId, item] of newest) {
    const reason = reasons.get(operationId);
    if (reason) result.set(item.id, reason);
  }
  return result;
}
