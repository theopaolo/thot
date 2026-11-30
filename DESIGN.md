---
name: Thot
description: Un atelier d'étude où chaque outil travaille sur des sources certifiées et montre d'où il tient ce qu'il produit.
colors:
  ink: "#1c1815"
  ink-hover: "#2a2520"
  ink-muted: "#6b6460"
  yellow: "#f0c835"
  yellow-surface: "#faf0c0"
  rose: "#b8455e"
  rose-surface: "#f9e8ec"
  bg: "#f5f2ec"
  bg-office: "#f4f4f3"
  surface: "#fdfcfa"
  surface-tinted: "#efebe4"
  line: "#c9c2b8"
  kraft: "#c9ad7f"
  pending: "#985015"
  certified: "#2d7a4a"
  danger: "#c13030"
typography:
  headline:
    fontFamily: "Atkinson Hyperlegible, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 700
    lineHeight: 1.15
  title:
    fontFamily: "Atkinson Hyperlegible, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 700
    lineHeight: 1.25
  subtitle:
    fontFamily: "Atkinson Hyperlegible, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.3
  reading:
    fontFamily: "Atkinson Hyperlegible, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.65
  answer:
    fontFamily: "Atkinson Hyperlegible, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.75
  body:
    fontFamily: "Atkinson Hyperlegible, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Atkinson Hyperlegible, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 700
    lineHeight: 1.2
  small:
    fontFamily: "Atkinson Hyperlegible, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  figures:
    fontFamily: "Atkinson Hyperlegible Mono, ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    fontFeature: "tnum"
  code:
    fontFamily: "ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  sm: "2px"
  md: "4px"
spacing:
  s1: "0.25rem"
  s2: "0.5rem"
  s3: "0.75rem"
  s4: "1rem"
  s5: "1.5rem"
  s6: "2rem"
  s7: "3rem"
  gouttiere: "1rem"
  gouttiere-large: "2rem"
  measure: "32em"
components:
  button:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0.5rem 1rem"
    height: "44px"
  button-active:
    backgroundColor: "{colors.surface-tinted}"
  button-principal:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0.5rem 1rem"
    height: "44px"
  button-principal-hover:
    backgroundColor: "{colors.ink-hover}"
  button-certifier:
    backgroundColor: "{colors.certified}"
    textColor: "{colors.surface}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0.5rem 1rem"
    height: "44px"
  button-danger:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.danger}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0.5rem 1rem"
    height: "44px"
  button-danger-hover:
    backgroundColor: "{colors.rose-surface}"
  button-lien:
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    padding: "0"
    height: "24px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0.5rem 0.75rem"
    height: "44px"
  nav-entete:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 0.75rem"
    height: "44px"
  nav-entete-courant:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
  rail-lien:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 0.75rem"
    height: "44px"
  rail-lien-hover:
    backgroundColor: "{colors.surface}"
  rail-lien-courant:
    backgroundColor: "{colors.yellow-surface}"
  onglet:
    textColor: "{colors.ink-muted}"
    typography: "{typography.label}"
    padding: "0.5rem 0 0.75rem"
  onglet-courant:
    textColor: "{colors.ink}"
  segment:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 0.75rem"
    height: "36px"
  segment-courant:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
  citation:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.small}"
    rounded: "{rounded.md}"
    padding: "0.05em 0.4em"
  citation-ouverte:
    backgroundColor: "{colors.yellow-surface}"
  question-chat:
    backgroundColor: "{colors.surface-tinted}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0.75rem 1rem"
  passe-partout:
    backgroundColor: "{colors.surface-tinted}"
    padding: "0.5rem"
  barre-selection:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "0.5rem 0.5rem 0.5rem 1rem"
  etiquette-format:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
    typography: "{typography.figures}"
    rounded: "{rounded.sm}"
    padding: "0 0.3rem"
  alerte:
    backgroundColor: "{colors.rose-surface}"
    textColor: "{colors.ink}"
    padding: "0.6rem 0.9rem"
  note:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    padding: "0.6rem 0.9rem"
  panneau:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "1.5rem"
---

# Design System: Thot

<!-- impeccable:design-map -->
Name: Thot
Colors: primary: ink #1c1815; secondary: yellow #f0c835; tertiary: rose #b8455e; neutral: ink-muted #6b6460; status: pending #985015; primary: ink-hover #2a2520; secondary: yellow-surface #faf0c0 (+9 more in the sidecar)
Fonts: Atkinson Hyperlegible (headline, title, subtitle, reading, answer, body, label, small); Atkinson Hyperlegible Mono (figures); ui-monospace (code)
Spacing: s1 0.25rem, s2 0.5rem, s3 0.75rem, s4 1rem, s5 1.5rem, s6 2rem, s7 3rem, gouttiere 1rem, gouttiere-large 2rem, measure 32em
Radius: sm 2px, md 4px
North Star: « L'atelier d'étude »
Elevation:
- Menu: 0 2px 8px rgb(28 24 21 / 0.08)
- Panneau: 0 8px 24px rgb(28 24 21 / 0.12)
Don't:
- Don't porter un état par la seule teinte.
- Don't donner à un outil sa propre couleur, sa propre police ou un autre jeu d'icônes.
- Don't poser d'ombre sur un élément du flux, arrondir au-delà de 4px ou encadrer une ligne de
- Don't recadrer une image de contenu : elle tient entière sur son passe-partout.
- Don't ajouter d'interlettrage, de titre en capitales, de police à empattements ou de seconde
- Don't reprendre l'allure du chatbot généraliste, avec ses bulles de part et d'autre et son
- Don't reprendre l'allure de l'ENT gris et institutionnel (Moodle), contre-modèle de
- Don't colorer un hors-cours ou une panne côté élève : le texte en dit la cause.
- Don't multiplier les flèches décoratives (`arrow-right`, `arrow-up`) sur les boutons, les suggestions ou les cartes : réserver les flèches à la navigation réelle (retour, précédent/suivant).
Do:
- Do donner la plus grande place à la matière : le passage, l'image ou la page de cours dépasse
- Do construire un outil nouveau avec les composants existants : bouton cerné avec icône et
- Do montrer la provenance de ce qu'un outil produit : la citation vers son passage, la ligne
- Do écrire chaque état en mot ou en chiffre, puis le doubler de couleur.
- Do marquer l'élément courant à l'encre et par une forme : fond plein, soulignement ou liseré
- Do garder une seule action remplie d'encre par zone.
- Do séparer les lignes et les sections par un filet de 1px.
- Do mesurer le contraste sur le papier crème et sur la feuille : 4,5:1 pour un texte, 3:1 pour
- Do couper le mouvement sous `prefers-reduced-motion`.
Map: static/css/
Map: src/app/vues/page.ts
Map: tasks/ensuite/ui-111.md
Map: src/app/icones.ts
Map: PRODUCT.md
Full: .impeccable/design-full.md (read a section when you need its detail)
