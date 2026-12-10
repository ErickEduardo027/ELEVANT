using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Operations;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Elevant.IntegrationTests.Api;

/// <summary>
/// Phase 3, block B over HTTP: the coverage commands forward their Idempotency-Key (3-J), «Liberar agente» names the
/// assignment OCC saw (3-J) and «Relevar agente» hands a started operation over (3-F). Every failure answers Problem
/// Details with its stable code; a refused permission stays a bare 403. The rules live in the store (SQL tests).
/// </summary>
public sealed class OccCoverageEndpointsTests(ElevantApiFactory factory) : IClassFixture<ElevantApiFactory>
{
    private static readonly Guid AccountId = Guid.Parse("40000000-0000-7000-8000-000000000001");
    private static readonly Guid StationId = Guid.Parse("20000000-0000-7000-8000-000000000003");
    private static readonly Guid TurnaroundId = Guid.Parse("70000000-0000-7000-8000-000000000012");
    private static readonly Guid AssignmentId = Guid.Parse("71000000-0000-7000-8000-000000000001");
    private static readonly Guid NewAssignmentId = Guid.Parse("71000000-0000-7000-8000-000000000002");
    private static readonly Guid Riley = Guid.Parse("33000000-0000-7000-8000-000000000001");
    private static readonly Guid Ximena = Guid.Parse("33000000-0000-7000-8000-000000000002");
    private static readonly Guid TerminalA = Guid.Parse("21000000-0000-7000-8000-000000000001");

    [Fact]
    public async Task HandoverForwardsTheKeyAndTheAssignmentAndNamesEveryRefusal()
    {
        var stub = new Stub();
        await using var application = Application(stub);
        using var client = Authenticated(application);
        var key = Guid.NewGuid();
        var route = $"/api/v1/occ/planning/turnarounds/{TurnaroundId:D}/assignment/handover";
        var body = $$"""{"agentId":"{{Ximena:D}}","expectedAssignmentId":"{{AssignmentId:D}}","reason":"El agente pasa a B21."}""";

        using (var handed = await SendAsync(client, HttpMethod.Post, route, body, key))
        {
            Assert.Equal(HttpStatusCode.OK, handed.StatusCode);
            using var json = await JsonAsync(handed);
            Assert.Equal(["turnaroundId", "assignmentId", "agentId", "previousAgentId", "replayed"],
                json.RootElement.EnumerateObject().Select(property => property.Name).ToArray());
            Assert.Equal(NewAssignmentId, json.RootElement.GetProperty("assignmentId").GetGuid());
        }
        Assert.Equal((TurnaroundId, new HandOverOperationInput(Ximena, AssignmentId, "El agente pasa a B21."), (Guid?)key),
            stub.Handover);

        // The new command needs its key: the store answers why without one.
        stub.HandoverFailure = (PositionCoverageFailure.Invalid, "idempotency_key_required");
        using (var keyless = await SendAsync(client, HttpMethod.Post, route, body, null))
            await AssertProblemAsync(keyless, HttpStatusCode.BadRequest, "idempotency_key_required");
        Assert.Null(stub.Handover!.Value.Key);

        // An unknown member is refused before the store.
        stub.Handover = null;
        using (var unknown = await SendAsync(client, HttpMethod.Post, route,
                   $$"""{"agentId":"{{Ximena:D}}","expectedAssignmentId":"{{AssignmentId:D}}","reason":"Relevo.","stationId":"x"}""",
                   key))
            Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
        Assert.Null(stub.Handover);

        foreach (var (failure, code, status) in new[]
                 {
                     (PositionCoverageFailure.Conflict, "assignment_changed", HttpStatusCode.Conflict),
                     (PositionCoverageFailure.Conflict, "handover_not_allowed", HttpStatusCode.Conflict),
                     (PositionCoverageFailure.Conflict, "agent_not_eligible", HttpStatusCode.Conflict),
                     (PositionCoverageFailure.Conflict, "idempotency_conflict", HttpStatusCode.Conflict),
                     (PositionCoverageFailure.Invalid, "same_agent", HttpStatusCode.BadRequest),
                     (PositionCoverageFailure.Invalid, "reason_required", HttpStatusCode.BadRequest),
                     (PositionCoverageFailure.NotFound, "not_found", HttpStatusCode.NotFound),
                 })
        {
            stub.HandoverFailure = (failure, code);
            using var refused = await SendAsync(client, HttpMethod.Post, route, body, key);
            await AssertProblemAsync(refused, status, code);
        }

        stub.HandoverFailure = (PositionCoverageFailure.Forbidden, null);
        using var forbidden = await SendAsync(client, HttpMethod.Post, route, body, key);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        using var problem = await JsonAsync(forbidden);
        Assert.False(problem.RootElement.TryGetProperty("code", out _));
    }

