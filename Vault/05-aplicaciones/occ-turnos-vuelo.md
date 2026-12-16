---
id: aplicaciones-occ-turnos-vuelo
title: "Opciones OCC de turno por vuelo"
type: capability
area: private-web
status: verified
maturity: evolving
evidence: repo-verified
owner: equipo-elevant
last_verified: "2026-10-05"
verified_commit: "f791bcdbb7449d0b5a73835407a10ab19319726c"
sources:
  - frontend/AGENTS.md
  - frontend/private-web/README.md
  - frontend/private-web/src/features/planning/components/OccShiftPanel.jsx
  - frontend/private-web/src/features/planning/components/OccShiftPanel.test.jsx
  - frontend/private-web/src/features/planning/components/occShiftPresets.js
  - frontend/private-web/src/features/planning/components/occShiftPresets.test.js
  - backend/Elevant.Application/Operations/OccShiftCoveragePolicy.cs
  - database/DevelopmentDB/Elevant.Persistence/Operations/EfOccShiftProgrammingStore.cs
  - frontend/private-web/src/features/planning/components/OccAssignmentPanel.jsx
  - frontend/private-web/src/features/planning/planningMappers.js
tags:
  - aplicaciones
  - private-web
  - occ
  - turnos
---

# Opciones OCC de turno por vuelo

En la rama de implementación, el panel OCC de cobertura de una escala manual planificada ofrece seis intervalos locales precargados: 07:00–16:00, 08:00–17:00, 11:00–20:00, 12:00–21:00, 15:00–00:00 y 23:00–08:00. Elegir uno copia las horas a campos editables; una edición manual vuelve la selección a «Personalizado». El panel señala cuando el fin cae al día siguiente y limpia la selección al abrir otro vuelo. Su [catálogo](../../frontend/private-web/src/features/planning/components/occShiftPresets.js) y [formulario](../../frontend/private-web/src/features/planning/components/OccShiftPanel.jsx) tienen pruebas específicas.

*Posterior al commit verificado (16 de diciembre de 2026, rama `fix/hallazgos-16dic-web`): el catálogo tiene 16 intervalos de nueve horas, ordenados por inicio. A los seis anteriores se suman 04:00–13:00, 05:00–14:00, 06:00–15:00, 09:00–18:00, 10:00–19:00, 13:00–22:00, 14:00–23:00, 16:00–01:00, 18:00–03:00 y 22:00–07:00. El editor semanal de Gestión Humana usa el mismo catálogo con «Inicio» y «Fin» editables ([Private Web / AVIAM](private-web-aviam.md)).*

La interfaz no guarda plantillas globales ni crea un calendario OCC general. Solo aparece cuando un agente cumple las demás condiciones pero necesita turno compatible. Al confirmar, usa el comando de turno existente; el servidor vuelve a validar rol, estación, terminal, cobertura completa, duración máxima y conflictos antes de persistir. El horario sugerido no sustituye esas reglas.

*Posterior al commit verificado de esta nota: desde la fase 3 del ciclo ([ADR-0039](../../docs/adr/0039-operation-planning-coverage-offline-tablet-occ-review-and-reports.md)), programar un segundo turno el mismo día responde `409 shift_day_taken`. El panel lee entonces el turno que el agente ya tiene (`GET occ/planning/turnarounds/{id}/agents/{agentId}/shift`) y pasa a «Ajustar turno del día»: propone ampliarlo hasta cubrir el vuelo, pide motivo y lo ajusta con `PATCH human-resources/shifts/{id}`, el mismo comando de Gestión Humana, con la versión leída y una clave de intención. El servidor rechaza un horario que deje sin cubrir las coberturas u operaciones del agente (`shift_uncovers_work`). Si el turno de ese día es de otra estación, el panel no lo encuentra (`shift_not_found`) y no ofrece el ajuste.*

*Posterior al commit verificado (hallazgo N24, 19 de noviembre de 2026): el turno compatible es el que cubre toda la escala, de la llegada a la salida, y no solo su inicio ([`OccShiftCoveragePolicy.CoversOperation`](../../backend/Elevant.Application/Operations/OccShiftCoveragePolicy.cs)). El panel aparece también para un agente cuyo turno termina antes de la salida: con un turno de 11:00 a 20:00 y una escala de 19:53 a 20:53, «Ajustar turno del día» propone de 11:00 a 20:53. Una asignación hecha después del inicio planificado solo exige lo que queda de la escala.*

## Panel de asignación: solo agentes elegibles (CN-62 y CN-63, 1 de diciembre de 2026)

*En la rama `fix/occ-asignacion-y-revision` (1 de diciembre de 2026, sin desplegar ni probar en el VPS).* El panel de asignación de Planificación, y el de la consola que reutiliza el mismo cajón, lista solo los agentes elegibles. Encima de la lista, una línea de resumen cuenta a cada agente no elegible una sola vez, bajo su primer motivo en el orden de la política del servidor; por ejemplo, «1 elegible · 6 no elegibles: 2 inactivos, 3 sin habilitación vigente, 1 sin turno compatible». Los motivos de habilitación, identificación aeroportuaria, licencia de rampa y carnets se cuentan juntos como «sin habilitación vigente».

