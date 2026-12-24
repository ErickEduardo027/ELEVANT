# B772: cómo reconstruir este modelo

La forma preferida de modificar esta obra son los modelos originales de sus repositorios, más los scripts que los procesan. Todos son públicos.

## Fuentes fijadas

### 1. `model`: franck-vmd/Boeing-777-Flightgear en `cfa61378d1210a33e0520d4459d0baf1cf1511f5`

- [`777-VMD/777-200-v2-set.xml`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/777-200-v2-set.xml): 18 563 bytes, SHA-256 `91b42f535346574ea24e6efd315848851c490800af529a42c3b03ad6543c0e67`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/777-200-v2-set.xml
- [`777-VMD/777-v2-set-common.xml`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/777-v2-set-common.xml): 90 616 bytes, SHA-256 `f751c31c56bb7270ca4e2ade9f843ab9ac3ed7290dec05708ab49298637ed611`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/777-v2-set-common.xml
- [`777-VMD/AUTHORS`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/AUTHORS): 806 bytes, SHA-256 `25acc682a5fdaf9acfb7b54347504efc0afc32d56ea3916470cf4598c95a6489`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/AUTHORS
- [`777-VMD/Models/777-200-v2.xml`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/Models/777-200-v2.xml): 315 843 bytes, SHA-256 `c7ae89cc011ea3c35476b294bc59570df308fa4d62a819c74196d79004581684`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/Models/777-200-v2.xml
- [`777-VMD/Models/Lights/light-200.xml`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/Models/Lights/light-200.xml): 12 730 bytes, SHA-256 `13c6f62f3fb590a85feacc1d5de9505c09ad2ddb77aa3dbd7fade4ec7425acf9`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/Models/Lights/light-200.xml
- [`777-VMD/Models/Liveries-200/777-200.ac`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/Models/Liveries-200/777-200.ac): 27 424 494 bytes, SHA-256 `21367948c494271fa69eb74e70285ba54b5294375c61e09070d5143532f0f3d4`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/Models/Liveries-200/777-200.ac
- [`LICENSE`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/LICENSE): 18 092 bytes, SHA-256 `8177f97513213526df2cf6184d8ff986c675afb514d4e68a404010521b880643`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/LICENSE
- [`README.md`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/README.md): 4833 bytes, SHA-256 `7de28742cd7e9e73f533ff308a688804ab0f9c7341c2e182611a3a28b59bbcc8`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/README.md

## Scripts

- `frontend/private-web/scripts/models/build-aircraft-models.mjs`, con `lib/` y `licences/` (en `frontend/private-web/scripts/models/` del repositorio de ELEVANT), y `src/features/maps/aircraft/modelContract.js`, el contrato que cada archivo cumple.

## Pasos

1. Descarga cada archivo de la lista anterior desde su URL de descarga a `<fuentes>/<dueño>__<repositorio>/<commit>/<ruta>`.
2. Desde `frontend/private-web`, instala las dependencias con `npm ci`.
3. Ejecuta `node scripts/models/build-aircraft-models.mjs <fuentes> --only B772`.

El script comprueba el SHA-256 de cada archivo antes de usarlo y escribe `l1.3748866e8e55.glb`, `l2.a434cfd5b402.glb`, `entry.json`, `LICENSE`, `NOTICE.md` y este archivo en `public/models/aircraft/B772/`. El resultado es determinista: con las mismas fuentes y las mismas versiones de las dependencias (`package-lock.json`) salen los mismos bytes.
