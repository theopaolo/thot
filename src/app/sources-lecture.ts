import type { Profil } from "../core/profils.ts";
import { imagesProches } from "../core/plongements.ts";
import {
  CITABLE,
  FILTRE_ACCES,
  type Lecteur,
  parametresAcces,
  parametresCitable,
} from "./acces.ts";
import { type Compte, filtreModification, parametresModification } from "./comptes.ts";
import { config } from "./config.ts";
import type { Db } from "./db.ts";
import type { Audience } from "./depot.ts";
import { type Affiliation, MES_COURS, mesCours, nomTheme } from "./domaines.ts";

// Le thème `t` d'une source `s`, pris dans un cours du lecteur : il ouvre la page et le
// périmètre de ce thème. Paramètres : `mesCours()`.
const THEME_LU = `LEFT JOIN themes t ON t.id = (SELECT sc.theme_id FROM source_cours sc
  WHERE sc.source_id = s.id AND sc.theme_id IS NOT NULL AND ${MES_COURS}
  ORDER BY sc.theme_id LIMIT 1)`;

/** Réponses admises au quiz: artiste et mouvement enregistrés, séparés par `|`. */
const QUIZ = `CASE WHEN s.profil = 'arts-appliques' THEN trim(coalesce(json_extract(s.metadonnees, '$.artiste'), '') || '|' ||
  coalesce(json_extract(s.metadonnees, '$.mouvement'), ''), '|') ELSE '' END AS quiz_reponse`;

/** Après la séance : l'ordre de lecture que l'enseignant donne, puis le titre. */
const ORDRE_LECTURE = `json_extract(s.metadonnees, '$.ordre') IS NULL,
  json_extract(s.metadonnees, '$.ordre'), s.titre`;

export type SourceLue = {
  id: string;
  titre: string;
  enseignant: string;
  profil?: Profil;
  matiere_id: string | null;
  langue?: string;
  metadonnees?: string;
  theme_id: string;
  theme: string;
  seance: string;
  date: string;
  revision: number;
};

export type SourceChapitre = {
  id: string;
  titre: string;
  seance: string;
  date: string;
  quiz_reponse: string;
  profil?: Profil;
  image_id: string | null;
  format?: string;
  ordre?: number | null;
};

export type SourceRecherche = {
  id: string;
  titre: string;
  profil?: Profil;
  theme_id: string;
  theme: string;
  date: string;
  image_id: string | null;
};

export type LigneSource = {
  id: string;
  titre: string;
  profil?: Profil;
  lot_id: string | null;
  theme: string | null;
  format: string;
  statut: string;
  audience?: Audience;
  modifiable?: number;
  etat: string;
  erreur: string | null;
  avertissements?: number;
  images_a_relire: number;
  revision_en_attente: number;
  images: number;
  legendes: number;
  image_id: string | null;
  ordre?: number | null;
};

export type SourceDetail = {
  id: string;
  titre: string;
  statut: string;
  format: string;
  fichier: string;
  statut_par: string | null;
  statut_le: string | null;
  enseignant: string;
  cree_le: string;
  profil?: Profil;
  matiere_id: string | null;
  langue?: string;
  audience: Audience;
  reponses: number;
  metadonnees: string;
  revision: number;
  proprietaire_id: string | null;
};

export type ImageSource = {
  id: string;
  legende: string | null;
  legende_statut: string;
  legende_origine: string | null;
  section?: string | null;
  modele: string | null;
};

/** Vrai si l'instance contient au moins une source déposée. */
export const aDesSources = (db: Db) => !!db.prepare("SELECT 1 FROM sources").get();

/** Les titres des sources demandées. */
export const titresSources = (db: Db, ids: string[]) =>
  db
    .prepare("SELECT id, titre FROM sources WHERE id IN (SELECT value FROM json_each(?))")
    .all(JSON.stringify(ids)) as { id: string; titre: string }[];

/** Une source certifiée que le lecteur peut lire, avec son thème dans ses cours. */
export const sourceCertifiee = (db: Db, id: string, l: Lecteur) =>
  db
    .prepare(
      `SELECT s.id, s.titre, s.enseignant, s.profil, s.matiere_id, s.langue, s.metadonnees, s.revision,
       coalesce(t.id, '') AS theme_id, coalesce(t.nom, '') AS theme,
       coalesce(json_extract(s.metadonnees, '$.seance'), '') AS seance,
       coalesce(json_extract(s.metadonnees, '$.date'), '') AS date
     FROM sources s ${THEME_LU}
     WHERE s.id = ? AND ${CITABLE}`,
    )
    .get(
      {
        ...parametresCitable({ lecteur: l, bibliotheque: true }),
        ...mesCours(l),
      },
      id,
    ) as SourceLue | undefined;

