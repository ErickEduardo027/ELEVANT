using System.Security.Cryptography;
using System.Text;
using Elevant.Domain.Entities.Operations;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Elevant.Persistence.Operations;

/// <summary>
/// What the assigned agents learn when the flight feed or the demo-flight clock moves a leg's times (CN-47, CN-54,
/// ADR-0029). The writer records each tracked leg before it changes its estimated or actual time; the flush, before the
/// save, announces <c>ramp_operations</c> to the agents of every operation with an open assignment whose leg moved, and
/// leaves them a <c>flight_changed</c> notice, while they still work the operation, when the arrival lands and when the
/// leg runs 15 minutes or more late. Each notice has a source derived from the leg, so each agent gets at most one per
/// leg and event, however often the leg moves.
/// </summary>
internal sealed class FlightLegAgentNotices
{
    /// <summary>The kind the installed tablet already shows for a flight that moved.</summary>
    public const string Kind = "flight_changed";

    /// <summary>A leg this late against its schedule is worth one notice.</summary>
    public static readonly TimeSpan DelayThreshold = TimeSpan.FromMinutes(15);

    private readonly Dictionary<long, (FlightLeg Leg, DateTimeOffset? EstimatedAt, DateTimeOffset? ActualAt)> legs = [];

    /// <summary>Call before the leg's times are overwritten; the first call per leg keeps its original times.</summary>
    public void Record(FlightLeg leg)
    {
        ArgumentNullException.ThrowIfNull(leg);
        legs.TryAdd(leg.Id, (leg, leg.EstimatedAt, leg.ActualAt));
    }

    /// <summary>Announces and notifies what changed since <see cref="Record"/>. The caller saves.</summary>
    public async Task FlushAsync(ElevantDbContext context, DateTimeOffset occurredAt, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(context);
        var moved = legs.Values
            .Where(item => item.Leg.EstimatedAt != item.EstimatedAt || item.Leg.ActualAt != item.ActualAt)
            .ToArray();
        legs.Clear();
        if (moved.Length == 0) return;

        var turnaroundIds = moved.Select(item => item.Leg.TurnaroundId).Distinct().ToArray();
        var operations = await (from operation in context.GroundOperations.AsNoTracking()
                                join turnaround in context.Turnarounds.AsNoTracking() on operation.TurnaroundId equals turnaround.Id
                                where turnaroundIds.Contains(operation.TurnaroundId) &&
                                      context.OperationAgentAssignments.Any(assignment =>
                                          assignment.GroundOperationId == operation.Id && assignment.ReleasedAt == null)
                                select new
                                {
                                    operation.Id, operation.PublicId, operation.TurnaroundId, turnaround.StationId,
                                    operation.CurrentStatus,
                                })
            .ToArrayAsync(cancellationToken);
        foreach (var operation in operations)
        {
            var agents = await OperationalNotificationWriter.AssignedAgentRecipientsAsync(context, operation.StationId,
                operation.Id, occurredAt, null, cancellationToken);
            if (agents.Length == 0) continue;
            RampOperationChangeWriter.AnnounceToAgents(context, agents, operation.StationId, operation.PublicId, occurredAt);
            // The tablet still lists a handed-off or approved operation, so it re-reads; but the agent no longer works it,
            // and «Cambió tu vuelo» would ask for something they can no longer do.
            if (!StillWorked(operation.CurrentStatus)) continue;
            foreach (var (leg, _, actualAt) in moved.Where(item => item.Leg.TurnaroundId == operation.TurnaroundId))
            {
                if (leg.Direction == FlightDirection.Arrival && actualAt is null && leg.ActualAt is not null)
                    await NotifyOnceAsync(context, agents, operation.StationId, operation.Id, SourceId(leg.PublicId, "landed"),
                        occurredAt, cancellationToken);
                // One delay notice per leg and agent: its source dedupes it, so an agent assigned after the leg already
                // ran late still hears it the next time the leg moves. A leg that already landed or took off says so with
                // its actual time.
                if (leg.ActualAt is null && IsDelayed(leg.ScheduledAt, leg.EstimatedAt))
                    await NotifyOnceAsync(context, agents, operation.StationId, operation.Id, SourceId(leg.PublicId, "delayed"),
                        occurredAt, cancellationToken);
            }
        }
    }

    /// <summary>The notice's source: stable per leg and event, so the unique (recipient, kind, source) never collides.</summary>
    public static Guid SourceId(Guid legPublicId, string flightEvent)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes($"flight-leg:{legPublicId:D}:{flightEvent}"));
        Span<byte> guid = stackalloc byte[16];
        bytes.AsSpan(0, 16).CopyTo(guid);
        guid[6] = (byte)((guid[6] & 0x0F) | 0x80);
        guid[8] = (byte)((guid[8] & 0x3F) | 0x80);
        return new Guid(guid);
    }

    /// <summary>Statuses in which the agent still works the operation on the ramp.</summary>
    private static bool StillWorked(GroundOperationStatus status) => status is GroundOperationStatus.Planned or
        GroundOperationStatus.Assigned or GroundOperationStatus.InProgress or GroundOperationStatus.Returned;

    private static bool IsDelayed(DateTimeOffset scheduledAt, DateTimeOffset? estimatedAt) =>
        estimatedAt is { } estimate && estimate - scheduledAt >= DelayThreshold;

    /// <summary>
    /// Checks before it inserts: the demo worker only survives concurrency conflicts, so the unique index must never
    /// throw.
    /// </summary>
    private static async Task NotifyOnceAsync(ElevantDbContext context, long[] agents, long stationId, long operationId,
        Guid sourceId, DateTimeOffset occurredAt, CancellationToken cancellationToken)
    {
        var notified = await context.OperationalNotifications.AsNoTracking()
            .Where(notice => notice.Kind == Kind && notice.SourceId == sourceId && agents.Contains(notice.RecipientAccountId))
            .Select(notice => notice.RecipientAccountId)
            .ToArrayAsync(cancellationToken);
        var pending = context.OperationalNotifications.Local
            .Where(notice => notice.Kind == Kind && notice.SourceId == sourceId)
            .Select(notice => notice.RecipientAccountId);
        var recipients = agents.Except(notified).Except(pending).ToArray();
        if (recipients.Length == 0) return;
        OperationalNotificationWriter.AddForRecipients(context, recipients, stationId, operationId, sourceId, Kind,
            occurredAt);
    }
}
