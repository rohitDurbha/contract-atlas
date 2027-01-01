// Full-time roles for the Full-time tab. Every hour a workflow reads the
// public job board APIs of Ashby, Greenhouse and Lever for a long list of
// company boards, plus Rippling boards and the Workday career sites added
// through the site and keeps entry and mid-level roles in the United States or
// remote, across the same kinds of work as the contract feed: software, data,
// AI and ML, research and analyst roles, engineering and IT, design, product,
// business and operations, finance, marketing and sales, and science and
// healthcare. The tab
// shows the ones posted in the last 24 hours by default. None of this touches
// the contract feed, which stays contract-only.

export type FullTimeAts = 'ashby' | 'greenhouse' | 'lever' | 'workday' | 'rippling';
export interface FullTimeBoard { ats: FullTimeAts; slug: string; company?: string; misses?: number }
export const ROLE_FAMILIES = ['Software', 'Data', 'AI/ML', 'Research', 'Analyst', 'Engineering & IT', 'Design & Creative', 'Product', 'Business & Operations', 'Finance & Accounting', 'Marketing & Sales', 'Science & Healthcare'] as const;
export type RoleFamily = typeof ROLE_FAMILIES[number];
export interface FullTimeRole {
  id: string;
  ats: FullTimeAts;
  board: string;
  company: string;
  title: string;
  family: RoleFamily;
  location: string;
  remote: boolean;
  postedAt: string;
  firstSeenAt: string;
  url: string;
  team: string | null;
  pay: string | null;
  /** Postings of one opening that the board lists in several places share
   * this key. Greenhouse gives every opening an internal job id, Lever repeats
   * the same description, and Ashby already lists every place in one posting. */
  job?: string;
}
export interface FullTimeSnapshot {
  updatedAt: string;
  boardsChecked: number;
  boardsAnswered: number;
  /** Days of roles kept in the file. The tab shows 24 hours by default. */
  keepDays: number;
  roles: FullTimeRole[];
}
type Get = (url: string) => Promise<string>;

/** A contract role found on the same boards, for the contract feed. */
export interface BoardContractRole {
  id: string;
  ats: FullTimeAts;
  company: string;
  title: string;
  location: string;
  country: string | null;
  remote: boolean;
  employmentType: string;
  postedAt: string | null;
  url: string;
  description: string;
  pay: string | null;
}
// Contract wording in a placement type or a title. Kept here so this module
// imports nothing from the contract feed.
const CONTRACT_WORDS = /\bcontract(?:or|-to-hire| to hire)?\b|\btemporary\b|\btemp\b|temp[- ]?to[- ]?(?:perm|hire)|\bfreelance\b|\bfixed[- ]term\b|\bcontingent\b|\b1099\b|\bc2h\b|\bc2c\b/i;
export function isBoardContract(title: string, employment: string | null | undefined): boolean {
  if (employment && CONTRACT_WORDS.test(employment)) return true;
  // Greenhouse has no placement field, so a title that says contract counts.
  return /\((?:[^)]*\b)?(?:contract|contractor|temporary|temp|freelance|fixed[- ]term)\b[^)]*\)|\bcontract(?:or)?\s*[-–:]|[-–:]\s*contract(?:or)?\b|^contract\b/i.test(title);
}
// Mirrors the technical title terms the contract feed shows (server/db.ts),
// kept here so this file stays free of database imports.
const TECHNICAL_CONTRACT = /\b(?:software|developer|programmer|front ?end|back ?end|full ?stack|devops|devsecops|site reliability|sre|data|analytics|business intelligence|database|machine learning|deep learning|artificial intelligence|ai|ml|llm|nlp|computer vision|research(?:er)?|applied scientist|qa|sdet|test automation|cloud|platform engineer|bioinformatics|computational|statistician|java|python|\.net|javascript|typescript|react|angular|node\.?js|golang|ruby|php|scala|kotlin|ios|android|firmware|release engineer|aws|azure|gcp|kubernetes|databricks|snowflake|power bi|tableau|etl|sql|quantitative|engineer(?:ing)?)\b/i;
/** True for titles the contract feed shows, so a reader can skip the others early. */
export function technicalContractTitle(title: string): boolean { return TECHNICAL_CONTRACT.test(title); }
// Some companies keep a second board that only their own staff can apply
// through, such as Lush's "Internal Job Board" or Coupang's "coupanginternal",
// and a few boards are sandboxes for testing. Their roles are not open to the
// public, so neither tab lists them. Internal medicine practices keep theirs.
const INTERNAL_SLUG = /internal(?!medicine)|sandbox|employeeopenings|employeesonly|referralboard/i;
const INTERNAL_NAME = /\binternal\b(?!\s*medicine)|\bsandbox\b|\bemployees? only\b/i;
export function internalBoard(board: { slug: string; company?: string }, company?: string | null): boolean {
  return INTERNAL_SLUG.test(board.slug) || [board.company, company].some(n => !!n && INTERNAL_NAME.test(n));
}

