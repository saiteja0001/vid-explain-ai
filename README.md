# videxplain ai

Internal creator studio for short explainer videos. The Next.js application lives in `apps/web` and uses the project's Idea → Storyboard → Video → Publish workflow.

## Local development

Use Node.js 24.22.3 or a newer 24.x release with npm 11. `.nvmrc` selects the tested Node.js version.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). The scaffold serves a landing page, an invite-only sign-in status page at `/sign-in`, and a process liveness check at `/api/health`. It starts without environment variables.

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

The planned private routes are `/dashboard`, `/projects/new`, `/projects/[id]/idea`, `/projects/[id]/storyboard`, `/projects/[id]/video`, `/projects/[id]/publish`, and `/settings`. Account admission and owner-scoped persistence are the next foundation work.

## Project documents

- [Product requirements](PRD.md)
- [Application system design](SYSTEM_DESIGN.md)
- [API contract](API_DESIGN.md)
- [Database design](DB_DESIGN.md)
- [Pipeline technical design](PIPELINE_TECHNICAL_DESIGN.md)
- [Historical prototype status](PROTOTYPE_STATUS.md)
- [Current project status](PROJECT_STATUS.md)
