using Elevant.Domain.Entities.Commercial;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>CN-34: when the issuance would refuse one operation's package, «Por facturar» names it on that one only.</summary>
public sealed partial class SqlServerMigrationTests
{
    // A flight package (the departure) covers the baggage of two ready operations. One has no departure leg, so the
    // issuance refuses its scope: it is not ready and names the reason. The other keeps the package estimate, the one
    // its invoice charges.
    [Fact]
    public async Task PendingEstimateRefusalBlocksOnlyTheOperationTheIssuanceRefuses()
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
        await using var setup = CreateContext(database.ConnectionString);
        var other = await ApproveForInvoicingAsync(setup, "DEV-TAT-0002", ct);
        await PackageServiceOrderBillableMoveDepartureAsync(db, fixture.OperationKey, ct);
        var refused = await db.GroundOperations.Where(item => item.Id == fixture.OperationKey)
            .Select(item => item.PublicId).SingleAsync(ct);

        var blocked = await PendingEstimateOfAsync(provider, fixture.StationId, refused, ct);
        Assert.False(blocked.Ready);
        Assert.Contains("package_flight_scope_ambiguous", blocked.BlockingReasons);

        var estimate = await PendingEstimateOfAsync(provider, fixture.StationId, other, ct);
        Assert.True(estimate.Ready, string.Join(",", estimate.BlockingReasons));
        Assert.Empty(estimate.BlockingReasons);
        var invoice = await PendingEstimateIssueAsync(provider, setup, fixture.StationId, other, ct);
        Assert.Equal((estimate.EstimatedNet, estimate.EstimatedTax), (invoice.NetTotal!.Value, invoice.TaxTotal));
        Assert.Equal(1, await db.Set<PackageConsumption>().CountAsync(ct));
    }
}
