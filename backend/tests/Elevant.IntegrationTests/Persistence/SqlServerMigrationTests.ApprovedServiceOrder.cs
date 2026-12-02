using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Operations;
using Elevant.Domain.Entities.Operations;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Operations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// CN-76: an operation handed off before its push-back signs the Service Order with the departure the flight leg
/// gives (the scheduled time); after OCC approved it, the feed or the demo flight stamps the take-off on that leg. The
/// approved order is still the signed one: OCC's view, the PDF it downloads and the airline's copy show the signed
/// content with both signatures, never «sin firmas», while approving and reopening keep judging the live content.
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
        async Task<T> Run<T>(Func<IServiceProvider, Task<T>> action)
        {
            await using var scope = provider.CreateAsyncScope();
            return await action(scope.ServiceProvider);
        }
        var installation = await RegisterTimingTabletAsync(provider, "81000000-0000-7000-8000-0000000000f6", ct);
        var blockOn = new DateTimeOffset(2026, 11, 30, 15, 57, 0, TimeSpan.FromHours(-4)).ToUniversalTime();
        var scheduledDeparture = blockOn.AddMinutes(60);
        ReviewOperationState state;
        await using (var setup = CreateContext(database.ConnectionString))
        {
            state = await PrepareReviewOperationAsync(setup, blockOn, 2m, ct);
            // Handed off before the push-back: no PUSHBACK milestone, the departure is the provider's leg, not yet flown.
            setup.Set<OperationMilestone>().Remove(await setup.Set<OperationMilestone>().SingleAsync(item =>
                item.GroundOperationId == state.OperationId && item.Code == "PUSHBACK", ct));
            var departure = await setup.FlightLegs.SingleAsync(leg => leg.TurnaroundId == state.TurnaroundId &&
                leg.Direction == FlightDirection.Departure, ct);
            departure.ScheduledAt = scheduledDeparture;
            departure.ActualAt = null;
            departure.Source = OperationalDataSource.ExternalProvider;
            await setup.SaveChangesAsync(ct);
        }
        Task<OperationDocumentData> OccOrderAsync() => Run(async services =>
            (await services.GetRequiredService<IOperationDocumentStore>()
                .ReadForOccAsync([TimingStation], TimingOperation, ct))!
            .Documents.Single(item => item.Content.Kind == OperationDocumentKind.ServiceOrder));

        // 1. Signed on the ramp with the scheduled departure, handed off and approved.
        await SignServiceOrderAsync(provider, TimingAgent, TimingStation, TimingOperation, installation, ct);
        var signed = await OccOrderAsync();
        Assert.True(signed.IsFullySigned);
        Assert.Equal(scheduledDeparture, signed.Content.Flight.DepartureAt);
        var handOffKey = Guid.NewGuid();
        var handedOff = await Run(services => services.GetRequiredService<IRampOperationSubmissionStore>().SubmitAsync(
            new RampOperationSubmissionWriteRequest(TimingAgent, [TimingStation], TimingOperation, installation, handOffKey,
                null, Guid.NewGuid(), "cn76-handoff"), ct));
        Assert.True(handedOff.IsSuccess, handedOff.Failure?.ToString());
        Task<OccReviewDetailData> DetailAsync() => Run(async services =>
            (await services.GetRequiredService<IOccReviewStore>().GetDetailAsync(TimingOperation, [TimingStation], ct))!);
        var detail = await DetailAsync();
        Assert.Equal(ServiceOrderStates.FullySigned, detail.ServiceOrderState);
        var approved = await Run(services => services.GetRequiredService<IOccReviewStore>().DecideAsync(
            new OccReviewDecisionWriteRequest(TimingOcc, [TimingStation], TimingOperation, handOffKey,
                detail.ConcurrencyToken, "Approved", null, Guid.NewGuid(), "cn76-decide", Guid.NewGuid()), ct));
        Assert.True(approved.IsSuccess, approved.Code);

        // 2. The take-off reaches the leg after the approval, as the feed and the demo flight stamp it.
        await using (var feed = CreateContext(database.ConnectionString))
        {
            var departure = await feed.FlightLegs.SingleAsync(leg => leg.TurnaroundId == state.TurnaroundId &&
                leg.Direction == FlightDirection.Departure, ct);
            departure.ActualAt = scheduledDeparture.AddMinutes(6);
            departure.UpdatedAt = DateTimeOffset.UtcNow;
            await feed.SaveChangesAsync(ct);
        }

        // 3. The live content no longer matches the signature (approving and reopening still judge it) ...
        Assert.Equal(ServiceOrderStates.Stale, (await DetailAsync()).ServiceOrderState);

        // ... but OCC's view and its PDF are the approved order as signed, with both signatures.
        var occ = await OccOrderAsync();
        Assert.True(occ.IsFullySigned);
        Assert.Empty(occ.StaleRoles);
        Assert.Equal(signed.ContentSha256, occ.ContentSha256);
        Assert.Equal(scheduledDeparture, occ.Content.Flight.DepartureAt);
        Assert.All(occ.Signatures, signature => Assert.Equal(signed.ContentSha256, signature.DocumentSha256));
        Assert.Null(await Run(services => services.GetRequiredService<IOperationDocumentStore>()
            .ReadCorrectedServiceOrderForOccAsync([TimingStation], TimingOperation, ct)));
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
        var portal = (await Run(services => services.GetRequiredService<IOperationDocumentStore>()
            .ReadSignedServiceOrderForAirlineAsync(organization, TimingOperation, ct)))!;
        Assert.Equal(signed.ContentSha256, portal.ContentSha256);
        Assert.Equal(2, portal.Signatures.Count);
        Assert.Equal(scheduledDeparture, portal.Content.Flight.DepartureAt);
    }
}
