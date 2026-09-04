/**
 * The time-travel simulator.
 *
 * Lets an operator advance the clock, revoke an authorization, move an ad to the wrong account, or
 * let evidence go stale — and watch ONE incident walk CLEAR -> SEV-2 -> SEV-1 -> SEV-0 -> resolved
 * while the coverage graph re-renders. This is the demo that proves the engine is a control plane
 * and not a dashboard.
 *
 * Two rules, both learned the hard way:
 *
 *  1. The demo clock moves ONLY demo time. Sessions, magic links and step-up challenges run on the
 *     wall clock, so advancing the simulator must never log anyone out or expire an invite.
 *     (`WallInstant` and `DemoInstant` are structurally incompatible types precisely so that
 *     mixing them is a compile error.)
 *
 *  2. Every mutation enqueues an outbox event in the SAME transaction. A simulator action that
 *     changed rows without triggering re-evaluation would leave the queue showing yesterday's
 *     answer, which is exactly the failure mode the simulator exists to demonstrate against.
 */
import 'server-only';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { enqueue } from '@/lib/orchestration/evaluator';
import type { OutboxEventType } from '@/lib/contract/events';
import { jsonbParam } from '@/lib/db';
import type { DemoInstant } from '@/lib/contract/clock';

/**
 * Action names are a CLOSED SET shared by the UI and the server.
 * Seam guard (Codex round 4, W4<->W6): "W4 may send simulator action names such as
 * `change_account`; W6 implements `change_destination`." One list, one spelling, `.strict()`.
 */
// NOTE: each member carries its OWN `.strict()`. An earlier version intersected the union with
// `z.object({}).strict()`, which rejects EVERY key — including `action` — so every simulator POST
// returned 400 and the whole time-travel demo was dead. Strictness belongs on the members.
export const SimulatorAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('advance_clock'), hours: z.number().int().min(1).max(24 * 400) }).strict(),
  z.object({ action: z.literal('rewind_clock'), hours: z.number().int().min(1).max(24 * 400) }).strict(),
  z.object({ action: z.literal('reset_clock') }).strict(),
  z.object({ action: z.literal('revoke_authorization'), authorizationId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('restore_authorization'), authorizationId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('move_ad_to_wrong_account'), observedAdId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('restore_ad_account'), observedAdId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('extend_licence'), licenseTermId: z.string().uuid(), days: z.number().int().min(1).max(365) }).strict(),
  z.object({ action: z.literal('terminate_contract'), licenseTermId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('revoke_evidence'), attestationId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('submit_stop_proof'), licenseTermId: z.string().uuid() }).strict(),
]);
export type SimulatorAction = z.infer<typeof SimulatorAction>;

export const SIMULATOR_ACTION_COPY: Record<string, { label: string; effect: string }> = {
  advance_clock: { label: 'Advance the clock', effect: 'Moves demo time forward. Boundaries pass, evidence goes stale, incidents escalate on their own.' },
  rewind_clock: { label: 'Rewind the clock', effect: 'Moves demo time back. Nothing is destroyed — coverage is recomputed at the earlier instant.' },
  reset_clock: { label: 'Reset the clock', effect: 'Returns demo time to real time.' },
  revoke_authorization: { label: 'Creator revokes the authorization', effect: 'The platform grant disappears. The CONTRACT is untouched — that gap is the point.' },
  restore_authorization: { label: 'Undo the revocation', effect: 'Clears the platform revocation timestamp.' },
  move_ad_to_wrong_account: { label: 'Ad appears in an unnamed account', effect: 'Simulates a redemption in an ad account the creator never agreed to. SEV-0 while it is live.' },
  restore_ad_account: { label: 'Move the ad back', effect: 'Returns the ad to a named account.' },
  extend_licence: { label: 'Extend the licence', effect: 'Writes a NEW immutable term version. It does not mutate the accepted one.' },
  terminate_contract: { label: 'Terminate the contract', effect: 'Ends the agreement. The platform code may still work — termination does not disable it.' },
  revoke_evidence: { label: 'Revoke an attestation', effect: 'Removes one side of a corroborated fact. Coverage falls back to unproven, not to broken.' },
  submit_stop_proof: { label: 'Submit proof of deletion', effect: 'Supplies deletion evidence for every consuming ad and closes the wind-down.' },
};

/** Which contract event each simulator action actually represents. */
const OUTBOX_TYPE_FOR_ACTION: Record<string, OutboxEventType> = {
  advance_clock: 'clock.advanced',
  rewind_clock: 'clock.advanced',
  reset_clock: 'clock.advanced',
  revoke_authorization: 'authorization.revoked',
  restore_authorization: 'authorization.attested',
  move_ad_to_wrong_account: 'import.manifest_committed',
  restore_ad_account: 'import.manifest_committed',
  extend_licence: 'license.amended',
  terminate_contract: 'license.terminated',
  revoke_evidence: 'evidence.revoked',
  submit_stop_proof: 'winddown.proof_submitted',
};

