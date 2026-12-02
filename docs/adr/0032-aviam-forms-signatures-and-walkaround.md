# ADR-0032: Formularios AVIAM firmados en la tablet y walk-around con foto

## Estado

Accepted — 2026-11-04.

## Contexto

Fase 3 del ciclo operativo, bloque 4: formularios, firmas, PDF y fotos del walk-around.

**El problema de hoy.** Tras la operación, el agente vuelve a escribir en papel lo que ya registró, en tres formularios de AVIAM:
- **Orden de Servicio en Rampa** (F-RAM-AVL-MAG 04, rev. 02, 2023). La firma el representante de la aerolínea y vale como factura si paga en efectivo.
- **Reporte de Vuelo** (F-OCC-AVL-6.2.12/A9, rev. 2, junio 2023). Lo firma el coordinador.
- **Check-List y Reporte Diario del Puente** (F-MGO-AVL 8.14.1/A1 y A2, revisión 01, enero 2022). Lo firma el operador.

Un error de matrícula o un cambio de avión obligan a rehacer la Orden y a volver a pedir la firma. Las anomalías del walk-around se marcan con una «X» en una silueta impresa, sin foto.

**Lo que ya existía.**
- Todo lo que llevan los formularios ya estaba en el registro de la operación (ADR-0031): vuelos, matrícula, pasajeros, MTOW, hitos, checklist, servicios, recargos y desviaciones con código IATA.
- Los contratos ya se firman contra la huella SHA-256 de su contenido canónico (ADR-0025).

## Decisión

**1. Los formularios se generan, no se escriben.**
- `OperationDocumentAssembler` arma el contenido de cada formulario desde el registro único de la operación.
- **Orden de Servicio:** datos del vuelo, servicios con cantidad ejecutada × precio del contrato, recargos aplicados, total y tipo de factura.
- **Reporte de Vuelo:** checklist de llegada y retroempuje, los tiempos de «Operación en posición», los daños marcados, las demoras IATA y las observaciones.
- **Check-List del Puente:** se genera solo si la operación tiene el checklist del puente.
- El contenido es determinista. Su JSON canónico es lo que se hashea, se firma y se dibuja.
- Las tres hojas comparten un número: código de estación + id interno de la operación con 9 dígitos (`PUJ000000123`). No hace falta secuencia ni escribir al leer.

**2. Firma contra la huella exacta.**
- La tablet muestra al firmante los datos facturables y la huella, y envía la firma con el SHA-256 que vio.
- El servidor recalcula el contenido. Si la huella no coincide, responde 409: el formulario cambió y hay que releerlo.
- Solo se guarda la versión que se firma, en `ops.operation_document_versions`, inmutable y única por (operación, formulario, huella).
- Las firmas viven en `ops.operation_document_signatures`: son de solo inserción, admiten una por rol y versión y son idempotentes por dispositivo.
- **Firmantes por formulario:**
  - Orden de Servicio: representante de la aerolínea y AVIAM.
  - Reporte de Vuelo: coordinador.
  - Puente: operador.
- **«Si cambia un dato facturable, se pide la firma otra vez, y solo esa».** El cambio da otra huella. Ese formulario muestra los roles que firmaron la versión anterior como «firmar de nuevo», y los demás formularios conservan sus firmas.
- **Trazos, no imagen.** La firma se guarda como trazos de puntos normalizados (0–1) sobre un pad 3:1, con su propio SHA-256. PDFsharp la dibuja como líneas a cualquier tamaño. La tablet no necesita canvas ni PNG: solo `react-native-svg`, incluido en Expo Go.

**3. PDF fieles al papel.**
- `OperationDocumentPdfRenderer` (PDFsharp, Noto Sans embebida) reproduce las secciones, los textos, los códigos y las revisiones de cada formulario. Incluye las cláusulas literales de la Orden de Servicio (Acuerdo Estándar IATA, recargos del 15 % y factura en efectivo).
- La silueta del avión (`AircraftSilhouette`) se define una sola vez, con las mismas coordenadas en la tablet y en el PDF.
- El pie lleva el código y la revisión del formulario, la página y el SHA-256 del contenido firmado.
- Los PDF se generan al pedirlos; no se archivan.

