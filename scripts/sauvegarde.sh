#!/usr/bin/env bash
# Sauvegarde nocturne (§4) : copie complète de la base (documents PDF compris) dans $BACKUP_DIR,
# un fichier par jour, gardés $BACKUP_KEEP_DAYS jours ; la date de la dernière sauvegarde est inscrite
# dans la base (visible sur le tableau de bord de l'administrateur).
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL requis}"
BACKUP_DIR="${BACKUP_DIR:-/sauvegardes}"
KEEP="${BACKUP_KEEP_DAYS:-30}"
mkdir -p "$BACKUP_DIR"
f="$BACKUP_DIR/cmdpro-$(date +%Y-%m-%d_%H%M).dump"
pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" --file="$f.part"
mv "$f.part" "$f"
# Anciennes sauvegardes (au-delà de $KEEP jours) : retirées une par une, uniquement les fichiers cmdpro-*.dump
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'cmdpro-*.dump' -mtime +"$KEEP" -delete
size=$(stat -c %s "$f")
psql "$DATABASE_URL" -q -c "INSERT INTO \"Setting\" (key, value, \"updatedAt\") VALUES ('backup.last', json_build_object('at', now(), 'file', '$(basename "$f")', 'bytes', $size)::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, \"updatedAt\" = now()"
echo "Sauvegarde terminée : $f ($size octets)"
