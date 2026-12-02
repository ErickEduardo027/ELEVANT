---
id: aplicaciones-api-compartida
title: "API compartida"
type: architecture
area: backend
status: verified
maturity: evolving
evidence: repo-verified
owner: equipo-elevant
last_verified: "2026-11-10"
verified_commit: "39a85a46ae089239e22edce448a4d77771680b46"
sources:
  - global.json
  - Directory.Build.props
  - Directory.Packages.props
  - backend/AGENTS.md
  - backend/README.md
  - backend/Elevant.Api/appsettings.json
  - backend/Elevant.Api/appsettings.Development.json
  - backend/Elevant.Api/appsettings.Production.json
  - backend/Elevant.Api/Extensions/ApplicationBuilderExtensions.cs
  - backend/Elevant.Api/Extensions/ServiceCollectionExtensions.cs
  - backend/Elevant.Api/Controllers/SystemController.cs
  - backend/Elevant.Api/Controllers/AuthenticationController.cs
  - backend/Elevant.Api/Controllers/GovernanceResults.cs
  - backend/Elevant.Api/Controllers/FinanceResults.cs
  - backend/Elevant.Api/Controllers/OperationalPresenceController.cs
  - backend/Elevant.Application/Operations/OperationalPresence.cs
  - backend/Elevant.Api/Hubs/AccountChangeDispatchWorker.cs
  - backend/Elevant.Api/Hubs/HubOriginGuard.cs
  - backend/Elevant.Api/Hubs/PublicCatalogHub.cs
  - backend/Elevant.Api/Hubs/README.md
  - database/DevelopmentDB/Elevant.Persistence/Operations/MasterDataCommand.cs
  - packages/api-client/openapi/elevant-v1.json
  - docs/api/openapi-contract.md
tags:
  - aplicaciones
  - backend
  - api
  - dotnet
  - openapi
---

# API compartida

`Elevant.Api` es la única puerta a reglas, datos e integraciones para Private
Web, Public Web y Mobile Agent. En el commit verificado publica 400
operaciones de negocio y técnicas en OpenAPI v1, con autenticación JWT y una
política que exige sesión salvo en las operaciones declaradas anónimas. Esta
nota describe el código; no acredita qué versión corre en el VPS.

## Ficha de frontera

| Dimensión | Estado verificado |
| --- | --- |
| Consumidores | Los tres clientes del repositorio, por HTTPS y con el cliente compartido `@elevant/api-client`. |
| Responsabilidad | Casos de uso, autorización por departamento, organización y estación, persistencia y adaptadores externos. |
| Forma | Monolito modular .NET 10 con capas probadas por pruebas de arquitectura. |
| Contrato | 400 operaciones en 349 rutas del [snapshot](../../packages/api-client/openapi/elevant-v1.json); la tabla de abajo las reparte por prefijo. |
| Escrituras | `Idempotency-Key` UUID en la cabecera, o `requestId` en el cuerpo en los módulos que ya lo publicaban; versión esperada (`rowversion` en Base64, `If-Match` o `expectedVersion`); Problem Details con un `code` estable. |
| Tiempo real | Tres hubs SignalR que solo anuncian cambios; el cliente relee por REST. |
| Fuera de alcance | Production, proveedor fiscal real, pasarela de tarjeta real y conciliación bancaria. |

## Stack actual

- SDK .NET 10 fijado en `global.json` y target común en `Directory.Build.props`.
- ASP.NET Core con controllers, versionado por segmento de URL y JSON camelCase.
- Swashbuckle para OpenAPI v1; Swagger se expone en Development y, con
  `Swagger:Enabled`, en Testing, nunca en Production.
- EF Core SQL Server a través del proyecto Persistence compartido.
- JWT Bearer HMAC-SHA256 de tipo `at+jwt`: cada petición comprueba además el
  sello de seguridad vigente de la cuenta en SQL.
- SignalR, almacenamiento S3 privado (`AWSSDK.S3`), PDF con PDFsharp, hojas
  OpenXML y correo por SMTP.
- xUnit v3 para pruebas unitarias, de arquitectura e integración con SQL Server.

## Capas y responsabilidades

