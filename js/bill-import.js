/* 只在本机读取个人对账单，返回金额、日期、分类和去重摘要。 */
(function () {
  'use strict';
  const bad = () => Error('未识别个人账单，请选择微信或支付宝导出的 CSV 或 XLSX 文件');
  const clean = s => String(s ?? '').trim();
  const limit = 10000;

  function csv(bytes) {
    let s;
    try { s = new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
    catch (_) { s = new TextDecoder('gb18030').decode(bytes); }
    const rows = [];
    let row = [], quoted = false, value = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '"') {
        if (quoted && s[i+1] === '"') { value += '"'; i++; }
        else quoted = !quoted;
      } else if (!quoted && (c === ',' || c === '\r' || c === '\n')) {
        row.push(value.trim()); value = '';
        if (row.length > 128) throw bad();
        if (c !== ',') {
          rows.push(row); row = [];
          if (c === '\r' && s[i+1] === '\n') i++;
          if (rows.length > limit) throw Error('一次最多导入一万行，请缩短账单时间范围');
        }
      } else value += c;
    }
    if (quoted) throw bad();
    if (value || row.length) rows.push([...row,value.trim()]);
    return rows;
  }

  function xml(bytes) {
    const text = new TextDecoder().decode(bytes);
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw bad();
    const root = new DOMParser().parseFromString(text,'application/xml');
    if (root.querySelector('parsererror')) throw bad();
    return root;
  }

  async function spreadsheet(bytes) {
    const { unzipSync } = await import('../vendor/fflate/fflate.js');
    let total = 0, files;
    try {
      files = unzipSync(bytes,{ filter(e) {
        if (!/^xl\/(?:sharedStrings|worksheets\/sheet1)\.xml$/.test(e.name)) return false;
        total += Math.max(e.originalSize,e.size);
        if (total > 12 * 1024 * 1024 || !e.originalSize) throw bad();
        return true;
      }});
    } catch (_) { throw Error('无法读取 XLSX，请确认已解密，并尝试导出较短的时间范围'); }
    if (!files['xl/worksheets/sheet1.xml']) throw bad();
    const values = files['xl/sharedStrings.xml'];
    const strings = values ? Array.from(xml(values).querySelectorAll('si'), n => n.textContent) : [];
    const data = xml(files['xl/worksheets/sheet1.xml']).querySelectorAll('sheetData row');
    if (data.length > limit) throw Error('一次最多导入一万行，请缩短账单时间范围');
    return Array.from(data, r => {
      const row = [];
      for (const c of r.querySelectorAll('c')) {
        const ref = (c.getAttribute('r') || '').match(/^[A-Z]+/);
        const index = ref ? Array.from(ref[0]).reduce((n,ch) => n*26 + ch.charCodeAt(0)-64,0)-1 : row.length;
        if (index >= 128 || c.querySelector('f')) throw bad();
        const type = c.getAttribute('t');
        const v = c.querySelector(type === 'inlineStr' ? 'is' : 'v')?.textContent;
        row[index] = clean(type === 's' && v != null ? strings[v] : v);
      }
      return row;
    });
  }

  function parseDate(raw) {
    if (/^\d{5}(?:\.\d+)?$/.test(raw)) {
      return new Date((Math.floor(Number(raw))-25569)*86400000).toISOString().slice(0,10);
    }
    const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[ T])/.exec(raw);
    if (!m) return '';
    const date = [m[1],m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-');
    return new Date(Date.UTC(+m[1],+m[2]-1,+m[3])).toISOString().slice(0,10) === date ? date : '';
  }

  async function digest(fields) {
    const bytes = new TextEncoder().encode(JSON.stringify(fields));
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    return Array.from(hash,x => x.toString(16).padStart(2,'0')).join('');
  }

  async function parse(file) {
    if (!file.size || !/\.(csv|xlsx)$/i.test(file.name)) throw bad();
    if (file.size > 8*1024*1024) throw Error('账单过大，请导入不超过 8 MB 的文件');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const data = /\.csv$/i.test(file.name) ? csv(bytes) : await spreadsheet(bytes);
    const header = data.findIndex(r => r.includes('交易时间') && r.some(t => /^收[\/／]?支$/.test(t)));
    if (header < 0) throw bad();
    const names = data[header];
    const col = pattern => names.findIndex(s => pattern.test(s));
    const time = names.indexOf('交易时间'), direction = col(/^收[\/／]?支$/);
    const money = col(/^金额(?:[(（]元[)）])?$/), status = col(/^(当前|交易)状态$/);
    const type = col(/^交易(分类|类型)$/), order = col(/^交易(订单号|单号|号)$/);
    if (money < 0 || status < 0) throw bad();
    const source = names.includes('交易单号') || names.includes('当前状态') ? '微信' :
      names.includes('交易订单号') || names.includes('交易分类') ? '支付宝' : '账单';
    const rows = [], seen = new Set();
    let skipped = 0;
    for (const r of data.slice(header+1)) {
      if (!r.some(Boolean)) continue;
      const date = parseDate(r[time]);
      const kind = r[direction] === '收入' ? 'in' : r[direction] === '支出' ? 'out' : '';
      const amount = /^([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.(\d{1,2}))?$/.exec(clean(r[money]).replace(/^[¥￥]\s*/,''));
      const cents = amount && Number(amount[1].replace(/,/g,'') + (amount[2] || '').padEnd(2,'0'));
      const category = clean(r[type]);
      if (!date || !kind || !Number.isSafeInteger(cents) || cents <= 0 ||
          !/^(?:交易成功|支付成功|已支付|已收款|已到账|对方已收钱|对方已收款|已转账|收款成功|已存入零钱|已完成)$/.test(clean(r[status])) ||
          /退款|退还|退回|提现|充值|理财|信用卡还款/.test(category)) { skipped++; continue; }
      const number = clean(r[order]);
      const id = await digest([source,number && number !== '/' ? number : r.map(clean)]);
      if (seen.has(id)) { skipped++; continue; }
      seen.add(id);
      rows.push({date,cents,kind,category:/^[\u4e00-\u9fff]{2,10}$/.test(category) ? category : '其他',source,id});
    }
    return { rows, skipped };
  }

  window.BillImport = {parse};
})();
