import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Extraction } from "./document.ts";
import { BORNES } from "./ooxml.ts";
import type { ReponseOffice, RequeteOffice } from "./ooxml-enfant.ts";
import type { Note } from "./pptx.ts";

const RACINE = fileURLToPath(new URL("../../", import.meta.url));
const ENFANT = fileURLToPath(new URL("./ooxml-enfant.ts", import.meta.url));
const MEMOIRE_MO = 512;

export type OptionsOfficeIsole = {
  signal?: AbortSignal;
  delaiMs?: number;
  memoireMo?: number;
  /** Pour les tests : remplacer le script enfant. */
  script?: string;
};

/** Chemin réel si la cible existe (résout les liens comme `/var` -> `/private/var`), sinon absolu. */
function cheminReel(chemin: string): string {
  const absolu = resolve(chemin);
  try {
    return realpathSync(absolu);
  } catch {
    /* Fichier absent : l'enfant renverra l'erreur ENOENT. */
    return absolu;
  }
}

/**
 * Extrait un document Word ou PowerPoint dans un processus Node borné en mémoire, en temps et en
 * droits (lecture seule de `src/`, `node_modules/`, `package.json` et du fichier déposé, sans
 * accès à `data/`, sans réseau ni écriture). Un dépassement de délai ou un arrêt interrompt le
 * processus par SIGKILL.
 */
export async function extraireOfficeIsole(
  requete: RequeteOffice,
  options: OptionsOfficeIsole = {},
): Promise<Extraction & { notes?: Note[] }> {
  const { signal, delaiMs = BORNES.delaiMs, memoireMo = MEMOIRE_MO, script = ENFANT } = options;
  signal?.throwIfAborted();
  const etiquette = requete.format === "docx" ? "DOCX" : "PPTX";
  const chemin = cheminReel(requete.chemin);
  const scriptReel = cheminReel(script);
  // N'autorise jamais la racine entière : en conteneur, `data/` vit sous `/app/data`.
  const autorises = new Set<string>([
    cheminReel(join(RACINE, "src")),
    cheminReel(join(RACINE, "node_modules")),
    cheminReel(join(RACINE, "package.json")),
    chemin,
  ]);
  if (script !== ENFANT) autorises.add(scriptReel);
  const args = [
    `--max-old-space-size=${memoireMo}`,
    "--permission",
    ...[...autorises].map((p) => `--allow-fs-read=${p}`),
    scriptReel,
  ];
  const processus = spawn(process.execPath, args, {
    cwd: RACINE,
    env: {},
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    serialization: "advanced",
  });
  // Draine stdout pour qu'une écriture imprévue dans l'enfant ne bloque jamais le tube.
  processus.stdout?.resume();

  let termine = false;
  let erreur: Error | undefined;
  let reponse: ReponseOffice | undefined;
  const statut = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((fin) => {
    const finir = (code: number | null, sig: NodeJS.Signals | null) => {
      termine = true;
      fin({ code, signal: sig });
    };
    processus.once("error", (e) => {
      erreur ??= new Error(`${etiquette} : l'extracteur n'a pas pu être lancé : ${e.message}`);
      finir(null, null);
    });
    processus.once("close", finir);
  });

  processus.on("message", (msg) => {
    reponse ??= msg as ReponseOffice;
  });

  let sortieErreur = "";
  processus.stderr?.setEncoding("utf8").on("data", (bloc: string) => {
    if (sortieErreur.length < 2000) sortieErreur += bloc;
  });

  const arreter = (raison: string) => {
    erreur ??= new Error(raison);
    processus.kill("SIGKILL");
  };
  const surArret = () => arreter(`${etiquette} : extraction interrompue.`);
  signal?.addEventListener("abort", surArret, { once: true });
  const minuteur = setTimeout(
    () => arreter(`${etiquette} : extraction au-delà de ${delaiMs / 1000} secondes.`),
    delaiMs,
  );

  processus.send({ ...requete, chemin }, (err) => {
    if (err && !termine) {
      erreur ??= new Error(`${etiquette} : envoi à l'extracteur impossible : ${err.message}`);
      processus.kill("SIGKILL");
    }
  });

  try {
    const { code, signal: sig } = await statut;
    if (erreur) throw erreur;
    if (reponse) {
      if (reponse.ok) return reponse.resultat;
      throw new Error(reponse.erreur);
    }
    const detail = sortieErreur.trim().slice(0, 2000);
    if (/heap out of memory|Allocation failed/i.test(detail)) {
      throw new Error(`${etiquette} : extraction au-delà de ${memoireMo} Mo de mémoire.`);
    }
    throw new Error(
      `${etiquette} : l'extracteur a échoué (${sig ? `signal ${sig}` : `code ${code}`})${detail ? ` : ${detail}` : ""}`,
    );
  } finally {
    signal?.removeEventListener("abort", surArret);
    clearTimeout(minuteur);
    if (!termine) processus.kill("SIGKILL");
    await statut;
  }
}
