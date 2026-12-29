// Run by the refresh workflow before the Vercel deploy. Embeds every role in
// the Full-time and Startups feeds with the bundled bge-small model, so a
// visitor can describe a role there as on the contract feed. The vectors go
// to data/feed-vectors.json, which git ignores and the Vercel CLI uploads.
// Texts embedded on earlier runs are reused from .cache, which the workflow
// keeps between runs. A failure only leaves described search on its keyword
// fallback, so this script never fails the workflow.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { openSQLite } from '../server/sqlite';
import { DEFAULT_MODEL_CACHE, loadFastEmbedder } from '../server/fastembed';
import { fulltimeSnapshot } from '../server/gate';
import { startupCompanies, startupJobs } from '../server/startups/collect';
import { FEED_VECTORS_FILE, buildFeedVectors, fulltimeText, startupText } from '../server/feed-vectors';
import { bytesBase64, quantize } from '../src/resumeMatch';

const CACHE = '.cache/feed-vectors/vectors.json';
const started = Date.now();
try {
  const fulltime = fulltimeSnapshot('data/fulltime.json').roles;
  const { db, close } = openSQLite('data/atlas.sqlite', true);
  let jobs, companies;
  try { [jobs, companies] = await Promise.all([startupJobs(db), startupCompanies(db)]); } finally { close(); }
  const byId = new Map(companies.map(c => [c.id, c]));
  const reuse = new Map<string, Float32Array>();
  if (existsSync(CACHE)) {
    // Each cached vector is stored as its int8 scale and bytes, like the pack.
    try {
      for (const [k, [scale, b64]] of Object.entries(JSON.parse(readFileSync(CACHE, 'utf8')) as Record<string, [number, string]>)) {
        const signed = new Int8Array(Buffer.from(b64, 'base64'));
        reuse.set(k, Float32Array.from(signed, x => x * scale));
      }
    }
    catch { /* a damaged cache only means more embedding */ }
  }
  // Role texts are a few dozen tokens, so a short padded length is enough and
  // many times faster than the 512 tokens used for full descriptions.
  const embedder = await loadFastEmbedder({ cacheDir: process.env.FASTEMBED_CACHE || DEFAULT_MODEL_CACHE, maxLength: 96 });
  const budget = Number(process.env.EMBED_FEEDS_BUDGET_MS) || 8 * 60_000;
  const { file, cache, embedded, pending } = await buildFeedVectors(embedder, {
    fulltime: fulltime.map(r => ({ id: r.id, text: fulltimeText(r) })),
    startups: jobs.map(j => ({ id: j.id, text: startupText(j, byId.get(j.companyId)) })),
  }, reuse, { batch: 128, deadline: started + budget });
  writeFileSync(FEED_VECTORS_FILE, JSON.stringify(file));
  mkdirSync(dirname(CACHE), { recursive: true });
  writeFileSync(CACHE, JSON.stringify(Object.fromEntries([...cache].map(([k, v]) => { const { scale, bytes } = quantize(v); return [k, [scale, bytesBase64(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))]]; }))));
  console.log(JSON.stringify({ feedVectors: { fulltime: file.fulltime?.ids.length ?? 0, startups: file.startups?.ids.length ?? 0, embedded, pending, reused: cache.size - embedded, seconds: Math.round((Date.now() - started) / 1000) } }));
} catch (error) {
  console.log(`::warning title=Described search vectors were not built::${error instanceof Error ? error.message : error}`);
}
