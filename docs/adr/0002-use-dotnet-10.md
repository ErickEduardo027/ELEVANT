# ADR-0002: Usar .NET 10

## Estado

Accepted — 2026-07-18.

## Contexto

El entorno dispone de un SDK estable .NET 10 y el proyecto comienza sin una dependencia obligatoria que fuerce `net9.0`. .NET 10 es una versión LTS, mientras que bajar a .NET 9 reduciría el horizonte de soporte y obligaría a una actualización más temprana. La compatibilidad debe evaluarse con restauración, compilación y pruebas reales, no por cautela genérica.

## Decisión

Apuntar los proyectos productivos y de prueba a `net10.0`. Fijar la línea base del SDK mediante `global.json`, permitir roll-forward a revisiones estables compatibles y bloquear paquetes con administración central y archivos lock junto a cada proyecto de `backend` y `database/DevelopmentDB`.

Solo se reconsiderará `net9.0` si una dependencia indispensable presenta un fallo reproducible sin alternativa compatible con .NET 10 y el costo de sustituirla supera temporalmente el de bajar el target.

## Consecuencias

- Se utiliza el soporte LTS y las APIs actuales de la plataforma.
- Todo paquete se verifica específicamente con .NET 10 durante restore, build y tests.
- Los entornos de CI, desarrollo y contenedores deben ofrecer SDK/runtime 10.
- Una biblioteca que solo anuncie targets anteriores puede funcionar por compatibilidad, pero se valida en lugar de asumirse.
- Actualizaciones de feature band o paquetes requieren regenerar locks y revisión explícita.

## Alternativas consideradas

- .NET 9: rechazado sin un bloqueo reproducible, por su menor horizonte de soporte.
- Multi-target `net9.0;net10.0`: añade matriz y complejidad sin consumidor que la necesite.
- No fijar SDK: aumenta variaciones entre equipos y CI.

## Actualización (11 de diciembre de 2026). .NET 10.0.16 y versiones de los paquetes transitivos

Rama `chore/dotnet-10-0-16`, aprobada por Erick el 11 de diciembre de 2026. Sin desplegar: el VPS sigue con las imágenes anteriores hasta que se actualicen la API y la herramienta de base.

**Por qué.** Microsoft publicó la 10.0.16 el 8 de diciembre de 2026, con 23 vulnerabilidades corregidas. Tres son avisos de denegación de servicio sobre paquetes que ELEVANT tenía en sus locks:

- CVE-2026-128145, gravedad alta: procesar un JSON preparado puede agotar la CPU, sin necesidad de iniciar sesión. Afecta al runtime hasta la 10.0.15 y al paquete `Microsoft.Bcl.Cryptography`.
- CVE-2026-133289, gravedad alta: normalizar un texto preparado en ASP.NET Core Identity puede agotar la CPU, sin necesidad de iniciar sesión. ELEVANT ya rechazaba un correo de más de 256 caracteres antes de normalizarlo, el mismo límite que pone la corrección.
- CVE-2026-136581, gravedad media: passkeys de ASP.NET Core Identity. ELEVANT no usa passkeys, pero sí los paquetes afectados.

Las imágenes de la API y de la herramienta de base fijaban el runtime 10.0.11, así que tampoco llevaban las correcciones de la 10.0.12 a la 10.0.15. Dos tocan código que la API usa:

- CVE-2026-88092, gravedad crítica, corregida en la 10.0.13: Kestrel, el servidor HTTP de la API, podía leer el resto del cuerpo de una petición HTTP/1 interrumpida como otra petición.
- CVE-2026-111497, corregida en la 10.0.14: escritura fuera de límites al descomprimir Brotli. La API descomprime las respuestas de los proveedores de tráfico aéreo y de meteorología.

Las correcciones valen desde que se desplieguen las imágenes nuevas, no desde la fusión.

**Qué cambia.**

- *Imágenes.* [`backend/Dockerfile`](../../backend/Dockerfile) y [`Dockerfile.database-release`](../../database/DevelopmentDB/Dockerfile.database-release) usan `aspnet:10.0.16` y `sdk:10.0.405`. Siguen fijadas por el digest del manifiesto `linux/amd64`, y la etiqueta dice ahora la versión exacta.
- *Paquetes.* Los de .NET 10 y la herramienta `dotnet-ef` pasan a la 10.0.16. Con ellos, EF trae `Microsoft.Data.SqlClient` 6.1.8 (antes 6.1.1), que añade unos 60 MB de bibliotecas nativas de MSAL a cada imagen. ELEVANT no las usa.
- *Transitivos.* `CentralPackageTransitivePinningEnabled` hace que un paquete que solo llega a través de otro use también la versión de `Directory.Packages.props`. Sin eso, `Microsoft.Bcl.Cryptography` se quedaba en la versión vulnerable que pide `Microsoft.IdentityModel.Tokens`. Como efecto, Persistence y DatabaseTool resuelven `Microsoft.IdentityModel.*` 8.19.2, la versión que la API ya usaba, en lugar de 7.7.1.
- *Programa de migraciones.* `dotnet ef migrations bundle` restaura su proyecto fuera del repositorio y no lee `Directory.Packages.props`. Por eso `Elevant.Persistence` referencia `Microsoft.Bcl.Cryptography` directamente: así `/app/efbundle` también lleva la 10.0.16.
- *Sin cambios.* `global.json` fija el SDK mínimo para desarrollar, no el runtime que se despliega.

**Cómo se repite en la próxima corrección.**

1. Subir las versiones en `Directory.Packages.props` y `dotnet-tools.json`.
2. Cambiar la etiqueta y el digest `linux/amd64` del SDK y de ASP.NET en los dos Dockerfiles. `docker buildx imagetools inspect mcr.microsoft.com/dotnet/aspnet:<versión>` lista los digests por plataforma.
3. Regenerar los locks con `dotnet restore backend/Elevant.sln --force-evaluate` y revisar su diff.
4. Comprobar que `dotnet list backend/Elevant.sln package --vulnerable --include-transitive` no encuentra ninguno. Ese comando no ve el programa de migraciones: un paquete transitivo corregido necesita también una referencia directa en `Elevant.Persistence`.

**Límite.** El CI no rechaza un paquete con avisos publicados: la restauración solo escribe una advertencia en el log (de `NU1901` a `NU1904`, según la gravedad), y nada vigila las imágenes base. Queda en [riesgos y controles pendientes](../../Vault/10-seguridad/riesgos-y-controles-pendientes.md).
