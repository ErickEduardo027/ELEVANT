# B77W: aviso de origen, licencia y cambios

Modelo 3D del B77W (Boeing 777-300ER) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: franck-vmd/Boeing-777-Flightgear

- Repositorio: [franck-vmd/Boeing-777-Flightgear](https://github.com/franck-vmd/Boeing-777-Flightgear), en el commit `cfa61378d1210a33e0520d4459d0baf1cf1511f5`.
- Archivos: `777-VMD/777-300ER-v2-set.xml`, `777-VMD/777-v2-set-common.xml`, `777-VMD/AUTHORS`, `777-VMD/Models/777-300ER-v2.xml`, `777-VMD/Models/Lights/light-300.xml`, `777-VMD/Models/Liveries-300ER/777-300.ac`, `LICENSE` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Franck VMD: modelos 3D, mapeado UV, XML, Nasal, efectos y flexión del ala (777-VMD/AUTHORS) y Syd Adams (modelos 3D), Karla (modelo 3D), Wojciech Kaczmarski (modelos 3D), Leszek Tejwan (modelado 3D), Justin Smithies, Joshua Davidson, Jonathan Redpath, Thorsten Brehm y Anders Gidenstam: el 777 anterior (777-VMD/AUTHORS).
- Procedencia aguas arriba: el 777 de FGAddon (Syd Adams y otros), rehecho por Franck VMD; la copia de FGMEMBERS no trae archivo de licencia, esta sí (GPL-2.0).
- Licencia: GPL-2.0-only; evidencia: `LICENSE`, línea 1: «GNU GENERAL PUBLIC LICENSE Version 2, June 1991».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-19: Quitadas 62 piezas excluidas por la receta (163474 triángulos): Beacon01, Beacon02, clapetDD1, clapetDD2, clapetDD3, clapetDD4, clapetDD5, clapetDD6, clapetDD7, clapetGG1, clapetGG2, clapetGG3 y 50 piezas más.
- 2026-12-19: Quitadas 6 piezas de efectos (sombras, halos, conos de luz, discos difuminados, zonas de clic o ayudas) (60 triángulos): CTRLND.flareL, CTRLND.flareR, LHLND.flare, RHLND.flare, Taxi.flareL, Taxi.flareR.
- 2026-12-19: Quitada 1 pieza del interior (cabina de mando, cabina de pasajeros, asientos o paneles) (9660 triángulos): galleycart.
- 2026-12-19: Quitadas 41 piezas dentro del fuselaje, que no se ven desde fuera (13972 triángulos): bar, bouteilleN, bouteilleT, cafetiere1 (2 piezas), coca, entry1lP, porte automatique L1, porte automatique L1b, entry1lC, entry1rP, porte automatique R1, porte automatique R1b y 28 piezas más.
- 2026-12-19: Quitadas 7 piezas repetidas (452 triángulos): HeliRat.001, Lbrakea, LInlets.001, Lslath, Rbrakea, RInlets.001, Rslath.
- 2026-12-19: Quitada 1 pieza de menos de 4 cm (12 triángulos): Cube.002.
- 2026-12-19: Quitados 59 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-19: Quitados 456 triángulos repetidos de las piezas que quedan.
- 2026-12-19: Escalado todo el modelo ×0,9880 (forma, partes y luces por igual) para que mida los 73,86 m de largo del tipo: la fuente mide 74,75 m.
- 2026-12-19: Quitada la luz de aterrizaje que el submodelo LandingLights (el que trae las luces de Lights/light-*.xml) dejaba en el origen del modelo, donde no hay ninguna.
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 13 puertas de la cabina.
- 2026-12-19: 56 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-19: 12 piezas que FlightGear deja quietas (con el tren recogido colgarían bajo sus compuertas) se mueven con la parte de otra para plegarse con el tren: Llbrace con Llockbrace, Llbrace.001 con Llockbrace.001, Llbrace1 con Llockbrace, Llbrace1.001 con Llockbrace.001, Llockbrace1 con Llockbrace, Llockbrace1.001 con Llockbrace.001, Rlbrace con Rlockbrace, Rlbrace.001 con Rlockbrace.001, Rlbrace1 con Rlockbrace, Rlbrace1.001 con Rlockbrace.001, Rlockbrace1 con Rlockbrace, Rlockbrace1.001 con Rlockbrace.001.
- 2026-12-19: Los polígonos cóncavos de la fuente (la piel que rodea cada ventanilla) se parten en triángulos sin tapar sus huecos, como los dibuja FlightGear.
- 2026-12-19: La pose de reposo es la del avión estacionado: los amortiguadores del tren principal comprimidos 0,15 m, con todas las ruedas en el suelo.
- 2026-12-19: Fijada una animación de la fuente: el bogie izquierdo (LHaxle) se recoge nivelado: FlightGear lo inclina 18° para recogerlo (gear/gear[1]/position-norm por debajo de 0,95) y lo vuelve a nivelar con una expresión de la compresión de los amortiguadores que la tubería no evalúa.
- 2026-12-19: Fijada una animación de la fuente: el bogie derecho (RHaxle) se recoge nivelado: FlightGear lo inclina 18° para recogerlo (gear/gear[2]/position-norm por debajo de 0,95) y lo vuelve a nivelar con una expresión de la compresión de los amortiguadores que la tubería no evalúa.
- 2026-12-19: Añadida una luz beacon-top: en su lente (redlight), sobre el lomo.
- 2026-12-19: Añadida una luz logo-left: la luz izquierda del logotipo sobre el estabilizador: Lights/light-*.xml pone su foco 4 m en el aire.
- 2026-12-19: Añadida una luz landing-left: la luz izquierda de aterrizaje en la raíz del ala: su foco está 5,6 m por delante, en el aire.
- 2026-12-19: Añadida una luz wing-left: la luz izquierda de inspección del ala en su lente (WingsLight): su foco está 0,4 m bajo el ala.
- 2026-12-19: Añadida una luz logo-right: la luz derecha del logotipo sobre el estabilizador: Lights/light-*.xml pone su foco 4 m en el aire.
- 2026-12-19: Añadida una luz landing-right: la luz derecha de aterrizaje en la raíz del ala: su foco está 5,6 m por delante, en el aire.
- 2026-12-19: Añadida una luz wing-right: la luz derecha de inspección del ala en su lente (WingsLight): su foco está 0,4 m bajo el ala.
- 2026-12-19: 18 luces colocadas.
- 2026-12-19: Simplificado con meshoptimizer de 229 192 triángulos a 128 468 triángulos para el nivel l2, parte por parte y sin mover el borde entre partes, con un error de 6,6 cm como mucho.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 3,00 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Nivel l1 simplificado a 16 317 triángulos en una sola primitiva, sin 16 piezas pequeñas (645 triángulos), con un error de 33,9 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 2 primitivas.

## Curado y niveles

- Piezas: 509 en las fuentes, 391 en el modelo.
- Triángulos de las piezas en las fuentes: 417 337.
- `l2.3377806e2f80.glb` (l2): 128 468 triángulos, 127 035 vértices, 2 824 420 bytes.
- `l1.d5756b67fca0.glb` (l1): 16 317 triángulos, 18 163 vértices, 408 928 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
