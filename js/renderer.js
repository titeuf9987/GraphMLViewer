/*
 * renderer.js — Rendu SVG du graphe.
 *
 * Responsabilités :
 *   - Construire le DOM SVG (arêtes, nœuds, libellés) une seule fois.
 *   - Mettre à jour les positions à chaque image (update()).
 *   - Gérer le zoom (molette), le déplacement de la vue (glisser le fond),
 *     le déplacement d'un nœud (glisser un nœud) et la sélection (clic).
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

  // Normalise une couleur yEd (#RRGGBB ou #AARRGGBB) -> couleur CSS.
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

  function GraphRenderer(svg, callbacks) {
    this.svg = svg;
    this.callbacks = callbacks || {};
    this.transform = { x: 0, y: 0, scale: 1 };
    this.graph = null;
    this.showLabels = true;
    this.selected = null;
    this._nodeEls = {};
    this._edgeEls = [];
    this._setupLayers();
    this._setupInteraction();
  }

  GraphRenderer.prototype._setupLayers = function () {
    var svg = this.svg;
    svg.innerHTML = '';

    // Définition des marqueurs de flèche.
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

    // Arêtes.
    graph.edges.forEach(function (edge) {
      var line = el('line', { class: 'edge' });
      var c = color(edge.color, null);
      if (c) line.style.stroke = c;
      if (edge.arrowTarget && edge.arrowTarget !== 'none') {
        line.setAttribute('marker-end', 'url(#arrow)');
      }
      if (edge.arrowSource && edge.arrowSource !== 'none') {
        line.setAttribute('marker-start', 'url(#arrow-start)');
      }
      line.addEventListener('click', function (ev) {
        ev.stopPropagation();
        self.select({ kind: 'edge', data: edge });
      });
      self.edgeLayer.appendChild(line);

      var label = null;
      if (edge.label) {
        label = el('text', { class: 'edge-label' });
        label.textContent = edge.label;
        self.edgeLabelLayer.appendChild(label);
      }
      self._edgeEls.push({ edge: edge, line: line, label: label });
    });

    // Nœuds.
    graph.nodes.forEach(function (node) {
      var g = el('g', { class: 'node' });
      var shape = self._makeShape(node);
      g.appendChild(shape);

      var text = el('text', { class: 'node-label' });
      text.textContent = node.label || '';
      if (node.textColor) text.style.fill = color(node.textColor, null);
      g.appendChild(text);

      self._attachNodeEvents(g, node);
      self.nodeLayer.appendChild(g);
      self._nodeEls[node.id] = { g: g, shape: shape, text: text };
    });

    this.update();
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

  /* --- Mise à jour des positions --- */

  GraphRenderer.prototype.update = function () {
    var idx = this._index;
    this._edgeEls.forEach(function (item) {
      var a = idx[item.edge.source], b = idx[item.edge.target];
      if (!a || !b || a.x == null || b.x == null) return;
      // Raccourcir l'arête au bord du nœud cible pour que la flèche reste visible.
      var dx = b.x - a.x, dy = b.y - a.y;
      var dist = Math.sqrt(dx * dx + dy * dy) || 1;
      var ra = (Math.max(a.width, a.height) || 40) / 2;
      var rb = (Math.max(b.width, b.height) || 40) / 2;
      var x1 = a.x + (dx / dist) * ra;
      var y1 = a.y + (dy / dist) * ra;
      var x2 = b.x - (dx / dist) * rb;
      var y2 = b.y - (dy / dist) * rb;
      item.line.setAttribute('x1', x1);
      item.line.setAttribute('y1', y1);
      item.line.setAttribute('x2', x2);
      item.line.setAttribute('y2', y2);
      if (item.label) {
        item.label.setAttribute('x', (x1 + x2) / 2);
        item.label.setAttribute('y', (y1 + y2) / 2 - 4);
      }
    });

    var els = this._nodeEls;
    this.graph.nodes.forEach(function (node) {
      var e = els[node.id];
      if (!e) return;
      // Coordonnées pas encore calculées (avant la disposition) : on place
      // provisoirement le nœud à l'origine pour éviter un transform invalide.
      var x = node.x == null ? 0 : node.x;
      var y = node.y == null ? 0 : node.y;
      e.g.setAttribute('transform', 'translate(' + x + ',' + y + ')');
      var h = node.height || 40;
      e.text.setAttribute('y', h / 2 + 14);
    });

    this._applyTransform();
  };

  GraphRenderer.prototype.setShowLabels = function (show) {
    this.showLabels = show;
    this.svg.classList.toggle('hide-labels', !show);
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
        sel.el = found ? found.line : null;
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
      // Garder le point sous le curseur immobile.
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
      node.fixed = true; // épingle le nœud pour la simulation
      moved = true;
      self.update();
    });

    g.addEventListener('pointerup', function (ev) {
      dragging = false;
      g.classList.remove('dragging');
      if (g.hasPointerCapture(ev.pointerId)) g.releasePointerCapture(ev.pointerId);
      if (!moved) self.select({ kind: 'node', data: node });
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
