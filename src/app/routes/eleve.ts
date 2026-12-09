import { Hono } from "hono";
import { html } from "hono/html";
import { chercher, documentsProches } from "../../core/recherche.ts";
import { filtreCitable, type Lecteur } from "../acces.ts";
import { libelles, lireInstance } from "../instance.ts";
import { config } from "../config.ts";
import { imagesLues, lireDocument } from "../ingestion.ts";
import {
  coursDeLecture,
  imagesVisuellementProches,
  nombreARelire,
  rattachementsVisibles,
  sourcesDuCours,
  sourcesDuTheme,
  sourcesEleve,
  sourcesRecherche,
} from "../sources-lecture.ts";
import { faitAuHasard, suggestionsDuPerimetre } from "../suggestions.ts";
import * as EleveAccueil from "../vues/eleve-accueil.ts";
import * as EleveChapitre from "../vues/eleve-chapitre.ts";
import * as EleveCommun from "../vues/eleve-commun.ts";
import * as EleveLecture from "../vues/eleve-lecture.ts";
import * as EleveRessources from "../vues/eleve-ressources.ts";
import * as Domaines from "../domaines.ts";
import * as Perimetre from "../vues/perimetre.ts";
import { icone } from "../icones.ts";
import * as Activites from "../activites.ts";
import * as PratiqueVue from "../vues/pratique.ts";
import * as Lectures from "../lectures.ts";
import type { Env, Web } from "./web.ts";

/** « 2 sur $ »: compteur de diapositive resté dans deux exports HTML, sans valeur pour un élève. */
const COMPTEUR_DIAPO = /^\d+ sur \$\d*$/;

