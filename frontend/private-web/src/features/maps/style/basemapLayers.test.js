import { createExpression, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';
import { WORLD_COUNTRY_LABELS_MAX_ZOOM, WORLD_LABEL_COUNTRIES, basemapLayers } from './basemapLayers';
import { buildOccStyle } from './occStyle';
import { WORLD_LABELS_MAX_ZOOM } from './referenceLayers';

// MON-05 (corrida 4 en el VPS, 2 de diciembre de 2026, noc/mon/shots/wo-1440d-world.png): on the globe of Monitoreo at
// zoom 1.7 the base map still wrote far countries and seas: Groenlandia, Islandia, Reino Unido, Marruecos, Mauritania,
// Burkina Faso, Liberia, Brasil, Perú, Bolivia, Paraguay, Argentina, «Mar de Labrador».
const labelOf = id => basemapLayers().baseLabels.find(layer => layer.id === id);
function textAt(id, zoom, properties) {
  const parsed = createExpression(labelOf(id).layout['text-field'], `layers.${id}.layout.text-field`);
  expect(parsed.result).toBe('success');
  return parsed.value.evaluate({ zoom }, { type: 1, properties });
}
const country = (iso, name) => ({ class: 'country', iso_a2: iso, name, 'name:es': name });

describe('MON-05: the globe names only the countries and seas of the operation', () => {
  it('hides far countries below the world zoom and keeps the Caribbean, North and Central America and the north of South America', () => {
    const near = [['DO', 'República Dominicana'], ['US', 'Estados Unidos'], ['CA', 'Canadá'], ['MX', 'México'],
      ['PA', 'Panamá'], ['CU', 'Cuba'], ['PR', 'Puerto Rico'], ['CO', 'Colombia'], ['VE', 'Venezuela'], ['GY', 'Guyana'], ['EC', 'Ecuador']];
    const far = [['GL', 'Groenlandia'], ['IS', 'Islandia'], ['GB', 'Reino Unido'], ['MA', 'Marruecos'], ['MR', 'Mauritania'],
      ['BF', 'Burkina Faso'], ['LR', 'Liberia'], ['BR', 'Brasil'], ['PE', 'Perú'], ['BO', 'Bolivia'], ['PY', 'Paraguay'], ['AR', 'Argentina']];
    for (const [iso, name] of near) expect(textAt('base-label-country', 1.7, country(iso, name)), iso).toBe(name);
    for (const [iso, name] of far) expect(textAt('base-label-country', 1.7, country(iso, name)), iso).toBe('');
    // A country without its code is not named from afar either.
    expect(textAt('base-label-country', 1.7, { class: 'country', name: 'Somewhere' })).toBe('');
  });

  it('names every country again from the world-label zoom on', () => {
    expect(WORLD_COUNTRY_LABELS_MAX_ZOOM).toBe(WORLD_LABELS_MAX_ZOOM);
    for (const [iso, name] of [['BR', 'Brasil'], ['GB', 'Reino Unido'], ['DO', 'República Dominicana']]) {
      expect(textAt('base-label-country', WORLD_COUNTRY_LABELS_MAX_ZOOM, country(iso, name)), iso).toBe(name);
      expect(textAt('base-label-country', 6, country(iso, name)), iso).toBe(name);
    }
  });

  it('keeps the oceans, the Caribbean Sea and the Gulf of Mexico from afar, and hides far seas', () => {
    expect(textAt('base-label-water', 1.7, { class: 'ocean', name: 'Atlantic Ocean', 'name:es': 'Océano Atlántico' })).toBe('Océano Atlántico');
    expect(textAt('base-label-water', 1.7, { class: 'sea', name: 'Caribbean Sea', 'name:en': 'Caribbean Sea', 'name:es': 'Mar Caribe' })).toBe('Mar Caribe');
    expect(textAt('base-label-water', 1.7, { class: 'sea', name: 'Gulf of Mexico', 'name:es': 'Golfo de México' })).toBe('Golfo de México');
    expect(textAt('base-label-water', 1.7, { class: 'sea', name: 'Labrador Sea', 'name:en': 'Labrador Sea', 'name:es': 'Mar de Labrador' })).toBe('');
    expect(textAt('base-label-water', 5, { class: 'sea', name: 'Labrador Sea', 'name:es': 'Mar de Labrador' })).toBe('Mar de Labrador');
    expect(textAt('base-label-water', 8, { class: 'lake', name: 'Lago Enriquillo' })).toBe('Lago Enriquillo');
  });

  it('lists each country once, by a two-letter code, and the style stays valid', () => {
    expect(new Set(WORLD_LABEL_COUNTRIES).size).toBe(WORLD_LABEL_COUNTRIES.length);
    for (const iso of WORLD_LABEL_COUNTRIES) expect(iso).toMatch(/^[A-Z]{2}$/);
    expect(validateStyleMin(buildOccStyle({ theme: 'dark' }))).toEqual([]);
  });
});
