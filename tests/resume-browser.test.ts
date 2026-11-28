import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSQLite } from '../server/sqlite';
import { ensureDB, jobStatement } from '../server/db';
import { makeJob } from '../server/normalize';
import { SOURCES } from '../server/sources';
import { saveEmbedding } from '../server/embeddings';
import { roleVectorPack } from '../server/role-vectors';
import { freeFetch } from '../server/free-runtime';
import { copyBrowserAssets } from '../server/browser-assets';
import { MODEL_FOLDER } from '../server/fastembed';
import { loadNodeResumeEmbedder } from '../server/node-resume-embedder';
import { truncateTokens } from '../src/resumeEmbedder';
import { RESUME_CHUNK_CHARS, RESUME_MAX_CHARS, chunkResume, cleanResume, decodePack, quantize, rankRoles, resumeVector, skillOverlap, topGaps, unit, bytesBase64 } from '../src/resumeMatch';
import { pdfItemsText, resumeKind } from '../src/resumeFile';
import type { Job } from '../src/types';

const TINY = 'tests/fixtures/tiny-bert';

function seeded(seed: number) {
  let x = seed;
  return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648 - 0.5; };
}
function randomUnit(size: number, seed: number): Float32Array {
  const next = seeded(seed);
  return unit(Float32Array.from({ length: size }, next));
}

describe('compact role vectors', () => {
  it('keeps cosine scores within a hundredth after packing to signed bytes', () => {
    const originals = Array.from({ length: 30 }, (_, i) => randomUnit(384, i + 1));
    const parts = originals.map(v => quantize(v));
    const bytes = new Uint8Array(30 * 384);
    parts.forEach((p, i) => bytes.set(new Uint8Array(p.bytes.buffer), i * 384));
    const pack = decodePack({ model: 'm', dimensions: 384, ids: originals.map((_, i) => `r${i}`), scales: parts.map(p => p.scale), vectors: bytesBase64(bytes) });
    expect(pack.vectors).toHaveLength(30);
    for (const [i, v] of pack.vectors.entries()) {
      let agreement = 0;
      for (let k = 0; k < 384; k++) agreement += v[k] * originals[i][k];
      expect(agreement).toBeGreaterThan(0.999);
    }
    expect(Math.max(...parts.flatMap(p => [...p.bytes].map(Math.abs)))).toBe(127);
  });

  it('refuses a pack whose parts do not line up', () => {
    const one = bytesBase64(new Uint8Array(4));
    expect(() => decodePack({ model: 'm', dimensions: 4, ids: ['a', 'b'], scales: [1, 1], vectors: one })).toThrow(/wrong length/);
    expect(() => decodePack({ model: 'm', dimensions: 4, ids: ['a'], scales: [], vectors: one })).toThrow(/line up/);
    expect(() => decodePack({ model: 'm', dimensions: 0, ids: [], scales: [], vectors: '' })).toThrow(/no size/);
    expect(quantize([0, 0])).toEqual({ scale: 0, bytes: new Int8Array(2) });
  });
});

describe('resume text and ranking', () => {
  it('cleans layout noise and cuts the resume to the embedded length', () => {
    expect(cleanResume('  Jane Doe \n\n\n  Data   engineer\t\n')).toBe('Jane Doe\nData engineer');
    expect(cleanResume('x'.repeat(RESUME_MAX_CHARS + 500))).toHaveLength(RESUME_MAX_CHARS);
  });

  it('splits a long resume into chunks at word boundaries', () => {
    const text = Array.from({ length: 600 }, (_, i) => `word${i}`).join(' ');
    const chunks = chunkResume(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(RESUME_CHUNK_CHARS);
      expect(chunk).toMatch(/^word\d+( word\d+)*$/);
    }
    expect(chunks.join(' ')).toBe(text);
    expect(chunkResume('   ')).toEqual([]);
  });

  it('averages chunk vectors and ranks roles by similarity', () => {
    const resume = resumeVector([Float32Array.from([1, 0, 0]), Float32Array.from([0, 2, 0])]);
    expect(resume[0]).toBeCloseTo(Math.SQRT1_2);
    expect(resume[1]).toBeCloseTo(Math.SQRT1_2);
    const roles = { model: 'm', dimensions: 3, ids: ['data', 'react', 'both'], vectors: [unit([1, 0, 0]), unit([0, 0, 1]), unit([1, 1, 0])] };
    const ranked = rankRoles(resume, roles, 2);
    expect(ranked).toEqual([{ id: 'both', similarity: 1 }, { id: 'data', similarity: 0.707 }]);
    expect(() => rankRoles(Float32Array.from([1, 0]), roles)).toThrow(/2 values/);
    expect(() => resumeVector([])).toThrow();
  });

  it('matches skills as whole words, including symbols', () => {
    const resume = 'Built ETL in Python and C++ on .NET services; some Go. Strong in R.';
    expect(skillOverlap(resume, ['Python', 'C++', '.NET', 'Go', 'R', 'Rust', 'React', ' '])).toEqual({ matched: ['Python', 'C++', '.NET', 'Go', 'R'], missing: ['Rust', 'React'] });
    expect(skillOverlap('C# developer', ['C', 'C#']).matched).toEqual(['C#']);
  });

  it('lists skills that several top roles want and the resume lacks', () => {
    const job = {} as Job;
    const gaps = topGaps([
      { job, matched: [], missing: ['Airflow', 'dbt'] },
      { job, matched: [], missing: ['airflow', 'Spark'] },
      { job, matched: [], missing: ['dbt', 'Airflow'] },
    ]);
    expect(gaps).toEqual([{ skill: 'Airflow', roles: 3 }, { skill: 'dbt', roles: 2 }]);
  });
});

