/**
 * CN-77(a): the airline representative signs with a name and a surname, as ELEVANT checks it
 * (`OperationDocumentRules.IsPlausibleSignerName`): at least two words of letters, of two or more each, such as
 * «Ana Pérez» or «José de la Cruz». «erdgdfg», as one Service Order of run 4 was signed, is not one. A word may join
 * with a hyphen or an apostrophe («Pérez-Gómez», «O'Neil»); other words, such as an initial, may go beside them.
 * Letters are the Latin ones with their accents; ELEVANT accepts any letter, so on letters it never refuses what
 * passes here. Words part on any space; the name is sent with `normalizeSignerName`, so a non-breaking space or a tab a
 * paste or autocorrect left between the words reaches ELEVANT as a plain space, the separator it splits on.
 */
const LETTER = 'A-Za-zÀ-ÖØ-öø-ɏ';
const NAME_WORD = new RegExp(`^[${LETTER}](?:[${LETTER}'’-]*[${LETTER}])?$`);
const LETTERS = new RegExp(`[${LETTER}]`, 'g');

const isNameWord = (word: string) => NAME_WORD.test(word) && (word.match(LETTERS)?.length ?? 0) >= 2;

/** The name as it is sent: every run of spaces, tabs or non-breaking spaces is one plain space, none at the ends. */
export function normalizeSignerName(name: string) {
  return name.replace(/\s+/g, ' ').trim();
}

export function isPlausibleSignerName(name: string) {
  return normalizeSignerName(name).split(' ').filter(isNameWord).length >= 2;
}

/** Beside the field while what is typed does not read as a name and a surname. */
export const SIGNER_NAME_INVALID = 'Escribe nombre y apellido de quien firma, como Ana Pérez.';
