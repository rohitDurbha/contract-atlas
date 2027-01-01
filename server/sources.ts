import { normalizeRecipe, recipeProblems, type Recipe } from './recipe-rules.js';
import added from './added-sources.json' with { type: 'json' };
import { ATS_LIST, type Ats } from './startups/ats.js';
import { workdayFromSlug } from './workday-url.js';

// 'Board' is a public applicant-tracking board (Ashby, Greenhouse, Lever,
// Workday and the other readers in startups/boards.ts) and 'Web' is a page that publishes
// schema.org JobPosting data. 'WordPress' is a WordPress site that runs the WP
// Job Manager plugin, read through its public REST API. 'Recipe' is a source the
// AI investigator worked out, read by following its saved recipe. All four are
// only ever added through the link checker or the investigator.
export type Provider = 'TalentNet' | 'Magnit' | 'KellyOCG' | 'Raise' | 'Staffing Future' | 'Matador' | 'Insight Global' | 'Board' | 'Web' | 'WordPress' | 'Recipe' | 'Job boards';
export interface SourceConfig {
  id: string;
  company: string;
  provider: Provider;
  url: string;
  country: string;
  domain?: string;
  contractOnly: boolean;
  /** The board system and its slug, for Board sources. */
  ats?: Ats;
  board?: string;
  /** The WordPress REST root, such as https://bhsg.com/jobs/wp-json/, for WordPress sources. */
  api?: string;
  /** How to read a source the AI investigator worked out. */
  recipe?: Recipe;
  /** The Opptly portal name a Raise landing page has linked before, read when
   * the landing page answers a bot check instead of linking it. */
  portal?: string;
}

/** A source added through the link checker and kept in added-sources.json. */
export interface AddedSource {
  id: string;
  company: string;
  provider: 'TalentNet' | 'Magnit' | 'KellyOCG' | 'Raise' | 'Board' | 'Web' | 'WordPress' | 'Recipe' | 'Job boards';
  url: string;
  country: string;
  domain?: string;
  ats?: Ats;
  board?: string;
  api?: string;
  recipe?: Recipe;
  addedAt: string;
  /** When the AI investigator last rebuilt this source's recipe. */
  repairedAt?: string;
}
const source = (id: string, company: string, provider: Provider, url: string, country = 'US', domain?: string, contractOnly = true): SourceConfig => ({ id, company, provider, url, country, domain, contractOnly });
const BUILT_IN: SourceConfig[] = [
  source('meta','Meta','TalentNet','https://us.meta.talentnet.community/jobs/search'),
  source('microsoft','Microsoft','TalentNet','https://us.microsoft.talentnet.community/jobs/search'),
  source('airbnb','Airbnb','TalentNet','https://magnit-airbnb.talentnet.community/jobs/search'),
  source('boeing','Boeing','TalentNet','https://boeing.talentnet.community/jobs/search'),
  source('wellsfargo','Wells Fargo','TalentNet','https://wellsfargo.talentnet.community/jobs/search'),
  source('kpmg','KPMG','TalentNet','https://us.kpmg.talentnet.community/jobs/search'),
  ...[
    ['pinterest','Pinterest'],['coinbase','Coinbase'],['servicenow','ServiceNow'],
    ['thecignagroup','The Cigna Group'],['novartis','Novartis'],['diageo','Diageo'],
    ['universalmusicgroup','Universal Music Group'],['boehringer-ingelheim','Boehringer Ingelheim'],
    ['blackveatch','Black & Veatch'],['raymondjames','Raymond James'],['mufg','MUFG'],
    ['consumers-energy','Consumers Energy'],['cnb','City National Bank'],['connectiverx','ConnectiveRx'],
    ['guidewell','GuideWell'],['bpm','Blueprint Medicines'],['keysight','Keysight Technologies'],
    ['onebrooklynhealth','One Brooklyn Health'],
  ].map(([id, company]) => source(id,company,'Magnit',`https://directsource.magnitglobal.com/us/${id}/jobs`)),
  source('apple','Apple','Magnit','https://applecontingentworkforce.willhire.co/jobs'),
  ...[['comau','Comau'],['corning','Corning'],['toyota','Toyota']].map(([id, company]) => source(id,company,'Magnit',`https://${id}.willhire.co/jobs`)),
  source('vattenfall','Vattenfall','Magnit','https://vattenfall.eu.willhire.co/jobs','Europe'),
  source('jnj','Johnson & Johnson','KellyOCG','https://jnj.toptalents.com/','US','jnj'),
  source('astrazeneca','AstraZeneca','KellyOCG','https://astrazeneca.toptalents.com/','Global','astrazeneca'),
  source('farmers','Farmers Insurance','KellyOCG','https://farmers.toptalents.com/','US','farmers'),
  source('johndeere','John Deere','KellyOCG','https://johndeere.toptalents.com/','US','johndeere'),
  source('solidigm','Solidigm','KellyOCG','https://solidigm.toptalents.com/en','US','solidigm'),
  source('owenscorning','Owens Corning','KellyOCG','https://owenscorning.toptalents.com/','US','owenscorning'),
  source('avanos','Avanos','KellyOCG','https://avanos.toptalents.com/','US','avanos'),
  source('kellyocg','KellyOCG','KellyOCG','https://talentcontractcommunity.kellyservices.com/','Global'),
  {...source('enbridge','Enbridge','Raise','https://enbridge.raise.jobs/','North America'),portal:'enbridge-contingent-talent-community'},
  {...source('epiq','Epiq','Raise','https://epiqcontingent.jobs/'),portal:'epiq'},
  {...source('applied','Applied Materials','Raise','https://appliedcontract.jobs/'),portal:'applied-materials'},
  source('inspyr','INSPYR Solutions','Staffing Future','https://www.inspyrsolutions.com/job-search/','US',undefined,false),
  source('insightglobal','Insight Global','Insight Global','https://insightglobal.com/jobs/search/all/all?sortBy=mostRecent&page=1','Global',undefined,false),
  source('tundra','Tundra Technical Solutions','Matador','https://community.tundratechnical.ca/jobs/','Global',undefined,false),
];
export const BUILT_IN_SOURCE_IDS = new Set(BUILT_IN.map(s => s.id));

