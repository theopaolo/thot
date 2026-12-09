import { mkdir, readFile } from "node:fs/promises";
import { assembler, type Extraction } from "../../core/document.ts";
import { extraireHtml, extrairePearltrees } from "../../core/html.ts";
import { extraireMarkdown } from "../../core/markdown.ts";
import type { Modeles } from "../../core/modeles.ts";
import { extraireOfficeIsole } from "../../core/ooxml-processus.ts";
import { extrairePdf } from "../../core/pdf.ts";
import type { Note } from "../../core/pptx.ts";
import { enregistrerPlongement } from "../../core/plongements.ts";
import { estAnglais } from "../../core/recherche.ts";
import { contenu } from "../config.ts";
import { type Db, maintenant, transaction } from "../db.ts";
import { sha256 } from "../depot.ts";
import { cheminImage, type ImageRevision, retirer, servirImages } from "./images.ts";
import { indexer, reindexer } from "./indexation.ts";
import { statuerDans } from "./sources.ts";
import {
  dossierRevision,
  ecrireAtomique,
  enregistrer,
  jsonl,
  lireSource,
  revisionEnAttente,
  type Source,
} from "./revisions.ts";

const VERROU_MS = 5 * 60_000;
const MAX_TENTATIVES = 3;
/**
 * Images légendées par extraction. Chaque légende est un appel payant d'au plus deux fois 90 s, et
 * le worker ne traite qu'un document à la fois. Les images suivantes sont importées sans légende.
 */
export const MAX_LEGENDES = 50;

const horodatage = (ms: number) => new Date(ms).toISOString().slice(0, 19) + "Z";

export type Job = { id: string; source_id: string; tentatives: number; publier_auto: number };

/**
 * Revendique le plus ancien travail en attente, ou un travail dont le verrou a expiré parce que
 * son worker est mort. Une seule instruction UPDATE: deux workers ne prennent pas le même.
 */
export function revendiquer(db: Db, maintenantMs = Date.now()): Job | undefined {
  const t = horodatage(maintenantMs);
  db.prepare(
    `UPDATE ingestion_jobs SET etat = 'failed', verrou_expire_le = NULL, maj_le = ?,
       erreur = 'Interrompu ${MAX_TENTATIVES} fois, abandonné.'
     WHERE etat IN ('extracting', 'enriching') AND verrou_expire_le < ? AND tentatives >= ?`,
  ).run(t, t, MAX_TENTATIVES);
  return db
    .prepare(
      `UPDATE ingestion_jobs SET etat = 'extracting', tentatives = tentatives + 1,
       verrou_expire_le = ?, maj_le = ?
     WHERE id = (SELECT id FROM ingestion_jobs
                 WHERE etat = 'received'
                    OR (etat IN ('extracting', 'enriching') AND verrou_expire_le < ?)
                 ORDER BY cree_le LIMIT 1)
     RETURNING id, source_id, tentatives, publier_auto`,
    )
    .get(horodatage(maintenantMs + VERROU_MS), t, t) as Job | undefined;
}

/**
 * La tentative qui tient le travail. Chaque revendication incrémente `tentatives` : une tentative
 * dont le travail a été repris, terminé ou supprimé avec sa source ne retrouve plus sa ligne.
 */
const TENU = "id = ? AND tentatives = ? AND etat IN ('extracting', 'enriching')";

/** Prolonge le verrou de la tentative. Rend `false` quand elle ne tient plus le travail. */
const prolonger = (db: Db, job: Job) =>
  db
    .prepare(`UPDATE ingestion_jobs SET verrou_expire_le = ? WHERE ${TENU}`)
    .run(horodatage(Date.now() + VERROU_MS), job.id, job.tentatives).changes > 0;

/**
 * À l'arrêt du worker : le travail retourne en file sans compter de tentative, et le prochain
 * worker le reprend sans attendre que son verrou expire.
 */
export const relacher = (db: Db, job: Job) =>
  db
    .prepare(
      `UPDATE ingestion_jobs SET etat = 'received', tentatives = tentatives - 1, etape = NULL,
         progression = 0, verrou_expire_le = NULL, maj_le = ? WHERE ${TENU}`,
    )
    .run(maintenant(), job.id, job.tentatives);

