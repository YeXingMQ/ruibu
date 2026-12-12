"""Offline smoke test with synthetic statements. Requires Playwright and Chrome."""
import base64
import io
import json
from pathlib import Path
from urllib.parse import urlsplit
import zipfile
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent


def serve(route):
    path = urlsplit(route.request.url).path
    if path == "/":
        return route.fulfill(content_type="text/html;charset=utf-8", body='<script src="/js/bill-import.js"></script>')
    if path in ("/js/bill-import.js", "/vendor/fflate/fflate.js"):
        return route.fulfill(path=ROOT / path[1:], content_type="application/javascript")
    route.abort()


def workbook():
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        headings = ["交易时间", "交易类型", "收/支", "金额(元)", "当前状态", "交易单号"]
        strings = "".join("<si><t>" + v + "</t></si>" for v in headings)
        z.writestr("xl/sharedStrings.xml", '<sst xmlns="urn:x">' + strings + "</sst>")
        cells = "".join(f'<c r="{c}1" t="s"><v>{i}</v></c>' for i,c in enumerate("ABDFGH"))
        z.writestr("xl/worksheets/sheet1.xml", f'''<worksheet xmlns="urn:x"><sheetData>
        <row>{cells}</row><row><c r="A2"><v>45292.25</v></c>
        <c r="B2" t="inlineStr"><is><t>转账</t></is></c>
        <c r="D2" t="inlineStr"><is><t>收入</t></is></c><c r="F2"><v>123.4</v></c>
        <c r="G2" t="inlineStr"><is><t>已收款</t></is></c>
        <c r="H2" t="inlineStr"><is><t>secret-order</t></is></c></row>
        </sheetData></worksheet>''')
    return out.getvalue()


def run(browser):
    page = browser.new_page()
    page.route("**/*", serve)
    page.goto("http://127.0.0.1:8899/")

    def parse(name, data):
        return page.evaluate("""async ([name, b64]) => {
            const file = new File([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],name);
            try {return await BillImport.parse(file)} catch(e) {return e.message}
        }""", [name, base64.b64encode(data).decode()])

    sample = ('导出说明\r\n交易时间,交易分类,收/支,金额,交易状态,交易订单号,交易对方,备注\r\n'
              '2026/9/8 10:20,餐饮美食,支出,"1,234.50",交易成功,secret-order,secret-party,"secret,\r\nabc"\r\n'
              '2026/9/8,餐饮美食,支出,1,交易成功,secret-order,secret-party,\r\n'
              '2026/9/9,退款,收入,10,交易成功,1,,\r\n'
              '2026/9/9,购物,支出,1.00,交易关闭,2,,\r\n'
              '2026/9/9,购物,不计收支,1.00,交易成功,3,,\r\n'
              '2026/2/30,购物,支出,1.00,交易成功,4,,\r\n')
    result = parse("pay.csv", sample.encode("gb18030"))
    assert result == parse("other.csv", sample.encode("utf-8-sig"))
    assert result["skipped"] == 5 and len(result["rows"]) == 1, result
    row = result["rows"][0]
    assert row["date"] == "2026-09-08" and row["cents"] == 123450 and row["kind"] == "out"
    assert row["source"] == "支付宝" and len(row["id"]) == 64
    wx = parse("sample.xlsx", workbook())["rows"][0]
    assert wx["date"] == "2024-01-01" and wx["cents"] == 12340 and wx["kind"] == "in"
    assert wx["source"] == "微信" and wx["id"] != row["id"]
    assert "secret" not in json.dumps([result, wx])
    assert "账单" in parse("bad.csv", b"invalid,head")
    assert "XLSX" in parse("bad.xlsx", b"invalid")
    print("Offline bill import tests passed")


if __name__ == "__main__":
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome", headless=True)
        run(chrome)
        chrome.close()