Debajo de la lista, la sección plegada «No elegibles (N)» muestra a cada agente no elegible con todos sus motivos en el orden de la política, los carnets que le faltan («Le falta: …») y lo que hace falta:

- «Programar turno», solo cuando el turno es su **único** motivo: abre en el cajón el formulario de turno de esta nota con ese agente elegido. El servidor programa el turno solo si el agente queda elegible, por lo que no se ofrece a quien tiene otros motivos.
- Sin mentor: enlace a Cobertura de posiciones (`/admin-occ/position-coverage`).
- Tres operaciones simultáneas: esperar a que termine una o elegir otro agente.
- Inactivo, cuenta o alcance, habilitación y ausencia aprobada: la instrucción para Gestión Humana («Gestión Humana debe …»).

Si hay agentes pero ninguno es elegible, un mensaje de estado remite a «No elegibles» y «Asignar» sigue deshabilitado.

**Rechazo con código.** Si al confirmar la API responde `409 agent_not_eligible` (con `reasons` y `missingPermits`, o con motivos vacíos cuando el agente ya no es candidato), el cajón no se cierra. El panel limpia la selección, relee las opciones una vez y explica el rechazo, por ejemplo «Riley Ramp ya no es elegible: Agente inactivo, Le falta: Carnet AILA. Actualizamos las opciones: elija otro agente.». Sin motivos, el texto dice que el agente ya no es elegible para esta operación. Los demás 409, el 412, el 404 y los resultados inciertos siguen cerrando el cajón y releyendo el tablero, como antes. En la consola, además del aviso del panel, aparece todavía el toast genérico de error.

Fuentes: [panel de asignación](../../frontend/private-web/src/features/planning/components/OccAssignmentPanel.jsx), [reglas de resumen y acciones](../../frontend/private-web/src/features/planning/planningMappers.js), [cajón](../../frontend/private-web/src/features/planning/components/PlanningDrawer.jsx), [servicio](../../frontend/private-web/src/services/planningService.js) y [textos](../../frontend/private-web/src/features/planning/planningMessages.js).

## Horarios avisados antes de enviar y fallos del servidor (10 de diciembre de 2026)

*En la rama `fix/horarios-y-validaciones` (carril L4 de los arreglos del 10 de diciembre de 2026, sin desplegar ni probar en el VPS).*

**«Programar turno» y «Ajustar turno del día».** El formulario avisa en el campo, antes de enviar, de lo que el servidor rechazaría: inicio igual al fin o más de 16 horas. Si el turno cruza la medianoche, dice a qué hora termina. También compara el turno con la operación del vuelo, como `OccShiftCoveragePolicy`, y lo dice con las dos horas: «El turno termina a las 13:00 y la operación del vuelo, a las 14:30: extienda el fin hasta las 14:30 o más tarde.». «Programar turno» dice qué espera y no envía horas que el servidor rechazaría, una operación de otro día ni un vuelo sin horario. Si la operación dura más de 16 horas, dice que ningún turno la cubre completa, en lugar de pedir horas que no existen. «Ajustar turno» avisa de que el nuevo horario no cubre el vuelo, pero deja guardarlo, porque el servidor lo acepta (`ShiftAdjustmentRules`). No se envía con las mismas horas que el turno ya tiene: el servidor respondería sin guardar nada, así que el botón pide cambiar el inicio o el fin. Si la hora planificada de inicio ya pasó, compara el turno solo con lo que queda de la operación, como `OccShiftCoveragePolicy.WindowToCover`. El agente se elige en una lista exacta que también nombra, deshabilitados y con su motivo, a los agentes que un turno no habilita; cada elección vuelve a leer su turno. «Relevar agente» usa el mismo tipo de lista. Las reglas de horas son las compartidas de [`shiftRules.js`](../../frontend/private-web/src/features/schedules/shiftRules.js).

**«Editar vuelo» y «Nuevo vuelo».** Muestran un error por campo antes de enviar ([`flightFormRules.js`](../../frontend/private-web/src/features/planning/components/flightFormRules.js)):

- un número de vuelo con algo que no sea letra o número, o con más de 16 o menos de 2 caracteres sin contar los espacios;
- una salida antes de la llegada o a la misma hora;
- más de 24 horas en tierra;
- una hora vacía o inválida;
- en «Editar vuelo», un motivo corto.

Los aeropuertos se eligen en una lista exacta del catálogo de la estación, sin el aeropuerto de la propia estación. «Editar vuelo» dice a qué día operativo pasa una llegada movida y no guarda un cambio que no cambia nada. «Nuevo vuelo» elige aerolínea, posición, tipo de avión y aeropuertos en listas exactas, y exige la llegada en el día local de la fecha operativa.

