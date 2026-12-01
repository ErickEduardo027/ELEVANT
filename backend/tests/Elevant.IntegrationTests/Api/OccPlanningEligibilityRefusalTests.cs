using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Identity;
using Elevant.Application.Operations;
using Elevant.Domain.Enumerations;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Elevant.IntegrationTests.Api;

/// <summary>
/// CN-62: OCC's assignment of an agent who is not eligible is a 409 with the code <c>agent_not_eligible</c>, the reasons
/// GET options gives for that agent (the policy's order) and the names of the permits the flight's stand requires that
/// the agent lacks, in the Problem Details extensions packages/api-client reads (<c>code</c>, <c>reasons</c>,
/// <c>missingPermits</c>). Every other conflict, such as an operation that already has its agent, keeps the generic 409
/// without a code.
/// </summary>
public sealed class OccPlanningEligibilityRefusalTests(ElevantApiFactory factory)
    : IClassFixture<ElevantApiFactory>
{
    private static readonly Guid AccountId = Guid.Parse("40000000-0000-7000-8000-000000000001");
    private static readonly Guid StationId = Guid.Parse("20000000-0000-7000-8000-000000000003");
    private static readonly Guid TurnaroundId = Guid.Parse("70000000-0000-7000-8000-000000000012");
    private static readonly Guid AgentId = Guid.Parse("50000000-0000-7000-8000-000000000001");
    private static readonly Guid PositionId = Guid.Parse("20000000-0000-7000-8000-000000000008");
    private static readonly byte[] ContextVersion =
        Enumerable.Range(1, 32).Select(value => (byte)value).ToArray();

    [Fact]
    public async Task AnAgentWithoutACurrentQualificationIsRefusedWithTheCodeTheReasonsAndTheMissingPermits()
    {
        // The facts GET options reads for the agent: the shift's position requires a qualification the agent does not
        // hold current, the airport ID has expired and the stand requires a permit the agent lacks.
        var option = OccAgentEligibilityPolicy.Evaluate(Candidate(
            hasCurrentQualification: false,
            hasCurrentAirportId: false,
            requiredPermits: [new RequiredPermitFact("ZONA-RESTRINGIDA", "Carnet de zona restringida")]));
        var state = new RefusalState
        {
            Result = OccAssignmentWriteResult.NotEligible(option.EligibilityReasons, option.MissingPermits),
        };
        await using var application = CreateApplication(state);
        using var client = CreateAuthenticatedClient(application);
        using var request = CreateAssignmentRequest();

        using var response = await client.SendAsync(request, TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        AssertPrivateResponse(response);
        Assert.Null(response.Headers.ETag);
        Assert.Equal(AgentId, state.Request!.AgentId);
        using var problem = await ReadProblemAsync(response);
        var root = problem.RootElement;
        Assert.Equal(409, root.GetProperty("status").GetInt32());
        Assert.Equal("agent_not_eligible", root.GetProperty("code").GetString());
        Assert.Equal("El agente no es elegible para este vuelo.", root.GetProperty("title").GetString());
        Assert.Equal(
            ["qualification_not_current", "airport_id_not_current", "required_permit_missing"],
            Strings(root.GetProperty("reasons")));
        Assert.Equal(["Carnet de zona restringida"], Strings(root.GetProperty("missingPermits")));
        Assert.Equal(
            $"/api/v1/occ/planning/turnarounds/{TurnaroundId:D}/assignment",
            root.GetProperty("instance").GetString());
    }

    [Fact]
    public async Task ARefusalWithoutMissingPermitsWritesOnlyTheReasons()
    {
        var option = OccAgentEligibilityPolicy.Evaluate(Candidate(hasCurrentQualification: false));
        var state = new RefusalState
        {
            Result = OccAssignmentWriteResult.NotEligible(option.EligibilityReasons, option.MissingPermits),
        };
        await using var application = CreateApplication(state);
        using var client = CreateAuthenticatedClient(application);
        using var request = CreateAssignmentRequest();

        using var response = await client.SendAsync(request, TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        using var problem = await ReadProblemAsync(response);
        var root = problem.RootElement;
        Assert.Equal("agent_not_eligible", root.GetProperty("code").GetString());
        Assert.Equal(["qualification_not_current"], Strings(root.GetProperty("reasons")));
        Assert.False(root.TryGetProperty("missingPermits", out _));
    }

    [Fact]
    public async Task AnAgentWhoIsNoLongerACandidateOfTheStationIsRefusedWithTheCodeAlone()
    {
        var state = new RefusalState { Result = OccAssignmentWriteResult.NotEligible() };
        await using var application = CreateApplication(state);
        using var client = CreateAuthenticatedClient(application);
        using var request = CreateAssignmentRequest();

        using var response = await client.SendAsync(request, TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        using var problem = await ReadProblemAsync(response);
        var root = problem.RootElement;
        Assert.Equal("agent_not_eligible", root.GetProperty("code").GetString());
        Assert.False(root.TryGetProperty("reasons", out _));
        Assert.False(root.TryGetProperty("missingPermits", out _));
    }

    [Fact]
    public async Task AnOperationThatAlreadyHasItsAgentKeepsTheGenericConflictWithoutACode()
    {
        // The store's refusal of an operation that already has an open assignment, of a contract or services mismatch
        // and of a missing checklist: a conflict without a code, as before CN-62.
        var state = new RefusalState { Result = OccAssignmentWriteResult.Failed(OccAssignmentWriteFailure.Conflict) };
        await using var application = CreateApplication(state);
        using var client = CreateAuthenticatedClient(application);
        using var request = CreateAssignmentRequest();

        using var response = await client.SendAsync(request, TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        AssertPrivateResponse(response);
        using var problem = await ReadProblemAsync(response);
        var root = problem.RootElement;
        Assert.Equal(409, root.GetProperty("status").GetInt32());
        Assert.Equal(
            "The OCC planning request conflicts with current operational data.",
            root.GetProperty("title").GetString());
        Assert.False(root.TryGetProperty("code", out _));
        Assert.False(root.TryGetProperty("reasons", out _));
        Assert.False(root.TryGetProperty("missingPermits", out _));
    }

    [Fact]
    public async Task AStaleContextKeepsItsPreconditionFailureWithoutACode()
    {
        var state = new RefusalState
        {
            Result = OccAssignmentWriteResult.Failed(OccAssignmentWriteFailure.PreconditionFailed),
        };
        await using var application = CreateApplication(state);
        using var client = CreateAuthenticatedClient(application);
        using var request = CreateAssignmentRequest();

        using var response = await client.SendAsync(request, TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.PreconditionFailed, response.StatusCode);
        using var problem = await ReadProblemAsync(response);
        Assert.Equal("The OCC planning context has changed.", problem.RootElement.GetProperty("title").GetString());
        Assert.False(problem.RootElement.TryGetProperty("code", out _));
        Assert.False(problem.RootElement.TryGetProperty("reasons", out _));
    }

    private static OccAgentCandidateData Candidate(
        bool hasCurrentQualification = true,
        bool hasCurrentAirportId = true,
        IReadOnlyList<RequiredPermitFact>? requiredPermits = null) => new(
        AgentId,
        "Riley Ramp",
        "DEV-RA-001",
        IsActive: true,
        HasMobileAccount: true,
        HasStationScope: true,
        HasTerminalScope: true,
        HasCurrentQualification: hasCurrentQualification,
        HasCurrentAirportId: hasCurrentAirportId,
        HasCurrentRampDriverLicense: true,
        HasCompatibleShift: true,
        OperationalPositionId: PositionId,
        HasAssignmentConflict: false,
        CurrentPermitCodes: [],
        RequiredPermits: requiredPermits);

    private WebApplicationFactory<Program> CreateApplication(RefusalState state) =>
        factory.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
        {
            services.RemoveAll<IActorContextResolver>();
            services.RemoveAll<IOccPlanningCommandStore>();
            services.AddSingleton(state);
            services.AddScoped<IActorContextResolver>(_ => state);
            services.AddScoped<IOccPlanningCommandStore>(_ => state);
        }));

    private static HttpRequestMessage CreateAssignmentRequest()
    {
        var request = new HttpRequestMessage(
            HttpMethod.Post,
            $"/api/v1/occ/planning/turnarounds/{TurnaroundId:D}/assignment")
        {
            Content = JsonContent.Create(new { agentId = AgentId }),
        };
        request.Headers.TryAddWithoutValidation(
            "If-Match",
            $"\"{Convert.ToBase64String(ContextVersion)}\"");
        return request;
    }

    private static async Task<JsonDocument> ReadProblemAsync(HttpResponseMessage response)
    {
        await using var stream = await response.Content.ReadAsStreamAsync(TestContext.Current.CancellationToken);
        return await JsonDocument.ParseAsync(stream, cancellationToken: TestContext.Current.CancellationToken);
    }

    private static string[] Strings(JsonElement array) =>
        array.EnumerateArray().Select(item => item.GetString()!).ToArray();

    private static HttpClient CreateAuthenticatedClient(WebApplicationFactory<Program> application)
    {
        var client = application.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue(
            "Bearer",
            CreateAccessToken());
        return client;
    }

    private static string CreateAccessToken()
    {
        var now = DateTimeOffset.UtcNow;
        var signingKey = new SymmetricSecurityKey(
            Convert.FromBase64String(ElevantApiFactory.AuthenticationSigningKeyBase64));
        return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Audience = ElevantApiFactory.AuthenticationAudience,
            Expires = now.AddMinutes(15).UtcDateTime,
            IssuedAt = now.UtcDateTime,
            Issuer = ElevantApiFactory.AuthenticationIssuer,
            NotBefore = now.AddSeconds(-5).UtcDateTime,
            SigningCredentials = new SigningCredentials(signingKey, SecurityAlgorithms.HmacSha256),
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
    }

    private static ActorContext CreateActor() => new(
        AccountId,
        "admin.occ@dev.elevant.test",
        "Alex Operations",
        [
            new ActorRole(
                Guid.Parse("41000000-0000-7000-8000-000000000001"),
                "ADMIN_OCC",
                "Admin OCC",
                PortalKind.BackOffice,
                "admin_occ"),
        ],
        [
            new ActorMembership(
                Guid.Parse("42000000-0000-7000-8000-000000000001"),
                Guid.Parse("10000000-0000-7000-8000-000000000001"),
                "AVIAM",
                "AVIAM Development",
                OrganizationType.AviamOperator,
                MembershipKind.InternalStaff),
        ],
        [new ActorStationScope(StationId, "PUJ")]);

    private static void AssertPrivateResponse(HttpResponseMessage response)
    {
        Assert.Contains("no-store", response.Headers.CacheControl?.ToString(), StringComparison.Ordinal);
        Assert.Contains("no-cache", response.Headers.Pragma.Select(value => value.Name));
    }

    private sealed class RefusalState : IActorContextResolver, IOccPlanningCommandStore
    {
        public required OccAssignmentWriteResult Result { get; init; }

        public OccAssignmentWriteRequest? Request { get; private set; }

        public Task<ActorContext?> ResolveAsync(Guid accountId, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            return Task.FromResult<ActorContext?>(CreateActor());
        }

        public Task<OccAssignmentWriteResult> AssignOperationAsync(
            OccAssignmentWriteRequest request,
            CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Request = request;
            return Task.FromResult(Result);
        }
    }
}
