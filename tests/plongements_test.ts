import { rm } from "node:fs/promises";
import { test } from "vite-plus/test";
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import {
  type Cache,
  clePlongementImage,
  type ConfigModeles,
  openrouter,
  PanneModele,
} from "../src/core/modeles.ts";
import {
  decoderVecteur,
  encoderVecteur,
  enregistrerPlongement,
  imagesProches,
  normaliserL2,
  produitScalaire,
} from "../src/core/plongements.ts";
import { chercher } from "../src/core/recherche.ts";
import { demander } from "../src/core/reponse.ts";
import { filtreCitable } from "../src/app/acces.ts";
import { creerCompte } from "../src/app/comptes.ts";
import { config } from "../src/app/config.ts";
import { cacheModeles, type Db } from "../src/app/db.ts";
import { type Audience, deposer, valider } from "../src/app/depot.ts";
import { cours, matiere } from "../src/app/domaines.ts";
import { revendiquer, statuer, supprimerSource, traiter } from "../src/app/ingestion.ts";
import { environnement, fauxModeles, session } from "./outils.ts";

// PNG 1×1 valide minimal (signature + IHDR + IDAT + IEND).
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

// Autre PNG 1×1 (pixel rouge) pour disposer de checksums distincts.
const PNG_B = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

const PNG_C = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

const CONFIG_TEST: ConfigModeles = {
  cle: "test",
  legende: "vision",
  plongementImage: "google/gemini-embedding-2",
  reclasseur: "rerank",
  generation: "generation",
  soutien: "juge",
};

async function deposerImage(
  db: Db,
  titre: string,
  octets: Uint8Array,
  {
    audience = "eleves" as Audience,
    coursId,
    certifier = true,
    legende = "Une œuvre.",
    vecteur,
  }: {
    audience?: Audience;
    coursId?: string;
    certifier?: boolean;
    legende?: string;
    vecteur?: number[];
  } = {},
) {
  const v = valider({ titre, type_document: "cours" });
  assert("meta" in v);
  const { source_id } = await deposer(db, {
    meta: v.meta,
    nomFichier: `${titre.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`,
    format: "png",
    enseignant: "Prof",
    audience,
    reponses: true,
    liens: coursId ? [{ cours_id: coursId, theme_id: null }] : undefined,
    octets,
  });
  const { modeles } = fauxModeles({
    legende,
    plongerImage: vecteur && (() => normaliserL2(vecteur)),
  });
  await traiter(db, revendiquer(db)!, modeles);
  if (certifier) statuer(db, source_id, "certifiee", "Test");
  const imageId = db
    .prepare("SELECT id FROM images WHERE source_id = ? ORDER BY position LIMIT 1")
    .get(source_id)!.id as string;
  return { sourceId: source_id, imageId };
}

test("normalisation L2, encodage BLOB (y compris offset non aligné) et produit scalaire", () => {
  const v = normaliserL2([3, 4, 0]);
  assert(Math.abs(v[0] - 0.6) < 1e-6);
  assert(Math.abs(v[1] - 0.8) < 1e-6);
  assertEquals(v[2], 0);
  assert(Math.abs(produitScalaire(v, v) - 1) < 1e-6);

  const brut = encoderVecteur(v);
  assertEquals(brut.byteLength, 12);
  // Décalage de 1 octet : byteOffset non multiple de 4.
  const decale = new Uint8Array(brut.byteLength + 1);
  decale.set(brut, 1);
  const relu = decoderVecteur(decale.subarray(1));
  assertEquals(relu.length, 3);
  assert(Math.abs(produitScalaire(v, relu) - 1) < 1e-6);

  assertThrows(() => normaliserL2([]));
  assertThrows(() => normaliserL2([0, 0, 0]));
  assertThrows(() => normaliserL2([1, Number.NaN]));
});

