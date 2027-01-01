// Reads every board in data/fulltime-boards.json through its public API and
// writes data/fulltime.json, which the API serves to signed-in visitors on the Full-time tab. Each job board host gets
// its own small pool of requests, and Lever, whose robots.txt asks for one
// request a second, is read one board at a time. Workday sites take many
// requests each (twenty roles a page, plus a posting for some roles), so two
// are read at a time with a pause between requests. A board that answers 404
// three runs in a row is dropped from the list.
//
// FULLTIME_SWEEP=hot reads only the boards with a matching role in the last
// snapshot (see hotBoards). The hourly runs the Cloudflare dispatcher starts
// are all full sweeps, so a hot sweep happens only when someone picks it in a
// manual run of the workflow.
//
// Run with: node --import tsx scripts/fulltime-collect.ts
import { readFile, writeFile } from 'node:fs/promises';
import { boardKey, collapseRoles, contractBoardKey, hotBoards, mergeBoards, mergeRoles, readBoardAll, type BoardContractRole, type FullTimeAts, type FullTimeBoard, type FullTimeRole, type FullTimeSnapshot } from '../server/fulltime';
import type { PostInit } from '../server/startups/boards';
import { readWorkdayAll, type KnownRole } from '../server/workday';
import { readRipplingAll, type RoleFacts } from '../server/rippling';
import { knownBoards } from './fulltime-discover';

const BOARDS = 'data/fulltime-boards.json';
const OUT = 'data/fulltime.json';
// Contract roles found on the same boards go to the contract feed through the
// Job boards source, which the refresh reads from this file.
const CONTRACTS = 'data/board-contract-roles.json';
// Rippling's list has no dates, so each role's date and type, read once from
// its own page, are kept here until the role closes.
const FACTS = 'data/board-dates.json';
// At most this many Rippling role pages are read in one run, so a batch of
// newly found boards is filled in over a few hours.
const RIPPLING_PAGES_PER_RUN = Number(process.env.FULLTIME_RIPPLING_PAGES ?? 1500);
const KEEP_DAYS = 7;
const UA = 'ContractAtlas/1.0 (public job aggregator; full-time roles)';
// Greenhouse answered some full sweeps with "too many requests", so it is read
// a little more gently.
const POOLS: Record<FullTimeAts, { workers: number; pauseMs: number }> = {
  ashby: { workers: 6, pauseMs: 150 },
  greenhouse: { workers: 6, pauseMs: 200 },
  lever: { workers: 1, pauseMs: 1000 },
  workday: { workers: 2, pauseMs: 1000 },
  rippling: { workers: 3, pauseMs: 300 },
};
const ATS_ORDER = ['ashby', 'greenhouse', 'lever', 'workday', 'rippling'] as const;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// When a host answers "too many requests", every worker reading that host
// pauses together until the wait it asked for has passed. Each worker backing
// off on its own kept the others knocking, which is what tripped Greenhouse.
const cooldown = new Map<string, number>();
const RETRIES = 4;

// A POST is only Workday's search request, which lists a site's roles.
// Workday's bot protection can turn away GitHub's servers with "too many
// requests", and waiting does not change that, so a Workday host is asked once.
async function get(url: string, init?: PostInit): Promise<string> {
  const host = new URL(url).host;
  const tries = /\.myworkday(?:jobs|site)\.com$/.test(host) ? 1 : RETRIES;
  for (let attempt = 0; attempt < tries; attempt++) {
    const wait = (cooldown.get(host) ?? 0) - Date.now();
    if (wait > 0) await sleep(wait);
    const r = await fetch(url, { ...(init ? { method: 'POST', body: init.body } : {}), headers: { 'User-Agent': UA, Accept: 'application/json', ...(init ? { 'Content-Type': 'application/json' } : {}) }, signal: AbortSignal.timeout(60_000) });
    if (r.ok) return await r.text();
    // Wait as long as the host asks, up to a minute, before trying again.
    if (r.status === 429 || r.status >= 500) {
      const asked = Number(r.headers.get('retry-after'));
      const ms = Number.isFinite(asked) && asked > 0 ? Math.min(asked, 60) * 1000 : 5_000 * 2 ** attempt;
      cooldown.set(host, Math.max(cooldown.get(host) ?? 0, Date.now() + ms));
      continue;
    }
    throw new Error(`HTTP ${r.status}`);
  }
  throw new Error(`HTTP 429 after ${tries} ${tries === 1 ? 'try' : 'tries'}`);
}

