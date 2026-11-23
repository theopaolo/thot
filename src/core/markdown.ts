import type { Extraction, Partie } from "./document.ts";
import { lireFrontMatter, rogner } from "./frontmatter.ts";
import { decoder, RELATIF } from "./html.ts";
import { longueur } from "./texte.ts";

export { lireFrontMatter };

// Les motifs qui suivent lisent chaque caractère une fois. Une ouverture sans fermeture prend le
// reste du texte, que `sinonTel` rend tel quel : les ouvertures suivantes n'auraient pas trouvé
// de fermeture non plus, et les essayer une à une relirait le texte depuis chacune.
const RE_IMAGE = /!\[[^\]]*(?:\]\(([^)]*)(\))?)?/g;
const RE_LIEN = /\[([^\]]*)(?:\]\([^)]*(\))?)?/g;
const RE_REFERENCE = /\[([^\]]+)(?:\]\[[^\]]*(\])?)?/g;
const RE_BALISE = /<\/?[a-z][^>]*(>|$)/gi;
// Un commentaire ou une emphase tient sur une ligne, d'où le drapeau `m` : `$` s'arrête aussi à
// U+2028 et U+2029.
const RE_COMMENTAIRE_OU_BALISE = /<!--.*?(-->|$)|<\/?[a-z][^>]*(>|$)/gim;
const RE_GRAS = /(\*\*|__)(?=\S)(.+?)(?:(?<=\S)(\1)|$)/gm;
const RE_GRAS_SEUL = {
  "**": /\*\*(?=\S)(.+?)(?:(?<=\S)(\*\*)|$)/gm,
  __: /__(?=\S)(.+?)(?:(?<=\S)(__)|$)/gm,
};
const RE_BARRE = /~~(?=\S)(.+?)(?:(?<=\S)(~~)|$)/gm;
const RE_ITALIQUE = /\*(?=\S)(.+?)(?:(?<=\S)(\*)|$)/gm;
const RE_SOULIGNE = /(?<![\p{L}\p{N}])_(?=\S)(.+?)(?:(?<=\S)(_)(?![\p{L}\p{N}])|$)/gmu;

/** Le contenu d'une occurrence fermée, sinon le texte pris tel quel. */
const sinonTel = (tout: string, contenu: string, ferme?: string) => (ferme ? contenu : tout);

/** Le niveau d'un titre ATX et son texte sans ses `#` de fermeture, `undefined` pour une autre ligne. */
function titreAtx(ligne: string) {
  const m = ligne.match(/^ {0,3}(#{1,6})[ \t]+(.*)/);
  if (!m || m[0].length < ligne.length) return undefined;
  const texte = rogner(m[2], " \t");
  const sansDieses = rogner(texte, "#");
  const sansFermeture = rogner(sansDieses, " \t");
  const fermeture = sansDieses.length < texte.length && sansFermeture.length < sansDieses.length;
  return { niveau: m[1].length, texte: fermeture ? sansFermeture : texte };
}

type Plage = [number, number];
type Lisible = { texte: string; codes: Plage[]; gras: Plage[] };
const VIDE = (): Lisible => ({ texte: "", codes: [], gras: [] });

// Bornes d'un code en ligne pendant la réduction, dans la zone d'usage privé d'Unicode.
const OUVRE = "";
const FERME = "";
// Bornes d'un gras, de la même zone.
const GRAS = "\uE002";
const FIN_GRAS = "\uE003";
const BLANC = /[ \t  ]/;

/**
 * Le texte qu'un lecteur voit: liens, emphases et code en ligne réduits à leur contenu, balises
 * HTML retirées (une cellule de tableau devient « | »), échappements et entités résolus. Le code
 * en ligne et le gras gardent leur plage. Le code est mis de côté avant les emphases, pour que
 * `**` autour d'un code tombe aussi et que le contenu du code reste tel quel.
 */
function lisible(s: string, images: string[]): Lisible {
  const sansLiens = s
    .replace(RE_IMAGE, (tout, cible: string, ferme?: string) => {
      if (!ferme) return tout;
      const url = cible.match(/^\s*<?([^\s>]*)/)![1];
      if (url && RELATIF.test(url)) images.push(url);
      return "";
    })
    .replace(RE_LIEN, sinonTel)
    .replace(RE_REFERENCE, sinonTel);
  const codes: string[] = [];
  const sansBalises = sansLiens
    .replace(/`([^`]+)`/g, (_, c: string) => `${OUVRE}${codes.push(c) - 1}${FERME}`)
    .replace(/<\/t[dh]>\s*<t[dh]\b[^>]*>/gi, " | ")
    .replace(RE_COMMENTAIRE_OU_BALISE, (tout, finCommentaire?: string, finBalise?: string) => {
      if (finCommentaire || finBalise) return " ";
      if (!tout.startsWith("<!--")) return tout;
      // Après un `<!--` sans fin, la ligne n'a plus de commentaire, ses balises restent à lire.
      // ponytail: une balise qui y commence et se ferme après un U+2028 reste du texte. La
      // lire demande de parcourir la ligne à la main.
      return `<!--${tout.slice(4).replace(RE_BALISE, (b, fin) => (fin ? " " : b))}`;
    });
  // Le texte réduit, un gras fermé entre `ouvre` et `ferme`.
  const reduire = (ouvre: string, ferme: string) =>
    blancs(
      decoder(
        sansBalises
          .replace(RE_GRAS, (tout, marque: "**" | "__", contenu: string, fin?: string) =>
            // Après un gras sans fin, seule l'autre marque peut encore se fermer sur la ligne.
            fin
              ? ouvre + contenu + ferme
              : marque +
                tout.slice(2).replace(RE_GRAS_SEUL[marque === "**" ? "__" : "**"], sinonTel),
          )
          .replace(RE_BARRE, sinonTel)
          .replace(RE_ITALIQUE, sinonTel)
          .replace(RE_SOULIGNE, sinonTel)
          .replace(/\\([!-/:-@[-`{-~])/g, "$1"),
      ).replace(new RegExp(`${OUVRE}(\\d+)${FERME}`, "g"), (_, i) => OUVRE + codes[i] + FERME),
    );
  const sans = reduire("", "");
  if (!/\*\*|__/.test(sansBalises)) return sans;
  // Une borne de gras peut changer ce que lisent les motifs suivants, après un `\` par exemple.
  // Le texte de preuve ne dépend pas d'elle : le gras ne se note que s'il le laisse intact.
  const avec = reduire(GRAS, FIN_GRAS);
  return avec.texte === sans.texte ? { ...sans, gras: avec.gras } : sans;
}

