import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlanningHeader from './PlanningHeader';

describe('PlanningHeader', () => {
  it('is the page toolbar with its h1 and the three commands', () => {
    render(<PlanningHeader onRefresh={() => {}} />);

    // The page's h1 alone (design E.1): no breadcrumb above it and no paragraph under it.
    expect(screen.getByRole('heading', { level: 1, name: 'Planificación Operativa' })).toBeInTheDocument();
    expect(screen.queryByText('Dashboard / Planificación Operativa')).not.toBeInTheDocument();
    expect(screen.getByRole('toolbar', { name: 'Planificación Operativa' })).toBeInTheDocument();
  });

  it('keeps refresh available', async () => {
    const onRefresh = vi.fn();
    render(<PlanningHeader onRefresh={onRefresh} />);

    const button = screen.getByRole('button', { name: 'Actualizar' });
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('explains why creating or importing is unavailable and offers no export placeholder (3-N28)', () => {
    render(<PlanningHeader onRefresh={() => {}} />);

    // 10-dic: the reason is written under the buttons, once for both, and each disabled button names it.
    const reason = screen.getByText('Elija una estación y una fecha de su alcance para planificar.');
    expect(reason).toHaveAttribute('data-disabled-reason');
    for (const label of ['Nuevo vuelo', 'Importar vuelos']) {
      const button = screen.getByRole('button', { name: label });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('title', 'Elija una estación y una fecha de su alcance para planificar.');
      expect(button.getAttribute('aria-describedby')).toContain(reason.id);
    }
    expect(screen.queryByRole('button', { name: 'Exportar' })).not.toBeInTheDocument();
    expect(screen.queryByTitle('Próximamente')).not.toBeInTheDocument();
  });

  it('says why «Nuevo vuelo» waits once the station and date are in scope (10-dic)', () => {
    render(<PlanningHeader onRefresh={() => {}} canImport createReason="Espere a que cargue la planificación del día." />);

    const create = screen.getByRole('button', { name: 'Nuevo vuelo' });
    expect(create).toBeDisabled();
    expect(screen.getByText('Espere a que cargue la planificación del día.')).toHaveAttribute('data-disabled-reason');
    expect(create).toHaveAttribute('title', 'Espere a que cargue la planificación del día.');
    expect(screen.getByRole('button', { name: 'Importar vuelos' })).toBeEnabled();
    expect(screen.queryByText('Elija una estación y una fecha de su alcance para planificar.')).not.toBeInTheDocument();
  });

  it('enables creating and importing for a station and date in scope', async () => {
    const onCreate = vi.fn();
    render(<PlanningHeader onRefresh={() => {}} onCreate={onCreate} canCreate canImport onImport={() => {}} />);

    await userEvent.click(screen.getByRole('button', { name: 'Nuevo vuelo' }));
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Importar vuelos' })).toBeEnabled();
    expect(document.querySelector('[data-disabled-reason]')).toBeNull();
  });
});