    [Fact]
    public async Task HandoverOptionsAnswerTheirShapeOrWhyTheOperationIsNotHandedOver()
    {
        var stub = new Stub();
        await using var application = Application(stub);
        using var client = Authenticated(application);
        var route = $"/api/v1/occ/planning/turnarounds/{TurnaroundId:D}/assignment/handover-options";

        using (var options = await client.GetAsync(route, TestContext.Current.CancellationToken))
        {
            Assert.Equal(HttpStatusCode.OK, options.StatusCode);
            using var json = await JsonAsync(options);
            Assert.Equal(["turnaroundId", "operationId", "operationStatus", "currentAssignmentId", "currentAgentId",
                    "currentAgentName", "remainingFrom", "remainingUntil", "agents"],
                json.RootElement.EnumerateObject().Select(property => property.Name).ToArray());
            var agent = Assert.Single(json.RootElement.GetProperty("agents").EnumerateArray());
            Assert.Equal(["id", "displayName", "employeeNumber", "eligible", "eligibilityReasons"],
                agent.EnumerateObject().Select(property => property.Name).ToArray());
        }

        stub.OptionsFailure = (PositionCoverageFailure.Conflict, "handover_not_allowed");
        using var closed = await client.GetAsync(route, TestContext.Current.CancellationToken);
        await AssertProblemAsync(closed, HttpStatusCode.Conflict, "handover_not_allowed");
    }

    [Fact]
    public async Task AgentReleaseForwardsTheAssignmentOccSawAndKeepsOlderClientsWorking()
    {
        var stub = new Stub();
        await using var application = Application(stub);
        using var client = Authenticated(application);
        var key = Guid.NewGuid();
        var route = $"/api/v1/occ/planning/turnarounds/{TurnaroundId:D}/assignment/release";

        using (var released = await SendAsync(client, HttpMethod.Post, $"{route}?expectedAssignmentId={AssignmentId:D}",
                   null, key))
            Assert.Equal(HttpStatusCode.NoContent, released.StatusCode);
        Assert.Equal(new ReleaseOperationAgentInput(AssignmentId, key), stub.Release);

        // An older client sends neither the assignment nor the key (expand): the release keeps its meaning.
        using (var older = await SendAsync(client, HttpMethod.Post, route, null, null))
            Assert.Equal(HttpStatusCode.NoContent, older.StatusCode);
        Assert.Equal(new ReleaseOperationAgentInput(), stub.Release);

        foreach (var (failure, code, status) in new[]
                 {
                     (PositionCoverageFailure.Conflict, "assignment_changed", HttpStatusCode.Conflict),
                     (PositionCoverageFailure.Conflict, "operation_started", HttpStatusCode.Conflict),
                     (PositionCoverageFailure.Invalid, "expected_version_required", HttpStatusCode.BadRequest),
                     (PositionCoverageFailure.NotFound, "not_found", HttpStatusCode.NotFound),
                 })
        {
            stub.ReleaseResult = OperationAgentCommandResult.Fail(failure, code);
            using var refused = await SendAsync(client, HttpMethod.Post, route, null, key);
            await AssertProblemAsync(refused, status, code);
        }
    }

