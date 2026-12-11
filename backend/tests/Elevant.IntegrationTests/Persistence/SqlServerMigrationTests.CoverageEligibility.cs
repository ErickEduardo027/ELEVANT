using Elevant.Application.Abstractions.Identity;
using Elevant.Application.Abstractions.Operations;
using Elevant.Application.Common;
using Elevant.Application.Operations;
using Elevant.Domain.Entities.Identity;
using Elevant.Domain.Entities.Reference;
using Elevant.Domain.Entities.Workforce;
using Elevant.Domain.Enumerations;
using Elevant.Persistence.Operations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Elevant.IntegrationTests.Persistence;

/// <summary>
/// 10-dic, «Cobertura sin dudas»: a coverage board read that asks for the eligibility tells the screen what it needs to
/// explain each choice before sending it: the permits each stand requires, each agent's permits with their validity,
/// document expiries and terminal scopes, and the active ramp agents of the station it does not list, each with why. The
/// plain board and a command's board know none of it.
/// </summary>
public sealed partial class SqlServerMigrationTests
{
    [Fact]
    public async Task CoverageEligibilityNamesRequiredPermitsAgentDocumentsAndWhoTheBoardDoesNotList()
    {
        var ct = TestContext.Current.CancellationToken;
        var master = ResolveMasterConnection();
        if (master is null) return;
        await using var database = await TemporaryDatabase.CreateAsync(master, "Development", ct);
        await using var provider = await SeededFinanceProviderAsync(database, ct);
        var connection = database.ConnectionString;
        var day = BusinessCalendar.Today(DateTimeOffset.UtcNow, StationZone).AddDays(2);
        var stamp = DateTimeOffset.UtcNow.AddMinutes(-1);

        // ADR-0045: A01 requires a custom permit and A02 the ramp driving licence.
        Assert.Null((await RunScopedAsync(provider, services => services.GetRequiredService<IHumanResourcesSettingsStore>()
            .CreatePermitTypeAsync(HumanResourcesAccount, new CreatePermitTypeInput("ZONA-RESTRINGIDA",
                "Carnet de zona restringida", null), Guid.NewGuid(), ct))).Failure);
        var masterData = (await RunScopedAsync(provider, services => services.GetRequiredService<IOccMasterDataStore>()
            .ReadAsync(SeededOccAccount, SeededPujStation, ct))).Value!;
        foreach (var (code, permit) in new[] { ("A01", "ZONA-RESTRINGIDA"), ("A02", PermitDocumentTypes.RampDriverLicense) })
        {
            var stand = Assert.Single(masterData.Stands, item => item.Code == code);
            Assert.Null((await RunScopedAsync(provider, services => services.GetRequiredService<IOccMasterDataStore>()
                .SetStandRequiredPermitsAsync(SeededOccAccount, stand.Id,
                    new SetStandRequiredPermitsInput([permit], stand.Version), Guid.NewGuid(), ct))).Failure);
        }

        long riley;
        var agents = new Dictionary<string, long>(StringComparer.Ordinal);
        Guid otherStation;
        await using (var setup = CreateContext(connection))
        {
            riley = await setup.RampAgents.Where(item => item.PublicId == RileyProfile).Select(item => item.Id)
                .SingleAsync(ct);
            var station = await setup.Stations.Where(item => item.PublicId == SeededPujStation).Select(item => item.Id)
                .SingleAsync(ct);
            var terminalB = await setup.Terminals.Where(item => item.StationId == station && item.Code == "B")
                .Select(item => item.Id).SingleAsync(ct);
            var bridge = await setup.EquipmentTypes.Where(item => item.Code == EfPositionCoverageStore.BridgeEquipmentTypeCode)
                .Select(item => item.Id).SingleAsync(ct);
            // Riley: a cycle of the custom permit that expired the day before, a bridge qualification that ends on the day
            // and a scope in terminal B that ended the day before (the seed gives him A and the two system permits).
            setup.AirportPermitCycles.Add(new AirportPermitCycle
            {
                PublicId = Guid.CreateVersion7(), RampAgentId = riley, DocumentType = "ZONA-RESTRINGIDA", CycleNumber = 1,
                DocumentNumber = "ZR-0001", IssuedOn = new DateOnly(2025, 1, 1), ExpiresOn = day.AddDays(-1), IsCurrent = true,
                CreatedAt = stamp, UpdatedAt = stamp,
            });
            setup.QualificationCycles.Add(new QualificationCycle
            {
                PublicId = Guid.CreateVersion7(), RampAgentId = riley, EquipmentTypeId = bridge, CycleNumber = 1,
                TrainingDate = new DateOnly(2026, 1, 2), ObtainedOn = new DateOnly(2026, 1, 3), ExpiresOn = day,
                CertifyingEntity = "Synthetic Training Center", InstructorName = "Development Instructor", IsCurrent = true,
                CreatedAt = stamp, UpdatedAt = stamp,
            });
            setup.Add(new RampAgentTerminalScope
            {
                RampAgentId = riley, TerminalId = terminalB, ValidFrom = new DateOnly(2026, 1, 1), ValidTo = day.AddDays(-1),
            });

            // A closed terminal C at PUJ, and another station with its terminal.
            var closed = new Terminal
            {
                PublicId = Guid.CreateVersion7(), StationId = station, Code = "C", Name = "Terminal C", IsActive = false,
                CreatedAt = stamp, UpdatedAt = stamp,
            };
            var airport = new Airport
            {
                PublicId = Guid.CreateVersion7(), IataCode = "XQS", IcaoCode = "XQSS", Name = "Synthetic XQS", City = "XQS",
                CountryCode = "DO", CreatedAt = stamp, UpdatedAt = stamp,
            };
            setup.AddRange(closed, airport);
            await setup.SaveChangesAsync(ct);
            var other = new Station
            {
                PublicId = Guid.CreateVersion7(), AirportId = airport.Id, Code = "XQS", Name = "Synthetic XQS",
                IanaTimeZone = StationZone, IsActive = true, CreatedAt = stamp, UpdatedAt = stamp,
            };
            setup.Add(other);
            await setup.SaveChangesAsync(ct);
            otherStation = other.PublicId;
            var otherTerminal = new Terminal
            {
                PublicId = Guid.CreateVersion7(), StationId = other.Id, Code = "T1", Name = "Terminal 1", IsActive = true,
                CreatedAt = stamp, UpdatedAt = stamp,
            };
            setup.Add(otherTerminal);
            await setup.SaveChangesAsync(ct);

            // The agents the board does not list: by name, Ana is off, Bruno's night shift began the day before, Carla's
            // shift is in the closed terminal (she has no scope in the station: the shift makes her one of it), Diego works
            // at the other station, Elena has no shift and Iris's shift of the day before ended at midnight, as the day
            // begins. Fabio is inactive, Gema's scope ended the day before and Hugo belongs to the other station: none of
            // them is one of the station's agents that day.
            var people = new (string First, string Last, string Number, bool Active, long? Scope, DateOnly? ScopeEnd)[]
            {
                ("Ana", "Ausente", "QA-CE-01", true, station, null),
                ("Bruno", "Nocturno", "QA-CE-02", true, station, null),
                ("Carla", "Cerrada", "QA-CE-03", true, null, null),
                ("Diego", "Viajero", "QA-CE-04", true, station, null),
                ("Elena", "Sinturno", "QA-CE-05", true, station, null),
                ("Fabio", "Inactivo", "QA-CE-06", false, station, null),
                ("Gema", "Pasada", "QA-CE-07", true, station, day.AddDays(-1)),
                ("Hugo", "Ajeno", "QA-CE-08", true, other.Id, null),
                ("Iris", "Medianoche", "QA-CE-09", true, station, null),
            };
            foreach (var (first, last, number, active, scope, scopeEnd) in people)
            {
                var person = new Person
                {
                    PublicId = Guid.CreateVersion7(), FirstName = first, LastName = last, IdentificationType = "Synthetic",
                    IdentificationNumber = number, CreatedAt = stamp, UpdatedAt = stamp,
                };
                setup.Add(person);
                await setup.SaveChangesAsync(ct);
                var agent = new RampAgent
                {
                    PublicId = Guid.CreateVersion7(), PersonId = person.Id, EmployeeNumber = number, Category = "Synthetic",
                    HireDate = new DateOnly(2026, 1, 1), IsActive = active, CreatedAt = stamp, UpdatedAt = stamp,
                };
                setup.Add(agent);
                await setup.SaveChangesAsync(ct);
                if (scope is { } stationKey)
                    setup.Add(new RampAgentStationScope
                    {
                        RampAgentId = agent.Id, StationId = stationKey, ValidFrom = new DateOnly(2026, 1, 1), ValidTo = scopeEnd,
                    });
                agents[number] = agent.Id;
            }
            setup.AvailabilityRequests.Add(new AvailabilityRequest
            {
                PublicId = Guid.CreateVersion7(), RampAgentId = agents["QA-CE-01"], StartsOn = day, EndsOn = day.AddDays(1),
                Type = AvailabilityRequestType.DayOff, Status = AvailabilityRequestStatus.Approved, Reason = "Vacaciones",
                RequestedAt = stamp, ResolvedAt = stamp, CreatedAt = stamp, UpdatedAt = stamp,
            });
            var position = await setup.OperationalPositions.Where(item => item.Code == "RAMP-AGENT").Select(item => item.Id)
                .SingleAsync(ct);
            setup.ShiftAssignments.Add(new ShiftAssignment
            {
                PublicId = Guid.CreateVersion7(), RampAgentId = agents["QA-CE-04"], StationId = other.Id,
                TerminalId = otherTerminal.Id, OperationalPositionId = position, WorkDate = day,
                StartsAtLocal = new TimeOnly(7, 0), EndsAtLocal = new TimeOnly(15, 0), Block = ShiftBlock.Morning,
                CreatedAt = stamp, UpdatedAt = stamp,
            });
            await setup.SaveChangesAsync(ct);
        }
        await AddRampShiftAsync(connection, riley, day, "A", 6, 18, ct);
        await AddRampShiftAsync(connection, agents["QA-CE-02"], day.AddDays(-1), "A", 22, 6, ct);
        await AddRampShiftAsync(connection, agents["QA-CE-03"], day, "C", 8, 16, ct);
        // «15:00–00:00», one of the shift presets of Planificación, does not run into the day after.
        await AddRampShiftAsync(connection, agents["QA-CE-09"], day.AddDays(-1), "A", 15, 0, ct);
        // Fabio, inactive, keeps a shift: the board lists active agents only.
        await AddRampShiftAsync(connection, agents["QA-CE-06"], day, "A", 8, 16, ct);

        Task<CoverageResult> Read(CoverageReadOptions options) => RunScopedAsync(provider, services => services
            .GetRequiredService<IPositionCoverageStore>().ReadAsync(SeededOccAccount, SeededPujStation, day, options, ct));

        // The plain board, as an AVIAM Web deployed before reads it, knows none of it.
        var plain = (await Read(new CoverageReadOptions())).Board!;
        Assert.Null(plain.UnavailableAgents);
        Assert.All(plain.Stands, stand => Assert.Null(stand.RequiredPermits));
        Assert.All(plain.Agents, agent => Assert.Null(agent.Eligibility));

        var board = (await Read(new CoverageReadOptions(IncludeEligibility: true))).Board!;
        // The stands: what each requires, by code, with the name «Le falta: …» shows; nothing is an empty list.
        CoverageStandData Stand(string code) => Assert.Single(board.Stands, item => item.Code == code);
        Assert.Equal([new RequiredPermitFact("ZONA-RESTRINGIDA", "Carnet de zona restringida")], Stand("A01").RequiredPermits!);
        Assert.Equal([new RequiredPermitFact(PermitDocumentTypes.RampDriverLicense, "Licencia de conducir en rampa")],
            Stand("A02").RequiredPermits!);
        Assert.Empty(Stand("B01").RequiredPermits!);

        // Riley: the latest cycle of each permit type, current or not, by code; the expiries; the scope of the day.
        var listed = Assert.Single(board.Agents, item => item.AgentId == RileyProfile);
        var eligibility = listed.Eligibility!;
        Assert.Equal(
        [
            new CoverageAgentPermitData(PermitDocumentTypes.AirportId, "Carnet aeroportuario", new DateOnly(2026, 1, 1),
                new DateOnly(2099, 12, 31)),
            new CoverageAgentPermitData(PermitDocumentTypes.RampDriverLicense, "Licencia de conducir en rampa",
                new DateOnly(2026, 1, 1), new DateOnly(2099, 12, 31)),
            new CoverageAgentPermitData("ZONA-RESTRINGIDA", "Carnet de zona restringida", new DateOnly(2025, 1, 1),
                day.AddDays(-1)),
        ], eligibility.Permits);
        Assert.Equal<DateOnly?>(new DateOnly(2099, 12, 31), eligibility.AirportPermitValidUntil);
        Assert.Equal<DateOnly?>(new DateOnly(2099, 12, 31), eligibility.DriverLicenseValidUntil);
        // The bridge qualification still counts on the day it ends; a window into the next day would not.
        Assert.Equal<DateOnly?>(day, eligibility.BridgeQualificationValidUntil);
        Assert.True(listed.HasBridgeQualification);
        // The scope in B ended the day before: only A.
        var terminalA = await TerminalAsync(connection, "A", ct);
        Assert.Equal([terminalA], eligibility.TerminalIds);

        // Who the board does not list, by name, with why; Riley is listed, and Fabio, Gema and Hugo are not the station's.
        var unavailable = board.UnavailableAgents!;
        Assert.DoesNotContain(unavailable, item => item.AgentId == RileyProfile);
        var mine = unavailable.Where(item => item.EmployeeNumber.StartsWith("QA-CE-", StringComparison.Ordinal)).ToArray();
        Assert.Equal(["QA-CE-01", "QA-CE-02", "QA-CE-03", "QA-CE-04", "QA-CE-05", "QA-CE-09"],
            mine.Select(item => item.EmployeeNumber));
        Assert.Equal(
        [
            CoverageUnavailableReasons.Absent, CoverageUnavailableReasons.PreviousDayShift,
            CoverageUnavailableReasons.TerminalInactive, CoverageUnavailableReasons.OtherStation,
            CoverageUnavailableReasons.NoShift, CoverageUnavailableReasons.NoShift,
        ], mine.Select(item => item.Reason));
        Assert.Equal("Ana Ausente", mine[0].Name);
        Assert.Null(mine[0].ShiftStartsAt);
        // Bruno's night shift: 22:00 of the day before to 06:00, in terminal A.
        Assert.Equal<DateTimeOffset?>(LocalAt(day.AddDays(-1), 22), mine[1].ShiftStartsAt);
        Assert.Equal<DateTimeOffset?>(LocalAt(day, 6), mine[1].ShiftEndsAt);
        Assert.Equal("A", mine[1].TerminalCode);
        Assert.Null(mine[1].StationCode);
        // Carla's shift of the day, in the closed terminal C.
        Assert.Equal<DateTimeOffset?>(LocalAt(day, 8), mine[2].ShiftStartsAt);
        Assert.Equal<DateTimeOffset?>(LocalAt(day, 16), mine[2].ShiftEndsAt);
        Assert.Equal("C", mine[2].TerminalCode);
        // Diego works at a station OCC has no scope in: it is not named, nor its shift.
        Assert.Null(mine[3].StationCode);
        Assert.Null(mine[3].ShiftStartsAt);
        Assert.Null(mine[3].ShiftEndsAt);
        Assert.Null(mine[3].TerminalCode);
        Assert.Null(mine[4].ShiftStartsAt);
        Assert.Null(mine[4].TerminalCode);
        // Iris's shift of the day before is not given as the reason.
        Assert.Null(mine[5].ShiftStartsAt);
        Assert.Null(mine[5].TerminalCode);

        // With a scope in that station, OCC reads its code.
        await using (var grant = CreateContext(connection))
        {
            var account = await grant.Users.Where(user => user.PublicId == SeededOccAccount).Select(user => user.Id)
                .SingleAsync(ct);
            var station = await grant.Stations.Where(item => item.PublicId == otherStation).Select(item => item.Id)
                .SingleAsync(ct);
            grant.AccountStationScopes.Add(new AccountStationScope { AccountId = account, StationId = station, GrantedAt = stamp });
            await grant.SaveChangesAsync(ct);
        }
        var named = Assert.Single((await Read(new CoverageReadOptions(IncludeEligibility: true))).Board!.UnavailableAgents!,
            item => item.EmployeeNumber == "QA-CE-04");
        Assert.Equal("XQS", named.StationCode);
        Assert.Null(named.ShiftStartsAt);

        // The rules agree with what the board said: A01 refuses Riley (his custom permit expired), A02 admits him (his
        // licence is current), and the command's board knows none of it.
        Task<CoverageResult> Cover(string code) => RunScopedAsync(provider, services => services
            .GetRequiredService<IPositionCoverageStore>().CreateAsync(SeededOccAccount, SeededPujStation,
                new CreateCoverageInput(RileyProfile, terminalA, [Stand(code).StandId], day, LocalAt(day, 8), LocalAt(day, 9),
                    null, null, false), Guid.NewGuid(), ct));
        Assert.Equal(["required_permit_missing"], (await Cover("A01")).Reasons);
        var created = await Cover("A02");
        Assert.True(created.Failure is null, string.Join(",", created.Reasons));
        Assert.Null(created.Board!.UnavailableAgents);
        Assert.All(created.Board.Stands, stand => Assert.Null(stand.RequiredPermits));
        Assert.All(created.Board.Agents, agent => Assert.Null(agent.Eligibility));
    }
}
