import { SignInGate } from '../SignInGate';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, ArrowUpRight, BriefcaseBusiness, Building2, ChevronDown, Info, LayoutGrid, List, MessageSquareText, Search, Wifi } from 'lucide-react';
import {
  CHIP_FAMILIES, EMPTY_FILTERS, FAMILIES, POSTED_WINDOWS, SEGMENTS, family, filterJobs, fuzzy, inSegment, payLabel, relative, searchJobs, sortJobs,
  type Family, type Filters, type Sort, type StartupCompany, type StartupJob,
} from './data';
import { useTheme } from '../theme';
import { NavSlot, SOFT, SPRING, useMedia, useStoredFlag, useTitle } from '../shell';
import { startupQueries } from '../prefetch';
import { GlassTabs } from '../components/liquid-glass';
import { PillSelect } from '../components/PillSelect';
import { RoleCard, type RoleTag } from '../RoleCard';
import { useAuth } from '../auth';
import { LockedRoles } from '../LockedRoles';
import { McpPill } from '../McpPill';
import { ActiveFilters, CategoryChips, CompanyFilter, FilterSection, ModeTabs, PhoneTools, ResultsToolbar, SearchBar, SearchStatusLine } from '../FeedControls';
import { DESCRIBE_MAX_CHARS, SEARCH_PLACEHOLDER, matchLabel, searchStatus } from '../searchMode';
import { rankDescribed, useDescribed } from '../described';
import './startup.css';

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
type View = 'grid' | 'list' | 'companies';

// Filters live in the address, so refreshing or sharing the link keeps the view.
function filtersFromUrl(): Filters {
  const p = new URLSearchParams(window.location.search);
  const segment = SEGMENTS.find(s => s.id === p.get('group'))?.id ?? EMPTY_FILTERS.segment;
  const fam = (FAMILIES as readonly string[]).includes(p.get('team') ?? '') ? (p.get('team') as Family) : null;
  const posted = Number(p.get('posted'));
  const hours = POSTED_WINDOWS.some(w => w.hours === posted) && p.has('posted') ? posted : EMPTY_FILTERS.hours;
  return { segment, companies: p.getAll('company'), remote: p.get('remote') === '1', withPay: p.get('pay') === '1', family: fam, query: p.get('q') ?? '', hours, place: p.get('location') ?? '' };
}
function filtersToUrl(f: Filters) {
  const u = new URL(window.location.href);
  const set = (k: string, v: string | null) => (v ? u.searchParams.set(k, v) : u.searchParams.delete(k));
  set('group', f.segment === EMPTY_FILTERS.segment ? null : f.segment);
  u.searchParams.delete('company');
  f.companies.forEach(c => u.searchParams.append('company', c));
  set('remote', f.remote ? '1' : null);
  set('pay', f.withPay ? '1' : null);
  set('team', f.family);
  set('q', f.query.trim() || null);
  set('location', f.place.trim() || null);
  set('posted', f.hours === EMPTY_FILTERS.hours ? null : String(f.hours));
  history.replaceState(null, '', u);
}

// A small label that appears on hover or keyboard focus, so long company
// descriptions stay out of the way until they are wanted.
function Tip({ text, children }: { text: string; children: ReactNode }) {
  return <span className="sa-tip" tabIndex={0} aria-label={text} onClick={e => e.stopPropagation()}>{children}<span className="sa-tip-body" role="tooltip">{text}</span></span>;
}

function JobRow({ job, company, showCompany, index }: { job: StartupJob; company?: StartupCompany; showCompany: boolean; index?: number }) {
  const enter = index === undefined ? {} : { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, transition: { ...SPRING, delay: Math.min(index, 10) * 0.02 } };
  return (
    <motion.li {...enter}>
      <a className="sa-row" href={job.url} target="_blank" rel="noreferrer">
        <span className="sa-row-title">
          <span className="sa-row-name">{job.title}</span>
          {(job.team || (showCompany && company)) && <span className="sa-row-team">{showCompany && company ? <>{company.name}{job.team ? ' · ' : ''}</> : null}{job.team}</span>}
        </span>
        <span className="sa-row-place">{job.remote && <span className="sa-pill">Remote</span>}<span className="sa-row-loc">{job.location}</span></span>
        <span className="sa-row-type">{job.employmentType ?? ''}</span>
        <span className="sa-row-pay sa-num">{payLabel(job)}</span>
        <span className="sa-row-age sa-num" title={job.postedAt ? new Date(job.postedAt).toLocaleDateString() : 'Posting date not listed'}>{relative(job.postedAt ?? job.firstSeenAt)}</span>
        <span className="sa-row-go" aria-hidden="true"><ArrowUpRight size={16} strokeWidth={1.5} /></span>
        <span className="sr-only">(opens the application page)</span>
      </a>
    </motion.li>
  );
}

