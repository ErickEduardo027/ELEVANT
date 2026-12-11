using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Abstractions.Operations;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Elevant.IntegrationTests.Api;

/// <summary>
/// 10 December 2026 (ADR-0043): the layers of the OCC maps of the caller's own account under
/// <c>api/v1/me/preferences/occ-map-layers</c>. The account is the session's; the save needs its Idempotency-Key,
/// accepts only the four screens and booleans, at most 16 KiB, and every refusal is a coded Problem Details in Spanish.
/// Nothing here is ever cached.
/// </summary>
public sealed class AccountPreferencesEndpointsTests(ElevantApiFactory factory) : IClassFixture<ElevantApiFactory>
{
    private const string Path = "/api/v1/me/preferences/occ-map-layers";
    private static readonly Guid AccountId = Guid.Parse("40000000-0000-7000-8000-000000000001");
    private static readonly DateTimeOffset SavedAt = new(2026, 12, 10, 14, 30, 0, TimeSpan.Zero);

    [Fact]
    public async Task WithoutASessionNothingIsReadOrSaved()
    {
        var store = new PreferencesStub();
        await using var application = Application(store);
        using var anonymous = application.CreateClient();

        using var read = await anonymous.GetAsync(Path, TestContext.Current.CancellationToken);
        using var save = await SendAsync(anonymous, Guid.NewGuid(), new { expectedVersion = (string?)null, general = new { }, screens = new { } });

        foreach (var response in new[] { read, save })
        {
            Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
            Assert.Equal("Bearer", response.Headers.WwwAuthenticate.Single().Scheme);
            Assert.Contains("no-store", response.Headers.CacheControl?.ToString(), StringComparison.Ordinal);
        }
        Assert.Null(store.LastRead);
        Assert.Null(store.LastSave);
    }

