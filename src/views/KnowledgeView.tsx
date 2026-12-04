import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Search, Trash2, Upload } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import {
  formatShortDate,
  humanizeStatus,
  statusTextClass,
  type KnowledgeChunkView,
  type KnowledgeDocument,
  type RetrievalHit,
} from '../lib/types';
import { Modal } from '../components/Modal';
import { EmptyState, InlineBanner, TableSkeleton } from '../components/SectionState';

interface KnowledgeViewProps {
  tenantId: string;
  canWrite: boolean;
}

export function KnowledgeView({ tenantId, canWrite }: KnowledgeViewProps) {
  const qc = useQueryClient();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [inspectDoc, setInspectDoc] = useState<KnowledgeDocument | null>(null);
  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; msg: string } | null>(null);

  // Upload state
  const [title, setTitle] = useState('');
  const [filename, setFilename] = useState('handbook-policy.md');
  const [mimeType, setMimeType] = useState<'text/markdown' | 'text/plain' | 'text/csv' | 'application/json'>('text/markdown');
  const [rawText, setRawText] = useState('');
  const [chunkSize, setChunkSize] = useState(380);
  const [chunkOverlap, setChunkOverlap] = useState(60);
  const [tags, setTags] = useState('policy, internal');

  // Retrieval tester state
  const [query, setQuery] = useState('What is the refund human approval threshold?');
  const [topK, setTopK] = useState(3);
  const [retrievalResult, setRetrievalResult] = useState<{
    tenantId: string;
    latencyMs: number;
    scannedCount: number;
    crossTenantExcluded: number;
    hits: RetrievalHit[];
  } | null>(null);

  const { data: docs = [], isLoading } = useQuery({
    queryKey: ['documents', tenantId],
    queryFn: async () => (await apiFetch<KnowledgeDocument[]>('/knowledge/documents')).data,
  });

  const { data: inspectChunks = [], isLoading: chunksLoading } = useQuery({
    queryKey: ['doc-chunks', tenantId, inspectDoc?.id],
    enabled: Boolean(inspectDoc),
    queryFn: async () =>
      (await apiFetch<KnowledgeChunkView[]>(`/knowledge/documents/${inspectDoc!.id}/chunks`)).data,
  });

  const ingestMutation = useMutation({
    mutationFn: async () =>
      (
        await apiFetch<KnowledgeDocument>('/knowledge/documents', {
          method: 'POST',
          body: JSON.stringify({
            title,
            filename,
            mimeType,
            rawText,
            chunkSize: Number(chunkSize),
            chunkOverlap: Number(chunkOverlap),
            tags: tags
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean),
          }),
        })
      ).data,
    onSuccess: (created) => {
      void qc.invalidateQueries({ queryKey: ['documents', tenantId] });
      void qc.invalidateQueries({ queryKey: ['overview', tenantId] });
      setUploadOpen(false);
      setTitle('');
      setRawText('');
      setBanner({
        kind: 'success',
        msg: `Indexed "${created.filename}" into ${created.chunkCount} tenant-isolated vector chunks (${created.totalTokens} tokens).`,
      });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Document ingestion failed.' });
    },
  });

  const reindexMutation = useMutation({
    mutationFn: async (doc: KnowledgeDocument) =>
      (
        await apiFetch<KnowledgeDocument>(`/knowledge/documents/${doc.id}/reindex`, {
          method: 'POST',
          body: JSON.stringify({ chunkSize: doc.chunkSize, chunkOverlap: doc.chunkOverlap }),
        })
      ).data,
    onSuccess: (updated) => {
      void qc.invalidateQueries({ queryKey: ['documents', tenantId] });
      void qc.invalidateQueries({ queryKey: ['doc-chunks', tenantId, updated.id] });
      setBanner({
        kind: 'success',
        msg: `Re-indexed "${updated.filename}" to v${updated.version} (${updated.chunkCount} chunks).`,
      });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Re-index failed.' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => apiFetch(`/knowledge/documents/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['documents', tenantId] });
      void qc.invalidateQueries({ queryKey: ['overview', tenantId] });
      setBanner({ kind: 'success', msg: 'Document and its vector chunks deleted.' });
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Delete failed.' });
    },
  });

  const retrieveMutation = useMutation({
    mutationFn: async (customQuery?: string) =>
      (
        await apiFetch<{
          tenantId: string;
          latencyMs: number;
          scannedCount: number;
          crossTenantExcluded: number;
          hits: RetrievalHit[];
        }>('/knowledge/retrieve', {
          method: 'POST',
          body: JSON.stringify({ query: customQuery ?? query, topK }),
        })
      ).data,
    onSuccess: (res) => {
      setRetrievalResult(res);
    },
    onError: (err) => {
      setBanner({ kind: 'error', msg: err instanceof ApiError ? err.message : 'Retrieval error.' });
    },
  });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setFilename(file.name);
    if (!title) setTitle(file.name.replace(/\.[^.]+$/, ''));
    setRawText(text);
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.csv')) setMimeType('text/csv');
    else if (lower.endsWith('.json')) setMimeType('application/json');
    else if (lower.endsWith('.md') || lower.endsWith('.markdown')) setMimeType('text/markdown');
    else setMimeType('text/plain');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Knowledge ingestion & retrieval
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Validate, extract, chunk, and embed documents (.md, .txt, .csv, .json) with repeatable re-indexing and strict tenant isolation.
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload document
          </button>
        )}
      </div>

      {banner && (
        <InlineBanner kind={banner.kind} message={banner.msg} onDismiss={() => setBanner(null)} />
      )}

      {/* Documents Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Indexed tenant corpus
          </h2>
          <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {docs.length} document{docs.length === 1 ? '' : 's'} ·{' '}
            {docs.reduce((s, d) => s + d.chunkCount, 0)} chunks
          </span>
        </div>
        {isLoading ? (
          <TableSkeleton rows={3} />
        ) : docs.length === 0 ? (
          <EmptyState
            title="No knowledge documents yet"
            description="Upload a Markdown, text, CSV, or JSON document to build this tenant's isolated retrieval index."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="px-5 py-2.5 font-medium">Document</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium text-right">Chunks / Tokens</th>
                  <th className="px-4 py-2.5 font-medium text-right">Chunking</th>
                  <th className="px-4 py-2.5 font-medium text-right">Updated</th>
                  <th className="px-5 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                {docs.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{d.title}</p>
                      <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                        <span className="font-mono text-[11px]">{d.filename}</span>
                        {' · '}v{d.version}
                        {d.tags.length > 0 ? ` · ${d.tags.join(', ')}` : ''}
                      </p>
                    </td>
                    <td className={`px-4 py-3 font-medium whitespace-nowrap ${statusTextClass(d.status)}`}>
                      {humanizeStatus(d.status)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {d.chunkCount} / {d.totalTokens.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {d.chunkSize} ± {d.chunkOverlap}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {formatShortDate(d.indexedAt ?? d.createdAt)}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setInspectDoc(d)}
                          className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
                        >
                          Chunks
                        </button>
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => reindexMutation.mutate(d)}
                            title="Re-index document"
                            aria-label={`Re-index ${d.title}`}
                            className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => deleteMutation.mutate(d.id)}
                            aria-label={`Delete ${d.title}`}
                            className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Hybrid Vector Retrieval & Cross-Tenant Isolation Tester */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Live vector retrieval & isolation tester
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Runs cosine similarity + lexical ranking strictly partitioned by <span className="font-mono">{tenantId}</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const probe = 'MERIDIAN-DELTA-8841 confidential compliance protocol';
              setQuery(probe);
              retrieveMutation.mutate(probe);
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Probe cross-tenant marker
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            retrieveMutation.mutate(undefined);
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              required
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ask a query against tenant-indexed chunks…"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
          <select
            value={topK}
            onChange={(e) => setTopK(Number(e.target.value))}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs"
          >
            <option value={2}>topK = 2</option>
            <option value={3}>topK = 3</option>
            <option value={5}>topK = 5</option>
          </select>
          <button
            type="submit"
            disabled={retrieveMutation.isPending}
            className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-medium text-white whitespace-nowrap"
          >
            {retrieveMutation.isPending ? 'Searching…' : 'Search chunks'}
          </button>
        </form>

        {retrievalResult && (
          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Tenant {retrievalResult.tenantId} · scanned {retrievalResult.scannedCount} chunk(s) · excluded{' '}
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                {retrievalResult.crossTenantExcluded} foreign-tenant chunk(s)
              </span>{' '}
              · {retrievalResult.latencyMs}ms
            </p>
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
              {retrievalResult.hits.map((hit) => (
                <div key={hit.chunkId} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {hit.documentTitle}
                      <span className="ml-1.5 font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">
                        · {hit.source} #{hit.chunkIndex}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-blue-700 dark:text-blue-400">
                      score {hit.score.toFixed(4)}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {hit.content}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Upload Document Modal */}
      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Ingest knowledge document"
        subtitle="Supported formats: .md, .txt, .csv, .json. Validated, extracted, chunked, and embedded into tenant storage."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ingestMutation.mutate();
          }}
          className="space-y-4"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Load from local file (optional)
            </label>
            <input
              type="file"
              accept=".txt,.md,.markdown,.csv,.json"
              onChange={handleFileChange}
              className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:rounded-lg file:border file:border-slate-300 dark:file:border-slate-700 file:bg-slate-50 dark:file:bg-slate-900 file:px-3 file:py-1.5 file:text-xs file:font-medium"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Document title
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Data Retention Policy 2026"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Filename
              </label>
              <input
                type="text"
                required
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                MIME type
              </label>
              <select
                value={mimeType}
                onChange={(e) => setMimeType(e.target.value as typeof mimeType)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs"
              >
                <option value="text/markdown">text/markdown</option>
                <option value="text/plain">text/plain</option>
                <option value="text/csv">text/csv</option>
                <option value="application/json">application/json</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Chunk size (chars)
              </label>
              <input
                type="number"
                min={120}
                max={2000}
                value={chunkSize}
                onChange={(e) => setChunkSize(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 font-mono text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Overlap (chars)
              </label>
              <input
                type="number"
                min={0}
                max={500}
                value={chunkOverlap}
                onChange={(e) => setChunkOverlap(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 font-mono text-xs tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Tags (comma-separated)
            </label>
            <input
              type="text"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Document content
            </label>
            <textarea
              rows={6}
              required
              minLength={10}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="Paste Markdown, plain text, CSV rows, or valid JSON…"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-xs"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setUploadOpen(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={ingestMutation.isPending}
              className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-medium text-white"
            >
              {ingestMutation.isPending ? 'Indexing…' : 'Ingest & embed'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Chunk Inspector Modal */}
      <Modal
        open={Boolean(inspectDoc)}
        onClose={() => setInspectDoc(null)}
        title={inspectDoc ? `Chunks — ${inspectDoc.title}` : 'Chunks'}
        subtitle={inspectDoc ? `${inspectDoc.filename} · v${inspectDoc.version} · ${inspectDoc.chunkCount} chunks` : undefined}
      >
        {chunksLoading ? (
          <TableSkeleton rows={3} />
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {inspectChunks.map((chk) => (
              <div key={chk.id} className="py-3.5 space-y-1">
                <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Chunk #{chk.chunkIndex} · {chk.tokenCount} tokens · chars {chk.metadata.charStart}–{chk.metadata.charEnd} · {chk.embeddingDim}-dim vector
                </p>
                <p className="text-xs leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                  {chk.content}
                </p>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
