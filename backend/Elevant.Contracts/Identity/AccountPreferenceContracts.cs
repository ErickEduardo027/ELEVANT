using System.Text.Json.Serialization;

namespace Elevant.Contracts.Identity;

/// <summary>
/// The layers of each screen of the OCC maps (10 December 2026): a layer key such as <c>traffic.labels</c> and
/// whether it is on. Only these four screens exist: any other name is refused. A screen without choices is not
/// written.
/// </summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OccMapLayerScreensDto(
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyDictionary<string, bool>? Panorama = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyDictionary<string, bool>? Monitoreo = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyDictionary<string, bool>? Posiciones = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyDictionary<string, bool>? Planificacion = null);

/// <summary>
/// The layers of the OCC maps the caller's own account keeps: <paramref name="General"/> for every screen and
/// <paramref name="Screens"/> for each one (a screen's choice wins over the general one, and the view's default applies
/// to a key nobody chose). <paramref name="Version"/> is the expected version of the next save; it and
/// <paramref name="UpdatedAt"/> are null while the account has saved nothing.
/// </summary>
public sealed record OccMapLayerPreferencesResponse(
    IReadOnlyDictionary<string, bool> General,
    OccMapLayerScreensDto Screens,
    string? Version,
    DateTimeOffset? UpdatedAt);

/// <summary>
/// «Capas» of the OCC maps: the whole set to keep, which replaces the saved one (send both scopes, empty to clear
/// them). <paramref name="ExpectedVersion"/> is the version the screen read, or null when it read none. Keys are
/// lowercase letters and digits in up to four dot-separated parts of at most 40 characters, at most 48 per scope;
/// values are only true or false. Sent with an Idempotency-Key.
/// </summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SaveOccMapLayerPreferencesRequest(
    string? ExpectedVersion,
    IReadOnlyDictionary<string, bool>? General,
    OccMapLayerScreensDto? Screens);
