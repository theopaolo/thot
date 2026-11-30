import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import type { Extraction, Partie } from "./document.ts";
import { sansAccents } from "./texte.ts";
import { type Profil, PROFILS } from "./profils.ts";

const SEUIL_PAGE_MUETTE = 200;

/** Numéro de page, puce isolée, ligne d'un caractère. */
const execFileP = promisify(execFile);

const bruit = (l: string) => l.length < 2 || /^\d+\s*(sur|\/)\s*[\d\p{P}\p{S}]+$/iu.test(l);

export async function extrairePdf(
  chemin: string,
  profil: Profil = "general",
  signal?: AbortSignal,
): Promise<Extraction> {
  signal?.throwIfAborted();
  const linux = process.platform === "linux";
  const processus = spawn(
    linux ? "/usr/bin/prlimit" : "pdftotext",
    [...(linux ? ["--as=536870912", "--cpu=30", "--", "pdftotext"] : []), chemin, "-"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let termine = false;
  let erreur: Error | undefined;
  // Un binaire absent arrive par « error », pas par une exception de `spawn`. La promesse ne
  // rejette pas : personne ne l'attend encore pendant la lecture de la sortie, et Node arrêterait
  // le worker sur ce rejet.
  const statut = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((fin) => {
    const finir = (code: number | null, signal: NodeJS.Signals | null) => {
      termine = true;
      fin({ code, signal });
    };
    processus.once("error", (e) => {
      erreur ??= new Error(`pdftotext n'a pas pu être lancé : ${e.message}`);
      finir(null, null);
    });
    processus.once("close", finir);
  });
  // pdftotext y nomme la cause d'un échec, un mot de passe par exemple. Le début suffit.
  let sortieErreur = "";
  processus.stderr.setEncoding("utf8").on("data", (bloc: string) => {
    if (sortieErreur.length < 2000) sortieErreur += bloc;
  });
  const arreter = (raison: string) => {
    erreur ??= new Error(raison);
    processus.kill("SIGKILL");
  };
  const surArret = () => arreter("PDF : extraction interrompue.");
  signal?.addEventListener("abort", surArret, { once: true });
  const minuteur = setTimeout(() => arreter("PDF : extraction au-delà de 30 secondes."), 30_000);
  let controleEnCours: Promise<void> | undefined;
  // shortcut: macOS borne le RSS par sondage, utiliser Linux pour une limite mémoire stricte.
  const memoire = linux
    ? undefined
    : setInterval(() => {
        if (controleEnCours) return;
        controleEnCours = (async () => {
          const { stdout } = await execFileP(
            "/bin/ps",
            ["-o", "rss=", "-p", String(processus.pid)],
            {
              timeout: 1000,
            },
          );
          if (Number(stdout.trim()) > 512 * 1024) {
            arreter("PDF : extraction au-delà de 512 Mo de mémoire.");
          }
        })()
          .catch(() => {
            if (!termine) arreter("PDF : contrôle de mémoire impossible.");
          })
          .finally(() => {
            controleEnCours = undefined;
          });
      }, 100);
  try {
    const decoder = new TextDecoder();
    let texte = "";
    let octets = 0;
    for await (const bloc of processus.stdout) {
      octets += bloc.byteLength;
      if (octets > 10 * 1024 * 1024) {
        arreter("PDF : texte extrait au-delà de 10 Mo.");
        break;
      }
      texte += decoder.decode(bloc, { stream: true });
    }
    const { code, signal } = await statut;
    clearInterval(memoire);
    await controleEnCours;
    if (erreur) throw erreur;
    if (code !== 0) {
      const detail = sortieErreur.trim().slice(0, 2000);
      throw new Error(
        `pdftotext a échoué (${signal ? `signal ${signal}` : `code ${code}`})${detail ? ` : ${detail}` : ""}`,
      );
    }
    return decouperPdf(texte + decoder.decode(), profil);
  } finally {
    signal?.removeEventListener("abort", surArret);
    clearTimeout(minuteur);
    clearInterval(memoire);
    processus.kill("SIGKILL");
    await statut;
    await controleEnCours;
  }
}

export function decouperPdf(brut: string, profil: Profil = "general"): Extraction {
  const rubriques = new Set(PROFILS[profil].rubriques.map((r) => sansAccents(r).toLowerCase()));
  const estRubrique = (ligne: string) => rubriques.has(sansAccents(ligne).toLowerCase());
  const pages = brut.split("\f").map((p) => p.split("\n").map((l) => l.trim()));
  if (pages.length > 1 && pages.at(-1)!.every((l) => !l)) pages.pop();

  // Seules les lignes répétées contiguës aux bords de page (hors numéros de page, rubriques et
  // phrases) sont des en-têtes ou pieds de page. L'épluchage procède couche par couche depuis
  // chaque bord (au plus 3 lignes par bord) pour qu'une ligne intérieure ne pollue pas le compte.
  // Une ligne courte présente sur toutes les pages (≥ 3) et exposée au bord d'au moins une page
  // est aussi retenue, puis retirée une fois sur les pages multi-colonnes où pdftotext l'intercale
  // entre deux colonnes.
  const utilesIdx = pages.map((p) => p.flatMap((l, i) => (l && !bruit(l) ? [i] : [])));
  const candidatBord = (l: string) => !estRubrique(l) && !/[.!?…]$/.test(l);
  const seuil = Math.max(2, pages.length / 2);
  const pagesParLigne = new Map<string, number>();
  pages.forEach((p, i) => {
    for (const l of new Set(utilesIdx[i].map((n) => p[n]))) {
      if (candidatBord(l)) pagesParLigne.set(l, (pagesParLigne.get(l) ?? 0) + 1);
    }
  });
  const debut = pages.map(() => 0);
  const fin = pages.map((_, i) => utilesIdx[i].length - 1);
  const bords = pages.map(() => new Set<number>());
  const retireParPage = pages.map(() => new Set<string>());
  const mobilier = new Set<string>();
  for (let tour = 0; tour < 6; tour++) {
    const vues = new Map<string, number>();
    pages.forEach((p, i) => {
      const idx = utilesIdx[i];
      const bord = new Set<string>();
      if (debut[i] <= fin[i] && debut[i] < 3) bord.add(p[idx[debut[i]]]);
      if (fin[i] >= debut[i] && idx.length - 1 - fin[i] < 3) bord.add(p[idx[fin[i]]]);
      for (const l of bord) {
        if (candidatBord(l) && !retireParPage[i].has(l)) vues.set(l, (vues.get(l) ?? 0) + 1);
      }
    });
    let progres = false;
    for (const [l, c] of vues) {
      if (
        !mobilier.has(l) &&
        (c >= seuil ||
          (pages.length >= 3 && l.length <= 60 && pagesParLigne.get(l) === pages.length))
      ) {
        mobilier.add(l);
        progres = true;
      }
    }
    pages.forEach((p, i) => {
      const idx = utilesIdx[i];
      if (debut[i] <= fin[i] && debut[i] < 3) {
        const l = p[idx[debut[i]]];
        if (mobilier.has(l) && !retireParPage[i].has(l)) {
          bords[i].add(idx[debut[i]]);
          retireParPage[i].add(l);
          debut[i]++;
          progres = true;
        }
      }
      if (fin[i] >= debut[i] && idx.length - 1 - fin[i] < 3) {
        const l = p[idx[fin[i]]];
        if (mobilier.has(l) && !retireParPage[i].has(l)) {
          bords[i].add(idx[fin[i]]);
          retireParPage[i].add(l);
          fin[i]--;
          progres = true;
        }
      }
    });
    if (!progres) break;
  }
  pages.forEach((p, i) => {
    for (const l of mobilier) {
      if (retireParPage[i].has(l)) continue;
      const pos = utilesIdx[i].filter((n) => p[n] === l);
      if (pos.length === 1) {
        bords[i].add(pos[0]);
        retireParPage[i].add(l);
      }
    }
  });

  // Un mot coupé par la mise en page se recolle quand sa forme entière apparaît ailleurs et que
  // son début n'est pas un mot. Les mots aux jonctions de lignes ne comptent pas: ce sont les
  // fragments eux-mêmes.
  // ponytail: un mot qui n'apparaît entier qu'à une jonction de ligne ne recolle pas.
  const coupe = (a = "", b = "") => /\p{L}$/u.test(a) && /^\p{Ll}/u.test(b);
  const mots = new Set<string>();
  for (const lignes of pages) {
    lignes.forEach((l, i) => {
      const t = l.match(/\p{L}+/gu) ?? [];
      if (coupe(l, lignes[i + 1])) t.pop();
      if (coupe(lignes[i - 1], l)) t.shift();
      for (const m of t) mots.add(m.toLowerCase());
    });
  }
  const jonction = (a: string, b: string, c?: string) => {
    const finMot = a.match(/\p{L}+$/u)?.[0].toLowerCase();
    const debutMot = b.match(/^\p{Ll}\p{L}*/u)?.[0];
    if (!finMot || !debutMot || mots.has(finMot)) return " ";
    if (mots.has(finMot + debutMot)) return "";
    if (/^\p{Ll}\p{L}*$/u.test(b) && !mots.has(debutMot) && c) {
      const suite = c.match(/^\p{Ll}\p{L}*/u)?.[0];
      if (suite && mots.has(finMot + debutMot + suite)) return "";
    }
    return " ";
  };

  const parties: Partie[] = [];
  const avertissements: string[] = [];
  let section = "Introduction";
  pages.forEach((lignes, i) => {
    const page = i + 1;
    const utiles = lignes.filter((l, n) => l && !bruit(l) && !bords[i].has(n));
    const n = utiles.join("").length;
    if (n < SEUIL_PAGE_MUETTE) {
      avertissements.push(`Page ${page}: ${n} caractères de texte, contenu probablement en image.`);
    }
    let paragraphe: string[] = [];
    const fermer = () => {
      if (paragraphe.length) parties.push({ texte: paragraphe.join("\n"), section, page });
      paragraphe = [];
    };
    for (const [n, l] of lignes.entries()) {
      if (!l) {
        fermer();
        continue;
      }
      if (bruit(l) || bords[i].has(n)) continue;
      if (estRubrique(l)) {
        fermer();
        section = l;
        parties.push({ texte: l, section, page });
        continue;
      }
      // Un intertitre court sans ponctuation finale, suivi d'une majuscule, reste un bloc à part:
      // « Réaction » puis « Le Fauvisme est… » ne forment pas une phrase.
      const precedente = paragraphe.at(-1);
      if (
        paragraphe.length === 1 &&
        precedente!.split(/\s+/).length <= 4 &&
        !/[.,;:!?)]$/.test(precedente!) &&
        /^\p{Lu}/u.test(l)
      ) {
        fermer();
        paragraphe.push(l);
        continue;
      }
      // pdftotext coupe les lignes à la largeur de la colonne. Une puce ouvre une ligne.
      if (paragraphe.length && !/^[•·▪◦\-–]/.test(l)) {
        const suivante =
          lignes[n + 1] && !bruit(lignes[n + 1]) && !bords[i].has(n + 1)
            ? lignes[n + 1]
            : undefined;
        paragraphe[paragraphe.length - 1] += jonction(paragraphe.at(-1)!, l, suivante) + l;
      } else paragraphe.push(l);
    }
    fermer();
  });
  return { parties, images: [], avertissements };
}
