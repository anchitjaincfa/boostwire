# Boostwire

**A rights-control desk for creator content used as paid ads.**

Boostwire sources the organic posts a brand's customers already made, clears the ad rights with the
creator, delivers a launch-ready authorization into a *named* advertiser ad account, and then does
the thing everyone else drops: **proves, continuously, that live ads are still covered by live
rights.**

---

> ### Demo software
> Every brand, creator, post, metric and credential in this repository is **synthetic and
> fictional**. Boostwire has **no TikTok, Meta or Google integration**, and it never claims to have
> *verified* anything. Every external fact carries an explicit evidence grade, an observer and a
> timestamp. Seeded credentials read `DEMO-INVALID-NOT-A-REAL-TIKTOK-CODE-0001` and are never valid.

---

## The problem

TikTok Spark Ads let a brand run a creator's organic video as an ad from the creator's own handle,
keeping the organic engagement. The creator generates an **authorization code** (7, 30, 60 or 365
days) and the brand pastes it into Ads Manager.

Getting those codes today is DMs, one creator at a time. That is the obvious gap. The *non-obvious*
gap is what happens afterwards.

## The insight: three clocks, not one

| Clock | Source of truth | Who can change it |
|---|---|---|
| **Licence window** | the signed agreement | only an amendment |
| **Authorization window** | the platform | the creator, unilaterally, at any moment |
| **Flight window** | the advertiser's campaign | the buyer |

Everyone conflates them. The dangerous states are the **divergences**:

- authorization revoked while the licence still runs → the brand is paying for rights it cannot use
- **licence expired while ads are still live → unlicensed advertising**, the serious one
- authorization outlives the licence → the brand *could* keep running; someone must actively stop it
- flight ended early → the renewal conversation should not fire

The product's defensible value is **preventing unauthorized use**, not finding viral videos.

## The signature principle: attestation is not verification

Boostwire has no platform API. So it never renders a bare "Verified". Instead it stores **atomic,
bitemporal attestations** and computes an assessment at a requested instant:

```ts
type Freshness  = 'current' | 'stale';
type Agreement  = 'not_comparable' | 'agree' | 'conflict';
```

- **Freshness is measured from `observedAt`, never `recordedAt`.** A month-old screenshot uploaded
  today is still month-old evidence.
- **Agreement is independent of freshness.** Two stale values can agree; that does not make them proof.
- **Nothing renders green unless corroborated *and* fresh**, and the decay to `stale` is by clock,
  not by a cron job.
- `conflicting` — the creator says 30 days, the buyer sees 7 — is a **first-class, high-value state**,
  not an error to hide. No DM-based workflow catches it.

There is deliberately **no `evidence_grade` column anywhere**. A single enum would conflate *who
attested*, *whether they agree*, and *how fresh each report is* — three orthogonal facts.
`creator_declared` / `corroborated` / `conflicting` survive only as **presentation labels** derived
at render time.

## The hero feature: the rights-coverage graph

For any observed ad at any instant, Boostwire renders the chain that must hold for the use to be
lawful, and highlights the **precise broken edge** rather than a generic red banner.

```
flight ──uses──> observed_creative_version ──derives_from──> licensed_asset ──covered_by──> authorization
```

That creative-lineage edge is not decoration. Without it, Boostwire could "prove" that an ad running
**post B** is covered by a perfectly valid authorization for **post A**.

Edge states have strict meanings:

| State | Meaning |
|---|---|
| `satisfied` | sufficient **fresh** evidence establishes the predicate |
| `broken` | sufficient **fresh** evidence establishes it is **false** |
| `unproven` | missing, stale, conflicting, malformed, or evaluator-failed |

**A conflict is `unproven`, never `broken`** — Boostwire has no authoritative source to say which
party is right. It still blocks the launch. `stale` and `conflicting` live in `reasonCodes`, never as
edge states. Aggregation: `any broken → uncovered; else any unproven → unprovable; else covered`.

## Incidents, not alerts

One root cause is **one incident with many findings**. An expired licence trips several predicates at
once — delivery after expiry, missing stop proof, stale buyer evidence, duplicate consuming ads. Six
red rows would teach the operator to ignore the queue.

Dedupe is by a versioned fingerprint tuple, hashed as RFC-8785 canonical JSON:

```
(fingerprint_version, tenant_id, root_cause_code,
 governed_subject_type, governed_subject_id,
 obligation_type, obligation_instance_id,
 remediation_scope_type, remediation_scope_id)
```

`governed_subject` is the **licensed asset**, not an affected ad. `remediation_scope` is the smallest
independently fixable unit. The fingerprint deliberately excludes severity, lane, lifecycle state,
detector id, evidence ids, timestamps, and **the set of affected ads** — including any of those would
split one incident every time the world moved slightly.

