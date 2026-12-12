using Elevant.Application.Abstractions.Integrations;
using Elevant.Application.Operations.MapFlights;
using Elevant.Domain.Enumerations;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// 12 December 2026 (CM425 and UA2122 drawn on one point of PUJ): every open proposal of the map comes with the stand the
/// import form preselects (CN-28) and with the station's terminal the provider announced, whoever reads the map; two
/// flights whose windows overlap never share a stand, a departure leaves from its arrival's, and an imported flight keeps
/// its own stand without a suggestion. Every answer of the feed here is synthetic.
/// </summary>
public sealed partial class SqlServerMigrationTests
{
    [Fact]
    public async Task MapSuggestedStandsAreTheImportFormsOnePerFlightWithTheAnnouncedTerminal()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var demo = await DemoFlightsAsync(database, ct);
        var now = demo.Now;

        // OCC typed a flight onto B01 from 35 to 125 minutes from now.
        var manual = await PlanManualFlightAsync(demo.Provider, demo.Airline, demo.Stands["B01"], demo.Day, "ZZ911",
            now.AddMinutes(35), now.AddMinutes(125), ct);
        Assert.True(manual.IsSuccess, manual.Code);

        // Two arrivals of terminal B without a gate whose windows overlap (as CM425 and UA2122), the second with its
        // departure; and one of a terminal the station does not have.
        static FeedFlight AtTerminal(FeedFlight leg, string? terminal) => leg with { Terminal = terminal, Gate = null };
        await MapFeedAsync(demo, ct,
            AtTerminal(MapLeg(FlightDirection.Arrival, "ZZ425", now.AddMinutes(30), "HI4251", "Unknown"), "B"),
            AtTerminal(MapLeg(FlightDirection.Arrival, "ZZ212", now.AddMinutes(21), "HI2122",
                revisedAt: now.AddMinutes(35)), "Terminal B"),
            AtTerminal(MapLeg(FlightDirection.Departure, "ZZ213", now.AddMinutes(150), "HI2122"), "B"),
            AtTerminal(MapLeg(FlightDirection.Arrival, "ZZ999", now.AddMinutes(60), "HI9991"), "Z"));

        // The import form: the first window takes B02 (B01 is held), the second, until its departure, B03.
        var feed = await demo.Feed();
        Assert.Equal((demo.Stands["B02"], (Guid?)demo.Stands["B03"], (Guid?)null),
            (feed.Single(item => item.FlightNumber == "ZZ425").SuggestedStandId,
                feed.Single(item => item.FlightNumber == "ZZ212").SuggestedStandId,
                feed.Single(item => item.FlightNumber == "ZZ999").SuggestedStandId));

        // The map says the same, on the departure too, with the terminal written as the station writes it. The store
        // reads no account: every reader of the station's map gets it, whether or not it can import.
        var map = await MapAsync(demo, ct);
        (string? Suggested, string? Terminal, OccMapStandData? Stand, bool Imported) Of(OccMapFlightsData read, string number)
        {
            var row = MapFlight(read, number);
            return (row.SuggestedStandCode, row.TerminalCode, row.Stand, row.Imported);
        }
        Assert.Equal(("B02", "B", null, false), Of(map, "ZZ425"));
        Assert.Equal(("B03", "B", null, false), Of(map, "ZZ212"));
        Assert.Equal(("B03", "B", null, false), Of(map, "ZZ213"));
        Assert.Equal((null, null, null, false), Of(map, "ZZ999"));
        // The flight OCC planned has its stand and nothing suggested.
        Assert.Equal((null, null, new OccMapStandData(demo.Stands["B01"], "B01", "B"), true), Of(map, "ZZ911"));
        // The same data, the same answer.
        Assert.Equal(map.Flights, (await MapAsync(demo, ct)).Flights, MapRowComparer.Instance);
        // The window does not decide: a map of the next hour only says the same of the flights it lists.
        var narrow = await MapAsync(demo, ct, hoursBack: 0, hoursAhead: 1);
        Assert.Equal(("B02", "B"), (MapFlight(narrow, "ZZ425").SuggestedStandCode, MapFlight(narrow, "ZZ425").TerminalCode));
        Assert.Equal("B03", MapFlight(narrow, "ZZ212").SuggestedStandCode);

        // OCC imports the pair onto B03: its legs carry their stand and no suggestion nor terminal; the other keeps B02.
        var imported = await demo.Import(new DemoPair(Proposal(feed, "ZZ212").Arrival, Proposal(feed, "ZZ212").Departure),
            demo.Stands["B03"]);
        Assert.True(imported.Failure is null, imported.Code);
        var after = await MapAsync(demo, ct);
        var b03 = new OccMapStandData(demo.Stands["B03"], "B03", "B");
        Assert.Equal((null, null, b03, true), Of(after, "ZZ212"));
        Assert.Equal((null, null, b03, true), Of(after, "ZZ213"));
        Assert.Equal(("B02", "B", null, false), Of(after, "ZZ425"));
    }

    /// <summary>Two reads of the map rows compared field by field, their milestones by value.</summary>
    private sealed class MapRowComparer : IEqualityComparer<OccMapFlightData>
    {
        public static MapRowComparer Instance { get; } = new();

        public bool Equals(OccMapFlightData? x, OccMapFlightData? y) =>
            x is not null && y is not null && x.Milestones.SequenceEqual(y.Milestones) &&
            x with { Milestones = y.Milestones } == y;

        public int GetHashCode(OccMapFlightData obj) => obj.FlightKey.GetHashCode(StringComparison.Ordinal);
    }
}
