# Plan de salle – V3

Application de placement pour le chapiteau (906 places), utilisable sur téléphone et ordinateur, même sans réseau.

- Les noms et les plans restent dans le navigateur de chaque appareil. Aucun serveur, aucune base de données.
- « Envoyer » crée un lien ou un QR code contenant une copie du plan pour l'ouvrir sur un autre appareil.

## Règles de placement
1. Un groupe reste soudé, dans la catégorie vendue.
2. Les 1ers rangs de gradins ne servent que lorsque le reste de la catégorie est plein.
3. Les groupes partent de l'arrière de leur catégorie ; les clients individuels sont placés au plus près de la face.
4. « Réoptimiser » ne touche ni aux groupes arrivés, ni aux groupes verrouillés.

## Développement
`npm install`, `npm run dev`, `npm test`, `npm run build`

Le plan est décrit dans `src/venue.js`, le moteur de placement dans `src/placement.js`.
Chaque envoi sur `main` met le site à jour (Settings > Pages > Source : GitHub Actions).
