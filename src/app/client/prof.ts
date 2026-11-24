/** Compte la sélection et règle la case « Tout sélectionner » (cochée, partielle ou vide). */
function majSelection(form: HTMLFormElement | null) {
  if (!form) return;
  const cases = [...form.querySelectorAll<HTMLInputElement>("[name=ids]")];
  const n = cases.filter((c) => c.checked).length;
  const tout = form.querySelector<HTMLInputElement>("[data-tout-selectionner]");
  if (tout) {
    tout.checked = n > 0 && n === cases.length;
    tout.indeterminate = n > 0 && n < cases.length;
  }
  const compte = form.querySelector("[data-compte-selection]");
  if (compte) compte.textContent = `${n} sélectionné${n > 1 ? "s" : ""} sur ${cases.length}`;
}

function cocherTout(form: HTMLFormElement | null, coche: boolean) {
  form?.querySelectorAll<HTMLInputElement>("[name=ids]").forEach((c) => (c.checked = coche));
  majSelection(form);
}

export function installerProf() {
  // Le rafraîchissement des lignes pendant un traitement garde ouverts les plis ouverts.
  let plisOuverts: string[] = [];
  document.addEventListener("htmx:beforeSwap", (event) => {
    if (event.target instanceof Element && event.target.id === "lignes") {
      plisOuverts = [...event.target.querySelectorAll<HTMLElement>("details[open][data-pli]")].map(
        (d) => d.dataset.pli ?? "",
      );
    }
  });
  document.addEventListener("htmx:afterSwap", (event) => {
    if (event.target instanceof Element && event.target.id === "lignes") {
      for (const cle of plisOuverts) {
        document
          .querySelector(`#lignes details[data-pli="${CSS.escape(cle)}"]`)
          ?.toggleAttribute("open", true);
      }
      majSelection(event.target.closest("form"));
    }
  });
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-imprimer]")) globalThis.print();
    const bascule = event.target.closest<HTMLButtonElement>("[data-replier-rail]");
    if (bascule) {
      const replie = document.body.classList.toggle("rail-replie");
      bascule.setAttribute("aria-expanded", String(!replie));
      document.cookie = replie
        ? "rail=replie; path=/; max-age=31536000; samesite=lax"
        : "rail=; path=/; max-age=0; samesite=lax";
    }
    const choix = event.target.closest<HTMLButtonElement>("[data-selection]");
    if (choix) cocherTout(choix.form, choix.dataset.selection === "tout");
    // Hors HTTPS, le presse-papiers manque : l'adresse s'affiche pour une copie à la main.
    const copier = event.target.closest<HTMLButtonElement>("[data-copier]");
    if (copier) {
      const adresse = copier.dataset.copier ?? "";
      (navigator.clipboard?.writeText(adresse) ?? Promise.reject()).then(
        () => (copier.textContent = "Lien copié"),
        () => prompt("Copiez ce lien :", adresse),
      );
    }
    const confirmer = event.target.closest<HTMLElement>("[data-confirmer]");
    if (confirmer && !confirm(confirmer.dataset.confirmer ?? "")) event.preventDefault();
    // Certifier plusieurs ressources d'un coup les ouvre aux élèves sans relecture une à une.
    const certifier = event.target.closest<HTMLButtonElement>("[data-certifier-selection]");
    if (certifier?.form) {
      const n = certifier.form.querySelectorAll("[name=ids]:checked").length;
      if (
        n > 1 &&
        !confirm(
          `Certifier ${n} ressources ? Les membres de leurs ${certifier.dataset.certifierSelection || "cours"} pourront les lire et Thot les citera dans ses réponses. Relisez d'abord celles que personne n'a ouvertes.`,
        )
      ) {
        event.preventDefault();
      }
    }
    const bouton = event.target.closest<HTMLButtonElement>("[data-rejeter-selection]");
    if (bouton?.form) {
      const n = bouton.form.querySelectorAll("[name=ids]:checked").length;
      if (
        !n ||
        !confirm(`Rejeter ${n} source${n > 1 ? "s" : ""} ? Les élèves ne les verront plus.`)
      ) {
        event.preventDefault();
      }
    }
  });

  document.addEventListener("change", (event) => {
    const champ = event.target;
    if (!(champ instanceof HTMLInputElement)) return;
    if (champ.matches("[data-tout-selectionner]")) cocherTout(champ.form, champ.checked);
    if (champ.name === "ids") majSelection(champ.form);
    if (champ.matches('.fichier input[type="file"]')) {
      const sortie = champ.parentElement?.querySelector("output");
      const n = champ.files?.length ?? 0;
      if (sortie) {
        sortie.textContent =
          n > 1 ? `${n} fichiers choisis` : (champ.files?.[0]?.name ?? "Aucun fichier choisi");
      }
    }
  });

  document.addEventListener("keydown", (event) => {
    const coche = document.querySelector<HTMLInputElement>("[name=ids]:checked");
    if (event.key === "Escape" && coche) cocherTout(coche.form, false);
  });

  // Une ancre qui vise un pli (ex. /prof/cours#cours-…) l'ouvre à l'arrivée.
  const ouvrirAncre = () => {
    if (!location.hash) return;
    const cible = document.getElementById(location.hash.slice(1));
    if (cible instanceof HTMLDetailsElement) cible.open = true;
  };
  ouvrirAncre();
  addEventListener("hashchange", ouvrirAncre);
  document.addEventListener("htmx:load", ouvrirAncre);

  installerRaccourcisLegendes();
}