/** Toutes les sources certifiées lisibles pour l'accueil et les ressources élève. */
export const sourcesEleve = (db: Db, l: Lecteur) =>
  db
    .prepare(
      `SELECT id, titre, profil, format, coalesce(json_extract(metadonnees, '$.seance'), '') AS seance,
       coalesce(json_extract(metadonnees, '$.date'), '') AS date,
       json_extract(metadonnees, '$.ordre') AS ordre,
       ${QUIZ},
       (SELECT id FROM images WHERE source_id = s.id ORDER BY position LIMIT 1) AS image_id
     FROM sources s WHERE ${CITABLE}
     ORDER BY seance, ${ORDRE_LECTURE}`,
    )
    .all(parametresCitable({ lecteur: l, bibliotheque: true })) as SourceChapitre[];

/** Rattachements des sources dans les cours visibles du lecteur, avec matière, cours et thème. */
export const rattachementsVisibles = (db: Db, l: Lecteur) =>
  db
    .prepare(
      `SELECT sc.source_id, sc.cours_id, sc.theme_id, c.nom AS cours, t.nom AS theme,
       c.matiere_id, m.nom AS matiere
     FROM source_cours sc JOIN cours c ON c.id = sc.cours_id
     JOIN matieres m ON m.id = c.matiere_id LEFT JOIN themes t ON t.id = sc.theme_id
     WHERE ${MES_COURS}`,
    )
    .all(mesCours(l)) as {
    source_id: string;
    cours_id: string;
    theme_id: string | null;
    cours: string;
    theme: string | null;
    matiere_id: string;
    matiere: string;
  }[];

/** Nombre de sources lisibles en attente de relecture pour un enseignant. */
export const nombreARelire = (db: Db, l: Lecteur) =>
  db
    .prepare(`SELECT count(*) n FROM sources s WHERE ${FILTRE_ACCES} AND s.statut = 'a_relire'`)
    .get(parametresAcces(l))!.n as number;

/** Les sources d'un thème, ou sans `themeId` celles qui n'ont de thème dans aucun cours du lecteur. */
export const sourcesDuTheme = (db: Db, l: Lecteur, themeId: string) =>
  db
    .prepare(
      `SELECT s.id, s.titre, s.profil, coalesce(json_extract(s.metadonnees, '$.seance'), '') AS seance,
       coalesce(json_extract(s.metadonnees, '$.date'), '') AS date,
       ${QUIZ},
       (SELECT id FROM images WHERE source_id = s.id ORDER BY position LIMIT 1) AS image_id
     FROM sources s WHERE ${CITABLE}
       AND ($theme != '' OR NOT EXISTS (SELECT 1 FROM source_cours sc
         WHERE sc.source_id = s.id AND sc.theme_id IS NOT NULL AND ${MES_COURS}))
     ORDER BY seance = '', seance, ${ORDRE_LECTURE}`,
    )
    .all({
      ...parametresCitable({ lecteur: l, bibliotheque: true, themeId }),
      ...mesCours(l),
    }) as SourceChapitre[];

/** Le premier cours du lecteur qui rattache une source sans thème. */
export const coursDeLecture = (db: Db, l: Lecteur, sourceId: string) =>
  db
    .prepare(
      `SELECT c.id, c.nom FROM source_cours sc JOIN cours c ON c.id = sc.cours_id
       WHERE sc.source_id = $source AND ${MES_COURS} ORDER BY c.nom LIMIT 1`,
    )
    .get({ source: sourceId, ...mesCours(l) }) as { id: string; nom: string } | undefined;

/** Les sources rangées directement dans ce cours (sans thème), dans l'ordre de lecture. */
export const sourcesDuCours = (db: Db, l: Lecteur, coursId: string) =>
  db
    .prepare(
      `SELECT s.id, s.titre FROM sources s WHERE ${CITABLE}
       AND EXISTS (SELECT 1 FROM source_cours sc
         WHERE sc.source_id = s.id AND sc.cours_id = $cours AND sc.theme_id IS NULL)
       ORDER BY coalesce(json_extract(s.metadonnees, '$.seance'), '') = '',
         coalesce(json_extract(s.metadonnees, '$.seance'), ''), ${ORDRE_LECTURE}`,
    )
    .all(parametresCitable({ lecteur: l, bibliotheque: true, coursId })) as {
    id: string;
    titre: string;
  }[];

/** Les fiches de résultats de la recherche élève, filtrées par accès et certifiées. */
export const sourcesRecherche = (db: Db, l: Lecteur, ids: string[]) =>
  new Map(
    ids.length
      ? (
          db
            .prepare(
              `SELECT s.id, s.titre, s.profil, coalesce(t.id, '') AS theme_id, coalesce(t.nom, '') AS theme,
               coalesce(json_extract(s.metadonnees, '$.date'), '') AS date,
               (SELECT id FROM images WHERE source_id = s.id ORDER BY position LIMIT 1) AS image_id
             FROM sources s ${THEME_LU}
             WHERE s.id IN (SELECT value FROM json_each(?)) AND ${CITABLE}`,
            )
            .all(
              { ...parametresCitable({ lecteur: l, bibliotheque: true }), ...mesCours(l) },
              JSON.stringify(ids),
            ) as SourceRecherche[]
        ).map((s) => [s.id, s])
      : [],
  );

