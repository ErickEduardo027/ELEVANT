using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Common;
using Elevant.Application.Operations;
using Elevant.Domain.Entities.Reference;
using Elevant.Domain.Enumerations;
using Elevant.Persistence.Operations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// CN-62: OCC's assignment of an agent who is not eligible was a bare conflict, so AVIAM Web could not say why. The store
/// now refuses with <c>agent_not_eligible</c>, the reasons GET options gives for the agent (the same facts, in the
/// policy's order) and the names of the permits the flight's stand requires that the agent lacks. The other conflicts
/// keep no code.
/// </summary>
public sealed partial class SqlServerMigrationTests
{
    [Fact]
    public async Task AssignmentRefusalOfAnIneligibleAgentNamesTheReasonsAndThePermitsOfTheOptions()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        var connection = database.ConnectionString;
        var (airline, stands) = await PlanningFixtureAsync(connection, ct);
        var day = BusinessCalendar.Today(DateTimeOffset.UtcNow, StationZone).AddDays(2);
        long riley;
        string rileyNumber;
        Guid mateo;
        await using (var setup = CreateContext(connection))
        {
            var row = await setup.RampAgents.Where(item => item.PublicId == RileyProfile)
                .Select(item => new { item.Id, item.EmployeeNumber }).SingleAsync(ct);
            (riley, rileyNumber) = (row.Id, row.EmployeeNumber);
            mateo = await setup.RampAgents.Where(item => item.EmployeeNumber == "DEV-RA-002").Select(item => item.PublicId)
                .SingleAsync(ct);
            // A position that requires the boarding bridge qualification, which Riley does not hold.
            var bridge = await setup.EquipmentTypes.Where(item => item.Code == EfPositionCoverageStore.BridgeEquipmentTypeCode)
                .Select(item => item.Id).SingleAsync(ct);
            var now = DateTimeOffset.UtcNow;
            setup.OperationalPositions.Add(new OperationalPosition
            {
                PublicId = Guid.CreateVersion7(), Code = "BRIDGE-OPERATOR", Name = "Operador de pasarela",
                RequiresQualification = true, RequiredEquipmentTypeId = bridge, IsActive = true, CreatedAt = now,
                UpdatedAt = now,
            });
            await setup.SaveChangesAsync(ct);
        }
        await AddRampShiftAsync(connection, riley, day, "A", 6, 18, ct);
        await SetAssignmentRefusalShiftPositionAsync(connection, riley, day, "BRIDGE-OPERATOR", ct);
        // A02 requires a permit Riley lacks (ADR-0045).
        Assert.Null((await RunScopedAsync(provider, services => services.GetRequiredService<IHumanResourcesSettingsStore>()
            .CreatePermitTypeAsync(HumanResourcesAccount, new CreatePermitTypeInput("ZONA-RESTRINGIDA",
                "Carnet de zona restringida", null), Guid.NewGuid(), ct))).Failure);
        Assert.Null((await RunScopedAsync(provider, services => services.GetRequiredService<IOccMasterDataStore>()
            .ApplyStandRequiredPermitsAsync(SeededOccAccount, new ApplyStandRequiredPermitsInput(SeededPujStation,
                [stands["A02"]], ["ZONA-RESTRINGIDA"]), Guid.NewGuid(), ct))).Failure);
        var planned = await PlanManualFlightAsync(provider, airline, stands["A02"], day, "ZZ971", LocalAt(day, 10),
            LocalAt(day, 12), ct);
        Assert.True(planned.Failure is null, planned.Code ?? planned.Failure?.ToString());
        var flight = planned.TurnaroundId!.Value;

        // GET options: Riley is not eligible for the qualification and the permit, in the policy's order.
        var option = OccAgentEligibilityPolicy.Evaluate(await CandidateAsync(provider, flight, rileyNumber, ct));
        Assert.Equal(["qualification_not_current", "required_permit_missing"], option.EligibilityReasons);
        Assert.Equal(["Carnet de zona restringida"], option.MissingPermits);

        // The assignment refuses him with the same reasons and permits, and writes nothing.
        var refused = await AssignThroughPlanningAsync(provider, flight, RileyProfile, ct);
        Assert.False(refused.IsSuccess);
        Assert.Equal(OccAssignmentWriteFailure.Conflict, refused.Failure);
        Assert.Equal(OccAssignmentWriteResult.AgentNotEligibleCode, refused.Code);
        Assert.Equal(option.EligibilityReasons, refused.Reasons);
        Assert.Equal(option.MissingPermits, refused.MissingPermits);
        await using (var check = CreateContext(connection))
        {
            var operation = await (from turnaround in check.Turnarounds.AsNoTracking()
                                   join item in check.GroundOperations.AsNoTracking() on turnaround.Id equals item.TurnaroundId
                                   where turnaround.PublicId == flight
                                   select new { item.Id, item.CurrentStatus }).SingleAsync(ct);
            Assert.Equal(GroundOperationStatus.Planned, operation.CurrentStatus);
            Assert.False(await check.OperationAgentAssignments.AnyAsync(item => item.GroundOperationId == operation.Id, ct));
        }

