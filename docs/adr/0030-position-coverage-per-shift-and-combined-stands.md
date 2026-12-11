# ADR-0030: Cobertura de posiciones por turno y posiciones combinadas

## Estado

Accepted — 2026-11-04.

## Contexto

Fase 3 del ciclo operativo, bloque 2. En las entrevistas, José Pillier (encargado de OCC) describió cómo asigna OCC a los agentes de operaciones:
- por **posiciones y turno**, no vuelo a vuelo;
- con reglas claras de terminal, licencias, habilitaciones y antigüedad.

Además, el aeropuerto combina posiciones con un código alfa. Por ejemplo:
- la 9A o la 11A anulan la 10;
- la 23A limita la 25 a estrechos;
- la 30 y la 30A nunca se ocupan a la vez.

Y cambia la posición de un vuelo «al minuto».

Hasta ahora la asignación tenía estas limitaciones:
- un agente por operación;
- el turno se validaba en un instante;
- un cambio de posición solo avisaba al agente (ADR-0029);
- las posiciones combinadas existían solo como texto en el mapa.

## Decisión

### Modelo (migración aditiva `AddPositionCoverage`)

| Dónde | Qué guarda |
|---|---|
| `ref.terminals` | `max_stands_per_agent` (1–6; vacío equivale a 3) y `requires_bridge_qualification` |
| `ref.stands` | `has_boarding_bridge`, `is_remote` y `max_aircraft_size` (`Narrowbody`/`Widebody`; vacío admite cualquiera) |
| `ref.aircraft_types` | `size_category` (`Narrowbody`/`Widebody`) |
| `ref.stand_constraints` | «mientras X está ocupada, Y queda anulada» (`Cancels`) o «Y solo admite estrecho» (`NarrowbodyOnly`). Se desactivan, no se borran |
| `ops.position_coverages` y `ops.position_coverage_stands` | Agente, terminal, ventana UTC, mentor opcional, vehículo, si es refuerzo, y liberación con autor. La historia se conserva |

**Habilitación de puente:** es la habilitación vigente del tipo de equipo `BOARDING-BRIDGE`.

**Carnet y licencia:** el carnet aeroportuario vigente es el permiso `AirportId`. La licencia de conducir en rampa es el permiso `RampDriverLicense`.

### Reglas (`PositionCoveragePolicy`, función pura con pruebas unitarias)

| Regla | Código |
|---|---|
| No más posiciones que el máximo de la terminal | `too_many_stands` |
| Más de 2 posiciones exige licencia de conducir y vehículo | `driver_license_required`, `vehicle_required` |
| Terminal con puente o posición con puente exige la habilitación de puente | `bridge_qualification_required` |
| Carnet aeroportuario vigente | `airport_permit_required` |
| El turno cubre **toda** la ventana (por defecto, el turno completo) | `shift_not_covering` |
| Sin ausencia aprobada | `absent` |
| El agente no cubre otra ventana que se solape | `agent_overlap` |
| Menos de 3 meses desde la contratación exige mentor | `mentor_required` |
| El mentor tiene 3 meses o más, está activo y su turno cubre la ventana | `mentor_not_eligible` |
| Una posición ya cubierta solo la comparte la pareja aprendiz-mentor o un refuerzo marcado por OCC | `stand_taken` |
| La ventana dura entre 0 y 16 horas | `window_invalid` |

`StandConstraintPolicy` rechaza colocar un avión cuando:
- otra posición ocupada en la misma ventana anula esa posición, o esa posición anularía una ocupada (`stand_cancelled`);
- un avión ancho va a una posición limitada a estrecho (`stand_narrowbody_only`);
- se limitaría a un vecino que ya tiene un avión ancho (`neighbour_widebody`).

> **Actualización (7 de noviembre de 2026).** La cobertura también comprueba que el mentor no tenga una ausencia aprobada y que su carnet aeroportuario esté vigente (`mentor_absent` y `mentor_permit_required`). Con el tipo de avión que ahora aceptan el vuelo manual y la importación del feed, un avión ancho no entra en una posición limitada a estrecho (`stand_unavailable`). La importación aplica además las mismas reglas del mapa; el vuelo manual, solo la de tamaño. Desactivar desde la configuración una posición en uso responde `422` con la razón `stand_in_use`. Ver [ADR-0038](0038-preoperation-contract-lifecycle-permits-master-data-and-workforce-readiness.md).

### Comportamiento

**La cobertura**
- Se crea en una transacción serializable.
- Se audita: `occ.coverage.assigned` y `released`.
- Avisa `occ_planning` a OCC y `ramp_schedule` al agente y al mentor.
- Un rechazo responde **422** con `reasons`. El cliente solo conserva los códigos conocidos (`ElevantApiError.reasons`).

**El vuelo sigue al agente que cubre la nueva posición.**
- Ocurre cuando OCC o el aeropuerto cambian la posición de una escala cuya operación está asignada pero no iniciada.
- La operación pasa al agente cuya cobertura incluye la nueva posición a la hora del bloqueo planificado. Se prefiere una cobertura que no sea refuerzo.
- Se avisa a los dos: `assignment_released` al anterior y `operation_assigned` al nuevo.
- Se audita `occ.operation.reassigned_by_stand`.
- No se reasigna si el nuevo agente ya tiene 3 operaciones simultáneas.
- La primera asignación sigue en manos de OCC en Planificación, porque materializa los servicios del contrato.