test("openrouter : le plongement d'image se met en cache avec source_id, celui d'une question jamais, et vide désactive", async () => {
  const fetchOrig = globalThis.fetch;
  const valeurs = new Map<string, { valeur: string; sourceId?: string }>();
  const cache: Cache = {
    lire: (k) => valeurs.get(k)?.valeur,
    ecrire: (k, v, sourceId) => {
      valeurs.set(k, { valeur: v, sourceId });
    },
  };
  try {
    const inactif = openrouter({ ...CONFIG_TEST, plongementImage: "" }, cache);
    assertEquals(inactif.plongement, undefined);

    const appels: { url: string; corps: any }[] = [];
    globalThis.fetch = async (url, init) => {
      const corps = JSON.parse(String(init?.body));
      appels.push({ url: String(url), corps });
      return Response.json({ data: [{ embedding: [3, 4] }] });
    };
    const modeles = openrouter(CONFIG_TEST, cache);
    const img1 = await modeles.plongement!.image(PNG, "image/png", undefined, "src-img");
    const img2 = await modeles.plongement!.image(PNG, "image/png", undefined, "src-img");
    assertEquals(appels.length, 1);
    assert(appels[0].url.endsWith("/embeddings"));
    assertEquals(appels[0].corps.input_type, "search_document");
    assertEquals(appels[0].corps.provider, { zdr: true, data_collection: "deny" });
    assert(Math.abs(img1[0] - 0.6) < 1e-6);
    assertEquals(img2[0], img1[0]);
    const cle = await clePlongementImage(CONFIG_TEST.plongementImage!, PNG, "image/png");
    assertEquals([...valeurs.keys()], [cle]);
    assertEquals(valeurs.get(cle)?.sourceId, "src-img");

    await modeles.plongement!.texte("question élève secrète");
    await modeles.plongement!.texte("question élève secrète");
    assertEquals(appels.length, 3);
    assertEquals(appels[1].corps.input_type, "search_query");
    assertEquals(valeurs.size, 1);

    globalThis.fetch = async () => Response.json({ data: [{ embedding: [] }] });
    const err = await assertRejects(() => modeles.plongement!.texte("test"), PanneModele);
    assertEquals(err.code, "MODEL_INVALID_RESPONSE");
  } finally {
    globalThis.fetch = fetchOrig;
  }
});

test("recherche hybride : rappelle par similarité visuelle, déduplique et respecte FILTRE_ACCES", async () => {
  const { db, dir } = await environnement();
  try {
    const m = matiere(db, "Arts", "arts-appliques");
    const coursA = cours(db, m, "Cours A");
    const coursB = cours(db, m, "Cours B");

    // Image visible dans Cours A dont le texte/légende ne contient aucun mot de la requête.
    const visible = await deposerImage(db, "Maison Casa Batllo", PNG, {
      coursId: coursA,
      legende: "Façade ondulée bleue et verte.",
      vecteur: [1, 0, 0],
    });
    // Image privée (jamais visible par un élève) avec le même vecteur exact.
    await deposerImage(db, "Document Prive", PNG_B, {
      audience: "prive",
      coursId: coursA,
      legende: "Image confidentielle.",
      vecteur: [1, 0, 0],
    });
    // Image d'un autre cours (Cours B) avec le même vecteur exact.
    await deposerImage(db, "Autre Cours", PNG_C, {
      coursId: coursB,
      legende: "Image d'un autre cours.",
      vecteur: [1, 0, 0],
    });

    const docsReclasses: string[][] = [];
    const { modeles } = fauxModeles({
      plongerTexte: () => normaliserL2([1, 0, 0]),
    });
    const reclasserOrig = modeles.reclasser;
    modeles.reclasser = (q, docs, signal) => {
      docsReclasses.push(docs);
      return reclasserOrig(q, docs, signal);
    };

    await creerCompte(db, "ea", "Élève A", "eleve");
    const eleveAId = db.prepare("SELECT id FROM comptes WHERE identifiant = 'ea'").get()!
      .id as string;
    const eleveA = { id: eleveAId, enseignant: false };
    db.prepare("INSERT INTO membres_cours (cours_id, compte_id) VALUES (?, ?)").run(
      coursA,
      eleveA.id,
    );

    const filtre = filtreCitable(db, { lecteur: eleveA });
    // Requête sans aucun mot commun avec le titre ou la légende : FTS5 renvoie 0 candidat.
    const r = await chercher(
      db,
      modeles,
      "balcons qui ressemblent à des têtes de mort",
      filtre,
      0.5,
    );
    assertEquals(r.retenus.length, 1);
    assertEquals(r.retenus[0].source_id, visible.sourceId);
    assertEquals(docsReclasses.length, 1);

    // Requête qui matche AUSSI en FTS5 : le chunk est dédupliqué avant le reclasseur.
    docsReclasses.length = 0;
    const r2 = await chercher(db, modeles, "façade ondulée bleue", filtre, 0.5);
    assertEquals(docsReclasses[0].length, 1);
    assertEquals(r2.retenus[0].source_id, visible.sourceId);
  } finally {
    db.close();
    await rm(dir, { recursive: true });
  }
});

