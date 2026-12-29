// Described search for the Full-time and Startups feeds.
//
// The refresh workflow embeds every role in those feeds with the same model
// the contract feed uses (scripts/embed-feeds.ts) and bundles the vectors
// beside the snapshot as data/feed-vectors.json, outside git. A description
// is embedded on the server and compared with every role, and the page orders
// the roles that pass its other filters by how close they are.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { EMBEDDING_MODEL, dot } from './embeddings.js';
import { decodePack, type RoleVectorPack } from '../src/resumeMatch.js';
import type { FullTimeRole } from './fulltime.js';
import type { QueryEmbedder } from './semantic-feed.js';

export type DescribedFeed = 'fulltime' | 'startups';
export interface FeedVectorFile { model: string; dimensions: number; builtAt: string; fulltime?: RoleVectorPack; startups?: RoleVectorPack }
/** Every role id in the feed with its similarity, closest first, or why it fell back to keywords. */
export type DescribedResult =
  | { mode: 'semantic'; matches: [string, number][] }
  | { mode: 'keyword'; fallback: string };

export const FEED_VECTORS_FILE = 'data/feed-vectors.json';

/** What a full-time role is embedded from. The snapshot has no descriptions, so the title leads. */
export function fulltimeText(role: Pick<FullTimeRole, 'title' | 'team' | 'family' | 'company' | 'location' | 'remote'>): string {
  return [role.title, role.team, role.family, role.remote ? 'Remote' : null, role.location, role.company].filter(Boolean).join('. ');
}

/** What a startup role is embedded from, with the company's focus for context. */
export function startupText(job: { title: string; team: string | null; location: string; remote: boolean }, company?: { name: string; focus?: string | null; breakoutFocus?: string | null }): string {
  return [job.title, job.team, job.remote ? 'Remote' : null, job.location, company?.name, company?.breakoutFocus ?? company?.focus].filter(Boolean).join('. ');
}

interface Decoded { ids: string[]; vectors: Float32Array[] }
let cache: { path: string; mtime: number; packs: Partial<Record<DescribedFeed, Decoded>> } | null = null;

// The file is read once per server instance and again only if it changes.
function packsFrom(path: string): Partial<Record<DescribedFeed, Decoded>> | null {
  if (!existsSync(path)) return null;
  const mtime = statSync(path).mtimeMs;
  if (cache?.path === path && cache.mtime === mtime) return cache.packs;
  const file = JSON.parse(readFileSync(path, 'utf8')) as FeedVectorFile;
  if (file.model !== EMBEDDING_MODEL.name || file.dimensions !== EMBEDDING_MODEL.dimensions) return null;
  const packs: Partial<Record<DescribedFeed, Decoded>> = {};
  for (const kind of ['fulltime', 'startups'] as const) {
    const pack = file[kind];
    if (pack) { const { ids, vectors } = decodePack(pack); packs[kind] = { ids, vectors }; }
  }
  cache = { path, mtime, packs };
  return packs;
}

/** Ranks every role of one feed against a description. Never throws: problems become a keyword fallback. */
export async function describedSearch(kind: DescribedFeed, text: string, embedder: QueryEmbedder | null | undefined, path: string): Promise<DescribedResult> {
  if (!text.trim()) return { mode: 'keyword', fallback: 'Describe the role to rank roles by meaning.' };
  if (!embedder) return { mode: 'keyword', fallback: 'The search model is not available on this server.' };
  let pack: Decoded | undefined;
  try { pack = packsFrom(path)?.[kind]; } catch { pack = undefined; }
  if (!pack?.ids.length) return { mode: 'keyword', fallback: 'These roles have not been prepared for described search yet.' };
  const query = await embedder.embed(text);
  if ('error' in query) return { mode: 'keyword', fallback: query.error };
  const matches = pack.ids.map((id, i) => [id, Math.round(dot(query.vector, pack!.vectors[i]) * 1000) / 1000] as [string, number]);
  matches.sort((a, b) => b[1] - a[1]);
  return { mode: 'semantic', matches };
}

/** Embeds the roles of both feeds, reusing vectors from earlier runs for texts that did not change. */
export async function buildFeedVectors(
  embedder: { model: string; dimensions: number; embedPassages(texts: string[]): Promise<Float32Array[]> },
  feeds: Record<DescribedFeed, { id: string; text: string }[]>,
  reuse: Map<string, Float32Array> = new Map(),
  options: { batch?: number; deadline?: number } = {},
): Promise<{ file: FeedVectorFile; cache: Map<string, Float32Array>; embedded: number; pending: number }> {
  const batch = options.batch ?? 256;
  const { quantize, bytesBase64 } = await import('../src/resumeMatch.js');
  const { createHash } = await import('node:crypto');
  const key = (text: string) => createHash('sha256').update(text).digest('base64url').slice(0, 22);
  const cache = new Map<string, Float32Array>();
  const wanted = [...new Set(Object.values(feeds).flat().map(r => r.text))];
  const todo = wanted.filter(t => !reuse.has(key(t)));
  for (const t of wanted) if (reuse.has(key(t))) cache.set(key(t), reuse.get(key(t))!);
  // With a deadline the work stops between batches; roles still waiting are
  // left out of this run's packs and embedded first on the next run.
  let embedded = 0;
  for (let i = 0; i < todo.length; i += batch) {
    if (options.deadline && Date.now() > options.deadline) break;
    const slice = todo.slice(i, i + batch);
    const vectors = await embedder.embedPassages(slice);
    slice.forEach((t, j) => cache.set(key(t), vectors[j]));
    embedded += slice.length;
  }
  const pack = (all: { id: string; text: string }[]): RoleVectorPack => {
    const rows = all.filter(r => cache.has(key(r.text)));
    const bytes = new Uint8Array(rows.length * embedder.dimensions), scales: number[] = [];
    rows.forEach((r, i) => {
      const { scale, bytes: values } = quantize(cache.get(key(r.text))!);
      scales.push(scale);
      bytes.set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), i * embedder.dimensions);
    });
    return { model: embedder.model, dimensions: embedder.dimensions, ids: rows.map(r => r.id), scales, vectors: bytesBase64(bytes) };
  };
  const file: FeedVectorFile = { model: embedder.model, dimensions: embedder.dimensions, builtAt: new Date().toISOString(), fulltime: pack(feeds.fulltime), startups: pack(feeds.startups) };
  return { file, cache, embedded, pending: todo.length - embedded };
}
