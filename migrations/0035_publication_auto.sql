-- Un dépôt web certifie automatiquement sa source dès la fin d'une extraction sans avertissement,
-- sauf si l'enseignant demande à relire avant de certifier. L'import CLI et les réextractions
-- gardent 0.
ALTER TABLE ingestion_jobs ADD COLUMN publier_auto INTEGER NOT NULL DEFAULT 0 CHECK (publier_auto IN (0, 1));
