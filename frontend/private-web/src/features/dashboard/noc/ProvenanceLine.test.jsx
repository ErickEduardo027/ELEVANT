import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createTranslator } from '../../../i18n/languageStore';
import { OCC_MAP_IDLE, OccMapContext } from '../../maps/core/OccMapContext';
import { consoleMessages } from './consoleMessages';
import ProvenanceLine, { provenanceSentences } from './ProvenanceLine';

// The provenance line under the console's map (contratos 2.5, owner decision 6): one sentence per source, only when it
// applies, the age of the aircraft on the server's clock.

const t = createTranslator(consoleMessages, 'es');
const NOW = Date.parse('2026-11-14T15:00:00Z');
const SOURCE = { name: 'Red ADS-B de prueba', homeUrl: 'https://example.org/adsb', licenseName: 'Datos', licenseUrl: null };
const picture = (overrides = {}) => ({ status: 'Live', source: SOURCE, serverTime: NOW - 4_000, ageSeconds: 2,
  ...overrides });
const words = input => provenanceSentences({ t, ...input }).map(sentence => sentence.text);

afterEach(cleanup);

describe('provenanceSentences', () => {
  it('says each source only when it applies, in order', () => {
    expect(words({ stands: [{ locationSource: 'reference' }, { locationSource: 'occ' }], picture: picture(),
      situation: { aircraft: [{ quality: 'estimated' }, { quality: 'estimated' }, { quality: 'live' }] },
      flights: [{ isDemo: true }], nowMs: NOW })).toEqual([
      'Posiciones: referencia interna sin verificar.', 'Aviones: Red ADS-B de prueba, hace 6 s.',
      '2 posiciones estimadas.', 'Incluye un vuelo demo.',
    ]);
    // Stands placed by OCC, one estimated aircraft, no demo flight.
    expect(words({ stands: [{ locationSource: 'occ' }], picture: picture(),
      situation: { aircraft: [{ quality: 'estimated' }, { quality: 'estimated', hiddenInStand: true }] },
      flights: [{ isDemo: false }], nowMs: NOW })).toEqual(['Aviones: Red ADS-B de prueba, hace 6 s.',
      '1 posición estimada.']);
  });

  it('counts an old picture in minutes and says when there is no live traffic', () => {
    expect(words({ picture: picture({ status: 'Stale', ageSeconds: 200 }), nowMs: NOW }))
      .toEqual(['Aviones: Red ADS-B de prueba, hace 3 min.']);
    expect(words({ picture: picture({ status: 'Disabled', source: null }), nowMs: NOW }))
      .toEqual(['Aviones: sin tráfico en vivo.']);
    // Before the first picture nothing is said of the aircraft.
    expect(words({ picture: null, nowMs: NOW })).toEqual([]);
  });

  it('says the data are frozen, with the station time it holds, while the movement is paused (PAN-07)', () => {
    // 15:00 UTC is 11:00 in Punta Cana; the age is not counted any more.
    expect(words({ picture: picture(), nowMs: NOW, frozenAt: NOW - 30_000 }))
      .toEqual(['Aviones: Red ADS-B de prueba, datos congelados desde las 10:59.']);
    // Without live traffic there is nothing to freeze.
    expect(words({ picture: picture({ status: 'Disabled', source: null }), frozenAt: NOW }))
      .toEqual(['Aviones: sin tráfico en vivo.']);
    const en = createTranslator(consoleMessages, 'en');
    expect(provenanceSentences({ picture: picture(), frozenAt: NOW, locale: 'en-US', t: en }).map(item => item.text))
      .toEqual(['Aircraft: Red ADS-B de prueba, data frozen since 11:00.']);
  });
});

describe('ProvenanceLine', () => {
  it('renders the sentences in one line, and nothing without any', () => {
    const { rerender } = render(<ProvenanceLine stands={[{ locationSource: 'reference' }]} picture={null} />);
    expect(screen.getByTestId('occ-console-provenance')).toHaveTextContent('Posiciones: referencia interna sin verificar.');
    rerender(<ProvenanceLine stands={[]} picture={null} />);
    expect(screen.queryByTestId('occ-console-provenance')).not.toBeInTheDocument();
  });

  it('reads the pause from the map it sits on', () => {
    const motion = { available: true, paused: true, pausedAt: NOW, dataAt: NOW - 60_000, pause() {}, resume() {} };
    render(
      <OccMapContext.Provider value={{ ...OCC_MAP_IDLE, motion }}>
        <ProvenanceLine picture={picture()} clock={{ now: () => NOW }} />
      </OccMapContext.Provider>,
    );
    expect(screen.getByTestId('occ-console-provenance'))
      .toHaveTextContent('Aviones: Red ADS-B de prueba, datos congelados desde las 10:59.');
  });
});
