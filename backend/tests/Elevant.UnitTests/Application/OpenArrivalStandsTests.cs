using Elevant.Application.Operations;
using Elevant.Domain.Enumerations;

namespace Elevant.UnitTests.Application;

/// <summary>
/// 12 December 2026 (CM425 and UA2122 drawn on one point of PUJ): the open flights of the feed get the stand the import
/// form preselects (CN-28) in one batch, which the map's flights read too. Every flight number and code here is invented.
/// </summary>
public sealed class OpenArrivalStandsTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 12, 15, 0, 0, TimeSpan.Zero);

    [Fact]
    public void TwoOverlappingArrivalsOfOneTerminalNeverShareAStand()
    {
        var b1 = Stand(1, "B1", "B");
        var b2 = Stand(2, "B2", "B");
        StandOption[] stands = [b2, b1, Stand(3, "A1", "A")];
        // Both announce terminal B and no gate; their windows overlap from 15:30 to 16:30.
        OpenFeedFlight[] flights =
        [
            Arrival(10, "B", Now.AddMinutes(30)),
            Arrival(11, "B", Now.AddMinutes(21), revised: Now.AddMinutes(35)),
        ];

        var suggested = OpenArrivalStands.Suggest(stands, [], [], flights, new Dictionary<long, Guid>(), Now);

        // The first window (the revised time counts) takes B1, the second B2: the natural order, then what is left.
        Assert.Equal(b1.PublicId, suggested[Key(flights[0])].StandId);
        Assert.Equal(b2.PublicId, suggested[Key(flights[1])].StandId);
        Assert.Equal(2, suggested.Values.Select(item => item.StandId).Distinct().Count());
    }

    [Fact]
    public void TheWindowRunsToTheSuggestedDepartureAndAnHourWithoutOne()
    {
        var withDeparture = Arrival(20, "B", Now);
        var departure = Departure(21, Now.AddHours(2), revised: Now.AddHours(3));
        var alone = Arrival(22, "B", Now.AddMinutes(10));
        // A departure that is not later than its arrival leaves the hour too.
        var early = Arrival(23, "B", Now.AddMinutes(20));
        var earlyDeparture = Departure(24, Now.AddMinutes(10));
        var departures = new Dictionary<long, Guid> { [20] = departure.PublicId, [23] = earlyDeparture.PublicId };

        var requests = OpenArrivalStands.Requests([withDeparture, departure, alone, early, earlyDeparture], departures, Now)
            .ToDictionary(item => item.Key);

        Assert.Equal(3, requests.Count);
        Assert.Equal((Now, Now.AddHours(3)), (requests[Key(withDeparture)].StartsAt, requests[Key(withDeparture)].EndsAt));
        Assert.Equal((Now.AddMinutes(10), Now.AddMinutes(70)), (requests[Key(alone)].StartsAt, requests[Key(alone)].EndsAt));
        Assert.Equal((Now.AddMinutes(20), Now.AddMinutes(80)), (requests[Key(early)].StartsAt, requests[Key(early)].EndsAt));
        Assert.Equal(("B", AircraftSizeCategory.Narrowbody), (requests[Key(alone)].Terminal, requests[Key(alone)].AircraftSize));
    }

    [Fact]
    public void AnArrivalHoldsItsStandUntilItsDepartureForTheFlightsAfterIt()
    {
        var b1 = Stand(1, "B1", "B");
        var b2 = Stand(2, "B2", "B");
        var first = Arrival(30, "B", Now);
        var departure = Departure(31, Now.AddHours(3));
        // Lands two hours after the first: without the departure's window the first would have freed B1 by then.
        var second = Arrival(32, "B", Now.AddHours(2));
        var departures = new Dictionary<long, Guid> { [30] = departure.PublicId };

        var suggested = OpenArrivalStands.Suggest([b1, b2], [], [], [first, departure, second], departures, Now);

        Assert.Equal(b1.PublicId, suggested[Key(first)].StandId);
        Assert.Equal(b2.PublicId, suggested[Key(second)].StandId);
    }

    [Fact]
    public void TheDepartureLeavesFromTheStandSuggestedForItsArrival()
    {
        var b1 = Stand(1, "B1", "B");
        var arrival = Arrival(40, "B", Now);
        var departure = Departure(41, Now.AddHours(2));
        var unpaired = Departure(42, Now.AddHours(1));
        var departures = new Dictionary<long, Guid> { [40] = departure.PublicId };
        OpenFeedFlight[] flights = [arrival, departure, unpaired];

        var byVisit = OpenArrivalStands.ByVisit(flights, departures,
            OpenArrivalStands.Suggest([b1], [], [], flights, departures, Now));

        Assert.Equal(b1.PublicId, byVisit[arrival.PublicId].StandId);
        Assert.Equal(byVisit[arrival.PublicId], byVisit[departure.PublicId]);
        // A departure without an arrival, and the pair of an arrival left without a stand, carry nothing.
        Assert.False(byVisit.ContainsKey(unpaired.PublicId));
        Assert.Empty(OpenArrivalStands.ByVisit(flights, departures, new Dictionary<string, StandSuggestion>()));
    }

    [Fact]
    public void CombinedStandsHeldByImportedFlightsOrByTheBatchAreRespected()
    {
        var s10 = Stand(1, "10", "B");
        var s9A = Stand(2, "9A", "B");
        var s11 = Stand(3, "11", "B");
        StandRule[] rules = [new(s9A.Id, s10.Id, StandConstraintKind.Cancels), new(s10.Id, s9A.Id, StandConstraintKind.Cancels)];
        // An imported flight holds 11 for the whole afternoon.
        HeldStand[] held = [new(s11.Id, s11.Code, AircraftSizeCategory.Narrowbody, Now.AddHours(-1), Now.AddHours(4))];
        // The first is announced at gate 9A; 9A cancels 10, so the second, overlapping it, finds nothing.
        var first = Arrival(50, "B", Now, gate: "9A");
        var second = Arrival(51, "B", Now.AddMinutes(15));

        var suggested = OpenArrivalStands.Suggest([s10, s9A, s11], held, rules, [first, second],
            new Dictionary<long, Guid>(), Now);

        Assert.Equal(new StandSuggestion(s9A.PublicId, StandSuggestionSources.Gate), suggested[Key(first)]);
        Assert.False(suggested.ContainsKey(Key(second)));
    }

    [Fact]
    public void TheSameFlightsGiveTheSameStandsInWhateverOrderTheyCome()
    {
        StandOption[] stands = [Stand(1, "B1", "B"), Stand(2, "B2", "B"), Stand(3, "B10", "B"), Stand(4, "A1", "A")];
        // Two of them start at the same instant: the tie is decided by the key, not by the order of the list.
        OpenFeedFlight[] flights =
        [
            Arrival(60, "B", Now), Arrival(61, "B", Now), Arrival(62, null, Now.AddMinutes(5)),
            Arrival(63, "Terminal B", Now.AddMinutes(10)),
        ];

        var forward = OpenArrivalStands.Suggest(stands, [], [], flights, new Dictionary<long, Guid>(), Now);
        var backward = OpenArrivalStands.Suggest(Enumerable.Reverse(stands).ToArray(), [], [],
            Enumerable.Reverse(flights).ToArray(), new Dictionary<long, Guid>(), Now);

        Assert.Equal(4, forward.Count);
        Assert.Equal(forward.OrderBy(item => item.Key), backward.OrderBy(item => item.Key));
        Assert.Equal(4, forward.Values.Select(item => item.StandId).Distinct().Count());
    }

    /// <summary>
    /// Review of the 12 December 2026 note: the map draws a landed arrival parked on its suggested stand while its row is in
    /// the read, with no end of its own. Without a departure after it, it holds the stand past its first hour, to an hour
    /// after now, so the next arrival of its terminal is not suggested the same stand and drawn on top of it.
    /// </summary>
    [Fact]
    public void ALandedArrivalWithoutADepartureHoldsItsStandWhileTheMapDrawsItThere()
    {
        var b22 = Stand(1, "B22", "B");
        var b23 = Stand(2, "B23", "B");
        var read = Now.AddMinutes(100);
        // CM425 landed at 15:00 (the provider said so), no departure paired; XY100 comes at 16:30, the same terminal.
        var landed = Arrival(70, "B", Now) with { Landed = true };
        var next = Arrival(71, "B", Now.AddMinutes(90));

        var suggested = OpenArrivalStands.Suggest([b22, b23], [], [], [landed, next], new Dictionary<long, Guid>(), read);

        Assert.Equal(b22.PublicId, suggested[Key(landed)].StandId);
        Assert.Equal(b23.PublicId, suggested[Key(next)].StandId);
        var requests = OpenArrivalStands.Requests([landed, next], new Dictionary<long, Guid>(), read)
            .ToDictionary(item => item.Key);
        Assert.Equal(read + OpenArrivalStands.DefaultStay, requests[Key(landed)].EndsAt);
        // Not landed, it asks for its hour only, and the stand is free again for the next one.
        var unconfirmed = landed with { Landed = false };
        Assert.Equal(b22.PublicId,
            OpenArrivalStands.Suggest([b22, b23], [], [], [unconfirmed, next], new Dictionary<long, Guid>(), read)[Key(next)]
                .StandId);
        // Never less than its hour from its arrival (read before it, the hour decides), always an hour after the read,
        // and never more than the map reads back.
        Assert.Equal(Now + OpenArrivalStands.DefaultStay,
            OpenArrivalStands.Requests([landed], new Dictionary<long, Guid>(), Now.AddMinutes(-10)).Single().EndsAt);
        Assert.Equal(Now.AddMinutes(70),
            OpenArrivalStands.Requests([landed], new Dictionary<long, Guid>(), Now.AddMinutes(10)).Single().EndsAt);
        Assert.Equal(Now + OpenArrivalStands.LandedStayLimit + OpenArrivalStands.DefaultStay,
            OpenArrivalStands.Requests([landed], new Dictionary<long, Guid>(), Now.AddDays(3)).Single().EndsAt);
        // With a departure after it, the departure ends the window as before.
        var departure = Departure(72, Now.AddMinutes(50));
        Assert.Equal(Now.AddMinutes(50), OpenArrivalStands.Requests([landed, departure],
            new Dictionary<long, Guid> { [70] = departure.PublicId }, read).Single().EndsAt);
    }

    private static StandOption Stand(long id, string code, string terminal, AircraftSizeCategory? max = null) =>
        new(id, Guid.CreateVersion7(Now.AddMinutes(id)), code, terminal, max);

    private static OpenFeedFlight Arrival(long id, string? terminal, DateTimeOffset scheduled,
        DateTimeOffset? revised = null, string? gate = null) =>
        new(id, Guid.CreateVersion7(Now.AddSeconds(id)), FlightDirection.Arrival, scheduled, revised, gate, terminal,
            AircraftSizeCategory.Narrowbody);

    private static OpenFeedFlight Departure(long id, DateTimeOffset scheduled, DateTimeOffset? revised = null) =>
        new(id, Guid.CreateVersion7(Now.AddSeconds(id)), FlightDirection.Departure, scheduled, revised, null, "B", null);

    private static string Key(OpenFeedFlight flight) => flight.PublicId.ToString();
}
