import { checkIdentityDocument, normalizePhone } from "@elevant/api-client";
import { type GeoDivision, isCountryCode } from "./geo/catalog";

export const TITLE_OTHER = "Otro";

/** Roles an airline usually sends to request ground-handling services. */
export const REPRESENTATIVE_TITLES = [
  "Gerente de estación",
  "Gerente de aeropuerto",
  "Gerente de operaciones",
  "Gerente regional",
  "Gerente de país",
  "Director(a) de operaciones",
  "Director(a) comercial",
  "Director(a) general",
  "Coordinador(a) de operaciones terrestres",
  "Supervisor(a) de rampa",
  "Despachador(a) de vuelo",
  "Gerente de carga",
  "Gerente de compras",
  "Gerente de contratos",
  "Representante legal",
  TITLE_OTHER,
] as const;

export const REPRESENTATIVE_FIELDS = [
  "name", "titleOption", "titleCustom", "email", "phone", "nationalityCode",
  "documentType", "documentNumber", "address", "country", "province",
  "municipality", "district", "authorityDeclared",
] as const;

export type RepresentativeField = (typeof REPRESENTATIVE_FIELDS)[number];

export type RepresentativeDraft = {
  name: string; titleOption: string; titleCustom: string; email: string; phone: string;
  authorityDeclared: boolean; nationalityCode: string; address: string;
  /** ISO 3166-1 alpha-2 code. */
  country: string;
  /** Division code within the country. */
  province: string;
  municipality: string;
  /** Municipal district (D. M.), only for countries that publish them. */
  district: string;
  documentType: string; documentNumber: string;
};

export type RepresentativeErrors = Partial<Record<RepresentativeField, string>>;

export type RepresentativeValidation =
  | { ok: true }
  | { ok: false; errors: RepresentativeErrors; firstInvalidField: RepresentativeField };

/** `null` while the country's divisions are still loading or failed to load. */
export type DivisionsState = readonly GeoDivision[] | null;

/** A person's name: letters, marks and only . ' ’ - (also the contract signer's, 16-dic). */
export const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;
/** A cargo: letters, marks, digits and only . , ' ’ & / ( ) - (also the contract signer's, 16-dic). */
export const TITLE_PATTERN = /^[\p{L}\p{M}\d][\p{L}\p{M}\d .,'’&/()-]*$/u;
const LETTER = /\p{L}/gu;
// Mirrors what the API accepts through .NET MailAddress: a dotted local part
// and a domain made of valid labels ending in an alphabetic TLD.
const EMAIL_PATTERN = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

export function effectiveTitle(draft: Pick<RepresentativeDraft, "titleOption" | "titleCustom">): string {
  return draft.titleOption === TITLE_OTHER ? draft.titleCustom.trim() : draft.titleOption;
}

export function letterCount(value: string) {
  return value.match(LETTER)?.length ?? 0;
}

export function validateRepresentative(
  draft: RepresentativeDraft,
  divisions: DivisionsState,
): RepresentativeValidation {
  const errors: RepresentativeErrors = {};

  const name = draft.name.trim();
  if (!name) errors.name = "Ingrese su nombre completo.";
  else if (name.length > 160) errors.name = "El nombre admite un máximo de 160 caracteres.";
  else if (!NAME_PATTERN.test(name) || letterCount(name) < 2)
    errors.name = "El nombre solo puede contener letras, espacios, apóstrofos, puntos y guiones.";

  if (!draft.titleOption) errors.titleOption = "Seleccione su cargo.";
  else if (!(REPRESENTATIVE_TITLES as readonly string[]).includes(draft.titleOption))
    errors.titleOption = "Seleccione un cargo de la lista.";
  else if (draft.titleOption === TITLE_OTHER) {
    const custom = draft.titleCustom.trim();
    if (!custom) errors.titleCustom = "Escriba su cargo.";
    else if (custom.length < 2 || custom.length > 120) errors.titleCustom = "El cargo debe tener entre 2 y 120 caracteres.";
    else if (!TITLE_PATTERN.test(custom) || letterCount(custom) < 2)
      errors.titleCustom = "Ingrese un cargo válido, sin símbolos especiales.";
  }

  const email = draft.email.trim();
  if (!email) errors.email = "Ingrese su correo electrónico corporativo.";
  else if (email.length > 256 || !EMAIL_PATTERN.test(email)) errors.email = "Ingrese un correo electrónico válido.";

  const phone = draft.phone.trim();
  if (!phone) errors.phone = "Ingrese su teléfono.";
  else if (normalizePhone(phone) === null)
    errors.phone = "Ingrese un teléfono dominicano de 10 dígitos (809, 829 o 849, p. ej. 849-246-3371) o uno extranjero con su prefijo (+ o 00).";

  if (draft.nationalityCode && !isCountryCode(draft.nationalityCode))
    errors.nationalityCode = "Seleccione una nacionalidad de la lista.";

  // Same position-by-position rules and messages as the API (IdentityDocuments.Check).
  if (!draft.documentType) errors.documentType = "Seleccione el tipo de documento: cédula o pasaporte.";
  else if (!["NationalId", "Passport"].includes(draft.documentType))
    errors.documentType = "Seleccione un tipo de documento de la lista.";
  else if (draft.documentType === "NationalId" && draft.nationalityCode && draft.nationalityCode !== "DO")
    errors.documentType = "La cédula es solo para nacionalidad dominicana; para otra nacionalidad elija pasaporte.";
  else if (draft.documentType === "Passport" && !draft.nationalityCode)
    errors.nationalityCode = "Seleccione la nacionalidad del pasaporte: su formato depende del país.";
  else {
    const check = checkIdentityDocument(draft.documentType === "NationalId" ? "Cedula" : "Passport",
      draft.documentNumber, draft.documentType === "Passport" ? draft.nationalityCode : null);
    if (check.problem) errors.documentNumber = check.problem;
  }

  if (draft.address.trim().length > 250) errors.address = "La dirección admite un máximo de 250 caracteres.";

  if (!draft.country) errors.country = "Seleccione su país.";
  else if (!isCountryCode(draft.country)) errors.country = "Seleccione un país de la lista.";
  else if (divisions === null) errors.province = "Espere a que carguen las provincias, estados o regiones del país.";
  else if (divisions.length > 0) {
    const division = divisions.find((item) => item.code === draft.province);
    if (!draft.province) errors.province = "Seleccione la provincia, estado o región.";
    else if (!division) errors.province = "Seleccione una provincia, estado o región del país indicado.";
    else if (division.cities.length > 0) {
      if (!draft.municipality) errors.municipality = "Seleccione el municipio o ciudad.";
      else if (!division.cities.includes(draft.municipality))
        errors.municipality = "Seleccione un municipio o ciudad de la provincia indicada.";
      else if (draft.district && !(division.districts?.[draft.municipality] ?? []).includes(draft.district))
        errors.district = "Seleccione un distrito municipal del municipio indicado.";
    }
  }

  if (!draft.authorityDeclared)
    errors.authorityDeclared = "Confirme que está autorizado para presentar la solicitud.";

  const firstInvalidField = REPRESENTATIVE_FIELDS.find((field) => errors[field] !== undefined);
  return firstInvalidField ? { ok: false, errors, firstInvalidField } : { ok: true };
}
