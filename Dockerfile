FROM node:24.22.3-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
COPY apps/web/package.json ./apps/web/
RUN npm ci --include=dev --no-audit --no-fund

COPY apps/web ./apps/web
COPY apps/media-gateway/worker.ts ./apps/media-gateway/worker.ts
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24.22.3-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 VIDEO_RENDER_MODE=off

COPY --from=build /app/node_modules ./node_modules
COPY package.json ./
COPY apps/web/package.json apps/web/next.config.ts ./apps/web/
COPY apps/web/scripts/start-next.mjs ./apps/web/scripts/
COPY --chown=node:node --from=build /app/apps/web/.next ./apps/web/.next
COPY --chown=node:node --from=build /app/apps/web/public ./apps/web/public

USER node
CMD ["npm", "start"]