    [Fact]
    public async Task CoverageCommandsForwardTheirKeyAndNameTheirFailures()
    {
        var stub = new Stub();
        await using var application = Application(stub);
        using var client = Authenticated(application);
        var key = Guid.NewGuid();
        var coverage = $$"""
            {"stationId":"{{StationId:D}}","date":"2026-11-09","agentId":"{{Riley:D}}","terminalId":"{{Guid.NewGuid():D}}",
             "standIds":["{{Guid.NewGuid():D}}"],"startsAt":null,"endsAt":null,"mentorAgentId":null,"vehicleCode":null,
             "isReinforcement":false}
            """;

        using (var created = await SendAsync(client, HttpMethod.Post, "/api/v1/occ/coverage", coverage, key))
            Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        Assert.Equal(key, stub.CoverageKey);
        var coverageId = Guid.NewGuid();
        using (var released = await SendAsync(client, HttpMethod.Post,
                   $"/api/v1/occ/coverage/{coverageId:D}/release?date=2026-11-09", null, key))
            Assert.Equal(HttpStatusCode.OK, released.StatusCode);
        Assert.Equal(key, stub.CoverageKey);

        stub.CoverageFailure = CoverageResult.Fail(PositionCoverageFailure.Conflict, null, "idempotency_conflict");
        using (var reused = await SendAsync(client, HttpMethod.Post, "/api/v1/occ/coverage", coverage, key))
            await AssertProblemAsync(reused, HttpStatusCode.Conflict, "idempotency_conflict");
        // A concurrent write without its own code tells the screen to read the board again.
        stub.CoverageFailure = CoverageResult.Fail(PositionCoverageFailure.Conflict);
        using (var concurrent = await SendAsync(client, HttpMethod.Post, "/api/v1/occ/coverage", coverage, key))
            await AssertProblemAsync(concurrent, HttpStatusCode.Conflict, "version_conflict");
        // The broken rules travel in `reasons`, with a code even when the rule has none of its own.
        stub.CoverageFailure = CoverageResult.Fail(PositionCoverageFailure.Rejected, ["terminal_scope_missing"]);
        using (var rejected = await SendAsync(client, HttpMethod.Post, "/api/v1/occ/coverage", coverage, key))
        {
            using var problem = await AssertProblemAsync(rejected, (HttpStatusCode)422, "coverage_rejected");
            Assert.Equal(["terminal_scope_missing"], problem.RootElement.GetProperty("reasons").EnumerateArray()
                .Select(item => item.GetString()!).ToArray());
        }

        stub.CoverageFailure = null;
        stub.CoverageKey = null;
        using (var stationless = await SendAsync(client, HttpMethod.Post, "/api/v1/occ/coverage",
                   coverage.Replace(StationId.ToString("D"), Guid.Empty.ToString("D"), StringComparison.Ordinal), key))
            await AssertProblemAsync(stationless, HttpStatusCode.BadRequest, "invalid_coverage_request");
        Assert.Null(stub.CoverageKey);
    }

