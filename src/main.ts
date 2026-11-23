import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { config, preparerDonnees, RACINE } from "./app/config.ts";
import { connexion, migrer } from "./app/db.ts";

// Les migrations tournent une fois, avant les deux processus.
preparerDonnees();
const db = connexion();
const faites = migrer(db);
db.close();
if (faites.length) console.log(`migrations appliquées: ${faites.join(", ")}`);

const dev = process.argv.includes("--watch");
// --watch relance le script dans un processus enfant, que --permission refuse sans ce droit.
// static/ n'est pas surveillé : le serveur lit ses fichiers à chaque requête, et la page ouverte
// les recharge seule (src/app/rechargement.ts).
const surveiller = dev ? ["--watch-path=src/", "--allow-child-process"] : [];
// Lecture du code et des données, écriture des données seules. Le worker lance pdftotext et
// l'extracteur Office.
const droits = [
  "--permission",
  `--allow-fs-read=${RACINE}`,
  `--allow-fs-read=${config.donnees}`,
  `--allow-fs-write=${config.donnees}`,
  "--allow-net",
];
const lancer = (args: string[]) =>
  spawn(process.execPath, args, {
    cwd: RACINE,
    env: { ...process.env, THOT_DATA_DIR: config.donnees, ...(dev ? { THOT_DEV: "1" } : {}) },
    stdio: ["ignore", "inherit", "inherit"],
  });

// Le .env se charge dans ce processus (package.json) et passe aux enfants par l'environnement.
// Donné aux enfants, --env-file ferait surveiller toute la racine, data/ compris : chaque
// écriture SQLite relancerait le serveur.
const serveur = lancer([...droits, ...surveiller, "src/server.ts"]);
const principaux: ChildProcess[] = [serveur];
if (dev)
  principaux.push(lancer([join(RACINE, "node_modules/vite-plus/bin/vp"), "build", "--watch"]));

const DELAIS_WORKER_MS = [500, 1_000, 2_000, 5_000];
const STABLE_MS = 30_000;
/** Nombre d'arrêts rapides consécutifs avant d'arrêter l'instance en erreur. */
const MAX_ECHECS_WORKER = 5;
let worker: ChildProcess | undefined;
let finWorker: Promise<void> = Promise.resolve();
let relance: ReturnType<typeof setTimeout> | undefined;
let echecsWorker = 0;
let arretEnCours = false;
let echecFatal = false;

// Un arrêt imprévu du worker ne coupe pas le serveur : il redémarre avec un délai croissant,
// jusqu'à MAX_ECHECS_WORKER arrêts rapides consécutifs qui arrêtent l'instance en erreur.
function lancerWorker() {
  if (arretEnCours) return;
  const demarreLe = Date.now();
  const w = lancer([...droits, "--allow-child-process", ...surveiller, "src/worker.ts"]);
  worker = w;
  finWorker = new Promise<void>((fin) => {
    let termine = false;
    const terminer = (raison: string) => {
      if (termine) return;
      termine = true;
      if (worker === w) worker = undefined;
      fin();
      if (arretEnCours) return;
      if (Date.now() - demarreLe >= STABLE_MS) echecsWorker = 0;
      echecsWorker++;
      if (echecsWorker >= MAX_ECHECS_WORKER) {
        console.error(
          `worker arrêté ${echecsWorker} fois de suite (${raison}), arrêt de l'instance`,
        );
        echecFatal = true;
        arreter();
        return;
      }
      const delai = DELAIS_WORKER_MS[Math.min(echecsWorker - 1, DELAIS_WORKER_MS.length - 1)];
      console.error(`worker arrêté (${raison}), relance dans ${delai / 1000} s`);
      relance = setTimeout(() => {
        relance = undefined;
        lancerWorker();
      }, delai);
    };
    w.once("error", (e) => terminer(e.message));
    w.once("exit", (code, signal) => terminer(signal ? `signal ${signal}` : `code ${code}`));
  });
}

lancerWorker();
console.log(`Thot sur http://127.0.0.1:${config.port}`);

const arreter = () => {
  arretEnCours = true;
  if (relance) {
    clearTimeout(relance);
    relance = undefined;
  }
  for (const p of principaux) p.kill("SIGTERM");
  worker?.kill("SIGTERM");
};
// Un arrêt demandé sort en 0, même si un processus meurt du signal transmis.
let demande = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    demande = true;
    arreter();
  });
}
const fins = principaux.map((p) => once(p, "exit"));
const [code] = await Promise.race(fins);
arreter();
await Promise.allSettled([...fins, finWorker]);
process.exit(!echecFatal && (demande || code === 0) ? 0 : 1);
