#!/usr/bin/env bash
# Lance les tests de bout en bout sur une base de test vierge.
set -euo pipefail
export DATABASE_URL="${E2E_DATABASE_URL:-postgresql://cmdpro:cmdpro_dev@localhost:5432/cmdpro_e2e_test}"
export STORAGE_DIR="${E2E_STORAGE_DIR:-$(mktemp -d)}"
export CMDPRO_PATIENT_PORTAL=1 # le portail reste testé, même désactivé en production
export E2E_ADMIN_USER=superadmin E2E_ADMIN_PASS=AdminTest2026 COOKIE_SECURE=false
./scripts/test-db-reset.sh
CMDPRO_ADMIN_USERNAME=$E2E_ADMIN_USER CMDPRO_ADMIN_PASSWORD=$E2E_ADMIN_PASS npx tsx scripts/create-super-admin.ts
# Les anciens scénarios ouvrent des consultations sans paiement d'avance (le test « consultations » réactive la règle)
psql "$DATABASE_URL" -q -c "INSERT INTO \"Setting\" (key, value, \"updatedAt\") VALUES ('consultations.prepaymentRequired', 'false', now()) ON CONFLICT (key) DO UPDATE SET value = 'false'"
# Instance de démonstration (base séparée) pour le test du mode démo
export DEMO_DATABASE_URL="${E2E_DEMO_DATABASE_URL:-postgresql://cmdpro:cmdpro_dev@localhost:5432/cmdpro_demo_e2e}"
DEMO_NAME="${DEMO_DATABASE_URL##*/}"
# La démonstration (§13, ~1 min à générer) est gardée d'une exécution à l'autre ; E2E_DEMO_FRESH=1 la régénère.
if [ "${E2E_DEMO_FRESH:-}" = "1" ] || ! psql "${DEMO_DATABASE_URL%/*}/postgres" -tAc "SELECT 1 FROM pg_database WHERE datname='$DEMO_NAME'" | grep -q 1; then
  psql "${DEMO_DATABASE_URL%/*}/postgres" -q -c "DROP DATABASE IF EXISTS \"$DEMO_NAME\" WITH (FORCE);" -c "CREATE DATABASE \"$DEMO_NAME\";"
fi
DATABASE_URL="$DEMO_DATABASE_URL" npx prisma migrate deploy >/dev/null
DATABASE_URL="$DEMO_DATABASE_URL" CMDPRO_DATABASE_URL="$DEMO_DATABASE_URL" npx tsx scripts/seed.ts >/dev/null
DATABASE_URL="$DEMO_DATABASE_URL" CMDPRO_DATABASE_URL="$DEMO_DATABASE_URL" CMDPRO_DEMO=1 npx tsx scripts/demo-cdc.ts >/dev/null
npx next build >/dev/null
node --import tsx --test --test-concurrency=1 ${@:-tests/e2e/*.test.ts}
