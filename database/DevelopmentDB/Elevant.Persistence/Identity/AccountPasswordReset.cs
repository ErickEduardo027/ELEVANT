using System.Data;
using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Commercial;
using Elevant.Infrastructure.Identity;
using Elevant.Infrastructure.Persistence;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Elevant.Persistence.Identity;

/// <summary>
/// Sets an account's password without Identity reset tokens. ELEVANT registers no token providers, so
/// <c>GeneratePasswordResetTokenAsync</c> throws: until 10 December 2026 every «Restablecer clave» of an internal
/// user answered 500. The temporary password an administrator gives, the airline client reset and the email link all
/// go through here, so they check the same policy and leave the account in the same state.
/// </summary>
internal static class AccountPasswordReset
{
    /// <summary>
    /// The password passes every validator of the Identity policy (14 characters or more, with an uppercase letter, a
    /// lowercase letter, a digit and a symbol; <c>DependencyInjection</c>). A blank password never does.
    /// </summary>
    public static async Task<bool> MeetsPolicyAsync(UserManager<ApplicationUser> userManager, ApplicationUser account,
        string? password)
    {
        if (string.IsNullOrWhiteSpace(password)) return false;
        foreach (var validator in userManager.PasswordValidators)
            if (!(await validator.ValidateAsync(userManager, account, password)).Succeeded)
                return false;
        return true;
    }

    /// <summary>
    /// The new password takes effect at once, saved with the caller's SaveChanges: its hash, whether the first sign-in
    /// must replace it, a new security stamp (every access and refresh token issued before stops working), no lockout
    /// and no failed attempts (otherwise a locked account would refuse the new password for up to 15 minutes, and so
    /// would the forced change, which checks it again), and a new concurrency stamp.
    /// </summary>
    public static void Apply(UserManager<ApplicationUser> userManager, ApplicationUser account, string password,
        bool mustChangePassword, DateTimeOffset now)
    {
        account.PasswordHash = userManager.PasswordHasher.HashPassword(account, password);
        account.MustChangePassword = mustChangePassword;
        account.SecurityStamp = Guid.NewGuid().ToString("N");
        account.ConcurrencyStamp = Guid.NewGuid().ToString();
        account.LockoutEnd = null;
        account.AccessFailedCount = 0;
        account.UpdatedAt = now;
    }

    /// <summary>
    /// An administrator gives an internal account a temporary password (the department's users and the
    /// superadministrator's earlier route), in one serializable transaction. The policy is checked before anything
    /// changes; then the password, the change required at the next sign-in, the new stamp, the cleared lockout and what
    /// <paramref name="record"/> adds (the route's audit and notices) are saved together. A weak password answers
    /// <c>password_policy</c> and changes nothing; an account changed meanwhile answers <c>version_conflict</c>.
    /// </summary>
    public static async Task<GovernanceResult> SetTemporaryAsync(ElevantDbContext context,
        UserManager<ApplicationUser> userManager, long accountId, string? temporaryPassword, DateTimeOffset now,
        Func<ApplicationUser, Task> record, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(temporaryPassword))
            return GovernanceResult.Failed(GovernanceFailure.Invalid, GovernanceAccountIssues.PasswordPolicy);
        string password = temporaryPassword;
        var strategy = context.Database.CreateExecutionStrategy();
        try
        {
            return await strategy.ExecuteAsync(async () =>
            {
                context.ChangeTracker.Clear();
                await using var transaction = await context.Database.BeginTransactionAsync(
                    IsolationLevel.Serializable, cancellationToken);
                var account = await context.Users.SingleOrDefaultAsync(item => item.Id == accountId, cancellationToken);
                if (account is null) return GovernanceResult.Failed(GovernanceFailure.NotFound, "not_found");
                if (!await MeetsPolicyAsync(userManager, account, password))
                    return GovernanceResult.Failed(GovernanceFailure.Invalid, GovernanceAccountIssues.PasswordPolicy);
                Apply(userManager, account, password, mustChangePassword: true, now);
                await record(account);
                await context.SaveChangesAsync(cancellationToken);
                await transaction.CommitAsync(cancellationToken);
                return GovernanceResult.Success(account.PublicId);
            });
        }
        catch (DbUpdateConcurrencyException)
        {
            context.ChangeTracker.Clear();
            return GovernanceResult.Failed(GovernanceFailure.Conflict, "version_conflict");
        }
    }
}
