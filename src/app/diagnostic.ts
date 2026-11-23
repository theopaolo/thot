import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";
import { type Db, maintenant } from "./db.ts";

/** Fichier de battement écrit par le worker dans le répertoire de données. */
export const FICHIER_BATTEMENT = "worker.heartbeat";
/** Fréquence d'écriture du battement du worker. */
export const INTERVALLE_BATTEMENT_MS = 15_000;
/** Au-delà de ce délai sans battement, le worker est considéré inactif. */
export const DELAI_BATTEMENT_MS = 60_000;

const FENETRE_24H_MS = 24 * 3600_000;

export type EtatWorker = {
  etat: "actif" | "inactif" | "inconnu";
  actif: boolean;
  vu_le: string | null;
  age_ms: number | null;
};

export type Sante = {
  ok: boolean;
  db: boolean;
  worker: EtatWorker;
};

export type EchecIngestion = {
  id: string;
  source_id: string;
  titre: string;
  erreur: string;
  maj_le: string;
  tentatives: number;
};

export type Diagnostic = {
  genere_le: string;
  depuis: string;
  worker: EtatWorker;
  questions: {
    total: number;
    answered: number;
    out_of_corpus: number;
    failed: number;
    annule: number;
    en_attente: number;
    en_cours: number;
  };
  degradations: {
    juge_indisponible: number;
    reclasseur_indisponible: number;
    reformulation_indisponible: number;
    traduction_indisponible: number;
    reprises: number;
  };
  latence: {
    attente_mediane_ms: number | null;
    traitement_mediane_ms: number | null;
  };
  ingestion: {
    received: number;
    extracting: number;
    enriching: number;
    failed: number;
    echecs: EchecIngestion[];
  };
};

/** Écrit de façon atomique l'horodatage courant du worker dans le répertoire de données. */
export function battreWorker(donnees = config.donnees, maintenantMs = Date.now()) {
  const chemin = join(donnees, FICHIER_BATTEMENT);
  const tmp = `${chemin}.partiel`;
  writeFileSync(tmp, new Date(maintenantMs).toISOString());
  renameSync(tmp, chemin);
}

/** Lit l'état du worker d'après son fichier de battement. */
export function etatWorker(donnees = config.donnees, maintenantMs = Date.now()): EtatWorker {
  let brut: string;
  try {
    brut = readFileSync(join(donnees, FICHIER_BATTEMENT), "utf8").trim();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { etat: "inconnu", actif: false, vu_le: null, age_ms: null };
    }
    return { etat: "inactif", actif: false, vu_le: null, age_ms: null };
  }
  const horodatage = /^\d+$/.test(brut) ? Number(brut) : Date.parse(brut);
  if (!Number.isFinite(horodatage)) {
    return { etat: "inactif", actif: false, vu_le: null, age_ms: null };
  }
  const ageMs = Math.max(0, maintenantMs - horodatage);
  const actif = ageMs <= DELAI_BATTEMENT_MS;
  return {
    etat: actif ? "actif" : "inactif",
    actif,
    vu_le: new Date(horodatage).toISOString(),
    age_ms: ageMs,
  };
}

/**
 * Vérification rapide pour `/healthz` : la base répond et le worker n'est pas périmé.
 * Un battement absent (`inconnu`, ex. serveur lancé seul en test) ne fait pas échouer la sonde.
 */
export function sante(db: Db, donnees = config.donnees, maintenantMs = Date.now()): Sante {
  let baseOk = false;
  try {
    db.prepare("SELECT 1").get();
    baseOk = true;
  } catch {
    baseOk = false;
  }
  const worker = etatWorker(donnees, maintenantMs);
  return { ok: baseOk && worker.etat !== "inactif", db: baseOk, worker };
}

function mediane(valeurs: number[]): number | null {
  if (!valeurs.length) return null;
  const triees = [...valeurs].sort((a, b) => a - b);
  const milieu = Math.floor(triees.length / 2);
  return triees.length % 2
    ? Math.round(triees[milieu])
    : Math.round((triees[milieu - 1] + triees[milieu]) / 2);
}

