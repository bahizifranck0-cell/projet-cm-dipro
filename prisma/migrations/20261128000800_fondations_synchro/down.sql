-- Annulation des fondations de synchronisation (à n'utiliser qu'en dernier recours).
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT event_object_table FROM information_schema.triggers WHERE trigger_name = 'sync_capture' LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS sync_capture ON %I', t);
  END LOOP;
END $$;
DROP FUNCTION IF EXISTS cmdpro_sync_capture();
DROP TABLE IF EXISTS "SyncOutbox", "SyncState", "SyncConflict", "PatientTimelineEntry";
DROP TYPE IF EXISTS "TimelineType", "TimelineAudience";
-- Les colonnes createdAt / updatedAt / createdById / origin / syncId ajoutées restent (sans effet).
