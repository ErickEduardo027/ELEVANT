# AS50: aviso de origen, licencia y cambios

Modelo 3D del AS50 (Airbus Helicopters H125 (AS350)) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: FGMEMBERS/AS350

- Repositorio: [FGMEMBERS/AS350](https://github.com/FGMEMBERS/AS350), en el commit `d52b1d8e1d30eec8a9f6a33b8c74ec7f1dcb1386`.
- Archivos: `AS350-set.xml`, `COPYING`, `Models/AS350-Squirrel.xml`, `Models/Lights/Beacon.xml`, `Models/Lights/GreenLight.xml`, `Models/Lights/LandingLight.xml`, `Models/Lights/LightPack.xml`, `Models/Lights/RedLight.xml`, `Models/TailRotor/blade.ac`, `Models/TailRotor/blade.xml`, `Models/TailRotor/tailrotor.ac`, `Models/TailRotor/tailrotor.xml`, `Models/as350a-test.ac` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: StuartC: modelo 3D, Maik Justus: FDM y FGUK (fguk.eu).
- Procedencia aguas arriba: FGUK (README.md:4).
- Licencia: GPL-2.0-only; evidencia: `AS350-set.xml`, línea 8: «<license>GPL v2</license>».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-23: Escaladas ×0,76 las piezas de Models/TailRotor/ sobre su centro: el rotor de cola, a la escala 0,76 del `<overlay>` que lo incluye (AS350-Squirrel.xml, líneas 598 a 606), que FlightGear aplica con una animación de escala que las partes no admiten.
- 2026-12-23: Separados en la pieza Skids 5595 triángulos que la fuente modela dentro de otros objetos: los patines y sus travesaños, que van a la pieza del tren.
- 2026-12-23: Separados en la pieza Interior 11 376 triángulos que la fuente modela dentro de otros objetos: la cabina (asientos, panel, consolas, piso y tapizado), mezclada con trozos del forro en esos objetos, que se quita como interior.
- 2026-12-23: Separados en la pieza Tailplane 234 triángulos que la fuente modela dentro de otros objetos: el estabilizador, que la librea pinta como tal y no como fuselaje.
- 2026-12-23: Separados en la pieza TailFin 212 triángulos que la fuente modela dentro de otros objetos: la deriva superior, que la librea pinta como tal y no como fuselaje.
- 2026-12-23: Quitadas 6 piezas de efectos (sombras, halos, conos de luz, discos difuminados, zonas de clic o ayudas) (3864 triángulos): blurred (2 piezas), propblur (2 piezas), propdisc (2 piezas).
- 2026-12-23: Quitadas 10 piezas del interior (cabina de mando, cabina de pasajeros, asientos o paneles) (11376 triángulos): Interior (10 piezas).
- 2026-12-23: Quitada 1 pieza invisible (material transparente o nulo) (32 triángulos): mirrors_2.
- 2026-12-23: Quitados 2 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-23: Quitados 18 triángulos repetidos de las piezas que quedan.
- 2026-12-23: Escalado todo el modelo ×1,0063 (forma, partes y luces por igual) para que mida los 12,94 m de largo del tipo: la fuente mide 12,86 m.
- 2026-12-23: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-23: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 0 puertas de la cabina.
- 2026-12-23: 2 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-23: La deriva que pinta la librea se fija a mano, no se mide: queda bajo la altura desde la que la app busca una deriva (la del techo de la cabina), y entera tomaba el color de acento.
- 2026-12-23: 4 luces colocadas.
- 2026-12-23: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-23: Oclusión ambiental horneada en cada vértice (rayos de 0,90 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-23: Nivel l1 simplificado a 14 740 triángulos en una sola primitiva, con un error de 0,5 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-23: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 65 en las fuentes, 48 en el modelo.
- Triángulos de las piezas en las fuentes: 50 771.
- `l2.3aabe983b238.glb` (l2): 35 479 triángulos, 45 475 vértices, 942 736 bytes.
- `l1.0b15c3dc99b3.glb` (l1): 14 740 triángulos, 19 625 vértices, 404 700 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
