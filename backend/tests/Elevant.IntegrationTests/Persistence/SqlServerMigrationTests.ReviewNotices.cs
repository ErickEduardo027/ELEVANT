using Elevant.Application.Abstractions.Operations;
using Elevant.Domain.Entities.Operations;
using Elevant.Application.Operations;
using Elevant.Persistence.Realtime;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// CN-48: the OCC decision on a hand-off (approve or return) resolves the «operation_submitted» alerts that still wait
/// unread in every OCC inbox for that operation, in the decision's transaction, and announces each one on its
/// recipient's «notifications» stream; alerts of other operations and alerts already read are left alone.
/// </summary>
public sealed partial class SqlServerMigrationTests
{
    [Theory]
    [InlineData("Approved", null)]
    [InlineData("Returned", "Corregir la hora de calzos")]
    public async Task ReviewNotices_TheDecisionReadsTheHandOffAlertsOfEveryOccRecipient(string outcome, string? reason)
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
        var installation = await RegisterTimingTabletAsync(provider, "81000000-0000-7000-8000-0000000000e8", ct);
        var blockOn = new DateTimeOffset(2026, 8, 18, 12, 10, 0, TimeSpan.FromHours(-4)).ToUniversalTime();
        ReviewOperationState state;
        await using (var setup = CreateContext(database.ConnectionString))
            state = await PrepareReviewOperationAsync(setup, blockOn, 2m, ct);
        await SignServiceOrderAsync(provider, TimingAgent, TimingStation, TimingOperation, installation, ct);
        var handOffKey = Guid.NewGuid();
        var handedOff = await Run(services => services.GetRequiredService<IRampOperationSubmissionStore>().SubmitAsync(
            new RampOperationSubmissionWriteRequest(TimingAgent, [TimingStation], TimingOperation, installation, handOffKey,
                null, Guid.NewGuid(), "review-notices-handoff"), ct));
        Assert.True(handedOff.IsSuccess, handedOff.Failure?.ToString());

        // The hand-off alerted the seeded OCC account; a second OCC recipient, an alert someone already read, and the
        // hand-off alert of another operation are added beside it.
        var now = DateTimeOffset.UtcNow;
        var marker = new DateTimeOffset(now.Ticks - now.Ticks % TimeSpan.TicksPerMillisecond, TimeSpan.Zero)
            .AddMinutes(-30);
        long occId, secondRecipientId, otherOperationId;
        Guid readNoticeId, otherNoticeId;
        await using (var setup = CreateContext(database.ConnectionString))
        {
            occId = await setup.Users.Where(item => item.PublicId == TimingOcc).Select(item => item.Id).SingleAsync(ct);
            var existing = Assert.Single(await setup.OperationalNotifications.AsNoTracking()
                .Where(item => item.GroundOperationId == state.OperationId && item.Kind == "operation_submitted")
                .ToArrayAsync(ct));
            Assert.Equal(occId, existing.RecipientAccountId);
            Assert.Null(existing.ReadAt);
            var ids = await setup.Users.Where(item => item.Id != occId).OrderBy(item => item.Id)
                .Select(item => item.Id).Take(2).ToArrayAsync(ct);
            secondRecipientId = ids[0];
            var thirdRecipientId = ids[1];
            otherOperationId = await setup.GroundOperations.Where(item => item.Id != state.OperationId)
                .OrderBy(item => item.Id).Select(item => item.Id).FirstAsync(ct);
            OperationalNotification Notice(long recipient, long operation, Guid source, DateTimeOffset? readAt) => new()
            {
                PublicId = Guid.CreateVersion7(), RecipientAccountId = recipient, StationId = existing.StationId,
                GroundOperationId = operation, SourceId = source, Kind = "operation_submitted",
                OccurredAt = existing.OccurredAt, ReadAt = readAt, CreatedAt = existing.CreatedAt, UpdatedAt = marker,
            };
            var second = Notice(secondRecipientId, state.OperationId, handOffKey, null);
            var alreadyRead = Notice(thirdRecipientId, state.OperationId, handOffKey, marker);
            var otherOperation = Notice(secondRecipientId, otherOperationId, Guid.NewGuid(), null);
            setup.OperationalNotifications.AddRange(second, alreadyRead, otherOperation);
            await setup.SaveChangesAsync(ct);
            readNoticeId = alreadyRead.PublicId;
            otherNoticeId = otherOperation.PublicId;
        }
        long hintsBefore;
        await using (var check = CreateContext(database.ConnectionString))
            hintsBefore = await check.OutboxMessages.MaxAsync(item => (long?)item.Id, ct) ?? 0;

        var token = (await Run(async services =>
            (await services.GetRequiredService<IOccReviewStore>().GetDetailAsync(TimingOperation, [TimingStation], ct))!))
            .ConcurrencyToken;
        var decided = await Run(services => services.GetRequiredService<IOccReviewStore>().DecideAsync(
            new OccReviewDecisionWriteRequest(TimingOcc, [TimingStation], TimingOperation, handOffKey, token, outcome,
                reason, Guid.NewGuid(), "review-notices-decide", Guid.NewGuid()), ct));
        Assert.True(decided.IsSuccess, decided.Code);

        await using var after = CreateContext(database.ConnectionString);
        var decidedAt = (await after.ReviewDecisions.AsNoTracking()
            .SingleAsync(item => item.PublicId == decided.CommitAuditId, ct)).DecidedAt;
        var notices = await after.OperationalNotifications.AsNoTracking()
            .Where(item => item.Kind == "operation_submitted").ToArrayAsync(ct);
        var resolved = notices.Where(item => item.GroundOperationId == state.OperationId &&
            item.PublicId != readNoticeId).ToArray();
        Assert.Equal(new[] { occId, secondRecipientId }.Order().ToArray(),
            resolved.Select(item => item.RecipientAccountId).Order().ToArray());
        Assert.All(resolved, item => Assert.Equal(decidedAt, item.ReadAt));
        var untouchedRead = notices.Single(item => item.PublicId == readNoticeId);
        Assert.Equal(marker, untouchedRead.ReadAt);
        Assert.Equal(marker, untouchedRead.UpdatedAt);
        var untouchedOther = notices.Single(item => item.PublicId == otherNoticeId);
        Assert.Null(untouchedOther.ReadAt);
        Assert.Equal(otherOperationId, untouchedOther.GroundOperationId);

        var hints = (await after.OutboxMessages.AsNoTracking()
                .Where(item => item.Id > hintsBefore && item.EventType == "account.changed.v1").ToArrayAsync(ct))
            .Select(AccountChangeOutboxWriter.Decode)
            .Where(item => item.Resource == "notifications")
            .ToArray();
        foreach (var notice in resolved)
            Assert.Single(hints, item => item.RecipientAccountId == notice.RecipientAccountId &&
                item.ResourceId == notice.PublicId && item.StationId == notice.StationId);
        Assert.DoesNotContain(hints, item => item.ResourceId == readNoticeId || item.ResourceId == otherNoticeId);
    }
}
