// Run by the refresh after it saves the snapshot. Recipe sources that failed
// on this refresh are sent back to the AI investigator through the Add source
// workflow, which rebuilds the recipe. At most two are sent per refresh, and a
// source repaired or tried within the last day is left alone, so a site that
// is simply down cannot start a loop.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import type { AddedSource } from '../server/sources';

const DAY = 24 * 3600_000;
const MAX_PER_REFRESH = 2;

export function repairsDue(entries: AddedSource[], failing: Set<string>, now = Date.now()): AddedSource[] {
  return entries
    .filter(e => e.provider === 'Recipe' && failing.has(e.id))
    .filter(e => !e.repairedAt || now - Date.parse(e.repairedAt) > DAY)
    .filter(e => now - Date.parse(e.addedAt) > DAY / 4)
    .slice(0, MAX_PER_REFRESH);
}

async function main() {
  const entries = JSON.parse(await readFile('server/added-sources.json', 'utf8')) as AddedSource[];
  const db = new DatabaseSync('data/atlas.sqlite', { readOnly: true });
  const rows = db.prepare("SELECT id FROM sources WHERE provider='Recipe' AND status<>'healthy'").all() as { id: string }[];
  db.close();
  const due = repairsDue(entries, new Set(rows.map(r => r.id)));
  if (!due.length) { console.log('Every recipe source is healthy or was tried within the last day.'); return; }
  for (const e of due) {
    await promisify(execFile)('gh', ['workflow', 'run', 'add-source.yml', '--ref', 'main', '-f', `url=${e.url}`, '-f', `repair_id=${e.id}`, '-f', `company=${e.company}`, '-f', `country=${e.country}`]);
    console.log(`Asked the AI investigator to rebuild the recipe for ${e.company}.`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
