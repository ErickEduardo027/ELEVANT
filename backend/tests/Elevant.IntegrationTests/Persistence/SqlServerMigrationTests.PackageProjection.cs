using System.Data;
using Elevant.Domain.Entities.Commercial;
using Elevant.Domain.Entities.Operations;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Persistence;
using Elevant.Persistence.Finance;
using Elevant.Persistence.Operations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

public sealed partial class SqlServerMigrationTests
{
    // CN-50/52, CN-34: the projection values packages with the issuance's own rules but writes nothing. The services'
    // own consumption does not count, so an invoiced operation still projects what it was charged; the issued
    // consumption of another service counts; a draft without invoice does not, as the issuance releases it first.
    [Fact]
    public async Task PackageProjectionValuesAsTheReservationWithoutWriting()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection(); if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        await using var scope = provider.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<ElevantDbContext>();
        // The package charges a base of 500 per turnaround with 60 minutes included, then 20 per begun 15-minute block.
        var fixture = await PackageReviewFixtureAsync(scope.ServiceProvider, ct);
        var first = await db.OperationServices.SingleAsync(s => s.Id == fixture.ServiceKey, ct);
        var second = await db.OperationServices.Where(s => s.GroundOperationId == fixture.OperationKey && s.Id != first.Id)
            .OrderBy(s => s.LineNumber).FirstAsync(ct);
        second.ServiceDefinitionId = first.ServiceDefinitionId; second.ContractServiceRateId = first.ContractServiceRateId;
        second.CurrentStatus = ServiceExecutionStatus.Completed; second.ExecutedQuantity = 1m; second.ContractedQuantity = 1m;
        second.UnitPriceSnapshot = 0m; second.CurrencyCodeSnapshot = "USD"; second.BillingUnitSnapshot = "minute";
        var secondStart = PackageReviewSubmittedAt.AddMinutes(-40);
        db.Set<OperationServiceStatusEvent>().AddRange(
            new() { OperationServiceId = second.Id, ToStatus = ServiceExecutionStatus.InProgress, OccurredAt = secondStart },
            new() { OperationServiceId = second.Id, FromStatus = ServiceExecutionStatus.InProgress, ToStatus = ServiceExecutionStatus.Completed, OccurredAt = secondStart.AddMinutes(30) });
        await db.SaveChangesAsync(ct);
        var submission = await db.OperationSubmissions.SingleAsync(s => s.Id == fixture.SubmissionKey, ct);
        submission.EvidenceJson = (await OperationSubmissionEvidence.CaptureAsync(db, fixture.OperationKey, ct, submission.SubmittedAt)).ToJson();
        await db.SaveChangesAsync(ct);
        var (stationKey, both) = await PackageProjectionSourcesAsync(db, fixture, [first.Id, second.Id], ct);
        var secondAlone = both.Where(source => source.ServiceId == second.Id).ToArray();
        var saves = 0;
        void CountSave(object? sender, SavingChangesEventArgs args) => saves++;
        db.SavingChanges += CountSave;

        // Nothing consumed yet: the first service takes the base and the included minutes, the second two excess blocks.
        db.ChangeTracker.Clear();
        var projected = await FinancePackageProjection.ProjectAsync(db, stationKey, "USD", both, ct);
        Assert.Null(projected.BlockingReason);
        Assert.Equal((500m, 0m, 60m), PackageProjectionPrice(projected.Services[first.Id]));
        Assert.Equal((0m, 40m, 30m), PackageProjectionPrice(projected.Services[second.Id]));
        Assert.All(projected.Services.Values, item =>
        {
            Assert.Null(item.ConsumptionId);
            Assert.Equal(PackageConsumptionScope.Turnaround, item.Scope);
            Assert.Equal("REVIEW-PACKAGE", item.Code);
            Assert.Equal("minute", item.Unit);
        });
        Assert.Empty(db.ChangeTracker.Entries());
        Assert.Equal(0, saves);
        Assert.Equal(0, await db.Set<PackageConsumption>().CountAsync(ct));

        // The reservation values the same inputs the same way (and is rolled back here).
        db.SavingChanges -= CountSave;
        var reserved = await PackageProjectionReserveAndRollBackAsync(db, stationKey, both, ct);
        db.SavingChanges += CountSave;
        Assert.Null(reserved.BlockingReason);
        Assert.Equal(projected.Services.Keys.Order(), reserved.Services.Keys.Order());
        foreach (var (serviceId, reservation) in reserved.Services)
        {
            var projection = projected.Services[serviceId];
            Assert.Equal(reservation.Price, projection.Price);
            Assert.Equal((reservation.ComponentId, reservation.Quantity, reservation.Code, reservation.Name, reservation.Unit, reservation.ExcessBlockPrice),
                (projection.ComponentId, projection.Quantity, projection.Code, projection.Name, projection.Unit, projection.ExcessBlockPrice));
            Assert.Equal(reservation.CalculationJson, projection.CalculationJson);
        }
        Assert.Equal(0, await db.Set<PackageConsumption>().CountAsync(ct));

