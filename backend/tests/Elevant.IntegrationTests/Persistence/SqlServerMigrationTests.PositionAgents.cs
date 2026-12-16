using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Common;
using Elevant.Domain.Entities.Operations;
using Elevant.Domain.Enumerations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// Hallazgo 2 (15 December 2026): the positions board names the ramp agents assigned to each turnaround, from the same
/// assignments planning reads, so OCC sees who works the aircraft on its stand and not only who covers the stand.
/// </summary>
public sealed partial class SqlServerMigrationTests
{
    /// <summary>
    /// A turnaround brings its current assignments by name, employee number and role; a released assignment is left out
    /// and a turnaround nobody works says so with an empty list.
    /// </summary>
    [Fact]
    public async Task ThePositionsBoardNamesTheAgentsAssignedToEachTurnaround()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        var day = BusinessCalendar.Today(DateTimeOffset.UtcNow).AddDays(3);
        string rileyName, rileyNumber;
        await using (var setup = CreateContext(database.ConnectionString))
        {
            var fixture = await ReleaseFixtureAsync(setup, ct);
            var riley = await (from agent in setup.RampAgents.AsNoTracking()
                               join person in setup.Persons.AsNoTracking() on agent.PersonId equals person.Id
                               where agent.Id == fixture.AgentKey
                               select new { Name = (person.FirstName + " " + person.LastName).Trim(), agent.EmployeeNumber })
                .SingleAsync(ct);
            (rileyName, rileyNumber) = (riley.Name, riley.EmployeeNumber);
            await AddAgentOperationAsync(setup, fixture, "H2-STAFFED", day, fixture.AgentKey, GroundOperationStatus.Planned,
                ct);
            // Riley was taken off this one: the released assignment no longer names anybody.
            var released = await AddAgentOperationAsync(setup, fixture, "H2-RELEASED", day, fixture.AgentKey,
                GroundOperationStatus.Planned, ct);
            await setup.OperationAgentAssignments.Where(item => item.GroundOperationId == released)
                .ExecuteUpdateAsync(update => update.SetProperty(item => item.ReleasedAt, DateTimeOffset.UtcNow), ct);
        }

        await using var scope = provider.CreateAsyncScope();
        var board = (await scope.ServiceProvider.GetRequiredService<IOccPositionStore>()
            .ReadAsync(OperationsAdministrator, SeededPujStation, day, ct)).Board;
        Assert.NotNull(board);
        var turnarounds = board.Unassigned.Concat(board.Positions.SelectMany(position => position.Turnarounds)).ToArray();
        var staffed = Assert.Single(turnarounds, item => item.OperationCode == "H2-STAFFED");
        var assigned = Assert.Single(staffed.Agents!);
        Assert.Equal(new OccPositionAgentData(rileyName, rileyNumber, "RampAgent"), assigned);
        Assert.Empty(Assert.Single(turnarounds, item => item.OperationCode == "H2-RELEASED").Agents!);
    }
}
