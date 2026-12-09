import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const env = (cle: string, defaut: string) => process.env[cle] || defaut;

export const RACINE = fileURLToPath(new URL("../../", import.meta.url));

const autorise = (cle: string) => {
  const valeur = env(cle, "1");
  if (!["0", "1"].includes(valeur)) throw new Error(`${cle}: utiliser 0 ou 1.`);
  return valeur === "1";
};

const origine = process.env["THOT_ORIGIN"] || "";
if (origine) {
  const url = new URL(origine);
  if (
    url.origin !== origine ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  )
    throw new Error("THOT_ORIGIN: origine HTTPS requise (HTTP permis sur localhost).");
}

// Le serveur ne termine pas TLS : une origine HTTPS suppose un proxy devant lui.
const proxies = Number(env("THOT_PROXIES", origine.startsWith("https:") ? "1" : "0"));
if (!Number.isInteger(proxies) || proxies < 0) {
  throw new Error("THOT_PROXIES: nombre de proxys devant le serveur, 0 sans proxy.");
}

export const fournisseurs = {
  openrouter: {
    autorise: autorise("THOT_OPENROUTER_ENABLED"),
    localisation: env("THOT_OPENROUTER_LOCATION", "Non renseignée"),
  },
  mistral: {
    autorise: autorise("THOT_MISTRAL_ENABLED"),
    localisation: env("THOT_MISTRAL_LOCATION", "Non renseignée"),
  },
};

export const config = {
  // Posé par `pnpm dev` (src/main.ts). Aucun mot de passe n'est vérifié.
  dev: process.env["THOT_DEV"] === "1",
  donnees: resolve(env("THOT_DATA_DIR", join(RACINE, "data"))),
  origine,
  // Les proxys devant le serveur. Chacun ajoute à X-Forwarded-For l'adresse qu'il a vue.
  proxies,
  port: Number(env("THOT_PORT", "8000")),
  retentionJours: Number(env("THOT_RETENTION_JOURS", "90")),
  // Seuil calibré sur le corpus pilote: cohere/rerank-4-pro (UE ZDR), AUC 0,975.
  // Tout changement de modèle ou de corpus le rend obsolète.
  seuil: Number(env("THOT_SEUIL_ABSTENTION", "0.5")),
  modeles: {
    cle: fournisseurs.openrouter.autorise ? process.env["OPENROUTER_API_KEY"] : undefined,
    url: env("THOT_OPENROUTER_URL", "https://openrouter.ai/api/v1"),
    legende: env("THOT_MODELE_LEGENDE", "deepseek/deepseek-v4.1-flash-1017"),
    /** Optionnel : vide désactive la recherche multimodale par plongements d'images. */
    plongementImage: (
      process.env["THOT_MODELE_PLONGEMENT_IMAGE"] ?? "google/gemini-embedding-2"
    ).trim(),
    reclasseur: env("THOT_MODELE_RECLASSEUR", "cohere/rerank-4-pro"),
    generation: env("THOT_MODELE_GENERATION", "deepseek/deepseek-v4.1-flash-1017"),
    soutien: env("THOT_MODELE_SOUTIEN", "deepseek/deepseek-v4.1-flash-1017"),
    effortSoutien: env("THOT_EFFORT_SOUTIEN", "none"),
    cleMistral: fournisseurs.mistral.autorise ? process.env["MISTRAL_API_KEY"] : undefined,
    soutienMistral: env("THOT_MODELE_SOUTIEN_MISTRAL", ""),
    effort: env("THOT_EFFORT_GENERATION", "none"),
  },
};

export const contenu = (...chemin: string[]) => join(config.donnees, "content", ...chemin);

export function preparerDonnees() {
  mkdirSync(config.donnees, { recursive: true, mode: 0o700 });
  const temporaire = join(config.donnees, "tmp");
  mkdirSync(temporaire, { recursive: true, mode: 0o700 });
  process.env["TMPDIR"] = temporaire;
  process.env["SQLITE_TMPDIR"] = temporaire;
}
