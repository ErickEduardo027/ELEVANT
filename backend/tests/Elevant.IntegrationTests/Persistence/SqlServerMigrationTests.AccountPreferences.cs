using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Abstractions.Realtime;
using Elevant.Domain.Entities.Commercial;
using Elevant.Domain.Enumerations;
using Elevant.Persistence.Realtime;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// 10 December 2026 (ADR-0043): the layers of the OCC maps kept in the account, one row of
/// <c>iam.account_preferences</c> per account and key. A save is a command with its Idempotency-Key receipt and the
/// expected version; only the active account itself reads or saves its row, and the change is announced to it alone.
/// </summary>
public sealed partial class SqlServerMigrationTests
{
    private static readonly Guid PreferencesOccAccount = Guid.Parse("40000000-0000-7000-8000-000000000001");
    private static readonly Guid PreferencesHumanResourcesAccount = Guid.Parse("40000000-0000-7000-8000-000000000004");
    private static readonly Guid PreferencesContractsAccount = Guid.Parse("40000000-0000-7000-8000-000000000005");
    private static readonly Guid PreferencesFinanceAccount = Guid.Parse("40000000-0000-7000-8000-000000000006");
    private static readonly Guid PreferencesSuperAdministrator = Guid.Parse("40000000-0000-7000-8000-000000000007");
    private const string PreferencesSaveAction = "iam.preferences.occ_map_layers.save";
    private const string PreferencesMigration = "20261210155117_AddAccountPreferences";

    private static IReadOnlyDictionary<string, bool> PreferenceLayers(params (string Key, bool On)[] layers) =>
        layers.ToDictionary(layer => layer.Key, layer => layer.On, StringComparer.Ordinal);

    private static SaveOccMapLayerPreferencesInput PreferenceInput(string? expectedVersion,
        IReadOnlyDictionary<string, bool> general, params (string Screen, IReadOnlyDictionary<string, bool> Layers)[] screens) =>
        new(expectedVersion, general,
            screens.ToDictionary(screen => screen.Screen, screen => screen.Layers, StringComparer.Ordinal));

    [Fact]
    public async Task AccountPreferencesKeepOneCanonicalDocumentPerAccountUnderItsVersionAndKey()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        Task<MasterDataResult<OccMapLayerPreferencesData>> Preferences(
            Func<IAccountPreferencesStore, Task<MasterDataResult<OccMapLayerPreferencesData>>> action) =>
            RunScopedAsync(provider, services => action(services.GetRequiredService<IAccountPreferencesStore>()));
        long occ, humanResources;
        await using (var setup = CreateContext(database.ConnectionString))
        {
            occ = await setup.Users.Where(item => item.PublicId == PreferencesOccAccount).Select(item => item.Id)
                .SingleAsync(ct);
            humanResources = await setup.Users.Where(item => item.PublicId == PreferencesHumanResourcesAccount)
                .Select(item => item.Id).SingleAsync(ct);
        }

        // Nothing saved yet: empty scopes and no version.
        var empty = await Preferences(store => store.ReadOccMapLayersAsync(PreferencesOccAccount, ct));
        Assert.Null(empty.Failure);
        Assert.Equal((0, 0, (string?)null, (DateTimeOffset?)null),
            (empty.Value!.General.Count, empty.Value.Screens.Count, empty.Value.Version, empty.Value.UpdatedAt));

