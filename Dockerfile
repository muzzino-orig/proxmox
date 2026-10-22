# ==============================================================================
# MASTER SYSTEM INSTRUCTIONS v5.12 (UNRAID ENTERPRISE HARDENED)
# 3-STAGE DEPS INJECTION & NON-ROOT ZERO-TRUST DOCKERFILE
# Guarantees standalone CLI scripts (Drizzle/pg/bcryptjs) resolve reliably
# while maintaining a lean sub-150MB production footprint.
# ==============================================================================

# ==============================================================================
# STAGE 1: Pristine Production Dependencies (deps)
# Generates production-only node_modules without bloated dev-tools
# ==============================================================================
FROM --platform=$BUILDPLATFORM node:lts-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json* ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --no-fund --no-audit

# ==============================================================================
# STAGE 2: Cloud Builder (builder)
# Compiles Next.js standalone application with full dependencies
# ==============================================================================
FROM --platform=$BUILDPLATFORM node:lts-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-fund --no-audit

# Ensure public folder exists before compilation
RUN mkdir -p /app/public
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
RUN --mount=type=cache,target=/app/.next/cache \
    npm run build

# ==============================================================================
# STAGE 3: Hardened Production Runner (runner)
# Non-Root Zero-Trust environment with 3-Stage Deps Injection
# ==============================================================================
FROM node:lts-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Install bash for entrypoint execution (Healthcheck is handled via native Node fetch)
RUN apk add --no-cache bash

# NON-ROOT SECURITY (CISO ALERT - v5.6): System group and user creation
RUN addgroup -g 1001 -S nodejs && adduser -S nextjs -u 1001

# Ensure public folder exists
RUN mkdir -p /app/public

# 1. Copy Next.js standalone build and static assets from builder
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/src ./src
COPY --from=builder --chown=nextjs:nodejs /app/drizzle ./drizzle
COPY --from=builder --chown=nextjs:nodejs /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts
COPY --from=builder --chown=nextjs:nodejs /app/package.json ./package.json

# 2. 3-STAGE DEPS INJECTION (ARCHITECT ALERT - v5.6):
# Copy clean production node_modules EXCLUSIVELY from the 'deps' stage.
# This overrides Next.js NFT and guarantees bulletproof module resolution for scripts/migrate.js.
COPY --from=deps --chown=nextjs:nodejs /app/node_modules ./node_modules

# 3. Entrypoint setup with non-root ownership (single layer, no duplicate copy-up)
COPY --chown=nextjs:nodejs --chmod=755 entrypoint.sh ./entrypoint.sh

# Switch to non-root user before execution
USER nextjs

EXPOSE 3000

CMD ["./entrypoint.sh"]
