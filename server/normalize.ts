import { load } from 'cheerio/slim';
import type { Job } from '../src/types.js';
import type { SourceConfig } from './sources.js';
import { jobCountry, jobLocation } from './country.js';
import { payTerms } from './pay-terms.js';

export function plainText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return load(`<div>${value}</div>`)('div').text().replace(/\s+/g, ' ').trim();
}
export function descriptionText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const $=load(`<div id="description-root">${value}</div>`);
  $('script,style,iframe,form,button,nav').remove();
  $('br').replaceWith('\n');
  $('li').each((_,el)=>{$(el).prepend('\n• ');$(el).append('\n');});
  $('p,div,section,article,h1,h2,h3,h4,h5,h6,ul,ol,table,tr,blockquote').each((_,el)=>{$(el).prepend('\n');$(el).append('\n');});
  return $('#description-root').text().replace(/[^\S\n]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}
export function classify(title: string, sourceCategory = ''): string {
  const t = `${title} ${sourceCategory}`.toLowerCase();
  if (/data|analytics|business intelligence|machine learning|statistic|power bi|\btableau\b|\bsnowflake\b|\betl\b|quantitative/.test(t)) return 'Data & Analytics';
  if (/software|developer|engineer|programmer|\bsdet\b|\bqa\b|\blinux\b|cyber|cloud|devops|technical|systems/.test(t)) return 'Engineering & IT';
  if (/design|\bux\b|\bui\b|creative|artist/.test(t)) return 'Design & Creative';
  if (/\b(product|program|programme|project)s?\b/.test(t)) return 'Product & Operations';
  if (/market|content|communication|brand|sales/.test(t)) return 'Marketing & Sales';
  if (/finance|account|financial|audit|bank/.test(t)) return 'Finance & Accounting';
  if (/clinical|\blabs?\b|\blaborator|scient|medical|health|pharma|research/.test(t)) return 'Science & Healthcare';
  // Technical titles with none of the words above, checked last so that an
  // AI product manager or a bank's data role keeps its own category.
  if (/\bfull[- ]?stack\b|\bd[ée]veloppeu(r|se)s?\b|\barchitects?\b|\bred team(er|ing)?s?\b|\bpen(etration)? test(er|ing)?s?\b|\bopenshift\b|\bkubernetes\b|(^|[\s(])\.net\b|\bsql\b|\buat\b/.test(t)) return 'Engineering & IT';
  return 'Business & Operations';
}
export function safeUrl(value: unknown, base: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try { const u = new URL(value, base); return u.protocol === 'https:' ? u.toString().split('#')[0] : null; } catch { return null; }
}
export function date(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.valueOf()) ? null : d.toISOString();
}
// Some boards give the day an opening is scheduled to open, so a role can be
// listed and open for applications while its date sits weeks ahead. The feed
// only lists roles dated up to now, so such a role would stay hidden until
// that day and then look brand new. A posting date later than the moment the
// role is read is replaced by the moment it was first seen, which stays the
// same on every later refresh. A date in the past is kept even when it is
// later than the first sighting, because boards move it forward on a repost.
export function postedNotInFuture(postedAt: string | null | undefined, firstSeenAt: string, now: string): string | null {
  if (!postedAt) return null;
  const posted = Date.parse(postedAt), read = Date.parse(now);
  return Number.isFinite(posted) && Number.isFinite(read) && posted > read ? firstSeenAt : postedAt;
}
export function money(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}
export function workMode(value: unknown): Job['workMode'] {
  const text = String(value || '').toLowerCase();
  if (/hybrid/.test(text)) return 'Hybrid';
  if (/remote|telecommute/.test(text)) return 'Remote';
  if (/on.?site|office/.test(text)) return 'On-site';
  return 'Unspecified';
}
export function deriveSkills(description: string): string[] {
  const candidates = ['Python','SQL','Tableau','Power BI','Excel','JavaScript','TypeScript','React','AWS','Azure','Java','C++','Salesforce','SAP','Figma','R','Snowflake','Databricks','Kubernetes','GCP'];
  return candidates.filter(x => new RegExp(`(^|[^a-z])${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`,'i').test(description)).slice(0,8);
}
export function makeJob(source: SourceConfig, input: Partial<Job> & { sourceJobId: string; title: string; applyUrl: string }, now: string): Job | null {
  const applyUrl = safeUrl(input.applyUrl, source.url);
  const title = plainText(input.title).slice(0,240);
  if (!title || !applyUrl || !input.sourceJobId) return null;
  const description = descriptionText(input.description).slice(0,18000);
  const pay = payTerms(money(input.payMin), money(input.payMax), input.payPeriod, input.currency);
  return {
    id: `${source.id}:${input.sourceJobId}`,
    sourceId: source.id,
    sourceJobId: input.sourceJobId,
    company: source.company,
    title,
    location: jobLocation(input.location?.trim() || 'Location not specified', title),
    country: jobCountry(input.country, input.location ?? '', source.country, title),
    workMode: input.workMode || 'Unspecified',
    employmentType: plainText(input.employmentType) || 'Contract',
    category: classify(title, input.category),
    description,
    skills: input.skills?.length ? input.skills.slice(0,10) : deriveSkills(description),
    duration: input.duration || null,
    payMin: pay.min,
    payMax: pay.max,
    payPeriod: pay.period,
    currency: input.currency || null,
    postedAt: date(input.postedAt),
    firstSeenAt: now,
    lastSeenAt: now,
    applyUrl,
    provider: source.provider,
    active: true,
  };
}
