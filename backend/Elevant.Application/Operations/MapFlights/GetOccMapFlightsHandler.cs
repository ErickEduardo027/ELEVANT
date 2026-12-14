using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Operations.AirPicture;

namespace Elevant.Application.Operations.MapFlights;

/// <summary>
/// <c>GET occ/map/flights</c> (ADR-0042, contracts 1.3): the ELEVANT flights of a station for the map, from
/// <c>hoursBack</c> hours before now to <c>hoursAhead</c> hours after it. Any map reader of the station reads them,
/// proposals and milestone times included; no station has to be the one with live traffic.
/// <para>
/// 12 December 2026: with <c>suggestedStands</c> the open proposals of the feed also carry the stand the import form
/// preselects (CN-28) and the station's terminal the provider announced, whether or not the reader can import. Without it
/// the rows are the previous ones: a web published before the change checks every key of a row and allows a suggested
/// stand on a demo flight only, so it reads the map as before.
/// </para>
/// </summary>
public sealed class GetOccMapFlightsHandler(IActorContextResolver actorResolver, IOccMapFlightStore store,
    TimeProvider timeProvider)
{
    /// <summary>Hours before now the window starts at when the query does not say.</summary>
    public const int DefaultHoursBack = 2;

    /// <summary>The window never starts earlier than this many hours before now.</summary>
    public const int MaxHoursBack = 24;

    /// <summary>Hours after now the window ends at when the query does not say.</summary>
    public const int DefaultHoursAhead = 12;

    /// <summary>The window always reaches at least this many hours after now.</summary>
    public const int MinHoursAhead = 1;

    /// <summary>The window never ends later than this many hours after now.</summary>
    public const int MaxHoursAhead = 36;

    /// <summary>The rows as before 12 December 2026, without the open proposals' suggested stands and terminals.</summary>
    public Task<OccMapResult<OccMapFlightsData>> HandleAsync(Guid accountId, Guid stationId, int? hoursBack,
        int? hoursAhead, CancellationToken cancellationToken = default) =>
        HandleAsync(accountId, stationId, hoursBack, hoursAhead, suggestedStands: false, cancellationToken);

    /// <param name="accountId">The account of the session.</param>
    /// <param name="stationId">The station whose flights are read.</param>
    /// <param name="hoursBack">0 to 24; 2 when absent.</param>
    /// <param name="hoursAhead">1 to 36; 12 when absent.</param>
    /// <param name="suggestedStands">The open proposals carry their suggested stand and announced terminal.</param>
    /// <param name="cancellationToken">The request's cancellation.</param>
    public async Task<OccMapResult<OccMapFlightsData>> HandleAsync(Guid accountId, Guid stationId, int? hoursBack,
        int? hoursAhead, bool suggestedStands, CancellationToken cancellationToken = default)
    {
        if (accountId == Guid.Empty) return OccMapResult.Failed<OccMapFlightsData>(OccMapFailure.Unauthorized);
        var back = hoursBack ?? DefaultHoursBack;
        var ahead = hoursAhead ?? DefaultHoursAhead;
        if (stationId == Guid.Empty || back is < 0 or > MaxHoursBack || ahead is < MinHoursAhead or > MaxHoursAhead)
            return OccMapResult.Failed<OccMapFlightsData>(OccMapFailure.InvalidRequest);

        var actor = await actorResolver.ResolveAsync(accountId, cancellationToken);
        if (OccMapAccess.Check(actor, accountId, stationId, requiredStationCode: null) is { } failure)
            return OccMapResult.Failed<OccMapFlightsData>(failure);

        var now = timeProvider.GetUtcNow();
        var data = await store.ListAsync(stationId, now.AddHours(-back), now.AddHours(ahead), now, cancellationToken);
        if (data is null) return OccMapResult.Failed<OccMapFlightsData>(OccMapFailure.NotFound);
        return OccMapResult.Success(suggestedStands ? data : WithoutSuggestions(data));
    }

    /// <summary>
    /// The rows a reader that did not ask for the suggestions gets: an open proposal of the feed without its suggested
    /// stand, and no row with a terminal. A demo flight keeps the stand it was triggered for. The same rows when none has
    /// either.
    /// </summary>
    public static OccMapFlightsData WithoutSuggestions(OccMapFlightsData data)
    {
        ArgumentNullException.ThrowIfNull(data);
        if (!data.Flights.Any(flight => flight.TerminalCode is not null ||
                                        (!flight.IsDemo && flight.SuggestedStandCode is not null)))
            return data;
        return data with
        {
            Flights = data.Flights.Select(flight => flight with
            {
                SuggestedStandCode = flight.IsDemo ? flight.SuggestedStandCode : null, TerminalCode = null,
            }).ToArray(),
        };
    }
}
