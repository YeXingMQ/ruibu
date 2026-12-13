(function (global) {
  'use strict';

  // 仅用作首次配置的候选值，不覆盖已保存的模型或接入点。
  var providers = {
    deepseek: { name: 'DeepSeek', model: 'deepseek-flash' },
    openai: { name: 'OpenAI · GPT', model: 'gpt-5.4-mini' },
    anthropic: { name: 'Anthropic · Claude', model: 'claude-sonnet-5-5' },
    doubao: { name: '火山方舟 · 豆包', model: 'doubao-seed-2-1-pro-260915' },
    xai: { name: 'xAI · Grok', model: 'grok-4.7' },
    qwen: { name: '通义千问 · 百炼', model: 'qwen-plus' },
    kimi: { name: '月之暗面 · Kimi', model: 'kimi-k2.5' },
    zhipu: { name: '智谱 · GLM', model: 'glm-4.5-flash' }
  };
  var AI = { providers: providers, busy: false, history: [] };
  var LS_PROFILES = 'ruibu.ai.profiles';
  var LS_PROVIDER = 'ruibu.ai.provider';
  var LS_HIST = 'ruibu.ai.history';

  function read(k, fallback) {
    try { return localStorage.getItem(k) || fallback; } catch (e) { return fallback; }
  }
  function write(k, value) {
    try { localStorage.setItem(k, value); return true; } catch (e) { return false; }
  }
  function json(k, fallback) {
    try { return JSON.parse(read(k, 'null')) || fallback; } catch (e) { return fallback; }
  }

  function active() {
    var id = read(LS_PROVIDER, 'deepseek');
    return Object.hasOwn(providers, id) ? id : 'deepseek';
  }
  function select(id) {
    if (Object.hasOwn(providers, id)) write(LS_PROVIDER, id);
  }
  function config(id) {
    id = id || active();
    var profile = json(LS_PROFILES, {})[id];
    if (!profile && id === 'deepseek') {
      var model = read('ruibu.ai.model', '');
      profile = { key: read('ruibu.ai.key', ''), model: model, thinking: !model || model === 'deepseek-reasoner' };
    }
    return {
      provider: id, key: (profile && profile.key) || '',
      model: (profile && profile.model) || providers[id].model,
      thinking: id === 'deepseek' && !!(profile && profile.thinking)
    };
  }
  function save(id, key, model, thinking) {
    if (!Object.hasOwn(providers, id)) return false;
    var profiles = json(LS_PROFILES, {});
    profiles[id] = {
      key: key.trim(), model: model.trim() || providers[id].model,
      thinking: id === 'deepseek' && (thinking === undefined ? config(id).thinking : !!thinking)
    };
    if (!write(LS_PROFILES, JSON.stringify(profiles))) return false;
    // 新配置落盘后清理旧版单独保存的密钥，避免用户清空后仍有一份副本。
    if (id === 'deepseek') {
      try {
        localStorage.removeItem('ruibu.ai.key');
        localStorage.removeItem('ruibu.ai.model');
      } catch (e) { }
    }
    return true;
  }

  function claudePayload(model, messages) {
    var system = messages.filter(function (m) { return m.role === 'system'; }).map(function (m) { return m.content; });
    var content = messages.filter(function (m) { return m.role === 'user' || m.role === 'assistant'; }).map(function (m) {
      var blocks = m.content;
      if (Array.isArray(blocks)) {
        blocks = blocks.map(function (part) {
          if (part.type === 'text') return part;
          var image = /^data:(image\/(?:jpeg|png|gif|webp));base64,([a-zA-Z0-9+/=]+)$/.exec(part.image_url && part.image_url.url || '');
          if (!image) return null;
          return { type: 'image', source: { type: 'base64', media_type: image[1], data: image[2] } };
        }).filter(Boolean);
      }
      return { role: m.role, content: blocks };
    });
    return { model: model, system: system.join('\n'), messages: content, max_tokens: 4096 };
  }

  // Both API dialects stream UTF-8 server-sent events. Display only public text
  // deltas. Do not treat an interrupted response as a finished answer.
  async function readEvents(response, provider, onText) {
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let pending = '', text = '', model = '', stop, done = false, usage;
    function event(line) {
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data) return;
      if (data === '[DONE]') { done = true; return; }
      const item = JSON.parse(data);
      if (item.error) throw Error('stream error');
      const head = item.message || item;
      if (head.model) model = head.model;
      if (head.usage) usage = {...usage,...head.usage};
      const choice = item.choices && item.choices[0];
      let delta;
      if (provider === 'anthropic') {
        if (item.type === 'message_stop') done = true;
        if (item.type === 'message_delta') stop = item.delta.stop_reason;
        if (item.type === 'content_block_delta' && item.delta.type === 'text_delta') delta = item.delta.text;
      } else if (choice) {
        if (choice.finish_reason) stop = choice.finish_reason;
        delta = choice.delta && choice.delta.content;
      }
      if (typeof delta === 'string' && delta) { text += delta; onText(text); }
    }
    try {
      while (!done) {
        const part = await reader.read();
        pending += decoder.decode(part.value,{stream:!part.done});
        const lines = pending.split('\n');
        pending = lines.pop();
        for (const line of lines) event(line);
        if (part.done) { event(pending); break; }
      }
    } finally { reader.cancel().catch(()=>{}); }
    if (!done && !stop) throw Error('incomplete stream');
    return provider === 'anthropic'
      ? {model,usage,stop_reason:stop,content:[{type:'text',text}]}
      : {model,usage,choices:[{finish_reason:stop,message:{content:text}}]};
  }

  async function requestAI(settings, payload, signal, onText) {
    var provider = settings.provider;
    if (!Object.hasOwn(providers, provider)) return { ok: false, error: '未知 AI 服务' };
    var key = (settings.key || '').trim();
    if (!key) return { ok: false, error: '先在设置里填写 ' + providers[provider].name + ' 的 API Key' };
    if (!/^[!-~]{1,4096}$/.test(key)) return { ok: false, error: '请检查 API Key 格式' };
    var request = { provider: provider, key: key };
    if (payload) request.payload = payload;
    else request.action = 'models';
    try {
      var response = await fetch('api/ai', {
        method: 'POST', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request), signal: signal
      });
      if (response.ok && onText && response.body && (response.headers.get('content-type') || '').startsWith('text/event-stream')) {
        try { return {ok:true,result:await readEvents(response,provider,onText)}; }
        catch (_) { return {ok:false,error:'回答传输中断，未保存为完整回答。请检查网络后重试。'}; }
      }
      var result = await response.json().catch(function () { return null; });
      if (response.status < 200 || response.status >= 300 || !result || result.error) {
        var errors = {
          401: 'API Key 无效或已失效', 402: '账户余额不足',
          403: '当前密钥没有访问权限，请检查服务开通和地区设置',
          404: payload ? '未找到模型，请核对模型 ID 或接入点' : '该服务未提供模型列表，请手动填写模型 ID',
          413: '请求内容过大，请减少附件或缩小范围',
          429: '请求受限，请检查额度或稍后重试',
          502: '无法连接所选 AI 服务，请检查网络或稍后重试'
        };
        var detail = result && result.error && (result.error.message || result.error);
        var message = typeof detail === 'string' && detail.split(key).join('***').slice(0, 200);
        return { ok: false, error: errors[response.status] || message || (result ? '请求失败 · HTTP ' + response.status : 'AI 服务响应格式不正确') };
      }
      return { ok: true, result: result };
    } catch (err) {
      return { ok: false, error: '无法读取 AI 响应，请检查网络和服务状态' };
    }
  }

  // 目录会混入向量、语音、图像生成等非对话模型。仅依据厂商明确返回的元数据标能力。
  function chatModel(info) {
    if (!info || typeof info.id !== 'string') return null;
    var id = info.id.trim();
    if (!id || info.lifecycle === 'retired') return null;
    if (info.domain && !/^(llm|vlm)$/i.test(info.domain)) return null;
    if (/(^|[-_.])(embeddings?|rerank(?:er)?|tts|asr|whisper|realtime|audio|moderation|transcribe|dall-e|sora|image|imagine|video|cogview|cogvideo|ocr|babbage|davinci|search-api|deep-research|codex)([-_.]|$)/i.test(id)) return null;
    var inputs = info.input_modalities, outputs = info.output_modalities;
    if (Array.isArray(outputs) && outputs.length && !outputs.includes('text')) return null;
    var label = info.display_name || info.name;
    var item = { id: id, name: typeof label === 'string' && label.trim() || id };
    var caps = info.capabilities || {};
    if (Array.isArray(inputs) && inputs.length) item.vision = inputs.includes('image');
    else if (caps.image_input && typeof caps.image_input.supported === 'boolean') item.vision = caps.image_input.supported;
    if (info.effort && Array.isArray(info.effort.supported_levels)) item.thinking = info.effort.supported_levels.length > 0;
    else if (caps.thinking && typeof caps.thinking.supported === 'boolean') item.thinking = caps.thinking.supported;
    return item;
  }

  async function listModels(settings) {
    var res = await requestAI(settings || config(), null);
    if (!res.ok) return { ok: false, models: [], error: res.error };
    var rows = res.result.data;
    if (!Array.isArray(rows)) return { ok: false, models: [], error: '未收到模型列表，请手动填写模型 ID' };
    var seen = new Set();
    var models = rows.filter(Boolean).sort(function (a, b) {
      return (Number(b.created) || 0) - (Number(a.created) || 0);
    }).map(chatModel).filter(function (item) {
      if (!item || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
    if (!models.length) return { ok: false, models: [], error: '未发现可选的对话模型，请检查权限或手动填写模型 ID' };
    return { ok: true, models: models };
  }

  async function chat(messages, settings, signal, onText) {
    settings = settings || config();
    var provider = settings.provider;
    var model = (settings.model || '').trim();
    if (!model) return { ok: false, error: '请先选择或填写模型 ID' };
    var payload = provider === 'anthropic' ? claudePayload(model, messages) : { model: model, messages: messages, stream: false };
    if (provider === 'deepseek') payload.thinking = { type: settings.thinking ? 'enabled' : 'disabled' };
    if (onText && window.ReadableStream && window.TextDecoder) payload.stream = true;
    var res = await requestAI(settings, payload, signal, onText);
    if (!res.ok) return res;
    var result = res.result;
    var first = result.choices && result.choices[0];
    var answer = provider === 'anthropic' && Array.isArray(result.content)
      ? result.content.filter(function (block) { return block.type === 'text'; }).map(function (block) { return block.text; }).join('\n')
      : first && first.message && first.message.content;
    if (typeof answer !== 'string' || !answer.trim()) return { ok: false, error: '模型没有返回文字' };
    var returned = typeof result.model === 'string' ? result.model.trim() : '';
    return {
      ok: true, text: answer.trim(), model: returned || model,
      requestedModel: model, returnedModel: returned, usage: result.usage,
      truncated: result.stop_reason === 'max_tokens' || !!(first && first.finish_reason === 'length')
    };
  }

  AI.config = config;
  AI.active = active;
  AI.select = select;
  AI.save = save;
  AI.hasKey = function () { return !!config().key; };
  AI.chat = chat;
  AI.listModels = listModels;
  AI.label = function (id, model) { return (providers[id] || providers.deepseek).name + (model ? ' · ' + model : ''); };
  AI.toNoteText = function (question, answer) { return (question ? 'Q：' + question.trim() + '\n' : '') + answer.trim(); };
  AI.loadHistory = function () {
    var history = json(LS_HIST, []);
    AI.history = Array.isArray(history) ? history : [];
  };
  AI.saveHistory = function () { write(LS_HIST, JSON.stringify(AI.history.slice(-40))); };
  AI.clearHistory = function () { AI.history = []; write(LS_HIST, '[]'); };
  global.AI = AI;
})(window);
