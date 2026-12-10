using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Identity.Preferences;
using Elevant.Domain.Entities.Identity;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Persistence;
using Elevant.Persistence.Commercial;
using Elevant.Persistence.Operations;
using Elevant.Persistence.Realtime;
using Microsoft.EntityFrameworkCore;
using Step = Elevant.Persistence.Operations.MasterDataCommand.Step;

namespace Elevant.Persistence.Identity;

/// <summary>
/// The personal preferences of an account (10 December 2026, ADR-0043), today the layers of the OCC maps: one row of
/// <c>iam.account_preferences</c> per account and key with its canonical document. Only the active account itself
/// reads or saves its row (<c>forbidden</c> otherwise). A save uses the master-data command pattern
/// (<see cref="MasterDataCommand"/>: Idempotency-Key receipt, expected version, serializable transaction); it is
/// interface state, so it writes no audit entry, and it announces <c>account_preferences</c> to the owner only, in the
/// same transaction, for its other tabs and devices to read the layers again.
/// </summary>
internal sealed class EfAccountPreferencesStore(ElevantDbContext context, TimeProvider timeProvider)
    : IAccountPreferencesStore
{
    private const string SaveAction = "iam.preferences.occ_map_layers.save";
    private const string ChangeResource = "account_preferences";
    private const string VersionConflict = "version_conflict";

    public async Task<MasterDataResult<OccMapLayerPreferencesData>> ReadOccMapLayersAsync(Guid accountId,
        CancellationToken cancellationToken = default)
    {
        if (await ActiveAccountAsync(accountId, cancellationToken) is not { } account) return Forbidden();
        var row = await context.AccountPreferences.AsNoTracking()
            .SingleOrDefaultAsync(item => item.AccountId == account &&
                item.PreferenceKey == OccMapLayerPreferencesRules.PreferenceKey, cancellationToken);
        return MasterDataResult<OccMapLayerPreferencesData>.Success(row is null
            ? OccMapLayerPreferencesData.Empty
            : Data(row));
    }

    public async Task<MasterDataResult<OccMapLayerPreferencesData>> SaveOccMapLayersAsync(Guid accountId,
        SaveOccMapLayerPreferencesInput input, Guid idempotencyKey, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(input);
        if (await ActiveAccountAsync(accountId, cancellationToken) is not { } account) return Forbidden();
        if (idempotencyKey == Guid.Empty)
            return MasterDataResult<OccMapLayerPreferencesData>.Failed(MasterDataFailure.Invalid,
                "idempotency_key_required");
        var check = OccMapLayerPreferencesRules.Check(input);
        if (check.Document is not { } document)
            return MasterDataResult<OccMapLayerPreferencesData>.Failed(MasterDataFailure.Invalid,
                OccMapLayerPreferencesRules.InvalidCode, check.Reasons);
        var expected = input.ExpectedVersion;
        var hash = CommercialCommandReceipts.Hash(new { expected, document = document.Json });
        var now = Now();
        return await MasterDataCommand.RunAsync(context, idempotencyKey, account, SaveAction, hash, VersionConflict,
            now, async () =>
            {
                var row = await context.AccountPreferences.SingleOrDefaultAsync(item => item.AccountId == account &&
                    item.PreferenceKey == OccMapLayerPreferencesRules.PreferenceKey, cancellationToken);
                if (row is null)
                {
                    // The first save reads no version; a concurrent first save loses on the unique index.
                    if (expected is not null) return Step.Fail(MasterDataFailure.Conflict, VersionConflict);
                    row = new AccountPreference
                    {
                        PublicId = Guid.CreateVersion7(), AccountId = account,
                        PreferenceKey = OccMapLayerPreferencesRules.PreferenceKey,
                        SchemaVersion = OccMapLayerPreferencesRules.SchemaVersion, DocumentJson = document.Json,
                        CreatedAt = now, UpdatedAt = now,
                    };
                    context.AccountPreferences.Add(row);
                }
                else
                {
                    if (expected is null || MasterDataCommand.Version(row.RowVersion) != expected)
                        return Step.Fail(MasterDataFailure.Conflict, VersionConflict);
                    // The same document keeps its version: nothing changes and nobody is told.
                    if (row.SchemaVersion == OccMapLayerPreferencesRules.SchemaVersion &&
                        string.Equals(row.DocumentJson, document.Json, StringComparison.Ordinal))
                        return Step.Done(row.PublicId);
                    context.Entry(row).Property(item => item.RowVersion).OriginalValue = Convert.FromBase64String(expected);
                    (row.SchemaVersion, row.DocumentJson, row.UpdatedAt) =
                        (OccMapLayerPreferencesRules.SchemaVersion, document.Json, now);
                }
                AccountChangeOutboxWriter.Add(context, account, null, ChangeResource, row.PublicId, now);
                await context.SaveChangesAsync(cancellationToken);
                return Step.Done(row.PublicId);
            }, id => AnswerAsync(account, id), cancellationToken);
    }

    /// <summary>The row a save wrote (or its replay names), always the owner's.</summary>
    private async Task<OccMapLayerPreferencesData?> AnswerAsync(long account, Guid id)
    {
        var row = await context.AccountPreferences.AsNoTracking()
            .SingleOrDefaultAsync(item => item.PublicId == id && item.AccountId == account);
        return row is null ? null : Data(row);
    }

    private static OccMapLayerPreferencesData Data(AccountPreference row)
    {
        var document = OccMapLayerPreferencesRules.Parse(row.DocumentJson);
        return new OccMapLayerPreferencesData(document.General, document.Screens,
            MasterDataCommand.Version(row.RowVersion), row.UpdatedAt);
    }

    /// <summary>The internal key of the account when it exists and is active; null otherwise.</summary>
    private async Task<long?> ActiveAccountAsync(Guid accountId, CancellationToken cancellationToken) =>
        accountId == Guid.Empty
            ? null
            : await context.Users.AsNoTracking()
                .Where(user => user.PublicId == accountId && user.Status == AccountLifecycleStatus.Active)
                .Select(user => (long?)user.Id)
                .SingleOrDefaultAsync(cancellationToken);

    private static MasterDataResult<OccMapLayerPreferencesData> Forbidden() =>
        MasterDataResult<OccMapLayerPreferencesData>.Failed(MasterDataFailure.Forbidden, "forbidden");

    private DateTimeOffset Now()
    {
        var value = timeProvider.GetUtcNow();
        return new DateTimeOffset(value.UtcTicks - value.UtcTicks % TimeSpan.TicksPerMillisecond, TimeSpan.Zero);
    }
}
