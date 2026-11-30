import { readdirSync } from "node:fs";
import { test } from "vite-plus/test";
import { assert, assertEquals } from "@std/assert";
import { fileURLToPath } from "node:url";
import { assembler, coherent } from "../src/core/document.ts";
import { extraireHtml, extrairePearltrees, pageVide, rubriquesSommaire } from "../src/core/html.ts";
import { extraireMarkdown, lireFrontMatter } from "../src/core/markdown.ts";
import { decouperPdf, extrairePdf } from "../src/core/pdf.ts";
import { tranche } from "../src/core/texte.ts";

test("une révision est cohérente quand chaque bloc retombe sur son texte en points de code", () => {
  const doc = assembler([
    { texte: "Palette 🎨 de Gaudí", section: "A" },
    { texte: "Il refuse la ligne droite.", section: "A" },
  ]);
  assert(coherent(doc));
  const decale = { ...doc.blocs[1], debut: doc.blocs[1].debut - 1 };
  assert(!coherent({ ...doc, blocs: [doc.blocs[0], decale] }));
});

test("PDF: rubriques, lignes recollées, en-têtes répétés retirés, page muette signalée", () => {
  const brut = [
    "ATC : Fiche\n\nCubisme\n\nOù et Quand ?\nQuand\n1907–1920, deux phases :\n• analytique\n• synthétique\n\nLa théorie de la relativité\nd'Einstein circule.\n\n1 sur 3",
    "ATC : Fiche\n\nCubisme\n\nPourquoi ?\nLa perspective impose un\nmensonge.",
    "ATC : Fiche\n\nCubisme\n",
  ].join("\f");
  const { parties, avertissements } = decouperPdf(brut, "arts-appliques");
  const textes = parties.map((p) => p.texte);
  assert(!textes.includes("ATC : Fiche"));
  assert(textes.includes("La théorie de la relativité d'Einstein circule."));
  assert(textes.includes("Quand 1907–1920, deux phases :\n• analytique\n• synthétique"));
  assertEquals(parties.find((p) => p.texte.startsWith("La perspective"))?.section, "Pourquoi ?");
  assertEquals(avertissements.length, 3, "chaque page est sous 200 caractères");
  const sousTitre = decouperPdf(
    "Quoi ?\nRéaction\nLe Fauvisme est une réaction au\nnaturalisme.",
    "arts-appliques",
  ).parties;
  assertEquals(
    sousTitre.map((p) => p.texte),
    ["Quoi ?", "Réaction", "Le Fauvisme est une réaction au naturalisme."],
  );
});

test("PDF: un mot coupé sur deux ou trois lignes se recolle si sa forme entière figure ailleurs", () => {
  const brut = [
    "Expressionnisme\n\nExpressi\nonnisme\n\nLe courant s'ouvre en Allemagne, l'Expressionnisme\ndéforme le réel.",
    "Il parle pour tous. Le chat est parti pour\ntant de jours. Pourtant le chat\nrevient.",
    "Néo\nplasticis\nme\n\nLe Néoplasticisme recherche l'équilibre orthogonal.",
  ].join("\f");
  const textes = decouperPdf(brut).parties.map((p) => p.texte);
  assertEquals(textes.filter((t) => t === "Expressionnisme").length, 2, "titre et mot recollé");
  assert(textes.includes("Le courant s'ouvre en Allemagne, l'Expressionnisme déforme le réel."));
  assert(textes.includes("Néoplasticisme"));
  // « pour » est un mot du texte: « pourtant » ne le remplace pas.
  assert(
    textes.includes(
      "Il parle pour tous. Le chat est parti pour tant de jours. Pourtant le chat revient.",
    ),
  );
});

test("un PDF de deux pages conserve le texte propre à chaque page", () => {
  const { parties } = decouperPdf(
    "Fiche ATC\n\nLe cubisme transforme la peinture.\f" +
      "Fiche ATC\n\nLe fauvisme emploie des couleurs vives.\f",
  );
  assertEquals(
    parties.map((p) => [p.page, p.texte]),
    [
      [1, "Le cubisme transforme la peinture."],
      [2, "Le fauvisme emploie des couleurs vives."],
    ],
  );
});

