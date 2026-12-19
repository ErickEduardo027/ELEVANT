# E195: cómo reconstruir este modelo

La forma preferida de modificar esta obra son los modelos originales de sus repositorios, más los scripts que los procesan. Todos son públicos.

## Fuentes fijadas

### 1. `model`: Ysurac/FlightAirMap-3dmodels en `0906d9ba1bdd906ce45807e45ed706c09912db19`

- [`README.md`](https://github.com/Ysurac/FlightAirMap-3dmodels/blob/0906d9ba1bdd906ce45807e45ed706c09912db19/README.md): 491 bytes, SHA-256 `bf12cd622a565fa2717474091476ff2e4100970d2581bb481ada0c6dc8facabb`.
  Descarga: https://raw.githubusercontent.com/Ysurac/FlightAirMap-3dmodels/0906d9ba1bdd906ce45807e45ed706c09912db19/README.md
- [`e190/License.txt`](https://github.com/Ysurac/FlightAirMap-3dmodels/blob/0906d9ba1bdd906ce45807e45ed706c09912db19/e190/License.txt): 18 332 bytes, SHA-256 `da0eca0fb517ac939d167924c9d4b3f8750a6b7191932ef2cb145acfa624ac7e`.
  Descarga: https://raw.githubusercontent.com/Ysurac/FlightAirMap-3dmodels/0906d9ba1bdd906ce45807e45ed706c09912db19/e190/License.txt
- [`e190/glTF2/E190.glb`](https://github.com/Ysurac/FlightAirMap-3dmodels/blob/0906d9ba1bdd906ce45807e45ed706c09912db19/e190/glTF2/E190.glb): 3 493 372 bytes, SHA-256 `1f44507cf61b869170545c89f8f9e536566ccebea289ca75e1419f148713407f`.
  Descarga: https://raw.githubusercontent.com/Ysurac/FlightAirMap-3dmodels/0906d9ba1bdd906ce45807e45ed706c09912db19/e190/glTF2/E190.glb

## Scripts

- `frontend/private-web/scripts/models/build-aircraft-models.mjs`, con `lib/` y `licences/` (en `frontend/private-web/scripts/models/` del repositorio de ELEVANT), y `src/features/maps/aircraft/modelContract.js`, el contrato que cada archivo cumple.

## Pasos

1. Descarga cada archivo de la lista anterior desde su URL de descarga a `<fuentes>/<dueño>__<repositorio>/<commit>/<ruta>`.
2. Desde `frontend/private-web`, instala las dependencias con `npm ci`.
3. Ejecuta `node scripts/models/build-aircraft-models.mjs <fuentes> --only E195`.

El script comprueba el SHA-256 de cada archivo antes de usarlo y escribe `l1.1c7d816ecbfd.glb`, `l2.51522d1544bb.glb`, `entry.json`, `LICENSE`, `NOTICE.md` y este archivo en `public/models/aircraft/E195/`. El resultado es determinista: con las mismas fuentes y las mismas versiones de las dependencias (`package-lock.json`) salen los mismos bytes.
