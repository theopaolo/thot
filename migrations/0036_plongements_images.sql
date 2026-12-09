-- Plongements multimodaux d'images normalisés L2 (Float32Array). ON DELETE CASCADE purge les
-- vecteurs quand une image sort (suppression de source ou révision qui retire l'image), avec
-- `secure_delete` sur chaque connexion.
CREATE TABLE plongements_images (
    image_id TEXT PRIMARY KEY REFERENCES images (id) ON DELETE CASCADE,
    modele TEXT NOT NULL,
    dimensions INTEGER NOT NULL,
    vecteur BLOB NOT NULL
);

CREATE INDEX plongements_images_modele ON plongements_images (modele);
