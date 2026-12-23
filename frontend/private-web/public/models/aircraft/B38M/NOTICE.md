# B38M: aviso de origen, licencia y cambios

Modelo 3D del B38M (Boeing 737 MAX 8) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: naviat-dev/737-family

- Repositorio: [naviat-dev/737-family](https://github.com/naviat-dev/737-family), en el commit `8c2614073878c63eced268d80c4db7647a17a3d8`.
- Archivos: `737-8-set.xml`, `737-MAX-common.xml`, `LICENSE`, `Models/737-8.ac`, `Models/737-8.xml`, `Models/737-common.xml` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: omri_ha_muglob: modelo 3D original (README.md:3) y Austin Tallent (falconbird16), Braindamage, Captain Jake, Semir Gebran (CaptB) y SP-NTX: modelado 3D; Israel Emmanuel (naviat): sistemas y animaciones; Josh Davidson (Octal450): FDM; Marsdolphin: sistemas (README.md).
- Procedencia aguas arriba: el README de este repositorio dice «Original 3D model by omri_ha_muglob» (README.md:3) y nadie documenta la licencia de ese modelo original: el repositorio lo publica como GPL-2.0-only (LICENSE:1-2), pero la procedencia es débil; AVIAM la aceptó el 19-dic-2026 con esta nota (models-src/v2/EVALUACION-v2.md, §6.1); además, la rama fde es la única que conserva el 3D (el commit f1af12a lo retiró de dev) y el modelo está en construcción.
- Licencia: GPL-2.0-only; evidencia: `LICENSE`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-20: Quitadas 21 piezas excluidas por la receta (76056 triángulos): cabin (2 piezas), cargo.bay (2 piezas), gpu.cover, gpu.ext-conn, gpu.ext-disc, gpu.misc, gpu.pilot-call, gpu.receptacle, gpu.well-light, placards.fuselage, placards.slatL1, placards.slatL2 y 7 piezas más.
- 2026-12-20: Quitadas 2 piezas de menos de 4 cm (108 triángulos): wing.hookL, wing.hookR.
- 2026-12-20: Quitados 43 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-20: Quitados 176 triángulos repetidos de las piezas que quedan.
- 2026-12-20: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-20: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 10 puertas de la cabina.
- 2026-12-20: 27 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-20: Añadida una animación que la fuente no tiene: el tren de morro (nlg.*) se pliega hacia delante, 94° sobre su muñón (y 15,95 m, z −1,05 m), con gear/gear[0]/position-norm; la fuente lo gira y lo comprime y cierra sus compuertas, pero no lo pliega en su pozo.
- 2026-12-20: 10 luces colocadas.
- 2026-12-20: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-20: Oclusión ambiental horneada en cada vértice (rayos de 1,88 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-20: Nivel l1 simplificado a 16 095 triángulos en una sola primitiva, sin 8 piezas pequeñas (3092 triángulos), con un error de 16,3 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-20: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 216 en las fuentes, 193 en el modelo.
- Triángulos de las piezas en las fuentes: 132 635.
- `l2.b921de2cf9de.glb` (l2): 56 252 triángulos, 58 085 vértices, 1 276 320 bytes.
- `l1.ac0284c7e853.glb` (l1): 16 095 triángulos, 18 953 vértices, 409 296 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
