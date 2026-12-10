using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Identity.Preferences;

namespace Elevant.UnitTests.Application;

/// <summary>
/// 10 December 2026 (ADR-0043): the layers of the OCC maps kept in the account. The rules accept four screens, keys of
/// lowercase letters and digits in up to four dotted parts, at most 48 per scope and a canonical document of at most
/// 12,000 characters; the handlers refuse before the store whatever the rules refuse.
/// </summary>
public sealed class OccMapLayerPreferencesRulesTests
{
    private static readonly Guid Account = Guid.Parse("40000000-0000-7000-8000-000000000001");
    private static readonly Guid Key = Guid.Parse("0193a6f2-5c1e-7d3a-9b44-000000000010");

    private static IReadOnlyDictionary<string, bool> Layers(params (string Key, bool On)[] layers) =>
        layers.ToDictionary(layer => layer.Key, layer => layer.On, StringComparer.Ordinal);

    private static IReadOnlyDictionary<string, IReadOnlyDictionary<string, bool>> Screens(
        params (string Screen, IReadOnlyDictionary<string, bool> Layers)[] screens) =>
        screens.ToDictionary(screen => screen.Screen, screen => screen.Layers, StringComparer.Ordinal);

    private static SaveOccMapLayerPreferencesInput Input(IReadOnlyDictionary<string, bool>? general,
        IReadOnlyDictionary<string, IReadOnlyDictionary<string, bool>>? screens, string? expected = null) =>
        new(expected, general, screens);

