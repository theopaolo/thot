import type { DatabaseSync } from "node:sqlite";
import type { FiltreSql } from "./recherche.ts";

export type ImageProche = {
  image_id: string;
  source_id: string;
  titre: string;
  section: string | null;
  similarite: number;
};

/**
 * Similarité sous laquelle une image n'est pas « visuellement proche », par modèle. Chaque modèle a
 * son échelle : voir `evaluation/README.md`. Un modèle sans seuil mesuré garde le classement seul.
 */
const SEUIL_PROCHE: Record<string, number> = { "google/gemini-embedding-2": 0.7 };

/** Normalise un vecteur en norme L2 unitaire. Lève si vide, non fini ou nul. */
export function normaliserL2(valeurs: ArrayLike<number>): Float32Array {
  if (!valeurs.length) throw new Error("Plongement vide.");
  let somme = 0;
  for (let i = 0; i < valeurs.length; i++) {
    const x = valeurs[i];
    if (typeof x !== "number" || !Number.isFinite(x)) {
      throw new Error("Plongement invalide : valeur non finie.");
    }
    somme += x * x;
  }
  const norme = Math.sqrt(somme);
  if (!norme) throw new Error("Plongement invalide : norme nulle.");
  return Float32Array.from(valeurs, (x) => x / norme);
}

export const encoderVecteur = (v: Float32Array) =>
  new Uint8Array(v.buffer, v.byteOffset, v.byteLength);

/** Un BLOB SQLite en Float32Array, copié si son décalage n'est pas aligné sur 4 octets. */
export function decoderVecteur(blob: Uint8Array): Float32Array {
  const b = blob.byteOffset % 4 ? blob.slice() : blob;
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
}

/** Produit scalaire, soit la similarité cosinus de deux vecteurs normalisés. */
export function produitScalaire(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** Enregistre ou remplace le plongement d'une image servie. `vecteur` est déjà normalisé. */
export function enregistrerPlongement(
  db: DatabaseSync,
  imageId: string,
  modele: string,
  vecteur: Float32Array,
) {
  db.prepare(
    `INSERT OR REPLACE INTO plongements_images (image_id, modele, dimensions, vecteur)
     VALUES (?, ?, ?, ?)`,
  ).run(imageId, modele, vecteur.length, encoderVecteur(vecteur));
}

const DEPUIS = `FROM plongements_images p
  JOIN images i ON i.id = p.image_id
  JOIN sources s ON s.id = i.source_id`;

/** Vrai si le périmètre contient au moins une image vectorisée par `modele`. */
export const aDesPlongements = (db: DatabaseSync, modele: string, filtre: FiltreSql) =>
  db
    .prepare(`SELECT 1 ${DEPUIS} WHERE p.modele = $plongement_modele AND ${filtre.sql} LIMIT 1`)
    .get({ ...filtre.params, plongement_modele: modele }) !== undefined;

/**
 * Les images du périmètre vectorisées par `modele`, de la plus proche de `cible` à la plus
 * lointaine. Le filtre d'accès s'applique en SQL : aucune image hors périmètre n'est lue.
 */
function classer(
  db: DatabaseSync,
  cible: Float32Array,
  modele: string,
  filtre: FiltreSql,
  /** checksum des images à écarter */
  exclu = "",
): ImageProche[] {
  const lignes = db
    .prepare(
      `SELECT p.image_id, i.source_id, s.titre, i.section, p.vecteur ${DEPUIS}
       WHERE p.modele = $plongement_modele AND p.dimensions = $plongement_dim
         AND i.checksum != $plongement_exclu AND ${filtre.sql}`,
    )
    .all({
      ...filtre.params,
      plongement_modele: modele,
      plongement_dim: cible.length,
      plongement_exclu: exclu,
    }) as (Omit<ImageProche, "similarite"> & { vecteur: Uint8Array })[];
  return lignes
    .map(({ vecteur, ...l }) => ({
      ...l,
      similarite: produitScalaire(cible, decoderVecteur(vecteur)),
    }))
    .sort((a, b) => b.similarite - a.similarite);
}

/** Les `limite` images du périmètre les plus proches d'une question vectorisée. */
export const chercherImagesParVecteur = (
  db: DatabaseSync,
  vecteur: Float32Array,
  modele: string,
  filtre: FiltreSql,
  limite: number,
) => classer(db, vecteur, modele, filtre).slice(0, limite);

/**
 * Une image par autre source du périmètre, des plus proches de `imageId` aux moins proches. Une
 * copie de l'image, déposée dans une autre source, n'apprend rien : elle est écartée. Rend vide si
 * `imageId` elle-même est hors périmètre ou n'a pas de vecteur de `modele`.
 */
export function imagesProches(
  db: DatabaseSync,
  imageId: string,
  modele: string,
  filtre: FiltreSql,
  limite = 4,
): ImageProche[] {
  const origine = db
    .prepare(
      `SELECT i.source_id, i.checksum, p.vecteur ${DEPUIS}
       WHERE p.image_id = $plongement_image AND p.modele = $plongement_modele AND ${filtre.sql}`,
    )
    .get({ ...filtre.params, plongement_image: imageId, plongement_modele: modele }) as
    | { source_id: string; checksum: string; vecteur: Uint8Array }
    | undefined;
  if (!origine) return [];
  const seuil = SEUIL_PROCHE[modele] ?? -1;
  const vues = new Set([origine.source_id]);
  return classer(db, decoderVecteur(origine.vecteur), modele, filtre, origine.checksum)
    .filter((c) => c.similarite >= seuil && !vues.has(c.source_id) && vues.add(c.source_id))
    .slice(0, limite);
}
