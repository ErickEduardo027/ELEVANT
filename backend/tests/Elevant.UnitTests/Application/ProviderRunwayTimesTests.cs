using Elevant.Application.Integration;

namespace Elevant.UnitTests.Application;

/// <summary>
/// ADR-0042, note of 28 November 2026 (PAN-01, MON-06): a provider's runway time is an actual time only once it has been
/// reached; before, it is the provider's prediction and reads as the estimate.
/// </summary>
public sealed class ProviderRunwayTimesTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 28, 20, 8, 0, TimeSpan.Zero);

    [Fact]
    public void ARunwayTimeGoneByIsTheActualTime()
    {
        var landed = Now.AddMinutes(-3);
        Assert.Equal(landed, ProviderRunwayTimes.Actual(landed, Now));
        Assert.Equal(Now, ProviderRunwayTimes.Actual(Now, Now));
        // It is not an estimate as well: the revised time stays the provider's.
        Assert.Null(ProviderRunwayTimes.Estimated(null, landed, Now));
        Assert.Equal(Now.AddMinutes(-1), ProviderRunwayTimes.Estimated(Now.AddMinutes(-1), landed, Now));
    }

    [Fact]
    public void ARunwayTimeStillAheadIsAnEstimate()
    {
        // WS2448 at 20:08Z with a runway time of 02:48Z: a prediction, never «real».
        var ahead = Now.AddMinutes(396);
        Assert.Null(ProviderRunwayTimes.Actual(ahead, Now));
        Assert.Null(ProviderRunwayTimes.Actual(Now.AddTicks(1), Now));
        Assert.Equal(ahead, ProviderRunwayTimes.Estimated(null, ahead, Now));
        // The provider's revised time comes first when it gives one.
        var revised = Now.AddMinutes(390);
        Assert.Equal(revised, ProviderRunwayTimes.Estimated(revised, ahead, Now));
    }

    [Fact]
    public void WithoutARunwayTimeNothingChanges()
    {
        Assert.Null(ProviderRunwayTimes.Actual(null, Now));
        Assert.Null(ProviderRunwayTimes.Estimated(null, null, Now));
        Assert.Equal(Now.AddMinutes(20), ProviderRunwayTimes.Estimated(Now.AddMinutes(20), null, Now));
    }
}
