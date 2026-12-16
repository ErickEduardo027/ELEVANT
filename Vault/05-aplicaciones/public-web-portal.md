---
id: aplicaciones-public-web-portal
title: "Public Web y portal de aerolíneas"
type: architecture
area: public-web
status: documented
maturity: evolving
evidence: repo-verified
owner: equipo-elevant
last_verified: "2026-11-06"
verified_commit: "8a79fe70a3c592ab3f5dc8af1e7c03f1314b526d"
sources:
  - frontend/public-web/src/components/auth/useAirlineStanding.ts
  - frontend/public-web/src/components/auth/usePortalCapabilities.ts
  - frontend/public-web/src/components/portal/AirlinePortalUsersSection.tsx
  - frontend/public-web/src/components/portal/AirlineContractPricing.tsx
  - frontend/public-web/src/components/portal/AirlinePermitsSection.tsx
  - frontend/public-web/src/lib/contract-status.ts
  - frontend/public-web/src/lib/business-day.ts
  - backend/Elevant.Api/Controllers/AirlinePortalUsersController.cs
  - docs/adr/0035-direct-invoicing-simulated-ecf.md
  - docs/adr/0036-simulated-card-payment.md
  - frontend/public-web/src/lib/environment-label.ts
  - frontend/public-web/src/lib/billing-units.ts
  - frontend/public-web/src/lib/airline-proposal.ts
  - frontend/public-web/src/components/commercial/AccessRequestWizard.tsx
  - frontend/public-web/playwright.cycle.config.ts
  - backend/Elevant.Api/Controllers/ContractDraftsController.cs
  - AGENTS.md
  - frontend/AGENTS.md
  - frontend/public-web/AGENTS.md
  - frontend/public-web/README.md
  - frontend/public-web/package.json
  - frontend/public-web/src/components/auth/AirlineSessionProvider.tsx
  - frontend/public-web/src/components/auth/AuthExperience.tsx
  - frontend/public-web/src/components/auth/PasswordLinkExperience.tsx
  - docs/adr/0022-portal-email-verification.md
  - frontend/public-web/src/components/portal/PortalGuard.tsx
  - frontend/public-web/src/components/portal/PortalShell.tsx
  - frontend/public-web/src/components/portal/AirlinePortalPage.tsx
  - frontend/public-web/src/components/portal/AirlineFinancePage.tsx
  - frontend/public-web/src/components/portal/AirlineDocumentsPage.tsx
  - frontend/public-web/src/components/portal/AirlineReportsPage.tsx
  - frontend/public-web/src/components/portal/AirlineContractPage.tsx
  - frontend/public-web/src/lib/elevant-api.ts
  - frontend/public-web/tests/e2e/auth.spec.ts
  - frontend/public-web/tests/e2e/portal.spec.ts
  - frontend/public-web/tests/unit/real-airline-contracts.test.tsx
  - frontend/public-web/tests/unit/airline-portal-page.test.tsx
  - backend/Elevant.Api/Controllers/AirlinePortalController.cs
  - database/DevelopmentDB/Elevant.Persistence/Commercial/EfAirlinePortalReadStore.cs
  - backend/tests/Elevant.IntegrationTests/Persistence/SqlServerMigrationTests.cs
  - packages/api-client/src/client.ts
  - packages/api-client/openapi/elevant-v1.json
tags:
  - aplicaciones
  - public-web
  - portal
  - nextjs
  - tenancy
---

# Public Web y portal de aerolíneas

> [!NOTE]
> La revisión docente de octubre de 2026 cambió validaciones, permisos, notificaciones y otros comportamientos descritos aquí. El estado actual de cada punto está en [Correcciones de la revisión docente](correcciones-revision-docente-2026-10.md).

> El commit de verificación del frontmatter corresponde a la base anterior.
> El historial, Finanzas y Documentos ya tienen código en la release #118;
> el snapshot de evidencia aprobada descrito más abajo pertenece a una rama
> posterior con pruebas locales. Ni esas pruebas ni esta nota demuestran su
> promoción al VPS o la aceptación del ciclo completo allí.
> La descarga financiera descrita abajo pertenece a otro tramo local posterior;
> tampoco se ha verificado en CI ni en el VPS. Lo que la tabla atribuye a la
> fase 2 (estado de la aerolínea, firma, permisos y usuarios del portal) es
> posterior al commit verificado de esta nota: describe el código de
> `50e7778f`
> ([ADR-0038](../../docs/adr/0038-preoperation-contract-lifecycle-permits-master-data-and-workforce-readiness.md)).
> Lo que atribuye a la fase 3 (las horas locales de la operación y la Orden de
> Servicio corregida por OCC) también es posterior: describe el código de
> `f2d5c52c`
> ([ADR-0039](../../docs/adr/0039-operation-planning-coverage-offline-tablet-occ-review-and-reports.md)).
> Lo que atribuye a la fase 4 (el estado «Anulada», las notas con su PDF, el
> estado de cuenta con saldo a favor, la disponibilidad de la tarjeta y la
> revalidación sin vaciar la pantalla) también es posterior: describe el código
> de `39a85a46` ([ADR-0035](../../docs/adr/0035-direct-invoicing-simulated-ecf.md),
> [ADR-0036](../../docs/adr/0036-simulated-card-payment.md) y
> [ADR-0040](../../docs/adr/0040-billing-cycle-invoicing-from-operations-card-collections-credit-notes-and-payables.md),
> que recoge las decisiones de la fase 4).

