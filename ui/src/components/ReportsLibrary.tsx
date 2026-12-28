import { useAuth } from '@clerk/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText, LoaderCircle, UploadCloud, X } from 'lucide-react';
import type { IncidentRecord } from '../types';
import { createReportPdf, exportReportPdf } from '../pdfExport';
import { getAccountDatabase } from '../AccountGate';
import { postmortemPdfSpec } from './PostmortemPanel';

type ReportRow = {
  id: string;
  workspace_id: string;
  title: string;
  file_name: string;
  storage_path: string;
  file_size: number;
  report_type: 'uploaded' | 'postmortem';
  incident_id: string | null;
  created_at: string;
};

const MAX_PDF_BYTES = 20 * 1024 * 1024;

type Preview = { title: string; url: string };

const archive = [
  { title: 'Checkout lost access to orders', topic: 'Network policy', url: '/reports/orders-network-policy.pdf', color: '#69d5bf' },
  { title: 'A database lock blocked Harbor', topic: 'Database migration', url: '/reports/harbor-database-lock.pdf', color: '#baa2ff' },
  { title: 'Checkout could not start', topic: 'Release engineering', url: '/reports/checkout-image-pull.pdf', color: '#f5a877' },
];

function PdfPreview({ report, close }: { report: Preview; close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={modal} aria-label={report.title} onCancel={close}
      className="m-auto h-[90dvh] w-[95vw] max-w-5xl rounded-xl border border-white/15 bg-[#171719] text-white backdrop:bg-black/75">
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-4 border-b border-white/10 px-4 py-3 text-sm">
          <h3 className="min-w-0 flex-1 truncate">{report.title}</h3>
          <a className="text-xs text-indigo-200" href={report.url} target="_blank" rel="noreferrer">Open PDF</a>
          <button type="button" onClick={close} aria-label="Close preview" className="rounded p-1 hover:bg-white/10"><X size={18} /></button>
        </div>
        <iframe title={report.title} src={report.url} className="min-h-0 w-full flex-1 bg-white" />
      </div>
    </dialog>
  );
}

export function ExerciseArchive() {
  const [preview, setPreview] = useState<Preview>();
  return (
    <section className="space-y-3" aria-label="Archived postmortems">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight text-white">Archived postmortems</h2>
        <span className="text-xs text-zinc-400">13 Dec 2026 · Recorded exercises</span>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {archive.map((item) => (
          <article className="linear-panel flex min-w-0 flex-col p-4" key={item.url}>
            <div className="flex items-center gap-2 text-xs" style={{ color: item.color }}>
              <FileText size={15} />{item.topic}
            </div>
            <h3 className="mb-4 mt-2 flex-1 text-sm font-semibold text-zinc-100">{item.title}</h3>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <button type="button" className="linear-btn-secondary px-3 py-1.5" onClick={() => setPreview(item)}
                aria-label={'View ' + item.title}>View PDF</button>
              <a download href={item.url} className="inline-flex items-center gap-1.5 text-zinc-300 hover:text-white"
                aria-label={'Download ' + item.title}><Download size={13} /> Download</a>
            </div>
          </article>
        ))}
      </div>
      {preview && <PdfPreview report={preview} close={() => setPreview(undefined)} />}
    </section>
  );
}

export function ReportsLibrary({ incidents }: { incidents: IncidentRecord[] }) {
  const { userId, orgId } = useAuth();
  const scope = orgId || userId;
  if (!scope || !userId) return null;
  return <PrivateLibrary key={scope} workspaceId={scope} userId={userId} incidents={incidents} />;
}

