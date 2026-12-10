using Elevant.Application.Operations;

namespace Elevant.Application.Abstractions.Operations;

public enum PositionCoverageFailure { Forbidden, NotFound, Invalid, Conflict, Rejected }

public sealed record CoverageTerminalData(Guid TerminalId, string Code, string Name, int MaxStandsPerAgent,
    bool RequiresBridgeQualification);

public sealed record CoverageStandRefData(Guid StandId, string Code);

/// <param name="MaxAircraftSize">Narrowbody or Widebody; null admits any size.</param>
/// <param name="CoveredBy">Names of the agents covering the stand on the board's date.</param>
/// <param name="Version">Rowversion in base64 (the one master data shows): the expected version of its next change.</param>
public sealed record CoverageStandData(Guid StandId, string Code, Guid? TerminalId, bool IsActive, bool HasBoardingBridge,
    bool IsRemote, string? MaxAircraftSize, IReadOnlyList<string> CoveredBy, string Version)
{
    /// <summary>
    /// The open coverages behind <see cref="CoveredBy"/>, by start: who covers the stand, for which window, and when and
    /// by whom OCC assigned it (G1).
    /// </summary>
    public IReadOnlyList<CoverageStandAssignmentData> Coverages { get; init; } = [];

    /// <summary>
    /// The permits the stand requires (ADR-0045, the rule of <see cref="RequiredPermitRules"/>), by code; empty when it
    /// requires none. Only a read that asks for the eligibility fills it (<see cref="CoverageReadOptions"/>); null
    /// otherwise.
    /// </summary>
    public IReadOnlyList<RequiredPermitFact>? RequiredPermits { get; init; }
}

/// <summary>One coverage of a stand: the agent, the window it covers, and when and by whom OCC assigned it (G1).</summary>
public sealed record CoverageStandAssignmentData(string AgentName, DateTimeOffset StartsAt, DateTimeOffset EndsAt,
    DateTimeOffset AssignedAt, string AssignedByName, bool IsReinforcement);

public sealed record StandConstraintData(Guid Id, Guid StandId, string StandCode, Guid AffectedStandId,
    string AffectedStandCode, string Kind);

/// <summary>An agent with a shift on the board's date, with the facts the rules use.</summary>
public sealed record CoverageAgentData(Guid AgentId, string Name, string EmployeeNumber, Guid TerminalId, string TerminalCode,
    DateTimeOffset ShiftStartsAt, DateTimeOffset ShiftEndsAt, bool IsJunior, bool HasAirportPermit, bool HasDriverLicense,
    bool HasBridgeQualification, bool IsAbsent)
{
    /// <summary>
    /// What the screen needs to judge a window before sending it (10-dic); only a read that asks for the eligibility
    /// fills it (<see cref="CoverageReadOptions"/>), null otherwise.
    /// </summary>
    public CoverageAgentEligibilityData? Eligibility { get; init; }
}

/// <summary>
/// The latest cycle of one permit type an agent holds (ADR-0045), current or not: valid from <paramref name="ValidFrom"/>
/// to <paramref name="ValidUntil"/>, both included, in the station's calendar.
/// </summary>
public sealed record CoverageAgentPermitData(string Code, string Name, DateOnly ValidFrom, DateOnly ValidUntil);

/// <summary>
/// What the coverage rules ask of an agent beyond the board's date (10-dic): a coverage needs its documents current from
/// its date to the local day it ends (3-N05) and a scope in its terminal on its date.
/// </summary>
/// <param name="Permits">The latest cycle of each permit type, system or custom, by code: what a stand may require.</param>
/// <param name="AirportPermitValidUntil">The expiry of the latest airport permit; null without one.</param>
/// <param name="DriverLicenseValidUntil">The expiry of the latest ramp driving licence; null without one.</param>
/// <param name="BridgeQualificationValidUntil">The expiry of the latest boarding-bridge qualification; null without one.</param>
/// <param name="TerminalIds">The active terminals of the station the agent has a scope in on the board's date, by code.</param>
public sealed record CoverageAgentEligibilityData(IReadOnlyList<CoverageAgentPermitData> Permits,
    DateOnly? AirportPermitValidUntil, DateOnly? DriverLicenseValidUntil, DateOnly? BridgeQualificationValidUntil,
    IReadOnlyList<Guid> TerminalIds);

