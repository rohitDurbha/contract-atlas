import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight, Building2, ChevronDown, Command, Info, List, PanelLeftClose, Search, SlidersHorizontal, Wifi, X } from 'lucide-react';
import {
  EMPTY_FILTERS, FAMILIES, POSTED_WINDOWS, roleTime, SEGMENTS, family, filterJobs, fuzzy, inSegment, payLabel, relative, searchJobs,
  type Family, type Filters, type StartupCompany, type StartupJob, type StartupOverview,
} from './data';
import { useTheme } from '../theme';
import { NavSlot, SOFT, SPRING, useMedia, useTitle } from '../shell';
import { startupQueries } from '../prefetch';
import { refract } from '../glass';
import { GlassButton, GlassTabs } from '../components/liquid-glass';
import { GlassInput } from '../components/liquid-glass/glass-input';
import { PillSelect } from '../components/PillSelect';
import { RoleCard, type RoleTag } from '../RoleCard';
import { useAuth } from '../auth';
import { LockedRoles } from '../LockedRoles';
import { McpPill } from '../McpPill';
import './startup.css';

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const TIER_ORDER = ['1-10', '11-25', '26-50', '51-100', '101-250', '250+'];

// Filters live in the address, so refreshing or sharing the link keeps the view.
function filtersFromUrl(): Filters {
  const p = new URLSearchParams(window.location.search);
  const segment = SEGMENTS.find(s => s.id === p.get('group'))?.id ?? EMPTY_FILTERS.segment;
  const fam = (FAMILIES as readonly string[]).includes(p.get('team') ?? '') ? (p.get('team') as Family) : null;
  const posted = Number(p.get('posted'));
  const hours = POSTED_WINDOWS.some(w => w.hours === posted) && p.has('posted') ? posted : EMPTY_FILTERS.hours;
  return { segment, company: p.get('company'), remote: p.get('remote') === '1', withPay: p.get('pay') === '1', family: fam, query: p.get('q') ?? '', hours };
}
function filtersToUrl(f: Filters) {
  const u = new URL(window.location.href);
  const set = (k: string, v: string | null) => (v ? u.searchParams.set(k, v) : u.searchParams.delete(k));
  set('group', f.segment === EMPTY_FILTERS.segment ? null : f.segment);
  set('company', f.company);
  set('remote', f.remote ? '1' : null);
  set('pay', f.withPay ? '1' : null);
  set('team', f.family);
  set('q', f.query.trim() || null);
  set('posted', f.hours === EMPTY_FILTERS.hours ? null : String(f.hours));
  history.replaceState(null, '', u);
}

// A small label that appears on hover or keyboard focus, so long company
// descriptions stay out of the way until they are wanted.
function Tip({ text, children }: { text: string; children: ReactNode }) {
  return <span className="sa-tip" tabIndex={0} aria-label={text} onClick={e => e.stopPropagation()}>{children}<span className="sa-tip-body" role="tooltip">{text}</span></span>;
}

function Hero({ overview, hiring, loading }: { overview?: StartupOverview; hiring: number | null; loading: boolean }) {
  const remoteShare = overview && overview.roles ? Math.round((overview.remoteRoles / overview.roles) * 100) : 0;
  // Numbers stay blank until they arrive, so nothing reads as zero while loading.
  const value = (n: number, suffix = '') => (overview && !loading ? `${n.toLocaleString()}${suffix}` : '—');
  return (
    <section className="sa-hero">
      <h1>Roles at the fastest-growing startups</h1>
      <dl className="sa-stats">
        <div><dt>Open roles</dt><dd className="sa-num">{value(overview?.roles ?? 0)}</dd></div>
        <div><dt>{hiring == null ? 'Companies' : 'Hiring'}</dt><dd className="sa-num">{hiring == null ? value(overview?.companies ?? 0) : <>{value(hiring)}{overview && !loading && <span className="sa-of">/{overview.companies}</span>}</>}</dd></div>
        <div><dt>Remote</dt><dd className="sa-num">{value(remoteShare, '%')}</dd></div>
      </dl>
    </section>
  );
}