        // The first service is issued alone: its entry holds the base.
        db.SavingChanges -= CountSave;
        var issued = await ValuationDraftAsync(scope.ServiceProvider, PackageReviewCommand(fixture), ct);
        Assert.True(issued.IsSuccess, issued.Reason);
        await db.Preinvoices.Where(draft => draft.PublicId == issued.DraftId).ExecuteUpdateAsync(set =>
            set.SetProperty(draft => draft.Status, PreinvoiceStatus.Invoiced), ct);
        var entry = await db.Set<PackageConsumptionEntry>().AsNoTracking().SingleAsync(ct);
        Assert.Equal((500m, 0m, 60m), (entry.BaseAmount, entry.ExcessAmount, entry.Quantity));
        var consumption = await db.Set<PackageConsumption>().AsNoTracking().SingleAsync(ct);
        db.ChangeTracker.Clear();
        db.SavingChanges += CountSave;

        // The whole operation still projects what it projected before: its own consumption does not count.
        var again = await FinancePackageProjection.ProjectAsync(db, stationKey, "USD", both, ct);
        Assert.Null(again.BlockingReason);
        Assert.Equal((500m, 0m, 60m), PackageProjectionPrice(again.Services[first.Id]));
        Assert.Equal((0m, 40m, 30m), PackageProjectionPrice(again.Services[second.Id]));
        Assert.All(again.Services.Values, item => Assert.Equal(consumption.Id, item.ConsumptionId));
        // Another service of the scope counts the issued consumption: the base is charged and the 60 minutes are used.
        var afterIssued = await FinancePackageProjection.ProjectAsync(db, stationKey, "USD", secondAlone, ct);
        Assert.Null(afterIssued.BlockingReason);
        Assert.Equal((0m, 40m, 30m), PackageProjectionPrice(afterIssued.Services[second.Id]));

        // A draft without invoice is released by the issuance before it values, so the projection leaves it out, while
        // the bare reservation still refuses the scope.
        await db.Preinvoices.Where(draft => draft.PublicId == issued.DraftId).ExecuteUpdateAsync(set =>
            set.SetProperty(draft => draft.Status, PreinvoiceStatus.Draft), ct);
        var releasable = await FinancePackageProjection.ProjectAsync(db, stationKey, "USD", secondAlone, ct);
        Assert.Null(releasable.BlockingReason);
        Assert.Equal((500m, 0m, 30m), PackageProjectionPrice(releasable.Services[second.Id]));
        Assert.Empty(db.ChangeTracker.Entries());
        Assert.Equal(0, saves);
        db.SavingChanges -= CountSave;
        Assert.Equal("package_scope_has_unissued_preinvoice",
            (await PackageProjectionReserveAndRollBackAsync(db, stationKey, secondAlone, ct)).BlockingReason);

        var unchanged = await db.Set<PackageConsumption>().AsNoTracking().SingleAsync(ct);
        Assert.Equal((consumption.Revision, consumption.UpdatedAt), (unchanged.Revision, unchanged.UpdatedAt));
        Assert.Equal(1, await db.Set<PackageConsumptionEntry>().CountAsync(ct));
    }

    private static (decimal BaseAmount, decimal ExcessAmount, decimal Quantity) PackageProjectionPrice(PackageScopedService item) =>
        (item.Price.BaseAmount, item.Price.ExcessAmount, item.Quantity);

    /// <summary>The services as the issuance's draft passes them to the package valuation, timing from the approval.</summary>
    private static async Task<(long StationKey, PackageChargeableService[] Sources)> PackageProjectionSourcesAsync(
        ElevantDbContext db, PackageReviewFixture fixture, long[] serviceKeys, CancellationToken ct)
    {
        var submission = await db.OperationSubmissions.AsNoTracking().SingleAsync(s => s.Id == fixture.SubmissionKey, ct);
        var evidence = OperationSubmissionEvidence.Parse(submission.EvidenceJson!);
        var rows = await (from service in db.OperationServices.AsNoTracking()
                          join operation in db.GroundOperations.AsNoTracking() on service.GroundOperationId equals operation.Id
                          join turnaround in db.Turnarounds.AsNoTracking() on operation.TurnaroundId equals turnaround.Id
                          where serviceKeys.Contains(service.Id)
                          orderby service.LineNumber, service.Id
                          select new
                          {
                              service.Id, service.PublicId, service.ServiceDefinitionId, service.ContractServiceRateId,
                              TurnaroundId = turnaround.Id, turnaround.StationId, turnaround.OperationDate,
                              service.ExecutedQuantity, service.BillingUnitSnapshot,
                          }).ToArrayAsync(ct);
        return (rows[0].StationId, rows.Select(row => new PackageChargeableService(row.Id, row.ServiceDefinitionId,
            row.ContractServiceRateId, row.TurnaroundId, submission.Id, submission.SubmittedAt, row.OperationDate,
            row.ExecutedQuantity, row.BillingUnitSnapshot, evidence.TimingOf(row.PublicId))).ToArray());
    }

    private static async Task<PackageValuation> PackageProjectionReserveAndRollBackAsync(ElevantDbContext db, long stationKey,
        IReadOnlyList<PackageChargeableService> sources, CancellationToken ct)
    {
        var strategy = db.Database.CreateExecutionStrategy();
        return await strategy.ExecuteAsync(async () =>
        {
            db.ChangeTracker.Clear();
            await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
            var reserved = await FinancePackageValuation.ReserveAsync(db, stationKey, "USD", sources,
                PackageReviewSubmittedAt.AddDays(1), ct);
            await transaction.RollbackAsync(ct);
            db.ChangeTracker.Clear();
            return reserved;
        });
    }
}
