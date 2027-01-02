/* =========================================================
 * store.js — 数据模型 / 增删改 / 图片压缩 / 导入导出
 * ========================================================= */
(function (global) {
  'use strict';

  var STATE_KEY = 'state';
  var imgCache = Object.create(null);   // imageId -> dataURL
  var imgSizes = new Map();              // 最近导入的图片尺寸，供画布直接使用
  var saveTimer = null;
  var changeCbs = [];

  var state = {
    version: 1,
    notes: [],
    boards: [],
    tagRelations: [],
    todos: [],
    tomb: {},              // id -> 删除时间，用于多端同步时不复活已删条目
    ui: { lastTab: 'notes' }
  };

  /* ---------- 工具 ---------- */
  function uid(prefix) {
    return (prefix || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function now() { return Date.now(); }

  function extractTags(text) {
    var out = [];
    var re = /#([^\s#，。,.!?、:：;；()（）\[\]【】]+)/g;
    var m;
    while ((m = re.exec(text || '')) !== null) {
      var t = m[1].trim();
      if (t && out.indexOf(t) === -1) out.push(t);
    }
    return out;
  }

  /* ---------- 图片 ---------- */
  function readFileAsDataURL(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = reject;
      fr.readAsDataURL(file);
    });
  }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = reject;
      img.src = src;
    });
  }

  async function imageBlob(file) {
    var signature = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    var ascii = String.fromCharCode.apply(null, signature);
    var mime = '';
    if (ascii.startsWith('\x89PNG\r\n\x1a\n')) mime = 'image/png';
    else if (signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff) mime = 'image/jpeg';
    else if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') mime = 'image/webp';
    else if (ascii.startsWith('GIF87a') || ascii.startsWith('GIF89a')) mime = 'image/gif';
    else if (ascii.slice(4, 8) === 'ftyp' && /^(avif|avis)$/.test(ascii.slice(8, 12))) mime = 'image/avif';
    else if (/^image\//i.test(file.type)) mime = file.type;
    else if (/\.svg$/i.test(file.name || '')) mime = 'image/svg+xml';
    if (!mime) throw new Error('Unrecognized image format');
    return mime === file.type ? file : file.slice(0, file.size, mime);
  }

  function hasImageDetail(canvas) {
    var sample = document.createElement('canvas');
    sample.width = sample.height = 12;
    var context = sample.getContext('2d', { willReadFrequently: true });
    context.drawImage(canvas, 0, 0, 12, 12);
    var pixels = context.getImageData(0, 0, 12, 12).data;
    return pixels.some(function (value, index) {
      return index % 4 !== 3 && Math.abs(value - pixels[index % 4]) > 4;
    });
  }

  function makeThumbnail(img, w, h) {
    if (Math.max(w, h) <= 384) return '';
    try {
      var cv = document.createElement('canvas');
      cv.width = cv.height = 256;
      var ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 256, 256);
      var side = Math.min(w, h);
      var y = h / w >= 2 ? 0 : (h - side) / 2;
      ctx.drawImage(img, (w - side) / 2, y, side, side, 0, 0, 256, 256);
      return hasImageDetail(cv) ? cv.toDataURL('image/jpeg', 0.84) : '';
    } catch (unsupported) {
      return '';
    }
  }

  async function previewImage(blob, img, w, h) {
    var preview = makeThumbnail(img, w, h);
    if (preview || Math.max(w, h) <= 384 || typeof createImageBitmap !== 'function') return preview;
    var bitmap;
    try {
      var side = Math.min(w, h);
      var y = h / w >= 2 ? 0 : Math.floor((h - side) / 2);
      bitmap = await createImageBitmap(blob, Math.floor((w - side) / 2), y, side, side,
        { resizeWidth: 256, resizeHeight: 256, resizeQuality: 'medium' });
      var cv = document.createElement('canvas');
      cv.width = cv.height = 256;
      cv.getContext('2d').drawImage(bitmap, 0, 0);
      return hasImageDetail(cv) ? cv.toDataURL('image/jpeg', 0.84) : '';
    } catch (unsupported) {
      return '';
    } finally {
      if (bitmap) bitmap.close();
    }
  }

  /** 普通照片限制长边。长截图保留原图，便于在预览里读清文字。 */
  async function prepareImage(file, maxDim, thumbnail) {
    maxDim = maxDim || 1600;
    var blob = await imageBlob(file);
    var url = URL.createObjectURL(blob);
    try {
      var img = await loadImage(url);
      var w = img.naturalWidth, h = img.naturalHeight;
      if (!w || !h) throw new Error('Invalid image dimensions');
      var ratio = Math.max(w, h) / Math.min(w, h);
      var preview = thumbnail ? await previewImage(blob, img, w, h) : '';
      // Keep small note screenshots lossless. AI attachments use the original size budget.
      var preserveBytes = thumbnail && blob.type === 'image/png' ? 2 * 1024 * 1024 : 420 * 1024;
      if (ratio >= 3 || blob.size < preserveBytes && Math.max(w, h) <= 4096) {
        return { src: await readFileAsDataURL(blob), w: w, h: h, preview: preview };
      }

      // WebView 在解码压力较大时有时只绘制出 Canvas 的底色。
      try {
        var scale = Math.min(1, maxDim / Math.max(w, h));
        var cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w * scale));
        cv.height = Math.max(1, Math.round(h * scale));
        var ctx = cv.getContext('2d');
        ctx.fillStyle = '#0b0d11';
        ctx.fillRect(0, 0, cv.width, cv.height);
        if (thumbnail) ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, cv.width, cv.height);

        if (hasImageDetail(cv)) {
          var encoded = await new Promise(function (resolve) { cv.toBlob(resolve, 'image/jpeg', thumbnail ? 0.94 : 0.84); });
          if (encoded && encoded.size < blob.size) {
            return { src: await readFileAsDataURL(encoded), w: cv.width, h: cv.height, preview: preview };
          }
        }
      } catch (error) {
        // 原图已成功解码，压缩或读回失败时仍可保存原始文件。
      }
      return { src: await readFileAsDataURL(blob), w: w, h: h, preview: preview };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function compressImage(file, maxDim) { return (await prepareImage(file, maxDim)).src; }

  /** 新增图片，返回 imageId */
  async function addImage(file) {
    var prepared = await prepareImage(file, 2560, true);
    var id = uid('img_');
    await DB.set('images', id, prepared.src);
    imgCache[id] = prepared.src;
    if (prepared.preview) {
      var key = 'thumb:' + id;
      imgCache[key] = prepared.preview;
      await DB.set('images', key, prepared.preview).catch(function () { /* 原图已保存 */ });
    }
    imgSizes.set(id, { w: prepared.w, h: prepared.h });
    return id;
  }

  function getImage(id) { return imgCache[id] || ''; }

  async function loadAllImages() {
    var keys = await DB.keys('images');
    for (var i = 0; i < keys.length; i++) {
      var v = await DB.get('images', keys[i]);
      if (v) imgCache[keys[i]] = v;
    }
  }

  /* ---------- 持久化 ---------- */
  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      DB.set('kv', STATE_KEY, state).catch(function (e) {
        console.error('保存失败', e);
      });
    }, 220);
    if (changeCbs.length) {
      changeCbs.forEach(function (cb) {
        try { cb(); } catch (e) { /* ignore */ }
      });
    }
  }

  /* 数据变更回调（同步模块用） */
  function onChange(cb) { changeCbs.push(cb); }

  function saveNow() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    return DB.set('kv', STATE_KEY, state);
  }

  async function init() {
    var loaded = await DB.get('kv', STATE_KEY);
    if (loaded && loaded.version) {
      state = Object.assign(state, loaded);
      state.notes = state.notes || [];
      state.boards = state.boards || [];
      state.tagRelations = normalizeTagRelations(state.tagRelations);
      state.todos = Array.isArray(state.todos) ? state.todos : [];
      state.tomb = state.tomb || {};
    }
    await loadAllImages();
    normalizeAll();
    return state;
  }

  /* ---------- 笔记 ---------- */

  /* 图文混排：
     note.blocks = [
       {id, type:'text', items:[{t:'text',v} | {t:'img',imageId,w} | {t:'tag',v}]},
       {id, type:'image', imageId}        // 旧版整块图片，仍然兼容
     ]
     文字项、行内图和整块图片均可带 highlight:true，不改变正文或图片文件。
     文字项用 strike 和 fold 标注划线与折叠组。图片 turns 表示顺时针旋转的直角数。
     文字块里的图片是「行内图」，可以夹在文字中间；tag 是行内标签板块。
     text / imageIds / tags 都是推导出来的，供搜索、卡片预览、画布使用。 */
  function blockPlainText(b) {
    if (!b || b.type === 'image') return '';
    if (b.items && b.items.length) {
      return b.items.map(function (it) {
        if (it.t === 'text') return it.v || '';
        if (it.t === 'tag') return '#' + (it.v || '');
        return '';
      }).join('');
    }
    return b.text || '';
  }

  function normalizeBlock(b) {
    if (!b.id) b.id = uid('b_');
    if (b.type === 'file' && b.file && /^mat_[a-f0-9]{32}$/.test(b.file.id) && typeof b.file.name === 'string') return b;
    if (b.type === 'image') return b;
    b.type = 'text';
    if (!b.items || !b.items.length) {
      b.items = [{ t: 'text', v: b.text || '' }];
    }
    b.items = b.items.filter(function (it) {
      return it && (it.t === 'text' || it.t === 'tag' || it.t === 'img' && it.imageId);
    });
    // 去掉空文字项，合并相邻文字项
    var merged = [];
    b.items.forEach(function (it) {
      if (it.t === 'text') {
        if (!it.v) return;
        var last = merged[merged.length - 1];
        if (last && last.t === 'text' && sameFormat(last, it)) { last.v += it.v; return; }
      }
      merged.push(it);
    });
    if (!merged.length) merged = [{ t: 'text', v: '' }];
    b.items = merged;
    b.text = blockPlainText(b);
    return b;
  }

  function sameFormat(a, b) {
    return !!a.highlight === !!b.highlight && !!a.strike === !!b.strike && a.fold === b.fold;
  }

  function syncDerived(n) {
    var texts = [], imgs = [], inline = [];
    (n.blocks || []).forEach(function (b) {
      if (!b.id) b.id = uid('b_');
      if (b.type === 'image') {
        if (b.imageId) imgs.push(b.imageId);
        return;
      }
      texts.push(blockPlainText(b));
      (b.items || []).forEach(function (it) {
        if (it.t === 'img' && it.imageId) inline.push(it.imageId);
      });
    });
    n.text = texts.join('\n').trim();
    if (!n.text) n.text = (n.blocks || []).filter(function (b) { return b.type === 'file'; })
      .map(function (b) { return b.file.name; }).join('\n');
    n.imageIds = imgs.concat(inline);
    n.tags = extractTags(n.text);
    if (!n.kind) n.kind = 'note';
    return n;
  }

  function normalizeNote(n) {
    if (!n) return n;
    if (!n.blocks || !n.blocks.length) {
      var blocks = [];
      if (n.text && n.text.trim()) blocks.push({ id: uid('b_'), type: 'text', items: [{ t: 'text', v: n.text }] });
      (n.imageIds || []).forEach(function (iid) {
        blocks.push({ id: uid('b_'), type: 'image', imageId: iid });
      });
      n.blocks = blocks;
    }
    n.blocks = n.blocks.filter(function (b) { return b && (b.type !== 'image' || b.imageId); });
    n.blocks.forEach(normalizeBlock);
    return syncDerived(n);
  }
  function normalizeAll() {
    (state.notes || []).forEach(normalizeNote);
  }

  function setBlocks(id, blocks) {
    var n = getNote(id);
    if (!n) return null;
    n.blocks = (blocks || []).map(normalizeBlock);
    syncDerived(n);
    n.updatedAt = now();
    scheduleSave();
    return n;
  }

  function newBlock(type, data) {
    var b = { id: uid('b_'), type: type };
    if (type === 'text') {
      b.items = (data && data.items) || [{ t: 'text', v: (data && data.text) || '' }];
      normalizeBlock(b);
    }
    else if (type === 'image') b.imageId = data && data.imageId;
    return b;
  }

  function createNote(data) {
    data = data || {};
    var note = {
      id: uid('n_'),
      blocks: null,
      text: '',
      imageIds: [],
      tags: [],
      kind: data.kind || 'note',
      createdAt: data.createdAt || now(),
      updatedAt: now(),
      canvas: data.canvas || null
    };

    if (data.blocks && data.blocks.length) {
      note.blocks = data.blocks.map(normalizeBlock);
    } else {
      note.blocks = [];
      if (data.text && data.text.trim()) note.blocks.push(normalizeBlock({ id: uid('b_'), type: 'text', text: data.text }));
      (data.imageIds || []).forEach(function (iid) {
        note.blocks.push({ id: uid('b_'), type: 'image', imageId: iid });
      });
      note.blocks = note.blocks.map(normalizeBlock);
    }
    syncDerived(note);
    state.notes.unshift(note);
    scheduleSave();
    return note;
  }

  function updateNote(id, patch) {
    var n = getNote(id);
    if (!n) return null;
    Object.assign(n, patch);
    if (patch.blocks !== undefined || patch.text !== undefined || patch.imageIds !== undefined) {
      if (patch.text !== undefined && patch.blocks === undefined) {
        // 只改文字：写回第一个文字块（没有就新建）
        var tb = (n.blocks || []).filter(function (b) { return b.type === 'text'; })[0];
        if (tb) tb.text = patch.text;
        else n.blocks = [{ id: uid('b_'), type: 'text', text: patch.text }].concat(n.blocks || []);
      }
      syncDerived(n);
    }
    n.updatedAt = now();
    scheduleSave();
    return n;
  }

  function getNote(id) {
    for (var i = 0; i < state.notes.length; i++) {
      if (state.notes[i].id === id) return state.notes[i];
    }
    return null;
  }

  function deleteNote(id) {
    var old = getNote(id);
    state.notes = state.notes.filter(function (n) { return n.id !== id; });
    if (old) (old.blocks || []).forEach(function(b) {
      if (b.type === 'file') releaseFile(b.file.id);
    });
    state.tomb[id] = now();
    // 清理引用该笔记的画布节点
    state.boards.forEach(function (b) {
      b.nodes = (b.nodes || []).filter(function (nd) { return !(nd.type === 'note' && nd.noteId === id); });
      var alive = {};
      b.nodes.forEach(function (nd) { alive[nd.id] = 1; });
      b.edges = (b.edges || []).filter(function (e) { return alive[e.from] && alive[e.to]; });
    });
    scheduleSave();
  }

  function allTags() {
    var map = Object.create(null);
    state.notes.forEach(function (n) {
      (n.tags || []).forEach(function (t) { map[t] = (map[t] || 0) + 1; });
    });
    return Object.keys(map).sort(function (a, b) { return map[b] - map[a]; })
      .map(function (t) { return { tag: t, count: map[t] }; });
  }

  function queryNotes(opts) {
    opts = opts || {};
    var list = state.notes.slice();
    if (opts.tag) list = list.filter(function (n) { return (n.tags || []).indexOf(opts.tag) !== -1; });
    if (opts.keyword) {
      var k = opts.keyword.toLowerCase();
      list = list.filter(function (n) {
        return (n.text || '').toLowerCase().indexOf(k) !== -1 ||
          (n.blocks || []).some(function (b) { return b.type === 'file' && b.file.name.toLowerCase().includes(k); }) ||
          (n.tags || []).some(function (t) { return t.toLowerCase().indexOf(k) !== -1; });
      });
    }
    list.sort(function (a, b) {
      return Number(!!b.pinned) - Number(!!a.pinned) || noteRank(b) - noteRank(a);
    });
    return list;
  }

  function noteRank(note) {
    return note.pinned || note.listOrder || note.createdAt;
  }

  function swapNotes(first, second) {
    var a = getNote(first), b = getNote(second);
    if (!a || !b || a === b || !!a.pinned !== !!b.pinned) return false;
    var key = a.pinned ? 'pinned' : 'listOrder';
    // 同一毫秒批量创建的笔记也要可交换。仅修正重叠的排序值，不改创建日期。
    var previous = Infinity;
    queryNotes().forEach(function (note) {
      if (!!note.pinned !== !!a.pinned) return;
      if (noteRank(note) >= previous) {
        note[key] = previous - 1;
        note.updatedAt = now();
      }
      previous = noteRank(note);
    });
    var rank = noteRank(a);
    a[key] = noteRank(b);
    b[key] = rank;
    a.updatedAt = b.updatedAt = now();
    scheduleSave();
    return true;
  }

  /* ---------- 画布 ---------- */
  function createBoard(title) {
    var b = {
      id: uid('b_'),
      title: title || '未命名画布',
      nodes: [],
      edges: [],
      view: { x: 0, y: 0, scale: 1 },
      createdAt: now(),
      updatedAt: now()
    };
    state.boards.unshift(b);
    scheduleSave();
    return b;
  }

  function getBoard(id) {
    for (var i = 0; i < state.boards.length; i++) {
      if (state.boards[i].id === id) return state.boards[i];
    }
    return null;
  }

  function deleteBoard(id) {
    state.boards = state.boards.filter(function (b) { return b.id !== id; });
    state.tomb[id] = now();
    scheduleSave();
  }

  /* ---------- 标签关系 ---------- */
  function tagRelationId(a, b) {
    return 'tags:' + JSON.stringify([a, b].sort());
  }

  function normalizeTagRelations(records) {
    var byId = new Map();
    (Array.isArray(records) ? records : []).forEach(function (record) {
      if (!record || typeof record.a !== 'string' || typeof record.b !== 'string' ||
          !record.a || !record.b || record.a >= record.b ||
          !['peer', 'a-main', 'b-main', 'none'].includes(record.kind) ||
          !Number.isFinite(record.updatedAt)) return;
      var id = tagRelationId(record.a, record.b);
      var old = byId.get(id);
      if (!old || old.updatedAt < record.updatedAt) byId.set(id, Object.assign({}, record, { id: id }));
    });
    return Array.from(byId.values());
  }

  function tagHierarchyContains(children, start, target) {
    var pending = [start], seen = new Set();
    while (pending.length) {
      var tag = pending.pop();
      if (tag === target) return true;
      if (seen.has(tag)) continue;
      seen.add(tag);
      (children.get(tag) || []).forEach(function (child) { pending.push(child); });
    }
    return false;
  }

  function resolveTagRelations(except) {
    var children = new Map();
    var active = state.tagRelations.filter(function (link) { return link.kind !== 'none' && link.id !== except; });
    active.sort(function (a, b) { return b.updatedAt - a.updatedAt || a.id.localeCompare(b.id); });
    var links = active.map(function (link) {
      if (link.kind === 'peer') return link;
      var parent = link.kind === 'a-main' ? link.a : link.b;
      var child = parent === link.a ? link.b : link.a;
      // 跨设备分别设置成主标签时，保留连接并打破循环。
      if (tagHierarchyContains(children, child, parent)) return Object.assign({}, link, { kind: 'peer' });
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(child);
      return link;
    });
    return { links: links, children: children };
  }

  function setTagRelation(from, to, kind) {
    if (!from || !to || from === to || !['peer', 'from-main', 'to-main', 'none'].includes(kind)) return false;
    var id = tagRelationId(from, to);
    var pair = [from, to].sort();
    var old = state.tagRelations.find(function (link) { return link.id === id; });
    if (kind === 'from-main' || kind === 'to-main') {
      var parent = kind === 'from-main' ? from : to;
      var child = parent === from ? to : from;
      if (tagHierarchyContains(resolveTagRelations(id).children, child, parent)) return false;
      kind = parent === pair[0] ? 'a-main' : 'b-main';
    }
    if (old && old.kind === kind || !old && kind === 'none') return true;
    state.tagRelations = state.tagRelations.filter(function (link) { return link.id !== id; });
    state.tagRelations.push({ id: id, a: pair[0], b: pair[1], kind: kind,
      updatedAt: Math.max(now(), old ? old.updatedAt + 1 : 0, (state.tomb[id] || 0) + 1) });
    scheduleSave();
    return true;
  }

  /* ---------- 多端同步：快照 / 合并 ---------- */
  function collectImages() {
    var imgs = {};
    function take(id) { if (id && imgCache[id]) imgs[id] = imgCache[id]; }
    state.notes.forEach(function (n) {
      (n.imageIds || []).forEach(take);
      ((n.canvas && n.canvas.nodes) || []).forEach(function (nd) { take(nd.imageId); });
    });
    state.boards.forEach(function (b) {
      (b.nodes || []).forEach(function (nd) { take(nd.imageId); });
    });
    return imgs;
  }

  function snapshot() {
    return { app: 'mindnote', version: 1, exportedAt: now(), state: state, images: collectImages() };
  }

  /**
   * 合并另一份快照：按 id + updatedAt 取新，删除以墓碑时间为准。
   * 返回 { added, updated, removed, pulledImages }
   */
  async function mergeSnapshot(obj) {
    if (!obj || !obj.state) return { added: 0, updated: 0, removed: 0, pulledImages: 0 };
    var res = { added: 0, updated: 0, removed: 0, pulledImages: 0 };

    if (obj.images) {
      for (var k in obj.images) {
        if (!imgCache[k]) {
          imgCache[k] = obj.images[k];
          await DB.set('images', k, obj.images[k]);
          res.pulledImages++;
        }
      }
    }

    state.tomb = state.tomb || {};
    var inTomb = (obj.state.tomb || {});
    for (var tid in inTomb) {
      if (!state.tomb[tid] || inTomb[tid] > state.tomb[tid]) state.tomb[tid] = inTomb[tid];
    }

    function mergeList(key, localArr, incomingArr) {
      var map = Object.create(null);
      localArr.forEach(function (x) { map[x.id] = x; });
      var out = [];
      Object.keys(map).forEach(function (id) {
        var cur = map[id];
        var deadAt = state.tomb[id];
        if (deadAt && deadAt >= (cur.updatedAt || 0)) { res.removed++; return; }
        out.push(cur);
      });
      var seen = Object.create(null);
      out.forEach(function (x) { seen[x.id] = x; });
      (incomingArr || []).forEach(function (n) {
        var deadAt = state.tomb[n.id];
        if (deadAt && deadAt >= (n.updatedAt || 0)) return;
        var cur = seen[n.id];
        if (!cur) { out.push(n); seen[n.id] = n; res.added++; }
        else if ((n.updatedAt || 0) > (cur.updatedAt || 0)) {
          for (var p in n) cur[p] = n[p];
          res.updated++;
        }
      });
      return out;
    }

    state.notes = mergeList('notes', state.notes, obj.state.notes);
    state.notes.sort(function (a, b) { return b.createdAt - a.createdAt; });
    state.boards = mergeList('boards', state.boards, obj.state.boards);
    state.tagRelations = mergeList('tagRelations', state.tagRelations, normalizeTagRelations(obj.state.tagRelations));
    normalizeAll();

    await saveNow();
    return res;
  }

  /* ---------- 导出 ---------- */
  function download(filename, content, mime) {
    if (window.RuibuExport && typeof content === 'string') {
      try {
        if (!window.RuibuExport.begin(filename)) throw new Error('已在导出，请稍后再试');
        for (var start = 0, end; start < content.length; start = end) {
          end = Math.min(content.length, start + 65536);
          if (end < content.length && /[\uD800-\uDBFF]/.test(content[end - 1])) end--;
          if (!window.RuibuExport.append(content.slice(start, end))) throw new Error('本机存储不足');
        }
        window.RuibuExport.finish();
      } catch (err) { UI.toast(err.message || '导出失败'); }
      return true;
    }
    var blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 800);
  }

  function fileIds(notes) {
    var ids = new Set();
    (notes || []).forEach(function(n) {
      (n.blocks || []).forEach(function(b) {
        if (b.type === 'file' && b.file && /^mat_[a-f0-9]{32}$/.test(b.file.id)) ids.add(b.file.id);
      });
    });
    return ids;
  }
  var materialReservations = new Map();
  function reserveFile(id) {
    materialReservations.set(id, (materialReservations.get(id) || 0) + 1);
    return function () {
      var remaining = materialReservations.get(id) - 1;
      if (remaining > 0) materialReservations.set(id, remaining);
      else materialReservations.delete(id);
    };
  }
  async function releaseFile(id) {
    if (materialReservations.has(id) || fileIds(state.notes).has(id)) return;
    try {
      await saveNow();
      if (!materialReservations.has(id) && !fileIds(state.notes).has(id)) await DB.del('kv', 'material:' + id);
    }
    catch (_) { UI.toast('请检查本机剩余空间'); }
  }
  async function exportJSON() {
    var payload = snapshot();
    payload.state = JSON.parse(JSON.stringify(state));
    payload.materials = {};
    for (var id of fileIds(payload.state.notes)) {
      var data = await DB.get('kv','material:' + id);
      if (!data) throw new Error('有附件缺失，无法生成完整备份');
      payload.materials[id] = data;
    }
    var d = new Date();
    var stamp = d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) + '-' + ('0' + d.getHours()).slice(-2) + ('0' + d.getMinutes()).slice(-2);
    return download('mindnote-backup-' + stamp + '.json', JSON.stringify(payload));
  }

  async function importJSON(obj) {
    if (!obj || !obj.state) throw new Error('文件格式不正确');
    var files = fileIds(obj.state.notes);
    for (var fid of files) {
      var src = obj.materials && obj.materials[fid];
      if (typeof src !== 'string' || !/^data:[^,]*;base64,/.test(src) || src.length > 29 * 1024 * 1024)
        throw new Error('备份中的附件缺失或格式不正确');
    }
    for (var fileId of files) await DB.set('kv','material:' + fileId,obj.materials[fileId]);
    if (obj.images) {
      for (var k in obj.images) {
        imgCache[k] = obj.images[k];
        await DB.set('images', k, obj.images[k]);
      }
    }
    var incoming = obj.state;
    state.tagRelations = normalizeTagRelations(state.tagRelations.concat(normalizeTagRelations(incoming.tagRelations)));
    // 合并：按 id 去重
    var noteMap = Object.create(null);
    state.notes.forEach(function (n) { noteMap[n.id] = n; });
    (incoming.notes || []).forEach(function (n) { noteMap[n.id] = n; });
    state.notes = Object.keys(noteMap).map(function (k) { return noteMap[k]; });

    var boardMap = Object.create(null);
    state.boards.forEach(function (b) { boardMap[b.id] = b; });
    (incoming.boards || []).forEach(function (b) { boardMap[b.id] = b; });
    state.boards = Object.keys(boardMap).map(function (k) { return boardMap[k]; });

    var tasks = new Map(state.todos.map(function (task) { return [task.id, task]; }));
    if (Array.isArray(incoming.todos)) incoming.todos.forEach(function (task) {
      if (!task || typeof task.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(task.id)
          || typeof task.title !== 'string' || !task.title.trim()) return;
      var existing = tasks.get(task.id);
      if (existing && existing.updatedAt > task.updatedAt) return;
      tasks.set(task.id, {
        ...Todos.goalFields(task),
        ...(typeof task.sourceNote === 'string' && getNote(task.sourceNote) ? {sourceNote:task.sourceNote} : {}),
        ...(task.sourceFile && typeof task.sourceFile.id === 'string' && Number.isSafeInteger(task.sourceFile.page) && task.sourceFile.page > 0 ? {sourceFile:task.sourceFile} : {}),
        id: task.id, title: task.title.trim().slice(0, 160),
        ...(task.dueDate !== undefined ? { dueDate: /^\d{4}-\d{2}-\d{2}$/.test(task.dueDate || '') ? task.dueDate : null } : {}),
        dueAt: Number.isFinite(task.dueAt) && task.dueAt > 0 ? task.dueAt : null,
        doneAt: Number.isFinite(task.doneAt) && task.doneAt > 0 ? task.doneAt : null,
        remindedAt: task.remindedAt === task.dueAt ? task.remindedAt : null,
        updatedAt: Number.isFinite(task.updatedAt) ? task.updatedAt : now()
      });
    });
    state.todos = Array.from(tasks.values());
    Todos.mergeReviews(state, incoming);
    normalizeAll();
    state.notes.sort(function (a, b) { return b.createdAt - a.createdAt; });
    await saveNow();
  }

  /* ---------- 导出 JSON Canvas（Obsidian 规范） ---------- */
  function toJsonCanvas(board) {
    var nodes = (board.nodes || []).map(function (n) {
      var base = { id: n.id, x: Math.round(n.x), y: Math.round(n.y), width: Math.round(n.w), height: Math.round(n.h) };
      if (n.type === 'text') {
        base.type = 'text';
        base.text = n.text || '';
      } else if (n.type === 'note') {
        var nt = getNote(n.noteId);
        base.type = 'text';
        base.text = nt ? ('# ' + new Date(nt.createdAt).toLocaleDateString() + '\n\n' + (nt.text || '')) : '(笔记已删除)';
      } else {
        base.type = 'text';
        base.text = '![图片](附件)';
      }
      return base;
    });
    var edges = (board.edges || []).map(function (e) {
      return {
        id: e.id,
        fromNode: e.from,
        toNode: e.to,
        fromSide: 'right',
        toSide: 'left',
        label: e.label || ''
      };
    });
    return { nodes: nodes, edges: edges };
  }

  function exportCanvas(board) {
    var data = toJsonCanvas(board);
    return download((board.title || 'canvas') + '.canvas', JSON.stringify(data, null, 2));
  }

  /* ---------- 导入 flomo 导出文件 ---------- */
  /**
   * flomo 导出的 HTML：形如 <div class="memo">...<div class="time">...</div>
   * 也兼容纯文本（按空行分段）与 CSV
   */
  async function parseFlomoFile(file) {
    var text = await file.text();
    var items = [];

    if (/\.csv$/i.test(file.name)) {
      items = parseCSV(text);
    } else if (/\.html?$/i.test(file.name)) {
      var doc = new DOMParser().parseFromString(text, 'text/html');
      var nodes = doc.querySelectorAll('.memo, .note, article');
      if (nodes.length) {
        nodes.forEach(function (el) {
          var contentEl = el.querySelector('.content, .memo-content, .text') || el;
          var timeEl = el.querySelector('.time, .date, time');
          var t = (contentEl.innerText || contentEl.textContent || '').trim();
          if (t) {
            items.push({
              text: t,
              createdAt: timeEl ? (Date.parse(timeEl.textContent.trim()) || null) : null
            });
          }
        });
      } else {
        // 退化：整页文本
        items = splitParagraphs(doc.body.innerText || '');
      }
    } else {
      items = splitParagraphs(text);
    }

    var added = 0;
    items.forEach(function (it) {
      if (!it.text || !it.text.trim()) return;
      createNote({ text: it.text.trim(), createdAt: it.createdAt || undefined });
      added++;
    });
    await saveNow();
    return added;
  }

  function splitParagraphs(text) {
    return String(text).split(/\n\s*\n/).map(function (p) {
      return { text: p.trim() };
    }).filter(function (p) { return p.text; });
  }

  function parseCSV(text) {
    var lines = text.split(/\r?\n/).filter(Boolean);
    if (!lines.length) return [];
    // 跳过表头
    var start = /content|内容/i.test(lines[0]) ? 1 : 0;
    var out = [];
    for (var i = start; i < lines.length; i++) {
      var line = lines[i];
      // 简单 CSV：取第一个字段
      var m = line.match(/^"((?:[^"]|"")*)"|^([^,]*)/);
      var content = m ? (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]) : line;
      if (content && content.trim()) out.push({ text: content.trim() });
    }
    return out;
  }

  async function clearAll() {
    // 先给现有条目打删除墓碑，否则同步会把它们从服务端再拉回来
    var ts = now();
    state.notes.forEach(function (n) { state.tomb[n.id] = ts; });
    state.boards.forEach(function (b) { state.tomb[b.id] = ts; });
    state.tagRelations.forEach(function (link) { state.tomb[link.id] = Math.max(ts, link.updatedAt); });
    var tomb = state.tomb;
    await DB.clear('kv');
    await DB.clear('images');
    imgCache = Object.create(null);
    imgSizes.clear();
    state = { version: 1, notes: [], boards: [], tagRelations: [], todos: [], tomb: tomb, ui: { lastTab: 'notes' } };
    await saveNow();
    scheduleSave();   // 通知同步模块把删除推给服务端
  }

  /* ---------- 导出接口 ---------- */
  global.Store = {
    init: init,
    get state() { return state; },
    save: scheduleSave,
    saveNow: saveNow,
    uid: uid,
    extractTags: extractTags,

    addImage: addImage,
    getImage: getImage,
    getThumbnail: function (id) { return imgCache['thumb:' + id] || getImage(id); },
    imageSize: function (id) { return imgSizes.get(id); },
    compressImage: compressImage,
    readFileAsDataURL: readFileAsDataURL,

    createNote: createNote,
    updateNote: updateNote,
    setBlocks: setBlocks,
    newBlock: newBlock,
    normalizeAll: normalizeAll,
    normalizeNote: normalizeNote,
    sameFormat: sameFormat,
    swapNotes: swapNotes,
    getNote: getNote,
    deleteNote: deleteNote,
    queryNotes: queryNotes,
    allTags: allTags,
    tagRelationId: tagRelationId,
    tagRelations: function () { return resolveTagRelations().links; },
    setTagRelation: setTagRelation,

    createBoard: createBoard,
    getBoard: getBoard,
    deleteBoard: deleteBoard,

    exportJSON: exportJSON,
    reserveFile: reserveFile,
    releaseFile: releaseFile,
    importJSON: importJSON,
    snapshot: snapshot,
    mergeSnapshot: mergeSnapshot,
    onChange: onChange,
    exportCanvas: exportCanvas,
    toJsonCanvas: toJsonCanvas,
    parseFlomoFile: parseFlomoFile,
    download: download,
    clearAll: clearAll
  };
})(window);
