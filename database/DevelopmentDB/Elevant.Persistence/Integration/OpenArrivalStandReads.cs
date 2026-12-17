using Elevant.Application.Common;
using Elevant.Application.Integration;
using Elevant.Application.Integration.DemoFlights;
using Elevant.Application.Operations;
using Elevant.Domain.Entities.Integration;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Persistence;
using Elevant.Persistence.Operations;
using Microsoft.EntityFrameworkCore;

namespace Elevant.Persistence.Integration;

/// <summary>
/// CN-28: the stands suggested for the open arrivals of the feed, read the one way the import form
/// (<see cref="EfOccFlightFeedStore"/>) and the map's flights (<see cref="EfOccMapFlightStore"/>) share, so the map shows
/// the stand the form preselects (Erick's decision 1 of 12 December 2026; review of that note):
/// <list type="bullet">
/// <item>One batch, whatever the reader reads: every open proposal of the station that OCC's review shows
/// (<see cref="FlightFeedVisibility.ShownAsync"/>: «Con contrato» and «Charter» together), from <see cref="DaysBack"/>
/// days before the station's today (or the date read, when earlier) to the last date read. The suggester places the
/// arrivals in the order of their windows and a later one never changes an earlier one's stand, so two readers at the
/// same instant agree on every flight both read.</item>
/// <item>The departures paired with them, per day (<see cref="EfOccFlightFeedStore.SuggestDepartures"/>).</item>
/// <item>The size of the type suggested from the provider's model and the airline's history at the station before the
/// flight's own day (<see cref="AircraftTypeSuggester"/> without the live aircraft, which the map does not read).</item>
/// <item>One set of suggestion inputs (<see cref="StandAvailability.SuggestionInputsAsync"/>: the station's stands, the
/// stands other flights hold, the combined-stand rules and the stands agents cover) and one batch of
/// <see cref="OpenArrivalStands"/>, the demo flights' stands first (17 December 2026).</item>
/// </list>
/// </summary>
internal static class OpenArrivalStandReads
{
    /// <summary>
    /// How many days before the station's today every batch starts: the map reads at most a day back
    /// (<c>GetOccMapFlightsHandler.MaxHoursBack</c>) and the day before it, which a turnaround dated by its arrival can
    /// still hold.
    /// </summary>
    public const int DaysBack = 2;

    /// <summary>The open flights of the batch, the departure paired with each arrival, the suggestions and the stands.</summary>
    public sealed record Batch(IReadOnlyList<OpenFeedFlight> Flights, IReadOnlyDictionary<long, Guid> Departures,
        IReadOnlyDictionary<string, StandSuggestion> Suggestions, IReadOnlyList<StandOption> Stands)
    {
        public static Batch Empty { get; } =
            new([], new Dictionary<long, Guid>(), new Dictionary<string, StandSuggestion>(), []);
    }

    /// <summary>
    /// The batch of the station whose reader reads the dates from <paramref name="firstDate"/> to
    /// <paramref name="lastDate"/> at <paramref name="now"/>. Nothing more is read when no open arrival is shown.
    /// </summary>
    public static async Task<Batch> SuggestAsync(ElevantDbContext context, long stationId, string timeZone,
        DateOnly firstDate, DateOnly lastDate, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var earliest = BusinessCalendar.Today(now, timeZone).AddDays(-DaysBack);
        var from = firstDate < earliest ? firstDate : earliest;
        var open = await context.Set<ExternalFlightProposal>().AsNoTracking()
            .Where(proposal => proposal.StationId == stationId && proposal.OperationDate >= from &&
                               proposal.OperationDate <= lastDate &&
                               proposal.Status == ExternalFlightProposalStatus.Proposed)
            .OrderBy(proposal => proposal.ScheduledAt).ThenBy(proposal => proposal.FlightNumber)
            .ToArrayAsync(cancellationToken);
        if (!open.Any(proposal => proposal.Direction == FlightDirection.Arrival)) return Batch.Empty;
        var shown = await FlightFeedVisibility.ShownAsync(context, stationId,
            open.Select(proposal => proposal.OperationDate).Distinct().ToArray(), cancellationToken);
        open = open.Where(proposal => shown(proposal.AirlineId, proposal.OperationDate)).ToArray();
        if (!open.Any(proposal => proposal.Direction == FlightDirection.Arrival)) return Batch.Empty;

        // The review pairs the open proposals of one day.
        var departures = open.GroupBy(proposal => proposal.OperationDate)
            .SelectMany(day => EfOccFlightFeedStore.SuggestDepartures(day.ToArray()))
            .ToDictionary(pair => pair.Key, pair => pair.Value);

        var types = await AircraftTypeCandidatesAsync(context, cancellationToken);
        var arrivals = open.Where(proposal => proposal.Direction == FlightDirection.Arrival).ToArray();
        var history = new Dictionary<(DateOnly Date, long AirlineId), IReadOnlyDictionary<Guid, int>>();
        foreach (var day in arrivals
                     .Where(proposal => AircraftModelMatcher.Suggest(proposal.AircraftModel, types) is null &&
                                        AircraftModelMatcher.Family(proposal.AircraftModel, types).Count > 0)
                     .GroupBy(proposal => proposal.OperationDate))
        {
            var airlines = day.Select(proposal => proposal.AirlineId).Distinct().ToArray();
            foreach (var (airlineId, flown) in await TypeHistoryAsync(context, stationId, day.Key, airlines,
                         cancellationToken))
                history[(day.Key, airlineId)] = flown;
        }
        AircraftSizeCategory? SizeOf(ExternalFlightProposal proposal) =>
            AircraftTypeSuggester.Suggest(null, proposal.AircraftModel, types,
                    history.GetValueOrDefault((proposal.OperationDate, proposal.AirlineId))) is { } suggestion
                ? types.FirstOrDefault(type => type.Id == suggestion.TypeId)?.Size
                : null;

        var flights = open.Select(proposal => proposal.Direction == FlightDirection.Arrival
                ? Flight(proposal, SizeOf(proposal), Landed(proposal, now))
                : Flight(proposal, null, false))
            .ToArray();
        var requests = OpenArrivalStands.Requests(flights, departures, now);
        var (stands, held, rules, covered) = await StandAvailability.SuggestionInputsAsync(context, stationId,
            requests.Min(item => item.StartsAt), requests.Max(item => item.EndsAt), cancellationToken);
        return new Batch(flights, departures, ProposalStandSuggester.Suggest(stands, held, rules, requests, covered),
            stands);
    }

