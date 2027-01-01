// Builds the list of company boards that the Full-time tab reads. Ashby,
// Greenhouse, Lever and Rippling board names come from Common Crawl's public
// URL index for those job board hosts, from public job lists on GitHub that
// link to company boards, and from the StartupAtlas company list.
// Workday sites, and boards of any of the five, also come from the Add a
// source form. The list only grows here. The collector drops boards that stop
// answering.
//
// Run with: node --import tsx scripts/fulltime-discover.ts
import { readFile, writeFile } from 'node:fs/promises';
import { boardFromUrl, mergeBoards, type FullTimeAts, type FullTimeBoard } from '../server/fulltime';

const FILE = 'data/fulltime-boards.json';
const INDEX = 'https://index.commoncrawl.org';
// Small indexes first, so the time budget never cuts a whole job board out.
const HOSTS = ['ats.rippling.com', 'jobs.lever.co', 'jobs.ashbyhq.com', 'boards.greenhouse.io', 'job-boards.greenhouse.io'];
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
  let crawls: { id: string }[];
  try { crawls = JSON.parse(await get(`${INDEX}/collinfo.json`)); }
  catch {
    // The crawl list sometimes fails while the index itself answers, so the
    // newest crawl is worked out from the date: crawls are named by year and
    // week, and one appears roughly every month.
    const d = new Date();
    const week = Math.ceil(((+d - +new Date(d.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
    crawls = [0, 4, 8, 12].map(back => { const w = week - back; return { id: w > 0 ? `CC-MAIN-${d.getUTCFullYear()}-${String(w).padStart(2, '0')}` : `CC-MAIN-${d.getUTCFullYear() - 1}-${String(52 + w).padStart(2, '0')}` }; });
    log(`The crawl list did not answer, so these crawl names are tried: ${crawls.map(c => c.id).join(', ')}.`);
  }
  const found = new Map<string, FullTimeBoard>();
  // Each host is read from the newest crawl that has it. A host whose index
  // page fails or finds nothing is tried again in the next older crawl, up to
  // CRAWLS + 2 crawls, so one bad page cannot leave a whole job board out.
  for (const host of HOSTS) {
    let tried = 0;
    for (const crawl of crawls) {
      if (tried >= CRAWLS + 2) break;
      tried++;
      const base = `${INDEX}/${crawl.id}-index?url=${encodeURIComponent(`${host}/*`)}&output=json&fl=url`;
      let pages = 1;
      try { pages = Number(JSON.parse(await get(`${base}&showNumPages=true`)).pages) || 1; } catch { /* read one page */ }
      const limit = Math.min(pages, MAX_PAGES_PER_HOST);
      const before = found.size;
      for (let p = 0; p < limit; p++) {
        if (Date.now() - started > BUDGET_MS) { log(`Stopping discovery at the time budget, with ${found.size} boards found.`); return [...found.values()]; }
        let text = '';
        try { text = await get(`${base}&page=${p}`); } catch (error) { log(`  ${crawl.id} ${host} page ${p} failed: ${(error as Error).message}`); continue; }
        for (const line of text.split('\n')) {
          if (!line.trim()) continue;
          try {
            const b = boardFromUrl(JSON.parse(line).url);
            if (b) found.set(`${b.ats}:${b.slug}`, b);
          } catch { /* skip a bad line */ }
        }
        await sleep(PAUSE_MS);
      }
      const added = found.size - before;
      log(`${crawl.id} ${host}: read ${limit} of ${pages} pages, ${added} new boards.`);
      if (added > 0) break;
    }
  }
  return [...found.values()];
}

// Public job lists on GitHub that link to company boards. Only the board
// names are taken from them, and every board is then read from its own API.
export const PUBLIC_LISTS = [
  'https://raw.githubusercontent.com/SimplifyJobs/New-Grad-Positions/dev/.github/scripts/listings.json',
  'https://raw.githubusercontent.com/SimplifyJobs/Summer2026-Internships/dev/.github/scripts/listings.json',
];
/** The Ashby, Greenhouse, Lever and Rippling boards linked in a text. */
export function boardsInText(text: string): FullTimeBoard[] {
  const found = new Map<string, FullTimeBoard>();
  for (const m of text.matchAll(/https?:\/\/(?:jobs\.ashbyhq\.com|jobs\.lever\.co|(?:job-)?boards\.greenhouse\.io|(?:ats|api)\.rippling\.com)\/[^\s"'<>)\\]+/gi)) {
    const b = boardFromUrl(m[0]);
    if (b) found.set(`${b.ats}:${b.slug}`, b);
  }
  return [...found.values()];
}
export async function listBoards(log = console.log): Promise<FullTimeBoard[]> {
  const found = new Map<string, FullTimeBoard>();
  for (const url of PUBLIC_LISTS) {
    try { for (const b of boardsInText(await get(url))) found.set(`${b.ats}:${b.slug}`, b); }
    catch (error) { log(`  ${url} could not be read: ${(error as Error).message}`); }
  }
  log(`Public job lists link to ${found.size} boards.`);
  return [...found.values()];
}

/** Boards Nautilus already knows from StartupAtlas and the Add a source form. */
export async function knownBoards(): Promise<FullTimeBoard[]> {
  const out: FullTimeBoard[] = [];
  const keep = (ats: unknown, slug: unknown, company?: unknown) => {
    if ((ats === 'ashby' || ats === 'greenhouse' || ats === 'lever' || ats === 'workday' || ats === 'rippling') && typeof slug === 'string' && slug) out.push({ ats: ats as FullTimeAts, slug: slug.toLowerCase(), ...(typeof company === 'string' ? { company } : {}) });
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
  let crawled = false;
  if (process.env.FULLTIME_SKIP_CRAWL !== 'true') {
    try {
      const found = await crawlBoards();
      boards = mergeBoards(boards, found);
      // Only a crawl that found boards counts as a rebuild, so a failed one is
      // retried on the next run.
      crawled = found.length > 0;
    } catch (error) { console.log(`Common Crawl could not be read this time: ${(error as Error).message}`); }
    boards = mergeBoards(boards, await listBoards());
  }
  const counts = (['ashby', 'greenhouse', 'lever', 'workday', 'rippling'] as const).map(a => `${a} ${boards.filter(b => b.ats === a).length}`).join(', ');
  await writeFile(FILE, JSON.stringify({ updatedAt: file.updatedAt ?? null, discoveredAt: crawled ? new Date().toISOString() : file.discoveredAt ?? null, boards }, null, 1) + '\n');
  console.log(`Boards: ${before} before, ${boards.length} now (${counts}).`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