        // The first save carries no version; an empty screen is left out and the keys are kept in ordinal order.
        var key = Guid.NewGuid();
        var first = PreferenceInput(null, PreferenceLayers(("traffic.labels", false), ("rings", true)),
            ("monitoreo", PreferenceLayers(("weather.radar", true))), ("panorama", PreferenceLayers()));
        var saved = await Preferences(store => store.SaveOccMapLayersAsync(PreferencesOccAccount, first, key, ct));
        Assert.Null(saved.Failure);
        Assert.False(saved.Replayed);
        Assert.NotNull(saved.Value!.Version);
        Assert.NotNull(saved.Value.UpdatedAt);
        Assert.Equal(["rings", "traffic.labels"], saved.Value.General.Keys);
        Assert.Equal(["monitoreo"], saved.Value.Screens.Keys);
        await using (var check = CreateContext(database.ConnectionString))
        {
            var row = await check.AccountPreferences.AsNoTracking().SingleAsync(item => item.AccountId == occ, ct);
            Assert.Equal(("occ-map-layers", (short)1), (row.PreferenceKey, row.SchemaVersion));
            Assert.Equal(
                """{"general":{"rings":true,"traffic.labels":false},"screens":{"monitoreo":{"weather.radar":true}}}""",
                row.DocumentJson);
        }
        var read = (await Preferences(store => store.ReadOccMapLayersAsync(PreferencesOccAccount, ct))).Value!;
        Assert.Equal((saved.Value.Version, saved.Value.UpdatedAt), (read.Version, read.UpdatedAt));
        Assert.True(read.Screens["monitoreo"]["weather.radar"]);

        // The same key and body replay the first result; the same key with another body is a conflict.
        var replay = await Preferences(store => store.SaveOccMapLayersAsync(PreferencesOccAccount, first, key, ct));
        Assert.True(replay.Replayed);
        Assert.Equal(saved.Value.Version, replay.Value!.Version);
        Assert.Equal("idempotency_conflict", (await Preferences(store => store.SaveOccMapLayersAsync(PreferencesOccAccount,
            first with { General = PreferenceLayers(("rings", false)) }, key, ct))).Code);

        // A second «first» save and a stale version are version conflicts: the caller reads again and rebases.
        Assert.Equal("version_conflict", (await Preferences(store => store.SaveOccMapLayersAsync(PreferencesOccAccount,
            first, Guid.NewGuid(), ct))).Code);
        Assert.Equal("version_conflict", (await Preferences(store => store.SaveOccMapLayersAsync(PreferencesOccAccount,
            first with { ExpectedVersion = "AAAAAAAAAAA=" }, Guid.NewGuid(), ct))).Code);

        // With the version read, the whole set is replaced and the version moves on.
        var second = PreferenceInput(saved.Value.Version, PreferenceLayers(), ("posiciones", PreferenceLayers(("navaids", true))));
        var updated = await Preferences(store => store.SaveOccMapLayersAsync(PreferencesOccAccount, second, Guid.NewGuid(), ct));
        Assert.Null(updated.Failure);
        Assert.NotEqual(saved.Value.Version, updated.Value!.Version);
        Assert.Empty(updated.Value.General);
        Assert.Equal(["posiciones"], updated.Value.Screens.Keys);
        Assert.Equal("version_conflict", (await Preferences(store => store.SaveOccMapLayersAsync(PreferencesOccAccount,
            second, Guid.NewGuid(), ct))).Code);
        // The same document again keeps its version and announces nothing.
        var unchanged = await Preferences(store => store.SaveOccMapLayersAsync(PreferencesOccAccount,
            second with { ExpectedVersion = updated.Value.Version }, Guid.NewGuid(), ct));
        Assert.Equal(updated.Value.Version, unchanged.Value!.Version);

        // The store applies the rules itself; another account reads only its own (empty) layers.
        var invalid = await Preferences(store => store.SaveOccMapLayersAsync(PreferencesOccAccount,
            PreferenceInput(updated.Value.Version, PreferenceLayers(("Traffic", true)), ("mapa", PreferenceLayers())),
            Guid.NewGuid(), ct));
        Assert.Equal("invalid_preferences", invalid.Code);
        Assert.Equal(["invalid_layer_key", "unknown_screen"], invalid.Reasons!);
        Assert.Null((await Preferences(store => store.ReadOccMapLayersAsync(PreferencesHumanResourcesAccount, ct)))
            .Value!.Version);