**4. Walk-around 360° con foto.**
- El agente toca la silueta, escribe qué encontró y toma una foto.
- La marca (`ops.operation_damage_marks`) lleva un id generado en la tablet, así que la foto puede enlazarse aun sin señal.
- La foto (JPEG o PNG, como máximo 6 MB, verificada por sus primeros bytes) va a un almacenamiento S3 privado con su SHA-256. Se admite una por marca: los mismos bytes otra vez son un reintento y otros bytes, un conflicto.
- Si el almacenamiento no está configurado o falla, se responde 503 y la tablet reintenta más tarde.
- Las fotos no entran en la huella, porque llegan después de firmar. Se anexan al PDF del Reporte de Vuelo en una página aparte.

**5. Sin conexión, en la misma cola.**
- Firmas, marcas y fotos viajan en la cola persistente del Reporte de Vuelo (ADR-0031), en orden. La foto siempre va detrás de su marca.
- La foto se copia a la carpeta de documentos de la app y se borra solo cuando ELEVANT la confirma.
- Una firma rechazada porque el formulario cambió queda en «Sincronización» para firmar de nuevo, sin reintento a ciegas.

**6. Quién ve qué.**
- **Tablet:** el agente asignado firma y marca daños, con `operations.ramp`.
- **OCC:** consulta los formularios de las operaciones de su estación y descarga los PDF y las fotos desde la revisión, con `operations.review.read`.
- **Portal de la aerolínea:** solo ve, filtrada por su organización, la última Orden de Servicio firmada por completo, dibujada desde la versión guardada.

> **Actualización (8 de noviembre de 2026).** Los recargos automáticos se proyectan en la Orden de Servicio antes de la firma, y OCC solo aprueba una Orden firmada sobre su contenido actual o corregida por OCC (`service_order_unsigned`, `service_order_stale`). Un ajuste de cargos o una exclusión de facturación que OCC hace después de la firma guarda una versión corregida con su motivo (`corrects_version_id`): el PDF la imprime como «Corregida por OCC después de la firma» y la aerolínea recibe esa versión en su portal. La revisión de OCC lista las marcas del walk-around con su nota y su hora local y abre la foto bajo demanda desde `GET occ/operations/{id}/damage-marks/{markId}/photo`. Ver [ADR-0039](0039-operation-planning-coverage-offline-tablet-occ-review-and-reports.md).

> **Actualización (19 de noviembre de 2026).** La tablet dice qué es el monto de la Orden y qué firmas espera la entrega (hallazgos N4 y N3 de la corrida del VPS del 16 de noviembre, decisiones D-N4 y D-N3). Bajo el total de la Orden de Servicio, la hoja de firma dice «Subtotal a precio de contrato, sin ITBIS. El importe final lo calcula Finanzas al facturar.» y, si la Orden lista recargos, añade «Los recargos listados se valoran al facturar.». Un total que ELEVANT todavía no valora (sin servicios, o con un servicio sin precio) dice «Pendiente de valoración», sin la nota. La nota no sale en el Reporte de Vuelo ni en un charter, que se cobra a la tarifa base y no a un precio de contrato. El PDF no cambia: la nota es solo de la tablet. Entre las firmas, la entrega a OCC desde la tablet solo espera las de la Orden de Servicio (3-N06, `HANDOFF_REQUIRED_FORM` en `frontend/mobile-agent/src/features/assigned-operations/handoff.ts`). Por eso, mientras la operación está en curso y queda una firma por dar, el Reporte de Vuelo y el Check-List del Puente dicen «No hace falta para entregar a OCC», y su FIRMAR es un botón secundario azul marino en lugar del naranja (`isOptionalForHandoff`). La Solicitud de Servicio del charter queda como estaba. Cada FIRMAR se anuncia como «Firmar: {rol}». Queda por consultar con el contador si una Orden al contado sin ITBIS es válida.

**Endpoints**

