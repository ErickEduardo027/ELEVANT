// The ramp agents a Gestión Humana form offers in its agent field (PermitRecordForm, QualificationRecordForm and
// AvailabilityRequestForm; 10 de diciembre de 2026) as options of the exact Combobox (src/components/Combobox.jsx).
// The name is the label and the employee number its hint and a keyword, so an agent is found by either: the old select
// began its label with the number, and typing a name there found nothing.

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

/** «Nombre Apellido» of a ramp profile. */
export const agentName = profile => `${profile.firstName ?? ''} ${profile.lastName ?? ''}`.trim();

/** What the field says of the record's agent when its ramp profile is inactive. */
export const INACTIVE_AGENT_REASON = 'Su perfil de rampa está inactivo: no admite registros nuevos.';
/** What it says when the directory no longer lists the record's agent. */
export const MISSING_AGENT_REASON = 'Ya no figura entre los agentes de rampa.';
/** The field's placeholder and what it says when there is nobody to choose. */
export const AGENT_PLACEHOLDER = 'Busca por nombre o número de empleado';
export const NO_ACTIVE_AGENTS = 'No hay agentes de rampa activos.';

const optionOf = profile => ({
  value: profile.id, label: agentName(profile), hint: profile.employeeNumber, keywords: [profile.employeeNumber],
});

/**
 * The options of the agent field: the active profiles, by name. `current` (`{ id, name }`, the agent of a record being
 * renewed) leads them when it is not one of them, so the field still shows who it is, as an option that cannot be
 * chosen and says why: its profile is inactive, or the directory no longer lists it (then under the record's name).
 */
export function rampAgentOptions(profiles, current = null) {
  const list = profiles ?? [];
  const options = list.filter(profile => profile.isActive).map(optionOf)
    .sort((one, other) => collator.compare(one.label, other.label));
  if (!current?.id || options.some(option => option.value === current.id)) return options;
  const profile = list.find(item => item.id === current.id);
  const legacy = profile
    ? { ...optionOf(profile), disabled: true, reason: INACTIVE_AGENT_REASON }
    : { value: current.id, label: current.name || 'Agente sin perfil de rampa', disabled: true, reason: MISSING_AGENT_REASON };
  return [legacy, ...options];
}

/**
 * The problem of the chosen agent, next to its field: one the field lists but cannot take («Riley Ramp ya no está
 * activo en rampa. Elige otro agente.», as the server would refuse it), or ''.
 */
export function rampAgentProblem(options, value) {
  const chosen = value ? options.find(option => option.value === value) : null;
  return chosen?.disabled ? `${chosen.label} ya no está activo en rampa. Elige otro agente.` : '';
}
