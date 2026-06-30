/*
 * layout.js — Disposition par forces (Fruchterman-Reingold simplifié).
 *
 * Utilisée pour les graphes qui ne contiennent pas de coordonnées (GraphML
 * « brut »). Les nœuds se repoussent mutuellement, les arêtes les rapprochent,
 * et une faible gravité maintient l'ensemble centré.
 *
 * Expose la classe globale ForceLayout.
 */
(function (global) {
  'use strict';

  function ForceLayout(graph, options) {
    options = options || {};
    this.nodes = graph.nodes;
    this.edges = graph.edges;

    // Surface virtuelle proportionnelle au nombre de nœuds.
    var area = Math.max(1, this.nodes.length) * 12000;
    this.width = options.width || Math.sqrt(area);
    this.height = options.height || Math.sqrt(area);

    // Distance idéale entre deux nœuds reliés.
    this.k = options.k || Math.sqrt(area / Math.max(1, this.nodes.length));
    this.gravity = options.gravity != null ? options.gravity : 0.02;
    this.temperature = (options.temperature || 0.1) * this.width;
    this.cooling = options.cooling || 0.97;
    // Seuil d'arrêt : la simulation se termine quand la température
    // (donc le déplacement maximal autorisé par image) devient négligeable.
    // Le refroidissement géométrique garantit la convergence en un nombre
    // d'itérations borné.
    this.stopTemp = this.width * 0.002;

    this._index = {};
    this._init();
  }

  ForceLayout.prototype._init = function () {
    var n = this.nodes.length;
    var radius = this.width * 0.4 + 1;
    for (var i = 0; i < n; i++) {
      var node = this.nodes[i];
      this._index[node.id] = node;
      // Position de départ : cercle + bruit, sauf si déjà placé (nœud épinglé).
      if (node.x == null || node.y == null) {
        var angle = (i / n) * Math.PI * 2;
        node.x = Math.cos(angle) * radius + (Math.random() - 0.5) * 10;
        node.y = Math.sin(angle) * radius + (Math.random() - 0.5) * 10;
      }
      node._dx = 0;
      node._dy = 0;
    }
  };

  // Une itération de simulation. Renvoie true tant que le système « bouge ».
  ForceLayout.prototype.tick = function () {
    var nodes = this.nodes, edges = this.edges;
    var k = this.k, n = nodes.length;
    var i, j, a, b, dx, dy, dist, force;

    for (i = 0; i < n; i++) { nodes[i]._dx = 0; nodes[i]._dy = 0; }

    // Répulsion entre toutes les paires de nœuds : O(n²).
    for (i = 0; i < n; i++) {
      a = nodes[i];
      for (j = i + 1; j < n; j++) {
        b = nodes[j];
        dx = a.x - b.x;
        dy = a.y - b.y;
        dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
        force = (k * k) / dist;
        var fx = (dx / dist) * force;
        var fy = (dy / dist) * force;
        a._dx += fx; a._dy += fy;
        b._dx -= fx; b._dy -= fy;
      }
    }

    // Attraction le long des arêtes.
    for (i = 0; i < edges.length; i++) {
      a = this._index[edges[i].source];
      b = this._index[edges[i].target];
      if (!a || !b) continue;
      dx = a.x - b.x;
      dy = a.y - b.y;
      dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
      force = (dist * dist) / k;
      var ax = (dx / dist) * force;
      var ay = (dy / dist) * force;
      a._dx -= ax; a._dy -= ay;
      b._dx += ax; b._dy += ay;
    }

    // Gravité vers le centre (0,0) pour éviter la dérive des composantes isolées.
    for (i = 0; i < n; i++) {
      a = nodes[i];
      a._dx -= a.x * this.gravity;
      a._dy -= a.y * this.gravity;
    }

    // Application des déplacements, bornés par la température courante.
    var t = this.temperature;
    for (i = 0; i < n; i++) {
      a = nodes[i];
      if (a.fixed) continue; // nœud épinglé par l'utilisateur
      var d = Math.sqrt(a._dx * a._dx + a._dy * a._dy) || 0.01;
      var step = Math.min(d, t);
      a.x += (a._dx / d) * step;
      a.y += (a._dy / d) * step;
    }

    this.temperature *= this.cooling;
    // Tant que la température dépasse le seuil, le système « bouge » encore.
    return this.temperature > this.stopTemp;
  };

  // Exécute la simulation jusqu'à stabilisation (utilisé pour un placement
  // immédiat, sans animation).
  ForceLayout.prototype.run = function (maxIterations) {
    var max = maxIterations || 400;
    for (var i = 0; i < max; i++) {
      if (!this.tick() && i > 30) break;
    }
    return this.nodes;
  };

  global.ForceLayout = ForceLayout;

})(typeof window !== 'undefined' ? window : this);
