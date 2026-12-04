import { plusieursMatieres } from "../domaines.ts";
import type { Hono } from "hono";
import { diagnostic, sante } from "../diagnostic.ts";
import { libelles } from "../instance.ts";
import { diagnostic as vueDiagnostic } from "../vues/diagnostic.ts";
import type { Env, Web } from "./web.ts";

export function routesDiagnostic(app: Hono<Env>, w: Web) {
  const { db, rendre } = w;
  app.get("/healthz", (c) => {
    c.header("Cache-Control", "no-store");
    const etat = sante(db);
    return c.json(etat, etat.ok ? 200 : 503);
  });
  app.get("/administration/diagnostic", (c) =>
    c.html(
      rendre(c, "Diagnostic", vueDiagnostic(diagnostic(db), libelles(db), plusieursMatieres(db))),
    ),
  );
}
