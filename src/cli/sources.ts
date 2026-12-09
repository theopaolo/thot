import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { opendir, readFile, stat } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { decoder, pageVide, rubriquesSommaire } from "../core/html.ts";
import { lireFrontMatter } from "../core/markdown.ts";
import { enregistrerPlongement } from "../core/plongements.ts";
import { lireInstance } from "../app/instance.ts";
import { contenu } from "../app/config.ts";
import { type Db, maintenant, transaction } from "../app/db.ts";
import { controlerFichier, deposer, nomSur, sha256, valider } from "../app/depot.ts";
import {
  cheminImage,
  indexer,
  reextraire,
  revendiquer,
  statuer,
  supprimerSource,
  traiter,
} from "../app/ingestion.ts";
import { sauvegarder } from "../app/sauvegarde.ts";
import { genererSuggestions } from "../app/suggestions.ts";
import { type Commande, lire, oui, texte } from "./commun.ts";

const FORMATS_ACCEPTES = new Set([
  ".pdf",
  ".html",
  ".htm",
  ".md",
  ".markdown",
  ".docx",
  ".pptx",
  ".png",
  ".jpg",
  ".jpeg",
]);

async function* fichiers(chemin: string): AsyncGenerator<string> {
  const info = await stat(chemin);
  if (info.isFile()) return yield chemin;
  const entrees = [];
  for await (const e of await opendir(chemin)) entrees.push(e);
  entrees.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entrees) {
    if (e.name.startsWith(".")) continue;
    if (e.isDirectory()) yield* fichiers(join(chemin, e.name));
    else yield join(chemin, e.name);
  }
}

/** Le `<title>` d'une page, le titre du front matter d'un Markdown, sinon le nom du fichier. */
function titreDe(nom: string, octets: Uint8Array, format: string) {
  const sansExtension = nom.replace(/\.[^.]+$/, "");
  const lu = () => new TextDecoder().decode(octets);
  if (format === "html") {
    return decoder(
      lu()
        .match(/<title>([\s\S]*?)<\/title>/i)?.[1]
        ?.trim() ?? nom,
    );
  }
  if (format === "md") return lireFrontMatter(lu()).titre ?? sansExtension;
  return sansExtension;
}

/**
 * La rubrique de chaque fichier d'un dossier, d'après son `Sommaire.html`. Le sommaire range la
 * page qui présente une fiche PDF, pas la fiche : elle hérite de sa rubrique.
 */
async function rubriquesDuDossier(dossier: string) {
  const s = await readFile(join(dossier, "Sommaire.html"), "utf8").catch(() => "");
  const rubriques = rubriquesSommaire(s);
  // oxlint-disable-next-line unicorn/no-useless-spread -- la boucle ajoute des entrées.
  for (const [href, rubrique] of [...rubriques]) {
    const page = await readFile(join(dossier, href), "utf8").catch(() => "");
    const lie = page && pageVide(page)?.fichier;
    if (lie) rubriques.set(lie, rubrique);
  }
  return rubriques;
}

/**
 * Dépose chaque fichier du chemin. Le premier sous-dossier du chemin donne le thème, et les
 * fichiers posés à sa racine vont directement dans le cours. La séquence garde le nom du dossier,
 * la séance vient de son sommaire.
 */
