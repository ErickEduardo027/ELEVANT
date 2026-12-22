# A333: aviso de origen, licencia y cambios

Modelo 3D del A333 (Airbus A330-300) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de las 2 fuentes que se listan abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que todas sus fuentes permiten: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: JMaverick16/Airbus_A330

- Repositorio: [JMaverick16/Airbus_A330](https://github.com/JMaverick16/Airbus_A330), en el commit `f016c7c0ad8c6c48b7d9eed7ed7dde49dc69059d`.
- Archivos: `A330-300-RR-set.xml`, `A330-main.xml`, `LICENSE`, `Models/A330-343-RR.xml`, `Models/A330-343-main.xml`, `Models/Lights/ALS/beacon.xml`, `Models/Lights/ALS/greennav.xml`, `Models/Lights/ALS/landinglightL.xml`, `Models/Lights/ALS/landinglightR.xml`, `Models/Lights/ALS/left-strobe.xml`, `Models/Lights/ALS/rednav.xml`, `Models/Lights/ALS/right-strobe.xml`, `Models/Lights/ALS/tail-strobe.xml`, `Models/Lights/ALS/tailnav.xml`, `Models/Lights/ALS/taxilight.xml`, `Models/Lights/ALS/turnoffL.xml`, `Models/Lights/ALS/turnoffR.xml`, `Models/Lights/beacon.xml`, `Models/Lights/greennav.xml`, `Models/Lights/rednav.xml`, `Models/Lights/strobe.xml`, `Models/Lights/tailnav.xml`, `Models/Lights/tailstrobe.xml`, `Models/a330-300-main.ac`, `Models/a333-animations.xml`, `Models/empty.ac`, `Models/trent772b-60.ac` y `Models/trent772b-60.xml` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Narendran Muraleedharan (TheOmegaHangar): el modelo exterior original (FGMEMBERS/A330-200 y A330-300, README) y Josh Davidson (Octal450): FDM y sistemas; Jonathan Redpath (legoboyvdlp), J Maverick 16, merspieler y Matthew Maring (mattmaring): sistemas; Thorsten Herrmann (TH-555) y Andrea Vezzali (vezza): cabina (README.md).
- Procedencia aguas arriba: geometría de TheOmegaHangar (Narendran Muraleedharan), publicada bajo la GPL en FGMEMBERS/A330-200 (README:9, «This aircraft has been recently released under GPL clauses») y FGMEMBERS/A330-300; las texturas cuyo permiso estaba pendiente (README:9) no se usan: el modelo no lleva texturas.
- Licencia: GPL-2.0-only; evidencia: `LICENSE`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

### 2. `provenance`: FGMEMBERS/A330-300

- Repositorio: [FGMEMBERS/A330-300](https://github.com/FGMEMBERS/A330-300), en el commit `7d9307698904c6e20af6a089f4292d07005d08a9`.
- Archivos: `COPYING` y `README` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Narendran Muraleedharan (TheOmegaHangar): «an extended version of the Airbus A330-200 series by TheOmegaHangar» (README:1).
- Procedencia aguas arriba: TheOmegaHangar (omega95-aircraft); solo procedencia: no aporta geometría.
- Licencia: GPL-2.0-only; evidencia: `COPYING`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-19: Quitadas 5 piezas excluidas por la receta (575 triángulos): fuselage (2 piezas), noseradio, pw.nacelle0_ (2 piezas).
- 2026-12-19: Quitadas 2 piezas de menos de 4 cm (32 triángulos): fueldumpL, fueldumpR.
- 2026-12-19: Quitados 14 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-19: Escalado todo el modelo ×1,0097 (forma, partes y luces por igual) para que mida los 63,66 m de largo del tipo: la fuente mide 63,05 m.
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 11 puertas de la cabina.
- 2026-12-19: 47 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-19: 14 luces colocadas.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 2,82 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Nivel l1 simplificado a 16 889 triángulos en una sola primitiva, sin 2 piezas pequeñas (120 triángulos), con un error de 2,6 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 217 en las fuentes, 210 en el modelo.
- Triángulos de las piezas en las fuentes: 31 903.
- `l2.96e5f1003459.glb` (l2): 31 282 triángulos, 32 362 vértices, 720 344 bytes.
- `l1.6c57b8368236.glb` (l1): 16 889 triángulos, 18 119 vértices, 406 116 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
