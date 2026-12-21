# BCS3: aviso de origen, licencia y cambios

Modelo 3D del BCS3 (Airbus A220-300) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de las 2 fuentes que se listan abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-or-later (la versión 2 de la Licencia Pública General de GNU o, a su elección, cualquier versión posterior), la que todas sus fuentes permiten: el texto completo está en `LICENSE`.

## Fuentes

### 1. `donor`: GodBoyBr/CSeries

- Repositorio: [GodBoyBr/CSeries](https://github.com/GodBoyBr/CSeries), en el commit `867b3cc7bb062e1f2634aeb3abb3aea99374f641`.
- Archivos: `COPYING`, `CS100-set.xml`, `CS300-set.xml`, `Models/CS100.ac`, `Models/CS100.xml`, `Models/CS300.ac`, `Models/CS300.xml`, `Models/Lights/beacon.xml`, `Models/Lights/greennav.xml`, `Models/Lights/landing-left.xml`, `Models/Lights/landing-right.xml`, `Models/Lights/landing.xml`, `Models/Lights/rednav.xml`, `Models/Lights/strobe.xml` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: ACJZA: CSeries (modelo 3D) y Joshua Davidson (Octal450 / it0uchpods), Jonathan Redpath, D-ECHO, Pakistan-1, Gabriel Hernandez y Wesley Ou (C-FWES): colaboradores (README.md).
- Procedencia aguas arriba: ACJZA/CSeries, del que es una copia con la historia reimportada; respaldo con la misma licencia y sin reversas: ACJZA/CSeries en b2d4548a5b24ab7b2822b247397f08a77da97396.
- Licencia: GPL-2.0-or-later, procedencia débil aceptada por el dueño el 19 de diciembre de 2026: GodBoyBr/CSeries es una copia de ACJZA/CSeries con la historia reimportada (su CS300.ac es el mismo archivo, byte a byte, que el de ACJZA y el de FGMEMBERS), así que la autoría y la licencia se toman de su README; evidencia: `README.md`, línea 23: «License: GPL2+ This program is free software; you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation; either version 2 of the License, or (at your option) any later version.».

### 2. `model`: GodBoyBr/CSeries

- Repositorio: [GodBoyBr/CSeries](https://github.com/GodBoyBr/CSeries), en el commit `867b3cc7bb062e1f2634aeb3abb3aea99374f641`.
- Archivos: `COPYING`, `CS100-set.xml`, `CS300-set.xml`, `Models/CS100.ac`, `Models/CS100.xml`, `Models/CS300.ac`, `Models/CS300.xml`, `Models/Lights/beacon.xml`, `Models/Lights/greennav.xml`, `Models/Lights/landing-left.xml`, `Models/Lights/landing-right.xml`, `Models/Lights/landing.xml`, `Models/Lights/rednav.xml`, `Models/Lights/strobe.xml` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: ACJZA: CSeries (modelo 3D) y Joshua Davidson (Octal450 / it0uchpods), Jonathan Redpath, D-ECHO, Pakistan-1, Gabriel Hernandez y Wesley Ou (C-FWES): colaboradores (README.md).
- Procedencia aguas arriba: ACJZA/CSeries, del que es una copia con la historia reimportada; respaldo con la misma licencia y sin reversas: ACJZA/CSeries en b2d4548a5b24ab7b2822b247397f08a77da97396.
- Licencia: GPL-2.0-or-later, procedencia débil aceptada por el dueño el 19 de diciembre de 2026: GodBoyBr/CSeries es una copia de ACJZA/CSeries con la historia reimportada (su CS300.ac es el mismo archivo, byte a byte, que el de ACJZA y el de FGMEMBERS), así que la autoría y la licencia se toman de su README; evidencia: `README.md`, línea 23: «License: GPL2+ This program is free software; you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation; either version 2 of the License, or (at your option) any later version.».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-19: Del CS100 (CS100.ac) se toman el ala con sus flaps, carenados, spoilers y alerones, los winglets, el carenado ventral, los motores con sus reversas y el tren principal con sus compuertas, 0,05 m hacia el morro para que su carenado ventral caiga sobre el del CS300.
- 2026-12-19: Del CS100 se toman los estabilizadores, el timón y los elevadores, 1,40 m hacia la cola (el tapón trasero del CS300).
- 2026-12-19: Del CS100 se toman el tren de morro y sus compuertas, 1,81 m hacia el morro, donde está el del CS300.
- 2026-12-19: Del CS300 (CS300.ac) se toman el fuselaje, las cuatro puertas, el parabrisas y la APU (sus ventanillas de cabina no: las pinta la app); su ala, sus motores, su cola y su tren, de otro diseño y sin partes móviles separadas, no se usan.
- 2026-12-19: Quitada 1 pieza excluida por la receta (2576 triángulos): body.002.
- 2026-12-19: Quitados 5 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-19: Escalado todo el modelo ×1,0141 (forma, partes y luces por igual) para que mida los 38,71 m de largo del tipo: la fuente mide 38,17 m.
- 2026-12-19: La luz de aterrizaje del tren de morro, que CS100.xml pone en el tren del CS100, se lleva con él, con un desplazamiento de (0,00; 1,79; 0,00) m.
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 10 puertas de la cabina.
- 2026-12-19: 25 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-19: 9 luces colocadas.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 1,86 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Nivel l1 simplificado a 18 224 triángulos en una sola primitiva, sin 3 piezas pequeñas (180 triángulos), con un error de 3,6 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 85 en las fuentes, 84 en el modelo.
- Triángulos de las piezas en las fuentes: 33 041.
- `l2.133bb7eba42f.glb` (l2): 30 460 triángulos, 28 507 vértices, 646 532 bytes.
- `l1.8bfc756eb365.glb` (l1): 18 224 triángulos, 17 882 vértices, 403 136 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
