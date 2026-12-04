import { rm } from "node:fs/promises";
import { test } from "vite-plus/test";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { chercherFts } from "../src/core/recherche.ts";
import { filtreCitable } from "../src/app/acces.ts";
import type { Db } from "../src/app/db.ts";
import { deposer, valider } from "../src/app/depot.ts";
import { revendiquer, statuer, traiter } from "../src/app/ingestion.ts";
import { environnement, fauxModeles, session } from "./outils.ts";
import { CHAMPS, enc, formulaire, PAGE } from "./source_outils.ts";

type Prof = Awaited<ReturnType<typeof session>>;

async function avecProf(f: (ctx: { db: Db; prof: Prof }) => Promise<void>) {
  const { db, dir } = await environnement();
  try {
    const prof = await session(db, fauxModeles().modeles, "enseignant");
    await f({ db, prof });
  } finally {
    db.close();
    await rm(dir, { recursive: true });
  }
}

async function deposerWeb(
  db: Db,
  prof: Prof,
  contenu: Uint8Array,
  nom: string,
  champs: Record<string, string> = CHAMPS,
) {
  const reponse = await prof.requete("/prof/depot", {
    method: "POST",
    body: formulaire(champs, contenu, nom),
  });
  assertEquals(reponse.status, 200);
  const id = db.prepare("SELECT id FROM sources ORDER BY rowid DESC LIMIT 1").get()!.id as string;
  return { id, html: await reponse.text() };
}

const statutDe = (db: Db, id: string) =>
  db.prepare("SELECT statut, statut_par, statut_le FROM sources WHERE id = ?").get(id)! as {
    statut: string;
    statut_par: string | null;
    statut_le: string | null;
  };

test("dépôt web propre : certifié, indexé et lisible par l'élève dès la fin de l'extraction", () =>
  avecProf(async ({ db, prof }) => {
    const { id, html } = await deposerWeb(
      db,
      prof,
      enc("# HTTP\n\nLe protocole HTTP sert les pages web.\n"),
      "http.md",
    );
    assertStringIncludes(html, "Voir mes supports");

    const eleve = await session(db, fauxModeles().modeles, "eleve");
    assertEquals((await eleve.requete(`/eleve/sources/${id}`)).status, 404);

    await traiter(db, revendiquer(db)!, fauxModeles().modeles);

    const s = statutDe(db, id);
    assertEquals([s.statut, s.statut_par], ["certifiee", "Compte enseignant"]);
    assert(s.statut_le);
    assertEquals(chercherFts(db, "protocole HTTP", filtreCitable(db, { lecteur: null })).length, 1);
    assertEquals((await eleve.requete(`/eleve/sources/${id}`)).status, 200);
  }));

test("dépôt web avec relire=1 : reste à relire et caché des élèves", () =>
  avecProf(async ({ db, prof }) => {
    const { id } = await deposerWeb(
      db,
      prof,
      enc("# HTTP\n\nLe protocole HTTP sert les pages web.\n"),
      "http.md",
      { ...CHAMPS, relire: "1" },
    );

    await traiter(db, revendiquer(db)!, fauxModeles().modeles);
    assertEquals(statutDe(db, id).statut, "a_relire");

    const eleve = await session(db, fauxModeles().modeles, "eleve");
    assertEquals((await eleve.requete(`/eleve/sources/${id}`)).status, 404);
  }));

test("dépôt hors web (import CLI) : reste à relire après une extraction propre", () =>
  avecProf(async ({ db }) => {
    const v = valider({ titre: "Import CLI", type_document: "cours" });
    assert("meta" in v);
    const { source_id } = await deposer(db, {
      meta: v.meta,
      nomFichier: "cli.md",
      octets: enc("# Import CLI\n\nTexte propre.\n"),
      format: "md",
      enseignant: "Opérateur",
      audience: "eleves",
      reponses: true,
    });
    await traiter(db, revendiquer(db)!, fauxModeles().modeles);
    assertEquals(statutDe(db, source_id).statut, "a_relire");
  }));

