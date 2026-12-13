"""Exercise Android front-end integration with isolated mock bridges and no real user data."""
from study_smoke import route_request, requests, sync_playwright

MOCK_BRIDGES = """
window.payment = {enabled:false, granted:false, pending:[]};
window.notify = () => window.dispatchEvent(new Event('ruibu-payments-changed'));
window.RuibuPayments = {
    snapshot: () => JSON.stringify(payment),
    request: () => { payment.enabled = true; notify(); },
    settings: () => { payment.granted = !payment.granted; notify(); },
    dismiss: id => { payment.pending = payment.pending.filter(row=>row.id!==id); return true; },
    disable: () => { payment.pending = []; payment.enabled = false; return true; }
};
window.pending = {};
window.RuibuReminders = {
    status: () => '{"notifications":true,"exact":true,"fullscreen":true}',
    consumeOpenTodos: () => false,
    widgetCompletions: () => JSON.stringify(pending),
    publishWidget: (snapshot, ack) => {
        if (ack!==JSON.stringify(pending)) throw Error('wrong ack');
        window.widget = JSON.parse(snapshot); pending = {}; return true;
    },
    replace: tasks => { window.reminders = JSON.parse(tasks); return true; }
};
"""


def check_payments(p):
    p.locator('[data-nav=ledger]').evaluate('e=>e.click()')
    panel = p.locator('.bill-notices')
    panel.get_by_text('开启').click()
    panel.get_by_text('去系统设置').click()
    p.evaluate("""() => {
      window.sample = {id:'notice-abc', source:'微信', date:document.querySelector('#bill-month').value+'-04',
                       kind:'out', cents:1402};
      payment.pending = [sample, {...sample,id:'notice-2',kind:'in'}]; notify();
    }""")
    assert panel.locator('.bill-candidate').count()==2
    assert panel.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    assert p.locator('.bill-row').count()==0
    panel.get_by_text('忽略').first.click()
    assert p.evaluate('payment.pending.length')==1

    # Abort just after the IDB request succeeds. The native candidate must survive.
    p.evaluate("""() => {
      const original=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(value,key) {
        const request=original.apply(this,arguments);
        if (key==='ledger:v1') {
          IDBObjectStore.prototype.put=original;
          request.addEventListener('success',()=>this.transaction.abort());
        }
        return request;
      };
    }""")
    panel.get_by_text('核对', exact=True).click()
    p.click('#modal-actions .primary')
    p.wait_for_selector('#canvas-toast:has-text("本机保存失败")')
    assert p.evaluate('payment.pending.length')==1
    assert p.evaluate("async()=>!(await DB.get('kv','ledger:v1'))")
    panel.get_by_text('核对', exact=True).click()
    p.select_option('.bill-form select:last-of-type >> nth=1', '餐饮')
    p.click('#modal-actions .primary')
    p.wait_for_selector('.bill-row:has-text("14.02")')
    assert p.evaluate('payment.pending.length')==0
    # Replay after the DB committed. Same notice is acknowledged, separate payments require review.
    p.evaluate("() => {payment.pending=[sample,{...sample, id:'notice-3'}]; notify()}")
    assert panel.locator('.bill-candidate').count()==1
    assert panel.locator('.bill-duplicate').count()==1
    panel.get_by_text('核对', exact=True).click()
    p.click('#modal-actions .primary')
    p.wait_for_selector('#modal-title:has-text("可能已记过")')
    p.click('#modal-actions button:first-child')
    assert p.locator('.bill-row').count()==1
    panel.get_by_text('关闭',exact=True).click()
    p.click('#modal-actions .primary')
    assert p.evaluate('!payment.enabled && !payment.pending.length')
    assert p.locator('.bill-row').count()==1
    panel.get_by_text('前往系统撤销通知使用权').click()
    assert p.evaluate('!payment.granted')


def check_goals(p):
    p.locator('[data-nav=todos]').evaluate('e=>e.click()')
    p.evaluate("""async () => {
      window.t = Date.now()-5000;
      Store.state.todos = [
        {id:'goal',title:'做习题',updatedAt:t-10*86400000,progress:1,target:10,unit:'题',
         reward:'甜点',dueAt:t+86400000},
        {id:'old',title:'旧版',updatedAt:t-300},
        {id:'new',title:'新编辑',updatedAt:t}
      ];
      await Store.saveNow();
      Todos.refresh();
    }""")
    p.wait_for_function("widget.length===3 && reminders.length===1")
    assert p.evaluate("widget.find(x=>x.id==='goal').progress===1")
    p.evaluate("""() => {
      pending = {goal:[[t-7*86400000, 4], [t, 3]], old:t+1, new:[[t-10,-1]]};
      Todos.refresh();
    }""")
    p.wait_for_function("widget.length===2 && widget.find(x=>x.id==='goal').progress===3")
    assert p.evaluate("Object.values(Store.state.todos[0].weeklyChanges).map(x=>x['题'])")==[3,-1]
    assert p.evaluate("reminders.length===1 && !Store.state.todos[2].doneAt")
    p.evaluate("""() => {
      window.saveReal=Store.saveNow;
      Store.saveNow=async()=>{window.tried=true;throw Error('disk full')};
      pending = {goal:[[t+2, -1]]}; Todos.refresh();
    }""")
    p.wait_for_function("window.tried")
    assert p.evaluate("!!pending.goal")
    p.evaluate("() => {Store.saveNow=saveReal; Todos.refresh()}")
    p.wait_for_function("widget.length===1 && reminders.length===0 && !pending.goal")
    p.reload()
    p.wait_for_function("window.widget && widget.length===1")
    assert p.evaluate("Store.state.todos[0].progress===10 && !!Store.state.todos[0].doneAt")
    assert p.evaluate("Object.values(Store.state.todos[0].weeklyChanges).map(x=>x['题'])")==[3,6]


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        ctx = browser.new_context(viewport={'width':320, 'height':700},service_workers='block')
        ctx.route('**/*', route_request)
        ctx.add_init_script(MOCK_BRIDGES)
        p = ctx.new_page()
        errors = []
        p.on('pageerror', lambda e:errors.append(str(e)))
        p.set_default_timeout(5000)
        p.goto('http://127.0.0.1:8899/index.html')
        p.click('#guide-skip')
        check_payments(p)
        check_goals(p)
        assert not requests and not errors, errors
        print("Android payment review and goal bridge passed")
        browser.close()
