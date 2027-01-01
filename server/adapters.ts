import { insightFeed, inspyrFeed, tundraFeed } from './staffing-feeds.js';
import { load } from 'cheerio/slim';
import type { Job, Source } from '../src/types.js';
import type { SourceConfig } from './sources.js';
import { magnitFeed, opptlyFeed } from './public-feeds.js';
import { boardFeed } from './board-feed.js';
import { wordpressFeed } from './wpjm-feed.js';
import type { BoardContractRole } from './fulltime.js';
import { createRecipeSend, recipeFeed } from './recipe.js';
import { date, makeJob, money, plainText, safeUrl, workMode } from './normalize.js';

type RecordData = Record<string, any>;
export interface Collection {
  jobs: Job[];
  status: Source['status'];
  message: string;
  complete: boolean;
  advertisedCount?: number;
  retrievedCount?: number;
  retireExisting?: boolean;
}
export class FetchError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const NETWORK_CAUSES: Record<string, string> = {
  ENOTFOUND: 'host not found',
  EAI_AGAIN: 'DNS lookup failed',
  ECONNREFUSED: 'connection refused',
  ECONNRESET: 'connection reset',
  ETIMEDOUT: 'connection timed out',
  EHOSTUNREACH: 'host unreachable',
  UND_ERR_CONNECT_TIMEOUT: 'connection timed out',
  UND_ERR_HEADERS_TIMEOUT: 'no response headers in time',
  UND_ERR_SOCKET: 'connection closed',
  CERT_HAS_EXPIRED: 'certificate expired',
  ERR_TLS_CERT_ALTNAME_INVALID: 'certificate does not match the host',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'self-signed certificate',
  SELF_SIGNED_CERT_IN_CHAIN: 'self-signed certificate',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'certificate could not be verified',
};

/** Turns a collection error into a short message that keeps the network
 * cause Node's fetch hides behind a bare "fetch failed". */
export function describeError(error: unknown, fallback = 'Collection failed; existing roles retained.'): string {
  if (error === undefined || error === null) return fallback;
  if (!(error instanceof Error)) return String(error).slice(0, 200);
  if (error.name === 'TimeoutError') return 'Request timed out.';
  let cause: unknown = (error as { cause?: unknown }).cause;
  for (let depth = 0; depth < 4 && cause instanceof AggregateError && cause.errors.length; depth++) cause = cause.errors[0];
  if (!(cause instanceof Error)) return error.message.slice(0, 200);
  const detail = cause as Error & { code?: string; hostname?: string; address?: string; port?: number };
  const where = detail.hostname ?? (detail.address ? `${detail.address}${detail.port ? `:${detail.port}` : ''}` : '');
  const label = detail.code ? NETWORK_CAUSES[detail.code] ?? detail.message : detail.message;
  const code = detail.code ? `, ${[detail.code, where].filter(Boolean).join(' ')}` : '';
  return `${error.message} (${label}${code})`.slice(0, 200);
}

export async function fetchPublic(url: string, headers: Record<string,string> = {}, init?: { method: 'POST'; body: string }): Promise<string> {
  for (let attempt=0; attempt<2; attempt++) {
    // A POST is only the search request some boards (Workday) list roles with.
    const post = init ? { method: 'POST', body: init.body } : {};
    const response = await fetch(url, { ...post, headers: { 'User-Agent': 'ContractAtlas/1.0 (public contract job aggregator)', 'Accept': 'application/json,text/html;q=0.9', ...(init ? { 'Content-Type': 'application/json' } : {}), ...headers }, signal: AbortSignal.timeout(9000), redirect: init ? 'error' : 'follow' });
    if (response.ok) {
      const body = await response.text();
      if (body.length > 8_000_000) throw new Error('Response exceeded the collection size limit.');
      return body;
    }
    if (attempt === 0 && (response.status === 429 || response.status >= 500)) {
      const retry = Number(response.headers.get('retry-after')) || 1;
      if (retry > 2) throw new FetchError(response.status, 'Source requested a longer cooldown; retry on the next run.');
      await new Promise(r => setTimeout(r, retry * 1000));
      continue;
    }
    throw new FetchError(response.status, `Public source returned HTTP ${response.status}.`);
  }
  throw new Error('Source request failed.');
}

