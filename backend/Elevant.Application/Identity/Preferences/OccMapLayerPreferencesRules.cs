using System.Text;
using System.Text.Json;
using Elevant.Application.Abstractions.Identity;

namespace Elevant.Application.Identity.Preferences;

/// <summary>
/// The layers of the OCC maps kept in the account (10 December 2026, decision of Erick: «en la cuenta, por pantalla y
/// general»; ADR-0043). Pure rules: which screens exist, what a layer key looks like, how many keys a scope holds and
/// the one canonical JSON the database keeps (keys in ordinal order, empty scopes left out, at most 12,000
/// characters). The server does not know the menu's keys: any well-formed key is kept, so a newer web can add layers
/// without an API change and an older one writes back the keys it does not know untouched.
/// </summary>
public static class OccMapLayerPreferencesRules
{
    /// <summary>The preference key of the row (<c>iam.account_preferences</c>).</summary>
    public const string PreferenceKey = "occ-map-layers";

    /// <summary>The shape of the stored document.</summary>
    public const short SchemaVersion = 1;

    /// <summary>The code of a refused document; <see cref="OccMapLayerPreferencesCheck.Reasons"/> says why.</summary>
    public const string InvalidCode = "invalid_preferences";

    public const int MaxLayersPerScope = 48;

    public const int MaxLayerKeyLength = 40;

    public const int MaxDocumentLength = 12_000;

    public const int MaxVersionLength = 64;

    /// <summary>The screens with layers of their own, as the web names them.</summary>
    public static IReadOnlyList<string> Screens { get; } = ["panorama", "monitoreo", "posiciones", "planificacion"];

    /// <summary>The reasons of <see cref="InvalidCode"/>, in the order they are reported.</summary>
    public static class Reasons
    {
        /// <summary>The general scope or the screens are missing (send them empty to clear them).</summary>
        public const string MissingScope = "missing_scope";

        public const string UnknownScreen = "unknown_screen";

        /// <summary>A key that is not lowercase letters and digits in up to four dot-separated parts of 40 characters.</summary>
        public const string InvalidLayerKey = "invalid_layer_key";

        public const string TooManyLayers = "too_many_layers";

        /// <summary>An expected version that is not canonical base64 of at most 64 characters.</summary>
        public const string InvalidExpectedVersion = "invalid_expected_version";

        public const string DocumentTooLarge = "document_too_large";
    }

    /// <summary>
    /// The document a save would keep, or why it is refused. A refused input names every rule it breaks once.
    /// </summary>
    public static OccMapLayerPreferencesCheck Check(SaveOccMapLayerPreferencesInput input)
    {
        ArgumentNullException.ThrowIfNull(input);
        var reasons = new List<string>();
        if (input.General is null || input.Screens is null) Add(reasons, Reasons.MissingScope);
        if (input.ExpectedVersion is { } expected && !IsVersion(expected)) Add(reasons, Reasons.InvalidExpectedVersion);
        var general = Scope(input.General, reasons);
        var screens = new SortedDictionary<string, IReadOnlyDictionary<string, bool>>(StringComparer.Ordinal);
        foreach (var (screen, layers) in input.Screens ?? new Dictionary<string, IReadOnlyDictionary<string, bool>>())
        {
            if (!Screens.Contains(screen, StringComparer.Ordinal))
            {
                Add(reasons, Reasons.UnknownScreen);
                continue;
            }
            var scope = Scope(layers, reasons);
            if (scope.Count > 0) screens[screen] = scope;
        }
        if (reasons.Count > 0) return new OccMapLayerPreferencesCheck(null, reasons);
        var json = Canonical(general, screens);
        return json.Length > MaxDocumentLength
            ? new OccMapLayerPreferencesCheck(null, [Reasons.DocumentTooLarge])
            : new OccMapLayerPreferencesCheck(new OccMapLayerPreferencesDocument(general, screens, json), []);
    }

    /// <summary>
    /// The scopes of a stored document. Reading is lenient: a value that is not a boolean, a malformed key or an
    /// unknown screen is skipped (the database checks keep the document JSON, the rules of <see cref="Check"/> keep
    /// the rest), and a document that does not parse reads as empty.
    /// </summary>
    public static OccMapLayerPreferencesDocument Parse(string? json)
    {
        var general = new SortedDictionary<string, bool>(StringComparer.Ordinal);
        var screens = new SortedDictionary<string, IReadOnlyDictionary<string, bool>>(StringComparer.Ordinal);
        if (!string.IsNullOrWhiteSpace(json))
        {
            try
            {
                using var document = JsonDocument.Parse(json);
                var root = document.RootElement;
                if (root.ValueKind == JsonValueKind.Object)
                {
                    if (root.TryGetProperty("general", out var stored)) Read(stored, general);
                    if (root.TryGetProperty("screens", out var storedScreens) &&
                        storedScreens.ValueKind == JsonValueKind.Object)
                    {
                        foreach (var screen in storedScreens.EnumerateObject())
                        {
                            if (!Screens.Contains(screen.Name, StringComparer.Ordinal)) continue;
                            var layers = new SortedDictionary<string, bool>(StringComparer.Ordinal);
                            Read(screen.Value, layers);
                            if (layers.Count > 0) screens[screen.Name] = layers;
                        }
                    }
                }
            }
            catch (JsonException)
            {
                general.Clear();
                screens.Clear();
            }
        }
        return new OccMapLayerPreferencesDocument(general, screens, Canonical(general, screens));
    }

