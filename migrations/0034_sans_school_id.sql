-- Une instance ne sert qu'un établissement : la colonne `school_id` n'a plus d'objet.
DROP INDEX sources_ecole_statut;
CREATE INDEX sources_statut ON sources (statut);
ALTER TABLE sources DROP COLUMN school_id;
ALTER TABLE chunks DROP COLUMN school_id;
ALTER TABLE instance DROP COLUMN school_id;
