# videxplain ai project status

Last updated December 10, 2026 (Asia/Kolkata).

This file tracks implementation and verification in videxplain ai. The feature IDs follow the reference project. [Reference status](https://github.com/akshaymarch7/namaste-video-ai/blob/dfe1883214f5e293658d7bf599bc6824df17931c/PROJECT_STATUS.md)

## Current checkpoint

**F22 development acceptance is in progress.** The Studio UI refresh and OpenAI fallback are live on the canonical Cloud Run service. Gemini remains the primary planning provider. The first scheduled Reel for `@videxplains` published on December 9 at 12:02 p.m. IST. The full PRD export and playback review remains open. [F22 verification](#f22-verification)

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
| F18 | Instagram account connection | Live connect verified | Unified Login connected `@videxplains` and saved its encrypted grant. The hosted reconnect and disconnect routes passed with a disposable grant. A second live Meta consent cycle remains open. [F18 verification](#f18-verification) |
| F19 | Immediate Instagram publishing | Live test passed | Published the approved discount Reel through the hosted private media gateway and verified the result with Meta. The minute scheduler has passed a signed live tick. [F19 verification](#f19-verification) |
| F20 | Instagram scheduling | Live delivery verified | The OIDC scheduler published the approved book-count Reel to `@videxplains` at 12:02 p.m. IST. [F20 verification](#f20-verification) |
| F21 | Cinema homepage and responsive polish | Live | Built the responsive Stitch landing page with hero motion and sample playback. Deployed the shared controls, project cards, forms, and workflow navigation. [F21 verification](#f21-verification) |
| F22 | Internal acceptance and deployment | Partial | Staged browser sign-in, private playback, project isolation, worker recovery, and render benchmarks passed. Remaining work includes topic-only browser acceptance, the PRD quality evaluation, and approved Meta test posts. [F22 verification](#f22-verification) |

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
| F18a | Instagram storage and configuration | Done | Migration 015 applied to development Atlas. Runtime schema verification passed. [F18 verification](#f18-verification) |
| F18b | Connect and reconnect | Done locally | Verified provider results, session-bound state, replay prevention, token encryption, and destination changes with fixtures. [F18 verification](#f18-verification) |
| F18c | Settings and disconnect | Done locally | Added the Settings screen and verified owner isolation, connection conflicts, and disconnect recovery with fixtures. [F18 verification](#f18-verification) |
| F18d | Hosted Instagram acceptance | Partial | Live authorization for `@videxplains` and hosted reconnect, cancellation, and disconnect with a disposable grant passed. Complete a second live consent cycle with a separate eligible account. [F18 verification](#f18-verification) |
| F19a | Review and confirm | Done locally | Added Post now to Video Review with the exact version, connected account, caption, and saved request recovery. [F19 verification](#f19-verification) |
| F19b | Private delivery to Meta | Done locally | Added migration 018, temporary ingest grants, and a background publisher with a dedicated scheduler endpoint. [F19 verification](#f19-verification) |
| F19c | Progress and recovery | Done locally | Added publish status, attempt isolation, cancellation, safe retry, and read-only reconciliation after an uncertain submission. [F19 verification](#f19-verification) |
| F19d | Hosted publishing acceptance | Live test passed | The exact approved video and caption published to `@videxplains`, and Meta confirmed the Reel and permalink. [Live Reel verification](#f22d-live-instagram-preflight) |
| F20a | Choose and confirm a time | Done locally | Added exact-version approval, saved timezone defaults, daylight-saving validation, and tab recovery. [F20 verification](#f20-verification) |
| F20b | Dispatch when due | Done locally | Migration 019 preserves F19 rows. The existing publisher claims at the due time and stops pre-submission work after the delivery window. [F20 verification](#f20-verification) |
| F20c | Manage scheduled posts | Done locally | Added rescheduling, cancellation, immutable approval history, and the Scheduled library filter with the next Reel. [F20 verification](#f20-verification) |
| F20d | Hosted scheduling acceptance | Complete | Readiness and signed Scheduler ticks passed. The first scheduled intent reached `published` and saved the Meta permalink. [F20 verification](#f20-verification) |
| F21a | Homepage layout | Done locally | Matched the Stitch landing hierarchy and added working sample, workflow, and sign-in links. [F21 verification](#f21-verification) |
| F21b | Playable explainer | Done locally | Added the supplied API explainer, a still from the video, and 24 selectable English captions. [F21 verification](#f21-verification) |
| F21c | Motion and accessibility | Done locally | Added a brief request animation with reduced-motion support and keyboard-accessible playback controls. [F21 verification](#f21-verification) |
| F21d | Cross-device acceptance | Done locally | Passed the production build, the Studio regression suite, and Chrome checks at 1440, 390, and 320 pixels. [F21 verification](#f21-verification) |
| F22a | Current development release | Live | Applied migrations 020–021 and verified the canonical Cloud Run UI release, health, readiness, and the Secret Manager binding for the fallback. [F22 verification](#f22-verification) |
| F22b | Two-account creator acceptance | Partial | Hosted sign-in, owner isolation, command replay, exact approvals, worker recovery, and tagged private playback passed. A storyboard planned from a saved narration reached private review and export on the acceptance revision. [F22 verification](#f22-verification) |
| F22b1 | Topic-only storyboard planning | Complete | The hosted bicycle-brake request fell back to GPT-6 Luna. Chrome verified the saved candidate, same-key replay, exact approval, reopening, and denial for a second account. [Planner verification](#f22b-topic-only-storyboard-planning) |
| F22b2 | Tagged private browser playback | Complete | The dedicated Cloudflare Worker played a private MP4 and served a checksum-matched download in Chrome. A second account was denied a playback grant. [Preview media verification](#f22b-preview-media-gateway) |
| F22c | Hosted generation benchmarks | Partial | Recorded five hosted benchmark timings and audited eight exports. Ran live storyboard checks on 20 topics. The full set still needs narration, export, and playback review. [Quality evaluation](#f22c-quality-evaluation) |
| F22d | Live Instagram acceptance | Immediate and scheduled delivery verified | The approved discount Reel published immediately, and the three-month book-count Reel published on schedule to `@videxplains`. [Live Reel verification](#f22d-live-instagram-preflight) |

## F01 implementation record

The Next.js workspace in `apps/web` includes the landing page, a shared site shell, bundled fonts, error and not-found pages, and process liveness at `/api/health`. Root folders are available for the video pipeline, provider adapters, and Remotion components. [Reference scaffold](https://github.com/akshaymarch7/namaste-video-ai/tree/dfe1883214f5e293658d7bf599bc6824df17931c) · [Web workspace](apps/web/package.json) · [Liveness route](apps/web/app/api/health/route.ts)

`.nvmrc` pins Node.js 24.22.3. The manifest and lockfile support that release and newer 24.x versions. [Runtime pin](.nvmrc) · [Node.js security release](https://nodejs.org/en/blog/release/v24.22.3)

### F01 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Clean local build | `npm ci`, `npm run check`, `npm run build` on Node.js 24.22.3 and npm 11.19.1 | Passed |
| Production HTTP smoke | Landing, sign-in, liveness, custom 404, and bundled fonts | Passed |
| Web workspace boundary | HTTP requests for root design and pipeline files returned 404 | Passed |

The full homepage and responsive polish are recorded under F21. [F21 verification](#f21-verification)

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

## F18 implementation record

The Settings connection opens direct Instagram Login for Professional accounts. Migration 015 stores owner-scoped connections, hashed one-use session-bound state, and disconnect receipts. The callback checks the required grants and encrypts the long-lived token. Settings shows when authorization is nearing expiry or needs reconnection. F19 pauses work before submission when a connection changes and retains the original encrypted credentials to check already submitted attempts. [Instagram API](API_DESIGN.md#9-instagram-connection) · [Setup](README.md#instagram-account-connection)

### F18 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Build and storage | `npm run check`, `npm run build`, migration 015 and runtime schema verification | Passed. Migration replay also passed on disposable MongoDB. |
| Provider and connection fixtures | `apps/web/tests/instagram.integration.test.ts` | Passed scope checks, state expiry and replay, session and owner isolation, destination changes, credential encryption, and disconnect recovery. |
| Production HTTP fixture | Built Next.js preview, two synthetic studio accounts, disposable MongoDB, and mocked Meta responses | Passed Settings, sign-in guards, connect, callback replay and session mismatch, cancellation, and disconnect recovery. |
| Hosted acceptance smoke | Cloud Run, Secret Manager, and an invited test Studio account | Passed readiness, Settings, authorization URL, exact callback, cancellation, and signed-out guards. Live Meta authorization succeeded for `@videxplains`. [Live connection](#f22d-live-instagram-preflight) |
| Hosted reconnect and disconnect | Canonical Studio with a disposable account and synthetic Unified Login grant | Reconnect opened the correct Meta dialog. Cancellation preserved the existing grant, and disconnect removed its encrypted credential. The disposable account was disabled. |

## F19 implementation record

Post now lives on the current Video Review page. The app fixes the exact approved output, private media asset, account, and caption before it creates an intent. A background worker validates that snapshot, creates the Meta container, checks its state, and records a submission before calling Meta to publish. A time limit holds stale immediate requests for manual retry. The UI shows the final Reel link when Meta returns it. [Publishing routes](apps/web/src/publishing/http.ts) · [Video Review](apps/web/components/instagram-publishing.tsx) · [Rollout setup](README.md#immediate-instagram-publishing)

### F19 verification

| Check | Evidence | Result |
| --- | --- | --- |
| MongoDB and Meta fixtures | [Publishing integration test](apps/web/tests/publishing.integration.test.ts) | Passed approval and owner checks, command replay, ingest expiry, concurrent dispatch, one final submit, revoked access, account changes, and read-only reconciliation after disconnect. |
| Production build and HTTP smoke | `npm run check`, `npm run build`, disposable MongoDB, and a mocked Meta API | Passed signed-in Video Review, origin protection, idempotent replay, scheduler authentication, and the published Reel link. |
| Hosted acceptance | Development Cloud Run, private R2 gateway, and `@videxplains` | Migration 018 is applied. Meta verified the first approved host-delivered Reel. [Live Reel](#f22d-live-instagram-preflight) |

## F20 implementation record

Video Review stores the confirmed local time, IANA timezone, UTC offset, and calculated UTC instant. The Scheduled library filter opens the exact video and publication. The same publisher handles immediate and scheduled delivery. A future retry retains its approved time, and an expired attempt requires a new confirmation. [Scheduling API](API_DESIGN.md#f20-implemented-scheduling-and-replacement-contract) · [Migration](DB_DESIGN.md#f20-implemented-migration-019-scheduling)

### F20 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Timezone, MongoDB, and delivery fixtures | [Publishing integration test](apps/web/tests/publishing.integration.test.ts) | Passed calendar validation, daylight-saving gaps and repeats, fractional offsets, minimum lead time, migration replay with legacy F19 data, owner isolation, no early claims, exact-key replacement, one final submit, expiry, cancellation, and reconnect recovery. |
| Production build and HTTP smoke | `npm run check`, `npm run build`, disposable MongoDB, and a mocked Meta API | Passed authenticated scheduling, rescheduling, replay, the Scheduled library filter, linked publication history, no early delivery, and cancellation. |
| Hosted acceptance | Development Cloud Run, private R2 gateway, and `@videxplains` | Migrations 018–019 are applied and immediate delivery passed. [Live Reel](#f22d-live-instagram-preflight) |
| Scheduler identity and deployment | Dedicated Cloud Scheduler service account and zero-traffic Cloud Run preview | OIDC unit tests rejected a wrong audience, subject, and expired token. The preview returned HTTP 200 for readiness and HTTP 404 for an unsigned tick. |
| Live scheduler | Cloud Scheduler `videxplain-instagram-publisher` and Cloud Run revision `videxplain-web-scheduler-oidc-db08` | The preview and canonical tick returned HTTP 200 with the dedicated OIDC identity. The minute job is enabled on the canonical endpoint. |
| First live schedule | Approved 79-second book-count video for `@videxplains` | The approved noon IST schedule reached `published` at 12:02:13 p.m. IST on December 9. The publication receipt saved the Meta permalink. [Published Reel](https://www.instagram.com/reel/Dgt8FYqu9HJ/) |

## F21 implementation record

The Stitch landing layout uses the existing cream, teal, and deep ink palette. The hero illustrates an API request with one brief animation. The sample player opens the supplied 64-second `How APIs Work` MP4 on demand and offers a selectable English caption track. The public sample is bundled with the web app, and the player uses the video’s poster before playback. [Landing page](apps/web/app/page.tsx) · [Player](apps/web/app/landing-sample.tsx) · [Screen review index](design/SCREEN_REVIEW_INDEX.md)

### F21 verification

| Check | Evidence | Result |
| --- | --- | --- |
| Production package | `npm run check` and `npm run build` in a clean copy | Passed lint, type checking, and the production build. The sample MP4 retains the source H.264 and AAC streams. |
| Homepage playback | Production Chrome at 1440, 390, and 320 pixels | Passed layout, keyboard focus, reduced motion, on-demand loading, desktop and inline mobile playback, seeking, and media error recovery. Verified 24 English caption cues and HTTP partial media reads. |
| Studio regression | `npm run auth:test` on disposable MongoDB | Passed invite-only sign-in, project and storyboard routes, and private Studio access. |
| Shared controls and workspace refresh | Production Chrome with an isolated MongoDB replica set | Passed keyboard focus, 44-pixel controls, project creation and filters, project dialogs, autosave, storyboard generation and editing, and navigation to Video Review and Settings. [Shared styles](apps/web/app/globals.css) |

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

### December 4 development acceptance

| Check | Result |
| --- | --- |
| Development Atlas | Applied migrations 018 and 019 to `videxplain_dev`. The runtime account verified both schemas and indexes. |
| Upload and staged deployment | Verified the source manifest included the F21 sample MP4, poster, and captions and excluded local environment files. Cloud Run revision `videxplain-web-f22-04185333` deployed at the F22 tag with zero default traffic, rendering off, and publishing off. [Tagged development preview](https://f22-preview---videxplain-web-id4iaa3nmq-el.a.run.app) |
| Local two-account and provider regressions | The Studio suite passed with longer test-runner timeouts in the disposable checkout. Nine Instagram, scheduling, and media tests passed with provider fixtures. |
| Local render and recovery | All three renderer tests passed with synthetic narration. The verified fixture produced a 63.1-second MP4 of 3,109,973 bytes in 355 seconds. Hosted performance is tracked separately. |

### December 7 development acceptance

| Check | Result |
| --- | --- |
| Tagged web preview | Homepage, sample MP4 byte ranges, captions, liveness, Atlas readiness, and signed-out guards passed. The publishing tick returned HTTP 404. [Tagged development preview](https://f22-preview---videxplain-web-id4iaa3nmq-el.a.run.app) |
| Tagged browser sign-in | Revision `videxplain-web-f22-auth-07133105` accepts its own browser origin. Both invited accounts signed in and loaded their dashboards. A foreign origin received HTTP 403. Rendering and publishing were disabled on the preview. |
| Initial private playback check | The existing Cloudflare Worker accepted the canonical origin and returned HTTP 404 for the preview origin. The later dedicated Worker passed tagged browser playback. [Preview media verification](#f22b-preview-media-gateway) |
| Two-account creator checks | Both invited accounts signed in and recovered saved work after signing in again. Replaying project creation returned the same project ID. Project lists, drafts, asset lists, and video lists respected owner scope. |
| Live storyboard provider | The configured Gemini 3.8 Flash request timed out. On the temporary Gemini 3.5 Flash-Lite revision, two topic-only attempts returned `STORYBOARD_INVALID`. The thermostat attempt reported `CUE_NOT_FOUND` and `NARRATION_WORD_COUNT` after repair. A thermostat draft with a complete narration and cue guidance in its notes produced a valid storyboard. Replaying the planning command returned the same storyboard, and the exact version was approved. |
| Hosted rendering and export | A validated bicycle brake storyboard passed exact-version approval, generation replay, job recovery after signing in again, and private review. The owner could retrieve MP4 byte ranges and download VTT captions. A second account was denied access to both the job and its media grant. The 71.7-second video reached review in 208 seconds from queue submission. |
| Hosted queued-job recovery | A fresh session recovered a queued RAM and storage render. The other account received HTTP 404 when it tried to cancel. The owner cancelled it, replayed the cancellation without another change, and submitted a replacement that reached review in 196 seconds. |
| Hosted worker interruption | A worker exited after saving the narration for a live-planned thermostat storyboard. After the lease expired, another worker resumed the same job from the saved speech with synthesis disabled for that execution. Attempt two reached review in 393 seconds from generation submission, including the interruption and lease wait. The 70.5-second MP4 and VTT matched the approved output hash. |
| Acceptance cleanup | Disabled every disposable acceptance account and removed the temporary render tag and one-shot job. The staged preview serves zero default traffic. The deployment template uses the canonical origin with rendering and publishing disabled. |

#### Hosted render benchmark

The five runs measured time from generation submission to review using manually validated storyboards, hosted ElevenLabs narration, and one-shot Cloud Run workers. The concurrent jobs overlapped in the rendering stage. The final three runs downloaded both complete files and reproduced the approved output hash from the MP4 and VTT bytes.

| Storyboard | Load | Time to review | Video length |
| --- | --- | ---: | ---: |
| Bicycle brakes | Sequential | 208 s | 71.7 s |
| RAM and storage | Sequential | 196 s | 71.4 s |
| Binary search | Sequential | 192 s | 66.4 s |
| Butterfly life cycle | Concurrent | 196 s | 72.5 s |
| Thermostat feedback | Concurrent | 202 s | 74.2 s |

The median was 196 seconds and the nearest-rank sample p95 was 208 seconds. The highest recorded worker memory peak was 1.74 GiB. These timings cover approved storyboard to review. The live 20-topic quality evaluation remains open. [PRD acceptance plan](PRD.md#13-quality-evaluation-and-acceptance-plan)

### F22b topic-only storyboard planning

The initial planner now asks for a complete narration from a topic without notes, with a per-scene spoken word budget and cues copied verbatim from the final narration. A repair for short or long narration receives the measured spoken word counts. The first provider call has up to 40 seconds and the single repair has up to 30 seconds within the existing receipt deadline. PlanV2 validation and manual approval still apply. [Planner](apps/web/src/storyboards/planner.ts)

Local fixtures passed generation without notes and repair of a candidate with both short narration and an unmatched cue. The configured Gemini 3.8 Flash request timed out, and Gemini 3.5 Flash-Lite returned HTTP 503 responses. Gemini 3.6 Flash with minimal thinking produced valid four-scene plans for bicycle brakes, RAM versus storage, and thermostat feedback after the planner's bounded repair. The accepted plans contained 163, 182, and 161 narrated words. For initial planning with this model, the app now selects the verified thinking setting. [Planner fixtures](apps/web/tests/storyboard-revision.test.ts)

The first browser pass approved bicycle brakes and thermostat feedback. The RAM example exposed an unmatched pronunciation phrase. The revised prompt asks the model to copy exact pronunciation phrases from the final narration and correct them after narration edits. The regression fixture verifies the repair receives both cue and pronunciation diagnostics. [Planner](apps/web/src/storyboards/planner.ts) · [Planner fixtures](apps/web/tests/storyboard-revision.test.ts)

The zero-traffic revision `videxplain-web-f22-plan-07190521` uses Gemini 3.6 Flash and `storyboard-v3`. Chrome verified request replay, exact approval, reopening, and cross-account denial for thermostat feedback in 7 seconds of planning and RAM versus storage in 44 seconds. During the final round, two planning requests returned `PROVIDER_OUTCOME_UNKNOWN`, and the fresh bicycle-brake check returned `PROVIDER_LIMIT`. The seven targeted planner tests, lint, type checking, and the production build passed. [Tagged development preview](https://f22-preview---videxplain-web-id4iaa3nmq-el.a.run.app)

A separate bicycle-brake retest from the browser used a new topic-only draft and replayed the failed request receipt without a second provider call. Gemini returned `PROVIDER_LIMIT` again in one second. F22b1 remains open on the staged prompt.

Gemini 3.1 Flash-Lite and Gemini 3.5 Flash-Lite both returned HTTP 503 on a bounded bicycle-brake probe with the staged prompt. Both probes stopped before storyboard validation. The tagged preview uses the existing Gemini 3.6 Flash configuration.

On December 8, Chrome again returned `PROVIDER_LIMIT` for a fresh bicycle-brake draft. A minimal request with the development Gemini configuration returned HTTP 429 and identified `GenerateRequestsPerDayPerProjectPerModel-FreeTier` with a daily limit of 20 requests for Gemini 3.6 Flash. The next daily quota reset was due at 1:30 p.m. IST on December 8. Budget subsequent live quality batches by provider calls, including any repair calls. [Gemini rate limits](https://aistudio.google.com/docs/rate-limits)

With a simulated Gemini 503, the server sent the bicycle rim brake topic to live GPT-6 Luna. With low reasoning effort, the model returned a validated four-scene plan containing 223 spoken words on the first attempt. Live calls also returned four idea suggestions after a simulated 429 and changed only the selected story scene title after a simulated 503. Ten targeted tests passed, covering provider order, rate limits, timeouts, credential isolation, and repair. An isolated MongoDB replica set passed migration 020, migration replay, legacy candidate reads, and persistence of OpenAI provider metadata. [Fallback setup](README.md#idea-studio)

On December 10, deployed the updated Studio image from commit `fbd3ab9`. The canonical app and both preview URLs received the compatible web image before the shared Atlas database was migrated. Migrations 020–021 passed verification using the runtime account. Cloud Run revision `videxplain-web-openai-db09` binds OpenAI through a pinned Secret Manager version and serves 100% of canonical traffic. Readiness passed and unsigned scheduler ticks returned HTTP 404. [Cloud Build](https://console.cloud.google.com/cloud-build/builds;region=asia-south1/9ddd89ef-2d87-42c5-af0d-8128f8bae816?project=361226363653)

Chrome signed in with two disposable accounts on the canonical app. A topic-only bicycle-brake request configured for Gemini 3.8 Flash saved a GPT-6 Luna storyboard in 19 seconds with 194 spoken words. Same-key replay returned the original receipt. The owner approved the exact version and reopened it, and a second account was denied access. All 11 targeted planner tests passed. Cloud Logging recorded an authenticated Scheduler request returning HTTP 200 on the deployed revision. [Live Studio](https://videxplain-web-361226363653.asia-south1.run.app)

A fresh two-account hosted retest passed sign-in, origin enforcement, draft reload, and account isolation. Generation for the bicycle-brake topic returned `PROVIDER_UNAVAILABLE` before a candidate was saved.

The direct bicycle-brake probe timed out on Gemini 3.6 Flash and Gemini 3.1 Flash-Lite. Gemini 3.5 Flash-Lite returned HTTP 503. Additional PRD probes returned HTTP 503 for the water cycle and timed out for renewable versus nonrenewable energy. The full live 20-topic evaluation remains open.

### F22b preview media gateway

The tagged preview uses a dedicated Cloudflare Worker and a separate versioned signing credential for its authenticated callbacks. The Worker accepted the tag's browser origin and returned HTTP 404 for the canonical and foreign origins. In Chrome, the owner played a private 63.7-second 1080-pixel-wide MP4 from the development bucket and retrieved the entire attachment with a matching SHA-256 checksum. The second invited account received HTTP 404 when requesting a playback grant. [Tagged development preview](https://f22-preview---videxplain-web-id4iaa3nmq-el.a.run.app)

The canonical deployment template uses its original gateway and signing reference. The dedicated Worker and the Gemini 3.6 Flash setting are bound to the preview revision at zero default traffic. Preview health, readiness, and sign-in returned HTTP 200. The publishing tick returned HTTP 404.

### F22c quality evaluation

The live planning stage covered 20 topics on December 9. On the first run, 18 produced valid storyboards. Gemini produced five and the OpenAI fallback produced 13. The remaining two plans failed on narration length or a motion cue. The acceleration topic passed a live Gemini retest. The renewable-energy topic failed Gemini validation again and passed with live GPT-6 Luna after a simulated Gemini outage.

All 20 topics produced valid plans across the first run and retests. The 19 remaining exports require about 21,068 characters of speech. On December 10, ElevenLabs reported 1,537 included characters remaining. Full export and playback review remain open. Review each result for factual accuracy, narration clarity, visual readability, caption synchronization, and MP4 profile and duration. Capture idea-to-storyboard and approved-storyboard-to-review times separately. [PRD acceptance plan](PRD.md#13-quality-evaluation-and-acceptance-plan)

The bicycle-brake plan used 943 speech characters and rendered locally with four scenes. The 69.77-second private MP4 passed the 1080 × 1920 H.264 and AAC checks. Its VTT contained 32 ordered, nonoverlapping cues within the video duration.

| Coverage | Topics |
| --- | --- |
| Processes | Water cycle, photosynthesis, bicycle brakes |
| Comparisons | Renewable versus nonrenewable energy, RAM versus storage, fixed versus variable expenses |
| Sequences | Butterfly life cycle, India's Constitution adoption timeline, seed germination |
| Abstract ideas | Binary search, coin-toss probability, thermostat feedback |
| Charts and numbers | A three-month bar chart using 12, 18, and 15 units, a percentage discount, mean versus median |
| Difficult text | ISRO and Chandrayaan-3, Savitribai Phule, converting 1,250,000 bytes to decimal megabytes, acceleration in m/s², solving x + 4 = 9 |

Also exercise a broad request, contradictory instructions, a request that depends on missing source data, and input that exceeds the editor's length limit. Record the response and confirm the creator can recover or revise the draft.

#### Existing export review

Reviewed six previously rendered exports across five topics. The set covers bicycle brakes, RAM versus storage, binary search, butterfly life cycle, and two thermostat versions. Each private MP4 and VTT matched its stored checksum. All six MP4s used 1080×1920 H.264 video at 30 fps with AAC audio, and their durations ranged from 66.4 to 74.2 seconds. All 215 VTT cues were within the video duration, had no temporal overlap, and together matched the approved narration text. The audio scan found no intervals of at least 1.5 seconds below −40 dB.

Reviewed each narration transcript and three sampled frames per export. The sample frames kept captions clear of titles and diagram labels. The benchmark fixtures exercised basic labels and flows. The full 20-topic run, continuous playback review, and spoken pronunciation and intelligibility checks remain open.

#### Numeric storyboard fixtures

Approved two reviewed storyboards through the existing version approval command and ran them concurrently with the hosted renderer. Replaying generation returned the same job for each fixture. These timings start at generation submission with the storyboard already approved.

| Fixture | Checked result | Export length | Time to review |
| --- | --- | ---: | ---: |
| Three-month book counts | Counts of 12, 18, and 15 books, an average of 15, and a range of 6 | 79.0 s | 223 s |
| Percentage discount | A 25% discount on ₹1,200 saves ₹300 and leaves ₹900 to pay | 87.2 s | 244 s |

Both private MP4 and VTT pairs matched their stored checksums. Both MP4s used 1080×1920 H.264 at 30 fps with AAC audio. All 76 caption cues were within the corresponding video duration, had no temporal overlap, and reproduced the approved narration text, including written numbers and percentages. Three sampled frames per video showed readable numerical labels and rupee symbols with space between the captions and comparison cards. Both audio tracks passed the 1.5-second silence check at −40 dB. Full playback and listening review, the bar-chart visualization case, and the live topic-to-storyboard evaluation remain open.

#### Caption timing and exported audio

On December 8, verified the checksums of eight existing MP4 and VTT pairs and reconstructed all 291 caption cues from the saved speech alignments. The reconstructed VTT files matched the exports byte for byte. Compared two audio segments per scene from each saved narration clip with the decoded MP4 audio. All 48 best waveform matches landed at the expected position at the 8 kHz comparison resolution. Continuous visual review and listening for pronunciation and intelligibility remain open.

### F22d live Instagram preflight

On December 8, the canonical hosted app issued the Instagram authorization URL with its matching callback and both requested permissions. Instagram returned an HTTP 302 handoff. A different signed-in studio account could not claim the test state, and the initiating account recovered a cancelled attempt. The preview shares the canonical app's Instagram app identifier, token encryption key reference, and development database. Use the canonical host for account consent because its configured callback matches its origin. [Instagram settings](https://videxplain-web-361226363653.asia-south1.run.app/settings/instagram)

Verified migrations 015, 018, and 019 and passed six local tests with mocked Meta responses, including scheduling boundaries and uncertain-delivery recovery. The development database had no saved connection for `@videxplains` and no publish intents. Prepared checksum-pinned private video candidates for the percentage-discount and three-month book-count Reels. Account consent and approval of the exact clips, captions, and timing remain open.

Provisioned the dedicated scheduler signing credential in Google Secret Manager at version 1 and granted the web runtime access to that secret. Publishing is disabled and scheduler execution remains pending.

Meta displayed `Invalid platform app` after sign-in on the direct Instagram Login flow. The Meta app now has Unified Login configuration `1660768952182374` and the canonical `/api/instagram/callback` URL is registered. The implementation uses the Meta authorization dialog, checks the system-user grant, and saves the selected account and encrypted credential. The production build and eight local integration tests passed. Instagram authorization and Reel delivery through the hosted Unified Login flow remain unverified. [Instagram configuration](README.md#instagram-account-connection)

On December 8, Cloud Run revision `videxplain-web-ig-unified-db08a` was staged under the `instagram-unified` tag using the published `dev` source and the Unified Login changes. Health and readiness returned HTTP 200. A signed-out Instagram callback returned HTTP 303 with `session_required`. A disposable signed-in studio account received the Meta Unified Login URL with configuration `1660768952182374` and the registered canonical callback. Simulated cancellation returned to Instagram Settings, and the test account was disabled. [Cloud Build](https://console.cloud.google.com/cloud-build/builds;region=asia-south1/4935a253-6d54-4fbd-ae7e-1bdaba8defa3?project=361226363653)

After approval, the same revision received 100% of canonical traffic. The live health and readiness endpoints returned HTTP 200. A fresh disposable studio account verified the Unified Login handoff, exact configuration and callback, and cancellation on the canonical URL. The test account was disabled after verification. Publishing is disabled, and Meta consent for `@videxplains` is pending.

After the live traffic switch, the user reached Meta Unified Login and reported `App not active`. Verify the login account's Meta app role and business portfolio access, or accept the Instagram Tester invitation for `@videxplains`. If an app administrator sees the same message, check the Meta App Dashboard and Alerts Inbox for a restriction or required action. [Meta app modes](https://developers.facebook.com/documentation/development/build-and-test/app-modes) · [Unified Login testing](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started)

The user obtained a Meta access token and then completed consent from the live **Connect Instagram** button. A read-only database check confirmed a saved Unified Login connection for `@videxplains` with a current encrypted grant and zero publish intents for the account. Live Reel delivery awaits separate approval of the exact clip, caption, target account, and timing.

The first Reel preflight confirmed that Meta recognizes the saved `@videxplains` account and reports 0 of 100 publishing slots used. The live publishing and video-review schemas passed verification, and there are zero queued publish intents. Both private QA exports match their saved checksums. The connected Studio has one project, `sample`, with no storyboard or video. Live rendering and publishing are disabled, and the render worker pool is at zero instances. Use an approved video produced in the connected Studio for the live acceptance test.

Created **Find the price after a discount** as a separate private project in the connected Studio because `sample` already contains an Uber topic. Saved the validated three-scene storyboard as the project's working copy and verified the exact approval recorded in Studio. Preflight measured 1,133 narration characters, verified the render and review schemas, and confirmed sufficient included ElevenLabs credits. [Review the storyboard](https://videxplain-web-361226363653.asia-south1.run.app/storyboards/stb_629a46c10d358fb03267f3dc91d59076)

After speech-credit confirmation, the first render stopped when the second narration object could not be verified in R2. The recovery render used checksum-verified narration for the identical storyboard and voice from the earlier QA render, with zero additional ElevenLabs requests. The Studio saved a private 87.23-second video and both the MP4 and VTT passed checksum verification. [Review the private video](https://videxplain-web-361226363653.asia-south1.run.app/projects/prj_8364e1caca469137a83bdb3ce2db9beb/video?version=vid_bd1a155ca4907ec2b0782f3ac8a87e6c)

Verified the Studio approval for the exact private discount video, rechecked both media objects, and verified the publishing and scheduling schemas. The queue is empty. The proposed first live Reel is the approved discount video, posted immediately to `@videxplains` after separate approval of the caption and a temporary publishing rollout.

On December 8 at 4:14 p.m. IST, the approved **Find the price after a discount** video published to `@videxplains` through the temporary Cloud Run publishing revision. The worker processed only the approved intent. Meta confirmed the destination account, exact caption, `REELS` media type, and permalink. Live traffic returned to the previous revision, readiness passed, and the deployment template again has publishing disabled. [Live discount Reel](https://www.instagram.com/reel/Dgr0QrThNLN/)

Approved the three-scene **Compare three months of data** storyboard in the connected Studio and rendered its private 79-second MP4 and captions from verified matching narration. Both private objects passed checksum checks. The Studio saved exact visual review approval, and the user approved the caption and December 9 noon IST schedule for `@videxplains`. [Scheduled Reel](https://videxplain-web-361226363653.asia-south1.run.app/projects/prj_106178cde12c0a47c6d199f3f4105560/video?version=vid_dffb1d9e02bee33d32416eeb2333010d&publication=pub_d5a5ca9039fd1f3d7c71e6883dd62b36)

Prepared hosted rendering on the existing Cloud Run render pool with provider references unchanged and zero instances. Activating a continuous worker awaits approval of its running cost. The canonical web revision now serves authenticated publishing ticks with rendering disabled.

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
| 2026-12-03 | F18a–c | Implemented direct Instagram connection, applied migration 015, and verified mocked provider and connection behavior | [F18 verification](#f18-verification) |
| 2026-12-03 | F18d | Deployed Instagram Settings and verified the hosted OAuth start and cancellation paths | [F18 verification](#f18-verification) |
| 2026-12-03 | F19a–c | Added immediate Reel publication, private ingest, and delivery recovery in Video Review | [F19 verification](#f19-verification) |
| 2026-12-03 | F20a–c | Added scheduled Reel approval, due-time delivery, rescheduling, and the Scheduled library view | [F20 verification](#f20-verification) |
| 2026-12-04 | F21a–d | Added and verified the responsive cinema homepage, on-demand sample video, and accessible hero motion | [F21 verification](#f21-verification) |
| 2026-12-07 | F22a–c | Verified tagged browser sign-in, hosted render recovery, and five sequential and concurrent fixture timings | [F22 verification](#f22-verification) |
| 2026-12-07 | F22b1–b2 | Verified private playback through the dedicated preview gateway and staged the revised topic-only planner | [F22 verification](#f22-verification) |
| 2026-12-07 | F22b1, F22c | Rechecked the blocked storyboard topic, documented the tagged deployment, and audited six existing exports | [Quality evaluation](#f22c-quality-evaluation) |
| 2026-12-07 | F22b1, F22c | Probed two alternative planner models and verified two numeric fixture exports | [Quality evaluation](#f22c-quality-evaluation) |
| 2026-12-08 | F22b1, F22c | Confirmed the daily Gemini request limit and checked caption timing against eight existing exports | [Quality evaluation](#f22c-quality-evaluation) |
| 2026-12-08 | F08, F09, F11, F22b1 | Added optional OpenAI fallback for idea suggestions, storyboard generation, and AI revisions. Verified a live OpenAI storyboard call through the fallback. | [Planner verification](#f22b-topic-only-storyboard-planning) |
| 2026-12-08 | F22d | Verified the hosted Instagram handoff and prepared two private Reel candidates for approval | [Instagram preflight](#f22d-live-instagram-preflight) |
| 2026-12-08 | F18d, F20d | Verified hosted Instagram connection controls with a disposable grant, staged the dedicated OIDC scheduler, and prepared the first scheduled video | [Instagram preflight](#f22d-live-instagram-preflight) |
| 2026-12-08 | F20d | Activated and verified the live minute scheduler and queued the first approved scheduled Reel | [F20 verification](#f20-verification) |
| 2026-12-09 | F20d | Verified automatic delivery of the first approved scheduled Reel | [Published Reel](https://www.instagram.com/reel/Dgt8FYqu9HJ/) |
| 2026-12-09 | F21 | Updated shared buttons, forms, project cards, and responsive workspace navigation | [F21 verification](#f21-verification) |
| 2026-12-09 | F22c | Ran live storyboard planning on 20 PRD topics and retested two validation failures | [Quality evaluation](#f22c-quality-evaluation) |
| 2026-12-10 | F21, F22a, F22b1 | Deployed the Studio UI, applied migrations 020–021, and verified live OpenAI fallback and exact approval in Chrome | [Planner verification](#f22b-topic-only-storyboard-planning) |
