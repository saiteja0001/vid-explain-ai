# videxplain ai

Internal creator studio for short explainer videos. The Next.js application lives in `apps/web` and uses the project's Idea → Storyboard → Video → Publish workflow.

## Local development

Use Node.js 24.22.3 or a newer 24.x release with npm 11. `.nvmrc` selects the tested Node.js version.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). The landing page and process liveness endpoint start without environment variables. Sign-in and the private dashboard require the database and auth setup below.

## Database foundation

Use an isolated MongoDB replica set or a sharded deployment with transaction support. Copy `apps/web/.env.example` to `apps/web/.env.local` and set `MONGODB_URI` and `MONGODB_DATABASE`. Give the runtime account permission to read the migration ledger and list collection and index metadata. Set `MONGODB_MIGRATION_URI` in the operator shell or `apps/web/.env.migrations.local` with separate credentials authorized to create the collections and indexes and write migration records in the same database.

```sh
npm run db:setup
npm run db:check
```

`db:setup` applies the installed migrations through `011-private-storage` and can be rerun after an interruption. Migration 009 updates the `storyboards` validator and requires `collMod` on that collection. `db:check` and `/api/readiness` verify the schema using runtime credentials.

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

Set `GEMINI_API_KEY` in `apps/web/.env.local` to enable brainstorming. The default model is `gemini-3.5-flash-lite`. Set `GEMINI_BRAINSTORM_MODEL` to override it. **Get ideas** sends the prompt and saved topic, audience, and notes to Gemini. **Use idea** replaces the topic through the existing autosave flow. [Gemini model documentation](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)

Set `ELEVENLABS_API_KEY` to load the Daniel test voice's published sample. The server supports an `ELEVENLABS_DANIEL_VOICE_ID` override for an approved test voice. Legacy Daniel is available only to eligible older accounts. ElevenLabs says access expires on December 31, 2026 and identifies Finley as its replacement. [ElevenLabs voice documentation](https://elevenlabs.io/docs/api-reference/voices/get) · [Default voice migration](https://elevenlabs.io/docs/help-center/product/voices/my-voices/what-are-default-voices)

Save a topic with the Daniel test preset, then choose **Generate storyboard**. The default model is `gemini-3.8-flash`. Set `GEMINI_STORYBOARD_MODEL` to override it. **Check storyboard request** recovers an unconfirmed request using the same command key. **Storyboard history** opens earlier candidates, including those generated from older draft revisions. The displayed duration is an estimate from the narration word count. [Gemini model documentation](https://aistudio.google.com/docs/models/gemini-3.8-flash) · [Storyboard API](API_DESIGN.md#f09b-implemented-api-boundary--october-2-2026)

Open a candidate and choose **Edit this storyboard** to copy it into the working draft. Narration, titles, and on-screen text autosave. The editor shows schematic previews and validation feedback, and replacing an existing working copy requires confirmation. Original candidates remain available in history. [Editable storyboard API](API_DESIGN.md#f10b1--editable-storyboard-draft-api-implemented-october-6-2026)

## Storyboard versions

Run `npm run storyboard:worker` alongside the app to process AI revision requests. The worker uses `GEMINI_API_KEY`, the model recorded when the request was queued, and the app's runtime MongoDB account. That account needs access to `storyboardRevisions`, `storyboardVersionDetails`, `storyboardSnapshots`, `storyboardApprovals`, and `storyboardApprovalCommands` in addition to the existing storyboard collections.

Use **Save edited version** to freeze a validated working copy. From a current version, request a whole-storyboard or scene-specific revision. Open the result to compare it with its parent. **Restore this version** copies an earlier version into the working draft after confirmation. **Approve storyboard** records approval of the exact reviewed version. [Storyboard revision and approval contracts](API_DESIGN.md#f11b1-implemented-revision-api)

## Private project media

Open **Project media** from the idea or storyboard page to see the project's assets. Ready browser-compatible assets support expiring preview or download links. **Revoke media links** invalidates existing links for that asset. The inventory remains empty until an internal producer stores media for the project.

For a hosted environment, apply migration 011 and give the app runtime read and write access to `assets`, `mediaGrants`, and `mediaServiceNonces`. Set `MEDIA_GATEWAY_URL` to the browser-reachable Worker origin. Generate `MEDIA_SERVICE_SECRET` with at least 32 characters and set it in both the app environment and the Worker secrets. Configure the Worker using `apps/media-gateway/wrangler.example.toml`. Set `MEDIA_APP_ORIGIN` to the exact app origin and bind the private R2 bucket as `MEDIA_BUCKET`. Keep Worker invocation logging disabled because request URLs contain bearer tokens.

Set `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` in the trusted producer environment. The media gateway reads R2 through its Worker binding and delivers assets through short-lived links. Run `npm run media:test` with `MONGODB_TEST_URI` set to a disposable replica set to verify the storage adapter and asset lifecycle. [Media API](API_DESIGN.md#f12-implemented-media-api-checkpoint--december-1-2026) · [Worker configuration](apps/media-gateway/wrangler.example.toml)

## Application structure

- `apps/web/app/` holds Next.js pages, API route handlers, and the Stitch design tokens.
- `apps/web/components/` holds shared web UI.
- `apps/media-gateway/` holds the private Cloudflare Worker for media delivery.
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
