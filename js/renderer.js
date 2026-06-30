/*
 * renderer.js — Rendu SVG du graphe.
 *
 * Responsabilités :
 *   - Construire le DOM SVG (arêtes, nœuds, libellés) une seule fois.
 *   - Mettre à jour les positions (update()), avec routage facultatif des
 *     arêtes pour contourner les formes.
 *   - Placer les libellés au centre des formes (avec auto-dimensionnement
 *     des nœuds et couleur de texte contrastée).
 *   - Gérer le zoom, le déplacement de la vue, le déplacement de nœud et la
 *     sélection.
 *   - Permettre de choisir une couleur unique pour toutes les arêtes.
 *
 * Expose la classe globale GraphRenderer.
 */
(function (global) {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  function el(name, attrs) {
    var node = document.createElementNS(SVG_NS, name);
    if (attrs) {
      for (var k in attrs) {
        if (attrs.hasOwnProperty(k)) node.setAttribute(k, attrs[k]);
      }
    }
    return node;
  }

  // Convertit une couleur yEd (#RRGGBB ou #AARRGGBB) vers une couleur CSS.
  function color(c, fallback) {
    if (!c) return fallback;
    if (/^#?[0-9a-f]{8}$/i.test(c)) {
      var h = c.replace('#', '');
      var a = parseInt(h.slice(0, 2), 16) / 255;
      return 'rgba(' + parseInt(h.slice(2, 4), 16) + ',' +
        parseInt(h.slice(4, 6), 16) + ',' +
        parseInt(h.slice(6, 8), 16) + ',' + a.toFixed(3) + ')';
    }
    return c[0] === '#' || /^[a-z]/i.test(c) ? c : '#' + c;
  }

  // Extrait un triplet [r,g,b] d'une couleur hex (#rgb/#rrggbb/#aarrggbb).
  function toRgb(c) {
    if (!c) return null;
    var h = c.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length === 8) h = h.slice(2); // ignore le canal alpha
    if (h.length !== 6 || !/^[0-9a-f]{6}$/i.test(h)) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  // Choisit noir ou blanc selon la luminance du fond, pour rester lisible.
  function contrastColor(fillRaw, fallback) {
    var rgb = toRgb(fillRaw);
    if (!rgb) return fallback; // couleur inconnue : on garde la valeur par défaut
    var lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
    return lum > 150 ? '#1a1a1a' : '#ffffff';
  }

  function quad(t, sx, sy, cx, cy, ex, ey) {
    var m = 1 - t;
    return [m * m * sx + 2 * m * t * cx + t * t * ex,
            m * m * sy + 2 * m * t * cy + t * t * ey];
  }

  function GraphRenderer(svg, callbacks) {
    this.svg = svg;
    this.callbacks = callbacks || {};
    this.transform = { x: 0, y: 0, scale: 1 };
    this.graph = null;
    this.showLabels = true;
    this.routeEnabled = true;     // contournement des formes par les arêtes
    this.edgeColorOverride = null; // couleur unique imposée à toutes les arêtes
    this.selected = null;
    this._nodeEls = {};
    this._edgeEls = [];
    this._setupLayers();
    this._setupInteraction();
  }

  GraphRenderer.prototype._setupLayers = function () {
    var svg = this.svg;
    svg.innerHTML = '';

    // Marqueurs de flèche (leur couleur suit la variable --edge).
    var defs = el('defs');
    defs.innerHTML =
      '<marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" ' +
      'markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
      '<path d="M0,0 L10,5 L0,10 z" fill="var(--edge)"></path></marker>' +
      '<marker id="arrow-start" viewBox="0 0 10 10" refX="1" refY="5" ' +
      'markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
      '<path d="M10,0 L0,5 L10,10 z" fill="var(--edge)"></path></marker>';
    svg.appendChild(defs);

    this.root = el('g', { class: 'viewport' });
    svg.appendChild(this.root);

    this.edgeLayer = el('g', { class: 'edges' });
    this.edgeLabelLayer = el('g', { class: 'edge-labels' });
    this.nodeLayer = el('g', { class: 'nodes' });
    this.root.appendChild(this.edgeLayer);
    this.root.appendChild(this.edgeLabelLayer);
    this.root.appendChild(this.nodeLayer);
  };

  GraphRenderer.prototype.setGraph = function (graph) {
    this.graph = graph;
    this.selected = null;
    this._nodeEls = {};
    this._edgeEls = [];
    this.edgeLayer.innerHTML = '';
    this.edgeLabelLayer.innerHTML = '';
    this.nodeLayer.innerHTML = '';

    var index = {};
    graph.nodes.forEach(function (n) { index[n.id] = n; });
    this._index = index;

    var self = this;

    // Arêtes (en <path> pour permettre des courbes de contournement).
    graph.edges.forEach(function (edge) {
      var path = el('path', { class: 'edge' });
      var c = self.edgeColorOverride || color(edge.color, null);
      if (c) path.style.stroke = c;
      if (edge.arrowTarget && edge.arrowTarget !== 'none') {
        path.setAttribute('marker-end', 'url(#arrow)');
      }
      if (edge.arrowSource && edge.arrowSource !== 'none') {
        path.setAttribute('marker-start', 'url(#arrow-start)');
      }
      path.addEventListener('click', function (ev) {
        ev.stopPropagation();
        self.select({ kind: 'edge', data: edge });
      });
      self.edgeLayer.appendChild(path);

      var label = null;
      if (edge.label) {
        label = el('text', { class: 'edge-label' });
        label.textContent = edge.label;
        self.edgeLabelLayer.appendChild(label);
      }
      self._edgeEls.push({ edge: edge, path: path, label: label });
    });

    // Nœuds : on crée d'abord le texte pour le mesurer, puis on dimensionne
    // la forme pour qu'elle englobe le libellé.
    graph.nodes.forEach(function (node) {
      var g = el('g', { class: 'node' });

      var text = el('text', { class: 'node-label' });
      text.textContent = node.label || '';
      g.appendChild(text);
      self.nodeLayer.appendChild(g); // dans le DOM => mesurable

      if (node.autoSize) self._autosize(node, text);

      var shape = self._makeShape(node);
      g.insertBefore(shape, text); // forme derrière le texte

      // Couleur du texte : explicite (yEd) sinon contraste automatique.
      text.style.fill = node.textColor
        ? color(node.textColor, '#fff')
        : contrastColor(node.fill, '#ffffff');

      self._attachNodeEvents(g, node);
      self._nodeEls[node.id] = { g: g, shape: shape, text: text };
    });

    this.update();
  };

  // Agrandit le nœud pour que le libellé tienne à l'intérieur.
  GraphRenderer.prototype._autosize = function (node, text) {
    var tw = 0;
    try { tw = text.getComputedTextLength(); } catch (e) { tw = (node.label || '').length * 7; }
    var shape = (node.shape || 'ellipse').toLowerCase();
    if (shape === 'rectangle' || shape === 'roundrectangle' || shape === 'rectangle3d') {
      node.width = Math.max(56, tw + 26);
      node.height = 38;
    } else if (shape === 'diamond') {
      node.width = Math.max(80, tw * 1.7 + 24);
      node.height = 56;
    } else { // ellipse / cercle
      node.width = Math.max(48, tw * 1.3 + 22);
      node.height = 42;
    }
  };

  GraphRenderer.prototype._makeShape = function (node) {
    var fill = color(node.fill, 'var(--node)');
    var stroke = color(node.borderColor, 'var(--node-border)');
    var s;
    var w = node.width || 40, h = node.height || 40;
    switch ((node.shape || 'ellipse').toLowerCase()) {
      case 'rectangle':
      case 'roundrectangle':
      case 'rectangle3d':
        s = el('rect', { x: -w / 2, y: -h / 2, width: w, height: h, rx: 4 });
        break;
      case 'diamond':
        s = el('polygon', { points: [0, -h / 2, w / 2, 0, 0, h / 2, -w / 2, 0].join(' ') });
        break;
      default: // ellipse / circle / par défaut
        s = el('ellipse', { rx: w / 2, ry: h / 2 });
    }
    s.setAttribute('class', 'node-shape');
    s.style.fill = fill;
    s.style.stroke = stroke;
    return s;
  };

  GraphRenderer.prototype._radius = function (node) {
    return (Math.max(node.width || 40, node.height || 40)) / 2;
  };

  /* --- Mise à jour des positions --- */

  // route === true active le contournement des formes (plus coûteux : on le
  // réserve aux états stables, pas à chaque image d'animation).
  GraphRenderer.prototype.update = function (route) {
    if (!this.graph) return;
    var self = this;
    var doRoute = route && this.routeEnabled;

    // Liste des obstacles (cercles englobant chaque nœud) calculée une fois.
    var obstacles = null;
    if (doRoute) {
      obstacles = [];
      this.graph.nodes.forEach(function (n) {
        if (n.x != null) obstacles.push({ id: n.id, x: n.x, y: n.y, r: self._radius(n) + 10 });
      });
    }

    this._edgeEls.forEach(function (item) {
      var p = self._edgePath(item.edge, obstacles);
      if (!p) return;
      item.path.setAttribute('d', p.d);
      if (item.label) {
        item.label.setAttribute('x', p.mx);
        item.label.setAttribute('y', p.my - 4);
      }
    });

    var els = this._nodeEls;
    this.graph.nodes.forEach(function (node) {
      var e = els[node.id];
      if (!e) return;
      // Coordonnées pas encore calculées (avant la disposition) : origine
      // provisoire pour éviter un transform invalide.
      var x = node.x == null ? 0 : node.x;
      var y = node.y == null ? 0 : node.y;
      e.g.setAttribute('transform', 'translate(' + x + ',' + y + ')');
    });

    this._applyTransform();
  };

  // Calcule le tracé d'une arête : segment droit, ou courbe contournant les
  // obstacles si nécessaire.
  GraphRenderer.prototype._edgePath = function (edge, obstacles) {
    var a = this._index[edge.source], b = this._index[edge.target];
    if (!a || !b || a.x == null || b.x == null) return null;

    if (a === b) return this._selfLoop(a); // boucle sur soi-même

    var ra = this._radius(a), rb = this._radius(b);
    var dx = b.x - a.x, dy = b.y - a.y;
    var dist = Math.sqrt(dx * dx + dy * dy) || 1;
    var ux = dx / dist, uy = dy / dist;
    var sx = a.x + ux * ra, sy = a.y + uy * ra;
    var ex = b.x - ux * rb, ey = b.y - uy * rb;

    if (obstacles) {
      var obs = obstacles.filter(function (o) { return o.id !== edge.source && o.id !== edge.target; });
      var ctrl = this._avoid(sx, sy, ex, ey, obs);
      if (ctrl) {
        // Repositionne les extrémités sur le bord, dans la direction de la courbe.
        var dsx = ctrl.x - a.x, dsy = ctrl.y - a.y, ds = Math.sqrt(dsx * dsx + dsy * dsy) || 1;
        var dex = ctrl.x - b.x, dey = ctrl.y - b.y, de = Math.sqrt(dex * dex + dey * dey) || 1;
        sx = a.x + (dsx / ds) * ra; sy = a.y + (dsy / ds) * ra;
        ex = b.x + (dex / de) * rb; ey = b.y + (dey / de) * rb;
        var mid = quad(0.5, sx, sy, ctrl.x, ctrl.y, ex, ey);
        return {
          d: 'M' + sx + ',' + sy + ' Q' + ctrl.x + ',' + ctrl.y + ' ' + ex + ',' + ey,
          mx: mid[0], my: mid[1]
        };
      }
    }
    return { d: 'M' + sx + ',' + sy + ' L' + ex + ',' + ey, mx: (sx + ex) / 2, my: (sy + ey) / 2 };
  };

  GraphRenderer.prototype._selfLoop = function (n) {
    var r = this._radius(n);
    var cx = n.x, cy = n.y - r;
    var d = 'M' + (cx - r * 0.45) + ',' + cy +
      ' C' + (cx - r * 1.7) + ',' + (cy - r * 1.9) +
      ' ' + (cx + r * 1.7) + ',' + (cy - r * 1.9) +
      ' ' + (cx + r * 0.45) + ',' + cy;
    return { d: d, mx: cx, my: cy - r * 1.4 };
  };

  // Cherche un point de contrôle (courbe quadratique) qui évite les obstacles.
  // Renvoie null si la ligne droite passe déjà librement.
  GraphRenderer.prototype._avoid = function (sx, sy, ex, ey, obs) {
    if (!obs.length) return null;
    var mx = (sx + ex) / 2, my = (sy + ey) / 2;
    // Un contrôle au milieu équivaut à une ligne droite : test du chemin direct.
    if (this._clears(sx, sy, mx, my, ex, ey, obs)) return null;

    var dx = ex - sx, dy = ey - sy, len = Math.sqrt(dx * dx + dy * dy) || 1;
    var px = -dy / len, py = dx / len; // direction perpendiculaire unitaire

    // Côté préférentiel : l'opposé du barycentre des obstacles.
    var side = 0;
    for (var i = 0; i < obs.length; i++) {
      side += (obs[i].x - mx) * px + (obs[i].y - my) * py;
    }
    var order = side > 0 ? [-1, 1] : [1, -1];

    var base = 18;
    for (var k = 1; k <= 16; k++) {
      for (var j = 0; j < 2; j++) {
        var off = order[j] * k * base;
        var cx = mx + px * off, cy = my + py * off;
        if (this._clears(sx, sy, cx, cy, ex, ey, obs)) return { x: cx, y: cy };
      }
    }
    // Échec : on renvoie le plus grand écart du côté préférentiel.
    return { x: mx + px * order[0] * 16 * base, y: my + py * order[0] * 16 * base };
  };

  // Vrai si la courbe (s -> c -> e) reste hors de tous les obstacles.
  GraphRenderer.prototype._clears = function (sx, sy, cx, cy, ex, ey, obs) {
    var N = 18;
    for (var t = 1; t < N; t++) {
      var p = quad(t / N, sx, sy, cx, cy, ex, ey);
      for (var i = 0; i < obs.length; i++) {
        var o = obs[i];
        var ddx = p[0] - o.x, ddy = p[1] - o.y;
        if (ddx * ddx + ddy * ddy < o.r * o.r) return false;
      }
    }
    return true;
  };

  GraphRenderer.prototype.setShowLabels = function (show) {
    this.showLabels = show;
    this.svg.classList.toggle('hide-labels', !show);
  };

  GraphRenderer.prototype.setRouting = function (enabled) {
    this.routeEnabled = enabled;
    this.update(true);
  };

  // Impose une couleur unique à toutes les arêtes et aux flèches.
  GraphRenderer.prototype.setEdgeColor = function (c) {
    this.edgeColorOverride = c;
    this.svg.style.setProperty('--edge', c); // met à jour les marqueurs de flèche
    this._edgeEls.forEach(function (item) { item.path.style.stroke = c; });
  };

  /* --- Sélection --- */

  GraphRenderer.prototype.select = function (sel) {
    if (this.selected && this.selected.el) {
      this.selected.el.classList.remove('selected');
    }
    this.selected = sel;
    if (sel) {
      if (sel.kind === 'node') {
        sel.el = this._nodeEls[sel.data.id].g;
      } else {
        var found = this._edgeEls.filter(function (i) { return i.edge === sel.data; })[0];
        sel.el = found ? found.path : null;
      }
      if (sel.el) sel.el.classList.add('selected');
    }
    if (this.callbacks.onSelect) this.callbacks.onSelect(sel);
  };

  /* --- Transformations (zoom / déplacement) --- */

  GraphRenderer.prototype._applyTransform = function () {
    var t = this.transform;
    this.root.setAttribute('transform',
      'translate(' + t.x + ',' + t.y + ') scale(' + t.scale + ')');
  };

  // Ajuste la vue pour que tout le graphe soit visible.
  GraphRenderer.prototype.fit = function (padding) {
    if (!this.graph || !this.graph.nodes.length) return;
    padding = padding == null ? 60 : padding;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    this.graph.nodes.forEach(function (n) {
      var w = (n.width || 40) / 2, h = (n.height || 40) / 2;
      minX = Math.min(minX, n.x - w); minY = Math.min(minY, n.y - h);
      maxX = Math.max(maxX, n.x + w); maxY = Math.max(maxY, n.y + h);
    });
    var rect = this.svg.getBoundingClientRect();
    var gw = (maxX - minX) || 1, gh = (maxY - minY) || 1;
    var scale = Math.min((rect.width - padding * 2) / gw, (rect.height - padding * 2) / gh);
    scale = Math.max(0.05, Math.min(scale, 2.5));
    this.transform.scale = scale;
    this.transform.x = rect.width / 2 - ((minX + maxX) / 2) * scale;
    this.transform.y = rect.height / 2 - ((minY + maxY) / 2) * scale;
    this._applyTransform();
  };

  GraphRenderer.prototype._setupInteraction = function () {
    var self = this;
    var svg = this.svg;

    // Zoom à la molette, centré sur le curseur.
    svg.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      var rect = svg.getBoundingClientRect();
      var mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
      var t = self.transform;
      var factor = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
      var newScale = Math.max(0.02, Math.min(8, t.scale * factor));
      t.x = mx - (mx - t.x) * (newScale / t.scale);
      t.y = my - (my - t.y) * (newScale / t.scale);
      t.scale = newScale;
      self._applyTransform();
    }, { passive: false });

    // Déplacement de la vue (glisser le fond).
    var panning = false, last = null;
    svg.addEventListener('pointerdown', function (ev) {
      if (ev.target.closest('.node')) return; // géré par le nœud
      panning = true;
      last = { x: ev.clientX, y: ev.clientY };
      svg.classList.add('panning');
      svg.setPointerCapture(ev.pointerId);
      self.select(null);
    });
    svg.addEventListener('pointermove', function (ev) {
      if (!panning) return;
      self.transform.x += ev.clientX - last.x;
      self.transform.y += ev.clientY - last.y;
      last = { x: ev.clientX, y: ev.clientY };
      self._applyTransform();
    });
    svg.addEventListener('pointerup', function (ev) {
      panning = false;
      svg.classList.remove('panning');
      if (svg.hasPointerCapture(ev.pointerId)) svg.releasePointerCapture(ev.pointerId);
    });
  };

  GraphRenderer.prototype._attachNodeEvents = function (g, node) {
    var self = this;
    var dragging = false, moved = false, start = null;

    g.addEventListener('pointerdown', function (ev) {
      ev.stopPropagation();
      dragging = true;
      moved = false;
      start = self._toGraphCoords(ev.clientX, ev.clientY);
      start.nodeX = node.x; start.nodeY = node.y;
      g.setPointerCapture(ev.pointerId);
      g.classList.add('dragging');
    });

    g.addEventListener('pointermove', function (ev) {
      if (!dragging) return;
      var p = self._toGraphCoords(ev.clientX, ev.clientY);
      node.x = start.nodeX + (p.x - start.x);
      node.y = start.nodeY + (p.y - start.y);
      node.fixed = true;   // épingle le nœud pour la simulation
      moved = true;
      self.update(false);  // tracé droit pendant le glissement (rapide)
    });

    g.addEventListener('pointerup', function (ev) {
      dragging = false;
      g.classList.remove('dragging');
      if (g.hasPointerCapture(ev.pointerId)) g.releasePointerCapture(ev.pointerId);
      if (!moved) {
        self.select({ kind: 'node', data: node });
      } else {
        self.update(true); // recalcule le contournement une fois lâché
      }
      if (self.callbacks.onDragEnd) self.callbacks.onDragEnd();
    });
  };

  GraphRenderer.prototype._toGraphCoords = function (clientX, clientY) {
    var rect = this.svg.getBoundingClientRect();
    var t = this.transform;
    return {
      x: (clientX - rect.left - t.x) / t.scale,
      y: (clientY - rect.top - t.y) / t.scale
    };
  };

  global.GraphRenderer = GraphRenderer;

})(typeof window !== 'undefined' ? window : this);
