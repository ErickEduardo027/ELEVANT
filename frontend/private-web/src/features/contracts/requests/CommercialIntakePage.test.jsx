import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CommercialIntakePage from './CommercialIntakePage';
import {
  cancelCommercialRequest, confirmCommercialRepresentative, decideCommercialRequest, getCommercialRequestInbox,
  getCommercialStations, getPublishedAirlineProfiles, verifyCommercialRequestAirline,
} from '../../../services/commercialGovernanceApi';

vi.mock('../../../services/commercialGovernanceApi', () => ({
  getCommercialRequestInbox: vi.fn(), getCommercialStations: vi.fn(), getPublishedAirlineProfiles: vi.fn(),
  verifyCommercialRequestAirline: vi.fn(), confirmCommercialRepresentative: vi.fn(),
  decideCommercialRequest: vi.fn(), cancelCommercialRequest: vi.fn(),
}));
vi.mock('../../../hooks/useCommercialRevalidation', () => ({ useCommercialRevalidation: vi.fn() }));
vi.mock('../../../services/accountChangeObserver', () => ({
  createPrivateWebAccountChangeObserver: () => ({ start: vi.fn(), stop: vi.fn() }),
}));

const station = { id: 'station-1', code: 'PUJ', name: 'Punta Cana' };
const base = {
  id: 'req-1', reference: '0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e', airline: 'Copa Airlines', airlineProfileId: 'profile-1',
  legalName: 'Compañía Panameña de Aviación, S.A.', countryCode: 'PA', iataCode: 'CM', icaoCode: 'CMP', logoUrl: null,
  airlineVerified: false, verificationSourceUrl: null, airlineWebsiteUrl: 'https://www.copaair.com/',
  representativeName: 'Ana Rivera', representativeTitle: 'Gerente comercial', representativeEmail: 'ana@copaair.com',
  representativePhone: '+18095550142', representativeNationalityCode: 'DO', representativeAddress: null,
  representativeCountry: 'República Dominicana', representativeProvince: 'Santo Domingo',
  representativeMunicipality: 'Boca Chica', representativeDistrict: 'La Caleta', representativeDocumentType: 'NationalId',
  representativeDocumentNumber: '001-1234567-3', authorityDeclared: true, status: 'Pending',
  submittedAt: '2026-11-05T12:00:00Z', reviewedAt: null, cancelledAt: null, decisionReason: null, contractId: null,
  representativeConfirmation: null, proposedAirline: null, existingCustomer: false,
  services: [{ serviceId: 'svc-1', name: 'Rampa', unit: 'operation' }], version: 'AAAAAAAAB9E=',
};
const counts = { pending: 1, inReview: 0, approved: 7, rejected: 2, cancelled: 1 };
const inboxOf = (requests, extra = {}) => ({ page: 1, limit: 25, total: requests.length, hasMore: false, counts, requests, ...extra });
const failure = (status, code) => Object.assign(new Error('Server title that must not be shown'), { status, code });
// The page's stamps (toLocaleString), as the screen reads once its spaces are normalized.
const stamp = value => new Date(value).toLocaleString('es-DO').replace(/\s+/g, ' ');

beforeEach(() => {
  getCommercialStations.mockResolvedValue([station]);
  getCommercialRequestInbox.mockResolvedValue(inboxOf([base]));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function open(request = base, props = {}) {
  getCommercialRequestInbox.mockResolvedValue(inboxOf([request]));
  render(<CommercialIntakePage canCancel {...props} />);
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(request.airline) }));
  return screen.getByRole('heading', { level: 2, name: request.airline }).closest('section');
}

it('reads the open requests on the server and labels the representative in Spanish', async () => {
  const review = await open();
  expect(getCommercialRequestInbox).toHaveBeenCalledWith({ status: 'Open', search: '', page: 1, limit: 25 });
  const counters = screen.getByRole('group', { name: 'Solicitudes por estado' });
  expect(within(counters).getByRole('button', { name: /Aprobadas\s*7/ })).toBeInTheDocument();
  expect(within(review).getByText('Cédula · 001-1234567-3')).toBeInTheDocument();
  // Nationality by its Spanish name (from «DO») and the country of the address.
  expect(within(review).getAllByText('República Dominicana', { selector: 'dd' })).toHaveLength(2);
  expect(within(review).getByText('La Caleta')).toBeInTheDocument();
  expect(within(review).queryByText(/NationalId/)).not.toBeInTheDocument();
  expect(within(review).getByText(/coincide con el sitio oficial de la aerolínea \(copaair\.com\)/)).toBeInTheDocument();
});

