# B788: aviso de origen, licencia y cambios

Modelo 3D del B788 (Boeing 787-8) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: IskenderWang/787-family

- Repositorio: [IskenderWang/787-family](https://github.com/IskenderWang/787-family), en el commit `02626b5b659d89b9399943ee167bbb0b46f0c871`.
- Archivos: `787-8-GEnx-set.xml`, `787-common.xml`, `Authors.md`, `LICENSE`, `Models/787-8-GEnx.xml`, `Models/787-8.ac`, `Models/GEnx.ac`, `Models/GEnx.xml`, `Models/Lights/ALS/beacon.xml`, `Models/Lights/ALS/green-navlight.xml`, `Models/Lights/ALS/landinglightF.xml`, `Models/Lights/ALS/landinglightL.xml`, `Models/Lights/ALS/landinglightR.xml`, `Models/Lights/ALS/left-strobe.xml`, `Models/Lights/ALS/red-navlight.xml`, `Models/Lights/ALS/right-strobe.xml`, `Models/Lights/ALS/taxilight.xml`, `Models/Lights/beacon.xml`, `Models/Lights/greennav.xml`, `Models/Lights/landing-nose.xml`, `Models/Lights/landing-port.xml`, `Models/Lights/landing-stbd.xml`, `Models/Lights/rednav.xml`, `Models/Lights/strobe.xml`, `Models/Lights/taxi.xml`, `Models/RAT.ac`, `Models/RAT.xml`, `Models/animation-common.xml`, `README` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: IskenderWang, Marsdolphin, Pilot2938, Nicolás Castellán y Naviat: mantenedores (Authors.md), Joshua W: modelo del 787-8 original; Thomas Albrecht (radi): flexión del ala y luces ALS; Omega95, Redneck y otros: cabina, FDM y sistemas (Authors.md) y MSA-S23 y Jonathan Redpath: 3D del 787-9 y el 787-10 (Authors.md).
- Procedencia aguas arriba: el 787-8 de FGAddon (README); el 787-9 de Jonathan Redpath venía de legoboyvdlp/787-9, que hoy da 404: su autoría consta solo en Authors.md.
- Licencia: GPL-2.0-only; evidencia: `LICENSE`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-19: Quitadas 6 piezas excluidas por la receta (153880 triángulos): eng1fan1 (2 piezas), eng2fan1 (2 piezas), lhfans, rhfans.
- 2026-12-19: Quitadas 8 piezas repetidas (2037 triángulos): lhibflap1_0, lhturnofflt, lights.002, llandlt.001, rhturnofflt, rlandlt.001, tlight.001, windows-dim.
- 2026-12-19: Quitados 358 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-19: Quitados 52 triángulos repetidos de las piezas que quedan.
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 11 puertas de la cabina.
- 2026-12-19: 45 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-19: Añadida una luz logo-left: en el extremo izquierdo de logolts, la lente de las luces del logotipo sobre el estabilizador, un solo objeto para los dos lados.
- 2026-12-19: Añadida una luz wing-left: en el extremo izquierdo de winglts, la lente de las luces de inspección del ala en el fuselaje, un solo objeto para los dos lados.
- 2026-12-19: Añadida una luz logo-right: en el extremo derecho de logolts, la lente de las luces del logotipo sobre el estabilizador, un solo objeto para los dos lados.
- 2026-12-19: Añadida una luz wing-right: en el extremo derecho de winglts, la lente de las luces de inspección del ala en el fuselaje, un solo objeto para los dos lados.
- 2026-12-19: 18 luces colocadas.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 2,89 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Nivel l1 simplificado a 18 249 triángulos en una sola primitiva, sin 8 piezas pequeñas (59 triángulos), con un error de 27,5 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 2 primitivas.

## Curado y niveles

- Piezas: 214 en las fuentes, 200 en el modelo.
- Triángulos de las piezas en las fuentes: 278 645.
- `l2.38ee1e827811.glb` (l2): 122 318 triángulos, 117 358 vértices, 2 625 552 bytes.
- `l1.c297405c8025.glb` (l1): 18 249 triángulos, 17 697 vértices, 405 944 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
