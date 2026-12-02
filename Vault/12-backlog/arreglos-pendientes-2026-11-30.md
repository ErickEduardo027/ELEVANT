---
id: backlog-arreglos-pendientes-2026-11-30
title: "Arreglos pendientes al 30 de noviembre de 2026: ciclo operativo y NOC"
type: backlog
area: backlog
status: documented
maturity: evolving
evidence: operator-recorded
owner: equipo-elevant
last_verified: "2026-12-02"
verified_commit: "c5a7f800f08dc6e850ea324f40bc36fd55fdaa45"
sources:
  - Vault/12-backlog/caja-negra-2026-11.md
  - frontend/mobile-agent/src/components/flight-report/connection-badge.tsx
  - frontend/private-web/src/features/maps/core/frameLoop.js
tags:
  - backlog
  - caja-negra
  - calidad
---

# Arreglos pendientes al 30 de noviembre de 2026

Lista única de lo que queda por corregir tras la [corrida 2 de la caja negra](caja-negra-2026-11.md) (Avianca, 30-nov)
y la tercera ronda de QA de los mapas del NOC (29-nov), ambas sobre el build `35fdebdb` en Development. Nada de esta
lista está corregido ni aprobado: el responsable del producto elige qué entra y en qué orden. Las marcadas «Erick» las
pidió el responsable del producto durante la corrida.

> **Actualización (2 de diciembre de 2026).** El responsable del producto aprobó el 1-dic implementar la lista completa
> en diez carriles. Abajo, en «Estado al 2 de diciembre», cada hallazgo con su PR. Las tablas siguientes conservan el
> texto original de la auditoría del 30-nov.

## Estado al 2 de diciembre de 2026

Todas las PR se fusionaron en Development con su CI en verde. «En Development» significa fusionado y publicado por el
CI; el VPS de Development solo lo muestra cuando sus controladores de promoción lo promueven, y el 2-dic a las 11:10 UTC
la web interna del VPS seguía con una versión anterior (la revisión OCC aún decía «Coordinador · Pendiente»). La tablet
llega a los dispositivos solo con un APK nuevo, que no se generó.

