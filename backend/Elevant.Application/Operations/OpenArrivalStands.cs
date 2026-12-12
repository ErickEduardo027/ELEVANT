using Elevant.Domain.Enumerations;

namespace Elevant.Application.Operations;

/// <summary>
/// An open flight of the provider's feed (a proposal nobody imported) as the stand suggestion reads it: its ids, its
/// direction, its scheduled and revised times at the station, the gate and terminal the provider announced and the size
/// of the aircraft type suggested for it.
/// </summary>
public sealed record OpenFeedFlight(long Id, Guid PublicId, FlightDirection Direction, DateTimeOffset ScheduledAt,
    DateTimeOffset? RevisedAt, string? Gate, string? Terminal, AircraftSizeCategory? AircraftSize);

/// <summary>
/// The stands suggested for the open arrivals of the feed (CN-28), one batch for the import form and for the map
/// (12 December 2026): each open arrival asks for a stand from its arrival (revised, else scheduled) to the departure
/// suggested with it (an hour when none is, or when that departure is not later), and
/// <see cref="ProposalStandSuggester"/> places them all in one pass, so two flights whose windows overlap are never
/// suggested the same stand, nor one the stands other flights hold or the combined-stand rules forbid. Pure and
/// deterministic: the same flights give the same stands, in whatever order they come.
/// </summary>
public static class OpenArrivalStands
{
    /// <summary>How long an arrival without a later suggested departure asks for its stand.</summary>
    public static TimeSpan DefaultStay { get; } = TimeSpan.FromHours(1);

    /// <summary>
    /// The request of each open arrival, keyed by its public id. <paramref name="departures"/> are the pairs the review
    /// suggests, from the arrival's internal id to its departure's public id.
    /// </summary>
    public static IReadOnlyList<StandRequest> Requests(IReadOnlyList<OpenFeedFlight> flights,
        IReadOnlyDictionary<long, Guid> departures)
    {
        ArgumentNullException.ThrowIfNull(flights);
        ArgumentNullException.ThrowIfNull(departures);
        var byPublicId = flights.GroupBy(item => item.PublicId).ToDictionary(group => group.Key, group => group.First());
        return flights.Where(item => item.Direction == FlightDirection.Arrival)
            .Select(arrival =>
            {
                var start = arrival.RevisedAt ?? arrival.ScheduledAt;
                var end = departures.TryGetValue(arrival.Id, out var departureId) &&
                          byPublicId.TryGetValue(departureId, out var departure)
                    ? departure.RevisedAt ?? departure.ScheduledAt
                    : start + DefaultStay;
                return new StandRequest(arrival.PublicId.ToString(), arrival.Gate, arrival.Terminal, arrival.AircraftSize,
                    start, end > start ? end : start + DefaultStay);
            }).ToArray();
    }

    /// <summary>The suggestion of each open arrival, keyed by its public id as text (the arrivals left without one apart).</summary>
    public static IReadOnlyDictionary<string, StandSuggestion> Suggest(IReadOnlyList<StandOption> stands,
        IReadOnlyList<HeldStand> held, IReadOnlyList<StandRule> rules, IReadOnlyList<OpenFeedFlight> flights,
        IReadOnlyDictionary<long, Guid> departures) =>
        ProposalStandSuggester.Suggest(stands, held, rules, Requests(flights, departures));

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
