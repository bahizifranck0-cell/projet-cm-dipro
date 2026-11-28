-- Étape 7 (§7) : prix par nuit selon la chambre ; les nuits sont facturées à la sortie.
ALTER TABLE "Room" ADD COLUMN     "currency" "Currency" NOT NULL DEFAULT 'USD',
ADD COLUMN     "pricePerNight" DECIMAL(14,2);
