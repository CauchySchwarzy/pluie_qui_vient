# Pluie qui vient

Application web (une page) qui annonce la pluie à venir là où l'on se trouve :

- **2 prochaines heures**, par quart d'heure : modèle Météo-France AROME (via Open-Meteo) ;
- **prévision radar** de maintenant à +90 min : la page mesure le déplacement de la pluie sur la dernière demi-heure d'images radar (RainViewer) et le prolonge (`nowcast.js`) ;
- **fiabilité** : croisement radar / modèle, et accord de 3 modèles (Météo-France, DWD, ECMWF) heure par heure ;
- **24 prochaines heures** : probabilité et quantité de pluie, température, vent et rafales ;
- carte radar animée des 2 dernières heures.

Gratuit, sans compte ni clé : Open-Meteo, RainViewer, OpenStreetMap, Leaflet.

Utilisation : ouvrir https://cauchyschwarzy.github.io/pluie_qui_vient/ sur le téléphone, accepter la localisation, puis « Ajouter à l'écran d'accueil ».
