using Elevant.Domain.Enumerations;

namespace Elevant.Application.Integration;

/// <summary>
/// What a provider's runway time is (AeroDataBox <c>runwayTime</c>, a proposal's <c>RunwayAt</c>). The provider sends it
/// once the wheels touched or left the runway, and also before, as its prediction for a flight it still expects (status
/// «Expected»): a runway time later than the instant it is read is an estimate, never what happened (ADR-0042, note of
/// 28 November 2026, PAN-01 and MON-06). A flight is landed or departed only by a runway time already gone by.
/// That is judged at the instant the provider said it (JudgedAt: the poll, a proposal's <c>LastSeenAt</c>, a leg's
/// <c>SourceObservedAt</c>), never at the instant it is read: a prediction nobody refreshed does not come true because
/// the clock went past it, and a proposal, its imported leg and the feed's sync say the same of the same data.
/// <para>
/// A runway time gone by is not what happened either when the same read still expects the flight (ADR-0042, note of
/// 12 December 2026, from that day's report: UA2122 polled at 15:42:48Z with <c>runwayTime</c> 15:21Z, status
/// «Expected» and <c>revisedTime</c> 17:35Z was drawn landed and parked for 2 h 18 min). The provider's word for the
/// flight decides (<see cref="Says"/>); when it says nothing, a revised time well after the runway time does
/// (<see cref="StillExpected"/>). Until then the runway time stays the estimate.
/// </para>
/// </summary>
public static class ProviderRunwayTimes
{
    /// <summary>
    /// What the provider's word for a flight says about its runway event at the station: the landing of an arrival, the
    /// take-off of a departure.
    /// </summary>
    public enum Saying
    {
        /// <summary>The word does not tell: <c>Unknown</c>, no word, or one the code does not know.</summary>
        Nothing,

        /// <summary>The event has not happened, or will not happen at the station.</summary>
        NotYet,

        /// <summary>The event happened.</summary>
        Happened,
    }

    /// <summary>
    /// How much later than its runway time an arrival's revised time (the provider's gate time) can be while the flight
    /// still landed: the taxi-in from touchdown to the stand. A later revised time means the read still expects the
    /// flight. A departure's revised time (its off-block) comes before its take-off, so any later one means the same.
    /// </summary>
    public static readonly TimeSpan ArrivalTaxiInAllowance = TimeSpan.FromMinutes(30);

    /// <summary>
    /// The provider words that say the read still expects an arrival later, or never: it has not left its origin
    /// (<c>Expected</c>, <c>CheckIn</c>, <c>Boarding</c>, <c>GateClosed</c>, <c>Delayed</c>), it will not come
    /// (<c>Canceled</c>, <c>Cancelled</c>, <c>CanceledUncertain</c>) or it landed elsewhere (<c>Diverted</c>). Only
    /// <c>Arrived</c> says it landed. The words of a flight in the air (<c>Departed</c>, <c>EnRoute</c>,
    /// <c>Approaching</c>) say nothing: the provider is often a poll late to turn them into <c>Arrived</c> after a real
    /// landing, so a runway time gone by with one of them is a landing unless the revised time still expects the flight
    /// (review of the ADR-0042 note of 12 December 2026, as Erick's decision 3 reads: a read that still expects it later).
    /// </summary>
    private static readonly HashSet<string> ArrivalNotYet = new(StringComparer.OrdinalIgnoreCase)
    {
        "Expected", "CheckIn", "Boarding", "GateClosed", "Delayed", "Canceled", "Cancelled", "CanceledUncertain",
        "Diverted",
    };

    private static readonly HashSet<string> ArrivalHappened = new(StringComparer.OrdinalIgnoreCase) { "Arrived" };

