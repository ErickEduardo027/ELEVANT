using Elevant.Application.Finance;
using Elevant.Domain.Entities.Commercial;
using Elevant.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>CN-34: «Por facturar» estimates the net and the ITBIS the invoice charges, packages included.</summary>
public sealed partial class SqlServerMigrationTests
{
    // CN-34 (the Air Canada cent): the invoice rounds the ITBIS of each line, so two lines of 10.25 pay 1.85 each (3.70),
    // not 18 % of 20.50 (3.69). The estimate taxes the same lines the same way and equals the issued invoice.
    [Fact]
    public async Task PendingEstimateTaxesEachLineAsTheInvoice()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection(); if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        await using var setup = CreateContext(database.ConnectionString);
        var operation = await ApproveForInvoicingAsync(setup, "DEV-TAT-0001", ct);
        var station = await setup.Stations.Where(item => item.Code == "PUJ").Select(item => item.PublicId).SingleAsync(ct);
        var services = await (from service in setup.OperationServices
                              join ground in setup.GroundOperations on service.GroundOperationId equals ground.Id
                              where ground.PublicId == operation && service.ExecutedQuantity > 0
                              select service).ToArrayAsync(ct);
        foreach (var service in services) service.UnitPriceSnapshot = 10.25m / service.ExecutedQuantity;
        await setup.SaveChangesAsync(ct);
        setup.ChangeTracker.Clear();

        var estimate = await PendingEstimateOfAsync(provider, station, operation, ct);
        Assert.True(estimate.Ready, string.Join(",", estimate.BlockingReasons));
        Assert.Equal((20.50m, (decimal?)3.70m), (estimate.EstimatedNet, estimate.EstimatedTax));
        Assert.NotEqual(FinanceInvoicePolicy.Tax(estimate.EstimatedNet), estimate.EstimatedTax);

        var invoice = await PendingEstimateIssueAsync(provider, setup, station, operation, ct);
        Assert.Equal((estimate.EstimatedNet, estimate.EstimatedTax, estimate.EstimatedNet + estimate.EstimatedTax),
            (invoice.NetTotal!.Value, invoice.TaxTotal, (decimal?)invoice.Total));
    }

    // CN-34 (the Avianca turnaround package): a package of 380 covering every service estimates 380 of net and 68.40 of
    // ITBIS, the 448.40 the invoice charges, instead of the services' unit prices and their minimums.
    [Fact]
    public async Task PendingEstimateChargesTheTurnaroundPackageAsTheInvoice()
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
        // A unit price and a contractual minimum the package replaces: neither counts while the package covers them.
        await db.OperationServices.Where(service => serviceKeys.Contains(service.Id))
            .ExecuteUpdateAsync(set => set.SetProperty(service => service.UnitPriceSnapshot, 95m), ct);
        await db.ContractServiceRates.Where(rate => rate.ContractVersionId == fixture.VersionKey)
            .ExecuteUpdateAsync(set => set.SetProperty(rate => rate.MinimumQuantity, 3m), ct);
        var operation = await db.GroundOperations.Where(item => item.Id == fixture.OperationKey)
            .Select(item => item.PublicId).SingleAsync(ct);

        var estimate = await PendingEstimateOfAsync(provider, fixture.StationId, operation, ct);
        Assert.True(estimate.Ready, string.Join(",", estimate.BlockingReasons));
        Assert.Equal((380m, (decimal?)68.40m), (estimate.EstimatedNet, estimate.EstimatedTax));
        Assert.Equal(0, await db.Set<PackageConsumption>().CountAsync(ct));

        await using var setup = CreateContext(database.ConnectionString);
        var invoice = await PendingEstimateIssueAsync(provider, setup, fixture.StationId, operation, ct);
        Assert.Equal((380m, (decimal?)68.40m, 448.40m), (invoice.NetTotal!.Value, invoice.TaxTotal, invoice.Total));
    }

    private static async Task<FinancePendingOperationData> PendingEstimateOfAsync(IServiceProvider provider, Guid station,
        Guid operation, CancellationToken ct)
    {
        await using var scope = provider.CreateAsyncScope();
        var data = await scope.ServiceProvider.GetRequiredService<IFinancePendingOperationsReadStore>().GetAsync(
            new GetFinancePendingOperationsQuery(FinanceAccount, station, null, null, null, null), ct);
        return Assert.Single(Assert.IsType<FinancePendingOperationsData>(data).Operations,
            item => item.OperationId == operation);
    }

    private static async Task<NonFiscalInvoice> PendingEstimateIssueAsync(IServiceProvider provider, ElevantDbContext setup,
        Guid station, Guid operation, CancellationToken ct)
    {
        IssueInvoiceResult issued;
        await using (var scope = provider.CreateAsyncScope())
            issued = await Handler(scope.ServiceProvider)
                .HandleAsync(new IssueInvoiceRequest(FinanceAccount, station, [operation], Guid.NewGuid()), ct);
        Assert.True(issued.IsSuccess, $"{issued.Failure} {issued.Reason}");
        setup.ChangeTracker.Clear();
        return await setup.NonFiscalInvoices.AsNoTracking().SingleAsync(item => item.PublicId == issued.InvoiceId, ct);
    }
}