test("les répétitions dans le corps d'un PDF restent dans le cours", () => {
  const phrase = "Gaudí refuse la ligne droite dans toute la façade.";
  const brut = [
    `Fiche ATC\nExpressionnisme\n\nPremier chapitre\n\n${phrase}\n\nAnalyse première.\nM. Detienne\n\nPied de page\n1 sur $`,
    `Fiche ATC\n\nDeuxième chapitre\n\n${phrase}\n\nM. Detienne\n\nExpressionnisme\n\nAnalyse deuxième.\n\nPied de page\n2 sur %`,
    "Fiche ATC\nExpressionnisme\n\nTroisième chapitre\n\nFiche ATC\n\nAnalyse troisième.\n\nM. Detienne\n\nPied de page\n3 sur #",
  ].join("\f");
  const { parties } = decouperPdf(brut);
  assertEquals(parties.filter((p) => p.texte === phrase).length, 2);
  assertEquals(parties.filter((p) => p.texte === "Fiche ATC").length, 1);
  assert(!parties.some((p) => p.texte === "Expressionnisme"));
  assert(!parties.some((p) => p.texte.includes("M. Detienne")));
  assert(!parties.some((p) => p.texte === "Pied de page"));
  assert(!parties.some((p) => p.texte.includes("sur ")));
});

test("PDF: l'épluchage des bords préserve phrases répétées, lignes intérieures et rubriques", () => {
  const phrase = "Gaudí refuse la ligne droite dans toute la façade.";
  const apresEntete = decouperPdf(
    [
      `Fiche ATC\n\n${phrase}\n\nAnalyse 1.\n\nPied`,
      `Fiche ATC\n\n${phrase}\n\nAnalyse 2.\n\nPied`,
      "Fiche ATC\n\nAnalyse 3.\n\nPied",
    ].join("\f"),
  ).parties;
  assertEquals(apresEntete.filter((p) => p.texte === phrase).length, 2);

  const interieure = decouperPdf(
    [
      "Chapitre 1\n\nRemarque\nTexte 1.",
      "Chapitre 2\n\nRemarque\nTexte 2.",
      "Remarque\nTexte 3.",
      "Chapitre 4\n\nTexte 4.",
    ].join("\f"),
  ).parties;
  assertEquals(interieure.filter((p) => p.texte === "Remarque").length, 3);

  const rubriques = decouperPdf(
    [
      "ATC : Fiche\nMouvement\n\nPourquoi ?\nTexte A.",
      "ATC : Fiche\nMouvement\n\nPourquoi ?\nTexte B.",
      "ATC : Fiche\nMouvement\n\nComment ?\nTexte C.",
      "ATC : Fiche\nMouvement\n\nConclusion\nTexte D.",
    ].join("\f"),
    "arts-appliques",
  ).parties;
  assertEquals(
    rubriques.filter((p) => p.texte === "Pourquoi ?").length,
    2,
    "une rubrique répétée juste après l'en-tête reste dans le cours",
  );
  assertEquals(rubriques.find((p) => p.texte === "Texte A.")?.section, "Pourquoi ?");
  assertEquals(rubriques.find((p) => p.texte === "Texte B.")?.section, "Pourquoi ?");
});

const corpus = fileURLToPath(new URL("../../corpus/", import.meta.url));
const fiches = (() => {
  try {
    return readdirSync(`${corpus}ATC Les avants gardes du XXs`, { withFileTypes: true })
      .filter((f) => f.name.endsWith(".pdf"))
      .map((f) => `${corpus}ATC Les avants gardes du XXs/${f.name}`);
  } catch {
    return [];
  }
})();

test.skipIf(!fiches.length)(
  "PDF réels du corpus ATC: l'invariant d'offset tient sur chaque bloc",
  async () => {
    for (const f of fiches) {
      const doc = assembler((await extrairePdf(f, "arts-appliques")).parties);
      assert(doc.blocs.length > 5, f);
      for (const b of doc.blocs) assertEquals(tranche(doc.texte, b.debut, b.fin), b.texte);
    }
  },
);