    /// <summary>A layer key: lowercase ASCII letters and digits, starting with a letter, in up to four dotted parts.</summary>
    public static bool IsLayerKey(string? key)
    {
        if (key is not { Length: > 0 and <= MaxLayerKeyLength }) return false;
        var parts = key.Split('.');
        return parts.Length <= 4 && parts.All(part => part.Length > 0 && char.IsAsciiLetterLower(part[0]) &&
            part.All(character => char.IsAsciiLetterLower(character) || char.IsAsciiDigit(character)));
    }

    /// <summary>An expected version as the API writes it: canonical base64 of at most 64 characters.</summary>
    public static bool IsVersion(string? value)
    {
        if (value is not { Length: > 0 and <= MaxVersionLength }) return false;
        var bytes = new byte[value.Length];
        return Convert.TryFromBase64String(value, bytes, out var written) && written > 0 &&
            string.Equals(Convert.ToBase64String(bytes, 0, written), value, StringComparison.Ordinal);
    }

    private static SortedDictionary<string, bool> Scope(IReadOnlyDictionary<string, bool>? layers, List<string> reasons)
    {
        var scope = new SortedDictionary<string, bool>(StringComparer.Ordinal);
        if (layers is null) return scope;
        if (layers.Count > MaxLayersPerScope) Add(reasons, Reasons.TooManyLayers);
        foreach (var (key, on) in layers)
        {
            if (IsLayerKey(key)) scope[key] = on;
            else Add(reasons, Reasons.InvalidLayerKey);
        }
        return scope;
    }

    private static void Read(JsonElement element, SortedDictionary<string, bool> layers)
    {
        if (element.ValueKind != JsonValueKind.Object) return;
        foreach (var layer in element.EnumerateObject())
        {
            if (!IsLayerKey(layer.Name)) continue;
            if (layer.Value.ValueKind == JsonValueKind.True) layers[layer.Name] = true;
            else if (layer.Value.ValueKind == JsonValueKind.False) layers[layer.Name] = false;
        }
    }

    /// <summary>
    /// The canonical JSON: <c>{"general":{…},"screens":{"monitoreo":{…}}}</c> with every key in ordinal order and
    /// without empty scopes (<c>{}</c> when nothing is chosen), so the same choices always give the same text.
    /// </summary>
    private static string Canonical(IReadOnlyDictionary<string, bool> general,
        IReadOnlyDictionary<string, IReadOnlyDictionary<string, bool>> screens)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            if (general.Count > 0)
            {
                writer.WritePropertyName("general");
                Write(writer, general);
            }
            var chosen = screens.Where(screen => screen.Value.Count > 0)
                .OrderBy(screen => screen.Key, StringComparer.Ordinal).ToArray();
            if (chosen.Length > 0)
            {
                writer.WriteStartObject("screens");
                foreach (var (screen, layers) in chosen)
                {
                    writer.WritePropertyName(screen);
                    Write(writer, layers);
                }
                writer.WriteEndObject();
            }
            writer.WriteEndObject();
        }
        return Encoding.UTF8.GetString(buffer.ToArray());
    }

    private static void Write(Utf8JsonWriter writer, IReadOnlyDictionary<string, bool> layers)
    {
        writer.WriteStartObject();
        foreach (var (key, on) in layers.OrderBy(layer => layer.Key, StringComparer.Ordinal))
            writer.WriteBoolean(key, on);
        writer.WriteEndObject();
    }

    private static void Add(List<string> reasons, string reason)
    {
        if (!reasons.Contains(reason, StringComparer.Ordinal)) reasons.Add(reason);
    }
}

/// <summary>
/// A document of layers in canonical form: the two scopes in ordinal order, without empty screens, and their JSON.
/// </summary>
public sealed record OccMapLayerPreferencesDocument(
    IReadOnlyDictionary<string, bool> General,
    IReadOnlyDictionary<string, IReadOnlyDictionary<string, bool>> Screens,
    string Json);

/// <summary>What <see cref="OccMapLayerPreferencesRules.Check"/> decided: the document to keep, or the reasons.</summary>
public sealed record OccMapLayerPreferencesCheck(OccMapLayerPreferencesDocument? Document, IReadOnlyList<string> Reasons);
