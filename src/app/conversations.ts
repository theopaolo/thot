import { actualiserResultat, type Resultat } from "../core/reponse.ts";
import {
  FILTRE_ACCES,
  filtreAcces,
  filtreCitable,
  type Lecteur,
  type Perimetre,
  parametresAcces,
} from "./acces.ts";
import { type Compte, lecteur } from "./comptes.ts";
import { type Db, maintenant, transaction } from "./db.ts";
import { nomTheme, type Scope } from "./domaines.ts";
import { chunksSource } from "./ingestion.ts";

// Une conversation et ses échanges appartiennent à un compte : chaque fonction reçoit le compte
// et ne lit ni n'écrit rien d'un autre. Un identifiant d'un autre compte vaut un identifiant
// inconnu.

export type Conversation = Scope & { id: string; titre: string; archivee_le: string | null };
export type Echange = Scope & {
  id: string;
  question: string;
  etat: string;
  etape: string | null;
  /** le résultat relu avec les droits actuels du compte */
  resultat: Resultat | null;
  avis: string | null;
};
export type Resume = Scope & {
  id: string;
  titre: string;
  active_le: string;
  etat: string | null;
  nouvelle: number;
};
/** Ce qu'une écriture refuse. */
export type Refus = "introuvable" | "archivee" | "en_cours" | "quota";

/**
 * Les questions qu'un compte met en file en une heure. Une séance de classe en pose bien moins :
 * la limite arrête un script ou un onglet qui boucle, pas un élève.
 */
export const MAX_QUESTIONS_HEURE = 60;

export const ARRETEE: Resultat = { etat: "failed", code: "CANCELLED", message: "Réponse arrêtée." };

export const memePerimetre = (a: Scope, b: Scope) =>
  a.matiere_id === b.matiere_id &&
  a.cours_id === b.cours_id &&
  a.theme_id === b.theme_id &&
  a.matieres === b.matieres;

// La relecture d'une réponse revérifie ses preuves avec les droits de `p`, dans la révision
// qu'elle cite. `chunksSource` garde en mémoire le découpage des anciennes révisions ; `echanges`
// mémoïse aussi les métadonnées par `(sourceId, revision)` le temps d'un affichage.
export const resultatActuel = (
  db: Db,
  resultat: Resultat,
  p: Perimetre,
  ancienne = (id: string, n: number) => chunksSource(db, id, n),
) => actualiserResultat(db, resultat, filtreCitable(db, p), ancienne);

const relu = (
  db: Db,
  compte: Compte,
  texte: string,
  ancienne?: (id: string, n: number) => ReturnType<typeof chunksSource>,
) => resultatActuel(db, JSON.parse(texte), { lecteur: lecteur(compte) }, ancienne);

export const conversationDe = (db: Db, compte: Compte, id: string) =>
  db.prepare("SELECT * FROM conversations WHERE id = ? AND compte_id = ?").get(id, compte.id) as
    | Conversation
    | undefined;

export const derniereOuverte = (db: Db, compte: Compte) =>
  db
    .prepare(
      `SELECT * FROM conversations WHERE compte_id = ? AND archivee_le IS NULL
       ORDER BY active_le DESC, rowid DESC LIMIT 1`,
    )
    .get(compte.id) as Conversation | undefined;

/** Le périmètre de la conversation la plus récente, même archivée. */
export const dernierPerimetre = (db: Db, compte: Compte) =>
  db
    .prepare(
      `SELECT matiere_id, cours_id, theme_id, matieres FROM conversations
       WHERE compte_id = ? ORDER BY active_le DESC, rowid DESC LIMIT 1`,
    )
    .get(compte.id) as Scope | undefined;

// L'état du dernier échange, et une réponse terminée que l'élève n'a pas encore ouverte.
const ETAT = `(SELECT etat FROM messages WHERE conversation_id = v.id ORDER BY rang DESC LIMIT 1) AS etat,
  EXISTS (SELECT 1 FROM messages WHERE conversation_id = v.id AND nouvelle) AS nouvelle`;

/**
 * Les conversations du compte, archivées ou non, les plus récentes d'abord. `q` cherche dans le
 * titre et les questions, ses jokers LIKE neutralisés. Sans `toutes`, 50 au plus.
 */
