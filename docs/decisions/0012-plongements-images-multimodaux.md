# 0012. Plongements multimodaux d'images dans SQLite

Date: 09/12/2026  
Statut: accepté  
Portée: ingestion, recherche, stockage, interface ressource

## Contexte

Sur le corpus pilote d'arts appliqués (181 images, 59 requêtes), la recherche plein texte FTS5
sur les légendes générées suivie du reclasseur UE (`cohere/rerank-4-pro`) atteint 100 % de
succès@5 sur les familles A à E, mais plafonne à 78,6 % (MRR 0,675) sur la famille F (requêtes
descriptives formulées avec les mots d'un élève, loin du vocabulaire de la légende). De plus,
les légendes seules ne permettent pas de proposer des œuvres visuellement proches sur la page
d'une ressource.

Deux modèles d'embeddings multimodaux vérifiés en UE + ZDR (`eu.openrouter.ai`, `zdr: true`,
`data_collection: "deny"`) ont été mesurés sur le banc figé avant toute modification produit
(base `deepseek/deepseek-v4.1-flash-1017` + `cohere/rerank-4-pro`, top-8 visuel fusionné avec
FTS5 avant l'unique appel au reclasseur) :

| Configuration | Tous (59) succès@5 / MRR | Famille F (14) | Échecs (59) | AUC pièges | Latence requête p50 / p95 | Coût 181 images |
| --- | --- | --- | --- | ---: | --- | ---: |
| Baseline (FTS5 seul) | 94,9 % / 0,869 | 78,6 % / 0,675 | F02, F03, F06 | 0,973 | — | — |
| `cohere/embed-v4` (1 536 d) | 98,3 % / 0,903 | 92,9 % / 0,818 | F02 | 0,975 | 266 / 641 ms | \$0,067 |
| `google/gemini-embedding-2` (3 072 d) | 100,0 % / 0,921 | 100,0 % / 0,895 | aucun | 0,975 | 248 / 309 ms | \$0,023 |

Aucun des deux modèles n'introduit de régression sur les 15 pièges de `queries_generation.json`
(mêmes 5 pièges au-dessus du seuil 0,5, 0 question répondable perdue). L'inspection qualitative
des 3 voisins image → image sur 11 œuvres confirme également un net avantage visuel pour
`google/gemini-embedding-2`.

## Décision

**Retenir `google/gemini-embedding-2` comme modèle par défaut de `THOT_MODELE_PLONGEMENT_IMAGE`**,
désactivable en laissant la variable vide. Les légendes restent la base lisible, relisible par
l'enseignant et exploitable par le générateur. Les plongements complètent le rappel.

**Stocker les vecteurs normalisés L2 en `BLOB` (`Float32Array`) dans `state.sqlite3`**
(`migrations/0036_plongements_images.sql`), sans base vectorielle externe. La similarité cosinus
est calculée par produit scalaire exact en Node.js sur les seules images autorisées par le filtre
d'accès SQL (`FILTRE_ACCES` / `CITABLE`).

**Respecter le cycle de vie RGPD et les droits d'accès** :

- `plongements_images.image_id` porte `ON DELETE CASCADE` vers `images(id)` (purgé à la
  suppression de source ou au retrait d'une image, effacé sur disque par `secure_delete`).
- Le plongement d'une image passe par `cache_modeles` avec `source_id`. Celui d'une question
  d'élève n'est jamais mis en cache.
- Une panne ou un délai dépassé (2 s) sur le plongement de la question laisse FTS5 répondre
  seul, et le journal note la cause sous `plongement_indisponible`. Une panne sur une image à
  l'ingestion s'écrit dans le journal du worker sans bloquer l'extraction ni les légendes.

**Exposer un bloc « Visuellement proche »** sur les pages de ressource et d'aperçu, calculé
uniquement sur les ressources accessibles au lecteur. La commande CLI `thot plonger-images`
rattrape une instance existante ou un changement de modèle.

## Conséquences

Le plongement de la question part en parallèle de FTS5, et seulement quand le périmètre contient
une image vectorisée. Il a mesuré 248 ms en p50 et 309 ms en p95. En 3 072 dimensions, 181 images occupent ~2,2 Mo dans SQLite (~61 Mo pour
5 000 images) et le produit scalaire exact reste de l'ordre de quelques millisecondes.

Si le corpus dépasse plusieurs dizaines de milliers d'images, la troncature Matryoshka à
1 536 dimensions (95,3 % de recouvrement top-8 mesuré) ou un index dédié pourront être envisagés.
