/* 课件只在本机解析。PDF 按需渲染，Office 只读取正文 XML，永不执行宏、脚本或外链。 */
(function (global) {
  'use strict';

  const types = {
    pdf: 'application/pdf',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    txt: 'text/plain',
    md: 'text/markdown',
    markdown: 'text/markdown'
  };
  const accept = [...new Set(Object.values(types)), ...Object.keys(types).map(k => '.' + k)].join(',');
  const limit = 20 * 1024 * 1024;
  let viewer = null;

  function extension(file) {
    const name = String(file.name || '');
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() :
      Object.keys(types).find(k => types[k] === file.type);
    if (ext === 'ppt' || ext === 'doc') throw Error('请先另存为 PPTX、DOCX 或 PDF');
    if (!Object.prototype.hasOwnProperty.call(types, ext)) throw Error('支持 PDF、PPTX、DOCX、TXT 和 Markdown 文件');
    return ext;
  }

  async function read(file) {
    const ext = extension(file);
    if (!file.size) throw Error('文件为空，无法导入');
    if (file.size > limit) throw Error('单个文件不能超过 20 MB，请拆分后导入');
    const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
    if (ext === 'pdf' && !new TextDecoder().decode(head).includes('%PDF-')) throw Error('无法识别 PDF 文件');
    if ((ext === 'docx' || ext === 'pptx') && !(head[0] === 80 && head[1] === 75)) {
      throw Error('无法识别 Office 文件，请先解除加密或转为 PDF');
    }
    const type = types[ext];
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reader.onabort = () => reject(Error('读取失败，请重新选择文件'));
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(file.slice(0, file.size, type));
    });
    const digest = crypto.subtle
      ? new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())).slice(0, 16)
      : crypto.getRandomValues(new Uint8Array(16));
    const id = 'mat_' + Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
    return { id, name: file.name, type, size: file.size, data };
  }

  // 仅解码内嵌数据，绝不把备份文件中的字符串当作可请求的网址。
  function bytesOf(file) {
    const data = file.data;
    if (typeof data !== 'string' || data.length > Math.ceil(limit / 3) * 4 + 256 ||
        !/^data:[^,]{0,220};base64,/i.test(data)) throw Error('附件数据无效，请重新导入');
    try {
      const encoded = data.slice(data.indexOf(',') + 1);
      if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded);
      const raw = atob(encoded);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
      return bytes;
    } catch (_) { throw Error('附件数据损坏，请重新导入'); }
  }

  async function loadPDF(file) {
    let pdf;
    try {
      pdf = await import('../vendor/pdfjs/pdf.min.js');
    } catch (_) { throw Error('PDF 阅读组件加载失败，请更新系统 WebView 或应用'); }
    const base = new URL('vendor/pdfjs/', document.baseURI).href;
    pdf.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.js';
    const task = pdf.getDocument({
      data: bytesOf(file),
      cMapUrl: base + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/',
      wasmUrl: base + 'wasm/', iccUrl: base + 'iccs/',
      isEvalSupported: false, enableXfa: false, maxImageSize: 32000000
    });
    try {
      return await task.promise;
    } catch (err) {
      await task.destroy();
      if (err.name === 'PasswordException') throw Error('该 PDF 受密码保护，请先解除保护后导入');
      throw Error('无法打开 PDF，请检查文件是否完整');
    }
  }

  function decode(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (_) { return new TextDecoder('gb18030').decode(bytes); }
  }

  function parseXML(data) {
    const xml = decode(data);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('不支持包含外部声明的文档');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw Error('文档内容不完整');
    return doc;
  }

  function xmlText(data) {
    const doc = parseXML(data);
    const chunks = [];
    for (const el of doc.getElementsByTagName('*')) {
      if (el.localName === 't') chunks.push(el.textContent);
      else if (el.localName === 'tab') chunks.push('\t');
      else if (el.localName === 'p' || el.localName === 'br') chunks.push('\n');
    }
    return chunks.join('').replace(/\n{3,}/g, '\n\n').trim();
  }

  function textSections(text) {
    text = text.replace(/\r\n?/g, '\n').trim();
    if (!text || text.includes('\0')) throw Error('未能读取正文，请改用 PDF 或纯文本文件');
    const sections = [];
    for (let start = 0; start < text.length;) {
      let end = Math.min(start + 4000, text.length);
      if (end < text.length) {
        const split = text.lastIndexOf('\n', end);
        if (split >= start + 2000) end = split + 1;
        else if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
      }
      sections.push({ label: '第 ' + (sections.length + 1) + ' 节', text: text.slice(start, end) });
      start = end;
    }
    return sections;
  }

  async function office(file, ext) {
    const { unzipSync } = await import('../vendor/fflate/fflate.js');
    let parts, total = 0;
    const wanted = ext === 'docx' ? /^word\/document\.xml$/ :
      /^ppt\/(?:slides\/slide\d+\.xml|presentation\.xml|_rels\/presentation\.xml\.rels)$/;
    try {
      parts = unzipSync(bytesOf(file), { filter(entry) {
        if (!wanted.test(entry.name)) return false;
        total += entry.originalSize;
        if (!entry.originalSize || total > 12 * 1024 * 1024) throw Error('size');
        return true;
      } });
    } catch (err) {
      if (err.message === 'size') throw Error('文档正文过大，请拆分后再试');
      throw Error('无法解析文档，请先解除加密或转为 PDF');
    }
    if (ext === 'docx' && parts['word/document.xml']) {
      return textSections(xmlText(parts['word/document.xml']));
    }
    // 幻灯片的显示顺序由 presentation.xml 决定，文件编号可能随编辑发生变化。
    const deck = parts['ppt/presentation.xml'], rels = parts['ppt/_rels/presentation.xml.rels'];
    if (!deck || !rels) throw Error('缺少幻灯片目录，请转为 PDF 后重试');
    const paths = new Map();
    for (const item of parseXML(rels).getElementsByTagNameNS('*', 'Relationship')) {
      const target = item.getAttribute('Target') || '';
      if (!/^(?:\/ppt\/)?slides\/slide\d+\.xml$/.test(target)) continue;
      paths.set(item.getAttribute('Id'), target.startsWith('/') ? target.slice(1) : 'ppt/' + target);
    }
    const slides = Array.from(parseXML(deck).getElementsByTagNameNS('*', 'sldId'));
    if (!slides.length) throw Error('此演示文件没有可读的幻灯片');
    return slides.map((slide, n) => {
      const rel = Array.from(slide.attributes).find(a => a.localName === 'id' && a.namespaceURI);
      const content = rel && parts[paths.get(rel.value)];
      return { label: '第 ' + (n + 1) + ' 张幻灯片', text: content ? xmlText(content) : '' };
    });
  }

  async function extract(file) {
    const ext = extension(file);
    if (ext === 'docx' || ext === 'pptx') return office(file, ext);
    if (ext !== 'pdf') return textSections(decode(bytesOf(file)));
    const doc = await loadPDF(file);
    try {
      const sections = [];
      for (let index = 1; index <= doc.numPages; index++) {
        let text = '';
        try {
          const page = await doc.getPage(index);
          const content = await page.getTextContent();
          text = content.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : '')).join('').trim();
          page.cleanup();
        } catch (_) { /* 保留空页索引，调用方可明确提示识别缺失 */ }
        sections.push({ label: '第 ' + index + ' 页', text });
      }
      return sections;
    } finally { await doc.loadingTask.destroy(); }
  }

  async function recognizePage(doc, index, {signal, onProgress} = {}) {
    const check = () => {
      if (signal && signal.aborted) throw new DOMException('已取消文字识别', 'AbortError');
    };
    check();
    if (!Number.isInteger(index) || index < 1 || index > doc.numPages) throw Error('PDF 页码无效');
    const page = await doc.getPage(index);
    const canvas = document.createElement('canvas');
    let render;
    const cancel = () => { if (render) render.cancel(); };
    try {
      check();
      const {width, height} = page.getViewport({scale: 1});
      // 单独以适合 OCR 的清晰度渲染，不依赖预览区宽度、手机朝向或缩放值。
      const scale = Math.min(1650/width, 4096/height, Math.sqrt(3600000/(width*height)));
      const viewport = page.getViewport({scale});
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      if (signal) signal.addEventListener('abort', cancel, {once: true});
      render = page.render({canvasContext: canvas.getContext('2d'), viewport});
      await render.promise;
      render = null;
      check();
      return await global.OCR.image(canvas, {signal, onProgress});
    } catch (err) {
      check();
      throw err;
    } finally {
      if (signal) signal.removeEventListener('abort', cancel);
      page.cleanup();
      canvas.width = canvas.height = 0;
    }
  }

  async function ocrPages(file, pages, options) {
    if (options.signal && options.signal.aborted) throw new DOMException('已取消文字识别', 'AbortError');
    const doc = await loadPDF(file);
    try {
      for (const page of pages) {
        const text = await recognizePage(doc, page, {
          signal:options.signal,
          onProgress:progress=>{ if (options.onProgress) options.onProgress(progress,page); }
        });
        options.onPage(page,text);
      }
    } finally { await doc.loadingTask.destroy(); }
  }
  async function ocrPage(file, pageNumber, options) {
    let result;
    await ocrPages(file,[pageNumber],{...options,onPage:(_,text)=>{result=text;}});
    return result;
  }

  function readingPosition(id, page) {
    // 仅保存最近 60 份材料的序号，既不复制文件也不记录文件名。
    try {
      const key = 'ruibu.materials.positions';
      const positions = JSON.parse(localStorage.getItem(key) || '[]');
      if (!page) return (positions.find(row => row[0] === id) || [])[1] || 1;
      const next = [[id, page], ...positions.filter(row => row[0] !== id)];
      localStorage.setItem(key, JSON.stringify(next.slice(0, 60)));
    } catch (_) { return 1; }
  }

  function close() {
    if (!viewer) return false;
    const old = viewer;
    viewer = null;
    if (old.scan) old.scan.abort();
    if (old.render) old.render.cancel();
    if (old.pdf) old.pdf.loadingTask.destroy().catch(() => {});
    if (old.onResize) window.removeEventListener('resize', old.onResize);
    if (old.node.open && old.node.close) old.node.close();
    old.node.remove();
    document.body.classList.remove('reading-beside');
    if (old.focus && old.focus.isConnected) old.focus.focus({ preventScroll: true });
    return true;
  }

  async function open(file, pageNumber, noteId) {
    close();
    const node = document.createElement('dialog');
    node.className = 'material-reader';
    node.setAttribute('aria-labelledby', 'material-reader-title');
    node.innerHTML =
      '<header><div><h2 id="material-reader-title"></h2><span class="mr-type"></span></div>' +
      '<button type="button" class="mr-ocr" hidden aria-expanded="false">提取文字</button>' +
      '<button type="button" class="mr-close">关闭</button></header>' +
      '<div class="mr-pages" aria-live="polite"></div>' +
      '<section class="mr-ocr-panel" hidden><div><span role="status"></span>' +
      '<button class="mr-ocr-copy" hidden>复制</button><button class="mr-ocr-stop">取消</button></div>' +
      '<pre hidden tabindex="0"></pre></section>' +
      '<footer hidden><div><button class="mr-prev" aria-label="上一页">‹</button>' +
      '<input class="mr-index" type="number" min="1" inputmode="numeric" aria-label="跳转到">' +
      '<span class="mr-total"></span><button class="mr-next" aria-label="下一页">›</button></div>' +
      '<div><button class="mr-less" aria-label="缩小">−</button>' +
      '<button class="mr-zoom" aria-label="恢复初始大小">100%</button>' +
      '<button class="mr-more" aria-label="放大">+</button></div></footer>';
    const find = sel => node.querySelector(sel);
    const body = find('.mr-pages'), pageInput = find('.mr-index'), bar = find('footer');
    const view = viewer = { node, focus: document.activeElement };
    find('h2').textContent = file.name;
    body.textContent = '正在本机打开资料…';
    find('.mr-close').onclick = close;
    document.body.appendChild(node);
    // A docked reader uses a non-modal dialog so the genuine note editor stays editable.
    const split = document.createElement('button');
    split.type = 'button';
    split.className = 'mr-split';
    find('.mr-close').before(split);
    let preferSplit = true;
    function layout() {
      const available = noteId && App.noteId === noteId && innerWidth >= 900 &&
        !document.getElementById('sheet-note').classList.contains('hidden');
      split.hidden = !available;
      const dock = !!(available && preferSplit);
      split.textContent = dock ? '单独阅读' : '并排笔记';
      if (node.open && node.classList.contains('is-docked') === dock) return;
      if (node.open) node.close();
      document.body.classList.toggle('reading-beside', dock);
      node.classList.toggle('is-docked', dock);
      if (dock && node.show) node.show();
      else if (node.showModal) node.showModal();
      else node.setAttribute('open', '');
    }
    layout();
    node.oncancel = e => { e.preventDefault(); close(); };
    let sections, count, current = 1, zoom = 1, generation = 0;
    const scan = find('.mr-ocr'), panel = find('.mr-ocr-panel'), result = find('.mr-ocr-panel pre');
    const status = find('.mr-ocr-panel [role=status]'), copy = find('.mr-ocr-copy'), stop = find('.mr-ocr-stop');
    function dismissScan() {
      if (view.scan) view.scan.abort();
      view.scan = null;
      panel.hidden = true;
      result.textContent = '';
      scan.setAttribute('aria-expanded','false');
    }
    stop.onclick = dismissScan;
    scan.onclick = async () => {
      if (!panel.hidden) return dismissScan();
      const ctrl = view.scan = new AbortController();
      const title = '第 ' + current + ' 页';
      panel.hidden = false;
      scan.setAttribute('aria-expanded','true');
      copy.hidden = result.hidden = true;
      stop.textContent = '取消';
      status.textContent = title + ' · 正在本机提取…';
      try {
        const text = await recognizePage(view.pdf, current, {
          signal: ctrl.signal,
          onProgress: value => { status.textContent = title + ' · 本机识别 ' + Math.round(value * 100) + '%'; }
        });
        if (view.scan !== ctrl) return;
        result.textContent = text;
        copy.hidden = result.hidden = !text;
        result.scrollTop = 0;
        status.textContent = text ? title + ' · OCR 结果请核对' : '未识别出文字，请核对原页';
      } catch (_) {
        if (view.scan === ctrl) status.textContent = '本页识别失败，请重试或检查原件';
      } finally {
        if (view.scan === ctrl) stop.textContent = '收起';
      }
    };
    copy.onclick = async () => {
      const ctrl = view.scan;
      try {
        await navigator.clipboard.writeText(result.textContent);
        if (view.scan === ctrl) status.textContent = '文字已复制';
      } catch (_) {
        if (view.scan !== ctrl) return;
        const selection = window.getSelection();
        selection.selectAllChildren(result);
        status.textContent = '已选中，请手动复制';
      }
    };
    split.onclick = () => { preferSplit = !preferSplit; layout(); if (count) show(current); };
    view.onResize = () => {
      layout();
      if (view.pdf && count) show(current);
    };
    window.addEventListener('resize', view.onResize);

    async function show(index) {
      const turn = ++generation;
      if (view.render) view.render.cancel();
      const next = Math.min(count, Math.max(1, Math.trunc(index) || 1));
      if (next !== current) dismissScan();
      current = next;
      readingPosition(file.id, current);
      pageInput.value = current;
      find('.mr-prev').disabled = current === 1;
      find('.mr-next').disabled = current === count;
      find('.mr-more').disabled = zoom >= 3;
      find('.mr-less').disabled = zoom <= 0.75;
      find('.mr-zoom').textContent = Math.round(zoom * 100) + '%';
      body.scrollTop = body.scrollLeft = 0;
      if (!view.pdf) {
        const content = document.createElement('article');
        content.style.fontSize = 16 * zoom + 'px';
        content.textContent = sections[current - 1].text || '此页未提取到文本。如含图片，可先转为 PDF 查看原页。';
        body.replaceChildren(content);
        return;
      }
      body.textContent = '正在绘制第 ' + current + ' 页…';
      const active = () => viewer === view && turn === generation;
      try {
        const page = await view.pdf.getPage(current);
        if (!active()) return;
        const native = page.getViewport({ scale: 1 });
        const width = Math.max(200, body.clientWidth - 24) * zoom;
        // 控制移动端的单页画布大小，避免横屏、超长页、大倍率缩放时耗尽显存。
        const scale = Math.min(width * Math.min(devicePixelRatio, 2) / native.width,
          Math.sqrt(6000000 / (native.width * native.height)), 8192 / Math.max(native.width, native.height));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.style.width = zoom * 100 + '%';
        canvas.setAttribute('aria-label', file.name + ' 第 ' + current + ' 页');
        view.render = page.render({ canvasContext: canvas.getContext('2d'), viewport });
        await view.render.promise;
        if (active()) {
          body.replaceChildren(canvas);
          view.render = null;
          page.cleanup();
        }
      } catch (_) {
        if (active()) body.textContent = '此页无法显示，请尝试其他页面或重新导入。';
      }
    }

    try {
      const ext = extension(file);
      const pdf = ext === 'pdf', slides = ext === 'pptx';
      find('.mr-type').textContent = pdf ? 'PDF · 原页预览' :
        ext.toUpperCase() + ((slides || ext === 'docx') ? ' · 仅展示正文，不含图片与版式' : ' · 文本预览');
      if (pdf) {
        const doc = await loadPDF(file);
        if (viewer !== view) { await doc.loadingTask.destroy(); return; }
        view.pdf = doc;
        scan.hidden = false;
        count = doc.numPages;
      } else {
        sections = await extract(file);
        if (viewer !== view) return;
        count = sections.length;
      }
      bar.hidden = false;
      pageInput.max = count;
      find('.mr-total').textContent = '/ ' + count + (pdf ? ' 页' : slides ? ' 张' : ' 节');
      find('.mr-prev').onclick = () => show(current - 1);
      find('.mr-next').onclick = () => show(current + 1);
      find('.mr-less').onclick = () => { zoom -= 0.25; show(current); };
      find('.mr-more').onclick = () => { zoom += 0.25; show(current); };
      find('.mr-zoom').onclick = () => { zoom = 1; show(current); };
      pageInput.onchange = () => show(Number(pageInput.value) || current);
      pageInput.onkeydown = e => { if (e.key === 'Enter') pageInput.blur(); };
      node.onkeydown = e => {
        if (e.target === pageInput || e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === 'ArrowLeft' && current > 1) show(current - 1);
        if (e.key === 'ArrowRight' && current < count) show(current + 1);
      };
      await show(pageNumber || readingPosition(file.id));
    } catch (err) {
      if (viewer === view) body.textContent = err.message || '文件预览失败';
    }
  }

  global.Materials = { read, extract, open, close, accept, ocrPage, ocrPages };
})(window);
