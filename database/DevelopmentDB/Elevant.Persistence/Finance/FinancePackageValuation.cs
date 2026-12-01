using Elevant.Persistence.Commercial;
using Elevant.Persistence.Operations;
using System.Globalization;
using System.Text.Json;
using Elevant.Application.Finance;
using Elevant.Domain.Entities.Commercial;
using Elevant.Domain.Entities.Operations;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Elevant.Persistence.Finance;

internal sealed record PackageChargeableService(long ServiceId, long DefinitionId, long? RateId, long TurnaroundId, long SubmissionId, DateTimeOffset SubmittedAt, DateOnly OperationDate, decimal Quantity, string Unit, ServiceTimingEvidence? Timing = null);
internal sealed record PackageValuedService(long ServiceId, long ConsumptionId, long ComponentId, decimal Quantity, string Code, string Name, string Unit, decimal ExcessBlockPrice, FinancePackagePricing Price, string CalculationJson);
internal sealed record PackageValuation(string? BlockingReason, IReadOnlyDictionary<long, PackageValuedService> Services);

/// <summary>
/// One service a package covers, valued in its consumption scope by the rules the reservation and the projection share.
/// </summary>
/// <param name="ConsumptionId">The scope's consumption row; null in a projection of a scope nothing was consumed in yet.</param>
/// <param name="ContractPackageId">The package as the contract version accepted it.</param>
/// <param name="ScopeKey">The scope the base is charged once in: <c>turnaround:…</c>, <c>flight:…</c> or <c>period:…</c>.</param>
/// <param name="Unit">The component's billing unit, the one <paramref name="Quantity"/> is measured in.</param>
internal sealed record PackageScopedService(long ServiceId, long? ConsumptionId, long ContractPackageId,
    PackageConsumptionScope Scope, string ScopeKey, long ComponentId, decimal Quantity, string Code, string Name,
    string Unit, decimal IncludedQuantity, decimal ExcessBlockSize, decimal ExcessBlockPrice, FinancePackagePricing Price,
    string CalculationJson);

/// <summary>
/// Where the package valuation finds the consumption of a scope and the earlier entries that count in it. The issuance
/// reserves the scope (<see cref="FinancePackageValuation.ReserveAsync"/>); a projection only reads it
/// (<see cref="FinancePackageProjection"/>).
/// </summary>
internal abstract class PackageConsumptionSource
{
    /// <summary>The consumption row of the scope, or null when nothing was consumed in it yet.</summary>
    public abstract Task<long?> ScopeAsync(ElevantDbContext context, long contractPackageId, long stationId,
        string scopeKey, CancellationToken ct);

    /// <summary>The consumption entries that may count.</summary>
    public virtual IQueryable<PackageConsumptionEntry> Entries(ElevantDbContext context) =>
        context.Set<PackageConsumptionEntry>().AsNoTracking();

    /// <summary>The drafts whose unreleased lines hold the entries that count.</summary>
    public virtual IQueryable<Preinvoice> Drafts(ElevantDbContext context) => context.Preinvoices.AsNoTracking();
}

internal static class FinancePackageValuation
{
    /// <summary>Called inside the same serializable transaction that reserves preinvoice source lines.</summary>
    public static async Task<PackageValuation> ReserveAsync(ElevantDbContext context, long stationId, string currency, IReadOnlyList<PackageChargeableService> services, DateTimeOffset now, CancellationToken ct)
    {
        var (blockingReason, valued) = await ValueAsync(context, stationId, currency, services, new Reservation(now), ct);
        return new(blockingReason, valued.ToDictionary(item => item.Key, item => new PackageValuedService(item.Value.ServiceId,
            item.Value.ConsumptionId!.Value, item.Value.ComponentId, item.Value.Quantity, item.Value.Code, item.Value.Name,
            item.Value.Unit, item.Value.ExcessBlockPrice, item.Value.Price, item.Value.CalculationJson)));
    }