it('searches on the server and pages with the counters it returns', async () => {
  getCommercialRequestInbox.mockResolvedValue(inboxOf([base], { total: 30, hasMore: true }));
  render(<CommercialIntakePage />);
  await screen.findByRole('button', { name: /Copa Airlines/ });
  await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar solicitudes' }), 'ana@');
  await waitFor(() => expect(getCommercialRequestInbox).toHaveBeenLastCalledWith(
    { status: 'Open', search: 'ana@', page: 1, limit: 25 }));
  await userEvent.click(await screen.findByRole('button', { name: 'Siguiente' }));
  await waitFor(() => expect(getCommercialRequestInbox).toHaveBeenLastCalledWith(
    { status: 'Open', search: 'ana@', page: 2, limit: 25 }));
  await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Estado' }), 'Cancelled');
  await waitFor(() => expect(getCommercialRequestInbox).toHaveBeenLastCalledWith(
    { status: 'Cancelled', search: 'ana@', page: 1, limit: 25 }));
  // Choosing the filter already applied keeps the list instead of waiting for a load that never starts.
  await userEvent.click(await screen.findByRole('button', { name: /Canceladas\s*1/ }));
  expect(screen.queryByText('Cargando solicitudes…')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Copa Airlines/ })).toBeInTheDocument();
});

it('shows a recoverable error instead of an empty inbox, and the unauthorized state on 403', async () => {
  getCommercialRequestInbox.mockRejectedValueOnce(failure(503));
  render(<CommercialIntakePage />);
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Falló el servidor; no es tu conexión. Intenta de nuevo y, si sigue, avisa a soporte.');
  expect(alert).not.toHaveTextContent('Server title');
  expect(screen.queryByText('No hay solicitudes con este filtro.')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByRole('button', { name: /Copa Airlines/ })).toBeInTheDocument();
  cleanup();

  getCommercialRequestInbox.mockRejectedValueOnce(failure(403));
  render(<CommercialIntakePage />);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'No tienes permiso para ver las solicitudes comerciales. Pide acceso al administrador de Contratos.');
  cleanup();

  getCommercialRequestInbox.mockResolvedValueOnce(inboxOf([]));
  render(<CommercialIntakePage />);
  expect(await screen.findByText('No hay solicitudes con este filtro.')).toBeInTheDocument();
});