| Proyecto | Responsabilidad | Restricción principal |
| --- | --- | --- |
| `Elevant.Domain` | Entidades, enums, catálogo de permisos y reglas puras. | Sin dependencia de framework. |
| `Elevant.Application` | Casos de uso y puertos por módulo: Operations, Commercial, Finance, Identity e Integration. | Sin infraestructura. |
| `Elevant.Contracts` | Requests y responses HTTP. | Nunca expone entidades EF. |
| `Elevant.Infrastructure` | Adaptadores de proveedores, PDF, correo y pasarela. | Detrás de puertos de Application. |
| `Elevant.Persistence` | EF Core, stores, migraciones y seed de Development. | Vive en `database/DevelopmentDB`. |
| `Elevant.Api` | Composition root: controllers, hubs, workers y OpenAPI. | No contiene reglas de dominio ni ejecuta migraciones o seeds al arrancar. |

## Superficie HTTP por prefijo

| Prefijo `/api/v1/…` | Operaciones | Qué sirve |
| --- | --- | --- |
| `finance` | 97 | Tarifarios, paquetes, reglas de cierre, «Por facturar», emisión, facturas, cobros, notas, charters, CxP, gastos, reportes e Inicio. |
| `governance` | 64 | Usuarios, perfiles y validaciones por departamento, clientes, aerolíneas, estaciones, correo y auditoría de Superadministración. |
| `occ` | 63 | Planificación, posiciones, cobertura, feed de vuelos, tráfico, datos maestros, revisión, incidencias, documentos, tabletas y reportes. |
| `human-resources` | 47 | Empleados, puestos, requisiciones, habilitaciones, carnets, turnos, disponibilidad, asistencia, agentes de rampa y reportes. |
| `contracts` y `contract-versions` | 37 | Solicitudes comerciales, catálogo, borradores, enmiendas, permisos, documentos, firmas, vigencia y ciclo de vida. |
| `airline/portal`, `airline/contract-drafts` y `airline/permits` | 30 | Portal de la aerolínea: arranque, operaciones, contratos, borradores, permisos, usuarios, facturas, cartera y tarjeta. |
| `ramp` | 23 | Tableta: operaciones asignadas, hitos, servicios, cargos, checklist, documentos, incidencias, charter, entrega y agenda. |
| `auth` | 10 | Sesión, código por correo, refresh, cierre, contraseña, activación y restablecimiento. |
| `chat` | 8 | Conversaciones de la operación y presencia. |
| `service-closures` | 4 | Clausura de servicios del catálogo. |
| `operations` | 3 | Borradores de asistencia de OCC y del agente. |
| `public` | 3 | Catálogo público y solicitudes públicas. |
| `media`, `mobile`, `notifications` y `department-notifications` | 8 | Medios privados, vínculo de la tableta y notificaciones. |
| `changes`, `commercial` y `system` | 3 | Feed de cambios por cursor, opciones de afiliación y `GET /api/v1/system/ping`. |

Son anónimas solo las operaciones de sesión, activación y restablecimiento de
cuenta, el catálogo y las solicitudes públicas, los medios publicados, las
opciones de afiliación y el ping. Fuera de OpenAPI quedan `/health`, que no
consulta dependencias, `/health/ready`, que verifica SQL, catálogo y marcador
del ambiente, y `/swagger/v1/swagger.json` donde está permitido.

## Contrato con los clientes

El [snapshot](../../packages/api-client/openapi/elevant-v1.json) es la fuente
del cliente TypeScript: Orval genera los tipos y una capa manual valida cada
respuesta y convierte los fallos en errores con el `code` de Problem Details.
Un endpoint nuevo actualiza implementación, snapshot, salida generada,
validadores y consumidores afectados; los clientes nunca importan tipos EF.
Una respuesta que lee la APK desplegada no gana claves nuevas: sus validadores
rechazan las desconocidas.

*1 de diciembre de 2026 (CN-34, en la rama `fix/paquetes-orden-y-estimacion`,
todavía sin desplegar en el VPS):* la única excepción es la respuesta de
`GET finance/invoicing/pending-operations`, que gana el campo opcional y
anulable `estimatedTax`: el ITBIS estimado línea a línea, como la factura.
Solo la consume AVIAM Web. Ni la APK ni el portal leen esa respuesta. La web
desplegada antes del cambio rechaza la clave desconocida, así que «Por
facturar» responde con error de contrato durante los minutos que pasan entre el
despliegue de la API y el de la web. Las dos se despliegan juntas.

## Escrituras, versiones y errores

- **Idempotencia.** El mismo cuerpo con la misma clave devuelve el resultado
  original sin repetir auditoría, correos ni avisos; otra clave con el mismo
  cuerpo es otro intento, y la misma clave con otro cuerpo responde 409
  `idempotency_conflict`. Los comandos nuevos de Finanzas usan
  [`MasterDataCommand`](../../database/DevelopmentDB/Elevant.Persistence/Operations/MasterDataCommand.cs):
  recibo, trabajo y commit en una transacción serializable.
