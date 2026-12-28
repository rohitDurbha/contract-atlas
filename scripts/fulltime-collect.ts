// Reads every board in data/fulltime-boards.json through its public API and
// writes data/fulltime.json, which the API serves to signed-in visitors on the Full-time tab. Each job board host gets
// its own small pool of requests, and Lever, whose robots.txt asks for one
// request a second, is read one board at a time. A board that answers 404
// three runs in a row is dropped from the list.
//
// Run with: node --import tsx scripts/fulltime-collect.ts
import { readFile, writeFile } from 'node:fs/promises';
import { boardKey, collapseRoles, mergeBoards, mergeRoles, readBoardAll, type BoardContractRole, type FullTimeAts, type FullTimeBoard, type FullTimeRole, type FullTimeSnapshot } from '../server/fulltime';
import { knownBoards } from './fulltime-discover';

const BOARDS = 'data/fulltime-boards.json';
const OUT = 'data/fulltime.json';
// Contract roles found on the same boards go to the contract feed through the
// Job boards source, which the refresh reads from this file.
const CONTRACTS = 'data/board-contract-roles.json';
const KEEP_DAYS = 7;
const UA = 'ContractAtlas/1.0 (public job aggregator; full-time roles)';
const POOLS: Record<FullTimeAts, { workers: number; pauseMs: number }> = {
  ashby: { workers: 6, pauseMs: 150 },
  greenhouse: { workers: 8, pauseMs: 100 },
  lever: { workers: 1, pauseMs: 1000 },
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function get(url: string): Promise<string> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
    if (r.ok) return await r.text();
    if (r.status === 429 || r.status >= 500) { await sleep(5_000 * (attempt + 1)); continue; }
    throw new Error(`HTTP ${r.status}`);
  }
  throw new Error('HTTP 429 after retries');
}

/** Pulls a board's display name for roles from boards whose API gives none. */
async function boardName(board: FullTimeBoard): Promise<string | undefined> {
  try {
    if (board.ats === 'greenhouse') return (JSON.parse(await get(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board.slug)}`)) as { name?: string }).name?.trim() || undefined;
    const page = await get(board.ats === 'ashby' ? `https://jobs.ashbyhq.com/${encodeURIComponent(board.slug)}` : `https://jobs.lever.co/${encodeURIComponent(board.slug)}`);
    const title = /<title>([^<]{2,120})<\/title>/i.exec(page)?.[1]?.replace(/&amp;/g, '&').trim() ?? '';
    const name = title.replace(/^(?:jobs|careers|open positions)\s+(?:at|@)\s+/i, '').replace(/\s+(?:jobs|careers)$/i, '').replace(/\s*[|–-]\s*(?:jobs|careers|ashby|lever).*$/i, '').trim();
    return name && name.length < 80 ? name : undefined;
  } catch { return undefined; }
}

async function main() {
  const now = new Date().toISOString();
  const file = JSON.parse(await readFile(BOARDS, 'utf8')) as { discoveredAt?: string; updatedAt?: string; boards: FullTimeBoard[] };
  // Boards added through the Add a source form are read on the next run, not
  // only after the monthly rebuild of the list.
  file.boards = mergeBoards(file.boards, await knownBoards());
  let previous: FullTimeRole[] = [];
  try { previous = (JSON.parse(await readFile(OUT, 'utf8')) as FullTimeSnapshot).roles; } catch { /* first run */ }
  const fresh: FullTimeRole[] = [];
  const contracts: BoardContractRole[] = [];
  const answered = new Set<string>();
  const failed: string[] = [];
  const started = Date.now();
  await Promise.all((['ashby', 'greenhouse', 'lever'] as const).map(async ats => {
    const queue = file.boards.filter(b => b.ats === ats);
    const pool = POOLS[ats];
    await Promise.all(Array.from({ length: pool.workers }, async () => {
      for (let b = queue.shift(); b; b = queue.shift()) {
        try {
          const both = await readBoardAll(b, get, now);
          const roles = both?.fullTime ?? null;
          if (roles === null) b.misses = (b.misses ?? 0) + 1;
          else {
            contracts.push(...both!.contracts);
            delete b.misses;
            answered.add(boardKey(b));
            if (roles.length && !b.company) {
              b.company = await boardName(b);
              if (b.company) for (const r of roles) r.company = b.company;
            }
            if (both!.contracts.length && !b.company) {
              b.company = await boardName(b);
            }
            if (b.company) for (const r of both!.contracts) r.company = b.company;
            fresh.push(...roles);
          }
        } catch (error) { failed.push(`${boardKey(b)} ${(error as Error).message}`); }
        await sleep(pool.pauseMs);
      }
    }));
  }));
  const roles = collapseRoles(mergeRoles(previous, fresh, answered, now, KEEP_DAYS));
  const kept = file.boards.filter(b => (b.misses ?? 0) < 3);
  const snapshot: FullTimeSnapshot = { updatedAt: now, boardsChecked: file.boards.length, boardsAnswered: answered.size, keepDays: KEEP_DAYS, roles };
  await writeFile(OUT, JSON.stringify(snapshot) + '\n');
  await writeFile(CONTRACTS, JSON.stringify({ updatedAt: now, boardsAnswered: answered.size, roles: contracts.sort((a, b) => (b.postedAt ?? '').localeCompare(a.postedAt ?? '')) }) + '\n');
  await writeFile(BOARDS, JSON.stringify({ ...file, updatedAt: now, boards: kept }, null, 1) + '\n');
  const day = roles.filter(r => Date.parse(now) - Date.parse(r.postedAt) <= 86_400_000).length;
  console.log(`${contracts.length} contract roles saved for the contract feed.`);
  console.log(`Read ${answered.size} of ${file.boards.length} boards in ${Math.round((Date.now() - started) / 1000)}s. ${roles.length} matching roles kept, ${day} posted in the last 24 hours. ${file.boards.length - kept.length} dead boards dropped, ${failed.length} boards failed this run.`);
  for (const f of failed.slice(0, 10)) console.log(`  failed ${f}`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
