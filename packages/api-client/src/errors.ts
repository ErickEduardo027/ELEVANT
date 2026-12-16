export type ElevantApiErrorKind = "http" | "malformed-response";
/** Machine-readable Problem Details codes the clients act on. */
/** Contract validity and drawn-signature codes (ADR-0025) the contract screens explain. */
const CONTRACT_CODES = ["validity_pending", "airline_signature_pending", "signature_image_invalid", "renewal_mode_invalid",
  "valid_to_required", "dates_invalid", "valid_from_past", "renewal_term_required", "renewal_term_invalid",
  "renewal_notice_invalid", "termination_notice_invalid", "termination_terms_too_long", "packages_out_of_range"] as const;
/**
 * Generic command codes, the same in every module: stale rowversion, reused Idempotency-Key, missing
 * key or expected version, missing or invalid reason, and a route resource that does not exist.
 */
const COMMON_COMMAND_CODES = ["version_conflict", "idempotency_conflict", "idempotency_key_required",
  "expected_version_required", "reason_required", "not_found"] as const;
/**
 * Review of public commercial requests (phase 1): inbox, airline verification, representative
 * confirmation, cancellation and decision; the public intake; and the default codes of the
 * provisioning and airline-catalog screens of Superadministración.
 */
const COMMERCIAL_REQUEST_CODES = ["request_closed", "airline_unverified", "representative_unconfirmed",
  "representative_already_confirmed", "airline_already_contracted", "airline_has_portal_account",
  "airline_code_in_use", "airline_profile_conflict", "airline_identity_locked", "airline_already_linked",
  "profile_not_found", "invalid_airline", "stations_invalid", "confirmation_note_required",
  "invalid_commercial_request", "invalid_inbox_query", "invalid_application", "airline_unavailable",
  "service_unavailable", "receipt_not_found", "request_unavailable", "email_in_use", "invalid_provisioning",
  "invitations_unavailable", "invitation_already_accepted", "registry_check_required",
  // Professor's review: the airline's tax identifier and the public-registry rule of the approval (ADR-0023).
  "invalid_tax_registration", "airline_not_in_public_registry"] as const;
/**
 * Contract drafts (phase 1, block B): one code per cause that blocks the submission to Finance (the
 * readiness), the scope, the discard and the observations; the Finance approval codes of each blocking
 * cause; and a contract closed before it activated.
 */
const CONTRACT_DRAFT_CODES = ["invalid_draft", "draft_closed", "draft_in_finance_review", "portal_account_missing",
  "terms_missing", "services_missing", "rates_unconfirmed", "stations_missing", "service_retired", "package_not_eligible",
  "valid_from_not_after_current", "finance_reviewer_missing", "service_not_found", "service_in_package", "scope_invalid",
  "comment_required", "ambiguous_package_coverage", "package_service_not_in_contract", "invalid_contract_decision",
  "contract_terminated"] as const;
/**
 * Finance (phase 1, block C): the discard and retirement of packages and a retired package in a draft
 * (1-N27); the contract amendment (1-C); unit codes in the whole cycle (1-E); and the coded failures of
 * the billing units, the service and charge tariffs and the exchange rates.
 */
const FINANCE_COMMAND_CODES = ["package_not_draft", "package_not_published", "package_retired", "billing_unit_unknown",
  "invalid_amendment", "contract_not_amendable", "draft_in_progress", "no_approved_version", "valid_from_after_current_end",
  "invalid_billing_unit", "billing_unit_exists", "billing_unit_code_locked", "billing_unit_required", "invalid_tariff",
  "tariff_draft_exists", "tariff_not_found", "tariff_empty", "tariff_start_not_after_current", "invalid_charge",
  "charge_code_exists", "charge_not_found", "invalid_exchange_rate", "exchange_rate_exists", "invalid_finance_data"] as const;
/**
 * Catalog of services and closures (phase 1, block D): «Dar de baja» refused while a contract uses the service, the
 * form that never retires, a closure that keeps the service hidden until it is reopened, the publication rules of a
 * service, and the closure workflow. A retired service is `service_retired` (CONTRACT_DRAFT_CODES).
 */
