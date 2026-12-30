import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REFRESH_SLOT_MINUTES, REFRESH_STEP_ASIDE_MINUTES, nextRefreshWindow } from '../server/policy';

const refresh = readFileSync(new URL('../.github/workflows/refresh.yml', import.meta.url), 'utf8');

describe('next refresh window', () => {
  it('names the first backup slot after the step-aside window when the last run is recent', () => {
    // A run at 15:35 steps aside until 16:25, so the next slot is 16:38.
    expect(nextRefreshWindow('2026-12-30T15:35:08Z', Date.parse('2026-12-30T15:40:00Z'))).toBe('2026-12-30T16:38:00.000Z');
  });

  it('names the next slot from now when the last run is overdue, never now itself', () => {
    // At 17:10 with the last run at 15:35, the next attempt is 17:23.
    expect(nextRefreshWindow('2026-12-30T15:35:08Z', Date.parse('2026-12-30T17:10:25Z'))).toBe('2026-12-30T17:23:00.000Z');
  });

  it('rolls over the hour and the day', () => {
    expect(nextRefreshWindow('2026-12-31T23:00:00Z', Date.parse('2026-12-31T23:54:00Z'))).toBe('2027-01-01T00:08:00.000Z');
  });

  it('counts a slot that starts exactly at the boundary', () => {
    expect(nextRefreshWindow('2026-12-30T15:33:00Z', Date.parse('2026-12-30T15:34:00Z'))).toBe('2026-12-30T16:23:00.000Z');
  });
});

describe('refresh workflow schedule', () => {
  it('tries the backup at every policy slot', () => {
    const cron = refresh.match(/- cron: '([^']+)'/)?.[1];
    expect(cron).toBe(`${REFRESH_SLOT_MINUTES.join(',')} * * * *`);
  });

  it('steps aside after the last published run, not after any workflow run', () => {
    expect(refresh).toContain('/api/overview');
    expect(refresh).toContain(`-lt ${REFRESH_STEP_ASIDE_MINUTES * 60} ]`);
    expect(refresh).toContain('refresh.yml/runs?status=in_progress');
  });

  it('holds the concurrency group on the collecting job so a skipped backup never cancels a pending push', () => {
    expect(refresh).not.toMatch(/^concurrency:/m);
    expect(refresh).toMatch(/needs\.due\.outputs\.run == 'true'\n(?:\s*#.*\n)*\s*concurrency:\n\s*group: contract-atlas-refresh\n\s*cancel-in-progress: false/);
  });
});
