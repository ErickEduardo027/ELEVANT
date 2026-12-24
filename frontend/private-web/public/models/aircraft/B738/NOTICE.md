# B738: aviso de origen, licencia y cambios

Modelo 3D del B738 (Boeing 737-800) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: YV3399/737-800YV

- Repositorio: [YV3399/737-800YV](https://github.com/YV3399/737-800YV), en el commit `2bc7d18907d4b9037d6e2eb38df6e1ab6e217abe`.
- Archivos: `737-800YV-set.xml`, `737ng-common.xml`, `LICENSE`, `Models/737-800.ac`, `Models/737-800.xml`, `Models/HorzStab.ac`, `Models/HorzStab.xml`, `Models/LWing.ac`, `Models/LWing.xml`, `Models/NoseGear.xml`, `Models/RWing.ac`, `Models/RWing.xml`, `Models/VertStab.ac`, `Models/VertStab.xml`, `Models/lights/ALS/beacon.xml`, `Models/lights/ALS/green-navlight.xml`, `Models/lights/ALS/landinglightL.xml`, `Models/lights/ALS/landinglightR.xml`, `Models/lights/ALS/left-strobe.xml`, `Models/lights/ALS/red-navlight.xml`, `Models/lights/ALS/right-strobe.xml`, `Models/lights/ALS/tail-strobe.xml`, `Models/lights/ALS/taxilight.xml`, `Models/lights/Retractable-landinglight.xml`, `Models/lights/TaxiLight.xml`, `Models/lights/beacon.xml`, `Models/lights/greennav.xml`, `Models/lights/landing-stbd.xml`, `Models/lights/rednav.xml`, `Models/lights/strobe.xml`, `Models/nosegear.ac`, `Models/winglet2.ac`, `Models/winglet2.xml`, `README.md` y `THANKS` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Innis Cunningham: modelo 3D (2011, THANKS), ACJZA: modelos 3D; D-ECHO: mejoras 3D (THANKS) y Michael Soitanen, Gabriel Hernandez (YV3399), Josh Davidson (Octal450), legoboyvdlp, RenanMsV (BR-RVD), Xavier Del Campo Romero, Fil0s0v y Zeke (Clash/KJ7NLL): 737-800YV (737ng-common.xml:6).
- Licencia: GPL-2.0-only; evidencia: `LICENSE`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-20: Quitadas 2 piezas del interior (cabina de mando, cabina de pasajeros, asientos o paneles) (1684 triángulos): rearwindows.int, windows.int.
- 2026-12-20: Quitada 1 pieza dentro del fuselaje, que no se ve desde fuera (225 triángulos): Group20.
- 2026-12-20: Quitada 1 pieza de menos de 4 cm (32 triángulos): dorrhfront_0.
- 2026-12-20: Quitadas 2 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 139 del modelo) (214 triángulos): lhwinglet.001, rhwinglet.001.
- 2026-12-20: Quitados 6 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-20: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-20: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 10 puertas de la cabina.
- 2026-12-20: 41 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-20: 12 luces colocadas.
- 2026-12-20: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-20: Oclusión ambiental horneada en cada vértice (rayos de 1,88 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-20: Nivel l1 simplificado a 17 614 triángulos en una sola primitiva, sin 2 piezas pequeñas (12 triángulos), con un error de 5,6 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-20: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 174 en las fuentes, 168 en el modelo.
- Triángulos de las piezas en las fuentes: 79 400.
- `l2.b224f36a1add.glb` (l2): 77 239 triángulos, 61 216 vértices, 1 455 736 bytes.
- `l1.26be0ddaa852.glb` (l1): 17 614 triángulos, 18 172 vértices, 409 276 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
