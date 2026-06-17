# Flight Radar Auto Netlify

Version automatique du radar.

Tu ouvres le site, il lance un scan tout seul et affiche les destinations/prix trouves.

## Ce que ca fait

- scanne automatiquement plusieurs aeroports de depart ;
- trouve des destinations via Amadeus Flight Inspiration Search ;
- verifie automatiquement les meilleurs prix avec Amadeus Flight Offers Search ;
- affiche les prix par ordre du moins cher ;
- garde les resultats dans ton navigateur ;
- fonctionne sur GitHub + Netlify sans Node.js sur ton ordinateur.

## Important

Amadeus ne permet pas de verifier en temps reel toutes les destinations du monde a chaque ouverture sans limite. Cette version fait donc le bon compromis :

1. elle sort automatiquement beaucoup de destinations depuis tes aeroports ;
2. elle verifie en temps reel les meilleurs resultats ;
3. elle laisse les autres en prix cache Amadeus.

Tu peux augmenter "Prix temps reel a verifier" dans les reglages, mais plus tu montes, plus tu consommes tes quotas API.

## Installation GitHub + Netlify

1. Cree une cle sur https://developers.amadeus.com
2. Cree un depot GitHub.
3. Envoie tout ce dossier dans le depot.
4. Sur Netlify, importe le depot GitHub.
5. Build command : vide
6. Publish directory : `public`
7. Dans Netlify > Environment variables, ajoute :

```text
AMADEUS_CLIENT_ID
AMADEUS_CLIENT_SECRET
AMADEUS_ENV
```

Mets `AMADEUS_ENV` a :

```text
test
```

8. Relance le deploy Netlify.

## Reglages par defaut

Le radar scanne :

```text
GVA,ZRH,BSL,LYS,CDG,ORY
```

Tu peux changer cette liste directement dans le site.
