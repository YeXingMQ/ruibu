/* Local-only, stored separately from notes. Money is always counted in cents. */
var Ledger = (function () {
  'use strict';
  const key = 'ledger:v1', $ = s => document.querySelector(s);
  const month = $('#bill-month'), file = $('#bill-file');
  const payments = window.RuibuPayments;
  const inbox = node('section', null, 'bill-notices');
  if (payments) {
    $('.bill-tools').after(inbox);
    window.addEventListener('ruibu-payments-changed', () => {
      if (rows && !$('#view-ledger').classList.contains('hidden')) renderPayments();
    });
  }
  const categories = ['餐饮','购物','交通','生活','学习','娱乐','医疗','转账','工资','其他'];
  const date = () => {
    const now = new Date();
    return new Date(now - now.getTimezoneOffset()*60000).toISOString().slice(0,10);
  };
  const yuan = cents => (cents/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
  let rows = null, imported = [], busy = false;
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
  const matchKey = r => [r.date,r.source,r.kind,r.cents].join(':');
  function noticeButton(title, action) {
    const button = node('button', title, 'bill-notice-btn');
    button.type = 'button';
    button.onclick = action;
    return button;
  }
  async function disablePayments() {
    if (busy || !await UI.confirm('关闭支付通知辅助记账？',
      '停止识别并清空所有待核对通知。已保存的账目不受影响。也可在系统设置里撤销通知使用权。','关闭并清空')) return;
    if (!payments.disable()) UI.toast('清空失败，请重试');
    renderPayments();
  }
  function dismissNotice(id) {
    if (!payments.dismiss(id)) UI.toast('通知清理失败，请重试');
    renderPayments();
  }
  function renderPayments() {
    if (!payments) return;
    const header = node('div', null, 'bill-notice-head');
    header.append(node('strong','支付通知辅助记账'));
    inbox.replaceChildren(header);
    try {
      const state = JSON.parse(payments.snapshot());
      if (typeof state.enabled !== 'boolean') throw Error();
      if (!state.enabled) {
        header.append(noticeButton('开启', () => payments.request()));
        inbox.append(node('p','仅在本机识别微信和支付宝的新收付款通知，核对后再入账。','bill-hint'));
        if (state.granted) inbox.append(noticeButton('前往系统撤销通知使用权', () => payments.settings()));
        return;
      }
      header.append(noticeButton('关闭', disablePayments));
      if (!state.granted) {
        inbox.append(node('p','尚无通知使用权，无法接收新记录。请在系统设置中允许 RUIBU 读取通知。','bill-hint'),
          noticeButton('去系统设置', () => payments.settings()));
      }
      const seen = new Set(rows.map(r=>r.id)), existing = new Set(rows.map(matchKey));
      const pending = state.pending.map(normalize).filter(candidate => {
        if (!seen.has(candidate.id)) return true;
        // A previous save may have committed just before the app was closed.
        payments.dismiss(candidate.id);
        return false;
      });
      const count = pending.length;
      if (count || state.granted) inbox.append(node('p', count ?
        '待核对 ' + count + ' 笔 · ' + (count>=100 ? '暂存已满，请处理后再接收。' : '请与实际账单核对，避免重复。') :
        '等待明确的收付款通知。隐藏金额、退款等无法识别，历史账单请用「导入账单」。','bill-hint'));
      for (const candidate of pending.reverse()) {
        const item = node('div',null,'bill-candidate');
        const info = node('div');
        info.append(node('small',candidate.date+' · '+candidate.source),
          node('strong',(candidate.kind==='in'?'收入 ':'支出 ')+'¥'+yuan(candidate.cents)));
        if (existing.has(matchKey(candidate))) info.append(node('small','同日同金额，可能已记账','bill-duplicate'));
        item.append(info,
          noticeButton('忽略', () => { if (!busy) dismissNotice(candidate.id); }),
          noticeButton('核对', () => edit(candidate,true)));
        inbox.append(item);
      }
    } catch (_) {
      inbox.replaceChildren(header, node('p','无法读取候选记录。可在系统设置中撤销通知使用权。','bill-hint'),
        noticeButton('系统设置', () => payments.settings()), noticeButton('关闭并清空', disablePayments));
    }
  }
  function render() {
    renderPayments();
    const items = selected(), {income, cost, groups} = summarize(items);
    const totals = $('.bill-totals'), chart = $('.bill-chart'), list = $('.bill-list');
    totals.replaceChildren();
    for (const [title,value] of [['月结余',income-cost],['收入',income],['支出',cost]]) {
      const block = node('div',title);
      block.append(node('b', '¥' + yuan(value)));
      totals.append(block);
    }
    $('#bill-export').disabled = !rows.length;
    $('#bill-undo').hidden = !imported.length;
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
  async function commit(data, focus, batch = imported) {
    if (busy || !rows) return;
    if (data.length > 50000) return UI.toast('本机账本最多保存 5 万条记录');
    busy = true;
    const previous = rows;
    try {
      data.sort((a,b)=>b.date.localeCompare(a.date));
      await DB.set('kv', key, {rows:data, imported:batch});
      if (previous !== rows) return;
      rows = data;
      imported = batch;
      if (focus) month.value = focus.slice(0,7);
      render();
      UI.toast('收支已保存');
    } catch (_) { UI.toast('本机保存失败，请检查剩余空间'); }
    finally { busy = false; }
  }
  const cancel = {label:'取消',value:false};
  async function edit(current, review = false) {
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
    if (review) {
      form.prepend(node('p','这笔收支来自支付通知，请核实金额和日期并选择分类。','bill-hint'));
      actions[1].label = '确认入账';
    } else if (current) actions.unshift({label:'删除',cls:'danger',value:'delete'});
    const result = await UI.modal({title:review?'核对'+current.source+'收支':current?'编辑收支':'记一笔', bodyNode:form,actions});
    if (!result || !rows || busy) return;
    if (result==='delete') {
      if (await UI.confirm('删除这条记录？','删除后会重新计算当月收支。','删除'))
        await commit(rows.filter(r=>r.id!==current.id));
      return;
    }
    const base = current || {source:'手记',id:'m-'+Date.now()};
    const next = normalize({...base,kind:kind.value,date:day.value,category:category.value,cents:Math.round(Number(amount.value)*100)});
    if (review && rows.some(r=>matchKey(r)===matchKey(next)) &&
        !await UI.confirm('可能已记过这笔收支','账本中同一天已有同来源、同方向、同金额的记录。确认是另一笔交易吗？','仍然记入')) return;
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
      const notified = new Set(rows.filter(r=>r.id.startsWith('notice-')).map(matchKey));
      const possible = fresh.filter(r=>notified.has(matchKey(r))).length;
      if (possible) info.append(node('p','有 '+possible+' 笔与已记支付通知的日期、来源和金额相同，导入可能重复。','bill-duplicate'));
      if (await UI.modal({title:'导入 '+fresh.length+' 笔收支？',bodyNode:info,actions:[cancel,{label:'导入',value:true,cls:'primary'}]}))
        await commit([...fresh,...rows],fresh[0].date,fresh);
    } catch (err) { UI.toast(err instanceof SyntaxError ? '无法读取备份' : err.message,3600); }
    finally { $('#bill-import').disabled = false; }
  }
  $('#bill-add').onclick = () => edit();
  $('#bill-import').onclick = () => file.click();
  $('#bill-undo').onclick = async () => {
    if (!rows || !imported.length || busy) return;
    if (!await UI.confirm('撤销上次导入？','会移除该批次中尚未编辑的记录。','撤销导入')) return;
    const originals = new Map(imported.map(row => [row.id, row]));
    await commit(rows.filter(row => {
      const original = originals.get(row.id);
      return !original || original.date !== row.date || original.cents !== row.cents ||
        original.kind !== row.kind || original.category !== row.category;
    }),null,[]);
  };
  $('#bill-export').onclick = () => Store.download('ruibu-ledger-'+date()+'.json',JSON.stringify({type:key,rows}));
  file.onchange = readFile;
  month.onchange = () => { if (!month.value) month.value=date().slice(0,7); if(rows)render(); };
  function reset() {
    if (payments) {
      if (!payments.disable()) UI.toast('请在系统设置中关闭通知使用权');
      inbox.replaceChildren();
    }
    rows = null;
    imported = [];
    month.value = '';
    for (const el of document.querySelectorAll('.bill-list,.bill-totals,.bill-chart')) el.replaceChildren();
  }
  async function open() {
    if (!month.value) month.value = date().slice(0,7);
    try {
      if (!rows) {
        const saved = await DB.get('kv',key);
        rows = Array.isArray(saved) ? saved : (saved && saved.rows) || [];
        imported = (saved && saved.imported) || [];
      }
      render();
    } catch (_) { UI.toast('本机账本读取失败'); }
  }
  return {open,reset};
})();
