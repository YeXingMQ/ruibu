import { common } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';
import { util } from '@kit.ArkTS';
import { fileIo, picker } from '@kit.CoreFileKit';
import { rcp } from '@kit.RemoteCommunicationKit';

interface AIRequest {
  provider: string;
  key: string;
  payload: Object;
}

interface AIResponse {
  status: number;
  body: string;
}

interface ExportRequest {
  name: string;
  content: string;
}

export class MobileBridge {
  private context: common.UIAbilityContext;
  private web: webview.WebviewController;
  private endpoints: Record<string, string>;

  constructor(context: common.UIAbilityContext, web: webview.WebviewController) {
    this.context = context;
    this.web = web;
    const bytes = context.resourceManager.getRawFileContentSync('web/ai-endpoints.json');
    this.endpoints = JSON.parse(util.TextDecoder.create('utf-8').decodeToString(bytes)) as Record<string, string>;
  }

  request(id: string, action: string, raw: string): void {
    this.dispatch(action, raw).then((value: AIResponse | boolean) => {
      this.reply(id, value, '');
    }).catch(() => {
      this.reply(id, false, '系统操作失败');
    });
  }

  private reply(id: string, value: AIResponse | boolean, error: string): void {
    const script = 'window.__ruibuNativeReply?.(' + JSON.stringify(id) + ',' +
      JSON.stringify(value) + ',' + JSON.stringify(error) + ')';
    this.web.runJavaScript(script).catch(() => {});
  }

  private async dispatch(action: string, raw: string): Promise<AIResponse | boolean> {
    switch (action) {
      case 'ai': return this.sendAI(raw);
      case 'export': return this.exportFile(raw);
      default: throw new Error('Unknown action');
    }
  }

  private async sendAI(raw: string): Promise<AIResponse> {
    if (raw.length > 12 * 1024 * 1024) throw new Error('Request too large');
    const data = JSON.parse(raw) as AIRequest;
    const endpoint = this.endpoints[data.provider];
    if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') ||
      typeof data.key !== 'string' || !data.key || /[\x00-\x1f\x7f]/.test(data.key) || !data.payload) {
      throw new Error('Invalid AI request');
    }
    const headers: rcp.RequestHeaders = { 'Content-Type': 'application/json' };
    if (data.provider === 'anthropic') {
      headers['x-api-key'] = data.key;
      headers['anthropic-version'] = '2023-06-01';
    } else {
      headers['Authorization'] = 'Bearer ' + data.key;
    }
    const session = rcp.createSession({
      requestConfiguration: { transfer: { autoRedirect: false, timeout: { connectMs: 15000, transferMs: 120000 } } }
    });
    try {
      const request = new rcp.Request(endpoint, 'POST', headers, JSON.stringify(data.payload));
      const response = await session.fetch(request);
      return { status: response.statusCode, body: response.toString() ?? '' };
    } finally {
      session.close();
    }
  }

  private async exportFile(raw: string): Promise<boolean> {
    const data = JSON.parse(raw) as ExportRequest;
    const options = new picker.DocumentSaveOptions();
    options.newFileNames = [data.name.replace(/[\\/:*?"<>|]/g, '_')];
    const paths = await new picker.DocumentViewPicker(this.context).save(options);
    if (!paths.length) return false;
    const file = await fileIo.open(paths[0], fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC);
    try {
      const bytes = util.TextEncoder.create('utf-8').encodeInto(data.content);
      let offset = 0;
      while (offset < bytes.byteLength) {
        const written = await fileIo.write(file.fd, bytes.buffer.slice(bytes.byteOffset + offset,
          bytes.byteOffset + bytes.byteLength));
        if (written <= 0) throw new Error('File write failed');
        offset += written;
      }
      return true;
    } finally {
      await fileIo.close(file);
    }
  }
}
