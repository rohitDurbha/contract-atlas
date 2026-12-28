// Ranks roles by how well they answer a typed search, shared by the contract
// feed on the server and the Full-time and Startups pages in the browser, so a
// search means the same thing everywhere. It has no imports for that reason.
//
// A plain substring match made "AI" find "maintain" and every role at an AI
// company. Here each query word must match a whole word (a short word such as
// "ai" or "pm" only as itself, a longer one also with an ending such as
// "engineer" finding "engineering"), every word must match somewhere, and a
// match counts for more in the title than in the team, the company or the
// place. Common names for the same role, such as "ml" and "machine learning",
// count as the same word.

export interface Field { text: string | null | undefined; weight: number }
interface Alt { re: RegExp; weight: number }
interface Concept { word: string; alts: Alt[] }
export interface ParsedQuery { concepts: Concept[]; phrase: RegExp | null }
export interface Ranked<T> { item: T; score: number }

// Each key also matches its listed alternatives, at a little less weight.
const SYNONYMS: Record<string, string[]> = {
  ai: ['artificial intelligence', 'genai', 'generative ai', 'llm', 'machine learning', 'ml', 'deep learning'],
  'artificial intelligence': ['ai', 'machine learning'],
  ml: ['machine learning', 'deep learning', 'ai', 'mle'],
  'machine learning': ['ml', 'mle', 'deep learning', 'ai'],
  mle: ['machine learning engineer', 'ml engineer'],
  llm: ['llms', 'large language model', 'genai', 'generative ai'],
  genai: ['generative ai', 'llm', 'ai'],
  'generative ai': ['genai', 'llm', 'ai'],
  nlp: ['natural language'],
  'computer vision': ['vision', 'cv'],
  swe: ['software engineer', 'software developer', 'sde'],
  sde: ['software engineer', 'software developer', 'swe'],
  'software engineer': ['swe', 'sde', 'software developer'],
  'software developer': ['software engineer', 'swe', 'sde'],
  dev: ['developer'],
  eng: ['engineer'],
  frontend: ['front end'],
  'front end': ['frontend'],
  backend: ['back end'],
  'back end': ['backend'],
  fullstack: ['full stack'],
  'full stack': ['fullstack'],
  devops: ['sre', 'site reliability', 'platform engineer'],
  sre: ['site reliability', 'devops'],
  qa: ['quality assurance', 'sdet', 'test engineer'],
  'data scientist': ['data science'],
  'data science': ['data scientist'],
  analyst: ['analytics'],
  analytics: ['analyst'],
  researcher: ['research'],
  pm: ['product manager', 'program manager', 'project manager'],
  tpm: ['technical program manager'],
  ux: ['user experience', 'product designer'],
  ui: ['user interface'],
  sr: ['senior'],
  senior: ['sr'],
  jr: ['junior'],
  junior: ['jr', 'entry level', 'new grad'],
  'new grad': ['entry level', 'university grad', 'junior'],
  intern: ['internship'],
  internship: ['intern'],
  js: ['javascript'],
  javascript: ['js'],
  ts: ['typescript'],
  k8s: ['kubernetes'],
  security: ['cybersecurity', 'infosec'],
  cybersecurity: ['security', 'infosec'],
  recruiter: ['recruiting', 'talent acquisition'],
  ae: ['account executive'],
  gtm: ['go to market'],
  remote: ['anywhere', 'distributed', 'work from home'],
  nyc: ['new york'],
  'new york': ['nyc'],
  sf: ['san francisco', 'bay area'],
  'san francisco': ['sf', 'bay area'],
  'bay area': ['san francisco', 'sf'],
  la: ['los angeles'],
  'los angeles': ['la'],
  us: ['united states', 'usa'],
  usa: ['united states', 'us'],
  uk: ['united kingdom'],
};
const PHRASES = Object.keys(SYNONYMS).filter(k => k.includes(' ')).sort((a, b) => b.length - a.length);
const STOP = new Set(['a', 'an', 'and', 'or', 'the', 'of', 'for', 'in', 'at', 'to', 'with', 'job', 'jobs', 'role', 'roles', 'position', 'positions', 'opening', 'openings']);
const ENDINGS = '(?:s|es|ing|er|ers|ed|al|ist|ists|ment|ments)?';
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A whole-word pattern; a word of four letters or more may take a common ending. */
export function wordPattern(term: string): RegExp {
  const parts = term.split(/[\s-]+/).filter(Boolean).map(escape);
  const tail = /^[a-z]{4,}$/.test(term.split(/[\s-]+/).pop() ?? '') ? ENDINGS : '';
  return new RegExp(`(?:^|[^a-z0-9+#])${parts.join('[\\s\\-_/]*')}${tail}(?=$|[^a-z0-9+#])`, 'i');
}