Public Web combina la landing pública con el acceso de aerolíneas. En Development, la aerolínea entra desde `/login` y utiliza `/portal`; la antigua ruta separada `/dev-airline` fue retirada. El portal ya autentica y consulta un bootstrap real de la API, pero no es un portal operacional completo ni una capacidad de Production.

## Frontera y estado actual

| Parte | Comportamiento verificado en el repositorio |
| --- | --- |
| Identidad | `POST /api/v1/auth/session` valida correo y contraseña y responde `202 code_required`; la sesión se emite en `POST /api/v1/auth/session/verify-code` con el código de 6 dígitos enviado al correo (10 minutos, 5 intentos, reenvío con `resend-code`; [ADR-0022](../../docs/adr/0022-portal-email-verification.md)). `GET /api/v1/auth/session` la revalida al recargar. El navegador comprueba el rol de aerolínea y la membresía correspondiente, pero la API sigue siendo la autoridad de autorización. *Posterior al commit verificado de esta nota (hallazgo N17 de la corrida del VPS del 16 de noviembre de 2026):* el paso del código tiene una sola instrucción, «Pedimos un código de 6 dígitos para …», que tras «Reenviar código» pasa a «Pedimos un código nuevo para … El anterior ya no sirve.»; ninguna afirma que el correo ya salió. El foco va al campo del código, que lleva esa instrucción como descripción accesible. El título y la instrucción ocupan el ancho completo también en las ventanas de escritorio bajas, donde el formulario pasa a dos columnas. La tarjeta del acceso nombra los pasos reales: «01 Cuenta → 02 Código por correo» ([pruebas](../../frontend/public-web/tests/unit/real-airline-login.test.tsx)). |
| Activación y recuperación | Las cuentas nuevas reciben un enlace a `/activar` (72 horas) para confirmar el correo y crear su contraseña. «¿Olvidó su contraseña?» lleva a `/recuperar`, que envía un enlace de 30 minutos y responde igual exista o no la cuenta. Un enlace o código que vence en la cola de correo, o que otro reemplaza, se descarta sin enviarse. Ni el inicio de sesión ni `/activar` ni `/recuperar` nombran un entorno: solo muestran una etiqueta si el build define `NEXT_PUBLIC_ELEVANT_ENVIRONMENT_LABEL`, y hoy ni la imagen ni la plantilla de Dokploy la pasan. Ninguna de esas pantallas afirma que un correo ya salió. *Posterior al commit verificado de esta nota (hallazgo N17):* `/activar` y `/recuperar` muestran los requisitos de la contraseña antes de escribir, los mismos que en el cambio de la contraseña temporal sin «Distinta de la contraseña temporal», y no envían una contraseña que la API rechazaría. Si la API la rechaza de todos modos, el aviso remite a la lista ([pruebas](../../frontend/public-web/tests/unit/password-link.test.tsx)). *Posterior al commit verificado de esta nota (hallazgo N19):* el enlace se llamaba «¿Olvidaste tu contraseña?»; estas pantallas ahora tratan de usted a la aerolínea, como se describe en «Tratamiento». |
| Remitente | Los correos salen por la cuenta Gmail no-reply, con contraseña de aplicación y envío real verificado en local. En el VPS se activa con las variables `ELEVANT_SMTP_*` del Environment API, según el checklist de [configuración de Dokploy](../../docs/deployment/dokploy-configuration.md). Superadministración → Configuración → «Correo del sistema» muestra si SMTP está configurado, un botón de prueba y la bandeja de correos con el estado, el motivo y el documento o la cuenta de cada uno ([ADR-0037](../../docs/adr/0037-commercial-cycle-requests-drafts-amendments-and-portal-accounts.md)). |
| Contraseña temporal | Solo para cuentas creadas con la alternativa manual: el código `password_change_required` conduce a `POST /api/v1/auth/password-change`; tras el cambio se requiere un inicio de sesión nuevo. *Posterior al commit verificado de esta nota (hallazgo N17):* el cambio es un paso del acceso, no un error. No aparece ninguna alerta: el foco va a «Nueva contraseña», cuya descripción accesible (`aria-describedby`) reúne la explicación y los requisitos. La lista se ve antes de escribir y marca cada requisito al cumplirse (`data-met`). Son los de Identity en la API: al menos 14 caracteres contados en UTF-16, una mayúscula A–Z, una minúscula a–z, un número 0–9 y un símbolo; la ñ y las letras con tilde, como la É, cuentan como símbolo. Se suma «Distinta de la contraseña temporal», porque la API rechaza el mismo valor. Una contraseña que no los cumple o que no coincide con la confirmación no se envía: el motivo aparece bajo el campo, que recibe el foco, y los requisitos pendientes pasan a rojo. Una prueba compara la [política del cliente](../../frontend/public-web/src/lib/password-policy.ts) con las opciones de Identity de la API. |
| Tenant y estaciones | `GET /api/v1/airline/portal/bootstrap` deriva el tenant y la cobertura desde la sesión del servidor. El cliente no envía un ID de tenant elegido por el usuario. |
| Estado de la aerolínea | Desde la fase 2 ([ADR-0038](../../docs/adr/0038-preoperation-contract-lifecycle-permits-master-data-and-workforce-readiness.md)), `GET /api/v1/airline/portal/standing` dice si la aerolínea está activa, pendiente, suspendida, vencida, terminada o sin contrato, y si el portal queda de solo lectura. También devuelve las estaciones de sus contratos aprobados (con las que están en vigor) y lo que espera cada contrato. Inicio, Perfil, el filtro de tesorería y la barra del portal lo leen a demanda ([hook](../../frontend/public-web/src/components/auth/useAirlineStanding.ts)), así que un contrato suspendido o vencido ya no vacía las estaciones. El bootstrap no cambia. *Posterior al commit verificado de esta nota (hallazgo N14 de la corrida del VPS del 16 de noviembre de 2026):* el portal ya no dice «Operación autorizada» ni «Portal autorizado». La insignia de la barra lateral nombra el estado solo cuando ya se leyó, y su tono (`data-tone`) colorea el punto: «Contrato en vigor», en verde, únicamente si un contrato cubre hoy alguna estación; «Contrato activo · sin estación en vigor» si su versión aún no empieza; «Pendiente de firmas», «Pendiente de permiso de operación» o «Pendiente de activación»; «Contrato suspendido»; y «Contrato vencido», «Contrato terminado» o «Sin contrato con AVIAM», en gris ([`standingBadge`](../../frontend/public-web/src/lib/contract-status.ts)). Mientras se consulta, o si no se puede leer, la insignia no aparece. La barra superior toma las estaciones en vigor de ese estado, o del bootstrap mientras no está cargado, con la etiqueta «Estación en vigor» o «Estaciones en vigor»; sin ninguna dice «Sin estación en vigor», que se entiende sin la etiqueta, oculta en el teléfono, y ocupa dos líneas para no tapar el título de la página ([pruebas](../../frontend/public-web/tests/unit/portal-shell.test.tsx)). |
| Inicio, vuelos y perfil | Inicio y perfil muestran el contexto del bootstrap sin mezclar rotaciones EV del prototipo. Vuelos consulta `GET /api/v1/airline/portal/operations`, paginado y filtrado por aerolínea/contrato histórico en SQL. El detalle relee por ID una operación propia aunque no figure en el bootstrap. Esta rama posterior añade una lectura de servicios y tiempos de la entrega aprobada por OCC, sin notas internas ni identidades de agentes; aún no está promocionada. Desde la fase 3, la aprobación de OCC, el inicio y el fin reales y las firmas de la Orden de Servicio se muestran en la hora local de la estación, como el PDF firmado, con el sufijo «(hora local {código de la estación})», por ejemplo «(hora local PUJ)»; la zona sale del bootstrap o del estado de la aerolínea, y la API sigue enviando UTC ([formato](../../frontend/public-web/src/lib/business-day.ts)). Si OCC corrigió la Orden después de la firma, la aerolínea recibe esa versión, y su PDF lo dice con el motivo. *Posterior al commit verificado de esta nota (hallazgo N14):* Inicio lleva el rótulo neutro «Resumen de la aerolínea» y cuenta en singular o en plural, sin «reales» ni «ventana actual»: «2 operaciones de hoy y los próximos 7 días · 1 estación en vigor · 1 estación con historial · ZZ». Las estaciones en vigor salen del estado de la aerolínea, como en la barra superior. Sin operaciones, dice «No hay operaciones de hoy ni de los próximos 7 días para esta aerolínea.». |
| Contratos | `GET /api/v1/airline/portal/contracts` deriva el tenant de la sesión y devuelve páginas de versiones publicadas (`Approved` o `Superseded`), estaciones y tarifas. El historial vencido continúa visible para la misma aerolínea; los borradores se consultan por una ruta separada con comentarios autorizados. Otros tenants no se exponen. La aerolínea comenta su borrador también mientras Finanzas lo revisa, con `Idempotency-Key` y la versión en pantalla, y ve las respuestas como «Contratos AVIAM». El portal no recibe la tarifa base, los valores base de los cargos ni el motivo interno de una devolución de Finanzas, y muestra las unidades de cobro en español ([ADR-0037](../../docs/adr/0037-commercial-cycle-requests-drafts-amendments-and-portal-accounts.md)). *1 de diciembre de 2026, aún no desplegado en el VPS (CN-41):* la página del contrato escribe «Firmado: <fecha>» solo cuando el contrato tiene fecha de firma; un contrato sin firmar ya no dice «Firmado: Sin fecha registrada». Sin fecha de firma muestra solo la nota de terminación, si la hay (por ejemplo «Terminación programada: termina el 2027-01-15»), y sin ninguna de las dos no muestra la línea ([`contractSigningNote`](../../frontend/public-web/src/lib/contract-status.ts), [página](../../frontend/public-web/src/components/portal/AirlineContractPage.tsx) y [pruebas](../../frontend/public-web/tests/unit/real-airline-contracts.test.tsx)). |
| Firma del contrato | La aerolínea firma primero, con una firma dibujada en un canvas (PNG de hasta 256 KB), y solo después de que Contratos confirma la vigencia y la renovación; el portal muestra esos términos y que AVIAM contrafirma después. El PDF firmado llega por correo al activarse el contrato (ADR-0025). Desde la fase 2, solo firman los representantes y los firmantes de la aerolínea (`signer_required`); a los demás el portal les dice a quién pedírselo. La aerolínea recibe por correo el «listo para firmar» cuando Contratos fija la vigencia. Los contratos que esperan algo se muestran como «Pendiente de firmas» o «Pendiente de permiso de operación», nunca como «Borrador», y una renovación o enmienda aprobada sin las dos firmas lleva la insignia «Pendiente de firmas» ([estados](../../frontend/public-web/src/lib/contract-status.ts)). La sección «Recargos y paquetes» lee `GET /api/v1/contract-versions/{id}/pricing-terms` y dice si forman parte del contenido firmado ([sección](../../frontend/public-web/src/components/portal/AirlineContractPricing.tsx)). *Posterior al commit verificado de esta nota (hallazgo N18 de la corrida del VPS del 16 de noviembre de 2026):* el formulario de firma sigue el orden de AVIAM: nombre, cargo, la casilla «Acepto este contrato…», la firma dibujada y «Acepto y firmo». Si falta algo, el aviso lo pide en ese mismo orden: «Escriba su nombre completo y cargo, confirme que acepta el contrato y dibuje su firma.». *Desde el 15 de diciembre de 2026 (hallazgo 4):* el nombre de quien firma llega escrito con el de la persona que tiene la sesión abierta (`session.actor.displayName`) y lleva la nota «Tomado de su sesión; puede corregirlo.» mientras no se cambie; el cargo sigue en blanco porque la sesión no lo trae. Los campos y las listas desplegables de los formularios del portal (firma, permisos, invitación de usuarios y filtro de estación del estado de cuenta) tienen borde, esquinas redondeadas y la letra de la página, como la búsqueda de vuelos, en lugar del aspecto del navegador; el reinicio global de estilos incluye `select`. Solo el botón propio de cada formulario es primario, así que «Borrar firma» conserva su estilo secundario; «Ver línea de tiempo del contrato» y el «Reintentar» de los permisos son acciones secundarias (`.secondaryAction`). La barra lateral oscura y el panel de navegación de las pantallas estrechas usan `color-scheme: dark` y una barra de desplazamiento fina ([estilos](../../frontend/public-web/src/components/portal/AirlinePortalPage.module.css), [pruebas](../../frontend/public-web/tests/unit/airline-contract-signature.test.tsx) y [estilos calculados en el navegador](../../frontend/public-web/tests/e2e/portal.spec.ts)). |
| Permisos | La aerolínea envía sus permisos desde el portal ([ADR-0024](../../docs/adr/0024-airline-permits-and-contract-lifecycle.md)). Desde la fase 2, el envío lleva una `Idempotency-Key`: un resultado incierto se reintenta con la misma clave y el documento ya subido, sin subirlo de nuevo. Solo lo envían representantes y firmantes. Un documento subido hace más de seis días se pide de nuevo (`document_expired`). El formulario limita las fechas con el día hábil de AVIAM, los permisos revocados se muestran con su motivo y cada error se explica por su código ([sección](../../frontend/public-web/src/components/portal/AirlinePermitsSection.tsx)). |
| Usuarios del portal | Desde la fase 2, «Perfil» tiene «Usuarios del portal», con carga, vacío, error con «Reintentar» y falta de permiso. Todos los usuarios ven la lista. El representante invita por correo, desactiva con confirmación, reactiva y marca firmantes, con una clave por intención y la versión en pantalla; nunca se modifica a sí mismo ni a otro representante. El texto dice que la invitación «quedó en cola» ([sección](../../frontend/public-web/src/components/portal/AirlinePortalUsersSection.tsx) y [API](../../backend/Elevant.Api/Controllers/AirlinePortalUsersController.cs)). |
| Solicitudes | En esta rama consulta `ops.OperationalServiceRequest` paginado y filtrado por aerolínea en la API; no confundir con la solicitud comercial pública. Crear/cancelar sigue deshabilitado. Aún no está promocionado. *Posterior al commit verificado (CN-08):* la página ya no muestra los botones deshabilitados «Nueva solicitud» ni «Cancelar solicitud»; indica el canal real: contactar al ejecutivo de AVIAM para servicios nuevos o cambios de contrato, y que las solicitudes aparecerán en la lista ([página](../../frontend/public-web/src/components/portal/AirlinePortalPage.tsx)). |
| Facturas | Desde [ADR-0035](../../docs/adr/0035-direct-invoicing-simulated-ecf.md) lista las facturas propias del estado de cuenta (`GET airline/portal/treasury/statements`) con e-NCF, estado, vencimiento y saldo; el detalle muestra el total con ITBIS, líneas, pagos y el PDF de la factura e-CF simulada (`GET airline/portal/invoices/{invoiceId}/document`), con la leyenda «Simulación — sin validez fiscal». No hay prefacturas, aceptación, reclamos ni disputas en el sistema: Finanzas corrige con notas de crédito. Desde [ADR-0036](../../docs/adr/0036-simulated-card-payment.md) el detalle permite **pagar con tarjeta simulada** el saldo completo (Idempotency-Key estable ante un resultado incierto), muestra el historial de intentos y descarga el recibo PDF. Desde la fase 4, el estado puede ser Pendiente, Vencida, Pagada o Anulada (sin cobros y llevada a 0 por notas de crédito); el detalle lista las notas de crédito y débito con su PDF; la tarjeta solo se ofrece si la pasarela está disponible, y el selector entre «Facturas» y «Estado de cuenta» de la misma página muestra pendientes, vencidas, saldo pendiente y «Saldo a favor» (crédito a favor más cobros sin aplicar), con el estado de cuenta que nombra cada factura por su e-NCF ([cartera del portal](tesoreria-cobros-y-portal.md)). Se revalida con el aviso `airline_treasury` sin vaciar la pantalla. *Posterior al commit verificado de esta nota (PR F, 21 de noviembre de 2026, aún no desplegado):* la facturación del portal se rehízo con un diseño convencional. «Facturas» (`/portal/finanzas`) es una **tabla** con e-NCF, estación, emisión (el día del movimiento `Invoice` del estado de cuenta), vencimiento, estado con insignia, total y saldo, con fila de totales; los filtros de estado, período de emisión y número se aplican en el cliente sobre lo ya cargado y el de estación pide `stationId` a la API; los KPI dan contexto («3 de 4», «USD x de USD y facturado»). Cada factura tiene su página `/portal/finanzas/facturas/[invoiceId]` (Atrás y recarga funcionan): cabecera con estado, fechas `dd/mm/aaaa` e importes, tablas de líneas, pagos y notas, «Descargar factura (PDF)» y, con saldo, «Pagar con tarjeta» como única acción principal. El «Estado de cuenta» pasa a `/portal/finanzas/estado-de-cuenta`: corte y estación, antigüedad de saldos, movimientos con saldo acumulado por moneda, facturas y cobros, y el desglose de una factura o un cobro en un cajón modal accesible. Un único sistema de botones (`primary`, `secondary`, `ghost`) y tablas apiladas en móvil sustituye a `.loadMore` ([componentes](../../frontend/public-web/src/components/portal/PortalUi.tsx), [cálculos](../../frontend/public-web/src/lib/airline-invoices.ts)); dinero y fechas salen de un solo formateador ([portal-format](../../frontend/public-web/src/lib/portal-format.ts)) y las descargas de un `downloadFile` que revoca la URL al segundo. Las líneas no muestran neto e ITBIS por separado porque la API del portal solo expone el importe de cada línea. *Posterior al commit verificado (rama `feat/reportes-pulido-front`, 21 de noviembre de 2026, aún no desplegado):* los filtros de Facturas viven en la dirección (`?estado=con-saldo|pendientes|vencidas|pagadas|anuladas&desde=…&hasta=…&estacion=…&buscar=…`), de modo que la lista filtrada se recarga y se comparte; se leen al abrir con `useSearchParams` (la página va bajo su propio `Suspense`) y cada cambio se escribe con `history.replaceState`, que Next 16 sincroniza, sin añadir entradas al historial y conservando otros parámetros ([parámetros](../../frontend/public-web/src/lib/invoice-filter-params.ts)). Un valor mal formado se ignora; la dirección no autoriza nada: la API sigue limitando las facturas a la aerolínea y sus estaciones, y si la estación de un enlace no se puede leer la alerta ofrece «Limpiar filtros». El KPI «Facturas con saldo» concuerda en singular («1 de 1 · factura pendiente de pago»). |
| Documentos y reportes | Documentos lista los PDF de cada factura propia por id y, desde la fase 4, conserva la lista mientras revalida. Reportes muestra la primera página autorizada de operaciones y las facturas del estado de cuenta, sin métricas globales. Nada de este tramo está promocionado. *Posterior al commit verificado (PR F):* Documentos y Reportes usan las mismas tablas; Reportes filtra por período y estación sobre los datos cargados y muestra totales; sus botones «Descargar PDF» y «Descargar Excel» no se muestran hasta que la API sirva esas exportaciones (`ReportExportActions` queda listo). La barra inferior móvil lleva Facturas en lugar de Documentos y al imprimir se ocultan la navegación y la barra superior, con el título y la fecha de impresión. *Rama `feat/reportes-pulido-botones` (aún no desplegado):* el detalle de vuelo ofrece «Descargar Reporte de vuelo» (`GET airline/portal/operations/{operationId}/flight-report/pdf`, archivo `reporte-de-vuelo-<código>.pdf`) solo cuando OCC aprobó la operación; antes dice que estará disponible tras la aprobación, y el servidor rechaza cualquier otra. |
| Solicitud de acceso | `/solicitar-acceso` usa catálogo y solicitud comerciales canónicos. No recoge contraseña ni crea cuenta; Contratos revisa y Superadministrador provisiona después. Si la aerolínea no figura en el listado, «Mi aerolínea no aparece» la propone con nombre, país, ICAO, IATA solo si existe y sitio HTTPS opcional, y avisa cuando ese ICAO ya está en el listado. La confirmación final anuncia que Contratos responderá por correo; el solicitante recibe la aprobación, el rechazo o la cancelación con su motivo. Una aerolínea sin IATA entra al portal con su ICAO. *Posterior al commit verificado de esta nota (hallazgos N15 y N16 de la corrida del VPS del 16 de noviembre de 2026):* el paso de servicios muestra seis por página en filas completas, de tres, dos o una tarjeta según el ancho del panel (container query `access-panel`), sin barra de desplazamiento horizontal. El contador dice qué servicios están a la vista («SERVICIOS 1–6 DE 9») y es la única región `aria-live` del paso; el panel entero ya no se anuncia. Cada paso que se abre con «Continuar», «← Volver» o «Editar…» lleva el foco a su título, que el lector de pantalla lee; al cargar la página el foco no se mueve. El aviso de que el ICAO propuesto ya figura en el listado aparece en una región `aria-live` y describe el campo «Código ICAO». Las flechas parten de la página que se ve, también después de que se retiren servicios del catálogo. La ficha y la confirmación nombran el país de la aerolínea («Estados Unidos», no «US»); un valor que no es un código ISO se muestra tal cual, sin romper el paso ([`countryLabel`](../../frontend/public-web/src/lib/geo/catalog.ts)). «✓ Identidad verificada por AVIAM» va en verde; el aviso de datos sin fuente conserva el tono de advertencia ([pruebas](../../frontend/public-web/tests/unit/commercial-access-wizard.test.tsx)). *Posterior al commit verificado (CN-09):* el paso de aerolínea muestra un aviso fijo, igual para todos y sin consultar al servidor: «Si su aerolínea ya opera con AVIAM, use su portal para gestionar contratos y servicios; esta solicitud es para afiliaciones nuevas.» |

