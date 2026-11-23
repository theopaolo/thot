import { type FiltreRecherche, lireChunkFiltre, revisionFiltre } from "../core/recherche.ts";
import type { Db } from "./db.ts";

export type Lecteur = { id: string; enseignant: boolean; administrateur: boolean };

export type Perimetre = {
  matiereId?: string;
  /** comparaison : deux matières ou plus, qui remplacent `matiereId` */
  matieres?: string[];
  coursId?: string;
  themeId?: string;
  sourceId?: string;
  /** explication d'une activité : les sources choisies, qui remplacent `sourceId` */
  sources?: string[];
  /** recherche de la bibliothèque: toute source lisible, même hors des preuves de réponse */
  bibliotheque?: boolean;
  /** null : vue système des sources publiées, tous cours confondus */
  lecteur: Lecteur | null;
};

/** Matières comparées au plus : une colonne de tableau et un des cinq extraits chacune. */
export const MAX_MATIERES = 4;

/**
 * Sources lisibles par le lecteur. Un administrateur lit tout, chacun ses propres sources. Une
 * source partagée ou publiée se lit par les membres de ses cours, ou par tous si elle n'a pas de
 * cours. Avec un lecteur null, le système voit ce qui est publié aux élèves, tous cours confondus.
 * Un élève, comme le système, ne lit que les sources certifiées.
 */
export const filtreAcces = (s = "s") =>
  `(($enseignant OR ${s}.statut = 'certifiee') AND ($administrateur OR ${s}.proprietaire_id = $lecteur
  OR ((${s}.audience = 'eleves' OR ($enseignant AND ${s}.audience = 'collegues'))
    AND ($systeme OR NOT EXISTS (SELECT 1 FROM source_cours sc WHERE sc.source_id = ${s}.id)
      OR EXISTS (SELECT 1 FROM source_cours sc JOIN membres_cours mc ON mc.cours_id = sc.cours_id
        WHERE sc.source_id = ${s}.id AND mc.compte_id = $lecteur)))))`;

export const FILTRE_ACCES = filtreAcces();

export const parametresAcces = (l: Lecteur | null) => ({
  administrateur: l?.administrateur ? 1 : 0,
  lecteur: l?.id ?? "",
  enseignant: l?.enseignant ? 1 : 0,
  systeme: l ? 0 : 1,
});

/** Les matières passent en liste JSON : une seule, ou celles d'une comparaison. */
export const FILTRE_DOMAINE = `(($matieres = '' AND $cours = '' AND $theme = '')
  OR ($matieres != '' AND $cours = '' AND $theme = '' AND s.matiere_id IN (SELECT value FROM json_each($matieres)))
  OR EXISTS (SELECT 1 FROM source_cours sc JOIN cours co ON co.id = sc.cours_id
    WHERE sc.source_id = s.id AND ($matieres = '' OR co.matiere_id IN (SELECT value FROM json_each($matieres)))
      AND ($cours = '' OR sc.cours_id = $cours) AND ($theme = '' OR sc.theme_id = $theme)))`;

export const parametresDomaine = (p: Perimetre) => {
  const ids = p.matieres?.length ? p.matieres : p.matiereId ? [p.matiereId] : [];
  return {
    matieres: ids.length ? JSON.stringify(ids) : "",
    cours: p.coursId ?? "",
    theme: p.themeId ?? "",
  };
};

/** `sourceId` ou `sources`, en liste JSON. Vide : toutes les sources. */
const FILTRE_SOURCES = "($sources = '' OR s.id IN (SELECT value FROM json_each($sources)))";
const parametresSources = (p: Perimetre) => {
  const ids = p.sources ?? (p.sourceId ? [p.sourceId] : []);
  return { sources: ids.length ? JSON.stringify(ids) : "" };
};

/** Une source que le périmètre peut citer: certifiée, lisible par son lecteur, dans son domaine. */
export const CITABLE = `s.statut = 'certifiee' AND ${FILTRE_ACCES}
  AND ($bibliotheque OR s.reponses = 1) AND ${FILTRE_SOURCES} AND ${FILTRE_DOMAINE}`;

export const parametresCitable = (p: Perimetre) => ({
  bibliotheque: p.bibliotheque ? 1 : 0,
  ...parametresAcces(p.lecteur),
  ...parametresSources(p),
  ...parametresDomaine(p),
});

/** Une source que le lecteur peut lire, sans statut imposé à l'enseignant: bibliothèque, images. */
export const LISIBLE = FILTRE_ACCES;
export const parametresLisible = (l: Lecteur | null) => parametresAcces(l);

/** Traduit un périmètre applicatif en filtre générique pour la recherche et la vérification. */
export function filtreCitable(db: Db, p: Perimetre): FiltreRecherche {
  const base = { sql: CITABLE, params: parametresCitable(p) };
  if ((p.matieres?.length ?? 0) <= 1) return base;
  const matieres = db
    .prepare(
      "SELECT id, nom FROM matieres WHERE id IN (SELECT value FROM json_each(?)) ORDER BY nom",
    )
    .all(JSON.stringify(p.matieres)) as { id: string; nom: string }[];
  return {
    ...base,
    groupes: matieres.map((m) => ({
      nom: m.nom,
      sql: CITABLE,
      params: parametresCitable({ ...p, matieres: [m.id] }),
    })),
  };
}

/** Vrai si le périmètre contient une source citable, ou seulement lisible avec `bibliotheque`. */
export const offreSourceLisible = (db: Db, p: Perimetre) =>
  db.prepare(`SELECT 1 FROM sources s WHERE ${CITABLE} LIMIT 1`).get(parametresCitable(p)) !==
  undefined;

export const lireChunk = (db: Db, sourceId: string, id: string, p: Perimetre) =>
  lireChunkFiltre(db, sourceId, id, { sql: CITABLE, params: parametresCitable(p) });

/** La révision servie d'une source que le périmètre peut citer, sinon `undefined`. */
export const revisionCitable = (db: Db, sourceId: string, p: Perimetre) =>
  revisionFiltre(db, sourceId, { sql: CITABLE, params: parametresCitable(p) });
