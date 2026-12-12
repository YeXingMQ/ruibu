"""Exercise offline book keeping, independent backup and confirmed AI summary."""
from study_smoke import route_request, requests, sync_playwright


def run(browser,width):
    ctx = browser.new_context(viewport={'width':width,'height':730},service_workers='block')
    ctx.route('**/*',route_request)
    p=ctx.new_page()
    errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.set_default_timeout(4200)
    p.goto('http://127.0.0.1:8899/index.html')
    def show():
        p.wait_for_function("window.__aiFillSettings !== undefined")
        p.locator('[data-nav=ledger]').evaluate('e=>e.click()')
        p.wait_for_selector('.bill-totals b')
    def confirm():
        p.click('#modal-actions .primary')
    show()
    p.click('#bill-add')
    p.fill('.bill-form input[type=text]','18.20')
    confirm()
    p.wait_for_selector('.bill-row')
    p.click('.bill-row')
    p.fill('.bill-form input[type=text]','8.09')
    confirm()
    p.wait_for_selector('.bill-row:has-text("8.09")')
    month=p.input_value('#bill-month')
    content='交易时间,交易分类,交易对方,收/支,金额,交易状态,交易订单号\n'+month+'-04 14:21:45,餐饮美食,private123,支出,30.11,交易成功,1234567898765\n'
    statement={'name':'synthetic.csv','mimeType':'text/csv','buffer':content.encode()}
    p.set_input_files('#bill-file',statement)
    p.wait_for_selector('#modal-body:has-text("30.11")')
    assert p.locator('.bill-row').count()==1
    confirm()
    p.wait_for_selector('.bill-totals:has-text("38.20")')
    p.set_input_files('#bill-file',statement)
    p.wait_for_selector('#canvas-toast:has-text("没有新增记录")')
    p.reload()
    show()
    assert p.locator('.bill-row').count()==2
    assert p.evaluate('document.querySelector(".ledger").scrollWidth<=document.querySelector(".ledger").clientWidth+1')
    p.evaluate("AI.save('deepseek','mock','ds-one',false)")
    requests.clear()
    p.click('#bill-analyze')
    assert not requests
    confirm()
    p.wait_for_selector('.bill-analysis:has-text("snapshot-123")')
    msg=str(requests[-1])
    assert '38.20' in msg and all(s not in msg for s in ('private123','1234567898765','30.11','8.09'))
    with p.expect_download() as download:
        p.click('#bill-export')
    backup=download.value.path().read_bytes()
    assert b'private123' not in backup and b'1234567898765' not in backup
    p.evaluate("async()=>{await Store.clearAll();Ledger.reset()}")
    p.reload()
    show()
    p.set_input_files('#bill-file',{'name':'b.json','mimeType':'application/json','buffer':backup})
    confirm()
    p.wait_for_selector('.bill-totals:has-text("38.20")')
    p.locator('.bill-row').first.click()
    p.click('#modal-actions .danger')
    confirm()
    p.wait_for_function('document.querySelectorAll(".bill-row").length===1')
    assert not errors, errors
    print("Ledger passed",width)
    ctx.close()


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True)
        for width in [320,1280]:
            run(browser,width)
        browser.close()
