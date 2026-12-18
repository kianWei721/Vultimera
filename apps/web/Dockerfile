FROM node:22-alpine AS base
RUN apk add --no-cache openssl libc6-compat curl && corepack enable
WORKDIR /repo

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/shared/package.json packages/shared/
COPY packages/domain/package.json packages/domain/
COPY packages/db/package.json packages/db/

RUN pnpm install --frozen-lockfile

COPY packages ./packages
COPY apps/web ./apps/web

ENV NODE_ENV=production
RUN pnpm db:generate && pnpm --filter @moto/web build

EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=6 \
  CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

CMD ["pnpm", "--filter", "@moto/web", "start"]
