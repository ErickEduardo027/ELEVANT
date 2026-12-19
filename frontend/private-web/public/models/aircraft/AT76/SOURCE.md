# AT76: cómo reconstruir este modelo

La forma preferida de modificar esta obra son los modelos originales de sus repositorios, más los scripts que los procesan. Todos son públicos.

## Fuentes fijadas

### 1. `model`: Ysurac/FlightAirMap-3dmodels en `0906d9ba1bdd906ce45807e45ed706c09912db19`

- [`README.md`](https://github.com/Ysurac/FlightAirMap-3dmodels/blob/0906d9ba1bdd906ce45807e45ed706c09912db19/README.md): 491 bytes, SHA-256 `bf12cd622a565fa2717474091476ff2e4100970d2581bb481ada0c6dc8facabb`.
  Descarga: https://raw.githubusercontent.com/Ysurac/FlightAirMap-3dmodels/0906d9ba1bdd906ce45807e45ed706c09912db19/README.md
- [`atr72/LICENCE.txt`](https://github.com/Ysurac/FlightAirMap-3dmodels/blob/0906d9ba1bdd906ce45807e45ed706c09912db19/atr72/LICENCE.txt): 55 340 bytes, SHA-256 `46d1316cfd45dd703ecfaf5be8f998c29fc94185719d76b7fd439389cdcbd34f`.
  Descarga: https://raw.githubusercontent.com/Ysurac/FlightAirMap-3dmodels/0906d9ba1bdd906ce45807e45ed706c09912db19/atr72/LICENCE.txt
- [`atr72/glTF2/AT75.glb`](https://github.com/Ysurac/FlightAirMap-3dmodels/blob/0906d9ba1bdd906ce45807e45ed706c09912db19/atr72/glTF2/AT75.glb): 2 157 632 bytes, SHA-256 `52ec4c85143390e11b00a6c690c4b93189c646800e04d1fd2e3ac1f14f4e347a`.
  Descarga: https://raw.githubusercontent.com/Ysurac/FlightAirMap-3dmodels/0906d9ba1bdd906ce45807e45ed706c09912db19/atr72/glTF2/AT75.glb

## Scripts

- `frontend/private-web/scripts/models/build-aircraft-models.mjs`, con `lib/` y `licences/` (en `frontend/private-web/scripts/models/` del repositorio de ELEVANT), y `src/features/maps/aircraft/modelContract.js`, el contrato que cada archivo cumple.

## Pasos

1. Descarga cada archivo de la lista anterior desde su URL de descarga a `<fuentes>/<dueño>__<repositorio>/<commit>/<ruta>`.
2. Desde `frontend/private-web`, instala las dependencias con `npm ci`.
3. Ejecuta `node scripts/models/build-aircraft-models.mjs <fuentes> --only AT76`.

El script comprueba el SHA-256 de cada archivo antes de usarlo y escribe `l1.5f6e347bc970.glb`, `l2.0c2106a82aff.glb`, `entry.json`, `LICENSE`, `NOTICE.md` y este archivo en `public/models/aircraft/AT76/`. El resultado es determinista: con las mismas fuentes y las mismas versiones de las dependencias (`package-lock.json`) salen los mismos bytes.
