---
id: aplicaciones-developmentdb-compartida
title: "DevelopmentDB como dependencia compartida"
type: architecture
area: database
status: verified
maturity: evolving
evidence: repo-verified
owner: equipo-elevant
last_verified: "2026-09-12"
verified_commit: "c2a060179983a13b7e5a0dd45cba1a1fd2e54e8a"
sources:
  - Directory.Packages.props
  - database/AGENTS.md
  - database/DevelopmentDB/README.md
  - database/DevelopmentDB/Elevant.DatabaseTool/Program.cs
  - database/DevelopmentDB/Elevant.DatabaseTool/container-entrypoint.sh
  - database/DevelopmentDB/Elevant.Persistence/Elevant.Persistence.csproj
  - database/DevelopmentDB/Elevant.Persistence/Persistence/ElevantDbContext.cs
  - database/DevelopmentDB/Elevant.Persistence/Persistence/DatabaseInstanceVerifier.cs
  - database/DevelopmentDB/Elevant.Persistence/Persistence/Configurations/OperationsConfiguration.cs
  - database/DevelopmentDB/Elevant.Persistence/Persistence/Seed/DevelopmentDataSeeder.cs
  - database/DevelopmentDB/Elevant.Persistence/Persistence/Migrations/20260817200402_V1_01_Platform.cs
  - database/DevelopmentDB/Elevant.Persistence/Persistence/Migrations/20260817201128_V1_02_IdentityReference.cs
  - database/DevelopmentDB/Elevant.Persistence/Persistence/Migrations/20260817201608_V1_03_WorkforceCommercial.cs
  - database/DevelopmentDB/Elevant.Persistence/Persistence/Migrations/20260817202135_V1_04_Operations.cs
  - database/DevelopmentDB/Elevant.Persistence/Persistence/Migrations/20260817202420_V1_05_MobileAudit.cs
  - database/DevelopmentDB/compose.development.database.yml
  - backend/Elevant.Api/Elevant.Api.csproj
  - backend/Elevant.Api/HealthChecks/DatabaseReadinessHealthCheck.cs
  - backend/Elevant.Domain/Entities/Operations/OperationService.cs
  - backend/tests/Elevant.IntegrationTests/Persistence/DatabaseModelTests.cs
  - backend/tests/Elevant.IntegrationTests/Persistence/DatabaseTargetGuardTests.cs
  - backend/tests/Elevant.IntegrationTests/Persistence/MigrationPolicyTests.cs
  - backend/tests/Elevant.IntegrationTests/Persistence/SqlServerMigrationTests.cs
  - docs/architecture/database-v1.md
  - docs/workflows/local-development.md
tags:
  - aplicaciones
  - database
  - developmentdb
  - ef-core
  - sql-server
---

# DevelopmentDB como dependencia compartida

`database/DevelopmentDB` es la fuente ejecutable del esquema, migraciones, seed sintético y operaciones de la base compartida de Development. No es una base embebida dentro del repositorio ni una dependencia directa de los clientes: `Elevant.Api` referencia Persistence y es la única puerta de aplicación hacia SQL Server.

## Ficha de frontera

| Dimensión | Estado verificado |
| --- | --- |
| Consumidor de aplicación | `Elevant.Api` mediante `Elevant.Persistence`. |
| Clientes directos | Ninguno; Private Web, Public Web y Mobile Agent no conectan a SQL. |
| Tecnología | EF Core 10 con proveedor SQL Server; SQL Server 2022 fijado en Compose. |
| Esquema vigente | Modelo v1 distribuido en `infra`, `iam`, `ref`, `hr`, `commercial`, `ops`, `integration` y `audit`. |
| Historia canónica | Cinco migraciones EF ordenadas y su model snapshot. |
| Datos Development | Seed sintético, determinista e idempotente; no es información de Production. |

## Qué vive aquí

| Ruta | Responsabilidad |
| --- | --- |
| `Elevant.Persistence/` | DbContext, Identity EF, mappings, convenciones, migraciones y seed. |
| `Elevant.DatabaseTool/` | El ejecutable .NET implementa `verify-target` y `seed-development`. Su entrypoint de contenedor despacha `migrate`: primero verifica el destino y después ejecuta el bundle EF. Son comandos one-shot fuera del request path. |
| `scripts/` | Creación/aplicación de migraciones, provisionamiento y utilidades SQL revisadas. |
| `tests/scripts/` | Pruebas del tooling, credenciales, manifests y acceso Development. |
| Compose del stack local | SQL → provisioner → migrator → seeder → API. |
| `compose.development.database.yml` | Modelo revisado del ciclo persistente/operaciones de Development. |
| `compose.development.release.yml` | Migrator y seeder one-shot de una release Development. |
| Dockerfiles | Imágenes separadas para operaciones y bundle de migración/release. |

