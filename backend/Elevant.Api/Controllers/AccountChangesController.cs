using System.Security.Claims;
using Asp.Versioning;
using Elevant.Api.Configuration;
using Elevant.Api.Realtime;
using Elevant.Application.Abstractions.Realtime;
using Elevant.Contracts.Realtime;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.IdentityModel.JsonWebTokens;

namespace Elevant.Api.Controllers;

/// <summary>Recoverable, account- and station-scoped change hints for client reconciliation.</summary>
[ApiController]
[ApiVersion("1.0")]
[Authorize]
[PrivateResponse]
[Route("api/v{version:apiVersion}/changes")]
public sealed class AccountChangesController(
    IAccountChangeReadStore store,
    AccountChangeCursorCodec cursors,
    TimeProvider timeProvider) : ControllerBase
{
    /// <summary>The only value of <c>from</c>: start at the account's present instead of its oldest change.</summary>
    public const string FromLatest = "latest";

    /// <summary>
    /// With <c>from=latest</c> the changes written in this window are still delivered, so a client whose first REST
    /// read began a little before its first feed read does not miss what changed in between.
    /// </summary>
    public static readonly TimeSpan LatestReplayWindow = TimeSpan.FromMinutes(2);

    [HttpGet(Name = "GetAccountChanges")]
    [ProducesResponseType<AccountChangeListResponse>(200, "application/json")]
    [ProducesResponseType<ProblemDetails>(400, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(401, "application/problem+json")]
    [ProducesResponseType<ProblemDetails>(403, "application/problem+json")]
    public async Task<ActionResult<AccountChangeListResponse>> Get(
        [FromQuery] string? after,
        [FromQuery] int limit = 50,
        [FromQuery] string? from = null,
        [FromHeader(Name = "X-Elevant-Installation-Id")] Guid? installationId = null,
        CancellationToken cancellationToken = default)
    {
        if (!Guid.TryParse(User.FindFirstValue(JwtRegisteredClaimNames.Sub), out var accountId) ||
            accountId == Guid.Empty)
        {
            Response.Headers.WWWAuthenticate = "Bearer";
            return ProblemResult(401, "Authentication failed.");
        }

        if (limit is < 1 or > 100)
            return ProblemResult(400, "The change feed limit is invalid.");

        long sequence = 0;
        if (Request.Query.ContainsKey("after") &&
            (Request.Query["after"].Count != 1 ||
             !cursors.TryDecode(after ?? string.Empty, accountId, out sequence)))
            return ProblemResult(400, "The change feed cursor is invalid.");

        // A fresh client reads its data through REST anyway: it asks to start at the present, not to replay history.
        var fromLatest = Request.Query.ContainsKey("from");
        if (fromLatest && (Request.Query["from"].Count != 1 ||
                !string.Equals(from, FromLatest, StringComparison.Ordinal) ||
                Request.Query.ContainsKey("after")))
            return ProblemResult(400, "The change feed start is invalid.");
        if (fromLatest)
            sequence = await store.ReadStartAsync(accountId,
                timeProvider.GetUtcNow() - LatestReplayWindow, cancellationToken);

        var page = await store.ReadAsync(accountId, sequence, limit, installationId,
            cancellationToken);
        if (page is null)
            return ProblemResult(403, "The change feed is forbidden.");

        var changes = page.Changes.Select(item => new AccountChangeResponse(
            item.EventId, cursors.Encode(accountId, item.Sequence),
            item.Resource, item.ResourceId, item.OccurredAt)).ToArray();
        var nextCursor = changes.LastOrDefault()?.Cursor ??
            (fromLatest ? (sequence > 0 ? cursors.Encode(accountId, sequence) : null) : after);
        return Ok(new AccountChangeListResponse(changes, nextCursor, page.HasMore));
    }

    private ActionResult<AccountChangeListResponse> ProblemResult(int status, string title) =>
        new ObjectResult(new ProblemDetails
        {
            Status = status,
            Title = title,
            Instance = HttpContext.Request.Path,
        }) { StatusCode = status };
}
