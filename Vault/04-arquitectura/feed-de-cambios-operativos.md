---
id: arquitectura-feed-cambios-operativos
title: "Feed de cambios operativos"
type: architecture
area: architecture
status: documented
maturity: evolving
evidence: repo-verified
owner: equipo-elevant
last_verified: "2026-11-04"
verified_commit: "c2c66bca855778021e1b42aad86ecdad1ecf1c93"
sources:
  - database/DevelopmentDB/Elevant.Persistence/Realtime/AccountChangeOutboxWriter.cs
  - database/DevelopmentDB/Elevant.Persistence/Operations/AirlineOperationChangeWriter.cs
  - database/DevelopmentDB/Elevant.Persistence/Operations/EfOccPlanningCommandStore.cs
  - database/DevelopmentDB/Elevant.Persistence/Realtime/OccPlanningChangeWriter.cs
  - database/DevelopmentDB/Elevant.Persistence/Operations/RampOperationChangeWriter.cs
  - database/DevelopmentDB/Elevant.Persistence/Operations/OperationMessageChangeWriter.cs
  - database/DevelopmentDB/Elevant.Persistence/Operations/OperationalNotificationWriter.cs
  - database/DevelopmentDB/Elevant.Persistence/Operations/EfOperationalCommunicationStore.cs
  - backend/tests/Elevant.IntegrationTests/Persistence/SqlServerMigrationTests.Realtime.cs
  - docs/adr/0029-ramp-realtime-alerts-and-chat-read-state.md
  - frontend/private-web/src/features/shell/AppShell.jsx
  - frontend/private-web/src/features/chat/CanonicalChatRoute.jsx
  - frontend/private-web/src/features/admin-occ/useOccReviewQueue.js
  - frontend/private-web/src/features/admin-occ/shell/OccShellProvider.jsx
  - frontend/private-web/src/features/admin-occ/live/useOccResource.js
  - frontend/private-web/src/features/admin-occ/live/occRequestBudget.test.js
  - frontend/mobile-agent/src/app/chat.tsx
  - database/DevelopmentDB/Elevant.Persistence/Realtime/EfAccountChangeDispatcherStore.cs
  - database/DevelopmentDB/Elevant.Persistence/Realtime/EfAccountChangeReadStore.cs
  - database/DevelopmentDB/Elevant.Persistence/Persistence/Migrations/20260926062846_AccountChangeFeed.cs
  - backend/Elevant.Api/Hubs/AccountChangeDispatchWorker.cs
  - backend/Elevant.Api/Controllers/AccountChangesController.cs
  - backend/tests/Elevant.IntegrationTests/Persistence/SqlServerMigrationTests.cs
  - backend/tests/Elevant.IntegrationTests/Api/AccountChangesEndpointsTests.cs
  - packages/api-client/openapi/elevant-v1.json
  - packages/api-client/src/client.ts
  - frontend/private-web/src/services/accountChangeObserver.js
  - frontend/private-web/src/services/accountChangeObserver.test.js
  - frontend/private-web/src/features/admin-occ/CanonicalReadRoutes.test.jsx
  - frontend/private-web/src/features/flight-monitoring/FlightMonitoringRoute.jsx
  - frontend/private-web/src/features/positions-map/PositionsMapRoute.jsx
  - frontend/private-web/README.md
  - frontend/private-web/src/config/securityHeaders.mjs
  - frontend/private-web/Dockerfile
  - frontend/mobile-agent/src/services/mobile-change-observer.ts
  - frontend/mobile-agent/src/services/mobile-change-feed.ts
  - frontend/mobile-agent/tests/mobile-change-observer.test.js
  - frontend/mobile-agent/README.md
  - frontend/public-web/src/lib/airline-change-observer.ts
  - frontend/public-web/src/components/auth/AirlineSessionProvider.tsx
  - frontend/public-web/tests/unit/airline-change-observer.test.ts
  - frontend/public-web/README.md
  - frontend/public-web/next.config.ts
  - frontend/scripts/deployment/csp-tool.mjs
  - database/DevelopmentDB/Elevant.Persistence/Finance/FinanceApprovedServiceChangeWriter.cs
  - backend/tests/Elevant.IntegrationTests/Persistence/SqlServerMigrationTests.FinanceInvoiceChanges.cs
  - frontend/private-web/src/features/finance/invoices/InvoicesPage.jsx
  - frontend/private-web/src/features/finance/invoicing/useToInvoiceData.js
  - database/DevelopmentDB/Elevant.Persistence/Integration/EfDemoFlightStore.cs
  - database/DevelopmentDB/Elevant.Persistence/Integration/ProviderFlightAlerts.cs
  - frontend/private-web/src/features/planning/components/ProviderFlightsDialog.jsx
  - frontend/private-web/src/features/governance/DemoFlightsPanel.jsx
  - database/DevelopmentDB/Elevant.Persistence/Operations/EfDemoStationStore.cs
  - database/DevelopmentDB/Elevant.Persistence/Operations/StandAvailability.cs
  - docs/adr/0042-occ-air-picture-and-map-flights.md
  - backend/Elevant.Api/Controllers/OccMapController.cs
  - backend/Elevant.Application/Operations/AirPicture/AirPictureService.cs
  - database/DevelopmentDB/Elevant.Persistence/Operations/EfOccMapFlightStore.cs
  - frontend/private-web/src/features/admin-occ/live/occRequestPlan.js
  - backend/Elevant.Api/Controllers/OccWeatherController.cs
  - backend/Elevant.Infrastructure/Integrations/AviationWeather/AviationWeatherSource.cs
