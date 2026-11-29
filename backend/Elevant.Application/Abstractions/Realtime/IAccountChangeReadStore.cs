namespace Elevant.Application.Abstractions.Realtime;

/// <summary>Reads only the current account's still-authorized change hints.</summary>
public interface IAccountChangeReadStore
{
    /// <returns>A scoped page, or null when the actor is no longer authorized.</returns>
    Task<AccountChangePage?> ReadAsync(Guid accountId, long after, int limit,
        CancellationToken cancellationToken = default);

    /// <summary>Scopes mobile-only hints to the installation making this request.</summary>
    Task<AccountChangePage?> ReadAsync(Guid accountId, long after, int limit,
        Guid? installationId, CancellationToken cancellationToken = default);

    /// <summary>
    /// The sequence of the account's newest change written before <paramref name="createdBefore"/>, or 0 when there
    /// is none: a feed position only, so a fresh client starts at the present instead of the whole history. It reveals
    /// no change; the page read from it still rechecks the actor.
    /// </summary>
    Task<long> ReadStartAsync(Guid accountId, DateTimeOffset createdBefore,
        CancellationToken cancellationToken = default);
}

public sealed record AccountChangeData(
    Guid EventId,
    long Sequence,
    string Resource,
    Guid ResourceId,
    DateTimeOffset OccurredAt);

public sealed record AccountChangePage(
    IReadOnlyList<AccountChangeData> Changes,
    bool HasMore);
