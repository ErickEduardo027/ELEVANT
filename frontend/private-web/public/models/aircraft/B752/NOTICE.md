# B752: aviso de origen, licencia y cambios

Modelo 3D del B752 (Boeing 757-200) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-or-later (la versión 2 de la Licencia Pública General de GNU o, a su elección, cualquier versión posterior), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: FGMEMBERS/757-200

- Repositorio: [FGMEMBERS/757-200](https://github.com/FGMEMBERS/757-200), en el commit `873a9a12ec1a2451ece37dff3bc1fbc888615042`.
- Archivos: `757-200-RB211-set.xml`, `757-main.xml`, `AUTHORS`, `LICENSE`, `Models/757-200-PWengines.xml`, `Models/757-200-RRengines.xml`, `Models/757-200.ac`, `Models/757-200.xml`, `Models/757-200PWengines.ac`, `Models/757-200RB211engines.ac`, `Models/winglets.ac` y `README` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Liam Gathercole, Skyop e Isais Prestes: el modelo 757-200 original (AUTHORS) y Juuso Tapaninen: el exterior rehecho; John Williams (tikibar): variantes y modelos adicionales; evaair214: winglets; Jaap Keuter: correcciones (AUTHORS).
- Procedencia aguas arriba: dogsaysmoo/757-200 (el mismo LICENSE y los mismos .ac).
- Licencia: GPL-2.0-or-later; evidencia: `LICENSE`, línea 4: «This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 2 of the License, or any later version.».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-19: Quitadas 20 piezas excluidas por la receta (68 triángulos): beacon_1, beacon_2, center_light1, center_light2, CTRLND.spot, greennav, LHLND.spot, light_wing1, light_wing2, light_wing3, light_wing4, rednav y 8 piezas más.
- 2026-12-19: Quitada 1 pieza dentro del fuselaje, que no se ve desde fuera (32 triángulos): Light.
- 2026-12-19: Quitadas 15 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 15 del modelo) (5324 triángulos): Cylinder.050, EngineL, EngineR, IntakeL, IntakeR, keskiosa_1, keskiosa_2, LReverserTurbofan, PylonL, PylonR, RReverserTurbofan, turbofan_1 y 3 piezas más.
- 2026-12-19: Quitadas 2 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 16 del modelo) (892 triángulos): WingletL, WingletR.
- 2026-12-19: Quitados 259 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-19: Quitados 5910 triángulos repetidos de las piezas que quedan.
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 12 puertas de la cabina.
- 2026-12-19: 46 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-19: Escalado entero × 1,01936 desde su origen, como lo escala su XML con una animación scale sin objetos (el recorrido de FlightGear de la tubería no la lee).
- 2026-12-19: 16 luces colocadas.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 1,88 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Nivel l1 simplificado a 15 805 triángulos en una sola primitiva, sin 6 piezas pequeñas (1139 triángulos), con un error de 19,6 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 2 primitivas.

## Curado y niveles

- Piezas: 209 en las fuentes, 171 en el modelo.
- Triángulos de las piezas en las fuentes: 111 528.
- `l2.3cd28bc75d27.glb` (l2): 99 043 triángulos, 97 019 vértices, 2 164 220 bytes.
- `l1.b947a0aec087.glb` (l1): 15 805 triángulos, 18 294 vértices, 404 560 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
