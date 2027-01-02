/* 只在本机绘制当前笔记的图文。分享前预览，默认略过折叠内容。 */
var NoteShare = (function () {
  'use strict';

  async function pages(note, includeFolded, live) {
    const width = 900, margin = 56, line = 61, available = width - 2 * margin;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = 5400;
    const ctx = canvas.getContext('2d', {alpha:false}), files = [];
    const date = new Date(note.createdAt).toLocaleDateString();
    const font = '35px "Microsoft YaHei", sans-serif';
    let x, y, visible = false, previousFold;

    function start() {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, canvas.height);
      ctx.fillStyle = '#158558';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText('RUIBU', margin, 72);
      ctx.fillStyle = '#617167';
      ctx.font = '26px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(date + '   ·   ' + (files.length + 1), width-margin, 72);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#dce9e1';
      ctx.fillRect(margin, 104, available, 2);
      ctx.font = font;
      x = margin;
      y = 138;
    }
    function save() {
      if (files.length >= 40) throw Error('笔记过长，请分段分享');
      const out = document.createElement('canvas');
      out.width = width;
      out.height = Math.min(canvas.height, y + margin + (x > margin ? line : 0));
      out.getContext('2d').drawImage(canvas,0,0);
      const url = out.toDataURL('image/jpeg', .91);
      out.width = out.height = 0;
      if (!url.startsWith('data:image/jpeg;base64,')) throw Error('生成长图失败，请稍后重试');
      files.push(url);
    }
    function newline() { x = margin; y += line; }
    function space(h) {
      if (y+h > canvas.height-margin) { save(); start(); }
    }
    function text(value, item) {
      for (const char of value) {
        if (char === '\n') { newline(); continue; }
        const w = ctx.measureText(char).width;
        if (x+w > width-margin) newline();
        space(line);
        if (item.highlight) {
          ctx.fillStyle = '#ffed91';
          ctx.fillRect(x,y+18,w+1,27);
        }
        ctx.fillStyle = item.strike ? '#858f96' : item.t === 'tag' ? '#236ab5' : '#202a34';
        ctx.fillText(char,x,y+43);
        if (item.strike) ctx.fillRect(x,y+30,w+1,3);
        x += w;
      }
    }
    async function picture(item) {
      const img = new Image();
      const src = Store.getImage(item.imageId);
      if (!/^data:image\/(png|jpe?g|gif|bmp|webp|avif);base64,/i.test(src)) throw Error('无法读取笔记图片');
      img.src = src;
      await img.decode();
      if (x > margin) newline();
      const turns = item.turns & 3;
      const w = turns % 2 ? img.naturalHeight : img.naturalWidth;
      const h = turns % 2 ? img.naturalWidth : img.naturalHeight;
      const scale = Math.min(available/w, 2);
      const dw = w*scale, dh = h*scale;
      for (let top = 0; top < dh;) {
        const height = Math.min(dh-top, canvas.height-260);
        space(height+20);
        ctx.save();
        ctx.beginPath();
        ctx.rect((width-dw)/2,y+8,dw,height);
        ctx.clip();
        ctx.translate(width/2,y+8+dh/2-top);
        ctx.rotate(turns*Math.PI/2);
        ctx.drawImage(img,-img.naturalWidth*scale/2,-img.naturalHeight*scale/2,img.naturalWidth*scale,img.naturalHeight*scale);
        ctx.restore();
        if (item.highlight) {
          ctx.lineWidth = 6;
          ctx.strokeStyle = '#f1c526';
          ctx.strokeRect((width-dw)/2,y+8,dw,height);
        }
        top += height;
        y += Math.ceil(height)+20;
      }
    }
    start();
    try {
      for (const block of note.blocks) {
        if (block.type === 'file') continue;
        for (const item of block.type === 'image' ? [block] : block.items) {
          if (!live()) return [];
          if (!includeFolded && item.fold) {
            if (previousFold !== item.fold) text('〔已折叠〕',{strike:false});
            previousFold = item.fold;
            continue;
          }
          previousFold = null;
          if (item.imageId) { await picture(item); visible = true; }
          else {
            const value = item.t === 'tag' ? '#' + item.v : item.v;
            if (value.trim()) visible = true;
            text(value,item);
          }
        }
        if (x > margin) newline();
      }
      if (!visible) throw Error('没有可分享的图文，请检查正文和折叠选项');
      save();
      return files;
    } finally { canvas.width = canvas.height = 0; }
  }

  function nativeShare(urls) {
    const bridge = window.RuibuExport;
    bridge.resetShare();
    try {
      for (const url of urls) {
        const data = url.slice(url.indexOf(',')+1);
        for (let i=0; i<data.length; i+=65536) {
          if (!bridge.shareChunk(data.slice(i,i+65536), i+65536 >= data.length)) throw Error();
        }
      }
      if (!bridge.shareImages()) throw Error();
    } catch (_) {
      bridge.resetShare();
      throw Error('无法准备分享图片，请检查可用空间');
    }
  }

  function open(note) {
    if (App.pendingNoteImages(note.id)) { UI.toast('图片还在导入，请稍后分享'); return; }
    const body = document.createElement('div');
    body.className = 'share-preview';
    body.innerHTML = '<p>仅分享本条笔记的图文，不含画布和文件附件。</p>' +
      '<label><input type="checkbox"> 包含折叠的文字和图片</label>' +
      '<p role="status"></p><div class="share-pages"></div>';
    const check = body.querySelector('input'), status = body.querySelector('[role=status]');
    const list = body.querySelector('.share-pages');
    check.parentElement.hidden = !note.blocks.some(b=>b.fold || (b.items || []).some(i=>i.fold));
    let revision = 0, urls = [], files = [], mode;
    async function send() {
      try {
        if (mode === 'android') nativeShare(urls);
        else if (mode === 'web') await navigator.share({files});
        else if (files.length === 1) Store.download(files[0].name, files[0]);
        else {
          const {zipSync} = await import('../vendor/fflate/fflate.js');
          const parts = {};
          for (const file of files) parts[file.name] = new Uint8Array(await file.arrayBuffer());
          if (body.isConnected) Store.download('RUIBU-'+Date.now()+'.zip',zipSync(parts,{level:0}),'application/zip');
        }
        if (body.isConnected) UI.close();
      } catch (error) {
        if (!body.isConnected || error.name === 'AbortError') return;
        if (mode === 'web') {
          mode = 'save';
          button.textContent = '保存长图';
          status.textContent = '此浏览器无法直接分享，可以保存后发送。';
        } else status.textContent = error.message;
      }
    }
    UI.modal({title:'分享笔记',bodyNode:body,actions:[
      {label:'取消'}, {label:'分享长图',cls:'primary',onClick:()=>{ send(); return false; }}
    ]});
    const button = document.querySelector('#modal-actions .primary');
    async function refresh() {
      const current = ++revision;
      const live = () => current === revision && body.isConnected;
      button.disabled = true;
      list.replaceChildren();
      status.textContent = '正在生成预览…';
      try {
        const data = await pages(note,check.checked,live);
        if (!live()) return;
        urls = data;
        mode = window.RuibuExport && RuibuExport.shareImages ? 'android' : 'save';
        if (mode !== 'android') {
          files = urls.map((url,i)=>{
            const bytes = Uint8Array.from(atob(url.split(',')[1]),c=>c.charCodeAt(0));
            return new File([bytes],'RUIBU-'+Date.now()+'-'+(i+1)+'.jpg',{type:'image/jpeg'});
          });
          if (navigator.share && navigator.canShare && navigator.canShare({files})) mode='web';
        }
        urls.forEach((url,i)=>{
          const img = new Image();
          img.alt = '笔记预览 '+(i+1);
          img.src = url;
          list.appendChild(img);
        });
        status.textContent = '共 '+urls.length+' 张，'+(mode === 'save' ? '保存后可发给好友。' : '可发送至微信、QQ 等应用。');
        button.textContent = mode === 'save' ? (files.length > 1 ? '保存 ZIP' : '保存长图') : '分享长图';
        button.disabled = false;
      } catch (err) { if (live()) status.textContent = err.message; }
    }
    check.onchange = refresh;
    refresh();
  }
  return {open};
})();
