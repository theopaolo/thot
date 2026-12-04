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
  return html`<span class="statut a_relire">Aucun battement enregistré</span>`;
};

/** Page de diagnostic d'exploitation sur les 24 dernières heures. */
export const diagnostic = (d: Diagnostic, l: Libelles, disciplines = false) => html`
  <h1>Administration</h1>
  ${ongletsAdministration("/administration/diagnostic", l, disciplines)}
  <p class="aide">Activité des 24 dernières heures (depuis le ${dateHeure(d.depuis)}) et état du worker et de l'ingestion.</p>
  ${
    d.worker.etat === "inactif"
      ? html`<p role="alert">Le worker n'a pas envoyé de battement récent. Vérifiez son processus.</p>`
      : ""
  }

  <section class="traitements" aria-labelledby="titre-worker">
    <h2 id="titre-worker">Worker d'ingestion</h2>
    <table>
      <thead>
        <tr><th>État</th><th>Dernier battement</th><th>Âge</th></tr>
      </thead>
      <tbody>
        <tr>
          <td>${statutWorker(d.worker)}</td>
          <td class="chiffres">${dateHeure(d.worker.vu_le)}</td>
          <td class="chiffres">${duree(d.worker.age_ms)}</td>
        </tr>
      </tbody>
    </table>
  </section>

  <section class="traitements" aria-labelledby="titre-questions">
    <h2 id="titre-questions">Questions sur 24 heures</h2>
    <table>
      <thead>
        <tr><th>Indicateur</th><th>Nombre</th></tr>
      </thead>
      <tbody>
        <tr><td>Total</td><td class="chiffres">${d.questions.total}</td></tr>
        <tr><td>Répondues</td><td class="chiffres">${d.questions.answered}</td></tr>
        <tr><td>Hors corpus</td><td class="chiffres">${d.questions.out_of_corpus}</td></tr>
        <tr><td>En échec</td><td class="chiffres">${d.questions.failed}</td></tr>
        <tr><td>Arrêtées</td><td class="chiffres">${d.questions.annule}</td></tr>
        <tr><td>En attente</td><td class="chiffres">${d.questions.en_attente}</td></tr>
        <tr><td>En cours</td><td class="chiffres">${d.questions.en_cours}</td></tr>
      </tbody>
    </table>
  </section>

  <section class="traitements" aria-labelledby="titre-latence">
    <h2 id="titre-latence">Latence médiane sur 24 heures</h2>
    <table>
      <thead>
        <tr><th>Mesure</th><th>Médiane</th></tr>
      </thead>
      <tbody>
        <tr><td>Attente en file</td><td class="chiffres">${duree(d.latence.attente_mediane_ms)}</td></tr>
        <tr><td>Traitement</td><td class="chiffres">${duree(d.latence.traitement_mediane_ms)}</td></tr>
      </tbody>
    </table>
  </section>

  <section class="traitements" aria-labelledby="titre-degradations">
    <h2 id="titre-degradations">Dégradations et reprises sur 24 heures</h2>
    <table>
      <thead>
        <tr><th>Événement</th><th>Nombre</th></tr>
      </thead>
      <tbody>
        <tr>
          <td>Juge de soutien indisponible <span class="discret">(<code>juge_indisponible</code>)</span></td>
          <td class="chiffres">${d.degradations.juge_indisponible}</td>
        </tr>
        <tr>
          <td>Reclasseur indisponible <span class="discret">(<code>reclasseur_indisponible</code>)</span></td>
          <td class="chiffres">${d.degradations.reclasseur_indisponible}</td>
        </tr>
        <tr>
          <td>Reformulation indisponible <span class="discret">(<code>reformulation_indisponible</code>)</span></td>
          <td class="chiffres">${d.degradations.reformulation_indisponible}</td>
        </tr>
        <tr>
          <td>Traduction indisponible <span class="discret">(<code>traduction_indisponible</code>)</span></td>
          <td class="chiffres">${d.degradations.traduction_indisponible}</td>
        </tr>
        <tr>
          <td>Réponses reprises <span class="discret">(<code>revendications &gt; 1</code>)</span></td>
          <td class="chiffres">${d.degradations.reprises}</td>
        </tr>
      </tbody>
    </table>
  </section>

  <section class="traitements" aria-labelledby="titre-ingestion">
    <h2 id="titre-ingestion">File d'ingestion</h2>
    <table>
      <thead>
        <tr><th>État</th><th>Travaux</th></tr>
      </thead>
      <tbody>
        <tr><td>En attente</td><td class="chiffres">${d.ingestion.received}</td></tr>
        <tr><td>Extraction en cours</td><td class="chiffres">${d.ingestion.extracting}</td></tr>
        <tr><td>Enrichissement en cours</td><td class="chiffres">${d.ingestion.enriching}</td></tr>
        <tr><td>En échec</td><td class="chiffres">${d.ingestion.failed}</td></tr>
      </tbody>
    </table>
    ${
      d.ingestion.echecs.length
        ? html`
            <h3>Derniers échecs d'ingestion</h3>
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
          `
        : html`<p class="discret">Aucun travail d'ingestion en échec.</p>`
    }
  </section>
`;
