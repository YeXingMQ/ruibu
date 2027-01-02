"""Offline checks for typing, mixed folds, toolbar captions and sharing. No real recipients."""
from study_smoke import route_request, sync_playwright


def run(browser, width):
    mobile = width < 800
    ctx = browser.new_context(viewport={'width':width, 'height':812}, has_touch=mobile,
                              is_mobile=mobile, service_workers='block')
    ctx.route("**/*", route_request)
    p = ctx.new_page()
    p.set_default_timeout(5000)
    errors = []
    p.on('pageerror',lambda err:errors.append(str(err)))
    act = p.tap if mobile else p.click
    p.goto('http://127.0.0.1:8899/index.html')
    act('#guide-skip')
    note = p.evaluate("""async()=>{
      const pic = await Store.addImage(await (await fetch('icon-192.png')).blob());
      const n=Store.createNote({blocks:[
        {type:'text',items:[{t:'text',v:'已完成',strike:true}]},
        {type:'text',items:[{t:'text',v:'前面'},{t:'img',imageId:pic},{t:'text',v:'后面'}]},
        {type:'image',imageId:pic},
        {type:'text',text:'末尾'}
      ]});
      App.openSource(n.id);
      return n.id;
    }""")
    assert p.locator('#editor-bar').evaluate("""bar=>bar.scrollWidth<=bar.clientWidth+1 &&
        [...bar.querySelectorAll('button')].every(b=>!b.offsetWidth ||
          b.querySelector('span')?.offsetWidth>0 && b.scrollWidth<=b.offsetWidth+1)""")
    text = p.locator('.blk-text').first
    text.click()
    p.keyboard.insert_text('新增')
    act('#note-date')
    assert text.inner_text() == '已完成新增', text.inner_html()
    assert text.locator('.note-strike').all_text_contents()==['已完成'], text.inner_html()
    text.click()
    text.evaluate("e=>getSelection().collapse(e.querySelector('s').firstChild,1)")
    p.keyboard.insert_text('中间')
    act('#note-date')
    assert text.inner_text()=='已中间完成新增', text.inner_html()
    assert ''.join(text.locator('.note-strike').all_text_contents())=='已完成', text.inner_html()
    text.click()
    text.evaluate("e=>getSelection().collapse(e.querySelectorAll('s')[1].firstChild,2)")
    p.keyboard.press('Enter')
    p.keyboard.insert_text('另起一行')
    act('#note-date')
    assert '另起一行' in text.inner_text(), text.inner_html()
    assert ''.join(text.locator('.note-strike').all_text_contents())=='已完成', text.inner_html()
    def select(across):
        p.evaluate("""across=>{
          const blocks = document.querySelectorAll('.blk-text');
          const a=blocks[1].querySelector('[data-drop-item]').firstChild;
          const b=[...blocks[across?2:1].querySelectorAll('[data-drop-item]')].at(-1).firstChild;
          getSelection().setBaseAndExtent(a,0,b,b.length);
        }""",across)
        act('[data-ed=fold]')
    select(False)
    assert p.locator('.note-fold').count()==1
    assert not p.locator('.inline-img').count()
    act('.note-fold')
    assert p.locator('.inline-img').count()==1
    select(False)
    assert not p.locator('.note-fold').count()
    select(True)
    assert p.locator('.note-fold').count()==1
    assert not p.locator('.img-cell,.inline-img').count()
    p.evaluate("Store.saveNow()")
    p.reload()
    p.wait_for_selector('.note-card')
    p.evaluate('id=>App.openSource(id)',note)
    assert not p.locator('.img-cell,.inline-img').count()
    act('.note-fold')
    assert p.locator('.img-cell,.inline-img').count()==2
    select(True)
    assert not p.locator('.note-fold').count()
    act('.img-cell .image-menu-button')
    act('#ctx-menu button:has-text("折叠图片")')
    assert not p.locator('.img-cell').count()
    act('.block-fold')
    act('.img-cell .image-menu-button')
    act('#ctx-menu button:has-text("取消图片折叠")')
    assert p.locator('.img-cell').count()==1
    select(True)
    p.evaluate("""()=>{
      window.sent=[];
      window.RuibuExport={resetShare(){sent.length=0},shareChunk(part,end){
        if(part.length>65536) throw Error('large chunk');
        sent.push(part);return true
      },shareImages(){window.sentImage=sent.join('');return true}};
    }""")
    def preview():
        act('#note-menu-btn')
        act('#ctx-menu button:has-text("分享笔记")')
        p.wait_for_selector('.share-pages img')
        return p.locator('.share-pages img').first.evaluate("async img=>{await img.decode();return img.naturalHeight}")
    small = preview()
    act('.share-preview input')
    p.wait_for_function('h=>document.querySelector(".share-pages img")?.naturalHeight>h',arg=small)
    img = p.locator('.share-pages img').first.get_attribute('src')
    assert not p.evaluate('sent.length')
    act('#modal-actions .primary')
    assert img == 'data:image/jpeg;base64,'+p.evaluate('sentImage')
    p.evaluate("""()=>{
      delete window.RuibuExport;
      Object.defineProperty(navigator,'share',{value:undefined});
    }""")
    preview()
    with p.expect_download() as download:
        act('#modal-actions .primary')
    assert download.value.path().read_bytes()[:3] == b'\xff\xd8\xff'
    p.evaluate("""()=>{App.openSource(Store.createNote({text:'长文测试\\n'.repeat(160)}).id)}""")
    preview()
    assert p.locator('.share-pages img').count() >= 2
    with p.expect_download() as archive:
        act('#modal-actions .primary')
    from zipfile import ZipFile
    with ZipFile(archive.value.path()) as package:
        assert len(package.namelist()) >= 2
        assert all(name.endswith('.jpg') for name in package.namelist())
    assert not errors, errors
    ctx.close()
    print('Typing, image folds and share OK',width)


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        for width in (320,375,1280):
            run(browser,width)
        browser.close()