const LOGO_TONES = ['mint', 'sky', 'sand', 'coral', 'sage'];
function tone(name: string) { let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return LOGO_TONES[h % LOGO_TONES.length]; }

// Companies as an accordion. Each closed row already says how many roles a
// company has and in which teams, so finding a company needs no scrolling
// through its roles, and opening one shows every role at once.
function CompanyList({ jobs, companies, open, toggle, expandAll, rankFirst, byName }: { jobs: StartupJob[]; companies: Map<string, StartupCompany>; open: Set<string>; toggle: (id: string) => void; expandAll: boolean; rankFirst: boolean; byName: boolean }) {
  const groups = new Map<string, StartupJob[]>();
  for (const j of jobs) groups.set(j.companyId, [...(groups.get(j.companyId) ?? []), j]);
  // A to Z when sorted by company name, else growth rank in the fastest-growing
  // group, else most roles first.
  const ordered = [...groups.entries()].sort(([a, x], [b, y]) => {
    if (byName) return (companies.get(a)?.name ?? a).localeCompare(companies.get(b)?.name ?? b);
    const ra = companies.get(a)?.fastestRank, rb = companies.get(b)?.fastestRank;
    return rankFirst && ra && rb ? ra - rb : y.length - x.length;
  });
  const [limit, setLimit] = useState(40);
  useEffect(() => setLimit(40), [jobs]);
  return (
    <div className="sa-accordion">
      {ordered.slice(0, limit).map(([id, list]) => {
        const c = companies.get(id);
        const isOpen = expandAll || open.has(id);
        const teams = new Map<string, number>();
        for (const j of list) teams.set(family(j), (teams.get(family(j)) ?? 0) + 1);
        const topTeams = [...teams.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
        const remote = list.filter(j => j.remote).length;
        return (
          <motion.section key={id} layout="position" transition={SPRING} className={`sa-company ${isOpen ? 'open' : ''}`}>
            <button className="sa-company-head" aria-expanded={isOpen} onClick={() => toggle(id)}>
              <span className={`sa-logo ${tone(c?.name ?? id)}`} aria-hidden="true">{(c?.name ?? id).slice(0, 1)}</span>
              <span className="sa-company-name">{c?.name ?? id}</span>
              {c?.fastestRank && <span className="sa-rank-tag sa-num">#{c.fastestRank}</span>}
              {c && <Tip text={`${c.breakoutFocus ?? c.focus} · ${c.location}`}><Info size={14} strokeWidth={1.75} /></Tip>}
              <span className="sa-company-teams">{topTeams.map(([t, n]) => <span key={t}>{t} <b className="sa-num">{n}</b></span>)}{remote > 0 && <span>Remote <b className="sa-num">{remote}</b></span>}</span>
              <span className="sa-company-count sa-num">{list.length}<small>{list.length === 1 ? 'role' : 'roles'}</small></span>
              <motion.span className="sa-chevron" animate={{ rotate: isOpen ? 180 : 0 }} transition={SPRING}><ChevronDown size={16} strokeWidth={1.75} /></motion.span>
            </button>
            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.div key="roles" className="sa-company-roles" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={SOFT}>
                  <ul className="sa-rows">{list.map(j => <JobRow key={j.id} job={j} company={c} showCompany={false} />)}</ul>
                  {c && (c.boardUrl || c.careersUrl) && <a className="sa-board-link" href={c.boardUrl ?? c.careersUrl!} target="_blank" rel="noreferrer">Open {c.name}’s {c.boardUrl ? 'job board' : 'careers page'}<ArrowUpRight size={13} strokeWidth={1.75} /></a>}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.section>
        );
      })}
      {ordered.length > limit && <button className="sa-button sa-load" onClick={() => setLimit(limit + 40)}>Show {Math.min(40, ordered.length - limit)} more companies</button>}
    </div>
  );
}

// A search lists the best matching roles first, across companies, a page at a
// time, with the companies that have the most matches above as shortcuts.
function SearchResults({ jobs, companies, partial, onPickCompany }: { jobs: StartupJob[]; companies: Map<string, StartupCompany>; partial: boolean; onPickCompany: (id: string) => void }) {
  const PAGE = 25;
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [jobs]);
  const top = useMemo(() => {
    const m = new Map<string, number>();
    for (const j of jobs) m.set(j.companyId, (m.get(j.companyId) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [jobs]);
  return (
    <div className="sa-search-results">
      <div className="sa-search-head">
        <span className="sa-label">Best matches</span>
        {top.length > 1 && <div className="sa-search-companies" aria-label="Companies with matching roles">{top.map(([id, n]) => <button key={id} className="sa-chip" onClick={() => onPickCompany(id)}>{companies.get(id)?.name ?? id}<b className="sa-num">{n}</b></button>)}</div>}
      </div>
      {partial && <p className="search-note">No role matches every word, so these are the roles that match the most of them.</p>}
      <ul className="sa-rows sa-ranked">{jobs.slice(0, limit).map((j, i) => <JobRow key={j.id} job={j} company={companies.get(j.companyId)} showCompany index={i % PAGE} />)}</ul>
      {jobs.length > limit && <button className="sa-button sa-load" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, jobs.length - limit)} more of {(jobs.length - limit).toLocaleString()}</button>}
    </div>
  );
}

const ATS_NAME: Record<string, string> = { ashby: 'Ashby', greenhouse: 'Greenhouse', lever: 'Lever', workday: 'Workday', site: 'careers page', workable: 'Workable', rippling: 'Rippling' };
// Startup roles use the same card as contract and full-time roles.
function StartupCard({ job, company, index, similarity }: { job: StartupJob; company?: StartupCompany; index: number; similarity?: number }) {
  const tags: RoleTag[] = [];
  if (job.remote) tags.push({ label: 'Remote', remote: true, icon: <Wifi size={11} /> });
  tags.push({ label: family(job) });
  if (job.employmentType) tags.push({ label: job.employmentType });
  const match = matchLabel(similarity);
  if (match) tags.push({ label: match, className: 'match', title: `Similarity ${similarity}` });
  const pay = payLabel(job);
  return <RoleCard index={index} title={job.title} company={company?.name ?? job.companyId} source={company?.ats ? `via ${ATS_NAME[company.ats] ?? company.ats}` : 'Startup'} subtitle={job.team} location={job.location} tags={tags} pay={pay === '—' ? null : pay} postedAt={job.postedAt} seenAt={job.firstSeenAt} href={job.url} />;
}

// The roles as cards, a page at a time.
function RoleCards({ jobs, companies, partial, list, similarity }: { jobs: StartupJob[]; companies: Map<string, StartupCompany>; partial: boolean; list: boolean; similarity?: Map<string, number> }) {
  const PAGE = 24;
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [jobs]);
  return (
    <div className="sa-cards">
      {partial && <p className="search-note">No role matches every word, so these are the roles that match the most of them.</p>}
      <div className={`job-grid ${list ? 'list-view' : ''}`}>{jobs.slice(0, limit).map((j, i) => <StartupCard key={j.id} job={j} company={companies.get(j.companyId)} index={i % PAGE} similarity={similarity?.get(j.id)} />)}</div>
      {jobs.length > limit && <button className="sa-button sa-load" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, jobs.length - limit)} more of {(jobs.length - limit).toLocaleString()}</button>}
    </div>
  );
}

