# A333: cómo reconstruir este modelo

La forma preferida de modificar esta obra son los modelos originales de sus repositorios, más los scripts que los procesan. Todos son públicos.

## Fuentes fijadas

### 1. `model`: Ysurac/FlightAirMap-3dmodels en `0906d9ba1bdd906ce45807e45ed706c09912db19`

- [`README.md`](https://github.com/Ysurac/FlightAirMap-3dmodels/blob/0906d9ba1bdd906ce45807e45ed706c09912db19/README.md): 491 bytes, SHA-256 `bf12cd622a565fa2717474091476ff2e4100970d2581bb481ada0c6dc8facabb`.
  Descarga: https://raw.githubusercontent.com/Ysurac/FlightAirMap-3dmodels/0906d9ba1bdd906ce45807e45ed706c09912db19/README.md
- [`a333/COPYING`](https://github.com/Ysurac/FlightAirMap-3dmodels/blob/0906d9ba1bdd906ce45807e45ed706c09912db19/a333/COPYING): 18 007 bytes, SHA-256 `dcc100d4161cc0b7177545ab6e47216f84857cda3843847c792a25289852dcaa`.
  Descarga: https://raw.githubusercontent.com/Ysurac/FlightAirMap-3dmodels/0906d9ba1bdd906ce45807e45ed706c09912db19/a333/COPYING
- [`a333/glTF2/A333.glb`](https://github.com/Ysurac/FlightAirMap-3dmodels/blob/0906d9ba1bdd906ce45807e45ed706c09912db19/a333/glTF2/A333.glb): 3 142 252 bytes, SHA-256 `2b5a0083fc1bee1b9932ec1b1fb034d5288efbef31aa604c901c66490b84e7f8`.
  Descarga: https://raw.githubusercontent.com/Ysurac/FlightAirMap-3dmodels/0906d9ba1bdd906ce45807e45ed706c09912db19/a333/glTF2/A333.glb

## Scripts

- `frontend/private-web/scripts/models/build-aircraft-models.mjs`, con `lib/` y `licences/` (en `frontend/private-web/scripts/models/` del repositorio de ELEVANT), y `src/features/maps/aircraft/modelContract.js`, el contrato que cada archivo cumple.

## Pasos

1. Descarga cada archivo de la lista anterior desde su URL de descarga a `<fuentes>/<dueño>__<repositorio>/<commit>/<ruta>`.
2. Desde `frontend/private-web`, instala las dependencias con `npm ci`.
3. Ejecuta `node scripts/models/build-aircraft-models.mjs <fuentes> --only A333`.

El script comprueba el SHA-256 de cada archivo antes de usarlo y escribe `l1.e8d186683398.glb`, `entry.json`, `LICENSE`, `NOTICE.md` y este archivo en `public/models/aircraft/A333/`. El resultado es determinista: con las mismas fuentes y las mismas versiones de las dependencias (`package-lock.json`) salen los mismos bytes.
