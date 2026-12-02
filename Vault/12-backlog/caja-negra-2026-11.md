---
id: backlog-caja-negra-2026-11
title: "Caja negra noviembre 2026: corridas en Development y hallazgos"
type: backlog
area: backlog
status: documented
maturity: evolving
evidence: operator-recorded
owner: equipo-elevant
last_verified: "2026-12-02"
verified_commit: "c5a7f800f08dc6e850ea324f40bc36fd55fdaa45"
sources:
  - docs/adr/0043-occ-maps-one-engine.md
  - docs/adr/0044-occ-noc-visual-system.md
  - frontend/private-web/src/features/maps/core/frameLoop.js
  - frontend/mobile-agent/src/app/flight/[id].tsx
  - database/DevelopmentDB/Elevant.Persistence/Persistence/Seed/DevelopmentDataSeeder.cs
tags:
  - backlog
  - caja-negra
  - calidad
---

# Caja negra noviembre 2026

Entre el 24 y el 30 de noviembre de 2026 el equipo recorre ELEVANT como lo haría un evaluador externo: el ciclo
operativo completo en el ambiente Development, desde una solicitud nueva hasta la factura cobrada y el portal de la
aerolínea. Cada corrida produce hallazgos numerados `CN-NN`; nada se corrige sin aprobación y el flujo del ciclo
operativo no cambia durante este periodo.

## Método

1. Corrida completa en Development con las cuentas de prueba de cada rol y la tablet en emulador.
2. Registro de capturas, errores de consola, peticiones fallidas, tiempos de carga y fluidez del NOC.
3. Hallazgos con pantalla, evidencia, gravedad y propuesta; el responsable del producto aprueba.
4. Corrección en PRs pequeños hacia `Development`; nueva corrida con otra aerolínea.

Los datos que crea cada corrida quedan en Development y deben ser realistas y coherentes.

## Corrida 1 — Copa Airlines (24-nov)

Recorrido: solicitud pública (bloqueada por segunda afiliación) → enmienda del contrato vigente con servicios nuevos →
aprobación de precios en Finanzas → firma de la aerolínea y de AVIAM → cobertura → vuelo demo → importación y
asignación en OCC → operación completa en la tablet → revisión OCC → e-CF → cobro por transferencia → portal.

