# PDF Editor (PWA)

Éditeur de PDF qui tourne **entièrement dans le navigateur**. Une fois installé, il fonctionne hors ligne, en allemand, anglais et français.
Les fichiers ouverts ne quittent jamais l'appareil. Aucun serveur applicatif, aucun CDN, aucune police externe, aucune télémétrie.

URL de production : https://yoann-lelievre.github.io/pdf-editor/

## Fonctions
- Ouvrir un PDF (sélecteur de fichier, glisser-déposer sur ordinateur) et fusionner d'autres PDF à la suite.
- Miniatures (rendues à la demande, libérées hors écran) et page en grand.
- Réorganiser les pages :
  - au doigt, par appui long puis glisser (Pointer Events) ;
  - à la souris ;
  - avec les boutons « Avancer / Reculer ».
- Supprimer des pages.
- Texte libre et date du jour, déplaçables, avec une taille de police réglable. La date suit le format de la langue active : 04/12/2026 (fr, en), 04.12.2026 (de).
- Signature dessinée (doigt ou stylet) ou importée (PNG/JPG), à placer et redimensionner. Elle peut être mémorisée dans IndexedDB et supprimée.
- Enregistrement d'une **copie** suffixée `-modifie` / `-bearbeitet` / `-edited`, via la feuille de partage sur mobile ou un téléchargement. L'original n'est jamais modifié.
- Interface en de/en/fr :
  - langue détectée via `navigator.languages`, anglais par défaut ;
  - changement à chaud, sans rechargement ni perte du document ;
  - un manifest par langue.

## Architecture
| Fichier | Rôle |
|---|---|
| `index.html`, `styles.css` | UI tactile, cibles ≥ 44 px, safe-area iOS, CSP stricte (`connect-src 'self'`) |
| `app.js` | État (sources, pages, annotations), rendu PDF.js, gestes, export pdf-lib |
| `geometry.js` | Conversion des coordonnées écran → PDF (rotation, CropBox, origine en bas à gauche), contrôle WinAnsi |
| `i18n.js`, `locales/*.json` | Traductions, repli sur l'anglais, `lang`, titre, manifest remplacé à chaud |
| `service-worker.js` | Précache de tous les fichiers, cache-first, version `CACHE_VERSION` + révision de contenu |
| `vendor/` | PDF.js (build *legacy*) et @cantoo/pdf-lib, recopiés depuis `node_modules` |

Les annotations (texte, date, signature) restent des objets éditables. Elles ne sont aplaties dans le PDF qu'à l'enregistrement.
Le texte utilise Helvetica en WinAnsi, qui couvre é è à ç ä ö ü ß. Les caractères hors de ce jeu sont signalés et bloquent l'export.

## Publier sur GitHub Pages
1. Fusionner le travail dans `main`.
2. Sur GitHub : **Settings → Pages → Build and deployment**.
3. Source : **Deploy from a branch** ; Branch : `main`, dossier `/ (root)` ; **Save**.
4. Après une ou deux minutes, l'app est en ligne sur https://yoann-lelievre.github.io/pdf-editor/.

Tous les chemins sont relatifs, donc l'app fonctionne sous `/pdf-editor/`.
Le fichier `.nojekyll` désactive Jekyll.

## Installer sur l'écran d'accueil
- **Android (Chrome)** : ouvrir l'URL, puis menu **⋮ → Installer l'application** (ou « Ajouter à l'écran d'accueil »).
- **iOS / iPadOS (Safari)** : ouvrir l'URL, puis **Partager → Sur l'écran d'accueil → Ajouter**.

Pour vérifier le mode hors ligne : ouvrir l'app une fois en ligne, attendre quelques secondes (mise en cache), puis passer en mode avion.

## Développement
Prérequis : Node ≥ 22 et pnpm (version fixée par `packageManager`, activée par corepack).

```sh
corepack enable
pnpm install            # .npmrc : versions exactes, scripts d'installation désactivés
pnpm run serve          # http://localhost:8080/pdf-editor/
pnpm test               # tests unitaires + Playwright (iPhone, Android, iPad émulés)
```

Autres scripts :
- `pnpm run precache` : à lancer après toute modification de fichier de l'app. Il régénère la liste de précache et la révision du service worker ; un test échoue s'il a été oublié.
- `pnpm run icons` : régénère les PNG depuis `icons/icon.svg`.

## Mettre à jour les bibliothèques
Dependabot (`.github/dependabot.yml`) ouvre chaque semaine une PR pour npm et GitHub Actions, et des alertes en cas de faille.

Pour une mise à jour, manuelle ou à partir d'une PR Dependabot :
1. Vérifier la nouvelle version : notes de version, avis de sécurité GitHub/NVD, maintenance.
2. Fixer la version exacte : `pnpm add -D --save-exact pdfjs-dist@X.Y.Z` (idem pour `@cantoo/pdf-lib`).
3. `pnpm run vendor` :
   - recopie les fichiers dans `vendor/` ;
   - **incrémente `CACHE_VERSION`** si `vendor/` a changé ;
   - régénère la liste de précache.
4. `pnpm audit` puis `pnpm test`.
5. Committer `package.json`, `pnpm-lock.yaml`, `vendor/` et `service-worker.js`.

La CI vérifie que `vendor/` correspond aux versions fixées.

Côté utilisateurs : le nouveau service worker s'installe en arrière-plan, puis l'app propose « Recharger ».
Si un document est ouvert, elle demande confirmation, afin que deux versions ne se mélangent jamais.

## Bibliothèques
| Paquet | Version | Licence | Usage |
|---|---|---|---|
| pdfjs-dist | 6.5.438 | Apache-2.0 | Affichage (build legacy, `isEvalSupported: false`) |
| @cantoo/pdf-lib | 2.11.1 | MIT | Fusion, réorganisation, export. Fork maintenu de pdf-lib (abandonné depuis 2021) |
| @playwright/test | 1.65.2 | Apache-2.0 | Tests uniquement |
