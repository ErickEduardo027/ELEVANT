using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Abstractions.Operations;

namespace Elevant.Application.Identity.Preferences;

/// <summary>
/// Saves the layers of the OCC maps in the caller's own account (10 December 2026). Checked in this order before the
/// store runs: an account from the session (<c>forbidden</c>), an Idempotency-Key (<c>idempotency_key_required</c>)
/// and a document the rules accept (<c>invalid_preferences</c> with its reasons). The store keeps the canonical
/// document under the expected version (<c>version_conflict</c>) and answers a repeated key with the first result.
/// </summary>
public sealed class SaveOccMapLayerPreferencesHandler(IAccountPreferencesStore store)
{
    public async Task<MasterDataResult<OccMapLayerPreferencesData>> HandleAsync(Guid accountId,
        SaveOccMapLayerPreferencesInput input, Guid idempotencyKey, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(input);
        if (accountId == Guid.Empty)
            return MasterDataResult<OccMapLayerPreferencesData>.Failed(MasterDataFailure.Forbidden, "forbidden");
        if (idempotencyKey == Guid.Empty)
            return MasterDataResult<OccMapLayerPreferencesData>.Failed(MasterDataFailure.Invalid,
                "idempotency_key_required");
        var check = OccMapLayerPreferencesRules.Check(input);
        if (check.Document is not { } document)
            return MasterDataResult<OccMapLayerPreferencesData>.Failed(MasterDataFailure.Invalid,
                OccMapLayerPreferencesRules.InvalidCode, check.Reasons);
        // The store receives the canonical scopes; it checks them again, so no caller can keep anything else.
        return await store.SaveOccMapLayersAsync(accountId,
            new SaveOccMapLayerPreferencesInput(input.ExpectedVersion, document.General, document.Screens),
            idempotencyKey, cancellationToken);
    }
}
