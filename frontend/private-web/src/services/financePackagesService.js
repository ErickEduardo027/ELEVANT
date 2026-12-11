import {
  commercialApi, discardFinancePackage as discardPackage, retireFinancePackage as retirePackage,
} from './commercialGovernanceApi';
import { asWrite, KEYED_WRITE_UNCONFIRMED, KEYED_WRITE_UNCONFIRMED_USTED, unconfirmedWrite } from './failedWrites';
import { newRequestId } from './financeBookService';
import { problemMessage } from './problemMessages';

/** A command: its body carries the `requestId` a retry repeats, so its messages say its result is not confirmed (10-dic). */
const write = (path, method, body) => asWrite(() => commercialApi(path, { method, body: JSON.stringify(body) }));

export const listFinancePackages = () => commercialApi('/finance/packages');
export const saveFinancePackageDraft = (id, values) => write(
  id ? `/finance/packages/${id}` : '/finance/packages', id ? 'PUT' : 'POST', values);
export const publishFinancePackage = (id, values) => write(`/finance/packages/${id}/publish`, 'POST', values);
export const listContractPackages = versionId => commercialApi(`/contracts/drafts/${versionId}/packages`);
export const setContractPackages = (versionId, values) => write(`/contracts/drafts/${versionId}/packages`, 'PUT', values);
/** Discards a draft or retires a published package with a reason (1-N27); the key goes in the header. */
export const discardFinancePackage = (...command) => asWrite(() => discardPackage(...command));
export const retireFinancePackage = (...command) => asWrite(() => retirePackage(...command));

/** Keep the complete command after an uncertain response; editing its payload starts a new command. */
export function createPackageCommand() {
  let pending;
  return async (operation, values, send) => {
    const signature = JSON.stringify([operation, values]);
    if (pending?.signature !== signature) pending = { signature, body: { ...values, requestId: newRequestId() } };
    const result = await send(pending.body);
    pending = null;
    return result;
  };
}

/** Spanish explanation of each package code of Finanzas › Paquetes, as usted until Finance converts it. */
export const FINANCE_PACKAGE_MESSAGES = Object.freeze({
  version_conflict: 'La versión cambió. Actualice la vista y revise los datos antes de guardar de nuevo.',
  idempotency_conflict: 'La solicitud ya se utilizó con otros datos. Actualice la vista antes de continuar.',
  ambiguous_package_coverage: 'Hay servicios cubiertos por más de un paquete. Seleccione una sola cobertura por servicio.',
  package_not_eligible: 'Seleccione versiones publicadas en la moneda del contrato y vigentes durante todo el contrato.',
  package_retired: 'Finanzas retiró ese paquete: ya no se puede asignar. Quite esa selección y elija otro.',
  package_service_not_in_contract: 'Todos los servicios del paquete deben formar parte del contrato.',
  package_reference_invalid: 'Seleccione servicios activos del catálogo.',
  billing_unit_unknown: 'Seleccione unidades de cobro activas.',
  package_identity_locked: 'El código y la moneda de una versión guardada no pueden cambiar.',
  flight_direction_required: 'Seleccione llegada o salida para el alcance por vuelo.',
  invalid_package_period: 'El período debe tener entre 1 y 366 días y solo aplica al alcance por período.',
  invalid_package_scope: 'Revise la dirección del vuelo y los días del alcance seleccionado.',
  invalid_package: 'Revise los datos y componentes del paquete.',
  package_empty: 'Añada al menos un servicio antes de publicar.',
  package_not_draft: 'Solo se descarta un borrador: la versión ya se publicó o se descartó. Actualice la vista.',
  package_not_published: 'Solo se retira la versión publicada vigente. Actualice la vista.',
  reason_required: 'Escriba el motivo (entre 5 y 500 caracteres).',
  not_found: 'La versión ya no está disponible. Actualice la vista.',
});

/** @param {unknown} error @param {{ fallback?: string, forbidden?: string }} [options] */
export const financePackageError = (error, options) => problemMessage(error, FINANCE_PACKAGE_MESSAGES, {
  fallback: 'No se pudo completar la operación de paquetes. Intente de nuevo.',
  forbidden: 'No tiene permiso para realizar esta operación de paquetes.',
  ...options,
  ...unconfirmedWrite(error, KEYED_WRITE_UNCONFIRMED_USTED, { register: 'usted' }),
});

/**
 * The packages of a contract draft in Contratos › Borradores, as tú (D-N36): the codes of the package reads and
 * of the selection (EfFinancePackageStore.SetContractPackagesAsync).
 */
export const CONTRACT_PACKAGE_MESSAGES = Object.freeze({
  version_conflict: 'La versión cambió. Actualiza la vista y revisa los datos antes de guardar de nuevo.',
  idempotency_conflict: 'La solicitud ya se utilizó con otros datos. Actualiza la vista antes de continuar.',
  ambiguous_package_coverage: 'Hay servicios cubiertos por más de un paquete. Selecciona una sola cobertura por servicio.',
  package_not_eligible: 'Selecciona versiones publicadas en la moneda del contrato y vigentes durante todo el contrato.',
  package_retired: 'Finanzas retiró ese paquete: ya no se puede asignar. Quita esa selección y elige otro.',
  package_service_not_in_contract: 'Todos los servicios del paquete deben formar parte del contrato.',
  not_found: 'La versión ya no está disponible. Actualiza la vista.',
});

/** @param {unknown} error @param {{ fallback?: string, forbidden?: string }} [options] */
export const contractPackageError = (error, options) => problemMessage(error, CONTRACT_PACKAGE_MESSAGES, {
  register: 'tu',
  fallback: 'No se pudo completar la operación de paquetes. Intenta de nuevo.',
  forbidden: 'No tienes permiso para realizar esta operación de paquetes.',
  ...options,
  ...unconfirmedWrite(error, KEYED_WRITE_UNCONFIRMED),
});