it('records the representative confirmation and retries an uncertain answer with the same key', async () => {
  confirmCommercialRepresentative.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({ id: 'req-1' });
  const review = await open();
  const approve = within(review).getByRole('button', { name: 'Aprobar y crear borrador' });
  expect(approve).toBeDisabled();
  // 10-dic: the closed approval says what is missing and where it is fixed, next to the button.
  expect(approve).toHaveAccessibleDescription('Falta verificar la identidad de la aerolínea, arriba en esta solicitud. '
    + 'Falta confirmar al representante, arriba en esta solicitud. Elige al menos una estación para el borrador.');
  // 10-dic: the disabled «Registrar confirmación» says what it waits for.
  expect(within(review).getByRole('button', { name: 'Registrar confirmación' }))
    .toHaveAccessibleDescription('Anota cómo se confirmó (al menos 5 caracteres).');
  await userEvent.type(within(review).getByRole('textbox', { name: 'Cómo se confirmó' }), 'Llamada a la central de Copa.');
  await userEvent.click(within(review).getByRole('button', { name: 'Registrar confirmación' }));
  expect(await within(review).findByRole('alert')).toHaveTextContent('Revisa la conexión e intenta de nuevo.');
  await userEvent.click(within(review).getByRole('button', { name: 'Registrar confirmación' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Confirmación del representante registrada.');
  const [first, second] = confirmCommercialRepresentative.mock.calls;
  expect(first[1]).toEqual({ expectedVersion: 'AAAAAAAAB9E=', note: 'Llamada a la central de Copa.' });
  expect(second[2]).toBe(first[2]);
  expect(first[2]).toMatch(/^[0-9a-f-]{36}$/);
});

it('approves with the version on screen and explains a second affiliation in Spanish', async () => {
  const ready = { ...base, status: 'InReview', airlineVerified: true, verificationSourceUrl: 'https://registry.example.test',
    representativeConfirmation: { confirmedAt: '2026-11-05T13:00:00Z', confirmedBy: 'Carla Contratos', note: 'Llamada.' } };
  decideCommercialRequest.mockRejectedValueOnce(failure(409, 'airline_already_contracted'));
  const review = await open(ready);
  expect(within(review).getByText(/Representante confirmado por Carla Contratos/)).toBeInTheDocument();
  await userEvent.click(within(review).getByRole('checkbox', { name: /PUJ/ }));
  await userEvent.click(within(review).getByRole('button', { name: 'Aprobar y crear borrador' }));
  expect(await within(review).findByRole('alert')).toHaveTextContent('enmienda o una renovación');
  expect(decideCommercialRequest).toHaveBeenCalledWith('req-1',
    { approve: true, stationIds: ['station-1'], expectedVersion: 'AAAAAAAAB9E=' }, expect.stringMatching(/^[0-9a-f-]{36}$/));
  // The conflict re-reads the inbox before a new attempt.
  await waitFor(() => expect(getCommercialRequestInbox.mock.calls.length).toBeGreaterThan(1));
});

it('warns that the airline already operates and keeps the approval closed', async () => {
  const review = await open({ ...base, existingCustomer: true, airlineVerified: true,
    representativeConfirmation: { confirmedAt: '2026-11-05T13:00:00Z', confirmedBy: 'Carla', note: 'Llamada.' } });
  expect(within(review).getByRole('note')).toHaveTextContent('No admite una segunda afiliación: amplía los servicios con una '
    + 'enmienda o una renovación de su contrato, o cancela esta solicitud. Si su contrato anterior ya terminó y solo quedan cuentas '
    + 'del portal, pide a Superadministración que las desactive (Usuarios › Clientes › Desactivar) y luego aprueba la solicitud.');
  await userEvent.click(within(review).getByRole('checkbox', { name: /PUJ/ }));
  expect(within(review).getByRole('button', { name: 'Aprobar y crear borrador' })).toBeDisabled();
});

it('says next to the closed approval why a second affiliation cannot be approved (CN-75)', async () => {
  const review = await open({ ...base, status: 'InReview', existingCustomer: true, airlineVerified: true,
    verificationSourceUrl: 'https://registry.example.test', authorityDeclared: true,
    representativeConfirmation: { confirmedAt: '2026-11-05T13:00:00Z', confirmedBy: 'Carla', note: 'Llamada.' } });
  await userEvent.click(within(review).getByRole('checkbox', { name: /PUJ/ }));
  const approve = within(review).getByRole('button', { name: 'Aprobar y crear borrador' });
  expect(approve).toBeDisabled();
  expect(approve).toHaveAccessibleDescription('No se puede aprobar: la aerolínea ya tiene un contrato vigente o en curso, '
    + 'o cuentas activas en el portal. Amplía sus servicios con una enmienda o una renovación de su contrato, o cancela '
    + 'esta solicitud.');
  await userEvent.click(approve);
  expect(decideCommercialRequest).not.toHaveBeenCalled();
  cleanup();

  // Without a second affiliation the button carries no such reason, only what this request still lacks (10-dic).
  const other = await open({ ...base, status: 'InReview', airlineVerified: true });
  expect(within(other).getByRole('button', { name: 'Aprobar y crear borrador' })).toHaveAccessibleDescription(
    'Falta confirmar al representante, arriba en esta solicitud. Elige al menos una estación para el borrador.');
  expect(within(other).queryByText(/No se puede aprobar/)).not.toBeInTheDocument();
});

it('cancels with a reason only for those allowed to', async () => {
  cancelCommercialRequest.mockResolvedValue({ id: 'req-1' });
  const review = await open();
  expect(within(review).getByRole('button', { name: 'Cancelar solicitud' }))
    .toHaveAccessibleDescription('Escribe el motivo de cancelación (al menos 5 caracteres).');
  await userEvent.type(within(review).getByRole('textbox', { name: 'Motivo de cancelación' }), 'Solicitud duplicada.');
  await userEvent.click(within(review).getByRole('button', { name: 'Cancelar solicitud' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Solicitud cancelada.');
  expect(cancelCommercialRequest).toHaveBeenCalledWith('req-1',
    { expectedVersion: 'AAAAAAAAB9E=', reason: 'Solicitud duplicada.' }, expect.any(String));
  cleanup();

  const readOnly = await open(base, { canCancel: false });
  expect(within(readOnly).queryByRole('button', { name: 'Cancelar solicitud' })).not.toBeInTheDocument();
});

it('links a proposed airline to a verified profile without asking for its identity again', async () => {
  const proposal = { ...base, airline: 'Caribe Cargo Express', airlineProfileId: null, legalName: null, countryCode: 'DO',
    iataCode: null, icaoCode: 'CCX', airlineWebsiteUrl: 'https://www.aviamltd.com/nosotros/',
    representativeEmail: 'ops@gmail.com',
    proposedAirline: { name: 'Caribe Cargo Express', countryCode: 'DO', iataCode: null, icaoCode: 'CCX', websiteUrl: null } };
  getPublishedAirlineProfiles.mockResolvedValue([{ id: 'profile-9', name: 'CARIBE CARGO', region: 'Caribe',
    icaoCode: 'CCX', isVerified: true }]);
  verifyCommercialRequestAirline.mockResolvedValue({ id: 'req-1' });
  const review = await open(proposal);
  expect(within(review).getByText('Aerolínea propuesta por el solicitante')).toBeInTheDocument();
  expect(within(review).getByText('Sin IATA')).toBeInTheDocument();
  // AVIAM's client list is not the airline's site: there is nothing to compare the domain with.
  expect(within(review).getByText(/No hay un sitio oficial de la aerolínea/)).toBeInTheDocument();
  await userEvent.click(within(review).getByRole('radio', { name: 'Vincular a una ficha existente' }));
  const profile = await within(review).findByRole('combobox', { name: 'Ficha del catálogo' });
  // 10-dic: linking says what it waits for until the airline is chosen.
  expect(within(review).getByRole('button', { name: 'Vincular y verificar' }))
    .toHaveAccessibleDescription('Elige la aerolínea en «Ficha del catálogo».');
  await userEvent.selectOptions(profile, 'profile-9');
  expect(within(review).queryByRole('textbox', { name: 'Razón social' })).not.toBeInTheDocument();
  expect(within(review).getByRole('button', { name: 'Vincular y verificar' })).not.toHaveAccessibleDescription();
  await userEvent.click(within(review).getByRole('button', { name: 'Vincular y verificar' }));
  expect(await screen.findByRole('status')).toHaveTextContent('vinculada a la ficha del catálogo');
  expect(verifyCommercialRequestAirline).toHaveBeenCalledWith('req-1',
    { expectedVersion: 'AAAAAAAAB9E=', linkProfileId: 'profile-9' }, expect.any(String));
});

it('creates the verified profile of a proposed airline without IATA and flags a foreign email domain', async () => {
  const proposal = { ...base, airline: 'Caribe Cargo Express', airlineProfileId: null, legalName: null, countryCode: 'DO',
    iataCode: null, icaoCode: 'CCX', airlineWebsiteUrl: 'https://caribecargo.example.com', representativeEmail: 'ops@gmail.com',
    proposedAirline: { name: 'Caribe Cargo Express', countryCode: 'DO', iataCode: null, icaoCode: 'CCX',
      websiteUrl: 'https://caribecargo.example.com' } };
  verifyCommercialRequestAirline.mockResolvedValue({ id: 'req-1' });
  const review = await open(proposal);
  expect(within(review).getByRole('note')).toHaveTextContent('gmail.com');
  // The form starts from what the applicant proposed: its name, country, codes and website.
  const legalName = within(review).getByRole('textbox', { name: 'Razón social' });
  const source = within(review).getByRole('textbox', { name: 'Fuente HTTPS' });
  expect(legalName).toHaveValue('Caribe Cargo Express');
  expect(within(review).getByRole('textbox', { name: 'País (2 letras)' })).toHaveValue('DO');
  expect(within(review).getByRole('textbox', { name: 'ICAO (3 letras)' })).toHaveValue('CCX');
  expect(source).toHaveValue('https://caribecargo.example.com');
  await userEvent.clear(legalName);
  await userEvent.type(legalName, 'Caribe Cargo Express S.R.L.');
  await userEvent.clear(source);
  await userEvent.type(source, 'https://aoc.example.gob.do/ccx');
  await userEvent.click(within(review).getByRole('button', { name: 'Guardar verificación' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Aerolínea verificada');
  expect(verifyCommercialRequestAirline).toHaveBeenCalledWith('req-1', { expectedVersion: 'AAAAAAAAB9E=',
    legalName: 'Caribe Cargo Express S.R.L.', countryCode: 'DO', iataCode: '', icaoCode: 'CCX',
    verificationSourceUrl: 'https://aoc.example.gob.do/ccx' }, expect.any(String));
});

it('keeps the open review on screen while a new search loads', async () => {
  const review = await open();
  let resolve;
  getCommercialRequestInbox.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar solicitudes' }), 'copa');
  expect(await screen.findByText('Cargando solicitudes…')).toBeInTheDocument();
  expect(within(review).getByRole('heading', { level: 2, name: 'Copa Airlines' })).toBeInTheDocument();
  resolve(inboxOf([base]));
  await waitFor(() => expect(screen.queryByText('Cargando solicitudes…')).not.toBeInTheDocument());
  expect(screen.getByRole('heading', { level: 2, name: 'Copa Airlines' })).toBeInTheDocument();
});

it('explains an identity it cannot send field by field instead of blaming the connection (1-N16)', async () => {
  const proposal = { ...base, airline: 'Caribe Cargo Express', airlineProfileId: null, legalName: null, countryCode: 'DO',
    iataCode: null, icaoCode: 'CCX', airlineWebsiteUrl: null,
    proposedAirline: { name: 'Caribe Cargo Express', countryCode: 'DO', iataCode: null, icaoCode: 'CCX', websiteUrl: null } };
  verifyCommercialRequestAirline.mockResolvedValue({ id: 'req-1' });
  const review = await open(proposal);
  const source = within(review).getByRole('textbox', { name: 'Fuente HTTPS' });
  const sourceMessage = 'Escribe la dirección completa de la fuente oficial, que empiece por https://.';
  await userEvent.type(within(review).getByRole('textbox', { name: 'Razón social' }), 'Caribe Cargo Express S.R.L.');
  await userEvent.type(source, 'www.caribecargo.example.com');
  await userEvent.click(within(review).getByRole('button', { name: 'Guardar verificación' }));
  expect(source).toHaveAttribute('aria-invalid', 'true');
  expect(source).toHaveAccessibleDescription(sourceMessage);
  expect(source).toHaveFocus();
  expect(within(review).queryByText(/Revisa la conexión/)).not.toBeInTheDocument();
  expect(verifyCommercialRequestAirline).not.toHaveBeenCalled();

  // A plain HTTP source and a one-letter country are explained too; the first one in the form gets the focus.
  await userEvent.clear(source);
  await userEvent.type(source, 'http://caribecargo.example.com');
  const country = within(review).getByRole('textbox', { name: 'País (2 letras)' });
  await userEvent.clear(country);
  await userEvent.type(country, 'd');
  expect(country).toHaveAccessibleDescription('Escribe el país con su código ISO de 2 letras, por ejemplo DO.');
  await userEvent.click(within(review).getByRole('button', { name: 'Guardar verificación' }));
  expect(country).toHaveFocus();
  expect(source).toHaveAccessibleDescription(sourceMessage);
  expect(verifyCommercialRequestAirline).not.toHaveBeenCalled();

  // The messages follow the corrections; a valid identity is sent once.
  await userEvent.type(country, 'o');
  await userEvent.clear(source);
  await userEvent.type(source, 'https://aoc.example.gob.do/ccx');
  expect(within(review).queryByText(sourceMessage)).not.toBeInTheDocument();
  expect(source).not.toHaveAttribute('aria-invalid');
  await userEvent.click(within(review).getByRole('button', { name: 'Guardar verificación' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Aerolínea verificada');
  expect(verifyCommercialRequestAirline).toHaveBeenCalledTimes(1);
  expect(verifyCommercialRequestAirline.mock.calls[0][1]).toMatchObject({ countryCode: 'DO',
    verificationSourceUrl: 'https://aoc.example.gob.do/ccx' });
});

it('explains a coded refusal of the identity, also when it never left the browser', async () => {
  verifyCommercialRequestAirline.mockRejectedValueOnce(Object.assign(new Error('invalid_airline'), { code: 'invalid_airline' }));
  const review = await open();
  await userEvent.type(within(review).getByRole('textbox', { name: 'Fuente HTTPS' }), 'https://www.copaair.com/');
  await userEvent.click(within(review).getByRole('button', { name: 'Guardar verificación' }));
  expect(await within(review).findByRole('alert')).toHaveTextContent('Revisa la razón social, el país, los códigos');
  expect(within(review).getByRole('alert')).not.toHaveTextContent('Revisa la conexión');
});

it('says when the catalog has nothing to link and goes back to creating the profile (1-N25)', async () => {
  const proposal = { ...base, airline: 'Caribe Cargo Express', airlineProfileId: null, legalName: null,
    proposedAirline: { name: 'Caribe Cargo Express', countryCode: 'DO', iataCode: null, icaoCode: 'CCX', websiteUrl: null } };
  getPublishedAirlineProfiles.mockResolvedValue([]);
  const review = await open(proposal);
  await userEvent.click(within(review).getByRole('radio', { name: 'Vincular a una ficha existente' }));
  expect(await within(review).findByRole('status')).toHaveTextContent(
    'No hay fichas publicadas en el catálogo para vincular. Crea una ficha verificada');
  expect(within(review).getByRole('radio', { name: 'Vincular a una ficha existente' })).toBeDisabled();
  expect(within(review).getByRole('radio', { name: 'Crear ficha verificada' })).toBeChecked();
  expect(within(review).queryByRole('combobox', { name: 'Ficha del catálogo' })).not.toBeInTheDocument();
  expect(within(review).getByRole('button', { name: 'Guardar verificación' })).toBeEnabled();
  expect(within(review).getByRole('textbox', { name: 'Razón social' })).toBeInTheDocument();
});

it('explains why the approval stays closed while no station is active or chosen', async () => {
  const ready = { ...base, status: 'InReview', airlineVerified: true, verificationSourceUrl: 'https://registry.example.test',
    representativeConfirmation: { confirmedAt: '2026-11-05T13:00:00Z', confirmedBy: 'Carla Contratos', note: 'Llamada.' } };
  getCommercialStations.mockResolvedValue([]);
  const review = await open(ready);
  expect(within(review).getByText('No hay estaciones activas para el borrador. Pide a Operaciones que active una.'))
    .toBeInTheDocument();
  expect(within(review).getByText('○ Al menos una estación elegida')).toBeInTheDocument();
  expect(within(review).getByRole('button', { name: 'Aprobar y crear borrador' })).toBeDisabled();
  // 10-dic: the note of the empty list is the reason; nothing to choose is asked for.
  expect(within(review).getByRole('button', { name: 'Aprobar y crear borrador' }))
    .toHaveAccessibleDescription('No hay estaciones activas para el borrador. Pide a Operaciones que active una.');
  cleanup();

  getCommercialStations.mockResolvedValue([station]);
  const withStation = await open(ready);
  expect(within(withStation).getByText('○ Al menos una estación elegida')).toBeInTheDocument();
  await userEvent.click(within(withStation).getByRole('checkbox', { name: /PUJ/ }));
  expect(within(withStation).getByText('✓ Al menos una estación elegida')).toBeInTheDocument();
  expect(within(withStation).getByRole('button', { name: 'Aprobar y crear borrador' })).toBeEnabled();
  expect(within(withStation).getByRole('button', { name: 'Aprobar y crear borrador' })).not.toHaveAccessibleDescription();
});

it('shows the RNC and the registry verdict in Spanish and points to the Superadmin exception', async () => {
  const blocked = { ...base, status: 'InReview', airlineVerified: true, verificationSourceUrl: 'https://registry.example.test',
    taxRegistration: { number: '131234569', countryCode: 'DO', display: 'RNC 1-31-23456-9' },
    registryCheck: { status: 'NotFound', source: 'OpenFlights', checkedAt: '2026-11-05T12:01:00Z', detail: null, fromCatalog: false } };
  const review = await open(blocked);
  expect(within(review).getByText('RNC 1-31-23456-9')).toBeInTheDocument();
  expect(within(review).getByText('No encontrada en registros públicos')).toBeInTheDocument();
  expect(within(review).getByText(/Superadministración debe verificarla a mano/))
    .toHaveTextContent(/; luego actualiza esta solicitud y apruébala\.$/);
  expect(within(review).getByText(/○ Confirmada en registros públicos/)).toBeInTheDocument();
  cleanup();

  const manual = { ...blocked, registryCheck: { ...blocked.registryCheck, status: 'Mismatch',
    detail: 'Con esos códigos el registro muestra «Otra Air», no «Copa Airlines».' },
  manualVerification: { verifiedAt: '2026-11-05T12:30:00Z', verificationSourceUrl: 'https://aoc.example.test/cmp' } };
  const verified = await open(manual);
  expect(within(verified).getByText(/No coincide: Con esos códigos el registro muestra «Otra Air»/)).toBeInTheDocument();
  expect(within(verified).getByText(
    `✓ Verificada a mano por Superadministración el ${stamp('2026-11-05T12:30:00Z')} · fuente https://aoc.example.test/cmp`))
    .toBeInTheDocument();
  expect(within(verified).queryByText(/Superadministración debe verificarla a mano/)).not.toBeInTheDocument();
  expect(within(verified).getByText(
    '✓ Verificada a mano por Superadministración (al aprobar no se consulta a los registros públicos)')).toBeInTheDocument();
});

it('corrects the RNC while verifying and refuses an incomplete one before sending', async () => {
  verifyCommercialRequestAirline.mockResolvedValue({ id: 'req-1' });
  const review = await open({ ...base, taxRegistration: { number: '131234569', countryCode: 'DO', display: 'RNC 1-31-23456-9' } });
  await userEvent.clear(within(review).getByRole('textbox', { name: 'Razón social' }));
  await userEvent.type(within(review).getByRole('textbox', { name: 'Razón social' }), 'Copa S.A.');
  await userEvent.type(within(review).getByRole('textbox', { name: 'Fuente HTTPS' }), 'https://aoc.example.test/cmp');
  const rnc = within(review).getByRole('textbox', { name: 'RNC' });
  await userEvent.clear(rnc);
  await userEvent.type(rnc, '13123456');
  await userEvent.click(within(review).getByRole('button', { name: 'Guardar verificación' }));
  expect(within(review).getByText('El RNC tiene 9 dígitos.')).toBeInTheDocument();
  expect(verifyCommercialRequestAirline).not.toHaveBeenCalled();
  await userEvent.clear(rnc);
  await userEvent.type(rnc, '1-30-00000-1');
  await userEvent.click(within(review).getByRole('button', { name: 'Guardar verificación' }));
  await waitFor(() => expect(verifyCommercialRequestAirline).toHaveBeenCalled());
  expect(verifyCommercialRequestAirline.mock.calls[0][1]).toMatchObject({ taxRegistration: '130000001',
    taxRegistrationCountryCode: 'DO' });
});

it('shows the RNC with its dashes, masks what is typed and confirms it with its 9 digits', async () => {
  const review = await open({ ...base, countryCode: 'DO',
    taxRegistration: { number: '131000029', countryCode: 'DO', display: 'RNC 1-31-00002-9' } });
  const rnc = within(review).getByRole('textbox', { name: 'RNC' });
  expect(rnc).toHaveValue('1-31-00002-9');
  expect(rnc).toHaveAttribute('inputMode', 'numeric');
  await userEvent.clear(rnc);
  await userEvent.type(rnc, '13123');
  expect(rnc).toHaveValue('1-31-23');
  expect(within(review).queryByText('✓ RNC válido')).not.toBeInTheDocument();
  await userEvent.type(rnc, '4569');
  expect(rnc).toHaveValue('1-31-23456-9');
  expect(within(review).getByText('✓ RNC válido')).toBeInTheDocument();
  // No check digit: any 9 digits are an RNC.
  await userEvent.type(rnc, '{backspace}8');
  expect(within(review).getByText('✓ RNC válido')).toBeInTheDocument();
  expect(within(review).queryByText(/dígito verificador/)).not.toBeInTheDocument();
  expect(rnc).not.toHaveAttribute('aria-invalid');
});

it('drops the registry refusal once Superadministración verified the airline and Contratos updates', async () => {
  const ready = { ...base, status: 'InReview', airlineVerified: true, verificationSourceUrl: 'https://registry.example.test',
    representativeConfirmation: { confirmedAt: '2026-11-05T12:10:00Z', note: 'Confirmado por teléfono.' },
    taxRegistration: { number: '131234569', countryCode: 'DO', display: 'RNC 1-31-23456-9' },
    registryCheck: { status: 'NotFound', source: 'OpenFlights', checkedAt: '2026-11-05T12:01:00Z', detail: null, fromCatalog: false } };
  decideCommercialRequest.mockRejectedValue(failure(409, 'airline_not_in_public_registry'));
  const review = await open(ready);
  await userEvent.click(within(review).getByRole('checkbox', { name: /PUJ/ }));
  await userEvent.click(within(review).getByRole('button', { name: 'Aprobar y crear borrador' }));
  const alert = await within(review).findByRole('alert');
  expect(alert).toHaveTextContent(/registros públicos/);
  // The re-read after the refusal keeps it on screen.
  await waitFor(() => expect(getCommercialRequestInbox.mock.calls.length).toBeGreaterThan(1));
  expect(within(review).getByRole('alert')).toBe(alert);

  getCommercialRequestInbox.mockResolvedValue(inboxOf([{ ...ready, version: 'AAAAAAAAB+E=',
    manualVerification: { verifiedAt: '2026-11-05T12:30:00Z', verificationSourceUrl: 'https://aoc.example.test/cmp' } }]));
  await userEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
  expect(await within(review).findByText(/^✓ Verificada a mano por Superadministración el /)).toBeInTheDocument();
  expect(within(review).queryByRole('alert')).not.toBeInTheDocument();
});

it('shows the reference as it is in the review and shortens a GUID in the list, whole in its title (N35)', async () => {
  const review = await open();
  const item = screen.getByRole('button', { name: /^Copa Airlines/ });
  expect(within(item).getByText('0b1c2d3e…')).toHaveAttribute('title', '0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e');
  expect(within(item).queryByText(/0b1c2d3e4f5a6b7c/)).not.toBeInTheDocument();
  // The review writes it as the API sends it, never in capitals.
  const reference = within(review).getByText('0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e');
  expect(reference).not.toHaveClass('uppercase');
  cleanup();

  await open({ ...base, reference: 'REQ-2026-000001' });
  const coded = within(screen.getByRole('button', { name: /^Copa Airlines/ })).getByText('REQ-2026-000001');
  expect(coded).not.toHaveAttribute('title');
});

it('names who verified the airline by hand, when and with which source, and that approving asks no registry (N35)', async () => {
  const source = 'https://openflights.org/airline/CMP';
  const manual = { ...base, status: 'InReview', airlineVerified: true, verificationSourceUrl: source,
    manualVerification: { verifiedAt: '2026-11-05T12:30:00Z', verificationSourceUrl: source } };
  const review = await open(manual);
  expect(within(review).getByText('Identidad verificada a mano por Superadministración')).toBeInTheDocument();
  expect(within(review).queryByText(/verificada por Contratos/)).not.toBeInTheDocument();
  expect(within(review).getByText(
    `✓ Verificada a mano por Superadministración el ${stamp('2026-11-05T12:30:00Z')} · fuente ${source}`)).toBeInTheDocument();
  expect(within(review).getByText('Al aprobar no se consulta a los registros públicos.')).toBeInTheDocument();
  expect(within(review).queryByText(/Se comprobará automáticamente|se comprueba al aprobar/)).not.toBeInTheDocument();
  // D-N35: a source such as OpenFlights is shown as it is, never called official.
  expect(within(review).queryByText(/fuente oficial/)).not.toBeInTheDocument();
  expect(within(review).getByText('✓ Identidad de la aerolínea verificada con su fuente')).toBeInTheDocument();
  expect(within(review).getByText(
    '✓ Verificada a mano por Superadministración (al aprobar no se consulta a los registros públicos)')).toBeInTheDocument();
});

it('names no author and keeps the check at approval when the API reports no manual verification (N35)', async () => {
  const review = await open({ ...base, status: 'InReview', airlineVerified: true,
    verificationSourceUrl: 'https://www.copaair.com/' });
  // Without manualVerification the inbox cannot tell Contratos from a superadministrator who lost the role since
  // (or is locked out now), so the title credits no one; «Fuente» still shows the source.
  const title = within(review).getByText(/^Identidad verificada/, { selector: 'strong' });
  expect(title).toHaveTextContent(/^Identidad verificada$/);
  expect(title).not.toHaveTextContent(/por Contratos|a mano/);
  expect(within(review).getByText('Se comprobará automáticamente al aprobar.')).toBeInTheDocument();
  expect(within(review).queryByText(/Verificada a mano|no se consulta/)).not.toBeInTheDocument();
  expect(within(review).getByText('✓ Identidad de la aerolínea verificada con su fuente')).toBeInTheDocument();
  expect(within(review).getByText(
    '✓ Confirmada en registros públicos o verificada a mano por Superadministración (se comprueba al aprobar)'))
    .toBeInTheDocument();
});

it('says a decided request created a draft without a prefix of its id, and promises no check after it (N35)', async () => {
  const contractId = '7f3e2d1c-0b9a-4876-9543-210fedcba987';
  const review = await open({ ...base, status: 'Approved', airlineVerified: true, contractId,
    reviewedAt: '2026-11-06T10:00:00Z' });
  expect(within(review).getByText('Estado: Aprobada · Se creó un contrato en borrador')).toBeInTheDocument();
  expect(within(review).queryByText(/7f3e2d1c/)).not.toBeInTheDocument();
  expect(within(review).getByText('No se consultó a los registros públicos.')).toBeInTheDocument();
  expect(within(review).queryByText(/Se comprobará/)).not.toBeInTheDocument();
});

it('addresses Contratos as tú in the inbox and in the review (N36)', async () => {
  render(<CommercialIntakePage />);
  expect(await screen.findByText('Verifica aerolínea y representante antes de aceptar los servicios. La aprobación crea un '
    + 'borrador.')).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 2, name: 'Selecciona una solicitud' })).toBeInTheDocument();
  expect(screen.getByText('Aquí verás la aerolínea, el representante y los servicios solicitados.')).toBeInTheDocument();
  cleanup();

  // A proposed airline, a representative writing from another domain and registries that did not answer.
  const proposal = { ...base, airline: 'Caribe Cargo Express', airlineProfileId: null, legalName: null, countryCode: 'DO',
    iataCode: null, icaoCode: 'CCX', airlineWebsiteUrl: 'https://caribecargo.example.com', representativeEmail: 'ops@gmail.com',
    proposedAirline: { name: 'Caribe Cargo Express', countryCode: 'DO', iataCode: null, icaoCode: 'CCX',
      websiteUrl: 'https://caribecargo.example.com' },
    registryCheck: { status: 'Unavailable', source: null, checkedAt: '2026-11-05T12:01:00Z', detail: null, fromCatalog: false } };
  getPublishedAirlineProfiles.mockResolvedValue([{ id: 'profile-9', name: 'CARIBE CARGO', region: 'Caribe', icaoCode: 'CCX',
    isVerified: false }]);
  const review = await open(proposal);
  expect(within(review).getByText('No figuraba en el catálogo público. Verifícala con una fuente oficial: crea su ficha o '
    + 'vincúlala a una existente.')).toBeInTheDocument();
  expect(within(review).getByText(/^Completa los datos con una fuente oficial\./)).toBeInTheDocument();
  expect(within(review).getByText(/Confirma al representante por un canal oficial de la aerolínea antes de aprobar\.$/))
    .toBeInTheDocument();
  expect(within(review).getByText('Ningún registro público respondió. Puedes aprobar, pero confirma la aerolínea con su '
    + 'fuente oficial.')).toBeInTheDocument();
  expect(within(review).getByText(/^Confírmalo por un canal oficial de la aerolínea .* y anota quién respondió y cómo\./))
    .toBeInTheDocument();
  await userEvent.click(within(review).getByRole('radio', { name: 'Vincular a una ficha existente' }));
  const profiles = await within(review).findByRole('combobox', { name: 'Ficha del catálogo' });
  expect(within(profiles).getByRole('option', { name: 'Selecciona la aerolínea' })).toBeInTheDocument();
});

it('says as tú that the airline catalog could not be read (N36)', async () => {
  getPublishedAirlineProfiles.mockRejectedValueOnce(new TypeError('offline'));
  const review = await open({ ...base, airlineProfileId: null, proposedAirline: { name: 'Copa Airlines', countryCode: 'PA',
    iataCode: 'CM', icaoCode: 'CMP', websiteUrl: 'https://www.copaair.com/' } });
  await userEvent.click(within(review).getByRole('radio', { name: 'Vincular a una ficha existente' }));
  expect(await within(review).findByRole('alert'))
    .toHaveTextContent('No se pudo cargar el catálogo de aerolíneas. Revisa la conexión e intenta de nuevo.');
});

it('asks as tú for the country of the tax identifier, which the api-client words as usted for the portal (N36)', async () => {
  const review = await open({ ...base, taxRegistration: { number: '131234569', countryCode: 'DO', display: 'RNC 1-31-23456-9' } });
  await userEvent.clear(within(review).getByRole('textbox', { name: 'País del identificador fiscal (2 letras)' }));
  await userEvent.click(within(review).getByRole('button', { name: 'Guardar verificación' }));
  expect(within(review).getByRole('textbox', { name: 'Identificador fiscal' }))
    .toHaveAccessibleDescription('Elige el país que emitió el identificador fiscal.');
  expect(verifyCommercialRequestAirline).not.toHaveBeenCalled();
});

it('wraps the email only before its @ and writes the phone as people read it (N35)', async () => {
  const review = await open({ ...base, representativeEmail: 'ana.rivera@copaair.com' });
  const email = within(review).getByText((_, node) => node?.tagName === 'DD' && node.textContent === 'ana.rivera@copaair.com');
  expect(email.innerHTML).toBe('ana.rivera<wbr>@copaair.com');
  expect(within(review).getByText('+1 809-555-0142', { selector: 'dd' })).toBeInTheDocument();
  expect(within(review).queryByText('+18095550142')).not.toBeInTheDocument();
  // The list breaks the email at the same place.
  const item = screen.getByRole('button', { name: /^Copa Airlines/ });
  expect(within(item).getByText(/^Ana Rivera ·/).innerHTML).toBe('Ana Rivera · ana.rivera<wbr>@copaair.com');
});
