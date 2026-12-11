import { describe, expect, it } from 'vitest';
import { createTranslator } from '../src/i18n/languageStore';
import { NO_SUPERVISOR, supervisorChoiceMessages, supervisorOptions } from '../src/features/human-resources/users/supervisorChoice';
import { STATION } from './visual/occ/fixtures/occApi.mjs';
import {
  LISTAS_ACCESS, LISTAS_PATHS, RAMP_AGENTS, agentName, createListasExactasApi, rampDirectory,
} from './visual/occ/fixtures/listasExactasApi.mjs';

// The synthetic directory of tests/visual/occ/listas-exactas.spec.mjs must tell the story the spec reads in the
// «Supervisor» field of Lucía: who can supervise her and why each other agent cannot, by the rules of the field.

const t = createTranslator(supervisorChoiceMessages, 'es');
const answer = (api, path, method = 'GET') => api.handle({ method: () => method }, new URL(`https://api.elevant.test${path}`));

describe('visual suite exact lists fixtures', () => {
  it('lists who can supervise Lucía and why each other agent cannot', () => {
    const directory = rampDirectory();
    const lucia = directory.profiles.find(profile => profile.id === RAMP_AGENTS.lucia.id);
    const options = supervisorOptions({ profiles: directory.profiles, editingId: lucia.id,
      persistedSupervisorId: lucia.supervisorProfileId, noSupervisorLabel: 'Sin supervisor',
      inactiveLinkedHint: 'Inactiva (relación existente)', t });
    expect(options.map(({ label, group, reason }) => [label, group ?? null, reason ?? null])).toEqual([
      ['Sin supervisor', null, null],
      [agentName('ana'), 'Pueden supervisar', null],
      [agentName('carla'), 'Pueden supervisar', null],
      [agentName('oscar'), 'Pueden supervisar', null],
      [agentName('ines'), 'No se pueden elegir', t('reasons.inactive')],
      [agentName('lucia'), 'No se pueden elegir', t('reasons.self')],
      [agentName('marco'), 'No se pueden elegir', t('reasons.cycle')],
    ]);
    expect(options[0].value).toBe(NO_SUPERVISOR);
    // Lucía has a station and a terminal, so the save reaches the supervisor field.
    expect(lucia.stations.map(station => station.id)).toEqual([STATION.stationId]);
    expect(lucia.terminals).toHaveLength(1);
    expect(directory.availableTerminals.map(terminal => terminal.stationId)).toEqual([STATION.stationId, STATION.stationId]);
  });

  it('answers the reads of the page and no command', () => {
    const api = createListasExactasApi();
    expect(answer(api, LISTAS_PATHS.access)).toEqual({ status: 200, json: LISTAS_ACCESS });
    expect(LISTAS_ACCESS.canManageDepartmentUsers).toBe(true);
    expect(answer(api, `${LISTAS_PATHS.users}?page=1&limit=25`).json.users).toEqual([]);
    expect(answer(api, LISTAS_PATHS.rampProfiles).json).toEqual(rampDirectory());
    // The OCC frame's reads come from screensApi.mjs.
    expect(answer(api, '/api/v1/changes').status).toBe(200);
    expect(answer(api, `${LISTAS_PATHS.rampProfiles}/${RAMP_AGENTS.lucia.id}`, 'PUT')).toBeNull();
  });
});