const PAGE = `<html><head><title>Titre de repli</title><style>p{}</style></head><body>
<div class="central-column"><div class="card"><h1 class="pearl-title">Antoni Gaudi, Casa Batll&oacute; (1906)</h1>
<div class="medals"><div class="author-medal"><a href="x">Sdetienne</a></div><div> – </div>
<div class="see-medal"><a href="y">Voir dans Pearltrees</a></div></div>
<img src="data:image/jpeg;charset:utf-8;base64, /9j/wAARCAACAAIDAREAAhEAAxEA/9kA" />
<p>Le patio est rev&ecirc;tu de c&eacute;ramique bleue.</p><p><i>L&rsquo;intensit&eacute;</i> augmente.</p>
<h2>D&eacute;tails</h2><p>Main courante en bois.</p>
<img src="data:image/png;base64,iVBORw0KGgo=" /></div></div></body></html>`;

test("HTML Pearltrees: titre, texte décodé, intertitre, première image seule", () => {
  const ext = extrairePearltrees(PAGE, "repli");
  assertEquals(ext.parties[0].texte, "Antoni Gaudi, Casa Batlló (1906)");
  assertEquals(ext.parties.map((p) => p.texte).slice(1), [
    "Le patio est revêtu de céramique bleue.",
    "L’intensité augmente.",
    "Détails",
    "Main courante en bois.",
  ]);
  assertEquals(ext.parties.at(-1)!.section, "Détails");
  assertEquals(ext.images.length, 1);
  assertEquals(ext.images[0].mime, "image/jpeg");
  assertEquals(Array.from(ext.images[0].octets.slice(0, 3)), [0xff, 0xd8, 0xff]);
});

test("HTML Pearltrees: une page réduite à son titre est vide, sa fiche liée nommée", () => {
  const carte = (lien: string) =>
    `<h1 class="pearl-title">ATC Art Nouveau</h1>
<div class="medals"><div class="author-medal"><a href="x">Sdetienne</a></div><div> – </div>
<div class="see-medal"><a href="y">Voir dans Pearltrees</a></div></div>
<div><a href="${lien}" target="_blank"><img src="https://cdn-thumbshot-ie.pearltrees.com/a.jpg"</a></div>`;
  assertEquals(pageVide(carte("./ATC Art Nouveau.pdf")), { fichier: "ATC Art Nouveau.pdf" });
  assertEquals(pageVide(carte("https://www.admirable-facades.brussels/")), { fichier: undefined });
  assertEquals(pageVide(PAGE), undefined);
});

test("sommaire Pearltrees: chaque fichier reçoit la rubrique qui le précède", () => {
  const s = rubriquesSommaire(`<div class="pearl"><a href="Synthese sequence.html">x</a></div>
<div class="section">______<br/>S&eacute;ance 1 : Fauvisme</div>
<div class="pearl"><a class="relative-url" href="ATC Fiche Fauvisme.html">y</a></div>`);
  assertEquals(s.get("Synthese sequence.html"), "");
  assertEquals(s.get("ATC Fiche Fauvisme.html"), "Séance 1 : Fauvisme");
});

test("HTML Pearltrees: un gras en tête de paragraphe devient intertitre, une étiquette non", () => {
  const ext = extrairePearltrees(
    `<h1>Synthèse séance 1</h1>
     <p><b>Fauvisme · Expressionnisme · Cubisme</b></p>
     <p>Trois mouvements rompent le contrat.</p>
     <p><b>Les Fauves</b> — libérer la couleur : ils s'attaquent à la couleur.</p>
     <p>Un ciel orange, un visage vert.</p>
     <p><b>Dimensions</b> : 81 cm × 60 cm</p>
     <p><b>Thèse :</b></p>
     <p><b>Décoration peinte</b>, composée de rangées.</p>`,
    "repli",
  );
  assertEquals(
    ext.parties.map((p) => p.section),
    [
      "Synthèse séance 1",
      "Fauvisme · Expressionnisme · Cubisme",
      "Fauvisme · Expressionnisme · Cubisme",
      "Les Fauves",
      "Les Fauves",
      "Les Fauves",
      "Les Fauves",
      "Les Fauves",
    ],
  );
});