const HOUR_MS = 3_600_000;

export async function currentDemoOffsetMs(sql: Sql, tenantId: string): Promise<number> {
  const [row] = await sql<{ demo_clock_offset_ms: string }[]>`
    select demo_clock_offset_ms from tenant where id = ${tenantId}
  `;
  return row ? Number(row.demo_clock_offset_ms) : 0;
}

export function demoNowFrom(offsetMs: number): DemoInstant {
  return new Date(Date.now() + offsetMs).toISOString() as DemoInstant;
}

export interface SimulatorResult {
  action: string;
  demoNow: DemoInstant;
  note: string;
  scopeAssetIds: string[];
}

/**
 * Apply one action. Everything happens inside a single transaction together with its outbox event,
 * so a re-evaluation can never be lost between the write and the response.
 */
export async function applySimulatorAction(
  sql: Sql,
  tenantId: string,
  input: SimulatorAction,
): Promise<SimulatorResult> {
  return sql.begin(async (tx) => {
    let note = '';
    let scopeAssetIds: string[] = [];

    switch (input.action) {
      case 'advance_clock':
      case 'rewind_clock':
      case 'reset_clock': {
        const current = await currentDemoOffsetMs(tx as unknown as Sql, tenantId);
        const next =
          input.action === 'reset_clock'
            ? 0
            : input.action === 'advance_clock'
              ? current + input.hours * HOUR_MS
              : current - input.hours * HOUR_MS;
        await tx`update tenant set demo_clock_offset_ms = ${next} where id = ${tenantId}`;
        note =
          input.action === 'reset_clock'
            ? 'Demo time reset to real time.'
            : `Demo time moved to ${demoNowFrom(next)}.`;
        scopeAssetIds = await allAssetIds(tx as unknown as Sql, tenantId);
        break;
      }

      case 'revoke_authorization':
      case 'restore_authorization': {
        const revokedAt = input.action === 'revoke_authorization' ? demoNowFrom(await currentDemoOffsetMs(tx as unknown as Sql, tenantId)) : null;
        await tx`
          update authorization_grant set platform_revoked_at = ${revokedAt}
           where id = ${input.authorizationId} and tenant_id = ${tenantId}
        `;
        note = revokedAt
          ? 'Platform authorization revoked. Note the contract is untouched: revoking a code is not terminating an agreement.'
          : 'Platform revocation cleared.';
        scopeAssetIds = await assetsForAuthorization(tx as unknown as Sql, tenantId, input.authorizationId);
        break;
      }

      case 'move_ad_to_wrong_account':
      case 'restore_ad_account': {
        // Restore must return the ORIGINAL account, not a hard-coded '7001'. The prior value is
        // stashed in the audit log by the move, so the simulator is genuinely reversible rather
        // than merely appearing to be.
        let account: string;
        if (input.action === 'move_ad_to_wrong_account') {
          const [current] = await tx<{ ad_account_id: string }[]>`
            select ad_account_id from observed_ad
             where id = ${input.observedAdId} and tenant_id = ${tenantId}
          `;
          await tx`
            insert into audit_event (tenant_id, actor, action, subject, detail)
            values (${tenantId}, 'simulator', 'simulator.stash_ad_account', ${input.observedAdId},
                    ${jsonbParam({ previousAdAccountId: current?.ad_account_id ?? null })}::text::jsonb)
          `;
          account = '7999';
        } else {
          const [stash] = await tx<{ detail: unknown }[]>`
            select detail from audit_event
             where tenant_id = ${tenantId} and action = 'simulator.stash_ad_account'
               and subject = ${input.observedAdId}
             order by at desc limit 1
          `;
          const prev = stash ? (stash.detail as { previousAdAccountId?: string }) : undefined;
          account = prev?.previousAdAccountId ?? '7001';
        }
        await tx`
          update observed_ad set ad_account_id = ${account}
           where id = ${input.observedAdId} and tenant_id = ${tenantId}
        `;
        note =
          input.action === 'move_ad_to_wrong_account'
            ? 'The ad now runs in account 7999, which is not named on the licence.'
            : 'The ad is back in a named account.';
        scopeAssetIds = await allAssetIds(tx as unknown as Sql, tenantId);
        break;
      }

      case 'extend_licence': {
        // An extension writes a NEW immutable version. It must never mutate the accepted one,
        // and it deliberately arrives UNACCEPTED so the acceptance edge shows the gap.
        const [current] = await tx<Record<string, unknown>[]>`
          select * from license_term_version
           where license_term_id = ${input.licenseTermId}
           order by version_no desc limit 1
        `;
        if (!current) throw new Error('licence term has no versions');
        const newEnd = new Date(
          Date.parse(`${String(current.window_end)}T00:00:00Z`) + input.days * 86_400_000,
        ).toISOString().slice(0, 10);
        await tx`
          insert into license_term_version
            (tenant_id, license_term_id, version_no, start_trigger, window_start, window_end,
             end_inclusive, controlling_timezone, price_usd, effective_from, supersedes_id)
          values
            (${tenantId}, ${input.licenseTermId}, ${Number(current.version_no) + 1},
             ${String(current.start_trigger)}, ${String(current.window_start)}, ${newEnd},
             ${Boolean(current.end_inclusive)}, ${String(current.controlling_timezone)},
             ${String(current.price_usd)}, now(), ${String(current.id)})
        `;
        note = `Licence extended to ${newEnd} as a NEW term version. It is unaccepted until both parties sign — the acceptance edge will show that.`;
        scopeAssetIds = await assetsForLicenceTerm(tx as unknown as Sql, tenantId, input.licenseTermId);
        break;
      }

      case 'terminate_contract': {
        const now = demoNowFrom(await currentDemoOffsetMs(tx as unknown as Sql, tenantId));
        // Only the CURRENT version. The previous statement stamped every historical version,
        // rewriting immutable rows and corrupting any replay of an earlier instant.
        await tx`
          update license_term_version set contract_terminated_at = ${now}
           where id = (
             select id from license_term_version
              where license_term_id = ${input.licenseTermId}
              order by version_no desc limit 1
           )
        `;
        note = 'Contract terminated. The platform authorization is unaffected and may still work — that is precisely the divergence to watch.';
        scopeAssetIds = await assetsForLicenceTerm(tx as unknown as Sql, tenantId, input.licenseTermId);
        break;
      }

      case 'revoke_evidence': {
        const now = demoNowFrom(await currentDemoOffsetMs(tx as unknown as Sql, tenantId));
        await tx`
          update attestation set revoked_at = ${now}
           where id = ${input.attestationId} and tenant_id = ${tenantId}
        `;
        note = 'Attestation revoked. Coverage falls back to UNPROVEN, not to broken: losing evidence is not proof of a violation.';
        scopeAssetIds = await allAssetIds(tx as unknown as Sql, tenantId);
        break;
      }

      case 'submit_stop_proof': {
        const [artifact] = await tx<{ id: string }[]>`
          insert into evidence_artifact (tenant_id, sha256, filename, content_type, byte_size, uploaded_by)
          values (${tenantId},
                  ${'demo-' + Math.random().toString(36).slice(2, 10).padEnd(58, '0')},
                  'deletion-confirmation.png', 'image/png', 1024, 'simulator')
          on conflict (tenant_id, sha256) do update set filename = excluded.filename
          returning id
        `;
        await tx`
          update winddown_task
             set proof_artifact_id = ${artifact.id}, closed_at = now()
           where license_term_id = ${input.licenseTermId} and tenant_id = ${tenantId}
        `;
        note = 'Deletion evidence recorded for every consuming ad. The wind-down can close.';
        scopeAssetIds = await assetsForLicenceTerm(tx as unknown as Sql, tenantId, input.licenseTermId);
        break;
      }

      default: {
        const _exhaustive: never = input;
        throw new Error(`unhandled simulator action: ${JSON.stringify(_exhaustive)}`);
      }
    }

    const offset = await currentDemoOffsetMs(tx as unknown as Sql, tenantId);
    const demoNow = demoNowFrom(offset);

    // Same transaction as the mutation — never fire-and-forget after the response.
    await enqueue(tx as unknown as Sql, {
      tenantId,
      // The correct contract event, not `clock.advanced` for everything. The event type is what a
      // reader uses to understand why coverage changed.
      type: OUTBOX_TYPE_FOR_ACTION[input.action],
      scopeAssetIds,
      payload: { simulatorAction: input.action, note },
      evaluateAsOf: demoNow,
    });

    await tx`
      insert into audit_event (tenant_id, actor, action, subject, detail)
      values (${tenantId}, 'simulator', ${'simulator.' + input.action}, ${tenantId},
              ${jsonbParam({ note })}::text::jsonb)
    `;

    return { action: input.action, demoNow, note, scopeAssetIds };
  });
}

async function allAssetIds(sql: Sql, tenantId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`select id from licensed_asset where tenant_id = ${tenantId}`;
  return rows.map((r) => r.id);
}

async function assetsForAuthorization(sql: Sql, tenantId: string, authorizationId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    select la.id from licensed_asset la
      join license_term lt on lt.licensed_asset_id = la.id
      join authorization_grant ag on ag.license_term_id = lt.id
     where ag.id = ${authorizationId} and la.tenant_id = ${tenantId}
  `;
  return rows.map((r) => r.id);
}

async function assetsForLicenceTerm(sql: Sql, tenantId: string, licenseTermId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    select la.id from licensed_asset la
      join license_term lt on lt.licensed_asset_id = la.id
     where lt.id = ${licenseTermId} and la.tenant_id = ${tenantId}
  `;
  return rows.map((r) => r.id);
}
