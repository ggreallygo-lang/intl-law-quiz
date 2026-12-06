/* 受控 Markdown 渲染：仅渲染本地课程正文；链接仅允许官方 http(s) 来源。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MarkdownLite = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function esc(value) {
    return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function inline(value) {
    let out = esc(value);
    const links = [];
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
      links.push('<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>');
      return '\u0000' + (links.length - 1) + '\u0000';
    });
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return out.replace(/\u0000(\d+)\u0000/g, (_, i) => links[Number(i)]);
  }
  function render(markdown) {
    const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    const html = [];
    let paragraph = [], list = false;
    function flushParagraph() {
      if (paragraph.length) html.push('<p>' + paragraph.map(inline).join('<br>') + '</p>');
      paragraph = [];
    }
    function closeList() { if (list) html.push('</ul>'); list = false; }
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || /^---+$/.test(line)) { flushParagraph(); closeList(); continue; }
      const heading = line.match(/^(#{1,4})\s+(.+)$/);
      if (heading) {
        flushParagraph(); closeList();
        const level = Math.min(heading[1].length + 1, 5);
        html.push('<h' + level + '>' + inline(heading[2]) + '</h' + level + '>');
        continue;
      }
      if (/^\|/.test(line) && i + 1 < lines.length && /^\|\s*:?-+/.test(lines[i + 1].trim())) {
        flushParagraph(); closeList();
        const rows = [];
        const cells = s => {
          const body = s.trim().replace(/^\|/, '').replace(/\|$/, '');
          const out = [];
          let cur = '';
          for (let k = 0; k < body.length; k++) {
            const ch = body[k];
            if (ch === '\\' && body[k + 1] === '|') { cur += '|'; k++; }
            else if (ch === '|') { out.push(cur.trim()); cur = ''; }
            else cur += ch;
          }
          out.push(cur.trim());
          return out;
        };
        const headers = cells(line);
        i += 2;
        while (i < lines.length && /^\|/.test(lines[i].trim())) { rows.push(cells(lines[i])); i++; }
        i--;
        html.push('<div class="md-table-wrap"><table><thead><tr>' + headers.map(c => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>');
        rows.forEach(row => html.push('<tr>' + headers.map((_, col) => '<td>' + inline(row[col] || '') + '</td>').join('') + '</tr>'));
        html.push('</tbody></table></div>');
        continue;
      }
      const item = line.match(/^(?:[-*]|\d+\.)\s+(.+)$/);
      if (item) {
        flushParagraph();
        if (!list) { html.push('<ul>'); list = true; }
        html.push('<li>' + inline(item[1]) + '</li>');
        continue;
      }
      if (line.startsWith('>')) {
        flushParagraph(); closeList();
        html.push('<blockquote>' + inline(line.replace(/^>\s?/, '')) + '</blockquote>');
      } else paragraph.push(line);
    }
    flushParagraph(); closeList();
    return html.join('');
  }
  return { render };
});