test("HTML: le <main> sans scripts ni commandes, titres, listes, tableaux et code", () => {
  const ext = extraireHtml(
    `<!doctype html><html><head><meta charset=utf-8><title>Onglet</title>
<script>if (a < b) {}</script></head><body><header><nav><a href="/">Accueil</a></nav></header>
<main><h1>Accords de septième</h1>
<p>Une triade empile deux tierces&nbsp;: C, E, G. Écrire <code>chord("C^7")</code>
dans Strudel.</p>
<div class="widget"><button type="button">Start</button><select><option>C</option></select>
<svg viewBox="0 0 1 1"><text>Do</text></svg></div>
<h2 id="a">Étape 1 &rarr; quatre notes</h2>
<ul><li>Cmaj7<li>C7<ul><li>dominante</li></ul></li></ul>
<table><thead><tr><th>Accord<th>Notes</tr></thead>
<tbody><tr><td>Cmaj7</td><td>C E G B</td></tr><tr><td></td><td></td></tr></tbody></table>
<pre><code class="language-js">chord("&lt;C^7 C7&gt;")
  .voicing()</code></pre>
<img src="portee.png" alt=""><img src="https://exemple.org/a.png">
</main><footer>Pied</footer></body></html>`,
    "repli",
  );
  const etape = "Étape 1 → quatre notes";
  assertEquals(
    ext.parties.map((p) => [p.section, p.texte]),
    [
      ["Accords de septième", "Accords de septième"],
      [
        "Accords de septième",
        'Une triade empile deux tierces : C, E, G. Écrire chord("C^7") dans Strudel.',
      ],
      [etape, etape],
      [etape, "Cmaj7\nC7\ndominante"],
      [etape, "Accord | Notes\nCmaj7 | C E G B"],
      [etape, 'chord("<C^7 C7>")\n  .voicing()'],
    ],
  );
  const p = ext.parties[1];
  assertEquals(p.codes, [[p.texte.indexOf("chord"), p.texte.indexOf(" dans")]]);
  assertEquals([ext.parties[5].code, ext.parties[5].langage], [true, "js"]);
  assertEquals(ext.avertissements, [
    "Images liées, non jointes à la source : portee.png.",
    "Figures SVG non extraites : 1.",
  ]);
});

test("HTML: sans <main>, toute la page, titre de l'onglet, image intégrée dans sa section", () => {
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const ext = extraireHtml(
    `<html><head><title>Fiche &amp; repères</title></head><body>
<h2>Couleur</h2><p>Bleu<br>outremer &#99999999;</p><img src="data:image/png;base64,${png}">
</body></html>`,
    "repli",
  );
  assertEquals(
    ext.parties.map((p) => [p.section, p.texte]),
    [
      ["Fiche & repères", "Fiche & repères"],
      ["Couleur", "Couleur"],
      ["Couleur", "Bleu\noutremer &#99999999;"],
    ],
  );
  assertEquals(
    ext.images.map((i) => [i.mime, i.section]),
    [["image/png", "Couleur"]],
  );
  assertEquals(ext.avertissements, []);
});

const COURS_MD = `---
title: "Docker : les bases"
order: 2
hidden: true
---

# Docker : les bases

Une **image** décrit le _conteneur_ ([voir la doc](https://docs.docker.com)).

## Construire

- \`docker build\` crée l'image
- \`docker run\` la lance

\`\`\`dockerfile
# Image de base
FROM node:26
# Dépendances
RUN pnpm install
\`\`\`

| Commande | Rôle |
|----------|------|
| build    | crée |

![schéma des couches](img/couches.png) ![logo](https://exemple.fr/logo.png)

\`\`\`mermaid
graph TD
  A --> B
\`\`\`
`;

test("Markdown: le front matter donne le titre et sort du texte", () => {
  const ext = extraireMarkdown(COURS_MD, "repli");
  assertEquals(ext.parties[0], { texte: "Docker : les bases", section: "Docker : les bases" });
  assert(ext.parties.every((p) => !p.texte.includes("order") && !p.texte.includes("hidden")));
  assertEquals(extraireMarkdown("# Seul\n\ntexte", "repli").parties[0].texte, "repli");
  assertEquals(lireFrontMatter("---\r\ntitle: 'Cours'\r\n---\r\ncorps").titre, "Cours");
});

