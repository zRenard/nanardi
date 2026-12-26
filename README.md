# Nanardi

Nanardi est une galerie cinématographique présentant une collection de nanards.

## Visiter le site

🎬 [Accédez au site des Nanardi](https://zrenard.com/nanardi/)

## Développement

Pour exécuter le projet localement :

```bash
npm install
npm start
```

`npm start` génère au préalable les images WebP (`thumbs/` et `large/`) et la liste des images (`media-manifest.json`) à partir de `media/`. Après avoir ajouté des images pendant que le serveur tourne, relancer `npm run build:media`.

Les pull requests vers `main` sont vérifiées par la CI : validation et minification du HTML, du JavaScript et du CSS, sans déploiement.