const INDEX_KEY = 'atlas-startup-index-v3';

function FilterBar({ filters, setFilters, count, families, loading, indexOpen, toggleIndex, selected, view, setView }: { filters: Filters; setFilters: (f: Filters) => void; count: number; families: [Family, number][]; loading: boolean; indexOpen: boolean; toggleIndex: () => void; selected?: StartupCompany; view: 'roles' | 'companies'; setView: (v: 'roles' | 'companies') => void }) {
  const set = (patch: Partial<Filters>) => setFilters({ ...filters, ...patch });
  const bar = useRef<HTMLDivElement>(null);
  // On a phone the controls fold into small pills so the roles come first.
  const phone = useMedia('(max-width:767px)');
  const [panel, setPanel] = useState<'search' | 'filters' | null>(null);
  const applied = Number(filters.remote) + Number(filters.withPay) + Number(!!filters.family) + Number(filters.hours !== EMPTY_FILTERS.hours) + Number(view !== 'roles');
  const fold = { initial: { opacity: 0, height: 0 }, animate: { opacity: 1, height: 'auto' }, exit: { opacity: 0, height: 0 }, transition: { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] as const } };
  const segmentMenu = <PillSelect label="Company group" hideLabel className={`sa-segment-menu sa-pill-select ${phone ? 'phone-select' : ''}`} value={filters.segment} onChange={v => set({ segment: v as Filters['segment'], company: null })} options={SEGMENTS.map(s => ({ value: s.id, label: s.label }))} />;
  const viewTabs = <GlassTabs<'roles' | 'companies'> size="sm" aria-label="Show roles as" value={view} onValueChange={setView} options={[{ value: 'roles', label: 'Roles' }, { value: 'companies', label: 'By company' }]} />;
  const indexButton = <GlassButton size="sm" className="sa-index-toggle" iconPosition="start" icon={indexOpen ? <PanelLeftClose size={14} strokeWidth={1.75}/> : <List size={14} strokeWidth={1.75}/>} aria-expanded={indexOpen} onClick={toggleIndex}>{indexOpen ? 'Hide companies' : 'Companies'}</GlassButton>;
  const selectedChip = selected && <button className="sa-chip on sa-selected" onClick={() => set({ company: null })} aria-label={`Show every company, not only ${selected.name}`}>{selected.name}<X size={13} strokeWidth={1.75}/></button>;
  const searchField = (focus: boolean) => <GlassInput size="sm" className="sa-search-field w-full" autoFocus={focus} start={<Search size={14} strokeWidth={1.75} aria-hidden="true" />} value={filters.query} onValueChange={v => set({ query: v })} placeholder="Search roles, teams, places or companies" aria-label="Search roles" clearLabel="Clear the search" onKeyDown={e => { if (focus && e.key === 'Enter') setPanel(null); }} />;
  const chips = (
    <div className="sa-chips">
      <button className={filters.remote ? 'sa-chip on' : 'sa-chip'} aria-pressed={filters.remote} onClick={() => set({ remote: !filters.remote })}>Remote</button>
      <button className={filters.withPay ? 'sa-chip on' : 'sa-chip'} aria-pressed={filters.withPay} onClick={() => set({ withPay: !filters.withPay })}>Pay listed</button>
      <PillSelect label="Role family" hideLabel className="sa-pill-select" value={filters.family ?? ''} onChange={v => set({ family: (v || null) as Family | null })} options={[{ value: '', label: 'Any team' }, ...families.map(([f, n]) => ({ value: f, label: `${f} (${n})` }))]} />
      <PillSelect label="Posted within" hideLabel className="sa-pill-select" value={String(filters.hours)} onChange={v => set({ hours: Number(v) })} options={POSTED_WINDOWS.map(w => ({ value: String(w.hours), label: w.label }))} />
    </div>
  );
  const countText = <p className="sa-count sa-num" aria-live="polite">{loading ? '—' : `${count.toLocaleString()} ${count === 1 ? 'role' : 'roles'}`}</p>;
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const stop = refract(el, 'glass-sa-filters', { bezel: 12, lens: 0.3, scale: 14, blur: 1.5, saturate: 1.8 });
    // The bar wraps onto two rows on narrow screens; sticky offsets follow its height.
    const root = el.closest<HTMLElement>('.sa-root');
    const ro = new ResizeObserver(() => root?.style.setProperty('--filters-h', `${Math.round(el.offsetHeight)}px`));
    ro.observe(el);
    return () => { stop(); ro.disconnect(); };
  }, []);
  return (
    <div className={`sa-filters ${phone ? 'is-phone' : ''}`} role="region" aria-label="Filters" ref={bar}>
      {phone ? <>
        <div className="phone-tools" aria-label="Search and filters">
          {segmentMenu}
          <GlassButton size="sm" className="phone-pill" aria-label="Search" iconPosition="start" icon={<Search size={14}/>} aria-expanded={panel === 'search'} onClick={() => setPanel(p => p === 'search' ? null : 'search')}>{filters.query.trim() ? <span className="phone-pill-text">{filters.query.trim()}</span> : <span className="phone-label">Search</span>}</GlassButton>
          <GlassButton size="sm" className="phone-pill" iconPosition="start" icon={<SlidersHorizontal size={14}/>} aria-expanded={panel === 'filters'} onClick={() => setPanel(p => p === 'filters' ? null : 'filters')}>Filters{applied > 0 && <span className="filters-count">{applied}</span>}</GlassButton>
          <McpPill page="startups" />
        </div>
        <AnimatePresence initial={false}>
          {panel === 'search' && <motion.div key="search" className="phone-panel" {...fold}><div className="phone-panel-inner">{searchField(true)}</div></motion.div>}
          {panel === 'filters' && <motion.div key="filters" className="phone-panel" {...fold}><div className="phone-panel-inner"><div className="phone-row">{viewTabs}{indexButton}</div>{chips}</div></motion.div>}
        </AnimatePresence>
        {(selectedChip || !loading) && <div className="phone-row phone-status">{selectedChip}{countText}</div>}
      </> : (
        <div className="sa-filter-row">
          <div className="sa-tabs">
            <GlassTabs<Filters['segment']> size="sm" aria-label="Company group" value={filters.segment} onValueChange={v => set({ segment: v, company: null })} options={SEGMENTS.map(s => ({ value: s.id, label: s.label }))} />
          </div>
          {segmentMenu}
          {viewTabs}
          {indexButton}
          {selectedChip}
          {searchField(false)}
          {chips}
          <McpPill page="startups" />
          {countText}
        </div>
      )}
    </div>
  );
}

