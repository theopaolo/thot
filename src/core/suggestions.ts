import type { DatabaseSync } from "node:sqlite";
import { type Modeles, PanneModele } from "./modeles.ts";
import type { FiltreRecherche } from "./recherche.ts";
import { demander, profilSources } from "./reponse.ts";
import type { Profil } from "./profils.ts";

/** Un support que l'élève n'a pas sous les yeux: l'extrait, une vidéo, ou une image montrée par un démonstratif. */
const RENVOI =
  /\b(extraits?|(selon|dans|d'après|d’après) (le|ce|la|cette) (texte|document|documentaire|passage|vid[eé]o)|(ce|du) (texte|document|documentaire)|ce passage|(cette|de la) vid[eé]o|(ce|cet|cette|ces) (motifs?|portraits?|tableaux?|photos?|peintures?|affiches?|dessins?|illustrations?|(?:œ|oe)uvres?|images?)|l['’]image)\b/i;
/** « le motif » ou « du plafond » seul renvoie à une image absente, « le motif floral de William Morris » nomme son sujet. */
const MOTIF = /\b((le|du|au) (motif|plafond|portrait|tableau|dessin)|de la photo|l['’]affiche)\b/i;

/** Une question qui renvoie à un support que l'élève n'a pas sous les yeux. */
export const renvoie = (q: string) =>
  RENVOI.test(q) || (MOTIF.test(q) && !/\p{Lu}/u.test(q.slice(1)));

/** Le temps laissé au reclasseur : la page d'un refus et son flux attendent ce calcul. */
export const DELAI_PROCHES_MS = 2000;
/**
 * Les candidates envoyées au reclasseur, deux fois les passages d'une recherche.
 * ponytail: au-delà, les premières de la liste, que l'appelant donne dans un ordre tiré au sort.
 * Un tri lexical avant le reclasseur si un périmètre porte beaucoup plus de questions.
 */
export const MAX_CANDIDATES = 40;

/**
 * Les `n` questions que le reclasseur juge proches de `question`, au-dessus du seuil de recherche.
 * Sans reclasseur, aucune: un refus suivi de questions sans rapport induit en erreur. `null` dit
 * que le reclasseur est en panne ou n'a pas répondu dans le délai, une liste vide que rien n'est
 * proche.
 */
export async function questionsProches(
  modeles: Modeles,
  question: string,
  candidates: string[],
  seuil: number,
  n = 3,
): Promise<string[] | null> {
  if (!candidates.length) return [];
  candidates = candidates.slice(0, MAX_CANDIDATES);
  const signal = AbortSignal.timeout(DELAI_PROCHES_MS);
  try {
    return (await modeles.reclasser(question, candidates, signal))
      .filter((r) => r.score >= seuil)
      .sort((a, b) => b.score - a.score)
      .slice(0, n)
      .map((r) => candidates[r.index]);
  } catch (e) {
    if (e instanceof PanneModele || signal.aborted) return null;
    throw e;
  }
}

// Le texte d'arts appliqués est celui que mesurent `evaluation/resultats/ml4-*`.
const CONSIGNE_ARTS = `Voici un extrait d'un cours de lycee.

Ecris deux questions qu'un eleve de Terminale pourrait poser, dont la reponse se trouve
dans cet extrait et seulement dans cet extrait. Questions courtes, 6 a 15 mots, en
francais simple, comme un eleve les poserait. Une question porte sur une idee, une cause
ou une oeuvre, jamais sur un detail de mise en page. L'eleve ne voit pas l'extrait :
une question nomme l'œuvre ou l'artiste si elle porte sur une image ou un motif. Elle ne
mentionne jamais « l'extrait », « le texte », « le document » ou « le passage ».

Rends uniquement un objet JSON : {"questions": ["...", "..."]}`;
const CONSIGNE: Record<Profil, string> = {
  "arts-appliques": CONSIGNE_ARTS,
  general: CONSIGNE_ARTS.replace("d'un cours de lycee", "d'une ressource pour apprendre")
    .replace("qu'un eleve de Terminale", "qu'une personne qui apprend")
    .replace("ou une oeuvre, jamais", "ou un objet, jamais")
    .replace("nomme l'œuvre ou l'artiste si", "nomme son sujet si"),
};

/**
 * Propose des questions sur un passage, puis ne garde que celles auxquelles la chaîne de réponse
 * répond avec des citations vérifiées tirées de la même source.
 */
export async function questionsVerifiees(
  db: DatabaseSync,
  modeles: Modeles,
  passage: { source_id: string; titre: string; texte: string },
  filtre: FiltreRecherche,
  seuil: number,
): Promise<{ question: string; modele: string }[]> {
  const { texte, modele } = await modeles.generer([
    { role: "system", content: CONSIGNE[profilSources(db, [passage.source_id])] },
    { role: "user", content: `${passage.titre}\n\n${passage.texte}` },
  ]);
  let questions: unknown;
  try {
    questions = JSON.parse(texte.slice(texte.indexOf("{"), texte.lastIndexOf("}") + 1)).questions;
  } catch {
    return [];
  }
  if (!Array.isArray(questions)) return [];
  const gardees = [];
  for (const q of questions
    .filter((q): q is string => typeof q === "string" && q.trim().endsWith("?") && !renvoie(q))
    .slice(0, 2)) {
    const { resultat, journal } = await demander(db, modeles, q.trim(), filtre, seuil);
    // Une réponse sans reclasseur n'a pas passé le même filtre: aucune suggestion n'en sort.
    if (journal.reclasseur_indisponible) {
      throw new PanneModele(String(journal.reclasseur_indisponible));
    }
    if (
      resultat.etat === "answered" &&
      resultat.affirmations.some((a) => a.source_id === passage.source_id)
    ) {
      gardees.push({ question: q.trim(), modele });
    }
  }
  return gardees;
}
