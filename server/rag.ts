import crypto from 'node:crypto';
import type { KnowledgeChunk, KnowledgeDocument } from './types.ts';

const EMBEDDING_DIM = 96;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were',
  'will', 'have', 'has', 'had', 'not', 'but', 'all', 'any', 'can', 'into',
  'your', 'our', 'their', 'about', 'only', 'also', 'when', 'where', 'which',
  'what', 'how', 'why', 'should', 'must', 'may', 'each', 'per', 'use', 'using',
]);

export function estimateTokens(text: string): number {
  if (!text.trim()) return 0;
  return Math.max(1, Math.ceil(text.trim().length / 4));
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

/**
 * Deterministic hashed bag-of-words + bigram embedding (96 dimensions, L2 normalized).
 * Used locally in the Node/FastAPI pipeline when no external embedding endpoint is configured,
 * matching the Qdrant vector interface in Docker Compose.
 */
export function computeDeterministicEmbedding(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const tokens = tokenize(text);
  if (tokens.length === 0) return vec;

  const features: string[] = [...tokens];
  for (let i = 0; i < tokens.length - 1; i++) {
    features.push(`${tokens[i]}_${tokens[i + 1]}`);
  }

  for (const feat of features) {
    let h = 2166136261;
    for (let i = 0; i < feat.length; i++) {
      h ^= feat.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % EMBEDDING_DIM;
    const sign = (h & 1) === 0 ? 1 : -1;
    const weight = feat.includes('_') ? 0.65 : 1.0;
    vec[idx] += sign * weight;
  }

  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  if (norm === 0) return vec;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

export function extractSupportedText(rawText: string, mimeType: string, filename: string): string {
  const lower = filename.toLowerCase();
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (mimeType === 'application/json' || lower.endsWith('.json')) {
    try {
      const parsed = JSON.parse(normalized);
      return JSON.stringify(parsed, null, 2);
    } catch {
      throw new Error('Uploaded JSON document could not be parsed.');
    }
  }
  if (mimeType === 'text/csv' || lower.endsWith('.csv')) {
    const lines = normalized.split('\n').filter(Boolean);
    if (lines.length === 0) throw new Error('CSV document is empty.');
    const headers = lines[0].split(',').map((h) => h.trim());
    if (lines.length === 1) return headers.join(' | ');
    return lines
      .slice(1)
      .map((line, i) => {
        const cols = line.split(',').map((c) => c.trim());
        const pairs = headers.map((h, idx) => `${h}: ${cols[idx] ?? ''}`);
        return `Row ${i + 1} — ${pairs.join('; ')}`;
      })
      .join('\n');
  }
  return normalized;
}

export function chunkDocument(doc: KnowledgeDocument): KnowledgeChunk[] {
  const extracted = extractSupportedText(doc.rawText, doc.mimeType, doc.filename);
  const size = Math.max(120, Math.min(2000, doc.chunkSize));
  const overlap = Math.max(0, Math.min(Math.floor(size / 2), doc.chunkOverlap));
  const chunks: KnowledgeChunk[] = [];

  if (!extracted) return chunks;

  let start = 0;
  let index = 0;
  const maxChunks = 200;

  while (start < extracted.length && index < maxChunks) {
    let end = Math.min(extracted.length, start + size);
    if (end < extracted.length) {
      // Prefer splitting on paragraph, sentence, or whitespace boundary
      const windowSlice = extracted.slice(start, end);
      const lastPara = windowSlice.lastIndexOf('\n\n');
      const lastPeriod = windowSlice.lastIndexOf('. ');
      const lastSpace = windowSlice.lastIndexOf(' ');
      if (lastPara > size * 0.45) {
        end = start + lastPara + 2;
      } else if (lastPeriod > size * 0.5) {
        end = start + lastPeriod + 2;
      } else if (lastSpace > size * 0.6) {
        end = start + lastSpace + 1;
      }
    }

    const content = extracted.slice(start, end).trim();
    if (content.length > 0) {
      chunks.push({
        id: `chk_${crypto.randomUUID().slice(0, 12)}`,
        tenantId: doc.tenantId,
        documentId: doc.id,
        documentTitle: doc.title,
        chunkIndex: index,
        content,
        tokenCount: estimateTokens(content),
        embedding: computeDeterministicEmbedding(content),
        metadata: {
          charStart: start,
          charEnd: end,
          source: doc.filename,
          version: doc.version,
        },
      });
      index += 1;
    }

    if (end >= extracted.length) break;
    const nextStart = end - overlap;
    start = nextStart > start ? nextStart : end;
  }

  return chunks;
}

export interface RetrievalHit {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  score: number;
  content: string;
  source: string;
  tokenCount: number;
  tenantId: string;
}

/**
 * Strictly tenant-scoped hybrid semantic + lexical retrieval.
 * Never returns chunks from another tenantId.
 */
export function retrieveTenantChunks(
  allChunks: KnowledgeChunk[],
  tenantId: string,
  query: string,
  topK = 4,
): { hits: RetrievalHit[]; scannedCount: number; crossTenantExcluded: number } {
  const tenantChunks = allChunks.filter((c) => c.tenantId === tenantId);
  const crossTenantExcluded = allChunks.length - tenantChunks.length;
  const queryVec = computeDeterministicEmbedding(query);
  const queryTerms = new Set(tokenize(query));

  const scored: RetrievalHit[] = tenantChunks.map((chunk) => {
    const vecSim = Math.max(0, cosineSimilarity(queryVec, chunk.embedding));
    const chunkTerms = tokenize(chunk.content);
    let overlapCount = 0;
    for (const term of queryTerms) {
      if (chunkTerms.includes(term) || chunk.documentTitle.toLowerCase().includes(term)) {
        overlapCount += 1;
      }
    }
    const lexicalScore = queryTerms.size > 0 ? overlapCount / queryTerms.size : 0;
    const combined = Number((vecSim * 0.55 + lexicalScore * 0.45).toFixed(4));
    return {
      chunkId: chunk.id,
      documentId: chunk.documentId,
      documentTitle: chunk.documentTitle,
      chunkIndex: chunk.chunkIndex,
      score: combined,
      content: chunk.content,
      source: chunk.metadata.source,
      tokenCount: chunk.tokenCount,
      tenantId: chunk.tenantId,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return {
    hits: scored.slice(0, Math.max(1, Math.min(20, topK))),
    scannedCount: tenantChunks.length,
    crossTenantExcluded,
  };
}