/// <summary>Why an active ramp agent of the station is not among the board's agents (10-dic).</summary>
public static class CoverageUnavailableReasons
{
    /// <summary>No shift on the board's date.</summary>
    public const string NoShift = "no_shift";

    /// <summary>An approved day off or restriction on the board's date (it takes no shift).</summary>
    public const string Absent = "absent";

    /// <summary>No shift on the date, but a night shift of the day before at the station runs into it.</summary>
    public const string PreviousDayShift = "previous_day_shift";

    /// <summary>The shift of the date is at another station.</summary>
    public const string OtherStation = "other_station";

    /// <summary>The shift of the date is at a terminal of the station that is no longer active.</summary>
    public const string TerminalInactive = "terminal_inactive";
}

/// <summary>
/// An active ramp agent of the station (a scope in it on the date, or a shift there that day) whom the board does not list
/// among its agents, with the reason (<see cref="CoverageUnavailableReasons"/>) and the shift that explains it, when there
/// is one: its window, its terminal and, at another station, that station.
/// </summary>
public sealed record CoverageUnavailableAgentData(Guid AgentId, string Name, string EmployeeNumber, string Reason,
    DateTimeOffset? ShiftStartsAt = null, DateTimeOffset? ShiftEndsAt = null, string? StationCode = null,
    string? TerminalCode = null);

/// <summary>What a board read adds to the plain board.</summary>
/// <param name="IncludeReleased">The coverages of the date OCC released (G1).</param>
/// <param name="IncludeEligibility">
/// What the screen needs to explain each choice before sending (10-dic): the permits each stand requires, each agent's
/// permits, document expiries and terminal scopes, and the agents of the station the board does not list, with why.
/// </param>
public sealed record CoverageReadOptions(bool IncludeReleased = false, bool IncludeEligibility = false);

public sealed record CoverageData(Guid Id, Guid AgentId, string AgentName, Guid TerminalId, string TerminalCode,
    IReadOnlyList<CoverageStandRefData> Stands, DateTimeOffset StartsAt, DateTimeOffset EndsAt, Guid? MentorAgentId,
    string? MentorName, string? VehicleCode, bool IsReinforcement)
{
    /// <summary>When OCC assigned the coverage: its creation (G1).</summary>
    public DateTimeOffset AssignedAt { get; init; }

    /// <summary>The visible name of the account that assigned it («OCC» when unknown).</summary>
    public string AssignedByName { get; init; } = "";

    /// <summary>When OCC released it; null while it is open.</summary>
    public DateTimeOffset? ReleasedAt { get; init; }

    /// <summary>The visible name of the account that released it; null while it is open.</summary>
    public string? ReleasedByName { get; init; }
}

public sealed record CoverageBoardData(Guid StationId, string StationCode, DateOnly Date,
    IReadOnlyList<CoverageTerminalData> Terminals, IReadOnlyList<CoverageStandData> Stands,
    IReadOnlyList<StandConstraintData> Constraints, IReadOnlyList<CoverageAgentData> Agents,
    IReadOnlyList<CoverageData> Coverages, bool CanAssign, bool CanConfigure)
{
    /// <summary>
    /// The coverages of the date OCC released, the latest release first; only a read that asks for them fills it (G1).
    /// </summary>
    public IReadOnlyList<CoverageData> ReleasedCoverages { get; init; } = [];

    /// <summary>
    /// The active ramp agents of the station the board does not list, by name, each with why (10-dic); only a read that
    /// asks for the eligibility fills it (<see cref="CoverageReadOptions"/>), null otherwise.
    /// </summary>
    public IReadOnlyList<CoverageUnavailableAgentData>? UnavailableAgents { get; init; }
}

/// <param name="StartsAt">Null takes the start of the agent's shift that day.</param>
public sealed record CreateCoverageInput(Guid AgentId, Guid TerminalId, IReadOnlyList<Guid> StandIds, DateOnly Date,
    DateTimeOffset? StartsAt, DateTimeOffset? EndsAt, Guid? MentorAgentId, string? VehicleCode, bool IsReinforcement);

/// <summary>
/// The attributes of a stand. <paramref name="ExpectedVersion"/> is the stand's version the caller saw: optional while
/// older screens exist (expand), required with an Idempotency-Key.
/// </summary>
public sealed record StandAttributesInput(bool HasBoardingBridge, bool IsRemote, string? MaxAircraftSize, bool IsActive,
    string? ExpectedVersion = null);

