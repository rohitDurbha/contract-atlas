// What a visitor who is not signed in may see. Every route that returns roles
// needs a signed-in session once accounts are switched on. The teaser route
// gives a few cards for each page with no title, company, link or id, only
// where, what kind and when, so nothing about a role can be read from the
// page or its network traffic.
import { readFileSync, statSync } from 'node:fs';
import type { Database } from './database.js';
import type { FullTimeRole, FullTimeSnapshot } from './fulltime.js';
import { jobFeed } from './db.js';
import { startupJobs } from './startups/collect.js';
import { payText } from '../src/payLabel.js';

export const PROTECTED = [/^\/api\/jobs(\/|$)/, /^\/api\/startups\/(jobs|companies)$/, /^\/api\/fulltime$/, /^\/api\/role-vectors$/];
export const isProtected = (path: string) => PROTECTED.some(r => r.test(path));

// The Full-time snapshot is written by its workflow beside the database and
// read here, so the file is never served to the browser as it is.
let cached: { mtime: number; data: FullTimeSnapshot } | null = null;
export function fulltimeSnapshot(file: string): FullTimeSnapshot {
  try {
    const mtime = statSync(file).mtimeMs;
    if (!cached || cached.mtime !== mtime) cached = { mtime, data: JSON.parse(readFileSync(file, 'utf8')) as FullTimeSnapshot };
    return cached.data;
  } catch {
    return { updatedAt: new Date(0).toISOString(), boardsChecked: 0, boardsAnswered: 0, keepDays: 7, roles: [] };
  }
}

export interface TeaserCard { location: string | null; tags: string[]; pay: string | null; postedAt: string | null }
export interface Teaser { total: number; cards: TeaserCard[] }

// Times are rounded to the hour, so a teaser card cannot be matched to a role
// by its exact timestamp.
const hour = (iso: string | null | undefined) => (iso ? new Date(Math.floor(Date.parse(iso) / 3_600_000) * 3_600_000).toISOString() : null);
const COUNT = 9;

export async function teaser(db: Database, section: string, fulltimeFile: string): Promise<Teaser> {
  if (section === 'fulltime') {
    const roles: FullTimeRole[] = fulltimeSnapshot(fulltimeFile).roles;
    const day = Date.now() - 86_400_000;
    const recent = roles.filter(r => Date.parse(r.postedAt) >= day);
    return { total: recent.length, cards: [...recent].sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt)).slice(0, COUNT).map(r => ({ location: r.location, tags: [...(r.remote ? ['Remote'] : []), r.family, 'Full-time'], pay: r.pay, postedAt: hour(r.postedAt) })) };
  }
  if (section === 'startups') {
    const jobs = await startupJobs(db);
    const when = (j: { postedAt: string | null; firstSeenAt: string }) => Date.parse(j.postedAt ?? j.firstSeenAt);
    return { total: jobs.length, cards: [...jobs].sort((a, b) => when(b) - when(a)).slice(0, COUNT).map(j => ({ location: j.location, tags: [...(j.remote ? ['Remote'] : []), ...(j.employmentType ? [j.employmentType] : [])], pay: null, postedAt: hour(j.postedAt ?? j.firstSeenAt) })) };
  }
  const feed = await jobFeed(db, new URLSearchParams({ page: '1' }));
  return { total: feed.total, cards: feed.jobs.slice(0, COUNT).map(j => ({ location: j.location, tags: [j.workMode === 'Unspecified' ? 'Workplace not specified' : j.workMode, j.employmentType || 'Contract'], pay: !j.payMin && !j.payMax ? null : payText(j), postedAt: hour(j.postedAt ?? j.firstSeenAt) })) };
}
