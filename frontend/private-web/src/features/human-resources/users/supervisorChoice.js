// The «Supervisor» field of «Agentes de rampa» (RampProfilesPanel; 10 de diciembre de 2026): an exact Combobox that
// lists who can supervise the agent being edited and, for every other ramp agent, why not, by the rules the server
// applies when the profile is saved (EfRampProfileStore: `supervisor_invalid`, `supervisor_cycle`).

/**
 * The value of «Sin supervisor». The field's value '' means that no option is chosen (a text that names nobody), which
 * the panel never saves: before 10-dic '' was «Sin supervisor», and a mistyped name would have cleared the supervisor.
 */
export const NO_SUPERVISOR = 'none';

/** The texts of the field the panel's messages lack, in the panel's tú and in English. */
export const supervisorChoiceMessages = {
  es: {
    placeholder: 'Busca por nombre o número de empleado',
    // The field holds no option (a text that named nobody, then Esc or an emptied text): «Guardar perfil» waits on it.
    missing: 'Elige «{none}» o un agente de la lista.',
    groups: { eligible: 'Pueden supervisar', unavailable: 'No se pueden elegir' },
    reasons: {
      self: 'Es el agente que editas: nadie se supervisa a sí mismo.',
      inactive: 'Su perfil está inactivo: solo un agente activo puede supervisar.',
      cycle: 'Depende de este agente en la cadena de supervisión: elegirlo cerraría un ciclo.',
    },
  },
  en: {
    placeholder: 'Search by name or employee number',
    missing: 'Choose “{none}” or an agent from the list.',
    groups: { eligible: 'Can supervise', unavailable: 'Cannot be chosen' },
    reasons: {
      self: 'This is the agent you are editing: nobody supervises themselves.',
      inactive: 'Their profile is inactive: only an active agent can supervise.',
      cycle: 'Reports to this agent in the supervision chain: choosing them would close a loop.',
    },
  },
};

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const nameOf = profile => `${profile.firstName ?? ''} ${profile.lastName ?? ''}`.trim();

/**
 * Whether `candidateId` as the supervisor of `editingId` closes a loop, as the server checks it: up the chain of
 * supervisors from the candidate, reaching the agent being edited, or any agent twice, is a loop.
 */
export function closesSupervisionLoop(supervisorOf, editingId, candidateId) {
  const seen = new Set();
  for (let current = candidateId; current; current = supervisorOf.get(current) ?? null) {
    if (current === editingId || seen.has(current)) return true;
    seen.add(current);
  }
  return false;
}

/**
 * The options of the field, from the directory (`profiles`, every ramp agent, as the API lists them):
 * - «Sin supervisor» (`noSupervisorLabel`) first;
 * - under «Pueden supervisar», by name, the active agents, and the inactive one already linked (`persistedSupervisorId`,
 *   the server keeps that relationship), marked with `inactiveLinkedHint`;
 * - under «No se pueden elegir», each other agent with its reason: the agent being edited, an inactive profile, or one
 *   that reports to the agent being edited.
 * Each agent is found by its name or its employee number (hint and keyword). `t` translates supervisorChoiceMessages.
 */
export function supervisorOptions({ profiles, editingId, persistedSupervisorId, noSupervisorLabel, inactiveLinkedHint, t }) {
  const list = profiles ?? [];
  const supervisorOf = new Map(list.map(profile => [profile.id, profile.supervisorProfileId ?? null]));
  const eligible = [];
  const unavailable = [];
  for (const profile of [...list].sort((one, other) => collator.compare(nameOf(one), nameOf(other)))) {
    const option = { value: profile.id, label: nameOf(profile), hint: profile.employeeNumber, keywords: [profile.employeeNumber] };
    let reason = null;
    if (profile.id === editingId) reason = t('reasons.self');
    else if (!profile.isActive && profile.id !== persistedSupervisorId) reason = t('reasons.inactive');
    else if (closesSupervisionLoop(supervisorOf, editingId, profile.id)) reason = t('reasons.cycle');
    if (reason) unavailable.push({ ...option, group: t('groups.unavailable'), disabled: true, reason });
    else {
      eligible.push({ ...option, group: t('groups.eligible'),
        hint: profile.isActive ? option.hint : `${option.hint} · ${inactiveLinkedHint}` });
    }
  }
  return [{ value: NO_SUPERVISOR, label: noSupervisorLabel }, ...eligible, ...unavailable];
}

/** The reason the chosen supervisor cannot be saved, next to the field, or '' (an option that cannot be chosen). */
export function supervisorProblem(options, value) {
  const chosen = value ? options.find(option => option.value === value) : null;
  return chosen?.disabled ? chosen.reason : '';
}

/**
 * What the field says while «Guardar perfil» cannot take it, or '': no option at all (the value '', which only a text
 * that named nobody leaves: once the Combobox drops its own problem, with Esc or an emptied text, this still says why
 * the save waits; 10 de diciembre de 2026), or one that cannot be chosen (supervisorProblem). `t` translates
 * supervisorChoiceMessages and `noSupervisorLabel` is the label of «Sin supervisor».
 */
export function supervisorFieldError(options, value, { t, noSupervisorLabel }) {
  if (value === '') return t('missing', { none: noSupervisorLabel });
  return supervisorProblem(options, value);
}