export function lister(db: Db, compte: Compte, archivees: boolean, toutes: boolean, q = "") {
  const motif = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const lignes = db
    .prepare(
      `SELECT id, titre, matiere_id, cours_id, theme_id, matieres, active_le, ${ETAT}
       FROM conversations v WHERE compte_id = ? AND (archivee_le IS NOT NULL) = ?
       AND (? = '' OR titre LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m
         WHERE m.conversation_id = v.id AND m.question LIKE ? ESCAPE '\\'))
       ORDER BY active_le DESC, rowid DESC LIMIT ?`,
    )
    .all(compte.id, archivees ? 1 : 0, q, motif, motif, toutes ? -1 : 51) as Resume[];
  return { lignes: toutes ? lignes : lignes.slice(0, 50), plus: !toutes && lignes.length > 50 };
}

/** L'état du dernier échange d'une conversation, que la liste suit. */
export const etatDe = (db: Db, compte: Compte, id: string) =>
  db
    .prepare(`SELECT id, ${ETAT} FROM conversations v WHERE id = ? AND compte_id = ?`)
    .get(id, compte.id) as Pick<Resume, "id" | "etat" | "nouvelle"> | undefined;

export const nombreArchivees = (db: Db, compte: Compte) =>
  db
    .prepare(
      "SELECT count(*) AS n FROM conversations WHERE compte_id = ? AND archivee_le IS NOT NULL",
    )
    .get(compte.id)!.n as number;

/** Les échanges d'une conversation dans l'ordre, chacun avec son résultat relu. */
export function echanges(db: Db, compte: Compte, conversationId: string): Echange[] {
  const lignes = db
    .prepare(
      `SELECT id, question, etat, etape, resultat, avis, matiere_id, cours_id, theme_id, matieres
       FROM messages WHERE conversation_id = ? AND compte_id = ? ORDER BY rang`,
    )
    .all(conversationId, compte.id) as (Echange & { resultat: string | null })[];
  const anciennes = new Map<string, ReturnType<typeof chunksSource>>();
  const lireAncienne = (id: string, n: number) => {
    const cle = `${id}:${n}`;
    let c = anciennes.get(cle);
    if (!c) anciennes.set(cle, (c = chunksSource(db, id, n)));
    return c;
  };
  return lignes.map((m) => {
    if (!m.resultat) return { ...m, resultat: null };
    const r = relu(db, compte, m.resultat, lireAncienne);
    return { ...m, etat: r.etat, resultat: r };
  });
}

export function echange(db: Db, compte: Compte, id: string): Echange | undefined {
  const m = db
    .prepare(
      `SELECT id, question, etat, etape, resultat, avis, matiere_id, cours_id, theme_id, matieres
       FROM messages WHERE id = ? AND compte_id = ?`,
    )
    .get(id, compte.id) as (Echange & { resultat: string | null }) | undefined;
  return m && { ...m, resultat: m.resultat ? relu(db, compte, m.resultat) : null };
}

/** Le périmètre enregistré sur un échange, pour proposer des questions proches. */
export const perimetreEchange = (db: Db, id: string) =>
  db
    .prepare("SELECT matiere_id, cours_id, theme_id, matieres FROM messages WHERE id = ?")
    .get(id) as Scope | undefined;

/** L'échange déjà créé par un envoi de même clé. */
export const echangeParCle = (db: Db, compte: Compte, cle: string) =>
  db
    .prepare("SELECT id, conversation_id, question FROM messages WHERE compte_id = ? AND cle = ?")
    .get(compte.id, cle) as { id: string; conversation_id: string; question: string } | undefined;

// Une réponse ouverte n'est plus annoncée comme nouvelle.
export const conversationLue = (db: Db, compte: Compte, id: string) =>
  db
    .prepare("UPDATE messages SET nouvelle = 0 WHERE conversation_id = ? AND compte_id = ?")
    .run(id, compte.id);
export const echangeLu = (db: Db, compte: Compte, id: string) =>
  db.prepare("UPDATE messages SET nouvelle = 0 WHERE id = ? AND compte_id = ?").run(id, compte.id);

/** Le dernier titre enregistré l'emporte : un titre ne justifie pas un conflit. */
export const renommer = (db: Db, compte: Compte, id: string, titre: string) =>
  db
    .prepare("UPDATE conversations SET titre = ? WHERE id = ? AND compte_id = ?")
    .run(titre, id, compte.id).changes > 0;