/** Stems a longer query word, so "engineering" also finds "engineer". */
function stem(word: string): string | null {
  const m = /^([a-z]{4,}?)(?:ing|ers|er|s)$/.exec(word);
  return m && m[1] !== word ? m[1] : null;
}

export function normalize(q: string): string {
  return q.toLowerCase().replace(/[“”"']/g, ' ').replace(/[^a-z0-9+#.\s/-]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function parseQuery(q: string): ParsedQuery {
  let text = ` ${normalize(q).replace(/[/]/g, ' ')} `;
  const concepts: Concept[] = [];
  const add = (word: string) => {
    if (concepts.some(c => c.word === word)) return;
    const alts: Alt[] = [{ re: wordPattern(word), weight: 1 }];
    const s = stem(word);
    if (s) alts.push({ re: wordPattern(s), weight: 0.95 });
    for (const alt of SYNONYMS[word] ?? []) alts.push({ re: wordPattern(alt), weight: 0.8 });
    concepts.push({ word, alts });
  };
  for (const phrase of PHRASES) {
    const at = text.indexOf(` ${phrase} `);
    if (at >= 0) { add(phrase); text = `${text.slice(0, at)} ${text.slice(at + phrase.length + 1)}`; }
  }
  for (const word of text.split(' ').map(w => w.replace(/^[.-]+|[.-]+$/g, '')).filter(Boolean)) {
    if (!STOP.has(word)) add(word);
  }
  const words = normalize(q).split(' ').filter(w => !STOP.has(w));
  return { concepts, phrase: words.length > 1 ? wordPattern(words.join(' ')) : null };
}

/** The score of one item, and how many query words it matched. */
export function scoreFields(query: ParsedQuery, fields: Field[]): { score: number; matched: number } {
  let score = 0, matched = 0;
  for (const concept of query.concepts) {
    let best = 0;
    for (const field of fields) {
      if (!field.text || field.weight * 1 <= best) continue;
      for (const alt of concept.alts) {
        const value = field.weight * alt.weight;
        if (value > best && alt.re.test(field.text)) best = value;
      }
    }
    if (best > 0) { matched++; score += best; }
  }
  // The whole query as written, in the most important field, ranks first.
  const top = fields[0];
  if (query.phrase && top?.text && query.phrase.test(top.text)) score += top.weight * 0.6;
  return { score, matched };
}

export interface RankOptions { cut?: number }
/**
 * Items that match every query word, best first. Items far below the best
 * match are left out, so a word found only in a company's description does
 * not bury the roles that carry it in their title. When nothing matches every
 * word, the items that match the most words are returned instead.
 */
export function rank<T>(items: T[], q: string, fields: (item: T) => Field[], options: RankOptions = {}): { results: Ranked<T>[]; partial: boolean } {
  const query = parseQuery(q);
  if (!query.concepts.length) return { results: items.map(item => ({ item, score: 0 })), partial: false };
  const need = query.concepts.length;
  const scored: (Ranked<T> & { matched: number })[] = [];
  let most = 0;
  for (const item of items) {
    const { score, matched } = scoreFields(query, fields(item));
    if (!matched) continue;
    most = Math.max(most, matched);
    scored.push({ item, score, matched });
  }
  const partial = most > 0 && most < need;
  const kept = scored.filter(s => s.matched === most);
  const top = kept.reduce((m, s) => Math.max(m, s.score), 0);
  const cut = top * (options.cut ?? 0.35);
  const results = kept.filter(s => s.score >= cut).sort((a, b) => b.score - a.score).map(({ item, score }) => ({ item, score }));
  return { results, partial };
}

/** Plain words to prefilter rows in SQL before ranking: every alternative of every query word. */
export function sqlTerms(q: string): string[][] {
  const out: string[][] = [];
  let text = ` ${normalize(q).replace(/[/]/g, ' ')} `;
  const push = (word: string) => {
    const alts = new Set([word, stem(word) ?? word, ...(SYNONYMS[word] ?? [])]);
    out.push([...alts]);
  };
  for (const phrase of PHRASES) {
    const at = text.indexOf(` ${phrase} `);
    if (at >= 0) { push(phrase); text = `${text.slice(0, at)} ${text.slice(at + phrase.length + 1)}`; }
  }
  for (const word of text.split(' ').map(w => w.replace(/^[.-]+|[.-]+$/g, '')).filter(Boolean)) if (!STOP.has(word)) push(word);
  return out;
}