// Shaped like the closed company rows it stands in for, so nothing jumps.
function Skeleton() {
  return <div className="sa-accordion sa-skeleton" aria-label="Loading roles">{Array.from({ length: 8 }, (_, i) => <div key={i} className="sa-company"><div className="sa-company-head"><span className="sa-logo" /><span className="sa-skel-name" /><span className="sa-skel-teams" /></div></div>)}</div>;
}

// The same empty card as the other feeds: an icon, a heading, a line and what to do next.
function EmptyCard({ icon, title, text, actions }: { icon: ReactNode; title: string; text: string; actions?: { label: string; onClick: () => void }[] }) {
  return (
    <div className="empty">
      <span>{icon}</span>
      <h3>{title}</h3>
      <p>{text}</p>
      {actions && actions.length > 0 && <div className="empty-actions">{actions.map(a => <button key={a.label} type="button" onClick={a.onClick}>{a.label}<ArrowRight size={15} /></button>)}</div>}
    </div>
  );
}

function Empty({ filters, clear, clearLast }: { filters: Filters; clear: () => void; clearLast: () => void }) {
  const active = [filters.query.trim() && `“${filters.query.trim()}”`, filters.place.trim() && `“${filters.place.trim()}”`, filters.remote && 'Remote', filters.withPay && 'Pay listed', filters.family, filters.segment !== 'all' && SEGMENTS.find(s => s.id === filters.segment)?.label, filters.companies.length > 0 && (filters.companies.length === 1 ? 'one company' : `${filters.companies.length} companies`)].filter(Boolean);
  return <EmptyCard icon={<Search size={30} />} title="Let’s widen the search." text={`No roles match ${active.length ? active.join(' + ') : 'this view'}.`} actions={[...(active.length > 1 ? [{ label: 'Remove the last filter', onClick: clearLast }] : []), { label: 'Clear all filters', onClick: clear }]} />;
}

