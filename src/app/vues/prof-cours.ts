import { html } from "hono/html";
import type { Catalogue } from "../domaines.ts";
import type { Libelles } from "../instance.ts";
import { majuscule } from "../../core/accords.ts";
import { icone } from "../icones.ts";
import { nombre } from "./commun.ts";
import * as Domaines from "./domaines.ts";
import { type Eleve, tableEleves } from "./prof-eleves.ts";

/**
 * Les cours de l'instance, rangés en plis avec leurs thèmes et leurs enseignants. Un collègue
 * rejoint d'un coup les cours cochés, aucun n'est coché d'office.
 */
export const mesCours = (
  cat: Catalogue,
  enseignants: Map<string, Eleve[]>,
  collegues: Eleve[],
  moi: string,
  l: Libelles,
  erreur?: string,
  /** « creer », « collegue » ou l'identifiant du cours dont le pli reste ouvert après une erreur. */
  ouvert?: string,
) => {
  const nomCours = (c: Catalogue["cours"][number]) =>
    cat.matieres.length > 1
      ? `${cat.matieres.find((m) => m.id === c.matiere_id)?.nom} / ${c.nom}`
      : c.nom;
  const reg = (n: number) => `${n} ${(n > 1 ? l.regroupements : l.regroupement).toLowerCase()}`;
  return html`
    <h1>Mes ${l.formes.cours.noms}</h1>
    ${erreur ? html`<p role="alert">${erreur}</p>` : ""}
    <p class="sous-titre">${majuscule(l.formes.cours.un)} regroupe vos ressources. Rangez-les par ${l.regroupement.toLowerCase()} et invitez vos collègues à y déposer les leurs.</p>
    <div class="actions-cours">
      <details ${!cat.cours.length || ouvert === "creer" ? "open" : ""}>
        <summary>Créer ${l.formes.cours.un}</summary>
        ${
          cat.matieres.length
            ? html`<p class="discret">Vous devenez membre ${l.formes.cours.du} créé${l.formes.cours.e}.</p>${Domaines.nouveauCours(
                cat.matieres,
                l,
                "/prof/cours/creer",
              )}`
            : html`<p class="discret"><a href="/prof/depot">Déposez vos premiers fichiers</a> : le dépôt crée ${l.formes.cours.le} en même temps.</p>`
        }
      </details>
      ${
        !cat.cours.length
          ? ""
          : collegues.length
            ? html`
            <details ${ouvert === "collegue" ? "open" : ""}>
              <summary>Ajouter un collègue</summary>
              <form method="post" action="/prof/cours/collegue">
                <div class="champ">
                  <label for="collegue">Enseignant</label>
                  <select id="collegue" name="compte_id" required>
                    <option value="">Choisir un collègue</option>
                    ${collegues.map((e) => html`<option value="${e.id}">${e.nom} (${e.identifiant})</option>`)}
                  </select>
                </div>
                <fieldset>
                  <legend>${l.cours_pluriel} à partager</legend>
                  <p class="discret">Votre collègue lit et modifie les ressources non privées de ces ${l.formes.cours.noms}, lit les questions de leurs élèves, gère ces élèves, mots de passe compris, et leurs liens d'inscription.</p>
                  ${cat.cours.map(
                    (c) =>
                      html`<label><input type="checkbox" name="cours" value="${c.id}"> ${nomCours(c)}</label>`,
                  )}
                </fieldset>
                <button class="principal">Ajouter aux ${l.formes.cours.noms} coché${l.formes.cours.e}s</button>
              </form>
            </details>
          `
            : ""
      }
      <details>
        <summary>Créer un compte enseignant</summary>
        <p class="discret">L'identifiant prend des minuscules, des chiffres, le point, le tiret ou le tiret bas. Le mot de passe du nouveau compte s'affiche une seule fois.</p>
        <form method="post" action="/administration/domaines/enseignant" class="etroit"><label>Identifiant <input type="text" name="identifiant" required minlength="3" maxlength="40" pattern="[a-z0-9._\\-]+" autocomplete="off" spellcheck="false"></label><label>Nom <input type="text" name="nom" required maxlength="100" autocomplete="off"></label><button>Créer et afficher le mot de passe</button></form>
      </details>
    </div>
    ${
      !cat.cours.length
        ? html`<div class="vide">
            <p><strong>Vous n'avez pas encore ${l.formes.cours.de}.</strong></p>
            <p>Créez-en ${l.formes.cours.selon("un", "une")} ci-dessus, ou demandez à un collègue de vous ajouter ${l.formes.cours.selon("aux siens", "aux siennes")}.</p>
          </div>`
        : html`<div class="plis">${cat.cours.map((cours) => {
            const equipe = enseignants.get(cours.id) ?? [];
            const themes = cat.themes.filter((t) => t.cours_id === cours.id);
            const resume = [
              themes.length ? reg(themes.length) : "",
              nombre(equipe.length, "enseignant"),
            ]
              .filter(Boolean)
              .join(", ");
            return html`
              <details class="pli" id="cours-${cours.id}" ${cat.cours.length === 1 || ouvert === cours.id ? "open" : ""}>
                <summary>
                  <span class="pli-nom">${nomCours(cours)}</span>
                  <span class="nombre">${resume}</span>
                </summary>
                <div class="pli-corps">
                  ${
                    cours.public || cours.objectif
                      ? html`<p class="discret">${[cours.public, cours.objectif].filter(Boolean).join(" : ")}</p>`
                      : ""
                  }
                  <p class="barre">
                    <a class="bouton" href="/prof/depot?cours=${cours.id}">${icone("upload-simple")}Déposer dans ${l.formes.cours.ce}</a>
                    <a href="/prof?cours_id=${cours.id}">Voir ses ressources</a>
                  </p>
                  ${Domaines.ligne("cours", cours.id, cours.nom, "", l.formes.cours.nom, "", "/prof/cours")}
                  <h3>${l.regroupements}</h3>
                  ${themes.map((t) =>
                    Domaines.ligne("theme", t.id, t.nom, "", l.regroupement, "", "/prof/cours"),
                  )}
                  <form method="post" action="/prof/cours/theme" class="barre">
                    <input type="hidden" name="cours_id" value="${cours.id}">
                    <input type="text" name="nom" required maxlength="200" placeholder="${l.regroupement} à créer" aria-label="${l.regroupement} à créer dans ${cours.nom}">
                    <button>Créer</button>
                  </form>
                  <h3>Enseignants</h3>
                  ${
                    equipe.length
                      ? tableEleves(
                          equipe,
                          (e) => html`
                            <form method="post" action="/prof/cours/retirer">
                              <input type="hidden" name="cours_id" value="${cours.id}"><input type="hidden" name="compte_id" value="${e.id}">
                              ${
                                e.id === moi
                                  ? html`<button aria-label="Quitter ${cours.nom}" data-confirmer="Quitter ${cours.nom} ?">Quitter ${l.formes.cours.le}</button>`
                                  : html`<button aria-label="Retirer ${e.nom} de ${cours.nom}" data-confirmer="Retirer ${e.nom} de ${cours.nom} ? Son compte et ses ressources restent.">Retirer ${l.formes.cours.du}</button>`
                              }
                            </form>
                          `,
                          undefined,
                          "Enseignant",
                        )
                      : html`<p class="discret">Aucun enseignant dans ${l.formes.cours.ce}.</p>`
                  }
                </div>
              </details>
            `;
          })}</div>`
    }
  `;
};