    [Fact]
    public async Task AnAccountThatSavedNothingReadsEmptyScopesWithoutAVersion()
    {
        var store = new PreferencesStub();
        await using var application = Application(store);
        using var client = Authorized(application);

        using var response = await client.GetAsync(Path, TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("no-store", response.Headers.CacheControl?.ToString(), StringComparison.Ordinal);
        Assert.Equal(AccountId, store.LastRead);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        Assert.Equal(["general", "screens", "version", "updatedAt"],
            body.RootElement.EnumerateObject().Select(item => item.Name).ToArray());
        Assert.Empty(body.RootElement.GetProperty("general").EnumerateObject());
        Assert.Empty(body.RootElement.GetProperty("screens").EnumerateObject());
        Assert.Equal(JsonValueKind.Null, body.RootElement.GetProperty("version").ValueKind);
        Assert.Equal(JsonValueKind.Null, body.RootElement.GetProperty("updatedAt").ValueKind);
    }

    [Fact]
    public async Task ASaveReachesTheStoreWithTheSessionsAccountItsKeyAndTheScreensSent()
    {
        var store = new PreferencesStub
        {
            SaveResult = MasterDataResult<OccMapLayerPreferencesData>.Success(new OccMapLayerPreferencesData(
                new Dictionary<string, bool>(StringComparer.Ordinal) { ["traffic.labels"] = true },
                new Dictionary<string, IReadOnlyDictionary<string, bool>>(StringComparer.Ordinal)
                {
                    ["monitoreo"] = new Dictionary<string, bool>(StringComparer.Ordinal) { ["weather.radar"] = false },
                },
                "AAAAAAAAB9E=", SavedAt)),
        };
        await using var application = Application(store);
        using var client = Authorized(application);
        var key = Guid.NewGuid();
        var body = new
        {
            expectedVersion = "AAAAAAAAB9A=",
            general = new Dictionary<string, bool> { ["traffic.labels"] = true },
            screens = new { monitoreo = new Dictionary<string, bool> { ["weather.radar"] = false }, panorama = (object?)null },
        };

        using var saved = await SendAsync(client, key, body);

        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        Assert.Contains("no-store", saved.Headers.CacheControl?.ToString(), StringComparison.Ordinal);
        var (account, input, sentKey) = store.LastSave!.Value;
        Assert.Equal((AccountId, key, "AAAAAAAAB9A="), (account, sentKey, input.ExpectedVersion));
        Assert.True(input.General!["traffic.labels"]);
        Assert.Equal(["monitoreo"], input.Screens!.Keys);
        Assert.False(input.Screens["monitoreo"]["weather.radar"]);
        using (var answer = JsonDocument.Parse(await saved.Content.ReadAsStringAsync(TestContext.Current.CancellationToken)))
        {
            var root = answer.RootElement;
            Assert.True(root.GetProperty("general").GetProperty("traffic.labels").GetBoolean());
            // A screen without choices is not written.
            Assert.Equal(["monitoreo"], root.GetProperty("screens").EnumerateObject().Select(item => item.Name).ToArray());
            Assert.False(root.GetProperty("screens").GetProperty("monitoreo").GetProperty("weather.radar").GetBoolean());
            Assert.Equal("AAAAAAAAB9E=", root.GetProperty("version").GetString());
            Assert.Equal(SavedAt, root.GetProperty("updatedAt").GetDateTimeOffset());
        }

        // A replay answers the same 200.
        store.SaveResult = store.SaveResult with { Replayed = true };
        using var replayed = await SendAsync(client, key, body);
        Assert.Equal(HttpStatusCode.OK, replayed.StatusCode);
    }

    [Fact]
    public async Task ASaveWithoutItsKeyOrWithAnUnknownScreenOrValueNeverReachesTheStore()
    {
        var store = new PreferencesStub();
        await using var application = Application(store);
        using var client = Authorized(application);
        var ct = TestContext.Current.CancellationToken;

        using var withoutKey = await client.PutAsJsonAsync(Path,
            new { expectedVersion = (string?)null, general = new { }, screens = new { } }, ct);
        Assert.Equal(HttpStatusCode.BadRequest, withoutKey.StatusCode);

        foreach (var json in new[]
                 {
                     """{"expectedVersion":null,"general":{},"screens":{"mapa":{"rings":true}}}""",
                     """{"expectedVersion":null,"general":{},"screens":{},"view":"airfield"}""",
                     """{"expectedVersion":null,"general":{"rings":"true"},"screens":{}}""",
                     """{"expectedVersion":null,"general":{"rings":null},"screens":{}}""",
                     """{"expectedVersion":null,"general":{"rings":1},"screens":{}}""",
                     """{"expectedVersion":null,"general":{},"screens":{"panorama":{"rings":"off"}}}""",
                 })
        {
            using var refused = await SendRawAsync(client, Guid.NewGuid(), json);
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }

        // An Idempotency-Key that is all zeros is not a key.
        using var emptyKey = await SendAsync(client, Guid.Empty, new { expectedVersion = (string?)null, general = new { }, screens = new { } });
        Assert.Equal((HttpStatusCode.BadRequest, "idempotency_key_required"), (emptyKey.StatusCode, (await ProblemAsync(emptyKey)).Code));
        Assert.Null(store.LastSave);
    }

    [Fact]
    public async Task ADocumentTheRulesRefuseNamesItsReasons()
    {
        var store = new PreferencesStub();
        await using var application = Application(store);
        using var client = Authorized(application);

        using var refused = await SendRawAsync(client, Guid.NewGuid(),
            """{"expectedVersion":"not base64","general":{"Traffic.Labels":true},"screens":{}}""");

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal("application/problem+json", refused.Content.Headers.ContentType?.MediaType);
        using var problem = JsonDocument.Parse(await refused.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        Assert.Equal("invalid_preferences", problem.RootElement.GetProperty("code").GetString());
        Assert.Equal(["invalid_expected_version", "invalid_layer_key"],
            problem.RootElement.GetProperty("reasons").EnumerateArray().Select(item => item.GetString()).ToArray());
        Assert.DoesNotContain("The ", problem.RootElement.GetProperty("title").GetString(), StringComparison.Ordinal);

        // Both scopes are required, even empty.
        using var missing = await SendRawAsync(client, Guid.NewGuid(), """{"expectedVersion":null,"general":{}}""");
        Assert.Equal((HttpStatusCode.BadRequest, "invalid_preferences"), (missing.StatusCode, (await ProblemAsync(missing)).Code));
        Assert.Null(store.LastSave);
    }

    [Fact]
    public async Task ABodyLargerThanSixteenKilobytesIsRefusedBeforeTheStore()
    {
        var store = new PreferencesStub();
        await using var application = Application(store);
        using var client = Authorized(application);
        // About 25,000 bytes: more than the 16 KiB a save accepts.
        var layers = string.Join(",", Enumerable.Range(0, 1000).Select(index => $"\"layer{index:D4}.padding\":true"));

        using var response = await SendRawAsync(client, Guid.NewGuid(),
            "{\"expectedVersion\":null,\"general\":{" + layers + "},\"screens\":{}}");

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, response.StatusCode);
        Assert.Null(store.LastSave);
    }

    [Fact]
    public async Task EveryRefusalOfTheStoreIsACodedProblemInSpanish()
    {
        var store = new PreferencesStub();
        await using var application = Application(store);
        using var client = Authorized(application);
        var body = new { expectedVersion = "AAAAAAAAB9E=", general = new { }, screens = new { } };

        foreach (var (failure, code, status) in new[]
                 {
                     (MasterDataFailure.Conflict, "version_conflict", HttpStatusCode.Conflict),
                     (MasterDataFailure.Conflict, "idempotency_conflict", HttpStatusCode.Conflict),
                     (MasterDataFailure.Forbidden, "forbidden", HttpStatusCode.Forbidden),
                 })
        {
            store.SaveResult = MasterDataResult<OccMapLayerPreferencesData>.Failed(failure, code);
            using var refused = await SendAsync(client, Guid.NewGuid(), body);
            Assert.Equal(status, refused.StatusCode);
            Assert.Contains("no-store", refused.Headers.CacheControl?.ToString(), StringComparison.Ordinal);
            var problem = await ProblemAsync(refused);
            Assert.Equal(code, problem.Code);
            Assert.DoesNotContain("The ", problem.Title, StringComparison.Ordinal);
        }

        store.ReadResult = MasterDataResult<OccMapLayerPreferencesData>.Failed(MasterDataFailure.Forbidden, "forbidden");
        using var read = await client.GetAsync(Path, TestContext.Current.CancellationToken);
        Assert.Equal((HttpStatusCode.Forbidden, "forbidden"), (read.StatusCode, (await ProblemAsync(read)).Code));
    }

    [Fact]
    public async Task OpenApiPublishesTheReadAndTheSaveWithItsRequiredKey()
    {
        using var client = factory.CreateClient();
        using var response = await client.GetAsync("/swagger/v1/swagger.json", TestContext.Current.CancellationToken);
        response.EnsureSuccessStatusCode();
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));