/** Les lignes de la bibliothèque enseignant, filtrées par accès, statut, thème et lot. */
export const lignesSources = (
  db: Db,
  compte: Compte,
  l: Lecteur,
  statut: string,
  theme: string,
  lot: string,
) =>
  db
    .prepare(
      `SELECT s.id, s.titre, s.profil, s.lot_id, ${nomTheme("s")} AS theme, s.format, s.statut,
       s.audience, coalesce(${filtreModification()}, 0) AS modifiable,
       j.etat, j.erreur, json_array_length(j.avertissements) AS avertissements,
       (SELECT count(*) FROM images i WHERE i.source_id = s.id AND i.legende_statut = 'unreviewed') AS images_a_relire,
       EXISTS (SELECT 1 FROM revisions r WHERE r.source_id = s.id AND r.n > s.revision) AS revision_en_attente,
       (SELECT count(*) FROM images i WHERE i.source_id = s.id) AS images,
       (SELECT count(legende) FROM images i WHERE i.source_id = s.id) AS legendes,
       (SELECT id FROM images WHERE source_id = s.id ORDER BY position LIMIT 1) AS image_id,
       json_extract(s.metadonnees, '$.ordre') AS ordre
     FROM sources s JOIN ingestion_jobs j ON j.source_id = s.id
     WHERE ${FILTRE_ACCES} AND (? = '' OR s.statut = ?)
       AND (? = '' OR theme = ?) AND (? = '' OR s.lot_id = ?)
     ORDER BY theme, s.titre`,
    )
    .all(
      { ...parametresModification(compte), ...parametresAcces(l) },
      statut,
      statut,
      theme,
      theme,
      lot,
      lot,
    ) as unknown as LigneSource[];

/** Les cours du lecteur auxquels chaque source est rattachée. */
export const coursDesSources = (db: Db, l: Lecteur) =>
  db
    .prepare(
      `SELECT sc.source_id, c.id, c.nom FROM source_cours sc JOIN cours c ON c.id = sc.cours_id
       WHERE ${MES_COURS} ORDER BY c.nom`,
    )
    .all(mesCours(l)) as { source_id: string; id: string; nom: string }[];

/** Les rattachements cours/thème dans les cours du lecteur, pour la vue dossiers. */
export const liensDesSources = (db: Db, l: Lecteur) =>
  db
    .prepare(
      `SELECT sc.source_id, sc.cours_id, sc.theme_id FROM source_cours sc WHERE ${MES_COURS}`,
    )
    .all(mesCours(l)) as { source_id: string; cours_id: string; theme_id: string | null }[];

/** Une source lisible par le compte (y compris en attente de relecture pour un enseignant). */
export const sourceLisible = (db: Db, id: string, l: Lecteur) =>
  db
    .prepare(`SELECT * FROM sources s WHERE s.id = ? AND ${FILTRE_ACCES}`)
    .get(parametresAcces(l), id) as SourceDetail | undefined;

export const travailSource = (db: Db, id: string) =>
  db
    .prepare(
      "SELECT etat, erreur, avertissements, publier_auto FROM ingestion_jobs WHERE source_id = ?",
    )
    .get(id) as
    | { etat: string; erreur: string | null; avertissements: string; publier_auto: number }
    | undefined;

export const affiliationsSource = (db: Db, id: string) =>
  db
    .prepare("SELECT cours_id, theme_id FROM source_cours WHERE source_id = ?")
    .all(id) as Affiliation[];

export const imagesSource = (db: Db, id: string) =>
  db
    .prepare("SELECT * FROM images WHERE source_id = ? ORDER BY position")
    .all(id) as unknown as ImageSource[];

/**
 * Les ressources visuellement proches de l'image `imageId` que le lecteur peut lire. Un élève ne
 * voit que des sources certifiées (`CITABLE`), un enseignant toutes celles qu'il lit.
 */
export function imagesVisuellementProches(
  db: Db,
  imageId: string,
  l: Lecteur,
  { limite = 4, certifiees = true } = {},
) {
  const modele = config.modeles.plongementImage;
  if (!modele) return [];
  const filtre = certifiees
    ? { sql: CITABLE, params: parametresCitable({ lecteur: l, bibliotheque: true }) }
    : { sql: FILTRE_ACCES, params: parametresAcces(l) };
  return imagesProches(db, imageId, modele, filtre, limite);
}
