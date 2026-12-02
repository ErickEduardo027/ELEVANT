/**
 * CN-77(a): the airline representative signs with a name and a surname, as ELEVANT checks it
 * (`OperationDocumentRules.IsPlausibleSignerName`): at least two words of letters, of two or more each, such as
 * «Ana Pérez» or «José de la Cruz». «erdgdfg», as one Service Order of run 4 was signed, is not one. A word may join
 * with a hyphen or an apostrophe («Pérez-Gómez», «O'Neil»); other words, such as an initial, may go beside them.
 * Letters are the Latin ones with their accents; ELEVANT accepts any letter, so it never refuses what passes here.
 */
const LETTER = 'A-Za-zÀ-ÖØ-öø-ɏ';
const NAME_WORD = new RegExp(`^[${LETTER}](?:[${LETTER}'’-]*[${LETTER}])?$`);
const LETTERS = new RegExp(`[${LETTER}]`, 'g');

const isNameWord = (word: string) => NAME_WORD.test(word) && (word.match(LETTERS)?.length ?? 0) >= 2;

export function isPlausibleSignerName(name: string) {
  return name.split(/\s+/).filter(isNameWord).length >= 2;
}

/** Beside the field while what is typed does not read as a name and a surname. */
export const SIGNER_NAME_INVALID = 'Escribe nombre y apellido de quien firma, como Ana Pérez.';
