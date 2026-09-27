# ==============================================================================
# STAGE 1: Production Dependencies Isolator (Micro-Footprint v4.17)
# Isolates ONLY production packages to eliminate devDependencies attack surface
# ==============================================================================
FROM node:lts-alpine AS deps
WORKDIR /app

# Install production dependencies with strict anti-crash rules
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-fund --no-audit

# ==============================================================================
# STAGE 2: Cloud Builder (Secretless Next.js Standalone Build)
# Installs complete devDependencies to compile Next.js, Tailwind and TypeScript
# ==============================================================================
FROM node:lts-alpine AS builder
WORKDIR /app

# Full dependency install for the build phase
COPY package.json package-lock.json* ./
RUN npm install --no-fund --no-audit

# Prevent crash by ensuring public directory exists prior to copy
RUN mkdir -p /app/public
COPY . .

# Run build to produce standalone output
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
RUN npm run build

# ==============================================================================
# STAGE 3: Hardened Production Runner (Micro-Footprint)
# Copies node_modules strictly from Stage 1 (deps) - Zero Dev Tools in Production
# ==============================================================================
FROM node:lts-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Install bash for entrypoint execution (Healthcheck is handled via native Node fetch)
RUN apk add --no-cache bash

# Ensure public exists
RUN mkdir -p /app/public

# STANDALONE SCRIPTING RULE (v4.17): Copy node_modules EXCLUSIVELY from Stage 1 (Deps)
COPY --from=deps /app/node_modules ./node_modules

# Copy built standalone Next.js server & static assets
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

# DRIZZLE CONTEXT RULE (v4.17): Copy src directory and migrations from Stage 2 (Builder)
COPY --from=builder /app/src ./src
COPY --from=builder /app/drizzle ./drizzle
COPY --from=builder /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/package.json ./package.json

# Copy entrypoint script and ensure execution permissions
COPY entrypoint.sh ./entrypoint.sh
RUN chmod +x ./entrypoint.sh

EXPOSE 3000

CMD ["./entrypoint.sh"]
