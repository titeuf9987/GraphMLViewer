/*
 * app.js — Logique de l'interface : chargement de fichier, disposition,
 * animation, panneau de détails, recherche.
 */
(function () {
  'use strict';

  var svg = document.getElementById('canvas');
  var dropzone = document.getElementById('dropzone');
  var fileInput = document.getElementById('file-input');
  var statusEl = document.getElementById('status');
  var detailsEl = document.getElementById('details');
  var searchInput = document.getElementById('search');

  var renderer = new GraphRenderer(svg, {
    onSelect: showDetails,
    onDragEnd: function () { /* l'utilisateur a déplacé un nœud */ }
  });

  var layout = null;
  var animation = null;
  var currentGraph = null;

  /* --- Chargement --- */

  function loadText(text, name) {
    var graph;
    try {
      graph = GraphML.parse(text);
    } catch (err) {
      setStatus('Erreur : ' + err.message, true);
      return;
    }
    currentGraph = graph;
    dropzone.classList.add('hidden');
    renderer.setGraph(graph);

    var info = (name ? name + ' — ' : '') +
      graph.nodes.length + ' nœuds, ' + graph.edges.length + ' arêtes' +
      ' (' + (graph.directed ? 'orienté' : 'non orienté') + ')';
    if (graph.warnings.length) info += ' · ' + graph.warnings.join(' ');
    setStatus(info, false);

    if (graph.hasCoordinates) {
      // Coordonnées fournies (ex. yEd) : on les utilise directement.
      stopAnimation();
      renderer.update(true); // tracé + contournement des formes
      renderer.fit();
    } else {
      // Pas de coordonnées : disposition par forces animée.
      startLayout();
    }
    showGraphInfo();
  }

  function loadFile(file) {
    var reader = new FileReader();
    reader.onload = function () { loadText(reader.result, file.name); };
    reader.onerror = function () { setStatus('Impossible de lire le fichier.', true); };
    reader.readAsText(file);
  }

  /* --- Disposition animée --- */

  function startLayout() {
    stopAnimation();
    layout = new ForceLayout(currentGraph);
    var settling = true;
    function frame() {
      // Plusieurs itérations par image pour converger plus vite.
      for (var i = 0; i < 3; i++) {
        settling = layout.tick();
        if (!settling) break;
      }
      renderer.update();
      if (settling) {
        animation = requestAnimationFrame(frame);
      } else {
        animation = null;
        renderer.update(true); // une fois stabilisé : contournement des formes
        renderer.fit();
      }
    }
    // Première mise à l'échelle après quelques itérations.
    layout.run(20);
    renderer.update();
    renderer.fit();
    animation = requestAnimationFrame(frame);
  }

  function stopAnimation() {
    if (animation) cancelAnimationFrame(animation);
    animation = null;
  }

  /* --- Panneau de détails --- */

  function showDetails(sel) {
    if (!sel) { showGraphInfo(); return; }
    var d = sel.data;
    var rows = '';
    if (sel.kind === 'node') {
      rows += row('ID', d.id);
      rows += row('Libellé', d.label);
    } else {
      rows += row('Source', d.source);
      rows += row('Cible', d.target);
      rows += row('Type', d.directed ? 'orientée' : 'non orientée');
      if (d.label) rows += row('Libellé', d.label);
    }
    var attrs = d.attributes || {};
    var keys = Object.keys(attrs);
    if (keys.length) {
      rows += '<tr><th colspan="2" class="section">Attributs</th></tr>';
      keys.forEach(function (k) { rows += row(k, attrs[k]); });
    }
    detailsEl.innerHTML =
      '<h2>' + (sel.kind === 'node' ? 'Nœud' : 'Arête') + '</h2>' +
      '<table>' + rows + '</table>';
  }

  function showGraphInfo() {
    if (!currentGraph) {
      detailsEl.innerHTML = '<p class="muted">Chargez un fichier GraphML pour afficher ses informations.</p>';
      return;
    }
    var g = currentGraph;
    var keyRows = '';
    for (var id in g.keys) {
      if (!g.keys.hasOwnProperty(id)) continue;
      var k = g.keys[id];
      if (k.yfilesType) continue;
      keyRows += row(k.name, k.type + ' (' + k.for + ')');
    }
    detailsEl.innerHTML =
      '<h2>Graphe</h2>' +
      '<table>' +
        row('ID', g.id) +
        row('Nœuds', g.nodes.length) +
        row('Arêtes', g.edges.length) +
        row('Orientation', g.directed ? 'orienté' : 'non orienté') +
        row('Coordonnées', g.hasCoordinates ? 'fournies' : 'calculées') +
        (keyRows ? '<tr><th colspan="2" class="section">Attributs déclarés</th></tr>' + keyRows : '') +
      '</table>' +
      '<p class="muted">Cliquez sur un nœud ou une arête pour voir le détail.</p>';
  }

  function row(label, value) {
    return '<tr><th>' + escapeHtml(label) + '</th><td>' + escapeHtml(value) + '</td></tr>';
  }

  function escapeHtml(v) {
    if (v == null) return '';
    return String(v).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function setStatus(text, isError) {
    statusEl.textContent = text;
    statusEl.classList.toggle('error', !!isError);
  }

  /* --- Recherche --- */

  function doSearch() {
    if (!currentGraph) return;
    var q = searchInput.value.trim().toLowerCase();
    if (!q) { renderer.select(null); return; }
    var match = currentGraph.nodes.filter(function (n) {
      return (n.label && n.label.toLowerCase().indexOf(q) >= 0) ||
        (n.id && n.id.toLowerCase().indexOf(q) >= 0);
    })[0];
    if (match) {
      renderer.select({ kind: 'node', data: match });
      // Centrer la vue sur le nœud trouvé.
      var rect = svg.getBoundingClientRect();
      var t = renderer.transform;
      t.x = rect.width / 2 - match.x * t.scale;
      t.y = rect.height / 2 - match.y * t.scale;
      renderer._applyTransform();
    } else {
      setStatus('Aucun nœud ne correspond à « ' + q + ' ».', false);
    }
  }

  /* --- Branchements de l'interface --- */

  document.getElementById('btn-open').addEventListener('click', function () {
    fileInput.click();
  });
  fileInput.addEventListener('change', function () {
    if (fileInput.files[0]) loadFile(fileInput.files[0]);
    fileInput.value = '';
  });

  document.getElementById('btn-sample').addEventListener('click', function () {
    // Charge un exemple embarqué (fonctionne même via file://, sans serveur).
    loadText(SAMPLES.flowchart, 'exemple-organigramme.graphml');
  });

  document.getElementById('btn-fit').addEventListener('click', function () {
    renderer.fit();
  });
  document.getElementById('btn-relayout').addEventListener('click', function () {
    if (!currentGraph) return;
    currentGraph.nodes.forEach(function (n) { n.fixed = false; n.x = null; n.y = null; });
    startLayout();
  });

  var labelsToggle = document.getElementById('toggle-labels');
  labelsToggle.addEventListener('change', function () {
    renderer.setShowLabels(labelsToggle.checked);
  });

  var routingToggle = document.getElementById('toggle-routing');
  routingToggle.addEventListener('change', function () {
    renderer.setRouting(routingToggle.checked);
  });

  // Couleur unique pour toutes les arêtes et flèches.
  var colorEdges = document.getElementById('color-edges');
  colorEdges.addEventListener('input', function () {
    renderer.setEdgeColor(colorEdges.value);
  });

  // Couleur de fond de la zone de dessin.
  var colorBg = document.getElementById('color-bg');
  colorBg.addEventListener('input', function () {
    svg.parentElement.style.backgroundColor = colorBg.value;
  });

  searchInput.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') doSearch();
  });
  document.getElementById('btn-search').addEventListener('click', doSearch);

  /* --- Glisser-déposer --- */

  ['dragenter', 'dragover'].forEach(function (evt) {
    svg.parentElement.addEventListener(evt, function (ev) {
      ev.preventDefault();
      dropzone.classList.add('hover');
      dropzone.classList.remove('hidden');
    });
  });
  ['dragleave', 'drop'].forEach(function (evt) {
    svg.parentElement.addEventListener(evt, function (ev) {
      ev.preventDefault();
      dropzone.classList.remove('hover');
      if (evt === 'dragleave' && currentGraph) dropzone.classList.add('hidden');
    });
  });
  svg.parentElement.addEventListener('drop', function (ev) {
    var file = ev.dataTransfer.files[0];
    if (file) loadFile(file);
  });

  // Recadrage automatique quand la fenêtre est redimensionnée.
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { if (currentGraph) renderer.fit(); }, 150);
  });

  showGraphInfo();
})();
