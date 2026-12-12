/* 力导向笔记关系图。布局只在视图内计算，标签关联根据笔记自动生成。 */
(function (global) {
  'use strict';

  function titleFor(note) {
    var firstLine = (note.text || '').trim().split('\n')[0].replace(/^#{1,6}\s+/, '');
    if (firstLine) return firstLine;
    return (note.imageIds || []).length ? '图片笔记' : '空白笔记';
  }

  function build(notes, boards, tagRelations) {
    var byId = new Map();
    notes.forEach(function (note) {
      var title = titleFor(note);
      byId.set(note.id, {
        id: note.id, title: title, kind: note.kind,
        search: (title + '\n' + note.text).toLowerCase(),
        neighbors: new Set()
      });
    });
    var edges = [];
    function connect(from, to, type) {
      var a = byId.get(from), b = byId.get(to);
      if (!a || !b || a === b || a.neighbors.has(b.id)) return;
      a.neighbors.add(b.id);
      b.neighbors.add(a.id);
      edges.push({ a: a, b: b, type: type });
    }
    notes.forEach(function (note) {
      (Array.isArray(note.relatedNoteIds) ? note.relatedNoteIds : []).forEach(function (id) {
        connect(note.id, id);
      });
      (note.tags || []).forEach(function (tag) {
        var id = 'tag:' + tag;
        if (!byId.has(id)) {
          byId.set(id, { id: id, title: '#' + tag, kind: 'tag',
            search: tag.toLowerCase(), neighbors: new Set(), children: [], tagLinks: 0 });
        }
        connect(note.id, id);
      });
      if (!note.canvas) return;
      (note.canvas.nodes || []).forEach(function (node) {
        if (node.type === 'note') connect(note.id, node.noteId);
      });
    });
    boards.forEach(function (board) {
      var cards = new Map();
      (board.nodes || []).forEach(function (node) {
        if (node.type === 'note') cards.set(node.id, node.noteId);
      });
      (board.edges || []).forEach(function (edge) { connect(cards.get(edge.from), cards.get(edge.to)); });
    });
    (tagRelations || []).forEach(function (link) {
      var a = byId.get('tag:' + link.a), b = byId.get('tag:' + link.b);
      if (!a || !b) return;
      a.tagLinks++;
      b.tagLinks++;
      if (link.kind === 'peer') { connect(a.id, b.id, 'tag-link'); return; }
      var parent = link.kind === 'a-main' ? a : b;
      var child = parent === a ? b : a;
      parent.children.push(child.id);
      connect(parent.id, child.id, 'hierarchy');
    });
    return { byId: byId, edges: edges };
  }

  function singleNoteTag(node) {
    return node.neighbors.size - node.tagLinks === 1;
  }

  // Canvas 不会像 DOM 一样自动更新主题色，只在初始化和换肤时读取。
  function graphColors() {
    var style = global.getComputedStyle(document.documentElement);
    function color(name) { return style.getPropertyValue('--' + name).trim(); }
    return {
      note: color('green'), accent: color('green-2'), halo: color('green-soft'),
      text: color('text'), muted: color('text-3'), edge: color('line-2'),
      background: color('bg-2'), diary: color('graph-diary')
    };
  }

  function NoteGraph(canvas, onSelect, onOpen) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.colors = graphColors();
    this.nodes = [];
    this.edges = [];
    this.positions = new Map();
    this.view = { x: 0, y: 0, scale: 1 };
    this.pointers = new Map();
    this.onSelect = onSelect;
    this.onOpen = onOpen;
    this.frame = 0;
    this.energy = 0;
    this.width = this.height = 0;
    this.resize = new ResizeObserver(this.measure.bind(this));
    this.resize.observe(canvas);
    this.bind();
  }

  NoteGraph.prototype.setData = function (graph, options) {
    var oldPositions = options.resetLayout ? new Map() : this.positions;
    var local = null;
    var root = graph.byId.get(options.focus);
    if (root) {
      local = new Set([root.id]);
      var frontier = [root.id];
      for (var step = 0; step < options.depth && frontier.length; step++) {
        var next = [];
        frontier.forEach(function (id) {
          graph.byId.get(id).neighbors.forEach(function (neighbor) {
            if (local.has(neighbor)) return;
            local.add(neighbor);
            next.push(neighbor);
          });
        });
        frontier = next;
      }
    }
    var query = options.query.trim().replace(/^#/, '').toLowerCase();
    var tagScope = null;
    if (options.tag && graph.byId.has(options.tag)) {
      tagScope = new Set();
      var pending = [options.tag];
      while (pending.length) {
        var id = pending.pop();
        if (tagScope.has(id)) continue;
        tagScope.add(id);
        graph.byId.get(id).children.forEach(function (child) { pending.push(child); });
      }
    }
    var notes = Array.from(graph.byId.values()).filter(function (node) {
      if (node.kind === 'tag' || local && !local.has(node.id)) return false;
      var tags = Array.from(node.neighbors).map(function (id) { return graph.byId.get(id); })
        .filter(function (neighbor) { return neighbor.kind === 'tag'; });
      if (tagScope) {
        tags = tags.filter(function (tag) { return tagScope.has(tag.id); });
        if (!tags.length) return false;
      }
      // 同时属于其他标签组的笔记仍可留在对应的可见组中。
      if (options.hideIsolated && tags.length && tags.every(singleNoteTag)) return false;
      return node === root || !query || node.search.includes(query);
    });
    var noteIds = new Set(notes.map(function (node) { return node.id; }));
    var hubs = Array.from(graph.byId.values()).filter(function (node) {
      if (node.kind !== 'tag' || local && !local.has(node.id)) return false;
      if (tagScope && !tagScope.has(node.id) || options.hideIsolated && singleNoteTag(node)) return false;
      if (node === root) return true;
      return !query || node.search.includes(query) ||
        Array.from(node.neighbors).some(function (id) { return noteIds.has(id); });
    });
    var visible = hubs.concat(notes);
    var hubIds = new Set(hubs.map(function (node) { return node.id; }));
    // 标签先拉开间距，笔记从所属标签周围开始布局。
    visible.forEach(function (node, index) {
      var position = oldPositions.get(node.id);
      var angle = index * 2.399963;
      var distance = (node.kind === 'tag' ? 150 : 48) * Math.sqrt(index);
      var hubId = node.kind !== 'tag' && Array.from(node.neighbors).find(function (id) { return hubIds.has(id); });
      var hub = hubId && graph.byId.get(hubId);
      if (hub) distance = 64 + 7 * Math.sqrt(index);
      node.x = position ? position.x : (hub ? hub.x : 0) + Math.cos(angle) * distance;
      node.y = position ? position.y : (hub ? hub.y : 0) + Math.sin(angle) * distance;
      node.vx = node.vy = 0;
      node.radius = (node.kind === 'tag' ? 8 : 4) + Math.min(9, Math.sqrt(node.neighbors.size) * 1.75);
    });
    this.positions = new Map(visible.map(function (node) { return [node.id, node]; }));
    this.nodes = visible;
    this.edges = graph.edges.filter(function (edge) {
      return this.positions.has(edge.a.id) && this.positions.has(edge.b.id);
    }, this);
    this.hover = null;
    this.gesture = null;
    this.selected = this.positions.has(options.selected) ? options.selected : null;
    if (options.fit || !oldPositions.size) this.fit();
    this.energy = this.nodes.length > 1 ? 1 : 0;
    this.queue();
  };

  NoteGraph.prototype.active = function (active) {
    this.visible = active;
    if (active) this.measure();
    else {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.pointers.clear();
      this.gesture = null;
      this.hover = null;
    }
  };

  NoteGraph.prototype.measure = function () {
    if (!this.visible) return;
    var w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    var first = !this.width;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    if (first) this.fit();
    this.queue();
  };

  NoteGraph.prototype.fit = function () {
    var left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    this.nodes.forEach(function (n) {
      left = Math.min(left, n.x - n.radius);
      right = Math.max(right, n.x + n.radius);
      top = Math.min(top, n.y - n.radius);
      bottom = Math.max(bottom, n.y + n.radius);
    });
    var scale = this.nodes.length ? Math.min(1.45,
      (this.width - 86) / Math.max(1, right - left), (this.height - 94) / Math.max(1, bottom - top)) : 1;
    scale = Math.max(0.04, scale);
    this.view = {
      x: this.nodes.length ? -(left + right) * scale / 2 : 0,
      y: this.nodes.length ? -(top + bottom) * scale / 2 : 0,
      scale: scale
    };
    this.queue();
  };

  NoteGraph.prototype.queue = function () {
    if (this.frame || !this.visible || !this.width) return;
    this.frame = requestAnimationFrame(function () {
      this.frame = 0;
      if (this.energy > 0.018) this.tick();
      this.draw();
      if (this.energy > 0.018) this.queue();
    }.bind(this));
  };

  NoteGraph.prototype.tick = function () {
    var energy = this.energy, cells = new Map(), range = 126;
    var held = this.gesture && this.gesture.dragging && this.pointers.size === 1 ? this.gesture.node : null;
    for (var n of this.nodes) {
      var cx = Math.floor(n.x / range), cy = Math.floor(n.y / range);
      for (var iy = cy - 1; iy <= cy + 1; iy++) {
        for (var ix = cx - 1; ix <= cx + 1; ix++) {
          var bucket = cells.get(ix + ':' + iy);
          if (!bucket) continue;
          for (var other of bucket) {
            var dx = n.x - other.x, dy = n.y - other.y;
            var distance = Math.max(0.1, Math.hypot(dx, dy));
            if (distance >= range) continue;
            var strength = Math.min(6, 1550 / (distance * distance + 38)) * (1 - distance / range) * energy;
            var fx = (dx || (dy ? 0 : 0.1)) / distance * strength, fy = dy / distance * strength;
            n.vx += fx;
            n.vy += fy;
            other.vx -= fx;
            other.vy -= fy;
          }
        }
      }
      var key = cx + ':' + cy;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(n);
    }
    this.edges.forEach(function (edge) {
      var a = edge.a, b = edge.b;
      var dx = b.x - a.x, dy = b.y - a.y;
      var distance = Math.max(0.1, Math.hypot(dx, dy));
      var f = (distance - 75) * energy * 0.045 / distance;
      a.vx += dx * f; a.vy += dy * f;
      b.vx -= dx * f; b.vy -= dy * f;
    });
    var centering = energy * 0.0009 / Math.max(1, Math.sqrt(this.nodes.length / 28));
    this.nodes.forEach(function (node) {
      if (node === held) { node.vx = node.vy = 0; return; }
      node.vx = (node.vx - node.x * centering) * 0.80;
      node.vy = (node.vy - node.y * centering) * 0.80;
      node.x += Math.max(-16, Math.min(16, node.vx));
      node.y += Math.max(-16, Math.min(16, node.vy));
    });
    this.energy *= held ? 0.994 : 0.966;
  };

  NoteGraph.prototype.draw = function () {
    var ctx = this.ctx, view = this.view, colors = this.colors;
    var focus = this.hover || this.positions.get(this.selected);
    var ox = this.width / 2 + view.x, oy = this.height / 2 + view.y;
    var scale = view.scale;
    function x(n) { return ox + n.x * scale; }
    function y(n) { return oy + n.y * scale; }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    this.canvas.style.backgroundPosition = (ox % 24) + 'px ' + (oy % 24) + 'px';
    ctx.beginPath();
    this.edges.forEach(function (edge) {
      if (edge.type) return;
      ctx.moveTo(x(edge.a), y(edge.a));
      ctx.lineTo(x(edge.b), y(edge.b));
    });
    ctx.lineWidth = 1;
    ctx.strokeStyle = focus ? colors.edge : colors.muted;
    ctx.globalAlpha = focus ? 1 : 0.7;
    ctx.stroke();
    ctx.globalAlpha = 1;
    this.edges.forEach(function (edge) {
      if (!edge.type) return;
      var x1 = x(edge.a), y1 = y(edge.a), x2 = x(edge.b), y2 = y(edge.b);
      var len = Math.hypot(x2 - x1, y2 - y1);
      if (len < 1) return;
      var dx = (x2 - x1) / len, dy = (y2 - y1) / len;
      var radius = Math.min(26, Math.max(5, edge.b.radius * scale));
      var arrow = edge.type === 'hierarchy' && len > radius + 10;
      var tipX = arrow ? x2 - dx * (radius + 2) : x2;
      var tipY = arrow ? y2 - dy * (radius + 2) : y2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(tipX, tipY);
      if (arrow) {
        ctx.moveTo(tipX - dx * 7 - dy * 4, tipY - dy * 7 + dx * 4);
        ctx.lineTo(tipX, tipY);
        ctx.lineTo(tipX - dx * 7 + dy * 4, tipY - dy * 7 - dx * 4);
      }
      ctx.setLineDash(edge.type === 'tag-link' ? [4, 3] : []);
      ctx.strokeStyle = focus && edge.a !== focus && edge.b !== focus ? colors.muted : colors.accent;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.setLineDash([]);
    });
    if (focus) {
      ctx.beginPath();
      this.edges.forEach(function (edge) {
        if (edge.type || edge.a !== focus && edge.b !== focus) return;
        ctx.moveTo(x(edge.a), y(edge.a));
        ctx.lineTo(x(edge.b), y(edge.b));
      });
      ctx.lineWidth = 1.65;
      ctx.strokeStyle = colors.accent;
      ctx.stroke();
    }
    var width = this.width, height = this.height, tagLabels = [];
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    function paint(node) {
      var px = x(node), py = y(node);
      if (px < -24 || py < -24 || px > width + 24 || py > height + 24) return;
      var tag = node.kind === 'tag';
      var r = Math.min(26, Math.max(tag ? 5 : 2.4, node.radius * scale));
      var nearby = focus && focus.neighbors.has(node.id);
      if (node === focus) {
        ctx.beginPath();
        ctx.arc(px, py, r + 5, 0, Math.PI * 2);
        ctx.fillStyle = colors.halo;
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = tag || node === focus ? colors.accent : focus && !nearby ? colors.edge :
        node.kind === 'diary' ? colors.diary : node.neighbors.size ? colors.note : colors.muted;
      ctx.fill();
      if (tag) {
        tagLabels.push({ label: node.title, x: px, y: py + r + 7 });
      } else if (node === focus || nearby || !focus && scale >= 1.15) {
        var label = Array.from(node.title);
        var text = label.length > 17 ? label.slice(0, 17).join('') + '…' : node.title;
        ctx.lineWidth = 3;
        ctx.strokeStyle = colors.background;
        ctx.strokeText(text, px, py + r + 6);
        ctx.fillStyle = colors.text;
        ctx.fillText(text, px, py + r + 6);
      }
    }
    this.nodes.forEach(function (node) { if (node !== focus) paint(node); });
    if (focus) paint(focus);
    ctx.font = '600 12px system-ui, sans-serif';
    var placed = [];
    tagLabels.sort(function (a, b) { return a.y - b.y; }).forEach(function (tag) {
      var textWidth = Math.min(160, Math.max(20, width - 20), ctx.measureText(tag.label).width);
      var px = Math.max(textWidth / 2 + 8, Math.min(width - textWidth / 2 - 8, tag.x));
      var start = Math.max(3, Math.min(height - 22, tag.y));
      var py = start;
      for (var i = 0; i < 12; i++) {
        var candidate = start + (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * 18;
        if (candidate < 3 || candidate > height - 20) continue;
        py = candidate;
        if (!placed.some(function (p) { return Math.abs(px - p.x) < (textWidth + p.w) / 2 + 5 && Math.abs(py - p.y) < 17; })) break;
      }
      placed.push({ x: px, y: py, w: textWidth });
      ctx.lineWidth = 5;
      ctx.strokeStyle = colors.background;
      ctx.strokeText(tag.label, px, py, textWidth);
      ctx.fillStyle = colors.accent;
      ctx.fillText(tag.label, px, py, textWidth);
    });
  };

  NoteGraph.prototype.zoom = function (factor, p) {
    var v = this.view, next = Math.max(0.04, Math.min(6, v.scale * factor));
    var x = p.x - this.width / 2, y = p.y - this.height / 2;
    v.x = x + (v.x - x) * next / v.scale;
    v.y = y + (v.y - y) * next / v.scale;
    v.scale = next;
    this.queue();
  };

  NoteGraph.prototype.bind = function () {
    var self = this, canvas = this.canvas, fingers = this.pointers;
    global.addEventListener('ruibu-theme', function () {
      self.colors = graphColors();
      // 在设置页换肤时关系图可能处于隐藏状态。重绘一次，不触发力导向布局。
      if (self.width) self.draw();
    });
    function point(event) {
      var rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }
    function hit(p, tolerance) {
      var closest = null, distance = Infinity, v = self.view;
      self.nodes.forEach(function (n) {
        var d = Math.hypot(p.x - self.width / 2 - v.x - n.x * v.scale,
          p.y - self.height / 2 - v.y - n.y * v.scale);
        if (d <= Math.max(tolerance, Math.min(26, Math.max(n.kind === 'tag' ? 5 : 2.4, n.radius * v.scale)) + 3) && d < distance) {
          closest = n;
          distance = d;
        }
      });
      return closest;
    }
    function midpoint(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
    canvas.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || fingers.size >= 2) return;
      var p = point(e);
      fingers.set(e.pointerId, p);
      canvas.setPointerCapture(e.pointerId);
      if (fingers.size === 1) self.gesture = { start: p, node: hit(p, e.pointerType === 'touch' ? 17 : 9) };
      else self.gesture = null;
      self.hover = null;
    });
    canvas.addEventListener('pointermove', function (e) {
      var p = point(e), previous = fingers.get(e.pointerId);
      if (!previous) {
        if (!fingers.size && e.pointerType === 'mouse') {
          self.hover = hit(p, 9);
          canvas.style.cursor = self.hover ? 'pointer' : '';
          self.queue();
        }
        return;
      }
      var before = Array.from(fingers.values());
      fingers.set(e.pointerId, p);
      var dx = p.x - previous.x, dy = p.y - previous.y;
      if (fingers.size === 2) {
        var after = Array.from(fingers.values());
        var from = midpoint(before[0], before[1]), to = midpoint(after[0], after[1]);
        var distance = Math.hypot(before[0].x - before[1].x, before[0].y - before[1].y);
        if (distance > 0) self.zoom(Math.hypot(after[0].x - after[1].x, after[0].y - after[1].y) / distance, from);
        dx = to.x - from.x; dy = to.y - from.y;
      }
      var gesture = self.gesture;
      if (gesture && !gesture.dragging) {
        if (Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) < 5) return;
        gesture.dragging = true;
        dx = p.x - gesture.start.x; dy = p.y - gesture.start.y;
      }
      if (gesture && gesture.node) {
        gesture.node.x += dx / self.view.scale;
        gesture.node.y += dy / self.view.scale;
        self.energy = Math.max(self.energy, 0.4);
      } else {
        self.view.x += dx;
        self.view.y += dy;
      }
      self.queue();
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (type) {
      canvas.addEventListener(type, function (e) {
        if (!fingers.delete(e.pointerId) || fingers.size) return;
        var gesture = self.gesture;
        self.gesture = null;
        if (type !== 'pointerup' || !gesture || gesture.dragging) return;
        self.onSelect(gesture.node ? gesture.node.id : null);
      });
    });
    canvas.addEventListener('pointerleave', function () {
      self.hover = null;
      self.queue();
    });
    canvas.addEventListener('dblclick', function (e) {
      var node = hit(point(e), 9);
      if (node) self.onOpen(node.id);
    });
    canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      self.zoom(e.deltaY < 0 ? 1.17 : 1 / 1.17, point(e));
    }, { passive: false });
    canvas.addEventListener('keydown', function (e) {
      var center = { x: self.width / 2, y: self.height / 2 };
      switch (e.key) {
        case '+': case '=': self.zoom(1.2, center); break;
        case '-': self.zoom(1 / 1.2, center); break;
        case '0': self.fit(); break;
        case 'ArrowLeft': self.view.x += 42; break;
        case 'ArrowRight': self.view.x -= 42; break;
        case 'ArrowUp': self.view.y += 42; break;
        case 'ArrowDown': self.view.y -= 42; break;
        case 'Enter': if (self.selected) self.onOpen(self.selected); break;
        default: return;
      }
      e.preventDefault();
      self.queue();
    });
  };

  global.NoteGraph = NoteGraph;
  NoteGraph.build = build;
  NoteGraph.titleFor = titleFor;
})(window);
