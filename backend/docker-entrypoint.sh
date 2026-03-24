#!/bin/sh
set -e

# Prisma client is already generated during Docker build.
# Schema changes are applied via Supabase migrations, not prisma db push,
# because the Supabase schema has cross-schema references (auth.users)
# that prisma db push cannot introspect.

exec node dist/index.js
