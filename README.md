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

`db:setup` applies the initial migration and can be rerun after an interruption. `db:check` and `/api/readiness` verify the migration and schema using runtime credentials. The readiness endpoint returns 503 until the database is ready. `/api/health` continues to check process liveness.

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

## Application structure

- `apps/web/app/` holds Next.js pages, API route handlers, and Cinema design tokens.
- `apps/web/components/` holds shared web UI.
- `src/pipeline/`, `src/providers/`, and `src/video/` are reserved for the local video pipeline, provider adapters, and Remotion components.
- `scripts/`, `tests/`, `fixtures/`, and `examples/` are reserved for tooling, automated tests, deterministic inputs, and example topics.
- `design/` holds the [Stitch screen index](design/SCREEN_REVIEW_INDEX.md).

The Next.js workspace owns its public directory and app environment files. Local pipeline output belongs in the ignored root `runs/` directory.

The private dashboard is at `/dashboard`. Owner-scoped persistence and the planned routes for project creation, idea, storyboard, video, publishing, and settings are the next foundation work.

## Project documents

- [Product requirements](PRD.md)
- [Application system design](SYSTEM_DESIGN.md)
- [API contract](API_DESIGN.md)
- [Database design](DB_DESIGN.md)
- [Pipeline technical design](PIPELINE_TECHNICAL_DESIGN.md)
- [Historical prototype status](PROTOTYPE_STATUS.md)
- [Current project status](PROJECT_STATUS.md)
