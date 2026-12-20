# B752: aviso de origen, licencia y cambios

Modelo 3D del B752 (Boeing 757-200) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-or-later (la versión 2 de la Licencia Pública General de GNU o, a su elección, cualquier versión posterior), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: Ysurac/FlightAirMap-3dmodels

- Repositorio: [Ysurac/FlightAirMap-3dmodels](https://github.com/Ysurac/FlightAirMap-3dmodels), en el commit `0906d9ba1bdd906ce45807e45ed706c09912db19`.
- Archivos: `README.md`, `b752/LICENSE` y `b752/glTF2/B752.glb` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Ysurac, repositorio FlightAirMap-3dmodels (modelos de FGMEMBERS vía fr24-3d-models de Aleksei Kalmykov / Flightradar24).
- Procedencia aguas arriba: [FGMEMBERS/757-200](https://github.com/FGMEMBERS/757-200).
- Licencia: GPL-2.0-or-later.

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-11-27: Girado al marco de la app (x a la derecha, y hacia la nariz, z arriba) desde «nose+X».
- 2026-11-27: Quitadas todas las texturas, coordenadas UV y materiales originales: la librea es un shader de la app.
- 2026-11-27: Escalado ×1.0210 a la longitud del B752 (47,32 m).
- 2026-11-27: Envergadura llevada de 39,16 a 38,05 m fuera del fuselaje (alas, motores y estabilizador).
- 2026-11-27: Centrado en la envergadura y la longitud y elevado: la parte más baja queda a 0,75 m del suelo (z = 0) y la deriva a 13,35 m (13,56 m publicados); el tren lo dibuja la app (est.).
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 12 puertas de la cabina.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 1,88 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Nivel l1 simplificado a 19 133 triángulos en una sola primitiva, sin 4 piezas pequeñas (248 triángulos), con un error de 0,6 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 106 en las fuentes, 112 en el modelo.
- Triángulos de las piezas en las fuentes: 33 690.
- `l2.702cbcfb963c.glb` (l2): 33 454 triángulos, 30 210 vértices, 686 804 bytes.
- `l1.193e11927681.glb` (l1): 19 133 triángulos, 17 909 vértices, 404 108 bytes.

## Lo que dibuja la app

- El tren de aterrizaje: lo dibuja la app (procedural), apoyado en z = 0.
- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.
- Las partes móviles (tren, flaps, spoilers, reversas, fans) no se animan.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
