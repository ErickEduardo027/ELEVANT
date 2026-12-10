using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Reflection;
using System.Text.Json;
using Elevant.Application.Abstractions.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Elevant.IntegrationTests.Api;

/// <summary>
/// «Restablecer clave» of a department's user over HTTP (10-dic): the route hands the store who asks, the department, the
/// account and the temporary password, and answers the account id or a Problem Details code the web explains, never a
/// 500. The store's own decisions (members only, never another administrator nor oneself) are covered against SQL Server
/// by <c>SqlServerMigrationTests.InternalPasswordReset_*</c>.
/// </summary>
public sealed class DepartmentUserPasswordResetEndpointsTests(ElevantApiFactory factory)
    : IClassFixture<ElevantApiFactory>
{
    private static readonly Guid AccountId = Guid.Parse("40000000-0000-7000-8000-000000000001");
    private static readonly Guid MemberId = Guid.Parse("70000000-0000-7000-8000-0000000000a1");
    private static readonly Guid AdministratorId = Guid.Parse("70000000-0000-7000-8000-0000000000a2");
    private static readonly Guid UnknownId = Guid.Parse("70000000-0000-7000-8000-0000000000a3");
    private const string Temporary = "Temporal-Rampa!2026";

    public static TheoryData<string, Guid, string, HttpStatusCode, string?> Outcomes => new()
    {
        { "operations", MemberId, Temporary, HttpStatusCode.OK, null },
        { "operations", MemberId, "short", HttpStatusCode.BadRequest, "password_policy" },
        { "operations", AdministratorId, Temporary, HttpStatusCode.Forbidden, "forbidden" },
        { "finance", MemberId, Temporary, HttpStatusCode.Forbidden, "forbidden" },
        { "operations", AccountId, Temporary, HttpStatusCode.Conflict, "protected_user" },
        { "operations", UnknownId, Temporary, HttpStatusCode.NotFound, "not_found" },
    };

    [Theory]
    [MemberData(nameof(Outcomes))]
    public async Task InternalPasswordReset_TheDepartmentRouteAnswersTheAccountOrACode(string department, Guid userId,
        string password, HttpStatusCode status, string? code)
    {
        var calls = new List<object?[]>();
        var store = DispatchProxy.Create<IDepartmentGovernanceStore, ResetStoreProxy>();
        ((ResetStoreProxy)(object)store).Handler = (method, arguments) =>
        {
            if (method.Name != nameof(IDepartmentGovernanceStore.ResetUserPasswordAsync))
                throw new NotSupportedException(method.Name);
            calls.Add(arguments!);
            return Task.FromResult(Decide((string)arguments![1]!, (Guid)arguments[2]!, (string)arguments[3]!));
        };
        await using var application = factory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IDepartmentGovernanceStore>();
            services.AddSingleton(store);
        }));
        using var client = Authorized(application);
        var ct = TestContext.Current.CancellationToken;

        using var response = await client.PostAsJsonAsync(
            $"/api/v1/governance/departments/{department}/users/{userId}/password-reset",
            new { temporaryPassword = password }, ct);

        Assert.Equal(status, response.StatusCode);
        var call = Assert.Single(calls);
        Assert.Equal((AccountId, department, userId, password),
            ((Guid)call[0]!, (string)call[1]!, (Guid)call[2]!, (string)call[3]!));
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct));
        if (code is null)
        {
            Assert.Equal(userId, body.RootElement.GetProperty("id").GetGuid());
            return;
        }
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(code, body.RootElement.GetProperty("code").GetString());
        Assert.Equal((int)status, body.RootElement.GetProperty("status").GetInt32());
        // The web explains the code; the body never carries the password back.
        Assert.DoesNotContain(password, body.RootElement.GetRawText(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task InternalPasswordReset_TheRouteNeedsASession()
    {
        var store = DispatchProxy.Create<IDepartmentGovernanceStore, ResetStoreProxy>();
        await using var application = factory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IDepartmentGovernanceStore>();
            services.AddSingleton(store);
        }));
        using var client = application.CreateClient();

        using var response = await client.PostAsJsonAsync(
            $"/api/v1/governance/departments/operations/users/{MemberId}/password-reset",
            new { temporaryPassword = Temporary }, TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    /// <summary>What the store answers each case (its rules are tested against SQL Server).</summary>
    private static GovernanceResult Decide(string department, Guid userId, string password) =>
        department != "operations" ? GovernanceResult.Failed(GovernanceFailure.Forbidden)
        : userId == AccountId ? GovernanceResult.Failed(GovernanceFailure.Protected)
        : userId == AdministratorId ? GovernanceResult.Failed(GovernanceFailure.Forbidden)
        : userId == UnknownId ? GovernanceResult.Failed(GovernanceFailure.NotFound)
        : password.Length < 14 ? GovernanceResult.Failed(GovernanceFailure.Invalid, "password_policy")
        : GovernanceResult.Success(userId);

    /// <summary>Stands in for the large governance store: only the method under test answers.</summary>
    public class ResetStoreProxy : DispatchProxy
    {
        public Func<MethodInfo, object?[]?, object?> Handler { get; set; } = (_, _) => throw new NotSupportedException();

        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args) => Handler(targetMethod!, args);
    }

    private static HttpClient Authorized(WebApplicationFactory<Program> application)
    {
        var client = application.CreateClient();
        var now = DateTimeOffset.UtcNow;
        var token = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Audience = ElevantApiFactory.AuthenticationAudience,
            Expires = now.AddMinutes(15).UtcDateTime,
            IssuedAt = now.UtcDateTime,
            Issuer = ElevantApiFactory.AuthenticationIssuer,
            NotBefore = now.AddSeconds(-5).UtcDateTime,
            SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(
                Convert.FromBase64String(ElevantApiFactory.AuthenticationSigningKeyBase64)),
                SecurityAlgorithms.HmacSha256),
            Subject = new System.Security.Claims.ClaimsIdentity(
            [
                new System.Security.Claims.Claim(JwtRegisteredClaimNames.Sub, AccountId.ToString("D")),
                new System.Security.Claims.Claim(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString("D")),
                new System.Security.Claims.Claim(
                    Elevant.Infrastructure.Authentication.SessionSecurityVersion.ClaimType,
                    Elevant.Infrastructure.Authentication.SessionSecurityVersion.Fingerprint(
                        ElevantApiFactory.TestSecurityStamp)),
            ]),
            TokenType = "at+jwt",
        });
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }
}