/** Instantané sur 24 heures pour la page d'administration `/administration/diagnostic`. */
export function diagnostic(
  db: Db,
  donnees = config.donnees,
  maintenantMs = Date.now(),
): Diagnostic {
  const depuis = maintenant(maintenantMs - FENETRE_24H_MS);
  const questions = db
    .prepare(
      `SELECT
         count(*) AS total,
         count(*) FILTER (WHERE etat = 'answered') AS answered,
         count(*) FILTER (WHERE etat = 'out_of_corpus') AS out_of_corpus,
         count(*) FILTER (WHERE etat = 'failed') AS failed,
         count(*) FILTER (WHERE etat = 'annule') AS annule,
         count(*) FILTER (WHERE etat = 'en_attente') AS en_attente,
         count(*) FILTER (WHERE etat = 'en_cours') AS en_cours
       FROM messages
       WHERE cree_le >= ?`,
    )
    .get(depuis) as Diagnostic["questions"];

  const degradations = db
    .prepare(
      `SELECT
         count(*) FILTER (WHERE CASE WHEN json_valid(journal)
           THEN json_extract(journal, '$.juge_indisponible') END IS NOT NULL) AS juge_indisponible,
         count(*) FILTER (WHERE CASE WHEN json_valid(journal)
           THEN json_extract(journal, '$.reclasseur_indisponible') END IS NOT NULL) AS reclasseur_indisponible,
         count(*) FILTER (WHERE CASE WHEN json_valid(journal)
           THEN json_extract(journal, '$.reformulation_indisponible') END IS NOT NULL) AS reformulation_indisponible,
         count(*) FILTER (WHERE CASE WHEN json_valid(journal)
           THEN json_extract(journal, '$.traduction_indisponible') END IS NOT NULL) AS traduction_indisponible,
         count(*) FILTER (WHERE CASE WHEN json_valid(journal)
           THEN json_extract(journal, '$.revendications') END > 1) AS reprises
       FROM messages
       WHERE cree_le >= ? AND journal IS NOT NULL`,
    )
    .get(depuis) as Diagnostic["degradations"];

  const latences = db
    .prepare(
      `SELECT
         CASE WHEN json_valid(journal) THEN json_extract(journal, '$.attente_ms') END AS attente_ms,
         CASE WHEN json_valid(journal) THEN json_extract(journal, '$.traitement_ms') END AS traitement_ms
       FROM messages
       WHERE cree_le >= ? AND journal IS NOT NULL`,
    )
    .all(depuis) as { attente_ms: unknown; traitement_ms: unknown }[];

  const attentes: number[] = [];
  const traitements: number[] = [];
  for (const l of latences) {
    if (typeof l.attente_ms === "number" && Number.isFinite(l.attente_ms) && l.attente_ms >= 0) {
      attentes.push(l.attente_ms);
    }
    if (
      typeof l.traitement_ms === "number" &&
      Number.isFinite(l.traitement_ms) &&
      l.traitement_ms >= 0
    ) {
      traitements.push(l.traitement_ms);
    }
  }

  const file = db
    .prepare(
      `SELECT
         count(*) FILTER (WHERE etat = 'received') AS received,
         count(*) FILTER (WHERE etat = 'extracting') AS extracting,
         count(*) FILTER (WHERE etat = 'enriching') AS enriching,
         count(*) FILTER (WHERE etat = 'failed') AS failed
       FROM ingestion_jobs`,
    )
    .get() as Pick<Diagnostic["ingestion"], "received" | "extracting" | "enriching" | "failed">;

  const echecs = db
    .prepare(
      `SELECT j.id, j.source_id, s.titre, coalesce(j.erreur, '') AS erreur, j.maj_le, j.tentatives
       FROM ingestion_jobs j
       JOIN sources s ON s.id = j.source_id
       WHERE j.etat = 'failed'
       ORDER BY j.maj_le DESC, j.rowid DESC
       LIMIT 10`,
    )
    .all() as EchecIngestion[];

  return {
    genere_le: maintenant(maintenantMs),
    depuis,
    worker: etatWorker(donnees, maintenantMs),
    questions,
    degradations,
    latence: {
      attente_mediane_ms: mediane(attentes),
      traitement_mediane_ms: mediane(traitements),
    },
    ingestion: { ...file, echecs },
  };
}
