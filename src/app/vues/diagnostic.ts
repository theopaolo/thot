import { html } from "hono/html";
import type { Diagnostic, EtatWorker } from "../diagnostic.ts";
import type { Libelles } from "../instance.ts";
import { ongletsAdministration } from "./administration.ts";

const DATE_HEURE = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "short",
  timeStyle: "medium",
  timeZone: "Europe/Paris",
});

const dateHeure = (iso: string | null) => (iso ? DATE_HEURE.format(new Date(iso)) : "—");

const duree = (ms: number | null) => {
  if (ms === null) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} s`;
  const minutes = Math.floor(ms / 60_000);
  const secondes = Math.round((ms % 60_000) / 1000);
  return secondes ? `${minutes} min ${secondes} s` : `${minutes} min`;
};

const statutWorker = (w: EtatWorker) => {
  if (w.etat === "actif") return html`<span class="statut certifiee">Actif</span>`;
  if (w.etat === "inactif") return html`<span class="statut failed">Inactif</span>`;
  return html`<span class="statut a_relire">Aucun signal enregistré</span>`;
};

/** Une ligne d'un tableau de chiffres : le libellé, puis sa valeur alignée à droite. */
const ligne = (libelle: unknown, valeur: unknown) =>
  html`<tr><th scope="row">${libelle}</th><td class="chiffres">${valeur}</td></tr>`;

/** Un incident : son nom, ce que Thot fait alors, et la clé du journal qui le compte. */
const incident = (libelle: string, effet: string, code: string, n: number) =>
  ligne(html`${libelle}<span class="detail">${effet} <code>${code}</code></span>`, n);

/**
 * Les statistiques d'exploitation des 24 dernières heures. Le worker lit les fichiers déposés :
 * son état ouvre la section de la lecture des fichiers.
 */
export const diagnostic = (d: Diagnostic, l: Libelles, disciplines = false) => html`
  <h1>Administration</h1>
  ${ongletsAdministration("/administration/diagnostic", l, disciplines)}
  <p class="sous-titre">Activité des 24 dernières heures, depuis le ${dateHeure(d.depuis)}.</p>
  ${
    d.worker.etat === "inactif"
      ? html`<p role="alert">Le worker, qui lit les fichiers déposés, ne donne plus de signal. Vérifiez son processus.</p>`
      : ""
  }
  <div class="statistiques">
    <section aria-labelledby="titre-fichiers">
      <h2 id="titre-fichiers">Lecture des fichiers</h2>
      <p class="etat-worker">${statutWorker(d.worker)}${
        d.worker.vu_le
          ? html` <span>Dernier signal il y a <span class="chiffres">${duree(d.worker.age_ms)}</span>, le <span class="chiffres">${dateHeure(d.worker.vu_le)}</span>.</span>`
          : ""
      }</p>
      <table>
        <tbody>
          ${ligne("En attente", d.ingestion.received)}
          ${ligne("Extraction en cours", d.ingestion.extracting)}
          ${ligne("Enrichissement en cours", d.ingestion.enriching)}
          ${ligne("En échec", d.ingestion.failed)}
        </tbody>
      </table>
      ${d.ingestion.echecs.length ? "" : html`<p class="discret">Aucun fichier en échec.</p>`}
    </section>

    <section aria-labelledby="titre-questions">
      <h2 id="titre-questions">Questions</h2>
      <table>
        <tbody>
          ${ligne("Reçues", d.questions.total)}
          ${ligne("Répondues", d.questions.answered)}
          ${ligne("Hors corpus", d.questions.out_of_corpus)}
          ${ligne("En échec", d.questions.failed)}
          ${ligne("Arrêtées", d.questions.annule)}
          ${ligne("En attente", d.questions.en_attente)}
          ${ligne("En cours", d.questions.en_cours)}
        </tbody>
      </table>
    </section>

    <section aria-labelledby="titre-delais">
      <h2 id="titre-delais">Délai d'une réponse</h2>
      <p class="aide">La moitié des réponses a pris moins que ces durées.</p>
      <table>
        <tbody>
          ${ligne("Attente avant le traitement", duree(d.latence.attente_mediane_ms))}
          ${ligne("Traitement", duree(d.latence.traitement_mediane_ms))}
        </tbody>
      </table>
    </section>

    <section aria-labelledby="titre-incidents">
      <h2 id="titre-incidents">Incidents</h2>
      <h3>Étapes indisponibles</h3>
      <p class="aide">Le service d'une étape n'a pas répondu. Thot a traité la question sans cette étape.</p>
      <table>
        <tbody>
          ${incident("Juge de soutien", "Les citations restent vérifiées mot pour mot, sans son verdict.", "juge_indisponible", d.degradations.juge_indisponible)}
          ${incident("Reclasseur", "Les extraits gardent l'ordre de la recherche, sans seuil d'abstention.", "reclasseur_indisponible", d.degradations.reclasseur_indisponible)}
          ${incident("Reformulation", "Une relance est cherchée telle quelle.", "reformulation_indisponible", d.degradations.reformulation_indisponible)}
          ${incident("Traduction", "La question n'est pas cherchée dans les sources en anglais.", "traduction_indisponible", d.degradations.traduction_indisponible)}
        </tbody>
      </table>
      <h3>Réponses reprises</h3>
      <table>
        <tbody>
          ${incident("Publiées après plus d'une tentative", "", "revendications > 1", d.degradations.reprises)}
        </tbody>
      </table>
    </section>
  </div>
  ${
    d.ingestion.echecs.length
      ? html`
        <section class="echecs-lecture" aria-labelledby="titre-echecs">
          <h2 id="titre-echecs">Fichiers en échec</h2>
          <table>
            <thead>
              <tr><th>Ressource</th><th>Erreur</th><th>Tentatives</th><th>Date</th></tr>
            </thead>
            <tbody>
              ${d.ingestion.echecs.map(
                (e) => html`
                  <tr>
                    <td><a href="/prof/sources/${e.source_id}">${e.titre}</a></td>
                    <td>${e.erreur || "—"}</td>
                    <td class="chiffres">${e.tentatives}</td>
                    <td class="chiffres">${dateHeure(e.maj_le)}</td>
                  </tr>
                `,
              )}
            </tbody>
          </table>
        </section>
      `
      : ""
  }
`;