**Liberación manual.** OCC puede liberar al agente de una operación asignada y no iniciada (`POST occ/planning/turnarounds/{id}/assignment/release`). La operación vuelve a `Planned` y se avisa al agente.

> **Actualización (8 de noviembre de 2026).** Una sola regla de ocupación (`OperationOccupancyRules`) limita al agente a 3 operaciones simultáneas; una operación ocupa al agente mientras está asignada, en curso o devuelta (desde la entrega ya no lo ocupa) y ocupa la posición mientras no esté aprobada ni cancelada y la escala siga abierta. Un cambio de posición reasigna la operación solo a un agente que cubra la nueva posición y sea elegible con todas las reglas de la asignación; si no lo hay y el anterior tampoco sigue siendo elegible, vuelve a `Planned` y OCC recibe `stand_change_unassigned`. La cobertura exige el alcance en la terminal (`terminal_scope_missing`), la cobertura y la liberación del agente aceptan una `Idempotency-Key` opcional, y una operación ya iniciada no se libera: se releva. Ver la sección 3 de [ADR-0039](0039-operation-planning-coverage-offline-tablet-occ-review-and-reports.md).

**Mapa de posiciones.** Cada posición muestra:
- quién la cubre;
- si tiene puente;
- si está limitada a estrecho;
- qué posición ocupada la anula. Una posición libre anulada aparece inhabilitada, como alerta a OCC.

> **Actualización (19 de noviembre de 2026, hallazgo N26).** «Quién la cubre» era la lista de nombres del día (`coveredBy`), y el mapa la leía como si fuera la de ahora. `GET occ/positions` acepta `includeCoverage=true`: entonces cada posición trae también sus ventanas de cobertura de esa fecha (`coverage`: el agente, el inicio, el fin y si es un refuerzo; vacía si nadie la cubre ese día), las mismas coberturas no liberadas que dan los nombres. Sin el parámetro, y en la respuesta de los comandos de posiciones, el tablero no cambia, clave por clave, para que un cliente desplegado antes lo siga validando. AVIAM Web las pide y dice quién cubre la posición ahora: ver la actualización de esa fecha en [ADR-0043](0043-occ-maps-one-engine.md).

> **Actualización (21 de noviembre de 2026, G1).** En la revisión del 16 de noviembre se pidió ver en «Cobertura de posiciones», junto a «Cubierta por», cuándo se asignó la cobertura y para cuándo cubre. `GET occ/coverage` acepta `includeAssignment=true`: cada cobertura trae `assignedAt` y `assignedByName`, y cada posición, `coverages` (agente, horario, asignación y si es un refuerzo). `includeReleased=true` añade `releasedCoverages`, las liberadas del día con `releasedAt` y `releasedByName`. Los datos ya existían en `PositionCoverage`; no hay migración. Sin los parámetros, y en la respuesta de los comandos, el tablero no cambia, clave por clave (expand).

**Módulo `operations.coverage`** («Cobertura de posiciones»):
- `read`;
- `assign`, para asignar posiciones;
- `update`, para configurar posiciones, terminales y combinaciones.

**Tablet.** «Mis posiciones de hoy» (`GET ramp/me/coverage`) muestra:
- las posiciones y la ventana;
- el mentor o el aprendiz;
- el vehículo.

Se actualiza con `ramp_schedule`.

**Datos**
- El plano real de PUJ lo carga OCC desde Configuración.
- El seed de Development solo trae un ejemplo sintético: Terminal B con máximo 2 y puente, B01 y B02 con puente, `BOARDING-BRIDGE` y un A333 ancho.

> **Actualización (7 de noviembre de 2026).** OCC crea, edita y desactiva terminales, posiciones y tipos de avión en «Datos maestros», con el permiso nuevo `operations.master_data.*`; la configuración de cobertura conserva los atributos de las posiciones y las combinaciones. El superadministrador crea las estaciones. Nada en uso se desactiva y nada se borra. Ver [ADR-0038](0038-preoperation-contract-lifecycle-permits-master-data-and-workforce-readiness.md).

## Consecuencias

**Ventajas**
- OCC asigna como trabaja: por posiciones y turno.
- Las reglas son explícitas, están probadas y se explican en español.
- Las combinaciones imposibles se rechazan.
- El agente se entera de cada cambio.

**Pendiente**
- No hay asignación automática inicial desde la importación de AeroDataBox. La primera asignación sigue siendo manual en Planificación.
- El supervisor de rampa todavía no tiene un rol propio.
- El modelo de volumen (refuerzos de los sábados y 3 agentes por terminal de madrugada) existe, pero OCC lo marca a mano.
- El pre-uso del puente y la entrega de la llave por cobertura llegan en el bloque 3.