    /// <summary>
    /// The rules the reservation and the projection share: the package that covers each service through its contract
    /// version, the version's validity (backdated amendments included), the scope key, the quantity and the price
    /// (<see cref="FinancePackagePricingPolicy"/>: the base once per scope, then the begun excess blocks). Only
    /// <paramref name="consumptions"/> decides whether a scope is reserved or only read. The first refusal returns its
    /// reason with the services valued until then.
    /// </summary>
    internal static async Task<(string? BlockingReason, IReadOnlyDictionary<long, PackageScopedService> Services)> ValueAsync(
        ElevantDbContext context, long stationId, string currency, IReadOnlyList<PackageChargeableService> services,
        PackageConsumptionSource consumptions, CancellationToken ct)
    {
        var rateIds = services.Where(x => x.RateId.HasValue).Select(x => x.RateId!.Value).ToArray();
        var contractRates = await context.ContractServiceRates.AsNoTracking().Where(x => rateIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id, ct);
        var versionIds = contractRates.Values.Select(x => x.ContractVersionId).Distinct().ToArray();
        var versions = await context.ContractVersions.AsNoTracking().Where(x => versionIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id, ct);
        var contractIds = versions.Values.Where(v => v.Status == ContractVersionStatus.Superseded).Select(v => v.ContractId).Distinct().ToArray();
        var replacements = await context.ContractVersions.AsNoTracking().Where(v => contractIds.Contains(v.ContractId) &&
            v.ApprovedAt != null && (v.Status == ContractVersionStatus.Approved || v.Status == ContractVersionStatus.Superseded)).ToArrayAsync(ct);
        // 2-C: a replacement takes over at its second signature; a legacy one (no signatures) at its approval.
        var secondSignatures = await GoverningContractVersions.SecondSignatureAtAsync(context,
            replacements.Select(v => v.Id).ToArray(), ct);
        DateTimeOffset? TakesOverAt(ContractVersion next) =>
            secondSignatures.TryGetValue(next.Id, out var signedAt) ? signedAt : next.ApprovedAt;
        var supersededIds = versions.Values.Where(v => v.Status == ContractVersionStatus.Superseded).Select(v => v.Id).ToHashSet();
        var historicalServiceIds = services.Where(s => s.RateId is { } id && contractRates.TryGetValue(id, out var r) &&
            supersededIds.Contains(r.ContractVersionId)).Select(s => s.ServiceId).ToArray();
        var completionEvents = (await context.Set<OperationServiceStatusEvent>().AsNoTracking()
            .Where(e => historicalServiceIds.Contains(e.OperationServiceId) &&
                (e.ToStatus == ServiceExecutionStatus.Completed || e.ToStatus == ServiceExecutionStatus.Exception))
            .OrderBy(e => e.OccurredAt).Select(e => new { e.OperationServiceId, e.OccurredAt }).ToArrayAsync(ct))
            .ToLookup(e => e.OperationServiceId);
        var bindings = await (from link in context.Set<ContractServicePackage>().AsNoTracking()
            join package in context.Set<ServicePackageVersion>().AsNoTracking() on link.PackageVersionId equals package.Id
            join component in context.Set<ServicePackageComponent>().AsNoTracking() on package.Id equals component.PackageVersionId
            where versionIds.Contains(link.ContractVersionId)
            select new { Link = link, Package = package, Component = component }).ToArrayAsync(ct);
        var result = new Dictionary<long, PackageScopedService>();
        // A scope is its contract package and key: at one station they name a single consumption row.
        var baseReserved = new HashSet<(long Package, string Scope)>();
        var consumed = new Dictionary<(long Package, string Scope, long Component), decimal>();
        foreach (var source in services)
        {
            if (source.RateId is not { } rateId || !contractRates.TryGetValue(rateId, out var rate)) continue;
            var matches = bindings.Where(x => x.Link.ContractVersionId == rate.ContractVersionId && x.Component.ServiceDefinitionId == source.DefinitionId).ToArray();
            if (matches.Length == 0) continue;
            if (matches.Length != 1) return ("ambiguous_package_coverage", result);
            var binding = matches[0]; var package = binding.Package; var component = binding.Component;
            var contractVersion = versions[rate.ContractVersionId];
            // The second signature of a backdated amendment shortens an older version retrospectively. Preserve its
            // server-bound rate for execution already completed (or submitted) before it took over, including
            // evidence submitted after the amendment.
            var capturedAt = completionEvents[source.ServiceId].LastOrDefault(e => e.OccurredAt <= source.SubmittedAt)?.OccurredAt ?? source.SubmittedAt;
            var historicalExecution = contractVersion.Status == ContractVersionStatus.Superseded && contractVersion.ValidTo is { } intervalEnd &&
                replacements.Any(next => next.ContractId == contractVersion.ContractId && next.VersionNumber > contractVersion.VersionNumber &&
                    next.ValidFrom.DayNumber == intervalEnd.DayNumber + 1 && next.ValidFrom <= source.OperationDate && TakesOverAt(next) > capturedAt);
            if (contractVersion.Status is not (ContractVersionStatus.Approved or ContractVersionStatus.Superseded) ||
                package.CurrencyCode != currency || contractVersion.CurrencyCode != currency ||
                source.OperationDate < contractVersion.ValidFrom ||
                source.OperationDate > contractVersion.ValidTo && !historicalExecution)
                return ("package_contract_mismatch", result);
            string scopeKey;
            if (package.Scope == PackageConsumptionScope.Turnaround) scopeKey = "turnaround:" + source.TurnaroundId.ToString(CultureInfo.InvariantCulture);
            else if (package.Scope == PackageConsumptionScope.Flight)
            {
                var legs = await context.FlightLegs.AsNoTracking().Where(x => x.TurnaroundId == source.TurnaroundId && x.Direction == package.FlightDirection).Select(x => x.PublicId).ToArrayAsync(ct);
                if (legs.Length != 1) return ("package_flight_scope_ambiguous", result);
                scopeKey = "flight:" + legs[0].ToString("D");
            }
            else
            {
                if (package.PeriodDays is not (>= 1 and <= 366)) return ("package_period_missing", result);
                var period = (source.OperationDate.DayNumber - contractVersion.ValidFrom.DayNumber) / package.PeriodDays.Value;
                scopeKey = "period:" + contractVersion.ValidFrom.AddDays(period * package.PeriodDays.Value).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            }
            var consumptionId = await consumptions.ScopeAsync(context, binding.Link.Id, stationId, scopeKey, ct);
            ScopeEntry[] history = consumptionId is not { } heldId ? [] : await (from entry in consumptions.Entries(context)
                join line in context.PreinvoiceLines.AsNoTracking() on entry.PreinvoiceLineId equals line.Id
                join draft in consumptions.Drafts(context) on line.PreinvoiceId equals draft.Id
                where entry.ConsumptionId == heldId && line.ReleasedAt == null
                select new ScopeEntry(entry.ComponentId, entry.Quantity, entry.BaseAmount, draft.Status)).ToArrayAsync(ct);
            // A new draft cannot depend on unissued coverage that may still be voided; a no-charge closure (4-N07) is
            // final like an invoice, so its consumption counts.
            if (history.Any(x => x.Status is not (PreinvoiceStatus.Invoiced or PreinvoiceStatus.NoCharge)))
                return ("package_scope_has_unissued_preinvoice", result);
            decimal quantity;
            if (component.BillingUnit is "minute" or "hour")
            {
                if (source.Timing is { } frozen)
                {
                    if (frozen.ServiceMinutes is not > 0) return ("package_measurement_missing", result);
                    quantity = decimal.Round(frozen.ServiceMinutes.Value / (component.BillingUnit == "hour" ? 60 : 1), 4, MidpointRounding.AwayFromZero);
                }
                else
                {
                var events = await context.Set<OperationServiceStatusEvent>().AsNoTracking().Where(x => x.OperationServiceId == source.ServiceId && x.OccurredAt <= source.SubmittedAt).OrderBy(x => x.OccurredAt).ToArrayAsync(ct);
                var start = events.LastOrDefault(x => x.ToStatus == ServiceExecutionStatus.InProgress)?.OccurredAt;
                var end = events.LastOrDefault(x => x.ToStatus == ServiceExecutionStatus.Completed || x.ToStatus == ServiceExecutionStatus.Exception)?.OccurredAt;
                if (start is null || end is null || end <= start) return ("package_measurement_missing", result);
                quantity = decimal.Round((decimal)(end.Value - start.Value).Ticks / TimeSpan.TicksPerMinute / (component.BillingUnit == "hour" ? 60 : 1), 4, MidpointRounding.AwayFromZero);
                }
            }
            else
            {
                if (component.BillingUnit != source.Unit) return ("package_unit_mismatch", result);
                quantity = source.Quantity;
            }
            var scope = (binding.Link.Id, scopeKey);
            var key = (binding.Link.Id, scopeKey, component.Id);
            var before = consumed.GetValueOrDefault(key, history.Where(x => x.ComponentId == component.Id).Sum(x => x.Quantity));
            var price = FinancePackagePricingPolicy.Price(package.BasePrice, component.IncludedQuantity, component.ExcessBlockSize, component.ExcessBlockPrice, before, quantity, baseReserved.Contains(scope) || history.Any(x => x.BaseAmount > 0));
            if (!price.Ready) return (price.BlockingReason, result);
            consumed[key] = before + quantity; baseReserved.Add(scope);
            var calculation = JsonSerializer.Serialize(new { package = package.PublicId, package.Code, package.VersionNumber, scope = scopeKey, stationId, currency, quantity, unit = component.BillingUnit, consumedBefore = before, includedLimit = component.IncludedQuantity, component.ExcessBlockSize, component.ExcessBlockPrice, price.BaseAmount, price.IncludedQuantity, price.ExcessQuantity, price.ExcessBlocksAfter, price.ExcessAmount, total = price.Amount });
            result.Add(source.ServiceId, new(source.ServiceId, consumptionId, binding.Link.Id, package.Scope, scopeKey, component.Id,
                quantity, package.Code, package.Name, component.BillingUnit, component.IncludedQuantity, component.ExcessBlockSize,
                component.ExcessBlockPrice, price, calculation));
        }
        return (null, result);
    }

