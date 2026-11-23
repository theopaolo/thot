-- Rattache chaque légende mise en cache à sa source pour la retirer à la suppression.
ALTER TABLE cache_modeles ADD COLUMN source_id TEXT;
CREATE INDEX cache_modeles_source ON cache_modeles (source_id) WHERE source_id IS NOT NULL;
