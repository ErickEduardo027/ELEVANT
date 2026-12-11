using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Abstractions.Operations;

namespace Elevant.Application.Identity.Preferences;

/// <summary>
/// «Capas» of the OCC maps (10 December 2026): what the caller's own account saved. The account always comes from the
/// session, never from the request, so nobody reads another person's layers.
/// </summary>
public sealed class GetOccMapLayerPreferencesHandler(IAccountPreferencesStore store)
{
    public Task<MasterDataResult<OccMapLayerPreferencesData>> HandleAsync(Guid accountId,
        CancellationToken cancellationToken = default) =>
        accountId == Guid.Empty
            ? Task.FromResult(MasterDataResult<OccMapLayerPreferencesData>.Failed(MasterDataFailure.Forbidden, "forbidden"))
            : store.ReadOccMapLayersAsync(accountId, cancellationToken);
}