> **Verificación en el VPS (2 de diciembre, tarde).** El VPS ya sirve el build `173708ff`, y se compiló un APK de
> Development desde `c5a7f800`. La [corrida 4](caja-negra-2026-11.md#corrida-4-verificación-en-el-vps-2-dic) comprobó
> cada hallazgo en el VPS y anotó los nuevos (CN-65 a CN-78).

| ID | Estado | PR |
| --- | --- | --- |
| CN-33 | En Development: toast al aprobar y «Por revisar» baja al instante | #257 |
| CN-34 | En Development: estimación con paquetes e ITBIS por línea (`estimatedTax` opcional) | #254 |
| CN-35 | Semilla ya en español (45dc5526); en el VPS se renombra desde la app con el procedimiento de [DevelopmentDB compartida](../05-aplicaciones/developmentdb-compartida.md) | #258 |
| CN-36 | En Development: «Sin firma del coordinador · no requerida» en OCC y en la tablet (APK) | #257, #253 |
| CN-37 | No incluido: la limpieza de datos de prueba espera la lista que autorice el responsable | — |
| CN-38 | Corregido antes del plan: «Sin señal» solo si la tablet no llega a ELEVANT | #251 |
| CN-39 | Queda en el VPS: la API no puede renombrar aeropuertos; la semilla ya dice «Aeropuerto Internacional de Punta Cana» | #258 |
| CN-40 | En Development: nombres reales en la semilla; en el VPS, renombrar desde la app (procedimiento citado) | #258 |
| CN-41 | En Development: «Firmado» solo con fecha de firma | #255 |
| CN-42 | En Development: el borrador explica que Finanzas crea y publica los paquetes | #256 |
| CN-43 | En Development: aviso de éxito al asignar posiciones | #257 |
| CN-44 | En Development: texto del vuelo demo acorde | #256 |
| CN-45 | En Development: «Nadie cubre posiciones hoy · Asignar posiciones» en Pendientes del NOC | #260 |
| CN-46 | Fusionado (APK): «Preparando · avión en ruta / esperando calzos» hasta el bloqueo | #253 |
| CN-47 | En Development (servidor) y fusionado (tablet, APK): aviso al agente por ETA/ATA, aterrizaje y primer retraso, y relectura cada 45 s | #252, #253 |
| CN-48 | En Development: decidir una entrega marca leídos sus avisos de entrega | #252 |
| CN-49 | En Development: brújula con el norte rojo y el sur blanco | #260 |
| CN-50 | En Development: la Orden de Servicio valora el paquete por escala o por vuelo | #254 |
| CN-51 | En Development (PDF y resumen) y fusionado (hoja de la tablet, APK): «A1» en lugar de «A01» | #252, #253 |
| CN-52 | En Development: mismo origen que CN-50 | #254 |
| CN-53 | Fusionado (APK): los botones no se traban tras perder la señal; espera máxima de 20 s | #253 |
| CN-54 | Igual que CN-47 | #252, #253 |
| CN-55 | En Development: la pantalla explica cómo recontratar con cuentas del portal | #256 |
| CN-56, CN-57, CN-58 | Fusionado (APK): corrección de la entrega devuelta en Inicio, Servicios y Cierre, con el motivo de OCC. PUJ-20261130-002 se corrigió desde el emulador y OCC la aprobó el 1-dic | #253 |
| CN-59 | En Development: un solo elemento activo en el menú del portal | #255 |
| CN-60 | En Development: las líneas de la nota dicen servicio, operación e importe | #256 |
| CN-61 | En Development: «Crear puesto» desde el formulario del empleado y `?tab=positions` | #256 |
| CN-62, CN-63 | En Development: solo agentes elegibles, resumen de motivos, «No elegibles» y rechazo `agent_not_eligible` | #252, #257 |
| CN-64 | En Development: capas guardadas por pantalla y vista | #260 |
| P-02 | Aplazado: no existe asignación automática | — |
| NOC ronda 3 (todas las filas de abajo) | En Development, salvo TRB-05, que queda como límite documentado en el ADR-0043 (`docs/adr/0043-occ-maps-one-engine.md`) | #259 |
| POS-09, MON-05, MON-07, MON-13, PAN-02, PAN-03, PAN-08, SEG-05, SEG-12 | En Development | #259 |

## Ciclo operativo (corrida 3)

Corrida 3 del 30-nov: Wingo con contrato por servicio (CTR-2026-0014), dos vuelos demo y los casos especiales del
manual. JetBlue quedó bloqueada en la solicitud pública (CN-55) y se usó Wingo.

| ID | Pantalla | Hallazgo | Gravedad | Propuesta |
| --- | --- | --- | --- | --- |
| CN-58 | Tablet · entrega devuelta | La tarjeta «Reenviar corrección 2 a OCC» no tiene nota ni botón y el Resumen dice «Inicio no disponible»: el agente no puede reenviar una entrega devuelta y la operación queda atascada (PUJ-20261130-002) | Crítica | Botón «Reenviar a OCC» con nota en la ronda devuelta, o iniciar la corrección desde el Resumen |
| CN-56 | Tablet · entrega devuelta | El aviso «OCC devolvió tu operación» y la operación no muestran el motivo que escribió OCC: el agente no sabe qué corregir | Alta | Mostrar las correcciones de OCC en el aviso y arriba de la operación |
| CN-57 | Tablet · entrega devuelta | Los servicios de la operación devuelta no ofrecen «Corregir servicio», aunque el código lo prevé para la ronda devuelta | Alta | Habilitar la corrección de servicios o aclarar que se corrige con la nota |
| CN-53 | Tablet · servicios | Tras perder y recuperar la señal, «Confirmar completado» deja de responder sin aviso hasta cerrar y abrir la app; probable petición colgada que deja el bloqueo de servicio activo | Alta | Liberar el bloqueo al cortarse la red o con tiempo límite, y avisar |
| CN-54 | Tablet · manifiesto | La llegada real (ATA) no apareció hasta seis minutos después, al tocar la pantalla: el detalle no se actualiza solo (refuerza CN-47) | Media | Refrescar el detalle con el aviso de cambio del vuelo |
| CN-55 | Contratos · solicitudes | Una aerolínea con contrato terminado y cuentas del portal activas (JetBlue) no puede pedir uno nuevo por el sitio público y la pantalla no explica cómo recontratar | Media | Explicar el camino: nueva versión desde su portal o baja de las cuentas |
| CN-59 | Portal · menú lateral (Erick) | Dos entradas se ven seleccionadas a la vez («Contratos» conserva el foco y «Facturas» es la activa) y queda un hueco grande entre «Operación» y «Cuenta» | Media | Un solo estado activo por ruta, sin foco persistente, y grupos sin hueco |
| CN-60 | Finanzas · Emitir nota | La nota de ajuste rotula «Línea 1…5» sin el servicio ni la operación de cada línea | Media | Mostrar servicio, operación e importe junto a cada línea |

## Ciclo operativo (corrida 2)

| ID | Pantalla | Hallazgo | Gravedad | Propuesta |
| --- | --- | --- | --- | --- |
| CN-46 | Tablet · estados (Erick) | La operación dice «En atención» antes de que el avión llegue; los estados no distinguen preparación, espera del avión y atención | Alta | «Preparando · avión en ruta» hasta calzos y «En atención» desde la llegada a la posición |
| CN-47 | Tablet · avisos (Erick) | El agente asignado no recibe aviso cuando cambia el estado del vuelo (aterrizado, en posición, demora, cambio de posición) | Alta | Notificar al agente de la operación cada cambio de estado del vuelo |
| CN-50 | Tablet · Orden de Servicio | Con contrato por paquete (USD 380 por escala) la Orden de Servicio lista cada servicio a precio unitario y suma USD 482.00; el paquete no aparece | Alta | Mostrar el paquete (base y excedentes) como lo calcula la factura |
| CN-52 | Portal · detalle de operación | La Orden de Servicio firmada muestra USD 482.00 y la factura del paquete es USD 448.40 con ITBIS (mismo origen que CN-50) | Alta | Monto del paquete en la Orden de Servicio y en el portal |
| CN-34 | Finanzas · Emitir factura | La estimación no coincide con la factura: 1 centavo con Air Canada y, con paquete, US$568.76 estimados frente a US$448.40 facturados; «Por facturar» también muestra US$482 | Media | Estimar con el mismo cálculo de la factura (paquetes, mínimos y redondeo) |
| CN-33 | OCC · Revisión | Al aprobar una entrega no hay aviso y el contador «Por revisar» no baja hasta recargar | Media | Aviso de éxito y refresco del contador y de la lista |
| CN-35 | Finanzas · historial | Servicios con nombre en inglés en operaciones históricas («Baggage handling», «Passenger boarding bridge operation») | Media | Renombrar en datos maestros y en el seed |
| CN-36 | OCC · Revisión | Entrega aprobada con el Reporte de Vuelo «Coordinador · Pendiente» | Media | Decidir: firma del coordinador al aprobar o etiqueta coherente |
| CN-37 | Superadmin y Contratos | Datos de prueba a la vista: «Caribe Celeste Airways» por aprovisionar, siete borradores viejos y solicitudes antiguas (Avianca del 4/11 duplicada, Wingo, Level-Iberia) | Media | Limpiar desde la aplicación con motivo |
| CN-39 | Tablet · referencia | El aeropuerto se llama «Punta Cana Development Airport» | Media | Renombrar en datos de referencia y en el seed (como CN-06) |
| CN-40 | Cuentas demo | Nombres de prueba en historiales y firmas: «Daniela Contracts», «Alex Operations», «Mateo Candidato», «Riley Ramp» | Media | Nombres realistas en las cuentas demo |
| CN-48 | OCC · menú lateral | El menú marca «Revisión 8» con «Por revisar 0» en la pantalla | Media | Contar lo mismo que «Por revisar» o aclarar qué cuenta |
| CN-38 | Tablet · conexión | «Sin señal» con la tablet operando: el indicador usa la prueba de internet de Android (NetInfo), no la respuesta de la API; en el emulador con DNS de Tailscale esa prueba falla | Baja | Basar el indicador en la API de ELEVANT |
| CN-41 | Portal · Contratos | «Firmado: Sin fecha registrada» en un contrato pendiente de firmas | Baja | Ocultar la línea hasta que exista la firma |
| CN-42 | Contratos · borrador | Sin paquetes publicados, el borrador solo dice «No hay paquetes elegibles» | Baja | Indicar que Finanzas los crea en Configuración › Paquetes |
| CN-43 | OCC · Cobertura | «Asignar posiciones» no muestra aviso de éxito | Baja | Aviso de confirmación |
| CN-44 | Superadmin · vuelo demo | El texto pide «use una aerolínea de prueba» y la lista ofrece aerolíneas reales con contrato | Baja | Texto acorde |
| CN-49 | Mapas · brújula (Erick) | La brújula de los controles del mapa tiene solo el pico blanco; falta el rojo que marca el norte | Baja | Dos picos, rojo al norte y blanco al sur, girando con el rumbo |
| CN-51 | Tablet · Orden de Servicio | La posición sale «A01» en la Orden de Servicio y «A1» en el resto (regresión de CN-21) | Baja | Código de presentación compartido |
| CN-45 | Gestión Humana · turnos | La semana actual no tenía turnos: sin cobertura no se puede disparar un vuelo demo con posición | Información | Sembrar turnos de la semana o avisarlo en OCC |

## NOC: regresiones de la QA de mapas (ronda 3)

| Área | Regresión | Gravedad |
| --- | --- | --- |
| Panorama y Seguir en 3D | Una llegada aterrizada vuelve a «Debía llegar» (y a «est.») cuando su avión despega como el vuelo siguiente; «Seguir en 3D» sigue entonces al avión que sale | Mayor |
| Monitoreo | «Seguir» y «Seguir en 3D» no hacen nada sobre un avión de AVIAM «Sin actualizar»; el 3D abre un panel en blanco «Seguimiento en 3D de —» | Mayor |
| Seguir en 3D | Arrastrar el mapa para orbitar selecciona la posición bajo el cursor al soltar y termina el seguimiento | Mayor |
| Monitoreo | En «Seguir» 2D, el bloque de datos acoplado tapa al avión seguido cuando está al noroeste del centro | Mayor |
| Mapa de posiciones | Una posición elegida en la búsqueda (Enter) o en «Lista de posiciones» ya no se centra: el inspector abre y la cámara no se mueve | Mayor |
| Mapa de posiciones | El aviso flotante de «no encontrada» tapa «Lista de posiciones» y no deja pulsarla | Menor |
| Monitoreo | El zoom con rueda o trackpad no cuenta como gesto: plegar el tablero o cambiar el tamaño de la ventana devuelve la cámara al encuadre | Menor |
| Monitoreo | Con el panel de «Seguir en 3D» plegado a 1366 × 768, el avión queda medio tapado por el bloque de datos | Menor |
| Panorama | A 1366 con «Meteorología PUJ» abierto, la leyenda de altitud encima «0» sobre «40,000+» y corta «En tierra» | Menor |
| Panorama | Una llegada ya aterrizada dice «debía llegar hace N min» hasta la siguiente lectura del proveedor | Menor |
| Seguir en 3D | El panel dice «llega en N min» para tráfico que se aleja de Punta Cana | Menor |
| Mapa de posiciones | A 1366, la leyenda abierta a mano con el inspector tapa media área libre y la escala | Pulido |
| Monitoreo | «0 Mundo» a 1920 × 1080 centra el globo en 54,9° O en vez de 70,2° O | Pulido |
| Panorama | «Cifras de la jornada» corta 4 de las 6 etiquetas a 1440 y 1366 | Pulido |
| Seguir en 3D | Con el panel abierto, la leyenda del mapa queda en una columna de ~180 px | Pulido |
| Transversal | Aviso de consola al crear el mapa de Panorama: `line-width` nulo en la capa de precalentamiento | Pulido |
| Transversal | Aviso de consola «Map cannot fit within canvas» al crear un mapa dentro de una pestaña abierta | Pulido |

## NOC: hallazgos corregidos solo en parte

| ID | Qué falta |
| --- | --- |
| POS-09 | Unificar el texto de las etiquetas «est.», «No oficial» y «Sin actualizar» entre la leyenda de la barra y la del mapa |
| MON-05 | Quedan rótulos de lugares remotos en el globo |
| MON-07 | Con el panel plegado a 1366 × 768 el bloque acoplado vuelve a aparecer |
| MON-13 | El panel de un avión «est.» todavía muestra altitud y velocidad como si fueran medidas |
| PAN-02 | La salida solo se corrige cuando su avión se reconoce por indicativo |
| PAN-03 | Con Clima › estaciones, viento y radar se superponen rótulos de METAR, viento en pista y aeropuertos |
| PAN-08 | A 1366, Rampa deja algunas posiciones junto a la columna de control |
| SEG-05 | La primera «Seguir en 3D» de una página nueva aún tiene una tarea larga de 128–158 ms |
| SEG-12 | Queda un halo facetado sobre el cono de cola de noche en «Muy cerca» |
| TRB-05 | El bucle de satélite tarda unos 10 min en publicar en GIBS; no se pudo comprobar en una sesión de 3 min |

## Relacionado

- [Caja negra noviembre 2026](caja-negra-2026-11.md)
- [Backlog transversal](README.md)