**SEV-0 requires invalid rights plus a defensible exposure predicate**: the buyer reports active
delivery, delivery was observed after the boundary, the ad was live before the boundary with no stop
proof, or a wrong-account redemption is confirmed. There is no "plausibly live".

## Credential handling

A spark code is a **bearer credential**, so two artifacts are hard-separated at the query layer:

- **Shortlist** — public, tokenized, **zero credentials**. Ranked posts, prices, terms, expiry. A proposal.
- **Handoff** — authenticated, bound to an `advertiser_destination`, licence accepted by both parties,
  step-up re-auth, **POST only** (a navigable GET would replay on refresh), watermarked, audited.

Forwarded links grant nothing. Exports carry a launch manifest and **never a credential**. The UI
states the hard limit plainly: once revealed, a code cannot be clawed back — real containment needs
platform expiry plus deletion of every consuming ad.

## Honest naming

| Not called | Called | Why |
|---|---|---|
| tamper-evident hash chain | append-only audit log | a chain in the same mutable DB is theatre |
| agents | automations | they are deterministic workflows |
| Boostability score 0–100 | priority points, sortable components | a cardinal score implies predicted ad performance |
| 1099 obligation | `tax_review_required` | depends on payer, payee, entity, country, rail, tax year |
| dwell-time intent | opens and card expansions | dwell is polluted by prefetch, scanners, idle tabs |
| escrow | funds held pending verification | no regulated provider is involved |
| e-signature | typed acceptance record | accurate |

Modelled CPM/CPA predictions were removed entirely: auction-dependent, and fabricated from synthetic data.

## Architecture

```
Brief ──< SourcedPost ──< Screening ──< Offer ──< LicenceTermVersion (immutable)
                                                        │
                                          CompiledControl (clause → executable constraint)
                                                        │
Authorization (method, attested window) ────────────────┤
AdvertiserDestination ──────────────────────────────────┤
                                                        ▼
                        Coverage engine (pure) ──> Incidents ──> Lanes
```

- **Next.js 16** App Router · React 19 · TypeScript strict · Tailwind v4
- **Supabase Postgres**, isolated `boostwire` schema, accessed with `postgres.js` through a
  least-privilege role that deliberately **cannot create schemas or extensions**
- **Zod** at every boundary; the coverage engine is a **pure function** with an injected clock

### Two clocks, structurally incompatible

`WallInstant` and `DemoInstant` are distinct branded types. Sessions, invites and step-up challenges
run on the **wall** clock; licences, evidence freshness and flights run on the **demo** clock. Mixing
them is a compile error, so advancing the time-travel simulator can never expire a login.

## Testing

The build gate is `npm run verify && next build`, so a type error or a failing engine test **cannot
deploy**.

Beyond unit tests, the suite encodes ~60 specific **seam failures** predicted during design review —
the ways parallel workstreams produce code that compiles together but does not work together:

- two stale attestations that agree must not count as proof
- a 19-digit ad-group id must survive parsing (`String(Number(id)) !== id`)
- two duplicate ads under one expired licence must produce **one** fingerprint
- `"a/b"+"c"` must not collide with `"a"+"b/c"`
- the shortlist SQL projection must not contain the string `credential`
- `jsonbParam` must stringify exactly once — `postgres.js` re-encodes a string bound to `::jsonb`
- CRLF and LF are different *uploads* (different hashes) but the same parsed *grid*
- `GET /reveal` must return 405
- an inclusive end date must cover the whole final day **in the controlling timezone**, including on
  a 25-hour DST day

`tests/contract/integration.test.ts` tests the seams *between* workstreams; `tests/seed/invariants.test.ts`
enforces the statistical contract of the corpus.

## Seed corpus

Deterministic — the same `(demoNow, seed)` produces byte-identical output. Metrics correlate; the
funnel tapers; dates obey strict causal ordering; screening findings arise from the actual content
rather than random labels; and personas are coherent rather than Faker soup.

Crucially, **healthy cases dominate (~70–80% clear)** and the generator *structurally cannot* emit a
SEV-0 — all three are hand-curated and explained in `lib/seed/SCENARIO_MANIFEST.ts`. Forty detectors
do not justify forty simultaneous emergencies.

## Getting started

```bash
npm ci
npm run migrate          # applies db/migrations in order, once each
npm run seed             # deterministic demo corpus
npm run verify           # typecheck + tests
npm run dev
```

`DATABASE_URL` must point at a Postgres with a `boostwire` schema and a role that can create tables
in it (but not schemas or extensions).
