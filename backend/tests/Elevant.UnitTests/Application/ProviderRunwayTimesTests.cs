using Elevant.Application.Integration;
using Elevant.Application.Operations.MapFlights;
using Elevant.Domain.Enumerations;

namespace Elevant.UnitTests.Application;

/// <summary>
/// ADR-0042, note of 28 November 2026 (PAN-01, MON-06): a provider's runway time is an actual time only once it has been
/// reached; before, it is the provider's prediction and reads as the estimate. Note of 12 December 2026 (UA2122): nor is
/// one gone by while the same read still expects the flight, by its word or its revised time.
/// </summary>
public sealed class ProviderRunwayTimesTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 28, 20, 8, 0, TimeSpan.Zero);

    private const FlightDirection Arrival = FlightDirection.Arrival;
    private const FlightDirection Departure = FlightDirection.Departure;

    [Fact]
    public void ARunwayTimeGoneByIsTheActualTime()
    {
        var landed = Now.AddMinutes(-3);
        foreach (var (direction, word) in new[] { (Arrival, "Arrived"), (Departure, "Departed"), (Arrival, "Unknown"),
                     (Departure, "Unknown"), (Arrival, ""), (Departure, (string?)null) })
        {
            Assert.Equal(landed, ProviderRunwayTimes.Actual(direction, word, null, landed, Now));
            Assert.Equal(Now, ProviderRunwayTimes.Actual(direction, word, null, Now, Now));
            // It is not an estimate as well: the revised time stays the provider's.
            Assert.Null(ProviderRunwayTimes.Estimated(direction, word, null, landed, Now));
            Assert.Equal(Now.AddMinutes(-1), ProviderRunwayTimes.Estimated(direction, word, Now.AddMinutes(-1), landed, Now));
        }
    }

    [Fact]
    public void ARunwayTimeStillAheadIsAnEstimate()
    {
        // WS2448 at 20:08Z with a runway time of 02:48Z: a prediction, never «real», whatever the word says.
        var ahead = Now.AddMinutes(396);
        foreach (var word in new[] { "Expected", "Arrived", "Departed", "Unknown" })
        foreach (var direction in new[] { Arrival, Departure })
        {
            Assert.Null(ProviderRunwayTimes.Actual(direction, word, null, ahead, Now));
            Assert.Null(ProviderRunwayTimes.Actual(direction, word, null, Now.AddTicks(1), Now));
            Assert.Equal(ahead, ProviderRunwayTimes.Estimated(direction, word, null, ahead, Now));
            // The provider's revised time comes first when it gives one.
            var revised = Now.AddMinutes(390);
            Assert.Equal(revised, ProviderRunwayTimes.Estimated(direction, word, revised, ahead, Now));
        }
    }

    [Fact]
    public void WithoutARunwayTimeNothingChanges()
    {
        Assert.Null(ProviderRunwayTimes.Actual(Arrival, "Arrived", null, null, Now));
        Assert.Null(ProviderRunwayTimes.Estimated(Arrival, "Arrived", null, null, Now));
        Assert.Equal(Now.AddMinutes(20), ProviderRunwayTimes.Estimated(Departure, "Expected", Now.AddMinutes(20), null, Now));
    }

    [Fact]
    public void ARunwayTimeIsJudgedWhenTheProviderSaidIt()
    {
        // The 14:00 poll predicts ZZ161's runway time at 14:05; at 14:06, with no poll since, it is still a prediction.
        var polled = Now.AddMinutes(-6);
        var predicted = Now.AddMinutes(-1);
        var judged = ProviderRunwayTimes.JudgedAt(polled, Now);
        Assert.Equal(polled, judged);
        Assert.Null(ProviderRunwayTimes.Actual(Arrival, "Approaching", null, predicted, judged));
        Assert.Null(ProviderRunwayTimes.Actual(Arrival, "Arrived", null, predicted, judged));
        Assert.Equal(predicted, ProviderRunwayTimes.Estimated(Arrival, "Approaching", null, predicted, judged));
        // The same «Approaching» with a runway time the poll already saw gone by is a landing the word has not caught up with.
        Assert.Equal(polled.AddMinutes(-2),
            ProviderRunwayTimes.Actual(Arrival, "Approaching", null, polled.AddMinutes(-2), judged));
        // A runway time the poll already saw gone by is what happened.
        Assert.Equal(polled.AddMinutes(-2), ProviderRunwayTimes.Actual(Arrival, "Arrived", null, polled.AddMinutes(-2), judged));
        // Never later than now, and now without an observation.
        Assert.Equal(Now, ProviderRunwayTimes.JudgedAt(Now.AddMinutes(5), Now));
        Assert.Equal(Now, ProviderRunwayTimes.JudgedAt(null, Now));
    }

    [Fact]
    public void UA2122_ARunwayTimeGoneByWhileTheReadStillExpectsTheArrivalIsNotALanding()
    {
        // The 15:42:48Z poll of 12 December 2026: runwayTime 15:21Z, status «Expected», revisedTime 17:35Z, scheduled 15:45Z.
        var polled = new DateTimeOffset(2026, 12, 12, 15, 42, 48, TimeSpan.Zero);
        var runway = new DateTimeOffset(2026, 12, 12, 15, 21, 0, TimeSpan.Zero);
        var revised = new DateTimeOffset(2026, 12, 12, 17, 35, 0, TimeSpan.Zero);
        var scheduled = new DateTimeOffset(2026, 12, 12, 15, 45, 0, TimeSpan.Zero);
        var read = new DateTimeOffset(2026, 12, 12, 15, 48, 26, TimeSpan.Zero);
        var judged = ProviderRunwayTimes.JudgedAt(polled, read);

        var actual = ProviderRunwayTimes.Actual(Arrival, "Expected", revised, runway, judged);
        var estimated = ProviderRunwayTimes.Estimated(Arrival, "Expected", revised, runway, judged);
        Assert.Null(actual);
        Assert.Equal(revised, estimated);
        var phase = MapFlightPhases.Of("Arrival", "Expected", scheduled, estimated, actual,
            actual is null ? null : MapFlightActualKinds.Runway, read);
        Assert.NotEqual(MapFlightPhases.Landed, phase);
        Assert.Equal(MapFlightPhases.Scheduled, phase);

        // The revised time alone says the same when the word says nothing.
        Assert.Null(ProviderRunwayTimes.Actual(Arrival, "Unknown", revised, runway, judged));
        Assert.Null(ProviderRunwayTimes.Actual(Arrival, null, revised, runway, judged));
        Assert.Equal(revised, ProviderRunwayTimes.Estimated(Arrival, "Unknown", revised, runway, judged));
        // Without a revised time the runway time gone by stays the estimate.
        Assert.Null(ProviderRunwayTimes.Actual(Arrival, "Expected", null, runway, judged));
        Assert.Equal(runway, ProviderRunwayTimes.Estimated(Arrival, "Expected", null, runway, judged));
        // The next poll that says it arrived makes it a landing, its revised gate time a few minutes later.
        Assert.Equal(runway, ProviderRunwayTimes.Actual(Arrival, "Arrived", runway.AddMinutes(9), runway, judged));
    }

    [Theory]
    [InlineData("Expected")]
    [InlineData("CheckIn")]
    [InlineData("Boarding")]
    [InlineData("GateClosed")]
    [InlineData("Delayed")]
    [InlineData("Canceled")]
    [InlineData("Cancelled")]
    [InlineData("CanceledUncertain")]
    [InlineData("Diverted")]
    public void EveryWordThatSaysTheArrivalHasNotLandedHereKeepsTheRunwayTimeAnEstimate(string word)
    {
        var runway = Now.AddMinutes(-20);
        foreach (var written in new[] { word, word.ToUpperInvariant(), word.ToLowerInvariant(), $"  {word} " })
        {
            Assert.Equal(ProviderRunwayTimes.Saying.NotYet, ProviderRunwayTimes.Says(Arrival, written));
            Assert.Null(ProviderRunwayTimes.Actual(Arrival, written, null, runway, Now));
            Assert.Equal(runway, ProviderRunwayTimes.Estimated(Arrival, written, null, runway, Now));
        }
    }

    [Theory]
    [InlineData("Expected")]
    [InlineData("CheckIn")]
    [InlineData("Boarding")]
    [InlineData("GateClosed")]
    [InlineData("Delayed")]
    [InlineData("Canceled")]
    [InlineData("Cancelled")]
    [InlineData("CanceledUncertain")]
    public void EveryWordThatSaysTheDepartureHasNotLeftKeepsTheRunwayTimeAnEstimate(string word)
    {
        var takeoff = Now.AddMinutes(-5);
        foreach (var written in new[] { word, word.ToUpperInvariant(), $" {word}" })
        {
            Assert.Equal(ProviderRunwayTimes.Saying.NotYet, ProviderRunwayTimes.Says(Departure, written));
            Assert.Null(ProviderRunwayTimes.Actual(Departure, written, null, takeoff, Now));
            Assert.Equal(takeoff, ProviderRunwayTimes.Estimated(Departure, written, null, takeoff, Now));
        }
        // The phase follows the word: the departure has not left.
        Assert.NotEqual(MapFlightPhases.Departed, MapFlightPhases.Of("Departure", word, Now.AddMinutes(-20),
            ProviderRunwayTimes.Estimated(Departure, word, null, takeoff, Now), null, null, Now));
    }

    [Theory]
    [InlineData(FlightDirection.Arrival, "Arrived")]
    [InlineData(FlightDirection.Departure, "Departed")]
    [InlineData(FlightDirection.Departure, "EnRoute")]
    [InlineData(FlightDirection.Departure, "Approaching")]
    [InlineData(FlightDirection.Departure, "Arrived")]
    [InlineData(FlightDirection.Departure, "Diverted")]
    public void AWordThatSaysItHappenedIsBelievedWhateverTheRevisedTime(FlightDirection direction, string word)
    {
        var runway = Now.AddMinutes(-20);
        Assert.Equal(ProviderRunwayTimes.Saying.Happened, ProviderRunwayTimes.Says(direction, word));
        Assert.Equal(runway, ProviderRunwayTimes.Actual(direction, word, Now.AddHours(2), runway, Now));
    }

    [Theory]
    [InlineData("Unknown")]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData(null)]
    [InlineData("Landed")]
    [InlineData("En Route")]
    public void AWordThatSaysNothingLeavesItToTheRevisedTime(string? word)
    {
        var runway = Now.AddMinutes(-40);
        foreach (var direction in new[] { Arrival, Departure })
            Assert.Equal(ProviderRunwayTimes.Saying.Nothing, ProviderRunwayTimes.Says(direction, word));
        AssertTheRevisedTimeDecides(word, runway);
    }

    /// <summary>
    /// Review of the note of 12 December 2026: the words of an arrival still in the air say nothing of its landing. The
    /// provider is often a poll late to say «Arrived», so a runway time gone by with one of them is a landing unless the
    /// revised time still expects the flight later.
    /// </summary>
    [Theory]
    [InlineData("Departed")]
    [InlineData("EnRoute")]
    [InlineData("Approaching")]
    public void AnArrivalStillInTheAirByItsWordLeavesItToTheRevisedTime(string word)
    {
        var runway = Now.AddMinutes(-40);
        foreach (var written in new[] { word, word.ToUpperInvariant(), $" {word} " })
            Assert.Equal(ProviderRunwayTimes.Saying.Nothing, ProviderRunwayTimes.Says(Arrival, written));
        AssertTheRevisedTimeDecides(word, runway, departureToo: false);
        // The phase follows: landed with the runway time gone by, still coming with a revised time two hours later.
        Assert.Equal(MapFlightPhases.Landed, MapFlightPhases.Of("Arrival", word, Now.AddMinutes(-45),
            ProviderRunwayTimes.Estimated(Arrival, word, null, runway, Now),
            ProviderRunwayTimes.Actual(Arrival, word, null, runway, Now), MapFlightActualKinds.Runway, Now));
        Assert.Null(ProviderRunwayTimes.Actual(Arrival, word, Now.AddHours(2), runway, Now));
    }

    private static void AssertTheRevisedTimeDecides(string? word, DateTimeOffset runway, bool departureToo = true)
    {
        // An arrival's revised time is its gate time: up to the taxi-in allowance after the runway time it still landed.
        Assert.Equal(runway, ProviderRunwayTimes.Actual(Arrival, word, null, runway, Now));
        Assert.Equal(runway, ProviderRunwayTimes.Actual(Arrival, word, runway.AddMinutes(12), runway, Now));
        Assert.Equal(runway,
            ProviderRunwayTimes.Actual(Arrival, word, runway + ProviderRunwayTimes.ArrivalTaxiInAllowance, runway, Now));
        Assert.Null(ProviderRunwayTimes.Actual(Arrival, word,
            runway + ProviderRunwayTimes.ArrivalTaxiInAllowance + TimeSpan.FromMinutes(1), runway, Now));
        if (!departureToo) return;
        // A departure's revised time is its off-block, before the take-off: any later one still expects it.
        Assert.Equal(runway, ProviderRunwayTimes.Actual(Departure, word, runway.AddMinutes(-15), runway, Now));
        Assert.Equal(runway, ProviderRunwayTimes.Actual(Departure, word, runway, runway, Now));
        Assert.Null(ProviderRunwayTimes.Actual(Departure, word, runway.AddMinutes(1), runway, Now));
        Assert.Equal(runway.AddMinutes(1), ProviderRunwayTimes.Estimated(Departure, word, runway.AddMinutes(1), runway, Now));
    }

    [Fact]
    public void TheWordsDependOnTheDirection()
    {
        // «Departed» for an arrival is its origin's departure: it says nothing of its landing here, which the runway and
        // revised times decide; for a departure, it left.
        Assert.Equal(ProviderRunwayTimes.Saying.Nothing, ProviderRunwayTimes.Says(Arrival, "Departed"));
        Assert.Equal(ProviderRunwayTimes.Saying.Happened, ProviderRunwayTimes.Says(Departure, "Departed"));
        // «Diverted»: an arrival landed elsewhere; a departure left and turned on the way.
        Assert.Equal(ProviderRunwayTimes.Saying.NotYet, ProviderRunwayTimes.Says(Arrival, "Diverted"));
        Assert.Equal(ProviderRunwayTimes.Saying.Happened, ProviderRunwayTimes.Says(Departure, "Diverted"));
    }
}
