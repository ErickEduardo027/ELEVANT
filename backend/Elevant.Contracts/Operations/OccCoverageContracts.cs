using System.Text.Json.Serialization;

namespace Elevant.Contracts.Operations;

public sealed record OccCoverageTerminalResponse(Guid TerminalId, string Code, string Name, int MaxStandsPerAgent,
    bool RequiresBridgeQualification);

/// <summary>
/// One open coverage of a stand (G1): the agent, the window it covers («Cubre») and when and by whom OCC assigned it
/// («Asignada»).
/// </summary>
public sealed record OccCoverageStandAssignmentResponse(string AgentName, DateTimeOffset StartsAt, DateTimeOffset EndsAt,
    DateTimeOffset AssignedAt, string AssignedByName, bool IsReinforcement);

/// <summary>A permit a stand requires (ADR-0045): its type code and the name the screens show («Le falta: …»).</summary>
public sealed record OccCoverageRequiredPermitResponse(string Code, string Name);

/// <summary>
/// A stand of the board. <paramref name="Version"/> is its rowversion in base64, the same one «Datos maestros» shows:
/// the expected version of the next change of its attributes (2-A). <paramref name="Coverages"/> are the open coverages
/// behind <paramref name="CoveredBy"/>, by start (G1): the key is written only to a read with
/// <c>includeAssignment=true</c> (or <c>includeReleased=true</c>), empty when nobody covers the stand, so a client
/// deployed before it keeps validating the board (expand). <paramref name="RequiredPermits"/> are the permits the stand
/// requires (ADR-0045), by code: the key is written only to a read with <c>includeEligibility=true</c> (10-dic), empty
/// when the stand requires none.
/// </summary>
public sealed record OccCoverageStandResponse(Guid StandId, string Code, Guid? TerminalId, bool IsActive, bool HasBoardingBridge,
    bool IsRemote, string? MaxAircraftSize, IReadOnlyList<string> CoveredBy, string Version,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<OccCoverageStandAssignmentResponse>? Coverages = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<OccCoverageRequiredPermitResponse>? RequiredPermits = null);

public sealed record OccStandConstraintResponse(Guid Id, Guid StandId, string StandCode, Guid AffectedStandId,
    string AffectedStandCode, string Kind);

/// <summary>
/// The latest cycle of one permit type an agent holds (ADR-0045), current or not: valid from <paramref name="ValidFrom"/>
/// to <paramref name="ValidUntil"/>, both included, in the station's calendar.
/// </summary>
public sealed record OccCoverageAgentPermitResponse(string Code, string Name, DateOnly ValidFrom, DateOnly ValidUntil);

/// <summary>
/// An agent with a shift on the board's date; the has-flags say what is current on that date. 10-dic: a read with
/// <c>includeEligibility=true</c> also writes what a coverage asks beyond it, so the screen judges a window before sending
/// it: <paramref name="Permits"/> (the latest cycle of each permit type, by code), the expiries of the airport permit, the
/// ramp driving licence and the boarding-bridge qualification (each written only when the agent has one) and
/// <paramref name="TerminalIds"/>, the active terminals of the station the agent has a scope in on the date. Without it
/// the keys are not written (expand).
/// </summary>
public sealed record OccCoverageAgentResponse(Guid AgentId, string Name, string EmployeeNumber, Guid TerminalId,
    string TerminalCode, DateTimeOffset ShiftStartsAt, DateTimeOffset ShiftEndsAt, bool IsJunior, bool HasAirportPermit,
    bool HasDriverLicense, bool HasBridgeQualification, bool IsAbsent,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<OccCoverageAgentPermitResponse>? Permits = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateOnly? AirportPermitValidUntil = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateOnly? DriverLicenseValidUntil = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateOnly? BridgeQualificationValidUntil = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<Guid>? TerminalIds = null);

/// <summary>
/// An active ramp agent of the station (a scope in it on the date, or a shift there that day) whom the board does not list
/// among its agents (10-dic). <paramref name="Reason"/>: <c>no_shift</c>, <c>absent</c> (an approved day off or
/// restriction), <c>previous_day_shift</c> (a night shift of the day before runs into the date; it is covered on that
/// day), <c>other_station</c> or <c>terminal_inactive</c>. The shift that explains it, when there is one: its window, its
/// terminal and, at another station, that station.
/// </summary>
public sealed record OccCoverageUnavailableAgentResponse(Guid AgentId, string Name, string EmployeeNumber, string Reason,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTimeOffset? ShiftStartsAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTimeOffset? ShiftEndsAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? StationCode = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? TerminalCode = null);

public sealed record OccCoverageStandRefResponse(Guid StandId, string Code);

