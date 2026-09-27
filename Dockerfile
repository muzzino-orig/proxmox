# ==============================================================================
# STAGE 1: Cloud Builder (Secretless Next.js Standalone Build)
# Compiles Next.js with standalone output & Node File Trace (NFT)
# ==============================================================================
FROM node:lts-alpine AS builder
WORKDIR /app

# Install all dependencies required for the Next.js compilation
COPY package.json package-lock.json* ./
RUN npm install --no-fund --no-audit

# Ensure public folder exists before copy
RUN mkdir -p /app/public
COPY . .

# Run standalone build
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
RUN npm run build

# ==============================================================================
# STAGE 2: Hardened Production Runner (Ultra-Minimalist Standalone & Non-Root)
# Sub-100MB footprint leveraging Next.js Node File Trace (NFT) - Zero-Trust
# ==============================================================================
FROM node:lts-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Install bash for entrypoint execution (Healthcheck is handled via native Node fetch)
RUN apk add --no-cache bash

# NON-ROOT SECURITY (CISO ALERT - v5.1): System group and user creation
RUN addgroup -g 1001 -S nodejs && adduser -S nextjs -u 1001

# Ensure public exists
RUN mkdir -p /app/public

# TRACE ANCHOR PATTERN (ARCHITECT ALERT - v5.1):
# DO NOT copy the massive node_modules folder from the builder.
# Copy ONLY .next/standalone, .next/static, public, scripts, and src (for Drizzle Context).
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/src ./src
COPY --from=builder --chown=nextjs:nodejs /app/drizzle ./drizzle
COPY --from=builder --chown=nextjs:nodejs /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts
COPY --from=builder --chown=nextjs:nodejs /app/package.json ./package.json

# Copy entrypoint script, ensure permissions and ownership
COPY entrypoint.sh ./entrypoint.sh
RUN chmod +x ./entrypoint.sh && chown -R nextjs:nodejs /app

# Switch to non-root user before running CMD
USER nextjs

EXPOSE 3000

CMD ["./entrypoint.sh"]
