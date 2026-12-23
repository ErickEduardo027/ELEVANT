# DH8D: aviso de origen, licencia y cambios

Modelo 3D del DH8D (De Havilland Canada Dash 8-400) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: FGMEMBERS/Q400

- Repositorio: [FGMEMBERS/Q400](https://github.com/FGMEMBERS/Q400), en el commit `ccf6336558a19e18b60e916ad1eb0f2fb2faa26f`.
- Archivos: `LICENSE.txt`, `Models/lights/ALS/beacon.xml`, `Models/lights/ALS/green-navlight.xml`, `Models/lights/ALS/landinglight.xml`, `Models/lights/ALS/landinglightL.xml`, `Models/lights/ALS/landinglightR.xml`, `Models/lights/ALS/left-strobe.xml`, `Models/lights/ALS/red-navlight.xml`, `Models/lights/ALS/right-strobe.xml`, `Models/lights/ALS/tail-strobe.xml`, `Models/lights/ALS/taxilight.xml`, `Models/lights/GreenLight.xml`, `Models/lights/RedLight.xml`, `Models/lights/beacon.xml`, `Models/lights/landinglight.xml`, `Models/lights/landinglight1.xml`, `Models/lights/landinglightgear.xml`, `Models/lights/strobe.xml`, `Models/lights/taxilight.xml`, `Models/q400.ac`, `Models/q400.xml`, `README.md`, `README.txt`, `q400-base.xml` y `q400-set.xml` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Alex Park (MaverickAlex): el dhc8-400 original, Florian K: remodelado de la cabina y el exterior y D-ECHO: exterior y sistemas.
- Procedencia aguas arriba: dhc8-400 de MaverickAlex; su README.md declara obsoleto el repositorio: la copia vigente en GitHub, Umoxfo/QSeries, tiene la misma malla.
- Licencia: GPL-2.0-only; evidencia: `README.txt`, línea 8: «As the dhc8-400 before, it is licensed under GPL v2.0 (see LICENSE.txt)».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-20: Quitadas 2 piezas excluidas por la receta (564 triángulos): stairhandle1, stairs.
- 2026-12-20: Quitadas 2 piezas de efectos (sombras, halos, conos de luz, discos difuminados, zonas de clic o ayudas) (64 triángulos): propdiscL, propdiscR.
- 2026-12-20: Quitados 2 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-20: Escalado todo el modelo ×1,0073 (forma, partes y luces por igual) para que mida los 32,83 m de largo del tipo: la fuente mide 32,59 m.
- 2026-12-20: Quitado el beacon rojo de la punta del ala izquierda.
- 2026-12-20: Quitado el beacon rojo de la punta del ala derecha.
- 2026-12-20: Quitado el beacon rojo del tope de la deriva.
- 2026-12-20: Quitado el estrobo blanco del lomo del fuselaje.
- 2026-12-20: Quitado el estrobo blanco de la panza del fuselaje.
- 2026-12-20: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-20: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 5 puertas de la cabina.
- 2026-12-20: 20 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-20: 12 luces colocadas.
- 2026-12-20: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-20: Oclusión ambiental horneada en cada vértice (rayos de 1,35 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-20: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits.

## Curado y niveles

- Piezas: 45 en las fuentes, 41 en el modelo.
- Triángulos de las piezas en las fuentes: 19 009.
- `l1.93f4394c1089.glb` (l1): 18 379 triángulos, 13 538 vértices, 333 432 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
