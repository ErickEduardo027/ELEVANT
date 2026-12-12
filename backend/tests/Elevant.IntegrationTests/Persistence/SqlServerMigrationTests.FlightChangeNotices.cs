using Elevant.Application.Abstractions.Integration;
using Elevant.Application.Abstractions.Integrations;
using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Integration;
using Elevant.Domain.Entities.Operations;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Persistence;
using Elevant.Persistence;
using Elevant.Persistence.Operations;
using Elevant.Persistence.Realtime;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// CN-47 and CN-54: when the flight feed or the demo clock moves a leg, the agents assigned to its operation hear it on
/// <c>ramp_operations</c> and get one <c>flight_changed</c> notice for the landing and one for the first delay of 15
/// minutes or more; an operation nobody is assigned to tells nobody.
/// </summary>
public sealed partial class SqlServerMigrationTests
{
    [Fact]
    public async Task FlightChangeNotices_TheFeedTellsTheAssignedAgentOfEtaChangesTheFirstDelayAndTheLanding()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var seeded = await SeededFinanceProviderAsync(database, ct);
        await using var provider = new ServiceCollection().AddLogging()
            .AddSingleton<TimeProvider>(TimeProvider.System)
            .AddSingleton<IAirportFlightFeed, DisabledFeed>()
            .AddSingleton(FlightFeedBudget.Default)
            .AddPersistence(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:ElevantDatabase"] = database.ConnectionString,
            }).Build()).BuildServiceProvider();
        await using var scope = provider.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<ElevantDbContext>();
        var sync = scope.ServiceProvider.GetRequiredService<IFlightFeedSyncStore>();
        var occ = scope.ServiceProvider.GetRequiredService<IOccFlightFeedStore>();
        var now = DateTimeOffset.UtcNow;

        var station = Assert.Single(await sync.ListStationsAsync(now, ct), item => item.StationPublicId == SeededPujStation);
        var zone = TimeZoneInfo.FindSystemTimeZoneById(station.TimeZoneId);
        var localNoon = TimeZoneInfo.ConvertTime(now, zone).Date.AddHours(12);
        var arrivalAt = new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(localNoon, DateTimeKind.Unspecified), zone));
        var origin = new FeedAirport("XQA", "XQAA", "Synthetic Origin", "Origin City", "DO", "America/Santo_Domingo", 18.5m, -69.5m);
        var destination = new FeedAirport("XQB", "XQBB", "Synthetic Destination", null, "US", "America/New_York", null, null);
        // A runway time comes with the word that says it happened: one the same read still expects is only the estimate
        // (ProviderRunwayTimes, note of 10 December 2026).
        FeedFlight Leg(FlightDirection direction, string number, DateTimeOffset at, DateTimeOffset? revised = null,
            DateTimeOffset? runway = null) =>
            new(direction, number, new FeedAirline("Demo Airlines", "ZZ", null),
                direction == FlightDirection.Arrival ? origin : destination, at, revised, runway,
                runway is null ? "Expected" : "Arrived", "HI1055", "Boeing 737", "B", "22", false, "IsOperator");
        // ZZ161/ZZ162 gets an agent; ZZ171/ZZ172 is imported and left without one. Both move alike.
        FeedFlight[] Read(int revisedMinutes = 0, DateTimeOffset? runway = null)
        {
            DateTimeOffset? revised = revisedMinutes == 0 ? null : arrivalAt.AddMinutes(revisedMinutes);
            return
            [
                Leg(FlightDirection.Arrival, "ZZ161", arrivalAt, revised, runway),
                Leg(FlightDirection.Departure, "ZZ162", arrivalAt.AddMinutes(90)),
                Leg(FlightDirection.Arrival, "ZZ171", arrivalAt, revised, runway),
                Leg(FlightDirection.Departure, "ZZ172", arrivalAt.AddMinutes(90)),
            ];
        }
        var call = new FlightFeedCall("AeroDataBox", station, localNoon.AddHours(-4), localNoon.AddHours(8),
            ProviderCallTrigger.Scheduled, null, arrivalAt.AddHours(-3));
        async Task Ingest(DateTimeOffset at, FeedFlight[] flights)
        {
            context.ChangeTracker.Clear();
            await sync.RecordAsync(call with { OccurredAt = at },
                new AirportFeedResponse(ProviderCallOutcome.Succeeded, 2, 200, null, flights), ct);
        }
        await Ingest(arrivalAt.AddHours(-3), Read());

        var feed = (await occ.ListAsync(SeededOccAccount, SeededPujStation, DateOnly.FromDateTime(localNoon),
            cancellationToken: ct))!;
        async Task<Guid> Import(string arrival, string departure)
        {
            var imported = await occ.ImportAsync(SeededOccAccount, new OccFlightImportInput(
                feed.Proposals.Single(item => item.FlightNumber == arrival).ProposalId,
                feed.Proposals.Single(item => item.FlightNumber == departure).ProposalId), null, ct);
            Assert.True(imported.Failure is null, imported.Code);
            return imported.TurnaroundId!.Value;
        }
        var assignedFlight = await Import("ZZ161", "ZZ162");
        var unassignedFlight = await Import("ZZ171", "ZZ172");

        long agentAccount;
        (long Id, Guid PublicId, Guid ArrivalLeg) assigned, unassigned;
        await using (var setup = CreateContext(database.ConnectionString))
        {
            async Task<(long, Guid, Guid)> Operation(Guid turnaroundId)
            {
                var row = await (from operation in setup.GroundOperations
                                 join turnaround in setup.Turnarounds on operation.TurnaroundId equals turnaround.Id
                                 join leg in setup.FlightLegs on turnaround.Id equals leg.TurnaroundId
                                 where turnaround.PublicId == turnaroundId && leg.Direction == FlightDirection.Arrival
                                 select new { operation.Id, operation.PublicId, Leg = leg.PublicId }).SingleAsync(ct);
                return (row.Id, row.PublicId, row.Leg);
            }
            assigned = await Operation(assignedFlight);
            unassigned = await Operation(unassignedFlight);
            var agent = await (from item in setup.RampAgents
                               join account in setup.Users on item.PersonId equals account.PersonId
                               where account.PublicId == SeededRampAgentAccount
                               select new { item.Id, AccountId = account.Id }).SingleAsync(ct);
            agentAccount = agent.AccountId;
            setup.OperationAgentAssignments.Add(new OperationAgentAssignment
            {
                PublicId = Guid.CreateVersion7(), GroundOperationId = assigned.Id, RampAgentId = agent.Id,
                AssignmentRole = "primary", AssignedAt = arrivalAt.AddHours(-3), CreatedAt = arrivalAt.AddHours(-3),
                UpdatedAt = arrivalAt.AddHours(-3),
            });
            await setup.SaveChangesAsync(ct);
        }

        async Task<(int AgentChanges, int OtherChanges, int Delayed, int Landed, int Unassigned)> Observed()
        {
            await using var read = CreateContext(database.ConnectionString);
            var changes = (await read.OutboxMessages.AsNoTracking().Where(item => item.EventType == "account.changed.v1")
                    .ToArrayAsync(ct)).Select(AccountChangeOutboxWriter.Decode)
                .Where(item => item.Resource == RampOperationChangeWriter.RampOperationsResource).ToArray();
            var notices = await read.OperationalNotifications.AsNoTracking()
                .Where(item => item.Kind == FlightLegAgentNotices.Kind).ToArrayAsync(ct);
            var delayedSource = FlightLegAgentNotices.SourceId(assigned.ArrivalLeg, "delayed");
            var landedSource = FlightLegAgentNotices.SourceId(assigned.ArrivalLeg, "landed");
            Assert.All(notices.Where(item => item.SourceId == delayedSource || item.SourceId == landedSource),
                item => Assert.Equal((agentAccount, (long?)assigned.Id), (item.RecipientAccountId, item.GroundOperationId)));
            return (changes.Count(item => item.ResourceId == assigned.PublicId && item.RecipientAccountId == agentAccount),
                changes.Count(item => item.ResourceId == unassigned.PublicId),
                notices.Count(item => item.SourceId == delayedSource),
                notices.Count(item => item.SourceId == landedSource),
                notices.Count(item => item.GroundOperationId == unassigned.Id));
        }
        Assert.Equal((0, 0, 0, 0, 0), await Observed());

        // A five-minute estimate is a change for the tablet, not a notice.
        await Ingest(arrivalAt.AddHours(-2), Read(5));
        Assert.Equal((1, 0, 0, 0, 0), await Observed());
        // Twenty minutes late: the first delay of 15 or more is a notice.
        await Ingest(arrivalAt.AddMinutes(-90), Read(20));
        Assert.Equal((2, 0, 1, 0, 0), await Observed());
        // Later and bigger: the tablet re-reads, nobody is notified again.
        await Ingest(arrivalAt.AddMinutes(-60), Read(40));
        Assert.Equal((3, 0, 1, 0, 0), await Observed());
        // The aircraft lands: one notice.
        await Ingest(arrivalAt.AddMinutes(45), Read(40, arrivalAt.AddMinutes(40)));
        Assert.Equal((4, 0, 1, 1, 0), await Observed());
        // The same answer again changes nothing and notifies nobody.
        await Ingest(arrivalAt.AddMinutes(50), Read(40, arrivalAt.AddMinutes(40)));
        Assert.Equal((4, 0, 1, 1, 0), await Observed());
        await using (var check = CreateContext(database.ConnectionString))
            Assert.Equal(arrivalAt.AddMinutes(40), await check.FlightLegs.AsNoTracking()
                .Where(item => item.PublicId == assigned.ArrivalLeg).Select(item => item.ActualAt).SingleAsync(ct));
    }

    [Fact]
    public async Task FlightChangeNotices_JitterUnderFifteenMinutesNeverNotifies()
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

        // The helper alone: an estimate that swings under the threshold and back announces each move, never a notice.
        foreach (var minutes in new[] { 5, 14, 3, 14 })
        {
            await using var context = CreateContext(demo.Connection);
            var leg = await context.FlightLegs.SingleAsync(item => item.Id == turnaround.Arrival.Id, ct);
            var notices = new FlightLegAgentNotices();
            notices.Record(leg);
            leg.EstimatedAt = leg.ScheduledAt.AddMinutes(minutes);
            await notices.FlushAsync(context, demo.Now, ct);
            await context.SaveChangesAsync(ct);
        }
        await using (var read = CreateContext(demo.Connection))
        {
            Assert.False(await read.OperationalNotifications.AsNoTracking()
                .AnyAsync(item => item.Kind == FlightLegAgentNotices.Kind && item.GroundOperationId == turnaround.Operation.Id, ct));
            var changes = (await read.OutboxMessages.AsNoTracking().Where(item => item.EventType == "account.changed.v1")
                    .ToArrayAsync(ct)).Select(AccountChangeOutboxWriter.Decode)
                .Count(item => item.Resource == RampOperationChangeWriter.RampOperationsResource &&
                    item.ResourceId == turnaround.Operation.PublicId);
            Assert.Equal(4, changes);
        }
    }

    /// <summary>
    /// The demo clock is a provider too: the touchdown it stamps on an imported, assigned flight reaches the agent once,
    /// and «Terminar demo» bringing the departure forward is a change for the tablet.
    /// </summary>
    [Fact]
    public async Task FlightChangeNotices_TheDemoClockTellsTheAssignedAgentOfTheLandingOnce()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var demo = await DemoFlightsAsync(database, ct);
        var flight = await demo.Triggered(minutes: 8);
        var turnaroundId = await demo.Imported(flight);
        // An imported flight nobody is assigned to tells nobody.
        var other = await demo.Triggered(minutes: 8);
        var otherTurnaroundId = await demo.Imported(other);
        await demo.AssignAgent(turnaroundId);
        var turnaround = await demo.Turnaround(turnaroundId);
        var otherTurnaround = await demo.Turnaround(otherTurnaroundId);
        long agentAccount;
        await using (var setup = CreateContext(demo.Connection))
            agentAccount = await setup.Users.Where(item => item.PublicId == SeededRampAgentAccount).Select(item => item.Id)
                .SingleAsync(ct);

        async Task<(int Changes, int Landed, int Other)> Observed()
        {
            await using var read = CreateContext(demo.Connection);
            var changes = (await read.OutboxMessages.AsNoTracking().Where(item => item.EventType == "account.changed.v1")
                    .ToArrayAsync(ct)).Select(AccountChangeOutboxWriter.Decode)
                .Where(item => item.Resource == RampOperationChangeWriter.RampOperationsResource).ToArray();
            var landed = FlightLegAgentNotices.SourceId(turnaround.Arrival.PublicId, "landed");
            var notices = await read.OperationalNotifications.AsNoTracking()
                .Where(item => item.Kind == FlightLegAgentNotices.Kind).ToArrayAsync(ct);
            return (changes.Count(item => item.ResourceId == turnaround.Operation.PublicId && item.RecipientAccountId == agentAccount),
                notices.Count(item => item.SourceId == landed && item.RecipientAccountId == agentAccount),
                changes.Count(item => item.ResourceId == otherTurnaround.Operation.PublicId) +
                notices.Count(item => item.GroundOperationId == otherTurnaround.Operation.Id));
        }
        Assert.Equal((0, 0, 0), await Observed());

        demo.Clock.Now = flight.TouchdownAt.AddSeconds(5);
        Assert.True(await demo.Tick() >= 1);
        Assert.Equal(flight.TouchdownAt, (await demo.Turnaround(turnaroundId)).Arrival.ActualAt);
        Assert.Equal((1, 1, 0), await Observed());

        // The next tick has nothing new to say.
        demo.Clock.Now += TimeSpan.FromSeconds(5);
        await demo.Tick();
        Assert.Equal((1, 1, 0), await Observed());

        // «Terminar demo» brings the departure forward: the tablet re-reads, no notice.
        demo.Clock.Now = flight.OnBlockAt.AddMinutes(1);
        Assert.Null((await demo.End(flight.Id, "Finish")).Failure);
        var after = await Observed();
        Assert.Equal((2, 1), (after.Changes, after.Landed));
    }
}
