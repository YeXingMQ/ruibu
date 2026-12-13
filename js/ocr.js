/* 本地 OCR。一次只让一个作业占用 WASM 堆，复用相邻图片之间的初始化结果。 */
(function (global) {
  'use strict';

  const base = new URL('vendor/ocr/', document.baseURI).href;
  const langs = 'chi_sim+eng';
  let worker, idle, job = 0, queue = Promise.resolve();

  function stop() {
    clearTimeout(idle);
    if (worker) worker.terminate();
    worker = null;
  }

  function cancelled() { return new DOMException('已取消文字识别', 'AbortError'); }
  function check(signal) { if (signal && signal.aborted) throw cancelled(); }

  // 直接使用固定版本 Tesseract.js 6.0.1 的 Worker 消息协议，便于在加载模型时
  // 也能中断并释放线程。这里只传本地路径和字节数组，不接受任意图片 URL。
  function run(action, payload, signal, progress) {
    check(signal);
    const jobId = ++job;
    return new Promise((resolve, reject) => {
      const fail = () => finish(Error(action === 'recognize' ?
        '本机识别失败，请尝试更清晰的截图' : '本机识别组件无法加载，请检查安装包或更新系统 WebView'));
      const abort = () => finish(cancelled());
      const timer = setTimeout(() => finish(Error('识别超时，请尝试截取较小区域')), 90000);
      function finish(error, result) {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', abort);
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        if (error) reject(error);
        else resolve(result);
      }
      if (signal) signal.addEventListener('abort', abort, { once: true });
      worker.onerror = worker.onmessageerror = fail;
      worker.onmessage = ({data}) => {
        if (data.jobId !== jobId) return;
        if (data.status === 'resolve') finish(null, data.data);
        else if (data.status === 'reject') fail();
        else if (progress) progress(Math.max(0, Math.min(1, data.data.progress || 0)));
      };
      try {
        worker.postMessage({workerId: 'ocr', jobId, action, payload},
          payload.image ? [payload.image.buffer] : []);
      } catch (_) { fail(); }
    });
  }

  async function ready(signal) {
    if (worker) return;
    if (!global.Worker || !global.WebAssembly) throw Error('本机暂不支持 OCR，请更新系统 WebView');
    worker = new Worker(base + 'worker.min.js');
    await run('load', {options: {lstmOnly: true, corePath: base}}, signal);
    await run('loadLanguage', {langs, options: {
      langPath: base, gzip: false, cacheMethod: 'none', lstmOnly: true
    }}, signal);
    await run('initialize', {langs, oem: 1}, signal);
  }

  async function decode(source, signal) {
    if (source instanceof HTMLCanvasElement) return source;
    const blob = source instanceof Blob;
    if (blob ? source.size > 32 * 1024 * 1024 :
      typeof source !== 'string' || source.length > 45 * 1024 * 1024 ||
      !/^data:image\/(?:png|jpe?g|gif|bmp|webp|avif);base64,/i.test(source)) {
      throw Error('请使用本地图片，单张不超过 32 MB');
    }
    const url = blob ? URL.createObjectURL(source) : source;
    const img = new Image();
    const cancel = () => img.removeAttribute('src');
    try {
      if (signal) signal.addEventListener('abort', cancel, { once: true });
      img.src = url;
      await img.decode();
      return img;
    } catch (_) {
      check(signal);
      throw Error('本机无法读取这张图片，请尝试另存为 PNG 或 JPG');
    } finally {
      if (signal) signal.removeEventListener('abort', cancel);
      if (blob) URL.revokeObjectURL(url);
    }
  }

  function darkBackground(image, w, h) {
    // 对深色课件、黑底长截图反色，避免在大片深色背景上丢掉浅色文字。
    const sample = document.createElement('canvas');
    sample.width = sample.height = 24;
    const ctx = sample.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 24, 24);
    ctx.drawImage(image, 0, 0, w, h, 0, 0, 24, 24);
    const pixels = ctx.getImageData(0, 0, 24, 24).data;
    let dark = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] + pixels[i + 1] * 2 + pixels[i + 2] < 440) dark++;
    }
    return dark > 24 * 24 * 0.6;
  }

  async function recognize(source, {signal, onProgress} = {}) {
    check(signal);
    clearTimeout(idle);
    const canvas = document.createElement('canvas');
    const report = value => { if (onProgress) onProgress(value); };
    try {
      report(0);
      const image = await decode(source, signal);
      check(signal);
      const w = image.naturalWidth || image.width, h = image.naturalHeight || image.height;
      if (!w || !h || w * h > 48000000 || Math.max(w,h) > 65000) throw Error('图片尺寸过大，请分段识别');
      await ready(signal);
      report(0.1);
      const dark = darkBackground(image, w, h);
      // 竖向长截图分段处理，不把整张长图挤到一页宽。每段约占 12 MB 像素缓冲区。
      const scale = Math.min(2, Math.max(1, 1100 / w), 2000 / w);
      const width = Math.ceil(w * scale);
      const maxHeight = Math.min(4096, Math.floor(3000000 / width));
      const count = Math.ceil(h * scale / maxHeight);
      const lines = [];
      for (let i = 0; i < count; i++) {
        check(signal);
        const top = Math.max(0, Math.floor(i * h / count) - (i ? Math.ceil(36 / scale) : 0));
        const end = Math.min(h, Math.ceil((i+1) * h / count) + (i < count - 1 ? Math.ceil(36 / scale) : 0));
        canvas.width = width;
        canvas.height = Math.ceil((end - top) * scale);
        const ctx = canvas.getContext('2d', {alpha: false});
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        if (dark) ctx.filter = 'invert(1)';
        ctx.drawImage(image, 0, top, w, end - top, 0, 0, canvas.width, canvas.height);
        const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!png) throw Error('图片转换失败，请尝试分段识别');
        const data = await run('recognize', {
          image: new Uint8Array(await png.arrayBuffer()),
          options: {tessedit_pageseg_mode: '6'}, output: {text: true}
        }, signal, part => report(0.1 + 0.89 * (i + part) / count));
        const next = String(data.text || '').trim().replace(/([\u3400-\u9FFF]) +(?=[\u3400-\u9FFF])/g, '$1')
          .split('\n').filter(Boolean);
        for (let n = Math.min(4, next.length, lines.length); n > 0; n--) {
          if (lines.slice(-n).join('\n') === next.slice(0,n).join('\n')) {
            next.splice(0,n);
            break;
          }
        }
        lines.push(...next);
      }
      report(1);
      idle = setTimeout(stop, 20000);
      return lines.join('\n');
    } catch (error) {
      stop();
      throw error;
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  function image(source, options) {
    const task = queue.then(() => recognize(source, options));
    queue = task.then(() => {}, () => {});
    return task;
  }

  global.OCR = {image};
})(window);
