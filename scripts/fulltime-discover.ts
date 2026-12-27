// Builds the list of Ashby, Greenhouse and Lever company boards that the
// Full-time tab reads. Board names come from Common Crawl's public URL index
// for the three job board hosts, from the StartupAtlas company list, and from
// boards added through the Add a source form. The list only grows here. The
// collector drops boards that stop answering.
//
// Run with: node --import tsx scripts/fulltime-discover.ts
import { readFile, writeFile } from 'node:fs/promises';
import { boardFromUrl, mergeBoards, type FullTimeAts, type FullTimeBoard } from '../server/fulltime';

const FILE = 'data/fulltime-boards.json';
const INDEX = 'https://index.commoncrawl.org';
const HOSTS = ['jobs.ashbyhq.com', 'boards.greenhouse.io', 'job-boards.greenhouse.io', 'jobs.lever.co'];
// Common Crawl asks for gentle use of its index, so pages are read one at a
// time with a pause, and a run stops early rather than hammering it.
const PAUSE_MS = 1500;
const MAX_PAGES_PER_HOST = Number(process.env.FULLTIME_MAX_PAGES ?? 60);
const CRAWLS = Number(process.env.FULLTIME_CRAWLS ?? 1);
// Discovery stops after this many minutes and keeps what it found, so the
// board reading that follows always has time to run.
const BUDGET_MS = Number(process.env.FULLTIME_DISCOVER_MINUTES ?? 40) * 60_000;
const UA = 'ContractAtlas/1.0 (public job aggregator; board discovery)';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function get(url: string, tries = 4): Promise<string> {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120_000) });
      if (r.ok) return await r.text();
      if (r.status === 404) return '';
      if (r.status !== 503 && r.status !== 429 && r.status < 500) throw new Error(`HTTP ${r.status}`);
    } catch (error) { if (i === tries - 1) throw error; }
    await sleep(10_000 * (i + 1));
  }
  throw new Error(`Gave up on ${url}`);
}

export async function crawlBoards(log = console.log): Promise<FullTimeBoard[]> {
  const started = Date.now();
  const crawls = JSON.parse(await get(`${INDEX}/collinfo.json`)) as { id: string }[];
  const found = new Map<string, FullTimeBoard>();
  for (const crawl of crawls.slice(0, CRAWLS)) {
    for (const host of HOSTS) {
      const base = `${INDEX}/${crawl.id}-index?url=${encodeURIComponent(`${host}/*`)}&output=json&fl=url`;
      let pages = 1;
      try { pages = Number(JSON.parse(await get(`${base}&showNumPages=true`)).pages) || 1; } catch { /* read one page */ }
      const limit = Math.min(pages, MAX_PAGES_PER_HOST);
      let before = found.size;
      for (let p = 0; p < limit; p++) {
        if (Date.now() - started > BUDGET_MS) { log(`Stopping discovery at the time budget, with ${found.size} boards found.`); return [...found.values()]; }
        let text = '';
        try { text = await get(`${base}&page=${p}`); } catch (error) { log(`  ${host} page ${p} failed: ${(error as Error).message}`); continue; }
        for (const line of text.split('\n')) {
          if (!line.trim()) continue;
          try {
            const b = boardFromUrl(JSON.parse(line).url);
            if (b) found.set(`${b.ats}:${b.slug}`, b);
          } catch { /* skip a bad line */ }
        }
        await sleep(PAUSE_MS);
      }
      log(`${crawl.id} ${host}: read ${limit} of ${pages} pages, ${found.size - before} new boards.`);
      before = found.size;
    }
  }
  return [...found.values()];
}

/** Boards Contract Atlas already knows from StartupAtlas and the Add a source form. */
export async function knownBoards(): Promise<FullTimeBoard[]> {
  const out: FullTimeBoard[] = [];
  const keep = (ats: unknown, slug: unknown, company?: unknown) => {
    if ((ats === 'ashby' || ats === 'greenhouse' || ats === 'lever') && typeof slug === 'string' && slug) out.push({ ats: ats as FullTimeAts, slug: slug.toLowerCase(), ...(typeof company === 'string' ? { company } : {}) });
  };
  const startups = JSON.parse(await readFile('server/startups/companies.json', 'utf8')).companies as any[];
  for (const c of startups) keep(c.ats, c.board, c.name);
  const added = JSON.parse(await readFile('server/added-sources.json', 'utf8')) as any[];
  for (const s of added) if (s.provider === 'Board') keep(s.ats, s.board, s.company);
  return out;
}

async function main() {
  let file: { updatedAt?: string; discoveredAt?: string; boards: FullTimeBoard[] } = { boards: [] };
  try { file = JSON.parse(await readFile(FILE, 'utf8')); } catch { /* first run */ }
  const before = file.boards.length;
  let boards = mergeBoards(file.boards, await knownBoards());
  if (process.env.FULLTIME_SKIP_CRAWL !== 'true') {
    try { boards = mergeBoards(boards, await crawlBoards()); }
    catch (error) { console.log(`Common Crawl could not be read this time: ${(error as Error).message}`); }
  }
  const counts = (['ashby', 'greenhouse', 'lever'] as const).map(a => `${a} ${boards.filter(b => b.ats === a).length}`).join(', ');
  await writeFile(FILE, JSON.stringify({ updatedAt: file.updatedAt ?? null, discoveredAt: new Date().toISOString(), boards }, null, 1) + '\n');
  console.log(`Boards: ${before} before, ${boards.length} now (${counts}).`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
