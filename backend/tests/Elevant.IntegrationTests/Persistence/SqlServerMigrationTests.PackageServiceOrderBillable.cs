using Elevant.Application.Operations;
using Elevant.Domain.Entities.Commercial;
using Elevant.Domain.Entities.Operations;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Persistence;
using Elevant.Persistence.Operations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// CN-50/52: the Service Order values through the packages only what the issuance bills, prices a flight package as the
/// invoice, and keeps the unit prices an order was signed with before the change once it was handed off.
/// </summary>
public sealed partial class SqlServerMigrationTests
{
    // A covered service not performed (quantity 0) is not billed: the invoice leaves it out and charges the others through
    // the package. The order does the same instead of dropping the whole package back to unit prices.
    [Fact]
    public async Task PackageServiceOrderBillableLeavesOutACoveredServiceNotPerformed()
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
        var serviceKeys = await PackageServiceOrderCoverAllAsync(db, fixture, 30, 2, ct);
        Assert.True(serviceKeys.Length > 1);
        // The first covered service in line order is the one not performed, at a unit price of 95.
        var skipped = await db.OperationServices.SingleAsync(s => s.Id == serviceKeys[0], ct);
        skipped.CurrentStatus = ServiceExecutionStatus.NotPerformed; skipped.ExecutedQuantity = 0m; skipped.UnitPriceSnapshot = 95m;
        await db.SaveChangesAsync(ct);
        await db.Set<OperationServiceStatusEvent>().Where(e => e.OperationServiceId == skipped.Id).ExecuteDeleteAsync(ct);
        await PackageServiceOrderRecaptureAsync(db, fixture, ct);

        var order = await PackageServiceOrderAsync(db, fixture.OperationKey, ct);
        var skippedLine = Assert.Single(order.Services, line => line.Line == skipped.LineNumber);
        Assert.DoesNotContain(PackageServiceOrderIncluded, skippedLine.Name, StringComparison.Ordinal);
        Assert.Equal((0m, (decimal?)95m, (decimal?)0m), (skippedLine.Quantity, skippedLine.UnitPrice, skippedLine.Amount));
        Assert.All(order.Services.Where(line => line.Line != skipped.LineNumber).Take(serviceKeys.Length - 1),
            line => Assert.EndsWith(PackageServiceOrderIncluded, line.Name, StringComparison.Ordinal));
        var packageLine = Assert.Single(order.Services, line => line.Code == "REVIEW-PACKAGE");
        Assert.Equal((1m, (decimal?)380m), (packageLine.Quantity, packageLine.Amount));
        Assert.Equal(380m, order.TotalAmount);