public sealed record TerminalRulesInput(int? MaxStandsPerAgent, bool RequiresBridgeQualification);

public sealed record StandConstraintInput(Guid StandId, Guid AffectedStandId, string Kind);

/// <param name="Reasons">Broken rules (codes) when <see cref="Failure"/> is Rejected.</param>
/// <param name="Code">
/// Stable Problem Details code of the failure, when it has one (2-A: <c>stand_in_use</c>, <c>terminal_inactive</c>,
/// <c>version_conflict</c>, <c>idempotency_conflict</c>, <c>expected_version_required</c>).
/// </param>
public sealed record CoverageResult(CoverageBoardData? Board, PositionCoverageFailure? Failure, IReadOnlyList<string> Reasons,
    string? Code = null)
{
    /// <summary>The names of the permits the stands require that the agent lacks (<c>required_permit_missing</c>, ADR-0045).</summary>
    public IReadOnlyList<string> MissingPermits { get; init; } = [];

    public static CoverageResult Fail(PositionCoverageFailure failure, IReadOnlyList<string>? reasons = null,
        string? code = null) =>
        new(null, failure, reasons ?? [], code);
}

/// <summary>A stand coverage of the signed-in ramp agent («Mis posiciones de hoy»).</summary>
public sealed record OwnCoverageData(Guid Id, string StationCode, string TerminalCode, IReadOnlyList<string> Stands,
    DateTimeOffset StartsAt, DateTimeOffset EndsAt, string? MentorName, string? VehicleCode, bool IsReinforcement);

/// <summary>
/// OCC's release of an operation's agent (3-J): the assignment OCC saw (<paramref name="ExpectedAssignmentId"/>) and the
/// intent's Idempotency-Key. Both are optional while older clients exist (expand); a key needs the assignment.
/// </summary>
public sealed record ReleaseOperationAgentInput(Guid? ExpectedAssignmentId = null, Guid? IdempotencyKey = null);

/// <summary>Outcome of a command on an operation's agent; <paramref name="Code"/> names the rule a failure broke.</summary>
public sealed record OperationAgentCommandResult(PositionCoverageFailure? Failure, string? Code = null)
{
    // Both arguments: «new(null)» would bind to the record's copy constructor.
    public static readonly OperationAgentCommandResult Done = new(null, null);

    public static OperationAgentCommandResult Fail(PositionCoverageFailure failure, string code) => new(failure, code);
}

/// <summary>
/// «Relevar agente» (3-F): who works the operation now and the agents of the station that may take what is left of it,
/// evaluated with OCC's assignment rules over the remaining window (the current agent is not listed).
/// </summary>
public sealed record OccHandoverOptionsData(Guid TurnaroundId, Guid OperationId, string OperationStatus,
    Guid CurrentAssignmentId, Guid CurrentAgentId, string CurrentAgentName, DateTimeOffset RemainingFrom,
    DateTimeOffset RemainingUntil, IReadOnlyList<OccAgentOptionData> Agents);

/// <summary>The agent who takes the operation, the assignment OCC saw and the reason (5 to 500 characters).</summary>
public sealed record HandOverOperationInput(Guid AgentId, Guid ExpectedAssignmentId, string? Reason);

/// <summary>The new assignment of a handed-over operation; <paramref name="Replayed"/> when the key repeated it.</summary>
public sealed record OccOperationHandoverData(Guid TurnaroundId, Guid AssignmentId, Guid AgentId, Guid PreviousAgentId,
    bool Replayed);

public sealed record OccHandoverResult<T>(T? Value, PositionCoverageFailure? Failure, string? Code = null) where T : class
{
    public static OccHandoverResult<T> Success(T value) => new(value, null);

    public static OccHandoverResult<T> Fail(PositionCoverageFailure failure, string code) => new(null, failure, code);
}