export function robotsAllowed(text: string, path: string): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let group: (typeof groups)[number] | undefined;
  for (const raw of text.split('\n')) {
    const line=raw.split('#')[0].trim(); const colon=line.indexOf(':');
    if (colon<0) continue;
    const key=line.slice(0,colon).trim().toLowerCase(), value=line.slice(colon+1).trim();
    if (key==='user-agent') {
      if (!group || group.rules.length) { group={agents:[],rules:[]}; groups.push(group); }
      group.agents.push(value.toLowerCase());
    } else if (group && ['allow','disallow'].includes(key) && value) group.rules.push({allow:key==='allow',path:value});
  }
  const specific=groups.filter(g=>g.agents.some(a=>a!=='*'&&'contractatlas'.startsWith(a)));
  const chosen=specific.length?specific:groups.filter(g=>g.agents.includes('*'));
  const matching=chosen.flatMap(g=>g.rules).filter(r=> {
    const pattern=r.path.replace(/[.+?^${}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*').replace(/\\\$$/,'$');
    return new RegExp(`^${pattern}`).test(path);
  }).sort((a,b)=>b.path.length-a.path.length || Number(b.allow)-Number(a.allow));
  return matching[0]?.allow ?? true;
}
async function checkRobots(source: SourceConfig) {
  const u=new URL(source.url);
  try {
    const robots=await fetchPublic(`${u.origin}/robots.txt`);
    if (!robots.includes('<html') && !robotsAllowed(robots,u.pathname)) throw new FetchError(403,'The source disallows automated collection on this path.');
  } catch (error) { if (error instanceof FetchError && (error.status === 403 || error.status === 401 || error.status === 429)) throw error; }
}

/** Contract roles from the Ashby, Greenhouse, Lever, Rippling and Workday
 * boards, which the Full-time workflow saves every hour. Each role keeps its own company. */
export async function jobBoardsFeed(source: SourceConfig, now: string, file = 'data/board-contract-roles.json'): Promise<Collection> {
  const { readFile } = await import('node:fs/promises');
  const data = JSON.parse(await readFile(file, 'utf8')) as { updatedAt: string; boardsAnswered: number; roles: BoardContractRole[] };
  const jobs: Job[] = [];
  for (const r of data.roles) {
    const job = makeJob(source, { sourceJobId: r.id, title: r.title, applyUrl: r.url, description: r.description, location: r.location || (r.remote ? 'Remote' : ''), country: r.country ?? undefined, workMode: r.remote ? 'Remote' : workMode(r.location), employmentType: r.employmentType, postedAt: r.postedAt, payMin: r.pay ? money(r.pay) : null, payPeriod: r.pay ? (/hour|\/hr/i.test(r.pay) ? 'hour' : 'year') : null }, now);
    if (job) jobs.push({ ...job, company: r.company });
  }
  const ageHours = (Date.parse(now) - Date.parse(data.updatedAt)) / 3_600_000;
  return { jobs, status: 'healthy', complete: ageHours < 24, advertisedCount: jobs.length, retrievedCount: jobs.length, message: `${jobs.length} contract roles from ${data.boardsAnswered.toLocaleString()} Ashby, Greenhouse, Lever, Rippling and Workday boards, read ${Math.max(0, Math.round(ageHours))} hours ago.${ageHours < 24 ? '' : ' The board read is overdue; previous listings retained.'}` };
}

const robotsCache=new Map<string,Promise<string>>();
/** True when robots.txt allows reading url. A missing or broken robots.txt allows it. */
export async function robotsOkFor(url: string): Promise<boolean> {
  const u=new URL(url);
  let text=robotsCache.get(u.origin);
  if (!text) { text=fetchPublic(`${u.origin}/robots.txt`).catch(()=>''); robotsCache.set(u.origin,text); }
  const body=await text;
  return body.includes('<html') || robotsAllowed(body,u.pathname);
}

export function parseHireHQ(source: SourceConfig, rows: RecordData[], now: string, metadata: RecordData): Job[] {
  const label=(key:string,code:unknown) => (metadata[key] || []).find((x:RecordData)=>String(x.code)===String(code))?.status || '';
  return rows.filter(r=>/contract|contingent|temp/i.test(label('job_job_type',r.job_type)) && (r.status===undefined || Number(r.status)===1)).map(r=> {
    const visible = r.pay_rate_visibility === true || String(r.pay_rate_visibility).toLowerCase() === 'true';
    const cur=label('job_currency',r.currency) || label('currency_currency',r.currency);
    const currency=/^[A-Z]{3}$/.test(cur)?cur:null;
    const period=label('job_payment_term',r.payment_term).replace(/^per\s*/i,'').toLowerCase();
    const domain=source.domain || source.id;
    const encoded=btoa(JSON.stringify({validDomainNames:domain,source:'C'}));
    return makeJob(source,{
      sourceJobId:String(r.job_id || ''),title:r.job_title,
      applyUrl:`https://candidate-v2.hirehq.ai/public/job-details?jobId=${encodeURIComponent(r.job_id)}&domain=${encodeURIComponent(encoded)}`,
      description:r.job_description_text,location:[r.city,r.state,r.country].filter(Boolean).join(', '),country:r.country,
      category:r.job_category,workMode:workMode(label('job_work_from',r.work_from)),postedAt:r.posted_on,
      payMin:visible?money(r.budget_minimum_per_payment_term):null,payMax:visible?money(r.budget_maximum_per_payment_term):null,
      payPeriod:visible?period:null,currency:visible?currency:null,
      duration:r.duration?`${r.duration} ${label('job_duration_type',r.duration_type) || 'units (see source)'}`:null,
    },now);
  }).filter((x):x is Job=>!!x);
}

let hireMetadata: RecordData | null = null;
async function hireHQ(source: SourceConfig, html: string, now: string): Promise<Collection> {
  const found=html.match(/https:\/\/services\.hirehq\.ai\/ats\/api\/v1\/public\/jobs\/domain\?validDomainName=([^&"'\s]+)/);
  const domain=found?.[1] || source.domain;
  if (!domain) return generic(source,html,now);
  const enriched={...source,domain};
  if (!hireMetadata) hireMetadata=JSON.parse(await fetchPublic('https://services.hirehq.ai/ats/api/v1/status/metadata')).metadata;
  let jobs:Job[]=[],complete=false,received=0,total:number|undefined;
  const seen=new Set<string>();
  for (let page=1;page<=30;page++) {
    const data=JSON.parse(await fetchPublic(`https://services.hirehq.ai/ats/api/v1/public/jobs/domain?validDomainName=${encodeURIComponent(domain)}&limit=100&page=${page}`));
    const rows=data.jobs;
    if (!Array.isArray(rows)) throw new Error('The source returned an unexpected job response.');
    if(rows.some((r:RecordData)=>!r.job_id || seen.has(String(r.job_id))))break;
    rows.forEach((r:RecordData)=>seen.add(String(r.job_id)));
    received+=rows.length;
    const count=Number(data.count);
    if(Number.isInteger(count)&&count>=0)total=count;
    jobs.push(...parseHireHQ(enriched,rows,now,hireMetadata!));
    if(total!==undefined && received>=total) { complete=seen.size===total; break; }
    if(!rows.length) {complete=total===undefined;break;}
  }
  return {jobs:unique(jobs),complete,advertisedCount:total,retrievedCount:seen.size,status:'healthy',message:`Public API collected ${jobs.length} contract roles; ${received} listing records retrieved${total===undefined?'':` of ${total} advertised`}${complete?' across all pages':'; full coverage has not been verified'}.`};
}

function eligibleTalentNet(r:RecordData):boolean {
  return !r.closed && !r.closedAt && !/closed|expired|draft|on hold|cancelled|withdrawn|archived/i.test(String(r.status || '')) && (!r.type || /contract|temp|contingent/i.test(String(r.type)));
}
export function parseTalentNet(source: SourceConfig, rows: RecordData[], now: string): Job[] {
  return rows.filter(eligibleTalentNet).map(r=> {
    const location=r.location || r.locations?.[0] || {};
    const title=typeof r.title==='object'?r.title?.name:r.title || r.name || r.jobTitle;
    const rate=r.rate || r.payRate || {};
    const id=r.id || r.uuid || r.sourceJobId || '';
    return makeJob(source,{
      sourceJobId:String(id),title,
      applyUrl:`${new URL(source.url).origin}/jobs/${encodeURIComponent(id)}`,
      description:r.description || r.jobDescription,
      location:typeof location==='string'?location:[location.city,location.state || location.code,typeof location.country==='string'?location.country:location.country?.name].filter(Boolean).join(', ') || location.address,
      country:location.countryCode || location.country?.name || location.country?.code || (typeof location.country==='string'?location.country:source.country),
      workMode:workMode(r.workplaceType || r.workType || r.remoteType || (r.isRemote?'remote':null)),category:r.category?.name || r.category,
      postedAt:r.publishedOrCreatedTime || r.publishedAt || r.publishedDate || r.postedAt || r.createdAt,
      duration:r.durationText || (typeof r.duration==='string'?r.duration:null),
      payMin:money(r.payRangeMin ?? r.rateMin ?? r.minRate ?? rate.min),payMax:money(r.payRangeMax ?? r.rateMax ?? r.maxRate ?? rate.max),
      currency:r.payRangeCurrency || (typeof r.currency==='string'?r.currency:rate.currency),
      payPeriod:r.payRangeUnit || r.rateUnit || rate.unit || null,
      skills:Array.isArray(r.skills)?r.skills.map((s:RecordData|string)=>typeof s==='string'?s:s.name).filter(Boolean):[],
    },now);
  }).filter((x):x is Job=>!!x);
}
async function talentNet(source: SourceConfig, html: string, now: string): Promise<Collection> {
  const tenant=html.match(/window\.tenant\s*=\s*['"]([^'"]+)['"]/)?.[1];
  const env=html.match(/window\.env\s*=\s*['"]([^'"]+)['"]/)?.[1];
  if (!tenant || !env) return generic(source,html,now);
  const config=JSON.parse(await fetchPublic(`${new URL(source.url).origin}/${encodeURIComponent(env)}/${encodeURIComponent(tenant)}.json`));
  const api=new URL(config.endpoints.api);
  if (!api.hostname.endsWith('.talentnet.community')) throw new Error('The source API host is outside the allowed provider.');
  let jobs:Job[]=[],complete=false,received=0,advertisedCount:number|undefined,malformed=false;
  const seenPages=new Set<string>();
  const seenIds=new Set<string>();
  for (let page=1;page<=50;page++) {
    const data=JSON.parse(await fetchPublic(`${api.origin}/api/community/jobs/search?limit=100&page=${page}`,{'x-tenant':config.tenant || tenant,'Accept-Language':'en','x-spa-type':'community','X-Requested-With':'XMLHttpRequest'}));
    const rows=data.data || data.jobs;
    if (!Array.isArray(rows)) throw new Error('The source returned an unexpected job response.');
    const fingerprint=JSON.stringify(rows.map((r:RecordData)=>r.id || r.uuid));
    if(rows.length && seenPages.has(fingerprint)) throw new Error('The source repeated a page; full coverage could not be verified.');
    seenPages.add(fingerprint);
    received+=rows.length;
    rows.forEach((r:RecordData)=>{if(r.id || r.uuid || r.sourceJobId) seenIds.add(String(r.id || r.uuid || r.sourceJobId));else malformed=true;});
    const total=Number(data.meta?.totalCount ?? data.meta?.total ?? data.meta?.totalItems);
    if(Number.isFinite(total) && total>=0) advertisedCount=total;
    const parsed=parseTalentNet(source,rows,now);
    if(parsed.length<rows.filter(eligibleTalentNet).length) malformed=true;
    jobs.push(...parsed);
    const pageCount=Number(data.meta?.pageCount);
    // Providers may cap page size below the requested limit. Metadata, not row length, decides completion.
    if((advertisedCount!==undefined && received>=advertisedCount) || (pageCount>0 && page>=pageCount) || (!rows.length)) {
      complete=advertisedCount===undefined || received>=advertisedCount;break;
    }
    if(advertisedCount===undefined && !(pageCount>0) && rows.length<100) {complete=true;break;}
  }
  complete=complete && !malformed && (advertisedCount===undefined || seenIds.size>=advertisedCount);
  jobs=unique(jobs);
  return {jobs,complete,advertisedCount,retrievedCount:seenIds.size,status:'healthy',message:`Public listing API collected ${jobs.length} contract roles across all ${complete?'available':'retrieved'} pages${advertisedCount!==undefined?`; ${advertisedCount} records advertised`:''}${complete?'':'; full coverage has not been verified'}.`};
}

export function parseJSONLD(source: SourceConfig, html: string, now: string): Job[] {
  const $=load(html), rows:RecordData[]=[];
  const walk=(data:any):void=> {
    if (Array.isArray(data)) {data.forEach(walk);return;}
    if (!data || typeof data!=='object') return;
    const types=Array.isArray(data['@type'])?data['@type']:[data['@type']];
    if (types.includes('JobPosting')) rows.push(data);
    for (const key of ['@graph','itemListElement','item','mainEntity']) if(data[key]) walk(data[key]);
  };
  $('script[type="application/ld+json"]').each((_,s)=> {try {walk(JSON.parse($(s).text()));} catch { /* ignore unrelated invalid metadata */ } });
  return rows.filter(r=> {
    const type=String(r.employmentType || '');
    if (type && !/contract|temp|contingent/i.test(type)) return false;
    return source.contractOnly || /contract|temp|contingent/i.test(type);
  }).filter(r=>!r.validThrough || !date(r.validThrough) || date(r.validThrough)!>now).map(r=> {
    const addr=r.jobLocation?.address || r.jobLocation?.[0]?.address || {};
    const sal=r.baseSalary || {},val=sal.value || {};
    const apply=safeUrl(r.url || r.identifier?.url,source.url);
    if (!apply) return null;
    return makeJob(source,{
      sourceJobId:String(r.identifier?.value || apply),title:r.title,applyUrl:apply,description:r.description,
      location:[addr.addressLocality,addr.addressRegion,addr.addressCountry].filter(Boolean).join(', '),
      country:typeof addr.addressCountry==='string'?addr.addressCountry:source.country,workMode:workMode(r.jobLocationType),
      postedAt:r.datePosted,payMin:money(val.minValue || val.value),payMax:money(val.maxValue),payPeriod:val.unitText?.toLowerCase(),currency:sal.currency,
    },now);
  }).filter((x):x is Job=>!!x);
}
/** Links on the same host that look like single job pages, such as
 * /jobs/1234-data-engineer. The link checker and the refresh share this rule. */
export function jobDetailLinks(html: string, pageUrl: string): string[] {
  const $=load(html); const urls=new Set<string>(); const base=new URL(pageUrl);
  $('a[href]').each((_,a)=> {
    const href=safeUrl($(a).attr('href'),pageUrl);
    if (!href) return;
    const u=new URL(href);
    if (u.hostname===base.hostname && /\/(?:jobs?|job-details|opportunities)\/(?!search|categories|apply)[^/?]{5,}/i.test(u.pathname)) urls.add(href);
  });
  return [...urls];
}
function unique(jobs:Job[]):Job[] {return [...new Map(jobs.map(j=>[j.id,j])).values()];}
async function generic(source: SourceConfig, html: string, now: string): Promise<Collection> {
  let jobs=parseJSONLD(source,html,now);
  if (jobs.length) return {jobs,complete:false,status:'healthy',message:`Collected ${jobs.length} structured job records; completeness is not guaranteed.`};
  // Public detail pages may expose JobPosting even when the listing page is a JS shell.
  const detailUrls=jobDetailLinks(html,source.url).slice(0,60);
  for (let offset=0;offset<detailUrls.length;offset+=4) {
    const results=await Promise.allSettled(detailUrls.slice(offset,offset+4).map(async url=>parseJSONLD(source,await fetchPublic(url),now)));
    for (const result of results) if(result.status==='fulfilled') jobs.push(...result.value);
  }
  jobs=unique(jobs);
  if (jobs.length) return {jobs,complete:false,status:'healthy',message:`Collected ${jobs.length} contract roles from public detail pages; additional pages may exist.`};
  // Static empty-state templates are common in JS portals. They cannot prove a board is empty.
  return {jobs:[],complete:false,status:'needs_adapter',message:'No structured listings were readable. The portal needs a provider adapter or browser rendering. Open the original source to browse.'};
}

export async function collectSource(source: SourceConfig, now = new Date().toISOString()): Promise<Collection> {
  try {
    if(source.provider==='TalentNet') {
      // Discover the published JSON feed from the permitted landing page, rather than crawling the JS search route.
      // This is the site's unauthenticated listing API. Never send a candidate token or request private endpoints.
      const landing={...source,url:`${new URL(source.url).origin}/`};
      await checkRobots(landing);
      return await talentNet(source,await fetchPublic(landing.url),now);
    }
    // A board's public listing API is made for job aggregators, so robots.txt
    // on the company's careers site does not apply to it.
    if (source.provider==='Board') return await boardFeed(source,now,(url,init)=>fetchPublic(url,{},init));
    await checkRobots(source);
    if (source.id==='insightglobal') {
      await checkRobots({...source,url:'https://insightglobal.com/all/jobs'});
      return await insightFeed(source,now,fetchPublic);
    }
    if (source.id==='tundra') {
      await checkRobots({...source,url:new URL('/wp-json/wp/v2/matador-job-listings',source.url).href});
      return await tundraFeed(source,now,fetchPublic);
    }
    if (source.provider==='Job boards') return await jobBoardsFeed(source,now);
    if (source.provider==='Recipe' && source.recipe) {
      await checkRobots(source);
      return await recipeFeed(source,now,createRecipeSend({robots:robotsOkFor}));
    }
    if (source.provider==='WordPress' && source.api) {
      await checkRobots({...source,url:`${source.api}wp/v2/job-listings`});
      return await wordpressFeed(source,now,fetchPublic);
    }
    const html=await fetchPublic(source.id==='inspyr'?`${source.url}?_paged=1`:source.url);
    if (source.id==='inspyr') return await inspyrFeed(source,html,now,fetchPublic);
    if (source.provider==='KellyOCG') return await hireHQ(source,html,now);
    if (source.provider==='Magnit') return await magnitFeed(source,html,now,fetchPublic);
    if (source.provider==='Raise') return await opptlyFeed(source,html,now,fetchPublic,checkRobots);
    return await generic(source,html,now);
  } catch (error) {
    const blocked=error instanceof FetchError && [401,403,429].includes(error.status);
    return {jobs:[],complete:false,status:blocked?'blocked':'error',message:describeError(error)};
  }
}
