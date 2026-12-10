import { cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TOOLTIP_GAP } from './floatingPlacement';
import Tooltip from './Tooltip';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const rect = (left, top, width, height) => ({
  left, top, width, height, right: left + width, bottom: top + height, x: left, y: top,
});

// An element of the page at a given place (jsdom lays nothing out).
function placed(box) {
  const element = document.createElement('div');
  document.body.append(element);
  const spy = vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(box);
  return { element, moveTo: next => spy.mockReturnValue(next) };
}

describe('Tooltip', () => {
  it('is an empty, hidden tooltip while closed, and its text while open', () => {
    const anchor = placed(rect(100, 200, 300, 36)).element;
    const { rerender } = render(
      <Tooltip id="agent-reason" open={false} anchor={anchor} className="bg-occ-panel-float" data-testid="reason">
        Permiso X vencido.
      </Tooltip>,
    );
    const tooltip = screen.getByTestId('reason');
    expect(tooltip).toHaveAttribute('role', 'tooltip');
    expect(tooltip).toHaveAttribute('id', 'agent-reason');
    expect(tooltip).not.toBeVisible();
    expect(tooltip).toBeEmptyDOMElement();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    rerender(
      <Tooltip id="agent-reason" open anchor={anchor} className="bg-occ-panel-float" data-testid="reason">
        Permiso X vencido.
      </Tooltip>,
    );
    expect(screen.getByRole('tooltip')).toBe(tooltip);
    expect(tooltip).toBeVisible();
    expect(tooltip).toHaveTextContent('Permiso X vencido.');
    // Floating in place, never in the pointer's way, over the page and under a dialog; the caller paints it.
    expect(tooltip).toHaveClass('pointer-events-none', 'fixed', 'z-drawer', 'max-w-xs', 'bg-occ-panel-float');
  });

  it('sits beside what it must not cover, level with its anchor: a ref, a function or an element', () => {
    const list = placed(rect(100, 140, 300, 240));
    const option = placed(rect(100, 200, 300, 36));
    const anchorRef = createRef();
    anchorRef.current = option.element;
    const forms = [anchorRef, () => option.element, option.element];
    for (const anchor of forms) {
      const { unmount } = render(<Tooltip id="reason" open anchor={anchor} avoid={list.element}>Motivo</Tooltip>);
      const tooltip = screen.getByRole('tooltip');
      expect(tooltip.style.left).toBe(`${400 + TOOLTIP_GAP}px`);
      expect(tooltip.style.top).toBe('200px');
      expect(tooltip).toHaveAttribute('data-side', 'end');
      unmount();
    }

    // Without `avoid` it only keeps off its anchor.
    render(<Tooltip id="reason" open anchor={option.element}>Motivo</Tooltip>);
    expect(screen.getByRole('tooltip').style.left).toBe(`${400 + TOOLTIP_GAP}px`);
  });

  it('follows its anchor on a scroll, and hides when the anchor is gone', () => {
    const list = placed(rect(100, 140, 300, 240));
    const option = placed(rect(100, 200, 300, 36));
    let current = option.element;
    render(<Tooltip id="reason" open anchor={() => current} avoid={list.element}>Motivo</Tooltip>);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.style.top).toBe('200px');

    // The list scrolls: the option moves up, and the tooltip with it.
    option.moveTo(rect(100, 160, 300, 36));
    list.element.dispatchEvent(new Event('scroll'));
    expect(tooltip.style.top).toBe('160px');
    expect(tooltip.style.visibility).toBe('');

    // Scrolled out of its list, the option no longer shows, and neither does its tooltip.
    option.moveTo(rect(100, 100, 300, 36));
    window.dispatchEvent(new Event('resize'));
    expect(tooltip.style.visibility).toBe('hidden');

    current = null;
    window.dispatchEvent(new Event('resize'));
    expect(tooltip.style.visibility).toBe('hidden');
  });
});
