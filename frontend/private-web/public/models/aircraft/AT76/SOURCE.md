# AT76: cómo reconstruir este modelo

La forma preferida de modificar esta obra son los modelos originales de sus repositorios, más los scripts que los procesan. Todos son públicos.

## Fuentes fijadas

### 1. `model`: FGMEMBERS/ATR72 en `8ad22e6490293b90660bc442cfd110860d18d61a`

- [`ATR72-500-set.xml`](https://github.com/FGMEMBERS/ATR72/blob/8ad22e6490293b90660bc442cfd110860d18d61a/ATR72-500-set.xml): 1088 bytes, SHA-256 `18e117fb813e1338afb13c0385c29abbf78cf456523025b6522574e3a9a9038f`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ATR72/8ad22e6490293b90660bc442cfd110860d18d61a/ATR72-500-set.xml
- [`ATR72-common.xml`](https://github.com/FGMEMBERS/ATR72/blob/8ad22e6490293b90660bc442cfd110860d18d61a/ATR72-common.xml): 28 371 bytes, SHA-256 `5cbb2d5d71670315cda1f73a34a3401b930f71dac48c397d83d90e845e32756f`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ATR72/8ad22e6490293b90660bc442cfd110860d18d61a/ATR72-common.xml
- [`Models/ATR72-500.ac`](https://github.com/FGMEMBERS/ATR72/blob/8ad22e6490293b90660bc442cfd110860d18d61a/Models/ATR72-500.ac): 2 214 310 bytes, SHA-256 `e077847bab61466f8b62db2049b3f04d99e777e573695c48ca1c388e6982a525`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ATR72/8ad22e6490293b90660bc442cfd110860d18d61a/Models/ATR72-500.ac
- [`Models/ATR72-500.xml`](https://github.com/FGMEMBERS/ATR72/blob/8ad22e6490293b90660bc442cfd110860d18d61a/Models/ATR72-500.xml): 36 196 bytes, SHA-256 `a5f1e69a9a1220ef927a6a4ba2c98e11ce0c7f6bda5db9e8deae652e8dc3215a`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ATR72/8ad22e6490293b90660bc442cfd110860d18d61a/Models/ATR72-500.xml
- [`Models/Lighting/beacon.xml`](https://github.com/FGMEMBERS/ATR72/blob/8ad22e6490293b90660bc442cfd110860d18d61a/Models/Lighting/beacon.xml): 358 bytes, SHA-256 `c242a640f4176889e7ddd9a7e8affdda2f61b186bd24d4ef2a9e68b5d69af16f`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ATR72/8ad22e6490293b90660bc442cfd110860d18d61a/Models/Lighting/beacon.xml
- [`Models/Lighting/greennav.xml`](https://github.com/FGMEMBERS/ATR72/blob/8ad22e6490293b90660bc442cfd110860d18d61a/Models/Lighting/greennav.xml): 360 bytes, SHA-256 `63ec093cd98e19b1cdfc83c0875cbc16918f27ac3af297825c7fa95a0a32d5a5`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ATR72/8ad22e6490293b90660bc442cfd110860d18d61a/Models/Lighting/greennav.xml
- [`Models/Lighting/rednav.xml`](https://github.com/FGMEMBERS/ATR72/blob/8ad22e6490293b90660bc442cfd110860d18d61a/Models/Lighting/rednav.xml): 358 bytes, SHA-256 `ba894502ce32a45d2f1dc8c5a1a183bd8843ce6993149b632dc4ccdb223f4194`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ATR72/8ad22e6490293b90660bc442cfd110860d18d61a/Models/Lighting/rednav.xml
- [`Models/Lighting/rembrandt.xml`](https://github.com/FGMEMBERS/ATR72/blob/8ad22e6490293b90660bc442cfd110860d18d61a/Models/Lighting/rembrandt.xml): 2952 bytes, SHA-256 `b75150464feb4fa5e8d49ab1c78fccbb05553b02814d1e1d407a8bfedd584d72`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ATR72/8ad22e6490293b90660bc442cfd110860d18d61a/Models/Lighting/rembrandt.xml
- [`Models/Lighting/strobe.xml`](https://github.com/FGMEMBERS/ATR72/blob/8ad22e6490293b90660bc442cfd110860d18d61a/Models/Lighting/strobe.xml): 358 bytes, SHA-256 `a3d062744abd62da5b6e9ee0d02c5030b51d46f291dd04555353a9acbc9694b7`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ATR72/8ad22e6490293b90660bc442cfd110860d18d61a/Models/Lighting/strobe.xml
- [`README`](https://github.com/FGMEMBERS/ATR72/blob/8ad22e6490293b90660bc442cfd110860d18d61a/README): 1177 bytes, SHA-256 `79418360dd0de08b988639d42761cf16ff4e8efe286db93bec76cca075e4ae5a`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ATR72/8ad22e6490293b90660bc442cfd110860d18d61a/README

## Scripts

- `frontend/private-web/scripts/models/build-aircraft-models.mjs`, con `lib/` y `licences/` (en `frontend/private-web/scripts/models/` del repositorio de ELEVANT), y `src/features/maps/aircraft/modelContract.js`, el contrato que cada archivo cumple.

## Pasos

1. Descarga cada archivo de la lista anterior desde su URL de descarga a `<fuentes>/<dueño>__<repositorio>/<commit>/<ruta>`.
2. Desde `frontend/private-web`, instala las dependencias con `npm ci`.
3. Ejecuta `node scripts/models/build-aircraft-models.mjs <fuentes> --only AT76`.

El script comprueba el SHA-256 de cada archivo antes de usarlo y escribe `l1.35c5f56f1968.glb`, `l2.ad04dd345504.glb`, `entry.json`, `LICENSE`, `NOTICE.md` y este archivo en `public/models/aircraft/AT76/`. El resultado es determinista: con las mismas fuentes y las mismas versiones de las dependencias (`package-lock.json`) salen los mismos bytes.
