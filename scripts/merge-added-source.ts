// Saves one checked source into server/added-sources.json on top of the
// newest main, so several Add source runs can finish at the same time.
//
// Each run checks its link against the main it started from. By the time it
// is ready to save, other runs may already have pushed their own sources, so
// the workflow takes the new entry out of its working copy, resets to the
// newest main, puts the entry back with this script and pushes, trying again
// when another run pushed first.
//
//   node --import tsx scripts/merge-added-source.ts take <id>          prints the entry as JSON
//   node --import tsx scripts/merge-added-source.ts put <file> [--replace <id>]
//
// put prints added, replaced or unchanged, and writes the file only when it
// changes.
import { readFileSync, writeFileSync } from 'node:fs';

const FILE = 'server/added-sources.json';

export interface Entry { id: string; url?: string; [key: string]: unknown }
export type MergeResult = 'added' | 'replaced' | 'unchanged';

/** Puts one entry into the list. A new entry is skipped when a source with
 * the same id or link is already there, which happens when two people add
 * the same board at once. A rebuilt recipe replaces its source in place, and
 * is skipped when that source was removed in the meantime. */
export function mergeAddedSource(list: Entry[], entry: Entry, replaceId?: string): { list: Entry[]; result: MergeResult } {
  if (replaceId) {
    const at = list.findIndex(x => x.id === replaceId);
    if (at < 0 || JSON.stringify(list[at]) === JSON.stringify(entry)) return { list, result: 'unchanged' };
    const next = list.slice();
    next[at] = entry;
    return { list: next, result: 'replaced' };
  }
  if (list.some(x => x.id === entry.id || (!!entry.url && x.url === entry.url))) return { list, result: 'unchanged' };
  return { list: [...list, entry], result: 'added' };
}

function readList(file: string): Entry[] {
  const list = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(list)) throw new Error(`${file} must hold a list.`);
  return list;
}

function main(args: string[]) {
  const [command, value] = args;
  if (command === 'take' && value) {
    const entry = readList(FILE).find(x => x.id === value);
    if (!entry) throw new Error(`No source with the id ${value} is in ${FILE}.`);
    process.stdout.write(JSON.stringify(entry));
    return;
  }
  if (command === 'put' && value) {
    const at = args.indexOf('--replace');
    const replaceId = at >= 0 ? args[at + 1] : undefined;
    const { list, result } = mergeAddedSource(readList(FILE), JSON.parse(readFileSync(value, 'utf8')), replaceId || undefined);
    if (result !== 'unchanged') writeFileSync(FILE, JSON.stringify(list, null, 2) + '\n');
    process.stdout.write(result + '\n');
    return;
  }
  throw new Error('Use "take <id>" or "put <file> [--replace <id>]".');
}

if (process.argv[1]?.endsWith('merge-added-source.ts')) {
  try { main(process.argv.slice(2)); } catch (error) { console.error((error as Error).message); process.exit(1); }
}