const REMPLACEE = "Tentative remplacée.";

async function extraire(s: Source, signal?: AbortSignal): Promise<Extraction & { notes?: Note[] }> {
  const chemin = contenu(s.id, "original", s.fichier);
  if (s.format === "pdf") return await extrairePdf(chemin, s.profil, signal);
  if (s.format === "html") {
    // Le pilote arts appliqués dépose des exports Pearltrees. Une autre lecture changerait le
    // texte de ses sources à la réextraction.
    const lire = s.profil === "arts-appliques" ? extrairePearltrees : extraireHtml;
    return lire(await readFile(chemin, "utf8"), s.titre);
  }
  if (s.format === "md") return extraireMarkdown(await readFile(chemin, "utf8"), s.titre);
  if (s.format === "docx") {
    return await extraireOfficeIsole({ format: "docx", chemin, titre: s.titre }, { signal });
  }
  if (s.format === "pptx") {
    const meta = JSON.parse(s.metadonnees) as { diapositives_masquees?: boolean };
    return await extraireOfficeIsole(
      { format: "pptx", chemin, masquees: meta.diapositives_masquees === true },
      { signal },
    );
  }
  const extension = s.format;
  return {
    parties: [{ texte: s.titre, section: s.titre }],
    images: [
      {
        octets: await readFile(chemin),
        mime: extension === "jpg" ? "image/jpeg" : `image/${extension}`,
        extension,
      },
    ],
    avertissements: [],
  };
}

/** Change l'état du travail. Lève si la tentative ne le tient plus. */
function etat(db: Db, job: Job, etat: string, avertissements: string[], fin = false) {
  const { changes } = db
    .prepare(
      `UPDATE ingestion_jobs SET etat = ?, etape = ?, avertissements = ?, maj_le = ?,
         progression = ?, verrou_expire_le = CASE WHEN ? THEN NULL ELSE verrou_expire_le END
       WHERE ${TENU}`,
    )
    .run(
      etat,
      etat,
      JSON.stringify(avertissements),
      maintenant(),
      fin ? 1 : 0.5,
      fin ? 1 : 0,
      job.id,
      job.tentatives,
    );
  if (!changes) throw new Error(REMPLACEE);
}

/**
 * Extraction puis légendes. Un échec de légende devient un avertissement, pas un échec du travail.
 * La tentative prolonge son verrou tant qu'elle travaille : aucun autre worker ne reprend le
 * travail, et `supprimerSource` refuse la source. Une tentative qui a perdu le travail n'écrit
 * plus rien, ni fichier, ni ligne, ni échec.
 */
