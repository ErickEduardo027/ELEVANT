import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ContractDetailDrawer from './ContractDetailDrawer';
import { getContractDocument } from '../../../services/commercialGovernanceApi';

vi.mock('../../../services/commercialGovernanceApi', () => ({
  getContractDocument: vi.fn(), loadContractPdf: vi.fn(), signContractVersion: vi.fn(), setContractValidity: vi.fn(),
  getContractTimeline: vi.fn().mockResolvedValue({ contractId: 'c-1', contractCode: 'CT-001', status: 'Active', entries: [] }),
  applyContractLifecycle: vi.fn(), createContractAmendment: vi.fn(), withdrawContractVersion: vi.fn(),
}));
vi.mock('../../auth/AuthContext', () => ({ useOptionalAuth: () => ({ session: { name: 'Ana Pérez' } }) }));

const sha = 'b'.repeat(64);
const document = { contractId: 'c-1', versionId: 'v-1', contractCode: 'CTR-2026-0001', contractStatus: 'Draft', airlineName: 'Demo Air',
  airlineCode: 'DM', airlineLegalName: 'Demo Air S.A.', versionNumber: 2, versionStatus: 'Approved', validFrom: '2026-11-03',
  validTo: '2027-11-02', currencyCode: 'USD', stations: ['PUJ · Punta Cana'], terms: 'Pago a 30 días.', signedOn: null,
  rates: [], signatures: [], contentSha256: sha, signableBy: 'Aviam', validity: null };

afterEach(() => { cleanup(); vi.clearAllMocks(); });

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
