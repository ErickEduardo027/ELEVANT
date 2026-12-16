using Elevant.Application.Operations;
using Elevant.Domain.Enumerations;

namespace Elevant.UnitTests.Application;

public sealed class FlightReportTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 4, 16, 0, 0, TimeSpan.Zero);

    [Fact]
    public void TheCatalogFollowsTheFormAndHasUniqueCodes()
    {
        Assert.Equal(25, FlightReportMilestones.All.Count);
        Assert.Equal(FlightReportMilestones.All.Count, FlightReportMilestones.All.Select(item => item.Code).Distinct().Count());
        Assert.Equal(Enumerable.Range(1, 25), FlightReportMilestones.All.Select(item => item.SortOrder));
        Assert.Equal("BLOCK_ON", FlightReportMilestones.All[0].Code);
        Assert.Equal("PUSHBACK", FlightReportMilestones.All[^1].Code);
        Assert.True(FlightReportMilestones.IsKnown("DNCD"));
        Assert.False(FlightReportMilestones.IsKnown("block_on"));
        Assert.All(IataDelayCodes.All, code => Assert.Matches("^[0-9]{2}$", code.Code));
    }

    // 3-N25: the operation's window replaces the fixed 24-hour limit; the start already was bounded to a day.
    [Theory]
    [InlineData(0, true)]
    [InlineData(-29, true)]
    [InlineData(-31, false)]
    [InlineData(1, false)]
    public void AMilestoneIsAcceptedWithinTheOperationWindow(int hours, bool expected)
    {
        var start = Now.AddHours(-30);
        Assert.Equal(expected, RampExecutionPolicy.CanRecordMilestone(TurnaroundStatus.InProgress,
            GroundOperationStatus.InProgress, start, null, Now.AddHours(hours),
            RampEvidenceTimePolicy.WindowFor(start, null, null, Now)));
    }

    [Fact]
    public void MilestonesNeedAStartedOperationAndOnlyLateOnesCapturedBeforeTheHandOff()
    {
        var start = Now.AddHours(-2);
        var handOff = Now.AddMinutes(-20);
        var review = RampEvidenceTimePolicy.WindowFor(start, null, handOff, Now);
        Assert.False(RampExecutionPolicy.CanRecordMilestone(TurnaroundStatus.InProgress, GroundOperationStatus.Assigned,
            null, null, Now, RampEvidenceTimePolicy.WindowFor(Now, null, null, Now)));
        // 3-N06: captured before the hand-off, received while OCC reviews it.
        Assert.True(RampExecutionPolicy.CanRecordMilestone(TurnaroundStatus.InProgress, GroundOperationStatus.PendingReview,
            start, handOff, handOff.AddMinutes(-5), review));
        Assert.False(RampExecutionPolicy.CanRecordMilestone(TurnaroundStatus.InProgress, GroundOperationStatus.PendingReview,
            start, handOff, Now, review));
        Assert.False(RampExecutionPolicy.CanRecordMilestone(TurnaroundStatus.InProgress, GroundOperationStatus.Approved,
            start, handOff, handOff.AddMinutes(-5), review));
    }

    [Theory]
    [InlineData(150, 148, 78_000, "HI1055", true)]
    [InlineData(null, null, null, null, true)]
    [InlineData(1000, 0, null, null, false)]
    [InlineData(0, 0, 500, null, false)]
    // CN-77(a): the tablet holds a new MTOW to 5,000–600,000 kg; ELEVANT keeps 1,000–700,000 so a command it accepted
    // before replays and an MTOW saved before travels unchanged with a passenger correction.
    [InlineData(100, 100, 1_000, null, true)]
    [InlineData(0, 0, 999, null, false)]
    [InlineData(0, 0, 700_000, null, true)]
    [InlineData(0, 0, 700_001, null, false)]
    [InlineData(-1, 0, null, null, false)]
    [InlineData(999, 999, null, null, true)]
    [InlineData(0, 0, null, "hi 1055", false)]
    public void FlightDataHasPlausibleRanges(int? passengersIn, int? passengersOut, int? mtowKg, string? registration,
        bool expected) =>
        Assert.Equal(expected, RampExecutionPolicy.HasValidFlightData(passengersIn, passengersOut, mtowKg, registration));

    [Fact]
    public void AFlightDataRefusalNamesEachWrongFieldInTheCardsOrder()
    {
        // Hallazgo 3 (15-dic): the tablet marks each field the server refused instead of one general message.
        Assert.Empty(RampExecutionPolicy.FlightDataReasons(150, 148, 78_000, "HI1055"));
        Assert.Empty(RampExecutionPolicy.FlightDataReasons(null, null, null, null, Guid.NewGuid()));
        Assert.Equal(["passengers_in_invalid", "passengers_out_invalid", "mtow_out_of_range", "registration_invalid",
                "aircraft_type_invalid"],
            RampExecutionPolicy.FlightDataReasons(1_000, -1, 700_001, "HI 1055", Guid.Empty));
        Assert.Equal(["mtow_out_of_range"], RampExecutionPolicy.FlightDataReasons(0, 0, 999, null));
        Assert.Equal(["registration_invalid"], RampExecutionPolicy.FlightDataReasons(0, 0, null, "hi1055"));
        Assert.Equal("HI1055", RampExecutionPolicy.NormalizedRegistration(" hi1055 "));
        Assert.Null(RampExecutionPolicy.NormalizedRegistration("   "));
    }

    [Fact]
    public void ADeviationCarriesAKnownIataDelayCodeAndOtherIncidentsNone()
    {
        Assert.True(RampIncidentPolicy.IsValid("Deviation", IncidentSeverity.Medium, "GPU tarde en la posición", Now, "34"));
        Assert.False(RampIncidentPolicy.IsValid("Deviation", IncidentSeverity.Medium, "GPU tarde en la posición", Now, null));
        Assert.False(RampIncidentPolicy.IsValid("Deviation", IncidentSeverity.Medium, "GPU tarde en la posición", Now, "00"));
        Assert.False(RampIncidentPolicy.IsValid("Safety", IncidentSeverity.High, "Derrame de combustible", Now, "34"));
        Assert.True(RampIncidentPolicy.IsValid("Safety", IncidentSeverity.High, "Derrame de combustible", Now));
    }
}
