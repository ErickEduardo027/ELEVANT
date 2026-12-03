import { describe, expect, it } from 'vitest';
import { airportCityName } from './airportCityNames';

describe('airportCityName (CN-72)', () => {
  it('names in Spanish the cities the provider wrote in English', () => {
    expect([
      ['HAV', 'Havana'], ['MEX', 'Mexico City'], ['NLU', 'Mexico City'], ['GUA', 'Guatemala City'],
      ['JFK', 'New York'], ['LGW', 'London'], ['FRA', 'Frankfurt-am-Main'], ['ORY', 'Paris'], ['MUC', 'Munich'],
      ['PRG', 'Prague'], ['WAW', 'Warsaw'], ['PHL', 'Philadelphia'], ['ZRH', 'Zurich'],
    ].map(([iataCode, city]) => airportCityName({ iataCode, city }))).toEqual([
      'La Habana', 'Ciudad de México', 'Ciudad de México', 'Ciudad de Guatemala', 'Nueva York', 'Londres',
      'Fráncfort del Meno', 'París', 'Múnich', 'Praga', 'Varsovia', 'Filadelfia', 'Zúrich',
    ]);
  });

  it('ignores the case and the spaces of the code and of the stored name', () => {
    expect(airportCityName({ iataCode: ' hav ', city: ' HAVANA ' })).toBe('La Habana');
  });

  it('keeps a city without a common Spanish name, a homonym elsewhere and a name someone already changed', () => {
    expect(airportCityName({ iataCode: 'MIA', city: 'Miami' })).toBe('Miami');
    expect(airportCityName({ iataCode: 'BOG', city: 'Bogotá' })).toBe('Bogotá');
    // YXU is London, Ontario.
    expect(airportCityName({ iataCode: 'YXU', city: 'London' })).toBe('London');
    expect(airportCityName({ iataCode: 'HAV', city: 'Habana (José Martí)' })).toBe('Habana (José Martí)');
    expect(airportCityName({ iataCode: 'PUJ', city: 'Punta Cana' })).toBe('Punta Cana');
  });
});
