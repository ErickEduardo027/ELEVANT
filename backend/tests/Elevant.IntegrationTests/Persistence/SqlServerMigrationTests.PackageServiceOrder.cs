using Elevant.Application.Operations;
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
    private const string PackageServiceOrderIncluded = " · Incluido en el paquete";

    // CN-50/52: a turnaround package of 380 covering every service of the operation prints each service at zero and
    // one base line of 380, the amount the invoice charges, instead of the services' unit prices.
    [Fact]
    public async Task PackageServiceOrderPricesCoveredServicesThroughTheTurnaroundPackage()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection(); if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        await using var scope = provider.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<ElevantDbContext>();
        var fixture = await PackageReviewFixtureAsync(scope.ServiceProvider, ct);
        await db.Set<ServicePackageVersion>().Where(package => package.Code == "REVIEW-PACKAGE")
            .ExecuteUpdateAsync(set => set.SetProperty(package => package.BasePrice, 380m), ct);
        // Every service of the operation is the package's component, 30 minutes for the first and 2 for each other one:
        // all within the 60 included minutes.
        var serviceKeys = await PackageServiceOrderCoverAllAsync(db, fixture, 30, 2, ct);
        Assert.True(serviceKeys.Length > 1);

        var order = await PackageServiceOrderAsync(db, fixture.OperationKey, ct);
        var lastService = order.Services.Take(serviceKeys.Length).Max(line => line.Line);
        Assert.All(order.Services.Take(serviceKeys.Length), line =>
        {
            Assert.EndsWith(PackageServiceOrderIncluded, line.Name, StringComparison.Ordinal);
            Assert.Equal((0m, (decimal?)0m), (line.UnitPrice!.Value, line.Amount));
            Assert.Equal("minute", line.Unit);
        });
        var packageLine = Assert.Single(order.Services.Skip(serviceKeys.Length));
        Assert.Equal(new DocumentServiceLine(lastService + 1, "REVIEW-PACKAGE", "Paquete Frozen coverage", 1m, "operation",
            380m, 380m), packageLine);
        Assert.Equal(380m, order.TotalAmount);
        Assert.Equal("USD", order.CurrencyCode);

        // The invoice of the same services charges the same: the base, and nothing for the covered services.
        var issued = await ValuationDraftAsync(scope.ServiceProvider, new(FinanceAccount, fixture.StationId,
            fixture.OperationDate, fixture.OperationDate, Guid.NewGuid(),
            await db.OperationServices.Where(s => serviceKeys.Contains(s.Id)).Select(s => s.PublicId).ToArrayAsync(ct)), ct);
        Assert.True(issued.IsSuccess, issued.Reason);
        var (_, lines) = await ValuationOfAsync(db, issued.DraftId!.Value, ct);
        Assert.Equal(order.TotalAmount, lines.Where(line => line.Kind is PreinvoiceLineKind.Service or
            PreinvoiceLineKind.Package or PreinvoiceLineKind.Excess).Sum(line => line.Amount));

        // Once invoiced, the order still says the same: the operation's own consumption does not count.
        db.ChangeTracker.Clear();
        Assert.Equal(OperationDocumentRules.CanonicalJson(order),
            OperationDocumentRules.CanonicalJson(await PackageServiceOrderAsync(db, fixture.OperationKey, ct)));
    }

    // CN-50/52: beyond the included minutes, the service order adds the excess the invoice charges (20 per begun
    // 15-minute block) in the component's unit, right after the base line; the uncovered services keep their prices.
    [Fact]
    public async Task PackageServiceOrderAddsTheExcessBeyondTheIncludedQuantity()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection(); if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        await using var scope = provider.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<ElevantDbContext>();
        var fixture = await PackageReviewFixtureAsync(scope.ServiceProvider, ct);
        // The fixture's service takes the 60 included minutes; a second one of 30 minutes exceeds them by two blocks.
        var first = await db.OperationServices.SingleAsync(s => s.Id == fixture.ServiceKey, ct);
        var second = await db.OperationServices.Where(s => s.GroundOperationId == fixture.OperationKey && s.Id != first.Id)
            .OrderBy(s => s.LineNumber).FirstAsync(ct);
        await PackageServiceOrderCoverAsync(db, second, first, 30, ct);
        await PackageServiceOrderRecaptureAsync(db, fixture, ct);

        var order = await PackageServiceOrderAsync(db, fixture.OperationKey, ct);
        var legacy = await PackageServiceOrderLegacyLinesAsync(db, fixture.OperationKey, ct);
        var services = order.Services.Take(legacy.Length).ToArray();
        foreach (var (line, before) in services.Zip(legacy))
        {
            if (line.Line == first.LineNumber || line.Line == second.LineNumber)
                Assert.Equal(before with { Name = before.Name + PackageServiceOrderIncluded, UnitPrice = 0m, Amount = 0m }, line);
            else
                Assert.Equal(before, line);
        }
        var last = legacy.Max(line => line.Line);
        Assert.Equal(new DocumentServiceLine[]
        {
            new(last + 1, "REVIEW-PACKAGE", "Paquete Frozen coverage", 1m, "operation", 500m, 500m),
            new(last + 2, "REVIEW-PACKAGE", "Excedente Frozen coverage", 30m, "minute", null, 40m),
        }, order.Services.Skip(legacy.Length).ToArray());
        var uncovered = legacy.Where(line => line.Line != first.LineNumber && line.Line != second.LineNumber).ToArray();
        Assert.Equal(uncovered.All(line => line.Amount is not null) ? 540m + uncovered.Sum(line => line.Amount!.Value) : null,
            order.TotalAmount);
    }

    // CN-50/52 regression guard: an operation no package covers keeps exactly the content it had, so its signatures
    // stay valid. Every seeded operation's service order equals the one built with the unit-price rule alone.
    [Fact]
    public async Task PackageServiceOrderKeepsTheContentOfOperationsWithoutPackage()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection(); if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        await using var scope = provider.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<ElevantDbContext>();
        Assert.Equal(0, await db.Set<ContractServicePackage>().CountAsync(ct));
        var operations = await (from operation in db.GroundOperations.AsNoTracking()
                                where db.OperationServices.Any(s => s.GroundOperationId == operation.Id) &&
                                      !db.Set<CharterAgreement>().Any(c => c.TurnaroundId == operation.TurnaroundId)
                                orderby operation.Id
                                select operation.Id).ToArrayAsync(ct);
        Assert.NotEmpty(operations);
        foreach (var operationId in operations)
        {
            var order = await PackageServiceOrderAsync(db, operationId, ct);
            var legacy = await PackageServiceOrderLegacyLinesAsync(db, operationId, ct);
            var expected = order with
            {
                Services = legacy,
                TotalAmount = legacy.Length > 0 && legacy.All(line => line.Amount is not null)
                    ? legacy.Sum(line => line.Amount!.Value) : null,
            };
            Assert.Equal(OperationDocumentRules.CanonicalJson(expected), OperationDocumentRules.CanonicalJson(order));
        }
    }

    // CN-50/52: a package by period depends on the other operations of its period, so the service order keeps the
    // contract's unit prices and the note that Finance calculates the final amount when it invoices.
    [Fact]
    public async Task PackageServiceOrderKeepsUnitPricesForAPeriodPackage()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection(); if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        await using var scope = provider.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<ElevantDbContext>();
        var fixture = await PackageReviewFixtureAsync(scope.ServiceProvider, ct);
        await db.Set<ServicePackageVersion>().Where(package => package.Code == "REVIEW-PACKAGE")
            .ExecuteUpdateAsync(set => set.SetProperty(package => package.Scope, PackageConsumptionScope.Period)
                .SetProperty(package => package.PeriodDays, 30), ct);
        await db.OperationServices.Where(s => s.Id == fixture.ServiceKey)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.UnitPriceSnapshot, 2.5m), ct);
        db.ChangeTracker.Clear();

        // The package does cover the service, by period.
        var (stationKey, sources) = await PackageProjectionSourcesAsync(db, fixture, [fixture.ServiceKey], ct);
        var projected = await FinancePackageProjection.ProjectAsync(db, stationKey, "USD", sources, ct);
        Assert.Null(projected.BlockingReason);
        Assert.Equal(PackageConsumptionScope.Period, projected.Services[fixture.ServiceKey].Scope);

        var order = await PackageServiceOrderAsync(db, fixture.OperationKey, ct);
        var legacy = await PackageServiceOrderLegacyLinesAsync(db, fixture.OperationKey, ct);
        Assert.Equal(legacy, order.Services.ToArray());
        var coveredLine = await db.OperationServices.AsNoTracking().Where(s => s.Id == fixture.ServiceKey)
            .Select(s => s.LineNumber).SingleAsync(ct);
        var covered = Assert.Single(order.Services, line => line.Line == coveredLine);
        Assert.Equal((2.5m, (decimal?)2.5m), (covered.UnitPrice!.Value, covered.Amount));
        Assert.DoesNotContain(order.Services, line => line.Code == "REVIEW-PACKAGE");
    }

    private static async Task<OperationDocumentContent> PackageServiceOrderAsync(ElevantDbContext db, long operationKey,
        CancellationToken ct)
    {
        var assembled = await new OperationDocumentAssembler(db).AssembleAsync(operationKey, ct);
        Assert.NotNull(assembled);
        return Assert.Single(assembled.Documents, document => document.Kind == OperationDocumentKind.ServiceOrder);
    }

    /// <summary>The service lines as the order printed them before CN-50/52: unit price by quantity (3-N11 at zero).</summary>
    private static async Task<DocumentServiceLine[]> PackageServiceOrderLegacyLinesAsync(ElevantDbContext db,
        long operationKey, CancellationToken ct) =>
        (await (from service in db.OperationServices.AsNoTracking()
                join definition in db.ServiceDefinitions.AsNoTracking() on service.ServiceDefinitionId equals definition.Id
                where service.GroundOperationId == operationKey
                orderby service.LineNumber
                select new
                {
                    service.LineNumber, definition.Code, definition.Name, service.ExecutedQuantity,
                    service.BillingUnitSnapshot, service.UnitPriceSnapshot, service.BillingExcludedAt,
                }).ToArrayAsync(ct))
        .Select(item => item.BillingExcludedAt is not null
            ? new DocumentServiceLine(item.LineNumber, item.Code, item.Name + OperationDocumentSignedFacts.ExcludedLineSuffix,
                item.ExecutedQuantity, item.BillingUnitSnapshot, item.UnitPriceSnapshot, 0m)
            : new DocumentServiceLine(item.LineNumber, item.Code, item.Name, item.ExecutedQuantity, item.BillingUnitSnapshot,
                item.UnitPriceSnapshot, item.UnitPriceSnapshot is decimal price
                    ? decimal.Round(price * item.ExecutedQuantity, 2) : null))
        .ToArray();

    /// <summary>Makes every service of the fixture's operation the package's component and re-freezes the hand-off.</summary>
    private static async Task<long[]> PackageServiceOrderCoverAllAsync(ElevantDbContext db, PackageReviewFixture fixture,
        int firstMinutes, int otherMinutes, CancellationToken ct)
    {
        var first = await db.OperationServices.SingleAsync(s => s.Id == fixture.ServiceKey, ct);
        var others = await db.OperationServices.Where(s => s.GroundOperationId == fixture.OperationKey && s.Id != first.Id)
            .OrderBy(s => s.LineNumber).ToArrayAsync(ct);
        await PackageServiceOrderCoverAsync(db, first, first, firstMinutes, ct);
        foreach (var other in others) await PackageServiceOrderCoverAsync(db, other, first, otherMinutes, ct);
        await PackageServiceOrderRecaptureAsync(db, fixture, ct);
        return [first.Id, .. others.Select(s => s.Id)];
    }

    /// <summary>Makes <paramref name="service"/> the same component as <paramref name="like"/>, completed in some minutes.</summary>
    private static async Task PackageServiceOrderCoverAsync(ElevantDbContext db, OperationService service,
        OperationService like, int minutes, CancellationToken ct)
    {
        service.ServiceDefinitionId = like.ServiceDefinitionId; service.ContractServiceRateId = like.ContractServiceRateId;
        service.CurrentStatus = ServiceExecutionStatus.Completed; service.ExecutedQuantity = 1m; service.ContractedQuantity = 1m;
        service.UnitPriceSnapshot = 0m; service.CurrencyCodeSnapshot = "USD"; service.BillingUnitSnapshot = "minute";
        service.BillingExcludedAt = null;
        await db.SaveChangesAsync(ct);
        await db.Set<OperationServiceStatusEvent>().Where(e => e.OperationServiceId == service.Id).ExecuteDeleteAsync(ct);
        var end = PackageReviewSubmittedAt.AddMinutes(-1);
        db.Set<OperationServiceStatusEvent>().AddRange(
            new() { OperationServiceId = service.Id, ToStatus = ServiceExecutionStatus.InProgress, OccurredAt = end.AddMinutes(-minutes) },
            new() { OperationServiceId = service.Id, FromStatus = ServiceExecutionStatus.InProgress, ToStatus = ServiceExecutionStatus.Completed, OccurredAt = end });
        await db.SaveChangesAsync(ct);
    }

    private static async Task PackageServiceOrderRecaptureAsync(ElevantDbContext db, PackageReviewFixture fixture,
        CancellationToken ct)
    {
        var submission = await db.OperationSubmissions.SingleAsync(s => s.Id == fixture.SubmissionKey, ct);
        submission.EvidenceJson = (await OperationSubmissionEvidence.CaptureAsync(db, fixture.OperationKey, ct, submission.SubmittedAt)).ToJson();
        await db.SaveChangesAsync(ct);
        db.ChangeTracker.Clear();
    }
}