async function ingest(db: Db, argv: string[]) {
  const { values: args, positionals } = lire(argv, {
    matiere: texte,
    "matiere-id": texte,
    "cours-id": texte,
    "theme-id": texte,
    classe: texte,
    type: texte,
    langue: texte,
    auteur: texte,
    version: texte,
    juridiction: texte,
    "date-publication": texte,
    "date-evenement": texte,
    "valide-du": texte,
    "valide-au": texte,
    enseignant: texte,
  });
  const chemin = positionals[0] ?? ".";
  const racine = (await stat(chemin)).isFile() ? dirname(chemin) : chemin;
  const sommaires = new Map<string, Map<string, string>>();
  let deposes = 0;
  const refus: string[] = [];
  for await (const f of fichiers(chemin)) {
    const nom = basename(f);
    if (nom === "Sommaire.html") continue;
    if (!FORMATS_ACCEPTES.has(extname(nom).toLowerCase())) {
      refus.push(`${relative(racine, f)}: extension non acceptée`);
      continue;
    }
    const octets = await readFile(f);
    const controle = controlerFichier(octets, nom);
    if ("erreur" in controle) {
      refus.push(`${relative(racine, f)}: ${controle.erreur}`);
      continue;
    }
    const vide = controle.format === "html" && pageVide(new TextDecoder().decode(octets));
    if (vide) {
      refus.push(
        `${relative(racine, f)}: titre seul${vide.fichier ? `, voir ${vide.fichier}` : ""}`,
      );
      continue;
    }
    if (db.prepare("SELECT 1 FROM sources WHERE checksum = ?").get(await sha256(octets))) {
      refus.push(`${relative(racine, f)}: déjà déposé`);
      continue;
    }
    const dossier = dirname(f);
    if (!sommaires.has(dossier)) sommaires.set(dossier, await rubriquesDuDossier(dossier));
    const validation = valider({
      titre: titreDe(nom, octets, controle.format).replace(/\s+/g, " ").slice(0, 200),
      type_document: args.type ?? "cours",
      matiere: args.matiere ?? "",
      matiere_id: args["matiere-id"] ?? "",
      langue: args.langue ?? "fr",
      auteur: args.auteur ?? "",
      version: args.version ?? "",
      juridiction: args.juridiction ?? "",
      date_publication: args["date-publication"] ?? "",
      date_evenement: args["date-evenement"] ?? "",
      valide_du: args["valide-du"] ?? "",
      valide_au: args["valide-au"] ?? "",
      classe: args.classe ?? "",
      sous_matiere: "",
      sequence: basename(dossier),
      seance: sommaires.get(dossier)!.get(nom) ?? "",
      resume: "",
      objectifs: "",
      evaluation: "",
    });
    if ("erreurs" in validation) throw new Error(JSON.stringify(validation.erreurs));
    await deposer(db, {
      meta: validation.meta,
      nomFichier: nom,
      octets,
      format: controle.format,
      enseignant: args.enseignant ?? "import en ligne de commande",
      audience: lireInstance(db).lecteurs,
      reponses: true,
      theme: relative(racine, dossier).split(sep)[0],
      liens: args["cours-id"]
        ? [{ cours_id: args["cours-id"], theme_id: args["theme-id"] ?? null }]
        : undefined,
      publierAuto: true,
    });
    deposes++;
  }
  console.log(`${deposes} fichier(s) déposé(s).`);
  if (refus.length) console.log(`${refus.length} refusé(s):\n  ${refus.join("\n  ")}`);
}

/**
 * Pages vides déjà importées, avant que `ingest` les écarte. La fiche PDF qu'une page présente
 * reprend sa rubrique, puis la page sort de la base et du disque.
 */
async function nettoyer(db: Db) {
  const pages = db
    .prepare("SELECT id, fichier, metadonnees FROM sources WHERE format = 'html'")
    .all() as { id: string; fichier: string; metadonnees: string }[];
  let n = 0;
  for (const p of pages) {
    const vide = pageVide(await readFile(contenu(p.id, "original", p.fichier), "utf8"));
    if (!vide) continue;
    const { sequence, seance } = JSON.parse(p.metadonnees);
    const fiche =
      vide.fichier &&
      (db
        .prepare(
          `SELECT id FROM sources WHERE fichier = ? AND json_extract(metadonnees, '$.sequence') = ?`,
        )
        .get(nomSur(vide.fichier), sequence)?.id as string | undefined);
    if (fiche && seance) {
      db.prepare(
        `UPDATE sources SET metadonnees = json_set(metadonnees, '$.seance', ?)
         WHERE id = ? AND json_extract(metadonnees, '$.seance') = ''`,
      ).run(seance, fiche);
    }
    await supprimerSource(db, p.id);
    if (fiche) indexer(db, fiche);
    console.log(`  ${p.fichier}${fiche ? ` → ${vide.fichier}` : ""}`);
    n++;
  }
  console.log(`${n} page(s) vide(s) retirée(s).`);
}

