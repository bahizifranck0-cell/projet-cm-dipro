-- §13 : instantané des données de démonstration pour la remise à zéro par l'administrateur (jamais synchronisé),
-- découpé en paquets de lignes.
CREATE TABLE "DemoSnapshot" (
    "table" TEXT NOT NULL,
    "part" INTEGER NOT NULL,
    "rows" JSONB NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DemoSnapshot_pkey" PRIMARY KEY ("table","part")
);

-- Les fichiers (PDF) ne passent pas par la file d'envoi : ils sont lourds et seront synchronisés à part.
-- La file ne garde que les données ; les copies de fichiers déjà en file sont retirées.
DROP TRIGGER IF EXISTS sync_capture ON "StoredFile";
DELETE FROM "SyncOutbox" WHERE "tableName" = 'StoredFile';
