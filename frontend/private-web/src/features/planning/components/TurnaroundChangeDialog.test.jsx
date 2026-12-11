import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TurnaroundChangeDialog from './TurnaroundChangeDialog';
import {
  changeTurnaroundStatus,
  getManualTurnaroundOptions,
  getTurnaround,
  rescheduleTurnaround,
} from '../../../services/planningService';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';

vi.mock('../../../services/planningService', () => ({
  getTurnaround: vi.fn(),
  rescheduleTurnaround: vi.fn(),
  changeTurnaroundStatus: vi.fn(),
  getManualTurnaroundOptions: vi.fn(),
}));

const turnaroundId = '70000000-0000-4000-8000-000000000001';
const stationId = '20000000-0000-7000-8000-000000000003';
const standB03 = { id: '20000000-0000-7000-8000-000000000006', code: 'B03', terminal: { id: 't-b', code: 'B', name: 'Terminal B' } };
const standA01 = { id: '20000000-0000-7000-8000-000000000005', code: 'A01', terminal: { id: 't-a', code: 'A', name: 'Terminal A' } };
const a320 = { id: '20000000-0000-7000-8000-000000000020', icaoCode: 'A320', iataCode: '320', manufacturer: 'Airbus', model: 'A320-200', sizeCategory: 'Narrowbody' };
const b738 = { id: '20000000-0000-7000-8000-000000000021', icaoCode: 'B738', iataCode: '73H', manufacturer: 'Boeing', model: '737-800', sizeCategory: 'Narrowbody' };
const MIA = { id: 'airport-mia', iataCode: 'MIA', icaoCode: 'KMIA', name: 'Miami' };
const PUJ = { id: 'airport-puj', iataCode: 'PUJ', icaoCode: 'MDPC', name: 'Punta Cana' };
const JFK = { id: 'airport-jfk', iataCode: 'JFK', icaoCode: 'KJFK', name: 'Nueva York JFK' };

function detail(version = 'v1', overrides = {}) {
  return {
    turnaround: {
      station: { id: stationId, code: 'PUJ', name: 'Punta Cana', ianaTimeZone: 'America/Santo_Domingo' },
      turnaround: {
        id: turnaroundId, operationCode: 'PUJ-20261105-001', operationDate: '2026-11-05', status: 'Confirmed',
        airline: { id: 'airline', iataCode: 'EV', icaoCode: 'EVA', name: 'Elevant Demo' },
        aircraft: { ...a320, registration: null }, stand: standB03,
        arrival: { id: 'leg-a', flightNumber: 'EV311', origin: MIA, destination: PUJ, scheduledAt: '2026-11-05T17:00:00.000Z' },
        departure: { id: 'leg-d', flightNumber: 'EV312', origin: PUJ, destination: MIA, scheduledAt: '2026-11-05T18:30:00.000Z' },
        operation: null, agents: [], equipment: [], services: [],
      },
      version, isCharter: false, allowedActions: ['reschedule', 'cancel', 'divert'], ...overrides,
    },
    etag: `"${version}"`,
  };
}

const options = {
  station: { id: stationId, code: 'PUJ', name: 'Punta Cana', ianaTimeZone: 'America/Santo_Domingo' },
  date: '2026-11-05', stationAirport: PUJ, airlines: [], charterAirlines: [], airports: [MIA, PUJ, JFK],
  stands: [standA01, standB03], aircraftTypes: [a320, b738],
};

const problem = (status, code, reasons = []) => Object.assign(new Error(code), { status, code, reasons });

const arrivalField = () => screen.getByLabelText('Llegada programada (hora local de PUJ)');
const departureField = () => screen.getByLabelText('Salida programada (hora local de PUJ)');
const saveButton = () => screen.getByRole('button', { name: 'Guardar cambios' });
/** The reasons written beside a disabled button (OccButton `disabledReason`). */
const reasonsOf = button => document.getElementById(button.getAttribute('aria-describedby'))?.textContent ?? '';
/** The error OccField writes under a control and names in its `aria-describedby`. */
const errorOf = control => (control.getAttribute('aria-describedby') ?? '').split(' ')
  .map(id => document.getElementById(id)).find(node => node?.hasAttribute('data-occ-field-error'))?.textContent ?? '';

