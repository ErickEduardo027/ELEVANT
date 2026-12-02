using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Operations;
using Elevant.Domain.Entities.Operations;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Operations;
using Elevant.Persistence.Operations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// CN-76: an operation handed off before its push-back signs the Service Order with the departure the flight leg
/// gives (the scheduled time); after OCC approved it, the feed or the demo flight stamps the take-off on that leg. The
/// approved order is still the signed one: OCC's view, the PDF it downloads and the airline's copy show the signed
/// content with both signatures, never «sin firmas», while approving and reopening keep judging the live content.
/// Only the Service Order is frozen, and it is the version the approval stood on, not merely the newest signed one.
/// </summary>
public sealed partial class SqlServerMigrationTests
{
    [Fact]
    public async Task Cn76ApprovedServiceOrderKeepsItsSignaturesWhenTheLegTakeOffArrivesAfterTheApproval()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await TimingProviderAsync(database, ct);
        var installation = await RegisterTimingTabletAsync(provider, "81000000-0000-7000-8000-0000000000f6", ct);
        var (state, scheduledDeparture) = await Cn76PrepareAsync(database, ct);

        // 1. Signed on the ramp with the scheduled departure, handed off and approved.
        await SignServiceOrderAsync(provider, TimingAgent, TimingStation, TimingOperation, installation, ct);
        var signed = await Cn76OccFormAsync(provider, OperationDocumentKind.ServiceOrder, ct);
        Assert.True(signed.IsFullySigned);
        Assert.Equal(scheduledDeparture, signed.Content.Flight.DepartureAt);
        var handOffKey = await Cn76HandOffAsync(provider, installation, ct);
        var detail = await Cn76DetailAsync(provider, ct);
        Assert.Equal(ServiceOrderStates.FullySigned, detail.ServiceOrderState);
        await Cn76ApproveAsync(provider, handOffKey, ct);

        // 2. The take-off reaches the leg after the approval, as the feed and the demo flight stamp it.
        await Cn76StampTakeOffAsync(database, state, scheduledDeparture.AddMinutes(6), ct);

        // 3. The live content no longer matches the signature (approving and reopening still judge it) ...
        Assert.Equal(ServiceOrderStates.Stale, (await Cn76DetailAsync(provider, ct)).ServiceOrderState);

        // ... but OCC's view and its PDF are the approved order as signed, with both signatures.
        var occ = await Cn76OccFormAsync(provider, OperationDocumentKind.ServiceOrder, ct);
        Assert.True(occ.IsFullySigned);
        Assert.Empty(occ.StaleRoles);
        Assert.Equal(signed.ContentSha256, occ.ContentSha256);
        Assert.Equal(scheduledDeparture, occ.Content.Flight.DepartureAt);
        Assert.All(occ.Signatures, signature => Assert.Equal(signed.ContentSha256, signature.DocumentSha256));
        await using (var scope = provider.CreateAsyncScope())
            Assert.Null(await scope.ServiceProvider.GetRequiredService<IOperationDocumentStore>()
                .ReadCorrectedServiceOrderForOccAsync([TimingStation], TimingOperation, ct));
        var pdf = new OperationDocumentPdfRenderer().Render(occ.Content, occ.ContentSha256, occ.Signatures,
            new Dictionary<Guid, DamagePhoto>());
        Assert.Equal("%PDF"u8.ToArray(), pdf[..4]);