// Boards often name the company with the page it lives on, as in "Rubrik Job
// Board", "HackerRank Careers" or "Veo - Operations Careers". The card shows
// only the company, and one company keeps one name across its boards.
export function cleanCompanyName(raw: string): string {
  const name = raw.replace(/\s+/g, ' ').trim();
  const clean = name
    .replace(/\s+[-–|:]\s+[^-–|:]*\b(?:careers?|job board|jobs board)\b[^-–|:]*$/i, '')
    .replace(/\s+(?:careers?(?:\s+(?:page|site))?|job board|jobs board)$/i, '')
    .trim();
  return clean || name;
}

// Greenhouse has no placement field, so the title is the only place a board
// says a role is part-time, per diem, casual, seasonal or temporary. A title
// that offers part-time or full-time stays, and temporary work never counts
// as full-time even when its hours do.
const NOT_FULL_TIME = /\bpart[- ]?time\b|\bprn\b|\bper[- ]diem\b|\bcasual\b(?!\s+games?\b)|\bseasonal\b/i;
export function fullTimeTitle(title: string): boolean {
  // "Contract Specialist" is a full-time job, so only a marked contract counts.
  if (/\btemporary\b|\btemp\b|\((?:[^)]*\b)?(?:contract|contractor|freelance|fixed[- ]term)\b[^)]*\)|[-–:]\s*contract(?:or)?\b/i.test(title)) return false;
  return !NOT_FULL_TIME.test(title) || /\bfull[- ]?time\b/i.test(title);
}

function titleCaseSlug(slug: string): string {
  return slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).trim();
}
export function contractRole(board: FullTimeBoard, raw: { id: string; title: string; location: string; remote: boolean; country?: string | null; postedAt: string | null; url: string; employment?: string | null; description?: string | null; pay?: string | null; company?: string | null }): BoardContractRole | null {
  const title = raw.title.replace(/\s+/g, ' ').trim();
  if (!title || !raw.url.startsWith('https://') || !isBoardContract(title, raw.employment) || internalBoard(board, raw.company)) return null;
  // The contract feed is technical and US or remote, so other roles are left on the board.
  if (!TECHNICAL_CONTRACT.test(title) || !inUsOrRemote(raw.location, raw.remote, raw.country)) return null;
  const posted = raw.postedAt ? new Date(raw.postedAt) : null;
  return {
    id: `${board.ats}:${board.slug}:${raw.id}`,
    ats: board.ats,
    company: cleanCompanyName(raw.company?.trim() || board.company || titleCaseSlug(board.slug)),
    title,
    location: raw.location,
    country: raw.country ?? null,
    remote: raw.remote,
    employmentType: raw.employment && CONTRACT_WORDS.test(raw.employment) ? raw.employment.replace(/([a-z])([A-Z])/g, '$1 $2') : 'Contract',
    postedAt: posted && !Number.isNaN(posted.getTime()) ? posted.toISOString() : null,
    url: raw.url,
    description: (raw.description ?? '').slice(0, 6_000),
    pay: raw.pay?.trim() || null,
  };
}