| Ruta | Para qué |
|---|---|
| `GET ramp/operations/{id}/documents` | El agente lee los formularios |
| `PUT …/documents/{kind}/signatures/{role}` | Firmar un formulario |
| `PUT …/damage-marks/{markId}` | Marcar un daño |
| `PUT …/damage-marks/{markId}/photo` | Adjuntar la foto de un daño |
| `GET occ/operations/{id}/documents` | OCC lee los formularios |
| `GET occ/operations/{id}/documents/{kind}/pdf` | OCC descarga el PDF |
| `GET occ/operations/{id}/damage-marks/{markId}/photo` | OCC ve la foto |
| `GET airline/portal/operations/{id}/service-order` | La aerolínea ve su Orden firmada |
| `GET airline/portal/operations/{id}/service-order/pdf` | La aerolínea descarga el PDF |

## Consecuencias

- El agente ya no transcribe: lo capturado en la operación llena los tres formularios.
- Corregir la matrícula o los pasajeros pide de nuevo solo las firmas de la Orden de Servicio.
- La aerolínea recibe la Orden firmada en su portal.

**Queda fuera de este bloque**
- **Formulario de charter sin contrato.** El «Formulario de solicitud de servicio y descargo de responsabilidad» no está entre los formularios recibidos, y su texto legal no se inventa. Queda pendiente hasta tener el formulario literal de AVIAM. Mientras tanto, la Orden de Servicio se emite siempre como «A Crédito» y «Vuelo Regular». *Resuelto después en [ADR-0033](0033-charter-flights-without-contract.md).*
- **Valoración de recargos.** La Orden lista los recargos aplicados, pero no los valora: eso es el cierre OCC → Finanzas del bloque 5. El total cubre solo los servicios con precio del contrato.
- **Check-List del Puente.** Se firma una vez por operación, no por fase. El pre-uso y la llave recibida o entregada siguen dentro del checklist del vuelo, hasta que la cobertura por turno los registre.
- **Checklist del Reporte de Vuelo en posiciones con puente.** Esas operaciones materializan el checklist del puente (ADR-0031), así que su Reporte de Vuelo muestra «sin respuestas» en llegada y retroempuje.

> **Actualización (21 de noviembre de 2026).** Los formularios (Orden de Servicio, Reporte de Vuelo, Check-List del Puente y la solicitud charter de [ADR-0033](0033-charter-flights-without-contract.md)) muestran el logo de ELEVANT junto al nombre de AVIAM, ajustan los textos largos por palabra (las celdas crecen) en lugar de cortarlos con «…», y el pie dice «{código del formulario} · Página X de Y» sin solaparse con el aviso de confidencialidad. «Supervisor» (Reporte de Vuelo) y «Llave recibida de» (Check-List del Puente) imprimen «No registrado», porque el registro de la operación no guarda ese dato; agregarlo cambiaría la huella firmada. La solicitud charter remite a la página 2 en español y en inglés, que es donde el documento generado explica los términos del SGHA. Códigos de formulario, revisiones, cláusulas y firmas no cambian.

