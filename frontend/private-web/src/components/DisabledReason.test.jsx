import { cleanup, render, screen } from '@testing-library/react';
import { useId } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { findLegacyColourClasses } from '../styles/occLegacyBridge';
import { OCC_LEGACY_BRIDGE } from '../styles/occLegacyBridgeMap';
import DisabledReason from './DisabledReason';
import { hasReason } from './reasonList';

afterEach(cleanup);

const bridged = new Set(OCC_LEGACY_BRIDGE.flatMap(entry => entry.classes));

// A button that is not an OccButton, explained as the JSDoc of DisabledReason shows.
function AssignButton({ agentId = '', stands = [] }) {
  const reasonId = useId();
  const missing = [!agentId && 'Elige un agente.', stands.length === 0 && 'Elige al menos una posición.'];
  const blocked = hasReason(missing);
  return (
    <div>
      <button type="submit" disabled={blocked} aria-describedby={blocked ? reasonId : undefined}>Asignar</button>
      <DisabledReason id={reasonId} reason={missing} />
    </div>
  );
}

describe('DisabledReason', () => {
  it('draws nothing without a reason, so a screen can always render it', () => {
    for (const reason of [undefined, null, '', '   ', [], [false, null, ''], [[], ['']]]) {
      const { container, unmount } = render(<DisabledReason id="reason" reason={reason} />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it('one reason is a line, several a list, without empty or repeated items', () => {
    const { rerender } = render(<DisabledReason id="reason" reason="  Elige un agente. " className="mt-1" />);
    const line = document.getElementById('reason');
    expect(line.tagName).toBe('P');
    expect(line).toHaveTextContent(/^Elige un agente\.$/);
    expect(line).toHaveAttribute('data-disabled-reason');
    // Secondary text, never the red of an error: the button is not wrong, it is waiting for something.
    expect(line).toHaveClass('text-xs', 'text-text-secondary-light', 'dark:text-text-secondary-dark');
    expect(line.className.split(/\s+/).filter(Boolean).at(-1)).toBe('mt-1');

    rerender(<DisabledReason id="reason" reason={[
      'Elige un agente.', false, 'Elige al menos una posición.', 'Elige un agente.', ['Falta la hora de inicio.'],
    ]} />);
    const list = screen.getByRole('list');
    expect(list).toHaveAttribute('id', 'reason');
    expect(list).toHaveAttribute('data-disabled-reason');
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([
      'Elige un agente.', 'Elige al menos una posición.', 'Falta la hora de inicio.',
    ]);
  });

  it('a disabled button says why with aria-describedby, and the reason goes when the button can act', () => {
    const { rerender } = render(<AssignButton />);
    const button = screen.getByRole('button', { name: 'Asignar' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('Elige un agente. Elige al menos una posición.');

    rerender(<AssignButton agentId="a1" />);
    expect(button).toHaveAccessibleDescription('Elige al menos una posición.');
    expect(screen.getByText('Elige al menos una posición.').tagName).toBe('P');

    rerender(<AssignButton agentId="a1" stands={['C1']} />);
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute('aria-describedby');
    expect(document.querySelector('[data-disabled-reason]')).toBeNull();
  });

  it('uses only legacy classes the OCC bridge repaints, so it reads on any screen', () => {
    render(<DisabledReason id="reason" reason={['Uno.', 'Dos.']} />);
    const used = findLegacyColourClasses(document.getElementById('reason').className);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter(className => !bridged.has(className))).toEqual([]);
  });
});
