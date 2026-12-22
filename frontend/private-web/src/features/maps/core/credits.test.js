import { afterEach, describe, expect, it, vi } from 'vitest';
import manifest from '../../../../public/models/aircraft/manifest.json';
import logos from '../../../../public/models/liveries/logos/logos.json';
import { MODELS_BASE_URL as LOADER_BASE_URL } from '../aircraft/gltfModels';
import { LOGO_IATA } from '../aircraft/liveries';
import { RADAR_CREDITS } from '../traffic/weatherLayers';
import { AIRFIELD_ATTRIBUTION, FIXED_ATTRIBUTION, GIBS_ATTRIBUTION, OURAIRPORTS_ATTRIBUTION } from './attribution';
import {
  CREDITS_FILES, DATA_CREDITS, LOGO_AIRLINES, MODELS_BASE_URL, MODEL_NOTICES, loadCredits, logoCredits, modelCredits, resetCreditsForTests,
} from './credits';

afterEach(() => resetCreditsForTests());

const ok = body => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
const hrefsOf = html => [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]);

// Modelos 3D v2 (PR 4): every count follows the manifest v2 (its `aircraft`), never a fixed number of types.
const TYPES = Object.keys(manifest.aircraft).sort();

describe('map credits (PR M5)', () => {
  it('lists every model of the manifest v2 with its licence, date and sources, each with its role', () => {
    const models = modelCredits(manifest);
    expect(models.map(model => model.icao)).toEqual(TYPES);
    expect(models.length).toBeGreaterThan(0);
    // B763 stays procedural: it has no model and no credit.
    expect(models.some(model => model.icao === 'B763')).toBe(false);
    for (const model of models) {
      const entry = manifest.aircraft[model.icao];
      expect(model, model.icao).toMatchObject({ name: entry.name, proxy: entry.proxy, licence: entry.licence,
        changeDate: entry.changeDate });
      expect(model.sources.map(source => source.role), model.icao).toEqual(entry.sources.map(source => source.role));
      expect(model.notices).toEqual(MODEL_NOTICES.map(file => ({ file, href: `/models/aircraft/${model.icao}/${file}` })));
    }

    // The A320 is the pilot's real model: one source, legoboyvdlp's A320-family at its commit, with its authors.
    const a320 = models.find(model => model.icao === 'A320');
    expect(a320).toMatchObject({ name: 'Airbus A320', proxy: false, licence: 'GPL-2.0-only' });
    expect(a320.sources).toHaveLength(1);
    const [source] = a320.sources;
    const pinned = manifest.aircraft.A320.sources[0].commit;
    expect(source).toMatchObject({ role: 'model', repository: 'legoboyvdlp/A320-family',
      repositoryUrl: 'https://github.com/legoboyvdlp/A320-family', commit: pinned,
      sourceUrl: `https://github.com/legoboyvdlp/A320-family/tree/${pinned}`, licence: 'GPL-2.0-only', upstream: '',
      upstreamUrl: null });
    expect(source.authors.join(' ')).toContain('Semir Gebran');

    // The A320neo is real since the PR 5 of Modelos 3D v2: legoboyvdlp's, with no upstream.
    const a20n = models.find(model => model.icao === 'A20N');
    expect(a20n).toMatchObject({ proxy: false, licence: 'GPL-2.0-only' });
    expect(a20n.sources[0]).toMatchObject({ repository: 'legoboyvdlp/A320-family', upstream: '', upstreamUrl: null });

    // A proxy says so; an upstream named as GitHub names it is a link, any other text stays text.
    // Since the PR 6 of Modelos 3D v2 the A330-900 is the A330-300 of JMaverick16, whose upstream is a sentence.
    const a339 = models.find(model => model.icao === 'A339');
    expect(a339.proxy).toBe(true);
    expect(a339.sources[0]).toMatchObject({ repository: 'JMaverick16/Airbus_A330', upstreamUrl: null });
    expect(a339.sources[0].upstream).toMatch(/^geometría de TheOmegaHangar/);
    // An upstream named as GitHub names it, while a model keeps one, is a link (the synthetic file below checks it too).
    const named = models.flatMap(model => model.sources).filter(source => /^[\w.-]+\/[\w.-]+$/.test(source.upstream));
    for (const item of named) {
      expect(item.upstreamUrl).toBe(`https://github.com/${item.upstream}`);
    }
    const at76 = models.find(model => model.icao === 'AT76');
    expect(at76.sources[0].upstream).toMatch(/ATR 72/);
    expect(at76.sources[0].upstreamUrl).toBeNull();
  });

  it('keeps only ICAO codes, GitHub names and full commits from the file it reads, and nothing of a v1 manifest', () => {
    const models = modelCredits({
      aircraft: {
        '../X': { name: 'Bad' },
        A320: {
          name: 'Airbus A320', licence: 'GPL-2.0-only', changeDate: 'yesterday',
          sources: [
            { role: 'model', repository: 'javascript:alert(1)', commit: 'abc', authors: ['A', 7, ''], upstream: 'x/y' },
            { role: 'Not A Role', repository: 'owner/repo', commit: 'f'.repeat(40) },
            null,
          ],
        },
      },
    });
    expect(models.map(model => model.icao)).toEqual(['A320']);
    expect(models[0].changeDate).toBe('');
    expect(models[0].sources).toHaveLength(2);
    expect(models[0].sources[0]).toMatchObject({ repositoryUrl: null, commit: '', sourceUrl: null, authors: ['A'],
      upstreamUrl: 'https://github.com/x/y' });
    expect(models[0].sources[1]).toMatchObject({ role: 'model', sourceUrl: `https://github.com/owner/repo/tree/${'f'.repeat(40)}` });
    expect([modelCredits(null), modelCredits({}), modelCredits({ types: { A320: {} } }), logoCredits(undefined)])
      .toEqual([[], [], [], []]);
    expect(logoCredits({ logos: { AA: { page: 'data:text/html,x', tag: 'PD-textlogo' }, 'a/b': {} } }))
      .toEqual([{ iata: 'AA', airline: 'American Airlines', page: null, tag: 'PD-textlogo', trademarked: false }]);
    // An airline without a full name keeps the liveries' word.
    expect(logoCredits({ logos: { CM: {} } })[0].airline).toBe('COPA');
  });

  it('lists the public-domain text logos with their Commons page, tag and trademark mark', () => {
    const credits = logoCredits(logos);
    expect(credits.map(logo => logo.iata)).toEqual([...LOGO_IATA].sort());
    for (const logo of credits) {
      expect(logo.page, logo.iata).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(['PD-textlogo', 'PD-shape'], logo.iata).toContain(logo.tag);
      expect(logo.trademarked, logo.iata).toBe(true);
      expect(logo.airline, logo.iata).not.toBe(logo.iata);
    }
    expect(Object.keys(LOGO_AIRLINES).sort()).toEqual([...LOGO_IATA].sort());
    expect(credits.find(logo => logo.iata === 'DL').airline).toBe('Delta Air Lines');
  });

  it('credits the same data and tiles as the attribution line, over https', () => {
    const credited = DATA_CREDITS.flatMap(entry => entry.links.map(link => link.href));
    for (const html of [FIXED_ATTRIBUTION, AIRFIELD_ATTRIBUTION, OURAIRPORTS_ATTRIBUTION, GIBS_ATTRIBUTION]) {
      for (const href of hrefsOf(html)) expect(credited, href).toContain(href);
    }
    expect(DATA_CREDITS.map(entry => entry.key))
      .toEqual(['basemap', 'airfield', 'references', 'satellite', 'weather', 'radar', 'font']);
    // The radar the attribution credits while it is on screen (TRA-16).
    for (const radar of Object.values(RADAR_CREDITS)) expect(credited).toContain(radar.homeUrl);
    expect(DATA_CREDITS.find(entry => entry.key === 'radar').links)
      .toEqual([{ text: 'Iowa Environmental Mesonet (NWS TJUA)', href: 'https://mesonet.agron.iastate.edu' }]);
    for (const href of credited) expect(href, href).toMatch(/^https:\/\//);
  });

  it('reads both files once, from the own origin, and again only after a failure', async () => {
    expect(MODELS_BASE_URL).toBe(LOADER_BASE_URL);
    const fetchImpl = vi.fn(url => ok(url === CREDITS_FILES.models ? manifest : logos));
    const first = await loadCredits(fetchImpl);
    const second = await loadCredits(fetchImpl);
    expect(second).toBe(first);
    expect(fetchImpl.mock.calls.map(([url, init]) => [url, init.credentials])).toEqual([
      ['/models/aircraft/manifest.json', 'same-origin'], ['/models/liveries/logos/logos.json', 'same-origin'],
    ]);
    expect(first.models).toHaveLength(TYPES.length);
    expect(first.logos).toHaveLength(LOGO_IATA.length);

    resetCreditsForTests();
    const failing = vi.fn(() => Promise.resolve({ ok: false, status: 503 }));
    await expect(loadCredits(failing)).rejects.toThrow(/503/);
    const retried = await loadCredits(fetchImpl);
    expect(retried.models).toHaveLength(TYPES.length);
  });
});