const CATALOG_CODES = ["service_in_active_contract", "retirement_command_required", "closure_requires_reopen",
  "service_code_exists", "invalid_service", "media_invalid", "image_required", "description_too_short",
  "placeholder_name", "invalid_closure", "invalid_closure_query", "closure_pending", "closure_not_pending",
  "closure_self_decision", "service_not_published", "service_already_public", "no_approved_closure"] as const;
/**
 * Superadministración (phase 1, block E): the email of a provisioning that already has an account and why it can or
 * cannot be linked (1-N13), the invalid portal user data of Clientes and the invalid outbox filter (1-N22). The
 * provisioning codes it shares with Contratos (`email_in_use`, `request_unavailable`…) live in
 * COMMERCIAL_REQUEST_CODES.
 */
const GOVERNANCE_ACCOUNT_CODES = ["email_has_account", "email_in_use_other_airline", "email_in_use_internal",
  "account_disabled", "account_not_found", "invalid_client_user", "invalid_email_outbox_query"] as const;
/**
 * Contract lifecycle (phase 2, block A): the document, its signatures and their race with the validity step
 * (2-N28), the withdrawal of a version both parties have not signed (2-N10), a renewal or an amendment while an
 * approved version waits for its signatures (2-N01), and the termination with notice or an immediate cause and
 * the versions that cannot start on or after it (2-N14, 2-N15). `contract_terminated` is in CONTRACT_DRAFT_CODES.
 * `signer_format_invalid` (16-dic): the signer's name or cargo has symbols the access request also refuses.
 */
const CONTRACT_LIFECYCLE_CODES = ["content_changed", "already_signed", "not_approved", "signature_invalid",
  "signer_format_invalid", "invalid_contract_document", "airline_signed_other_content", "version_signed", "version_awaiting_signatures",
  "termination_scheduled", "termination_not_scheduled", "termination_date_required", "termination_notice_not_met",
  "immediate_cause_invalid", "forbidden"] as const;
/**
 * Airline permit dossier (phase 2, block B): only a submitted permit is reviewed and only a verified one is revoked
 * (2-N09), the note a rejection needs, the dates, kind, number and issuer of a submission, and a scan that is not the
 * airline's upload or was uploaded before the media link window and must be uploaded again (2-N37).
 */
const AIRLINE_PERMIT_CODES = ["review_closed", "permit_not_verified", "review_note_required", "invalid_permit",
  "permit_dates_invalid", "permit_expired", "document_invalid", "document_expired"] as const;
/**
 * Stations of the platform (phase 2, block C, 2-A): the superadministrator creates them with the IATA code of their
 * airport (a new airport needs its data), the code never changes, the time zone only while the station has no history,
 * and a station in use is never deactivated.
 */
const STATION_CODES = ["station_code_taken", "airport_has_station", "airport_icao_taken", "invalid_station",
  "invalid_time_zone", "airport_required", "time_zone_locked", "station_in_use"] as const;
/**
 * OCC master data (phase 2, block C, 2-A): terminals, stands and aircraft types. A code is fixed once something used
 * it, something in use is never deactivated (also from the coverage configuration, as a 422 reason) and a stand
 * needs an active terminal.
 */
const MASTER_DATA_CODES = ["terminal_code_taken", "stand_code_taken", "aircraft_type_code_taken", "invalid_terminal",
  "invalid_stand", "invalid_aircraft_type", "terminal_in_use", "stand_in_use", "aircraft_type_in_use",
  "terminal_code_locked", "stand_code_locked", "terminal_inactive",
  // ADR-0045: the permits a stand requires (a malformed or unknown code, or more than ten).
  "invalid_required_permits",
  // Hallazgo 3 (15-dic): an aircraft type's MTOW outside 5,000–600,000 kg.
  "invalid_aircraft_type_mtow"] as const;
/**
 * Gestión Humana › Configuración (ADR-0045): invalid data, a code another type holds (a system one included), a code
 * a cycle, a stand or a qualification uses, and a type the platform defines (the system permits, the boarding bridge).
 */
const HUMAN_RESOURCES_SETTINGS_CODES = ["invalid_settings", "code_taken", "code_in_use", "system_type_locked"] as const;
/**
 * Flight feed review (phase 2, block C): the view and the import of a pair, a carrier whose contract at the station
 * is suspended or expired (2-N16), a charter without contract (2-B, ADR-0033) and the restore of a dismissed
 * proposal while its flight has not passed (2-N36).
 */
