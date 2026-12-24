# B350: aviso de origen, licencia y cambios

Modelo 3D del B350 (Beechcraft King Air 350) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-or-later (la versión 2 de la Licencia Pública General de GNU o, a su elección, cualquier versión posterior), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: FGMEMBERS/KingAir-350

- Repositorio: [FGMEMBERS/KingAir-350](https://github.com/FGMEMBERS/KingAir-350), en el commit `e13255f4c965b033b0d85dfe48490d942bd07f7c`.
- Archivos: `COPYING`, `KingAir-350-set.xml`, `Models/KingAir.ac`, `Models/KingAir.xml`, `Models/lights/Greennav.xml`, `Models/lights/Rednav.xml`, `Models/lights/beacon.xml`, `Models/lights/flash.xml`, `Models/lights/landinglight.xml`, `Models/lights/taxilight.xml` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: JWocky, it0uchpods, IAHM-COL, SM y GabrielYV (KingAir-350-set.xml) y D-ECHO, Lesbof y Bomber (README.md, 2016-2017).
- Procedencia aguas arriba: ninguna fuera de este repositorio; el modelo está en estado alfa (KingAir-350-set.xml, línea 22: «Alpha»): flaps de 18 triángulos y puertas sin animar.
- Licencia: GPL-2.0-or-later; evidencia: `README.md`, línea 18: «This program is free software; you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation; either version 2 of the License, or (at your option) any later version.».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-23: Quitadas 6 piezas excluidas por la receta (4880 triángulos): Circle.005, Cube.002, LHFastprop, LHSlowprop, RHFastprop, RHSlowprop.
- 2026-12-23: Quitadas 2 piezas del interior (cabina de mando, cabina de pasajeros, asientos o paneles) (6804 triángulos): interior (2 piezas).
- 2026-12-23: Quitadas 3 piezas dentro del fuselaje, que no se ven desde fuera (4400 triángulos): Circle.000, Circle.001, Circle.003.
- 2026-12-23: Quitados 9 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-23: Escalado todo el modelo ×1,0075 (forma, partes y luces por igual) para que mida los 14,22 m de largo del tipo: la fuente mide 14,11 m.
- 2026-12-23: El ala del modelo, escalado al largo del tipo, mide más que la envergadura del King Air 350 (17,65 m). Envergadura de 18,12 a 17,65 m: lo que queda a más de 3,35 m del eje se estira ×0,9586 hacia fuera, con sus partes y luces.
- 2026-12-23: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-23: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 2 puertas de la cabina.
- 2026-12-23: 10 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-23: 2 piezas que FlightGear deja quietas se mueven con la parte de otra, a la que pertenecen: FlapstripsLeft con FlapsLeft, FlapstripsRight con FlapsRight.
- 2026-12-23: Añadida una animación que la fuente no tiene: las compuertas abiertas del tren de morro (GearDoorFront.Open1 y .Open2) suben 0,5 m dentro del morro al pasar el tren del 12 al 8 % de su recorrido hacia arriba; la fuente las cambia por las cerradas con un select al 10 %.
- 2026-12-23: Añadida una animación que la fuente no tiene: las compuertas cerradas del tren de morro (GearsDoorFront.Closed) quedan 0,35 m dentro del morro con el tren abajo y bajan a su sitio al pasar el tren del 12 al 8 % de su recorrido.
- 2026-12-23: Añadida una animación que la fuente no tiene: las compuertas abiertas del tren principal izquierdo (GearDoorLeft.Open1 y .Open2) suben 0,4 m dentro de su góndola al pasar el tren del 12 al 8 % de su recorrido hacia arriba; la fuente las cambia por las cerradas con un select al 10 %.
- 2026-12-23: Añadida una animación que la fuente no tiene: las compuertas cerradas del tren principal izquierdo (GearsDoorLeft.Closed) quedan 0,3 m dentro de su góndola con el tren abajo y bajan a su sitio al pasar el tren del 12 al 8 % de su recorrido.
- 2026-12-23: Añadida una animación que la fuente no tiene: las compuertas abiertas del tren principal derecho (GearDoorRight.Open1 y .Open2) suben 0,4 m dentro de su góndola al pasar el tren del 12 al 8 % de su recorrido hacia arriba; la fuente las cambia por las cerradas con un select al 10 %.
- 2026-12-23: Añadida una animación que la fuente no tiene: las compuertas cerradas del tren principal derecho (GearsDoorRight.Closed) quedan 0,3 m dentro de su góndola con el tren abajo y bajan a su sitio al pasar el tren del 12 al 8 % de su recorrido.
- 2026-12-23: Sin oclusión precalculada en VertStab y Rudder: con tan pocos vértices, los del pie, dentro del fuselaje, oscurecían la pieza entera.
- 2026-12-23: El nombre de la aerolínea se pinta en otro sitio del que mide la app: sobre las ventanillas, más pequeño, en vez de detrás de ellas.
- 2026-12-23: 10 luces colocadas.
- 2026-12-23: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-23: Oclusión ambiental horneada en cada vértice (rayos de 0,80 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-23: Nivel l1 simplificado a 19 975 triángulos en una sola primitiva, con un error de 0,4 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-23: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 98 en las fuentes, 87 en el modelo.
- Triángulos de las piezas en las fuentes: 64 253.
- `l2.08372a170d11.glb` (l2): 48 160 triángulos, 36 435 vértices, 876 252 bytes.
- `l1.3eed8537bb39.glb` (l1): 19 975 triángulos, 15 236 vértices, 367 980 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
