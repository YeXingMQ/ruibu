"""Exercise note selections and image annotations in Chrome with local fixtures."""
from study_smoke import route_request, sync_playwright


def run(browser, width):
    mobile = width < 800
    ctx = browser.new_context(viewport={"width": width, "height": 800},
                              is_mobile=mobile, has_touch=mobile, service_workers="block")
    ctx.route("**/*", route_request)
    p = ctx.new_page()
    p.set_default_timeout(4000)
    errors = []
    p.on("pageerror", lambda err: errors.append(str(err)))
    p.goto("http://127.0.0.1:8899/index.html")
    p.wait_for_function("window.__aiFillSettings !== undefined")
    p.click("#guide-skip")
    note_id, original = p.evaluate(r"""async () => {
      const file = await (await fetch('icon-192.png')).blob();
      const id = await Store.addImage(file);
      const note = Store.createNote({blocks:[
        {type:'text',items:[{t:'tag',v:'RUIBU优化'},{t:'text',v:'\n1. 增加高亮文字和图片的功能\n2. **标记重点**，保留 $x^2$ 和原文。'}]},
        {type:'image',imageId:id}, {type:'image',imageId:id},
        {type:'text',items:[{t:'text',v:'图前文字'},{t:'img',imageId:id},{t:'text',v:'图后文字'}]}
      ]});
      App.openSource(note.id);
      return [note.id, note.text];
    }""")
    act = p.tap if mobile else p.click
    pen = '[data-ed=highlight]'

    def select(start, end=None, block=0):
        p.locator('.blk-text').nth(block).evaluate("""(el, [a,b]) => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          const nodes = [];
          while(walker.nextNode()) nodes.push(walker.currentNode);
          const first = nodes.find(n=>n.data.includes(a)), last=nodes.find(n=>n.data.includes(b));
          if (!first || !last) throw Error(nodes.map(n=>n.data).join("|"));
          getSelection().setBaseAndExtent(first, first.data.indexOf(a), last, last.data.indexOf(b)+b.length);
        }""", [start, end or start])

    def marks():
        return p.locator('.blk-text mark').all_text_contents()

    def verify():
        assert not errors, errors
        assert p.evaluate('Store.getNote(App.noteId).text') == original
        assert p.locator('#editor-bar').evaluate('el=>el.scrollWidth<=el.clientWidth+1')

    verify()
    if mobile:
        select("高亮文字")
    else:
        x1, x2, y = p.locator('.md-li').first.evaluate('''el => {
          const text = el.lastElementChild.firstChild, range = document.createRange();
          range.setStart(text,2);
          range.setEnd(text,6);
          const r = range.getBoundingClientRect();
          return [r.left+1, r.right-1, (r.top+r.bottom)/2];
        }''')
        p.mouse.move(x1, y)
        p.mouse.down()
        p.mouse.move(x2, y, steps=10)
        p.mouse.up()
        assert p.evaluate('getSelection().toString()') == "高亮文字"
    act(pen)
    assert marks() == ["高亮文字"], (marks(), errors)
    for dark in ('true', 'false'):
        p.evaluate('v => document.documentElement.dataset.dark = v', dark)
        gradient = p.locator('.blk-text mark').evaluate('el => getComputedStyle(el).backgroundImage')
        assert '23.5%' in gradient and '76.5%' in gradient, gradient
    select("文字")
    act(pen)
    assert marks() == ["高亮"]
    select("高亮", "图片")
    act(pen)
    assert marks() == ["高亮文字和图片"]
    select("重点")
    act(pen)
    assert p.locator("strong").filter(has_text="标记重点").first.is_visible()
    assert p.locator(".blk-text strong mark").inner_text() == "重点"
    assert p.locator(".blk-text .katex").count() == 1
    act(pen)
    assert p.get_attribute(pen, 'aria-pressed') == 'true'
    act(".img-cell:nth-child(2)")
    assert p.locator(".img-cell.image-highlight").count() == 1
    assert p.get_attribute(pen, 'aria-pressed') == 'false'
    act(".inline-img .image-menu-button")
    act('#ctx-menu button:has-text("高亮图片")')
    assert p.locator(".inline-img.image-highlight").count() == 1
    verify()

    act('.blk-text:last-child', position={'x': 10, 'y': 33})
    select("前文", block=1)
    act(pen)
    assert "前文" in marks(), (marks(), errors)
    assert p.locator('.editing .image-highlight').count() == 1
    select("前文", block=1)
    act(pen)
    assert "前文" not in marks()
    select("前文", "图后", block=1)
    act(pen)
    assert marks()[-2:] == ['前文字', '图后'], marks()
    act('#note-date')
    verify()
    p.evaluate('Store.saveNow()')
    p.reload()
    p.wait_for_function("window.__aiFillSettings !== undefined")
    p.evaluate('id=>App.openSource(id)', note_id)
    verify()
    assert marks() == ['高亮文字和图片', '重点', '前文字', '图后']
    assert p.locator('.image-highlight').count() == 2
    act('.img-cell:nth-child(2) .image-menu-button')
    act('#ctx-menu button:has-text("取消图片高亮")')
    assert p.locator('.image-highlight').count() == 1
    act(pen)
    act('.inline-img')
    assert p.locator('.image-highlight').count() == 0
    act(pen)
    act('[data-ed=insert-after]')
    assert p.get_attribute(pen, 'aria-pressed') == 'false'
    p.evaluate('App.back()')
    assert p.get_attribute('[data-ed=insert-after]', 'aria-pressed') == 'false'
    verify()
    act('.blk-text:last-child', position={'x': 10, 'y': 33})
    select('前文', block=1)
    act(pen)
    select('前文', block=1)
    act(pen)
    p.keyboard.insert_text('补写')
    act('#note-date')
    assert '补写' not in ''.join(marks())
    assert p.evaluate('Store.getNote(App.noteId).text') == original.replace('图前文字', '图前文补写字')
    assert not errors, errors
    ctx.close()
    print('Note highlights OK', width)


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        for width in [375, 320, 1280]:
            run(browser, width)
        browser.close()
