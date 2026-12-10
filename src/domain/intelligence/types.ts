/**
 * LIFE INTELLIGENCE — PHASE I PROOF OF CONCEPT (experimental, not wired to any screen).
 *
 * Shared vocabulary for the contextual reasoning pathway. Nothing here is stored: every type is a
 * projection or a proposal over the canonical AppState, so there is no second authoritative record.
 *
 * The epistemic kinds are the heart of it. Every sentence Her Keys may say about her life is one of:
 *   confirmed_fact     a canonical row says so (and the statement cites that row's ref)
 *   user_preference    she set it herself (capacity override, protected item, fixed/flexible)
 *   observed_behavior  append-only observations show it (cited), never a verdict about her
 *   hypothesis         an inference; always "possible", always says so
 *   unknown            the information is not in Her Keys
 *   recommendation     a deterministic finding's proposal, explained; never a decision
 * "Completed action" is deliberately NOT a kind the model can emit: only the app's own action records
 * can say something was done.
 */
import type { LocalDate } from '../logicalDay';

export const REASONING_OBJECTIVES = ['day_overload', 'week_ahead', 'month_ahead', 'general'] as const;
export type ReasoningObjective = (typeof REASONING_OBJECTIVES)[number];

export interface Horizon {
  start: LocalDate;
  /** Inclusive. */
  end: LocalDate;
  days: number;
}

export interface IntentReading {
  objective: ReasoningObjective;
  horizon: Horizon;
  /** Which deterministic cue decided it. `none` = defaulted. */
  cue: string;
}

/** Opaque, per-request reference: `e1`, `t3`, `m1`, `c1`, `p2`, `r1`, `l1`, `x1`. Never a database id, never a name. */
export type OpaqueRef = string;

export type FactSource = 'her_keys' | 'external_calendar';
export type FactConfidence = 'established' | 'likely' | 'possible';

/** What a fact in the packet is, and how far it may be trusted. */
export interface ContextFact {
  ref: OpaqueRef;
  kind: 'event' | 'task' | 'meal' | 'child' | 'person' | 'responsibility' | 'life_record' | 'external_event' | 'goal';
  /** Short, untrusted user-authored label (titles only, never notes, locations, references or amounts). */
  label: string;
  /** Local date (and minutes after midnight when timed) — enough for reasoning, nothing more. */
  date: LocalDate | null;
  startMinutes: number | null;
  endMinutes: number | null;
  /** fixed / flexible for events and tasks; null when it is not that kind of thing. */
  commitment: 'fixed' | 'flexible' | null;
  /** Child or person this concerns, as another opaque ref. */
  concerns: OpaqueRef | null;
  /** Free-standing attributes the reasoning needs ("due", "prep:60", "delegated:unacknowledged"). Bounded, typed tokens. */
  attributes: string[];
  source: FactSource;
  confidence: FactConfidence;
  /** When this row last changed, so a stale fact can be called stale. ISO instant or null when never stamped. */
  asOf: string | null;
}

export interface UnknownItem {
  /** The fact it is about, when it is about one. */
  ref: OpaqueRef | null;
  code:
    | 'duration_default'
    | 'duration_unknown_origin'
    | 'travel_unknown'
    | 'meal_prep_unknown'
    | 'who_is_handling'
    | 'external_calendar_unavailable'
    | 'external_calendar_stale'
    | 'capacity_default'
    | 'meal_not_planned';
}

/** Why something was left out — reported as counts so the model knows the packet is partial, never what it was. */
export interface Exclusions {
  outsideHorizon: number;
  overCap: number;
  privateScope: number;
  sensitiveFieldsWithheld: number;
  duplicateExternal: number;
}

export interface ContextPacket {
  version: 'life-context-v1';
  objective: ReasoningObjective;
  horizon: Horizon;
  /** The household's own logical "today". */
  today: LocalDate;
  facts: ContextFact[];
  unknowns: UnknownItem[];
  exclusions: Exclusions;
  capacity: CapacitySummary;
}

/** Local-only: what each opaque ref stands for. NEVER serialized into a provider request. */
export interface RefMap {
  toCanonical: Map<OpaqueRef, { kind: string; id: string }>;
  fromCanonical: Map<string, OpaqueRef>;
  /** Her own words for each ref (titles, names), used only to render an answer on her device. */
  localLabels: Map<OpaqueRef, string>;
}

