// 16-dic: the same name and cargo format as the airline access request (public-web's access-request.ts) and the API
// (`signer_format_invalid`): a name has letters, marks and only . ' ’ -; a cargo also digits and , & / ( ).
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;
const TITLE_PATTERN = /^[\p{L}\p{M}\d][\p{L}\p{M}\d .,'’&/()-]*$/u;
const LETTER = /\p{L}/gu;

const letterCount = value => value.match(LETTER)?.length ?? 0;

/** Errors of whoever signs a contract for AVIAM: name 3-160 and cargo 2-120, in the access request's format. */
export function validateSigner(rawName, rawTitle) {
  const errors = {};
  const name = (rawName ?? '').trim();
  if (!name) errors.name = 'Escribe tu nombre completo.';
  else if (name.length < 3 || name.length > 160) errors.name = 'El nombre debe tener entre 3 y 160 caracteres.';
  else if (!NAME_PATTERN.test(name) || letterCount(name) < 2)
    errors.name = 'El nombre solo puede contener letras, espacios, apóstrofos, puntos y guiones.';
  const title = (rawTitle ?? '').trim();
  if (!title) errors.title = 'Escribe tu cargo.';
  else if (title.length < 2 || title.length > 120) errors.title = 'El cargo debe tener entre 2 y 120 caracteres.';
  else if (!TITLE_PATTERN.test(title) || letterCount(title) < 2)
    errors.title = 'Escribe un cargo válido, sin símbolos especiales.';
  return errors;
}

/** The cargo of the signed-in person's AVIAM membership: the one recorded or their HR position (API, 16-dic). */
export function sessionJobTitle(session) {
  const membership = (session?.memberships ?? []).find(item => item?.kind === 'internal_staff' &&
    item?.organizationType === 'aviam_operator' && typeof item.jobTitle === 'string' && item.jobTitle.trim());
  return membership?.jobTitle.trim() ?? '';
}