Esta nota no reproduce la operación del VPS; los runbooks correspondientes pertenecen al área operativa.

## Cadena de migraciones v1

El commit verificado contiene, en orden:

1. `V1_01_Platform`;
2. `V1_02_IdentityReference`;
3. `V1_03_WorkforceCommercial`;
4. `V1_04_Operations`;
5. `V1_05_MobileAudit`.

Las migraciones son la historia del esquema. Los prototipos pueden sugerir una capacidad, pero no autorizan reescribir una migración aplicada ni agregar columnas desde SSMS. Un cambio estructural nuevo usa una migración aditiva revisada.

## Relación con las aplicaciones

| Aplicación | Relación correcta con DevelopmentDB |
| --- | --- |
| Private Web | Consume contratos HTTP; nunca tabla, connection string ni identidad SQL. |
| Public Web | Consume contratos HTTP tenant-scoped; nunca consulta SQL desde Next/browser. |
| Mobile Agent | Sincroniza mediante API; AsyncStorage es caché/outbox, no réplica autoritativa. |
| API | Ejecuta casos de uso con identidad SQL de aplicación y Persistence. |
| Herramienta de base | Verifica destino, aplica migración/seed u operación one-shot fuera del request path. |

El modelo incluye identidad, referencia, personal, contratos, operaciones, integración móvil, outbox y auditoría. Esto demuestra estructura persistente; no demuestra que existan endpoints o reglas completas para cada tabla.

## Invariantes relevantes para consumidores

- Development y la futura Production son bases físicas distintas que deben aplicar la misma cadena ordenada.
- El catálogo de Development tiene nombre exacto y marcador `infra.database_instances` validado por tooling/readiness.
- Claves internas usan `bigint identity`; agregados expuestos usan UUID; instantes son UTC `datetimeoffset(3)`; agregados mutables usan `rowversion` donde se configuró.
- Relaciones operativas, contractuales y de auditoría evitan cascade delete.
- El modelo ofrece un vínculo opcional a la tarifa y campos opcionales de snapshot de importe/moneda para preservar la condición comercial ejecutada. Exigir su presencia y coherencia todavía es una regla pendiente; no debe asumirse como invariante aplicada.
- KPIs, contadores y etiquetas derivadas son proyecciones, no tablas autoritativas por defecto.
- Binarios de evidencia no pertenecen a SQL. *Posterior al commit verificado (código de `39a85a46`): SQL conserva sus metadatos, claves y SHA-256, y los bytes viven en un bucket S3 privado ([medios privados](../04-arquitectura/medios-comerciales-privados.md)).*

Consulta [Base de datos v1](../../docs/architecture/database-v1.md) para el modelo completo y [Dominio](../03-dominio/README.md) para significado, coherencias implementadas y brechas.

## Desarrollo local

Para levantar el stack completo desde la raíz:

```powershell
Copy-Item database/DevelopmentDB/.env.example database/DevelopmentDB/.env
# Sustituye todos los placeholders y conserva .env fuera de Git.
$localCompose = 'database/DevelopmentDB/compose' + '.' + 'local.yml'
docker compose --env-file database/DevelopmentDB/.env `
  -f $localCompose up --build
