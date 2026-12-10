using System.Reflection;
using System.Text.RegularExpressions;
using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Identity;
using Elevant.Application.Identity.AccountEmails;
using Elevant.Application.Identity.ChangePassword;
using Elevant.Application.Identity.CreateSession;
using Elevant.Domain.Entities.Infrastructure;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Identity;
using Elevant.Infrastructure.Persistence;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// «Restablecer clave» (10-dic): an administrator's temporary password always takes effect without Identity reset
/// tokens (ELEVANT registers no token provider, so both internal routes answered 500), the first sign-in requires the
/// change, a locked account is unlocked, a weak password changes nothing, and the audit is written. The airline client
/// reset and the email link also unlock the account.
/// </summary>
public sealed partial class SqlServerMigrationTests
{
    private static readonly Guid InternalResetRampAgent = Guid.Parse("40000000-0000-7000-8000-000000000002");
    private const string InternalResetRampEmail = "ramp.agent@dev.elevant.test";
    private const string InternalResetHumanResourcesEmail = "gestion.humana@dev.elevant.test";
    private const string InternalResetTemporary = "Temporal-Rampa!2026";
    private static readonly string[] InternalResetWeakPasswords = ["", "short", "Synthetic12345Ab", "Ñandu-2026-seguro"];

    [Fact]
    public async Task InternalPasswordReset_DepartmentRouteSetsTheTemporaryPasswordUnlocksAndRequiresTheChange()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededGovernanceProviderAsync(database, ct);
        await using var scope = provider.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<ElevantDbContext>();
        var store = scope.ServiceProvider.GetRequiredService<IDepartmentGovernanceStore>();
        var credentials = scope.ServiceProvider.GetRequiredService<ICredentialVerifier>();
        var refreshTokens = scope.ServiceProvider.GetRequiredService<IRefreshTokenStore>();
        var puj = await context.Stations.AsNoTracking().SingleAsync(item => item.Code == "PUJ", ct);

        // Five wrong passwords lock the agent for 15 minutes: even the right one is refused.
        var session = await refreshTokens.IssueAsync(InternalResetRampAgent, ct);
        Assert.NotNull(session);
        await InternalResetLockAsync(credentials, InternalResetRampEmail, ct);
        Assert.Null(await credentials.VerifyAsync(InternalResetRampEmail, InitialPasswords.RampAgent, ct));
        var locked = await InternalResetAccountAsync(context, InternalResetRampAgent, ct);
        Assert.True(locked.LockoutEnd > DateTimeOffset.UtcNow);

        // The department's administrator resets its members, never another administrator nor itself.
        var otherAdmin = await store.CreateAdministratorAsync(GovernanceSuperAdmin, "operations",
            new CreateDepartmentAccountInput("Otra", "Administradora", "otra.admin.occ@example.test",
                "Synthetic-Admin!5678", [puj.PublicId]), null, ct);
        Assert.True(otherAdmin.IsSuccess, otherAdmin.Code);
        Assert.Equal(GovernanceFailure.Forbidden, (await store.ResetUserPasswordAsync(GovernanceOccAdmin, "operations",
            otherAdmin.Id!.Value, InternalResetTemporary, ct)).Failure);
        Assert.Equal(GovernanceFailure.Protected, (await store.ResetUserPasswordAsync(GovernanceOccAdmin, "operations",
            GovernanceOccAdmin, InternalResetTemporary, ct)).Failure);
        Assert.Equal(GovernanceFailure.Forbidden, (await store.ResetUserPasswordAsync(GovernanceHumanResources,
            "operations", InternalResetRampAgent, InternalResetTemporary, ct)).Failure);
        Assert.Equal(GovernanceFailure.NotFound, (await store.ResetUserPasswordAsync(GovernanceOccAdmin, "operations",
            Guid.CreateVersion7(), InternalResetTemporary, ct)).Failure);
        Assert.Equal(GovernanceFailure.NotFound, (await store.ResetUserPasswordAsync(GovernanceSuperAdmin, "contracts",
            InternalResetRampAgent, InternalResetTemporary, ct)).Failure);
        Assert.Equal(GovernanceFailure.NotFound, (await store.ResetUserPasswordAsync(GovernanceOccAdmin, "ramp",
            InternalResetRampAgent, InternalResetTemporary, ct)).Failure);

