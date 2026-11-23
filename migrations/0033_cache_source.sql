-- Rattache chaque légende mise en cache à sa source pour la retirer à la suppression.
-- Les entrées antérieures ne portent pas leur source et sont effacées pour clore l'écart RGPD.
DELETE FROM cache_modeles;
ALTER TABLE cache_modeles ADD COLUMN source_id TEXT;
CREATE INDEX cache_modeles_source ON cache_modeles (source_id) WHERE source_id IS NOT NULL;