/** Contract roles on one board's API response. */
export function boardContracts(board: FullTimeBoard, body: string): BoardContractRole[] {
  const data = JSON.parse(body);
  const out: (BoardContractRole | null)[] = [];
  if (board.ats === 'ashby') for (const j of (data.jobs ?? []).filter((x: any) => x?.isListed !== false)) out.push(contractRole(board, { id: String(j.id), title: String(j.title ?? ''), location: [j.location, ...(j.secondaryLocations ?? []).map((s: any) => s?.location)].filter(Boolean).join(' / '), remote: !!j.isRemote || j.workplaceType === 'Remote', country: j.address?.postalAddress?.addressCountry ?? null, postedAt: j.publishedAt ?? null, url: String(j.jobUrl ?? ''), employment: j.employmentType ?? null, description: j.descriptionPlain ?? null, pay: j.compensation?.scrapeableCompensationSalarySummary ?? null }));
  else if (board.ats === 'greenhouse') for (const j of data.jobs ?? []) out.push(contractRole(board, { id: String(j.id), title: String(j.title ?? ''), location: String(j.location?.name ?? ''), remote: /\bremote\b/i.test(String(j.location?.name ?? '')), postedAt: j.first_published ?? null, url: String(j.absolute_url ?? ''), company: j.company_name ?? null }));
  else for (const j of Array.isArray(data) ? data : []) out.push(contractRole(board, { id: String(j.id), title: String(j.text ?? ''), location: String(j.categories?.location ?? ''), remote: j.workplaceType === 'remote', country: j.country ?? null, postedAt: typeof j.createdAt === 'number' ? new Date(j.createdAt).toISOString() : null, url: String(j.hostedUrl ?? ''), employment: j.categories?.commitment ?? null, description: j.descriptionPlain ?? null }));
  return out.filter((r): r is BoardContractRole => !!r);
}

// What the tab is for, in the order a title is classified. AI and ML comes
// before Software so "ML Engineer" lands in AI/ML, Research before Data so
// "Research Scientist" lands in Research, Design before Product so "Product
// Designer" is a design role, and the broad engineering rule comes after the
// software one.
const FAMILY_RULES: [RoleFamily, RegExp][] = [
  ['Research', /\bresearch(?:er|ers)?\b/i],
  ['AI/ML', /\bmachine[- ]learning\b|\b(?:ai|ml|ai\/ml|aiml|genai|llm|nlp|computer vision|deep learning)\s*(?:\/\s*ml\s*)?(?:engineer|scientist|developer|specialist|researcher)\b|\bartificial intelligence\b|\bapplied scientist\b/i],
  ['Data', /\bdata (?:engineer|scientist|engineering|science)\b|\banalytics engineer\b/i],
  ['Analyst', /\banalyst\b/i],
  ['Software', /\bsoftware (?:engineer|developer|development engineer)\b|\bswe\b|\b(?:back[- ]?end|front[- ]?end|full[- ]?stack)\s+(?:software\s+)?(?:engineer|developer)\b|\bengineer,?\s+software\b/i],
  ['Design & Creative', /\b(?:designer|design engineer|ux|ui\/ux|user experience|user interface|graphic|illustrator|animator|creative|copywriter|video editor|videographer|photographer|art director)\b/i],
  ['Product', /\bproduct (?:manager|owner|management|operations|specialist|associate|analyst|marketing manager)\b|\b(?:program|project) (?:manager|coordinator|associate)\b|\bscrum master\b|\bdelivery manager\b/i],
  ['Science & Healthcare', /\b(?:scientist|biolog\w*|chemist|chemistry|biochem\w*|lab(?:oratory)? (?:technician|associate|assistant|specialist)|research associate|clinical|nurse|nursing|physician|medical|pharmac\w*|therapist|healthcare|patient|bioinformatic\w*|genomic\w*|microbiolog\w*|toxicolog\w*|regulatory affairs|quality control|veterinar\w*|dental|epidemiolog\w*)\b/i],
  ['Engineering & IT', /\b(?:devops|site reliability|sre|platform|infrastructure|cloud|security|cybersecurity|network|systems? (?:engineer|administrator|analyst)|sysadmin|it (?:support|specialist|technician|administrator|engineer)|help ?desk|desktop support|technical support|support engineer|solutions? (?:engineer|architect)|sales engineer|qa|quality assurance|test engineer|sdet|automation|firmware|embedded|hardware|electrical|mechanical|manufacturing|process engineer|civil|database administrator|dba|ios|android|mobile|web developer|developer|engineer|technician|architect)\b/i],
  ['Finance & Accounting', /\b(?:accountant|accounting|finance|financial|fp&a|tax|audit|auditor|payroll|bookkeep\w*|treasury|billing|accounts (?:payable|receivable)|underwrit\w*|actuar\w*|investment|investor relations|credit|controller)\b/i],
  ['Marketing & Sales', /\b(?:marketing|marketer|growth|seo|sem|content (?:writer|strategist|creator|specialist)|social media|communications|public relations|pr (?:specialist|manager|coordinator)|brand|community|partnerships?|sales|account executive|account manager|business development|bdr|sdr|lead generation|demand generation|go[- ]to[- ]market|gtm|customer acquisition)\b/i],
  ['Business & Operations', /\b(?:operations|ops|bizops|strategy|strategic|supply chain|logistics|procurement|purchasing|buyer|planner|coordinator|administrator|administrative|office|executive assistant|assistant|recruiter|recruiting|talent|people (?:partner|operations|ops)|human resources|hr|customer success|customer support|support specialist|customer experience|implementation|onboarding|legal|paralegal|counsel|attorney|compliance|policy|specialist|associate|generalist)\b/i],
];
// Seniority and non-full-time words from the search, plus their common forms.
const EXCLUDED = /\b(?:senior|sr\.?|staff|principal|lead|leader|leads|manager|mgr|director|head of|vp|vice president|chief|intern|interns|internship|co-?op|apprentice|fellowship)\b/i;

