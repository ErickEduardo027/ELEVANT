using Elevant.Domain.Enumerations;

namespace Elevant.Application.Operations;

/// <summary>
/// An open flight of the provider's feed (a proposal nobody imported) as the stand suggestion reads it: its ids, its
/// direction, its scheduled and revised times at the station, the gate and terminal the provider announced, the size
/// of the aircraft type suggested for it and, for an arrival, whether the provider already confirmed its landing (a runway
/// time it no longer expects, or «Arrived»). <paramref name="Priority"/> marks a demo flight (ADR-0041), whose gate is the
/// stand OCC chose when it fired it (<see cref="StandRequest.Priority"/>).
/// </summary>
public sealed record OpenFeedFlight(long Id, Guid PublicId, FlightDirection Direction, DateTimeOffset ScheduledAt,
    DateTimeOffset? RevisedAt, string? Gate, string? Terminal, AircraftSizeCategory? AircraftSize, bool Landed = false,
    bool Priority = false);

/// <summary>
/// The stands suggested for the open arrivals of the feed (CN-28), one batch for the import form and for the map
/// (12 December 2026): each open arrival asks for a stand from its arrival (revised, else scheduled) to the departure
/// suggested with it (an hour when none is, or when that departure is not later; a landed one without it, while the map
/// still draws it parked: <see cref="LandedStayLimit"/>), and
/// <see cref="ProposalStandSuggester"/> places them all in one batch (the demo flights' stands, then the announced gates,
/// then a free stand, preferring one an agent covers: 17 December 2026), so two flights whose windows overlap are never
/// suggested the same stand, nor one the stands other flights hold or the combined-stand rules forbid. Pure and
/// deterministic: the same flights at the same instant give the same stands, in whatever order they come. A flight whose
/// window starts later only changes the stand of one that starts before it when it claims that stand by its gate (or as a
/// demo flight) for an overlapping window; the earlier one then gets another free stand.
/// </summary>
public static class OpenArrivalStands
{
    /// <summary>How long an arrival without a later suggested departure asks for its stand.</summary>
    public static TimeSpan DefaultStay { get; } = TimeSpan.FromHours(1);

    /// <summary>
    /// How long after its arrival a landed arrival without a later suggested departure can still hold its stand: as far
    /// back as the map reads (<see cref="MapFlights.GetOccMapFlightsHandler.MaxHoursBack"/>). The map draws it parked on
    /// its suggested stand while its row is in the read, with no end of its own, so until then it holds the stand to
    /// <see cref="DefaultStay"/> after now; an hour only would free the stand for the next arrival of its terminal while
    /// the map still draws it there (review of the 12 December 2026 note: two aircraft on one stand).
    /// </summary>
    public static TimeSpan LandedStayLimit { get; } = TimeSpan.FromHours(MapFlights.GetOccMapFlightsHandler.MaxHoursBack);

    /// <summary>
    /// The request of each open arrival, keyed by its public id. <paramref name="departures"/> are the pairs the review
    /// suggests, from the arrival's internal id to its departure's public id; <paramref name="now"/> is the instant of the
    /// read, which a landed arrival without a later departure holds its stand past (<see cref="LandedStayLimit"/>).
    /// </summary>
    public static IReadOnlyList<StandRequest> Requests(IReadOnlyList<OpenFeedFlight> flights,
        IReadOnlyDictionary<long, Guid> departures, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(flights);
        ArgumentNullException.ThrowIfNull(departures);
        var byPublicId = flights.GroupBy(item => item.PublicId).ToDictionary(group => group.Key, group => group.First());
        return flights.Where(item => item.Direction == FlightDirection.Arrival)
            .Select(arrival =>
            {
                var start = arrival.RevisedAt ?? arrival.ScheduledAt;
                DateTimeOffset? leaves = departures.TryGetValue(arrival.Id, out var departureId) &&
                                         byPublicId.TryGetValue(departureId, out var departure)
                    ? departure.RevisedAt ?? departure.ScheduledAt
                    : null;
                var end = leaves is { } at && at > start ? at : start + DefaultStay;
                // Landed with no departure after it: the aircraft is still there as far as anyone knows.
                if (arrival.Landed && !(leaves > start))
                {
                    var stays = (now < start + LandedStayLimit ? now : start + LandedStayLimit) + DefaultStay;
                    if (stays > end) end = stays;
                }
                return new StandRequest(arrival.PublicId.ToString(), arrival.Gate, arrival.Terminal, arrival.AircraftSize,
                    start, end, arrival.Priority);
            }).ToArray();
    }

    /// <summary>The suggestion of each open arrival, keyed by its public id as text (the arrivals left without one apart).</summary>
    public static IReadOnlyDictionary<string, StandSuggestion> Suggest(IReadOnlyList<StandOption> stands,
        IReadOnlyList<HeldStand> held, IReadOnlyList<StandRule> rules, IReadOnlyList<OpenFeedFlight> flights,
        IReadOnlyDictionary<long, Guid> departures, DateTimeOffset now) =>
        Suggest(stands, held, rules, [], flights, departures, now);

    /// <summary>
    /// <see cref="Suggest(IReadOnlyList{StandOption}, IReadOnlyList{HeldStand}, IReadOnlyList{StandRule}, IReadOnlyList{OpenFeedFlight}, IReadOnlyDictionary{long, Guid}, DateTimeOffset)"/>
    /// with the stands agents cover, which a free suggestion prefers.
    /// </summary>
    public static IReadOnlyDictionary<string, StandSuggestion> Suggest(IReadOnlyList<StandOption> stands,
        IReadOnlyList<HeldStand> held, IReadOnlyList<StandRule> rules, IReadOnlyList<CoveredStand> covered,
        IReadOnlyList<OpenFeedFlight> flights, IReadOnlyDictionary<long, Guid> departures, DateTimeOffset now) =>
        ProposalStandSuggester.Suggest(stands, held, rules, Requests(flights, departures, now), covered);

    /// <summary>
    /// The suggestion of each open flight of a visit, keyed by its public id: an arrival's own, and the same stand for the
    /// departure suggested with it, since the aircraft leaves from where it parked.
    /// </summary>
    public static IReadOnlyDictionary<Guid, StandSuggestion> ByVisit(IReadOnlyList<OpenFeedFlight> flights,
        IReadOnlyDictionary<long, Guid> departures, IReadOnlyDictionary<string, StandSuggestion> suggestions)
    {
        ArgumentNullException.ThrowIfNull(flights);
        ArgumentNullException.ThrowIfNull(departures);
        ArgumentNullException.ThrowIfNull(suggestions);
        var result = new Dictionary<Guid, StandSuggestion>();
        foreach (var arrival in flights.Where(item => item.Direction == FlightDirection.Arrival))
        {
            if (!suggestions.TryGetValue(arrival.PublicId.ToString(), out var suggestion)) continue;
            result[arrival.PublicId] = suggestion;
            if (departures.TryGetValue(arrival.Id, out var departureId)) result.TryAdd(departureId, suggestion);
        }
        return result;
    }
}
