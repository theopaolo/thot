import { createHash } from "node:crypto";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import { etag } from "hono/etag";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Modeles } from "../core/modeles.ts";
import { MAX_IMAGE } from "./activites.ts";
import { config } from "./config.ts";
import type { Db } from "./db.ts";
import { libelles } from "./instance.ts";
import { boucleReponses } from "./reponses.ts";
import { routesActivites } from "./routes/activites.ts";
import { routesPratique } from "./routes/pratique.ts";
import { routesPreparation } from "./routes/preparation.ts";
import { routesReponses } from "./routes/reponses.ts";
import { routesRelecture } from "./routes/relecture.ts";
import { routesChat } from "./routes/chat.ts";
import { routesComptes } from "./routes/comptes.ts";
import { routesDiagnostic } from "./routes/diagnostic.ts";
import { routesDomaines } from "./routes/domaines.ts";
import { routesEleve } from "./routes/eleve.ts";
import { routesMedia } from "./routes/media.ts";
import { routesProf } from "./routes/prof.ts";
import { routesProfCours } from "./routes/prof-cours.ts";
import { routesProfSource } from "./routes/prof-source.ts";
import { routesDepot } from "./routes/prof-depot.ts";
import { routesProfEleves } from "./routes/prof-eleves.ts";
import { sessions } from "./routes/session.ts";
import { contexteWeb, type Env, retenirPerimetre } from "./routes/web.ts";
import { routesRechargement, SCRIPT_RECHARGEMENT } from "./rechargement.ts";
import { icone } from "./icones.ts";

/** Le corps d'un formulaire. Le dépôt et les activités reçoivent des fichiers sous leur propre plafond. */
const MAX_CORPS = 1024 * 1024;
const AVEC_FICHIERS = /^\/prof\/(depot|activites)(\/|$)/;

// Sous `pnpm dev`, un outil de l'atelier (prévisualisation, inspection) sert son script depuis un
// autre port de la machine. Hors dev, la page ne charge rien d'extérieur à l'instance.
const OUTILS_LOCAUX = ["http://localhost:*", "http://127.0.0.1:*"];

