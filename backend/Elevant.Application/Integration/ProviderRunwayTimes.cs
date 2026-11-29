namespace Elevant.Application.Integration;

/// <summary>
/// What a provider's runway time is (AeroDataBox <c>runwayTime</c>, a proposal's <c>RunwayAt</c>). The provider sends it
/// once the wheels touched or left the runway, and also before, as its prediction for a flight it still expects (status
/// «Expected»): a runway time later than the instant it is read is an estimate, never what happened (ADR-0042, note of
/// 28 November 2026, PAN-01 and MON-06). A flight is landed or departed only by a runway time already gone by.
/// That is judged at the instant the provider said it (JudgedAt: the poll, a proposal's <c>LastSeenAt</c>, a leg's
/// <c>SourceObservedAt</c>), never at the instant it is read: a prediction nobody refreshed does not come true because
/// the clock went past it, and a proposal, its imported leg and the feed's sync say the same of the same data.
/// </summary>
public static class ProviderRunwayTimes
{
    /// <summary>
    /// The instant a runway time the provider sent at <paramref name="observedAt"/> is judged at: that instant, never
    /// later than <paramref name="now"/>; without it, now.
    /// </summary>
    public static DateTimeOffset JudgedAt(DateTimeOffset? observedAt, DateTimeOffset now) =>
        observedAt is { } at && at < now ? at : now;

    /// <summary>The runway time as an actual time at <paramref name="now"/>: itself once reached, else null.</summary>
    public static DateTimeOffset? Actual(DateTimeOffset? runwayAt, DateTimeOffset now) =>
        runwayAt is { } at && at <= now ? at : null;

    /// <summary>
    /// The estimated time at <paramref name="now"/>: the provider's revised time, else a runway time still ahead (its
    /// prediction), else null.
    /// </summary>
    public static DateTimeOffset? Estimated(DateTimeOffset? revisedAt, DateTimeOffset? runwayAt, DateTimeOffset now) =>
        revisedAt ?? (runwayAt is { } at && at > now ? at : null);
}
