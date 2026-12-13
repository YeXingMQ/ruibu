/* Attachments live outside the frequently saved note state. */
(function () {
  'use strict';
  var input = document.getElementById('file-material'), jobs = new Map(), request;
  var redraw, finishEditing;
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function button(cls, text, fn) {
    var node = el('button', cls, text);
    node.type = 'button';
    node.onclick = fn;
    return node;
  }
  function init(render, finish) {
    redraw = render;
    finishEditing = finish;
    input.accept = Materials.accept;
    input.onchange = function() {
      var files = Array.from(this.files);
      this.value = '';
      if (request && files.length) attach(request.note,files,request.mark);
      request = null;
    };
    document.getElementById('note-study').onclick = function() {
      finishEditing();
      var note = Store.getNote(App.noteId);
      if (note) study(note);
    };
  }
  function pick(note,mark) {
    request = {note:note,mark:mark};
    input.value = '';
    input.click();
  }
  function insert(note, blocks, mark) {
    var next = note.blocks.slice(), i = mark ? next.findIndex(function(b) { return b.id === mark.id; }) : -1;
    if (i < 0 || next[i].type !== 'text') next.push(...blocks);
    else {
      var cursor = mark.offset, before = [], after = [];
      next[i].items.forEach(function (item) {
        var len = item.t === 'text' ? item.v.length : 1;
        if (cursor >= len) before.push(item);
        else if (cursor <= 0 || item.t !== 'text') after.push(item);
        else {
          before.push({t:'text',v:item.v.slice(0,cursor)});
          after.push({t:'text',v:item.v.slice(cursor)});
        }
        cursor -= len;
      });
      if (before.length) blocks.unshift(Store.newBlock('text',{items:before}));
      if (after.length) blocks.push(Store.newBlock('text',{items:after}));
      next.splice(i,1,...blocks);
    }
    Store.setBlocks(note.id,next);
  }
  function attach(note, files, mark) {
    if (!note || !files.length) return;
    var job = (jobs.get(note.id) || Promise.resolve()).then(async function() {
      var added = [], errors = [], reservations = [];
      var cancelled = false;
      var progress = el('div','material-progress');
      var current = el('span','');
      current.setAttribute('role','status');
      progress.append(current,button('learn-secondary','取消',function () { cancelled = true; }));
      document.body.append(progress);
      try {
        for (var index = 0; index < files.length; index++) {
          if (cancelled || Store.getNote(note.id) !== note) break;
          var file = files[index];
          current.textContent = '导入 '+(index+1)+' / '+files.length+' · '+file.name;
          try {
            var m = await Materials.read(file);
            if (cancelled || Store.getNote(note.id) !== note) break;
            reservations.push({id:m.id, done:Store.reserveFile(m.id)});
            await DB.set('kv','material:' + m.id,m.data);
            added.push({id:Store.uid('b_'),type:'file',file:{id:m.id,name:m.name,type:m.type,size:m.size}});
          } catch (err) { errors.push(file.name + ' · ' + (err.message || '读取失败')); }
        }
        if (cancelled || Store.getNote(note.id) !== note) {
          if (cancelled) UI.toast('已取消资料导入');
          return;
        }
        if (added.length) {
          if (App.noteId === note.id) finishEditing();
          insert(note,added,mark);
          await Store.saveNow();
          redraw(note);
        }
        UI.toast(errors.length ? errors.join('，') + '。可以重新选择失败的文件。' : '已导入 ' + added.length + ' 个文件');
      } finally {
        progress.remove();
        reservations.forEach(function(r){r.done();});
        for (var id of new Set(reservations.map(function(r){return r.id;}))) await Store.releaseFile(id);
      }
    }).catch(function(){ UI.toast('文件保存失败，请检查本机空间'); }).finally(function(){
      if (jobs.get(note.id) === job) jobs.delete(note.id);
    });
    jobs.set(note.id,job);
    return job;
  }
  async function load(file) {
    var data = await DB.get('kv','material:' + file.id);
    if (!data) throw new Error('附件缺失，请从完整备份恢复');
    return Object.assign({},file,{data:data});
  }
  async function view(file,page,noteId) {
    try {
      const material = await load(file);
      if (!document.querySelector('.study-chat') && (!noteId || App.noteId === noteId)) {
        await Materials.open(material,page,noteId);
      }
    } catch (err) { UI.toast(err.message || '预览失败'); }
  }
  function card(note,b) {
    var file = b.file, row = el('div','learn-file');
    row.dataset.bid = b.id;
    var open = button('learn-open','',function(){ view(file,null,note.id); });
    var ext = file.name.split('.').pop().toUpperCase();
    var info = el('span','learn-info');
    info.append(el('strong','',file.name),el('span','learn-sub',file.size > 1048576 ?
      (file.size/1048576).toFixed(1)+' MB · 点开预览' : Math.ceil(file.size/1024)+' KB · 点开预览'));
    open.append(el('span','learn-ext',ext.slice(0,5)), info);
    var remove = button('learn-remove','×',async function(){
      if (!await UI.confirm('移除这份资料？','将从这条笔记移除文件，已保存的文字总结会保留。','移除')) return;
      if (Store.getNote(note.id) !== note || !note.blocks.includes(b)) return;
      finishEditing();
      Store.setBlocks(note.id,note.blocks.filter(function(x){return x !== b;}));
      redraw(note);
      await Store.releaseFile(file.id);
    });
    remove.setAttribute('aria-label','移除附件 ' + file.name);
    row.append(open,button('learn-link','AI 总结',function(){finishEditing();study(note,b);}),remove);
    return row;
  }
  function study(note, initial, combined) {
    if ((combined || [note]).some(n=>jobs.has(n.id) || App.pendingNoteImages(n.id))) {
      UI.toast('还有图片或资料正在导入，完成后再总结。');
      return;
    }
    Materials.close();
    StudyChat.open(combined || [note], initial, load, redraw);
  }
  function library() {
    var list = document.getElementById('materials-list');
    list.replaceChildren();
    for (var note of Store.queryNotes({})) {
      for (var block of note.blocks.filter(function(b){ return b.type === 'file'; })) {
        var row = el('div','library-row');
        var file = block.file;
        var title = String(note.text || '').trim().split('\n')[0].slice(0,64) || '仅附件笔记';
        row.append(button('library-file',file.name,function (ref) { return function(){view(ref);}; }(file)),
          button('learn-link',title,function (id) {return function(){App.openSource(id);};}(note.id)));
        list.append(row);
      }
    }
    if (!list.childElementCount) list.append(el('p','learn-sub','已导入笔记的课件会显示在这里。'));
  }

  async function chooseNotes() {
    var pane = el('div','summary-pick');
    var hint = el('p','learn-sub','选 2 至 8 条笔记，包含正文、图片和附件。可按标签筛选。');
    var filter = el('select','set-input');
    filter.setAttribute('aria-label','标签');
    filter.add(new Option('全部标签',''));
    Store.allTags().forEach(function(t){filter.add(new Option('#'+t.tag,t.tag));});
    var rows = el('div','summary-pick-list'), picked = new Map();
    pane.append(hint,filter,rows);
    function render() {
      rows.replaceChildren();
      var notes = Store.queryNotes({tag:filter.value || undefined}).filter(function(n){return n.kind !== 'diary' && (String(n.text || '').trim() || n.imageIds.length);});
      notes.forEach(function(note){
        var label = el('label','learn-check');
        var box = el('input','');
        box.type = 'checkbox';
        box.checked = picked.has(note.id);
        var title = note.text.trim().split('\n')[0].slice(0,64) || '图片笔记 · '+note.imageIds.length+' 张';
        box.onchange = function(){
          if (!box.checked) picked.delete(note.id);
          else if (picked.size < 8) picked.set(note.id,note);
          else {box.checked = false; UI.toast('最多选择 8 条笔记');}
          hint.textContent = '已选 '+picked.size+' 条笔记';
        };
        label.append(box,title);
        rows.append(label);
      });
      if (!notes.length) rows.append(el('p','learn-sub','这个范围内没有笔记。'));
    }
    filter.onchange = render;
    render();
    var ok = await UI.modal({title:'多笔记总结',bodyNode:pane,actions:[
      {label:'取消'}, {label:'进入对话',cls:'primary',onClick:function(){
        if (picked.size >= 2) return true;
        UI.toast('请至少选择两条笔记'); return false;
      }}
    ]});
    if (!ok) return;
    var originals = Array.from(picked.values());
    study(originals[0], null, originals);
  }

  window.Study = {library:library, chooseNotes:chooseNotes,
    openSource:function(note,ref) {
      var block = note && note.blocks.find(function(b){return b.type === 'file' && b.file.id === ref.id;});
      if (block) view(block.file,ref.page,note.id);
    },init:init,attach:attach,pick:pick,card:card,pending:function(id){return jobs.get(id);},
    source:function(note,ref) {
      var b = note.blocks.find(function(b){return b.type === 'file' && b.file.id === ref.id;});
      if (b) return button('study-source learn-link','查看原文 · '+b.file.name,function(){view(b.file,ref.page,note.id);});
    }};
})();
