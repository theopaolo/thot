import type { Db } from "../db.ts";
import type { Compte } from "./compte.ts";

/** Modifient, certifient et relisent une source : les enseignants et son propriétaire. */
export const filtreModification = (s = "s") => `($enseignant OR ${s}.proprietaire_id = $lecteur)`;
export const parametresModification = (c: Compte) => ({
  lecteur: c.id,
  enseignant: c.role === "enseignant" ? 1 : 0,
});
export const peutModifier = (db: Db, c: Compte, sourceId: string) =>
  db
    .prepare(`SELECT 1 FROM sources s WHERE s.id = ? AND ${filtreModification()}`)
    .get(parametresModification(c), sourceId) !== undefined;
