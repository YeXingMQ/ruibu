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
    def open_settings():
        nav('settings')
        p.click('#appearance-open')
    def choose(value):
        p.click(f'[data-choice={value}]')
    def wait():
        p.wait_for_function('window.__aiFillSettings !== undefined')
    wait()
    p.click("#guide-next")
    assert p.inner_text("#guide-title") == "从课件到复习"
    p.click("#guide-skip")
    open_settings()
    for name in ['jade','ocean','rose','amber','ink','violet']:
        choose(name)
        assert p.locator(f'[data-choice={name}]').get_attribute("aria-pressed") == 'true'
    choose('auto')
    assert root.get_attribute('data-dark') == 'true'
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
    p.locator('[data-nav-icon=memory]').click()
    p.locator('#memory-goal').focus()
    p.keyboard.press('Tab')
    assert p.locator('#memory-until').evaluate("el=>el.matches(':focus-visible')")
    assert p.locator('#memory-until').evaluate('el=>getComputedStyle(el).borderTopColor') == 'rgb(133, 147, 162)'
    assert p.locator('#topbar-nav').evaluate('el=>el.scrollWidth<=el.clientWidth+1') if w<=820 else True
    if w == 375:
        p.evaluate("sessionStorage.setItem('test.installation','reinstalled')")
        p.reload()
        p.wait_for_selector('#guide-dialog[open]')
        p.click('#guide-skip')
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
        for dims in [(320,640),(375,820),(680,350),(1280,820)]:
            run(browser,*dims)
        browser.close()
