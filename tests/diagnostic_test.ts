import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "vite-plus/test";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { creerCompte } from "../src/app/comptes.ts";
import { config } from "../src/app/config.ts";
import { maintenant } from "../src/app/db.ts";
import {
  battreWorker,
  DELAI_BATTEMENT_MS,
  diagnostic,
  etatWorker,
  FICHIER_BATTEMENT,
  type Sante,
} from "../src/app/diagnostic.ts";
import { creerApp } from "../src/app/routes.ts";
import { environnement, fauxModeles, publier, session } from "./outils.ts";

test("etatWorker distingue absence, battement frais, battement périmé et fichier corrompu", async () => {
  const { db, dir } = await environnement();
  try {
    const t0 = Date.parse("2026-11-23T10:00:00.000Z");
    assertEquals(etatWorker(dir, t0), { etat: "inconnu", actif: false, vu_le: null, age_ms: null });

    battreWorker(dir, t0);
    assertEquals(etatWorker(dir, t0 + 5_000), {
      etat: "actif",
      actif: true,
      vu_le: "2026-11-23T10:00:00.000Z",
      age_ms: 5_000,
    });
    assertEquals(etatWorker(dir, t0 + DELAI_BATTEMENT_MS).etat, "actif");
    assertEquals(etatWorker(dir, t0 + DELAI_BATTEMENT_MS + 1), {
      etat: "inactif",
      actif: false,
      vu_le: "2026-11-23T10:00:00.000Z",
      age_ms: DELAI_BATTEMENT_MS + 1,
    });

    await writeFile(join(dir, FICHIER_BATTEMENT), "pas-une-date");
    assertEquals(etatWorker(dir, t0), { etat: "inactif", actif: false, vu_le: null, age_ms: null });
  } finally {
    db.close();
    await rm(dir, { recursive: true });
  }
});

test("GET /healthz est public, contourne THOT_ORIGIN et reflète l'état de la base et du worker", async () => {
  const { db, dir } = await environnement();
  const origineAvant = config.origine;
  try {
    config.origine = "https://thot.example.org";
    const app = creerApp(db, fauxModeles().modeles);

    // Contrôle d'hôte actif sur les autres routes, exempté sur /healthz.
    assertEquals((await app.request("http://127.0.0.1:8000/connexion")).status, 421);

    const sansWorker = await app.request("http://127.0.0.1:8000/healthz");
    assertEquals(sansWorker.status, 200);
    assertEquals(sansWorker.headers.get("cache-control"), "no-store");
    const corpsInconnu = (await sansWorker.json()) as Sante;
    assertEquals(corpsInconnu, {
      ok: true,
      db: true,
      worker: { etat: "inconnu", actif: false, vu_le: null, age_ms: null },
    });

    // Battement frais -> 200 actif.
    battreWorker(dir, Date.now());
    const frais = await app.request("http://127.0.0.1:8000/healthz");
    assertEquals(frais.status, 200);
    const corpsFrais = (await frais.json()) as Sante;
    assertEquals(corpsFrais.ok, true);
    assertEquals(corpsFrais.db, true);
    assertEquals(corpsFrais.worker.etat, "actif");
    assertEquals(corpsFrais.worker.actif, true);
    assert(corpsFrais.worker.vu_le !== null);

    // Battement périmé (> 60 s) -> le serveur reste sain (200) mais signale le worker inactif.
    battreWorker(dir, Date.now() - DELAI_BATTEMENT_MS - 10_000);
    const perime = await app.request("http://127.0.0.1:8000/healthz");
    assertEquals(perime.status, 200);
    assertEquals(perime.headers.get("cache-control"), "no-store");
    const corpsPerime = (await perime.json()) as Sante;
    assertEquals(corpsPerime.ok, true);
    assertEquals(corpsPerime.db, true);
    assertEquals(corpsPerime.worker.etat, "inactif");
    assertEquals(corpsPerime.worker.actif, false);

    // Base fermée -> 503 avec db: false (même si le battement du worker est frais).
    battreWorker(dir, Date.now());
    db.close();
    const baseFermee = await app.request("http://127.0.0.1:8000/healthz");
    assertEquals(baseFermee.status, 503);
    const corpsBase = (await baseFermee.json()) as Sante;
    assertEquals(corpsBase.ok, false);
    assertEquals(corpsBase.db, false);
  } finally {
    config.origine = origineAvant;
    try {
      db.close();
    } catch {
      /* déjà fermée */
    }
    await rm(dir, { recursive: true });
  }
});