    /// <summary>
    /// G1: the board says when and by whom each coverage was assigned and which window covers each stand only to a read
    /// that asks (<c>includeAssignment</c>), and lists the released coverages of the date only with <c>includeReleased</c>.
    /// Without them, and in a command's board, the keys are not written: an AVIAM Web deployed before validates the
    /// board's keys and keeps accepting it (expand).
    /// </summary>
    [Fact]
    public async Task TheBoardWritesWhoAssignedEachCoverageOnlyWhenAsked()
    {
        var stub = new Stub();
        await using var application = Application(stub);
        using var client = Authenticated(application);
        var route = $"/api/v1/occ/coverage?stationId={StationId:D}&date=2026-11-20";
        string[] Keys(JsonElement element) => element.EnumerateObject().Select(property => property.Name).ToArray();
        string[] boardKeys = ["stationId", "stationCode", "date", "terminals", "stands", "constraints", "agents", "coverages",
            "canAssign", "canConfigure"];
        string[] standKeys = ["standId", "code", "terminalId", "isActive", "hasBoardingBridge", "isRemote", "maxAircraftSize",
            "coveredBy", "version"];
        string[] coverageKeys = ["id", "agentId", "agentName", "terminalId", "terminalCode", "stands", "startsAt", "endsAt",
            "mentorAgentId", "mentorName", "vehicleCode", "isReinforcement"];
        void AssertPlain(JsonElement board)
        {
            Assert.Equal(boardKeys, Keys(board));
            Assert.Equal(standKeys, Keys(board.GetProperty("stands")[0]));
            Assert.Equal(coverageKeys, Keys(board.GetProperty("coverages")[0]));
        }

        using (var plain = await client.GetAsync(route, TestContext.Current.CancellationToken))
        {
            Assert.Equal(HttpStatusCode.OK, plain.StatusCode);
            using var json = await JsonAsync(plain);
            AssertPlain(json.RootElement);
        }
        Assert.False(stub.LastIncludeReleased);

        using (var detailed = await client.GetAsync($"{route}&includeAssignment=true", TestContext.Current.CancellationToken))
        {
            using var json = await JsonAsync(detailed);
            Assert.Equal(boardKeys, Keys(json.RootElement));
            var coverage = json.RootElement.GetProperty("coverages")[0];
            Assert.Equal([.. coverageKeys, "assignedAt", "assignedByName"], Keys(coverage));
            Assert.Equal(new DateTimeOffset(2026, 11, 20, 13, 41, 0, TimeSpan.Zero),
                coverage.GetProperty("assignedAt").GetDateTimeOffset());
            Assert.Equal("Alex Operations", coverage.GetProperty("assignedByName").GetString());
            var stand = json.RootElement.GetProperty("stands")[0];
            Assert.Equal([.. standKeys, "coverages"], Keys(stand));
            var window = Assert.Single(stand.GetProperty("coverages").EnumerateArray());
            Assert.Equal(["agentName", "startsAt", "endsAt", "assignedAt", "assignedByName", "isReinforcement"], Keys(window));
            Assert.Equal("Riley Ramp", window.GetProperty("agentName").GetString());
            Assert.Equal(new DateTimeOffset(2026, 11, 20, 18, 0, 0, TimeSpan.Zero), window.GetProperty("endsAt").GetDateTimeOffset());
        }
        Assert.False(stub.LastIncludeReleased);

        using (var history = await client.GetAsync($"{route}&includeReleased=true", TestContext.Current.CancellationToken))
        {
            using var json = await JsonAsync(history);
            Assert.Equal([.. boardKeys, "releasedCoverages"], Keys(json.RootElement));
            var released = Assert.Single(json.RootElement.GetProperty("releasedCoverages").EnumerateArray());
            Assert.Equal(NewAssignmentId, released.GetProperty("id").GetGuid());
            Assert.Equal(new DateTimeOffset(2026, 11, 20, 14, 1, 0, TimeSpan.Zero),
                released.GetProperty("releasedAt").GetDateTimeOffset());
            Assert.Equal("Alex Operations", released.GetProperty("releasedByName").GetString());
            Assert.Equal("Alex Operations",
                json.RootElement.GetProperty("coverages")[0].GetProperty("assignedByName").GetString());
        }
        Assert.True(stub.LastIncludeReleased);

        // The board a command answers keeps the keys of before.
        using var created = await SendAsync(client, HttpMethod.Post, "/api/v1/occ/coverage", $$"""
            {"stationId":"{{StationId:D}}","date":"2026-11-20","agentId":"{{Riley:D}}","terminalId":"{{Guid.NewGuid():D}}",
             "standIds":["{{Guid.NewGuid():D}}"],"startsAt":null,"endsAt":null,"mentorAgentId":null,"vehicleCode":null,
             "isReinforcement":false}
            """, Guid.NewGuid());
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        using (var json = await JsonAsync(created))
            AssertPlain(json.RootElement);
    }

