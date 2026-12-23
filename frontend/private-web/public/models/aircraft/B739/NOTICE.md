# B739: aviso de origen, licencia y cambios

Modelo 3D del B739 (Boeing 737-900) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de las 2 fuentes que se listan abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que todas sus fuentes permiten: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: omega13a/737-Next-Generation

- Repositorio: [omega13a/737-Next-Generation](https://github.com/omega13a/737-Next-Generation), en el commit `f0cbdc58213a4a29e3a7b48d87dc8bdabab96458`.
- Archivos: `737NG-900-24-set.xml`, `737NG-900-common.xml`, `737ng-common.xml`, `LICENSE`, `Models/737-900.ac`, `Models/737-900.xml`, `Models/737-model-common.xml`, `Models/lights/GreenLight.xml`, `Models/lights/RedLight.xml`, `Models/lights/beacon.xml`, `Models/lights/flash.xml`, `Models/lights/landinglight.xml`, `README.md` y `THANKS` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Gabriel Hernandez (YV3399): el 737-800 de base; Joshua Davidson (it0uchpods), Jonathan Redpath (legoboyvdlp) y RenanMsV (BR-RVD): FDM, sistemas, cabina e instrumentos (README.md) y Innis Cunningham (3D, 2011), ACJZA (modelos 3D), D-ECHO (mejoras 3D) y omega13a (libreas) (THANKS).
- Licencia: GPL-2.0-only; evidencia: `LICENSE`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

### 2. `donor`: YV3399/737-800YV

- Repositorio: [YV3399/737-800YV](https://github.com/YV3399/737-800YV), en el commit `2bc7d18907d4b9037d6e2eb38df6e1ab6e217abe`.
- Archivos: `LICENSE`, `Models/HorzStab.ac`, `Models/HorzStab.xml`, `Models/LWing.ac`, `Models/LWing.xml`, `Models/NoseGear.xml`, `Models/RWing.ac`, `Models/RWing.xml`, `Models/VertStab.ac`, `Models/VertStab.xml`, `Models/nosegear.ac`, `Models/winglet2.ac`, `Models/winglet2.xml`, `README.md` y `THANKS` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Innis Cunningham: modelo 3D (2011, THANKS), ACJZA: modelos 3D; D-ECHO: mejoras 3D (THANKS) y Michael Soitanen, Gabriel Hernandez (YV3399), Josh Davidson (Octal450), legoboyvdlp, RenanMsV (BR-RVD), Xavier Del Campo Romero, Fil0s0v y Zeke (Clash/KJ7NLL): 737-800YV (737ng-common.xml:6).
- Licencia: GPL-2.0-only; evidencia: `LICENSE`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-20: Quitada 1 pieza dentro del fuselaje, que no se ve desde fuera (225 triángulos): Group20.
- 2026-12-20: Quitada 1 pieza de menos de 4 cm (32 triángulos): dorrhfront_0.
- 2026-12-20: Quitadas 2 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 126 del modelo) (214 triángulos): lhwinglet.001, rhwinglet.001.
- 2026-12-20: Quitados 6 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-20: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-20: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 12 puertas de la cabina.
- 2026-12-20: 41 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-20: Añadida una luz landing-left: la de aterrizaje izquierda que 737-model-common.xml coloca (LeftWingLandinglight: x −4,83, y −2,14, z −0,51 m), simétrica de la derecha; FlightGear la pierde porque la numeración de SimGear le da el índice 202 y el Beaconlight.bottom del mismo archivo (n="202") la sobrescribe.
- 2026-12-20: 10 luces colocadas.
- 2026-12-20: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-20: Oclusión ambiental horneada en cada vértice (rayos de 1,88 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-20: Nivel l1 simplificado a 17 580 triángulos en una sola primitiva, sin 3 piezas pequeñas (60 triángulos), con un error de 5,6 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-20: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 186 en las fuentes, 182 en el modelo.
- Triángulos de las piezas en las fuentes: 76 382.
- `l2.3cd894c983ce.glb` (l2): 75 905 triángulos, 59 789 vértices, 1 424 764 bytes.
- `l1.cfa50df5aade.glb` (l1): 17 580 triángulos, 18 170 vértices, 408 908 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