test("/administration/diagnostic est réservé à l'administrateur et reflète les indicateurs 24 h", async () => {
  const { db, dir } = await environnement();
  try {
    const { modeles } = fauxModeles();
    const eleve = await session(db, modeles, "eleve");
    const prof = await session(db, modeles, "enseignant");
    const admin = await session(db, modeles, "enseignant");
    db.prepare(
      "UPDATE comptes SET administrateur = 1 WHERE id = (SELECT id FROM comptes WHERE role = 'enseignant' ORDER BY rowid DESC LIMIT 1)",
    ).run();

    // Contrôle d'accès : anonyme redirigé, élève et enseignant non-admin refusés (403).
    const anonyme = await admin.app.request("/administration/diagnostic");
    assertEquals(anonyme.status, 302);
    assertEquals(anonyme.headers.get("location"), "/connexion");
    assertEquals((await eleve.requete("/administration/diagnostic")).status, 403);
    assertEquals((await prof.requete("/administration/diagnostic")).status, 403);

    // Données de test : messages récents (< 24 h) et un ancien (> 24 h, à exclure).
    await creerCompte(db, "eleve-diag", "Élève Diag", "eleve");
    const compteId = db.prepare("SELECT id FROM comptes WHERE identifiant = 'eleve-diag'").get()!
      .id as string;

    const now = Date.now();
    const recent = maintenant(now - 2 * 3600_000);
    const ancien = maintenant(now - 48 * 3600_000);
    const insererMessage = (
      id: string,
      etat: string,
      journal: Record<string, unknown> | null,
      creeLe: string,
    ) =>
      db
        .prepare(
          `INSERT INTO messages (id, compte_id, question, etat, journal, cree_le, maj_le)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          compteId,
          `Question ${id}`,
          etat,
          journal ? JSON.stringify(journal) : null,
          creeLe,
          creeLe,
        );

    insererMessage(
      "m1",
      "answered",
      {
        juge_indisponible: "délai dépassé",
        revendications: 2,
        attente_ms: 100,
        traitement_ms: 1000,
      },
      recent,
    );
    insererMessage(
      "m2",
      "answered",
      {
        juge_indisponible: "503",
        reclasseur_indisponible: "panne reclasseur",
        revendications: 1,
        attente_ms: 300,
        traitement_ms: 2000,
      },
      recent,
    );
    insererMessage(
      "m3",
      "out_of_corpus",
      {
        reformulation_indisponible: "panne reformulation",
        traduction_indisponible: "panne traduction",
        revendications: 3,
        attente_ms: 500,
        traitement_ms: 4000,
      },
      recent,
    );
    insererMessage("m4", "failed", { reclasseur_indisponible: "timeout" }, recent);
    insererMessage("m5", "annule", null, recent);
    insererMessage("m6", "en_attente", { demande_ms: now }, recent);
    insererMessage("m7", "en_cours", { demande_ms: now }, recent);
    // Ancien message (> 24 h) : ne doit pas entrer dans les compteurs 24 h.
    insererMessage(
      "m-old",
      "answered",
      {
        juge_indisponible: "ancien",
        reclasseur_indisponible: "ancien",
        revendications: 4,
        attente_ms: 99_999,
        traitement_ms: 99_999,
      },
      ancien,
    );

    // Travaux d'ingestion dans différents états, dont deux échecs.
    const sRecu = await publier(db, "Document en attente");
    const sExtrait = await publier(db, "Document en extraction");
    const sEnrichi = await publier(db, "Document en enrichissement");
    const sEchec1 = await publier(db, "PDF cassé");
    const sEchec2 = await publier(db, "DOCX chiffré");

    db.prepare("UPDATE ingestion_jobs SET etat = 'received' WHERE source_id = ?").run(sRecu);
    db.prepare("UPDATE ingestion_jobs SET etat = 'extracting' WHERE source_id = ?").run(sExtrait);
    db.prepare("UPDATE ingestion_jobs SET etat = 'enriching' WHERE source_id = ?").run(sEnrichi);
    db.prepare(
      "UPDATE ingestion_jobs SET etat = 'failed', erreur = ?, tentatives = 2, maj_le = ? WHERE source_id = ?",
    ).run("PDF protégé par mot de passe", maintenant(now - 600_000), sEchec1);
    db.prepare(
      "UPDATE ingestion_jobs SET etat = 'failed', erreur = ?, tentatives = 3, maj_le = ? WHERE source_id = ?",
    ).run("Document chiffré refusé", maintenant(now - 60_000), sEchec2);

    battreWorker(dir, now - 5_000);

    const bilan = diagnostic(db, dir, now);
    assertEquals(bilan.worker.etat, "actif");
    assertEquals(bilan.questions, {
      total: 7,
      answered: 2,
      out_of_corpus: 1,
      failed: 1,
      annule: 1,
      en_attente: 1,
      en_cours: 1,
    });
    assertEquals(bilan.degradations, {
      juge_indisponible: 2,
      reclasseur_indisponible: 2,
      reformulation_indisponible: 1,
      traduction_indisponible: 1,
      reprises: 2,
    });
    assertEquals(bilan.latence, {
      attente_mediane_ms: 300,
      traitement_mediane_ms: 2000,
    });
    assertEquals(bilan.ingestion.received, 1);
    assertEquals(bilan.ingestion.extracting, 1);
    assertEquals(bilan.ingestion.enriching, 1);
    assertEquals(bilan.ingestion.failed, 2);
    assertEquals(bilan.ingestion.echecs.length, 2);
    assertEquals(bilan.ingestion.echecs[0].titre, "DOCX chiffré");
    assertEquals(bilan.ingestion.echecs[0].erreur, "Document chiffré refusé");
    assertEquals(bilan.ingestion.echecs[1].titre, "PDF cassé");

    // Rendu HTML pour l'administrateur.
    const r = await admin.requete("/administration/diagnostic");
    assertEquals(r.status, 200);
    const page = await r.text();
    assertStringIncludes(page, 'href="/administration/diagnostic" aria-current="page"');
    assertStringIncludes(page, "Actif");
    assertStringIncludes(page, "juge_indisponible");
    assertStringIncludes(page, "reclasseur_indisponible");
    assertStringIncludes(page, "reformulation_indisponible");
    assertStringIncludes(page, "traduction_indisponible");
    assertStringIncludes(page, "revendications &gt; 1");
    assertStringIncludes(page, "DOCX chiffré");
    assertStringIncludes(page, "Document chiffré refusé");
    assertStringIncludes(page, "PDF cassé");
    assertStringIncludes(page, `/prof/sources/${sEchec2}`);

    // L'onglet Diagnostic est également présent sur /administration.
    const reglages = await admin.requete("/administration");
    assertEquals(reglages.status, 200);
    assertStringIncludes(await reglages.text(), 'href="/administration/diagnostic"');
  } finally {
    db.close();
    await rm(dir, { recursive: true });
  }
});