/// <summary>
/// Position coverage per shift (ADR-0030): OCC hands each agent the stands they cover during a
/// window of their shift, under Pillier's rules, and configures the stands and their combinations.
/// </summary>
public interface IPositionCoverageStore
{
    /// <summary>
    /// The board of a station and date. With <paramref name="includeReleased"/> it also lists the coverages of the date
    /// OCC released (<see cref="CoverageBoardData.ReleasedCoverages"/>, G1).
    /// </summary>
    Task<CoverageResult> ReadAsync(Guid actorId, Guid stationId, DateOnly date, bool includeReleased = false,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// The board of <see cref="ReadAsync(Guid, Guid, DateOnly, bool, CancellationToken)"/>. With
    /// <see cref="CoverageReadOptions.IncludeEligibility"/> it also says what the screen needs to explain each choice
    /// before sending (10-dic): the permits each stand requires, each agent's permits, expiries and terminal scopes, and
    /// the agents of the station it does not list with why. A store that does not know them answers the plain board.
    /// </summary>
    Task<CoverageResult> ReadAsync(Guid actorId, Guid stationId, DateOnly date, CoverageReadOptions options,
        CancellationToken cancellationToken = default) =>
        ReadAsync(actorId, stationId, date, options?.IncludeReleased == true, cancellationToken);

    /// <summary>
    /// Creates a coverage (ADR-0030). With an Idempotency-Key (optional while older clients exist, 3-J) the same key and
    /// body answer the board again instead of a second coverage; the key with another body is
    /// <c>idempotency_conflict</c>.
    /// </summary>
    Task<CoverageResult> CreateAsync(Guid actorId, Guid stationId, CreateCoverageInput input, Guid? idempotencyKey,
        CancellationToken cancellationToken = default);

    /// <summary>Releases a coverage; releasing twice answers the board. The key works as in <see cref="CreateAsync"/>.</summary>
    Task<CoverageResult> ReleaseAsync(Guid actorId, Guid coverageId, DateOnly date, Guid? idempotencyKey,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// The bridge, remote, size and active flags of a stand. A stand in use is not deactivated (<c>stand_in_use</c>)
    /// and one of an inactive terminal is not reactivated (<c>terminal_inactive</c>), as in master data (2-A). The
    /// Idempotency-Key is optional while older screens exist (expand): with it the expected version is required and
    /// a retry replays the first result; a stale version is <c>version_conflict</c>.
    /// </summary>
    Task<CoverageResult> UpdateStandAsync(Guid actorId, Guid standId, StandAttributesInput input, DateOnly date,
        Guid? idempotencyKey = null, CancellationToken cancellationToken = default);

    Task<CoverageResult> UpdateTerminalAsync(Guid actorId, Guid terminalId, TerminalRulesInput input, DateOnly date,
        CancellationToken cancellationToken = default);

    Task<CoverageResult> AddConstraintAsync(Guid actorId, StandConstraintInput input, DateOnly date,
        CancellationToken cancellationToken = default);

    Task<CoverageResult> RemoveConstraintAsync(Guid actorId, Guid constraintId, DateOnly date,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// OCC releases the agent of an operation that has not started, so it can assign another; the
    /// operation returns to Planned and the agent is told (<c>assignment_released</c>). 3-J: another agent than the one
    /// OCC saw is <c>assignment_changed</c>; a started operation is <c>operation_started</c> (it is handed over instead);
    /// the same key replays the release.
    /// </summary>
    Task<OperationAgentCommandResult> ReleaseOperationAgentAsync(Guid actorId, Guid turnaroundId,
        ReleaseOperationAgentInput input, CancellationToken cancellationToken = default);

    /// <summary>
    /// 3-F: the agents who may take an operation in progress or returned for correction from its agent
    /// (<c>handover_not_allowed</c> in any other status).
    /// </summary>
    Task<OccHandoverResult<OccHandoverOptionsData>> ReadHandoverOptionsAsync(Guid actorId, Guid turnaroundId,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// 3-F: OCC hands an operation in progress or returned to another eligible agent with a reason. The Idempotency-Key is
    /// required; the operation keeps its status and its evidence (each row keeps its author); both agents are told.
    /// </summary>
    Task<OccHandoverResult<OccOperationHandoverData>> HandOverOperationAsync(Guid actorId, Guid turnaroundId,
        HandOverOperationInput input, Guid? idempotencyKey, CancellationToken cancellationToken = default);

    /// <summary>Today's coverages of the signed-in ramp agent; null when the account is not one.</summary>
    Task<IReadOnlyList<OwnCoverageData>?> ReadOwnAsync(Guid accountId, CancellationToken cancellationToken = default);
}
