# Pin to a specific digest for reproducible, supply-chain-safe builds.
# Upgrade periodically: docker pull node:20-slim && docker inspect --format='{{index .RepoDigests 0}}' node:20-slim
# ── Stage 1: Install dependencies ──────────────────────────────────
FROM node:20-slim@sha256:a82f40540f5959e0003fb7b3c0f80490def2927be8bdbee7e3e0ac65cce3be92 AS deps

WORKDIR /app

COPY package.json package-lock.json ./
COPY prisma ./prisma/

RUN npm ci --omit=dev && npx prisma generate

# ── Stage 2: Build TypeScript ──────────────────────────────────────
FROM node:20-slim@sha256:a82f40540f5959e0003fb7b3c0f80490def2927be8bdbee7e3e0ac65cce3be92 AS builder

WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
COPY prisma ./prisma/

RUN npm ci && npx prisma generate

COPY src ./src/

RUN npm run build

# ── Stage 3: Production image ──────────────────────────────────────
FROM node:20-slim@sha256:a82f40540f5959e0003fb7b3c0f80490def2927be8bdbee7e3e0ac65cce3be92 AS runner

RUN apt-get update -y && apt-get install -y openssl ca-certificates && rm -rf /var/lib/apt/lists/*

# Run as non-root for security
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 --ingroup nodejs proveit

WORKDIR /app

ENV NODE_ENV=production

COPY --from=deps --chown=proveit:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=proveit:nodejs /app/dist ./dist
COPY --from=builder --chown=proveit:nodejs /app/prisma ./prisma
COPY --chown=proveit:nodejs package.json ./
COPY --chown=proveit:nodejs docker-entrypoint.sh ./

USER proveit

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:3000/health').then(r=>{if(!r.ok)throw 1}).catch(()=>process.exit(1))"

ENTRYPOINT ["./docker-entrypoint.sh"]
