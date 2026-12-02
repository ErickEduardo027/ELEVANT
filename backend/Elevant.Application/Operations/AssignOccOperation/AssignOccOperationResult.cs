namespace Elevant.Application.Operations.AssignOccOperation;

/// <summary>
/// The outcome of OCC's assignment; a refusal with <paramref name="Code"/> (<c>agent_not_eligible</c>, CN-62) carries the
/// agent's <see cref="Reasons"/> and <see cref="MissingPermits"/> as GET options gives them.
/// </summary>
public sealed record AssignOccOperationResult(
    OccAssignmentData? Assignment,
    OccPlanningFailure? Failure,
    string? Code = null)
{
    /// <summary>Why the agent is not eligible, in the order of <see cref="OccAgentEligibilityPolicy"/>.</summary>
    public IReadOnlyList<string> Reasons { get; init; } = [];

    /// <summary>The names of the permits the flight's stand requires that the agent lacks (ADR-0045).</summary>
    public IReadOnlyList<string> MissingPermits { get; init; } = [];

    public bool IsSuccess => Assignment is not null && Failure is null;

    public static AssignOccOperationResult Success(OccAssignmentData assignment) =>
        new(assignment, null);

    public static AssignOccOperationResult Failed(OccPlanningFailure failure, string? code = null) =>
        new(null, failure, code);
}