/** Les blancs réduits à une espace, bornes comprises, et tombés aux deux bouts. */
function blancs(reduit: string): Lisible {
  const sortie: string[] = [];
  const plages = { codes: [] as Plage[], gras: [] as Plage[] };
  const debuts = { codes: -1, gras: -1 };
  let blanc = false;
  for (const c of reduit) {
    const sorte = c === OUVRE || c === FERME ? "codes" : c === GRAS || c === FIN_GRAS ? "gras" : "";
    if (sorte && (c === OUVRE || c === GRAS)) {
      debuts[sorte] = sortie.length + (blanc && sortie.length ? 1 : 0);
    } else if (sorte) {
      if (debuts[sorte] >= 0 && debuts[sorte] < sortie.length) {
        plages[sorte].push([debuts[sorte], sortie.length]);
      }
    } else if (BLANC.test(c)) blanc = true;
    else {
      if (blanc && sortie.length) sortie.push(" ");
      blanc = false;
      sortie.push(c);
    }
  }
  return { texte: sortie.join(""), ...plages };
}

/**
 * Des morceaux mis bout à bout, chaque plage décalée de ce qui la précède. Le décalage se compte
 * au fil des morceaux : mesurer le texte déjà joint à chaque tour le relirait en entier.
 */
function joindre(morceaux: Lisible[], separateur: string): Lisible {
  const joint = VIDE();
  const pas = longueur(separateur);
  let n = 0;
  for (const [i, m] of morceaux.entries()) {
    if (i) n += pas;
    for (const [a, z] of m.codes) joint.codes.push([a + n, z + n]);
    for (const [a, z] of m.gras) joint.gras.push([a + n, z + n]);
    n += longueur(m.texte);
  }
  joint.texte = morceaux.map((m) => m.texte).join(separateur);
  return joint;
}

/**
 * Cours en Markdown: le texte que rend la page, sans les marques. Les titres ouvrent les sections,
 * les blocs de code gardent leurs lignes telles quelles, une liste ou un tableau garde une ligne
 * par entrée. Les images ne sont pas jointes, un avertissement nomme celles d'un chemin relatif.
 */