test("Markdown: le front matter donne l'ordre de lecture s'il est un nombre", () => {
  assertEquals(lireFrontMatter(COURS_MD).ordre, 2);
  assertEquals(lireFrontMatter("---\norder: '11.5'\n---\n").ordre, 11.5);
  assertEquals(lireFrontMatter("---\norder: premier\n---\n").ordre, undefined);
  assertEquals(lireFrontMatter("---\ntitle: Sans ordre\n---\n").ordre, undefined);
});

test("Markdown: titres en sections, marques réduites, code gardé tel quel", () => {
  const ext = extraireMarkdown(COURS_MD, "repli");
  assertEquals(
    ext.parties.map((p) => [p.texte.split("\n")[0], p.section]),
    [
      ["Docker : les bases", "Docker : les bases"],
      ["Une image décrit le conteneur (voir la doc).", "Docker : les bases"],
      ["Construire", "Construire"],
      ["docker build crée l'image", "Construire"],
      ["# Image de base", "Construire"],
      ["Commande | Rôle", "Construire"],
      ["graph TD", "Construire"],
    ],
  );
  assertEquals(
    ext.parties[4].texte,
    "# Image de base\nFROM node:26\n# Dépendances\nRUN pnpm install",
  );
  assertEquals(ext.parties[3].texte, "docker build crée l'image\ndocker run la lance");
  assertEquals(ext.parties[5].texte, "Commande | Rôle\nbuild | crée");
  assertEquals(ext.parties[6].texte, "graph TD\n  A --> B");
  assertEquals(
    ext.parties.map((p) => !!p.code),
    [false, false, false, false, true, false, true],
  );
  // Le langage de la clôture suit le bloc, hors du texte : `document.txt` ne change pas.
  assertEquals(
    ext.parties.map((p) => p.langage),
    [undefined, undefined, undefined, undefined, "dockerfile", undefined, "mermaid"],
  );
  const sansLangage = ext.parties.map((p) => ({ texte: p.texte, section: p.section }));
  assertEquals(assembler(ext.parties).texte, assembler(sansLangage).texte);
});

test("Markdown: une image relative est nommée dans un avertissement, son alt n'est pas du texte", () => {
  const ext = extraireMarkdown(COURS_MD, "repli");
  assertEquals(ext.avertissements, ["Images liées, non jointes à la source : img/couches.png."]);
  assert(ext.parties.every((p) => !p.texte.includes("schéma") && !p.texte.includes("logo")));
  assertEquals(ext.images, []);
});

test("Markdown: HTML brut, échappements et espaces insécables réduits au texte lu", () => {
  const ext = extraireMarkdown(
    [
      "## 3\\. Stage\u00a0production",
      "",
      '<div class="cell" role="cell"><b>RIA seul</b>Pilotage &amp; contrôle</div>',
      "<tr><th>Objet</th><td>Un système</td></tr>",
      "",
      "Le code `<div>&amp;` reste tel quel.",
    ].join("\n"),
    "repli",
  );
  assertEquals(
    ext.parties.slice(1).map((p) => p.texte),
    [
      "3. Stage production",
      "RIA seul Pilotage & contrôle Objet | Un système",
      "Le code <div>&amp; reste tel quel.",
    ],
  );
  assertEquals(ext.parties[1].section, "3. Stage production");
});

test("Markdown: le code en ligne garde sa plage, un gras qui l'entoure tombe", () => {
  const ext = extraireMarkdown(
    [
      "# T",
      "",
      "**Le message garde ses `tool_calls`.** Puis `a  *b*`",
      "et `x`.",
      "",
      "| Clé | Rôle |",
      "|---|---|",
      "| `id` | relie |",
    ].join("\n"),
    "repli",
  );
  const [p, tableau] = assembler(ext.parties).blocs.slice(2);
  assertEquals(p.texte, "Le message garde ses tool_calls. Puis a *b* et x.");
  const codes = (b: typeof p) => b.codes?.map(([a, z]) => tranche(b.texte, a, z));
  assertEquals(codes(p), ["tool_calls", "a *b*", "x"]);
  assertEquals(tableau.texte, "Clé | Rôle\nid | relie");
  assertEquals(codes(tableau), ["id"]);
});

