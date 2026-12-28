import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import manifest from '../../../../public/models/aircraft/manifest.json';
import logos from '../../../../public/models/liveries/logos/logos.json';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../../i18n/languageStore';
import { isOverlayOpen } from '../../occ-ui/occShortcuts';
import { logoCredits, modelCredits } from '../core/credits';
import MapCreditsDialog from './MapCreditsDialog';

afterEach(() => {
  cleanup();
  act(() => resetLanguageForTests('es'));
});

const CREDITS = Object.freeze({ models: modelCredits(manifest), logos: logoCredits(logos) });
const ADSB = { name: 'adsb.fi', homeUrl: 'https://adsb.fi/', licenseName: 'Uso personal', licenseUrl: 'https://adsb.fi/terms' };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

// A map's attribution in miniature: the link that opens the dialog, and the dialog.
function Host({ loader, aircraftSource = null }) {
  const [open, setOpen] = useState(false);
  const link = useRef(null);
  return (
    <LanguageScope>
      <a ref={link} href="#creditos-del-mapa" role="button" onClick={event => { event.preventDefault(); setOpen(true); }}>
        Créditos y licencias
      </a>
      <MapCreditsDialog open={open} onClose={() => setOpen(false)} loader={loader} aircraftSource={aircraftSource} />
    </LanguageScope>
  );
}

const openDialog = async () => {
  const link = screen.getByRole('button', { name: 'Créditos y licencias' });
  link.focus();
  await act(async () => { fireEvent.click(link); });
  return screen.getByRole('dialog', { name: 'Créditos y licencias' });
};