/** Légendes produites par le banc d'essai avec le même modèle et la même consigne. */
function importerLegendes(db: Db, chemin: string) {
  const json = JSON.parse(readFileSync(chemin, "utf8"));
  const modele = json._meta?.modele ?? "inconnu";
  let n = 0;
  for (const [rel, legende] of Object.entries(json.legendes as Record<string, string>)) {
    const sequence = rel.split("/").at(-2) ?? "";
    const r = db
      .prepare(
        `UPDATE images SET legende = ?, legende_origine = 'generated', modele = ?
       WHERE position = 0 AND legende IS NULL AND legende_statut = 'unreviewed' AND source_id IN (
         SELECT id FROM sources WHERE fichier = ? AND json_extract(metadonnees, '$.sequence') = ?)`,
      )
      .run(legende, modele, nomSur(basename(rel)), sequence);
    n += Number(r.changes);
  }
  for (const { id } of db.prepare("SELECT id FROM sources WHERE statut = 'certifiee'").all()) {
    indexer(db, id as string);
  }
  console.log(`${n} légende(s) importée(s) sur ${Object.keys(json.legendes).length}.`);
}

/**
 * Les restes d'une écriture interrompue : les dossiers de `content/` sans source en base, laissés
 * par un dépôt ou une suppression arrêtés entre le fichier et la ligne, et les fichiers
 * `.partiel`. Un reste de moins d'une heure peut être une écriture en cours, `deposer()` écrit
 * l'original avant sa ligne : il n'est ni listé ni effacé.
 */
function orphelins(db: Db, supprimer: boolean) {
  const racine = contenu();
  const ancien = (chemin: string) => Date.now() - statSync(chemin).mtimeMs > 3_600_000;
  const aUneSource = (id: string) => !!db.prepare("SELECT 1 FROM sources WHERE id = ?").get(id);
  // Le worker écrit dans le dossier d'une source tant qu'il tient son travail.
  const enTravail = (id: string) =>
    !!db
      .prepare(
        `SELECT 1 FROM ingestion_jobs WHERE source_id = ? AND etat IN ('extracting', 'enriching')
         AND verrou_expire_le > ?`,
      )
      .get(id, maintenant());
  const dossiers: string[] = [];
  const partiels: { id: string; chemin: string }[] = [];
  for (const e of existsSync(racine) ? readdirSync(racine, { withFileTypes: true }) : []) {
    if (!e.isDirectory()) continue;
    const dossier = join(racine, e.name);
    if (!aUneSource(e.name)) {
      if (ancien(dossier)) dossiers.push(e.name);
    } else if (!enTravail(e.name)) {
      for (const f of readdirSync(dossier, { recursive: true, encoding: "utf8" })) {
        if (f.endsWith(".partiel") && ancien(join(dossier, f))) {
          partiels.push({ id: e.name, chemin: join(e.name, f) });
        }
      }
    }
  }
  console.log(`Dossiers de content/ sans source : ${dossiers.length}`);
  dossiers.forEach((d) => console.log(`  ${d}`));
  console.log(`Fichiers .partiel de plus d'une heure : ${partiels.length}`);
  partiels.forEach((f) => console.log(`  ${f.chemin}`));
  if (!dossiers.length && !partiels.length) return;
  if (!supprimer) return console.log("Rien n'est effacé sans --supprimer.");
  // Chaque reste se revérifie sous le verrou d'écriture de la base, juste avant d'être effacé :
  // aucun dépôt ni aucune revendication ne s'enregistre entre la vérification et l'effacement.
  let n = 0;
  const effacer = (chemin: string, garder: () => boolean) =>
    transaction(db, () => {
      if (garder()) return;
      rmSync(join(racine, chemin), { recursive: true, force: true });
      n++;
    });
  for (const d of dossiers) effacer(d, () => aUneSource(d));
  for (const f of partiels) effacer(f.chemin, () => enTravail(f.id));
  console.log(`${n} reste(s) effacé(s).`);
}