    /// <summary>
    /// 10-dic: the permits each stand requires, each agent's permits, expiries and terminal scopes and the agents of the
    /// station the board does not list, with why, are written only to a read that asks (<c>includeEligibility</c>). Without
    /// it, and in a command's board, the keys are not written: an AVIAM Web deployed before validates the board's keys and
    /// keeps accepting it (expand). An expiry the agent does not have is not written either.
    /// </summary>
    [Fact]
    public async Task CoverageEligibilityIsWrittenOnlyToAReadThatAsksForIt()
    {
        var stub = new Stub();
        await using var application = Application(stub);
        using var client = Authenticated(application);
        var route = $"/api/v1/occ/coverage?stationId={StationId:D}&date=2026-11-20";
        string[] Keys(JsonElement element) => element.EnumerateObject().Select(property => property.Name).ToArray();
        string[] boardKeys = ["stationId", "stationCode", "date", "terminals", "stands", "constraints", "agents", "coverages",
            "canAssign", "canConfigure"];
        string[] standKeys = ["standId", "code", "terminalId", "isActive", "hasBoardingBridge", "isRemote", "maxAircraftSize",
            "coveredBy", "version"];
        string[] agentKeys = ["agentId", "name", "employeeNumber", "terminalId", "terminalCode", "shiftStartsAt", "shiftEndsAt",
            "isJunior", "hasAirportPermit", "hasDriverLicense", "hasBridgeQualification", "isAbsent"];
        string[] unavailableKeys = ["agentId", "name", "employeeNumber", "reason"];
        void AssertPlain(JsonElement board)
        {
            Assert.Equal(boardKeys, Keys(board));
            Assert.Equal(standKeys, Keys(board.GetProperty("stands")[0]));
            Assert.Equal(agentKeys, Keys(board.GetProperty("agents")[0]));
        }

        using (var plain = await client.GetAsync(route, TestContext.Current.CancellationToken))
        {
            Assert.Equal(HttpStatusCode.OK, plain.StatusCode);
            using var json = await JsonAsync(plain);
            AssertPlain(json.RootElement);
        }
        Assert.False(stub.LastIncludeEligibility);

        using (var eligibility = await client.GetAsync($"{route}&includeEligibility=true",
                   TestContext.Current.CancellationToken))
        {
            Assert.Equal(HttpStatusCode.OK, eligibility.StatusCode);
            using var json = await JsonAsync(eligibility);
            var board = json.RootElement;
            Assert.Equal([.. boardKeys, "unavailableAgents"], Keys(board));
            var stand = board.GetProperty("stands")[0];
            Assert.Equal([.. standKeys, "requiredPermits"], Keys(stand));
            var required = Assert.Single(stand.GetProperty("requiredPermits").EnumerateArray());
            Assert.Equal(["code", "name"], Keys(required));
            Assert.Equal(("ZONA-RESTRINGIDA", "Carnet de zona restringida"),
                (required.GetProperty("code").GetString(), required.GetProperty("name").GetString()));
            // A stand that requires nothing says so with an empty list.
            Assert.Empty(board.GetProperty("stands")[1].GetProperty("requiredPermits").EnumerateArray());

            // Riley has no bridge qualification: its expiry is not written.
            var agent = board.GetProperty("agents")[0];
            Assert.Equal([.. agentKeys, "permits", "airportPermitValidUntil", "driverLicenseValidUntil", "terminalIds"],
                Keys(agent));
            var permits = agent.GetProperty("permits").EnumerateArray().ToArray();
            Assert.Equal(["code", "name", "validFrom", "validUntil"], Keys(permits[0]));
            Assert.Equal(["AirportId", "ZONA-RESTRINGIDA"], permits.Select(item => item.GetProperty("code").GetString()));
            Assert.Equal("2026-11-18", permits[1].GetProperty("validUntil").GetString());
            Assert.Equal("2027-03-31", agent.GetProperty("airportPermitValidUntil").GetString());
            Assert.Equal("2026-12-31", agent.GetProperty("driverLicenseValidUntil").GetString());
            Assert.Equal([TerminalA], agent.GetProperty("terminalIds").EnumerateArray().Select(item => item.GetGuid()));
            // The second agent has every expiry.
            Assert.Equal("2026-11-30",
                board.GetProperty("agents")[1].GetProperty("bridgeQualificationValidUntil").GetString());

            var unavailable = board.GetProperty("unavailableAgents").EnumerateArray().ToArray();
            Assert.Equal(["no_shift", "previous_day_shift", "other_station", "terminal_inactive"],
                unavailable.Select(item => item.GetProperty("reason").GetString()));
            Assert.Equal(unavailableKeys, Keys(unavailable[0]));
            Assert.Equal([.. unavailableKeys, "shiftStartsAt", "shiftEndsAt", "terminalCode"], Keys(unavailable[1]));
            Assert.Equal(new DateTimeOffset(2026, 11, 20, 2, 0, 0, TimeSpan.Zero),
                unavailable[1].GetProperty("shiftStartsAt").GetDateTimeOffset());
            Assert.Equal([.. unavailableKeys, "stationCode"], Keys(unavailable[2]));
            Assert.Equal("SDQ", unavailable[2].GetProperty("stationCode").GetString());
            Assert.Equal([.. unavailableKeys, "shiftStartsAt", "shiftEndsAt", "terminalCode"], Keys(unavailable[3]));
        }
        Assert.True(stub.LastIncludeEligibility);
        Assert.False(stub.LastIncludeReleased);

        // With the assignment too, each stand carries both: its coverages and the permits it requires.
        using (var both = await client.GetAsync($"{route}&includeAssignment=true&includeEligibility=true",
                   TestContext.Current.CancellationToken))
        {
            using var json = await JsonAsync(both);
            Assert.Equal([.. standKeys, "coverages", "requiredPermits"], Keys(json.RootElement.GetProperty("stands")[0]));
        }

        // The board a command answers keeps the keys of before, whatever the store knows.
        using var created = await SendAsync(client, HttpMethod.Post, "/api/v1/occ/coverage", $$"""
            {"stationId":"{{StationId:D}}","date":"2026-11-20","agentId":"{{Riley:D}}","terminalId":"{{TerminalA:D}}",
             "standIds":["{{Guid.NewGuid():D}}"],"startsAt":null,"endsAt":null,"mentorAgentId":null,"vehicleCode":null,
             "isReinforcement":false}
            """, Guid.NewGuid());
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        using (var json = await JsonAsync(created))
            AssertPlain(json.RootElement);
    }

