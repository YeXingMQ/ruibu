"""Exercise the packaged OCR worker, PDF and image copy paths without any external requests."""
import base64
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://127.0.0.1:8899"


def scan_pdf(jpeg):
    """Two scanned pages with no selectable text. No PDF library is needed."""
    paint = b"q 600 0 0 180 0 0 cm /Photo Do Q"
    page = (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 180] "
            b"/Resources << /XObject << /Photo 5 0 R >> >> /Contents 6 0 R >>")
    obj = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
        page, page,
        b"<< /Type /XObject /Subtype /Image /Width 1200 /Height 360 /ColorSpace /DeviceRGB "
        b"/BitsPerComponent 8 /Filter /DCTDecode /Length %d >>\nstream\n" % len(jpeg)
        + jpeg + b"\nendstream",
        b"<< /Length %d >>\nstream\n" % len(paint) + paint + b"\nendstream",
    ]
    pdf = b"%PDF-1.4\n"
    offsets = []
    for i, chunk in enumerate(obj, 1):
        offsets.append(len(pdf))
        pdf += b"%d 0 obj\n" % i + chunk + b"\nendobj\n"
    xref = len(pdf)
    pdf += b"xref\n0 7\n0000000000 65535 f \n"
    pdf += b"".join(b"%010d 00000 n \n" % pos for pos in offsets)
    return pdf + b"trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % xref


def run(browser):
    errors, external, loaded = [], [], []
    context = browser.new_context(viewport={"width": 320, "height": 700}, service_workers="block")

    def route_local(route):
        if not route.request.url.startswith(ORIGIN + "/"):
            external.append(route.request.url)
            return route.abort()
        resource = urlsplit(route.request.url).path.lstrip("/")
        loaded.append(resource)
        local = ROOT / resource
        if local.is_file() and ROOT in local.resolve().parents and resource != "sync-data.json":
            return route.fulfill(path=local, **({"content_type": "application/javascript"}
                                              if resource.endswith(".js") else {}))
        return route.fulfill(status=404, body="missing")

    context.route("**/*", route_local)
    page = context.new_page()
    page.set_default_timeout(15000)
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.add_init_script("""Object.defineProperty(navigator, "clipboard", {
      value: {writeText: async text => { window.copied = text; }},
    });""")
    page.goto(ORIGIN + "/index.html")
    page.click("#guide-skip")
    jpeg = page.evaluate("""() => {
        const canvas = document.createElement('canvas');
        canvas.width = 1200; canvas.height = 360;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 1200, 360);
        ctx.fillStyle = 'black'; ctx.font = '64px "Microsoft YaHei", sans-serif';
        ctx.fillText('学习计划 2026', 60, 120);
        ctx.font = '64px Arial'; ctx.fillText('Study Notes', 60, 250);
        window.fixture = canvas.toDataURL('image/jpeg', 0.98);
        return window.fixture.split(',')[1];
    }""")
    pdf = base64.b64encode(scan_pdf(base64.b64decode(jpeg))).decode("ascii")
    assert "vendor/ocr/worker.min.js" not in loaded
    assert page.evaluate("""async () => {
        try { await OCR.image('https://example.org/image.jpg'); }
        catch (e) { return e.message; }
    }""").startswith("请使用本地图片")
    assert page.evaluate("""async () => {
        const ctrl = new AbortController();
        const job = OCR.image(fixture,{signal:ctrl.signal,onProgress:v=>{
            if (v===0) setTimeout(()=>ctrl.abort(),15);
        }});
        try { await job; } catch(e) { return e.name; }
    }""") == "AbortError"
    text = page.evaluate("""async () => {
        const img = await (await fetch(fixture)).blob();
        const progress = [];
        const text = await OCR.image(img,{onProgress: n => progress.push(n)});
        return [text,progress];
    }""")
    assert "学习计划" in text[0] and "Study Notes" in text[0], text
    assert text[1][0] == 0 and text[1][-1] == 1 and text[1] == sorted(text[1]), text[1]
    dark = page.evaluate("""async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 730; canvas.height = 3600;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#0d1620'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#eff2ff'; ctx.font = '48px "Microsoft YaHei", sans-serif';
        ctx.fillText('学习计划', 40, 130);
        ctx.fillText('复习计划', 40, 3450);
        return OCR.image(canvas.toDataURL());
    }""")
    assert "学习计划" in dark and "复习计划" in dark, dark
    page.evaluate("""async () => {
        const id = await Store.addImage(new File([await (await fetch(fixture)).blob()],
                                                'screenshot.jpg', {type:'image/jpeg'}));
        App.noteId = Store.createNote({imageIds:[id]}).id;
        App.refreshAfterSync();
    }""")
    page.click(".image-menu-button")
    page.click("#ctx-menu button:has-text('提取文字')")
    page.wait_for_selector("#modal-body textarea")
    assert "学习计划" in page.input_value("#modal-body textarea")
    page.click("#modal-actions .primary")
    page.wait_for_function("window.copied && copied.includes('学习计划')")
    text = page.evaluate("""async payload => {
        window.scan = {name:'测试课件.pdf', id:'sample', data:'data:application/pdf;base64,'+payload};
        const sections = await Materials.extract(scan);
        if (sections.length !== 2 || sections.some(s => s.text)) throw Error('fixture not scanned');
        return Materials.ocrPage(scan, 2);
    }""", pdf)
    assert "学习计划" in text and "Study Notes" in text, text
    prompt = page.evaluate("""async () => {
        const signal = new AbortController().signal;
        const note = {blocks:[
            {type:'text',text:'课后笔记'},
            {type:'image',imageId:Store.getNote(App.noteId).imageIds[0]},
            {type:'file',file:{name:scan.name}}
        ]};
        scan.type = 'application/pdf';
        const entries = await StudySources.collect([note], null, async () => scan, signal);
        const prepared = await StudySources.prepare(entries, true, signal, () => {});
        return StudySources.message(prepared.batches[0], '总结一下');
    }""")
    assert "课后笔记" in prompt and prompt.count("学习计划") == 3 and "data:image" not in prompt, prompt
    page.evaluate("() => { window.copied = ''; return Materials.open(scan,1,App.noteId); }")
    page.wait_for_selector(".mr-pages canvas")
    page.click(".mr-ocr")
    page.click(".mr-ocr-copy")
    page.wait_for_function("window.copied && copied.includes('学习计划')")
    assert page.evaluate("""() => {
        const reader = document.querySelector('.material-reader');
        return reader.scrollWidth <= reader.clientWidth;
    }""")
    page.click(".mr-next")
    assert page.is_hidden(".mr-ocr-panel")
    page.set_viewport_size({"width": 1200, "height": 800})
    page.wait_for_selector(".material-reader.is-docked .mr-pages canvas")
    page.click(".mr-ocr")
    page.click(".mr-ocr-stop")
    assert page.is_hidden(".mr-ocr-panel")
    page.click(".mr-close")
    assert not errors, errors
    assert not external, external
    for path in ("worker.min.js", "chi_sim.traineddata", "eng.traineddata"):
        assert "vendor/ocr/" + path in loaded, loaded
    print("Passed local OCR, image copy, PDF page extraction, cancellation and docked reader")
    context.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        run(browser)
        browser.close()
