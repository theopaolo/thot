import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import snowball from "snowball";
import { type Modeles, PanneModele } from "./modeles.ts";
import { aDesPlongements, chercherImagesParVecteur } from "./plongements.ts";
import { mots } from "./texte.ts";

/** Images rappelées par plongement, et délai au-delà duquel FTS5 répond seul. */
const TOP_K_VISUEL = 8;
const DELAI_PLONGEMENT_MS = 2_000;

const francais = snowball.newStemmer("french");
const anglais = snowball.newStemmer("english");

/**
 * Racines françaises, ou anglaises avec `enAnglais`. L'élision française est retirée à la main:
 * le Snowball npm date d'avant ce retrait.
 */
export const racines = (texte: string, enAnglais = false) =>
  mots(texte).map((m) =>
    enAnglais ? anglais.stem(m) : francais.stem(m.replace(/^(qu|[cdjlmnst])'/, "")),
  );

/** Une source se racinise en anglais si sa langue est l'anglais (`en`, `en-GB`…), sinon en français. */
export const estAnglais = (langue: unknown) => /^en(-|$)/i.test(String(langue ?? ""));

/** Titre d'un chunk : celui de la source, suivi de sa section quand elle le précise. */
export const titreChunk = (titreSource: string, section: string | null | undefined) =>
  section && section !== titreSource && section !== "Introduction"
    ? `${titreSource} : ${section}`
    : titreSource;

export type ChunkIndexe = {
  id: string;
  source_id: string;
  titre: string;
  debut: number;
  fin: number;
  /** tranche exacte de `document.txt`, seule base des offsets de citation */
  texte: string;
  /** texte de recherche: contexte, titre, texte, toutes les légendes */
  rappel: string;
  /** texte de preuve: texte et légendes certifiées seulement */
  preuve: string;
  /** révision de la source dont le chunk est tiré */
  revision: number;
};

/** `matieres` : en comparaison, les noms des groupes où le chunk a été trouvé. */
export type Candidat = ChunkIndexe & { rang_fts: number; score?: number; matieres?: string[] };

/** Condition SQL sur l'alias `sources s`, avec ses paramètres nommés. */
export type FiltreSql = {
  sql: string;
  params: Record<string, SQLInputValue>;
};

/**
 * Périmètre de recherche fourni par l'application. En comparaison, `groupes` donne le filtre de
 * chaque groupe nommé, qui se partage les 20 candidats FTS5 avant un seul reclassement.
 */
export type FiltreRecherche = FiltreSql & {
  groupes?: ({ nom: string } & FiltreSql)[];
};

export type Recherche = {
  candidats: Candidat[];
  retenus: Candidat[];
  score: number;
  horsCorpus: boolean;
  /** message de la panne du reclasseur: `retenus` suit alors l'ordre de FTS5 et `score` vaut 0 */
  panneReclasseur?: string;
  /** comparaison : les groupes sans extrait au-dessus du seuil */
  sansPassage?: string[];
  /** la question traduite, quand le périmètre contient une source anglaise */
  traduction?: string;
  /** message de la panne de traduction: les sources anglaises n'ont été cherchées qu'en français */
  panneTraduction?: string;
  /** message de la panne de plongement: la recherche a continué avec FTS5 seul */
  pannePlongement?: string;
};

export function retirerSource(db: DatabaseSync, sourceId: string) {
  db.prepare(
    "DELETE FROM chunks_fts WHERE rowid IN (SELECT n FROM chunks WHERE source_id = ?)",
  ).run(sourceId);
  db.prepare("DELETE FROM chunks WHERE source_id = ?").run(sourceId);
}

/**
 * Remplace les chunks d'une source dans l'index, racinisés dans la langue de la source. Appelé
 * dans une transaction.
 */
export function indexerSource(db: DatabaseSync, sourceId: string, chunks: ChunkIndexe[]) {
  retirerSource(db, sourceId);
  const enAnglais = estAnglais(
    db.prepare("SELECT langue FROM sources WHERE id = ?").get(sourceId)?.langue,
  );
  const ins = db.prepare(
    "INSERT INTO chunks (id, source_id, titre, debut, fin, texte, rappel, preuve, revision)" +
      " VALUES (:id, :source_id, :titre, :debut, :fin, :texte, :rappel, :preuve, :revision)",
  );
  const fts = db.prepare("INSERT INTO chunks_fts (rowid, titre, texte) VALUES (?, ?, ?)");
  for (const c of chunks) {
    const { lastInsertRowid } = ins.run(c);
    fts.run(
      lastInsertRowid,
      racines(c.titre, enAnglais).join(" "),
      racines(c.rappel, enAnglais).join(" "),
    );
  }
}

/** Le filtre contient-il une source en anglais ? */
const anglaisDans = (db: DatabaseSync, filtre: FiltreSql) =>
  db
    .prepare(
      `SELECT 1 FROM sources s WHERE ${filtre.sql} AND (s.langue = 'en' OR s.langue LIKE 'en-%') LIMIT 1`,
    )
    .get(filtre.params) !== undefined;

export const lireChunkFiltre = (
  db: DatabaseSync,
  sourceId: string,
  id: string,
  filtre: FiltreSql,
) =>
  db
    .prepare(
      `SELECT c.* FROM chunks c JOIN sources s ON s.id = c.source_id
     WHERE c.source_id = ? AND c.id = ? AND ${filtre.sql}`,
    )
    .get(filtre.params, sourceId, id) as ChunkIndexe | undefined;

/** La révision servie d'une source admise par le filtre, sinon `undefined`. */
export const revisionFiltre = (db: DatabaseSync, sourceId: string, filtre: FiltreSql) =>
  db
    .prepare(`SELECT s.revision FROM sources s WHERE s.id = ? AND ${filtre.sql}`)
    .get(filtre.params, sourceId)?.revision as number | undefined;

/**
 * Cherche les racines françaises de la question. Si le périmètre contient une source anglaise, ses
 * racines anglaises s'y ajoutent : la question ou sa traduction peut être dans l'une ou l'autre
 * langue.
 */
export function chercherFts(
  db: DatabaseSync,
  question: string,
  filtre: FiltreSql,
  k = 20,
): Candidat[] {
  const termes = [
    ...new Set([...racines(question), ...(anglaisDans(db, filtre) ? racines(question, true) : [])]),
  ];
  if (!termes.length) return [];
  // Le filtre de périmètre s'applique dans la même requête que le classement.
  const lignes = db
    .prepare(
      `SELECT c.* FROM chunks_fts f JOIN chunks c ON c.n = f.rowid
     JOIN sources s ON s.id = c.source_id
     WHERE chunks_fts MATCH ? AND ${filtre.sql}
     ORDER BY bm25(chunks_fts, 3.0, 1.0) LIMIT ?`,
    )
    .all(filtre.params, termes.map((t) => `"${t.replaceAll('"', "")}"`).join(" OR "), k);
  return lignes.map((l, i) => ({ ...(l as unknown as ChunkIndexe), rang_fts: i + 1 }));
}

/** Ajoute `c` aux candidats, ou ses groupes à ceux du même chunk déjà trouvé. */
function joindre(parChunk: Map<string, Candidat>, c: Candidat) {
  const cle = `${c.source_id}/${c.id}`;
  const deja = parChunk.get(cle);
  if (!deja) parChunk.set(cle, c);
  else for (const m of c.matieres ?? []) if (!deja.matieres!.includes(m)) deja.matieres!.push(m);
}

/**
 * Les 20 candidats FTS5 de chaque requête, entrelacés par rang. En comparaison, ces 20 candidats se
 * partagent entre les groupes, et un chunk trouvé dans deux groupes garde les deux noms.
 */
function fusionner(db: DatabaseSync, requetes: string[], filtre: FiltreRecherche) {
  const groupes = filtre.groupes;
  const parChunk = new Map<string, Candidat>();
  for (const q of requetes) {
    for (const g of groupes ?? [undefined]) {
      const trouves = g
        ? chercherFts(db, q, g, Math.floor(20 / groupes!.length))
        : chercherFts(db, q, filtre);
      for (const c of trouves) joindre(parChunk, g ? { ...c, matieres: [g.nom] } : c);
    }
  }
  return {
    noms: groupes?.map((g) => g.nom),
    candidats: [...parChunk.values()].sort((a, b) => a.rang_fts - b.rang_fts),
  };
}

/**
 * Candidats FTS5 de la question. Si le périmètre contient une source anglaise, un appel de modèle
 * traduit la question, et les candidats de la traduction rejoignent les siens. Une traduction
 * indisponible laisse la question seule et rend sa cause dans `panneTraduction`.
 */
export async function candidatsFts(
  db: DatabaseSync,
  modeles: Modeles,
  question: string,
  filtre: FiltreRecherche,
  signal?: AbortSignal,
) {
  let traduction: string | undefined;
  let panneTraduction: string | undefined;
  if (anglaisDans(db, filtre)) {
    try {
      const t = (await modeles.traduire(question, signal)).trim();
      if (!t || t.length > 1000) throw new Error("Traduction vide ou trop longue.");
      traduction = t;
    } catch (e) {
      panneTraduction = (e as Error).message;
    }
  }
  return {
    ...fusionner(db, traduction ? [question, traduction] : [question], filtre),
    traduction,
    panneTraduction,
  };
}

/**
 * Le chunk qui porte une image, selon la règle de `chunksSource()` : le premier passage de sa
 * section, sinon le premier du document.
 */
function chunkPourImage(
  db: DatabaseSync,
  sourceId: string,
  titreSource: string,
  section: string | null,
) {
  const chunks = db
    .prepare("SELECT * FROM chunks WHERE source_id = ? ORDER BY n")
    .all(sourceId) as unknown as ChunkIndexe[];
  const titre = titreChunk(titreSource, section);
  return chunks.find((c) => c.titre === titre) ?? chunks[0];
}

/**
 * Les chunks des images les plus proches de la question, dans le périmètre. Une panne ou un
 * délai dépassé rend une liste vide et sa cause : FTS5 répond seul.
 */
async function candidatsVisuels(
  db: DatabaseSync,
  modeles: Modeles,
  question: string,
  filtre: FiltreRecherche,
  signal?: AbortSignal,
): Promise<{ candidats: Candidat[]; pannePlongement?: string }> {
  const p = modeles.plongement;
  // Sans image vectorisée dans le périmètre, la question n'est pas envoyée au modèle.
  if (!p || !aDesPlongements(db, p.modele, filtre)) return { candidats: [] };
  let vecteur: Float32Array;
  try {
    vecteur = await p.texte(
      question,
      AbortSignal.any([AbortSignal.timeout(DELAI_PLONGEMENT_MS), ...(signal ? [signal] : [])]),
    );
  } catch (e) {
    if (signal?.aborted) throw e;
    return { candidats: [], pannePlongement: (e as Error).message };
  }
  const groupes = filtre.groupes;
  const candidats: Candidat[] = [];
  for (const g of groupes ?? [undefined]) {
    const k = groupes ? Math.max(2, Math.floor(TOP_K_VISUEL / groupes.length)) : TOP_K_VISUEL;
    for (const img of chercherImagesParVecteur(db, vecteur, p.modele, g ?? filtre, k)) {
      const ch = chunkPourImage(db, img.source_id, img.titre, img.section);
      if (ch) candidats.push({ ...ch, rang_fts: 0, ...(g && { matieres: [g.nom] }) });
    }
  }
  return { candidats };
}

/**
 * FTS5 top 20, plus les 8 images les plus proches quand le périmètre en a de vectorisées,
 * reclassement, top 5. Sous le seuil, la question est hors corpus. Si le reclasseur est en panne,
 * l'ordre des candidats le remplace.
 */
export async function chercher(
  db: DatabaseSync,
  modeles: Modeles,
  question: string,
  filtre: FiltreRecherche,
  seuil: number,
  signal?: AbortSignal,
): Promise<Recherche> {
  const [fts, visuel] = await Promise.all([
    candidatsFts(db, modeles, question, filtre, signal),
    candidatsVisuels(db, modeles, question, filtre, signal),
  ]);
  const { noms, traduction, panneTraduction } = fts;
  const { pannePlongement } = visuel;
  // Un chunk rappelé par son image après FTS5 prend le rang suivant.
  const parChunk = new Map<string, Candidat>();
  for (const c of fts.candidats) joindre(parChunk, c);
  for (const c of visuel.candidats) joindre(parChunk, { ...c, rang_fts: parChunk.size + 1 });
  const candidats = [...parChunk.values()];
  if (!candidats.length) {
    return {
      candidats,
      retenus: [],
      score: 0,
      horsCorpus: true,
      traduction,
      panneTraduction,
      pannePlongement,
    };
  }
  let ordre: { index: number; score: number }[];
  let panneReclasseur: string | undefined;
  try {
    ordre = await modeles.reclasser(
      question,
      candidats.map((c) => c.rappel),
      signal,
    );
  } catch (e) {
    if (!(e instanceof PanneModele)) throw e;
    panneReclasseur = e.message;
    ordre = candidats.map((_, index) => ({ index, score: 0 }));
  }
  for (const { index, score } of ordre) candidats[index].score = score;
  const classes = ordre
    .map(({ index }) => candidats[index])
    .filter((c) => {
      const actuel = lireChunkFiltre(db, c.source_id, c.id, filtre);
      return (
        actuel &&
        actuel.titre === c.titre &&
        actuel.rappel === c.rappel &&
        actuel.preuve === c.preuve &&
        actuel.debut === c.debut &&
        actuel.fin === c.fin
      );
    });
  const score = classes[0]?.score ?? 0;
  const recherche: Recherche = {
    candidats: classes,
    retenus: classes.slice(0, 5),
    score,
    // Le seuil est une probabilité du reclasseur: il ne dit rien des rangs FTS5. Sans lui, le
    // refus du générateur et le juge décident.
    horsCorpus: !classes.length || (!panneReclasseur && score < seuil),
    panneReclasseur,
    traduction,
    panneTraduction,
    pannePlongement,
  };
  if (!noms) return recherche;
  // Seuls les extraits au-dessus du seuil servent. Le meilleur de chaque groupe a sa place, les
  // meilleurs restants complètent les cinq. Un groupe sans extrait est signalé, pas complété.
  const admis = classes.filter((c) => panneReclasseur || c.score! >= seuil);
  const garantis = new Set(noms.flatMap((m) => admis.find((c) => c.matieres!.includes(m)) ?? []));
  const libres = admis.filter((c) => !garantis.has(c)).slice(0, Math.max(0, 5 - garantis.size));
  return {
    ...recherche,
    retenus: admis.filter((c) => garantis.has(c) || libres.includes(c)),
    sansPassage: noms.filter((m) => !admis.some((c) => c.matieres!.includes(m))),
  };
}

/** Part du meilleur score que garde un document de la recherche élève. Voir `eval recherche --ratios`. */
export const RATIO_AFFICHAGE = 0.25;

/**
 * Documents de la recherche élève: un passage par source, du meilleur score au pire, ceux qui
 * atteignent `ratio` fois le meilleur score et au moins `seuil`. Sans reclasseur, l'ordre de FTS5.
 */
export function documentsProches(r: Recherche, seuil: number, ratio = RATIO_AFFICHAGE) {
  const gardes = r.panneReclasseur
    ? r.candidats
    : r.candidats
        .filter((c) => c.score! >= Math.max(seuil, r.score * ratio))
        .sort((a, b) => b.score! - a.score!);
  const vues = new Set<string>();
  return gardes.filter((c) => !vues.has(c.source_id) && vues.add(c.source_id)).slice(0, 12);
}
