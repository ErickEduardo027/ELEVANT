using Elevant.Application.Abstractions.Commercial;
using Elevant.Application.Abstractions.Identity;
using Elevant.Domain.Enumerations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

public sealed partial class SqlServerMigrationTests
{
    /// <summary>
    /// 16-dic: the session carries each membership's cargo (the airline representative's comes from the access
    /// request); AVIAM staff without one show their HR job position, and an airline member without one shows none.
    /// </summary>
    [Fact]
    public async Task Hallazgos16DicSessionMembershipsCarryTheCargoOrTheHrPosition()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        await using var setup = CreateContext(database.ConnectionString);

        async Task<string?> JobTitleAsync(Guid accountId, OrganizationType type)
        {
            await using var scope = provider.CreateAsyncScope();
            var actor = await scope.ServiceProvider.GetRequiredService<IActorContextResolver>().ResolveAsync(accountId, ct);
            return Assert.Single(actor!.Memberships, item => item.OrganizationType == type).JobTitle;
        }

        // The recorded cargo, for AVIAM staff and for the airline's contact.
        Assert.Equal("Contratos", await JobTitleAsync(ContractsAccount, OrganizationType.AviamOperator));
        Assert.Equal("Contacto de operaciones", await JobTitleAsync(PortalAirlineAccount, OrganizationType.AirlineCustomer));

        // Without a recorded cargo: AVIAM staff show their active HR position; the airline member shows none.
        var accounts = await setup.Users.Where(item => item.PublicId == ContractsAccount || item.PublicId == PortalAirlineAccount)
            .Select(item => new { item.Id, item.PublicId, item.PersonId }).ToArrayAsync(ct);
        var accountIds = accounts.Select(item => item.Id).ToArray();
        await setup.OrganizationMemberships.Where(item => accountIds.Contains(item.AccountId))
            .ExecuteUpdateAsync(update => update.SetProperty(item => item.JobTitle, (string?)null), ct);
        // The seeded Contratos employee holds «Analista comercial» in Gestión Humana.
        Assert.Equal("Analista comercial", await JobTitleAsync(ContractsAccount, OrganizationType.AviamOperator));
        Assert.Null(await JobTitleAsync(PortalAirlineAccount, OrganizationType.AirlineCustomer));

        // A terminated employee no longer lends a position: without one the cargo is null.
        var contracts = accounts.Single(item => item.PublicId == ContractsAccount);
        Assert.Equal(1, await setup.Employees.Where(item => item.PersonId == contracts.PersonId)
            .ExecuteUpdateAsync(update => update.SetProperty(item => item.Status, EmployeeStatus.Terminated)
                .SetProperty(item => item.TerminatedOn, new DateOnly(2026, 12, 1))
                .SetProperty(item => item.TerminationReason, "Prueba del cargo de la sesión")
                .SetProperty(item => item.TerminatedByAccountId, contracts.Id), ct));
        Assert.Null(await JobTitleAsync(ContractsAccount, OrganizationType.AviamOperator));
    }

    /// <summary>16-dic: Contratos' list of managed contracts shows the newest created first.</summary>
    [Fact]
    public async Task Hallazgos16DicManagedContractsListTheNewestFirst()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        await using var setup = CreateContext(database.ConnectionString);
        await using var scope = provider.CreateAsyncScope();
        var store = scope.ServiceProvider.GetRequiredService<IManagedContractReadStore>();

        var expected = await setup.Contracts.Where(contract => setup.ContractVersions.Any(version =>
                version.ContractId == contract.Id &&
                (version.Status == ContractVersionStatus.Approved || version.Status == ContractVersionStatus.Superseded)))
            .OrderByDescending(contract => contract.Id).Select(contract => contract.PublicId).ToArrayAsync(ct);
        Assert.NotEmpty(expected);
        var listed = new List<Guid>();
        for (var page = 1; ; page++)
        {
            var data = (await store.ListAsync(ContractsAccount, page, 1, ct))!;
            listed.AddRange(data.Contracts.Select(item => item.Id));
            if (!data.HasMore) break;
        }
        Assert.Equal(expected, listed);
    }
}
