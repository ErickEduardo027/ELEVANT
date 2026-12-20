# A20N: aviso de origen, licencia y cambios

Modelo 3D del A20N (Airbus A320neo) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

Es un **modelo sustituto**: el modelo del Airbus A320 adaptado a las medidas del Airbus A320neo (tramos de fuselaje, envergadura, góndolas o puntas de ala estimados; véanse los cambios).

## Fuentes

### 1. `model`: Ysurac/FlightAirMap-3dmodels

- Repositorio: [Ysurac/FlightAirMap-3dmodels](https://github.com/Ysurac/FlightAirMap-3dmodels), en el commit `0906d9ba1bdd906ce45807e45ed706c09912db19`.
- Archivos: `README.md`, `a320/COPYING` y `a320/glTF2/A320.glb` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Ysurac, repositorio FlightAirMap-3dmodels (modelos de FGMEMBERS vía fr24-3d-models de Aleksei Kalmykov / Flightradar24).
- Procedencia aguas arriba: [FGMEMBERS/A320-family](https://github.com/FGMEMBERS/A320-family).
- Licencia: GPL-2.0-only.

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-11-27: Girado al marco de la app (x a la derecha, y hacia la nariz, z arriba) desde «nose+X».
- 2026-11-27: Quitadas todas las texturas, coordenadas UV y materiales originales: la librea es un shader de la app.
- 2026-11-27: Escalado ×0.9817 a la longitud del A320 (37,57 m).
- 2026-11-27: Envergadura llevada de 33,29 a 34,10 m fuera del fuselaje (alas, motores y estabilizador).
- 2026-11-27: Góndola izquierda de Ø 2,26 a Ø 2,60 m y alargada ×1.12 (15 piezas; forma estimada).
- 2026-11-27: Góndola derecha de Ø 2,26 a Ø 2,60 m y alargada ×1.12 (15 piezas; forma estimada).
- 2026-11-27: Añadidos sharklets procedurales (forma estimada): envergadura de 34,10 a 35,80 m.
- 2026-11-27: Centrado en la envergadura y la longitud y elevado: la parte más baja queda a 0,30 m del suelo (z = 0) y la deriva a 11,89 m (11,76 m publicados); el tren lo dibuja la app (est.).
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 11 puertas de la cabina.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 1,98 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Nivel l1 simplificado a 18 318 triángulos en una sola primitiva, con un error de 0,4 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 107 en las fuentes, 116 en el modelo.
- Triángulos de las piezas en las fuentes: 22 724.
- `l2.cac2583180a2.glb` (l2): 23 056 triángulos, 23 152 vértices, 511 424 bytes.
- `l1.e8b129b78437.glb` (l1): 18 318 triángulos, 18 013 vértices, 400 772 bytes.

## Lo que dibuja la app

- El tren de aterrizaje: lo dibuja la app (procedural), apoyado en z = 0.
- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.
- Las partes móviles (tren, flaps, spoilers, reversas, fans) no se animan.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
