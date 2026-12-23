# A388: aviso de origen, licencia y cambios

Modelo 3D del A388 (Airbus A380-800) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-or-later (la versión 2 de la Licencia Pública General de GNU o, a su elección, cualquier versión posterior), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: FGMEMBERS/A380

- Repositorio: [FGMEMBERS/A380](https://github.com/FGMEMBERS/A380), en el commit `715e972134a2a708115419d2d301b14e8323922a`.
- Archivos: `A380-set.xml`, `COPYING`, `Engines/Models/high.3ds`, `Engines/XML/engine1.xml`, `Engines/XML/engine2.xml`, `Engines/XML/engine3.xml`, `Engines/XML/engine4.xml`, `Models/Wings/bathtub.3ds`, `Models/Wings/cascade.ac`, `Models/Wings/cowling.ac`, `Models/Wings/pylon1.3ds`, `Models/Wings/pylon2.3ds`, `Models/Wings/pylon3.3ds`, `Models/Wings/pylon4.3ds`, `Models/Wings/wings.ac`, `Models/a380.ac`, `Models/htp.3ds`, `XML/A380.xml`, `XML/Lights/GreenLight.xml`, `XML/Lights/RedLight.xml`, `XML/Lights/beacon.xml`, `XML/Lights/flash.xml`, `XML/Lights/position.xml`, `XML/Wings/bathtub.xml`, `XML/Wings/cascade.xml`, `XML/Wings/cowling14.xml`, `XML/Wings/cowlingl.xml`, `XML/Wings/cowlingr.xml`, `XML/Wings/pylon1.xml`, `XML/Wings/pylon2.xml`, `XML/Wings/pylon3.xml`, `XML/Wings/pylon4.xml`, `XML/Wings/wings.xml` y `XML/htp.xml` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Ampere K. (Ampere.K), Innis Cunningham (fuselaje, 2008), Fahim Dalvi y Scott Hamilton (A380-set.xml: «Ampere.K, I.Cunningham, F.Dalvi, S.Hamilton, et al») y Gijs de Rooy (ala, 2010), Curtis Olson (revisión inicial, 2005) y d-laser (posiciones de puertas, 2015).
- Procedencia aguas arriba: el A380 de FGData (FlightGear.org, 2005-2013); no es el A380-omega, que tiene aportes CC-BY-NC-3.0 y no se usa.
- Licencia: GPL-2.0-or-later, «GPL» sin versión, con el texto de la GPLv2 en COPYING: por su § 9, la versión 2 o cualquier posterior; evidencia: `A380-set.xml`, línea 409: «The A380 Aircraft is released under GPL as part of the FlightGear.org project.».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-23: Cerradas con vidrio las seis ventanas de la cabina de mando, que en la fuente son agujeros de la piel (A380.xml tiene su cristal, windshield.3ds, comentado, y solo trae cuatro de los seis).
- 2026-12-23: Quitadas 5 piezas excluidas por la receta (87 triángulos): wing-light-right, ohpanel, ohpanel.001, logo-light-left, wing-light-left.
- 2026-12-23: Quitadas 4 piezas de efectos (sombras, halos, conos de luz, discos difuminados, zonas de clic o ayudas) (64 triángulos): shadow (4 piezas).
- 2026-12-23: Quitada 1 pieza dentro del fuselaje, que no se ve desde fuera (24 triángulos): centreconsole.
- 2026-12-23: Quitada 1 pieza repetida (2 triángulos): door1B.
- 2026-12-23: Quitado 1 triángulo degenerado (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-23: Quitados 130 triángulos repetidos de las piezas que quedan.
- 2026-12-23: Escalado todo el modelo ×0,9959 (forma, partes y luces por igual) para que mida los 72,72 m de largo del tipo: la fuente mide 73,02 m.
- 2026-12-23: La luz de navegación izquierda, 0,38 m por delante de la punta del ala, se lleva a la punta, con un desplazamiento de (-0,13; -0,30; 0,00) m.
- 2026-12-23: La luz de navegación derecha, 0,38 m por delante de la punta del ala, se lleva a la punta, con un desplazamiento de (0,13; -0,30; 0,00) m.
- 2026-12-23: Quitada la luz de navegación izquierda leída en position.xml (blanca), que vuelve como la luz de posición trasera de esa punta.
- 2026-12-23: Quitada la luz de navegación derecha leída en position.xml (blanca), que vuelve como la luz de posición trasera de esa punta.
- 2026-12-23: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-23: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 19 puertas de la cabina.
- 2026-12-23: 63 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-23: El nombre de la aerolínea se pinta en otro sitio del que mide la app: entre las ventanillas de los dos pisos en vez de sobre las del superior.
- 2026-12-23: Añadida una luz nav-tail: la luz de posición trasera (blanca) de la punta del ala izquierda: NavLight1.L de wings.xml (position.xml, x 26,368, y −39,810, z 2,819 m).
- 2026-12-23: Añadida una luz nav-tail: la luz de posición trasera (blanca) de la punta del ala derecha: NavLight1.R de wings.xml (position.xml, x 26,368, y 39,810, z 2,819 m).
- 2026-12-23: Añadida una luz landing-left: la luz izquierda de aterrizaje en el borde de ataque de la raíz del ala (sitio estimado): la fuente no trae ninguna.
- 2026-12-23: Añadida una luz landing-right: la luz derecha de aterrizaje en el borde de ataque de la raíz del ala (sitio estimado): la fuente no trae ninguna.
- 2026-12-23: Añadida una luz taxi: la de rodaje de la pata de morro: Nose.Light de A380.xml (light-cone-rembrandt.xml, x 11,903, y 0,003, z 1,862 m, con el interruptor de taxi-lights), que solo existe con Rembrandt y el recorrido no lee.
- 2026-12-23: 14 luces colocadas.
- 2026-12-23: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-23: Oclusión ambiental horneada en cada vértice (rayos de 3,00 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-23: Nivel l1 simplificado a 16 346 triángulos en una sola primitiva, sin 2 piezas pequeñas (12 triángulos), con un error de 6,0 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-23: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits.
- 2026-12-23: Sin nivel l2: las piezas curadas tienen 20 127 triángulos, apenas por encima de los 20 000 del l1, y un l2 no mostraría nada que el l1 no tenga.

## Curado y niveles

- Piezas: 347 en las fuentes, 336 en el modelo.
- Triángulos de las piezas en las fuentes: 20 435.
- `l1.5b4144a491f7.glb` (l1): 16 346 triángulos, 18 193 vértices, 407 792 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