/**
 * Nomme les sources qu'une commande n'a pas pu traiter, une fois les autres traitées, et la fait
 * sortir en 1 : une tâche planifiée voit l'échec.
 */
function signalerEchecs(db: Db, echecs: { id: string; erreur: unknown }[]) {
  if (!echecs.length) return;
  const titre = db.prepare("SELECT titre FROM sources WHERE id = ?");
  console.error(`${echecs.length} source(s) en échec :`);
  for (const { id, erreur } of echecs) {
    const t = titre.get(id)?.titre;
    console.error(`  ${t ? `${t} (${id})` : id} : ${(erreur as Error).message}`);
  }
  process.exitCode = 1;
}

/** Les sources désignées, ou avec `--tout` toutes celles de l'instance dans `statut`. */
const designees = (db: Db, statut: string, tout: boolean | undefined, ids: string[]) =>
  tout
    ? db
        .prepare("SELECT id FROM sources WHERE statut = ?")
        .all(statut)
        .map((l) => l.id as string)
    : ids;

export const sources: Record<string, Commande> = {
  ingest: {
    aide: `  ingest <dossier|fichier> [--matiere-id=...] [--cours-id=...] [--theme-id=...]
         [--matiere=arts-appliques] [--classe=...] [--type=cours] [--langue=fr]
         [--auteur=...] [--version=...] [--juridiction=...]
         [--date-publication=...] [--date-evenement=...] [--valide-du=...] [--valide-au=...]
         [--enseignant="M. Detienne"]
                                            dépose chaque fichier, chapitre tiré du dossier`,
    lancer: (db, _, argv) => ingest(db, argv),
  },
  traiter: {
    aide: "  traiter                                   vide la file de travaux sans lancer le worker",
    async lancer(db, modeles, argv) {
      lire(argv, {});
      let n = 0;
      for (let job = revendiquer(db); job; job = revendiquer(db)) {
        await traiter(db, job, modeles);
        if (++n % 20 === 0) console.log(`${n} travaux traités`);
      }
      console.log(`${n} travail(aux) traité(s).`);
    },
  },
  "legendes-importer": {
    aide: "  legendes-importer <legendes.json>         reprend des légendes déjà générées (banc d'essai)",
    lancer: (db, _, argv) => importerLegendes(db, lire(argv, {}).positionals[0]),
  },
  "plonger-images": {
    aide: "  plonger-images [--source=<id>]             vectorise les images servies qui n'ont pas de plongement du modèle actif",
    async lancer(db, modeles, argv) {
      const { source } = lire(argv, { source: texte }).values;
      const p = modeles.plongement;
      if (!p)
        throw new Error("THOT_MODELE_PLONGEMENT_IMAGE est vide : plongements d'images inactifs.");
      const images = db
        .prepare(
          `SELECT i.id, i.source_id, i.revision, i.fichier, i.mime FROM images i
           LEFT JOIN plongements_images p ON p.image_id = i.id AND p.modele = ?
           WHERE p.image_id IS NULL AND (? IS NULL OR i.source_id = ?)
           ORDER BY i.rowid`,
        )
        .all(p.modele, source ?? null, source ?? null) as {
        id: string;
        source_id: string;
        revision: number;
        fichier: string;
        mime: string;
      }[];
      const echecs: { id: string; erreur: unknown }[] = [];
      for (const [n, img] of images.entries()) {
        try {
          const octets = await readFile(cheminImage(img.source_id, img));
          const vecteur = await p.image(octets, img.mime, undefined, img.source_id);
          enregistrerPlongement(db, img.id, p.modele, vecteur);
        } catch (erreur) {
          echecs.push({ id: img.id, erreur });
        }
        if ((n + 1) % 20 === 0) console.log(`${n + 1}/${images.length} images traitées`);
      }
      console.log(`${images.length - echecs.length} image(s) vectorisée(s) avec ${p.modele}.`);
      signalerEchecs(db, echecs);
    },
  },
  certifier: {
    aide: `  certifier <source_id...> | --tout [--par=nom]
                                            certifie des sources, trace le nom donné`,
    lancer(db, _, argv) {
      const { values, positionals } = lire(argv, { tout: oui, par: texte });
      const ids = designees(db, "a_relire", values.tout, positionals);
      const echecs = [];
      for (const id of ids) {
        try {
          statuer(db, id, "certifiee", values.par ?? "cli");
        } catch (erreur) {
          echecs.push({ id, erreur });
        }
      }
      console.log(`${ids.length - echecs.length} source(s) certifiée(s).`);
      signalerEchecs(db, echecs);
    },
  },
  suggestions: {
    aide: "  suggestions <source_id...> | --tout       questions vérifiées proposées aux élèves",
    async lancer(db, modeles, argv) {
      const { values, positionals } = lire(argv, { tout: oui });
      const ids = designees(db, "certifiee", values.tout, positionals);
      let n = 0;
      for (const [i, id] of ids.entries()) {
        n += await genererSuggestions(db, modeles, id);
        if ((i + 1) % 10 === 0)
          console.log(`${i + 1}/${ids.length} sources, ${n} questions gardées`);
      }
      console.log(`${n} question(s) vérifiée(s) pour ${ids.length} source(s).`);
    },
  },
  nettoyer: {
    aide: "  nettoyer                                  retire les pages Pearltrees réduites à leur titre",
    lancer(db, _, argv) {
      lire(argv, {});
      return nettoyer(db);
    },
  },
  rebuild: {
    aide: "  rebuild                                   reconstruit l'index des sources certifiées",
    lancer(db, _, argv) {
      lire(argv, {});
      const ids = db
        .prepare("SELECT id FROM sources")
        .all()
        .map((l) => l.id as string);
      for (const id of ids) indexer(db, id);
      const n = db.prepare("SELECT count(*) n FROM chunks").get()!.n;
      console.log(`${ids.length} source(s) relue(s), ${n} chunk(s) indexé(s).`);
    },
  },
  reextraire: {
    aide: `  reextraire                                rejoue l'extraction des sources, un texte changé
                                            devient une révision à certifier`,
    async lancer(db, _, argv) {
      lire(argv, {});
      const bilan: Record<string, string[]> = {};
      const echecs = [];
      for (const { id, fichier } of db.prepare("SELECT id, fichier FROM sources").all()) {
        try {
          (bilan[await reextraire(db, id as string)] ??= []).push(fichier as string);
        } catch (erreur) {
          echecs.push({ id: id as string, erreur });
        }
      }
      for (const [etat, fichiers] of Object.entries(bilan)) {
        console.log(`${etat}: ${fichiers.length}`);
        if (etat === "revision") fichiers.forEach((f) => console.log(`  ${f}`));
      }
      signalerEchecs(db, echecs);
    },
  },
  orphelins: {
    aide: `  orphelins [--supprimer]                   liste les dossiers de content/ sans source et les fichiers
                                            .partiel de plus d'une heure, et les efface sur demande`,
    lancer: (db, _, argv) =>
      orphelins(db, lire(argv, { supprimer: oui }).values.supprimer === true),
  },
  backup: {
    aide: `  backup <destination>                      copie base, contenu, images d'activités et secret dans un
                                            répertoire vide, serveur et worker peuvent tourner`,
    // La sauvegarde d'avant une mise à jour garde le schéma que sert encore l'ancien code.
    sansMigration: true,
    lancer(db, _, argv) {
      const reste = lire(argv, {}).positionals;
      if (reste.length !== 1) throw new Error("usage: thot backup <destination>");
      const disparus = sauvegarder(db, reste[0]);
      console.log(`Sauvegarde dans ${resolve(reste[0])}`);
      if (disparus.length) {
        console.log(`Fichiers disparus pendant la copie, absents de la sauvegarde :`);
        disparus.forEach((f) => console.log(`  ${f}`));
      }
    },
  },
};
