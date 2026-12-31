// What a visitor who is not signed in may see. Every route that returns roles
// needs a signed-in session once accounts are switched on, and so do the tools
// built on them: the source directory, refresh history, market trends and the
// weekly market note. The counts in /api/overview stay open for the page
// header. The teaser route gives exactly the roles the page shows in full,
// the company, place, kind and time of the first row of locked cards, and only
// a count for the cards under them, so nothing the page hides is ever sent.
import { readFileSync, statSync } from 'node:fs';
import type { Database } from './database.js';
import type { FullTimeRole, FullTimeSnapshot } from './fulltime.js';
import { jobFeed } from './db.js';
import { startupCompanies, startupJobs } from './startups/collect.js';
import { payText } from '../src/payLabel.js';

export const PROTECTED = [/^\/api\/jobs(\/|$)/, /^\/api\/startups\/(jobs|companies|described)$/, /^\/api\/fulltime(\/described)?$/, /^\/api\/role-vectors$/, /^\/api\/(sources|runs|trends|market-summary)$/];
export const isProtected = (path: string) => PROTECTED.some(r => r.test(path));

// The Full-time snapshot is written by its workflow beside the database and
// read here, so the file is never served to the browser as it is.
let cached: { file: string; mtime: number; data: FullTimeSnapshot } | null = null;
export function fulltimeSnapshot(file: string): FullTimeSnapshot {
  try {
    const mtime = statSync(file).mtimeMs;
    if (!cached || cached.file !== file || cached.mtime !== mtime) cached = { file, mtime, data: JSON.parse(readFileSync(file, 'utf8')) as FullTimeSnapshot };
    return cached.data;
  } catch {
    return { updatedAt: new Date(0).toISOString(), boardsChecked: 0, boardsAnswered: 0, keepDays: 7, roles: [] };
  }
}

export interface TeaserCard { company: string; location: string | null; tags: string[]; pay: string | null; postedAt: string | null }
export interface TeaserRole extends TeaserCard { title: string; source: string | null; href: string }
/** The roles shown in full, the first row of locked cards, and a count of the blank cards under them. */
export interface Teaser { total: number; shown: TeaserRole[]; cards: TeaserCard[]; blank: number }
/** How the page lays the teaser out: how many roles it shows in full and how many cards fit in a row. */
export interface TeaserLayout { open?: number; cols?: number }
const clamp = (v: number | undefined, lo: number, hi: number, fallback: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v!))) : fallback);

// Times on hidden cards are rounded to the hour, so a hidden card cannot be
// matched to a role by its exact timestamp.
const hour = (iso: string | null | undefined) => (iso ? new Date(Math.floor(Date.parse(iso) / 3_600_000) * 3_600_000).toISOString() : null);
export const SHOWN = 6;
const HIDDEN = 9;
const ATS: Record<string, string> = { ashby: 'Ashby', greenhouse: 'Greenhouse', lever: 'Lever' };

export async function teaser(db: Database, section: string, fulltimeFile: string, layout: TeaserLayout = {}): Promise<Teaser> {
  type Row = TeaserRole;
  // The page asks for what it will show, and asking for more never gets more
  // than SHOWN roles in full or one row of four locked cards.
  const open = clamp(layout.open, 0, SHOWN, 4), cols = clamp(layout.cols, 1, 4, 3);
  let rows: Row[] = [], total = 0;
  if (section === 'fulltime') {
    const day = Date.now() - 86_400_000;
    const recent = fulltimeSnapshot(fulltimeFile).roles.filter((r: FullTimeRole) => Date.parse(r.postedAt) >= day).sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt));
    total = recent.length;
    rows = recent.slice(0, open + HIDDEN).map(r => ({ title: r.title, company: r.company, source: `via ${ATS[r.ats] ?? r.ats}`, href: r.url, location: r.location, tags: [...(r.remote ? ['Remote'] : []), r.family, 'Full-time'], pay: r.pay, postedAt: r.postedAt }));
  } else if (section === 'startups') {
    const [jobs, companies] = await Promise.all([startupJobs(db), startupCompanies(db)]);
    const names = new Map(companies.map(c => [c.id, c]));
    const when = (j: { postedAt: string | null; firstSeenAt: string }) => Date.parse(j.postedAt ?? j.firstSeenAt);
    total = jobs.length;
    rows = [...jobs].sort((a, b) => when(b) - when(a)).slice(0, open + HIDDEN).map(j => ({ title: j.title, company: names.get(j.companyId)?.name ?? j.companyId, source: names.get(j.companyId)?.ats ? `via ${ATS[names.get(j.companyId)!.ats!] ?? 'careers page'}` : null, href: j.url, location: j.location, tags: [...(j.remote ? ['Remote'] : []), ...(j.employmentType ? [j.employmentType] : [])], pay: null, postedAt: j.postedAt ?? j.firstSeenAt }));
  } else {
    const feed = await jobFeed(db, new URLSearchParams({ page: '1' }));
    total = feed.total;
    rows = feed.jobs.slice(0, open + HIDDEN).map(j => ({ title: j.title, company: j.company, source: j.provider, href: j.applyUrl, location: j.location, tags: [j.workMode === 'Unspecified' ? 'Workplace not specified' : j.workMode, j.employmentType || 'Contract'], pay: !j.payMin && !j.payMax ? null : payText(j), postedAt: j.postedAt ?? j.firstSeenAt }));
  }
  const locked = rows.slice(open);
  return {
    total,
    shown: rows.slice(0, open),
    cards: locked.slice(0, cols).map(({ company, location, tags, pay, postedAt }) => ({ company, location, tags, pay, postedAt: hour(postedAt) })),
    blank: Math.max(0, locked.length - cols),
  };
}
