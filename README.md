# Croquis

Un espace de dessin basé sur [Excalidraw](https://github.com/excalidraw/excalidraw) (licence MIT), avec des dossiers et une sauvegarde automatique dans ton propre dépôt GitHub privé. Gratuit, sans serveur, rien n'est stocké sur ton ordinateur.

**Ouvrir l'appli :** https://mathieu-bot.github.io/croquis/ (Chrome, Brave ou Edge recommandés)

## Ce que ça fait

- Le vrai éditeur Excalidraw.
- Un accueil avec un aperçu de chaque dessin, du plus récent au plus ancien, une recherche (touche `/`) et des dossiers colorés : créer, renommer, déplacer, supprimer.
- Un éditeur plein écran avec le nom du dessin et un point vert quand tout est enregistré.
- Un thème clair ou sombre, le même dans l'accueil et dans l'éditeur.
- Une sauvegarde automatique environ 2 secondes après chaque modification, sans Ctrl+S.
- Tes dessins sont des fichiers `.excalidraw` dans **ton** dépôt GitHub privé. Chaque sauvegarde est un commit, donc tu peux retrouver n'importe quelle ancienne version dans l'historique GitHub.
- Si un dessin a été modifié ailleurs entre-temps (un autre PC ou un autre onglet), rien n'est écrasé : ta version est enregistrée dans une copie « (conflit …) ».

## Mise en route (une seule fois)

1. **Crée un dépôt privé** pour tes dessins, par exemple `croquis-dessins`, avec un README pour qu'il ne soit pas vide.
2. **Crée un jeton d'accès** sur https://github.com/settings/personal-access-tokens/new :
   - *Repository access* → **Only select repositories** → ton dépôt de dessins
   - *Permissions* → *Repository permissions* → **Contents : Read and write**
   - Choisis une expiration (par exemple 1 an), puis **Generate token**.
3. **Ouvre l'appli** et entre ton pseudo GitHub, le nom du dépôt et le jeton.

Le jeton reste dans ce navigateur uniquement (`localStorage`). Il ne donne accès qu'au dépôt de dessins. Le bouton **Déconnexion** l'efface. Si tu changes de PC ou réinstalles ton système, tu n'as qu'à te reconnecter : tes dessins sont sur GitHub.

## Récupérer tous ses dessins

```sh
git clone https://github.com/<ton-pseudo>/croquis-dessins
```

Les fichiers `.excalidraw` s'ouvrent aussi sur excalidraw.com (*Menu → Ouvrir*).

## Développement

Pas de build, pas de dépendances : HTML et JS natif. Excalidraw et React sont chargés depuis esm.sh, avec des versions figées.

```sh
python3 -m http.server 8137   # puis http://127.0.0.1:8137
npm test                      # tests de lib.js (node --test)
```