export const archiver = (db: Db, compte: Compte, id: string, archivee: boolean) =>
  db
    .prepare("UPDATE conversations SET archivee_le = ? WHERE id = ? AND compte_id = ?")
    .run(archivee ? maintenant() : null, id, compte.id).changes > 0;

const refusEcriture = (conv: Conversation | undefined): Refus | undefined =>
  !conv ? "introuvable" : conv.archivee_le ? "archivee" : undefined;

/** Le nouveau périmètre vaut pour les questions suivantes. Les échanges passés gardent le leur. */
export const changerPerimetre = (db: Db, compte: Compte, id: string, p: Scope) =>
  transaction(db, () => {
    const refus = refusEcriture(conversationDe(db, compte, id));
    if (refus) return refus;
    db.prepare(
      "UPDATE conversations SET matiere_id = ?, cours_id = ?, theme_id = ?, matieres = ? WHERE id = ?",
    ).run(p.matiere_id, p.cours_id, p.theme_id, p.matieres ?? "", id);
  });

/**
 * Une question attend la boucle de réponses, ou sa réponse tourne. La boucle compte sur une
 * seule réponse en file par conversation pour garder l'ordre des tours : les écritures qui en
 * ajoutent une le vérifient dans leur transaction.
 */
const reponseEnCours = (db: Db, conversationId: string) =>
  !!db
    .prepare(
      "SELECT 1 FROM messages WHERE conversation_id = ? AND etat IN ('en_attente', 'en_cours')",
    )
    .get(conversationId);

/**
 * L'instant, en millisecondes, où le compte pourra remettre une question en file, s'il a atteint
 * `MAX_QUESTIONS_HEURE` : une heure après la plus ancienne des questions comptées.
 * ponytail: une relance ne crée pas de ligne. La limite la refuse mais ne la compte pas, et un
 * compte sous la limite relance un même échec sans borne. Une colonne de relances si cela arrive.
 */
export const finQuota = (db: Db, compte: Compte) => {
  const ancienne = db
    .prepare(
      `SELECT cree_le FROM messages WHERE compte_id = ? AND cree_le > ?
       ORDER BY cree_le DESC LIMIT 1 OFFSET ?`,
    )
    .get(compte.id, maintenant(Date.now() - 3600_000), MAX_QUESTIONS_HEURE - 1);
  return ancienne && Date.parse(ancienne.cree_le as string) + 3600_000;
};

/**
 * Pose une question dans la conversation `conversation`, ou en ouvre une, titrée par la question,
 * dans `perimetre`. L'échange attend la boucle de réponses.
 */