// 'Job boards' carries the contract roles the Full-time workflow finds on
// Ashby, Greenhouse, Lever, Rippling and Workday boards, read from data/board-contract-roles.json.
const ADDED_PROVIDERS = new Set(['TalentNet', 'Magnit', 'KellyOCG', 'Raise', 'Board', 'Web', 'WordPress', 'Recipe', 'Job boards']);

/** A WordPress source's REST root must be an https wp-json address on the
 * same site as its page, so an entry can never point the refresh elsewhere. */
function wordpressRoot(api: unknown, page: URL): string | null {
  try {
    const root = new URL(String(api));
    const sameSite = root.hostname.replace(/^www\./, '') === page.hostname.replace(/^www\./, '');
    return root.protocol === 'https:' && sameSite && /\/wp-json\/$/.test(root.pathname) && !root.search ? root.href : null;
  } catch { return null; }
}
/** Checks one entry of added-sources.json and turns it into a source. A
 * malformed entry is skipped with a warning rather than breaking every refresh. */
export function addedSourceConfig(entry: unknown, taken: Set<string> = reservedSourceIds()): SourceConfig | null {
  const e = entry as Partial<AddedSource> | null;
  if (!e || typeof e !== 'object') return null;
  if (typeof e.id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,60}$/.test(e.id) || taken.has(e.id)) return null;
  if (typeof e.company !== 'string' || !e.company.trim() || !ADDED_PROVIDERS.has(String(e.provider))) return null;
  let url: URL;
  try { url = new URL(String(e.url)); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  if (e.provider === 'Board' && (!e.ats || !ATS_LIST.includes(e.ats) || typeof e.board !== 'string' || !e.board)) return null;
  // A Workday board is named by its host, tenant and site, so a bare name is not one.
  if (e.provider === 'Board' && e.ats === 'workday' && !workdayFromSlug(e.board!)) return null;
  const api = e.provider === 'WordPress' ? wordpressRoot(e.api, url) : null;
  if (e.provider === 'WordPress' && !api) return null;
  const recipe = e.provider === 'Recipe' && e.recipe ? normalizeRecipe(e.recipe) : undefined;
  if (e.provider === 'Recipe' && (!recipe || recipeProblems(recipe, url.href).length)) return null;
  // Added sources keep only contract roles, the same as every other source.
  return { id: e.id, company: e.company.trim(), provider: e.provider as Provider, url: url.href, country: typeof e.country === 'string' && e.country ? e.country : 'US', domain: e.domain, contractOnly: true, ats: e.ats, board: e.board, ...(api ? { api } : {}), ...(recipe ? { recipe } : {}) };
}

/** Every id an added source may not use. */
export function reservedSourceIds(): Set<string> {
  return new Set([...BUILT_IN_SOURCE_IDS, ...RETIRED_SOURCE_IDS]);
}

function addedSources(entries: unknown): SourceConfig[] {
  const out: SourceConfig[] = [];
  const taken = reservedSourceIds();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const config = addedSourceConfig(entry, taken);
    if (!config) { console.warn('Skipped a malformed entry in server/added-sources.json', JSON.stringify(entry).slice(0, 200)); continue; }
    taken.add(config.id);
    out.push(config);
  }
  return out;
}


// Removed from collection because they never returned a usable public feed.
// The first four were blocked by LiveHire. The Randstad boards disallow
// automated collection in robots.txt, PNC and Workday never answered, and the
// rest had no public listing API. Their rows are pruned from the snapshot.
export const RETIRED_SOURCE_IDS = [
  'adm','abbott','halliburton','nikeinc',
  'pnc','workday',
  'barclays','tescobank','fidelityinternational','thales','booking','nestle','aviva','lonza',
  'applemarcom','iqvia','leonardo','tel','lyft',
];

// Added sources are read last, so their ids can be checked against every
// built-in and retired id. A retired id is left out of the API, which would
// make the refresh's source registry check fail.
export const ADDED_SOURCES: SourceConfig[] = addedSources(added);
export const SOURCES: SourceConfig[] = [...BUILT_IN, ...ADDED_SOURCES];
