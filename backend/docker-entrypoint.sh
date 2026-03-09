#!/bin/sh
set -e

# Prisma client is already generated during Docker build.
# Optionally apply schema changes (indexes, etc.) via prisma db push.
if [ "$RUN_MIGRATIONS" = "true" ]; then
  echo "Applying database schema via prisma db push..."
  npx prisma db push --skip-generate || echo "WARNING: prisma db push failed (non-fatal). Schema may already be up to date."
fi

exec node dist/index.js
