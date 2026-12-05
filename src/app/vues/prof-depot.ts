import { html } from "hono/html";
import { type Audience, MAX_LOT } from "../depot.ts";
import { icone } from "../icones.ts";
import { type Catalogue, MATIERES } from "../domaines.ts";
import type { Libelles } from "../instance.ts";
import * as Champs from "./champs-source.ts";
import { champ, champFichier, lecteurs, nombre } from "./commun.ts";

/** Le sort d'un fichier déposé: reçu, doublon d'une source que le compte lit, ou refusé. */
export type ResultatDepot = { nom: string } & (
  | { etat: "recu"; id: string; titre: string; format: string }
  | { etat: "doublon"; id: string; titre: string }
  | { etat: "erreur"; erreurs: Record<string, string> }
);

/** Les sorties du dépôt une fois les fichiers envoyés : les supports, ou un autre envoi. */
const suite = (lot: string, cache = false) =>
  html`<p class="barre" data-fin ${cache ? "hidden" : ""}><a class="bouton principal" href="/prof?lot=${lot}">Voir mes supports</a><a class="bouton" href="/prof/depot">Envoyer d'autres fichiers</a></p>`;

const bilanDepot = (d: { lot: string; resultats: ResultatDepot[] }) => {
  const n = (etat: string) => d.resultats.filter((r) => r.etat === etat).length;
  const bilan = [
    n("recu") ? nombre(n("recu"), "déposé") : "",
    n("doublon") ? nombre(n("doublon"), "doublon") : "",
    n("erreur") ? nombre(n("erreur"), "erreur") : "",
  ].filter(Boolean);
  return html`
    <section role="status" aria-labelledby="bilan-depot">
      <h2 id="bilan-depot">${bilan.join(", ")}</h2>
      <ul class="resultats">
        ${d.resultats.map(
          (r) =>
            html`
            <li>${
              r.etat === "recu"
                ? html`<span class="statut certifiee">Envoyé</span> « ${r.titre} » est déposé.`
                : r.etat === "doublon"
                  ? html`<span class="statut a_relire">Doublon</span> ${r.nom} existe déjà : <a href="/prof/sources/${r.id}">${r.titre}</a>.`
                  : html`<span class="statut failed">Erreur</span> ${r.nom} : ${Object.values(r.erreurs).join(" ")}`
            }</li>
          `,
        )}
      </ul>
      ${n("recu") ? html`<p>${LECTURE}</p>${suite(d.lot)}` : ""}
    </section>
  `;
};

/** Ce que Thot fait d'un fichier envoyé. Le script du dépôt affiche la même phrase. */
const LECTURE =
  "Thot lit vos fichiers : ils apparaissent dans vos supports dans quelques instants.";

/**
 * Le dépôt tient en un écran : les fichiers, leur cours, leurs lecteurs. Le cours se choisit ou se
 * crée par son nom. Le mode personnel n'a pas de lecteurs à choisir. Les autres informations d'une
 * ressource se complètent sur sa page.
 */
export const depot = (s: {
  champs?: Record<string, string>;
  erreurs?: Record<string, string>;
  depose?: { lot: string; resultats: ResultatDepot[] };
  /** le lot du prochain envoi, généré à chaque affichage */
  lot?: string;
  personnel?: boolean;
  catalogue?: Catalogue;
  libelles: Libelles;
  /** les lecteurs proposés quand la saisie n'en choisit pas */
  lecteurs: Audience;
}) => {
  const c = s.champs ?? {};
  const e = s.erreurs ?? {};
  const autres = Object.entries(e).filter(([k]) => !["fichier", "titre", "cours"].includes(k));
  return html`
    <h1>Déposer des ressources</h1>
    <p class="sous-titre">Choisissez vos fichiers et leur ${s.libelles.formes.cours.nom}. Thot les lit pour répondre aux questions.</p>
    ${s.depose ? bilanDepot(s.depose) : ""}
    <form method="post" action="/prof/depot" enctype="multipart/form-data" class="depot" data-depot>
      ${s.lot ? html`<input type="hidden" name="lot" value="${s.lot}">` : ""}
      ${autres.length ? html`<p role="alert">${autres.map(([, v]) => v).join(" ")}</p>` : ""}
      <section class="depot-fichiers">
        <div>
          <h2>Fichiers</h2>
          ${champFichier(".pdf,.docx,.pptx,.html,.htm,.md,.markdown,.png,.jpg,.jpeg", true)}
          ${e.fichier ? html`<p class="erreur">${e.fichier}</p>` : ""}
          <noscript>${champ({
            nom: "titre",
            label: "Titre",
            valeur: c.titre,
            erreur: e.titre,
            aide: "Vide, il reprend le titre du fichier. Avec plusieurs fichiers, chacun garde le sien.",
          })}</noscript>
          <div data-lot-liste hidden>
            <table class="lot">
              <thead>
                <tr><th>Fichier</th><th>Titre</th><th>Format</th><th>Taille</th><th>Statut</th></tr>
              </thead>
              <tbody></tbody>
            </table>
            <p role="status" data-lot-bilan></p>
            <p data-fin-texte hidden>${LECTURE}</p>
          </div>
        </div>
        <aside class="depot-aide" data-reglage>
          <h3>Formats lus</h3>
          <p>Thot lit les PDF, les documents Word (.docx), les présentations PowerPoint (.pptx), les pages HTML, les fichiers Markdown et les images PNG ou JPEG. Un fichier pèse 25 Mo au plus et un envoi en compte ${MAX_LOT} au plus.</p>
          <h3>À convertir d'abord</h3>
          <p>Un fichier .doc, .ppt ou OpenDocument doit d'abord être enregistré en .docx, en .pptx ou en PDF. Un PDF scanné est une suite de photos de pages, donc Thot n'y trouve aucun texte. Il lui faut un PDF dont le texte se sélectionne à la souris.</p>
        </aside>
      </section>
      <div class="depot-reglages lignes" data-reglage>
        <section>
          <h2>${s.libelles.cours}</h2>
          ${
            s.catalogue
              ? Champs.rangementDepot(s.catalogue, s.libelles, { saisie: c, erreur: e.cours })
              : champ({
                  nom: "matiere",
                  label: s.libelles.matiere,
                  options: MATIERES,
                  valeur: c.matiere,
                  erreur: e.matiere,
                })
          }
        </section>
        ${
          s.personnel
            ? ""
            : html`<section><h2>Qui peut les lire ?</h2>${lecteurs(
                c.audience ?? s.lecteurs,
                c.audience === undefined || Boolean(c.reponses),
                false,
              )}</section>`
        }
      </div>
      <p class="barre" data-envoi><button class="principal">${icone("upload-simple")}Envoyer</button></p>
      ${suite(s.lot ?? "", true)}
    </form>
  `;
};
