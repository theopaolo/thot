import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vite-plus/test";
import { assertEquals, assertThrows } from "@std/assert";
import { RACINE } from "../src/app/config.ts";
import { cacheModeles, connexion, migrer } from "../src/app/db.ts";
import { environnement } from "./outils.ts";

test("les migrations se rejouent sans effet", async () => {
  const { db } = await environnement();
  try {
    assertEquals(migrer(db), []);
    const index = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all()
        .map((r) => r.name as string),
    );
    for (const nom of [
      "ingestion_jobs_source",
      "source_cours_cours",
      "source_cours_theme",
      "relectures_activite",
      "tentatives_compte",
      "tentatives_cree",
      "messages_cree",
      "lectures_lu",
      "sources_statut",
      "activites_etat",
    ]) {
      assertEquals(index.has(nom), true, `index ${nom} manquant`);
    }
  } finally {
    db.close();
  }
});

test("la migration efface les jugements anciens et ne se rejoue pas", async () => {
  const { db } = await environnement();
  try {
    db.exec("ALTER TABLE messages DROP COLUMN generation_id");
    db.prepare("DELETE FROM migrations WHERE nom = '0005_coherence.sql'").run();
    cacheModeles(db).ecrire("ancien", JSON.stringify({ reasoning: "PrivateName" }));
    assertEquals(migrer(db), ["0005_coherence.sql"]);
    assertEquals(db.prepare("SELECT count(*) n FROM cache_modeles").get()!.n, 0);
    cacheModeles(db).ecrire("legende", "image");
    assertEquals(migrer(db), []);
    assertEquals(cacheModeles(db).lire("legende"), "image");
  } finally {
    db.close();
  }
});

test("la migration 0034 refuse une base qui mélange plusieurs school_id", async () => {
  const dir = await mkdtemp(join(tmpdir(), "thot-mig34-"));
  const db = connexion(join(dir, "state.sqlite3"));
  try {
    db.exec("CREATE TABLE migrations (nom TEXT PRIMARY KEY, applique_le TEXT NOT NULL)");
    const jusqua33 = [
      "0001_depot.sql",
      "0002_mvp.sql",
      "0003_suggestions.sql",
      "0004_pilote.sql",
      "0005_coherence.sql",
      "0006_instance.sql",
      "0007_domaines.sql",
      "0008_acces.sql",
      "0009_membres.sql",
      "0010_liens.sql",
      "0011_revisions.sql",
      "0012_reglages.sql",
      "0013_conversations.sql",
      "0014_reponses.sql",
      "0015_lots.sql",
      "0016_comparaison.sql",
      "0017_suppression.sql",
      "0018_themes.sql",
      "0019_activites.sql",
      "0020_credits.sql",
      "0021_images_section.sql",
      "0024_explications.sql",
      "0025_termes.sql",
      "0026_series.sql",
      "0027_lectures.sql",
      "0028_connexions.sql",
      "0029_images_revision.sql",
      "0030_images_numero.sql",
      "0031_genres.sql",
      "0032_index.sql",
      "0033_cache_source.sql",
    ];
    for (const nom of jusqua33) {
      db.exec(await readFile(join(RACINE, "migrations", nom), "utf8"));
      db.prepare("INSERT INTO migrations VALUES (?, 'fixture')").run(nom);
    }
    db.exec(
      "INSERT INTO instance (singleton, id, school_id, nom, mode) VALUES (1, 'inst', 'ecole-a', 'Thot', 'shared')",
    );
    db.exec(`INSERT INTO sources
      (id, school_id, titre, metadonnees, fichier, format, checksum, octets, enseignant, cree_le)
      VALUES ('s1', 'ecole-b', 'Masquée', '{}', 'a.md', 'md', 'abc', 1, 'Prof', 'fixture')`);
    assertThrows(() => migrer(db), Error, "Migration 0034_sans_school_id.sql");
    // La transaction est annulée : la colonne `school_id` reste en place.
    const colonnes = db
      .prepare("PRAGMA table_info(sources)")
      .all()
      .map((c) => c.name);
    assertEquals(colonnes.includes("school_id"), true);
  } finally {
    db.close();
    await rm(dir, { recursive: true });
  }
});
