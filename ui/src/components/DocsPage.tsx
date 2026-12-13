import { useMemo, useState } from 'react';
import { ArrowLeft, BookOpen, Check, Copy, Download, Search } from 'lucide-react';
import { DOC_SECTIONS } from '../data/docsContent';
import { Markdown } from './Markdown';

interface Props {
  onBackHome?: () => void;
}

function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}

export function DocsPage({ onBackHome }: Props) {
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | 'all'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const stats = useMemo(() => {
    const perSection = DOC_SECTIONS.map((s) => ({
      id: s.id,
      words: countWords(`${s.title} ${s.summary} ${s.body}`),
    }));
    const totalWords = perSection.reduce((acc, s) => acc + s.words, 0);
    return { perSection, totalWords };
  }, []);

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DOC_SECTIONS.filter((sec) => {
      if (selectedId !== 'all' && sec.id !== selectedId) return false;
      if (!q) return true;
      return (
        sec.title.toLowerCase().includes(q) ||
        sec.chapter.toLowerCase().includes(q) ||
        sec.summary.toLowerCase().includes(q) ||
        sec.body.toLowerCase().includes(q)
      );
    });
  }, [query, selectedId]);

  const handleDownloadMarkdown = () => {
    const md = [
      '# Fulcrum AI SRE Control Plane — Technical Documentation',
      '',
      ...DOC_SECTIONS.map((s) => `## ${s.chapter}: ${s.title}\n\n> ${s.summary}\n\n${s.body}`),
    ].join('\n\n---\n\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'FULCRUM_DOCUMENTATION.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyAnchor = async (id: string) => {
    const text = DOC_SECTIONS.find((s) => s.id === id)?.body ?? '';
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8a8f98]">
            Technical Documentation &amp; Architecture Reference
          </div>
          <h1 className="mt-1 flex flex-wrap items-center gap-3 text-[28px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#f7f8f8]">
            <span>Fulcrum Engineering Manual</span>
            <span className="rounded-full border border-[#5e6ad2]/40 bg-[#5e6ad2]/15 px-3 py-0.5 font-mono text-xs font-medium text-[#c5cbff]">
              {stats.totalWords.toLocaleString()} words · {DOC_SECTIONS.length} chapters
            </span>
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[#8a8f98]">
            Complete architectural reference covering Gemini change-aware ReAct investigation, adversarial citation
            grounding, Slack ChatOps, GitHub App PR synthesis, Online Boutique + Chaos Mesh evaluation, and Vercel
            deployment.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onBackHome && (
            <button onClick={onBackHome} className="linear-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs">
              <ArrowLeft className="h-3.5 w-3.5" />
              Landing Overview
            </button>
          )}
          <button
            onClick={handleDownloadMarkdown}
            className="linear-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
          >
            <Download className="h-3.5 w-3.5" />
            Download Markdown
          </button>
        </div>
      </div>

      {/* Filter Bar + Layout */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Sticky Chapter Navigation */}
        <aside className="space-y-3 lg:sticky lg:top-6 lg:col-span-3 lg:self-start">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#62666d]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search documentation..."
              className="w-full rounded-[8px] border border-[#23252a] bg-[#0f1011] py-2 pl-9 pr-3 text-xs text-[#f7f8f8] placeholder:text-[#62666d] focus:border-[#5e6ad2] focus:outline-none"
            />
          </div>

          <div className="linear-panel p-2">
            <button
              onClick={() => setSelectedId('all')}
              className={`flex w-full items-center justify-between rounded-[6px] px-3 py-2 text-left text-xs font-medium transition ${
                selectedId === 'all' ? 'bg-[#18191a] text-[#f7f8f8]' : 'text-[#8a8f98] hover:bg-[#141516] hover:text-[#d0d6e0]'
              }`}
            >
              <span className="flex items-center gap-2">
                <BookOpen className="h-3.5 w-3.5 text-[#828fff]" />
                All Chapters ({DOC_SECTIONS.length})
              </span>
              <span className="font-mono text-[10px] text-[#62666d]">{stats.totalWords.toLocaleString()}w</span>
            </button>

            <div className="mt-1 space-y-0.5">
              {DOC_SECTIONS.map((sec, idx) => {
                const words = stats.perSection[idx]?.words ?? 0;
                const active = selectedId === sec.id;
                return (
                  <button
                    key={sec.id}
                    onClick={() => setSelectedId(sec.id)}
                    className={`w-full rounded-[6px] px-3 py-2 text-left transition ${
                      active ? 'bg-[#18191a] text-[#f7f8f8]' : 'text-[#8a8f98] hover:bg-[#141516] hover:text-[#d0d6e0]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#828fff]">
                      <span>{sec.chapter}</span>
                      <span className="text-[#62666d]">{words}w</span>
                    </div>
                    <div className="mt-0.5 truncate text-xs font-medium">{sec.title}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="space-y-6 lg:col-span-9">
          {filteredSections.length === 0 ? (
            <div className="linear-panel p-10 text-center text-sm text-[#8a8f98]">
              No documentation sections match <span className="text-[#f7f8f8]">"{query}"</span>.
            </div>
          ) : (
            filteredSections.map((sec) => {
              const words = stats.perSection.find((s) => s.id === sec.id)?.words ?? 0;
              return (
                <article key={sec.id} id={`doc-${sec.id}`} className="linear-panel-lg p-6 sm:p-8">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#23252a] pb-4">
                    <div>
                      <div className="font-mono text-[11px] uppercase tracking-[0.06em] text-[#828fff]">
                        {sec.chapter} · {words.toLocaleString()} words
                      </div>
                      <h2 className="mt-1 text-xl font-semibold tracking-[-0.02em] text-[#f7f8f8]">{sec.title}</h2>
                      <p className="mt-1.5 text-xs leading-relaxed text-[#8a8f98]">{sec.summary}</p>
                    </div>
                    <button
                      onClick={() => copyAnchor(sec.id)}
                      className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#23252a] bg-[#0f1011] px-2.5 py-1.5 text-[11px] text-[#8a8f98] transition hover:border-[#34343a] hover:text-[#f7f8f8]"
                    >
                      {copiedId === sec.id ? (
                        <>
                          <Check className="h-3 w-3 text-[#27a644]" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy Section
                        </>
                      )}
                    </button>
                  </div>

                  <div className="prose-fulcrum mt-5 text-[13.5px] leading-[1.72] text-[#d0d6e0]">
                    <Markdown text={sec.body} />
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