const FLIGHT_FEED_CODES = ["invalid_flight_feed_query", "invalid_flight_import", "flight_proposals_not_pairable",
  "flight_proposal_closed", "flight_counterpart_unknown", "contract_not_in_force", "contract_ambiguous",
  "charter_has_contract", "charter_required", "airline_inactive", "flight_proposal_not_dismissed",
  "flight_proposal_passed"] as const;
/**
 * Planning a flight with its aircraft type and stand (phase 2, block C): an inactive or unknown aircraft type, and a
 * stand that is inactive, of another station or taken in the window (the rules it breaks come in `reasons`). Phase 3,
 * block A: a flight changes only before its operation starts or while it is open (3-A), its assigned agent must still
 * cover the new window (`reasons`), a recorded arrival and the aircraft type are frozen from the first submission
 * (3-N08, 3-B), the same flight is planned once (3-N07), and the positions map and the charter carrier name their
 * invalid requests (3-N10, 3-N21). Phase 3, block B: OCC releases the agent it saw (`assignment_changed`) of an
 * operation not started yet, hands an operation in progress or returned to another eligible agent (3-F), reads the
 * agent's shift of the flight's day (3-E), and the coverage commands name their invalid requests and broken rules
 * (3-J).
 */
const PLANNING_CODES = ["aircraft_type_unavailable", "stand_unavailable", "operation_started", "turnaround_closed",
  "assigned_agent_unavailable", "invalid_turnaround_change", "arrival_locked", "aircraft_type_locked",
  "flight_already_planned", "invalid_charter_airline", "invalid_position_request", "assignment_changed",
  "handover_not_allowed", "same_agent", "agent_not_eligible", "invalid_handover", "shift_not_found",
  "invalid_coverage_request", "coverage_rejected"] as const;
/**
 * Gestión Humana (phase 2, block D): the one release path of a ramp agent, which an operation in progress or returned
 * refuses (2-N06, 2-N08); the availability requests and the cancellation or shortening of an approved absence
 * (2-N22); the shifts that are past, still worked or on an approved absence (2-N11, 2-N24); and the planning board's
 * readiness query (2-N25). Phase 3, block B: an adjusted shift keeps covering the agent's work and a validated
 * attendance freezes it (3-E).
 */
const HUMAN_RESOURCES_CODES = ["agent_has_operation_in_progress", "invalid_availability_request", "agent_unavailable",
  "availability_overlap", "availability_request_closed", "absence_not_approved", "absence_started", "absence_ended",
  "absence_end_invalid", "invalid_absence_amendment", "invalid_shift", "shift_scope_missing", "shift_day_taken",
  "shift_on_approved_absence", "shift_in_past", "shift_in_use", "invalid_readiness_query", "shift_uncovers_work",
  "attendance_validated"] as const;
/**
 * Access (phase 2, block E): shared tablets that pass between agents, are released at sign-out and that OCC frees or
 * revokes (2-N02); the airline's representatives and signers, the only ones that sign contracts and submit the JAC
 * permit (2-N20); a transferred employee that only its new department brings back (2-N07) and the requests of an
 * administrator that left (2-N33); the retired legacy governance writes (2-N38) and the default codes every governance
 * command answers (2-N39).
 */
const ACCESS_CODES = ["device_revoked", "device_in_use_by_active_agent", "device_platform_mismatch", "device_not_bound",
  "device_conflict", "invalid_mobile_device", "signer_required", "representative_required", "portal_user_protected",
  "last_representative", "invalid_portal_user", "employee_transferred", "requester_no_longer_administrator",
  "legacy_governance_retired", "access_request_closed", "invalid_governance_data", "governance_conflict",
  "protected_user"] as const;
/**
 * Tablet evidence (phase 3, block C): every ramp command answers a code. A tablet time outside the operation's window
 * (from its start, or the recorded arrival, to its close: now, the hand-off under review or the first hand-off of a
 * correction round) or before the service's last transition (3-I, 3-N25, 3-N09), block-on after push-back (3-N25), a
 * command the operation's state does not take and a malformed request. A reused key keeps the common
 * `idempotency_conflict` and a missing operation `not_found`.
 */
