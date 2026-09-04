/**
 * In-memory row shapes for the seed corpus, one interface per table in
 * db/migrations/0001_core.sql, using the DB's own column names (snake_case) so `insert.ts` can
 * bind them directly with postgres.js's `sql(row, ...columns)` helper.
 *
 * jsonb fields hold plain decoded objects here — NEVER pre-stringified. `insert.ts` is the only
 * place that calls `jsonbParam()`, exactly once, per the seam guard in lib/db.ts.
 */

export interface TenantRef {
  id: string;
  slug: string;
}

export interface AppUserRow {
  id: string;
  tenant_id: string;
  email: string;
  display_name: string;
  role: 'admin' | 'operator' | 'creator' | 'buyer';
  password_hash: string | null;
  created_at: string;
}

export interface BrandRow {
  id: string;
  tenant_id: string;
  name: string;
  legal_entity: string;
  category: string;
  created_at: string;
}

export interface AdvertiserDestinationRow {
  id: string;
  tenant_id: string;
  brand_id: string;
  legal_entity: string;
  business_center_id: string;
  ad_account_ids: string[];
  countries: string[];
  agency_of_record: string | null;
  created_at: string;
}

export interface CreatorRow {
  id: string;
  tenant_id: string;
  handle: string;
  display_name: string;
  followers: number;
  baseline_er: number;
  locale: string;
  timezone: string;
  category: string | null;
  is_minor: boolean;
  /** Added by db/migrations/0004_creator_email.sql. Backs the creator-portal login identity. */
  email: string;
  created_at: string;
}

export type MusicSource = 'commercial_library' | 'general_library' | 'original' | 'third_party';

export interface LicensedAssetRow {
  id: string;
  tenant_id: string;
  creator_id: string;
  platform: 'tiktok' | 'instagram' | 'youtube';
  platform_url: string;
  caption: string;
  posted_at: string;
  duration_s: number | null;
  music_source: MusicSource | null;
  features_minor: boolean;
  created_at: string;
}

export interface CreativeVersionRow {
  id: string;
  tenant_id: string;
  licensed_asset_id: string | null;
  observed_label: string;
  edits: Record<string, unknown>;
  created_at: string;
}

export interface PostMetricSnapshotRow {
  id: string;
  licensed_asset_id: string;
  observed_at: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  is_correction: boolean;
}

export interface LicenseTermRow {
  id: string;
  tenant_id: string;
  licensed_asset_id: string;
  destination_id: string;
  creator_id: string;
  created_at: string;
}

export type StartTrigger = 'signature' | 'fixed_date' | 'import_verified' | 'first_impression';

export interface LicenseTermVersionRow {
  id: string;
  tenant_id: string;
  license_term_id: string;
  version_no: number;
  start_trigger: StartTrigger;
  window_start: string;
  window_end: string;
  end_inclusive: boolean;
  controlling_timezone: string;
  contract_terminated_at: string | null;
  price_usd: number;
  effective_from: string;
  supersedes_id: string | null;
  created_at: string;
}

export interface ClauseRow {
  clause_version_id: string;
  tenant_id: string;
  clause_number: string;
  text: string;
}

export interface CompiledControlRow {
  obligation_instance_id: string;
  tenant_id: string;
  license_term_version_id: string;
  constraint_json: Record<string, unknown>;
  source_clause_version_id: string;
  created_at: string;
}

export interface AcceptanceRecordRow {
  id: string;
  tenant_id: string;
  license_term_version_id: string;
  party: 'creator' | 'buyer';
  typed_name: string;
  content_hash: string;
  accepted_at: string;
  ip_hash: string | null;
}

export type AuthorizationMethod = 'spark_code' | 'video_request' | 'account_level' | 'off_platform' | 'direct_sync';

export interface AuthorizationGrantRow {
  id: string;
  tenant_id: string;
  license_term_id: string;
  method: AuthorizationMethod;
  /** Plaintext credential BEFORE encryption — insert.ts encrypts into credential_ciphertext. */
  credentialPlain: string | null;
  platform_revoked_at: string | null;
  created_at: string;
}

export type AttestingParty = 'creator' | 'buyer';
export type EvidenceMethod = 'typed_attestation' | 'csv_import' | 'screenshot' | 'document';

export interface AttestationRow {
  id: string;
  tenant_id: string;
  subject_type: string;
  subject_id: string;
  claim_key: string;
  normalized_value: unknown;
  attesting_party: AttestingParty;
  attestor_id: string;
  recorded_by_actor_id: string;
  method: EvidenceMethod;
  evidence_ref: string | null;
  observed_at: string;
  recorded_at: string;
  supersedes_id: string | null;
  revoked_at: string | null;
}

export interface EvidenceArtifactRow {
  id: string;
  tenant_id: string;
  sha256: string;
  filename: string;
  content_type: string;
  byte_size: number;
  uploaded_by: string;
  uploaded_at: string;
}

export interface ImportManifestRow {
  id: string;
  tenant_id: string;
  destination_id: string;
  artifact_id: string;
  dialect: string;
  row_count: number;
  committed_at: string;
}

