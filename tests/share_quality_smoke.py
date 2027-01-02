"""Check fine strokes in a real exported JPEG and a single-page PDF."""
import base64
from study_smoke import route_request, sync_playwright


def sample(p):
    p.goto('http://127.0.0.1:8899/index.html')
    p.tap('#guide-skip')
    p.evaluate("""async()=>{
      const c=document.createElement('canvas');
      c.width=1600; c.height=320;
      const g=c.getContext('2d');
      g.fillStyle='white'; g.fillRect(0,0,c.width,c.height);
      g.fillStyle='#222'; g.font='22px sans-serif';
      g.fillText('第 12 课   课堂笔记与复习要点   2027.01.02',20,46);
      g.font='18px sans-serif';
      g.fillText('细节检查   0.0125 mm   1234567890   晴、睛、清、情',20,86);
      g.fillStyle='black';
      for(let x=20;x<420;x+=2) g.fillRect(x,110,1,30);
      const id=await Store.addImage(await new Promise(r=>c.toBlob(r)));
      NoteShare.open(Store.createNote({imageIds:[id]}));
    }""")
    p.wait_for_selector('.share-pages img')
    return p.locator('.share-pages img').evaluate("""async img=>{
      await img.decode();
      const c=document.createElement('canvas');
      c.width=1600; c.height=320;
      const g=c.getContext('2d');
      const ratio=img.naturalWidth/900;
      const margin=ratio===2?50:56;
      g.drawImage(img,margin*ratio,146*ratio,(900-2*margin)*ratio,
        (900-2*margin)*ratio/5,0,0,c.width,c.height);
      const row=g.getImageData(30,122,360,1).data;
      let contrast=0;
      for(let i=0;i<row.length;i+=8) contrast+=Math.abs(row[i]-row[i+4]);
      return {width:img.naturalWidth,contrast:contrast/180,url:img.src};
    }""")


def run(browser):
    ctx=browser.new_context(viewport={'width':320,'height':720},has_touch=True,
                            is_mobile=True,service_workers='block')
    ctx.route('**/*',route_request)
    p=ctx.new_page()
    p.set_default_timeout(10000)
    errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.add_init_script("Object.defineProperty(navigator,'share',{value:undefined})")
    hd=sample(p)
    assert hd['width']==1800 and hd['contrast']>220, hd['contrast']
    p.tap('.share-pages img')
    p.wait_for_selector('.iv-page-ready img')
    assert p.locator('.iv-page-ready img').first.evaluate('e=>e.naturalWidth')==1800
    p.tap('.iv-close')
    p.wait_for_selector('.img-viewer',state='detached')
    assert p.locator('.share-preview').is_visible()
    p.tap('.share-format button:last-child')
    for quality,width in [('compact',900),('hd',1800)]:
        p.select_option('.share-quality select',quality)
        p.wait_for_function("w=>document.querySelector('.share-pages img')?.naturalWidth===w",arg=width)
        assert p.locator('.share-format button:last-child').get_attribute('aria-pressed')=='true'
    with p.expect_download() as download:
        p.tap('#modal-actions .primary')
    pdf=download.value.path().read_bytes()
    assert pdf.startswith(b'%PDF-') and b'/Width 1800 ' in pdf and b'/Count 1 ' in pdf
    assert base64.b64decode(hd['url'].split(',')[1]) in pdf
    assert not errors,errors
    ctx.close()
    print('HD preview, zoom, compact mode and intact single-page PDF passed. Contrast',hd['contrast'])


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True)
        run(browser)
        browser.close()
