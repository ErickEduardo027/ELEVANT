using Elevant.Application.Abstractions.Operations;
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

    /// <summary>
    /// Review of the 12 December 2026 note: the map and the import form read one batch. A charter arrival and a contracted
    /// one of the same terminal whose windows overlap get the same stands in the form's two views as on the map, never the
    /// same one; and an arrival that landed with no departure after it still holds its stand past its first hour, while the
    /// map draws it parked there, so the arrivals after it are not suggested that stand.
    /// </summary>
    [Fact]
    public async Task MapSuggestedStandsOneBatchWithTheFormAcrossViewsAndLandedArrivalsKeepTheirStand()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var demo = await DemoFlightsAsync(database, ct);
        await using (var setup = CreateContext(database.ConnectionString))
            await CharterAirlineAsync(setup, "C9", "CQZ", "Charter Air", ct);
        var now = demo.Now;

        static FeedFlight AtTerminalB(FeedFlight leg) => leg with { Terminal = "B", Gate = null };
        await MapFeedAsync(demo, ct,
            // Landed 92 minutes ago (the provider says so), with no departure: its first hour ended half an hour ago.
            AtTerminalB(MapLeg(FlightDirection.Arrival, "ZZ430", now.AddMinutes(-90), "HI4301", "Arrived",
                runwayAt: now.AddMinutes(-92))),
            // A charter arrival and a contracted one whose windows overlap.
            AtTerminalB(MapLeg(FlightDirection.Arrival, "C9425", now.AddMinutes(30), "HI4251", airline: "Charter Air",
                iata: "C9")),
            AtTerminalB(MapLeg(FlightDirection.Arrival, "ZZ426", now.AddMinutes(40), "HI4261")));

        var contracted = await demo.Feed();
        var charter = await demo.Feed(OccFlightFeedView.Charter);
        var form = new Dictionary<string, Guid?>
        {
            ["ZZ430"] = contracted.SingleOrDefault(item => item.FlightNumber == "ZZ430")?.SuggestedStandId,
            ["C9425"] = charter.Single(item => item.FlightNumber == "C9425").SuggestedStandId,
            ["ZZ426"] = contracted.Single(item => item.FlightNumber == "ZZ426").SuggestedStandId,
        };
        var map = await MapAsync(demo, ct);
        // Terminal B has three stands (PlanningFixtureAsync adds B03).
        string[] terminalB = ["B01", "B02", "B03"];
        var codes = terminalB.ToDictionary(code => demo.Stands[code], code => code);
        string[] numbers = ["ZZ430", "C9425", "ZZ426"];
        var suggested = numbers.Select(number => MapFlight(map, number).SuggestedStandCode).ToArray();

        // Three stands, one per flight: the landed arrival still holds its own.
        Assert.All(suggested, Assert.NotNull);
        Assert.Equal(3, suggested.Distinct().Count());
        // The form preselects those same stands, in whichever view lists each flight (ZZ430 is listed on its own day).
        foreach (var (number, index) in numbers.Select((number, index) => (number, index)))
            if (form[number] is { } stand)
                Assert.Equal(suggested[index], codes[stand]);
        Assert.NotNull(form["C9425"]);
        Assert.NotNull(form["ZZ426"]);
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
