# PDF Editor (PWA)

Éditeur de PDF qui tourne **entièrement dans le navigateur**. Une fois installé, il fonctionne hors ligne, en allemand, anglais et français.
Les fichiers ouverts ne quittent jamais l'appareil. Aucun serveur applicatif, aucun CDN, aucune police externe, aucune télémétrie.

URL de production : https://yoann-lelievre.github.io/pdf-editor/

## Fonctions
- Ouvrir un PDF (sélecteur de fichier, glisser-déposer sur ordinateur) et fusionner d'autres PDF à la suite.
- **Ouvrir depuis le système** (app installée) :
  - « Ouvrir avec » sur ordinateur (`file_handlers` + `launchQueue`, Chrome/Edge) ;
  - « Partager » vers l'app sur Android (`share_target`). Le service worker reçoit le PDF sur l'appareil, le garde dans un cache local le temps que la page le lise, puis l'efface. Rien n'est envoyé au serveur.
- **Mode lecture par défaut** à l'ouverture (document seul, navigation, zoom). Le bouton « Éditer / Lire » de l'en-tête bascule en un geste ; l'état, la page et le zoom sont conservés. « Enregistrer » est dans l'en-tête en mode édition.
- **Changer de page** :
  - au toucher, **balayer vers la gauche / la droite** (si la page est zoomée, le balayage la fait d'abord défiler jusqu'au bord) ;
  - à la souris, une **barre de défilement du document** (une portion par page : glisser, cliquer, flèches, Début/Fin) et la **molette**, qui passe à la page suivante en bas de page et à la précédente en haut ;
  - au clavier, Page préc./suiv. et Ctrl + Début/Fin ; ou une miniature.
