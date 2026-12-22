# A359: aviso de origen, licencia y cambios

Modelo 3D del A359 (Airbus A350-900) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-or-later (la versión 2 de la Licencia Pública General de GNU o, a su elección, cualquier versión posterior), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: FGMEMBERS/A350XWB

- Repositorio: [FGMEMBERS/A350XWB](https://github.com/FGMEMBERS/A350XWB), en el commit `04da937ab1ba0b07dabfd71d91aa33eb38316b90`.
- Archivos: `A350XWB-900-set.xml`, `A350XWB-common.xml`, `COPYING`, `Models/A350XWB-900.ac`, `Models/A350XWB-900.xml`, `Models/Lights/A350-lighting.xml`, `Models/Lights/beacon.xml`, `Models/Lights/beacon_light.xml`, `Models/Lights/empty.ac`, `Models/Lights/greennav.xml`, `Models/Lights/light-green.xml`, `Models/Lights/light-logo.xml`, `Models/Lights/light-logo2.xml`, `Models/Lights/light-red.xml`, `Models/Lights/light-white.xml`, `Models/Lights/rednav.xml`, `Models/Lights/whitelight.xml`, `Models/Lights/wing-light-left.xml`, `Models/Lights/wing-light-right.xml` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Brendan O'Gara (Sbyx), Juuso Tapaninen (jormapaappa1235) y otros (README.md: «By Sbyx, Jormappapa and other»), Chris Leung (ACJZA), Chris Andrews (DARK-L) y Joshua Davidson (it0uchpods/411): colaboradores y RenanMsV: reexportación del .ac (2017).
- Procedencia aguas arriba: Sbyx13/A350XWB (sin licencia); la GPL2+ la declara el espejo FGMEMBERS (IAHM-COL, 2015); el .ac se reexportó en 2017 desde un archivo RAR del foro: procedencia débil, aceptada por AVIAM el 19-dic-2026 con esta nota.
- Licencia: GPL-2.0-or-later, procedencia débil aceptada por el dueño el 19 de diciembre de 2026: la GPL2+ la declaró el espejo FGMEMBERS (IAHM-COL, que añadió COPYING el 21-abr-2015); el repositorio de origen, Sbyx13/A350XWB, no tiene licencia; el .ac se sustituyó el 25-jun-2015 por uno de un archivo RAR del foro de FlightGear (commit f154531b6c) y RenanMsV lo reexportó en 2017; Juuso Tapaninen declaró CC-BY-NC su obra de 2014 en otro repositorio, pero aquí no hay ninguna declaración CC ni commits suyos en el .ac (models-src/v2/EVALUACION-v2.md, A359 y §6.1); evidencia: `README.md`, línea 7: «* Released under GPL2+».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-19: Quitada 1 pieza excluida por la receta (68 triángulos): Cube.007.
- 2026-12-19: Quitados 12 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-19: Quitados 58 triángulos repetidos de las piezas que quedan.
- 2026-12-19: Quitada la luz de navegación izquierda repetida 10 m por encima de la punta del ala (la fuente Rembrandt de light-red.xml).
- 2026-12-19: Quitada la luz de navegación derecha repetida 10 m por encima de la punta del ala (la fuente Rembrandt de light-green.xml).
- 2026-12-19: Quitada una luz de navegación bajo el suelo (la fuente Rembrandt del beacon inferior, volteado).
- 2026-12-19: Quitada una luz de navegación dentro del fuselaje (la fuente Rembrandt del beacon superior, volteado).
- 2026-12-19: Quitada la luz de navegación repetida sobre la luz del logotipo izquierda.
- 2026-12-19: Quitada la luz de navegación repetida sobre la luz del logotipo derecha.
- 2026-12-19: Quitada la luz de navegación repetida sobre la luz de ala izquierda.
- 2026-12-19: Quitada la luz de navegación repetida sobre la luz de ala derecha.
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 11 puertas de la cabina.
- 2026-12-19: 45 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-19: 13 luces colocadas.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 2,98 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Nivel l1 simplificado a 16 959 triángulos en una sola primitiva, sin 6 piezas pequeñas (388 triángulos), con un error de 12,2 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 2 primitivas.

## Curado y niveles

- Piezas: 137 en las fuentes, 136 en el modelo.
- Triángulos de las piezas en las fuentes: 74 462.
- `l2.5847dc0312d2.glb` (l2): 74 324 triángulos, 68 522 vértices, 1 558 444 bytes.
- `l1.3948d80800b7.glb` (l1): 16 959 triángulos, 17 931 vértices, 404 176 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
