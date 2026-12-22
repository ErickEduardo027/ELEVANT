# EC35: cómo reconstruir este modelo

La forma preferida de modificar esta obra son los modelos originales de sus repositorios, más los scripts que los procesan. Todos son públicos.

## Fuentes fijadas

### 1. `model`: FGMEMBERS/ec135 en `6c649b38108170cf91bc2ed14c20606a0640fa42`

- [`LICENSE`](https://github.com/FGMEMBERS/ec135/blob/6c649b38108170cf91bc2ed14c20606a0640fa42/LICENSE): 18 387 bytes, SHA-256 `ab3fe34d3c62e3348015a4dd0128b09a5da2024d1467a478311003373c18a3f0`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ec135/6c649b38108170cf91bc2ed14c20606a0640fa42/LICENSE
- [`Models/RembrandtLights.xml`](https://github.com/FGMEMBERS/ec135/blob/6c649b38108170cf91bc2ed14c20606a0640fa42/Models/RembrandtLights.xml): 8562 bytes, SHA-256 `76c51861f2ca23c841ad6f55e110cc07e4c6277541c1a7d0384c5fe08f292691`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ec135/6c649b38108170cf91bc2ed14c20606a0640fa42/Models/RembrandtLights.xml
- [`Models/ec135.ac`](https://github.com/FGMEMBERS/ec135/blob/6c649b38108170cf91bc2ed14c20606a0640fa42/Models/ec135.ac): 4 355 927 bytes, SHA-256 `ad60ed85c9a9c782de7190fc9349c49b973534f266ed7c653812cb1b38e20651`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ec135/6c649b38108170cf91bc2ed14c20606a0640fa42/Models/ec135.ac
- [`Models/ec135.xml`](https://github.com/FGMEMBERS/ec135/blob/6c649b38108170cf91bc2ed14c20606a0640fa42/Models/ec135.xml): 37 868 bytes, SHA-256 `313283e21b732ebcff6ee1b984ea98eebdfaaae62a323fff2ec84793971cb35a`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ec135/6c649b38108170cf91bc2ed14c20606a0640fa42/Models/ec135.xml
- [`Models/rotors/mainrotor.ac`](https://github.com/FGMEMBERS/ec135/blob/6c649b38108170cf91bc2ed14c20606a0640fa42/Models/rotors/mainrotor.ac): 496 293 bytes, SHA-256 `119e5e51545b949946519a2f1db27a992cddace2213e07ec883109da4f99f8e4`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ec135/6c649b38108170cf91bc2ed14c20606a0640fa42/Models/rotors/mainrotor.ac
- [`Models/rotors/rotoranimation.xml`](https://github.com/FGMEMBERS/ec135/blob/6c649b38108170cf91bc2ed14c20606a0640fa42/Models/rotors/rotoranimation.xml): 23 701 bytes, SHA-256 `8b2a9a925833592565f6604e3799dd9c5f4d90207674cbc7b6ea37ad0d09d698`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ec135/6c649b38108170cf91bc2ed14c20606a0640fa42/Models/rotors/rotoranimation.xml
- [`README.txt`](https://github.com/FGMEMBERS/ec135/blob/6c649b38108170cf91bc2ed14c20606a0640fa42/README.txt): 6571 bytes, SHA-256 `b490cb24575580b4a960be9967e58d5f3eb311fa4e0fa191f335e2b8b8bbb586`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ec135/6c649b38108170cf91bc2ed14c20606a0640fa42/README.txt
- [`ec135p2-set.xml`](https://github.com/FGMEMBERS/ec135/blob/6c649b38108170cf91bc2ed14c20606a0640fa42/ec135p2-set.xml): 31 795 bytes, SHA-256 `73c7f7487cf22d581061deda8dd726014b8714f658747cfca1277b88efdd49fe`.
  Descarga: https://raw.githubusercontent.com/FGMEMBERS/ec135/6c649b38108170cf91bc2ed14c20606a0640fa42/ec135p2-set.xml

## Scripts

- `frontend/private-web/scripts/models/build-aircraft-models.mjs`, con `lib/` y `licences/` (en `frontend/private-web/scripts/models/` del repositorio de ELEVANT), y `src/features/maps/aircraft/modelContract.js`, el contrato que cada archivo cumple.

## Pasos

1. Descarga cada archivo de la lista anterior desde su URL de descarga a `<fuentes>/<dueño>__<repositorio>/<commit>/<ruta>`.
2. Desde `frontend/private-web`, instala las dependencias con `npm ci`.
3. Ejecuta `node scripts/models/build-aircraft-models.mjs <fuentes> --only EC35`.

El script comprueba el SHA-256 de cada archivo antes de usarlo y escribe `l1.d306d2b51ae4.glb`, `l2.798cd3b3d7d6.glb`, `entry.json`, `LICENSE`, `NOTICE.md` y este archivo en `public/models/aircraft/EC35/`. El resultado es determinista: con las mismas fuentes y las mismas versiones de las dependencias (`package-lock.json`) salen los mismos bytes.
