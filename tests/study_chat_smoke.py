"""Exercise complete multimodal requests and the editable canvas without a paid key."""
import json
from playwright.sync_api import sync_playwright
from study_smoke import ROOT, route_request, requests, errors


def run(browser, width):
    ctx = browser.new_context(viewport={"width": width, "height": 794}, service_workers="block")
    def route(r):
        if r.request.url.endswith("/api/ai") and "payload" in r.request.post_data_json:
            data = r.request.post_data_json
            requests.append(data)
            message = data["payload"]["messages"][0]["content"]
            if "思维导图" in message:
                answer = json.dumps({"topic":"连续性", "branches":[{"name":"定义","points":["函数值存在","极限等于函数值"]}]},ensure_ascii=False)
            else:
                answer = "**先看函数在这一点有没有定义。**\n\n再检查左右极限是否存在且相等，最后比较极限与函数值。【图片 1】\n\n- 试着画一个在该点有空心圆的函数图像。\n- 只改这个点的函数值，会影响极限吗？"
            return r.fulfill(json={"model":"deepseek-flash","choices":[{"message":{"content":answer}}]})
        return route_request(r)
    ctx.route("**/*",route)
    p = ctx.new_page()
    p.set_default_timeout(6000)
    p.on("pageerror",lambda err:errors.append(str(err)))
    p.goto("http://127.0.0.1:8899/index.html")
    p.click("#guide-skip")
    p.evaluate("""async () => {
        AI.save('deepseek','sample-key','deepseek-flash',true);
        const cv=document.createElement('canvas');
        cv.width=450; cv.height=100;
        const c=cv.getContext('2d');
        c.fillStyle='white';c.fillRect(0,0,450,100);
        c.fillStyle='black';c.font='40px sans-serif';c.fillText('Continuity',20,58);
        const img=await Store.addImage(new File([await new Promise(r=>cv.toBlob(r))],'a.png',{type:'image/png'}));
        window.sampleNote=Store.createNote({blocks:[
          {type:'text',items:[{t:'text',v:'函数的连续性'},{t:'img',imageId:img},{t:'text',v:'左右极限'}]},
          {type:'image',imageId:img}
        ],canvas:{nodes:[{id:'keep',text:'旧内容',type:'text',x:0,y:0,w:160,h:70}],edges:[],copiedImageIds:[img]}});
        App.openSource(sampleNote.id);
    }""")
    p.click("#note-study")
    p.wait_for_selector(".sc-send:enabled")
    assert "2 张图片" in p.inner_text(".sc-sources summary")
    assert not p.locator(".sc-range").is_visible()
    assert p.locator(".sc-think input").is_checked()
    p.wait_for_timeout(250)
    if width == 360:
        p.screenshot(path=ROOT/"dist/chat-start.png")
    p.fill(".sc-compose textarea","我不理解连续的定义，应该先看什么？")
    p.click(".sc-send")
    p.wait_for_selector(".sc-answer")
    msg = requests[-1]["payload"]["messages"]
    ordered = msg[1]["content"]
    assert "我不理解" in ordered[-1]["text"] and "左右极限" in ordered[4]["text"]
    assert len([x for x in ordered if x["type"]=="image_url"]) == 2
    assert p.evaluate("document.querySelector('.study-chat').scrollWidth<=innerWidth")
    p.fill(".sc-compose textarea","再举一个反例")
    p.click(".sc-send")
    p.wait_for_selector(".sc-answer:nth-of-type(2)")
    assert [m["role"] for m in requests[-1]["payload"]["messages"]] == ["system","user","assistant","user"]
    if width == 360:
        p.screenshot(path=ROOT/"dist/chat-response.png")
    p.get_by_text("画布草稿",exact=True).last.click()
    p.click("#modal-actions .primary")
    p.wait_for_selector(".sc-map")
    assert p.evaluate("sampleNote.canvas.nodes.length===1")
    p.get_by_text("添加到画布",exact=True).click()
    p.wait_for_selector(".study-chat",state="detached")
    p.wait_for_function("App.inlineBoard && App.inlineBoard.nodes.length===5")
    assert p.evaluate("sampleNote.canvas.nodes[0].id==='keep' && sampleNote.canvas.edges.length===3")
    p.click("[data-ic=clear]")
    p.click("#modal-actions button:first-child")
    assert p.evaluate("sampleNote.canvas.nodes.length===5")
    p.click("[data-ic=clear]")
    p.click("#modal-actions .primary")
    p.wait_for_function("sampleNote.canvas.nodes.length===0")
    p.click("#note-back")
    p.wait_for_selector("#sheet-note",state="hidden")
    p.evaluate("App.openSource(sampleNote.id)")
    p.wait_for_function("App.inlineBoard!==null")
    p.wait_for_timeout(210)
    assert p.evaluate("sampleNote.imageIds.length===2 && !sampleNote.canvas.nodes.length && !sampleNote.canvas.edges.length")
    p.click("[data-ic=full]")
    p.wait_for_function("App.board!==null")
    p.evaluate("App.board.addTextNode('待清空')")
    p.click("#canvas-menu")
    p.get_by_text("清空画布",exact=True).click()
    p.click("#modal-actions .primary")
    p.wait_for_function("!sampleNote.canvas.nodes.length")
    p.click("#canvas-back")
    p.wait_for_selector("#sheet-note:not(.hidden)")
    p.evaluate("""() => {
      AI.save('deepseek','sample-key','deepseek-v4-pro',true);
      window.ocrCalls=0;
      OCR.image=async()=>{ocrCalls++;return '图片识别结果'};
    }""")
    p.click("#note-study")
    p.click(".sc-send")
    p.wait_for_selector(".sc-answer")
    assert p.evaluate("ocrCalls===2")
    text = requests[-1]["payload"]["messages"][1]["content"]
    assert isinstance(text,str) and text.count("图片识别结果")==2
    p.click(".sc-back")
    p.wait_for_selector(".study-chat",state="detached")
    assert not errors, errors
    print("Chat, images, OCR fallback, draft, two clear paths passed", width)
    ctx.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome",headless=True)
        for width in [360,1280]:
            run(browser,width)
        browser.close()
