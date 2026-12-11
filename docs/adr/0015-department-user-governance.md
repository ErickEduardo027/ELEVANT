# ADR-0015: Gobernanza de usuarios internos por departamento

## Estado

Accepted — 2026-10-07. Sustituye la gobernanza plana en la que sólo el
superadministrador creaba usuarios internos y los permisos finos existían
únicamente para el módulo comercial (`commercial.*`, roles `CUSTOM_*`).

> Desde 2026-10-26, [ADR-0019](0019-menu-option-permissions-and-department-notifications.md)
> organiza el catálogo por opción de menú, con las acciones Ver, Crear, Modificar
> y Eliminar. El formato `<departamento>.<módulo>.<acción>` se mantiene.

## Contexto

Hasta ahora cada cuenta interna tenía un rol y los departamentos eran sólo
códigos de rol (`ADMIN_OCC`, `GESTION_HUMANA`, `CONTRATOS`, `FINANZAS`). OCC,
Gestión Humana y Finanzas se autorizaban con comprobaciones de código de rol
repartidas por los stores. Nada impedía un segundo `SUPERADMIN`. Los agentes de
rampa nacían como perfil en Gestión Humana, que pedía el acceso móvil al
superadministrador.

AVIAM necesita una administración en dos niveles: un superadministrador único y
administradores por departamento que gestionen a su equipo con permisos por
módulo y acción, con Gestión Humana como control de altas.

## Decisión

- **Departamentos** (`HumanResources`, `Contracts`, `Operations`, `Finance`) son
  un enum de dominio y su catálogo de permisos
  (`<departamento>.<módulo>.<acción>`) está definido en código
  (`DepartmentPermissionCatalog`), no en filas sembradas: funciona igual en
  Production, que nunca se siembra.
- **Asignación** (`iam.department_assignments`): una por cuenta, con nivel
  `SuperAdministrator`, `Administrator` o `Member`. Un índice único filtrado
  garantiza un único superadministrador en base de datos; la gestión de usuarios
  rechaza conceder o retirar `SUPERADMIN`.
- **Acceso efectivo** se resuelve una vez por petición en `ActorContext`:
  - el superadministrador gobierna y conserva el acceso de Gestión Humana y
    Contratos que ya tenía; no opera Finanzas ni el OCC;
  - el administrador tiene todos los permisos de su departamento;
  - el miembro tiene los de su plantilla (`iam.access_profiles`) o sus permisos
    explícitos (`iam.account_permission_grants`);
  - una asignación sólo cuenta mientras la cuenta conserva el rol del
    departamento, y los roles sólo cuentan en su portal.
- **Compatibilidad**: las cuentas sin asignación derivan el mismo acceso de su
  rol (los roles de departamento son administradores) y los `CUSTOM_*` se
  tratan como miembros de Contratos con sus permisos comerciales traducidos.
  El superadministrador puede convertirlos en plantillas de Contratos.
- **Altas**: un administrador crea una solicitud (`iam.user_access_requests`,
  idempotente por su UUID). Gestión Humana la valida definiendo la contraseña
  temporal o la rechaza con motivo; nadie resuelve su propia solicitud. El
  superadministrador crea administradores y miembros sin validación. Los
  agentes de rampa los solicita Operaciones con su perfil operativo completo y
  nacen al validarse (persona, `RampAgent`, scopes y cuenta `RAMP_AGENT`).
- **Estaciones heredadas**: un administrador sólo concede estaciones que tiene.
- Toda decisión se audita (`governance.*`) y se anuncia por el feed de cambios
  de cuenta (`access_requests`, `department_users`); los clientes releen por
  REST.
- Los endpoints `ramp-mobile-access-requests` quedan deprecados (expand/contract)
  y la interfaz deja de usarlos.

> **Actualización (7 de noviembre de 2026).** Un miembro con un rol `CUSTOM_*`
> conserva su acceso y, al editarlo, pasa a `CONTRATOS`. `POST` y `PUT` en
> `governance/roles` y `governance/users` responden `410
> legacy_governance_retired`, así que una solicitud móvil heredada ya solo se
> rechaza. Las altas y ediciones de gobernanza aceptan una `Idempotency-Key`
> opcional y siempre responden con un código. Ver
> [ADR-0038](0038-preoperation-contract-lifecycle-permits-master-data-and-workforce-readiness.md).

## Consecuencias

- Las comprobaciones de autorización de Finanzas, OCC, Gestión Humana y
  Contratos usan permisos de acción (`finance.preinvoices.manage`,
  `operations.review.decide`, …) en vez de códigos de rol.
- Private Web carga `GET governance/me/access` y muestra sólo los módulos y
  acciones concedidos; el servidor sigue siendo la autoridad.
- Se retira `/espacio-de-trabajo`; los roles heredados abren Contratos.
- Cada cuenta interna pertenece a un solo departamento.
- La migración `AddDepartmentGovernance` sólo crea esquema; las asignaciones
  sembradas de Development las añade el seeder, de forma insert-only.

