# videxplain ai project status

Last updated December 3, 2026 (Asia/Kolkata).

This file tracks implementation and verification in videxplain ai. The feature IDs follow the reference project. [Reference status](https://github.com/akshaymarch7/namaste-video-ai/blob/dfe1883214f5e293658d7bf599bc6824df17931c/PROJECT_STATUS.md)

## Current checkpoint

**The hosted F14–F16 acceptance passed.** The development preview produced a narrated MP4 and VTT, served them privately through R2, and produced a caption-only revision using the original narration. Rendering is off and the worker pool is at zero instances. F18 Instagram account connection is the next feature. [Deployment verification](#f22-verification)

## How this document is maintained

1. Select the next feature or lettered checkpoint, mark it In progress, and record its completion criteria.
2. Update its implementation record with the scope, relevant files, commands, outcomes, and remaining work.
3. Mark the feature Done when its checks pass, Partial when some scope remains, or Blocked when progress needs an external change.
4. Record completion for each lettered checkpoint. Keep the feature status, checkpoint table, and dated change log in sync with the implementation record.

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
| F11 | Storyboard revisions and approval | Done locally | Verified the revision worker, conversation, comparison and restore, immutable manual versions, and exact-version approval and recovery. [F11 verification](#f11-verification) |
| F12 | Private media storage and delivery | Done | Verified owner-scoped assets, immutable writes, revocable links, and hosted range delivery from R2. [F12 verification](#f12-verification) |
| F13 | Generation jobs and orchestration | Done | Verified local job controls, hosted Inngest sync, event delivery, and scheduled queue maintenance. [F13 verification](#f13-verification) |
| F14 | Video rendering | Done | An approved storyboard rendered on Cloud Run and published a verified 1080×1920 MP4 and captions to R2. [F14 verification](#f14-verification) |
| F15 | Video review and export | Done | Verified hosted private playback, MP4/VTT downloads, version selection, and exact approval. [F15 verification](#f15-verification) |
| F16 | Video and caption revisions | Done | Verified a hosted caption revision that reused the original narration, preserved the selected version and approval, and ran without a speech key. [F16 verification](#f16-verification) |
| F17 | Personal preferences | Done locally | Verified preference persistence, save recovery, and the voice snapshot for new projects. [F17 verification](#f17-verification) |
| F18 | Instagram account connection | Planned | Test the authorization callback, eligibility, reconnection, disconnection, and account isolation. |
| F19 | Immediate Instagram publishing | Planned | Verify the approved asset, destination, and caption, then confirm delivery or reconcile an uncertain result. |
| F20 | Instagram scheduling | Planned | Verify timezone and DST handling, dispatch windows, replacement, cancellation, and reconnection races. |
| F21 | Cinema homepage and responsive polish | Planned | Review the approved homepage, hero motion, real sample playback, accessibility, and mobile layouts. |
| F22 | Internal acceptance and deployment | Partial | Hosted readiness, playback, and project and media isolation passed. Complete broader two-account acceptance and recovery, generation benchmarks, and approved Meta test posts. [F22 verification](#f22-verification) |

## Lettered implementation checkpoints

The F00–F22 backlog tracks feature milestones. The lettered checkpoints below follow the detailed API and system designs and report progress in this checkout. [API design](API_DESIGN.md) · [System design](SYSTEM_DESIGN.md)

| Checkpoint | Scope | Status | Evidence or completion criteria |
| --- | --- | --- | --- |
| F08b | Brainstorming requests and voice preview | Done locally | Verify Gemini suggestions, receipt replay, provider error handling, and authenticated audio with fixtures. Live provider access is pending. [F08 verification](#f08-verification) |
| F09a | PlanV2 validation and storyboard planner | Done in the app | Verify scene structure, cue and source references, narration length, and bounded repair through generation. The reference also describes a standalone operator probe. [F09 verification](#f09-verification) |
| F09b | Candidate persistence and generation API | Done locally | Verify owner isolation, exact-key replay, expiry, and immutable candidate history. The current route runs within a bounded request. [F09 verification](#f09-verification) |
| F10b1 | Apply candidate and save the working draft | Done locally | Verify revision and hash checks, exact replay, incomplete text saves, and preservation of the original candidate. [F10 verification](#f10-verification) |
| F10b2 | Storyboard and narration editor | Done locally | Verify schematic previews, narration and label autosave, timing estimates, and conflict recovery. [F10 verification](#f10-verification) |
| F11a | Revision engine | Done locally | Verified scene-specific and global revisions, preservation of unrelated scenes, and server-computed differences. [F11a verification](#f11a-verification) |
| F11b1 | Durable revision requests and candidate history | Done locally | Verified source pinning, queued dispatch, duplicate request replay, expiry, and immutable candidate lineage. |
| F11b2 | Revision conversation, comparison, and restore | Done locally | Verified request history, side-by-side scene comparison, and explicit restore with draft revision checks. |
| F11b3 | Save edited working copies as immutable versions | Done locally | Verified exact revision and hash checks, immutable manual snapshots, and same-key replay. |
| F11c1 | Exact storyboard approval API | Done locally | Verified ownership and draft/content hash binding, exact version history, and idempotent approval. |
| F11c2 | Approval confirmation and recovery UI | Done locally | Verified explicit confirmation and recovery of a committed approval after losing the response and reloading. |
| F22a | Hosted web preview | Done | Public sign-in, private project guards, signed media authorization, and Chrome playback of an authorized R2 asset passed. [F22 verification](#f22-verification) |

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
| Configured Atlas database | `npm run db:setup`, `npm run auth:setup`, `npm run db:check`, and a local production preview | Passed. Migrations through `007-editable-storyboard` and Better Auth indexes were verified. The preview's `/api/health` and `/api/readiness` both returned HTTP 200. |

**Remaining work.** Confirm database readiness from the hosted app under F22. [Database integration tests](apps/web/tests/database.integration.test.ts)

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

**Remaining work.** Verify live Gemini access. Durable generation workers are planned with F13.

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

**Remaining work.** F11 adds storyboard revisions and approval. Live provider checks are pending.

## F11a implementation record

The server-side revision engine takes a validated source storyboard, the saved idea, and an instruction scoped to one scene or the whole storyboard. Scene-scoped requests preserve unrelated scenes and plan metadata. Global requests preserve the audience, voice, language, and scene ID sequence. The engine computes the changed scenes and metadata fields, estimates narration duration, and requires review for the result. [Revision engine](apps/web/src/storyboards/revision.ts) · [API design](API_DESIGN.md#f11a-implementation-checkpoint)

### F11a verification

| Check | Evidence | Result |
| --- | --- | --- |
| Revision engine | `node --conditions=react-server --test apps/web/tests/storyboard-revision.test.ts` | Five fixture tests passed for scene isolation, bounded repair, global differences, stale input, changed scene order or audience, and provider failure handling. |
| Build | `npm run check` and `npm run build` | Passed on Node.js 24.22.3. |
| Project and storyboard regression | `npm run db:test` and `npm run auth:test` on a disposable MongoDB replica set | Passed, including generation, candidate history and application, and working draft edits. |

**Remaining work.** Live Gemini verification is pending.

## F11 implementation record

Authenticated revision requests pin the source version and draft revision, then enqueue work for a separate worker. The revision conversation shows saved instructions and outcomes. Each revised or manual version links to its parent and exposes changed scenes for comparison. Explicit restore copies a version into the working draft and flags older content for review. [Version commands](apps/web/src/storyboards/versions.ts) · [Revision worker](apps/web/src/storyboards/revision-worker.ts) · [Review page](apps/web/app/storyboards/[id]/page.tsx)

Approval binds the owner, candidate identity and content hash, and the exact reviewed draft. The browser stores the approval request's key, IDs, revision, and hashes for recovery across reload. Historical approvals stay attached to their original versions. [Approval API](API_DESIGN.md#f11c1-implemented-checkpoint--exact-storyboard-approval-october-7-2026) · [Version controls](apps/web/components/storyboard-version-actions.tsx)

### F11 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Build and schema upgrade | `npm run check`, `npm run build`, repeat `npm run db:setup`, and `npm run db:check` on disposable MongoDB | Passed. Migrations 008–010 applied and replayed, and the migration 005 checksum remained valid. |
| API and worker | `npm run db:test` and `npm run auth:test` with a production build and separate Gemini fixture worker | Passed owner isolation, manual snapshots, queue replay and expiry, revision lineage, exact approval, and restore. |
| Browser workflow | Headless Chrome at 390 × 844 | Passed working-copy edits, saving a version, scene comparison, queued revision review, approval recovery after reload, and restore. |

**Remaining work.** Verify the storyboard worker with live Gemini before hosted use. [Worker setup](README.md#storyboard-versions)

## F12 implementation record

Migration `011-private-storage` adds the asset inventory, hashed media grants, and service nonce replay protection. A trusted producer reserves an immutable object key, conditionally uploads to private R2, then hashes a streamed readback before marking the asset ready. [Migration](apps/web/src/media/migration.ts) · [Storage service](apps/web/src/media/storage.ts)

The project media screen lists owner-scoped assets and issues ten-minute preview or download links. The Cloudflare Worker rechecks authorization before each GET or HEAD, then streams the private object with single-range support. Revocation invalidates existing links. [Project media](apps/web/components/media-library.tsx) · [Media API](API_DESIGN.md#f12-implemented-media-api-checkpoint--december-1-2026) · [Worker](apps/media-gateway/worker.ts)

### F12 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Production build and migration replay | `npm run check`, `npm run build`, two runs of `npm run db:setup`, and `npm run db:check` | Passed on Node.js 24.22.3 and disposable MongoDB Community 8.0.38. |
| Private asset lifecycle and R2 adapter | `npm run media:test` on a disposable replica set and storage fixtures | Three tests passed for integrity failure and recovery, immutable uploads, and range parsing. |
| Owner API and signed gateway | `npm run db:test` and `npm run auth:test` against the production build and disposable MongoDB | Passed isolation, project deletion guard, range and HEAD handling, missing objects, HMAC replay rejection, expiry, and revocation. |
| Project media screen | Headless Chrome at 390 and 1440 pixels with a local gateway and R2 fixture | Passed navigation, empty inventory, audio preview metadata, attachment download, and revocation of both issued links. |
| Configured Atlas database | `npm run db:setup`, `npm run db:check`, and local production preview | Migrations 009–011 applied. Runtime schema verification passed and `/api/readiness` returned HTTP 200. |
| Local Worker configuration | Wrangler 4.170.0 with the local R2 binding and configured app origin | Started on loopback. An invalid media URL returned HTTP 404 with the expected CORS origin. |

Playback of an authorized R2 asset through the deployed Worker passed under F15. [F15 verification](#f15-verification)

## F13 implementation record

An exact storyboard approval and matching saved draft are required to queue preparation. A MongoDB transaction freezes the input, reserves the project slot, and saves the job, request receipt, and outbox event. The review panel shows the latest job, recovers an unconfirmed request with its original key, and supports cancellation. [Job API](API_DESIGN.md#f13-implemented-job-control-checkpoint--december-1-2026) · [Review panel](apps/web/components/generation-panel.tsx)

The signed Inngest endpoint handles job-ID events and runs scheduled dispatch and reconciliation. A local worker uses the same services. Both validate the frozen input and release the project slot on completion, cancellation, or expiry. F14 owns speech synthesis and rendering. [Job schema](apps/web/src/jobs/migration.ts) · [Generation worker](apps/web/src/jobs/worker.ts)

### F13 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Build and dependency audit | `npm run check`, `npm run build`, and `npm audit --omit=dev` | Passed with Node.js 24.22.3. The production dependency audit reported zero vulnerabilities. |
| Database upgrade | Disposable schema setup and replay, migration 012 on `videxplain_dev`, runtime `npm run db:check`, and production preview | Passed. `/api/readiness` returned HTTP 200. |
| API and queue recovery | `npm run db:test`, `npm run media:test`, and `npm run auth:test` | Passed owner isolation, signature rejection, concurrent same-key replay, the shared project slot, outbox retry, duplicate delivery, expired-lease recovery, cancellation, and deadline expiry. |
| Local worker and browser workflow | Production build and headless Chrome at 390 and 1440 pixels with disposable MongoDB | Passed confirmation, same-key recovery after reload, queued cancellation, and preflight completion. |
| Inngest delivery | Inngest Dev Server 1.53.0, Next.js, disposable MongoDB, and headless Chrome | Passed registration, scheduled outbox dispatch, job-ID event execution, and preflight status in the browser. |
| Hosted Inngest delivery | Cloud Run preview and Inngest Cloud | Both functions registered. A preflight event for a synthetic job ID and an automatic queue maintenance run completed. |

## F14 implementation record

The Generation Timeline shows narration, rendering, and private file verification. A dedicated local worker freezes the voice and renderer configuration, journals each speech request, compiles source-aligned captions and motion cues, and renders a vertical H.264/AAC MP4. The worker publishes a video and its captions together only after verifying both private objects. [Render worker](apps/web/src/render/worker.ts) · [Narration timing](apps/web/src/render/timing.ts) · [Composition](apps/web/src/render/composition.tsx)

### F14 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Render execution and export | `npm run render:test` with synthetic MP3, real Remotion and Chrome, disposable MongoDB, and in-memory storage | Passed. The local fixture took 228 seconds and produced a 63.1-second, 3.1 MB vertical MP4 at 1080×1920 with VTT captions. |
| Speech and upload recovery | Injected an unconfirmed speech response and a caption upload failure | Passed. The job did not resend the unconfirmed speech request. Failed output left the previous ready asset pair and video intact. |
| Speech-credit confirmation | Reran the worker and review integration with the verified fixture MP4 | Passed. Unconfirmed first and repeat render requests were rejected before enqueue. |
| Atlas render and review schemas | Applied migrations 013–014 to `videxplain_dev` and verified with runtime credentials | `npm run db:check` passed with render schema checks enabled. A temporary production preview returned HTTP 200 for both `/api/health` and `/api/readiness`. |
| Provider configuration | R2 bucket head and object list requests, ElevenLabs Daniel voice metadata lookup, and installed Chrome path | Passed. |
| Hosted render | Tagged Cloud Run revision, one renderer instance, ElevenLabs, and R2 | The test produced a 61.7-second, 3,010,991-byte 1080×1920 MP4 with VTT captions. Observed render wait was 182 seconds after the worker update. The speech journal recorded three stages for 834 input characters. |

Broader hosted render benchmarks are tracked under F22. [Rendering setup](README.md#local-video-rendering-and-review)

## F15 implementation record

The Preview & Review screen streams the private MP4 and lets creators browse versions, save a selection, confirm exact-version approval, and prepare MP4 and VTT downloads. Each render creates an immutable version in the same transaction as the job completion. Approval and selection use recoverable commands and preserve earlier versions. [Review screen](apps/web/components/video-review.tsx) · [Review API](apps/web/src/videos/http.ts)

### F15 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Immutable versions and review commands | `npm run render:test` with disposable MongoDB | Passed owner isolation, hash checks, duplicate approval replay, pagination, selection revision checks, and retention of prior approvals. |
| Private preview and export | Chrome at 390 and 1440 pixels, the rendered fixture MP4, and the loopback media gateway | Passed native playback, saved selection, approval recovery after a lost response and reload, and MP4/VTT attachments. |
| Hosted private preview and export | Chrome and the deployed Cloudflare Worker with a live R2 asset | Passed browser playback, byte-range delivery, MP4/VTT attachment downloads, and denial for a second invited account. |
| Regression and build | `npm run check`, `npm run build`, `npm run db:test`, `npm run media:test`, `npm run auth:test`, and `npm audit --omit=dev` | Passed. The production dependency audit reported zero vulnerabilities. |

## F16 implementation record

Preview & Review includes a caption editor and **Render again**. Caption drafts survive a reload in the same tab. Confirmation queues an immutable new version with its own approval. The storyboard link handles changes to spoken words or visuals. [Caption editor](apps/web/components/caption-editor.tsx) · [Revision API](apps/web/src/videos/http.ts)

The worker reconstructs captions from verified saved narration and preserves cue timing. It stops when an expected narration object is missing or damaged. The renderer measures captions in the bundled font and fits up to two lines. The existing migration 014 schema supports revision lineage and the same generation timeline. [Saved narration verification](apps/web/src/render/saved-speech.ts) · [Caption layout](apps/web/src/render/caption-layout.ts)

### F16 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Render and revision integration | `npm run render:test` with disposable MongoDB, synthetic audio, and fixture storage | Passed legacy input compatibility, Unicode spans, display-only edits, invalid spans, same-key replay, narration reuse, missing-object handling, and preservation of selection and approval. |
| Caption layout | Real Remotion render at 1080×1920 with synthetic audio | Passed measured caption fitting. The layout unit check also rejected oversized text. |
| Caption editor and API | Chrome at 390 and 1440 pixels with the production app, disposable MongoDB, and fixture object reads | Passed caption GET and PATCH, same-tab draft recovery, same-key recovery after a lost response, job completion, version lineage, and responsive layout. |
| Production build and regression | `npm run check`, `npm run build`, `npm run db:test`, `npm run media:test`, and `npm run auth:test` | Passed on Node.js 24.22.3. |
| Hosted caption revision | Cloud Run renderer with the ElevenLabs credential removed | Completed 208 seconds after queueing. It produced a new MP4 and changed VTT. All three saved narration object keys, fingerprints, sizes, and checksums matched the first render. The original stayed selected and approved. |

## F17 implementation record

Settings lets an admitted creator save a personal timezone and a default voice for future projects. The timezone is available to the later scheduling workflow. Project creation copies the saved voice into the new draft. Existing drafts keep their saved voices. The page includes the Daniel test voice preview and signed-in account details. [Settings page](apps/web/app/settings/page.tsx) · [Preferences API](apps/web/app/api/preferences/route.ts)

Saves use an owner-scoped revision check. Settings keeps the exact unconfirmed save in the tab and asks the creator to compare when a saved revision changes. The existing foundation schema and unique owner index support the feature. [Preferences repository](apps/web/src/preferences/repository.ts) · [Save and recovery](apps/web/components/preferences-form.tsx)

### F17 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Production build | `npm run check` and `npm run build` | Passed on Node.js 24.22.3. |
| Preferences and project creation | `npm run db:test` and `npm run auth:test` against disposable MongoDB | Passed virtual defaults, owner isolation, timezone validation, concurrent first saves, stale saves, sign-in persistence, and new project voice snapshots. |
| Configured Atlas permissions | Read-only verification of the foundation schema and the runtime account’s preferences privileges | Passed. The runtime account has find, insert, and update permission. |
| Settings browser workflow | Chrome at 390 and 1440 pixels with the production app and fixture voice playback | Passed dashboard navigation, preview, save, reload recovery, concurrent-edit comparison, sign-out warning, and sign-in persistence. |

## F22 implementation record

The Cloud Run preview uses a pinned Node.js container, a dedicated build account, and a separate runtime account with access to its MongoDB and Better Auth secrets. The first preview targets `videxplain_dev` with rendering disabled. [Deployment setup](README.md#google-cloud-run-preview)

### F22 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Upload package | `gcloud meta list-files-for-upload` | Includes workspace manifests and the Worker source imported by tests. Excludes local environment files, Wrangler credentials, and generated output. |
| Clean package build | `npm ci` and `npm run build` in a temporary copy of the upload package | Passed. The pruned production build served `/api/health` on the injected `PORT`. |
| Cloud Run and Atlas | `videxplain-web` in `asia-south1` using Secret Manager | Public health, Atlas readiness, and sign-in returned HTTP 200. The dashboard redirected to sign-in, the signed-out projects API returned HTTP 401, and unsigned media authorization returned HTTP 404. |
| Public sign-in origin | Public Cloud Run URL and the Cloudflare Worker's browser origin | An empty same-origin submission reached form validation. A foreign-origin submission returned HTTP 403, and the Worker returned HTTP 204 for the approved origin. |
| Cloudflare media gateway | `videxplain-media` with a private R2 binding and a signing secret shared with Cloud Run | Worker HTTPS and CORS passed. The deployed Worker submitted a signed callback for an unknown grant. It returned HTTP 404 and recorded a replay nonce in Atlas. |
| Redirect handling | Local Cloudflare Workerd with a stub authorization endpoint | An HTTP 307 from the app returned HTTP 503 from the Worker. No request reached the redirect target. |
| Hosted provider configuration | Versioned Secret Manager references for Gemini, ElevenLabs, and the R2 key pair | Cloud Run loaded the references and passed readiness. Gemini model metadata and the ElevenLabs voice lookup passed. A synthetic R2 object was uploaded and removed. The legacy public URL could not retrieve it. |
| Hosted renderer configuration | Cloud Run worker pool `videxplain-render` | The digest-pinned Chromium image completed both acceptance jobs on one instance. The worker returned to zero instances and render mode off with its original secret reference restored. |
| Hosted test isolation and cleanup | Temporary Cloud Run revision tag and two invited acceptance accounts | The second account could neither open the test project nor obtain a playback grant. The temporary tag was removed, both accounts were disabled, and the public preview stayed available with rendering off. |
| Hosted Inngest configuration | Cloud Run `/api/inngest` and Inngest Cloud | Versioned event and signing keys are loaded from Secret Manager. Sync registered both functions in the supplied Inngest environment. Unsigned introspection returned HTTP 401, and both function runs completed. |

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
| 2026-12-01 | F08–F11 | Added lettered implementation checkpoints and identified F11a as the next build step | [Lettered checkpoints](#lettered-implementation-checkpoints) |
| 2026-12-01 | F02–F10 | Applied the remaining migrations to the configured Atlas database and verified runtime readiness | [F02 verification](#f02-verification) |
| 2026-12-01 | F11a | Added scene-scoped and global storyboard revision planning with server-computed differences | [F11a verification](#f11a-verification) |
| 2026-12-01 | F11b1–c2 | Added durable revisions, version history and comparison, restore, snapshots, and exact-version approval with recovery | [F11 verification](#f11-verification) |
| 2026-12-01 | F12 | Added private asset storage, the project media inventory, expiring grants, and signed Worker delivery | [F12 verification](#f12-verification) |
| 2026-12-01 | F11–F12 | Applied Atlas migrations 009–011 after the migration account received `collMod` on `storyboards` | [F12 verification](#f12-verification) |
| 2026-12-01 | F13 | Added durable generation jobs, the review panel, and Inngest dispatch. Applied migration 012 to the development database | [F13 verification](#f13-verification) |
| 2026-12-02 | F14 | Added local rendering, speech request journaling, verified MP4 and VTT promotion, and the Generation Timeline | [F14 verification](#f14-verification) |
| 2026-12-02 | F15 | Added immutable video versions, Preview & Review, exact approvals, selection, and private export | [F15 verification](#f15-verification) |
| 2026-12-02 | F16 | Added caption editing, render-again commands, and immutable revisions that reuse verified narration | [F16 verification](#f16-verification) |
| 2026-12-02 | F17 | Added personal settings, revision-checked saves, and reload recovery using the existing preferences schema | [F17 verification](#f17-verification) |
| 2026-12-02 | F12–F16 | Configured the loopback media gateway, applied Atlas migrations 013–014, and verified R2 reads and Daniel voice metadata | [F14 verification](#f14-verification) |
| 2026-12-02 | F22a | Built and deployed the first private Cloud Run web revision with rendering disabled | [F22 verification](#f22-verification) |
| 2026-12-02 | F22a | Enabled public invocation for the Cloud Run preview and verified the invite-only project guards | [F22 verification](#f22-verification) |
| 2026-12-02 | F22a | Fixed Cloudflare Worker redirect compatibility and verified the hosted signed media callback | [F22 verification](#f22-verification) |
| 2026-12-02 | F13–F14, F22a | Configured hosted provider secrets and deployed the Chromium render worker pool at zero instances | [F22 verification](#f22-verification) |
| 2026-12-02 | F13 | Synced hosted Inngest and verified event-driven preflight and scheduled queue maintenance | [F13 verification](#f13-verification) |
| 2026-12-03 | F12, F14–F16, F22a | Verified one hosted narrated render, private Chrome playback and downloads, and a caption-only revision with reused narration. Restored the render-off deployment. | [F22 verification](#f22-verification) |
