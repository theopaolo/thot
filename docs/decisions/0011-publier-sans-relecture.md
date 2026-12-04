# 0011. Publier une ressource sans relecture

Date: 04/12/2026  
Statut: accepté  
Portée: dépôt, ingestion, légendes, bibliothèque

## Contexte

Une ressource restait invisible aux élèves tant qu'un enseignant ne l'avait pas certifiée, et une
légende générée tant qu'il ne l'avait pas relue. La règle protégeait d'un corpus rempli au hasard.
Les enseignants du pilote déposent leurs propres cours : ils les ont déjà validés en les écrivant.
Les statuts, les filtres et la page de relecture demandaient donc un geste de plus pour chaque
document, et le mot « certifié » servait la présentation du projet plus que son usage.

## Décision

**Une ressource déposée est publiée dès la fin de son extraction**, par le web ou par
`thot ingest`, même si l'extraction relève un avertissement. L'avertissement se lit sur la page de
la ressource.

**Une nouvelle version remplace l'ancienne sans attendre**, quand l'enseignant relance
l'extraction d'une présentation avec ou sans ses diapositives masquées.

**Une légende générée se montre aux élèves et peut être citée.** L'enseignant la corrige ou la
retire depuis la page Légendes ou la page de la ressource.

L'interface ne propose plus de rejeter une ressource. « Moi seulement » dans ses lecteurs, la case
« Thot s'en sert pour répondre » et la suppression couvrent ce besoin.

Le statut reste en base, et la relecture reste dans le code. `publier_auto` vaut 1 sur tous les
chemins que l'interface propose. Les statuts et « Certifier » ne paraissent que pour une ressource
restée à relire ou rejetée.

## Conséquences

Un document mal extrait, vide ou dans une langue non prise en charge atteint les élèves. Une
légende fausse aussi, jusqu'à ce qu'un enseignant la corrige. La règle 1 de l'architecture tient
toujours : une affirmation cite un passage retrouvé mot pour mot.

Un document qui contient des exercices est publié comme les autres. L'ADR 0009 demande toujours de
retirer les énoncés avant le dépôt.

Les activités générées gardent leur relecture avant publication.

Retirer le statut du schéma, la page de relecture et les révisions en attente reste à faire si la
règle tient à l'usage.
