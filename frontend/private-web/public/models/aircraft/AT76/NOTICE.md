# AT76: aviso de origen, licencia y cambios

Modelo 3D del AT76 (ATR 72-600) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-3.0-only (la versión 3 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

Es un **modelo sustituto**: el ATR 72-500 de FlightGear dibuja el ATR 72-600, de las mismas medidas (sin cambios de forma).

## Fuentes

### 1. `model`: FGMEMBERS/ATR72

- Repositorio: [FGMEMBERS/ATR72](https://github.com/FGMEMBERS/ATR72), en el commit `8ad22e6490293b90660bc442cfd110860d18d61a`.
- Archivos: `ATR72-500-set.xml`, `ATR72-common.xml`, `Models/ATR72-500.ac`, `Models/ATR72-500.xml`, `Models/Lighting/beacon.xml`, `Models/Lighting/greennav.xml`, `Models/Lighting/rednav.xml`, `Models/Lighting/rembrandt.xml`, `Models/Lighting/strobe.xml` y `README` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Narendran Muraleedharan, Donald Belcham, Dwayne Gable, Oliver (ot-666) y camelon (README).
- Procedencia aguas arriba: el proyecto ATR 72-500 C de Narendran Muraleedharan en Bitbucket (atr72-500-c-project, README).
- Licencia: GPL-3.0-only, sin «or later»; el repositorio no trae el texto de la licencia, así que se acompaña el texto oficial de la GPL-3.0; evidencia: `README`, línea 13: «LICENSE: This aircraft is released under the GNU GPL v3 License».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-20: Quitadas 4 piezas excluidas por la receta (276 triángulos): nav0, nav1, light.taxi, tailsupport.
- 2026-12-20: Quitadas 2 piezas de efectos (sombras, halos, conos de luz, discos difuminados, zonas de clic o ayudas) (480 triángulos): rpropblur, lpropblur.
- 2026-12-20: Quitados 92 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-20: Escalado todo el modelo ×0,9920 (forma, partes y luces por igual) para que mida los 27,17 m de largo del tipo: la fuente mide 27,39 m.
- 2026-12-20: En 2 partes (cylinder) dos traslaciones seguidas se unen en una sola, porque el contrato admite cuatro pasos por cadena: la pose es exacta abajo y arriba y se aparta como mucho 3,0 cm durante el recorrido.
- 2026-12-20: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-20: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 4 puertas de la cabina.
- 2026-12-20: 14 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-20: 10 luces colocadas.
- 2026-12-20: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-20: Oclusión ambiental horneada en cada vértice (rayos de 1,39 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-20: Nivel l1 simplificado a 19 541 triángulos en una sola primitiva, sin 2 piezas pequeñas (6 triángulos), con un error de 1,2 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-20: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 140 en las fuentes, 134 en el modelo.
- Triángulos de las piezas en las fuentes: 32 275.
- `l2.ad04dd345504.glb` (l2): 31 427 triángulos, 27 389 vértices, 632 756 bytes.
- `l1.35c5f56f1968.glb` (l1): 19 541 triángulos, 17 495 vértices, 403 136 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