// Managers of a product, project, account or campaign are usually mid-level
// individual roles, so those words do not count as seniority. "Lead
// generation" is not a lead role either, and a staff accountant is an
// early-career title.
const NOT_SENIOR = /\b(?:product|program|project|account|marketing|content|community|social media|customer success|partner(?:ship)?s?|brand|campaign|delivery)\s+manager\b|\blead (?:generation|gen)\b|\bstaff (?:accountant|auditor|nurse|pharmacist|accounting)\b/gi;
export function roleFamily(title: string): RoleFamily | null {
  if (EXCLUDED.test(title.replace(NOT_SENIOR, 'role'))) return null;
  for (const [family, rule] of FAMILY_RULES) if (rule.test(title)) return family;
  return null;
}

const US_STATES = ['alabama', 'alaska', 'arizona', 'arkansas', 'california', 'colorado', 'connecticut', 'delaware', 'florida', 'georgia', 'hawaii', 'idaho', 'illinois', 'indiana', 'iowa', 'kansas', 'kentucky', 'louisiana', 'maine', 'maryland', 'massachusetts', 'michigan', 'minnesota', 'mississippi', 'missouri', 'montana', 'nebraska', 'nevada', 'new hampshire', 'new jersey', 'new mexico', 'new york', 'north carolina', 'north dakota', 'ohio', 'oklahoma', 'oregon', 'pennsylvania', 'rhode island', 'south carolina', 'south dakota', 'tennessee', 'texas', 'utah', 'vermont', 'virginia', 'washington', 'west virginia', 'wisconsin', 'wyoming', 'district of columbia'];
const STATE_CODES = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';
const US_CITIES = /\b(?:san francisco|new york|nyc|seattle|austin|boston|chicago|los angeles|denver|atlanta|miami|palo alto|mountain view|menlo park|sunnyvale|san jose|san diego|redwood city|south san francisco|oakland|berkeley|cambridge, ma|washington,? d\.?c|bay area|silicon valley|brooklyn|pittsburgh|philadelphia|dallas|houston|phoenix|salt lake city|minneapolis|detroit|raleigh|durham|nashville|portland, or|irvine|santa clara|santa monica|boulder)\b/i;
const US_TEXT = new RegExp(`\\b(?:united states|usa|u\\.s\\.a?\\.?|us|america)\\b|,\\s*(?:${STATE_CODES})\\b|\\b(?:${US_STATES.join('|')})\\b`, 'i');
// Places that mean a role is outside the United States even when it says remote.
const ABROAD = /\b(?:canada|toronto|vancouver|montreal|ontario|united kingdom|uk|england|london|scotland|ireland|dublin|germany|berlin|munich|france|paris|spain|madrid|barcelona|portugal|lisbon|netherlands|amsterdam|poland|warsaw|india|bangalore|bengaluru|hyderabad|pune|mumbai|delhi|gurgaon|chennai|singapore|japan|tokyo|korea|seoul|china|beijing|shanghai|hong kong|taiwan|australia|sydney|melbourne|new zealand|brazil|são paulo|sao paulo|mexico|argentina|colombia|chile|israel|tel aviv|emea|apac|latam|europe|switzerland|zurich|sweden|stockholm|denmark|copenhagen|norway|finland|italy|milan|austria|vienna|czech|prague|romania|bucharest|ukraine|philippines|manila|vietnam|indonesia|malaysia|thailand|uae|dubai|saudi|egypt|nigeria|kenya|south africa|pakistan|turkey|istanbul|greece|belgium|brussels|luxembourg|hungary|budapest|estonia|serbia|croatia|costa rica)\b/i;

