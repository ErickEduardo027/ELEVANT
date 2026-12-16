using Elevant.Application.Abstractions.Operations;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// Hallazgo 3 del 15 de diciembre de 2026: <c>ref.aircraft_types.mtow_kg</c>, the MTOW OCC gives a type and the tablet
/// offers as the flight's. The Development seed gives it to the types it inserts; OCC sets, keeps or clears it in
/// «Datos maestros»; the column is nullable, so the migration only adds it.
/// </summary>
public sealed partial class SqlServerMigrationTests
{
    private const string AircraftTypeMtowMigration = "20261216051443_AircraftTypeMtow";
    private static readonly Guid AircraftTypeMtowRampAgent = Guid.Parse("40000000-0000-7000-8000-000000000002");

    [Fact]
    public async Task AircraftTypeMtowIsSeededKeptByOccAndOfferedToTheTablet()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        Task<T> Run<T>(Func<IOccMasterDataStore, Task<T>> action) =>
            RunScopedAsync(provider, services => action(services.GetRequiredService<IOccMasterDataStore>()));

        // A clean database: the seeded types carry their manufacturer's MTOW.
        await using (var check = CreateContext(database.ConnectionString))
        {
            var seeded = await check.AircraftTypes.AsNoTracking().Where(item => item.IcaoCode == "A320" || item.IcaoCode == "A333")
                .ToDictionaryAsync(item => item.IcaoCode.Trim(), item => item.MtowKg, ct);
            Assert.Equal(78_000, seeded["A320"]);
            Assert.Equal(242_000, seeded["A333"]);
        }

        // The tablet's catalog reads it.
        var ramp = await RunScopedAsync(provider, services => services.GetRequiredService<IRampReferenceStore>()
            .ListAircraftTypesAsync(AircraftTypeMtowRampAgent, ct));
        Assert.Equal(78_000, Assert.Single(ramp!, item => item.IcaoCode == "A320").MtowKg);

        // OCC creates a type with its MTOW; a value the tablet would not take is refused with its own code.
        var key = Guid.NewGuid();
        var create = new CreateAircraftTypeInput("B38M", "7M8", "Boeing", "737 MAX 8", "Narrowbody") { MtowKg = 82_191 };
        var created = await Run(store => store.CreateAircraftTypeAsync(SeededOccAccount, create, key, ct));
        Assert.Null(created.Failure);
        Assert.Equal(82_191, created.Value!.MtowKg);
        Assert.True((await Run(store => store.CreateAircraftTypeAsync(SeededOccAccount, create, key, ct))).Replayed);
        // The same key with another MTOW is another intent.
        Assert.Equal("idempotency_conflict", (await Run(store => store.CreateAircraftTypeAsync(SeededOccAccount,
            create with { MtowKg = 82_000 }, key, ct))).Code);
        Assert.Equal("invalid_aircraft_type_mtow", (await Run(store => store.CreateAircraftTypeAsync(SeededOccAccount,
            new CreateAircraftTypeInput("E190", "E90", "Embraer", "190", "Narrowbody") { MtowKg = 82 }, Guid.NewGuid(), ct))).Code);
        // A client deployed before the MTOW creates a type without one.
        var older = await Run(store => store.CreateAircraftTypeAsync(SeededOccAccount,
            new CreateAircraftTypeInput("E190", "E90", "Embraer", "190", "Narrowbody"), Guid.NewGuid(), ct));
        Assert.Null(older.Value!.MtowKg);