test("Markdown: le gras garde sa plage et un titre son niveau, sans changer le texte", () => {
  const ext = extraireMarkdown(
    [
      "# T",
      "",
      "## Les   rôles",
      "",
      "Un **agent  lit** le `code`, __puis__ il",
      "**écrit `x`**. Un ** seul ne compte pas.",
      "",
      "### Le harness ###",
      "",
      "| **Clé** | Rôle |",
      "|---|---|",
      "| id | **relie** |",
    ].join("\n"),
    "T",
  );
  const blocs = assembler(ext.parties).blocs;
  assertEquals(
    blocs.map((b) => [b.texte, b.niveau]),
    [
      ["T", undefined],
      ["Les rôles", 2],
      ["Un agent lit le code, puis il écrit x. Un ** seul ne compte pas.", undefined],
      ["Le harness", 3],
      ["Clé | Rôle\nid | relie", undefined],
    ],
  );
  const gras = (b: (typeof blocs)[0]) => b.gras?.map(([a, z]) => tranche(b.texte, a, z));
  assertEquals(gras(blocs[2]), ["agent lit", "puis", "écrit x"]);
  assertEquals(
    blocs[2].codes?.map(([a, z]) => tranche(blocs[2].texte, a, z)),
    ["code", "x"],
  );
  assertEquals(gras(blocs[4]), ["Clé", "relie"]);
  assertEquals(gras(blocs[1]), undefined);
  // Un gras dont la borne changerait le texte lu, ici après un `\`, n'est pas noté.
  const [, p] = extraireMarkdown(
    "**Story :** en tant que \\___, je veux \\___ afin de \\___.",
    "T",
  ).parties;
  assertEquals([p.texte, p.gras], ["Story : en tant que , je veux \\ afin de _.", undefined]);
});

test("Markdown: les offsets assemblés retrouvent chaque bloc", () => {
  const doc = assembler(extraireMarkdown(COURS_MD, "repli").parties);
  for (const b of doc.blocs) assertEquals(tranche(doc.texte, b.debut, b.fin), b.texte);
});

test("Markdown: l'indicateur de code passe dans les blocs sans bouger les offsets", () => {
  const doc = assembler(extraireMarkdown(COURS_MD, "repli").parties);
  assert(coherent(doc));
  assertEquals(
    doc.blocs.filter((b) => b.code).map((b) => b.texte.split("\n")[0]),
    ["# Image de base", "graph TD"],
  );
  assert(doc.blocs.every((b) => b.code === undefined || b.code === true));
});

test("HTML Pearltrees: l'image garde le type de ses octets, une image hors borne est écartée", () => {
  const page = (largeur: number, hauteur: number) => {
    const o = new Uint8Array(24);
    o.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    const v = new DataView(o.buffer);
    v.setUint32(16, largeur);
    v.setUint32(20, hauteur);
    const png = Buffer.from(o).toString("base64");
    return `<h1>Affiche</h1><img src="data:image/jpeg;base64,${png}"><p>Texte.</p>`;
  };
  const lue = extrairePearltrees(page(2, 2), "repli");
  assertEquals(
    lue.images.map((i) => [i.mime, i.extension]),
    [["image/png", "png"]],
  );
  assertEquals(lue.avertissements, []);
  const geante = extrairePearltrees(page(10_000, 10_000), "repli");
  assertEquals(geante.images, []);
  assertEquals(geante.avertissements, [
    "Images non importées (1) : 10000 × 10000 pixels, 50 millions au maximum.",
  ]);
  const illisible = extrairePearltrees('<img src="data:image/png;base64,AAAA"><p>Texte.</p>', "x");
  assertEquals(illisible.images, []);
  assertEquals(illisible.avertissements.length, 1);
});