El JWT corto y su vencimiento se conservan en `sessionStorage` de la pestaña, no en `localStorage`. No existe opción «Recordarme». Al recargar, el cliente revalida identidad y bootstrap; al cerrar sesión, vencer el token o perder autorización, limpia el acceso. Un fallo transitorio permite reintentar sin presentar datos obsoletos como si fueran actuales. La comprobación del navegador no sustituye el enforcement del backend por tenant y estación.

> [!note] Historia: rama `feat/finance-refinement` (retirado del producto)
> Antes de la fase 4, Finanzas del portal mostraba los cargos del agente y los ajustes de Finanzas como líneas propias bajo su servicio, con motivo, que la aerolínea podía disputar una a una, y la factura era no fiscal. Desde la fase 4 no hay disputas: la factura es el e-CF simulado, los cargos son líneas de la factura y una corrección es una nota de crédito. Ver [Finanzas](../03-dominio/finanzas-tarifas-cargos-y-cobros.md).

## Recorrido y límites

```mermaid
flowchart LR
    L[Public Web /login] --> A[API: sesión y rol]
    A --> B[API: bootstrap de aerolínea]
    B --> R[Inicio y perfil reales]
    B --> H[API: historial de vuelos propios]
    H --> R
    B --> Q[API: solicitudes operativas propias]
    Q --> R
    B --> C[API: contratos publicados de su tenant]
    C --> R
    B --> F[API: facturas, estado de cuenta y pago con tarjeta propios]
    F --> R
    B --> D[Documentos financieros propios por API]
    B --> P[Reportes acotados de operaciones y facturas propias]
```