/// <summary>
/// A coverage of the board. G1: <paramref name="AssignedAt"/>, when OCC assigned it, and <paramref name="AssignedByName"/>,
/// the visible name of the account that did, are written only to a read with <c>includeAssignment=true</c> or
/// <c>includeReleased=true</c> (expand); <paramref name="ReleasedAt"/> and <paramref name="ReleasedByName"/> only in
/// <c>releasedCoverages</c>.
/// </summary>
public sealed record OccCoverageResponse(Guid Id, Guid AgentId, string AgentName, Guid TerminalId, string TerminalCode,
    IReadOnlyList<OccCoverageStandRefResponse> Stands, DateTimeOffset StartsAt, DateTimeOffset EndsAt, Guid? MentorAgentId,
    string? MentorName, string? VehicleCode, bool IsReinforcement,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTimeOffset? AssignedAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? AssignedByName = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTimeOffset? ReleasedAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ReleasedByName = null);

/// <summary>
/// Position coverage per shift of one station and date (ADR-0030). <paramref name="ReleasedCoverages"/> are the coverages
/// of the date OCC released, the latest release first (G1): the key is written only to a read with
/// <c>includeReleased=true</c>; a command's board never has it. <paramref name="UnavailableAgents"/> are the active ramp
/// agents of the station the board does not list, by name, each with why (10-dic): the key is written only to a read with
/// <c>includeEligibility=true</c>; a command's board never has it.
/// </summary>
public sealed record OccCoverageBoardResponse(Guid StationId, string StationCode, DateOnly Date,
    IReadOnlyList<OccCoverageTerminalResponse> Terminals, IReadOnlyList<OccCoverageStandResponse> Stands,
    IReadOnlyList<OccStandConstraintResponse> Constraints, IReadOnlyList<OccCoverageAgentResponse> Agents,
    IReadOnlyList<OccCoverageResponse> Coverages, bool CanAssign, bool CanConfigure,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<OccCoverageResponse>? ReleasedCoverages = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<OccCoverageUnavailableAgentResponse>? UnavailableAgents = null);

/// <summary>Both times null take the agent's shift that day.</summary>
public sealed record CreateOccCoverageRequest(Guid StationId, DateOnly Date, Guid AgentId, Guid TerminalId,
    IReadOnlyList<Guid> StandIds, DateTimeOffset? StartsAt, DateTimeOffset? EndsAt, Guid? MentorAgentId, string? VehicleCode,
    bool IsReinforcement);

/// <param name="MaxAircraftSize">Narrowbody, Widebody or null for any size.</param>
/// <param name="ExpectedVersion">
/// The stand's version on the board; a stale one is <c>version_conflict</c>. Optional while older screens exist
/// (expand); required with an Idempotency-Key.
/// </param>
public sealed record UpdateOccStandAttributesRequest(DateOnly Date, bool HasBoardingBridge, bool IsRemote,
    string? MaxAircraftSize, bool IsActive, string? ExpectedVersion = null);

/// <param name="MaxStandsPerAgent">1 to 6; null uses the default of 3.</param>
public sealed record UpdateOccTerminalRulesRequest(DateOnly Date, int? MaxStandsPerAgent, bool RequiresBridgeQualification);

/// <param name="Kind">Cancels or NarrowbodyOnly.</param>
public sealed record AddOccStandConstraintRequest(DateOnly Date, Guid StandId, Guid AffectedStandId, string Kind);

/// <summary>A coverage of the signed-in ramp agent («Mis posiciones de hoy»).</summary>
/// <param name="Partner">The mentor of a trainee, or the trainee a mentor accompanies.</param>
public sealed record RampOwnCoverageResponse(Guid Id, string StationCode, string TerminalCode, IReadOnlyList<string> Stands,
    DateTimeOffset StartsAt, DateTimeOffset EndsAt, string? Partner, string? VehicleCode, bool IsReinforcement);

public sealed record RampOwnCoverageListResponse(IReadOnlyList<RampOwnCoverageResponse> Coverages);

/// <summary>
/// «Relevar agente» (3-F): the agent who works the operation now and the agents of the station evaluated with OCC's
/// assignment rules for what is left of it (from <c>remainingFrom</c> to <c>remainingUntil</c>).
/// </summary>
public sealed record OccHandoverOptionsResponse(Guid TurnaroundId, Guid OperationId, string OperationStatus,
    Guid CurrentAssignmentId, Guid CurrentAgentId, string CurrentAgentName, DateTimeOffset RemainingFrom,
    DateTimeOffset RemainingUntil, IReadOnlyList<OccAgentOptionResponse> Agents);

/// <summary>
/// Hands an operation in progress or returned to <c>agentId</c> (3-F). <c>expectedAssignmentId</c> is the assignment OCC
/// saw (another one is <c>assignment_changed</c>); the reason has 5 to 500 characters. Sent with an Idempotency-Key.
/// </summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record HandOverOccOperationRequest(Guid AgentId, Guid ExpectedAssignmentId, string? Reason);

/// <summary>The handed-over operation's new assignment; <c>replayed</c> when the same key repeated the command.</summary>
public sealed record OccOperationHandoverResponse(Guid TurnaroundId, Guid AssignmentId, Guid AgentId, Guid PreviousAgentId,
    bool Replayed);
