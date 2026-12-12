/* One saved credential per service. The catalog and favorites never contain API keys. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var provider = $('ai-provider'), key = $('ai-key'), model = $('ai-model'), list = $('ai-list');
  var thinking = $('ai-thinking'), current = $('ai-use-provider');
  var catalog = null, revision = 0, loading = new Set(), refreshTried = new Set();
  var memoryKey = 'ruibu.memory.v1';
  function read(name, fallback) {
    try { return JSON.parse(localStorage.getItem(name)) || fallback; } catch (_) { return fallback; }
  }
  function put(name, value) {
    try { localStorage.setItem(name, JSON.stringify(value)); return true; }
    catch (_) { UI.toast('本机空间不足，未保存'); return false; }
  }
  function cache(id) { return read('ruibu.catalog.' + id, null); }
  function favorites(id) { return read('ruibu.stars.' + id, []); }
  function draft() {
    return {provider:provider.value, key:key.value.trim(), model:model.value.trim(),
      thinking:provider.value === 'deepseek' && thinking.checked};
  }
  function nameOf(row) {
    return row.name && row.name !== row.id ? row.name + ' · ' + row.id : row.id;
  }
  function rows(id, selected, data) {
    var items = new Map(), pins = favorites(id);
    var all = data ? data.models : [];
    all.forEach(function (row) { items.set(row.id, row); });
    [selected].concat(pins, AI.providers[id].model || []).forEach(function (m) {
      if (m && !items.has(m)) items.set(m,{id:m, custom:true});
    });
    return Array.from(items.values()).sort(function(a,b) {
      return Number(pins.includes(b.id)) - Number(pins.includes(a.id));
    }).map(function (row) {
      var cap = [];
      if (row.vision === true) cap.push('识图');
      if (row.thinking === true) cap.push('思考');
      if (row.custom) cap.push(data ? '列表外' : '未核验');
      return {id:row.id,label:(pins.includes(row.id) ? '★ ' : '') + nameOf(row) + (cap.length?'  ·  '+cap.join(' / '):'')};
    });
  }
  function showSaved() {
    var c = AI.config();
    $('ai-saved').textContent = c.key ? '正在使用　' + AI.label(c.provider, c.model) + (c.thinking?' · 深度思考':'') : '尚未连接模型，请先配置自己的 API Key';
  }
  function touch() {
    revision++;
    $('ai-test-status').textContent = '';
    $('btn-ai-test').disabled = false;
    $('ai-pin').textContent = favorites(provider.value).includes(model.value.trim()) ? '★ 已收藏' : '☆ 收藏';
  }
  function renderList(error) {
    var id = provider.value, m = model.value.trim();
    list.replaceChildren(new Option('手动输入 ID…',''));
    rows(id,m,catalog).forEach(function(r) { list.add(new Option(r.label,r.id)); });
    list.value = m;
    $('ai-refresh').disabled = loading.has(id);
    var found = catalog && catalog.models.some(function (r) { return r.id === m; });
    $('ai-catalog-hint').textContent = error || (loading.has(id) ? '正在向服务商获取列表…' : catalog ?
      catalog.models.length + ' 个候选模型 · ' + new Date(catalog.at).toLocaleString('zh-CN') +
      (m && !found ? ' · 当前 ID 不在列表中，请核对权限或手动测试。' : ' · 请测试后使用。') :
      '填写密钥后点「刷新模型」，也可以手动输入。预设 ID 仅供参考。');
    touch();
  }
  function load() {
    var c = AI.config(provider.value);
    key.value = c.key; model.value = c.model; thinking.checked = !!c.thinking;
    $('ai-thinking-row').classList.toggle('hidden', provider.value !== 'deepseek');
    catalog = cache(c.provider);
    renderList();
    showSaved();
  }
  async function refresh(c, manual) {
    if (!c.key) { if (manual) UI.toast('请先填入 API Key'); return; }
    var id = c.provider;
    if (loading.has(id)) return;
    loading.add(id);
    if (provider.value === id && key.value.trim() === c.key) renderList();
    var result;
    try { result = await AI.listModels(c); }
    catch (_) { result = {ok:false,error:'获取列表失败，请稍后重试'}; }
    loading.delete(id);
    var same = provider.value === id && key.value.trim() === c.key;
    if (result.ok && result.models.length) {
      var data = {models:result.models,at:Date.now()};
      if (AI.config(id).key === c.key) put('ruibu.catalog.' + id, data);
      if (same) { catalog = data; renderList(); }
      else if (provider.value === id) renderList();
      renderCurrent();
    } else if (same) {
      renderList((result.error || '列表为空') + '。已保留当前选择，可手动输入模型 ID。');
    } else if (provider.value === id) renderList();
  }
  function autoRefresh(c) {
    if (!c.key || refreshTried.has(c.provider)) return;
    var data = cache(c.provider);
    if (!data || Date.now() - data.at > 86400000) {
      refreshTried.add(c.provider);
      refresh(c,false);
    }
  }
  function memory() { return read(memoryKey,{text:'',on:false}); }
  function renderCurrent() {
    var c = AI.config(), count = 0;
    current.replaceChildren();
    Object.keys(AI.providers).forEach(function (id) {
      var cfg = AI.config(id);
      if (!cfg.key) return;
      var group = document.createElement('optgroup');
      group.label = AI.providers[id].name;
      rows(id,cfg.model,cache(id)).forEach(function (r) {
        var opt = new Option(AI.providers[id].name + ' · ' + r.label,JSON.stringify([id,r.id]));
        opt.selected = c.provider === id && c.model === r.id;
        group.appendChild(opt); count++;
      });
      current.appendChild(group);
    });
    if (!count) current.add(new Option('请先配置 API Key',''));
    var mem = memory();
    var detail = c.key ? '请求 ID · ' + c.model + (c.thinking?' · 深度思考':'') : '在模型设置中选择服务商';
    $('ai-current-id').textContent = detail + (mem.on && mem.text ? ' · 已启用个人记忆' : '');
    if (App.tab === 'ai') autoRefresh(c);
  }
  function fill() {
    provider.value = AI.active();
    load();
    var mem = memory();
    $('memory-text').value = mem.text; $('memory-on').checked = mem.on;
    autoRefresh(AI.config());
  }
  function bind(openSettings) {
    Object.keys(AI.providers).forEach(function(id) { provider.add(new Option(AI.providers[id].name,id)); });
    $('ai-open-settings').onclick = openSettings;
    current.onchange = function() {
      if (!this.value) return;
      var chosen = JSON.parse(this.value), c = AI.config(chosen[0]);
      if (AI.save(chosen[0],c.key,chosen[1],c.thinking)) AI.select(chosen[0]);
      renderCurrent();
    };
    provider.onchange = function() { load(); autoRefresh(AI.config(provider.value)); };
    key.oninput = function() { catalog = draft().key === AI.config(provider.value).key ? cache(provider.value) : null; renderList(); };
    model.oninput = function() {
      list.value = Array.from(list.options).some(function(o){ return o.value === model.value.trim(); }) ? model.value.trim() : '';
      touch();
    };
    model.onchange = function(){ renderList(); };
    list.onchange = function() { model.value = list.value; if (!list.value) model.focus(); renderList(); };
    thinking.onchange = touch;
    $('ai-refresh').onclick = function() { refresh(draft(),true); };
    $('ai-pin').onclick = function() {
      var c = draft(), ids = favorites(c.provider);
      if (!c.model) return UI.toast('先选择一个模型');
      if (ids.includes(c.model)) ids.splice(ids.indexOf(c.model),1); else ids.unshift(c.model);
      put('ruibu.stars.' + c.provider,ids); renderList();
    };
    $('btn-ai-test').onclick = async function() {
      var c = draft(), token = revision;
      if (!c.key || !c.model) return UI.toast('请填写密钥和模型 ID');
      this.disabled = true;
      $('ai-test-status').textContent = '正在测试 ' + c.model + '…';
      var r = await AI.chat([{role:'user',content:'仅回复“正常”'}], c);
      if (revision !== token) return;
      this.disabled = false;
      $('ai-test-status').textContent = r.ok ? '连接正常 · ' + resultLabel(c,r) + '。尚未保存更改。' :
        '测试失败 · ' + r.error + '。原配置未变。';
    };
    $('btn-ai-save').onclick = function() {
      var c = draft(), old = AI.config(c.provider);
      if (!c.model && c.key) return UI.toast('请选择或填写模型 ID');
      if (!AI.save(c.provider,c.key,c.model,c.thinking)) return UI.toast('保存失败，请检查本机存储');
      if (old.key !== c.key) {
        localStorage.removeItem('ruibu.catalog.' + c.provider);
        refreshTried.delete(c.provider);
      }
      if (catalog && c.key) put('ruibu.catalog.' + c.provider,catalog);
      if (c.key) AI.select(c.provider);
      else if (c.provider === AI.active()) {
        var available = Object.keys(AI.providers).find(function(id) { return !!AI.config(id).key; });
        if (available) AI.select(available);
      }
      load(); renderCurrent(); autoRefresh(c);
      UI.toast(c.key ? '已使用 ' + c.model : '已清除该服务商的密钥');
    };
    $('memory-save').onclick = function() {
      var text = $('memory-text').value.trim();
      if (put(memoryKey,{text:text,on:!!text && $('memory-on').checked})) {
        if (!text) $('memory-on').checked = false;
        UI.toast(text ? '个人记忆已保存' : '已清空个人记忆');
        renderCurrent();
      }
    };
    $('memory-export').onclick = function() {
      var memo = memory().text;
      if (!memo) return UI.toast('还没有保存记忆');
      Store.download('MEMORY.md',memo,'text/markdown;charset=utf-8');
    };
    window.__aiFillSettings = fill;
  }
  function resultLabel(c,r) {
    var out = AI.label(c.provider, r.returnedModel || c.model);
    if (!r.returnedModel) out += '（请求 ID，未返回版本）';
    else if (r.returnedModel !== c.model) out += ' · 请求 ' + c.model;
    var u = r.usage || {};
    var total = u.total_tokens || ((u.input_tokens || 0)+(u.output_tokens || 0));
    return out + (total ? ' · '+total+' tokens' : '');
  }
  window.ModelSettings = {bind:bind, render:renderCurrent, resultLabel:resultLabel, memory:memory};
})();