interface PaletteItem { kind: 'company' | 'role'; id: string; label: string; sub: string; score: number; href?: string }

function Palette({ open, onClose, companies, jobs, onPickCompany }: { open: boolean; onClose: () => void; companies: StartupCompany[]; jobs: StartupJob[]; onPickCompany: (id: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const byId = useMemo(() => new Map(companies.map(c => [c.id, c])), [companies]);
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) { d.showModal?.(); setQuery(''); setActive(0); setTimeout(() => input.current?.focus(), 0); }
    if (!open && d.open) d.close();
  }, [open]);
  const results = useMemo<PaletteItem[]>(() => {
    const q = query.trim();
    if (!q) return companies.filter(c => c.fastestRank).sort((a, b) => a.fastestRank! - b.fastestRank!).slice(0, 6).map(c => ({ kind: 'company', id: c.id, label: c.name, sub: c.focus, score: 0 }));
    const cs = companies.map(c => ({ kind: 'company' as const, id: c.id, label: c.name, sub: c.focus, score: fuzzy(c.name, q) * 1.5 })).filter(r => r.score > 0);
    const rs = jobs.map(j => {
      const c = byId.get(j.companyId);
      return { kind: 'role' as const, id: j.id, label: j.title, sub: `${c?.name ?? ''} · ${j.location}`, href: j.url, score: Math.max(fuzzy(j.title, q), fuzzy(`${j.title} ${c?.name ?? ''}`, q) - 2) };
    }).filter(r => r.score >= q.replace(/\s+/g, '').length * 2.5);
    return [...cs.sort((a, b) => b.score - a.score).slice(0, 4), ...rs.sort((a, b) => b.score - a.score).slice(0, 8)];
  }, [query, companies, jobs, byId]);
  const choose = (item: PaletteItem | undefined) => {
    if (!item) return;
    if (item.kind === 'company') { onPickCompany(item.id); onClose(); }
    else if (item.href) { window.open(item.href, '_blank', 'noopener'); onClose(); }
  };
  return (
    <dialog ref={dialog} className="sa-palette" onClose={onClose} onClick={e => { if (e.target === dialog.current) onClose(); }} aria-label="Search startups">
      <div className="sa-palette-box">
        <label className="sa-palette-input">
          <Search size={17} strokeWidth={1.5} aria-hidden="true" />
          <input ref={input} value={query} placeholder="Jump to a company or role" aria-label="Search companies and roles" role="combobox" aria-expanded="true" aria-controls="sa-palette-list" aria-activedescendant={results[active] ? `sa-opt-${active}` : undefined}
            onChange={e => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, results.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
              if (e.key === 'Enter') { e.preventDefault(); choose(results[active]); }
            }} />
          <kbd>esc</kbd>
        </label>
        <ul id="sa-palette-list" role="listbox">
          {!query.trim() && <li className="sa-palette-label sa-label" role="presentation">Fastest growing</li>}
          {results.map((r, i) => (
            <li key={`${r.kind}-${r.id}`} id={`sa-opt-${i}`} role="option" aria-selected={i === active} className={i === active ? 'on' : ''} onMouseEnter={() => setActive(i)} onClick={() => choose(r)}>
              <span className="sa-palette-kind" aria-hidden="true">{r.kind === 'company' ? <Building2 size={14} strokeWidth={1.5} /> : <ArrowUpRight size={14} strokeWidth={1.5} />}</span>
              <span className="sa-palette-text"><strong>{r.label}</strong><span>{r.sub}</span></span>
            </li>
          ))}
          {query.trim() && !results.length && <li className="sa-palette-none" role="presentation">Nothing matches “{query}”.</li>}
        </ul>
      </div>
    </dialog>
  );
}