        // A weak password names the policy and changes nothing: still locked, same password, same sessions.
        foreach (var weak in InternalResetWeakPasswords)
        {
            var refused = await store.ResetUserPasswordAsync(GovernanceOccAdmin, "operations", InternalResetRampAgent,
                weak, ct);
            Assert.Equal((GovernanceFailure.Invalid, "password_policy"), (refused.Failure, refused.Code));
        }
        await InternalResetAssertUnchangedAsync(context, locked, ct);
        Assert.Equal(0, await InternalResetAuditCountAsync(context, "governance.department_user.password_reset",
            InternalResetRampAgent, ct));

        // The temporary password: without reset tokens, the lockout cleared and every session of the account ended.
        var hintsBefore = await InternalResetHintCountAsync(context, InternalResetRampAgent, ct);
        var done = await store.ResetUserPasswordAsync(GovernanceOccAdmin, "operations", InternalResetRampAgent,
            InternalResetTemporary, ct);
        Assert.True(done.IsSuccess, done.Code);
        Assert.Equal(InternalResetRampAgent, done.Id);
        var reset = await InternalResetAccountAsync(context, InternalResetRampAgent, ct);
        Assert.True(reset.MustChangePassword);
        Assert.Null(reset.LockoutEnd);
        Assert.Equal(0, reset.AccessFailedCount);
        Assert.NotEqual(locked.SecurityStamp, reset.SecurityStamp);
        Assert.NotEqual(locked.RowVersion, reset.RowVersion);
        Assert.Equal(RefreshTokenFailure.Invalid, (await refreshTokens.RotateAsync(session!.Value, ct)).Failure);
        Assert.True((await store.ListUsersAsync(GovernanceOccAdmin, "operations", 1, 25, null, null, null, null, null,
            ct))!.Users.Single(item => item.Id == InternalResetRampAgent).MustChangePassword);

        // The next sign-in requires the change (password_change_required) and the forced change works at once.
        Assert.Null(await credentials.VerifyAsync(InternalResetRampEmail, InitialPasswords.RampAgent, ct));
        Assert.Equal(CreateSessionFailure.PasswordChangeRequired, (await InternalResetSignInAsync(scope.ServiceProvider,
            InternalResetRampEmail, InternalResetTemporary, ct)).Failure);
        var passwordChanges = scope.ServiceProvider.GetRequiredService<IPasswordChangeStore>();
        Assert.Equal(PasswordChangeOutcome.Succeeded, await new ChangePasswordHandler(credentials, passwordChanges)
            .HandleAsync(new ChangePasswordCommand(InternalResetRampEmail, InternalResetTemporary,
                "Synthetic-RampChosen!2026"), ct));
        var chosen = await credentials.VerifyAsync(InternalResetRampEmail, "Synthetic-RampChosen!2026", ct);
        Assert.Equal(InternalResetRampAgent, chosen?.AccountId);
        Assert.False(chosen!.MustChangePassword);

        // One audit entry in the department's activity; the administrators re-read their list.
        var audit = await context.AuditEntries.AsNoTracking().SingleAsync(entry =>
            entry.Action == "governance.department_user.password_reset" && entry.EntityPublicId == InternalResetRampAgent, ct);
        Assert.Equal(Department.Operations, audit.Department);
        Assert.Equal(await context.Users.AsNoTracking().Where(user => user.PublicId == GovernanceOccAdmin)
            .Select(user => (long?)user.Id).SingleAsync(ct), audit.ActorAccountId);
        Assert.True(await InternalResetHintCountAsync(context, InternalResetRampAgent, ct) > hintsBefore);