const RAMP_EVIDENCE_CODES = ["time_outside_operation_window", "milestone_out_of_order", "service_time_out_of_order",
  "ramp_operation_state_conflict", "invalid_ramp_command"] as const;
/**
 * OCC review (phase 3, block D): a malformed review command; OCC approves only the Service Order the airline and AVIAM
 * signed, or its recorded correction (3-N02); the hand-off was decided already; a reopening needs an approval nothing
 * was invoiced from and a reopened revision is never returned to the ramp (3-H); only a service in exception with an
 * executed quantity is excluded from billing (3-N11); a charge the contract excludes, that does not apply, already
 * marked or already removed (3-N29). A closed review is `review_closed` (AIRLINE_PERMIT_CODES).
 */
const OCC_REVIEW_CODES = ["invalid_review_request", "service_order_unsigned", "service_order_stale",
  "review_already_decided", "review_not_approved", "reopened_review_cannot_return", "already_invoiced",
  "billing_exclusion_not_allowed", "charge_excluded_by_contract", "charge_not_applicable", "charge_already_marked",
  "charge_already_removed"] as const;
/**
 * OCC's incidents (phase 3, block D, 3-G): a state change the incident does not take (a closed one is final), an
 * incomplete report, a time in the future or before the operation's window, an operation approved or cancelled (no
 * report, no incident taken back into review) and a command with a version that is not a strong ETag.
 */
const OCC_INCIDENT_CODES = ["incident_transition_invalid", "incident_report_invalid", "incident_occurred_at_invalid",
  "operation_closed", "invalid_incident_request"] as const;
/**
 * Charter (phase 3, block D, 3-N24): no service is added on a confirmed prepayment; only a confirmed one is reopened.
 * Phase 4, block C (4-N22): a prepayment already applied to the invoice is neither corrected nor reopened in place, an
 * amount or a reference the confirmation cannot take, and a receipt of the airline posted at the same moment as the
 * prepayment's (nothing was written; re-read and confirm again).
 */
const CHARTER_CODES = ["charter_prepayment_confirmed", "charter_prepayment_not_confirmed", "charter_prepayment_applied",
  "invalid_charter_request", "charter_prepayment_receipt_conflict"] as const;
/**
 * OCC and Gestión Humana reports (phase 3, block E, 3-N13): an export over its row limit is refused, never cut; a
 * malformed or out-of-range query; an unknown report; a station outside the caller's scope or no longer active.
 */
const REPORT_CODES = ["report_too_large", "invalid_report_query", "report_not_found", "station_unavailable"] as const;
/**
 * Invoicing (phase 4, block A): the issuance from operations and «Por facturar». A refusal writes nothing (4-N01); an
 * invoice is never issued for zero and such operations are closed without charge (4-N07); one set of limits of an
 * invoice (4-N06); the reasons a valuation blocks, charges included (4-N18); the same request id with other operations
 * is `idempotency_conflict` (4-N29). `airline_inactive`, `already_invoiced`, `ambiguous_package_coverage`,
 * `charge_excluded_by_contract`, `invalid_billing_unit` and the common codes live in their own lists.
 */
const INVOICING_CODES = ["invalid_invoice_request", "invalid_pending_query", "invoice_state_changed", "zero_total",
  "operation_has_charge", "too_many_lines", "too_many_operations", "date_window_exceeded", "station_inactive",
  "mixed_airline", "mixed_currency", "nothing_to_invoice", "operation_not_approved", "pending_preinvoice",
  "exchange_rate_missing", "contract_charge_rate_missing", "contract_charge_policy_missing",
  "contract_charge_policy_invalid", "charge_definition_missing", "charge_rate_missing", "charge_measurement_missing",
  "charge_method_unsupported", "package_percentage_basis_required", "package_contract_mismatch",
  "package_flight_scope_ambiguous", "package_measurement_missing", "package_period_missing",
  "package_scope_has_unissued_preinvoice", "package_unit_mismatch", "invalid_package_rule", "invalid_amount",
  "invalid_tax_policy", "ambiguous_tax_policy", "approved_evidence_mismatch", "line_not_billable",
  "excluded_in_review", "missing_frozen_rate", "service_not_completed", "no_executed_quantity", "invalid_currency",
  "duplicate_service", "station_mismatch", "date_out_of_range"] as const;
