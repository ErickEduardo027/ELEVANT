import { letterCount, NAME_PATTERN, TITLE_PATTERN } from "./access-request";

export type SignerErrors = Partial<Record<"name" | "title", string>>;

/**
 * Name and cargo of whoever signs a contract (16-dic): the signature's lengths (name 3-160, cargo 2-120) and the
 * format of the access request's representative. The API applies the same rules (`signer_format_invalid`).
 */
export function validateSigner(rawName: string, rawTitle: string): SignerErrors {
  const errors: SignerErrors = {};
  const name = rawName.trim();
  if (!name) errors.name = "Escriba su nombre completo.";
  else if (name.length < 3 || name.length > 160) errors.name = "El nombre debe tener entre 3 y 160 caracteres.";
  else if (!NAME_PATTERN.test(name) || letterCount(name) < 2)
    errors.name = "El nombre solo puede contener letras, espacios, apóstrofos, puntos y guiones.";
  const title = rawTitle.trim();
  if (!title) errors.title = "Escriba su cargo.";
  else if (title.length < 2 || title.length > 120) errors.title = "El cargo debe tener entre 2 y 120 caracteres.";
  else if (!TITLE_PATTERN.test(title) || letterCount(title) < 2)
    errors.title = "Ingrese un cargo válido, sin símbolos especiales.";
  return errors;
}
