# Visualiseur GraphML

Une page HTML autonome pour **charger et visualiser des fichiers [GraphML](http://graphml.graphdrawing.org/)** directement dans le navigateur. Aucune installation, aucun serveur, aucune dépendance externe : il suffit d'ouvrir `index.html`.

![Visualiseur GraphML](samples/flowchart.graphml)

## Fonctionnalités

- 📂 **Chargement de fichier** via le bouton « Ouvrir un fichier… » ou par **glisser-déposer**.
- 🧩 **Formats reconnus** :
  - GraphML standard (`<node>`, `<edge>`, `<key>`/`<data>`, valeurs par défaut, graphes orientés ou non) ;
  - fichiers exportés par **yEd / yFiles** (géométrie, couleurs, formes, libellés, flèches) ;
  - sous-graphes imbriqués (aplatis).
- 🎯 **Disposition automatique** par forces (*force-directed*) lorsque le fichier ne contient pas de coordonnées ; les coordonnées fournies (yEd) sont respectées telles quelles.
- 🏷️ **Libellés à l'intérieur des formes** : les nœuds se redimensionnent pour englober leur texte, dont la couleur s'adapte automatiquement au fond (contraste).
- 🛣️ **Routage des arêtes** : les liens contournent les formes au lieu de passer dessous (option activable/désactivable).
- 🎨 **Couleurs personnalisables** : une couleur unique pour toutes les flèches/arêtes, et la couleur du fond.
- 🖱️ **Navigation interactive** : zoom à la molette, déplacement de la vue, déplacement des nœuds.
- 🔍 **Recherche** d'un nœud par libellé ou identifiant.
- 📋 **Panneau de détails** : attributs des nœuds et des arêtes, métadonnées du graphe.
- 🌙 Interface sombre, responsive, **100 % hors-ligne**.

## Utilisation

### Le plus simple

Ouvrez directement le fichier `index.html` dans votre navigateur (double-clic).
Cliquez sur **« Exemple »** pour voir une démonstration, ou chargez votre propre fichier `.graphml`.

> Les exemples sont embarqués dans la page, donc le bouton « Exemple » fonctionne
> même en `file://`. Pour charger les fichiers du dossier `samples/` via le bouton
> « Ouvrir un fichier… », tout fonctionne aussi sans serveur.

### Avec un serveur local (optionnel)

Utile si vous préférez servir la page en HTTP :

```bash
# Python 3
python3 -m http.server 8000
# puis ouvrez http://localhost:8000
```

## Commandes

| Action | Geste |
| --- | --- |
| Zoomer / dézoomer | Molette de la souris |
| Déplacer la vue | Glisser le fond |
| Déplacer un nœud | Glisser le nœud |
| Voir les détails | Cliquer sur un nœud ou une arête |
| Ajuster la vue | Bouton **Ajuster** |
| Recalculer la disposition | Bouton **Réorganiser** |
| Afficher / masquer les libellés | Case **Étiquettes** |
| Contourner les formes avec les arêtes | Case **Contourner** |
| Changer la couleur des flèches | Sélecteur **Flèches** |
| Changer la couleur du fond | Sélecteur **Fond** |
| Rechercher un nœud | Champ de recherche (Entrée) |

## Fichiers d'exemple

Le dossier [`samples/`](samples/) contient deux fichiers de démonstration :

- [`flowchart.graphml`](samples/flowchart.graphml) — organigramme stylé avec yEd
  (couleurs, formes et positions issues du fichier) ;
- [`social-network.graphml`](samples/social-network.graphml) — petit graphe « brut »
  sans coordonnées, disposé automatiquement par le moteur de forces.

## Structure du projet

```
.
├── index.html          Page principale
├── css/
│   └── style.css       Habillage (thème sombre)
├── js/
│   ├── graphml.js      Parseur GraphML (standard + yEd)
│   ├── layout.js       Disposition par forces (Fruchterman-Reingold)
│   ├── renderer.js     Rendu SVG + interactions (zoom/pan/drag)
│   ├── samples.js      Exemples embarqués
│   └── app.js          Logique d'interface et chargement de fichier
├── samples/            Fichiers GraphML d'exemple
├── LICENSE
└── README.md
```

## Comment ça marche

1. **Chargement** — le fichier est lu côté navigateur avec l'API `FileReader`
   (aucune donnée n'est envoyée sur le réseau).
2. **Analyse** — `graphml.js` parse le XML avec `DOMParser`, en gérant les
   espaces de noms. Il extrait les nœuds, les arêtes, les attributs déclarés via
   `<key>` et, le cas échéant, les graphiques yEd (`<y:ShapeNode>`, `<y:Geometry>`,
   `<y:Fill>`, `<y:NodeLabel>`, `<y:Arrows>`…).
3. **Disposition** — si le fichier fournit des coordonnées, elles sont utilisées
   telles quelles. Sinon, `layout.js` exécute une simulation de forces animée
   jusqu'à stabilisation.
4. **Rendu** — `renderer.js` construit le DOM SVG une seule fois puis met à jour
   les positions, et gère le zoom, le déplacement et la sélection. Les libellés
   sont centrés dans les formes (nœuds auto-dimensionnés), et les arêtes sont
   tracées en courbes de Bézier quadratiques quand elles doivent contourner une
   forme (le contournement est recalculé aux états stables, pas pendant
   l'animation, pour rester fluide).

## Compatibilité

Fonctionne sur tout navigateur moderne (Chrome, Firefox, Edge, Safari).
Aucune connexion Internet n'est requise après le téléchargement du dépôt.

## Limites connues

- Les très grands graphes (plusieurs milliers de nœuds) peuvent ralentir : la
  disposition par forces est en O(n²) et le rendu utilise SVG.
- Les sous-graphes imbriqués sont aplatis (la hiérarchie n'est pas affichée
  comme des conteneurs).
- Seules les formes yEd courantes (rectangle, ellipse, losange) sont rendues ;
  les autres retombent sur une ellipse.
- Le routage des arêtes contourne les **formes des nœuds** (heuristique à une
  courbe) ; il ne cherche pas à éviter les croisements entre arêtes.
- La couleur des arêtes choisie dans la barre d'outils s'applique à **toutes**
  les arêtes et remplace les couleurs éventuellement définies dans le fichier.

## Licence

[MIT](LICENSE).