export const poser = (
  db: Db,
  compte: Compte,
  q: { texte: string; cle: string | null; perimetre: Scope; conversation?: string },
): { conversation: string; echange: string } | Refus =>
  transaction(db, () => {
    const t = maintenant();
    let conversation = q.conversation;
    const p = q.perimetre;
    if (conversation) {
      const refus = refusEcriture(conversationDe(db, compte, conversation));
      if (refus) return refus;
      if (reponseEnCours(db, conversation)) return "en_cours";
    }
    if (finQuota(db, compte)) return "quota";
    if (conversation) {
      db.prepare("UPDATE conversations SET active_le = ? WHERE id = ?").run(t, conversation);
    } else {
      conversation = crypto.randomUUID();
      // Le titre reprend la question, coupée à 80 caractères sur une fin de mot.
      const ligne = q.texte.replace(/\s+/g, " ");
      const titre =
        ligne.length > 80
          ? ligne
              .slice(0, 81)
              .replace(/\s+\S*$/, "")
              .slice(0, 80)
          : ligne;
      db.prepare(
        `INSERT INTO conversations (id, compte_id, titre, matiere_id, cours_id, theme_id,
         matieres, active_le, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        conversation,
        compte.id,
        titre,
        p.matiere_id,
        p.cours_id,
        p.theme_id,
        p.matieres ?? "",
        t,
        t,
      );
    }
    const id = crypto.randomUUID();
    // Le journal garde l'heure de la demande : la boucle en tire le temps d'attente.
    db.prepare(
      `INSERT INTO messages (id, compte_id, conversation_id, rang, cle, question,
       matiere_id, cours_id, theme_id, matieres, etat, journal, cree_le, maj_le)
       VALUES (?, ?, ?, (SELECT coalesce(max(rang), 0) + 1 FROM messages WHERE conversation_id = ?),
       ?, ?, ?, ?, ?, ?, 'en_attente', json_object('demande_ms', ?), ?, ?)`,
    ).run(
      id,
      compte.id,
      conversation,
      conversation,
      q.cle,
      q.texte,
      p.matiere_id,
      p.cours_id,
      p.theme_id,
      p.matieres ?? "",
      Date.now(),
      t,
      t,
    );
    return { conversation, echange: id };
  });

/**
 * Remet en file un échange en échec, ou dont la réponse a perdu sa preuve. L'avis part avec la
 * réponse qu'il jugeait.
 */
export const relancer = (db: Db, compte: Compte, id: string): Refus | undefined =>
  transaction(db, () => {
    const m = db
      .prepare(
        `SELECT m.etat, m.resultat, m.conversation_id, v.archivee_le FROM messages m
         LEFT JOIN conversations v ON v.id = m.conversation_id WHERE m.id = ? AND m.compte_id = ?`,
      )
      .get(id, compte.id) as
      | { etat: string; resultat: string | null; conversation_id: string; archivee_le: string }
      | undefined;
    if (
      !m ||
      (m.etat !== "failed" && (!m.resultat || relu(db, compte, m.resultat).etat !== "failed"))
    )
      return "introuvable";
    if (m.archivee_le) return "archivee";
    if (reponseEnCours(db, m.conversation_id)) return "en_cours";
    if (finQuota(db, compte)) return "quota";
    const r = db
      .prepare(
        `UPDATE messages SET etat = 'en_attente', resultat = NULL, avis = NULL, generation_id = NULL,
         tentatives = 0, journal = json_object('demande_ms', ?), maj_le = ?
         WHERE id = ? AND compte_id = ? AND etat IN ('failed', 'answered', 'annule')`,
      )
      .run(Date.now(), maintenant(), id, compte.id);
    if (!r.changes) return "introuvable";
  });

/**
 * « Arrêter » : la question reste, sa réponse ne sera pas publiée et peut se relancer. Rend
 * `false` quand rien n'était en cours.
 */
export const arreter = (db: Db, compte: Compte, id: string) =>
  db
    .prepare(
      `UPDATE messages SET etat = 'annule', resultat = ?, etape = NULL, verrou_expire_le = NULL,
       generation_id = NULL, maj_le = ?
       WHERE id = ? AND compte_id = ? AND etat IN ('en_attente', 'en_cours')`,
    )
    .run(JSON.stringify(ARRETEE), maintenant(), id, compte.id).changes > 0;

/** Un avis ne porte que sur une réponse publiée. */
export const donnerAvis = (db: Db, compte: Compte, id: string, avis: string) =>
  db
    .prepare("UPDATE messages SET avis = ? WHERE id = ? AND compte_id = ? AND etat = 'answered'")
    .run(avis, id, compte.id).changes > 0;

export type QuestionDesEleves = {
  id: string;
  question: string;
  etat: string;
  code: string | null;
  avis: string | null;
  cree_le: string;
  nom: string;
  chapitre: string;
};

// Un enseignant lit les questions posées dans ses cours. Sans cours choisi, celles des élèves
// avec qui il partage un cours, ou de tout élève qui n'a aucun cours. Un administrateur lit tout.
// La liste et la page d'un échange passent par cette condition sur l'échange `m` et son élève `c`.
const QUESTION_LUE = `c.role = 'eleve' AND ($administrateur OR CASE
         WHEN m.cours_id != '' THEN m.cours_id IN (SELECT cours_id FROM membres_cours WHERE compte_id = $lecteur)
         WHEN m.theme_id != '' THEN EXISTS (SELECT 1 FROM themes t JOIN membres_cours mc
           ON mc.cours_id = t.cours_id WHERE t.id = m.theme_id AND mc.compte_id = $lecteur)
         WHEN m.matiere_id != '' THEN EXISTS (SELECT 1 FROM cours co JOIN membres_cours mc
           ON mc.cours_id = co.id WHERE co.matiere_id = m.matiere_id AND mc.compte_id = $lecteur)
         WHEN m.matieres != '' THEN EXISTS (SELECT 1 FROM cours co JOIN membres_cours mc
           ON mc.cours_id = co.id WHERE instr(',' || m.matieres || ',', ',' || co.matiere_id || ',')
           AND mc.compte_id = $lecteur)
         ELSE NOT EXISTS (SELECT 1 FROM membres_cours WHERE compte_id = m.compte_id)
           OR EXISTS (SELECT 1 FROM membres_cours moi JOIN membres_cours lui
             ON lui.cours_id = moi.cours_id WHERE moi.compte_id = $lecteur AND lui.compte_id = m.compte_id)
         END)`;

export const questionsDesEleves = (db: Db, l: Lecteur, limite?: number) =>
  db
    .prepare(
      `SELECT m.id, m.question, m.etat, m.avis, m.cree_le, c.nom,
         json_extract(m.resultat, '$.code') AS code,
         coalesce((SELECT nom FROM themes WHERE id = m.theme_id), ${nomTheme("s")},
           ${nomTheme("s2")}, '') AS chapitre
       FROM messages m JOIN comptes c ON c.id = m.compte_id
       LEFT JOIN sources s ON s.id = json_extract(m.resultat, '$.affirmations[0].source_id')
         AND ${FILTRE_ACCES}
       LEFT JOIN sources s2 ON s2.id = json_extract(m.journal, '$.candidats[0].source_id')
         AND ${filtreAcces("s2")}
       WHERE ${QUESTION_LUE}
       ORDER BY (m.etat = 'out_of_corpus') DESC, (m.avis = 'faux') DESC, m.cree_le DESC
       LIMIT $limite`,
    )
    .all({ ...parametresAcces(l), limite: limite ?? -1 }) as QuestionDesEleves[];

export type ResumeQuestions = {
  total: number;
  semaine: number;
  sansReponse: number;
  dernieres: Pick<QuestionDesEleves, "id" | "question" | "etat" | "nom">[];
};

/**
 * Synthèse pour l'en-tête de la bibliothèque : compte de la semaine et trois dernières questions,
 * sans charger ni joindre tous les échanges de l'instance.
 */
export function resumeQuestionsDesEleves(
  db: Db,
  l: Lecteur,
  maintenantMs = Date.now(),
): ResumeQuestions {
  const acces = parametresAcces(l);
  const semaine = maintenant(maintenantMs - 7 * 86_400_000);
  const comptes = db
    .prepare(
      `SELECT count(*) AS total,
         count(*) FILTER (WHERE m.cree_le >= $semaine) AS semaine,
         count(*) FILTER (WHERE m.cree_le >= $semaine AND m.etat = 'out_of_corpus') AS sans_reponse
       FROM messages m JOIN comptes c ON c.id = m.compte_id
       WHERE ${QUESTION_LUE}`,
    )
    .get({ administrateur: acces.administrateur, lecteur: acces.lecteur, semaine }) as {
    total: number;
    semaine: number;
    sans_reponse: number;
  };
  const dernieres = comptes.total
    ? (db
        .prepare(
          `SELECT m.id, m.question, m.etat, c.nom
           FROM messages m JOIN comptes c ON c.id = m.compte_id
           WHERE ${QUESTION_LUE}
           ORDER BY m.cree_le DESC, m.rowid DESC LIMIT 3`,
        )
        .all({ administrateur: acces.administrateur, lecteur: acces.lecteur }) as Pick<
        QuestionDesEleves,
        "id" | "question" | "etat" | "nom"
      >[])
    : [];
  return {
    total: comptes.total,
    semaine: comptes.semaine,
    sansReponse: comptes.sans_reponse,
    dernieres,
  };
}

/**
 * Un échange de `questionsDesEleves`, sans sa conversation : ni son titre ni ses autres échanges.
 * La réponse se relit avec les droits de l'enseignant, qui ne voit que les passages qu'il lit.
 */
export function questionDesEleves(db: Db, compte: Compte, id: string) {
  const acces = parametresAcces(lecteur(compte));
  const m = db
    .prepare(
      `SELECT m.id, m.question, m.etat, m.avis, m.cree_le, m.resultat, c.nom,
         m.matiere_id, m.cours_id, m.theme_id, m.matieres
       FROM messages m JOIN comptes c ON c.id = m.compte_id
       WHERE m.id = $id AND ${QUESTION_LUE}`,
    )
    .get({ administrateur: acces.administrateur, lecteur: acces.lecteur, id }) as
    | (Omit<QuestionDesEleves, "code" | "chapitre"> & Scope & { resultat: string | null })
    | undefined;
  return m && { ...m, resultat: m.resultat ? relu(db, compte, m.resultat) : null };
}