tags:
  - arquitectura
  - tiempo-real
  - outbox
  - signalr
---

# Feed de cambios operativos

Esta capacidad está implementada en la rama de integración de Development,
pero **no está promocionada al VPS**. SQL Server sigue siendo la autoridad:
la escritura de un mensaje o una notificación operativa agrega una pista al
outbox en la misma transacción. Un distribuidor proyecta esas pistas en
`infra.account_changes` bajo un bloqueo SQL que serializa los commits. La
identidad del feed, no la del outbox original, determina el orden del cursor.
Los reintentos no duplican una pista para el mismo destinatario.

El aviso SignalR `ChangedV1` contiene solamente un `eventId`; no contiene
mensajes, datos personales ni identificadores internos. Un fallo de WebSocket
no revierte la proyección. El cliente recupera el estado con
`GET /api/v1/changes?after&limit`, usando un cursor firmado y ligado a su
cuenta, y después vuelve a consultar el recurso mediante su endpoint REST.

La CSP de ambos clientes web permite únicamente el origen HTTPS de la API y
su equivalente exacto `wss://` para el hub. El certificador rechaza otros
hosts y comodines. Una prueba local de Public Web contra Development detectó
que la política anterior bloqueaba el WebSocket; después de corregirla, el
portal recargó sin ese error de consola. Esto no equivale a una medición de
latencia ni demuestra todavía la promoción de la nueva política al VPS.

Cada página revalida la cuenta, sus roles, membresías y estaciones vigentes;
una estación revocada deja de mostrar pistas antiguas. Para pistas de
operaciones de aerolínea, además exige un rol del portal y una membresía
vigente en la organización propietaria de la operación. Véanse el
[controlador](../../backend/Elevant.Api/Controllers/AccountChangesController.cs),
el [almacén de lectura](../../database/DevelopmentDB/Elevant.Persistence/Realtime/EfAccountChangeReadStore.cs)
y el [contrato OpenAPI](../../packages/api-client/openapi/elevant-v1.json).

