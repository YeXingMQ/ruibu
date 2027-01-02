"""Offline note ordering, selection formatting, first visit and photo rotation."""
from study_smoke import route_request, sync_playwright


def run(browser, width):
    mobile = width < 800
    ctx = browser.new_context(viewport={"width": width, "height": 830}, is_mobile=mobile,
                              has_touch=mobile, service_workers='block')
    ctx.route("**/*", route_request)
    p = ctx.new_page()
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.set_default_timeout(5000)
    act = p.tap if mobile else p.click
    p.goto("http://127.0.0.1:8899/index.html")
    p.wait_for_selector('#guide-dialog[open]')
    p.reload()  # app was closed without pressing Skip
    p.wait_for_function("window.__aiFillSettings !== undefined")
    assert p.locator('.side-nav').evaluate("""nav => {
      const rows = Array.from(nav.children, b => b.getBoundingClientRect());
      return rows.every((r,i)=> r.x === rows[0].x && (!i || r.top >= rows[i-1].bottom));
    }""")
    note_id, original = p.evaluate(r"""async () => {
      const c = document.createElement('canvas');
      c.width = 240; c.height = 120;
      const g = c.getContext('2d');
      g.fillStyle = '#2056a8'; g.fillRect(0,0,240,120);
      g.fillStyle = 'white'; g.font = '36px sans-serif'; g.fillText('RUIBU',50,70);
      const id = await Store.addImage(await new Promise(r=>c.toBlob(r)));
      const createdAt = Date.now();
      const a = Store.createNote({createdAt, blocks:[
        {type:'text',text:'复习清单\n完成练习，整理笔记。\n答案和解析\n第二行内容\n请继续'},
        {type:'image',imageId:id}, {type:'image',imageId:id},
        {type:'text',items:[{t:'text',v:'行内图片'},{t:'img',imageId:id},{t:'text',v:'照片说明'}]}
      ]});
      Store.createNote({text:'中间',createdAt});
      Store.createNote({text:'最新',createdAt});
      await Store.saveNow();
      return [a.id,a.text];
    }""")
    assert not p.locator('#guide-dialog[open]').count()
    p.reload()
    p.wait_for_selector('.note-grip')
    cards = p.locator('#note-list .note-card')
    def ids():
        return cards.evaluate_all("cards=>cards.map(c=>c.dataset.id)")
    before = ids()
    assert before[-1] == note_id
    grip, target = cards.first.locator('.note-grip'), cards.last.locator('.note-time')
    if mobile:
        cdp = ctx.new_cdp_session(p)
        def touch(event, el=None):
            points = []
            if el:
                box = el.bounding_box()
                points.append(dict(x=box['x']+12,y=box['y']+10))
            cdp.send("Input.dispatchTouchEvent", dict(type=event, touchPoints=points))
        touch("touchStart", grip)
        touch("touchMove", target)
        touch("touchEnd")
        assert ids() == before
        touch("touchStart", grip)
        p.wait_for_selector('.swap-ready')
        touch("touchMove", target)
        touch("touchCancel")
        assert ids() == before
        touch("touchStart", grip)
        p.wait_for_selector('.swap-ready')
        touch("touchMove", target)
        touch("touchEnd")
        p.wait_for_function("id => document.querySelector('.note-card').dataset.id === id", arg=note_id)
    else:
        grip.drag_to(target)
    assert ids() == before[::-1], (ids(), errors)
    assert not p.locator('#sheet-note').is_visible()
    act('.note-card:nth-child(2) .card-options')
    act('#ctx-menu button:has-text("置顶笔记")')
    assert ids()[0] == before[1]
    assert cards.first.locator('.note-pin').is_visible()
    p.evaluate("Store.saveNow()")
    p.reload()
    p.wait_for_selector('.note-pin')
    assert ids() == [before[1], note_id, before[0]]
    cards.first.locator('.card-options').click()
    act('#ctx-menu button:has-text("取消置顶")')
    assert ids() == before[::-1]
    cards.first.locator('.note-body').click()

    def select(a, b=None):
        p.locator('.blk-text').first.evaluate("""(el,[a,b])=>{
          const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT), nodes=[];
          while(w.nextNode()) nodes.push(w.currentNode);
          const start=nodes.find(n=>n.data.includes(a)), end=nodes.find(n=>n.data.includes(b));
          if(!start||!end) throw Error(nodes.map(n=>n.data).join('|'));
          getSelection().setBaseAndExtent(start,start.data.indexOf(a),end,end.data.indexOf(b)+b.length);
        }""", [a, b or a])

    select('完成练习')
    act('[data-ed=strike]')
    assert p.locator('.blk-text .note-strike').inner_text() == '完成练习'
    select('完成')
    act('[data-ed=highlight]')
    assert p.locator('.blk-text mark.note-strike').inner_text() == '完成'
    select('答案','内容')
    act('[data-ed=fold]')
    text = p.locator('.blk-text').first
    assert '答案' not in text.inner_text()
    act('.note-fold')
    assert '答案和解析' in text.inner_text()
    select('答案','内容')
    act('[data-ed=fold]')
    assert not p.locator('.note-fold').count()
    text.click(position={'x':10,'y':10})
    assert text.evaluate("e=>e.isContentEditable")
    select('完成','练习')
    act('[data-ed=strike]')
    assert not p.locator('.blk-text .note-strike').count()
    select('整理笔记')
    act('[data-ed=strike]')
    select('答案','内容')
    act('[data-ed=fold]')
    assert '答案' not in text.inner_text()
    assert p.evaluate("Store.getNote(App.noteId).text") == original
    assert p.evaluate("Store.queryNotes({keyword:'答案'}).length") == 1
    def rotate(frame):
        act(frame+' .image-menu-button')
        act('#ctx-menu button:has-text("旋转")')
    rotate('.img-cell')
    assert p.locator('.img-cell').nth(1).get_attribute('data-turns') is None
    act('.img-cell', position={'x':14,'y':42})
    img = p.wait_for_selector('.iv-page-ready img')
    box = img.bounding_box()
    assert abs(box['height']/box['width']-2) < .01
    act('.iv-close')
    p.evaluate("""() => {
      async function check(blob) {
        const bmp = await createImageBitmap(blob);
        const size = [bmp.width,bmp.height];
        bmp.close();
        return size;
      }
      Object.defineProperty(navigator,'clipboard',{value:{write:async items=>{
        window.clip = await check(await items[0].getType('image/png'));
      }}});
      OCR.image = async source => {window.ocr = await check(source); return 'RUIBU'};
    }""")
    act('.img-cell .image-menu-button')
    act('#ctx-menu button:has-text("复制图片")')
    p.wait_for_function("window.clip")
    assert p.evaluate('window.clip') == [120,240]
    act('.img-cell .image-menu-button')
    act('#ctx-menu button:has-text("提取文字")')
    p.wait_for_function("window.ocr")
    assert p.evaluate('window.ocr') == [120,240]
    act('#modal-actions button:has-text("关闭")')
    p.locator('.blk-text').last.click(position={'x':6,'y':10})
    rotate('.inline-img')
    act('#note-date')
    act('#note-back')
    assert '答案' not in cards.first.inner_text()
    assert cards.first.locator('.note-strike').inner_text() == '整理笔记'
    p.evaluate("Store.saveNow()")
    p.reload()
    p.wait_for_selector('.note-card')
    cards.first.locator('.note-body').click()
    assert p.locator('.img-cell').first.get_attribute('data-turns') == '1'
    assert p.locator('.inline-img').get_attribute('data-turns') == '1'
    assert p.locator('.blk-text .note-strike').inner_text() == '整理笔记'
    assert '答案' not in text.inner_text()
    act('.note-fold')
    assert '答案和解析' in text.inner_text()
    select('答案', '内容')
    act('[data-ed=fold]')
    select('答案和解析')
    act('[data-ed=strike]')
    select('第二行内容')
    act('[data-ed=highlight]')
    select('答案', '内容')
    act('[data-ed=fold]')
    assert text.locator('.note-fold').count() == 1
    for _ in range(3):
        rotate('.img-cell')
    assert not p.evaluate("Store.getNote(App.noteId).blocks[1].turns")
    act('#note-menu-btn')
    act('#ctx-menu button:has-text("置顶笔记")')
    assert p.evaluate("!!Store.getNote(App.noteId).pinned")
    assert p.evaluate("Store.getNote(App.noteId).text") == original
    assert not errors, errors
    ctx.close()
    print('Note tools OK', width)


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        for width in [375, 1280, 320]:
            run(browser, width)
        browser.close()