        // The super administrator also resets the department's administrators.
        var adminReset = await store.ResetUserPasswordAsync(GovernanceSuperAdmin, "operations", otherAdmin.Id.Value,
            InternalResetTemporary, ct);
        Assert.True(adminReset.IsSuccess, adminReset.Code);
        Assert.True((await InternalResetAccountAsync(context, otherAdmin.Id.Value, ct)).MustChangePassword);
    }

    [Fact]
    public async Task InternalPasswordReset_SuperAdministratorRouteSetsTheSameTemporaryPassword()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededGovernanceProviderAsync(database, ct);
        await using var scope = provider.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<ElevantDbContext>();
        var legacy = scope.ServiceProvider.GetRequiredService<IGovernanceStore>();
        var credentials = scope.ServiceProvider.GetRequiredService<ICredentialVerifier>();

        await InternalResetLockAsync(credentials, InternalResetHumanResourcesEmail, ct);
        var locked = await InternalResetAccountAsync(context, GovernanceHumanResources, ct);
        Assert.True(locked.LockoutEnd > DateTimeOffset.UtcNow);
        Assert.False(locked.MustChangePassword);

        Assert.Equal(GovernanceFailure.Forbidden, (await legacy.ResetPasswordAsync(GovernanceOccAdmin,
            GovernanceHumanResources, InternalResetTemporary, ct)).Failure);
        Assert.Equal(GovernanceFailure.NotFound, (await legacy.ResetPasswordAsync(GovernanceSuperAdmin,
            Guid.CreateVersion7(), InternalResetTemporary, ct)).Failure);

        // AVIAM's staff only. The caller's own account and another superadministrator's are protected; an airline
        // client's, even one invited that has not activated yet, belongs to the client route (which closes the
        // invitation) and is not found here. None of them changes, and nothing is audited.
        var superAdministrator = await InternalResetAccountAsync(context, GovernanceSuperAdmin, ct);
        Assert.Equal(GovernanceFailure.Protected, (await legacy.ResetPasswordAsync(GovernanceSuperAdmin,
            GovernanceSuperAdmin, InternalResetTemporary, ct)).Failure);
        await InternalResetAssertUnchangedAsync(context, superAdministrator, ct);
        await context.Users.Where(user => user.PublicId == PortalAirlineAccount).ExecuteUpdateAsync(update => update
            .SetProperty(user => user.InvitationStatus, InvitationStatus.Sent)
            .SetProperty(user => user.EmailConfirmed, false), ct);
        var invited = await InternalResetAccountAsync(context, PortalAirlineAccount, ct);
        Assert.Equal(GovernanceFailure.NotFound, (await legacy.ResetPasswordAsync(GovernanceSuperAdmin,
            PortalAirlineAccount, InternalResetTemporary, ct)).Failure);
        await InternalResetAssertUnchangedAsync(context, invited, ct);
        var stillInvited = await InternalResetAccountAsync(context, PortalAirlineAccount, ct);
        Assert.Equal(InvitationStatus.Sent, stillInvited.InvitationStatus);
        Assert.False(stillInvited.EmailConfirmed);
        var contracts = await InternalResetAccountAsync(context, GovernanceContracts, ct);
        context.Set<IdentityUserRole<long>>().Add(new IdentityUserRole<long>
        {
            UserId = contracts.Id,
            RoleId = await context.Roles.Where(role => role.NormalizedName == "SUPERADMIN").Select(role => role.Id)
                .SingleAsync(ct),
        });
        await context.SaveChangesAsync(ct);
        Assert.Equal(GovernanceFailure.Protected, (await legacy.ResetPasswordAsync(GovernanceSuperAdmin,
            GovernanceContracts, InternalResetTemporary, ct)).Failure);
        await InternalResetAssertUnchangedAsync(context, contracts, ct);
        Assert.Equal(0, await context.AuditEntries.AsNoTracking().CountAsync(entry =>
            entry.Action == "governance.user.password_reset", ct));

        foreach (var weak in InternalResetWeakPasswords)
        {
            var refused = await legacy.ResetPasswordAsync(GovernanceSuperAdmin, GovernanceHumanResources, weak, ct);
            Assert.Equal((GovernanceFailure.Invalid, "password_policy"), (refused.Failure, refused.Code));
        }
        await InternalResetAssertUnchangedAsync(context, locked, ct);
        Assert.Equal(0, await InternalResetAuditCountAsync(context, "governance.user.password_reset",
            GovernanceHumanResources, ct));

        var done = await legacy.ResetPasswordAsync(GovernanceSuperAdmin, GovernanceHumanResources,
            InternalResetTemporary, ct);
        Assert.True(done.IsSuccess, done.Code);
        Assert.Equal(GovernanceHumanResources, done.Id);
        var reset = await InternalResetAccountAsync(context, GovernanceHumanResources, ct);
        Assert.True(reset.MustChangePassword);
        Assert.Null(reset.LockoutEnd);
        Assert.Equal(0, reset.AccessFailedCount);
        Assert.NotEqual(locked.SecurityStamp, reset.SecurityStamp);
        Assert.Null(await credentials.VerifyAsync(InternalResetHumanResourcesEmail, InitialPasswords.HumanResources, ct));
        Assert.Equal(CreateSessionFailure.PasswordChangeRequired, (await InternalResetSignInAsync(scope.ServiceProvider,
            InternalResetHumanResourcesEmail, InternalResetTemporary, ct)).Failure);
        Assert.Equal(1, await InternalResetAuditCountAsync(context, "governance.user.password_reset",
            GovernanceHumanResources, ct));
    }

    [Fact]
    public async Task InternalPasswordReset_ClientAndEmailResetsAlsoUnlockTheAccount()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await PortalAccountsProviderAsync(database, ct);
        await using var scope = provider.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<ElevantDbContext>();
        var governance = scope.ServiceProvider.GetRequiredService<IDepartmentGovernanceStore>();
        var emails = scope.ServiceProvider.GetRequiredService<IAccountEmailStore>();
        var credentials = scope.ServiceProvider.GetRequiredService<ICredentialVerifier>();

        // The email link: the owner's own password works at once, even after a lockout, and needs no change.
        await InternalResetLockAsync(credentials, PortalEmailAddress, ct);
        await emails.RequestPasswordResetAsync(PortalEmailAddress, ct);
        var body = await context.Set<EmailOutboxMessage>().AsNoTracking()
            .Where(item => item.Purpose == EmailPurpose.PasswordReset).OrderByDescending(item => item.Id)
            .Select(item => item.TextBody).FirstAsync(ct);
        var token = Uri.UnescapeDataString(Regex.Match(body!, @"token=([A-Za-z0-9_\-%]+)").Groups[1].Value);
        Assert.True((await emails.ResetPasswordAsync(token, "Synthetic-PortalChosen!2026", ct)).IsSuccess);
        var byEmail = await InternalResetAccountAsync(context, PortalAirlineAccount, ct);
        Assert.Null(byEmail.LockoutEnd);
        Assert.Equal(0, byEmail.AccessFailedCount);
        Assert.False(byEmail.MustChangePassword);
        var chosen = await credentials.VerifyAsync(PortalEmailAddress, "Synthetic-PortalChosen!2026", ct);
        Assert.Equal(PortalAirlineAccount, chosen?.AccountId);
        Assert.False(chosen!.MustChangePassword);

        // The superadministrator's temporary password for a client: unlocked too, and the first sign-in changes it.
        await InternalResetLockAsync(credentials, PortalEmailAddress, ct);
        var organizationId = await (from membership in context.OrganizationMemberships.AsNoTracking()
                                    join user in context.Users.AsNoTracking() on membership.AccountId equals user.Id
                                    join organization in context.Organizations.AsNoTracking()
                                        on membership.OrganizationId equals organization.Id
                                    where user.PublicId == PortalAirlineAccount &&
                                        membership.Kind == MembershipKind.AirlineClient
                                    select organization.PublicId).SingleAsync(ct);
        var locked = await InternalResetAccountAsync(context, PortalAirlineAccount, ct);
        Assert.True(locked.LockoutEnd > DateTimeOffset.UtcNow);
        Assert.Equal("password_policy", (await governance.ResetClientUserPasswordAsync(GovernanceSuperAdmin,
            organizationId, PortalAirlineAccount, new ResetClientUserPasswordInput("short"), null, ct)).Code);
        await InternalResetAssertUnchangedAsync(context, locked, ct);
        var done = await governance.ResetClientUserPasswordAsync(GovernanceSuperAdmin, organizationId,
            PortalAirlineAccount, new ResetClientUserPasswordInput("Synthetic-PortalTemporary!2026"), null, ct);
        Assert.True(done.IsSuccess, done.Code);
        var byAdministrator = await InternalResetAccountAsync(context, PortalAirlineAccount, ct);
        Assert.Null(byAdministrator.LockoutEnd);
        Assert.Equal(0, byAdministrator.AccessFailedCount);
        Assert.True(byAdministrator.MustChangePassword);
        Assert.NotEqual(locked.SecurityStamp, byAdministrator.SecurityStamp);
        var temporary = await credentials.VerifyAsync(PortalEmailAddress, "Synthetic-PortalTemporary!2026", ct);
        Assert.Equal(PortalAirlineAccount, temporary?.AccountId);
        Assert.True(temporary!.MustChangePassword);
        Assert.Equal(1, await InternalResetAuditCountAsync(context, "governance.client_user.password_reset",
            PortalAirlineAccount, ct));
    }

    /// <summary>Five wrong passwords, as many as Identity allows (DependencyInjection): the account locks for 15 minutes.</summary>
    private static async Task InternalResetLockAsync(ICredentialVerifier credentials, string email, CancellationToken ct)
    {
        for (var attempt = 0; attempt < 5; attempt++)
            Assert.Null(await credentials.VerifyAsync(email, "Wrong-Password-Attempt!1", ct));
    }

    private static Task<ApplicationUser> InternalResetAccountAsync(ElevantDbContext context, Guid accountId,
        CancellationToken ct) =>
        context.Users.AsNoTracking().SingleAsync(user => user.PublicId == accountId, ct);

    /// <summary>A refused reset wrote nothing: the row version did not move and the lockout still holds.</summary>
    private static async Task InternalResetAssertUnchangedAsync(ElevantDbContext context, ApplicationUser before,
        CancellationToken ct)
    {
        var after = await InternalResetAccountAsync(context, before.PublicId, ct);
        Assert.Equal(before.RowVersion, after.RowVersion);
        Assert.Equal((before.PasswordHash, before.SecurityStamp, before.LockoutEnd, before.MustChangePassword),
            (after.PasswordHash, after.SecurityStamp, after.LockoutEnd, after.MustChangePassword));
    }

    private static Task<int> InternalResetAuditCountAsync(ElevantDbContext context, string action, Guid accountId,
        CancellationToken ct) =>
        context.AuditEntries.AsNoTracking().CountAsync(entry => entry.Action == action && entry.EntityPublicId == accountId,
            ct);

    /// <summary>Change hints about the account sent to the department's users list (re-read through REST).</summary>
    private static Task<int> InternalResetHintCountAsync(ElevantDbContext context, Guid accountId, CancellationToken ct)
    {
        var resource = accountId.ToString("D");
        return context.OutboxMessages.AsNoTracking().CountAsync(message =>
            message.PayloadJson.Contains("department_users") && message.PayloadJson.Contains(resource), ct);
    }

    /// <summary>The sign-in of the API (CreateSession); it must stop before any token is issued.</summary>
    private static Task<CreateSessionResult> InternalResetSignInAsync(IServiceProvider services, string email,
        string password, CancellationToken ct) =>
        new CreateSessionHandler(services.GetRequiredService<ICredentialVerifier>(),
                services.GetRequiredService<IActorContextResolver>(),
                DispatchProxy.Create<IAccessTokenIssuer, InternalResetNoTokenIssuer>(),
                services.GetRequiredService<IRefreshTokenStore>(), services.GetRequiredService<IAccountEmailStore>(),
                new AccountEmailOptions(), TimeProvider.System)
            .HandleAsync(new CreateSessionCommand(email, password), ct);

    /// <summary>A session that must change its password never reaches the token issuer.</summary>
    public class InternalResetNoTokenIssuer : DispatchProxy
    {
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args) =>
            throw new InvalidOperationException("No token is issued while the password must be changed.");
    }
}