test("repli transparent si le plongement de la question échoue : FTS5 seul fonctionne et le journal note la panne", async () => {
  const { db, dir } = await environnement();
  try {
    const s = await deposerImage(db, "Chaise rouge bleu", PNG, {
      legende: "Chaise géométrique en bois peint en rouge et bleu.",
      vecteur: [1, 0, 0],
    });
    const { modeles } = fauxModeles({
      plongerTexte: () => Promise.reject(new PanneModele("timeout embeddings")),
      sorties: [
        JSON.stringify({
          affirmations: [
            {
              texte: "Cette chaise est peinte en rouge et bleu.",
              extrait: 1,
              citation: "Chaise géométrique en bois peint en rouge et bleu",
            },
          ],
        }),
      ],
    });
    const filtre = filtreCitable(db, { lecteur: null });
    const r = await chercher(db, modeles, "chaise rouge bleu", filtre, 0.5);
    assertEquals(r.retenus.length, 1);
    assertEquals(r.retenus[0].source_id, s.sourceId);
    assertEquals(r.pannePlongement, "timeout embeddings");

    const rep = await demander(db, modeles, "chaise rouge bleu", filtre, 0.5);
    assertEquals(rep.resultat.etat, "answered");
    assertEquals(rep.journal.plongement_indisponible, "timeout embeddings");
  } finally {
    db.close();
    await rm(dir, { recursive: true });
  }
});

test("ingestion : échec du plongement non bloquant, conservation par checksum et purge RGPD", async () => {
  const { db, dir } = await environnement();
  try {
    // 1. Échec du plongement : l'ingestion et la légende réussissent quand même.
    const v1 = valider({ titre: "Oeuvre Panne", type_document: "cours" });
    assert("meta" in v1);
    const { source_id: idPanne } = await deposer(db, {
      meta: v1.meta,
      nomFichier: "panne.png",
      format: "png",
      enseignant: "Prof",
      audience: "eleves",
      reponses: true,
      octets: PNG,
    });
    const { modeles: mPanne } = fauxModeles({
      legende: "Légende préservée malgré la panne.",
      plongerImage: () => Promise.reject(new PanneModele("service embeddings en panne")),
    });
    await traiter(db, revendiquer(db)!, mPanne);
    const job = db.prepare("SELECT etat FROM ingestion_jobs WHERE source_id = ?").get(idPanne);
    const img = db.prepare("SELECT id, legende FROM images WHERE source_id = ?").get(idPanne);
    assertEquals(job?.etat, "awaiting_review");
    assertEquals(img?.legende, "Légende préservée malgré la panne.");
    assertEquals(
      db.prepare("SELECT count(*) n FROM plongements_images WHERE image_id = ?").get(img!.id)?.n,
      0,
    );

    // 2. Conservation par checksum lors d'une réextraction et purge RGPD via supprimerSource().
    let appelsPlongement = 0;
    const v2 = valider({ titre: "Oeuvre RGPD", type_document: "cours" });
    assert("meta" in v2);
    const { source_id: idRgpd } = await deposer(db, {
      meta: v2.meta,
      nomFichier: "rgpd.png",
      format: "png",
      enseignant: "Prof",
      audience: "eleves",
      reponses: true,
      octets: PNG_B,
    });
    const { modeles: mOk } = fauxModeles({
      plongerImage: () => {
        appelsPlongement++;
        return normaliserL2([0, 1, 0]);
      },
    });
    await traiter(db, revendiquer(db)!, mOk);
    assertEquals(appelsPlongement, 1);
    const imgRgpd = db.prepare("SELECT id FROM images WHERE source_id = ?").get(idRgpd)!
      .id as string;
    assertEquals(
      db.prepare("SELECT count(*) n FROM plongements_images WHERE image_id = ?").get(imgRgpd)?.n,
      1,
    );
    // Simule une réextraction de la même image (même checksum) : aucun nouvel appel au modèle.
    db.prepare(
      "UPDATE ingestion_jobs SET etat = 'received', tentatives = 0, verrou_expire_le = NULL WHERE source_id = ?",
    ).run(idRgpd);
    await traiter(db, revendiquer(db)!, mOk);
    assertEquals(appelsPlongement, 1);
    assertEquals(
      db.prepare("SELECT count(*) n FROM plongements_images WHERE image_id = ?").get(imgRgpd)?.n,
      1,
    );

    // Ajoute une entrée de cache liée à cette source et vérifie la purge complète.
    cacheModeles(db).ecrire("cle-embed-test", '{"data":[{"embedding":[0,1,0]}]}', idRgpd);
    await supprimerSource(db, idRgpd);
    assertEquals(
      db.prepare("SELECT count(*) n FROM plongements_images WHERE image_id = ?").get(imgRgpd)?.n,
      0,
    );
    assertEquals(cacheModeles(db).lire("cle-embed-test"), undefined);
  } finally {
    db.close();
    await rm(dir, { recursive: true });
  }
});

