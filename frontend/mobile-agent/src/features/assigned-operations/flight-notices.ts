import type { OperationalNotificationResponse } from '@elevant/api-client';
import * as Crypto from 'expo-crypto';
import { formatStationTime } from '../../utils/date-format';

/**
 * CN-69: ELEVANT leaves one `flight_changed` notice when the arrival lands and one when a leg runs late, and a few more
 * when OCC moves the stand or the times. The notice says nothing else and must not gain keys (ADR-0039), but its source
 * is derived from the leg and the event (`FlightLegAgentNotices.SourceId`), so the tablet recognises the landing by
 * deriving the same source from the arrival it keeps on the device, and reads the stand and the ATA from that copy.
 */
export type LandedFlightNotice = Readonly<{ standCode?: string | null; actualAt?: string | null; timeZone?: string | null }>;

type CachedOperation = Readonly<{
  operation: Readonly<{ id: string }>;
  turnaround?: Readonly<{
    station?: Readonly<{ ianaTimeZone?: string | null }> | null;
    stand?: Readonly<{ code: string }> | null;
    arrival?: Readonly<{ id: string; actualAt?: string | null }> | null;
  }> | null;
}>;

/**
 * The bytes ELEVANT hashes, `flight-leg:{leg}:{event}`, turned into the notice's source the way .NET builds a Guid from
 * the first 16 bytes of the SHA-256 (version and variant bits set; the first three groups little-endian).
 */
export function flightNoticeSourceIdFromDigest(sha256Hex: string): string {
  const bytes = Array.from({ length: 16 }, (_, index) => Number.parseInt(sha256Hex.slice(index * 2, index * 2 + 2), 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = (indexes: readonly number[]) => indexes.map(index => bytes[index].toString(16).padStart(2, '0')).join('');
  return [hex([3, 2, 1, 0]), hex([5, 4]), hex([7, 6]), hex([8, 9]), hex([10, 11, 12, 13, 14, 15])].join('-');
}

export async function flightNoticeSourceId(legId: string, flightEvent: 'landed' | 'delayed'): Promise<string> {
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,
    `flight-leg:${legId.toLowerCase()}:${flightEvent}`);
  return flightNoticeSourceIdFromDigest(digest);
}

/** The `flight_changed` notices that announce the landing of an arrival kept on the device, by notice id. */
export async function landedFlightNotices(
  notifications: readonly OperationalNotificationResponse[],
  operations: readonly CachedOperation[],
): Promise<ReadonlyMap<string, LandedFlightNotice>> {
  const result = new Map<string, LandedFlightNotice>();
  const flightChanges = notifications.filter(item => item.kind === 'flight_changed');
  if (flightChanges.length === 0) return result;
  const landedSources = new Map<string, LandedFlightNotice>();
  for (const item of operations) {
    const arrival = item.turnaround?.arrival;
    if (!arrival?.id) continue;
    try {
      landedSources.set(`${item.operation.id}|${await flightNoticeSourceId(arrival.id, 'landed')}`, {
        standCode: item.turnaround?.stand?.code ?? null,
        actualAt: arrival.actualAt ?? null,
        timeZone: item.turnaround?.station?.ianaTimeZone ?? null,
      });
    } catch {
      // Without a digest the notice keeps its general title.
    }
  }
  for (const item of flightChanges) {
    const landed = landedSources.get(`${item.operationId}|${item.sourceId.toLowerCase()}`);
    if (landed) result.set(item.id, landed);
  }
  return result;
}

/** «A11 · ATA 16:23»: what the device knows of the landing; empty when it knows neither. */
export function landedFlightDetail(landed: LandedFlightNotice): string {
  return [landed.standCode, landed.actualAt ? `ATA ${formatStationTime(landed.actualAt, landed.timeZone)}` : null]
    .filter(Boolean).join(' · ');
}