/** True for roles in the United States, and for remote roles not tied to another country. */
export function inUsOrRemote(location: string, remote: boolean, country?: string | null): boolean {
  const c = (country ?? '').trim().toLowerCase();
  if (c) {
    if (['us', 'usa', 'united states', 'united states of america'].includes(c)) return true;
    // An explicit foreign country wins, unless the location also names the US.
    if (!US_TEXT.test(location)) return false;
  }
  // A foreign place wins unless the text plainly names the United States, so
  // "Bangalore, IN" is not read as Indiana. With several locations, any US
  // one is enough.
  const parts = location.split(/\s*(?:\/|;|\||\bor\b)\s*/i).filter(Boolean);
  for (const part of parts.length ? parts : [location]) {
    if (/\b(?:united states|usa|u\.s\.a?\.?)\b/i.test(part)) return true;
    if (ABROAD.test(part)) continue;
    if (US_TEXT.test(part) || US_CITIES.test(part)) return true;
    if (/\bremote\b|\banywhere\b/i.test(part)) return true;
  }
  if (ABROAD.test(location)) return false;
  return remote && !location.trim();
}

/** True when a location names only places outside the United States. */
export function abroadOnly(location: string): boolean {
  return ABROAD.test(location) && !inUsOrRemote(location, /\bremote\b/i.test(location));
}

function titleCase(slug: string): string {
  return slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).trim();
}

export function fullTimeRole(board: FullTimeBoard, now: string, raw: { id: string; title: string; location: string; remote: boolean; country?: string | null; postedAt: string | null; url: string; team?: string | null; pay?: string | null; company?: string | null; employment?: string | null; job?: string | null }): FullTimeRole | null {
  const title = raw.title.replace(/\s+/g, ' ').trim();
  const family = roleFamily(title);
  if (!family || !raw.postedAt || !raw.url.startsWith('https://')) return null;
  // Contract, part-time and internship listings belong elsewhere.
  if (raw.employment && /contract|part[- ]?time|intern|temporary|temp\b|freelance/i.test(raw.employment)) return null;
  if (!fullTimeTitle(title) || internalBoard(board, raw.company)) return null;
  if (!inUsOrRemote(raw.location, raw.remote, raw.country)) return null;
  const posted = new Date(raw.postedAt);
  if (Number.isNaN(posted.getTime())) return null;
  return {
    id: `${board.ats}:${board.slug}:${raw.id}`,
    ats: board.ats,
    board: board.slug,
    company: cleanCompanyName(raw.company?.trim() || board.company || titleCase(board.slug)),
    title,
    family,
    location: raw.location || (raw.remote ? 'Remote' : ''),
    remote: raw.remote || /\bremote\b/i.test(raw.location),
    postedAt: posted.toISOString(),
    firstSeenAt: now,
    url: raw.url,
    team: raw.team?.trim() || null,
    pay: raw.pay?.trim() || null,
    ...(raw.job ? { job: raw.job } : {}),
  };
}