export function creerApp(db: Db, modeles: Modeles, reponses = boucleReponses(db, modeles)) {
  const app = new Hono<Env>();

  // Les pages ne chargent que les fichiers de l'instance : scripts de `static/`, images de
  // `/media/` et des activités. KaTeX et Mermaid écrivent des styles dans la page, d'où
  // `'unsafe-inline'` pour les styles seuls. Aucun script en ligne, sauf celui de `pnpm dev`,
  // admis par son empreinte.
  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          ...(config.dev
            ? [
                `'sha256-${createHash("sha256").update(SCRIPT_RECHARGEMENT).digest("base64")}'`,
                ...OUTILS_LOCAUX,
              ]
            : []),
        ],
        ...(config.dev && { connectSrc: ["'self'", ...OUTILS_LOCAUX, "ws://localhost:*"] }),
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        // Vite écrit la plus petite police de KaTeX dans sa feuille de style, en `data:`.
        fontSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      xFrameOptions: "DENY",
      // `no-referrer`, le défaut de Hono, vide l'en-tête Origin d'un formulaire envoyé, et le
      // contrôle CSRF le refuserait.
      referrerPolicy: "same-origin",
      strictTransportSecurity: config.origine.startsWith("https:") && "max-age=15552000",
    }),
  );

  app.use("*", async (c, next) => {
    if (
      c.req.path !== "/healthz" &&
      config.origine &&
      new URL(c.req.url).host !== new URL(config.origine).host
    ) {
      return c.text("Origine incorrecte.", 421);
    }
    await next();
  });

  // Les fichiers cachés (`.vite/manifest.json`) ne se servent pas. Sous `pnpm dev`, chaque fichier
  // statique se relit sans cache. En production, les ressources hachées (`static/dist/assets/`) et
  // les polices sont immuables ; le reste (`app.js`, vendor) se revalide par ETag (304).
  const IMMUABLE = /^\/static\/(?:dist\/assets|fonts)\//;
  const verifierEtag = etag();
  app.use("/static/*", async (c, next) => {
    if (c.req.path.includes("/.")) return c.notFound();
    if (config.dev) {
      c.header("Cache-Control", "no-cache");
      return next();
    }
    if (IMMUABLE.test(c.req.path)) {
      c.header("Cache-Control", "public, max-age=31536000, immutable");
      return next();
    }
    c.header("Cache-Control", "no-cache");
    return verifierEtag(c, next);
  });
  app.use("/static/*", serveStatic({ root: "./" }));
  if (config.dev) routesRechargement(app);
  const limiteCorps = bodyLimit({
    maxSize: MAX_CORPS,
    onError: (c) => c.text("Envoi trop volumineux.", 413),
  });
  app.use("*", (c, next) => (AVEC_FICHIERS.test(c.req.path) ? next() : limiteCorps(c, next)));
  app.use("*", csrf(config.origine ? { origin: config.origine } : undefined));

  const session = sessions(db);
  app.use("*", session.verifier);
  for (const chemin of ["/prof", "/prof/eleves", "/eleve", "/eleve/recherche"]) {
    app.use(chemin, retenirPerimetre);
  }

  const w = contexteWeb(db, modeles, reponses);
  routesDiagnostic(app, w);
  routesComptes(app, w, session);
  routesDomaines(app, w);
  routesMedia(app, w);
  routesProf(app, w);
  routesProfSource(app, w);
  routesProfCours(app, w);
  routesProfEleves(app, w);
  routesDepot(app, w);
  routesRelecture(app, w);
  // Une question porte au plus une image déposée, le quiz importé pèse moins.
  app.use(
    "/prof/activites/*",
    bodyLimit({
      maxSize: MAX_IMAGE + 256 * 1024,
      onError: (c) => c.text("Envoi trop volumineux : une image de 5 Mo au plus.", 413),
    }),
  );
  // `/prof/activites/nouvelle` passe avant `/prof/activites/:id`.
  routesPreparation(app, w);
  routesReponses(app, w);
  routesActivites(app, w);
  routesPratique(app, w);
  routesEleve(app, w);
  routesChat(app, w);

  // Une page d'erreur garde la mise en page et dit où aller. Une requête htmx garde un texte court :
  // le client affiche son propre message sans remplacer la page.
  const erreur = (c: Context<Env>, statut: 404 | 500) => {
    if (c.req.header("HX-Request") && !c.req.header("HX-Boosted")) {
      return c.text(statut === 404 ? "Introuvable." : "Erreur interne.", statut);
    }
    const tu = c.get("compte")?.role === "eleve";
    // Une base en panne ferait échouer la page elle-même : le texte court reste.
    try {
      return c.html(
        w.rendre(
          c,
          statut === 404 ? "Page introuvable" : "Erreur du serveur",
          statut === 404
            ? html`<h1>Page introuvable</h1>
              <p>${
                tu
                  ? "Cette adresse ne mène à aucune page que ton compte peut ouvrir."
                  : "Cette adresse ne mène à aucune page que votre compte peut ouvrir."
              }</p>
              <p><a class="bouton" href="/">${icone("arrow-left")}Retour à l'accueil</a></p>`
            : html`<h1>Erreur du serveur</h1>
              <p>${
                tu
                  ? `Une erreur de Thot a interrompu la page. Ce n'est pas une limite ${libelles(db).formes.cours.du}. Réessaie dans un instant.`
                  : "Une erreur du serveur a interrompu la page. Réessayez dans un instant. Si elle revient, le journal du serveur en donne la cause."
              }</p>
              <p><a class="bouton" href="/">${icone("arrow-left")}Retour à l'accueil</a></p>`,
        ),
        statut,
      );
    } catch {
      return c.text(statut === 404 ? "Page introuvable." : "Erreur du serveur.", statut);
    }
  };
  app.notFound((c) => erreur(c, 404));
  app.onError((e, c) => {
    if (e instanceof HTTPException) return e.getResponse();
    console.error(e);
    return erreur(c, 500);
  });

  return app;
}
