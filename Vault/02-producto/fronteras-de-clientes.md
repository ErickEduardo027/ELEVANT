---
id: producto-fronteras-de-clientes
title: "Fronteras de los clientes"
type: architecture
area: product
status: verified
maturity: stable
evidence: repo-verified
owner: equipo-elevant
last_verified: "2026-09-12"
verified_commit: "0c392571a9a235ff5e75846d14b2a127b6c25c73"
sources:
  - AGENTS.md
  - frontend/private-web/README.md
  - frontend/public-web/README.md
  - frontend/mobile-agent/README.md
  - backend/README.md
  - docs/architecture/integration-boundaries.md
  - docs/api/openapi-contract.md
tags:
  - producto
  - clientes
  - fronteras
  - api
  - seguridad
---

# Fronteras de los clientes

ELEVANT tiene tres clientes, pero no tres backends ni tres bases. Cada interfaz optimiza un contexto de trabajo y se mantiene fuera de la autoridad de datos.

## Responsabilidad por cliente

| Cliente | Audiencia y contexto | Puede responsabilizarse de | No puede ser autoridad de |
| --- | --- | --- | --- |
| AVIAM Web interno | OCC, administración y departamentos en navegador | interacción interna, composición de vistas, estados de carga/error, solicitud de comandos autorizados | identidad, permisos, tenant, reglas, SQL o proveedor externo |
| Public Web | visitantes y usuarios de aerolínea/cliente | landing y portal con vistas tenant-scoped; solicitudes/respuestas solo cuando el API las autorice | elegir tenant, editar historia operativa/tarifas/auditoría o persistir seguridad en el navegador |
| Mobile Agent | agentes de rampa en tablet nativa | interacción de campo, caché, outbox, reintentos y captura local controlada | estado canónico, ampliar agent/station scope, credenciales de infraestructura o confirmar éxito solo localmente |

## La frontera común

```mermaid
sequenceDiagram
    actor U as Persona usuaria
    participant C as Cliente no confiable
    participant A as API versionada
    participant D as Dominio y persistencia
    U->>C: Inicia una acción
    C->>A: Request HTTPS con contrato público
    A->>A: Autentica, autoriza y aplica scope
    A->>D: Ejecuta caso de uso
    D-->>A: Estado canónico
    A-->>C: Respuesta o Problem Details
    C-->>U: Estado observable
```

La secuencia es el diseño requerido. Posterior al commit verificado de esta nota (código de `39a85a46`): la API ya autentica, autoriza y ejecuta así los casos de uso de las cuatro fases del ciclo; un 401 renueva la sesión y un 409 obliga a releer antes de un nuevo intento.

## Contratos y fuentes de verdad

1. Una necesidad comienza por resultado de usuario y reglas.
2. Un endpoint existente queda definido por OpenAPI, no por un tipo de pantalla.
3. El cliente generado adapta ese contrato para los tres consumidores.
4. El dominio aplica invariantes y la persistencia conserva historia.
5. REST confirma el estado canónico; el aviso SignalR `ChangedV1` solo indica que conviene refrescar.

Los modelos EF no salen por la API y los fixtures no entran como contratos de persistencia.

## Aislamiento requerido

- **Public Web:** organización obtenida desde membresía autenticada y estación validada; el navegador no selecciona el tenant confiable.
- **AVIAM Web:** rol y scope de estación se validan en servidor; un menú oculto no autoriza.
- **Mobile Agent:** cuenta, perfil, estación y dispositivo se derivan/validan en servidor; cada escritura offline necesita idempotencia.
- **Todos:** sin conexión directa a SQL Server, FlightAware ni almacenamiento de objetos.

## Estado real de integración

Posterior al commit verificado de esta nota: la tabla describe el código de
`39a85a46`.

| Capa | Estado demostrable |
| --- | --- |
| Private Web | OCC, Gestión Humana, Contratos, Finanzas y Superadministración contra la API; quedan adaptadores heredados del prototipo y el modo demo del tablero de Gestión Humana |
| Public Web | Sitio público con catálogo y solicitudes, y portal con sesión real, filtrado por el servidor |
| Mobile Agent | Consume la API con sesión, tableta vinculada y cola offline idempotente |
| API/OpenAPI | 400 operaciones de las cuatro fases del ciclo, con JWT y Problem Details con `code` |
| Persistencia | Modelo compartido con 61 migraciones al 11 de diciembre de 2026; una tabla sigue sin implicar un caso de uso entregado |

Esta tabla describe evidencia del repositorio, no certifica qué artefactos están ejecutándose en un host.

## Regla para cambios coordinados

Una capacidad que toca varios clientes se entrega de manera compatible: migración aditiva si aplica, API, snapshot OpenAPI/cliente generado y luego consumidores independientes. Ningún cliente debe depender de un endpoint aún no publicado ni de una estructura interna de EF.

## Fuentes

- [Guía raíz](../../AGENTS.md): límites obligatorios del monorepo.
- [Private Web](../../frontend/private-web/README.md), [Public Web](../../frontend/public-web/README.md) y [Mobile Agent](../../frontend/mobile-agent/README.md): fronteras propias y madurez actual.
- [Backend](../../backend/README.md): superficie HTTP real.
- [Fronteras de integración](../../docs/architecture/integration-boundaries.md) y [contrato OpenAPI](../../docs/api/openapi-contract.md): autoridad y compatibilidad.

Relacionados: [Actores y audiencias](actores-y-audiencias.md), [Mapa de capacidades](mapa-de-capacidades.md) y [Mapa de producto](README.md).
