# GLF5: cómo reconstruir este modelo

La forma preferida de modificar esta obra son los modelos originales de sus repositorios, más los scripts que los procesan. Todos son públicos.

## Fuentes fijadas

### 1. `model`: FGMEMBERS/GulfstreamG550 en `f9d89993ce6a8319a5573b14d840344765f86ce2`

- [`COPYING`](https://github.com/FGMEMBERS/GulfstreamG550/blob/f9d89993ce6a8319a5573b14d840344765f86ce2/COPYING): 18 007 bytes, SHA-256 `dcc100d4161cc0b7177545ab6e47216f84857cda3843847c792a25289852dcaa`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/GulfstreamG550/f9d89993ce6a8319a5573b14d840344765f86ce2/COPYING
- [`GulfstreamG550-set.xml`](https://github.com/FGMEMBERS/GulfstreamG550/blob/f9d89993ce6a8319a5573b14d840344765f86ce2/GulfstreamG550-set.xml): 13 949 bytes, SHA-256 `e0fa94968bb6e09864902d10ab0fbc9c5f8a545eced92d337d9a1c21e8ce0c2b`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/GulfstreamG550/f9d89993ce6a8319a5573b14d840344765f86ce2/GulfstreamG550-set.xml
- [`Models/GulfstreamG550.ac`](https://github.com/FGMEMBERS/GulfstreamG550/blob/f9d89993ce6a8319a5573b14d840344765f86ce2/Models/GulfstreamG550.ac): 1 969 329 bytes, SHA-256 `e02bccf2c961dbbd31fd7759d3cf5df2230dc85e194811f8857793394984625a`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/GulfstreamG550/f9d89993ce6a8319a5573b14d840344765f86ce2/Models/GulfstreamG550.ac
- [`Models/GulfstreamG550.xml`](https://github.com/FGMEMBERS/GulfstreamG550/blob/f9d89993ce6a8319a5573b14d840344765f86ce2/Models/GulfstreamG550.xml): 48 428 bytes, SHA-256 `b228f15b49acf6936036e0b9cb990e8a670e36f1a00f425f292243e271b1dad6`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/GulfstreamG550/f9d89993ce6a8319a5573b14d840344765f86ce2/Models/GulfstreamG550.xml
- [`Models/strobe.xml`](https://github.com/FGMEMBERS/GulfstreamG550/blob/f9d89993ce6a8319a5573b14d840344765f86ce2/Models/strobe.xml): 948 bytes, SHA-256 `4b422404527f3ee7904ac90169a3f7eaf1c7cf8b2d7489a105d36917b72ada0f`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/GulfstreamG550/f9d89993ce6a8319a5573b14d840344765f86ce2/Models/strobe.xml
- [`Models/strobeG.xml`](https://github.com/FGMEMBERS/GulfstreamG550/blob/f9d89993ce6a8319a5573b14d840344765f86ce2/Models/strobeG.xml): 953 bytes, SHA-256 `ad58081ac78ec3d928a11bc5849cbf0c892d8a32d724da180d775300a10aace9`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/GulfstreamG550/f9d89993ce6a8319a5573b14d840344765f86ce2/Models/strobeG.xml
- [`Models/strobeR.xml`](https://github.com/FGMEMBERS/GulfstreamG550/blob/f9d89993ce6a8319a5573b14d840344765f86ce2/Models/strobeR.xml): 953 bytes, SHA-256 `8ffaaea3c49a4cc70e5f7dd4767457d54b55d0614b9a902d63870c78ceeb2fcf`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/GulfstreamG550/f9d89993ce6a8319a5573b14d840344765f86ce2/Models/strobeR.xml
- [`README.md`](https://github.com/FGMEMBERS/GulfstreamG550/blob/f9d89993ce6a8319a5573b14d840344765f86ce2/README.md): 16 bytes, SHA-256 `864b2f6320211002e8af8e8f2c90e42df0757727bcc65235bd43ebd9dc528603`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/GulfstreamG550/f9d89993ce6a8319a5573b14d840344765f86ce2/README.md
- [`Readme_First.txt`](https://github.com/FGMEMBERS/GulfstreamG550/blob/f9d89993ce6a8319a5573b14d840344765f86ce2/Readme_First.txt): 2567 bytes, SHA-256 `5eb4fa8d44c6cdef637380d46307f6e246aa5eaacb13f3744b9830f65beee4b4`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/GulfstreamG550/f9d89993ce6a8319a5573b14d840344765f86ce2/Readme_First.txt

## Scripts

- `frontend/private-web/scripts/models/build-aircraft-models.mjs`, con `lib/` y `licences/` (en `frontend/private-web/scripts/models/` del repositorio de ELEVANT), y `src/features/maps/aircraft/modelContract.js`, el contrato que cada archivo cumple.

## Pasos

1. Descarga cada archivo de la lista anterior desde su URL de descarga a `<fuentes>/<dueño>__<repositorio>/<commit>/<ruta>`.
2. Desde `frontend/private-web`, instala las dependencias con `npm ci`.
3. Ejecuta `node scripts/models/build-aircraft-models.mjs <fuentes> --only GLF5`.

El script comprueba el SHA-256 de cada archivo antes de usarlo y escribe `l1.602f7c39c165.glb`, `entry.json`, `LICENSE`, `NOTICE.md` y este archivo en `public/models/aircraft/GLF5/`. El resultado es determinista: con las mismas fuentes y las mismas versiones de las dependencias (`package-lock.json`) salen los mismos bytes.
