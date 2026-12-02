import type { RampAssignedOperationResponse } from '@elevant/api-client';
import type { FlightReportSnapshot } from '../../services/flight-report';
import { operationDisplayStatus, type OperationDisplayStatus } from './presentation';
import { recordedMilestones } from './pushback-recorded';

/** CN-46: the operation's state with the milestones the agent recorded on the device, confirmed or still queued. */
export function deviceDisplayStatus(operation: RampAssignedOperationResponse,
  device: Pick<FlightReportSnapshot, 'items' | 'confirmed'>): OperationDisplayStatus {
  const id = operation.operation.id;
  const confirmed = device.confirmed[id] ?? device.confirmed[id.toLowerCase()];
  return operationDisplayStatus({
    ...operation,
    milestones: recordedMilestones({
      milestones: operation.milestones,
      confirmed: confirmed?.milestones,
      items: device.items,
      operationId: id,
    }),
  });
}
