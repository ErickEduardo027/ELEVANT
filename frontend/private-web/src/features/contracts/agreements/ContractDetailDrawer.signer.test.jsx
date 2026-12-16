import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ContractDetailDrawer from './ContractDetailDrawer';
import { getContractDocument, signContractVersion } from '../../../services/commercialGovernanceApi';
import { contractDocumentMessage } from '../../../services/commercialProblems';
import { validateSigner } from './signerRules';

vi.mock('../../../services/commercialGovernanceApi', () => ({
  getContractDocument: vi.fn(), loadContractPdf: vi.fn(), signContractVersion: vi.fn(), setContractValidity: vi.fn(),
  getContractTimeline: vi.fn().mockResolvedValue({ contractId: 'c-1', contractCode: 'CT-001', status: 'Active', entries: [] }),
  applyContractLifecycle: vi.fn(), createContractAmendment: vi.fn(), withdrawContractVersion: vi.fn(),
}));
const auth = vi.hoisted(() => ({ session: { name: 'Ana Pérez' } }));
vi.mock('../../auth/AuthContext', () => ({ useOptionalAuth: () => auth }));

const sha = 'b'.repeat(64);
const document = { contractId: 'c-1', versionId: 'v-1', contractCode: 'CTR-2026-0001', contractStatus: 'Draft', airlineName: 'Demo Air',
  airlineCode: 'DM', airlineLegalName: 'Demo Air S.A.', versionNumber: 2, versionStatus: 'Approved', validFrom: '2026-11-03',
  validTo: '2027-11-02', currencyCode: 'USD', stations: ['PUJ · Punta Cana'], terms: 'Pago a 30 días.', signedOn: null,
  rates: [], signatures: [], contentSha256: sha, signableBy: 'Aviam', validity: null };

afterEach(() => { cleanup(); vi.clearAllMocks(); auth.session = { name: 'Ana Pérez' }; });

it('fills «Nombre completo» with the signed-in person, says so, and lets it be corrected', async () => {
  getContractDocument.mockResolvedValue(document);
  render(<ContractDetailDrawer versionId="v-1" canSign onClose={vi.fn()} />);
  const name = await screen.findByLabelText(/Nombre completo/);
  expect(name).toHaveValue('Ana Pérez');
  expect(name).toHaveAccessibleName('Nombre completo');
  expect(name).toHaveAccessibleDescription('Tomado de tu sesión; puedes corregirlo.');
  expect(screen.getByLabelText('Cargo')).toHaveValue('');
  await userEvent.clear(name);
  await userEvent.type(name, 'Ana María Pérez');
  expect(name).toHaveValue('Ana María Pérez');
  expect(screen.queryByText('Tomado de tu sesión; puedes corregirlo.')).not.toBeInTheDocument();
});

it('fills «Cargo» with the AVIAM membership cargo, says so, and lets it be corrected (16-dic)', async () => {
  auth.session = { name: 'Ana Pérez', memberships: [
    { kind: 'airline_client', organizationType: 'airline_customer', jobTitle: 'Otro' },
    { kind: 'internal_staff', organizationType: 'aviam_operator', jobTitle: 'Gerente comercial' }] };
  getContractDocument.mockResolvedValue(document);
  render(<ContractDetailDrawer versionId="v-1" canSign onClose={vi.fn()} />);
  const title = await screen.findByLabelText('Cargo');
  expect(title).toHaveValue('Gerente comercial');
  expect(title).toHaveAccessibleDescription('Tomado de tu perfil; puedes corregirlo.');
  await userEvent.type(title, ' y legal');
  expect(screen.queryByText('Tomado de tu perfil; puedes corregirlo.')).not.toBeInTheDocument();
});

it('names each invalid field with the access request rules and never signs with them (16-dic)', async () => {
  getContractDocument.mockResolvedValue(document);
  render(<ContractDetailDrawer versionId="v-1" canSign onClose={vi.fn()} />);
  const name = await screen.findByLabelText(/Nombre completo/);
  const title = screen.getByLabelText('Cargo');
  expect(title).not.toHaveAttribute('aria-invalid');
  fireEvent.change(name, { target: { value: 'Ana Pérez 2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Acepto y firmo' }));
  expect(name).toHaveAttribute('aria-invalid', 'true');
  expect(name).toHaveAccessibleDescription(/solo puede contener letras/);
  expect(title).toHaveAttribute('aria-invalid', 'true');
  expect(title).toHaveAccessibleDescription('Escribe tu cargo.');
  fireEvent.change(title, { target: { value: '## $$' } });
  expect(title).toHaveAccessibleDescription('Escribe un cargo válido, sin símbolos especiales.');
  fireEvent.change(name, { target: { value: 'Ana Pérez' } });
  fireEvent.change(title, { target: { value: 'Gerente comercial' } });
  expect(name).not.toHaveAttribute('aria-invalid');
  expect(title).not.toHaveAttribute('aria-invalid');
  expect(signContractVersion).not.toHaveBeenCalled();
  expect(contractDocumentMessage({ status: 400, code: 'signer_format_invalid' }, { fallback: 'x' }))
    .toMatch(/Revisa tu nombre y tu cargo/);
});

it('applies the access request format to names and cargos', () => {
  expect(validateSigner("María O’Neil-Núñez", 'VP Finanzas & Administración (SDQ) 2')).toEqual({});
  expect(validateSigner('Lu', 'D')).toEqual({ name: 'El nombre debe tener entre 3 y 160 caracteres.',
    title: 'El cargo debe tener entre 2 y 120 caracteres.' });
  expect(validateSigner('-Luis', '12').name).toMatch(/solo puede contener/);
  expect(validateSigner('Luis Marte', '12').title).toBe('Escribe un cargo válido, sin símbolos especiales.');
});
