# E195: aviso de origen, licencia y cambios

Modelo 3D del E195 (Embraer E195) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: YV3399/E-jet-family-YV

- Repositorio: [YV3399/E-jet-family-YV](https://github.com/YV3399/E-jet-family-YV), en el commit `1338d8f4a3cb884171f7136488e069e219d06611`.
- Archivos: `COPYING.md`, `Embraer195-set.xml`, `License.txt`, `Models/E195-Model.xml`, `Models/E195.xml`, `Models/Lights/ALS/beacon.xml`, `Models/Lights/ALS/green-navlight.xml`, `Models/Lights/ALS/landinglightF.xml`, `Models/Lights/ALS/landinglightL.xml`, `Models/Lights/ALS/landinglightR.xml`, `Models/Lights/ALS/left-strobe.xml`, `Models/Lights/ALS/red-navlight.xml`, `Models/Lights/ALS/right-strobe.xml`, `Models/Lights/ALS/taxilightF.xml`, `Models/Lights/ALS/taxilightL.xml`, `Models/Lights/ALS/taxilightR.xml`, `Models/Lights/GreenLight.xml`, `Models/Lights/RedLight.xml`, `Models/Lights/StrobeLight.xml`, `Models/Lights/beacon.xml`, `Models/Lights/landing-nose.xml`, `Models/Lights/landing-port.xml`, `Models/Lights/landing-stbd.xml`, `Models/erj195.ac`, `README.md` y `common.xml` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Semir Gebran (CaptB): modelo 3D, Stefan Frank: modelo 3D, Jonathan Redpath (legoboyvdlp): modelo 3D y sistemas, Gabriel Hernandez (YV3399), D-ECHO y Tobias Dammers (mantenedor): E-jet-family-YV y Narendran Muraleedharan y otros: la versión original (README.md).
- Licencia: GPL-2.0-only, que el repositorio declara GPL-2.0-or-later y aquí se toma en su versión 2 sola, como permite la cláusula «or later»: su `README.md` (línea 14) reconoce material del A320 de legoboyvdlp, que es GPL-2.0-only, y su `COPYING.md` (línea 16) deja una fuente tipográfica en la GPL 2.0 «but not "or later"» (decisión del dueño del 19 de diciembre de 2026); evidencia: `COPYING.md`, línea 1: «Unless stated otherwise, the contents of this package are released under the terms of the GNU General Public License (GPL) version 2.0 or later.».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-20: Quitados 68 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-20: Quitados 57 triángulos repetidos de las piezas que quedan.
- 2026-12-20: Escalado todo el modelo ×1,0218 (forma, partes y luces por igual) para que mida los 38,65 m de largo del tipo: la fuente mide 37,83 m.
- 2026-12-20: Las luces de aterrizaje y de rodaje del tren de morro, que E195.xml deja donde está el tren de morro del E190, se llevan al del E195, con un desplazamiento de (0,00; 0,87; 0,00) m.
- 2026-12-20: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-20: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 10 puertas de la cabina.
- 2026-12-20: 19 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-20: 12 luces colocadas.
- 2026-12-20: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-20: Oclusión ambiental horneada en cada vértice (rayos de 1,51 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-20: Nivel l1 simplificado a 19 989 triángulos en una sola primitiva, con un error de 1,2 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-20: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 83 en las fuentes, 83 en el modelo.
- Triángulos de las piezas en las fuentes: 73 340.
- `l2.14d768e3703b.glb` (l2): 73 215 triángulos, 50 039 vértices, 1 246 972 bytes.
- `l1.6a8a58f4811a.glb` (l1): 19 989 triángulos, 16 136 vértices, 385 168 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