        // Mateo is no candidate of PUJ (no station scope, no shift there): GET options does not list him, and the
        // assignment refuses him with the code and no reasons.
        var outside = await AssignThroughPlanningAsync(provider, flight, mateo, ct);
        Assert.Equal(OccAssignmentWriteFailure.Conflict, outside.Failure);
        Assert.Equal(OccAssignmentWriteResult.AgentNotEligibleCode, outside.Code);
        Assert.Empty(outside.Reasons);
        Assert.Empty(outside.MissingPermits);

        // Back at a position without qualification, Riley takes a flight at A01, which requires no permit.
        await SetAssignmentRefusalShiftPositionAsync(connection, riley, day, "RAMP-AGENT", ct);
        var second = await PlanManualFlightAsync(provider, airline, stands["A01"], day, "ZZ973", LocalAt(day, 13),
            LocalAt(day, 15), ct);
        Assert.True(second.Failure is null, second.Code ?? second.Failure?.ToString());
        var secondFlight = second.TurnaroundId!.Value;
        var version = await AssignmentRefusalVersionAsync(provider, secondFlight, ct);
        var assigned = await AssignmentRefusalAssignAsync(provider, secondFlight, RileyProfile, version, ct);
        Assert.True(assigned.IsSuccess, assigned.Failure?.ToString());
        Assert.Null(assigned.Code);

        // An operation that already has its agent keeps its old refusals, without the code: the context OCC saw is gone…
        var stale = await AssignmentRefusalAssignAsync(provider, secondFlight, RileyProfile, version, ct);
        Assert.Equal(OccAssignmentWriteFailure.PreconditionFailed, stale.Failure);
        Assert.Null(stale.Code);
        Assert.Empty(stale.Reasons);

        // …and, were it still planned with its open assignment, the generic conflict.
        long secondOperation;
        await using (var setup = CreateContext(connection))
        {
            secondOperation = await (from turnaround in setup.Turnarounds.AsNoTracking()
                                     join item in setup.GroundOperations.AsNoTracking() on turnaround.Id equals item.TurnaroundId
                                     where turnaround.PublicId == secondFlight
                                     select item.Id).SingleAsync(ct);
            Assert.Equal(1, await setup.GroundOperations.Where(item => item.Id == secondOperation)
                .ExecuteUpdateAsync(update => update.SetProperty(item => item.CurrentStatus, GroundOperationStatus.Planned),
                    ct));
        }
        var existing = await AssignThroughPlanningAsync(provider, secondFlight, RileyProfile, ct);
        Assert.Equal(OccAssignmentWriteFailure.Conflict, existing.Failure);
        Assert.Null(existing.Code);
        Assert.Empty(existing.Reasons);
        Assert.Empty(existing.MissingPermits);
        await using (var check = CreateContext(connection))
            Assert.Equal(1, await check.OperationAgentAssignments.CountAsync(item =>
                item.GroundOperationId == secondOperation && item.ReleasedAt == null, ct));
    }

    /// <summary>Puts <paramref name="agentKey"/>'s shift of <paramref name="day"/> at another operational position.</summary>
    private static async Task SetAssignmentRefusalShiftPositionAsync(string connectionString, long agentKey, DateOnly day,
        string positionCode, CancellationToken ct)
    {
        await using var context = CreateContext(connectionString);
        var position = await context.OperationalPositions.Where(item => item.Code == positionCode).Select(item => item.Id)
            .SingleAsync(ct);
        Assert.Equal(1, await context.ShiftAssignments.Where(item => item.RampAgentId == agentKey && item.WorkDate == day)
            .ExecuteUpdateAsync(update => update.SetProperty(item => item.OperationalPositionId, (long?)position), ct));
    }

    /// <summary>The version of OCC's planning options of <paramref name="turnaroundId"/>, as their ETag carries it.</summary>
    private static async Task<byte[]> AssignmentRefusalVersionAsync(IServiceProvider provider, Guid turnaroundId,
        CancellationToken ct)
    {
        await using var scope = provider.CreateAsyncScope();
        var options = await scope.ServiceProvider.GetRequiredService<IOccPlanningReadStore>()
            .GetOptionsAsync([SeededPujStation], turnaroundId, ct);
        Assert.True(options.IsSuccess, options.Failure?.ToString());
        Assert.True(OccPlanningConcurrencyToken.TryDecode(options.Options!.Turnaround.ConcurrencyToken, out var version));
        return version;
    }

    /// <summary>OCC's assignment of <paramref name="agent"/> with the options version OCC saw.</summary>
    private static async Task<OccAssignmentWriteResult> AssignmentRefusalAssignAsync(IServiceProvider provider,
        Guid turnaroundId, Guid agent, byte[] version, CancellationToken ct)
    {
        await using var scope = provider.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<IOccPlanningCommandStore>().AssignOperationAsync(
            new OccAssignmentWriteRequest(SeededOccAccount, [SeededPujStation], turnaroundId, agent, version, Guid.NewGuid(),
                "assignment-refusal"), ct);
    }
}
