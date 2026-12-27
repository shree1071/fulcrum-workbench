import React from 'react';

// Minimal, dependency-free markdown renderer for chat answers. Handles the
// constructs an SRE answer actually uses: headings, bold/italic, inline and
// fenced code, lists, links, blockquotes, and tables. Everything is escaped
// first, so model output cannot inject HTML.

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(s: string): string {
  let out = escapeHtml(s);
  // code spans first so their contents are not re-formatted
  out = out.replace(/`([^`]+)`/g, '<code class="md-code">$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/(^|\s)_([^_\n]+)_(?=\s|$)/g, '$1<em>$2</em>');
  out = out.replace(
    /\[([^\]]+)\]\((https?:[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer" class="md-link">$1</a>',
  );
  return out;
}

function renderTable(lines: string[]): string {
  const rows = lines.map((l) =>
    l
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => c.trim()),
  );
  if (rows.length < 2) return lines.map((l) => `<p>${inline(l)}</p>`).join('');
  const head = rows[0];
  const body = rows.slice(2);
  const th = head.map((c) => `<th>${inline(c)}</th>`).join('');
  const trs = body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('');
  return `<table class="md-table"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`;
}

export function Markdown({
  text,
  sourceIds,
  onSource,
  onPreview,
  onLeave,
}: {
  text: string;
  sourceIds?: string[];
  onSource?: (id: string) => void;
  onPreview?: (id: string, el: HTMLElement) => void;
  onLeave?: () => void;
}) {
  const html = React.useMemo(() => {
    const lines = (text || '').replace(/\r\n/g, '\n').split('\n');
    const out: string[] = [];
    let i = 0;
    let listType: 'ul' | 'ol' | null = null;

    const closeList = () => {
      if (listType) {
        out.push(`</${listType}>`);
        listType = null;
      }
    };

    while (i < lines.length) {
      const line = lines[i];

      // fenced code
      const fence = /^```(\w*)\s*$/.exec(line);
      if (fence) {
        closeList();
        const lang = fence[1] || '';
        const buf: string[] = [];
        i++;
        while (i < lines.length && !/^```\s*$/.test(lines[i])) {
          buf.push(lines[i]);
          i++;
        }
        i++;
        out.push(
          `<pre class="md-pre"><code class="language-${escapeHtml(lang)}">${escapeHtml(buf.join('\n'))}</code></pre>`,
        );
        continue;
      }

      // table
      if (/^\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
        closeList();
        const block: string[] = [line, lines[i + 1]];
        i += 2;
        while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) {
          block.push(lines[i]);
          i++;
        }
        out.push(renderTable(block));
        continue;
      }

      const heading = /^(#{1,4})\s+(.*)$/.exec(line);
      if (heading) {
        closeList();
        const level = heading[1].length;
        out.push(`<h${level} class="md-h${level}">${inline(heading[2])}</h${level}>`);
        i++;
        continue;
      }

      if (/^>\s?/.test(line)) {
        closeList();
        out.push(`<blockquote class="md-quote">${inline(line.replace(/^>\s?/, ''))}</blockquote>`);
        i++;
        continue;
      }

      const ul = /^\s*[-*]\s+(.*)$/.exec(line);
      if (ul) {
        if (listType !== 'ul') {
          closeList();
          out.push('<ul class="md-ul">');
          listType = 'ul';
        }
        out.push(`<li>${inline(ul[1])}</li>`);
        i++;
        continue;
      }

      const ol = /^\s*\d+\.\s+(.*)$/.exec(line);
      if (ol) {
        if (listType !== 'ol') {
          closeList();
          out.push('<ol class="md-ol">');
          listType = 'ol';
        }
        out.push(`<li>${inline(ol[1])}</li>`);
        i++;
        continue;
      }

      if (/^\s*---\s*$/.test(line)) {
        closeList();
        out.push('<hr class="md-hr" />');
        i++;
        continue;
      }

      if (line.trim() === '') {
        closeList();
        i++;
        continue;
      }

      closeList();
      out.push(`<p>${inline(line)}</p>`);
      i++;
    }
    closeList();
    const rendered = out.join('\n');
    if (!sourceIds?.length) return rendered;
    const template = document.createElement('template');
    template.innerHTML = rendered;
    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    for (const node of nodes) {
      if (node.parentElement?.closest('a,pre,code')) continue;
      const parts = node.data.split(/(\[EV-\d+\])/g);
      if (parts.length === 1) continue;
      node.replaceWith(
        ...parts.map((part, i) => {
          const id = part.slice(1, -1);
          if (i % 2 === 0 || !sourceIds.includes(id)) return part;
          const button = document.createElement('button');
          button.className = 'ev-inline';
          button.dataset.source = id;
          button.textContent = part;
          return button;
        }),
      );
    }
    return template.innerHTML;
  }, [text, sourceIds]);

  const preview = (event: React.SyntheticEvent) => {
    const el = event.target as HTMLElement;
    if (el.dataset.source) onPreview?.(el.dataset.source, el);
  };
  return (
    <div
      className="md"
      onMouseOver={preview}
      onFocus={preview}
      onMouseOut={onLeave}
      onBlur={onLeave}
      onClick={(e) => {
        const id = (e.target as HTMLElement).dataset.source;
        if (id) onSource?.(id);
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
