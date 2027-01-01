// Workday board names and links. This module imports nothing, so the source
// list (server/sources.ts) can check a saved Workday board while the readers
// are still loading. See server/workday.ts for how a site is read.
export interface WorkdayBoard { host: string; tenant: string; site: string }

export const JOBS_HOST = /^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/;
export const SITE_HOST = /^wd\d+\.myworkdaysite\.com$/;
const NAME = /^[a-z0-9][a-z0-9_-]{0,80}$/;
const LOCALE = /^[a-z]{2}(?:-[a-z]{2})?$/;
const NOT_SITE = new Set(['wday', 'job', 'jobs', 'details', 'apply', 'login', 'userhome', 'favicon.ico', 'robots.txt', 'sitemap.xml', 'refreshfacet', 'assets', 'static', 'recruiting']);

/** The Workday board a link points to, or null when it is not one. */
export function parseWorkdayUrl(raw: string): WorkdayBoard | null {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  const host = u.hostname.toLowerCase();
  let parts: string[];
  try { parts = u.pathname.split('/').filter(Boolean).map(p => decodeURIComponent(p).toLowerCase()); } catch { return null; }
  const jobs = JOBS_HOST.exec(host);
  if (!jobs && !SITE_HOST.test(host)) return null;
  let tenant: string | undefined;
  let site: string | undefined;
  if (parts[0] === 'wday' && parts[1] === 'cxs') [tenant, site] = [parts[2], parts[3]];
  else {
    if (LOCALE.test(parts[0] ?? '') && parts[0] !== 'wday') parts = parts.slice(1);
    if (jobs) [tenant, site] = [jobs[1], parts[0]];
    else if (parts[0] === 'recruiting') [tenant, site] = [parts[1], parts[2]];
  }
  if (!tenant || !site || !NAME.test(tenant) || !NAME.test(site) || NOT_SITE.has(site)) return null;
  return { host, tenant, site };
}

export function workdaySlug(b: WorkdayBoard): string { return `${b.host}/${b.tenant}/${b.site}`; }
export function workdayFromSlug(slug: string): WorkdayBoard | null {
  const [host, tenant, site, ...rest] = slug.toLowerCase().split('/');
  if (rest.length || !host || !tenant || !site) return null;
  return parseWorkdayUrl(`https://${host}/wday/cxs/${tenant}/${site}`);
}
/** The public page people open, where every role link starts. */
export function workdayPage(b: WorkdayBoard): string {
  return SITE_HOST.test(b.host) ? `https://${b.host}/recruiting/${b.tenant}/${b.site}` : `https://${b.host}/${b.site}`;
}
export function workdayListUrl(b: WorkdayBoard): string { return `https://${b.host}/wday/cxs/${b.tenant}/${b.site}/jobs`; }
export function workdayDetailUrl(b: WorkdayBoard, externalPath: string): string { return `https://${b.host}/wday/cxs/${b.tenant}/${b.site}${externalPath}`; }
