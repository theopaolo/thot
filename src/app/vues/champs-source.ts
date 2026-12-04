import { html } from "hono/html";
import type { Champ } from "../../core/profils.ts";
import type { Affiliation, Catalogue, Cours } from "../domaines.ts";
import { type Libelles, minuscule } from "../instance.ts";
import { options } from "./commun.ts";

/**
 * Le cours du dépôt : un cours existant, avec son thème, ou un cours créé par son nom. Sans cours,
 * seul le nom se demande. La matière du nouveau cours ne se choisit que s'il en existe plusieurs.
 * Le thème et le nom ne s'affichent que sous le choix coché (CSS `:has`). Un seul cours, ou
 * `?cours=`, est coché d'office.
 */
export const rangementDepot = (
  cat: Catalogue,
  l: Libelles,
  o: { saisie: Record<string, string>; erreur?: string },
) => {
  const v = o.saisie;
  const choisi = v.cours ?? (cat.cours.length === 1 ? cat.cours[0].id : "");
  const nouveau = choisi === "nouveau" || !cat.cours.length;
  const plusieurs = cat.matieres.length > 1;
  const cours = (c: Cours) => {
    const themes = cat.themes.filter((t) => t.cours_id === c.id);
    return html`
      <div class="lien-cours">
        <label><input type="radio" name="cours" value="${c.id}" required ${
          choisi === c.id ? "checked" : ""
        }> ${c.nom}${c.public ? html` <span class="discret">${c.public}</span>` : ""}</label>
        ${
          themes.length
            ? html`<label class="theme-cours">${l.regroupement} <select name="theme_${
                c.id
              }" aria-label="${l.regroupement} dans ${c.nom}"><option value="">Sans ${minuscule(
                l.regroupement,
              )}</option>${options(themes, v[`theme_${c.id}`])}</select></label>`
            : ""
        }
      </div>
    `;
  };
  const nom = html`
    <label>Nom ${l.formes.cours.du} <input type="text" name="nouveau_cours" maxlength="200"
      value="${v.nouveau_cours ?? ""}" ${nouveau ? "required" : ""}></label>
    ${
      plusieurs
        ? html`<label>${l.matiere} <select name="nouveau_matiere">${options(
            cat.matieres,
            v.nouveau_matiere,
          )}</select></label>`
        : ""
    }
  `;
  return html`
    ${o.erreur ? html`<p role="alert">${o.erreur}</p>` : ""}
    ${
      cat.cours.length
        ? html`
          <fieldset class="rangement">
            <legend class="visuellement-cache">${l.cours}</legend>
            ${cat.matieres.map((m) => {
              const liste = cat.cours.filter((c) => c.matiere_id === m.id);
              return liste.length
                ? html`${plusieurs ? html`<p class="matiere-depot">${m.nom}</p>` : ""}${liste.map(cours)}`
                : "";
            })}
            <div class="nouveau-cours">
              <label><input type="radio" name="cours" value="nouveau" required ${
                nouveau ? "checked" : ""
              }> Créer ${l.formes.cours.un}</label>
              <div class="nouveau-cours-champs">${nom}</div>
            </div>
          </fieldset>
        `
        : html`<input type="hidden" name="cours" value="nouveau"><div class="nouveau-cours-champs seul">${nom}</div>`
    }
  `;
};
/** Les cours rangés par matière. Le thème d'un cours ne s'affiche qu'une fois le cours coché. */
export const liens = (cat: Catalogue, l: Libelles, valeurs: Affiliation[] = []) =>
  html`<fieldset class="rattachement"><legend><strong>${l.cours_pluriel} de rattachement</strong></legend><input type="hidden" name="affiliations_presentes" value="1"><p class="aide">Les membres des ${l.formes.cours.noms} coché${l.formes.cours.e}s lisent la ressource, dans la limite de ses lecteurs. Une ressource rattachée garde au moins ${l.formes.cours.un}.</p>${cat.matieres.map(
    (m) => {
      const cours = cat.cours.filter((c) => c.matiere_id === m.id);
      return cours.length
        ? html`<fieldset><legend>${m.nom}</legend>${cours.map((c) => {
            const lien = valeurs.find((v) => v.cours_id === c.id);
            const themes = cat.themes.filter((t) => t.cours_id === c.id);
            return html`
              <div class="lien-cours"><label><input type="checkbox" name="cours" value="${
                c.id
              }" ${lien ? "checked" : ""}> ${c.nom}</label>${
                themes.length
                  ? html`<label class="theme-cours">${l.regroupement} <select name="theme_${
                      c.id
                    }" aria-label="${l.regroupement} dans ${c.nom}"><option value="">Sans ${minuscule(
                      l.regroupement,
                    )}</option>${options(themes, lien?.theme_id ?? "")}</select></label>`
                  : ""
              }</div>
            `;
          })}</fieldset>`
        : "";
    },
  )}</fieldset>`;
export const informations = (
  liste: Champ[],
  meta: Record<string, unknown>,
  propositions: Record<string, string> = {},
) =>
  html`${liste.map((c) => {
    const propose = !meta[c.cle] && Boolean(propositions[c.cle]);
    return html`
      <div
        class="champ"><label for="${c.cle}">${c.label}</label>${
          propose ? html`<p class="aide" id="${c.cle}-aide">Proposé par Thot, à vérifier.</p>` : ""
        }<input id="${c.cle}" name="${c.cle}" type="${
          c.type === "date" ? "date" : "text"
        }" value="${String(meta[c.cle] || propositions[c.cle] || "")}" maxlength="120" ${
          propose ? html`aria-describedby="${c.cle}-aide"` : ""
        }></div>
    `;
  })}`;
export const langue = (valeur = "fr") =>
  html`
    <label>Langue de la source <input type="text" name="langue" value="${valeur}" maxlength="30"></label><p
      class="aide">Français (fr) et anglais (en) pris en charge : une question en français trouve aussi les passages en anglais. Autres langues : recherche non prise en charge.</p>
  `;