export function parseAshby(board: FullTimeBoard, body: string, now: string): FullTimeRole[] {
  const data = JSON.parse(body) as { jobs?: any[] };
  return (data.jobs ?? []).filter(j => j?.isListed !== false).flatMap(j => {
    const locations = [j.location, ...(j.secondaryLocations ?? []).map((s: any) => s?.location)].filter(Boolean).join(' / ');
    const country = j.address?.postalAddress?.addressCountry ?? null;
    const r = fullTimeRole(board, now, { id: String(j.id), title: String(j.title ?? ''), location: locations, remote: !!j.isRemote || j.workplaceType === 'Remote', country: (j.secondaryLocations?.length ? null : country), postedAt: j.publishedAt ?? null, url: String(j.jobUrl ?? ''), team: j.team ?? j.department ?? null, pay: j.compensation?.scrapeableCompensationSalarySummary ?? j.compensation?.compensationTierSummary ?? null, employment: j.employmentType ?? null });
    return r ? [r] : [];
  });
}

export function parseGreenhouse(board: FullTimeBoard, body: string, now: string): FullTimeRole[] {
  const data = JSON.parse(body) as { jobs?: any[] };
  return (data.jobs ?? []).flatMap(j => {
    const location = String(j.location?.name ?? '');
    const r = fullTimeRole(board, now, { id: String(j.id), title: String(j.title ?? ''), location, remote: /\bremote\b/i.test(location), postedAt: j.first_published ?? null, url: String(j.absolute_url ?? ''), company: j.company_name ?? null, job: j.internal_job_id ? `gh${j.internal_job_id}` : null });
    return r ? [r] : [];
  });
}

