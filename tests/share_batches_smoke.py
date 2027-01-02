"""Share a 20-page synthetic note without sending anything to real apps."""
from study_smoke import route_request, sync_playwright


def run(browser):
    ctx = browser.new_context(viewport={'width':320, 'height':720}, has_touch=True,
                              is_mobile=True, service_workers='block')
    ctx.route('**/*', route_request)
    p = ctx.new_page()
    p.set_default_timeout(15000)
    errors = []
    p.on('pageerror', lambda error: errors.append(str(error)))
    p.goto('http://127.0.0.1:8899/index.html')
    p.tap('#guide-skip')
    p.evaluate(r"""async()=>{
      // A tall image takes ten pages. Two copies exercise the boundary between batches.
      const c = document.createElement('canvas');
      c.width=200; c.height=14500;
      const g=c.getContext('2d');
      g.fillStyle='white'; g.fillRect(0,0,c.width,c.height);
      g.fillStyle='#178459'; g.font='16px sans-serif';
      for (let y=35; y<c.height; y+=60) g.fillText('第 '+y+' 行 · 图文分享', 20,y);
      const id=await Store.addImage(await new Promise(r=>c.toBlob(r)));
      window.note=Store.createNote({imageIds:[id,id]});
      window.sent=[];
      let current=[], partial='';
      function append(part,last) {
        if (part.length>65536) throw Error('oversized chunk');
        partial+=part;
        if (last) {current.push(partial); partial='';}
        return true;
      }
      window.RuibuExport={
        resetShare(){current=[];partial='';},shareChunk:append,sharePdfChunk:append,
        shareImages(){sent.push(current);return true;}
      };
      NoteShare.open(note);
    }""")
    status = p.locator('.share-preview [role=status]')
    send = '#modal-actions .primary'
    prev, nxt = '.share-batches button:first-child', '.share-batches button:last-child'
    pdf = '.share-format button:last-child'
    pictures = '.share-format button:first-child'

    def batch(start, end):
        count = end-start+1
        p.wait_for_selector('.share-batches')
        assert f'第 {start}–{end} 张' in status.inner_text(), status.inner_text()
        assert p.locator('.share-pages img').count() == count
        assert p.locator(prev).is_disabled() == (start == 1)
        assert p.locator(nxt).is_disabled() == (end == 20)
        assert p.locator('.share-preview').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        p.tap(send)
        assert p.evaluate('sent.at(-1).length') == count
        assert p.locator('.share-preview').is_visible()

    batch(1,9)
    p.tap(nxt)
    batch(10,18)
    thumb = p.locator('.share-pages img').first
    assert thumb.evaluate('async img=>{await img.decode();return img.naturalWidth}') == 900
    thumb.tap()
    p.wait_for_selector('.iv-page-ready img')
    assert p.locator('.iv-page-ready img').first.evaluate('img=>img.naturalWidth') == 1800
    p.evaluate('window.__ruibuBack()')
    p.wait_for_selector('.img-viewer',state='detached')
    assert '10–18' in status.inner_text()
    p.tap(prev)
    batch(1,9)
    assert p.evaluate('sent[0].join()===sent[2].join()')
    p.tap(nxt)
    p.tap(nxt)
    batch(19,20)
    p.tap(pdf)
    assert '20 页' in status.inner_text()
    p.tap(pictures)
    assert '19–20' in status.inner_text()
    p.tap(pdf)
    p.tap(send)
    p.wait_for_function('sent.length===5')
    assert p.evaluate("""async()=>{
      const bytes = atob(sent[4][0]);
      const pages = [...sent[0],...sent[1],...sent[3]];
      if (sent[4].length!==1 || new Set(pages).size!==20) return false;
      let offset=0;
      for (const page of pages) {
        const jpeg=atob(page), pos=bytes.indexOf(jpeg,offset);
        if (pos<0) return false;
        offset=pos+jpeg.length;
      }
      const pdfjs=await import('./vendor/pdfjs/pdf.min.js');
      pdfjs.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdfjs/pdf.worker.min.js',location.href).href;
      const task=pdfjs.getDocument({data:Uint8Array.from(bytes,x=>x.charCodeAt(0))});
      const doc=await task.promise;
      if(doc.numPages!==20) return false;
      for(const number of [1,9,10,19,20]) {
        const page=await doc.getPage(number), viewport=page.getViewport({scale:0.2});
        const c=document.createElement('canvas');
        c.width=viewport.width;c.height=viewport.height;
        const g=c.getContext('2d');
        await page.render({canvasContext:g,viewport}).promise;
        if (!g.getImageData(0,0,c.width,c.height).data.some(v=>v<128)) return false;
      }
      await task.destroy();
      return true;
    }""")
    p.evaluate("""()=>{
      delete window.RuibuExport;
      window.attempts=[];
      Object.defineProperty(navigator,'canShare',{value:({files})=>files.length<=9});
      Object.defineProperty(navigator,'share',{value:async({files})=>{
        attempts.push(files.map(f=>f.name));
        if(attempts.length===1)throw new DOMException('cancel','AbortError');
      }});
      NoteShare.open(note);
    }""")
    p.wait_for_selector('.share-batches')
    p.tap(send)
    assert '1–9' in status.inner_text()
    p.tap(send)
    p.tap(nxt)
    p.tap(send)
    p.tap(nxt)
    p.tap(send)
    p.tap(pdf)
    p.tap(send)
    attempts=p.evaluate('attempts')
    assert attempts[0]==attempts[1]
    assert [len(f) for f in attempts]==[9,9,9,2,1]
    assert [n[-6:] for group in attempts[1:4] for n in group]==[f'{i:02}.jpg' for i in range(1,21)]
    assert attempts[-1][0].endswith('.pdf')
    assert not errors, errors
    ctx.close()
    print('20 JPEG pages in 9+9+2, cancel/retry, ordered PDF and PDF.js rendering passed')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        run(browser)
        browser.close()
