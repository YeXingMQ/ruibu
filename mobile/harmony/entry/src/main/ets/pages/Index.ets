import { common } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';
import { MobileBridge } from '../web/MobileBridge';

const origin = 'https://ruibu.invalid';
const contentTypes: Record<string, string> = {
  'html': 'text/html',
  'js': 'application/javascript',
  'css': 'text/css',
  'json': 'application/json',
  'png': 'image/png',
  'svg': 'image/svg+xml',
  'woff2': 'font/woff2',
  'woff': 'font/woff',
  'ttf': 'font/ttf'
};

@Entry
@Component
struct Index {
  private controller = new webview.WebviewController();
  private context = this.getUIContext().getHostContext() as common.UIAbilityContext;
  private bridge = new MobileBridge(this.context, this.controller);

  private serve(url: string): WebResourceResponse {
    const response = new WebResourceResponse();
    const path = url.startsWith(origin + '/') ? url.substring(origin.length + 1).split('?')[0] : '';
    const mime = contentTypes[path.substring(path.lastIndexOf('.') + 1)];
    try {
      if (!mime || !/^[A-Za-z0-9_./-]+$/.test(path) || path.split('/').includes('..')) {
        throw new Error('Unknown resource');
      }
      const bytes = this.context.resourceManager.getRawFileContentSync('web/' + path);
      response.setResponseData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      response.setResponseMimeType(mime);
      if (mime.startsWith('text/') || mime === 'application/javascript' || mime === 'application/json') {
        response.setResponseEncoding('utf-8');
      }
      response.setResponseCode(200);
      response.setReasonMessage('OK');
    } catch (_) {
      response.setResponseCode(404);
      response.setReasonMessage('Not Found');
      response.setResponseMimeType('text/plain');
      response.setResponseData('Not Found');
    }
    return response;
  }

  onBackPress(): boolean {
    this.controller.runJavaScript("window.__ruibuBack?.() || ''").then((result: string) => {
      if (!result || result === '""') this.context.terminateSelf().catch(() => {});
    }).catch(() => {});
    return true;
  }

  build() {
    Column() {
      Web({ src: origin + '/index.html', controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(false)
        .javaScriptProxy({ object: this.bridge, name: 'RuibuHarmony', methodList: ['request'], controller: this.controller })
        .onOverrideUrlLoading((event) => event !== undefined && !event.getRequestUrl().startsWith(origin + '/'))
        .onInterceptRequest((event) => {
          const url = event?.request.getRequestUrl() ?? '';
          if (url.startsWith('data:') || url.startsWith('blob:')) return null;
          return this.serve(url);
        })
        .width('100%')
        .layoutWeight(1)
    }
    .width('100%')
    .height('100%')
  }
}