    /// <summary>
    /// An open proposal as the suggestion reads it; a demo flight's (ADR-0041) has priority on its gate, the stand OCC chose
    /// when it fired it.
    /// </summary>
    public static OpenFeedFlight Flight(ExternalFlightProposal proposal, AircraftSizeCategory? aircraftSize, bool landed) =>
        new(proposal.Id, proposal.PublicId, proposal.Direction, proposal.ScheduledAt, proposal.RevisedAt, proposal.Gate,
            proposal.Terminal, aircraftSize, landed, proposal.Provider == DemoFlightProvider.Name);

    /// <summary>
    /// Whether the provider confirmed an open arrival's landing: a runway time it no longer expects
    /// (<see cref="ProviderRunwayTimes.Actual"/>, judged when it said it) or the word «Arrived».
    /// </summary>
    public static bool Landed(ExternalFlightProposal proposal, DateTimeOffset now)
    {
        if (proposal.Direction != FlightDirection.Arrival) return false;
        var judgedAt = proposal.Provider == DemoFlightProvider.Name
            ? now
            : ProviderRunwayTimes.JudgedAt(proposal.LastSeenAt, now);
        return ProviderRunwayTimes.Actual(proposal.Direction, proposal.ProviderStatus, proposal.RevisedAt,
                   proposal.RunwayAt, judgedAt) is not null ||
               ProviderRunwayTimes.Says(proposal.Direction, proposal.ProviderStatus) == ProviderRunwayTimes.Saying.Happened;
    }

    /// <summary>The active aircraft types with their size, which the type and the stand suggestions read (CN-28).</summary>
    public static async Task<AircraftTypeCandidate[]> AircraftTypeCandidatesAsync(ElevantDbContext context,
        CancellationToken cancellationToken) =>
        await context.AircraftTypes.AsNoTracking().Where(type => type.IsActive)
            .Select(type => new AircraftTypeCandidate(type.PublicId, type.IcaoCode, type.Manufacturer, type.Model,
                type.SizeCategory))
            .ToArrayAsync(cancellationToken);

    /// <summary>
    /// CN-28: the flights each airline operated at the station by aircraft type in the last
    /// <see cref="AircraftTypeSuggester.HistoryDays"/> days before the date, cancelled flights apart.
    /// </summary>
    public static async Task<IReadOnlyDictionary<long, IReadOnlyDictionary<Guid, int>>> TypeHistoryAsync(
        ElevantDbContext context, long stationId, DateOnly date, long[] airlineIds, CancellationToken cancellationToken)
    {
        if (airlineIds.Length == 0) return new Dictionary<long, IReadOnlyDictionary<Guid, int>>();
        var since = date.AddDays(-AircraftTypeSuggester.HistoryDays);
        var rows = await (from turnaround in context.Turnarounds.AsNoTracking()
                          join type in context.AircraftTypes.AsNoTracking() on turnaround.AircraftTypeId equals (long?)type.Id
                          where turnaround.StationId == stationId && airlineIds.Contains(turnaround.AirlineId) &&
                                turnaround.OperationDate >= since && turnaround.OperationDate < date &&
                                turnaround.CurrentStatus != TurnaroundStatus.Cancelled
                          group turnaround by new { turnaround.AirlineId, type.PublicId } into flights
                          select new { flights.Key.AirlineId, flights.Key.PublicId, Flights = flights.Count() })
            .ToArrayAsync(cancellationToken);
        return rows.GroupBy(row => row.AirlineId).ToDictionary(group => group.Key,
            group => (IReadOnlyDictionary<Guid, int>)group.ToDictionary(row => row.PublicId, row => row.Flights));
    }
}
