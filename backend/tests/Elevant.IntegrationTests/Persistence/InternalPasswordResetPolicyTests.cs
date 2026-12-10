using Elevant.Infrastructure.Identity;
using Elevant.Persistence;
using Elevant.Persistence.Identity;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// The password a reset sets (10-dic), without a database: the policy is the one the API registers, and applying a
/// password unlocks the account, ends its sessions and says whether the first sign-in must replace it.
/// </summary>
public sealed class InternalPasswordResetPolicyTests
{
    /// <summary>The API's Identity registration; nothing connects to the (unreachable) server.</summary>
    private static ServiceProvider Provider() => new ServiceCollection().AddLogging()
        .AddSingleton(TimeProvider.System)
        .AddPersistence(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:ElevantDatabase"] =
                "Server=127.0.0.1,1;Database=ElevantUnused;Integrated Security=true;Encrypt=true;TrustServerCertificate=true;Connect Timeout=1",
        }).Build())
        .BuildServiceProvider();

    /// <summary>
    /// Identity's own rule, which the web must mirror: 14 characters with an ASCII uppercase, an ASCII lowercase and a
    /// digit, and a symbol, which is any character outside A–Z, a–z and 0–9. So ñ or á count as symbols, never as
    /// letters: «Ñ» is not the uppercase a password needs.
    /// </summary>
    [Theory]
    [InlineData("Temporal-Rampa!2026", true)]
    [InlineData("Mantequilla2026ñ", true)]
    [InlineData("Cancióndel2026A", true)]
    [InlineData("Ñandu-2026-seguro", false)]
    [InlineData("Synthetic12345Ab", false)]
    [InlineData("synthetic-12345!", false)]
    [InlineData("SYNTHETIC-12345!", false)]
    [InlineData("Synthetic-Abcde!", false)]
    [InlineData("Short-1a", false)]
    [InlineData("", false)]
    [InlineData("              ", false)]
    public async Task InternalPasswordReset_PolicyIsIdentitysWithAsciiLettersAndDigits(string password, bool accepted)
    {
        await using var provider = Provider();
        await using var scope = provider.CreateAsyncScope();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();

        Assert.Equal(accepted, await AccountPasswordReset.MeetsPolicyAsync(users, new ApplicationUser(), password));
    }

    /// <summary>
    /// Why the reset sets the hash itself: the API registers Identity without token providers, so the reset token the
    /// two internal routes asked for until 10-dic could never be issued (their 500).
    /// </summary>
    [Fact]
    public async Task InternalPasswordReset_TheApiRegistersNoIdentityTokenProvider()
    {
        await using var provider = Provider();
        await using var scope = provider.CreateAsyncScope();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();

        await Assert.ThrowsAsync<NotSupportedException>(() => users.GeneratePasswordResetTokenAsync(
            new ApplicationUser { UserName = "ramp.agent@dev.elevant.test", SecurityStamp = "stamp" }));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task InternalPasswordReset_ApplyUnlocksEndsTheSessionsAndSetsTheChangeRequirement(bool mustChange)
    {
        await using var provider = Provider();
        await using var scope = provider.CreateAsyncScope();
        var users = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
        var now = new DateTimeOffset(2026, 12, 10, 15, 0, 0, TimeSpan.Zero);
        var account = new ApplicationUser
        {
            UserName = "ramp.agent@dev.elevant.test", SecurityStamp = "stamp-before", ConcurrencyStamp = "concurrency-before",
            LockoutEnabled = true, LockoutEnd = now.AddMinutes(12), AccessFailedCount = 4, MustChangePassword = !mustChange,
            UpdatedAt = now.AddDays(-3),
        };

        AccountPasswordReset.Apply(users, account, "Temporal-Rampa!2026", mustChange, now);

        Assert.Equal(mustChange, account.MustChangePassword);
        Assert.Null(account.LockoutEnd);
        Assert.Equal(0, account.AccessFailedCount);
        Assert.True(account.LockoutEnabled);
        Assert.False(string.IsNullOrWhiteSpace(account.SecurityStamp));
        Assert.NotEqual("stamp-before", account.SecurityStamp);
        Assert.NotEqual("concurrency-before", account.ConcurrencyStamp);
        Assert.Equal(now, account.UpdatedAt);
        Assert.NotEqual(PasswordVerificationResult.Failed,
            users.PasswordHasher.VerifyHashedPassword(account, account.PasswordHash!, "Temporal-Rampa!2026"));
        Assert.Equal(PasswordVerificationResult.Failed,
            users.PasswordHasher.VerifyHashedPassword(account, account.PasswordHash!, "Synthetic-Ramp!2345"));
    }
}
