# B77W: cómo reconstruir este modelo

La forma preferida de modificar esta obra son los modelos originales de sus repositorios, más los scripts que los procesan. Todos son públicos.

## Fuentes fijadas

### 1. `model`: franck-vmd/Boeing-777-Flightgear en `cfa61378d1210a33e0520d4459d0baf1cf1511f5`

- [`777-VMD/777-300ER-v2-set.xml`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/777-300ER-v2-set.xml): 18 264 bytes, SHA-256 `eea6bf149213405ef5bade3090254f293f7c9ea6a905623fec6777c9fdb7f4a7`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/777-300ER-v2-set.xml
- [`777-VMD/777-v2-set-common.xml`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/777-v2-set-common.xml): 90 616 bytes, SHA-256 `f751c31c56bb7270ca4e2ade9f843ab9ac3ed7290dec05708ab49298637ed611`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/777-v2-set-common.xml
- [`777-VMD/AUTHORS`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/AUTHORS): 806 bytes, SHA-256 `25acc682a5fdaf9acfb7b54347504efc0afc32d56ea3916470cf4598c95a6489`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/AUTHORS
- [`777-VMD/Models/777-300ER-v2.xml`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/Models/777-300ER-v2.xml): 336 037 bytes, SHA-256 `b7c3d2d958d8e5495863545946111b2688f9dc4f4a13221b0374ce1a45aaad5b`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/Models/777-300ER-v2.xml
- [`777-VMD/Models/Lights/light-300.xml`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/Models/Lights/light-300.xml): 12 736 bytes, SHA-256 `3451352f5ec89cee028d60a97dc4f23e2dd43d136d1002d4a0081dd676ddf97c`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/Models/Lights/light-300.xml
- [`777-VMD/Models/Liveries-300ER/777-300.ac`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/Models/Liveries-300ER/777-300.ac): 28 942 680 bytes, SHA-256 `ecbb6b77f1467e4d926f0c1d1e2a75da0e4f5b6cee882fe70e10c87d7e2e60cf`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/777-VMD/Models/Liveries-300ER/777-300.ac
- [`LICENSE`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/LICENSE): 18 092 bytes, SHA-256 `8177f97513213526df2cf6184d8ff986c675afb514d4e68a404010521b880643`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/LICENSE
- [`README.md`](https://github.com/franck-vmd/Boeing-777-Flightgear/blob/cfa61378d1210a33e0520d4459d0baf1cf1511f5/README.md): 4833 bytes, SHA-256 `7de28742cd7e9e73f533ff308a688804ab0f9c7341c2e182611a3a28b59bbcc8`.
  Descarga: https://raw.githubusercontent.com/franck-vmd/Boeing-777-Flightgear/cfa61378d1210a33e0520d4459d0baf1cf1511f5/README.md

## Scripts

- `frontend/private-web/scripts/models/build-aircraft-models.mjs`, con `lib/` y `licences/` (en `frontend/private-web/scripts/models/` del repositorio de ELEVANT), y `src/features/maps/aircraft/modelContract.js`, el contrato que cada archivo cumple.

## Pasos

1. Descarga cada archivo de la lista anterior desde su URL de descarga a `<fuentes>/<dueño>__<repositorio>/<commit>/<ruta>`.
2. Desde `frontend/private-web`, instala las dependencias con `npm ci`.
3. Ejecuta `node scripts/models/build-aircraft-models.mjs <fuentes> --only B77W`.

El script comprueba el SHA-256 de cada archivo antes de usarlo y escribe `l1.4b2fc437ba88.glb`, `l2.26973458866b.glb`, `entry.json`, `LICENSE`, `NOTICE.md` y este archivo en `public/models/aircraft/B77W/`. El resultado es determinista: con las mismas fuentes y las mismas versiones de las dependencias (`package-lock.json`) salen los mismos bytes.
