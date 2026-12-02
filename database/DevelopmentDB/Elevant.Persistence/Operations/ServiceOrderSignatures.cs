using Elevant.Application.Operations;
using Elevant.Domain.Entities.Operations;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Persistence;
using Elevant.Persistence.Identity;
using Microsoft.EntityFrameworkCore;

namespace Elevant.Persistence.Operations;

/// <summary>
/// Whether the operation's current Service Order is the one the airline and AVIAM signed (3-N02, ADR-0032):
/// <see cref="ServiceOrderStates.FullySigned"/> when a version with the current content carries every required signature,
/// <see cref="ServiceOrderStates.Corrected"/> when OCC adjusted a signed order after the signature (the current version
/// names, through <see cref="OperationDocumentVersion.CorrectsVersionId"/>, a fully signed one),
/// <see cref="ServiceOrderStates.Stale"/> when it was signed but its content changed since, and
/// <see cref="ServiceOrderStates.NeverSigned"/> when it was never fully signed. OCC approves only a signed or corrected
/// order, and every OCC adjustment of a signed order is recorded here as a corrected version with its reason.
/// </summary>
internal static class ServiceOrderSignatures
{
    /// <summary>The state of the current Service Order and the versions it stands on.</summary>
    /// <param name="State">One of <see cref="ServiceOrderStates"/>.</param>
    /// <param name="Content">The current content, as assembled now.</param>
    /// <param name="ContentSha256">The SHA-256 of its canonical JSON.</param>
    /// <param name="CurrentVersionId">The stored version with the current content, when there is one.</param>
    /// <param name="SignedVersionId">The fully signed version the current one is (Signed) or corrects (Corrected).</param>
    internal sealed record Evaluation(string State, OperationDocumentContent? Content, string? ContentSha256,
        long? CurrentVersionId, long? SignedVersionId)
    {
        public bool CanBeApproved => State is ServiceOrderStates.FullySigned or ServiceOrderStates.Corrected;
    }

    /// <summary>A correction OCC made after the signature, as the forms print it.</summary>
    internal sealed record Correction(string Reason, DateTimeOffset CorrectedAt, string CorrectedBy);

    private sealed record VersionRow(long Id, string ContentSha256, long? CorrectsVersionId);

    /// <remarks>
    /// CN-27: the current content stands on a stored version when it attests the same operational facts
    /// (<see cref="SignedDocumentVersions"/>), so renaming the station, the airline or a service keeps the signature;
    /// <see cref="Evaluation.Content"/> and <see cref="Evaluation.ContentSha256"/> are then that version's stored
    /// content and hash (what was signed), and the assembled content only when no version matches.
    /// </remarks>
    public static async Task<Evaluation> EvaluateAsync(ElevantDbContext context, long operationId,
        TimeProvider? timeProvider, CancellationToken cancellationToken)
    {
        var assembled = await new OperationDocumentAssembler(context, timeProvider).AssembleAsync(operationId,
            cancellationToken);
        var content = assembled?.Documents.SingleOrDefault(item => item.Kind == OperationDocumentKind.ServiceOrder);
        if (content is null) return new Evaluation(ServiceOrderStates.NeverSigned, null, null, null, null);
        var sha = OperationDocumentRules.Sha256Of(OperationDocumentRules.CanonicalJson(content));
        var stored = await SignedDocumentVersions.ReadAsync(context, operationId, OperationDocumentKind.ServiceOrder,
            cancellationToken);
        var versions = stored.Select(item => new VersionRow(item.Id, item.ContentSha256, item.CorrectsVersionId)).ToArray();
        var roles = await RolesAsync(context, versions, cancellationToken);
        var signed = FullySigned(roles);
        var sameFacts = SignedDocumentVersions.SameFacts(content, sha, stored);
        if (sameFacts.FirstOrDefault(item => signed.Contains(item.Id)) is { } fullySigned)
            return StoredEvaluation(ServiceOrderStates.FullySigned, fullySigned, fullySigned.Id);
        foreach (var candidate in sameFacts)
            if (SignedAncestor(versions.Single(item => item.Id == candidate.Id), versions, signed) is long ancestor)
                return StoredEvaluation(ServiceOrderStates.Corrected, candidate, ancestor);
        var state = signed.Count > 0 ? ServiceOrderStates.Stale : ServiceOrderStates.NeverSigned;
        return SignedDocumentVersions.Presented(sameFacts, OperationDocumentKind.ServiceOrder,
                id => roles.GetValueOrDefault(id) ?? []) is { } presented
            ? StoredEvaluation(state, presented, null)
            : new Evaluation(state, content, sha, null, null);
    }