// A short fingerprint of a posting's text, so Lever postings that repeat the
// same description in several places can share a card. Plain arithmetic keeps
// this module safe to import in the browser, which shares its role families.
function textKey(text: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

export function parseLever(board: FullTimeBoard, body: string, now: string): FullTimeRole[] {
  const data = JSON.parse(body);
  return (Array.isArray(data) ? data : []).flatMap(j => {
    const location = [j.categories?.location, ...(j.categories?.allLocations ?? [])].filter((v, i, a) => v && a.indexOf(v) === i).join(' / ');
    const pay = j.salaryRange ? `${j.salaryRange.currency ?? ''} ${j.salaryRange.min ?? ''} – ${j.salaryRange.max ?? ''} ${j.salaryRange.interval ?? ''}`.replace(/\s+/g, ' ').trim() : null;
    const text = `${j.descriptionPlain ?? ''}${JSON.stringify(j.lists ?? [])}${j.additionalPlain ?? ''}`.replace(/\s+/g, ' ').trim();
    const r = fullTimeRole(board, now, { id: String(j.id), title: String(j.text ?? ''), location, remote: j.workplaceType === 'remote', country: j.country ?? null, postedAt: typeof j.createdAt === 'number' ? new Date(j.createdAt).toISOString() : null, url: String(j.hostedUrl ?? ''), team: j.categories?.team ?? null, pay, employment: j.categories?.commitment ?? null, job: text.length > 40 ? `lv${textKey(text)}` : null });
    return r ? [r] : [];
  });
}

export function boardApi(board: FullTimeBoard): string {
  const slug = encodeURIComponent(board.slug);
  if (board.ats === 'ashby') return `https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`;
  if (board.ats === 'greenhouse') return `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`;
  if (board.ats === 'rippling') return `https://api.rippling.com/platform/api/ats/v1/board/${slug}/jobs`;
  return `https://api.lever.co/v0/postings/${slug}?mode=json`;
}

export function parseBoard(board: FullTimeBoard, body: string, now: string): FullTimeRole[] {
  return board.ats === 'ashby' ? parseAshby(board, body, now) : board.ats === 'greenhouse' ? parseGreenhouse(board, body, now) : parseLever(board, body, now);
}

/** Board names from job board URLs, such as those in a web crawl index. */
export function boardFromUrl(raw: string): FullTimeBoard | null {
  let u: URL;
  try { u = new URL(raw.startsWith('http') ? raw : `https://${raw}`); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const first = decodeURIComponent(u.pathname.split('/')[1] ?? '').trim().toLowerCase();
  if (!first || !/^[a-z0-9][a-z0-9._-]{0,80}$/.test(first)) return null;
  if (['embed', 'api', 'static', 'assets', 'favicon.ico', 'robots.txt', 'sitemap.xml', 'v1', 'jobs', 'job', 'search'].includes(first)) return null;
  if (host === 'jobs.ashbyhq.com') return { ats: 'ashby', slug: first };
  if (host === 'jobs.lever.co' || host === 'jobs.eu.lever.co') return host === 'jobs.lever.co' ? { ats: 'lever', slug: first } : null;
  if (host === 'boards.greenhouse.io' || host === 'job-boards.greenhouse.io') return { ats: 'greenhouse', slug: first };
  if (host === 'ats.rippling.com' || host === 'api.rippling.com') { const slug = ripplingSlug(u.href); return slug ? { ats: 'rippling', slug } : null; }
  return null;
}

const NOT_RIPPLING_SLUG = new Set(['internal', 'api', 'static', 'assets', 'jobs', 'job', 'embed', 'robots.txt', 'favicon.ico', 'sitemap.xml', 'platform']);
/** The board slug in a Rippling link (ats.rippling.com/acme/jobs, or the
 * api.rippling.com board service), or null. */
export function ripplingSlug(raw: string): string | null {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  const host = u.hostname.toLowerCase();
  let parts: string[];
  try { parts = u.pathname.split('/').filter(Boolean).map(p => decodeURIComponent(p).toLowerCase()); } catch { return null; }
  const ok = (s: string | undefined): s is string => !!s && /^[a-z0-9][a-z0-9_-]{0,80}$/.test(s) && !NOT_RIPPLING_SLUG.has(s);
  if (host === 'api.rippling.com') { const at = parts.indexOf('board'); return at >= 0 && ok(parts[at + 1]) ? parts[at + 1] : null; }
  if (host !== 'ats.rippling.com') return null;
  // Some links carry a language first, as in /en-GB/acme/jobs.
  if (/^[a-z]{2}(?:-[a-z]{2})?$/.test(parts[0] ?? '') && parts.length > 1) parts = parts.slice(1);
  return ok(parts[0]) ? parts[0] : null;
}

export function boardKey(b: Pick<FullTimeBoard, 'ats' | 'slug'>): string { return `${b.ats}:${b.slug.toLowerCase()}`; }

/** The board of a contract role, from its id such as lever:acme:1234. */
export function contractBoardKey(role: Pick<BoardContractRole, 'id'>): string {
  const [ats, slug] = role.id.split(':');
  return `${ats}:${(slug ?? '').toLowerCase()}`;
}

/**
 * The boards a hot sweep reads: those with a matching full-time or contract
 * role in the last snapshot, plus boards added through the site that have not
 * been read yet. Boards with nothing open wait for the next full sweep.
 */
export function hotBoards(boards: FullTimeBoard[], roles: Pick<FullTimeRole, 'ats' | 'board'>[], contracts: Pick<BoardContractRole, 'id'>[], added: Pick<FullTimeBoard, 'ats' | 'slug'>[] = []): FullTimeBoard[] {
  const active = new Set([...roles.map(r => `${r.ats}:${r.board.toLowerCase()}`), ...contracts.map(contractBoardKey), ...added.map(boardKey)]);
  return boards.filter(b => active.has(boardKey(b)));
}

/** Merges new boards into the list without losing names or miss counts. */
export function mergeBoards(current: FullTimeBoard[], found: FullTimeBoard[]): FullTimeBoard[] {
  const map = new Map(current.map(b => [boardKey(b), b]));
  for (const b of found) {
    const key = boardKey(b);
    const old = map.get(key);
    if (!old) map.set(key, { ats: b.ats, slug: b.slug.toLowerCase(), ...(b.company ? { company: b.company } : {}) });
    else if (!old.company && b.company) old.company = b.company;
  }
  return [...map.values()].sort((a, b) => boardKey(a).localeCompare(boardKey(b)));
}

// Two postings with the same title are usually two different openings, often
// on different teams, so each keeps its own card. They share a card only when
// the board says they are one opening listed in several places, or when a
// company posts one title more than MASS_POSTING times, which is mass hiring
// such as a clinic chain posting the same technician role in every city.
// Every company keeps all of its roles.
export const MASS_POSTING = 6;
const titleKey = (t: string) => t.toLowerCase().replace(/^(?:work from home|fully remote|100% remote|remote|hybrid)\s*[-–:|]\s*/, '').replace(/\s*[-–(|].*$/, '').replace(/\s+/g, ' ').trim();
function fold(list: FullTimeRole[]): FullTimeRole {
  list.sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt));
  const lead = list[0];
  const places = [...new Set(list.map(r => r.location).filter(Boolean))];
  const firstSeenAt = list.reduce((min, r) => (r.firstSeenAt < min ? r.firstSeenAt : min), lead.firstSeenAt);
  return { ...lead, firstSeenAt, remote: list.some(r => r.remote), location: places.length > 1 ? `${places[0]} and ${places.length - 1} more ${places.length === 2 ? 'place' : 'places'}` : lead.location };
}
export function collapseRoles(roles: FullTimeRole[], massPosting = MASS_POSTING): FullTimeRole[] {
  const byTitle = new Map<string, FullTimeRole[]>();
  for (const r of roles) {
    const key = `${r.company.toLowerCase()}|${titleKey(r.title)}`;
    const list = byTitle.get(key);
    if (list) list.push(r); else byTitle.set(key, [r]);
  }
  const merged: FullTimeRole[] = [];
  for (const list of byTitle.values()) {
    if (list.length > massPosting) { merged.push(fold(list)); continue; }
    const byOpening = new Map<string, FullTimeRole[]>();
    for (const r of list) {
      const key = r.job ?? r.id;
      const same = byOpening.get(key);
      if (same) same.push(r); else byOpening.set(key, [r]);
    }
    for (const same of byOpening.values()) merged.push(fold(same));
  }
  return merged.sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt));
}