Los antiguos componentes de `PortalWorkspace` siguen siendo fuentes de UX
prototípica; las rutas activas no montan ese repositorio mock ni
`PortalDemoPreview`. La rama de integración retira además el proveedor de
sesión mock del layout activo; `AirlineSessionProvider` queda como único
contexto de acceso. El login representa la verificación como pendiente antes
de autenticar, sin una ruta inventada ni un estado autenticado ficticio. Esto
es evidencia de código y pruebas locales, no de promoción al VPS. Fuentes:
[layout](../../frontend/public-web/src/app/layout.tsx),
[login](../../frontend/public-web/src/components/auth/AuthExperience.tsx) y
[prueba](../../frontend/public-web/tests/unit/real-airline-login.test.tsx).
Inicio muestra la ventana actual del bootstrap (hoy y los próximos 7 días); Vuelos
carga el historial propio desde SQL, incluso después de vencer un contrato
que cubría la operación en su fecha, con vacío/error explícito. El detalle
se autoriza por tenant y operación exacta. La rama posterior consulta
`GET /api/v1/airline/portal/operations/{operationId}/approved-evidence`:
antes de aprobar muestra un vacío real; después muestra servicios y conteo
de incidencias congelados en la entrega aprobada, además de los tiempos
reales de la operación. El backend lee el snapshot de revisión para servicios
e incidencias, no las filas actuales que una corrección podría modificar.
No envía descripciones de incidentes, notas internas ni identidades de
agentes. Solicitudes carga la entidad operativa propia; un seed determinista
de Development la vincula a `DEV-TAT-0002`. Desde la fase 4, Facturas muestra
las facturas e-CF simuladas propias y un vacío real si aún no existen, y relee
sus líneas congeladas con autorización por tenant; el borrador interno de la
emisión nunca se hace visible. El feed solo indica releer por HTTP, sin
importes ni líneas. Documentos relee las facturas propias antes de ofrecer
el PDF privado. Reportes comunica el límite de cobertura de sus
primeras páginas. Los comentarios de borrador de Contratos no activan
unilateralmente un contrato. Otras evidencias operativas y escrituras de
solicitudes siguen pendientes.