test("HTML Pearltrees: un script, un bandeau ou une image sans fermeture laissent le même texte", () => {
  const ext = extrairePearltrees(
    `<html><head><title>Repli</title></head><body><h1 class="pearl-title">Le <i>Bauhaus</i></h1>
<div class="medals"><div><a href="x">Auteur</a></div></div>
<style>p{}</style><p>Une école fondée en 1919.</p><h3 class="x">Weimar</h3><p>Puis Dessau < Berlin.</p>
<script>var a = 1;<p>Texte après un script jamais fermé.</p><iframe src="x"></iframe><p>Suite</p><img src="x.png"`,
    "repli",
  );
  assertEquals(
    ext.parties.map((p) => [p.section, p.texte]),
    [
      ["Le Bauhaus", "Le Bauhaus"],
      ["Le Bauhaus", "Auteur"],
      ["Le Bauhaus", "Une école fondée en 1919."],
      ["Weimar", "Weimar"],
      ["Weimar", "Puis Dessau < Berlin."],
      ["Weimar", "var a = 1;Texte après un script jamais fermé."],
      ["Weimar", "Suite"],
      ["Weimar", '<img src="x.png"'],
    ],
  );
});

test("HTML: un élément écarté, un commentaire ou un `<` sans fermeture laissent le même texte", () => {
  const ext = extraireHtml(
    `<!doctype html><html><head><title>Cours — onglet</title><style>p{}</style></head><body>
<!-- bandeau --><nav><a href="/">Accueil</a></nav>
<h1 class="t">Les <em>tableaux</em> en C</h1>
<p>Si a < b et b > c, alors <code>a &lt; c</code>.</p>
<noscript>Activez JavaScript</noscript><svg><title>x</title></svg>
<p>Une zone de saisie oubliée : <textarea>jamais fermée</p>
<button>Envoyer</button><p>Fin <!-- commentaire ouvert</p><p>et 1 < 2`,
    "repli",
  );
  assertEquals(
    ext.parties.map((p) => p.texte),
    [
      "Les tableaux en C",
      "Si a < b et b > c, alors a < c.",
      "Une zone de saisie oubliée : jamais fermée",
      "Fin",
      "et 1 < 2",
    ],
  );
  assertEquals(ext.parties[1].codes, [[25, 30]]);
  assertEquals(ext.avertissements, ["Figures SVG non extraites : 1."]);
});

test("Markdown: références, emphases et titres réduits, une marque sans fermeture reste du texte", () => {
  const md = `---
title:   "Git : les branches"  
order: 3
---

# Git : les branches

## Créer une branche ##

Une branche est un __pointeur__ vers un commit, _pas_ une copie ~~du dépôt~~.
Voir [la doc][git] ou [le livre](https://git-scm.com/book "Pro Git").

1. \`git switch -c essai\` crée la branche
2) elle part de *HEAD*

Un crochet [seul, une image ![sans fin](img/a.png, un gras **jamais fermé et un _mot isolé.

<!-- note pour l'auteur --> Le texte <span class="cle">visible</span> suit. Un <!-- commentaire ouvert <b>reste</b>.

snake_case et 2 * 3 * 4 ne sont pas des emphases, ni a < b. Un **gras ouvert puis __un vrai__.

![schéma](<img/branches bis.png> "titre") ![](https://exemple.fr/x.png) ![logo]( img/logo.svg )

### Fusion #1

[git]: https://git-scm.com
`;
  const { titre, ordre } = lireFrontMatter(md);
  assertEquals([titre, ordre], ["Git : les branches", 3]);
  const ext = extraireMarkdown(md, "repli");
  assertEquals(
    ext.parties.map((p) => [p.section, p.texte]),
    [
      ["Git : les branches", "Git : les branches"],
      ["Créer une branche", "Créer une branche"],
      [
        "Créer une branche",
        "Une branche est un pointeur vers un commit, pas une copie du dépôt. Voir la doc ou le livre.",
      ],
      ["Créer une branche", "git switch -c essai crée la branche\nelle part de HEAD"],
      [
        "Créer une branche",
        "Un crochet [seul, une image ![sans fin](img/a.png, un gras **jamais fermé et un _mot isolé.",
      ],
      ["Créer une branche", "Le texte visible suit. Un <!-- commentaire ouvert reste ."],
      [
        "Créer une branche",
        "snake_case et 2 * 3 * 4 ne sont pas des emphases, ni a < b. Un **gras ouvert puis un vrai.",
      ],
      ["Fusion #1", "Fusion #1"],
    ],
  );
  assertEquals(ext.parties[3].codes, [[0, 19]]);
  assertEquals(ext.parties[3].liste, "ol");
  assertEquals(ext.avertissements, [
    "Images liées, non jointes à la source : img/branches, img/logo.svg.",
  ]);
});

