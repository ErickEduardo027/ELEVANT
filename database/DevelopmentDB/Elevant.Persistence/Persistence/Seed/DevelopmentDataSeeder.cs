using System.Data;
using System.Linq.Expressions;
using Elevant.Domain.Entities;
using Elevant.Domain.Entities.Commercial;
using Elevant.Domain.Entities.Identity;
using Elevant.Domain.Entities.Operations;
using Elevant.Domain.Entities.Reference;
using Elevant.Domain.Entities.Workforce;
using Elevant.Domain.Enumerations;
using Elevant.Infrastructure.Identity;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Elevant.Infrastructure.Persistence.Seed;

/// <summary>Creates deterministic, synthetic fixtures in a marked Development database.</summary>
public sealed class DevelopmentDataSeeder(ElevantDbContext context)
{
    private static readonly DateTimeOffset FixtureInstant = new(2026, 8, 17, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateOnly FixtureDate = new(2026, 8, 18);
    private static readonly DateOnly SecondFixtureDate = new(2026, 8, 19);
    /// <summary>Checklist rows of AVIAM's «Reporte de Vuelo» (F-OCC-AVL-6.2.12/A9, rev. 2), literal (ADR-0031).</summary>
    private static readonly ChecklistFixtureItem[] FlightReportChecklistItems =
    [
        new("ARR-01", "Llegada de aeronave", "Limpieza del área de estacionamiento antes de la llegada de la aeronave"),
        new("ARR-02", "Llegada de aeronave", "Recogida de objetos extraños (FOD) en el área"),
        new("ARR-03", "Llegada de aeronave", "Puntualidad del personal asignado antes de la llegada de la aeronave"),
        new("ARR-04", "Llegada de aeronave", "Calzos, varas y focos de señales direccionales disponibles en el área"),
        new("ARR-05", "Llegada de aeronave", "Mínimo 1 escalera de embarque y desembarque disponible en el área"),
        new("ARR-06", "Llegada de aeronave", "Conos de seguridad disponibles en el área"),
        new("ARR-07", "Llegada de aeronave", "Uso del uniforme, chaleco reflectivo, calzado y protector de oídos de los agentes de rampa"),
        new("ARR-08", "Llegada de aeronave", "Calzos y frenos puestos correctamente a los vehículos y equipos de rampa"),
        new("ARR-09", "Llegada de aeronave", "Cumplimiento a las tres paradas de seguridad, control de velocidad y uso de guía y procedimientos círculo de seguridad"),
        new("ARR-10", "Llegada de aeronave", "Los extintores están libres de obstáculos y en buen estado"),
        new("PUSH-11", "Retroempuje de aeronave", "Puntualidad del personal asignado para el retroempuje de la aeronave"),
        new("PUSH-12", "Retroempuje de aeronave", "Los paneles y puertas de la aeronave están cerradas y aseguradas"),
        new("PUSH-13", "Retroempuje de aeronave", "Área libre de personal, equipos y FOD antes del encendido de los motores"),
        new("PUSH-14", "Retroempuje de aeronave", "Tractor de retroempuje disponible en el área"),
        new("PUSH-15", "Retroempuje de aeronave", "Inspección de la barra de remolque"),
        new("PUSH-16", "Retroempuje de aeronave", "El pasador de seguridad esté insertado en el tren delantero"),
        new("PUSH-17", "Retroempuje de aeronave", "Inserción de la barra de remolque"),
        new("PUSH-18", "Retroempuje de aeronave", "Retiro de los calzos"),
        new("PUSH-19", "Retroempuje de aeronave", "Retiro de los conos"),
        new("PUSH-20", "Retroempuje de aeronave", "Retiro del pasador de seguridad por el mecánico en el área de carreteo"),
        new("PUSH-21", "Retroempuje de aeronave", "Colocación de conos y calzos en su posición correspondiente"),
    ];

    private static readonly ChecklistFixtureItem[] TurnaroundChecklistV2Items =
    [
        new("PREUSE-EXTERIOR", "Chequeo preuso", "Exterior completo del puente"),
        new("PREUSE-SERVICE-STAIR", "Chequeo preuso", "Escalera de servicio"),
        new("PREUSE-BAGGAGE-SLIDE", "Chequeo preuso", "Tobogán de equipaje"),
        new("PREUSE-CABLES-HOSES", "Chequeo preuso", "Cables y mangueras en posición"),
        new("PREUSE-INTERIOR", "Chequeo preuso", "Interior completo del puente"),
        new("PREUSE-AUTOLEVEL", "Chequeo preuso", "Prueba del autonivelador"),
        new("PREUSE-LAMP-TEST", "Chequeo preuso", "Botón de prueba de lámparas"),
        new("PREUSE-LIGHTS", "Chequeo preuso", "Luces del puente"),
        new("PREUSE-SAFETY-CHAIN", "Chequeo preuso", "Cadena de seguridad"),
        new("PREUSE-SLIDING-DOOR", "Chequeo preuso", "Puerta corrediza del puente"),
        new("PREUSE-EXTEND-RETRACT", "Chequeo preuso", "Extender y retraer puente"),
        new("PREUSE-RAISE-LOWER", "Chequeo preuso", "Subida y bajada del puente"),
        new("PREUSE-CABIN-ROTATION", "Chequeo preuso", "Giro izquierdo y derecho de cabina"),
        new("ARRIVAL-CANOPY", "Antes de la llegada", "Canopy retraído"),
        new("ARRIVAL-AUTOLEVEL", "Antes de la llegada", "Autonivelador retraído"),
        new("ARRIVAL-LAMP-TEST", "Antes de la llegada", "Botón de prueba de lámparas"),
        new("ARRIVAL-LIGHTS", "Antes de la llegada", "Luces encendidas"),
        new("ARRIVAL-PARKING", "Antes de la llegada", "Puente en posición de parqueo"),
        new("ARRIVAL-AIRCRAFT-LEVEL", "Antes de la llegada", "Nivelar puente al tipo de avión"),
        new("ARRIVAL-CABLES-HOSES", "Antes de la llegada", "Cables y mangueras en posición"),
        new("ARRIVAL-EQUIPMENT-CLEAR", "Antes de la llegada", "Equipos fuera del alcance del puente"),
        new("ARRIVAL-CHAIN", "Antes de la llegada", "Cadena en posición"),
        new("ARRIVAL-ROLLING-DOOR", "Antes de la llegada", "Puerta enrollable abierta"),
        new("ARRIVAL-RAMP-CONFIRM", "Antes de la llegada", "Confirmación de rampa"),
        new("ARRIVAL-BELL", "Antes de la llegada", "Sonar timbre del puente"),
        new("ARRIVAL-DOCK", "Antes de la llegada", "Mover puente al avión"),
        new("DEPARTURE-RAMP-CONFIRM", "Antes de la salida", "Confirmación de rampa"),
        new("DEPARTURE-GPU-OFF", "Antes de la salida", "Cable GPU desactivado"),
        new("DEPARTURE-AIR-HOSE-OFF", "Antes de la salida", "Manguera de aire desactivada"),
        new("DEPARTURE-GPU-CABLES", "Antes de la salida", "Subida y bajada de cables GPU"),
        new("DEPARTURE-BUMPERS", "Antes de la salida", "Gomas perpendiculares al avión"),
        new("DEPARTURE-AIRCRAFT-DOOR", "Antes de la salida", "Puerta del avión cerrada"),
        new("DEPARTURE-AUTOLEVEL", "Antes de la salida", "Retraer autonivelador"),
        new("DEPARTURE-CANOPY", "Antes de la salida", "Retraer canopy"),
        new("DEPARTURE-BELL", "Antes de la salida", "Sonar timbre del puente"),
        new("DEPARTURE-UNDOCK", "Antes de la salida", "Retirar el puente"),
        new("POSTDEPARTURE-BELL", "Después de la salida", "Sonar timbre del puente"),
        new("POSTDEPARTURE-CABIN", "Después de la salida", "Girar cabina a posición"),
        new("POSTDEPARTURE-PARKING", "Después de la salida", "Posicionar puente en parqueo"),
        new("POSTDEPARTURE-CHAIN", "Después de la salida", "Cadena en posición"),
        new("POSTDEPARTURE-ROLLING-DOOR", "Después de la salida", "Cerrar puerta enrollable"),
        new("POSTDEPARTURE-A320-LEVEL", "Después de la salida", "Nivelar puente al A320"),
        new("POSTDEPARTURE-KEY-OFF", "Después de la salida", "Colocar llave en OFF"),
        new("POSTDEPARTURE-KEY-STORED", "Después de la salida", "Quitar y guardar llave"),
        new("POSTDEPARTURE-LIGHTS-OFF", "Después de la salida", "Apagar luces del puente"),
    ];

    public async Task SeedAsync(
        DevelopmentAccountPasswords accountPasswords,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(accountPasswords);

        await DatabaseInstanceVerifier.RequireEnvironmentAsync(context, "Development", cancellationToken);

        var strategy = context.Database.CreateExecutionStrategy();
        await strategy.ExecuteAsync(async () =>
        {
            await using var transaction = await context.Database.BeginTransactionAsync(
                IsolationLevel.Serializable,
                cancellationToken);

            await SeedInsideTransactionAsync(accountPasswords, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        });
    }

    private async Task SeedInsideTransactionAsync(
        DevelopmentAccountPasswords accountPasswords,
        CancellationToken cancellationToken)
    {
        var aviam = await GetOrAddAsync(
            context.Organizations,
            organization => organization.Code == "AVIAM",
            () => Stamp(new Organization
            {
                Code = "AVIAM",
                LegalName = "AVIAM DEVELOPMENT OPERATOR S.A.",
                DisplayName = "AVIAM",
                Type = OrganizationType.AviamOperator,
                Status = OrganizationStatus.Active,
            }, "10000000-0000-7000-8000-000000000001"),
            cancellationToken);

        var airlineOrganization = await GetOrAddAsync(
            context.Organizations,
            organization => organization.Code == "DEMO-AIR",
            () => Stamp(new Organization
            {
                Code = "DEMO-AIR",
                LegalName = "DEMO AIRLINES TEST ORGANIZATION",
                DisplayName = "Demo Airlines",
                Type = OrganizationType.AirlineCustomer,
                Status = OrganizationStatus.Active,
            }, "10000000-0000-7000-8000-000000000002"),
            cancellationToken);

        var puj = await GetOrAddAsync(
            context.Airports,
            airport => airport.IataCode == "PUJ",
            () => Stamp(new Airport
            {
                IataCode = "PUJ",
                IcaoCode = "MDPC",
                Name = "Aeropuerto Internacional de Punta Cana",
                City = "Punta Cana",
                CountryCode = "DO",
            }, "20000000-0000-7000-8000-000000000001"),
            cancellationToken);

        var mia = await GetOrAddAsync(
            context.Airports,
            airport => airport.IataCode == "MIA",
            () => Stamp(new Airport
            {
                IataCode = "MIA",
                IcaoCode = "KMIA",
                Name = "Aeropuerto Internacional de Miami",
                City = "Miami",
                CountryCode = "US",
            }, "20000000-0000-7000-8000-000000000002"),
            cancellationToken);

        var station = await GetOrAddAsync(
            context.Stations,
            item => item.Code == "PUJ",
            () => Stamp(new Station
            {
                AirportId = puj.Id,
                Code = "PUJ",
                Name = "AVIAM Punta Cana",
                IanaTimeZone = "America/Santo_Domingo",
                IsActive = true,
            }, "20000000-0000-7000-8000-000000000003"),
            cancellationToken);

        var terminal = await GetOrAddAsync(
            context.Terminals,
            item => item.StationId == station.Id && item.Code == "A",
            () => Stamp(new Terminal
            {
                StationId = station.Id,
                Code = "A",
                Name = "Terminal A",
                IsActive = true,
                MaxStandsPerAgent = 3,
            }, "20000000-0000-7000-8000-000000000004"),
            cancellationToken);

        var stand = await GetOrAddAsync(
            context.Stands,
            item => item.StationId == station.Id && item.Code == "A01",
            () => Stamp(new Stand
            {
                StationId = station.Id,
                TerminalId = terminal.Id,
                Code = "A01",
                StandType = "Contact",
                IsActive = true,
            }, "20000000-0000-7000-8000-000000000005"),
            cancellationToken);

        var secondStand = await GetOrAddAsync(
            context.Stands,
            item => item.StationId == station.Id && item.Code == "A02",
            () => Stamp(new Stand
            {
                StationId = station.Id,
                TerminalId = terminal.Id,
                Code = "A02",
                StandType = "Contact",
                IsActive = true,
            }, "20000000-0000-7000-8000-000000000011"),
            cancellationToken);

        var baggageService = await GetOrAddAsync(
            context.ServiceDefinitions,
            service => service.Code == "BAGGAGE",
            () => Stamp(new ServiceDefinition
            {
                Code = "BAGGAGE",
                Name = "Manejo de equipaje",
                Description = "Carga, descarga y traslado del equipaje de bodega entre la aeronave y la terminal.",
                DefaultBillingUnit = "operation",
                IsActive = true,
            }, "20000000-0000-7000-8000-000000000006"),
            cancellationToken);

        var passengerBridgeService = await GetOrAddAsync(
            context.ServiceDefinitions,
            service => service.Code == "PASSENGER-BRIDGE",
            () => Stamp(new ServiceDefinition
            {
                Code = "PASSENGER-BRIDGE",
                Name = "Operación de pasarela de abordaje",
                Description = "Acople, operación y retiro de la pasarela de abordaje de pasajeros, verificado en el checklist de rampa.",
                DefaultBillingUnit = "operation",
                IsActive = true,
            }, DeterministicGuid("service-definition:PASSENGER-BRIDGE").ToString("D")),
            cancellationToken);

        var publicServices = await SeedPublicCommercialCatalogAsync(cancellationToken);

        var gpuType = await GetOrAddAsync(
            context.EquipmentTypes,
            equipment => equipment.Code == "GPU",
            () => Stamp(new EquipmentType
            {
                Code = "GPU",
                Name = "Unidad generadora de energía (GPU)",
                RequiresQualification = true,
                IsActive = true,
            }, "20000000-0000-7000-8000-000000000007"),
            cancellationToken);

        var rampPosition = await GetOrAddAsync(
            context.OperationalPositions,
            position => position.Code == "RAMP-AGENT",
            () => Stamp(new OperationalPosition
            {
                Code = "RAMP-AGENT",
                Name = "Agente de rampa",
                RequiresQualification = false,
                IsActive = true,
            }, "20000000-0000-7000-8000-000000000008"),
            cancellationToken);

        var aircraftType = await GetOrAddAsync(
            context.AircraftTypes,
            type => type.IcaoCode == "A320",
            () => Stamp(new AircraftType
            {
                IcaoCode = "A320",
                IataCode = "320",
                Manufacturer = "Airbus",
                Model = "A320",
                IsActive = true,
                SizeCategory = AircraftSizeCategory.Narrowbody,
                // Airbus's published MTOW of the A320 (ceo): only a new row takes it, the seeder never updates one.
                MtowKg = 78_000,
            }, "20000000-0000-7000-8000-000000000009"),
            cancellationToken);

        await SeedPositionCoverageExampleAsync(station.Id, cancellationToken);

        var airline = await GetOrAddAsync(
            context.Airlines,
            item => item.IataCode == "ZZ",
            () => Stamp(new Airline
            {
                OrganizationId = airlineOrganization.Id,
                IataCode = "ZZ",
                IcaoCode = "DZZ",
                Name = "Demo Airlines",
                IsActive = true,
            }, "20000000-0000-7000-8000-000000000010"),
            cancellationToken);

        var adminPerson = await SeedPersonAsync(
            "30000000-0000-7000-8000-000000000001",
            "Alejandro",
            "Ortiz",
            "admin.occ@dev.elevant.test",
            "DEV-ADMIN-001",
            cancellationToken);
        var agentPerson = await SeedPersonAsync(
            "30000000-0000-7000-8000-000000000002",
            "Rubén",
            "Ramírez",
            "ramp.agent@dev.elevant.test",
            "DEV-AGENT-001",
            cancellationToken);
        var clientPerson = await SeedPersonAsync(
            "30000000-0000-7000-8000-000000000003",
            "Carolina",
            "Espinal",
            "airline.client@dev.elevant.test",
            "DEV-CLIENT-001",
            cancellationToken);
        var humanResourcesPerson = await SeedPersonAsync(
            "30000000-0000-7000-8000-000000000004",
            "Camila",
            "Duarte",
            "gestion.humana@dev.elevant.test",
            "DEV-HR-001",
            cancellationToken);
        var contractsPerson = await SeedPersonAsync(
            "30000000-0000-7000-8000-000000000005",
            "Daniela",
            "Contreras",
            "contratos@dev.elevant.test",
            "DEV-CONTRACTS-001",
            cancellationToken);
        var financePerson = await SeedPersonAsync(
            "30000000-0000-7000-8000-000000000006",
            "Sofía",
            "Fernández",
            "finanzas@dev.elevant.test",
            "DEV-FINANCE-001",
            cancellationToken);
        Person? superAdminPerson = null;
        if (accountPasswords.SuperAdministrator is not null)
            superAdminPerson = await SeedPersonAsync(
                "30000000-0000-7000-8000-000000000007", "Ariana", "Gómez",
                "super.admin@dev.elevant.test", "DEV-SUPERADMIN-001", cancellationToken);

        var adminRole = await SeedRoleAsync("Admin OCC", "ADMIN_OCC", PortalKind.BackOffice, "admin_occ", cancellationToken);
        var agentRole = await SeedRoleAsync("Agente de rampa", "RAMP_AGENT", PortalKind.RampMobileApp, "ramp_agent", cancellationToken);
        var clientRole = await SeedRoleAsync("Airline Client", "AIRLINE_CLIENT", PortalKind.AirlinePortal, "airline_client", cancellationToken);
        var humanResourcesRole = await SeedRoleAsync("Gestión Humana", "GESTION_HUMANA", PortalKind.BackOffice, "human_resources", cancellationToken);
        var contractsRole = await SeedRoleAsync("Contratos", "CONTRATOS", PortalKind.BackOffice, "contracts", cancellationToken);
        var financeRole = await SeedRoleAsync("Finanzas", "FINANZAS", PortalKind.BackOffice, "finance", cancellationToken);
        var superAdminRole = await SeedRoleAsync("Superadministrador", "SUPERADMIN", PortalKind.BackOffice, "superadmin", cancellationToken);

        var permissionCodes = new[]
        {
            "commercial.catalog.read", "commercial.catalog.write",
            "commercial.catalog.create", "commercial.catalog.edit", "commercial.catalog.full",
            "commercial.requests.read", "commercial.requests.write",
            "commercial.requests.edit", "commercial.requests.full",
            "commercial.service_closures.read", "commercial.service_closures.request",
            "commercial.service_closures.decide", "commercial.service_closures.reopen",
            "iam.users.read", "iam.users.write", "iam.roles.read", "iam.roles.write",
            "iam.settings.read", "iam.settings.write",
        };
        foreach (var code in permissionCodes)
        {
            var permission = await GetOrAddAsync(context.Permissions,
                item => item.Code == code,
                () => new PermissionDefinition
                {
                    PublicId = DeterministicGuid($"permission:{code}"),
                    Code = code,
                    Name = code,
                    Description = "Acceso del módulo de gobernanza comercial.",
                }, cancellationToken);
            await EnsureRolePermissionAsync(superAdminRole.Id, permission.Id, cancellationToken);
            if (code.StartsWith("commercial.", StringComparison.Ordinal) &&
                code != "commercial.service_closures.request")
                await EnsureRolePermissionAsync(contractsRole.Id, permission.Id, cancellationToken);
            if (code is "commercial.service_closures.read" or
                "commercial.service_closures.request")
                await EnsureRolePermissionAsync(adminRole.Id, permission.Id, cancellationToken);
        }

        var adminAccount = await SeedAccountAsync(adminPerson, accountPasswords.AdminOcc, "40000000-0000-7000-8000-000000000001", cancellationToken);
        var agentAccount = await SeedAccountAsync(agentPerson, accountPasswords.RampAgent, "40000000-0000-7000-8000-000000000002", cancellationToken);
        var clientAccount = await SeedAccountAsync(clientPerson, accountPasswords.AirlineClient, "40000000-0000-7000-8000-000000000003", cancellationToken);
        var humanResourcesAccount = await SeedAccountAsync(humanResourcesPerson, accountPasswords.HumanResources, "40000000-0000-7000-8000-000000000004", cancellationToken);
        var contractsAccount = await SeedAccountAsync(contractsPerson, accountPasswords.Contracts, "40000000-0000-7000-8000-000000000005", cancellationToken, mustChangePasswordInitially: true);
        var financeAccount = await SeedAccountAsync(financePerson, accountPasswords.Finance, "40000000-0000-7000-8000-000000000006", cancellationToken, mustChangePasswordInitially: true);
        ApplicationUser? superAdminAccount = null;
        if (superAdminPerson is not null)
            superAdminAccount = await SeedAccountAsync(superAdminPerson,
                accountPasswords.SuperAdministrator!, "40000000-0000-7000-8000-000000000007",
                cancellationToken, mustChangePasswordInitially: true);

        await EnsureUserRoleAsync(adminAccount.Id, adminRole.Id, cancellationToken);
        await EnsureUserRoleAsync(agentAccount.Id, agentRole.Id, cancellationToken);
        await EnsureUserRoleAsync(clientAccount.Id, clientRole.Id, cancellationToken);
        await EnsureUserRoleAsync(humanResourcesAccount.Id, humanResourcesRole.Id, cancellationToken);
        await EnsureUserRoleAsync(contractsAccount.Id, contractsRole.Id, cancellationToken);
        await EnsureUserRoleAsync(financeAccount.Id, financeRole.Id, cancellationToken);
        if (superAdminAccount is not null)
            await EnsureUserRoleAsync(superAdminAccount.Id, superAdminRole.Id, cancellationToken);
        await EnsureMembershipAsync(adminAccount.Id, aviam.Id, MembershipKind.InternalStaff, "Administrador OCC", cancellationToken);
        await EnsureMembershipAsync(agentAccount.Id, aviam.Id, MembershipKind.InternalStaff, "Agente de rampa", cancellationToken);
        await EnsureMembershipAsync(clientAccount.Id, airlineOrganization.Id, MembershipKind.AirlineClient, "Contacto de operaciones", cancellationToken);
        await EnsureMembershipAsync(humanResourcesAccount.Id, aviam.Id, MembershipKind.InternalStaff, "Gestión Humana", cancellationToken);
        await EnsureMembershipAsync(contractsAccount.Id, aviam.Id, MembershipKind.InternalStaff, "Contratos", cancellationToken);
        await EnsureMembershipAsync(financeAccount.Id, aviam.Id, MembershipKind.InternalStaff, "Finanzas", cancellationToken);
        if (superAdminAccount is not null)
            await EnsureMembershipAsync(superAdminAccount.Id, aviam.Id,
                MembershipKind.InternalStaff, "Gobernanza", cancellationToken);
        await EnsureAccountStationScopeAsync(adminAccount.Id, station.Id, cancellationToken);
        await EnsureAccountStationScopeAsync(agentAccount.Id, station.Id, cancellationToken);
        await EnsureAccountStationScopeAsync(humanResourcesAccount.Id, station.Id, cancellationToken);
        await EnsureAccountStationScopeAsync(contractsAccount.Id, station.Id, cancellationToken);
        await EnsureAccountStationScopeAsync(financeAccount.Id, station.Id, cancellationToken);
        await EnsureDepartmentAssignmentAsync(adminAccount.Id, DepartmentAssignmentKind.Administrator, Department.Operations,
            "43000000-0000-7000-8000-000000000001", cancellationToken);
        await EnsureDepartmentAssignmentAsync(agentAccount.Id, DepartmentAssignmentKind.Member, Department.Operations,
            "43000000-0000-7000-8000-000000000002", cancellationToken);
        await EnsureDepartmentAssignmentAsync(humanResourcesAccount.Id, DepartmentAssignmentKind.Administrator, Department.HumanResources,
            "43000000-0000-7000-8000-000000000004", cancellationToken);
        await EnsureDepartmentAssignmentAsync(contractsAccount.Id, DepartmentAssignmentKind.Administrator, Department.Contracts,
            "43000000-0000-7000-8000-000000000005", cancellationToken);
        await EnsureDepartmentAssignmentAsync(financeAccount.Id, DepartmentAssignmentKind.Administrator, Department.Finance,
            "43000000-0000-7000-8000-000000000006", cancellationToken);
        if (superAdminAccount is not null)
            await EnsureDepartmentAssignmentAsync(superAdminAccount.Id, DepartmentAssignmentKind.SuperAdministrator, null,
                "43000000-0000-7000-8000-000000000007", cancellationToken);

        var rampAgent = await GetOrAddAsync(
            context.RampAgents,
            agent => agent.EmployeeNumber == "DEV-RA-001",
            () => Stamp(new RampAgent
            {
                PersonId = agentPerson.Id,
                EmployeeNumber = "DEV-RA-001",
                Category = "Development",
                HireDate = new DateOnly(2026, 1, 1),
                IsActive = true,
            }, "50000000-0000-7000-8000-000000000001"),
            cancellationToken);

        await EnsureAgentScopesAsync(rampAgent.Id, station.Id, terminal.Id, cancellationToken);
        await SeedEmployeesAsync(humanResourcesAccount.Id, financeAccount.Id, station.Id,
            [
                (adminPerson, "DEV-EMP-OCC-001", Department.Operations, "Coordinador OCC"),
                (agentPerson, "DEV-RA-001", Department.Operations, "Agente de rampa"),
                (humanResourcesPerson, "DEV-EMP-HR-001", Department.HumanResources, "Analista de Gestión Humana"),
                (contractsPerson, "DEV-EMP-CON-001", Department.Contracts, "Analista comercial"),
                (financePerson, "DEV-EMP-FIN-001", Department.Finance, "Analista de facturación"),
                .. superAdminPerson is null ? Array.Empty<(Person, string, Department, string)>()
                    : [(superAdminPerson, "DEV-EMP-TI-001", Department.HumanResources, "Analista de Gestión Humana")],
            ], cancellationToken);
        await GetOrAddAsync(
            context.QualificationCycles,
            cycle => cycle.RampAgentId == rampAgent.Id && cycle.EquipmentTypeId == gpuType.Id && cycle.CycleNumber == 1,
            () => Stamp(new QualificationCycle
            {
                RampAgentId = rampAgent.Id,
                EquipmentTypeId = gpuType.Id,
                CycleNumber = 1,
                TrainingDate = new DateOnly(2026, 1, 2),
                ObtainedOn = new DateOnly(2026, 1, 3),
                ExpiresOn = new DateOnly(2099, 12, 31),
                CertifyingEntity = "Synthetic Training Center",
                InstructorName = "Development Instructor",
                IsCurrent = true,
            }, "50000000-0000-7000-8000-000000000002"),
            cancellationToken);

        await SeedPermitAsync(rampAgent.Id, PermitDocumentTypes.AirportId, "DEV-AIRPORT-ID", "50000000-0000-7000-8000-000000000003", cancellationToken);
        await SeedPermitAsync(rampAgent.Id, PermitDocumentTypes.RampDriverLicense, "DEV-RAMP-LICENSE", "50000000-0000-7000-8000-000000000004", cancellationToken);

        await GetOrAddAsync(
            context.ShiftAssignments,
            shift => shift.RampAgentId == rampAgent.Id && shift.WorkDate == FixtureDate,
            () => Stamp(new ShiftAssignment
            {
                RampAgentId = rampAgent.Id,
                StationId = station.Id,
                TerminalId = terminal.Id,
                OperationalPositionId = rampPosition.Id,
                WorkDate = FixtureDate,
                StartsAtLocal = new TimeOnly(6, 0),
                EndsAtLocal = new TimeOnly(14, 0),
                Block = ShiftBlock.Morning,
            }, "50000000-0000-7000-8000-000000000005"),
            cancellationToken);

        await GetOrAddAsync(
            context.ShiftAssignments,
            shift => shift.RampAgentId == rampAgent.Id && shift.WorkDate == SecondFixtureDate,
            () => Stamp(new ShiftAssignment
            {
                RampAgentId = rampAgent.Id,
                StationId = station.Id,
                TerminalId = terminal.Id,
                OperationalPositionId = rampPosition.Id,
                WorkDate = SecondFixtureDate,
                StartsAtLocal = new TimeOnly(6, 0),
                EndsAtLocal = new TimeOnly(14, 0),
                Block = ShiftBlock.Morning,
            }, "50000000-0000-7000-8000-000000000006"),
            cancellationToken);

        var serviceRequest = await GetOrAddAsync(
            context.ServiceRequests,
            request => request.RequestCode == "DEV-REQ-0001",
            () => Stamp(new ServiceRequest
            {
                RequestCode = "DEV-REQ-0001",
                AirlineId = airline.Id,
                RequestedAirlineName = airline.Name,
                Type = CommercialRequestType.Affiliation,
                Status = CommercialRequestStatus.Approved,
                ContactName = "Carolina Espinal",
                ContactEmail = clientPerson.PrimaryEmail!,
                SubmittedAt = FixtureInstant.AddDays(-30),
                ReviewedAt = FixtureInstant.AddDays(-29),
                ReviewedByAccountId = adminAccount.Id,
                ProvisionedAccountId = clientAccount.Id,
            }, "60000000-0000-7000-8000-000000000001"),
            cancellationToken);

        var contract = await GetOrAddAsync(
            context.Contracts,
            item => item.ContractCode == "DEV-CONTRACT-0001",
            () => Stamp(new Contract
            {
                AirlineId = airline.Id,
                OriginatingServiceRequestId = serviceRequest.Id,
                ContractCode = "DEV-CONTRACT-0001",
                Status = ContractStatus.Active,
                SignedOn = new DateOnly(2026, 1, 1),
            }, "60000000-0000-7000-8000-000000000002"),
            cancellationToken);

        var contractVersion = await GetOrAddAsync(
            context.ContractVersions,
            version => version.ContractId == contract.Id && version.VersionNumber == 1,
            () => Stamp(new ContractVersion
            {
                ContractId = contract.Id,
                VersionNumber = 1,
                Status = ContractVersionStatus.Approved,
                ValidFrom = new DateOnly(2026, 1, 1),
                ValidTo = new DateOnly(2099, 12, 31),
                CurrencyCode = "USD",
                Terms = "Synthetic Development contract. Not legally binding.",
                ApprovedAt = FixtureInstant.AddDays(-28),
                ApprovedByAccountId = adminAccount.Id,
            }, "60000000-0000-7000-8000-000000000003"),
            cancellationToken);

        await EnsureContractStationAsync(contractVersion.Id, station.Id, cancellationToken);
        var rate = await GetOrAddAsync(
            context.ContractServiceRates,
            item => item.ContractVersionId == contractVersion.Id && item.ServiceDefinitionId == baggageService.Id,
            () => Stamp(new ContractServiceRate
            {
                ContractVersionId = contractVersion.Id,
                ServiceDefinitionId = baggageService.Id,
                BillingUnit = "operation",
                UnitPrice = 125.50m,
                MinimumQuantity = 1m,
            }, "60000000-0000-7000-8000-000000000004"),
            cancellationToken);
        var passengerBridgeRate = await GetOrAddAsync(
            context.ContractServiceRates,
            item => item.ContractVersionId == contractVersion.Id &&
                item.ServiceDefinitionId == passengerBridgeService.Id,
            () => Stamp(new ContractServiceRate
            {
                ContractVersionId = contractVersion.Id,
                ServiceDefinitionId = passengerBridgeService.Id,
                BillingUnit = "operation",
                UnitPrice = 95.00m,
                MinimumQuantity = 1m,
            }, DeterministicGuid("contract-rate:DEV-CONTRACT-0001:PASSENGER-BRIDGE").ToString("D")),
            cancellationToken);
        await SeedFinanceAsync(financeAccount.Id, airline.Id,
            [(baggageService.Id, 130m), (passengerBridgeService.Id, 100m), .. publicServices], cancellationToken);

        var turnaround = await GetOrAddAsync(
            context.Turnarounds,
            item => item.OperationCode == "DEV-TAT-0001",
            () => Stamp(new Turnaround
            {
                OperationCode = "DEV-TAT-0001",
                AirlineId = airline.Id,
                StationId = station.Id,
                OperationDate = FixtureDate,
                AircraftTypeId = aircraftType.Id,
                AircraftRegistration = "HI-DEV",
                CurrentStatus = TurnaroundStatus.Confirmed,
                Source = OperationalDataSource.Internal,
            }, "70000000-0000-7000-8000-000000000001"),
            cancellationToken);

        await SeedFlightLegAsync(turnaround.Id, FlightDirection.Arrival, "ZZ100", mia.Id, puj.Id, FixtureInstant.AddHours(1), "70000000-0000-7000-8000-000000000002", cancellationToken);
        await SeedFlightLegAsync(turnaround.Id, FlightDirection.Departure, "ZZ101", puj.Id, mia.Id, FixtureInstant.AddHours(3), "70000000-0000-7000-8000-000000000003", cancellationToken);
        await GetOrAddAsync(
            context.Set<StandAssignment>(),
            assignment => assignment.TurnaroundId == turnaround.Id && assignment.AssignedTo == null,
            () => Stamp(new StandAssignment
            {
                TurnaroundId = turnaround.Id,
                StandId = stand.Id,
                AssignedFrom = FixtureInstant,
                AssignedByAccountId = adminAccount.Id,
                Reason = "Synthetic Development assignment.",
            }, "70000000-0000-7000-8000-000000000004"),
            cancellationToken);

        var operation = await GetOrAddAsync(
            context.GroundOperations,
            item => item.TurnaroundId == turnaround.Id,
            () => Stamp(new GroundOperation
            {
                TurnaroundId = turnaround.Id,
                CurrentStatus = GroundOperationStatus.Assigned,
                PlannedStartAt = FixtureInstant.AddMinutes(45),
                PlannedEndAt = FixtureInstant.AddHours(2).AddMinutes(30),
            }, "70000000-0000-7000-8000-000000000005"),
            cancellationToken);

        await GetOrAddAsync(
            context.OperationAgentAssignments,
            assignment => assignment.GroundOperationId == operation.Id && assignment.RampAgentId == rampAgent.Id && assignment.ReleasedAt == null,
            () => Stamp(new OperationAgentAssignment
            {
                GroundOperationId = operation.Id,
                RampAgentId = rampAgent.Id,
                OperationalPositionId = rampPosition.Id,
                AssignmentRole = "primary",
                AssignedAt = FixtureInstant,
                AssignedByAccountId = adminAccount.Id,
            }, "70000000-0000-7000-8000-000000000006"),
            cancellationToken);

        await GetOrAddAsync(
            context.OperationServices,
            service => service.GroundOperationId == operation.Id && service.LineNumber == 1,
            () => Stamp(new OperationService
            {
                GroundOperationId = operation.Id,
                LineNumber = 1,
                ServiceDefinitionId = baggageService.Id,
                ContractServiceRateId = rate.Id,
                ContractedQuantity = 1m,
                ExecutedQuantity = 0m,
                BillingUnitSnapshot = rate.BillingUnit,
                UnitPriceSnapshot = rate.UnitPrice,
                CurrencyCodeSnapshot = contractVersion.CurrencyCode,
                CurrentStatus = ServiceExecutionStatus.Planned,
            }, "70000000-0000-7000-8000-000000000007"),
            cancellationToken);

        await GetOrAddAsync(
            context.OperationServices,
            service => service.GroundOperationId == operation.Id && service.LineNumber == 2,
            () => Stamp(new OperationService
            {
                GroundOperationId = operation.Id,
                LineNumber = 2,
                ServiceDefinitionId = passengerBridgeService.Id,
                ContractServiceRateId = passengerBridgeRate.Id,
                ContractedQuantity = 1m,
                ExecutedQuantity = 0m,
                BillingUnitSnapshot = passengerBridgeRate.BillingUnit,
                UnitPriceSnapshot = passengerBridgeRate.UnitPrice,
                CurrencyCodeSnapshot = contractVersion.CurrencyCode,
                CurrentStatus = ServiceExecutionStatus.Planned,
            }, DeterministicGuid("operation-service:DEV-TAT-0001:PASSENGER-BRIDGE").ToString("D")),
            cancellationToken);

        await SeedFlightReportTemplateAsync(adminAccount.Id, cancellationToken);

        var template = await GetOrAddAsync(
            context.Set<ChecklistTemplate>(),
            item => item.Code == "TURNAROUND-BASE",
            () => Stamp(new ChecklistTemplate
            {
                Code = "TURNAROUND-BASE",
                Name = "Turnaround base checklist",
                IsActive = true,
            }, "70000000-0000-7000-8000-000000000008"),
            cancellationToken);
        if (template.PublicId != Guid.Parse("70000000-0000-7000-8000-000000000008") ||
            !string.Equals(template.Code, "TURNAROUND-BASE", StringComparison.Ordinal) ||
            !string.Equals(template.Name, "Turnaround base checklist", StringComparison.Ordinal) ||
            !template.IsActive)
        {
            throw new InvalidOperationException(
                "Synthetic Development checklist template drift was detected.");
        }

        var templateVersion = await GetOrAddAsync(
            context.Set<ChecklistTemplateVersion>(),
            version => version.ChecklistTemplateId == template.Id && version.VersionNumber == 1,
            () => Stamp(new ChecklistTemplateVersion
            {
                ChecklistTemplateId = template.Id,
                VersionNumber = 1,
                Status = ChecklistVersionStatus.Published,
                EffectiveFrom = new DateOnly(2026, 1, 1),
                PublishedAt = FixtureInstant.AddDays(-60),
                PublishedByAccountId = adminAccount.Id,
            }, "70000000-0000-7000-8000-000000000009"),
            cancellationToken);

        await GetOrAddAsync(
            context.Set<ChecklistTemplateItem>(),
            item => item.ChecklistTemplateVersionId == templateVersion.Id && item.ItemCode == "CHOCKS",
            () => Stamp(new ChecklistTemplateItem
            {
                ChecklistTemplateVersionId = templateVersion.Id,
                ItemCode = "CHOCKS",
                SectionName = "Arrival",
                Label = "Wheel chocks positioned",
                SortOrder = 1,
                RequiresNoteWhenNotOk = true,
                IsRequired = true,
            }, "70000000-0000-7000-8000-000000000010"),
            cancellationToken);

        await GetOrAddAsync(
            context.OperationChecklists,
            checklist => checklist.GroundOperationId == operation.Id &&
                checklist.ChecklistTemplateVersionId == templateVersion.Id &&
                checklist.RevisionNumber == 1,
            () => Stamp(new OperationChecklist
            {
                GroundOperationId = operation.Id,
                ChecklistTemplateVersionId = templateVersion.Id,
                Status = ChecklistStatus.NotStarted,
            }, "70000000-0000-7000-8000-000000000011"),
            cancellationToken);

        var templateVersionV2 = await GetOrAddAsync(
            context.Set<ChecklistTemplateVersion>(),
            version => version.ChecklistTemplateId == template.Id && version.VersionNumber == 2,
            () => Stamp(new ChecklistTemplateVersion
            {
                ChecklistTemplateId = template.Id,
                VersionNumber = 2,
                Status = ChecklistVersionStatus.Published,
                EffectiveFrom = FixtureDate,
                PublishedAt = FixtureInstant,
                PublishedByAccountId = adminAccount.Id,
            }, DeterministicGuid("checklist:TURNAROUND-BASE:v2").ToString("D")),
            cancellationToken);
        var expectedTemplateVersionV2Id = DeterministicGuid("checklist:TURNAROUND-BASE:v2");
        if (templateVersionV2.PublicId != expectedTemplateVersionV2Id ||
            templateVersionV2.ChecklistTemplateId != template.Id ||
            templateVersionV2.VersionNumber != 2 ||
            templateVersionV2.Status != ChecklistVersionStatus.Published ||
            templateVersionV2.EffectiveFrom != FixtureDate ||
            templateVersionV2.EffectiveTo is not null ||
            templateVersionV2.PublishedAt != FixtureInstant ||
            templateVersionV2.PublishedByAccountId != adminAccount.Id)
        {
            throw new InvalidOperationException(
                "Synthetic Development checklist template version drift was detected.");
        }

        for (var index = 0; index < TurnaroundChecklistV2Items.Length; index++)
        {
            var fixtureItem = TurnaroundChecklistV2Items[index];
            var templateItem = await GetOrAddAsync(
                context.Set<ChecklistTemplateItem>(),
                item => item.ChecklistTemplateVersionId == templateVersionV2.Id &&
                    item.ItemCode == fixtureItem.Code,
                () => Stamp(new ChecklistTemplateItem
                {
                    ChecklistTemplateVersionId = templateVersionV2.Id,
                    ItemCode = fixtureItem.Code,
                    SectionName = fixtureItem.Section,
                    Label = fixtureItem.Label,
                    SortOrder = index + 1,
                    RequiresNoteWhenNotOk = true,
                    IsRequired = true,
                }, DeterministicGuid($"checklist:TURNAROUND-BASE:v2:{fixtureItem.Code}").ToString("D")),
                cancellationToken);
            var expectedItemId = DeterministicGuid(
                $"checklist:TURNAROUND-BASE:v2:{fixtureItem.Code}");
            if (templateItem.PublicId != expectedItemId ||
                templateItem.ChecklistTemplateVersionId != templateVersionV2.Id ||
                !string.Equals(templateItem.ItemCode, fixtureItem.Code, StringComparison.Ordinal) ||
                !string.Equals(templateItem.SectionName, fixtureItem.Section, StringComparison.Ordinal) ||
                !string.Equals(templateItem.Label, fixtureItem.Label, StringComparison.Ordinal) ||
                templateItem.SortOrder != index + 1 ||
                !templateItem.IsRequired ||
                !templateItem.RequiresNoteWhenNotOk)
            {
                throw new InvalidOperationException(
                    $"Synthetic Development checklist item drift was detected for {fixtureItem.Code}.");
            }
        }

        var templateVersionV2ItemCount = await context.Set<ChecklistTemplateItem>()
            .CountAsync(
                item => item.ChecklistTemplateVersionId == templateVersionV2.Id,
                cancellationToken);
        if (templateVersionV2ItemCount != TurnaroundChecklistV2Items.Length)
        {
            throw new InvalidOperationException(
                "Synthetic Development checklist template contains unexpected items.");
        }

        await GetOrAddAsync(
            context.OperationChecklists,
            checklist => checklist.GroundOperationId == operation.Id &&
                checklist.ChecklistTemplateVersionId == templateVersionV2.Id &&
                checklist.RevisionNumber == 1,
            () => Stamp(new OperationChecklist
            {
                GroundOperationId = operation.Id,
                ChecklistTemplateVersionId = templateVersionV2.Id,
                Status = ChecklistStatus.NotStarted,
            }, DeterministicGuid("checklist:DEV-TAT-0001:v2").ToString("D")),
            cancellationToken);

        var secondTurnaround = await GetOrAddAsync(
            context.Turnarounds,
            item => item.OperationCode == "DEV-TAT-0002",
            () => Stamp(new Turnaround
            {
                OperationCode = "DEV-TAT-0002",
                AirlineId = airline.Id,
                StationId = station.Id,
                OperationDate = SecondFixtureDate,
                AircraftTypeId = aircraftType.Id,
                AircraftRegistration = "HI-DEV2",
                CurrentStatus = TurnaroundStatus.Confirmed,
                Source = OperationalDataSource.Internal,
            }, "70000000-0000-7000-8000-000000000012"),
            cancellationToken);

        var secondArrival = new DateTimeOffset(2026, 8, 19, 12, 0, 0, TimeSpan.Zero);
        var secondDeparture = new DateTimeOffset(2026, 8, 19, 15, 0, 0, TimeSpan.Zero);
        await SeedFlightLegAsync(
            secondTurnaround.Id,
            FlightDirection.Arrival,
            "ZZ102",
            mia.Id,
            puj.Id,
            secondArrival,
            "70000000-0000-7000-8000-000000000013",
            cancellationToken);
        await SeedFlightLegAsync(
            secondTurnaround.Id,
            FlightDirection.Departure,
            "ZZ103",
            puj.Id,
            mia.Id,
            secondDeparture,
            "70000000-0000-7000-8000-000000000014",
            cancellationToken);
        await GetOrAddAsync(
            context.Set<StandAssignment>(),
            assignment => assignment.TurnaroundId == secondTurnaround.Id && assignment.AssignedTo == null,
            () => Stamp(new StandAssignment
            {
                TurnaroundId = secondTurnaround.Id,
                StandId = secondStand.Id,
                AssignedFrom = secondArrival.AddMinutes(-30),
                AssignedByAccountId = adminAccount.Id,
                Reason = "Synthetic Development assignment.",
            }, "70000000-0000-7000-8000-000000000015"),
            cancellationToken);

        var secondOperation = await GetOrAddAsync(
            context.GroundOperations,
            item => item.TurnaroundId == secondTurnaround.Id,
            () => Stamp(new GroundOperation
            {
                TurnaroundId = secondTurnaround.Id,
                CurrentStatus = GroundOperationStatus.Planned,
                PlannedStartAt = new DateTimeOffset(2026, 8, 19, 12, 15, 0, TimeSpan.Zero),
                PlannedEndAt = new DateTimeOffset(2026, 8, 19, 14, 30, 0, TimeSpan.Zero),
            }, "70000000-0000-7000-8000-000000000016"),
            cancellationToken);

        await GetOrAddAsync(
            context.OperationServices,
            service => service.GroundOperationId == secondOperation.Id && service.LineNumber == 1,
            () => Stamp(new OperationService
            {
                GroundOperationId = secondOperation.Id,
                LineNumber = 1,
                ServiceDefinitionId = baggageService.Id,
                ContractServiceRateId = rate.Id,
                ContractedQuantity = 1m,
                ExecutedQuantity = 0m,
                BillingUnitSnapshot = rate.BillingUnit,
                UnitPriceSnapshot = rate.UnitPrice,
                CurrencyCodeSnapshot = contractVersion.CurrencyCode,
                CurrentStatus = ServiceExecutionStatus.Planned,
            }, "70000000-0000-7000-8000-000000000017"),
            cancellationToken);

        await GetOrAddAsync(
            context.OperationServices,
            service => service.GroundOperationId == secondOperation.Id && service.LineNumber == 2,
            () => Stamp(new OperationService
            {
                GroundOperationId = secondOperation.Id,
                LineNumber = 2,
                ServiceDefinitionId = passengerBridgeService.Id,
                ContractServiceRateId = passengerBridgeRate.Id,
                ContractedQuantity = 1m,
                ExecutedQuantity = 0m,
                BillingUnitSnapshot = passengerBridgeRate.BillingUnit,
                UnitPriceSnapshot = passengerBridgeRate.UnitPrice,
                CurrencyCodeSnapshot = contractVersion.CurrencyCode,
                CurrentStatus = ServiceExecutionStatus.Planned,
            }, DeterministicGuid("operation-service:DEV-TAT-0002:PASSENGER-BRIDGE").ToString("D")),
            cancellationToken);

        var secondOperationHasActiveAssignment = await context.OperationAgentAssignments
            .AsNoTracking()
            .AnyAsync(
                assignment => assignment.GroundOperationId == secondOperation.Id &&
                    assignment.ReleasedAt == null,
                cancellationToken);
        if (secondOperationHasActiveAssignment)
        {
            await GetOrAddAsync(
                context.OperationChecklists,
                checklist => checklist.GroundOperationId == secondOperation.Id &&
                    checklist.ChecklistTemplateVersionId == templateVersionV2.Id &&
                    checklist.RevisionNumber == 1,
                () => Stamp(new OperationChecklist
                {
                    GroundOperationId = secondOperation.Id,
                    ChecklistTemplateVersionId = templateVersionV2.Id,
                    Status = ChecklistStatus.NotStarted,
                }, DeterministicGuid("checklist:DEV-TAT-0002:v2").ToString("D")),
                cancellationToken);
        }

        await GetOrAddAsync(
            context.Set<OperationalServiceRequest>(),
            request => request.PublicId == new Guid("73000000-0000-7000-8000-000000000001"),
            () => Stamp(new OperationalServiceRequest
            {
                AirlineId = airline.Id,
                StationId = station.Id,
                TurnaroundId = secondTurnaround.Id,
                RequestedByAccountId = clientAccount.Id,
                Status = OperationalRequestStatus.Submitted,
                RequestedServiceName = "Escalera adicional",
                Description = "Se requiere una escalera adicional para el desembarque.",
                RequestedAt = secondArrival.AddMinutes(3),
                NeededAt = secondArrival.AddMinutes(15),
            }, "73000000-0000-7000-8000-000000000001"),
            cancellationToken);
    }

    /// <summary>
    /// Synthetic Finance reference data: units, base tariffs, charges and one exchange rate. The base
    /// tariff prices every seeded service, the public catalog included (1-E), in USD and in DOP.
    /// </summary>
    private async Task SeedFinanceAsync(long financeAccountId, long airlineId,
        IReadOnlyList<(long ServiceId, decimal UsdPrice)> basePrices, CancellationToken cancellationToken)
    {
        foreach (var (code, name, scale) in new[]
                 {
                     ("operation", "Operación", (byte)0), ("aircraft", "Aeronave", (byte)0),
                     ("passenger", "Pasajero", (byte)0), ("ton", "Tonelada", (byte)3), ("hour", "Hora", (byte)2),
                     ("minute", "Minuto", (byte)0), ("unit", "Unidad", (byte)2), ("service", "Servicio", (byte)0),
                     ("day", "Día", (byte)0),
                 })
            await GetOrAddAsync(context.BillingUnits, unit => unit.Code == code,
                () => Stamp(new BillingUnit { Code = code, Name = name, QuantityScale = scale, IsActive = true },
                    DeterministicGuid($"billing-unit:{code}").ToString("D")), cancellationToken);

        var published = FixtureInstant.AddDays(-30);
        foreach (var (currency, factor) in new[] { ("USD", 1m), ("DOP", 58.5m) })
        {
            var tariff = await GetOrAddAsync(context.ServiceTariffVersions,
                version => version.CurrencyCode == currency && version.ValidFrom == new DateOnly(2026, 1, 1),
                () => Stamp(new ServiceTariffVersion
                {
                    CurrencyCode = currency, ValidFrom = new DateOnly(2026, 1, 1), Status = TariffVersionStatus.Published,
                    Note = "Synthetic Development base tariff.", CreatedByAccountId = financeAccountId,
                    PublishedAt = published, PublishedByAccountId = financeAccountId,
                }, DeterministicGuid($"service-tariff:{currency}:2026").ToString("D")), cancellationToken);
            foreach (var (serviceId, price) in basePrices)
                await GetOrAddAsync(context.ServiceTariffRates,
                    rate => rate.ServiceTariffVersionId == tariff.Id && rate.ServiceDefinitionId == serviceId &&
                        rate.StationId == null,
                    () => Stamp(new ServiceTariffRate
                    {
                        ServiceTariffVersionId = tariff.Id, ServiceDefinitionId = serviceId, BillingUnit = "operation",
                        UnitPrice = price * factor, MinimumBillableQuantity = 1m,
                    }, DeterministicGuid($"service-tariff-rate:{currency}:{serviceId}").ToString("D")), cancellationToken);
        }

        var charges = new[]
        {
            ("NIGHT", "Recargo nocturno", ChargeCategory.Surcharge, ChargeCalculationMethod.PercentOfService,
                // AVIAM's Service Order: 15 % between 22:00 and 05:59 (ADR-0034).
                ChargeQuantityRule.One, 0, 0m, 15m, (string?)null),
            ("HOLIDAY", "Recargo por día festivo", ChargeCategory.Surcharge, ChargeCalculationMethod.PercentOfService,
                // AVIAM's Service Order: 15 % on Sundays and holidays between 06:00 and 21:59.
                ChargeQuantityRule.One, 0, 0m, 15m, null),
            ("OVERTIME", "Tiempo extra de operación", ChargeCategory.AdditionalCharge, ChargeCalculationMethod.PerHour,
                ChargeQuantityRule.OperationOverrun, 15, 0.25m, 45m, "hour"),
            ("DELAY", "Espera por demora del vuelo", ChargeCategory.AdditionalCharge, ChargeCalculationMethod.PerHour,
                ChargeQuantityRule.ArrivalDelay, 30, 0.5m, 40m, "hour"),
            ("ADMIN-FEE", "Cargo administrativo", ChargeCategory.AdditionalCharge, ChargeCalculationMethod.FixedAmount,
                ChargeQuantityRule.One, 0, 0m, 15m, "service"),
        };
        var chargeIds = new List<(long Id, decimal Value, ChargeCalculationMethod Method)>();
        foreach (var (code, name, category, method, rule, grace, rounding, value, unit) in charges)
        {
            var charge = await GetOrAddAsync(context.ChargeDefinitions, item => item.Code == code,
                () => Stamp(new ChargeDefinition
                {
                    Code = code, Name = name, Description = "Synthetic Development charge.", Category = category,
                    Method = method, QuantityRule = rule, GraceMinutes = grace, RoundingIncrement = rounding,
                    AppliesToAllServices = true, VisibleToAgents = true, IsActive = true, BillingUnit = unit,
                }, DeterministicGuid($"charge-definition:{code}").ToString("D")), cancellationToken);
            chargeIds.Add((charge.Id, value, method));
        }
        foreach (var (currency, factor) in new[] { ("USD", 1m), ("DOP", 58.5m) })
        {
            var tariff = await GetOrAddAsync(context.ChargeTariffVersions,
                version => version.CurrencyCode == currency && version.ValidFrom == new DateOnly(2026, 1, 1),
                () => Stamp(new ChargeTariffVersion
                {
                    CurrencyCode = currency, ValidFrom = new DateOnly(2026, 1, 1), Status = TariffVersionStatus.Published,
                    Note = "Synthetic Development charge tariff.", CreatedByAccountId = financeAccountId,
                    PublishedAt = published, PublishedByAccountId = financeAccountId,
                }, DeterministicGuid($"charge-tariff:{currency}:2026").ToString("D")), cancellationToken);
            foreach (var (id, value, method) in chargeIds)
                await GetOrAddAsync(context.ChargeRates,
                    rate => rate.ChargeTariffVersionId == tariff.Id && rate.ChargeDefinitionId == id,
                    () => Stamp(new ChargeRate
                    {
                        ChargeTariffVersionId = tariff.Id, ChargeDefinitionId = id,
                        Value = method == ChargeCalculationMethod.PercentOfService ? value : value * factor,
                        MinimumAmount = 0m,
                    }, DeterministicGuid($"charge-rate:{currency}:{id}").ToString("D")), cancellationToken);
        }

        await GetOrAddAsync(context.ExchangeRates,
            rate => rate.RateDate == FixtureDate && rate.FromCurrency == "USD" && rate.ToCurrency == "DOP" && rate.IsCurrent,
            () => Stamp(new ExchangeRate
            {
                RateDate = FixtureDate, FromCurrency = "USD", ToCurrency = "DOP", Rate = 58.5m,
                Source = "Synthetic Development rate", RecordedByAccountId = financeAccountId, IsCurrent = true,
            }, DeterministicGuid("exchange-rate:USD:DOP:2026-08-18").ToString("D")), cancellationToken);
        // Ground time Finance allows before «package exceeded» (ADR-0034): ~1 h 15 narrowbody, ~2 h 15 widebody.
        foreach (var (category, minutes) in new[] { (AircraftSizeCategory.Narrowbody, 75), (AircraftSizeCategory.Widebody, 135) })
            await GetOrAddAsync(context.GroundTimeAllowances, allowance => allowance.SizeCategory == category,
                () => Stamp(new GroundTimeAllowance
                {
                    SizeCategory = category, AllowedMinutes = minutes, UpdatedByAccountId = financeAccountId,
                }, DeterministicGuid($"ground-time-allowance:{category}").ToString("D")), cancellationToken);
        await GetOrAddAsync(context.AirlineBillingProfiles, profile => profile.AirlineId == airlineId,
            () => Stamp(new AirlineBillingProfile { AirlineId = airlineId, PaymentTermDays = 30 },
                DeterministicGuid($"airline-billing-profile:{airlineId}").ToString("D")), cancellationToken);
    }

    /// <summary>
    /// The public catalog services with the synthetic USD base price Finance publishes for each (1-E). They
    /// are priced per operation, by the unit code. Rows seeded earlier keep their stored unit: the API reads
    /// and saves a legacy unit name as its code.
    /// </summary>
    private async Task<IReadOnlyList<(long ServiceId, decimal UsdPrice)>> SeedPublicCommercialCatalogAsync(
        CancellationToken cancellationToken)
    {
        var services = new (string Code, string Name, string Description, string Image, decimal UsdPrice)[]
        {
            ("RAMP-CARGO", "Carga y descarga", "Traslado y manipulación de equipaje y carga entre aeronave y plataforma.", "cargo-loading.webp", 85m),
            ("RAMP-TOW", "Remolque de aeronaves", "Movimiento de aeronaves en plataforma con equipos y personal de rampa.", "aircraft-towing.webp", 120m),
            ("RAMP-AC", "Aire acondicionado", "Suministro de aire acondicionado en tierra durante la escala.", "ground-air-conditioning.webp", 95m),
            ("RAMP-GPU", "Unidad generadora de energía", "Energía eléctrica en tierra para la aeronave durante la operación.", "ground-power.webp", 75m),
            ("RAMP-ASU", "Unidad generadora a reacción", "Suministro de aire de arranque mediante unidad de apoyo en tierra.", "air-start-unit.webp", 140m),
            ("RAMP-PARKING", "Asistencia de parqueo de aeronaves", "Guiado y asistencia durante el ingreso y posicionamiento en plataforma.", "aircraft-marshalling.webp", 45m),
            ("RAMP-STAIRS", "Escaleras móviles", "Posicionamiento de escaleras para embarque y desembarque remoto.", "mobile-stairs.webp", 60m),
        };
        var prices = new List<(long ServiceId, decimal UsdPrice)>(services.Length);
        for (var index = 0; index < services.Length; index++)
        {
            var service = services[index];
            var definition = await GetOrAddAsync(context.ServiceDefinitions,
                item => item.Code == service.Code,
                () => Stamp(new ServiceDefinition
                {
                    Code = service.Code,
                    Name = service.Name,
                    Description = service.Description,
                    DefaultBillingUnit = "operation",
                    IsActive = true,
                    IsPublic = true,
                    DisplayOrder = index + 1,
                    ImageUrl = $"/assets/services/{service.Image}",
                }, DeterministicGuid($"public-service:{service.Code}").ToString("D")),
                cancellationToken);
            prices.Add((definition.Id, service.UsdPrice));
        }

        var airlines = new (string Region, string Names)[]
        {
            ("Europa", "AIR BERLIN|AIR CARAIBES|AIR EUROPA|AIR FRANCE|ARKEFLY|AZUR AIR|BRITISH AIRWAYS|CONDOR|EDELWEISS AIR|EUROWINGS|EVELOP AIRLINES|I-FLY AIRLINES|IKAR AIRLINES|LEVEL-IBERIA|NORWIND AIRLINES|ORBES PORTUGAL|ORENAIR|ROSSIYA AIRLINES|THOMAS COOK|THOMAS COOK SCANDINAVIA|THOMSON AIRWAYS|TRAVEL SERVICE POLSKA|TUIFLY BELGIUM|TUIFLY NETHERLANDS|VIM AIRLINES|XL AIRWAYS FRANCE|WAMOS AIR"),
            ("América del Norte", "AMERICAN AIRLINES|AIR CANADA|AIR CANADA ROUGE|AIR TRANSAT|ALLEGIANT AIR|DELTA AIRLINES|FRONTIER AIRLINES|JETBLUE|NORWEGIAN AIR|SOUTHWEST AIRLINES|SUNCOUNTRY|SUNWING AIRLINES|SWIFT AIR|UNITED AIRLINES|XTRA AIRWAYS|WEST JET AIRLINES"),
            ("América del Sur", "AEROLINEAS ARGENTINAS|AVIANCA|COPA AIRLINES|GOL|LATIN AMERICAN WINGS|TAM AIRLINES|LANPERU|WINGO"),
        };
        const string aviamClients = AviamAirlineReference.AviamClients;
        var research = AviamAirlineReference.Research;
        var verified = AviamAirlineReference.Verified;
        var archived = AviamAirlineReference.Archived;
        foreach (var group in airlines)
        foreach (var name in group.Names.Split('|'))
        {
            var details = research[name];
            var hasVerifiedIdentity = verified.TryGetValue(name, out var identity);
            await GetOrAddAsync(context.CommercialAirlineProfiles,
                item => item.SourceName == name,
                () => Stamp(new CommercialAirlineProfile
                {
                    SourceName = name,
                    DisplayName = name,
                    Region = group.Region,
                    CountryCode = details.Country,
                    SourceUrl = details.Site ?? aviamClients,
                    LogoObjectKey = AviamAirlineReference.LogoPaths.GetValueOrDefault(name),
                    IsPublished = !archived.Contains(name),
                    LegalName = hasVerifiedIdentity ? identity.Legal : null,
                    IataCode = hasVerifiedIdentity ? identity.Iata : null,
                    IcaoCode = hasVerifiedIdentity ? identity.Icao : null,
                    VerificationSourceUrl = hasVerifiedIdentity ? identity.Source : null,
                    VerifiedAt = hasVerifiedIdentity ? FixtureInstant : null,
                }, DeterministicGuid($"aviam-client:{name}").ToString("D")),
                cancellationToken);
        }
        return prices;
    }

    /// <summary>
    /// Synthetic HR records (ADR-0017): one position per department, an employee for every seeded internal
    /// person, two employees without an account to exercise the access request flow, a Finance access
    /// profile suggested for its analyst position and one open requisition.
    /// </summary>
    private async Task SeedEmployeesAsync(long humanResourcesAccountId, long financeAccountId, long stationId,
        IReadOnlyList<(Person Person, string Number, Department Department, string Position)> staff,
        CancellationToken cancellationToken)
    {
        var financeProfile = await GetOrAddAsync(context.AccessProfiles,
            profile => profile.PublicId == Guid.Parse("44000000-0000-7000-8000-000000000001"),
            () => Stamp(new AccessProfile
            {
                Department = Department.Finance,
                Name = "Analista de facturación",
                Description = "Facturación de operaciones, facturas, cobros y charters.",
                IsActive = true,
                CreatedByAccountId = financeAccountId,
            }, "44000000-0000-7000-8000-000000000001"),
            cancellationToken);
        // 4-A: the simplified Finance (ADR-0035, block 3) has no preinvoice. The profile invoices from «Por facturar»,
        // reads «Facturas» with its receipts and statements, confirms charter prepayments and reads the reports. A
        // database seeded before keeps its older grants (the seed never deletes a row); the catalog's aliases resolve
        // them to «Por facturar» or to nothing.
        foreach (var code in new[]
                 {
                     "finance.home.read", "finance.invoicing.read", "finance.invoicing.issue",
                     "finance.reconciliation.read", "finance.receipts.read", "finance.statements.read",
                     "finance.charters.read", "finance.charters.confirm", "finance.reports.read",
                     // 4-N26: the analyst hears when OCC approves operations ready to invoice.
                     "finance.notifications.read",
                 })
        {
            await GetOrAddAsync(context.AccessProfileGrants,
                grant => grant.AccessProfileId == financeProfile.Id && grant.PermissionCode == code,
                () => new AccessProfileGrant { AccessProfileId = financeProfile.Id, PermissionCode = code },
                cancellationToken);
        }

        var positions = new Dictionary<string, JobPosition>(StringComparer.Ordinal);
        foreach (var (department, name, isRamp, suggested, publicId) in new[]
                 {
                     (Department.HumanResources, "Analista de Gestión Humana", false, (long?)null, "45000000-0000-7000-8000-000000000001"),
                     (Department.Operations, "Coordinador OCC", false, null, "45000000-0000-7000-8000-000000000002"),
                     (Department.Operations, "Agente de rampa", true, null, "45000000-0000-7000-8000-000000000003"),
                     (Department.Contracts, "Analista comercial", false, null, "45000000-0000-7000-8000-000000000004"),
                     (Department.Finance, "Analista de facturación", false, financeProfile.Id, "45000000-0000-7000-8000-000000000005"),
                 })
        {
            positions[name] = await GetOrAddAsync(context.JobPositions,
                position => position.Department == department && position.Name == name,
                () => Stamp(new JobPosition
                {
                    Department = department,
                    Name = name,
                    IsRampPosition = isRamp,
                    IsActive = true,
                    SuggestedAccessProfileId = suggested,
                    CreatedByAccountId = humanResourcesAccountId,
                }, publicId),
                cancellationToken);
        }

        var index = 0;
        foreach (var (person, number, department, position) in staff)
        {
            index++;
            await SeedEmployeeAsync(person.Id, number, department, positions[position].Id, stationId,
                humanResourcesAccountId, $"46000000-0000-7000-8000-{index:D12}", null, cancellationToken);
        }

        var requisition = await GetOrAddAsync(context.PersonnelRequisitions,
            item => item.PublicId == Guid.Parse("47000000-0000-7000-8000-000000000001"),
            () => Stamp(new PersonnelRequisition
            {
                Department = Department.Finance,
                JobPositionId = positions["Analista de facturación"].Id,
                Quantity = 1,
                Reason = "Cobertura de facturación de la estación PUJ.",
                StationId = stationId,
                Status = RequisitionStatus.Open,
                RequestedByAccountId = financeAccountId,
                RequestedAt = FixtureInstant,
            }, "47000000-0000-7000-8000-000000000001"),
            cancellationToken);

        // Employees with no account yet: the department administrators request their access.
        var candidates = new[]
        {
            ("30000000-0000-7000-8000-000000000011", "Valeria", "Cabrera", "valeria.candidata@dev.elevant.test",
                "DEV-CANDIDATE-001", "DEV-EMP-FIN-002", Department.Finance, "Analista de facturación", (long?)requisition.Id),
            ("30000000-0000-7000-8000-000000000012", "Mateo", "Cordero", "mateo.candidato@dev.elevant.test",
                "DEV-CANDIDATE-002", "DEV-RA-002", Department.Operations, "Agente de rampa", null),
        };
        foreach (var (personId, firstName, lastName, email, identification, number, department, position, requisitionId) in candidates)
        {
            index++;
            var person = await SeedPersonAsync(personId, firstName, lastName, email, identification, cancellationToken);
            await SeedEmployeeAsync(person.Id, number, department, positions[position].Id, stationId,
                humanResourcesAccountId, $"46000000-0000-7000-8000-{index:D12}", requisitionId, cancellationToken);
            if (positions[position].IsRampPosition)
            {
                await GetOrAddAsync(context.RampAgents, agent => agent.PersonId == person.Id,
                    () => Stamp(new RampAgent
                    {
                        PersonId = person.Id,
                        EmployeeNumber = number,
                        Category = position,
                        HireDate = new DateOnly(2026, 1, 1),
                        IsActive = true,
                    }, "50000000-0000-7000-8000-000000000101"),
                    cancellationToken);
            }
        }
    }

    private async Task SeedEmployeeAsync(long personId, string number, Department department, long positionId,
        long stationId, long createdByAccountId, string publicId, long? requisitionId, CancellationToken cancellationToken)
    {
        var employee = await GetOrAddAsync(context.Employees, candidate => candidate.PersonId == personId,
            () => Stamp(new Employee
            {
                PersonId = personId,
                EmployeeNumber = number,
                Department = department,
                JobPositionId = positionId,
                HireDate = new DateOnly(2026, 1, 1),
                Status = EmployeeStatus.Active,
                RequisitionId = requisitionId,
                CreatedByAccountId = createdByAccountId,
            }, publicId),
            cancellationToken);
        await GetOrAddAsync(context.EmployeeAssignments,
            assignment => assignment.EmployeeId == employee.Id && assignment.ValidTo == null,
            () => new EmployeeAssignment
            {
                EmployeeId = employee.Id,
                Department = department,
                JobPositionId = positionId,
                ValidFrom = FixtureInstant,
                ChangedByAccountId = createdByAccountId,
                Reason = "Alta inicial de Development",
            },
            cancellationToken);
        await GetOrAddAsync(context.EmployeeStations,
            item => item.EmployeeId == employee.Id && item.StationId == stationId && item.ValidTo == null,
            () => new EmployeeStation { EmployeeId = employee.Id, StationId = stationId, ValidFrom = new DateOnly(2026, 1, 1) },
            cancellationToken);
    }

    private async Task<Person> SeedPersonAsync(
        string publicId,
        string firstName,
        string lastName,
        string email,
        string identificationNumber,
        CancellationToken cancellationToken)
    {
        var expectedPublicId = Guid.Parse(publicId);
        var person = await GetOrAddAsync(
            context.Persons,
            candidate => candidate.PrimaryEmail == email,
            () => Stamp(new Person
            {
                FirstName = firstName,
                LastName = lastName,
                PrimaryEmail = email,
                IdentificationType = "Synthetic",
                IdentificationNumber = identificationNumber,
            }, publicId),
            cancellationToken);

        if (person.PublicId != expectedPublicId)
        {
            throw new InvalidOperationException(
                "Synthetic Development person identity drift was detected; refusing to seed credentials or privileges.");
        }

        return person;
    }

    private async Task<ApplicationRole> SeedRoleAsync(
        string name,
        string normalizedName,
        PortalKind portal,
        string userType,
        CancellationToken cancellationToken) => await GetOrAddAsync(
            context.Roles,
            role => role.NormalizedName == normalizedName,
            () => new ApplicationRole
            {
                PublicId = DeterministicGuid($"role:{normalizedName}"),
                Name = name,
                NormalizedName = normalizedName,
                Portal = portal,
                UserType = userType,
                ConcurrencyStamp = DeterministicGuid($"role-stamp:{normalizedName}").ToString("D"),
            },
            cancellationToken);

    private async Task<ApplicationUser> SeedAccountAsync(
        Person person,
        string password,
        string publicId,
        CancellationToken cancellationToken,
        bool mustChangePasswordInitially = false)
    {
        var normalizedEmail = person.PrimaryEmail!.ToUpperInvariant();
        var expectedPublicId = Guid.Parse(publicId);
        var account = await context.Users.SingleOrDefaultAsync(
            candidate => candidate.NormalizedEmail == normalizedEmail,
            cancellationToken);
        var passwordHasher = new PasswordHasher<ApplicationUser>();

        if (account is null)
        {
            account = new ApplicationUser
            {
                PublicId = expectedPublicId,
                PersonId = person.Id,
                UserName = person.PrimaryEmail,
                NormalizedUserName = normalizedEmail,
                Email = person.PrimaryEmail,
                NormalizedEmail = normalizedEmail,
                EmailConfirmed = true,
                LockoutEnabled = true,
                Status = AccountLifecycleStatus.Active,
                InvitationStatus = InvitationStatus.Accepted,
                MustChangePassword = mustChangePasswordInitially,
                CreatedAt = FixtureInstant,
                UpdatedAt = FixtureInstant,
                SecurityStamp = DeterministicGuid($"security:{normalizedEmail}").ToString("D"),
                ConcurrencyStamp = DeterministicGuid($"concurrency:{normalizedEmail}").ToString("D"),
            };
            account.PasswordHash = passwordHasher.HashPassword(account, password);
            context.Users.Add(account);
            await context.SaveChangesAsync(cancellationToken);
            return account;
        }

        if (account.PublicId != expectedPublicId || account.PersonId != person.Id)
        {
            throw new InvalidOperationException(
                "Synthetic Development account identity drift was detected; refusing to rotate credentials or attach privileges.");
        }

        // The seed is insert-only for existing identities. Credential rotation is an
        // explicit operation; a database release must not replace a user-chosen password.
        if (!account.LockoutEnabled ||
            string.IsNullOrWhiteSpace(account.PasswordHash) ||
            string.IsNullOrWhiteSpace(account.SecurityStamp))
        {
            throw new InvalidOperationException(
                "Synthetic Development account credential drift was detected; use the reviewed rotation path before seeding.");
        }

        return account;
    }

    private async Task EnsureUserRoleAsync(long accountId, long roleId, CancellationToken cancellationToken)
    {
        var set = context.Set<IdentityUserRole<long>>();
        if (!await set.AnyAsync(link => link.UserId == accountId && link.RoleId == roleId, cancellationToken))
        {
            set.Add(new IdentityUserRole<long> { UserId = accountId, RoleId = roleId });
            await context.SaveChangesAsync(cancellationToken);
        }
    }

    private async Task EnsureRolePermissionAsync(long roleId, long permissionId,
        CancellationToken cancellationToken)
    {
        var set = context.Set<RolePermissionGrant>();
        if (!await set.AnyAsync(link => link.RoleId == roleId &&
            link.PermissionId == permissionId, cancellationToken))
        {
            set.Add(new RolePermissionGrant { RoleId = roleId, PermissionId = permissionId });
            await context.SaveChangesAsync(cancellationToken);
        }
    }

    private async Task EnsureMembershipAsync(
        long accountId,
        long organizationId,
        MembershipKind kind,
        string jobTitle,
        CancellationToken cancellationToken) => await GetOrAddAsync(
            context.OrganizationMemberships,
            membership => membership.AccountId == accountId && membership.OrganizationId == organizationId,
            () => Stamp(new OrganizationMembership
            {
                AccountId = accountId,
                OrganizationId = organizationId,
                Kind = kind,
                Status = MembershipStatus.Active,
                JobTitle = jobTitle,
                ValidFrom = new DateOnly(2026, 1, 1),
            }, DeterministicGuid($"membership:{accountId}:{organizationId}").ToString("D")),
            cancellationToken);

    private async Task EnsureAccountStationScopeAsync(long accountId, long stationId, CancellationToken cancellationToken) =>
        await GetOrAddAsync(
            context.AccountStationScopes,
            scope => scope.AccountId == accountId && scope.StationId == stationId && scope.RevokedAt == null,
            () => new AccountStationScope
            {
                AccountId = accountId,
                StationId = stationId,
                GrantedAt = FixtureInstant,
            },
            cancellationToken);

    private async Task EnsureAgentScopesAsync(long rampAgentId, long stationId, long terminalId, CancellationToken cancellationToken)
    {
        await GetOrAddAsync(
            context.Set<RampAgentStationScope>(),
            scope => scope.RampAgentId == rampAgentId && scope.StationId == stationId && scope.ValidTo == null,
            () => new RampAgentStationScope
            {
                RampAgentId = rampAgentId,
                StationId = stationId,
                ValidFrom = new DateOnly(2026, 1, 1),
            },
            cancellationToken);
        await GetOrAddAsync(
            context.Set<RampAgentTerminalScope>(),
            scope => scope.RampAgentId == rampAgentId && scope.TerminalId == terminalId && scope.ValidTo == null,
            () => new RampAgentTerminalScope
            {
                RampAgentId = rampAgentId,
                TerminalId = terminalId,
                ValidFrom = new DateOnly(2026, 1, 1),
            },
            cancellationToken);
    }

    private async Task SeedPermitAsync(
        long rampAgentId,
        string type,
        string number,
        string publicId,
        CancellationToken cancellationToken) => await GetOrAddAsync(
            context.AirportPermitCycles,
            permit => permit.RampAgentId == rampAgentId && permit.DocumentType == type && permit.CycleNumber == 1,
            () => Stamp(new AirportPermitCycle
            {
                RampAgentId = rampAgentId,
                DocumentType = type,
                CycleNumber = 1,
                DocumentNumber = number,
                IssuedOn = new DateOnly(2026, 1, 1),
                ExpiresOn = new DateOnly(2099, 12, 31),
                IsCurrent = true,
            }, publicId),
            cancellationToken);

    private async Task SeedFlightLegAsync(
        long turnaroundId,
        FlightDirection direction,
        string flightNumber,
        long originAirportId,
        long destinationAirportId,
        DateTimeOffset scheduledAt,
        string publicId,
        CancellationToken cancellationToken) => await GetOrAddAsync(
            context.FlightLegs,
            leg => leg.TurnaroundId == turnaroundId && leg.Direction == direction,
            () => Stamp(new FlightLeg
            {
                TurnaroundId = turnaroundId,
                Direction = direction,
                FlightNumber = flightNumber,
                OriginAirportId = originAirportId,
                DestinationAirportId = destinationAirportId,
                ScheduledAt = scheduledAt,
                Source = OperationalDataSource.Internal,
            }, publicId),
            cancellationToken);

    private async Task EnsureContractStationAsync(long contractVersionId, long stationId, CancellationToken cancellationToken)
    {
        var set = context.Set<ContractVersionStation>();
        if (!await set.AnyAsync(
                item => item.ContractVersionId == contractVersionId && item.StationId == stationId,
                cancellationToken))
        {
            set.Add(new ContractVersionStation { ContractVersionId = contractVersionId, StationId = stationId });
            await context.SaveChangesAsync(cancellationToken);
        }
    }

    private async Task<TEntity> GetOrAddAsync<TEntity>(
        DbSet<TEntity> set,
        Expression<Func<TEntity, bool>> predicate,
        Func<TEntity> factory,
        CancellationToken cancellationToken)
        where TEntity : class
    {
        var entity = await set.SingleOrDefaultAsync(predicate, cancellationToken);
        if (entity is not null)
        {
            return entity;
        }

        entity = factory();
        set.Add(entity);
        await context.SaveChangesAsync(cancellationToken);
        return entity;
    }

    // Insert-only: an existing assignment is never rewritten by the seed.
    private Task<DepartmentAssignment> EnsureDepartmentAssignmentAsync(
        long accountId,
        DepartmentAssignmentKind kind,
        Department? department,
        string publicId,
        CancellationToken cancellationToken) =>
        GetOrAddAsync(
            context.DepartmentAssignments,
            assignment => assignment.AccountId == accountId,
            () => Stamp(new DepartmentAssignment { AccountId = accountId, Kind = kind, Department = department }, publicId),
            cancellationToken);

    private static TEntity Stamp<TEntity>(TEntity entity, string publicId)
        where TEntity : AuditableEntity
    {
        entity.PublicId = Guid.Parse(publicId);
        entity.CreatedAt = FixtureInstant;
        entity.UpdatedAt = FixtureInstant;
        return entity;
    }

    private static Guid DeterministicGuid(string value)
    {
        var bytes = System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(value));
        Span<byte> guidBytes = stackalloc byte[16];
        bytes.AsSpan(0, 16).CopyTo(guidBytes);
        guidBytes[6] = (byte)((guidBytes[6] & 0x0F) | 0x70);
        guidBytes[8] = (byte)((guidBytes[8] & 0x3F) | 0x80);
        return new Guid(guidBytes);
    }

    private sealed record ChecklistFixtureItem(
        string Code,
        string Section,
        string Label);

    /// <summary>
    /// Synthetic coverage example (ADR-0030): a bridge terminal limited to two stands per agent, its
    /// bridge qualification and a wide-body type. The real PUJ layout is configured by OCC, not seeded.
    /// </summary>
    private async Task SeedPositionCoverageExampleAsync(long stationId, CancellationToken cancellationToken)
    {
        var terminalB = await GetOrAddAsync(
            context.Terminals,
            item => item.StationId == stationId && item.Code == "B",
            () => Stamp(new Terminal
            {
                StationId = stationId,
                Code = "B",
                Name = "Terminal B",
                IsActive = true,
                MaxStandsPerAgent = 2,
                RequiresBridgeQualification = true,
            }, DeterministicGuid("terminal:PUJ:B").ToString("D")),
            cancellationToken);
        foreach (var code in new[] { "B01", "B02" })
        {
            await GetOrAddAsync(
                context.Stands,
                item => item.StationId == stationId && item.Code == code,
                () => Stamp(new Stand
                {
                    StationId = stationId,
                    TerminalId = terminalB.Id,
                    Code = code,
                    StandType = "Contact",
                    IsActive = true,
                    HasBoardingBridge = true,
                }, DeterministicGuid($"stand:PUJ:{code}").ToString("D")),
                cancellationToken);
        }

        await GetOrAddAsync(
            context.EquipmentTypes,
            equipment => equipment.Code == Elevant.Persistence.Operations.EfPositionCoverageStore.BridgeEquipmentTypeCode,
            () => Stamp(new EquipmentType
            {
                Code = Elevant.Persistence.Operations.EfPositionCoverageStore.BridgeEquipmentTypeCode,
                Name = "Boarding bridge",
                RequiresQualification = true,
                IsActive = true,
            }, DeterministicGuid("equipment-type:BOARDING-BRIDGE").ToString("D")),
            cancellationToken);

        await GetOrAddAsync(
            context.AircraftTypes,
            type => type.IcaoCode == "A333",
            () => Stamp(new AircraftType
            {
                IcaoCode = "A333",
                IataCode = "333",
                Manufacturer = "Airbus",
                Model = "A330-300",
                IsActive = true,
                SizeCategory = AircraftSizeCategory.Widebody,
                MtowKg = 242_000,
            }, DeterministicGuid("aircraft-type:A333").ToString("D")),
            cancellationToken);
    }


    /// <summary>
    /// The Flight Report checklist every operation without a boarding bridge carries (ADR-0031):
    /// 10 arrival and 11 push-back rows, answered SÍ/NO, taken literally from AVIAM's form.
    /// </summary>
    private async Task SeedFlightReportTemplateAsync(long publishedByAccountId, CancellationToken cancellationToken)
    {
        var template = await GetOrAddAsync(
            context.Set<ChecklistTemplate>(),
            item => item.Code == "FLIGHT-REPORT",
            () => Stamp(new ChecklistTemplate
            {
                Code = "FLIGHT-REPORT",
                Name = "Reporte de Vuelo (F-OCC-AVL-6.2.12/A9)",
                IsActive = true,
            }, DeterministicGuid("checklist:FLIGHT-REPORT").ToString("D")),
            cancellationToken);
        var version = await GetOrAddAsync(
            context.Set<ChecklistTemplateVersion>(),
            item => item.ChecklistTemplateId == template.Id && item.VersionNumber == 1,
            () => Stamp(new ChecklistTemplateVersion
            {
                ChecklistTemplateId = template.Id,
                VersionNumber = 1,
                Status = ChecklistVersionStatus.Published,
                EffectiveFrom = new DateOnly(2026, 1, 1),
                PublishedAt = FixtureInstant,
                PublishedByAccountId = publishedByAccountId,
            }, DeterministicGuid("checklist:FLIGHT-REPORT:v1").ToString("D")),
            cancellationToken);
        for (var index = 0; index < FlightReportChecklistItems.Length; index++)
        {
            var fixtureItem = FlightReportChecklistItems[index];
            await GetOrAddAsync(
                context.Set<ChecklistTemplateItem>(),
                item => item.ChecklistTemplateVersionId == version.Id && item.ItemCode == fixtureItem.Code,
                () => Stamp(new ChecklistTemplateItem
                {
                    ChecklistTemplateVersionId = version.Id,
                    ItemCode = fixtureItem.Code,
                    SectionName = fixtureItem.Section,
                    Label = fixtureItem.Label,
                    SortOrder = index + 1,
                    RequiresNoteWhenNotOk = true,
                    IsRequired = true,
                }, DeterministicGuid($"checklist:FLIGHT-REPORT:v1:{fixtureItem.Code}").ToString("D")),
                cancellationToken);
        }
    }

}
