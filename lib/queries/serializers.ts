/**
 * Surface serializers — column allowlists enforced at the QUERY layer, not in React.
 *
 * SEAM GUARD (Codex round 4, W0<->W3):
 *   "Credential serializers may omit the secret in TypeScript after the SQL query has already
 *    selected it, violating the 'physically cannot select' requirement."
 *
 * So the shortlist projection is a literal column list that does not contain the credential column,
 * and a test asserts the generated SQL string does not mention it. Hiding a field in a component
 * is not a control — the value still travelled to the client in the RSC payload.
 *
 * Codex round 2 was explicit that this split is NECESSARY BUT NOT AIRTIGHT: screenshots cannot be
 * prevented, and once a credential is revealed it cannot be clawed back. The UI says so plainly.
 */

/** Columns the PUBLIC shortlist may ever select. Deliberately no credential column. */
export const SHORTLIST_COLUMNS = [
  'la.id as asset_id',
  'la.platform',
  'la.platform_url',
  'la.caption',
  'la.posted_at',
  'la.duration_s',
  'c.handle as creator_handle',
  'c.display_name as creator_name',
  'c.followers',
  'ltv.window_start',
  'ltv.window_end',
  'ltv.end_inclusive',
  'ltv.controlling_timezone',
  'ltv.price_usd',
] as const;

/** Columns the AUTHENTICATED handoff may select. Still no credential — that is a separate call. */
export const HANDOFF_COLUMNS = [
  ...SHORTLIST_COLUMNS,
  'ag.id as authorization_id',
  'ag.method as authorization_method',
  'ag.platform_revoked_at',
  'ad.legal_entity',
  'ad.business_center_id',
  'ad.ad_account_ids',
] as const;

/**
 * The credential is fetched ONLY by this dedicated function, only over an authenticated POST,
 * only after step-up, and only for a caller enrolled on the destination. It is never part of a
 * page projection, an export, a log line, or an analytics event.
 */
export const CREDENTIAL_COLUMN = 'ag.credential_ciphertext';

const FORBIDDEN_IN_PUBLIC = ['credential_ciphertext', 'credential_key_version', 'password_hash'];

/** Used by the seam-guard test AND at runtime, so the check cannot rot. */
export function assertNoSecrets(projection: readonly string[], surface: string): void {
  for (const col of projection) {
    for (const banned of FORBIDDEN_IN_PUBLIC) {
      if (col.includes(banned)) {
        throw new Error(`${surface} projection must never select ${banned} (found in "${col}")`);
      }
    }
  }
}

export function shortlistProjection(): string {
  assertNoSecrets(SHORTLIST_COLUMNS, 'shortlist');
  return SHORTLIST_COLUMNS.join(', ');
}

export function handoffProjection(): string {
  assertNoSecrets(HANDOFF_COLUMNS, 'handoff');
  return HANDOFF_COLUMNS.join(', ');
}

/**
 * A launch manifest is what a buyer may EXPORT. It carries no credential — Codex round 2:
 * "CSV export recreates the exact uncontrolled-code-distribution problem. Never export codes."
 */
export interface LaunchManifestRow {
  assetUrl: string;
  creatorHandle: string;
  destinationLegalEntity: string;
  /**
   * PLURAL. A destination can authorise several accounts, and emitting only the first handed the
   * traffic team an incomplete rights packet — they would run in an account the manifest never
   * mentioned. The accepted account set must survive end to end.
   */
  adAccountIds: readonly string[];
  authorizationMethod: string;
  observedWindowStart: string | null;
  observedWindowEnd: string | null;
  importStatus: 'not_started' | 'awaiting_verification' | 'verified';
}

export function toLaunchManifestCsv(rows: readonly LaunchManifestRow[]): string {
  const header = [
    'asset_url', 'creator_handle', 'advertiser_legal_entity', 'ad_account_id',
    'authorization_method', 'observed_window_start', 'observed_window_end', 'import_status',
  ];
  const escape = (v: string | null) => `"${(v ?? '').replaceAll('"', '""')}"`;
  // ONE ROW PER AUTHORISED ACCOUNT, so nothing is silently dropped and each line is directly
  // actionable by whoever runs that account.
  const lines = rows.flatMap((r) =>
    (r.adAccountIds.length > 0 ? r.adAccountIds : ['UNASSIGNED']).map((adAccountId) =>
      [
        r.assetUrl, r.creatorHandle, r.destinationLegalEntity, adAccountId,
        r.authorizationMethod, r.observedWindowStart, r.observedWindowEnd, r.importStatus,
      ].map(escape).join(','),
    ),
  );
  return [header.join(','), ...lines].join('\n');
}