Las [pruebas SQL](../../backend/tests/Elevant.IntegrationTests/Persistence/SqlServerMigrationTests.cs)
cubren permisos del rol de aplicación, chat idempotente, orden de proyección,
deduplicación, evento malformado y revocación de estación. El cliente
TypeScript [expone](../../packages/api-client/src/client.ts) `getAccountChanges`.
En la rama, [AVIAM Web](../../frontend/private-web/src/services/accountChangeObserver.js)
conecta los hubs y reconcilia el cursor ante aviso, foco, conexión recuperada
y sondeo de 25 segundos. En el OCC, desde el PR U2, el marco abre un solo
observador por pestaña para lo que comparten todas las pantallas
([Un observador por pestaña del OCC](#un-observador-por-pestaña-del-occ-pr-u2)).
Chat y Notificaciones OCC vuelven a consultar el recurso por REST: desde U6 los
dos escuchan en el observador del marco y ya no abren uno propio
([ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md), nota del 14 de
noviembre de 2026 sobre U6); sus [pruebas de rutas](../../frontend/private-web/src/features/admin-occ/CanonicalReadRoutes.test.jsx)
y [pruebas del observador](../../frontend/private-web/src/services/accountChangeObserver.test.js)
cubren invalidación, replay, fallos y cierre de sesión. [Mobile Agent](../../frontend/mobile-agent/src/services/mobile-change-feed.ts)
reconcilia por REST al volver al primer plano y cada 25 segundos mientras
permanece activo. Su [observador](../../frontend/mobile-agent/src/services/mobile-change-observer.ts)
descarta respuestas de sesiones reemplazadas, reinicia el cursor al cambiar
de cuenta y no confirma una página fallida. Las [pruebas](../../frontend/mobile-agent/tests/mobile-change-observer.test.js)
incluyen esos casos y el bundle Android compila. Los cambios de asignación,
inicio, entrega y revisión de una operación generan también pistas para las
cuentas vigentes de su aerolínea. [Public Web](../../frontend/public-web/src/lib/airline-change-observer.ts)
escucha el hub de operaciones, reconcilia el feed por REST y vuelve a consultar
la sesión y el bootstrap; conserva sondeo de 25 segundos y recuperación al
recobrar foco o conectividad. La prueba SQL cubre la revocación de membresía
de aerolínea sin perder otra membresía activa. Esto **no** demuestra todavía
navegación real con VPS o emulador, latencia p95, entrega con la app cerrada,
historial completo de aerolínea ni promoción remota.

En esta rama, asignar un agente a una operación OCC agrega también una pista
`occ_planning` para las cuentas OCC activas de la estación, en el mismo commit
que la asignación. La pista contiene el UUID de la estación, no datos del
agente ni del vuelo. Planificación, Monitoreo y Mapa de posiciones vuelven a
leer sus snapshots autorizados al recibirla; foco, reconexión y sondeo visible
permiten recuperación. La prueba SQL exige el destinatario y alcance de esa
pista; las pruebas de rutas comprueban la invalidación en Monitoreo y Mapa.
La entrega efectiva y latencia entre navegadores en el VPS siguen pendientes.

## Fase 3, bloque 1: rampa, alertas y lectura del chat

En la rama de la fase 3 ([ADR-0029](../../docs/adr/0029-ramp-realtime-alerts-and-chat-read-state.md)),
[RampOperationChangeWriter](../../database/DevelopmentDB/Elevant.Persistence/Operations/RampOperationChangeWriter.cs)
reparte las pistas de cada escritura de rampa. Las escrituras son: asignación, inicio,
checklist, servicio, incidente, recargo, corrección, entrega, decisión de OCC y cambio de
posición. En la rama del 1 de diciembre de 2026, sin desplegar, se suman la lectura del feed
de vuelos y el reloj del vuelo demo cuando mueven la ETA o la ATA de un tramo con agente
asignado (sección siguiente). Las pistas son:

- `occ_planning` para OCC;
- `ramp_operations` para los agentes asignados;
- `occ_review` para la cola de Revisión.

Los turnos, permisos y habilitaciones avisan `ramp_schedule` al propio agente. Un mensaje de
chat avisa `operation_messages` a OCC y a los agentes asignados, no solo a quien lo envía.

**Notificaciones.** Las nuevas son:

- `operation_assigned` para el agente;
- `operation_started` para OCC;
- `incident_reported` para OCC, como alerta;
- `flight_changed` para el agente.

**Lectura del chat.** La tabla `ops.operation_message_reads` guarda un cursor de lectura por
cuenta y operación, y ese cursor solo avanza. Con él, las conversaciones devuelven
`unreadCount` y `othersReadUpTo`, que dan los no leídos y el «Visto».

**AVIAM Web.** Muestra las notificaciones nuevas como aviso emergente, las incidencias como
alerta. La cola de Revisión se recarga sola.

**Mobile Agent.** Se conecta a los hubs SignalR y reconcilia el cursor al recibir `ChangedV1`.
Desconecta los hubs en segundo plano y conserva el sondeo de respaldo.

**Pruebas.** La [prueba SQL](../../backend/tests/Elevant.IntegrationTests/Persistence/SqlServerMigrationTests.Realtime.cs)
cubre el aviso a ambos lados, los no leídos, el «Visto» y que el cursor nunca retrocede. Esto
**no** demuestra todavía latencia en el VPS ni entrega con la app cerrada.

## Cambios del vuelo para el agente y avisos resueltos (CN-47/48/54)

*1 de diciembre de 2026.* Esta sección describe la rama `fix/avisos-y-api-operaciones`, que
todavía no está en `Development` ni en el VPS. Nada de esto está verificado en el VPS.

**El vuelo avisa al agente asignado (CN-47/54).** Antes, la lectura del feed de vuelos y el
reloj del vuelo demo cambiaban la ETA o la ATA de un tramo sin avisar a la tablet: el agente
solo veía el cambio al releer por otra causa.
[FlightLegAgentNotices](../../database/DevelopmentDB/Elevant.Persistence/Operations/FlightLegAgentNotices.cs)
guarda las horas estimada y real de cada tramo antes de sobrescribirlas y, antes de guardar,
revisa qué tramos cambiaron.

- **Pista.** Por cada operación con una asignación abierta cuyo tramo cambió, anuncia
  `ramp_operations` solo a los agentes asignados
  (`RampOperationChangeWriter.AnnounceToAgents`), sin repetir la pista `occ_planning` que ya
  emiten esas escrituras. Una operación sin asignación abierta no anuncia nada nuevo.
- **Avisos `flight_changed`.** Cada agente asignado recibe uno cuando aparece la hora real de
  llegada (el aterrizaje) y otro cuando el tramo cambia y su estimada queda 15 minutos o más
  detrás de la programada mientras no tiene hora real. Es uno por agente y tramo: un retraso
  mayor después no vuelve a avisar, los vaivenes de menos de 15 minutos solo dan la pista, y
  un agente asignado a un vuelo que ya iba retrasado recibe el aviso en el siguiente cambio
  del tramo. Solo avisa mientras el agente trabaja la operación (planificada, asignada, en
  curso o devuelta); una operación entregada o aprobada solo recibe la pista.
- **Sin repetición.** El origen del aviso es un UUID determinista por tramo y evento
  (`landed` o `delayed`, SHA-256 del UUID del tramo y el evento). Antes de insertar se mira
  la base y lo ya agregado en la misma escritura, así que la misma lectura ingerida otra vez
  no repite ni la pista ni el aviso, y el índice único (destinatario, tipo, origen) de
  `ops.operational_notifications` nunca rechaza la escritura.
- **Junto con las horas.** En el feed, la pista y los avisos se agregan antes del guardado
  que escribe las horas nuevas del tramo, así que se confirman juntos.
- **Dónde.** La ingestión de propuestas del feed
  ([EfFlightFeedSyncStore](../../database/DevelopmentDB/Elevant.Persistence/Integration/EfFlightFeedSyncStore.cs))
  y el vuelo demo
  ([EfDemoFlightStore](../../database/DevelopmentDB/Elevant.Persistence/Integration/EfDemoFlightStore.cs)):
  el toque en tierra, el despegue y «Terminar demo».

No hay tipos de aviso, pistas ni claves nuevas: la tablet recibe una pista `ramp_operations`
y un aviso `flight_changed` como los que ya conocía.

**La decisión resuelve los avisos de entrega (CN-48).** Antes, aprobar o devolver una entrega
dejaba sin leer los avisos `operation_submitted` de OCC, y la insignia de «Revisión» no
coincidía con «Por revisar».
[EfOccReviewStore](../../database/DevelopmentDB/Elevant.Persistence/Operations/EfOccReviewStore.cs)
marca ahora como leídos, en la misma transacción de la decisión y con su hora, los avisos
`operation_submitted` sin leer de esa operación para todos sus destinatarios, y anuncia cada
uno en la pista `notifications` de esa cuenta para que las pantallas abiertas relean la
insignia. Los avisos ya leídos conservan su hora y no se vuelven a anunciar. Los avisos de
entrega que quedaron sin leer antes de este cambio siguen sin leer hasta que alguien los
marque.

**Pruebas.** En SQL (LocalDB):
`SqlServerMigrationTests.FlightChangeNotices.cs` (cambio de ETA de 5 minutos sin aviso,
primer retraso de 20, retraso mayor sin aviso nuevo, aterrizaje una sola vez, la misma
lectura repetida, vaivenes por debajo de 15 minutos, el aterrizaje del vuelo demo, «Terminar
demo» y los vuelos sin asignar), `SqlServerMigrationTests.FlightNoticeRules.cs` (agente
asignado a un vuelo ya retrasado, el umbral cruzado otra vez, el aterrizaje retirado y vuelto
a marcar, y operaciones entregadas o aprobadas) y `SqlServerMigrationTests.ReviewNotices.cs` (aprobar y
devolver; otro destinatario, un aviso ya leído y otra operación). Esto no demuestra la
entrega en el VPS.

## Fase 2 del ciclo: pre-operación

Posterior al commit verificado de esta nota: esta sección describe el código de
la fase 2 del ciclo (`50e7778f`;
[ADR-0038](../../docs/adr/0038-preoperation-contract-lifecycle-permits-master-data-and-workforce-readiness.md)).
Las pistas siguen sin llevar datos: los clientes releen por REST.

**Pistas nuevas o ampliadas:**

- `mobile_devices` para las cuentas con `operations.devices.read`, cuando una
  tablet cambia de agente, se libera, se desvincula o se revoca
  ([vínculos de tablet](../../database/DevelopmentDB/Elevant.Persistence/Integration/MobileDeviceBindings.cs)).
  La pantalla «Tablets» de OCC relee con ella.
- `occ_planning` también para los cambios de estaciones y datos maestros, la
  liberación de un agente, la cancelación o el acortamiento de una ausencia y
  la segunda firma de una versión, que puede mover vuelos a la versión firmada
  ([reemplazo de versiones](../../database/DevelopmentDB/Elevant.Persistence/Commercial/ContractVersionSupersession.cs)).
- `airline_contracts` para las cuentas del portal de la aerolínea cuando cambia
  el ciclo de vida de su contrato o la revisión de sus permisos; el portal
  relee también su estado (`GET airline/portal/standing`).

**Notificaciones nuevas:**

- `agent_released` para OCC (solo `ADMIN_OCC`) por cada operación que perdió
  al agente, y `assignment_released` para la tablet del agente
  ([liberación](../../database/DevelopmentDB/Elevant.Persistence/Operations/RampAgentRelease.cs));
- `agent_document_not_current` para OCC, una vez por asignación, cuando un
  documento del agente vence o se corrige; nunca llega a la tablet;
- de departamento para Contratos, sobre la renovación automática bloqueada, la
  terminación programada, cancelada o cumplida y la versión retirada; y para
  Gestión Humana, sobre los carnets, licencias y habilitaciones por vencer. Los
  avisos de Contratos sobre la vigencia y la renovación automática iniciada ya
  existían; la fase 2 les dio título y destino.

Esto tampoco demuestra latencia en el VPS ni entrega con la aplicación cerrada.

## Fase 3 del ciclo: la operación

Posterior al commit verificado de esta nota: esta sección describe el código de
la fase 3 del ciclo (`f2d5c52c`) y la corrección de los hallazgos pendientes de
la revisión de su bloque A (`52141adb`), que esa verificación no cubre
([ADR-0039](../../docs/adr/0039-operation-planning-coverage-offline-tablet-occ-review-and-reports.md)).
Las pistas siguen sin llevar datos.

**Pistas ampliadas:**

- `occ_review` también para la evidencia que llega mientras OCC revisa, la
  reapertura de una aprobación, las incidencias de OCC, los ajustes de cargos y
  la exclusión de facturación
  ([evidencia tardía](../../database/DevelopmentDB/Elevant.Persistence/Operations/PendingSubmissionEvidenceRefresher.cs)).
  La cola de Revisión, el detalle y el panel de incidencias la escuchan y se
  releen sin pasar a «cargando»; antes el aviso llegaba, pero la pantalla no lo
  escuchaba.
- `hr_shifts`, `ramp_schedule` (la agenda del agente) y `occ_planning` cuando
  Gestión Humana u OCC ajustan un turno.
- `ramp_operations` cuando Finanzas reabre la cotización de un charter, para que
  la tablet vuelva a ofrecer «Agregar».

**Notificaciones nuevas o ampliadas:**

- para OCC (solo `ADMIN_OCC` con la estación en alcance), que abren
  Planificación: `flight_cancelled_by_provider` y `flight_diverted_by_provider`,
  una sola vez por escala y tipo cuando el proveedor cambia el estado de un
  vuelo importado, aunque informe los dos tramos en la misma lectura o en
  lecturas distintas (la fuente del aviso es la escala);
  `stand_change_unassigned`, cuando un cambio de posición deja la operación sin
  agente elegible; y `contract_not_in_force`, por cada operación sin iniciar
  cuyo contrato dejó de estar en vigor. Ninguna llega a la tablet;
- para la tablet, solo tipos que la APK desplegada ya conoce:
  `assignment_released` al cancelar, desviar, liberar, relevar o reasignar;
  `operation_assigned` al agente que recibe un relevo o una reasignación, y
  `flight_changed` también al corregir la llegada;
- de departamento para Finanzas: `charter_cancelled`, cuando OCC cancela o
  desvía un charter con prepago.

Tampoco esto demuestra latencia en el VPS ni entrega con la aplicación cerrada.

## Fase 4 del ciclo: facturación y cobro

Posterior al commit verificado de esta nota: esta sección describe el código de
la fase 4 del ciclo (`39a85a46`;
[ADR-0035](../../docs/adr/0035-direct-invoicing-simulated-ecf.md),
[ADR-0036](../../docs/adr/0036-simulated-card-payment.md) y
[ADR-0040](../../docs/adr/0040-billing-cycle-invoicing-from-operations-card-collections-credit-notes-and-payables.md)).
Las pistas siguen sin llevar datos.

**Pistas nuevas o ampliadas:**

- `finance_invoices` cuando una factura de la estación se emite, se paga con
  tarjeta, recibe una aplicación, un reverso o una nota, o se le aplica un
  prepago confirmado tarde
  ([escritor](../../database/DevelopmentDB/Elevant.Persistence/Finance/FinanceApprovedServiceChangeWriter.cs)).
  Llega a quien lee `finance.invoicing.read` o `finance.reconciliation.read`,
  y el lector comprueba que la factura sea de la estación de la pista.
  «Facturas» relee con ella y al recuperar el foco
  ([vista](../../frontend/private-web/src/features/finance/invoices/InvoicesPage.jsx)).
- `finance_approved_services` ahora exige `finance.invoicing.read` y se
  anuncia también por cada operación facturada o cerrada sin cargo; «Por
  facturar» e Inicio la escuchan
  ([datos de Por facturar](../../frontend/private-web/src/features/finance/invoicing/useToInvoiceData.js)).
- `airline_treasury` sigue anunciando cada cambio de la cartera de la
  aerolínea, también el pago con tarjeta y el prepago de un charter aplicado.
- `airline_preinvoices` la sigue escribiendo la emisión sobre su borrador
  interno; el portal ya no lee prefacturas y la trata solo como pista para
  releer Finanzas.
- `finance_preinvoices` y `finance_fiscal` quedan retiradas con sus
  pantallas: nada las escribe y las ya guardadas nunca se entregan.

**Notificaciones de departamento:** Finanzas recibe
`operation_ready_to_invoice` cuando OCC aprueba operaciones con servicios
facturables, una por aerolínea, estación y día hábil, si además abre «Por
facturar»; abre esa pantalla. `invoice_paid` llega a quien abre «Facturas».
Los correos de nota de crédito o débito y el aviso único de factura vencida
salen por el outbox de correo, no por el feed.

**Pruebas.** La [prueba SQL](../../backend/tests/Elevant.IntegrationTests/Persistence/SqlServerMigrationTests.FinanceInvoiceChanges.cs)
cubre a quién llegan `finance_invoices` y `finance_approved_services` según
el permiso, y que la aerolínea recibe `airline_treasury` y nunca las pistas de
Finanzas. Tampoco esto
demuestra latencia en el VPS ni entrega con la aplicación cerrada.

## Vuelos demo (OCC a nivel NOC, PR A1)

Posterior al commit verificado de esta nota: esta sección describe el código de
`cba00f73` ([ADR-0041](../../docs/adr/0041-demo-flights-and-punta-cana-stands.md)).
Las pistas siguen sin llevar datos.

- `occ_planning` lo anuncian también, a las cuentas de OCC de la estación, el
  disparo de un vuelo demo, «Cancelar vuelo», «Terminar demo» y el worker de
  avance. El worker lo anuncia una vez por estación que cambió en cada pasada
  de 5 segundos: al marcar el aterrizaje o el despegue de un vuelo importado o
  al descartar uno que nadie importó
  ([almacén](../../database/DevelopmentDB/Elevant.Persistence/Integration/EfDemoFlightStore.cs)).
- «Importar vuelos» relee la lista con esa pista sin volver a «cargando» y
  conserva lo que OCC eligió
  ([diálogo](../../frontend/private-web/src/features/planning/components/ProviderFlightsDialog.jsx)).
- El superadministrador no recibe `occ_planning`, porque no tiene permisos de
  OCC: su lista «Vuelos demo de hoy» se relee cada 5 segundos mientras un avión
  se mueve y cada 20 si no, nunca con la pestaña oculta
  ([panel](../../frontend/private-web/src/features/governance/DemoFlightsPanel.jsx)).

**Notificaciones.** Disparar un vuelo demo no escribe ninguna: una notificación
de OCC exige una operación, y permitirla sin una pediría una migración.
Cancelar un vuelo que OCC ya importó envía una sola vez el aviso existente
`flight_cancelled_by_provider`
([avisos del proveedor](../../database/DevelopmentDB/Elevant.Persistence/Integration/ProviderFlightAlerts.cs)).

Tampoco esto demuestra latencia en el VPS.

## Un observador por pestaña del OCC (PR U2)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR U2 «Marco del OCC» (`1afe6820`, `debecb1e`, `2d30d7fe` y `a7ef7a4f`), que esa
verificación no cubre
([ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md), nota del 13 de
noviembre de 2026). Las pistas no cambian: siguen sin datos, y el marco relee
por REST.

Bajo `/admin-occ`,
[`OccShellProvider`](../../frontend/private-web/src/features/admin-occ/shell/OccShellProvider.jsx)
abre el único observador de cambios del marco en cada pestaña y avisa a cada
suscriptor solo de los recursos que escucha. Antes, cada pantalla del OCC abría
al menos dos, el del acceso del departamento y el de la campana, además del
suyo si lo tenía, cada uno con sus dos hubs y su sondeo. Ahora escuchan en el
del marco:

- el acceso del departamento, con `department_users` y `access_requests`; en el
  OCC, `RoleLayout` apaga el observador propio de `DepartmentAccessProvider`;
- los avisos operativos, con `notifications`. Se leen una vez para la barra de
  estado, el riel, el cajón «Alertas y avisos» y los toasts, y `AppShell` ya no
  los lee en el OCC;
- el contador de Revisión, con `occ_review` (`useOccReviewChangeVersion`).

El observador conserva su sondeo de 25 segundos y su conciliación al recuperar
el foco, la conexión o la visibilidad. Ahora también informa, con `onStatus`,
del estado de los hubs y del resultado de cada conciliación: de ahí salen «En
vivo», «Reconectando», «Sin tiempo real» y «Sin conexión» en la barra de
estado. Las lecturas del marco pasan por
[`useOccResource`](../../frontend/private-web/src/features/admin-occ/live/useOccResource.js):
leen solo con su permiso, se repiten como mucho una vez cada 3 segundos, esperan
con la pestaña oculta, tienen un sondeo de seguridad de 60 segundos y se
detienen tras un 401, 403 o 404 hasta que cambia el acceso.

Las pantallas que todavía abren su propio observador lo conservan hasta el PR
que las rehace: Panorama (U3); Monitoreo de vuelos, Mapa de posiciones y
Planificación (U5); y Cobertura de posiciones, Datos maestros, Tablets, Chat
interno y Notificaciones (U6). Las páginas de otros departamentos que monta el
OCC (Usuarios y la pestaña de servicios de Notificaciones; «Mis gastos» salió
con la versión 1, ADR-0047)
conservan el suyo. La
[prueba de presupuesto](../../frontend/private-web/src/features/admin-occ/live/occRequestBudget.test.js)
repite un minuto en reposo y otro de vuelo demo, y falla si el plan de
peticiones de una pestaña pasa de 40 o de 70 por minuto (desde el 10 de
diciembre de 2026, sin desplegar, 45 en reposo y 55 en el minuto demo: ver
[Reproducción exacta del tráfico real](../05-aplicaciones/private-web-aviam.md#reproducción-exacta-del-tráfico-real-10-de-diciembre-de-2026)). También falla si un
archivo montado bajo `/admin-occ` abre un observador que su inventario no
registra.

Desde el PR U3, posterior, Panorama ya no abre el suyo: su consola lee con
`useOccResource` en el observador del marco
([lecturas](../../frontend/private-web/src/features/dashboard/noc/useConsoleData.js)).
La planificación, las posiciones, la cola de revisión y la disponibilidad de
los agentes se releen con su sondeo de 60 segundos y nunca con `occ_planning`;
la cola, además, con `occ_review`. Los vuelos del mapa se releen con
`occ_planning`, y un toque en la tablet solo relee esos vuelos.

Un recibo de lectura no genera pista: otra pestaña de la misma cuenta lo ve en
su siguiente lectura de avisos, como mucho a los 60 segundos. En la misma
pestaña, la página de Notificaciones pide al marco que relea los avisos al
guardar un recibo, y el marco agrupa esa relectura como una pista: como mucho
una cada 3 segundos. Esto tampoco demuestra latencia en el VPS ni entrega entre
navegadores.

Desde el PR U6, también posterior, Cobertura de posiciones, Datos maestros,
Tablets, Chat interno y Notificaciones ya se dibujan con las primitivas del
OCC, con las mismas lecturas y ritmos, y ninguna abre ya su propio observador:
escuchan sus recursos en el canal del marco y releen como antes, en el acto.
Cobertura de posiciones y Datos maestros escuchan `occ_planning`; Tablets,
`mobile_devices`; Chat interno, `operation_messages`; y Notificaciones,
`notifications`, con su sondeo de 20 segundos. La pestaña de servicios de
Notificaciones, que es de Contratos, conserva el suyo. El
[inventario del plan de peticiones](../../frontend/private-web/src/features/admin-occ/live/occRequestPlan.js)
ya no espera que U6 mueva ningún observador, y cuenta aparte las pantallas que
escuchan en el canal, cuyas relecturas siguen en el presupuesto
([ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md), nota del 14 de
noviembre de 2026 sobre U6).

## El OCC empieza el feed en el presente (TRB-01, 28 de noviembre de 2026)

Esta sección es posterior al commit verificado de esta nota. Describe el código
de la rama `fix/occ-qa-transversal`, que esa verificación no cubre. No está
desplegado en el VPS.

La QA del 28 de noviembre (TRB-01) midió lo que pasaba al abrir o recargar una
pantalla del OCC. Como el observador no tenía cursor, pedía
`GET /api/v1/changes` sin `after` y repasaba todo el historial de la cuenta:
unos 1 376 cambios en 14 páginas, porque el feed no se poda. Cada página
provocaba relecturas, y el enlace decía «Reconectando» durante 5 a 12 s.

Ahora el
[controlador](../../backend/Elevant.Api/Controllers/AccountChangesController.cs)
acepta `from=latest`, que nunca va junto con `after`. El
[almacén](../../database/DevelopmentDB/Elevant.Persistence/Realtime/EfAccountChangeReadStore.cs)
busca el último cambio de la cuenta escrito antes de los últimos 2 minutos, y
la página se lee desde ahí. Así, un cliente cuya primera lectura REST empezó
justo antes recibe lo que cambió entretanto. Una página vacía trae el cursor
de la cabeza, salvo en una cuenta sin historial, que no trae ninguno. La página
sigue revalidando la cuenta, sus roles y sus estaciones. Sin `from`, el
contrato es el de antes.

El [observador de AVIAM Web](../../frontend/private-web/src/services/accountChangeObserver.js)
pide `from: 'latest'` mientras no tiene cursor ni ha consumido una página, y
después sigue el cursor como siempre. Su enlace en vivo dice «Conectando», y no
«Reconectando», durante la primera conexión
([ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md), nota del 28 de
noviembre de 2026 sobre TRB-01). Mobile Agent y Public Web no cambian:
siguen empezando por el cambio más antiguo.

## Pistas agrupadas y pantallas con lecturas propias (CN-18/19)

Posterior al commit verificado de esta nota: describe el código de la rama
`perf/noc-renders-peticiones` (hallazgos CN-18 y CN-19), que esa verificación
no cubre. Las pistas siguen sin llevar datos y nada se lee fuera del cursor.

En un vuelo demo en el VPS, Monitoreo de vuelos pidió 79 peticiones por
minuto, Panorama 52, Planificación 49 y Mapa de posiciones 44, sobre un
presupuesto de 40. Dos causas: cada pista leía el cursor al instante (y cada
pantalla con observador propio lo leía otra vez), y esas pantallas sumaban un
sondeo de 25 segundos, una relectura al recuperar el foco y, en Monitoreo y
Mapa de posiciones, otro temporizador de 30 segundos en su servicio.

- **Pistas agrupadas.** El observador del marco
  ([`accountChangeObserver.js`](../../frontend/private-web/src/services/accountChangeObserver.js),
  `hintCoalesceMs`) lee el cursor enseguida para la primera pista tras una
  ventana tranquila, y como mucho una vez más cada 10 segundos para las que
  siguen ([`occCadence.js`](../../frontend/private-web/src/features/admin-occ/live/occCadence.js):
  `OCC_HINT_COALESCE_MS`). Una lectura que empieza por otra razón (el sondeo de
  25 segundos, el foco, una reconexión) también cuenta para esa ventana. Los
  dos hubs y un lote del despachador cuestan una sola lectura del cursor; una
  pista de una ráfaga puede llegar hasta 10 segundos más tarde. Fuera del OCC
  el observador no agrupa (valor 0).
- **Sin observadores de pantalla.** Monitoreo de vuelos, Mapa de posiciones y
  Planificación ya no abren observador, sondeo de 25 segundos ni relectura al
  recuperar el foco: escuchan `occ_planning` en el canal del marco con
  [`useOccScreenRefresh`](../../frontend/private-web/src/features/admin-occ/live/useOccScreenRefresh.js),
  que agrupa como `useOccResource` (una relectura cada 3 segundos como mucho,
  unida a la lectura en curso, en espera con la pestaña oculta) y añade el
  sondeo de seguridad de 60 segundos. Los servicios de Monitoreo y de Mapa de
  posiciones ya no tienen su temporizador de 30 segundos. El borrador de
  asistencia de Planificación, Usuarios (gobierno del departamento y perfiles
  de rampa) y la pestaña de servicios de Notificaciones escuchan el canal del
  marco dentro del OCC y solo abren su propio observador fuera de él.
- **Minuto demo más denso.** El
  [plan de peticiones](../../frontend/private-web/src/features/admin-occ/live/occRequestPlan.js)
  repite ahora un `occ_planning` cada 5 segundos (el ritmo del trabajador de
  vuelos demo), cinco toques de tablet, dos avisos y una revisión: veinte
  pistas. Con el código anterior ese minuto da a Panorama unas 52 peticiones,
  como lo medido. La
  [prueba de presupuesto](../../frontend/private-web/src/features/admin-occ/live/occRequestBudget.test.js)
  exige 40 por minuto, en reposo y en ese minuto, en cada pantalla del OCC; en
  el modelo, Panorama queda en 31, Monitoreo y Mapa de posiciones en 34 (con el
  mapa) y Planificación en 30. Desde el 10 de diciembre de 2026 (sin desplegar)
  exige 45 en reposo y 55 en ese minuto, porque el mapa lee la imagen aérea cada
  2 s: ver
  [Reproducción exacta del tráfico real](../05-aplicaciones/private-web-aviam.md#reproducción-exacta-del-tráfico-real-10-de-diciembre-de-2026).

Esto es un modelo con relojes falsos; no demuestra cifras ni latencias en el
VPS.

## Posiciones de Punta Cana (OCC a nivel NOC, PR A2)

Posterior al commit verificado de esta nota: esta sección describe el código de
`d6461fa1` a `ff066d47` ([ADR-0041](../../docs/adr/0041-demo-flights-and-punta-cana-stands.md)).
Las pistas siguen sin llevar datos.

- «Cargar posiciones de Punta Cana» anuncia `occ_planning` una sola vez a las
  cuentas de OCC de la estación cuando crea terminales o posiciones, en la misma
  transacción que las crea; si no falta nada, solo escribe el recibo y no
  anuncia nada
  ([almacén](../../database/DevelopmentDB/Elevant.Persistence/Operations/EfDemoStationStore.cs)).
  Cobertura, Datos maestros, el Mapa de posiciones y Planificación releen la
  estación con esa pista.
- Registrar el `PUSHBACK` en la tablet ya anunciaba `occ_planning`. Desde este
  PR, la relectura del tablero de posiciones da libre la posición de ese vuelo
  ([regla de ocupación](../../database/DevelopmentDB/Elevant.Persistence/Operations/StandAvailability.cs)).
- El superadministrador sigue sin recibir `occ_planning`: su panel relee las
  opciones después de cargar posiciones, al cambiar la escala del formulario y
  al volver a la pestaña o a su ventana.

Tampoco esto demuestra latencia en el VPS.

## Imagen aérea y vuelos del mapa (OCC a nivel NOC, PR A3)

Posterior al commit verificado de esta nota: esta sección describe el código de
`77dff268` a `e098ccde`
([ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md)). No hay
pistas nuevas, y nada de este PR escribe ni anuncia: sus tres lecturas
([controlador](../../backend/Elevant.Api/Controllers/OccMapController.cs)) son
de solo lectura.

- `GET occ/map/flights` es una lectura SQL
  ([almacén](../../database/DevelopmentDB/Elevant.Persistence/Operations/EfOccMapFlightStore.cs))
  cuyos datos cambian con escrituras que ya anuncian `occ_planning`: la
  importación y las lecturas del feed, la asignación, los hitos de la tablet, el
  vuelo demo y su worker, entre otras. Lo que depende de la hora (la fase de
  una llegada y el reloj de un vuelo demo sin importar) se calcula al leer, y
  los instantes del vuelo demo ya vienen en la respuesta.
  *Posterior (12 de diciembre de 2026, rama
  `fix/posicion-sugerida-y-aterrizaje-confirmado`, sin desplegar):* con
  `suggestedStands=true` cada propuesta abierta trae la posición que sugiere
  «Importar vuelos». Esa posición depende de las propuestas leídas y de las
  posiciones de los vuelos importados, que cambian con escrituras que ya
  anuncian `occ_planning`. También depende del instante de la lectura: una
  llegada aterrizada sin salida retiene su posición mientras pasa el tiempo, y
  el lote empieza dos días antes de hoy. Ese cambio sin escritura lo recoge el
  sondeo de seguridad de 60 s, como las fases que dependen de la hora
  (revisión del 13 de diciembre de 2026). No hay pista nueva
  ([ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md), nota de
  esa fecha).
- **Desde M5, M6 y U3:** en A3 ninguna pantalla leía `occ/map`. Desde el PR M5
  lo lee el mapa de Monitoreo de vuelos; desde el PR M6, también Mapa de
  posiciones y la vista «Mapa» de Planificación, dentro del marco del OCC; y
  desde el PR U3, la consola de Panorama: releen `flights` con `occ_planning`,
  como mucho una vez cada 3 segundos, y con un sondeo de seguridad de 60
  segundos ([lecturas del mapa](../../frontend/private-web/src/features/maps/useMapSituation.js));
  en la consola un toque en la tablet solo relee esa lectura. El
  [plan de peticiones del marco](../../frontend/private-web/src/features/admin-occ/live/occRequestPlan.js)
  cuenta las lecturas de la consola en su prueba de presupuesto.
- `GET occ/map/air-picture` no depende del feed de cambios: se sirve desde
  memoria
  ([servicio](../../backend/Elevant.Application/Operations/AirPicture/AirPictureService.cs))
  y la pantalla la pide al ritmo que trae la respuesta (`refreshAfterSeconds`:
  10 segundos, 2 mientras calienta), en pausa con la pestaña oculta. Ninguna
  pista la anuncia. Las claves con las que reconoce los vuelos de ELEVANT se
  guardan 20 segundos por estación, así que un vuelo importado o cambiado
  puede tardar hasta 20 segundos en aparecer emparejado, y una
  `matchedFlightKey` desconocida le dice a la pantalla que relea `flights`.
- La estela de un avión (`GET occ/map/aircraft/{hex}/track`) se lee al
  elegirlo, también desde memoria.
- *Posterior también (PR M8, código de `65f9446f` y `eeac6d1e`;
  [ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md)):* el clima del
  aeródromo, `GET occ/weather`
  ([controlador](../../backend/Elevant.Api/Controllers/OccWeatherController.cs)),
  tampoco depende del feed de cambios, y ninguna pista lo anuncia. Es de solo
  lectura y se sirve desde la caché de la API
  ([fuente](../../backend/Elevant.Infrastructure/Integrations/AviationWeather/AviationWeatherSource.cs)),
  que guarda el METAR 5 minutos y el TAF 30. Ninguna pantalla lo lee todavía:
  el ritmo con que lo lea lo fijará la segunda parte de M8.

Tampoco esto demuestra latencia en el VPS.

## Capas de los mapas en la cuenta (10 de diciembre de 2026)

Rama `feat/capas-en-la-cuenta`, sin desplegar
([ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md), actualización de esa
fecha). El feed suma el recurso `account_preferences`: lo escribe
[`EfAccountPreferencesStore`](../../database/DevelopmentDB/Elevant.Persistence/Identity/EfAccountPreferencesStore.cs)
en la misma transacción que guarda las capas de los mapas del OCC
(`PUT /api/v1/me/preferences/occ-map-layers`). Solo lo recibe la cuenta que
guardó, sin estación, y como las demás pistas no lleva datos.

En la web lo escucha el observador del marco,
[`OccShellProvider`](../../frontend/private-web/src/features/admin-occ/shell/OccShellProvider.jsx),
que se suma así a los recursos de «Un observador por pestaña del OCC». Al
recibirlo, los mapas abiertos releen `GET /api/v1/me/preferences/occ-map-layers`;
sin un mapa en pantalla, la lectura espera al siguiente. Si la pista no llega,
las capas guardadas en otro equipo aparecen al recargar o al volver el foco
pasados cinco minutos.
