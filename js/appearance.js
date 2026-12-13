/* Preferences live outside note snapshots, including a downscaled local wallpaper. */
var Appearance = (function () {
  'use strict';
  const key = 'appearance:v1', root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const themes = {
    jade: ['经典绿', '#36c66c', '#2bb35f', '#76dfb6'],
    ocean: ['海蓝', '#3366c8', '#2151ac', '#97bdff'],
    violet: ['藤紫', '#7652c2', '#5c36ae', '#c5a8ff'],
    amber: ['秋橙', '#b45821', '#97400b', '#ffb47d'],
    rose: ['蔷薇', '#bd476c', '#a62b54', '#ff9fba'],
    ink: ['墨灰', '#506074', '#38485c', '#bacbe1']
  };
  const modes = {light:'浅色', dark:'深色', auto:'跟随系统'};
  const sizes = {small:'小', normal:'标准', large:'大', xlarge:'特大'};
  const walls = {none:'纯色', hills:'远山', mist:'霞光', photo:'相册'};
  const hills = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 1000">' +
    '<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#9dc7d1"/><stop offset=".62" stop-color="#fdf2d4"/></linearGradient></defs>' +
    '<rect width="900" height="1000" fill="url(#sky)"/><circle cx="631" cy="303" r="91" fill="#fff8db"/>' +
    '<path fill="#a2bab8" d="M0 360 135 447 251 397 542 543 725 425 900 514V1000H0Z"/>' +
    '<path fill="#69959d" d="M0 409Q250 489 440 664Q620 516 900 469V1000H0Z"/>' +
    '<path fill="#396975" d="M0 530Q340 610 511 783Q749 640 900 665V1000H0Z"/>' +
    '<path fill="#224856" d="M900 696Q651 708 459 837T0 805V1000H900Z"/></svg>';
  const presets = {
    none: 'none', hills: 'url("data:image/svg+xml,' + encodeURIComponent(hills) + '")',
    mist: 'radial-gradient(ellipse at 8% 8%, #ffce9f, transparent 60%),radial-gradient(ellipse at 90% 25%, #a0bff7,transparent 62%),linear-gradient(140deg,#ffdfb5,#f7adc7 62%,#b9a2eb)'
  };
  const defaults = () => ({accent:'jade', mode:'light', size:'normal', wall:'none', opacity:45, blur:0, scopes:['notes','ai'], photo:null});
  let prefs = defaults(), draft, dialog, saving = false, photoURL, photoBlob, version = 0;
  const find = selector => dialog.querySelector(selector);
  function apply(p) {
    const t = themes[p.accent], dark = p.mode === 'auto' ? system.matches : p.mode === 'dark';
    const style = root.style;
    root.dataset.dark = dark;
    root.dataset.accent = p.accent;
    root.dataset.size = p.size;
    const hex = dark ? t[3] : t[1];
    const rgb = hex.slice(1).match(/../g).map(x=>parseInt(x,16)).join(',');
    style.setProperty('--accent-rgb', rgb);
    style.setProperty('--green', t[1]);
    style.setProperty('--green-2', dark ? t[3] : t[2]);
    if (!dark && p.accent === 'jade') style.removeProperty('--green-soft');
    else style.setProperty('--green-soft', 'rgba(' + rgb + ',' + (dark ? '.16' : '.10') + ')');
    style.setProperty('--reading', ({small:14, normal:16, large:18, xlarge:21})[p.size] + 'px');
    if (photoBlob !== p.photo) {
      if (photoURL) URL.revokeObjectURL(photoURL);
      photoBlob = p.photo;
      photoURL = photoBlob ? URL.createObjectURL(photoBlob) : null;
    }
    style.setProperty('--wallpaper', p.wall === 'photo' && photoURL ? 'url("' + photoURL + '")' : presets[p.wall] || 'none');
    root.dataset.wall = p.wall === 'none' ? '' : p.scopes.join(' ');
    style.setProperty('--wall-opacity', p.opacity / 100);
    style.setProperty('--wall-blur', p.blur + 'px');
    document.querySelector('meta[name="theme-color"]').content = dark ? '#1c2128' : '#ffffff';
    document.getElementById('appearance-summary').textContent = [t[0], modes[p.mode], p.wall === 'photo' ? '自选照片' : walls[p.wall]].join(' · ');
    window.dispatchEvent(new Event('ruibu-theme'));
  }
  function sync() {
    apply(draft);
    dialog.querySelectorAll('[data-choice]').forEach(btn => {
      btn.setAttribute('aria-pressed', btn.dataset.choice === draft[btn.parentNode.dataset.group]);
    });
    for (const k of ['opacity', 'blur']) {
      const slider = find('#look-' + k);
      slider.value = draft[k];
      slider.nextElementSibling.textContent = draft[k] + (k === 'blur' ? ' px' : '%');
    }
    find('.look-wall-settings').hidden = draft.wall === 'none';
    dialog.querySelectorAll('.look-scopes input').forEach(box => box.checked = draft.scopes.includes(box.value));
    find('#look-status').textContent = '';
    find('#look-save').disabled = false;
  }
  function close() {
    if (!dialog || !dialog.open) return false;
    if (!saving) {
      version++;
      draft = null;
      dialog.close();
      apply(prefs);
    }
    return true;
  }
  async function save() {
    if (saving) return;
    if (draft.wall !== 'none' && !draft.scopes.length) {
      find('#look-status').textContent = '请选择背景位置';
      return;
    }
    saving = true;
    const next = {...draft, photo: draft.wall === 'photo' ? draft.photo : null};
    try {
      await DB.set('kv', key, next);
      prefs = next;
    } catch (error) {
      find('#look-status').textContent = '保存失败，请检查本机空间';
      return;
    } finally { saving = false; }
    close();
    UI.toast('外观已保存');
  }
  async function choosePhoto(e) {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    const request = ++version, url = URL.createObjectURL(file);
    find('#look-status').textContent = '读取中…';
    find('#look-save').disabled = true;
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (request !== version) return;
      const ratio = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const photo = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .9));
      if (request !== version) return;
      if (!photo) throw new Error();
      draft.photo = photo;
      draft.wall = 'photo';
      sync();
    } catch (error) {
      if (request === version) {
        find('#look-status').textContent = '无法读取，请换一张照片';
        find('#look-save').disabled = false;
      }
    } finally { URL.revokeObjectURL(url); }
  }
  function makeDialog() {
    dialog = document.createElement('dialog');
    dialog.id = 'look-dialog';
    dialog.setAttribute('aria-labelledby','look-title');
    dialog.innerHTML = `<header><h2 id="look-title">外观与背景</h2>
  <button class="icon-btn" id="look-cancel" aria-label="取消更改"><svg class="ico"><use href="#i-close"/></svg></button>
</header>
<div class="look-grid">
  <div class="look-preview">
    <div class="look-sample">
      <div class="look-sample-header"><svg class="ico"><use href="#i-note"/></svg> 我的笔记</div>
      <div class="look-sample-note"><b>今天的学习清单</b><div>整理课堂笔记，复习函数与极限。</div><span>#高数</span></div>
      <div class="look-sample-bubble">从一道例题开始吧</div>
    </div>
    <small>实时预览</small>
  </div>
  <div class="look-options">
    <h3>显示模式</h3><div data-group="mode"></div>
    <h3>主题色</h3><div data-group="accent"></div>
    <h3>正文字号</h3><div data-group="size"></div>
    <h3>背景图</h3><div data-group="wall"></div>
    <input type="file" id="look-file" accept="image/*" hidden>
    <div class="look-wall-settings">
      <label>浓度<input id="look-opacity" type="range" min="10" max="100" step="5"><output></output></label>
      <label>模糊<input id="look-blur" type="range" min="0" max="18"><output></output></label>
      <h3>应用背景到</h3>
      <div class="look-scopes"><label><input type="checkbox" value="notes">笔记列表</label><label><input type="checkbox" value="editor">笔记正文</label><label><input type="checkbox" value="ai">AI 对话</label></div>
    </div>
    <p class="look-tip">照片保存在本机，不随笔记同步或导出。</p>
  </div>
</div>
<footer><button id="look-reset">恢复默认</button><span id="look-status" role="status"></span>
  <button id="look-save" class="learn-primary">保存</button></footer>`;
    document.body.appendChild(dialog);
    const groups = {accent:themes, mode:modes, size:sizes, wall:walls};
    dialog.querySelectorAll('[data-group]').forEach(group => {
      const name = group.dataset.group;
      for (const [value, title] of Object.entries(groups[name])) {
        const button = document.createElement('button');
        button.dataset.choice = value;
        if (name === 'accent' || name === 'wall') {
          const tile = document.createElement('i');
          if (name === 'accent') tile.style.backgroundColor = title[1];
          else if (value === 'photo') tile.innerHTML = '<svg class="ico"><use href="#i-image"/></svg>';
          else tile.style.backgroundImage = presets[value];
          button.appendChild(tile);
        }
        button.append(name === 'accent' ? title[0] : title);
        button.onclick = () => {
          if (value === 'photo') return find('#look-file').click();
          version++;
          draft[name] = value;
          sync();
        };
        group.appendChild(button);
      }
    });
    for (const k of ['opacity','blur']) {
      find('#look-' + k).oninput = e => {
        draft[k] = Number(e.target.value);
        root.style.setProperty('--wall-' + k, k === 'blur' ? draft[k] + 'px' : draft[k]/100);
        e.target.nextElementSibling.textContent = draft[k] + (k === 'blur' ? ' px' : '%');
      };
    }
    find('.look-scopes').onchange = () => {
      draft.scopes = Array.from(dialog.querySelectorAll('.look-scopes :checked'), el => el.value);
      root.dataset.wall = draft.scopes.join(' ');
      find('#look-status').textContent = '';
    };
    find('#look-file').onchange = choosePhoto;
    find('#look-save').onclick = save;
    find('#look-reset').onclick = () => { version++; draft = defaults(); sync(); };
    find('#look-cancel').onclick = close;
    dialog.oncancel = e => { e.preventDefault(); close(); };
  }
  async function init() {
    try {
      const stored = await DB.get('kv', key);
      if (stored) prefs = {...defaults(), ...stored};
      apply(prefs);
    } catch (_) { reset(); }
    document.querySelectorAll('[data-appearance]').forEach(btn => {
      btn.onclick = () => {
        if (!dialog) makeDialog();
        draft = {...prefs};
        sync();
        dialog.showModal();
        find('.look-options').scrollTop = 0;
      };
    });
    system.addListener(() => apply(draft || prefs));
  }
  function reset() { prefs = defaults(); apply(prefs); }
  return {init, reset, close, isOpen: () => dialog && dialog.open};
})();