> **Actualización (1 de diciembre de 2026).** La Orden de Servicio valora los paquetes por escala (`turnaround`) y por vuelo (`flight`) como la factura (hallazgos CN-50 y CN-52 de la corrida 3: la Orden de Avianca mostró USD 482 y la factura cobró USD 380). El ensamblador proyecta el paquete con una lectura que no escribe consumo (`FinancePackageProjection`) y que aplica las mismas reglas que la emisión (`FinancePackageValuation`). Cada servicio cubierto conserva su línea, su código, su cantidad y su unidad, con precio y monto 0 y el nombre «… · Incluido en el paquete». Después de los servicios, cada ámbito suma una línea base: código del paquete, «Paquete {nombre}», unidad `operation`, cantidad 1 y la base como precio y monto. Detrás de la base van las líneas «Excedente {nombre}», una por servicio que supera lo incluido, con la cantidad excedida en la unidad del componente, sin precio unitario («—») y con el monto de los bloques empezados. Solo se proyecta lo que la emisión factura (`ServiceBillability`: completado o en excepción, con cantidad ejecutada y sin exclusión de OCC); un servicio cubierto no realizado, pendiente o en 0 conserva su línea normal, en 0 si su cantidad es 0. Los paquetes por período, los charters y los servicios que OCC excluyó de la facturación no se proyectan y conservan los precios unitarios. Una operación sin paquete conserva su contenido igual byte a byte. Si el paquete no se puede valorar (por ejemplo `package_scope_has_unissued_preinvoice`), toda la Orden conserva los precios unitarios. El código, la cantidad, la unidad, el precio y el monto de esas líneas son hechos firmados (`OperationDocumentSignedFacts`), y el sufijo del nombre es solo una etiqueta. Por eso, al desplegar, una operación todavía en rampa (en curso o devuelta) bajo un paquete por escala o por vuelo cuya Orden ya estaba firmada queda `service_order_stale` y hay que firmarla de nuevo; antes de fusionar se listan esas operaciones. Una Orden firmada a precios unitarios y ya entregada (pendiente de revisión, en revisión o aprobada) conserva su instantánea firmada (por ejemplo, los USD 482): mientras ninguna versión guardada atestigüe el contenido con paquete y la de precios unitarios esté firmada por completo o corregida por OCC, el ensamblador sigue armando la de precios unitarios, así que sigue firmada y OCC puede reabrirla; la ronda reabierta se valora como la factura. Las facturas emitidas no cambian. El cambio está en la rama `fix/paquetes-orden-y-estimacion` y todavía no está desplegado en el VPS. Ver [ADR-0040](0040-billing-cycle-invoicing-from-operations-card-collections-credit-notes-and-payables.md).

> **Actualización (2 de diciembre de 2026).** Una operación aprobada muestra congelada su Orden de Servicio (hallazgo CN-76 de la corrida 4: el PDF de la Orden de Servicio de una operación aprobada decía «Firma: pendiente» en los dos lados). La regla de aprobación no tenía hueco: OCC sigue sin poder aprobar una Orden sin firmar o desactualizada (`service_order_unsigned`, `service_order_stale`). La Orden se firmó y se entregó antes del retroempuje y, sin el hito `PUSHBACK`, el ensamblador tomó la salida del tramo de vuelo (`ActualAt` o, si no hay, `ScheduledAt`). Después de la aprobación, el vuelo demo escribió el despegue en ese tramo (el feed del proveedor hace lo mismo); el contenido armado de nuevo dejó de coincidir con la huella firmada, y la vista y el PDF lo dibujaban sin firmas. Ahora, para una operación aprobada cuyo contenido vivo ya no coincide con una versión firmada, la vista de documentos (OCC y tablet), el PDF de OCC y la copia de la aerolínea salen de la versión sobre la que se aprobó (`ServiceOrderSignatures.EvaluateAsApprovedAsync`), con su huella y sus firmas. Esa versión es, entre las guardadas hasta la aprobación que se podían aprobar (firmada por completo o corrección de OCC de una firmada), la más reciente que atestigua los mismos hechos que el contenido vivo salvo las horas de llegada y salida del tramo. La aprobación no guarda qué versión usó; comparar con los hechos vivos evita mostrar una corrección que OCC deshizo antes de aprobar. Si cambió algo más, la Orden se muestra viva y desactualizada. Solo se congela la Orden de Servicio: la aprobación no exige firmar el Reporte de Vuelo, el check-list de puente ni la solicitud de charter, así que esos formularios conservan su contenido vivo y sus firmas desactualizadas. Aprobar, reabrir y registrar correcciones siguen comprobando el contenido vivo, así que una operación aprobada cuya hora cambió después no se puede reabrir (`service_order_stale`); la revisión lo dice así («Aprobada firmada; la hora del vuelo cambió después de aprobar») en vez de decir que la Orden no está firmada. Hueco conocido, sin arreglar: si el despegue llega al tramo entre la entrega y la decisión, la Orden queda desactualizada antes de aprobar y OCC solo puede devolverla a rampa. Arreglarlo (no contar como hecho firmado la hora del tramo escrita después de firmar, o congelar la salida firmada al entregar), cambiar la reapertura o exigir el retroempuje antes de firmar queda pendiente de una decisión de producto. Los hechos firmados (`OperationDocumentSignedFacts`), las respuestas de la API y el esquema no cambian. El cambio está en la rama `fix/c4-occ-revision` y todavía no está desplegado en el VPS.