/**
 * Treasury (phase 4, block A, 4-N10): a date before the invoice's or the receipt's business day is explained instead of
 * a conflict a re-read cannot solve; every other refusal answers the default of its status. Block C (4-N09): a card
 * receipt of the portal is neither reversed nor refunded; Finance corrects it with a credit note.
 */
const TREASURY_CODES = ["effective_before_invoice", "effective_before_receipt", "treasury_conflict",
  "invalid_treasury_request", "card_payment_not_reversible"] as const;
/**
 * The simplified Finance (phase 4, block B): a legacy write retired with the preinvoice answers 410 (4-N12), a report
 * of a retired module or an unknown export format is explained (4-A), and «Facturas» (4-N21) and «Inicio» (4-A, 4-N02)
 * code their malformed queries. `invalid_report_query` and `forbidden` live in their own lists.
 */
const FINANCE_SIMPLIFICATION_CODES = ["legacy_finance_route_retired", "unknown_finance_report",
  "invalid_report_export_format", "invalid_invoice_query", "invalid_finance_home_query"] as const;
/**
 * Card payment of the airline portal (phase 4, block C): no card gateway in this environment (4-N05), an invalid card or
 * request, and the cause of a conflict (a paid invoice, a balance that changed, a payment in flight). A reused key keeps
 * the common `idempotency_conflict`.
 */
const CARD_PAYMENT_CODES = ["card_payments_unavailable", "card_payment_invalid", "card_payment_conflict", "invoice_paid",
  "amount_mismatch", "concurrent_payment"] as const;
/**
 * Demo flights of the superadministrator (ADR-0041): off in this environment, a request outside the rules of the form,
 * an airport neither known nor in the built-in list, the limit of active flights (or of the day's numbers) at the
 * station, and a flight already cancelled or finished. PR A2: «Cargar posiciones» asked for a station without a
 * catalogue (only Punta Cana has one), «Al azar» with no eligible stand to draw and a stand chosen by hand that is not
 * eligible (both with the rules they break in `reasons`). The station, airline, contract, aircraft type and stand causes
 * keep their codes of other lists (`station_unavailable`, `airline_inactive`, `contract_not_in_force`,
 * `contract_ambiguous`, `aircraft_type_unavailable`, `stand_unavailable`).
 */
const DEMO_FLIGHT_CODES = ["demo_flights_unavailable", "invalid_demo_flight", "demo_origin_unknown",
  "demo_flight_limit_reached", "demo_flight_closed", "demo_station_unsupported", "no_eligible_stand",
  "stand_not_eligible"] as const;
/**
 * The OCC map (ADR-0042): a station missing or malformed, a window or a trail choice out of range, or an aircraft address
 * that is not six hexadecimal digits. A refused reader keeps `forbidden`, and a station outside the scope or an aircraft
 * no read saw lately the common `not_found`.
 */
const OCC_MAP_CODES = ["invalid_map_query"] as const;
/**
 * The OCC's weather (ADR-0043): a station missing or malformed. A refused reader keeps `forbidden`, and a station outside
 * the scope, unknown or inactive, or whose airport has no ICAO code the common `not_found`.
 */
const OCC_WEATHER_CODES = ["invalid_weather_query"] as const;
/** The AeroDataBox reference reads (ADR-0028, note of 15 November 2026): a missing or malformed parameter. */
const AVIATION_REFERENCE_CODES = ["invalid_aviation_reference_query"] as const;
/**
 * «Capas» of the OCC maps kept in the account (10 December 2026, ADR-0043): a set the rules refuse, with its `reasons`.
 * A version other than the stored one keeps `version_conflict`, a reused key `idempotency_conflict` and an inactive
 * account `forbidden`.
 */
