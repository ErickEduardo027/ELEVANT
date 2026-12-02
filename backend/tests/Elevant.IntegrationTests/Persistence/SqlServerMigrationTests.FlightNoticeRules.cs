using Elevant.Domain.Entities.Operations;
using Elevant.Domain.Enumerations;
using Elevant.Persistence.Operations;
using Elevant.Persistence.Realtime;
using Microsoft.EntityFrameworkCore;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// CN-47 and CN-54, the edges of <see cref="FlightLegAgentNotices"/>: an agent assigned after the flight already ran late
/// still hears the delay once; a leg that crosses the threshold (or lands) again never collides with the unique
/// (recipient, kind, source) index; an operation the agent already handed off or OCC approved is re-read, not notified.
/// </summary>
public sealed partial class SqlServerMigrationTests
{
    [Fact]
    public async Task FlightNoticeRules_AnAgentAssignedToALateFlightHearsTheDelayOnceHoweverOftenTheLegMoves()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var demo = await DemoFlightsAsync(database, ct);
        var flight = await demo.Triggered(minutes: 20);
        var turnaroundId = await demo.Imported(flight);
        var turnaround = await demo.Turnaround(turnaroundId);

        // The flight runs 20 minutes late while nobody is assigned: nobody hears it.
        await FlightNoticeRulesMoveAsync(demo, turnaround.Arrival.Id, leg => leg.EstimatedAt = leg.ScheduledAt.AddMinutes(20), ct);
        Assert.Equal((0, 0, 0), await FlightNoticeRulesObservedAsync(demo, turnaround, ct));

        // OCC assigns the agent; the next move, still late, is the agent's first delay notice.
        await demo.AssignAgent(turnaroundId);
        await FlightNoticeRulesMoveAsync(demo, turnaround.Arrival.Id, leg => leg.EstimatedAt = leg.ScheduledAt.AddMinutes(25), ct);
        Assert.Equal((1, 1, 0), await FlightNoticeRulesObservedAsync(demo, turnaround, ct));

        // Back under the threshold and over it again: the notice already exists, and nothing collides.
        await FlightNoticeRulesMoveAsync(demo, turnaround.Arrival.Id, leg => leg.EstimatedAt = leg.ScheduledAt.AddMinutes(10), ct);
        await FlightNoticeRulesMoveAsync(demo, turnaround.Arrival.Id, leg => leg.EstimatedAt = leg.ScheduledAt.AddMinutes(20), ct);
        Assert.Equal((3, 1, 0), await FlightNoticeRulesObservedAsync(demo, turnaround, ct));

        // The provider stamps the landing, retracts it and stamps it again: one landing notice.
        var touchdown = turnaround.Arrival.ScheduledAt.AddMinutes(22);
        await FlightNoticeRulesMoveAsync(demo, turnaround.Arrival.Id, leg => leg.ActualAt = touchdown, ct);
        await FlightNoticeRulesMoveAsync(demo, turnaround.Arrival.Id, leg => leg.ActualAt = null, ct);
        await FlightNoticeRulesMoveAsync(demo, turnaround.Arrival.Id, leg => leg.ActualAt = touchdown, ct);
        Assert.Equal((6, 1, 1), await FlightNoticeRulesObservedAsync(demo, turnaround, ct));
    }

    [Fact]
    public async Task FlightNoticeRules_AHandedOffOrApprovedOperationIsReReadButNeverNotified()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var demo = await DemoFlightsAsync(database, ct);
        var flight = await demo.Triggered(minutes: 20);
        var turnaroundId = await demo.Imported(flight);
        await demo.AssignAgent(turnaroundId);
        var turnaround = await demo.Turnaround(turnaroundId);

        // Submission and approval keep the assignment of record open; the agent no longer works the operation.
        foreach (var status in new[] { GroundOperationStatus.PendingReview, GroundOperationStatus.Approved })
        {
            await using (var context = CreateContext(demo.Connection))
            {
                var operation = await context.GroundOperations.SingleAsync(item => item.Id == turnaround.Operation.Id, ct);
                operation.CurrentStatus = status;
                await context.SaveChangesAsync(ct);
            }
            await FlightNoticeRulesMoveAsync(demo, turnaround.Departure.Id,
                leg => leg.EstimatedAt = (leg.EstimatedAt ?? leg.ScheduledAt).AddMinutes(20), ct);
        }
        await FlightNoticeRulesMoveAsync(demo, turnaround.Arrival.Id, leg => leg.ActualAt = leg.ScheduledAt, ct);

        Assert.Equal((3, 0, 0), await FlightNoticeRulesObservedAsync(demo, turnaround, ct));
        await using var read = CreateContext(demo.Connection);
        Assert.False(await read.OperationalNotifications.AsNoTracking()
            .AnyAsync(item => item.Kind == FlightLegAgentNotices.Kind && item.GroundOperationId == turnaround.Operation.Id, ct));
    }

    /// <summary>One provider write on a leg, as the feed and the demo clock make it: record, change, flush, save.</summary>
    private static async Task FlightNoticeRulesMoveAsync(DemoFlights demo, long legId, Action<FlightLeg> change,
        CancellationToken ct)
    {
        await using var context = CreateContext(demo.Connection);
        var leg = await context.FlightLegs.SingleAsync(item => item.Id == legId, ct);
        var notices = new FlightLegAgentNotices();
        notices.Record(leg);
        change(leg);
        await notices.FlushAsync(context, demo.Now, ct);
        await context.SaveChangesAsync(ct);
    }

    /// <summary>The agent's <c>ramp_operations</c> announcements, delay notices and landing notices for the operation.</summary>
    private static async Task<(int Changes, int Delayed, int Landed)> FlightNoticeRulesObservedAsync(DemoFlights demo,
        DemoTurnaround turnaround, CancellationToken ct)
    {
        await using var read = CreateContext(demo.Connection);
        var agentAccount = await read.Users.Where(item => item.PublicId == SeededRampAgentAccount).Select(item => item.Id)
            .SingleAsync(ct);
        var changes = (await read.OutboxMessages.AsNoTracking().Where(item => item.EventType == "account.changed.v1")
                .ToArrayAsync(ct)).Select(AccountChangeOutboxWriter.Decode)
            .Count(item => item.Resource == RampOperationChangeWriter.RampOperationsResource &&
                item.ResourceId == turnaround.Operation.PublicId && item.RecipientAccountId == agentAccount);
        var notices = await read.OperationalNotifications.AsNoTracking()
            .Where(item => item.Kind == FlightLegAgentNotices.Kind && item.RecipientAccountId == agentAccount)
            .Select(item => item.SourceId).ToArrayAsync(ct);
        var delayed = new[]
        {
            FlightLegAgentNotices.SourceId(turnaround.Arrival.PublicId, "delayed"),
            FlightLegAgentNotices.SourceId(turnaround.Departure.PublicId, "delayed"),
        };
        return (changes, notices.Count(delayed.Contains),
            notices.Count(item => item == FlightLegAgentNotices.SourceId(turnaround.Arrival.PublicId, "landed")));
    }
}
