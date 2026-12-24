# B38M: cómo reconstruir este modelo

La forma preferida de modificar esta obra son los modelos originales de sus repositorios, más los scripts que los procesan. Todos son públicos.

## Fuentes fijadas

### 1. `model`: naviat-dev/737-family en `8c2614073878c63eced268d80c4db7647a17a3d8`

- [`737-8-set.xml`](https://github.com/naviat-dev/737-family/blob/8c2614073878c63eced268d80c4db7647a17a3d8/737-8-set.xml): 11 145 bytes, SHA-256 `18044a74a8eb330a47a87488513cb7ea7995bb60ccc2a6d115895b1c183bdad9`.
  Descarga: https://raw.githubusercontent.com/naviat-dev/737-family/8c2614073878c63eced268d80c4db7647a17a3d8/737-8-set.xml
- [`737-MAX-common.xml`](https://github.com/naviat-dev/737-family/blob/8c2614073878c63eced268d80c4db7647a17a3d8/737-MAX-common.xml): 51 966 bytes, SHA-256 `aa3d9ae50d99d53f82bee51c24160e75e2e8a13166cc755704a7be562a0d2359`.
  Descarga: https://raw.githubusercontent.com/naviat-dev/737-family/8c2614073878c63eced268d80c4db7647a17a3d8/737-MAX-common.xml
- [`LICENSE`](https://github.com/naviat-dev/737-family/blob/8c2614073878c63eced268d80c4db7647a17a3d8/LICENSE): 18 092 bytes, SHA-256 `8177f97513213526df2cf6184d8ff986c675afb514d4e68a404010521b880643`.
  Descarga: https://raw.githubusercontent.com/naviat-dev/737-family/8c2614073878c63eced268d80c4db7647a17a3d8/LICENSE
- [`Models/737-8.ac`](https://github.com/naviat-dev/737-family/blob/8c2614073878c63eced268d80c4db7647a17a3d8/Models/737-8.ac): 7 616 813 bytes, SHA-256 `4b3ea8f7e39faff3449b42f69ed547f830a7bc2dba6ed2513f77c8613d8ef172`.
  Descarga: https://raw.githubusercontent.com/naviat-dev/737-family/8c2614073878c63eced268d80c4db7647a17a3d8/Models/737-8.ac
- [`Models/737-8.xml`](https://github.com/naviat-dev/737-family/blob/8c2614073878c63eced268d80c4db7647a17a3d8/Models/737-8.xml): 14 250 bytes, SHA-256 `2b671b7f99c48f999005d4cc149e1876c1a40f078ef6f16b5689728daec9d64d`.
  Descarga: https://raw.githubusercontent.com/naviat-dev/737-family/8c2614073878c63eced268d80c4db7647a17a3d8/Models/737-8.xml
- [`Models/737-common.xml`](https://github.com/naviat-dev/737-family/blob/8c2614073878c63eced268d80c4db7647a17a3d8/Models/737-common.xml): 51 423 bytes, SHA-256 `b8a034a941c51bec7b06ba6462ebb34d81da6bd959e22775bb825c73466c8d5d`.
  Descarga: https://raw.githubusercontent.com/naviat-dev/737-family/8c2614073878c63eced268d80c4db7647a17a3d8/Models/737-common.xml
- [`README.md`](https://github.com/naviat-dev/737-family/blob/8c2614073878c63eced268d80c4db7647a17a3d8/README.md): 1419 bytes, SHA-256 `5b98d0d8ae618ec699f7586020fdd830ceab2053ac2755d58a3a1019ba348d4d`.
  Descarga: https://raw.githubusercontent.com/naviat-dev/737-family/8c2614073878c63eced268d80c4db7647a17a3d8/README.md

## Scripts

- `frontend/private-web/scripts/models/build-aircraft-models.mjs`, con `lib/` y `licences/` (en `frontend/private-web/scripts/models/` del repositorio de ELEVANT), y `src/features/maps/aircraft/modelContract.js`, el contrato que cada archivo cumple.

## Pasos

1. Descarga cada archivo de la lista anterior desde su URL de descarga a `<fuentes>/<dueño>__<repositorio>/<commit>/<ruta>`.
2. Desde `frontend/private-web`, instala las dependencias con `npm ci`.
3. Ejecuta `node scripts/models/build-aircraft-models.mjs <fuentes> --only B38M`.

El script comprueba el SHA-256 de cada archivo antes de usarlo y escribe `l1.ac0284c7e853.glb`, `l2.b921de2cf9de.glb`, `entry.json`, `LICENSE`, `NOTICE.md` y este archivo en `public/models/aircraft/B38M/`. El resultado es determinista: con las mismas fuentes y las mismas versiones de las dependencias (`package-lock.json`) salen los mismos bytes.
