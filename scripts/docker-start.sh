#!/usr/bin/env bash
# Démarrage du conteneur : la base est mise à jour avant que le serveur n'accepte des connexions.
set -euo pipefail
export CMDPRO_DATABASE_URL="$DATABASE_URL"
echo "▶ Migrations"; npx prisma migrate deploy
echo "▶ Permissions et rôles"; npx tsx scripts/seed.ts
echo "▶ Premier Super Administrateur (s'il n'en existe aucun)"; npx tsx scripts/bootstrap-admin.ts
npx tsx scripts/backfill-timeline.ts
if [ "${CMDPRO_DEMO:-}" = "1" ]; then echo "▶ Démonstration"; npx tsx scripts/demo-cdc.ts; fi
exec npx next start -p "${PORT:-3000}"