```

Para crear/aplicar migraciones solo en el flujo revisado:

```powershell
./database/DevelopmentDB/scripts/add-migration.ps1 -Name NombreAditivo
./database/DevelopmentDB/scripts/update-database.ps1 -Environment Development
```

Antes de aceptar una migración se inspeccionan operaciones/SQL, se prueba una base limpia y un upgrade desde el esquema anterior, y se ejecuta el pending-model check descrito en [API compartida](api-compartida.md).

## Pruebas y verificaciones

- `DatabaseModelTests` comprueba convenciones y estructura esperada del modelo EF.
- `DatabaseTargetGuardTests` verifica ambiente, catálogo y la confirmación explícita requerida para Production; no verifica el marcador persistido.
- `DatabaseInstanceVerifier` valida el marcador inmutable; `SqlServerMigrationTests` y readiness ejercitan esa verificación con SQL Server.
- `MigrationPolicyTests` protege reglas de migraciones.
- `SqlServerMigrationTests` prueba la cadena en SQL Server cuando está disponible.
- scripts de test verifican manifiestos, transporte seguro de contraseña y contrato de acceso humano Development.
- la solución .NET incluye tanto Persistence como DatabaseTool y se restaura con manifests bloqueados.

## Configuración y secretos

- `.env.example` declara nombres y placeholders; el `.env` real nunca se versiona.
- Hay identidades separadas para bootstrap/DBA, migración, aplicación, seed, health y backup.
- La API usa privilegio mínimo y nunca `sa` ni la identidad de migración.
- Las contraseñas llegan al tooling por variables protegidas; no se imprimen ni se pasan como argumentos visibles de `sqlcmd`.
- Compose y documentación no autorizan publicar SQL Server en Internet.

El acceso humano de Development es una frontera controlada y separada para manipular datos sintéticos; DDL, backups y administración continúan denegados. Lee el [contrato de acceso SQL](../../docs/security/database-access.md) antes de usarlo. No copies cuentas, endpoints ni contraseñas al Vault.

## Nombres de la semilla en una base ya sembrada (1 de diciembre de 2026)

La rama `fix/datos-demo-nombres` cambia los nombres de las personas demo del seed Development (CN-40). Los servicios (CN-35) y el aeropuerto (CN-39) ya estaban en español desde `45dc5526`. Al cierre de esta nota el cambio **no está desplegado** en el VPS.

**Por qué la base del VPS conserva los nombres viejos.** El seeder sólo inserta: `SeedPersonAsync` busca a la persona por e-mail y no la renombra, `SeedRoleAsync` busca el rol por `NormalizedName` y los servicios se buscan por código. Los e-mails, los public ids, las identificaciones y el código `RAMP_AGENT` no cambian, así que la corrida del seed en el VPS no falla y tampoco toca lo que ya existe. Sólo una base sembrada desde cero recibe los nombres nuevos.

**Procedimiento del operador después del despliegue.** Se hace desde la aplicación con una cuenta autorizada. Nunca se usa SQL.

1. **CN-35, servicios.** Si el catálogo del VPS todavía muestra servicios en inglés, ve a Contratos › Catálogo AVIAM › «Editar» y guarda el nombre en español (`updateManagedService`):

   | Nombre viejo | Nombre nuevo |
   | --- | --- |
   | Baggage handling | Manejo de equipaje |
   | Passenger boarding bridge operation | Operación de pasarela de abordaje |

   Las facturas emitidas, los documentos firmados y los snapshots del historial conservan la etiqueta anterior porque son hechos inmutables.
2. **CN-40, personas con expediente de empleado.** Ve a Gestión Humana › Empleados › «Editar expediente» y cambia el nombre y el apellido.

   El seed creó a estas personas con una identificación provisional (tipo `Synthetic`, número `DEV-*-001`), así que el formulario la vacía y avisa «Este expediente tiene una identificación provisional: registre la real.». No se puede guardar sólo el nombre: la API exige una cédula, residencia o pasaporte con formato válido y único (si no, responde `identification_invalid` o `identification_in_use`). Para estas personas demo registra el pasaporte de prueba de la tabla: cumple ICAO 9303 (6 a 9 letras y dígitos, con al menos un dígito), es distinto por persona y reemplaza la identificación provisional. El seed no depende de ese valor porque busca a las personas por e-mail, y `verify-development` reconoce a Gestión Humana por sus ids públicos y su e-mail, no por la identificación (9 de diciembre de 2026: la promoción de la base de `81992ccf` falló en el VPS porque aún exigía `DEV-HR-001`). Si un pasaporte de la tabla ya estuviera en uso, cambia el número final por otro libre.


   | Nombre viejo | Nombre nuevo | Cuenta o expediente | Pasaporte de prueba |
   | --- | --- | --- | --- |
   | Alex Operations | Alejandro Ortiz | DEV-EMP-OCC-001 | DEMO0001 |
   | Riley Ramp | Rubén Ramírez | DEV-RA-001 (agente de rampa) | DEMO0002 |
   | Camila Development | Camila Duarte | DEV-EMP-HR-001 | DEMO0003 |
   | Daniela Contracts | Daniela Contreras | DEV-EMP-CON-001 | DEMO0004 |
   | Sofia Finance | Sofía Fernández | DEV-EMP-FIN-001 | DEMO0005 |
   | Ariana Gobernanza | Ariana Gómez | DEV-EMP-TI-001 (sólo si existe la cuenta de superadministrador) | DEMO0006 |
   | Valeria Candidata | Valeria Cabrera | DEV-EMP-FIN-002 | DEMO0007 |
   | Mateo Candidato | Mateo Cordero | DEV-RA-002 | DEMO0008 |

3. **Lo que se queda como está:**
   - **Casey Airline → Carolina Espinal.** Es el contacto de la aerolínea y no tiene expediente de empleado, así que conserva su nombre hasta que exista una edición del nombre de cuenta. La solicitud de afiliación sembrada también conserva su `ContactName`.
   - **«Ramp Agent» → «Agente de rampa».** El rol queda con su nombre viejo porque `UpdateRole` está retirado.
   - **CN-39, aeropuerto.** Ninguna API renombra aeropuertos, así que el aeropuerto se queda como está en el VPS. Esta decisión está aceptada.
   - **Nombres ya guardados.** Las firmas, los snapshots de facturas y los registros de auditoría o de historial guardaron el nombre vigente cuando se crearon, y no cambian.

**Efecto en las pruebas E2E del ciclo.** `frontend/public-web/tests/e2e-cycle` espera «Rubén Ramírez» como agente. Contra una base ya sembrada, sea el VPS o un volumen persistido de `elevant-vps16`, pasa sólo después de renombrar al agente con el paso 2 o al sembrar una base nueva.

## Equipo de habilitación GPU en español (2 de diciembre de 2026)

La rama `fix/c4-textos` cambia en la semilla Development el nombre del equipo de habilitación `GPU` de «Ground power unit» a «Unidad generadora de energía (GPU)» (CN-72). Al cierre de esta nota el cambio **no está desplegado** en el VPS.

**Por qué la base del VPS conserva el nombre viejo.** El seeder busca el equipo por el código `GPU` y no lo renombra, así que sólo una base sembrada desde cero recibe el nombre nuevo.

**Procedimiento del operador después del despliegue.** Se hace desde la aplicación con una cuenta de Gestión Humana. Nunca se usa SQL.

1. Ve a Gestión Humana › Configuración › «Equipos de habilitación».
2. En la fila `GPU` pulsa «Editar», escribe «Unidad generadora de energía (GPU)» y guarda (`UpdateHumanResourcesEquipmentType`). El código `GPU` no cambia: está en uso y la API rechaza cambiarlo (`code_in_use`), pero acepta el nombre nuevo.

**Lo que se queda como está.** Los avisos de Gestión Humana que ya se enviaron («Habilitación Ground power unit · …») guardaron el asunto al crearse y no cambian. Los avisos nuevos y las pantallas que leen el equipo muestran el nombre nuevo después del paso 2.

## Ciudades del vuelo demo en español (2 de diciembre de 2026)

Las listas «Origen» y «Destino de la salida» del vuelo demo en Superadmin mostraban ciudades en inglés: «Havana», «Mexico City», «New York», «London», «Frankfurt-am-Main» (CN-72). Esos nombres **no vienen de la semilla**. Son filas de `ref.airports` que el feed de vuelos guardó con el nombre de municipio del proveedor, así que no hay semilla que corregir ni dato que renombrar con SQL.

**Cambio en la rama `fix/c4-textos`.** La corrección es sólo de presentación en AVIAM Web: una tabla de traducción por código IATA ([mapeo](../../frontend/private-web/src/features/governance/airportCityNames.js), [pruebas](../../frontend/private-web/src/features/governance/airportCityNames.test.js)) que usa el [panel del vuelo demo](../../frontend/private-web/src/features/governance/DemoFlightsPanel.jsx). Por ejemplo, HAV se muestra como La Habana, MEX como Ciudad de México, JFK como Nueva York, LHR como Londres y FRA como Fráncfort del Meno. El formulario sigue enviando el código IATA. El mapeo sólo traduce mientras el nombre guardado sea el inglés esperado del proveedor. Por eso conservan su nombre los homónimos (London, Ontario), las ciudades sin nombre común en español (Miami, Toronto) y cualquier nombre que alguien ya haya editado. La estación PUJ no cambia (como CN-39). Al cierre de esta nota el cambio **no está desplegado** en el VPS.

**Lo que se queda como está.** Las filas de `ref.airports` en el VPS conservan la ciudad en inglés del proveedor. Las demás pantallas que muestran la ciudad de un aeropuerto, como las rutas y los mapas del OCC, siguen mostrando el nombre guardado.

## Límites y brechas

- **Límite actual:** las aplicaciones no deben acoplarse a nombres de tabla ni entidades EF.
- **Límite actual:** una operación CRUD de datos Development no sustituye una migración para cambios estructurales.
- **Brecha de aplicación:** gran parte del modelo aún no tiene casos de uso ni endpoints públicos.
- **Brecha cerrada:** posterior al commit verificado de esta nota (código de `39a85a46`), la API guarda archivos y evidencias en un bucket S3 privado con metadatos y SHA-256 en SQL; la retención y el antivirus siguen abiertos ([brechas del dominio](../03-dominio/brechas-y-preguntas-abiertas.md)).
- **Desconocido:** qué partes del modelo v1 necesitarán ajustes al implementar los primeros vertical slices; se decidirá con pruebas y reglas, no desde fixtures.
- **Futuro explícito:** `database/ProductionDB` permanece reservado y no es una dependencia desplegada actual.

## Fuentes y relaciones

- [README de DevelopmentDB](../../database/DevelopmentDB/README.md)
- [DbContext actual](../../database/DevelopmentDB/Elevant.Persistence/Persistence/ElevantDbContext.cs)
- [API compartida](api-compartida.md)
- [Entidades y relaciones v1](../03-dominio/entidades-y-relaciones-v1.md)
- [Mapa de aplicaciones](README.md)
