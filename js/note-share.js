/* 只在本机绘制当前笔记的图文。分享前预览，默认略过折叠内容。 */
var NoteShare = (function () {
  'use strict';

  async function pages(note, includeFolded, hd, live, progress) {
    // Keep layout in logical pixels. Bound the bitmap height on mobile WebViews.
    const density = hd ? 2 : 1, pageHeight = hd ? 3200 : 5400;
    const width = 900, margin = 50, line = 64, available = width - 2 * margin;
    const canvas = document.createElement('canvas');
    canvas.width = width*density;
    canvas.height = pageHeight*density;
    const ctx = canvas.getContext('2d', {alpha:false}), files = [];
    ctx.scale(density,density);
    ctx.imageSmoothingQuality = 'high';
    const date = new Date(note.createdAt).toLocaleDateString();
    const font = '38px "Microsoft YaHei", sans-serif';
    let x, y, visible = false, previousFold;

    function start() {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, pageHeight);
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
      if (files.length >= (hd ? 72 : 40)) throw Error('笔记过长，请分段分享');
      const pixels = canvas.width;
      const bottom = Math.min(pageHeight, y + margin + (x > margin ? line : 0));
      // Encode full pages in place to avoid allocating another full-size bitmap.
      const height = (pageHeight-bottom < 100 ? pageHeight : bottom)*density;
      const out = document.createElement('canvas');
      let source = canvas;
      if (height < canvas.height) {
        out.width = pixels;
        out.height = height;
        out.getContext('2d').drawImage(canvas,0,0);
        source = out;
      }
      const url = source.toDataURL('image/jpeg', hd ? .98 : .91);
      if (!url.startsWith('data:image/jpeg;base64,')) throw Error('生成长图失败，可切换到省流模式重试');
      let thumbnail = url;
      if (hd) {
        out.width = width;
        out.height = height/density;
        const small = out.getContext('2d');
        small.imageSmoothingQuality = 'high';
        small.drawImage(canvas,0,0,pixels,height,0,0,out.width,out.height);
        thumbnail = out.toDataURL('image/jpeg', .93);
      }
      out.width = out.height = 0;
      const raw = url.length - url.indexOf(',') - 1;
      const bytes = raw/4*3 - (url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0);
      files.push({url,thumbnail,width:pixels,height,bytes});
    }
    function newline() { x = margin; y += line; }
    // Let long notes repaint between pages and stop promptly if the preview is closed.
    async function nextPage() {
      save();
      start();
      progress(files.length);
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    async function text(value, item) {
      for (const char of value) {
        if (char === '\n') { newline(); continue; }
        const w = ctx.measureText(char).width;
        if (x+w > width-margin) newline();
        if (y+line > pageHeight-margin) {
          await nextPage();
          if (!live()) return;
        }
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
        const height = Math.min(dh-top, pageHeight-260);
        if (y+height+20 > pageHeight-margin) {
          await nextPage();
          if (!live()) return;
        }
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
            if (previousFold !== item.fold) await text('〔已折叠〕',{strike:false});
            previousFold = item.fold;
            continue;
          }
          previousFold = null;
          if (item.imageId) { await picture(item); visible = true; }
          else {
            const value = item.t === 'tag' ? '#' + item.v : item.v;
            if (value.trim()) visible = true;
            await text(value,item);
          }
        }
        if (x > margin) newline();
      }
      if (!live()) return [];
      if (!visible) throw Error('没有可分享的图文，请检查正文和折叠选项');
      save();
      return files;
    } finally { canvas.width = canvas.height = 0; }
  }

  const batchSize = 9, androidLimit = 64 * 1024 * 1024;

  // The Android bridge caps both the number of images and their total bytes.
  function batchesFor(data, android) {
    const groups = [];
    let bytes = 0;
    data.forEach((page, index) => {
      let group = groups[groups.length-1];
      if (!group || group.pages.length === batchSize || (android && bytes+page.bytes > androidLimit)) {
        group = {start:index, pages:[]};
        groups.push(group);
        bytes = 0;
      }
      group.pages.push(page);
      bytes += page.bytes;
    });
    return groups;
  }

  function jpegBytes(page) {
    const raw = atob(page.url.slice(page.url.indexOf(',')+1));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  }

  // Each page embeds the original JPEG without a second compression pass.
  // All non-image parts are ASCII, so string lengths are also byte offsets.
  function pdfFile(data, name) {
    const chunks = [], offsets = [0], kids = [];
    let size = 0;
    function append(part) {
      chunks.push(part);
      size += part.length;
    }
    function object(id, value, stream) {
      offsets[id] = size;
      append(id + ' 0 obj\n<< ' + value);
      if (stream) {
        append(' /Length ' + stream.length + ' >>\nstream\n');
        append(stream);
        append('\nendstream');
      } else append(' >>');
      append('\nendobj\n');
    }
    append('%PDF-1.4\n');
    object(1, '/Type /Catalog /Pages 2 0 R');
    data.forEach((page, i) => {
      const id = 3+i*3, w = 450, h = w*page.height/page.width;
      kids.push(id+' 0 R');
      object(id, '/Type /Page /Parent 2 0 R /MediaBox [0 0 '+w+' '+h+'] '+
        '/Resources << /XObject << /Im '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R');
      object(id+1, '/Type /XObject /Subtype /Image /Width '+page.width+' /Height '+page.height+
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', jpegBytes(page));
      object(id+2, '', 'q '+w+' 0 0 '+h+' 0 0 cm /Im Do Q');
    });
    object(2, '/Type /Pages /Count '+kids.length+' /Kids ['+kids.join(' ')+']');
    const xref = size;
    append('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
    for (const offset of offsets.slice(1)) append(String(offset).padStart(10,'0')+' 00000 n \n');
    append('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
    return new File(chunks,name+'.pdf',{type:'application/pdf'});
  }

  async function nativeShare(data, pdf, live) {
    const bridge = window.RuibuExport;
    bridge.resetShare();
    try {
      if (pdf) {
        if (pdf.size > androidLimit) throw Error('PDF 超过 64 MB，请改用分批发图');
        // 48 KiB encodes to exactly 65536 base64 characters per bridge call.
        const chunk = 48 * 1024;
        for (let i = 0; i < pdf.size; i += chunk) {
          const bytes = new Uint8Array(await pdf.slice(i,i+chunk).arrayBuffer());
          if (!live()) { bridge.resetShare(); return; }
          let str = '';
          for (let j = 0; j < bytes.length; j += 4096) {
            str += String.fromCharCode(...bytes.subarray(j,j+4096));
          }
          if (!bridge.sharePdfChunk(btoa(str),i+chunk >= pdf.size)) throw Error('无法准备 PDF，请改用分批发图');
        }
      } else {
        for (const page of data) {
          const raw = page.url.slice(page.url.indexOf(',')+1);
          for (let i=0; i<raw.length; i+=65536) {
            if (!bridge.shareChunk(raw.slice(i,i+65536), i+65536 >= raw.length)) throw Error('无法准备图片，请检查可用空间');
          }
        }
      }
      if (!bridge.shareImages()) throw Error('无法打开分享面板，请重试');
    } catch (err) {
      bridge.resetShare();
      throw err;
    }
  }

  function open(note) {
    if (App.pendingNoteImages(note.id)) { UI.toast('图片还在导入，请稍后分享'); return; }
    const body = document.createElement('div');
    body.className = 'share-preview';
    body.innerHTML = '<p>只分享正文和图片，不含画布与文件附件。</p>' +
      '<label><input type="checkbox"> 包含折叠的文字和图片</label>' +
      '<div class="share-quality"><select aria-label="分享清晰度"><option value="hd">高清 · 1800 px</option><option value="compact">省流 · 900 px</option></select><span>点预览可放大</span></div>' +
      '<div class="share-format" hidden><button type="button">图片</button><button type="button">整篇 PDF</button></div>' +
      '<p role="status"></p>' +
      '<div class="share-batches" hidden><button type="button">上一批</button><strong></strong><button type="button">下一批</button></div>' +
      '<div class="share-pages"></div>';
    const check = body.querySelector('input'), status = body.querySelector('[role=status]');
    const list = body.querySelector('.share-pages'), format = body.querySelector('.share-format');
    const quality = body.querySelector('select');
    const batches = body.querySelector('.share-batches');
    const [pictures, documentButton] = format.children;
    const [prev, counter, next] = batches.children;
    const android = window.RuibuExport && RuibuExport.shareImages;
    const name = 'RUIBU-'+Date.now();
    check.parentElement.hidden = !note.blocks.some(b=>b.fold || (b.items || []).some(i=>i.fold));
    let revision = 0, data = [], groups = [], batch = 0, pdf = false, files = [], mode, busy = false;
    UI.modal({title:'分享笔记',bodyNode:body,actions:[
      {label:'关闭'}, {label:'分享长图',cls:'primary',onClick:()=>{ send(); return false; }}
    ]});
    const button = document.querySelector('#modal-actions .primary');
    function selectedPages() {
      return pdf ? data : groups[batch].pages;
    }
    function caption() {
      const action = mode === 'save' ? '保存' : '分享';
      if (pdf) return action+' PDF';
      if (groups.length > 1) return action+'第 '+(batch+1)+' 批';
      return action+(mode === 'save' && files.length > 1 ? ' ZIP' : '长图');
    }
    function render() {
      const total = groups.length, start = pdf ? 0 : groups[batch].start;
      const selected = selectedPages();
      const split = total > 1;
      format.hidden = !!(android && !RuibuExport.sharePdfChunk);
      pictures.textContent = split ? '分批发图' : '图片';
      pictures.setAttribute('aria-pressed',String(!pdf));
      documentButton.setAttribute('aria-pressed',String(pdf));
      batches.hidden = pdf || !split;
      counter.textContent = (batch+1)+' / '+total+' 批';
      prev.disabled = batch === 0;
      next.disabled = batch === total-1;
      list.replaceChildren();
      selected.forEach((page,i)=>{
        const img = new Image();
        img.alt = '笔记预览 '+(start+i+1);
        img.loading = 'lazy';
        img.src = data.length > 1 ? page.thumbnail : page.url;
        img.tabIndex = 0;
        img.setAttribute('role','button');
        img.onclick = () => App.previewShare(selected,i);
        img.onkeydown = e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); img.click(); }
        };
        img.width = page.width;
        img.height = page.height;
        list.appendChild(img);
      });
      list.scrollTop = 0;
      try {
        files = [];
        if (pdf && android && data.reduce((sum,page)=>sum+page.bytes,0) > androidLimit) {
          throw Error('PDF 超过 64 MB，请切换到省流模式或分批发图');
        }
        if (pdf) files = [pdfFile(data,name)];
        else if (!android) {
          files = selected.map((page,i)=>new File([jpegBytes(page)],
            name+'-'+String(start+i+1).padStart(2,'0')+'.jpg',{type:'image/jpeg'}));
        }
        mode = android ? 'android' : navigator.share && navigator.canShare && navigator.canShare({files}) ? 'web' : 'save';
        status.textContent = pdf ? '共 '+data.length+' 页，合成 1 个 PDF 文件。' :
          split ? '共 '+data.length+' 张，本批第 '+(start+1)+'–'+(start+selected.length)+' 张。'+
            (mode === 'save' ? '按批保存后发送。' : batch === total-1 ? '这是最后一批。' : '发完后返回，点「下一批」。') :
          '共 '+data.length+' 张。'+(format.hidden ? '可发送至微信、QQ 等应用。' : '小字较多时建议发 PDF。');
        button.textContent = caption();
        button.disabled = false;
      } catch (error) { status.textContent = error.message; button.disabled = true; }
    }
    function setBusy(value) {
      busy = value;
      button.disabled = quality.disabled = check.disabled = value;
      format.inert = batches.inert = value;
    }
    async function send() {
      if (busy || button.disabled) return;
      setBusy(true);
      const live = () => body.isConnected;
      try {
        if (mode === 'android') await nativeShare(selectedPages(),pdf && files[0],live);
        else if (mode === 'web') await navigator.share({files});
        else if (files.length === 1) Store.download(files[0].name, files[0]);
        else {
          const {zipSync} = await import('../vendor/fflate/fflate.js');
          const parts = {};
          for (const file of files) parts[file.name] = new Uint8Array(await file.arrayBuffer());
          if (live()) Store.download(name+'-'+(batch+1)+'.zip',zipSync(parts,{level:0}),'application/zip');
        }
        // The Android chooser does not confirm delivery. Leave this batch selected for retry.
        if (live() && (pdf || groups.length <= 1)) UI.close();
      } catch (error) {
        if (!live() || error.name === 'AbortError') return;
        if (mode === 'web') {
          mode = 'save';
          button.textContent = caption();
          status.textContent = '此浏览器无法直接分享，可以保存后发送。';
        } else status.textContent = error.message;
      } finally { setBusy(false); }
    }
    async function refresh() {
      const current = ++revision;
      const live = () => current === revision && body.isConnected;
      button.disabled = format.hidden = batches.hidden = true;
      batch = 0;
      data = [];
      groups = [];
      files = [];
      list.replaceChildren();
      status.textContent = '正在生成预览…';
      try {
        const result = await pages(note,check.checked,quality.value === 'hd',live,count=>{
          if (live()) status.textContent = '正在生成预览，已完成 '+count+' 页…';
        });
        if (!live()) return;
        data = result;
        groups = batchesFor(data,android);
        render();
      } catch (err) { if (live()) status.textContent = err.message; }
    }
    prev.onclick = () => { if (!busy && batch > 0) { batch--; render(); } };
    next.onclick = () => { if (!busy && batch+1 < groups.length) { batch++; render(); } };
    pictures.onclick = () => { if (!busy && pdf) { pdf = false; render(); } };
    documentButton.onclick = () => { if (!busy && !pdf) { pdf = true; render(); } };
    quality.onchange = check.onchange = refresh;
    refresh();
  }
  return {open};
})();