function PrivateLibrary({ incidents, userId, workspaceId }: {
  incidents: IncidentRecord[];
  userId: string;
  workspaceId: string;
}) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const input = useRef<HTMLInputElement>(null);
  const db = getAccountDatabase();
  const latestIncidents = useMemo(() => [...incidents].sort((a, b) => b.started_at.localeCompare(a.started_at)), [incidents]);

  async function load() {
    if (!db) throw Error('Private storage unavailable');
    const { data, error: queryError } = await db
      .from('fulcrum_reports')
      .select('id,workspace_id,title,file_name,storage_path,file_size,report_type,incident_id,created_at')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .abortSignal(AbortSignal.timeout(12000));
    if (queryError) throw queryError;
    setStatus('ready');
    setRows((data ?? []) as ReportRow[]);
  }

  function reconnect() {
    setStatus('loading');
    setError('');
    void load().catch(() => setStatus('unavailable'));
  }

  useEffect(reconnect, [db, workspaceId]);

  async function savePdf(file: File, title: string, type: 'uploaded' | 'postmortem', incidentId?: string) {
    if (!db || !userId || !workspaceId) throw Error('Your account session is still connecting. Try again in a moment.');
    if (file.type !== 'application/pdf' || !file.name.toLowerCase().endsWith('.pdf')) throw Error('Choose a PDF file.');
    if (file.size < 1 || file.size > MAX_PDF_BYTES) throw Error('PDFs must be smaller than 20 MB.');
    if (await file.slice(0, 5).text() !== '%PDF-') throw Error('This file has no PDF header.');
    const id = crypto.randomUUID();
    const path = `${workspaceId}/${id}.pdf`;
    const { error: uploadError } = await db.storage.from('fulcrum-reports').upload(path, file, {
      contentType: 'application/pdf',
      upsert: false,
    });
    if (uploadError) throw uploadError;
    const { error: insertError } = await db.from('fulcrum_reports').insert({
      id,
      workspace_id: workspaceId,
      owner_id: userId,
      title: title.slice(0, 180),
      file_name: file.name.slice(0, 255),
      storage_path: path,
      content_type: 'application/pdf',
      file_size: file.size,
      report_type: type,
      incident_id: incidentId ?? null,
    });
    if (insertError) {
      await db.storage.from('fulcrum-reports').remove([path]);
      throw insertError;
    }
    await load().catch(() => setStatus('unavailable'));
  }

  async function uploadFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy('upload');
    setError('');
    try {
      for (const file of Array.from(files)) await savePdf(file, file.name.replace(/\.pdf$/i, ''), 'uploaded');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed.');
    } finally {
      setBusy('');
      if (input.current) input.current.value = '';
    }
  }

  async function savePostmortem(incident: IncidentRecord) {
    setBusy(incident.id);
    setError('');
    try {
      const spec = postmortemPdfSpec(incident);
      const blob = createReportPdf(spec);
      const file = new File([blob], spec.filename, { type: 'application/pdf' });
      await savePdf(file, spec.title, 'postmortem', incident.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save postmortem.');
    } finally {
      setBusy('');
    }
  }

  async function openReport(row: ReportRow) {
    if (!db) return;
    setBusy(row.id);
    setError('');
    try {
      const { data, error: urlError } = await db.storage.from('fulcrum-reports').createSignedUrl(row.storage_path, 60 * 5);
      if (urlError) throw urlError;
      setPreview({ title: row.title, url: data.signedUrl });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this report.');
    } finally {
      setBusy('');
    }
  }

  return (
    <section className="linear-panel mb-5 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-4">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-[#5e6ad2]/15 text-[#aeb7ff]"><FileText size={17} /></div>
          <div>
            <h2 className="text-sm font-semibold text-white">Report library</h2>
            <p className="text-xs text-zinc-400">Private PDFs saved to {workspaceId !== userId ? 'this organization' : 'your account'}.</p>
          </div>
        </div>
        <div>
          <input ref={input} type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={(e) => void uploadFiles(e.target.files)} />
          <button type="button" disabled={Boolean(busy) || status !== 'ready'} onClick={() => input.current?.click()} className="linear-btn-secondary inline-flex items-center gap-2 px-3 py-2 text-xs">
            {busy === 'upload' ? <LoaderCircle size={14} className="animate-spin" /> : <UploadCloud size={14} />}
            Upload PDFs
          </button>
        </div>
      </div>
      {error && <p role="alert" className="mx-4 mt-3 rounded-lg border border-amber-400/20 bg-amber-950/30 p-3 text-xs text-amber-200">{error}</p>}
      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,.8fr)]">
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-400">Saved reports</h3>
          {status === 'loading' ? <p className="text-xs text-zinc-400">Loading private reports…</p>
            : status === 'unavailable' ? (
              <div role="status" className="rounded-lg border border-white/10 p-3 text-xs text-zinc-400">
                <p className="mb-1 font-medium text-zinc-200">Private storage unavailable</p>
                <p>Uploads and cloud saves are paused. You can still download postmortems.</p>
                <button type="button" onClick={reconnect} className="mt-2 text-indigo-300 hover:underline">Retry connection</button>
              </div>
            ) : rows.length ? <div className="divide-y divide-white/10 rounded-lg border border-white/10">
            {rows.map((row) => <div key={row.id} className="flex items-center justify-between gap-3 p-3">
              <div className="min-w-0"><div className="truncate text-sm text-zinc-100">{row.title}</div><div className="mt-1 text-[11px] text-zinc-500">{row.report_type === 'postmortem' ? 'Postmortem' : 'Uploaded PDF'} · {(row.file_size / 1024).toFixed(0)} KB · {new Date(row.created_at).toLocaleDateString()}</div></div>
              <button type="button" onClick={() => void openReport(row)} disabled={busy === row.id} className="linear-btn-secondary inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 text-xs"><Download size={13} /> View</button>
            </div>)}
          </div> : <p className="rounded-lg border border-dashed border-white/10 p-4 text-xs text-zinc-500">No PDFs saved yet. Upload a report or save an incident postmortem.</p>}
        </div>
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-400">Incident postmortems</h3>
          {latestIncidents.length ? (
            <div className="max-h-64 space-y-2 overflow-auto">
              {latestIncidents.map((incident) => (
                <div key={incident.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 p-2.5">
                  <div className="min-w-0 flex-[1_1_160px]">
                    <div className="line-clamp-2 text-xs text-zinc-200">{incident.title || incident.alert_name}</div>
                    <div className="mt-1 text-[11px] text-zinc-400">
                      {incident.severity} · {new Date(incident.started_at).toLocaleString()}
                      <span className="block break-all font-mono">{incident.id}</span>
                    </div>
                  </div>
                  <button type="button" onClick={() => exportReportPdf(postmortemPdfSpec(incident))}
                    className="inline-flex items-center gap-1 text-xs text-zinc-300 hover:text-white">
                    <Download size={13} /> Download
                  </button>
                  {status === 'ready' && <button type="button" disabled={Boolean(busy)} onClick={() => void savePostmortem(incident)}
                    className="linear-btn-secondary shrink-0 px-2.5 py-1.5 text-[11px]">{busy === incident.id ? 'Saving…' : 'Save PDF'}</button>}
                </div>
              ))}
            </div>
          ) : <p className="text-xs text-zinc-400">Postmortems appear here after the first incident.</p>}
        </div>
      </div>
      {preview && <PdfPreview report={preview} close={() => setPreview(undefined)} />}
    </section>
  );
}
