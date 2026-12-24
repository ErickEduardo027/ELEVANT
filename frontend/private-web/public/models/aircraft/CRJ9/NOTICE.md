# CRJ9: aviso de origen, licencia y cambios

Modelo 3D del CRJ9 (Bombardier CRJ900) para los mapas del OCC de ELEVANT (AVIAM). Es una obra derivada de la fuente que se lista abajo, modelos de FlightGear, y se distribuye con la licencia GPL-2.0-or-later (la versión 2 de la Licencia Pública General de GNU o, a su elección, cualquier versión posterior), la que su fuente permite: el texto completo está en `LICENSE`.

## Fuentes

### 1. `model`: FGMEMBERS/CRJ700-family

- Repositorio: [FGMEMBERS/CRJ700-family](https://github.com/FGMEMBERS/CRJ700-family), en el commit `4862db2fe6e4ebab817ccf387c63f847bcf49c5a`.
- Archivos: `CRJ700-main.xml`, `CRJ900-set.xml`, `Docs/Authors.html`, `LICENSE`, `Models/CRJ700-engine.ac`, `Models/CRJ700-engine.xml`, `Models/CRJ700-main.xml`, `Models/CRJ700-maingear.ac`, `Models/CRJ700-maingear.xml`, `Models/CRJ700-nosegear.ac`, `Models/CRJ700-nosegear.xml`, `Models/CRJ900.ac`, `Models/CRJ900.xml`, `Models/Lights/beacon.xml`, `Models/Lights/greennav.xml`, `Models/Lights/landing-nose.xml`, `Models/Lights/landing-wing-inside.xml`, `Models/Lights/landing-wing.xml`, `Models/Lights/rednav.xml`, `Models/Lights/strobe.xml`, `Models/Lights/taxi.xml` y `README.md` (sus URL fijadas y su SHA-256 están en `SOURCE.md`).
- Autoría: Ryan Miller: modelo 3D y FDM (README.md, CRJ900-set.xml) y Zbyszek, SP-LEC, 07-BUT, Roland Hader (Quix0r), Robert Maheu y Thomas Ito-haigh: libreas y modelos (README.md).
- Procedencia aguas arriba: CRJ700-family de Ryan Miller; el autor la reetiquetó después como CC-BY en otro repositorio, que no se usa: esta es la copia GPL anterior (decisión del dueño del 16 de diciembre de 2026).
- Licencia: GPL-2.0-or-later; evidencia: `LICENSE`, línea 1: «All models, textures, markup and scripts licensed under the GNU General Public License, version 2 or above.».

## Cambios

Los hizo ELEVANT (AVIAM) con los scripts de `frontend/private-web/scripts/models/`. Cada cambio lleva su fecha, como piden la GPL-2.0 (sección 2 a) y la GPL-3.0 (sección 5 a).

- 2026-12-19: Quitadas 7 piezas excluidas por la receta (1416 triángulos): RAT, RATBlades (2 piezas), StairHandles, Stairs (3 piezas).
- 2026-12-19: Quitada 1 pieza dentro del fuselaje, que no se ve desde fuera (78 triángulos): NGUpperActuator.
- 2026-12-19: Quitados 98 triángulos degenerados (sin área o con dos esquinas en el mismo punto) de las piezas que quedan.
- 2026-12-19: Escalado todo el modelo ×0,9952 (forma, partes y luces por igual) para que mida los 36,20 m de largo del tipo: la fuente mide 36,37 m.
- 2026-12-19: El ala del modelo es la del CRJ700 (23,9 m de envergadura con los winglets), más corta que la del CRJ900. Envergadura de 23,80 a 24,85 m: lo que queda a más de 3,20 m del eje se estira ×1,0606 hacia fuera, con sus partes y luces.
- 2026-12-19: Quitada la luz de aterrizaje «inside» del lado izquierdo, que CRJ900.xml pone 7,6 m por delante del ala, donde no hay nada.
- 2026-12-19: Quitada la luz de aterrizaje «inside» del lado derecho, que CRJ900.xml pone 7,6 m por delante del ala, donde no hay nada.
- 2026-12-19: Convertido al contrato v2 de los modelos (modelContract.js): cada pieza con su clase de superficie (pintura, vidrio, oscuro, metal, tren, neumático, lente, giro) y su zona, por nombre o por posición frente al fuselaje.
- 2026-12-19: Medido una vez el marco de la librea (fuselaje, deriva, nombre y góndolas) y guardado en asset.extras.occ con 7 puertas de la cabina.
- 2026-12-19: 32 partes móviles con su cadena de giros y traslaciones en t.
- 2026-12-19: 12 luces colocadas.
- 2026-12-19: Normales recalculadas por grupos de suavizado (con el ángulo de pliegue de cada pieza) sobre la geometría completa.
- 2026-12-19: Oclusión ambiental horneada en cada vértice (rayos de 1,35 m, sin suelo) y guardada en el atributo _DETAIL con la pieza, la superficie y la zona de cada vértice.
- 2026-12-19: Nivel l1 simplificado a 18 844 triángulos en una sola primitiva, sin 7 piezas pequeñas (200 triángulos), con un error de 4,5 cm como mucho; su oclusión es la del vértice más cercano de la misma pieza en el nivel mayor.
- 2026-12-19: Guardado como GLB (glTF 2.0) con KHR_mesh_quantization: posiciones de 14 bits y normales de 8 bits; l2 en 1 primitiva.

## Curado y niveles

- Piezas: 139 en las fuentes, 131 en el modelo.
- Triángulos de las piezas en las fuentes: 35 591.
- `l2.4fb7c33a99bf.glb` (l2): 33 999 triángulos, 31 684 vértices, 720 920 bytes.
- `l1.40a0e70dae74.glb` (l1): 18 844 triángulos, 17 523 vértices, 403 412 bytes.

## Lo que dibuja la app

- La librea (colores, nombre y logotipo de la aerolínea) es un shader de la app sobre el material «occ»; el modelo no trae texturas.
- Las puertas de la cabina salen de la tabla de la app (cabinLayouts.js), con las estaciones de los documentos públicos de planificación de aeropuertos o estimadas.

## Marcas

Los nombres de fabricantes y de tipos de avión solo identifican el tipo representado. El modelo no lleva librea, logotipos ni marcas de ninguna aerolínea ni fabricante.
