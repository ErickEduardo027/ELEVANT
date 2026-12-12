using Elevant.Application.Operations;
using Elevant.Domain.Entities.Integration;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Persistence;
using Elevant.Persistence.Operations;

namespace Elevant.Persistence.Integration;

/// <summary>
/// CN-28: the stands suggested for the open arrivals of the feed, read the one way the import form
/// (<see cref="EfOccFlightFeedStore"/>) and the map's flights (<see cref="EfOccMapFlightStore"/>) share: one set of
/// suggestion inputs per read (<see cref="StandAvailability.SuggestionInputsAsync"/>: the station's stands, the stands
/// other flights hold and the combined-stand rules) for the span of every request, and one pass of
/// <see cref="OpenArrivalStands"/>.
/// </summary>
internal static class OpenArrivalStandReads
{
    /// <summary>An open proposal as the suggestion reads it, with the size of the aircraft type suggested for it.</summary>
    public static OpenFeedFlight Flight(ExternalFlightProposal proposal, AircraftSizeCategory? aircraftSize) =>
        new(proposal.Id, proposal.PublicId, proposal.Direction, proposal.ScheduledAt, proposal.RevisedAt, proposal.Gate,
            proposal.Terminal, aircraftSize);

    /// <summary>
    /// The suggestion of each open arrival of <paramref name="flights"/> (keyed by its public id as text) and the stands
    /// the station offers; nothing is read when no flight is an arrival.
    /// </summary>
    public static async Task<(IReadOnlyDictionary<string, StandSuggestion> Suggestions, IReadOnlyList<StandOption> Stands)>
        SuggestAsync(ElevantDbContext context, long stationId, IReadOnlyList<OpenFeedFlight> flights,
            IReadOnlyDictionary<long, Guid> departures, CancellationToken cancellationToken)
    {
        var requests = OpenArrivalStands.Requests(flights, departures);
        if (requests.Count == 0) return (new Dictionary<string, StandSuggestion>(), []);
        var (stands, held, rules) = await StandAvailability.SuggestionInputsAsync(context, stationId,
            requests.Min(item => item.StartsAt), requests.Max(item => item.EndsAt), cancellationToken);
        return (ProposalStandSuggester.Suggest(stands, held, rules, requests), stands);
    }
}