export async function traiter(db: Db, job: Job, modeles: Modeles, signal?: AbortSignal) {
  const s = lireSource(db, job.source_id);
  const controle = new AbortController();
  const signalTravail = signal ? AbortSignal.any([signal, controle.signal]) : controle.signal;
  // Appelé avant chaque écriture : elle se fait alors sous un verrou qui vient d'être prolongé.
  const tenir = () => {
    if (signalTravail.aborted || !prolonger(db, job)) {
      controle.abort(new Error(REMPLACEE));
      throw new Error(REMPLACEE);
    }
  };
  // Une extraction ou une légende peut durer plus longtemps que le verrou.
  const minuteur = setInterval(() => {
    try {
      // Travail repris, terminé ou supprimé : l'extraction ou l'appel en cours s'interrompt.
      if (!prolonger(db, job)) controle.abort(new Error(REMPLACEE));
    } catch (e) {
      console.error(`verrou du travail ${job.id}:`, e);
    }
  }, VERROU_MS / 4);
  try {
    tenir();
    const ext = await extraire(s, signalTravail);
    const doc = assembler(ext.parties);
    const avertissements = [...ext.avertissements];
    const languePriseEnCharge = s.langue === "fr" || estAnglais(s.langue);
    if (!languePriseEnCharge) {
      avertissements.push("Langue non prise en charge pour la recherche : " + s.langue);
    }
    const vide = !doc.texte && !ext.images.length;
    if (vide) avertissements.push("Aucun texte ni image extrait.");
    const servies = new Set(
      db
        .prepare("SELECT checksum FROM images WHERE source_id = ?")
        .all(s.id)
        .map((i) => i.checksum as string),
    );
    // Une image répétée dans le document entre une fois, à sa première place. Le fichier porte
    // le nom de ses octets : un nom ne désigne jamais d'autres octets, et une image que la source
    // sert déjà garde le sien.
    const parOctets = new Map<string, ImageRevision>();
    const nouvelles: [string, Uint8Array][] = [];
    for (const img of ext.images) {
      const checksum = await sha256(img.octets);
      if (parOctets.has(checksum)) continue;
      const fichier = `${checksum}.${img.extension}`;
      if (!servies.has(checksum)) nouvelles.push([fichier, img.octets]);
      parOctets.set(checksum, { checksum, fichier, mime: img.mime, section: img.section ?? null });
    }
    // Les élèves lisent une source certifiée : ses images n'entrent ni ne sortent sans relecture.
    // Les mêmes images dans un autre ordre se rangent en place.
    const autresImages =
      s.statut === "certifiee" && (nouvelles.length > 0 || parOctets.size !== servies.size);

    tenir();
    enregistrer(db, s, doc, ext.avertissements, ext.notes, autresImages);
    // L'extraction vient de devenir la révision en attente, ou de confirmer la révision servie.
    const attente = revisionEnAttente(db, s.id);
    const n = attente?.n ?? s.revision;
    const dossier = dossierRevision(s.id, n);
    await mkdir(`${dossier}/assets`, { recursive: true });
    for (const [fichier, octets] of nouvelles) {
      tenir();
      ecrireAtomique(`${dossier}/assets/${fichier}`, octets);
    }
    const images = [...parOctets.values()];
    tenir();
    if (!attente) retirer(transaction(db, () => servirImages(db, s.id, n, images)));
    etat(db, job, "enriching", avertissements);

    const aLegender: { chemin: string; mime: string; garder(l: string, m: string): void }[] =
      attente
        ? images
            .filter((i) => !servies.has(i.checksum))
            .map((i) => ({
              chemin: `${dossier}/assets/${i.fichier}`,
              mime: i.mime,
              garder: (legende, modele) => void Object.assign(i, { legende, modele }),
            }))
        : (
            db
              .prepare(
                `SELECT id, revision, fichier, mime FROM images
                 WHERE source_id = ? AND legende IS NULL AND legende_statut = 'unreviewed'
                 ORDER BY position`,
              )
              .all(s.id) as { id: string; revision: number; fichier: string; mime: string }[]
          ).map((i) => ({
            chemin: cheminImage(s.id, i),
            mime: i.mime,
            // Un enseignant a pu relire l'image pendant l'appel : sa légende l'emporte.
            garder: (legende, modele) =>
              void db
                .prepare(
                  `UPDATE images SET legende = ?, legende_origine = 'generated', modele = ?
                   WHERE id = ? AND legende IS NULL AND legende_statut = 'unreviewed'`,
                )
                .run(legende, modele, i.id),
          }));
    const reste = aLegender.length - MAX_LEGENDES;
    if (reste > 0) {
      avertissements.push(
        `${reste} image${reste > 1 ? "s" : ""} sans légende proposée : Thot en légende ${MAX_LEGENDES} par extraction.`,
      );
    }
    for (const img of aLegender.slice(0, MAX_LEGENDES)) {
      // Hors du `try` des légendes : un travail perdu ou interrompu s'arrête, il ne devient pas un avertissement.
      tenir();
      let legende;
      try {
        legende = await modeles.legender(
          await readFile(img.chemin, { signal: signalTravail }),
          img.mime,
          s.profil,
          signalTravail,
          s.id,
        );
      } catch (e) {
        if (signalTravail.aborted) throw e;
        avertissements.push(`Légende non produite: ${(e as Error).message}`);
        continue;
      }
      tenir();
      img.garder(legende.texte, legende.modele);
    }
    // Le plongement d'une image suit le même chemin que sa légende. Une panne ne fait qu'un
    // message au journal : l'image reste trouvable par sa légende, et `thot plonger-images` la
    // rattrape.
    const p = modeles.plongement;
    const aPlonger: { chemin: string; mime: string; garder(v: Float32Array): void }[] = !p
      ? []
      : attente
        ? images
            .filter((i) => !servies.has(i.checksum))
            .map((i) => ({
              chemin: `${dossier}/assets/${i.fichier}`,
              mime: i.mime,
              garder: (v) => void (i.plongement = { modele: p.modele, vecteur: [...v] }),
            }))
        : (
            db
              .prepare(
                `SELECT i.id, i.revision, i.fichier, i.mime FROM images i
                 LEFT JOIN plongements_images p ON p.image_id = i.id AND p.modele = ?
                 WHERE i.source_id = ? AND p.image_id IS NULL
                 ORDER BY i.position`,
              )
              .all(p.modele, s.id) as {
              id: string;
              revision: number;
              fichier: string;
              mime: string;
            }[]
          ).map((i) => ({
            chemin: cheminImage(s.id, i),
            mime: i.mime,
            garder: (v) => enregistrerPlongement(db, i.id, p.modele, v),
          }));
    for (const img of aPlonger.slice(0, MAX_LEGENDES)) {
      tenir();
      let vecteur;
      try {
        vecteur = await p!.image(
          await readFile(img.chemin, { signal: signalTravail }),
          img.mime,
          signalTravail,
          s.id,
        );
      } catch (e) {
        if (signalTravail.aborted) throw e;
        console.error(`plongement d'une image de ${s.id} ignoré :`, (e as Error).message);
        continue;
      }
      tenir();
      img.garder(vecteur);
    }
    tenir();
    // Les images d'une révision en attente restent dans son dossier, avec leur légende proposée :
    // `statuer` les sert quand un enseignant la certifie, `ecarterRevision` les efface avec elle.
    if (attente) ecrireAtomique(`${dossier}/images.jsonl`, jsonl(images));
    // Un travail à publier certifie la source et sert la révision qu'il vient de produire, même
    // avec des avertissements : ils se lisent sur la page de la ressource. Une source rejetée reste
    // rejetée. Un échec de l'index annule la certification et passe le travail en échec.
    retirer(
      transaction(db, () => {
        etat(db, job, "awaiting_review", avertissements, true);
        const statut = lireSource(db, s.id).statut;
        if (job.publier_auto === 1 && statut !== "rejetee") {
          return statuerDans(db, s.id, "certifiee", s.enseignant, attente?.n);
        }
        if (statut === "certifiee") reindexer(db, s.id);
        return [];
      }),
    );
  } catch (e) {
    const { changes } = db
      .prepare(
        `UPDATE ingestion_jobs SET etat = 'failed', erreur = ?, verrou_expire_le = NULL, maj_le = ?
         WHERE ${TENU}`,
      )
      .run((e as Error).message, maintenant(), job.id, job.tentatives);
    if (!changes) console.error(`travail ${job.id} abandonné : ${(e as Error).message}`);
  } finally {
    clearInterval(minuteur);
  }
}

/**
 * Rejoue l'extraction d'une source extraite, après une amélioration de l'extracteur. Un texte
 * changé devient une révision en attente : les citations déjà données gardent la leur.
 */
export async function reextraire(db: Db, sourceId: string, signal?: AbortSignal) {
  const s = lireSource(db, sourceId);
  const job = db.prepare("SELECT etat FROM ingestion_jobs WHERE source_id = ?").get(sourceId);
  if (
    !["html", "pdf", "md", "docx", "pptx"].includes(s.format) ||
    job?.etat !== "awaiting_review"
  ) {
    return "ignoree";
  }
  const ext = await extraire(s, signal);
  const r = enregistrer(db, s, assembler(ext.parties), ext.avertissements, ext.notes);
  if (r === "mise_a_jour") indexer(db, s.id);
  return r;
}
