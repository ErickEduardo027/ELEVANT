# A339: aviso de origen, licencia y cambios

Modelo 3D del A339 (Airbus A330-900) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de las 3 fuentes que se listan abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que todas sus fuentes permiten: el texto completo está en `LICENSE`.

Es un **modelo sustituto**: el A330-300 de JMaverick16/Airbus_A330 con dos cambios estimados: el Trent 772B escalado × 1,21 alrededor del centro de su fan como Trent 7000 (góndola de unos 3,4 m; sin pilones nuevos ni el motor recolocado) y, en lugar de sus winglets, los del A350-900 de FGMEMBERS/A350XWB ajustados a la punta del ala del A330 como sharklets hasta los 64 m de envergadura; el winglet donado hereda la procedencia débil del A350, aceptada por el dueño el 19 de diciembre de 2026 con esta nota (models-src/v2/EVALUACION-v2.md, A339 y §6.1 y §6.8).

## Fuentes

### 1. `model`: JMaverick16/Airbus_A330

- Repositorio: [JMaverick16/Airbus_A330](https://github.com/JMaverick16/Airbus_A330), en el commit `f016c7c0ad8c6c48b7d9eed7ed7dde49dc69059d`.
- Archivos: `A330-300-RR-set.xml`, `A330-main.xml`, `LICENSE`, `Models/A330-343-RR.xml`, `Models/A330-343-main.xml`, `Models/Lights/ALS/beacon.xml`, `Models/Lights/ALS/greennav.xml`, `Models/Lights/ALS/landinglightL.xml`, `Models/Lights/ALS/landinglightR.xml`, `Models/Lights/ALS/left-strobe.xml`, `Models/Lights/ALS/rednav.xml`, `Models/Lights/ALS/right-strobe.xml`, `Models/Lights/ALS/tail-strobe.xml`, `Models/Lights/ALS/tailnav.xml`, `Models/Lights/ALS/taxilight.xml`, `Models/Lights/ALS/turnoffL.xml`, `Models/Lights/ALS/turnoffR.xml`, `Models/Lights/beacon.xml`, `Models/Lights/greennav.xml`, `Models/Lights/rednav.xml`, `Models/Lights/strobe.xml`, `Models/Lights/tailnav.xml`, `Models/Lights/tailstrobe.xml`, `Models/a330-300-main.ac`, `Models/a333-animations.xml`, `Models/empty.ac`, `Models/trent772b-60.ac` y `Models/trent772b-60.xml` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Narendran Muraleedharan (TheOmegaHangar): el modelo exterior original (FGMEMBERS/A330-200 y A330-300, README) y Josh Davidson (Octal450): FDM y sistemas; Jonathan Redpath (legoboyvdlp), J Maverick 16, merspieler y Matthew Maring (mattmaring): sistemas; Thorsten Herrmann (TH-555) y Andrea Vezzali (vezza): cabina (README.md).
- Procedencia aguas arriba: geometría de TheOmegaHangar (Narendran Muraleedharan), publicada bajo la GPL en FGMEMBERS/A330-200 (README:9, «This aircraft has been recently released under GPL clauses») y FGMEMBERS/A330-300; las texturas cuyo permiso estaba pendiente (README:9) no se usan: el modelo no lleva texturas.
- Licencia: GPL-2.0-only; evidencia: `LICENSE`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

### 2. `provenance`: FGMEMBERS/A330-300

- Repositorio: [FGMEMBERS/A330-300](https://github.com/FGMEMBERS/A330-300), en el commit `7d9307698904c6e20af6a089f4292d07005d08a9`.
- Archivos: `COPYING` y `README` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Narendran Muraleedharan (TheOmegaHangar): «an extended version of the Airbus A330-200 series by TheOmegaHangar» (README:1).
- Procedencia aguas arriba: TheOmegaHangar (omega95-aircraft); solo procedencia: no aporta geometría.
- Licencia: GPL-2.0-only; evidencia: `COPYING`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

### 3. `donor`: FGMEMBERS/A350XWB

- Repositorio: [FGMEMBERS/A350XWB](https://github.com/FGMEMBERS/A350XWB), en el commit `04da937ab1ba0b07dabfd71d91aa33eb38316b90`.
- Archivos: `A350XWB-900-set.xml`, `A350XWB-common.xml`, `COPYING`, `Models/A350XWB-900.ac`, `Models/A350XWB-900.xml`, `Models/Lights/A350-lighting.xml`, `Models/Lights/beacon.xml`, `Models/Lights/beacon_light.xml`, `Models/Lights/empty.ac`, `Models/Lights/greennav.xml`, `Models/Lights/light-green.xml`, `Models/Lights/light-logo.xml`, `Models/Lights/light-logo2.xml`, `Models/Lights/light-red.xml`, `Models/Lights/light-white.xml`, `Models/Lights/rednav.xml`, `Models/Lights/whitelight.xml`, `Models/Lights/wing-light-left.xml`, `Models/Lights/wing-light-right.xml` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Brendan O'Gara (Sbyx), Juuso Tapaninen (jormapaappa1235) y otros (README.md: «By Sbyx, Jormappapa and other»), Chris Leung (ACJZA), Chris Andrews (DARK-L) y Joshua Davidson (it0uchpods/411): colaboradores y RenanMsV: reexportación del .ac (2017).
- Procedencia aguas arriba: Sbyx13/A350XWB (sin licencia); la GPL2+ la declara el espejo FGMEMBERS (IAHM-COL, 2015); el .ac se reexportó en 2017 desde un archivo RAR del foro: procedencia débil, aceptada por AVIAM el 19-dic-2026 con esta nota.
- Licencia: GPL-2.0-or-later, procedencia débil aceptada por el dueño el 19 de diciembre de 2026: la GPL2+ la declaró el espejo FGMEMBERS (IAHM-COL, que añadió COPYING el 21-abr-2015); el repositorio de origen, Sbyx13/A350XWB, no tiene licencia; el .ac se sustituyó el 25-jun-2015 por uno de un archivo RAR del foro de FlightGear (commit f154531b6c) y RenanMsV lo reexportó en 2017; Juuso Tapaninen declaró CC-BY-NC su obra de 2014 en otro repositorio, pero aquí no hay ninguna declaración CC ni commits suyos en el .ac (models-src/v2/EVALUACION-v2.md, A359 y §6.1); evidencia: `README.md`, línea 7: «* Released under GPL2+».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-19: Del A350-900 (A350XWB-900.ac) se toma el winglet izquierdo como sharklet del A330-900, ajustado a la punta del ala del A330-300: su raíz, de 2,15 m de cuerda, se lleva a la de 1,89 m de la punta (× 0,879 a lo largo de la cuerda) y se agranda × 1,09 hacia fuera y hacia arriba para los 64 m de envergadura (forma y tamaño estimados).
- 2026-12-19: Del A350-900 (A350XWB-900.ac) se toma el winglet derecho como sharklet del A330-900, ajustado a la punta del ala del A330-300: su raíz, de 2,15 m de cuerda, se lleva a la de 1,89 m de la punta (× 0,879 a lo largo de la cuerda) y se agranda × 1,09 hacia fuera y hacia arriba para los 64 m de envergadura (forma y tamaño estimados).
- 2026-12-19: Quitadas 7 piezas excluidas por la receta (1035 triángulos): winglet0, winglet1, fuselage (2 piezas), noseradio, pw.nacelle0_ (2 piezas).
- 2026-12-19: Quitadas 2 piezas de menos de 4 cm (32 triángulos): fueldumpL, fueldumpR.
- 2026-12-19: Quitados 14 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-19: El motor izquierdo (Trent 772B) pasa a Trent 7000: su góndola, toma, fan, cono, reversas y tobera, sin el pilón, se agrandan alrededor del centro del fan (estimado; sin pilones nuevos). Escaladas × 1,21 alrededor de (-9,31; 2,00; -2,47) m, con sus partes: cylinder, fan.cone0, fan0, intake, rr.exhaust, rr.nacelle0, rr.reverser.dl0, rr.reverser.dl0i, rr.reverser.dr0, rr.reverser.dr0i, rr.reverser.ul0, rr.reverser.ul0i, rr.reverser.ur0, rr.reverser.ur0i.
- 2026-12-19: El motor derecho (Trent 772B) pasa a Trent 7000: su góndola, toma, fan, cono, reversas y tobera, sin el pilón, se agrandan alrededor del centro del fan (estimado; sin pilones nuevos). Escaladas × 1,21 alrededor de (9,31; 2,00; -2,47) m, con sus partes: cylinder, fan.cone1, fan1, intake, rr.exhaust, rr.nacelle1, rr.reverser.dl1, rr.reverser.dl1i, rr.reverser.dr1, rr.reverser.dr1i, rr.reverser.ul1, rr.reverser.ul1i, rr.reverser.ur1, rr.reverser.ur1i.
- 2026-12-19: Escalado todo el modelo ×1,0097 (forma, partes y luces por igual) para que mida los 63,66 m de largo del tipo: la fuente mide 63,05 m.
- 2026-12-19: La luz de navegación y el estrobo de la punta del ala izquierda se llevan al borde de ataque del sharklet, donde el A350 tiene los suyos, con un desplazamiento de (-1,05; -1,00; 0,35) m.
- 2026-12-19: La luz de navegación y el estrobo de la punta del ala derecha se llevan al borde de ataque del sharklet, donde el A350 tiene los suyos, con un desplazamiento de (1,05; -1,00; 0,35) m.
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 11 puertas de la cabina.
- 2026-12-19: 47 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-19: 14 luces colocadas.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 2,82 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Nivel l1 simplificado a 17 040 triángulos en una sola primitiva, sin 2 piezas pequeñas (120 triángulos), con un error de 2,6 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 219 en las fuentes, 210 en el modelo.
- Triángulos de las piezas en las fuentes: 33 567.
- `l2.9c2e4fef10da.glb` (l2): 32 486 triángulos, 33 055 vértices, 738 540 bytes.
- `l1.22fde5f662c0.glb` (l1): 17 040 triángulos, 18 118 vértices, 406 920 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
