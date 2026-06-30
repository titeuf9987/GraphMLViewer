/*
 * graphml.js — Parseur GraphML sans dépendance.
 *
 * Prend en charge :
 *   - Le format GraphML standard (nœuds, arêtes, <key>/<data>, valeurs par défaut).
 *   - Les graphes orientés / non orientés (edgedefault + attribut directed par arête).
 *   - Les sous-graphes imbriqués (aplatis : tous les nœuds/arêtes sont collectés).
 *   - Les extensions graphiques yEd / yFiles (géométrie, couleur, forme, libellés, flèches).
 *
 * Expose une fonction globale : GraphML.parse(texte) -> objet graphe.
 */
(function (global) {
  'use strict';

  /* --- Petits utilitaires DOM insensibles aux espaces de noms --- */

  function localName(el) {
    // localName ignore le préfixe d'espace de noms (ex. "y:Geometry" -> "Geometry").
    return el.localName || el.nodeName.replace(/^.*:/, '');
  }

  function childElements(el, name) {
    var out = [];
    for (var c = el.firstElementChild; c; c = c.nextElementSibling) {
      if (!name || localName(c) === name) out.push(c);
    }
    return out;
  }

  function firstChild(el, name) {
    for (var c = el.firstElementChild; c; c = c.nextElementSibling) {
      if (localName(c) === name) return c;
    }
    return null;
  }

  // Recherche en profondeur (largeur d'abord) du premier descendant portant ce localName.
  function deepFirst(el, name) {
    var stack = childElements(el);
    while (stack.length) {
      var cur = stack.shift();
      if (localName(cur) === name) return cur;
      var kids = childElements(cur);
      for (var i = 0; i < kids.length; i++) stack.push(kids[i]);
    }
    return null;
  }

  function num(v) {
    var n = parseFloat(v);
    return isNaN(n) ? null : n;
  }

  /* --- Conversion d'une valeur <data> selon le type déclaré dans la <key> --- */

  function castValue(text, type) {
    if (text == null) return null;
    var t = text.trim();
    switch (type) {
      case 'int':
      case 'integer':
      case 'long':
        return parseInt(t, 10);
      case 'float':
      case 'double':
        return parseFloat(t);
      case 'boolean':
        return /^(true|1|yes)$/i.test(t);
      default:
        return t;
    }
  }

  /* --- Lecture des graphiques yEd/yFiles attachés à un <data> --- */

  function readNodeGraphics(dataEl, into) {
    // dataEl contient un élément y:ShapeNode / y:GenericNode / etc.
    var geom = deepFirst(dataEl, 'Geometry');
    if (geom) {
      into.x = num(geom.getAttribute('x'));
      into.y = num(geom.getAttribute('y'));
      var gw = num(geom.getAttribute('width'));
      var gh = num(geom.getAttribute('height'));
      if (gw != null) { into.width = gw; into.autoSize = false; } // taille imposée par le fichier
      if (gh != null) into.height = gh;
    }
    var fill = deepFirst(dataEl, 'Fill');
    if (fill && fill.getAttribute('color') && fill.getAttribute('transparent') !== 'true') {
      into.fill = fill.getAttribute('color');
    }
    var border = deepFirst(dataEl, 'BorderStyle');
    if (border && border.getAttribute('color')) {
      into.borderColor = border.getAttribute('color');
    }
    var shape = deepFirst(dataEl, 'Shape');
    if (shape && shape.getAttribute('type')) {
      into.shape = shape.getAttribute('type');
    }
    var nlabel = deepFirst(dataEl, 'NodeLabel');
    if (nlabel) {
      var txt = (nlabel.textContent || '').trim();
      if (txt) into.label = txt;
      if (nlabel.getAttribute('textColor')) into.textColor = nlabel.getAttribute('textColor');
    }
  }

  function readEdgeGraphics(dataEl, into) {
    var line = deepFirst(dataEl, 'LineStyle');
    if (line && line.getAttribute('color')) {
      into.color = line.getAttribute('color');
    }
    var arrows = deepFirst(dataEl, 'Arrows');
    if (arrows) {
      into.arrowSource = arrows.getAttribute('source') || 'none';
      into.arrowTarget = arrows.getAttribute('target') || 'none';
    }
    var elabel = deepFirst(dataEl, 'EdgeLabel');
    if (elabel) {
      var txt = (elabel.textContent || '').trim();
      if (txt) into.label = txt;
    }
  }

  /* --- Lecture des <data> d'un élément (nœud ou arête) --- */

  function readData(el, keys, graphics) {
    var attributes = {};
    var datas = childElements(el, 'data');
    for (var i = 0; i < datas.length; i++) {
      var d = datas[i];
      var keyId = d.getAttribute('key');
      var key = keys[keyId];

      // Donnée graphique yEd ?
      if (key && key.yfilesType) {
        if (key.yfilesType === 'nodegraphics') graphics.node = d;
        else if (key.yfilesType === 'edgegraphics') graphics.edge = d;
        continue;
      }
      // Certains fichiers contiennent directement des éléments y: sans yfiles.type.
      if (d.firstElementChild) {
        var ln = localName(d.firstElementChild);
        if (/Node$/.test(ln) || ln === 'GenericNode' || ln === 'ShapeNode') {
          graphics.node = d;
          continue;
        }
        if (/Edge$/.test(ln)) {
          graphics.edge = d;
          continue;
        }
      }

      var name = key ? key.name : keyId;
      attributes[name] = castValue(d.textContent, key ? key.type : 'string');
    }
    return attributes;
  }

  /* --- Choix d'un libellé d'affichage --- */

  var LABEL_KEYS = ['label', 'name', 'title', 'text', 'caption'];

  function pickLabel(graphicLabel, attributes, fallback) {
    if (graphicLabel) return graphicLabel;
    for (var i = 0; i < LABEL_KEYS.length; i++) {
      var k = LABEL_KEYS[i];
      for (var attr in attributes) {
        if (attributes.hasOwnProperty(attr) &&
            attr.toLowerCase() === k &&
            attributes[attr] != null &&
            String(attributes[attr]).trim() !== '') {
          return String(attributes[attr]);
        }
      }
    }
    return fallback;
  }

  /* --- Collecte récursive des nœuds et arêtes (sous-graphes inclus) --- */

  function collect(graphEl, keys, defaultDirected, nodes, edges, seenNodes) {
    var children = childElements(graphEl);
    for (var i = 0; i < children.length; i++) {
      var el = children[i];
      var ln = localName(el);

      if (ln === 'node') {
        var id = el.getAttribute('id');
        if (seenNodes[id]) continue;
        seenNodes[id] = true;

        var g = {};
        var attrs = readData(el, keys, g);
        var node = {
          id: id,
          attributes: attrs,
          x: null, y: null,
          width: 40, height: 40,
          autoSize: true,   // dimensionné d'après le libellé si le fichier ne fournit pas de taille
          fill: null, borderColor: null,
          shape: 'ellipse', textColor: null,
          label: null
        };
        if (g.node) readNodeGraphics(g.node, node);
        node.label = pickLabel(node.label, attrs, id);
        nodes.push(node);

        // Sous-graphe imbriqué dans ce nœud ?
        var sub = firstChild(el, 'graph');
        if (sub) collect(sub, keys, defaultDirected, nodes, edges, seenNodes);

      } else if (ln === 'edge') {
        var dir = el.getAttribute('directed');
        var ge = {};
        var eattrs = readData(el, keys, ge);
        var edge = {
          id: el.getAttribute('id') || (el.getAttribute('source') + '->' + el.getAttribute('target')),
          source: el.getAttribute('source'),
          target: el.getAttribute('target'),
          directed: dir != null ? /^(true|1)$/i.test(dir) : defaultDirected,
          attributes: eattrs,
          label: null,
          color: null,
          arrowSource: 'none',
          arrowTarget: null
        };
        if (ge.edge) readEdgeGraphics(ge.edge, edge);
        if (edge.arrowTarget == null) edge.arrowTarget = edge.directed ? 'standard' : 'none';
        edge.label = pickLabel(edge.label, eattrs, '');
        edges.push(edge);

      } else if (ln === 'graph') {
        // Sous-graphe direct.
        collect(el, keys, defaultDirected, nodes, edges, seenNodes);
      }
    }
  }

  /* --- Point d'entrée --- */

  function parse(text) {
    var dom = new DOMParser().parseFromString(text, 'application/xml');

    var perr = dom.getElementsByTagName('parsererror');
    if (perr.length) {
      throw new Error('XML invalide : ' + (perr[0].textContent || '').replace(/\s+/g, ' ').trim());
    }

    var root = dom.documentElement;
    if (!root || localName(root) !== 'graphml') {
      throw new Error("Ce fichier n'est pas du GraphML (élément racine <graphml> introuvable).");
    }

    // Lecture des définitions <key>.
    var keys = {};
    var keyEls = root.getElementsByTagName('*');
    for (var i = 0; i < keyEls.length; i++) {
      var k = keyEls[i];
      if (localName(k) !== 'key') continue;
      var def = firstChild(k, 'default');
      keys[k.getAttribute('id')] = {
        for: k.getAttribute('for') || 'all',
        name: k.getAttribute('attr.name') || k.getAttribute('id'),
        type: k.getAttribute('attr.type') || 'string',
        yfilesType: k.getAttribute('yfiles.type') || null,
        default: def ? def.textContent : null
      };
    }

    var graphEl = null;
    var graphs = root.getElementsByTagName('*');
    for (var j = 0; j < graphs.length; j++) {
      if (localName(graphs[j]) === 'graph') { graphEl = graphs[j]; break; }
    }
    if (!graphEl) {
      throw new Error('Aucun élément <graph> trouvé dans le fichier.');
    }

    var defaultDirected = (graphEl.getAttribute('edgedefault') || 'undirected') === 'directed';

    var nodes = [], edges = [], seen = {};
    collect(graphEl, keys, defaultDirected, nodes, edges, seen);

    // Application des valeurs par défaut déclarées dans les <key>.
    applyDefaults(nodes, keys, 'node');
    applyDefaults(edges, keys, 'edge');

    // Validation : ignorer les arêtes pointant vers des nœuds inexistants,
    // mais les signaler.
    var index = {};
    for (var n = 0; n < nodes.length; n++) index[nodes[n].id] = nodes[n];
    var validEdges = [], dangling = 0;
    for (var e = 0; e < edges.length; e++) {
      if (index[edges[e].source] && index[edges[e].target]) {
        validEdges.push(edges[e]);
      } else {
        dangling++;
      }
    }

    return {
      directed: defaultDirected,
      id: graphEl.getAttribute('id') || 'G',
      nodes: nodes,
      edges: validEdges,
      keys: keys,
      hasCoordinates: nodes.length > 0 && nodes.every(function (nd) { return nd.x != null && nd.y != null; }),
      warnings: dangling ? [dangling + ' arête(s) ignorée(s) (extrémité manquante).'] : []
    };
  }

  function applyDefaults(items, keys, scope) {
    var defaults = {};
    for (var id in keys) {
      if (!keys.hasOwnProperty(id)) continue;
      var k = keys[id];
      if (k.default != null && (k.for === scope || k.for === 'all')) {
        defaults[k.name] = castValue(k.default, k.type);
      }
    }
    for (var i = 0; i < items.length; i++) {
      for (var name in defaults) {
        if (defaults.hasOwnProperty(name) && !(name in items[i].attributes)) {
          items[i].attributes[name] = defaults[name];
        }
      }
    }
  }

  global.GraphML = { parse: parse };

})(typeof window !== 'undefined' ? window : this);
