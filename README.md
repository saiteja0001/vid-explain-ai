# videxplain ai

Internal creator studio for short explainer videos. The Next.js application lives in `apps/web` and uses the project's Idea → Storyboard → Video → Publish workflow.

## Local development

Use Node.js 24.22.3 or a newer 24.x release with npm 11. `.nvmrc` selects the tested Node.js version.

```sh
npm ci
npm run dev
```

Open [localhost:3002](http://localhost:3002). Both `npm run dev` and `npm start` default to port `3002` and accept a `PORT` environment override. Update `BETTER_AUTH_URL` to match if you use a different local port. The landing page, public API explainer, and process liveness endpoint work without environment variables. Sign-in and the private dashboard require the database and auth setup below.

## Database foundation

Use an isolated MongoDB replica set or a sharded deployment with transaction support. Copy `apps/web/.env.example` to `apps/web/.env.local` and set `MONGODB_URI` and `MONGODB_DATABASE`. Give the runtime account permission to read the migration ledger and list collection and index metadata. Set `MONGODB_MIGRATION_URI` in the operator shell or `apps/web/.env.migrations.local` with separate credentials authorized to create the collections and indexes and write migration records in the same database.

```sh
npm run db:setup
npm run db:check
```

`db:setup` applies the base migrations through `012-generation-jobs`, `015-instagram-connections`, `018-publishing`, and `019-scheduling`. With `VIDEO_RENDER_MODE=local`, it also applies migrations 013–014. With `OPENAI_API_KEY` set, it applies `020-storyboard-openai` and `021-revision-provider-pins`. Migrations 009 and 020 update the `storyboards` validator, migration 013 updates `generationJobs`, migration 019 updates `publishIntents`, and migration 021 updates `storyboardRevisions`. The operator needs `collMod` on those collections for the upgrades. Setup can be rerun after an interruption. `db:check` and `/api/readiness` verify the schemas using runtime credentials.

Set `MONGODB_TEST_URI` to an isolated replica set with permission to create and drop temporary databases, then run `npm run db:test`. The tests generate a separate database name for each run.

## Invite-only accounts

Set `BETTER_AUTH_URL` to the exact origin people use to open the studio and generate a random `BETTER_AUTH_SECRET` of at least 32 characters. Use HTTPS for a hosted origin. Local HTTP is supported on loopback. Keep the operator settings in the operator shell or `apps/web/.env.migrations.local`.

After `npm run db:setup`, run the following with operator credentials. Verify the account holder's email through your internal process before provisioning.

```sh
npm run auth:setup
npm run auth:provision -- creator@example.com "Creator Name" operator-reference
```

The CLI prompts for the password without echoing it. In a non-interactive shell it reads the password from stdin. Provisioning is idempotent for active accounts, and pending retries use the original password. To disable an account and revoke its sessions, run `npm run auth:disable -- creator@example.com operator-reference`.

For password recovery, verify the account holder through your internal process and run:

```sh
npm run auth:recovery -- creator@example.com operator-reference
```

Share the printed link privately with the verified account holder. It expires after 15 minutes and can be used once. Completing recovery updates the password and revokes the account's existing sessions. The creator then signs in with the new password.

The auth runtime reads Better Auth's users and accounts and the `internalAccess` collection. It writes sessions and login-throttle buckets. Sign-in and recovery both require update access to credential accounts. Recovery also requires read and delete access to verification records. The operator installs auth indexes with `auth:setup`. Private requests recheck admission, and sessions have a fixed seven-day expiry. Sign-in quotas use keyed hashes for email and client IP. A successful password reset starts a fresh email quota. The IP quota continues independently. On Vercel the app uses the platform IP header. Where a trusted client IP is unavailable, attempts share the IP quota.

Run `npm run build` and `npm run auth:test` with `MONGODB_TEST_URI` set to the disposable replica set to exercise production sign-in, dashboard access, and password recovery.

## Checks

```sh
npm run check
npm run build
```

## Project API

After running `npm run db:setup`, signed-in creators can list, create, and rename their own projects from `/dashboard`. They can also delete empty projects. The library uses `/api/projects` and `/api/projects/{id}` with signed cursors and status filters. Create and delete require `Idempotency-Key`, and rename and delete require `expectedRevision`. Deletion returns 204 for empty projects. [Project API contract](API_DESIGN.md#5-projects-drafts-and-preferences)

The runtime database account needs read and write access to `projects`, `drafts`, `conversations`, `projectCommands`, and `ideaSuggestions`, plus read access to `preferences` and `messages`. The operator applies migrations and creates indexes.

Storyboard generation needs read, insert, and update access to `storyboardRequests` and read and insert access to `storyboards`. Applying a candidate also needs read and insert access to `storyboardApplyCommands`.

Open a project to edit its topic, audience, and notes. The editor auto-saves through `/api/projects/{id}/draft` after a short pause in typing. If a save fails, use **Check saved version** to recover. When another tab has saved a different version, review it before keeping your edits or loading the saved version. Unsaved text stays in the current tab.

## Idea Studio

Set `GEMINI_API_KEY` in `apps/web/.env.local` to enable brainstorming. The default model is `gemini-3.5-flash-lite`. Set `GEMINI_BRAINSTORM_MODEL` to override it. **Get ideas** sends the prompt and saved topic, audience, and notes to the configured planning provider. **Use idea** replaces the topic through the existing autosave flow. [Gemini model documentation](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)

Set `ELEVENLABS_API_KEY` to load the Daniel test voice's published sample. The server supports an `ELEVENLABS_DANIEL_VOICE_ID` override for an approved test voice. Legacy Daniel is available only to eligible older accounts. ElevenLabs says access expires on December 31, 2026 and identifies Finley as its replacement. [ElevenLabs voice documentation](https://elevenlabs.io/docs/api-reference/voices/get) · [Default voice migration](https://elevenlabs.io/docs/help-center/product/voices/my-voices/what-are-default-voices)

Save a topic with the Daniel test preset, then choose **Generate storyboard**. The default model is `gemini-3.8-flash`. Set `GEMINI_STORYBOARD_MODEL` to override it. Initial planning with `gemini-3.6-flash` uses minimal thinking. **Check storyboard request** recovers an unconfirmed request using the same command key. **Storyboard history** opens earlier candidates, including those generated from older draft revisions. The displayed duration is an estimate from the narration word count. [Gemini model documentation](https://aistudio.google.com/docs/models/gemini-3.8-flash) · [Storyboard API](API_DESIGN.md#f09b-implemented-api-boundary--october-2-2026)

Keep `GEMINI_API_KEY` set and add `OPENAI_API_KEY` to enable fallback for brainstorming, storyboard generation, and AI revisions. In the local development database, run `npm run db:setup` and `npm run db:check` with the key loaded. Gemini gets the first attempt. Timeouts, transport failures, rate limits, and upstream server errors can send the same planning request to OpenAI. Authorization and configuration errors surface directly. The default fallback model is `gpt-6-luna`. Override it with a model that supports Structured Outputs using `OPENAI_FALLBACK_MODEL`. OpenAI receives the idea, notes, or storyboard needed for the request with response storage disabled. Saved storyboard candidates record the provider and model that produced them. [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)

For a shared Cloud Run database, first roll out this code with Gemini only to every service and worker that verifies the storyboard schema. Then apply migrations 020 and 021 with the operator's environment and bind `OPENAI_API_KEY` from Secret Manager to the web app and storyboard revision worker. Each queued revision keeps the fallback model selected at acceptance. Jobs accepted without fallback use Gemini only. Use a revision that supports both migrations as the rollback target.

Open a candidate and choose **Edit this storyboard** to copy it into the working draft. Narration, titles, and on-screen text autosave. The editor shows schematic previews and validation feedback, and replacing an existing working copy requires confirmation. Original candidates remain available in history. [Editable storyboard API](API_DESIGN.md#f10b1--editable-storyboard-draft-api-implemented-october-6-2026)

## Local video rendering and review

Set `VIDEO_RENDER_MODE=local` in `apps/web/.env.local` when ready to enable speech generation. Apply migrations with `npm run db:setup` and verify with `npm run db:check`. The worker account needs access to `renderScheduler`, `speechStages`, `renderOutputs`, and `videos` alongside the existing job and media collections. The web app also uses `videoApprovals` and `videoCommands`. With the mode unset, `npm run generation:worker` runs storyboard preflight.

Run `npm run render:worker` on a machine with the pinned Node runtime, authorized ElevenLabs credentials, private R2 storage, and Chrome. Set `RENDER_BROWSER_EXECUTABLE` to an installed Chrome path. In the app, approve a current storyboard, choose **Generate video**, and confirm the speech-credit acknowledgement. The generation timeline shows narration, rendering, and file verification. The worker records each speech request before dispatch so a resumed job can avoid repeating an unconfirmed charge.

Open **Review video** to load the private MP4, browse versions, save a selection, approve the exact output, or prepare MP4 and caption downloads. Set `MEDIA_GATEWAY_URL` to the browser-reachable gateway and share `MEDIA_SERVICE_SECRET` between the app and the Worker. Bind the private R2 bucket and set the app origin in the Worker. [Media gateway configuration](apps/media-gateway/wrangler.example.toml)

`npm run render:test` uses a disposable `MONGODB_TEST_URI` and a synthetic 21-second MP3 supplied through `RENDER_TEST_MP3`. It runs the local Remotion child and uses fixture speech and in-memory object storage. [Remotion rendering API](https://www.remotion.dev/docs/renderer/render-media) · [ElevenLabs timing API](https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps)

### Media gateway configuration

For local development, copy `apps/media-gateway/wrangler.example.toml` to `apps/media-gateway/wrangler.toml`. Set `MEDIA_APP_ORIGIN` to the running app's exact loopback origin and set the `MEDIA_BUCKET` binding's bucket name. Set `MEDIA_SERVICE_SECRET` in both `apps/media-gateway/.dev.vars` and `apps/web/.env.local`, and set `MEDIA_GATEWAY_URL=http://127.0.0.1:8787` in the app. Start Wrangler from the repository root.

```sh
npx wrangler@4.170.0 dev --config apps/media-gateway/wrangler.toml --local --ip 127.0.0.1 --port 8787
```

This command uses Wrangler's local R2 emulator. Keep `VIDEO_RENDER_MODE=off` when checking configuration without rendering. For hosted playback, deploy the Worker with access to the private R2 bucket, set `MEDIA_APP_ORIGIN` to the reachable HTTPS app origin, and set the shared secret as a Worker secret. Set the hosted app's `MEDIA_GATEWAY_URL` to the deployed Worker URL. [Workers local development](https://developers.cloudflare.com/workers/local-development/) · [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

### Caption revisions

Open **Edit captions** on a completed video to change capitalization and spacing. The tab retains edits across a reload. **Save caption revision** queues a new version after confirmation. **Render again** retains the version’s caption changes. Use the storyboard link for changes to spoken words or visuals.

The app verifies saved narration using its private R2 credentials. The worker can process caption revisions with rendering enabled and an ElevenLabs key absent. A revision preserves the selected video and earlier approvals. Review and approve the newly rendered version separately. Existing migration 014 supports this workflow.

## Personal preferences

Open **Settings** from the dashboard to choose a timezone and the default voice for future projects. Select **Save settings** to apply changes. The timezone is saved for the scheduling workflow, and existing projects keep the voice already saved in their drafts. The **Load Daniel voice preview** control uses the existing voice sample.

If a save loses its response, **Recover save** retries the original request. When another tab already changed the saved revision, compare both versions and choose what to keep before saving again. The app uses the existing `preferences` collection and runtime read/write permissions.

## Google Cloud Run preview

Deploy from the repository root so Cloud Build can run the Dockerfile with the pinned Node runtime and the npm workspace lockfile. Run `gcloud meta list-files-for-upload` first. The upload excludes local environment files, the private Wrangler configuration, and generated output. The Worker source stays in the package because the web app's TypeScript check imports it from tests.

Use the runtime MongoDB connection and a dedicated hosted Better Auth secret from Secret Manager. Set `MONGODB_DATABASE` to the environment's database and `BETTER_AUTH_URL` to the exact Cloud Run HTTPS origin. Start with `VIDEO_RENDER_MODE=off` and verify `/api/health` and `/api/readiness` before making the preview accessible. [Cloud Run source deployment](https://docs.cloud.google.com/run/docs/deploying-source-code) · [Secret Manager setup](https://docs.cloud.google.com/run/docs/configuring/services/secrets)

Use Secret Manager for the Gemini and ElevenLabs keys and the R2 access key pair. Configure the R2 account and bucket separately from the signed `MEDIA_GATEWAY_URL`. For hosted preflight dispatch, store `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` for the same Inngest environment in Secret Manager. Set `INNGEST_SERVE_ORIGIN` to the HTTPS origin used for sync and `INNGEST_SERVE_PATH` to `/api/inngest`. Confirm that the sync registers both generation preflight and scheduled queue maintenance. [Inngest keys](https://www.inngest.com/docs/platform-and-operations/keys-and-access) · [Inngest app sync](https://www.inngest.com/docs/platform-and-operations/apps-and-syncs)

The separate render image uses Chromium and the existing queue worker. Build it with `Dockerfile.render` through `cloudbuild.render.yaml` and deploy to a Cloud Run worker pool with zero instances during configuration. The worker needs MongoDB, R2, and ElevenLabs runtime credentials. Render execution requires enabling the render mode in the app and worker and assigning capacity to the pool. [Cloud Run worker pools](https://docs.cloud.google.com/run/docs/managing/workerpools)

### Reproduce the tagged F22 preview

The `f22-preview` tag is on the `videxplain-web` service in `asia-south1` and uses the `videxplain_dev` database. Record the service's current image digest, canonical origin, media gateway, media signing secret reference, storyboard model, and traffic assignments before deploying. [Cloud Run tags and traffic](https://docs.cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration)

1. Use [the Worker configuration example](apps/media-gateway/wrangler.example.toml) to deploy `videxplain-media-f22`. Set `MEDIA_APP_ORIGIN` to the exact HTTPS URL of the `f22-preview` tag and bind `MEDIA_BUCKET` to the private `videxplain-dev` R2 bucket. Store a dedicated preview signing key as the Worker's `MEDIA_SERVICE_SECRET` and in a versioned Google Secret Manager entry accessible to the preview runtime identity. [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [Cloud Run secret references](https://docs.cloud.google.com/run/docs/configuring/services/secrets)
2. Build the web image, then deploy its digest with `--no-traffic --tag=f22-preview`. Set `BETTER_AUTH_URL` to the tagged origin, `MEDIA_GATEWAY_URL` to the dedicated Worker origin, `GEMINI_STORYBOARD_MODEL=gemini-3.6-flash`, `VIDEO_RENDER_MODE=off`, and `INSTAGRAM_PUBLISH_ENABLED=0`. Bind `MEDIA_SERVICE_SECRET` by its pinned Secret Manager reference with `--update-secrets=MEDIA_SERVICE_SECRET=SECRET_NAME:VERSION`.
3. Verify `/api/health`, `/api/readiness`, invite-only sign-in, and an owner-only MP4 playback and download. Verify that a second account receives HTTP 404 when requesting the owner's media grant.
4. Restore the recorded canonical settings and image in an untagged `--no-traffic` deployment. Verify that the tagged revision retains its preview settings and that default traffic points to the recorded serving revision. [F22 verification](PROJECT_STATUS.md#f22-verification)

## Instagram account connection

Open **Settings → Instagram connection** to connect a Creator or Business account. Apply migration 015 with `npm run db:setup` and store a dedicated 32-byte hex `INSTAGRAM_TOKEN_KEY` in Secret Manager. Register the HTTPS studio origin followed by `/api/instagram/callback` in Meta. Set `INSTAGRAM_REDIRECT_URI` when the registered URL uses a trailing slash.

For **API setup with Unified login**, set `INSTAGRAM_LOGIN_CONFIG_ID` to the compatible configuration ID. Use the Meta app's ID and matching secret for `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET`. Keep Meta's required permissions and include `instagram_content_publish` for Reels. During consent, select the business portfolio and share one Instagram professional account. Reconnect after changing the app or configuration. [Meta Unified Login setup](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started)

For **API setup with Instagram login**, leave `INSTAGRAM_LOGIN_CONFIG_ID` empty and use the Instagram product's App ID and App Secret. That flow asks for `instagram_business_basic` and `instagram_business_content_publish` during consent. [Meta Instagram Login setup](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login)

Run `node --conditions=react-server --test apps/web/tests/instagram.integration.test.ts` with a disposable `MONGODB_TEST_URI` for the provider fixture and connection ownership checks.

### Immediate Instagram publishing

With publishing enabled, **Post now** appears on an approved Video Review version. VidExplain saves the confirmed Instagram account and caption, and displays the Reel link when Meta provides it. Authentication failures can pause an attempt until the same account reconnects. A submission with an uncertain result enters read-only reconciliation.

Use `npm run db:setup` to install migrations 018–019 alongside the existing Instagram and video review schemas. A publishing deployment uses the private `MEDIA_GATEWAY_URL`, `MEDIA_SERVICE_SECRET`, and `INSTAGRAM_PUBLISH_ENABLED=1`. For Cloud Scheduler, set `INSTAGRAM_PUBLISH_SCHEDULER_SUBJECT` to the dedicated Google service account's numeric unique ID. Configure a minute job to send an empty `POST /api/internal/publish-tick` with an OIDC token whose audience is the full tick URL. Existing schedulers can use a separate `INSTAGRAM_PUBLISH_SCHEDULER_SECRET` as a bearer credential. Delivery advances with the browser closed. [Cloud Scheduler authentication](https://docs.cloud.google.com/scheduler/docs/http-target-auth)

To submit publication requests from another Studio instance, set `INSTAGRAM_PUBLISH_ENABLED=1` and `INSTAGRAM_PUBLISH_STUDIO_ORIGIN` to the publishing studio's HTTPS origin. Both instances must use the same MongoDB database, Meta app configuration, and Instagram token encryption key. The publishing studio's media gateway must be able to read the approved videos from the private R2 bucket. Keep `BETTER_AUTH_URL` and `MEDIA_GATEWAY_URL` set for the instance users open. To connect or reconnect Instagram, sign in with the same Studio account on the publishing host. Its scheduler processes the shared queue. If you set `INSTAGRAM_REDIRECT_URI` on the submitting instance, use the publishing studio's registered callback.

Run `node --conditions=react-server --test apps/web/tests/publishing.integration.test.ts` with a disposable `MONGODB_TEST_URI` to exercise the publication lifecycle with a mocked Meta provider.

Choose **Schedule** in Video Review to confirm the local time and timezone for an approved Reel. The project library shows the earliest scheduled Reel and links to its publication. You can edit it before the worker claims it. If the delivery window expires, confirm a new time in Video Review.

## Application structure

- `apps/web/app/` holds Next.js pages, API route handlers, and the Stitch design tokens.
- `apps/web/components/` holds shared web UI.
- `apps/web/src/render/` holds the narration compiler, rendering workflow, and Remotion composition.
- `apps/media-gateway/` holds the private media delivery Worker.
- `src/pipeline/`, `src/providers/`, and `src/video/` are reserved for the local video pipeline, provider adapters, and Remotion components.
- `scripts/`, `tests/`, `fixtures/`, and `examples/` are reserved for tooling, automated tests, deterministic inputs, and example topics.
- `design/` holds the [Stitch screen index](design/SCREEN_REVIEW_INDEX.md).

The Next.js workspace owns its public directory and app environment files. Local pipeline output belongs in the ignored root `runs/` directory.

The private project library is at `/dashboard`, and the idea editor is at `/projects/{id}/idea`.

## Project documents

- [Product requirements](PRD.md)
- [Application system design](SYSTEM_DESIGN.md)
- [API contract](API_DESIGN.md)
- [Database design](DB_DESIGN.md)
- [Pipeline technical design](PIPELINE_TECHNICAL_DESIGN.md)
- [Historical prototype status](PROTOTYPE_STATUS.md)
- [Current project status](PROJECT_STATUS.md)
