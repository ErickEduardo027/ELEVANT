# B744: aviso de origen, licencia y cambios

Modelo 3D del B744 (Boeing 747-400) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: Gijsrooy/747-400

- Repositorio: [Gijsrooy/747-400](https://github.com/Gijsrooy/747-400), en el commit `fce72d24adb6dd47075cc9dfa40f8bed6ea00e0e`.
- Archivos: `747-400-set.xml`, `COPYING`, `Models/747-400.ac`, `Models/747-400.xml`, `Models/GE_CF6-80C2B1F.ac`, `Models/GE_CF6-80C2B1F.xml`, `Models/Lights/beacon.xml`, `Models/Lights/light-green.xml`, `Models/Lights/light-logo.xml`, `Models/Lights/light-red.xml`, `Models/Lights/strobe.xml` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Gijs de Rooy: desarrollador principal y modelo 3D (747-400-set.xml) y Josh Davidson (Octal450), Jonathan Redpath (legoboyvdlp), Ivan Ngeow, Alexander Barrett y Ron Jensen: sistemas, FDM y otros aportes (747-400-set.xml).
- Procedencia aguas arriba: el repositorio del autor; el espejo FGMEMBERS/747-400 (887ff47) tiene la misma geometría.
- Licencia: GPL-2.0-only; evidencia: `COPYING`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-23: Cerradas con vidrio las seis ventanas de la cabina de mando, que en la fuente son agujeros de la piel.
- 2026-12-23: Quitadas 6 piezas del interior (cabina de mando, cabina de pasajeros, asientos o paneles) (129 triángulos): cockpitdoor, lav1door1, lav1door1.003, lav1door2, lav2door1, lav2door2.
- 2026-12-23: Quitados 26 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-23: Quitados 2 triángulos repetidos de las piezas que quedan.
- 2026-12-23: Escalado todo el modelo ×0,9960 (forma, partes y luces por igual) para que mida los 70,66 m de largo del tipo: la fuente mide 70,94 m.
- 2026-12-23: La baliza superior, que 747-400.xml deja 0,3 m sobre la piel, se lleva a ella, con un desplazamiento de (0,00; 0,00; -0,30) m.
- 2026-12-23: La baliza inferior, que 747-400.xml deja 0,5 m bajo la piel, se lleva a ella, con un desplazamiento de (0,00; 0,00; 0,42) m.
- 2026-12-23: Quitada la copia de la luz de navegación LightNavStbd que la fuente pone en cada estroboscópica y cada baliza (Lights/strobe.xml y Lights/beacon.xml).
- 2026-12-23: Quitada la copia de la luz de navegación LightNavStbd que la fuente pone en cada estroboscópica y cada baliza (Lights/strobe.xml y Lights/beacon.xml).
- 2026-12-23: Quitada la copia de la luz de navegación LightNavStbd que la fuente pone en cada estroboscópica y cada baliza (Lights/strobe.xml y Lights/beacon.xml).
- 2026-12-23: Quitada la copia de la luz de navegación LightNavStbd que la fuente pone en cada estroboscópica y cada baliza (Lights/strobe.xml y Lights/beacon.xml).
- 2026-12-23: Quitada la copia de la luz de navegación LightNavStbd que la fuente pone en cada estroboscópica y cada baliza (Lights/strobe.xml y Lights/beacon.xml).
- 2026-12-23: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-23: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 15 puertas de la cabina.
- 2026-12-23: 47 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-23: Los polígonos cóncavos de la fuente (la piel que rodea cada ventanilla) se parten en triángulos sin tapar sus huecos, como los dibuja FlightGear.
- 2026-12-23: Sin oclusión precalculada en vstab y rudder: con tan pocos vértices, los del pie, dentro del fuselaje, oscurecían la pieza entera.
- 2026-12-23: La pose de reposo es la del avión estacionado: el amortiguador de morro comprimido 0,47 m, con todas las ruedas en el suelo.
- 2026-12-23: Añadida una luz logo-left: luz izquierda del logotipo en su sitio de 747-400.xml, hacia la deriva: Lights/light-logo.xml, el mismo a los dos lados sin girar, la apuntaba hacia fuera.
- 2026-12-23: Añadida una luz landing-left: luz de aterrizaje LandingLight.Outbd.Left de 747-400.xml (Lights/light-cone.xml).
- 2026-12-23: Añadida una luz landing-right: luz de aterrizaje LandingLight.Outbd.Right de 747-400.xml (Lights/light-cone.xml).
- 2026-12-23: Añadida una luz landing-left: luz de aterrizaje LandingLight.Inbd.Left de 747-400.xml (Lights/light-cone.xml).
- 2026-12-23: Añadida una luz landing-right: luz de aterrizaje LandingLight.Inbd.Right de 747-400.xml (Lights/light-cone.xml).
- 2026-12-23: Añadida una luz taxi: las dos luces de rodaje LandingLight.Taxi de 747-400.xml, a 0,22 m del eje, como una.
- 2026-12-23: Añadida una luz turnoff-left: luz de viraje LandingLight.Turnoff.Left de 747-400.xml.
- 2026-12-23: Añadida una luz turnoff-right: luz de viraje LandingLight.Turnoff.Right de 747-400.xml.
- 2026-12-23: 16 luces colocadas.
- 2026-12-23: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-23: Oclusión ambiental horneada en cada vértice (rayos de 3,00 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-23: Nivel l1 simplificado a 19 993 triángulos en una sola primitiva, sin 1 pieza pequeña (4 triángulos), con un error de 4,1 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-23: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 212 en las fuentes, 206 en el modelo.
- Triángulos de las piezas en las fuentes: 24 247.
- `l2.3dc62f40e025.glb` (l2): 24 090 triángulos, 19 866 vértices, 478 356 bytes.
- `l1.0b424c90d89c.glb` (l1): 19 993 triángulos, 17 014 vértices, 408 164 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
