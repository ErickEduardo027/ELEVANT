# B39M: aviso de origen, licencia y cambios

Modelo 3D del B39M (Boeing 737 MAX 9) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: REXO-77/737-MAX

- Repositorio: [REXO-77/737-MAX](https://github.com/REXO-77/737-MAX), en el commit `fc4316a01c1ec488789725bb54ed2f454f931ac6`.
- Archivos: `737-9-set.xml`, `737-MAX-common.xml`, `LICENSE`, `Models/737-9.ac`, `Models/737-9.xml`, `Models/Lights/ALS/beacon.xml`, `Models/Lights/ALS/green-navlight.xml`, `Models/Lights/ALS/landinglightL.xml`, `Models/Lights/ALS/landinglightR.xml`, `Models/Lights/ALS/left-strobe.xml`, `Models/Lights/ALS/red-navlight.xml`, `Models/Lights/ALS/right-strobe.xml`, `Models/Lights/ALS/tail-strobe.xml`, `Models/Lights/ALS/taxilight.xml`, `Models/Lights/Retractable-landinglight.xml`, `Models/Lights/TaxiLight.xml`, `Models/Lights/beacon.xml`, `Models/Lights/greennav.xml`, `Models/Lights/landing-stbd.xml`, `Models/Lights/rednav.xml`, `Models/Lights/strobe.xml`, `Models/animation-common.xml` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: omri_ha_muglob: modelo 3D original (README.md:3), Israel Emmanuel (naviat): sistemas y animaciones; SP-NTX, Captain Jake y Semir Gebran (CaptB): modelado 3D; Marsdolphin: sistemas (README.md) y Gabriel Hernandez (YV3399), Josh Davidson (Octal450), legoboyvdlp y RenanMsV (BR-RVD): la base 737-800YV.
- Procedencia aguas arriba: el README de este repositorio dice «Original model by omri_ha_muglob» (README.md:3) y nadie documenta la licencia de ese modelo original: el repositorio lo publica como GPL-2.0-only (LICENSE:1-2), pero la procedencia es débil; AVIAM la aceptó el 19-dic-2026 con esta nota (models-src/v2/EVALUACION-v2.md, §6.1).
- Licencia: GPL-2.0-only; evidencia: `LICENSE`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-19: Quitadas 11 piezas excluidas por la receta (543 triángulos): overlay.cdoor.aftO, overlay.cdoor.fwd, overlay.doorAL, overlay.doorAR, overlay.doorFL, overlay.doorFR, overlay.engine1, overlay.engine2, overlay.engine3, overlay.fuse1, Plane.
- 2026-12-19: Quitadas 2 piezas del interior (cabina de mando, cabina de pasajeros, asientos o paneles) (740 triángulos): interior.aft, interior.fwd.
- 2026-12-19: Quitados 2 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-19: Quitados 2 triángulos sueltos (con una esquina lejos del resto de su pieza: astillas que cruzan el avión) de las piezas que la receta nombra.
- 2026-12-19: Quitados 30 triángulos repetidos de las piezas que quedan.
- 2026-12-19: La luz de navegación izquierda, que su XML pone 0,6 m fuera de la punta del ala, se lleva a la punta, con un desplazamiento de (0,36; -0,56; -0,33) m.
- 2026-12-19: El estrobo izquierdo, que su XML pone 1,1 m fuera de la punta del ala, se lleva a la punta, con un desplazamiento de (-0,18; -1,73; -0,16) m.
- 2026-12-19: La luz de navegación derecha, que su XML pone 0,6 m fuera de la punta del ala, se lleva a la punta, con un desplazamiento de (-0,36; -0,56; -0,33) m.
- 2026-12-19: El estrobo derecho, que su XML pone 1,1 m fuera de la punta del ala, se lleva a la punta, con un desplazamiento de (0,18; -1,73; -0,16) m.
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 10 puertas de la cabina.
- 2026-12-19: 46 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-19: 1 pieza que FlightGear deja quieta (con el tren recogido colgaría bajo sus compuertas) se mueve con la parte de otra para plegarse con el tren: nlg.arm con nlg.axle.
- 2026-12-19: 15 luces colocadas.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 1,88 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Nivel l1 simplificado a 14 683 triángulos en una sola primitiva, sin 3 piezas pequeñas (58 triángulos), con un error de 11,2 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 217 en las fuentes, 204 en el modelo.
- Triángulos de las piezas en las fuentes: 43 916.
- `l2.00cb86fd6a60.glb` (l2): 42 599 triángulos, 50 660 vértices, 1 080 208 bytes.
- `l1.104c2ac38586.glb` (l1): 14 683 triángulos, 18 955 vértices, 405 464 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
