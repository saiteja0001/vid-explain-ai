# videxplain ai project status

Last updated December 1, 2026 (Asia/Kolkata).

This file tracks implementation and verification in videxplain ai. The feature IDs follow the reference project. [Reference status](https://github.com/akshaymarch7/namaste-video-ai/blob/dfe1883214f5e293658d7bf599bc6824df17931c/PROJECT_STATUS.md)

## Current checkpoint

**F01–F10 are done. F11 is next.** Creators can apply a candidate and edit their working storyboard. The live screens use the project's Stitch design system. Live provider access and Atlas verification are pending.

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
| F05 | Owner-scoped project APIs | Done | Verify creation, pagination, rename, and deletion, including cross-account isolation and revision conflicts. |
| F06 | Project library UI | Done | Open owned projects and verify filters, pagination, empty and error states, and rename and delete actions. [F06 verification](#f06-verification) |
| F07 | Idea drafts and autosave | Done | Edit and save idea drafts. Verify concurrent writes, conflict resolution, and lost-response recovery. [F07 verification](#f07-verification) |
| F08 | Idea Studio and brainstorming | Done | Verify suggestion generation and adoption, receipt recovery, and voice preview with provider fixtures. [F08 verification](#f08-verification) |
| F09 | Storyboard generation service | Done | Verify validated candidate persistence, bounded repair, and recovery from generation failures with a Gemini fixture. [F09 verification](#f09-verification) |
| F10 | Storyboard and narration editor | Done | Verified applying candidates, narration and in-frame text autosave, schematic previews, and desktop and mobile layouts. [F10 verification](#f10-verification) |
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

## F05 implementation record

`002-projects` adds strict validators and indexes for projects, drafts, conversations, and command receipts. The migration reuses the foundation ledger and preserves the `001-foundation` checksum. Signed-in users can list, create, read, rename, and delete their own projects. List cursors are signed and bound to the owner and filter. [Project schema](apps/web/src/projects/schema.ts) · [Project API](README.md#project-api)

Create persists the project, blank draft, conversation, and retry receipt in one transaction. Renames enforce the supplied metadata revision. Empty-project deletion tombstones the project, removes its blank draft and conversation, scrubs the original create snapshot, and records a replayable 204 receipt in one transaction. Projects with content outside the empty-project boundary return 409. [Project repository](apps/web/src/projects/repository.ts)

### F05 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Build and database regression | `npm run check`, `npm run build`, and `npm run db:test` | Passed |
| Migration setup and verification | Two runs of `npm run db:setup`, followed by `npm run db:check` on disposable MongoDB Community 8.0.38 | Both migrations applied, replayed successfully, and passed verification. |
| Production project API | `npm run auth:test` with two accounts on a disposable replica set | Passed migration gating, owner isolation, concurrent create replay, cursor binding and tamper checks, revision conflicts, populated-project deletion refusal, and empty-project deletion replay and cleanup. |

**Remaining work.** Durable cleanup for populated projects is tracked with later content and media work. [Project API tests](apps/web/tests/auth.integration.test.ts)

## F06 implementation record

The private dashboard lists owned projects with status filters and cursor pagination. Creators can open, create, and rename projects or delete empty ones. Create and delete dialogs preserve the idempotency key when retrying an unconfirmed request. [Dashboard](apps/web/app/dashboard/page.tsx) · [Project library](apps/web/components/project-library.tsx)

### F06 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Browser workflow | Headless Chrome at 390 × 844 against the production build and a disposable replica set | Passed empty state, filters, list retry, pagination, project creation, rename, and empty-project deletion. |
| Ownership | `npm run auth:test` with two accounts on a disposable replica set | Passed owner isolation for project and draft routes, including the idea page. |

## F07 implementation record

The protected idea page edits a project's topic, audience, and notes. It autosaves after 800 ms of inactivity and keeps newer typing while a request runs. The creator can check whether an unconfirmed save committed and choose which version to keep when another tab saved different content. Unsaved text stays in the current tab. [Idea editor](apps/web/components/idea-editor.tsx) · [Draft API](API_DESIGN.md#implemented-f07-idea-draft-slice)

`003-idea-drafts` extends the draft validator and preserves the recorded checksum of `002-projects`. A save checks the draft revision and updates the draft hash and project content revision in one transaction. [Migration](apps/web/src/projects/migration.ts) · [Repository](apps/web/src/projects/repository.ts)

### F07 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Build and database setup | `npm run check`, `npm run build`, `npm run db:test`, and two runs of `npm run db:setup` followed by `npm run db:check` | Passed on Node.js 24.22.3 and a disposable MongoDB Community 8.0.38 replica set. |
| Draft API | `npm run auth:test` against the production build | Passed migration gating, owner isolation, concurrent revision checks, and lossless text storage. |
| Autosave | Headless Chrome at 390 × 844 | Passed autosave, explicit resolution of a newer saved version, and recovery when a save committed but its response was lost. |

**Remaining work.** Hosted MongoDB verification is pending.

## F08 implementation record

The Idea Studio sends the creator's prompt and saved draft context to Gemini and displays three to five proposed topics with teaching angles. **Use idea** changes only the topic through draft autosave. When the draft revision advances, suggestions from the earlier revision stay visible with adoption disabled. [Idea Studio](apps/web/components/idea-suggestions.tsx) · [Provider adapters](apps/web/src/projects/providers.ts)

`004-idea-suggestions` adds owner-scoped request receipts. A transaction verifies the saved draft revision and reserves the project before the provider call. An identical retry reuses its receipt. A stalled request expires to an unknown outcome. The Daniel preview route authenticates the creator, fetches voice metadata, and proxies the published MP3. [Receipt handling](apps/web/src/projects/suggestions.ts) · [Idea suggestions and voices contract](API_DESIGN.md#f08b-implementation-contract-adjustment-october-2-2026)

### F08 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Build and database setup | `npm run check`, `npm run build`, `npm run db:test`, and two runs of `npm run db:setup` followed by `npm run db:check` | Passed on Node.js 24.22.3 and disposable MongoDB Community 8.0.38. |
| Suggestions and voice API | `npm run auth:test` against the production build with Gemini and ElevenLabs fixtures | Passed two-account isolation, stale revision rejection, concurrent admission, idempotent replay, expiry, provider-error mapping, and authenticated audio proxying. |
| Mobile Idea Studio | Headless Chrome at 390 × 844 with provider fixtures | Passed brainstorming, reload and lost-response recovery, adoption through autosave, stale result handling, and audio playback. |

**Remaining work.** Verify live provider access and select an approved replacement for the legacy Daniel voice before its December 31, 2026 retirement. [Provider configuration](README.md#idea-studio)

## F09 implementation record

The Idea Studio generates a read-only storyboard from a saved draft. PlanV2 validates narration length, pronunciation, note sources, event cues, and visual targets for title, takeaway, flow, and comparison scenes. Gemini gets one repair attempt for a completed response that fails validation. Candidate review shows the estimated narration duration and identifies earlier draft revisions. [Planner](apps/web/src/storyboards/planner.ts) · [PlanV2 validation](apps/web/src/storyboards/contracts.ts) · [Candidate page](apps/web/app/storyboards/[id]/page.tsx)

`005-storyboard-candidates` adds request receipts and immutable candidates. The project lock prevents concurrent planning commands. Replaying a command recovers its exact receipt, and expiry releases the lock for interrupted requests. Candidates remain available in history after later generation failures or draft edits. [Migration](apps/web/src/storyboards/migration.ts) · [Storyboard repository](apps/web/src/storyboards/repository.ts)

### F09 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Production build and database setup | `npm run check`, `npm run build`, `npm run db:test`, and two runs of `npm run db:setup` followed by `npm run db:check` | Passed on Node.js 24.22.3 and disposable MongoDB Community 8.0.38. |
| Storyboard API | `npm run auth:test` against the production build and a disposable replica set with a Gemini fixture | Passed owner isolation, draft revision checks, shared project locking, exact-key replay, bounded repair and terminal failure, expiry, database schema enforcement, and signed history pagination. |
| Mobile generation and review | Headless Chrome at 390 × 844 with a Gemini fixture | Passed generation, lost-response recovery after reload, candidate review, staleness after editing, and access from history. |

**Remaining work.** Verify live Gemini access and Atlas. Durable planning workers are planned with F13.

## F10 implementation record

Creators can copy a candidate into the working draft, then edit narration, scene titles, kickers, and visual labels. The editor shows schematic previews and estimated narration duration. It autosaves against the draft revision and lets creators choose how to recover when another tab changes the working copy. Candidate history retains the original plans. [Working storyboard](apps/web/app/projects/[id]/storyboard/page.tsx) · [Editor](apps/web/components/storyboard-editor.tsx)

`007-editable-storyboard` allows bounded incomplete text in working copies and adds command receipts for applying a candidate. It preserves the prior migration checksums and the candidate collection. Existing Idea Studio saves keep the working copy and mark it stale when its idea changes. [Editor migration](apps/web/src/storyboards/editor-migration.ts) · [Editable draft API](API_DESIGN.md#f10b1--editable-storyboard-draft-api-implemented-october-6-2026)

The landing page, sign-in and recovery, dashboard, Idea Studio, and storyboard screens use the Stitch project's cream, deep ink, teal, DM Sans, and JetBrains Mono. [Screen mapping](design/SCREEN_REVIEW_INDEX.md)

### F10 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Production build and migration replay | `npm run check`, `npm run build`, two runs of `npm run db:setup`, and `npm run db:check` | Passed on Node.js 24.22.3 and disposable MongoDB Community 8.0.38. |
| Editable draft API | `npm run db:test` and `npm run auth:test` against disposable MongoDB with a Gemini fixture | Passed owner isolation, candidate hash and revision checks, exact replay, incomplete working draft saves, candidate immutability, and staleness after idea changes. |
| Desktop and mobile design and editing | Headless Chrome at 1440 and 390 pixels | Passed candidate application, narration and label autosave, schematic updates, conflict recovery, and layout checks on the restored Stitch theme. |

**Remaining work.** F11 adds storyboard revisions and approval. Live provider and Atlas checks are pending.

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
| 2026-11-30 | F05 | Added owner-scoped project CRUD and the project migration | [F05 verification](#f05-verification) |
| 2026-11-30 | F04 | Fixed sign-in during password recovery and refreshed the email quota after reset | [F04 verification](#f04-verification) |
| 2026-11-30 | F06 | Added the project library, filters, pagination, and project management dialogs | [F06 verification](#f06-verification) |
| 2026-11-30 | F07 | Added the idea editor, revision-checked autosave, conflict handling, and the draft migration | [F07 verification](#f07-verification) |
| 2026-11-30 | F08 | Added Gemini brainstorming, recoverable suggestion requests, and ElevenLabs voice preview | [F08 verification](#f08-verification) |
| 2026-12-01 | F09 | Added storyboard generation, validated immutable candidates, request recovery, and storyboard history | [F09 verification](#f09-verification) |
| 2026-12-01 | F10 | Added the editable storyboard and applied the Stitch design system across the live routes | [F10 verification](#f10-verification) |
