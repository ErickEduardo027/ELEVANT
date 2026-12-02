import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSource } from '../../../styles/occSourceScan';
import { OccMapContext } from '../core/OccMapContext';
import { MAP_COLORS } from '../style/mapColors';
import AltitudeLegend, { ALTITUDE_HEIGHT_PROPERTY, altitudeTicks, keyRoomOf } from './AltitudeLegend';

afterEach(cleanup);

const withTraffic = { trafficOnScreen: { kinds: ['other'], tags: [], trails: [], route: [] }, engineStatus: 'ready' };
function renderLegend(context = withTraffic, props = {}) {
  return render(<OccMapContext.Provider value={context}><AltitudeLegend {...props} /></OccMapContext.Provider>);
}

describe('AltitudeLegend', () => {
  it('the ticks of the owner: 0 to 40,000+, evenly spaced, in the number format of the readings (MON-10, PAN-16)', () => {
    const ticks = altitudeTicks();
    const readings = new Intl.NumberFormat('es-DO');
    expect(ticks.map(tick => tick.text)).toEqual([0, 500, 1000, 2000, 4000, 6000, 8000, 10000, 20000, 30000, 40000]
      .map((feet, index, all) => `${readings.format(feet)}${index === all.length - 1 ? '+' : ''}`));
    // PAN-16: the thousands as the rest of the OCC writes them, no thin spaces.
    expect(ticks.map(tick => tick.text)).toEqual(['0', '500', '1,000', '2,000', '4,000', '6,000',
      '8,000', '10,000', '20,000', '30,000', '40,000+']);
    expect(ticks.map(tick => tick.text).join(' ')).not.toMatch(/[\u2009\u202f]/);
    expect(altitudeTicks('en-US').at(-1).text).toBe('40,000+');
    expect(ticks[0].at).toBe(0);
    expect(ticks.at(-1).at).toBe(100);
    expect(ticks[5].at).toBe(50);
  });

  it('draws «Altitud (ft)», the gradient of the aircraft and the grey of the ground, and folds', async () => {
    renderLegend();
    const legend = screen.getByTestId('altitude-legend');
    expect(legend).toHaveTextContent('Altitud (ft)');
    expect(legend).toHaveTextContent('En tierra');
    const bar = legend.querySelector('[data-altitude-bar]');
    expect(bar.style.backgroundImage).toContain('linear-gradient');
    expect(legend.querySelectorAll('[data-altitude-tick]')).toHaveLength(11);
    expect(screen.getByRole('img', { name: 'Escala de colores por altitud, en pies' })).toBeInTheDocument();
    expect(legend.querySelector('[data-altitude-ground]').style.backgroundColor).not.toBe('');
    expect(MAP_COLORS.dark.altitude.ground).toMatch(/^#/);
    const button = screen.getByRole('button', { name: /Altitud/ });
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(legend).toHaveAttribute('data-open', 'false');
    expect(legend.querySelector('[data-altitude-bar]')).toBeNull();
    await userEvent.click(button);
    expect(legend.querySelectorAll('[data-altitude-tick]')).toHaveLength(11);
  });

  it('shows nothing without traffic on screen or on a map that cannot draw', () => {
    renderLegend({ ...withTraffic, trafficOnScreen: { kinds: [], tags: [], trails: [], route: [] } });
    expect(screen.queryByTestId('altitude-legend')).toBeNull();
    cleanup();
    renderLegend({ ...withTraffic, engineStatus: 'unavailable' });
    expect(screen.queryByTestId('altitude-legend')).toBeNull();
  });

  it('keeps «40,000+» inside its box and leaves room for the nautical scale of Rampa (PAN-13, MON-15)', () => {
    renderLegend();
    const legend = screen.getByTestId('altitude-legend');
    const ticks = [...legend.querySelectorAll('[data-altitude-tick]')];
    expect(ticks.at(-1)).toHaveAttribute('data-altitude-tick', '40000');
    expect(ticks.at(-1).className).toContain('-translate-x-full');
    expect(ticks.at(-1).className).not.toContain('-translate-x-1/2');
    // «0» starts at the bar's start (QA of 2026-11-29), the middle ones are centred on their stops.
    expect(ticks[0].className).toContain('translate-x-0');
    expect(ticks[0].className).not.toContain('-translate-x-1/2');
    for (const tick of ticks.slice(1, -1)) expect(tick.className).toContain('-translate-x-1/2');
    // The key and the scale leave 9rem for MapLibre's nautical scale, 126 px wide in Rampa.
    const css = readSource('src/styles/occ-map.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/--occ-map-scale-room:\s*9rem;/);
    expect(css).not.toMatch(/- 7rem/);
    expect(css.match(/- var\(--occ-map-scale-room\)/g)).toHaveLength(2);
    // With «40,000+» at the end, «30,000» gives way on any scale the key can be (at most 30rem wide).
    expect(css).toMatch(/@container \(max-width: 38rem\) \{\s*\.occ-map \.occ-map-altitude \[data-altitude-tick="30000"\] \{\s*visibility: hidden;/);
  });

  it('never prints «0» over «40,000+» nor cuts «En tierra» on the narrowest key (QA of 2026-11-29, 1366 px)', () => {
    renderLegend();
    const legend = screen.getByTestId('altitude-legend');
    // The bar spans the whole box: no inner padding that would shrink it further.
    const scale = legend.querySelector('[role="img"]');
    expect(scale.className.split(' ').some(name => name.startsWith('px-'))).toBe(false);
    // «En tierra» may break in two lines; it is never cut to one.
    const ground = legend.querySelector('[data-altitude-ground-label]');
    expect(ground.className).not.toContain('whitespace-nowrap');
    expect(ground.className).toContain('min-w-0');
    // 0 (6 px) and «40,000+» (7 characters of 6 px) fit in the content of the narrowest open key, 5rem less its padding.
    const css = readSource('src/styles/occ-map.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/\.occ-map \.occ-map-altitude\[data-open="true"\] \{\s*min-width: 5rem;/);
    expect(6 + 7 * 6).toBeLessThan(80 - 2 * 10);
  });

  it('beside the open panel of «Seguir en 3D» takes the whole width, the nautical scale over it (CN-73)', () => {
    // VPS run of 2 December 2026 (p09-key-1440): Monitoreo at 1440 px, beside its board, the key was a column of some
    // 176 px with only «0» and «40,000+», and the credit cut to «Datos de aeronaves: adsb…».
    const root = document.createElement('div');
    root.className = 'occ-map';
    document.body.append(root);
    try {
      const view = render(<OccMapContext.Provider value={withTraffic}><AltitudeLegend /></OccMapContext.Provider>,
        { container: root });
      // The scale writes its height on the map, and takes it away with it.
      expect(root.style.getPropertyValue(ALTITUDE_HEIGHT_PROPERTY)).toMatch(/^\d+px$/);
      view.unmount();
      expect(root.style.getPropertyValue(ALTITUDE_HEIGHT_PROPERTY)).toBe('');
    } finally {
      root.remove();
    }
    const css = readSource('src/styles/occ-map.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const open = '.occ-map:has(.occ-map-follow-panel[data-open="true"])';
    const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // The last rule with that selector: the one that wins.
    const rule = selector => [...css.matchAll(new RegExp(`${escape(selector)}\\s*\\{([^}]*)\\}`, 'g'))].at(-1)?.[1] ?? '';
    expect(css).toMatch(/\.occ-map:has\(\.occ-map-follow-panel\[data-open="true"\]\) \.occ-map-altitude\[data-open="true"\] \{\s*width: min\(30rem, calc\(100% - var\(--occ-map-inset-left, 0px\) - var\(--occ-map-clear-right\) - 2 \* var\(--occ-map-gap\)\)\);/);
    expect(rule(`${open} .occ-map-credit`)).toContain('- var(--occ-map-attrib-room)');
    expect(rule(`${open} .occ-map-credit`)).not.toContain('scale-room');
    expect(css).toMatch(/--occ-map-attrib-room:\s*3rem;/);
    expect(rule(`${open} > .occ-map-host .maplibregl-ctrl-bottom-right .maplibregl-ctrl-scale`))
      .toMatch(/margin-bottom:\s*calc\(10px \+ var\(--occ-map-altitude-height, 0px\)\)/);
  });

  it('tells the map where it sits, so the 2D «Seguir» frames the aircraft over it, and null when it goes (CN-74)', () => {
    // VPS run of 2 December 2026 (noc/mon/f2-stale-P57027): the map at 248,48 of the window, the key at 664,790.
    const root = document.createElement('div');
    root.className = 'occ-map';
    document.body.append(root);
    const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height, width, height,
      x: left, y: top, toJSON: () => ({}) });
    const rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
      if (this === root) return box(248, 48, 1192, 852);
      if (this.dataset?.testid === 'altitude-legend') return box(664, 790, 480, 66);
      return box(0, 0, 0, 0);
    });
    const setKey = vi.fn();
    try {
      const view = render(<OccMapContext.Provider value={{ ...withTraffic, follow: { setKey } }}><AltitudeLegend />
      </OccMapContext.Provider>, { container: root });
      expect(setKey).toHaveBeenLastCalledWith({ left: 416, top: 742, right: 896, bottom: 808 });
      expect(keyRoomOf(screen.getByTestId('altitude-legend'))).toEqual({ left: 416, top: 742, right: 896, bottom: 808 });
      view.unmount();
      expect(setKey).toHaveBeenLastCalledWith(null);
    } finally {
      rects.mockRestore();
      root.remove();
    }
    // Outside a map, or without size, there is nothing to tell.
    expect(keyRoomOf(document.createElement('div'))).toBeNull();
  });
});
