# A319: aviso de origen, licencia y cambios

Modelo 3D del A319 (Airbus A319) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

Es un **modelo sustituto**: el A320 de legoboyvdlp acortado a las medidas del A319 (tapones de fuselaje sobre la célula del A320 con las estaciones de los fuselajes reales de FGMEMBERS/A320-family (referencia de datos, no geometría); las puertas y ventanillas las pinta la app).

## Fuentes

### 1. `model`: legoboyvdlp/A320-family

- Repositorio: [legoboyvdlp/A320-family](https://github.com/legoboyvdlp/A320-family), en el commit `098c98403c0ddd126681ecf3cb10c1761494153d`.
- Archivos: `A320-200-CFM-set.xml`, `A320-main.xml`, `Docs/THANKS.md`, `LICENSE`, `Models/A320-200-CFM.xml`, `Models/A320-common.xml`, `Models/Fuselage/a320.cfm.xml`, `Models/Fuselage/fuselage.xml`, `Models/Fuselage/res/A320-216.ac`, `Models/Fuselage/res/CFM56.ac`, `Models/Lights/beacon.xml`, `Models/Lights/greennav.xml`, `Models/Lights/landinglightL.xml`, `Models/Lights/landinglightR.xml`, `Models/Lights/left-strobe.xml`, `Models/Lights/rednav.xml`, `Models/Lights/right-strobe.xml`, `Models/Lights/tail-strobe.xml`, `Models/Lights/tailnav.xml`, `Models/Lights/taxilight.xml`, `Models/Lights/turnoffL.xml`, `Models/Lights/turnoffR.xml`, `Models/Lights/winglightL.xml`, `Models/Lights/winglightR.xml`, `Models/empty.ac` y `README.copyright.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Semir Gebran (CaptB): modelo 3D y texturas, Josh Davidson (Octal450), Jonathan Redpath (legoboyvdlp), merspieler, Matthew Maring y Thorsten Herrmann (TH-555): A320-family (A320-main.xml) y Immersive Design Group: el avión en que se basa (Docs/THANKS.md).
- Licencia: GPL-2.0-only; evidencia: `README.copyright.md`, línea 3: «This program is free software; you can redistribute it and/or modify it under the terms of version 2 of the GNU General Public License as published by the Free Software Foundation.».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-20: Quitadas 32 piezas excluidas por la receta (969 triángulos): DoorL1.Placards, DoorL4.Placards, DoorR1.Placards, DoorR4.Placards, Fuselage.Placards, MLGFittingL.Placards, MLGFittingR.Placards, NLGFitting.Placards, NLGFittingLower.Placards, Wings.Placards, EngineCFM56.Placards (2 piezas), FanSpinningCFM56L (2 piezas) y 18 piezas más.
- 2026-12-20: Quitadas 2 piezas dentro del fuselaje, que no se ven desde fuera (108 triángulos): CargoDoorActuators, ULD45.
- 2026-12-20: Quitadas 10 piezas de menos de 4 cm (140 triángulos): SpoilerActuatorRodL1, SpoilerActuatorRodL2, SpoilerActuatorRodL3, SpoilerActuatorRodL4, SpoilerActuatorRodL5, SpoilerActuatorRodR1, SpoilerActuatorRodR2, SpoilerActuatorRodR3, SpoilerActuatorRodR4, SpoilerActuatorRodR5.
- 2026-12-20: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 185 del modelo) (174 triángulos): Antenna1.
- 2026-12-20: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 186 del modelo) (176 triángulos): Antenna2.
- 2026-12-20: Quitadas 7 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 17 del modelo) (732 triángulos): FlapMechanismL, MLGLockstayActuatorL1 (2 piezas), MLGLockstayActuatorL2, MLGLockstayActuatorR1 (2 piezas), MLGLockstayActuatorR2.
- 2026-12-20: Quitadas 6 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 184 del modelo) (3782 triángulos): navglass, WingtipFence (5 piezas).
- 2026-12-20: Quitados 29 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-20: Quitados 255 triángulos repetidos de las piezas que quedan.
- 2026-12-20: Acortado el fuselaje 0,730 m en el tramo de 26,75 a 28,60 m desde la nariz (con Static-Elements en el tramo); fuera del fuselaje nada se estira: lo que está delante de 26,00 m se mueve entero con la nariz y lo demás se queda (tapón estimado con las estaciones de la referencia).
- 2026-12-20: Acortado el fuselaje 0,850 m en el tramo de 23,65 a 25,80 m desde la nariz (con Static-Elements en el tramo); fuera del fuselaje nada se estira: lo que está delante de 26,00 m se mueve entero con la nariz y lo demás se queda (tapón estimado con las estaciones de la referencia).
- 2026-12-20: Acortado el fuselaje 0,550 m en el tramo de 19,00 a 21,72 m desde la nariz (con Static-Elements en el tramo); fuera del fuselaje nada se estira: lo que está delante de 26,00 m se mueve entero con la nariz y lo demás se queda (tapón estimado con las estaciones de la referencia).
- 2026-12-20: Acortado el fuselaje 1,600 m en el tramo de 9,15 a 11,60 m desde la nariz (con Static-Elements en el tramo); fuera del fuselaje nada se estira: lo que está delante de 9,15 m se mueve entero con la nariz y lo demás se queda (tapón estimado con las estaciones de la referencia).
- 2026-12-20: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-20: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 10 puertas de la cabina.
- 2026-12-20: 61 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-20: 5 piezas que FlightGear mueve con locked-track (que las partes no siguen) se mueven con la parte de otra para plegarse con el tren: NLGDragStrutAssembly2 con NLGFitting, SideStayL1 con SideStayL2, MLGLockStayL2 con MLGFittingL, SideStayR1 con SideStayR2, MLGLockStayR2 con MLGFittingR.
- 2026-12-20: 16 luces colocadas.
- 2026-12-20: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-20: Oclusión ambiental horneada en cada vértice (rayos de 1,98 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-20: Nivel l1 simplificado a 14 692 triángulos en una sola primitiva, sin 6 piezas pequeñas (230 triángulos), con un error de 14,8 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-20: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 2 primitivas.

## Curado y niveles

- Piezas: 328 en las fuentes, 269 en el modelo.
- Triángulos de las piezas en las fuentes: 107 474.
- `l2.75cd71fbc390.glb` (l2): 101 109 triángulos, 120 582 vértices, 2 554 424 bytes.
- `l1.249e08fd53e5.glb` (l1): 14 692 triángulos, 18 668 vértices, 404 680 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