// A compact index of companies with their role counts. It is hidden until
// asked for, and each company's description waits in a tooltip.
function CompanyIndex({ companies, counts, selected, onSelect, segment }: { companies: StartupCompany[]; counts: Map<string, number>; selected: string | null; onSelect: (id: string | null) => void; segment: Filters['segment'] }) {
  const list = companies.filter(c => inSegment(c, segment)).sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.name.localeCompare(b.name));
  return (
    <motion.aside className="sa-index" aria-label="Companies" initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20, transition: { duration: 0.15 } }} transition={SPRING}>
      <ul>
        {list.map(c => {
          const n = counts.get(c.id) ?? 0;
          return (
            <li key={c.id}>
              <button className={selected === c.id ? 'sa-index-item on' : 'sa-index-item'} aria-pressed={selected === c.id} disabled={!n && selected !== c.id} onClick={() => onSelect(selected === c.id ? null : c.id)} title={c.breakoutFocus ?? c.focus}>
                <span className="sa-index-name">{c.name}</span>
                <span className="sa-index-count sa-num">{n || '·'}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </motion.aside>
  );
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
function CompanyList({ jobs, companies, open, toggle, expandAll, rankFirst }: { jobs: StartupJob[]; companies: Map<string, StartupCompany>; open: Set<string>; toggle: (id: string) => void; expandAll: boolean; rankFirst: boolean }) {
  const groups = new Map<string, StartupJob[]>();
  for (const j of jobs) groups.set(j.companyId, [...(groups.get(j.companyId) ?? []), j]);
  // Most roles first, or growth rank on the Fastest 32 tab.
  const ordered = [...groups.entries()].sort(([a, x], [b, y]) => {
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

const ATS_NAME: Record<string, string> = { ashby: 'Ashby', greenhouse: 'Greenhouse', lever: 'Lever', site: 'careers page', workable: 'Workable', rippling: 'Rippling' };
// Startup roles use the same card as contract and full-time roles.
function StartupCard({ job, company, index }: { job: StartupJob; company?: StartupCompany; index: number }) {
  const tags: RoleTag[] = [];
  if (job.remote) tags.push({ label: 'Remote', remote: true, icon: <Wifi size={11} /> });
  tags.push({ label: family(job) });
  if (job.employmentType) tags.push({ label: job.employmentType });
  const pay = payLabel(job);
  return <RoleCard index={index} title={job.title} company={company?.name ?? job.companyId} source={company?.ats ? `via ${ATS_NAME[company.ats] ?? company.ats}` : 'Startup'} subtitle={job.team} location={job.location} tags={tags} pay={pay === '—' ? null : pay} postedAt={job.postedAt} seenAt={job.firstSeenAt} href={job.url} />;
}

// The roles as cards, newest first, a page at a time.
function RoleCards({ jobs, companies, partial }: { jobs: StartupJob[]; companies: Map<string, StartupCompany>; partial: boolean }) {
  const PAGE = 24;
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [jobs]);
  return (
    <div className="sa-cards">
      {partial && <p className="search-note">No role matches every word, so these are the roles that match the most of them.</p>}
      <div className="job-grid">{jobs.slice(0, limit).map((j, i) => <StartupCard key={j.id} job={j} company={companies.get(j.companyId)} index={i % PAGE} />)}</div>
      {jobs.length > limit && <button className="sa-button sa-load" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, jobs.length - limit)} more of {(jobs.length - limit).toLocaleString()}</button>}
    </div>
  );
}

// Shaped like the closed company rows it stands in for, so nothing jumps.
function Skeleton() {
  return <div className="sa-accordion sa-skeleton" aria-label="Loading roles">{Array.from({ length: 8 }, (_, i) => <div key={i} className="sa-company"><div className="sa-company-head"><span className="sa-logo" /><span className="sa-skel-name" /><span className="sa-skel-teams" /></div></div>)}</div>;
}

function Empty({ filters, clear, clearLast }: { filters: Filters; clear: () => void; clearLast: () => void }) {
  const active = [filters.query && `“${filters.query}”`, filters.remote && 'Remote', filters.withPay && 'Pay listed', filters.family, filters.segment !== 'all' && SEGMENTS.find(s => s.id === filters.segment)?.label].filter(Boolean);
  return (
    <div className="sa-empty">
      <p>No roles match {active.length ? active.join(' + ') : 'this view'}.</p>
      <div>
        {active.length > 1 && <button className="sa-button" onClick={clearLast}>Remove the last filter</button>}
        <button className="sa-link" onClick={clear}>Clear every filter</button>
      </div>
    </div>
  );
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
  const isMobile = useMedia('(max-width:1023px)');
  // The companies list is this page's side column, as the filters are on the
  // other feeds, so on a wide screen it starts open and the cards come out the
  // same size on every page.
  // It is saved only when someone opens or closes it, so a first visit on a
  // narrow window does not keep it closed later on a wide one.
  const [indexOpen, setIndexState] = useState<boolean>(() => {
    try { const v = localStorage.getItem(INDEX_KEY); if (v !== null) return v === '1'; } catch { /* private mode */ }
    return typeof window !== 'undefined' && window.matchMedia('(min-width:901px)').matches;
  });
  const setIndexOpen = (next: boolean | ((open: boolean) => boolean)) => setIndexState(open => {
    const value = typeof next === 'function' ? next(open) : next;
    try { localStorage.setItem(INDEX_KEY, value ? '1' : '0'); } catch { /* private mode */ }
    return value;
  });
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [filters, setFilters] = useState<Filters>(filtersFromUrl);
  const [view, setView] = useState<'roles' | 'companies'>(() => new URLSearchParams(window.location.search).get('view') === 'companies' ? 'companies' : 'roles');
  useEffect(() => { const u = new URL(window.location.href); if (view === 'companies') u.searchParams.set('view', 'companies'); else u.searchParams.delete('view'); window.history.replaceState(null, '', u); }, [view]);
  useEffect(() => filtersToUrl(filters), [filters]);
  const [history, setHistory] = useState<Filters[]>([]);
  const [palette, setPalette] = useState(false);
  const listTop = useRef<HTMLDivElement>(null);

  const overview = useQuery(startupQueries.overview);
  const auth = useAuth();
  const companiesQuery = useQuery({ ...startupQueries.companies, enabled: auth.ready && !auth.locked });
  const jobsQuery = useQuery({ ...startupQueries.jobs, enabled: auth.ready && !auth.locked });

  const companies = companiesQuery.data ?? [];
  const jobs = jobsQuery.data ?? [];
  const byId = useMemo(() => new Map(companies.map(c => [c.id, c])), [companies]);
  const searched = useMemo(() => searchJobs(jobs, byId, filters), [jobs, byId, filters]);
  const filtered = searched.jobs;
  const searching = !!filters.query.trim();
  const families = useMemo(() => {
    const counts = new Map<Family, number>();
    for (const j of filterJobs(jobs, byId, { ...filters, family: null })) counts.set(family(j), (counts.get(family(j)) ?? 0) + 1);
    return FAMILIES.filter(f => counts.get(f)).map(f => [f, counts.get(f)!] as [Family, number]);
  }, [jobs, byId, filters]);
  const hiring = companies.filter(c => c.roleCount > 0).length;
  // Counts follow every filter except the company pick, so the index always
  // shows how many matching roles each company has.
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const j of filterJobs(jobs, byId, { ...filters, company: null })) m.set(j.companyId, (m.get(j.companyId) ?? 0) + 1);
    return m;
  }, [jobs, byId, filters]);
  const companiesShown = new Set(filtered.map(j => j.companyId)).size;
  // A search, a picked company or a short list opens the companies, so the
  // matching roles show without another click.
  const expandAll = !!filters.company || companiesShown <= 2;
  const toggle = (id: string) => setOpen(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const selected = filters.company ? byId.get(filters.company) : undefined;

  const update = (next: Filters) => { setHistory(h => [...h.slice(-20), filters]); setFilters(next); };
  const pickCompany = (id: string | null) => {
    update({ ...filters, company: id, segment: id && !inSegment(byId.get(id)!, filters.segment) ? 'all' : filters.segment });
    if (id) requestAnimationFrame(() => listTop.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }));
  };

  useEffect(() => {
    
    const meta = document.querySelector('meta[name="theme-color"]');
    const previous = meta?.getAttribute('content');
    meta?.setAttribute('content', theme === 'dark' ? '#0a0a0a' : '#fafafa');
    return () => { if (previous) meta?.setAttribute('content', previous); };
  }, [theme]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /input|textarea|select/i.test(e.target.tagName);
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) { e.preventDefault(); setPalette(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const loading = !auth.ready || companiesQuery.isLoading || jobsQuery.isLoading;
  const error = companiesQuery.error || jobsQuery.error;
  let body: ReactNode;
  if (auth.locked) body = <LockedRoles section="startups" noun="startup roles" />;
  else if (error) body = <div className="sa-error"><p className="sa-mono">{(error as Error).message}</p><button className="sa-button" onClick={() => { companiesQuery.refetch(); jobsQuery.refetch(); }}>Retry</button></div>;
  else if (loading) body = <Skeleton />;
  else if (!jobs.length) body = <div className="sa-empty"><p>No startup roles have been collected yet. The next refresh reads every company's public job board, so check back within two hours.</p></div>;
  else if (!filtered.length && filters.hours) body = <div className="sa-empty"><p>No startup roles were posted in this window. Widen it to see every open role.</p><GlassButton size="sm" onClick={() => update({ ...filters, hours: 0 })}>Show all open roles</GlassButton></div>;
  else if (!filtered.length) body = <Empty filters={filters} clear={() => update(EMPTY_FILTERS)} clearLast={() => { const prev = history[history.length - 1]; if (prev) { setHistory(h => h.slice(0, -1)); setFilters(prev); } }} />;
  else if (view === 'roles') body = <RoleCards jobs={filtered} companies={byId} partial={searched.partial} />;
  else if (searching && !filters.company) body = <SearchResults jobs={filtered} companies={byId} partial={searched.partial} onPickCompany={id => pickCompany(id)} />;
  else body = <CompanyList jobs={filtered} companies={byId} open={open} toggle={toggle} expandAll={expandAll} rankFirst={filters.segment === 'fastest'} />;

  return (
    <div className="sa-root" data-theme={theme}>
      <a className="sa-skip" href="#sa-roles">Skip to roles</a>
      <NavSlot side="trailing"><button className="sa-search-trigger" onClick={() => setPalette(true)} aria-label="Search companies and roles"><Search size={15} strokeWidth={1.5} /><span>Search</span><kbd><Command size={11} strokeWidth={1.5} />K</kbd></button></NavSlot>
      <main>
        <Hero overview={overview.data} hiring={auth.locked ? null : hiring} loading={loading} />
        <div ref={listTop} className="sa-anchor" />
        <FilterBar filters={filters} setFilters={update} count={filtered.length} families={families} loading={loading || auth.locked} indexOpen={indexOpen} toggleIndex={() => setIndexOpen(v => !v)} selected={selected} view={view} setView={setView} />
        <div className={`sa-body ${indexOpen ? 'with-index' : ''}`}>
          <AnimatePresence initial={false} mode="popLayout">
            {indexOpen && !loading && <CompanyIndex key="index" companies={companies} counts={counts} selected={filters.company} onSelect={pickCompany} segment={filters.segment} />}
          </AnimatePresence>
          <motion.div layout={isMobile ? false : 'position'} transition={SPRING} className="sa-results" id="sa-roles">
            {!loading && !error && filtered.length > 0 && !expandAll && !searching && view === 'companies' && (
              <div className="sa-list-head"><span>{companiesShown.toLocaleString()} companies</span><button className="sa-link" onClick={() => setOpen(open.size ? new Set() : new Set(filtered.map(j => j.companyId)))}>{open.size ? 'Close all' : 'Open all'}</button></div>
            )}
            {!selected || filtered.length ? body : <div className="sa-empty"><p>{selected.roleCount ? 'None of this company’s roles match the current filters.' : 'This company has no open roles on a public board right now.'}</p></div>}
          </motion.div>
        </div>
      </main>
      <footer className="sa-footer">
        <p>Roles link straight to each company’s public job board. Companies come from the Breakout List and the 32 fastest-growing startups of the past 30 days.</p>
      </footer>
      <Palette open={palette} onClose={() => setPalette(false)} companies={companies} jobs={jobs} onPickCompany={id => pickCompany(id)} />
    </div>
  );
}