describe('resume files', () => {
  it('tells PDFs, text and Word files apart', () => {
    expect(resumeKind({ name: 'cv.PDF', type: '' })).toBe('pdf');
    expect(resumeKind({ name: 'cv', type: 'application/pdf' })).toBe('pdf');
    expect(resumeKind({ name: 'cv.md', type: '' })).toBe('text');
    expect(resumeKind({ name: 'cv', type: 'text/plain' })).toBe('text');
    expect(resumeKind({ name: 'cv.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })).toBe('word');
    expect(resumeKind({ name: 'photo.png', type: 'image/png' })).toBe('other');
  });

  it('joins PDF text items into lines', () => {
    expect(pdfItemsText([{ str: 'Jane', hasEOL: false }, { str: 'Doe', hasEOL: true }, { str: 'Engineer' }, {}])).toBe('Jane Doe\nEngineer  ');
  });
});

describe('browser embedder on a tiny model', () => {
  it('keeps the first tokens and the closing separator', () => {
    expect(truncateTokens([2, 5, 6, 7, 3], [1, 1, 1, 1, 1], 4)).toEqual({ ids: [2, 5, 6, 3], mask: [1, 1, 1, 1] });
    expect(truncateTokens([2, 3], [1, 1], 4)).toEqual({ ids: [2, 3], mask: [1, 1] });
  });

  it('runs ONNX Runtime Web and pools the [CLS] state to unit length', async () => {
    const embedder = await loadNodeResumeEmbedder(TINY);
    const [a, b, again, long] = await embedder.embed(['data engineer python', 'react frontend design', 'data engineer python', 'data '.repeat(900)]);
    expect(embedder.dimensions).toBe(4);
    for (const v of [a, b, long]) expect(Math.hypot(...v)).toBeCloseTo(1, 5);
    expect([...again]).toEqual([...a]);
    expect(Math.abs([...a].reduce((s, x, i) => s + x * b[i], 0))).toBeLessThan(0.999);
  });
});

describe('role vectors route and site assets', () => {
  const sqlite = openSQLite(':memory:');
  const db = sqlite.db;
  const model = { name: 'test/model', dimensions: 3 };
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const add = (key: string, title: string, posted: number) =>
    jobStatement(db, makeJob(SOURCES[0], { sourceJobId: key, title, applyUrl: 'https://example.com/jobs/' + key, postedAt: daysAgo(posted), description: title }, new Date().toISOString())!).run();
  const id = (key: string) => `${SOURCES[0].id}:${key}`;

  beforeAll(async () => {
    await ensureDB(db);
    await db.prepare('DELETE FROM jobs').run();
    await add('de', 'Data Engineer', 1);
    await add('fe', 'Frontend Engineer', 2);
    await add('old', 'Data Engineer', 200);
    await add('none', 'QA Analyst', 3);
    await saveEmbedding(db, id('de'), 'h', model.name, [1, 0, 0]);
    await saveEmbedding(db, id('fe'), 'h', model.name, [0, 3, 4]);
    await saveEmbedding(db, id('old'), 'h', model.name, [1, 0, 0]);
  });
  afterAll(() => sqlite.close());

  it('packs only feed roles that have a vector from the model', async () => {
    const pack = decodePack(await roleVectorPack(db, new Date(), model));
    expect(pack.ids).toEqual([id('de'), id('fe')]);
    expect([...pack.vectors[1]].map(v => Math.round(v * 100) / 100)).toEqual([0, 0.6, 0.8]);
    expect(rankRoles(Float32Array.from([0, 1, 1]), pack)[0].id).toBe(id('fe'));
  });

  it('serves the bge-small pack on the public API', async () => {
    const response = await freeFetch(db)(new Request('https://atlas.test/api/role-vectors'));
    expect(response.status).toBe(200);
    const pack = await response.json();
    // The test vectors come from another model, so the bge-small pack is empty but well formed.
    expect(pack).toMatchObject({ model: 'BAAI/bge-small-en-v1.5', dimensions: 384, ids: [], scales: [], vectors: '' });
  });

  it('copies the model into the built site', () => {
    const work = mkdtempSync(join(tmpdir(), 'atlas-assets-'));
    try {
      const modelDir = join(work, 'model');
      cpSync(TINY, join(modelDir, MODEL_FOLDER), { recursive: true });
      const report = copyBrowserAssets(join(work, 'site'), { modelDir });
      expect(report).toMatchObject({ model: true, missing: [] });
      expect(report.bytes).toBe(statSync(join(work, 'site/models/bge-small-en-v1.5/model_optimized.onnx')).size + statSync(join(TINY, 'tokenizer.json')).size + statSync(join(TINY, 'tokenizer_config.json')).size);
      expect(readFileSync(join(work, 'site/models/bge-small-en-v1.5/tokenizer.json'), 'utf8')).toBe(readFileSync(join(TINY, 'tokenizer.json'), 'utf8'));
      const empty = copyBrowserAssets(join(work, 'bare'), { modelDir: join(work, 'nowhere') });
      expect(empty.model).toBe(false);
      expect(empty.missing).toHaveLength(3);
      expect(existsSync(join(work, 'bare/models'))).toBe(false);
    } finally { rmSync(work, { recursive: true, force: true }); }
  });
});
