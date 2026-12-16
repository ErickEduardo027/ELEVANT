/**
 * The people of a list in the order Gestión Humana reads them (16-dic): alphabetically by the name the list shows,
 * accents and case ignored, and by employee number between two equal names. The API orders by employee number; the
 * screen sorts a copy and never changes what the server sends.
 */
export function sortByName(items, nameOf) {
  return [...(items ?? [])].sort((first, second) =>
    String(nameOf(first) ?? '').localeCompare(String(nameOf(second) ?? ''), 'es', { sensitivity: 'base' })
    || String(first.employeeNumber ?? '').localeCompare(String(second.employeeNumber ?? ''), 'es', { numeric: true }));
}
