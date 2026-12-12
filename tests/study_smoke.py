"""Run with Python Playwright and Chrome. All AI calls use synthetic responses."""
import json
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
requests = []
errors = []


def route_request(route):
    path = urlsplit(route.request.url).path.lstrip("/")
    if path == "api/ai":
        body = route.request.post_data_json
        requests.append(body)
        if body["key"] == "wrong":
            return route.fulfill(status=401, json={"error": "test"})
        if body.get("action") == "models":
            return route.fulfill(json={"data": [{"id": "ds-one"}, {"id": "ds-two"}]})
        return route.fulfill(json={"model": "snapshot-123", "usage": {"total_tokens": 48},
                                   "choices": [{"message": {"content": "注意区间和端点"}}]})
    f = ROOT / path
    if not f.is_file() or ROOT not in f.resolve().parents:
        return route.fulfill(status=404, body="missing")
    route.fulfill(path=f, **({"content_type": "application/javascript"} if path.endswith(".js") else {}))


def run(browser, width):
    ctx = browser.new_context(viewport={"width": width, "height": 830}, service_workers="block")
    ctx.route("**/*", route_request)
    p = ctx.new_page()
    p.set_default_timeout(4500)
    p.on("pageerror", lambda err: errors.append(str(err)))
    p.goto("http://127.0.0.1:8899/index.html")
    p.wait_for_function("window.__aiFillSettings !== undefined")
    def nav(tab):
        p.locator('[data-nav="'+tab+'"]').evaluate("el => el.click()")
    nav("settings")
    assert p.locator("#ai-provider option").count() >= 8
    p.fill("#ai-key", "sample-key")
    p.click("#ai-refresh")
    p.wait_for_selector('#ai-list option[value="ds-one"]', state="attached")
    p.select_option("#ai-list", "ds-one")
    p.click("#ai-pin")
    p.check("#ai-thinking")
    p.click("#btn-ai-save")
    p.fill("#ai-key", "wrong")
    p.click("#btn-ai-test")
    p.get_by_text("测试失败", exact=False).first.wait_for()
    assert p.evaluate("AI.config().key") == "sample-key"
    p.fill("#memory-text", "Example preference")
    p.check("#memory-on")
    p.click("#memory-save")
    nav("ai")
    p.select_option("#ai-use-provider", '["deepseek","ds-two"]')
    p.fill("#ai-text", "test")
    p.click("#ai-send")
    p.wait_for_selector(".ai-name:has-text('snapshot-123')")
    assert "48 tokens" in p.inner_text("#ai-log")
    assert "Example preference" in json.dumps(requests[-1])
    assert requests[-1]["payload"]["thinking"]["type"] == "enabled"
    nav("notes")
    p.click("#mc-plus" if width < 820 else "#composer-open")
    p.wait_for_selector("#sheet-note .blk-text.editing")
    with p.expect_file_chooser() as picker:
        p.click('[data-ed="file"]')
    picker.value.set_files({"name":"高数.txt","mimeType":"text/plain","buffer":"课程复习：极限、连续性。".encode()})
    p.wait_for_selector(".learn-open")
    p.click("#note-back")
    p.wait_for_selector(".material-caption")
    p.reload()
    p.click(".material-caption")
    p.click(".learn-open")
    p.wait_for_selector(".mr-pages:has-text('连续性')")
    p.click(".mr-close")
    p.click("#note-study")
    p.click(".study-panel > .learn-primary")
    p.wait_for_selector(".study-response")
    assert "Example preference" not in json.dumps(requests[-1])
    sent = requests[-1]["payload"]["messages"][1]["content"]
    assert "连续性" in sent, repr(sent[:120])
    p.click(".study-panel .learn-actions .learn-primary")
    p.click(".study-panel .learn-actions .learn-secondary")
    p.click("#modal-actions .primary")
    p.wait_for_function("Store.state.todos.length === 1")
    p.click(".study-source")
    p.wait_for_selector(".mr-pages:has-text('连续性')")
    p.click(".mr-close")
    p.click("#note-back")
    p.wait_for_selector(".material-caption")
    nav("todos")
    p.get_by_text("原笔记",exact=True).click()
    p.wait_for_selector(".learn-open")
    assert not p.evaluate("document.documentElement.scrollWidth > innerWidth")
    p.click("#note-back")
    p.wait_for_selector("#sheet-note",state="hidden")
    with p.expect_download() as download:
        p.evaluate("Store.exportJSON()")
    backup = download.value.path().read_text(encoding="utf8")
    assert "sample-key" not in backup and "Example preference" not in backup
    assert len(json.loads(backup)["materials"]) == 1
    p.evaluate("async backup=>{await Store.clearAll();await Store.importJSON(JSON.parse(backup))}", backup)
    p.reload()
    p.click(".material-caption")
    p.click(".learn-open")
    p.wait_for_selector(".mr-pages:has-text('连续性')")
    assert not errors, errors
    print("Passed", width)
    ctx.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome",headless=True)
        for w in (1280, 360):
            run(browser,w)
        browser.close()
