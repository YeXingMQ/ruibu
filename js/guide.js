var Guide = (function () {
  'use strict';
  const seenKey = 'ruibu.guide.seen';
  const steps = [
    {name:'笔记', title:'写下第一条笔记', icon:'note', tab:'notes', action:'打开全部笔记', tips:[
      '手机点底部「＋」，电脑点笔记列表上方的输入区。试着写下今天没弄懂的一道题。',
      '点「#」加标签，用相册或相机插图。选中文字后点底栏「高亮」，或先点「高亮」再点图片。点「插入」可在图片后写字。',
      '顶栏图标可以切换功能。手机点左上角「☰」展开侧栏，找资料、换背景或重看这份指南。'
    ]},
    {name:'资料', title:'从课件到复习', icon:'file', tab:'materials', action:'打开资料', tips:[
      '从「资料」导入课件，或点笔记底部的回形针。支持 PDF、PPTX、DOCX、TXT 和 Markdown。',
      '在 PDF 阅读页或笔记图片的「⋯」里点「提取文字」，用本机 OCR 识别并复制。手写字和公式请对照原图核实。',
      '在 Windows 上把窗口拉宽，从笔记打开附件就能边看边写。点「单独阅读」可专心看课件。'
    ]},
    {name:'AI 总结', title:'围绕整篇笔记追问', icon:'spark', tab:'settings', action:'去设置 AI 模型', tips:[
      '在「设置」选择服务商，填写 API Key 和模型 ID，点「保存并使用」。识别图表时优先选择支持图片的模型。',
      '笔记上方的「AI 总结」会带上正文、图片和附件。只读讲义就点文件卡片的「AI 总结」，多篇一起读则去「资料 → 多笔记总结」。',
      '试着问「这道题容易错在哪一步？」再追问「换一道类似的题考我」。发送给所选服务商可能产生 API 费用。'
    ]},
    {name:'AI 记忆', title:'让 AI 了解你的学习习惯', icon:'memory', tab:'memory', action:'打开 AI 记忆', tips:[
      '在侧栏点「AI 记忆」，写下偏好，例如「先举例，再解释公式」。阶段目标可以填截止日期。',
      '开启并保存后，同一台设备上的问答和总结会共用记忆，切换模型也会沿用。单次不想发送时可取消勾选。',
      '可以把有用的总结存到记忆里。在 AI 问答中选中一段回答，点「选段加到笔记」就能留作复习。'
    ]},
    {name:'画布', title:'把思路画在笔记下方', icon:'grid', tab:'notes', action:'去选一篇笔记', tips:[
      '点笔记底部的四格图标创建画布。正文图片会出现在画布上，从画布添加的图片只留在画布里。',
      '拖动卡片调整位置，从卡片边缘的圆点拖出连线。想从 AI 回答开始，可点「画布草稿」，预览后再添加。',
      '只想暂时隐藏时点「收起」。要重新整理，点画布上方「清空」，或在全屏的「⋯」中选「清空画布」。'
    ]},
    {name:'关系图', title:'找到笔记之间的联系', icon:'graph', tab:'boards', action:'打开关系图', tips:[
      '给几篇笔记加上同一个标签，例如「#高数」，关系图就会自动把它们连到同一个标签节点。',
      '点「建立关联」连接两篇笔记，也能给标签设置主副关系。筛选主标签时会一起显示副标签的内容。',
      '拖动空白处平移，双指或滚轮缩放。点中笔记节点可打开原文，也能点「查看局部」专注一条线索。'
    ]},
    {name:'待办', title:'把计划拆成可计数的目标', icon:'todo', tab:'todos', action:'打开待办', tips:[
      '点「新建待办」，在「目标与奖励」填入目标，比如本周做 20 道题，完成后奖励自己一场电影。',
      '日期和提醒都可留空。达成目标后，到「全部」里的「已完成」兑现奖励。',
      '安卓长按桌面空白处，添加「RUIBU 待办」小组件。前三项中的数值目标可以逐次加减，勾选则整项完成。'
    ]},
    {name:'日记', title:'记录每天的变化', icon:'calendar', tab:'diary', action:'打开日记', tips:[
      '点「写日记」记录今天的进展。一天能记多条，适合分开写课堂收获和睡前感想。',
      '横滑日期栏，选昨天、前天或大前天，再点「补写」就能补上遗漏的记录。',
      '每周到「待办 → 周复盘」查看进度，写下自评。点「保存到日记」，以后就能按日期回看。'
    ]},
    {name:'收支', title:'核对每一笔收支', icon:'wallet', tab:'ledger', action:'打开收支', tips:[
      '点「记一笔」手动记录。也可以导入微信或支付宝账单，选择已解压的 CSV 或 XLSX 文件。',
      '安卓可选开「支付通知辅助记账」，再授予通知使用权。仅处理开启后有明确金额和支付结果的微信、支付宝通知。',
      '点「核对」修改并保存，或忽略候选。关闭功能会清除候选，撤销通知使用权需前往系统设置。'
    ]},
    {name:'设置', title:'换个背景，备份好资料', icon:'settings', tab:'settings', action:'打开设置', tips:[
      '在「外观与背景」选择主题色、字号和照片，调整浓度与模糊，再选要应用的页面，点「保存」。',
      '换机前在「设置」里导出 JSON 备份，包含笔记、附件和待办。请单独导出收支和 AI 记忆。',
      '外观设置和 API Key 仅保存在本机。重装前请妥善保管密钥，避免把含个人资料的备份发给他人。'
    ]}
  ];
  let dialog, navigate, version, installation, current = 0;

  function build() {
    dialog = document.createElement('dialog');
    dialog.id = 'guide-dialog';
    dialog.setAttribute('aria-labelledby','guide-title');
    dialog.innerHTML = '<header><strong tabindex="-1" autofocus>RUIBU 使用指南</strong><button id="guide-skip">跳过</button></header>' +
      '<section class="guide-content"><nav aria-label="指南目录" id="guide-topics"></nav>' +
      '<div id="guide-article" aria-live="polite"><h2><span><svg class="ico" aria-hidden="true"><use/></svg></span>' +
      '<span id="guide-title"></span></h2><ol></ol></div>' +
      '<button id="guide-goto"><span></span><svg class="ico" aria-hidden="true"><use href="#i-back"/></svg></button></section>' +
      '<footer><button class="learn-secondary" id="guide-prev">上一步</button>' +
      '<span id="guide-step"></span><button class="learn-primary" id="guide-next">下一步</button></footer>';
    document.body.append(dialog);
    const find = s => dialog.querySelector(s);
    steps.forEach((step, i) => {
      const topic = document.createElement('button');
      topic.textContent = step.name;
      topic.onclick = () => { current = i; render(); };
      find('#guide-topics').append(topic);
    });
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
    dialog.querySelectorAll('#guide-topics button').forEach((item, i) => {
      if (i === current) item.setAttribute('aria-current','step');
      else item.removeAttribute('aria-current');
    });
    dialog.querySelector('h2 use').setAttribute('href','#i-'+step.icon);
    dialog.querySelector('#guide-title').textContent = step.title;
    dialog.querySelector('ol').replaceChildren(...step.tips.map(text => {
      const line = document.createElement('li');
      line.textContent = text;
      return line;
    }));
    dialog.querySelector('#guide-goto span').textContent = step.action;
    dialog.querySelector('#guide-step').textContent = (current+1)+' / '+steps.length;
    dialog.querySelector('#guide-prev').disabled = current === 0;
    dialog.querySelector('#guide-next').textContent = current === steps.length-1 ? '开始使用' : '下一步';
    dialog.querySelector('.guide-content').scrollTop = 0;
  }

  function open(first = false) {
    if (!dialog) build();
    if (dialog.open) return;
    current = 0;
    dialog.querySelector('#guide-skip').textContent = first ? '跳过' : '关闭';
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
    open(true);
  }

  function bind(switchTab, buildVersion) {
    navigate = switchTab;
    version = buildVersion;
    for (const id of ['settings-guide','side-guide']) document.getElementById(id).onclick = () => open();
  }

  return {bind, firstVisit, close, isOpen: () => !!(dialog && dialog.open)};
})();