- **Versión esperada.** Una versión vieja responde 409 `version_conflict` y
  el cliente relee antes de formar otro intento.
- **Problem Details.** Las salidas 4xx y 5xx llevan `Extensions["code"]`
  ([GovernanceResults](../../backend/Elevant.Api/Controllers/GovernanceResults.cs));
  una ruta de Finanzas retirada que un cliente viejo aún llama responde 410
  `legacy_finance_route_retired` ([FinanceResults](../../backend/Elevant.Api/Controllers/FinanceResults.cs)).
  Una excepción inesperada produce un 500 genérico con `traceId`, sin texto
  interno.
- **Agente no elegible (1 de diciembre de 2026, rama sin desplegar).** En
  `POST occ/planning/turnarounds/{id}/assignment`, asignar un agente que no es
  elegible responde 409 `agent_not_eligible` con el título «El agente no es
  elegible para este vuelo.», `reasons` en el orden de la política de
  elegibilidad y `missingPermits` con los nombres de los permisos que le
  faltan, los mismos que dan las opciones; cada lista se omite cuando está
  vacía ([OccPlanningController](../../backend/Elevant.Api/Controllers/OccPlanningController.cs)).
  Un agente que no está entre los candidatos de la estación recibe el código
  sin motivos. Los demás conflictos de la asignación (agente desconocido,
  asignación abierta, contrato o servicios, checklist) siguen sin código, y
  unas opciones viejas siguen respondiendo 412. No cambian el DTO ni el
  OpenAPI.

## Tiempo real

| Hub | Quién se conecta | Qué recibe |
| --- | --- | --- |
| `/hubs/operations` | Cuentas autenticadas | `ChangedV1` con un `eventId` para los recursos operativos y de Finanzas. |
| `/hubs/notifications` | Cuentas autenticadas | `ChangedV1` con un `eventId` para las notificaciones. |
| `/hubs/public-catalog` | Cualquiera | `CatalogChangedV1` sin datos, cuando cambia el catálogo publicado. |

El aviso no lleva contenido: el cliente pide `GET /api/v1/changes` con su
cursor y después relee el recurso con sus permisos vigentes. El despachador
que proyecta el outbox y emite `ChangedV1`
([worker](../../backend/Elevant.Api/Hubs/AccountChangeDispatchWorker.cs)) se
enciende con `Realtime:AccountChangeDispatcherEnabled`, que es `false` por
defecto y `true` en `appsettings.Development.json`. Un navegador solo abre un
WebSocket desde un origen de la allowlist
([guarda de origen](../../backend/Elevant.Api/Hubs/HubOriginGuard.cs)). La
lista de «eventos futuros» del [README de hubs](../../backend/Elevant.Api/Hubs/README.md)
está desfasada frente a ese código. Detalle en el
[feed de cambios](../04-arquitectura/feed-de-cambios-operativos.md).

## Configuración segura

| Grupo | Propósito | Regla |
| --- | --- | --- |
| Connection string y ambiente | Conectar al catálogo físico correcto. | Valor fuera de Git; identidad de aplicación de privilegio mínimo. |
| `Authentication:*` | Emisor, audiencia, clave de firma y duración del access token. | La API no arranca sin una clave válida; nunca se versiona. |
| CORS | Orígenes exactos de las dos webs. | Mobile nativo no depende de CORS; CORS no autentica. |
| Rate limiting | Ventana fija por dirección de la conexión, con un límite menor para crear sesiones. | Protección técnica, no autorización. *Posterior al commit verificado (código de `e098ccde`):* `appsettings.Development.json` sube el límite general de 100 a 600 peticiones por minuto, porque en una presentación la consola, Superadministración y la tablet comparten la dirección; va en la imagen, sin variable en el VPS ([ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md)). |
| `CardPayments:Mode` | Pasarela de tarjeta. | `Disabled` por defecto; `Simulated` solo arranca en Development, Test o Testing. |
| `DemoFlights:Mode` | Vuelos demo de Superadministración. | *Posterior al commit verificado (código de `cba00f73`):* `Disabled` por defecto y en `appsettings.Production.json`; `Enabled`, el valor de `appsettings.Development.json`, solo arranca en Development, Test o Testing ([ADR-0041](../../docs/adr/0041-demo-flights-and-punta-cana-stands.md)). |
| `AeroDataBox:*` y `OpenSky:*` | Proveedores de vuelos y tráfico. | Apagados por defecto; la clave solo llega por configuración secreta. |
| `AirTraffic:*` | Imagen aérea del mapa del OCC: adsb.fi y adsb.lol de relevo. | *Posterior al commit verificado (código de `77dff268` a `e098ccde`):* `Enabled` es `false` por defecto y en `appsettings.Production.json`, y `appsettings.Development.json` lo enciende con `Providers` `AdsbFi` y `AdsbLol`. Lee la red solo con demanda, cada 10 segundos como mínimo; la clave opcional, solo de adsb.lol, llega por configuración secreta. Un valor fuera de rango impide arrancar ([ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md)). |
| `AviationWeather:*` | Clima del aeródromo del OCC: el METAR y el TAF de aviationweather.gov. | *Posterior al commit verificado (código de `65f9446f` y `eeac6d1e`):* `Enabled` es `false` por defecto y en `appsettings.Production.json`, y `appsettings.Development.json` lo enciende. `BaseUrl` es la Data API (`https://aviationweather.gov/api/data/`) y tiene que ser una dirección `https` absoluta: un valor inválido impide arrancar. No hay clave. La API llama al servicio solo cuando alguien lee el clima y guarda en memoria lo que responde, el METAR 5 minutos y el TAF 30 ([ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md)). |
| SMTP y almacenamiento S3 | Correo y bytes privados. | Secretos fuera de Git. |

