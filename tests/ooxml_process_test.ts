import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vite-plus/test";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { extraireOfficeIsole } from "../src/core/ooxml-processus.ts";
import { COURS_DOCX, DECK, docx, MEDIAS, pptx } from "./office_outils.ts";

test("extraction Office isolée : DOCX et PPTX rendent texte, images, notes et avertissements", async () => {
  const dir = await mkdtemp(join(tmpdir(), "thot-ooxml-"));
  try {
    const cheminDocx = join(dir, "cours.docx");
    const cheminPptx = join(dir, "cours.pptx");
    await writeFile(cheminDocx, await COURS_DOCX());
    await writeFile(cheminPptx, await pptx(DECK, { medias: MEDIAS, ordre: [3, 0, 1, 2] }));

    const extDocx = await extraireOfficeIsole({
      format: "docx",
      chemin: cheminDocx,
      titre: "Repli",
    });
    assertEquals(extDocx.parties[0], { texte: "La Casa Batlló", section: "La Casa Batlló" });
    assertEquals(extDocx.images.length, 1);
    assert(extDocx.images[0].octets instanceof Uint8Array);
    assertEquals(extDocx.images[0].mime, "image/png");
    assertEquals(extDocx.images[0].section, "Les détails");
    assertEquals(extDocx.avertissements, []);

    const extPptx = await extraireOfficeIsole({
      format: "pptx",
      chemin: cheminPptx,
      masquees: false,
    });
    assertEquals(extPptx.parties[1].section, "Diapositive 2 : L'Art nouveau");
    assertEquals(extPptx.images.length, 2);
    assert(extPptx.images.every((i) => i.octets instanceof Uint8Array));
    assertEquals(
      extPptx.images.map((i) => i.octets[39]),
      [1, 2],
    );
    assertEquals(extPptx.notes, [
      { diapositive: 2, texte: "Corrigé de l'évaluation : la réponse est 1907." },
    ]);
    assertEquals(
      extPptx.avertissements[0],
      "Diapositives masquées, exclues du texte : diapositive 4.",
    );
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("extraction Office isolée : propage les erreurs d'archive ou de XML et respecte le bac à sable", async () => {
  const dir = await mkdtemp(join(tmpdir(), "thot-ooxml-"));
  try {
    const casse = join(dir, "casse.docx");
    await writeFile(casse, await docx("<w:p b c d/>"));
    await assertRejects(
      () => extraireOfficeIsole({ format: "docx", chemin: casse, titre: "Repli" }),
      Error,
      "XML illisible dans « word/document.xml »",
    );

    await assertRejects(
      () =>
        extraireOfficeIsole({
          format: "pptx",
          chemin: join(dir, "absent.pptx"),
        }),
      Error,
      "ENOENT",
    );

    // Le processus enfant n'a ni écriture disque ni lecture hors du code et du fichier déposé.
    const secret = join(dir, "secret.txt");
    await writeFile(secret, "confidentiel");
    const tentativeEcriture = join(dir, "ecrire.mjs");
    const sortie = JSON.stringify(join(dir, "sortie.txt"));
    await writeFile(
      tentativeEcriture,
      `import { writeFileSync } from "node:fs";
       process.once("message", () => { writeFileSync(${sortie}, "x"); });`,
    );
    await assertRejects(
      () =>
        extraireOfficeIsole(
          { format: "docx", chemin: casse, titre: "Repli" },
          { script: tentativeEcriture },
        ),
      Error,
      "Access to this API has been restricted",
    );

    const tentativeLecture = join(dir, "lire.mjs");
    await writeFile(
      tentativeLecture,
      `import { readFileSync } from "node:fs";
       process.once("message", () => { readFileSync(${JSON.stringify(secret)}, "utf8"); });`,
    );
    await assertRejects(
      () =>
        extraireOfficeIsole(
          { format: "docx", chemin: casse, titre: "Repli" },
          { script: tentativeLecture },
        ),
      Error,
      "Access to this API has been restricted",
    );
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("extraction Office isolée : tue par SIGKILL un enfant bloqué au-delà du délai ou sur AbortSignal", async () => {
  const dir = await mkdtemp(join(tmpdir(), "thot-ooxml-"));
  try {
    const fichier = join(dir, "cours.docx");
    await writeFile(fichier, await COURS_DOCX());

    // Un script qui bloque complètement la boucle d'événements : seul SIGKILL l'interrompt.
    const bloque = join(dir, "bloque.mjs");
    await writeFile(bloque, `process.once("message", () => { while (true) {} });`);

    const debut = Date.now();
    await assertRejects(
      () =>
        extraireOfficeIsole(
          { format: "docx", chemin: fichier, titre: "Repli" },
          { delaiMs: 150, script: bloque },
        ),
      Error,
      "au-delà de 0.15 secondes",
    );
    assert(Date.now() - debut < 5_000, "le délai coupe l'enfant bloqué sans attendre");

    // Un signal déjà annulé évite de lancer le processus.
    const deja = new AbortController();
    deja.abort(new Error("arrêt immédiat"));
    await assertRejects(
      () =>
        extraireOfficeIsole(
          { format: "pptx", chemin: fichier },
          { signal: deja.signal, script: bloque },
        ),
      Error,
      "arrêt immédiat",
    );

    // Un signal déclenché pendant l'extraction tue l'enfant bloqué immédiatement.
    const controle = new AbortController();
    const enCours = extraireOfficeIsole(
      { format: "pptx", chemin: fichier },
      { signal: controle.signal, delaiMs: 30_000, script: bloque },
    );
    setTimeout(() => controle.abort(), 100);
    await assertRejects(() => enCours, Error, "PPTX : extraction interrompue.");
  } finally {
    await rm(dir, { recursive: true });
  }
});
