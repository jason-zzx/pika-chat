FROM docker.io/library/node:24-alpine AS deps
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@11.29.1 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile

FROM docker.io/library/node:24-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
ENV DOCKER_BUILD=1
RUN corepack enable && corepack prepare pnpm@11.29.1 --activate
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Next.js evaluates server components at build time to collect page data.
# Pass dummy values inline to satisfy validation during `next build` without
# exposing dummy secrets in image layer ENV metadata (which triggers Buildx SecretsUsedInArgOrEnv warnings).
RUN DATABASE_PATH=":memory:" \
    CREDENTIAL_ENCRYPTION_SECRET="build-dummy-credential-encryption-secret-min32" \
    BETTER_AUTH_SECRET="build-dummy-better-auth-secret-min-32-chars" \
    pnpm build

FROM docker.io/library/node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV DATABASE_PATH=/data/files/pika-chat.db
ENV FILE_STORAGE_DIR=/data/files
# Without a container memory limit, V8 lets its young generation grow to 64 MB.
ENV NODE_OPTIONS="--max-semi-space-size=4"

# Attachment volume mountpoint: created here with nextjs ownership so the
# named volume (docker-compose.*.yml) is writable by the unprivileged
# runtime user on first mount.
RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs \
  && mkdir -p /data/files \
  && chown nextjs:nodejs /data/files

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/src/server/db/migrations ./src/server/db/migrations

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
