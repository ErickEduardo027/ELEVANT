# EC35: aviso de origen, licencia y cambios

Modelo 3D del EC35 (Airbus Helicopters H135 (EC135)) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-only (la versión 2 de la Licencia Pública General de GNU, solo esa versión), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: FGMEMBERS/ec135

- Repositorio: [FGMEMBERS/ec135](https://github.com/FGMEMBERS/ec135), en el commit `6c649b38108170cf91bc2ed14c20606a0640fa42`.
- Archivos: `LICENSE`, `Models/RembrandtLights.xml`, `Models/ec135.ac`, `Models/ec135.xml`, `Models/rotors/mainrotor.ac`, `Models/rotors/rotoranimation.xml`, `README.txt` y `ec135p2-set.xml` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Heiko Schulz: autor principal y del modelo 3D, Maik Justus: FDM, Melchior Franz: Nasal, Oliver Thurau: partículas, sanni: animación del piloto, f-sig: instrumentos y Sebastian Dietrich: GTX330.
- Procedencia aguas arriba: el EC135 de Heiko Schulz (README.txt:19).
- Licencia: GPL-2.0-only; evidencia: `README.txt`, línea 3: «This Model of an Eurocopter EC135 is made for FlightGear and stands under the terms of GPLv2.».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-23: Quitadas 3 piezas excluidas por la receta (6 triángulos): Plane.001X0, Plane.001X1, Plane.003X.
- 2026-12-23: Quitadas 27 piezas de efectos (sombras, halos, conos de luz, discos difuminados, zonas de clic o ayudas) (432 triángulos): backlight.flare, backlight.glare, frontlight.flare, frontlight.flare.002, frontlight.glare, frontlight.glare.002, rotor_disc_T, blurred1a_0, blurred1a_1, blurred1b, blurred1c, blurred1d y 15 piezas más.
- 2026-12-23: Quitadas 4 piezas dentro del fuselaje, que no se ven desde fuera (216 triángulos): backdoorhandle.L (2 piezas), backdoorhandle.R (2 piezas).
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 85 del modelo) (414 triángulos): BigRadom.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 120 del modelo) (408 triángulos): DoubleCargoHook.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 112 del modelo; la animación select n.º 111 del modelo) (176 triángulos): EmergFloats.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 109 del modelo) (212 triángulos): Loudspeaker.
- 2026-12-23: Quitadas 3 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 103 del modelo) (274 triángulos): SLLight_Cover.R, SLLight.R (2 piezas).
- 2026-12-23: Quitadas 4 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 113 del modelo) (3456 triángulos): highskid (4 piezas).
- 2026-12-23: Quitadas 2 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 111 del modelo) (3296 triángulos): longskid_floats (2 piezas).
- 2026-12-23: Quitadas 3 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 105 del modelo) (3384 triángulos): midskid (3 piezas).
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 117 del modelo) (388 triángulos): multifunctioncarrier.
- 2026-12-23: Quitadas 2 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 101 del modelo) (654 triángulos): nonIBF (2 piezas).
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 88 del modelo) (118 triángulos): nose.
- 2026-12-23: Quitadas 2 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 123 del modelo) (297 triángulos): reardoor_win.L, rearwin.L.
- 2026-12-23: Quitadas 2 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 122 del modelo) (297 triángulos): reardoor_win.R, rearwin.R.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 118 del modelo) (260 triángulos): roundstep.
- 2026-12-23: Quitadas 2 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 99 del modelo) (706 triángulos): sandfilter (2 piezas).
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 86 del modelo) (170 triángulos): smallradom.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 114 del modelo) (458 triángulos): snowboard_highskid.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 119 del modelo) (458 triángulos): snowboard_lowskid.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 106 del modelo) (458 triángulos): snowboard_midskid.
- 2026-12-23: Quitadas 3 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 102 del modelo) (3024 triángulos): winch, winchfix, winchhook.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 94 del modelo) (577 triángulos): windscreen.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 97 del modelo) (25 triángulos): wirecutter_down.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 115 del modelo) (40 triángulos): wirecutter_highskid.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 107 del modelo) (40 triángulos): wirecutter_midskid.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 98 del modelo) (40 triángulos): wirecutter_skid.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 96 del modelo) (35 triángulos): wirecutter_up.
- 2026-12-23: Quitadas 3 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 92 del modelo) (566 triángulos): FLIR (3 piezas).
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 110 del modelo) (92 triángulos): Hellas.
- 2026-12-23: Quitadas 2 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 135 del modelo; la animación select n.º 89 del modelo) (16 triángulos): frontlight.flare.001, frontlight.glare.001.
- 2026-12-23: Quitadas 2 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 143 del modelo; la animación select n.º 103 del modelo) (16 triángulos): frontlight.flare.003, frontlight.glare.003.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 89 del modelo) (190 triángulos): frontlight2.
- 2026-12-23: Quitada 1 pieza oculta en FlightGear con los valores que fija la receta (la animación select n.º 95 del modelo) (130 triángulos): mirror.
- 2026-12-23: Quitadas 3 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 90 del modelo) (122 triángulos): searchlight_fronthold (3 piezas).
- 2026-12-23: Quitadas 3 piezas ocultas en FlightGear con los valores que fija la receta (la animación select n.º 91 del modelo) (118 triángulos): searchlight_lefthold (3 piezas).
- 2026-12-23: Quitados 2 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-23: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-23: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 0 puertas de la cabina.
- 2026-12-23: 3 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-23: El nombre de la aerolínea se pinta en otro sitio del que mide la app: sobre la cabina, más pequeño, entre la toma de aire y la rejilla del carenado, en vez de llegar al parabrisas.
- 2026-12-23: Estirado a lo largo ×1,043, con los rotores enteros (cada uno se mueve con su eje): de la cola a la punta delantera del rotor la fuente mide 11,88 m, un 2,3 % menos que el H135, con el rotor a menos del 1 % y un 13 % más de alto en la deriva: escalarlo entero lo haría más alto todavía.
- 2026-12-23: 7 luces colocadas.
- 2026-12-23: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-23: Oclusión ambiental horneada en cada vértice (rayos de 0,80 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-23: Nivel l1 simplificado a 19 995 triángulos en una sola primitiva, con un error de 0,5 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-23: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 167 en las fuentes, 77 en el modelo.
- Triángulos de las piezas en las fuentes: 48 644.
- `l2.a15179a3ceb2.glb` (l2): 27 073 triángulos, 22 217 vértices, 520 508 bytes.
- `l1.2e9cbd22a2f6.glb` (l1): 19 995 triángulos, 17 054 vértices, 395 432 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