test("dépôt web avec avertissement d'extraction : reste à relire et montre la cause", () =>
  avecProf(async ({ db, prof }) => {
    const { id } = await deposerWeb(
      db,
      prof,
      enc("# Schéma\n\nVoir ![architecture](./fig.png) ci-contre.\n"),
      "schema.md",
    );
    await traiter(db, revendiquer(db)!, fauxModeles().modeles);

    assertEquals(statutDe(db, id).statut, "a_relire");
    const biblio = await (await prof.requete("/prof")).text();
    assertStringIncludes(biblio, "à relire · 1 avertissement");
    assertStringIncludes(biblio, "Relire les ressources en attente");

    const relecture = await (await prof.requete("/prof/relecture")).text();
    assertStringIncludes(relecture, "Avertissements");
    assertStringIncludes(relecture, "fig.png");
  }));

test("dépôt web en langue non prise en charge ou vide : reste à relire", () =>
  avecProf(async ({ db, prof }) => {
    const de = await deposerWeb(db, prof, enc("# Kapitel\n\nEin Text auf Deutsch.\n"), "de.md", {
      ...CHAMPS,
      titre: "Allemand",
      langue: "de",
    });
    const vide = await deposerWeb(
      db,
      prof,
      enc("<html><h1></h1><body></body></html>"),
      "vide.html",
      {
        ...CHAMPS,
        titre: "Vide",
      },
    );
    let job;
    while ((job = revendiquer(db))) await traiter(db, job, fauxModeles().modeles);
    assertEquals(
      [statutDe(db, de.id).statut, statutDe(db, vide.id).statut],
      ["a_relire", "a_relire"],
    );
  }));

test("rejetée pendant l'extraction : reste rejetée à la fin du travail", () =>
  avecProf(async ({ db, prof }) => {
    const { id } = await deposerWeb(db, prof, enc("# Cours\n\nUn texte propre.\n"), "cours.md");
    statuer(db, id, "rejetee", "Prof");
    await traiter(db, revendiquer(db)!, fauxModeles().modeles);
    assertEquals(statutDe(db, id).statut, "rejetee");
  }));

test("échec d'indexation pendant la certification automatique : tout est annulé et le travail échoue", () =>
  avecProf(async ({ db, prof }) => {
    const { id } = await deposerWeb(db, prof, enc("# Cours\n\nUn texte propre.\n"), "cours.md");
    db.exec(`CREATE TRIGGER index_indisponible BEFORE INSERT ON chunks
      BEGIN SELECT RAISE(ABORT, 'Index indisponible'); END`);
    await traiter(db, revendiquer(db)!, fauxModeles().modeles);

    const s = statutDe(db, id);
    assertEquals([s.statut, s.statut_par, s.statut_le], ["a_relire", null, null]);
    assertEquals(
      db.prepare("SELECT etat FROM ingestion_jobs WHERE source_id = ?").get(id)!.etat,
      "failed",
    );
    const fiche = await (await prof.requete(`/prof/sources/${id}`)).text();
    assertStringIncludes(fiche, "Le traitement a échoué");
    assert(!fiche.includes("Certifier la source la rend disponible"));
  }));

test("panne de légende : n'empêche pas la certification automatique d'un document propre", () =>
  avecProf(async ({ db, prof }) => {
    const { id } = await deposerWeb(db, prof, PAGE, "casa.html");
    const { modeles } = fauxModeles();
    modeles.legender = () => Promise.reject(new Error("vision indisponible"));

    await traiter(db, revendiquer(db)!, modeles);
    assertEquals(statutDe(db, id).statut, "certifiee");
    const fiche = await (await prof.requete(`/prof/sources/${id}`)).text();
    assertStringIncludes(fiche, "Légende non produite: vision indisponible");
  }));

test("prise en main : une instance neuve mène au dépôt, sans certification manuelle", () =>
  avecProf(async ({ prof }) => {
    assertEquals((await prof.requete("/prof")).headers.get("location"), "/prof/depot");
    const page = await (await prof.requete("/prof?q=")).text();
    assertStringIncludes(page, "Pour commencer");
    assertStringIncludes(page, "Déposer des ressources");
    assert(!page.includes("Relire et certifier"));
    assert(!page.includes("Relire les ressources en attente"));
  }));
