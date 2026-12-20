# B739: cómo reconstruir este modelo

La forma preferida de modificar esta obra son los modelos originales de sus repositorios, más los scripts que los procesan. Todos son públicos.

## Fuentes fijadas

### 1. `model`: mbr1376/fr24-3d-models en `3d0a50dfddf14cff653dd4ac6c6c11e3aa58b7de`

- [`LICENSE`](https://github.com/mbr1376/fr24-3d-models/blob/3d0a50dfddf14cff653dd4ac6c6c11e3aa58b7de/LICENSE): 18 046 bytes, SHA-256 `db296f2f7f35bca3a174efb0eb392b3b17bd94b341851429a3dff411b1c2fc73`.
  Descarga: https://raw.githubusercontent.com/mbr1376/fr24-3d-models/3d0a50dfddf14cff653dd4ac6c6c11e3aa58b7de/LICENSE
- [`README.md`](https://github.com/mbr1376/fr24-3d-models/blob/3d0a50dfddf14cff653dd4ac6c6c11e3aa58b7de/README.md): 5662 bytes, SHA-256 `3409caa2b5420887f4c980c4c164d603e806f5c61116410fe3332dfb385962b0`.
  Descarga: https://raw.githubusercontent.com/mbr1376/fr24-3d-models/3d0a50dfddf14cff653dd4ac6c6c11e3aa58b7de/README.md
- [`models/gltf_v2/airplane/b738.glb`](https://github.com/mbr1376/fr24-3d-models/blob/3d0a50dfddf14cff653dd4ac6c6c11e3aa58b7de/models/gltf_v2/airplane/b738.glb): 2 983 168 bytes, SHA-256 `edfcebe78f609d87198ca07b5d1146d783520ac211d92b07c5d29acc232d5de8`.
  Descarga: https://raw.githubusercontent.com/mbr1376/fr24-3d-models/3d0a50dfddf14cff653dd4ac6c6c11e3aa58b7de/models/gltf_v2/airplane/b738.glb

## Scripts

- `frontend/private-web/scripts/models/build-aircraft-models.mjs`, con `lib/` y `licences/` (en `frontend/private-web/scripts/models/` del repositorio de ELEVANT), y `src/features/maps/aircraft/modelContract.js`, el contrato que cada archivo cumple.

## Pasos

1. Descarga cada archivo de la lista anterior desde su URL de descarga a `<fuentes>/<dueño>__<repositorio>/<commit>/<ruta>`.
2. Desde `frontend/private-web`, instala las dependencias con `npm ci`.
3. Ejecuta `node scripts/models/build-aircraft-models.mjs <fuentes> --only B739`.

El script comprueba el SHA-256 de cada archivo antes de usarlo y escribe `l1.e9dce22073bb.glb`, `entry.json`, `LICENSE`, `NOTICE.md` y este archivo en `public/models/aircraft/B739/`. El resultado es determinista: con las mismas fuentes y las mismas versiones de las dependencias (`package-lock.json`) salen los mismos bytes.