    /// <summary>
    /// The provider words that say a departure has not taken off: it is still on the ground (<c>Expected</c>,
    /// <c>CheckIn</c>, <c>Boarding</c>, <c>GateClosed</c>, <c>Delayed</c>) or will not fly (<c>Canceled</c>,
    /// <c>Cancelled</c>, <c>CanceledUncertain</c>). <c>Departed</c>, <c>EnRoute</c>, <c>Approaching</c>, <c>Arrived</c>
    /// and <c>Diverted</c> (diverted on the way, so it left) say it took off.
    /// </summary>
    private static readonly HashSet<string> DepartureNotYet = new(StringComparer.OrdinalIgnoreCase)
    {
        "Expected", "CheckIn", "Boarding", "GateClosed", "Delayed", "Canceled", "Cancelled", "CanceledUncertain",
    };

    private static readonly HashSet<string> DepartureHappened = new(StringComparer.OrdinalIgnoreCase)
    {
        "Departed", "EnRoute", "Approaching", "Arrived", "Diverted",
    };

    /// <summary>
    /// The instant a runway time the provider sent at <paramref name="observedAt"/> is judged at: that instant, never
    /// later than <paramref name="now"/>; without it, now.
    /// </summary>
    public static DateTimeOffset JudgedAt(DateTimeOffset? observedAt, DateTimeOffset now) =>
        observedAt is { } at && at < now ? at : now;

    /// <summary>
    /// What the provider's word <paramref name="providerStatus"/> says about the runway event of a leg in
    /// <paramref name="direction"/>, in any case and without the spaces around it. <c>Unknown</c>, no word and any word
    /// the code does not know say <see cref="Saying.Nothing"/>.
    /// </summary>
    public static Saying Says(FlightDirection direction, string? providerStatus)
    {
        var text = providerStatus?.Trim();
        if (string.IsNullOrEmpty(text)) return Saying.Nothing;
        var (notYet, happened) = direction == FlightDirection.Arrival
            ? (ArrivalNotYet, ArrivalHappened)
            : (DepartureNotYet, DepartureHappened);
        if (notYet.Contains(text)) return Saying.NotYet;
        return happened.Contains(text) ? Saying.Happened : Saying.Nothing;
    }

    /// <summary>
    /// Whether the read that sent <paramref name="runwayAt"/> still expects the flight: its word says the runway event
    /// has not happened (<see cref="Says"/>), or, when the word says nothing, its revised time is later than the runway
    /// time (by more than <see cref="ArrivalTaxiInAllowance"/> for an arrival). A word that says it happened is believed.
    /// </summary>
    public static bool StillExpected(FlightDirection direction, string? providerStatus, DateTimeOffset? revisedAt,
        DateTimeOffset runwayAt) => Says(direction, providerStatus) switch
    {
        Saying.NotYet => true,
        Saying.Happened => false,
        _ => revisedAt is { } revised &&
             revised > (direction == FlightDirection.Arrival ? runwayAt + ArrivalTaxiInAllowance : runwayAt),
    };

    /// <summary>
    /// The runway time as an actual time, judged at <paramref name="judgedAt"/>: itself once reached and the same read no
    /// longer expects the flight (<see cref="StillExpected"/>), else null.
    /// </summary>
    public static DateTimeOffset? Actual(FlightDirection direction, string? providerStatus, DateTimeOffset? revisedAt,
        DateTimeOffset? runwayAt, DateTimeOffset judgedAt) =>
        runwayAt is { } at && at <= judgedAt && !StillExpected(direction, providerStatus, revisedAt, at) ? at : null;

    /// <summary>
    /// The estimated time, judged at <paramref name="judgedAt"/>: the provider's revised time, else a runway time that is
    /// not the actual time (<see cref="Actual"/>: still ahead, or gone by while the read still expects the flight), else
    /// null.
    /// </summary>
    public static DateTimeOffset? Estimated(FlightDirection direction, string? providerStatus, DateTimeOffset? revisedAt,
        DateTimeOffset? runwayAt, DateTimeOffset judgedAt) =>
        revisedAt ?? (runwayAt is { } at && Actual(direction, providerStatus, revisedAt, at, judgedAt) is null ? at : null);
}
