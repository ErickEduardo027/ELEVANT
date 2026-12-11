using Asp.Versioning;
using Elevant.Api.Configuration;
using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Identity.Preferences;
using Elevant.Contracts.Identity;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace Elevant.Api.Controllers;

/// <summary>
/// The personal preferences of the caller's own account (10 December 2026, ADR-0043): today the layers of the OCC
/// maps, kept per screen and in a general set for every screen so they follow the person to any computer. The account
/// is always the session's: no route names another one. The save takes an Idempotency-Key and the version read
/// (<c>version_conflict</c>: read again and rebase); every failure carries a stable code and a Spanish title.
/// </summary>
[ApiController]
[ApiVersion("1.0")]
[Authorize]
[PrivateResponse]
[Route("api/v{version:apiVersion}/me/preferences")]
public sealed class AccountPreferencesController(GetOccMapLayerPreferencesHandler reader,
    SaveOccMapLayerPreferencesHandler writer) : ControllerBase
{
    /// <summary>The largest body a save accepts: the 12,000-character document with room for its envelope.</summary>
    private const int MaxSaveBytes = 16 * 1024;

    private static readonly Dictionary<string, string> ConflictTitles = new(StringComparer.Ordinal)
    {
        ["version_conflict"] = "Las capas cambiaron en otra sesión. Vuelva a leerlas antes de guardar.",
        ["idempotency_conflict"] = "La clave de idempotencia ya se usó con otras capas.",
    };

    /// <summary>
    /// The layers the account keeps: the general set, each screen's, and the version of the next save (null, with
    /// empty scopes, while it has saved nothing).
    /// </summary>
    [HttpGet("occ-map-layers", Name = "GetOccMapLayerPreferences")]
    [ProducesResponseType<OccMapLayerPreferencesResponse>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    public async Task<IActionResult> GetOccMapLayerPreferences(CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return Answer(await reader.HandleAsync(actorId, cancellationToken));
    }

    /// <summary>
    /// Replaces the layers the account keeps with the whole set sent and answers them as stored, with their new
    /// version. A repeated Idempotency-Key with the same body answers the first result; with another body,
    /// <c>idempotency_conflict</c>. A version other than the stored one is <c>version_conflict</c>. A document the rules
    /// refuse is <c>invalid_preferences</c> with its <c>reasons</c>.
    /// </summary>
    [HttpPut("occ-map-layers", Name = "SaveOccMapLayerPreferences")]
    [RequestSizeLimit(MaxSaveBytes)]
    [Consumes("application/json")]
    [ProducesResponseType<OccMapLayerPreferencesResponse>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status413PayloadTooLarge, "application/problem+json")]
    public async Task<IActionResult> SaveOccMapLayerPreferences(
        [FromBody, BindRequired] SaveOccMapLayerPreferencesRequest request,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return Answer(await writer.HandleAsync(actorId, Input(request), idempotencyKey, cancellationToken));
    }

    private IActionResult Answer(MasterDataResult<OccMapLayerPreferencesData> result)
    {
        if (result is { Failure: null, Value: { } value }) return Ok(Map(value));
        var (status, title, fallback) = result.Failure switch
        {
            MasterDataFailure.Forbidden => (403, "La cuenta no está activa: no puede leer ni guardar sus capas.",
                "forbidden"),
            MasterDataFailure.Invalid when result.Code == "idempotency_key_required" => (400,
                "Falta una clave de idempotencia válida.", "idempotency_key_required"),
            MasterDataFailure.Invalid => (400, "Las capas enviadas no son válidas.",
                OccMapLayerPreferencesRules.InvalidCode),
            _ when result.Code is { } code && ConflictTitles.TryGetValue(code, out var own) => (409, own, code),
            _ => (409, ConflictTitles["version_conflict"], "version_conflict"),
        };
        var problem = MasterDataHttp.Coded(this, status, title, result.Code ?? fallback);
        if (result.Reasons is { Count: > 0 } reasons && problem.Value is ProblemDetails details)
            details.Extensions["reasons"] = reasons;
        return problem;
    }

    /// <summary>The request as the rules read it: the screens that were sent, by their name.</summary>
    private static SaveOccMapLayerPreferencesInput Input(SaveOccMapLayerPreferencesRequest request)
    {
        Dictionary<string, IReadOnlyDictionary<string, bool>>? screens = null;
        if (request.Screens is { } sent)
        {
            screens = new Dictionary<string, IReadOnlyDictionary<string, bool>>(StringComparer.Ordinal);
            foreach (var (screen, layers) in new[]
                     {
                         ("panorama", sent.Panorama), ("monitoreo", sent.Monitoreo), ("posiciones", sent.Posiciones),
                         ("planificacion", sent.Planificacion),
                     })
            {
                if (layers is not null) screens[screen] = layers;
            }
        }
        return new SaveOccMapLayerPreferencesInput(request.ExpectedVersion, request.General, screens);
    }

    private static OccMapLayerPreferencesResponse Map(OccMapLayerPreferencesData data) => new(data.General,
        new OccMapLayerScreensDto(Screen(data, "panorama"), Screen(data, "monitoreo"), Screen(data, "posiciones"),
            Screen(data, "planificacion")),
        data.Version, data.UpdatedAt);

    private static IReadOnlyDictionary<string, bool>? Screen(OccMapLayerPreferencesData data, string screen) =>
        data.Screens.TryGetValue(screen, out var layers) && layers.Count > 0 ? layers : null;
}
