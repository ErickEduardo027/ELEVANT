// @vitest-environment node
import { describe, expect, it } from 'vitest';
import manifest from '../../public/models/aircraft/manifest.json';
import { modelCredits } from '../features/maps/core/credits';
import nextConfig from '../../next.config.mjs';

describe('next.config.mjs', () => {
  it('serves the LICENSE of each 3D model as plain text, so its link opens instead of downloading (TRA-10)', async () => {
    const rule = (await nextConfig.headers()).find(entry => entry.source === '/models/aircraft/:icao/LICENSE');
    expect(rule.headers).toEqual([{ key: 'Content-Type', value: 'text/plain; charset=utf-8' }]);
    // Every LICENSE the credits dialog links is one path of that rule.
    const licences = modelCredits(manifest).flatMap(model => model.notices.filter(notice => notice.file === 'LICENSE'));
    expect(licences).toHaveLength(22);
    for (const { href } of licences) expect(href).toMatch(/^\/models\/aircraft\/[A-Z0-9]{2,4}\/LICENSE$/);
  });
});