    private WebApplicationFactory<Program> Application(Stub stub) =>
        factory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IPositionCoverageStore>();
            services.AddSingleton<IPositionCoverageStore>(stub);
        }));

    private static HttpClient Authenticated(WebApplicationFactory<Program> application)
    {
        var client = application.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", Token());
        return client;
    }

    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, HttpMethod method, string route, string? body,
        Guid? key)
    {
        using var request = new HttpRequestMessage(method, route);
        if (body is not null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
        if (key is { } value) request.Headers.Add("Idempotency-Key", value.ToString("D"));
        return await client.SendAsync(request, TestContext.Current.CancellationToken);
    }

    private static async Task<JsonDocument> JsonAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));

    private static async Task<JsonDocument> AssertProblemAsync(HttpResponseMessage response, HttpStatusCode status,
        string code)
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        var problem = await JsonAsync(response);
        Assert.Equal(code, problem.RootElement.GetProperty("code").GetString());
        return problem;
    }

    private static string Token()
    {
        var now = DateTimeOffset.UtcNow;
        return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Audience = ElevantApiFactory.AuthenticationAudience,
            Expires = now.AddMinutes(15).UtcDateTime,
            IssuedAt = now.UtcDateTime,
            Issuer = ElevantApiFactory.AuthenticationIssuer,
            NotBefore = now.AddSeconds(-5).UtcDateTime,
            SigningCredentials = new SigningCredentials(
                new SymmetricSecurityKey(Convert.FromBase64String(ElevantApiFactory.AuthenticationSigningKeyBase64)),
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
    }

    private sealed class Stub : IPositionCoverageStore
    {
        public (Guid TurnaroundId, HandOverOperationInput Input, Guid? Key)? Handover { get; set; }
        public (PositionCoverageFailure Failure, string? Code)? HandoverFailure { get; set; }
        public (PositionCoverageFailure Failure, string Code)? OptionsFailure { get; set; }
        public ReleaseOperationAgentInput? Release { get; private set; }
        public OperationAgentCommandResult ReleaseResult { get; set; } = OperationAgentCommandResult.Done;
        public Guid? CoverageKey { get; set; }
        public CoverageResult? CoverageFailure { get; set; }

        public bool? LastIncludeReleased { get; private set; }

        public bool? LastIncludeEligibility { get; private set; }

        /// <summary>
        /// G1: a stand Riley covers, the open coverage and a released one, with who assigned and released them. 10-dic:
        /// what the store knows of the eligibility (the permits A01 requires, Riley's and Ximena's permits, expiries and
        /// scopes, and four agents it does not list). The controller decides which of it to write.
        /// </summary>
        private static CoverageBoardData Board(DateOnly date)
        {
            var terminal = TerminalA;
            var stand = new CoverageStandRefData(Guid.Parse("22000000-0000-7000-8000-000000000001"), "A01");
            var starts = new DateTimeOffset(2026, 11, 20, 10, 0, 0, TimeSpan.Zero);
            var assigned = new DateTimeOffset(2026, 11, 20, 13, 41, 0, TimeSpan.Zero);
            CoverageData Coverage(Guid id, DateTimeOffset? released) => new(id, Riley, "Riley Ramp", terminal, "A", [stand],
                starts, starts.AddHours(8), null, null, null, false)
            {
                AssignedAt = assigned, AssignedByName = "Alex Operations", ReleasedAt = released,
                ReleasedByName = released is null ? null : "Alex Operations",
            };
            CoverageAgentData Agent(Guid id, string name, string number, CoverageAgentEligibilityData eligibility) =>
                new(id, name, number, terminal, "A", starts, starts.AddHours(8), false, true, true, false, false)
                {
                    Eligibility = eligibility,
                };
            return new CoverageBoardData(StationId, "PUJ", date, [],
                [
                    new CoverageStandData(stand.StandId, "A01", terminal, true, false, false, null, ["Riley Ramp"],
                        "AAAAAAAAB9F=")
                    {
                        Coverages = [new CoverageStandAssignmentData("Riley Ramp", starts, starts.AddHours(8), assigned,
                            "Alex Operations", false)],
                        RequiredPermits = [new RequiredPermitFact("ZONA-RESTRINGIDA", "Carnet de zona restringida")],
                    },
                    new CoverageStandData(Guid.Parse("22000000-0000-7000-8000-000000000002"), "A02", terminal, true, false,
                        false, null, [], "AAAAAAAAB9G=")
                    {
                        RequiredPermits = [],
                    },
                ], [],
                [
                    Agent(Riley, "Riley Ramp", "DEV-RA-001", new CoverageAgentEligibilityData(
                        [
                            new CoverageAgentPermitData("AirportId", "Carnet aeroportuario", new DateOnly(2026, 1, 1),
                                new DateOnly(2027, 3, 31)),
                            new CoverageAgentPermitData("ZONA-RESTRINGIDA", "Carnet de zona restringida",
                                new DateOnly(2025, 1, 1), new DateOnly(2026, 11, 18)),
                        ], new DateOnly(2027, 3, 31), new DateOnly(2026, 12, 31), null, [terminal])),
                    Agent(Ximena, "Ximena Ramp", "QA-RA-302", new CoverageAgentEligibilityData([], new DateOnly(2027, 1, 1),
                        new DateOnly(2027, 1, 1), new DateOnly(2026, 11, 30), [terminal])),
                ],
                [Coverage(AssignmentId, null)], CanAssign: true, CanConfigure: false)
            {
                ReleasedCoverages = [Coverage(NewAssignmentId, assigned.AddMinutes(20))],
                UnavailableAgents =
                [
                    new CoverageUnavailableAgentData(Guid.NewGuid(), "Ana Sinturno", "QA-RA-401",
                        CoverageUnavailableReasons.NoShift),
                    new CoverageUnavailableAgentData(Guid.NewGuid(), "Bea Nocturna", "QA-RA-402",
                        CoverageUnavailableReasons.PreviousDayShift, new DateTimeOffset(2026, 11, 20, 2, 0, 0, TimeSpan.Zero),
                        new DateTimeOffset(2026, 11, 20, 10, 0, 0, TimeSpan.Zero), TerminalCode: "A"),
                    new CoverageUnavailableAgentData(Guid.NewGuid(), "Ciro Viajero", "QA-RA-403",
                        CoverageUnavailableReasons.OtherStation, StationCode: "SDQ"),
                    new CoverageUnavailableAgentData(Guid.NewGuid(), "Dora Cerrada", "QA-RA-404",
                        CoverageUnavailableReasons.TerminalInactive, starts, starts.AddHours(8), TerminalCode: "C"),
                ],
            };
        }

        public Task<CoverageResult> ReadAsync(Guid actorId, Guid stationId, DateOnly date, bool includeReleased = false,
            CancellationToken cancellationToken = default)
        {
            LastIncludeReleased = includeReleased;
            return Task.FromResult(new CoverageResult(Board(date), null, []));
        }

        public Task<CoverageResult> ReadAsync(Guid actorId, Guid stationId, DateOnly date, CoverageReadOptions options,
            CancellationToken cancellationToken = default)
        {
            (LastIncludeReleased, LastIncludeEligibility) = (options.IncludeReleased, options.IncludeEligibility);
            return Task.FromResult(new CoverageResult(Board(date), null, []));
        }

        public Task<CoverageResult> CreateAsync(Guid actorId, Guid stationId, CreateCoverageInput input,
            Guid? idempotencyKey, CancellationToken cancellationToken = default)
        {
            CoverageKey = idempotencyKey;
            return Task.FromResult(CoverageFailure ?? new CoverageResult(Board(input.Date), null, []));
        }

        public Task<CoverageResult> ReleaseAsync(Guid actorId, Guid coverageId, DateOnly date, Guid? idempotencyKey,
            CancellationToken cancellationToken = default)
        {
            CoverageKey = idempotencyKey;
            return Task.FromResult(CoverageFailure ?? new CoverageResult(Board(date), null, []));
        }

        public Task<CoverageResult> UpdateStandAsync(Guid actorId, Guid standId, StandAttributesInput input, DateOnly date,
            Guid? idempotencyKey = null, CancellationToken cancellationToken = default) => throw new NotSupportedException();

        public Task<CoverageResult> UpdateTerminalAsync(Guid actorId, Guid terminalId, TerminalRulesInput input,
            DateOnly date, CancellationToken cancellationToken = default) => throw new NotSupportedException();

        public Task<CoverageResult> AddConstraintAsync(Guid actorId, StandConstraintInput input, DateOnly date,
            CancellationToken cancellationToken = default) => throw new NotSupportedException();

        public Task<CoverageResult> RemoveConstraintAsync(Guid actorId, Guid constraintId, DateOnly date,
            CancellationToken cancellationToken = default) => throw new NotSupportedException();

        public Task<OperationAgentCommandResult> ReleaseOperationAgentAsync(Guid actorId, Guid turnaroundId,
            ReleaseOperationAgentInput input, CancellationToken cancellationToken = default)
        {
            Release = input;
            return Task.FromResult(ReleaseResult);
        }

        public Task<OccHandoverResult<OccHandoverOptionsData>> ReadHandoverOptionsAsync(Guid actorId, Guid turnaroundId,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(OptionsFailure is { } failure
                ? OccHandoverResult<OccHandoverOptionsData>.Fail(failure.Failure, failure.Code)
                : OccHandoverResult<OccHandoverOptionsData>.Success(new OccHandoverOptionsData(turnaroundId, Guid.NewGuid(),
                    "InProgress", AssignmentId, Riley, "Riley Ramp", DateTimeOffset.UtcNow,
                    DateTimeOffset.UtcNow.AddMinutes(40),
                    [new OccAgentOptionData(Ximena, "Ximena Ramp", "QA-RA-302", true, [])])));

        public Task<OccHandoverResult<OccOperationHandoverData>> HandOverOperationAsync(Guid actorId, Guid turnaroundId,
            HandOverOperationInput input, Guid? idempotencyKey, CancellationToken cancellationToken = default)
        {
            Handover = (turnaroundId, input, idempotencyKey);
            return Task.FromResult(HandoverFailure is { } failure
                ? new OccHandoverResult<OccOperationHandoverData>(null, failure.Failure, failure.Code)
                : OccHandoverResult<OccOperationHandoverData>.Success(new OccOperationHandoverData(turnaroundId,
                    NewAssignmentId, input.AgentId, Riley, false)));
        }

        public Task<IReadOnlyList<OwnCoverageData>?> ReadOwnAsync(Guid accountId,
            CancellationToken cancellationToken = default) => throw new NotSupportedException();
    }
}
