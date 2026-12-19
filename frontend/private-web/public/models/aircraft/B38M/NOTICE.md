# B38M: aviso de origen, licencia y cambios

Modelo 3D del B38M (Boeing 737 MAX 8) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

Es un **modelo sustituto**: el modelo del Boeing 737 MAX 9 adaptado a las medidas del Boeing 737 MAX 8 (tramos de fuselaje, envergadura, góndolas o puntas de ala estimados; véanse los cambios).

## Fuentes

### 1. `model`: REXO-77/737-MAX

- Repositorio: [REXO-77/737-MAX](https://github.com/REXO-77/737-MAX), en el commit `fc4316a01c1ec488789725bb54ed2f454f931ac6`.
- Archivos: `LICENSE`, `Models/737-9.ac` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: REXO-77/737-MAX: Israel Emmanuel (naviat-dev), SP-NTX, Captain Jake, Semir Gebran (CaptB), Marsdolphin y otros; «Original model by omri_ha_muglob».
- Procedencia aguas arriba: [REXO-77/737-MAX](https://github.com/REXO-77/737-MAX).
- Licencia: GPL-2.0-only.

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-11-27: Girado al marco de la app (x a la derecha, y hacia la nariz, z arriba) desde «nose-X».
- 2026-11-27: Quitadas todas las texturas, coordenadas UV y materiales originales: la librea es un shader de la app.
- 2026-11-27: Quitadas 61 piezas (17932 triángulos): beacon, interior.aft, interior.fwd, light.strobeA, light.strobeL, light.strobeR, lightning.elevatorL, lightning.elevatorR, lightning.rudder, lightning.vstab, lightning.wingL, lightning.wingR, lights.landing, mlg.armL1, mlg.armL2, mlg.armL3, mlg.armR1, mlg.armR2, mlg.armR3, mlg.axleL, mlg.axleR, mlg.coverL1, mlg.coverL2, mlg.coverL3, mlg.coverR1, mlg.coverR2, mlg.coverR3, mlg.coverarmL, mlg.coverarmR, mlg.lowerL, mlg.lowerR, mlg.scissorLL, mlg.scissorLR, mlg.scissorUL, mlg.scissorUR, mlg.tireL, mlg.tireR, mlg.upperL, mlg.upperR, nlg.arm, nlg.arm.001, nlg.arm.002, nlg.arm.003, nlg.axle, nlg.doorL, nlg.doorR, nlg.lower, nlg.scissorsL, nlg.scissorsU, nlg.tire, nlg.upper, overlay.cdoor.aftO, overlay.cdoor.fwd, overlay.doorAL, overlay.doorAR, overlay.doorFL, overlay.doorFR, overlay.engine1, overlay.engine2, overlay.engine3, overlay.fuse1.
- 2026-11-27: Escalado ×1.0021 a la longitud del B39M (42,16 m).
- 2026-11-27: Retirado un tramo de fuselaje de 1,07 m entre 24,75 y 30,25 m desde la nariz (sección constante; reparto estimado).
- 2026-11-27: Retirado un tramo de fuselaje de 1,57 m entre 9,25 y 15,50 m desde la nariz (sección constante; reparto estimado).
- 2026-11-27: Centrado en la envergadura y la longitud y elevado: la parte más baja queda a 0,30 m del suelo (z = 0) y la deriva a 12,33 m (12,29 m publicados); el tren lo dibuja la app (est.).
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 10 puertas de la cabina.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 1,88 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Nivel l1 simplificado a 15 722 triángulos en una sola primitiva, sin 4 piezas pequeñas (72 triángulos), con un error de 1,0 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 200 en las fuentes, 145 en el modelo.
- Triángulos de las piezas en las fuentes: 43 916.
- `l2.6229c755acc9.glb` (l2): 25 983 triángulos, 29 096 vértices, 624 012 bytes.
- `l1.baedf9ad31a9.glb` (l1): 15 722 triángulos, 19 157 vértices, 403 420 bytes.

## Lo que dibuja la app

- El tren de aterrizaje: lo dibuja la app (procedural), apoyado en z = 0.
- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.
- Las partes móviles (tren, flaps, spoilers, reversas, fans) no se animan.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