        // An update without mtowKg keeps the MTOW, an explicit null clears it and a number replaces it.
        var id = created.Value.Id;
        var kept = await Run(store => store.UpdateAircraftTypeAsync(SeededOccAccount, id,
            new UpdateAircraftTypeInput("7M8", "Boeing", "737 MAX 8 (Sky Interior)", "Narrowbody", true, created.Value.Version),
            Guid.NewGuid(), ct));
        Assert.Equal(("737 MAX 8 (Sky Interior)", 82_191), (kept.Value!.Model, kept.Value.MtowKg));
        Assert.Equal("invalid_aircraft_type_mtow", (await Run(store => store.UpdateAircraftTypeAsync(SeededOccAccount, id,
            new UpdateAircraftTypeInput("7M8", "Boeing", "737 MAX 8", "Narrowbody", true, kept.Value.Version)
                { MtowKg = 600_001 }, Guid.NewGuid(), ct))).Code);
        var cleared = await Run(store => store.UpdateAircraftTypeAsync(SeededOccAccount, id,
            new UpdateAircraftTypeInput("7M8", "Boeing", "737 MAX 8", "Narrowbody", true, kept.Value.Version) { MtowKg = null },
            Guid.NewGuid(), ct));
        Assert.Null(cleared.Value!.MtowKg);
        var replaced = await Run(store => store.UpdateAircraftTypeAsync(SeededOccAccount, id,
            new UpdateAircraftTypeInput("7M8", "Boeing", "737 MAX 8", "Narrowbody", true, cleared.Value.Version)
                { MtowKg = 82_191 }, Guid.NewGuid(), ct));
        Assert.Equal(82_191, replaced.Value!.MtowKg);
        // The same MTOW again changes nothing: the version stays.
        var unchanged = await Run(store => store.UpdateAircraftTypeAsync(SeededOccAccount, id,
            new UpdateAircraftTypeInput("7M8", "Boeing", "737 MAX 8", "Narrowbody", true, replaced.Value.Version)
                { MtowKg = 82_191 }, Guid.NewGuid(), ct));
        Assert.Equal(replaced.Value.Version, unchanged.Value!.Version);
        var read = await Run(store => store.ReadAsync(SeededOccAccount, SeededPujStation, ct));
        Assert.Equal(82_191, Assert.Single(read.Value!.AircraftTypes, item => item.Id == id).MtowKg);

        await using (var check = CreateContext(database.ConnectionString))
        {
            // The audit keeps each MTOW change, as kg without separators.
            var audit = await check.AuditEntries.AsNoTracking()
                .Where(item => item.EntityPublicId == id && item.MetadataJson != null && item.MetadataJson.Contains("aircraft_type.mtow_kg"))
                .CountAsync(ct);
            Assert.Equal(3, audit);

            // The check refuses what the store never writes.
            var refused = await Assert.ThrowsAsync<SqlException>(() => check.Database.ExecuteSqlRawAsync(
                "UPDATE [ref].[aircraft_types] SET [mtow_kg] = 999 WHERE [icao_code] = 'A320';", ct));
            Assert.Equal(547, refused.Number);

            // The migration only adds the column: back to the previous schema with every type, and up again (empty).
            async Task<bool> ColumnAsync() => await check.Database.SqlQuery<int>(
                    $"SELECT COUNT(*) AS Value FROM sys.columns WHERE object_id = OBJECT_ID(N'ref.aircraft_types') AND name = N'mtow_kg'")
                .SingleAsync(ct) == 1;
            var chain = check.Database.GetMigrations().ToArray();
            var previous = chain[Array.IndexOf(chain, AircraftTypeMtowMigration) - 1];
            var types = await check.AircraftTypes.CountAsync(ct);
            await check.GetService<IMigrator>().MigrateAsync(previous, ct);
            Assert.False(await ColumnAsync());
            Assert.Equal(types, await check.Database.SqlQuery<int>(
                $"SELECT COUNT(*) AS Value FROM [ref].[aircraft_types]").SingleAsync(ct));
            await check.GetService<IMigrator>().MigrateAsync(AircraftTypeMtowMigration, ct);
            Assert.True(await ColumnAsync());
            Assert.Equal(0, await check.AircraftTypes.CountAsync(item => item.MtowKg != null, ct));
        }
    }
}
