/* =========================================================
 * render.js —— 极简富文本渲染
 *  · **粗体**
 *  · #标签（行内高亮，不吞掉原文）
 *  · - 列表 / 1. 列表
 *  · 数学公式：$$…$$、$…$，以及「裸写的 LaTeX」\dfrac{dy}{dx}
 * 依赖：vendor/katex（离线，缺了会优雅降级成原文）
 * ========================================================= */
(function (global) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function hasKatex() {
    return !!(global.katex && global.katex.renderToString);
  }

  function renderMath(tex, display) {
    if (!hasKatex()) return esc(tex);
    try {
      return global.katex.renderToString(tex, {
        displayMode: !!display,
        throwOnError: false,
        strict: 'ignore',
        output: 'html'
      });
    } catch (e) {
      return esc(tex);
    }
  }

  /* 从 pos 开始吃掉 {…} 组（支持嵌套一层）与 ^ _ 参数，返回结束位置 */
  function consumeArgs(s, pos) {
    var i = pos;
    var guard = 0;
    while (i < s.length && guard++ < 12) {
      var c = s[i];
      if (c === '{') {
        var depth = 0, j = i;
        for (; j < s.length; j++) {
          if (s[j] === '{') depth++;
          else if (s[j] === '}') { depth--; if (depth === 0) { j++; break; } }
        }
        if (depth !== 0) return i;
        i = j;
      } else if (c === '^' || c === '_') {
        i++;
        if (s[i] === '{') continue;
        i += 1;
      } else if (c === ' ') {
        // 名字后面直接跟空格就结束（\cdot 这类零参命令）
        break;
      } else {
        break;
      }
    }
    return i;
  }

  /* 把「裸写的 LaTeX」切成公式 token：
     例如 "1. 一阶导数写成 \dfrac{dy}{dx}" */
  function splitBareMath(text) {
    var out = [];
    var buf = '';
    var i = 0;
    while (i < text.length) {
      var c = text[i];
      if (c === '\\' && /[a-zA-Z]/.test(text[i + 1] || '')) {
        var m = /^\\[a-zA-Z]+/.exec(text.slice(i));
        if (m) {
          var end = consumeArgs(text, i + m[0].length);
          if (end > i + m[0].length) {
            if (buf) { out.push({ t: 'text', v: buf }); buf = ''; }
            out.push({ t: 'math', v: text.slice(i, end) });
            i = end;
            continue;
          }
        }
      }
      buf += c;
      i++;
    }
    if (buf) out.push({ t: 'text', v: buf });
    return out;
  }

  /* 先把 $…$ / $$…$$ 抽出来，再处理裸 LaTeX */
  function tokenize(text) {
    var tokens = [];
    var re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
    var last = 0, m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) tokens = tokens.concat(splitBareMath(text.slice(last, m.index)));
      tokens.push({ t: 'math', v: (m[1] !== undefined ? m[1] : m[2]), display: m[1] !== undefined, raw: m[0] });
      last = m.index + m[0].length;
    }
    if (last < text.length) tokens = tokens.concat(splitBareMath(text.slice(last)));
    return tokens;
  }

  // 先解析整行，再把显示文字映射回原文。高亮边界可以在粗体、列表或公式内部。
  function inlineText(str, offset, part) {
    var re = /\*\*([^*]+)\*\*|#[^\s#，。,.!?、:：;；()（）\[\]【】<>]+/g;
    var last = 0, html = '', m;
    while ((m = re.exec(str))) {
      html += part(str.slice(last, m.index), offset + last);
      if (m[1]) {
        html += '<strong>' + inlineText(m[1], offset + m.index + 2, part) + '</strong>';
      } else {
        html += '<span class="inline-tag">' + part(m[0], offset + m.index) + '</span>';
      }
      last = re.lastIndex;
    }
    return html + part(str.slice(last), offset + last);
  }

  /** 渲染一段文字（可含换行）为 HTML */
  function inline(text, part, lineBreak) {
    if (!text) return '';
    part = part || function (raw, offset, math) { return math || esc(raw); };
    var pos = 0;
    return String(text).split('\n').map(function (line) {
      var m = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/.exec(line);
      var body = m ? m[3] : line;
      var mark = m ? part(m[2], pos + m[1].length) : '';
      var offset = pos + line.length - body.length;
      pos += line.length + 1;
      var inner = '';
      tokenize(body).forEach(function (tk) {
        var raw = tk.raw || tk.v;
        if (tk.t === 'math') inner += part(raw, offset, renderMath(tk.v, tk.display));
        else inner += inlineText(raw, offset, part);
        offset += raw.length;
      });
      var br = pos > text.length ? '' : lineBreak ? lineBreak(pos - 1) : '<br>';
      if (!mark) return inner + br;
      return '<span class="md-li"><span class="md-li-mark">' + mark + '</span>' + inner + '</span>' + br;
    }).join('');
  }

  function foldButton(id, open, preview) {
    return preview ? '<span class="fold-preview">已折叠</span>' :
      '<button class="note-fold" type="button" data-fold="' + esc(id) +
      '" aria-expanded="' + !!open + '" aria-label="' + (open ? '收起内容' : '展开内容') +
      '">' + (open ? '▾ 收起' : '▸ 展开') + '</button>';
  }

  function richText(items, first, end, expanded, preview) {
    var text = items.slice(first, end).map(function (it) { return it.v; }).join('');
    var index = first, base = 0;
    var previousFold = first && items[first - 1].fold;
    function part(raw, offset, math, br) {
      var stop = offset + raw.length, html = '';
      while (offset < stop) {
        while (index + 1 < end && base + items[index].v.length <= offset) {
          base += items[index++].v.length;
        }
        var item = items[index];
        var next = math ? stop : Math.min(stop, base + item.v.length);
        var open = expanded && expanded.has(item.fold);
        if (item.fold && previousFold !== item.fold) {
          html += foldButton(item.fold, open, preview);
        }
        previousFold = item.fold;
        if (item.fold && !open) { offset = next; continue; }
        if (br) return html + '<br>';
        var tag = item.highlight ? 'mark' : 'span';
        var cls = (item.highlight ? 'note-highlight' : '') + (item.strike ? ' note-strike' : '') +
          (open ? ' fold-content' : '');
        html += '<' + tag + (cls ? ' class="' + cls.trim() + '"' : '') +
          ' data-drop-item="' + index + '" data-offset="' + (offset - base) + '"' +
          (math ? ' data-math-length="' + raw.length + '"' : '') + '>' +
          (math || esc(text.slice(offset, next))) + '</' + tag + '>';
        offset = next;
      }
      return html;
    }
    return inline(text, part, function (offset) { return part('\n', offset, null, true); });
  }

  /** 纯文本预览：去掉标记，用于卡片摘要 */
  function plain(text, max) {
    var s = String(text || '')
      .replace(/\$\$([\s\S]+?)\$\$/g, ' $1 ')
      .replace(/\$([^$\n]+?)\$/g, ' $1 ')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (max && s.length > max) s = s.slice(0, max) + '…';
    return s;
  }

  /** 卡片摘要：把 LaTeX 命令换成可读的近似写法 */
  function prettyPlain(text, max) {
    var s = plain(text, 0)
      .replace(/\\dfrac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)')
      .replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)')
      .replace(/\\[a-zA-Z]+/g, '')
      .replace(/[{}]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (max && s.length > max) s = s.slice(0, max) + '…';
    return s;
  }

  /** 渲染一个文字块：文字（含 markdown/公式）+ 行内图片 + 行内标签板块 */
  function rich(items, expanded, preview) {
    if (!items || !items.length) return '';
    var html = '', ordinal = -1;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it) continue;
      if (it.t === 'text') {
        var first = i;
        while (items[i + 1] && items[i + 1].t === 'text') i++;
        html += richText(items, first, i + 1, expanded, preview);
        continue;
      }
      if (it.t === 'img') ordinal++;
      if (it.fold) {
        var open = expanded && expanded.has(it.fold);
        if (!i || it.fold !== items[i-1].fold) html += foldButton(it.fold, open, preview);
        if (!open) continue;
      }
      if (it.t === 'tag') {
        html += '<span class="inline-tag" data-drop-item="' + i + '" data-tag="' + esc(it.v) + '">#' + esc(it.v) + '</span>';
        continue;
      }
      if (it.t === 'img') {
        if (preview) continue;
        var src = (global.Store && global.Store.getThumbnail) ? global.Store.getThumbnail(it.imageId) : '';
        html += '<span class="inline-img' + (it.highlight ? ' image-highlight' : '') + '" data-ordinal="' + ordinal + '" data-turns="' + (it.turns & 3) + '" data-drop-item="' + i + '" data-iid="' + esc(it.imageId) + '">' +
          '<img src="' + esc(src) + '" draggable="false" alt=""></span>';
      }
    }
    return html;
  }

  global.RUIBU = {
    esc: esc,
    inline: inline,
    rich: rich,
    foldButton: foldButton,
    plain: plain,
    prettyPlain: prettyPlain,
    hasKatex: hasKatex
  };
})(window);