beforeEach(() => {
  vi.clearAllMocks();
  resetLanguageForTests();
  vi.mocked(getTurnaround).mockResolvedValue(detail());
  vi.mocked(getManualTurnaroundOptions).mockResolvedValue(options);
  vi.mocked(rescheduleTurnaround).mockResolvedValue(detail('v2'));
  vi.mocked(changeTurnaroundStatus).mockResolvedValue(detail('v2', { allowedActions: [] }));
});

function renderDialog(mode) {
  const onChanged = vi.fn();
  const onClose = vi.fn();
  render(<TurnaroundChangeDialog turnaroundId={turnaroundId} mode={mode} onChanged={onChanged} onClose={onClose} />);
  return { onChanged, onClose };
}

/** «Editar vuelo» read, with its catalog, and a reason typed. */
async function openReschedule(reason = 'La aerolínea retrasó el vuelo una hora.') {
  const rendered = renderDialog('reschedule');
  await screen.findByRole('option', { name: 'A1 · Terminal A' });
  if (reason) await userEvent.type(screen.getByLabelText('Motivo'), reason);
  return rendered;
}

describe('TurnaroundChangeDialog (3-A, 3-N19)', () => {
  it('prefills «Editar vuelo» in the station local time and sends the change in UTC with its ETag', async () => {
    const { onChanged } = renderDialog('reschedule');

    const arrival = await screen.findByLabelText('Llegada programada (hora local de PUJ)');
    expect(arrival).toHaveValue('2026-11-05T13:00');
    expect(departureField()).toHaveValue('2026-11-05T14:30');
    // Each stand by the code the map draws (N27): the seed's A01 and B03 are A1 and B3.
    await screen.findByRole('option', { name: 'A1 · Terminal A' });
    expect(screen.getByRole('option', { name: 'Mantener la posición actual (B3)' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /A01|B03/ })).not.toBeInTheDocument();
    // The airports are chosen in an exact list, which shows the flight's own.
    expect(screen.getByRole('combobox', { name: 'Origen de llegada' })).toHaveValue('MIA · Miami');
    expect(screen.getByRole('combobox', { name: 'Destino de salida' })).toHaveValue('MIA · Miami');

    fireEvent.change(arrival, { target: { value: '2026-11-05T14:00' } });
    fireEvent.change(departureField(), { target: { value: '2026-11-05T15:30' } });
    await userEvent.selectOptions(screen.getByLabelText('Posición'), standA01.id);
    await userEvent.selectOptions(screen.getByLabelText('Tipo de avión'), b738.id);
    await userEvent.type(screen.getByLabelText('Motivo'), 'La aerolínea retrasó el vuelo una hora.');
    await userEvent.click(saveButton());

    await waitFor(() => expect(rescheduleTurnaround).toHaveBeenCalledTimes(1));
    expect(rescheduleTurnaround).toHaveBeenCalledWith(turnaroundId, {
      arrivalFlightNumber: 'EV311', arrivalOriginIata: 'MIA', arrivalScheduledAt: '2026-11-05T18:00:00.000Z',
      departureFlightNumber: 'EV312', departureDestinationIata: 'MIA', departureScheduledAt: '2026-11-05T19:30:00.000Z',
      standId: standA01.id, aircraftTypeId: b738.id, reason: 'La aerolínea retrasó el vuelo una hora.',
    }, { ifMatch: '"v1"', idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(onChanged).toHaveBeenCalledWith('reschedule', 'PUJ-20261105-001');
  });

  it('keeps the stand and the type when they are not changed, and refuses a departure before the arrival in its field', async () => {
    await openReschedule('Corrección del horario publicado.');

    fireEvent.change(departureField(), { target: { value: '2026-11-05T12:00' } });
    expect(errorOf(departureField())).toMatch(/^La salida debe ser posterior a la llegada \(05\/11\/2026,? 13:00\)\.$/);
    expect(departureField()).toHaveAttribute('aria-invalid', 'true');
    expect(saveButton()).toBeDisabled();
    expect(reasonsOf(saveButton())).toBe('Corrija las horas: la salida va después de la llegada.');
    await userEvent.click(saveButton());
    expect(rescheduleTurnaround).not.toHaveBeenCalled();

    fireEvent.change(departureField(), { target: { value: '2026-11-05T16:00' } });
    expect(errorOf(departureField())).toBe('');
    await userEvent.click(saveButton());
    await waitFor(() => expect(rescheduleTurnaround).toHaveBeenCalledTimes(1));
    expect(rescheduleTurnaround.mock.calls[0][1]).toMatchObject({ standId: null, aircraftTypeId: null,
      departureScheduledAt: '2026-11-05T20:00:00.000Z' });
  });

  it('refuses a departure more than 24 hours after the arrival, saying how long it would be', async () => {
    await openReschedule();

    fireEvent.change(departureField(), { target: { value: '2026-11-06T15:00' } });
    expect(errorOf(departureField()))
      .toBe('La salida queda 26 h después de la llegada: como máximo pueden pasar 24 horas.');
    expect(reasonsOf(saveButton())).toBe('Corrija las horas: entre la llegada y la salida pasan más de 24 horas.');

    // Exactly 24 hours is what the server still takes.
    fireEvent.change(departureField(), { target: { value: '2026-11-06T13:00' } });
    expect(errorOf(departureField())).toBe('');
    expect(saveButton()).toBeEnabled();
  });

  it('says in the field what the server refuses in a flight number, and names the field beside the button', async () => {
    await openReschedule();
    const number = screen.getByLabelText('Vuelo de llegada');

    await userEvent.clear(number);
    await userEvent.type(number, 'EV-311');
    expect(errorOf(number)).toBe('Use solo letras y números (por ejemplo EV 311); los espacios no cuentan.');
    expect(reasonsOf(saveButton())).toBe('Corrija el vuelo de llegada: solo letras y números, de 2 a 16.');

    // A short or empty number waits until the field is left: typing its first letter raises nothing.
    await userEvent.clear(number);
    await userEvent.type(number, 'E');
    expect(errorOf(number)).toBe('');
    await userEvent.tab();
    expect(errorOf(number)).toBe('El número de vuelo lleva al menos 2 letras o números.');
    await userEvent.clear(number);
    expect(errorOf(number)).toBe('Escriba el número de vuelo.');
    expect(reasonsOf(saveButton())).toBe('Falta indicar el vuelo de llegada.');

    await userEvent.type(number, 'ABCDEFGHIJKLMNOPQ');
    expect(errorOf(number)).toBe('El número de vuelo lleva como máximo 16 letras y números, sin contar los espacios.');

    // Spaces do not count, and the number travels as the server writes it.
    await userEvent.clear(number);
    await userEvent.type(number, 'ev 411');
    expect(errorOf(number)).toBe('');
    await userEvent.click(saveButton());
    await waitFor(() => expect(rescheduleTurnaround).toHaveBeenCalledTimes(1));
    expect(rescheduleTurnaround.mock.calls[0][1].arrivalFlightNumber).toBe('EV411');
  });

  it('chooses the airports in an exact list of the station catalog, never the station itself', async () => {
    await openReschedule();
    const origin = screen.getByRole('combobox', { name: 'Origen de llegada' });

    await userEvent.click(origin);
    expect(screen.getByRole('option', { name: /JFK · Nueva York JFK/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /PUJ/ })).not.toBeInTheDocument();

    // A text that names no airport is never sent: the field says so and the button waits for one.
    await userEvent.clear(origin);
    await userEvent.type(origin, 'XYZ');
    await userEvent.tab();
    expect(errorOf(origin)).toBe('Elige una opción de la lista.');
    expect(reasonsOf(saveButton())).toBe('Falta indicar el origen de llegada.');

    // The ICAO code finds it too.
    await userEvent.clear(origin);
    await userEvent.type(origin, 'KJFK{Enter}');
    expect(origin).toHaveValue('JFK · Nueva York JFK');
    // The destination is chosen the same way, by its IATA code or its name.
    const destination = screen.getByRole('combobox', { name: 'Destino de salida' });
    await userEvent.clear(destination);
    await userEvent.type(destination, 'nueva york{Enter}');
    expect(destination).toHaveValue('JFK · Nueva York JFK');
    await userEvent.click(saveButton());
    await waitFor(() => expect(rescheduleTurnaround).toHaveBeenCalledTimes(1));
    expect(rescheduleTurnaround.mock.calls[0][1]).toMatchObject({ arrivalOriginIata: 'JFK', departureDestinationIata: 'JFK' });
  });

  it('points out a missing time once the field is left, and leaves the order of the times unjudged without it', async () => {
    await openReschedule();

    fireEvent.change(arrivalField(), { target: { value: '' } });
    expect(errorOf(arrivalField())).toBe('');
    expect(reasonsOf(saveButton())).toBe('Falta indicar la llegada programada.');
    fireEvent.blur(arrivalField());
    expect(errorOf(arrivalField())).toBe('Indique la fecha y la hora.');
    // One error a field: without an arrival the departure is not said to come before it.
    expect(errorOf(departureField())).toBe('');
    await userEvent.click(saveButton());
    expect(rescheduleTurnaround).not.toHaveBeenCalled();
  });

  it("keeps the flight's airports when the catalog could not be read, and reads it again on demand", async () => {
    vi.mocked(getManualTurnaroundOptions).mockRejectedValueOnce(problem(503)).mockResolvedValueOnce(options);
    renderDialog('reschedule');

    expect(await screen.findByText(/No se pudo cargar la lista de aeropuertos, posiciones y tipos de avión/))
      .toBeInTheDocument();
    const origin = screen.getByRole('combobox', { name: 'Origen de llegada' });
    expect(origin).toHaveValue('MIA · Miami');
    await userEvent.click(origin);
    expect(screen.getByRole('option', { name: /MIA · Miami/ })).toHaveTextContent('El actual del vuelo');
    expect(screen.queryByRole('option', { name: /JFK/ })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');

    await userEvent.click(screen.getByRole('button', { name: 'Volver a cargar la lista' }));
    await screen.findByRole('option', { name: 'A1 · Terminal A' });
    await userEvent.click(origin);
    expect(screen.getByRole('option', { name: /JFK · Nueva York JFK/ })).toBeInTheDocument();
    expect(getManualTurnaroundOptions).toHaveBeenCalledTimes(2);
  });

  it('does not save a change that changes nothing, and says so', async () => {
    await openReschedule();

    expect(saveButton()).toBeDisabled();
    expect(reasonsOf(saveButton())).toBe('No hay cambios que guardar: modifique algún dato del vuelo.');
    // The same number written otherwise is the same flight.
    await userEvent.clear(screen.getByLabelText('Vuelo de salida'));
    await userEvent.type(screen.getByLabelText('Vuelo de salida'), 'ev 312');
    expect(reasonsOf(saveButton())).toBe('No hay cambios que guardar: modifique algún dato del vuelo.');

    await userEvent.selectOptions(screen.getByLabelText('Tipo de avión'), b738.id);
    expect(saveButton()).toBeEnabled();
  });

  it('says which operational day a moved arrival takes the flight to, and its contract', async () => {
    await openReschedule();

    fireEvent.change(arrivalField(), { target: { value: '2026-11-06T01:00' } });
    fireEvent.change(departureField(), { target: { value: '2026-11-06T02:30' } });
    expect(screen.getByText('La llegada queda el 06/11/2026: el vuelo pasa a ese día operativo y toma el contrato de '
      + 'la aerolínea vigente ese día.')).toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  it('says only the new day for a charter, which has no contract', async () => {
    vi.mocked(getTurnaround).mockResolvedValue(detail('v1', { isCharter: true }));
    await openReschedule();

    fireEvent.change(arrivalField(), { target: { value: '2026-11-04T22:00' } });
    expect(screen.getByText('La llegada queda el 04/11/2026: el vuelo pasa a ese día operativo.')).toBeInTheDocument();
  });

  it('cancels with the reason it requires', async () => {
    const { onChanged } = renderDialog('cancel');
    const reason = await screen.findByLabelText('Motivo');
    const confirm = () => screen.getByRole('button', { name: 'Confirmar cancelación' });

    expect(reasonsOf(confirm())).toBe('Escriba el motivo (entre 5 y 500 caracteres).');
    await userEvent.type(reason, 'No');
    await userEvent.tab();
    expect(errorOf(reason)).toBe('El motivo lleva al menos 5 caracteres; ahora tiene 2.');
    expect(confirm()).toBeDisabled();
    await userEvent.click(confirm());
    expect(changeTurnaroundStatus).not.toHaveBeenCalled();

    await userEvent.clear(reason);
    expect(errorOf(reason)).toBe('Escriba el motivo.');
    await userEvent.type(reason, 'La aerolínea canceló el vuelo.');
    await userEvent.click(confirm());
    await waitFor(() => expect(changeTurnaroundStatus).toHaveBeenCalledWith(turnaroundId,
      { outcome: 'Cancelled', reason: 'La aerolínea canceló el vuelo.' },
      { ifMatch: '"v1"', idempotencyKey: expect.any(String) }));
    expect(onChanged).toHaveBeenCalledWith('cancel', 'PUJ-20261105-001');
    expect(getManualTurnaroundOptions).not.toHaveBeenCalled();
  });

  it('marks the flight diverted', async () => {
    const { onChanged } = renderDialog('divert');
    await userEvent.type(await screen.findByLabelText('Motivo'), 'El vuelo se desvió a Santo Domingo.');
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar desvío' }));

    await waitFor(() => expect(changeTurnaroundStatus.mock.calls[0][1]).toEqual(
      { outcome: 'Diverted', reason: 'El vuelo se desvió a Santo Domingo.' }));
    expect(onChanged).toHaveBeenCalledWith('divert', 'PUJ-20261105-001');
  });

  it('explains a flight whose operation started and offers nothing to send', async () => {
    vi.mocked(getTurnaround).mockResolvedValue(detail('v1', { allowedActions: ['correctArrival'] }));
    renderDialog('cancel');

    expect(await screen.findByText(/su operación inició o el vuelo está cerrado/)).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Confirmar cancelación' });
    expect(confirm).toBeDisabled();
    expect(reasonsOf(confirm)).toContain('El vuelo ya no admite este cambio.');
  });

  it('explains the stand and the agent rules the new schedule breaks', async () => {
    vi.mocked(rescheduleTurnaround)
      .mockRejectedValueOnce(problem(409, 'stand_unavailable', ['stand_taken']))
      .mockRejectedValueOnce(problem(409, 'assigned_agent_unavailable', ['shift_not_covering']));
    await openReschedule('La aerolínea retrasó el vuelo.');
    fireEvent.change(departureField(), { target: { value: '2026-11-05T15:00' } });

    await userEvent.click(saveButton());
    expect(await screen.findByText(
      'La posición no está disponible para ese horario. (Otro vuelo ocupa esa posición en ese horario.)')).toHaveAttribute('role', 'alert');
    await waitFor(() => expect(saveButton()).toBeEnabled());

    await userEvent.click(saveButton());
    expect(await screen.findByText(/su turno no cubre el nuevo horario/)).toHaveAttribute('role', 'alert');
  });

  it('explains a number or day another open flight of the airline already has (3-N07)', async () => {
    vi.mocked(rescheduleTurnaround).mockRejectedValueOnce(problem(409, 'flight_already_planned'));
    await openReschedule('Número de vuelo corregido.');
    await userEvent.clear(screen.getByLabelText('Vuelo de llegada'));
    await userEvent.type(screen.getByLabelText('Vuelo de llegada'), 'EV411');

    await userEvent.click(saveButton());
    expect(await screen.findByText('Ese vuelo ya está planificado ese día.')).toHaveAttribute('role', 'alert');
  });

  it('re-reads the flight after a stale version and sends the next attempt with the new ETag', async () => {
    vi.mocked(getTurnaround).mockResolvedValueOnce(detail('v1')).mockResolvedValueOnce(detail('v2'));
    vi.mocked(changeTurnaroundStatus)
      .mockRejectedValueOnce(problem(412, 'version_conflict'))
      .mockResolvedValueOnce(detail('v3', { allowedActions: [] }));
    renderDialog('divert');
    await userEvent.type(await screen.findByLabelText('Motivo'), 'El vuelo se desvió a Santo Domingo.');

    await userEvent.click(screen.getByRole('button', { name: 'Confirmar desvío' }));
    expect(await screen.findByText(/Se actualizó la versión del vuelo/)).toBeInTheDocument();
    expect(screen.getByText(/El vuelo cambió mientras lo revisaba/)).toHaveAttribute('role', 'alert');
    await waitFor(() => expect(getTurnaround).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirmar desvío' })).toBeEnabled());

    await userEvent.click(screen.getByRole('button', { name: 'Confirmar desvío' }));
    await waitFor(() => expect(changeTurnaroundStatus).toHaveBeenCalledTimes(2));
    expect(changeTurnaroundStatus.mock.calls[1][2].ifMatch).toBe('"v2"');
  });

  it('says a 5xx is the server and not the connection, with the reference support looks up (10-dic)', async () => {
    const trace = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
    vi.mocked(changeTurnaroundStatus)
      .mockRejectedValueOnce(Object.assign(problem(500, undefined), { traceId: trace }))
      .mockRejectedValueOnce(problem(503, undefined))
      // fetch rejects with a TypeError when the answer never comes.
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(Object.assign(problem(400, 'invalid_turnaround_change'), { message: 'HTTP 400' }));
    renderDialog('divert');
    await userEvent.type(await screen.findByLabelText('Motivo'), 'El vuelo se desvió a Santo Domingo.');
    const confirm = () => screen.getByRole('button', { name: 'Confirmar desvío' });

    await userEvent.click(confirm());
    const uncertain = 'Falló el servidor; no es su conexión. No se pudo confirmar el cambio: reintente con los mismos datos para '
      + 'comprobar si quedó guardado. Si sigue, avise a soporte.';
    expect((await screen.findByRole('alert')).textContent).toBe(`${uncertain} Referencia para soporte: ${trace}.`);
    await waitFor(() => expect(confirm()).toBeEnabled());
    await userEvent.click(confirm());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(uncertain));
    // Only a call that got no answer asks to check the connection.
    await waitFor(() => expect(confirm()).toBeEnabled());
    await userEvent.click(confirm());
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No se pudo confirmar el cambio: no llegó la '
      + 'respuesta del servidor. Revise la conexión y reintente con los mismos datos para comprobar si quedó guardado.'));
    // The refusal of the server still speaks of the data, and the whole intent used one key.
    await waitFor(() => expect(confirm()).toBeEnabled());
    await userEvent.click(confirm());
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Revise los números de vuelo'));
    expect(new Set(changeTurnaroundStatus.mock.calls.map(([, , headers]) => headers.idempotencyKey)).size).toBe(1);
  });

  it('writes the server failure in English inside a translated scope', async () => {
    resetLanguageForTests('en');
    vi.mocked(changeTurnaroundStatus).mockRejectedValueOnce(Object.assign(problem(502, undefined), { traceId: '0HN7ABCDEF:00000002' }));
    render(<LanguageScope><TurnaroundChangeDialog turnaroundId={turnaroundId} mode="divert" onChanged={vi.fn()}
      onClose={vi.fn()} /></LanguageScope>);
    await userEvent.type(await screen.findByLabelText('Reason'), 'The flight diverted to Santo Domingo.');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm diversion' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The server failed; it is not your connection. The change could '
      + 'not be confirmed: retry with the same data to check whether it was saved. If it persists, tell support. Reference for '
      + 'support: 0HN7ABCDEF:00000002.');
  });

  it('offers to read the flight again when it could not be read, and explains a missing permission', async () => {
    vi.mocked(getTurnaround).mockRejectedValueOnce(Object.assign(problem(503, undefined), { traceId: '00-4bf92f35-01' }))
      .mockResolvedValueOnce(detail());
    const { unmount } = render(<TurnaroundChangeDialog turnaroundId={turnaroundId} mode="cancel" onChanged={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No fue posible consultar el vuelo. Referencia para soporte: '
      + '00-4bf92f35-01.');
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByLabelText('Motivo')).toBeInTheDocument();
    unmount();

    vi.mocked(getTurnaround).mockRejectedValueOnce(problem(403, 'forbidden'));
    renderDialog('cancel');
    expect(await screen.findByRole('alert')).toHaveTextContent('Su acceso no permite cambiar este vuelo.');
    expect(screen.queryByLabelText('Motivo')).not.toBeInTheDocument();
  });

  it('closes with Escape, and an open airport list takes the first Escape', async () => {
    const { onClose } = await openReschedule('');
    await userEvent.click(screen.getByRole('combobox', { name: 'Origen de llegada' }));
    expect(screen.getByRole('option', { name: /JFK/ })).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('option', { name: /JFK/ })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('speaks English inside a translated scope', async () => {
    resetLanguageForTests('en');
    render(<LanguageScope><TurnaroundChangeDialog turnaroundId={turnaroundId} mode="reschedule" onChanged={vi.fn()}
      onClose={vi.fn()} /></LanguageScope>);
    const departure = await screen.findByLabelText('Scheduled departure (PUJ local time)');
    await screen.findByRole('option', { name: 'A1 · Terminal A' });

    fireEvent.change(departure, { target: { value: '2026-11-05T12:00' } });
    expect(errorOf(departure)).toMatch(/^The departure must come after the arrival \(11\/05\/2026,? 13:00\)\.$/);
    expect(reasonsOf(screen.getByRole('button', { name: 'Save changes' })))
      .toContain('Fix the times: the departure comes after the arrival.');
  });
});