**Respuestas del servidor.**

- En «Programar turno» y «Nuevo vuelo», un `409` sin código se explica con las horas enviadas; el `404` y el `400` tienen su propio mensaje.
- «Reintente con los mismos datos para comprobar…» queda, en esos dos formularios y en «Ajustar turno del día», para la respuesta que no llegó y para el `5xx`: en los dos casos nadie sabe si quedó guardado. Un `429` pide esperar, y otro `4xx` sin mensaje propio dice que el servidor no aceptó la solicitud.
- Si la red falla al guardar «Editar vuelo», al cancelar o desviar un vuelo, al liberar o relevar a un agente o al dar de alta una aerolínea charter, el aviso dice que no se pudo confirmar, sin hablar de datos inválidos, y el reintento con los mismos datos conserva su clave. Los servicios ([`planningService.js`](../../frontend/private-web/src/services/planningService.js) y [`occCoverageService.js`](../../frontend/private-web/src/services/occCoverageService.js)) comprueban el cuerpo antes de enviarlo: lo que el cliente compartido rechazaría sigue siendo un dato inválido, y el fallo de la llamada llega sin estado. El cliente no exporta su comprobación de la liberación y el relevo, así que las mismas reglas están en [`agentCommandChecks.js`](../../frontend/private-web/src/services/agentCommandChecks.js).
- Un `5xx` ya no se lee como un problema de conexión. En una lectura dice «Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte.». En una escritura dice además qué quedó sin confirmar y que reintentar con los mismos datos lo comprueba: el turno, el vuelo, el cambio del vuelo o el alta charter. Liberar y relevar siguen diciendo que reintentar no repite la acción.
- Si la Problem Details trae un `traceId` con forma de identificador, el mensaje de un `5xx` termina con «Referencia para soporte: …»: al programar o ajustar un turno, crear, editar, cancelar o desviar un vuelo, dar de alta una aerolínea charter, asignar, liberar o relevar a un agente, y en la lectura del día, de las opciones de asignación, del vuelo que se edita y de los agentes del cajón ([`planningServerError`](../../frontend/private-web/src/features/planning/planningMessages.js)). Las lecturas de agentes anteponen lo que no se pudo leer: «No fue posible consultar los agentes relevados.».
- Si falla la lectura del día, el panel distingue la causa (10 de diciembre de 2026, rama `fix/remates-10dic`, sin desplegar). Sin respuesta dice «No llegó la respuesta del servidor. Revise la conexión e intente de nuevo.». Con un `5xx` dice «Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte.» y añade la referencia cuando el servidor la envió. Otro rechazo dice «Intente de nuevo; si sigue, avise a soporte.». Lo dice en español y en inglés.
- Con Planificación en inglés, los rechazos de «Ajustar turno del día» y de liberar o relevar a un agente salen en inglés (10 de diciembre de 2026, sin desplegar): sus mapas por código tienen los dos idiomas (`SHIFT_PROBLEM_MESSAGES` y `AGENT_COMMAND_PROBLEM_MESSAGES`), y los mensajes compartidos (sesión, registro inexistente, conflicto, demasiadas solicitudes) llegan en inglés con `language: 'en'`. «Editar vuelo», «Nuevo vuelo» y el alta charter todavía explican sus códigos en español.

**Barra de Planificación.** «Nuevo vuelo» e «Importar vuelos» escriben bajo la barra por qué esperan, una sola vez cuando el motivo es el mismo. Los dos necesitan la estación y la fecha. «Nuevo vuelo» espera además la planificación del día: dice si aún carga, si no se pudo leer (hay que pulsar «Actualizar») o si el acceso no permite planificar. Las condiciones que habilitan los dos botones no cambiaron.

**Límite conocido.** Con Planificación en inglés, «Editar vuelo», «Nuevo vuelo» y el alta charter explican sus rechazos por código en español (`TURNAROUND_PROBLEM_MESSAGES`).

Esta sección se verificó con pruebas de componentes. La spec occ que lee el día con un `500` ([`planning.screens.spec.mjs`](../../frontend/private-web/tests/visual/occ/planning.screens.spec.mjs)) pasó en los dos temas el 11 de diciembre de 2026, en el worktree, cuando el panel aún decía «Intente de nuevo; si sigue, avise a soporte.» para cualquier fallo. En la rama `fix/remates-10dic` (11 de diciembre de 2026) espera el texto del `5xx` con su referencia y que no aparezca «Revise la conexión»; con ese texto todavía no se ha corrido.

Esta nota verifica código del commit indicado, **no** una promoción ni una prueba de navegador en el VPS. El resto del diseño de turnos, asistencia compartida y documentación operativa continúa en la [especificación aprobada](../../docs/superpowers/specs/2026-10-04-human-resources-operational-interviews-design.md).