export type ObservedAdStatus = 'active' | 'paused' | 'ended' | 'deleted' | 'rejected' | 'unknown';

export interface ObservedAdRow {
  id: string;
  tenant_id: string;
  manifest_id: string;
  ad_account_id: string;
  campaign_id: string;
  ad_group_id: string;
  ad_id: string;
  creative_version_id: string | null;
  status: ObservedAdStatus;
  first_delivered_at: string | null;
  last_delivered_at: string | null;
  spend_usd: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

export interface IncidentRow {
  id: string;
  tenant_id: string;
  fingerprint: string;
  root_cause_code: string;
  severity: 'SEV_0' | 'SEV_1' | 'SEV_2' | 'SEV_3';
  state:
    | 'new'
    | 'acknowledged'
    | 'assigned'
    | 'in_remediation'
    | 'waiting_external'
    | 'mitigated_awaiting_proof'
    | 'resolved'
    | 'reopened';
  owner_id: string | null;
  title: string;
  opened_at: string;
  safe_through: string | null;
  runbook_deadline: string | null;
  exposure_predicates: string[];
  suppressed_until: string | null;
  suppression_reason: string | null;
  resolved_at: string | null;
  /**
   * Added by db/migrations/0005_incident_scope.sql. MUST use the same value the engine's own
   * `scopeFor()` (lib/engine/correlate.ts) would compute for this root cause — the handoff
   * surface's credential blocker looks incidents up by (governed_subject_type,
   * governed_subject_id), and a mismatch here means an open SEV-0 silently fails to block a
   * reveal. See GOVERNED_SUBJECT_BY_ROOT_CAUSE in generate.ts for the exact mapping:
   *   licence-expiry / stop-proof / renewal-gap -> ('licensed_asset', licensedAssetId)
   *   authorization conflict / revoked / broader-than-licence -> ('authorization', authorizationId)
   *   wrong-account redemption / destination mismatch -> ('destination', destinationId)
   *   asset-lineage / edit-scope -> ('creative_version', creativeVersionId)
   */
  governed_subject_type: string;
  governed_subject_id: string;
}

export interface IncidentFindingRow {
  id: string;
  incident_id: string;
  detector_id: string;
  summary: string;
  payload: Record<string, unknown>;
  observed_at: string;
}

export interface IncidentEventRow {
  id: string;
  incident_id: string;
  kind: string;
  actor: string;
  at: string;
  evidence_ref: string | null;
  note: string | null;
}

export interface WinddownTaskRow {
  id: string;
  tenant_id: string;
  license_term_id: string;
  owner_id: string | null;
  due_at: string;
  acknowledged_at: string | null;
  proof_artifact_id: string | null;
  closed_at: string | null;
}

// ---------------------------------------------------------------------------
// Portal identity, workflow, and public-surface tables (db/migrations/0002_workflow.sql).
// ---------------------------------------------------------------------------

export type MagicLinkPurpose = 'creator_offer' | 'buyer_handoff' | 'login';

export interface MagicLinkRow {
  id: string;
  tenant_id: string;
  user_id: string;
  /** sha256 hex of the plaintext token — see lib/auth.ts#hashToken. Never store the plaintext. */
  token_hash: string;
  purpose: MagicLinkPurpose;
  consumed_at: string | null;
  expires_at: string;
  created_at: string;
}

export interface DestinationMemberRow {
  destination_id: string;
  user_id: string;
  added_at: string;
}

export type HandoffState = 'issued' | 'revealed' | 'awaiting_verification' | 'import_verified' | 'revoked';

export interface HandoffRow {
  id: string;
  tenant_id: string;
  license_term_id: string;
  destination_id: string;
  state: HandoffState;
  import_verified_at: string | null;
  import_evidence_id: string | null;
  created_at: string;
}

export type BriefObjective = 'awareness' | 'traffic' | 'conversions' | 'app_installs' | 'retention';
export type BriefStatus = 'draft' | 'active' | 'paused' | 'closed';

export interface BriefRow {
  id: string;
  tenant_id: string;
  brand_id: string;
  destination_id: string | null;
  name: string;
  product_sku: string | null;
  objective: BriefObjective;
  kpi: string | null;
  target_geos: string[];
  budget_usd: number | null;
  flight_start: string | null;
  flight_end: string | null;
  landing_url: string | null;
  cta: string | null;
  permitted_claims: string[];
  forbidden_themes: string[];
  competitor_terms: string[];
  target_cpa_usd: number | null;
  status: BriefStatus;
  created_at: string;
}

export type SourcedPostStage = 'sourced' | 'screening' | 'offered' | 'accepted' | 'rejected' | 'abandoned' | 'licensed' | 'expired';

export interface SourcedPostRow {
  id: string;
  tenant_id: string;
  brief_id: string;
  licensed_asset_id: string;
  priority_points: number;
  component_scores: Record<string, unknown>;
  stage: SourcedPostStage;
  sourced_at: string;
}

export type OfferState = 'draft' | 'sent' | 'countered' | 'accepted' | 'declined' | 'expired' | 'withdrawn';
export type OfferExclusivity = 'none' | 'category' | 'total';
/** offer.duration_days is DB-CHECK-constrained to exactly this set — never an arbitrary integer. */
export const OFFER_DURATION_DAYS = [7, 30, 60, 365] as const;
export type OfferDurationDays = (typeof OFFER_DURATION_DAYS)[number];

export interface OfferRow {
  id: string;
  tenant_id: string;
  sourced_post_id: string;
  creator_id: string;
  creator_ask_usd: number | null;
  brand_price_usd: number | null;
  duration_days: OfferDurationDays;
  exclusivity: OfferExclusivity;
  state: OfferState;
  expires_at: string | null;
  created_at: string;
}

export interface ShortlistRow {
  id: string;
  tenant_id: string;
  brief_id: string;
  token_hash: string;
  title: string;
  note: string | null;
  created_at: string;
  expires_at: string | null;
}

export interface ShortlistItemRow {
  shortlist_id: string;
  sourced_post_id: string;
  position: number;
}

/** One full seed corpus, plus generator-only bookkeeping (never persisted) used by the tests. */
export interface SeedCorpus {
  tenant: TenantRef;
  appUsers: AppUserRow[];
  brands: BrandRow[];
  destinations: AdvertiserDestinationRow[];
  creators: CreatorRow[];
  licensedAssets: LicensedAssetRow[];
  creativeVersions: CreativeVersionRow[];
  metricSnapshots: PostMetricSnapshotRow[];
  licenseTerms: LicenseTermRow[];
  licenseTermVersions: LicenseTermVersionRow[];
  clauses: ClauseRow[];
  compiledControls: CompiledControlRow[];
  acceptanceRecords: AcceptanceRecordRow[];
  authorizationGrants: AuthorizationGrantRow[];
  attestations: AttestationRow[];
  evidenceArtifacts: EvidenceArtifactRow[];
  importManifests: ImportManifestRow[];
  observedAds: ObservedAdRow[];
  incidents: IncidentRow[];
  incidentFindings: IncidentFindingRow[];
  incidentEvents: IncidentEventRow[];
  winddownTasks: WinddownTaskRow[];
  magicLinks: MagicLinkRow[];
  destinationMembers: DestinationMemberRow[];
  handoffs: HandoffRow[];
  briefs: BriefRow[];
  sourcedPosts: SourcedPostRow[];
  offers: OfferRow[];
  shortlists: ShortlistRow[];
  shortlistItems: ShortlistItemRow[];
  /** Not a DB table — generator bookkeeping consumed by tests/seed/invariants.test.ts. */
  meta: {
    demoNow: string;
    seed: number;
    funnel: {
      sourced: number;
      screened: number;
      offered: number;
      accepted: number;
      authorized: number;
      imported: number;
      delivered: number;
    };
    /** licensedAssetId -> deal stage reached, for funnel/taper assertions. */
    dealStageByAssetId: Record<string, DealStage>;
    /**
     * PLAINTEXT demo tokens for the walkthrough — the corresponding magic_link/shortlist rows
     * store only the sha256 hash (lib/auth.ts#hashToken). Deterministic so a reset reproduces
     * the same links. Never derive these from anything other than deterministic labels.
     */
    demoTokens: {
      heroCreatorOfferMagicLink: string; // -> /c/<token>
      heroBuyerHandoffMagicLink: string; // -> resolves to a session, then /h/<handoffId>
      heroShortlistToken: string; // -> /s/<token>
    };
  };
}

export const DEAL_STAGES = [
  'sourced',
  'screened',
  'offered',
  'rejected',
  'accepted',
  'authorized',
  'imported',
  'delivered',
  'expired',
  'terminated',
  'superseded',
] as const;
export type DealStage = (typeof DEAL_STAGES)[number];

/** One documented reason a hand-authored record exists — consumed by SCENARIO_MANIFEST.ts. */
export interface ScenarioManifestEntry {
  /** The DB row id (or a stable composite label) this entry documents. */
  id: string;
  /** Which kind of row/record this is, e.g. 'creator', 'incident', 'observed_ad'. */
  entity: string;
  /** Short human label, e.g. "Hero scenario — window conflict incident". */
  label: string;
  /** Plain English: why this record exists and which detector/state it exercises. */
  note: string;
}

/** The subset of SeedCorpus that a self-contained curated (hand-authored) slice can produce. */
export type CorpusArrays = Omit<SeedCorpus, 'tenant' | 'meta'>;

export interface CuratedCorpus extends CorpusArrays {
  /** licensedAssetId -> deal stage, merged into SeedCorpus.meta.dealStageByAssetId. */
  dealStageByAssetId: Record<string, DealStage>;
  /** Count of currently-live ("delivered") curated assets, folded into meta.funnel.delivered. */
  deliveredCount: number;
  manifest: ScenarioManifestEntry[];
}
