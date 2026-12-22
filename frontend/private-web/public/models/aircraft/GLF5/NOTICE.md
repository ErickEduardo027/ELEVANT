# GLF5: aviso de origen, licencia y cambios

Modelo 3D del GLF5 (Gulfstream V) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

Es un **modelo sustituto**: el G550 de FlightGear dibuja el Gulfstream V, de la misma célula: el ala del G550, más larga, se lleva a la envergadura del GV (28,50 m) y el fuselaje queda como el de la fuente, de pocos polígonos; las ventanillas las pinta la app (decisión del dueño del 16 de diciembre de 2026; models-src/v2/EVALUACION-v2.md, GLF5).

## Fuentes

### 1. `model`: FGMEMBERS/GulfstreamG550

- Repositorio: [FGMEMBERS/GulfstreamG550](https://github.com/FGMEMBERS/GulfstreamG550), en el commit `f9d89993ce6a8319a5573b14d840344765f86ce2`.
- Archivos: `COPYING`, `GulfstreamG550-set.xml`, `Models/GulfstreamG550.ac`, `Models/GulfstreamG550.xml`, `Models/strobe.xml`, `Models/strobeG.xml`, `Models/strobeR.xml`, `README.md` y `Readme_First.txt` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: xsaint (2009): el G550 (GulfstreamG550-set.xml, Readme_First.txt).
- Procedencia aguas arriba: xsaint (2009), distribuido primero en UnitedFreeWorld (Readme_First.txt:7-8); la GPL descansa en el COPYING de FGMEMBERS.
- Licencia: GPL-2.0-only, procedencia débil aceptada por el dueño el 16 de diciembre de 2026: el autor (xsaint, 2009; `GulfstreamG550-set.xml`, línea 11) lo publicó primero en UnitedFreeWorld (`Readme_First.txt`, líneas 7-8) sin licencia escrita, y la GPL descansa en el `COPYING` del espejo de FGMEMBERS; evidencia: `COPYING`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-19: Separados en la pieza RHFlap0 140 triángulos que la fuente modela dentro de otros objetos: el flap interior derecho, que la fuente nombra como el izquierdo (LHFlap0).
- 2026-12-19: Separados en la pieza LHFlap0 103 triángulos que la fuente modela dentro de otros objetos: el flap interior izquierdo con su canto, que la fuente nombra «object».
- 2026-12-19: Quitadas 31 piezas excluidas por la receta (2104 triángulos): landing_cone_r, landing_cone_l, Beacon1, Cabin (2 piezas), Strobe1, Fdeck, disk, disk2, noselight2, noselight1, LndLight (2 piezas), Recog (2 piezas) y 16 piezas más.
- 2026-12-19: Quitadas 43 piezas del interior (cabina de mando, cabina de pasajeros, asientos o paneles) (6047 triángulos): Cabin.seats, cabin_0, cabin_1 (2 piezas), Panel, cabin.001, Seat.001, Glareshield_0, Glareshield_1, reverser.unlock, reverser.deploy, reverser.arm, placard y 30 piezas más.
- 2026-12-19: Quitada 1 pieza repetida (4 triángulos): wings.
- 2026-12-19: Quitados 114 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-19: Quitados 499 triángulos repetidos de las piezas que quedan.
- 2026-12-19: Escalado todo el modelo ×1,0135 (forma, partes y luces por igual) para que mida los 29,39 m de largo del tipo: la fuente mide 29,00 m.
- 2026-12-19: El ala del G550 es más larga que la del Gulfstream V. Envergadura de 32,07 a 28,50 m: lo que queda a más de 2,90 m del eje se estira ×0,8641 hacia fuera, con sus partes y luces.
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 3 puertas de la cabina.
- 2026-12-19: 13 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-19: Añadida una animación que la fuente no tiene: la pata principal izquierda se pliega 5° más (90° en lugar de 85°) sobre la misma bisagra: con 85° quedaba hasta 8 cm por debajo de la raíz del ala de la fuente.
- 2026-12-19: Añadida una animación que la fuente no tiene: la pata principal derecha se pliega 5° más (90° en lugar de 85°) sobre la misma bisagra: con 85° quedaba hasta 8 cm por debajo de la raíz del ala de la fuente.
- 2026-12-19: Añadida una animación que la fuente no tiene: la compuerta del tren principal derecho se cierra 3° más (93° en lugar de 90°) sobre la misma bisagra: con 90° quedaba 4 cm fuera de la panza.
- 2026-12-19: Añadida una animación que la fuente no tiene: el flap LHFlap0 baja 35° (el último punto de `<flaps>` de GulfstreamG550-set.xml) sobre el canto superior de su propio borde de ataque.
- 2026-12-19: Añadida una animación que la fuente no tiene: el flap RHFlap0 baja 35° (el último punto de `<flaps>` de GulfstreamG550-set.xml) sobre el canto superior de su propio borde de ataque.
- 2026-12-19: Añadida una animación que la fuente no tiene: el flap LHFlap1 baja 35° (el último punto de `<flaps>` de GulfstreamG550-set.xml) sobre el canto superior de su propio borde de ataque.
- 2026-12-19: Añadida una animación que la fuente no tiene: el flap RHFlap1 baja 35° (el último punto de `<flaps>` de GulfstreamG550-set.xml) sobre el canto superior de su propio borde de ataque.
- 2026-12-19: Sin las animaciones de LHFlap0: su XML gira el flap de 3 a 4° sobre una bisagra 5 m por delante de él y lo descolgaba del ala.
- 2026-12-19: Sin las animaciones de LHFlap1: su XML gira el flap de 3 a 4° sobre una bisagra 5 m por delante de él y lo descolgaba del ala.
- 2026-12-19: Sin las animaciones de RHFlap1: su XML gira el flap de 3 a 4° sobre una bisagra 5 m por delante de él y lo descolgaba del ala.
- 2026-12-19: Girado todo el modelo 1,98° con el morro hacia abajo (forma, partes y luces por igual): con las ruedas principales en el suelo, la de morro de la fuente queda 0,44 m en el aire.
- 2026-12-19: 8 luces colocadas.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 1,25 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits.

## Curado y niveles

- Piezas: 138 en las fuentes, 63 en el modelo.
- Triángulos de las piezas en las fuentes: 23 122.
- `l1.147062954e03.glb` (l1): 14 352 triángulos, 19 272 vértices, 399 224 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