Desde la fase 4 (código de `39a85a46`), Facturas (lista y detalle),
Documentos, Estado de cuenta y el historial de la tarjeta conservan los datos
visibles mientras revalidan: muestran «Actualizando…» y, si la relectura
falla, «No se pudo actualizar. Mostramos los últimos datos.» con «Reintentar»
([instantánea](../../frontend/public-web/src/components/portal/useLiveSnapshot.ts)).
Releen con los avisos de la cartera y al recuperar el foco, la visibilidad o la
conexión; el sondeo de 25 segundos ya no relee Finanzas. Tampoco esto
demuestra por sí solo la disponibilidad del objeto PDF en el VPS. Fuentes:
[vista financiera](../../frontend/public-web/src/components/portal/AirlineFinancePage.tsx),
[Documentos](../../frontend/public-web/src/components/portal/AirlineDocumentsPage.tsx)
y [prueba de regresión](../../frontend/public-web/tests/unit/airline-portal-page.test.tsx).

*Posterior al commit verificado de esta nota (hallazgo S4 de la corrida del VPS
del 16 de noviembre de 2026):* en el pago con tarjeta, el vencimiento se acepta
con o sin barra («1228», «12 28», «12-28» o «12/2028») y el campo lo muestra
como MM/AA; el teclado del móvil es numérico. Un mes fuera de 01-12 o una
tarjeta vencida según el día hábil de Santo Domingo no llegan a la API: el
motivo aparece bajo el campo, que recibe el foco, y desaparece la respuesta
anterior del servidor. La pista y el motivo comparten un párrafo `aria-live`,
así que el motivo también se anuncia cuando se paga con Intro desde el propio
campo y el foco no se mueve. El campo queda fuera de su etiqueta, así que el aviso
propio del formulario («Complete este campo.») no se mezcla con su nombre
([vencimiento](../../frontend/public-web/src/lib/card-expiry.ts) y
[pruebas](../../frontend/public-web/tests/unit/card-payment-panel.test.tsx)).

