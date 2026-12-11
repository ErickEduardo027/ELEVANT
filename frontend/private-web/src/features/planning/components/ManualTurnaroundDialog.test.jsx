import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ManualTurnaroundDialog from './ManualTurnaroundDialog';
import { createCharterAirline, createManualTurnaround, getManualTurnaroundOptions } from '../../../services/planningService';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';

vi.mock('../../../services/planningService', () => ({
  getManualTurnaroundOptions: vi.fn(),
  createManualTurnaround: vi.fn(),
  createCharterAirline: vi.fn(),
}));

const stationId = '20000000-0000-7000-8000-000000000003';
const airlineId = '20000000-0000-7000-8000-000000000010';
const standA01 = { id: '20000000-0000-7000-8000-000000000005', code: 'A01', terminal: { id: '20000000-0000-7000-8000-000000000004', code: 'A', name: 'Terminal A' } };
const standB03 = { id: '20000000-0000-7000-8000-000000000006', code: 'B03', terminal: { id: '20000000-0000-7000-8000-000000000007', code: 'B', name: 'Terminal B' } };
const options = {
  station: { id: stationId, code: 'PUJ', name: 'Punta Cana', ianaTimeZone: 'America/Santo_Domingo' },
  date: '2026-09-26',
  stationAirport: { id: '20000000-0000-7000-8000-000000000001', iataCode: 'PUJ', icaoCode: 'MDPC', name: 'Punta Cana' },
  airlines: [{ id: airlineId, iataCode: 'EV', name: 'Elevant Demo' }],
  airports: [
    { id: '20000000-0000-7000-8000-000000000002', iataCode: 'MIA', icaoCode: 'KMIA', name: 'Miami' },
    { id: '20000000-0000-7000-8000-000000000001', iataCode: 'PUJ', icaoCode: 'MDPC', name: 'Punta Cana' },
    { id: '20000000-0000-7000-8000-000000000008', iataCode: 'JFK', icaoCode: 'KJFK', name: 'Nueva York JFK' },
  ],
  stands: [standA01],
};
const b738 = { id: '20000000-0000-7000-8000-000000000020', icaoCode: 'B738', iataCode: '73H', manufacturer: 'Boeing',
  model: '737-800', sizeCategory: 'Narrowbody' };

const failure = (status, problemCode = null) => Object.assign(new Error('refused'),
  { status, code: status === 409 ? 'manual-conflict' : 'request', problemCode });

beforeEach(() => {
  vi.clearAllMocks();
  resetLanguageForTests();
  vi.mocked(getManualTurnaroundOptions).mockResolvedValue(options);
  vi.mocked(createManualTurnaround).mockResolvedValue({ turnaroundId: '70000000-0000-4000-8000-000000000001', operationCode: 'MAN-TEST', replayed: false });
});

function renderDialog(props = {}) {
  const onCreated = vi.fn();
  const onClose = vi.fn();
  render(<ManualTurnaroundDialog stationId={stationId} initialDate="2026-09-26"
    onCreated={onCreated} onClose={onClose} {...props} />);
  return { onCreated, onClose };
}

const arrivalField = () => screen.getByLabelText('Llegada programada (hora local de PUJ)');
const departureField = () => screen.getByLabelText('Salida programada (hora local de PUJ)');
const createButton = () => screen.getByRole('button', { name: 'Crear vuelo' });
/** The reasons written beside a disabled button (OccButton `disabledReason`). */
const reasonsOf = button => document.getElementById(button.getAttribute('aria-describedby'))?.textContent ?? '';
/** The error OccField writes under a control and names in its `aria-describedby`. */
const errorOf = control => (control.getAttribute('aria-describedby') ?? '').split(' ')
  .map(id => document.getElementById(id)).find(node => node?.hasAttribute('data-occ-field-error'))?.textContent ?? '';
/** The options of the station and the date were read: the hours name the station and its zone. */
const loaded = () => screen.findByText(/hora local de PUJ \(America\/Santo_Domingo\)/);

