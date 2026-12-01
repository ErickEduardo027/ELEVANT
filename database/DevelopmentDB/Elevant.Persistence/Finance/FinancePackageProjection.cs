using Elevant.Domain.Entities.Commercial;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Elevant.Persistence.Finance;

/// <summary>The first reason the issuance would refuse the services with, or what their packages would charge them.</summary>
internal sealed record PackageProjection(string? BlockingReason, IReadOnlyDictionary<long, PackageScopedService> Services);

/// <summary>
/// CN-50/52, CN-34: what the packages would charge some services, valued with the issuance's own rules
/// (<see cref="FinancePackageValuation.ValueAsync"/>) but without reserving anything: no consumption row is created or
/// raised, and nothing is tracked or saved. It counts what the issuance would count now, with two exceptions. The
/// services' own earlier consumption is left out, so an operation already invoiced still projects what it was charged.
/// What the issuance releases before valuing (an entry of a draft without invoice, 4-N01) is left out too. A draft an
/// invoice issued that was never marked invoiced keeps refusing its scope, as in the issuance.
/// </summary>
internal static class FinancePackageProjection
{
    /// <summary>Values <paramref name="services"/>, built as the issuance's draft builds them for the reservation.</summary>
    public static async Task<PackageProjection> ProjectAsync(ElevantDbContext context, long stationId, string currency,
        IReadOnlyList<PackageChargeableService> services, CancellationToken ct)
    {
        var (blockingReason, valued) = await FinancePackageValuation.ValueAsync(context, stationId, currency, services,
            new ReadOnlyConsumption(services.Select(service => service.ServiceId).Distinct().ToArray()), ct);
        return new(blockingReason, valued);
    }

    /// <summary>Reads a scope's consumption and leaves out what the projected services consumed themselves.</summary>
    private sealed class ReadOnlyConsumption(long[] ownServiceIds) : PackageConsumptionSource
    {
        public override Task<long?> ScopeAsync(ElevantDbContext context, long contractPackageId, long stationId,
            string scopeKey, CancellationToken ct) =>
            context.Set<PackageConsumption>().AsNoTracking()
                .Where(x => x.ContractPackageId == contractPackageId && x.StationId == stationId && x.ScopeKey == scopeKey)
                .Select(x => (long?)x.Id).SingleOrDefaultAsync(ct);

        public override IQueryable<PackageConsumptionEntry> Entries(ElevantDbContext context)
        {
            var own = ownServiceIds;
            return base.Entries(context).Where(entry => !own.Contains(entry.OperationServiceId));
        }

        public override IQueryable<Preinvoice> Drafts(ElevantDbContext context) =>
            base.Drafts(context).Where(draft => draft.Status == PreinvoiceStatus.Invoiced ||
                draft.Status == PreinvoiceStatus.NoCharge ||
                context.NonFiscalInvoices.Any(invoice => invoice.PreinvoiceId == draft.Id));
    }
}