const ACCOUNT_PREFERENCE_CODES = ["invalid_preferences"] as const;
export type ElevantApiErrorCode = "password_change_required" | "password_policy" | "invalid_link" | "refresh_rotated" |
  (typeof CONTRACT_CODES)[number] | (typeof COMMON_COMMAND_CODES)[number] | (typeof COMMERCIAL_REQUEST_CODES)[number] |
  (typeof CONTRACT_DRAFT_CODES)[number] | (typeof FINANCE_COMMAND_CODES)[number] | (typeof CATALOG_CODES)[number] |
  (typeof GOVERNANCE_ACCOUNT_CODES)[number] | (typeof CONTRACT_LIFECYCLE_CODES)[number] |
  (typeof AIRLINE_PERMIT_CODES)[number] | (typeof STATION_CODES)[number] | (typeof MASTER_DATA_CODES)[number] |
  (typeof FLIGHT_FEED_CODES)[number] | (typeof PLANNING_CODES)[number] | (typeof HUMAN_RESOURCES_CODES)[number] |
  (typeof ACCESS_CODES)[number] | (typeof RAMP_EVIDENCE_CODES)[number] | (typeof OCC_REVIEW_CODES)[number] |
  (typeof OCC_INCIDENT_CODES)[number] | (typeof CHARTER_CODES)[number] | (typeof REPORT_CODES)[number] |
  (typeof INVOICING_CODES)[number] | (typeof TREASURY_CODES)[number] | (typeof FINANCE_SIMPLIFICATION_CODES)[number] |
  (typeof CARD_PAYMENT_CODES)[number] | (typeof DEMO_FLIGHT_CODES)[number] | (typeof OCC_MAP_CODES)[number] |
  (typeof OCC_WEATHER_CODES)[number] | (typeof AVIATION_REFERENCE_CODES)[number] |
  (typeof HUMAN_RESOURCES_SETTINGS_CODES)[number] | (typeof ACCOUNT_PREFERENCE_CODES)[number];
export const ELEVANT_API_ERROR_CODES: readonly ElevantApiErrorCode[] = ["password_change_required", "password_policy",
  "invalid_link", "refresh_rotated", ...CONTRACT_CODES, ...COMMON_COMMAND_CODES, ...COMMERCIAL_REQUEST_CODES,
  ...CONTRACT_DRAFT_CODES, ...FINANCE_COMMAND_CODES, ...CATALOG_CODES, ...GOVERNANCE_ACCOUNT_CODES,
  ...CONTRACT_LIFECYCLE_CODES, ...AIRLINE_PERMIT_CODES, ...STATION_CODES, ...MASTER_DATA_CODES, ...FLIGHT_FEED_CODES,
  ...PLANNING_CODES, ...HUMAN_RESOURCES_CODES, ...ACCESS_CODES, ...RAMP_EVIDENCE_CODES, ...OCC_REVIEW_CODES,
  ...OCC_INCIDENT_CODES, ...CHARTER_CODES, ...REPORT_CODES, ...INVOICING_CODES, ...TREASURY_CODES,
  ...FINANCE_SIMPLIFICATION_CODES, ...CARD_PAYMENT_CODES, ...DEMO_FLIGHT_CODES, ...OCC_MAP_CODES, ...OCC_WEATHER_CODES,
  ...AVIATION_REFERENCE_CODES, ...HUMAN_RESOURCES_SETTINGS_CODES, ...ACCOUNT_PREFERENCE_CODES];

