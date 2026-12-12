/* Local-only, stored separately from notes. Money is always counted in cents. */
var Ledger = (function () {
  'use strict';
  const key = 'ledger:v1', $ = s => document.querySelector(s);
  const month = $('#bill-month'), file = $('#bill-file'), report = $('.bill-analysis');
  const categories = ['餐饮','购物','交通','生活','学习','娱乐','医疗','转账','工资','其他'];
  const date = () => {
    const now = new Date();
    return new Date(now - now.getTimezoneOffset()*60000).toISOString().slice(0,10);
  };
  const yuan = cents => (cents/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
  let rows = null, generation = 0, busy = false;
  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }
  function normalize(row) {
    const {id, date, kind, cents, source} = row;
    if (!/^[\w:-]{1,160}$/.test(id) || typeof id !== 'string' ||
        typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0,10) !== date ||
        !['in','out'].includes(kind) || !Number.isSafeInteger(cents) || cents < 1 || cents > 99999999999 ||
        !['手记','支付宝','微信','账单'].includes(source)) throw Error('请检查日期和金额，金额最多保留两位小数');
    const raw = String(row.category || '');
    const category = categories.find(c=>raw.includes(c)) ||
      (/美食|外卖|饭/.test(raw) ? '餐饮' : /出行|打车/.test(raw) ? '交通' :
       /教育|书/.test(raw) ? '学习' : /日用|服饰|消费/.test(raw) ? '购物' : '其他');
    return {id,date,kind,cents,source,category};
  }
  function summarize(items) {
    let income = 0, cost = 0;
    const spending = {};
    for (const item of items) {
      if (item.kind === 'in') income += item.cents;
      else {
        cost += item.cents;
        spending[item.category] = (spending[item.category] || 0) + item.cents;
      }
    }
    return {income,cost,groups:Object.entries(spending).sort((a,b)=>b[1]-a[1])};
  }
  const selected = () => rows.filter(r=>r.date.slice(0,7) === month.value);
  function render() {
    generation++;
    report.hidden = true;
    report.replaceChildren();
    const items = selected(), {income, cost, groups} = summarize(items);
    const totals = $('.bill-totals'), chart = $('.bill-chart'), list = $('.bill-list');
    totals.replaceChildren();
    for (const [title,value] of [['月结余',income-cost],['收入',income],['支出',cost]]) {
      const block = node('div',title);
      block.append(node('b', '¥' + yuan(value)));
      totals.append(block);
    }
    $('#bill-analyze').disabled = !items.length;
    $('#bill-export').disabled = !rows.length;
    chart.hidden = !groups.length;
    chart.replaceChildren(node('h3','支出去向'));
    for (const [name,value] of groups) {
      const bar = node('div',null,'bill-bar'), progress = document.createElement('progress');
      progress.max = cost;
      progress.value = value;
      bar.append(node('span', name), progress, node('span',yuan(value)));
      chart.append(bar);
    }
    list.replaceChildren(node('h3',items.length ? '收支明细 · ' + items.length + ' 笔' : '本月暂无记录'));
    if (!items.length) list.append(node('p','点「记一笔」开始，或导入已解压的账单。','bill-hint'));
    let count = 0;
    const more = node('button','显示更多','learn-secondary');
    function next() {
      more.remove();
      for (const row of items.slice(count,count+60)) {
        const line = node('button', null, 'bill-row');
        line.append(node('span', row.date.slice(5)),node('strong',row.category),node('small',row.source),
          node('b',(row.kind==='in'?'+':'−')+yuan(row.cents),row.kind));
        line.onclick = () => edit(row);
        list.append(line);
      }
      count += 60;
      if (count < items.length) list.append(more);
    }
    more.onclick = next;
    next();
  }
  async function commit(data, focus) {
    if (busy || !rows) return;
    if (data.length > 50000) return UI.toast('本机账本最多保存 5 万条记录');
    busy = true;
    const previous = rows;
    try {
      data.sort((a,b)=>b.date.localeCompare(a.date));
      await DB.set('kv', key, data);
      if (previous !== rows) return;
      rows = data;
      if (focus) month.value = focus.slice(0,7);
      render();
      UI.toast('收支已保存');
    } catch (_) { UI.toast('本机保存失败，请检查剩余空间'); }
    finally { busy = false; }
  }
  const cancel = {label:'取消',value:false};
  async function edit(current) {
    if (!rows || busy) return;
    const form = node('div',null,'bill-form');
    form.innerHTML = '<label>类型<select><option value="out">支出</option><option value="in">收入</option></select></label>' +
      '<label>金额（元）<input inputmode="decimal" type="text" maxlength="12" placeholder="0.00"></label>' +
      '<label>日期<input type="date"></label><label>分类<select></select></label>';
    const [kind, amount, day, category] = form.querySelectorAll('select,input');
    categories.forEach(c=>category.add(new Option(c,c)));
    day.value = current ? current.date : (date().startsWith(month.value) ? date() : month.value+'-01');
    if (current) {
      kind.value = current.kind;
      amount.value = (current.cents/100).toFixed(2);
      category.value = current.category;
    }
    const actions = [cancel,{label:'保存',cls:'primary',onClick:()=>{
      if (!/^\d{1,9}(\.\d{1,2})?$/.test(amount.value.trim()) || !Number(amount.value) || !day.value || day.value.length !== 10) {
        UI.toast('请填有效日期和正金额，最多两位小数');return false;
      }
      return true;
    }}];
    if (current) actions.unshift({label:'删除',cls:'danger',value:'delete'});
    const result = await UI.modal({title:current?'编辑收支':'记一笔', bodyNode:form,actions});
    if (!result) return;
    if (result==='delete') {
      if (await UI.confirm('删除这条记录？','删除后会重新计算当月收支。','删除'))
        await commit(rows.filter(r=>r.id!==current.id));
      return;
    }
    const base = current || {source:'手记',id:'m-'+Date.now()};
    const next = normalize({...base,kind:kind.value,date:day.value,category:category.value,cents:Math.round(Number(amount.value)*100)});
    await commit([next,...rows.filter(r=>r.id!==next.id)], next.date);
  }
  async function readFile() {
    const input = file.files[0];
    file.value = '';
    if (!input || !rows || busy) return;
    const previous = rows;
    $('#bill-import').disabled = true;
    try {
      let parsed;
      if (/\.json$/i.test(input.name)) {
        if (input.size>16*1024*1024) throw Error('备份文件过大');
        const backup = JSON.parse(await input.text());
        if (backup.type !== key || !Array.isArray(backup.rows)) throw Error('请选择 RUIBU 收支备份');
        parsed = {rows:backup.rows, skipped:0};
      } else parsed = await BillImport.parse(input);
      if (previous !== rows || $('#view-ledger').classList.contains('hidden')) return;
      const ids = new Set(rows.map(row=>row.id));
      const fresh = parsed.rows.map(normalize).filter(r=>{
        if (ids.has(r.id)) return false;
        ids.add(r.id);
        return true;
      }).sort((a,b)=>b.date.localeCompare(a.date));
      const skipped = '重复 ' + (parsed.rows.length-fresh.length) + ' 笔，另跳过 ' + parsed.skipped + ' 行。';
      if (!fresh.length) return UI.toast('没有新增记录。'+skipped,3600);
      const {income,cost} = summarize(fresh);
      const info = node('div',fresh[fresh.length-1].date+' 至 '+fresh[0].date);
      info.append(node('p','收入 ¥'+yuan(income)+' · 支出 ¥'+yuan(cost)),
        node('p',skipped+' 导入前请核对合计。仅保留日期、类别、收支金额、来源和去重标识。'));
      if (await UI.modal({title:'导入 '+fresh.length+' 笔收支？',bodyNode:info,actions:[cancel,{label:'导入',value:true,cls:'primary'}]}))
        await commit([...fresh,...rows],fresh[0].date);
    } catch (err) { UI.toast(err instanceof SyntaxError ? '无法读取备份' : err.message,3600); }
    finally { $('#bill-import').disabled = false; }
  }
  async function analyze() {
    if (!AI.hasKey()) return UI.toast('请先在设置中配置 AI 模型');
    const settings = AI.config(), id = generation;
    const items = selected(), {income,cost,groups} = summarize(items);
    const text = month.value + '，' + items.length + ' 笔，收入 '+yuan(income)+' 元，支出 '+yuan(cost)+' 元。\n' +
      groups.map(([c,v])=>c+' '+yuan(v)+' 元').join('，');
    const body = node('div','将发送下方汇总给 '+AI.label(settings.provider,settings.model)+'，可能计费。');
    body.append(node('p',text,'learn-banner'),node('small','不发送单笔明细、对话或个人记忆。'));
    if (!await UI.modal({title:'确认月度汇总',bodyNode:body,actions:[cancel,{label:'发送汇总',value:true,cls:'primary'}]})) return;
    $('#bill-analyze').disabled = true;
    report.hidden = false;
    report.textContent = '正在分析…';
    try {
      const reply = await AI.chat([{role:'user',content:'仅根据这份人民币月度汇总，用简短中文描述支出结构并列出两条值得回顾的消费习惯。不要推测未知信息或作投资建议。\n'+text}],settings);
      if (id !== generation) return;
      report.textContent = reply.ok ? ModelSettings.resultLabel(settings,reply)+'\n\n'+reply.text : reply.error;
    } catch (_) {
      if (id === generation) report.textContent = '暂时无法获取分析，请稍后重试。';
    } finally { if (id===generation) $('#bill-analyze').disabled = false; }
  }
  $('#bill-add').onclick = () => edit();
  $('#bill-import').onclick = () => file.click();
  $('#bill-analyze').onclick = analyze;
  $('#bill-export').onclick = () => Store.download('ruibu-ledger-'+date()+'.json',JSON.stringify({type:key,rows}));
  file.onchange = readFile;
  month.onchange = () => { if (!month.value) month.value=date().slice(0,7); if(rows)render(); };
  function reset() {
    rows = null;
    generation++;
    month.value = '';
    for (const el of document.querySelectorAll('.bill-list,.bill-totals,.bill-chart,.bill-analysis')) el.replaceChildren();
  }
  async function open() {
    if (!month.value) month.value = date().slice(0,7);
    try {
      if (!rows) rows = await DB.get('kv',key) || [];
      render();
    } catch (_) { UI.toast('本机账本读取失败'); }
  }
  return {open,reset};
})();