        // An unknown or inactive account neither reads nor saves.
        Assert.Equal("forbidden", (await Preferences(store => store.ReadOccMapLayersAsync(Guid.NewGuid(), ct))).Code);
        await using (var disable = CreateContext(database.ConnectionString))
            await disable.Users.Where(item => item.PublicId == PreferencesFinanceAccount)
                .ExecuteUpdateAsync(setter => setter.SetProperty(item => item.Status, AccountLifecycleStatus.Disabled), ct);
        Assert.Equal("forbidden", (await Preferences(store => store.ReadOccMapLayersAsync(PreferencesFinanceAccount, ct))).Code);
        Assert.Equal("forbidden", (await Preferences(store => store.SaveOccMapLayersAsync(PreferencesFinanceAccount,
            PreferenceInput(null, PreferenceLayers()), Guid.NewGuid(), ct))).Code);

        // One receipt per accepted save (the replay and the refusals wrote none) and one hint per change, to its owner.
        await using (var check = CreateContext(database.ConnectionString))
        {
            Assert.Equal(3, await check.Set<FinancePricingCommand>().AsNoTracking()
                .CountAsync(item => item.Action == PreferencesSaveAction && item.ActorAccountId == occ, ct));
            var hints = (await check.OutboxMessages.AsNoTracking().Where(item =>
                        item.EventType == "account.changed.v1" && item.PayloadJson.Contains("\"account_preferences\""))
                    .ToArrayAsync(ct)).Select(AccountChangeOutboxWriter.Decode)
                .Where(item => item.Resource == "account_preferences").ToArray();
            Assert.Equal(2, hints.Length);
            Assert.All(hints, hint => Assert.Equal((occ, (long?)null), (hint.RecipientAccountId, hint.StationId)));
            var rowId = await check.AccountPreferences.AsNoTracking().Where(item => item.AccountId == occ)
                .Select(item => item.PublicId).SingleAsync(ct);
            Assert.All(hints, hint => Assert.Equal(rowId, hint.ResourceId));

            // The feed delivers the hint to the owner and to nobody else.
            while ((await RunScopedAsync(provider, services => services.GetRequiredService<IAccountChangeDispatcherStore>()
                       .DispatchPendingAsync(100, ct))).Count > 0)
            {
            }
            var own = await PreferenceFeedAsync(provider, PreferencesOccAccount, ct);
            Assert.Equal(2, own.Count(item => item.Resource == "account_preferences" && item.ResourceId == rowId));
            foreach (var other in new[] { PreferencesHumanResourcesAccount, PreferencesSuperAdministrator })
                Assert.DoesNotContain(await PreferenceFeedAsync(provider, other, ct),
                    item => item.Resource == "account_preferences");
            Assert.Equal(2, await check.AccountChanges.AsNoTracking()
                .CountAsync(item => item.Resource == "account_preferences", ct));
            Assert.False(await check.AccountChanges.AsNoTracking()
                .AnyAsync(item => item.Resource == "account_preferences" && item.RecipientAccountId != occ, ct));

            // The checks refuse what the store never writes: another key, schema 0, text that is not JSON or is too long.
            const string insert = "INSERT INTO [iam].[account_preferences] " +
                "([account_id], [preference_key], [schema_version], [document_json]) VALUES ({0}, {1}, {2}, {3});";
            foreach (var (preferenceKey, schema, document) in new (string, short, string)[]
                     {
                         ("other-layers", 1, "{}"),
                         ("occ-map-layers", 0, "{}"),
                         ("occ-map-layers", 1, "not json"),
                         ("occ-map-layers", 1, $"{{\"x\":\"{new string('a', 12_000)}\"}}"),
                     })
            {
                var refused = await Assert.ThrowsAsync<SqlException>(() => check.Database.ExecuteSqlRawAsync(insert,
                    new object[] { humanResources, preferenceKey, schema, document }, ct));
                Assert.Equal(547, refused.Number);
            }
            // A second row for the same account and key is refused by the unique index.
            var duplicate = await Assert.ThrowsAsync<SqlException>(() => check.Database.ExecuteSqlRawAsync(insert,
                new object[] { occ, "occ-map-layers", (short)1, "{}" }, ct));
            Assert.Equal(2601, duplicate.Number);
            Assert.Equal(1, await check.AccountPreferences.AsNoTracking().CountAsync(ct));

            // The migration only adds the table: back to the previous schema with every seeded row, and up again.
            async Task<bool> TableAsync() => await check.Database.SqlQuery<int>(
                $"SELECT COUNT(*) AS Value FROM sys.tables WHERE object_id = OBJECT_ID(N'iam.account_preferences')")
                .SingleAsync(ct) == 1;
            var chain = check.Database.GetMigrations().ToArray();
            var previous = chain[Array.IndexOf(chain, PreferencesMigration) - 1];
            var accounts = await check.Users.CountAsync(ct);
            await check.GetService<IMigrator>().MigrateAsync(previous, ct);
            Assert.False(await TableAsync());
            Assert.Equal(accounts, await check.Users.CountAsync(ct));
            await check.GetService<IMigrator>().MigrateAsync(PreferencesMigration, ct);
            Assert.True(await TableAsync());
            Assert.Equal(0, await check.AccountPreferences.AsNoTracking().CountAsync(ct));
        }
        Assert.Null((await Preferences(store => store.ReadOccMapLayersAsync(PreferencesOccAccount, ct))).Value!.Version);
    }

    [Fact]
    public async Task AccountPreferencesTwoFirstSavesAtOnceLeaveOneRowAndAVersionConflict()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);

        foreach (var account in new[]
                 {
                     PreferencesOccAccount, PreferencesHumanResourcesAccount, PreferencesContractsAccount,
                     PreferencesFinanceAccount,
                 })
        {
            // Two tabs that never read a version save at the same time: the unique index keeps one row.
            var results = await Task.WhenAll(
                RunScopedAsync(provider, services => services.GetRequiredService<IAccountPreferencesStore>()
                    .SaveOccMapLayersAsync(account, PreferenceInput(null, PreferenceLayers(("rings", true))), Guid.NewGuid(),
                        ct)),
                RunScopedAsync(provider, services => services.GetRequiredService<IAccountPreferencesStore>()
                    .SaveOccMapLayersAsync(account, PreferenceInput(null, PreferenceLayers(("rings", false))),
                        Guid.NewGuid(), ct)));

            var winner = Assert.Single(results, result => result.Failure is null);
            var loser = Assert.Single(results, result => result.Failure is not null);
            Assert.Equal((MasterDataFailure.Conflict, "version_conflict"), (loser.Failure!.Value, loser.Code));
            var stored = (await RunScopedAsync(provider, services => services.GetRequiredService<IAccountPreferencesStore>()
                .ReadOccMapLayersAsync(account, ct))).Value!;
            Assert.Equal((winner.Value!.Version, winner.Value.General["rings"]), (stored.Version, stored.General["rings"]));
        }
        await using var check = CreateContext(database.ConnectionString);
        Assert.Equal(4, await check.AccountPreferences.AsNoTracking().CountAsync(ct));
        Assert.Equal(4, await check.Set<FinancePricingCommand>().AsNoTracking()
            .CountAsync(item => item.Action == PreferencesSaveAction, ct));
    }

    /// <summary>Every change the account's feed delivers, page by page (none when it may not read a feed).</summary>
    private static async Task<List<AccountChangeData>> PreferenceFeedAsync(IServiceProvider provider, Guid account,
        CancellationToken ct)
    {
        var changes = new List<AccountChangeData>();
        var after = 0L;
        while (true)
        {
            var page = await RunScopedAsync(provider, services => services.GetRequiredService<IAccountChangeReadStore>()
                .ReadAsync(account, after, 100, ct));
            if (page is null) return changes;
            changes.AddRange(page.Changes);
            if (!page.HasMore || page.Changes.Count == 0) return changes;
            after = page.Changes[^1].Sequence;
        }
    }
}