export default function StartupAtlas() {
  const [theme] = useTheme();
  useTitle('Startups');
  const isMobile = useMedia('(max-width:900px)');
  // On a phone the search, category and filters fold into small pills so the roles come first.
  const isPhone = useMedia('(max-width:767px)');
  // The filters panel shows or hides on every feed at once, and on a phone or
  // tablet it opens over the roles only when asked for.
  const [filtersShown, setFiltersShown] = useStoredFlag('atlas-filters-shown', true);
  const [filterOpen, setFilterOpen] = useState(false);
  const [phoneSearch, setPhoneSearch] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [filters, setFilters] = useState<Filters>(filtersFromUrl);
  const [view, setView] = useState<View>(() => { const v = new URLSearchParams(window.location.search).get('view'); return v === 'companies' || v === 'list' ? v : 'grid'; });
  useEffect(() => { const u = new URL(window.location.href); if (view === 'grid') u.searchParams.delete('view'); else u.searchParams.set('view', view); window.history.replaceState(null, '', u); }, [view]);
  useEffect(() => filtersToUrl(filters), [filters]);
  const [sort, setSort] = useState<Sort>('best');
  const [history, setHistory] = useState<Filters[]>([]);
  const [palette, setPalette] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLElement>(null);

  const overview = useQuery(startupQueries.overview);
  const auth = useAuth();
  const companiesQuery = useQuery({ ...startupQueries.companies, enabled: auth.ready && !auth.locked });
  const jobsQuery = useQuery({ ...startupQueries.jobs, enabled: auth.ready && !auth.locked });

  const companies = companiesQuery.data ?? [];
  const jobs = jobsQuery.data ?? [];
  const byId = useMemo(() => new Map(companies.map(c => [c.id, c])), [companies]);
  // Keywords filter as you type; a description is ranked by meaning when submitted.
  const { mode, setMode, described, run: describe, clear: clearDescribed } = useDescribed('startups');
  const [draft, setDraft] = useState('');
  const semantic = described?.answer?.mode === 'semantic';
  const searched = useMemo(() => searchJobs(jobs, byId, described ? { ...filters, query: described.answer?.mode === 'keyword' ? described.text : '' } : filters), [jobs, byId, filters, described]);
  const searching = !!filters.query.trim() || described?.answer?.mode === 'keyword';
  const sortBy: Sort = sort === 'best' && !searching ? 'newest' : sort;
  const ranked = useMemo(() => rankDescribed(searched.jobs, semantic ? described!.answer : null), [searched.jobs, semantic, described]);
  const filtered = useMemo(() => (semantic ? ranked.roles : sortJobs(searched.jobs, sortBy, byId)), [semantic, ranked.roles, searched.jobs, sortBy, byId]);
  const status = described ? (described.loading ? { tone: 'semantic' as const, text: 'Ranking roles by how closely they match your description…' } : searchStatus('describe', described.text, described.answer?.mode === 'semantic' ? ranked.search : { mode: 'keyword', fallback: described.answer?.mode === 'keyword' ? described.answer.fallback : undefined, partial: searched.partial })) : null;
  const hiring = companies.filter(c => c.roleCount > 0).length;
  // Company counts follow every filter except the company pick itself.
  const companyCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const j of filterJobs(jobs, byId, { ...filters, companies: [] })) m.set(j.companyId, (m.get(j.companyId) ?? 0) + 1);
    return m;
  }, [jobs, byId, filters]);
  const nameOf = (id: string) => byId.get(id)?.name ?? id;
  const companyOptions = useMemo(() => {
    const listed = [...companyCounts.entries()].map(([id, count]) => ({ name: byId.get(id)?.name ?? id, count }));
    const picked = filters.companies.filter(id => !companyCounts.has(id)).map(id => ({ name: byId.get(id)?.name ?? id, count: 0 }));
    return [...picked, ...listed.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))];
  }, [companyCounts, byId, filters.companies]);
  const companiesShown = new Set(filtered.map(j => j.companyId)).size;
  // A picked company or a short list opens the companies, so the matching
  // roles show without another click.
  const expandAll = filters.companies.length > 0 || companiesShown <= 2;
  const toggle = (id: string) => setOpen(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const update = (next: Filters) => { setHistory(h => [...h.slice(-20), filters]); setFilters(next); };
  const set = (patch: Partial<Filters>) => update({ ...filters, ...patch });
  const toggleCompany = (name: string) => {
    const id = companies.find(c => c.name === name)?.id ?? name;
    set({ companies: filters.companies.includes(id) ? filters.companies.filter(c => c !== id) : [...filters.companies, id] });
  };
  const pickCompany = (id: string | null) => {
    update({ ...filters, companies: id ? [id] : [], segment: id && byId.get(id) && !inSegment(byId.get(id)!, filters.segment) ? 'all' : filters.segment });
    if (id) requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }));
  };
  const clear = () => { update({ ...EMPTY_FILTERS }); clearDescribed(); setDraft(''); };
  const resetPanel = () => set({ segment: EMPTY_FILTERS.segment, remote: false, withPay: false, hours: EMPTY_FILTERS.hours, companies: [] });
  // The Filters button counts only what is set inside the filters panel; the search and category show for themselves.
  const applied = Number(filters.segment !== EMPTY_FILTERS.segment) + filters.companies.length + Number(filters.remote) + Number(filters.withPay) + Number(filters.hours !== EMPTY_FILTERS.hours);
  const filtersVisible = isMobile ? filterOpen : filtersShown;
  const sortOptions = [...(semantic ? [{ value: 'closest', label: 'Closest match' }] : searching ? [{ value: 'best', label: 'Best match' }] : []), { value: 'newest', label: 'Newest posted' }, { value: 'company', label: 'Company name' }];
  const sortPicker = (block: boolean) => <PillSelect label="Sort by" hideLabel={block} className={block ? 'pill-select-block' : 'sort-pill'} disabled={semantic} value={semantic ? 'closest' : sortBy} onChange={v => setSort(v as Sort)} options={sortOptions} />;
  const viewTabs = <GlassTabs<View> size="sm" aria-label="Show roles as" value={view} onValueChange={setView} options={[{ value: 'grid', label: '', icon: <LayoutGrid size={14} />, 'aria-label': 'Grid view' }, { value: 'list', label: '', icon: <List size={15} />, 'aria-label': 'List view' }, { value: 'companies', label: 'By company', icon: <Building2 size={14} />, 'aria-label': 'Grouped by company' }]} />;
  const submit = () => {
    if (isPhone) setPhoneSearch(false);
    if (mode === 'describe') { setFilters(f => ({ ...f, query: '' })); void describe(draft); }
    (document.activeElement as HTMLElement | null)?.blur();
  };

  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    const previous = meta?.getAttribute('content');
    meta?.setAttribute('content', theme === 'dark' ? '#0a0a0a' : '#fafafa');
    return () => { if (previous) meta?.setAttribute('content', previous); };
  }, [theme]);
  useEffect(() => { if (phoneSearch) { const t = window.setTimeout(() => searchRef.current?.focus(), 80); return () => window.clearTimeout(t); } }, [phoneSearch]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /input|textarea|select/i.test(e.target.tagName);
      if (e.key === 'k' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setPalette(true); }
      else if (e.key === '/' && !typing) { e.preventDefault(); if (isPhone) setPhoneSearch(true); else searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPhone]);

  const loading = !auth.ready || companiesQuery.isLoading || jobsQuery.isLoading;
  const error = companiesQuery.error || jobsQuery.error;
  const stat = (n: number, suffix = '') => (overview.data && !loading ? `${n.toLocaleString()}${suffix}` : '—');
  const remoteShare = overview.data && overview.data.roles ? Math.round((overview.data.remoteRoles / overview.data.roles) * 100) : 0;
  let body: ReactNode;
  if (auth.locked) body = <LockedRoles section="startups" noun="startup roles" />;
  else if (error) body = <EmptyCard icon={<BriefcaseBusiness size={26} />} title="The roles could not load" text="The startup roles did not answer. Trying again in a moment usually works." actions={[{ label: 'Try again', onClick: () => { companiesQuery.refetch(); jobsQuery.refetch(); } }]} />;
  else if (loading) body = view === 'companies' ? <Skeleton /> : <div className="job-grid" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <div key={i} className="skeleton-card" />)}</div>;
  else if (!jobs.length) body = <EmptyCard icon={<BriefcaseBusiness size={26} />} title="No startup roles yet" text="The next refresh reads every company's public job board, so check back within two hours." />;
  else if (!filtered.length && filters.companies.length === 1 && !byId.get(filters.companies[0])?.roleCount) body = <EmptyCard icon={<Building2 size={26} />} title="No open roles here right now" text="This company has no open roles on a public board at the moment." actions={[{ label: 'Show every company', onClick: () => set({ companies: [] }) }]} />;
  else if (!filtered.length && filters.hours) body = <EmptyCard icon={<BriefcaseBusiness size={26} />} title="No matching roles in this window" text="Clearing a filter or the search will bring roles back, and a longer window shows every open role." actions={[{ label: 'Show all open roles', onClick: () => set({ hours: 0 }) }]} />;
  else if (!filtered.length) body = <Empty filters={filters} clear={clear} clearLast={() => { const prev = history[history.length - 1]; if (prev) { setHistory(h => h.slice(0, -1)); setFilters(prev); } }} />;
  else if (view !== 'companies') body = <RoleCards jobs={filtered} companies={byId} partial={!described && searched.partial} list={view === 'list'} similarity={ranked.similarity} />;
  else if (searching && !filters.companies.length) body = <SearchResults jobs={filtered} companies={byId} partial={searched.partial} onPickCompany={id => pickCompany(id)} />;
  else body = <>
    {!expandAll && <div className="sa-list-head"><span>{companiesShown.toLocaleString()} companies</span><button className="sa-link" onClick={() => setOpen(open.size ? new Set() : new Set(filtered.map(j => j.companyId)))}>{open.size ? 'Close all' : 'Open all'}</button></div>}
    <CompanyList jobs={filtered} companies={byId} open={open} toggle={toggle} expandAll={expandAll} rankFirst={filters.segment === 'fastest'} byName={sortBy === 'company'} />
  </>;

  return (
    <div className="sa-root" data-theme={theme}>
      <a className="sa-skip" href="#sa-roles">Skip to roles</a>
      <NavSlot side="trailing"><span className="freshness-indicator"><span className="live-dot"/>{overview.data?.updatedAt ? `Updated ${relative(overview.data.updatedAt)} ago` : 'Loading'}</span></NavSlot>
      <main className="main-content sa-main">
        <SignInGate>
        <section className="ft-head">
          <div>
            <h1>Roles at the fastest-growing startups</h1>
            <p>Every open role at {overview.data ? overview.data.companies.toLocaleString() : 'the'} fast-growing startups, read from their own job boards.</p>
          </div>
          <dl className="ft-stats">
            <div><dt>Open roles</dt><dd>{stat(overview.data?.roles ?? 0)}</dd></div>
            <div><dt>{auth.locked ? 'Companies' : 'Hiring'}</dt><dd>{auth.locked ? stat(overview.data?.companies ?? 0) : <>{stat(hiring)}{overview.data && !loading && <span className="sa-of">/{overview.data.companies}</span>}</>}</dd></div>
            <div><dt>Remote</dt><dd>{stat(remoteShare, '%')}</dd></div>
          </dl>
        </section>

        {isPhone && <PhoneTools page="startups" query={described?.text || filters.query} place={filters.place} searchOpen={phoneSearch} onToggleSearch={() => setPhoneSearch(v => !v)} category={filters.family ?? ''} onCategory={v => set({ family: (v || null) as Family | null })} categories={[...FAMILIES]} filtersOpen={filterOpen} onToggleFilters={() => setFilterOpen(v => !v)} applied={applied} />}
        <AnimatePresence initial={false}>
          {(!isPhone || phoneSearch) && (
            <motion.div key="search" className={isPhone ? 'phone-panel' : 'search-block'} initial={isPhone ? { opacity: 0, height: 0 } : false} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}>
              <ModeTabs value={mode} onChange={m => { setMode(m); if (m === 'describe' && !draft) setDraft(filters.query); }} />
              <SearchBar inputRef={searchRef} keyword={mode === 'describe' ? draft : filters.query} onKeyword={v => { if (mode === 'describe') setDraft(v); else { setFilters(f => ({ ...f, query: v })); if (described) clearDescribed(); } }} place={filters.place} onPlace={v => setFilters(f => ({ ...f, place: v }))} onSubmit={submit} icon={mode === 'describe' ? <MessageSquareText size={18} /> : <Search size={18} />} maxLength={mode === 'describe' ? DESCRIBE_MAX_CHARS : undefined} placeholder={SEARCH_PLACEHOLDER[mode]} keywordLabel={mode === 'describe' ? 'Describe the role you want' : 'Search job title, skill, or company'} />
              {!isPhone && <CategoryChips value={filters.family ?? ''} onChange={v => set({ family: (v || null) as Family | null })} chips={CHIP_FAMILIES} more={FAMILIES.filter(f => !CHIP_FAMILIES.includes(f))} />}
            </motion.div>
          )}
        </AnimatePresence>

        <div className={`feed-layout ${filtersShown || isMobile ? '' : 'filters-hidden'}`}>
          <AnimatePresence initial={false} mode="popLayout">
            {(filtersShown || isMobile) && (
              <motion.aside key="filters" layout="position" className={`filters ${filterOpen ? 'filters-open' : ''}`} initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24, transition: { duration: 0.16 } }} transition={SPRING}>
                <div className="filter-heading"><h2>Filters{applied > 0 && <span>{applied}</span>}</h2><button type="button" onClick={resetPanel}>Reset</button></div>
                {isPhone && <FilterSection title="Sort by">{sortPicker(true)}</FilterSection>}
                {isPhone && <FilterSection title="Show roles as"><GlassTabs<'grid' | 'companies'> size="sm" aria-label="Show roles as" value={view === 'companies' ? 'companies' : 'grid'} onValueChange={setView} options={[{ value: 'grid', label: 'Cards', icon: <LayoutGrid size={14} /> }, { value: 'companies', label: 'By company', icon: <Building2 size={14} /> }]} /></FilterSection>}
                <FilterSection title="Company size and growth">
                  <div className="pill-options">
                    {SEGMENTS.map(g => <button type="button" key={g.id} className={`pill-toggle ${filters.segment === g.id ? 'on' : ''}`} aria-pressed={filters.segment === g.id} onClick={() => set({ segment: g.id, companies: filters.companies.filter(id => { const c = byId.get(id); return !c || inSegment(c, g.id); }) })}>{g.label}</button>)}
                  </div>
                </FilterSection>
                <FilterSection title="Work and pay">
                  <div className="pill-options">
                    <button type="button" className={`pill-toggle ${filters.remote ? 'on' : ''}`} aria-pressed={filters.remote} onClick={() => set({ remote: !filters.remote })}>Remote</button>
                    <button type="button" className={`pill-toggle ${filters.withPay ? 'on' : ''}`} aria-pressed={filters.withPay} onClick={() => set({ withPay: !filters.withPay })}>Pay listed</button>
                  </div>
                </FilterSection>
                <FilterSection title="When">
                  <PillSelect label="Posted within" hideLabel className="pill-select-block" value={String(filters.hours)} onChange={v => set({ hours: Number(v) })} options={POSTED_WINDOWS.map(w => ({ value: String(w.hours), label: w.label }))} />
                </FilterSection>
                <FilterSection title="Company">
                  {loading ? <small>Loading companies…</small> : <CompanyFilter options={companyOptions} selected={filters.companies.map(nameOf)} onToggle={toggleCompany} />}
                </FilterSection>
              </motion.aside>
            )}
          </AnimatePresence>

          <motion.section ref={resultsRef} layout="position" transition={SPRING} className="results sa-results" id="sa-roles">
            <ResultsToolbar open={filtersVisible} onToggle={() => isMobile ? setFilterOpen(v => !v) : setFiltersShown(v => !v)} applied={applied} title="Open roles" count={loading || auth.locked ? '…' : filtered.length.toLocaleString()}>
              <McpPill page="startups" />
              {sortPicker(false)}
              {viewTabs}
            </ResultsToolbar>
            <ActiveFilters onClearAll={clear} items={[
              ...(described ? [{ key: 'described', label: described.text, clear: () => { clearDescribed(); setDraft(''); } }] : []),
              ...(filters.query.trim() ? [{ key: 'q', label: filters.query.trim(), clear: () => set({ query: '' }) }] : []),
              ...(filters.place.trim() ? [{ key: 'place', label: filters.place.trim(), clear: () => set({ place: '' }) }] : []),
              ...(filters.family ? [{ key: 'team', label: filters.family, clear: () => set({ family: null }) }] : []),
              ...(filters.segment !== EMPTY_FILTERS.segment ? [{ key: 'group', label: SEGMENTS.find(g => g.id === filters.segment)?.label ?? filters.segment, clear: () => set({ segment: EMPTY_FILTERS.segment }) }] : []),
              ...(filters.remote ? [{ key: 'remote', label: 'Remote', clear: () => set({ remote: false }) }] : []),
              ...(filters.withPay ? [{ key: 'pay', label: 'Pay listed', clear: () => set({ withPay: false }) }] : []),
              ...(filters.hours !== EMPTY_FILTERS.hours ? [{ key: 'hours', label: POSTED_WINDOWS.find(w => w.hours === filters.hours)?.label ?? '', clear: () => set({ hours: EMPTY_FILTERS.hours }) }] : []),
              ...filters.companies.map(id => ({ key: `c-${id}`, label: nameOf(id), clear: () => set({ companies: filters.companies.filter(x => x !== id) }) })),
            ]} />
            <SearchStatusLine status={status} />
            {body}
            <p className="feed-footnote">Roles link straight to each company’s public job board. Companies come from the Breakout List and the 32 fastest-growing startups of the past 30 days.</p>
          </motion.section>
        </div>
        </SignInGate>
      </main>
      <Palette open={palette} onClose={() => setPalette(false)} companies={companies} jobs={jobs} onPickCompany={id => pickCompany(id)} />
    </div>
  );
}
