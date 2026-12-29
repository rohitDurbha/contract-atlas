import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EMBEDDING_MODEL } from '../server/embeddings';
import { buildFeedVectors, describedSearch, fulltimeText, startupText } from '../server/feed-vectors';
import { isProtected } from '../server/gate';
import { rankDescribed } from '../src/described';
import type { QueryEmbedder } from '../server/semantic-feed';

// A stand-in for bge-small that counts topic words, so rankings are easy to predict.
const TOPICS = [['data', 'pipeline', 'pipelines', 'analytics'], ['react', 'frontend', 'design'], ['sales', 'account', 'customers']];
function topicVector(text: string): Float32Array {
  const words = text.toLowerCase().split(/[^a-z]+/);
  const out = new Float32Array(EMBEDDING_MODEL.dimensions);
  TOPICS.forEach((topic, i) => { out[i] = words.filter(w => topic.includes(w)).length + 0.01; });
  return out;
}
const unit = (v: Float32Array) => { const n = Math.hypot(...v); return v.map(x => x / n); };
const passages = (log: string[] = []) => ({ model: EMBEDDING_MODEL.name, dimensions: EMBEDDING_MODEL.dimensions, async embedPassages(texts: string[]) { log.push(...texts); return texts.map(topicVector); } });
const query: QueryEmbedder = { async embed(text) { return { vector: unit(topicVector(text)) }; } };

describe('described search on the Full-time and Startups feeds', () => {
  it('embeds a role from its title, team, place and company', () => {
    expect(fulltimeText({ title: 'Data Engineer', team: 'Platform', family: 'Data', company: 'Acme', location: 'Austin, TX', remote: true })).toBe('Data Engineer. Platform. Data. Remote. Austin, TX. Acme');
    expect(startupText({ title: 'Account Executive', team: null, location: 'NYC', remote: false }, { name: 'Ramp', focus: 'Finance software' })).toBe('Account Executive. NYC. Ramp. Finance software');
  });

  it('reuses vectors for texts embedded on an earlier run', async () => {
    const first: string[] = [];
    const feeds = { fulltime: [{ id: 'f1', text: 'Data pipelines' }, { id: 'f2', text: 'React frontend' }], startups: [{ id: 's1', text: 'Sales account' }] };
    const one = await buildFeedVectors(passages(first), feeds);
    expect(one.embedded).toBe(3);
    const second: string[] = [];
    const two = await buildFeedVectors(passages(second), { ...feeds, startups: [...feeds.startups, { id: 's2', text: 'Data analytics' }] }, one.cache);
    expect(second).toEqual(['Data analytics']);
    expect(two.embedded).toBe(1);
    expect(two.file.startups?.ids).toEqual(['s1', 's2']);
  });

  it('stops at its deadline, keeps what it embedded and leaves the rest for the next run', async () => {
    const feeds = { fulltime: [{ id: 'f1', text: 'Data pipelines' }, { id: 'f2', text: 'React frontend' }], startups: [{ id: 's1', text: 'Sales account' }] };
    const none = await buildFeedVectors(passages(), feeds, new Map(), { deadline: Date.now() - 1 });
    expect(none).toMatchObject({ embedded: 0, pending: 3 });
    expect(none.file.fulltime?.ids).toEqual([]);
    const some = await buildFeedVectors(passages(), feeds, new Map(), { batch: 2, deadline: Date.now() + 60_000 });
    expect(some).toMatchObject({ embedded: 3, pending: 0 });
  });

  it('ranks every role by meaning, closest first', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atlas-feed-vectors-'));
    const path = join(dir, 'feed-vectors.json');
    const { file } = await buildFeedVectors(passages(), { fulltime: [{ id: 'sales', text: 'Sales account customers' }, { id: 'data', text: 'Data pipelines analytics' }, { id: 'ui', text: 'React frontend design' }], startups: [] });
    writeFileSync(path, JSON.stringify(file));
    const found = await describedSearch('fulltime', 'building data pipelines', query, path);
    expect(found.mode).toBe('semantic');
    if (found.mode !== 'semantic') return;
    expect(found.matches.map(([id]) => id)).toEqual(['data', expect.any(String), expect.any(String)]);
    expect(found.matches[0][1]).toBeGreaterThan(found.matches[1][1]);
  });

  it('falls back to keywords with a plain reason, never an error', async () => {
    const missing = join(tmpdir(), 'no-such-feed-vectors.json');
    expect(await describedSearch('startups', 'data', query, missing)).toEqual({ mode: 'keyword', fallback: 'These roles have not been prepared for described search yet.' });
    expect(await describedSearch('startups', '   ', query, missing)).toEqual({ mode: 'keyword', fallback: 'Describe the role to rank roles by meaning.' });
    expect(await describedSearch('startups', 'data', null, missing)).toEqual({ mode: 'keyword', fallback: 'The search model is not available on this server.' });
    const dir = mkdtempSync(join(tmpdir(), 'atlas-feed-vectors-'));
    const path = join(dir, 'feed-vectors.json');
    writeFileSync(path, JSON.stringify((await buildFeedVectors(passages(), { fulltime: [], startups: [{ id: 's', text: 'Data' }] })).file));
    const broken: QueryEmbedder = { async embed() { return { error: 'The search model is unavailable right now.' }; } };
    expect(await describedSearch('startups', 'data', broken, path)).toEqual({ mode: 'keyword', fallback: 'The search model is unavailable right now.' });
  });

  it('keeps the described search behind sign-in like the roles it ranks', () => {
    expect(isProtected('/api/fulltime/described')).toBe(true);
    expect(isProtected('/api/startups/described')).toBe(true);
  });

  it('orders the filtered roles by similarity and keeps unranked ones last', () => {
    const roles = [{ id: 'a' }, { id: 'b' }, { id: 'new' }, { id: 'c' }];
    const out = rankDescribed(roles, { mode: 'semantic', matches: [['c', 0.9], ['a', 0.7], ['b', 0.6], ['gone', 0.95]] });
    expect(out.roles.map(r => r.id)).toEqual(['c', 'a', 'b', 'new']);
    expect(out.similarity.get('c')).toBe(0.9);
    expect(out.search).toEqual({ mode: 'semantic', rolesWithoutVectors: 1 });
    expect(rankDescribed(roles, { mode: 'keyword', fallback: 'x' }).search).toEqual({ mode: 'keyword', fallback: 'x' });
  });
});
