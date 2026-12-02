namespace Elevant.Application.Operations;

public sealed record OccAssignmentWriteRequest(
    Guid ActorAccountId,
    IReadOnlyCollection<Guid> AllowedStationIds,
    Guid TurnaroundId,
    Guid AgentId,
    byte[] ExpectedContextVersion,
    Guid CorrelationId,
    string? RequestId);

public sealed record OccAssignmentData(
    Guid TurnaroundId,
    OccGroundOperationData Operation,
    OccAssignedAgentData Assignment,
    IReadOnlyList<OccOperationServiceData> Services,
    string ConcurrencyToken);

public enum OccAssignmentWriteFailure
{
    NotFound,
    Conflict,
    PreconditionFailed,
}

/// <summary>
/// The outcome of OCC's assignment. <paramref name="Code"/> names a refusal the screens explain: only
/// <see cref="AgentNotEligibleCode"/> (CN-62), whose <see cref="Reasons"/> and <see cref="MissingPermits"/> are the ones
/// GET options gives for that agent; every other conflict keeps no code.
/// </summary>
public sealed record OccAssignmentWriteResult(
    OccAssignmentData? Assignment,
    OccAssignmentWriteFailure? Failure,
    Guid? CommitReceiptId,
    string? Code = null)
{
    /// <summary>The agent is not eligible for the flight when OCC assigns them (CN-62).</summary>
    public const string AgentNotEligibleCode = "agent_not_eligible";

    /// <summary>Why the agent is not eligible, in the order of <see cref="OccAgentEligibilityPolicy"/>.</summary>
    public IReadOnlyList<string> Reasons { get; init; } = [];

    /// <summary>The names of the permits the flight's stand requires that the agent lacks (ADR-0045).</summary>
    public IReadOnlyList<string> MissingPermits { get; init; } = [];

    public bool IsSuccess => Assignment is not null && Failure is null;

    public static OccAssignmentWriteResult Success(
        OccAssignmentData assignment,
        Guid commitReceiptId) =>
        new(assignment, null, commitReceiptId);

    public static OccAssignmentWriteResult Failed(OccAssignmentWriteFailure failure) =>
        new(null, failure, null);

    /// <summary>
    /// CN-62: a conflict with <see cref="AgentNotEligibleCode"/>, the reasons of the policy in its order and the names of
    /// the missing permits; an agent who is no longer a candidate of the station has none.
    /// </summary>
    public static OccAssignmentWriteResult NotEligible(
        IReadOnlyList<string>? reasons = null,
        IReadOnlyList<string>? missingPermits = null) =>
        new(null, OccAssignmentWriteFailure.Conflict, null, AgentNotEligibleCode)
        {
            Reasons = reasons ?? [],
            MissingPermits = missingPermits ?? [],
        };
}