    /// <summary>
    /// CN-76: the Service Order as OCC approved it. Once the operation is approved nothing signs or corrects its order
    /// again, yet the content assembled now still reads live data: a runway time that the feed or the demo flight
    /// stamps on a flight leg after the approval (an order signed before the push-back prints the departure from the
    /// leg) makes it differ from what was signed, and the readers then showed the approved order «sin firmas». For an
    /// approved operation whose current content no longer stands on a signed version, this answers the version the
    /// approval stood on: among the versions stored by the time of the current approval that could be approved
    /// (signed, or OCC's correction of a signed one), the newest that attests the same facts as the live content apart
    /// from the flight legs' arrival and departure times (<see cref="WithoutLegTimes"/>). Nothing records which version
    /// an approval used; matching the live facts is what tells it apart from a newer signed or corrected version that
    /// OCC or the ramp undid before the approval. When none matches (something else changed) it is
    /// <see cref="EvaluateAsync"/>. Only readers use it: approving, reopening and correcting keep judging the live
    /// content.
    /// </summary>
    public static async Task<Evaluation> EvaluateAsApprovedAsync(ElevantDbContext context, long operationId,
        TimeProvider? timeProvider, CancellationToken cancellationToken)
    {
        var live = await EvaluateAsync(context, operationId, timeProvider, cancellationToken);
        if (live.CanBeApproved || live.Content is null ||
            !await context.GroundOperations.AsNoTracking().AnyAsync(item =>
                item.Id == operationId && item.CurrentStatus == GroundOperationStatus.Approved, cancellationToken))
            return live;
        var approvedAt = await (from decision in context.ReviewDecisions.AsNoTracking()
                                join submission in context.OperationSubmissions.AsNoTracking()
                                    on decision.OperationSubmissionId equals submission.Id
                                where submission.GroundOperationId == operationId &&
                                      decision.Outcome == ReviewOutcome.Approved
                                orderby decision.DecidedAt descending
                                select (DateTimeOffset?)decision.DecidedAt).FirstOrDefaultAsync(cancellationToken);
        if (approvedAt is null) return live;
        var existed = (await context.Set<OperationDocumentVersion>().AsNoTracking()
                .Where(item => item.GroundOperationId == operationId &&
                               item.Kind == OperationDocumentKind.ServiceOrder && item.CreatedAt <= approvedAt)
                .Select(item => item.Id).ToArrayAsync(cancellationToken))
            .ToHashSet();
        var stored = await SignedDocumentVersions.ReadAsync(context, operationId, OperationDocumentKind.ServiceOrder,
            cancellationToken);
        var versions = stored.Select(item => new VersionRow(item.Id, item.ContentSha256, item.CorrectsVersionId)).ToArray();
        var signed = FullySigned(await RolesAsync(context, versions, cancellationToken));
        var liveFacts = WithoutLegTimes(live.Content);
        foreach (var version in stored.Where(item => existed.Contains(item.Id)).OrderByDescending(item => item.Id))
        {
            if (!SameFactsBesidesLegTimes(version.ContentJson, liveFacts)) continue;
            if (signed.Contains(version.Id)) return StoredEvaluation(ServiceOrderStates.FullySigned, version, version.Id);
            if (SignedAncestor(versions.Single(item => item.Id == version.Id), versions, signed) is long ancestor)
                return StoredEvaluation(ServiceOrderStates.Corrected, version, ancestor);
        }
        return live;
    }

    /// <summary>
    /// The attested facts (<see cref="OperationDocumentSignedFacts"/>) without the flight legs' arrival and departure
    /// times, the only part of an approved order that the feed or the demo flight still change after the approval.
    /// </summary>
    private static string WithoutLegTimes(OperationDocumentContent content) =>
        OperationDocumentSignedFacts.Facts(content with
        {
            Flight = content.Flight with { ArrivalAt = null, DepartureAt = null },
        });

    private static bool SameFactsBesidesLegTimes(string storedJson, string liveFacts)
    {
        try
        {
            return string.Equals(WithoutLegTimes(OperationDocumentRules.Parse(storedJson)), liveFacts,
                StringComparison.Ordinal);
        }
        catch (System.Text.Json.JsonException)
        {
            return false;
        }
        catch (InvalidOperationException)
        {
            return false;
        }
    }

    private static Evaluation StoredEvaluation(string state, SignedDocumentVersions.Stored version, long? signedVersionId) =>
        new(state, OperationDocumentRules.Parse(version.ContentJson), version.ContentSha256, version.Id, signedVersionId);