// ponytail: titres ATX seulement (`#`), ni titres soulignés, ni notes de bas de page. Le contenu
// d'un `<style>` ou `<script>` hors bloc de code resterait du texte.
export function extraireMarkdown(md: string, titreParDefaut: string): Extraction {
  const { titre: titreFm, corps } = lireFrontMatter(md);
  const titre = titreFm ?? titreParDefaut;
  const parties: Partie[] = [{ texte: titre, section: titre }];
  const images: string[] = [];
  let section = titre;
  let bloc = VIDE();
  // `null` : bloc déjà ouvert par autre chose (paragraphe, tableau ou autre sorte de liste).
  let liste: "ul" | "ol" | null | undefined;
  let depart: number | undefined;
  // La longueur du bloc en points de code, tenue à jour : la mesurer à chaque ligne ajoutée
  // relirait tout le bloc.
  let taille = 0;
  const fermer = () => {
    if (bloc.texte) {
      parties.push({
        texte: bloc.texte,
        section,
        ...(bloc.codes.length && { codes: bloc.codes }),
        ...(bloc.gras.length && { gras: bloc.gras }),
        ...(liste && { liste }),
        ...(liste === "ol" && depart !== undefined && { depart }),
      });
    }
    bloc = VIDE();
    liste = undefined;
    depart = undefined;
    taille = 0;
  };
  // Une ligne de plus dans le bloc courant, ou la suite de la dernière quand `nouvelle` est faux.
  const ajouter = (l: Lisible, nouvelle: boolean) => {
    if (!l.texte) return;
    // Le séparateur compte pour un point de code.
    const decalage = bloc.texte ? taille + 1 : 0;
    if (bloc.texte) bloc.texte += (nouvelle ? "\n" : " ") + l.texte;
    else bloc.texte = l.texte;
    for (const [a, z] of l.codes) bloc.codes.push([a + decalage, z + decalage]);
    for (const [a, z] of l.gras) bloc.gras.push([a + decalage, z + decalage]);
    taille = decalage + longueur(l.texte);
  };

  const brut = corps.split("\n");
  for (let i = 0; i < brut.length; i++) {
    const ligne = brut[i];
    const t = ligne.trim();
    const ouvre = ligne.match(/^(\s*)(`{3,}|~{3,})/);
    const titreLigne = titreAtx(ligne);
    if (!t) fermer();
    else if (ouvre) {
      fermer();
      const [, retrait, cloture] = ouvre;
      const langage = ligne.slice(ouvre[0].length).trim().split(/\s/)[0].toLowerCase();
      const code: string[] = [];
      const ferme = (l: string) => {
        const f = l.trim();
        return f.length >= cloture.length && f === cloture[0].repeat(f.length);
      };
      for (i++; i < brut.length && !ferme(brut[i]); i++) {
        code.push(brut[i].replace(new RegExp(`^ {0,${retrait.length}}`), ""));
      }
      parties.push({ texte: code.join("\n"), section, code: true, ...(langage && { langage }) });
    } else if (titreLigne !== undefined) {
      fermer();
      section = lisible(titreLigne.texte, images).texte;
      // Le premier titre qui répète le titre du document n'est pas redit.
      if (parties.length > 1 || section !== titre) {
        parties.push({ texte: section, section, niveau: titreLigne.niveau });
      }
    } else if (/^ {0,3}([-*_])( *\1){2,} *$/.test(ligne)) fermer();
    else if (/^[\s|:-]+$/.test(t) && t.includes("|") && t.includes("-")) continue;
    else if (/^ {0,3}\[[^\]]+\]:\s*\S/.test(ligne)) continue;
    else if (t.startsWith("|")) {
      liste = null;
      depart = undefined;
      const cellules = t.replace(/^\||\|$/g, "").split("|");
      ajouter(
        joindre(
          cellules.map((c) => lisible(c, images)),
          " | ",
        ),
        true,
      );
    } else {
      // Le motif n'a pas de `$`, qui ferait relire une ligne coupée par U+2028 à chaque blanc
      // rendu. La longueur lue le remplace.
      const puce = ligne.match(/^\s*(?:[-*+]|(\d+)[.)])\s+(.*)/);
      const item = puce?.[0].length === ligne.length ? puce : null;
      const rendu = lisible(item ? item[2] : ligne.replace(/^\s{0,3}(?:>\s?)+/, ""), images);
      if (rendu.texte) {
        if (item) {
          const sorte = item[1] !== undefined ? "ol" : "ul";
          if (!bloc.texte) {
            liste = sorte;
            const n = item[1] !== undefined ? Number(item[1]) : 1;
            depart = sorte === "ol" && Number.isSafeInteger(n) && n !== 1 ? n : undefined;
          } else if (liste !== sorte) {
            liste = null;
            depart = undefined;
          }
        } else if (!bloc.texte) {
          liste = null;
          depart = undefined;
        }
      }
      ajouter(rendu, !!item);
    }
  }
  fermer();

  const noms = [...new Set(images)];
  return {
    parties,
    images: [],
    avertissements: noms.length
      ? [`Images liées, non jointes à la source : ${noms.join(", ")}.`]
      : [],
  };
}
