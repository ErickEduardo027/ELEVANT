---
id: aplicaciones-private-web-aviam
title: "Private Web / AVIAM"
type: architecture
area: private-web
status: verified
maturity: evolving
evidence: repo-verified
owner: equipo-elevant
last_verified: "2026-11-05"
verified_commit: "d6a65ac8a400f3f1f129d6978bcee0c8cf683e2b"
sources:
  - docs/adr/0035-direct-invoicing-simulated-ecf.md
  - docs/adr/0036-simulated-card-payment.md
  - frontend/AGENTS.md
  - frontend/private-web/README.md
  - frontend/private-web/package.json
  - frontend/private-web/app/layout.jsx
  - frontend/private-web/next.config.mjs
  - frontend/private-web/proxy.js
  - frontend/private-web/Dockerfile
  - frontend/private-web/src/features/auth/authService.js
  - frontend/private-web/src/features/admin-occ/navigation.js
  - frontend/private-web/src/features/admin-occ/AdminOccLayout.jsx
  - frontend/private-web/src/features/admin-occ/shell/OccTopbar.jsx
  - frontend/private-web/src/features/shell/ShellFrame.jsx
  - frontend/private-web/src/features/shell/useTheme.jsx
  - frontend/private-web/src/styles/occ.css
  - frontend/private-web/tailwind.config.js
  - frontend/private-web/src/features/human-resources/navigation.js
  - frontend/private-web/src/features/human-resources/schedules/CurrentShiftsPage.jsx
  - frontend/private-web/src/config/elevantApiClient.js
  - packages/api-client/src/client.ts
  - backend/Elevant.Api/Controllers/HumanResourcesShiftsController.cs
  - database/DevelopmentDB/Elevant.Persistence/Identity/EfHumanResourcesShiftReadStore.cs
  - frontend/private-web/src/features/contracts/shell/ContractsShell.jsx
  - frontend/private-web/src/features/finance/shell/FinanceShell.jsx
  - frontend/private-web/src/services/financeHomeService.js
  - frontend/private-web/src/features/flight-monitoring/components/FlightMap.jsx
  - frontend/private-web/src/features/positions-map/components/PositionMap.jsx
  - frontend/private-web/src/config/securityHeaders.mjs
  - frontend/private-web/src/features/review/CanonicalReviewRoute.jsx
  - frontend/private-web/src/features/review/components/OperationCloseSection.jsx
  - frontend/private-web/src/features/position-coverage/CoverageRoute.jsx
  - frontend/private-web/src/features/notifications/CanonicalNotificationsRoute.jsx
  - frontend/private-web/src/features/chat/CanonicalChatRoute.jsx
  - frontend/private-web/src/features/chat/PresencePeople.jsx
  - frontend/private-web/src/features/chat/presenceStatus.js
  - frontend/private-web/src/features/ready-contracts/ReadyContractsRoute.jsx
  - frontend/private-web/src/features/reports/CanonicalReportsRoute.jsx
tags:
  - aplicaciones
  - private-web
  - aviam
  - react
  - prototipo
---

# Private Web / AVIAM

> [!NOTE]
> La revisión docente de octubre de 2026 cambió validaciones, permisos, notificaciones y otros comportamientos descritos aquí. El estado actual de cada punto está en [Correcciones de la revisión docente](correcciones-revision-docente-2026-10.md).

## Revisión de asistencia en la rama local posterior

La ruta `/gestion-humana/attendance` consume el
[cliente OpenAPI](../../packages/api-client/src/client.ts) para comparar los
aportes de OCC y del agente por estación. La
[vista](../../frontend/private-web/src/features/human-resources/attendance/AttendanceReviewPage.jsx)
permite que G.H. elija los dos hitos y justifique discrepancias; solo la API
autoriza y guarda la decisión. Revalida por pistas durables, foco, reconexión y
sondeo visible; una lectura 401/403 retira el snapshot previo. La ruta y sus
pruebas locales no constituyen evidencia de despliegue en Development.

Private Web es la aplicación interna de AVIAM para OCC, administración y departamentos operativos. Su acceso usa la sesión real de la API de Development y algunas rutas OCC consumen contratos canónicos. Las pantallas prototípicas, objetos locales y rutas heredadas restantes no son autoridad de permisos, persistencia ni contrato HTTP.

## Layout responsive

Las áreas internas comparten [ShellFrame](../../frontend/private-web/src/features/shell/ShellFrame.jsx):
sidebar y topbar fijos, con desplazamiento solo en el contenido. Los
breakpoints viven en un único [módulo](../../frontend/private-web/src/config/breakpoints.js)
que usan tanto Tailwind como los hooks; incluye `3xl` (1920 px).

- Por debajo de 640 px la navegación es un drawer. De 640 a 1023 px hay un rail
  de iconos y desde 1024 px el rail completo. En teléfono, el topbar mueve los
  relojes al menú de usuario.
- Las tablas con la clase `table-stack` pasan a tarjetas etiquetadas cuando su
  contenedor mide menos de 40 rem
  ([CSS](../../frontend/private-web/src/styles/tokens.css),
  [etiquetado](../../frontend/private-web/src/components/StackedTable.jsx)).
- Los paneles laterales y los dashboards 3/2 se separan desde 1024 px. Para
  pantallas nuevas existen `PageHeader`, `SplitLayout` y `FilterBar` en
  `src/components`. Los modales son hojas inferiores en teléfono.
- El chat OCC funciona como lista/detalle por debajo de 1024 px. Posterior al
  commit verificado, desde el PR U6, el corte es 1280 px
  ([Resto de pantallas del OCC (PR U6)](#resto-de-pantallas-del-occ-pr-u6)).

La validación local se hizo con capturas a 360, 390, 768, 1024, 1280, 1440 y
1920 px contra la API Development. No acredita un despliegue en el VPS.

*Posterior al commit verificado (hallazgo N37 y decisión D-N37, 20 de noviembre
de 2026).* La prueba del VPS del 16 de noviembre encontró etiquetas del menú y
opciones de selectores cortadas a media palabra. Ahora:

- **Menú lateral.** En Contratos, Finanzas, Gestión Humana y
  Superadministración, cada etiqueta del menú ocupa hasta dos líneas y, si aun
  así no cabe, termina en «…». Al pasar el puntero, `title` la muestra entera
  («Carnets y permisos aeroportuarios»). Vale para el rail completo, el cajón de
  navegación y el menú flotante de un grupo en el rail plegado. Los iconos del
  rail plegado conservan su rótulo emergente, sin añadir el del navegador
  ([elemento](../../frontend/private-web/src/features/shell/components/SidebarItem.jsx) y
  [grupo](../../frontend/private-web/src/features/shell/components/SidebarGroup.jsx)).
  El riel del OCC no cambió.
- **Selectores.** Cada selector de «Disparar vuelo demo» (Superadministración →
  Configuración) y de la fila de cada llegada en «Importar vuelos»
  (Planificación) repite en su `title` la opción que muestra
  ([selector](../../frontend/private-web/src/components/TitledSelect.jsx)). En el
  vuelo demo, «Tipo de avión» y «Posición» ocupan las dos columnas del
  formulario. En el importador, cada selector mide lo que su opción más larga
  sin pasar del ancho de la fila (antes tenía un tope de 14 rem), y el tipo de
  avión lleva el código primero, como en el vuelo demo: «A320 · Airbus A320
  Development», no «Airbus A320 Development · A320». «Nuevo vuelo» y «Editar
  vuelo» siguen con el nombre primero.

Las pruebas lo comprueban por las clases y los atributos; la revisión visual a
1440 y 1920 px está pendiente.

## Convenciones de texto

*Posterior al commit verificado (hallazgo N36 y decisión D-N36, 19 de noviembre
de 2026).* Las pantallas de Contratos, Finanzas y Gestión Humana que recorrió la
prueba del VPS del 16 de noviembre mostraban las fechas en cinco formatos, ISO
incluido («2026-09-01»). Ahora siguen una sola regla:

- **Fechas.** Una fecha del calendario (`yyyy-mm-dd`, como la envía la API) se
  escribe con
  [`formatBusinessDate`](../../frontend/private-web/src/services/businessDay.js):
  «01/09/2026» en listas, tablas y fichas, y «1 de septiembre de 2026» solo
  dentro de una frase («Firmado por ambas partes el 3 de noviembre de 2026.»).
  Se lee en UTC, así que el día no cambia con la zona del navegador. Un instante
  se escribe con su día en el calendario de AVIAM, nunca con el día UTC, y un
  valor ilegible, un día imposible incluido, se ve «—».
- **Dónde.** Contratos: la lista de contratos, los servicios pactados, el detalle
  del contrato con su ciclo, los paquetes de Borradores y los permisos de
  aerolíneas. Finanzas: la aprobación de contratos, el tarifario de servicios
  (tarifa base y tarifas por contrato) y el de cargos. Gestión Humana: las
  habilitaciones y los permisos, con sus historiales. También la fecha del
  vuelo en Planificación, que en inglés sigue el formato del idioma
  («08/19/2026»), y las frases de la aprobación de precios.
- **«¿Puede operar?».** Dice «1 turno en los próximos 14 días.», en singular, y
  escribe «Vence el 13/11/2026.» con barras aunque el servidor corra con otra
  cultura ([reglas](../../backend/Elevant.Application/Identity/RampAgentReadiness.cs)).
- **Cuentas.** «Agentes de rampa» dice «Cuenta de acceso activa; acceso móvil
  según permisos» y «Cuenta de acceso deshabilitada», sin la sigla IAM; en
  inglés, «Access account active; mobile access according to permissions» y
  «Access account disabled».

Los sellos con fecha y hora (firmas, ciclo del contrato, revisiones e
historiales) conservan su formato, y las pantallas fuera de ese recorrido no
cambiaron.

*Posterior al commit verificado (hallazgo N33, 19 de noviembre de 2026).* En
Contratos, la vigencia de una versión se escribe con
[`validityRange`](../../frontend/private-web/src/features/contracts/agreements/agreementLabels.js):
en una lista, «01/09/2026 — 31/08/2027» o «01/09/2026 — Sin vencimiento»; dentro
de una frase, «del 3 de noviembre de 2026 al 2 de noviembre de 2027» o «desde el
3 de noviembre de 2026, sin vencimiento». Un conteo va en singular solo para 1:
«1 versión publicada», «1 tarifa pactada», «1 mes», «1 día».

*Posterior al commit verificado (hallazgo N36 y decisión D-N36, 20 de noviembre
de 2026).* AVIAM Web trata de tú a su personal. La prueba del VPS del 16 de
noviembre encontró los dos tratos en las mismas pantallas: «Confirme al
representante…» en Solicitudes y «después de tu aprobación» en la aprobación de
precios. La regla:

- **Trato.** Tú en las instrucciones, los avisos y los errores: «Selecciona una
  solicitud», «Revisa la conexión e intenta de nuevo», «No tienes permiso para
  ver los borradores de contrato. Pide acceso al administrador de Contratos.»,
  «La sesión expiró. Vuelve a iniciar sesión.». Lo que describe a un tercero
  sigue en tercera persona («Contratos fija la vigencia», «¿Puede operar?»).
- **Dónde ya rige.** Contratos: Inicio, Solicitudes, Borradores con sus
  paquetes, Contratos con su detalle, su ciclo y la enmienda, Servicios pactados,
  Reportes y Permisos de aerolíneas. Finanzas: Aprobación de contratos, Tarifario
  de servicios (con «Tarifas por contrato») y Tarifario de cargos. Gestión
  Humana: Agentes de rampa, Habilitaciones y certificaciones, y Carnets y
  permisos aeroportuarios, que ya tuteaban. También la campana de esos tres
  departamentos. El panel de Agentes de rampa es también la pestaña «Perfiles
  operativos» de los usuarios del OCC, así que esa pestaña ya tutea.
- **Mensajes compartidos.** Los errores comunes (sesión vencida, permiso,
  conflicto, conexión) salen de
  [`problemMessage`](../../frontend/private-web/src/services/problemMessages.js):
  en usted por defecto y en tú cuando la pantalla lo pide con `register: 'tu'`,
  como hacen los mensajes de las pantallas de la lista anterior. Unidades de
  cobro, Tasas de cambio y Paquetes de Finanzas siguen en usted, así que los
  tarifarios y los paquetes de un borrador tienen sus propios mensajes
  ([tarifarios](../../frontend/private-web/src/services/financeErrors.js),
  [paquetes](../../frontend/private-web/src/services/financePackagesService.js)).
- **Textos que vienen de otras pantallas.** El aviso de flota de AeroDataBox,
  que también sale en el catálogo de aerolíneas de Superadministración, se
  escribe sin trato: «Advertencia, no bloquea: conviene comprobar que la
  aerolínea opere aviones propios o arrendados.». Los avisos del identificador
  fiscal, que el cliente compartido escribe en usted para el portal, se leen en
  tú en Solicitudes: «Elige el país que emitió el identificador fiscal.»
  ([identidad](../../frontend/private-web/src/features/contracts/requests/airlineIdentity.js)).

El resto de AVIAM Web sigue en usted o mezcla los dos tratos: el OCC,
Superadministración, Servicios y sus clausuras en Contratos, las demás pantallas
de Finanzas y de Gestión Humana, «Usuarios del departamento» y el aviso «Sin
módulos asignados» que comparten los cuatro departamentos. Se convertirán por
módulo en otros PR. El portal de la aerolínea trata de usted (D-N19,
[Tratamiento](public-web-portal.md#tratamiento)). La bandeja de correos de
Superadministración remite un enlace de recuperación perdido a «¿Olvidó su
contraseña?» del portal: solo una cuenta del portal recibe ese enlace
([servidor](../../database/DevelopmentDB/Elevant.Persistence/Identity/EfAccountEmailStore.cs)),
y «¿Olvidaste tu contraseña?» de AVIAM Web solo explica que la recuperación en
línea aún no está disponible.

## Ficha de frontera

| Dimensión | Estado verificado |
| --- | --- |
| Audiencias | OCC/administración, Gestión Humana, Contratos, Finanzas y otros departamentos internos representados por esos módulos. |
| Responsabilidad UI | Presentar vistas internas, capturar intenciones y manejar estados de interacción. |
| Autoridad real | Debe residir en la API para identidad, roles, station scope, reglas y datos. |
| Persistencia del cliente | La sesión del prototipo usa almacenamiento del navegador; no es una frontera de autorización. |
| Integración externa | El navegador no conecta directamente a SQL Server, FlightAware ni proveedores de datos aeronáuticos. Como excepción visual verificable, los mapas cargan estilos y teselas cartográficas públicas de MapLibre/OpenFreeMap permitidas explícitamente por CSP. *Posterior al commit verificado (PR M2):* los mapas del OCC llevan su propio estilo en el bundle y de OpenFreeMap solo piden teselas y glifos; los dos mapas auxiliares del dashboard conservan los estilos publicados hasta U3. Desde U3 solo los usa el mapa satelital del detalle de meteorología de Panorama, mientras ese detalle está abierto; el plan pasa el satélite a una capa del mapa único en M8. |
| Madurez | Preview técnico ejecutable con cobertura de UI amplia e integración de negocio incompleta. |

## Stack actual

- Next.js 16 App Router y JavaScript/JSX con servidor Node `standalone`.
- React 19 y React DOM 19.
- Rutas de `app/` y guards por rol en el cliente; la API impone la autorización real.
- Tailwind CSS 3 y tokens CSS para presentación.
- MapLibre GL para vistas cartográficas.
- `@elevant/api-client` como dependencia local del monorepo.
- Vitest, Testing Library y jsdom para pruebas; Node test runner para la certificación local de entrega.

Las versiones efectivas se fijan en [`package.json`](../../frontend/private-web/package.json) y `package-lock.json`; esta nota no sustituye esos manifests.

## Estructura útil para desarrollar

| Ruta | Responsabilidad observada |
| --- | --- |
| `app/` | Rutas Next, layouts y composición por rol. |
| `proxy.js` | Cabeceras de seguridad y CSP con nonce por solicitud. |
| `src/features/` | Interfaces y comportamiento por área: auth, OCC, planificación, monitoreo, posiciones, revisión, reportes, notificaciones, chat, contratos, finanzas y Gestión Humana. |
| `src/services/` | Adaptadores de datos heredados y snapshots de prueba; no deben dictar el contrato futuro. |
| `src/config/elevantApiClient.js` | Fábrica aislada para el cliente OpenAPI compartido. |
| `src/components/`, `src/hooks/`, `src/lib/`, `src/styles/` | UI reutilizable, comportamiento transversal, utilidades y tokens. |
| `tests/` y pruebas junto a features | Configuración transversal, smoke del cliente compartido y pruebas unitarias/de componentes. |
| `index.html`, `dashboard.html`, `contracts.html`, `finance.html` | Entradas históricas redirigidas a las rutas actuales; `index.html` lleva al login. |

## Rutas y recorridos observados

### Entrada y selección de área

- `/login` autentica contra la API de Development; las credenciales mock solo existen en pruebas automatizadas.
- El rol de la sesión redirige a `/admin-occ`, `/gestion-humana`, `/contratos` o `/finanzas`.
- Los guards del router organizan la navegación, pero no sustituyen la autorización del servidor.

### OCC / Administración

Bajo `/admin-occ` existen rutas para dashboard, planificación, monitoreo de vuelos, mapa de posiciones, revisión, reportes, notificaciones y chat. Las interfaces representan planificación y asignaciones, seguimiento de vuelos/turnarounds, contraste de ejecución, aprobación o devolución, cierre/reportes y coordinación interna.

El espacio OCC tiene marco propio: un riel de navegación colapsable agrupado en En vivo, Planificar, Revisar y Estación, con la marca oficial completa, y una barra de estado con la estación, el módulo activo, el enlace en vivo, las fuentes, las alertas, la hora local y la UTC del reloj del equipo, el idioma (español/inglés), la leyenda y la cuenta. Lo introdujo la rama `feat/adminocc-redesign`, con el riel agrupado en Monitoreo, Operación, Comunicación y Administración y dibujado en azul marino, una barra contextual con los avisos y el cambio de tema. Desde el PR U1 el OCC es solo oscuro, con el riel en pizarra y sin botón de tema, y desde el PR U2, posterior al commit verificado, el riel sigue la jornada del controlador y la barra es de estado: ver [Sistema visual NOC del OCC (PR U1)](#sistema-visual-noc-del-occ-pr-u1) y [Marco del OCC (PR U2)](#marco-del-occ-pr-u2). Desde el PR U4, también posterior al commit verificado, la primera entrada al OCC de cada pestaña después de iniciar sesión pasa por una pantalla de arranque: ver [Pantalla de arranque del OCC (PR U4)](#pantalla-de-arranque-del-occ-pr-u4). Desde el PR U3, también posterior, Panorama es la consola del OCC, un mapa a pantalla completa con paneles que se pliegan, y solo ella llena el espacio del marco sin margen: ver [Consola del OCC (PR U3)](#consola-del-occ-pr-u3). Los demás departamentos conservan su marco; el cambio es opcional por departamento (`ShellFrame` acepta componentes y `data-department`). Los destinos y permisos de navegación no cambian. Fuentes: [layout OCC](../../frontend/private-web/src/features/admin-occ/AdminOccLayout.jsx), [riel](../../frontend/private-web/src/features/admin-occ/shell/OccSidebar.jsx), [barra](../../frontend/private-web/src/features/admin-occ/shell/OccTopbar.jsx) y [tokens](../../frontend/private-web/src/styles/occ.css).

Desde la versión 1 ([ADR-0047](../../docs/adr/0047-alcance-version-1-sin-gastos-y-gestion-humana-esencial.md)), el riel OCC ya no tiene «Estación → Mis gastos» y `/admin-occ/expenses` no existe. La entrada `/admin-occ` abre Panorama si la cuenta puede leerla y, si no, el primer módulo permitido; una cuenta sin módulos ve «Sin módulos asignados». Fuentes: [navegación OCC](../../frontend/private-web/src/features/admin-occ/navigation.js), [layout OCC](../../frontend/private-web/src/features/admin-occ/AdminOccLayout.jsx) y [guarda de navegación](../../frontend/private-web/src/features/access/useNavigationGuard.js).

Desde el PR U6, también posterior al commit verificado, Revisión, Cobertura de posiciones, Notificaciones, Chat interno, Datos maestros, Tablets, Contratos listos y Reportes se dibujan con las primitivas del OCC; Usuarios, que comparten otros departamentos, sigue con el puente de estilos. Ver [Resto de pantallas del OCC (PR U6)](#resto-de-pantallas-del-occ-pr-u6).

OCC opera solo Punta Cana: todas sus rutas toman el alcance `PUJ` que trae la sesión y ya no ofrecen selector de estación. Si la cuenta no tiene ese alcance, cada módulo muestra su estado sin estación autorizada y no consulta la API; la autorización sigue en el servidor. Fuente: [alcance PUJ](../../frontend/private-web/src/features/admin-occ/useOccStation.js).

El idioma elegido en el login se comparte con OCC mediante un único store. Solo los espacios envueltos en `LanguageScope` (hoy OCC) lo aplican; fuera de él la interfaz sigue en español, por lo que los componentes compartidos con otros departamentos no quedan a medio traducir. Fuentes: [store](../../frontend/private-web/src/i18n/languageStore.js) y [scope](../../frontend/private-web/src/i18n/LanguageScope.jsx).

En el commit verificado, Panorama (`/admin-occ/dashboard`) era un tablero de la fecha local de PUJ: un resumen de cifras, el mapa de plataforma, la tabla de escalas del día, «Requiere atención» y los avisos recientes, armados con una sola lectura que se repetía con `notifications` u `occ_planning`, al recuperar el foco o la conexión y cada 25 segundos con la pestaña visible. *Posterior al commit verificado:* desde el PR U3, Panorama es la consola del OCC: el mapa único a pantalla completa, abierto en la vista Rampa, con los paneles «Tablero», «Cifras de la jornada», «Alertas», «Posiciones» e «Inspector» flotando encima, cada uno plegable; ver [Consola del OCC (PR U3)](#consola-del-occ-pr-u3). Nada de lo que mostraba se perdió: la tabla de escalas es la pestaña «Escalas» del tablero, con los mismos filtros; «Requiere atención» es «Pendientes de la jornada»; el resumen es «Cifras de la jornada», y los avisos recientes están en el cajón «Alertas y avisos» del marco.

Desde U3, las cifras siguen siendo conteos de consultas acotadas (la planificación del día, la cola de revisión, que trae hasta 100 operaciones, y los vuelos del mapa), no totales históricos. Se calculan en el cliente con las reglas de clasificación de escalas del [modelo del panorama](../../frontend/private-web/src/features/dashboard/dashboardModel.js); si la cola trae menos operaciones de las que hay, «Por revisar» se marca como mínimo. Cada panel tiene su propia lectura y su propio estado: una relectura del mismo alcance conserva los datos visibles e indica si falló, y perder la autorización o cambiar de cuenta los retira. La planificación, las posiciones, la cola de revisión y la disponibilidad de los agentes se releen con un sondeo de seguridad de 60 segundos y nunca con `occ_planning`; la cola, además, con `occ_review`. Los vuelos del mapa se releen con `occ_planning`, y los avisos son los que el marco lee una sola vez. Con la pestaña oculta, lo que vence espera y se lee una vez al volver. Fuentes: [ruta](../../frontend/private-web/src/features/dashboard/noc/ConsoleRoute.jsx), [vista](../../frontend/private-web/src/features/dashboard/noc/ConsolePage.jsx), [lecturas](../../frontend/private-web/src/features/dashboard/noc/useConsoleData.js) y [cifras](../../frontend/private-web/src/features/dashboard/noc/consoleModel.js).

El catálogo de referencia de las posiciones ([datos](../../frontend/private-web/src/features/dashboard/positionsData.js) y [catálogo](../../frontend/private-web/src/features/dashboard/dashboardPositions.js)) recupera las 42 ubicaciones internas originales: 41 se dibujan y B33 permanece como registro histórico fuera de la vista operativa. Incluye B34–B37 y conserva las 13 coordenadas internas de B20–B32. La [carta AIP de 2024](https://aip.sna.gob.do/Datos/AMDT_AIRAC/AMDT_AIRAC_03-24.pdf) y la [enmienda de 2026](https://aip.sna.gob.do/Datos/AMDT_AIRAC/AMDT_AIRAC_3-26/AMDT_AIRAC_03-26.pdf) sirven solo como referencias de conciliación. La enmienda retira B33; las coordenadas internas difieren de la documentación AIP, especialmente B20–B32, y **no se declaran oficiales ni verificadas**. No consta permiso de IDAC para procesar coordenadas AIP, de acuerdo con su [política de uso](https://aip.sna.gob.do/Aip/CircularSerA); el frontend ya no contiene la transcripción previa. Los códigos planificados sin coincidencia exacta en el catálogo activo, incluido B33, se listan sin ubicación. No hay alias automáticos entre A1 y 1 ni entre códigos parecidos.

**Meteorología MDPC.** El METAR y el TAF de MDPC llegan por la API desde NOAA Aviation Weather Center, como dato no oficial. La píldora del clima, bajo el mapa de Panorama, separa la hora observada de la recepción local. Avisa cuando el METAR pasa de 90 minutos o la API lo marca «Stale», y conserva el aviso de un refresco fallido. Su detalle conserva el historial de 6 h de Iowa Environmental Mesonet, una réplica no oficial. En la rama de la línea M7 (28 de noviembre de 2026, sin desplegar), Panorama abre en Región en 3D y su mapa recibe el clima del aeródromo y las capas regionales (bucle GOES, radar, estaciones METAR y SIGMET). En la rama `fix/occ-bucle-satelite` (28 de noviembre de 2026, sin desplegar), el bucle GOES pide a NASA GIBS qué imágenes tiene de la banda que muestra (GeoColor de día, infrarrojo de noche) con su `DescribeDomains` de las últimas tres horas, cada 5 minutos mientras se ve, y fija sus seis fotogramas a las últimas que existen, saltando los huecos; GeoColor ya no usa la hora del infrarrojo, que llega unos 30 minutos antes. Si el dominio no se puede leer, usa la hora de la propia banda; sin GeoColor en la ventana, muestra el infrarrojo. Un fotograma se salta solo cuando falla más de la mitad de sus teselas, y al menos dos (la imagen de esa hora no existe), y sigue a la vista el anterior; una tesela suelta que se pierde en la red deja solo un hueco en ese fotograma. Un fotograma saltado vuelve cuando sus teselas cargan, y mientras tanto se le piden de nuevo, como mucho una vez por minuto, solo las teselas que fallaron. Si fallan todos, el bucle no muestra ninguno y el menú de capas dice «No hay imagen en este momento.» ([ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md), notas del 28 de noviembre de 2026). El panel flotante «Meteorología PUJ» muestra el METAR decodificado, el TAF, el viento por pista y las horas del sol. En la rama de integración de los mapas (sin desplegar), con los paneles flotantes de M1, el panel va al pie de la columna derecha de Panorama, bajo el lugar del inspector. Se mide en los márgenes del mapa y abre plegado por debajo de 1440 px ([ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md), nota del 28 de noviembre de 2026). En la rama de integración de los mapas (sin desplegar), con la línea M6 integrada, Panorama lee el clima regional por la API con el cliente compartido; el radar es el de IEM (TJUA) con las teselas que nombra cada lectura, y cada lectura respeta el `refreshAfterSeconds` de su respuesta. El segundo mapa de satélite del detalle de la píldora se retiró. Se describe abajo como registro. GOES-East infrarrojo e [IMERG](https://gpm.nasa.gov/data/imerg) de NASA GIBS son capas seleccionables. La vista fija las teselas al tiempo reportado por GIBS; si solo hay fecha, muestra únicamente el día sin antigüedad horaria. IMERG estima precipitación y puede retrasarse varias horas; no es radar ni observación local. Se muestran atribución, unidad y opacidad de la capa. Fuentes: [píldora](../../frontend/private-web/src/features/dashboard/noc/WeatherPill.jsx), [palabras del METAR](../../frontend/private-web/src/features/dashboard/noc/weatherWords.js) y [teselas](../../frontend/private-web/src/services/satelliteService.js).

**Clima opcional en los mapas (29 de noviembre de 2026, rama `fix/occ-mapas-clima-opcional`, sin desplegar).** El clima de los mapas del OCC abre apagado en Panorama, Monitoreo, Posiciones y Planificación. Eso incluye el bucle de satélite GOES, el radar, las estaciones METAR con sus barbas, los SIGMET, las imágenes GOES e IMERG y el viento en pista. Cada mapa con clima lleva un botón «Clima» en su columna de controles. Abre un menú corto con una casilla por capa, las mismas de «Capas» → «Meteorología». La elección se recuerda por pantalla en el navegador, como preferencia y no como permiso (desde el 10 de diciembre de 2026, en la cuenta: ver [Capas en la cuenta y aeropuertos verdes](#capas-en-la-cuenta-y-aeropuertos-verdes-10-de-diciembre-de-2026)). Solo se lee lo que está encendido: con todo apagado, los mapas no hacen ninguna petición de clima, ni a la API ni a GIBS. La leyenda solo lista lo encendido. El panel «Meteorología PUJ» y la línea «Viento · QNH» de la barra de Panorama se quedan como apartado informativo. Con el bucle encendido, cada tesela se pide una vez al abrir, y una imagen nueva de GIBS fija una sola fuente en lugar de volver a descargar los fotogramas en pantalla. La flecha de la barra y la del mapa siguen el mismo convenio: apuntan hacia donde sopla el viento, y su título y la leyenda lo dicen ([ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md), nota del 29 de noviembre de 2026). Fuentes: [elección por pantalla](../../frontend/private-web/src/features/maps/core/weatherChoice.js), [menú «Clima»](../../frontend/private-web/src/features/maps/ui/MapWeatherMenu.jsx) y [motor](../../frontend/private-web/src/features/maps/core/mapEngine.js).

En esta rama local, la certificación de la imagen AVIAM compara la CSP generada con una lista cerrada que incluye la API certificada, su WebSocket, dos orígenes cartográficos, IEM y NASA GIBS. Rechaza fuentes adicionales o ausentes; la prueba usa la política que genera la aplicación para evitar otra divergencia. Fuentes: [validador](../../frontend/scripts/deployment/csp-tool.mjs), [pruebas](../../frontend/tests/deployment/test-csp-tool.mjs) y [política AVIAM](../../frontend/private-web/src/config/securityHeaders.mjs).

La CSP permite los orígenes GIBS e IEM; OpenSky solo se consulta desde el servidor. `GET /api/v1/occ/traffic/aircraft` exige personal AVIAM con `operations.planning.read` y alcance PUJ. El recuadro 17–21° N, 73–67° O es fijo, la caché por instancia impone 120 segundos entre consultas y permite hasta 10 minutos de copia desactualizada durante fallos. OAuth2 usa configuración privada, desactivada por defecto; no se han aportado credenciales ni se ha validado una conexión OpenSky real en esta rama. El acuerdo escrito para uso operacional y su alcance deben verificarse antes de activarla. La API sanitiza errores y no expone secretos. No cambia esquema ni permisos de negocio. Fuentes locales: [controlador](../../backend/Elevant.Api/Controllers/OccTrafficController.cs), [adaptador](../../backend/Elevant.Infrastructure/Integrations/OpenSky/OpenSkyAircraftTrafficSource.cs), [cliente](../../packages/api-client/src/client.ts) y [servicio](../../frontend/private-web/src/services/trafficService.js). *Posterior al commit verificado:* desde el PR U3 ninguna pantalla lee ese endpoint; su único consumidor era el mapa regional de Panorama, y el servicio queda sin uso hasta que un paso aparte retire el endpoint.

Fuentes de implementación: [vista](../../frontend/private-web/src/features/dashboard/noc/ConsolePage.jsx), [catálogo](../../frontend/private-web/src/features/dashboard/dashboardPositions.js), [meteorología](../../frontend/private-web/src/features/dashboard/noc/WeatherPill.jsx), [teselas](../../frontend/private-web/src/services/satelliteService.js), [capas de posiciones](../../frontend/private-web/src/features/maps/stands/standLayers.js) y [CSP](../../frontend/private-web/src/config/securityHeaders.mjs).

> [!NOTE]
> El párrafo siguiente describe la superficie NOC del rediseño local anterior al PR U3, que U3 retiró: ya no hay mapas auxiliares ni siluetas de asignación en Panorama, y ningún cliente dibuja el tráfico regional de OpenSky. Se conserva como registro.

En aquel rediseño, la consola usaba una superficie NOC única: plataforma PUJ amplia, dos mapas auxiliares ampliables (la meteorología de MDPC y la región de República Dominicana) y una franja operacional. El mapa principal integraba pistas, rodajes y plataforma de OpenStreetMap; las siluetas vectoriales indicaban **asignación planificada** y no confirmaban ocupación física. El modo nocturno inclinaba la cámara, y los edificios se extruían solo si la tesela aportaba altura. Manrope se aplicaba explícitamente al dashboard e IBM Plex Mono a horas y cifras. El mapa de la región, con cartografía OpenStreetMap/OpenFreeMap y referencia PUJ, dibujaba una marca por ICAO24 con posición OpenSky disponible; seleccionarla abría la ficha de telemetría, separada de los vuelos y stands de planificación, sin inferir aterrizaje, destino ni ocupación por callsign o proximidad. Su validación (27/27 pruebas enfocadas, test:delivery 22/22, lint, typecheck y build; navegador 375–1440 px) no acredita una conexión OpenSky real.

Monitoreo OCC usa el alcance PUJ de la sesión e ignora un enlace a otra estación. La lectura inicial y el refresco de 30 segundos consultan esa misma estación (desde CN-18/19, el refresco sigue a `occ_planning` en el canal del marco, con un sondeo de seguridad de 60 segundos; ver [Peticiones y renders del OCC](#peticiones-y-renders-del-occ-cn-1819)); el refresco reemplaza la lista completa y una falla retira los vuelos antiguos hasta recuperación o reintento. Las horas provienen de planificación; no se presentan coordenadas de aeronaves no verificadas. Solo PUJ tiene coordenadas cartográficas revisadas, por lo que otra estación no muestra un mapa de PUJ. Esto no acredita datos aeronáuticos en vivo ni promoción remota. Fuentes: [servicio de monitoreo](../../frontend/private-web/src/services/flightMonitoringService.js) y [ruta](../../frontend/private-web/src/features/flight-monitoring/FlightMonitoringRoute.jsx).

En esta rama, las vistas de PUJ usan MapLibre. *Posterior al commit verificado:*
desde el PR M2 ya no existen las variantes de Google Maps ni su cargador, y los
mapas de PUJ comparten un solo motor (ver
[Mapas del OCC en un solo motor (PR M2)](#mapas-del-occ-en-un-solo-motor-pr-m2)).
El mapa base de Monitoreo se monta aunque ningún vuelo tenga
coordenadas verificadas, con un aviso que distingue cartografía de telemetría.
El worker y el módulo compartido del paquete se copian juntos desde la
dependencia fijada antes de desarrollo y build; la certificación comprueba que
la imagen sirve ambos archivos. Desde MapLibre 6.13 el worker es autocontenido
y el módulo compartido llega vacío; la verificación del build exige que todo
módulo que el worker importe esté entre los archivos copiados. Esta evidencia
es local y de CI; la disponibilidad remota requiere la promoción y comprobación
del operador. Fuentes: [vista de
Monitoreo](../../frontend/private-web/src/features/flight-monitoring/FlightMonitoringPage.jsx),
[mapa de posiciones](../../frontend/private-web/src/features/positions-map/components/PositionMap.jsx),
[script de copia](../../frontend/private-web/scripts/copy-maplibre-worker.mjs),
[verificación del build](../../frontend/private-web/scripts/verify-maplibre-worker.mjs) y
[certificación](../../frontend/private-web/scripts/certify-image.sh).

*Posterior al commit verificado (PR M5):* dentro del marco del OCC, el mapa de
Monitoreo dibuja los aviones de la imagen aérea de la API, con el crédito de su
red, y entre ellos los vuelos de la lista que la API reconoce; los vuelos que
lee el servicio de monitoreo siguen sin coordenadas. El aviso «Sin posición de
aeronaves en vivo…» ya no aparece: el estado del tráfico lo dice el propio
mapa. Ver [Tráfico real en el mapa (PR M5)](#tráfico-real-en-el-mapa-pr-m5).
Desde el PR M6, también posterior, ese mapa mueve los aviones con la hora del
servidor y dibuja estimados los vuelos de AVIAM sin señal y el vuelo demo, con
«Seguir» y «Pausar movimiento»: ver
[Cinemática y vuelo demo en el mapa (PR M6)](#cinemática-y-vuelo-demo-en-el-mapa-pr-m6).

En la rama de integración, Monitoreo y Mapa releen la estación autorizada
cuando reciben `occ_planning` tras una asignación OCC. También refrescan al
recuperar foco/conexión y cada 25 segundos con la pestaña visible; los sondeos
de snapshot existentes continúan. La señal no sustituye la lectura REST ni
acredita latencia o promoción remota.

El Mapa de posiciones también usa el alcance PUJ. Representa geometría local revisada y superpone únicamente asignaciones planificadas, sin inferir disponibilidad física. *Posterior al commit verificado:* una posición sin asignación donde ADS-B ve un avión estacionado se marca «Ocupado · obs.», sin ser una asignación: ver [«Ocupado · obs.» en Mapa de posiciones](#ocupado--obs-en-mapa-de-posiciones-pos-01-28-de-noviembre-de-2026). Su leyenda abre plegada hasta 1440 px y nunca tapa el inspector: ver [Leyenda e inspector del Mapa de posiciones](#leyenda-e-inspector-del-mapa-de-posiciones-pos-02-pos-05-y-pos-13-28-de-noviembre-de-2026). Su búsqueda encuentra también aviones y no vacía el mapa, y «Capas» lista solo lo que puede dibujar: ver [Búsqueda, filtros y textos del Mapa de posiciones](#búsqueda-filtros-y-textos-del-mapa-de-posiciones-qa-del-28-de-noviembre-de-2026). En otra estación muestra una lista de posiciones asignadas desde planificación, sin reutilizar coordenadas de PUJ; si no hay asignaciones, el vacío es explícito. Refresca el snapshot entero cada 30 segundos (desde CN-18/19, con `occ_planning` en el canal del marco y un sondeo de seguridad de 60 segundos), oculta resultados previos ante fallos y conserva la estación al abrir un vuelo en Monitoreo. Faltan coordenadas y ocupación física verificadas de otras estaciones, así como prueba remota. Fuentes: [adaptador de posiciones](../../frontend/private-web/src/services/positionsMapService.js), [ruta](../../frontend/private-web/src/features/positions-map/PositionsMapRoute.jsx) y [vista](../../frontend/private-web/src/features/positions-map/PositionsMapPage.jsx). *Posterior al commit verificado (PR M6):* dentro del marco del OCC, el mapa dibuja también el tráfico, y sus posiciones leen los vuelos del mapa y dónde está cada avión, en vivo o estimado: ver [Cinemática y vuelo demo en el mapa (PR M6)](#cinemática-y-vuelo-demo-en-el-mapa-pr-m6).

En la rama de integración de Development, planificación incorpora el alta manual de una escala OCC. La pantalla obtiene de la API las aerolíneas con contrato vigente, aeropuertos y posiciones activas para una estación autorizada; envía llegada, salida, fecha, posición y un UUID de intención estable para un reintento ambiguo. La API vuelve a comprobar alcance, contrato, ruta y disponibilidad de posición. Crear una escala deja su operación planificada. OCC puede programar después un turno local para un agente cuyo único impedimento sea la cobertura; el panel refresca opciones y ETag antes de asignar. Ninguno de esos comandos factura ni demuestra por sí solo promoción o prueba de navegador contra el VPS.

La incorporación incremental de horarios sugeridos editables para esa cobertura se explica en [Opciones OCC de turno por vuelo](occ-turnos-vuelo.md), con su alcance y evidencia propios.

En esta rama, una revalidación de planificación para la misma estación y fecha conserva el último snapshot hasta recibir la respuesta, evitando que se cierre transitoriamente el panel de una escala abierta. Cambiar estación o fecha, perder acceso o fallar la lectura retira los datos anteriores; una respuesta válida que ya no incluya la escala cierra el panel. Es comportamiento local verificado por pruebas del hook, no una confirmación de despliegue ni de una asignación real en el VPS. Fuente: [hook de planificación](../../frontend/private-web/src/features/planning/usePlanningData.js) y [pruebas](../../frontend/private-web/src/features/planning/usePlanningData.test.js).

**Avisos y rótulos de revisión y cobertura (1 de diciembre de 2026, rama `fix/occ-asignacion-y-revision`, sin desplegar).**

- **Revisión (CN-33).** Al aprobar o devolver una entrega, la fila decidida toma su nuevo estado en el acto: «Por revisar» y «Pendientes visibles» bajan antes de que responda la relectura. Un toast confirma «Entrega aprobada y registrada.» o «Entrega devuelta con correcciones.» y reemplaza la franja de éxito, que podía quedar fuera de la vista. El detalle se cierra sin añadir una entrada al historial del navegador. La cola se relee conservando las filas en pantalla. Los errores siguen mostrándose en línea.
- **Cobertura de posiciones (CN-43).** Asignar posiciones muestra un toast con los códigos como los dibuja el mapa: «Posiciones A1, A2 asignadas a Riley Ramp.» o «Posición A1 asignada a Riley Ramp.».
- **Formularios AVIAM en revisión (CN-36).** Un coordinador sin firma se lee «Sin firma del coordinador · no requerida». Los demás roles sin firma siguen diciendo «Pendiente», y «Firmar de nuevo» no cambia.

Fuentes: [revisión](../../frontend/private-web/src/features/review/CanonicalReviewRoute.jsx), [formularios](../../frontend/private-web/src/features/review/components/OperationDocumentsSection.jsx) y [cobertura](../../frontend/private-web/src/features/position-coverage/CoverageRoute.jsx).

### Gestión Humana

En esta rama local, el panel de [alertas de programación](../../frontend/private-web/src/features/human-resources/schedules/ScheduleWarningsPanel.jsx)
se añade a la vista de turnos. La [API versionada](../../backend/Elevant.Api/Controllers/HumanResourcesScheduleWarningsController.cs)
autoriza el rol y estación en cada lectura y calcula superposición, descanso
corto, carga de siete fechas locales y casos no evaluables. Es orientación
preliminar, no una conclusión laboral ni horas pagadas. Evidencia de estaciones
sin concesión se reduce a un indicador sin ID, código ni horario. La web
retira los resultados al cambiar sesión o estación y reconsulta tras cambios
durables de turnos, foco y reconexión. Código y pruebas locales no acreditan
una promoción al VPS.

Con la gobernanza por departamento (ADR-0015), el flujo anterior de acceso
móvil (G.H. pedía la cuenta y Superadministración la creaba) queda retirado de
la interfaz; sus endpoints siguen deprecados. El administrador del Centro de
Operaciones solicita el alta del agente con su perfil operativo completo desde
**Usuarios del departamento**, y Gestión Humana la valida en **Validaciones de
acceso** definiendo la contraseña temporal o la rechaza con motivo. **Agentes
de rampa** de Gestión Humana es una consulta; Operaciones mantiene los perfiles.
El superadministrador ve **Usuarios** con **Clientes** (usuarios del portal por
aerolínea) y **Usuarios internos** (recuentos globales y por departamento).
Cada shell muestra sólo los módulos que concede `GET governance/me/access`.
Con ADR-0017, Gestión Humana tiene **Empleados** (expedientes, traslados,
bajas y expedientes pendientes) y una **Auditoría** leída de la API; los
administradores solicitan el acceso eligiendo un empleado y cuentan con las
pestañas **Puestos** y **Actividad**; las contraseñas temporales pueden
generarse en el navegador. Desde la versión 1 ([ADR-0047](../../docs/adr/0047-alcance-version-1-sin-gastos-y-gestion-humana-esencial.md))
**Puestos** es una pestaña de **Empleados**, y **Requisiciones** (con «Pedir
personal») y la página **Notificaciones** salieron de la interfaz; la campana se
queda.
Fuentes: [gobernanza por departamento](../03-dominio/gobernanza-por-departamento.md),
[usuarios del departamento](../../frontend/private-web/src/features/department-users/DepartmentUsersPage.jsx),
[validaciones](../../frontend/private-web/src/features/department-users/AccessValidationsPage.jsx)
y [vista de perfiles](../../frontend/private-web/src/features/human-resources/users/RampProfilesPanel.jsx).

Bajo `/gestion-humana` existen dashboard, empleados, agentes de rampa, habilitaciones, permisos aeroportuarios, horarios/disponibilidad, asistencia, reportes, auditoría, validaciones de acceso, usuarios del departamento y configuración. El menú las agrupa en Personal · Operación de rampa · Seguimiento · Accesos · Configuración ([navegación](../../frontend/private-web/src/features/human-resources/navigation.js)). El código navega y prueba estas vistas, pero sus datos prototípicos no demuestran que la API ya gestione cuentas o permisos.

**Habilitaciones, carnets y horarios usan siempre la API.** Antes, el
navegador leía `NEXT_PUBLIC_HR_DEMO_MODE` como `process.env` completo. Next no
lo incrusta así en el cliente, de modo que el flag valía `false` en el
navegador y se montaban las páginas del prototipo que llamaban a `/api/hr`
(«No fue posible cargar…»). Ahora `hrDemoMode.js` lee la expresión literal.
Las tres rutas montan siempre `Current*Page`, y se eliminaron las páginas,
hooks y servicios del prototipo de esas secciones.

En habilitaciones y carnets:
- totales por vigencia calculados por el servidor (`.../summary`); cada
  tarjeta filtra la lista;
- búsqueda y filtros por equipo o tipo de documento y por vigencia, evaluada en
  la fecha local del navegador; «por vencer» significa 30 días o menos;
- un panel de **historial** con todos los ciclos y quién registró cada uno,
  según la auditoría de escritura (los ciclos sembrados aparecen como «Carga
  inicial»).

Registrar y renovar solo aparecen con `human_resources.*.manage`. En horarios,
Gestión Humana consulta los turnos y alertas, y decide sobre la disponibilidad
(aprobar, rechazar o **cancelar con motivo** una solicitud pendiente) con
`human_resources.availability.decide`. Fuentes:
[habilitaciones](../../frontend/private-web/src/features/human-resources/certifications/CurrentQualificationsPage.jsx),
[carnets](../../frontend/private-web/src/features/human-resources/permits/CurrentPermitsPage.jsx),
[componentes compartidos](../../frontend/private-web/src/features/human-resources/documents/DocumentHistoryDrawer.jsx)
y [persistencia](../../database/DevelopmentDB/Elevant.Persistence/Identity/EfHumanResourcesQualificationReadStore.cs).

*Posterior al commit verificado de esta nota
([ADR-0045](../../docs/adr/0045-configurable-permit-types-and-stand-required-permits.md), rama
`feat/rh-configuracion-carnets`, sin desplegar):* **Gestión Humana › Configuración**
(`human_resources.settings`) tiene dos pestañas.
- «Carnets y permisos» muestra los dos tipos del sistema, que no se editan, y los tipos que Gestión Humana agrega.
- «Equipos de habilitación» administra el catálogo de equipos de las habilitaciones. El puente de abordaje no cambia
  su código ni se desactiva.

En las dos pestañas hay una tabla y un formulario lateral para crear, editar y desactivar. Cada guardado lleva su
Idempotency-Key y la versión, y los errores se explican por código.

La entrada también aparece con `NEXT_PUBLIC_HR_DEMO_MODE=dashboard-read-only`, el modo de la build de Development.
Hasta el 20-nov la lista de módulos de ese modo la omitía, y el VPS no la mostraba aunque la cuenta tuviera el permiso.

El formulario de carnets ofrece los tipos del sistema y los personalizados activos. La lista y el reporte de
vencimientos nombran los tipos personalizados con el catálogo. Sin acceso al catálogo, se quedan con los nombres del
sistema.

En OCC › Datos maestros, el panel «Carnets exigidos por posición» fija los carnets de una posición o los aplica a
varias a la vez. El detalle de la posición en los mapas dice «Exige: …». Cobertura y Planificación explican al agente
no elegible con «Le falta: {carnet}».

Fuentes: [Configuración](../../frontend/private-web/src/features/human-resources/settings/HumanResourcesSettingsPage.jsx)
y [carnets por posición](../../frontend/private-web/src/features/master-data/StandRequiredPermitsPanel.jsx).

En el worktree local posterior a esta fotografía, el dashboard consulta los
perfiles de rampa autorizados de la API para contar agentes activos y perfiles
sin cuenta vinculada. Ya no presenta como hechos las cifras fijas del prototipo
para turnos, habilitaciones o cobertura. El modo restringido solo expone
dashboard, perfiles, habilitaciones, permisos y turnos conectados a la API; mantiene ocultas las rutas
profundas aún no integradas. Recibir una señal de cambio, recuperar
foco/conexión o cumplir 25 segundos provoca una nueva lectura. Esto no acredita
un despliegue al VPS. Las escrituras de habilitaciones y permisos se
describen más abajo y aún requieren validación de navegador y dispositivo. Fuentes:
[servicio](../../frontend/private-web/src/services/humanResourcesDashboardService.js),
[vista](../../frontend/private-web/src/features/human-resources/dashboard/DashboardPage.jsx)
y [perfiles autorizados](../../backend/Elevant.Api/Controllers/RampProfilesController.cs).

La lista activa de perfiles de rampa revalida el alcance autorizado mediante
señales durables, foco, reconexión y sondeo de 25 segundos. Si falla la lectura,
retira perfiles y formulario de edición anteriores sin exponer el error interno;
un guardado fallido conserva el formulario sin exponer trazas; las respuestas
tardías no pueden sobrescribir una consulta más reciente. Es un
cambio local de esta rama, no una prueba de despliegue remoto ni de los módulos
profundos de Gestión Humana. Guardar un perfil invalida la planificación OCC de
la unión de sus estaciones anteriores y solicitadas en el mismo commit SQL,
incluso si se desactiva y pierde todos los scopes efectivos. El aviso solo
incluye el UUID de estación, no la identidad del agente. Fuentes:
[panel de perfiles](../../frontend/private-web/src/features/human-resources/users/RampProfilesPanel.jsx)
y [persistencia](../../database/DevelopmentDB/Elevant.Persistence/Identity/EfRampProfileStore.cs).

En esta rama local, el perfil admite terminales pertenecientes a sus
estaciones y un supervisor activo sin ciclos de supervisión mediante campos
aditivos de la API. La respuesta diferencia el estado de la cuenta IAM; este
no prueba por sí solo que la cuenta tenga acceso móvil efectivo. Una
edición del administrador de Operaciones sólo concede estaciones que él mismo tiene;
las altas nuevas pasan por la validación de Gestión Humana. El panel no afirma que haya enviado una invitación. La
ruta conservada es [el controlador de perfiles](../../backend/Elevant.Api/Controllers/RampProfilesController.cs)
y la selección se comprueba en [su prueba de interfaz](../../frontend/private-web/src/features/human-resources/users/RampProfilesPanel.test.jsx).

La API de esta rama agrega una lectura paginada de los ciclos actuales de
habilitación de rampa para Gestión Humana y Superadministración internas. La
ruta restringida consulta esa API en páginas de 20, calcula vigencia por
fechas y retira datos antiguos ante error o revocación. Puede registrar el
primer ciclo y renovar: obtiene agentes y equipos activos, consulta el par
exacto antes de guardar, envía el identificador del ciclo observado como
precondición y conserva el UUID de intención para un reintento incierto. Un
conflicto obliga a releer el ciclo. La API conserva historial, auditoría y
señal durable `hr_qualifications` y una invalidación OCC por estación en la
transacción. `GET .../qualifications/{id}/history` expone la línea de ciclos.
No hay archivos adjuntos ni promociones al VPS demostradas para esta rama. Fuentes: [ruta de habilitaciones](../../frontend/private-web/src/features/human-resources/certifications/CurrentQualificationsPage.jsx), [servicio](../../frontend/private-web/src/services/humanResourcesQualificationsReadService.js), [controlador](../../backend/Elevant.Api/Controllers/HumanResourcesQualificationsController.cs) y [README del backend](../../backend/README.md).

La API también ofrece ciclos actuales de carnet aeroportuario y licencia de
rampa, paginados y reservados a Gestión Humana o Superadministración internas.
La lectura admite filtros independientes por agente, tipo de documento,
búsqueda y vigencia. Con agente y tipo a la vez, devuelve el ciclo exacto sin
recorrer páginas globales. La API ya ofrece
`PUT /api/v1/human-resources/permits/{id}` para registrar el primer ciclo o
renovarlo con UUID de intención estable y `expectedCurrentId`. Conserva el
historial, audita y emite `hr_permits` y `occ_planning` de forma durable; el feed vuelve a
comprobar rol y membresía al leer esa pista.
La ruta restringida calcula vigencia a partir de fechas, revalida al volver a
foco/conexión y cada 25 segundos, y ya ofrece captura del primer ciclo y
renovación después de consultar el par exacto. Reutiliza el UUID ante una
respuesta incierta y relee el ciclo tras 409; no permite archivos. El documento
puede estar vencido aunque su ciclo siga marcado como
actual. La API conserva los ciclos anteriores y `GET .../permits/{id}/history`
los muestra en el panel de historial. Fuentes:
[vista](../../frontend/private-web/src/features/human-resources/permits/CurrentPermitsPage.jsx),
[formulario](../../frontend/private-web/src/features/human-resources/permits/PermitRecordForm.jsx),
[controlador](../../backend/Elevant.Api/Controllers/HumanResourcesPermitsController.cs)
y [persistencia](../../database/DevelopmentDB/Elevant.Persistence/Identity/EfHumanResourcesPermitWriteStore.cs).

La ruta restringida de horarios lee turnos reales por semana local, ventana
de 15 días o mes calendario, siempre en páginas de 20. No presenta una página
como total del período. Muestra agente, estación, terminal, posición y horas registradas, sin
inferir disponibilidad. Gestión Humana ya no ofrece
«Nuevo turno»: OCC es el único rol autorizado para registrar turnos, y el
catálogo ya no ofrece `human_resources.schedules.manage`. El
`PUT /api/v1/human-resources/shifts/{id}` sigue disponible de forma transitoria
para OCC, con UUID estable, jornada máxima de 16 horas, scopes de agente
vigentes en estación y terminal, auditoría y señales `hr_shifts` y
`occ_planning`. La vista GH revalida por pista durable, foco, reconexión y
sondeo de 25 segundos, y oculta datos anteriores si falla la lectura. El
calendario OCC y los patrones de turnos aún no están implementados. El código
del repositorio por sí solo no acredita promoción al VPS.
Las solicitudes de disponibilidad permanecen en la semana que contiene la
fecha seleccionada incluso cuando la lectura de turnos cubre 15 días o un mes;
la interfaz indica esa diferencia de alcance.
Las ausencias y restricciones aprobadas ya bloquean la elegibilidad OCC
para la fecha local consultada o el día de inicio de un turno nocturno. Las
solicitudes pendientes y de cambio de turno no son una ausencia. La API ya
permite a Gestión Humana y Superadministración registrar solicitudes pendientes
y aprobarlas o rechazarlas con auditoría y señal durable `hr_absences`. Una
ausencia aprobada no puede chocar con una operación aún asignada, incluso si
un turno nocturno cubre una operación del día siguiente. El feed
revalida el rol antes de entregar la pista. La ruta activa de turnos ahora
muestra solicitudes persistidas por ventana y página, registra una intención
`Pending` con UUID estable y permite aprobar o rechazar con relectura ante
409. El resultado incierto conserva la intención incluso durante una
revalidación; foco, reconexión, pista durable y sondeo de 25 segundos
revalidan sin conservar filas tras una denegación. La aprobación de `DayOff`
o `Restriction` emite además `occ_planning` para las estaciones vigentes del
agente, en la misma transacción. Solo cuentas OCC activas con membresía interna
y alcance de estación reciben la pista; el feed revalida rol y estación al
leerla. El payload contiene la estación, nunca el UUID ni el motivo de la
solicitud laboral. Planificación OCC invalida snapshot y opciones de asignación
ante esa pista, foco, reconexión o sondeo visible de 25 segundos. Una pista
perdida no reemplaza la comprobación final de elegibilidad y ETag en la API.
La misma pista de estación se confirma al registrar o renovar un carnet o una
habilitación, y al programar un turno desde OCC; ninguna pista
incluye datos personales del agente.
Fuentes:
[vista](../../frontend/private-web/src/features/human-resources/schedules/CurrentShiftsPage.jsx),
[controlador](../../backend/Elevant.Api/Controllers/HumanResourcesShiftsController.cs)
y [persistencia](../../database/DevelopmentDB/Elevant.Persistence/Identity/EfHumanResourcesShiftWriteStore.cs).
[Solicitudes de disponibilidad](../../backend/Elevant.Api/Controllers/HumanResourcesAvailabilityRequestsController.cs)
usan [persistencia transaccional](../../database/DevelopmentDB/Elevant.Persistence/Identity/EfHumanResourcesAvailabilityWriteStore.cs).
Su [panel activo](../../frontend/private-web/src/features/human-resources/schedules/AvailabilityRequestsPanel.jsx)
usa el [cliente versionado](../../frontend/private-web/src/services/humanResourcesAvailabilityService.js).

En este worktree posterior a la fotografía verificada de la nota, la ruta
restringida de **Reportes de personal** consulta cuatro informes de API por
estación: vigencias, movimientos de cuenta atribuibles por auditoría,
distribución de turnos y cobertura de habilitaciones. Una página de hasta 20
filas no se presenta como total global. Vigencias filtra habilitaciones o
permisos y vigencia evaluada por fecha local de la estación; el mismo filtro
se usa en la descarga. PDF y XLSX los genera la API a partir
de un snapshot completo limitado a 5 000 filas; cada exportación vuelve a
comprobar el rol G.H. y la concesión de estación y deja auditoría sin filas
privadas. Los movimientos sin estación verificable no se atribuyen
retroactivamente; los comandos de gobierno nuevos etiquetan altas, bajas y
cambios de estado de cuentas de rampa con las estaciones verificadas al
ejecutarlos. La vigencia de esos alcances para atribuir auditoría usa la fecha
UTC del evento, coherente con la fecha UTC de alta del perfil; los intervalos
de los informes siguen usando la fecha local de la estación. La vista retira
la información anterior si se pierde acceso,
y relee el reporte generado por señal durable, foco y reconexión (desde el PR D ya no sondea cada 25 segundos:
el reporte es lo que se generó, con su «Generado el …»; ver [Pantallas comunes de reportes](#pantallas-comunes-de-reportes-pr-d)).
No hay todavía evidencia de CI, navegador ni promoción de estos reportes al
VPS. Desde la fase 3 del ciclo, los archivos y la tabla hablan español y
muestran las horas locales, y el rechazo de un conjunto mayor lleva su código
(`report_too_large`): ver [La operación (fase 3)](#la-operación-fase-3). Fuentes locales: [API](../../backend/Elevant.Api/Controllers/HumanResourcesReportsController.cs),
[consulta EF](../../database/DevelopmentDB/Elevant.Persistence/Identity/EfHumanResourcesReportStore.cs),
[cliente compartido](../../packages/api-client/src/client.ts),
[vista](../../frontend/private-web/src/features/human-resources/reports/CurrentReportsPage.jsx)
y [servicio de sesión](../../frontend/private-web/src/services/humanResourcesVerifiedReportsService.js).

*Posterior al commit verificado (CN-61, 1 de diciembre de 2026; sin desplegar
en el VPS):* «Registrar empleado», «Editar expediente», «Trasladar» (cuando ya
hay departamento destino) y «Registrar expediente» muestran «¿No está el
puesto? Crear puesto» junto al selector de puesto, solo a cuentas con
`human_resources.positions.create`. El modal pequeño crea un puesto activo en
el departamento del formulario (fijo; en un agente de rampa, «Puesto de rampa»
queda marcado y fijo; al editar a un empleado de rampa empieza marcado, pero
se puede desmarcar) con el mismo comando de la pestaña Puestos. Mientras
guarda, el modal no se puede cancelar; al guardar se releen las opciones y el
puesto nuevo queda elegido solo si las opciones releídas lo ofrecen; lo ya
escrito en el formulario se conserva, sin enviarlo. La pestaña Puestos se abre por enlace
con `?tab=positions` (y «Expedientes pendientes» con `?tab=pending`) solo si
la cuenta tiene el permiso de esa pestaña; el menú no cambia y Puestos sigue
fuera de él (ADR-0047). Fuentes:
[formulario de puesto](../../frontend/private-web/src/features/employees/PositionFormModal.jsx),
[formularios](../../frontend/private-web/src/features/employees/EmployeeForms.jsx) y
[pestañas](../../frontend/private-web/src/features/employees/EmployeesPage.jsx).

*Desde el 16 de diciembre de 2026 (hallazgo 1 del 15 de diciembre; sin
desplegar en el VPS):* «Registrar empleado», «Editar expediente» y «Registrar
expediente» validan cada dato en su campo. El nombre y el apellido solo
admiten letras (con tildes y ñ), espacios, guiones y apóstrofos, empezando y
terminando con letra; la API aplica la misma regla. Mientras el número de
documento está incompleto o mal, debajo se listan sus requisitos (largo,
dígitos, dígito verificador) con lo que ya cumple. El número de empleado dice
su formato debajo. Un rechazo de la API que corresponde a un campo
(`first_name_invalid`, `last_name_invalid`, `identification_*`,
`employee_number_*`, `phone_invalid`, `email_*`, `hire_date_invalid`,
`position_invalid`, `department_invalid`, `stations_*`) aparece bajo ese campo,
que se marca y recibe el foco, y se borra al corregirlo; solo lo que no es de un
campo sigue en la franja de arriba. Antes la API respondía sin código para un
nombre, un departamento o unas estaciones inválidas; ahora cada uno trae el
suyo. El número de documento de un permiso solo admite letras, dígitos,
guiones, barras, puntos y espacios. Fuentes:
[formularios](../../frontend/private-web/src/features/employees/EmployeeForms.jsx),
[mensajes](../../frontend/private-web/src/services/humanResourcesEmployeesService.js) y
[validación en la API](../../database/DevelopmentDB/Elevant.Persistence/Identity/EfDepartmentGovernanceStore.Employees.cs).

### Contratos y Finanzas

> [!NOTE] Finanzas en la fase 4
> Posterior al commit verificado de esta nota: este bloque describe el código
> de la fase 4 del ciclo (`39a85a46`;
> [ADR-0035](../../docs/adr/0035-direct-invoicing-simulated-ecf.md),
> [ADR-0036](../../docs/adr/0036-simulated-card-payment.md) y
> [ADR-0040](../../docs/adr/0040-billing-cycle-invoicing-from-operations-card-collections-credit-notes-and-payables.md),
> que recoge las decisiones de la fase). Las reglas y los permisos están en
> [Finanzas](../03-dominio/finanzas-tarifas-cargos-y-cobros.md).

`/contratos` y `/finanzas` son shells protegidos que cambian módulos mediante
estado interno, no rutas independientes para cada pestaña, y solo muestran los
módulos que permite `GET governance/me/access`. Contratos presenta inicio,
contratos, borradores, solicitudes, servicios, servicios pactados y reportes.
El chat departamental heredado está diferido: ambos shells ocultan
«Comunicaciones» porque `/api/internal-chat/messages` no existe en la API
canónica ni persiste en SQL; esto no afecta el chat operativo OCC–agente.

El [menú de Finanzas](../../frontend/private-web/src/features/finance/shell/modules.js)
es Inicio · Facturación · Cuentas por pagar · Reportes · Configuración ·
Usuarios del departamento:

| Pantalla | Comportamiento |
| --- | --- |
| Inicio | Indicadores de la estación que calcula el servidor (`GET finance/home`); cada sección se muestra según el permiso de su módulo. |
| Facturación → Por facturar | Operaciones aprobadas por OCC todavía sin factura, de la más antigua a la más reciente, con atajos de semana (domingo a sábado) y de mes, «Toda la aerolínea del período», «Cargar más» y «Mostrando N de M»; cada operación explica en español todos sus motivos de bloqueo. Emite una factura e-CF simulada para una o varias operaciones de la misma aerolínea y, si el total es 0, ofrece «Cerrar sin cargo» con motivo. |
| Facturación → Facturas | Páginas de 25 con una búsqueda por e-NCF, número o aerolínea; saldo, estado (también «Anulada») y PDF, y las pestañas «Cobros» y «Estados de cuenta» según los permisos. El detalle muestra los pagos con tarjeta de la aerolínea (marca •••• últimos 4, autorización o motivo de rechazo), las notas de crédito `E34` o de débito `E33` con su PDF y el estado de los correos. Un cobro con tarjeta no ofrece revertir ni devolver: se corrige con una nota de crédito. |
| Facturación → Charters | Confirma o corrige con motivo el prepago y reabre la cotización. |
| Cuentas por pagar | Facturas de proveedores con corrección, anulación y reverso de pagos bajo segregación de funciones, y proveedores con retiro. «Gastos de empleados» y «Mis gastos» salieron de la versión 1 (ADR-0047); la API de gastos se conserva sin pantalla. |
| Reportes | Los seis reportes del servidor en la piel común de reportes (PR D): estación, aerolínea y moneda, «Cuentas por cobrar» y «Cuentas por pagar» a una fecha de corte, totales donde suman y «Descargar PDF» / «Descargar Excel»; sus PDF llevan el marco «Simulación — sin validez fiscal». |
| Configuración | Tarifarios de servicios y de cargos, paquetes, reglas de cierre, aprobación de contratos, tasas de cambio y unidades de cobro. |

Cada error se muestra por su `code` de Problem Details traducido al español
([mensajes](../../frontend/private-web/src/services/financeErrors.js)), y cada
comando reutiliza su clave solo después de una respuesta incierta
([claves](../../frontend/private-web/src/services/commandKeys.js)). Por
facturar, Cobros, Charters e Inicio usan el cliente compartido; la lista de
Facturas, los Reportes y Cuentas por pagar llaman directamente a las rutas
`/api/v1` de la misma API, sin los validadores del cliente. La campana avisa
`operation_ready_to_invoice`, que abre «Por facturar», `invoice_paid`, que abre
«Facturas», y `charter_cancelled`, que abre Charters
([avisos](../../frontend/private-web/src/features/notifications/departmentNotifications.js)).
Fuentes: [Por facturar](../../frontend/private-web/src/features/finance/invoicing/ToInvoicePage.jsx),
[Facturas](../../frontend/private-web/src/features/finance/invoices/InvoicesPage.jsx),
[Cobros](../../frontend/private-web/src/features/finance/treasury/TreasuryPage.jsx) y
[adaptador de facturación](../../frontend/private-web/src/services/invoicingService.js).
Lo que Finanzas tenía antes está en la
[historia de Finanzas](#historia-finanzas-antes-de-la-fase-4-retirado-del-producto).

En esta rama, **Contratos**, **Servicios pactados** y **Reportes contractuales** comparten `GET /api/v1/contracts/agreements`, que lee versiones aprobadas y reemplazadas, estaciones y tarifas desde SQL con permiso comercial interno. La tabla diferencia los precios históricos y muestra cuatro decimales; desde el PR D, **Reportes contractuales** ya no cuenta la página consultada: ver [Pantallas comunes de reportes](#pantallas-comunes-de-reportes-pr-d). Ya no se montan sus adaptadores `/api/contracts/*` ni botones de alta, edición y exportación auditada ficticia. La consulta no sustituye el flujo de borradores ni crea contratos; falta validación de navegador y promoción remota.

*Posterior al commit verificado (1 de diciembre de 2026; sin desplegar en el
VPS):*

- **CN-60:** al emitir una nota de crédito o de débito desde el detalle de la
  factura, cada línea lleva el nombre de la línea de la factura con el mismo
  número: «Línea 1 · Limpieza de interior · PUJ-20261130-002 · importe», y las
  líneas de paquete, exceso o mínimo dicen su tipo («Paquete», «Exceso»,
  «Mínimo»). Una línea sin pareja en la factura sigue diciendo «Línea N»
  ([notas](../../frontend/private-web/src/features/finance/treasury/AdjustmentNotesPanel.jsx)).
- **CN-42:** un borrador sin paquetes elegibles explica si Finanzas no tiene
  paquetes publicados en esa moneda o si ninguno cubre la vigencia del
  contrato, y que Finanzas los crea y publica en Configuración › Paquetes;
  luego se pulsa «Actualizar paquetes»
  ([paquetes del borrador](../../frontend/private-web/src/features/contracts/drafts/ContractPackagesPanel.jsx)).
- **CN-55:** una solicitud de una aerolínea que todavía tiene cuentas activas
  en el portal (`airline_has_portal_account`) explica el camino: si su
  contrato anterior terminó, Superadministración desactiva esas cuentas
  (Usuarios › Clientes › Desactivar) y luego se aprueba la solicitud; si sigue
  vigente, se amplían los servicios con una enmienda o una renovación. La
  regla del servidor no cambia
  ([mensajes](../../frontend/private-web/src/services/commercialProblems.js),
  [solicitudes](../../frontend/private-web/src/features/contracts/requests/CommercialIntakePage.jsx)).

## Personal listo: turnos de Gestión Humana y «¿Puede operar?»

Gestión Humana programa la semana de cada agente de rampa desde «Horarios y
disponibilidad» con el permiso «Programar turnos»: una fila por agente, una celda
por día, las plantillas horarias de OCC y «Copiar semana anterior», que solo llena
días libres y futuros. Los turnos de hoy en adelante se pueden quitar; los pasados
quedan como historial. OCC conserva la creación del turno que necesite un vuelo.

«Agentes de rampa» muestra «¿Puede operar?»: por agente, cuenta de la tablet, rol,
membresía, estación compartida con la cuenta, terminal, carnet, licencia de rampa y
habilitaciones, con lo que falta; los vencimientos en 30 días avisan sin bloquear.
Son las mismas reglas que OCC aplica al asignar. El menú ya no muestra contadores
fijos de ejemplo. Fuentes: [editor](../../frontend/private-web/src/features/human-resources/schedules/WeeklyShiftEditor.jsx),
[panel](../../frontend/private-web/src/features/human-resources/users/RampReadinessPanel.jsx) y
[ADR-0026](../../docs/adr/0026-ramp-staff-readiness-and-hr-shifts.md).
La fase 2 del ciclo cambió quitar turnos, copiar la semana y las ausencias: ver
[Pre-operación (fase 2)](#pre-operación-fase-2). La fase 3 sumó «Ajustar
horario»: ver [La operación (fase 3)](#la-operación-fase-3).

*Posterior al commit verificado (hallazgo N37, 20 de noviembre de 2026):*
«¿Puede operar?» se dibuja dentro de la página «Agentes de rampa», después de
su encabezado («Gestión Humana / Personal» y «Agentes de rampa») y antes de
«Personal registrado», en la misma columna centrada que el resto de la página.
Antes salía encima del encabezado y a todo el ancho del contenido. La página lo
recibe por la prop `lead` de
[RampProfilesPanel](../../frontend/private-web/src/features/human-resources/users/RampProfilesPanel.jsx),
que le pasa [HRModulePage](../../frontend/private-web/src/features/human-resources/HRModulePage.jsx).

## OCC listo: contratos listos, posiciones ubicadas y mapa en Planificación

Admin OCC suma «Contratos listos»: por fecha, las aerolíneas con contrato activo y
firmado cuya versión aprobada cubre esa fecha en PUJ, con código, versión, vigencia,
renovación, servicios (sin precios) y vuelos planificados ese día. Es la misma regla
que usan Planificación, los vuelos manuales y la asignación de agentes. Desde la
fase 2 esa versión debe estar firmada por ambas partes: ver
[Pre-operación (fase 2)](#pre-operación-fase-2). Desde el 16 de diciembre de 2026
la lista va del contrato listo más reciente al más antiguo: manda el momento de la
última de las dos firmas de la versión que rige; una versión heredada sin firmas usa
el día en que el contrato quedó activo, y el nombre de la aerolínea desempata
([lectura](../../database/DevelopmentDB/Elevant.Persistence/Operations/EfOccReadyContractsStore.cs)).

En el Mapa de posiciones, OCC ubica cada posición con «Ubicar en el mapa» y un clic
en el punto real, o la quita. Las coordenadas guardadas en `ref.stands` reemplazan a
la referencia interna; las demás siguen marcadas como referencia sin verificar.
Planificación tiene la vista «Mapa» (MapLibre) con las posiciones, los vuelos del día y
los vuelos sin posición; un clic abre el vuelo en el panel de asignación. Fuentes:
[contratos listos](../../frontend/private-web/src/features/ready-contracts/ReadyContractsRoute.jsx),
[mapa de Planificación](../../frontend/private-web/src/features/planning/components/PlanningMap.jsx) y
[ADR-0027](../../docs/adr/0027-occ-ready-contracts-and-stand-locations.md).

*En la rama `fix/occ-asignacion-y-revision` (1 de diciembre de 2026, sin desplegar ni probar en el VPS; CN-62 y CN-63).* El panel de asignación lista solo los agentes elegibles, con un resumen que cuenta a cada no elegible una vez bajo su motivo principal y una sección plegada «No elegibles (N)» con todos los motivos y la acción para cada uno. Un `409 agent_not_eligible` al asignar deja el cajón abierto, relee las opciones y explica los motivos. Detalle en [Opciones OCC de turno por vuelo](occ-turnos-vuelo.md#panel-de-asignación-solo-agentes-elegibles-cn-62-y-cn-63-1-de-diciembre-de-2026).

## Importar vuelos del proveedor en Planificación

«Importar vuelos» de Planificación abre los vuelos que AeroDataBox informó para las
aerolíneas con contrato en la fecha. Muestra:
- cada llegada con su salida sugerida (misma aerolínea y matrícula o la siguiente salida);
- las horas revisadas y reales, la terminal y la puerta;
- las unidades gastadas hoy y en el mes.

Con «Crear escalas», OCC importa la escala o descarta un tramo. «Actualizar ahora» pide una
lectura al servidor, que decide si se permite: como mucho cada 10 minutos, reutiliza una
lectura reciente y respeta el presupuesto. Abrir el diálogo nunca gasta unidades. Sin clave
configurada, el diálogo lo dice y no hay llamadas. Fuentes:
[diálogo](../../frontend/private-web/src/features/planning/components/ProviderFlightsDialog.jsx) y
[ADR-0028](../../docs/adr/0028-aerodatabox-flight-feed-with-unit-budget.md).
La fase 2 sumó las vistas «Charter sin contrato» y «Descartadas», el tipo de
avión, la posición y la restauración: ver
[Pre-operación (fase 2)](#pre-operación-fase-2). Desde la fase 3, importar un
vuelo que ya está planificado lo vincula a esa escala en lugar de duplicarla:
ver [La operación (fase 3)](#la-operación-fase-3).

*Hallazgo CN-28 (caja negra, 24 de noviembre de 2026; en PR, no desplegado):*
un vuelo real llegaba con «Sin tipo de avión» y «Sin posición» aunque el
proveedor decía «Boeing 737», terminal B. Ahora el servidor preselecciona, para
cada propuesta abierta, el tipo y la posición, y el diálogo dice de dónde salen
mientras el campo muestra la sugerencia. OCC siempre puede cambiar ambos y nada
se importa solo.

- Tipo de avión, en este orden:
  1. «en vuelo · B738 · matrícula»: el avión del tráfico en vivo que es ese
     vuelo (indicativo OACI de la aerolínea y número, por ejemplo `CMP893` para
     `CM893`, o la matrícula) emite un designador OACI que es exactamente el de
     un tipo activo. Se lee la imagen aérea que el mapa ya guarda en memoria en
     el servidor: no se llama a la red ni cuenta como demanda del mapa. Sin una
     imagen viva o reciente (nadie mirando el mapa) no sugiere nada. La
     matrícula solo se muestra: la importación no la recibe.
  2. «sugerido»: el texto del proveedor nombra un tipo, como antes.
  3. «historial»: el texto es genérico («Boeing 737», «Airbus A320 family») y,
     entre los tipos de esa familia, la aerolínea operó uno en al menos el 60 %
     de sus vuelos en la estación en los últimos 90 días (mínimo 3 vuelos, sin
     contar los cancelados). Si no, nada.
- Posición:
  1. «puerta del aeropuerto»: la puerta anunciada es una posición de la
     estación por su código normalizado (ADR-0041), para vuelos reales y demo.
     Un número solo con la letra de la terminal se prueba primero con la letra
     («20» en la terminal B es B20) y después solo. Únicamente si está libre.
  2. «sugerida»: si no, una posición de la terminal anunciada (o de cualquiera,
     sin terminal) libre en la ventana del vuelo (de la llegada a la salida
     sugerida, o una hora), permitida por las reglas de posiciones combinadas y
     compatible con el tamaño del tipo sugerido. Primero la que tiene el mismo
     tamaño máximo que el avión y luego el orden natural; dos llegadas que se
     solapan nunca reciben la misma. La cobertura por agentes elegibles no se
     tenía en cuenta (desde el 17 de diciembre de 2026, ver abajo).

No hay llamadas nuevas a AeroDataBox. La respuesta suma campos opcionales que
solo aparecen con valor: `suggestedAircraftTypeSource` (`Live`,
`ProviderModel`, `History`), `suggestedRegistration`, `suggestedStandId` y
`suggestedStandSource` (`Gate`, `Free`). Fuentes:
[sugerencia de tipo](../../backend/Elevant.Application/Operations/AircraftModelMatcher.cs),
[sugerencia de posición](../../backend/Elevant.Application/Operations/ProposalStandSuggester.cs) y
[lectura del feed](../../database/DevelopmentDB/Elevant.Persistence/Integration/EfOccFlightFeedStore.cs).

*Posterior (12 de diciembre de 2026, rama
`fix/posicion-sugerida-y-aterrizaje-confirmado`, sin desplegar):* la posición
sugerida se calcula en un solo sitio para el formulario y para el mapa
([ventanas](../../backend/Elevant.Application/Operations/OpenArrivalStands.cs) y
[lectura](../../database/DevelopmentDB/Elevant.Persistence/Integration/OpenArrivalStandReads.cs)),
con un mismo lote. Cambia un poco lo que preselecciona el formulario: el lote
junta las vistas «Con contrato» y «Charter» y los días desde dos antes de hoy,
el tamaño del avión sale del modelo y del historial, no del avión en vivo, y
una llegada aterrizada sin salida retiene su posición más de una hora. Con
`GET occ/map/flights?suggestedStands=true` el mapa recibe esa posición
(`suggestedStandCode`) en cada propuesta abierta y la terminal anunciada
(`terminalCode`). Ver
[Vuelos sin importar en su posición sugerida y aterrizajes sin confirmar](#vuelos-sin-importar-en-su-posición-sugerida-y-aterrizajes-sin-confirmar-12-de-diciembre-de-2026).

*Posterior (17 de diciembre de 2026, rama `fix/demo-posicion-sugerida`, sin
desplegar):* el lote reparte las posiciones en tres pasadas, cada una en el
orden de las ventanas. Primero las llegadas demo toman la posición que OCC
eligió al dispararlas (su puerta), si está libre; después las llegadas reales
toman la puerta anunciada, si está libre; al final, las que siguen sin posición
reciben una libre de su terminal, y primero la que un agente cubre durante toda
la ventana del vuelo (una cobertura activa, no liberada, de esa posición), luego
la del mismo tamaño que el avión y luego el orden natural. Así una llegada real
anterior sin puerta, o una aterrizada que retiene su posición, ya no se queda con
la posición del vuelo demo, y este no cae en la primera libre de su terminal sin
agente. La cobertura es solo una pista: la importación y la asignación siguen
juzgando al agente completo. Una llegada posterior que reclama por su puerta una
posición en una ventana que se solapa puede mover la sugerencia libre de una
anterior. Sin cambios en la API ni en la base: `suggestedStandSource` sigue
siendo `Gate` o `Free`.

*Posterior al commit verificado (hallazgo N28, 19 de noviembre de 2026):* el
diálogo escribe sus horas en 24 horas y en la zona de la estación, como la
consola del OCC: «10:05 → 19:53 · aterrizó 19:58», nunca «7:53 p. m.»
([`formatClock`](../../frontend/private-web/src/features/occ-ui/occTime.js)).
Lo mismo hacen la lista de vuelos de la vista «Mapa» de Planificación y las
acciones de una posición en Mapa de posiciones. La cuenta atrás de las tiras de
vuelo y de «Pendientes de la jornada» cuenta la diferencia entre los minutos que
muestran los relojes, no el desfase exacto redondeado, y el disparo programa el
vuelo demo desde el minuto entero siguiente
([ADR-0041](../../docs/adr/0041-demo-flights-and-punta-cana-stands.md)): a las
19:50, su llegada de las 19:53 dice «en 3 min» en la consola y en el mapa, cuya
cuenta regresiva no cambió.

*Posterior al commit verificado (hallazgo N22, 19 de noviembre de 2026):* el
diálogo nombra el estado que informa el proveedor de cada llegada con las
palabras con que el Tablero de la consola nombra su fase, nunca con las del
proveedor: «Aterrizó · HIDM01», no «Arrived · HIDM01». Lo hace en «Con
contrato», «Charter sin contrato» y «Descartadas». La hora de pista manda
primero: con ella, la llegada dice «Aterrizó», diga lo que diga el proveedor. Si
no la hay, la palabra se lee como la lee el servidor para el mapa
([`MapFlightPhases`](../../backend/Elevant.Application/Operations/MapFlights/MapFlightPhases.cs),
decisión 7 de [ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md)),
sin distinguir mayúsculas ni espacios alrededor, y se agrupa como en el Tablero:
- Expected, Unknown, CheckIn, Boarding, GateClosed y Delayed dicen «Programado»;
- Departed y EnRoute, «En ruta»; Approaching, «En aproximación»;
- Arrived, «Aterrizó»: solo dice que tocó pista;
- Canceled, Cancelled y CanceledUncertain, «Cancelado»; Diverted, «Desviado»;
- cualquier otra palabra, «Sin estado».

Los matices del proveedor no se conservan: un retraso se ve en la hora revisada
([`providerArrivalStatusKey`](../../frontend/private-web/src/features/dashboard/noc/boardModel.js)).
El diálogo no tiene reloj, así que una llegada que el proveedor aún espera sigue
«Programado» después de su hora, cuando el mapa ya la da «En ruta».

*Posterior al commit verificado (12 y 13 de diciembre de 2026, rama
`fix/posicion-sugerida-y-aterrizaje-confirmado`, sin desplegar):* la hora de
pista ya no manda sola. El diálogo la juzga con la regla de la API
([`ProviderRunwayTimes`](../../backend/Elevant.Application/Integration/ProviderRunwayTimes.cs),
nota del 12 de diciembre de 2026 de
[ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md)): una hora de
pista pasada dice «Aterrizó» solo si la misma lectura del proveedor ya no espera
el vuelo, juzgada en el instante de esa lectura (un vuelo demo, ahora). Si no,
el estado sale de la palabra del proveedor, como arriba. La hora de pista del
renglón sigue la misma regla y reemplaza lo que dice el hallazgo N23 de abajo:
«aterrizó 11:21», en verde, solo cuando el aterrizaje ocurrió; «aterriza est.
11:21» mientras la hora está por delante; y «pista 11:21 sin confirmar» cuando
pasó sin que la lectura lo confirme, como en UA2122. En una salida dice
«despegó» y «despega est.».

*Posterior al commit verificado (hallazgo N23, 19 de noviembre de 2026):* la
hora de pista que informa el proveedor (`runwayAt`) ya no se rotula «real»,
porque no dice cuándo el avión llegó a su posición ni cuándo la dejó: en una
llegada dice «aterrizó» («10:05 → 19:53 · aterrizó 19:58») y en una salida,
«despegó».

## Chat con presencia y cierre de sesión confirmado

El PR #156 se fusionó y luego se revirtió su rediseño visual de Admin/OCC: el
marco vuelve a ser el riel `OccSidebar` con la barra `OccTopbar`, y las
pantallas OCC (Panorama, Planificación, Monitoreo, Mapa de posiciones,
Revisión, Reportes, Notificaciones, Usuarios y Mis gastos) conservan la
presentación anterior, incluidos sus mapas. Del #156 se mantienen:

- **Chat por operación con presencia:** el selector de estado propio y las
  personas de cada operación salen de `chat/presence` en la API
  (`OperationalPresenceController`); la web y Mobile Agent envían latidos y la
  API no infiere disponibilidad de una conversación abierta. Las conversaciones
  y los mensajes se paginan con `offset`. Fuentes:
  [chat](../../frontend/private-web/src/features/chat/CanonicalChatRoute.jsx) y
  [latido web](../../frontend/private-web/src/features/chat/useWebPresence.js).
- **Cierre de sesión confirmado:** pide confirmación, comprueba que la sesión
  se borró de ambos almacenes y luego revoca la cadena de refresco en el
  servidor (ADR-0021). Fuente:
  [authService](../../frontend/private-web/src/features/auth/authService.js).
- **Desarrollo con Webpack:** `npm run dev` usa `--webpack` para evitar un
  bloqueo de Turbopack en Windows; el build no cambia.

La presencia vive en memoria de un solo proceso de la API: se pierde al
reiniciar y no se comparte entre réplicas.

Posterior al commit verificado, desde el PR U6, la presencia se dibuja por su
forma y sin color, con su leyenda: ver
[Resto de pantallas del OCC (PR U6)](#resto-de-pantallas-del-occ-pr-u6).

## Ciclo comercial: Contratos, Finanzas y Superadministración (fase 1)

Posterior al commit verificado de esta nota: esta sección describe el código de
la fase 1 del ciclo (`8a79fe70`), que esa verificación no cubre.

La fase 1 del ciclo operativo ([ADR-0037](../../docs/adr/0037-commercial-cycle-requests-drafts-amendments-and-portal-accounts.md))
rehízo las pantallas comerciales sobre una convención común:

- **Errores.** [`problemMessages.js`](../../frontend/private-web/src/services/problemMessages.js)
  traduce el `code` de Problem Details por área y nunca muestra el `title` del
  servidor. Cada área publica su mapa: Solicitudes y Superadministración,
  Borradores, Finanzas y Servicios.
- **Claves.** [`commandKeys.js`](../../frontend/private-web/src/services/commandKeys.js)
  conserva la `Idempotency-Key` de una intención mientras se reintenta el mismo
  cuerpo tras un resultado incierto y la descarta tras cualquier `2xx` o `4xx`.
  Las pantallas envían la versión que muestran y releen ante un `409`.
- **Estados.** Las vistas tocadas separan cargando, vacío, error recuperable con
  reintento y falta de permiso; un error no se presenta como lista vacía.

| Pantalla | Comportamiento |
| --- | --- |
| Contratos → Solicitudes | Bandeja paginada con contadores, filtro por estado y búsqueda en el servidor. La revisión verifica la aerolínea (o vincula la propuesta a una ficha), registra la confirmación del representante, aprueba o rechaza, y cancela con motivo si la cuenta tiene el permiso. Avisa cuando la aerolínea ya es cliente y muestra documento, nacionalidad y distrito en español. Inicio toma sus indicadores de los contadores. |
| Contratos → Borradores | Muestra la lista de requisitos que devuelve el servidor y el estado de la cuenta del portal, y solo habilita «Enviar a Finanzas» cuando no falta ninguno. Edita servicios y estaciones, marca los servicios dados de baja o cubiertos por un paquete, responde a la aerolínea y descarta con motivo. *Posterior al commit verificado (hallazgo N34, 19 de noviembre de 2026):* la «Tarifa base» de Finanzas de cada tarifa y de cada cargo lleva la moneda que el borrador tiene guardada, también mientras se elige otra sin guardar, porque el servidor la calcula en esa moneda: «USD 130.00 · -20 %», «Por hora: USD 40.00», «15 %» o «Sin importe». Antes decía «Base 15», sin moneda. Cada cargo lleva su nombre primero y el código como texto secundario. |
| Contratos → Contratos | El detalle descarta un contrato que nunca se activó y crea una enmienda de un contrato activo o suspendido, con acceso directo a Borradores. |
| Contratos → Servicios | Separa ocultar del catálogo, dar de baja con motivo y reactivar; si un contrato impide la baja, ofrece ocultar. Las clausuras solo ofrecen republicar un servicio activo y explican cada código en español y en inglés. |
| Finanzas | La aprobación de contratos aprueba precios, explica lo que falta para la activación y avisa que la aerolínea no verá el motivo de una devolución. Paquetes descarta borradores y retira versiones publicadas con motivo. Tarifarios, cargos, unidades y tasas muestran errores por código y unidades en español. Una factura emitida muestra el estado de sus correos. *Posterior al commit verificado (hallazgo N34 y decisión D-N34, 19 de noviembre de 2026):* la aprobación de contratos y los tarifarios de servicios y de cargos nombran cada servicio y cada cargo primero; el código queda como texto secundario. En la aprobación, cada cargo muestra «Contrato» y «Tarifa base» con su moneda o su unidad, y el método una sola vez: «Por hora: USD 40.00», «USD 15.00», «25 %», «Excluido», «Se aplica la tarifa base» o «Sin importe» ([`formatChargeValue`](../../frontend/private-web/src/services/financeBookService.js)). Antes decía «DELAY · Por hora: tarifa base 40». Una versión de tarifa que la cuenta no puede editar (vigente, histórica o sin «Modificar») muestra como texto «Vigente desde» y, en la tarifa base, «Hasta» y «Nota», no como campos deshabilitados que parecían editables. |
| Superadministración | El aprovisionamiento invita por correo por defecto y ofrece vincular una cuenta del portal que ya existe. Clientes asigna una contraseña temporal que cierra una invitación pendiente. Aerolíneas bloquea la identidad de una aerolínea que ya opera. Configuración muestra la bandeja de correos con estado, motivo y referencia. |

Contratos recibe además notificaciones cuando la cuenta del portal queda lista
y cuando Finanzas devuelve o aprueba un borrador. Fuentes:
[Solicitudes](../../frontend/private-web/src/features/contracts/requests/CommercialIntakePage.jsx),
[Borradores](../../frontend/private-web/src/features/contracts/drafts/ManagedDraftsPage.jsx),
[ciclo de vida](../../frontend/private-web/src/features/contracts/agreements/ContractLifecyclePanel.jsx),
[Servicios](../../frontend/private-web/src/features/contracts/catalog/CommercialCatalogPage.jsx),
[Paquetes](../../frontend/private-web/src/features/finance/packages/PackagesPage.jsx),
[bandeja de correos](../../frontend/private-web/src/features/governance/EmailOutboxPanel.jsx) y
[adaptadores](../../frontend/private-web/src/services/README.md).

**Finanzas: estimación con paquetes e ITBIS por línea.** 1 de diciembre de
2026 (CN-34, en la rama `fix/paquetes-orden-y-estimacion`, todavía sin
desplegar en el VPS): en «Por facturar», el resumen fijo («subtotal · ITBIS
18 % · total») y la confirmación de la emisión toman el ITBIS de la suma del
`estimatedTax` de cada operación. Si una fila no lo trae, usan el 18 %
redondeado de su neto. Antes calculaban el 18 % del neto sumado. La
confirmación muestra «Neto estimado», «ITBIS estimado» y «Total estimado», y
conserva la nota «El importe final lo calcula la factura con paquetes, mínimos
y cargos.». El servidor estima ahora los paquetes como la factura, así que el
caso de Avianca da USD 380 + 68.40 en lugar de USD 568.76
([estimación](../../frontend/private-web/src/features/finance/invoicing/useToInvoiceData.js),
[pantalla](../../frontend/private-web/src/features/finance/invoicing/ToInvoicePage.jsx)).

## Pre-operación (fase 2)

Posterior al commit verificado de esta nota: esta sección describe el código de
la fase 2 del ciclo (`50e7778f`), que esa verificación no cubre.

La fase 2 del ciclo operativo
([ADR-0038](../../docs/adr/0038-preoperation-contract-lifecycle-permits-master-data-and-workforce-readiness.md))
sigue la misma convención de errores, claves y estados de la fase 1. Las fechas
se proponen y se limitan con `businessToday()`
([día hábil](../../frontend/private-web/src/services/businessDay.js)), nunca con
el día UTC del navegador.

| Pantalla | Comportamiento |
| --- | --- |
| Contratos → Contratos | El ciclo de vida termina con la fecha que permite el preaviso firmado o con una causa inmediata, cancela una terminación programada y avisa cuando hay una. El detalle ofrece «Retirar versión» para una versión aprobada que no firmaron ambas partes. La vigencia se envía con su clave, y los estados del contrato salen de un mapa compartido ([estados](../../frontend/private-web/src/features/contracts/contractStatus.js)). El listado todavía muestra «Aprobada» para una versión que espera las firmas. *Posterior al commit verificado (hallazgo N33, 19 de noviembre de 2026):* el detalle escribe una vigencia sin fin «Desde el 3 de noviembre de 2026, sin vencimiento», antes «al Sin vencimiento», y el código de la aerolínea sin el relleno de SQL: «(WN)», antes «(WN )». La lista dice «1 versión publicada» y «1 tarifa pactada», y su ayuda sigue el orden real: Finanzas, vigencia, firma de la aerolínea, contrafirma de AVIAM y permiso JAC verificado. Los campos de «Vigencia y renovación» ya no se salen de su columna (el selector «Renovación» lo hacía), y la renovación y los avisos dicen «1 mes» y «1 día». |
| Contratos → Permisos de aerolíneas | «Revocar verificación» con motivo, filtro «Revocados» y un aviso que se arma con los contratos que el servidor activó, reanudó o suspendió. *Posterior al commit verificado (hallazgo N33, 19 de noviembre de 2026):* un permiso sin verificar (enviado, rechazado o revocado) con fechas vigentes dice «Fechas vigentes» en tono neutro; «Vigente», en verde, queda para un permiso verificado. |
| Superadministración | «Estaciones» crea, renombra y desactiva estaciones, y cambia su zona horaria mientras no tienen historia ([panel](../../frontend/private-web/src/features/governance/StationsPanel.jsx)). «Clientes» designa representantes y firmantes de cada aerolínea. Las altas y ediciones de gobernanza envían una clave por intención y explican cada código. |
| OCC → Datos maestros | `/admin-occ/master-data`, con `operations.master_data.read`: terminales y posiciones de la estación, y los tipos de avión compartidos por todas, con alta, edición y desactivación ([pantalla](../../frontend/private-web/src/features/master-data/MasterDataRoute.jsx)). |
| OCC → Cobertura de posiciones | Explica `stand_in_use` cuando se intenta desactivar una posición en uso y enlaza a Datos maestros. El selector de mentor marca y deshabilita a quien tiene una ausencia aprobada o no tiene carnet vigente. |
| OCC → Tablets | `/admin-occ/devices`, con `operations.devices.read`: quién tiene cada tablet compartida, y los botones para liberarla o revocar una perdida ([pantalla](../../frontend/private-web/src/features/devices/DevicesRoute.jsx)). |
| OCC → Planificación | «Importar vuelos» tiene las vistas «Con contrato», «Charter sin contrato» y «Descartadas». Al importar se elige el tipo de avión (con el sugerido preseleccionado) y la posición, o se importa como charter; una propuesta descartada se restaura. El motivo de pausa del proveedor sale en español. «Nuevo vuelo» permite elegir el tipo de avión, que es opcional. El tablero marca «Agente no apto» con sus razones. |
| OCC → Mapa de posiciones | En vivo, el resumen y la leyenda cuentan también «Planificada» y «Sin ocupación verificada». |
| Gestión Humana → Horarios | El editor semanal envía la versión y una clave al quitar un turno, marca los días de ausencia y no ofrece «+» en ellos. «Copiar semana anterior» omite ausencias y agentes que ya salieron y cuenta cada causa. Las solicitudes aprobadas se cancelan o se acortan con motivo («Cancelar ausencia» y «Acortar ausencia»). Las alertas piden `includeReadiness` y explican la ausencia aprobada y el documento vencido. |
| Gestión Humana → Empleados y perfiles de rampa | La baja y el traslado envían una clave y explican qué se libera; un agente con una operación en curso o devuelta no se da de baja ni sale de la rampa (`agent_has_operation_in_progress`). |

La campana muestra los avisos nuevos con su título y destino: los del ciclo del
contrato para Contratos y los vencimientos de documentos para Gestión Humana.
En OCC, `agent_released` y `agent_document_not_current` abren Planificación;
desde el PR U2 no los muestra una campana, sino el cajón «Alertas y avisos» de
la barra de estado ([Marco del OCC](#marco-del-occ-pr-u2)). Fuentes:
[ciclo de vida](../../frontend/private-web/src/features/contracts/agreements/ContractLifecyclePanel.jsx),
[permisos](../../frontend/private-web/src/features/contracts/permits/AirlinePermitsPage.jsx),
[feed](../../frontend/private-web/src/features/planning/components/ProviderFlightsDialog.jsx),
[editor semanal](../../frontend/private-web/src/features/human-resources/schedules/WeeklyShiftEditor.jsx),
[ausencias](../../frontend/private-web/src/features/human-resources/schedules/AvailabilityRequestsPanel.jsx),
[avisos de departamento](../../frontend/private-web/src/features/notifications/departmentNotifications.js) y
[avisos de OCC](../../frontend/private-web/src/features/notifications/notificationKinds.js).

*Posterior al commit verificado (hallazgo N33 y decisión D-N33, 19 de noviembre
de 2026).* En Contratos, Finanzas y Gestión Humana el aviso emergente que trae
la campana sale abajo a la derecha: arriba tapaba la campana y el menú de
usuario del topbar. El [aviso](../../frontend/private-web/src/components/Toast.jsx)
admite `placement` (`top-right`, el de siempre, o `bottom-right`) y el
[centro de avisos](../../frontend/private-web/src/features/notifications/DepartmentNotificationCenter.jsx)
pide `bottom-right`. Los avisos del OCC no cambian de sitio.

## La operación (fase 3)

Posterior al commit verificado de esta nota: esta sección describe el código de
la fase 3 del ciclo (`f2d5c52c`) y las correcciones de la revisión de sus
bloques A, B y C (`34e90aad`) y D (`3b749a94`), que esa verificación no cubre.

La fase 3 del ciclo operativo
([ADR-0039](../../docs/adr/0039-operation-planning-coverage-offline-tablet-occ-review-and-reports.md))
sigue la convención de errores, claves y estados de las fases anteriores. Las
etiquetas de estados, servicios, checklist, incidencias, hitos y unidades salen
de un solo
[mapa](../../frontend/private-web/src/features/operations/operationLabels.js), y
las horas locales, de
[`businessDay.js`](../../frontend/private-web/src/services/businessDay.js).

| Pantalla | Comportamiento |
| --- | --- |
| OCC → Planificación | Sin fecha abre el día de hoy de la estación. El detalle de la escala ofrece «Editar vuelo», «Cancelar vuelo» y «Marcar desviado» con `operations.planning.update` y según las acciones que permite el servidor; las horas se escriben en la hora local de la estación. «Nuevo vuelo» y «Editar vuelo» explican el mismo vuelo planificado dos veces («Ese vuelo ya está planificado ese día.»), y «Nuevo vuelo» da de alta la aerolínea mínima de un charter. «Liberar agente» envía la asignación que OCC ve, y «Relevar agente» pasa una operación en curso o devuelta a otro agente elegible, con motivo. Tras el relevo vuelve a leer sus opciones y muestra al agente actual nuevo; «Asistencia compartida» incluye a los agentes relevados después del inicio, como «{nombre} (relevado)», para registrar su asistencia. Si el agente ya tiene turno ese día, «Ajustar turno del día» lo amplía hasta cubrir el vuelo. La elegibilidad explica «Ya tiene 3 operaciones simultáneas» y «necesita un mentor», y el detalle muestra las incidencias de la operación. Ya no ofrece «Crear Work Order» ni «Exportar». *Posterior al commit verificado (hallazgo N21, 19 de noviembre de 2026):* el manifiesto de «Asignar agente», aquí y en la consola, escribe el mínimo de cada servicio con su unidad en palabras, en singular solo para 1: «1 hora», «2 horas», «0.5 horas», «0 operaciones» y, en inglés, «2 operations» ([`billingUnitQuantity`](../../frontend/private-web/src/services/billingUnits.js)). Son las palabras decididas también para la tablet (D-S5). Ya no muestra el código de la unidad («1 hour»), y una unidad que la web no conoce se lee «2 × código». |
| OCC → Mapa de posiciones | Los comandos de cada vuelo esperan su versión («Consultando la versión del vuelo…»); si no se puede leer, el vuelo ofrece «Reintentar» o explica el permiso que falta, y la llegada, la asignación y la liberación viajan siempre con su `Idempotency-Key` e `If-Match`. Registra la llegada con la hora local y el tipo de avión: sin tocar la hora, un vuelo que aún no la tiene registra la del servidor al guardar, y cambiar una hora ya informada pide «Motivo del cambio de hora». «Corregir llegada» pide motivo y aparece con `operations.positions_map.assign` aunque la cuenta no tenga Planificación. Desde la primera entrega la llegada ya no se registra ni se corrige. |
| OCC → Revisión | La cola, el detalle y las incidencias se releen solos con `occ_review`. «Aprobar» solo se habilita con la Orden de Servicio firmada o corregida por OCC, y la etiqueta dice su estado. «Excluir de la facturación» y «Volver a facturar» piden motivo para un servicio en excepción con cantidad. Con `operations.review.reopen`, «Reabrir revisión» reabre una aprobación que no se facturó, y esa revisión ya no ofrece «Devolver». El panel «Incidencias de la operación» (`operations.incidents.*`) cambia estados con nota y reporta las de OCC en hora local, también mientras la operación sigue en rampa. Con la operación aprobada o cancelada solo ofrece resolver o cerrar, y un rechazo `operation_closed` explica que sus incidencias quedan como historia y relee la lista. Las marcas del walk-around ofrecen «Ver foto». |
| OCC → Reportes | Descarga el período completo o nada: hasta 25 000 filas en Excel y 5 000 en PDF. Un período mayor se explica con `report_too_large` y, desde el PDF, sugiere Excel. «Generado el …» se muestra en hora local. Desde el PR D la interfaz ya no ofrece CSV (la API lo conserva). |
| Gestión Humana → Horarios | «Ajustar horario» cambia con motivo las horas de un turno de hoy o de un día futuro; el servidor rechaza un horario que deje sin cubrir el trabajo del agente. |
| Gestión Humana → Reportes de personal | Clases, documentos y movimientos en español, fechas dd/mm/aaaa y la hora de cada movimiento y de la consulta en hora local. Un conjunto de más de 5 000 filas se rechaza con `report_too_large`, nunca se recorta. |
| Finanzas → Charters | «Reabrir cotización», con motivo, para un charter con el prepago confirmado. |
| Finanzas → Por facturar | Explica el servicio que OCC excluyó en la revisión y el que lleva un cargo que su contrato excluye. Un servicio en excepción facturable que no está listo bloquea su operación, y al emitir la e-CF el rechazo por esos dos motivos se explica en español. «Servicios aprobados», que también lo explicaba, se retiró en la fase 4. |

En OCC, `flight_cancelled_by_provider`, `flight_diverted_by_provider`,
`stand_change_unassigned` y `contract_not_in_force` abren Planificación. Antes
los mostraba la campana; desde el PR U2, posterior al commit verificado, el
botón de alertas de la barra de estado los cuenta como «Atención» y abre el
cajón «Alertas y avisos», donde cada uno ofrece «Recibido» y «Abrir»
([Marco del OCC](#marco-del-occ-pr-u2)). Finanzas recibe `charter_cancelled`,
que abre Charters. Donde la respuesta no trae la zona de la
estación (por ejemplo, «Generado» de los reportes o la consulta de los reportes
de personal), la web usa el calendario de `America/Santo_Domingo`, porque la
sesión no trae la zona de cada estación. Fuentes:
[diálogo de cambios de la escala](../../frontend/private-web/src/features/planning/components/TurnaroundChangeDialog.jsx),
[detalle de la escala](../../frontend/private-web/src/features/planning/components/PlanningDrawer.jsx),
[acciones del mapa](../../frontend/private-web/src/features/positions-map/components/PositionActions.jsx),
[revisión](../../frontend/private-web/src/features/review/CanonicalReviewRoute.jsx),
[reportes](../../frontend/private-web/src/features/reports/CanonicalReportsRoute.jsx) y
[charters](../../frontend/private-web/src/features/finance/charters/ChartersPage.jsx).

## Vuelo demo (OCC a nivel NOC, PR A1)

Posterior al commit verificado de esta nota: esta sección describe el código de
`cba00f73`, que esa verificación no cubre
([ADR-0041](../../docs/adr/0041-demo-flights-and-punta-cana-stands.md)).

| Pantalla | Comportamiento |
| --- | --- |
| Superadministración → Configuración | El panel «Vuelo demo», encima de «Correo del sistema», dice si el entorno lo permite. «Disparar vuelo demo» pide estación, aerolínea con contrato vigente hoy, origen, destino («El mismo aeropuerto» por defecto), tipo de avión, «Sin posición» o una posición libre, «Llega a la posición en (minutos)» (de 2 a 30, con atajos de 3, 5, 8 y 15) y «Tiempo en tierra (minutos)» (de 20 a 240, 60 por defecto). «Vuelos demo de hoy» muestra cada vuelo con su fase («En aproximación», «Aterrizó, rueda a la posición», «En posición», «Saliendo», «Despegó», «Terminado» o «Cancelado») y su cuenta regresiva, calculadas en el navegador con el reloj del servidor; si OCC ya lo importó, con qué código y en qué posición, y «Cancelar vuelo» antes de tocar pista o «Terminar demo» después, con su confirmación y su `Idempotency-Key`. Se relee cada 5 segundos mientras un avión se mueve y cada 20 si no, nunca con la pestaña oculta. Las opciones del formulario cambian con la hora (el aviso `crosses_local_midnight`, las aerolíneas con contrato vigente hoy y las posiciones libres): se releen con la lista cuando tienen 5 minutos, y al volver a la pestaña o a su ventana (al recuperar el foco) el panel relee las opciones y la lista enseguida. Cada código se explica en español; apagado, el panel dice que los vuelos demo solo funcionan en el entorno de desarrollo. *Posterior al commit verificado (hallazgo N30, 19 de noviembre de 2026):* un vuelo importado cuya operación sigue asignada, en curso o devuelta más de una hora después de que su avión dejó la posición lleva el punto de aviso y dice «Operación en curso, abierta tras la salida», como el pendiente del Panorama ([estado](../../frontend/private-web/src/features/governance/demoFlightStatus.js)). |
| OCC → Planificación → «Importar vuelos» | Los tramos de un vuelo demo llevan la etiqueta «Demo». El diálogo relee con `occ_planning` sin perder lo elegido; la posición cuyo código normalizado coincide con la puerta de la llegada demo viene preseleccionada («Posición (puerta del aeropuerto)» desde CN-28, también para vuelos reales: `A01` es `A1`), y las posiciones van en orden natural (A1, A2, A10). *Desde el 17 de diciembre de 2026 (rama `fix/demo-posicion-sugerida`, sin desplegar):* la llegada demo reclama su posición antes que cualquier llegada real, aunque esta llegue antes y no traiga puerta, así que el diálogo preselecciona la posición elegida al disparar el vuelo. Un vuelo demo no necesita «Actualizar ahora». |
| OCC → Planificación, Mapa de posiciones y Panorama | La tarjeta del vuelo, el cajón de la posición y la fila del tablero muestran «Demo» cuando la API marca la escala con `isDemo`: la palabra sobre rayas a 45°, sin color ([etiqueta](../../frontend/private-web/src/features/occ-ui/DemoTag.jsx)). |

En ese corte no existían la tarjeta «Posiciones de Punta Cana» ni la posición
«Al azar», que llegan con el PR A2 (abajo); el avión demo en los mapas sigue
pendiente. Fuentes:
[panel](../../frontend/private-web/src/features/governance/DemoFlightsPanel.jsx),
[estado del vuelo](../../frontend/private-web/src/features/governance/demoFlightStatus.js),
[servicio](../../frontend/private-web/src/services/demoFlightsService.js),
[códigos de posición](../../frontend/private-web/src/services/standCodes.js) y
[diálogo de importación](../../frontend/private-web/src/features/planning/components/ProviderFlightsDialog.jsx).

*Posterior al commit verificado (CN-44, 1 de diciembre de 2026; sin desplegar
en el VPS):* el panel explica que el vuelo demo se opera, se revisa y se
factura como un vuelo real de esa aerolínea (llega a su portal y a «Por
facturar») y que Finanzas puede cerrarlo sin cargo.

## Posiciones de Punta Cana y posición al azar (OCC a nivel NOC, PR A2)

Posterior al commit verificado de esta nota: esta sección describe el código
del PR A2 (`d6461fa1` a `ff066d47`), que esa verificación no cubre
([ADR-0041](../../docs/adr/0041-demo-flights-and-punta-cana-stands.md)).

| Pantalla | Comportamiento |
| --- | --- |
| Superadministración → Configuración | Encima del formulario, la tarjeta «Posiciones de Punta Cana» cuenta las terminales y las posiciones del catálogo que tiene la estación y cuántas de sus posiciones están ubicadas en el mapa («Terminales: 3 de 3 · Posiciones: 41 de 41 · Ubicadas en el mapa: …»). «Cargar posiciones» crea, con su `Idempotency-Key`, lo que falte, sin coordenadas y sin tocar lo que ya existe; con todo cargado, la tarjeta lo dice y no muestra el botón. Nombra las posiciones fuera del plano (B01 y B02 en la semilla) y, si una carga no pudo crear alguna porque su terminal o la posición están desactivadas, cuáles faltan. El aviso de la carga dice si se cargó todo o cuántas posiciones se cargaron; si la carga no creó nada, no da aviso de éxito. En otra estación dice que solo Punta Cana tiene un plano de referencia. En «Disparar vuelo demo», «Posición» ofrece «Al azar» por defecto (el servidor elige entre las posiciones con un agente elegible a esa hora), «Sin posición» y todas las posiciones: las elegibles dicen quién las cubre y las demás van deshabilitadas con su motivo. Al cambiar el tipo de avión o los minutos, el panel relee las posiciones para esa escala. Si ninguna tiene un agente elegible, avisa con los motivos y ofrece «Disparar sin posición» y la indicación «Crear cobertura»: lo hace OCC en «Cobertura de posiciones», con una cuenta de OCC (por ejemplo, en otro navegador o en una ventana privada); no es un enlace porque esa pantalla no se abre con la cuenta de superadministración. Si la estación no tiene ningún tipo de fuselaje estrecho, el panel relee las posiciones para el tipo de fuselaje ancho que envía por defecto. Cada código se explica en español. *Posterior al commit verificado (hallazgo N24, 19 de noviembre de 2026):* «elegible» quiere decir que el turno del agente que cubre la posición dura toda la escala, hasta que el avión sale, y no solo que cubre la llegada. El panel lo dice así: «Al azar: el servidor elige entre las posiciones con un agente elegible durante toda la escala.», «Ninguna posición habilitada tiene un agente elegible durante toda la escala: …» y, tras un `409`, los mensajes de `stand_not_eligible` y `no_eligible_stand` ([panel](../../frontend/private-web/src/features/governance/DemoFlightsPanel.jsx), [mensajes](../../frontend/private-web/src/services/demoFlightsService.js)). Un tiempo en tierra más corto puede volver elegible una posición cuyo agente termina pronto su turno. |
| OCC → Mapa de posiciones y mapa de Planificación | Leen el tablero de posiciones, que da libre una posición en cuanto la tablet registra el `PUSHBACK` de su vuelo: ya no lo lista en la posición ni entre los vuelos sin posición. Planificación, los documentos y la tablet siguen nombrando la posición del vuelo, y «Liberar» sigue cerrando la asignación a mano. |

La B33, retirada por la enmienda AIP de 2026, lleva `retired: true` en el
conjunto de datos del mapa. El mapa de rampa del Panorama, el Mapa de
posiciones y el mapa de Planificación la omiten por esa marca, no por su
código: de la referencia dibujan las 41 posiciones que crea la carga. Los dos
últimos leen el tablero de posiciones y dibujan además las que OCC colocó,
también una B33, donde OCC la puso. Fuentes:
[panel](../../frontend/private-web/src/features/governance/DemoFlightsPanel.jsx),
[motivos de una posición](../../frontend/private-web/src/features/governance/demoStandReasons.js),
[servicio](../../frontend/private-web/src/services/demoFlightsService.js),
[datos del mapa](../../frontend/private-web/src/features/dashboard/positionsData.js),
[posiciones del tablero](../../frontend/private-web/src/features/dashboard/dashboardPositions.js) y
[mapeadores del mapa](../../frontend/private-web/src/features/positions-map/positionsMapMappers.js).

*Posterior al commit verificado (hallazgo N27, 19 de noviembre de 2026):* AVIAM
Web muestra un solo código por posición, el que dibuja el mapa. La semilla creó
`A01` y `A02` y la carga de Punta Cana las adoptó como las `A1` y `A2` del
catálogo, pero solo los mapas quitaban los ceros al mostrarlas: Cobertura, el
importador y Superadministración decían «A01». Ahora
[`standDisplayCode`](../../frontend/private-web/src/services/standCodes.js)
quita los ceros de relleno de un código de mayúsculas, un número y mayúsculas
(«A01» se ve «A1» y «BN06», «BN6») y deja cualquier otro tal cual
(«E2E-XXXX-1» conserva sus guiones). No es `normalizeStandCode`, que sigue
siendo la regla para comparar. La usan:
- las placas de posición del OCC (`OccPlate kind="stand"`): tablas, bandas,
  tiras y fichas;
- Cobertura de posiciones: los botones del formulario, las combinadas y el
  nombre del selector de tamaño;
- Planificación: las tarjetas, el cajón de la escala (también en «Asignar
  agente» de la consola), el filtro y la búsqueda de posición, y los selectores
  de «Nuevo vuelo» y «Editar vuelo»;
- «Importar vuelos»: la puerta de cada llegada y el selector de posición;
- Mapa de posiciones: «(ahora en A1)» al traer otro vuelo;
- Superadministración: el campo «Posición», «Vuelos demo de hoy» y las
  posiciones fuera del plano de la tarjeta «Posiciones de Punta Cana».

Los datos no cambian (D-N27): los comandos envían el id de la posición,
«Datos maestros» muestra el código tal como está guardado porque ahí se edita, y
la tablet y el PDF no cambian.

## Sistema visual NOC del OCC (PR U1)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR U1 «Fundaciones visuales» (`9a4360fa`, `91cc9675` y `aca575ff`), que esa
verificación no cubre. Las decisiones, los valores de los tokens y lo que
añadirán los PR siguientes están en
[ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md). U1 no cambia la
estructura de ninguna pantalla: los textos, roles, nombres accesibles y
`data-testid` del OCC son los mismos, salvo el botón de tema, que desaparece.

- **Solo oscuro, sin botón de tema** (revertido el 15 de noviembre de 2026:
  ver [Tema claro y oscuro del OCC](#tema-claro-y-oscuro-del-occ)). Bajo
  `/admin-occ` el tema era siempre oscuro desde el primer pintado.
  [`app/layout.jsx`](../../frontend/private-web/app/layout.jsx) pone en
  `<head>` un script con el nonce de la petición que añade la clase `dark` solo
  en rutas del OCC ([`occTheme.js`](../../frontend/private-web/src/features/shell/occTheme.js));
  la CSP no cambia. Dentro del OCC,
  [`ThemeProvider`](../../frontend/private-web/src/features/shell/useTheme.jsx)
  ignora el tema guardado, `toggleTheme` no hace nada y `elevant-theme` no se
  escribe. La [barra del OCC](../../frontend/private-web/src/features/admin-occ/shell/OccTopbar.jsx)
  y el panel de vista previa de desarrollo ya no tienen botón de tema, y el
  mapa de Planificación ya no se dibuja en claro. Los demás departamentos
  conservan el tema de la cuenta, que vuelve al salir del OCC.
- **Un solo juego de tokens.**
  [`occ.css`](../../frontend/private-web/src/styles/occ.css) define los
  valores `--occ-*` una sola vez sobre `[data-department='occ']`, sin bloque
  claro: pizarra neutra (fondo `#161E22`, paneles `#20282D`, riel `#0F161A`),
  texto `#E8EEF1`, cian `#6FD4F5` para lo elegido o accionable, ámbar `#FDC14F`
  para atención y rojo `#F5746D` para urgente; lo normal no lleva color.
  Manrope con peso 500, que antes solo se aplicaba al dashboard, cubre todo el
  OCC. Los seis nombres `--occ-ui-*` que el chat leía sin que nadie los
  definiera son ahora alias de los tokens: el chat vuelve a tener fondos y
  bordes. [`tailwind.config.js`](../../frontend/private-web/tailwind.config.js)
  suma `panel-raised`, `panel-float`, `faint`, `warn-soft` y `danger-soft`, y
  retira `signal`. No todos los tokens tienen clase: después de U1, U2 sumó
  las llaves `primary`, `primary-hover`, `on-primary` y `scrim`, y U6, `field`.
  `--occ-arriving-fill`, `--occ-on-accent`, `--occ-on-warn`, `--occ-on-danger`,
  `--occ-warn-fill` y `--occ-danger-fill` siguen existiendo solo como
  variables CSS hasta que un PR añada su llave, y una guarda falla si una clase
  de color `occ-*` nombra un color sin llave. Una clase `occ-*` nunca lleva
  modificador de opacidad: Tailwind no la genera.
- **Puente de estilos heredados.** La mayoría de las pantallas del OCC todavía
  usa clases heredadas (`bg-white`, `dark:bg-surface-dark-card`,
  `text-text-secondary-*`…). La hoja
  [`occ-legacy-bridge.css`](../../frontend/private-web/src/styles/occ-legacy-bridge.css),
  generada desde su [manifiesto](../../frontend/private-web/src/styles/occLegacyBridgeMap.js)
  por [`occLegacyBridge.js`](../../frontend/private-web/src/styles/occLegacyBridge.js),
  las repinta con los tokens oscuros, quita sombras y desenfoque y ajusta los
  radios, solo bajo `[data-department="occ"][data-occ-bridge]`.
  `AdminOccLayout` pone ese atributo con `rootAttributes` de
  [`ShellFrame`](../../frontend/private-web/src/features/shell/ShellFrame.jsx);
  quitarlo apaga el puente entero. Los estados normales quedan sin color: el
  ámbar solo pinta la atención, el rojo lo urgente y el cian lo elegido o
  accionable. La franja de estado que las tarjetas de Planificación y las filas
  de Monitoreo de vuelos y del mapa de posiciones pintan en línea pasa a junta,
  con la única regla `!important` del puente. Fuera del puente, `occ.css`
  repinta las tarjetas de
  las tablas apiladas (`table-stack`, que
  [`tokens.css`](../../frontend/private-web/src/styles/tokens.css) dibuja con
  `@apply`) y el foco y la selección del chat. Las
  [guardas](../../frontend/private-web/src/styles/occStyleGuard.test.js) fallan
  si la hoja se desvía del manifiesto, si un archivo montado bajo
  `/admin-occ` usa una clase de color heredada sin correspondencia o si una
  hoja global copia con `@apply` un color heredado que el OCC no repinta; hoy
  son 290 archivos, 106 de ellos con clases heredadas. Usuarios, Mis gastos y
  los componentes de `src/components` se quedan en el puente porque los
  comparten otros departamentos; fuera del OCC no cambian.
- **Vocabulario.**
  [`occPalette.js`](../../frontend/private-web/src/features/occ-ui/occPalette.js)
  da los mismos colores a quien no lee variables CSS (mapas, iconos dibujados
  en código), con una prueba de paridad contra `occ.css`.
  [`statusVocabulary.js`](../../frontend/private-web/src/features/occ-ui/statusVocabulary.js)
  fija los siete estados de posición (Libre, Planificada, Llegando, Ocupada,
  Por liberar, Inhabilitada y Sin verificar), las marcas «Demo», «est.», «No
  oficial» y «Sin actualizar desde las {hora}», las tres señales (Atención,
  Urgente y Aviso) y cuándo una visita está «En operación».
  [`occShortcuts.js`](../../frontend/private-web/src/features/occ-ui/occShortcuts.js)
  fija las ocho teclas de los mapas (`1` a `4`, `D`, `S`, `L` y `Esc`) y sus
  reglas. Ninguna pantalla los usa todavía.

Límites: hasta que monta el marco se ve el fondo azul marino de `body`
(`#0A1220`) y luego la pizarra del OCC; queda para la pantalla de arranque que
planifica el ADR. Desde el PR U4, posterior al commit verificado, esa pantalla
lo cubre solo en parte (ver
[Pantalla de arranque del OCC (PR U4)](#pantalla-de-arranque-del-occ-pr-u4)).
El texto menor de 12 px y los rótulos en mayúsculas de las pantallas heredadas
siguen hasta que cada una se migre. Las leyendas, el
resumen y los marcadores de Monitoreo de vuelos y del mapa de posiciones aún
pintan sus colores de estado en línea, y el tablero de escalas del dashboard
marca en cian los estados planificados; los rehacen el carril de mapas, U3 y
U5. Desde el PR U3, posterior al commit verificado, ese tablero ya no existe:
la pestaña «Escalas» de la consola no pinta los estados. El contraste se
comprobó por cálculo, con pruebas: el texto mide 12,8:1 sobre los paneles y el
mínimo, rojo sobre la losa, 4,6:1. Nada de esto acredita un despliegue ni una
revisión visual en el VPS.

## Peticiones y renders del OCC (CN-18/19)

Posterior al commit verificado de esta nota: describe el código de la rama
`perf/noc-renders-peticiones`, que esa verificación no cubre. Lo que cambia en
el feed (pistas agrupadas cada 10 segundos, pantallas sin observador propio,
minuto demo de veinte pistas y presupuesto de 40 también en ese minuto) está en
[Pistas agrupadas y pantallas con lecturas propias](../04-arquitectura/feed-de-cambios-operativos.md#pistas-agrupadas-y-pantallas-con-lecturas-propias-cn-1819).
En la web:

- **Una relectura, un render.** Una lectura de
  [`useOccResource`](../../frontend/private-web/src/features/admin-occ/live/useOccResource.js)
  que conserva sus datos ya no avisa a sus lectores al empezar: `refreshing`
  solo se informa con `reportRefreshing: true` (ninguna pantalla lo muestra
  hoy), y la consola se dibuja una vez por respuesta, no dos.
- **Contextos separados.** El marco publica los avisos en su propio contexto
  (`useOptionalOccShellNotices`): los avisos de la consola y las cifras del riel
  ya no se vuelven a dibujar cuando cambia la salud de una fuente.
- **Consola estable.** Los paneles y los hijos del mapa se conservan mientras
  no cambian sus datos; el tablero solo se rehace cuando cambia qué vuelos se
  dibujan en posición estimada; y las posiciones de la plataforma reciben las
  mismas aeronaves mientras ninguna entra o sale de la caja de su posición
  ([`standAircraft.js`](../../frontend/private-web/src/features/dashboard/noc/standAircraft.js)).
- **Estados.** Cada vista conserva sus estados de carga, éxito, vacío, error
  recuperable y sin autorización; «Reintentar» lee enseguida, o se une a la
  lectura en curso.

## Marco del OCC (PR U2)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR U2 «Marco del OCC» (`1afe6820`, `debecb1e`, `2d30d7fe` y `a7ef7a4f`), que esa
verificación no cubre. Las decisiones, el presupuesto de peticiones y lo que
queda aplazado están en la nota del 13 de noviembre de 2026 de
[ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md). U2 cambia solo el
marco: no reestructura ninguna pantalla, y cada una pasa al proveedor en el PR
que la rehace (U3, U5 y U6).

- **Un proveedor por pestaña.**
  [`OccShellProvider`](../../frontend/private-web/src/features/admin-occ/shell/OccShellProvider.jsx)
  abre el único observador de cambios del marco y lee una sola vez los avisos
  operativos para la barra, el riel, el cajón y los toasts. En el OCC,
  [`RoleLayout`](../../frontend/private-web/src/app/RoleLayout.jsx) apaga el
  observador propio del acceso del departamento, que el marco relee con
  `department_users` y `access_requests`, y `AppShell` ya no lee avisos ni
  pinta toasts. Las lecturas del marco pasan por
  [`useOccResource`](../../frontend/private-web/src/features/admin-occ/live/useOccResource.js):
  solo leen con su permiso, se repiten como mucho una vez cada 3 s, esperan con
  la pestaña oculta, tienen un sondeo de seguridad de 60 s y se detienen tras un
  401, 403 o 404 hasta que cambia el acceso. La
  [prueba de presupuesto](../../frontend/private-web/src/features/admin-occ/live/occRequestBudget.test.js)
  falla si el plan de peticiones de una pestaña pasa de 40 por minuto en reposo
  o de 70 durante un minuto de vuelo demo (desde CN-18/19, 40 también en un
  minuto demo más denso; ver
  [Peticiones y renders del OCC](#peticiones-y-renders-del-occ-cn-1819); desde el
  10 de diciembre de 2026, sin desplegar, 45 en reposo y 55 en el minuto demo: ver
  [Reproducción exacta del tráfico real](#reproducción-exacta-del-tráfico-real-10-de-diciembre-de-2026)), y exige que el
  [inventario](../../frontend/private-web/src/features/admin-occ/live/occRequestPlan.js)
  nombre cada observador que queda bajo `/admin-occ`, con el PR que lo mueve.
- **Barra de estado.** La
  [barra](../../frontend/private-web/src/features/admin-occ/shell/OccTopbar.jsx)
  mide 48 px en todas las pantallas del OCC. Muestra la placa «PUJ» (y «Punta
  Cana» desde 1280 px), el nombre del módulo, el enlace en vivo («En vivo»,
  «Reconectando», «Sin tiempo real» o «Sin conexión», cada uno con su forma y
  una frase que lo explica), las fuentes («Fuentes al día» o cuántas van con
  retraso, con su lista), las alertas, la hora local y la UTC del equipo, el
  idioma, «Leyenda» y la cuenta. Ya no muestra las claves `nav.master-data` ni
  `nav.devices`: dice «Datos maestros» y «Tablets». Por debajo de 1024 px, la
  leyenda y el idioma pasan al menú de la cuenta; por debajo de 640 px quedan el
  menú, la placa, los glifos del enlace y de las alertas (con su número), la
  hora local y la cuenta
  ([reglas de ancho](../../frontend/private-web/src/features/admin-occ/shell/status/statusBarLayout.js)).
  «Leyenda» lee los estados de posición, las señales y las marcas de
  [`statusVocabulary.js`](../../frontend/private-web/src/features/occ-ui/statusVocabulary.js).
  No hay botón de tema, modo muro ni búsqueda.
- **Alertas y avisos.** El
  [modelo de alertas](../../frontend/private-web/src/features/dashboard/noc/alertModel.js)
  da la prioridad: «Urgente», toda incidencia; «Atención», la desviación, el
  vuelo cancelado o desviado por el proveedor, el agente liberado, la operación
  sin agente elegible y el documento o el contrato no vigente; el resto,
  «Aviso». El botón de alertas cuenta las urgentes y las de atención sin recibir
  y abre el
  [cajón «Alertas y avisos»](../../frontend/private-web/src/features/admin-occ/shell/OccAlertsDrawer.jsx),
  con las alertas sin recibir primero, los avisos recientes y «Ver historial de
  avisos». Si la primera lectura de los avisos falla, el botón dice «Alertas:
  sin datos» con el triángulo ámbar; si falla una relectura, conserva el último
  número atenuado, con «, sin actualizar», y su descripción accesible da la
  hora de la última lectura buena. Por debajo de 1536 px, «: sin datos» y
  «, sin actualizar» quedan para los lectores de pantalla. En los dos casos el
  cajón ofrece «Reintentar».
  «Recibido» es el recibo de lectura por cuenta que ya existía
  (`PUT notifications/{id}/read`), así que el conteo es el mismo en todas las
  pantallas y después de recargar. Los
  [toasts](../../frontend/private-web/src/features/admin-occ/shell/occToastQueue.js)
  salen arriba a la derecha, bajo la barra: tres como mucho, 15 s los urgentes,
  10 s los de atención y 8 s los avisos. Con el cajón abierto no se dibujan: lo
  que llega se anuncia dentro del cajón (el urgente, como alerta), y al cerrarlo
  no reaparece. Solo parpadea el glifo de una alerta urgente sin recibir, y
  nunca con movimiento reducido.
- **Riel.** El
  [riel](../../frontend/private-web/src/features/admin-occ/shell/OccSidebar.jsx)
  agrupa los mismos 14 módulos en
  [En vivo, Planificar, Revisar y Estación](../../frontend/private-web/src/features/admin-occ/navigation.js),
  con las mismas rutas y permisos. Chat interno, Revisión y Notificaciones
  llevan una placa neutra con sus avisos sin leer. Con el riel plegado, cada
  módulo muestra su nombre al pasar el puntero o al recibir el foco. Ya no hay
  tarjeta de identidad: la estación está en la barra.
  [«Saltar al contenido»](../../frontend/private-web/src/features/admin-occ/shell/OccSkipLink.jsx)
  es el primer elemento enfocable del marco.
- **Primitivas y guardas.** U2 crea en `src/features/occ-ui` las primitivas que
  necesita el marco (glifo de señal, placa, muestra de estado, panel emergente,
  cajón, cola de alertas y pila de toasts), con sus textos en
  [`occUiMessages.js`](../../frontend/private-web/src/features/occ-ui/occUiMessages.js).
  [`ShellFrame`](../../frontend/private-web/src/features/shell/ShellFrame.jsx)
  acepta `mainVariant`: `'scroll'`, por defecto e igual que antes, o `'fill'`,
  que el OCC aún no usa.
  [`tailwind.config.js`](../../frontend/private-web/tailwind.config.js) suma las
  llaves `primary`, `primary-hover`, `on-primary` y `scrim`. Las carpetas
  `admin-occ/shell` y `admin-occ/live` entran en `MIGRATED_FOLDERS` del
  [manifiesto del puente](../../frontend/private-web/src/styles/occLegacyBridgeMap.js):
  allí no se admite ninguna clase de color heredada.

Límites: la lista de avisos trae los 100 más recientes, así que, si hay más,
los conteos son un mínimo. Un recibo no se anuncia por el feed. Lo que se marca
como leído o no leído en Notificaciones llega al marco enseguida, porque la
página le pide que relea los avisos, como mucho una vez cada 3 s. Lo que se
marca en otra pestaña llega con el siguiente aviso o, como mucho, a los 60 s.
Panorama, Monitoreo de vuelos, Mapa de posiciones, Planificación, Cobertura de
posiciones, Datos maestros, Tablets, Chat interno y Notificaciones conservan su
propio observador hasta U3, U5 o U6, y Usuarios y Mis gastos, el suyo (desde
U3, Panorama ya no: lee con el observador del marco). Quedan
aplazados el modo muro, la búsqueda, los atajos con su diálogo, el aviso de
desfase del reloj, la severidad de cada incidencia y el acuse compartido por
estación. Las pruebas cubren el marco en jsdom; nada de esto acredita un
despliegue ni una revisión visual en el VPS.

Desde el PR U6, posterior al commit verificado, Cobertura de posiciones, Datos
maestros, Tablets, Chat interno y Notificaciones ya se dibujan con las
primitivas del OCC, y U6 no cambió sus lecturas. Las cinco escuchan ya en el
observador del marco y no abren uno propio
([Resto de pantallas del OCC (PR U6)](#resto-de-pantallas-del-occ-pr-u6)).

## Pantalla de arranque del OCC (PR U4)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR U4 «Pantalla de arranque del OCC» (`4eda1303` y `bcfd6fd7`), que esa
verificación no cubre. Lo que espera, quién avisa y las diferencias con el plan
y el diseño están en la nota del 13 de noviembre de 2026 sobre U4 de
[ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md). U4 no reestructura
ninguna pantalla: Panorama solo gana el aviso de que ya muestra sus datos.

- **Qué se ve.** Sobre el fondo oscuro del OCC, el isotipo de ELEVANT y el logo
  «ELEVANT · OCC» al centro, con una entrada corta, y debajo una línea de
  progreso fina. Detrás, ocho rutas aéreas finas, de muy bajo contraste, se
  trazan en arco alrededor del logo y se desvanecen. No hay listas, cifras ni
  datos. Al salir, la pantalla se desvanece en menos de 400 ms y deja a la
  vista la consola, que ya cargó debajo. Con «reducir movimiento», las rutas y
  el logo quedan quietos y solo avanza la línea
  ([pantalla](../../frontend/private-web/src/features/admin-occ/boot/OccBootScreen.jsx)
  y [estilos](../../frontend/private-web/src/features/admin-occ/boot/OccBootScreen.module.css)).
- **Cuándo aparece.** Solo en la primera entrada al OCC de cada pestaña
  después de iniciar sesión, sea cual sea el módulo. Una
  [marca](../../frontend/private-web/src/features/admin-occ/boot/occBootSession.js)
  en `sessionStorage` (`elevant-occ-boot-seen`, con el id de la cuenta) evita
  que vuelva al cambiar de módulo o al recargar, y
  [`authService`](../../frontend/private-web/src/features/auth/authService.js)
  la borra al iniciar y al cerrar sesión y cuando la sesión vence o recibe un
  401 que no se renueva. Como la marca es de la pestaña, una pestaña nueva con
  la sesión recordada la muestra una vez más. No aparece en el HTML del
  servidor, en otros departamentos ni con una sesión de otro rol.
- **Qué espera y cómo cede.**
  [`RoleLayout`](../../frontend/private-web/src/app/RoleLayout.jsx) monta el
  [proveedor](../../frontend/private-web/src/features/admin-occ/boot/OccBootProvider.jsx)
  solo para el OCC, por encima de la comprobación de la sesión y de los
  permisos: «Comprobando sesión…» y «Cargando permisos…» siguen debajo, con su
  `role="status"`. El
  [orquestador](../../frontend/private-web/src/features/admin-occ/boot/occBootMachine.js)
  espera el acceso del departamento sin límite de tiempo y, después, el primer
  aviso de una pantalla lista (`useOccBoot().markReady`) o 6 s, lo que llegue
  antes. Si el acceso falla, cede al instante a su error. Hoy solo avisa
  Panorama, cuando la consola está en pantalla y llegaron sus primeros datos,
  los vuelos del mapa
  ([ruta](../../frontend/private-web/src/features/dashboard/noc/ConsoleRoute.jsx)):
  en los demás módulos la pantalla espera los 6 s. Desde que empieza a irse,
  deja pasar los clics.
- **Lectores de pantalla.** La pantalla está oculta para ellos y no añade un
  segundo `role="status"`. Un texto aparte, con `aria-live="polite"`, dice
  «Preparando el centro de operaciones…» y, al salir, «Listo.», en español o en
  inglés según el idioma guardado.
- **Pruebas.** Vitest cubre el orquestador, la marca, el proveedor, la
  pantalla, el montaje en `RoleLayout`, el aviso de Panorama y la limpieza de
  la marca. La carpeta `admin-occ/boot` entra en `MIGRATED_FOLDERS` del
  [manifiesto del puente](../../frontend/private-web/src/styles/occLegacyBridgeMap.js),
  y las [guardas](../../frontend/private-web/src/styles/occStyleGuard.test.js)
  exigen que su hoja pinte solo con los tokens del OCC. La suite visual suma
  una prueba en Chrome: ver
  [Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#suite-visual-de-los-mapas-del-occ).

Límites: la pantalla no precarga datos. La consola lee los suyos debajo, como
siempre, y si tarda más de 6 s se abre con su estado de carga. Posterior al
commit verificado, desde el PR M4 el motor de mapas también avisa
(`markReady('map')` en
[`OccMap.jsx`](../../frontend/private-web/src/features/maps/core/OccMap.jsx))
cuando su mapa queda listo o sin cartografía, así que las pantallas con mapa no
esperan los 6 s. La consola de U3 conserva el aviso de Panorama y no deja que
el de su propio mapa termine la espera: la pantalla da paso a una consola con
datos. La pantalla no
está en el HTML del servidor, así que el primer pintado sigue siendo
«Comprobando sesión…» sobre el azul marino de `body`, y en las entradas
siguientes no hay pantalla de arranque. Mientras espera, cubre la página y
recibe los clics. Nada de esto acredita un despliegue ni una revisión visual
en el VPS.

## Resto de pantallas del OCC (PR U6)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR U6 «Resto de pantallas del OCC» (`5eb212ac`, `fae769ea`, `1219657d`,
`87daab94` y `2be6c178`), que esa verificación no cubre. Las plantillas, lo que
queda en el puente y las diferencias con el diseño y con el plan están en la
nota del 14 de noviembre de 2026 sobre U6 de
[ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md). U6 cambia cómo se ven
y se recorren ocho pantallas del OCC; no cambia la API ni lo que leen o
escriben. Las ocho y las primitivas de `occ-ui` pintan solo con los tokens
`--occ-*`, así que se leen en los dos temas del OCC.

- **Dos plantillas.** Revisión, Cobertura de posiciones y Chat interno son una
  mesa de trabajo: una barra con el título y, desde 1280 px, la lista y el
  detalle lado a lado, cada uno con su propio desplazamiento. Notificaciones
  también, sin detalle. Datos maestros, Tablets, Contratos listos y Reportes
  son un registro: la barra, una tabla densa y, si los hay, sus diálogos. La
  [barra](../../frontend/private-web/src/features/occ-ui/OccToolbar.jsx) lleva
  el título de la página, sin subtítulo ni la insignia de la estación, que ya
  está en la barra de estado. Cada lectura muestra sus cinco estados, y sin
  permiso no ofrece «Reintentar».
- **Revisión**
  ([ruta](../../frontend/private-web/src/features/review/CanonicalReviewRoute.jsx)).
  La barra filtra «Todas» o «Por revisar», con su cuenta; debajo van las tres
  cifras y la cola «Entregas», una tabla con «Ver detalle» en cada fila. Si la
  API corta la cola en 100 entregas, una nota bajo la lista lo dice, también
  cuando el filtro no deja filas. Desde 1280 px el «Detalle de entrega» queda a
  la derecha, con la barra de decisión fija al pie; por debajo se apila bajo la
  cola. La decisión, la reapertura y los cambios de recargos se confirman en un
  [diálogo](../../frontend/private-web/src/features/occ-ui/OccDialog.jsx)
  dentro del detalle. «Cierre de la operación» muestra la tira completa de los
  hitos del Reporte de Vuelo, en la hora de la estación, con los datos que el
  detalle ya traía, y el exceso del paquete con el triángulo de atención
  ([cierre](../../frontend/private-web/src/features/review/components/OperationCloseSection.jsx)).
  Posterior también a U6 (hallazgo N2 de la corrida del VPS del 16 de
  noviembre, D-N2): encima de la tira sale un aviso de atención por cada cosa
  que no cuadra con un push-back registrado: falta el bloqueo, «En posición» o
  «Salida» no tienen ningún hito, o hay hitos con una hora posterior a la suya
  ([secuencia](../../frontend/private-web/src/features/occ-ui/milestonePhases.js),
  textos en español e inglés). Como el push-back cierra el tiempo en tierra y
  libera la posición, una línea pide revisar su hora antes de decidir. Es una
  lectura del cliente: la API no cambia.
- **Cobertura de posiciones**
  ([ruta](../../frontend/private-web/src/features/position-coverage/CoverageRoute.jsx)).
  La barra lleva la fecha y «Terminal y vista». El tablero «Posiciones de la
  terminal» es una tabla, «Coberturas del día» es una lista y el formulario
  «Asignar posiciones» queda a la derecha desde 1280 px. Cada tablero lleva su
  leyenda en la cabecera, con la forma y la palabra de sus marcas: «Atributos y
  estado» (atributo y «Desactivada») y «Tipo de cobertura» («Refuerzo»)
  ([leyenda](../../frontend/private-web/src/features/occ-ui/OccStatusLegend.jsx)).
  En «Configuración», los atributos de las posiciones son filas editables. Sus
  textos ganan inglés
  ([mensajes](../../frontend/private-web/src/features/position-coverage/coverageMessages.js)).
  Las posiciones van en orden natural de su código normalizado (A1, A2… A10,
  A11, AN1, B20, BN6… BN13): la tabla, los botones del formulario, las
  combinadas y las posiciones de cada cobertura
  ([orden](../../frontend/private-web/src/features/position-coverage/coverageOrder.js),
  con el comparador compartido de
  [`standCodes.js`](../../frontend/private-web/src/services/standCodes.js), que
  también ordena Datos maestros, la «Lista de posiciones» del mapa y los
  selectores de posición de Planificación).
  *Posterior al commit verificado (G1, revisión del profesor del 16 de
  noviembre de 2026, 2:09-2:13):* la pantalla pide el tablero con
  `includeAssignment=true`
  ([servicio](../../frontend/private-web/src/services/occCoverageService.js)).
  «Posiciones de la terminal» tiene las columnas Posición · Atributos ·
  Cubierta por · Cubre · Asignada · Estado: «Cubre» es el horario de cada
  cobertura de la posición («20/11 06:00–14:00»; con los dos días si termina al
  día siguiente) y «Asignada», cuándo y quién la asignó («20/11/2026 09:41 ·
  Alex Operations»), una línea por cobertura, en 24 h y en la hora de la
  estación. «Coberturas del día» suma «Asignada» junto a «Horario». La cobertura
  que se acaba de asignar dice «Recién asignada» (círculo lleno) durante unos
  segundos en las dos listas, y la pantalla relee el tablero para saber cuándo y
  quién la asignó, porque la respuesta del comando no lo dice; de las coberturas
  que ya conocía conserva lo que dijo la última lectura. «Ordenar: Posición |
  Asignación más reciente» ordena las dos listas: por posición, en orden natural,
  o lo recién asignado primero y después la última asignación (las posiciones sin
  cobertura quedan abajo, en orden natural). «Mostrar liberadas» relee con
  `includeReleased=true` y añade al final de «Coberturas del día» las coberturas
  liberadas del día, con «Liberada» (círculo tachado) y «Liberada el … por …», sin
  «Liberar»; la leyenda nombra «Recién asignada» y «Liberada» mientras se dibujan.
  Textos en español e inglés.
  *Posterior al commit verificado (rama `fix/cobertura-sin-dudas`, 10 de
  diciembre de 2026; sin desplegar ni verificar en el VPS):* la pantalla dice
  siempre qué falta y por qué, nunca con un botón deshabilitado mudo ni con el
  texto del servidor. Pide el tablero también con `includeEligibility=true` y
  evalúa con él las reglas de `PositionCoveragePolicy` antes de enviar
  ([espejo](../../frontend/private-web/src/features/position-coverage/coverageEligibility.js):
  los mismos códigos en el mismo orden, con pruebas de paridad con los
  escenarios del servidor, que sigue siendo la autoridad). Con un API anterior,
  sin esas claves, el alcance de terminal y los permisos de la posición los
  comprueba solo el servidor.
  - «Desde» y «Hasta» son opcionales, dentro del turno del agente: se envían
    solo si se escriben (sin horas, todo el turno), con «(+1)» cuando terminan
    al día siguiente, un máximo de 16 horas y cada problema dicho en su campo.
    Son de una sola cobertura: al asignarla, el formulario las vacía.
  - «Agente» y «Mentor» son listas para escribir (OccComboboxField): primero
    «Disponibles» para ese horario; los que tienen turno pero les falta algo
    van deshabilitados, con el motivo y dónde se corrige en el tooltip (al pasar
    el ratón o al llegar con las flechas) y en el nombre accesible
    ([motivos](../../frontend/private-web/src/features/position-coverage/coverageExplanations.js)).
    Al pie, «¿Falta alguien?» nombra a quien no aparece y por qué (sin turno,
    ausencia, turno de noche del día anterior, otra estación, terminal
    desactivada o un turno que no cubre las horas escritas) y enlaza a
    Planificación con la fecha
    ([lista](../../frontend/private-web/src/features/position-coverage/CoverageChoices.jsx)).
  - «Asignar posiciones» dice en su motivo todo lo que falta, por nombre, y
    cada posición cubierta dice por quién y hasta cuándo. Un rechazo nombra las
    posiciones, el agente y las horas con el tablero releído («No se asignaron
    las posiciones A4, A7 a … (06:00–14:00).», «A4 ya está cubierta por …
    hasta 11:00.»). Si la cobertura que estorba deja horas libres, dice también
    que basta con escribir otras horas. Tras una respuesta perdida, el reintento
    se envía aunque el tablero releído ya muestre esa cobertura
    ([textos](../../frontend/private-web/src/features/position-coverage/coverageProblems.js)).
  - «Liberar» una cobertura y «Quitar» una regla de posiciones combinadas
    piden confirmación, empiezan en «Cancelar» y confirman en la pila de avisos
    del OCC. El foco del teclado sigue en el panel cuando su botón desaparece o
    se deshabilita, también si lo hace la relectura que sigue a un rechazo.
  - Elegir a otro agente vacía las posiciones, el mentor, el vehículo y el
    rechazo del anterior, también cuando una relectura dejó de listarlo.
  - Si una relectura quita de la lista al agente o al mentor ya elegidos, el
    campo queda vacío y dice quién era y por qué («… ya no aparece en la lista:
    Sin turno ese día.»).
  - Enlaces con contexto: la pantalla abre la fecha, la terminal y el agente de
    `?date=&terminal=&agent=`
    ([enlace](../../frontend/private-web/src/features/position-coverage/coverageLink.js));
    si la lista no trae a ese agente, dice quién es y por qué. El agente del
    enlace se usa una vez: al elegir a otro, asignar o cambiar de fecha o de
    terminal, el formulario ya no lo vuelve a elegir. Los usan
    «Asignar posiciones» de los pendientes de la consola (el día de la estación
    en el reloj del servidor) y «Asignar mentor en Cobertura de posiciones» de
    Planificación (el día del vuelo, la terminal de su posición y el aprendiz);
    Planificación abre el día de `?date=`. Ver la actualización del 10 de
    diciembre en
    [ADR-0030](../../docs/adr/0030-position-coverage-per-shift-and-combined-stands.md).
  - La suite visual (`tests/visual/occ/coverage.spec.mjs`, con
    [su API](../../frontend/private-web/tests/visual/occ/fixtures/coverageApi.mjs))
    recorre las horas, los motivos con el ratón y con el teclado, «¿Falta
    alguien?», el rechazo, «Liberar» y los enlaces, en tema oscuro y claro.
- **Notificaciones**
  ([ruta](../../frontend/private-web/src/features/notifications/CanonicalNotificationsRoute.jsx)).
  El «Historial de avisos» lleva la leyenda «Prioridad» en su cabecera y los
  filtros «Todo», «Sin leer» y «Alertas», con su cuenta. Cada aviso lleva el
  glifo de su prioridad; una alerta sin leer se enciende hasta que se marca
  como leída. La pestaña «Servicios» sigue siendo el panel de Contratos.
- **Chat interno**
  ([ruta](../../frontend/private-web/src/features/chat/CanonicalChatRoute.jsx)).
  «Conversaciones» y «Mensajes» van lado a lado desde 1280 px; por debajo se ve
  una vista a la vez, y el botón «Conversaciones» («Volver a las
  conversaciones» para los lectores de pantalla) devuelve la lista. La
  conversación abierta va en cian. La presencia ya no va en verde y rojo: cada
  estado es un glifo neutro que se distingue por su forma, junto a su palabra
  (lleno, disponible; con una barra, ocupado o no molestar; a medias, ausente o
  vuelvo enseguida; hueco, desconectado; a trazos, sin información), con la
  leyenda «Presencia» sobre la lista
  ([formas](../../frontend/private-web/src/features/chat/presenceStatus.js) y
  [glifo y leyenda](../../frontend/private-web/src/features/chat/PresencePeople.jsx)).
  Las hojas del chat pintan solo con los tokens del OCC, así que `occ.css` ya
  no las repara.
- **Datos maestros**
  ([ruta](../../frontend/private-web/src/features/master-data/MasterDataRoute.jsx)).
  «Terminales», «Posiciones» y «Tipos de avión» son tablas de filas editables,
  con su formulario de alta; las filas inactivas se atenúan. Cada posición
  tiene «Ver en el mapa», que abre Mapa de posiciones en ella
  (`/admin-occ/positions-map?stand=A1`, con el código normalizado) y no lee
  nada. Las posiciones van en orden natural (A01, A02, A3… A10). Sus textos
  ganan inglés.
- **Tablets**
  ([ruta](../../frontend/private-web/src/features/devices/DevicesRoute.jsx)).
  Una tabla con el estado de cada tablet («En uso», «Libre» o «Revocada»), y
  liberar y revocar en diálogos; el de revocar, que no se deshace, empieza en
  «Cancelar». Sus textos ganan inglés.
- **Contratos listos**
  ([ruta](../../frontend/private-web/src/features/ready-contracts/ReadyContractsRoute.jsx)).
  La cuenta del día junto al título, «Fecha de operación» y los contratos como
  lista; cada uno muestra sus servicios a la vista, que «Servicios contratados
  (n)» pliega y vuelve a abrir, y conserva «Planificar vuelos».
- **Reportes**
  ([ruta](../../frontend/private-web/src/features/reports/CanonicalReportsRoute.jsx)).
  La barra «Reporte y filtros» lleva «Generar»; mientras llega la lista de
  reportes, un esqueleto bajo la barra dice «Cargando reportes…». El resultado
  lleva «Descargar PDF» y «Descargar Excel» en su cabecera, la tabla densa y
  las páginas al pie. El botón de exportar, que tenía carpeta propia, se borró.
  Desde el PR D la pantalla usa el hook común: ver
  [Pantallas comunes de reportes](#pantallas-comunes-de-reportes-pr-d).
- **Primitivas y guardas.** U6 suma a `src/features/occ-ui` la
  [tabla densa](../../frontend/private-web/src/features/occ-ui/OccDataTable.jsx),
  que se dibuja como tabla o como lista, con filas encendidas, filas
  desplegables y tarjetas apiladas en pantallas estrechas, donde la fila
  elegida sigue en cian; la barra; el
  [botón](../../frontend/private-web/src/features/occ-ui/OccButton.jsx), que
  conserva el foco mientras su comando está en camino; el
  [campo](../../frontend/private-web/src/features/occ-ui/OccField.jsx), que
  dibuja su propio mensaje de error y cuyo pozo es `--occ-field`, con la llave
  `field` nueva en
  [`tailwind.config.js`](../../frontend/private-web/tailwind.config.js); el
  diálogo; la
  [pastilla de estado](../../frontend/private-web/src/features/occ-ui/OccStatusPill.jsx),
  con los tonos de
  [`statusVocabulary.js`](../../frontend/private-web/src/features/occ-ui/statusVocabulary.js);
  y las [clases](../../frontend/private-web/src/features/occ-ui/classes.js) de
  los registros. Las carpetas de las siete pantallas que no comparte nadie
  entran en `MIGRATED_FOLDERS` del
  [manifiesto del puente](../../frontend/private-web/src/styles/occLegacyBridgeMap.js),
  y la ruta de Notificaciones, en `MIGRATED_FILES`, porque el resto de su
  carpeta lo dibujan otros departamentos. Las
  [guardas](../../frontend/private-web/src/styles/occStyleGuard.test.js)
  exigen que esas pantallas dibujen como `occ-ui` y que las hojas del chat usen
  solo tokens.
- **El observador del marco.** Cobertura de posiciones, Datos maestros,
  Tablets, Chat interno y Notificaciones ya no abren su propio observador de
  cambios: escuchan en el canal del marco `occ_planning` (las dos primeras),
  `mobile_devices`, `operation_messages` y `notifications`, y releen en el
  acto, como antes; Notificaciones conserva su sondeo de 20 s. El
  [plan de peticiones](../../frontend/private-web/src/features/admin-occ/live/occRequestPlan.js)
  las cuenta aparte de los observadores que quedan, entre los que ya no hay
  ninguno de U6, y la
  [prueba de presupuesto](../../frontend/private-web/src/features/admin-occ/live/occRequestBudget.test.js)
  falla si una vuelve a abrir el suyo.
- **Lo que sigue en el puente.** Usuarios, Mis gastos, el panel de servicios de
  Contratos, el panel de incidencias que Revisión comparte con Planificación y
  los componentes de avisos que usan Gestión Humana, Finanzas y Contratos no se
  editan para el OCC. Las correspondencias de clases del puente no cambian: del
  manifiesto cambian solo las listas `MIGRATED_FOLDERS` y `MIGRATED_FILES`.
- **Pruebas.** Vitest cubre cada primitiva nueva, la paridad de los mensajes y
  las ocho rutas. La suite visual suma una prueba en Chrome por pantalla, a
  1920×1080 y a 1440×900, con una API simulada cuyas respuestas sintéticas
  pasan los validadores estrictos del cliente compartido
  ([validación](../../frontend/private-web/tests/visualScreensFixtures.test.js));
  cómo corre está en
  [Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#suite-visual-de-los-mapas-del-occ).

Límites: la pestaña de servicios de Notificaciones, que es de Contratos,
conserva su propio observador de cambios, con su sondeo, mientras está
abierta. Chat interno conserva el margen de las
demás pantallas y no llena el alto. La insignia de la estación
(`OccStationBadge`) queda sin uso, y los alias `--occ-ui-*` del chat,
definidos sin que nadie los lea, hasta su limpieza. Las capturas se revisaron
en local, con una API simulada; nada de esto acredita un despliegue ni una
revisión visual en el VPS.

## Mapas del OCC en un solo motor (PR M2)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR M2 «Motor único y estilo NOC» (`314c124b`, `323189b2`, `5d759557` y
`c0b20127`), que esa verificación no cubre. Las decisiones y lo que añadirán
los PR M3 a M8 están en
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md). Son las mismas
pantallas sobre un solo motor. En M2 las posiciones eran puntos; desde el PR M4
son polígonos con su estado (ver
[Posiciones en rampa (PR M4)](#posiciones-en-rampa-pr-m4)). En M2 no había
tráfico en vivo: lo dibuja el PR M5 y lo mueve el PR M6 (ver
[Tráfico real en el mapa (PR M5)](#tráfico-real-en-el-mapa-pr-m5) y
[Cinemática y vuelo demo en el mapa (PR M6)](#cinemática-y-vuelo-demo-en-el-mapa-pr-m6)).
Desde el PR M7 los aviones se ven en 3D en Aeródromo y Rampa (ver
[Aviones 3D en Rampa y Aeródromo (PR M7)](#aviones-3d-en-rampa-y-aeródromo-pr-m7)).

- **Un motor y un componente.**
  [`mapEngine.js`](../../frontend/private-web/src/features/maps/core/mapEngine.js)
  es el único módulo que crea un mapa de MapLibre, y
  [`OccMap.jsx`](../../frontend/private-web/src/features/maps/core/OccMap.jsx),
  el único componente de mapa: un lienzo por página, en el que Región,
  Aproximación, Aeródromo y Rampa son posiciones de cámara del mismo mapa. El
  mapa está listo al cargar su estilo. Solo un mapa que no puede arrancar, como
  en un navegador sin WebGL2, o cuyo contexto WebGL vuelve sin WebGL2, deja en
  su lugar la lista de respaldo, y ese mapa ya no vuelve; si el mapa base no
  carga, un aviso dice «No se pudo cargar el mapa base; reintentando… Los datos
  de ELEVANT siguen en el mapa.», y lo que dibuja cada pantalla (posiciones,
  vuelos y el punto de referencia de PUJ) sigue en el mapa. Desde el 28 de
  noviembre de 2026 el mapa base se reintenta solo (a los 2 s, 5 s y 10 s, y
  luego cada 30 s, sin intentos con la pestaña oculta) y el aviso se quita con
  su primera tesela; con el mapa base ya cargado, se vuelven a pedir solo las
  teselas que fallaron (`refreshTiles`), como mucho cada 10 s (ADR-0043).
  [`workerUrl.js`](../../frontend/private-web/src/features/maps/core/workerUrl.js)
  prepara una sola vez los workers de MapLibre (`prewarm`), que ya no se crean
  ni se terminan con cada mapa.
- **Adaptadores con las mismas props.**
  [`PositionMap.jsx`](../../frontend/private-web/src/features/positions-map/components/PositionMap.jsx)
  (Mapa de posiciones, Planificación y la plataforma de la consola) y
  [`FlightMap.jsx`](../../frontend/private-web/src/features/flight-monitoring/components/FlightMap.jsx)
  (Monitoreo de vuelos) son adaptadores finos de `OccMap`, con las mismas props,
  el mismo manejador imperativo, los mismos `data-testid`
  (`position-map-container` y `flight-map-container`) y los mismos textos de
  respaldo: sus páginas no cambian. En M2 las posiciones eran puntos con el
  estado que ya traían, dibujado con el vocabulario de `statusVocabulary.js`, y
  se agrupaban al alejar el mapa; el PR M4 los cambió por polígonos con los
  siete estados, «Llegando» y «Por liberar» incluidos, y por una pastilla por
  terminal. Los vuelos que traen posición son siluetas sin un color por estado,
  y PUJ se marca con su punto de referencia. La ficha del vuelo de Monitoreo
  queda fija en una esquina del mapa y ya no sigue al avión.
- **Estilo NOC propio.**
  [`occStyle.js`](../../frontend/private-web/src/features/maps/style/occStyle.js)
  construye el estilo en código sobre las teselas vectoriales de OpenFreeMap,
  que pide por su TileJSON, y sus glifos Noto Sans, sin sprite: los íconos se
  dibujan como imágenes SDF. Hay una sola paleta oscura, en pizarra:
  [`mapTheme.js`](../../frontend/private-web/src/features/maps/style/mapTheme.js)
  guarda solo los colores del mapa base, los de estado salen de `occPalette.js`
  y lo elegido lleva el cian `--occ-accent`. El estilo nunca se cambia después
  de arrancar, y una prueba lo comprueba. Las cuatro variables
  `NEXT_PUBLIC_*_MAP_STYLE_*` se retiraron de
  [`.env.example`](../../frontend/private-web/.env.example) y del código.
- **Vistas, selección y teclas.** Cada vista se encuadra con el tamaño real del
  mapa, y de esos encuadres salen los zooms en los que aparecen las posiciones y
  sus códigos; el selector marca la vista que la cámara muestra de verdad. La vista elegida se escribe en la URL (`view=`), una URL con
  `view=ramp&terminal=A` (o `B`, o `FBO`) abre la rampa de esa terminal, y con
  el foco en el mapa las teclas `1` a `4` cambian de vista.
  `Esc` cierra primero el cajón o el diálogo abierto y después limpia la
  selección: el detalle de la posición, el diálogo de importación y
  `useEscapeToClose` marcan la tecla como atendida. El almacén de la selección
  en la URL
  ([`mapSelection.js`](../../frontend/private-web/src/features/maps/core/mapSelection.js))
  ya existe. En M2 las pantallas seguían pasando al mapa su propia selección;
  desde el PR M4, Mapa de posiciones y Planificación escriben en él la posición
  elegida (`stand=`), y Monitoreo de vuelos sigue con la suya hasta que U3 y U5
  lo adopten. Desde el PR U3, la consola de Panorama ya elige solo a través de
  ese almacén.
- **Leyenda.** Un mapa con posiciones o vuelos en pantalla muestra el botón
  «Leyenda»
  ([`MapLegend.jsx`](../../frontend/private-web/src/features/maps/ui/MapLegend.jsx)),
  que lista solo lo que hay en pantalla: el avión de los vuelos, que apunta
  según su rumbo; los estados de las posiciones; y «No oficial» cuando alguna
  está en su ubicación de referencia interna. En M2 explicaba también los
  grupos de posiciones; desde el PR M4 explica la pastilla de cada terminal,
  las señales y las marcas de las posiciones. En Mapa de posiciones,
  Planificación y Monitoreo de vuelos es la
  única leyenda del mapa: las páginas ya no muestran la suya, que explicaba con
  colores por estado lo que el mapa ya no dibuja así. La plataforma de la
  consola conserva su leyenda en línea hasta que U3 retire el dashboard actual.
  Desde el PR U3, la consola usa la leyenda del mapa, plegada al abrir, y la
  banda de «Posiciones» lleva la suya en su encabezado.
- **Relectura sin remontar el mapa.** Al releer la misma estación (por foco,
  sondeo u `occ_planning`), Mapa de posiciones y Monitoreo conservan sus datos
  en pantalla mientras llega la respuesta: la página no vuelve al esqueleto y
  el mapa no se crea de nuevo. Un cambio de estación o de cuenta sí empieza
  vacío.
- **Laboratorio y suite visual.** `/map-lab` existe solo en desarrollo: diez
  escenas fijas del mapa (la revisión del plano de MDPC llegó con el PR M3; con
  el PR M4, la de los estados de rampa reemplazó a la de los puntos y llegaron
  la pareja combinada elegida y la ubicación de una posición), sin sesión ni
  API. La ruta lo importa solo en la rama
  de desarrollo, y el build de producción comprueba que no lo incluye
  ([`verify-map-chunks.mjs`](../../frontend/private-web/scripts/verify-map-chunks.mjs)).
  La suite visual corre con Playwright en Chrome, fuera del CI: ver
  [Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#suite-visual-de-los-mapas-del-occ).
- **Lo que se retiró:** las variantes de Google Maps (`GoogleFlightMap.jsx`,
  `GooglePositionMap.jsx` y su cargador) con la dependencia
  `@googlemaps/js-api-loader`; los huérfanos `AirfieldMap.jsx` y
  `AirfieldPanel.jsx`, con los mensajes `airfield.*` del dashboard; los
  marcadores DOM de Monitoreo (`AircraftMarker.js` y `AirportMarker.js`); y
  `positionMapLayers.js` y `positionMarkerIcons.js`, cuyo trabajo pasa a
  [`standLayers.js`](../../frontend/private-web/src/features/maps/stands/standLayers.js)
  y a los íconos del estilo.

Lo que no cambia: la CSP, porque la TileJSON, las teselas y los glifos siguen en
`tiles.openfreemap.org`, que ya estaba permitido; las ubicaciones de las
posiciones, que siguen siendo una referencia interna no oficial salvo las que
ubicó OCC; y los datos que leen las pantallas, sin endpoints nuevos ni cambios
en la API. Los dos mapas auxiliares del dashboard (región y meteorología)
conservan su ciclo de vida y los estilos publicados de OpenFreeMap hasta que U3
retire el dashboard actual. Desde el PR U3 el mapa regional ya no existe, y
el de meteorología solo aparece dentro del detalle de la píldora del clima de
Panorama, mientras está abierto.

Límites: a 1440×900 el resumen de Mapa de posiciones tapa la escala, los
créditos y las posiciones A1 a A5, y todavía pinta sus colores de estado; lo
rehace U5. El
3D de M2 era la inclinación de cámara de siempre; los aviones 3D llegaron con M7.
En producción, `/map-lab` responde la página de no encontrada con el estado
200. Nada de esto acredita un despliegue ni una revisión visual en el VPS.

## Plano de MDPC y aeródromo (PR M3)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR M3 «Datos de MDPC y aeródromo» (`152eb092`, `28640235` y `c14baf17`), que
esa verificación no cubre. Las decisiones están en la actualización del 13 de
noviembre de 2026 de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md), y las fuentes, las
licencias y cómo se regenera el plano, en el
[README de los datos](../../frontend/private-web/src/features/maps/airport/data/README.md).
En M3 las posiciones seguían siendo los puntos de M2; sus polígonos, sus
estados y su leyenda llegaron con el PR M4 (ver
[Posiciones en rampa (PR M4)](#posiciones-en-rampa-pr-m4)).

- **Un plano propio del aeropuerto.**
  [`mdpc.layout.json`](../../frontend/private-web/src/features/maps/airport/data/mdpc.layout.json),
  que lee
  [`airportLayout.js`](../../frontend/private-web/src/features/maps/airport/airportLayout.js),
  guarda las dos pistas con sus umbrales, las calles de rodaje con su grafo,
  los puntos de espera, las plataformas, las terminales y las 42 posiciones (41
  activas y la B33 retirada), cada una con su caja, su rumbo y su entrada. Lo
  escribe un
  [generador](../../frontend/private-web/scripts/maps/build-mdpc-layout.mjs)
  sin red desde un extracto de OpenStreetMap (ODbL), las filas de OurAirports
  (dominio público), los puntos internos de `positionsData.js` y una tabla de
  correcciones, y una prueba exige que el archivo versionado sea idéntico a lo
  que genera. El centro de cada posición es su punto interno, que sigue sin ser
  oficial. El plano va en el bundle: el navegador no pide nada nuevo.
- **El aeródromo desde la vista Aeródromo.** Desde un umbral que sale del
  encuadre real de las vistas, a medio camino entre Aproximación y Aeródromo,
  Monitoreo de vuelos, Mapa de posiciones, Planificación y la plataforma de la
  consola dibujan el aeropuerto con ese plano
  ([capas](../../frontend/private-web/src/features/maps/style/airfieldLayers.js)):
  las pistas con su designador, sus barras de umbral y su eje a trazos; las
  calles de rodaje con su nombre tenue; las plataformas; las terminales; y los
  puntos de espera como barras. Lo normal no lleva tono. Por debajo de ese
  umbral, las teselas dibujan el aeródromo solo como contexto. Mientras se ve
  el aeródromo, los créditos dicen «© OpenStreetMap contributors (ODbL) ·
  OurAirports».
- **Ficha de pista y de calle.** Al pasar el puntero por una pista o una calle
  de rodaje aparece una ficha que no bloquea el mapa: «Pista 08/26 · 3100 m ×
  45 m», «Calle de rodaje A» o «Calle de rodaje sin nombre». Un clic la fija,
  y un clic en otra parte o un cambio de vista la cierra.
- **Leyenda.** Suma pista, calle de rodaje, punto de espera, plataforma y
  terminal, cada uno solo cuando está en pantalla, debajo de lo demás. Las
  entradas cortas van de dos en dos, para que la leyenda abierta no tape las
  posiciones.
- **Vistas encuadradas por el plano.** Aeródromo encuadra la caja del plano
  más 300 m; Rampa, el espacio de las posiciones activas según el plano, más
  120 m; y la vista de cada terminal, el de las suyas.
- **Escena de revisión.** `/map-lab?scene=layout-qa`, solo en desarrollo
  ([escena](../../frontend/private-web/src/features/maps/lab/LayoutQaScene.jsx)),
  dibuja cada caja con su código, una flecha hacia donde apunta la nariz y sus
  marcas, los puntos internos, las puertas y las líneas de posición de OSM y el
  grafo de rodaje, y mide la ruta por las calles de rodaje entre dos nodos. Una
  lista lateral muestra las 42 posiciones, primero las marcadas, y encuadra la
  que se elige. La suite visual guarda sus capturas para quien revisa el plano.

Revisión firmada: el dueño del producto aprobó el plano el 13 de noviembre de
2026 y decidió que su documento de coordenadas manda sobre OpenStreetMap, que
está desactualizado en el aeropuerto; las 42 posiciones quedan revisadas
(`provenance.qa: 'reviewed'`), con 14 marcas que se conservan como dato.
Límites: la tabla de alias está vacía, así que un código como «9A» sigue sin
ubicación. En M3 ninguna pantalla usaba los aeropuertos de la región ni las
radioayudas que trajo el extracto de OurAirports; desde el PR M8 los dibujan los
mapas del OCC (ver
[Referencias y meteorología en el mapa (PR M8)](#referencias-y-meteorología-en-el-mapa-pr-m8)).
Las capturas se revisaron en
local, en el laboratorio; nada de esto acredita un despliegue ni una revisión
visual en el VPS.

## Imagen aérea y vuelos para el mapa (PR A3)

Posterior al commit verificado de esta nota: esta sección describe la API y el
cliente compartido del PR A3 «Imagen aérea y vuelos para el mapa» (código de
`77dff268` a `e098ccde`;
[ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md)). Ese PR no
cambió ninguna pantalla. Desde el PR M5, también posterior a ese commit, los usa
el mapa de Monitoreo de vuelos dentro del marco del OCC (ver
[Tráfico real en el mapa (PR M5)](#tráfico-real-en-el-mapa-pr-m5)), y desde el
PR M6, también Mapa de posiciones y la vista «Mapa» de Planificación (ver
[Cinemática y vuelo demo en el mapa (PR M6)](#cinemática-y-vuelo-demo-en-el-mapa-pr-m6)),
y desde el PR U3, la consola de Panorama (ver
[Consola del OCC (PR U3)](#consola-del-occ-pr-u3)).

- **Lo que ya existe.** El cliente compartido ofrece `getOccAirPicture`,
  `getOccAircraftTrack` y `getOccMapFlights`, con validadores estrictos y el
  código `invalid_map_query`
  ([`occMap.ts`](../../packages/api-client/src/occMap.ts)). Los lee el personal
  interno con la estación en su alcance y un permiso de Panorama, Monitoreo de
  vuelos, Mapa de posiciones o Planificación; la imagen aérea solo existe para
  PUJ.
- **Desde M5: aviones y crédito.** El mapa de Monitoreo dibuja los aviones de
  `air-picture` con su estela, une cada uno a su fila de `flights` por
  `matchedFlightKey` (también por la clave vieja de una visita enlazada con
  3-N07, mediante `proposalId`) y muestra «Datos de aeronaves:
  {source.name}», con el enlace a la red y a su licencia, en su atribución y
  en una línea a la vista.
  El estado (`Live`, `Stale`, `Warming`, `Unavailable` o `Disabled`), los
  motivos y el crédito están en los mensajes del mapa, en español y en inglés,
  y nunca se muestra el título de un error.
- **Desde M5: ritmo.** La imagen se pide al ritmo de `refreshAfterSeconds`
  (10 segundos, 2 mientras calienta), con `trails=short` una vez y `none`
  después, y en pausa con la pestaña oculta; `flights`, con `occ_planning`
  (como mucho una vez cada 3 segundos) y un sondeo de seguridad de 60; la
  estela completa, al elegir un avión. El
  [plan de peticiones del marco](../../frontend/private-web/src/features/admin-occ/live/occRequestPlan.js)
  cuenta la imagen y los vuelos de la consola, y la prueba de presupuesto del
  mapa, los de Monitoreo.
- **Elegir un vuelo.** La selección `flightId` acepta una `flightKey`, una
  `visitKey`, una pierna o una escala, y la clave vieja de una visita que OCC
  enlazó a un vuelo planificado (3-N07) se resuelve por `proposalId`. Desde
  M6, «Seguir» no se suelta al importar, porque la clave de un vuelo no cambia
  con una importación normal.
- **Desde M6 y U3: hitos y vuelo demo.** La barra de avance de cada posición
  sale de `milestones`, y el avión demo se ajusta a los instantes del bloque
  `demo`, sin derivar los suyos. Desde U3, la tira de hitos del inspector de
  Panorama también sale de `milestones`, sin otra lectura.
- **El panel regional** del Panorama leía `GET occ/traffic/aircraft` (OpenSky,
  apagado sin credenciales) sin reconocer vuelos de ELEVANT. Desde el PR U3 ya
  no existe: el tráfico de la región es la imagen aérea del mapa único.

## Posiciones en rampa (PR M4)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR M4 «Posiciones en rampa» (`40597917`, `3ef22988` y `714dc4a3`), que esa
verificación no cubre. Las decisiones, lo que pasa a M5 y las diferencias con el
diseño están en la actualización del 13 de noviembre de 2026 sobre M4 de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md), y la ubicación que
guarda OCC, en la nota de esa fecha de
[ADR-0027](../../docs/adr/0027-occ-ready-contracts-and-stand-locations.md).
Mapa de posiciones y la vista «Mapa» de Planificación dibujan cada posición
como un polígono con su estado, con las mismas lecturas de antes: la API no
cambia.

- **Siete estados que se leen sin color.**
  [`standModel.js`](../../frontend/private-web/src/features/maps/stands/standModel.js)
  decide cómo se lee cada posición, y
  [`standLayers.js`](../../frontend/private-web/src/features/maps/stands/standLayers.js)
  la dibuja con el vocabulario de `statusVocabulary.js`: «Libre» (contorno
  sólido de 1 px), «Planificada» (a trazos 4-3, de 1,5 px), «Llegando» (un
  velo, 2,5 px y la entrada resaltada), «Ocupada» (la losa, 2 px y un avión),
  «Por liberar» (además, un reloj), «Inhabilitada» (rayas y trazos 2-2) y «Sin
  verificar» (punteado 1-3). Lo normal no lleva tono: el cian marca lo elegido y
  lo que se está ubicando, y el ámbar y el rojo, las señales «Sin agente que la
  cubra», «Pasó su hora de salida» y «Otra aeronave llega a esta posición».
  Una posición sigue «Llegando» mientras el avión no esté en ella y queda libre
  al registrarse el `PUSHBACK`. Con lo que las pantallas leían en M4, el
  tablero de posiciones, «en la posición» era la hora de llegada del tablero:
  un vuelo demo importado pasaba a «Ocupada» al tocar pista, como antes. Desde
  el PR M6, dentro del marco del OCC, el mapa recibe también los vuelos con sus
  hitos, los instantes demo y dónde está cada avión (ver
  [Cinemática y vuelo demo en el mapa (PR M6)](#cinemática-y-vuelo-demo-en-el-mapa-pr-m6)).
  Los estados y las cuentas regresivas cambian al minuto
  ([`useStandDisplay.js`](../../frontend/private-web/src/features/maps/stands/useStandDisplay.js)
  con
  [`useMinuteClock.js`](../../frontend/private-web/src/features/maps/core/useMinuteClock.js)),
  sin ninguna petición nueva.
- **Según el zoom, nunca a un zoom fijo.** Entre Aproximación y Aeródromo, una
  pastilla por terminal: «A · 3/16» (las posiciones con un avión sobre las que
  se dibujan), con una flecha cuando llega un vuelo; un clic abre la vista de
  esa terminal, y los grupos de posiciones desaparecen. Desde poco antes de
  Aeródromo, los polígonos con su estado; desde poco antes de Rampa, los
  códigos, los vuelos y las entradas; y más cerca, el rótulo completo, con la
  hora, las iniciales de quien la cubre y el motivo de su señal. Cada umbral
  sale del encuadre real de las vistas.
  [`standFeatures.js`](../../frontend/private-web/src/features/maps/stands/standFeatures.js)
  arma los datos del mapa, y una relectura del tablero solo le manda las
  posiciones que cambiaron.
- **Ficha, selección y cobertura.** Al pasar el puntero, una ficha dice el
  código, el estado, el vuelo, quién la cubre y los motivos de sus señales, y se
  coloca debajo o encima de la caja; un anillo marca las demás posiciones que
  cubre el mismo agente
  ([`standInteractions.js`](../../frontend/private-web/src/features/maps/stands/standInteractions.js)).
  Un clic escribe `stand=` en la URL, en Mapa de posiciones y en Planificación,
  y abre el cajón, que suma «Estado en el mapa»: el estado, quién la cubre, las
  señales, la combinada que la anula, el límite de fuselaje estrecho y de dónde
  sale su ubicación
  ([`StandDetailFacts.jsx`](../../frontend/private-web/src/features/maps/ui/StandDetailFacts.jsx));
  Planificación lo muestra en el panel junto a su mapa. La escala de la
  posición
  ([`StandTurnaround.jsx`](../../frontend/private-web/src/features/maps/ui/StandTurnaround.jsx))
  solo da por «Real» una hora ya alcanzada en el reloj de las posiciones: los
  instantes de un vuelo demo son su plan, así que «aterrizó» y «Real» esperan a
  su toque. *Posterior al commit verificado (hallazgo N23, 19 de noviembre de
  2026):* la llegada separa la hora de pista de la hora en la posición
  ([`standModel.js`](../../frontend/private-web/src/features/maps/stands/standModel.js),
  `visitDetail`). La fila «Llegada» dice «Aterrizó 19:49» (la hora de pista o
  el toque demo) y «En posición 19:54»: la hora de «Registrar llegada» o el
  `BLOCK_ON` más temprano y, si nadie la registró, los calzos demo. «Real» queda
  para una hora que no dice de qué tipo es, como la de la salida o la del
  tablero sin los vuelos del mapa. «Estado en el mapa» dice «Ocupada por WN9001
  desde las 19:54 (llegada registrada)» con la hora en la posición, nunca con la
  de pista (antes decía «desde las 19:49», la del aterrizaje), y «(llegada
  registrada)» solo con una hora registrada; con solo la hora de pista no dice
  desde cuándo. «Llegando» sigue diciendo «aterrizó 19:49». «Operación» dice el
  estado de la operación de tierra que traen los
  vuelos del mapa (Asignada, En curso, Devuelta…, con las palabras de
  Planificación) y, sin operación, el de la escala. «Tipo de aeronave» toma el
  de la escala cuando el tablero no lo trae. El cajón dice el estado
  una sola vez, con las palabras del mapa: su cabecera ya no muestra la del
  tablero, que podía contradecirla («Planificada» frente a «Llegando»). La
  cámara solo se mueve si la posición elegida queda fuera de la vista. Una `Esc`
  cierra el cajón y la siguiente limpia la selección. *Posterior al commit
  verificado (hallazgo N29, 19 de noviembre de 2026):* el rótulo cian de la
  posición elegida ya no aparta 44 px a su alrededor, sino 2 px, y parte sus
  líneas más largas a unos 14 em. El rótulo normal de esa misma posición sale de
  las capas de rótulos por un filtro de capa, no por transparencia
  ([`standLayers.js`](../../frontend/private-web/src/features/maps/stands/standLayers.js),
  `standLabelFilter`). Así, las vecinas conservan su rótulo donde no tocan el
  elegido: con A11 elegida, A10 vuelve a decir «Anulada por A9» en las capturas
  a 1920 px y en 3D a 1440 px; en 2D a 1440 px su rótulo tocaría el propio
  «A11» y sigue sin mostrarse. Dónde va el rótulo de una posición con avión no
  cambia: queda para decidirlo con una captura (D-N29). *Posterior al commit
  verificado (hallazgo N26, 19 de noviembre de 2026):* el mapa dice quién cubre
  la posición ahora, no quién la cubre ese día. A las 19:50 del 16 de noviembre,
  A5 y A6 decían «CM» aunque esa cobertura terminó a las 17:00, y «Sin agente
  que la cubra» nunca salía: el tablero solo traía los nombres del día. Ahora
  las tres pantallas que lo leen (Mapa de posiciones, la consola y el mapa de
  Planificación) lo piden con `includeCoverage=true`
  ([`occPositionsService.js`](../../frontend/private-web/src/services/occPositionsService.js)),
  y cada posición trae sus ventanas de cobertura.
  [`standModel.js`](../../frontend/private-web/src/features/maps/stands/standModel.js)
  (`deriveDisplayStatus`) las lee al minuto del reloj de las posiciones cuando
  la fecha del tablero es la de hoy. Las iniciales del rótulo, la ficha, el
  anillo del mismo agente, la lista y «Cubre …» del cajón nombran a quien la
  cubre en ese minuto (`standCoverageNames`), un refuerzo incluido; los dos
  «Agente» del cajón, el de la escala y el de los datos del vuelo, nombran a
  quien cubre el avión que está en la posición y, para el que viene, a quien la
  cubre a la hora de sus calzos (`visitCoverageNames`).
  «Sin agente que la cubra» se evalúa igual: ahora para el avión en la posición
  y a la hora de los calzos para el que viene (D-N26). El tablero de una fecha
  solo trae las ventanas de esa fecha, así que, pasada su medianoche, que nadie
  esté en ellas no dice nada: un vuelo de la fecha que llega después sin una
  ventana que lo cubra solo da la señal si nadie cubre la posición ese día, como
  antes de N26, y su «Agente» es quien la cubre ahora. El cajón dice, atenuado,
  «La cobertura de … terminó a las 17:00» y «La cobertura de … empieza a las
  …». En otra fecha (Planificación de otro día) el cajón lista cada ventana,
  «Cubre … de 05:00 a 17:00», sin decir quién cubre ahora, y lo demás sigue con
  los nombres del día, igual que cuando la API no trae las ventanas.
- **Agentes asignados al avión.** *Desde el 16 de diciembre de 2026 (hallazgo 2
  del 15 de diciembre):* el avión en su posición no decía qué agentes tenía
  asignados, solo quién cubría la posición. Las pantallas piden ahora el tablero
  también con `includeAgents=true`, y cada turnaround trae sus agentes
  asignados (nombre, número de empleado y rol), los mismos de Planificación.
  El «Agente» del cajón y de la tabla, la etiqueta (sus iniciales) y el tooltip
  («Asignado …») nombran primero a los asignados y después, con «Cubre …», a
  quien cubre la posición si es otra persona (`visitAgentNames` en
  [`standModel.js`](../../frontend/private-web/src/features/maps/stands/standModel.js)).
  Sin asignados se ve como antes, con quien cubre; sin nadie, «Sin agente
  asignado». Con una API anterior, que no trae los agentes, todo sigue como antes.
- **Combinadas.** La posición que una combinada anula se dibuja «Inhabilitada»,
  con «Anulada por A9» y un enlace a trazos hasta la que la anula. «Solo
  fuselaje estrecho» suma una caja punteada de letra C dentro de una posición
  más ancha.
- **Ubicar con confirmación.** «Ubicar en el mapa» pide «Haz clic en el centro
  de la posición …» y muestra la caja de la posición, a tamaño real, siguiendo
  al puntero; a 15 m o menos de su centro en el plano se ajusta a su contorno.
  Un clic deja la ubicación pendiente, y solo «Guardar ubicación» la envía, con
  el mismo `PUT occ/stands/{standId}/location` de siempre; «Cancelar» o `Esc`
  la descartan
  ([`placing.js`](../../frontend/private-web/src/features/maps/stands/placing.js)).
  La ubicación guardada traslada sin deformarla la caja del plano si queda a
  80 m o menos de su centro; más lejos, o en una posición que el plano no
  conoce, el mapa dibuja una caja propia
  ([`standGeometry.js`](../../frontend/private-web/src/features/maps/airport/standGeometry.js)).
  Las posiciones del tablero que el mapa no dibuja salen en la lista como «Sin
  ubicar» y se ubican desde su cajón.
- **Leyenda.** Lista solo lo que hay en pantalla: los estados, como recortes
  del mapa y con las palabras del vocabulario; las señales, con su forma, una
  por posición: la más fuerte, la única que el mapa dibuja en ella; la pastilla
  de las terminales y, mientras se ve una con un vuelo que llega, su flecha;
  «No oficial»; el enlace de las combinadas; la caja de fuselaje estrecho; el
  anillo del mismo agente, mientras se dibuja, con la posición a la que sigue
  (la elegida o la que está bajo el puntero); y, al ubicar, la caja y la
  ubicación sin guardar.
- **Laboratorio y suite visual.** La escena `ramp-states`, con los siete
  estados, reemplaza a `ramp-points`, y llegan `ramp-combined-selected` y
  `ramp-placing-ghost`. La suite visual suma los
  [estados de rampa](../../frontend/private-web/tests/visual/lab/map-lab.ramp-states.spec.mjs)
  y las
  [interacciones de Mapa de posiciones](../../frontend/private-web/tests/visual/occ/positions-map.interactions.spec.mjs).

El 13 de noviembre de 2026 el dueño del producto decidió que su documento de
coordenadas manda sobre OpenStreetMap, que está desactualizado en el
aeropuerto: el mapa dibuja cada posición como la tiene el plano, centrada en el
punto de ese documento, ninguna se mueve ni se gira hacia OSM, y solo OCC mueve
una al ubicarla.

Límites: la plataforma de la consola recibe los polígonos con el estado que ya
traía, sin «Llegando», «Por liberar» ni señales, hasta que U3 la rehaga. Las
huellas de los aviones a escala, la barra de avance de los hitos, «El avión ya
está en la posición. Registra la llegada.» y el tipo de avión en el rótulo
llegaron con M6, no con M5, y solo dentro del marco del OCC; fuera de él, un
avión sigue marcando las posiciones ocupadas y las por liberar. El reloj del
servidor para los estados llegó con M6, solo dentro del marco del OCC; fuera
de él cambian con el minuto del navegador.
Desde M6, en Mapa de posiciones y en Planificación, elegir un vuelo marca su
posición; elegir una posición todavía no resalta su avión en el mapa. Pasar de
posición en posición con `[` y `]` y girar una posición al ubicarla quedan
aplazados. Las capturas se revisaron en local; nada de esto acredita un
despliegue ni una revisión visual en el VPS. *Posterior:* desde el PR U3, la
consola de Panorama dibuja las posiciones con sus siete estados y sus señales,
a partir del tablero de posiciones y de los vuelos del mapa, junto con el
tráfico; elegir una posición marca su vuelo en el tablero y lo muestra en el
inspector (ver [Consola del OCC (PR U3)](#consola-del-occ-pr-u3)).

## Tráfico real en el mapa (PR M5)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR M5 «Tráfico real en el mapa» (`48ae657e`, `585f07d3` y `03dda909`), que esa
verificación no cubre. Las decisiones están en la actualización del 13 de
noviembre de 2026 de [ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).
En M5 solo Monitoreo de vuelos, dentro del marco del OCC, dibujaba el tráfico.
Desde el PR M6 lo dibujan también Mapa de posiciones y la vista «Mapa» de
Planificación (ver
[Cinemática y vuelo demo en el mapa (PR M6)](#cinemática-y-vuelo-demo-en-el-mapa-pr-m6)),
y desde el PR U3, la consola de Panorama (ver
[Consola del OCC (PR U3)](#consola-del-occ-pr-u3)).

- **De dónde salen los aviones.**
  [`useMapSituation.js`](../../frontend/private-web/src/features/maps/useMapSituation.js)
  pide las tres lecturas de A3 con el bucle del marco: la imagen aérea al ritmo
  que pide el servidor (10 segundos) y los vuelos de ELEVANT con `occ_planning`
  y cada 60 segundos, las dos en pausa con la pestaña oculta, y la estela
  completa de un avión al elegirlo. El
  [servicio del mapa](../../frontend/private-web/src/services/occMapService.js)
  explica los errores por su código, sin mostrar el título del servidor, y
  [`serverClock.js`](../../frontend/private-web/src/services/serverClock.js)
  cuenta el tiempo con la hora del servidor. Un avión que la API reconoce como
  vuelo de ELEVANT, por matrícula o por *callsign*, se dibuja como ese vuelo. En
  M5 un vuelo de ELEVANT sin señal en vivo no se dibujaba, y su bloque de datos
  decía «Sin posición todavía»; desde M6 se dibuja estimado cuando el
  proveedor dice que está en el aire, que aterrizó o que llegó a su posición, y
  esa frase queda para el que solo está programado.
- **Cómo se lee cada avión**, sin color para lo normal
  ([capas](../../frontend/private-web/src/features/maps/traffic/trafficLayers.js)):
  la llegada de AVIAM es una silueta llena y más grande, con su etiqueta
  siempre visible («ZZ161» y «B38M 026 150 → A5», con «GND» en tierra); la
  salida, una silueta hueca; el resto del tráfico, pequeño y tenue, con su
  etiqueta al pasar el puntero o al elegirlo. El tráfico ajeno en tierra no se
  dibuja dentro de una posición en la que ya está un avión de AVIAM o demo,
  desde que llega a ella hasta que la deja; en la posición de un vuelo que
  todavía no llega sí se dibuja, porque es el conflicto que OCC tiene que
  ver. Lo estimado lleva un anillo discontinuo y «est.»; lo que no se
  actualiza va atenuado y dice desde cuándo, con las palabras del vocabulario
  del OCC: «Sin actualizar desde las 10:59», la hora de Punta Cana de su
  última posición, que no cambia hasta que llega otra; y un vuelo demo, la
  placa «Demo» de rayas. Las siluetas son propias, una por categoría, y
  salen de una
  [tabla de dimensiones](../../frontend/private-web/src/features/maps/aircraft/types.js).
  Las estelas se desvanecen hacia la cola y nunca se unen a través de un hueco
  de datos.
- **Elegir un avión.** En Monitoreo, un clic en un vuelo de AVIAM elige ese
  vuelo de la lista, y uno en otro avión escribe su dirección ADS-B en la URL
  (`hex=`). Lo elegido va en cian, más grande y con su anillo. Su
  [bloque de datos](../../frontend/private-web/src/features/maps/ui/FlightDataBlock.jsx),
  fijo arriba a la izquierda del mapa, da el número, el tipo y la matrícula; el
  origen y el destino, con su hora y la cuenta atrás, sin hablar en futuro de
  lo que ya pasó («Debía llegar 10:55 · hace 5 min» si la hora prevista pasó,
  «Salió · hora prevista 10:45» si el proveedor dice que salió sin dar la
  hora); la altitud, la velocidad y el rumbo; la posición, con «Pista 08» en un
  vuelo demo; y de dónde sale la posición: «En vivo · hace 4 s», «Sin
  actualizar desde las 10:59» (lo mismo que su etiqueta en el mapa), la frase
  de lo estimado o «Sin posición todavía». Marca
  «Vuelo demo», «Sin importar» y «Cancelado por el proveedor (demo)», y enlaza
  «Ver escala», solo de un vuelo importado, y «Ver posición». En M5 su ruta era
  lo que voló, en línea sólida, y una recta discontinua hasta su siguiente punto
  (su posición, el aeropuerto o su destino); desde M6 sigue su trayectoria hasta
  la posición.
  Una selección que nombra una visita o una escala (sus dos tramos) muestra el
  tramo que vuela el avión dibujado: tras la escala, el de la salida.
- **Crédito y estado del tráfico.** Mientras hay aviones en pantalla, la
  atribución del mapa y una línea a la vista, abajo a la izquierda, dicen
  «Datos de aeronaves: {red}», con el enlace a la red y, si lo hay, a su
  licencia
  ([estado del tráfico](../../frontend/private-web/src/features/maps/ui/MapSourceStatus.jsx)).
  El mismo componente dice el estado del tráfico con palabras propias:
  «Cargando tráfico…», «No hay aviones en la zona», «No hay tráfico en vivo en
  este momento.» con su motivo y «Reintentar», «Tu acceso no incluye el
  tráfico en vivo.» o «Tráfico con retraso: último dato hace 4 min.». La lista
  de fuentes de la barra de estado recibe el estado del tráfico aéreo. Si la
  imagen aérea falla, el mapa conserva los vuelos de ELEVANT y ofrece
  «Reintentar»; en una estación sin tráfico en vivo dice que la fuente no está
  configurada, y la lista de fuentes, «Sin configurar», no «Sin permiso».
  Ese estado sale solo de la imagen aérea, como en la lista de fuentes: si no
  se pueden cargar los vuelos de AVIAM, el tráfico sigue en el mapa y un aviso
  aparte, bajo el del tráfico, dice «No se pudieron cargar los vuelos de
  AVIAM.», con «Reintentar»; si solo falla una relectura de los vuelos, el
  mapa conserva los anteriores sin avisar. La antigüedad de «Tráfico con
  retraso» avanza con el reloj del servidor, segundo a segundo, también entre
  dos lecturas que fallan.
- **Menú de capas.** El botón «Capas» del mapa, o la tecla `L`, abre el
  [menú](../../frontend/private-web/src/features/maps/ui/MapLayersMenu.jsx)
  con el grupo Tráfico: «Vuelos de AVIAM», siempre visible, «Otro tráfico»,
  «Etiquetas de todo el tráfico», «Estelas de todo el tráfico» y «Ruta del
  vuelo elegido». El navegador guarda solo lo que difiere de lo que trae cada
  vista (`elevant-occ-map-layers:v1`). Con el menú abierto, una `Esc` lo
  cierra sin soltar lo elegido.
- **Leyenda.** Suma, solo cuando están en pantalla, las clases de avión,
  «Demo», «est.», «Sin actualizar», las estelas y la ruta del vuelo elegido.
- **Monitoreo de vuelos.** La página pasa al mapa todos sus vuelos: uno que el
  mapa ya dibuja como tráfico no se dibuja dos veces. El bloque de datos
  reemplaza la ficha de la página para los vuelos que el mapa conoce; la ficha
  sigue para uno que el mapa no conoce y mientras el mapa no puede dibujar
  ([adaptador](../../frontend/private-web/src/features/flight-monitoring/components/FlightMap.jsx)).
- **Laboratorio.** Siete escenas nuevas con tráfico sintético: tráfico mixto en
  la región, una llegada demo, tráfico en tierra en la rampa, una imagen con
  retraso y un vuelo estimado, un vuelo elegido, otro avión elegido y el menú
  de capas abierto
  ([escenas](../../frontend/private-web/src/features/maps/lab/trafficScenes.js)).
  En el laboratorio la selección va en la URL (`flightId=` o `hex=`). En M5 lo
  estimado solo se veía ahí, con posiciones pasadas a mano; desde M6 las
  calcula el almacén de movimiento, en el laboratorio como en las pantallas.
  Las pruebas están en
  [Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#tráfico-real-en-los-mapas-del-occ-pr-m5).

Límites: en M5, Mapa de posiciones, Planificación y la plataforma de la consola
no dibujaban tráfico, y no había cinemática, modo seguir, huellas a escala ni
barra de avance de los hitos; desde M6 los tienen Mapa de posiciones y la vista
«Mapa» de Planificación, y la consola, con U3. Los anillos de distancia,
los ejes de pista, los aeropuertos de la región, la FIR, las radioayudas, el
día y la noche, el satélite y el viento pasaron a M8, por eso en M5 el menú de
capas solo traía el grupo Tráfico; el PR M8 los trae, salvo la FIR (ver
[Referencias y meteorología en el mapa (PR M8)](#referencias-y-meteorología-en-el-mapa-pr-m8)).
Desde M5, con el tráfico encendido (como en
Development), abrir Monitoreo de vuelos en el OCC hace que la API lea la red de
tráfico mientras la pestaña se ve y hasta 15 minutos después. Las capturas se
revisaron en local, en el laboratorio; nada de esto acredita un despliegue ni
una revisión visual en el VPS. *Posterior:* desde el PR U3, la consola de
Panorama también dibuja el tráfico, y abrirla, que es la primera pantalla del
OCC al iniciar sesión, también hace que la API lea la red.

## Consola del OCC (PR U3)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR U3 «Consola del OCC con el mapa a pantalla completa» (`94e60144`, `de08535e`,
`582077b1` y `bc8bc5f5`), que esa verificación no cubre. Las decisiones, el
presupuesto de peticiones y las diferencias con el diseño están en la nota del
14 de noviembre de 2026 de
[ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md). U3 cambia solo
Panorama (`/admin-occ/dashboard`): la API no cambia, y las demás pantallas
tampoco.

- **Qué se ve.** El mapa único del OCC llena el espacio bajo la barra de
  estado y abre en la vista Rampa
  ([vista](../../frontend/private-web/src/features/dashboard/noc/ConsolePage.jsx)).
  Encima flotan «Tablero» (arriba a la izquierda), «Cifras de la jornada»
  (arriba al centro), «Alertas» (arriba a la derecha), el «Inspector» (debajo
  de «Alertas», cuando hay algo elegido) y «Posiciones» (abajo). Entre
  «Posiciones» y el mapa quedan «Capas», el selector de vistas y «Leyenda»,
  que son del mapa. Cada panel se pliega a una pastilla con su título, que es
  un botón, y el pliegue se recuerda en la pestaña
  ([panel flotante](../../frontend/private-web/src/features/occ-ui/OccFloatingPanel.jsx)).
  *Posterior (CN-32, 24 de noviembre de 2026):* los paneles ya no flotan:
  van acoplados a los bordes del mapa, con «Alertas» bajo el «Tablero», las
  cifras en una franja arriba y el «Inspector» a la derecha desde 1536 px; los
  controles del mapa forman una columna a la derecha (ver
  [Monitoreo OCC más profesional](#monitoreo-occ-más-profesional-cn-32)).
  *Posterior (M1, 27 de noviembre de 2026):* los paneles vuelven a flotar
  dentro del mapa a pantalla completa, a 12 px de sus bordes, y la columna de
  control queda fija en el borde derecho; la barra de estado, con «Ocultar
  paneles», flota al pie dentro del mapa. Por debajo de 1440 px solo abre
  «Tablero»: las cifras y «Alertas» abren plegadas, y «Posiciones» abre
  siempre plegada (ver
  [Mapa a pantalla completa con paneles flotantes](#mapa-a-pantalla-completa-con-paneles-flotantes-m1)).
  Antes de M1, «Posiciones» abría plegada, «Cifras de la jornada» también por
  debajo de 1600 px, y «Tablero» y «Alertas» por debajo de 1280 px.
  «Ocultar paneles» deja solo el mapa (`focus=map`), y «Mostrar paneles» los
  devuelve. Los paneles son casi opacos y sin desenfoque. La consola los mide y
  el mapa encuadra sus vistas en lo que queda a la vista. Lo elegido no queda
  debajo de un panel: la cámara se mueve después de medir el inspector que se
  abre con la selección, y si después un panel se despliega o se pliega, o
  cambia la ventana, y eso tapa lo elegido que estaba a la vista, la consola lo
  trae al centro de lo que queda a la vista, con el mismo acercamiento
  ([cámara](../../frontend/private-web/src/features/dashboard/noc/consoleCamera.js)).
  Lo que la persona sacó de la vista se queda donde lo dejó.
- **Tablero.** «Llegadas» y «Salidas» son los vuelos del mapa como tiras de
  vuelo ordenadas por su mejor hora: la hora con «real», «est.» o «prog.», el
  vuelo, el aeropuerto, la posición, el estado y la cuenta atrás. Debajo, «Por
  importar» lista los vuelos que el proveedor propone y OCC no importó, cada
  uno con «Importar». «Escalas» es la tabla de escalas del día, con los
  filtros «Todas», «En operación», «Sin recursos» y «Completadas». Un vuelo
  demo lleva «Demo», y «est.» marca una tira solo cuando su avión está en una
  posición estimada. Una llegada sin posición dice «Llegada sin posición
  asignada», con el triángulo ámbar si llega en menos de 60 minutos. Una tira
  dice «En posición» con la regla de los estados de las posiciones: el instante
  de calzos del vuelo demo, el hito `BLOCK_ON` o la hora de calzos que escribe
  «Registrar llegada»; el «Arrived» del proveedor solo dice «Aterrizó»
  ([tablero](../../frontend/private-web/src/features/dashboard/noc/boardModel.js)).
  *Posterior al commit verificado (hallazgo N23, 19 de noviembre de 2026):* la
  cuenta atrás de una llegada cuya hora es la de pista dice «aterrizó hace 8 min»,
  no «hace 8 min»; la palabra de la hora sigue siendo «real», porque «aterrizó» no
  cabe en su columna.
  *Posterior al commit verificado (hallazgo N25, 19 de noviembre de 2026):* la
  cuenta de «Llegadas» y de «Salidas» incluye los vuelos por importar, así que
  una pestaña cuyos vuelos esperan todos en «Por importar» ya no dice «No hay
  llegadas en la ventana del mapa.» bajo «Llegadas 2»: dice «Ninguna llegada
  importada: 2 por importar.», o «Ninguna salida importada: 1 por importar.», y
  en inglés «No arrivals imported: 2 to import.»
  ([tablero](../../frontend/private-web/src/features/dashboard/noc/BoardPanel.jsx)).
  «No hay llegadas en la ventana del mapa.» queda para una pestaña sin ningún
  vuelo. «Alertas» y «Pendientes de la jornada» no cambian (D-N25 mantiene el
  [ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md)): el vuelo por
  importar sigue entre los pendientes, con «Importar».
  El encabezado del tablero lleva su leyenda, solo con lo que dibuja la pestaña
  a la vista: el triángulo de «Atención» y el octágono de «Urgente» con su
  palabra, y «Demo» y «est.» con lo que significan, con las palabras de
  «Leyenda» de la barra de estado.
- **Alertas.** Las alertas urgentes y de atención de la estación que la cuenta
  no recibió, cada una con «Recibido», el recibo de lectura por cuenta, y
  «Abrir»; plegado, el panel dice cuántas son. Debajo, «Pendientes de la
  jornada»: lo que sigue abierto del día (una llegada sin posición o sin
  agente, un agente asignado que no puede operar, un vuelo por importar, una
  entrega por revisar o una salida que pasó su hora), con la acción que lo
  cierra cuando la hay: «Elegir posición», «Asignar agente», «Revisar» o
  «Importar»
  ([pendientes](../../frontend/private-web/src/features/dashboard/noc/pendingModel.js)).
  *Posterior al commit verificado (hallazgo N23, 19 de noviembre de 2026):* una
  llegada cuya hora es la de pista dice «WN9001 sin agente, aterrizó hace 8 min»,
  nunca «llegó hace»; con la hora de «Registrar llegada» sigue «llegó hace».
  *Posterior al commit verificado (hallazgo N30, 19 de noviembre de 2026):* una
  operación que sigue asignada, en curso o devuelta al agente más de una hora
  después de que su avión dejó la posición es un pendiente ámbar y sin acción
  propia (D-N30): «ZZ9002 con la operación abierta, salió hace 1 h 5 min». La
  salida es lo primero que la registra en los vuelos del mapa (el `PUSHBACK`, la
  hora real de una salida que despegó o el desbloqueo del reloj del vuelo demo)
  y, para una escala que ya quedó fuera de su ventana, la hora real de salida de
  la planificación. Una operación entregada (pendiente de revisión o en
  revisión) o aprobada no es un pendiente, y un avión que sigue en la posición
  sigue diciendo «pasó su hora de salida». La entrega el agente en la tablet o,
  si no puede, OCC la pasa a otro agente; el servidor no la barre ni avisa por
  su cuenta
  ([regla](../../frontend/private-web/src/features/operations/openAfterDeparture.js)).
  Una escala que OCC planificó a mano no recibe hora real de salida: cuando sus
  vuelos salen de la ventana de dos horas del mapa, su `PUSHBACK` deja de verse
  y el pendiente desaparece. Y la consola solo lee el día de la estación y los
  vuelos del mapa de las dos últimas horas: una operación que sigue abierta tras
  una salida de la noche sale de «En operación» y de su línea a la medianoche de
  la estación, y de los pendientes a esa medianoche o dos horas después de su
  salida si eso es más tarde, mientras no exista un barrido del servidor.
  Esos pendientes salen de cuatro lecturas (la planificación, la disponibilidad
  de los agentes, los vuelos del mapa y la cola de revisión), y cada una apaga
  solo lo suyo: la que no respondió, falló, fue rechazada o muestra datos
  viejos deja una línea que lo dice, con «Reintentar» si falló, encima de lo
  que trajeron las demás. «No hay pendientes.» solo aparece cuando respondieron
  todas, así que un día sin escalas sigue mostrando el vuelo demo por importar.
  Los avisos simples y las alertas ya recibidas siguen en el cajón «Alertas y
  avisos» del marco.
- **Cifras de la jornada.** Escalas, en operación, llegan en 60 min, sin
  recursos, por revisar y completadas, cada una con su definición. Una cifra
  cuya consulta no respondió muestra «—», nunca un cero; un día sin escalas
  sí respondió, y sus cifras son ceros contados. Un panel que la cuenta no
  puede leer dice «No tienes permiso para ver esta información.»; solo la
  planificación, que lee el día de la estación, dice «No hay una estación OCC
  autorizada para consultar este panorama.».
  *Posterior al commit verificado (hallazgo N30, 19 de noviembre de 2026):* «En
  operación» sigue contando la operación abierta tras la salida y lo dice debajo
  de la cifra, con el triángulo ámbar: «1 abierta tras la salida» o «2 abiertas
  tras la salida»
  ([cifras](../../frontend/private-web/src/features/dashboard/noc/FiguresPanel.jsx)).
  Esa línea solo cuenta las que la cifra cuenta: una operación asignada que nunca
  empezó sale en «Pendientes de la jornada», pero no ahí.
- **Posiciones.** Plegado, dice las escalas del día, las que están en operación
  y cuántas posiciones hay en cada estado. Abierto, la banda de las posiciones en
  el tiempo, una fila por posición con sus escalas bajo la línea «ahora», con
  «4 h», «8 h» o «Día», «Con vuelos» o «Todas» y su leyenda en el encabezado
  ([banda](../../frontend/private-web/src/features/dashboard/noc/standTimeline.js)).
- **Una sola selección.** Elegir una tira, una escala, un pendiente o una barra
  de la banda escribe la selección en la URL (`flightId=` o `stand=`) y la
  lleva al mapa; elegir en el mapa pone al frente la pestaña del vuelo y marca
  su tira. El «Inspector» muestra el bloque de datos del vuelo o del avión, o
  los datos de la posición con su vuelo actual o el siguiente, más la tira de
  hitos de su operación, que sale de los hitos que trae cada vuelo del mapa.
  Ofrece «Importar» o «Asignar agente» cuando corresponde, y deja quitar la
  selección.
- **Importar y asignar sobre el mapa.** «Importar vuelos» abre el diálogo de
  importación de Planificación sobre la consola, y «Asignar agente», el panel
  de asignación de Planificación, con sus mismas opciones y comandos: OCC no
  sale de Panorama. Después, la consola relee una vez su planificación, sus
  posiciones y la disponibilidad de los agentes, y el panel de asignación sus
  opciones; el sondeo de 60 s de la planificación no las relee, así que la
  lista de agentes no se vacía mientras OCC elige
  ([asignación](../../frontend/private-web/src/features/dashboard/noc/ConsoleAssignDrawer.jsx)).
- **Llegada nueva.** Cuando aparece en los vuelos del mapa una llegada demo
  nueva, una pastilla dice «Llegada nueva: {vuelo}» con la placa «Demo», «Ver
  y seguir» y «Cerrar». «Ver y seguir» elige el vuelo, escribe `follow=1` y la
  vista que lo sigue, y lleva la cámara a esa vista; cuando el mapa se asienta,
  centra el avión del vuelo si el mapa lo dibuja y nadie movió la cámara
  entretanto. El avión de un vuelo demo se dibuja desde M6, y que el mapa siga
  el vuelo también llega con M6. Al abrir la consola, recargarla o volver de
  otro módulo, la pastilla
  también anuncia la llegada demo que ya venía y todavía no está en su
  posición, porque Superadministración suele dispararla antes. «Cerrar» y «Ver
  y seguir» la cierran para la pestaña, y una pastilla cerrada no vuelve
  ([pastilla](../../frontend/private-web/src/features/dashboard/noc/NewArrivalPill.jsx)).
- **Procedencia y clima.** Bajo el mapa, una línea dice de dónde sale lo que
  muestra, solo lo que aplica: «Posiciones: referencia interna sin
  verificar.», «Aviones: {red}, hace N s.» (o «sin tráfico en vivo»), cuántas
  posiciones son estimadas e «Incluye un vuelo demo.»
  ([línea](../../frontend/private-web/src/features/dashboard/noc/ProvenanceLine.jsx)).
  A su derecha, la píldora del clima (viento, QNH, antigüedad y «No oficial»)
  abre el detalle de MDPC (ver [OCC / Administración](#occ--administración)).
- **Sin mapa.** Si el navegador no puede dibujar el mapa (sin WebGL2), queda la
  lista de posiciones del mapa y los mismos paneles se ordenan debajo, en una
  cuadrícula.
- **Lecturas y presupuesto.** Cada panel lee y falla por su cuenta, con sus
  cinco estados
  ([lecturas](../../frontend/private-web/src/features/dashboard/noc/useConsoleData.js)).
  La planificación, las posiciones, la cola de revisión y la disponibilidad de
  los agentes se releen cada 60 segundos, nunca con `occ_planning`; la cola,
  además, con `occ_review`. Los vuelos y los aviones son los del mapa, leídos
  una sola vez para el mapa y los paneles, y los avisos, los del marco. La
  posición de una escala que traen esos vuelos es la de ellos, que se releen
  con `occ_planning`: una posición asignada, cambiada o liberada en otra
  pantalla se ve enseguida igual en el tablero, en «Sin recursos» (el filtro y
  la cifra) y en «Pendientes de la jornada», y la banda dibuja cada escala una
  sola vez; la planificación pone los agentes.
  Panorama ya no abre su propio observador. Una consola en reposo hace 16
  peticiones por minuto, y 38 durante un minuto de vuelo demo, por debajo de
  40 y de 70 (desde CN-18/19, unas 31 en el minuto demo de veinte pistas, con
  un tope de 40; desde el 10 de diciembre de 2026, con la imagen aérea cada
  2 s, 37 y 52 bajo un tope de 45 y 55: ver
  [Reproducción exacta del tráfico real](#reproducción-exacta-del-tráfico-real-10-de-diciembre-de-2026)); una
  [prueba](../../frontend/private-web/src/features/dashboard/noc/useConsoleData.budget.test.jsx)
  lo repite con los hooks reales.
- **Arranque.** La pantalla de arranque del OCC espera a que la consola esté en
  pantalla con sus primeros datos, los vuelos del mapa; sin el alcance PUJ,
  cede enseguida
  ([ruta](../../frontend/private-web/src/features/dashboard/noc/ConsoleRoute.jsx)).
- **Lo que se retiró.** El panorama anterior (su vista, su ruta, su lectura,
  el panel del tráfico regional de OpenSky con su mapa, su adaptador y sus
  textos) y el bloque de `occ.css` que lo disponía. La carpeta
  `dashboard/noc` entra en `MIGRATED_FOLDERS` del
  [manifiesto del puente](../../frontend/private-web/src/styles/occLegacyBridgeMap.js).
  Las pruebas están en
  [Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#la-consola-del-occ-pr-u3).

Límites: el mapa todavía no sigue un vuelo ni dibuja los aviones estimados y
demo, la ruta del vuelo elegido hasta su posición o la barra de avance de las
posiciones, que llegan con M6, ni el 3D, que llega con M7. Lo elegido vuelve a
la vista cuando los paneles cambian el espacio, no cuando se mueve: un avión
elegido que vuela hasta quedar debajo de un panel sigue ahí hasta que la
persona mueva la cámara o el mapa lo siga (M6). Un avión de otro tráfico, sin
vuelo de ELEVANT, vuelve a la vista de un salto, sin animación. El clima sigue
leyendo el METAR de IEM desde el navegador, y el detalle monta un segundo mapa,
pequeño, para las imágenes satelitales mientras está abierto; el plan pasa el
satélite a una capa del mapa único en M8. «Importar» abre el diálogo con todo
el día, no en el vuelo de la tira. Los conteos de «Alertas» salen de los 100
avisos más recientes que lee el marco. El dibujo de las posiciones en el mapa
sale del tablero de posiciones, que se relee cada 60 segundos: una escala
movida o liberada en otra pantalla cambia en el mapa hasta un minuto después
que en los paneles, y una liberada sigue en su fila de la banda hasta entonces.
Las capturas se revisaron en local, con una API simulada; nada de esto acredita
un despliegue ni una revisión visual en el VPS.

## Cinemática y vuelo demo en el mapa (PR M6)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR M6 «Cinemática y vuelo demo en el mapa»: los módulos puros (`71b01804`,
`9b3cc9d5` y `ad9ac1fc`) y su cableado en los mapas (`73ec0387`, `b544d369` y
`763cf9ae`), que esa verificación no cubre. Las decisiones, la prueba de 25 kt,
los límites conocidos y las diferencias con el diseño están en la
actualización del 14 de noviembre de 2026 de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md). Dentro del marco del
OCC, los aviones de Monitoreo de vuelos, de Mapa de posiciones y de la vista
«Mapa» de Planificación se mueven con la hora del servidor, con las mismas
lecturas de M5: la API no cambia.

- **Un bucle por mapa.**
  [`frameLoop.js`](../../frontend/private-web/src/features/maps/core/frameLoop.js)
  pide cuadros solo mientras algo se mueve, dibuja a la hora del servidor y se
  detiene con la pestaña oculta. Hasta el 9 de diciembre de 2026, con
  movimiento reducido, movía los aviones una vez por segundo; desde «Siempre
  fluido» los mueve cada cuadro también con él. Desde CN-18 (24 de noviembre de 2026) nunca escribe el
  tráfico en cada cuadro: lo escribe cuando el avión más rápido a la vista
  avanzó dos píxeles, de 2 a 15 veces por segundo, y solo muestrea y anima lo que
  está a la vista o cerca de ella. React no renderiza por cuadro.
- **Fluidez (CN-18).** Los aviones ya no se «teletransportan»: el reloj de
  render no salta cuando el reloj del servidor corrige su desfase (se acerca a
  un 5 % del tiempo que pasa), un cuadro tardío avanza 250 ms como máximo y
  recupera el resto en un segundo, y cada lectura se mezcla desde donde se ve
  el avión al recibirla, no desde la hora en que el servidor la contestó. Un
  avión que vira sigue el arco de su giro entre señales, el rumbo dibujado gira
  como un avión real, un vuelo estimado cuyo plan cambia se desliza en 10 a 20 s
  y un avión que pasa de otro tráfico a vuelo de AVIAM sigue con su traza. Los
  rótulos del mapa ya no tienen fundido. Las decisiones y la medición están en
  la actualización del 24 de noviembre de 2026 de
  [ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md); el laboratorio la
  repite con `perf-approach-feed` y `perf-airfield-feed`
  (`tests/visual/lab/map-lab.fluency.spec.mjs`).
- **Capa de tráfico animada (posterior al commit verificado, 27 de noviembre
  de 2026).** Con WebGL2 y tráfico en movimiento, la capa three.js dibuja en
  cada cuadro todos los aviones a la vista (siluetas en 2D, modelos en 3D, sus
  rótulos y el anillo del elegido) interpolando entre dos fotogramas clave por
  avión ([`keyframes.js`](../../frontend/private-web/src/features/maps/traffic/keyframes.js)).
  Mientras anima, el GeoJSON del tráfico se escribe como mucho dos veces por
  segundo, y «Seguir en 3D» ya no lo escribe en cada cuadro. El fundido de los
  rótulos vuelve a 150 ms. El regulador ya no toma por cuadros lentos los que
  provoca cada escritura con la cámara quieta: solo cuenta los cuadros de una
  animación continua. Los clics sobre el tráfico se resuelven en la CPU. Sin
  WebGL2, o si la capa no puede crearse, el mapa vuelve a los iconos y rótulos
  GeoJSON de antes. Ctrl+Alt+F muestra un medidor de cuadros oculto. Las
  decisiones y la medición en GPU real están en la actualización del 27 de
  noviembre de 2026 de [ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).
  En la rama de integración (28 de noviembre de 2026) la capa animada respeta
  además «Muy cerca» de «Seguir en 3D» (sin rótulos ni anillo, sin placa ni
  anillo de estimado del avión seguido), el doble clic elige por la CPU, el
  filtro del tablero de Monitoreo atenúa también las siluetas y rótulos
  animados, los cuadros animados conservan libreas y sombras de contacto, y en
  el globo no anima por debajo del zoom 12: allí los iconos GeoJSON dibujan
  todo el tráfico. Detalle en la nota de integración de M2 de ADR-0043.
  *Posterior (línea de fluidez de Monitoreo, 28 de noviembre de 2026, sin
  desplegar):* el globo de Monitoreo es Mercator desde poco antes de Región, y
  la capa animada se apaga solo mientras el mapa no es Mercator del todo
  («0 Mundo» y el tramo en que el globo se aplana).
- **Qué se mueve y de dónde sale.**
  [`motionStore.js`](../../frontend/private-web/src/features/maps/traffic/motionStore.js)
  une cada lectura con la cinemática pura de `kinematics/`. Un avión en vivo
  sigue su señal. Sin señal, un vuelo de AVIAM sigue su ruta prevista, y su
  bloque dice «Sin señal desde hace 20 s» y, desde los 30 s, «Sin actualizar
  desde las 10:59»; al minuto (en tierra, a los 20 s) se dibuja estimado, con
  el anillo discontinuo y «est.». Un vuelo real solo se dibuja estimado si el
  proveedor dice que está en el aire, que aterrizó o que llegó a su posición, y
  una salida importada solo deja su posición con el `PUSHBACK` o con señal
  real que la muestre en movimiento: un avión parado en su posición se queda en
  ella aunque su señal envejezca. Una llegada real sin una posición que el
  plano conozca rueda a la espera de plataforma y espera allí 10 minutos como
  máximo (`AWAITING_STAND_MAX_MS` en `kinematics/estimator.js`); después ya no
  se dibuja, para que las llegadas aterrizadas sin posición no se apilen en ese
  punto. *Posterior (12 de diciembre de 2026, rama
  `fix/posicion-sugerida-y-aterrizaje-confirmado`, sin desplegar):* esos 10
  minutos no se cumplían cuando el rodaje se ajustaba a una hora en posición
  posterior (UA2122 esperó 2 h 18 min); ahora se cumplen siempre. Un vuelo sin
  importar va a su posición sugerida y una llegada real solo se dibuja en
  tierra con su aterrizaje confirmado: ver
  [Vuelos sin importar en su posición sugerida y aterrizajes sin confirmar](#vuelos-sin-importar-en-su-posición-sugerida-y-aterrizajes-sin-confirmar-12-de-diciembre-de-2026).
  El vuelo demo siempre se dibuja. Los vuelos
  reales usan la pista de las llegadas en vivo vistas en final en la última
  media hora y, si no hay, la 08; el bloque dice «Pista 26 (por el tráfico)» o
  «Pista 08 (habitual)». El viento del METAR llega con M8.
- **El vuelo demo.** Sigue los instantes que manda el servidor, siempre por la
  08: aparece en aproximación tan lejos como piden las velocidades reales (5 NM
  como mínimo), aterriza, rueda y se parquea a sus horas, espera en su posición
  hasta que el servidor da su salida y se desvanece al final. Sin importar,
  espera en la plataforma de su terminal con «Esperando posición · sin
  importar»; importado, rueda a su posición sin saltar, también cuando después
  llega su salida o «Terminar demo»; cancelado, se desvanece donde está con
  «Cancelado por el proveedor (demo)», también cuando el servidor ya dejó de
  listarlo. Si una parte no cabe a
  velocidad real se acelera, y el bloque lo dice con su escala real: con 8
  minutos, «Demo acelerada ×1,01» en B36 y «Demo acelerada ×1,02» en B37,
  comprimidas menos del 2 %; con 10, los minutos de
  la guía de presentación, todas las posiciones van a velocidad real.
- **La ruta del vuelo elegido.** Tiene un solo constructor,
  [`flightRoute.js`](../../frontend/private-web/src/features/maps/kinematics/flightRoute.js),
  con [`routeFeatures.js`](../../frontend/private-web/src/features/maps/traffic/routeFeatures.js)
  como adaptador: lo volado observado, en línea sólida; el «Trayecto
  estimado», tenue, desde el aeropuerto de origen; y la «Ruta prevista», a
  trazos: la aproximación, la pista, la salida y el rodaje hasta su posición
  (o hasta la espera de plataforma, «Posición por asignar»), o, en una salida,
  el rodaje, la pista, el ascenso y el círculo máximo hasta su destino. El
  corte entre lo volado y lo que falta sigue al avión.
- **Seguir.** `follow=1`, la tecla `S`, el botón «Seguir» del mapa
  ([`MapFollowButton.jsx`](../../frontend/private-web/src/features/maps/ui/MapFollowButton.jsx))
  y el del bloque de datos son un solo interruptor: la cámara encuadra el avión
  con su próximo objetivo (el aeropuerto, el umbral o la posición) dentro del
  espacio que dejan los paneles. Arrastrar el mapa deja de seguir y lo dice:
  «Dejaste de seguir a ZZ9001. Pulsa Seguir para volver.». Sigue después de
  importar el vuelo.
- **Pausar movimiento.** El botón del mapa
  ([`MapMotionControl.jsx`](../../frontend/private-web/src/features/maps/ui/MapMotionControl.jsx))
  deja los aviones donde están mientras las lecturas siguen, y dice
  «Movimiento en pausa · datos de las 11:00». No tiene tecla.
- **Posiciones alimentadas por los vuelos.** Dentro del marco del OCC, Mapa de
  posiciones y la vista «Mapa» de Planificación leen la situación del mapa
  ([`MapSituationGate.jsx`](../../frontend/private-web/src/features/maps/MapSituationGate.jsx)),
  y sus posiciones leen los vuelos y dónde está cada avión
  ([`standInputs.js`](../../frontend/private-web/src/features/maps/traffic/standInputs.js)).
  Una posición dice «Llegando» hasta que su avión está en ella, y queda libre al
  registrarse el `PUSHBACK`. Cada posición dibuja su avión a escala
  ([`footprint.js`](../../frontend/private-web/src/features/maps/aircraft/footprint.js)):
  sólido en la posición y a trazos mientras llega, así se ve si cabe. De cerca
  muestra la barra de los hitos registrados, de 25, sin color de retraso. Si un
  avión está quieto en ella sin la llegada registrada, aparece el aviso sin
  color «El avión ya está en la posición. Registra la llegada.»; en Mapa de
  posiciones va en el cajón, junto al formulario «Registrar llegada» de
  siempre. Las dos pantallas dibujan el tráfico en vivo, estimado y demo con su
  bloque de datos, «Seguir» y la pausa, y comparten la selección de la URL
  (`stand=`, `flightId=` y `hex=`). Sus posiciones van con el reloj del mapa
  (el del servidor, pausado con el movimiento): una posición demo pasa a
  «Ocupada» o queda libre en el mismo segundo en que su avión se para o
  arranca. Un avión parado en su posición lo dibuja ella, pero si es estimado
  o demo conserva su anillo «est.» o su placa «Demo». Fuera del marco no leen
  nada nuevo.
- **Laboratorio y suite visual.** Diez escenas nuevas: el vuelo demo en final,
  rodando, esperando posición, cancelado y disparado con 2 minutos; un vuelo en
  vivo, otro sin señal y otro estimado; la ruta de una llegada y la de una
  salida; y seguir en final y en rodaje. La suite visual suma el
  [movimiento](../../frontend/private-web/tests/visual/lab/map-lab.motion.spec.mjs),
  la [ruta y el modo seguir](../../frontend/private-web/tests/visual/lab/map-lab.route-follow.spec.mjs)
  y [Planificación en su vista «Mapa»](../../frontend/private-web/tests/visual/occ/planning-map.spec.mjs),
  a 1440×900 y a 1920×1080. Las pruebas están en
  [Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#cinemática-y-vuelo-demo-en-los-mapas-del-occ-pr-m6).

Límites: fuera del marco del OCC, los estados de las posiciones siguen
cambiando con el minuto del navegador, y las cuentas regresivas de los rótulos
también dentro de él; un vuelo demo importado tarde puede
llegar a su posición después de que esta diga «Ocupada»; elegir una posición
no resalta su avión en el mapa; y el presupuesto de cuadros del plan (60 por
segundo, con 4 ms de código propio) no se midió. La consola de U3 dibuja el
tráfico con el movimiento de M6 (ver «Consola en movimiento y mapa con más color»). Los aviones 3D y sus sombras llegaron con M7, y el
viento del METAR y las capas de referencia, con M8. Con el tráfico encendido
(como en Development), abrir Mapa de posiciones o la vista «Mapa» de
Planificación en el OCC también hace que la API lea la red de tráfico mientras
la pestaña se ve y hasta 15 minutos después. Las capturas se revisaron en
local, en el laboratorio y con la API simulada; nada de esto acredita un
despliegue ni una revisión visual en el VPS.

### Consola en movimiento y mapa con más color (PR M6, 15 de noviembre de 2026)

- La consola mueve el vuelo demo como Mapa de posiciones: se acerca, aterriza,
  rueda y estaciona entre lecturas. «Ver y seguir» lo sigue, y el dock suma
  «Pausar movimiento». No se añade ninguna lectura.
- Los colores nuevos de los mapas están en
  [`mapColors.js`](../../frontend/private-web/src/features/maps/style/mapColors.js),
  con una paleta oscura, la que se usa hoy, y una clara. El tráfico toma el
  color de su altitud, de naranja a 0 ft hasta violeta a 40 000 ft; en tierra
  es gris claro y el avión elegido sigue cian. La escala «ALTITUD (ft)» se
  puede plegar y va a la izquierda, por encima del dock.
- Al pasar el puntero sobre un avión se ve su tarjeta: callsign, dirección
  ADS-B, matrícula, tipo, aerolínea, ruta, altitud, velocidad y fuente.
- El mapa base oscuro tiene más color: mar azul marino, tierra gris azulada,
  fronteras y nombres visibles, y pistas y calles de rodaje con más contraste.
- Los 32 aeropuertos de la región se ven en Región y Aproximación, con su
  código OACI/IATA en amarillo y el color de su tipo. Están en el menú de
  capas, grupo «Referencias», y en la leyenda.
- Cada estado de posición tiene su propio relleno de color. Se siguen
  distinguiendo sin color por el trazo, el guion y las marcas.
- El cajón de la posición y el inspector de la consola muestran la terminal, el
  puente o si es remota, el avión máximo y la escala actual: vuelo, aerolínea,
  avión, origen y destino, horas, cuenta regresiva, agente, operación e hitos.
  También muestran la siguiente escala. Todo sale de lo ya leído; la API no
  cambia.

Con el tema claro (ver «Tema claro y oscuro del OCC»), estos colores también
tienen su versión clara: altitud un paso más oscura con halo oscuro, códigos de
aeropuerto en ámbar oscuro y rellenos de posición del tema. El crédito
«Datos de aeronaves» aparece una sola vez, en la línea de abajo a la izquierda;
la atribución del mapa guarda solo los créditos del mapa base.

Límites: aún no se muestra el turno del agente, y la tarjeta del avión no se
actualiza mientras él se mueve. Los detalles están en el
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).

## Aviones 3D en Rampa y Aeródromo (PR M7)

Desde el PR M7 los mapas del OCC dibujan los aviones en 3D en Aeródromo y
Rampa, en el mismo lienzo y el mismo contexto WebGL. Las decisiones y las
diferencias con el diseño están en la nota del 16 de noviembre de 2026 del
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).

- **2D o 3D.** El 3D (inclinación 55 y rumbo −17 en Rampa, 40 en Aeródromo)
  está encendido por defecto donde el navegador tiene WebGL2, y el navegador
  recuerda la elección. La cambian la tecla `D` y el botón «3D» junto
  al selector de vistas
  ([`Map3dToggle.jsx`](../../frontend/private-web/src/features/maps/ui/Map3dToggle.jsx)).
  Mapa de posiciones conserva su propio botón 2D/3D y Planificación queda en
  2D.
- **Los modelos.** Salen de la misma
  [tabla de dimensiones](../../frontend/private-web/src/features/maps/aircraft/types.js)
  que las siluetas 2D: 34 tipos y una planta genérica por categoría, armados en
  el navegador, sin archivos de modelo. three 0.187.0 viaja en su propio trozo
  asíncrono, que se carga la primera vez que la vista llega al umbral de las
  posiciones; el build falla si una carga inicial lleva su renderizador o si
  falta el trozo
  ([`verify-map-chunks.mjs`](../../frontend/private-web/scripts/verify-map-chunks.mjs)).
  Las medidas marcadas «unconfirmed» siguen sin cotejarse con los documentos
  de los fabricantes.
- **Qué se ve.** Los aviones de AVIAM y el otro tráfico en el aire a 6 NM o
  menos, con su sombra y, en el aire, una línea al suelo; los aviones de las
  posiciones ocupadas, a la escala de la posición. El elegido va en cian; lo
  normal, sin tono. La luz es la del sol a la hora del mapa, de día o de
  noche. Los aviones en movimiento nunca miden menos de 30 px. El otro tráfico
  en tierra a menos de 4 km del aeródromo también se dibuja en 3D en todos los
  mapas (desde el 28 de diciembre de 2026, rama `feat/trafico-tierra-3d`, sin
  desplegar; antes, solo en el Mapa de posiciones), y la etiqueta, el anillo «est.» y la placa «Demo»
  siguen sobre el modelo.
- **Un solo reloj.** El 3D se alimenta de las mismas escrituras del tráfico
  que el 2D, en el bucle de cuadros de M6: no añade ninguna lectura
  ([`aircraft3d.js`](../../frontend/private-web/src/features/maps/core/aircraft3d.js)).
  Un clic elige primero lo que hay en 3D bajo el puntero.
- **Fluidez y fallos.** Si los cuadros se vuelven lentos, el regulador quita
  sombras y líneas, baja la densidad de píxeles y, al final, pausa el 3D con
  «Pausamos la vista 3D para que el mapa siga fluido.» y «Volver a 3D»;
  mientras se sigue un vuelo nunca lo pausa. Si el 3D no puede dibujarse, los
  aviones vuelven al 2D con su aviso. Tras una pérdida del contexto WebGL los
  modelos vuelven solos.
- **Laboratorio.** Cuatro escenas 3D (`ramp-3d-parked`, `ramp-3d-selected`,
  `airfield-3d-final` y `ramp-3d-night`) y su especificación visual,
  `map-lab.aircraft3d.spec.mjs`.

Límites: no se midió el presupuesto de cuadros en una GPU integrada; las
capturas se revisaron en local, con WebGL por software y datos sintéticos.
Nada de esto acredita un despliegue ni una revisión visual en el VPS.

## Ruta prevista, «Seguir en 3D» y posiciones reales (CN-29 a CN-31)

Posterior al commit verificado de esta nota: esta sección describe el PR de la
caja negra del 24 de noviembre de 2026 (CN-29, CN-30 y CN-31), en revisión. Las
decisiones, la causa del fallo de la ruta y la medición están en la
actualización del 24 de noviembre de 2026 «CN-29 a CN-31» de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).

- **Ruta prevista de un vuelo real (CN-29).** Un avión en el aire que vuela
  fuera de su plan ya no se une al plan con un tramo perpendicular ni dibuja
  sus esquinas: su ruta prevista sale de donde está, con su rumbo, y entra
  suave en la final de la pista en uso
  ([`pathBuilder.js: interceptPath`](../../frontend/private-web/src/features/maps/kinematics/pathBuilder.js),
  [`flightRoute.js`](../../frontend/private-web/src/features/maps/kinematics/flightRoute.js)).
  Mientras hay un avión elegido, las estelas de los otros vuelos de AVIAM se
  ocultan y las del otro tráfico se atenúan. En Aproximación y Aeródromo los
  rótulos de los vuelos de AVIAM ya no se pisan entre sí (primero el elegido,
  luego los que vuelan); en Rampa se dibujan siempre.
- **«Seguir en 3D» (CN-30).** El bloque de datos ofrece «Seguir en 3D» junto a
  «Seguir». La cámara gira alrededor del avión, que queda en el centro a su
  altura
  ([`orbitCamera.js`](../../frontend/private-web/src/features/maps/kinematics/orbitCamera.js)):
  «Persecución» (detrás; un giro de la persona se mantiene relativo al rumbo
  del avión), «Lateral», «Desde arriba», «Desde la torre» (posición aproximada
  de la torre de Punta Cana) y «Órbita libre» (rumbo fijo). Arrastrar gira e
  inclina alrededor del avión, la rueda o el pellizco acercan, y arrastrar ya
  no deja de seguir; se deja de seguir con «Dejar de seguir», Esc o eligiendo
  otra cosa, y la cámara vuelve a donde estaba. El panel lateral
  ([`Follow3dPanel.jsx`](../../frontend/private-web/src/features/maps/ui/Follow3dPanel.jsx))
  muestra la cámara (vistas, botones de girar, inclinar y acercar, también
  manteniéndolos pulsados, «Restablecer cámara» y «Girar automáticamente»), el
  vuelo (ruta, altitud, velocidad, régimen vertical, rumbo, transpondedor,
  distancia y llegada a Punta Cana, fase) y, para un vuelo de AVIAM, su
  operación (código, estado, posición, horas, demora, hitos y, en la consola,
  agentes y servicios). Está en Panorama, Monitoreo, Mapa de posiciones y el
  laboratorio. Con el avión en el aire, la cámara no baja de 62° de
  inclinación cuando el avión está muy por encima de ella (en crucero,
  «Desde arriba» se ve a 62°, no en vertical), porque por debajo de 60° el
  mapa pedía teselas de todo el suelo bajo la cámara y la pestaña se colgaba;
  y el avión seguido y el tráfico a 10 km se siguen moviendo aunque el suelo a
  la vista quede lejos de ellos (QA-SEGUIR3D, 28 de noviembre de 2026, sin
  desplegar; ADR-0043).
  Desde el 29 de noviembre (QA-SEGUIR3D, sin desplegar; ADR-0043): con el panel
  abierto, el avión seguido queda en el centro del área que dejan libre los
  paneles, nunca debajo del panel de seguimiento, y en Monitoreo el bloque de
  datos acoplado se oculta mientras el panel está abierto; un doble clic sobre
  otro avión pasa a seguirlo en 3D; una página recargada con `follow=1` sigue
  el vuelo y, si el tráfico no lo dibuja, dice «El vuelo elegido no tiene
  posición en el mapa: se seguirá en cuanto la tenga.»; cambiar el tema no
  deja de seguir; mientras se sigue en 3D ninguna vista del riel aparece
  pulsada, y el botón del panel se llama «Restablecer cámara» para no
  confundirse con «Restablecer vista» del riel. Además (sin desplegar;
  ADR-0043), el mapa precalienta en tiempo libre, en cuanto queda en reposo,
  los programas de MapLibre de su estilo y el cielo, y los modelos 3D de hasta
  cuatro tipos en pantalla (el del avión elegido primero), con sus programas y
  las texturas de librea ya en la GPU, así que entrar en «Seguir en 3D» no
  compila ni prepara nada (en la GPU Intel del dueño, la tarea más larga al
  entrar bajó de 212-279 ms a 51-62 ms). En el globo de Monitoreo los
  programas de MapLibre no se precalientan. En «Muy cerca» las luces son un
  punto con un halo tenue; el panel marca «est.» las lecturas estimadas y
  nombra la aerolínea como el inspector. También desde el 29 de noviembre (sin
  desplegar; ADR-0043), mientras se sigue un avión en 3D, un vigilante baja la
  calidad en el acto ante una tarea larga o un cuadro de 180 ms o más, o ante
  dos cuadros seguidos de más de 100 ms; con movimiento reducido solo atendía
  a las tareas largas, y desde «Siempre fluido» (9 de diciembre de 2026) oye
  también los cuadros. El orden es: modelo L1 en vez del L2, modelos en
  Lambert en vez de PBR, sin sombras ni líneas de caída, sin cielo,
  `pixelRatio` 1 y menos teselas. La
  calidad se recupera poco a poco cuando sobra margen. El panel avisa «Calidad
  3D reducida para mantener la fluidez.», con «Restaurar». En una GPU integrada
  (Intel UHD o similar) el seguimiento arranca con el L2 en Lambert y, si no
  alcanza la fluidez, cede el modelo al final (27 de diciembre de 2026, «La
  carga de los modelos»); fuera del seguimiento esa GPU dibuja los modelos en
  Lambert. El paso a Lambert (y la vuelta a PBR) espera a que
  sus programas estén compilados: ningún cuadro se detiene a compilar (Modelos
  3D v2, 16 de diciembre de 2026, rama `feat/modelos-v2-render`, sin
  desplegar; antes la GPU integrada arrancaba con el L1 y `pixelRatio` 1).
  Las lecturas del panel se refrescan cuatro veces por segundo.
  Al seguir en la rampa, los demás aviones se siguen dibujando; antes
  desaparecían y el doble clic no tenía a qué apuntar. Si el avión está a más
  de 5 km, la cámara salta a la órbita sin el vuelo de entrada, porque ese
  vuelo cancelaba teselas en cada cuadro y trababa la página. Una prueba del
  laboratorio en la GPU real recorre todo el seguimiento sin tareas de más de
  200 ms: en tierra, doble clic, todas las vistas, crucero, «Desde arriba» y
  salida. En la versión del VPS, «Desde arriba» en crucero colgaba la página
  unos 24 s (ADR-0043, nota «Seguir en 3D sin congelarse», sin desplegar).
- **Aviones 3D detallados.** El avión seguido (y el elegido de cerca) se dibuja
  con un modelo propio, hecho en el navegador con las medidas reales de su
  tipo, con la librea de su aerolínea (colores de marca y su nombre y código
  escritos con nuestra tipografía; un espacio vacío para un logo con licencia)
  y con la actitud de sus datos: altura sobre la pista, cabeceo, alabeo en los
  virajes y tren a la vista cerca del suelo
  ([`aircraftDetail.js`](../../frontend/private-web/src/features/maps/aircraft/aircraftDetail.js),
  [`liveries.js`](../../frontend/private-web/src/features/maps/aircraft/liveries.js),
  [`attitude.js`](../../frontend/private-web/src/features/maps/aircraft/attitude.js)).
  Se dibuja en 3D aunque el regulador pause el 3D del resto.
- **Posiciones reales (CN-31).** Una señal nueva del avión se mezcla en 1,5 s
  y en tierra se prolonga como mucho 3 s. Un avión real en tierra nunca se
  mueve por una ruta de rodaje estimada: sin señal se queda donde lo dio la
  última, atenuado. Un vuelo de AVIAM detenido en una posición se coloca en su
  punto de estacionamiento con su rumbo; con los calzos (BLOCK_ON) de la tablet
  y sin señal se queda en su posición asignada, «calzos registrados por
  AVIAM»; detenido en otra posición, se ve donde está y su rótulo dice
  «B22≠B21». Una salida espera en su posición hasta moverse o hasta el push-back
  de la tablet. El servidor lee además un círculo de 5 NM alrededor de Punta Cana
  cada 3 s mientras alguien mira el mapa (solo contra adsb.fi, 0,4 peticiones
  por segundo en total), y la web pregunta cada 5 s mientras ve esas
  posiciones; el contrato de la API no cambia y la consola queda en 22
  peticiones por minuto en reposo y 37 en el minuto demo, bajo el límite de
  40. Desde el 10 de diciembre de 2026 (sin desplegar) el avión se dibuja unos
  segundos detrás de sus señales y la web pregunta cada 2 s: ver
  [Reproducción exacta del tráfico real](#reproducción-exacta-del-tráfico-real-10-de-diciembre-de-2026).
- **Laboratorio y pruebas.** Escenas `approach-live-offplan` (AA465 fuera de su
  plan) y `airfield-3d-replay` (una visita real reproducida desde sus señales
  cada 3 s, datos inventados), con
  [`map-lab.follow3d.spec.mjs`](../../frontend/private-web/tests/visual/lab/map-lab.follow3d.spec.mjs).
  En Chrome sin GPU (SwiftShader), los mapas siguen dentro de
  los objetivos de CN-18 (60 y 70 cuadros por segundo en las escenas de
  medición, sin saltos); seguir en 3D dibuja la escena inclinada en cada
  cuadro, a unos 8 cuadros por segundo con dibujo por software, sin bloquear
  el hilo principal.
- **Queda pendiente.** Los modelos 3D de Flightradar24 / FlightGear (GPL-2.0)
  no se integraron: la descarga quedó bloqueada por los permisos de la sesión,
  son glTF 1.0 (three 0.187 lee solo glTF 2.0), añadirían unos 37 MB a la
  imagen y la licencia copyleft requiere confirmación del dueño (M5 lo cambió
  después: ver la sección siguiente). La posición de
  la torre es aproximada. Nada de esto acredita un despliegue ni una medición
  en el VPS.

## Modelos 3D de terceros, libreas y «Créditos y licencias» (M5)

Posterior al commit verificado de esta nota: esta sección describe la rama
`feat/occ-modelos-3d` del plan de mapas (M5), en revisión y sin desplegar. Las
decisiones están en la actualización del 27 de noviembre de 2026 «M5: modelos
3D de terceros con licencia GPL» de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md), que revierte «no se
usan modelos de terceros» para los modelos 3D.

- **Modelos.** 22 tipos con modelo GPL en glTF 2.0, servidos por la propia
  aplicación desde
  [`public/models/aircraft/`](../../frontend/private-web/public/models/aircraft/manifest.json),
  cada uno como archivo aparte con su `LICENSE`, su `NOTICE.md` (origen,
  autoría y cambios del 2026-11-27) y su `SOURCE.md` (fuentes fijadas y orden
  de reconstrucción). Vienen de fr24-3d-models (Aleksei Kalmykov /
  Flightradar24, conversión de mbr1376), FlightAirMap-3dmodels (Ysurac) y
  REXO-77/737-MAX, con modelos de FlightGear / FGMEMBERS en su origen; el AT76
  conserva aparte su GPL-3.0. Los rehace
  [`build-aircraft-models.mjs`](../../frontend/private-web/scripts/models/build-aircraft-models.mjs)
  de forma reproducible. El B763, los tipos sin modelo y los modelos que aún
  cargan siguen con el modelo propio procedural, y el tráfico lejano también.
  (Sustituido en «Modelos 3D v2»: con la PR 7, abajo, el B763, el B190 y el
  CL35 tienen modelo propio dibujado por código.)
- **Niveles y carga.** `GLTFLoader` va en el trozo perezoso de three
  ([`gltfModels.js`](../../frontend/private-web/src/features/maps/aircraft/gltfModels.js)).
  L1 entra cuando un tipo se ve grande (unos 17 de zoom para un A320) y L2 en
  el avión seguido. Sin Draco, meshopt, KTX2 ni `blob:`: la CSP no cambia.
- **Libreas.** Son de ELEVANT: un sombreador pinta las zonas del modelo con los
  colores de
  [`liveries.js`](../../frontend/private-web/src/features/maps/aircraft/liveries.js)
  y escribe el nombre con Manrope (OFL)
  ([`liveryMaterial.js`](../../frontend/private-web/src/features/maps/aircraft/liveryMaterial.js)).
  Doce aerolíneas llevan en la deriva su logotipo de texto de Wikimedia
  Commons, de dominio público por no alcanzar el umbral de originalidad y
  marca de su titular, en un solo color, como uso demostrativo y sin
  afiliación
  ([`logos/README.md`](../../frontend/private-web/public/models/liveries/logos/README.md));
  las demás, su código IATA. El tren es el procedural de la app. Solo los
  aviones de AVIAM llevan librea; el resto del tráfico conserva su color tenue
  y el elegido su acento, y la leyenda lo dice en 3D (nota del 28 de noviembre
  en ADR-0043). En L1 las sombras siguen con el modelo procedural.
- **Sombreado (Modelos 3D v2, 16 de diciembre de 2026, rama
  `feat/modelos-v2-render`, sin desplegar).** Los modelos L1 y L2 se dibujan
  con el material PBR de three (`MeshStandardMaterial`) con la misma librea:
  la pintura es un barniz brillante, el cristal de la cabina casi un espejo y
  las partes oscuras metal gastado. Reflejan un cielo de tres bandas (cénit,
  horizonte y suelo) con los colores del cielo del mapa en su tema y su hora, a
  media saturación
  ([`skyLight.js`](../../frontend/private-web/src/features/maps/aircraft/skyLight.js));
  no hay mapa de entorno (ni PMREM ni RoomEnvironment), así que la CSP no
  cambia. La capa usa el tone mapping Neutral de three con exposición 1, que
  solo moldea los materiales PBR de los modelos. Las luces, los halos, las
  etiquetas, las líneas, los anillos, las sombras, el tráfico procedural
  lejano, el nivel Lambert y el avión detallado procedural (el de los tipos
  sin modelo, o mientras su modelo carga) quedan fuera de él y conservan su
  color. El reflejo de los modelos usa el ojo real de cada cámara: la capa
  pone toda la transformación en la proyección y three apuntaba la vista al
  origen del marco, no al ojo. El avión detallado procedural no refleja el
  cielo y sigue con la vista de antes. La luz de noche sube un poco (1,9 →
  2,0); el sol de día sigue en 2,1, porque con 2,2 el nivel Lambert (el de
  una GPU modesta), que no pasa por el tone mapping, quemaba a blanco el
  lomo de los fuselajes blancos. Una prueba numérica sigue el camino de color de three
  y comprueba dos cosas. De día, el lado soleado de cada librea queda a menos
  de 6 (CIEDE2000) de su color de paleta. De noche, queda a menos de 6 del
  aspecto de antes. Nada de esto acredita una revisión visual en la GPU real
  ni un despliegue.
- **«Créditos y licencias».** Al final de la atribución de cada mapa OCC hay
  un enlace que abre un diálogo
  ([`MapCreditsDialog.jsx`](../../frontend/private-web/src/features/maps/ui/MapCreditsDialog.jsx),
  [`credits.js`](../../frontend/private-web/src/features/maps/core/credits.js)):
  cada modelo con su tipo, modelo base, autoría, fuente y commit, procedencia,
  licencia, «Modificado: 2026-11-27, ELEVANT / AVIAM», sus cambios y sus tres
  archivos; los logotipos con el aviso de marcas; y las fuentes de datos y
  teselas que ya acredita el mapa (OpenStreetMap, OpenFreeMap, OpenMapTiles,
  OurAirports, NASA GIBS, NOAA AWC, la tipografía y la fuente de los datos de
  aeronaves en pantalla). Se abre con clic, Enter o Espacio, conserva el foco
  dentro, se cierra con Esc y devuelve el foco al enlace; lee sus dos archivos
  la primera vez que se abre.
- **Límites.** Donde la deriva del modelo es más baja que la altura publicada
  (B788/B789, A33x, CRJ9), la holgura al suelo es estimada; los pozos del tren
  principal del 737 MAX (REXO) se ven abiertos de lado con el tren recogido.
  Nada de esto acredita un despliegue ni una revisión visual en el VPS.
- **Integración con M2, M4, M8 y M9 (28 de noviembre de 2026).** Una sola
  paleta de librea
  ([`liveries.js`](../../frontend/private-web/src/features/maps/aircraft/liveries.js):
  `liveryPaint`) pinta el modelo procedural por zonas y el modelo glTF L1. En
  el Mapa de posiciones todos los aviones 3D menos el elegido llevan librea,
  el otro tráfico en tierra cercano incluido, y la leyenda lo dice; en las
  demás pantallas solo los de AVIAM. Las instancias L1 se mueven con la capa
  animada, llevan la sombra de contacto y no se dibujan en el globo por
  debajo del zoom de Mercator. Ver la nota del 28 de noviembre «Integración
  de los modelos 3D (M5)» de
  [ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).
- **Teclado, idioma y créditos (29 de noviembre de 2026, rama
  `fix/occ-qa-transversal`, sin desplegar).** La atribución usa un solo
  separador, « | », y nombra OpenStreetMap una vez; «Créditos y licencias»
  incluye el radar. Al cambiar de idioma, el mapa abierto traduce sus controles
  y sus créditos sin arrancar de nuevo. Cada mapa con riel ofrece, antes del
  lienzo, «Ir a los controles del mapa», y el riel va primero entre sus hijos.
  Ver la nota del 29 de noviembre de
  [ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md).

## Modelos 3D v2 (en curso)

Posterior al commit verificado de esta nota: esta sección describe las ramas
`feat/modelos-v2-contrato` (PR 1), `feat/modelos-v2-render` (PR 2, apilada
sobre la PR 1), `feat/modelos-v2-cabina` (PR 3, apilada sobre la PR 2),
`feat/modelos-v2-formato` (PR 4, apilada sobre la PR 3),
`feat/modelos-v2-lote1` (PR 5, lote 1, apilada sobre la PR 4),
`feat/modelos-v2-lote2` (PR 6, lote 2, apilada sobre la PR 5) y
`feat/modelos-v2-cierre` (PR 7, apilada sobre la PR 6) del
plan «Modelos 3D v2» aprobado el 16 de diciembre de 2026, en revisión y sin
desplegar. Las decisiones están en la
actualización del 16 de diciembre de 2026 «Modelos 3D v2» de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).

- **Estado.** En `Development` los mapas siguen leyendo los 22 modelos v1 de
  M5 y su `manifest.json`
  ([`gltfModels.js`](../../frontend/private-web/src/features/maps/aircraft/gltfModels.js)).
  La PR 1 sola no cambia nada visible; la pintura con reflejos y las sombras
  según el sol son de la PR 2 y las ventanillas, puertas, juntas y la
  matrícula pintadas de la PR 3 (las dos, abajo). Con la PR 4 (abajo) los
  mapas de su rama leen el manifiesto v2 de los 22 tipos en GLB, mueven las
  partes y muestran las luces del modelo (en la PR 4 solo el A320 las trae); con la PR 5
  (lote 1, abajo) los 16 tipos de pasillo único y regionales son modelos
  reales o ajustados de FlightGear con su tren, partes y luces, y con la PR 6
  (lote 2, abajo) lo son los 32 tipos del contrato. La PR 7 (abajo) dibuja por
  código el B763, el B190 y el CL35 y retira la ruta v1.
- **Contrato.**
  [`modelContract.js`](../../frontend/private-web/src/features/maps/aircraft/modelContract.js),
  un módulo puro que leen la app y `scripts/models`, fija los 32 tipos que
  tendrán modelo, los presupuestos (L1 de hasta 20 000 triángulos en una
  primitiva para el tráfico; L2 de hasta 150 000 solo para el avión seguido),
  los GLB nombrados por su SHA-256 (`l1|l2.<12 hex>.glb`), el atributo por
  vértice `_DETAIL` (oclusión, parte, superficie y zona de librea), los
  metadatos `asset.extras.occ` (marco de la librea, partes, luces y puertas) y
  el manifiesto v2, que un runtime v1 rechaza. Un GLB de prueba determinista
  ([`occ-v2-fixture.glb`](../../frontend/private-web/tests/fixtures/models/occ-v2-fixture.glb),
  rehecho por
  [`build-fixture.mjs`](../../frontend/private-web/scripts/models/build-fixture.mjs))
  lo ejercita.
- **Cabinas.**
  [`cabinLayouts.js`](../../frontend/private-web/src/features/maps/aircraft/cabinLayouts.js)
  guarda puertas, ventanillas y matrícula de 32 tipos de ala fija, con la cita
  del documento público de planificación de aeropuertos donde se leyó y
  «estimado» (±0,3 m) en los demás. La pinta la PR 3 (abajo).
- **Caché de `/models`.** El proxy ya no corre en `/models`
  ([`proxy.js`](../../frontend/private-web/proxy.js)); sus cabeceras salen de
  [`next.config.mjs`](../../frontend/private-web/next.config.mjs). Todo
  `/models` se revalida (`no-cache`, con ETag) en lugar del `no-store` de
  antes, con `nosniff`, `Cross-Origin-Resource-Policy: same-origin`, una CSP
  que lo bloquea todo, `X-Frame-Options: DENY` y `Referrer-Policy:
  no-referrer`. Los GLB con hash salen como `model/gltf-binary` (comprimible) y
  se guardan un año (`immutable`); `LICENSE` sigue en texto plano. Los
  archivos v1 que se sirven hoy solo pasan de `no-store` a `no-cache`.
- **Pruebas.** `modelContract.test.js`, `cabinLayouts.test.js`,
  `scripts/models/fixture.test.mjs` y
  [`nextConfig.test.js`](../../frontend/private-web/src/config/nextConfig.test.js).
  Nada de esto acredita un despliegue ni una revisión visual en el VPS.

### PR 2 · pintura con reflejos, tone mapping y sombras según el sol

Rama `feat/modelos-v2-render`, sin desplegar. Trabaja sobre los modelos de
hoy (L1 y L2 de M5 y el tráfico lejano procedural); las ventanillas y
puertas pintadas, las partes móviles y las luces reales llegan en las PR
siguientes.

- **Lo que ve el operador.** Los modelos L1 y L2 se ven como pintura con
  barniz: brillo del sol y reflejo de un cielo con los colores del cielo del
  mapa en su tema y su hora; el cristal de la cabina casi espeja y las partes
  oscuras parecen metal gastado. Los colores de cada librea siguen siendo los
  de su paleta (ver «Sombreado» en el bloque de M5). Las luces, los halos, las
  etiquetas, las líneas y las sombras conservan su color exacto.
- **Sombras según el sol.** De día la sombra de cada avión cae en el suelo
  en la dirección contraria al sol, con su cabeceo y su alabeo, y no recta
  hacia abajo: un punto a una altura h cae a h/tan(elevación) de su pie
  ([`instancePlan.js`](../../frontend/private-web/src/features/maps/aircraft/instancePlan.js):
  `sunShadowMatrix` y `sunShadowPose`). Con el sol por debajo de 15° se
  proyecta como si estuviera a 15°, para que no salgan sombras de
  kilómetros; de noche (sol por debajo de 3°) o sin sol vuelve a caer recta,
  como antes. La sombra del avión seguido o elegido se dibuja en dos pasadas
  de la misma geometría (primero solo profundidad y luego el color donde esa
  profundidad coincide), así que oscurece cada píxel una sola vez aunque se
  solapen alas y fuselaje; se aclara al subir, hasta el 30 % de su oscuridad
  a 300 m sobre el campo, y se rehace en cada cuadro, también con movimiento
  reducido. La mancha de contacto bajo el avión sigue como en M4 y se dibuja
  antes. Las sombras del tráfico (L1 y lejanos) usan la misma proyección por
  avión, se rehacen cuando el avión o el sol se mueven, y siguen opacas en
  una sola pasada: al ser opacas no se oscurecen dos veces, y una segunda
  pasada costaría otra llamada de dibujo por tipo, así que no se aclaran con
  la altura. Por eso un avión del tráfico a más de 300 m sobre el campo no
  tiene sombra (`trafficShadowPose`): con el sol a 15° la de un avión a
  1 000 m caería opaca a unos 3,7 km. Tienen el mismo color que la sombra
  plana de antes: el shader las reconoce por su matriz aplastada
  (`isShadowInstance`) y las ilumina como una superficie que mira hacia
  arriba, porque three no admite cizalla en las normales de una instancia y
  la proyección inclinada las dejaba casi negras con triángulos claros.
  `stats().castShadows.elevationDeg` dice desde qué elevación se proyectan
  (`null`: recta hacia abajo).
- **Escalera de degradación de «Seguir en 3D».** Con una GPU normal el
  vigilante quita, en este orden: el L2 del avión seguido (`detail`), la
  pintura PBR (pasa a Lambert, `shading`), las sombras, el cielo, el
  `pixelRatio` y las teselas. Con una GPU integrada (desde el
  27 de diciembre de 2026): `shading`, `pixelRatio`, cielo, sombras, teselas y
  `detail`, y arranca con el primer paso dado. Con una GPU móvil o un
  renderizador por software: `detail`, `shading`, `pixelRatio`, sombras, cielo
  y teselas, y arranca con los dos primeros. El cambio de PBR a Lambert y la vuelta esperan a que sus
  programas estén compilados, así que ningún cuadro se detiene a compilar.
- **Estado.** Pruebas unitarias en verde (proyección, pose completa,
  desvanecido, las dos pasadas y la reescritura cuando el sol se mueve). No
  hay revisión visual en una GPU real ni prueba del laboratorio con
  Playwright de esta parte, y nada está desplegado.

### PR 3 · ventanillas, puertas, juntas y matrícula pintadas

Rama `feat/modelos-v2-cabina`, apilada sobre la PR 2, sin desplegar. Trabaja
sobre los modelos de hoy (L1 y L2 de M5) y el avión detallado procedural; el
formato v2, las partes móviles y las luces reales llegan en las PR
siguientes.

- **Lo que ve el operador.** En el tráfico en L1 y en el avión seguido
  aparecen las ventanillas de cada cubierta, las puertas y las salidas sobre
  el ala con su junta y su ventanilla, las puertas de bodega, juntas de panel
  suaves y, en los aviones que visten librea (los de AVIAM, y todos salvo el
  elegido en Mapa de posiciones), la matrícula del vuelo junto a la cola,
  legible desde los dos lados. De lejos las ventanillas se funden en una
  banda y luego desaparecen, y la matrícula se desvanece antes de que sus
  letras midan 4 píxeles, así que nada centellea. De noche las ventanillas
  brillan cálidas (desde la puesta del sol; no depende de AeroDataBox). El
  avión detallado procedural pinta lo mismo en su textura, sin el brillo de
  noche.
- **De dónde salen las medidas.**
  [`cabinLayouts.js`](../../frontend/private-web/src/features/maps/aircraft/cabinLayouts.js)
  (PR 1): estaciones de puertas de los documentos públicos de planificación
  de aeropuertos de Airbus y Boeing donde se pudieron leer, citados en cada
  tipo, y «estimado» (±0,3 m) en los demás; ventanillas y matrícula
  estimadas por familia.
- **Cómo se pinta.**
  [`cabinPaint.js`](../../frontend/private-web/src/features/maps/aircraft/cabinPaint.js)
  lo dibuja en el shader de los modelos con distancias con signo y `fwidth`,
  leyendo una textura pequeña con una fila por tipo que comparten todos los
  materiales: no hay programas ni llamadas de dibujo nuevas. Los L2 cuyo
  propio cristal ya trae las ventanillas de cabina (la familia A320, el 757,
  el 777, el 787 y el CRJ900) solo reciben pintadas las puertas, las salidas
  y las juntas, para que las ventanillas no salgan dobles.
- **La matrícula.** Sale del tráfico (también la del vuelo demo cuando su
  operación tiene una); no hay llamadas nuevas. Se normaliza (A–Z, 0–9 y
  guion, 8 caracteres como máximo) y sin matrícula no se pinta nada.
  [`registrationAtlas.js`](../../frontend/private-web/src/features/maps/aircraft/registrationAtlas.js)
  la escribe en un atlas de 1024 × 1024 con 128 casillas que se prestan por
  LRU; como máximo se escribe una matrícula nueva por cuadro y las demás
  esperan sin matrícula visible (primero la del avión seguido), y cada
  casilla nueva sube sola a la GPU (la primera subida a cada renderer, y la
  que sigue a un contexto restaurado, lleva el atlas entero). Con más de 128
  matrículas a la vez, las que sobran esperan. La tinta es oscura o clara
  según la pintura a la altura del centro de la matrícula, una sola para
  todas sus letras aunque crucen una franja.
  `stats().registrationSlots` dice cuántas casillas están prestadas.
- **Estado.** Pruebas unitarias en verde (cabina: puntos conocidos en los 32
  tipos; matrícula: LRU, límite por cuadro, normalización, que no se espeja
  en ningún lado e instancias sin matrícula), el laboratorio y el Mapa de
  posiciones con Playwright en los dos temas y una medida corta en la GPU real
  (RTX 3060 de portátil) sin caída de cuadros por la cabina ni tareas largas
  nuevas al seguir en 3D. Falta la revisión visual de una persona, y nada
  está desplegado.

### PR 4 · formato v2: tubería, partes móviles y luces del modelo

Rama `feat/modelos-v2-formato`, apilada sobre la PR 3, sin desplegar. Sin
cambios en la API, el esquema, el cliente compartido ni la CSP. Entrega el
formato v2 completo: la tubería, los 22 tipos en GLB con el A320 real, el
runtime que los carga, las partes móviles y las luces del propio modelo.

- **La tubería.**
  [`build-aircraft-models.mjs`](../../frontend/private-web/scripts/models/build-aircraft-models.mjs)
  hace cada tipo desde fuentes fijadas por commit y SHA-256
  ([`aircraft-sources.json`](../../frontend/private-web/scripts/models/aircraft-sources.json),
  bajadas o comprobadas con
  [`fetch-aircraft-sources.mjs`](../../frontend/private-web/scripts/models/fetch-aircraft-sources.mjs)).
  Las fuentes se leen como datos (XML y AC3D) y nada de ellas se ejecuta. Lee
  el exterior de un modelo de FlightGear como SimGear, lo cura (cada
  descarte con su regla en el NOTICE), convierte sus animaciones en las
  partes móviles del contrato y sus luces en las luces del contrato, hace el
  L2 y el L1, hornea la oclusión por vértice y escribe los GLB con hash,
  `entry.json`, `LICENSE`, `NOTICE.md` y `SOURCE.md`;
  [`assemble-manifest.mjs`](../../frontend/private-web/scripts/models/assemble-manifest.mjs)
  arma el manifiesto v2. `--check-determinism` y `--check-published`
  comprueban que los mismos datos dan los mismos bytes y que lo publicado es
  lo que hacen los scripts hoy.
- **Los modelos.** Los 22 tipos de M5 pasan a GLB v2 (15 931 068 B en total)
  y se borran los `.gltf`/`.bin` de v1. Por tipo, desde el manifiesto
  («Proxy»: dibujado con el modelo de un tipo hermano):

| Tipo | Fuente (rol modelo) | Licencia | Triángulos L1 | Triángulos L2 | Bytes | Partes | Luces | Proxy |
| --- | --- | --- | ---: | ---: | ---: | --- | ---: | --- |
| A20N | Ysurac/FlightAirMap-3dmodels | GPL-2.0-only | 18 318 | 23 056 | 912 196 | 0 | 0 | sí |
| A21N | Ysurac/FlightAirMap-3dmodels | GPL-2.0-only | 18 539 | 25 550 | 956 768 | 0 | 0 | sí |
| A319 | Ysurac/FlightAirMap-3dmodels | GPL-2.0-only | 18 209 | 22 245 | 893 424 | 0 | 0 | no |
| A320 | legoboyvdlp/A320-family | GPL-2.0-only | 14 691 | 101 109 | 2 958 020 | 61 (2 giran) | 16 | no |
| A321 | Ysurac/FlightAirMap-3dmodels | GPL-2.0-only | 18 425 | 25 550 | 955 852 | 0 | 0 | no |
| A332 | Ysurac/FlightAirMap-3dmodels | GPL-2.0-only | 17 648 | — | 369 488 | 0 | 0 | no |
| A333 | Ysurac/FlightAirMap-3dmodels | GPL-2.0-only | 17 372 | — | 362 904 | 0 | 0 | no |
| A339 | Ysurac/FlightAirMap-3dmodels | GPL-2.0-only | 17 702 | — | 368 756 | 0 | 0 | sí |
| AT76 | Ysurac/FlightAirMap-3dmodels | GPL-3.0-only | 19 511 | 24 882 | 912 984 | 0 | 0 | no |
| B38M | REXO-77/737-MAX | GPL-2.0-only | 15 722 | 25 983 | 1 027 432 | 0 | 0 | sí |
| B39M | REXO-77/737-MAX | GPL-2.0-only | 15 698 | 25 983 | 1 027 596 | 0 | 0 | no |
| B737 | mbr1376/fr24-3d-models | GPL-2.0-only | 14 230 | — | 273 212 | 0 | 0 | sí |
| B738 | mbr1376/fr24-3d-models | GPL-2.0-only | 14 230 | — | 273 172 | 0 | 0 | no |
| B739 | mbr1376/fr24-3d-models | GPL-2.0-only | 14 230 | — | 273 320 | 0 | 0 | sí |
| B752 | Ysurac/FlightAirMap-3dmodels | GPL-2.0-or-later | 19 133 | 33 454 | 1 090 912 | 0 | 0 | no |
| B772 | mbr1376/fr24-3d-models | GPL-2.0-only | 17 329 | — | 350 524 | 0 | 0 | sí |
| B77W | mbr1376/fr24-3d-models | GPL-2.0-only | 17 661 | — | 357 292 | 0 | 0 | no |
| B788 | Ysurac/FlightAirMap-3dmodels | GPL-2.0-only | 13 884 | — | 399 252 | 0 | 0 | no |
| B789 | Ysurac/FlightAirMap-3dmodels | GPL-2.0-only | 13 882 | — | 397 496 | 0 | 0 | sí |
| CRJ9 | Ysurac/FlightAirMap-3dmodels | GPL-2.0-or-later | 13 755 | — | 277 504 | 0 | 0 | no |
| E190 | Ysurac/FlightAirMap-3dmodels | GPL-2.0-only | 19 997 | 20 165 | 746 400 | 0 | 0 | no |
| E195 | Ysurac/FlightAirMap-3dmodels | GPL-2.0-only | 19 999 | 20 165 | 746 564 | 0 | 0 | sí |

- **Qué es real.** Solo el A320 (`legoboyvdlp/A320-family`, GPL-2.0-only):
  tren, flaps, slats, spoilers, reversas y fans como partes (61, 2 giran) y
  16 luces. Su receta mueve cinco piezas del tren (la riostra de nariz, los
  tirantes laterales y los de bloqueo, que FlightGear anima con
  `locked-track`) con la parte de otra pieza (`ride`), así que con el tren
  arriba ya no sobresalen (antes hasta 0,44 m). Los otros 21 siguen siendo equivalentes a v1: la misma geometría
  en GLB con `_DETAIL` y oclusión, sin partes ni luces propias; su tren lo
  pone la app y sus luces son las estimadas por código. Los modelos reales
  de los demás tipos llegan con las PR 5 y 6.
- **Runtime v2.**
  [`gltfModels.js`](../../frontend/private-web/src/features/maps/aircraft/gltfModels.js) lee el manifiesto schema 2 sin caché
  y lo valida (un v1 o uno roto dibujan por código y se releen a los 60 s),
  comprueba tamaño y SHA-256 de cada GLB antes de parsearlo, valida
  `asset.extras.occ` y une las primitivas en una geometría indexada con
  `_detail` en tareas idle de 8 ms como mucho. El material
  ([`liveryMaterial.js`](../../frontend/private-web/src/features/maps/aircraft/liveryMaterial.js)) toma de `_DETAIL` la clase de
  superficie, la zona de la librea y la oclusión horneada. El avión seguido
  pide y muestra primero su L1, y solo cuando el L1 ya se ve pide el héroe
  (L2), que lo sustituye al estar listo. Antes los dos se pedían juntos y, en
  frío, el L2 retenía al L1 y se veía el modelo por código de 0,6 a 0,9 s. Un
  héroe ya hecho se ve al instante. Los créditos y la galería del
  laboratorio salen del manifiesto v2.
- **Tren de la app.** (Retirado en la PR 7 para los modelos: el contrato solo
  admite `gear: "model"`. Sigue vigente para el avión procedural.) Los tipos
  con `gear: "app"` y el avión procedural
  cuelgan el tren del ala y la panza reales:
  [`gearAnchor.js`](../../frontend/private-web/src/features/maps/aircraft/gearAnchor.js)
  mide la cara inferior de la malla sobre cada pata y ancla allí su tope (o
  la corre hacia la raíz del ala, sobre el pozo, si el ala real no está
  encima). Antes salía del ala estimada con las medidas del tipo y la pata
  quedaba flotando. La medida se hace una vez al cargar el modelo, en su
  propia tarea idle. Cada pata tiene amortiguador con pistón cromado, tirante
  lateral (o de arrastre en la de nariz) anclado también a la malla, eje y
  bujes de otro tono en las ruedas, con proporciones del tipo. Se recoge
  como antes. Para cada tipo y nivel con `gear: "app"`, y para cada avión
  procedural, el tope de cada pata queda a menos de 5 cm de la malla.
- **Partes móviles.** El sombreador de vértices de la misma cadena mueve cada
  vértice con su parte
  ([`partsTexture.js`](../../frontend/private-web/src/features/maps/aircraft/partsTexture.js), una textura de floats por
  modelo) según los motores de su avión: tren, flap, spoiler, reversa y giro
  por instancia, sin llamadas de dibujo ni programas nuevos. Los fans giran
  con la velocidad visual limitada (sin efecto estroboscópico) y arrancan y
  se detienen sin saltos. Contra la aritmética de la tubería, en el A320
  real: menos de 1 mm en las 32 muestras de cada cadena y menos de 0,1 mm de
  la interpolación del navegador; entre muestras, una esquina de las claves
  se redondea hasta 4,5 mm. El reposo es la identidad.
- **Curvas por fase.** [`attitude.js`](../../frontend/private-web/src/features/maps/aircraft/attitude.js) cambia el tren
  binario por curvas suaves: tren unos 9 s (abajo por debajo de 610 m al
  aproximar, arriba pasados 25 m tras despegar), flaps 0,35 al rodar a
  despegar y 0,3 / 0,6 / 1,0 al aproximar, spoilers al tocar pista,
  reversas solo en jets por encima de 30 m/s en el aterrizaje y motores que
  arrancan y se detienen con rampa. Luces de aterrizaje, rodaje y logo
  por fase. La cabina atenuada para despegar y aterrizar está pendiente:
  la fase calcula su bit, pero el material todavía no lo lee y el brillo
  de las ventanillas depende solo de la hora. Todo se mueve cada frame, también con movimiento
  reducido.
- **Luces del modelo.** [`aircraftLights.js`](../../frontend/private-web/src/features/maps/aircraft/aircraftLights.js) dibuja
  destellos aditivos sin tone mapping donde el modelo pone sus luces
  (navegación, beacon y strobe con su parpadeo; aterrizaje, rodaje y viraje
  solo dentro de su cono) y, de noche, charcos de luz en el suelo, desde el
  27 de diciembre de 2026 solo para el avión seguido o elegido. El avión seguido usa las luces de su modelo; los
  tipos sin luces propias conservan las estimadas por código.
- **Laboratorio.** `window.__occMapLab.setPartsOverride(...)` fuerza tren,
  flaps, spoilers, reversas, giro y luces; la escena
  `airfield-3d-models-night` es la galería de noche, y
  [`map-lab.models.spec.mjs`](../../frontend/private-web/tests/visual/lab/map-lab.models.spec.mjs)
  saca por tipo una segunda hoja de contacto (tren abajo y flaps, tren en
  tránsito, limpio y de noche) en la carpeta de `OCC_MODELS_SHOTS`.
  `stats()` suma `heroTriangles`, `parts`, `pools` y `flares`.
- **Cómo reconstruir.** Desde `frontend/private-web` y siempre con el
  cerrojo de comandos pesados (`pesado.mjs`):
  `fetch-aircraft-sources.mjs --root <fuentes> --check`,
  `build-aircraft-models.mjs <fuentes> --only A320 --check-determinism` (y
  `--check-published`), `assemble-manifest.mjs`, y las pruebas de
  `scripts/models` y `src/features/maps` con vitest.
- **Pendiente.** En tránsito, los tirantes del A320 que montan en otra pieza
  se mueven con ella y no se doblan como en FlightGear. Faltan las fuentes
  legacy v1 en
  `models-src/v2`, y `--check-published` solo se corrió para el A320.
- **Estado.** Pruebas de la tubería y de los mapas en verde, el manifiesto
  re-armado da los mismos bytes y el A320 se construye de forma
  determinista. Nada está desplegado ni revisado en una GPU real.

### PR 5 · lote 1: pasillo único y regionales

Rama `feat/modelos-v2-lote1`, apilada sobre la PR 4, en revisión y sin
desplegar; el detalle está en la sección «PR 5» de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md). Cambia los modelos
equivalentes a v1 de los tipos de pasillo único y regionales por los reales o
ajustados que eligió el dueño el 19 de diciembre de 2026: 16 tipos, con DH8D
y BCS3 nuevos en el manifiesto (24 tipos). Se hizo en tres carriles (familia
A320, Boeing y regionales) integrados en esta rama con cherry-pick; el
manifiesto se rearmó con `assemble-manifest.mjs`. Sin cambios en la API, el
esquema, el cliente compartido ni la CSP; en el runtime solo cambian la
medida de las ventanillas propias (por el B739) y la cámara libre del
laboratorio.

| Tipo | Fuente (rol modelo) | Licencia | △ L1 | △ L2 | Bytes | Partes | Luces | Tren | Proxy |
| --- | --- | --- | ---: | ---: | ---: | --- | ---: | --- | --- |
| A319 | legoboyvdlp/A320-family (A320 acortado) | GPL-2.0-only | 14 692 | 101 109 | 2 959 104 | 61 (2 giran) | 16 | modelo | sí |
| A20N | legoboyvdlp/A320-family (A320neo) | GPL-2.0-only | 15 135 | 108 267 | 3 071 792 | 62 (2 giran) | 16 | modelo | no |
| A321 | legoboyvdlp/A320-family (A320 alargado) | GPL-2.0-only | 14 700 | 101 109 | 2 958 516 | 61 (2 giran) | 16 | modelo | sí |
| A21N | legoboyvdlp/A320-family (A320neo alargado) | GPL-2.0-only | 15 086 | 108 267 | 3 072 568 | 62 (2 giran) | 16 | modelo | sí |
| B737 | YV3399/737-800YV (737-800 acortado) | GPL-2.0-only | 17 621 | 76 945 | 1 859 564 | 41 (2 giran) | 12 | modelo | sí |
| B738 | YV3399/737-800YV | GPL-2.0-only | 17 614 | 77 239 | 1 865 012 | 41 (2 giran) | 12 | modelo | no |
| B739 | omega13a/737-Next-Generation + donantes de YV3399/737-800YV | GPL-2.0-only | 17 580 | 75 905 | 1 833 672 | 41 (2 giran) | 10 | modelo | no |
| B38M | naviat-dev/737-family (rama `fde`) | GPL-2.0-only | 16 095 | 56 252 | 1 685 616 | 27 (2 giran) | 10 | modelo | no |
| B39M | REXO-77/737-MAX | GPL-2.0-only | 14 683 | 42 599 | 1 485 668 | 46 (2 giran) | 15 | modelo | no |
| B752 | FGMEMBERS/757-200 (RB211) | GPL-2.0-or-later | 15 805 | 99 043 | 2 568 780 | 46 (4 giran) | 16 | modelo | no |
| CRJ9 | FGMEMBERS/CRJ700-family | GPL-2.0-or-later | 18 844 | 33 999 | 1 124 332 | 32 (2 giran) | 12 | modelo | no |
| E190 | YV3399/E-jet-family-YV | GPL-2.0-only | 19 986 | 72 940 | 1 624 320 | 19 (2 giran) | 12 | modelo | no |
| E195 | YV3399/E-jet-family-YV | GPL-2.0-only | 19 989 | 73 215 | 1 632 140 | 19 (2 giran) | 12 | modelo | no |
| AT76 | FGMEMBERS/ATR72 (ATR 72-500) | GPL-3.0-only | 19 541 | 31 427 | 1 035 892 | 14 (2 giran) | 10 | modelo | sí |
| DH8D | FGMEMBERS/Q400 | GPL-2.0-only | 18 379 | — | 333 432 | 20 (2 giran) | 12 | modelo | no |
| BCS3 | GodBoyBr/CSeries (CS300 + CS100 donante) | GPL-2.0-or-later | 18 224 | 30 460 | 1 049 668 | 25 (2 giran) | 9 | modelo | no |

- **Peso.** Los 16 tipos suman 30 160 076 B (L1 + L2). El manifiesto pasa de
  15 931 068 B (PR 4) a 35 782 732 B (34,13 MiB), 19 851 664 B más, dentro
  de los ~30 MiB del lote; quedan 45,9 MiB de los 80 MiB para los siete tipos
  reales que faltan.
- **Familia A320.** El A319, el A20N, el A321 y el A21N salen de la célula
  del A320 de `legoboyvdlp/A320-family` con su curación, su tren del modelo,
  sus partes y sus 16 luces (`A320_FAMILY` en
  [`recipes.mjs`](../../frontend/private-web/scripts/models/lib/recipes.mjs)).
  El A20N es el A320neo real (LEAP-1A, reversa de manga y fans que giran). El
  A319, el A321 y el A21N son ajustados (proxy con nota): la célula se acorta
  o se alarga con tapones de fuselaje
  ([`plugs.mjs`](../../frontend/private-web/scripts/models/lib/plugs.mjs))
  en las estaciones medidas sobre los fuselajes reales de FGMEMBERS, que son
  solo referencia. Fuera del fuselaje nada se estira: el ala, los motores y
  el tren se mueven enteros con su lado.
- **Boeing.** El B738, el B739, el B38M, el B39M y el B752 son modelos reales
  de FlightGear; el B737 es el 737-800 de YV3399 sin dos tramos de fuselaje
  (3,38 m delante del ala y 2,41 m detrás, `cuts`), con las puertas del
  737-700 que pinta la app. El B38M y el B39M vienen del modelo de
  omri_ha_muglob, sin licencia documentada: procedencia débil aceptada por
  AVIAM el 19 de diciembre, con la nota en su NOTICE. Las ventanillas del
  B739 son huecos sobre una franja de cristal por lado, y
  `modelHasCabinWindows` cuenta ahora también el cristal de los costados que
  abarca el 40 % del largo, así que la app ya no las dobla.
- **Lo que suma la tubería (Boeing).** Todo va en la receta, se cuenta en el NOTICE y
  tiene pruebas:
  - `strays`: quita astillas sueltas de una pieza.
  - `lights.objects`: pone luces en objetos del modelo (los billboards del
    757).
  - `scale`: la escala entera del 757, × 1,01936.
  - `poses.fillM`: cierra los pozos del tren del 757 en la comprobación del
    tren.
  - `addAnimations`: el B38M no retrae su tren de morro, así que la receta
    lo pliega 94° hacia delante.
  - `donors`: el 737-900 de omega13a lee de YV3399 las alas, la cola y el
    tren.
  - `lights.families` y `lights.add`: las luces de omega13a, más la de
    aterrizaje izquierda que SimGear sobrescribe.
  - `cuts`: retira tramos de fuselaje sin abrir la piel.
- **Regionales.** CRJ9, E190, E195 y AT76 sustituyen a sus modelos
  equivalentes a v1; DH8D (sin L2: su fuente curada no llega a 20 000 △) y
  BCS3 son nuevos. Los E-Jets se publican GPL-2.0-only, como permite la
  cláusula «or later», porque su README reconoce material del A320 de
  legoboyvdlp. El ATR 72-600 es un proxy del ATR 72-500, GPL-3.0-only y de
  una sola fuente. El A220-300 junta el fuselaje del CS300 con el ala, los
  motores, el tren y la cola del CS100 de `GodBoyBr/CSeries`, con
  procedencia débil aceptada y anotada en su NOTICE. Las ventanillas de los
  E-Jets y del A220-300 las pinta la app; la puerta delantera del Dash 8-400
  se hornea cerrada.
- **Recetas de los regionales.**
  [`recipes.mjs`](../../frontend/private-web/scripts/models/lib/recipes.mjs)
  suma lo que estas fuentes necesitan: `fit: 'length'` escala todo el modelo
  al largo del tipo (las fuentes medían del −2,1 % al +0,8 %); `span` estira
  el ala a la envergadura del tipo (solo el CRJ900, cuya fuente trae el ala
  del CRJ700); `lights.shift` y `lights.remove` mueven o quitan las luces que
  la fuente copió de un hermano o puso donde no hay avión; cada fuente puede
  tomar solo sus `objects` y moverse `offsetM` con sus animaciones (así se
  arma el A220-300); y `mergeSlides` une dos traslaciones seguidas cuando una
  pieza pasa de cuatro pasos (exacta abajo y arriba; en el tren del ATR se
  aparta como mucho 3 cm en tránsito). Todo queda contado en el NOTICE de
  cada tipo. El A320 se reconstruye con los mismos bytes.
- **Vista baja en el laboratorio.** La hoja de partes de
  `map-lab.models.spec.mjs` suma dos fotos desde un lado con el ojo a 1 m
  del suelo, bajo el ala, con el tren abajo y en tránsito, para ver el tren
  principal. `__occMapLab.lowSideView` libera la cámara como «Seguir en 3D»
  (85°, zoom 22, centro bajo el suelo) y la pone con
  [`lowSideCamera.js`](../../frontend/private-web/src/features/maps/lab/lowSideCamera.js);
  `null` devuelve los límites del mapa, y la hoja sube su recorte lo que
  la vista dice (`lowSideOffsetPx`) para que el avión quede centrado.
- **Pendiente.** Nada se revisó en una GPU real. La receta todavía no aplica
  `budgets`, que hace falta para bajar un héroe. Los tirantes del tren que
  montan en otra pieza no se doblan en tránsito como en FlightGear. Las
  variantes de motor PW1100G y V2500 no se construyen. Los tapones y tramos
  son estimados. La retracción del morro del B38M y la luz izquierda del B739
  son añadidos de ELEVANT. Las ventanillas del ATR se ven de día como manchas
  oscuras, y las del DH8D no se encienden de noche. La losa amarilla del
  DH8D, la luz del ala lejana dibujada sobre el avión en la vista baja y el
  charco de luz grande del CRJ9 y el DH8D siguen abiertos.
- **Revisión del laboratorio (21 de diciembre).** Las hojas del lote 1
  dejaron estas correcciones:
  - El tapón trasero del A321 y del A21N pasa a 19,10–19,60 m: el de
    21,60–21,66 m estiraba la cola del carenado ventral en una astilla.
  - El A220-300 vuelve a llevar `body.002` como pintura, porque su piel
    tiene un hueco en cada ventanilla y por ahí se veía el otro lado.
  - El cristal propio de la cabina (B737, B738, B739, B752 y CRJ9) se
    enciende de noche (`cabinOwnGlass` en `cabinPaint.js`).
  - Las luces de las puntas de ala del B39M van a la punta.
  - El BCS3 nombra su fuente una sola vez.
  - `lowSideView` devuelve los límites del mapa si falla.

  Cada corrección tiene su prueba, y las hojas de los tipos tocados se
  revisaron otra vez.
- **Estado.** `fetch-aircraft-sources.mjs --check` da los 249 archivos
  fijados por buenos y `--check-published` reconstruye los 24 tipos con los
  mismos bytes (137 archivos). Pruebas de `scripts/models` y
  `src/features/maps` en verde y lint de lo tocado. Nada está desplegado.

### PR 6 · lote 2: fuselaje ancho, aviación general y helicópteros

Rama `feat/modelos-v2-lote2`, apilada sobre la PR 5, en revisión y sin
desplegar; el detalle está en la sección «PR 6» de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md). Cambia los modelos
equivalentes a v1 de los siete tipos de fuselaje ancho que quedaban por los
reales o ajustados que eligió el dueño el 19 de diciembre de 2026 y suma ocho
tipos nuevos (A359, A388, B744, C172, B350, GLF5, AS50 y EC35). Con ella
tienen modelo los 32 tipos del contrato, todos con su propio tren. Sin cambios
en la API, el esquema, el cliente compartido ni la CSP. Se hizo en tres
carriles, integrados en esta rama; abajo está lo de cada uno.

| Tipo | Fuente (rol modelo) | Licencia | △ L1 | △ L2 | Bytes | Partes | Luces | Largo × envergadura × alto (m) | Tren | Proxy |
| --- | --- | --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| A332 | JMaverick16/Airbus_A330 (A330-200, Trent 772B) | GPL-2.0-only | 16 855 | 31 076 | 1 121 868 | 47 (2 giran) | 14 | 58,82 × 60,52 × 17,54 | modelo | no |
| A333 | JMaverick16/Airbus_A330 (A330-300, Trent 772B) | GPL-2.0-only | 16 893 | 31 282 | 1 126 404 | 47 (2 giran) | 14 | 63,66 × 60,63 × 16,95 | modelo | no |
| A339 | el A333 con el Trent × 1,21 y winglets de FGMEMBERS/A350XWB como sharklets | GPL-2.0-only | 17 040 | 32 486 | 1 145 460 | 47 (2 giran) | 14 | 63,66 × 64,00 × 16,95 | modelo | sí |
| A359 | FGMEMBERS/A350XWB (con su bogie) | GPL-2.0-or-later | 16 959 | 74 324 | 1 962 620 | 45 (2 giran) | 13 | 67,02 × 64,75 × 17,77 | modelo | no |
| A388 | FGMEMBERS/A380 (el de FGData, .ac y .3ds) | GPL-2.0-or-later | 16 346 | — | 407 792 | 63 (4 giran) | 14 | 72,72 × 79,45 × 24,07 | modelo | no |
| B772 | franck-vmd/Boeing-777-Flightgear (777-200) | GPL-2.0-only | 16 399 | 129 878 | 3 238 956 | 56 (4 giran) | 18 | 63,73 × 60,05 × 17,77 | modelo | no |
| B77W | franck-vmd/Boeing-777-Flightgear (777-300ER) | GPL-2.0-only | 16 358 | 128 604 | 3 237 008 | 56 (4 giran) | 18 | 73,86 × 64,02 × 17,75 | modelo | no |
| B788 | IskenderWang/787-family (787-8 GEnx) | GPL-2.0-only | 18 281 | 121 252 | 3 003 928 | 43 (2 giran) | 18 | 56,97 × 59,54 × 17,03 | modelo | no |
| B789 | IskenderWang/787-family (787-9 GEnx) | GPL-2.0-only | 18 274 | 121 802 | 3 016 424 | 43 (2 giran) | 18 | 62,75 × 59,54 × 17,03 | modelo | no |
| B744 | Gijsrooy/747-400 (CF6-80C2) | GPL-2.0-only | 19 993 | 24 090 | 886 520 | 47 (4 giran) | 16 | 70,66 × 65,16 × 19,44 | modelo | no |
| C172 | c172p-team/c172p | GPL-2.0-only | 19 992 | 30 346 | 959 828 | 2 (1 gira) | 8 | 8,28 × 11,00 × 2,71 | modelo (fijo) | no |
| B350 | FGMEMBERS/KingAir-350 (estado alfa) | GPL-2.0-or-later | 19 975 | 48 160 | 1 244 232 | 10 (2 giran) | 10 | 14,22 × 17,65 × 4,63 | modelo | no |
| GLF5 | FGMEMBERS/GulfstreamG550 (G550) | GPL-2.0-only | 14 352 | — | 399 224 | 13 (4 giran) | 8 | 29,39 × 28,50 × 7,66 | modelo | sí |
| AS50 | FGMEMBERS/AS350 (FGUK) | GPL-2.0-only | 14 740 | 35 479 | 1 347 440 | 2 (2 giran) | 4 | 12,94 × 10,79 × 3,33 | modelo (patines) | no |
| EC35 | FGMEMBERS/ec135 (Heiko Schulz) | GPL-2.0-only | 19 995 | 27 073 | 915 940 | 3 (3 giran) | 7 | 12,16 × 10,11 × 3,98 | modelo (patines) | no |

- **Peso.** Los 15 tipos suman 24 013 644 B. El manifiesto pasa de
  35 782 732 B (24 tipos) a 57 190 664 B (54,54 MiB, 32 tipos) y todo
  `public/models` ocupa 55,95 MiB de los 80 MiB. No hizo falta bajar ningún
  héroe.
- **Comprobación.** `--check-published` reconstruye los 32 tipos con los
  mismos bytes (190 archivos) y `--check-determinism` da dos construcciones
  idénticas de los 15.
- **Tren de la app.** Ningún tipo publicado lo pide ya; la PR 7 lo retira del
  contrato y del código.
- **Laboratorio.** Las hojas de contacto se repitieron con los tres carriles
  juntos en los 15 tipos y en seis del lote 1, sin defectos nuevos. La vista
  baja de la hoja de partes sirve sin cambios para los 15.
- **Pruebas.** 210 archivos y 2 374 pruebas de `scripts/models` y
  `src/features/maps` en verde, y lint. En una
  RTX 3060, seguir en 3D da 142 FPS (p95 de 9 ms) en los dos temas y el modelo
  detallado entra a los 183–349 ms, con el de lejos ya visible. A ojo nada se
  revisó en una GPU real.
- **Corrección del lote (23 de diciembre).** Una revisión del lote entero
  corrigió nueve tipos: las ventanas de la cabina de mando del 777 y del 747,
  que eran agujeros; los alerones interiores negros del 747; la parte
  delantera gris del capó del 777 y del 787; el pie del timón del B350; los
  carenados de las ruedas del C172; la salida sobre el ala del GLF5; y el
  nombre de la aerolínea del A388, el B77W, el B350 y el C172, que tapaban
  puertas o ventanillas. El A388 suma dos luces de aterrizaje en un sitio
  estimado. Los NOTICE de los 15 tipos llevan ya la fecha real de sus cambios
  (22 o 23 de diciembre) y el del C172, todos sus autores.
- **Pendiente del lote.** Las ruedas del tren de ala del A388 bajan de más en
  tránsito, por la animación de su fuente, y el acento de la deriva del C172
  hace un diente.

#### Los Airbus de fuselaje ancho

- **Peso.** Los cinco suman 5 764 144 B.
- **Procedencia.** La geometría de los A330 es de TheOmegaHangar, publicada
  bajo la GPL en FGMEMBERS/A330-200 y A330-300, que van como fuentes de
  procedencia; el modelo no lleva texturas. El A359 y el winglet que el A339
  toma del A350 tienen procedencia débil, aceptada por el dueño y anotada en
  su NOTICE. El A388 es el A380 de FGData; del A380-omega (aportes
  CC-BY-NC-3.0) no se usa nada.
- **Lo que suma la tubería.**
  - Un lector 3DS
    ([`threeds.mjs`](../../frontend/private-web/scripts/models/lib/threeds.mjs))
    para las piezas `.3ds` del A380. Solo lee datos y comprueba cada trozo
    contra los bytes.
  - `resize`: agranda unas piezas con sus partes (el Trent 7000 del A339).
  - `placeM`: encaja las piezas de una fuente donante en otro sitio (los
    sharklets del A339).
  - `hero: false`: deja solo el L1. El A388 tiene 20 127 △, apenas por
    encima del tope.
  - `poses.envelopeMarginM`: el margen de la comprobación del tren (las
    compuertas de morro del A359).

  Los 17 tipos FlightGear del lote 1 se reconstruyen con los mismos bytes.
- **Luces.** En el A359 se quitan las ocho luces de navegación falsas que
  dejan las fuentes Rembrandt, y se suman las de aterrizaje del morro y de
  las raíces del ala. En el A388 las luces blancas de las puntas son las de
  posición traseras, y la de rodaje de morro se añade.
- **Revisión del laboratorio (22 de diciembre).** Se miraron las hojas de
  contacto de los cinco tipos (tres libreas, partes móviles y noche) y se
  corrigió lo que mostraban:
  - La raíz de los elevadores salía del color del fuselaje, y los flaps del
    A388 detrás de una góndola, del color del motor. Una superficie de
    control lejos del eje va ahora siempre en el gris del ala, en todos los
    tipos.
  - El timón del A330 y el del A388 es deriva de arriba abajo.
  - En el A388, las seis ventanas de la cabina de mando eran agujeros: se
    cierran con vidrio
    ([`panes.mjs`](../../frontend/private-web/scripts/models/lib/panes.mjs)).
    El labio de las tomas ya no hace dientes de sierra. Las compuertas
    interiores del tren de fuselaje dejan de ser dos placas negras, y las
    varillas de la pata de morro son metal.
- **Pruebas.** Hay pruebas del lector 3DS, de `resize`, `placeM` y
  `hero: false`, y una de los cinco tipos. La prueba de la toma del A330 usa la
  pista de zona de cada vértice, como el material. Pruebas de
  `scripts/models` y `src/features/maps` en verde y lint de lo tocado.
- **Pendiente.** Nada se revisó en una GPU real. La piel del ala del A359
  tiene unas abolladuras leves de sombreado junto a los spoilers. El Trent 7000 y los sharklets del A339 son estimados. El A359
  mide un 4,2 % más de alto y tiene una sola reversa. Las luces de
  aterrizaje del A388 son un añadido (su fuente no trae ninguna) y el modelo es
  de pocos polígonos. Las variantes GE y PW
  del A330 no se construyen. Nada está desplegado.

#### Los Boeing de fuselaje ancho

Cambia el 777 y el 787 equivalentes a v1 por los modelos reales y suma el
B744, que no estaba en el manifiesto.

- **Peso.** Los 5 tipos suman 13 382 836 B.
- **Revisión visual (22 de diciembre).** Corregidas las ventanillas tapadas del
  777 (`tessellate`, en
  [`polygon.mjs`](../../frontend/private-web/scripts/models/lib/polygon.mjs)),
  las ruedas que flotaban (la pose de reposo es la del avión estacionado), las
  luces en el aire del 777 y el 747, los flaps negros del 747, la turbina de
  aire desplegada del 787 y las puertas dobles del 777.
- **777.** Una receta para los dos (`B777_RECIPE` en
  [`recipes.mjs`](../../frontend/private-web/scripts/models/lib/recipes.mjs)):
  - Sin la cabina ni las tuberías internas de las góndolas.
  - Reversas y spoilers por las propiedades multijugador (spoilers a 45°,
    estimado).
  - Los tirantes laterales del tren montan en su tirante de bloqueo.
  - El bogie de seis ruedas se recoge nivelado con `bakeAnimations`, nuevo
    en
    [`parts.mjs`](../../frontend/private-web/scripts/models/lib/parts.mjs):
    fija una sola animación de unos objetos, con su motivo en el NOTICE.
  - 18 luces.
  - Ajuste al largo del tipo.
- **787.** Sin las etapas internas del GEnx (151 200 △ que no se ven), así
  que cada motor queda en unos 12 600 △. Las luces de los XML más las
  lentes del AC3D (cola, viraje, logotipo y alas).
- **747-400.** Un modelo de bajo detalle, el único GPL. Las ruedas y las patas
  del tren pasan de pintura a neumático y metal de tren. Los spoilers en
  grados van al conductor de spoiler. Ajuste al largo. Las luces:
  - fuera las copias de la luz de navegación que la fuente pone en estrobos
    y balizas;
  - la luz izquierda del logotipo apunta a la deriva;
  - las de aterrizaje, rodaje y viraje van en los sitios del XML.
- **Ventanillas.** El 777 y el 787 cuentan con ventanillas propias; el
  B744 no tiene y las pinta la app.
- **Pendiente.** Nada se revisó en una GPU real. Siguen abiertos:
  - los 45° estimados de los spoilers;
  - los tirantes del 777 no se doblan en tránsito;
  - el detalle bajo del B744 y sus luces añadidas en los sitios del XML;
  - la variante Trent 1000 del 787 no se construye;
  - `budgets` sin conectar.

#### Aviación general, ejecutivos y helicópteros

Cinco tipos nuevos en el manifiesto: suman 4 866 664 B.

- **Aviación general y ejecutivos.** El C172 es el de c172p-team sin
  interior, con tren fijo y la hélice de dos palas que gira. El B350 es el
  King Air 350 de FGMEMBERS, en estado alfa, con tren, compuertas animadas
  por la receta, flaps y dos hélices de cuatro palas. El GLF5 es un proxy:
  el G550 de FlightGear con su nota de procedencia débil (decisión del 16 de
  diciembre), girado 1,98° con el morro abajo para apoyar las tres ruedas, el
  ala llevada a los 28,50 m del GV y sin L2 (la fuente curada no llega a
  20 000 △).
- **Helicópteros.** El AS50 (AS350 de FGUK) y el EC35 (EC135 de Heiko
  Schulz) llevan el rotor principal y el de cola (o el fenestron) como partes
  que giran y los patines como tren fijo. Para medirlos como `types.js`, la
  caja de un modelo con rotor incluye el disco que barre (envergadura =
  diámetro; largo desde la punta delantera de la pala). El AS50 separa de
  sus objetos de fuselaje los patines y la cabina, que se quita, y escala su
  rotor de cola a 0,76 como el XML; el EC35 usa la configuración por defecto
  de su `-set.xml` y se estira un 4,3 % solo a lo largo, con los rotores
  enteros, porque escalado entero quedaba un 16 % más alto que su tipo.
- **Lo que suma la tubería.** En la receta, contado en el NOTICE y con
  pruebas: `pitchDeg`, `stretch`, `splits`, `rescale`, `skipAnimations` y
  `poses.fixedGear`; además `sweptBounds` para los helicópteros y la lectura
  de `<!-->` como comentario, como hace expat.
- **Revisión del laboratorio (22 de diciembre).** Las hojas de contacto
  mostraron defectos, ya corregidos: de cerca, el C172, el AS50 y el EC35
  dibujaban el avión procedural y no su modelo (las familias sin tubo
  ignoraban el modelo del tipo; ahora lo dibujan con su tren y sus luces); la
  marca de la deriva del EC35, combada y entera a un lado del eje, salía
  espejada (en la deriva el lado del texto sale ahora de la normal de la
  superficie); y los faros de aterrizaje del C172 y del EC35 traían conos de
  120° y 170° de sus fuentes, que la receta deja en 40° (50° el de rodaje).
  Los flaps del GLF5 se descolgaban del ala (la bisagra de su XML queda 5 m
  por delante) y ahora bajan 35° sobre su borde de ataque. La deriva del GLF5,
  el estabilizador y las hélices del B350, los flaps del B350 y del C172 y la
  cola del AS50 tomaban el color de otra pieza. El B350 ya no lleva los
  asientos de la cabina. La hoja acerca y recorta los tipos de menos de 20 m.
- **Pendiente.** Nada se revisó en una GPU real. El fuselaje del GLF5 es el
  de pocos polígonos de su fuente. El nombre de la aerolínea llega al
  parabrisas en el EC35.
  El alto de referencia del EC35 (3,51 o 3,62 m) sigue sin confirmar. Las
  cajas de `splits` del AS50 son medidas a mano.

### PR 7 · tres tipos por código y cierre de la ruta v1

Rama `feat/modelos-v2-cierre`, apilada sobre la PR 6, en revisión y sin
desplegar; el detalle está en la sección «PR 7» de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md). Sin cambios en la API,
el esquema, el cliente compartido ni la CSP.

- **B763, B190 y CL35.** No tienen un modelo con licencia utilizable: los
  dibuja el código
  ([`codeModels.js`](../../frontend/private-web/src/features/maps/aircraft/codeModels.js),
  [`codeAirframe.js`](../../frontend/private-web/src/features/maps/aircraft/codeAirframe.js) y
  [`codeSpecs.js`](../../frontend/private-web/src/features/maps/aircraft/codeSpecs.js))
  por el camino de los modelos v2, con partes móviles, luces, librea y
  matrícula. No están en el manifiesto. △ de L1 y L2: 19 644 y 77 456 el B763,
  13 050 y 53 250 el B190, 15 972 y 59 454 el CL35. Las medidas se
  contrastaron con documentos públicos: Boeing D6-58328 rev. I (B763), el plano
  del 1900D del TAR 98/07 de la CAA de Nueva Zelanda (B190), y el TCDS
  IM.A.080 de la EASA con el manual del Challenger 300, de la misma familia
  (CL35). `codeSpecs.js` y el ADR-0043 separan lo confirmado, lo leído a escala
  sobre los dibujos (±0,1 m) y lo estimado: espesores, compuertas, recorridos,
  luces, la flecha del B763, el alto del B190 y los winglets del CL35.
- **Ruta v1.** Se retiraron las recetas y fuentes v1 de `scripts/models` y el
  tren de la app colgado de un modelo. El contrato admite solo
  `gear: "model"`; el avión procedural conserva su tren. Un manifiesto v1
  sigue quedando `incompatible`.
- **Corregido.** Cada uno de los 32 tipos lleva en su NOTICE la fecha real de
  su último GLB. El B752 aparca con los bogies nivelados. El acento del C172 no
  hace diente, el pie del timón del B752 ya no queda blanco y la deriva del
  AS50 lleva su color. El nombre del EC35 ya no llega al parabrisas.
- **Verificado.** La suite web y el laboratorio pasan en los dos temas. En una
  RTX 3060, seguir en 3D da unos 143 FPS con p95 de 8,5 ms. Al elegir uno de
  los tres tipos por código, su modelo detallado entra antes de 0,3 s, o de
  0,7 s con la página recién abierta. Las cifras están en el ADR-0043.
- **Doble clic para seguir en 3D.** Cumple la meta de menos de 100 ms: en un
  build de producción, en esa GPU, el peor caso fue de 85 ms (el primero en
  Monitoreo de vuelos). Los 139 a 152 ms medidos antes eran de desarrollo,
  donde React es más lento.
- **Pendiente.** Las ruedas del tren de ala del A388
  cuelgan 0,5 m más en tránsito, por el amortiguador extendido de su fuente.

### La carga de los modelos (27 de diciembre de 2026)

En la rama `feat/carga-modelos-3d`, sin desplegar. El dueño veía mal los
aviones en el VPS: su Chrome dibujaba con la Intel integrada, y ahí la app se
quedaba en el modelo ligero y tardaba segundos en prepararlo. El servidor
entregaba bien los archivos.

- **Precarga.** Al entrar al OCC se descargan en segundo plano los modelos
  ligeros (L1) de todos los tipos, unos 8 MB, una vez por versión; primero los
  del mapa. Con el ahorro de datos o en 2G no se descarga nada por adelantado.
- **Preparación.** El avión seguido o elegido no espera a que la página quede
  libre; los demás esperan 40 ms como mucho (antes, 500 ms por paso). Va
  primero el L1 y después el detallado (L2). Lo leído sirve a las tres
  pantallas de mapa sin leerlo otra vez.
- **Fallos.** Una descarga que falla o se queda parada se repite sola a 1, 3 y
  10 segundos, y al volver la conexión. Antes esperaba un minuto con el avión
  simple.
- **Gráfica integrada.** El avión seguido se ve con su modelo detallado y la
  pintura básica. El 3D se aligera por debajo de 30 cuadros por segundo; antes
  lo hacía por debajo de 45 y podía apagarse.
- **Modelos ligeros reconstruidos.** Los de la familia A320 tenían un parche
  negro en la cola y los del 777, los costados desgarrados. El tope de un L1
  sube de 410 a 480 KB, y una prueba compara cada L1 con su L2.
- **Medido** en una Intel UHD, con la página recién abierta: el modelo real
  sale 1,6 s después del clic en la rampa (antes 3,7 s) y el detallado a los
  1,8 s (antes no llegaba). Las cifras y sus límites están en el ADR-0043.

### Sombras y luces en segundo plano (27 de diciembre de 2026)

En la rama `feat/luces-sombras-3d`, sin desplegar. El dueño pidió que no
tuvieran protagonismo y eligió la intensidad «suave» entre tres.

- **Sombras.** La de contacto se ciñe al fuselaje (era una elipse del 72 % de
  la envergadura) y baja del 50 al 30 % de oscuridad, sin borde. La que
  proyecta el sol baja del 42 al 10 % y tiene penumbra: más difusa cuanto más
  alta la pieza. La de los demás aviones es igual de clara, con borde nítido;
  en el tema claro, la de los que se ven pequeños es más marcada para que un
  avión blanco no se pierda sobre el fondo.
- **Luces.** De día, las fijas casi no se ven. De noche son puntos de 9 px como
  mucho (eran 18). Los destellos conservan su ritmo con menos brillo.
- **Suelo.** De noche solo ilumina el suelo el avión seguido o elegido, con una
  luz tenue. Reemplaza los charcos de luz de los 8 aviones más cercanos.
- **De noche** los aviones reciben más luz ambiente: una cola oscura ya no se ve
  negra.

## «Seguir en 3D» ultra cerca (M4, 27 de noviembre de 2026)

Posterior al commit verificado de esta nota: esta sección describe el carril
M4 del plan de mapas del 27 de noviembre de 2026, en revisión y sin desplegar.
Las decisiones están en la actualización del 27 de noviembre de 2026 «M4» de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).

- **Doble clic.** Un doble clic sobre un avión (su símbolo 2D, su modelo 3D o
  la posición donde está estacionado) entra en «Seguir en 3D» en la vista
  «Muy cerca», sin que el mapa se acerque por el doble clic
  ([`OccMap.jsx`](../../frontend/private-web/src/features/maps/core/OccMap.jsx),
  [`mapEngine.js`](../../frontend/private-web/src/features/maps/core/mapEngine.js)).
  Sobre el mapa vacío acerca como siempre. No hay tecla nueva.
- **Botón en las tres pantallas.** «Seguir en 3D» está en la columna del mapa,
  debajo de «Seguir», en Panorama, Monitoreo y Mapa de posiciones (no en
  Planificación)
  ([`MapFollow3dButton.jsx`](../../frontend/private-web/src/features/maps/ui/MapFollow3dButton.jsx)).
  El inspector de Panorama ofrece «Seguir» y «Seguir en 3D» en el bloque del
  vuelo, y «Seguir en 3D» en una posición con su avión estacionado.
- **Ultra zoom y «Muy cerca».** Siguiendo en 3D el zoom llega a 22 (19,5 fuera
  de la órbita), sin que la cámara entre en el modelo. La vista «Muy cerca»
  pone la cámara de 25 a 40 m detrás de la cola, según el tipo. En el Mapa de
  posiciones, fijado en PUJ, seguir suelta el encuadre del aeropuerto y la
  órbita conserva el zoom 22; al dejar de seguir vuelven el encuadre y el zoom
  de la pantalla (integración de M4 y M9).
- **Etiquetas de cerca.** Pasado el zoom 19,5 se ocultan los rótulos de todo el
  tráfico, los designadores de las posiciones y las referencias. Del avión
  seguido se ocultan también su anillo de elección, el rótulo y la estela, que
  se dibujaban sobre su cola; el panel de «Seguir en 3D» lo nombra. Las señales
  de las posiciones siguen a la vista. Vuelven al alejar o con Esc.
- **Cielo, sol y sombra.** En 3D y siguiendo en 3D el mapa tiene cielo con los
  colores OCC de cada tema
  ([`mapSky.js`](../../frontend/private-web/src/features/maps/core/mapSky.js)).
  La luz de los modelos sigue el sol de Punta Cana (día, crepúsculo y noche).
  Cada avión 3D lleva una sombra de contacto en el suelo que se desvanece con
  la altura
  ([`contactShadow.js`](../../frontend/private-web/src/features/maps/aircraft/contactShadow.js));
  el interruptor de sombras del regulador la oculta.
- **Pruebas.** Pruebas unitarias del motor, la órbita, el mapa y las tres
  pantallas, y la suite visual
  [`map-lab.follow3d.spec.mjs`](../../frontend/private-web/tests/visual/lab/map-lab.follow3d.spec.mjs)
  (doble clic y «Muy cerca» en la aproximación, el rodaje y la posición, en
  Chrome con WebGL por software y datos inventados). No se probó con una GPU
  real ni en el VPS; nada de esto acredita un despliegue.

## AeroDataBox en la consola, Contratos y Superadministración (15 de noviembre de 2026)

*Posterior al commit verificado.* Los datos llegan siempre por la API (`occ/aviation/*` y
`contracts/airline-fleet`), nunca desde el navegador, a través de
`services/aviationReferenceService.js`. Las pantallas lo reciben por `AviationReferenceProvider`: sin proveedor no
se muestra ni se pide nada. Ese servicio guarda en la pestaña cada respuesta 15 minutos (demoras) o una hora (las
demás), y cada pantalla pide su dato solo cuando lo muestra.

- **Consola.**
  - La pastilla «Demoras PUJ: llegadas +12 min · salidas +8 min» va junto al clima, con su detalle. Hoy está oculta,
    igual que la fila de demoras del inspector: el plan Starter no incluye las demoras y la API responde `Disabled`.
  - La capa «Rutas desde Punta Cana» está en Región, con su clave en el menú de capas y la leyenda, en los dos temas.
    *Rama `fix/occ-qa-panorama`, sin desplegar (decisión del 28 de noviembre de 2026, nota del mismo día del
    [ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md)):* las rutas son líneas finas y tenues sin rótulo; la ruta
    bajo el puntero y la del vuelo elegido se ven brillantes con «YYZ · 6/día». Los aeropuertos de la región pasan a
    anillos con un punto central, sin verde ni azul (que son VFR y MVFR de las estaciones METAR), y los rótulos del
    mapa (estaciones, viento, anillos, códigos de posición) ceden ante las etiquetas de los aviones. *Los anillos
    vuelven al verde y al azul por decisión del 10 de diciembre de 2026; ver
    [Capas en la cuenta y aeropuertos verdes](#capas-en-la-cuenta-y-aeropuertos-verdes-10-de-diciembre-de-2026).*
    *Misma rama, nota del 29 de noviembre del ADR-0044:* la consola dice «Pausado» y congela la hora de los datos en
    la línea de procedencia; Rampa y Aeródromo se encuadran al rumbo y la inclinación con que se ven, a la izquierda de
    la columna de controles; el eje de horas escribe solo las que caben; el TAF de 24 h nombra el día; la píldora del
    clima cuenta con el reloj del servidor y su flecha apunta hacia donde sopla el viento; la franja de cifras es una
    sola línea, y los miles y los textos se escriben igual en toda la pantalla.
  - Al elegir un vuelo, el inspector muestra los datos de la aeronave por matrícula y las demoras del aeropuerto
    contrario.
- **Mapa de posiciones.** Al elegir una posición, el cajón muestra la aeronave estacionada o que llega.
- **Diálogo de importación.** Muestra la aeronave a pedido, con «Ver la aeronave …».
- **Contratos.** La bandeja muestra «Flota según AeroDataBox: 802 aviones; en una muestra de 25: B38M, B39M» y,
  debajo, cuántos aviones de esa muestra tiene cada tipo («Tipos en una muestra de 25: B38M (24) · B39M (1)»), o el
  aviso «Sin flota registrada»; es un aviso y no cambia la aprobación. *Posterior al commit verificado (hallazgo N32,
  19 de noviembre de 2026):* cada tipo se nombra con la clave con que la API agrupa la muestra: su código OACI; sin
  código, su modelo, y sin ninguno de los dos, «sin tipo»
  ([`fleetTypeLabel`](../../frontend/private-web/src/features/aviation-reference/aviationReferenceFormat.js)). Así
  ningún tipo sale dos veces: la prueba del VPS del 16 de noviembre mostraba «B38M (24) · B38M (1)», sin el B39M,
  porque la línea usaba el modelo del proveedor. El resumen ya no presenta los tipos de la muestra como si fueran los
  de toda la flota. Nombra tres tipos y la línea de la muestra cuenta seis; las dos terminan en «…» cuando hay más.
- **Superadministración.** El catálogo de aerolíneas consulta la flota con un botón, para no gastar unidades por
  listar.
- **Estados.** Un tope alcanzado se dice en palabras («Límite diario alcanzado»), nunca como error.
- **Vuelos demo.** Nunca se consultan.

Ver la nota del 15 de noviembre de 2026 en el
[ADR-0028](../../docs/adr/0028-aerodatabox-flight-feed-with-unit-budget.md) y en el
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).

## Referencias y meteorología en el mapa (PR M8)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR M8 (mapas) «Capas aeronáuticas y clima en el mapa» (`1c0f2482`, `32ecc0e5` y
`d5e35d68`), que esa verificación no cubre. Es la segunda parte del PR M8; la
primera, el PR M8 (API), trajo la lectura `GET occ/weather` (ver
[Integraciones externas](../04-arquitectura/integraciones-externas.md#clima-del-aeródromo-aviationweathergov)).
Las decisiones y las diferencias con el diseño están en la actualización del 14
de noviembre de 2026 sobre M8 (mapas) de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md). La API no cambia.
Integrado sobre Development (nota del 16 de noviembre de 2026 del mismo ADR):
los aeropuertos de la región son una sola capa, la de M6 (puntos por tipo y
código «MDSD/SDQ»), con el realce de M8 para el origen o destino de un vuelo de
hoy y el crédito de OurAirports; «Referencias» reúne los aeropuertos, las rutas
desde Punta Cana y las referencias de M8, y todo se ve en el tema oscuro y en el
claro.

- **El clima, por la API.**
  [`weatherService.js`](../../frontend/private-web/src/services/weatherService.js)
  lee el clima del aeródromo con `getOccAerodromeWeather` del cliente
  compartido, que valida la respuesta, y explica sus errores por su código, sin
  mostrar el título del servidor.
  [`useMdpcWeather.js`](../../frontend/private-web/src/features/weather/useMdpcWeather.js)
  conserva su forma y su propio sondeo de 10 minutos con la pestaña a la vista,
  nunca con `occ_planning`, y suma el estado del servicio (`Live`, `Stale`,
  `Unavailable` o `Disabled`, un dato y no un error), el TAF, la hora en que el
  servicio respondió por última vez y el crédito. Lee solo con un permiso de
  mapa; tras un 401 o un 403 deja de leer, sondeo incluido, hasta que cambia
  el acceso del departamento o alguien vuelve a pedirlo, y entonces decide de
  nuevo el servidor. Un METAR está sin actualizar si la API lo marca `Stale` o
  si pasa de 90 minutos, el límite de la API para uno en vivo: la misma regla
  que sigue el viento del mapa. La barra de estado recibe la fuente «Clima
  MDPC» con la marca «No oficial». Lo leen Monitoreo de vuelos (dentro del
  marco del OCC), Mapa de posiciones, Planificación y el panel de meteorología
  de la consola actual. El navegador ya no pide el METAR actual a Iowa
  Environmental Mesonet: solo el historial de 6 horas de ese panel lo sigue
  leyendo, hasta que U3 lo retire.
- **El TAF.**
  [`taf.js`](../../frontend/private-web/src/features/weather/taf.js) une el
  texto en bruto y los periodos de la API, dice qué periodo rige y cuál viene, y
  escribe cada periodo en una línea, con la hora de Punta Cana. Ninguna
  pantalla lo muestra todavía; *planificado (U3):* lo usará la pastilla del
  clima de la consola.
- **Referencias.** Los mapas del OCC suman, en silencio y sin color
  ([datos](../../frontend/private-web/src/features/maps/traffic/referenceFeatures.js)
  y [capas](../../frontend/private-web/src/features/maps/style/referenceLayers.js)):
  - los anillos de distancia, de 50 a 250 NM en Región y de 5 a 40 NM en
    Aproximación, rotulados «20 NM»;
  - los ejes de pista extendidos, de 10 NM con una marca por milla, con la
    pista en uso más marcada y rotulada por su origen: «Pista 08 (según las
    llegadas)», «Pista 08 (estimada por el viento)» o «Pista 08 (habitual)».
    La deciden las llegadas en vivo recientes, después el viento de un METAR en
    vivo y, si no, es la 08; sin tráfico en el mapa, como en Mapa de posiciones
    y Planificación, la deciden el viento o la 08. Una llegada cuenta solo en
    final: a 1 NM o menos del eje prolongado de una cabecera, a 12 NM o menos
    del umbral, a 1000 m o menos y volando su rumbo. Un avión en el tramo de
    viento en cola o en un tramo base no cuenta. Su voto dura 10 minutos del
    reloj del servidor, así que la pista sigue «según las llegadas» después del
    aterrizaje y entre dos llegadas;
  - los aeropuertos de la región, con sus códigos OACI e IATA, y el origen o el
    destino de los vuelos de hoy resaltados por su forma;
  - las radioayudas PNA (VOR-DME 112,7) y PCA (NDB 425), en Aproximación;
  - el crédito «OurAirports», mientras se dibuja alguno de los ejes, los
    aeropuertos o las radioayudas, que salen de sus datos: en Región y en
    Aproximación con sus valores por omisión.
- **Día y noche.** En Región y Aproximación, la noche, pasado el crepúsculo
  civil, oscurece un poco el mapa, con la línea de su borde y la palabra
  «Noche»
  ([sombra](../../frontend/private-web/src/features/maps/traffic/nightShade.js),
  sobre el módulo solar de los aviones 3D). Cambia con el minuto del reloj del
  servidor, sin peticiones.
- **La FIR no está.** El límite aproximado de la FIR Santo Domingo no se dibuja
  ni está en el menú: el archivo del proyecto VATSpy del que se iba a extraer ya
  no estaba publicado, y un límite nunca se inventa
  ([README de los datos](../../frontend/private-web/src/features/maps/airport/data/README.md)).
- **Satélite.** Las nubes infrarrojas de GOES-East y la lluvia estimada de
  IMERG, de NASA GIBS, pasan al mismo lienzo: solo en Región y Aproximación,
  apagadas por omisión y visibles solo con sus teselas fijadas a la hora de su
  imagen
  ([capas](../../frontend/private-web/src/features/maps/traffic/weatherLayers.js)
  y [hora de las imágenes](../../frontend/private-web/src/features/maps/useSatelliteImagery.js)).
  Mientras se piden, la barra de estado recibe la fuente «Satélite», y mientras
  se dibujan, la atribución suma «NASA GIBS». Se dibujan en grises, sin los
  colores de las escalas de GIBS: lo normal no lleva tono, y el ámbar y el rojo
  significan «Atención» y «Urgente».
- **Viento en pista.** Junto al aeródromo, una flecha y «100° 13 kt R08»: la
  dirección, la velocidad, la ráfaga y la pista en uso. Un METAR sin actualizar
  se atenúa y dice «Sin actualizar desde las 08:00», y sin METAR no se dibuja.
  Su ficha, que un clic fija, dice «No oficial», la hora del METAR y el viento
  de frente o de cola y el de costado de cada cabecera. Mientras el viento está
  en pantalla, la atribución del mapa, plegada por omisión, suma «Clima: NOAA
  Aviation Weather Center», con su enlace.
- **Menú de capas y leyenda.** En Monitoreo de vuelos, el
  [menú](../../frontend/private-web/src/features/maps/core/layersMenu.js) suma
  los grupos «Referencias» (Anillos de distancia, Ejes de pista, Aeropuertos de
  la región, Radioayudas y Día y noche) y «Meteorología» (Nubes por satélite y
  Lluvia estimada, apagadas por omisión, y Viento en pista), cada clave con las
  vistas que la encienden por omisión. Una clave encendida que no muestra nada
  dice por qué: «Se ve en Región y Aproximación» o «No hay clima del aeródromo
  en este momento.». Mapa de posiciones y Planificación no tienen menú de capas:
  muestran lo que trae cada vista. La leyenda suma cada referencia, el viento
  con «No oficial» (y también «Sin actualizar» si su METAR está atrasado) y
  cada imagen con su hora, solo mientras están en pantalla.
- **Laboratorio.** Tres escenas de referencias y cuatro de clima, con clima
  sintético y la hora simulada de las imágenes
  ([escenas](../../frontend/private-web/src/features/maps/lab/scenes.js)). Las
  pruebas están en
  [Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#referencias-y-meteorología-en-los-mapas-del-occ-pr-m8).

Lo que no cambia: la API, el OpenAPI, el cliente compartido y la CSP, que
sigue permitiendo NASA GIBS e Iowa Mesonet; el origen de Iowa Mesonet sale en
un cambio aparte cuando nada lo lea. *Posterior a esta nota (carril M6 del plan
de mapas, nota del 27 de noviembre de 2026 en
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md)):* ese pendiente ya no
aplica, porque las teselas del radar de la región que leerá Private Web salen
de ese origen, que se queda en la CSP
([Integraciones externas](../04-arquitectura/integraciones-externas.md#clima-de-la-región-awc-open-meteo-e-iowa-environmental-mesonet)).

Límites: la plataforma de la consola actual no recibe el clima, y su panel de
meteorología todavía dice que su METAR viene de IEM, aunque ya llega de la API.
Ese panel tampoco muestra los estados vacío y sin permiso del hook: con el
clima `Unavailable` o `Disabled` (como en Production y en el arnés E2E), o sin
permiso, deja la franja del METAR en blanco, sin mensaje ni «Reintentar», donde
antes mostraba el METAR de IEM, y su aviso de METAR desactualizado mira solo la
edad, no el estado `Stale` de la API. El carril de mapas no edita ese panel,
así que es una dependencia con U3;
*planificado (U3):* la consola nueva lo reemplaza, con la pastilla del clima y
el TAF. La pista según las llegadas vuelve al viento o a la 08 cuando pasan 10
minutos sin una llegada en final. No hay SIGMET ni NOTAM.
Desde este PR, con el clima encendido (como en Development), abrir esas
pantallas hace que la API lea aviationweather.gov, como mucho dos veces cada 5
minutos por aeropuerto. Las capturas se revisaron en local, en el laboratorio;
nada de esto acredita un despliegue ni una revisión visual en el VPS.

## Pantallas de mapa del OCC (PR U5)

Posterior al commit verificado de esta nota: esta sección describe el código del
PR U5 «Pantallas de mapa del OCC» (`10e0fb82`, `5d0e24ad` y `87fd5186`), que esa
verificación no cubre. Las plantillas, lo que se borró y las diferencias con el
diseño están en la nota del 16 de noviembre de 2026 sobre U5 de
[ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md). U5 cambia cómo se ven
y se recorren Monitoreo de vuelos, Mapa de posiciones y Planificación; no cambia
la API, ni lo que leen, ni sus comandos. Las tres pintan solo con tokens, así
que siguen el tema claro u oscuro del OCC. Los mapas siguen siendo los del
carril de mapas, con las mismas props.

- **Monitoreo de vuelos**
  ([vista](../../frontend/private-web/src/features/flight-monitoring/FlightMonitoringPage.jsx)).
  A la izquierda, «Tablero de vuelos»: una tira por vuelo, con «Llegadas»,
  «Salidas» y «Todos» con su cuenta y la búsqueda. Al elegir un vuelo, en el
  tablero o en el mapa, su inspector muestra sus horas, posición, avión,
  matrícula, agentes y servicios, con enlaces a Planificación y a Mapa de
  posiciones, y la tira de hitos de su operación, que sale de los vuelos que el
  mapa ya lee. Va bajo el tablero; desde 2200 px, a la derecha del mapa.
  *Posterior (CN-32):* desde 1536 px va a la derecha del mapa y, por debajo,
  en lugar del tablero; reúne también los datos en vivo del avión. Sin
  tarjeta de conexión: un fallo de lectura deja los vuelos bajo un aviso de
  datos sin actualizar. El bloque de datos del avión lo muestra el mapa.
- **Mapa de posiciones**
  ([vista](../../frontend/private-web/src/features/positions-map/PositionsMapPage.jsx)).
  «Lista de posiciones» abre una
  [tabla densa](../../frontend/private-web/src/features/positions-map/components/PositionsTable.jsx)
  a la izquierda: posición, terminal, estado con su forma y su palabra, vuelo y
  quién la cubre. La posición elegida se abre en un inspector a la derecha del
  mapa, sin tapar el mapa, con su estado, sus características, la escala con su
  tira de hitos y los comandos «Registrar llegada», «Asignar posición»,
  «Liberar posición» y «Ubicar en el mapa»; «Cerrar detalle» o Esc lo cierran.
  Bajo el mapa, la
  [banda de posiciones](../../frontend/private-web/src/features/positions-map/components/PositionsBand.jsx)
  cuenta las posiciones por estado y, abierta, dibuja sus escalas en el tiempo
  con la línea «ahora». Por debajo de 1536 px la lista se pliega mientras el
  inspector está abierto. Un enlace con `stand=` centra esa posición en el
  mapa. Los textos de los comandos tienen inglés. *Posterior (hallazgo N29, 19
  de noviembre de 2026):* los botones 2D/3D, «Centrar PUJ» y pantalla completa,
  arriba a la izquierda del mapa, van en un solo bloque opaco con su junta, como
  los grupos de controles del propio mapa
  ([`MapControls.jsx`](../../frontend/private-web/src/features/positions-map/components/MapControls.jsx)).
  Antes eran tres botones translúcidos separados, y en 3D la placa «Demo»
  asomaba entre ellos. El bloque de datos de un vuelo sigue a su derecha.
- **Planificación**
  ([vista](../../frontend/private-web/src/features/planning/PlanningPage.jsx)).
  La barra lleva «Nuevo vuelo», «Importar vuelos» y «Actualizar»; debajo, los
  filtros y las cuatro cifras del día. Las vistas «Línea de tiempo»,
  «Posiciones», «Tabla» y «Mapa» son reales: «Posiciones» es la banda del día y
  «Tabla» una tabla ordenable de las escalas; ya no hay marcadores de vistas
  futuras. Las dos salen de la misma lectura de la planificación. El detalle de
  la escala y los diálogos no cambian.
- **Consola.** «Posiciones» de la consola ya no falla al abrir su banda cuando
  una posición tiene un avión sin llegada registrada.
- **Barra del mapa.** En un mapa estrecho, como el de Monitoreo en un portátil
  de 1440 px, la barra de vistas y herramientas quita las teclas y acorta
  «Aproximación» y «Aeródromo» para caber en una fila
  ([estilos del mapa](../../frontend/private-web/src/styles/occ-map.css)).
  *Posterior (CN-32):* la barra es ahora una columna de control en el borde
  derecho de cada mapa y siempre muestra las palabras cortas.

Las capturas se revisaron en local con la API simulada de la suite visual, en
oscuro y en claro; nada de esto acredita un despliegue ni una revisión visual en
el VPS.

## Monitoreo OCC más profesional (CN-32)

Posterior al commit verificado de esta nota: describe el código de la rama
`feat/occ-monitoreo-pro`, que esa verificación no cubre. Lo pidió el dueño en la
[caja negra](../12-backlog/caja-negra-2026-11.md) del 24 de noviembre: nada se
quita de Panorama, Monitoreo de vuelos ni Mapa de posiciones, todo se
redistribuye. Las decisiones están en la nota del 24 de noviembre de 2026 sobre
CN-32 de [ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md); no cambian la
API, lo que leen las pantallas ni su cadencia.

- **Un mismo entorno en todos los mapas**
  ([estilos del mapa](../../frontend/private-web/src/styles/occ-map.css)). Los
  controles van en una sola columna en el borde derecho del mapa: el zoom y,
  debajo, un riel con las cuatro vistas y 3D, «Seguir», las herramientas de la
  pantalla, la pausa, «Capas» y «Leyenda». «Capas» y «Leyenda» se abren a la
  izquierda del riel, una a la vez. Abajo a la izquierda va la escala de
  altitud sobre el crédito de los datos de aeronaves; abajo a la derecha, la
  escala náutica; arriba al centro, solo un aviso cuando algo falla. La
  leyenda de Monitoreo abre plegada, y mientras el mapa sigue un avión la
  leyenda abierta se aparta y vuelve al dejar de seguir.
- **Panorama acoplado**
  ([disposición](../../frontend/private-web/src/features/dashboard/noc/ConsoleOverlay.jsx)).
  Los paneles van pegados a los bordes del mapa, sin huecos: «Tablero» y, debajo,
  «Alertas» en la columna izquierda; «Cifras de la jornada» en una franja de una
  línea arriba; «Posiciones» abajo. El «Inspector» ocupa una columna propia a la
  derecha desde 1536 px; en un portátil de 1366 o 1440 px se acopla bajo el
  «Tablero» y «Alertas» se pliega mientras está abierto, así el mapa conserva
  su ancho. *Posterior (M1):* los paneles vuelven a flotar dentro del mapa, en
  los mismos lugares (ver
  [Mapa a pantalla completa con paneles flotantes](#mapa-a-pantalla-completa-con-paneles-flotantes-m1)).
- **Monitoreo de vuelos**
  ([vista](../../frontend/private-web/src/features/flight-monitoring/FlightMonitoringPage.jsx)).
  El tablero es más denso y se ordena por Hora, Vuelo, Estado, Ruta o Posición.
  El detalle del vuelo es un panel acoplado: desde 1536 px a la derecha del mapa;
  por debajo, en lugar del tablero, que vuelve al cerrarlo. El panel reúne lo que
  el mapa sabe del avión («En vivo», con «Seguir»), los horarios con su demora,
  la escala con sus hitos y los enlaces a Planificación y Mapa de posiciones;
  ninguna tarjeta flota sobre el mapa. Desde el carril M8 del plan de mapas
  (27 de noviembre de 2026, rama `feat/occ-monitoreo-mundial`, sin desplegar)
  el mapa es un globo con atmósfera que se aleja hasta el zoom 1, abre
  encuadrando la República Dominicana y Puerto Rico y ofrece la vista
  «0 Mundo» antes de las cuatro; Panorama y Mapa de posiciones siguen en
  Mercator con sus cuatro vistas
  ([ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md)). Desde lejos, en
  Mundo y Región, el globo lleva debajo una imagen de NASA GIBS (Black Marble en
  el tema oscuro, Blue Marble en el claro, en grises y con su crédito) y los
  aeropuertos grandes del mundo de OurAirports; los dominicanos van más grandes
  y, desde que se ve el Caribe, siempre rotulados. Esos aeropuertos también dan
  la posición del origen o destino de un vuelo cuando la API no la trae
  ([datos](../../frontend/private-web/src/features/maps/airport/data/README.md)).
  El globo traza además, finas y tenues, las rutas de círculo máximo de todos
  los vuelos de AVIAM del día; la del vuelo elegido sigue resaltada. El tablero
  suma los filtros «En vuelo» y «En tierra» a «Llegadas», «Salidas» y «Todos»,
  y el mapa atenúa los vuelos y rutas que el filtro o la búsqueda dejan fuera
  (28 de noviembre de 2026, sin desplegar). Desde la línea de fluidez de
  Monitoreo (28 de noviembre de 2026, rama `perf/occ-monitoreo-fluido`, sin
  desplegar) el globo se dibuja solo de lejos: «0 Mundo» es globo entero, y
  el mapa se aplana poco a poco hasta Mercator antes de Región, de modo que
  Región, Aproximación, Aeródromo y Rampa se dibujan planos, como Panorama.
  Allí los aviones se mueven con la capa animada (y en 3D de cerca), como en
  Panorama; mientras el mapa sigue curvo los dibujan los iconos de antes. El
  énfasis en RD, el círculo de cobertura, la imagen de GIBS, los aeropuertos
  del mundo, las rutas de AVIAM y los filtros siguen igual. La medición en GPU
  está en la nota «Monitoreo fluido al arrastrar» de
  [ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md); falta medirlo en el
  VPS. El carril se verificó solo con
  pruebas unitarias y el MapLibre simulado; falta verlo en un navegador, y la
  capa 3D bajo el globo llega con M2. *Posterior (M1):* el tablero y el
  detalle flotan sobre el mapa a pantalla completa, a la izquierda y a la
  derecha.
  *Posterior (QA de Monitoreo, 28 de noviembre de 2026, rama
  `fix/occ-qa-monitoreo`, sin desplegar):* las vistas se encuadran en el área
  que dejan libre los paneles y la columna de controles, y se vuelven a
  encuadrar cuando esa área cambia (al medir los paneles o al redimensionar la
  ventana) mientras la cámara conserve la vista elegida; «Restablecer vista»
  con el tablero vacío vuelve a RD. En Mapa de posiciones, dejar de seguir un
  avión devuelve la vista que mostraba antes (Aeródromo o Rampa). En
  «0 Mundo» el otro tráfico es un punto tenue del color de su altitud, los
  aviones de AVIAM se achican y solo se rotulan PUJ, los aeropuertos
  dominicanos, los de los vuelos de hoy y los grandes centros de conexión, para
  que se vean RD y PUJ. «Ver escala» de un vuelo aún sin importar explica que
  estará disponible al importarlo, en Monitoreo y en Panorama, y en inglés el
  panel de «Seguir en 3D» dice «Track»
  ([ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md), notas
  «Encuadres en el área libre de paneles» y «"0 Mundo" deja ver RD y PUJ»).
  Se verificó con pruebas unitarias, el MapLibre simulado y la suite visual
  local; falta verlo en el VPS.
- **Mapa de posiciones.** 2D/3D, «Centrar PUJ» y pantalla completa pasan al riel
  del mapa. El detalle de la posición usa el mismo panel acoplado, y sus rótulos
  ya no van en mayúsculas. *Posterior (M1):* la barra, la lista, el detalle y
  la banda flotan sobre el mapa a pantalla completa.
- **Demora.** Cada tira de los tableros y el detalle del vuelo muestran «+N»
  cuando el vuelo va 5 minutos o más tarde de su hora programada, con el
  triángulo ámbar desde 15 minutos
  ([regla](../../frontend/private-web/src/features/occ-ui/occDelay.js)). La
  leyenda del tablero lo explica. No cambia alertas ni pendientes.
- **Panel acoplado común**
  ([`MapSidePanel`](../../frontend/private-web/src/features/maps/ui/MapSidePanel.jsx)):
  el detalle de Monitoreo y de Mapa de posiciones, y el lugar previsto para el
  panel de un vuelo en modo seguimiento. *Posterior (M1):* tiene también una
  variante flotante, la que usan ahora los dos detalles.

Las capturas se revisaron en local con la API simulada de la suite visual, a
1366×768, 1440×900 y 1920×1080, en oscuro y en claro; nada de esto acredita un
despliegue ni una revisión visual en el VPS.

## Mapa a pantalla completa con paneles flotantes (M1)

Posterior al commit verificado de esta nota: describe el código de la rama
`feat/occ-mapa-completo`, que esa verificación no cubre. Lo pidió el dueño al
cerrar la ronda 1 de la
[caja negra](../12-backlog/caja-negra-2026-11.md): el mapa a pantalla completa
en Panorama, Monitoreo de vuelos y Mapa de posiciones, con todo flotando
dentro. Revierte el acoplado de CN-32. Las decisiones están en la nota del 27 de
noviembre de 2026 de [ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md).
No cambian la API, lo que leen las pantallas, su cadencia ni el presupuesto de
peticiones.

- **El mapa llena el marco**
  ([marco](../../frontend/private-web/src/features/admin-occ/AdminOccLayout.jsx)).
  Las tres pantallas de mapa ocupan el área de trabajo sin margen ni
  desplazamiento. Las demás pantallas del OCC no cambian.
- **Paneles flotantes.** Flotan dentro del mapa a 12 px de sus bordes, casi
  opacos, sin sombra ni desenfoque, y cada uno se pliega a su pastilla. Están
  debajo de la columna de control y de sus menús, y debajo de «Seguir en 3D».
- **La columna de control queda en el borde derecho**
  ([estilos del mapa](../../frontend/private-web/src/styles/occ-map.css)). El
  zoom y el riel no se mueven con los paneles. Un panel de la derecha flota a su
  izquierda, a 112 px del borde, y las franjas de arriba y de abajo terminan
  antes de la columna. «Capas» y «Leyenda» abren debajo de lo que flota arriba
  del mapa. Los avisos quedan a la izquierda de la columna.
- **Los márgenes del mapa**
  ([medida](../../frontend/private-web/src/features/maps/ui/stageInsets.js)).
  Cada pantalla mide lo que tapan sus paneles, y el mapa encuadra sus vistas y
  trae lo elegido al área que queda a la vista. La medida pasó de la consola a
  los componentes comunes de los mapas.
- **Panorama.** «Tablero» y «Alertas» van a la izquierda, las cifras arriba,
  «Posiciones» abajo y el «Inspector» a la derecha desde 1536 px. La barra de
  estado, con la procedencia, «Ocultar paneles», el clima y las demoras, flota
  al pie dentro del mapa.
- **Monitoreo de vuelos.** El tablero flota a la izquierda y el detalle del
  vuelo a la derecha. Por debajo de 1536 px, abrir el detalle pliega el tablero,
  que se puede desplegar, y «Cerrar detalle» lo devuelve. En tablet, «Ver
  vuelos» flota arriba a la izquierda del mapa.
- **Mapa de posiciones.** La barra flota arriba a la izquierda, la lista a la
  izquierda, el detalle a la derecha y la banda abajo. Sus avisos son chips
  arriba al centro, y «Pantalla completa» agranda todo el escenario.
  Planificación no cambia.
- **Sin motor de mapa,** la lista que lo reemplaza ocupa el área que dejan los
  paneles, así que se siguen usando a su lado.
- **A 1366 px** abre lo esencial: en Panorama, solo «Tablero»; en Monitoreo, el
  tablero, o el detalle si hay un vuelo elegido; en Mapa de posiciones, la barra
  y la lista, que se pliega mientras el detalle está abierto.

Las capturas se revisaron en local con la API simulada de la suite visual, a
1366×768, 1440×900 y 1920×1080, en oscuro y en claro; nada de esto acredita un
despliegue ni una revisión visual en el VPS.

## Seguimiento ampliado (M3)

Posterior al commit verificado de esta nota: describe el código de la rama
`feat/occ-seguimiento-rd` (27 de noviembre de 2026), que esa verificación no
cubre y que no está desplegado. Sus decisiones están en la nota del 27 de
noviembre de 2026 «Seguimiento ampliado (M3)» de
[ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md). Amplía lo
que [CN-29 a CN-31](#ruta-prevista-seguir-en-3d-y-posiciones-reales-cn-29-a-cn-31)
describe sin cambiarlo: no hay endpoints nuevos, el contrato no cambia y las
pantallas siguen preguntando por la imagen aérea cada 5 s mientras ven
posiciones más nuevas que ella. Desde el 10 de diciembre de 2026 (sin desplegar)
preguntan cada 2 s: ver
[Reproducción exacta del tráfico real](#reproducción-exacta-del-tráfico-real-10-de-diciembre-de-2026).

- **Lo que lee el servidor.** En Development la API lee el aeródromo y la
  aproximación, 25 NM alrededor de Punta Cana, cada 2 s, y el círculo completo
  de 250 NM cada 10 s, solo contra adsb.fi y solo mientras alguien mira un
  mapa. Además busca por su indicativo OACI en adsb.fi los vuelos de AVIAM que
  deberían estar en el aire y que el círculo no ve, y los suma a la misma
  imagen aérea con su vuelo (`matchedBy` = `Callsign`). Un cubo común deja
  salir como mucho 0,8 peticiones por segundo y nunca dos en menos de 1,25 s:
  son 36 por minuto con búsquedas y 30 sin ellas. Lo encontrado vive solo en
  memoria y se olvida 15 minutos después de la última búsqueda que lo vio. En
  Production el tráfico sigue apagado.
- **Rodaje continuo (enmienda de CN-31).** En tierra, la última señal de un
  avión real se prolonga 1,5 veces el intervalo entre sus dos últimas señales,
  de 3 s a 6 s, y 3 s en un giro
  ([`handoff.js`](../../frontend/private-web/src/features/maps/kinematics/handoff.js)).
  Un avión que rueda y se lee cada 5 s avanza sin pararse hasta su señal
  siguiente. Sigue sin moverse nunca por una ruta de rodaje estimada; donde el
  rodaje gira entre dos señales sigue recto hasta la siguiente y se aparta como
  mucho 15 m de la cuerda del giro. Desde el 10 de diciembre de 2026 (sin
  desplegar) es solo el respaldo: ver
  [Reproducción exacta del tráfico real](#reproducción-exacta-del-tráfico-real-10-de-diciembre-de-2026).
- **Salidas hasta su destino.** Una salida estimada con destino ya no se corta
  a 250 NM: sube, va en crucero con su perfil y desciende hasta 10 NM antes del
  destino, por el círculo máximo
  ([`legPlans.js`](../../frontend/private-web/src/features/maps/kinematics/legPlans.js)).
  Sin destino sigue a lo sumo 250 NM con su rumbo. Sigue rotulada «est.», y los
  vuelos demo hacen lo mismo.
- **Ventana de vuelos.** El mapa pide los vuelos de 6 h atrás a 12 h adelante
  ([`occMapService.js`](../../frontend/private-web/src/services/occMapService.js)),
  así una salida larga sigue en el mapa durante sus primeras seis horas. El
  «Tablero» de Panorama sigue con las 2 h atrás del servidor: lista los vuelos
  de las últimas 2 h y las dos piernas de una visita cuyo avión sigue en tierra
  ([`boardModel.js`](../../frontend/private-web/src/features/dashboard/noc/boardModel.js):
  `boardFlightsOf`), nunca los vuelos que terminaron antes.
- **Presupuesto (CN-19).** A 5 s, Monitoreo de vuelos y Mapa de posiciones leen
  la imagen aérea 12 veces por minuto y siguen en 40 peticiones por minuto o
  menos, en reposo y en el minuto demo
  ([prueba](../../frontend/private-web/src/features/admin-occ/live/occRequestBudget.test.js)).
  Desde el 10 de diciembre de 2026 (sin desplegar) son 27 lecturas a 2 s, y el
  tope, 45 en reposo y 55 en el minuto demo: ver
  [Reproducción exacta del tráfico real](#reproducción-exacta-del-tráfico-real-10-de-diciembre-de-2026).

Todo se probó con redes simuladas: no se midió contra adsb.fi, en un navegador
ni en el VPS.

## Mapa de posiciones fijado en PUJ y aeropuerto en 3D (M9)

Posterior al commit verificado de esta nota: describe el código de la rama
`feat/occ-posiciones-puj-3d`, que esa verificación no cubre. Las decisiones están
en la nota del 27 de noviembre de 2026 de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md). No cambian la API, lo que
lee la pantalla ni su cadencia. Planificación, la consola y Monitoreo no cambian.

- **Cámara fijada sobre el aeródromo**
  ([mapa de posiciones](../../frontend/private-web/src/features/positions-map/components/PositionMap.jsx),
  [cámaras](../../frontend/private-web/src/features/maps/core/cameraPresets.js)).
  - La pantalla abre en 3D sobre «Aeródromo», centrada en el punto de referencia
    de MDPC.
  - La cámara no sale del plano del aeropuerto más 3 km, con zoom mínimo 13.
    Desde el 28 de noviembre, mientras sigue un avión la cámara se suelta y
    llega al zoom 22, para que un despegue no salga de la pantalla. Al dejar de
    seguir, se vuelve a fijar.
  - El riel ofrece solo Aeródromo y Rampa: Región y Aproximación no están en
    esta pantalla, sus teclas no hacen nada y la URL no las abre.
  - D cambia 2D/3D y L abre «Capas». «Centrar PUJ» vuelve a la vista centrada.
- **Estructuras estimadas**
  ([datos](../../frontend/private-web/src/features/maps/airport/data/mdpc.structures.json),
  [geometría](../../frontend/private-web/src/features/maps/airport/structures.js)).
  - Las terminales se elevan a una altura estimada y rotulada («15 m est.»).
  - Los fingers de B20 a B26 son procedurales, sobre la Terminal B.
  - Las calles de rodaje tienen pavimento con un ancho estimado de 23 m.
  - Todo está marcado como estimación, sin fuente del AIP ni de cartas, y la
    leyenda lo dice con «est.».
  - No hay huellas de FBO ni de hangar en el plano, así que no se dibujan.
- **Aviones estacionados con librea**
  ([plan 3D](../../frontend/private-web/src/features/maps/aircraft/instancePlan.js)).
  - En esta pantalla, los aviones 3D llevan los colores aproximados de su
    aerolínea por zonas (fuselaje, panza, cola, motores y alas).
  - El otro tráfico en tierra a menos de 4 km del aeródromo se dibuja en 3D
    mientras el regulador mantiene la calidad completa.

Las capturas se revisaron en local con la API simulada de la suite visual
(`positions-map.airport3d.spec.mjs`, Chrome con SwiftShader), a 1366×768 y
1920×1080, en oscuro y en claro. Falta el aviso
de marcas de las libreas y una medición con GPU real. Nada de esto acredita un
despliegue ni una revisión visual en el VPS.

## «Ocupado · obs.» en Mapa de posiciones (POS-01, 28 de noviembre de 2026)

Posterior al commit verificado de esta nota: describe el código de la rama
`fix/occ-qa-posiciones`, sin desplegar. La decisión es del dueño (28 de
noviembre de 2026) y la cuenta la nota de la misma fecha de
[ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md). No cambia la API, lo
que lee la pantalla ni su cadencia.

- Una posición sin asignación del OCC donde la imagen de ADS-B ve un avión
  estacionado (en tierra, a menos de 2 kt, dentro de su caja) se dibuja
  «Ocupado · obs.», con contorno a trazos 6-3 y su propio color, en lugar de
  «Libre» ([observación](../../frontend/private-web/src/features/maps/stands/standObservations.js),
  [modelo](../../frontend/private-web/src/features/maps/stands/standModel.js)).
  Es lo que ve ADS-B, no una asignación: la asignación del OCC manda siempre.
- Una visita que ya hizo push-back no cuenta como asignación aunque el tablero
  la siga listando hasta «Liberar»: un avión que estaciona después en esa
  posición la marca «Ocupado · obs.».
- Un avión que rueda no marca posiciones. Una posición sigue leyendo su avión
  30 s después de que sale de la caja, para que no parpadee.
- La leyenda del mapa, la lista y la banda nombran el estado. El inspector dice
  qué avión ve ADS-B y desde qué hora, y el bloque de datos del avión dice
  «En B22 · obs.» en lugar de «Sin posición asignada».
- Se calcula en la pantalla con las posiciones del plano y el tráfico que ya
  lee; no añade peticiones.

Probado con Vitest; sin captura ni revisión en el VPS.

## Leyenda e inspector del Mapa de posiciones (POS-02, POS-05 y POS-13, 28 de noviembre de 2026)

Posterior al commit verificado de esta nota: describe el código de la rama
`fix/occ-qa-posiciones`, sin desplegar. La decisión es del dueño (28 de
noviembre de 2026) y la cuenta la nota de la misma fecha de
[ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md). No cambia la API, lo
que lee la pantalla ni su cadencia.

- La leyenda del mapa abre plegada hasta 1440 px y abierta en pantallas más
  anchas. El botón «Leyenda» la abre y la pliega, y la pestaña recuerda esa
  elección ([vista](../../frontend/private-web/src/features/positions-map/PositionsMapPage.jsx),
  [leyenda](../../frontend/private-web/src/features/maps/ui/MapLegend.jsx)).
- Mientras el inspector de una posición está abierto, la leyenda abierta se
  aparta y vuelve como estaba al cerrarlo. Abierta a mano mientras tanto, se
  despliega a la izquierda del inspector, sin tapar «Cerrar detalle».
- El aviso «No se pudo cargar el mapa base…» y los demás avisos del centro
  superior quedan entre el bloque de datos de un vuelo y el menú abierto del
  riel, sin que ninguno los corte
  ([estilos del mapa](../../frontend/private-web/src/styles/occ-map.css)).

Probado con Vitest; sin captura ni revisión en el VPS.

## Búsqueda, filtros y textos del Mapa de posiciones (QA del 28 de noviembre de 2026)

Posterior al commit verificado de esta nota: describe el código de la rama
`fix/occ-qa-posiciones`, sin desplegar. Corrige los hallazgos POS-03, POS-04,
POS-07, POS-09, POS-11, POS-12, POS-14 y POS-16 de la QA; la nota de la misma
fecha de [ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md) los detalla.
No cambia la API, lo que lee la pantalla ni su cadencia.

- «Todas» vuelve a encuadrar todas las posiciones tras elegir una terminal, y un
  segundo clic vuelve a encuadrar
  ([vista](../../frontend/private-web/src/features/positions-map/PositionsMapPage.jsx)).
- La búsqueda filtra solo «Lista de posiciones»: el mapa conserva las posiciones
  de la terminal elegida. Con Enter abre la posición que nombra o, si ninguna
  coincide, selecciona el avión del tráfico con ese vuelo, indicativo o
  matrícula y abre su bloque de datos. Sin coincidencias dice «No se encontró
  ninguna posición, vuelo ni matrícula.», en un aviso que flota bajo el campo
  sin mover la barra. El texto de ayuda es «Posición, vuelo o matrícula…»
  ([búsqueda](../../frontend/private-web/src/features/positions-map/positionsMapMappers.js)).
- «Capas» lista solo lo que este mapa, fijado en PUJ desde zoom 13, puede
  dibujar. Ya no ofrece «Aeropuertos de la región», «Anillos de distancia»,
  «Día y noche», «Nubes por satélite» ni «Lluvia estimada»
  ([menú de capas](../../frontend/private-web/src/features/maps/core/layersMenu.js)).
- Las muestras de estado de la lista, la banda, la «Leyenda» de la barra y el
  inspector usan los colores del mapa para el tema activo: «Libre» es verde en
  todas ([muestra](../../frontend/private-web/src/features/occ-ui/OccStandSwatch.jsx)).
- El inspector dice «Avión máximo: fuselaje estrecho» (EN «narrow-body»). La
  tarjeta del avión bajo el puntero escribe la ruta, la velocidad y la
  aerolínea como el bloque de datos. Los textos en inglés de los mapas usan la
  ortografía estadounidense («Center», «Color», «licenses»).

Probado con Vitest, ESLint y el typecheck; sin captura ni revisión en el VPS.

## Estados de vuelo que no se adelantan a los hechos (PAN-01, MON-06)

Posterior al commit verificado de esta nota: describe el código de la rama
`fix/occ-qa-estados` (28 de noviembre de 2026, sin desplegar), que esa
verificación no cubre. Las decisiones están en la nota del 28 de noviembre de
2026 de [ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md). La
QA de ese día en el VPS vio llegadas en el aire mostradas como aterrizadas, con
una hora «real» en el futuro: el proveedor manda su hora de pista también como
predicción de un vuelo que todavía espera.

- **Panorama**
  ([tablero](../../frontend/private-web/src/features/dashboard/noc/boardModel.js),
  [cifras](../../frontend/private-web/src/features/dashboard/noc/consoleModel.js)).
  Una tira dice «real» solo de una hora que ya pasó. Una hora futura es «est.»
  con «en N min». Una llegada cuyo avión el mapa muestra en vivo y en el aire no
  dice «Aterrizó». «Llegan en 60 min» cuenta las llegadas que el tablero muestra
  por llegar en la próxima hora, incluidas las de «Por importar».
- **Monitoreo de vuelos y mapas**
  ([tablero](../../frontend/private-web/src/features/flight-monitoring/flightBoardModel.js),
  [bloque del vuelo](../../frontend/private-web/src/features/maps/ui/FlightDataBlock.jsx),
  [panel de «Seguir en 3D»](../../frontend/private-web/src/features/maps/ui/followPanelModel.js)).
  Siguen la misma regla: el bloque dice «Llega 22:48 · en 22 min», nunca
  «Aterrizó 22:48 · en 22 min», y el panel no da «Real» de una hora por venir.
  El diálogo de vuelos del proveedor dice «aterriza est.» o «despega est.».
- **API.** El contrato no cambia, pero `GET occ/map/flights` y el feed dejan de
  tratar como real una hora de pista futura, así que la API necesita su propio
  despliegue además del de la web.

Se verificó con pruebas unitarias y de componentes de la web y con las pruebas
de la API; no se revisó en un navegador ni en el VPS, y nada de esto acredita
un despliegue.

### Salidas en el aire y tablero vacío de Monitoreo (PAN-02, MON-09)

Misma rama y mismo día, sin desplegar; las decisiones están en la nota de
[ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md) sobre PAN-02.

- **Salidas en el aire**
  ([regla](../../frontend/private-web/src/features/maps/core/airborneDeparture.js)).
  Una salida sin hora real cuyo avión el mapa muestra en vivo y en el aire ya
  salió, si su hora prevista no queda más de 30 minutos por delante. Panorama y
  su lista de pendientes dicen «En vuelo», nunca «Debía salir»; el bloque del
  vuelo dice «Salió 15:08 · ADS-B est.»; el tablero de Monitoreo dice «En
  vuelo» y la cuenta en ese filtro.
- **Tablero vacío de Monitoreo**
  ([tablero](../../frontend/private-web/src/features/flight-monitoring/components/FlightBoard.jsx)).
  El tablero lista solo los vuelos importados. Vacío, dice «Ningún vuelo
  importado todavía.» y, si el mapa dibuja vuelos de AVIAM sin importar, cuántos
  son y que se importan desde «Por importar» o con «Importar vuelos» en el
  tablero de Panorama.

Se verificó con pruebas unitarias y de componentes de la web; no se revisó en
un navegador ni en el VPS, y nada de esto acredita un despliegue.

### Revisión de las salidas en el aire y de la hora de pista (29 de noviembre)

Misma rama, sin desplegar; las decisiones están en la nota del 29 de noviembre
de [ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md).

- **Solo cuenta un avión que sale.** El avión en vivo en el aire de una salida
  la da por despegada solo si el emparejador lo dio por el indicativo o si
  sube. El avión que todavía llega en aproximación, dado a la salida por su
  matrícula, no la quita de «Debía salir».
- **La hora de pista se juzga cuando el proveedor la dijo.** Una hora de pista
  prevista que nadie refrescó sigue siendo una estimación cuando el reloj la
  pasa, en las propuestas igual que en los tramos importados, hasta el
  siguiente sondeo. Importar el vuelo no la vuelve real.

Se verificó con pruebas unitarias y de componentes de la web y con las pruebas
SQL de la API en LocalDB; no se revisó en un navegador ni en el VPS, y nada de
esto acredita un despliegue.

### Una rotación no deshace un aterrizaje (29 de noviembre, R4-ESTADOS)

Rama `fix/occ-r4-estados`, sin desplegar. Las decisiones están en la nota del 29
de noviembre de [ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md)
sobre R4-ESTADOS.

- **La llegada aterrizada sigue aterrizada.** Cuando su avión despega como el
  vuelo siguiente (TS286 → TS287, C-GOIE), el avión pasa a la salida de la
  misma visita o queda como otro tráfico. La llegada no vuelve a «Debía llegar
  … hace 1 h 47 min» ni a «est.», y «Seguir en 3D» sobre ella no sigue nada en
  el aire
  ([regla](../../frontend/private-web/src/features/maps/core/airborneDeparture.js)).
  En la API, el emparejador da el avión al vuelo cuyo indicativo emite si la
  matrícula solo nombra vuelos que ya ocurrieron.
- **En tierra es aterrizada.** Una llegada cuyo avión el ADS-B muestra en
  tierra en el aeródromo después de su hora dice «Aterrizó 20:57 · ADS-B est.»
  y «aterrizó hace 6 min» antes de la siguiente lectura del proveedor.
- **«llega en N min» solo de lo que se acerca.** El panel de «Seguir en 3D»
  muestra la distancia sin la cuenta cuando el avión se aleja de Punta Cana o
  es una salida.
- **Una salida vista en el aire sigue en el aire.** La pestaña la recuerda
  durante la jornada
  ([memoria](../../frontend/private-web/src/features/maps/core/airborneMemory.js)).
  Al salir de la cobertura ADS-B la salida dice «En vuelo» o «Salió … est.» y
  no vuelve a «Debía salir».
- **Revisión (1 de diciembre de 2026, sin desplegar).** Una llegada aterrizada
  solo cede su avión en el aire si sube o se aleja fuera del área de
  aproximación; la que todavía baja o se acerca sigue siendo la llegada aunque
  su hora de pista haya pasado. La pestaña solo recuerda una salida con su
  indicativo o con prueba de salida fuera del área de aproximación, y la olvida
  si su avión vuelve a verse en tierra en el aeródromo (nota del 1 de diciembre
  de [ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md)).

Se verificó con pruebas unitarias y de componentes de la web y con las pruebas
unitarias del emparejador de la API. No se revisó en un navegador ni en el VPS,
y nada de esto acredita un despliegue.

### Ronda 4 de los mapas: «Seguir», Posiciones y la QA del 29 de noviembre (1 de diciembre de 2026)

Rama `fix/occ-r4-mapas`, que reúne R4-ESTADOS, R4-SEGUIR, R4-POSICIONES y el
pulido con los arreglos de mapas de la QA del 29 de noviembre. Sin desplegar.
Las decisiones están en la actualización del 1 de diciembre de 2026 de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).

- **«Seguir» no suelta al avión elegido.** Un vuelo «Sin actualizar desde…»
  se sigue y se encuadra donde se vio por última vez. Sin ninguna posición
  conocida, «Seguir» espera y explica el motivo también al teclado y al lector
  de pantalla. Orbitar arrastrando ya no elige
  lo que hay donde se suelta, y el «Seguir» 2D deja libre el bloque de datos.
- **Mapa de posiciones.** La posición elegida queda a la vista aunque su
  inspector o la leyenda se abran mientras la cámara se mueve, salvo que la
  persona la haya sacado de la vista arrastrando el mapa; la rueda y el
  trackpad son gestos de la persona, que un panel plegado no deshace; el «sin
  resultados» de la búsqueda flota bajo la barra.
- **«Seguir en 3D».** Plegado a 1366, su cabecera y el bloque de datos no se
  tapan y la órbita deja el avión fuera de ambos. Dice una sola llegada: la
  estimada del vuelo («llegada est. 14:02», igual que «Est.» en los horarios) y,
  solo sin ella, «llega en N min». Abierto, la clave inferior conserva al menos
  10 rem en una línea.
- **Monitoreo y el globo.** Sin espacio en el lienzo no se encuadra, así que
  desaparece «Map cannot fit within canvas». «0 Mundo» conserva su centro a
  1366, 1440 y 1920. «Noche» se escribe una vez por lado de la noche y, de
  lejos, los aeropuertos llevan su código corto (SDQ, JFK, EWR) para que los
  dominicanos y los de EE. UU. quepan.
- **Panorama y Rampa.** «Posición por asignar» cede ante las etiquetas del
  tráfico (PAN-03). En Rampa el viento se escribe al norte de las posiciones,
  lejos de la columna de controles, y también cede ante esas etiquetas (PAN-08). La leyenda del mapa explica cada
  marca con las mismas palabras que «Leyenda» de la barra (POS-09,
  [ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md)).
- **Mejor esfuerzo.** En «Muy cerca» cada luz del avión se encoge según su
  propia distancia (SEG-12) y, en reposo, el mapa prepara los rótulos de la
  rampa antes del primer «Seguir en 3D» (SEG-05); ninguno de los dos se ha
  medido en un navegador. TRB-05 queda como límite: el instante más nuevo de
  GIBS puede faltar unos minutos y el bucle lo salta y lo reintenta cada 60 s.

Se verificó con pruebas unitarias y de componentes de la web. No se revisó en
un navegador ni en el VPS, la pasada visual de Playwright está pendiente, y nada
de esto acredita un despliegue.

### Capas por pantalla, brújula y cobertura del día (1 de diciembre de 2026)

Rama `fix/occ-capas-brujula-cobertura`, sobre la ronda 4 de los mapas. Sin
desplegar. Las decisiones están en las actualizaciones del 1 de diciembre de
2026 de [ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md) y
[ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md).

- **Capas guardadas por pantalla y vista (CN-64).** Cada pantalla de mapa
  guarda en este navegador sus capas de Tráfico y Referencias por vista, tal
  como se eligieron, en `elevant-occ-map-layers:v2:<pantalla>`; apagar una capa
  en Rampa ya no la apaga en Aeródromo ni en otra pantalla. Un cambio hecho en
  otra pestaña llega a los mapas abiertos. Las elecciones de la antigua
  `elevant-occ-map-layers:v1` (descrita más arriba, en M5) se traspasan una vez
  a todas las vistas de las pantallas con menú de capas (Panorama, Monitoreo y
  Mapa de posiciones) y luego se borran; Planificación sigue los valores de
  cada vista. El clima sigue con su propia entrada. *Reemplazado en la rama del
  10 de diciembre de 2026: las capas pasan a la cuenta (ver
  [Capas en la cuenta y aeropuertos verdes](#capas-en-la-cuenta-y-aeropuertos-verdes-10-de-diciembre-de-2026)).*
  El Mapa de posiciones recuerda 2D o 3D (`elevant-occ-map-3d:v1:posiciones`;
  3D si no hay nada guardado).
- **Brújula con el norte rojo (CN-49).** La brújula ya no se invierte: el pico
  norte es rojo y el sur blanco, con contorno oscuro, iguales en el tema oscuro,
  en el claro y en colores forzados. Solo CSS.
- **«Nadie cubre posiciones hoy» (CN-45).** Cuando el tablero de posiciones del
  día tiene posiciones y ninguna tiene cobertura, «Pendientes de la jornada»
  de la consola NOC lo dice primero, en ámbar, con el enlace «Asignar
  posiciones» a Cobertura de posiciones, solo para quien puede verla. Usa la
  lectura de posiciones que la consola ya hacía (sin peticiones nuevas) y no
  aparece mientras carga, si falla o si su última actualización falló; en esos
  casos «Pendientes» lo dice con su nota y no afirma «No hay pendientes.».

Se verificó con pruebas unitarias y de componentes de la web. No se revisó en
un navegador ni en el VPS, la pasada visual de Playwright está pendiente, y nada
de esto acredita un despliegue.

### Corrida 4: aterrizajes en tierra, la clave de «Seguir» y restos (2 de diciembre de 2026)

Rama `fix/c4-noc-mapas`. Sin desplegar. Las decisiones están en las
actualizaciones del 2 de diciembre de 2026 de
[ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md),
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md) y
[ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md).

- **Llegada con el avión ya en tierra (CN-65).** El avión de una llegada en
  tierra en PUJ cuenta como aterrizado a cualquier velocidad, también en la
  carrera de aterrizaje. Su hora es la menor entre la estimada y la primera vez
  que se vio en tierra, y la pestaña la recuerda aunque el avión se estacione
  fuera de la cobertura ADS-B. El tablero, «Pendientes» («aterrizó ahora») y el
  bloque de datos ya no dicen «llega en N min» ni «debía llegar». Una página
  abierta o recargada después lee la última posición «sin actualizar» en tierra
  en el aeródromo; sin ella, una recarga vuelve a «debía llegar» hasta la
  lectura del proveedor. La tira del tablero todavía no antepone «aterrizó» a
  una hora estimada.
- **Salida en una página abierta (PAN-02).** Una salida que la página vio en el
  aire sigue salida cuando su avión pasa a «sin actualizar» o «estimado» y esa
  posición se aleja del campo sin descender (una subida vista una vez cerca del
  campo y luego en final corta no cuenta); en una página nueva basta una
  posición vieja que ya pruebe la salida.
- **La clave en «Seguir en 3D» (CN-73).** La escala de altitud, el crédito de
  adsb.fi y «Leyenda» se ven en todas las vistas, y con el panel abierto la
  escala y el crédito usan todo el ancho a la vista.
- **«Seguir» en 2D (CN-74).** El encuadre deja el avión por encima de la clave
  de altitud y del crédito.
- **Restos de la ronda 3 y 4.** Una sola muesca de la rueda cuenta como gesto;
  «Completadas» ya no se parte a 1366; la leyenda abierta junto al inspector a
  1366 aparta la posición elegida también con el mapa girado; el globo de
  Monitoreo solo nombra, por debajo del zoom 4, los países de la región y los
  mares cercanos (MON-05).
- **SEG-05, límite documentado.** La primera «Seguir en 3D» a 1920 tuvo en la
  corrida 4 una tarea larga de 107 ms (antes 128-158 ms). No se cambia.

Se verificó con pruebas unitarias y de componentes de la web. No se revisó en
un navegador ni en el VPS, la pasada visual de Playwright está pendiente, y nada
de esto acredita un despliegue.

### El avión seguido avanza cada fotograma (C4F, 9 de diciembre de 2026)

Rama `fix/estimado-fluido`. Sin desplegar. Las decisiones y la medición están
en la actualización del 9 de diciembre de 2026 de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).

- **Sin saltos al seguir.** El 7 de diciembre, en «Seguir en 3D», los vuelos
  demo o estimados (CM9007, CM9009) avanzaban a saltos cuando la capa 3D no
  animaba el tráfico: la cámara y el avión seguido tomaban la posición de la
  última escritura (unas 7 por segundo en rodaje). Ahora el avión seguido sale
  de sus fotogramas clave en cada fotograma, y la cámara de «Seguir en 3D» y la
  de «Seguir» en 2D avanzan con él. Con movimiento reducido se movía una vez
  por segundo; desde «Siempre fluido» (abajo), también cada fotograma.
- **Etiqueta, anillos y placa con el avión.** Mientras la capa 3D no las
  dibuja, la etiqueta, el anillo de selección, el anillo de estimado y la placa
  «Demo» del avión seguido se mueven con él entre escrituras, como mucho cada
  100 ms y nunca cada fotograma (CN-18: cada escritura recoloca toda la fuente
  del tráfico); el resto del tráfico conserva el ritmo de escritura de CN-18.
  Con «Seguir en 3D», una vez que la capa dibujó al seguido completo, ya no
  devuelve sus marcas al GeoJSON mientras compila una malla: se acaban la
  etiqueta doble y el anillo que parpadeaba. Solo las del seguido: un avión
  nuevo cuya malla aún compila conserva su icono GeoJSON (HOTFIX-3D).
- **Diagnóstico.** El contenedor del mapa lleva `data-occ-traffic-animated` y
  `data-occ-traffic-write-ms`, sin texto visible en el OCC.
- **Medición.** `tests/visual/lab/map-lab.follow-fluency.spec.mjs` mide la
  cámara de «Seguir en 3D» en cada fotograma dibujado en `airfield-follow-taxi`
  y `airfield-demo-taxiing`, con la capa animada y sin animar (interruptor del
  laboratorio `?animate=off`). En SwiftShader, sin capa animada, la cámara se
  movía en 0 de unos 45 fotogramas entre escrituras y luego saltaba unos 9 px;
  ahora se mueve en todos, con pasos de 4,5 px como máximo.

Se verificó con pruebas unitarias y de componentes de la web y con esa spec en
el laboratorio. No se revisó en el VPS, faltan las suites visuales `occ` y `lab`
completas en los dos temas, y nada de esto acredita un despliegue.

### Siempre fluido: los aviones se mueven cada cuadro aunque Windows pida movimiento reducido (9 de diciembre de 2026)

Rama `fix/movimiento-siempre-fluido`, por decisión de Erick del 9 de diciembre
de 2026. Las decisiones y la medición están en la actualización de esa fecha
de [ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).

- **Causa.** Con C4F ya en el VPS, los vuelos demo seguían viéndose congelados
  en todas las vistas del OCC en el PC de Erick. Windows tenía apagados los
  «Efectos de animación», así que Chrome pedía movimiento reducido y el mapa
  daba un paso por segundo: 3,1 repintados por segundo frente a 60,1 en el
  mismo PC y con la misma página. Para revisar otro equipo: en Windows,
  Configuración › Accesibilidad › Efectos visuales › «Efectos de animación».
- **Decisión.** Los aviones y las cámaras de «Seguir» y «Seguir en 3D» se
  mueven cada cuadro aunque el sistema pida movimiento reducido. El ajuste
  solo deja instantáneas las transiciones de un paso, como enganchar
  «Seguir», cambiar entre 2D y 3D o entrar en «Seguir en 3D»; quieto el bucle
  del clima; y sin animar lo decorativo, como fundidos, el parpadeo de una
  alerta urgente y la pantalla de arranque.
- **Un avión que sale de una parada.** Un avión que esperaba en medio de su
  rodaje quedaba quieto al terminar la espera si nada más se movía a la vista,
  hasta la siguiente lectura, y entonces saltaba. Por ejemplo, el demo de
  30 minutos espera unos 30 s antes de entrar a su posición y quedaba quieto
  hasta el calzo. Ahora el final de cada espera despierta el mapa, y el
  tráfico mantiene los cuadros mientras sus fotogramas clave lo muevan.
- **Medición.** `tests/visual/lab/map-lab.follow-fluency.spec.mjs` corre cada
  caso con y sin movimiento reducido. Suma un caso sin seguir: el demo en
  rodaje debe dibujarse en un sitio nuevo en casi todos los cuadros que el
  mapa dibuja. Con el código anterior y movimiento reducido, la cámara de
  «Seguir en 3D» avanzaba una vez por segundo, unos 10 m de golpe, y el demo
  sin seguir cambiaba de sitio en la mitad de los cuadros; ahora, en el 99 %
  o más.

Se verificó con pruebas unitarias y de componentes de la web y con esa spec en
el laboratorio. La comprobación en el VPS queda para después del despliegue, y
nada de esto acredita un despliegue.

### Reproducción exacta del tráfico real (10 de diciembre de 2026)

Rama `perf/aviones-reales-fluidos`, por decisión de Erick del 10 de diciembre
de 2026. Sin desplegar. Las decisiones, los números y los límites están en la
actualización de esa fecha «Reproducción exacta del tráfico real» de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md). No cambia la API ni lo
que el servidor lee de adsb.fi.

- **Causa.** En tierra, un avión real traía una señal cada 5 s, más o menos, y
  con 2 a 4 s de atraso. El mapa adivinaba dónde iba: el avión avanzaba unos
  6 s, quedaba quieto unos 2 s y se deslizaba hasta la señal siguiente.
- **Decisión.** En todos los mapas del OCC, los aviones reales se dibujan unos
  segundos detrás de la realidad y recorren los puntos que reportaron, con una
  curva entre cada dos señales
  ([`handoff.js`](../../frontend/private-web/src/features/maps/kinematics/handoff.js)).
  Cada avión tiene su retraso, según lo que tardan en llegar sus señales: unos
  6 a 7 s en el aeródromo y 12 s como mucho para el tráfico lejano en el aire.
  Los vuelos demo y los que se dibujan solo con su plan siguen en tiempo real.
- **Respaldo.** Si la señal siguiente tarda más que ese retraso, vale lo de
  antes: en tierra el avión se prolonga de 3 a 6 s y luego espera (CN-31 y M3).
- **Lo que se lee en pantalla.** «En vivo · hace N s» dice la edad de lo que se
  ve, y la altitud, la velocidad y el rumbo son los de ese instante. «Sin señal
  desde hace N s» cuenta desde la última señal. La estela y el tramo volado de
  la ruta terminan en el avión, nunca por delante.
- **Fase, calzos y «Ocupado · obs.», en tiempo real.** La fase del vuelo, los
  calzos y el push-back de la tablet no se retrasan, y la lectura de una
  posición ocupada por un avión observado sale de su última señal. Durante unos
  segundos el tablero puede decir «aterrizó» con el avión aún llegando en el
  mapa, y una posición puede decir «Ocupado · obs.» unos 3 o 4 s antes de que el
  avión se dibuje en ella (más si se lee cada 10 s).
- **Push-back.** Un avión empujado hacia atrás conserva el rumbo de su nariz si
  la señal lo trae, en vez de girarse hacia donde se mueve.
- **«Pausar movimiento».** La pausa no cambia el retraso de ningún avión: al
  reanudar, se dibuja tan tarde como antes.
- **Lecturas.** La web pide la imagen aérea cada 2 s mientras traiga lecturas
  del aeródromo, y conserva ese ritmo 20 s desde la última
  ([`useMapSituation.js`](../../frontend/private-web/src/features/maps/useMapSituation.js)).
  Son 27 lecturas por minuto en vez de 12. Al abrir el mapa, si la primera
  imagen llega demasiado pronto para saber si hay lecturas del aeródromo, la
  vuelve a pedir en menos de 6 s, no a los 10 s.
- **Presupuesto.** El tope de una pestaña del OCC pasa de 40 a 45 peticiones
  por minuto en reposo y a 55 en el minuto demo
  ([plan de peticiones](../../frontend/private-web/src/features/admin-occ/live/occRequestPlan.js)).
  La consola hace 37 y 52; Monitoreo y Mapa de posiciones, 34 y 55.
- **Riesgo antes de Production.** Fuera de Development la API admite 100
  peticiones por minuto por IP: dos pestañas de mapa tras la misma IP lo pasan
  en un minuto demo. El límite no se cambió.
- **Laboratorio.** `airfield-playback` muestra la reproducción y
  `airfield-playback-busy`, 70 aviones con todas sus estelas; `?playback=off`
  abre la misma escena con la conducta anterior. Las puertas están en
  [Reproducción del tráfico real en el laboratorio](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#reproducción-del-tráfico-real-en-el-laboratorio).

Se verificó con pruebas unitarias y de componentes de la web y con la spec del
laboratorio en los temas oscuro y claro, con dibujo por software. No se revisó en
el VPS, en una GPU real ni con tráfico real, y nada de esto acredita un
despliegue.

**Actualización (11 de diciembre de 2026).** Rama
`fix/aviones-reales-identidad`, sin desplegar. Al grabar Monitoreo en el VPS
con esta reproducción aparecieron tres defectos. Esta rama los corrige:

- **Un avión que cambia de vuelo** sigue su movimiento con el nombre nuevo,
  sin volver a empezar, y el vuelo que era deja de dibujarse quieto donde lo
  perdió, ni la salida de su escala por su plan. Si el avión sigue en tierra
  en el puesto de ese vuelo, el vuelo lo sigue dibujando allí, sin parpadear.
  Si el vuelo aún no ocurrió, se sigue dibujando. Hasta el 11 de diciembre de
  2026, un vuelo seleccionado que dejaba de dibujarse así dejaba de seguirse
  sin aviso. En la rama `fix/seguir-avion-que-cambia`, sin desplegar,
  «Seguir» y «Seguir en 3D» pasan la selección una sola vez al avión con su
  nombre nuevo, también en Monitoreo de vuelos, que elige los vuelos por su
  tramo. Siguen sin volver a encuadrarlo ni reiniciar la cámara: en 2D se
  conservan el zoom y la inclinación, y en 3D la vista y la órbita. Un aviso lo
  dice: «ZZ161 ya no tiene avión emparejado: sigues a su avión, ahora
  ZZZ161.». Nunca pasa con un vuelo demo ni mientras el vuelo sigue dibujado.
  Si el emparejamiento oscila y devuelve el avión al vuelo anterior, la
  selección vuelve a él; cada cambio se avisa una sola vez. Desde la segunda
  revisión (12 de diciembre de 2026, misma rama, sin desplegar), solo pasa la
  selección un seguimiento que ya tuvo dibujado ese avión: recargar el vuelo
  anterior o volver a elegirlo espera su posición con el aviso de siempre, sin
  vueltas. El aviso del paso sale cuando la página toma la selección nueva; si
  no la toma en 2 s, el vuelo espera como antes. Y ya no aparece ni un instante
  «El vuelo elegido no tiene posición en el mapa…» al cambiar el nombre. En la
  revisión de esa ronda (misma rama, sin desplegar, probada en vitest y de
  nuevo con la escena de laboratorio, 8 de 8 en cada tema): si la
  lectura trae el avión con su nombre nuevo pero el mapa no lo dibuja, el mapa
  dice que el vuelo espera su posición; solo cuenta el avión dibujado mientras
  se sigue, y un clic en otro vuelo que aún no se ha mostrado nunca se deshace.
  Está probado con pruebas unitarias del mapa, con la pantalla real de Monitoreo de
  vuelos en vitest y en el navegador con las escenas de laboratorio
  `airfield-follow-handoff-other`, `airfield-follow-handoff-next` y sus
  variantes en 3D (`map-lab.follow-fluency-handoff.spec.mjs`, 8 de 8 en cada
  tema, con dibujo por software). Allí la cámara se movió en todos los
  cuadros, con pasos de 1,26 px como máximo en 2D y 4,68 px en 3D, sin
  paradas, y el avión nunca se dibujó dos veces. No se probó en el VPS ni con
  una GPU real.
- **Una carrera de despegue cuyos puntos no traen rumbo** ya no se lee como un
  salto.
- **Un avión cuya señal vuelve lejos** aparece de golpe en el sitio nuevo, en
  vez de cruzar el mapa en medio segundo.

En la grabación de 4 minutos de Monitoreo, reproducida con esta rama, no
queda ninguna de sus 3 paradas, de su barrido ni de su avión dibujado dos
veces. El detalle está en la actualización del 11 de diciembre de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).

**Actualización (14 de diciembre de 2026, D13).** Rama
`perf/seguir-3d-ruta-barata`, sin desplegar. «Seguir en 3D» costaba unas
cuatro veces más que a principios de diciembre, y el aumento es real en su
mayor parte. Medido el 14 en el laboratorio de desarrollo sin el perfilador de
CPU, al seguir en 3D Development (`15631ca7`) bloquea el hilo principal una
mediana de 3 500 ms por minuto, `b6214ab1` unos 3 170 y `62d56032`, justo antes
de la reproducción del 10 de diciembre, unos 2 160: la reproducción lo
multiplica por 1,5 (con dos corridas de cada una). Las cifras del 13 (de 150 a
663 y 665 ms por minuto) salieron con el perfilador, una versión detrás de
otra y con una o dos corridas de cada una, y no prueban que fuera la carga de
la máquina: el perfilador esconde la cola de tareas largas. Según esos
perfiles, la mayor parte del aumento era la ruta del avión seguido: con la
reproducción el avión se mueve en cada cuadro, así que su ruta se rehace unas
6 veces por segundo en vez de 4,5 a 5, a unos 12 ms cada vez. Ahora la ruta
busca el punto más cercano del plan en una sola pasada (F1) y guarda, por
trayectoria, el tramo medido y sus últimas proyecciones (F2), así que cada
reconstrucción recorre el plan una vez y no tres. La ruta sale igual bit a
bit: F1 se comprueba contra el cálculo anterior; F2, contra la misma ruta
hecha sin nada guardado y, llamada a llamada, contra el cálculo anterior; y en
Node, contra la versión anterior, donde cada reconstrucción de la llegada del
laboratorio baja de 4,3 a 0,9 ms. En el laboratorio, Development (`15631ca7`)
frente a esta rama sobre esa misma base, en cinco corridas de cada una por
turnos y sin el perfilador, el tiempo bloqueado al seguir baja de una mediana
de 3 500 a 326 ms por minuto, por debajo de lo medido el 2 de diciembre, y las
tareas largas de 19 a 2, con los mismos cuadros por segundo. Las pruebas del
laboratorio de la ruta, la reproducción y el seguimiento pasan en el tema
oscuro y en el claro, con la rama ya sobre #283. La ruta se sigue rehaciendo
igual de seguido, porque espaciarla la dejaría detrás del avión, y no se
tocaron el atlas de rótulos, la velocidad de los rótulos, la telemetría ni el
panel de «Seguir en 3D» (F3), que queda en reserva porque este laboratorio no
permite decidirlo. No se midió con lo que trae #283, en producción, con una
GPU real ni en el VPS. El detalle está en la actualización de esa fecha de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).

### Capas en la cuenta y aeropuertos verdes (10 de diciembre de 2026)

Rama `feat/capas-en-la-cuenta`, por decisiones de Erick del 10 de diciembre de
2026. Sin desplegar. El detalle está en la actualización de esa fecha de
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md).

- **Las capas se guardan en la cuenta.** Tráfico, Referencias y Clima se
  guardan por pantalla (Panorama, Monitoreo, Mapa de posiciones y
  Planificación) y en un juego general para todas. Vale la elección de la
  pantalla; si no hay, la general; si tampoco, la de la vista. Antes se
  guardaban en el navegador y por vista, que sale del zoom: las capas cambiaban
  al acercar el mapa o al «Seguir» un vuelo, y en Monitoreo un clic podía
  perderse. Ahora el zoom, la vista, «Seguir» y los paneles no cambian nada de
  lo guardado, y lo elegido aparece en cualquier equipo donde entre la misma
  cuenta ([almacén](../../frontend/private-web/src/features/maps/core/mapLayerPreferences.js)).
- **Los menús «Capas» y «Clima» dicen dónde se guardan.** «Guardar cambios en»
  ofrece «Solo esta pantalla» o «Todas las pantallas»; cada casilla dice si su
  valor es de «Esta pantalla», «General» o «Por omisión»; y «Restablecer»
  pregunta antes de borrar. Debajo del campo, una línea dice cómo van:
  «Guardado en tu cuenta», «Guardando…», «Sin conexión: se guardará al volver»,
  «Renovando tu sesión: se volverá a intentar» o «Solo en este navegador» con
  su motivo
  ([campo](../../frontend/private-web/src/features/maps/ui/LayerScopeField.jsx)).
  Planificación no tiene menú de capas, pero aplica el juego general.
- **Con una API anterior** las capas se quedan en el navegador y el menú lo
  dice. Lo elegido antes en el navegador se traspasa una vez, sin pisar lo que
  la cuenta ya guarde.
- **Aeropuertos verdes.** Los internacionales vuelven al verde, los regionales
  al azul y los demás al blanco (gris oscuro en el tema claro), con Punta Cana
  en cian: son los colores de antes de PAN-05. Un aeropuerto es un anillo con
  un punto en el centro y una estación METAR un punto relleno, así que la forma
  los distingue ([colores](../../frontend/private-web/src/features/maps/style/mapColors.js)).

Se verificó con pruebas unitarias y de componentes, y las capas también con la
suite visual en los dos temas y la API simulada
([spec](../../frontend/private-web/tests/visual/occ/map-layers-account.spec.mjs)).
Nada está en el VPS: para guardar en la cuenta, allí hacen falta la migración
`AddAccountPreferences`, que aplica el paso de release de la base, y la API
nueva.

### Vuelos sin importar en su posición sugerida y aterrizajes sin confirmar (12 de diciembre de 2026)

Rama `fix/posicion-sugerida-y-aterrizaje-confirmado`, sin desplegar. Las
decisiones son de Erick y están en las notas de esa fecha de
[ADR-0042](../../docs/adr/0042-occ-air-picture-and-map-flights.md) (API) y
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md) (mapa). El 12 de
diciembre, en el mapa de PUJ, CM425 y UA2122, dos llegadas del proveedor que
nadie había importado, se dibujaron estimadas una encima de la otra en la
espera de plataforma de la calle de rodaje D.

- **La hora de pista del proveedor**
  ([regla](../../backend/Elevant.Application/Integration/ProviderRunwayTimes.cs)).
  Una hora de pista ya pasada es real solo si la misma lectura del proveedor ya
  no espera el vuelo. Lo sigue esperando cuando su estado dice que no aterrizó
  o no salió. En una llegada lo dicen Expected, CheckIn, Boarding,
  GateClosed, Delayed, los cancelados y Diverted; solo Arrived dice que
  aterrizó. Las palabras de un vuelo en el aire (Departed, EnRoute,
  Approaching) no dicen nada, porque el proveedor suele tardar un sondeo en
  pasar a Arrived tras un aterrizaje real. También lo sigue esperando cuando su
  estado no dice nada y su hora revisada es posterior: más de 30 minutos
  en una llegada, cualquier hora en una salida. Mientras tanto es una
  estimación. UA2122, con su hora de pista a las 15:21Z, el estado Expected y
  la hora revisada a las 17:35Z, ya no llega aterrizado. Vale para el mapa, el
  sync del feed, la importación y el emparejador ADS-B. Un tramo que el feed
  escribió aterrizado antes de este cambio se lee como estimación hasta el
  siguiente sondeo.
- **La posición sugerida llega al mapa.** Con
  `GET occ/map/flights?suggestedStands=true`, cada propuesta abierta trae la
  posición que preselecciona «Importar vuelos» (CN-28). El formulario y el
  mapa leen el mismo lote: todas las propuestas abiertas que muestra la
  revisión, con contrato y charter juntas, desde dos días antes de hoy, con el
  mismo tamaño de avión (el avión en vivo ya solo preselecciona el tipo). Dos
  vuelos que se solapan nunca reciben la misma posición, y se respetan las
  posiciones combinadas. Una llegada con el aterrizaje confirmado por el
  proveedor y sin salida emparejada retiene su posición mientras el mapa puede
  dibujarla allí, no solo una hora. Su salida trae la posición de su
  llegada. La fila trae también la terminal que anunció el proveedor
  (`terminalCode`). Un tramo importado conserva su posición real. Sin la
  pregunta, la respuesta es la de antes, porque la web desplegada rechaza las
  claves que no conoce
  ([caso de uso](../../backend/Elevant.Application/Operations/MapFlights/GetOccMapFlightsHandler.cs)).
- **El mapa lleva cada vuelo a su posición**
  ([estimación](../../frontend/private-web/src/features/maps/kinematics/estimator.js),
  [movimiento](../../frontend/private-web/src/features/maps/traffic/motionStore.js)).
  Una llegada sin importar rueda a su posición sugerida y se estaciona allí. Su
  bloque lo dice en la línea de la posición («Posición sugerida B22») y con la
  etiqueta «Sin importar», y su salida sale de esa posición. Sin sugerencia, espera en la espera de plataforma de su terminal
  (la B lleva a la de la terminal B). La web pide siempre `suggestedStands`:
  una API anterior lo ignora.
- **En tierra solo con un aterrizaje confirmado.** Una llegada real se dibuja
  en tierra solo si hay algo que confirme el aterrizaje: un avión ADS-B en vivo
  emparejado con ella (ahora o antes en la misma página), una hora real de
  pista o de llegada a la posición, el `BLOCK_ON` o la fase `landed` o
  `arrived`. Sin eso, la estimación se queda en el aire y se desvanece en 8 s
  al llegar al aterrizaje deducido. Cuando el mapa no la dibuja, el bloque
  dice «Aterrizaje sin confirmar · programado 11:30» (o «· estimado HH:MM»),
  desde 20 minutos antes de esa hora, en vez de «Sin posición todavía»
  ([bloque del vuelo](../../frontend/private-web/src/features/maps/ui/FlightDataBlock.jsx)).
  Una llegada que las pantallas vieron aterrizar por ADS-B ya tiene el
  aterrizaje confirmado: cuando termina su estimación, su bloque dice «Sin
  posición todavía», no «Aterrizaje sin confirmar».
- **10 minutos en la espera, siempre.** Hacia una espera de plataforma el
  rodaje ya no se ajusta a la hora en posición: el avión rueda a su velocidad
  habitual y espera allí 10 minutos como máximo.
- **«Importar vuelos» con la misma regla (13 de diciembre de 2026).** El
  diálogo juzga la hora de pista como la API, en el mismo instante: la lectura
  del proveedor que la mandó (un vuelo demo, ahora)
  ([`providerRunwayHappened`](../../frontend/private-web/src/features/dashboard/noc/boardModel.js)).
  UA2122 ya no dice «Aterrizó» ni «aterrizó 11:21»: dice «Programado» y «pista
  11:21 sin confirmar», sin el verde de un aterrizaje. Lo mismo una predicción
  que nadie volvió a leer después de su hora.
- **«Posición sugerida» en la ruta (13 de diciembre de 2026).** La marca de la
  posición en la ruta del vuelo elegido dice «Posición sugerida» cuando la
  posición es solo sugerida, a la llegada y en la salida que sale de ella
  ([ruta](../../frontend/private-web/src/features/maps/kinematics/flightRoute.js)).
  Una posición asignada sigue sin palabras. Las palabras se apartan del código
  de la posición, que el mapa dibuja en el mismo punto: debajo, si no arriba,
  si no a un lado. Junto al anillo, como las de la espera, el código las tapaba
  y el mapa las quitaba donde dibuja los códigos (revisión del 13 de diciembre
  de 2026,
  [capa](../../frontend/private-web/src/features/maps/traffic/trafficLayers.js)).
- **Restaurar con la misma regla (13 de diciembre de 2026).** La API da por
  pasado un vuelo cuando su hora de pista ocurrió según la regla, o cuando pasó
  la más tardía de sus horas de pista y revisada (sin ninguna, la programada).
  UA2122 descartado se veía «Programado» en «Descartadas», pero «Restaurar»
  respondía «Ese vuelo ya pasó»; ahora se restaura hasta su hora revisada
  ([almacén](../../database/DevelopmentDB/Elevant.Persistence/Integration/EfOccFlightFeedStore.cs)).
- **Lo que no cambia.** Dos llegadas confirmadas sin posición ni sugerencia
  que llegan a la misma espera con menos de 10 minutos de diferencia todavía
  comparten ese punto, como mucho mientras se solapan sus dos esperas.

Se verificó en local el 13 de diciembre de 2026, sobre Development
(`a3da433b`). En la API pasaron las pruebas unitarias y de arquitectura, las
del cliente compartido y la suite completa de integración con LocalDB (1 089 de
1 089). Tras la segunda revisión pasaron otra vez las de «Importar vuelos» y
las de los vuelos demo (35 de 35). En la web pasaron las 5 311 pruebas de
Vitest, entre ellas una que repite las filas del 12 de diciembre
([repetición](../../frontend/private-web/src/features/maps/traffic/motionStore.apilados.test.js)),
y las suites visuales del OCC y del laboratorio en los dos temas. Solo
fallaron las pruebas de la pantalla de arranque, que en esta máquina fallan a
ratos también en Development, y una de la consola que no abrió en 30 s y pasó
al repetirla. No se revisó en el VPS. La API necesita su propio despliegue, y
nada de esto acredita un despliegue.

## Revisión, importación y solicitudes (corrida 4, 2 de diciembre de 2026)

Rama `fix/c4-occ-revision`, con los arreglos CN-70, CN-71, CN-75 y CN-76 de la
corrida 4, aprobados el 2 de diciembre de 2026. Sin desplegar: nada de esto se
ha comprobado en el VPS.

- **Orden de Servicio aprobada sin firmas en el PDF (CN-76).** Diagnóstico: la
  regla de aprobación no tenía hueco; OCC sigue sin poder aprobar una Orden sin
  firmar o desactualizada (`service_order_unsigned`, `service_order_stale`). La
  operación PUJ-20261130-004 se entregó antes de su retroempuje. Sin el hito
  `PUSHBACK`, el ensamblador toma la salida del tramo de vuelo (`ActualAt` o, si
  no hay, `ScheduledAt`), y con esa hora se firmó la Orden. Después de la
  aprobación, el vuelo demo escribió el despegue en ese tramo (el feed del
  proveedor hace lo mismo). El contenido armado de nuevo ya no coincidía con la
  huella firmada, y la vista de documentos y el PDF de OCC lo dibujaban sin
  firmas («Firma: pendiente»). Ahora, en una operación aprobada, la Orden de
  Servicio sale de la versión sobre la que se aprobó, con su huella y sus
  firmas, en la vista de OCC y de la tablet, en el PDF de OCC y en la copia de
  la aerolínea. Esa versión es, entre las guardadas hasta la aprobación que
  se podían aprobar (firmada por completo, o corrección de OCC de una
  firmada), la más reciente que dice lo mismo que el contenido vivo salvo las
  horas de llegada y salida del tramo. La aprobación no guarda qué versión
  usó; por eso una corrección que OCC deshizo antes de aprobar no se muestra.
  Si el contenido cambió en algo más, la Orden se muestra viva y
  desactualizada. Solo se congela la Orden de Servicio: la aprobación no exige
  firmar el Reporte de Vuelo, el check-list de puente ni la solicitud de
  charter, así que esos formularios siguen mostrando su contenido vivo con
  las firmas desactualizadas. Aprobar, reabrir y registrar correcciones siguen
  comprobando el contenido vivo, y el estado de la Orden en el detalle de la
  revisión sigue siendo desactualizada. En una entrega aprobada, la pantalla
  lo dice como «Aprobada firmada; la hora del vuelo cambió después de
  aprobar», y «Reabrir revisión» explica que no se puede reabrir por ese
  cambio, en vez de decir que la Orden no está firmada. El servidor sigue
  rechazando la reapertura (`service_order_stale`). Hueco conocido, sin
  arreglar: si el despegue llega al tramo entre la entrega y la decisión de
  OCC, la Orden queda desactualizada antes de aprobar; OCC no puede aprobarla
  ni corregirla, y solo puede devolverla a rampa. El contenido firmado, las
  respuestas de la API y el esquema no cambian. Ver la actualización del 2 de diciembre de 2026 de
  [ADR-0032](../../docs/adr/0032-aviam-forms-signatures-and-walkaround.md).
  Fuentes: [firmas de la Orden](../../database/DevelopmentDB/Elevant.Persistence/Operations/ServiceOrderSignatures.cs)
  y [documentos de la operación](../../database/DevelopmentDB/Elevant.Persistence/Operations/EfOperationDocumentStore.cs).
- **«Importar escala» espera el catálogo (CN-70).** En «Importar vuelos»,
  mientras cargan las posiciones y los tipos de avión, el botón de cada llegada
  está desactivado y dice «Cargando posiciones…»; al llegar el catálogo, la
  escala se importa con la posición y el avión sugeridos. Si el catálogo falla,
  se puede importar sin ellos, como dice el aviso, y «Reintentar» vuelve a
  esperar. El servidor no aplica la posición sugerida: una importación hecha
  tras un fallo del catálogo sigue creando la escala sin posición. Fuente:
  [diálogo](../../frontend/private-web/src/features/planning/components/ProviderFlightsDialog.jsx).
- **«Revisión N» baja al decidir (CN-71).** Al aprobar o devolver una entrega,
  el servidor marca leídos sus avisos «Operación entregada para revisión»
  (CN-48) y anuncia cada lectura en el recurso `notifications` del feed de
  cambios de la cuenta que lo recibió. No se averiguó por qué en la corrida 4
  el número a veces no bajaba (no se descartó un anuncio tardío o perdido del
  feed). Ahora la pantalla de revisión, además, pide al shell del OCC que relea
  sus avisos después de una decisión registrada, y el número del menú baja en
  la misma pestaña sin esperar el anuncio. Una decisión rechazada no pide la
  relectura. Los avisos de entregas decididas antes de CN-48 siguen sin leer
  hasta que OCC los marque. Fuente:
  [revisión](../../frontend/private-web/src/features/review/CanonicalReviewRoute.jsx).
- **Solicitud sin segunda afiliación (CN-75).** Para una aerolínea que ya
  opera, «Aprobar y crear borrador» ya estaba desactivado; ahora la razón se lee
  debajo del botón (y es su descripción accesible): «No se puede aprobar: la
  aerolínea ya tiene un contrato vigente o en curso, o cuentas activas en el
  portal. Amplía sus servicios con una enmienda o una renovación de su
  contrato, o cancela esta solicitud.». La API también la rechaza con
  `409 airline_already_contracted`. Fuente:
  [solicitud](../../frontend/private-web/src/features/contracts/requests/CommercialIntakePage.jsx).

Se verificó con pruebas de componentes de la web (CN-70, CN-71, CN-75 y los
textos de CN-76) y con pruebas de integración en SQL Server LocalDB (CN-76).
Esas pruebas firman sin retroempuje, entregan, aprueban y reciben después el
despegue. También cubren un Reporte de Vuelo que cambió después de su firma y
una exclusión de OCC deshecha antes de aprobar. No se revisó en un navegador ni
en el VPS, y nada de esto acredita un despliegue.

## Listas de elección exacta y motivos de lo deshabilitado (10 de diciembre de 2026)

Rama `feat/listas-exactas` (carril L2 de los arreglos del 10 de diciembre de
2026). Sin desplegar: nada de esto se ha comprobado en el VPS. No cambia la API,
el snapshot de OpenAPI ni el cliente generado.

- **Componentes compartidos.**
  - [`Combobox`](../../frontend/private-web/src/components/Combobox.jsx) (AVIAM
    Web) y `OccComboboxField`
    ([campos del OCC](../../frontend/private-web/src/features/occ-ui/OccField.jsx))
    comparten el núcleo
    [`useCombobox`](../../frontend/private-web/src/components/useCombobox.jsx):
    solo vale una opción de la lista. Se busca por cada palabra en la etiqueta,
    la pista y las palabras clave, sin tildes ni mayúsculas. El valor de la
    opción solo cuenta escrito entero: los identificadores UUID v7 de los
    perfiles de rampa comparten el comienzo y el «7» de la versión, y un trozo
    como «01» o «7» encontraba agentes por su identificador oculto. Enter
    elige la opción de las flechas, la exacta o la única que coincide, nunca la
    primera de varias. Tab elige la de las flechas o la exacta, y salir del
    campo de otro modo, solo la exacta. Un texto que no nombra ninguna se queda
    en el campo con «Elige una opción de la lista.»
    («Elija…» en las pantallas que tratan de usted), marcado como inválido, y el
    valor queda vacío: el formulario no envía lo que el campo ya no muestra.
  - El valor vacío es el del campo sin elección, así que ninguna opción puede
    tenerlo: en desarrollo, la consola lo avisa una vez por etiqueta. Se usa un
    centinela, como el `none` de «Sin supervisor».
  - Una opción que no se puede elegir sigue en la lista con su motivo, en su
    nombre accesible y en un tooltip al lado de la lista (nunca encima) al
    pasar el ratón, al llegar con las flechas o al tocarla. Hay grupos con
    encabezado y un pie opcional. La lista flota con `position: fixed` junto a
    su campo, así que un panel no la recorta.
  - Una lista que se abre justo sobre una opción que no se puede elegir (al
    escribir su nombre completo) muestra el motivo junto a esa opción desde la
    primera vez. Antes el tooltip se colocaba antes que la lista, que seguía en
    la esquina superior izquierda de la ventana, y el motivo se quedaba allí.
  - Los avisos de la lista («Sin coincidencias con «…».», el texto de una
    lista vacía) se dicen desde una región `aria-live="polite"` presente desde
    el principio, fuera de la lista. Antes eran un `role="status"` que entraba
    en la página con la lista y ya con su texto, y un lector de pantalla no
    solía anunciarlo. No es `role="status"`: el estado propio de cada pantalla
    sigue siendo el único. La copia visible dentro de la lista es `aria-hidden`.
  - `Combobox` acepta `requiredMark={false}`: el campo se anuncia obligatorio
    (`aria-required`) sin el asterisco, para las pantallas cuyos demás campos
    obligatorios no lo llevan.
  - Los textos propios del campo siguen el trato de la pantalla, y van en
    inglés en una pantalla del marco del OCC cuya cuenta eligió inglés (los
    perfiles operativos de `/admin-occ/users`).
  - `OccButton` acepta `disabledReason`, y
    [`DisabledReason`](../../frontend/private-web/src/components/DisabledReason.jsx)
    hace lo mismo para otros botones: mientras el botón está deshabilitado, el
    motivo se lee junto a él y es su descripción accesible. Lo usan los tres
    formularios de Gestión Humana (abajo).
  - Contratos («Nombre del servicio») conserva «Otro»; un texto libre ya no se
    revierte en silencio, se queda con su error y guardar espera en el campo,
    como en «Unidad de cobro». El nombre y el código escritos para «Otro» ya no
    se pierden cuando una búsqueda en «Nombre del servicio» no nombra ningún
    servicio (el campo queda sin elección) ni cuando se elige otro servicio:
    «Otro» elegido de nuevo los trae de vuelta, y cerrar el formulario pregunta
    antes de descartarlos
    ([catálogo](../../frontend/private-web/src/features/contracts/catalog/CommercialCatalogPage.jsx)).
- **Listas convertidas.**
  - Gestión Humana: el agente de «Registrar carnet o permiso», «Registrar
    habilitación de equipo» y «Registrar solicitud» se busca por nombre o por
    número de empleado (antes la etiqueta empezaba por el número y escribir el
    nombre no encontraba nada). Solo vale un agente activo. El agente inactivo
    de un registro que se renueva se ve como opción que no se puede elegir, con
    su motivo, y el registro espera a que se elija otro
    ([opciones](../../frontend/private-web/src/features/human-resources/rampAgentOptions.js)).
    El mensaje bajo el campo ya no dice «… ya no está activo en rampa.» (en
    masculino, y también de un agente que solo faltaba en el directorio): dice
    «El perfil de rampa de … está inactivo: elige otro agente.» o «… ya no
    figura entre los agentes de rampa: elige otro agente.». El agente se
    anuncia obligatorio, como el
    `select` que reemplazó, sin asterisco. Mientras «Registrar permiso» (o
    «Guardar renovación»), «Registrar habilitación» o «Registrar solicitud»
    está deshabilitado, dice debajo qué falta: «Elige un agente de la lista.»,
    «Elige un agente activo de la lista.», el tipo de documento o el equipo, la
    consulta del ciclo actual o el motivo.
  - Supervisor de un agente de rampa, solo en la pestaña «Perfiles operativos»
    de los usuarios del Centro de Operaciones (`/admin-occ/users`; solo el
    departamento de Operaciones tiene esa pestaña). «Agentes de rampa» de
    Gestión Humana solo lista los perfiles, sin editarlos. La lista ofrece «Sin
    supervisor» y quién puede supervisar, y muestra con su motivo a quien no: el
    agente que se edita, un perfil inactivo (salvo el supervisor inactivo que ya
    tenía, que el servidor conserva) o uno que depende de él en la cadena de
    supervisión. Son las reglas que aplica el servidor al guardar
    (`supervisor_invalid`, `supervisor_cycle`). «Sin supervisor» es una opción y
    ya no el valor vacío: un nombre mal escrito no borra el supervisor, y
    «Guardar perfil» vuelve al campo sin enviar. Si después Esc o un texto
    vaciado quitan ese texto, el campo queda sin elección y lo dice: «Elige
    «Sin supervisor» o un agente de la lista.» (en inglés si la cuenta eligió
    inglés), y «Guardar perfil» sigue volviendo a él
    ([opciones](../../frontend/private-web/src/features/human-resources/users/supervisorChoice.js)).
  - «Estaciones» de Superadministración: la zona horaria se elige entre las
    zonas IANA que conoce el navegador (`Intl.supportedValuesOf('timeZone')`),
    con las habituales de AVIAM primero, o solo entre las habituales si el
    navegador no da la lista. Se busca por nombre, por ciudad o por el desfase
    de hoy («utc-4»), y la zona guardada de una estación siempre aparece. Antes
    un `datalist` aceptaba cualquier texto y la API lo rechazaba con
    `invalid_time_zone`
    ([zonas](../../frontend/private-web/src/features/governance/timeZoneOptions.js)).
    La zona se anuncia obligatoria, como el `input` que reemplazó, sin
    asterisco. Mientras el campo no tiene zona (un texto rechazado que Esc o un
    texto vaciado quitaron), dice «Elija una zona horaria de la lista.», y
    «Crear estación» y el «Guardar» de una estación vuelven a él sin enviar.
  - El paso de la zona horaria en la fase 2 del ciclo E2E de public-web
    ([`fase2-preoperacion.spec.ts`](../../frontend/public-web/tests/e2e-cycle/fase2-preoperacion.spec.ts))
    elige la zona en el combobox por su rol: la escribe, pulsa Enter y espera a
    verla en el campo. Con `getByLabel`, Playwright también encontraba el botón
    «Mostrar opciones de Zona horaria (IANA)» y la lista, y la fase fallaba en
    modo estricto.
- **Lista en la esquina con movimiento reducido.** En la suite visual (Chrome
  con movimiento reducido, como un Windows con los efectos de animación
  apagados), la lista del supervisor se dibujaba en la esquina superior
  izquierda de la ventana. La regla de movimiento reducido del OCC da a cada
  elemento una transición de 0,01 ms de todas sus propiedades, y la medida de
  la caja leía su sitio anterior. La lista y el tooltip ya no animan su
  posición
  ([colocación](../../frontend/private-web/src/components/floatingPlacement.js)).

Se verificó con pruebas de componentes de cada lista y de cada formulario
(búsqueda por nombre y por número, elección exacta, valor heredado visible
donde lo hay, envío bloqueado mientras falta y el campo sin elección tras Esc o
un texto vaciado) y con la spec visual
[`listas-exactas.spec.mjs`](../../frontend/private-web/tests/visual/occ/listas-exactas.spec.mjs)
del proyecto `occ`, en tema oscuro y claro, sobre el supervisor de
`/admin-occ/users` con sesión sintética y API simulada. La spec cubre también
la lista abierta justo sobre una opción que no se puede elegir, la región de
avisos y el supervisor sin elección tras Esc. Los formularios de Gestión
Humana, «Estaciones» y Contratos necesitan otras sesiones y solo los cubren sus
pruebas de componentes. El paso de la fase 2 necesita la pila completa y solo
se revisó leyéndolo. Nada de esto se ha comprobado en el VPS.

## Horarios, fallos del servidor y botones con motivo (10 de diciembre de 2026)

Rama `fix/horarios-y-validaciones`, carril L4 de los arreglos aprobados el 10 de
diciembre de 2026. Sin desplegar: nada de esto se ha comprobado en el VPS.

**Un fallo del servidor ya no se lee como un fallo de conexión** en las pantallas
que redactan sus errores con el módulo compartido
[`problemMessages.js`](../../frontend/private-web/src/services/problemMessages.js):

- Un `5xx` sin código del área dice «Falló el servidor; no es su conexión.
  Intente de nuevo y, si sigue, avise a soporte.». Si la Problem Details trae un
  `traceId` con forma de identificador, añade «con la referencia …», también en
  los servicios que rehacen el error: Revisión, cobertura, incidencias y los
  chárteres de Finanzas.
- Lo dicen en tú (`register: 'tu'`), como el resto de su pantalla: Revisión,
  dispositivos, datos maestros, posiciones, vuelos del proveedor, reportes de
  OCC, cobertura, y la configuración y los reportes verificados de Gestión
  Humana.
- Tras un `5xx` no se sabe si una escritura quedó guardada, y el aviso lo dice
  con lo que hay que comprobar o lo que protege el reintento
  (`uncertainServerError`). Así lo hacen decidir, ajustar o reabrir en Revisión;
  confirmar, corregir o reabrir un prepago de chárter; emitir una factura o
  cerrar sin cargo en «Por facturar»; reportar o mover una incidencia; guardar un
  tipo de permiso o de equipo de Gestión Humana; el horario semanal, y las altas
  y bajas de turnos. También la llegada, la asignación, la liberación y la
  ubicación en el mapa de posiciones; liberar o revocar una tablet; los datos
  maestros; importar, descartar o restaurar un vuelo del proveedor, y las reglas
  de cierre de Finanzas. Solo el comando que lleva su `Idempotency-Key` dice que
  el mismo envío no se aplica dos veces: la ubicación y las reglas de cierre no
  la llevan. Planificación lo dice con sus propios textos. Una lectura fallida
  solo dice que falló el servidor.
- «Revise la conexión e intente de nuevo» queda para la llamada sin respuesta:
  un fallo de red, un error sin estado o un `408`.
- Un fallo de red ya no se lee como datos mal escritos en Planificación, en la
  liberación y el relevo del agente, en el mapa de posiciones ni en las reglas de
  cierre de Finanzas. El servicio comprueba el cuerpo con las reglas del cliente
  compartido antes de enviarlo; lo que el cliente rechaza sigue siendo un dato
  inválido. Si la respuesta se pierde, el error llega sin estado y el reintento
  con los mismos datos conserva su `Idempotency-Key` donde el comando la lleva.
- El `412` se explica como un registro que cambió; el `422`, como datos que
  revisar; el `428` pide actualizar el registro antes de guardar, y el `429`,
  esperar un momento. Un `4xx` sin mensaje propio dice que el servidor no
  aceptó la solicitud.

Planificación redacta sus propios avisos en español e inglés
([Opciones OCC de turno por vuelo](occ-turnos-vuelo.md)).

**Los botones deshabilitados dicen qué falta y dónde se arregla** en
Planificación, Revisión, Gestión Humana, Contratos y Finanzas. El motivo se
escribe junto al botón, con
[`DisabledReason`](../../frontend/private-web/src/components/DisabledReason.jsx)
o con `disabledReason` de `OccButton`, y el botón lo nombra con
`aria-describedby`. El barrido solo explica: las condiciones que habilitan cada
botón no cambiaron. Ejemplos:

- «Nuevo vuelo»: la planificación del día no se pudo leer.
- «Validar asistencia»: qué aporte falta y dónde se registra.
- «Aprobar y crear borrador»: verificar la aerolínea, confirmar al representante
  o elegir una estación.
- «Enviar a Finanzas»: lo pendiente en «Antes de enviar a Finanzas».
- «Verificar» un permiso vencido: se rechaza para que la aerolínea envíe uno
  vigente.
- «Confirmar aplicaciones» de un pago: los importes que corregir.

No llevan motivo el botón cuyo propio comando está en curso ni el de página
anterior o siguiente cuando no hay más páginas. «Nuevo paquete», «Nueva factura
de proveedor» y «Nuevo proveedor» lo decían solo en el título; en la rama de los
[remates](#remates-de-mensajes-10-de-diciembre-de-2026) también lo escriben
junto al botón.

**Los horarios se validan en el campo antes de enviar.** El horario semanal de
Gestión Humana avisa del solape con el turno del día anterior o del siguiente,
del cruce de la medianoche y de más de 16 horas. Al ajustar un turno, solo
bloquea el solape que el cambio crea o alarga: el que ya existía se avisa y se
puede guardar, porque el servidor no tiene esa regla y un turno pasado no se
puede corregir. Un fallo de red en el horario semanal o en las ausencias ya no
se lee como datos mal escritos; un motivo de menos de 5 caracteres sin contar
los espacios se avisa sin enviar el cambio de la ausencia. «Copiar semana
anterior» se detiene en el primer `429` y cuenta aparte los turnos que faltan
por copiar, con la espera que piden. Si la lectura que sigue a un cambio falla, la
semana, ese aviso y el formulario abierto siguen en pantalla, y «Actualizar la
semana» la vuelve a pedir. Planificación avisa en el turno del día y en las
horas del vuelo. Las reglas compartidas viven en
[`shiftRules.js`](../../frontend/private-web/src/features/schedules/shiftRules.js).

**Brechas conocidas.**

- Revisión mezcla el trato: sus avisos de fallo y la decisión hablan en tú; sus
  mensajes por `code`, el de permiso, los recargos y la reapertura, en usted.
- El panel de la cola de Revisión no mostraba la referencia para soporte cuando
  fallaba su lectura; el detalle y el historial, sí. Se corrige en la rama de
  los [remates](#remates-de-mensajes-10-de-diciembre-de-2026).
- Los contratos del día que consulta OCC, la vigencia de un contrato, el catálogo
  de Contratos, el resumen de Gestión Humana, los perfiles de rampa, los reportes
  de Contratos, la clausura comercial en inglés y las notificaciones operativas
  ya distinguen la red del servidor y de los datos: ver
  [Remates de mensajes](#remates-de-mensajes-10-de-diciembre-de-2026). El chat
  nunca mandó a comprobar la conexión: sus avisos viven en
  [`chatMessages.js`](../../frontend/private-web/src/features/chat/chatMessages.js).

Se verificó con pruebas de componentes. No se revisó en el VPS, y nada de esto
acredita un despliegue.

## Remates de mensajes (10 de diciembre de 2026)

Rama `fix/remates-10dic`, carril L8 de los arreglos aprobados el 10 de diciembre
de 2026. Sin desplegar: nada de esto se ha comprobado en el VPS.

**Escrituras sin confirmar.** Tras un `5xx` o sin respuesta, estas escrituras
dicen que el cambio quedó sin confirmar y cómo seguir; una lectura solo dice que
falló el servidor. Se marcan con `asWrite` de
[`failedWrites.js`](../../frontend/private-web/src/services/failedWrites.js),
que ahora también tiene el texto en usted y en inglés:

- disparar, cancelar o terminar un vuelo demo y cargar las posiciones de Punta
  Cana; crear o guardar una estación;
- guardar, publicar, descartar o retirar un paquete de Finanzas, y los paquetes
  de un borrador de contrato;
- registrar, aplicar, revertir o devolver un cobro, y emitir una nota de ajuste.
  Tesorería pide reintentar con los mismos datos sin cerrar el formulario, porque
  el formulario guarda su `requestId` mientras sigue abierto;
- los comandos de Cuentas por pagar, que repiten su `requestId` con
  «Reintentar acción»;
- la vigencia de un contrato, ocultar, reactivar, editar o dar de baja un
  servicio del catálogo, y notificar, decidir o republicar una clausura.

Cobertura de posiciones lo dice igual (11 de diciembre de 2026). Asignar,
liberar y guardar los atributos de una posición llevan su clave. Las reglas de
la terminal y de las posiciones combinadas no: el aviso pide comprobarlo antes
de repetirlo, y la pantalla vuelve a leer el tablero, que dice si quedó
guardado.

Todas llevan una clave que el reintento con los mismos datos repite, salvo
«Crear servicio». Ese aviso pide buscar el servicio en el catálogo antes de
guardarlo de nuevo. `commercialApi` entrega ahora el `traceId` de la Problem
Details, así que esas pantallas añaden la referencia para soporte.

**Red, servidor y datos.** Antes, un fallo de red se leía como un dato mal
escrito. Ahora los datos que el cliente compartido rechazaría se comprueban antes
de enviarlos, y lo que queda sin respuesta habla de la conexión o del resultado
sin confirmar:

- la fecha de los contratos listos del OCC;
- los plazos de la vigencia de un contrato
  ([`ContractValidityForm.jsx`](../../frontend/private-web/src/features/contracts/agreements/ContractValidityForm.jsx));
- el servicio de una acción rápida del catálogo, que responde `invalid_service`.

Una foto o un video que no se cargó dice que el servicio no se envió, y su
formato solo se menciona si el servidor rechazó el archivo (`media_rejected`).
Lo mismo vale para la foto de un perfil de rampa. Los formularios de Tesorería
muestran su propio motivo, por ejemplo «Indique el importe para al menos una
factura.», en lugar de «Revise la conexión».

**Fallos del servidor.** Estas pantallas ya no mandan a comprobar la conexión
cuando falla el servidor: dicen que falló el servidor, con la referencia cuando
llega:

- el resumen de Gestión Humana, solo en español, y los perfiles de rampa, en
  español y en inglés;
- los indicadores de los reportes de Contratos;
- la clausura de servicios en inglés;
- marcar una notificación del OCC como leída.

`problemMessage` escribe sus mensajes compartidos en inglés con
`language: 'en'`.

**Referencia para soporte y peticiones canceladas.** `commercialApi`
([`commercialGovernanceApi.js`](../../frontend/private-web/src/services/commercialGovernanceApi.js))
conserva el `traceId` solo si tiene forma de identificador, con la misma
comprobación que `problemReference`. Así, los mensajes de
`commercialProblems.js` dan la referencia tras un `5xx`. Una petición que su
pantalla canceló sale como el `AbortError` que es y no como «No hay conexión
con ELEVANT»; ninguna pantalla que cancela la muestra como fallo. Sigue sin
tiempo máximo de espera propio: solo «Restablecer clave» pone el suyo. En
Revisión, si falla la lectura de la cola, el panel dice «No se pudo cargar la
cola de revisión.» seguido del motivo, con la referencia tras un `5xx`, igual
que el detalle y el historial
([`CanonicalReviewRoute.jsx`](../../frontend/private-web/src/features/review/CanonicalReviewRoute.jsx)).
Sin respuesta, el motivo es «No llegó la respuesta del servidor. Revisa la
conexión e intenta de nuevo.», sin repetir que no se pudo cargar. En inglés, el
motivo se escribe desde el estado en inglés y no añade la frase en español del
servicio; la referencia solo aparece si el error la trae, y
`occReviewService` todavía no la conserva (11 de diciembre de 2026).

**Motivos junto al botón.** «Nuevo paquete», «Nueva factura de proveedor» y
«Nuevo proveedor» escriben junto al botón, y enlazan con `aria-describedby`, por
qué esperan: que carguen sus datos, que la carga falló (pulsar «Actualizar» o
«Reintentar carga») o que la cuenta no tiene estaciones. Antes lo decían solo en
el título, al pasar el ratón. Si la carga responde `403`, el motivo dice que el
acceso ya no permite consultar esos datos, porque volver a cargar no lo arregla
(11 de diciembre de 2026).

**El ojo de la contraseña.** El botón que muestra u oculta la contraseña
([`PasswordField`](../../frontend/private-web/src/components/PasswordField.jsx))
se coloca sobre la fila del campo y ya no sobre la caja que también recibe el
mensaje de validación. Así no baja hacia el borde cuando aparece el mensaje en
«Restablecer clave», los accesos, Clientes y el cambio de clave del primer
ingreso. El margen superior del campo pasa a esa caja, para que el ojo quede
centrado en el campo.

**Detalles de pruebas y avisos emergentes (11 de diciembre de 2026).** Al salir
de una pantalla con un aviso emergente abierto,
[`useToast`](../../frontend/private-web/src/hooks/useToast.js) cancela su
temporizador en vez de dejarlo correr hasta que vence; el usuario no notaba
nada. La prueba de la leyenda del mapa que comprueba que la leyenda no se
posiciona por su cuenta
([`MapLegend.test.jsx`](../../frontend/private-web/src/features/maps/ui/MapLegend.test.jsx))
llevaba dos caracteres de retroceso invisibles en lugar de `\b` y pasaba
siempre; ahora comprueba la clase.

Con un `5xx`, los contratos listos del OCC dicen «No se pudieron cargar los
contratos listos.» antes del motivo compartido (11 de diciembre de 2026). Sin
respuesta o con un `408` lo dicen una sola vez y piden revisar la conexión. Si
la respuesta llega pero esta web no la puede leer (otra versión de la API),
dicen que la respuesta del servidor no se pudo leer y piden avisar a soporte, en
lugar de culpar a la conexión.

El error forzado de la vista previa de Planificación, que solo existe en
desarrollo, vuelve a decir «Intente de nuevo; si sigue, avise a soporte.»: no
hay un fallo real del que culpar a la conexión.

Se verificó con pruebas de componentes. Las specs occ de Planificación (el día
leído con un `500`), de Revisión (la cola que no se pudo leer) y de Contratos
listos (el error) se actualizaron con el texto nuevo y, al 11 de diciembre de
2026, falta correrlas; la de
Planificación ya había pasado en los dos temas ese día con el texto anterior
([turnos del OCC](occ-turnos-vuelo.md)). No se revisó en el VPS.

## Datos del avión y errores por campo (16 de diciembre de 2026)

Desde el 16 de diciembre de 2026 (hallazgo 3 del 15 de diciembre; sin desplegar en el VPS), en la rama `feat/datos-del-avion`:

- **«Registrar llegada»** (Mapa de posiciones) trae la matrícula del vuelo cuando la escala ya la tiene, y el tipo actual sigue como opción preseleccionada («Mantener el actual (A320)»). Cada error aparece bajo su campo, con borde rojo y `aria-invalid`, y el foco va al primer campo con error. Los errores posibles son la matrícula, la hora y el motivo. Si ELEVANT rechaza el tipo (`aircraft_type_unavailable`, `aircraft_type_locked`) o pide el motivo (`reason_required`), el mensaje sale bajo ese campo y no en la línea general.
- **Datos maestros › Tipos de avión** lee el catálogo con `includeMtow=true`. Muestra y edita el MTOW de cada tipo; si se vacía, se borra. Al crear un tipo, el MTOW es opcional. Un valor fuera de 5 000–600 000 kg se explica como `invalid_aircraft_type_mtow` antes de enviarse. Ese MTOW es el que la tablet propone en «Datos del vuelo».

## Contraseñas, validaciones, turnos e importación (hallazgos del 16 de diciembre de 2026)

Desde el 16 de diciembre de 2026, en la rama `fix/hallazgos-16dic-web` (solo AVIAM Web; sin desplegar en el VPS):

- **Contraseña temporal de «Solicitudes aprobadas».** Superadministración usa el mismo campo que los usuarios de departamento ([`GeneratePasswordField`](../../frontend/private-web/src/features/department-users/GeneratePasswordField.jsx)): la política bajo el campo, lo que le falta a la contraseña escrita (por ejemplo «al menos 14 caracteres (tiene 6), una mayúscula sin tilde (A-Z) y un símbolo»), «Generar contraseña» y «Copiar». Si el servidor responde `password_policy`, el mensaje enumera la política: mínimo 14 caracteres, una mayúscula, una minúscula, un número y un símbolo ([mensajes](../../frontend/private-web/src/services/commercialProblems.js)). El cambio de contraseña del primer ingreso también muestra la política bajo «Nueva contraseña», no solo la longitud.
- **Editores de contratos y tarifas.** Las reglas compartidas están en [`fieldRules.js`](../../frontend/private-web/src/components/fieldRules.js). Antes de enviar se comprueba:
  - En Borradores, «Hasta» debe ser posterior a «Vigente desde» (el calendario empieza el día siguiente), las condiciones no pueden ser solo espacios, y precios, mínimos e importes negociados deben ser números de 0 a 900 000 000.
  - En la renovación del ciclo del contrato, el fin debe ser posterior al nuevo inicio.
  - En la tarifa base y en el tarifario de cargos de Finanzas, «Guardar» y «Publicar» validan antes de enviar porque no son el envío de un formulario: fechas requeridas y en orden, y precios, mínimos e importes no vacíos (en cargos, el importe vacío sigue siendo «Sin importe»), no negativos y dentro del máximo. Cada campo con error se marca con `aria-invalid` y muestra su mensaje debajo.

  El servidor mantiene sus reglas; el borrador acepta allí un fin igual al inicio.
- **Consulta de perfiles operativos.** «Personal registrado» y «¿Puede operar?» se ordenan alfabéticamente por el nombre mostrado, sin distinguir acentos ni mayúsculas ([`sortByName`](../../frontend/private-web/src/features/human-resources/users/sortByName.js)). El servidor sigue ordenando por número de empleado.
- **Editor semanal de turnos.** Ahora muestra la semana de un solo agente, en una fila horizontal ([editor](../../frontend/private-web/src/features/human-resources/schedules/WeeklyShiftEditor.jsx)):
  - «Mostrar» filtra entre «Pueden operar» (por defecto), «Les falta algo» y «Todos», con sus cuentas.
  - «Agente» es una lista exacta que busca por nombre o número de empleado. Un agente que dejó rampa y aún tiene turnos esa semana se puede elegir en cualquier filtro, en su propio grupo.
  - Sin agente elegido, el editor pide uno.
  - «Copiar semana anterior» sigue copiando la semana de todos los agentes.
  - «Asignar turno» tiene «Inicio» y «Fin», que la plantilla llena y que se pueden editar; al editarlos, la plantilla pasa a «Personalizado». Antes de guardar se aplican las mismas reglas de horas y solapes que en «Ajustar horario» ([`shiftRules.js`](../../frontend/private-web/src/features/schedules/shiftRules.js)), y se envían las horas escritas.
  - Las plantillas son 16, ordenadas por inicio y compartidas con OCC ([turnos del OCC](occ-turnos-vuelo.md)). La plantilla propuesta sigue siendo 07:00–16:00.
- **«Importar vuelos».** «Buscar vuelo» filtra llegadas y salidas por:
  - número de vuelo;
  - aerolínea (código IATA y nombre; el ICAO solo si el proveedor lo entrega, y hoy la propuesta no lo trae);
  - origen o destino;
  - modelo y matrícula;
  - tipo de avión sugerido;
  - la salida con la que sale una llegada.

  Los títulos cuentan «n de m» y, si nada coincide, se ofrece «Limpiar búsqueda». La búsqueda libre de Planificación comparte el mismo criterio ([`flightSearch.js`](../../frontend/private-web/src/features/planning/flightSearch.js)): sin mayúsculas ni acentos y con todas las palabras.

El ciclo E2E de Public Web elige al agente en el editor antes de programar o ajustar su turno ([`chooseShiftAgent`](../../frontend/public-web/tests/e2e-cycle/support/browser.ts)).

## Estado de integración

| Capa | Actual | Límite |
| --- | --- | --- |
| UI | Las rutas, componentes, filtros, formularios y estados son ejecutables. | Ejecutable no equivale a flujo de negocio integrado. |
| Autenticación | `authService.js` usa el cliente OpenAPI para crear y revalidar la sesión de Development; tests usan identidades sintéticas. | La sesión en el navegador no sustituye el enforcement del backend por rol y estación. |
| Datos de negocio | Planificación, revisión, chat y notificaciones operativas OCC usan contratos canónicos. Otros servicios combinan snapshots/fixtures y rutas heredadas. Posterior al commit verificado (fase 4, `39a85a46`), Finanzas también usa solo contratos canónicos. | Las formas mock no son OpenAPI vigente. |
| Cliente compartido | Existe una fábrica validada para `@elevant/api-client`. Posterior al commit verificado (fase 1, `8a79fe70`): los comandos de Solicitudes, Borradores, la enmienda, Servicios, clausuras, Paquetes, Aprovisionamiento y Clientes, y la bandeja de correos, usan sus envoltorios validados. Posterior también (fase 4, `39a85a46`): Por facturar, Cobros, Charters e Inicio de Finanzas usan el cliente compartido. | El resto de Contratos y de Finanzas (lista de Facturas, Reportes y Cuentas por pagar) llama a las rutas `/api/v1` de la API sin los validadores del cliente. |
| API real | El build de Development alinea ambas URLs públicas hacia el mismo origen de API. | Posterior al commit verificado (fase 4, `39a85a46`), los módulos de Finanzas usan endpoints reales de la API. Los adaptadores heredados que quedan pueden seguir fallando hasta su migración. |

### Historia: Finanzas antes de la fase 4 (retirado del producto)

Estos párrafos resumen lo que la nota describía antes de la fase 4; nada de
esto existe hoy en la interfaz ni en la API. Finanzas presentaba inicio,
servicios aprobados, prefacturación, seguimiento, tarifas y reportes:

- **Servicios aprobados** leía por estación las líneas de las operaciones
  aprobadas por OCC, con las inconsistencias como líneas bloqueadas, y armaba
  una prefactura interna no fiscal que reservaba cada línea una sola vez.
- **Pre-facturación** listaba las prefacturas, las enviaba a la aerolínea, que
  las aceptaba o las disputaba, respondía cada disputa (mantener o anular) y
  emitía desde una prefactura aceptada una factura no fiscal `NF-…` sin
  impuestos.
- **Seguimiento** consultaba prefacturas aceptadas, facturas no fiscales y
  pagos, y Finanzas podía registrar un pago manual completo de prueba con su
  recibo PDF no fiscal.

La fase 4 retiró esas pantallas, sus servicios, sus permisos (que quedan como
alias en el catálogo) y sus endpoints. Las escrituras que un cliente viejo
todavía puede llamar responden `410 legacy_finance_route_retired`, y el pago
heredado se sigue leyendo por la factura
([controlador de pagos](../../backend/Elevant.Api/Controllers/FinancePaymentsController.cs)).
Las tablas y las migraciones se conservan; ver
[Finanzas](../03-dominio/finanzas-tarifas-cargos-y-cobros.md).

## Desarrollo local

Desde `frontend/private-web`:

```powershell
npm ci
npm test
npm run test:delivery
$env:NEXT_PUBLIC_ELEVANT_API_URL = "https://api.elevant.test"
$env:NEXT_PUBLIC_PROTOTYPE_API_URL = $env:NEXT_PUBLIC_ELEVANT_API_URL
$env:NEXT_PUBLIC_HR_DEMO_MODE = "dashboard-read-only"
npm run dev
npm run build
```

`npm run preview` permite revisar el build local en el puerto `3000`. El runtime de Development usa el servidor standalone en `8080`, detrás de Tailscale y del Compose revisado.

## Pruebas que posee

- pruebas Vitest de páginas, componentes, hooks, mappers y servicios;
- pruebas de rutas Next, autenticación y manejo de sesión expirada;
- smoke de creación del cliente OpenAPI compartido;
- prueba de entrega para validación de entorno, modelo Compose e invariantes de imagen/configuración;
- *posterior al commit verificado (PR M2):* la suite visual de los mapas del OCC, con Playwright en Chrome y fuera del CI ([Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#suite-visual-de-los-mapas-del-occ));
- *posterior al commit verificado (PR M3):* las pruebas del plano de MDPC, que corren con `npm test`: el plano versionado tiene que ser idéntico a lo que genera el generador ([prueba de igualdad](../../frontend/private-web/src/features/maps/airport/mdpcLayout.generated.test.js)) y cumplir los criterios de aceptación ([criterios](../../frontend/private-web/src/features/maps/airport/airportLayout.test.js));
- *posterior al commit verificado (PR M4):* las pruebas de las posiciones en rampa, junto a cada módulo, entre ellas la que exige que cada par de estados se distinga por algo que no es el color ([capas de las posiciones](../../frontend/private-web/src/features/maps/stands/standLayers.test.js)).
- *posterior al commit verificado (PR M5):* la prueba de presupuesto del mapa, que repite un minuto demo y falla por encima de las 70 peticiones (55 desde el 10 de diciembre de 2026: ver [Reproducción exacta del tráfico real](#reproducción-exacta-del-tráfico-real-10-de-diciembre-de-2026)) ([presupuesto](../../frontend/private-web/src/features/maps/useMapSituation.budget.test.jsx)), y el tráfico sintético que pasa los validadores estrictos del cliente compartido ([datos](../../frontend/private-web/src/features/maps/testing/trafficFixtures.js)); ver [Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#tráfico-real-en-los-mapas-del-occ-pr-m5).
- *posterior al commit verificado (PR M8, mapas):* las pruebas del clima por la API, del TAF, de las referencias, de la noche y de la meteorología en el mapa, con un clima sintético que pasa el validador estricto del cliente compartido ([datos](../../frontend/private-web/src/features/maps/testing/weatherFixtures.js)), y dos specs visuales más; ver [Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#referencias-y-meteorología-en-los-mapas-del-occ-pr-m8).
- *posterior al commit verificado (PR M6):* la prueba del contrato del vuelo demo, que con 8 minutos lleva a las 41 posiciones activas por la 08 con un rodaje ajustado de 25 kt o menos ([perfil demo](../../frontend/private-web/src/features/maps/kinematics/demoProfile.test.js)), la que exige que la cinemática no lea reloj, azar ni JSON ([pureza](../../frontend/private-web/src/features/maps/kinematics/purity.test.js)) y las del bucle por mapa ([bucle](../../frontend/private-web/src/features/maps/core/frameLoop.test.js)) y del almacén de movimiento ([almacén](../../frontend/private-web/src/features/maps/traffic/motionStore.test.js)); ver [Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#cinemática-y-vuelo-demo-en-los-mapas-del-occ-pr-m6).
- *posterior al commit verificado (PR U3):* las pruebas de la consola de Panorama, junto a cada módulo de `dashboard/noc`, entre ellas la que repite con los hooks reales un minuto en reposo y uno de vuelo demo y falla por encima de 40 o de 70 peticiones (45 o 55 desde el 10 de diciembre de 2026) ([presupuesto](../../frontend/private-web/src/features/dashboard/noc/useConsoleData.budget.test.jsx)), y las respuestas sintéticas de la consola en la suite visual, que pasan los validadores estrictos del cliente compartido ([datos](../../frontend/private-web/tests/visualConsoleFixtures.test.js)); ver [Pruebas, calidad y frontera con CI](../06-desarrollo/pruebas-calidad-y-frontera-ci.md#la-consola-del-occ-pr-u3).

La amplitud de pruebas de UI no prueba la existencia de endpoints .NET de negocio. Para un cambio que cruza HTTP también deben cambiar OpenAPI, el cliente generado y las pruebas de integración del backend.

## Tema claro y oscuro del OCC

Posterior al commit verificado de esta nota. Desde el 15 de noviembre de 2026, el
OCC vuelve a tener tema claro y sigue siendo oscuro por defecto. Revierte el
«solo oscuro» del PR U1; las decisiones están en la nota de esa fecha de
[ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md).

- **Un solo tema guardado.** El OCC lee y escribe `elevant-theme`, como los
  demás departamentos. Sin elección guardada, el OCC es oscuro y los demás
  siguen la preferencia del sistema. Solo se guarda lo que la cuenta elige. El
  script de arranque aplica el tema guardado (u oscuro) en las rutas del OCC
  antes del primer pintado.
- **Botón de tema.** Está en la barra de estado desde 1024 px y, por debajo, en
  el menú de la cuenta. Se llama «Cambiar a tema claro» o «Cambiar a tema
  oscuro».
- **Tokens.** [`occ.css`](../../frontend/private-web/src/styles/occ.css) tiene
  dos bloques: el oscuro sobre `[data-department='occ']` y el claro bajo
  `:root:not(.dark) [data-department='occ']`, cada uno con su
  `color-scheme`.
  [`occPalette.js`](../../frontend/private-web/src/features/occ-ui/occPalette.js)
  exporta `OCC_PALETTES = { dark, light }` y `occPaletteFor(theme)`. Los dos
  temas cumplen AA: texto a 4.5:1 o más sobre los paneles.
- **Mapa.** [`mapTheme.js`](../../frontend/private-web/src/features/maps/style/mapTheme.js)
  toma el mapa base claro de la paleta `light` de
  [`mapColors.js`](../../frontend/private-web/src/features/maps/style/mapColors.js)
  (tierra clara, mar azul claro), y `buildOccStyle({ theme })` pinta con el
  mapa base y la paleta del tema; el tráfico, los aeropuertos, los rellenos de
  posición y la leyenda también toman los colores del tema. Al
  cambiar el tema,
  [`OccMap`](../../frontend/private-web/src/features/maps/core/OccMap.jsx)
  vuelve a crear el mapa sin `setStyle`, en la misma cámara y con la misma
  selección (la de la URL). Lo hace en Mapa de posiciones, Monitoreo de vuelos
  y Planificación.
- **Límite.** Un navegador que ya guardó `elevant-theme=light` (antes, los
  demás departamentos guardaban el tema resuelto al montar) abre el OCC en
  claro. Basta un clic para volver a oscuro.

## Configuración segura

- `NEXT_PUBLIC_ELEVANT_API_URL` configura el cliente OpenAPI compartido.
- `NEXT_PUBLIC_PROTOTYPE_API_URL` conserva temporalmente adaptadores heredados.
- Todo `NEXT_PUBLIC_*` es público y queda en el bundle: nunca contiene token, contraseña, connection string ni secreto de proveedor.
- La configuración certificada exige orígenes HTTPS válidos y que ambas variables representen el mismo origen.
- Un filtro, rol en memoria, ruta protegida o menú oculto nunca reemplaza la autorización de la API.

Usa [`.env.example`](../../frontend/private-web/.env.example) como forma, no como archivo para credenciales reales.

## Objetivo de integración

Cada feature debe consumir un endpoint versionado a través de un adaptador remoto separado de los componentes, representar carga/éxito/vacío/error/no autorizado y dejar que la API derive identidad y scopes. Los cambios incompatibles requieren una secuencia coordinada API-first; la web no debe inferir DTOs a partir de un fixture.

## Pantallas comunes de reportes (PR D)

*Posterior al commit verificado (PR D, 21 de noviembre de 2026).* Los reportes de OCC, Gestión Humana, Finanzas y
Contratos comparten una sola lógica y dos pieles:

```mermaid
flowchart LR
  H["useServerReport<br/>catálogo · filtros · Generar · páginas · totales · descargas"]
  H --> O["OCC › Reportes<br/>occ-ui"]
  H --> C["ReportFilterBar + ServerReportResult<br/>Gestión Humana · Finanzas · Contratos"]
  H --> D["downloadFile<br/>PDF y Excel del servidor"]
```

- **Lógica común.** El [hook](../../frontend/private-web/src/features/reports/useServerReport.js) lee el catálogo,
  arma la consulta solo con los filtros que admite cada reporte, valida el período antes de llamar a la API
  («Desde» posterior a «Hasta», más días que el máximo del catálogo), pagina y descarga el período completo. Los
  errores se explican por su código (`invalid_report_query`, `report_too_large`, `station_unavailable`); un 403 no
  ofrece «Reintentar».
- **Filtros.** Atajos de período en el calendario de la estación (Hoy · Últimos 7 días · Este mes · Mes anterior ·
  Personalizado), estación, aerolínea donde aplica y los filtros propios de cada reporte. Un reporte «a una fecha
  de corte» oculta «Desde» y envía solo la fecha. El resultado dice «Filtros aplicados: …» con los nombres que da
  el servidor cuando los envía.
- **Resultado.** Título, descripción, «Generado el dd/mm/aaaa hh:mm por …» (el nombre del servidor o, si no lo
  envía, el de la sesión), los KPI con su contexto cuando llegan, el conteo («N filas en el período» si se sabe) y
  la fila de totales del servidor. Sin ella, la pantalla suma por tipo solo cuando el período entero está en
  pantalla y sin mezclar monedas. Las cifras se escriben como en los PDF y Excel (`1,234.50`, `7.5 %`,
  `dd/mm/aaaa`, 24 h), con las reglas de [reportModel](../../frontend/private-web/src/features/reports/reportModel.js).
- **Acciones.** «Descargar PDF» y «Descargar Excel» juntos en la cabecera del resultado. CSV salió de la interfaz;
  la API lo conserva. Toda descarga de reportes y documentos usa un único
  [`downloadFile`](../../frontend/private-web/src/utils/downloadFile.js), que revoca la URL al segundo.
- **Por área.**
  - OCC filtra por aerolínea, estado, agente y terminal cuando el catálogo los lista y la cuenta puede leer sus
    opciones (las opciones de vuelo manual y el tablero de cobertura del día); si no, el filtro no aparece.
  - Gestión Humana usa el catálogo de la API cuando su cliente lo tiene (hasta un año) y su propia lista de 30 días
    mientras tanto. «Cobertura de habilitaciones» es a una fecha de corte, con «Sin habilitación vigente» y
    «% habilitados».
  - Finanzas filtra por estación, aerolínea (de las opciones de Tesorería) y moneda; los porcentajes llevan un
    decimal.
  - Contratos muestra indicadores con contexto y totales reales: contratos activos de los registrados, por vencer
    en 30 días con su tabla, borradores por activar y solicitudes pendientes. Los reportes del servidor de
    Contratos aparecen en la misma pantalla cuando el cliente de la API los tenga.
- **Estados de cuenta.** En Facturas › «Estados de cuenta», «Descargar PDF» y «Descargar Excel» aparecen solo cuando
  el cliente de la API puede generar el estado de cuenta; hasta entonces no hay botones.
- **Con el motor.** Los tipos de columna, los totales, los KPI, «Generado por», el catálogo de filtros de OCC y el
  catálogo de Gestión Humana los envía el motor común de reportes del servidor (PR B, ADR-0048), ya en Development.
- **Pendiente.** Los reportes de Contratos y el estado de cuenta en PDF y Excel llegan con un PR posterior; hasta
  entonces sus pantallas no muestran esos controles. No hay todavía evidencia de despliegue de estas pantallas.

### Pulido de reportes: listado de contratos e indicadores con contexto

*Posterior al commit verificado (rama `feat/reportes-pulido-front`, 21 de noviembre de 2026, aún no desplegado).*

- **Listado de Contratos.** Contratos › Contratos ofrece «Descargar PDF» y «Descargar Excel» juntos sobre la lista,
  con el reporte del servidor «Contratos y vigencias» (`agreements`, `GET contracts/reports/agreements/export`) a la
  fecha de corte de hoy en el día hábil de Santo Domingo. La lista no tiene filtros propios todavía, así que la
  descarga incluye todos los contratos; el [adaptador](../../frontend/private-web/src/services/contractsReportsService.js)
  ya pasa estación, aerolínea, estado y días para vencer si la lista los agrega. Un 401/403 se explica en español,
  sin texto crudo del servidor.
- **Indicadores con contexto (sin «números fríos»).** Cada KPI de Inicio dice contra qué se cuenta, con las mismas
  lecturas que ya hacían las páginas ([utilidades](../../frontend/private-web/src/utils/kpiContext.js)):
  - Contratos: solicitudes pendientes, aprobadas y rechazadas «de N solicitudes · %» (el total suma todos los
    estados del buzón, canceladas incluidas); borradores con su número de versiones y la aerolínea más reciente.
  - Gestión Humana: agentes activos «de N perfiles registrados · %» y perfiles sin cuenta «de N agentes activos · %».
  - Finanzas: facturado del mes con «N facturas este mes · promedio», por cobrar con el porcentaje vencido del saldo,
    vencido «N facturas vencidas de M abiertas · % del saldo por cobrar», cobro con tarjeta que «equivale al % de lo
    facturado este mes» en la misma moneda (puede saldar facturas anteriores, por eso no se presenta como parte), y
    aprobaciones y prepagos pendientes con su plural.
- **Textos.** Ningún mensaje visible ofrece CSV (el formato inválido dice «Exporte en PDF o Excel») y los conteos
  concuerdan con su número: «1 de 1 agente puede operar», «1 pendiente», «1 solicitud», «Se eligió 1 operación».
- **Recibo y consolidado** (rama `feat/reportes-pulido-botones`, aún no desplegado). El detalle de un cobro de
  Tesorería ofrece «Descargar recibo» (PDF de `GET finance/receipts/{receiptId}/document`, archivo
  `elevant-recibo-<referencia>.pdf`). En el estado de cuenta, «Todas las aerolíneas» exporta el consolidado sin
  `airlineId` (`elevant-estado-de-cuenta-consolidado-<corte>`); el servidor sigue limitando a las estaciones de la
  cuenta. Ambos usan el `downloadFile` único.

## Brechas y desconocidos

- **Brecha cerrada:** posterior al commit verificado de esta nota (código de `39a85a46`), la API autentica con JWT y refresh rotativo ([ADR-0021](../../docs/adr/0021-rotating-refresh-tokens.md)) y autoriza en el servidor cada caso de uso con los permisos del departamento ([ADR-0015](../../docs/adr/0015-department-user-governance.md)) y el alcance de estaciones de la cuenta; los shells solo muestran los módulos que permite `GET governance/me/access`.
- **Brecha cerrada:** posterior al commit verificado de esta nota (código de `39a85a46`), las rutas de negocio que usan estas vistas están en el [snapshot OpenAPI](../../packages/api-client/openapi/elevant-v1.json), que publica 400 operaciones. Solo un adaptador heredado conserva rutas del prototipo fuera de él: la fuente `legacy` del contador de notificaciones, que ninguna vista montada usa. El PR D borró `reportsService` y `utils/reportDownloads.js`.
- **Brecha cerrada:** posterior al commit verificado de esta nota (código de `39a85a46`), los hubs de operaciones y de notificaciones anuncian `ChangedV1` cuando el despachador está encendido (`true` en `appsettings.Development.json`), y la web lee el cursor de `getAccountChanges` y relee por REST lo que cambió ([feed de cambios](../04-arquitectura/feed-de-cambios-operativos.md)). Planificación importa los vuelos del feed AeroDataBox de la API, apagado por defecto y con presupuesto de unidades ([ADR-0028](../../docs/adr/0028-aerodatabox-flight-feed-with-unit-budget.md)).
- **Brecha cerrada:** posterior al commit verificado de esta nota (código de `39a85a46`), la API guarda en un bucket S3 privado, con metadatos y SHA-256 en SQL, los archivos que suben estas vistas (fotos y videos de servicios, logos de aerolíneas, fotos de perfil y comprobantes de Cuentas por pagar) y las fotos del walk-around que OCC abre en los documentos de la operación ([medios privados](../04-arquitectura/medios-comerciales-privados.md)). La retención y el antivirus siguen abiertos ([brechas del dominio](../03-dominio/brechas-y-preguntas-abiertas.md)).
- **Desconocido:** orden aprobado para migrar cada módulo desde el prototipo.
- **Desconocido:** roles, permisos y criterios finales de aceptación de cada recorrido; deben acordarse antes de convertirlos en contratos.

## Fuentes y relaciones

- [README del cliente](../../frontend/private-web/README.md)
- [Rutas Next actuales](../../frontend/private-web/app/layout.jsx)
- [Fronteras de clientes](../02-producto/fronteras-de-clientes.md)
- [API compartida](api-compartida.md)
- [Mapa de aplicaciones](README.md)