*1 de diciembre de 2026 (CN-50 y CN-52, en la rama
`fix/paquetes-orden-y-estimacion`, todavía sin desplegar en el VPS):* el
«Monto» de la Orden de Servicio en el detalle de una operación sale de la
instantánea firmada ([detalle](../../frontend/public-web/src/components/portal/AirlinePortalPage.tsx)),
y el portal no cambia. Cuando la API cambie, una Orden firmada después del
cambio bajo un paquete por escala o por vuelo trae el paquete: la base y los
excedentes, con los servicios cubiertos en 0. El monto coincide entonces con
la factura. Una Orden firmada antes del cambio y ya entregada (pendiente de
revisión, en revisión o aprobada) conserva su monto firmado (por ejemplo,
USD 482 frente a los USD 380 facturados).

**Historia (retirado del producto).** Antes de la fase 4, la aerolínea podía
registrar una disputa persistente e idempotente de líneas de una prefactura
`Submitted` propia, Finanzas la resolvía manteniendo o anulando la prefactura,
y el portal ofrecía el recibo PDF no fiscal de un pago manual registrado por
Finanzas. La fase 4 retiró la prefactura visible, la aceptación, la disputa y
el pago manual: no hay reclamos ni disputas en el sistema, Finanzas corrige con
notas de crédito y el único cobro que inicia la aerolínea es el pago con
tarjeta. Las tablas y migraciones se conservan. Fuentes:
[controlador de aerolínea](../../backend/Elevant.Api/Controllers/AirlinePortalController.cs)
y [cliente compartido](../../packages/api-client/src/client.ts).