> **Actualización (13 de noviembre de 2026).** Donde están encendidos los vuelos demo, el superadministrador carga el plano de PUJ con «Cargar posiciones de Punta Cana» ([ADR-0041](0041-demo-flights-and-punta-cana-stands.md)): crea la terminal FBO y las posiciones del catálogo que faltan, con atributos provisionales que OCC revisa y cambia en «Cobertura → Configuración» (puente en B20–B26; remotas AN1–AN5, B32, B34–B37 y BN6–BN13, estas últimas solo para fuselaje estrecho). No crea posiciones combinadas, que siguen siendo de OCC, ni cambia una terminal o una posición que ya existe: la Terminal B de la semilla conserva su tope de 2 posiciones por agente y su habilitación de puente obligatoria, que ahora rigen también para B20–B37, y B01 y B02 quedan como estaban, fuera del plano. La terminal FBO nace sin tope propio (vale 3) y sin exigir esa habilitación. Desde la misma fecha, una posición deja de estar ocupada cuando la tablet registra el `PUSHBACK`: ver la nota fechada de [ADR-0039](0039-operation-planning-coverage-offline-tablet-occ-review-and-reports.md).

## Actualización (10 de diciembre de 2026). La cobertura explica cada elección antes de enviarla

En la rama `fix/cobertura-sin-dudas`, sin desplegar ni verificar en el VPS. Regla de producto: la pantalla dice siempre qué falta y por qué; nunca un botón deshabilitado mudo, un mensaje engañoso ni el texto crudo del servidor.

**Claves opcionales del tablero (expand).** `GET occ/coverage` acepta `includeEligibility=true`. Solo esa lectura trae:
- en cada posición, `requiredPermits`: los permisos que exige ([ADR-0045](0045-configurable-permit-types-and-stand-required-permits.md));
- en cada agente, `permits` (el último ciclo de cada tipo, vigente o no, con `validFrom` y `validUntil`), `airportPermitValidUntil`, `driverLicenseValidUntil` y `bridgeQualificationValidUntil` cuando tiene el documento, y `terminalIds`, las terminales activas en las que tiene alcance ese día;
- `unavailableAgents`: los agentes de rampa activos de la estación que el tablero no lista, cada uno con su motivo (`no_shift`, `absent`, `previous_day_shift`, `other_station`, `terminal_inactive`) y el turno que lo explica. `previous_day_shift` es el turno que entra en la fecha; uno que termina a las 00:00 no entra y cuenta como `no_shift`. La otra estación solo se nombra si OCC tiene alcance en ella.

Sin el parámetro, y en el tablero de los comandos, la respuesta no cambia, clave por clave. La lectura hace un número fijo de consultas, sea cual sea el número de agentes. `@elevant/api-client` acepta esas claves solo en la lectura que las pidió, y un tablero sin ellas (el de una API anterior) sigue siendo válido. No hay migración.

**El espejo de las reglas en la web.** `coverageEligibility.js` evalúa `PositionCoveragePolicy` con el tablero: los mismos códigos, en el mismo orden. Sus pruebas de paridad repiten los escenarios de `PositionCoveragePolicyTests`. El servidor sigue siendo la autoridad. Lo que el tablero no ve lo comprueba solo él: el solape con coberturas de otra estación o del día siguiente y, sin las claves nuevas, el alcance de terminal y los permisos de la posición. El servidor ignora la cobertura que dejó abierta un agente que ya no trabaja en rampa; por eso, si quien cubre la posición no está ni en `agents` ni en `unavailableAgents`, la web lo muestra pero deja la decisión al servidor. Tampoco frena el reintento de una cobertura cuya respuesta se perdió, aunque el tablero releído ya la muestre: se reenvía con la misma `Idempotency-Key`.

**Horario.** «Desde» y «Hasta» son opcionales. Se leen dentro del turno del agente, con «(+1)» cuando terminan al día siguiente y un máximo de 16 horas, y solo se envían (`startsAt`, `endsAt`) si se escriben. Sin horas, la cobertura dura todo el turno. Cada problema se dice en el campo antes de enviar.

**Mensajes**
- «Agente» y «Mentor» son listas para escribir. Primero van los disponibles para ese horario. Los demás aparecen deshabilitados, con su motivo y dónde se corrige, en el tooltip y en el nombre accesible de la opción.
- «¿Falta alguien?», al pie de la lista, nombra a quien no aparece y por qué, con un enlace a Planificación con la fecha.
- «Asignar posiciones» dice en `disabledReason` todo lo que falta, por nombre.
- Un rechazo nombra las posiciones, el agente y las horas con el tablero releído; por ejemplo, quién cubre la posición y hasta cuándo.
- «Liberar» una cobertura y «Quitar» una regla de posiciones combinadas piden confirmación y confirman lo hecho en la pila de avisos del OCC.

**Enlaces con contexto.** «Cobertura de posiciones» abre la fecha, la terminal y el agente de `?date=&terminal=&agent=`. Si la lista no trae a ese agente, dice quién es y por qué no aparece. Usan esos parámetros «Asignar posiciones» de los pendientes de la consola (el día de la estación) y «Asignar mentor en Cobertura de posiciones» de Planificación (el día del vuelo, la terminal de su posición y el aprendiz). Planificación abre el día de `?date=`.
