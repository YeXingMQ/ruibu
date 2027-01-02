"""Offline appearance checks. Only synthetic notes and the bundled app icon are used."""
from study_smoke import ROOT, route_request, sync_playwright


def run(browser, w, h):
    ctx = browser.new_context(viewport={"width": w, "height": h}, has_touch=w<821,
                              color_scheme="dark", service_workers="block")
    ctx.route("**/*", route_request)
    p = ctx.new_page()
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.set_default_timeout(3600)
    p.add_init_script("""window.RuibuViewer = {
      installationId() { return sessionStorage.getItem('test.installation') || 'first'; }
    };""")
    p.goto("http://127.0.0.1:8899/index.html")
    root = p.locator('html')
    def nav(tab):
        p.locator(f'[data-nav={tab}]').evaluate('e=>e.click()')
    def sidebar(selector):
        if w < 821:
            p.click('#btn-menu')
        p.locator('#sidebar ' + selector).click()
        assert p.locator('#btn-menu').get_attribute('aria-expanded') == 'false'
    def open_settings():
        nav('settings')
        p.click('#appearance-open')
    def choose(value):
        p.click(f'[data-choice={value}]')
    def wait():
        p.wait_for_function('window.__aiFillSettings !== undefined')
    wait()
    p.wait_for_selector('#guide-dialog[open]')
    assert p.locator('#guide-topics button').count() == 10
    p.click("#guide-next")
    assert p.inner_text("#guide-title") == "从课件到复习"
    p.click("#guide-prev")
    assert p.inner_text("#guide-title") == "写下第一条笔记"
    for topic in p.locator('#guide-topics button').all():
        topic.click()
        assert topic.get_attribute('aria-current') == 'step'
        assert p.locator('#guide-article li').count() == 3
        assert p.locator('.guide-content').evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    p.click("#guide-next")
    p.wait_for_selector('#guide-dialog', state='hidden')
    assert p.locator('#topbar-nav button').evaluate_all("""items => {
        const rect = item => item.getBoundingClientRect()
        return items.map(e=>e.dataset.navIcon).join() === 'notes,boards,diary,todos,ai,ledger' &&
          items.every(e => !e.textContent.trim() && e.ariaLabel &&
            rect(e).width >= 28 && rect(e).y === rect(items[0]).y)
    }""")
    assert p.locator('#main > .topbar').evaluate("""bar => {
        const t = bar.querySelector('#page-title');
        return t.scrollWidth <= t.clientWidth+1 && bar.scrollWidth <= bar.clientWidth+1 &&
          !bar.querySelector('[data-appearance],#top-guide');
    }""")
    assert p.locator('html').evaluate("""root=>{
        const css = getComputedStyle(root);
        return ['--green','--green-2','--green-soft','--tag-bg','--tag-text','--bg-2','--text','--text-2','--text-3']
          .map(k=>css.getPropertyValue(k).trim()).join() ===
          '#36c66c,#2bb35f,#eaf9f0,#eaf4ff,#3b82f6,#fafbfc,#1f2329,#6b7280,#a0a6ad';
    }""")
    assert p.locator('.nav-item.active .nav-ico').evaluate("e=>getComputedStyle(e).color") == 'rgb(255, 255, 255)'
    assert p.locator('#topbar-nav .active').evaluate("e=>getComputedStyle(e).color") == 'rgb(43, 179, 95)'
    if w == 375:
        p.evaluate("""async()=>{Store.createNote({text:'#高数 复习笔记'});await Store.saveNow()}""")
        p.reload()
        wait()
        assert p.locator('.tag-chip.active').evaluate("e=>getComputedStyle(e).backgroundColor") == 'rgb(234, 249, 240)'
        assert p.locator('.note-body .inline-tag').evaluate("e=>getComputedStyle(e).color") == 'rgb(59, 130, 246)'
    sidebar('#side-guide')
    p.locator('#guide-topics button').filter(has_text='资料').click()
    p.click('#guide-goto')
    assert p.locator('#view-materials').is_visible()
    sidebar('[data-appearance]')
    p.click('#look-cancel')
    assert p.locator('#view-materials').is_visible()
    p.locator('[data-nav-icon=notes]').click()
    open_settings()
    for name in ['jade','ocean','rose','amber','ink','violet']:
        choose(name)
        assert p.locator(f'[data-choice={name}]').get_attribute("aria-pressed") == 'true'
    choose('auto')
    assert root.get_attribute('data-dark') == 'true'
    assert root.evaluate("e=>getComputedStyle(e).getPropertyValue('--bg-2').trim()") == '#14181e'
    p.emulate_media(color_scheme='light')
    p.wait_for_selector('html[data-dark=false]', state='attached')
    choose('dark')
    choose('xlarge')
    choose('mist')
    choose('hills')
    with p.expect_file_chooser() as picker:
        choose('photo')
    picker.value.set_files(ROOT / 'icon-192.png')
    p.wait_for_selector('[data-choice=photo][aria-pressed=true]')
    p.uncheck('.look-scopes [value=notes]')
    p.uncheck('.look-scopes [value=ai]')
    p.click('#look-save')
    assert '请选择' in p.inner_text('#look-status')
    p.check('.look-scopes [value=ai]')
    p.check('.look-scopes [value=editor]')
    p.locator('#look-blur').evaluate("e=>{e.value=5;e.dispatchEvent(new Event('input'))}")
    assert p.evaluate("['#look-dialog','.look-options'].every(s=>{let el=document.querySelector(s);return el.scrollWidth<=el.clientWidth+1})")
    p.click('#look-save')
    p.wait_for_selector('#look-dialog', state='hidden')
    p.reload()
    wait()
    assert root.get_attribute('data-wall') == 'editor ai'
    assert root.get_attribute('data-dark') == 'true'
    assert root.get_attribute('data-size') == 'xlarge'
    def wallpaper(selector):
        return p.locator(selector).evaluate("e=>getComputedStyle(e,'::before').backgroundImage")
    assert wallpaper('#main') == 'none'
    nav('ai')
    assert 'blob:' in wallpaper('#main')
    p.evaluate("""async () => {
      const img=new Image();img.src=getComputedStyle(document.getElementById('main'),'::before').backgroundImage.slice(5,-2);
      await img.decode();if(img.naturalWidth!==192)throw Error('unexpected wallpaper');
    }""")
    nav('notes')
    p.click('#mc-plus' if w < 821 else '#composer-open')
    p.wait_for_selector('#sheet-note .blk-text.editing')
    assert 'blob:' in wallpaper('#sheet-note')
    p.click('#note-back')
    open_settings()
    p.click('#look-reset')
    p.keyboard.press('Escape')
    p.wait_for_selector('#look-dialog', state='hidden')
    assert root.get_attribute('data-dark') == 'true'
    assert root.get_attribute('data-wall') == 'editor ai'
    p.click('#appearance-open')
    p.click('#look-reset')
    p.click('#look-save')
    p.wait_for_selector('#look-dialog', state='hidden')
    p.reload()
    wait()
    assert root.get_attribute('data-dark') == 'false'
    assert p.locator('#guide-dialog[open]').count() == 0
    assert p.evaluate("document.documentElement.style.getPropertyValue('--green')") == '#36c66c'
    if w<821: p.click('#btn-search-m')
    p.locator('#search-input').focus()
    assert p.locator('#search-input').evaluate('el=>getComputedStyle(el).outlineStyle') == 'none'
    p.locator('#search-input').blur()
    sidebar('[data-nav=memory]')
    p.locator('#memory-goal').focus()
    p.keyboard.press('Tab')
    assert p.locator('#memory-until').evaluate("el=>el.matches(':focus-visible')")
    assert p.locator('#memory-until').evaluate('el=>getComputedStyle(el).borderTopColor') == 'rgb(133, 147, 162)'
    assert p.locator('#topbar-nav').evaluate('el=>el.scrollWidth<=el.clientWidth+1') if w<=820 else True
    if w == 375:
        p.evaluate("sessionStorage.setItem('test.installation','updated')")
        p.reload()
        wait()
        assert p.locator('#guide-dialog[open]').count() == 0
        p.evaluate("localStorage.removeItem('ruibu.guide.seen')")
        p.reload()
        wait()
        assert p.locator('#guide-dialog[open]').count() == 0
    assert not root.get_attribute('data-wall')
    assert p.evaluate("async ()=>(await DB.get('kv','appearance:v1')).photo===null")
    if w >= 821:
        nav('notes')
        with p.expect_file_chooser() as picker:
            p.click('#composer-file')
        picker.value.set_files({"name":"test.txt","mimeType":"text/plain","buffer":b'trial'})
        p.wait_for_selector('.learn-open')
        p.click('#note-back')
        p.click('.card-options')
        p.wait_for_selector('#ctx-menu .ctx-item')
    assert not errors, errors
    ctx.close()
    print('Appearance OK',w,h)


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome',headless=True)
        for dims in [(320,640),(375,820),(680,350),(821,740),(1280,820)]:
            run(browser,*dims)
        browser.close()