    private static async Task<Dictionary<long, IReadOnlyCollection<OperationSignatureRole>>> RolesAsync(
        ElevantDbContext context, IReadOnlyCollection<VersionRow> versions, CancellationToken cancellationToken)
    {
        var ids = versions.Select(item => item.Id).ToArray();
        return (await context.Set<OperationDocumentSignature>().AsNoTracking()
                .Where(item => ids.Contains(item.OperationDocumentVersionId))
                .Select(item => new { item.OperationDocumentVersionId, item.Role })
                .ToArrayAsync(cancellationToken))
            .GroupBy(item => item.OperationDocumentVersionId)
            .ToDictionary(group => group.Key, group => (IReadOnlyCollection<OperationSignatureRole>)group
                .Select(item => item.Role).Distinct().ToArray());
    }

    private static HashSet<long> FullySigned(Dictionary<long, IReadOnlyCollection<OperationSignatureRole>> roles) =>
        roles.Where(pair => OperationDocumentRules.RolesFor(OperationDocumentKind.ServiceOrder)
                .All(role => pair.Value.Contains(role)))
            .Select(pair => pair.Key).ToHashSet();

    /// <summary>
    /// After an OCC adjustment (a charge added or removed, a service excluded from billing or included again) of a
    /// Service Order that was signed or already corrected (<paramref name="before"/>), stores the new content as a
    /// version that corrects the one OCC changed, with the reason, the account and the time. When the content already
    /// has its version (OCC went back to what was signed) nothing new is written. The caller's adjustment is saved
    /// first so the new content reads it.
    /// </summary>
    public static async Task RecordCorrectionAsync(ElevantDbContext context, long operationId, Evaluation before,
        string reason, long accountId, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (!before.CanBeApproved || before.CurrentVersionId is not long previous) return;
        await context.SaveChangesAsync(cancellationToken);
        var after = await EvaluateAsync(context, operationId, null, cancellationToken);
        if (after.Content is null || after.ContentSha256 is null || after.ContentSha256 == before.ContentSha256) return;
        var note = reason.Length <= 500 ? reason : reason[..500];
        var existing = await context.Set<OperationDocumentVersion>().SingleOrDefaultAsync(item =>
            item.GroundOperationId == operationId && item.Kind == OperationDocumentKind.ServiceOrder &&
            item.ContentSha256 == after.ContentSha256, cancellationToken);
        if (existing is null)
        {
            context.Add(new OperationDocumentVersion
            {
                PublicId = Guid.CreateVersion7(), GroundOperationId = operationId, Kind = OperationDocumentKind.ServiceOrder,
                DocumentNumber = after.Content.Number, ContentJson = OperationDocumentRules.CanonicalJson(after.Content),
                ContentSha256 = after.ContentSha256, CorrectsVersionId = previous, CorrectionReason = note,
                CorrectedByAccountId = accountId, CorrectedAt = now, CreatedAt = now, UpdatedAt = now,
            });
        }
        else if (!after.CanBeApproved && existing.CorrectsVersionId is null && existing.Id != previous)
        {
            // An earlier content nobody fully signed comes back with OCC's adjustment: the correction names it.
            existing.CorrectsVersionId = previous;
            existing.CorrectionReason = note;
            existing.CorrectedByAccountId = accountId;
            existing.CorrectedAt = now;
            existing.UpdatedAt = now;
        }
        await context.SaveChangesAsync(cancellationToken);
    }

    /// <summary>
    /// The corrections a version carries back to the signed one it stands on, oldest first: what the airline's copy
    /// and the PDF print as «Corregida por OCC después de la firma».
    /// </summary>
    public static async Task<IReadOnlyList<Correction>> CorrectionsAsync(ElevantDbContext context, long versionId,
        CancellationToken cancellationToken)
    {
        var corrections = new List<Correction>();
        var visited = new HashSet<long>();
        long? cursor = versionId;
        while (cursor is long id && visited.Add(id))
        {
            var row = await context.Set<OperationDocumentVersion>().AsNoTracking()
                .Where(version => version.Id == id)
                .Select(version => new { version.CorrectsVersionId, version.CorrectionReason, version.CorrectedAt,
                    version.CorrectedByAccountId })
                .SingleOrDefaultAsync(cancellationToken);
            if (row?.CorrectsVersionId is null) break;
            corrections.Add(new Correction(row.CorrectionReason ?? string.Empty, row.CorrectedAt!.Value,
                await AccountDisplayNames.OfAsync(context, row.CorrectedByAccountId, cancellationToken)));
            cursor = row.CorrectsVersionId;
        }
        corrections.Reverse();
        return corrections;
    }

    private static long? SignedAncestor(VersionRow current, IReadOnlyList<VersionRow> versions, HashSet<long> signed)
    {
        var visited = new HashSet<long> { current.Id };
        var cursor = current;
        while (cursor.CorrectsVersionId is long previous && visited.Add(previous))
        {
            cursor = versions.SingleOrDefault(item => item.Id == previous);
            if (cursor is null) return null;
            if (signed.Contains(cursor.Id)) return cursor.Id;
        }
        return null;
    }
}