    [Theory]
    [InlineData("route", true)]
    [InlineData("traffic.labels", true)]
    [InlineData("weather.goes", true)]
    [InlineData("a.b.c.d", true)]
    [InlineData("layer2.x9", true)]
    [InlineData("a.b.c.d.e", false)]
    [InlineData("Traffic.labels", false)]
    [InlineData("traffic..labels", false)]
    [InlineData(".traffic", false)]
    [InlineData("traffic.", false)]
    [InlineData("2d.view", false)]
    [InlineData("traffic-labels", false)]
    [InlineData("traffic_labels", false)]
    [InlineData("tráfico", false)]
    [InlineData("traffic.labels\n", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void ALayerKeyIsLowercaseLettersAndDigitsInUpToFourDottedParts(string? key, bool valid) =>
        Assert.Equal(valid, OccMapLayerPreferencesRules.IsLayerKey(key));

    [Fact]
    public void ALayerKeyHasAtMostFortyCharacters()
    {
        Assert.True(OccMapLayerPreferencesRules.IsLayerKey(new string('a', 40)));
        Assert.False(OccMapLayerPreferencesRules.IsLayerKey(new string('a', 41)));
    }

    [Theory]
    [InlineData("AAAAAAAAB9E=", true)]
    [InlineData("AAAAAAAAAAA=", true)]
    [InlineData("not base64", false)]
    [InlineData(" AAAAAAAAB9E=", false)]
    [InlineData("AAAAAAAAB9E", false)]
    [InlineData("", false)]
    public void AnExpectedVersionIsCanonicalBase64(string value, bool valid) =>
        Assert.Equal(valid, OccMapLayerPreferencesRules.IsVersion(value));

    [Fact]
    public void AnExpectedVersionHasAtMostSixtyFourCharacters()
    {
        Assert.True(OccMapLayerPreferencesRules.IsVersion(Convert.ToBase64String(new byte[48])));
        Assert.False(OccMapLayerPreferencesRules.IsVersion(Convert.ToBase64String(new byte[49])));
    }

    [Fact]
    public void TheDocumentIsCanonicalWhateverTheOrderAndWithoutEmptyScopes()
    {
        var first = OccMapLayerPreferencesRules.Check(Input(
            Layers(("traffic.labels", true), ("daynight", false)),
            Screens(("posiciones", Layers(("weather.wind", true), ("navaids", false))), ("panorama", Layers()))));
        var second = OccMapLayerPreferencesRules.Check(Input(
            Layers(("daynight", false), ("traffic.labels", true)),
            Screens(("posiciones", Layers(("navaids", false), ("weather.wind", true))))));

        Assert.Empty(first.Reasons);
        Assert.Equal(
            """{"general":{"daynight":false,"traffic.labels":true},"screens":{"posiciones":{"navaids":false,"weather.wind":true}}}""",
            first.Document!.Json);
        Assert.Equal(first.Document.Json, second.Document!.Json);
        Assert.Equal(["daynight", "traffic.labels"], first.Document.General.Keys);
        Assert.Equal(["posiciones"], first.Document.Screens.Keys);
    }

    [Fact]
    public void NothingChosenIsAnEmptyObjectAndEveryScreenIsAccepted()
    {
        Assert.Equal("{}", OccMapLayerPreferencesRules.Check(Input(Layers(), Screens())).Document!.Json);
        var all = OccMapLayerPreferencesRules.Check(Input(Layers(), Screens(
            ("panorama", Layers(("rings", true))), ("monitoreo", Layers(("rings", true))),
            ("posiciones", Layers(("rings", true))), ("planificacion", Layers(("rings", true))))));
        Assert.Equal(["monitoreo", "panorama", "planificacion", "posiciones"], all.Document!.Screens.Keys);
    }

    [Fact]
    public void BothScopesAreRequiredEvenEmpty()
    {
        Assert.Equal([OccMapLayerPreferencesRules.Reasons.MissingScope],
            OccMapLayerPreferencesRules.Check(Input(null, Screens())).Reasons);
        Assert.Equal([OccMapLayerPreferencesRules.Reasons.MissingScope],
            OccMapLayerPreferencesRules.Check(Input(Layers(), null)).Reasons);
    }

    [Fact]
    public void EveryBrokenRuleIsNamedOnceAndNothingIsKept()
    {
        var check = OccMapLayerPreferencesRules.Check(Input(
            Layers(("Traffic", true), ("traffic-labels", false)),
            Screens(("mapa", Layers(("rings", true))), ("otra", Layers()), ("monitoreo", Layers(("BAD", true)))),
            "not base64"));

        Assert.Null(check.Document);
        Assert.Equal([
            OccMapLayerPreferencesRules.Reasons.InvalidExpectedVersion,
            OccMapLayerPreferencesRules.Reasons.InvalidLayerKey,
            OccMapLayerPreferencesRules.Reasons.UnknownScreen,
        ], check.Reasons);
    }

    [Fact]
    public void AScopeHoldsAtMostFortyEightLayers()
    {
        var limit = Enumerable.Range(0, 48).Select(index => ($"layer{index}", index % 2 == 0)).ToArray();
        var over = Enumerable.Range(0, 49).Select(index => ($"layer{index}", true)).ToArray();

        Assert.NotNull(OccMapLayerPreferencesRules.Check(Input(Layers(limit), Screens(("monitoreo", Layers(limit)))))
            .Document);
        Assert.Equal([OccMapLayerPreferencesRules.Reasons.TooManyLayers],
            OccMapLayerPreferencesRules.Check(Input(Layers(), Screens(("panorama", Layers(over))))).Reasons);
    }

    [Fact]
    public void TheLargestDocumentTheRulesAcceptFitsTheDatabaseCheck()
    {
        // Five scopes of 48 keys of 40 characters, all false: the longest canonical text the rules can produce must
        // stay within the 12,000 characters of ck_account_preferences_document, or a valid save would fail in SQL.
        var keys = Enumerable.Range(0, 48)
            .Select(index => ($"{new string('k', 36)}{index:D4}", false)).ToArray();
        var check = OccMapLayerPreferencesRules.Check(Input(Layers(keys), Screens(
            ("panorama", Layers(keys)), ("monitoreo", Layers(keys)), ("posiciones", Layers(keys)),
            ("planificacion", Layers(keys)))));

        Assert.Empty(check.Reasons);
        Assert.InRange(check.Document!.Json.Length, 11_000, OccMapLayerPreferencesRules.MaxDocumentLength);
    }

    [Fact]
    public void AStoredDocumentReadsBackAsItsScopesAndSkipsWhatItCannotUse()
    {
        var stored = OccMapLayerPreferencesRules.Parse(
            """{"screens":{"panorama":{"rings":true,"route":"yes","Bad":false},"mapa":{"rings":true}},"general":{"daynight":false,"x":null},"extra":1}""");

        Assert.Equal(["daynight"], stored.General.Keys);
        Assert.False(stored.General["daynight"]);
        Assert.Equal(["panorama"], stored.Screens.Keys);
        Assert.Equal(["rings"], stored.Screens["panorama"].Keys);
        Assert.True(stored.Screens["panorama"]["rings"]);
        Assert.Equal("""{"general":{"daynight":false},"screens":{"panorama":{"rings":true}}}""", stored.Json);
        Assert.Equal("{}", OccMapLayerPreferencesRules.Parse("not json").Json);
        Assert.Equal("{}", OccMapLayerPreferencesRules.Parse("[]").Json);
        Assert.Equal("{}", OccMapLayerPreferencesRules.Parse(null).Json);
    }

    [Fact]
    public void ACanonicalDocumentRoundTrips()
    {
        var saved = OccMapLayerPreferencesRules.Check(Input(Layers(("traffic.trails", true)),
            Screens(("monitoreo", Layers(("weather.radar", true), ("reference.airports", false)))))).Document!;

        Assert.Equal(saved.Json, OccMapLayerPreferencesRules.Parse(saved.Json).Json);
    }

    [Fact]
    public async Task TheSaveHandlerRefusesBeforeTheStore()
    {
        var store = new Store();
        var handler = new SaveOccMapLayerPreferencesHandler(store);
        var ct = TestContext.Current.CancellationToken;
        var valid = Input(Layers(("rings", true)), Screens());

        Assert.Equal((MasterDataFailure.Forbidden, "forbidden"), Refusal(await handler.HandleAsync(Guid.Empty, valid, Key, ct)));
        Assert.Equal((MasterDataFailure.Invalid, "idempotency_key_required"),
            Refusal(await handler.HandleAsync(Account, valid, Guid.Empty, ct)));
        var invalid = await handler.HandleAsync(Account, Input(Layers(("Rings", true)), Screens()), Key, ct);
        Assert.Equal((MasterDataFailure.Invalid, "invalid_preferences"), Refusal(invalid));
        Assert.Equal([OccMapLayerPreferencesRules.Reasons.InvalidLayerKey], invalid.Reasons);
        Assert.Null(store.LastSave);
    }

    [Fact]
    public async Task TheSaveHandlerPassesTheCanonicalScopesWithTheKeyAndTheVersion()
    {
        var store = new Store();
        var handler = new SaveOccMapLayerPreferencesHandler(store);
        var ct = TestContext.Current.CancellationToken;

        var result = await handler.HandleAsync(Account, Input(Layers(("rings", true), ("daynight", false)),
            Screens(("panorama", Layers()), ("monitoreo", Layers(("route", false))))), Key, ct);

        Assert.Null(result.Failure);
        var (account, input, key) = store.LastSave!.Value;
        Assert.Equal((Account, Key, (string?)null), (account, key, input.ExpectedVersion));
        Assert.Equal(["daynight", "rings"], input.General!.Keys);
        Assert.Equal(["monitoreo"], input.Screens!.Keys);

        await handler.HandleAsync(Account, Input(Layers(), Screens(), "AAAAAAAAB9E="), Key, ct);
        Assert.Equal("AAAAAAAAB9E=", store.LastSave!.Value.Input.ExpectedVersion);
    }

    [Fact]
    public async Task TheReadHandlerNeedsTheSessionsAccount()
    {
        var store = new Store();
        var handler = new GetOccMapLayerPreferencesHandler(store);
        var ct = TestContext.Current.CancellationToken;

        Assert.Equal((MasterDataFailure.Forbidden, "forbidden"), Refusal(await handler.HandleAsync(Guid.Empty, ct)));
        Assert.Null(store.LastRead);
        Assert.Same(OccMapLayerPreferencesData.Empty, (await handler.HandleAsync(Account, ct)).Value);
        Assert.Equal(Account, store.LastRead);
    }

    private static (MasterDataFailure?, string?) Refusal(MasterDataResult<OccMapLayerPreferencesData> result) =>
        (result.Failure, result.Code);

    private sealed class Store : IAccountPreferencesStore
    {
        public Guid? LastRead { get; private set; }

        public (Guid Account, SaveOccMapLayerPreferencesInput Input, Guid Key)? LastSave { get; private set; }

        public Task<MasterDataResult<OccMapLayerPreferencesData>> ReadOccMapLayersAsync(Guid accountId,
            CancellationToken cancellationToken = default)
        {
            LastRead = accountId;
            return Task.FromResult(MasterDataResult<OccMapLayerPreferencesData>.Success(OccMapLayerPreferencesData.Empty));
        }

        public Task<MasterDataResult<OccMapLayerPreferencesData>> SaveOccMapLayersAsync(Guid accountId,
            SaveOccMapLayerPreferencesInput input, Guid idempotencyKey, CancellationToken cancellationToken = default)
        {
            LastSave = (accountId, input, idempotencyKey);
            return Task.FromResult(MasterDataResult<OccMapLayerPreferencesData>.Success(OccMapLayerPreferencesData.Empty));
        }
    }
}