test("imagesProches et vue « Visuellement proche » respectent strictement les droits d'accès", async () => {
  const { db, dir } = await environnement();
  const ancienModele = config.modeles.plongementImage;
  config.modeles.plongementImage = "faux-embed";
  try {
    const m = matiere(db, "Arts", "arts-appliques");
    const coursA = cours(db, m, "Cours A");
    const coursB = cours(db, m, "Cours B");

    const ref = await deposerImage(db, "Oeuvre Reference", PNG, {
      coursId: coursA,
      vecteur: [1, 0, 0],
    });
    const proche = await deposerImage(db, "Oeuvre Proche Visible", PNG_B, {
      coursId: coursA,
      vecteur: [0.95, 0.31, 0],
    });
    // Très proche mais dans un autre cours, et une autre privée dans le même cours.
    const autreCours = await deposerImage(db, "Oeuvre Secret Autre Cours", PNG_C, {
      coursId: coursB,
      vecteur: [0.99, 0.14, 0],
    });
    const privee = await deposerImage(db, "Oeuvre Privee Prof", PNG_C, {
      audience: "prive",
      coursId: coursA,
      certifier: false,
      vecteur: [0.99, 0.14, 0],
    });
    // La même image déposée dans une autre source visible : une copie, pas une œuvre proche.
    await deposerImage(db, "Copie De La Reference", PNG, { coursId: coursA, vecteur: [1, 0, 0] });
    // Vecteur supplémentaire déjà enregistré via enregistrerPlongement.
    enregistrerPlongement(db, privee.imageId, "faux-embed", normaliserL2([0.99, 0.14, 0]));

    const eleveA = await session(db, fauxModeles().modeles, "eleve", false);
    const idEleveA = db.prepare("SELECT id FROM comptes WHERE role = 'eleve' LIMIT 1").get()!
      .id as string;
    db.prepare("INSERT INTO membres_cours (cours_id, compte_id) VALUES (?, ?)").run(
      coursA,
      idEleveA,
    );

    // Core imagesProches : l'élève A ne voit que `proche`, jamais `autreCours` ni `privee`.
    const listeEleve = imagesProches(
      db,
      ref.imageId,
      "faux-embed",
      filtreCitable(db, { lecteur: { id: idEleveA, enseignant: false }, bibliotheque: true }),
    );
    assertEquals(
      listeEleve.map((x) => x.source_id),
      [proche.sourceId],
    );
    // L'élève A ne peut pas non plus interroger une image hors de son périmètre.
    assertEquals(
      imagesProches(
        db,
        autreCours.imageId,
        "faux-embed",
        filtreCitable(db, { lecteur: { id: idEleveA, enseignant: false }, bibliotheque: true }),
      ),
      [],
    );

    // Page élève /eleve/sources/:id : montre « Visuellement proche » avec uniquement l'œuvre autorisée.
    const pageEleve = await (await eleveA.requete(`/eleve/sources/${ref.sourceId}`)).text();
    assert(pageEleve.includes("Visuellement proche"));
    assert(pageEleve.includes("Oeuvre Proche Visible"));
    assert(!pageEleve.includes("Oeuvre Secret Autre Cours"));
    assert(!pageEleve.includes("Oeuvre Privee Prof"));

    // Page enseignant /prof/sources/:id : montre le bloc avec les sources lisibles par l'enseignant.
    const prof = await session(db, fauxModeles().modeles, "enseignant");
    const pageProf = await (await prof.requete(`/prof/sources/${ref.sourceId}`)).text();
    assert(pageProf.includes("Visuellement proche"));
    assert(pageProf.includes("Oeuvre Proche Visible"));
    assert(pageProf.includes("Oeuvre Secret Autre Cours"));
  } finally {
    config.modeles.plongementImage = ancienModele;
    db.close();
    await rm(dir, { recursive: true });
  }
});