## Tratamiento

*Posterior al commit verificado de esta nota (hallazgo N19 de la corrida del VPS
del 16 de noviembre de 2026):* Public Web trata de usted a la aerolínea en todo
lo que le muestra: la landing, la solicitud de acceso, el login y su código por
correo, `/activar`, `/recuperar`, las páginas del portal, sus estados de carga,
de error y de sesión no verificada, y los avisos del pago con tarjeta. Antes, el
acceso, los pagos y los errores del portal la tuteaban («¿Olvidaste tu
contraseña?», «Inténtalo de nuevo»), mientras la solicitud de acceso y los
contratos ya la trataban de usted. Las etiquetas de los campos son neutras
(«Correo corporativo», «Contraseña nueva», «Vencimiento (MM/AA)») y no
cambiaron, porque las pruebas e2e las usan. El aviso de una sesión que no se
pudo verificar ya no nombra la API: dice «No se pudo verificar su sesión.
Vuelva a intentarlo en unos minutos.». Aún tutean a la aerolínea los correos
de la API (invitación, código de acceso y restablecimiento de la contraseña),
que la decisión D-N19 dejó fuera, y los avisos de formato del número de
documento y del RNC en la solicitud de acceso («…; escribiste 12.»), que vienen
del cliente compartido y del dominio del backend y también los usa AVIAM Web
([validación compartida](../../packages/api-client/src/validation.ts)). Fuentes:
[login](../../frontend/public-web/src/components/auth/AuthExperience.tsx),
[activación y recuperación](../../frontend/public-web/src/components/auth/PasswordLinkExperience.tsx),
[avisos del pago con tarjeta](../../frontend/public-web/src/lib/billing-problems.ts)
y [estados del portal](../../frontend/public-web/tests/unit/portal-route-states.test.tsx).

## Página 404 en español (2 de diciembre de 2026)

Antes de la rama `fix/c4-textos`, Public Web no tenía página `not-found` propia. Por eso una dirección inexistente mostraba la página 404 de Next en inglés (CN-72). La rama añade una página raíz `not-found` en español con el estilo oscuro del sitio, el logotipo, la etiqueta «Error 404 · Página no encontrada» y el título «No encontramos esta página.». La página trata al visitante de usted y ofrece dos botones: «Volver al inicio» (`/`) y «Acceso de aerolíneas» (`/login`). El título del navegador es «Página no encontrada · ELEVANT» y la página pide `noindex` a los buscadores
([página](../../frontend/public-web/src/app/not-found.tsx),
[estilos](../../frontend/public-web/src/app/not-found.module.css),
[prueba unitaria](../../frontend/public-web/tests/unit/not-found-page.test.tsx)).
La prueba Playwright de la ruta retirada `/dev-airline` en
[auth.spec.ts](../../frontend/public-web/tests/e2e/auth.spec.ts) comprueba
además el estado 404, el título en español y que no aparezca el texto en inglés
de Next.

Al cierre de esta nota el cambio **no está desplegado** en el VPS, que sigue
mostrando la 404 en inglés hasta que se promueva la imagen con esta página.

## Layout responsive

La escala de breakpoints es mobile-first en rem (40, 48, 64, 80 y 90 rem) y
ahora también la usa `/solicitar-acceso`, que en tablet se presenta en una sola
columna. El contenido del portal es un contenedor CSS (`container: portal`): las
métricas, las líneas de tarifa y de factura y los encabezados responden al
ancho disponible junto al sidebar, no al del viewport
([estilos](../../frontend/public-web/src/components/portal/AirlinePortalPage.module.css)).
La navegación inferior del portal se mantiene hasta 64 rem. El héroe 3D elige
la calidad LITE en teléfonos, tablets y equipos o redes limitados.