    /// <summary>An earlier entry of a scope, with the status of the draft that holds it.</summary>
    private sealed record ScopeEntry(long ComponentId, decimal Quantity, decimal BaseAmount, PreinvoiceStatus Status);

    /// <summary>
    /// The issuance's source: it takes the scope's consumption row, creating it or raising its revision, so two issuances
    /// racing for the same scope serialize on it.
    /// </summary>
    private sealed class Reservation(DateTimeOffset now) : PackageConsumptionSource
    {
        public override async Task<long?> ScopeAsync(ElevantDbContext context, long contractPackageId, long stationId,
            string scopeKey, CancellationToken ct)
        {
            var consumption = await context.Set<PackageConsumption>().SingleOrDefaultAsync(x => x.ContractPackageId == contractPackageId && x.StationId == stationId && x.ScopeKey == scopeKey, ct);
            if (consumption is null)
            {
                consumption = new() { PublicId = Guid.CreateVersion7(), ContractPackageId = contractPackageId, StationId = stationId, ScopeKey = scopeKey, Revision = 1, CreatedAt = now, UpdatedAt = now };
                context.Add(consumption); await context.SaveChangesAsync(ct);
            }
            else
            {
                await context.Set<PackageConsumption>().Where(x => x.Id == consumption.Id).ExecuteUpdateAsync(s => s.SetProperty(x => x.Revision, x => x.Revision + 1).SetProperty(x => x.UpdatedAt, now), ct);
            }
            return consumption.Id;
        }
    }
}