/** Pulls a board's display name for roles from boards whose API gives none. */
async function boardName(board: FullTimeBoard): Promise<string | undefined> {
  // Workday and Rippling reads name their company from the postings they fetch.
  if (board.ats === 'workday' || board.ats === 'rippling') return undefined;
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
  let previousContracts: BoardContractRole[] = [];
  let coverage = 0;
  try { ({ roles: previousContracts, boardsAnswered: coverage } = JSON.parse(await readFile(CONTRACTS, 'utf8')) as { roles: BoardContractRole[]; boardsAnswered: number }); } catch { /* first run */ }
  const hot = process.env.FULLTIME_SWEEP === 'hot';
  const toRead = hot ? hotBoards(file.boards, previous, previousContracts, await knownBoards()) : file.boards;
  const fresh: FullTimeRole[] = [];
  const contracts: BoardContractRole[] = [];
  const answered = new Set<string>();
  const failed: string[] = [];
  const started = Date.now();
  // Workday says only how many days ago a role was posted, so a role the last
  // run had keeps its date and places, and its posting is not fetched again.
  const known = new Map<string, KnownRole>();
  for (const r of previous) if (r.ats === 'workday') known.set(r.id, { postedAt: r.postedAt, location: r.location, remote: r.remote, url: r.url });
  for (const r of previousContracts) if (r.ats === 'workday') known.set(r.id, { postedAt: r.postedAt, location: r.location, remote: r.remote, url: r.url, country: r.country, description: r.description, employmentType: r.employmentType });
  // Rippling roles work the same way, with their dates kept in FACTS too.
  for (const r of previous) if (r.ats === 'rippling') known.set(r.id, { postedAt: r.postedAt, location: r.location, remote: r.remote, url: r.url });
  for (const r of previousContracts) if (r.ats === 'rippling') known.set(r.id, { postedAt: r.postedAt, location: r.location, remote: r.remote, url: r.url, country: r.country, description: r.description, employmentType: r.employmentType });
  const facts = new Map<string, RoleFacts>();
  try { for (const [id, f] of Object.entries((JSON.parse(await readFile(FACTS, 'utf8')) as { roles: Record<string, RoleFacts> }).roles)) facts.set(id, f); } catch { /* first run */ }
  const ripplingListed = new Set<string>();
  const ripplingPages = { left: RIPPLING_PAGES_PER_RUN };
  const readOne = async (b: FullTimeBoard) => {
    const rippling = b.ats === 'rippling' ? await readRipplingAll(b, get, now, known, facts, { keepDays: KEEP_DAYS, shared: ripplingPages }) : null;
    const both = b.ats === 'workday' ? await readWorkdayAll(b, get, now, known, { keepDays: KEEP_DAYS })
      : b.ats === 'rippling' ? rippling
      : await readBoardAll(b, get, now);
    const roles = both?.fullTime ?? null;
    if (roles === null) { b.misses = (b.misses ?? 0) + 1; return; }
    contracts.push(...both!.contracts);
    delete b.misses;
    answered.add(boardKey(b));
    if (b.ats === 'workday' && !b.company) b.company = roles[0]?.company ?? both!.contracts[0]?.company;
    if (rippling) {
      for (const id of rippling.listed) ripplingListed.add(id);
      // The board's own title, such as "Boom Supersonic", names the company.
      if (!b.company && rippling.company) b.company = rippling.company;
    }
    if (roles.length && !b.company) {
      b.company = await boardName(b);
      if (b.company) for (const r of roles) r.company = b.company;
    }
    if (both!.contracts.length && !b.company) {
      b.company = await boardName(b);
    }
    if (b.company) for (const r of both!.contracts) r.company = b.company;
    fresh.push(...roles);
  };
  // Boards that still failed after their retries get one more slow pass at
  // the end, once the host has had time to cool down.
  const again: FullTimeBoard[] = [];
  const pass = async (boards: FullTimeBoard[], pools: Record<FullTimeAts, { workers: number; pauseMs: number }>, last: boolean) => {
    await Promise.all(ATS_ORDER.map(async ats => {
      const queue = boards.filter(b => b.ats === ats);
      const pool = pools[ats];
      await Promise.all(Array.from({ length: pool.workers }, async () => {
        for (let b = queue.shift(); b; b = queue.shift()) {
          try { await readOne(b); }
          catch (error) { if (last) failed.push(`${boardKey(b)} ${(error as Error).message}`); else again.push(b); }
          await sleep(pool.pauseMs);
        }
      }));
    }));
  };
  await pass(toRead, POOLS, false);
  if (again.length) {
    console.log(`Trying ${again.length} boards again after a pause.`);
    await sleep(30_000);
    await pass(again, { ashby: { workers: 2, pauseMs: 500 }, greenhouse: { workers: 2, pauseMs: 500 }, lever: { workers: 1, pauseMs: 1000 }, workday: { workers: 1, pauseMs: 2000 }, rippling: { workers: 1, pauseMs: 1000 } }, true);
  }
  const roles = collapseRoles(mergeRoles(previous, fresh, answered, now, KEEP_DAYS));
  // Contract roles from boards still on the list that this run did not read,
  // or that did not answer, stay until the board answers again. Roles posted
  // more than 45 days ago are not carried over, so a board that keeps failing
  // cannot hold stale roles on the site for ever.
  const listed = new Set(file.boards.filter(b => (b.misses ?? 0) < 3).map(boardKey));
  const carryFrom = Date.parse(now) - 45 * 86_400_000;
  contracts.push(...previousContracts.filter(r => {
    const k = contractBoardKey(r);
    return listed.has(k) && !answered.has(k) && (!r.postedAt || Date.parse(r.postedAt) >= carryFrom);
  }));
  const kept = file.boards.filter(b => (b.misses ?? 0) < 3);
  // A hot sweep reads only active boards, so the boards answered by the last
  // full sweep still describe how much of the list is covered.
  const boardsAnswered = hot ? Math.max(coverage, answered.size) : answered.size;
  const snapshot: FullTimeSnapshot = { updatedAt: now, boardsChecked: file.boards.length, boardsAnswered, keepDays: KEEP_DAYS, roles };
  await writeFile(OUT, JSON.stringify(snapshot) + '\n');
  await writeFile(CONTRACTS, JSON.stringify({ updatedAt: now, boardsAnswered, roles: contracts.sort((a, b) => (b.postedAt ?? '').localeCompare(a.postedAt ?? '')) }) + '\n');
  await writeFile(BOARDS, JSON.stringify({ ...file, updatedAt: now, boards: kept }, null, 1) + '\n');
  // A Rippling role is forgotten once its board answers without it. Facts for
  // boards that did not answer this run are kept for the next one.
  const keptFacts = Object.fromEntries([...facts].filter(([id]) => ripplingListed.has(id) || !answered.has(contractBoardKey({ id }))).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(FACTS, JSON.stringify({ updatedAt: now, roles: keptFacts }) + '\n');
  console.log(`${Object.keys(keptFacts).length} Rippling role dates kept, ${RIPPLING_PAGES_PER_RUN - ripplingPages.left} Rippling role pages read this run.`);
  const day = roles.filter(r => Date.parse(now) - Date.parse(r.postedAt) <= 86_400_000).length;
  console.log(`${contracts.length} contract roles saved for the contract feed.`);
  console.log(`${hot ? 'Hot sweep' : 'Full sweep'} of ${toRead.length} boards.`);
  console.log(`Read ${answered.size} of ${toRead.length} boards in ${Math.round((Date.now() - started) / 1000)}s. ${roles.length} matching roles kept, ${day} posted in the last 24 hours. ${file.boards.length - kept.length} dead boards dropped, ${failed.length} boards failed this run.`);
  for (const f of failed.slice(0, 10)) console.log(`  failed ${f}`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
