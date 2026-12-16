using System.Security.Claims;
using Asp.Versioning;
using Elevant.Api.Configuration;
using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Abstractions.Operations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.IdentityModel.JsonWebTokens;

namespace Elevant.Api.Controllers;

/// <summary>
/// Stations of the platform (2-A), kept by the superadministrator: a database that was never seeded, like
/// Production, starts here. Every command takes an Idempotency-Key; updates also the version the caller saw.
/// </summary>
[ApiController]
[ApiVersion("1.0")]
[Authorize]
[PrivateResponse]
[Route("api/v{version:apiVersion}/governance/stations")]
public sealed class StationCatalogController(IStationCatalogStore store) : ControllerBase
{
    [HttpGet(Name = "ListGovernanceStations")]
    [ProducesResponseType<StationCatalogData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    public async Task<IActionResult> List(CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        var catalog = await store.ListAsync(actorId, cancellationToken);
        return catalog is null
            ? MasterDataHttp.Coded(this, 403, "Solo el superadministrador gestiona las estaciones.", "forbidden")
            : Ok(catalog);
    }

    /// <summary>A new station; its code is the IATA code of its airport (a new airport needs its data).</summary>
    [HttpPost(Name = "CreateGovernanceStation")]
    [RequestSizeLimit(4096)]
    [Consumes("application/json")]
    [ProducesResponseType<StationCatalogItemData>(StatusCodes.Status201Created, "application/json")]
    [ProducesResponseType<StationCatalogItemData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> Create([FromBody, BindRequired] CreateStationInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Created(this, await store.CreateAsync(actorId, input, idempotencyKey, cancellationToken),
            "La estación");
    }

    /// <summary>Renames the station, changes its time zone while it has no history, deactivates or reactivates it.</summary>
    [HttpPut("{stationId:guid}", Name = "UpdateGovernanceStation")]
    [RequestSizeLimit(4096)]
    [Consumes("application/json")]
    [ProducesResponseType<StationCatalogItemData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> Update(Guid stationId, [FromBody, BindRequired] UpdateStationInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Answer(this, await store.UpdateAsync(actorId, stationId, input, idempotencyKey, cancellationToken),
            "La estación");
    }
}

/// <summary>
/// OCC master data (2-A) under <c>operations.master_data.*</c>: terminals and stands of a station in scope and
/// the shared aircraft types. Something in use is never deactivated; nothing is deleted.
/// </summary>
[ApiController]
[ApiVersion("1.0")]
[Authorize]
[PrivateResponse]
[Route("api/v{version:apiVersion}/occ")]
public sealed class OccMasterDataController(IOccMasterDataStore store) : ControllerBase
{
    /// <summary>
    /// Terminals, stands and aircraft types of the station. With <c>includeMtow=true</c> a type with an MTOW also carries
    /// it (<c>mtowKg</c>, hallazgo 3 del 15 de diciembre de 2026); without it the catalog keeps the keys a client deployed
    /// before validates.
    /// </summary>
    [HttpGet("master-data", Name = "GetOccMasterData")]
    [ProducesResponseType<OccMasterData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    public async Task<IActionResult> Read([FromQuery, BindRequired] Guid stationId, [FromQuery] bool includeMtow = false,
        CancellationToken cancellationToken = default)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        var result = await store.ReadAsync(actorId, stationId, cancellationToken);
        if (!includeMtow && result.Value is { } data)
            result = result with { Value = data with { AircraftTypes = data.AircraftTypes.Select(WithoutMtow).ToArray() } };
        return MasterDataHttp.Answer(this, result, "La estación");
    }

    /// <summary>The type as a client that did not ask for the MTOW validates it.</summary>
    private static MasterAircraftTypeData WithoutMtow(MasterAircraftTypeData type) => type with { MtowKg = null };

    /// <summary>A command's type carries its MTOW only when the request carried <c>mtowKg</c>.</summary>
    private static MasterDataResult<MasterAircraftTypeData> AircraftTypeAnswer(MasterDataResult<MasterAircraftTypeData> result,
        bool withMtow) => withMtow || result.Value is null ? result : result with { Value = WithoutMtow(result.Value) };

    [HttpPost("terminals", Name = "CreateOccTerminal")]
    [RequestSizeLimit(2048)]
    [Consumes("application/json")]
    [ProducesResponseType<MasterTerminalData>(StatusCodes.Status201Created, "application/json")]
    [ProducesResponseType<MasterTerminalData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> CreateTerminal([FromBody, BindRequired] CreateTerminalInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Created(this, await store.CreateTerminalAsync(actorId, input, idempotencyKey, cancellationToken),
            "La terminal");
    }

    [HttpPut("terminals/{terminalId:guid}", Name = "UpdateOccTerminal")]
    [RequestSizeLimit(2048)]
    [Consumes("application/json")]
    [ProducesResponseType<MasterTerminalData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> UpdateTerminal(Guid terminalId, [FromBody, BindRequired] UpdateTerminalInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Answer(this,
            await store.UpdateTerminalAsync(actorId, terminalId, input, idempotencyKey, cancellationToken), "La terminal");
    }

    [HttpPost("stands", Name = "CreateOccStand")]
    [RequestSizeLimit(2048)]
    [Consumes("application/json")]
    [ProducesResponseType<MasterStandData>(StatusCodes.Status201Created, "application/json")]
    [ProducesResponseType<MasterStandData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> CreateStand([FromBody, BindRequired] CreateStandInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Created(this, await store.CreateStandAsync(actorId, input, idempotencyKey, cancellationToken),
            "La posición");
    }

    [HttpPut("stands/{standId:guid}", Name = "UpdateOccStand")]
    [RequestSizeLimit(2048)]
    [Consumes("application/json")]
    [ProducesResponseType<MasterStandData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> UpdateStand(Guid standId, [FromBody, BindRequired] UpdateStandInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Answer(this, await store.UpdateStandAsync(actorId, standId, input, idempotencyKey, cancellationToken),
            "La posición");
    }

    /// <summary>
    /// A new aircraft type. An optional <c>mtowKg</c> (5,000 to 600,000 kg, otherwise 400
    /// <c>invalid_aircraft_type_mtow</c>) gives it its MTOW, and the answer then carries it.
    /// </summary>
    [HttpPost("aircraft-types", Name = "CreateOccAircraftType")]
    [RequestSizeLimit(2048)]
    [Consumes("application/json")]
    [ProducesResponseType<MasterAircraftTypeData>(StatusCodes.Status201Created, "application/json")]
    [ProducesResponseType<MasterAircraftTypeData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> CreateAircraftType([FromBody, BindRequired] CreateAircraftTypeInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Created(this, AircraftTypeAnswer(
            await store.CreateAircraftTypeAsync(actorId, input, idempotencyKey, cancellationToken), input.HasMtowKg),
            "El tipo de avión");
    }

    /// <summary>
    /// Changes an aircraft type. <c>mtowKg</c> absent keeps the stored MTOW, null clears it and a number (5,000
    /// to 600,000 kg, otherwise 400 <c>invalid_aircraft_type_mtow</c>) replaces it; the answer carries it only then.
    /// </summary>
    [HttpPut("aircraft-types/{aircraftTypeId:guid}", Name = "UpdateOccAircraftType")]
    [RequestSizeLimit(2048)]
    [Consumes("application/json")]
    [ProducesResponseType<MasterAircraftTypeData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> UpdateAircraftType(Guid aircraftTypeId, [FromBody, BindRequired] UpdateAircraftTypeInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Answer(this, AircraftTypeAnswer(
            await store.UpdateAircraftTypeAsync(actorId, aircraftTypeId, input, idempotencyKey, cancellationToken),
            input.HasMtowKg), "El tipo de avión");
    }

    /// <summary>
    /// The exact permits a stand requires (ADR-0045): the agent who covers it or works a flight there needs a current
    /// cycle of each. Takes the stand's version and an Idempotency-Key.
    /// </summary>
    [HttpPut("master-data/stands/{standId:guid}/required-permits", Name = "SetOccStandRequiredPermits")]
    [RequestSizeLimit(4096)]
    [Consumes("application/json")]
    [ProducesResponseType<MasterStandData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> SetStandRequiredPermits(Guid standId,
        [FromBody, BindRequired] SetStandRequiredPermitsInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Answer(this,
            await store.SetStandRequiredPermitsAsync(actorId, standId, input, idempotencyKey, cancellationToken),
            "La posición");
    }

    /// <summary>«Aplicar a varias posiciones» (ADR-0045): the same permits on up to 200 stands of one station.</summary>
    [HttpPost("master-data/stands/required-permits", Name = "ApplyOccStandRequiredPermits")]
    [RequestSizeLimit(16384)]
    [Consumes("application/json")]
    [ProducesResponseType<StandRequiredPermitsBatchData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> ApplyStandRequiredPermits([FromBody, BindRequired] ApplyStandRequiredPermitsInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Answer(this,
            await store.ApplyStandRequiredPermitsAsync(actorId, input, idempotencyKey, cancellationToken), "La posición");
    }
}

/// <summary>
/// «Gestión Humana › Configuración» (ADR-0045) under <c>human_resources.settings.*</c>: the custom permit types next to
/// the two system ones, and the qualification equipment types. Every command takes an Idempotency-Key; an update also
/// the version the caller saw. Nothing is deleted.
/// </summary>
[ApiController]
[ApiVersion("1.0")]
[Authorize]
[PrivateResponse]
[Route("api/v{version:apiVersion}/human-resources/settings")]
public sealed class HumanResourcesSettingsController(IHumanResourcesSettingsStore store) : ControllerBase
{
    [HttpGet("permit-types", Name = "ListHumanResourcesPermitTypes")]
    [ProducesResponseType<PermitTypeSettingsData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    public async Task<IActionResult> ListPermitTypes(CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Answer(this, await store.ReadPermitTypesAsync(actorId, cancellationToken), "El tipo de carnet");
    }

    [HttpPost("permit-types", Name = "CreateHumanResourcesPermitType")]
    [RequestSizeLimit(4096)]
    [Consumes("application/json")]
    [ProducesResponseType<PermitTypeSettingData>(StatusCodes.Status201Created, "application/json")]
    [ProducesResponseType<PermitTypeSettingData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> CreatePermitType([FromBody, BindRequired] CreatePermitTypeInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Created(this, await store.CreatePermitTypeAsync(actorId, input, idempotencyKey,
            cancellationToken), "El tipo de carnet");
    }

    [HttpPut("permit-types/{permitTypeId:guid}", Name = "UpdateHumanResourcesPermitType")]
    [RequestSizeLimit(4096)]
    [Consumes("application/json")]
    [ProducesResponseType<PermitTypeSettingData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> UpdatePermitType(Guid permitTypeId, [FromBody, BindRequired] UpdatePermitTypeInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Answer(this, await store.UpdatePermitTypeAsync(actorId, permitTypeId, input, idempotencyKey,
            cancellationToken), "El tipo de carnet");
    }

    [HttpGet("equipment-types", Name = "ListHumanResourcesEquipmentTypes")]
    [ProducesResponseType<EquipmentTypeSettingsData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    public async Task<IActionResult> ListEquipmentTypes(CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Answer(this, await store.ReadEquipmentTypesAsync(actorId, cancellationToken), "El equipo");
    }

    [HttpPost("equipment-types", Name = "CreateHumanResourcesEquipmentType")]
    [RequestSizeLimit(4096)]
    [Consumes("application/json")]
    [ProducesResponseType<EquipmentTypeSettingData>(StatusCodes.Status201Created, "application/json")]
    [ProducesResponseType<EquipmentTypeSettingData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> CreateEquipmentType([FromBody, BindRequired] CreateEquipmentTypeInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Created(this, await store.CreateEquipmentTypeAsync(actorId, input, idempotencyKey,
            cancellationToken), "El equipo");
    }

    [HttpPut("equipment-types/{equipmentTypeId:guid}", Name = "UpdateHumanResourcesEquipmentType")]
    [RequestSizeLimit(4096)]
    [Consumes("application/json")]
    [ProducesResponseType<EquipmentTypeSettingData>(StatusCodes.Status200OK, "application/json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
    public async Task<IActionResult> UpdateEquipmentType(Guid equipmentTypeId,
        [FromBody, BindRequired] UpdateEquipmentTypeInput input,
        [FromHeader(Name = "Idempotency-Key"), BindRequired] Guid idempotencyKey, CancellationToken cancellationToken)
    {
        if (!MasterDataHttp.TryActor(User, out var actorId)) return MasterDataHttp.Unauthenticated(this);
        return MasterDataHttp.Answer(this, await store.UpdateEquipmentTypeAsync(actorId, equipmentTypeId, input,
            idempotencyKey, cancellationToken), "El equipo");
    }
}

/// <summary>Problem Details of the master-data endpoints: a stable code and a Spanish title (2-A).</summary>
internal static class MasterDataHttp
{
    public static bool TryActor(ClaimsPrincipal user, out Guid actorId) =>
        Guid.TryParse(user.FindFirstValue(JwtRegisteredClaimNames.Sub), out actorId) && actorId != Guid.Empty;

    public static IActionResult Unauthenticated(ControllerBase controller)
    {
        controller.Response.Headers.WWWAuthenticate = "Bearer";
        return new ObjectResult(new ProblemDetails
        {
            Status = 401, Title = "Authentication failed.", Instance = controller.HttpContext.Request.Path,
        }) { StatusCode = 401 };
    }

    /// <summary>201 for the first creation, 200 when the Idempotency-Key replays it.</summary>
    public static IActionResult Created<T>(ControllerBase controller, MasterDataResult<T> result, string subject)
        where T : class =>
        result.Failure is null
            ? new ObjectResult(result.Value) { StatusCode = result.Replayed ? 200 : 201 }
            : Failure(controller, result.Failure.Value, result.Code, subject);

    public static IActionResult Answer<T>(ControllerBase controller, MasterDataResult<T> result, string subject)
        where T : class =>
        result.Failure is null ? controller.Ok(result.Value) : Failure(controller, result.Failure.Value, result.Code, subject);

    public static ObjectResult Coded(ControllerBase controller, int status, string title, string code)
    {
        var problem = new ProblemDetails { Status = status, Title = title, Instance = controller.HttpContext.Request.Path };
        problem.Extensions["code"] = code;
        return new ObjectResult(problem) { StatusCode = status };
    }

    private static ObjectResult Failure(ControllerBase controller, MasterDataFailure failure, string? code, string subject) =>
        failure switch
        {
            MasterDataFailure.Forbidden => Coded(controller, 403, "No tiene permiso para gestionar estos datos maestros.",
                code ?? "forbidden"),
            MasterDataFailure.NotFound => Coded(controller, 404, $"{subject} ya no existe o no está en su alcance.",
                code ?? "not_found"),
            MasterDataFailure.Invalid => Coded(controller, 400, "Los datos no son válidos.", code ?? "invalid_master_data"),
            _ => Coded(controller, 409, $"{subject} cambió o no admite este cambio. Vuelva a cargar los datos.",
                code ?? "version_conflict"),
        };
}
