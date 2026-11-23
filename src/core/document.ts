import { longueur } from "./texte.ts";

/**
 * Un passage extrait, avant assemblage. `page` situe le passage dans l'original : page d'un PDF,
 * diapositive d'une présentation. `code` marque un bloc de code, rendu dans un `<pre>`, et
 * `langage` le langage que nomme sa clôture Markdown. `codes` et `gras` donnent les plages de
 * code en ligne et de gras, en points de code du texte. `niveau` est celui d'un titre Markdown,
 * de 1 à 6. `liste` marque une liste à puces ou numérotée, une entrée par ligne, et `depart` son
 * premier numéro lorsqu'une liste numérotée ne commence pas à 1. Les extractions antérieures n'en
 * ont pas.
 */
export type Partie = {
  texte: string;
  section: string;
  page?: number;
  code?: true;
  langage?: string;
  codes?: [number, number][];
  gras?: [number, number][];
  niveau?: number;
  liste?: "ul" | "ol";
  depart?: number;
};

export type Bloc = Partie & { id: string; debut: number; fin: number };

/** `section` : la section du texte où l'image apparaît, quand l'extracteur la connaît. */
export type Image = { octets: Uint8Array; mime: string; extension: string; section?: string };

export type Extraction = { parties: Partie[]; images: Image[]; avertissements: string[] };

export type Document = { texte: string; blocs: Bloc[] };

export type Chunk = { id: string; section: string; debut: number; fin: number; texte: string };

const SEPARATEUR = "\n\n";

/** Assemble `document.txt`. Chaque bloc vérifie `tranche(texte, debut, fin) === bloc.texte`. */
export function assembler(parties: Partie[]): Document {
  const blocs: Bloc[] = [];
  let texte = "";
  let curseur = 0;
  for (const { codes, gras, ...p } of parties) {
    // Un bloc de code ne perd en tête que ses lignes vides : sa première ligne garde son retrait.
    const tete = p.code ? p.texte.replace(/^(?:[^\S\n]*\n)+/, "") : p.texte.trimStart();
    const t = tete.trimEnd();
    if (!t) continue;
    if (texte) {
      texte += SEPARATEUR;
      curseur += SEPARATEUR.length;
    }
    const n = longueur(t);
    // Les plages suivent le texte rogné.
    const retrait = longueur(p.texte) - longueur(tete);
    const rognees = (plages?: [number, number][]) =>
      plages
        ?.map(([a, z]): [number, number] => [a - retrait, z - retrait])
        .filter(([a, z]) => a >= 0 && a < z && z <= n);
    const [lesCodes, lesGras] = [rognees(codes), rognees(gras)];
    blocs.push({
      ...p,
      ...(lesCodes?.length && { codes: lesCodes }),
      ...(lesGras?.length && { gras: lesGras }),
      texte: t,
      id: `blk_${blocs.length}`,
      debut: curseur,
      fin: curseur + n,
    });
    texte += t;
    curseur += n;
  }
  return { texte, blocs };
}

/** Vrai si chaque bloc retombe exactement sur sa tranche du texte, comptée en points de code. */
export function coherent(doc: Document) {
  const caracteres = Array.from(doc.texte);
  return doc.blocs.every((b) => caracteres.slice(b.debut, b.fin).join("") === b.texte);
}

const MAX_CHUNK = 1800;

/**
 * Découpe par section et borne aussi les blocs longs. Un chunk est une
 * tranche continue de `document.txt`, ses offsets servent directement de citation.
 */
export function decouper(doc: Document): Chunk[] {
  const chunks: Chunk[] = [];
  let courant: Bloc[] = [];
  const fermer = () => {
    if (!courant.length) return;
    const debut = courant[0].debut;
    const fin = courant.at(-1)!.fin;
    const texte = courant.map((b) => b.texte).join(SEPARATEUR);
    chunks.push({ id: `chk_${chunks.length}`, section: courant[0].section, debut, fin, texte });
    courant = [];
  };
  for (const b of doc.blocs) {
    if (
      courant.length &&
      (b.section !== courant[0].section || b.fin - courant[0].debut > MAX_CHUNK)
    ) {
      fermer();
    }
    const caracteres = Array.from(b.texte);
    for (let debut = 0; debut < caracteres.length;) {
      let fin = Math.min(debut + MAX_CHUNK, caracteres.length);
      if (fin < caracteres.length) {
        let espace = fin;
        while (espace > debut && !/\s/.test(caracteres[espace - 1])) espace--;
        if (espace > debut) fin = espace;
      }
      courant.push({
        ...b,
        debut: b.debut + debut,
        fin: b.debut + fin,
        texte: caracteres.slice(debut, fin).join(""),
      });
      debut = fin;
      if (debut < caracteres.length) fermer();
    }
  }
  fermer();
  return chunks;
}
