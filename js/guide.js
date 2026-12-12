var Guide = (function () {
  'use strict';
  const seenKey = 'ruibu.guide.seen';
  const steps = [
    {title:'写下第一条笔记', icon:'note', text:'点底部加号新建笔记。可以插入图片、标签和文件，再用笔记底栏的「创建画布」整理思路。', tab:'notes', action:'打开笔记'},
    {title:'从课件到复习', icon:'file', text:'在顶栏「资料」导入讲义。打开笔记点「AI 总结」，可选择笔记正文或课件页段，把结果写回笔记。', tab:'materials', action:'打开资料'},
    {title:'让 AI 记住重要内容', icon:'memory', text:'在「设置」接入自己的模型。在「AI 记忆」保存偏好，也能从笔记总结中选取值得记住的内容。', tab:'memory', action:'打开 AI 记忆'},
    {title:'跟踪目标和日常记录', icon:'todo', text:'在「待办」设置进度、提醒和奖励，用周复盘记录自评。顶栏「收支」支持手动记账及导入账单。', tab:'todos', action:'打开待办'}
  ];
  let dialog, navigate, version, installation, current = 0;

  function build() {
    dialog = document.createElement('dialog');
    dialog.id = 'guide-dialog';
    dialog.setAttribute('aria-labelledby','guide-title');
    dialog.innerHTML = '<header><strong>RUIBU 使用指南</strong><button id="guide-skip">跳过</button></header>' +
      '<div class="guide-content"><span class="empty-emblem"><svg class="ico"><use/></svg></span>' +
      '<h2 id="guide-title"></h2><p></p><button class="learn-link" id="guide-goto"></button></div>' +
      '<footer><button class="learn-secondary" id="guide-prev">上一步</button>' +
      '<span id="guide-step"></span><button class="learn-primary" id="guide-next">下一步</button></footer>';
    document.body.append(dialog);
    const find = s => dialog.querySelector(s);
    find('#guide-skip').onclick = close;
    find('#guide-goto').onclick = () => { close(); navigate(steps[current].tab); };
    find('#guide-prev').onclick = () => { current--; render(); };
    find('#guide-next').onclick = () => {
      if (current === steps.length-1) close();
      else { current++; render(); }
    };
    dialog.oncancel = event => { event.preventDefault(); close(); };
  }

  function render() {
    const step = steps[current];
    dialog.querySelector('use').setAttribute('href','#i-'+step.icon);
    dialog.querySelector('h2').textContent = step.title;
    dialog.querySelector('p').textContent = step.text;
    dialog.querySelector('#guide-goto').textContent = step.action;
    dialog.querySelector('#guide-step').textContent = (current+1)+' / '+steps.length;
    dialog.querySelector('#guide-prev').disabled = current === 0;
    dialog.querySelector('#guide-next').textContent = current === steps.length-1 ? '开始使用' : '下一步';
  }

  function open() {
    if (!dialog) build();
    if (dialog.open) return;
    current = 0;
    render();
    dialog.showModal();
  }

  function close() {
    if (!dialog || !dialog.open) return false;
    try { localStorage.setItem(seenKey, installation || version); } catch (_) {}
    dialog.close();
    return true;
  }

  async function firstVisit() {
    let id;
    try {
      if (window.RuibuViewer && typeof window.RuibuViewer.installationId === 'function') {
        id = window.RuibuViewer.installationId();
      } else if (/Electron\//i.test(navigator.userAgent)) {
        const result = await fetch('api/installation', {cache:'no-store'});
        if (result.ok) id = (await result.json()).id;
      }
    } catch (_) {}
    installation = id ? version+':'+id : version;
    try { if (localStorage.getItem(seenKey) === installation) return; } catch (_) {}
    open();
  }

  function bind(switchTab, buildVersion) {
    navigate = switchTab;
    version = buildVersion;
    for (const id of ['settings-guide','top-guide']) document.getElementById(id).onclick = open;
  }

  return {bind, firstVisit, close, isOpen: () => !!(dialog && dialog.open)};
})();