Los archivos `appsettings*.json` y `.env.example` contienen forma y
placeholders seguros. No copies valores reales a documentación, logs ni
imágenes.

Posterior al commit verificado de esta nota (`6cbfb273`): el entorno con el
que la API compara `CardPayments:Mode` sale de `DOTNET_ENVIRONMENT`, de
`ASPNETCORE_ENVIRONMENT` o, si faltan, de la clave `environment` del host, la
que fija `UseEnvironment`; sin ninguno es `Production`
([ADR-0040](../../docs/adr/0040-billing-cycle-invoicing-from-operations-card-collections-credit-notes-and-payables.md)).

## Presencia operativa

El [controlador](../../backend/Elevant.Api/Controllers/OperationalPresenceController.cs)
lee la presencia de las operaciones que el lector ya puede ver y actualiza el
lease del propio sujeto JWT. El [registro](../../backend/Elevant.Application/Operations/OperationalPresence.cs)
vive en memoria: 90 s de expiración, 5 min de actividad y 24 h de retención,
más el estado elegido por la propia cuenta y un mensaje de hasta 80
caracteres. Se pierde al reiniciar la API y presupone una sola instancia.

*Posterior al commit verificado de esta nota (código de `77dff268` a
`e098ccde`):* la imagen aérea del mapa del OCC también vive en memoria
([servicio](../../backend/Elevant.Application/Operations/AirPicture/AirPictureService.cs)):
los aviones, sus estelas de hasta 3 horas, la demanda y el contador diario de
adsb.lol. Un worker de la API lee la red solo mientras alguien pide la imagen,
y nada se guarda en SQL. Un reinicio la vacía, y una segunda instancia tendría
su propia imagen y duplicaría las lecturas de la red
([ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md)).

## Motor común de reportes

*Posterior al commit verificado de esta nota (PR B del plan de reportería, 21 de
noviembre de 2026):* los reportes de OCC, Gestión Humana y Finanzas se exportan
en PDF y Excel con un solo motor
([ADR-0048](../../docs/adr/0048-motor-comun-de-reportes.md)).

- **Qué lleva cada documento.**
  [`ReportDocument`](../../backend/Elevant.Application/Documents/ReportDocument.cs)
  reúne:
  - el área, la estación con su nombre y el período, o la fecha de corte;
  - los filtros aplicados con su nombre legible;
  - «Generado el … (hora local de la estación) por …»;
  - las columnas tipadas, la fila de totales (una por moneda si se mezclan) y
    el resumen con contexto («de 40 operaciones (7.5 %)»).
- **Cómo se renderiza.** Lo hacen
  [`ReportPdfRenderer` y `ReportXlsxRenderer`](../../backend/Elevant.Infrastructure/Documents/):
  - **PDF:** membrete con logo, ajuste por palabra sin «...», encabezado
    repetido, cifras a la derecha con miles, orientación automática y «Página X
    de Y»;
  - **Excel:** encabezado navy congelado, autofiltro, formatos reales de
    importe, fecha, hora y porcentaje, totales `SUBTOTAL(109, …)` y una hoja
    «Filtros».
