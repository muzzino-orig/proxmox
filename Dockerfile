# ==============================================================================
# MASTER SYSTEM INSTRUCTIONS v5.12 (UNRAID ENTERPRISE HARDENED)
# NON-ROOT ZERO-TRUST DOCKERFILE (ULTRA-LEAN STANDALONE RUNNER)
# Guarantees lean sub-220MB production footprint and high performance
# ==============================================================================

# ==============================================================================
# STAGE 1: Cloud Builder (builder)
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
# STAGE 2: Hardened Production Runner (runner)
# Non-Root Zero-Trust environment using Next.js Standalone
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

# 1. Copy Next.js standalone build and static assets from builder (includes traced node_modules)
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/src ./src
COPY --from=builder --chown=nextjs:nodejs /app/drizzle ./drizzle
COPY --from=builder --chown=nextjs:nodejs /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts
COPY --from=builder --chown=nextjs:nodejs /app/package.json ./package.json

# 2. Inject minimal dependencies required by standalone startup scripts (drizzle-orm & bcryptjs)
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/drizzle-orm ./node_modules/drizzle-orm
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/bcryptjs ./node_modules/bcryptjs

# 3. Entrypoint setup with non-root ownership (single layer, atomic copy)
COPY --chown=nextjs:nodejs --chmod=755 entrypoint.sh ./entrypoint.sh

# Switch to non-root user before execution
USER nextjs

EXPOSE 3000

CMD ["./entrypoint.sh"]
