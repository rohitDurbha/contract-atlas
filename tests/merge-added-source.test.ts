import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { mergeAddedSource } from '../scripts/merge-added-source';

const a = { id: 'added-acme', url: 'https://jobs.ashbyhq.com/acme', company: 'Acme' };
const b = { id: 'added-beta', url: 'https://boards.greenhouse.io/beta', company: 'Beta' };

describe('saving a source on top of the newest main', () => {
  it('adds a new source after the ones other runs saved first', () => {
    const { list, result } = mergeAddedSource([b], a);
    expect(result).toBe('added');
    expect(list.map(x => x.id)).toEqual(['added-beta', 'added-acme']);
  });

  it('skips a source that another run already saved under the same id or link', () => {
    expect(mergeAddedSource([a, b], a).result).toBe('unchanged');
    expect(mergeAddedSource([b], { ...a, id: 'added-acme-2', url: b.url }).result).toBe('unchanged');
  });

  it('replaces a rebuilt recipe in place, and skips it when the source is gone or unchanged', () => {
    const fixed = { ...a, recipe: { steps: 2 }, repairedAt: '2026-12-30T00:00:00Z' };
    const { list, result } = mergeAddedSource([a, b], fixed, 'added-acme');
    expect(result).toBe('replaced');
    expect(list).toEqual([fixed, b]);
    expect(mergeAddedSource([b], fixed, 'added-acme').result).toBe('unchanged');
    expect(mergeAddedSource([fixed, b], fixed, 'added-acme').result).toBe('unchanged');
  });
});

describe('the Add source workflow', () => {
  const workflow = readFileSync(new URL('../.github/workflows/add-source.yml', import.meta.url), 'utf8');

  it('gives each request its own concurrency group, so requests made in a row are never cancelled', () => {
    expect(workflow).toContain('group: contract-atlas-add-source-${{ inputs.repair_id || inputs.request_id || github.run_id }}');
    expect(workflow).not.toMatch(/group: contract-atlas-add-source\s*\n/);
  });

  it('saves through the merge script on top of the newest main and retries a refused push', () => {
    expect(workflow).toContain('merge-added-source.ts take "$SOURCE_ID"');
    expect(workflow).toContain('git reset -q --hard origin/main');
    expect(workflow).toContain('merge-added-source.ts put "$entry"');
    expect(workflow).toMatch(/for attempt in 1 2 3 4 5 6; do/);
  });
});
