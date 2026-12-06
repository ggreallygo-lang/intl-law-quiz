/*
 * rich-text.js — 安全受控的轻量文本/Markdown 渲染器（UMD：浏览器 + Node 单测通用）
 *
 * 设计红线：
 *   1. 先剥离围栏代码块 (```...```) 与行内代码 (`...`) 存为占位符，并转义其内部 HTML；
 *   2. 再对剩余正文做全量 HTML 转义（防 XSS）；
 *   3. 仅对转义后的纯文本安全子集（**加粗**）做替换，绝不误伤代码块或 Python 的 **kwargs / 2 ** 3；
 *   4. 最后还原代码占位符。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RichText = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function trimFenceNewlines(code) {
    return String(code || '').replace(/^\n/, '').replace(/\n$/, '');
  }

  /**
   * 渲染受控富文本：支持 ```...``` 代码块、`inline` 行内代码与严格边界的 **加粗**。
   * @param {string} raw
   * @param {object} [opts]
   * @param {boolean} [opts.inline] 是否纯行内模式（默认 false；即使 false 也采用换行 <br> 与块级 <pre>，兼容 span/div 容器）
   * @returns {string} HTML 字符串
   */
  function render(raw, opts) {
    if (raw == null) return '';
    const inlineOnly = !!(opts && opts.inline);
    // 清理可能与占位符冲突的 NUL 字符，统一换行
    let s = String(raw).replace(/\u0000/g, '').replace(/\r\n/g, '\n');
    if (!s) return '';

    const tokens = [];
    function putToken(html, isBlock) {
      const idx = tokens.length;
      tokens.push({ html: html, isBlock: !!isBlock });
      return '\u0000RT_' + idx + '\u0000';
    }

    // 1. 提取围栏代码块 ```lang\n...\n```（允许未闭合时兜底不崩溃，仅正常匹配成对围栏）
    if (!inlineOnly) {
      s = s.replace(/```([A-Za-z0-9_-]*)[ \t]*\n?([\s\S]*?)```/g, function (_m, lang, code) {
        const cls = lang ? 'rt-pre lang-' + esc(lang) : 'rt-pre';
        const html = '<pre class="' + cls + '"><code>' + esc(trimFenceNewlines(code)) + '</code></pre>';
        return putToken(html, true);
      });
    }

    // 2. 提取行内代码 `...`（支持多行内不含反引号的短代码片）
    s = s.replace(/`([^`\n]+)`/g, function (_m, code) {
      return putToken('<code class="rt-code">' + esc(code) + '</code>', false);
    });

    // 3. 全量 HTML 转义剩余普通文本（彻底封堵 XSS）
    s = esc(s);

    // 4. 严格边界的 **加粗**（排除 `a ** 2 + b ** 3`、`def f(**a, **b)`、`f(**a,**b)` 等误伤）
    s = s.replace(/(?<![A-Za-z0-9_])\*\*(?!\s)([^\n*][^\n]*?)(?<!\s)\*\*(?![A-Za-z0-9_])/g, function (_m, inner) {
      return '<strong>' + inner + '</strong>';
    });

    // 5. 紧凑折叠代码块前后多余换行，并把普通换行转为 <br>
    s = s.replace(/\n*(\u0000RT_\d+\u0000)\n*/g, function (_m, marker) {
      const id = Number(marker.slice(4, -1));
      if (tokens[id] && tokens[id].isBlock) return marker;
      return _m;
    });
    s = s.replace(/\n/g, '<br>');

    // 6. 还原占位符
    s = s.replace(/\u0000RT_(\d+)\u0000/g, function (_m, idx) {
      const t = tokens[Number(idx)];
      return t ? t.html : '';
    });

    return s;
  }

  function renderInline(raw) {
    return render(raw, { inline: true });
  }

  return {
    esc: esc,
    render: render,
    renderInline: renderInline
  };
});
