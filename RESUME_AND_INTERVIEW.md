# VidExplain AI résumé and interview guide

[Résumé](#résumé) · [Tech stack](#tech-stack) · [Architecture](#architecture-and-complete-workflow) · [Configuration](#required-configuration) · [Testing and evidence](#testing-evidence-and-demo) · [Interview Q&A](#interview-questions-and-answers)

## Résumé

**One-liner:** Built an AI video studio that turns a topic into an editable storyboard, a narrated vertical video, and a publishable Instagram Reel.

**Résumé bullet:** Built a Next.js and TypeScript creator studio with autosaved storyboard editing, versioned approvals, asynchronous Remotion rendering, private Cloudflare R2 media, and Instagram publishing.

**Workflow:** Idea → generate or open storyboard → edit and autosave → review a saved version → approve → prepare or render → review and approve video → publish or schedule.

**30-second introduction:** “VidExplain AI is a creator studio for short educational videos. A creator can start with a topic, review and edit an AI-generated storyboard, and approve the exact version they want rendered. The video pipeline generates narration, aligns captions and visuals, and stores a private video for review. An approved video can be published immediately or scheduled as an Instagram Reel. My focus was making the workflow recoverable when saves, provider calls, or background jobs fail.”

**Alternative résumé bullets**

Choose the bullets that match your contribution and the role. Use measured results only where you can explain the sample and measurement boundary.

- **Full stack:** Built a Next.js and TypeScript application that converts topics into editable storyboards and narrated vertical videos, with invite-only access, autosave, version history, and creator approvals.
- **Backend:** Implemented owner-scoped MongoDB workflows with revision checks, idempotent commands, job deadlines, and recovery for interrupted requests.
- **AI integration:** Integrated Gemini planning with an OpenAI fallback and validated generated storyboards against scene, narration, source, and motion-cue requirements.
- **Media pipeline:** Built a worker-driven narration and Remotion pipeline that produces private 1080 × 1920 MP4 and WebVTT outputs, with video review and caption revisions.
- **Operations:** Configured Cloud Run, Cloudflare R2, and Instagram integrations, and verified private playback, approval, and publishing through scoped acceptance checks.

## Tech stack

| Layer | Technology and role |
| --- | --- |
| Web app | Next.js App Router, React, TypeScript, Node.js, and CSS for the UI and API routes. Zod validates request and storyboard data. |
| Data and access | MongoDB Atlas stores accounts, projects, drafts, versions, approvals, and jobs. Better Auth handles invite-only email and password sign-in, sessions, and operator-assisted recovery. |
| AI and narration | Gemini for brainstorming and storyboard generation, OpenAI as a configured fallback, and ElevenLabs for timed narration. |
| Video and jobs | Remotion with Chromium for video rendering. Inngest handles hosted preflight dispatch and queue maintenance. Separate workers handle background operations, including rendering. |
| Media | Cloudflare R2 stores private audio, video, and captions. A Cloudflare Worker serves authorized media links. |
| Deployment and publishing | Docker, Google Cloud Run, and Google Secret Manager support hosted deployment. Meta’s Instagram API connects professional accounts and publishes or schedules Reels. |

**Additional libraries and tooling:** npm workspaces, Biome, the Node.js test runner, the MongoDB Node driver, the S3-compatible AWS SDK client for R2, JOSE, and Mediabunny. See the [workspace dependencies](apps/web/package.json) and [root scripts](package.json) for pinned versions.

## Architecture and complete workflow

```mermaid
flowchart LR
    Creator[Creator in browser] --> Web[Next.js Studio]
    Web --> Auth[Better Auth]
    Web --> DB[(MongoDB)]
    Web --> Planner[Gemini or OpenAI planning]
    Web --> Dispatch[Inngest preflight dispatch]
    Dispatch --> DB
    Render[Render worker] --> DB
    Render --> Speech[ElevenLabs]
    Render --> Engine[Remotion and Chromium]
    Engine --> Store[(Private Cloudflare R2)]
    Web --> Gateway[Cloudflare media gateway]
    Gateway --> Store
    Creator --> Gateway
    Scheduler[Cloud Scheduler] --> Web
    Web --> Instagram[Meta Instagram API]
    Instagram --> Gateway
```

The Studio manages user-facing state and admissions. MongoDB holds the shared project and job records used by web instances and workers. Rendering produces artifacts in private storage. The gateway serves authorized playback, downloads, and temporary publishing ingress. Inngest supports hosted preflight dispatch and maintenance. Cloud Scheduler can invoke the publishing tick separately. [System design](SYSTEM_DESIGN.md) · [Pipeline design](PIPELINE_TECHNICAL_DESIGN.md)

| Stage | What happens | What the creator can do next |
| --- | --- | --- |
| Account and library | The signed-in user sees owned projects. The app rechecks active internal access on private requests. | Create a project, open a draft, or review a project’s current video and schedule. |
| Idea and preferences | The draft records topic, audience, notes, and voice. Brainstorming uses the saved context. Adopting a suggestion updates the draft. A default voice applies to future projects, and timezone supports scheduling. | Continue editing, preview the voice, generate a storyboard, or open an existing one. |
| Storyboard generation | The planner requests structured content and checks the result before saving a candidate. The app can recover a request by its original command key. A candidate already available for the current saved idea blocks another initial generation. | Review the candidate or apply it to make a working copy. |
| Working storyboard | The editor autosaves narration, scene titles, and on-screen text. Each save checks the expected revision. The user can revisit the saved source or request a scoped revision. | Review the source, keep editing, or choose **Save and review** for changed content. |
| Saved storyboard review | A saved storyboard stays separate from the editable draft. The review can show the previous version, changed scenes, and source changes. Approval records the exact version. | Approve, return to the editor, or restore an earlier version for review against the current idea. |
| Preparation and rendering | Preflight checks the approved input. With rendering enabled, the worker compiles timed narration, renders the video, and verifies private output files. Job state records queueing, checking, speech, rendering, and upload. | Check progress, recover a pending request, or open the finished video. |
| Video review | The creator can preview, compare, select, approve, and download an exact version. Caption revisions create a new version and can use the existing verified narration. | Approve the final output, revisit the storyboard, or publish. |
| Media | The project media view lists private assets tied to the project. Playback and downloads use an authorized gateway link. | Preview or download the available files. |
| Instagram | The creator connects a professional account and confirms the destination, approved video, caption, and optional schedule. The scheduler advances delivery independently of the browser. | Open the published Reel, reconnect the account when required, or inspect the publication status. |

### Repository map

| Location | What to show during an interview |
| --- | --- |
| [`apps/web/app`](apps/web/app) | App Router pages, project routes, server-side access checks, and API route handlers. |
| [`apps/web/components`](apps/web/components) | Idea Studio, the storyboard editor, project navigation, generation progress, video review, and publishing controls. |
| [`apps/web/src/projects`](apps/web/src/projects) | Project persistence, draft validation, autosave revisions, provider configuration, and planning limits. |
| [`apps/web/src/storyboards`](apps/web/src/storyboards) | Plan contracts, provider prompts and repair, storyboard records, scoped revision, snapshots, comparison, and approval. |
| [`apps/web/src/jobs`](apps/web/src/jobs) | Generation contracts, queue admission, job state, deadlines, and worker coordination. |
| [`apps/web/src/render`](apps/web/src/render) | Speech, timing, captions, animation cues, Remotion composition, and verified output. |
| [`apps/web/src/videos`](apps/web/src/videos) | Video versions, selection, approval, caption revisions, and regeneration. |
| [`apps/web/src/instagram`](apps/web/src/instagram) and [`apps/web/src/publishing`](apps/web/src/publishing) | OAuth, encrypted connection records, publication confirmation, scheduled delivery, and reconciliation. |
| [`apps/media-gateway`](apps/media-gateway) | Cloudflare Worker, private R2 binding, playback authorization, and testable delivery boundary. |
| [`apps/web/tests`](apps/web/tests) and [`design`](design) | Provider fixtures, integration coverage, and the Stitch design reference. |

## Data model and consistency

| Record | Purpose |
| --- | --- |
| Better Auth `user`, `account`, `session`, `verification` | Authentication identity, credentials, sessions, and one-use recovery. |
| `internalAccess`, `preferences` | Approved workspace access and creator preferences. Email lookup is separate from the stable user ID used for project ownership. |
| `projects`, `drafts` | Owner-scoped project metadata and the current editable idea and storyboard. Draft revisions detect conflicting writes. |
| `storyboards`, `storyboardRequests` | Saved storyboard content and receipts for planning attempts. |
| `storyboardVersionDetails`, `storyboardRevisions`, `storyboardSnapshots`, `storyboardApprovals` | Parent lineage, scoped revisions, saved working-copy versions, and exact storyboard approval. |
| `generationJobs`, `generationCommands`, `generationOutbox` | Job state, idempotent commands, and durable dispatch records. |
| `renderScheduler`, `speechStages`, `renderOutputs` | Rendering coordination, speech checkpoints, and output accounting. |
| `videos`, `videoApprovals`, `videoCommands` | Video versions, exact approval, and replay-safe review commands. |
| `publishIntents`, `publishCommands`, `publishMediaGrants`, `publishRevisions` | Confirmed publication requests, command recovery, short-lived provider access, and schedule or caption revisions. |
| `schemaMigrations`, `rateLimitBuckets` | Applied migration verification and expiring login-rate counters. |

**Explain these separately in an interview:**

- **Owner ID** identifies whose project, draft, video, or media record the caller may access. It stays stable when a login email changes.
- **Revision** identifies the editable state the caller saw. If a tab saves against an old revision, the app can preserve the local edits and ask the creator how to resolve the conflict.
- **Content hash** ties review, rendering, or approval to exact saved inputs or outputs. Job admission can check the approved storyboard and the expected draft and content hashes.
- **Idempotency key** identifies one intended operation. A retry can replay or recover that operation. A new key carrying the same action still goes through business rules such as the existing-storyboard check.
- **Job claim and deadline** track whether a worker owns an attempt and when that attempt should stop. These serve a different purpose from a user-facing idempotency key.

The application uses server-side schema validation, MongoDB collection validators, indexes, and transactions for related writes. Owner-scoped queries and cursor pagination support project and version history. Due-time and lease indexes support worker-facing queries. The migration operator can change collection definitions, while the runtime checks readiness and uses the installed schema. [Database design](DB_DESIGN.md)

## API walkthrough

Substitute the owned project, storyboard, job, or video ID for the placeholders. The API design also records proposed and historical interfaces, so use the route handlers for the current paths and methods.

| Operation | Representative API |
| --- | --- |
| Sign in or read session | `POST /api/session/sign-in`, `GET /api/session` |
| Create and manage projects | `GET` and `POST /api/projects`, `GET`, `PATCH`, and `DELETE /api/projects/{id}` |
| Save editable state | `GET` and `PATCH /api/projects/{id}/draft` |
| Brainstorm or plan | `POST /api/projects/{id}/idea-suggestions`, `POST /api/projects/{id}/storyboards` |
| Recover a planning attempt | `GET /api/projects/{id}/storyboard-requests/latest` |
| Read a version and apply or restore it | `GET /api/storyboards/{id}`, `POST /api/projects/{id}/draft/apply`, `POST /api/projects/{id}/draft/restore` |
| Request a revision or save a hand-edited version | `POST /api/projects/{id}/revisions`, `POST /api/projects/{id}/storyboard-snapshots` |
| Approve and queue | `POST /api/projects/{id}/storyboard-approvals`, `POST /api/projects/{id}/generations` |
| Track or cancel a job | `GET /api/jobs/{id}`, `POST /api/jobs/{id}/cancel` |
| List and review video versions | `GET /api/projects/{id}/videos`, `GET /api/videos/{id}`, `POST /api/videos/{id}/select`, `POST /api/videos/{id}/approve` |
| Revise captions or render again | `GET` and `PATCH /api/videos/{id}/captions`, `POST /api/videos/{id}/regenerate` |
| Access media | `GET /api/projects/{id}/assets`, `POST /api/assets/{id}/access` |
| Connect Instagram | `POST /api/instagram/connect`, `GET /api/instagram/callback`, `GET /api/instagram/connection` |
| Request publication and view status | `POST /api/publish-intents`, `GET /api/projects/{id}/publish-intents`, `GET /api/publish-intents/{id}`, `POST /api/publish-intents/{id}/cancel`, `POST /api/publish-intents/{id}/retry` |
| Service checks | `GET /api/health`, `GET /api/readiness` |

When describing a write, explain the session check, ownership check, payload validation, concurrency or replay check, and resulting state. For example, a valid session alone cannot approve another user’s storyboard. A valid storyboard alone cannot start rendering without an exact approval and matching expected inputs. [API contract](API_DESIGN.md) · [Implemented routes](apps/web/app/api)

## AI, rendering, and publication details

### Structured planning to timed video

1. **Build planning context.** Use the saved topic, audience, notes, and applicable source references. Initial generation and a scoped revision have different inputs. A revision includes its source version and, when supplied, the target scene and instruction.
2. **Validate the plan.** The plan includes its learning objective and ordered scenes. Each scene contains narration, visual data checked against the component schema, and optional events and source references. Validate the narration budget, source excerpts, and whether timed cue phrases occur in the spoken text.
3. **Recover provider failures.** The configured fallback can cover supported primary-provider failures. An invalid plan can receive a bounded repair attempt with concrete diagnostics. A saved working idea remains available when planning fails. Provider routing and validation are separate concerns.
4. **Prepare approved inputs.** The worker checks the selected storyboard and approval against the expected revision and hashes. Preparation can complete in an environment without rendering capacity.
5. **Synthesize and align.** ElevenLabs produces speech and timing for the approved narration. The render code uses actual speech timing to align captions and animation cues. Captions and cues are checked against the video duration.
6. **Render and verify.** Remotion renders the portrait composition with Chromium. The pipeline produces a **1080 × 1920 MP4** and **WebVTT captions**, then records output metadata and verifies stored objects before making the result available for review.
7. **Revise economically.** Caption-only revisions can use already verified narration. Changes to spoken words or visuals go through storyboard revision and review. Speech dispatch checkpoints help distinguish a safe recovery from a provider call that might incur another charge.

The preflight result, selected playable MP4, and approved publishable video are separate states. A preparation check does not produce a video. A successful render gives the creator an output to review. Publication requires approval of that exact output. [Rendering guide](README.md#local-video-rendering-and-review) · [Render implementation](apps/web/src/render)

### Private delivery, immediate publishing, and scheduling

- **Playback:** The app checks owned project and asset records before issuing a limited media link. The Worker serves the requested private R2 object. A hosted browser requires a reachable gateway origin.
- **Connection:** The creator authorizes an eligible professional account. The configured login mode determines which app credentials and permissions are used. The callback validates the login attempt, and the connection credential is encrypted before storage.
- **Publication:** The creator confirms the approved video, saved Instagram account, and caption. The app stores a publish intent. A short-lived ingress link lets Meta fetch the relevant file without making the R2 bucket public.
- **Schedule:** The creator confirms local time and timezone. A scheduler tick claims due intents so the browser can close. The creator can revise an eligible schedule before the worker claims it. Missed delivery windows require a new confirmation.
- **Retry:** A recoverable login problem can pause delivery until the linked account reconnects. If the result of an external submission is uncertain, the app checks the remote state before trying another publish. This prevents a webhook timeout or lost response from becoming a second Reel.

[Instagram setup and scheduler commands](README.md#instagram-account-connection) · [Publishing behavior](API_DESIGN.md#103-publication-safety-semantics)

## Required configuration

Configure each capability as needed. Start with the [environment template](apps/web/.env.example), the [setup guide](README.md), and the [media gateway example](apps/media-gateway/wrangler.example.toml).

| Capability | Setup |
| --- | --- |
| Local app | Use the repository’s Node.js and npm versions. Run `npm ci` and `npm run dev`. The default is `http://localhost:3002`. |
| Database | Use MongoDB with transaction support. Set `MONGODB_URI` and `MONGODB_DATABASE` in `apps/web/.env.local`. Set `MONGODB_MIGRATION_URI` separately for setup. Run `npm run db:setup` and `npm run db:check`. |
| Sign-in | Set `BETTER_AUTH_URL` to the app’s exact origin and set `BETTER_AUTH_SECRET`. Run `npm run auth:setup` and provision an approved account with `npm run auth:provision`. |
| Idea and storyboard generation | Set `GEMINI_API_KEY`. Optionally set `GEMINI_BRAINSTORM_MODEL` and `GEMINI_STORYBOARD_MODEL`. Configure the OpenAI fallback with `OPENAI_API_KEY` and optionally `OPENAI_FALLBACK_MODEL`. |
| Narration and rendering | Set `ELEVENLABS_API_KEY` and, if overriding the preset, `ELEVENLABS_DANIEL_VOICE_ID`. Install Chromium or Chrome and set `RENDER_BROWSER_EXECUTABLE`. Enable `VIDEO_RENDER_MODE=local`, apply the applicable migrations, and run `npm run render:worker`. With rendering off, `npm run generation:worker` can process preparation checks. |
| Private media | Set `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`. Point `MEDIA_GATEWAY_URL` to the gateway. Configure its `MEDIA_BUCKET` binding and `MEDIA_APP_ORIGIN`, and set the same `MEDIA_SERVICE_SECRET` on both services. Wrangler supports local R2 emulation. |
| Hosted job dispatch | Use `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` from the same environment. Set `INNGEST_SERVE_ORIGIN` and sync the app’s `/api/inngest` endpoint. Start the worker required by the enabled mode. |
| Instagram | Use a Meta app with the required permissions and an eligible Instagram professional account. Set `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `INSTAGRAM_LOGIN_CONFIG_ID` where applicable, `INSTAGRAM_REDIRECT_URI`, and `INSTAGRAM_TOKEN_KEY`. The registered callback must match the configured URI. Enable `INSTAGRAM_PUBLISH_ENABLED=1`. |
| Hosted publishing and scheduling | Set `INSTAGRAM_PUBLISH_STUDIO_ORIGIN` if the current deployment delegates publishing to a hosted studio. Configure `INSTAGRAM_PUBLISH_SCHEDULER_SUBJECT` and `INSTAGRAM_PUBLISH_SCHEDULER_SECRET` for scheduled publishing. Verify the app’s health and readiness on the hosted origin. |

Local runtime settings live in `apps/web/.env.local`. Hosted credentials are supplied through Secret Manager. The app checks media ownership before granting access, and provider credentials are used by the server or worker.

### Local setup order

1. Install the repository’s Node.js 24.x runtime and npm 11, then run `npm ci` from the root.
2. Copy [`apps/web/.env.example`](apps/web/.env.example) to `apps/web/.env.local`. Set the MongoDB runtime connection, database name, auth secret, and exact local origin. Supply the migration connection in the operator shell or `apps/web/.env.migrations.local`.
3. Apply the schema with `npm run db:setup`, verify it with `npm run db:check`, then run `npm run auth:setup`.
4. Provision an authorized test account with `npm run auth:provision -- creator@example.com "Creator Name" demo-operator`. The prompt accepts the password privately. Start the app with `npm run dev` and sign in at `http://localhost:3002`.
5. Enable planning, media, rendering, or publishing for the capabilities needed in the demonstration. Start the relevant worker or gateway before testing a dependent UI action. Use the matching environment for the app and workers.

### Service-specific configuration details

| Service | Additional details |
| --- | --- |
| Better Auth | Use a generated `BETTER_AUTH_SECRET` of at least 32 characters. The exact `BETTER_AUTH_URL` includes the scheme and port. Use HTTPS for hosted URLs and loopback HTTP for local development. The operator recovery link is single-use and expires after 15 minutes. |
| MongoDB | Use a replica set or supported sharded deployment. The migration role installs validators and indexes and records progress. The runtime role needs the application collections plus the metadata required by schema verification. Run setup again when enabling a feature with additional schema requirements. |
| Planning providers | Model names in the environment template are configurable. Use the current provider configuration in a demo. `OPENAI_API_KEY` enables the configured fallback path and affects which migrations setup applies. |
| Local R2 emulation | Run Wrangler with [the gateway configuration example](apps/media-gateway/wrangler.example.toml), set `MEDIA_APP_ORIGIN` to the app’s exact origin, and put `MEDIA_SERVICE_SECRET` in `apps/media-gateway/.dev.vars` and the web app environment. The conventional local gateway URL is `http://127.0.0.1:8787`. The emulator and hosted R2 have separate objects. |
| Hosted R2 | Deploy the Cloudflare Worker with a private `MEDIA_BUCKET` binding. Use the same media secret on the Worker and app. Verify readiness and an actual authorized MP4 playback and VTT download. |
| Inngest | For local dispatch, use `INNGEST_LOCAL_URL` where applicable. For hosted sync, use the exact app origin and `INNGEST_SERVE_PATH=/api/inngest`. Check that dispatch and scheduled queue maintenance are registered in the intended environment. |
| Cloud Run | Build the web image with [`Dockerfile`](Dockerfile) and the separate render image with [`Dockerfile.render`](Dockerfile.render). Use runtime service identities and Secret Manager references. Enable rendering on both app and worker and provide worker capacity when testing full output. |
| Meta direct Instagram Login | Use the Instagram product’s credentials and leave `INSTAGRAM_LOGIN_CONFIG_ID` empty. The implemented direct flow requests `instagram_business_basic` and `instagram_business_content_publish`. |
| Meta Unified Login | Use the Meta app’s credentials and a compatible `INSTAGRAM_LOGIN_CONFIG_ID`. The configured business portfolio and professional account must be available to the consenting user. Include the applicable Reel publishing permission. |
| Instagram callback and encrypted token | Register the publishing Studio HTTPS URL with `/api/instagram/callback` and match `INSTAGRAM_REDIRECT_URI`, including any required trailing slash. Set `INSTAGRAM_TOKEN_KEY` to a dedicated 32-byte key represented as 64 hex characters. `INSTAGRAM_TOKEN_KEY_ID` and `INSTAGRAM_API_VERSION` are optional overrides. |
| Delegated publishing | The submitting and publishing Studio instances must share the intended MongoDB database, Meta app configuration, and compatible token encryption settings. The publishing Studio’s gateway must read the approved video. The publisher’s scheduler processes the shared queue. |
| Cloud Scheduler | Use the scheduler service account’s numeric unique ID in `INSTAGRAM_PUBLISH_SCHEDULER_SUBJECT`. The job sends `POST /api/internal/publish-tick` with OIDC and the full tick URL as audience. The app also supports `INSTAGRAM_PUBLISH_SCHEDULER_SECRET` for an existing bearer-authenticated scheduler. |

### Troubleshooting

| Symptom | Investigation |
| --- | --- |
| The app opens but sign-in is unavailable | Check readiness as well as process health. Verify the canonical origin, MongoDB connectivity, auth indexes, active account admission, and deployment environment. Compare the actual running deployment to the local branch before investigating frontend differences. |
| Planning is unavailable or fails validation | Verify the configured provider key and model, then distinguish quota, authorization, transport, and schema failures. Look for a validation issue such as narration length or a missing motion cue. Check whether the configured fallback applies to that failure. |
| The same project still says Generate storyboard | Check the current idea revision, working copy, and saved planning receipt. A current candidate should open for review. An earlier storyboard remains in history when the idea changes. Recover an interrupted request with the same command key. |
| Generation expired before it started | Verify the queued record, intended preflight or render mode, worker capacity, dispatch registration, and the app and worker database. Then check the claim time against the deadline. |
| Preparation completes and there is no video | Check whether the deployment has rendering enabled and a worker running. Preparation validates approved inputs and can finish with a renderer-unavailable status. |
| Rendering fails after narration | Inspect the recorded stage and whether the saved narration object passes its checksum check. A verified compatible speech artifact can support recovery without issuing another paid speech request. |
| Video playback fails at `127.0.0.1:8787` | For local playback, start the Wrangler gateway and verify the object exists in its bound bucket. For a hosted browser, set a reachable gateway URL. Check the gateway origin, private bucket binding, and matching service secret. |
| Meta returns an invalid platform app or app is inactive | Check the login mode, matching app credentials, configuration ID, registered callback, and the user’s access to the Meta app and business portfolio. Test consent separately from posting an approved Reel. |
| Publish is unavailable on one deployment | Compare the feature flag, publishing Studio origin, user account, shared database, connection state, and available media. Check the instance the user is actually opening. |
| A Reel may have posted, but the response was lost | Check the stored publication state and reconcile with the provider before issuing another post. |

## Testing, evidence, and demo

### Test layers

| Layer | Coverage and commands |
| --- | --- |
| Static | `npm run check` runs Biome and TypeScript checks. `npm run build` verifies the Next.js production artifact. |
| Planner unit tests | `node --conditions=react-server --test --test-isolation=none apps/web/tests/storyboard-revision.test.ts` exercises plan generation, validation, scoped revisions, and provider fallback with fixtures. |
| Database and workspace integration | `npm run db:test` and `npm run auth:test` use a disposable MongoDB test deployment. The workflow coverage includes account admission, isolation across accounts, drafts, replay, approvals, jobs, and prevention of duplicate storyboard generation. |
| Media and render integration | `npm run media:test` and `npm run render:test` exercise access, private delivery, output checks, and rendering with test data. Check the README for fixtures such as `MONGODB_TEST_URI` and `RENDER_TEST_MP3`. |
| Instagram integration | `node --conditions=react-server --test apps/web/tests/instagram.integration.test.ts` and the corresponding `publishing.integration.test.ts` cover connection and publishing with provider fixtures. |
| Browser verification | Check owned project navigation at desktop and mobile widths, save and reopen a revision, approve the exact version, and exercise private playback and downloads. Include a different account’s access attempt when testing isolation. |
| Hosted acceptance | Check health and readiness, then exercise authenticated planning, a real worker claim, reviewable output, and any separately authorized provider or publishing action. Use [project status](PROJECT_STATUS.md) to distinguish verified runs from open work. |

### Measured results you can discuss

| Recorded evidence | How to describe it accurately |
| --- | --- |
| **5 hosted render runs** | The measured interval was approved generation submission to a reviewable video, using prevalidated storyboards and one-shot Cloud Run workers. Median **196 seconds**, nearest-rank sample p95 **208 seconds**, and highest recorded worker memory peak **1.74 GiB**. The two concurrent runs overlapped in the rendering stage. |
| **20 live topic-planning cases in the recorded evaluation** | **18** valid on the first run, with **5** via Gemini and **13** via OpenAI fallback. All **20** produced valid plans across the first run and targeted retests. The broader export and playback evaluation was still open in that checkpoint. |
| **One verified bicycle-brake export** | A private **69.77-second**, **1080 × 1920** MP4 passed H.264/AAC checks. Its WebVTT had **32** ordered, nonoverlapping cues within the video duration. |
| **Narration recovery example** | A recovery render reused checksum-verified narration for the identical storyboard and voice and made **zero additional ElevenLabs requests**. |
| **Live publishing acceptance** | A recorded approved discount explainer published as a Reel. The provider confirmed the destination, caption, media type, and permalink. Describe this as a scoped acceptance run. |

For an evidence-based résumé bullet, use something like “Measured a 196-second median from approved storyboard submission to video review across five hosted render runs.” Mention the sample size and measurement start point if asked. [Hosted render benchmark](PROJECT_STATUS.md#hosted-render-benchmark) · [Quality evaluation](PROJECT_STATUS.md#f22c-quality-evaluation) · [Instagram acceptance record](PROJECT_STATUS.md#f22d-live-instagram-preflight)

### Five-minute demo plan

1. Start with a prepared project and a playable approved sample so the demo can proceed without waiting on a paid provider call.
2. Show the project tabs, then open Idea Studio. Point out how an existing storyboard changes the primary action to **Open storyboard** or **Review storyboard**.
3. Open the editor, show a scene preview and its narration, and make a small edit. Show autosave and explain the revision check.
4. Use **Save and review** to show the exact version and its approval. Explain the working copy, source, and prior version.
5. Open a prepared render result, preview it, and show caption download and review. Explain the queue and scheduler with a test fixture or existing result. Use a live post only when the destination and content are approved for the demo.

## Interview questions and answers

**1. Tell me about VidExplain AI.**

It’s a creator studio for short explainers. A user enters a topic, edits the generated storyboard, and approves a saved version. The app can then create a narrated, captioned vertical video for review and Instagram publishing.

**2. What did you personally work on?**

I worked across the project workflow, especially storyboard editing, version review, the handoff to video generation, and integration configuration. One example was changing Idea Studio to reuse a ready storyboard and adding a server check that prevents duplicate generation for the same saved idea. Adapt this answer to the parts you contributed and can demo.

**3. Why did you choose this architecture?**

Next.js serves the UI and APIs in one application. MongoDB stores the project and job history and supports transactional updates across related records. Separate workers handle long-running tasks, so users can return later and see progress.

**4. Why have both an autosaved draft and saved versions?**

The draft keeps editing flexible. Approval refers to a specific saved version, so later edits cannot accidentally change the narration and visuals that were approved. The version history also supports comparison and source review.

**5. How did you prevent duplicate storyboard generation?**

Idea Studio offers **Open storyboard** or **Review storyboard** when a usable version exists. The server checks for an existing version before calling the provider. Retries use the original idempotency key so they can recover a result after an interrupted response.

**6. What happens if someone edits a storyboard in two tabs?**

Each save includes the expected draft revision. If a newer save wins, the server rejects the stale write. The editor keeps the local edits so the user can resolve the conflict.

**7. How do you handle unreliable AI output?**

The app validates the output against a schema and checks scene requirements, narration length, and motion cues. It can make a limited repair attempt with validation feedback. If repair fails, the saved idea is still available.

**8. Why use Inngest and a separate render worker?**

Inngest handles hosted preflight dispatch and queue maintenance. Rendering needs narration, Chromium, and file uploads. A separate worker can continue that job outside the original web request and record progress for the user.

**9. How do you diagnose a queued or expired job?**

First check whether the API recorded it and whether a worker claimed it. If it expired before starting, check worker availability, app and worker mode, and whether both use the intended database and dispatch environment. If it started, use the recorded stage to investigate narration, rendering, or storage.

**10. How are project files protected?**

The app verifies that the user owns the project before issuing a short-lived media link. The Cloudflare Worker serves the authorized file from the private R2 bucket.

**11. What differs between local and hosted configuration?**

Each deployment needs an exact Better Auth origin, reachable media gateway, and matching provider and worker settings. Instagram also requires a callback URL registered with Meta. I check the full flow because a healthy web endpoint alone doesn’t confirm that sign-in, rendering, or publishing works.

**12. How did you test it?**

I used unit tests for storyboard validation and repair, integration tests with disposable MongoDB and mock providers, and browser checks for navigation, autosave, and approval. One regression test verifies that a duplicate generation request is rejected and the Storyboard tab opens the ready version.

**13. Tell me about a design decision you changed.**

Idea Studio always offered **Generate storyboard**, even when there was a usable version. That made users think generation was required again. I changed the primary action to open the existing version and added a server-side guard to prevent repeated model calls.

**14. What would you improve next?**

I’d add better visibility into worker health, queue wait times, and failures by stage. That would make it easier to identify a worker outage or configuration issue when jobs expire.

## Deeper technical follow-ups

**15. Why MongoDB, and where do you need transactions?**

Storyboards contain nested scenes and visual parameters that are convenient to store together. Other operations span documents. For example, admitting a generation job can involve checking the current project, claiming its active slot, and recording the job or dispatch intent. A transaction keeps those records consistent if the write fails partway through.

**16. What is the difference between idempotency and deduplication?**

If the browser retries a request after losing its response, idempotency associates the retry with the original operation. Deduplication addresses a separate case. A new request with a new key still shouldn’t call the planning model when the current idea already has an available storyboard.

**17. What happens when the idea changes after a storyboard exists?**

The old storyboard remains in version history. If the editable storyboard is based on the earlier idea, it’s marked stale. The creator can review a version for the updated idea or revisit the earlier version and restore it through the editor.

**18. Why hash content when the app already has IDs and revisions?**

An ID identifies a record. A revision guards writes against an outdated view of mutable state. A hash can bind approval or output verification to exact content. I would use the three together when a job must prove it is running against the approved inputs.

**19. What do you do about duplicate events or two workers claiming the same job?**

The database holds the authoritative job state. A worker must claim an eligible record and persist its transition before it proceeds. Retries recheck that state, and checkpoints help determine whether a provider call or upload already occurred.

**20. Can you guarantee a provider call happens exactly once?**

I can make supported application commands replay safely. Across a network boundary, the provider may accept a request even if the response is lost. The app records the attempt and uses reconciliation or an explicit recovery decision when the outcome is uncertain.

**21. How would you explain the outbox?**

The outbox is a durable dispatch record in MongoDB. When a job needs a hosted event, recording its dispatch intent alongside the job lets a later dispatcher or maintenance pass recover if the process fails before sending. The worker still checks the job record when it receives an event.

**22. When does the OpenAI fallback run?**

Gemini is the primary configured provider. The fallback is available for supported failure categories when OpenAI is configured. The app distinguishes provider errors from invalid story content. Invalid content also has a bounded repair path, and all saved output must pass the same application contract.

**23. How do you keep animations and captions synchronized?**

The storyboard describes cues using phrases in the narration. The app checks those phrases during validation, then uses speech timing to place captions and motion in the rendered timeline. I would show a scene with an on-screen highlight and explain where its cue lands in the spoken sentence.

**24. What happens if a creator only wants to change a caption?**

A caption edit can create a new video version while using the existing verified narration. The previous video and approval remain available. If the creator needs to change the spoken sentence or the visuals, that goes through storyboard editing and approval.

**25. Why run a media gateway in front of R2?**

The web app can authorize a specific project asset for a preview or download, and the gateway can serve the bytes from a private bucket. That allows expiry and access rules at the delivery boundary while keeping the web app focused on project workflows.

**26. How does Instagram publishing work if the browser is closed?**

The confirmed intent and schedule are stored in MongoDB. A scheduler invokes the hosted publishing tick, which can claim due work independently of a browser session. The creator returns to the intent view to check status or open the resulting Reel.

**27. What is the difference between a local preview, a hosted preview, and full render acceptance?**

A local or hosted preview can verify sign-in, project access, editing, and preparation. End-to-end render acceptance additionally requires a configured speech provider, worker capacity, private storage, and verified playback. A live publishing check also requires an approved output and connected destination.

**28. How would you scale rendering or reduce its cost?**

I’d start by measuring queue wait, speech time, render time, upload time, and memory per attempt. I’d use those measurements to size worker capacity and choose concurrency limits. Safe reuse of verified speech and prevention of duplicate requests already address some repeat cost.

**29. What would you monitor in production?**

I’d track readiness, worker capacity, oldest queued job, failed jobs by stage, provider errors, R2 verification failures, and publication intents that need reconciliation. I’d keep timestamps for admission, claim, and completion so I could separate queue delay from processing time.

**30. What would you say if asked whether the project is production-ready?**

I’d describe the parts verified by tests and hosted acceptance separately. There is recorded evidence for hosted rendering, private playback, live planning, and an approved Reel publication. The status document also records remaining evaluation work and describes configurations that depend on worker capacity and provider access.

## Behavioral stories

Use the situation, task, action, and result structure. Present a story in the first person only if it reflects your contribution.

| Story | Situation and task | Action | Result to discuss |
| --- | --- | --- | --- |
| Duplicate generation | Idea Studio still offered generation after a storyboard was available. | Traced the receipt, working draft, and saved version across the UI. Changed the next action and added an admission check and regression test. | The creator can proceed to the saved storyboard, and a duplicate request is rejected before planning. |
| Clearer review flow | Creators could lose track of the next step between the editor, source review, approval, and rendering. | Added consistent project navigation, clarified the source and working copy, and surfaced the action relevant to the current state. | The reviewed version has a clear handoff to approval and generation. Desktop and mobile workflow checks covered the flow. |
| Failed render recovery | A render stopped when a narration object could not be verified in private storage. | Used compatible, checksum-verified narration from a prior attempt and verified both output objects. | A reviewable video was recovered with zero additional speech requests in the recorded run. |
| Environment mismatch | A user could publish on one hosted origin while another environment showed publishing unavailable. | Compared the app origin, feature flags, database, publishing Studio, account connection, and gateway path across deployments. | Isolated the configuration boundary instead of treating every deployment as interchangeable. |

## Source documents

- [README](README.md) for commands, environment setup, and local and hosted workflows.
- [Product requirements](PRD.md) and [design index](design/SCREEN_REVIEW_INDEX.md) for user flows and acceptance criteria.
- [Application system design](SYSTEM_DESIGN.md), [database design](DB_DESIGN.md), and [API design](API_DESIGN.md) for contracts and their implementation notes.
- [Pipeline technical design](PIPELINE_TECHNICAL_DESIGN.md) for timing, artifacts, and recovery. It includes prototype decisions and planned work.
- [Project status](PROJECT_STATUS.md) for implementation boundaries, recorded verification, and outstanding work.