/** Combines this run's roles with the last file's, keeping when each was first seen. */
export function mergeRoles(previous: FullTimeRole[], fresh: FullTimeRole[], answered: Set<string>, now: string, keepDays: number): FullTimeRole[] {
  const cutoff = Date.parse(now) - keepDays * 86_400_000;
  const old = new Map(previous.map(r => [r.id, r]));
  const out = new Map<string, FullTimeRole>();
  for (const r of fresh) out.set(r.id, { ...r, firstSeenAt: old.get(r.id)?.firstSeenAt ?? r.firstSeenAt });
  // A board that did not answer this time keeps its roles until it does.
  // Roles kept from the last file pass the same rules as fresh ones, so a rule
  // added later also reaches boards that did not answer this time.
  for (const r of previous) if (!out.has(r.id) && !answered.has(`${r.ats}:${r.board}`) && fullTimeTitle(r.title) && !internalBoard({ slug: r.board }, r.company)) out.set(r.id, { ...r, company: cleanCompanyName(r.company) });
  return [...out.values()].filter(r => Date.parse(r.postedAt) >= cutoff && Date.parse(r.postedAt) <= Date.parse(now) + 3_600_000).sort((a, b) => b.postedAt.localeCompare(a.postedAt) || a.company.localeCompare(b.company));
}

/** Reads one board. Returns null when the board does not exist any more. */
export async function readBoard(board: FullTimeBoard, get: Get, now: string): Promise<FullTimeRole[] | null> {
  const both = await readBoardAll(board, get, now);
  return both ? both.fullTime : null;
}

/** Reads one board once for both its full-time roles and its contract roles. */
export async function readBoardAll(board: FullTimeBoard, get: Get, now: string): Promise<{ fullTime: FullTimeRole[]; contracts: BoardContractRole[] } | null> {
  let body: string;
  try { body = await get(boardApi(board)); }
  catch (error) {
    if (/\b(?:404|410)\b/.test((error as Error).message)) return null;
    throw error;
  }
  return { fullTime: parseBoard(board, body, now), contracts: boardContracts(board, body) };
}