test("Markdown: une liste note sa sorte hors du texte, sans bouger les offsets", () => {
  const md = [
    "# T",
    "",
    "- le **modèle** propose",
    "  une suite",
    "- le `harness` orchestre",
    "",
    "1. premier",
    "2) second",
    "",
    "1. aéré un",
    "",
    "2. aéré deux",
    "",
    "0. zéro",
    "",
    "Intro sans ligne vide :",
    "- pas une liste seule",
    "",
    "- puce",
    "1. puis chiffre",
  ].join("\n");
  const ext = extraireMarkdown(md, "T");
  const blocs = assembler(ext.parties).blocs.slice(1);
  assertEquals(
    blocs.map((b) => [b.liste, b.depart, b.texte]),
    [
      ["ul", undefined, "le modèle propose une suite\nle harness orchestre"],
      ["ol", undefined, "premier\nsecond"],
      ["ol", undefined, "aéré un"],
      ["ol", 2, "aéré deux"],
      ["ol", 0, "zéro"],
      [undefined, undefined, "Intro sans ligne vide :\npas une liste seule"],
      [undefined, undefined, "puce\npuis chiffre"],
    ],
  );
  assertEquals(
    blocs[0].gras?.map(([a, z]) => tranche(blocs[0].texte, a, z)),
    ["modèle"],
  );
  assertEquals(
    blocs[0].codes?.map(([a, z]) => tranche(blocs[0].texte, a, z)),
    ["harness"],
  );
  assert(coherent(assembler(ext.parties)));
});

test("Markdown: un front matter qui ne se ferme pas dans le début du fichier n'en est pas un", () => {
  const long = `---\ntitle: Loin\n${"cle: valeur\n".repeat(2000)}---\ncorps`;
  assertEquals(lireFrontMatter(long), { corps: long });
  const court = `---\ntitle: Près\n${"cle: valeur\n".repeat(1000)}---\ncorps`;
  assertEquals(lireFrontMatter(court), { titre: "Près", ordre: undefined, corps: "corps" });
});

const CODE_INDENTE = "    if x:\n        return 1\n    return 2";

test("Markdown: un bloc de code garde l'indentation de sa première ligne", () => {
  const md = `# T\n\n\`\`\`python\n\n${CODE_INDENTE}\n\n\`\`\`\n`;
  const doc = assembler(extraireMarkdown(md, "T").parties);
  const bloc = doc.blocs.find((b) => b.code)!;
  assertEquals(bloc.texte, CODE_INDENTE);
  assertEquals(tranche(doc.texte, bloc.debut, bloc.fin), CODE_INDENTE);
  // Un paragraphe perd toujours ses blancs, et ses plages de code en ligne suivent.
  const [p] = assembler([{ texte: "  \n  Lancer make.  ", section: "T", codes: [[12, 16]] }]).blocs;
  assertEquals([p.texte, p.codes], ["Lancer make.", [[7, 11]]]);
});

test("HTML: un <pre> garde l'indentation de sa première ligne, sans ses lignes vides", () => {
  const html = `<h1>T</h1><pre>\n\n${CODE_INDENTE}\n  \n</pre>`;
  const doc = assembler(extraireHtml(html, "T").parties);
  const bloc = doc.blocs.find((b) => b.code)!;
  assertEquals(bloc.texte, CODE_INDENTE);
  assertEquals(tranche(doc.texte, bloc.debut, bloc.fin), CODE_INDENTE);
  assert(coherent(doc));
});
