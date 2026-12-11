import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StationsPanel from './StationsPanel';
import { createStation, listStations, updateStation } from '../../services/stationCatalogService';

vi.mock('../../services/stationCatalogService', async importOriginal => ({
  ...(await importOriginal()),
  listStations: vi.fn(), createStation: vi.fn(), updateStation: vi.fn(),
}));

const airport = id => ({ id, iataCode: 'PUJ', icaoCode: 'MDPC', name: 'Punta Cana International Airport', city: 'Punta Cana',
  countryCode: 'DO' });
const puj = { id: 'st-puj', code: 'PUJ', name: 'Punta Cana', ianaTimeZone: 'America/Santo_Domingo', isActive: true, hasHistory: true,
  airport: airport('ap-puj'), version: 'v-puj' };
const sdq = { id: 'st-sdq', code: 'SDQ', name: 'AVIAM Santo Domingo', ianaTimeZone: 'America/Santo_Domingo', isActive: true,
  hasHistory: false, airport: { ...airport('ap-sdq'), iataCode: 'SDQ', icaoCode: 'MDSD', name: 'Las Américas', city: 'Santo Domingo' },
  version: 'v-sdq' };
const miami = { id: 'ap-mia', iataCode: 'MIA', icaoCode: 'KMIA', name: 'Miami International Airport', city: 'Miami', countryCode: 'US' };
// The time zone of a station (10-dic): an exact Combobox, found by its name, its city or its offset.
const zoneField = (scope, name) => within(scope).getByRole('combobox', { name });
const failure = (status, code) => Object.assign(new Error('The station is in use.'), { status, code, title: 'The station is in use.' });

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('creates a station on a new airport, and on a known one without typing its data again', async () => {
  const user = userEvent.setup();
  listStations.mockResolvedValue({ stations: [puj], availableAirports: [miami] });
  createStation.mockResolvedValueOnce(sdq).mockResolvedValueOnce({ ...sdq, id: 'st-mia', code: 'MIA' });
  render(<StationsPanel />);
  const form = await screen.findByRole('form', { name: 'Nueva estación' });
  fireEvent.change(within(form).getByLabelText('Código IATA'), { target: { value: 'sdq' } });
  fireEvent.change(within(form).getByLabelText('Nombre'), { target: { value: 'AVIAM Santo Domingo' } });
  fireEvent.change(within(form).getByLabelText('Código OACI'), { target: { value: 'mdsd' } });
  fireEvent.change(within(form).getByLabelText('Nombre del aeropuerto'), { target: { value: 'Las Américas' } });
  fireEvent.change(within(form).getByLabelText('Ciudad'), { target: { value: 'Santo Domingo' } });
  fireEvent.change(within(form).getByLabelText('País (ISO, 2 letras)'), { target: { value: 'do' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Crear estación' }));
  expect(await screen.findByText(/Estación SDQ creada/)).toBeInTheDocument();
  expect(createStation).toHaveBeenCalledWith({ code: 'SDQ', name: 'AVIAM Santo Domingo', ianaTimeZone: 'America/Santo_Domingo',
    airportIcaoCode: 'MDSD', airportName: 'Las Américas', airportCity: 'Santo Domingo', airportCountryCode: 'DO' },
  expect.stringMatching(/^[0-9a-f-]{36}$/));

  fireEvent.change(within(form).getByLabelText('Código IATA'), { target: { value: 'MIA' } });
  expect(within(form).getByText(/Aeropuerto registrado: Miami International Airport \(KMIA\)/)).toBeInTheDocument();
  expect(within(form).queryByLabelText('Código OACI')).not.toBeInTheDocument();
  fireEvent.change(within(form).getByLabelText('Nombre'), { target: { value: 'AVIAM Miami' } });
  // The city finds the zone; Enter takes the only one.
  const zone = zoneField(form, 'Zona horaria (IANA)');
  await user.clear(zone);
  await user.type(zone, 'new york');
  await user.keyboard('{Enter}');
  expect(zone).toHaveValue('America/New_York');
  fireEvent.click(within(form).getByRole('button', { name: 'Crear estación' }));
  await waitFor(() => expect(createStation).toHaveBeenCalledTimes(2));
  expect(createStation.mock.calls[1][0]).toEqual({ code: 'MIA', name: 'AVIAM Miami', ianaTimeZone: 'America/New_York' });
});

it('keeps the time zone of a station with history and explains why a station in use stays active', async () => {
  listStations.mockResolvedValue({ stations: [puj, sdq], availableAirports: [] });
  updateStation.mockRejectedValueOnce(failure(409, 'station_in_use')).mockResolvedValueOnce({ ...sdq, isActive: false });
  render(<StationsPanel />);
  const list = await screen.findByRole('region', { name: 'Estaciones registradas' });
  expect(zoneField(list, 'Zona horaria de PUJ')).toBeDisabled();
  expect(zoneField(list, 'Zona horaria de PUJ')).toHaveValue('America/Santo_Domingo');
  expect(zoneField(list, 'Zona horaria de PUJ')).toHaveAccessibleDescription('Con historial: la zona horaria no cambia.');
  expect(zoneField(list, 'Zona horaria de SDQ')).toBeEnabled();

  fireEvent.click(within(list).getByLabelText('Estación PUJ activa'));
  fireEvent.click(within(list).getByRole('button', { name: 'Guardar' }));
  expect(await screen.findByText(/vuelos sin terminar, turnos programados o coberturas abiertas/)).toBeInTheDocument();
  expect(screen.queryByText('The station is in use.')).not.toBeInTheDocument();
  expect(updateStation).toHaveBeenCalledWith('st-puj', { name: 'Punta Cana', ianaTimeZone: 'America/Santo_Domingo', isActive: false,
    expectedVersion: 'v-puj' }, expect.any(String));
  await waitFor(() => expect(listStations).toHaveBeenCalledTimes(2));

  fireEvent.click(within(await screen.findByRole('region', { name: 'Estaciones registradas' })).getByLabelText('Estación SDQ activa'));
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  expect(await screen.findByText('Estación SDQ desactivada.')).toBeInTheDocument();
});

it('shows the loading, empty, unauthorized and recoverable error states', async () => {
  listStations.mockResolvedValueOnce({ stations: [], availableAirports: [] });
  render(<StationsPanel />);
  expect(screen.getByRole('status')).toHaveTextContent('Cargando estaciones…');
  expect(await screen.findByText(/Aún no hay estaciones/)).toBeInTheDocument();
  cleanup();

  listStations.mockRejectedValueOnce(failure(403, 'forbidden'));
  render(<StationsPanel />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Solo el superadministrador gestiona las estaciones.');
  expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
  cleanup();

  listStations.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({ stations: [puj], availableAirports: [] });
  render(<StationsPanel />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Revise la conexión');
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByRole('region', { name: 'Estaciones registradas' })).toHaveTextContent('PUJ');
});

it('takes only a zone of the list: a text that names none waits on its field, and never reaches the API', async () => {
  const user = userEvent.setup();
  listStations.mockResolvedValue({ stations: [], availableAirports: [miami] });
  createStation.mockResolvedValue({ ...sdq, id: 'st-mia', code: 'MIA' });
  render(<StationsPanel />);
  const form = await screen.findByRole('form', { name: 'Nueva estación' });
  fireEvent.change(within(form).getByLabelText('Código IATA'), { target: { value: 'MIA' } });
  fireEvent.change(within(form).getByLabelText('Nombre'), { target: { value: 'AVIAM Miami' } });
  const zone = zoneField(form, 'Zona horaria (IANA)');
  expect(zone).toHaveValue('America/Santo_Domingo');
  // Free text, as the datalist took before 10-dic, is no zone: the field says so, as usted, and the station waits.
  await user.clear(zone);
  await user.type(zone, 'Marte/Olympus');
  await user.tab();
  expect(zone).toHaveValue('Marte/Olympus');
  expect(zone).toHaveAccessibleDescription('Elija una opción de la lista.');
  await user.click(within(form).getByRole('button', { name: 'Crear estación' }));
  expect(createStation).not.toHaveBeenCalled();
  expect(zone).toHaveFocus();
  // The usual zones lead the list, under their heading, each with its offset now.
  await user.clear(zone);
  await user.click(zone);
  const listbox = screen.getByRole('listbox', { name: 'Zona horaria (IANA)' });
  expect(within(listbox).getAllByRole('option')[0]).toHaveAccessibleName('America/Santo_Domingo UTC−4');
  expect(document.getElementById(within(listbox).getAllByRole('group')[0].getAttribute('aria-labelledby')))
    .toHaveTextContent('Zonas habituales');
  // The exact name of a city, left with Tab, is its zone.
  await user.type(zone, 'Santo Domingo');
  await user.tab();
  expect(zone).toHaveValue('America/Santo_Domingo');
  await user.click(within(form).getByRole('button', { name: 'Crear estación' }));
  await waitFor(() => expect(createStation).toHaveBeenCalledWith({ code: 'MIA', name: 'AVIAM Miami',
    ianaTimeZone: 'America/Santo_Domingo' }, expect.any(String)));
});

it('says why a station waits on its zone even once the field dropped its own message, and announces it required', async () => {
  const user = userEvent.setup();
  listStations.mockResolvedValue({ stations: [sdq], availableAirports: [miami] });
  render(<StationsPanel />);
  const form = await screen.findByRole('form', { name: 'Nueva estación' });
  fireEvent.change(within(form).getByLabelText('Código IATA'), { target: { value: 'MIA' } });
  fireEvent.change(within(form).getByLabelText('Nombre'), { target: { value: 'AVIAM Miami' } });
  const zone = zoneField(form, 'Zona horaria (IANA)');
  // Required, as the input it replaced was, without the asterisk the panel's other fields lack.
  expect(zone).toHaveAttribute('aria-required', 'true');
  expect(screen.queryByText('*')).not.toBeInTheDocument();
  // A text that names no zone, left; the list opened again and closed with Esc: the text and its message go, the
  // field holds no zone, and it still says so. «Crear estación» waits there.
  await user.clear(zone);
  await user.type(zone, 'Marte/Olympus');
  await user.tab();
  expect(zone).toHaveAccessibleDescription('Elija una opción de la lista.');
  await user.click(zone);
  await user.keyboard('{Escape}');
  expect(zone).toHaveValue('');
  expect(zone).toHaveAccessibleDescription('Elija una zona horaria de la lista.');
  expect(zone).toHaveAttribute('aria-invalid', 'true');
  await user.click(within(form).getByRole('button', { name: 'Crear estación' }));
  expect(createStation).not.toHaveBeenCalled();
  expect(zone).toHaveFocus();

  // A row: a rejected text emptied and left says the same, and its «Guardar» waits on the field.
  const list = screen.getByRole('region', { name: 'Estaciones registradas' });
  const rowZone = zoneField(list, 'Zona horaria de SDQ');
  await user.clear(rowZone);
  await user.type(rowZone, 'Nueva York');
  await user.tab();
  await user.clear(rowZone);
  await user.tab();
  expect(rowZone).toHaveValue('');
  expect(rowZone).toHaveAccessibleDescription('Elija una zona horaria de la lista.');
  await user.click(within(list).getByRole('button', { name: 'Guardar' }));
  expect(updateStation).not.toHaveBeenCalled();
  expect(rowZone).toHaveFocus();
});

it('shows the zone a station keeps even when the list lacks it, and saves a row only with a zone of the list', async () => {
  const user = userEvent.setup();
  const legacy = { ...sdq, ianaTimeZone: 'US/Eastern' };
  listStations.mockResolvedValue({ stations: [legacy], availableAirports: [] });
  updateStation.mockResolvedValue({ ...legacy, ianaTimeZone: 'America/New_York' });
  render(<StationsPanel />);
  const list = await screen.findByRole('region', { name: 'Estaciones registradas' });
  const zone = zoneField(list, 'Zona horaria de SDQ');
  expect(zone).toHaveValue('US/Eastern');
  await user.clear(zone);
  await user.type(zone, 'Nueva York');
  await user.tab();
  expect(zone).toHaveAccessibleDescription('Elija una opción de la lista.');
  await user.click(within(list).getByRole('button', { name: 'Guardar' }));
  expect(updateStation).not.toHaveBeenCalled();
  expect(zone).toHaveFocus();
  await user.clear(zone);
  await user.type(zone, 'america/new_york');
  await user.tab();
  await user.click(within(list).getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(updateStation).toHaveBeenCalledWith('st-sdq', { name: 'AVIAM Santo Domingo',
    ianaTimeZone: 'America/New_York', isActive: true, expectedVersion: 'v-sdq' }, expect.any(String)));
});

it('finds a zone by its offset now, typed with the hyphen of a keyboard, and takes the one the arrows are on', async () => {
  const user = userEvent.setup();
  listStations.mockResolvedValue({ stations: [], availableAirports: [] });
  render(<StationsPanel />);
  const form = await screen.findByRole('form', { name: 'Nueva estación' });
  const zone = zoneField(form, 'Zona horaria (IANA)');
  await user.clear(zone);
  // «utc-4» finds every zone whose offset today is UTC−4 (the list writes a minus sign), Santo Domingo first.
  await user.type(zone, 'utc-4');
  const found = within(screen.getByRole('listbox', { name: 'Zona horaria (IANA)' })).getAllByRole('option');
  expect(found.length).toBeGreaterThan(1);
  expect(found[0]).toHaveAccessibleName('America/Santo_Domingo UTC−4');
  expect(found.every(option => option.textContent.endsWith('UTC−4'))).toBe(true);
  // Several zones match: Enter takes none of them; the arrows choose one.
  await user.keyboard('{Enter}');
  expect(zone).toHaveAccessibleDescription(`${found.length} opciones coinciden con «utc-4»: elija una de la lista.`);
  await user.keyboard('{ArrowDown}{Enter}');
  expect(zone).toHaveValue('America/Santo_Domingo');
  expect(zone).not.toHaveAttribute('aria-invalid');
});
