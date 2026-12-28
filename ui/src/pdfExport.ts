export interface PdfSection {
  heading: string;
  lines: string[];
}

export interface PdfDocumentSpec {
  filename: string;
  title: string;
  subtitle?: string;
  meta?: string[];
  sections: PdfSection[];
}

function sanitizePdfText(input: string): string {
  return input
    .replace(/\u2192|\u2794/g, '->')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\u2022|\u00b7/g, '|')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2713/g, '[OK]')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapLine(text: string, maxChars: number): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [''];
  const words = clean.split(' ');
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    if (w.length > maxChars) {
      if (cur) {
        out.push(cur);
        cur = '';
      }
      for (let i = 0; i < w.length; i += maxChars) {
        out.push(w.slice(i, i + maxChars));
      }
      continue;
    }
    const cand = cur ? `${cur} ${w}` : w;
    if (cand.length > maxChars) {
      out.push(cur);
      cur = w;
    } else {
      cur = cand;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function pdfEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

interface DrawRow {
  text: string;
  size: number;
  bold?: boolean;
  muted?: boolean;
  spaceAfter: number;
}

/**
 * Generates a valid multi-page PDF-1.4 document using Helvetica / Helvetica-Bold
 * and returns the resulting PDF for download or private storage.
 */
export function createReportPdf(spec: PdfDocumentSpec): Blob {
  const rows: DrawRow[] = [];
  for (const l of wrapLine(spec.title, 62)) {
    rows.push({ text: l, size: 16, bold: true, spaceAfter: 6 });
  }
  if (spec.subtitle) {
    for (const l of wrapLine(spec.subtitle, 84)) {
      rows.push({ text: l, size: 10.5, muted: true, spaceAfter: 4 });
    }
  }
  if (spec.meta && spec.meta.length > 0) {
    rows.push({ text: '', size: 8, spaceAfter: 4 });
    for (const m of spec.meta) {
      for (const l of wrapLine(m, 88)) {
        rows.push({ text: l, size: 9.5, muted: true, spaceAfter: 3 });
      }
    }
  }
  rows.push({ text: '', size: 4, spaceAfter: 5 });

  for (const sec of spec.sections) {
    rows.push({ text: '', size: 6, spaceAfter: 4 });
    for (const l of wrapLine(sec.heading, 76)) {
      rows.push({ text: l, size: 12, bold: true, spaceAfter: 5 });
    }
    for (const rawLine of sec.lines) {
      const stripped = rawLine
        .replace(/^#{1,6}\s+/, '')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');
      if (!stripped.trim()) {
        rows.push({ text: '', size: 8, spaceAfter: 4 });
        continue;
      }
      for (const l of wrapLine(stripped, 88)) {
        rows.push({ text: l, size: 10, spaceAfter: 4 });
      }
    }
  }

  const pageWidth = 612;
  const pageHeight = 792;
  const marginX = 48;
  const topY = 744;
  const bottomY = 52;

  const pages: string[] = [];
  let streamLines: string[] = [];
  let y = topY;

  const flushPage = (pageNum: number) => {
    streamLines.push('0.10 0.44 0.42 rg 48 760 516 3 re f', '0.85 0.88 0.92 rg 48 46 516 1 re f');
    streamLines.push(
      `BT /F1 8.5 Tf 0.45 0.47 0.52 rg ${marginX} 30 Td (${pdfEscape(`Fulcrum AI SRE Report | Page ${pageNum}`)}) Tj ET`,
    );
    pages.push(streamLines.join('\n'));
    streamLines = [];
    y = topY;
  };

  for (const r of rows) {
    const stepY = r.size + r.spaceAfter;
    if (y - stepY - (r.bold ? 16 : 0) < bottomY && streamLines.length > 0) {
      flushPage(pages.length + 1);
    }
    if (r.text) {
      const font = r.bold ? '/F2' : '/F1';
      const color = r.bold && r.size === 12 ? '0.10 0.44 0.42 rg' : r.muted ? '0.35 0.38 0.44 rg' : '0.08 0.13 0.22 rg';
      streamLines.push(
        `BT ${font} ${r.size} Tf ${color} ${marginX} ${y.toFixed(1)} Td (${pdfEscape(r.text)}) Tj ET`,
      );
    }
    y -= stepY;
  }
  if (streamLines.length > 0 || pages.length === 0) {
    flushPage(pages.length + 1);
  }

  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold
  const pageObjNums: number[] = [];
  for (let i = 0; i < pages.length; i++) {
    pageObjNums.push(5 + i * 2);
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`);
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');

  for (let i = 0; i < pages.length; i++) {
    const pageObj = 5 + i * 2;
    const contentObj = pageObj + 1;
    const stream = pages[i];
    objects.push(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentObj} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(body.length);
    body += obj;
  }
  const xrefOffset = body.length;
  body += `xref\n0 ${objects.length + 1}\n`;
  body += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const bytes = new Uint8Array(body.length);
  for (let i = 0; i < body.length; i++) {
    bytes[i] = body.charCodeAt(i) & 0xff;
  }
  const blob = new Blob([bytes], { type: 'application/pdf' });
  return blob;
}

export function exportReportPdf(spec: PdfDocumentSpec): void {
  const blob = createReportPdf(spec);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = spec.filename.endsWith('.pdf') ? spec.filename : `${spec.filename}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