describe('MapCreditsDialog (PR M5)', () => {
  it('is a modal dialog in Spanish with the models, the logos and the data, reading the files once', async () => {
    const loader = vi.fn(() => Promise.resolve(CREDITS));
    render(<Host loader={loader} aircraftSource={ADSB} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    const dialog = await openDialog();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription(/modelos 3D, logotipos, datos y teselas/);
    // Drawn on the body, outside the map's layout container, inside a wrapper with the OCC scope so its tokens,
    // light theme and focus ring resolve (review of 2026-11-28).
    const scope = dialog.closest('[data-occ-dialog]').parentElement;
    expect(scope.parentElement).toBe(document.body);
    expect(scope).toHaveAttribute('data-department', 'occ');
    expect(dialog.closest("[data-department='occ']")).toBe(scope);
    expect(isOverlayOpen(document)).toBe(true);
    expect(loader).toHaveBeenCalledTimes(1);

    expect(within(dialog).getAllByRole('heading', { level: 3 }).map(heading => heading.textContent))
      .toEqual(['Modelos 3D de aviones', 'Logotipos de aerolíneas', 'Datos y mapas base']);

    // One article per model of the manifest v2, named by its type, with its licence, its sources (each with its role,
    // repository at its commit, licence, authors and origin), its modification and its files.
    const models = within(dialog).getByRole('region', { name: 'Modelos 3D de aviones' });
    expect(within(models).getAllByRole('article')).toHaveLength(Object.keys(manifest.aircraft).length);
    const a320 = within(models).getByRole('article', { name: 'A320 · Airbus A320' });
    expect(a320).toHaveTextContent('LicenciaGPL-2.0-only');
    expect(a320).toHaveTextContent(`Modificado: ${manifest.aircraft.A320.changeDate}, ELEVANT / AVIAM`);
    expect(a320).not.toHaveTextContent('Adaptado del modelo de un tipo hermano.');
    const sources = within(a320).getByRole('list', { name: 'Fuentes del A320' });
    const [source] = within(sources).getAllByRole('listitem');
    const pinned = manifest.aircraft.A320.sources[0];
    expect(source).toHaveTextContent(`Modelo 3D: legoboyvdlp/A320-family (commit ${pinned.commit.slice(0, 7)}) · GPL-2.0-only`);
    expect(source).toHaveTextContent(/Autoría: Semir Gebran/);
    const link = within(source).getByRole('link', { name: 'legoboyvdlp/A320-family' });
    expect(link).toHaveAttribute('href', `https://github.com/legoboyvdlp/A320-family/tree/${pinned.commit}`);
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const files = within(a320).getByRole('list', { name: 'Archivos del A320' });
    expect(within(files).getAllByRole('link').map(anchor => [anchor.textContent, anchor.getAttribute('href')])).toEqual([
      ['LICENSE', '/models/aircraft/A320/LICENSE'], ['NOTICE.md', '/models/aircraft/A320/NOTICE.md'],
      ['SOURCE.md', '/models/aircraft/A320/SOURCE.md'],
    ]);

    // A proxy says it is adapted from a sibling's model; an upstream that is no repository stays text.
    const a339 = within(models).getByRole('article', { name: /^A339 · / });
    expect(a339).toHaveTextContent('Adaptado del modelo de un tipo hermano.');
    // Its upstream (PR 6 of Modelos 3D v2: JMaverick16's A330-300) is a sentence, no link.
    expect(within(a339).getByRole('link', { name: 'JMaverick16/Airbus_A330' }))
      .toHaveAttribute('href', expect.stringMatching(/^https:\/\/github\.com\/JMaverick16\/Airbus_A330/));
    expect(within(a339).getByText(manifest.aircraft.A339.sources[0].upstream)).toBeInTheDocument();
    const at76 = within(models).getByRole('article', { name: /^AT76 · / });
    expect(at76).toHaveTextContent(manifest.aircraft.AT76.licence);
    expect(within(at76).queryByRole('link', { name: /ATR 72/ })).toBeNull();
    expect(models).toHaveTextContent('Un tipo sin modelo (como el B763) usa el modelo propio de la app.');
    expect(within(models).queryByRole('article', { name: /^B763 · / })).toBeNull();

    // The logos: public domain below the threshold of originality, trademarks of their owners, demonstrative use.
    const logosRegion = within(dialog).getByRole('region', { name: 'Logotipos de aerolíneas' });
    expect(logosRegion).toHaveTextContent('de dominio público por no alcanzar el umbral de originalidad');
    expect(logosRegion).toHaveTextContent('Son marcas de sus titulares');
    expect(logosRegion).toHaveTextContent('como uso demostrativo y sin afiliación, patrocinio ni aval');
    expect(within(logosRegion).getAllByRole('link', { name: 'Archivo en Commons' })).toHaveLength(12);
    expect(logosRegion).toHaveTextContent('Delta Air Lines (DL) · Archivo en Commons · PD-textlogo · marca registrada');
    expect(logosRegion).toHaveTextContent('llevan su código IATA en la deriva');

    // The data and tiles, with the aircraft data's source of the traffic on screen.
    const data = within(dialog).getByRole('region', { name: 'Datos y mapas base' });
    for (const name of ['© OpenStreetMap contributors', 'OpenFreeMap', '© OpenMapTiles', 'OurAirports', 'NASA GIBS',
      'NOAA Aviation Weather Center', 'Manrope', 'SIL Open Font License 1.1']) {
      expect(within(data).getAllByRole('link', { name }).length, name).toBeGreaterThan(0);
    }
    expect(within(data).getByRole('link', { name: 'adsb.fi' })).toHaveAttribute('href', 'https://adsb.fi/');
    expect(within(data).getByRole('link', { name: 'Uso personal' })).toHaveAttribute('href', 'https://adsb.fi/terms');
    for (const anchor of within(dialog).getAllByRole('link')) {
      expect(anchor.getAttribute('href'), anchor.textContent).toMatch(/^(https:\/\/|\/models\/aircraft\/[A-Z0-9]+\/)/);
      expect(anchor).toHaveAttribute('target', '_blank');
    }
  });

  it('starts on its close button, keeps Tab inside, closes with Esc and gives the focus back to the link', async () => {
    render(<Host loader={() => Promise.resolve(CREDITS)} />);
    const dialog = await openDialog();
    const close = within(dialog).getByRole('button', { name: 'Cerrar' });
    expect(document.activeElement).toBe(close);
    // Shift+Tab from the first control goes to the last one, inside the dialog.
    fireEvent.keyDown(document.activeElement, { key: 'Tab', shiftKey: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(close);

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => { document.activeElement.dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Créditos y licencias' }));
  });

  it('says it is loading, then offers «Reintentar» after a failure, and lists once it reads', async () => {
    const first = deferred();
    const loader = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(Promise.resolve(CREDITS));
    render(<Host loader={loader} />);
    const dialog = await openDialog();
    expect(within(dialog).getByRole('status')).toHaveTextContent('Cargando créditos…');
    // The data part does not wait for the files, and without traffic it says where the aircraft source shows.
    expect(dialog).toHaveTextContent('OpenFreeMap');
    expect(dialog).toHaveTextContent('se acredita en el mapa mientras hay tráfico en pantalla');

    await act(async () => { first.reject(new Error('503')); });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('No se pudieron cargar los créditos de los modelos y los logotipos.');
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Reintentar' })); });
    expect(loader).toHaveBeenCalledTimes(2);
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getAllByRole('article')).toHaveLength(Object.keys(manifest.aircraft).length);
  });

  it('speaks English on an English screen', async () => {
    act(() => resetLanguageForTests('en'));
    render(
      <LanguageScope>
        <MapCreditsDialog open onClose={() => {}} loader={() => Promise.resolve({ models: [], logos: [] })} />
      </LanguageScope>,
    );
    await act(async () => {});
    const dialog = screen.getByRole('dialog', { name: 'Credits and licenses' });
    expect(dialog).toHaveTextContent('There are no 3D models in this installation.');
    expect(within(dialog).getAllByRole('heading', { level: 3 }).map(heading => heading.textContent))
      .toEqual(['Aircraft 3D models', 'Airline logos', 'Data and base maps']);
  });

  it('frames in English what the models file records in Spanish, marked as Spanish (TRA-11)', async () => {
    act(() => resetLanguageForTests('en'));
    render(
      <LanguageScope>
        <MapCreditsDialog open onClose={() => {}} loader={() => Promise.resolve(CREDITS)}
          aircraftSource={{ ...ADSB, licenseName: 'Uso personal y no comercial' }} />
      </LanguageScope>,
    );
    await act(async () => {});
    const dialog = screen.getByRole('dialog', { name: 'Credits and licenses' });
    expect(dialog).toHaveTextContent("The authors and origin of each model's sources are quoted as its manifest records them");
    // The labels are English; the name, the authors and the origin are the manifest's Spanish.
    const at76 = within(dialog).getByRole('article', { name: `AT76 · ${manifest.aircraft.AT76.name}` });
    expect(within(at76).getByText(manifest.aircraft.AT76.name)).toHaveAttribute('lang', 'es');
    expect(within(at76).getByText(manifest.aircraft.AT76.sources[0].upstream)).toHaveAttribute('lang', 'es');
    expect(within(at76).getByText('3D model')).toBeInTheDocument();
    const a339 = within(dialog).getByRole('article', { name: /^A339/ });
    expect(within(a339).getByText(manifest.aircraft.A339.sources[0].upstream)).toHaveAttribute('lang', 'es');
    expect(a339).toHaveTextContent('Adapted from the model of a sibling type.');
    // The licence the API names in Spanish is said in English (PAN-14).
    const data = within(dialog).getByRole('region', { name: 'Data and base maps' });
    expect(within(data).getByRole('link', { name: 'Personal and non-commercial use' })).toBeInTheDocument();
    expect(within(data).getAllByRole('link', { name: 'Iowa Environmental Mesonet (NWS TJUA)' })).toHaveLength(1);
  });

  it('says nothing more in Spanish, the language the file is written in', async () => {
    render(<MapCreditsDialog open onClose={() => {}} loader={() => Promise.resolve(CREDITS)} />);
    await act(async () => {});
    const dialog = screen.getByRole('dialog', { name: 'Créditos y licencias' });
    expect(dialog).not.toHaveTextContent('NOTICE.md records');
    expect(within(dialog).getByRole('region', { name: 'Datos y mapas base' })).toHaveTextContent('Radar meteorológico');
  });
});
