# videxplain ai project status

Last updated November 30, 2026 (Asia/Kolkata).

This file tracks implementation and verification in videxplain ai. The feature IDs follow the reference project. [Reference status](https://github.com/akshaymarch7/namaste-video-ai/blob/dfe1883214f5e293658d7bf599bc6824df17931c/PROJECT_STATUS.md)

## Current checkpoint

**F01–F04 are done.** Sign-in, the private dashboard, and operator-assisted password recovery are implemented and verified locally. Next is F05, owner-scoped project APIs. Atlas configuration is pending.

## How this document is maintained

1. Mark the selected feature In progress and record its completion criteria.
2. Update its implementation record with the scope, relevant files, commands, outcomes, and remaining work.
3. Mark the feature Done when its checks pass, Partial when some scope remains, or Blocked when progress needs an external change.
4. Keep the checkpoint, backlog, and dated change log in sync with the implementation record.

## Feature backlog

| ID | Feature | Status | Completion evidence |
| --- | --- | --- | --- |
| F00 | Local explainer prototype | Planned in this checkout | Reproduce narrated exports and recover an interrupted render with the local CLI. [Earlier prototype results](PROTOTYPE_STATUS.md) |
| F01 | Web workspace and UI foundation | Done | Clean install, static and dynamic route checks, bundled fonts, and isolation of files outside `apps/web`. |
| F02 | MongoDB foundation | Done | Repeat setup on a development replica set and verify validators, index definitions, transaction rollback, and readiness. |
| F03 | Invite-only account and session backend | Done | Provision approved accounts and verify cookies, throttling, sign-out, and revocation. |
| F04 | Sign-in, recovery, and private pages | Done | Verify sign-in, route guards, and one-use operator-assisted recovery with expiration and session revocation. |
| F05 | Owner-scoped project APIs | Planned | Verify creation, pagination, rename, and deletion, including cross-account isolation and revision conflicts. |
| F06 | Project library UI | Planned | Load owned projects and exercise filters, pagination, empty and error states, and rename and delete actions. |
| F07 | Idea drafts and autosave | Planned | Save editable inputs and verify revision checks, retry behavior, and preservation of unsaved edits. |
| F08 | Idea Studio and brainstorming | Planned | Save an idea, adopt a Gemini suggestion, and preview an available voice. |
| F09 | Storyboard generation service | Planned | Persist a validated candidate and verify bounded repair and recovery from generation failures. |
| F10 | Storyboard and narration editor | Planned | Review schematic scenes and timing estimates and edit narration and in-frame text. |
| F11 | Storyboard revisions and approval | Planned | Compare and restore revisions, surface stale results, and pin the exact approved storyboard. |
| F12 | Private media storage and delivery | Planned | Verify owner-authorized R2 access, expiration, range delivery, and handling of missing assets. |
| F13 | Generation jobs and orchestration | Planned | Verify durable Inngest dispatch, deduplication, progress, cancellation, and the single active job guard. |
| F14 | Hosted video rendering | Planned | Render an approved storyboard to a validated MP4, measure resource use, and preserve prior outputs. |
| F15 | Video review and export | Planned | Play saved media, select a version, approve that version, and download it. |
| F16 | Video and caption revisions | Planned | Rerender caption edits, route narration changes through the storyboard, and preserve earlier versions. |
| F17 | Personal preferences | Planned | Persist timezone and default voice for future projects and verify existing project settings. |
| F18 | Instagram account connection | Planned | Test the authorization callback, eligibility, reconnection, disconnection, and account isolation. |
| F19 | Immediate Instagram publishing | Planned | Verify the approved asset, destination, and caption, then confirm delivery or reconcile an uncertain result. |
| F20 | Instagram scheduling | Planned | Verify timezone and DST handling, dispatch windows, replacement, cancellation, and reconnection races. |
| F21 | Cinema homepage and responsive polish | Planned | Review the approved homepage, hero motion, real sample playback, accessibility, and mobile layouts. |
| F22 | Internal acceptance and deployment | Planned | Complete two-user isolation and recovery checks, generation benchmarks, and approved Meta test posts. |

## F01 implementation record

The Next.js workspace in `apps/web` includes the landing page, a shared site shell, bundled fonts, error and not-found pages, and process liveness at `/api/health`. Root folders are available for the video pipeline, provider adapters, and Remotion components. [Reference scaffold](https://github.com/akshaymarch7/namaste-video-ai/tree/dfe1883214f5e293658d7bf599bc6824df17931c) · [Web workspace](apps/web/package.json) · [Liveness route](apps/web/app/api/health/route.ts)

`.nvmrc` pins Node.js 24.22.3. The manifest and lockfile support that release and newer 24.x versions. [Runtime pin](.nvmrc) · [Node.js security release](https://nodejs.org/en/blog/release/v24.22.3)

### F01 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Clean local build | `npm ci`, `npm run check`, `npm run build` on Node.js 24.22.3 and npm 11.19.1 | Passed |
| Production HTTP smoke | Landing, sign-in, liveness, custom 404, and bundled fonts | Passed |
| Web workspace boundary | HTTP requests for root design and pipeline files returned 404 | Passed |

**Remaining work.** Full homepage and responsive polish are tracked in F21.

## F02 implementation record

`npm run db:setup` applies the `001-foundation` migration with strict validators and named indexes for `internalAccess`, `preferences`, `rateLimitBuckets`, and `schemaMigrations`. The migration records a checksum, lease, and progress checkpoints. `npm run db:check` and `/api/readiness` verify the installed schema with runtime credentials. [Database setup](README.md#database-foundation) · [Migration implementation](apps/web/src/db/foundation.ts)

### F02 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Build | `npm run check` and `npm run build` | Passed |
| Database integration | `npm run db:test` on an authenticated MongoDB Community 8.0.38 replica set | Passed concurrent setup, replay, lease recovery, drift detection, schema validation, uniqueness, and rollback |
| Production readiness | HTTP checks before setup, after setup with read-only credentials, and after removing an index | Returned 503, 200, and 503 respectively. Liveness stayed healthy. |

**Remaining work.** Configure and verify the deployed Atlas database. [Database integration tests](apps/web/tests/database.integration.test.ts)

## F03 implementation record

The operator CLI provisions approved accounts, disables access, and revokes sessions. Better Auth handles passwords and seven-day sessions. The session API exposes sign-in, sign-out, and session reads with origin checks for mutations, generic credential errors, and database-backed throttling. [Account setup](README.md#invite-only-accounts) · [Operator CLI](apps/web/scripts/accounts.ts) · [Session handlers](apps/web/src/auth/http.ts)

### F03 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Build and database regression | `npm run check`, `npm run build`, `npm run db:test` | Passed |
| Production auth integration | `npm run auth:test` on a disposable MongoDB Community 8.0.38 replica set | Passed concurrent and repeated provisioning, signup route checks, origin and body validation, generic failures, throttling, cookie flags, sign-out, and revocation |

**Remaining work.** Hosted verification is tracked under F22. [Auth integration tests](apps/web/tests/auth.integration.test.ts)

## F04 implementation record

The sign-in form opens the private dashboard after successful authentication. The dashboard rechecks admission and redirects visitors without an active, approved session. [Sign-in page](apps/web/app/sign-in/page.tsx) · [Dashboard](apps/web/app/dashboard/page.tsx)

Operators can issue a 15-minute, one-use recovery link for an active approved account. The token travels in the link fragment and its identifier is stored as a hash. Better Auth consumes the token, updates the password, and revokes the account's existing sessions in a MongoDB transaction. The recovery form then directs the creator back to sign-in. [Account setup](README.md#invite-only-accounts) · [Recovery page](apps/web/app/reset-password/page.tsx) · [Reset endpoint](apps/web/app/api/session/reset-password/route.ts)

Sign-in and recovery coordinate through the same credential record. An overlapping sign-in retries against the current password if recovery commits first. If sign-in commits first, recovery revokes the new session. Recovery starts a fresh email sign-in quota and retains the IP quota. [Auth engine](apps/web/src/auth/engine.ts) · [Sign-in throttling](apps/web/src/auth/throttle.ts)

### F04 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Private dashboard | `npm run auth:test` against the production build | Passed redirects for anonymous, expired, and disabled sessions. Each of two approved accounts saw its own identity. |
| Session lifecycle | Sign-out, expiry, and access revocation scenarios in `npm run auth:test` | Passed |
| Password recovery | `npm run auth:test` on disposable MongoDB Community 8.0.38 | Passed issuance eligibility, hashed storage, expiration, origin checks, concurrent single use, replay refusal, session revocation, and isolation from other accounts. |
| Recovery overlap and sign-in quotas | Production build and `npm run auth:test` on disposable MongoDB Community 8.0.38 | Passed rejection of an overlapping sign-in with the old password, sign-in after an email lockout and reset, and preservation of the IP quota. |
| Recovery form | Headless Chrome at 390 × 844 against the production build | Passed fragment handling, password confirmation, reset submission, and sign-in with the new password. |

**Remaining work.** Verify recovery in the hosted environment under F22. [Auth design](SYSTEM_DESIGN.md#4-authentication-and-ownership)

## Earlier evidence

The imported specifications and implementation addenda provide design and historical context. This checkout contains the pipeline directory structure. Earlier narrated outputs, rendering recovery, and prototype checks are recorded separately. [Prototype status](PROTOTYPE_STATUS.md) · [Project documents](README.md#project-documents)

The desktop and mobile Stitch screens are the design reference for future UI slices. [Screen review index](design/SCREEN_REVIEW_INDEX.md)

## Change log

| Date | Feature | Change | Verification |
| --- | --- | --- | --- |
| 2026-11-30 | F01 | Added the web scaffold, project documentation, and patched Node.js pin | [F01 verification](#f01-verification) |
| 2026-11-30 | F02 | Added migration setup, strict validators, initial indexes, and database readiness | [F02 verification](#f02-verification) |
| 2026-11-30 | F03 | Added invite-only provisioning, session endpoints, throttling, and revocation | [F03 verification](#f03-verification) |
| 2026-11-30 | F04 | Added sign-in, sign-out, and dashboard protection | [F04 verification](#f04-verification) |
| 2026-11-30 | F04 | Completed operator-assisted password recovery | [F04 verification](#f04-verification) |
| 2026-11-30 | F04 | Fixed sign-in during password recovery and refreshed the email quota after reset | [F04 verification](#f04-verification) |
