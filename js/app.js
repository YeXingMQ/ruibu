/* =========================================================
 * app.js — 主逻辑 / 路由 / 视图渲染（flomo 风格 · 三端自适应）
 * ========================================================= */
(function () {
  'use strict';

  var App = {
    board: null,
    inlineBoard: null,
    ctx: null,              // { mode:'note'|'board', noteId, boardId }
    tab: 'notes',
    tag: null,
    keyword: '',
    noteId: null,
    composeImgs: [],
    imageRequest: null,
    suppressClick: false,
    activeBlock: null,      // 正在编辑的文字块
    composeDraft: null,
    viewer: null
  };
  window.App = App;
  App.studyLayer = function (close) { pushLayer('study', close); };
  App.back = goBack;
  App.pendingNoteImages = function (id) { return imageImportCommits.has('note:' + id); };
  App.reviewCanvas = function (note) {
    if (note.id !== App.noteId) openNote(note.id);
    setNoteCanvasCollapsed(note.id, false);
    renderInlineCanvas(note);
    $('note-canvas-inline').scrollIntoView({block:'start'});
  };
  App.openSource = function (id, file) {
    openNote(id);
    if (file) Study.openSource(Store.getNote(id), file);
  };

  var $ = function (id) { return document.getElementById(id); };
  var BUILD = '1.4.3';
  window.__BUILD = BUILD;
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

  function fmtDate(ts) {
    var d = new Date(ts);
    var now = new Date();
    var pad = function (n) { return ('0' + n).slice(-2); };
    var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    var ymd = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    if (d.toDateString() === now.toDateString()) return '今天 ' + hm;
    var y = new Date(now.getTime() - 86400000);
    if (d.toDateString() === y.toDateString()) return '昨天 ' + hm;
    return ymd + ' ' + hm;
  }

  /* ================= 导航 ================= */
  function switchTab(tab) {
    App.tab = tab;
    $('main').dataset.tab = tab;
    $('main').classList.remove('searching');
    if (tab !== 'ai') clearAISelection();
    ['notes', 'diary', 'todos', 'ai', 'boards', 'ledger', 'materials', 'memory', 'settings'].forEach(function (t) {
      $('view-' + t).classList.toggle('hidden', t !== tab);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.nav-item'), function (b) {
      b.classList.toggle('active', b.dataset.nav === tab);
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-nav-icon]'), function (b) {
      b.classList.toggle('active', b.dataset.navIcon === tab);
      if (b.dataset.navIcon === tab) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });

    updateTitle();
    // 手机底部输入条只在笔记页显示
    $('mobile-composer').classList.toggle('hidden', tab !== 'notes');
    renderRelationView(false);
    if (tab === 'diary') renderDiary();
    if (tab === 'ledger') Ledger.open();
    if (tab === 'materials') Study.library();
    if (tab === 'memory') Memory.show();
    var activeShortcut = $('topbar-nav').querySelector('.active');
    if (activeShortcut) activeShortcut.scrollIntoView({block:'nearest',inline:'nearest'});
    if (tab === 'todos') Todos.render();
    if (tab === 'ai') { renderAI(); updateAISend(); }
    if (window.__aiFillSettings && (tab === 'settings')) window.__aiFillSettings();
    closeSidebar();
  }

  function updateTitle() {
    var t = '全部笔记';
    if (App.tab === 'diary') t = '日记';
    else if (App.tab === 'todos') t = '待办';
    else if (App.tab === 'ledger') t = '收支';
    else if (App.tab === 'materials') t = '资料';
    else if (App.tab === 'memory') t = 'AI 记忆';
    else if (App.tab === 'ai') t = 'AI 问答';
    else if (App.tab === 'boards') t = '关系图';
    else if (App.tab === 'settings') t = '设置';
    else if (App.tag) t = '#' + App.tag;
    else if (App.keyword) t = '搜索：' + App.keyword;
    $('page-title').textContent = t;
  }

  function openSidebar() {
    $('sidebar').classList.add('open');
    $('btn-menu').setAttribute('aria-expanded', 'true');
    $('side-overlay').classList.remove('hidden');
  }
  function closeSidebar() {
    $('sidebar').classList.remove('open');
    $('btn-menu').setAttribute('aria-expanded', 'false');
    $('side-overlay').classList.add('hidden');
  }

  /* ================= 侧栏：统计 / 热力图 / 标签 ================= */
  function renderSidebar() {
    var notes = Store.state.notes;
    $('stat-notes').textContent = notes.length;

    var tags = Store.allTags();
    $('stat-tags').textContent = tags.length;
    $('tags-count').textContent = tags.length ? tags.length + ' 个' : '';

    // 使用天数
    var days = 0;
    if (notes.length) {
      var oldest = notes.reduce(function (min, n) { return Math.min(min, n.createdAt); }, Infinity);
      var d0 = new Date(oldest); d0.setHours(0, 0, 0, 0);
      var d1 = new Date(); d1.setHours(0, 0, 0, 0);
      days = Math.round((d1 - d0) / 86400000) + 1;
    }
    $('stat-days').textContent = days;

    renderHeatmap();
    renderSideTags(tags);
  }

  function renderHeatmap() {
    var counts = Object.create(null);
    Store.state.notes.forEach(function (n) {
      var d = new Date(n.createdAt); d.setHours(0, 0, 0, 0);
      counts[d.getTime()] = (counts[d.getTime()] || 0) + 1;
    });

    var today = new Date(); today.setHours(0, 0, 0, 0);
    // 从「两个月前的 1 号」开始，正好覆盖近三个月
    var start = new Date(today.getFullYear(), today.getMonth() - 2, 1);
    var total = Math.round((today - start) / 86400000) + 1;
    var cols = Math.ceil(total / 7);

    var wrap = $('heatmap');
    // 用宽高比撑开高度，否则 grid 里 1fr 的行高会塌陷成 0
    wrap.style.aspectRatio = cols + ' / 7';
    clear(wrap);

    var frag = document.createDocumentFragment();
    for (var i = 0; i < total; i++) {
      var d = new Date(start.getTime() + i * 86400000);
      var c = counts[d.getTime()] || 0;
      var cell = document.createElement('div');
      var lv = c === 0 ? 0 : (c === 1 ? 1 : (c === 2 ? 2 : (c <= 4 ? 3 : 4)));
      cell.className = 'hm-cell' + (lv ? ' l' + lv : '');
      cell.title = (d.getMonth() + 1) + '月' + d.getDate() + '日 · ' + c + ' 条';
      frag.appendChild(cell);
    }
    wrap.appendChild(frag);

    // 轴标签：起始月 / 次月 / 当月
    var axis = $('heatmap-axis');
    clear(axis);
    [0, 1, 2].forEach(function (k) {
      var m = new Date(start.getFullYear(), start.getMonth() + k, 1).getMonth() + 1;
      var s = document.createElement('span');
      s.textContent = m + '月';
      axis.appendChild(s);
    });
  }

  function renderSideTags(tags) {
    var list = $('side-tag-list');
    clear(list);

    if (!tags.length) {
      var none = document.createElement('div');
      none.style.cssText = 'font-size:12.5px;color:#a0a6ad;padding:6px 12px;';
      none.textContent = '还没有标签';
      list.appendChild(none);
      return;
    }

    tags.forEach(function (t) {
      var b = document.createElement('button');
      b.className = 'tag-item' + (App.tag === t.tag ? ' active' : '');
      b.innerHTML = '<svg class="ico"><use href="#i-hash"/></svg>' +
        '<span class="t-name">' + escapeHtml(t.tag) + '</span>' +
        '<span class="t-count">' + t.count + '</span>';
      b.addEventListener('click', function () {
        App.tag = t.tag;
        renderAll(); switchTab('notes');
      });
      list.appendChild(b);
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ================= 标签条（移动端/内容区顶部） ================= */
  function renderTags() {
    var bar = $('tag-bar');
    clear(bar);
    var tags = Store.allTags();
    if (!tags.length) { bar.style.display = 'none'; return; }
    bar.style.display = '';
    var all = document.createElement('button');
    all.className = 'tag-chip' + (App.tag ? '' : ' active');
    all.textContent = '全部';
    all.onclick = function () { App.tag = null; renderAll(); switchTab('notes'); };
    bar.appendChild(all);

    tags.forEach(function (t) {
      var b = document.createElement('button');
      b.className = 'tag-chip' + (App.tag === t.tag ? ' active' : '');
      b.textContent = '#' + t.tag;
      b.addEventListener('click', function () {
        App.tag = (App.tag === t.tag) ? null : t.tag;
        renderAll(); switchTab('notes');
      });
      bar.appendChild(b);
    });
  }

  /* ================= 笔记列表 ================= */
  function renderNotes() {
    var list = $('note-list');
    clear(list);
    var notes = Store.queryNotes({ tag: App.tag, keyword: App.keyword });

    if (!notes.length) {
      var empty = document.createElement('div');
      empty.className = 'empty-state';
      var isFiltered = !!(App.keyword || App.tag);
      empty.innerHTML = '<span class="empty-emblem"><svg class="ico"><use href="#i-note"/></svg></span>' +
        '<div class="t">' + (isFiltered ? '没有匹配的笔记' : '从第一条笔记开始') + '</div>' +
        '<div class="s">' + (isFiltered ? '试试其他关键词或标签' : '写下一段话，或把课件和照片放在一起。') + '</div>';
      if (!isFiltered) {
        var start = document.createElement('button');
        start.className = 'learn-primary';
        start.textContent = '新建笔记';
        start.onclick = function () { openCompose(null); };
        empty.appendChild(start);
      }
      list.appendChild(empty);
      return;
    }

    notes.forEach(function (n) { list.appendChild(noteCard(n)); });
  }

  /** 一条笔记的卡片：图文预览 + 右键/长按菜单 */
  function noteCard(n) {
    var card = document.createElement('div');
    card.className = 'note-card';
    card.dataset.id = n.id;

    var head = document.createElement('div');
    head.className = 'note-card-head';
    var time = document.createElement('span');
    time.className = 'note-time';
    time.textContent = fmtDate(n.createdAt);
    if (n.pinned) {
      var pin = document.createElement('span');
      pin.className = 'note-badge note-pin';
      pin.innerHTML = '<svg class="ico"><use href="#i-pin"/></svg>置顶';
      head.appendChild(pin);
    }
    head.appendChild(time);
    if (n.kind === 'diary') {
      var kd = document.createElement('span');
      kd.className = 'note-kind';
      kd.textContent = '日记';
      head.appendChild(kd);
    }
    if (n.canvas) {
      var badge = document.createElement('span');
      badge.className = 'note-badge';
      badge.innerHTML = '<svg class="ico"><use href="#i-grid"/></svg>画布';
      head.appendChild(badge);
    }
    var menu = document.createElement('button');
    var grip = document.createElement('button');
    grip.className = 'icon-btn note-grip';
    grip.title = '长按后拖动换位，也可用上下方向键';
    grip.setAttribute('aria-label', '拖动笔记换位');
    grip.innerHTML = '<svg class="ico" viewBox="0 0 24 24"><path stroke-width="3.5" stroke-linecap="round" d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01"/></svg>';
    grip.ontouchstart = function (e) { e.stopPropagation(); };
    grip.onclick = function (e) { e.stopPropagation(); UI.toast('按住手柄再拖到另一条笔记上换位'); };
    head.appendChild(grip);
    menu.className = 'icon-btn card-options';
    menu.setAttribute('aria-label', '笔记操作');
    menu.innerHTML = '<svg class="ico"><use href="#i-more"/></svg>';
    menu.ontouchstart = function (e) { e.stopPropagation(); };
    menu.onclick = function (e) {
      e.stopPropagation();
      var r = menu.getBoundingClientRect();
      openCtxMenu(r.right - 180, r.bottom + 4, noteMenuItems(n));
    };
    head.appendChild(menu);
    card.appendChild(head);

    // 文字：取第一个文字块
    var tb = (n.blocks || []).filter(function (b) { return b.type === 'text' && (b.text || '').trim(); })[0];
    if (tb) {
      var body = document.createElement('div');
      body.className = 'note-body';
      body.classList.toggle('has-heading', /^[^\n]{1,32}\n/.test(tb.text));
      body.innerHTML = cardText(tb, 420);
      card.appendChild(body);
    }

    var files = (n.blocks || []).filter(function(b){ return b.type === 'file'; });
    if (files.length) {
      var summary = document.createElement('div');
      summary.className = 'material-caption';
      summary.textContent = files[0].file.name + (files.length > 1 ? ' 等 ' + files.length + ' 个文件' : '');
      card.appendChild(summary);
    }
    // 图片：最多 6 张
    var imgs = (n.blocks || []).filter(function (b) { return b.type === 'image' && b.imageId && !b.fold; });
    if (imgs.length) {
      var thumbs = document.createElement('div');
      thumbs.className = 'note-thumbs';
      thumbs.dataset.n = imgs.length >= 4 ? '4' : String(imgs.length);
      imgs.slice(0, 6).forEach(function (b) {
        var im = document.createElement('img');
        im.src = Store.getThumbnail(b.imageId);
        im.dataset.turns = b.turns || 0;
        im.loading = 'lazy';
        im.draggable = false;
        im.addEventListener('click', function (e) {
          e.stopPropagation();
          if (card.__suppress) return;
          viewNoteImage(n, b.id, -1);
        });
        thumbs.appendChild(im);
      });
      card.appendChild(thumbs);
    }

    card.addEventListener('click', function () {
      if (card.__suppress || App.suppressClick) return;
      openNote(n.id);
    });
    attachCardMenu(card, n);
    return card;
  }

  function bindNoteOrder() {
    var list = $('note-list'), pane = $('view-notes'), drag;
    function swap(card, target) {
      if (!target || target === card) return;
      if (!Store.swapNotes(card.dataset.id, target.dataset.id)) {
        UI.toast('置顶笔记和普通笔记只能在各自区域内换位');
        return;
      }
      var slot = document.createComment('note');
      target.replaceWith(slot);
      card.replaceWith(target);
      slot.replaceWith(card);
      card.querySelector('.note-grip').focus({preventScroll:true});
      card.scrollIntoView({block:'nearest'});
    }
    list.addEventListener('keydown', function (e) {
      if (!e.target.closest('.note-grip') || !['ArrowUp','ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      var card = e.target.closest('.note-card');
      swap(card, e.key === 'ArrowUp' ? card.previousElementSibling : card.nextElementSibling);
    });
    list.addEventListener('pointerdown', function (e) {
      var grip = e.target.closest('.note-grip');
      if (e.pointerType === 'touch' || !grip || drag || e.button !== 0 || !e.isPrimary) return;
      list.setPointerCapture(e.pointerId);
      drag = {id:e.pointerId, card:grip.closest('.note-card'), start:e.clientY};
    });
    // 手指在手柄上滑动也能滚动列表。只有原地按住后才接管触摸。
    var hold;
    function cancelHold() {
      if (hold) clearTimeout(hold.timer);
      hold = null;
    }
    list.addEventListener('touchstart', function (e) {
      cancelHold();
      if (drag && drag.touch) finish({pointerId:drag.id});
      var grip = e.target.closest('.note-grip');
      if (!grip || drag || e.touches.length !== 1) return;
      var point = e.touches[0], card = grip.closest('.note-card');
      hold = {x:point.clientX, y:point.clientY, timer:setTimeout(function () {
        hold = null;
        if (!list.contains(card)) return;
        drag = {touch:true, id:point.identifier, card:card, start:point.clientY};
        card.classList.add('swap-ready');
        if (navigator.vibrate) navigator.vibrate(12);
      }, 450)};
    }, {capture:true, passive:true});
    pane.addEventListener('scroll', cancelHold, {passive:true});
    list.addEventListener('touchmove', function (e) {
      var point = e.touches[0];
      if (hold && Math.hypot(point.clientX - hold.x, point.clientY - hold.y) > 8) cancelHold();
      if (!drag || !drag.touch || point.identifier !== drag.id) return;
      if (!e.cancelable) { finish({pointerId:drag.id}); return; }
      e.preventDefault();
      move(point);
    }, {passive:false});
    function touchFinish(e) {
      cancelHold();
      if (!drag || !drag.touch) return;
      var point = e.changedTouches[0];
      if (e.cancelable) e.preventDefault();
      finish({pointerId:drag.id, type:e.type === 'touchend' ? 'pointerup' : 'cancel',
        clientX:point.clientX, clientY:point.clientY});
    }
    list.addEventListener('touchend', touchFinish, {passive:false});
    list.addEventListener('touchcancel', touchFinish);
    window.addEventListener('blur', function () {
      cancelHold();
      if (drag) finish({pointerId:drag.id});
    });
    function targetAt(x, y) {
      var hit = document.elementFromPoint(x, y);
      var card = hit && hit.closest('.note-card');
      return card && list.contains(card) && card !== drag.card ? card : null;
    }
    function track() {
      var r = pane.getBoundingClientRect();
      var step = drag.y < r.top + 44 ? -9 : drag.y > r.bottom - 58 ? 9 : 0;
      if (step) pane.scrollTop += step;
      var target = targetAt(drag.x, drag.y);
      if (drag.target !== target) {
        if (drag.target) drag.target.classList.remove('swap-target');
        drag.target = target;
        if (target) target.classList.add('swap-target');
      }
      drag.frame = requestAnimationFrame(track);
    }
    list.addEventListener('pointermove', function (e) {
      if (drag && !drag.touch && e.pointerId === drag.id) move(e);
    });
    function move(e) {
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!drag.frame && Math.abs(drag.y - drag.start) > 5) {
        drag.card.classList.add('swapping');
        track();
      }
    }
    function finish(e) {
      if (!drag || e.pointerId !== drag.id) return;
      cancelAnimationFrame(drag.frame);
      drag.card.classList.remove('swapping', 'swap-ready');
      if (drag.target) drag.target.classList.remove('swap-target');
      if (e.type === 'pointerup' && drag.frame && list.contains(drag.card)) {
        swap(drag.card, targetAt(e.clientX, e.clientY));
      }
      drag = null;
    }
    ['pointerup','pointercancel','lostpointercapture'].forEach(function (event) {
      list.addEventListener(event, function (e) { if (drag && !drag.touch) finish(e); });
    });
  }

  /** 卡片里的文字：限制长度，公式/粗体正常渲染 */
  function cardText(block, limit) {
    var items = [];
    for (var item of block.items) {
      if (item.t === 'img') { if (item.fold) items.push(item); continue; }
      if (limit && item.v.length > limit) {
        items.push({ ...item, v:item.v.slice(0, limit) + '…' });
        break;
      }
      items.push(item);
      if (limit && (limit -= item.v.length) === 0) break;
    }
    return RUIBU.rich(items, null, true);
  }

  /* ---------- 右键 / 长按 ---------- */
  function attachCardMenu(el, note) {
    el.addEventListener('contextmenu', function (e) {
      if (e.target.closest('.note-grip')) { e.preventDefault(); return; }
      if (e.target.closest('img') && e.ctrlKey) return;
      e.preventDefault();
      App.suppressClick = true;
      openCtxMenu(e.clientX, e.clientY, noteMenuItems(note));
      setTimeout(function () { App.suppressClick = false; }, 500);
    });

    var timer = null, sx = 0, sy = 0;
    el.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) return;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY;
      timer = setTimeout(function () {
        App.suppressClick = true;
        if (navigator.vibrate) try { navigator.vibrate(12); } catch (err) { }
        openCtxMenu(sx, sy, noteMenuItems(note));
      }, 520);
    }, { passive: true });
    el.addEventListener('touchmove', function (e) {
      if (Math.abs(e.touches[0].clientX - sx) > 10 || Math.abs(e.touches[0].clientY - sy) > 10) {
        clearTimeout(timer);
      }
    }, { passive: true });
    el.addEventListener('touchend', function () {
      clearTimeout(timer);
      setTimeout(function () { App.suppressClick = false; }, 450);
    });
    el.addEventListener('touchcancel', function () { clearTimeout(timer); });
  }

  function pinAction(note) {
    return { label: note.pinned ? '取消置顶' : '置顶笔记', icon: 'i-pin', onClick: function () {
      var pin = !note.pinned;
      Store.updateNote(note.id, { pinned: pin ? Date.now() : 0 });
      renderNotes();
      if (pin) $('view-notes').scrollTop = 0;
      UI.toast(pin ? '笔记已置顶' : '已取消置顶');
    }};
  }

  function noteMenuItems(note) {
    var items = [
      { label: '打开', icon: 'i-note', onClick: function () { openNote(note.id); } },
      pinAction(note),
      { label: '分享笔记', icon: 'i-share', onClick: function () {
        if (App.activeBlock) App.activeBlock.el.__finishEdit();
        NoteShare.open(note);
      }},
      { label: '查看局部关系图', icon: 'i-graph', onClick: function () { showLocalGraph(note.id); } },
      {
        label: '加图片', icon: 'i-image', onClick: function () {
          pickImages('album', { noteId: note.id });
        }
      },
      {
        label: note.kind === 'diary' ? '取消「日记」' : '设为日记', icon: 'i-calendar', onClick: function () {
          Store.updateNote(note.id, { kind: note.kind === 'diary' ? 'note' : 'diary' });
          renderAll();
          UI.toast(note.kind === 'diary' ? '已取消日记' : '已加入日记');
        }
      }
    ];
    items.push({ sep: true });
    items.push({
      label: '删除', icon: 'i-trash', danger: true, onClick: function () {
        UI.confirm('删除这条笔记？', '笔记及其画布都会被删除，无法恢复。', '删除').then(function (ok) {
          if (!ok) return;
          Store.deleteNote(note.id);
          if (App.noteId === note.id) closeNote(true);
          renderAll();
          UI.toast('已删除');
        });
      }
    });
    return items;
  }

  function openCtxMenu(x, y, items, above) {
    var mask = $('ctx-mask'), menu = $('ctx-menu');
    clear(menu);
    items.forEach(function (it) {
      if (it.sep) {
        var sp = document.createElement('div');
        sp.className = 'ctx-sep';
        menu.appendChild(sp);
        return;
      }
      var b = document.createElement('button');
      b.className = 'ctx-item' + (it.danger ? ' danger' : '');
      b.innerHTML = '<svg class="ico"><use href="#' + (it.icon || 'i-more') + '"/></svg><span></span>';
      b.lastChild.textContent = it.label;
      // 保留正文的焦点和选区，软键盘打开时也能插入标签。
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        hideCtxMenu();
        it.onClick();
      });
      menu.appendChild(b);
    });

    mask.classList.remove('hidden');
    // 先显示再量尺寸，避免超出屏幕
    var viewport = window.visualViewport;
    var startY = viewport ? viewport.offsetTop : 0;
    var bottom = viewport ? startY + viewport.height : window.innerHeight;
    menu.style.maxHeight = Math.max(90, (above ? y : bottom) - startY - 20) + 'px';
    menu.style.left = '0px';
    menu.style.top = '0px';
    var r = menu.getBoundingClientRect();
    var vw = window.innerWidth;
    var left = Math.min(x, vw - r.width - 12);
    var top = Math.min(above ? y - r.height : y, bottom - r.height - 12);
    menu.style.left = Math.max(10, left) + 'px';
    menu.style.top = Math.max(startY + 10, top) + 'px';
    if (navigator.vibrate) { /* noop */ }
  }

  function hideCtxMenu() {
    $('ctx-mask').classList.add('hidden');
  }

  /* ================= 图片查看器 ================= */
  function viewNoteImage(note, blockId, ordinal) {
    if (!note) return;
    var gallery = [];
    var start = -1;
    function add(item, id, order) {
      if (item.fold && (!App.noteId || !expandedFolds.has(item.fold))) return;
      var src = Store.getImage(item.imageId);
      if (!src) return;
      if (id === blockId && order === ordinal) start = gallery.length;
      gallery.push({ src: src, turns: item.turns & 3 });
    }
    (note.blocks || []).forEach(function (block) {
      if (block.type === 'image') add(block, block.id, -1);
      else {
        var n = 0;
        (block.items || []).forEach(function (item) {
          if (item.t === 'img') add(item, block.id, n++);
        });
      }
    });
    viewImage(gallery, start);
  }

  function viewCanvasImage(board, nodeId) {
    if (!board) return;
    var photos = board.nodes.filter(function (node) { return node.type === 'image'; }).map(function (node) {
      return { id: node.id, src: Store.getImage(node.imageId),
        x: node.x + node.w / 2, y: node.y + node.h / 2 };
    }).filter(function (photo) { return photo.src; });
    var start = photos.findIndex(function (photo) { return photo.id === nodeId; });
    viewImage(photos, start, true);
  }

  App.previewShare = function (pages, at) {
    viewImage(pages.map(function (page) { return {src:page.url}; }), at);
  };

  function viewImage(photos, index, spatial) {
    if (!photos[index] || App.viewer) return;
    var mask = document.createElement('div');
    mask.className = 'img-viewer';
    mask.setAttribute('role', 'dialog');
    mask.setAttribute('aria-modal', 'true');
    mask.setAttribute('aria-label', '查看图片');
    var stage = document.createElement('div');
    stage.className = 'iv-stage';
    var track = document.createElement('div');
    track.className = 'iv-track';
    stage.appendChild(track);

    var controls = document.createElement('div');
    controls.className = 'iv-controls';
    var navigation = document.createElement('div');
    navigation.className = 'iv-nav';
    var position = document.createElement('span');
    position.className = 'iv-position';
    position.setAttribute('aria-live', 'polite');
    var close = button(mask, '关闭图片', '', goBack);
    close.className = 'iv-close';
    close.innerHTML = '<svg class="ico"><use href="#i-close"/></svg>';

    var scale = 1, x = 0, y = 0;
    var stageWidth = 0, stageHeight = 0, insetY = 0, insetX = 0;
    var landscape;
    var lifecycle = new AbortController();
    var reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    var pointers = new Map();
    var pages = new Map();
    var neighbors = new Map();
    var active, adjacent, adjacentDirection, motion, pending;
    var offsetX = 0, offsetY = 0;
    var gesture = null;
    var backdropTap = false;

    function button(host, label, text, action) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-label', label);
      btn.title = label;
      btn.textContent = text;
      btn.addEventListener('click', action);
      host.appendChild(btn);
      return btn;
    }
    var zoomOut = button(controls, '缩小', '−', function () { adjustZoom(scale / 1.4); });
    var reset = button(controls, '恢复适应屏幕', '100%', function () {
      stopMotion();
      resetView();
      renderView();
    });
    reset.className = 'iv-zoom-level';
    var zoomIn = button(controls, '放大', '+', function () { adjustZoom(scale * 1.4); });

    var directions = [
      { key: 'ArrowLeft', x: -1, y: 0, symbol: '←', label: spatial ? '查看左侧图片' : '上一张图片' },
      { key: 'ArrowUp', x: 0, y: -1, symbol: '↑', label: '查看上方图片' },
      { key: 'ArrowDown', x: 0, y: 1, symbol: '↓', label: '查看下方图片' },
      { key: 'ArrowRight', x: 1, y: 0, symbol: '→', label: spatial ? '查看右侧图片' : '下一张图片' }
    ].filter(function (dir) { return spatial || dir.x; });

    if (photos.length > 1) {
      directions.forEach(function (dir) {
        dir.button = button(navigation, dir.label, dir.symbol, function () { navigate(dir); });
      });
      mask.append(navigation);
      if (!spatial) mask.append(position);
    }
    mask.prepend(stage);
    mask.append(controls, close);

    function destination(dir) {
      if (!spatial) return photos[index + dir.x] ? index + dir.x : -1;
      var origin = photos[index];
      var best = -1, score = Infinity;
      photos.forEach(function (photo, next) {
        var dx = photo.x - origin.x, dy = photo.y - origin.y;
        var ahead = dx * dir.x + dy * dir.y;
        var across = Math.abs(dx * dir.y - dy * dir.x);
        if (ahead <= 0 || across > ahead * 1.55) return;
        var cost = Math.hypot(dx, dy) + across * 1.35;
        if (cost < score) { best = next; score = cost; }
      });
      return best;
    }

    function pageFor(at) {
      if (pages.has(at)) return pages.get(at);
      var el = document.createElement('div');
      el.className = 'iv-page';
      el.setAttribute('aria-hidden', 'true');
      var img = document.createElement('img');
      img.alt = '';
      img.draggable = false;
      img.decoding = 'async';
      el.appendChild(img);
      var turns = photos[at].turns || 0;
      var page = { index: at, el: el, img: img, width: 0, height: 0,
        rotation: turns ? ' rotate(' + turns * 90 + 'deg)' : '' };
      pages.set(at, page);
      img.addEventListener('error', function () {
        if (lifecycle.signal.aborted || pages.get(at) !== page) return;
        page.ready = true;
        el.classList.add('iv-page-error');
        if (pending && pending.page === page) continueNavigation();
      }, { once: true });
      img.addEventListener('load', function () {
        page.loaded = true;
        page.sourceWidth = turns % 2 ? img.naturalHeight : img.naturalWidth;
        page.sourceHeight = turns % 2 ? img.naturalWidth : img.naturalHeight;
        page.long = page.sourceHeight > page.sourceWidth * 3;
        // 原始长截图远大于普通照片，只有滑到它的方向时才要求完整解码。
        var large = img.naturalHeight * img.naturalWidth > 6000000;
        if (!large || page.demanded || page === active) decodePage(page);
      }, { once: true });
      img.src = photos[at].src;
      return page;
    }

    function decodePage(page) {
      page.demanded = true;
      if (!page.loaded || page.decoding || page.ready) return;
      page.decoding = true;
      function ready() {
        if (lifecycle.signal.aborted || pages.get(page.index) !== page || !page.img.naturalWidth) return;
        page.ready = true;
        fitPage(page);
        page.el.classList.add('iv-page-ready');
        if (page === active) {
          resetView();
          renderView();
        } else if (pending && pending.page === page) {
          continueNavigation();
        } else if (gesture && gesture.mode === 'page') {
          dragPage(gesture.distance);
        }
      }
      if (page.img.decode) page.img.decode().then(ready, ready);
      else ready();
    }

    function displayPage(at) {
      if (active) {
        active.el.remove();
        active.el.setAttribute('aria-hidden', 'true');
      }
      clearAdjacent();
      index = at;
      active = pageFor(at);
      decodePage(active);
      active.el.style.transform = '';
      active.el.setAttribute('aria-hidden', 'false');
      active.img.alt = spatial ? '画布图片预览' : '第 ' + (at + 1) + ' 张图片';
      track.prepend(active.el);
      translateTrack(0, 0);
      resetView();
      renderView();
      position.textContent = (at + 1) + ' / ' + photos.length;

      var retained = new Set([at]);
      directions.forEach(function (dir) {
        var next = destination(dir);
        neighbors.set(dir, next);
        if (dir.button) dir.button.disabled = next === -1;
        if (next !== -1) retained.add(next);
      });
      pages.forEach(function (page, id) {
        if (!retained.has(id)) {
          pages.delete(id);
          page.img.removeAttribute('src');
        }
      });
      retained.forEach(pageFor);
    }

    function panBounds() {
      if (!active) return { x: 0, y: 0 };
      return {
        x: Math.max(0, (active.width * scale - stageWidth) / 2),
        y: Math.max(0, (active.height * scale - stageHeight) / 2 + (active.long ? insetY : 0))
      };
    }

    function renderView() {
      var bounds = panBounds();
      x = Math.max(-bounds.x, Math.min(bounds.x, x));
      y = Math.max(-bounds.y, Math.min(bounds.y, y));
      if (active) active.img.style.transform = translate(x, y) + ' scale(' + scale + ')' + active.rotation;
      reset.textContent = Math.round(scale * 100) + '%';
      zoomOut.disabled = scale <= 1;
      zoomIn.disabled = scale >= 6;
      stage.classList.toggle('is-zoomed', bounds.x > 1 || bounds.y > 1);
    }

    function resetView() {
      scale = 1;
      x = 0;
      y = active && active.long ? panBounds().y : 0;
    }

    function setImmersive(value) {
      if (window.RuibuViewer && RuibuViewer.setImmersive) RuibuViewer.setImmersive(value);
    }

    function fitPage(page) {
      if (!page.ready || !page.img.naturalWidth) return;
      var w = stageWidth - insetX * 2, h = stageHeight - insetY * 2;
      var ratio = page.long ? Math.min(1, w / page.sourceWidth) :
        Math.min(w / page.sourceWidth, h / page.sourceHeight);
      ratio = Math.max(0, ratio);
      page.width = page.sourceWidth * ratio;
      page.height = page.sourceHeight * ratio;
      page.img.style.width = page.img.naturalWidth * ratio + 'px';
      page.img.style.height = page.img.naturalHeight * ratio + 'px';
      page.img.style.transform = translate(0, page.long ? Math.max(0, (page.height - stageHeight) / 2 + insetY) : 0) + page.rotation;
    }

    function measure() {
      stopMotion();
      pending = null;
      gesture = null;
      stageWidth = stage.clientWidth;
      stageHeight = stage.clientHeight;
      var style = getComputedStyle(stage);
      insetX = parseFloat(style.paddingLeft);
      insetY = parseFloat(style.paddingTop);
      var turned = (stageWidth > stageHeight) !== landscape;
      if (turned) {
        landscape = stageWidth > stageHeight;
        setImmersive(landscape);
      }
      pages.forEach(fitPage);
      if (turned) resetView();
      renderView();
    }

    function translate(dx, dy) {
      return 'translate3d(' + dx + 'px,' + dy + 'px,0)';
    }

    function translateTrack(dx, dy) {
      offsetX = dx;
      offsetY = dy;
      track.style.transform = translate(dx, dy);
    }

    function pageStep(dir) {
      return (dir.x ? stageWidth : stageHeight) + 12;
    }

    function clearAdjacent() {
      if (!adjacent) return;
      adjacent.el.remove();
      adjacent = null;
      adjacentDirection = null;
    }

    function placeAdjacent(page, dir) {
      if (page === adjacent && dir === adjacentDirection) return;
      if (page !== adjacent) {
        clearAdjacent();
        adjacent = page;
        track.appendChild(page.el);
      }
      adjacentDirection = dir;
      // 这一页可能刚在另一侧显示过。每次作为邻页时恢复为适应屏幕。
      var step = pageStep(dir);
      page.el.style.transform = translate(dir.x * step, dir.y * step);
      var top = page.long ? Math.max(0, (page.height - stageHeight) / 2 + insetY) : 0;
      page.img.style.transform = translate(0, top) + page.rotation;
    }

    function endMotion(target) {
      if (motion) {
        motion.animation.onfinish = null;
        motion.animation.cancel();
        motion = null;
      }
      if (target) displayPage(target.index);
      else {
        translateTrack(0, 0);
        clearAdjacent();
      }
    }

    function stopMotion() {
      endMotion(motion && motion.target);
    }

    function settle(page, dir, velocity) {
      var step = page ? pageStep(dir) : 0;
      var toX = page ? -step * dir.x : 0;
      var toY = page ? -step * dir.y : 0;
      if (page) placeAdjacent(page, dir);
      var travel = Math.hypot(toX - offsetX, toY - offsetY);
      if (reducedMotion.matches || !track.animate || travel < 1) {
        endMotion(page);
        return;
      }
      var duration = page ? Math.max(150, Math.min(300, travel / Math.max(1.35, velocity) + 65)) : 185;
      var animation = track.animate([{ transform: translate(offsetX, offsetY) }, { transform: translate(toX, toY) }],
        { duration: duration, easing: 'cubic-bezier(.18,.8,.28,1)', fill: 'forwards' });
      motion = { animation: animation, target: page };
      animation.onfinish = function () {
        endMotion(page);
        continueNavigation();
      };
    }

    function continueNavigation() {
      if (!pending || !pending.page.ready || motion || pointers.size) return;
      var next = pending;
      pending = null;
      settle(next.page, next.dir, next.velocity);
    }

    function navigate(dir, velocity) {
      if (pointers.size) return;
      if (motion) stopMotion();
      var next = neighbors.get(dir);
      if (next === -1) {
        settle(null);
        return;
      }
      var page = pageFor(next);
      decodePage(page);
      if (page.ready) settle(page, dir, velocity || 0);
      else {
        pending = { page: page, dir: dir, velocity: velocity || 0 };
        settle(null);
      }
    }

    function zoom(next, anchor) {
      next = Math.max(1, Math.min(6, next));
      var cx = anchor ? anchor.x - stageWidth / 2 : 0;
      var cy = anchor ? anchor.y - stageHeight / 2 : 0;
      x = cx + (x - cx) * next / scale;
      y = cy + (y - cy) * next / scale;
      scale = next;
    }

    function adjustZoom(next, anchor) {
      stopMotion();
      pending = null;
      zoom(next, anchor);
      renderView();
    }

    function midpoint(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
    function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

    function directionFor(axis, displacement) {
      var delta = displacement < 0 ? 1 : -1;
      return directions.find(function (dir) { return dir[axis] === delta; });
    }

    function lockGesture(dx, dy) {
      var ax = Math.abs(dx), ay = Math.abs(dy);
      if (Math.max(ax, ay) < 8) return;
      var axis = ax > ay * 1.18 ? 'x' : ay > ax * 1.18 ? 'y' : null;
      if (!axis && Math.max(ax, ay) < 20) return;
      var hasRoom = axis && gesture.bounds[axis] > 1;
      var atLongEdge = axis === 'y' && active.long &&
        (dy < 0 ? gesture.y <= -gesture.bounds.y + 2 : gesture.y >= gesture.bounds.y - 2);
      gesture.axis = axis;
      gesture.mode = scale === 1 && (axis === 'x' || axis === 'y' && spatial) && (!hasRoom || atLongEdge)
        ? 'page' : 'pan';
      backdropTap = false;
    }

    function dragPage(displacement) {
      var dir = directionFor(gesture.axis, displacement);
      var next = neighbors.get(dir);
      var page = next !== -1 && pages.get(next);
      // 图片尚在解码或已经到末尾时做阻尼移动，避免露出空白页。
      var offset = displacement * .32 / (1 + Math.abs(displacement) / 160);
      if (page) decodePage(page);
      if (page && page.ready) {
        placeAdjacent(page, dir);
        var step = pageStep(dir);
        offset = Math.max(-step, Math.min(step, displacement));
      } else {
        clearAdjacent();
      }
      translateTrack(dir.x ? offset : 0, dir.y ? offset : 0);
    }

    function recordSample(point, time) {
      var samples = gesture.samples;
      samples.push({ point: point, time: time });
      while (samples.length > 1 && time - samples[0].time > 100) samples.shift();
    }

    stage.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0 || pointers.size >= 2) return;
      var single = pointers.size === 0;
      var point = { x: e.clientX, y: e.clientY };
      if (motion || adjacent) stopMotion();
      pending = null;
      pointers.set(e.pointerId, point);
      backdropTap = single;
      gesture = single ? { start: point, bounds: panBounds(), y: y, samples: [{ point: point, time: e.timeStamp }] } : null;
      stage.setPointerCapture(e.pointerId);
    });

    stage.addEventListener('pointermove', function (e) {
      if (!pointers.has(e.pointerId)) return;
      var previous = pointers.get(e.pointerId);
      var next = { x: e.clientX, y: e.clientY };
      if (pointers.size === 2) {
        var before = Array.from(pointers.values());
        pointers.set(e.pointerId, next);
        var after = Array.from(pointers.values());
        var from = midpoint(before[0], before[1]), to = midpoint(after[0], after[1]);
        var length = distance(before[0], before[1]);
        if (length > 0) zoom(scale * distance(after[0], after[1]) / length, from);
        x += to.x - from.x;
        y += to.y - from.y;
        renderView();
        return;
      }
      pointers.set(e.pointerId, next);
      if (gesture) {
        var dx = next.x - gesture.start.x, dy = next.y - gesture.start.y;
        var locked = !!gesture.mode;
        if (!locked) lockGesture(dx, dy);
        recordSample(next, e.timeStamp);
        if (!gesture.mode) return;
        if (gesture.mode === 'page') {
          gesture.distance = gesture.axis === 'x' ? dx : dy;
          dragPage(gesture.distance);
          return;
        }
        if (!locked) previous = gesture.start;
      }
      x += next.x - previous.x;
      y += next.y - previous.y;
      renderView();
    });

    function finishPointer(e) {
      if (!pointers.delete(e.pointerId) || !gesture) return;
      var completed = gesture;
      gesture = null;
      if (completed.mode !== 'page') return;
      var position = completed.axis === 'x' ? e.clientX : e.clientY;
      var displacement = position - completed.start[completed.axis];
      var dir = directionFor(completed.axis, displacement);
      var sample = completed.samples.find(function (entry) { return e.timeStamp - entry.time <= 100; });
      var velocity = sample ? (position - sample.point[completed.axis]) / Math.max(1, e.timeStamp - sample.time) : 0;
      var speed = velocity * Math.sign(displacement);
      var span = completed.axis === 'x' ? stageWidth : stageHeight;
      if (e.type === 'pointerup' && (Math.abs(displacement) >= Math.min(115, span * .24) ||
          Math.abs(displacement) >= 22 && speed >= .43)) {
        navigate(dir, speed);
      } else settle(null);
    }

    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (type) {
      stage.addEventListener(type, finishPointer);
    });
    stage.addEventListener('wheel', function (e) {
      e.preventDefault();
      adjustZoom(scale * (e.deltaY < 0 ? 1.2 : 1 / 1.2), { x: e.clientX, y: e.clientY });
    }, { passive: false });
    stage.addEventListener('click', function (e) {
      if (!backdropTap || active.long || scale > 1) return;
      var box = active.img.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) goBack();
    });
    mask.addEventListener('keydown', function (e) {
      var dir = directions.find(function (d) { return d.key === e.key; });
      if (!dir) return;
      e.preventDefault();
      navigate(dir);
    });

    function shut() {
      lifecycle.abort();
      if (motion) motion.animation.cancel();
      setImmersive(false);
      mask.remove();
      App.viewer = null;
    }

    window.addEventListener('resize', measure, { signal: lifecycle.signal });
    document.body.appendChild(mask);
    App.viewer = { close: shut };
    pushLayer('image', shut);
    measure();
    displayPage(index);
    close.focus({ preventScroll: true });
  }

  /* ================= 层级栈：多级返回 ================= */
  var layerStack = [];

  function pushLayer(kind, close) {
    layerStack.push({ kind: kind, close: close });
    try { history.pushState({ layer: kind, depth: layerStack.length }, ''); } catch (e) { }
  }

  function popLayer() {
    var top = layerStack.pop();
    if (top && typeof top.close === 'function') {
      try { top.close(); } catch (e) { console.error(e); }
    }
    return !!top;
  }

  /** 一次性关掉所有浮层（点侧边栏切换页面时用） */
  function closeAllLayers() {
    while (layerStack.length) {
      var top = layerStack.pop();
      if (top && typeof top.close === 'function') {
        try { top.close(); } catch (e) { console.error(e); }
      }
    }
  }

  /** 返回按钮 / 安卓返回键：关掉最上面一层 */
  function goBack() {
    // The full-resolution viewer may sit above a share dialog.
    if (App.viewer && layerStack.length && layerStack[layerStack.length-1].kind === 'image') {
      try { history.back(); } catch (e) { popLayer(); }
      return true;
    }
    if (Guide.close() || Appearance.close() || Materials.close()) return true;
    if ($('main').classList.contains('searching')) {
      $('search-input').blur();
      $('main').classList.remove('searching');
      return true;
    }
    if (!$('picker-mask').classList.contains('hidden')) { $('picker-close').click(); return true; }
    if (!$('modal-mask').classList.contains('hidden')) { UI.close(); return true; }
    if (!$('ctx-mask').classList.contains('hidden')) { hideCtxMenu(); return true; }
    if ($('sidebar').classList.contains('open')) { closeSidebar(); return true; }
    var layer = layerStack[layerStack.length - 1];
    if (imageTool && layer && layer.kind === 'note') {
      setImageTool(null);
      return true;
    }
    if (!layerStack.length) {
      if (App.tab === 'notes' && !App.tag && !App.keyword) return false;
      App.tag = null;
      App.keyword = '';
      $('search-input').value = '';
      switchTab('notes');
      renderAll();
      return true;
    }
    try { history.back(); } catch (e) { popLayer(); }
    return true;
  }

  window.__ruibuBack = function () { return goBack() ? 'ok' : ''; };
  window.__ruibuHasLayer = function () { return layerStack.length; };

  /* ================= 笔记详情 ================= */
  var expandedFolds = new Set();
  function openNote(id) {
    expandedFolds.clear();
    var note = Store.getNote(id);
    if (!note) return;
    var already = (App.noteId === id) && !$('sheet-note').classList.contains('hidden');
    if (!already && imageTool) setImageTool(null);
    App.noteId = id;
    Store.normalizeNote(note);
    $('note-date').textContent = fmtDate(note.createdAt) + (note.kind === 'diary' ? ' · 日记' : '');

    renderBlocks(note);

    var isDiary = note.kind === 'diary';
    $('sheet-note').classList.remove('hidden');
    renderInlineCanvas(note);

    if (!already) {
      pushLayer('note', function () { closeNote(true); });
    }
  }

  function closeNote(silent) {
    if (document.body.classList.contains('reading-beside')) Materials.close();
    if (imageTool) setImageTool(null);
    cancelImageDrag();
    if (App.activeBlock && App.activeBlock.el.__finishEdit) App.activeBlock.el.__finishEdit();
    App.activeBlock = null;
    App.noteId = null;
    destroyInline();
    dropEmptyDraft();
    $('sheet-note').classList.add('hidden');
    if (App.tab === 'diary') renderDiary();
    renderAll();
  }

  /* ---------- 文字块：显示 / 编辑 ---------- */
  function textBlockEl(note, b) {
    var el = document.createElement('div');
    el.className = 'blk blk-text';
    el.dataset.bid = b.id;
    paintRich(el, b, note);

    el.addEventListener('click', function (e) {
      if (el.isContentEditable || imageTool === 'insert-after') return;
      if (e.target.closest('.inline-img') || noteSelection()) return;
      if (imageTool) setImageTool(null);
      startEditBlock(el, note, b);
    });
    return el;
  }

  function paintRich(el, b, note) {
    el.contentEditable = 'false';
    el.classList.remove('editing');
    var emptyGap = b.imageSeparator && blockIsEmpty(b);
    el.classList.toggle('image-separator', !!emptyGap);
    el.innerHTML = emptyGap ? '' : RUIBU.rich(b.items || [], expandedFolds);
    el.querySelectorAll('.inline-img').forEach(addImageMenuButton);
    if (!emptyGap) return;

    var remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'note-gap-remove';
    remove.textContent = '×';
    remove.title = '移除此空行';
    remove.setAttribute('aria-label', remove.title);
    remove.addEventListener('click', function (e) {
      e.stopPropagation();
      Store.setBlocks(note.id, note.blocks.filter(function (block) { return block !== b; }));
      renderBlocks(note);
      renderAll();
    });
    el.appendChild(remove);
  }

  /* ---------- 笔记图片拖动 ---------- */
  var IMAGE_HANDLE = '.inline-img, .img-cell, .blk-image';
  var imageDrag = null;
  var blockDragClick = false;
  var imageTool = null;

  function imageOrdinal(block, handle) {
    if (handle.dataset.ordinal !== undefined) return Number(handle.dataset.ordinal);
    return Array.from(block.querySelectorAll('.inline-img')).indexOf(handle);
  }

  function bindImageDrag() {
    var box = $('note-blocks');
    var scroller = box.closest('.sheet-scroll');

    document.addEventListener('pointerdown', function () { blockDragClick = false; }, true);
    box.addEventListener('pointerdown', function (e) {
      var handle = imageHandle(e.target);
      if (!handle || e.button !== 0 || imageTool) return;
      // Chromium 的编辑器会尝试选中图片或移动插入光标。
      e.preventDefault();
      if (e.pointerType === 'touch' || imageDrag) return;
      startImageDrag(handle, e.pointerId, e.clientX, e.clientY, false);
    }, true);
    box.addEventListener('touchstart', function (e) {
      var handle = imageHandle(e.target);
      if (!handle || imageDrag || imageTool || e.touches.length !== 1) return;
      var touch = e.changedTouches[0];
      startImageDrag(handle, touch.identifier, touch.clientX, touch.clientY, true);
    }, { passive: true });

    box.addEventListener('contextmenu', function (e) {
      if (imageDrag || imageHandle(e.target)) e.preventDefault();
    }, true);
    box.addEventListener('mousedown', function (e) {
      if (e.target.closest('.image-menu-button')) e.preventDefault();
    });
    box.addEventListener('click', function (e) {
      if (blockDragClick && e.detail) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      var toggle = e.target.closest('.note-fold');
      if (toggle) {
        e.stopPropagation();
        var id = toggle.dataset.fold;
        if (!expandedFolds.delete(id)) expandedFolds.add(id);
        renderBlocks(Store.getNote(App.noteId));
        return;
      }
      var menuButton = e.target.closest('.image-menu-button');
      if (menuButton) {
        e.stopPropagation();
        if (!imageTool) openImageMenu(menuButton);
        return;
      }
      var handle = imageHandle(e.target);
      if (!handle) return;
      if (imageTool) {
        pickImageTarget(handle);
        e.stopPropagation();
        return;
      }
      var img = handle.matches('img') ? handle : handle.querySelector('img');
      if (img && img.getAttribute('src')) {
        var block = handle.closest('[data-bid]');
        var ordinal = block ? imageOrdinal(block, handle) : -1;
        if (block) viewNoteImage(Store.getNote(App.noteId), block.dataset.bid, ordinal);
      }
      e.stopPropagation();
    }, true);
    box.addEventListener('keydown', function (e) {
      if (!imageTool || !e.target.matches('[data-split-target]') ||
          (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      pickImageTarget(e.target);
    });
    scroller.addEventListener('scroll', function () {
      if (imageDrag && !imageDrag.active) cancelImageDrag();
      if (imageDrag && imageDrag.active) queueImageDrag(imageDrag);
    });
    window.addEventListener('blur', cancelImageDrag);
  }

  function imageHandle(node) {
    if (!node.closest || node.closest('.image-menu-button')) return null;
    return node.closest(IMAGE_HANDLE);
  }

  function startImageDrag(handle, pointerId, x, y, touch) {
    var note = Store.getNote(App.noteId);
    var img = handle.matches('img') ? handle : handle.querySelector('img');
    var blockEl = handle.closest('[data-bid]');
    if (!note || !img || !blockEl || !img.getAttribute('src')) return;
    var ordinal = imageOrdinal(blockEl, handle);
    var rect = handle.getBoundingClientRect();
    var st = {
      handle: handle, img: img, grid: handle.closest('.img-grid'),
      noteId: note.id, blockId: blockEl.dataset.bid, ordinal: ordinal,
      width: rect.width,
      startX: x, startY: y, x: x, y: y, active: false, moved: false,
      listeners: new AbortController(), preview: null, frame: 0, tick: 0
    };
    imageDrag = st;
    var opts = { capture: true, signal: st.listeners.signal };

    function update(point, event) {
      st.x = point.clientX;
      st.y = point.clientY;
      var distance = Math.hypot(st.x - st.startX, st.y - st.startY);
      if (!st.active) {
        if (distance < (touch ? 9 : 6)) return;
        if (touch) { cancelImageDrag(); return; }
        liftImage(st);
      }
      if (event.cancelable) event.preventDefault();
      if (distance >= 6) st.moved = true;
      queueImageDrag(st);
    }
    function findTouch(e) {
      return Array.from(e.changedTouches).find(function (t) { return t.identifier === pointerId; });
    }

    if (touch) {
      st.hold = setTimeout(function () { liftImage(st); }, 420);
      document.addEventListener('touchstart', function (e) {
        if (e.touches.length > 1) cancelImageDrag();
      }, opts);
      document.addEventListener('touchmove', function (e) {
        var point = findTouch(e);
        if (point) update(point, e);
      }, { capture: true, passive: false, signal: opts.signal });
      document.addEventListener('touchend', function (e) {
        var point = findTouch(e);
        if (!point) return;
        if (st.active && e.cancelable) e.preventDefault();
        finishImageDrag(st, point);
      }, { capture: true, passive: false, signal: opts.signal });
      document.addEventListener('touchcancel', function (e) {
        if (findTouch(e)) cancelImageDrag();
      }, opts);
    } else {
      document.addEventListener('pointermove', function (e) {
        if (e.pointerId === pointerId) update(e, e);
      }, opts);
      document.addEventListener('pointerup', function (e) {
        if (e.pointerId === pointerId) finishImageDrag(st, e);
      }, opts);
      document.addEventListener('pointercancel', function (e) {
        if (e.pointerId === pointerId) cancelImageDrag();
      }, opts);
    }
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cancelImageDrag();
    }, opts);
  }

  function liftImage(st) {
    if (!st.handle.isConnected || App.noteId !== st.noteId) { cancelImageDrag(); return; }
    st.active = true;
    blockDragClick = true;
    st.handle.classList.add('drag-source');
    document.body.classList.add('img-drag-mode');
    st.ghost = document.createElement('div');
    st.ghost.className = 'image-drag-ghost';
    var img = new Image();
    img.src = st.img.src;
    img.dataset.turns = st.handle.dataset.turns || 0;
    st.ghost.appendChild(img);
    document.body.appendChild(st.ghost);
    st.caret = document.createElement('div');
    st.caret.className = 'image-drop-caret';
    st.caret.hidden = true;
    document.body.appendChild(st.caret);
    st.bin = $('image-drop-bin');
    st.bin.hidden = false;
    updateImageDrag(st, 0);
  }

  function queueImageDrag(st) {
    if (!st.frame) st.frame = requestAnimationFrame(function (time) { updateImageDrag(st, time); });
  }

  function updateImageDrag(st, time) {
    st.frame = 0;
    var box = $('note-blocks');
    var scroller = box.closest('.sheet-scroll');
    var sheet = $('sheet-note');
    var viewport = window.visualViewport;
    var bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    st.bin.style.bottom = Math.max(0, sheet.getBoundingClientRect().bottom - bottom) + 'px';
    var thumbnail = 45;
    var left = st.x + 17;
    if (left + thumbnail > window.innerWidth - 8) left = st.x - thumbnail - 17;
    var top = st.y - thumbnail - 15;
    if (top < (viewport ? viewport.offsetTop : 0) + 8) top = st.y + 15;
    st.ghost.style.transform = 'translate3d(' + left + 'px,' + top + 'px,0)';

    var drop = imageDropTarget(st, box);
    previewImageGrid(st, drop && drop.kind === 'reorder' ? drop : null);
    st.bin.classList.toggle('is-over', !!drop && drop.kind === 'delete');
    var line = drop && drop.line;
    st.caret.hidden = !line;
    if (line) {
      st.caret.classList.toggle('is-slot', !!line.slot);
      st.caret.style.transform = 'translate3d(' + line.x + 'px,' + line.y + 'px,0)';
      st.caret.style.width = line.w + 'px';
      st.caret.style.height = line.h + 'px';
    }

    if (!st.moved || (drop && drop.kind === 'delete')) { st.tick = 0; return; }
    var scrollRect = scroller.getBoundingClientRect();
    var bin = st.bin.getBoundingClientRect();
    var shownBottom = Math.min(scrollRect.bottom, bin.top);
    var edge = Math.min(52, (shownBottom - scrollRect.top) / 4);
    if (edge <= 0 || st.x < scrollRect.left || st.x > scrollRect.right) return;
    var delta = st.y < scrollRect.top + edge && st.y >= scrollRect.top - 8
      ? -Math.min(1, (scrollRect.top + edge - st.y) / edge)
      : st.y > shownBottom - edge && st.y <= shownBottom
        ? (st.y - shownBottom + edge) / edge : 0;
    if (!delta) { st.tick = 0; return; }
    var previous = scroller.scrollTop;
    var elapsed = st.tick ? Math.min(32, time - st.tick) : 16;
    st.tick = time;
    scroller.scrollTop += delta * elapsed * 0.75;
    if (scroller.scrollTop !== previous) queueImageDrag(st);
  }

  function cancelImageDrag() {
    var st = imageDrag;
    if (!st) return;
    imageDrag = null;
    clearTimeout(st.hold);
    cancelAnimationFrame(st.frame);
    st.listeners.abort();
    if (!st.active) return;
    previewImageGrid(st, null);
    st.handle.classList.remove('drag-source');
    document.body.classList.remove('img-drag-mode');
    st.ghost.remove();
    st.caret.remove();
    st.bin.hidden = true;
    st.bin.classList.remove('is-over');
  }

  function finishImageDrag(st, point) {
    st.x = point.clientX;
    st.y = point.clientY;
    // 以抬手坐标重新计算，避免提交上一帧的预览位置。
    var moved = st.moved || Math.hypot(st.x - st.startX, st.y - st.startY) >= 6;
    var drop = st.active && moved ? imageDropTarget(st, $('note-blocks')) : null;
    var textItems = drop && drop.kind === 'text' ? itemsAtImageDrop(drop) : null;
    cancelImageDrag();
    if (drop) applyImageDrop(st, drop, textItems);
  }

  function containsPoint(rect, x, y) {
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  function imageDropTarget(st, box) {
    var x = st.x, y = st.y;
    if (containsPoint(st.bin.getBoundingClientRect(), x, y)) return { kind: 'delete' };
    var under = document.elementFromPoint(x, y);
    var scroller = box.closest('.sheet-scroll');
    if (!under || under.closest('.sheet-scroll') !== scroller) return null;
    var bounds = box.getBoundingClientRect();
    if (x < bounds.left - 8 || x > bounds.right + 8 || y < bounds.top - 12 || y > bounds.bottom + 38) return null;

    var grid = under.closest('.img-grid');
    if (grid && grid.parentElement === box) return gridImageDrop(grid, st);
    var el = under.closest('.blk-text');
    if (el && el.parentElement === box) return textImageDrop(el, under, x, y);

    var children = Array.from(box.querySelectorAll(':scope > .blk-text, :scope > .img-grid'));
    var next = children.find(function (child) { return y < child.getBoundingClientRect().top; });
    var anchor = next || children[children.length - 1];
    if (!anchor) return null;
    var edge = anchor.matches('.img-grid') ? (next ? anchor.firstElementChild : anchor.lastElementChild) : anchor;
    var rect = anchor.getBoundingClientRect();
    return { kind: 'block', id: edge.dataset.bid, after: !next,
      line: { x: rect.left, y: (next ? rect.top : rect.bottom) - 9, w: 18, h: 18, slot: true } };
  }

  function gridImageDrop(grid, st) {
    var cells = Array.from(grid.children);
    var rect = grid.getBoundingClientRect();
    // offsetLeft/Top 不受预览 transform 影响，指针总是命中固定格位。
    var slots = cells.map(function (cell) {
      return { x: rect.left + cell.offsetLeft, y: rect.top + cell.offsetTop,
        w: cell.offsetWidth, h: cell.offsetHeight };
    });
    var index = 0, rowDistance = Infinity, columnDistance = Infinity;
    slots.forEach(function (slot, i) {
      var dy = Math.abs(st.y - slot.y - slot.h / 2);
      var dx = Math.abs(st.x - slot.x - slot.w / 2);
      if (dy < rowDistance || (dy === rowDistance && dx < columnDistance)) {
        index = i; rowDistance = dy; columnDistance = dx;
      }
    });
    if (grid === st.grid) {
      return { kind: 'reorder', id: cells[index].dataset.bid, after: index > cells.indexOf(st.handle),
        cells: cells, index: index, slots: slots, grid: grid };
    }
    var slot = slots[index];
    var after = st.x >= slot.x + slot.w / 2;
    return { kind: 'block', id: cells[index].dataset.bid, after: after,
      line: { x: (after ? slot.x + slot.w : slot.x) - 9, y: slot.y + (slot.h - 18) / 2,
        w: 18, h: 18, slot: true } };
  }

  function previewImageGrid(st, drop) {
    if (!drop) {
      if (st.preview) st.preview.cells.forEach(function (cell) { cell.style.transform = ''; });
      st.preview = null;
      return;
    }
    if (st.preview && st.preview.grid === drop.grid && st.preview.index === drop.index) return;
    st.preview = drop;
    var order = drop.cells.slice();
    order.splice(order.indexOf(st.handle), 1);
    order.splice(drop.index, 0, st.handle);
    order.forEach(function (cell, i) {
      var source = drop.slots[drop.cells.indexOf(cell)], slot = drop.slots[i];
      cell.style.transform = 'translate(' + (slot.x - source.x) + 'px,' + (slot.y - source.y) + 'px)';
    });
  }

  function rangeFromPoint(x, y) {
    if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
    if (document.caretPositionFromPoint) {
      var position = document.caretPositionFromPoint(x, y);
      if (position) {
        var range = document.createRange();
        range.setStart(position.offsetNode, position.offset);
        range.collapse(true);
        return range;
      }
    }
    return null;
  }

  function textImageDrop(el, under, x, y) {
    var atomic = under.closest('.inline-img, [data-tag]');
    var range, rect;
    if (atomic && el.contains(atomic)) {
      rect = atomic.getBoundingClientRect();
      range = document.createRange();
      if (x < rect.left + rect.width / 2) range.setStartBefore(atomic);
      else range.setStartAfter(atomic);
      range.collapse(true);
      return { kind: 'text', el: el, range: range,
        line: { x: x < rect.left + rect.width / 2 ? rect.left - 2 : rect.right,
          y: Math.min(Math.max(y - 10, rect.top), Math.max(rect.top, rect.bottom - 20)), w: 3, h: 20 } };
    }
    range = rangeFromPoint(x, y);
    if (!range || !el.contains(range.startContainer)) {
      range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
    }
    rect = range.getBoundingClientRect();
    var bounds = el.getBoundingClientRect();
    return { kind: 'text', el: el, range: range,
      line: { x: rect.height ? rect.left - 1 : bounds.left, y: rect.height ? rect.top : bounds.top,
        w: 3, h: Math.min(23, Math.max(18, rect.height)) } };
  }

  function itemsAtImageDrop(drop) {
    var el = drop.el, range = drop.range;
    if (el.isContentEditable) {
      // 克隆编辑器并标记实际 DOM 边界，保留换行、标签和图片的相对顺序。
      var node = range.startContainer, path = [];
      while (node !== el) {
        path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
        node = node.parentNode;
      }
      var clone = el.cloneNode(true);
      var cloneNode = path.reduce(function (parent, index) { return parent.childNodes[index]; }, clone);
      var marker = document.createElement('span');
      marker.dataset.dropMarker = '';
      // 分离的 DOM Range 也能插到文字节点内部。
      var at = document.createRange();
      at.setStart(cloneNode, range.startOffset);
      at.collapse(true);
      at.insertNode(marker);
      return serializeBlock(clone);
    }

    var note = Store.getNote(App.noteId);
    var block = note.blocks.find(function (b) { return b.id === el.dataset.bid; });
    var items = block.items.slice();
    var container = range.startContainer;
    var element = container.nodeType === 1 ? container : container.parentElement;
    var itemEl = element.closest('[data-drop-item]');
    if (!itemEl) {
      // 换行、列表与粗体容器之间的落点，取右侧第一段原文。
      itemEl = Array.from(el.querySelectorAll('[data-drop-item]')).find(function (part) {
        return range.comparePoint(part, 0) === 1;
      });
    }
    var i = itemEl ? Number(itemEl.dataset.dropItem) : items.length;
    var item = items[i];
    if (item && item.t === 'text') {
      var offset = Number(itemEl.dataset.offset);
      if (!itemEl.dataset.mathLength && itemEl.contains(container)) {
        offset += container === itemEl && range.startOffset ? itemEl.textContent.length : range.startOffset;
      }
      items.splice(i, 1, { ...item, v: item.v.slice(0, offset) }, { t: 'drop' },
        { ...item, v: item.v.slice(offset) });
    } else {
      items.splice(i, 0, { t: 'drop' });
    }
    return items;
  }

  function applyImageDrop(st, drop, textItems) {
    var note = Store.getNote(st.noteId);
    if (!note || App.noteId !== note.id || drop.id === st.blockId && st.ordinal < 0) return;
    var source = note.blocks.find(function (b) { return b.id === st.blockId; });
    var dest = note.blocks.find(function (b) { return b.id === (drop.el ? drop.el.dataset.bid : drop.id); });
    if (!source || (drop.kind !== 'delete' && !dest)) return;
    var active = App.activeBlock;
    var sourceItems = source === dest && textItems ? textItems : (
      active && active.block === source ? serializeBlock(active.el) : source.items);
    var img, imageIndex;
    if (source.type === 'image') {
      img = { t: 'img', imageId: source.imageId, w: source.w || Math.round(st.width) };
      if (source.highlight) img.highlight = true;
      if (source.turns) img.turns = source.turns;
      if (source.fold) img.fold = source.fold;
    } else {
      var ordinal = st.ordinal;
      imageIndex = sourceItems.findIndex(function (item) { return item.t === 'img' && ordinal-- === 0; });
      if (imageIndex < 0) return;
      img = sourceItems[imageIndex];
    }
    if (textItems && !textItems.some(function (item) { return item.t === 'drop'; })) return;

    if (active && active.el.__finishEdit) active.el.__finishEdit();
    if (source.type === 'image') {
      note.blocks.splice(note.blocks.indexOf(source), 1);
    } else {
      source.items = sourceItems.slice();
      source.items.splice(imageIndex, 1);
      if (source === dest && textItems) textItems = source.items;
    }
    if (textItems) {
      var at = textItems.findIndex(function (item) { return item.t === 'drop'; });
      var left = textItems[at-1], right = textItems[at+1];
      if (left && right && left.fold && left.fold === right.fold) img.fold = left.fold;
      textItems.splice(at, 1, img);
      dest.items = textItems;
    } else if (drop.kind !== 'delete') {
      var block = source.type === 'image' ? source : Store.newBlock('image', { imageId: img.imageId });
      block.w = img.w;
      if (img.highlight) block.highlight = true;
      if (img.turns) block.turns = img.turns;
      if (img.fold) block.fold = img.fold;
      note.blocks.splice(note.blocks.indexOf(dest) + (drop.after ? 1 : 0), 0, block);
    }

    Store.setBlocks(note.id, note.blocks);
    renderBlocks(note);
    renderAll();
  }

  function editableImage(iid, w, highlight, turns) {
    var frame = document.createElement('span');
    frame.className = highlight ? 'inline-img image-highlight' : 'inline-img';
    frame.dataset.iid = iid;
    if (turns) frame.dataset.turns = turns;
    frame.dataset.w = w;
    frame.contentEditable = 'false';
    var img = document.createElement('img');
    img.src = Store.getThumbnail(iid);
    img.alt = '';
    img.draggable = false;
    frame.appendChild(img);
    addImageMenuButton(frame);
    return frame;
  }

  function insertImgAtRange(range, iid, w) {
    var img = editableImage(iid, w);
    var sel = window.getSelection();
    if (sel) { sel.removeAllRanges(); sel.addRange(range.cloneRange()); }
    range.deleteContents();
    range.insertNode(img);
    var sp = document.createTextNode('\u200b');
    img.parentNode.insertBefore(sp, img.nextSibling);
    var r3 = document.createRange();
    r3.setStart(sp, 1);
    r3.collapse(true);
    if (sel) { sel.removeAllRanges(); sel.addRange(r3); }
  }

  /* ---------- 编辑态 ---------- */
  function startEditBlock(el, note, b) {
    el.contentEditable = 'true';
    el.setAttribute('role', 'textbox');
    el.setAttribute('aria-multiline', 'true');
    el.setAttribute('aria-label', '笔记正文');
    el.classList.add('editing');
    el.innerHTML = itemsToEditable(b.items || []);
    el.focus();
    placeCaretEnd(el);
    App.activeBlock = { el: el, note: note, block: b };

    var timer = null;
    // 移出删除线再让浏览器输入，避免新字和换行继承已完成状态。
    function beforeInput(e) {
      if (!e.inputType.startsWith('insert')) return;
      var sel = window.getSelection();
      if (!sel.rangeCount) return;
      var range = sel.getRangeAt(0), node = range.startContainer;
      var parent = node.nodeType === 3 ? node.parentElement : node;
      var strike = parent.closest('s.note-strike');
      if (!strike && node.nodeType === 1 && range.startOffset) {
        var prev = node.childNodes[range.startOffset - 1];
        if (prev.nodeType === 1 && prev.matches('s.note-strike')) strike = prev;
      }
      if (!strike || !el.contains(strike)) return;
      if (!range.collapsed) range.deleteContents();
      if (!strike.isConnected) return;
      var caret = document.createElement('span');
      caret.dataset.caret = '';
      caret.textContent = '\u200b';
      if (strike.contains(range.startContainer)) {
        var tail = range.cloneRange();
        tail.setEnd(strike, strike.childNodes.length);
        var right = strike.cloneNode(false);
        right.appendChild(tail.extractContents());
        if (right.textContent || right.querySelector('br')) strike.after(right);
      }
      strike.after(caret);
      sel.collapse(caret.firstChild, 1);
    }
    function onInput() {
      if (makeTagChip(el)) { /* 刚生成了标签板块 */ }
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        saveBlockEdits(el, note, b, true);
      }, 400);
    }
    function onKey(e) {
      if (e.key === 'Backspace') {
        // 删掉紧邻的标签/图片整体
        var sel = window.getSelection();
        if (sel && sel.rangeCount && sel.isCollapsed) {
          var r = sel.getRangeAt(0);
          var prev = r.startContainer;
          if (r.startOffset === 0 && prev.parentElement) {
            var chipEl = prev.previousSibling;
            if (chipEl && chipEl.nodeType === 1 && (chipEl.dataset.tag || chipEl.dataset.iid)) {
              e.preventDefault();
              chipEl.remove();
              saveBlockEdits(el, note, b, true);
            }
          }
        }
      }
    }
    function onOutside(e) {
      if (el.contains(e.target)) return;
      // 底栏按钮不抢焦点：交给它自己的 click 处理
      if (e.target.closest && e.target.closest('#editor-bar, #ctx-menu')) return;
      finish();
    }
    function finish() {
      if (el.__finishEdit !== finish) return;
      el.__finishEdit = null;
      el.removeAttribute('role');
      el.removeAttribute('aria-multiline');
      el.removeAttribute('aria-label');
      el.removeEventListener('beforeinput', beforeInput);
      el.removeEventListener('input', onInput);
      el.removeEventListener('blur', onBlur);
      el.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onOutside, true);
      if (timer) clearTimeout(timer);
      if (el.isContentEditable) saveBlockEdits(el, note, b);
      if (App.activeBlock && App.activeBlock.el === el) App.activeBlock = null;
    }
    function onBlur() { finish(); }
    el.__finishEdit = finish;

    el.addEventListener('beforeinput', beforeInput);
    el.addEventListener('input', onInput);
    el.addEventListener('blur', onBlur);
    el.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onOutside, true);
  }

  function itemsToEditable(items) {
    return items.map(function (it) {
      if (it.t === 'text') {
        var text = RUIBU.esc(it.v || '').replace(/\n/g, '<br>');
        if (it.highlight) text = '<mark class="note-highlight">' + text + '</mark>';
        if (it.strike) text = '<s class="note-strike">' + text + '</s>';
        if (it.fold) text = '<span data-fold="' + RUIBU.esc(it.fold) + '">' + text + '</span>';
        return text;
      }
      if (it.t === 'tag') {
        return '<span class="inline-tag" contenteditable="false"' +
          (it.fold ? ' data-fold="' + RUIBU.esc(it.fold) + '"' : '') + ' data-tag="' + RUIBU.esc(it.v) + '">#' + RUIBU.esc(it.v) + '</span>';
      }
      if (it.t === 'img') {
        var frame = editableImage(it.imageId, it.w || 130, it.highlight, it.turns);
        if (it.fold) frame.dataset.fold = it.fold;
        return frame.outerHTML;
      }
      return '';
    }).join('');
  }

  function serializeBlock(el, range, selected) {
    var items = [], length = 0, line = '';
    function append(text, format, node, skip) {
      if (!text) return;
      var item = items[items.length - 1];
      if (!item || item.t !== 'text' || !Store.sameFormat(item, format)) {
        item = { t: 'text', v: '', ...format };
        items.push(item);
      }
      if (range && node) selectText(range, node, item, item.v.length, selected, skip);
      item.v += text;
      line = text.slice(-1);
      length += text.length;
    }
    (function walk(node, format) {
      for (var i = 0; i < node.childNodes.length; i++) {
        var n = node.childNodes[i];
        if (n.nodeType === 3) {
          // 光标占位符不进入正文、搜索或备份。
          var skip = node.hasAttribute('data-caret') && n === node.firstChild && n.data[0] === '\u200b' ? 1 : 0;
          append(n.data.slice(skip), format, n, skip);
          continue;
        }
        if (n.nodeType !== 1) continue;
        if (n.tagName === 'BR') { append('\n', format); continue; }
        if (n.hasAttribute('data-drop-marker')) {
          items.push({ t: 'drop' });
          continue;
        }
        var paste = imagePasteTargets.get(n);
        if (paste) { paste.offset = length; continue; }
        if (n.dataset.iid && (n.tagName === 'IMG' || n.classList.contains('inline-img'))) {
          var image = { t: 'img', imageId: n.dataset.iid, w: parseInt(n.dataset.w || n.style.width || 130, 10) || 130 };
          if (n.classList.contains('image-highlight')) image.highlight = true;
          if (n.dataset.turns & 3) image.turns = n.dataset.turns & 3;
          if (n.dataset.fold || format.fold) image.fold = n.dataset.fold || format.fold;
          if (range && range.intersectsNode(n)) selected.set(image, [0, 1]);
          items.push(image);
          line = '';
          length++;
          continue;
        }
        if (n.dataset.tag) {
          var tag = { t: 'tag', v: n.dataset.tag };
          if (n.dataset.fold || format.fold) tag.fold = n.dataset.fold || format.fold;
          if (range && range.intersectsNode(n)) selected.set(tag, [0, 1]);
          items.push(tag);
          line = '';
          length++;
          continue;
        }
        var paragraph = n.tagName === 'DIV' || n.tagName === 'P';
        if (paragraph && line && line !== '\n') append('\n', format);
        var inner = { ...format };
        if (n.matches('mark.note-highlight')) inner.highlight = true;
        if (n.matches('.note-strike')) inner.strike = true;
        if (n.dataset.fold) inner.fold = n.dataset.fold;
        walk(n, inner);
        if (paragraph && line && line !== '\n') append('\n', format);
      }
    })(el, {});
    return items.length ? items : [{ t: 'text', v: '' }];
  }

  function saveBlockEdits(el, note, b, silent) {
    b.items = serializeBlock(el);
    Store.setBlocks(note.id, note.blocks);
    if (!silent) {
      paintRich(el, b, note);
      updateImageToolUI();
      renderAll();
    }
  }

  /** 输入 "#标签 " 后按空格 → 变成标签板块，空格后面是正文 */
  function makeTagChip(el) {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    var r = sel.getRangeAt(0);
    var node = r.startContainer;
    if (node.nodeType !== 3) return false;
    var off = r.startOffset;
    var before = node.nodeValue.slice(0, off);
    var m = /(^|[\s\u00a0])#([^\s#]{1,24})[\s\u00a0]$/.exec(before);
    if (!m) return false;

    var keep = m[1];
    var tagName = m[2];
    var cutFrom = off - m[0].length + keep.length;
    var rest = node.nodeValue.slice(off);
    node.nodeValue = node.nodeValue.slice(0, cutFrom) + rest;

    var chip = document.createElement('span');
    chip.className = 'inline-tag';
    chip.contentEditable = 'false';
    chip.dataset.tag = tagName;
    chip.textContent = '#' + tagName;

    var space = document.createTextNode(' ');
    node.parentNode.insertBefore(chip, node.nextSibling);
    node.parentNode.insertBefore(space, chip.nextSibling);

    var r2 = document.createRange();
    r2.setStart(space, 1);
    r2.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r2);
    return true;
  }

  function placeCaretEnd(el) {
    try {
      var r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      var s = window.getSelection();
      s.removeAllRanges();
      s.addRange(r);
    } catch (e) { }
  }

  /* ---------- 渲染 ---------- */
  function renderBlocks(note) {
    var box = $('note-blocks');
    if (App.activeBlock && App.activeBlock.el.__finishEdit) App.activeBlock.el.__finishEdit();
    cancelImageDrag();
    clear(box);

    if (!note.blocks || !note.blocks.length) {
      note.blocks = [Store.newBlock('text', { text: '' })];
    }
    // 旧版本会把从空编辑器添加的相册照片保存为行内图。
    // 只迁移纯图片块，保留真正的图文混排和图片顺序。
    var changed = false;
    note.blocks = note.blocks.flatMap(function (block) {
      if (block.type !== 'text' || block.imageSeparator) return [block];
      var items = block.items || [];
      var images = items.filter(function (item) { return item.t === 'img'; });
      var hasText = items.some(function (item) {
        return item.t === 'tag' || item.t === 'text' && (item.v || '').replace(/\u200b/g, '').trim();
      });
      if (!images.length || hasText) return [block];
      changed = true;
      return images.map(function (item) {
        var image = Store.newBlock('image', { imageId: item.imageId });
        image.w = item.w;
        if (item.highlight) image.highlight = true;
        if (item.turns) image.turns = item.turns;
        if (item.fold) image.fold = item.fold;
        return image;
      });
    });
    // 只保留一个空的文字块（避免出现一摞「写点什么…」）
    var empties = [];
    note.blocks.forEach(function (b) {
      if (b.type === 'text' && !b.imageSeparator && blockIsEmpty(b)) empties.push(b);
    });
    if (empties.length > 1) {
      var keep = empties[empties.length - 1];
      note.blocks = note.blocks.filter(function (b) {
        return empties.indexOf(b) === -1 || b === keep;
      });
      changed = true;
    }
    if (changed) Store.setBlocks(note.id, note.blocks);

    // 跨段选区共享一个开关，收起的整块图不占网格位置。
    var folds = new Set();
    // 连续的整块图片合成「一行四个」的网格
    var i = 0;
    while (i < note.blocks.length) {
      var b = note.blocks[i];
      if (b.type === 'image') {
        var run = [];
        while (i < note.blocks.length && note.blocks[i].type === 'image' && note.blocks[i].fold === b.fold) {
          run.push(note.blocks[i++]);
        }
        if (b.fold && !folds.has(b.fold)) {
          folds.add(b.fold);
          box.insertAdjacentHTML('beforeend', RUIBU.foldButton(b.fold, expandedFolds.has(b.fold)));
          box.lastElementChild.classList.add('block-fold');
        }
        if (!b.fold || expandedFolds.has(b.fold)) box.appendChild(imageGridEl(note, run));
      } else if (b.type === 'file') {
        box.appendChild(Study.card(note,b));
        i++;
      } else {
        var textBlock = textBlockEl(note, b);
        textBlock.querySelectorAll('.note-fold').forEach(function (toggle) {
          if (folds.has(toggle.dataset.fold)) toggle.remove();
          folds.add(toggle.dataset.fold);
        });
        if (!textBlock.hasChildNodes() && b.items.length && b.items.every(function (item) { return item.fold; })) {
          i++;
          continue;
        }
        if (b.sourceFile) {
          var source = Study.source(note,b.sourceFile);
          if (source) box.appendChild(source);
        }
        box.appendChild(textBlock);
        i++;
      }
    }
    if (note.blocks[note.blocks.length - 1].type !== 'text') {
      var addText = document.createElement('button');
      addText.type = 'button';
      addText.className = 'note-add-text';
      addText.textContent = '继续写文字…';
      addText.addEventListener('click', function () { ensureActiveBlock(note, true); });
      box.appendChild(addText);
    }
    renderNoteImportProgress(note.id);
    updateImageToolUI();
  }

  function addImageMenuButton(frame) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'image-menu-button';
    button.title = '图片操作';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-haspopup', 'true');
    button.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-more"/></svg>';
    frame.appendChild(button);
  }

  function openImageMenu(button) {
    var frame = button.parentElement;
    var note = Store.getNote(App.noteId);
    if (!note) return;
    var r = button.getBoundingClientRect();
    var viewport = window.visualViewport;
    var bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    var above = r.bottom + 282 > bottom && r.top - (viewport ? viewport.offsetTop : 0) > bottom - r.bottom;
    var turns = frame.dataset.turns & 3;
    var host = frame.closest('[data-bid]');
    var parent = note.blocks.find(function (b) { return b.id === host.dataset.bid; });
    var pos = imageOrdinal(host, frame);
    var folded = host.isContentEditable ? frame.dataset.fold :
      (parent.type === 'image' ? parent : parent.items[Number(frame.dataset.dropItem)]).fold;
    openCtxMenu(r.left, above ? r.top - 4 : r.bottom + 4, [
      { label: '复制图片', icon: 'i-copy', onClick: function () { copyNoteImage(frame.dataset.iid, turns); } },
      { label: '提取文字', icon: 'i-note', onClick: function () { readNoteImage(frame.dataset.iid, turns); } },
      { label: '顺时针旋转 90°', icon: 'i-rotate', onClick: function () {
        frame.dataset.turns = (turns + 1) % 4;
        saveImageFormat(note, frame);
      }},
      { label: frame.classList.contains('image-highlight') ? '取消图片高亮' : '高亮图片',
        icon: 'i-highlight', onClick: function () { toggleImageHighlight(note, frame); } },
      { label: folded ? '取消图片折叠' : '折叠图片', icon: 'i-image', onClick: function () {
        if (App.activeBlock) App.activeBlock.el.__finishEdit();
        var item = parent.type === 'image' ? parent : parent.items.filter(function (it) { return it.t === 'img'; })[pos];
        if (!item) return;
        if (item.fold) delete item.fold;
        else item.fold = Store.uid('fold_');
        Store.setBlocks(note.id, note.blocks);
        renderBlocks(note);
        renderNotes();
      }},
      { label: '删除图片', icon: 'i-trash', danger: true, onClick: function () { deleteNoteImage(note, frame); } }
    ], above);
  }

  function readNoteImage(id, turns) {
    var src = Store.getImage(id);
    if (!src) { UI.toast('找不到这张图片'); return; }
    var ctrl = new AbortController(), body = document.createElement('div');
    var status = document.createElement('div'), result = document.createElement('textarea');
    status.setAttribute('role', 'status');
    status.textContent = '等待本机识别…';
    result.setAttribute('aria-label', '识别结果，可校对');
    result.hidden = true;
    body.append(status, result);
    UI.modal({title:'提取图片文字', bodyNode:body, actions:[
      {label:'关闭'},
      {label:'复制文字', cls:'primary', onClick:function () {
        (async function () {
          try {
            await navigator.clipboard.writeText(result.value);
            if (body.isConnected) { UI.close(); UI.toast('文字已复制'); }
          } catch (_) {
            if (!body.isConnected) return;
            result.focus();
            result.select();
            status.textContent = '已选中，请手动复制';
          }
        })();
        return false;
      }}
    ]}).then(function () { ctrl.abort(); });
    var copy = $('modal-actions').querySelector('.primary');
    copy.hidden = true;
    Promise.resolve(turns ? imagePng(src, turns) : src).then(function (source) {
      return OCR.image(source, {signal:ctrl.signal, onProgress:function (value) {
        status.textContent = '正在本机识别 · ' + Math.round(value * 100) + '%';
      }});
    }).then(function (text) {
      result.value = text;
      result.hidden = copy.hidden = !text;
      status.textContent = text ? '可校对后复制。手写字、公式和表格请对照原图。' : '未识别出文字，请尝试更清晰的图片';
    }).catch(function (err) {
      if (!ctrl.signal.aborted) status.textContent = err.message || '文字识别失败';
    });
  }

  async function copyNoteImage(id, turns) {
    var src = Store.getImage(id);
    if (!src) { UI.toast('找不到这张图片'); return; }
    if (!navigator.clipboard || !navigator.clipboard.write || typeof ClipboardItem !== 'function') {
      UI.toast('当前环境无法复制图片');
      return;
    }
    try {
      // 从点击事件发起写入，原图解码可在剪贴板接收数据前完成。
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': imagePng(src, turns) })]);
      UI.toast('图片已复制');
    } catch (error) {
      UI.toast('复制图片失败，请重试');
    }
  }

  async function imagePng(src, turns) {
    var blob = await (await fetch(src)).blob();
    if (!turns && blob.type === 'image/png') return blob;
    var image = await createImageBitmap(blob);
    try {
      var canvas = document.createElement('canvas');
      canvas.width = turns % 2 ? image.height : image.width;
      canvas.height = turns % 2 ? image.width : image.height;
      var ctx = canvas.getContext('2d');
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(turns * Math.PI / 2);
      ctx.drawImage(image, -image.width / 2, -image.height / 2);
      return await new Promise(function (resolve, reject) {
        canvas.toBlob(function (png) {
          if (png) resolve(png);
          else reject(new Error('Cannot encode clipboard image'));
        }, 'image/png');
      });
    } finally {
      image.close();
    }
  }

  async function deleteNoteImage(note, frame) {
    if (!frame.isConnected || Store.getNote(note.id) !== note) return;
    var blockEl = frame.closest('[data-bid]');
    var block = note.blocks.find(function (b) { return b.id === blockEl.dataset.bid; });
    if (!block) return;
    var ordinal = imageOrdinal(blockEl, frame);
    if (App.activeBlock && App.activeBlock.el.__finishEdit) App.activeBlock.el.__finishEdit();
    var item = block.type === 'text' && block.items.filter(function (it) { return it.t === 'img'; })[ordinal];
    if (block.type === 'text' && (!item || item.imageId !== frame.dataset.iid)) return;
    if (!await UI.confirm('删除这张图？', '将图片从这条笔记的正文中移除。', '删除')) return;
    if (Store.getNote(note.id) !== note || !note.blocks.includes(block)) return;
    if (block.type === 'image') {
      Store.setBlocks(note.id, note.blocks.filter(function (b) { return b !== block; }));
    } else {
      var index = block.items.indexOf(item);
      if (index < 0) return;
      var offset = block.items.slice(0, index).reduce(function (n, it) { return n + itemLength(it); }, 0);
      imagePasteTargets.forEach(function (target) {
        if (target.block === block && target.offset > offset) target.offset--;
      });
      block.items.splice(index, 1);
      Store.setBlocks(note.id, note.blocks);
    }
    if (App.noteId === note.id) renderBlocks(note);
    renderAll();
  }

  function toggleImageHighlight(note, frame) {
    frame.classList.toggle('image-highlight');
    saveImageFormat(note, frame);
  }

  function saveImageFormat(note, frame) {
    var el = frame.closest('[data-bid]');
    if (!note || !el || !el.isConnected) return;
    var block = note.blocks.find(function (b) { return b.id === el.dataset.bid; });
    if (!block) return;
    if (el.isContentEditable) {
      saveBlockEdits(el, note, block, true);
      return;
    }
    var item = block.type === 'image' ? block : block.items[Number(frame.dataset.dropItem)];
    setHighlight(item, frame.classList.contains('image-highlight'));
    if (frame.dataset.turns & 3) item.turns = frame.dataset.turns & 3;
    else delete item.turns;
    Store.setBlocks(note.id, note.blocks);
  }

  function setImageTool(tool) {
    imageTool = tool;
    updateImageToolUI();
  }

  function updateImageToolUI() {
    var toggle = $('note-insert-after');
    var box = $('note-blocks');
    var handles = Array.from(box.querySelectorAll(IMAGE_HANDLE));
    if (!handles.length) imageTool = null;
    var active = imageTool === 'insert-after';
    var highlighter = $('editor-bar').querySelector('.ed-highlight');
    var marking = imageTool === 'highlight';
    highlighter.setAttribute('aria-pressed', String(marking));
    highlighter.title = marking ? '取消点选图片' : '高亮文字或图片';
    highlighter.setAttribute('aria-label', highlighter.title);
    box.classList.toggle('is-image-highlighting', marking);
    toggle.classList.toggle('hidden', !handles.length);
    toggle.setAttribute('aria-pressed', String(active));
    toggle.lastElementChild.textContent = active ? '选图' : '插入';
    toggle.title = active ? '取消插入' : '在图片后插入文字或空行';
    toggle.setAttribute('aria-label', toggle.title);
    box.classList.toggle('is-image-splitting', !!imageTool);
    handles.forEach(function (handle) {
      if (imageTool) {
        handle.dataset.splitTarget = '';
        handle.setAttribute('role', 'button');
        handle.setAttribute('aria-label', active ? '在此图后插入' :
          (handle.classList.contains('image-highlight') ? '取消图片高亮' : '高亮图片'));
        handle.tabIndex = 0;
      } else if (handle.hasAttribute('data-split-target')) {
        handle.removeAttribute('data-split-target');
        handle.removeAttribute('role');
        handle.removeAttribute('aria-label');
        handle.removeAttribute('tabindex');
      }
    });
  }

  function pickImageTarget(handle) {
    var note = Store.getNote(App.noteId);
    if (imageTool === 'highlight') {
      setImageTool(null);
      toggleImageHighlight(note, handle);
      return;
    }
    var block = handle.closest('[data-bid]');
    if (!note || !block) return;
    var ordinal = imageOrdinal(block, handle);
    var r = handle.getBoundingClientRect();
    var above = r.bottom + 120 > (window.visualViewport ? window.visualViewport.height : window.innerHeight);
    openCtxMenu(r.left, above ? r.top - 4 : r.bottom + 4, [
      { label: '写文字', icon: 'i-note', onClick: function () { addImageSeparator(note, block.dataset.bid, ordinal, true); } },
      { label: '插入空行', icon: 'i-plus', onClick: function () { addImageSeparator(note, block.dataset.bid, ordinal, false); } }
    ], above);
  }

  function addImageSeparator(note, afterId, ordinal, startWriting) {
    if (App.activeBlock && App.activeBlock.el.__finishEdit) App.activeBlock.el.__finishEdit();
    var after = note.blocks.findIndex(function (block) { return block.id === afterId; });
    if (Store.getNote(note.id) !== note || after < 0) return;
    var gap = Store.newBlock('text');
    gap.imageSeparator = true;
    var blocks = note.blocks.slice();
    var anchor = blocks[after];
    var inserted = [gap];
    if (anchor.type === 'text') {
      var imageIndex = anchor.items.findIndex(function (item) {
        return item.t === 'img' && ordinal-- === 0;
      });
      if (imageIndex < 0) return;
      var rest = anchor.items.slice(imageIndex + 1);
      anchor.items = anchor.items.slice(0, imageIndex + 1);
      if (rest.length) inserted.push(Store.newBlock('text', { items: rest }));
    }
    setImageTool(null);
    blocks.splice(after + 1, 0, ...inserted);
    Store.setBlocks(note.id, blocks);
    renderBlocks(note);
    renderAll();
    if (!startWriting) return;
    var el = $('note-blocks').querySelector('[data-bid="' + gap.id + '"]');
    if (el) startEditBlock(el, note, gap);
  }

  function imageGridEl(note, run) {
    var grid = document.createElement('div');
    grid.className = 'img-grid';
    run.forEach(function (b) {
      var cell = document.createElement('div');
      cell.className = b.highlight ? 'img-cell image-highlight' : 'img-cell';
      cell.dataset.bid = b.id;
      cell.dataset.iid = b.imageId;
      if (b.turns) cell.dataset.turns = b.turns;

      var img = document.createElement('img');
      img.src = Store.getThumbnail(b.imageId);
      img.loading = 'lazy';
      img.dataset.iid = b.imageId;
      img.draggable = false;
      cell.appendChild(img);

      addImageMenuButton(cell);

      grid.appendChild(cell);
    });
    return grid;
  }

  function blockIsEmpty(b) {
    return !(b.items || []).some(function (it) {
      return (it.t === 'text' && (it.v || '').trim()) || it.t === 'img' || it.t === 'tag';
    });
  }

  /* 选区只在当前笔记内有效。阅读态按原文偏移定位，编辑态在序列化时记录。 */
  function noteSelection() {
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    var range = sel.getRangeAt(0);
    return $('note-blocks').contains(range.commonAncestorContainer) ? range : null;
  }

  function selectText(range, node, item, offset, selected, skip = 0) {
    if (!node || !range.intersectsNode(node)) return;
    var start = node === range.startContainer ? range.startOffset : 0;
    var end = node === range.endContainer ? range.endOffset : node.length;
    start = Math.max(start, skip);
    if (end > start) selectPart(selected, item, offset + start - skip, offset + end - skip);
  }

  function selectPart(selected, item, start, end) {
    var previous = selected.get(item);
    selected.set(item, [previous ? previous[0] : start, end]);
  }

  function selectRichText(range, el, items, selected) {
    el.querySelectorAll('[data-drop-item]').forEach(function (part) {
      if (!range.intersectsNode(part)) return;
      var i = Number(part.dataset.dropItem), item = items[i];
      if (item.t === 'img' || item.t === 'tag') selected.set(item, [0, 1]);
      if (item.t !== 'text') return;
      var offset = Number(part.dataset.offset);
      var math = Number(part.dataset.mathLength);
      if (!math) return selectText(range, part.firstChild, item, offset, selected);
      // KaTeX 的显示节点不对应源码字符，阅读态把整个公式作为一个单位。
      while (math > 0 && items[i] && items[i].t === 'text') {
        var length = Math.min(items[i].v.length - offset, math);
        selectPart(selected, items[i++], offset, offset + length);
        math -= length;
        offset = 0;
      }
    });
  }

  // 两段选中文字之间可能有独立的换行或 Markdown 定界符，一并纳入选区。
  function includeTextGaps(items, selected) {
    var start = -1;
    items.forEach(function (item, index) {
      if (item.t !== 'text' || (item.fold && !expandedFolds.has(item.fold) && !selected.has(item))) {
        start = -1;
        return;
      }
      if (!selected.has(item)) return;
      if (start !== -1) {
        selected.get(items[start])[1] = items[start].v.length;
        for (var j = start + 1; j < index; j++) selected.set(items[j], [0, items[j].v.length]);
        selected.get(item)[0] = 0;
      }
      start = index;
    });
  }

  function setHighlight(item, enabled) {
    if (enabled) item.highlight = true;
    else delete item.highlight;
  }

  function formatSelection(note, range, action) {
    var selected = new Map(), changes = [];
    var blocks = new Map(note.blocks.map(function (b) { return [b.id, b]; }));
    $('note-blocks').querySelectorAll('.blk-text, .img-cell').forEach(function (el) {
      if (!range.intersectsNode(el)) return;
      var block = blocks.get(el.dataset.bid);
      if (!block) return;
      var items = block.items;
      if (block.type === 'image') selected.set(block, [0, 1]);
      else if (el.isContentEditable) items = serializeBlock(el, range, selected);
      else selectRichText(range, el, items, selected);
      if (block.type === 'text') includeTextGaps(items, selected);
      changes.push({ el: el, block: block, items: items });
    });
    selected.forEach(function (_, item) {
      if (action === 'strike' && item.t !== 'text' || action !== 'fold' && item.t === 'tag') selected.delete(item);
    });
    if (!selected.size) { UI.toast(action === 'highlight' ? '请选择正文文字或图片' : '请选择正文文字'); return; }
    var enabled = Array.from(selected.keys()).some(function (item) { return !item[action]; });
    var foldId = action === 'fold' && enabled ? Store.uid('fold_') : null;
    function applyFormat(item) {
      if (!enabled) delete item[action];
      else item[action] = foldId || true;
    }
    window.getSelection().removeAllRanges();
    changes.forEach(function (change) {
      var block = change.block;
      if (block.type === 'image') {
        if (!selected.has(block)) return;
        applyFormat(block);
        if (action === 'highlight') change.el.classList.toggle('image-highlight', enabled);
        return;
      }
      var lastMarked;
      block.items = change.items.flatMap(function (item) {
        var bounds = selected.get(item);
        if (!bounds) return [item];
        if (item.t === 'img' || item.t === 'tag') { applyFormat(item); lastMarked = item; return [item]; }
        var start = bounds[0], end = bounds[1];
        var middle = { ...item, v: item.v.slice(start, end) };
        applyFormat(middle);
        lastMarked = middle;
        var parts = [middle];
        if (start) parts.unshift({ ...item, v: item.v.slice(0, start) });
        if (end < item.v.length) parts.push({ ...item, v: item.v.slice(end) });
        return parts;
      });
      if (change.el.isContentEditable && lastMarked) {
        // 保留键盘，光标停在标注末尾，后续输入不会替换刚选中的内容。
        var at = block.items.indexOf(lastMarked) + 1;
        change.el.innerHTML = itemsToEditable(block.items.slice(0, at)) +
          '<span data-caret></span>' + itemsToEditable(block.items.slice(at));
        var caret = change.el.querySelector('[data-caret]');
        // Chromium 会把边界处输入的字并入左侧的 mark，留一个普通文本落点。
        caret.textContent = '\u200b';
        window.getSelection().collapse(caret.firstChild, 1);
        if (action === 'fold') change.el.__finishEdit();
      }
    });
    Store.setBlocks(note.id, note.blocks);
    if (action === 'fold') {
      renderBlocks(note);
      renderNotes();
      return;
    }
    changes.forEach(function (change) {
      if (change.block.type === 'text' && !change.el.isContentEditable) paintRich(change.el, change.block, note);
    });
    renderNotes();
    updateImageToolUI();
  }

  /* ================= 编辑工具条 ================= */
  function bindEditorBar() {
    var bar = $('editor-bar');
    if (!bar) return;
    var pendingRange;
    bar.addEventListener('pointerdown', function (e) {
      pendingRange = null;
      if (!e.target.closest('.ed-highlight, .ed-format')) return;
      var range = noteSelection();
      if (range) pendingRange = range.cloneRange();
      e.preventDefault();
    });
    bar.addEventListener('mousedown', function (e) {
      if (e.target.closest('.ed-btn')) e.preventDefault();
    });
    bar.addEventListener('click', function (e) {
      var btn = e.target.closest('.ed-btn');
      if (!btn) return;
      var note = App.noteId ? Store.getNote(App.noteId) : null;
      if (!note) return;
      var act = btn.dataset.ed;

      if (act === 'file') {
        if (imageTool) setImageTool(null);
        var mark = reservePastePosition(note.id,true);
        if (mark) {
          imagePasteTargets.delete(mark.pasteMarker);
          mark.pasteMarker.remove();
        }
        Study.pick(note, mark && {id:mark.block.id,offset:mark.offset});
        return;
      }
      if (act === 'highlight' || act === 'strike' || act === 'fold') {
        var range = noteSelection() || (e.detail && pendingRange);
        pendingRange = null;
        if (range && !range.collapsed && $('note-blocks').contains(range.commonAncestorContainer)) {
          if (imageTool) setImageTool(null);
          formatSelection(note, range, act);
          return;
        }
        if (act === 'fold') { UI.toast('选中图文后点折叠，单张图片可用右上角「⋯」折叠'); return; }
        if (act !== 'highlight') { UI.toast('先选中文字，再点' + btn.textContent.trim()); return; }
        if (imageTool === act) { setImageTool(null); return; }
        if (!$('note-blocks').querySelector(IMAGE_HANDLE)) {
          UI.toast('先选中文字，再点高亮');
          return;
        }
        if (App.activeBlock) App.activeBlock.el.__finishEdit();
        cancelImageDrag();
        setImageTool(act);
        UI.toast('点图片切换高亮，或选中文字后再点高亮');
        return;
      }
      if (act === 'insert-after') {
        if (App.activeBlock && App.activeBlock.el.__finishEdit) App.activeBlock.el.__finishEdit();
        cancelImageDrag();
        setImageTool(imageTool === act ? null : act);
        return;
      }
      if (imageTool) setImageTool(null);
      if (act === 'canvas') {
        showNoteCanvas(note);
        return;
      }
      if (act === 'album' || act === 'camera') {
        pickImages(act, { noteId: note.id });
        return;
      }
      if (act === 'more') {
        var r = btn.getBoundingClientRect();
        openCtxMenu(r.left, r.top - 8, noteMoreMenu(note));
        return;
      }
      if (act === 'tag') {
        var tags = Store.allTags();
        var r2 = btn.getBoundingClientRect();
        var menuItems = tags.map(function (tg) {
          return {
            label: tg.tag,
            icon: 'i-hash',
            onClick: function () { insertNoteTag(note, tg.tag); }
          };
        });
        menuItems.unshift({
          label: '输入新标签', icon: 'i-plus',
          onClick: function () { insertNoteTag(note); }
        });
        openCtxMenu(r2.left, r2.top - 8, menuItems, true);
        return;
      }
    });
  }

  function insertNoteTag(note, tag) {
    var ab = ensureActiveBlock(note);
    if (!ab) return;
    var el = ab.el;
    el.focus();
    var input = document.createTextNode(tag ? ' ' : '#');
    var sel = window.getSelection();
    var range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    if (!range || !el.contains(range.startContainer) || !el.contains(range.endContainer)) {
      range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
    }
    range.collapse(false);
    range.insertNode(input);
    if (tag) {
      var chip = document.createElement('span');
      chip.className = 'inline-tag';
      chip.contentEditable = 'false';
      chip.dataset.tag = tag;
      chip.textContent = '#' + tag;
      input.before(chip);
    }
    range.setStart(input, input.length);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    saveBlockEdits(el, note, ab.block, true);
  }

  function ensureActiveBlock(note, append) {
    if (App.activeBlock && App.activeBlock.note.id === note.id && App.activeBlock.el.isContentEditable) {
      if (!append) return App.activeBlock;
      App.activeBlock.el.__finishEdit();
    }
    var last = note.blocks[note.blocks.length - 1];
    if (last && last.type !== 'text') last = null;
    if (!last) {
      last = Store.newBlock('text', { text: '' });
      note.blocks = (note.blocks || []).concat([last]);
      Store.setBlocks(note.id, note.blocks);
    }
    renderBlocks(note);
    var el = $('note-blocks').querySelector('[data-bid="' + last.id + '"]');
    if (!el) return null;
    startEditBlock(el, note, last);
    return App.activeBlock;
  }

  function noteMoreMenu(note) {
    var items = [
      pinAction(note),
      { label: '分享笔记', icon: 'i-share', onClick: function () {
        if (App.activeBlock) App.activeBlock.el.__finishEdit();
        NoteShare.open(note);
      }},
      { label: '关联笔记', icon: 'i-graph', onClick: function () { editRelatedNotes(note); } },
      { label: '查看局部关系图', icon: 'i-graph', onClick: function () { showLocalGraph(note.id); } },
      {
        label: note.kind === 'diary' ? '取消「日记」' : '设为日记', icon: 'i-calendar', onClick: function () {
          Store.updateNote(note.id, { kind: note.kind === 'diary' ? 'note' : 'diary' });
          $('note-date').textContent = fmtDate(note.createdAt) + (note.kind === 'diary' ? ' · 日记' : '');
          renderAll();
        }
      },
      {
        label: '清理重复图片', icon: 'i-image', onClick: function () {
          var r = dedupeNoteImages(note);
          if (!r.dup && !r.nodes) { UI.toast('没有重复图片'); return; }
          renderBlocks(note);
          if (note.canvas) renderInlineCanvas(note);
          renderAll();
          UI.toast('已清理 ' + r.dup + ' 张重复图片');
        }
      },
      { sep: true },
      {
        label: '删除笔记', icon: 'i-trash', danger: true, onClick: function () {
          UI.confirm('删除这条笔记？', '笔记及其画布都会被删除，无法恢复。', '删除').then(function (ok) {
            if (!ok) return;
            Store.deleteNote(note.id);
            closeNote(true);
            renderAll();
            UI.toast('已删除');
          });
        }
      }
    ];
    return items;
  }

  /* ================= 选图（相册 / 拍照） ================= */
  function pickImages(mode, request) {
    if (request.noteId) request.target = imageInsertTarget(request.noteId);
    if (mode === 'camera' && !/Android/i.test(navigator.userAgent)) {
      openComputerCamera(request);
      return;
    }
    var input = (mode === 'camera') ? $('file-camera') : $('file-image');
    if (!input) return;
    App.imageRequest = request;
    input.value = '';
    input.click();
  }

  async function openComputerCamera(request) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      UI.toast('当前页面无法访问摄像头');
      return;
    }
    var stream;
    var noteId = App.noteId;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      if (App.noteId !== noteId) return;
      var view = document.createElement('video');
      view.className = 'camera-preview';
      view.autoplay = true;
      view.muted = true;
      view.playsInline = true;
      view.srcObject = stream;
      var canvas = await UI.modal({
        title: '拍照', bodyNode: view, actions: [
          { label: '取消', value: null },
          { label: '拍照', cls: 'primary', onClick: function () {
            if (!view.videoWidth) return false;
            var frame = document.createElement('canvas');
            frame.width = view.videoWidth;
            frame.height = view.videoHeight;
            frame.getContext('2d').drawImage(view, 0, 0);
            return frame;
          } }
        ]
      });
      if (canvas && App.noteId === noteId) {
        var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', .9); });
        if (blob && App.noteId === noteId) {
          await onFilesPicked([new File([blob], 'photo.jpg', { type: 'image/jpeg' })], request);
        }
      }
    } catch (e) {
      UI.toast('无法打开摄像头，请检查权限和设备');
    } finally {
      if (stream) stream.getTracks().forEach(function (track) { track.stop(); });
    }
  }

  /** 图片插进当前笔记：有正在编辑的块就插在光标处，否则追加一个新块 */
  function imageInsertTarget(noteId, allowEmpty) {
    var ab = App.activeBlock;
    if (!ab || ab.note.id !== noteId || !ab.el.isConnected || !ab.el.isContentEditable) return null;
    if (!allowEmpty && !serializeBlock(ab.el).some(function (item) {
      return item.t === 'tag' || item.t === 'text' && item.v.trim();
    })) return null;
    var sel = window.getSelection();
    var range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    if (!range || !ab.el.contains(range.startContainer) || !ab.el.contains(range.endContainer)) {
      range = document.createRange();
      range.selectNodeContents(ab.el);
      range.collapse(false);
    }
    return { block: ab.block, editor: ab.el, range: range.cloneRange() };
  }

  function insertImagesIntoNote(note, ids, target) {
    if (!note || !ids.length) return;
    if (target && target.pasteMarker && insertPastedImages(note, ids, target)) return;
    var ab = App.activeBlock;
    var editing = ab && ab.note.id === note.id && ab.el.isConnected && ab.el.isContentEditable;
    if (target && editing && ids.length === 1 && target.editor === ab.el &&
        ab.el.contains(target.range.startContainer) && ab.el.contains(target.range.endContainer)) {
      insertImgAtRange(target.range, ids[0], 130);
      saveBlockEdits(ab.el, note, ab.block, true);
      return;
    }
    if (editing) ab.el.__finishEdit();
    var blocks = (note.blocks || []).slice();
    var news = ids.map(function (id) { return Store.newBlock('image', { imageId: id }); });
    var targetIndex = target ? blocks.indexOf(target.block) : -1;
    if (targetIndex >= 0) blocks.splice(targetIndex + 1, 0, ...news);
    else blocks = blocks.concat(news);
    Store.setBlocks(note.id, blocks);
    if (App.noteId === note.id && !$('sheet-note').classList.contains('hidden')) renderBlocks(note);
    renderAll();
  }

  async function appendImagesToNote(noteId, ids, target) {
    var note = Store.getNote(noteId);
    if (!note) return false;
    insertImagesIntoNote(note, ids, target);
    await syncNoteCanvasImages(note);
    return true;
  }

  /* ================= 清理重复图片 ================= */
  function imgFingerprint(src) {
    if (!src) return 'g:empty';
    var h = 5381, n = src.length;
    for (var i = 0; i < n; i++) h = ((h * 33) ^ src.charCodeAt(i)) >>> 0;
    return 'g:' + n + ':' + h;
  }

  function dedupeNoteImages(note) {
    var seen = Object.create(null), removed = Object.create(null), dup = 0;
    (note.blocks || []).forEach(function (b) {
      var iid = b.type === 'image' ? b.imageId : null;
      if (iid) {
        var k0 = imgFingerprint(Store.getImage(iid));
        if (seen[k0]) { removed[iid] = 1; dup++; }
        else seen[k0] = 1;
      }
      (b.items || []).forEach(function (it) {
        if (it.t !== 'img') return;
        var k = imgFingerprint(Store.getImage(it.imageId));
        if (seen[k]) { removed[it.imageId] = 1; dup++; }
        else seen[k] = 1;
      });
    });

    var blocks = (note.blocks || []).slice();
    blocks = blocks.filter(function (b) {
      if (b.type === 'image' && removed[b.imageId]) return false;
      return true;
    }).map(function (b) {
      if (b.type !== 'text') return b;
      var seen2 = Object.create(null);
      b.items = (b.items || []).filter(function (it) {
        if (it.t !== 'img') return true;
        var k = imgFingerprint(Store.getImage(it.imageId));
        if (seen2[k]) { dup++; return false; }
        seen2[k] = 1;
        return true;
      });
      if (!b.items.length) b.items = [{ t: 'text', v: '' }];
      return b;
    });

    var canvas = note.canvas;
    var removedNodes = 0;
    if (canvas && (canvas.nodes || []).length) {
      var seenImg = Object.create(null), keepNodes = [], dead = Object.create(null);
      canvas.nodes.forEach(function (n) {
        if (n.type === 'image' && n.imageId) {
          if (removed[n.imageId]) { dead[n.id] = 1; removedNodes++; return; }
          if (seenImg[n.imageId]) { dead[n.id] = 1; removedNodes++; return; }
          seenImg[n.imageId] = 1;
        }
        keepNodes.push(n);
      });
      if (removedNodes) {
        canvas.nodes = keepNodes;
        canvas.edges = (canvas.edges || []).filter(function (e) { return !dead[e.from] && !dead[e.to]; });
      }
    }

    if (!dup && !removedNodes) return { dup: 0, nodes: 0 };
    note.blocks = blocks;
    var patch = { blocks: blocks };
    if (removedNodes) patch.canvas = canvas;
    Store.updateNote(note.id, patch);
    return { dup: dup, nodes: removedNodes };
  }

  /* ================= 内嵌画布（笔记下方） ================= */
  var inlineRender = 0;

  function destroyInline() {
    inlineRender++;
    if (App.inlineBoard) { App.inlineBoard.destroy(); App.inlineBoard = null; }
    var tb = $('ic-toolbar');
    if (tb) tb.classList.add('hidden');
  }

  function isNoteCanvasCollapsed(noteId) {
    var ids = Store.state.ui && Store.state.ui.collapsedCanvases;
    return Array.isArray(ids) && ids.includes(noteId);
  }

  function setNoteCanvasCollapsed(noteId, collapsed) {
    var ui = Store.state.ui || (Store.state.ui = {});
    var ids = new Set(Array.isArray(ui.collapsedCanvases) ? ui.collapsedCanvases : []);
    if (collapsed) ids.add(noteId);
    else ids.delete(noteId);
    ui.collapsedCanvases = Array.from(ids);
    Store.saveNow();
  }

  function showNoteCanvas(note) {
    if (document.body.classList.contains('reading-beside')) Materials.close();
    if (note.kind === 'diary') return;
    if (App.activeBlock && App.activeBlock.el.__finishEdit) App.activeBlock.el.__finishEdit();
    ensureNoteCanvas(note);
    if (isNoteCanvasCollapsed(note.id)) setNoteCanvasCollapsed(note.id, false);
    if (!App.inlineBoard) renderInlineCanvas(note, true);
    $('note-canvas-inline').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderInlineCanvas(note, preserveView) {
    var wrap = $('note-canvas-inline');
    var button = $('note-canvas-btn');
    var label = note && note.canvas ? '查看画布' : '创建画布';
    button.classList.toggle('hidden', !note || note.kind === 'diary');
    button.lastElementChild.textContent = '画布';
    button.title = label;
    destroyInline();
    if (!note || !note.canvas) {
      wrap.classList.add('hidden');
      renderCanvasImportProgress();
      return;
    }
    var collapsed = isNoteCanvasCollapsed(note.id);
    wrap.classList.toggle('is-collapsed', collapsed);
    var toggle = wrap.querySelector('[data-ic="toggle"]');
    toggle.textContent = collapsed ? '展开画布' : '收起';
    toggle.setAttribute('aria-expanded', String(!collapsed));
    wrap.classList.remove('hidden');
    renderCanvasImportProgress();
    syncNoteCanvasImages(note);
    if (collapsed) return;
    var generation = inlineRender;

    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        if (generation !== inlineRender || App.noteId !== note.id) return;
        var host = $('ic-host');
        if (!host) return;
        App.inlineBoard = new CanvasBoard(host, {
          editable: true,
          onChange: function (d) { storeNoteCanvas(note, d, true); },
          onViewChange: function (d) { storeNoteCanvas(note, d); },
          onOpenImage: function (nodeId) { viewCanvasImage(App.inlineBoard, nodeId); },
          onSelectionChange: function (sid) {
            $('ic-toolbar').classList.toggle('hidden', !sid);
            var n = sid && App.inlineBoard ? App.inlineBoard.getNode(sid) : null;
            $('ic-toolbar').dataset.img = n && n.type === 'image' ? '1' : '0';
          }
        });

        var d = note.canvas;
        App.inlineBoard.setData(d);
        var hasContent = (d.nodes || []).length > 0;
        var hasView = d.view && (d.view.x !== 0 || d.view.y !== 0 || d.view.scale !== 1);

        if (!hasContent) {
          var r = host.getBoundingClientRect();
          App.inlineBoard.view = { x: r.width / 2, y: r.height / 2, scale: 1 };
          App.inlineBoard._applyView();
        } else if (!hasView || !preserveView && (!contentFits(App.inlineBoard, host) || App.inlineBoard.view.scale < 0.35)) {
          App.inlineBoard.fitView();
        }
      });
    });
  }

  /* ================= 画布 ================= */
  function openCanvas(ctx) {
    var note = ctx.mode === 'note' ? Store.getNote(ctx.noteId) : null;
    if (ctx.mode === 'note' && !note) return;
    App.ctx = ctx;
    $('sheet-canvas').classList.remove('hidden');
    renderCanvasImportProgress();
    pushLayer('canvas', function () { closeCanvas(); });

    var title = '', data = null;
    if (ctx.mode === 'note') {
      title = '笔记画布';
      ensureNoteCanvas(note);
      syncNoteCanvasImages(note);
    } else {
      var b = Store.getBoard(ctx.boardId);
      title = b.title;
      data = { nodes: b.nodes, edges: b.edges, view: b.view };
    }
    $('canvas-title').textContent = title;
    $('canvas-minimize').classList.toggle('hidden', !note || App.noteId !== note.id);
    $('dock-add-note').classList.toggle('hidden', ctx.mode !== 'board');

    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        if (App.ctx !== ctx || $('sheet-canvas').classList.contains('hidden')) return;
        if (App.board) { App.board.destroy(); App.board = null; }
        App.board = new CanvasBoard($('canvas-host'), {
          editable: true,
          onChange: function (d) { saveCanvas(d, true); },
          onViewChange: function (d) { saveCanvas(d); },
          onOpenNote: function (noteId) {
            if (ctx.mode === 'board') {
              $('sheet-canvas').classList.add('hidden');
              openNote(noteId);
            }
          },
          onOpenImage: function (nodeId) { viewCanvasImage(App.board, nodeId); },
          onSelectionChange: function (id) {
            $('node-toolbar').classList.toggle('hidden', !id);
            var n = id && App.board ? App.board.getNode(id) : null;
            $('node-toolbar').dataset.img = n && n.type === 'image' ? '1' : '0';
          }
        });

        if (note) data = note.canvas;
        else {
          var current = Store.getBoard(ctx.boardId);
          if (current) data = { nodes: current.nodes, edges: current.edges, view: current.view };
        }
        if (data) {
          App.board.setData(data);
          var hasContent = (data.nodes || []).length > 0;
          var hasView = data.view && (data.view.x !== 0 || data.view.y !== 0 || data.view.scale !== 1);
          if (!hasContent) {
            centerCanvas();
          } else if (!hasView || !nodesVisible() || App.board.view.scale < 0.35) {
            // 换了设备/窗口尺寸后，旧的视角可能把内容推到屏幕外
            App.board.fitView();
          }
        } else {
          centerCanvas();
        }
      });
    });
  }

  /** 当前视角下是否还有节点可见（至少 40px 露出） */
  function contentVisible(board, hostEl, nodes) {
    if (!board || !hostEl) return false;
    var r = hostEl.getBoundingClientRect();
    return (nodes || board.nodes).some(function (n) {
      var sx = board.view.x + n.x * board.view.scale;
      var sy = board.view.y + n.y * board.view.scale;
      var sw = n.w * board.view.scale, sh = n.h * board.view.scale;
      var ox = Math.min(sx + sw, r.width) - Math.max(sx, 0);
      var oy = Math.min(sy + sh, r.height) - Math.max(sy, 0);
      return ox > 40 && oy > 40;
    });
  }

  /* 全部节点是否都完整落在视口内（内嵌画布用，换设备后自动复位） */
  function contentFits(board, hostEl, nodes) {
    if (!board || !board.nodes.length || !hostEl) return false;
    var r = hostEl.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    return (nodes || board.nodes).every(function (n) {
      var sx = board.view.x + n.x * board.view.scale;
      var sy = board.view.y + n.y * board.view.scale;
      var sw = n.w * board.view.scale, sh = n.h * board.view.scale;
      return sx >= -8 && sy >= -8 && sx + sw <= r.width + 8 && sy + sh <= r.height + 8;
    });
  }

  function nodesVisible() {
    return contentVisible(App.board, $('canvas-host'));
  }

  function centerCanvas() {
    var r = $('canvas-host').getBoundingClientRect();
    App.board.view = { x: r.width / 2, y: r.height / 2, scale: 1 };
    App.board._applyView();
  }

  /**
   * bump=true 表示内容真的变了（会更新 updatedAt，从而同步到其他设备）；
   * 只是平移/缩放视角时不 bump，避免各端视角互相打架。
   */
  function saveCanvas(d, bump) {
    if (!App.ctx) return;
    if (App.ctx.mode === 'note') {
      var note = Store.getNote(App.ctx.noteId);
      if (!note) return;
      storeNoteCanvas(note, d, bump);
    } else {
      var b = Store.getBoard(App.ctx.boardId);
      if (b) {
        b.nodes = d.nodes; b.edges = d.edges; b.view = d.view;
        if (bump) b.updatedAt = Date.now();
        Store.save();
      }
    }
  }

  function closeCanvas() {
    var wasNote = App.ctx && App.ctx.mode === 'note';
    var nid = App.noteId;
    if (App.board) { App.board.destroy(); App.board = null; }
    $('sheet-canvas').classList.add('hidden');
    $('node-toolbar').classList.add('hidden');
    App.ctx = null;
    renderCanvasImportProgress();
    renderAll();
    // 从笔记里打开的画布：退回去时把笔记页恢复出来（不再压入新层级）
    if (wasNote && nid) {
      var note = Store.getNote(nid);
      if (note) {
        App.noteId = nid;
        renderBlocks(note);
        $('sheet-note').classList.remove('hidden');
        renderInlineCanvas(note);
      }
    }
  }

  function storeNoteCanvas(note, patch, bump) {
    var data = Object.assign({}, note.canvas, patch);
    if (bump) Store.updateNote(note.id, { canvas: data });
    else { note.canvas = data; Store.save(); }
  }

  function ensureNoteCanvas(note) {
    if (note.canvas) return;
    var nodes = note.imageIds.length ? [] : [{
        id: Store.uid('nd_'), type: 'text',
        text: '在这里放图片、写关键词，用箭头连起来',
        x: 0, y: 0, w: 200, h: 70
    }];
    storeNoteCanvas(note, { nodes: nodes, edges: [], view: { x: 0, y: 0, scale: 1 }, copiedImageIds: [] }, true);
  }

  async function canvasImageNodes(ids) {
    return Promise.all(ids.map(async function (id) {
      var size = Store.imageSize(id) || await imgSize(Store.getImage(id));
      var scale = Math.min(250 / size.w, 200 / size.h);
      return { id: Store.uid('nd_'), type: 'image', imageId: id,
        w: Math.max(56, Math.round(size.w * scale)), h: Math.max(36, Math.round(size.h * scale)) };
    }));
  }

  function placeCanvasImageNodes(nodes, added) {
    var left = nodes.length ? nodes.reduce(function (x, node) { return Math.min(x, node.x); }, Infinity) : 0;
    var top = nodes.length ? nodes.reduce(function (y, node) { return Math.max(y, node.y + node.h); }, -Infinity) + 26 : 0;
    var columns = added.length <= 2 ? added.length : added.length <= 6 ? 2 : 3;
    added.forEach(function (node, index) {
      node.x = left + (index % columns) * 276;
      node.y = top + Math.floor(index / columns) * 226;
    });
    return nodes.concat(added);
  }

  function refreshCanvasImages(board, nodes, added) {
    if (!board) return;
    board.nodes = nodes;
    board.render();
    if (!board.host.clientWidth || !board.host.clientHeight || contentFits(board, board.host, added)) return;
    board.fitView();
    if (!contentFits(board, board.host, added)) board.fitView(false, added);
  }

  function addNoteCanvasImages(note, added, copiedImageIds) {
    if (!note.canvas || !added.length) return;
    var nodes = placeCanvasImageNodes(note.canvas.nodes || [], added);
    var patch = { nodes: nodes };
    if (copiedImageIds) patch.copiedImageIds = copiedImageIds;
    storeNoteCanvas(note, patch, true);
    if (App.noteId === note.id) refreshCanvasImages(App.inlineBoard, nodes, added);
    if (App.ctx && App.ctx.mode === 'note' && App.ctx.noteId === note.id) refreshCanvasImages(App.board, nodes, added);
  }

  async function syncNoteCanvasImages(note) {
    if (!note.canvas) return;
    var ids = new Set(note.imageIds);
    if (!Array.isArray(note.canvas.copiedImageIds)) {
      var existing = (note.canvas.nodes || []).map(function (node) { return node.imageId; });
      storeNoteCanvas(note, { copiedImageIds: Array.from(new Set(existing.filter(function (id) { return ids.has(id); }))) });
    }
    var known = new Set(note.canvas.copiedImageIds);
    var missing = Array.from(ids).filter(function (id) { return !known.has(id) && Store.getImage(id); });
    if (!missing.length) return;
    var candidates = await canvasImageNodes(missing);
    if (Store.getNote(note.id) !== note || !note.canvas) return;
    // Other imports may have finished reading images in the meantime.
    var copied = new Set(note.canvas.copiedImageIds || []);
    var current = new Set(note.imageIds);
    var added = candidates.filter(function (node) {
      if (!current.has(node.imageId) || copied.has(node.imageId)) return false;
      copied.add(node.imageId);
      return true;
    });
    addNoteCanvasImages(note, added, Array.from(copied));
  }

  async function addImagesToCanvas(ctx, ids) {
    if (!ids.length) return false;
    var added = await canvasImageNodes(ids);
    if (ctx.mode === 'note') {
      var note = Store.getNote(ctx.noteId);
      if (!note || !note.canvas) return false;
      addNoteCanvasImages(note, added);
    } else {
      var board = Store.getBoard(ctx.boardId);
      if (!board) return false;
      board.nodes = placeCanvasImageNodes(board.nodes || [], added);
      board.updatedAt = Date.now();
      Store.save();
      if (App.ctx && App.ctx.boardId === ctx.boardId) refreshCanvasImages(App.board, board.nodes, added);
    }
    return true;
  }

  /* ================= AI 问答（DeepSeek） ================= */
  function renderAI() {
    var log = $('ai-log');
    if (!log) return;
    clearAISelection();
    ModelSettings.render();
    clear(log);
    if (AI.history.length) {
      var bar = document.createElement('div');
      bar.className = 'ai-bar';
      var cnt = document.createElement('span');
      cnt.textContent = '共 ' + AI.history.length + ' 条记录';
      var clr = document.createElement('button');
      clr.className = 'ai-clearbtn';
      clr.textContent = '清空对话';
      clr.addEventListener('click', function () {
        UI.confirm('清空 AI 对话？', '只清空聊天记录，不影响笔记。', '清空').then(function (ok) {
          if (!ok) return;
          AI.clearHistory();
          App.aiImgs = [];
          renderAI();
          renderAiAttach();
        });
      });
      bar.appendChild(cnt);
      bar.appendChild(clr);
      log.appendChild(bar);
    }
    if (!AI.history.length) {
      var h = document.createElement('div');
      h.className = 'ai-hello';
      var ready = AI.hasKey();
      h.innerHTML = '<span class="empty-emblem"><svg class="ico"><use href="#i-spark"/></svg></span>' +
        '<h2>AI 问答</h2><p>' + (ready ? '想从哪里开始？回答中有用的片段可以直接加入笔记。' : '接入自己的 AI 模型，和我一起梳理知识、准备复习。') + '</p>';
      var prompts = ready ? [['讲懂一个概念', '请用生活中的例子讲解这个概念，最后出一道自测题。概念是 '],
        ['安排复习', '请帮我制定一个可执行的复习计划。我需要复习的内容是 ']] : [['设置 AI 模型']];
      prompts.forEach(function (p) {
        var btn = document.createElement('button');
        btn.textContent = p[0];
        btn.className = ready ? 'learn-secondary' : 'learn-primary';
        btn.onclick = function () {
          if (!ready) { switchTab('settings'); return; }
          var field = $('ai-text');
          field.value = p[1] + field.value;
          field.dispatchEvent(new Event('input'));
          field.focus();
        };
        h.appendChild(btn);
      });
      log.appendChild(h);
    }
    AI.history.forEach(function (m) {
      log.appendChild(aiMsgEl(m));
    });
    log.scrollTop = log.scrollHeight;
    AI.saveHistory();
  }

  function aiMsgEl(m) {
    var wrap = document.createElement('div');
    wrap.className = 'ai-msg ' + (m.role === 'user' ? 'user' : 'bot');
    var av = document.createElement('div');
    av.className = 'ai-avatar';
    av.textContent = m.role === 'user' ? '我' : 'AI';

    var body = document.createElement('div');
    body.className = 'ai-body';
    var name = document.createElement('div');
    name.className = 'ai-name';
    name.textContent = m.role === 'user' ? '你' : m.requestedModel
      ? ModelSettings.resultLabel({provider:m.provider,model:m.requestedModel},m)
      : AI.label(m.provider || 'deepseek', m.model);
    var text = document.createElement('div');
    text.className = 'ai-text';
    if (m.role === 'user') text.textContent = m.content;
    else text.innerHTML = RUIBU.inline(m.content);

    body.appendChild(name);
    body.appendChild(text);

    if (m.images && m.images.length) {
      var iw = document.createElement('div');
      iw.className = 'ai-imgs';
      m.images.forEach(function (iid) {
        var im = document.createElement('img');
        im.src = Store.getImage(iid);
        im.draggable = false;
        iw.appendChild(im);
      });
      body.appendChild(iw);
    }

    if (m.role === 'assistant' && m.content.indexOf('⚠️') !== 0) {
      var acts = document.createElement('div');
      acts.className = 'ai-acts';

      var add = document.createElement('button');
      add.className = 'ai-act primary';
      add.innerHTML = '<svg class="ico"><use href="#i-plus"/></svg><span>加到笔记</span>';
      add.addEventListener('click', function () {
        addTextToNote(AI.toNoteText(m.q || '', m.content), text, acts);
      });

      var copy = document.createElement('button');
      copy.className = 'ai-act';
      copy.innerHTML = '<svg class="ico"><use href="#i-note"/></svg><span>复制</span>';
      copy.addEventListener('click', function () {
        copyText(m.content).then(function () { UI.toast('已复制'); });
      });

      acts.appendChild(add);
      acts.appendChild(copy);
      body.appendChild(acts);
    }

    wrap.appendChild(av);
    wrap.appendChild(body);
    return wrap;
  }

  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t);
    return new Promise(function (resolve) {
      var ta = document.createElement('textarea');
      ta.value = t;
      ta.style.cssText = 'position:fixed;left:-9999px;';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e) { }
      document.body.removeChild(ta);
      resolve();
    });
  }

  /** 输入框上方：待发送的图片缩略图 */
  function renderAiAttach() {
    var row = $('ai-attach');
    if (!row) return;
    clear(row);
    var imgs = App.aiImgs || [];
    row.classList.toggle('hidden', !imgs.length && !hasPendingAIImages());
    imgs.forEach(function (iid, idx) {
      var wrap = document.createElement('div');
      wrap.className = 'ai-attach-item';
      var im = document.createElement('img');
      im.src = Store.getImage(iid);
      im.draggable = false;
      var x = document.createElement('button');
      x.textContent = '✕';
      x.addEventListener('click', function () {
        App.aiImgs.splice(idx, 1);
        renderAiAttach();
      });
      wrap.appendChild(im);
      wrap.appendChild(x);
      row.appendChild(wrap);
    });
    imageImports.forEach(function (job) { if (job.request.ai) row.appendChild(job.node); });
  }
  function appendTyping(settings) {
    var log = $('ai-log');
    var wrap = document.createElement('div');
    wrap.className = 'ai-msg bot';
    wrap.innerHTML = '<div class="ai-avatar">AI</div>' +
      '<div class="ai-body"><div class="ai-name"></div>' +
      '<div class="ai-typing"><i></i><i></i><i></i><span style="margin-left:6px">正在想…</span></div></div>';
    log.appendChild(wrap);
    wrap.querySelector('.ai-name').textContent = AI.label(settings.provider, settings.model);
    log.scrollTop = log.scrollHeight;
    return wrap;
  }

  function updateAISend() {
    var btn = $('ai-send');
    if (btn) btn.disabled = AI.busy || hasPendingAIImages();
    $('ai-use-provider').disabled = AI.busy;
  }

  async function aiSend() {
    var ta = $('ai-text');
    if (!ta || AI.busy || hasPendingAIImages()) return;
    var q = ta.value.trim();
    if (!q) return;
    var config = AI.config();
    if (!config.key) {
      UI.toast('先去 设置 → AI 填 API Key');
      switchTab('settings');
      return;
    }
    ta.value = '';
    ta.style.height = 'auto';

    var imgs = (App.aiImgs || []).slice();
    App.aiImgs = [];
    renderAiAttach();

    AI.history.push({ role: 'user', content: q, images: imgs, provider: config.provider, model: config.model });
    renderAI();
    AI.busy = true;
    updateAISend();
    var typing = appendTyping(config);

    var sys = '你是 RUIBU 中的学习助手。按用户的目标和语言回答，先直接回应问题，再按难度给出必要依据、例子或完整推导。' +
      '看清图中文字与条件，区分事实、推断和建议。缺少关键信息时明确指出，不捏造来源。数学公式用 LaTeX。';
    if ($('chat-use-memory').checked) sys += Memory.instruction(Memory.context());
    $('chat-use-memory').checked = true;
    var msgs = [{ role: 'system', content: sys }].concat(
      AI.history.filter(function (m) {
        return (m.provider || 'deepseek') === config.provider && !m.content.startsWith('⚠️');
      }).slice(-9).map(function (m) {
        if (m.role === 'user' && m.images && m.images.length) {
          return {
            role: 'user',
            content: [{ type: 'text', text: m.content }].concat(m.images.map(function (iid) {
              return { type: 'image_url', image_url: { url: Store.getImage(iid) } };
            }))
          };
        }
        return { role: m.role, content: m.content };
      })
    );

    var partial = null;
    var r = await AI.chat(msgs, config, undefined, function(text) {
      if (!typing.isConnected) return;
      var log = $('ai-log');
      var follow = log.scrollHeight-log.scrollTop-log.clientHeight < 80;
      if (!partial) {
        partial = typing.querySelector('.ai-typing');
        partial.className = 'ai-text';
        partial.style.whiteSpace = 'pre-wrap';
      }
      partial.textContent = text;
      if (follow) log.scrollTop = log.scrollHeight;
    });
    AI.busy = false;
    if (typing && typing.parentNode) typing.parentNode.removeChild(typing);

    if (!r.ok) {
      AI.history.push({ role: 'assistant', content: '⚠️ ' + r.error, provider: config.provider, model: config.model });
    } else {
      AI.history.push({ role: 'assistant', content: r.text, q: q, provider: config.provider, model: r.model || config.model,
        requestedModel: config.model, returnedModel: r.returnedModel || '', usage: r.usage });
    }
    renderAI();
    updateAISend();
  }

  /** 把一段文字加进某条笔记（优先当前打开的笔记） */
  async function addTextToNote(text, sourceEl, actsEl) {
    if (!text || !text.trim()) { UI.toast('没有内容'); return; }
    var notes = Store.state.notes;
    if (!notes.length) {
      var n = Store.createNote({ text: text, kind: 'note' });
      Store.save();
      renderAll();
      UI.toast('已新建一条笔记');
      return;
    }

    var items = notes.map(function (n) {
      var preview = RUIBU.prettyPlain(n.text || '', 34) || '（只有图片）';
      if (n.id === App.noteId) preview += '  ← 正在编辑';
      if (n.kind === 'diary') preview = '日记 · ' + preview;
      return {
        id: n.id,
        text: preview,
        createdAt: n.createdAt,
        tags: n.tags,
        imageIds: n.imageIds
      };
    });

    var picked = await UI.pick(items, '加到哪条笔记');
    if (!picked || !picked.id) return;
    var note = Store.getNote(picked.id);
    if (!note) return;

    var block = Store.newBlock('text', { text: text });
    note.blocks = (note.blocks || []).concat([block]);
    Store.setBlocks(note.id, note.blocks);

    if (App.noteId === note.id) renderBlocks(Store.getNote(note.id));
    renderAll();
    UI.toast('已加到「' + (RUIBU.prettyPlain(note.text || '', 12) || '笔记') + '」');
  }

  var aiSelection = '';

  function clearAISelection() {
    aiSelection = '';
    $('ai-add-selection').classList.add('hidden');
  }

  function onAINoteSelection() {
    var selection = window.getSelection();
    var element = function (n) { return n && (n.nodeType === 1 ? n : n.parentElement); };
    var first = selection && element(selection.anchorNode);
    var last = selection && element(selection.focusNode);
    var message = first && first.closest('#ai-log .bot .ai-text');
    if (!message || !last || !message.contains(last) || selection.isCollapsed || !String(selection).trim()) {
      clearAISelection();
      return;
    }
    aiSelection = String(selection).trim();
    $('ai-add-selection').classList.remove('hidden');
  }

  function bindAI() {
    var ta = $('ai-text');
    var send = $('ai-send');
    if (!ta || !send) return;

    var autoGrow = function () {
      ta.style.height = 'auto';
      ta.style.height = Math.min(140, ta.scrollHeight) + 'px';
    };
    ta.addEventListener('input', autoGrow);
    ta.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        aiSend();
      }
    });
    send.addEventListener('click', aiSend);

    var addImg = $('ai-addimg');
    if (addImg) {
      addImg.addEventListener('click', function () {
        pickImages('album', { ai: true });
      });
    }

    var addSelection = $('ai-add-selection');
    addSelection.addEventListener('pointerdown', function (e) { e.preventDefault(); });
    addSelection.addEventListener('click', function () {
      var text = aiSelection;
      clearAISelection();
      window.getSelection().removeAllRanges();
      if (text) addTextToNote(text);
    });
    document.addEventListener('selectionchange', function () {
      if (App.tab === 'ai') onAINoteSelection();
    });
    ModelSettings.bind(function(){ switchTab('settings'); });
  }

  /* ================= 日记 ================= */
  function dayKey(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  function diaryDate(offset) {
    var date = new Date();
    date.setDate(date.getDate() - offset);
    return date;
  }

  function shortDiaryDate(date) {
    return (date.getMonth() + 1) + '月' + date.getDate() + '日';
  }

  function selectedDiaryDate() {
    for (var i = 0; i <= 3; i++) {
      var date = diaryDate(i);
      if (!App.diaryDay || dayKey(date) === App.diaryDay) return date;
    }
    return null;
  }

  function updateDiaryWriteButton() {
    var date = selectedDiaryDate();
    var button = $('btn-new-diary');
    button.disabled = !date;
    button.textContent = date && dayKey(date) !== dayKey(Date.now()) ? '补写 ' + shortDiaryDate(date) : '写日记';
  }

  function renderDiary() {
    var list = $('diary-list');
    if (!list) return;
    clear(list);

    var all = Store.state.notes.filter(function (n) { return n.kind === 'diary'; });
    all.sort(function (a, b) { return b.createdAt - a.createdAt; });

    // 顶部日期条：最近 14 天
    var strip = $('diary-strip');
    clear(strip);
    var wd = ['日', '一', '二', '三', '四', '五', '六'];
    var have = Object.create(null);
    all.forEach(function (n) { have[dayKey(n.createdAt)] = (have[dayKey(n.createdAt)] || 0) + 1; });
    for (var i = 13; i >= 0; i--) {
      var d = diaryDate(i);
      var key = dayKey(d.getTime());
      var b = document.createElement('button');
      b.className = 'diary-day' + (have[key] ? ' has' : '');
      b.classList.toggle('active', key === (App.diaryDay || dayKey(Date.now())));
      b.innerHTML = '<b>' + shortDiaryDate(d) + '</b><span>周' + wd[d.getDay()] + '</span>';
      b.dataset.day = key;
      b.addEventListener('click', function () {
        Array.prototype.forEach.call(strip.querySelectorAll('.diary-day'), function (x) {
          x.classList.remove('active');
        });
        this.classList.add('active');
        App.diaryDay = this.dataset.day;
        updateDiaryWriteButton();
        var target = list.querySelector('[data-day="' + this.dataset.day + '"]');
        if (target) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
      strip.appendChild(b);
    }
    updateDiaryWriteButton();
    var activeDay = strip.querySelector('.active');
    if (activeDay) {
      var overflow = activeDay.getBoundingClientRect().right - strip.getBoundingClientRect().right;
      if (overflow > 0) strip.scrollLeft += overflow + 6;
    }

    if (!all.length) {
      var e = document.createElement('div');
      e.className = 'empty-state';
      e.innerHTML = '<svg class="ico"><use href="#i-calendar"/></svg>' +
        '<div class="t">还没有日记</div><div class="s">选择日期写下今天的事，也可以补写过去三天的日记。</div>';
      list.appendChild(e);
      return;
    }

    var groups = [], cur = null;
    all.forEach(function (n) {
      var k = dayKey(n.createdAt);
      if (!cur || cur.key !== k) { cur = { key: k, ts: n.createdAt, items: [] }; groups.push(cur); }
      cur.items.push(n);
    });

    groups.forEach(function (g) {
      var row = document.createElement('div');
      row.className = 'diary-row';
      row.dataset.day = g.key;
      var d = new Date(g.ts);
      var rail = document.createElement('div');
      rail.className = 'diary-rail';
      rail.innerHTML = '<b>' + shortDiaryDate(d) + '</b><span>周' + wd[d.getDay()] + '</span>';
      var node = document.createElement('div');
      node.className = 'diary-node';

      g.items.forEach(function (n) {
        var card = document.createElement('div');
        card.className = 'diary-card';
        var tb = (n.blocks || []).filter(function (b) { return b.type === 'text' && (b.text || '').trim(); })[0];
        var imgs = (n.blocks || []).filter(function (b) { return b.type === 'image' && b.imageId && !b.fold; });

        var dt = document.createElement('div');
        dt.className = 'dt';
        dt.textContent = fmtDate(n.createdAt).split(' ').pop();
        card.appendChild(dt);

        var body = document.createElement('div');
        body.className = 'db';
        if (tb) body.innerHTML = cardText(tb);
        else {
          var file = (n.blocks || []).find(function (b) { return b.type === 'file' && b.file; });
          body.textContent = file ? file.file.name : '图片日记';
        }
        card.appendChild(body);

        if (imgs.length) {
          var dz = document.createElement('div');
          dz.className = 'dz';
          imgs.slice(0, 6).forEach(function (b) {
            var im = document.createElement('img');
            im.src = Store.getThumbnail(b.imageId);
            im.dataset.turns = b.turns || 0;
            im.loading = 'lazy';
            im.draggable = false;
            dz.appendChild(im);
          });
          card.appendChild(dz);
        }

        card.addEventListener('click', function () { openNote(n.id); });
        attachCardMenu(card, n);
        node.appendChild(card);
      });

      row.appendChild(rail);
      row.appendChild(node);
      list.appendChild(row);
    });
  }

  function openDiaryCompose() {
    var date = selectedDiaryDate();
    if (date) openCompose(null, 'diary', date.getTime());
  }

  /* ================= 笔记关系图 ================= */
  var graphView = null, graphFocus = null, graphSelection = null, graphTag = null;
  var graphData = null, graphDirty = true;

  function focusGraph(id) {
    graphFocus = graphSelection = id;
    graphTag = null;
    $('graph-search').value = '';
    $('graph-depth').value = '1';
    renderRelationView(true);
  }

  function showLocalGraph(id) {
    if (layerStack.length) closeAllLayers();
    switchTab('boards');
    focusGraph(id);
  }

  function updateGraphSelection(id) {
    graphSelection = id;
    var node = graphView.positions.get(id);
    var tag = node && node.kind === 'tag';
    graphView.selected = node ? node.id : null;
    $('graph-selection').classList.toggle('hidden', !node);
    $('graph-open-note').classList.toggle('hidden', !!tag);
    $('graph-tag-link').classList.toggle('hidden', !tag || $('graph-tags').children.length < 3);
    $('graph-focus-note').classList.toggle('hidden', id === graphFocus);
    var count = tag ? node.neighbors.size - node.tagLinks : node && node.neighbors.size;
    $('graph-selected-title').textContent = node ? node.title + ' · ' + count +
      (tag ? ' 条笔记 · ' + node.tagLinks + ' 个关联标签' : ' 条关联') : '';
    graphView.queue();
  }

  function renderRelationView(fit, resetLayout) {
    if (!graphView) return;
    graphView.active(App.tab === 'boards');
    if (App.tab !== 'boards') return;
    if (graphDirty) {
      graphData = NoteGraph.build(Store.state.notes, Store.state.boards, Store.tagRelations());
      if (!graphData.byId.has(graphTag)) graphTag = null;
      renderGraphTags();
      graphDirty = false;
    }
    if (!graphData.byId.has(graphFocus)) graphFocus = null;
    var root = graphData.byId.get(graphFocus);
    $('graph-local-controls').classList.toggle('hidden', !root);
    $('graph-local-title').textContent = root ? root.title : '';
    var choices = $('graph-tags').children;
    $('graph-link').disabled = Store.state.notes.length < 2 && choices.length < 3;
    Array.from(choices).forEach(function (choice) {
      choice.setAttribute('aria-pressed', String(choice.dataset.tag === (graphTag || '')));
    });
    graphView.setData(graphData, {
      selected: graphSelection, focus: graphFocus, depth: Number($('graph-depth').value),
      tag: graphTag, query: $('graph-search').value, hideIsolated: $('graph-hide-isolated').checked, fit: fit, resetLayout: resetLayout
    });
    updateGraphSelection(graphView.selected);
    var tags = graphView.nodes.filter(function (node) { return node.kind === 'tag'; }).length;
    var notes = graphView.nodes.length - tags;
    $('graph-summary').textContent = notes + ' 条笔记 · ' + tags + ' 个标签 · ' + graphView.edges.length + ' 条连线';
    var empty = $('graph-empty');
    empty.classList.toggle('hidden', graphView.nodes.length > 0);
    empty.textContent = Store.state.notes.length ? '没有符合筛选条件的笔记' : '写下笔记后就会出现在这里';
  }

  function renderGraphTags() {
    var row = $('graph-tags');
    var left = row.scrollLeft;
    clear(row);
    var tags = Array.from(graphData.byId.values()).filter(function (node) { return node.kind === 'tag'; });
    row.classList.toggle('hidden', !tags.length);
    [{ id: '', title: '全部标签' }].concat(tags).forEach(function (tag) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'graph-btn';
      button.textContent = tag.title;
      button.dataset.tag = tag.id;
      row.append(button);
    });
    row.scrollLeft = left;
  }

  async function linkFromGraph() {
    var note = Store.getNote(graphSelection);
    var tag = graphData.byId.get(graphSelection);
    var tags = Store.allTags().map(function (entry) { return entry.tag; });
    var canLinkNotes = Store.state.notes.length >= 2;
    if (tags.length >= 2 && tag && tag.kind === 'tag') {
      editTagRelation(tags, tag.title.slice(1));
      return;
    }
    if (canLinkNotes && tags.length >= 2 && !note) {
      var choice = await UI.modal({ title: '建立关联', actions: [
        { label: '笔记之间', value: 'notes' }, { label: '标签之间', value: 'tags', cls: 'primary' }
      ] });
      if (!choice || App.tab !== 'boards') return;
      if (choice === 'tags') { editTagRelation(tags); return; }
    } else if (!canLinkNotes && tags.length >= 2) {
      editTagRelation(tags);
      return;
    }
    note = note || await UI.pick(Store.state.notes, '选择起点笔记');
    if (!note || App.tab !== 'boards') return;
    await editRelatedNotes(note);
  }

  function editTagRelation(tags, selected) {
    var body = document.createElement('div');
    body.className = 'graph-link-form';
    function field(label, options) {
      var row = document.createElement('label');
      row.textContent = label;
      var select = document.createElement('select');
      options.forEach(function (option) { select.add(new Option(option[1], option[0])); });
      row.append(select);
      body.append(row);
      return select;
    }
    var options = tags.map(function (tag) { return [tag, '#' + tag]; });
    var from = field('第一个标签', options), to = field('第二个标签', options);
    var kind = field('关联方式', [
      ['peer', '普通关联'], ['from-main', '第一个是主标签，第二个是副标签'],
      ['to-main', '第二个是主标签，第一个是副标签'], ['none', '移除关联']
    ]);
    var error = document.createElement('p');
    error.className = 'graph-link-error hidden';
    error.setAttribute('role', 'alert');
    body.append(error);
    if (selected && tags.includes(selected)) from.value = selected;
    function refreshPair() {
      Array.from(to.options).forEach(function (option) { option.disabled = option.value === from.value; });
      if (to.value === from.value) to.value = tags.find(function (tag) { return tag !== from.value; });
      var id = Store.tagRelationId(from.value, to.value);
      var relation = Store.tagRelations().find(function (link) { return link.id === id; });
      kind.value = 'peer';
      if (relation && relation.kind !== 'peer') {
        var main = relation.kind === 'a-main' ? relation.a : relation.b;
        kind.value = main === from.value ? 'from-main' : 'to-main';
      }
      error.classList.add('hidden');
    }
    from.addEventListener('change', refreshPair);
    to.addEventListener('change', refreshPair);
    refreshPair();
    UI.modal({ title: '标签关系', bodyNode: body, actions: [
      { label: '取消' }, { label: '保存关联', cls: 'primary', onClick: function () {
        if (!Store.setTagRelation(from.value, to.value, kind.value)) {
          error.textContent = '这组主副标签会形成循环，请调整关联方向。';
          error.classList.remove('hidden');
          return false;
        }
        Store.saveNow().catch(function () { UI.toast('暂时无法保存标签关系'); });
        renderRelationView(false);
        return true;
      } }
    ] });
  }

  function bindRelationView() {
    graphView = new NoteGraph($('graph-canvas'), updateGraphSelection, function (id) {
      if (Store.getNote(id)) openNote(id);
      else focusGraph(id);
    });
    $('graph-search').addEventListener('input', function () { renderRelationView(true); });
    $('graph-search').addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' || !graphView.nodes.length) return;
      updateGraphSelection(graphView.nodes[0].id);
      $('graph-canvas').focus();
    });
    $('graph-depth').addEventListener('change', function () { renderRelationView(true); });
    $('graph-hide-isolated').addEventListener('change', function () { renderRelationView(true, true); });
    $('graph-tags').addEventListener('click', function (event) {
      var choice = event.target.closest('[data-tag]');
      if (!choice) return;
      graphTag = choice.dataset.tag || null;
      graphFocus = null;
      graphSelection = graphTag;
      if (!graphTag) $('graph-search').value = '';
      renderRelationView(true, true);
    });
    $('graph-link').addEventListener('click', linkFromGraph);
    $('graph-tag-link').addEventListener('click', function () {
      var node = graphData.byId.get(graphSelection);
      editTagRelation(Store.allTags().map(function (entry) { return entry.tag; }), node.title.slice(1));
    });
    $('graph-open-note').addEventListener('click', function () { if (Store.getNote(graphSelection)) openNote(graphSelection); });
    $('graph-focus-note').addEventListener('click', function () { if (graphSelection) focusGraph(graphSelection); });
    $('graph-global').addEventListener('click', function () {
      graphFocus = null;
      renderRelationView(true);
    });
    Store.onChange(function () { graphDirty = true; });
  }

  async function editRelatedNotes(note) {
    if (App.activeBlock && App.activeBlock.el.__finishEdit) App.activeBlock.el.__finishEdit();
    var candidates = Store.state.notes.filter(function (other) { return other.id !== note.id; });
    if (!candidates.length) { UI.toast('再写一条笔记就可以添加关联'); return; }
    var checked = new Set(Array.isArray(note.relatedNoteIds) ? note.relatedNoteIds : []);
    var body = document.createElement('div');
    var input = document.createElement('input');
    input.type = 'text';
    input.placeholder = '搜索要关联的笔记';
    input.setAttribute('aria-label', input.placeholder);
    var list = document.createElement('div');
    list.className = 'graph-link-options';
    body.append(input, list);
    function redraw() {
      clear(list);
      var q = input.value.trim().toLowerCase();
      candidates.forEach(function (other) {
        if (q && !other.text.toLowerCase().includes(q) && !NoteGraph.titleFor(other).toLowerCase().includes(q)) return;
        var row = document.createElement('label'), checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = checked.has(other.id);
        checkbox.addEventListener('change', function () {
          if (checkbox.checked) checked.add(other.id);
          else checked.delete(other.id);
        });
        var name = document.createElement('span');
        name.textContent = NoteGraph.titleFor(other);
        var date = document.createElement('small');
        date.textContent = fmtDate(other.createdAt);
        row.append(checkbox, name, date);
        list.appendChild(row);
      });
      if (!list.childElementCount) list.textContent = '没有匹配的笔记';
    }
    input.addEventListener('input', redraw);
    redraw();
    var saved = await UI.modal({ title: '关联笔记 · ' + Array.from(NoteGraph.titleFor(note)).slice(0, 24).join(''), bodyNode: body, actions: [
      { label: '取消' }, { label: '保存关联', cls: 'primary', value: true }
    ] });
    if (saved && Store.getNote(note.id)) {
      var ids = Array.from(checked).filter(function (id) { return !!Store.getNote(id); });
      Store.updateNote(note.id, { relatedNoteIds: ids });
      await Store.saveNow();
      renderAll();
      UI.toast('笔记关联已保存');
    }
  }

  /* ================= 新建笔记（全屏编辑，不再是弹窗） ================= */
  function openCompose(prefillTag, kind, createdAt, focus) {
    var text = prefillTag ? '#' + prefillTag + ' ' : '';
    var note = Store.createNote({ text: text, kind: kind === 'diary' ? 'diary' : 'note', createdAt: createdAt });
    Store.saveNow();
    App.composeDraft = note.id;
    openNote(note.id);
    if (focus === false) return;
    // 直接进入第一个文字块的编辑态，键盘弹出来就能打
    setTimeout(function () {
      var cur = Store.getNote(note.id);
      if (!cur || App.noteId !== cur.id || App.activeBlock) return;
      var el = $('note-blocks').querySelector('.blk-text');
      if (el) {
        var block = cur.blocks.find(function(b){ return b.id === el.dataset.bid; });
        if (block) startEditBlock(el, cur, block);
      }
    }, 160);
  }

  /** 草稿笔记：什么都没写就关掉 → 删掉，不留空笔记 */
  function dropEmptyDraft() {
    if (!App.composeDraft) return;
    var id = App.composeDraft;
    App.composeDraft = null;
    Promise.allSettled([Study.pending(id), imageImportCommits.get('note:' + id)]).then(function () {
      if (App.noteId !== id && discardEmptyDraft(id)) renderAll();
    });
  }

  function discardEmptyDraft(id) {
    var n = Store.getNote(id);
    if (!n) return false;
    var empty = !(n.blocks || []).some(function (b) {
      if (b.type === 'file') return !!b.file;
      if (b.type === 'image') return !!b.imageId;
      return (b.items || []).some(function (it) {
        return it.t === 'img' && it.imageId || it.t === 'tag' ||
          it.t === 'text' && (it.v || '').replace(/\u200b/g, '').trim();
      });
    });
    if (empty) {
      Store.deleteNote(id);
      Store.saveNow();
    }
    return empty;
  }

  /* ================= 图片处理（多选 / 拖拽） ================= */
  function imgSize(src) {
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () { resolve({ w: im.naturalWidth, h: im.naturalHeight }); };
      im.onerror = function () { resolve({ w: 4, h: 3 }); };
      im.src = src;
    });
  }

  var imageImports = new Set();
  var imageImportCommits = new Map();
  var imagePasteTargets = new Map();
  var imageFileQueue = [];
  var imageWorkers = 0;

  // 三个并行任务供各入口共享，避免多选大图时同时解码太多原图。
  function queueImageFile(file) {
    return new Promise(function (resolve) {
      imageFileQueue.push({ file: file, resolve: resolve });
      if (imageWorkers < 3) processQueuedImages();
    });
  }

  async function processQueuedImages() {
    imageWorkers++;
    try {
      while (imageFileQueue.length) {
        var item = imageFileQueue.shift();
        var id = null;
        try { id = await Store.addImage(item.file); }
        catch (error) { console.warn('图片读取失败', error); }
        item.resolve(id);
      }
    } finally {
      imageWorkers--;
    }
  }

  function hasPendingAIImages() {
    return Array.from(imageImports).some(function (job) { return job.request.ai; });
  }

  function renderNoteImportProgress(noteId) {
    var host = $('note-blocks');
    imageImports.forEach(function (job) {
      if (job.request.noteId !== noteId || host.contains(job.node)) return;
      var target = job.request.target;
      var editor = target && Array.from(host.children).find(function (el) {
        return el.dataset.bid === target.block.id;
      });
      if (editor) editor.after(job.node);
      else host.insertBefore(job.node, host.querySelector('.note-add-text'));
    });
  }

  function renderCanvasImportProgress() {
    var full = $('sheet-canvas'), inline = $('note-canvas-inline');
    imageImports.forEach(function (job) {
      var canvas = job.request.canvas;
      if (!canvas) return;
      var ctx = App.ctx;
      if (!full.classList.contains('hidden') && ctx && ctx.mode === canvas.mode &&
          ctx.noteId === canvas.noteId && ctx.boardId === canvas.boardId) {
        full.insertBefore(job.node, $('canvas-host'));
      } else if (canvas.mode === 'note' && App.noteId === canvas.noteId &&
          !inline.classList.contains('hidden')) {
        inline.insertBefore(job.node, $('ic-host'));
      } else {
        job.node.remove();
      }
    });
  }

  function startImageImport(files, request) {
    var localTiles = !request.canvas && !request.ai;
    var node = document.createElement('div');
    node.className = 'img-import' + (localTiles ? '' : ' img-import-compact');
    var status = document.createElement('div');
    status.className = 'img-import-status';
    status.setAttribute('role', 'status');
    var label = document.createElement('span');
    label.textContent = request.clipboard ? '正在粘贴图片' : '正在加入图片';
    var count = document.createElement('span');
    count.className = 'img-import-count';
    count.setAttribute('aria-hidden', 'true');
    count.textContent = '0 / ' + files.length;
    status.append(label, count);
    node.appendChild(status);

    var slots = [];
    if (localTiles) {
      var grid = document.createElement('div');
      grid.className = 'img-import-grid';
      for (var i = 0; i < Math.min(8, files.length); i++) {
        var tile = document.createElement('div');
        tile.className = 'img-import-tile';
        slots.push(tile);
        grid.appendChild(tile);
      }
      grid.setAttribute('aria-hidden', 'true');
      node.appendChild(grid);
    }
    var key = request.noteId ? 'note:' + request.noteId : request.canvas
      ? 'canvas:' + (request.canvas.noteId || request.canvas.boardId) : request.ai ? 'ai' : 'new-note';
    var job = {
      request: request, node: node, done: 0, total: files.length, count: count, slots: slots,
      key: key, previous: imageImportCommits.get(key)
    };
    job.completion = new Promise(function (resolve) { job.finish = resolve; });
    imageImportCommits.set(key, job.completion);
    imageImports.add(job);
    if (request.ai) {
      renderAiAttach();
      updateAISend();
    } else if (request.canvas) {
      renderCanvasImportProgress();
    } else if (request.noteId === App.noteId && !$('sheet-note').classList.contains('hidden')) {
      renderNoteImportProgress(request.noteId);
      if (!request.target) node.scrollIntoView({ block: 'nearest' });
    } else if (request.newNote) {
      $('note-list').prepend(node);
    }
    return job;
  }

  function markImageImported(job, index, id) {
    job.count.textContent = ++job.done + ' / ' + job.total;
    var tile = job.slots[index];
    if (!tile) return;
    tile.classList.add('img-import-complete');
    if (id) {
      var img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      img.src = Store.getThumbnail(id);
      tile.appendChild(img);
    } else {
      tile.textContent = '读取失败';
    }
  }

  function itemLength(item) {
    return item.t === 'text' ? item.v.length : 1;
  }

  function reservePastePosition(noteId, measureOnly) {
    var target = imageInsertTarget(noteId, true);
    if (!target) return null;
    var marker = document.createElement('span');
    marker.hidden = true;
    target.pasteMarker = marker;
    imagePasteTargets.set(marker, target);
    // 留下选中的文字，并把粘贴位置和用户接下来输入的位置分开。
    target.range.collapse(false);
    target.range.insertNode(marker);
    if (measureOnly) { serializeBlock(target.editor); return target; }
    var tail = document.createTextNode('\u200b');
    marker.after(tail);
    var selection = window.getSelection();
    if (selection) selection.collapse(tail, 1);
    serializeBlock(target.editor);
    return target;
  }

  function insertPastedImages(note, ids, target) {
    var block = note.blocks.find(function (item) { return item.id === target.block.id; });
    if (!block || block.type !== 'text') return false;

    var active = App.activeBlock;
    if (active && active.el === target.editor && active.el.contains(target.pasteMarker)) {
      target.pasteMarker.replaceWith(...ids.map(function (id) { return editableImage(id, 130); }));
      saveBlockEdits(active.el, note, block, true);
      return true;
    }

    // 离开编辑器后，用保存正文时记录的位置写回原笔记。
    if (active && active.note.id === note.id && active.block.id === block.id) active.el.__finishEdit();
    var offset = target.offset;
    var index = 0;
    var items = block.items.slice();
    while (index < items.length && offset >= itemLength(items[index])) offset -= itemLength(items[index++]);
    var images = ids.map(function (id) { return { t: 'img', imageId: id, w: 130 }; });
    var split = items[index];
    if (split && split.fold && (offset || (index && items[index-1].fold === split.fold))) {
      images.forEach(function (img) { img.fold = split.fold; });
    }
    if (offset > 0 && split && split.t === 'text') {
      items.splice(index, 1, { ...split, v: split.v.slice(0, offset) }, ...images,
        { ...split, v: split.v.slice(offset) });
    } else {
      items.splice(index, 0, ...images);
    }
    block.items = items;
    imagePasteTargets.forEach(function (other) {
      if (other !== target && other.block === target.block && other.offset >= target.offset) other.offset += ids.length;
    });
    Store.setBlocks(note.id, note.blocks);
    if (App.noteId === note.id) {
      var editor = Array.from($('note-blocks').children).find(function (el) { return el.dataset.bid === block.id; });
      if (editor) paintRich(editor, block, note);
    }
    renderAll();
    return true;
  }

  /* 相册 / 拍照 / 外部拖放 / 剪贴板共用，按选择顺序保存。 */
  async function onFilesPicked(files, request) {
    if (!files.length || !request) return;
    if (request.noteId && request.target === undefined) request.target = imageInsertTarget(request.noteId);
    var pasteMarker = request.target && request.target.pasteMarker;
    if (files.length !== 1 && !pasteMarker) request.target = null;
    var job = startImageImport(files, request);
    try {
      var results = await Promise.all(files.map(function (file, index) {
        return queueImageFile(file).then(function (id) {
          markImageImported(job, index, id);
          return id;
        });
      }));
      await job.previous;
      var ids = results.filter(Boolean);
      if (!ids.length) {
        UI.toast(request.clipboard ? '无法读取剪贴板中的图片' : '无法读取图片，请选择可打开的 PNG、JPEG 或 WebP 文件', 3200);
        return;
      }
      var failed = files.length - ids.length;
      var result = '已添加 ' + ids.length + ' 张';
      if (request.ai) {
        App.aiImgs = (App.aiImgs || []).concat(ids);
        result += '，发送时会一起给 AI';
      } else if (request.canvas) {
        if (!await addImagesToCanvas(request.canvas, ids)) {
          UI.toast('该画布已删除，图片未添加');
          return;
        }
        await Store.saveNow();
        result += '到画布';
      } else if (request.noteId) {
        if (!await appendImagesToNote(request.noteId, ids, request.target)) {
          UI.toast('该笔记已删除，图片未添加');
          return;
        }
        await Store.saveNow();
      } else if (request.newNote) {
        Store.createNote({ text: '', imageIds: ids });
        await Store.saveNow();
        renderAll();
        result = '已新建笔记，含 ' + ids.length + ' 张图';
      }
      UI.toast(result + (failed ? '，' + failed + ' 张读取失败' : ''), failed ? 3200 : 1600);
    } catch (error) {
      console.error(error);
      UI.toast('图片保存失败，请重试', 3200);
    } finally {
      imageImports.delete(job);
      if (imageImportCommits.get(job.key) === job.completion) imageImportCommits.delete(job.key);
      job.finish();
      job.node.remove();
      if (pasteMarker) {
        imagePasteTargets.delete(pasteMarker);
        pasteMarker.remove();
      }
      if (request.ai) {
        renderAiAttach();
        updateAISend();
      }
    }
  }

  function clipboardImages(clipboard) {
    var files = Array.from(clipboard.items || []).filter(function (item) {
      return item.kind === 'file' && /^image\//i.test(item.type);
    }).map(function (item) { return item.getAsFile(); }).filter(Boolean);
    if (!files.length) files = Array.from(clipboard.files || []).filter(function (file) { return /^image\//i.test(file.type); });
    if (files.length) return files;

    // 有些编辑器复制单张图片时只提供内嵌图的 HTML。
    var html = clipboard.getData('text/html');
    if (!html) return files;
    var template = document.createElement('template');
    template.innerHTML = html;
    if (template.content.textContent.trim()) return files;
    return Array.from(template.content.querySelectorAll('img')).flatMap(function (img) {
      var data = /^data:(image\/(?:png|jpeg|gif|webp|avif));base64,([a-z0-9+/=\s]+)$/i.exec(img.getAttribute('src') || '');
      if (!data) return [];
      try {
        var bytes = Uint8Array.from(atob(data[2]), function (byte) { return byte.charCodeAt(0); });
        return [new File([bytes], 'clipboard-image', { type: data[1] })];
      } catch (error) {
        return [];
      }
    });
  }

  document.addEventListener('paste', function (e) {
    if ((Appearance.isOpen() || Guide.isOpen())) return;
    var clipboard = e.clipboardData;
    var layer = layerStack[layerStack.length - 1];
    if (e.defaultPrevented || !clipboard || !App.noteId || !layer || layer.kind !== 'note' ||
        !$('modal-mask').classList.contains('hidden') || !$('picker-mask').classList.contains('hidden') ||
        !$('ctx-mask').classList.contains('hidden') ||
        (e.target.closest && e.target.closest('input, textarea, select, #note-canvas-inline'))) return;

    var files = clipboardImages(clipboard);
    if (!files.length) return;

    e.preventDefault();
    setImageTool(null);
    onFilesPicked(files, { noteId: App.noteId, clipboard: true, target: reservePastePosition(App.noteId) });
  });

  function bindFileInputs() {
    ['file-image', 'file-camera'].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('change', async function (e) {
        var files = Array.prototype.slice.call(e.target.files || []);
        var request = App.imageRequest;
        App.imageRequest = null;
        e.target.value = '';
        await onFilesPicked(files, request);
      });
    });
  }

  /* 桌面端：把图片直接拖进窗口 */
  // 应用内图片一律禁止浏览器原生拖拽：原生拖拽会把图片当成文件再丢回来，从而复制出一份
  document.addEventListener('dragstart', function (e) {
    if (e.target && e.target.tagName === 'IMG') { e.preventDefault(); return false; }
  }, true);

  document.addEventListener('dragover', function (e) {
    if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') === -1) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });

  document.addEventListener('drop', async function (e) {
    if (document.querySelector('.study-chat')) { e.preventDefault(); return; }
    if (Appearance.isOpen() || Guide.isOpen()) { e.preventDefault(); return; }
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();
    var files = Array.prototype.slice.call(e.dataTransfer.files);

    var docs = files.filter(function(f){return /\.(pdf|pptx|docx|txt|md)$/i.test(f.name);});
    if (docs.length && $('sheet-canvas').classList.contains('hidden')) {
      if (!App.noteId) openCompose(App.tag);
      Study.attach(Store.getNote(App.noteId), docs);
      files = files.filter(function(f){ return docs.indexOf(f) < 0; });
      if (!files.length) return;
    }
    if (!$('sheet-canvas').classList.contains('hidden') && App.ctx) {
      await onFilesPicked(files, { canvas: App.ctx });
    } else if (!$('sheet-note').classList.contains('hidden') && App.noteId) {
      var request = e.target.closest && e.target.closest('#note-canvas-inline')
        ? { canvas: { mode: 'note', noteId: App.noteId } } : { noteId: App.noteId };
      await onFilesPicked(files, request);
    } else {
      await onFilesPicked(files, { newNote: true });
    }
  });

  /* ================= 事件绑定 ================= */
  function bind() {
    bindRelationView();
    var compactAI = window.matchMedia('(pointer: coarse), (max-width: 820px)');
    function updateAIHint() {
      $('ai-text').placeholder = compactAI.matches ? '问点什么…' : '问点什么…  Ctrl/⌘ + Enter 发送';
    }
    compactAI.addEventListener('change', updateAIHint);
    updateAIHint();
    // 侧栏导航
    Array.prototype.forEach.call(document.querySelectorAll('.nav-item'), function (b) {
      if (!b.dataset.nav) {
        b.addEventListener('click', closeSidebar);
        return;
      }
      b.addEventListener('click', function () {
        if (layerStack.length) closeAllLayers();   // 笔记/画布开着时先退出来
        if (b.dataset.nav === 'notes' && App.tag) {
          App.tag = null;
          renderAll();
        }
        switchTab(b.dataset.nav);
      });
    });
    bindImageDrag();

    // 顶栏图标导航（手机上代替抽屉里的菜单）
    Array.prototype.forEach.call(document.querySelectorAll('[data-nav-icon]'), function (b) {
      b.addEventListener('click', function () {
        if (layerStack.length) closeAllLayers();
        switchTab(b.dataset.navIcon);
      });
    });

    $('settings-memory').onclick = function () { switchTab('memory'); };
    $('quick-material').onclick = function () {
      openCompose(null, null, null, false);
      $('editor-bar').querySelector('[data-ed="file"]').click();
    };
    $('notes-summary').onclick = Study.chooseNotes;
    $('memory-summarize').onclick = Study.chooseNotes;
    Guide.bind(function (tab) {
      if (layerStack.length) closeAllLayers();
      switchTab(tab);
    });
    // AI 问答
    bindAI();

    // 日记：写一条
    $('btn-new-diary').addEventListener('click', openDiaryCompose);

    // 右键/长按菜单：点空白关掉
    $('ctx-mask').addEventListener('click', hideCtxMenu);
    $('ctx-mask').addEventListener('contextmenu', function (e) { e.preventDefault(); hideCtxMenu(); });
    window.addEventListener('scroll', hideCtxMenu, true);
    window.addEventListener('resize', hideCtxMenu);
    $('btn-menu').addEventListener('click', openSidebar);    $('side-close').addEventListener('click', closeSidebar);
    $('side-overlay').addEventListener('click', closeSidebar);

    // 搜索
    var main = $('main');
    $('btn-search-m').addEventListener('click', function () {
      if (App.tab !== 'notes') switchTab('notes');
      main.classList.add('searching');
      $('search-input').focus();
    });
    $('search-input').addEventListener('input', function () {
      if (App.tab !== 'notes') switchTab('notes');
      App.keyword = this.value.trim();
      renderNotes(); updateTitle();
    });
    $('search-input').addEventListener('blur', function () {
      if (!this.value.trim()) {
        main.classList.remove('searching');
        App.keyword = ''; renderNotes(); updateTitle();
      }
    });

    // 新建笔记入口
    $('composer-open').addEventListener('click', function () { openCompose(App.tag); });
    $('composer-send').addEventListener('click', function () { openCompose(App.tag); });
    ['album', 'tag', 'file'].forEach(function (action) {
      $('composer-' + (action === 'album' ? 'img' : action)).onclick = function () {
        openCompose(App.tag, null, null, action === 'tag');
        $('editor-bar').querySelector('[data-ed="' + action + '"]').click();
      };
    });
    $('mc-plus').addEventListener('click', function () { openCompose(App.tag); });
    $('mobile-composer').addEventListener('click', function (e) {
      if (e.target.closest('#mc-plus')) return;
      openCompose(App.tag);
    });

    // 笔记详情
    $('note-back').addEventListener('click', function () { goBack(); });
    bindNoteOrder();
    bindEditorBar();
    bindFileInputs();
    Study.init(function(note) {
      if (App.noteId === note.id) renderBlocks(note);
      renderAll();
    },function() {
      if (App.activeBlock) App.activeBlock.el.__finishEdit();
    });

    $('note-menu-btn').addEventListener('click', function () {
      var note = Store.getNote(App.noteId);
      if (!note) return;
      var r = this.getBoundingClientRect();
      openCtxMenu(r.right - 190, r.bottom + 6, noteMoreMenu(note));
    });

    function enterNoteCanvas() {
      if (document.body.classList.contains('reading-beside')) Materials.close();
      var note = Store.getNote(App.noteId);
      if (!note) return;
      if (App.activeBlock && App.activeBlock.el.__finishEdit) App.activeBlock.el.__finishEdit();
      destroyInline();
      $('sheet-note').classList.add('hidden');
      openCanvas({ mode: 'note', noteId: note.id });
    }

    // 内嵌画布：头部工具
    $('note-canvas-inline').addEventListener('click', function (e) {
      var btn = e.target.closest('.ic-btn');
      if (!btn) return;
      var act = btn.dataset.ic;
      if (act === 'toggle') {
        var note = Store.getNote(App.noteId);
        if (note && note.canvas) {
          setNoteCanvasCollapsed(note.id, !isNoteCanvasCollapsed(note.id));
          renderInlineCanvas(note, true);
        }
        return;
      }
      if (act === 'full') { enterNoteCanvas(); return; }
      if (act === 'clear') { clearBoard(App.inlineBoard, Store.getNote(App.noteId)); return; }
      if (!App.inlineBoard) return;
      if (act === 'text') {
        var n = App.inlineBoard.addTextNode('');
        setTimeout(function () { App.inlineBoard.startEdit(n.id); }, 60);
      } else if (act === 'image') {
        pickImages('album', { canvas: { mode: 'note', noteId: App.noteId } });
      } else if (act === 'fit') {
        App.inlineBoard.fitView();
      }
    });

    // 内嵌画布：选中节点后的操作
    $('ic-toolbar').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn || !App.inlineBoard) return;
      var id = App.inlineBoard.selectedId;
      if (!id) return;
      if (btn.dataset.icact === 'view') {
        viewCanvasImage(App.inlineBoard, id);
      }
      else if (btn.dataset.icact === 'edit') App.inlineBoard.startEdit(id);
      else if (btn.dataset.icact === 'del') App.inlineBoard.removeNode(id);
    });

    async function clearBoard(board, note) {
      if (!board) return;
      if (!await UI.confirm('清空画布？','将删除这张画布上的所有卡片、图片和连线。笔记正文和正文图片会保留。','清空')) return;
      if (board !== App.inlineBoard && board !== App.board) return;
      if (note && Store.getNote(note.id) !== note) return;
      const empty = {nodes:[],edges:[],view:{x:0,y:0,scale:1}};
      board.cancelLink();
      board.selectedId = null;
      board.setData(empty);
      $('ic-toolbar').classList.add('hidden');
      $('node-toolbar').classList.add('hidden');
      // Treat the current photos as already imported so reopening won't undo a clear.
      if (note) storeNoteCanvas(note, {...empty, copiedImageIds:[...new Set(note.imageIds)]}, true);
      else saveCanvas(empty,true);
      board.fitView();
      await Store.saveNow();
      UI.toast('画布已清空，笔记正文已保留');
    }
    // 画布
    $('canvas-back').addEventListener('click', function () {
      if (App.board && App.board.linkingFrom) { App.board.cancelLink(); return; }
      goBack();
    });

    $('canvas-minimize').addEventListener('click', function () {
      if (!App.ctx || App.ctx.mode !== 'note' || App.noteId !== App.ctx.noteId) return;
      setNoteCanvasCollapsed(App.ctx.noteId, true);
      goBack();
    });

    $('canvas-fit').addEventListener('click', function () {
      if (App.board) App.board.fitView();
    });

    $('canvas-menu').addEventListener('click', function () {
      if (!App.ctx) return;
      var isBoard = App.ctx.mode === 'board';
      var b = isBoard ? Store.getBoard(App.ctx.boardId) : null;
      var actions = [];
      if (isBoard) {
        actions.push({
          label: '重命名', onClick: function () {
            UI.prompt('画布名称', b.title).then(function (v) {
              if (v) { b.title = v; $('canvas-title').textContent = v; Store.save(); }
            });
            return false;
          }
        });
      }
      actions.push({
        label: '导出 .canvas', onClick: function () {
          var data = App.board.getData();
          Store.exportCanvas({ title: isBoard ? b.title : '笔记画布', nodes: data.nodes, edges: data.edges });
          return true;
        }
      });
      actions.push({
        label: '清空画布', cls: 'danger', onClick: function () {
          clearBoard(App.board, isBoard ? null : Store.getNote(App.ctx.noteId));
          return false;
        }
      });
      actions.push({ label: '关闭', value: null });
      UI.modal({
        title: '画布操作',
        bodyHTML: '<div>当前 ' + App.board.nodes.length + ' 个卡片 · ' + App.board.edges.length + ' 条连线</div>',
        actions: actions
      });
    });

    $('node-toolbar').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn || !App.board) return;
      var id = App.board.selectedId;
      if (!id) return;
      var act = btn.dataset.act;
      if (act === 'view') {
        viewCanvasImage(App.board, id);
      }
      else if (act === 'link') { App.board.beginLink(id); UI.toast('再点另一个卡片完成连线'); }
      else if (act === 'edit') App.board.startEdit(id);
      else if (act === 'dup') App.board.duplicateNode(id);
      else if (act === 'del') App.board.removeNode(id);
    });

    $('canvas-dock').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn || !App.board) return;
      var act = btn.dataset.act;

      if (act === 'add-text') {
        var n = App.board.addTextNode('');
        setTimeout(function () { App.board.startEdit(n.id); }, 60);
      } else if (act === 'add-image') {
        pickImages('album', { canvas: App.ctx });
      } else if (act === 'add-note') {
        var notes = Store.queryNotes({});
        if (!notes.length) { UI.toast('先去写几条笔记'); return; }
        UI.pick(notes, '把笔记放进画布').then(function (it) {
          if (it && App.board) { App.board.addNoteNode(it.id); UI.toast('已加入画布'); }
        });
      } else if (act === 'center') {
        App.board.fitView();
      }
    });

    // 设置
    $('btn-export-json').addEventListener('click', function () {
      Store.exportJSON().then(function(native){ if (!native) UI.toast('已生成备份'); })
        .catch(function(err) { UI.toast(err.message || '无法导出备份'); });
    });
    $('btn-import-json').addEventListener('click', function () { $('file-json').click(); });
    $('file-json').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      var fr = new FileReader();
      fr.onload = async function () {
        try {
          await Store.importJSON(JSON.parse(fr.result));
          graphDirty = true;
          renderAll(); UI.toast('导入成功');
        } catch (err) {
          UI.toast('导入失败 · ' + err.message);
        }
      };
      fr.readAsText(f);
    });

    $('btn-export-canvas').addEventListener('click', function () {
      if (!Store.state.boards.length) { UI.toast('还没有画布'); return; }
      var b = Store.state.boards[0];
      if (!Store.exportCanvas(b)) UI.toast('已导出「' + b.title + '」');
    });

    $('btn-import-flomo').addEventListener('click', function () { $('file-html').click(); });
    $('file-html').addEventListener('change', async function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      UI.toast('解析中…', 3000);
      try {
        var n = await Store.parseFlomoFile(f);
        renderAll();
        UI.modal({ title: '导入完成', bodyHTML: '<div>新增 ' + n + ' 条笔记。</div>', actions: [{ label: '好', value: null }] });
      } catch (err) {
        UI.toast('导入失败 · ' + err.message);
      }
    });

    // 版本信息 + 强制更新
    var verEl = $('ver-info');
    if (verEl) {
      verEl.innerHTML = '当前构建：<code>' + BUILD + '</code>';
    }
    $('btn-hard-reload').addEventListener('click', async function () {
      UI.toast('正在清除缓存…', 3000);
      try {
        if ('serviceWorker' in navigator) {
          var regs = await navigator.serviceWorker.getRegistrations();
          for (var i = 0; i < regs.length; i++) await regs[i].unregister();
        }
        if (window.caches) {
          var keys = await caches.keys();
          for (var j = 0; j < keys.length; j++) await caches.delete(keys[j]);
        }
      } catch (e) { /* ignore */ }
      location.reload();
    });

    $('btn-clear-all').addEventListener('click', function () {
      UI.confirm('清空本机内容？', '笔记、附件、画布、待办、收支和外观设置将被清空。请先分别备份笔记和收支。AI 配置、记忆和对话将保留。', '我确定清空').then(function (ok) {
        if (!ok) return;
        Store.clearAll().then(function () { Appearance.reset(); Ledger.reset(); renderAll(); UI.toast('已清空'); });
      });
    });

    // 键盘：桌面 Esc 返回
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || (Appearance.isOpen() || Guide.isOpen())) return;
      if (!App.viewer && App.board && App.board.linkingFrom) App.board.cancelLink();
      else goBack();
    });

    // 桌面快捷键：Cmd/Ctrl+K 搜索
    document.addEventListener('keydown', function (e) {
      if (Appearance.isOpen() || Guide.isOpen() || document.querySelector('.study-chat')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        main.classList.add('searching');
        $('search-input').focus();
      }
    });

    window.addEventListener('resize', function () {
      if (window.innerWidth > 820) closeSidebar();
    });

    window.addEventListener('popstate', function () {
      // 多级返回：图片 → 画布 → 笔记，一层一层退
      if (Guide.close() || Appearance.close() || Materials.close()) { history.pushState({}, ''); return; }
      if (!popLayer() && App.tab !== 'notes') goBack();
    });
  }

  /* ================= 初始化 ================= */
  function renderAll() {
    renderSidebar();
    if (App.tab === 'diary') renderDiary();
    if (App.tab === 'materials') Study.library();
    renderTags();
    renderNotes();
    renderRelationView(false);
    updateTitle();
    updateStorageInfo();
    Todos.refresh();
  }

  function updateStorageInfo() {
    DB.estimate().then(function (est) {
      if (!est) return;
      var used = (est.usage / 1024 / 1024).toFixed(1);
      $('storage-info').textContent =
        '已用存储：' + used + ' MB · 笔记 ' + Store.state.notes.length + ' 条 · 画布 ' + Store.state.boards.length + ' 张';
      $('side-foot').textContent = '本机存储 · ' + used + ' MB · 离线可用';
    });
  }

  async function boot() {
    try {
      await Store.init();
      await Appearance.init();
      // 第一次打开（本地还没有笔记）时，把随包的种子数据导进来
      if (!Store.state.notes.length) {
        try {
          var r = await fetch('sync-data.json', { cache: 'no-store' });
          if (r.ok) {
            var seed = await r.json();
            if (seed && seed.state && (seed.state.notes || []).length) {
              await Store.mergeSnapshot(seed);
              await Store.saveNow();
            }
          }
        } catch (e) { /* 没有种子文件也没关系 */ }
      }
    } catch (e) {
      if (window.__showBootError) window.__showBootError('存储初始化失败：' + e.message);
      return;
    }
    try {
      bind();
      if (window.AI && AI.loadHistory) { AI.loadHistory(); App.aiImgs = []; }
      renderAll();
      switchTab('notes');
      Todos.init(function () {
        if (layerStack.length) closeAllLayers();
        switchTab('todos');
      });
      try { history.pushState({}, ''); } catch (e) { }
      Guide.firstVisit();
    } catch (e) {
      if (window.__showBootError) window.__showBootError('渲染失败：' + e.message + '\n' + (e.stack || ''));
      throw e;
    }

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) Store.saveNow();
    });

  }

  /* 同步拉到新数据后刷新界面 */
  App.refreshAfterSync = function () {
    graphDirty = true;
    if (App.board || App.inlineBoard) {
      // 正在画布/详情里操作时不打断，只更新列表
      renderAll();
      return;
    }
    renderAll();
    if (App.noteId) openNote(App.noteId);
  };

  boot();
})();
