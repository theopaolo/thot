import { readFile } from "node:fs/promises";
import type { Extraction } from "./document.ts";
import { extraireDocx } from "./docx.ts";
import { extrairePptx, type Note } from "./pptx.ts";

export type RequeteOffice =
  | { format: "docx"; chemin: string; titre: string }
  | { format: "pptx"; chemin: string; masquees?: boolean };

export type ReponseOffice =
  | { ok: true; resultat: Extraction & { notes?: Note[] } }
  | { ok: false; erreur: string };

const envoyer = (message: ReponseOffice) =>
  new Promise<void>((resoudre, rejeter) => {
    if (!process.send) return rejeter(new Error("Canal IPC absent."));
    process.send(message, undefined, undefined, (err) => {
      if (err) rejeter(err);
      else {
        process.disconnect?.();
        resoudre();
      }
    });
  });

process.once("message", (requete: RequeteOffice) => {
  void (async () => {
    try {
      const octets = await readFile(requete.chemin);
      const brut =
        requete.format === "docx"
          ? await extraireDocx(octets, requete.titre)
          : extrairePptx(octets, requete.masquees === true);
      // Une entrée non compressée partage le tampon de toute l'archive : copier sa tranche évite
      // d'envoyer l'archive entière sur le canal IPC.
      const resultat: Extraction & { notes?: Note[] } = {
        ...brut,
        images: brut.images.map((im) =>
          im.octets.byteLength === im.octets.buffer.byteLength
            ? im
            : { ...im, octets: im.octets.slice() },
        ),
      };
      await envoyer({ ok: true, resultat });
    } catch (e) {
      const erreur = e instanceof Error ? e.message : String(e);
      try {
        await envoyer({ ok: false, erreur });
      } catch {
        process.stderr.write(`${erreur}\n`);
      }
      process.exitCode = 1;
    }
  })();
});
