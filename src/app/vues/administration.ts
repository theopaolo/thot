import { html } from "hono/html";
import { AUDIENCES } from "../depot.ts";
import { type Instance, type Libelles, type Reglages, traitements } from "../instance.ts";

/** Le nom de la page qui gère les cours. La matière n'y paraît qu'une fois qu'il en existe deux. */
export const domainesDe = (l: Pick<Libelles, "cours_pluriel">) => l.cours_pluriel;
/** L'onglet des disciplines ne paraît qu'avec deux disciplines : sinon « Mes cours » suffit. */
export const ongletsAdministration = (chemin: string, l: Libelles, disciplines = false) =>
  html`<nav class="onglets" aria-label="Administration">${[
    ["/administration", "Réglages"],
    ...(disciplines ? [["/administration/domaines", l.matieres]] : []),
    ["/administration/diagnostic", "Statistiques"],
  ].map(
    ([href, libelle]) =>
      html`<a href="${href}" ${chemin === href ? html`aria-current="page"` : ""}>${libelle}</a>`,
  )}</nav>`;

/**
 * Les réglages de l'instance en un formulaire. Après une réponse du serveur, le focus va au
 * message d'état, à l'alerte d'un conflit ou au premier champ invalide.
 */
export const administration = (
  instance: Instance,
  l: Libelles,
  e: {
    saisie?: Reglages;
    erreurs?: Record<string, string>;
    conflit?: boolean;
    enregistre?: boolean;
    /** l'instance a plusieurs disciplines */
    disciplines?: boolean;
  } = {},
) => {
  const v = e.saisie ?? instance;
  const erreurs = e.erreurs ?? {};
  const premiere = Object.keys(erreurs)[0];
  const decrit = ["nom-aide", erreurs.nom && "nom-erreur"].filter(Boolean).join(" ");
  return html`
    <h1>Administration</h1>
    ${ongletsAdministration("/administration", l, e.disciplines)}
    ${e.enregistre ? html`<p role="status" tabindex="-1" autofocus>Réglages enregistrés.</p>` : ""}
    ${
      e.conflit
        ? html`<p role="alert" tabindex="-1" autofocus>Quelqu'un a modifié ces réglages pendant votre saisie. Vos valeurs sont conservées : enregistrez pour remplacer les siennes.</p>`
        : premiere
          ? html`<p role="alert">Rien n'a été enregistré. Corrigez les champs signalés.</p>`
          : ""
    }
    <div class="page-reglages">
    <form method="post" action="/administration" class="etroit reglages">
      <input type="hidden" name="version" value="${instance.version}">
      <fieldset>
        <legend>Identité</legend>
        <div class="champ">
          <label for="nom">Nom affiché</label>
          <p class="aide" id="nom-aide">Il s'affiche en haut du menu et dans l'onglet du navigateur.</p>
          <input type="text" id="nom" name="nom" value="${v.nom}" maxlength="100" required
            aria-describedby="${decrit}" ${erreurs.nom ? html`aria-invalid="true" autofocus` : ""}>
          ${erreurs.nom ? html`<p class="erreur" id="nom-erreur">${erreurs.nom}</p>` : ""}
        </div>
      </fieldset>
      ${
        instance.mode === "personal"
          ? ""
          : html`
          <fieldset class="lignes" aria-describedby="lecteurs-aide">
            <legend>Lecteurs d'une nouvelle ressource</legend>
            <p class="aide" id="lecteurs-aide">Le dépôt propose ce choix, et l'enseignant peut le changer. Les ressources déjà déposées gardent leurs lecteurs.</p>
            ${AUDIENCES.map(
              (a) =>
                html`<label><input type="radio" name="lecteurs" value="${a.value}" ${
                  v.lecteurs === a.value ? "checked" : ""
                }> ${a.label}</label>`,
            )}
          </fieldset>
        `
      }
      <div class="barre">
        <button class="principal">Enregistrer</button>
        <button type="reset">Annuler les modifications</button>
      </div>
    </form>
    <aside class="traitements" aria-labelledby="titre-traitements">
      <h2 id="titre-traitements">Services d'IA</h2>
      <ul>${traitements().map(
        (f) =>
          html`<li><strong>${f.nom}</strong>${
            !f.autorise
              ? html`<span class="statut">Désactivé</span>`
              : f.disponible
                ? html`<span class="statut certifiee">Actif</span>`
                : html`<span class="statut failed">Clé d'accès manquante</span>`
          }<span class="localisation">Localisation : ${f.localisation}</span></li>`,
      )}</ul>
      <p>Thot envoie les documents et les questions à ces services, qui les lisent et rédigent les réponses. Thot ne vérifie pas la localisation déclarée à l'installation.</p>
    </aside>
    </div>
    <div class="pied-reglages">
      <p class="discret">Identifiant technique : <code>${instance.id}</code></p>
    </div>
  `;
};