*Posterior al commit verificado de esta nota (hallazgo N20 de la corrida del VPS
del 16 de noviembre de 2026):* en las ventanas de escritorio bajas y en los
teléfonos en horizontal, el titular del héroe ya no se dimensiona solo por el
ancho: toma el menor entre el tamaño que da el ancho y el que deja libre el alto
de la ventana (`min(vw, svh)`). Así «Cada rotación deja una historia
verificable.» termina justo encima del borde inferior de la primera pantalla y
la entradilla empieza debajo, sin líneas cortadas; en una ventana muy baja el
titular puede bajar hasta los 3,2 rem de los teléfonos. Las ventanas altas, como
la de 1440 × 900, y los teléfonos en vertical conservan el tamaño anterior, que
queda además como respaldo para los navegadores sin `svh`. En una ventana de
escritorio de hasta 50 rem de alto el héroe ocupa la pantalla sin el mínimo de
44 rem. El héroe ya no muestra la pastilla técnica «MOTOR 3D · LITE» ni
«RESPALDO VISUAL»: la calidad elegida y el estado del render siguen en los
atributos `data-graphics-tier` y `data-render-state` de la escena. El ancho
máximo del titular va en `em`, los mismos 11 y 10,5 `ch` de Bricolage Grotesque
Bold, así que no depende de qué fuente esté cargada: en una primera visita, con
la fuente aún en camino, el titular ya tiene el ancho que conservará con ella.
Antes iba en `ch`, que Chrome medía con la fuente de respaldo mientras llegaba
la del titular; si llegaba durante la animación de entrada podía conservar ese
ancho, y el titular quedaba en cinco líneas con «verificable.» bajo el borde
inferior ([estilos](../../frontend/public-web/src/app/globals.css),
[escena](../../frontend/public-web/src/components/three/HeroFlightScene.tsx),
[prueba de la escena](../../frontend/public-web/tests/unit/hero-flight-scene.test.tsx)
y [ventanas medidas en el navegador](../../frontend/public-web/tests/e2e/marketing.spec.ts)).

*1 de diciembre de 2026, aún no desplegado en el VPS (CN-59):* la barra
lateral del portal marca un solo elemento activo, el de la ruta actual, también
en las rutas anidadas de facturas y vuelos; es el único con `aria-current` y
fondo de activo. Al navegar, el foco pasa al contenido (`#portal-content`, sin
desplazar la página), así que el enlace pulsado ya no queda resaltado junto al
nuevo activo; en la primera carga el foco no se mueve. El resaltado al pasar el
cursor solo aplica con un puntero (`@media (hover: hover)`), para que un toque
en pantalla táctil no deje un segundo elemento iluminado. El foco de teclado
tiene su propio estilo, un contorno de 2 px sin relleno, que no se confunde con
el activo. Los grupos del menú quedan arriba, sin huecos entre ellos aunque la
barra se estire. La barra inferior del teléfono no cambia
([barra](../../frontend/public-web/src/components/portal/PortalShell.tsx),
[estilos](../../frontend/public-web/src/components/portal/PortalShell.module.css),
[pruebas](../../frontend/public-web/tests/unit/portal-shell.test.tsx) y
[recorrido en el navegador](../../frontend/public-web/tests/e2e/portal.spec.ts)).

Playwright añade proyectos de 360, 1024 y 1920 px que repiten las
comprobaciones de desbordamiento con un
[detector de elementos fuera del viewport](../../frontend/public-web/tests/e2e/layout.ts).
Las specs del portal dependen de un stub de API incompleto y ya fallaban antes
de este cambio; CI no ejecuta e2e.

## Desarrollo y evidencia

`NEXT_PUBLIC_ELEVANT_API_URL` configura el cliente compartido en el bundle y nunca puede contener secretos. Los orígenes locales deben estar admitidos por CORS en Development; Tailscale limita alcance de red pero no sustituye autenticación. El navegador no accede a SQL Server ni a proveedores externos directamente.

Fuera de CI, `npm run test:e2e:cycle` recorre el ciclo operativo completo (fases 1 a 4) contra el stack local real, con su propia aerolínea sintética por corrida ([configuración](../../frontend/public-web/playwright.cycle.config.ts) y [guía local](../../docs/workflows/local-development.md)); ver [Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md).

Las pruebas del cliente API validan el código de error permitido sin exponer cuerpos crudos. Public Web prueba sesión, caducidad, roles, contrato consultable, historial de vuelos, vistas previas inactivas y 404 de `/dev-airline` con Vitest y Playwright en escritorio, tablet y móvil. Las pruebas SQL verifican paginación, contratos y operaciones propios tras vencimiento, exclusión de otra aerolínea y de borradores. La evidencia de navegador usa respuestas simuladas; por sí sola **no demuestra** promoción ni funcionamiento de las seis cuentas reales en el VPS. El historial descrito aquí pertenece a la rama de integración y requiere CI, merge y promoción antes de ser estado remoto.

Fuentes principales: [README de Public Web](../../frontend/public-web/README.md), [proveedor de sesión](../../frontend/public-web/src/components/auth/AirlineSessionProvider.tsx), [vista del portal](../../frontend/public-web/src/components/portal/AirlinePortalPage.tsx), [cliente API](../../packages/api-client/src/client.ts) y [contrato OpenAPI](../../packages/api-client/openapi/elevant-v1.json).