        // 4. The airline's copy is the same signed order.
        Guid organization;
        await using (var check = CreateContext(database.ConnectionString))
            organization = await (from turnaround in check.Turnarounds
                                  join airline in check.Airlines on turnaround.AirlineId equals airline.Id
                                  join item in check.Organizations on airline.OrganizationId equals item.Id
                                  where turnaround.Id == state.TurnaroundId
                                  select item.PublicId).SingleAsync(ct);
        SignedOperationDocument portal;
        await using (var scope = provider.CreateAsyncScope())
            portal = (await scope.ServiceProvider.GetRequiredService<IOperationDocumentStore>()
                .ReadSignedServiceOrderForAirlineAsync(organization, TimingOperation, ct))!;
        Assert.Equal(signed.ContentSha256, portal.ContentSha256);
        Assert.Equal(2, portal.Signatures.Count);
        Assert.Equal(scheduledDeparture, portal.Content.Flight.DepartureAt);
    }

    /// <summary>
    /// The approval stands only on the Service Order: a Flight Report the coordinator signed and that changed before
    /// the approval (a milestone recorded after the signature) keeps its live content with the coordinator's signature
    /// stale once the operation is approved and its take-off arrives; it never turns back into the older signed one.
    /// </summary>
    [Fact]
    public async Task Cn76ApprovedFlightReportChangedAfterItsSignatureKeepsItsLiveContent()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await TimingProviderAsync(database, ct);
        var installation = await RegisterTimingTabletAsync(provider, "81000000-0000-7000-8000-0000000000f7", ct);
        var (state, scheduledDeparture) = await Cn76PrepareAsync(database, ct);
        await SignServiceOrderAsync(provider, TimingAgent, TimingStation, TimingOperation, installation, ct);

        // 1. The coordinator signs the Flight Report as it is (v1).
        var report = await Cn76OccFormAsync(provider, OperationDocumentKind.FlightReport, ct);
        await using (var scope = provider.CreateAsyncScope())
        {
            var signedReport = await scope.ServiceProvider.GetRequiredService<IOperationDocumentStore>().SignAsync(
                new OperationDocumentSignRequest(TimingAgent, [TimingStation], TimingOperation,
                    OperationDocumentKind.FlightReport, OperationSignatureRole.Coordinator, "Riley Ramp",
                    report.ContentSha256, [[0.1m, 0.5m, 0.4m, 0.2m]], DateTimeOffset.UtcNow, installation,
                    Guid.NewGuid(), "cn76-report-sign"), ct);
            Assert.True(signedReport.IsSuccess, $"{signedReport.Failure} {signedReport.Code}");
        }
        Assert.True((await Cn76OccFormAsync(provider, OperationDocumentKind.FlightReport, ct)).IsFullySigned);

        // 2. A milestone is recorded after that signature; nobody signs the report again. OCC approves on the order.
        var walkaround = scheduledDeparture.AddMinutes(-50);
        await using (var setup = CreateContext(database.ConnectionString))
        {
            setup.Set<OperationMilestone>().Add(new OperationMilestone
            {
                PublicId = Guid.CreateVersion7(), GroundOperationId = state.OperationId, Code = "WALKAROUND_START",
                ActualAt = walkaround, Status = MilestoneStatus.Actual, Source = OperationalDataSource.Manual,
                CreatedAt = DateTimeOffset.UtcNow, UpdatedAt = DateTimeOffset.UtcNow,
            });
            await setup.SaveChangesAsync(ct);
        }
        var handOffKey = await Cn76HandOffAsync(provider, installation, ct);
        await Cn76ApproveAsync(provider, handOffKey, ct);
        await Cn76StampTakeOffAsync(database, state, scheduledDeparture.AddMinutes(6), ct);

        // 3. The approved report is its live content, with the coordinator's signature stale, not v1 as signed.
        var approved = await Cn76OccFormAsync(provider, OperationDocumentKind.FlightReport, ct);
        Assert.Contains(approved.Content.Milestones, item => item.Code == "WALKAROUND_START" && item.At == walkaround);
        Assert.NotEqual(report.ContentSha256, approved.ContentSha256);
        Assert.False(approved.IsFullySigned);
        Assert.Equal([OperationSignatureRole.Coordinator], approved.StaleRoles);
        // The Service Order is still the approved one, signed.
        Assert.True((await Cn76OccFormAsync(provider, OperationDocumentKind.ServiceOrder, ct)).IsFullySigned);
    }

    /// <summary>
    /// OCC excluded a service from billing (a corrected version of the signed order) and included it again before
    /// approving, so the approval stood on the signed order. When the take-off arrives after the approval, the approved
    /// order is that signed version, not the newer correction OCC undid.
    /// </summary>
    [Fact]
    public async Task Cn76ApprovedServiceOrderIsTheSignedVersionWhenOccUndidItsCorrectionBeforeApproving()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await TimingProviderAsync(database, ct);
        var installation = await RegisterTimingTabletAsync(provider, "81000000-0000-7000-8000-0000000000f8", ct);
        var (state, scheduledDeparture) = await Cn76PrepareAsync(database, ct);
        await SignServiceOrderAsync(provider, TimingAgent, TimingStation, TimingOperation, installation, ct);
        var signed = await Cn76OccFormAsync(provider, OperationDocumentKind.ServiceOrder, ct);
        var handOffKey = await Cn76HandOffAsync(provider, installation, ct);
        async Task Exclude(bool excluded, string reason)
        {
            var detail = await Cn76DetailAsync(provider, ct);
            await using var scope = provider.CreateAsyncScope();
            var result = await scope.ServiceProvider.GetRequiredService<IOccReviewStore>().SetServiceBillingExclusionAsync(
                new OccReviewBillingExclusionRequest(TimingOcc, [TimingStation], TimingOperation, state.ServicePublicIds[1],
                    handOffKey, detail.ConcurrencyToken, excluded, reason, Guid.NewGuid(), Guid.NewGuid(), "cn76-exclusion"),
                ct);
            Assert.True(result.IsSuccess, result.Code);
        }

        // 1. OCC excludes the service in exception (a corrected version) and includes it again: the signed order.
        await Exclude(true, "La GPU falló y la aerolínea no la acepta");
        Assert.Equal(ServiceOrderStates.Corrected, (await Cn76DetailAsync(provider, ct)).ServiceOrderState);
        await Exclude(false, "Se revisó con la aerolínea");
        Assert.Equal(ServiceOrderStates.FullySigned, (await Cn76DetailAsync(provider, ct)).ServiceOrderState);
        await Cn76ApproveAsync(provider, handOffKey, ct);

        // 2. The take-off arrives: the approved order is the signed one, without the undone exclusion.
        await Cn76StampTakeOffAsync(database, state, scheduledDeparture.AddMinutes(6), ct);
        var occ = await Cn76OccFormAsync(provider, OperationDocumentKind.ServiceOrder, ct);
        Assert.True(occ.IsFullySigned);
        Assert.Equal(signed.ContentSha256, occ.ContentSha256);
        Assert.DoesNotContain(occ.Content.Services, line =>
            line.Name.EndsWith(OperationDocumentAssembler.ExcludedLineSuffix, StringComparison.Ordinal));
        await using var check = provider.CreateAsyncScope();
        Assert.Null(await check.ServiceProvider.GetRequiredService<IOperationDocumentStore>()
            .ReadCorrectedServiceOrderForOccAsync([TimingStation], TimingOperation, ct));
    }

    /// <summary>
    /// Riley's operation ready to hand off before its push-back: no PUSHBACK milestone, the departure is the
    /// provider's leg, scheduled and not yet flown.
    /// </summary>
    private static async Task<(ReviewOperationState State, DateTimeOffset ScheduledDeparture)> Cn76PrepareAsync(
        TemporaryDatabase database, CancellationToken ct)
    {
        var blockOn = new DateTimeOffset(2026, 11, 30, 15, 57, 0, TimeSpan.FromHours(-4)).ToUniversalTime();
        var scheduledDeparture = blockOn.AddMinutes(60);
        await using var setup = CreateContext(database.ConnectionString);
        var state = await PrepareReviewOperationAsync(setup, blockOn, 2m, ct);
        setup.Set<OperationMilestone>().Remove(await setup.Set<OperationMilestone>().SingleAsync(item =>
            item.GroundOperationId == state.OperationId && item.Code == "PUSHBACK", ct));
        var departure = await setup.FlightLegs.SingleAsync(leg => leg.TurnaroundId == state.TurnaroundId &&
            leg.Direction == FlightDirection.Departure, ct);
        departure.ScheduledAt = scheduledDeparture;
        departure.ActualAt = null;
        departure.Source = OperationalDataSource.ExternalProvider;
        await setup.SaveChangesAsync(ct);
        return (state, scheduledDeparture);
    }

    private static async Task<OperationDocumentData> Cn76OccFormAsync(IServiceProvider provider,
        OperationDocumentKind kind, CancellationToken ct)
    {
        await using var scope = provider.CreateAsyncScope();
        return (await scope.ServiceProvider.GetRequiredService<IOperationDocumentStore>()
                .ReadForOccAsync([TimingStation], TimingOperation, ct))!
            .Documents.Single(item => item.Content.Kind == kind);
    }

    private static async Task<OccReviewDetailData> Cn76DetailAsync(IServiceProvider provider, CancellationToken ct)
    {
        await using var scope = provider.CreateAsyncScope();
        return (await scope.ServiceProvider.GetRequiredService<IOccReviewStore>()
            .GetDetailAsync(TimingOperation, [TimingStation], ct))!;
    }

    private static async Task<Guid> Cn76HandOffAsync(IServiceProvider provider, Guid installation, CancellationToken ct)
    {
        var handOffKey = Guid.NewGuid();
        await using var scope = provider.CreateAsyncScope();
        var handedOff = await scope.ServiceProvider.GetRequiredService<IRampOperationSubmissionStore>().SubmitAsync(
            new RampOperationSubmissionWriteRequest(TimingAgent, [TimingStation], TimingOperation, installation, handOffKey,
                null, Guid.NewGuid(), "cn76-handoff"), ct);
        Assert.True(handedOff.IsSuccess, handedOff.Failure?.ToString());
        return handOffKey;
    }

    private static async Task Cn76ApproveAsync(IServiceProvider provider, Guid handOffKey, CancellationToken ct)
    {
        var detail = await Cn76DetailAsync(provider, ct);
        await using var scope = provider.CreateAsyncScope();
        var approved = await scope.ServiceProvider.GetRequiredService<IOccReviewStore>().DecideAsync(
            new OccReviewDecisionWriteRequest(TimingOcc, [TimingStation], TimingOperation, handOffKey,
                detail.ConcurrencyToken, "Approved", null, Guid.NewGuid(), "cn76-decide", Guid.NewGuid()), ct);
        Assert.True(approved.IsSuccess, approved.Code);
    }

    /// <summary>The take-off reaches the leg after the approval, as the feed and the demo flight stamp it.</summary>
    private static async Task Cn76StampTakeOffAsync(TemporaryDatabase database, ReviewOperationState state,
        DateTimeOffset takeOff, CancellationToken ct)
    {
        await using var feed = CreateContext(database.ConnectionString);
        var departure = await feed.FlightLegs.SingleAsync(leg => leg.TurnaroundId == state.TurnaroundId &&
            leg.Direction == FlightDirection.Departure, ct);
        departure.ActualAt = takeOff;
        departure.UpdatedAt = DateTimeOffset.UtcNow;
        await feed.SaveChangesAsync(ct);
    }
}