export interface CapacityWindowBasis {
  dayStartMinutes: number;
  dayEndMinutes: number;
  transitionBufferMinutes: number;
  /** Which of the three came from her own settings rather than the product default. */
  userSet: Array<'dayStart' | 'dayEnd' | 'transitionBuffer'>;
}

export interface CapacitySummary {
  window: CapacityWindowBasis;
  /** Minutes of the window not covered by fixed commitments, travel, preparation she entered, or meal prep she entered. */
  availableMinutes: number;
  /** Open tasks on the day (not overdue) plus known meal preparation. */
  neededMinutes: number;
  pressureMinutes: number;
  /** The tightest transition between two commitments, against HER buffer. Null when there is no transition. */
  tightestBufferMinutes: number | null;
  tier: 'open' | 'tight' | 'overloaded';
  /** Observed evidence that her estimates run long, as counts only; never applied automatically. */
  observed: { completed: number; deferred: number; skipped: number; missed: number; windowDays: number };
}

export const FINDING_CODES = [
  'fixed_overlap',
  'child_coverage_gap',
  'delegation_unconfirmed',
  'transition_too_tight',
  'capacity_pressure',
  'meal_on_heavy_day',
  'dinner_unplanned_on_heavy_day',
  'deadline_unplanned',
  'admin_renewal_unplanned',
  'dependency_unresolved',
  'external_calendar_conflict',
  'deadline_cluster',
  'day_nearly_full',
] as const;
export type FindingCode = (typeof FINDING_CODES)[number];

export type ProposalKind =
  /** Archive a flexible, not-due-today task through the existing Daily Load boundary (`approveDropTask`). */
  | 'drop_task'
  /** Shorten through `approveShortenTask`. */
  | 'shorten_task'
  /** Hand an item to an existing person through `delegate`. */
  | 'ask_for_help'
  /** Capture a new Needs Me item — only when nothing equivalent exists. */
  | 'capture_needs_me'
  /** Nothing to change; a decision she needs to make herself (two fixed commitments, an unacknowledged request). */
  | 'decide_yourself';

export interface Proposal {
  kind: ProposalKind;
  /** Canonical target, resolved locally. Null only for capture_needs_me / decide_yourself. */
  target: { kind: 'task' | 'event' | 'meal' | 'responsibility' | 'life_record'; id: string } | null;
  /** For capture_needs_me: the title of the record that would be created. */
  newTitle: string | null;
  /** When a matching record already exists, the proposal points there instead of creating a duplicate. */
  existingMatch: { kind: 'task' | 'needsMe'; id: string } | null;
  /** Every proposal needs her explicit approval. There is no other value. */
  requiresApproval: true;
}

export type Severity = 'essential' | 'important' | 'helpful';

export interface Finding {
  /** Stable for the same facts: `code:ref+ref`, so an unchanged day yields identical ids. */
  id: string;
  code: FindingCode;
  severity: Severity;
  /** Opaque refs of the facts it stands on. Every one is in the packet. */
  refs: OpaqueRef[];
  /** Deterministic, plain-language basis — the factual reason, built only from packet facts. */
  basis: string;
  /** What acting on it would actually do for her. */
  value: string;
  proposal: Proposal | null;
}

export type StatementKind = 'confirmed_fact' | 'user_preference' | 'observed_behavior' | 'hypothesis' | 'unknown' | 'recommendation';

export interface Statement {
  kind: StatementKind;
  text: string;
  refs: OpaqueRef[];
  /** For a recommendation: which finding it explains. */
  findingId: string | null;
}

export interface ReasoningResult {
  mode: 'contextual_ai' | 'deterministic';
  /** Why the model was not used, when it was not. */
  fallbackReason: null | 'no_provider' | 'consent_required' | 'provider_error' | 'provider_timeout' | 'contract_violation';
  /** Which contract checks failed, when the model's answer was rejected. Booleans only — never content. */
  violations: string[];
  objective: ReasoningObjective;
  horizon: Horizon;
  headline: string;
  statements: Statement[];
  findings: Finding[];
  essential: OpaqueRef[];
  flexible: OpaqueRef[];
  unknowns: UnknownItem[];
  /** Deterministic fingerprint of the facts: a cached recommendation whose fingerprint differs is stale. */
  fingerprint: string;
  metrics: { factsSent: number; packetChars: number; estimatedInputTokens: number; latencyMs: number };
}