| ID | Hallazgo | Arreglo | Estado |
| --- | --- | --- | --- |
| CN-01 | Servicios de prueba y nombres en inglés en el catálogo | Baja por la aplicación; nombres en español en el seed | Datos corregidos; seed en PR |
| CN-02 | Aerolíneas repetidas en los filtros de Finanzas | Etiqueta con IATA cuando dos comparten nombre | En PR |
| CN-03 | Entregas viejas «Pendiente» en Revisión OCC | La historia no firmaba la Orden de Servicio (ver CN-26) | En PR |
| CN-04 | Operaciones viejas en «Por facturar» | Facturadas por aerolínea desde Finanzas | Datos corregidos |
| CN-05 | Solicitud pública de prueba abierta | Rechazada con motivo | Datos corregidos |
| CN-06 | «Development» visible en nombres y textos | Tipos de avión y estación renombrados; seed y texto de Contratos | Parcial; seed y texto en PR |
| CN-07 | Identificadores internos crudos a la vista | Códigos legibles en notificaciones y factura | En PR; referencia de solicitud aplazada (requiere migración) |
| CN-08 | Botón «Nueva solicitud» deshabilitado en el portal | Ocultarlo y explicar el canal real | En PR |
| CN-09 | El asistente público no avisa a clientes existentes | Aviso genérico en el paso de aerolínea | En PR |
| CN-10 | Texto de cobertura promete asignación automática | Texto fiel a la regla real | En PR |
| CN-11 | Selección de posiciones de cobertura inconsistente | Límite, limpieza y vehículo visible antes de enviar | En PR |
| CN-12 | «Enviar a Finanzas» sin aviso visible | Aviso junto al editor y estado claro | En PR |
| CN-13 | Contrato «Aprobada» con firmas pendientes | «Precios aprobados · firmas pendientes» | En PR |
| CN-14 | Preaviso de terminación duplicado | Ayuda y limpieza al guardar | En PR |
| CN-15 | «Emitir factura» sin confirmación; lista vacía tras emitir | Diálogo de confirmación y filtro coherente | En PR |
| CN-16 | Recargo nocturno y festivo distintos de la Orden de Servicio | Nueva versión del tarifario al 15 % | Datos corregidos |
| CN-17 | Petición de línea de tiempo con versión nula | No consultar sin versión | En PR |
| CN-18 | Panorama y Mapa de posiciones saturan el hilo principal; aviones «saltan» | Movimiento suavizado y menos escrituras por cuadro | En PR |
| CN-19 | Pantallas OCC sobre el presupuesto de peticiones | Una sola suscripción y lecturas coalescidas | En PR |
| CN-20 | Inicios de sesión y primeras cargas lentos | Se mide de nuevo tras CN-18/19 | Pendiente |
| CN-21 | Códigos de posición mezclados en la tablet | Código de presentación compartido | En PR |
| CN-22 | Pantalla de operación demasiado larga | Pestañas con progreso | En PR |
| CN-23 | Confirmación de servicio fuera de la vista | Confirmar en el mismo lugar | En PR |
| CN-24 | Firmar antes del push-back obliga a firmar dos veces | Aviso; bloquear la firma queda aplazado | En PR |
| CN-25 | Texto en inglés en la asignación de la tablet | «Agente de rampa» | En PR |
| CN-26 | La historia sintética no firma la Orden de Servicio | Bloque adicional del seeder que inserta las firmas | En PR |
| CN-27 | Renombrar una estación invalida las firmas de documentos ya firmados | La firma solo caduca si cambian los hechos operativos, no las etiquetas de datos maestros | Aprobado; en curso |
| CN-28 | La importación no carga el tipo de avión ni la posición de vuelos reales | Tipo desde el tráfico en vivo o el historial; posición desde la puerta del aeropuerto o sugerida por terminal y tamaño | En PR |
| CN-29 | La ruta prevista de un vuelo real dibuja un rodeo en ángulo recto cerca de Higüey | Aproximación propia desde la posición y el rumbo del avión, suave hasta la final; estelas de otros vuelos ocultas mientras se elige uno; rótulos que no se pisan en las terminales | En PR |
| CN-30 | Seguir al avión en 3D con un panel de vuelo y operación | «Seguir en 3D»: cámara que orbita el avión (vistas, gestos y botones), panel lateral, modelos 3D detallados con libreas y actitud real | En PR |
| CN-31 | Los aviones reales deben verse donde están, también en rodaje | Mezcla de 1,5 s, sin rodaje estimado para un avión real, estacionamiento en su posición, calzos de la tablet, aviso de posición distinta; lectura del aeródromo cada 3 s | En PR |
| CN-32 | Monitoreo OCC más profesional: paneles y controles dispersos sobre el mapa | Una columna de control por mapa, paneles acoplados en Panorama, detalle acoplado con los datos en vivo y tablero ordenable con demoras en Monitoreo | En PR |
| CN-32 (M1) | Refinamiento del 27 de noviembre: los paneles acoplados restan mapa; el dueño pide el mapa a pantalla completa con todo flotando dentro | Mapa a pantalla completa en Panorama, Monitoreo y Mapa de posiciones, con paneles flotantes medidos y la columna de control fija en el borde derecho | En Development (#242 por #243); sin desplegar |

### Medición del NOC (base, antes de CN-18/19)

Chromium sin GPU, un minuto por pantalla con un vuelo demo en curso.

| Pantalla | Carga | Peticiones/min | Bloqueo del hilo | FPS |
| --- | --- | --- | --- | --- |
| Panorama | 2,4 s | 52 | 56 s | 12 |
| Mapa de posiciones | 13 s | 44 | 54 s | 16 |
| Monitoreo | 8,3 s | 79 | 0,9 s | 42 |
| Planificación | 2,0 s | 49 | 0 s | 60 |
| Cobertura | 1,6 s | 62 | 0 s | 60 |
| Revisión | 1,8 s | 32 | 0 s | 60 |

Meta tras los arreglos: bloqueo menor de 10 s por minuto, 40 FPS o más y como máximo 40 peticiones por minuto.

## Refinamiento definitivo de los mapas (27–28-nov)

Plan de mapas del 27 de noviembre, en nueve líneas. M3 (#235) y M6 (#236) se fusionaron en `Development` por su
cuenta; las demás se unieron en la rama de integración `feat/occ-mapas-integracion`, que entró por la PR #243 y cierra
las PRs de cada línea (#237 a #242; M7 no tuvo PR propia). La verificación final de esa rama (batería completa, capturas
revisadas, medición en GPU real y esta documentación) va en una PR aparte hacia `Development`. Nada está desplegado. El
detalle y las decisiones de la integración están en las notas fechadas del
[ADR-0043](../../docs/adr/0043-occ-maps-one-engine.md) y del [ADR-0044](../../docs/adr/0044-occ-noc-visual-system.md).

| Línea | Qué entrega | PR |
| --- | --- | --- |
| M1 | Mapa a pantalla completa en Panorama, Monitoreo y Mapa de posiciones; paneles flotantes medidos y columna de control fija en el borde derecho (revierte el acoplado de CN-32) | #242 (por #243) |
| M2 | Capa de tráfico animada: cada cuadro interpola los aviones a la vista en three.js; regulador corregido, GeoJSON del tráfico a 2 Hz o menos y medidor Ctrl+Alt+F | #240 (por #243) |
| M3 | Seguimiento ampliado: lectura de 25 NM cada 2 s, búsqueda mundial de vuelos de AVIAM y rodaje continuo | #235 (fusionada) |
| M4 | «Seguir en 3D» ultra cerca: doble clic o botón en las tres pantallas, zoom 22 y vista «Muy cerca» con cielo, sol y sombra de contacto | #238 (por #243) |
| M5 | Modelos 3D de terceros con licencia GPL (L1 y L2), libreas propias, logotipos de dominio público con aviso de marcas y «Créditos y licencias» | #241 (por #243) |
| M6 | Meteorología regional en el servidor: METAR y TAF de la región (NOAA AWC), SIGMET, malla de viento (Open-Meteo) e índice del radar (IEM), sin SQL ni migración | #236 (fusionada) |
| M7 | Panorama meteorológico: abre en Región; bucle GOES-East, radar, estaciones METAR por categoría de vuelo y SIGMET en el mapa, y el panel «Meteorología PUJ» | Sin PR propia (por #243) |
| M8 | Monitoreo mundial en globo con la vista «Mundo», apertura en RD, base mundial de GIBS, rutas de los vuelos de AVIAM y filtros del tablero enlazados al mapa | #239 (por #243) |
| M9 | Mapa de posiciones fijado en PUJ, aeropuerto en 3D (terminales, fingers y calles de rodaje) y aviones estacionados con librea | #237 (por #243) |

### Medición en GPU real tras la integración

Laboratorio de mapas de M2 sobre la rama de integración (`a0c7ce23`), 28-nov: Intel UHD (el piso), ANGLE sobre
Direct3D 11, 1920 × 1080, densidad 1, `next dev` en la laptop de desarrollo. Entre paréntesis, la segunda corrida.

| Escena | Cuadros/s | p50 / p95 (ms) | Cuadros de más de 33,3 ms | Bloqueo del hilo (s/min) |
| --- | --- | --- | --- | --- |
| Aproximación (`perf-approach-feed`) | 120,7 | 7,5 / 12,5 | 0,1 % | 0 |
| Aeródromo (`perf-airfield-feed`) | 129,5 | 7,1 / 11,6 | 0,1 % | 0 |
| Aeródromo reproducido en 3D | 135,3 (120,6) | 6,9 / 11,4 (7,2 / 14,4) | 0,1 % (0,7 %) | 0,17 (0,20) |
| «Seguir en 3D» en el aeródromo reproducido | 136,3 (129,2) | 7,0 / 10,0 (7,1 / 10,8) | 0,2 % (0,3 %) | 0 (0) |

Todas pasan los pisos (30 cuadros/s o más y p95 de 33 ms o menos), con cifras iguales o mejores que las de M2 en la
misma GPU. No se volvieron a medir la RTX 3060, el globo de Monitoreo ni el Mapa de posiciones con el aeropuerto en 3D;
la medición del NOC en el VPS queda para después del despliegue.

### Límites conocidos

- En el globo no hay modelos 3D por debajo del zoom 12: ahí los aviones se dibujan con los iconos GeoJSON.
- El filtro del tablero atenúa siluetas, placas y rótulos, pero no los modelos 3D instanciados.
- El radar es el de TJUA (IEM), y PUJ queda en el borde de su alcance.
- Open-Meteo y adsb.fi son de uso no comercial y solo se usan en Development; Production necesita el plan comercial de
  Open-Meteo y revisar las condiciones de las demás fuentes.
- Las alturas de las estructuras del aeropuerto en 3D son estimadas y se rotulan como tales.

## Corrida 2 — Avianca (30-nov)

Antes de la corrida se cerró la corrida 1 en el VPS: OCC aprobó las 28 entregas pendientes, Finanzas facturó las
operaciones de diez aerolíneas (E310000000235 a E310000000244) y la estación pasó a llamarse «AVIAM Punta Cana» sin
perder las firmas ya hechas (CN-27).

Recorrido sobre el build `35fdebdb`: solicitud pública de una aerolínea nueva → confirmación del representante y
borrador → paquete «Escala estándar A320 · PUJ» creado y publicado por Finanzas (USD 380 por escala) → aprobación de
precios → cuenta del portal con contraseña temporal → firma de la aerolínea, permiso JAC y contrafirma de AVIAM
(CTR-2026-0013 activo) → turnos y cobertura del día → vuelo demo AV9001/AV9002 en A1 → operación completa en la tablet
→ revisión OCC → e-CF E310000000245 por US$448.40 (paquete más ITBIS) → cobro por transferencia → portal.

Los hallazgos CN-33 a CN-52 están en [Arreglos pendientes al 30 de noviembre](arreglos-pendientes-2026-11-30.md), junto
con lo que quedó abierto de la QA de mapas del NOC. Desde el 2-dic esa nota dice el estado y la PR de cada uno (todos
fusionados en Development salvo CN-37, aplazado, y CN-39, que queda en el VPS).

## Corrida 4: verificación en el VPS (2-dic)

Esta corrida solo comprueba que los arreglos de CN-33 a CN-64 y de la QA de mapas (#252 a #261) se ven corregidos en el
VPS de Development. La web interna sirve el build `173708ff` (fusión de #260; #261 solo cambia documentación). La
tablet usa un APK de Development compilado desde `c5a7f800`.

**Datos que se cambiaron en Development.** Se cambiaron desde la aplicación y son realistas:
- **Nombres demo (CN-40).** Gestión Humana renombró a las ocho personas demo con el procedimiento de
  [DevelopmentDB compartida](../05-aplicaciones/developmentdb-compartida.md). Los servicios (CN-35) ya estaban en
  español.
- **Avianca.** La cobertura de A11 fue para el agente de rampa del turno. Hubo un vuelo demo AV9001/AV9002 (contrato
  por paquete), operado completo en la tablet y aprobado por OCC.
- **Copa.** Un segundo vuelo demo, CM9001/CM9002 (contrato por servicio), se asignó antes del aterrizaje para
  comprobar los avisos. Se operó completo y OCC lo aprobó; su Orden de Servicio suma USD 445.00 a precio por servicio.

### Resultado por hallazgo

| ID | Resultado en el VPS |
| --- | --- |
| CN-33 | Correcto: «Entrega aprobada y registrada» y «Por revisar» baja de 1 a 0 al instante |
| CN-34 | Parcial: sin paquete, la estimación coincide con la factura (US$699.74 y US$525.10); el caso con paquete queda por ver en «Por facturar» |
| CN-35 | Correcto en el catálogo y en las facturas nuevas. Las facturas antiguas conservan «Baggage handling» porque son hechos emitidos |
| CN-36 | Correcto en OCC y en la tablet |
| CN-37, CN-39 | Sin cambio, como estaba decidido |
| CN-40 | Correcto: nombres nuevos en cabeceras y listas. Lo firmado antes conserva el nombre de entonces |
| CN-41 | Correcto en un contrato firmado («Firmado: 2026-11-30»). No había contrato pendiente de firma para ver el otro caso |
| CN-42, CN-44, CN-55, CN-60, CN-61 | Correctos |
| CN-43 | Sin confirmar: no se capturó el aviso de éxito tras asignar una posición |
| CN-45 | Correcto: el aviso sale sin cobertura y desaparece al asignarla |
| CN-46 | Correcto: «Preparando · esperando calzos» al iniciar y «En atención» desde el bloqueo |
| CN-47, CN-54 | Correctos: la operación asignada aparece sola en 27 s y el aterrizaje (ATA) en segundos, con el aviso «Cambió tu vuelo» |
| CN-48 | Parcial: una decisión nueva marca leído su aviso, pero el número del menú solo baja al recargar. Los avisos de entregas aprobadas antes del arreglo siguen contando (ver CN-71) |
| CN-49, CN-64 | Correctos |
| CN-50, CN-52 | Correctos: la Orden de Servicio firmada de Avianca trae los seis servicios «Incluido en el paquete» a USD 0.00 y «Paquete Escala estándar A320 · PUJ» por USD 380.00, en la tablet y en el PDF. El portal muestra la operación aprobada |
| CN-51 | Correcto: «A1» en los PDF regenerados |
| CN-53 | No probado: no hubo pérdida de señal |
| CN-56 a CN-58 | Comprobados el 1-dic en el emulador. La tablet muestra sola el paso a «Aprobada» |
| CN-59 | Correcto a 1366 y 1920: un solo elemento activo, sin hueco entre grupos y foco en el contenido |
| CN-62, CN-63 | Correctos: «3 elegibles · 35 no elegibles» con el resumen por motivo |
| POS-09, MON-07, MON-13, PAN-03, PAN-08 | Correctos |
| MON-05, PAN-02, SEG-05 | Parciales: quedan rótulos de países lejanos; la salida solo se corrige en una página nueva; 107 ms a 1920 (antes 128–158) |
| SEG-12 | No probado: es un caso nocturno |
| Ronda 3 | 11 de 16 correctas. Siguen parciales la rueda de una muesca (vuelve al encuadre), «Completadas» a 1366, la leyenda a 1366 y la clave del 3D. «Debía llegar» se acota en CN-65. No había un caso en vivo de un avión que despega como el vuelo siguiente |

### Hallazgos nuevos

| ID | Pantalla | Hallazgo | Gravedad |
| --- | --- | --- | --- |
| CN-65 | NOC · Panorama y Pendientes | Una llegada con su avión ya en tierra en PUJ dice «llega en N min» hasta su hora estimada y después «debía llegar», hasta la siguiente lectura del proveedor. El margen de aterrizaje anticipado del ADR-0042 no se aplica en ese caso | Mayor |
| CN-66 | Tablet · cabecera | El aviso «La hora de esta tablet difiere N min de ELEVANT» se corta en Inicio y en el manifiesto queda en una columna estrecha, palabra por palabra | Baja |
| CN-67 | Tablet · servicios | Un «Confirmar completado» (1 de 6) se perdió sin mensaje: el servicio volvió a «En ejecución». Al repetirlo funcionó | Baja |
| CN-68 | Tablet · manifiesto | Tras registrar el push-back, «Próximo movimiento» sigue en «Sale en N min» y la cabecera no muestra la salida real hasta la entrega. En Copa, la ATD (17:00) no coincide con la hora del hito de push-back (16:55) | Baja |
| CN-69 | Tablet · avisos | Al aterrizar, el aviso dice «Cambió tu vuelo: revisa posición y horario» y no que el vuelo aterrizó | Información |
| CN-70 | OCC · Importar vuelos | «Importar escala» se puede pulsar antes de que carguen la posición y el avión sugeridos. La escala queda sin posición ni avión y nadie es elegible hasta corregirla con «Editar vuelo» | Media |
| CN-71 | OCC · menú lateral | En una de las dos aprobaciones, «Revisión N» no bajó hasta recargar; en la otra bajó al instante. Los avisos «Operación entregada para revisión» de entregas decididas antes del arreglo de CN-48 siguen sin leer (14) | Baja |
| CN-72 | Varias | Textos en inglés: la habilitación «Ground power unit» en los avisos de Gestión Humana; ciudades del origen del vuelo demo («Havana», «Mexico City», «New York»); la estación «Punta Cana International Airport» en OCC; la página 404 del sitio público | Baja |
| CN-73 | NOC · Seguir en 3D | En la vista «Persecución» con el panel plegado desaparecen la escala de altitud, el botón «Leyenda» y el crédito de datos de aeronaves. Hay que confirmar que la atribución que exige el proveedor de tráfico se mantiene | Media |
| CN-74 | NOC · Monitoreo | Al seguir en 2D un avión lejano «Sin actualizar», el avión queda bajo la clave de altitud | Baja |
| CN-75 | Contratos · solicitudes | La nota dice «No admite una segunda afiliación», pero «Aprobar y crear borrador» sigue disponible (no se pulsó) | Información |
| CN-76 | OCC · Revisión | La operación de Copa PUJ-20261130-004 está aprobada y su Orden de Servicio (PUJ000004945) no tiene ninguna firma: «Firma: pendiente» en los dos lados. Hay que confirmar si la revisión permite aprobar sin la Orden firmada | Alta |
| CN-77 | Datos de Development | Las operaciones de Copa del 30-nov tienen datos poco realistas que verá un evaluador. PUJ-20261130-005 está firmada por la aerolínea como «erdgdfg». Las dos (-004 y -005) traen 100/100 pasajeros y un MTOW de 1,000 kg para un A320 | Media |
| CN-78 | Tablet · Documentos | Tras cerrar el diálogo de firma sin firmar, FIRMAR deja de abrirlo, sin ningún aviso, hasta cambiar de pestaña y volver | Baja |

El 2 de diciembre el responsable del producto aprobó corregir CN-65 a CN-78 y los restos parciales: MON-05, PAN-02,
la rueda, «Completadas» a 1366, la leyenda a 1366 y la clave del 3D. Hay tres excepciones:
- la estación de CN-72 se queda como está, igual que CN-39;
- la limpieza de los datos existentes de CN-77 va con CN-37;
- SEG-05 queda como límite documentado.

También se autorizó marcar como leídos, desde la aplicación, los avisos antiguos de entregas ya decididas (CN-71).
P-01 y P-02 siguen aplazados. Ninguno está corregido aún.

## Propuestas aplazadas

No se programan hasta la fecha indicada; cambian el ciclo operativo o requieren decisión de producto.

| ID | Propuesta | Cuándo |
| --- | --- | --- |
| P-01 | Aviso a OCC cuando a un agente le termina el turno con una operación en curso, con acceso directo al relevo | Después de la segunda corrida |
| P-02 | Asignación automática al importar un vuelo a una posición con cobertura activa y un agente elegible; OCC atiende solo las excepciones | Después de la auditoría del 30 de noviembre |

## Relacionado

- [Backlog transversal](README.md)
- [Pendientes transversales](pendientes-transversales.md)