        var billed = serviceKeys.Skip(1).ToArray();
        var issued = await ValuationDraftAsync(scope.ServiceProvider, new(FinanceAccount, fixture.StationId,
            fixture.OperationDate, fixture.OperationDate, Guid.NewGuid(),
            await db.OperationServices.Where(s => billed.Contains(s.Id)).Select(s => s.PublicId).ToArrayAsync(ct)), ct);
        Assert.True(issued.IsSuccess, issued.Reason);
        var (_, lines) = await ValuationOfAsync(db, issued.DraftId!.Value, ct);
        Assert.Equal(order.TotalAmount, lines.Where(line => line.Kind is PreinvoiceLineKind.Service or
            PreinvoiceLineKind.Package or PreinvoiceLineKind.Excess).Sum(line => line.Amount));
    }

    // CN-52: a package by flight (the departure) prices its covered services as the invoice does: at zero, plus its base.
    [Fact]
    public async Task PackageServiceOrderBillablePricesAFlightPackage()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection(); if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        await using var scope = provider.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<ElevantDbContext>();
        var fixture = await PackageReviewFixtureAsync(scope.ServiceProvider, ct);
        await db.Set<ServicePackageVersion>().Where(package => package.Code == "REVIEW-PACKAGE")
            .ExecuteUpdateAsync(set => set.SetProperty(package => package.BasePrice, 380m)
                .SetProperty(package => package.Scope, PackageConsumptionScope.Flight)
                .SetProperty(package => package.FlightDirection, FlightDirection.Departure), ct);
        var serviceKeys = await PackageServiceOrderCoverAllAsync(db, fixture, 30, 2, ct);

        var order = await PackageServiceOrderAsync(db, fixture.OperationKey, ct);
        Assert.All(order.Services.Take(serviceKeys.Length), line =>
        {
            Assert.EndsWith(PackageServiceOrderIncluded, line.Name, StringComparison.Ordinal);
            Assert.Equal((0m, (decimal?)0m), (line.UnitPrice!.Value, line.Amount));
        });
        var packageLine = Assert.Single(order.Services.Skip(serviceKeys.Length));
        Assert.Equal(("REVIEW-PACKAGE", 1m, (decimal?)380m), (packageLine.Code, packageLine.Quantity, packageLine.Amount));
        Assert.Equal(380m, order.TotalAmount);

        var issued = await ValuationDraftAsync(scope.ServiceProvider, new(FinanceAccount, fixture.StationId,
            fixture.OperationDate, fixture.OperationDate, Guid.NewGuid(),
            await db.OperationServices.Where(s => serviceKeys.Contains(s.Id)).Select(s => s.PublicId).ToArrayAsync(ct)), ct);
        Assert.True(issued.IsSuccess, issued.Reason);
        var (_, lines) = await ValuationOfAsync(db, issued.DraftId!.Value, ct);
        Assert.Equal(order.TotalAmount, lines.Where(line => line.Kind is PreinvoiceLineKind.Service or
            PreinvoiceLineKind.Package or PreinvoiceLineKind.Excess).Sum(line => line.Amount));

        // Without a single departure leg the issuance refuses the scope, and the order keeps the unit prices.
        await PackageServiceOrderBillableMoveDepartureAsync(db, fixture.OperationKey, ct);
        var refused = await PackageServiceOrderAsync(db, fixture.OperationKey, ct);
        Assert.Equal(await PackageServiceOrderLegacyLinesAsync(db, fixture.OperationKey, ct), refused.Services.ToArray());
    }

    // An order signed at unit prices before CN-50/52 and already handed off (here approved) keeps its signed content:
    // still fully signed, so OCC can reopen it. Once returned to the ramp, the round is priced as the invoice.
    [Fact]
    public async Task PackageServiceOrderBillableKeepsTheUnitPricesSignedBeforeThePackage()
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
        var serviceKeys = await PackageServiceOrderCoverAllAsync(db, fixture, 30, 2, ct);
        await db.OperationServices.Where(s => serviceKeys.Contains(s.Id))
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.UnitPriceSnapshot, 95m), ct);

        // What the tablet signed before the change: the same order at unit prices.
        var packaged = await PackageServiceOrderAsync(db, fixture.OperationKey, ct);
        Assert.Contains(packaged.Services, line => line.Code == "REVIEW-PACKAGE");
        var legacyLines = await PackageServiceOrderLegacyLinesAsync(db, fixture.OperationKey, ct);
        var signedContent = packaged with
        {
            Services = legacyLines,
            TotalAmount = legacyLines.All(line => line.Amount is not null) ? legacyLines.Sum(line => line.Amount!.Value) : null,
        };
        await PackageServiceOrderBillableSignAsync(db, fixture.OperationKey, signedContent, ct);

        var approved = await PackageServiceOrderAsync(db, fixture.OperationKey, ct);
        Assert.Equal(OperationDocumentRules.CanonicalJson(signedContent), OperationDocumentRules.CanonicalJson(approved));
        var evaluation = await ServiceOrderSignatures.EvaluateAsync(db, fixture.OperationKey, null, ct);
        Assert.Equal(ServiceOrderStates.FullySigned, evaluation.State);
        Assert.True(evaluation.CanBeApproved);

        await db.GroundOperations.Where(o => o.Id == fixture.OperationKey)
            .ExecuteUpdateAsync(set => set.SetProperty(o => o.CurrentStatus, GroundOperationStatus.Returned), ct);
        db.ChangeTracker.Clear();
        var reopened = await PackageServiceOrderAsync(db, fixture.OperationKey, ct);
        Assert.Contains(reopened.Services, line => line.Code == "REVIEW-PACKAGE");
        Assert.Equal(380m, reopened.TotalAmount);
    }

    /// <summary>Stores <paramref name="content"/> as a Service Order version signed by the airline and the AVIAM agent.</summary>
    private static async Task PackageServiceOrderBillableSignAsync(ElevantDbContext db, long operationKey,
        OperationDocumentContent content, CancellationToken ct)
    {
        var json = OperationDocumentRules.CanonicalJson(content);
        var sha = OperationDocumentRules.Sha256Of(json);
        var now = DateTimeOffset.UtcNow;
        var version = new OperationDocumentVersion
        {
            PublicId = Guid.NewGuid(), GroundOperationId = operationKey, Kind = OperationDocumentKind.ServiceOrder,
            DocumentNumber = content.Number, ContentJson = json, ContentSha256 = sha, CreatedAt = now, UpdatedAt = now,
        };
        db.Add(version);
        await db.SaveChangesAsync(ct);
        var account = await db.Users.Where(u => u.PublicId == Guid.Parse("40000000-0000-7000-8000-000000000001"))
            .Select(u => u.Id).SingleAsync(ct);
        const string strokes = "[[[0.1,0.1],[0.9,0.9]]]";
        foreach (var role in OperationDocumentRules.RolesFor(OperationDocumentKind.ServiceOrder))
            db.Add(new OperationDocumentSignature
            {
                OperationDocumentVersionId = version.Id, Role = role, SignerName = "Firma " + role, CapturedByAccountId = account,
                SignedAt = now, DocumentSha256 = sha, StrokesJson = strokes, StrokesSha256 = OperationDocumentRules.Sha256Of(strokes),
                RequestId = Guid.NewGuid(), CreatedAt = now, UpdatedAt = now,
            });
        await db.SaveChangesAsync(ct);
        db.ChangeTracker.Clear();
    }

    /// <summary>Moves the operation's departure leg to a spare turnaround, so its flight scope has no single leg.</summary>
    private static async Task PackageServiceOrderBillableMoveDepartureAsync(ElevantDbContext db, long operationKey,
        CancellationToken ct)
    {
        var turnaroundId = await db.GroundOperations.Where(o => o.Id == operationKey).Select(o => o.TurnaroundId).SingleAsync(ct);
        var tat = await db.Turnarounds.AsNoTracking().SingleAsync(t => t.Id == turnaroundId, ct);
        var now = DateTimeOffset.UtcNow;
        var spare = new Turnaround
        {
            PublicId = Guid.NewGuid(), OperationCode = "DEV-TAT-SPARE", AirlineId = tat.AirlineId, StationId = tat.StationId,
            OperationDate = tat.OperationDate, AircraftTypeId = tat.AircraftTypeId, AircraftRegistration = "HI-SPR",
            CurrentStatus = tat.CurrentStatus, Source = tat.Source, CreatedAt = now, UpdatedAt = now,
        };
        db.Turnarounds.Add(spare);
        await db.SaveChangesAsync(ct);
        Assert.Equal(1, await db.FlightLegs.Where(l => l.TurnaroundId == turnaroundId && l.Direction == FlightDirection.Departure)
            .ExecuteUpdateAsync(set => set.SetProperty(l => l.TurnaroundId, spare.Id), ct));
        db.ChangeTracker.Clear();
    }
}
