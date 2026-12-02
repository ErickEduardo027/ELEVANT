/**
 * CN-72: the Spanish name of an airport's city, for the lists of the demo flight. The airports the flight feed learns
 * keep the city as the provider wrote it, in English («Havana», «Mexico City», «Frankfurt-am-Main»), and the server
 * returns it as it is stored. The list translates only the cities it knows, by the airport's IATA code and only while
 * the stored name is still the provider's English one: a city someone already renamed, a city with no common Spanish
 * name (Miami, Toronto) or a homonym elsewhere (YXU is London, Ontario) keeps its stored name.
 */
const SPANISH_CITY = {
  AMS: [['Amsterdam'], 'Ámsterdam'],
  CAP: [['Cap Haitien', 'Cap-Haitien', 'Cap-Haïtien'], 'Cabo Haitiano'],
  CDG: [['Paris'], 'París'],
  ORY: [['Paris'], 'París'],
  FRA: [['Frankfurt-am-Main', 'Frankfurt am Main', 'Frankfurt'], 'Fráncfort del Meno'],
  GUA: [['Guatemala City'], 'Ciudad de Guatemala'],
  HAV: [['Havana'], 'La Habana'],
  JFK: [['New York'], 'Nueva York'],
  LGA: [['New York'], 'Nueva York'],
  LGW: [['London'], 'Londres'],
  LHR: [['London'], 'Londres'],
  MEX: [['Mexico City'], 'Ciudad de México'],
  NLU: [['Mexico City'], 'Ciudad de México'],
  MUC: [['Munich'], 'Múnich'],
  MXP: [['Milan'], 'Milán'],
  NAS: [['Nassau'], 'Nasáu'],
  PHL: [['Philadelphia'], 'Filadelfia'],
  PRG: [['Prague'], 'Praga'],
  STL: [['Saint Louis', 'St. Louis', 'St Louis'], 'San Luis'],
  WAW: [['Warsaw'], 'Varsovia'],
  ZRH: [['Zurich'], 'Zúrich'],
};

const normalized = text => String(text ?? '').trim().toLocaleLowerCase('en');

/** The city of `airport` ({ iataCode, city }) as the demo flight lists name it. */
export function airportCityName({ iataCode, city } = {}) {
  const entry = SPANISH_CITY[String(iataCode ?? '').trim().toUpperCase()];
  if (!entry) return city;
  const [english, spanish] = entry;
  return english.some(name => normalized(name) === normalized(city)) ? spanish : city;
}
