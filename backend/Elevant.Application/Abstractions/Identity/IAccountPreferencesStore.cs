using Elevant.Application.Abstractions.Operations;

namespace Elevant.Application.Abstractions.Identity;

/// <summary>
/// The layers of the OCC maps a person keeps in their account (10 December 2026, ADR-0043): a general set for every
/// screen and one per screen (<c>panorama</c>, <c>monitoreo</c>, <c>posiciones</c>, <c>planificacion</c>), each a layer
/// key and whether it is on. <see cref="Version"/> is the row's version in base64, the expected version of the next
/// save, and null with <see cref="UpdatedAt"/> while the account has saved nothing.
/// </summary>
public sealed record OccMapLayerPreferencesData(
    IReadOnlyDictionary<string, bool> General,
    IReadOnlyDictionary<string, IReadOnlyDictionary<string, bool>> Screens,
    string? Version,
    DateTimeOffset? UpdatedAt)
{
    /// <summary>What an account that never saved its layers reads: no choice anywhere and no version.</summary>
    public static OccMapLayerPreferencesData Empty { get; } = new(
        new Dictionary<string, bool>(StringComparer.Ordinal),
        new Dictionary<string, IReadOnlyDictionary<string, bool>>(StringComparer.Ordinal), null, null);
}

/// <summary>
/// The whole set of layers to keep: it replaces what the account saved before. <see cref="ExpectedVersion"/> is the
/// version the caller read, or null when it read none (the first save of the account). Both scopes are required, even
/// empty; the rules of <c>OccMapLayerPreferencesRules</c> decide what is valid.
/// </summary>
public sealed record SaveOccMapLayerPreferencesInput(
    string? ExpectedVersion,
    IReadOnlyDictionary<string, bool>? General,
    IReadOnlyDictionary<string, IReadOnlyDictionary<string, bool>>? Screens);

/// <summary>
/// The personal preferences of the caller's own account (10 December 2026): only an active account reads or saves
/// them (<c>forbidden</c> otherwise), and never another account's. A save is a command with its Idempotency-Key and
/// the expected version (<c>version_conflict</c> when the account saved something else meanwhile).
/// </summary>
public interface IAccountPreferencesStore
{
    /// <summary>The layers the account saved, or <see cref="OccMapLayerPreferencesData.Empty"/>.</summary>
    Task<MasterDataResult<OccMapLayerPreferencesData>> ReadOccMapLayersAsync(Guid accountId,
        CancellationToken cancellationToken = default);

    /// <summary>Replaces the layers of the account and answers them as stored, with their new version.</summary>
    Task<MasterDataResult<OccMapLayerPreferencesData>> SaveOccMapLayersAsync(Guid accountId,
        SaveOccMapLayerPreferencesInput input, Guid idempotencyKey, CancellationToken cancellationToken = default);
}
