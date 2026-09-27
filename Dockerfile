# Stage 1: Base & Dependencies (LTS Alpine - GitOps Purity)
FROM node:24-alpine AS deps
WORKDIR /app

# Install dependencies with strict anti-crash rules
COPY package.json package-lock.json* ./
RUN npm install --no-fund --no-audit

# Stage 2: Builder
FROM node:24-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules

# Prevent crash by ensuring public directory exists prior to copy
RUN mkdir -p /app/public
COPY . .

# Run build to produce standalone output
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
RUN npm run build

# Stage 3: Runner
FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Install bash for entrypoint execution (Healthcheck is handled via native Node fetch)
RUN apk add --no-cache bash

# Ensure public exists
RUN mkdir -p /app/public

# Copy full node_modules from builder to runner per Standalone Scripting Rule
COPY --from=builder /app/node_modules ./node_modules

# Copy built standalone Next.js server & static assets
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

# REGOLA DRIZZLE CONTEXT (v4.10): Copy src directory and migrations to allow CLI & Zod execution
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
