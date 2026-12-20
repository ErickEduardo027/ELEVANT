# B77W: aviso de origen, licencia y cambios

Modelo 3D del B77W (Boeing 777-300ER) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: mbr1376/fr24-3d-models

- Repositorio: [mbr1376/fr24-3d-models](https://github.com/mbr1376/fr24-3d-models), en el commit `3d0a50dfddf14cff653dd4ac6c6c11e3aa58b7de`.
- Archivos: `LICENSE`, `README.md` y `models/gltf_v2/airplane/b773.glb` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Aleksei Kalmykov (kalmykov) / Flightradar24, repositorio fr24-3d-models; conversión a glTF 2.0 de mbr1376.
- Procedencia aguas arriba: [FGMEMBERS/777](https://github.com/FGMEMBERS/777).
- Licencia: GPL-2.0-only, según su origen: FGMEMBERS/777 no trae archivo de licencia (solo AUTHORS: Syd Adams, Karla); fr24 publica el modelo como GPLv2.

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-11-27: Girado al marco de la app (x a la derecha, y hacia la nariz, z arriba) desde «nose-Z».
- 2026-11-27: Quitadas todas las texturas, coordenadas UV y materiales originales: la librea es un shader de la app.
- 2026-11-27: Quitadas 18 piezas (128 triángulos): Beacon01, Beacon01_001, Beacon02, Beacon02_001, Strobe01, Strobe01_001, Strobe02, Strobe02_001, Strobe03, Strobe03_001, greenflash, greenflash_001, redflash, redflash_001, redlight, redlight_001, whiteflash, whiteflash_001.
- 2026-11-27: Quitadas 71 piezas duplicadas superpuestas (6632 triángulos).
- 2026-11-27: Escalado ×0.9929 a la longitud del B77W (73,86 m).
- 2026-11-27: Góndola izquierda de Ø 3,72 a Ø 4,14 m y alargada ×1.05 (8 piezas; forma estimada).
- 2026-11-27: Góndola derecha de Ø 3,72 a Ø 4,14 m y alargada ×1.05 (8 piezas; forma estimada).
- 2026-11-27: Añadidas puntas inclinadas procedurales (forma estimada): envergadura de 60,29 a 64,80 m.
- 2026-11-27: Centrado en la envergadura y la longitud y elevado: la parte más baja queda a 1,10 m del suelo (z = 0) y la deriva a 18,41 m (18,50 m publicados); el tren lo dibuja la app (est.).
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 13 puertas de la cabina.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 3,00 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits.

## Curado y niveles

- Piezas: 151 en las fuentes, 91 en el modelo.
- Triángulos de las piezas en las fuentes: 24 089.
- `l1.67fcfa806da6.glb` (l1): 17 661 triángulos, 15 534 vértices, 357 292 bytes.

## Lo que dibuja la app

- El tren de aterrizaje: lo dibuja la app (procedural), apoyado en z = 0.
- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.
- Las partes móviles (tren, flaps, spoilers, reversas, fans) no se animan.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