## Actualización (10 de diciembre de 2026). Restablecer la clave sin tokens de Identity

En la rama `fix/restablecer-clave`, sin desplegar ni verificar en el VPS.

**Contexto.** «Restablecer clave» de un usuario interno respondía siempre 500.
La ruta del departamento
(`POST governance/departments/{department}/users/{id}/password-reset`) y la
anterior del superadministrador (`POST governance/users/{id}/password-reset`)
pedían un token a Identity (`GeneratePasswordResetTokenAsync`). La API registra
Identity con `AddIdentityCore` y sin proveedores de tokens, así que la llamada
lanzaba `NotSupportedException` antes de mirar la contraseña. Ninguna prueba
cubría esas rutas, y
[ADR-0037](0037-commercial-cycle-requests-drafts-amendments-and-portal-accounts.md)
y
[ADR-0038](0038-preoperation-contract-lifecycle-permits-master-data-and-workforce-readiness.md)
lo dejaron como pendiente. Además, ningún restablecimiento quitaba el bloqueo
por intentos fallidos (cinco intentos, 15 minutos): hasta que vencía, la cuenta
rechazaba la contraseña nueva y también el cambio obligatorio, que vuelve a
comprobarla.

**Decisión.**

- **Sin proveedores de tokens.** Las cuatro rutas de restablecimiento (las dos
  internas, la contraseña temporal de Clientes y el enlace del correo, de
  activación o de recuperación) pasan por una rutina común,
  `AccountPasswordReset`
  (`database/DevelopmentDB/Elevant.Persistence/Identity/AccountPasswordReset.cs`).
  La reemisión de una cuenta que no está activa, al dar acceso a un empleado,
  no pasa por ella (ver «Queda pendiente»):
  - comprueba los `PasswordValidators` de Identity antes de cambiar nada; una
    contraseña vacía o débil responde `password_policy` y no cambia nada;
  - guarda el hash, fija si el siguiente ingreso debe cambiarla, rota el sello
    de seguridad (dejan de servir los tokens de acceso y de refresco emitidos
    antes) y el de concurrencia, y quita el bloqueo (`LockoutEnd` nulo y
    `AccessFailedCount` a cero).
- **Rutas internas.** Asignan la contraseña temporal en una transacción
  serializable, dentro de la estrategia de reintentos, junto con su auditoría
  (`governance.department_user.password_reset`, con el departamento, y
  `governance.user.password_reset`). El siguiente ingreso exige cambiarla
  (`password_change_required`), y una cuenta que cambió a la vez responde
  `version_conflict`. La ruta del departamento anuncia además
  `department_users`, así que quien administra el departamento relee la lista.
- **Clientes y el enlace del correo.** Lo único nuevo es que quitan el bloqueo.
  Clientes conserva su `Idempotency-Key`, su versión esperada y el cierre de la
  invitación pendiente, y el enlace sigue sin exigir el cambio.
- **Autorización y respuestas.** La autorización no cambia
  (`AuthorizeTargetAsync`): el superadministrador, o el administrador del
  departamento sobre sus miembros. La ruta del departamento responde:
  - `200` con el `id`;
  - `400 password_policy`;
  - `403 forbidden` si quien llama no administra ese departamento o la cuenta
    es de otro administrador;
  - `409 protected_user` sobre la propia cuenta, como al editarla o
    desactivarla;
  - `404 not_found` si el departamento o la cuenta no existen, o si la cuenta
    es de otro departamento;
  - `409 version_conflict`.

  Los rechazos son Problem Details con su `code`.
- **Ruta anterior del superadministrador.** Ninguna pantalla la llama.
  - Responde `password_policy`, y no `invalid_governance_data`, a una
    contraseña vacía o débil.
  - Solo alcanza al personal de AVIAM, es decir, a una cuenta con membresía
    interna activa del operador, como las listas de los departamentos.
  - Sobre la propia cuenta responde `409 protected_user`, como al
    desactivarla. También sobre la de otro superadministrador, que las listas
    de los departamentos no muestran, porque quien asigna una clave temporal
    la conoce.
  - Sobre la cuenta de un cliente responde `404 not_found`, también si es una
    invitada que aún no se activó, que con la clave nueva seguiría sin poder
    entrar. Su ruta es la de Clientes, que cierra la invitación y lleva
    `Idempotency-Key` y versión.
  - Como la del departamento, todavía restablece una cuenta inactiva.
- **Política con clases ASCII.** La de Identity: 14 caracteres con mayúscula,
  minúscula, dígito y símbolo. Identity solo toma como letras y dígitos `A-Z`,
  `a-z` y `0-9`, así que la ñ, la Ñ y las letras con tilde cuentan como símbolo
  y nunca como mayúscula o minúscula: «Mantequilla2026ñ» cumple y
  «Ñandu-2026-seguro» no. Private Web conserva su patrón ASCII
  (`[^A-Za-z0-9]` para el símbolo). El patrón Unicode (`\p{L}`) que se había
  propuesto rechazaría en el navegador contraseñas que la API acepta. La
  longitud no está en el patrón sino en `minLength`. El navegador compila el
  patrón con la bandera `v` y cuenta un emoji como un carácter, mientras que
  Identity y `minLength` cuentan unidades UTF-16.