/** Opens an exact list and chooses one of its options. */
async function pick(name, option) {
  await userEvent.click(screen.getByRole('combobox', { name }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

async function fillForm({ arrival = '2026-09-26T13:00', departure = '2026-09-26T15:00' } = {}) {
  await loaded();
  await pick('Aerolínea contratada', 'Elevant Demo · EV');
  await pick('Posición de estacionamiento', 'A1 · Terminal A');
  await pick('Origen de llegada', 'MIA · Miami');
  await pick('Destino de salida', 'MIA · Miami');
  await userEvent.type(screen.getByLabelText('Vuelo de llegada'), 'EV 311');
  await userEvent.type(screen.getByLabelText('Vuelo de salida'), 'EV 312');
  fireEvent.change(arrivalField(), { target: { value: arrival } });
  fireEvent.change(departureField(), { target: { value: departure } });
}

describe('ManualTurnaroundDialog', () => {
  it('creates a contract-covered flight from the station local time and reports its operation date (3-N19)', async () => {
    const { onCreated } = renderDialog();
    // The dialog opens on its first field, the operational date.
    expect(screen.getByLabelText('Fecha operativa')).toHaveFocus();
    await fillForm();
    expect(screen.getByText(/hora local de PUJ \(America\/Santo_Domingo\); se guardan en UTC/)).toBeInTheDocument();
    expect(createButton()).toBeEnabled();
    await userEvent.click(createButton());

    await waitFor(() => expect(createManualTurnaround).toHaveBeenCalledTimes(1));
    // 13:00 and 15:00 in Punta Cana (UTC-4) are 17:00 and 19:00 UTC; the numbers travel as the server writes them.
    expect(createManualTurnaround).toHaveBeenCalledWith({
      turnaroundId: expect.stringMatching(/^[0-9a-f-]{36}$/), stationId, airlineId, standId: standA01.id,
      operationDate: '2026-09-26',
      arrivalFlightNumber: 'EV311', arrivalOriginIata: 'MIA', arrivalScheduledAt: '2026-09-26T17:00:00.000Z',
      departureFlightNumber: 'EV312', departureDestinationIata: 'MIA', departureScheduledAt: '2026-09-26T19:00:00.000Z',
      charter: false, aircraftTypeId: null,
    }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('2026-09-26', 'MAN-TEST'));
  });

  it("names each stand by the code the map draws, the seed's A01 as A1, finds it by either code and sends its id (N27)", async () => {
    vi.mocked(getManualTurnaroundOptions).mockResolvedValue({ ...options, stands: [standB03, standA01] });
    renderDialog();
    await fillForm();
    const stands = screen.getByRole('combobox', { name: 'Posición de estacionamiento' });
    await userEvent.click(stands);
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['A1 · Terminal A', 'B3 · Terminal B']);
    expect(screen.getByRole('option', { name: 'A1 · Terminal A' })).toHaveAttribute('data-value', standA01.id);
    expect(screen.queryByRole('option', { name: /A01|B03/ })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');

    await userEvent.clear(stands);
    await userEvent.type(stands, 'B03{Enter}');
    expect(stands).toHaveValue('B3 · Terminal B');
    await userEvent.click(createButton());
    await waitFor(() => expect(createManualTurnaround).toHaveBeenCalledWith(
      expect.objectContaining({ standId: standB03.id }), expect.anything()));
  });

  it('says why «Crear vuelo» waits: the options, then each field still missing, by name', async () => {
    let answer;
    vi.mocked(getManualTurnaroundOptions).mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
    renderDialog();

    expect(createButton()).toBeDisabled();
    expect(reasonsOf(createButton())).toBe('Espere: se están cargando las aerolíneas, las posiciones y los aeropuertos.');
    await act(async () => answer(options));
    await loaded();

    expect(reasonsOf(createButton())).toBe('Falta indicar la aerolínea, la posición, el vuelo de llegada, el origen de '
      + 'llegada, el vuelo de salida, el destino de salida, la llegada programada y la salida programada.');
    await pick('Aerolínea contratada', 'Elevant Demo · EV');
    await pick('Posición de estacionamiento', 'A1 · Terminal A');
    await userEvent.type(screen.getByLabelText('Vuelo de llegada'), 'EV 311');
    expect(reasonsOf(createButton())).toBe('Falta indicar el origen de llegada, el vuelo de salida, el destino de salida, '
      + 'la llegada programada y la salida programada.');

    // A field left empty says so under itself too.
    await userEvent.click(screen.getByLabelText('Vuelo de salida'));
    await userEvent.tab();
    expect(errorOf(screen.getByLabelText('Vuelo de salida'))).toBe('Escriba el número de vuelo.');

    // Without a date there are no options to read: the date is what the button waits for.
    fireEvent.change(screen.getByLabelText('Fecha operativa'), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText('Fecha operativa'));
    expect(errorOf(screen.getByLabelText('Fecha operativa'))).toBe('Indique la fecha operativa.');
    expect(reasonsOf(createButton())).toBe('Falta indicar la fecha operativa.');
    await userEvent.click(createButton());
    expect(createManualTurnaround).not.toHaveBeenCalled();
  });

  it('never says the options are loading for a date that was cleared while they loaded', async () => {
    vi.mocked(getManualTurnaroundOptions).mockReturnValueOnce(new Promise(() => {}));
    renderDialog();
    expect(screen.getByText('Consultando contratos y aeropuertos…')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Fecha operativa'), { target: { value: '' } });
    expect(screen.queryByText('Consultando contratos y aeropuertos…')).not.toBeInTheDocument();
    expect(reasonsOf(createButton())).toBe('Falta indicar la fecha operativa.');
    fireEvent.change(screen.getByLabelText('Fecha operativa'), { target: { value: '2026-09-27' } });
    await loaded();
    expect(getManualTurnaroundOptions).toHaveBeenLastCalledWith(stationId, '2026-09-27', expect.anything());
    expect(reasonsOf(createButton())).toMatch(/^Falta indicar la aerolínea, la posición/);
  });

  it('refuses an arrival on another local day than the operational date, and takes one late in the evening', async () => {
    renderDialog();
    await fillForm({ arrival: '2026-09-27T01:00', departure: '2026-09-27T03:00' });

    expect(errorOf(arrivalField())).toBe('La llegada es el 27/09/2026 y la fecha operativa, el 26/09/2026: deben '
      + 'coincidir, porque la fecha operativa es el día local de la llegada.');
    expect(createButton()).toBeDisabled();
    expect(reasonsOf(createButton())).toBe('Corrija la llegada o la fecha operativa: deben ser el mismo día.');

    // 21:00 in Punta Cana is already the 27th in UTC, and still the 26th there: the server's operational day.
    fireEvent.change(arrivalField(), { target: { value: '2026-09-26T21:00' } });
    fireEvent.change(departureField(), { target: { value: '2026-09-26T23:30' } });
    expect(errorOf(arrivalField())).toBe('');
    await userEvent.click(createButton());
    await waitFor(() => expect(createManualTurnaround).toHaveBeenCalledWith(expect.objectContaining({
      operationDate: '2026-09-26', arrivalScheduledAt: '2026-09-27T01:00:00.000Z',
      departureScheduledAt: '2026-09-27T03:30:00.000Z',
    }), expect.anything()));
  });

  it('moves the operational date to the arrival and reads that date options', async () => {
    renderDialog();
    await fillForm({ arrival: '2026-09-27T10:00', departure: '2026-09-27T11:30' });
    expect(reasonsOf(createButton())).toBe('Corrija la llegada o la fecha operativa: deben ser el mismo día.');

    fireEvent.change(screen.getByLabelText('Fecha operativa'), { target: { value: '2026-09-27' } });
    await waitFor(() => expect(getManualTurnaroundOptions).toHaveBeenLastCalledWith(stationId, '2026-09-27', expect.anything()));
    await waitFor(() => expect(createButton()).toBeEnabled());
    expect(errorOf(arrivalField())).toBe('');
    await userEvent.click(createButton());
    await waitFor(() => expect(createManualTurnaround).toHaveBeenCalledWith(expect.objectContaining({
      operationDate: '2026-09-27', arrivalScheduledAt: '2026-09-27T14:00:00.000Z' }), expect.anything()));
  });

  it('says in the field what the server refuses in a flight number, and names the field beside the button', async () => {
    renderDialog();
    await loaded();
    const number = screen.getByLabelText('Vuelo de llegada');

    // A short or empty number waits until the field is left: typing its first letter raises nothing.
    await userEvent.type(number, 'E');
    expect(errorOf(number)).toBe('');
    await userEvent.tab();
    expect(errorOf(number)).toBe('El número de vuelo lleva al menos 2 letras o números.');
    expect(reasonsOf(createButton())).toContain('Corrija el vuelo de llegada: solo letras y números, de 2 a 16.');
    await userEvent.clear(number);
    expect(errorOf(number)).toBe('Escriba el número de vuelo.');

    await fillForm();
    expect(createButton()).toBeEnabled();
    await userEvent.clear(number);
    await userEvent.type(number, 'EV-311');
    expect(errorOf(number)).toBe('Use solo letras y números (por ejemplo EV 311); los espacios no cuentan.');
    expect(reasonsOf(createButton())).toBe('Corrija el vuelo de llegada: solo letras y números, de 2 a 16.');

    await userEvent.clear(number);
    // 17 letters and digits: one more than the server takes.
    await userEvent.type(number, 'EV311122223333444');
    expect(errorOf(number)).toBe('El número de vuelo lleva como máximo 16 letras y números, sin contar los espacios.');
    expect(createButton()).toBeDisabled();
    await userEvent.click(createButton());
    expect(createManualTurnaround).not.toHaveBeenCalled();
  });

  it('refuses a departure at or before the arrival, or more than 24 hours after it', async () => {
    renderDialog();
    await fillForm({ departure: '2026-09-26T13:00' });

    expect(errorOf(departureField())).toMatch(/^La salida debe ser posterior a la llegada \(26\/09\/2026,? 13:00\)\.$/);
    expect(reasonsOf(createButton())).toBe('Corrija las horas: la salida va después de la llegada.');

    fireEvent.change(departureField(), { target: { value: '2026-09-27T14:00' } });
    expect(errorOf(departureField())).toBe('La salida queda 25 h después de la llegada: como máximo pueden pasar 24 horas.');
    expect(reasonsOf(createButton())).toBe('Corrija las horas: entre la llegada y la salida pasan más de 24 horas.');

    fireEvent.change(departureField(), { target: { value: '2026-09-27T13:00' } });
    expect(errorOf(departureField())).toBe('');
    await userEvent.click(createButton());
    await waitFor(() => expect(createManualTurnaround).toHaveBeenCalledWith(expect.objectContaining({
      departureScheduledAt: '2026-09-27T17:00:00.000Z' }), expect.anything()));
  });

  it("chooses the airports in an exact list that leaves out the station's own", async () => {
    renderDialog();
    await fillForm();
    const origin = screen.getByRole('combobox', { name: 'Origen de llegada' });

    await userEvent.click(origin);
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['MIA · Miami', 'JFK · Nueva York JFK']);
    await userEvent.keyboard('{Escape}');

    await userEvent.clear(origin);
    await userEvent.type(origin, 'XYZ');
    await userEvent.tab();
    expect(errorOf(origin)).toBe('Elige una opción de la lista.');
    expect(reasonsOf(createButton())).toBe('Falta indicar el origen de llegada.');

    await userEvent.clear(origin);
    await userEvent.type(origin, 'KJFK{Enter}');
    expect(origin).toHaveValue('JFK · Nueva York JFK');
    await userEvent.click(createButton());
    await waitFor(() => expect(createManualTurnaround).toHaveBeenCalledWith(expect.objectContaining({
      arrivalOriginIata: 'JFK', departureDestinationIata: 'MIA' }), expect.anything()));
  });

  it('names the stand and the hours of a flight refused without a code, and reads the options again', async () => {
    vi.mocked(createManualTurnaround).mockRejectedValueOnce(failure(409));
    vi.mocked(getManualTurnaroundOptions).mockResolvedValueOnce(options).mockResolvedValue({ ...options, stands: [standB03] });
    renderDialog();
    await fillForm();
    await userEvent.click(createButton());

    expect(await screen.findByText(/^No se creó el vuelo/)).toHaveTextContent('No se creó el vuelo en la posición A1 '
      + 'de 13:00 a 15:00: otro vuelo puede ocupar esa posición en ese horario, o cambiaron el contrato de la aerolínea o '
      + 'las posiciones de la estación. Actualizamos las opciones: elija otra posición u otro horario y revise la aerolínea.');
    await waitFor(() => expect(getManualTurnaroundOptions).toHaveBeenCalledTimes(2));
    // The stand the station no longer lists is pointed out, never sent.
    const stands = screen.getByRole('combobox', { name: 'Posición de estacionamiento' });
    await waitFor(() => expect(errorOf(stands)).toBe('La posición elegida ya no está activa en esta estación: elija otra.'));
    expect(reasonsOf(createButton())).toBe('Elija de nuevo la posición: la opción elegida ya no está en la lista.');

    await pick('Posición de estacionamiento', 'B3 · Terminal B');
    await userEvent.click(createButton());
    await waitFor(() => expect(createManualTurnaround).toHaveBeenCalledTimes(2));
    expect(vi.mocked(createManualTurnaround).mock.calls[1][0].standId).toBe(standB03.id);
  });

  it('explains a flight already planned that day instead of a generic conflict (3-A)', async () => {
    vi.mocked(createManualTurnaround).mockRejectedValueOnce(failure(409, 'flight_already_planned'));
    renderDialog();
    await fillForm();
    await userEvent.click(createButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('Ese vuelo ya está planificado ese día.');
  });

  it('explains every other refusal, and asks to repeat the same data only when that can help', async () => {
    renderDialog();
    await fillForm();
    const cases = [
      [failure(404), 'La estación o la aerolínea ya no está disponible para usted. Actualizamos las opciones: revise la aerolínea e intente de nuevo.'],
      [failure(400), 'El servidor no aceptó los datos del vuelo. Revise los números de vuelo, los aeropuertos y las horas e intente de nuevo.'],
      [failure(429), 'El servidor recibió demasiadas solicitudes. Espere unos segundos e intente de nuevo con los mismos datos.'],
      [failure(503), 'Falló el servidor; no es su conexión. No se pudo confirmar el vuelo: reintente con los mismos datos para '
        + 'comprobar si quedó creado. Si sigue, avise a soporte.'],
      [Object.assign(failure(504), { traceId: '00-4bf92f35-01' }), 'Falló el servidor; no es su conexión. No se pudo confirmar '
        + 'el vuelo: reintente con los mismos datos para comprobar si quedó creado. Si sigue, avise a soporte. Referencia '
        + 'para soporte: 00-4bf92f35-01.'],
      [failure(422), 'El servidor no aceptó la solicitud. Cierre y abra de nuevo «Nuevo vuelo» e intente otra vez; si sigue, avise a soporte.'],
      [failure(401), 'La sesión terminó. Inicie sesión nuevamente.'],
      [failure(403), 'Ya no tiene permiso para crear vuelos en esta estación.'],
      [new Error('network unavailable'), 'No se pudo confirmar el vuelo: no llegó la respuesta del servidor. Reintente con '
        + 'los mismos datos para comprobar si quedó creado.'],
    ];
    for (const [error, message] of cases) {
      vi.mocked(createManualTurnaround).mockRejectedValueOnce(error);
      await waitFor(() => expect(createButton()).toBeEnabled());
      await userEvent.click(createButton());
      expect(await screen.findByText(message)).toHaveAttribute('role', 'alert');
    }
    // The 404 read the options again; the others did not.
    expect(getManualTurnaroundOptions).toHaveBeenCalledTimes(2);
  });

  it('registers the minimal carrier of a charter and selects it (3-N21)', async () => {
    const charterId = '20000000-0000-7000-8000-000000000030';
    const charterOptions = { ...options, charterAirlines: [] };
    vi.mocked(getManualTurnaroundOptions)
      .mockResolvedValueOnce(charterOptions)
      .mockResolvedValue({ ...charterOptions, charterAirlines: [{ id: charterId, iataCode: '9Z', name: 'Sky High Charter' }] });
    vi.mocked(createCharterAirline).mockResolvedValue({ id: charterId, icaoCode: 'SHC', iataCode: '9Z', name: 'Sky High Charter' });
    renderDialog();
    await loaded();

    await userEvent.click(screen.getByLabelText('Vuelo charter (aerolínea sin contrato)'));
    expect(screen.getByText(/dé de alta la aerolínea aquí mismo/, { selector: 'p:not([data-occ-disabled-reason])' }))
      .toBeInTheDocument();
    expect(reasonsOf(createButton())).toContain('No hay aerolíneas activas sin contrato: dé de alta la aerolínea aquí mismo.');
    await userEvent.click(screen.getByRole('button', { name: '¿No está la aerolínea? Darla de alta' }));
    const form = screen.getByRole('group', { name: 'Alta mínima de aerolínea charter' });
    await userEvent.type(within(form).getByLabelText('Nombre de la aerolínea'), 'Sky High Charter');
    await userEvent.type(within(form).getByLabelText('Código OACI (3 letras)'), 'shc');
    await userEvent.type(within(form).getByLabelText('Código IATA (opcional)'), '9z');
    await userEvent.click(within(form).getByRole('button', { name: 'Dar de alta' }));

    await waitFor(() => expect(createCharterAirline).toHaveBeenCalledWith(
      { name: 'Sky High Charter', icaoCode: 'SHC', iataCode: '9Z' }, expect.stringMatching(/^[0-9a-f-]{36}$/)));
    expect(await screen.findByText('Aerolínea Sky High Charter dada de alta y seleccionada.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Aerolínea charter' })).toHaveValue('Sky High Charter · 9Z'));
    expect(createManualTurnaround).not.toHaveBeenCalled();
  });

  it('selects a charter carrier already registered with that code instead of duplicating it (3-N21)', async () => {
    const charterId = '20000000-0000-7000-8000-000000000031';
    vi.mocked(getManualTurnaroundOptions).mockResolvedValue({ ...options,
      charterAirlines: [{ id: charterId, iataCode: '9Z', name: 'Sky High Charter' }] });
    vi.mocked(createCharterAirline).mockRejectedValue(Object.assign(new Error('in use'), { status: 409, code: 'airline_code_in_use' }));
    renderDialog();
    await loaded();

    await userEvent.click(screen.getByLabelText('Vuelo charter (aerolínea sin contrato)'));
    await userEvent.click(screen.getByRole('button', { name: '¿No está la aerolínea? Darla de alta' }));
    const form = screen.getByRole('group', { name: 'Alta mínima de aerolínea charter' });
    await userEvent.type(within(form).getByLabelText('Nombre de la aerolínea'), 'Otra Charter');
    await userEvent.type(within(form).getByLabelText('Código OACI (3 letras)'), 'SHC');
    await userEvent.type(within(form).getByLabelText('Código IATA (opcional)'), '9Z');
    await userEvent.click(within(form).getByRole('button', { name: 'Dar de alta' }));

    expect(await screen.findByText('Esa aerolínea ya estaba registrada: se seleccionó.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Aerolínea charter' })).toHaveValue('Sky High Charter · 9Z');
  });

  it('explains an invalid charter carrier by its code', async () => {
    vi.mocked(getManualTurnaroundOptions).mockResolvedValue({ ...options, charterAirlines: [] });
    vi.mocked(createCharterAirline).mockRejectedValue(Object.assign(new Error('invalid'), { status: 400, code: 'invalid_charter_airline' }));
    renderDialog();
    await loaded();

    await userEvent.click(screen.getByLabelText('Vuelo charter (aerolínea sin contrato)'));
    await userEvent.click(screen.getByRole('button', { name: '¿No está la aerolínea? Darla de alta' }));
    const form = screen.getByRole('group', { name: 'Alta mínima de aerolínea charter' });
    await userEvent.type(within(form).getByLabelText('Código OACI (3 letras)'), 'S1{Enter}');

    expect(await within(form).findByRole('alert')).toHaveTextContent('el código OACI de 3 letras');
    expect(createManualTurnaround).not.toHaveBeenCalled();
  });

  it('reads a lost answer of the charter carrier as no answer, not as wrong data, and keeps its key', async () => {
    vi.mocked(getManualTurnaroundOptions).mockResolvedValue({ ...options, charterAirlines: [] });
    // A body the client refuses, then an answer that never came, then a server failure with its reference.
    vi.mocked(createCharterAirline)
      .mockRejectedValueOnce(Object.assign(new Error('invalid_charter_airline'), { status: 400, code: 'invalid_charter_airline' }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValue(Object.assign(new Error('HTTP 503'), { status: 503, traceId: '00-4bf92f35-01' }));
    renderDialog();
    await loaded();
    await userEvent.click(screen.getByLabelText('Vuelo charter (aerolínea sin contrato)'));
    await userEvent.click(screen.getByRole('button', { name: '¿No está la aerolínea? Darla de alta' }));
    const form = screen.getByRole('group', { name: 'Alta mínima de aerolínea charter' });
    const register = within(form).getByRole('button', { name: 'Dar de alta' });
    await userEvent.type(within(form).getByLabelText('Nombre de la aerolínea'), 'Sky High Charter');
    await userEvent.type(within(form).getByLabelText('Código OACI (3 letras)'), 'SH');
    await userEvent.click(register);
    expect(await within(form).findByRole('alert')).toHaveTextContent('el código OACI de 3 letras');

    await userEvent.type(within(form).getByLabelText('Código OACI (3 letras)'), 'C');
    await userEvent.click(register);
    expect(await within(form).findByRole('alert')).toHaveTextContent('No se pudo confirmar el alta: no llegó la respuesta '
      + 'del servidor.');
    await userEvent.click(register);
    await waitFor(() => expect(createCharterAirline).toHaveBeenCalledTimes(3));
    expect((await within(form).findByRole('alert')).textContent).toBe('Falló el servidor; no es su conexión. No se pudo '
      + 'confirmar el alta: reintente con los mismos datos, la aerolínea no se registra dos veces. Si sigue, avise a soporte. '
      + 'Referencia para soporte: 00-4bf92f35-01.');
    const keys = vi.mocked(createCharterAirline).mock.calls.map(([, key]) => key);
    expect(keys[2]).toBe(keys[1]);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('retries an uncertain write with the same UUID and changes it after an edit', async () => {
    vi.mocked(createManualTurnaround).mockRejectedValue(new Error('network unavailable'));
    renderDialog();
    await fillForm();
    await userEvent.click(createButton());
    await screen.findByRole('alert');
    await userEvent.click(createButton());
    await waitFor(() => expect(createManualTurnaround).toHaveBeenCalledTimes(2));
    const first = vi.mocked(createManualTurnaround).mock.calls[0][0].turnaroundId;
    expect(vi.mocked(createManualTurnaround).mock.calls[1][0].turnaroundId).toBe(first);

    await userEvent.type(screen.getByLabelText('Vuelo de salida'), '9');
    await userEvent.click(createButton());
    await waitFor(() => expect(createManualTurnaround).toHaveBeenCalledTimes(3));
    expect(vi.mocked(createManualTurnaround).mock.calls[2][0].turnaroundId).not.toBe(first);
  });

  it('gives the flight its aircraft type once and explains a type that is no longer available (2-A)', async () => {
    vi.mocked(getManualTurnaroundOptions).mockResolvedValueOnce({ ...options, aircraftTypes: [b738] })
      .mockResolvedValue({ ...options, aircraftTypes: [] });
    vi.mocked(createManualTurnaround).mockRejectedValueOnce(failure(409, 'aircraft_type_unavailable'));
    renderDialog();
    await fillForm();
    const type = screen.getByRole('combobox', { name: 'Tipo de avión' });
    expect(type).toHaveValue('');
    expect(type).toHaveAttribute('placeholder', 'Sin tipo de avión');
    await userEvent.type(type, '73H{Enter}');
    expect(type).toHaveValue('Boeing 737-800 · B738');
    await userEvent.click(createButton());
    expect(await screen.findByText(/^El tipo de avión ya no está disponible/)).toHaveTextContent(
      'El tipo de avión ya no está disponible. Elija otro o deje el vuelo sin tipo.');
    expect(createManualTurnaround).toHaveBeenCalledWith(expect.objectContaining({ aircraftTypeId: b738.id }), expect.anything());

    // The options read again no longer list it: the field says so and nothing is sent until it changes.
    await waitFor(() => expect(errorOf(type)).toBe('El tipo de avión elegido ya no está disponible: elija otro o deje el campo vacío.'));
    expect(reasonsOf(createButton())).toBe('Elija de nuevo el tipo de avión: la opción elegida ya no está en la lista.');
    await userEvent.click(screen.getByRole('button', { name: 'Borrar la selección de Tipo de avión' }));
    expect(errorOf(type)).toBe('');
    await userEvent.click(createButton());
    await waitFor(() => expect(createManualTurnaround).toHaveBeenCalledTimes(2));
    expect(vi.mocked(createManualTurnaround).mock.calls[1][0]).toMatchObject({ aircraftTypeId: null });
  });

  it('explains that a narrow-body stand does not take the wide-body type chosen (ADR-0030)', async () => {
    const typeId = '20000000-0000-7000-8000-000000000021';
    vi.mocked(getManualTurnaroundOptions).mockResolvedValue({ ...options, aircraftTypes: [{ id: typeId, icaoCode: 'A333',
      iataCode: '333', manufacturer: 'Airbus', model: 'A330-300', sizeCategory: 'Widebody' }] });
    vi.mocked(createManualTurnaround).mockRejectedValueOnce(failure(409, 'stand_unavailable'));
    renderDialog();
    await fillForm();
    await pick('Tipo de avión', 'Airbus A330-300 · A333');
    await userEvent.click(createButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('La posición solo admite aviones de fuselaje estrecho.');
  });

  it('points out an airline the options of another date no longer list', async () => {
    vi.mocked(getManualTurnaroundOptions).mockResolvedValueOnce(options).mockResolvedValue({ ...options,
      date: '2026-09-27', airlines: [{ id: '20000000-0000-7000-8000-000000000011', iataCode: 'XA', name: 'Otra Aerolínea' }] });
    renderDialog();
    await fillForm({ arrival: '2026-09-27T13:00', departure: '2026-09-27T15:00' });

    fireEvent.change(screen.getByLabelText('Fecha operativa'), { target: { value: '2026-09-27' } });
    const airline = screen.getByRole('combobox', { name: 'Aerolínea contratada' });
    await waitFor(() => expect(errorOf(airline)).toBe('La aerolínea elegida ya no está en la lista de esta fecha: elija otra.'));
    expect(reasonsOf(createButton())).toBe('Elija de nuevo la aerolínea: la opción elegida ya no está en la lista.');

    await pick('Aerolínea contratada', 'Otra Aerolínea · XA');
    await userEvent.click(createButton());
    await waitFor(() => expect(createManualTurnaround).toHaveBeenCalledWith(expect.objectContaining({
      airlineId: '20000000-0000-7000-8000-000000000011', operationDate: '2026-09-27' }), expect.anything()));
  });

  it('shows a real empty state when no airline has a valid station contract', async () => {
    vi.mocked(getManualTurnaroundOptions).mockResolvedValue({ ...options, airlines: [] });
    renderDialog();

    expect(await screen.findByText('No hay aerolíneas con contrato vigente para esta fecha y estación.',
      { selector: '[role="status"]' })).toBeInTheDocument();
    expect(createButton()).toBeDisabled();
    expect(reasonsOf(createButton())).toContain('No hay aerolíneas con contrato vigente para esta fecha y estación.');
    expect(reasonsOf(createButton())).not.toContain('la aerolínea,');
  });

  it('says why it waits when the options could not be read, and reads them again on demand', async () => {
    vi.mocked(getManualTurnaroundOptions).mockRejectedValueOnce(failure(503)).mockResolvedValue(options);
    renderDialog();

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar las opciones del vuelo.');
    expect(reasonsOf(createButton())).toContain('No se pudieron cargar las opciones del vuelo: use «Reintentar».');
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await loaded();
    expect(reasonsOf(createButton())).toMatch(/^Falta indicar la aerolínea/);
  });

  it('closes with Escape, and an open list takes the first Escape', async () => {
    const { onClose } = renderDialog();
    await loaded();
    await userEvent.click(screen.getByRole('combobox', { name: 'Aerolínea contratada' }));
    expect(screen.getByRole('option', { name: 'Elevant Demo · EV' })).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('speaks English inside a translated scope', async () => {
    resetLanguageForTests('en');
    render(<LanguageScope><ManualTurnaroundDialog stationId={stationId} initialDate="2026-09-26" onCreated={vi.fn()}
      onClose={vi.fn()} /></LanguageScope>);
    const departure = await screen.findByLabelText('Scheduled departure (PUJ local time)');

    fireEvent.change(screen.getByLabelText('Scheduled arrival (PUJ local time)'), { target: { value: '2026-09-27T13:00' } });
    fireEvent.change(departure, { target: { value: '2026-09-27T12:00' } });
    expect(errorOf(departure)).toMatch(/^The departure must come after the arrival \(09\/27\/2026,? 13:00\)\.$/);
    expect(errorOf(screen.getByLabelText('Scheduled arrival (PUJ local time)'))).toMatch(/^The arrival is on 09\/27\/2026 /);
    const reasons = reasonsOf(screen.getByRole('button', { name: 'Create flight' }));
    expect(reasons).toContain('Still missing: the airline, the stand, the arrival flight,');
    expect(reasons).toContain('Fix the times: the departure comes after the arrival.');
    expect(reasons).toContain('Fix the arrival or the operational date: they must be the same day.');
  });
});