const CLE_RACCOURCIS = "thot-raccourcis-legendes";

/**
 * Les raccourcis de la relecture des légendes. Les touches V, R et E n'agissent que depuis la page
 * ou la zone de relecture, jamais depuis un champ, un lien ou un bouton, et une case les coupe
 * (WCAG 2.1.4). Les flèches changent d'image depuis la zone ou ses vignettes et font défiler la
 * page ailleurs.
 */
function installerRaccourcisLegendes() {
  let actifs = true;
  try {
    actifs = localStorage.getItem(CLE_RACCOURCIS) !== "non";
  } catch {
    /* stockage bloqué : les raccourcis restent actifs */
  }
  // Le serveur rend la case cochée et la zone se remplace à chaque légende relue.
  const synchroniser = () => {
    document.body.classList.toggle("sans-raccourcis", !actifs);
    const coche = document.querySelector<HTMLInputElement>("#raccourcis-actifs");
    if (coche) coche.checked = actifs;
    for (const b of document.querySelectorAll<HTMLElement>("#legende [data-raccourci]")) {
      if (actifs) b.setAttribute("aria-keyshortcuts", b.dataset.raccourci ?? "");
      else b.removeAttribute("aria-keyshortcuts");
    }
  };
  synchroniser();
  document.addEventListener("htmx:afterSwap", synchroniser);
  // Une flèche recharge la page sur l'image voisine : le focus revient à sa vignette.
  if (location.hash === "#vignettes") {
    document.querySelector<HTMLElement>('#legende .file a[aria-current="true"]')?.focus();
  }
  document.addEventListener("change", (event) => {
    if (!(event.target instanceof HTMLInputElement) || event.target.id !== "raccourcis-actifs")
      return;
    actifs = event.target.checked;
    try {
      localStorage.setItem(CLE_RACCOURCIS, actifs ? "oui" : "non");
    } catch {
      /* le choix vaut pour cette page seulement */
    }
    synchroniser();
  });

  /** La zone de relecture, si la touche peut y agir. `simple` : une touche-caractère. */
  const zone = (event: KeyboardEvent, simple: boolean) => {
    const revue = document.querySelector<HTMLElement>("#legende.relecture");
    if (!revue || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
    const cible = event.target instanceof Element ? event.target : document.body;
    if (cible.closest("input,textarea,select,[contenteditable]")) return;
    const dedans = revue.contains(cible);
    if (!simple) return dedans ? revue : undefined;
    const page = cible === document.body || cible.id === "contenu";
    return actifs && (page || (dedans && !cible.closest("a,button"))) ? revue : undefined;
  };

  document.addEventListener("keydown", (event) => {
    if (event.repeat) return;
    if (event.key === "e") {
      const revue = zone(event, true);
      if (!revue) return;
      event.preventDefault();
      revue.querySelector<HTMLTextAreaElement>("#texte")?.focus();
    } else if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) {
      const revue = zone(event, false);
      if (!revue) return;
      const liens = [...revue.querySelectorAll<HTMLAnchorElement>(".file a")];
      const i = liens.findIndex((a) => a.getAttribute("aria-current") === "true");
      const suivant = event.key === "ArrowDown" || event.key === "ArrowRight";
      const cible = liens[suivant ? i + 1 : i - 1];
      if (cible) {
        event.preventDefault();
        location.assign(`${cible.href}#vignettes`);
      }
    }
  });

  document.addEventListener("keyup", (event) => {
    if (event.key !== "v" && event.key !== "r") return;
    zone(event, true)?.querySelector<HTMLButtonElement>(`[data-raccourci="${event.key}"]`)?.click();
  });
}
