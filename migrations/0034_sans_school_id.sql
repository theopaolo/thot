-- Une instance ne sert qu'un établissement : la colonne `school_id` n'a plus d'objet.
-- Refuse de supprimer la colonne si la base contient des sources de plusieurs établissements ou
-- d'un établissement autre que celui de `instance`, pour ne pas exposer de lignes masquées.
CREATE TEMP TABLE _verif_school_id (ecart INTEGER CHECK (ecart = 0));
INSERT INTO _verif_school_id
SELECT
  (SELECT count(DISTINCT school_id) FROM sources) > 1
  OR (
    EXISTS (SELECT 1 FROM instance)
    AND EXISTS (
      SELECT 1 FROM sources WHERE school_id != (SELECT school_id FROM instance LIMIT 1)
    )
  );
DROP TABLE _verif_school_id;

DROP INDEX sources_ecole_statut;
CREATE INDEX sources_statut ON sources (statut);
ALTER TABLE sources DROP COLUMN school_id;
ALTER TABLE chunks DROP COLUMN school_id;
ALTER TABLE instance DROP COLUMN school_id;
