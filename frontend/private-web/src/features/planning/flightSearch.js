// The free-text search of OCC's flight lists: Planificación (usePlanningFilters.js) and «Importar vuelos»
// (ProviderFlightsDialog.jsx) find a flight by what each shows of it (16-dic).

/** A text as the search compares it: lower case and without accents, so «Bávaro» is found by «bavaro». */
export function searchText(value) {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase() : '';
}

/**
 * Whether `values` (the texts a flight shows: number, airline, type, airports, registration…) hold every word of
 * `query`, in any of them and in any order: «copa 738» finds Copa's Boeing 737-800. An empty query finds everything.
 */
export function matchesSearch(values, query) {
  const words = searchText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = values.map(searchText).join(' ');
  return words.every(word => haystack.includes(word));
}