export function routesEleve(app: Hono<Env>, w: Web) {
  const { db, modeles, rendre, lu, mentionLecteurs, scope, idsScope, sourceCertifiee } = w;
  app.get("/eleve", (c) => {
    const rangs = sourcesEleve(db, lu(c));
    const selection = idsScope(c);
    const visibles = rangs.filter((r) => selection.has(r.id));
    const chapitres: EleveCommun.ChapitreVue[] = [];
    const rattachements = rattachementsVisibles(db, lu(c));
    for (const r of visibles) {
      const liens = rattachements.filter((l) => l.source_id === r.id);
      for (const lien of liens.length ? liens : [undefined]) {
        const themeId = lien?.theme_id ?? undefined;
        const coursId = lien?.cours_id;
        const nom = lien?.theme ?? "";
        let ch = chapitres.find(
          (ch) => ch.themeId === themeId && ch.coursId === coursId && ch.nom === nom,
        );
        if (!ch) {
          ch = {
            nom,
            themeId,
            coursId,
            sources: [],
            questions: [],
            cours: lien?.cours,
            matiereId: lien?.matiere_id,
            matiere: lien?.matiere,
          };
          chapitres.push(ch);
        }
        ch.sources.push(r);
      }
    }
    // Par matière puis par cours, les sources hors cours en dernier. Dans un cours, celles sans
    // thème d'abord.
    chapitres.sort(
      (a, b) =>
        Number(!a.cours) - Number(!b.cours) ||
        (a.matiere ?? "").localeCompare(b.matiere ?? "", "fr") ||
        (a.matiereId ?? "").localeCompare(b.matiereId ?? "") ||
        (a.cours ?? "").localeCompare(b.cours ?? "", "fr") ||
        (a.coursId ?? "").localeCompare(b.coursId ?? "") ||
        a.nom.localeCompare(b.nom, "fr", { numeric: true }),
    );
    const prenom = c.get("compte").nom.split(" ")[0];
    const cat = Domaines.catalogueVisible(db, lu(c));
    const p = scope(c);
    const vue = c.req.query("vue") ?? "";
    const enGrille = vue === "grille";
    const dansPerimetre = Boolean(p.cours_id || p.theme_id || p.matiere_id);
    const termes = libelles(db);
    const generique =
      visibles.every((r) => r.profil === "general") || Object.values(p).some(Boolean);
    const mention = mentionLecteurs(c);
    const activites = Activites.avecAvancement(
      db,
      c.get("compte"),
      Activites.activitesEleve(db, c.get("compte"), p.cours_id, p.matiere_id),
    );
    // La liste rangée par cours met les activités sous leur cours. L'accueil par chapitres, sans
    // titre de cours, les liste après ses chapitres.
    if (generique) {
      const personnel = lireInstance(db).mode === "personal";
      // Un enseignant qui ne trouve rien à lire ici a souvent des ressources à relire avant.
      const aRelire =
        !visibles.length && c.get("compte").role === "enseignant" ? nombreARelire(db, lu(c)) : 0;
      const coursChoisi = cat.cours.find((x) => x.id === p.cours_id);
      const themeChoisi = cat.themes.find((x) => x.id === p.theme_id);
      const matiereChoisie = cat.matieres.find((m) => m.id === p.matiere_id);
      const titreBase = personnel ? "Mes documents" : "Ressources";
      const titre = p.theme_id
        ? (themeChoisi?.nom ?? titreBase)
        : p.cours_id
          ? (coursChoisi?.nom ?? titreBase)
          : p.matiere_id
            ? (matiereChoisie?.nom ?? titreBase)
            : titreBase;
      const montrerSelect = (!enGrille && dansPerimetre) || cat.matieres.length > 1;
      const filtresEleve = Perimetre.filtre(
        cat,
        p,
        "/eleve",
        termes,
        { vue },
        {
          select: montrerSelect,
          classe: enGrille ? "eleve-outils grille" : "eleve-outils",
        },
      );
      const lienQuestion = new URLSearchParams(Object.entries(p).filter(([, v]) => v)).toString();
      const boutonQuestion = dansPerimetre
        ? html`<a class="bouton" href="/eleve/chat/nouvelle?${lienQuestion}">${icone(
            "chat-circle",
          )}Poser une question dessus</a>`
        : "";
      const etatVide = visibles.length
        ? ""
        : aRelire
          ? html`<p>${aRelire} ressource${aRelire > 1 ? "s attendent leur" : " attend sa"} relecture.
              <a href="/prof?statut=a_relire">Relire et certifier</a> : Thot ne cite que les
              ressources certifiées.</p>`
          : Object.values(p).some(Boolean)
            ? html`<p>Aucune ressource dans ${termes.formes.cours.ce} pour l'instant.</p>`
            : html`<p>Aucune ressource publiée pour l'instant.</p>`;
      if (enGrille) {
        return c.html(
          rendre(
            c,
            titre,
            html`${
              montrerSelect
                ? html`<div class="eleve-entete grille">
                    <h1>${titre}</h1>
                    ${boutonQuestion}
                  </div>${filtresEleve}`
                : html`<div class="eleve-entete grille">
                    <h1>${titre}</h1>
                    <div class="eleve-actions">${boutonQuestion}${filtresEleve}</div>
                  </div>${
                    dansPerimetre
                      ? ""
                      : html`<p class="sous-titre">${
                          personnel
                            ? "Tes ressources certifiées. Thot répond à tes questions en citant uniquement ces ressources."
                            : "Les ressources publiées par tes enseignants. Thot répond à tes questions en citant uniquement ces ressources."
                        }</p>`
                  }`
            }${EleveRessources.bureauEleve(chapitres, activites, p)}${etatVide}`,
          ),
        );
      }
      const lues = Lectures.lues(
        db,
        c.get("compte").id,
        visibles.map((r) => r.id),
      );
      const visibleIds = new Set(visibles.map((r) => r.id));
      const fait = faitAuHasard(db, lu(c), visibleIds);
      const questions = suggestionsDuPerimetre(db, lu(c), visibleIds, "", 3);
      const sectionTitre = personnel ? "Mes documents" : termes.cours_pluriel;
      const entete = dansPerimetre
        ? html`<a class="bouton retour" href="/eleve">${icone("arrow-left")}${titreBase}</a>
            <div class="eleve-entete accueil-entete">
              <h1>${titre}</h1>
              ${boutonQuestion}
            </div>
            ${filtresEleve}
            ${EleveAccueil.questionRapide(
              `Une question sur ${titre} ?`,
              "Pose ta question sur ces ressources",
              mention,
              p,
            )}`
        : html`<div class="eleve-entete accueil-entete">
            <h1>Bonjour ${prenom}</h1>
            <div class="eleve-actions">${filtresEleve}</div>
          </div>
          ${EleveAccueil.questionRapide(
            "Qu'aimerais-tu comprendre aujourd'hui ?",
            "Pose ta question sur les ressources",
            mention,
          )}`;
      return c.html(
        rendre(
          c,
          dansPerimetre ? titre : "Accueil",
          html`${entete}
          <div class="accueil-grille">
            <div class="accueil-principal">
              ${EleveRessources.sommaireEleve(
                chapitres,
                activites,
                p,
                lues,
                false,
                dansPerimetre ? "" : sectionTitre,
              )}
              ${etatVide}
            </div>
            ${EleveRessources.compagnonEleve(fait, questions, p)}
          </div>`,
          dansPerimetre ? "" : "accueil",
        ),
      );
    }
    const filtresDomaines = Perimetre.filtre(cat, p, "/eleve", termes, { vue });
    for (const ch of chapitres) {
      ch.questions = suggestionsDuPerimetre(db, lu(c), new Set(ch.sources.map((s) => s.id)));
    }
    // Une vignette de vidéo n'est pas une œuvre: elle reste dans son chapitre, pas dans « Le saviez-vous ».
    const oeuvres = visibles.filter(
      (s) => s.image_id && !/vid[ée]o|\d+ ?mn\b/i.test(`${s.titre} ${s.seance}`),
    );
    const fait = faitAuHasard(db, lu(c));
    const oeuvre =
      (!fait || Math.random() < 0.5) && oeuvres.length
        ? oeuvres[Math.floor(Math.random() * oeuvres.length)]
        : undefined;
    return c.html(
      rendre(
        c,
        "Accueil",
        html`${filtresDomaines}${EleveAccueil.accueilEleve(
          prenom,
          chapitres,
          oeuvre ? undefined : fait,
          oeuvre,
          lireInstance(db).mode === "personal",
          mention,
          libelles(db),
        )}${PratiqueVue.exercices(activites)}`,
        "accueil",
      ),
    );
  });

  // Un lien partagé avant les thèmes nomme une séquence : il mène au thème de ses sources.
  app.get("/eleve/sequences/:nom", (c) => {
    const id = Domaines.themeDuChapitre(db, c.req.param("nom"), lu(c));
    const doc = c.req.query("doc");
    return c.redirect(
      `${id ? `/eleve/themes/${id}` : "/eleve/sans-sequence"}${
        doc ? `?doc=${encodeURIComponent(doc)}` : ""
      }`,
    );
  });
  app.on("GET", ["/eleve/sans-sequence", "/eleve/themes/:theme"], (c) => {
    const themeId = c.req.param("theme") ?? "";
    const cat = Domaines.catalogueVisible(db, lu(c));
    const theme = themeId ? cat.themes.find((t) => t.id === themeId) : undefined;
    if (themeId && !theme) return c.notFound();
    const nom = theme?.nom ?? "";
    const cours = cat.cours.find((c) => c.id === theme?.cours_id);
    const matiere = cat.matieres.find((m) => m.id === cours?.matiere_id);
    const sources = sourcesDuTheme(db, lu(c), themeId);
    if (!sources.length) return c.notFound();
    // Le lecteur s'ouvre sur le document demandé, sinon sur la première œuvre du mur.
    const doc =
      sources.find((s) => s.id === c.req.query("doc")) ??
      sources.find((s) => s.image_id) ??
      sources[0];
    return c.html(
      rendre(
        c,
        nom || "Autres documents",
        EleveChapitre.pageChapitre(
          nom,
          sources,
          suggestionsDuPerimetre(db, lu(c), new Set(sources.map((s) => s.id))),
          apercu(doc.id, lu(c)),
          themeId,
          theme ? `${matiere?.nom} / ${cours?.nom} / ${nom}` : "",
          mentionLecteurs(c),
          libelles(db),
        ),
      ),
    );
  });

  const apercu = (id: string, l: Lecteur): EleveChapitre.Apercu | undefined => {
    const s = sourceCertifiee(id, l);
    if (!s) return undefined;
    const images = imagesLues(db, id);
    let extrait = "";
    try {
      const texte = lireDocument(id, s.revision)
        .blocs.filter(
          (b) => b.texte !== s.titre && b.texte !== b.section && !COMPTEUR_DIAPO.test(b.texte),
        )
        .map((b) => b.texte)
        .join(" ");
      extrait = texte.length > 320 ? texte.slice(0, 320).replace(/\s+\S*$/, "") + " …" : texte;
    } catch {
      /* document sans texte extrait */
    }
    return {
      ...s,
      image_id: images[0]?.id ?? null,
      legende: images[0]?.legende ?? null,
      credit: images[0]?.credit ?? null,
      images: images.length,
      extrait,
      proches: images[0] ? imagesVisuellementProches(db, images[0].id, l, { limite: 3 }) : [],
    };
  };
  app.get("/eleve/documents/:id/apercu", (c) => {
    const a = apercu(c.req.param("id"), lu(c));
    return a ? c.html(EleveChapitre.lecteur(a, libelles(db))) : c.notFound();
  });

  // Le lecteur l'envoie quand la fin du texte paraît à l'écran.
  app.post("/eleve/sources/:id/lu", (c) => {
    const s = sourceCertifiee(c.req.param("id"), lu(c));
    if (!s) return c.notFound();
    Lectures.marquerLu(db, c.get("compte").id, s.id, s.revision);
    return c.body(null, 204);
  });

  app.get("/eleve/sources/:id", (c) => {
    const s = sourceCertifiee(c.req.param("id"), lu(c));
    if (!s) return c.notFound();
    const images = imagesLues(db, s.id);
    const debut = Number(c.req.query("debut"));
    const fin = Number(c.req.query("fin"));
    const marque =
      Number.isInteger(debut) && Number.isInteger(fin) && fin > debut
        ? ([debut, fin] as [number, number])
        : undefined;
    // Une ancienne réponse ouvre la révision qu'elle cite. Une révision en attente ne se lit pas.
    const revision = Number(c.req.query("revision") ?? s.revision);
    if (!Number.isInteger(revision) || revision < 1 || revision > s.revision) return c.notFound();
    // Un cours général se lit de ressource en ressource : dans son thème, sinon dans son cours.
    const cours =
      s.profil === "general" && !s.theme_id ? coursDeLecture(db, lu(c), s.id) : undefined;
    const voisins =
      s.profil !== "general"
        ? []
        : s.theme_id
          ? sourcesDuTheme(db, lu(c), s.theme_id)
          : cours
            ? sourcesDuCours(db, lu(c), cours.id)
            : [];
    const proches = images[0] ? imagesVisuellementProches(db, images[0].id, lu(c)) : [];
    return c.html(
      rendre(
        c,
        s.titre,
        EleveLecture.lectureSource(
          s,
          images,
          lireDocument(s.id, revision).blocs.filter((b) => !COMPTEUR_DIAPO.test(b.texte)),
          Domaines.champsMatiere(db, s.matiere_id, s.profil ?? "general"),
          libelles(db),
          marque,
          revision < s.revision,
          voisins,
          Activites.avecAvancement(
            db,
            c.get("compte"),
            Activites.activitesEleve(db, c.get("compte")).filter((a) => Activites.couvre(a, s.id)),
          ),
          cours,
          proches,
        ),
        "lecture",
      ),
    );
  });

  // Recherche sans rédaction: les documents les plus proches, au-dessus du seuil des réponses.
  // Une légende non relue aide à trouver l'image mais n'est pas montrée.
  app.get("/eleve/recherche", async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 300);
    if (!q) {
      return c.html(
        rendre(
          c,
          "Chercher",
          html`${Perimetre.filtre(
            Domaines.catalogueVisible(db, lu(c)),
            scope(c),
            "/eleve/recherche",
            libelles(db),
          )}${EleveRessources.recherche("", [], scope(c), false, libelles(db).formes.cours)}`,
        ),
      );
    }
    const p = {
      lecteur: lu(c),
      bibliotheque: true,
      matiereId: scope(c).matiere_id,
      coursId: scope(c).cours_id,
      themeId: scope(c).theme_id,
    };
    const r = await chercher(db, modeles, q, filtreCitable(db, p), config.seuil);
    const proches = documentsProches(r, config.seuil);
    const ids = proches.map((x) => x.source_id);
    const sources = sourcesRecherche(db, lu(c), ids);
    const trouves = ids
      .filter((id) => sources.has(id))
      .map((id) => {
        const texte = proches
          .find((x) => x.source_id === id)!
          .texte.replace(/\s+/g, " ")
          .trim();
        const s = sources.get(id)!;
        const reste = texte.startsWith(s.titre) ? texte.slice(s.titre.length).trim() : texte;
        return {
          ...s,
          extrait: reste.length > 180 ? reste.slice(0, 180).replace(/\s+\S*$/, "") + " …" : reste,
        };
      });
    return c.html(
      rendre(
        c,
        "Chercher",
        html`${Perimetre.filtre(
          Domaines.catalogueVisible(db, lu(c)),
          scope(c),
          "/eleve/recherche",
          libelles(db),
          { q },
        )}${EleveRessources.recherche(
          q,
          trouves,
          scope(c),
          !!r.panneTraduction,
          libelles(db).formes.cours,
        )}`,
      ),
    );
  });
}
