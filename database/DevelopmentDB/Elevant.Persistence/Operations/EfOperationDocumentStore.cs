using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Elevant.Application.Operations;
using Elevant.Domain.Entities.Audit;
using Elevant.Domain.Entities.Integration;
using Elevant.Domain.Entities.Operations;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Persistence;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Elevant.Persistence.Operations;

/// <summary>
/// AVIAM forms of an operation (ADR-0032): content assembled from the single operation record,
/// signatures drawn on the tablet against the exact content hash, and walk-around marks with photo.
/// Writes follow every mobile command: device-scoped idempotent receipts, a serializable
/// transaction, the assigned agent only, audit and the ramp change hints.
/// </summary>
internal sealed class EfOperationDocumentStore(ElevantDbContext context, TimeProvider timeProvider,
    IOperationalEvidenceStore evidence) : IOperationDocumentStore
{
    private const string SignCommand = "ramp.operation.document.sign.v1";
    private const string DamageCommand = "ramp.operation.damage_mark.record.v1";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public async Task<OperationDocumentsView?> ReadForAgentAsync(Guid accountId, IReadOnlyCollection<Guid> stations,
        Guid operationId, CancellationToken cancellationToken = default)
    {
        var authorization = new EfRampExecutionAuthorization(context, timeProvider);
        var actor = await authorization.ResolveActorAsync(accountId, stations, null, cancellationToken);
        if (!actor.IsSuccess) return null;
        var scope = await authorization.ResolveOperationAsync(actor.Access!, operationId, false, cancellationToken);
        return scope is null ? null : await ViewAsync(scope.Operation.Id, scope.Operation.PublicId, cancellationToken);
    }

    public Task<OperationDocumentWriteResult> SignAsync(OperationDocumentSignRequest request,
        CancellationToken cancellationToken = default) =>
        RunAsync(SignCommand, request.ActorAccountId, request.AllowedStationIds, request.OperationId, request.InstallationId,
            request.IdempotencyKey,
            Hash(new { command = SignCommand, operationId = request.OperationId, kind = request.Kind.ToString(),
                role = request.Role.ToString(), request.SignerName, request.SignerIdentification, request.DocumentSha256,
                strokes = OperationDocumentRules.StrokesJson(request.Strokes) }),
            async (scope, ct) =>
            {
                var operation = scope.Operation.Operation;
                if (!OperationDocumentRules.CanSign(operation.CurrentStatus, operation.ActualStartAt)) return false;
                var assembled = await new OperationDocumentAssembler(context, timeProvider).AssembleAsync(operation.Id, ct);
                var content = assembled?.Documents.SingleOrDefault(item => item.Kind == request.Kind);
                if (content is null) return false;
                var canonical = OperationDocumentRules.CanonicalJson(content);
                var fresh = OperationDocumentRules.Sha256Of(canonical);
                // CN-27: the content the reader sees is the stored version with the same operational facts, when there
                // is one (a renamed station or service keeps it), so its signatures stay on that version.
                var stored = await SignedDocumentVersions.ReadAsync(context, operation.Id, request.Kind, ct);
                var roles = await SignedRolesAsync(stored.Select(item => item.Id).ToArray(), ct);
                var presented = SignedDocumentVersions.Presented(SignedDocumentVersions.SameFacts(content, fresh, stored),
                    request.Kind, id => roles.GetValueOrDefault(id) ?? []);
                var sha = presented?.ContentSha256 ?? fresh;
                // What the signer saw must be what is stored: a changed form is re-read and signed again.
                if (!string.Equals(sha, request.DocumentSha256, StringComparison.Ordinal)) return false;
                var version = presented is null ? null
                    : await context.Set<OperationDocumentVersion>().SingleAsync(item => item.Id == presented.Id, ct);
                if (version is null)
                {
                    version = new OperationDocumentVersion
                    {
                        PublicId = Guid.CreateVersion7(), GroundOperationId = operation.Id, Kind = request.Kind,
                        DocumentNumber = content.Number, ContentJson = canonical, ContentSha256 = sha,
                        CreatedAt = scope.Now, UpdatedAt = scope.Now,
                    };
                    context.Add(version);
                    await context.SaveChangesAsync(ct);
                }
                else if (roles.GetValueOrDefault(version.Id)?.Contains(request.Role) == true)
                    return false;
                var strokes = OperationDocumentRules.StrokesJson(request.Strokes);
                context.Add(new OperationDocumentSignature
                {
                    PublicId = Guid.CreateVersion7(), OperationDocumentVersionId = version.Id, Role = request.Role,
                    SignerName = request.SignerName, SignerIdentification = request.SignerIdentification,
                    CapturedByAccountId = scope.Actor.AccountInternalId,
                    MobileDeviceId = scope.Actor.Device!.Id, SignedAt = scope.Now, DocumentSha256 = sha,
                    StrokesJson = strokes, StrokesSha256 = OperationDocumentRules.Sha256Of(strokes),
                    RequestId = request.IdempotencyKey, CreatedAt = scope.Now, UpdatedAt = scope.Now,
                });
                Audit(scope, request.RequestId, "ramp.operation.document.signed", new
                {
                    kind = request.Kind.ToString(), number = content.Number, role = request.Role.ToString(),
                    signer = request.SignerName, documentSha256 = sha, installationId = request.InstallationId,
                });
                return true;
            }, cancellationToken);

    public Task<OperationDocumentWriteResult> RecordDamageMarkAsync(DamageMarkWriteRequest request,
        CancellationToken cancellationToken = default) =>
        RunAsync(DamageCommand, request.ActorAccountId, request.AllowedStationIds, request.OperationId, request.InstallationId,
            request.IdempotencyKey,
            Hash(new { command = DamageCommand, operationId = request.OperationId, request.MarkId, request.X, request.Y,
                request.Note, reportedAt = Truncate(request.ReportedAt) }),
            async (scope, ct) =>
            {
                var operation = scope.Operation.Operation;
                var tapped = Truncate(request.ReportedAt);
                // 3-N25: the window of the milestones, except that a correction round takes until now the damage the
                // agent marks in it (the tablet records it with the current time); 3-N06: a damage captured before
                // the hand-off is still taken while OCC reviews it.
                var window = await RampEvidenceWindowReader.ReadAsync(context, operation, RampEvidenceKind.Report,
                    scope.Now, ct);
                if (RampExecutionPolicy.MilestoneRejection(scope.Operation.TurnaroundStatus, operation.CurrentStatus,
                        operation.ActualStartAt, operation.ActualEndAt, string.Empty, tapped, window,
                        new Dictionary<string, DateTimeOffset>(), scope.Now) is { } rejection)
                    return rejection;
                if (await context.Set<OperationDamageMark>().AnyAsync(item => item.PublicId == request.MarkId, ct))
                    return RampProblemCodes.GenericConflict;
                context.Add(new OperationDamageMark
                {
                    PublicId = request.MarkId, GroundOperationId = operation.Id, PositionX = request.X,
                    PositionY = request.Y, Note = request.Note, ReportedByRampAgentId = scope.Actor.RampAgentInternalId,
                    ReportedAt = RampEvidenceTimePolicy.Clamp(tapped, scope.Now), CreatedAt = scope.Now,
                    UpdatedAt = scope.Now,
                });
                Audit(scope, request.RequestId, "ramp.operation.damage_mark.recorded", new
                {
                    markId = request.MarkId, request.X, request.Y, note = request.Note, installationId = request.InstallationId,
                });
                await PendingSubmissionEvidenceRefresher.RefreshAsync(context, scope.Actor, scope.Operation, scope.Now,
                    "damage_mark", request.RequestId, ct);
                return null;
            }, cancellationToken);

    public async Task<OperationDocumentWriteResult> AttachDamagePhotoAsync(DamagePhotoWriteRequest request,
        CancellationToken cancellationToken = default)
    {
        var authorization = new EfRampExecutionAuthorization(context, timeProvider);
        var actor = await authorization.ResolveActorAsync(request.ActorAccountId, request.AllowedStationIds,
            request.InstallationId, cancellationToken);
        if (!actor.IsSuccess)
            return OperationDocumentWriteResult.Failed(actor.Failure == RampExecutionAuthorizationFailure.Forbidden
                ? RampExecutionWriteFailure.Forbidden : RampExecutionWriteFailure.NotFound);
        var scope = await authorization.ResolveOperationAsync(actor.Access!, request.OperationId, false, cancellationToken);
        if (scope is null) return OperationDocumentWriteResult.Failed(RampExecutionWriteFailure.NotFound);
        var mark = await context.Set<OperationDamageMark>().SingleOrDefaultAsync(item =>
            item.PublicId == request.MarkId && item.GroundOperationId == scope.Operation.Id, cancellationToken);
        if (mark is null) return OperationDocumentWriteResult.Failed(RampExecutionWriteFailure.NotFound);
        var sha = Convert.ToHexStringLower(SHA256.HashData(request.Content));
        if (mark.PhotoSha256 is not null)
            // One photo per mark: the same bytes again is a retry, other bytes are a conflict.
            return string.Equals(mark.PhotoSha256, sha, StringComparison.Ordinal)
                ? OperationDocumentWriteResult.Success(await ViewAsync(scope.Operation.Id, scope.Operation.PublicId,
                    cancellationToken), null)
                : OperationDocumentWriteResult.Failed(RampExecutionWriteFailure.Conflict);

        var key = $"operations/{scope.Operation.PublicId:N}/damage/{mark.PublicId:N}" +
                  (request.ContentType == "image/png" ? ".png" : ".jpg");
        await evidence.PutAsync(key, request.Content, request.ContentType, cancellationToken);
        var now = Truncate(timeProvider.GetUtcNow());
        mark.PhotoObjectKey = key;
        mark.PhotoContentType = request.ContentType;
        mark.PhotoLength = request.Content.Length;
        mark.PhotoSha256 = sha;
        mark.PhotoUploadedAt = now;
        mark.UpdatedAt = now;
        context.AuditEntries.Add(new AuditEntry
        {
            PublicId = Guid.CreateVersion7(), OccurredAt = now, ActorType = AuditActorType.Account,
            ActorAccountId = actor.Access!.AccountInternalId, ActorDisplay = actor.Access.DisplayName,
            Action = "ramp.operation.damage_mark.photo_attached", EntityType = nameof(GroundOperation),
            EntityPublicId = scope.Operation.PublicId, OrganizationId = scope.AirlineOrganizationInternalId,
            StationId = scope.StationInternalId, Source = AuditSource.MobileSync, CorrelationId = Guid.CreateVersion7(),
            RequestId = request.RequestId, Reason = "Assigned ramp agent attached a walk-around photo.",
            MetadataJson = JsonSerializer.Serialize(new { markId = mark.PublicId, sha256 = sha, request.Content.Length }, Json),
        });
        await RampOperationChangeWriter.AnnounceAsync(context, scope.Operation.Id, now, false, cancellationToken);
        try
        {
            await context.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            context.ChangeTracker.Clear();
            return OperationDocumentWriteResult.Failed(RampExecutionWriteFailure.Conflict);
        }
        return OperationDocumentWriteResult.Success(await ViewAsync(scope.Operation.Id, scope.Operation.PublicId,
            cancellationToken), null);
    }

    public async Task<OperationDocumentsView?> ReadForOccAsync(IReadOnlyCollection<Guid> stations, Guid operationId,
        CancellationToken cancellationToken = default)
    {
        var operation = await OccOperationAsync(stations, operationId, cancellationToken);
        return operation is null ? null : await ViewAsync(operation.Value.Id, operationId, cancellationToken);
    }

    public async Task<DamagePhoto?> ReadDamagePhotoForOccAsync(IReadOnlyCollection<Guid> stations, Guid operationId,
        Guid markId, CancellationToken cancellationToken = default)
    {
        var operation = await OccOperationAsync(stations, operationId, cancellationToken);
        if (operation is null) return null;
        var mark = await context.Set<OperationDamageMark>().AsNoTracking()
            .Where(item => item.PublicId == markId && item.GroundOperationId == operation.Value.Id &&
                           item.PhotoObjectKey != null)
            .Select(item => new { item.PhotoObjectKey, item.PhotoContentType }).SingleOrDefaultAsync(cancellationToken);
        if (mark is null) return null;
        var content = await evidence.GetAsync(mark.PhotoObjectKey!, cancellationToken);
        return content is null ? null : new DamagePhoto(content, mark.PhotoContentType ?? "image/jpeg");
    }

    public async Task<SignedOperationDocument?> ReadSignedServiceOrderForAirlineAsync(Guid organizationId,
        Guid operationId, CancellationToken cancellationToken = default)
    {
        var operationInternalId = await (
                from organization in context.Organizations.AsNoTracking()
                join airline in context.Airlines.AsNoTracking() on organization.Id equals airline.OrganizationId
                join turnaround in context.Turnarounds.AsNoTracking() on airline.Id equals turnaround.AirlineId
                join operation in context.GroundOperations.AsNoTracking() on turnaround.Id equals operation.TurnaroundId
                where organization.PublicId == organizationId && organization.Type == OrganizationType.AirlineCustomer &&
                      organization.Status == OrganizationStatus.Active && airline.IsActive &&
                      operation.PublicId == operationId
                select (long?)operation.Id).SingleOrDefaultAsync(cancellationToken);
        if (operationInternalId is null) return null;
        // 3-N02: the Service Order as it stands when it is signed or OCC corrected it after the signature.
        if (await CurrentServiceOrderAsync(operationInternalId.Value, cancellationToken) is { } current) return current;
        var required = OperationDocumentRules.RolesFor(OperationDocumentKind.ServiceOrder);
        var versions = await context.Set<OperationDocumentVersion>().AsNoTracking()
            .Where(item => item.GroundOperationId == operationInternalId && item.Kind == OperationDocumentKind.ServiceOrder)
            .OrderByDescending(item => item.Id).ToArrayAsync(cancellationToken);
        foreach (var version in versions)
        {
            var signatures = await SignaturesAsync([version.Id], cancellationToken);
            var mine = signatures.GetValueOrDefault(version.Id) ?? [];
            if (required.All(role => mine.Any(signature => signature.Role == role)))
                return new SignedOperationDocument(OperationDocumentRules.Parse(version.ContentJson), version.ContentSha256, mine);
        }
        return null;
    }

    public async Task<SignedOperationDocument?> ReadApprovedFlightReportForAirlineAsync(Guid organizationId,
        IReadOnlyCollection<Guid> stations, Guid operationId, CancellationToken cancellationToken = default)
    {
        var allowed = stations.Where(id => id != Guid.Empty).Distinct().ToArray();
        if (organizationId == Guid.Empty || operationId == Guid.Empty || allowed.Length == 0) return null;
        var operationInternalId = await (
                from organization in context.Organizations.AsNoTracking()
                join airline in context.Airlines.AsNoTracking() on organization.Id equals airline.OrganizationId
                join turnaround in context.Turnarounds.AsNoTracking() on airline.Id equals turnaround.AirlineId
                join station in context.Stations.AsNoTracking() on turnaround.StationId equals station.Id
                join operation in context.GroundOperations.AsNoTracking() on turnaround.Id equals operation.TurnaroundId
                where organization.PublicId == organizationId && organization.Type == OrganizationType.AirlineCustomer &&
                      organization.Status == OrganizationStatus.Active && airline.IsActive &&
                      allowed.Contains(station.PublicId) && operation.PublicId == operationId &&
                      operation.CurrentStatus == GroundOperationStatus.Approved
                select (long?)operation.Id).SingleOrDefaultAsync(cancellationToken);
        if (operationInternalId is null) return null;
        var view = await ViewAsync(operationInternalId.Value, operationId, cancellationToken);
        var report = view.Documents.SingleOrDefault(item => item.Content.Kind == OperationDocumentKind.FlightReport);
        return report is null ? null : new SignedOperationDocument(report.Content, report.ContentSha256, report.Signatures);
    }

    public async Task<SignedOperationDocument?> ReadCorrectedServiceOrderForOccAsync(IReadOnlyCollection<Guid> stations,
        Guid operationId, CancellationToken cancellationToken = default)
    {
        var operation = await OccOperationAsync(stations, operationId, cancellationToken);
        if (operation is null) return null;
        var current = await CurrentServiceOrderAsync(operation.Value.Id, cancellationToken);
        return current?.Corrections is { Count: > 0 } ? current : null;
    }

    /// <summary>
    /// The current Service Order when it can be approved (3-N02): signed, with its own signatures, or corrected by OCC
    /// after the signature, with the signatures of the version it corrects and the corrections, oldest first. Null
    /// when it is not signed or its content changed since the signature. CN-76: an approved operation answers the
    /// order its approval stood on (<see cref="ServiceOrderSignatures.EvaluateAsApprovedAsync"/>).
    /// </summary>
    private async Task<SignedOperationDocument?> CurrentServiceOrderAsync(long operationId,
        CancellationToken cancellationToken)
    {
        var evaluation = await ServiceOrderSignatures.EvaluateAsApprovedAsync(context, operationId, timeProvider,
            cancellationToken);
        if (!evaluation.CanBeApproved || evaluation.CurrentVersionId is not long currentId ||
            evaluation.SignedVersionId is not long signedId)
            return null;
        var version = await context.Set<OperationDocumentVersion>().AsNoTracking()
            .Where(item => item.Id == currentId).Select(item => new { item.ContentJson, item.ContentSha256 })
            .SingleAsync(cancellationToken);
        var signatures = (await SignaturesAsync([signedId], cancellationToken)).GetValueOrDefault(signedId) ?? [];
        var corrections = evaluation.State == ServiceOrderStates.Corrected
            ? (await ServiceOrderSignatures.CorrectionsAsync(context, currentId, cancellationToken))
                .Select(item => new OperationDocumentCorrectionData(item.Reason, item.CorrectedAt, item.CorrectedBy)).ToArray()
            : [];
        return new SignedOperationDocument(OperationDocumentRules.Parse(version.ContentJson), version.ContentSha256,
            signatures, corrections);
    }

    private async Task<(long Id, Guid PublicId)?> OccOperationAsync(IReadOnlyCollection<Guid> stations, Guid operationId,
        CancellationToken cancellationToken)
    {
        var allowed = stations.Where(id => id != Guid.Empty).Distinct().ToArray();
        var id = await (from operation in context.GroundOperations.AsNoTracking()
                        join turnaround in context.Turnarounds.AsNoTracking() on operation.TurnaroundId equals turnaround.Id
                        join station in context.Stations.AsNoTracking() on turnaround.StationId equals station.Id
                        where operation.PublicId == operationId && allowed.Contains(station.PublicId)
                        select (long?)operation.Id).SingleOrDefaultAsync(cancellationToken);
        return id is long value ? (value, operationId) : null;
    }

    /// <summary>
    /// Current content of every form, with the signatures that still match it. CN-27: when a stored version attests
    /// the same operational facts (only descriptive labels such as the station or service name changed since), the
    /// form is that version as stored, what was signed, with its signatures. CN-76: once the operation is approved its
    /// Service Order is frozen: when its live content no longer matches a fully signed version (a runway time the feed
    /// or the demo flight stamped after the approval) it is the version the approval stood on, as
    /// <see cref="ServiceOrderSignatures.EvaluateAsApprovedAsync"/> answers it, with its signatures. The other forms
    /// are not frozen: the approval does not stand on them, so they keep their live content and stale roles.
    /// </summary>
    private async Task<OperationDocumentsView> ViewAsync(long operationId, Guid operationPublicId,
        CancellationToken cancellationToken)
    {
        var assembled = await new OperationDocumentAssembler(context, timeProvider).AssembleAsync(operationId, cancellationToken)
                        ?? throw new InvalidOperationException("The operation disappeared while reading its forms.");
        var versions = await SignedDocumentVersions.ReadAsync(context, operationId, null, cancellationToken);
        var signatures = await SignaturesAsync(versions.Select(item => item.Id).ToArray(), cancellationToken);
        var approved = await context.GroundOperations.AsNoTracking().AnyAsync(item =>
            item.Id == operationId && item.CurrentStatus == GroundOperationStatus.Approved, cancellationToken);
        var approvedOrder = approved && assembled.Documents.Any(item => item.Kind == OperationDocumentKind.ServiceOrder)
            ? await ServiceOrderSignatures.EvaluateAsApprovedAsync(context, operationId, timeProvider, cancellationToken)
            : null;
        bool FullySigned(SignedDocumentVersions.Stored version) => OperationDocumentRules.RolesFor(version.Kind)
            .All(role => (signatures.GetValueOrDefault(version.Id) ?? []).Any(signature => signature.Role == role));
        // Only the Service Order: the approval stands on it alone. The other forms are never required to be signed for
        // the approval, so an older signed version of them is not what was approved: they keep their live content.
        SignedDocumentVersions.Stored? Frozen(OperationDocumentKind kind) =>
            kind == OperationDocumentKind.ServiceOrder &&
            approvedOrder is { CanBeApproved: true, CurrentVersionId: long orderId }
                ? versions.Single(item => item.Id == orderId) : null;
        var documents = assembled.Documents.Select(content =>
        {
            var fresh = OperationDocumentRules.Sha256Of(OperationDocumentRules.CanonicalJson(content));
            var current = SignedDocumentVersions.Presented(SignedDocumentVersions.SameFacts(content, fresh, versions),
                content.Kind, id => (signatures.GetValueOrDefault(id) ?? []).Select(item => item.Role).ToArray());
            if (approved && (current is null || !FullySigned(current)) && Frozen(content.Kind) is { } frozen)
                current = frozen;
            var valid = current is null ? [] : signatures.GetValueOrDefault(current.Id) ?? [];
            var stale = versions.Where(item => item.Kind == content.Kind && item.Id != current?.Id)
                .SelectMany(item => signatures.GetValueOrDefault(item.Id) ?? [])
                .Select(item => item.Role).Where(role => valid.All(signature => signature.Role != role))
                .Distinct().OrderBy(role => role).ToArray();
            var shown = current is null ? content : OperationDocumentRules.Parse(current.ContentJson);
            return new OperationDocumentData(shown, current?.ContentSha256 ?? fresh,
                OperationDocumentRules.RolesFor(content.Kind), valid, stale);
        }).ToArray();
        return new OperationDocumentsView(operationPublicId, documents, assembled.DamageMarks);
    }

    private async Task<Dictionary<long, IReadOnlyCollection<OperationSignatureRole>>> SignedRolesAsync(long[] versionIds,
        CancellationToken cancellationToken) =>
        versionIds.Length == 0 ? []
            : (await context.Set<OperationDocumentSignature>().AsNoTracking()
                .Where(item => versionIds.Contains(item.OperationDocumentVersionId))
                .Select(item => new { item.OperationDocumentVersionId, item.Role }).ToArrayAsync(cancellationToken))
            .GroupBy(item => item.OperationDocumentVersionId)
            .ToDictionary(group => group.Key,
                group => (IReadOnlyCollection<OperationSignatureRole>)group.Select(item => item.Role).Distinct().ToArray());

    private async Task<Dictionary<long, OperationDocumentSignatureData[]>> SignaturesAsync(long[] versionIds,
        CancellationToken cancellationToken)
    {
        if (versionIds.Length == 0) return [];
        var rows = await context.Set<OperationDocumentSignature>().AsNoTracking()
            .Where(item => versionIds.Contains(item.OperationDocumentVersionId))
            .OrderBy(item => item.SignedAt)
            .Select(item => new { item.OperationDocumentVersionId, item.Role, item.SignerName, item.SignedAt,
                item.DocumentSha256, item.StrokesJson, item.SignerIdentification }).ToArrayAsync(cancellationToken);
        return rows.GroupBy(item => item.OperationDocumentVersionId).ToDictionary(group => group.Key, group => group
            .Select(item => new OperationDocumentSignatureData(item.Role, item.SignerName, item.SignedAt, item.DocumentSha256,
                OperationDocumentRules.ParseStrokes(item.StrokesJson), item.SignerIdentification)).ToArray());
    }

    private Task<OperationDocumentWriteResult> RunAsync(string commandType, Guid accountId,
        IReadOnlyCollection<Guid> stations, Guid operationId, Guid installationId, Guid idempotencyKey, string payloadHash,
        Func<RampReceiptScope, CancellationToken, Task<bool>> apply, CancellationToken cancellationToken) =>
        RunAsync(commandType, accountId, stations, operationId, installationId, idempotencyKey, payloadHash,
            async (scope, ct) => await apply(scope, ct) ? null : RampProblemCodes.GenericConflict, cancellationToken);

    /// <summary>
    /// Runs one form command whose <paramref name="apply"/> answers null when it applied or the code of the rule it
    /// broke, which the receipt keeps and the refusal carries (phase 3, block C).
    /// </summary>
    private async Task<OperationDocumentWriteResult> RunAsync(string commandType, Guid accountId,
        IReadOnlyCollection<Guid> stations, Guid operationId, Guid installationId, Guid idempotencyKey, string payloadHash,
        Func<RampReceiptScope, CancellationToken, Task<string?>> apply, CancellationToken cancellationToken)
    {
        var outcome = await new RampReceiptRunner(context, timeProvider).RunAsync(commandType, accountId, stations,
            operationId, installationId, idempotencyKey, payloadHash, apply, cancellationToken);
        return outcome.IsSuccess
            ? OperationDocumentWriteResult.Success(
                await ViewAsync(outcome.OperationId, outcome.OperationPublicId, cancellationToken), outcome.ReceiptId)
            : OperationDocumentWriteResult.Failed(outcome.Failure!.Value, outcome.ReceiptId, outcome.Code);
    }

    private void Audit(RampReceiptScope scope, string? requestId, string action, object metadata) =>
        new RampReceiptRunner(context, timeProvider).Audit(scope, requestId, action,
            "Assigned ramp agent captured an AVIAM form on the tablet.", metadata);

    private static string Hash(object canonical) => RampReceiptRunner.Hash(canonical);

    private static DateTimeOffset Truncate(DateTimeOffset value) => RampReceiptRunner.Truncate(value);
}