        var path = document.RootElement.GetProperty("paths").GetProperty(Path);
        Assert.Equal("GetOccMapLayerPreferences", path.GetProperty("get").GetProperty("operationId").GetString());
        var save = path.GetProperty("put");
        Assert.Equal("SaveOccMapLayerPreferences", save.GetProperty("operationId").GetString());
        var key = Assert.Single(save.GetProperty("parameters").EnumerateArray(),
            parameter => parameter.GetProperty("name").GetString() == "Idempotency-Key");
        Assert.Equal("header", key.GetProperty("in").GetString());
        Assert.True(key.GetProperty("required").GetBoolean());
        Assert.True(save.GetProperty("requestBody").GetProperty("required").GetBoolean());
    }

    private static Task<HttpResponseMessage> SendAsync(HttpClient client, Guid key, object body) =>
        SendAsync(client, key, JsonContent.Create(body));

    private static Task<HttpResponseMessage> SendRawAsync(HttpClient client, Guid key, string json) =>
        SendAsync(client, key, new StringContent(json, Encoding.UTF8, "application/json"));

    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, Guid key, HttpContent content)
    {
        using var request = new HttpRequestMessage(HttpMethod.Put, Path) { Content = content };
        request.Headers.Add("Idempotency-Key", key.ToString("D"));
        return await client.SendAsync(request, TestContext.Current.CancellationToken);
    }

    private static async Task<(string? Code, string Title)> ProblemAsync(HttpResponseMessage response)
    {
        using var problem = JsonDocument.Parse(await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        return (problem.RootElement.TryGetProperty("code", out var code) ? code.GetString() : null,
            problem.RootElement.GetProperty("title").GetString() ?? string.Empty);
    }

    private WebApplicationFactory<Program> Application(PreferencesStub store) =>
        factory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IAccountPreferencesStore>();
            services.AddSingleton<IAccountPreferencesStore>(store);
        }));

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

    private sealed class PreferencesStub : IAccountPreferencesStore
    {
        public MasterDataResult<OccMapLayerPreferencesData> ReadResult { get; set; } =
            MasterDataResult<OccMapLayerPreferencesData>.Success(OccMapLayerPreferencesData.Empty);

        public MasterDataResult<OccMapLayerPreferencesData> SaveResult { get; set; } =
            MasterDataResult<OccMapLayerPreferencesData>.Success(OccMapLayerPreferencesData.Empty);

        public Guid? LastRead { get; private set; }

        public (Guid Account, SaveOccMapLayerPreferencesInput Input, Guid Key)? LastSave { get; private set; }

        public Task<MasterDataResult<OccMapLayerPreferencesData>> ReadOccMapLayersAsync(Guid accountId,
            CancellationToken cancellationToken = default)
        {
            LastRead = accountId;
            return Task.FromResult(ReadResult);
        }

        public Task<MasterDataResult<OccMapLayerPreferencesData>> SaveOccMapLayersAsync(Guid accountId,
            SaveOccMapLayerPreferencesInput input, Guid idempotencyKey, CancellationToken cancellationToken = default)
        {
            LastSave = (accountId, input, idempotencyKey);
            return Task.FromResult(SaveResult);
        }
    }
}