- **CSV.** Se conserva el de cada área.
- **Filtros y catálogos nuevos.** Son aditivos:
  - **OCC:** `airlineId`, `status`, `agentId` y `terminalId` según el reporte.
    `ListOccReports` publica los filtros, los tipos de columna y `asOfDate`, y
    hay un reporte nuevo, «Asignaciones de cobertura» (`coverage-assignments`).
  - **Gestión Humana:** el rango llega a 366 días y se añade
    `GET human-resources/reports`. «Exportar» se comprueba antes de leer o
    renderizar.
  - **Finanzas:** `filters`, el `context` de los indicadores y `asOfDate` en
    cuentas por cobrar y por pagar.
- **Corrección de «Elegibles».** En la cobertura de habilitaciones, «Elegibles»
  cuenta los agentes formados en cada equipo, con la plantilla de la estación
  aparte (`stationAgents`).

## Reportes nuevos

*Posterior al commit verificado de esta nota (PR C del plan de reportería, 21 de
noviembre de 2026):* el motor suma reportes tabulares de Contratos, Gestión
Humana y el portal, dos de Finanzas y el estado de cuenta en PDF y Excel
([ADR-0048, «Reportes nuevos»](../../docs/adr/0048-motor-comun-de-reportes.md)).

- **Rutas.**
  - `api/v1/contracts/reports`: contratos y vigencias, tarifas pactadas,
    solicitudes comerciales y permisos de aerolíneas, con
    `contracts.reports.read`.
  - `api/v1/human-resources/table-reports`: plantilla de personal y
    trazabilidad y auditoría.
  - `api/v1/airline/portal/reports`: operaciones y servicios, facturas y pagos
    y estado de cuenta, siempre de la aerolínea de la sesión.
  - `GET finance/statements/export`: el estado de cuenta. El PDF es el
    documento imprimible del PR E y el Excel sale del motor. *Posterior:*
    `airlineId` es opcional; sin él se exporta el consolidado «Todas las
    aerolíneas», agrupado por aerolínea, en PDF y Excel del motor.
  - `GET finance/receipts/{receiptId}/document`: el recibo de un cobro de
    Tesorería en PDF, con `finance.receipts.read`.
  - `GET airline/portal/operations/{operationId}/flight-report/pdf`: el Reporte
    de vuelo de una operación aprobada por OCC, solo de la aerolínea de la
    sesión y de las estaciones que cubren sus contratos; cualquier otra es 404.
  - En el catálogo de Finanzas entran «Facturas emitidas» y «Cobros».
- **Mismo contrato.** Todos los reportes tienen:
  - catálogo con filtros y período (`none`, `range`, `asOf`);
  - página con totales, resumen, filtros y «generado por»;
  - exportación PDF, Excel o CSV con límites de filas, «Exportar» comprobado
    antes de leer y auditoría `{área}.report.exported`.
- **Pendiente.** Las pantallas internas de AVIAM Web para estos reportes son de
  otro PR. El portal ya descarga sus reportes y el estado de cuenta.

## Validación local

Los comandos de restauración, compilación, pruebas y deriva del modelo EF
viven en [CLAUDE.md](../../CLAUDE.md) y en el [README del backend](../../backend/README.md).
Las pruebas SQL usan una instancia real cuando está configurada; si no, CI es
la autoridad.

## Brechas reales

- Production no existe: necesita su propio plan.
- El e-CF y la pasarela de tarjeta son simulaciones; no hay proveedor fiscal
  ni pasarela reales.
- No hay conciliación bancaria ni obtención automática de tasas.
- Algunos comandos aceptan todavía la `Idempotency-Key` opcional, y la emisión
  de facturas `operationVersions` opcional, a la espera del paso «contract»
  ([brechas](../03-dominio/brechas-y-preguntas-abiertas.md)).

## Fuentes y relaciones

- [README del backend](../../backend/README.md) y [contrato OpenAPI](../../docs/api/openapi-contract.md)
- [Composición de servicios](../../backend/Elevant.Api/Extensions/ServiceCollectionExtensions.cs) y [pipeline](../../backend/Elevant.Api/Extensions/ApplicationBuilderExtensions.cs)
- [OpenAPI, HTTP y SignalR](../04-arquitectura/openapi-http-y-signalr.md)
- [DevelopmentDB compartida](developmentdb-compartida.md)
- [Fronteras de clientes](../02-producto/fronteras-de-clientes.md)
- [Mapa de aplicaciones](README.md)