- **Zoom** : pincement, double appui, boutons + / −, pleine largeur, page entière, Ctrl + molette. La page est re-rendue nette après chaque geste. Les objets, champs et images restent alignés à tous les niveaux.
- **Panneaux repliables** (miniatures, barre d'outils), état mémorisé sur l'appareil. **Plein écran** via l'API Fullscreen, ou « interface masquée » quand elle manque (iPhone), avec un bouton discret pour en sortir.
- Miniatures (rendues à la demande, libérées hors écran) et page en grand.
- Réorganiser les pages :
  - au doigt, par appui long puis glisser (Pointer Events) ;
  - à la souris ;
  - avec les boutons « Avancer / Reculer ».
- Supprimer des pages.
- **Texte saisi directement sur la page** (un appui sélectionne, un second appui édite ; plusieurs lignes possibles), et date du jour au format de la langue : 04/12/2026 (fr, en), 04.12.2026 (de).
- **Barre de formatage** au-dessus du clavier virtuel : taille, gras, italique, couleur, alignement.
  - Aucun bouton ne prend le focus (pas de `select` ni d'`input` natif dans la barre), donc **le clavier reste ouvert**.
  - La barre suit le clavier (`visualViewport`), et le texte édité défile pour rester visible.
- **Barre contextuelle** près de l'objet sélectionné (modifier, remplacer, supprimer, terminer), jamais par-dessus.
- Signature dessinée (doigt ou stylet) ou importée (PNG/JPG), à placer et redimensionner. Elle peut être mémorisée dans IndexedDB et supprimée.
- **Images déjà présentes dans le PDF** : en mode édition, un contour pointillé signale les images modifiables. On peut les déplacer, les redimensionner, les remplacer (PNG/JPG) ou les supprimer.
- **Formulaires AcroForm** : texte (une ou plusieurs lignes), case à cocher, boutons radio, liste déroulante.
  - Respect de la longueur maximale, de la lecture seule et des valeurs autorisées.
  - À l'enregistrement, au choix : **garder le formulaire modifiable** ou **l'aplatir**.
  - Les formulaires **XFA** sont signalés clairement.
- **PDF protégés** : le mot de passe est demandé à l'ouverture.
- **Copie protégée** : à l'enregistrement, mot de passe utilisateur **AES-256** avec champ de confirmation. Le mot de passe n'est jamais stocké ni journalisé.
- Enregistrement d'une **copie** suffixée `-modifie` / `-bearbeitet` / `-edited`, via la feuille de partage sur mobile ou un téléchargement. L'original n'est jamais modifié.
- Interface en de/en/fr :
  - langue choisie par une icône globe (libellé accessible traduit) ;
  - langue détectée via `navigator.languages`, anglais par défaut ;
  - changement à chaud, sans rechargement ni perte du document ;
  - un manifest par langue.

## Limites connues
- **Texte existant** : il n'est pas modifiable (choix assumé). On peut ajouter du texte, pas réécrire celui du PDF.
- **Images existantes** : seules sont modifiables celles qui sont peintes **une seule fois** par la page, **sans rotation oblique**, et qui ne couvrent pas presque toute la page. Les pages scannées sont donc exclues.
  - Les images dessinées dans un sous-objet (Form XObject) ou en ligne (`BI … EI`) ne sont pas modifiables.
  - Une image déplacée est repeinte au-dessus du contenu de la page : elle peut donc passer devant un élément qui la recouvrait.
- **Formulaires** :
  - Les champs signature, les boutons-poussoirs et le JavaScript des formulaires ne sont pas gérés. Les calculs et les formats automatiques d'Acrobat ne s'exécutent pas.
  - Les valeurs saisies utilisent Helvetica (WinAnsi). Un caractère hors de ce jeu dans un champ bloque l'enregistrement, avec un message clair.
  - Sur un formulaire **XFA pur** (Adobe LiveCycle), aucun champ n'est remplissable : il faut Adobe Acrobat Reader.
  - Sur un formulaire **hybride**, les champs AcroForm sont remplis et la partie XFA est retirée de la copie, pour que tous les lecteurs affichent les mêmes valeurs.
  - En fusionnant deux formulaires, les champs de même nom sont renommés (`nom (2)`) pour rester indépendants.
- **Mot de passe** : un PDF ouvert avec son mot de passe est enregistré **sans protection**, sauf si l'option est cochée. Les restrictions du mot de passe propriétaire (impression, copie…) ne sont pas reportées dans la copie.
- **Formatage du texte** : Helvetica, avec quatre couleurs et trois alignements. Pas de soulignement, ni de police personnalisée.
- **Clavier virtuel** : le positionnement repose sur `visualViewport`. Il est vérifié par émulation (Playwright) ; un contrôle sur appareil réel reste nécessaire (voir la liste ci-dessous).
- **Ouvrir avec / Partager** :
  - « Ouvrir avec » n'existe que sur ordinateur (Chrome, Edge), une fois l'app installée. Chrome Android ne gère pas encore `file_handlers` : sur Android, utiliser **Partager → PDF-Editor**.
  - Le partage vers l'app demande une installation par **Chrome** (WebAPK). Brave et d'autres navigateurs installent parfois un simple raccourci, qui n'apparaît pas dans la feuille de partage.
  - iOS / iPadOS ne propose ni l'un ni l'autre aux web apps : ouvrir le fichier depuis l'app.
- La barre de défilement du document n'apparaît qu'avec une souris ou un pavé tactile. Les pages s'affichent une par une : ce n'est pas un défilement continu.
- Les tests tournent sous Chromium avec l'émulation iPhone, Android et iPad, plus un poste de bureau pour la souris. Safari (WebKit) réel n'est pas testé automatiquement.

## Vérifications manuelles sur téléphone
1. **Clavier** : ajouter un texte, puis toucher taille +/−, gras, italique, couleur et alignement. Le clavier doit rester ouvert et le curseur continuer à écrire au même endroit.
2. La barre de formatage colle au-dessus du clavier, et le texte édité reste visible, même tout en bas de la page.
3. Un second appui sur un texte existant le rouvre à l'édition. « Terminé » ferme le clavier.
4. Pincer pour zoomer, double appui, puis vérifier que texte, signature et champs restent à leur place.
5. Balayer vers la gauche / la droite pour changer de page, aussi après avoir zoomé.
6. Plein écran (iPhone : interface masquée) : en sortir par le bouton discret.
7. Remplir un formulaire, enregistrer « modifiable », puis rouvrir la copie dans un autre lecteur PDF.
8. Ouvrir un PDF protégé ; enregistrer une copie avec mot de passe et vérifier qu'elle le demande ailleurs.
9. Déplacer, remplacer et supprimer une image d'un PDF (logo par exemple).
10. App installée par Chrome (Android) : depuis un gestionnaire de fichiers ou un e-mail, **Partager → PDF-Editor** ouvre le PDF. Sur ordinateur : clic droit sur un PDF → **Ouvrir avec → PDF-Editor**.

## Architecture
| Fichier | Rôle |
|---|---|
| `index.html`, `styles.css` | UI tactile, cibles ≥ 44 px, safe-area iOS, CSP stricte (`connect-src 'self'`) |
| `app.js` | État (sources, pages, annotations), rendu PDF.js, gestes, export pdf-lib |
| `geometry.js` | Conversion des coordonnées écran → PDF (rotation, CropBox, origine en bas à gauche), contrôle WinAnsi |
| `content-scan.js` | Lecture du flux de contenu d'une page : où chaque image est peinte (nom, matrice), pour l'éditer sans réécrire le contenu |
| `i18n.js`, `locales/*.json` | Traductions, repli sur l'anglais, `lang`, titre, manifest remplacé à chaud |
| `service-worker.js` | Précache de tous les fichiers, cache-first, version `CACHE_VERSION` + révision de contenu |
| `vendor/` | PDF.js (build *legacy*) et @cantoo/pdf-lib, recopiés depuis `node_modules` |

Les annotations (texte, date, signature, images modifiées) et les valeurs de formulaire restent des objets éditables. Elles ne sont écrites dans le PDF qu'à l'enregistrement, dans une copie neuve.
Un PDF protégé est déchiffré une fois, en mémoire ; PDF.js est ensuite rouvert sur cette copie, afin que le mot de passe ne soit conservé nulle part.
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
pnpm test               # tests unitaires + Playwright (iPhone, Android, iPad émulés, bureau)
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