/** Rules a rejected stand coverage or stand placement breaks (ADR-0030); the screens explain each one. */
export const ELEVANT_RULE_REASONS = ["window_invalid", "no_stands", "stand_inactive", "stand_other_terminal",
  "too_many_stands", "driver_license_required", "vehicle_required", "agent_inactive", "airport_permit_required",
  "bridge_qualification_required", "shift_not_covering", "absent", "agent_overlap", "mentor_required",
  "mentor_not_eligible", "stand_taken", "stand_cancelled", "stand_narrowbody_only", "neighbour_widebody",
  // Invoicing from operations (ADR-0035).
  "mixed_airline", "already_invoiced", "operation_not_approved", "nothing_to_invoice",
  // Simulated card payment (ADR-0036).
  "cardholder_invalid", "card_number_invalid", "card_expired", "security_code_invalid", "amount_invalid",
  "amount_mismatch", "invoice_paid", "idempotency_conflict", "concurrent_payment",
  // No card gateway in this environment (phase 4, block C, 4-N05).
  "card_payments_unavailable",
  // A stand in use is not deactivated, nor one of an inactive terminal reactivated, from the coverage configuration
  // (phase 2, block C, 2-A).
  "stand_in_use", "terminal_inactive",
  // A mentor on an approved absence or without a current airport permit accompanies nobody (phase 2, block D, 2-N23).
  "mentor_absent", "mentor_permit_required",
  // A rescheduled flight's agent would carry a fourth simultaneous operation (phase 3, block A, 3-A).
  "simultaneous_limit",
  // A coverage needs the agent's current scope in its terminal, as the tablet does (phase 3, block B, 3-N05).
  "terminal_scope_missing",
  // The e-CF issuance names the service that blocks it: a charge its contract excludes (3-N29) or a service OCC
  // excluded from billing in the review (3-N11) (phase 3, block D).
  "charge_excluded_by_contract", "excluded_in_review",
  // Why a demo flight's stand is not eligible (ADR-0041, PR A2): the map cannot draw it, nobody covers it at the on-block
  // instant, or the agents who cover it fail OCC's assignment rule (agent_inactive, terminal_scope_missing and
  // mentor_required are listed above).
  "stand_not_located", "stand_not_covered", "mobile_account_unavailable", "station_scope_missing",
  "operational_position_unavailable", "qualification_not_current", "airport_id_not_current",
  "ramp_driver_license_not_current", "shift_not_compatible", "approved_absence", "assignment_conflict",
  // A stand requires a permit the agent holds no current cycle of (ADR-0045); `missingPermits` names it.
  "required_permit_missing",
  // Why the layers of the OCC maps were refused (`invalid_preferences`, 10 December 2026): a scope missing, a screen
  // other than the four, a malformed key, more than 48 keys in a scope, a version the API did not write, or a set over
  // 12,000 characters.
  "missing_scope", "unknown_screen", "invalid_layer_key", "too_many_layers", "invalid_expected_version",
  "document_too_large",
  // The fields of the tablet's flight data a 400 `invalid_ramp_command` refused (hallazgo 3 del 15 de diciembre de 2026).
  "passengers_in_invalid", "passengers_out_invalid", "mtow_out_of_range", "registration_invalid",
  "aircraft_type_invalid"] as const;
export type ElevantRuleReason = (typeof ELEVANT_RULE_REASONS)[number];

interface ElevantApiErrorOptions {
  readonly kind: ElevantApiErrorKind;
  readonly status: number;
  readonly title?: string | null | undefined;
  readonly traceId?: string | null | undefined;
  readonly code?: ElevantApiErrorCode | undefined;
  readonly reasons?: readonly unknown[] | undefined;
  readonly missingPermits?: readonly unknown[] | undefined;
}

function safeMetadata(value: string | null | undefined, maximumLength: number) {
  if (typeof value !== "string") return undefined;

  const sanitized = value
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .trim()
    .slice(0, maximumLength);

  return sanitized || undefined;
}

/**
 * Safe API failure metadata. Raw bodies and Problem Details `detail` are never
 * retained, and the message is built exclusively from the HTTP status.
 */
export class ElevantApiError extends Error {
  readonly kind: ElevantApiErrorKind;
  readonly status: number;
  readonly title: string;
  readonly traceId: string | undefined;
  readonly code: ElevantApiErrorCode | undefined;
  /** Known rule codes only; anything else the server sent is dropped. */
  readonly reasons: readonly ElevantRuleReason[];
  /** The names of the permits a stand requires that the agent lacks (`required_permit_missing`, ADR-0045). */
  readonly missingPermits: readonly string[];

  constructor(options: ElevantApiErrorOptions) {
    const message =
      options.kind === "http"
        ? `Elevant API request failed with HTTP status ${options.status}.`
        : `Elevant API returned a malformed response with HTTP status ${options.status}.`;

    super(message);
    this.name = "ElevantApiError";
    this.kind = options.kind;
    this.status = options.status;
    this.title =
      safeMetadata(options.title, 200) ??
      (options.kind === "http" ? "API request failed" : "Malformed API response");
    this.traceId = safeMetadata(options.traceId, 128);
    this.code = options.code;
    this.reasons = [...new Set((options.reasons ?? []).filter((reason): reason is ElevantRuleReason =>
      ELEVANT_RULE_REASONS.includes(reason as ElevantRuleReason)))];
    this.missingPermits = [...new Set((options.missingPermits ?? []).slice(0, 10)
      .map(name => safeMetadata(typeof name === "string" ? name : undefined, 160))
      .filter((name): name is string => name !== undefined))];
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