- **Private Web.** El diálogo «Restablecer clave» de «Usuarios del
  departamento» dice dentro de él:
  - qué pasará;
  - el motivo de cada fallo por su código, nunca con el texto del servidor (un
    500 de la API es un fallo del servidor y no de la conexión);
  - cuando no se puede saber el resultado, que no se sabe si la clave se
    restableció y que puede estar ya asignada. Pasa si no llega respuesta, si
    vence la espera de 45 segundos o si responde una pasarela (502, 503
    o 504). Entonces relee la lista, conserva la contraseña y lo dice como
    advertencia, no como fallo. Si aún no se dio a la persona, se reenvía la
    misma. Si ya se le dio, hay que preguntarle antes si pudo entrar, porque
    reenviarla reemplaza la que haya elegido;
  - al terminar, que la persona deberá cambiarla al entrar, que sus sesiones
    se cerraron y que, si estaba bloqueada, quedó desbloqueada.

  Mientras espera, el diálogo no se cierra y envía una sola vez. «Restablecer»
  queda retenido (`aria-disabled`) y el campo, de solo lectura. Ninguno se
  deshabilita, porque un control deshabilitado deja caer el foco a la página.
  Tras un fallo, el foco vuelve al campo, que lee el motivo antes de la
  política. Una cuenta inactiva ve la acción deshabilitada con su motivo. El
  campo de la contraseña temporal, común a los formularios de gobernanza,
  escribe la política y dice qué le falta.
- **Sin cambio de contrato.** El OpenAPI y el cliente compartido no cambian.
  Una prueba de arquitectura (`IdentityTokenUsageTests`) prohíbe que el
  servidor llame a las API de tokens de `UserManager`.

**Consecuencias.**

- Cuando se despliegue la API, se cierra el pendiente de ADR-0037 y ADR-0038
  sobre el restablecimiento de contraseña de los usuarios internos. Mientras
  el VPS ejecute una API anterior, las dos rutas siguen respondiendo 500, y la
  web nueva lo explica como un fallo del servidor.
- Pruebas:
  - SQL (`SqlServerMigrationTests.InternalPasswordReset`);
  - de API (`DepartmentUserPasswordResetEndpointsTests`);
  - de la política (`InternalPasswordResetPolicyTests`);
  - de arquitectura;
  - de componentes de Private Web;
  - la spec Playwright `department-users` del proyecto `occ`.

**Queda pendiente.**

- La ruta del departamento no acepta `Idempotency-Key` ni versión esperada: un
  reintento vuelve a asignar la contraseña, escribe otra auditoría y vuelve a
  rotar el sello. Por eso la web no puede saber si se aplicó un
  restablecimiento que quedó sin respuesta, y solo lo advierte. Añadirlas, de
  forma aditiva, cambia el contrato HTTP: con ellas, reenviar la misma
  petición devolvería el primer resultado o `version_conflict`.
- La reemisión de una cuenta que existe pero no está activa, por ejemplo una
  desactivada (`ProvisionEmployeeAccountAsync`, en
  `EfDepartmentGovernanceStore.EmployeeAccess.cs`), aún usa
  `RemovePasswordAsync` y `AddPasswordAsync` de Identity y conserva
  `LockoutEnd` y `AccessFailedCount`. Ocurre cuando Gestión Humana valida una
  solicitud de acceso, o el superadministrador nombra un administrador, para un
  empleado que ya tenía esa cuenta. Con fallos de ingreso anteriores, un solo
  error con la contraseña temporal puede bloquear la cuenta 15 minutos, y con
  un bloqueo aún vigente la temporal se rechaza hasta que vence. Se corrige
  con `AccountPasswordReset.Apply` en ese paso, fuera de esta rama.
- La auditoría no registra que el restablecimiento quitó un bloqueo. Hace falta
  un campo nuevo en la lista de cambios que admite la auditoría
  (`SafeAuditChanges`).
- En el `PasswordField` de Private Web, el botón del ojo baja hasta el borde
  inferior del campo cuando aparece debajo el mensaje de validación.
  *Corregido el 11 de diciembre de 2026 en la rama `fix/remates-10dic`: el ojo
  se ancla a la fila del campo. Sin desplegar.*
- El mensaje de un 5xx no da el `traceId`: el cliente de gobernanza de Private
  Web solo conserva el estado y el código. *Corregido el 11 de diciembre de
  2026 en la rama `fix/remates-10dic`: `commercialApi` conserva la referencia y
  una petición cancelada ya no se lee como falta de conexión. Sigue sin un
  tiempo máximo de espera propio. Sin desplegar.*
- El diseño pedía `403` al restablecer la propia cuenta. Se mantuvo
  `409 protected_user`, como al editarla o desactivarla, y cambiarlo es una
  decisión de producto.
- La API todavía permite restablecer una cuenta inactiva; solo la pantalla lo
  impide.
