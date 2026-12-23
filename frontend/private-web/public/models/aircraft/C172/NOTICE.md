# C172: aviso de origen, licencia y cambios

Modelo 3D del C172 (Cessna 172) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: c172p-team/c172p

- Repositorio: [c172p-team/c172p](https://github.com/c172p-team/c172p), en el commit `66ae50bd092ab2487caea3f53fbee7640920cdb9`.
- Archivos: `LICENSE`, `Models/Effects/lights/procedural_light_left_strobe.xml`, `Models/Effects/lights/procedural_light_nav_left.xml`, `Models/Effects/lights/procedural_light_nav_right.xml`, `Models/Effects/lights/procedural_light_nav_tail.xml`, `Models/Effects/lights/procedural_light_right_strobe.xml`, `Models/GearScissorInterpolation.xml`, `Models/MainRotationInterpolation.xml`, `Models/c172-common.ac`, `Models/c172p.xml`, `README.md`, `Thanks`, `c172p-main.xml` y `c172p-set.xml` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: David Megginson: el modelo original, Gilberto Agostinho (gsagostinho), Wayne Bragg (wlbragg), Juan Vera del Campo (Juanvvc), onox, thevirtualfer, Daniel Dubreuil (Dany93), Jonathan Redpath (legoboyvdlp), Jonathan Schellhase (dg-505), Tuomas Kuosmanen (tigert), Anders Gidenstam (AndersG), Waldo Kitty (wkitty42), algefaen, Horacio, D-ECHO, Jarl Arntzen (jarlarntzen), Benedikt Hallinger, Sascha Reißner y Josh Davidson: equipo c172p (c172p-set.xml) y Syd Adams y Heiko Schulz: la pala de la hélice, del c182s (Thanks).
- Procedencia aguas arriba: la hélice viene del c182s de Syd Adams y Heiko Schulz, «GNU GPL V2.0» (Thanks:9).
- Licencia: GPL-2.0-only; evidencia: `LICENSE`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-23: Quitadas 6 piezas excluidas por la receta (778 triángulos): BeaconOffX, PropellerCowlPlugs (2 piezas), Propeller.Fast, landinglight, taxilight.
- 2026-12-23: Quitadas 12 piezas de efectos (sombras, halos, conos de luz, discos difuminados, zonas de clic o ayudas) (180 triángulos): BaggageDoorHotSpot, CowlPlugHotSpot, DomeSliderHotSpot, FuelHotspotBoth, FuelHotspotLeft, FuelHotspotOff, FuelHotspotRight, SumpHotSpotLeft, SumpHotSpotRight, TiedownHotSpotLeft, TiedownHotSpotRight, TiedownHotSpotTail.
- 2026-12-23: Quitadas 22 piezas del interior (cabina de mando, cabina de pasajeros, asientos o paneles) (14568 triángulos): carpethole, gloveboxdoor, gloveboxlock (2 piezas), panel_blocker, Panel_0, Panel_1, SeatMounts.0 (2 piezas), SeatMounts.1 (2 piezas), SeatMounts.2 (2 piezas), sun_and_view_blocker, glas_back_interior_left_side, glas_back_interior_right_side y 6 piezas más.
- 2026-12-23: Quitadas 3 piezas de menos de 4 cm (3060 triángulos): TieDownLeft, TieDownRight, TieDownTail.
- 2026-12-23: Quitados 36 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-23: Escalado todo el modelo ×1,0137 (forma, partes y luces por igual) para que mida los 8,28 m de largo del tipo: la fuente mide 8,17 m.
- 2026-12-23: El ala del 172P, escalado al largo del 172S, mide más que la envergadura de este (11,00 m). Envergadura de 11,48 a 11,00 m: lo que queda a más de 0,60 m del eje se estira ×0,9537 hacia fuera, con sus partes y luces.
- 2026-12-23: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-23: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 0 puertas de la cabina.
- 2026-12-23: 2 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-23: La deriva que pinta la librea se fija a mano, no se mide: empieza bajo la altura desde la que la app busca una deriva (la del techo de la cabina), y el acento se cortaba en ella con un diente en el timón.
- 2026-12-23: El nombre de la aerolínea se pinta en otro sitio del que mide la app: en el cono de cola en vez de en la cabina, donde las ventanillas lo cortaban.
- 2026-12-23: Sin las animaciones de Propeller.Fast: el disco borroso de la hélice (Propeller.Fast), que no se usa, gira el buje (Spinner) una segunda vez con las mismas rpm; el buje gira con las palas (Propeller).
- 2026-12-23: 8 luces colocadas.
- 2026-12-23: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-23: Oclusión ambiental horneada en cada vértice (rayos de 0,60 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-23: Nivel l1 simplificado a 19 992 triángulos en una sola primitiva, con un error de 0,1 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-23: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 154 en las fuentes, 111 en el modelo.
- Triángulos de las piezas en las fuentes: 48 968.
- `l2.49f9b592bfc4.glb` (l2): 30 346 triángulos, 24 422 vértices, 575 564 bytes.
- `l1.177f4f570ad4.glb` (l1): 19 992 triángulos, 16 352 vértices, 384 320 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
